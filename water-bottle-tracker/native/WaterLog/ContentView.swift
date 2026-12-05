import SwiftUI

struct ContentView: View {
    @ObservedObject var store: WaterStore

    @State private var showsSettings = false
    @State private var showsUndoNotice = false

    private var accent: Color { Color(red: 0.34, green: 0.84, blue: 1.0) }

    var body: some View {
        NavigationStack {
            ZStack {
                background
                ScrollView {
                    VStack(spacing: 22) {
                        header
                        ringBlock
                        statusLine
                        actions
                        footer
                    }
                    .padding(.horizontal, 24)
                    .padding(.top, 8)
                    .padding(.bottom, 28)
                    .frame(maxWidth: 620)
                    .frame(maxWidth: .infinity)
                }
                .refreshable { await store.refresh() }
            }
            .navigationTitle("Water")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showsSettings = true
                    } label: {
                        Image(systemName: "gearshape")
                    }
                    .accessibilityLabel("Settings")
                }
            }
            .sheet(isPresented: $showsSettings) {
                SettingsView(
                    token: store.storedToken(),
                    baseURL: store.storedBaseURL()
                ) { token, baseURL in
                    store.saveSettings(token: token, baseURL: baseURL)
                }
            }
            .alert("Undo isn't available here", isPresented: $showsUndoNotice) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(store.undoUnavailableMessage)
            }
            .task { await store.refresh() }
        }
        .preferredColorScheme(.dark)
        .tint(accent)
    }

    private var background: some View {
        LinearGradient(
            colors: [
                Color(red: 0.05, green: 0.21, blue: 0.29),
                Color(red: 0.02, green: 0.10, blue: 0.15),
            ],
            startPoint: .top,
            endPoint: .bottom
        )
        .ignoresSafeArea()
    }

    private var header: some View {
        VStack(spacing: 6) {
            Text("Today")
                .font(.caption.weight(.semibold))
                .kerning(0.8)
                .foregroundStyle(.secondary)
            Text(store.today.day.isEmpty ? TodayKey.local() : store.today.day)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
        }
    }

    private var ringBlock: some View {
        ZStack {
            ProgressRing(progress: store.progress, lineWidth: 22)
                .frame(width: 236, height: 236)

            VStack(spacing: 2) {
                Text("\(store.today.count)")
                    .font(.system(size: 74, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .contentTransition(.numericText())
                Text("of \(store.goal) \(store.goal == 1 ? "glass" : "glasses")")
                    .font(.headline)
                    .foregroundStyle(.secondary)
                Text(store.volumeText)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(store.today.count) of \(store.goal) glasses, \(store.volumeText) today")
    }

    @ViewBuilder
    private var statusLine: some View {
        if let message = store.errorMessage {
            Label(message, systemImage: "exclamationmark.triangle.fill")
                .font(.footnote)
                .foregroundStyle(.orange)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
        } else if store.today.count == 0 {
            Text("Tap below to log your first glass.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        } else if store.today.count < store.goal {
            let left = store.goal - store.today.count
            Text("\(left) more \(left == 1 ? "glass" : "glasses") · \(Volume.text(left * store.today.glassMl)) to go.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        } else {
            Text("Goal reached — \(store.volumeText) today.")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(accent)
        }
    }

    private var actions: some View {
        VStack(spacing: 12) {
            Button {
                Task { await store.logGlass() }
            } label: {
                HStack(spacing: 14) {
                    Image(systemName: "plus")
                        .font(.title3.weight(.bold))
                        .frame(width: 36, height: 36)
                        .background(Circle().fill(Color.black.opacity(0.16)))

                    VStack(alignment: .leading, spacing: 2) {
                        Text("Drank a glass")
                            .font(.title3.weight(.bold))
                        Text("\(store.today.glassMl) ml")
                            .font(.caption.weight(.semibold))
                            .opacity(0.7)
                    }

                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 18)
                .frame(maxWidth: .infinity, minHeight: 68)
                .background(
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [
                                    Color(red: 0.42, green: 0.87, blue: 1.0),
                                    Color(red: 0.09, green: 0.64, blue: 0.83),
                                ],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                        )
                )
                .foregroundStyle(Color(red: 0.01, green: 0.13, blue: 0.18))
            }
            .buttonStyle(.plain)
            .disabled(store.isLogging)
            .opacity(store.isLogging ? 0.72 : 1)

            HStack(spacing: 12) {
                Button {
                    showsUndoNotice = true
                } label: {
                    Label("Undo", systemImage: "arrow.uturn.backward")
                        .frame(maxWidth: .infinity, minHeight: 46)
                }
                .buttonStyle(.bordered)
                .disabled(store.today.count == 0)

                Button {
                    Task { await store.refresh() }
                } label: {
                    Label(store.isLoading ? "Refreshing" : "Refresh", systemImage: "arrow.clockwise")
                        .frame(maxWidth: .infinity, minHeight: 46)
                }
                .buttonStyle(.bordered)
                .disabled(store.isLoading)
            }
            .font(.subheadline.weight(.semibold))
        }
    }

    private var footer: some View {
        VStack(spacing: 6) {
            if !store.hasToken {
                Text("No token yet — open Settings and paste the token from the web app.")
                    .font(.footnote)
                    .foregroundStyle(.orange)
                    .multilineTextAlignment(.center)
            }
            Text("Saved on the server and shared with the home-screen widget.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 4)
    }
}

struct ProgressRing: View {
    var progress: Double
    var lineWidth: CGFloat = 18

    private var clamped: Double {
        min(max(progress, 0), 1)
    }

    var body: some View {
        ZStack {
            Circle()
                .stroke(Color.white.opacity(0.10), lineWidth: lineWidth)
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
                .animation(.easeOut(duration: 0.35), value: clamped)
        }
        .padding(lineWidth / 2)
    }
}

#Preview {
    ContentView(store: WaterStore())
}
