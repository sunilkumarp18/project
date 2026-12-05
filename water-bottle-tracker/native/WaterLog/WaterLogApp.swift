import SwiftUI

@main
struct WaterLogApp: App {
    @StateObject private var store = WaterStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ContentView(store: store)
                .onOpenURL { url in
                    // The widget opens "waterlog://open"; pull fresh numbers in.
                    guard url.scheme == "waterlog" else { return }
                    Task { await store.refresh() }
                }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task { await store.refresh() }
            }
        }
    }
}
