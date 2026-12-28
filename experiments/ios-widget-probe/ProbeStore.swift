import Foundation
import Security
import WidgetKit

// Isolated synthetic data. Never opens MoneyStat, its credentials or ledger.
struct ProbeAccount: Codable, Identifiable {
    let id: String
    let name: String
    var balanceMinor: Int64
}
struct ProbeState: Codable {
    var marker: String
    var accounts: [ProbeAccount] = [
        .init(id: "main", name: "Основной", balanceMinor: 1_000_000),
        .init(id: "saving", name: "Копилка", balanceMinor: 2_500_000),
        .init(id: "cash", name: "Наличные", balanceMinor: 350_000)
    ]
    var selectedID = "main"
    var expanded = false
    var event = "Создано в приложении"
    var source = "app"
    var timestamp = Date()
    var selected: ProbeAccount? { accounts.first { $0.id == selectedID } }
    static func fresh() -> Self {
        .init(marker: String(UUID().uuidString.prefix(8)))
    }
}
struct ProbeRead {
    var state: ProbeState?
    var group: String?
    var status: OSStatus
    var attempts: String
    var message: String { "OSStatus: \(status)" }
}
struct ProbeFailure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

enum ProbeStore {
    private static let service = "app.moneystat.widgetprobe.keychain.v1"
    private static let suffix = "app.moneystat.widgetprobe.shared"
    static var source: String {
        Bundle.main.bundleURL.pathExtension == "appex" ? "extension" : "app"
    }

    private static func query(_ group: String?, account: String = "synthetic-state") -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrSynchronizable as String: false
        ]
        if let group { q[kSecAttrAccessGroup as String] = group }
        return q
    }

    // Only inspect a brand-new synthetic item created by this probe.
    // Its returned access-group attribute reveals the prefix after re-signing.
    private static let defaultGroup: String? = {
        let control = "control-\(UUID().uuidString)"
        var q = query(nil, account: control)
        q[kSecValueData as String] = Data("probe".utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        q[kSecReturnAttributes as String] = true
        var item: CFTypeRef?
        let status = SecItemAdd(q as CFDictionary, &item)
        guard status == errSecSuccess else { return nil }
        let attrs = item as? [String: Any]
        let group = attrs?[kSecAttrAccessGroup as String] as? String
        SecItemDelete(query(group, account: control) as CFDictionary)
        return group
    }()

    private static func profilePrefix(_ url: URL) -> String? {
        let profile = url.appendingPathComponent("embedded.mobileprovision")
        guard let data = try? Data(contentsOf: profile),
              let start = data.range(of: Data("<?xml".utf8)),
              let end = data.range(of: Data("</plist>".utf8)),
              start.lowerBound < end.upperBound,
              let object = try? PropertyListSerialization.propertyList(
                from: data.subdata(in: start.lowerBound..<end.upperBound), options: [], format: nil),
              let plist = object as? [String: Any] else { return nil }
        return (plist["ApplicationIdentifierPrefix"] as? [String])?.first
    }

    private static var candidates: [String] {
        var result: [String] = []
        let host = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
        let inferred = defaultGroup.flatMap { $0.split(separator: ".").first }.map(String.init)
        for prefix in [inferred,
                       profilePrefix(Bundle.main.bundleURL), profilePrefix(host)].compactMap({ $0 }) {
            let group = "\(prefix).\(suffix)"
            if !result.contains(group) { result.append(group) }
        }
        // Never inspect unrelated items; the nil query is still scoped to the
        // exact synthetic service/account and may detect a re-signed shared default.
        return result
    }

    private static func readOne(_ group: String?) -> ProbeRead {
        var q = query(group)
        q[kSecReturnAttributes as String] = true
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &item)
        let attrs = item as? [String: Any]
        let actual = attrs?[kSecAttrAccessGroup as String] as? String ?? group
        let state = (attrs?[kSecValueData as String] as? Data).flatMap {
            try? JSONDecoder().decode(ProbeState.self, from: $0)
        }
        return .init(state: state, group: actual, status: status, attempts: "")
    }

    static func read() -> ProbeRead {
        var entries: [String] = []
        var last = ProbeRead(state: nil, group: nil, status: errSecItemNotFound, attempts: "")
        for group in candidates.map({ Optional($0) }) + [nil] {
            var result = readOne(group)
            entries.append("\(group ?? "default"): \(result.status)")
            result.attempts = entries.joined(separator: "\n")
            if result.state != nil { return result }
            last = result
        }
        return last
    }

    private static func write(_ state: ProbeState, group: String?) throws -> OSStatus {
        let data = try JSONEncoder().encode(state)
        let q = query(group)
        let updated = SecItemUpdate(q as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        guard updated == errSecItemNotFound else { return updated }
        var add = q
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(add as CFDictionary, nil)
    }

    static func reset() throws -> String {
        let state = ProbeState.fresh()
        var attempts: [String] = []
        for group in candidates.map({ Optional($0) }) + [nil] {
            let status = try write(state, group: group)
            attempts.append("\(group ?? "default"): \(status)")
            if status == errSecSuccess {
                let verify = readOne(group)
                guard verify.state?.marker == state.marker else {
                    throw ProbeFailure(message: "Запись не подтверждена: \(verify.status)")
                }
                WidgetCenter.shared.reloadAllTimelines()
                return attempts.joined(separator: "\n")
            }
        }
        throw ProbeFailure(message: attempts.joined(separator: "\n"))
    }

    static func change(_ update: (inout ProbeState) -> Void) throws {
        let result = read()
        guard var state = result.state, let group = result.group else {
            throw ProbeFailure(message: "Нет общей тестовой записи: \(result.attempts)")
        }
        update(&state)
        state.source = source
        state.timestamp = .now
        let status = try write(state, group: group)
        guard status == errSecSuccess else { throw ProbeFailure(message: "Запись: \(status)") }
        WidgetCenter.shared.reloadAllTimelines()
    }
}
