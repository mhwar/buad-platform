import Foundation

// The project page's reads, shaped exactly as the API sends them (v2/apps/api/src/modules).
// Units differ by route, so every amount is turned into halalas here and shown with Fmt.sar:
//   halalas: finance entries, receipts, project expectedValue
//   riyals:  finance summary, finance `received`, payment schedule amounts
// Nothing is added up or derived in the app; each figure is the server's.

extension KeyedDecodingContainer {
    /// A riyal amount (possibly fractional) as whole halalas.
    func halalasFromRiyals(_ key: Key) -> Int {
        if let v = try? decodeIfPresent(Double.self, forKey: key) { return Int((v * 100).rounded()) }
        if let v = try? decodeIfPresent(String.self, forKey: key), let n = Double(v) { return Int((n * 100).rounded()) }
        return 0
    }

    /// The same, or nil when the key is not sent (a field an older server does not have yet).
    func optionalHalalasFromRiyals(_ key: Key) -> Int? {
        if let v = try? decodeIfPresent(Double.self, forKey: key) { return Int((v * 100).rounded()) }
        if let v = try? decodeIfPresent(String.self, forKey: key), let n = Double(v) { return Int((n * 100).rounded()) }
        return nil
    }

    func double(_ key: Key) -> Double {
        if let v = try? decodeIfPresent(Double.self, forKey: key) { return v }
        if let v = try? decodeIfPresent(String.self, forKey: key), let n = Double(v) { return n }
        return 0
    }
}

// MARK: GET /api/projects/:id

struct ProjectDetail: Decodable {
    let id: String
    let name: String
    let number: String
    let type: String
    let status: String
    let clientId: String
    let external: Bool
    let closed: Bool
    let closeNote: String
    let archived: Bool
    /// «قيمة العقد المتوقعة», halalas as stored.
    let expectedValue: Int
    let productId: String
    let packageId: String
    let location: String
    let startDate: String
    let endDate: String
    let payDate: String
    let visibility: String
    let notes: String
    let createdAt: Int
    let updatedAt: Int
    let serviceName: String
    let packageName: String
    let clientName: String
    let clientArchived: Bool
    let financeExists: Bool
    /// «بدأ كفرصة»: the opportunity this project came from (only when the role may see sales).
    let originId: String
    let originName: String
    let originQuote: String

    private enum Keys: String, CodingKey { case project, service, client, financeExists, origin }
    private enum O: String, CodingKey { case opportunity, quote }
    private enum OO: String, CodingKey { case id, name }
    private enum OQ: String, CodingKey { case number }
    private enum P: String, CodingKey {
        case id, name, number, type, status, clientId, external, closedAt, closeNote, archivedAt, expectedValue, productId
        case packageId, location, startDate, endDate, payDate, visibility, notes, createdAt, updatedAt
    }
    private enum S: String, CodingKey { case productName, packageName }
    private enum C: String, CodingKey { case name, archivedAt }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let p = try c.nestedContainer(keyedBy: P.self, forKey: .project)
        id = p.string(.id); name = p.string(.name); number = p.string(.number); type = p.string(.type)
        status = p.string(.status); clientId = p.string(.clientId); external = p.bool(.external)
        closed = (p.optionalInt(.closedAt) ?? 0) > 0; closeNote = p.string(.closeNote)
        archived = (p.optionalInt(.archivedAt) ?? 0) > 0
        expectedValue = p.int(.expectedValue); productId = p.string(.productId); packageId = p.string(.packageId)
        location = p.string(.location)
        startDate = p.string(.startDate)
        endDate = p.string(.endDate)
        payDate = p.string(.payDate)
        visibility = p.string(.visibility)
        notes = p.string(.notes)
        createdAt = p.int(.createdAt); updatedAt = p.int(.updatedAt)
        let s = try? c.nestedContainer(keyedBy: S.self, forKey: .service)
        serviceName = s?.string(.productName) ?? ""
        packageName = s?.string(.packageName) ?? ""
        let cl = try? c.nestedContainer(keyedBy: C.self, forKey: .client)
        clientName = cl?.string(.name) ?? ""
        clientArchived = (cl?.optionalInt(.archivedAt) ?? 0) > 0
        financeExists = c.bool(.financeExists)
        let o = try? c.nestedContainer(keyedBy: O.self, forKey: .origin)
        let oo = try? o?.nestedContainer(keyedBy: OO.self, forKey: .opportunity)
        originId = oo?.string(.id) ?? ""
        originName = oo?.string(.name) ?? ""
        originQuote = (try? o?.nestedContainer(keyedBy: OQ.self, forKey: .quote))?.string(.number) ?? ""
    }
}

/// A report kept with a project (modules/project-reports.ts): the file itself is fetched on demand.
struct ProjectReport: Decodable, Identifiable {
    let reference: String
    let digest: String
    let review: String
    let createdBy: String
    var protectedFile: Bool { kind == "signed" || kind == "annex" }
    var reviewLabel: String {
        review == "verified" ? "تم التحقق" : review == "rejected" ? "مرفوض" : "قيد التحقق"
    }
    let id: String
    let title: String
    let kind: String
    let reportDate: String
    let note: String
    let fileName: String
    let mime: String
    let size: Int
    let createdAt: Int

    private enum K: String, CodingKey { case id, title, kind, reportDate, note, fileName, mime, size, createdAt, reference, digest, review, createdBy }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        reference = c.string(.reference); digest = c.string(.digest)
        review = c.string(.review); createdBy = c.string(.createdBy)
        id = c.string(.id); title = c.string(.title); kind = c.string(.kind); reportDate = c.string(.reportDate)
        note = c.string(.note); fileName = c.string(.fileName); mime = c.string(.mime)
        size = c.int(.size); createdAt = c.int(.createdAt)
    }
}

struct ProjectReportsEnvelope: Decodable { let items: [ProjectReport] }

// MARK: GET /api/projects/:id/finance

struct FinanceEntry: Decodable, Identifiable {
    let id: String
    let date: String
    let description: String
    let cat: String
    let type: String
    let amount: Int
    let status: String
    let note: String
    let supplierName: String
    let cfKind: String
    let taxInvoice: Bool
    let vatAmount: Int
    let supplierVatNo: String
    let invoiceNo: String
    let invoiceDate: String
    let source: String
    /// The receipt or invoice attached to the entry (asset id); "" = none.
    let assetId: String
    /// «يتضمن هامش ربح»: the company's profit inside an expense, a percentage or a fixed amount.
    let profitMargin: Double
    let profitMarginType: String
    /// The part of an expense taken out of the profit instead of «المتبقي للتنفيذ» (halalas; 0 from an older server).
    let fromProfit: Int

    private enum K: String, CodingKey {
        case id, date, description, cat, type, amount, status, note, supplierName
        case cfKind, taxInvoice, vatAmount, supplierVatNo, invoiceNo, invoiceDate, source, assetId, profitMargin, profitMarginType, fromProfit
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = c.string(.id)
        date = c.string(.date)
        description = c.string(.description)
        cat = c.string(.cat)
        type = c.string(.type)
        amount = c.int(.amount)
        status = c.string(.status)
        note = c.string(.note)
        supplierName = c.string(.supplierName)
        cfKind = c.string(.cfKind)
        taxInvoice = c.bool(.taxInvoice)
        vatAmount = c.int(.vatAmount)
        supplierVatNo = c.string(.supplierVatNo)
        invoiceNo = c.string(.invoiceNo)
        invoiceDate = c.string(.invoiceDate)
        source = c.string(.source)
        assetId = c.string(.assetId)
        profitMargin = c.double(.profitMargin)
        profitMarginType = c.string(.profitMarginType).isEmpty ? "pct" : c.string(.profitMarginType)
        fromProfit = c.optionalInt(.fromProfit) ?? 0
    }
}

struct Receipt: Decodable, Identifiable {
    let id: String
    let date: String
    let amount: Int
    let note: String
    let approved: Bool

    private enum K: String, CodingKey { case id, date, amount, note, approvedAt }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = c.string(.id)
        date = c.string(.date)
        amount = c.int(.amount)
        note = c.string(.note)
        approved = c.optionalInt(.approvedAt) != nil
    }
}

struct ProjectFinance: Decodable {
    struct Summary {
        let grossTotal: Int
        let totalDeductions: Int
        let pendingExpenses: Int
        let profit: Int
        let remaining: Int
        let remainingFromGross: Int
        let execAmt: Int
        let mkt: Int
        let cb: Int
        let cfAmt: Int
        let available: Int
        let opExpenses: Int
        /// Registered as profit apart from the agreed fees, and expenses borne out of the profit.
        let otherProfit: Int
        let fromProfit: Int
        let remainingExec: Int
        let totalIncome: Int
        let totalExpenses: Int
    }

    let summary: Summary
    let received: Int
    let profitHidden: Bool
    let contractNo: String
    let contractDate: String
    let vatIncluded: Bool
    let vatPct: Double
    let mktInternal: Bool
    let notSetUp: Bool
    /// The contract settings behind the figures (ControlCentre): fees, their bases, the lock and the version.
    let settings: ContractSettings
    let entries: [FinanceEntry]
    let receipts: [Receipt]
    /// Custom category id → label, and budget row id → name, for the entry category names.
    let categoryLabels: [String: String]
    let budgetLabels: [String: String]
    /// The same, in the website's order, for the category picker.
    let customCategories: [NamedItem]
    let budgetItems: [NamedItem]
    /// The planned budget with its amounts (halalas) and notes, and the custom categories' kind.
    let budgetLines: [BudgetLine]
    let categoryKinds: [String: String]

    private enum K: String, CodingKey { case summary, received, profitHidden, ctrl, entries, receipts, categories, budget }
    private enum S: String, CodingKey {
        case grossTotal, totalDeductions, pendingExpenses, profit, remaining, remainingFromGross, execAmt, mkt, cb, cfAmt
        case available, opExpenses, otherProfit, fromProfit, remainingExec, totalIncome, totalExpenses
    }
    private enum Ctrl: String, CodingKey {
        case contractNo, contractDate, contractValue, cvLocked, vatIncluded, vatPct, mktInternal, version
        case execV, execType, execBase, mktV, mktType, mktBase, cbV, cbType, cbBase, cfV, cfType, cfBase
    }

    private struct Named: Decodable {
        let id: String
        let text: String
        let amount: Int
        let note: String
        let type: String
        private enum K: String, CodingKey { case id, label, name, amount, note, type }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            id = c.string(.id)
            amount = c.optionalInt(.amount) ?? 0
            note = c.string(.note)
            type = c.string(.type)
            let label = c.string(.label)
            text = label.isEmpty ? c.string(.name) : label
        }
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        let s = try c.nestedContainer(keyedBy: S.self, forKey: .summary)
        summary = Summary(
            grossTotal: s.halalasFromRiyals(.grossTotal),
            totalDeductions: s.halalasFromRiyals(.totalDeductions),
            pendingExpenses: s.halalasFromRiyals(.pendingExpenses),
            profit: s.halalasFromRiyals(.profit),
            remaining: s.halalasFromRiyals(.remaining),
            remainingFromGross: s.halalasFromRiyals(.remainingFromGross),
            execAmt: s.halalasFromRiyals(.execAmt),
            mkt: s.halalasFromRiyals(.mkt),
            cb: s.halalasFromRiyals(.cb),
            cfAmt: s.halalasFromRiyals(.cfAmt),
            available: s.halalasFromRiyals(.available),
            opExpenses: s.halalasFromRiyals(.opExpenses),
            otherProfit: s.halalasFromRiyals(.otherProfit),
            fromProfit: s.halalasFromRiyals(.fromProfit),
            remainingExec: s.halalasFromRiyals(.remainingExec),
            totalIncome: s.halalasFromRiyals(.totalIncome),
            totalExpenses: s.halalasFromRiyals(.totalExpenses)
        )
        received = c.halalasFromRiyals(.received)
        profitHidden = c.bool(.profitHidden)
        let ctrl = try c.nestedContainer(keyedBy: Ctrl.self, forKey: .ctrl)
        contractNo = ctrl.string(.contractNo)
        contractDate = ctrl.string(.contractDate)
        vatIncluded = ctrl.bool(.vatIncluded)
        vatPct = ctrl.double(.vatPct)
        mktInternal = ctrl.bool(.mktInternal)
        notSetUp = ctrl.int(.version) == 0
        settings = ContractSettings(
            version: ctrl.int(.version), contractValue: ctrl.int(.contractValue), cvLocked: ctrl.bool(.cvLocked),
            exec: .init(v: ctrl.double(.execV), type: ctrl.string(.execType), base: ctrl.string(.execBase)),
            mkt: .init(v: ctrl.double(.mktV), type: ctrl.string(.mktType), base: ctrl.string(.mktBase)),
            cb: .init(v: ctrl.double(.cbV), type: ctrl.string(.cbType), base: ctrl.string(.cbBase)),
            cf: .init(v: ctrl.double(.cfV), type: ctrl.string(.cfType), base: ctrl.string(.cfBase)))
        entries = (try? c.decode([FinanceEntry].self, forKey: .entries)) ?? []
        receipts = (try? c.decode([Receipt].self, forKey: .receipts)) ?? []
        let cats = (try? c.decode([Named].self, forKey: .categories)) ?? []
        categoryLabels = Dictionary(cats.map { ($0.id, $0.text) }, uniquingKeysWith: { a, _ in a })
        let budget = (try? c.decode([Named].self, forKey: .budget)) ?? []
        budgetLabels = Dictionary(budget.map { ($0.id, $0.text) }, uniquingKeysWith: { a, _ in a })
        customCategories = cats.map { NamedItem(id: $0.id, label: $0.text) }
        budgetItems = budget.map { NamedItem(id: $0.id, label: $0.text) }
        budgetLines = budget.map { BudgetLine(id: $0.id, name: $0.text, amount: $0.amount, note: $0.note) }
        categoryKinds = Dictionary(cats.map { ($0.id, $0.type) }, uniquingKeysWith: { a, _ in a })
    }

    /// Same rule as the website's catLabel (features/finance/labels.ts).
    func categoryName(_ cat: String) -> String {
        if let builtIn = Vocabulary.entryCategory[cat] { return builtIn }
        if cat.hasPrefix("bdg_") { return budgetLabels[String(cat.dropFirst(4))].flatMap { $0.isEmpty ? nil : $0 } ?? "بند ميزانية" }
        return categoryLabels[cat] ?? "تصنيف محذوف"
    }
}

struct NamedItem: Identifiable, Hashable {
    let id: String
    let label: String
}

// MARK: GET /api/receivables/projects/:id

struct ScheduleItem: Decodable, Identifiable {
    let id: String
    let label: String
    let dueDate: String
    let amount: Int
    let status: String
    let receivedAt: String

    private enum K: String, CodingKey { case id, label, dueDate, amount, status, receivedAt }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = c.string(.id)
        label = c.string(.label)
        dueDate = c.string(.dueDate)
        amount = c.halalasFromRiyals(.amount)
        status = c.string(.status)
        receivedAt = c.string(.receivedAt)
    }
}

struct ScheduleEnvelope: Decodable { let items: [ScheduleItem] }

// MARK: GET /api/tasks/projects/:id

struct Stage: Decodable, Identifiable {
    let id: String
    let title: String
    let status: String
    let dueDate: String

    private enum K: String, CodingKey { case id, title, status, dueDate }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = c.string(.id)
        title = c.string(.title)
        status = c.string(.status)
        dueDate = c.string(.dueDate)
    }
}

struct TaskItem: Decodable, Identifiable {
    let id: String
    let title: String
    let status: String
    let priority: String
    let dueDate: String
    let startDate: String
    let stageId: String
    let assigneeId: String
    let assigneeName: String
    let projectId: String
    let projectName: String
    let description: String

    private enum K: String, CodingKey {
        case id, title, status, priority, dueDate, startDate, stageId, assigneeId, assigneeName, projectId, projectName, description
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = c.string(.id)
        title = c.string(.title)
        status = c.string(.status)
        priority = c.string(.priority)
        dueDate = c.string(.dueDate)
        startDate = c.string(.startDate)
        stageId = c.string(.stageId)
        assigneeId = c.string(.assigneeId)
        assigneeName = c.string(.assigneeName)
        projectId = c.string(.projectId)
        projectName = c.string(.projectName)
        description = c.string(.description)
    }

    var overdue: Bool { status != "done" && !dueDate.isEmpty && dueDate < Fmt.todayISO }
}

struct Execution: Decodable {
    let stages: [Stage]
    let tasks: [TaskItem]
    let minutes: Int
    /// The project is linked to a service whose «آلية العمل» can generate the stages.
    let hasService: Bool

    private enum K: String, CodingKey { case stages, tasks, minutes, hasService }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        stages = (try? c.decode([Stage].self, forKey: .stages)) ?? []
        tasks = (try? c.decode([TaskItem].self, forKey: .tasks)) ?? []
        minutes = c.int(.minutes)
        hasService = c.bool(.hasService)
    }
}

// MARK: GET /api/projects/:id/documents

struct DocumentItem: Decodable, Identifiable {
    let version: Int
    let id: String
    let kind: String
    let number: String
    let title: String
    let status: String
    let outgoingNo: String
    let updatedAt: Int

    private enum K: String, CodingKey { case id, kind, number, title, status, outgoingNo, updatedAt, version }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = c.string(.id)
        kind = c.string(.kind)
        number = c.string(.number)
        title = c.string(.title)
        status = c.string(.status)
        version = c.int(.version)
        outgoingNo = c.string(.outgoingNo)
        updatedAt = c.int(.updatedAt)
    }
}

struct DocumentsEnvelope: Decodable { let items: [DocumentItem] }

// MARK: GET /api/finance/vat/invoices?projectId (vat.ts) — amount and vat in riyals.

struct SalesInvoice: Decodable, Identifiable {
    let id: String
    let number: String
    let date: String
    let amount: Int
    let vat: Int
    let receiptId: String
    let note: String
    let assetId: String
    var hasFile: Bool { !assetId.isEmpty }

    private enum K: String, CodingKey { case id, number, date, amount, vat, receiptId, note, assetId }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = c.string(.id)
        number = c.string(.number)
        date = c.string(.date)
        amount = c.halalasFromRiyals(.amount)
        vat = c.halalasFromRiyals(.vat)
        receiptId = c.string(.receiptId)
        note = c.string(.note)
        assetId = c.string(.assetId)
    }
}

struct AssetEnvelope: Decodable { let id: String }

struct SalesInvoicesEnvelope: Decodable { let items: [SalesInvoice] }


/// «إعدادات العقد» as the server holds them. `contractValue` is halalas here (riyals when saved).
struct ContractSettings {
    struct Fee { var v: Double; var type: String; var base: String }
    var version: Int
    var contractValue: Int
    var cvLocked: Bool
    var exec: Fee
    var mkt: Fee
    var cb: Fee
    var cf: Fee
}


/// One row of the planned budget (halalas).
struct BudgetLine: Identifiable, Hashable {
    let id: String
    let name: String
    let amount: Int
    let note: String
}
