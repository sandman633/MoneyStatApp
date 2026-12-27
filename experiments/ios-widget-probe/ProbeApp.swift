import SwiftUI
import WidgetKit

@main
struct WidgetProbeApp: App {
    var body: some Scene {
        WindowGroup { ProbeScreen() }
    }
}

struct ProbeScreen: View {
    @State private var state = ProbeStore.state()
    @State private var group = ProbeStore.shared?.0
    @State private var error = ""
    @Environment(\.scenePhase) private var scene

    func refresh() {
        group = ProbeStore.shared?.0
        state = ProbeStore.state()
        WidgetCenter.shared.reloadAllTimelines()
    }

    var body: some View {
        NavigationStack {
            List {
                Section("Подпись и хранилище") {
                    Text(group.map { "App Group: \($0)" } ?? "App Group: недоступна")
                    Text("Bundle ID: \(Bundle.main.bundleIdentifier ?? "—")")
                    Text("Метка: \(state.hostMarker.isEmpty ? "—" : state.hostMarker)")
                    Text("Источник: \(state.source)")
                }
                Section("Тестовые данные") {
                    Text("Баланс: \((Double(state.balanceMinor) / 100).formatted(.number.precision(.fractionLength(2)))) ₽")
                    Text(state.status)
                    Text(state.timestamp.formatted(date: .omitted, time: .standard))
                    Button("Создать метку и сбросить тест") {
                        do { try ProbeStore.reset(); error = ""; refresh() }
                        catch { self.error = error.localizedDescription }
                    }
                    Button("Обновить диагностику") { refresh() }
                    if !error.isEmpty { Text(error).foregroundStyle(.red) }
                }
                Section("Проверка") {
                    Text("Создайте метку, вернитесь на домашний экран и добавьте виджет MoneyStat Probe 4×2. Сравните метку, нажмите «Тест», затем «Расход» и попробуйте ввести сумму и категорию.")
                    Text("После проверки снова откройте это приложение. Данные исключительно тестовые.")
                }
            }
            .navigationTitle("MoneyStat Probe")
            .onChange(of: scene) { _, phase in if phase == .active { refresh() } }
        }
    }
}
