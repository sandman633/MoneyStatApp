import Foundation
import Capacitor

// No App Groups, state files, tokens or access to the finance database.
enum WidgetRouteInbox {
    static let event = Notification.Name("MoneyStatWidgetRouteAvailable")
    private static let lock = NSLock()
    private static var pending: [String: String]?

    @discardableResult
    static func receive(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "moneystat-widget",
              url.host?.lowercased() == "operation",
              url.fragment == nil, url.user == nil,
              url.password == nil, url.port == nil,
              ["/income", "/expense", "/overview"].contains(url.path) else { return false }
        let kind = String(url.path.dropFirst())
        var route = ["kind": kind]
        if url.query != nil {
            guard let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
                  items.count == 1, items[0].name == "ref",
                  let value = items[0].value, UUID(uuidString: value) != nil else { return false }
            route["ref"] = value.lowercased()
        }
        lock.lock()
        pending = route
        lock.unlock()
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: event, object: nil)
        }
        return true
    }

    static func take() -> [String: String]? {
        lock.lock()
        defer { lock.unlock() }
        let result = pending
        pending = nil
        return result
    }
}

@objc(WidgetRoutePlugin)
public class WidgetRoutePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WidgetRoutePlugin"
    public let jsName = "WidgetRoute"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "takePending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateTheme", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateAccounts", returnType: CAPPluginReturnPromise)
    ]
    private var observer: NSObjectProtocol?

    public override func load() {
        observer = NotificationCenter.default.addObserver(
            forName: WidgetRouteInbox.event, object: nil, queue: .main
        ) { [weak self] _ in
            self?.notifyListeners("widgetRouteAvailable", data: [:])
        }
    }

    @objc func takePending(_ call: CAPPluginCall) {
        if let route = WidgetRouteInbox.take() { call.resolve(route) }
        else { call.resolve() }
    }

    private let writer = DispatchQueue(label: "app.moneystat.mobile.widget-snapshot")
    @objc func updateTheme(_ call: CAPPluginCall) {
        guard let mode = call.getString("mode"), ["system", "dark", "light"].contains(mode),
              let hue = call.getInt("hue"), (0...359).contains(hue) else {
            call.reject("Invalid widget theme")
            return
        }
        writer.async {
            do {
                try WidgetStore.publishTheme(WidgetTheme(mode: mode, hue: hue))
                call.resolve()
            } catch { call.reject("Unable to update widget theme") }
        }
    }

    @objc func updateAccounts(_ call: CAPPluginCall) {
        guard let rows = call.getArray("accounts", JSObject.self) else {
            call.reject("Missing accounts")
            return
        }
        let accounts: [WidgetAccount] = rows.compactMap { row in
            guard let ref = row["ref"] as? String, UUID(uuidString: ref) != nil,
                  let name = row["name"] as? String, let balance = row["balance"] as? String,
                  let preferred = row["preferred"] as? Bool else { return nil }
            return WidgetAccount(ref: ref, name: String(name.prefix(100)),
                                 balance: balance, preferred: preferred)
        }
        guard accounts.count == rows.count else { call.reject("Invalid accounts"); return }
        writer.async {
            do {
                try WidgetStore.publish(accounts)
                call.resolve()
            } catch { call.reject("Unable to update widget") }
        }
    }

    deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
    }
}

@objc(MoneyStatViewController)
public class MoneyStatViewController: CAPBridgeViewController {
    public override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(WidgetRoutePlugin())
    }
}
