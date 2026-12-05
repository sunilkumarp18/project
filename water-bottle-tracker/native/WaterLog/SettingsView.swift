import SwiftUI

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss

    @State private var token: String
    @State private var baseURL: String

    private let onSave: (String, String) -> Void

    init(token: String, baseURL: String, onSave: @escaping (String, String) -> Void) {
        _token = State(initialValue: token)
        _baseURL = State(initialValue: baseURL.isEmpty ? WaterAPI.defaultBaseURL : baseURL)
        self.onSave = onSave
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Paste token", text: $token)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.system(.body, design: .monospaced))
                } header: {
                    Text("Shortcut token")
                } footer: {
                    Text("In the web app, open Settings (⚙) and copy the shortcut token. The app and the widget both read and log with this token.")
                }

                Section {
                    TextField(WaterAPI.defaultBaseURL, text: $baseURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("Server")
                } footer: {
                    Text("Only change this if the water app moved to another address.")
                }

                Section {
                    Button("Reset server address") {
                        baseURL = WaterAPI.defaultBaseURL
                    }
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        onSave(token, baseURL.trimmingCharacters(in: .whitespacesAndNewlines))
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}

#Preview {
    SettingsView(token: "", baseURL: WaterAPI.defaultBaseURL) { _, _ in }
}
