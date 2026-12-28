import AppIntents
import Foundation

struct ToggleAccountsIntent: AppIntent {
    static var title: LocalizedStringResource = "Открыть список счетов"
    static var openAppWhenRun = false
    func perform() async throws -> some IntentResult {
        try ProbeStore.change { $0.expanded.toggle(); $0.event = "Список счетов" }
        return .result()
    }
}
struct SelectAccountIntent: AppIntent {
    static var title: LocalizedStringResource = "Выбрать тестовый счёт"
    static var openAppWhenRun = false
    @Parameter(title: "Счёт") var accountID: String
    init() {}
    init(accountID: String) { self.accountID = accountID }
    func perform() async throws -> some IntentResult {
        try ProbeStore.change {
            guard $0.accounts.contains(where: { $0.id == accountID }) else { return }
            $0.selectedID = accountID
            $0.expanded = false
            $0.event = "Выбран счёт: \($0.selected?.name ?? "—")"
        }
        return .result()
    }
}
struct TestAmountIntent: AppIntent {
    static var title: LocalizedStringResource = "Изменить тестовый баланс"
    static var openAppWhenRun = false
    @Parameter(title: "Счёт") var accountID: String
    @Parameter(title: "Сумма в копейках") var delta: Int
    init() {}
    init(accountID: String, delta: Int) { self.accountID = accountID; self.delta = delta }
    func perform() async throws -> some IntentResult {
        guard delta == 10_000 || delta == -10_000 else { return .result() }
        try ProbeStore.change {
            guard let index = $0.accounts.firstIndex(where: { $0.id == accountID }) else { return }
            $0.accounts[index].balanceMinor += Int64(delta)
            $0.event = "Тест \(delta > 0 ? "+100" : "−100") · \($0.accounts[index].name)"
        }
        return .result()
    }
}
