import QuickLook
import SwiftUI
import UniformTypeIdentifiers

/// Project uploads live alongside authored documents. Signed originals are always read-only.
struct ProjectReportsTab: View {
    @EnvironmentObject private var session: Session
    let projectId: String
    let reports: [ProjectReport]?
    let loaded: Bool
    let canEdit: Bool
    let reload: () async -> Void
    let toast: (String) -> Void

    @State private var preview: URL?
    @State private var busy: String?
    @State private var removing: ProjectReport?
    @State private var error: String?

    @State private var filter = ""
    @State private var reviewing: ProjectReport?
    private var canReview: Bool { canEdit && session.me?.can("documents.edit") == true && session.me?.can("documents.view") == true }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("الملفات المرفوعة").font(.headline)
            Picker("نوع الملف", selection: $filter) {
                Text("كل الملفات").tag("")
                ForEach(Vocabulary.fileKinds, id: \.self) { Text(Vocabulary.reportKind($0)).tag($0) }
            }.pickerStyle(.menu)
            if let error { Label(error, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Buad.dangerInk) }
            if let reports {
                let items = reports.filter { filter.isEmpty || $0.kind == filter }
                if items.isEmpty {
                    EmptyNote(text: "لا توجد ملفات بهذا التصنيف.", icon: "doc.richtext")
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(items.enumerated()), id: \.element.id) { i, r in
                            if i > 0 { Divider().padding(.leading, 62) }
                            Button { Task { await open(r) } } label: { row(r) }
                                .buttonStyle(.plain)
                                .contextMenu {
                                    if canEdit && !r.protectedFile { Button(role: .destructive) { removing = r } label: { Label("حذف الملف", systemImage: "trash") } }
                                }
                            if canReview && r.review == "pending" && r.createdBy != session.me?.id {
                                Button("مراجعة الأصل") { reviewing = r }.padding(.bottom, 12)
                            }
                        }
                    }
                    .background(Buad.surface, in: RoundedRectangle(cornerRadius: Buad.radius, style: .continuous))

                }
            } else {
                EmptyNote(text: loaded ? "تعذّر تحميل الملفات." : "جارٍ التحميل…", icon: "doc.richtext")
            }
        }
        .quickLookPreview($preview)
        .confirmationDialog("مراجعة الأصل الموقّع", isPresented: Binding(get: { reviewing != nil }, set: { if !$0 { reviewing = nil } }),
                            titleVisibility: .visible, presenting: reviewing) { r in
            Button("تحققت من الأصل") { Task { await review(r, "verified") } }
            Button("رفض النسخة", role: .destructive) { Task { await review(r, "rejected") } }
            Button("إلغاء", role: .cancel) {}
        } message: { r in
            Text("راجع نص «\(r.title)» والأطراف والتواقيع والملاحق قبل القرار النهائي. يبقى الملف محفوظًا في الحالتين.")
        }
        .confirmationDialog("حذف الملف؟", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .visible, presenting: removing) { r in
            Button("حذف «\(r.title)»", role: .destructive) { Task { await remove(r) } }
            Button("إلغاء", role: .cancel) {}
        } message: { _ in
            Text("يُحذف الملف وملفه نهائياً.")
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
                if !r.reference.isEmpty { Text(r.reference).font(.caption) }
                if r.protectedFile {
                    Text(r.reviewLabel).font(.caption.bold())
                    Text("SHA-256 · " + r.digest).font(.caption2.monospaced()).lineLimit(2)
                }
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
            self.error = (error as? APIError)?.message ?? "تعذّر فتح الملف."
        }
    }

    private func review(_ file: ProjectReport, _ decision: String) async {
        do {
            try await APIClient.shared.reviewProjectFile(projectId, file.id, decision: decision)
            error = nil
            toast("سُجلت المراجعة")
        } catch {
            session.handle(error)
            self.error = "تعذّر تسجيل القرار. تحقق من حالة الملف والصلاحيات."
        }
        await reload()
    }

    private func remove(_ r: ProjectReport) async {
        do {
            try await APIClient.shared.deleteProjectReport(projectId, r.id)
            Haptic.success()
            toast("حُذف الملف")
            error = nil
            await reload()
        } catch {
            session.handle(error)
            self.error = (error as? APIError)?.message ?? "تعذّر حذف الملف."
        }
    }
}

// MARK: - Uploading one

struct UploadReportSheet: View {
    @EnvironmentObject private var session: Session
    @Environment(\.dismiss) private var dismiss
    let projectId: String
    let contracts: [DocumentItem]
    let done: () -> Void
    @State private var reference = ""
    @State private var contractId = ""
    private var signed: Bool { kind == "signed" || kind == "annex" }
    private var kinds: [String] {
        Vocabulary.fileKinds.filter { key in
            (key != "signed" && key != "annex") || (session.me?.can("documents.edit") == true && session.me?.can("documents.view") == true)
        }
    }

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
        if signed { return [.pdf] }
        return [.pdf, .png, .jpeg] + ["docx", "xlsx"].compactMap { UTType(filenameExtension: $0) }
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
                    Text(signed ? "الأصل بصيغة PDF حتى 15 ميغابايت. يُحفظ دون حذف وينتظر تحقق شخص آخر." : "PDF أو Word (docx) أو Excel (xlsx) أو صورة، حتى 15 ميغابايت.")
                }
                Section {
                    TextField("عنوان الملف", text: $title)
                    Picker("النوع", selection: $kind) {
                        ForEach(kinds, id: \.self) { Text(Vocabulary.reportKind($0)).tag($0) }
                    }
                    if signed {
                        Picker("العقد المعتمد", selection: $contractId) {
                            Text("مرجع خارجي").tag("")
                            ForEach(contracts) { doc in Text(doc.number + " · " + doc.title).tag(doc.id) }
                        }
                    }
                    if !signed || contractId.isEmpty {
                        TextField(signed ? "رقم العقد الخارجي" : "المرجع (اختياري)", text: $reference)
                    }
                    OptionalDateRow(title: signed ? "تاريخ التوقيع" : "تاريخ الملف", date: $date)
                    TextField("ملاحظة (اختياري)", text: $note, axis: .vertical).lineLimit(1...3)
                }
            }
            .navigationTitle("رفع ملف")
            .navigationBarTitleDisplayMode(.inline)
            .formChrome(dirty: data != nil || !note.isEmpty, busy: busy || data == nil || title.trimmingCharacters(in: .whitespaces).isEmpty,
                        saveTitle: "رفع") { Task { await save() } }
            .fileImporter(isPresented: $importing, allowedContentTypes: types) { result in
                guard case .success(let url) = result else { return }
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                data = nil
                if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 15 * 1024 * 1024 {
                    error = AdminVocabulary.error("too_large"); return
                }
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
        guard !data.isEmpty else { error = "الملف فارغ."; return }
        let contract = signed ? contracts.first { $0.id == contractId } : nil
        let ref = reference.trimmingCharacters(in: .whitespacesAndNewlines)
        if signed && (date == nil || (contract == nil && ref.isEmpty) || !fileName.lowercased().hasSuffix(".pdf")) {
            error = "اختر ملف PDF وتاريخ التوقيع وعقدًا معتمدًا أو رقم العقد الخارجي."; return
        }
        busy = true
        defer { busy = false }
        do {
            try await APIClient.shared.uploadProjectReport(
                projectId, data: data, fileName: fileName, title: title.trimmingCharacters(in: .whitespaces), kind: kind,
                date: date.map { Fmt.isoDay($0) } ?? "", note: note.trimmingCharacters(in: .whitespacesAndNewlines),
                reference: contract == nil ? ref : "", documentId: contract?.id ?? "", version: contract?.version ?? 0)
            Haptic.success()
            done()
            dismiss()
        } catch {
            session.handle(error)
            self.error = (error as? APIError)?.message ?? "تعذّر رفع التقرير."
        }
    }
}
