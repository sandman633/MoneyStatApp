import AppIntents
import SwiftUI
import UIKit
import WidgetKit

private enum PickerState {
    static let selected = "selectedReference"
    static let page = "accountPage"
    static let pageSize = 3
}

// Runs in the extension. Only UI preferences change here, never a balance.
@available(iOS 17.0, *)
struct AccountPickerIntent: AppIntent {
    static var title: LocalizedStringResource = "Выбрать счёт MoneyStat"
    static var openAppWhenRun = false
    static var isDiscoverable: Bool = false
    @Parameter(title: "Выбор") var choice: String
    init() {}
    init(_ choice: String) { self.choice = choice }
    func perform() async throws -> some IntentResult {
        let defaults = UserDefaults.standard
        let accounts = WidgetStore.read()
        if let page = Int(choice), page >= 1, page <= (accounts.count + PickerState.pageSize - 1) / PickerState.pageSize {
            defaults.set(page, forKey: PickerState.page)
        } else {
            if accounts.contains(where: { $0.ref == choice }) {
                defaults.set(choice, forKey: PickerState.selected)
            }
            defaults.removeObject(forKey: PickerState.page)
        }
        WidgetCenter.shared.reloadTimelines(ofKind: WidgetStore.kind)
        return .result()
    }
}

struct QuickEntry: TimelineEntry {
    let date = Date()
    let accounts: [WidgetAccount]
    let selection: String?
    let page: Int
    var selected: WidgetAccount? {
        accounts.first { $0.ref == selection } ?? accounts.first { $0.preferred } ?? accounts.first
    }
    static func current() -> Self {
        let defaults = UserDefaults.standard
        let accounts = WidgetStore.read()
        let page = defaults.integer(forKey: PickerState.page)
        let pages = (accounts.count + PickerState.pageSize - 1) / PickerState.pageSize
        return .init(accounts: accounts, selection: defaults.string(forKey: PickerState.selected),
                     page: page > 0 && page <= pages ? page : 0)
    }
}
struct QuickTimeline: TimelineProvider {
    func placeholder(in context: Context) -> QuickEntry {
        .init(accounts: [], selection: nil, page: 0)
    }
    func getSnapshot(in context: Context, completion: @escaping (QuickEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : .current())
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<QuickEntry>) -> Void) {
        completion(Timeline(entries: [QuickEntry.current()], policy: .after(Date().addingTimeInterval(900))))
    }
}

struct QuickWidgetView: View {
    let entry: QuickEntry

    @available(iOS 17.0, *)
    private var picker: some View {
        let size = PickerState.pageSize
        let start = (entry.page - 1) * size
        let pages = (entry.accounts.count + size - 1) / size
        return VStack(spacing: 3) {
            HStack {
                Button(intent: AccountPickerIntent("0")) {
                    Label("Счета", systemImage: "chevron.up")
                }
                Spacer()
                if pages > 1 {
                    Button(intent: AccountPickerIntent(String(entry.page == 1 ? pages : entry.page - 1))) {
                        Image(systemName: "chevron.left").frame(width: 30)
                    }.accessibilityLabel("Предыдущие счета")
                    Text("\(entry.page) / \(pages)").font(.caption)
                    Button(intent: AccountPickerIntent(String(entry.page == pages ? 1 : entry.page + 1))) {
                        Image(systemName: "chevron.right").frame(width: 30)
                    }.accessibilityLabel("Следующие счета")
                }
            }
            ForEach(Array(entry.accounts.dropFirst(start).prefix(size))) { account in
                Button(intent: AccountPickerIntent(account.ref)) {
                    HStack {
                        Text(verbatim: account.name)
                        Spacer()
                        if account.ref == entry.selected?.ref { Image(systemName: "checkmark") }
                        Text(verbatim: account.balance).monospacedDigit()
                    }.lineLimit(1).minimumScaleFactor(0.75).frame(maxWidth: .infinity, minHeight: 25)
                }
            }
        }.font(.subheadline).buttonStyle(.borderless).privacySensitive()
    }

    private func action(_ title: String, icon: String, kind: String, color: Color) -> some View {
        let query = entry.selected.map { "?ref=" + $0.ref } ?? ""
        return Link(destination: URL(string: "moneystat-widget://operation/\(kind)\(query)")!) {
            Label(title, systemImage: icon)
                .font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity, minHeight: 38)
                .foregroundColor(color)
                .background(RoundedRectangle(cornerRadius: 12).fill(color.opacity(0.14)))
        }
    }

    @ViewBuilder private var summary: some View {
        if let account = entry.selected {
            if #available(iOS 17.0, *), entry.accounts.count > 1 {
                Button(intent: AccountPickerIntent("1")) {
                    HStack {
                        Text(verbatim: account.name).font(.headline).lineLimit(1)
                        Spacer()
                        Image(systemName: "chevron.down")
                    }
                }.buttonStyle(.borderless)
            } else {
                Text(verbatim: account.name).font(.headline).lineLimit(1)
            }
            Text(verbatim: account.balance)
                .font(.title2.bold()).lineLimit(1).minimumScaleFactor(0.6)
        } else {
            Text("MoneyStat").font(.headline)
            Text("Откройте приложение для обновления").font(.caption).foregroundColor(.secondary)
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 7) {
            if #available(iOS 17.0, *), entry.page > 0 {
                picker
            } else {
                if #available(iOS 15.0, *) { summary.privacySensitive() } else { summary }
                HStack(spacing: 8) {
                    action("Доход", icon: "plus", kind: "income", color: .green)
                    action("Расход", icon: "minus", kind: "expense", color: .red)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    var body: some View {
        if #available(iOS 17.0, *) {
            content.containerBackground(.background, for: .widget)
        } else {
            content.padding().background(Color(UIColor.systemBackground))
        }
    }
}

@main
struct MoneyStatQuickWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetStore.kind, provider: QuickTimeline()) { entry in
            QuickWidgetView(entry: entry)
        }
        .configurationDisplayName("Быстрые операции")
        .description("Баланс счёта, новый доход или расход.")
        .supportedFamilies([.systemMedium])
    }
}
