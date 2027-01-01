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

    static func read() -> [WidgetAccount] {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return [] }
        return (try? JSONDecoder().decode([WidgetAccount].self, from: data)) ?? []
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
        let data = try JSONEncoder().encode(accounts)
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
