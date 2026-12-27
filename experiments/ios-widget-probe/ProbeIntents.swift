import AppIntents
import Foundation

enum ProbeKind: String, AppEnum {
    case income, expense
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Тип операции"
    static var caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .income: "Доход", .expense: "Расход"
    ]
    var label: String { self == .income ? "Доход" : "Расход" }
}

enum ProbeCategory: String, AppEnum {
    case notSelected, categoryA, categoryB
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Тестовая категория"
    static var caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .notSelected: "Не выбрано", .categoryA: "Категория А", .categoryB: "Категория Б"
    ]
    var label: String {
        switch self {
        case .notSelected: return "Не выбрано"
        case .categoryA: return "Категория А"
        case .categoryB: return "Категория Б"
        }
    }
}

// Control action: verifies a widget button executes even if prompts are unsupported.
struct WidgetPingIntent: AppIntent {
    static var title: LocalizedStringResource = "Проверка кнопки"
    static var openAppWhenRun = false
    func perform() async throws -> some IntentResult {
        try ProbeStore.modify { $0.status = "Кнопка виджета сработала" }
        return .result()
    }
}

// Direct widget buttons receive assigned sentinel values. Explicit prompting is
// the hypothesis being tested; some hosts do not support requestValue at all.
struct WidgetOperationIntent: AppIntent {
    static var title: LocalizedStringResource = "Тестовая операция из виджета"
    static var openAppWhenRun = false
    @Parameter(title: "Тип") var kind: ProbeKind
    @Parameter(title: "Сумма") var amount: Double
    @Parameter(title: "Категория") var category: ProbeCategory

    init() {}
    init(kind: ProbeKind) {
        self.kind = kind
        self.amount = 0
        self.category = .notSelected
    }

    func perform() async throws -> some IntentResult {
        var value = amount
        if value == 0 {
            ProbeStore.mark("Запрашиваем сумму…")
            // Intentionally propagate framework errors, including restart/cancel.
            value = try await $amount.requestValue("Введите тестовую сумму")
        }
        var selection = category
        if selection == .notSelected {
            ProbeStore.mark("Запрашиваем категорию…")
            selection = try await $category.requestValue("Выберите тестовую категорию")
        }
        try ProbeStore.post(amount: value, kind: kind, category: selection)
        return .result()
    }
}

// Control experiment in the Shortcuts host, without forcing a foreground app.
struct ShortcutOperationIntent: AppIntent {
    static var title: LocalizedStringResource = "MoneyStat Probe: тестовая операция"
    static var openAppWhenRun = false
    @Parameter(title: "Тип") var kind: ProbeKind
    @Parameter(title: "Сумма") var amount: Double
    @Parameter(title: "Категория") var category: ProbeCategory

    static var parameterSummary: some ParameterSummary {
        Summary("\(\.$kind) на \(\.$amount), категория \(\.$category)")
    }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        try ProbeStore.post(amount: amount, kind: kind, category: category)
        return .result(dialog: "Тестовая операция сохранена.")
    }
}
