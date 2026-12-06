import Foundation

/// GET /api/product-requests/:id/contract: «تجهيز العقد», the settings a project starts with once
/// the opportunity is won. Read leniently (the fees are absent for roles that may not see them).
struct ContractDraftInfo {
    let converted: Bool
    let saved: Bool
    let canFees: Bool
    let values: [String: Any]

    init(json: Any) throws {
        guard let root = json as? [String: Any] else { throw APIError.decoding }
        converted = (root["converted"] as? Bool) ?? false
        saved = (root["saved"] as? Bool) ?? false
        canFees = (root["canFees"] as? Bool) ?? false
        values = (root["values"] as? [String: Any]) ?? [:]
    }

    func string(_ k: String) -> String { (values[k] as? String) ?? "" }
    func bool(_ k: String) -> Bool { (values[k] as? Bool) ?? false }
    func number(_ k: String) -> Double { (values[k] as? NSNumber)?.doubleValue ?? 0 }
}
