import Foundation
import WidgetKit

// Synthetic data only. No MoneyStat account, network or real ledger is accessed.
struct ProbeState: Codable {
    var balanceMinor: Int64 = 1_000_000
    var status = "Ожидает проверки"
    var source = "—"
    var timestamp = Date()
    var hostMarker = ""
}

enum ProbeStore {
    static let originalGroup = "group.app.moneystat.widgetprobe"

    static var source: String {
        Bundle.main.bundleURL.pathExtension == "appex" ? "extension" : "app"
    }

    // Some sideloaders rewrite group identifiers. Read the provisioned candidate
    // names, if present, but require a real readable/writable container.
    static var groupCandidates: [String] {
        var groups = [originalGroup]
        for bundleURL in [Bundle.main.bundleURL,
                          Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()] {
            let profile = bundleURL.appendingPathComponent("embedded.mobileprovision")
            guard let data = try? Data(contentsOf: profile),
                  let start = data.range(of: Data("<?xml".utf8)),
                  let end = data.range(of: Data("</plist>".utf8)),
                  start.lowerBound < end.upperBound,
                  let object = try? PropertyListSerialization.propertyList(
                    from: data.subdata(in: start.lowerBound..<end.upperBound), options: [], format: nil),
                  let plist = object as? [String: Any],
                  let entitlements = plist["Entitlements"] as? [String: Any],
                  let ids = entitlements["com.apple.security.application-groups"] as? [String]
            else { continue }
            for id in ids where id.hasPrefix("group.") && id.contains("moneystat.widgetprobe") && !id.contains("*") && !groups.contains(id) {
                groups.append(id)
            }
        }
        // Prefer the provisioner's actual groups if the original wasn't retained.
        return groups
    }

    static var shared: (String, URL)? {
        for id in groupCandidates {
            guard let directory = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id) else { continue }
            let check = directory.appendingPathComponent("probe-write-\(source).txt")
            do {
                try Data(source.utf8).write(to: check, options: .atomic)
                guard try Data(contentsOf: check) == Data(source.utf8) else { continue }
                return (id, directory)
            } catch { continue }
        }
        return nil
    }

    static var local: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    }

    static func read(from directory: URL) -> ProbeState {
        guard let data = try? Data(contentsOf: directory.appendingPathComponent("probe-state.json")),
              let state = try? JSONDecoder().decode(ProbeState.self, from: data) else { return ProbeState() }
        return state
    }

    static func state() -> ProbeState { read(from: shared?.1 ?? local) }

    static func modify(_ update: (inout ProbeState) -> Void) throws {
        let directory = shared?.1 ?? local
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var state = read(from: directory)
        update(&state)
        state.timestamp = Date()
        state.source = source
        try JSONEncoder().encode(state).write(to: directory.appendingPathComponent("probe-state.json"), options: .atomic)
        WidgetCenter.shared.reloadAllTimelines()
    }

    static func mark(_ status: String) {
        try? modify { $0.status = status }
    }

    static func reset() throws {
        try modify {
            $0 = ProbeState()
            $0.hostMarker = String(UUID().uuidString.prefix(8))
            $0.status = "Метка приложения создана"
        }
    }

    static func post(amount: Double, kind: ProbeKind, category: ProbeCategory) throws {
        guard amount.isFinite, amount > 0, amount <= 1_000_000,
              category != .notSelected else { throw ProbeError.invalid }
        let scaled = (amount * 100).rounded()
        guard scaled >= 1, abs(scaled - amount * 100) < 0.00001 else { throw ProbeError.invalid }
        let minor = Int64(scaled)
        try modify {
            $0.balanceMinor += kind == .income ? minor : -minor
            $0.status = "\(kind.label): \(amount.formatted()) ₽ · \(category.label)"
        }
    }
}

enum ProbeError: LocalizedError {
    case invalid
    var errorDescription: String? { "Введите положительную сумму (до двух знаков после запятой) и выберите категорию." }
}
