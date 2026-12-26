import SwiftUI

/// «تجهيز العقد» on an opportunity (features/sales/ContractPrep.tsx): the contract settings the project
/// starts with once the opportunity is won — contract number and date, VAT, the project's type, place and
/// dates, and the agreement's fees. Saved on the opportunity; nothing reaches the books until the project
/// is made, and the contract value itself follows the agreed price. The fees are the company's own cut,
/// so they are shown (and kept) only for a role that edits finance.
struct ContractPrepSheet: View {
    @EnvironmentObject private var session: Session
    @Environment(\.dismiss) private var dismiss
    let opportunityId: String
    let valueHalalas: Int
    let saved: () -> Void

    @State private var info: ContractDraftInfo?
    @State private var contractNo = ""
    @State private var contractDate: Date?
    @State private var vatIncluded = false
    @State private var vatPct = "15"
    @State private var type = "other"
    @State private var location = ""
    @State private var startDate: Date?
    @State private var endDate: Date?
    @State private var payDate: Date?
    @State private var exec = Fee()
    @State private var mkt = Fee()
    @State private var cb = Fee()
    @State private var cf = Fee()
    @State private var mktInternal = false
    @State private var error: String?
    @State private var busy = false
    @State private var started = false
    @State private var baseline = ""

    struct Fee: Equatable { var v = ""; var type = "pct"; var base = "gross" }

    private var readOnly: Bool { info?.converted ?? true }
    private var canFees: Bool { info?.canFees ?? false }

    private var snapshot: String {
        let d: [Date?] = [contractDate, startDate, endDate, payDate]
        return ([contractNo, String(vatIncluded), vatPct, type, location, String(mktInternal)]
            + d.map { $0.map(Fmt.isoDay) ?? "" }
            + [exec, mkt, cb, cf].map { "\($0.v)/\($0.type)/\($0.base)" }).joined(separator: "|")
    }

    var body: some View {
        NavigationStack {
            Group {
                if info == nil {
                    if let error { EmptyNote(text: error, icon: "exclamationmark.triangle") } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
                } else {
                    form
                }
            }
            .navigationTitle("تجهيز العقد")
            .navigationBarTitleDisplayMode(.inline)
            .task { await load() }
        }
    }

    private var form: some View {
        Form {
            if let error {
                Section { Label(error, systemImage: "exclamationmark.circle").foregroundStyle(Buad.dangerInk) }
            }
            if readOnly {
                Section { Label("تحوّلت هذه الفرصة إلى مشروع. تُعدَّل إعدادات العقد من المشروع نفسه.", systemImage: "info.circle").foregroundStyle(Buad.muted) }
            }
            Section {
                TextField("رقم العقد", text: $contractNo).environment(\.layoutDirection, .leftToRight)
                OptionalDateRow(title: "تاريخ العقد", date: $contractDate)
            } footer: {
                Text("ما تجهّزه هنا ينتقل إلى المشروع عند فوز الفرصة. لا يدخل المالية قبل ذلك.")
            }
            Section {
                Toggle("القيمة شاملة الضريبة", isOn: $vatIncluded)
                HStack {
                    Text("نسبة الضريبة %")
                    TextField("15", text: $vatPct).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                        .environment(\.layoutDirection, .leftToRight)
                }
            }
            Section("المشروع") {
                Picker("النوع", selection: $type) {
                    ForEach(ProjectVocabulary.types, id: \.self) { Text(Vocabulary.type($0)).tag($0) }
                }
                TextField("الموقع", text: $location)
                OptionalDateRow(title: "بداية المشروع", date: $startDate)
                OptionalDateRow(title: "نهاية المشروع", date: $endDate)
                OptionalDateRow(title: "استلام الدفعة", date: $payDate)
            }
            if canFees {
                feeSection("أتعاب التنفيذ", $exec)
                feeSection("التسويق", $mkt)
                Section { Toggle("التسويق داخلي (يُضاف للأرباح)", isOn: $mktInternal) }
                feeSection("كاش باك", $cb)
                feeSection("رسوم إضافية", $cf)
                if valueHalalas > 0 { trail }
            } else {
                Section { Text("بنود الاتفاقية (النسب والرسوم) تظهر لمن يملك تعديل المالية.").font(.footnote).foregroundStyle(Buad.muted) }
            }
        }
        .disabled(readOnly)
        .formChrome(dirty: started && snapshot != baseline && !readOnly, busy: busy || readOnly, saveTitle: "حفظ") { Task { await save() } }
    }

    private func feeSection(_ title: String, _ fee: Binding<Fee>) -> some View {
        Section {
            HStack {
                Text("القيمة")
                TextField("0", text: fee.v).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                    .environment(\.layoutDirection, .leftToRight)
            }
            Picker("النوع", selection: fee.type) {
                Text("نسبة %").tag("pct")
                Text("مبلغ ثابت (ر.س)").tag("fixed")
            }
            if fee.wrappedValue.type == "pct" {
                Picker("من", selection: fee.base) {
                    Text("إجمالي العقد").tag("gross")
                    Text("الصافي بعد الضريبة").tag("net")
                }
            }
        } header: { Text(title) }
    }

    /// How the expected value divides under these fees, as «شريط الحساب» of the contract settings does.
    private var trail: some View {
        let value = Double(valueHalalas) / 100
        let vat = ReceiptRules.riyals(vatPct) ?? 0
        let gross = vatIncluded ? value : value * (1 + vat / 100)
        let net = vatIncluded ? value / (1 + vat / 100) : value
        func amount(_ f: Fee) -> Double {
            let v = ReceiptRules.riyals(f.v) ?? 0
            return f.type == "fixed" ? v : (f.base == "net" ? net : gross) * v / 100
        }
        // As finCalc: marketing always comes off the execution budget; «داخلي» only adds it to profit.
        let available = gross - amount(exec) - amount(mkt) - amount(cb) - amount(cf)
        return Section {
            HStack { Text("القيمة المتوقعة"); Spacer(); Text(Fmt.sar(Int((gross * 100).rounded()))).environment(\.layoutDirection, .leftToRight) }
            HStack {
                Text("المتاح للتنفيذ").bold()
                Spacer()
                Text(Fmt.sar(Int((available * 100).rounded()))).bold().foregroundStyle(available >= 0 ? Buad.successInk : Buad.dangerInk)
                    .environment(\.layoutDirection, .leftToRight)
            }
        } header: { Text("شريط الحساب") } footer: {
            Text("تقدير من القيمة المتوقعة للفرصة؛ تتبع القيمة الفعلية السعر المتفق عليه عند التحويل.")
        }
    }

    private func plain(_ v: Double) -> String { v == 0 ? "" : (v == v.rounded() ? String(Int(v)) : String(v)) }

    private func load() async {
        guard info == nil else { return }
        do {
            let i = try await APIClient.shared.contractDraft(opportunityId)
            contractNo = i.string("contractNo"); contractDate = Fmt.date(i.string("contractDate"))
            vatIncluded = i.bool("vatIncluded"); vatPct = plain(i.number("vatPct")).isEmpty ? "0" : plain(i.number("vatPct"))
            type = i.string("type").isEmpty ? "other" : i.string("type"); location = i.string("location")
            startDate = Fmt.date(i.string("startDate")); endDate = Fmt.date(i.string("endDate")); payDate = Fmt.date(i.string("payDate"))
            if i.canFees {
                func fee(_ k: String) -> Fee { Fee(v: plain(i.number("\(k)V")), type: i.string("\(k)Type").isEmpty ? "pct" : i.string("\(k)Type"), base: i.string("\(k)Base").isEmpty ? "gross" : i.string("\(k)Base")) }
                exec = fee("exec"); mkt = fee("mkt"); cb = fee("cb"); cf = fee("cf")
                mktInternal = i.bool("mktInternal")
            }
            info = i
            baseline = snapshot
            started = true
        } catch {
            session.handle(error)
            self.error = (error as? APIError)?.message ?? APIError.network.message
        }
    }

    private func save() async {
        func num(_ t: String) -> Double? { t.trimmingCharacters(in: .whitespaces).isEmpty ? 0 : ReceiptRules.riyals(t) }
        guard let vat = num(vatPct), vat >= 0, vat <= 100 else { error = "نسبة الضريبة بين 0 و100."; return }
        var body: [String: Any] = [
            "contractNo": contractNo.trimmingCharacters(in: .whitespaces),
            "contractDate": contractDate.map(Fmt.isoDay) ?? "",
            "vatIncluded": vatIncluded, "vatPct": vat, "type": type,
            "location": location.trimmingCharacters(in: .whitespaces),
            "startDate": startDate.map(Fmt.isoDay) ?? "", "endDate": endDate.map(Fmt.isoDay) ?? "", "payDate": payDate.map(Fmt.isoDay) ?? "",
        ]
        if canFees {
            for (key, fee) in [("exec", exec), ("mkt", mkt), ("cb", cb), ("cf", cf)] {
                guard let v = num(fee.v), v >= 0 else { error = "قيمة الرسوم غير صحيحة."; return }
                if fee.type == "pct" && v > 100 { error = "النسبة لا تتجاوز 100%."; return }
                body["\(key)V"] = v; body["\(key)Type"] = fee.type; body["\(key)Base"] = fee.base
            }
            body["mktInternal"] = mktInternal
        }
        error = nil
        busy = true
        defer { busy = false }
        do {
            try await APIClient.shared.saveContractDraft(opportunityId, body)
            Haptic.success()
            saved()
            dismiss()
        } catch {
            session.handle(error)
            if case .rejected(let code) = (error as? APIError) ?? .network, code == "already_converted" {
                self.error = "تحوّلت الفرصة إلى مشروع. عدّل إعدادات العقد من المشروع نفسه."
            } else {
                self.error = (error as? APIError)?.message ?? "تعذّر الحفظ، حاول مرة أخرى."
            }
        }
    }
}
