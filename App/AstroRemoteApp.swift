import DroidKit
import SwiftUI

@main struct AstroRemoteApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .environment(model.droid)
                .preferredColorScheme(.dark)
                .tint(.accentColor)
        }
        .onChange(of: phase) {
            // The droid must not keep driving when nobody is looking at the controls.
            if phase == .background { model.droid.stop() }
        }
    }
}

/// Owns the droid, its connection, and what the user has saved.
@MainActor @Observable final class AppModel {
    let droid = Droid()
    let bluetooth = Bluetooth()
    let routes: Library<Route>
    let routines: Library<Routine>
    let cueSheets: Library<CueSheet>
    private(set) var isDemo = false
    var useSensors: Bool { didSet { UserDefaults.standard.set(useSensors, forKey: "useSensors") } }

    @ObservationIgnored private var simulator: SimulatedDroid?

    init() {
        let folder = URL.documentsDirectory
        routes = Library(file: folder.appending(path: "routes.json"))
        routines = Library(file: folder.appending(path: "routines.json"), defaults: Routine.examples)
        cueSheets = Library(file: folder.appending(path: "cue-sheets.json"))

        let saved = UserDefaults.standard
        saved.register(defaults: ["speedLimit": 0.5, "volume": 0.6, "bumpSensitivity": 0.5, "fullSpeed": 1.0, "useSensors": true])
        useSensors = saved.bool(forKey: "useSensors")
        droid.speedLimit = saved.double(forKey: "speedLimit")
        droid.volume = saved.double(forKey: "volume")
        droid.bumpSensitivity = saved.double(forKey: "bumpSensitivity")
        droid.fullSpeed = saved.double(forKey: "fullSpeed")
        droid.idleAnimations = saved.bool(forKey: "idleAnimations")

        bluetooth.onReady = { [weak self] link, name, kind in
            self?.endDemo()
            self?.droid.attach(link, name: name, kind: kind)
        }
        bluetooth.onLost = { [weak self] in
            guard let self, !self.isDemo else { return }
            self.droid.detach()
        }
        if saved.bool(forKey: "demo") { startDemo() }

        Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                let now = ProcessInfo.processInfo.systemUptime
                self.simulator?.advance(to: now)
                self.droid.tick(now: now)
                try? await Task.sleep(for: .milliseconds(40))
            }
        }
    }

    func saveSettings() {
        let saved = UserDefaults.standard
        saved.set(droid.speedLimit, forKey: "speedLimit")
        saved.set(droid.volume, forKey: "volume")
        saved.set(droid.bumpSensitivity, forKey: "bumpSensitivity")
        saved.set(droid.fullSpeed, forKey: "fullSpeed")
        saved.set(droid.idleAnimations, forKey: "idleAnimations")
    }

    func startDemo() {
        bluetooth.disconnect()
        let simulator = SimulatedDroid()
        simulator.advance(to: ProcessInfo.processInfo.systemUptime)
        self.simulator = simulator
        isDemo = true
        droid.attach(simulator, name: "Demo droid", kind: .r2d2)
    }

    private func endDemo() {
        isDemo = false
        simulator = nil
    }

    func disconnect() {
        if isDemo {
            droid.detach()
            endDemo()
        } else {
            droid.stop()
            bluetooth.disconnect()
        }
    }

    /// Puts the droid to sleep, then lets go of it once the message has had time to arrive.
    func sleepAndDisconnect() {
        droid.sleep()
        Task {
            try? await Task.sleep(for: .seconds(1.5))
            disconnect()
        }
    }
}
