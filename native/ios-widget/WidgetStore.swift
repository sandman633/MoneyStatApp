import Foundation
import Security
import WidgetKit

struct WidgetAccount: Codable, Equatable, Identifiable {
    let ref: String
    let name: String
    let balance: String
    let preferred: Bool
    var id: String { ref }
}

struct WidgetTheme: Codable, Equatable {
    let mode: String
    let hue: Int
    static let standard = WidgetTheme(mode: "system", hue: 215)
}

// Only the app writes balances. The extension stores its UI state separately.
enum WidgetStore {
    static let kind = "MoneyStatQuickWidget"
    // Use the shared default group of the re-signed app and extension, as in
    // the successful probe. Never fall back to a file or a network request.
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "app.moneystat.mobile.quickwidget.v1",
        kSecAttrAccount as String: "active-accounts",
        kSecAttrSynchronizable as String: false
    ]

    // Keep the existing account format and deletion semantics on sign-out.
    private static let themeQuery: [String: Any] = {
        var item = query
        item[kSecAttrAccount as String] = "appearance"
        return item
    }()

    static func readTheme() -> WidgetTheme { decode(themeQuery) ?? .standard }
    static func read() -> [WidgetAccount] { decode(query) ?? [] }

    private static func decode<T: Decodable>(_ query: [String: Any]) -> T? {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    static func publish(_ accounts: [WidgetAccount]) throws {
        if accounts.isEmpty {
            let status = SecItemDelete(query as CFDictionary)
            guard status != errSecItemNotFound else { return }
            WidgetCenter.shared.reloadTimelines(ofKind: kind)
            guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
            return
        }
        guard read() != accounts else { return }
        try write(accounts, to: query)
    }

    static func publishTheme(_ theme: WidgetTheme) throws {
        guard readTheme() != theme else { return }
        try write(theme, to: themeQuery)
    }

    private static func write<T: Encodable>(_ value: T, to query: [String: Any]) throws {
        let data = try JSONEncoder().encode(value)
        let values = [kSecValueData as String: data]
        var status = SecItemUpdate(query as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            var item = query
            item[kSecValueData as String] = data
            item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
        WidgetCenter.shared.reloadTimelines(ofKind: kind)
    }
}
