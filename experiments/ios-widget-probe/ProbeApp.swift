import SwiftUI
import WidgetKit

@main
struct WidgetProbeApp: App {
    var body: some Scene { WindowGroup { ProbeScreen() } }
}

struct ProbeScreen: View {
    @State private var result = ProbeStore.read()
    @State private var feedback = ""
    @Environment(\.scenePhase) private var scene

    func refresh() { result = ProbeStore.read(); WidgetCenter.shared.reloadAllTimelines() }
    var body: some View {
        NavigationStack {
            List {
                Section("Keychain Sharing") {
                    Text("Тестовые данные. Без App Groups и сети.")
                    Text("Метка: \(result.state?.marker ?? "—")").font(.title2.monospaced())
                    Text("Группа: \(result.group ?? "—")").font(.caption).textSelection(.enabled)
                    Text(result.message)
                    Text(result.attempts).font(.caption.monospaced()).textSelection(.enabled)
                    Button("Создать новую метку") {
                        do { feedback = try ProbeStore.reset() }
                        catch { feedback = error.localizedDescription }
                        refresh()
                    }
                    if !feedback.isEmpty { Text(feedback).font(.caption).textSelection(.enabled) }
                }
                if let state = result.state {
                    Section("Тестовые счета") {
                        ForEach(state.accounts) { account in
                            HStack {
                                Text(account.name)
                                Spacer()
                                Text("\(Double(account.balanceMinor) / 100, specifier: "%.2f") ₽")
                                if state.selectedID == account.id { Image(systemName: "checkmark") }
                            }
                        }
                        Text("Событие: \(state.event)")
                        Text("Источник: \(state.source)")
                        Text(state.timestamp.formatted(date: .omitted, time: .standard))
                        Button("Добавить +100 на выбранный счёт в приложении") {
                            do {
                                try ProbeStore.change { state in
                                    if let i = state.accounts.firstIndex(where: { $0.id == state.selectedID }) {
                                        state.accounts[i].balanceMinor += 10_000
                                        state.event = "Тест +100 из приложения"
                                    }
                                }
                                feedback = "Записано"
                            } catch { feedback = error.localizedDescription }
                            refresh()
                        }
                    }
                }
                Section("Проверка") {
                    Button("Обновить диагностику") { refresh() }
                    Text("Создайте новую метку. Добавьте виджет 4×2, сравните метки, раскройте список, выберите «Копилка» и нажмите +100. Вернитесь сюда: баланс должен быть 25 100 ₽, а событие — из extension. Затем добавьте ещё +100 из приложения и проверьте виджет.")
                }
            }
            .navigationTitle("MoneyStat Keychain")
            .onChange(of: scene) { _, phase in if phase == .active { refresh() } }
        }
    }
}
