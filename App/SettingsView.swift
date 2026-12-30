import DroidKit
import SwiftUI
import UniformTypeIdentifiers

/// Everything the user made, in one file they can keep or share.
private struct Backup: Codable {
    var routes: [Route]
    var routines: [Routine]
    var cueSheets: [CueSheet]
}

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(Droid.self) private var droid
    @AppStorage("leftHanded") private var leftHanded = false
    @AppStorage("tiltDriving") private var tiltDriving = false
    @State private var importing = false
    @State private var export: URL?
    @State private var message: String?

    var body: some View {
        @Bindable var droid = droid
        @Bindable var model = model
        NavigationStack {
            Form {
                Section("Droid") {
                    if droid.isConnected {
                        LabeledContent("Name", value: droid.name)
                        LabeledContent("Model", value: droid.kind.rawValue)
                        LabeledContent("Firmware", value: droid.firmware ?? "Reading")
                        LabeledContent("Battery", value: droid.volts.map { String(format: "%.2f V, %@", $0, droid.power.rawValue.lowercased()) } ?? "Reading")
                        Button("Put to sleep and disconnect", systemImage: "moon.zzz") { model.sleepAndDisconnect() }
                        Button("Disconnect", role: .destructive) { model.disconnect() }
                    } else {
                        Text("Not connected").foregroundStyle(.secondary)
                    }
                }
                Section("Driving") {
                    slider("Top speed", $droid.speedLimit, 0.1...1)
                    Toggle("Steer by tilting", isOn: $tiltDriving)
                    Toggle("Left-handed layout", isOn: $leftHanded)
                }
                Section("Behavior") {
                    slider("Volume", $droid.volume, 0...1)
                    slider("Bump sensitivity", $droid.bumpSensitivity, 0...1)
                    Toggle("Fidget when idle", isOn: $droid.idleAnimations)
                }
                Section {
                    Toggle("Steer routes with position sensors", isOn: $model.useSensors)
                    if !model.useSensors { slider("Speed at full power", $droid.fullSpeed, 0.3...2, percent: false) }
                } header: { Text("Routes") } footer: {
                    Text(model.useSensors ? "Turn this off if routes come out the wrong shape. The app then works by timing."
                         : "Drive 1 m with Straight line. If the droid stops short, lower this value. If it goes too far, raise it.")
                }
                Section("Your routes, routines and films") {
                    if let export { ShareLink("Share backup file", item: export) } else { Button("Make a backup") { makeBackup() } }
                    Button("Import a backup") { importing = true }
                    if let problem = model.routes.saveError ?? model.routines.saveError ?? model.cueSheets.saveError {
                        Label("Could not save: \(problem)", systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
                    }
                }
                Section {
                    LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
                } header: { Text("About") } footer: {
                    Text("Free and in the public domain (CC0). No payments, ads, accounts or tracking. This is an independent project, not made or endorsed by Sphero, Lucasfilm or Disney. Product names belong to their owners and are used only to say which droids work with the app.")
                }
            }
            .navigationTitle("Settings")
            .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { restore($0) }
            .alert(message ?? "", isPresented: Binding { message != nil } set: { if !$0 { message = nil } }) { Button("OK") {} }
        }
    }

    private func slider(_ title: String, _ value: Binding<Double>, _ range: ClosedRange<Double>, percent: Bool = true) -> some View {
        VStack(alignment: .leading) {
            LabeledContent(title, value: percent ? "\(Int((value.wrappedValue * 100).rounded()))%" : String(format: "%.2f m/s", value.wrappedValue))
            Slider(value: value, in: range).accessibilityLabel(title)
        }
    }

    private func makeBackup() {
        do {
            let url = URL.temporaryDirectory.appending(path: "Astro Remote backup.json")
            try JSONEncoder().encode(Backup(routes: model.routes.items, routines: model.routines.items, cueSheets: model.cueSheets.items)).write(to: url)
            export = url
        } catch { message = error.localizedDescription }
    }

    private func restore(_ result: Result<URL, Error>) {
        do {
            let url = try result.get()
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let backup = try JSONDecoder().decode(Backup.self, from: Data(contentsOf: url))
            backup.routes.forEach(model.routes.put)
            backup.routines.forEach(model.routines.put)
            backup.cueSheets.forEach(model.cueSheets.put)
            message = "Imported \(backup.routes.count) routes, \(backup.routines.count) routines and \(backup.cueSheets.count) films."
        } catch { message = "That file could not be imported. \(error.localizedDescription)" }
    }
}
