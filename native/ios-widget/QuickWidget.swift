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
    let theme: WidgetTheme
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
                     theme: WidgetStore.readTheme(), page: page > 0 && page <= pages ? page : 0)
    }
}
struct QuickTimeline: TimelineProvider {
    func placeholder(in context: Context) -> QuickEntry {
        .init(accounts: [], selection: nil, theme: .standard, page: 0)
    }
    func getSnapshot(in context: Context, completion: @escaping (QuickEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : .current())
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<QuickEntry>) -> Void) {
        completion(Timeline(entries: [QuickEntry.current()], policy: .after(Date().addingTimeInterval(900))))
    }
}

// All curves share the right-hand focal area of the card. They are decorative only.
private struct Waves: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let w = rect.width, h = rect.height
        for index in 0..<21 {
            let t = CGFloat(index) / 20
            path.move(to: CGPoint(x: w * 0.53, y: h * 0.86))
            path.addCurve(to: CGPoint(x: w * 1.07, y: h * (0.78 - 1.28 * t)),
                          control1: CGPoint(x: w * 0.73, y: h * (0.4 + t * 0.18)),
                          control2: CGPoint(x: w * 0.88, y: h * (0.53 - t * 0.23)))
        }
        return path
    }
}

struct QuickWidgetView: View {
    let entry: QuickEntry
    @Environment(\.colorScheme) private var systemScheme

    private var dark: Bool {
        entry.theme.mode == "dark" || (entry.theme.mode == "system" && systemScheme == .dark)
    }
    private var hue: Double { Double(entry.theme.hue) / 360 }
    private var accent: Color {
        Color(hue: hue, saturation: dark ? 0.4 : 0.84, brightness: dark ? 1 : 0.48)
    }
    private var ink: Color {
        dark ? .white : Color(red: 0.09, green: 0.14, blue: 0.24)
    }
    private var backdrop: some View {
        let base = dark ? Color(red: 0.025, green: 0.055, blue: 0.12) : Color.white
        let tint = Color(hue: hue, saturation: dark ? 0.63 : 0.10, brightness: dark ? 0.21 : 1)
        let line = Color(hue: hue, saturation: 0.85, brightness: 1)
        return LinearGradient(gradient: Gradient(colors: [tint, base, base]),
                              startPoint: .topLeading, endPoint: .bottomTrailing)
            .overlay(Waves().stroke(line.opacity(dark ? 0.42 : 0.22), lineWidth: 0.55)
                .opacity(entry.page == 0 ? 1 : 0).allowsHitTesting(false))
            .clipped()
    }
    private func destination(_ kind: String) -> URL {
        let query = entry.selected.map { "?ref=" + $0.ref } ?? ""
        return URL(string: "moneystat-widget://operation/\(kind)\(query)")!
    }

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

    private func action(_ title: String, icon: String, kind: String, height: CGFloat) -> some View {
        let income = kind == "income"
        let positive = dark ? Color(red: 0.41, green: 0.89, blue: 0.73) : Color(red: 0.03, green: 0.45, blue: 0.33)
        let negative = dark ? Color(red: 1, green: 0.60, blue: 0.69) : Color(red: 0.69, green: 0.20, blue: 0.30)
        let mint = dark ? Color(red: 0.04, green: 0.25, blue: 0.20) : Color(red: 0.87, green: 0.97, blue: 0.93)
        let rose = dark ? Color(red: 0.28, green: 0.12, blue: 0.18) : Color(red: 1, green: 0.92, blue: 0.94)
        return Link(destination: destination(kind)) {
            Label(title, systemImage: icon)
                .font(.system(size: 16, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity).frame(height: height)
                .foregroundColor(income ? positive : negative)
                .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(income ? mint : rose))
        }
    }

    @ViewBuilder private func summary(width: CGFloat, height: CGFloat) -> some View {
        if let account = entry.selected {
            if #available(iOS 17.0, *), entry.accounts.count > 1 {
                // Only the capsule is a button. The unused part of the half-width
                // row remains part of the widget's overview link.
                HStack(spacing: 0) {
                    Button(intent: AccountPickerIntent("1")) {
                        HStack(spacing: 6) {
                            Text(verbatim: account.name).lineLimit(1).truncationMode(.tail)
                            Image(systemName: "chevron.down").font(.system(size: 12, weight: .bold))
                                .fixedSize().layoutPriority(1)
                        }
                        .font(.system(size: 15, weight: .semibold)).foregroundColor(accent)
                        .padding(.horizontal, 12).frame(height: 30)
                        .background(Capsule().fill(accent.opacity(0.16)))
                        .overlay(Capsule().stroke(accent.opacity(0.23), lineWidth: 0.6))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text("Выбрать счёт, \(account.name)"))
                    Spacer(minLength: 0)
                }.frame(width: width * 0.5, alignment: .leading)
            } else {
                Text(verbatim: account.name).font(.headline).foregroundColor(accent).lineLimit(1)
            }
            Text(verbatim: account.balance)
                .font(.system(size: min(34, height * 0.20), weight: .bold))
                .lineLimit(1).minimumScaleFactor(0.55)
        } else {
            Text("MoneyStat").font(.headline)
            Text("Откройте приложение для обновления").font(.caption).lineLimit(2)
        }
    }

    private var content: some View {
        GeometryReader { proxy in
            let size = proxy.size
            if #available(iOS 17.0, *), entry.page > 0 {
                picker.padding(.horizontal, 14)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accentColor(accent)
            } else {
                VStack(alignment: .leading, spacing: 3) {
                    if #available(iOS 15.0, *) {
                        summary(width: size.width, height: size.height).privacySensitive()
                    } else {
                        summary(width: size.width, height: size.height)
                    }
                    Spacer(minLength: 0)
                    HStack(spacing: 8) {
                        let height = min(44, size.height * 0.26)
                        action("Доход", icon: "plus", kind: "income", height: height)
                        action("Расход", icon: "minus", kind: "expense", height: height)
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, min(14, size.height * 0.08))
                .widgetURL(destination("overview"))
            }
        }
        .foregroundColor(ink)
        .environment(\.colorScheme, dark ? .dark : .light)
    }

    var body: some View {
        if #available(iOS 17.0, *) {
            content.containerBackground(for: .widget) { backdrop }
        } else {
            content.background(backdrop)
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
        .contentMarginsDisabled()
    }
}
