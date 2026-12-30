import DroidKit
import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(Droid.self) private var droid
    // Set by launch arguments when taking screenshots: -screen modes -mode patrol
    @State private var tab = UserDefaults.standard.string(forKey: "screen") ?? "drive"

    var body: some View {
        TabView(selection: $tab) {
            page { DriveView() }.tabItem { Label("Drive", systemImage: "dpad") }.tag("drive")
            page { ReactionsView() }.tabItem { Label("Reactions", systemImage: "face.smiling") }.tag("reactions")
            page { ModesView() }.tabItem { Label("Modes", systemImage: "square.grid.2x2") }.tag("modes")
            page { LabView() }.tabItem { Label("Lab", systemImage: "wand.and.stars") }.tag("lab")
            SettingsView().tabItem { Label("Settings", systemImage: "gearshape") }.tag("settings")
        }
        .onChange(of: droid.isConnected, initial: true) { UIApplication.shared.isIdleTimerDisabled = droid.isConnected }
        .onChange(of: [droid.speedLimit, droid.volume, droid.bumpSensitivity, droid.fullSpeed, droid.idleAnimations ? 1 : 0]) { model.saveSettings() }
    }

    /// Screens that control the droid show the connection screen until there is one.
    @ViewBuilder private func page(@ViewBuilder _ content: () -> some View) -> some View {
        if droid.isConnected {
            VStack(spacing: 0) {
                StatusBar()
                content().frame(maxHeight: .infinity)
            }
        } else {
            ConnectView()
        }
    }
}

struct StatusBar: View {
    @Environment(AppModel.self) private var model
    @Environment(Droid.self) private var droid

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(droid.name).font(.headline)
                Label(batteryText, systemImage: batterySymbol)
                    .font(.caption)
                    .foregroundStyle(droid.power == .low || droid.power == .critical ? .orange : .secondary)
            }
            Spacer()
            if let activity = droid.activity {
                VStack(alignment: .trailing, spacing: 2) {
                    Text(activity.title).font(.subheadline.weight(.medium))
                    Text(activity.status).font(.caption).foregroundStyle(.secondary)
                }
                .lineLimit(1)
            }
            Button("Stop", systemImage: "stop.fill") { droid.stop() }
                .buttonStyle(.borderedProminent)
                .tint(.red)
                .accessibilityHint("Stops all movement and sound")
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(.bar)
    }

    private var batteryText: String {
        guard let level = droid.batteryLevel else { return droid.power.rawValue }
        return "About \(Int((level * 10).rounded()) * 10)% · \(droid.power.rawValue)"
    }

    private var batterySymbol: String {
        if droid.power == .charging || droid.power == .charged { return "battery.100percent.bolt" }
        guard let level = droid.batteryLevel else { return "battery.0percent" }
        return "battery.\(level > 0.85 ? 100 : level > 0.6 ? 75 : level > 0.35 ? 50 : level > 0.1 ? 25 : 0)percent"
    }
}

struct ConnectView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let bluetooth = model.bluetooth
        List {
            Section {
                VStack(spacing: 14) {
                    DomeMark().frame(width: 96, height: 96)
                    Text("Connect your droid").font(.title2.bold())
                    Text("Place the droid on its charger for a moment to wake it, then keep it near this device.")
                        .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical)
            }
            .listRowBackground(Color.clear)

            Section {
                switch bluetooth.state {
                case .idle:
                    Button("Find my droid", systemImage: "antenna.radiowaves.left.and.right") { bluetooth.scan() }
                case .unavailable(let reason), .failed(let reason):
                    Label(reason, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
                    Button("Try again") { bluetooth.scan() }
                case .connecting(let name): progress("Connecting to \(name)")
                case .reconnecting(let name): progress("Lost \(name). Waiting for it to come back")
                case .connected(let name): progress("Starting \(name)")
                case .scanning:
                    if bluetooth.found.isEmpty { progress("Looking for droids", cancellable: false) }
                    ForEach(bluetooth.found) { droid in
                        Button { bluetooth.connect(droid) } label: {
                            HStack {
                                VStack(alignment: .leading) {
                                    Text(droid.name)
                                    Text(droid.kind.rawValue).font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Image(systemName: "wifi", variableValue: Double(droid.signal + 100) / 50)
                                    .accessibilityLabel("Signal \(droid.signal) decibels")
                            }
                        }
                    }
                }
            }

            Section {
                Button("Try demo mode", systemImage: "play.circle") { model.startDemo() }
            } footer: {
                Text("Demo mode simulates a droid, so you can look around without one.")
            }
        }
        .onAppear { if !UserDefaults.standard.bool(forKey: "noScan") { bluetooth.scan() } }
        .onDisappear { bluetooth.stopScan() }
    }

    private func progress(_ text: String, cancellable: Bool = true) -> some View {
        HStack(spacing: 12) {
            ProgressView()
            Text(text)
            Spacer()
            if cancellable { Button("Cancel") { model.bluetooth.disconnect(); model.bluetooth.scan() } }
        }
    }
}

/// The app's mark: a plain dome with one eye.
struct DomeMark: View {
    var body: some View {
        Canvas { context, size in
            let s = min(size.width, size.height)
            let dome = Path { p in
                p.addArc(center: CGPoint(x: s / 2, y: s * 0.62), radius: s * 0.42, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: false)
                p.closeSubpath()
            }
            context.fill(dome, with: .color(.white.opacity(0.92)))
            context.fill(Path(CGRect(x: s * 0.08, y: s * 0.66, width: s * 0.84, height: s * 0.09)), with: .color(.accentColor))
            context.fill(Path(ellipseIn: CGRect(x: s * 0.4, y: s * 0.32, width: s * 0.2, height: s * 0.2)), with: .color(Color(red: 0.05, green: 0.08, blue: 0.15)))
            context.fill(Path(ellipseIn: CGRect(x: s * 0.47, y: s * 0.36, width: s * 0.06, height: s * 0.06)), with: .color(.accentColor))
        }
        .accessibilityHidden(true)
    }
}
