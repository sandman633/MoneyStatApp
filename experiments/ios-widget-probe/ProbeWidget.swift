import AppIntents
import SwiftUI
import WidgetKit

struct ProbeEntry: TimelineEntry {
    let date: Date
    let state: ProbeState
    let group: String?
}
struct ProbeProvider: TimelineProvider {
    func placeholder(in context: Context) -> ProbeEntry {
        ProbeEntry(date: .now, state: ProbeState(), group: nil)
    }
    func getSnapshot(in context: Context, completion: @escaping (ProbeEntry) -> Void) {
        completion(entry())
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<ProbeEntry>) -> Void) {
        completion(Timeline(entries: [entry()], policy: .after(Date().addingTimeInterval(900))))
    }
    private func entry() -> ProbeEntry {
        let group = ProbeStore.shared
        return ProbeEntry(date: .now, state: ProbeStore.read(from: group?.1 ?? ProbeStore.local), group: group?.0)
    }
}

struct ProbeWidgetView: View {
    let entry: ProbeEntry
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text("Тестовый счёт").font(.caption).foregroundStyle(.secondary)
                Spacer()
                Button(intent: WidgetPingIntent()) {
                    Text("Тест").font(.caption.weight(.medium))
                }.buttonStyle(.borderless)
            }
            Text("\((Double(entry.state.balanceMinor) / 100).formatted(.number.precision(.fractionLength(2)))) ₽")
                .font(.title2.bold()).minimumScaleFactor(0.7).lineLimit(1)
            Text("Группа: \(entry.group == nil ? "нет" : "да") · Метка: \(entry.state.hostMarker.isEmpty ? "—" : entry.state.hostMarker)")
                .font(.caption2).lineLimit(1)
            Text(entry.state.status).font(.caption2).lineLimit(1).minimumScaleFactor(0.7)
            HStack(spacing: 8) {
                Button(intent: WidgetOperationIntent(kind: .income)) {
                    Label("Доход", systemImage: "plus").frame(maxWidth: .infinity)
                }.tint(.green).buttonStyle(.bordered)
                Button(intent: WidgetOperationIntent(kind: .expense)) {
                    Label("Расход", systemImage: "minus").frame(maxWidth: .infinity)
                }.tint(.red).buttonStyle(.bordered)
            }
            .font(.subheadline.weight(.semibold))
        }
        .containerBackground(.background, for: .widget)
    }
}

@main
struct MoneyStatProbeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "MoneyStatProbeWidget", provider: ProbeProvider()) { entry in
            ProbeWidgetView(entry: entry)
        }
        .configurationDisplayName("MoneyStat Probe")
        .description("Проверка подписи, общего хранилища и системного ввода.")
        .supportedFamilies([.systemMedium])
    }
}
