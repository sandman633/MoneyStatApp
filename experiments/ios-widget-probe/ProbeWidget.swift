import AppIntents
import SwiftUI
import WidgetKit

struct ProbeEntry: TimelineEntry {
    let date: Date
    let result: ProbeRead
}
struct ProbeProvider: TimelineProvider {
    func placeholder(in context: Context) -> ProbeEntry {
        .init(date: .now, result: .init(state: nil, group: nil, status: 0, attempts: ""))
    }
    func getSnapshot(in context: Context, completion: @escaping (ProbeEntry) -> Void) {
        completion(.init(date: .now, result: ProbeStore.read()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<ProbeEntry>) -> Void) {
        completion(.init(entries: [.init(date: .now, result: ProbeStore.read())], policy: .after(Date().addingTimeInterval(900))))
    }
}
struct ProbeWidgetView: View {
    let entry: ProbeEntry
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            if let state = entry.result.state {
                HStack {
                    Text("Метка: \(state.marker)").font(.caption.monospaced())
                    Spacer()
                    Text(state.source).font(.caption2).foregroundStyle(.secondary)
                }
                if state.expanded {
                    Text("Выберите счёт:").font(.caption)
                    ForEach(state.accounts) { account in
                        Button(intent: SelectAccountIntent(accountID: account.id)) {
                            HStack {
                                Text(account.name).font(.subheadline)
                                Spacer()
                                if account.id == state.selectedID { Image(systemName: "checkmark") }
                            }
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                        .tint(.blue)
                    }
                } else if let account = state.selected {
                    Button(intent: ToggleAccountsIntent()) {
                        HStack {
                            Text(account.name).font(.subheadline.weight(.semibold))
                            Spacer()
                            Image(systemName: "chevron.down")
                        }
                    }.buttonStyle(.borderless)
                    Text("\(Double(account.balanceMinor) / 100, specifier: "%.2f") ₽")
                        .font(.title2.bold()).minimumScaleFactor(0.65).lineLimit(1)
                    HStack(spacing: 8) {
                        Button(intent: TestAmountIntent(accountID: account.id, delta: 10_000)) {
                            Label("+100", systemImage: "plus").frame(maxWidth: .infinity)
                        }.tint(.green).buttonStyle(.bordered)
                        Button(intent: TestAmountIntent(accountID: account.id, delta: -10_000)) {
                            Label("−100", systemImage: "minus").frame(maxWidth: .infinity)
                        }.tint(.red).buttonStyle(.bordered)
                    }.font(.caption.weight(.semibold))
                    Text(state.event).font(.caption2).lineLimit(1).minimumScaleFactor(0.7)
                }
            } else {
                Text("MoneyStat Keychain").font(.headline)
                Text("Метка не получена").font(.title3.bold())
                Text(entry.result.message).font(.caption.monospaced())
                Text("Откройте Probe и создайте новую метку").font(.caption)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .containerBackground(.background, for: .widget)
    }
}

@main
struct MoneyStatProbeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "MoneyStatProbeWidget", provider: ProbeProvider()) { entry in
            ProbeWidgetView(entry: entry)
        }
        .configurationDisplayName("MoneyStat Keychain")
        .description("Тест общего Keychain и выбора счёта внутри виджета.")
        .supportedFamilies([.systemMedium])
    }
}
