import Combine
import Foundation
import WidgetKit

/// Values the app and the widget extension both read. They live in an App
/// Group so the widget can show what the app last fetched or logged.
enum SharedDefaults {
    /// Must match the App Group enabled on both targets in Xcode.
    static let suiteName = "group.com.sunil.waterlog"

    static let tokenKey = "shortcutToken"
    static let baseURLKey = "baseURL"
    static let dayKey = "cachedDay"
    static let countKey = "cachedCount"
    static let goalKey = "cachedGoal"
    static let glassMlKey = "cachedGlassMl"
    static let volumeMlKey = "cachedVolumeMl"
    static let updatedAtKey = "cachedUpdatedAt"

    /// Fallback for setups where an App Group is unavailable (a free personal
    /// team cannot use App Groups). Leave empty in normal use; see README.
    static let fallbackToken = ""

    static var defaults: UserDefaults {
        UserDefaults(suiteName: suiteName) ?? .standard
    }

    static var token: String {
        let stored = defaults.string(forKey: tokenKey) ?? ""
        let trimmed = stored.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? fallbackToken : trimmed
    }

    static var baseURL: String {
        let stored = (defaults.string(forKey: baseURLKey) ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return stored.isEmpty ? WaterAPI.defaultBaseURL : stored
    }

    static func saveSettings(token: String, baseURL: String) {
        let store = defaults
        store.set(token.trimmingCharacters(in: .whitespacesAndNewlines), forKey: tokenKey)
        store.set(baseURL.trimmingCharacters(in: .whitespacesAndNewlines), forKey: baseURLKey)
    }

    static func cached() -> CachedDay {
        let store = defaults
        let goal = store.integer(forKey: goalKey)
        let glassMl = store.integer(forKey: glassMlKey)
        return CachedDay(
            day: store.string(forKey: dayKey) ?? "",
            count: max(0, store.integer(forKey: countKey)),
            goal: goal > 0 ? goal : 6,
            glassMl: glassMl > 0 ? glassMl : 350,
            volumeMl: max(0, store.integer(forKey: volumeMlKey))
        )
    }

    static func save(_ today: TodayResponse) {
        let store = defaults
        store.set(today.day, forKey: dayKey)
        store.set(today.count, forKey: countKey)
        store.set(today.goal, forKey: goalKey)
        store.set(today.glassMl, forKey: glassMlKey)
        store.set(today.volumeMl, forKey: volumeMlKey)
        store.set(Date(), forKey: updatedAtKey)
    }

    static var lastUpdated: Date? {
        defaults.object(forKey: updatedAtKey) as? Date
    }
}

struct CachedDay: Equatable {
    var day: String
    var count: Int
    var goal: Int
    var glassMl: Int
    var volumeMl: Int
}

enum TodayKey {
    private static let formatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    static func local(_ date: Date = Date()) -> String {
        formatter.string(from: date)
    }
}

enum Volume {
    /// 1750 -> "1.75 L", 700 -> "700 ml", 2100 -> "2.1 L".
    static func text(_ ml: Int) -> String {
        guard ml >= 1000 else { return "\(max(0, ml)) ml" }
        let liters = (Double(ml) / 1000 * 100).rounded() / 100
        let number = liters == liters.rounded()
            ? String(format: "%.0f", liters)
            : String(format: "%.2f", liters)
        return number + " L"
    }
}

@MainActor
final class WaterStore: ObservableObject {
    @Published private(set) var today: CachedDay
    @Published private(set) var isLoading = false
    @Published private(set) var isLogging = false
    @Published var errorMessage: String?

    /// The API only exposes an increment endpoint, so the app cannot remove a
    /// glass from the server. The UI explains that instead of faking it.
    let undoUnavailableMessage =
        "Removing a glass isn't possible from this app yet: the server only has an endpoint for adding one. Use Undo in the web app."

    init() {
        var cached = SharedDefaults.cached()
        if cached.day != TodayKey.local() {
            // A fresh day: keep the goal, drop yesterday's numbers.
            cached.count = 0
            cached.volumeMl = 0
            cached.day = TodayKey.local()
        }
        today = cached
    }

    var hasToken: Bool { !SharedDefaults.token.isEmpty }
    var goal: Int { max(1, today.goal) }
    var progress: Double { min(1, Double(today.count) / Double(goal)) }
    var volumeText: String { Volume.text(today.volumeMl) }

    func storedToken() -> String {
        SharedDefaults.defaults.string(forKey: SharedDefaults.tokenKey) ?? ""
    }

    func storedBaseURL() -> String {
        SharedDefaults.defaults.string(forKey: SharedDefaults.baseURLKey) ?? ""
    }

    func refresh() async {
        guard !isLoading else { return }
        guard hasToken else {
            errorMessage = WaterAPIError.missingToken.errorDescription
            return
        }

        isLoading = true
        defer { isLoading = false }

        do {
            let response = try await WaterAPI.today(
                baseURL: SharedDefaults.baseURL,
                token: SharedDefaults.token
            )
            apply(response)
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func logGlass() async {
        guard !isLogging else { return }
        guard hasToken else {
            errorMessage = WaterAPIError.missingToken.errorDescription
            return
        }

        isLogging = true
        defer { isLogging = false }

        // Optimistic: show the glass immediately, roll back if the call fails.
        let previous = today
        today.count += 1
        today.volumeMl = today.count * today.glassMl

        do {
            let response = try await WaterAPI.logGlass(
                baseURL: SharedDefaults.baseURL,
                token: SharedDefaults.token
            )
            apply(response)
            errorMessage = nil
        } catch {
            today = previous
            errorMessage = error.localizedDescription
        }
    }

    func saveSettings(token: String, baseURL: String) {
        SharedDefaults.saveSettings(token: token, baseURL: baseURL)
        Task { await refresh() }
    }

    private func apply(_ response: TodayResponse) {
        SharedDefaults.save(response)
        today = CachedDay(
            day: response.day,
            count: response.count,
            goal: response.goal,
            glassMl: response.glassMl,
            volumeMl: response.volumeMl
        )
        WidgetCenter.shared.reloadAllTimelines()
    }
}
