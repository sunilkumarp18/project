import SwiftUI
import WidgetKit

struct WaterEntry: TimelineEntry {
    let date: Date
    let day: String
    let count: Int
    let goal: Int
    let volumeMl: Int
    let isStale: Bool

    init(
        date: Date = Date(),
        day: String,
        count: Int,
        goal: Int,
        volumeMl: Int,
        isStale: Bool
    ) {
        self.date = date
        self.day = day
        self.count = count
        self.goal = goal
        self.volumeMl = volumeMl
        self.isStale = isStale
    }

    init(response: TodayResponse) {
        self.init(
            day: response.day,
            count: response.count,
            goal: max(1, response.goal),
            volumeMl: response.volumeMl,
            isStale: false
        )
    }

    /// Shows the stored numbers, but never yesterday's count on a new day.
    init(cached: CachedDay, isStale: Bool) {
        let localToday = TodayKey.local()
        let isToday = cached.day == localToday
        self.init(
            day: isToday ? cached.day : localToday,
            count: isToday ? cached.count : 0,
            goal: max(1, cached.goal),
            volumeMl: isToday ? cached.volumeMl : 0,
            isStale: isStale
        )
    }

    static let placeholder = WaterEntry(
        day: TodayKey.local(),
        count: 4,
        goal: 6,
        volumeMl: 1400,
        isStale: false
    )
}

struct WaterTimelineProvider: TimelineProvider {
    private let refreshInterval: TimeInterval = 30 * 60

    func placeholder(in context: Context) -> WaterEntry {
        .placeholder
    }

    func getSnapshot(in context: Context, completion: @escaping (WaterEntry) -> Void) {
        if context.isPreview {
            completion(.placeholder)
            return
        }
        completion(WaterEntry(cached: SharedDefaults.cached(), isStale: true))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<WaterEntry>) -> Void) {
        let token = SharedDefaults.token
        let nextRefresh = Date().addingTimeInterval(refreshInterval)

        guard !token.isEmpty else {
            // No token yet: show whatever the app cached and try again later.
            let entry = WaterEntry(cached: SharedDefaults.cached(), isStale: true)
            completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
            return
        }

        Task {
            var entry = WaterEntry(cached: SharedDefaults.cached(), isStale: true)
            do {
                let response = try await WaterAPI.today(
                    baseURL: SharedDefaults.baseURL,
                    token: token
                )
                SharedDefaults.save(response)
                entry = WaterEntry(response: response)
            } catch {
                // Offline or bad token: the cached numbers stay on screen.
                entry = WaterEntry(cached: SharedDefaults.cached(), isStale: true)
            }
            completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
        }
    }
}

struct WaterWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family

    var entry: WaterEntry

    private var progress: Double {
        min(1, Double(entry.count) / Double(max(1, entry.goal)))
    }

    var body: some View {
        Group {
            switch family {
            case .systemMedium:
                mediumContent
            default:
                smallContent
            }
        }
        .containerBackground(for: .widget) {
            LinearGradient(
                colors: [
                    Color(red: 0.05, green: 0.22, blue: 0.30),
                    Color(red: 0.02, green: 0.09, blue: 0.13),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
        }
        .widgetURL(URL(string: "waterlog://open"))
    }

    private var smallContent: some View {
        VStack(spacing: 8) {
            ZStack {
                WidgetRing(progress: progress, lineWidth: 9)
                    .frame(width: 86, height: 86)
                VStack(spacing: 0) {
                    Text("\(entry.count)")
                        .font(.system(size: 28, weight: .bold, design: .rounded))
                        .monospacedDigit()
                    Text("of \(entry.goal)")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
            }

            Text(Volume.text(entry.volumeMl))
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
        }
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var mediumContent: some View {
        HStack(spacing: 18) {
            ZStack {
                WidgetRing(progress: progress, lineWidth: 10)
                    .frame(width: 92, height: 92)
                VStack(spacing: 0) {
                    Text("\(entry.count)")
                        .font(.system(size: 30, weight: .bold, design: .rounded))
                        .monospacedDigit()
                    Text("of \(entry.goal)")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
            }

            VStack(alignment: .leading, spacing: 4) {
                Text("Glasses today")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Text(Volume.text(entry.volumeMl))
                    .font(.title3.weight(.bold))
                Text(statusText)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }

            Spacer(minLength: 0)
        }
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var statusText: String {
        if entry.count >= entry.goal {
            return "Goal reached"
        }
        let left = max(0, entry.goal - entry.count)
        return "\(left) more \(left == 1 ? "glass" : "glasses") to go"
    }
}

struct WidgetRing: View {
    var progress: Double
    var lineWidth: CGFloat = 9

    private var clamped: Double {
        min(max(progress, 0), 1)
    }

    var body: some View {
        ZStack {
            Circle()
                .stroke(Color.white.opacity(0.14), lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: clamped == 0 ? 0.0001 : clamped)
                .stroke(
                    LinearGradient(
                        colors: [
                            Color(red: 0.48, green: 0.90, blue: 1.0),
                            Color(red: 0.09, green: 0.64, blue: 0.83),
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    ),
                    style: StrokeStyle(lineWidth: lineWidth, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
        }
        .padding(lineWidth / 2)
    }
}

struct WaterWidget: Widget {
    private let kind = "WaterWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: WaterTimelineProvider()) { entry in
            WaterWidgetEntryView(entry: entry)
        }
        .configurationDisplayName("Water")
        .description("Today's glasses of water.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@main
struct WaterWidgetBundle: WidgetBundle {
    var body: some Widget {
        WaterWidget()
    }
}
