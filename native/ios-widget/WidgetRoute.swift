import Foundation
import Capacitor

// No App Groups, state files, tokens or access to the finance database.
enum WidgetRouteInbox {
    static let event = Notification.Name("MoneyStatWidgetRouteAvailable")
    private static let lock = NSLock()
    private static var pending: String?

    @discardableResult
    static func receive(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "moneystat-widget",
              url.host?.lowercased() == "operation",
              url.query == nil, url.fragment == nil, url.user == nil,
              url.password == nil, url.port == nil,
              ["/income", "/expense"].contains(url.path) else { return false }
        let kind = String(url.path.dropFirst())
        lock.lock()
        pending = kind
        lock.unlock()
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: event, object: nil)
        }
        return true
    }

    static func take() -> String? {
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
        CAPPluginMethod(name: "takePending", returnType: CAPPluginReturnPromise)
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
        if let kind = WidgetRouteInbox.take() { call.resolve(["kind": kind]) }
        else { call.resolve() }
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
