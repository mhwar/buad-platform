import QuickLook
import SwiftUI
import UniformTypeIdentifiers

/// «التقارير» on the project page (features/projects/ReportsSection.tsx): reports made outside the
/// platform (PDF, Word, Excel or a photo) kept with the project. «رفع تقرير» picks a file from Files and
/// describes it; a report opens in Quick Look (and shares from there); it can be deleted by whoever
/// may edit the project. The file's own bytes go to the server, which checks them.
struct ProjectReportsTab: View {
    @EnvironmentObject private var session: Session
    let projectId: String
    let reports: [ProjectReport]?
    let loaded: Bool
    @Binding var uploading: Bool
    let reload: () async -> Void
    let toast: (String) -> Void

    @State private var preview: URL?
    @State private var busy: String?
    @State private var removing: ProjectReport?
    @State private var error: String?

    private var canEdit: Bool { session.me?.can("projects.edit") ?? false }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("التقارير").font(.headline)
            if let error { Label(error, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Buad.dangerInk) }
            if let reports {
                if reports.isEmpty {
                    EmptyNote(text: canEdit ? "لا تقارير بعد. اضغط «رفع تقرير» أعلاه لإرفاق تقرير أُعدّ خارج المنصة (PDF أو Word أو Excel) ليبقى مع المشروع."
                                : "لا تقارير لهذا المشروع.", icon: "doc.richtext")
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(reports.enumerated()), id: \.element.id) { i, r in
                            if i > 0 { Divider().padding(.leading, 62) }
                            Button { Task { await open(r) } } label: { row(r) }
                                .buttonStyle(.plain)
                                .contextMenu {
                                    if canEdit { Button(role: .destructive) { removing = r } label: { Label("حذف التقرير", systemImage: "trash") } }
                                }
                        }
                    }
                    .background(Buad.surface, in: RoundedRectangle(cornerRadius: Buad.radius, style: .continuous))
                    if canEdit { Text("اضغط مطولاً على تقرير لحذفه.").font(.caption).foregroundStyle(Buad.muted) }
                }
            } else {
                EmptyNote(text: loaded ? "تعذّر تحميل التقارير." : "جارٍ التحميل…", icon: "doc.richtext")
            }
        }
        .quickLookPreview($preview)
        .confirmationDialog("حذف التقرير؟", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .visible, presenting: removing) { r in
            Button("حذف «\(r.title)»", role: .destructive) { Task { await remove(r) } }
            Button("إلغاء", role: .cancel) {}
        } message: { _ in
            Text("يُحذف التقرير وملفه نهائياً.")
        }
    }

    private func row(_ r: ProjectReport) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon(r.mime))
                .frame(width: 36, height: 36)
                .background(Buad.brandSoft, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .foregroundStyle(Buad.ink)
            VStack(alignment: .leading, spacing: 2) {
                Text(r.title).font(.subheadline.weight(.medium)).lineLimit(1)
                Text([r.reportDate.isEmpty ? "" : Fmt.day(r.reportDate), AdminVocabulary.bytes(r.size), "رُفع \(Fmt.epochDay(r.createdAt))"]
                    .filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(Buad.muted).lineLimit(1)
                if !r.note.isEmpty { Text(r.note).font(.caption).foregroundStyle(Buad.muted).lineLimit(2) }
            }
            Spacer()
            if busy == r.id { ProgressView() } else { Pill(text: Vocabulary.reportKind(r.kind), tone: r.kind == "final" ? .ok : .neutral) }
            Chevron()
        }
        .padding(14)
        .contentShape(Rectangle())
    }

    private func icon(_ mime: String) -> String {
        if mime.hasPrefix("image/") { return "photo" }
        if mime.contains("spreadsheet") { return "tablecells" }
        if mime.contains("word") { return "doc.text" }
        return "doc.richtext"
    }

    private func open(_ r: ProjectReport) async {
        busy = r.id
        defer { busy = nil }
        do {
            let data = try await APIClient.shared.projectReportFile(projectId, r.id)
            let ext = (r.fileName as NSString).pathExtension
            let safe = r.title.replacingOccurrences(of: "/", with: "-")
            let url = FileManager.default.temporaryDirectory
                .appendingPathComponent(ext.isEmpty ? safe : "\(safe).\(ext)")
            try data.write(to: url, options: .atomic)
            preview = url
            error = nil
        } catch {
            session.handle(error)
            self.error = (error as? APIError)?.message ?? "تعذّر فتح التقرير."
        }
    }

    private func remove(_ r: ProjectReport) async {
        do {
            try await APIClient.shared.deleteProjectReport(projectId, r.id)
            Haptic.success()
            toast("حُذف التقرير")
            error = nil
            await reload()
        } catch {
            session.handle(error)
            self.error = (error as? APIError)?.message ?? "تعذّر حذف التقرير."
        }
    }
}

// MARK: - Uploading one

struct UploadReportSheet: View {
    @EnvironmentObject private var session: Session
    @Environment(\.dismiss) private var dismiss
    let projectId: String
    let done: () -> Void

    @State private var importing = false
    @State private var data: Data?
    @State private var fileName = ""
    @State private var title = ""
    @State private var kind = "progress"
    @State private var date: Date?
    @State private var note = ""
    @State private var busy = false
    @State private var error: String?

    /// PDF, Word, Excel and photos: what the server accepts.
    private var types: [UTType] {
        [.pdf, .png, .jpeg] + ["docx", "xlsx"].compactMap { UTType(filenameExtension: $0) }
    }

    var body: some View {
        NavigationStack {
            Form {
                if let error {
                    Section { Label(error, systemImage: "exclamationmark.circle").foregroundStyle(Buad.dangerInk) }
                }
                Section {
                    Button { importing = true } label: {
                        Label(data == nil ? "اختيار الملف" : fileName, systemImage: data == nil ? "folder" : "doc.fill")
                    }
                } footer: {
                    Text("PDF أو Word (docx) أو Excel (xlsx) أو صورة، حتى 15 ميغابايت.")
                }
                Section {
                    TextField("عنوان التقرير", text: $title)
                    Picker("النوع", selection: $kind) {
                        ForEach(["progress", "final", "other"], id: \.self) { Text(Vocabulary.reportKind($0)).tag($0) }
                    }
                    OptionalDateRow(title: "تاريخ التقرير", date: $date)
                    TextField("ملاحظة (اختياري)", text: $note, axis: .vertical).lineLimit(1...3)
                }
            }
            .navigationTitle("رفع تقرير")
            .navigationBarTitleDisplayMode(.inline)
            .formChrome(dirty: data != nil || !note.isEmpty, busy: busy || data == nil || title.trimmingCharacters(in: .whitespaces).isEmpty,
                        saveTitle: "رفع") { Task { await save() } }
            .fileImporter(isPresented: $importing, allowedContentTypes: types) { result in
                guard case .success(let url) = result else { return }
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                guard let bytes = try? Data(contentsOf: url) else { error = "تعذّرت قراءة الملف."; return }
                if bytes.count > 15 * 1024 * 1024 { error = AdminVocabulary.error("too_large"); return }
                data = bytes
                fileName = url.lastPathComponent
                if title.isEmpty { title = url.deletingPathExtension().lastPathComponent }
                error = nil
            }
        }
    }

    private func save() async {
        guard let data else { return }
        busy = true
        defer { busy = false }
        do {
            try await APIClient.shared.uploadProjectReport(
                projectId, data: data, fileName: fileName, title: title.trimmingCharacters(in: .whitespaces), kind: kind,
                date: date.map { Fmt.isoDay($0) } ?? "", note: note.trimmingCharacters(in: .whitespacesAndNewlines))
            Haptic.success()
            done()
            dismiss()
        } catch {
            session.handle(error)
            self.error = (error as? APIError)?.message ?? "تعذّر رفع التقرير."
        }
    }
}
