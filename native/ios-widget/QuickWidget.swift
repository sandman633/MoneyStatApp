import SwiftUI
import UIKit
import WidgetKit

struct QuickEntry: TimelineEntry { let date: Date }
struct QuickTimeline: TimelineProvider {
    func placeholder(in context: Context) -> QuickEntry { QuickEntry(date: Date()) }
    func getSnapshot(in context: Context, completion: @escaping (QuickEntry) -> Void) {
        completion(QuickEntry(date: Date()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<QuickEntry>) -> Void) {
        completion(Timeline(entries: [QuickEntry(date: Date())], policy: .never))
    }
}

struct QuickWidgetView: View {
    private var content: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 6) {
                Image(systemName: "wallet.pass")
                    .foregroundColor(.secondary)
                Text("MoneyStat").font(.headline)
            }
            Text("Новая операция").font(.caption).foregroundColor(.secondary)
            HStack(spacing: 8) {
                action("Доход", icon: "plus", kind: "income", color: .green)
                action("Расход", icon: "minus", kind: "expense", color: .red)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func action(_ title: String, icon: String, kind: String, color: Color) -> some View {
        Link(destination: URL(string: "moneystat-widget://operation/\(kind)")!) {
            Label(title, systemImage: icon)
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity, minHeight: 40)
                .foregroundColor(color)
                .background(RoundedRectangle(cornerRadius: 12).fill(color.opacity(0.14)))
        }
        .accessibilityLabel(Text("Новый \(title.lowercased())"))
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
        StaticConfiguration(kind: "MoneyStatQuickWidget", provider: QuickTimeline()) { _ in
            QuickWidgetView()
        }
        .configurationDisplayName("Быстрые операции")
        .description("Открыть форму дохода или расхода в MoneyStat.")
        .supportedFamilies([.systemMedium])
    }
}
