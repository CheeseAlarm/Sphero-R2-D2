import CoreMotion
import DroidKit
import SwiftUI

struct DriveView: View {
    @Environment(Droid.self) private var droid
    @AppStorage("tiltDriving") private var tiltDriving = false
    @AppStorage("leftHanded") private var leftHanded = false
    @State private var aiming = false
    @State private var tilt = TiltReader()

    private let quick: [UInt16] = [21, 16, 12, 47, 48, 15, 8, 14]

    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                quickReactions
                HStack(alignment: .center, spacing: 20) {
                    if leftHanded { sideControls }
                    stick
                    if !leftHanded { sideControls }
                }
                DomeControl()
                stanceControls
                trip
            }
            .padding()
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
        .sheet(isPresented: $aiming, onDismiss: { droid.endAiming() }) { AimView() }
        .onDisappear {
            tilt.stop()
            droid.isBoosting = false
            // Activities carry on across screens, hand driving does not.
            if droid.activity == nil { droid.drive(speed: 0, heading: 0) }
        }
    }

    @ViewBuilder private var stick: some View {
        if tiltDriving {
            TiltPad(tilt: tilt)
        } else {
            Joystick { x, y in
                let drive = stickToDrive(x: x, y: y)
                droid.drive(speed: drive.speed, heading: drive.heading)
            }
        }
    }

    private var sideControls: some View {
        VStack(spacing: 14) {
            Button { droid.beginAiming(); aiming = true } label: { sideLabel("Aim", "scope") }
                .buttonStyle(.bordered)
            Text("Boost").modifier(HoldButton(isHeld: droid.isBoosting) { droid.isBoosting = $0 })
            Toggle(isOn: $tiltDriving) { sideLabel("Tilt", "iphone.gen3.motion") }
                .toggleStyle(.button)
                .buttonStyle(.bordered)
        }
        .frame(width: 84)
    }

    private func sideLabel(_ title: String, _ symbol: String) -> some View {
        VStack(spacing: 4) { Image(systemName: symbol).font(.title3); Text(title).font(.caption) }.frame(width: 60, height: 44)
    }

    private var quickReactions: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 8) {
            ForEach(quick.compactMap(Emote.named)) { EmoteButton(emote: $0) }
        }
    }

    private var stanceControls: some View {
        @Bindable var droid = droid
        return VStack(spacing: 12) {
            HStack {
                ForEach(Stance.allCases, id: \.self) { stance in
                    Button(stance.title) { droid.setStance(stance) }
                        .buttonStyle(.bordered)
                        .tint(droid.stance == stance ? .accentColor : .gray)
                        .accessibilityAddTraits(droid.stance == stance ? .isSelected : [])
                }
                Spacer()
                Button(droid.isWaddling ? "Stop waddle" : "Waddle") { droid.setWaddle(!droid.isWaddling) }.buttonStyle(.bordered)
            }
            LabeledContent("Top speed") {
                Slider(value: $droid.speedLimit, in: 0.1...1).frame(maxWidth: 240).accessibilityLabel("Top speed")
            }
        }
    }

    private var trip: some View {
        HStack {
            Reading(title: "Speed", value: droid.telemetry.speed, unit: "m/s")
            Reading(title: "Distance", value: droid.distance, unit: "m")
            Reading(title: "Top speed", value: droid.topSpeed, unit: "m/s")
            Button("Reset trip", systemImage: "arrow.counterclockwise") { droid.resetTrip() }.labelStyle(.iconOnly)
        }
    }
}

struct Reading: View {
    let title: String
    let value: Double
    let unit: String
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            Text("\(value, specifier: "%.1f") \(unit)").font(.body.monospacedDigit())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// A button that is on only while pressed.
private struct HoldButton: ViewModifier {
    let isHeld: Bool
    let change: (Bool) -> Void
    @GestureState private var pressing = false
    func body(content: Content) -> some View {
        VStack(spacing: 4) { Image(systemName: "hare.fill").font(.title3); content.font(.caption) }
            .frame(width: 84, height: 60)
            .background(isHeld ? Color.orange : Color.orange.opacity(0.2), in: .rect(cornerRadius: 12))
            .foregroundStyle(isHeld ? .black : .orange)
            .gesture(DragGesture(minimumDistance: 0).updating($pressing) { _, state, _ in state = true })
            .onChange(of: pressing) { change(pressing) }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { change(!isHeld) }
    }
}

struct Joystick: View {
    /// Called with -1...1 each way, y up, and with zeros on release.
    let changed: (Double, Double) -> Void
    // Gesture state resets itself even when the system cancels the touch, so the droid always gets the release.
    @GestureState private var drag: CGPoint?

    var body: some View {
        GeometryReader { space in
            let size = min(space.size.width, space.size.height)
            let radius = size / 2 - 32
            let center = CGPoint(x: space.size.width / 2, y: space.size.height / 2)
            let offset = knob(from: center, radius: radius)
            ZStack {
                Circle().fill(Color.accentColor.opacity(0.12))
                Circle().stroke(Color.accentColor.opacity(0.5), lineWidth: 2)
                Image(systemName: "chevron.up").foregroundStyle(.secondary).offset(y: -size / 2 + 18)
                Circle()
                    .fill(drag == nil ? Color.white.opacity(0.85) : Color.accentColor)
                    .frame(width: 64, height: 64)
                    .offset(offset)
            }
            .frame(width: size, height: size)
            .position(center)
            .contentShape(Circle())
            .gesture(DragGesture(minimumDistance: 0).updating($drag) { value, state, _ in state = value.location })
            .onChange(of: drag) { changed(offset.width / radius, -offset.height / radius) }
        }
        .aspectRatio(1, contentMode: .fit)
        .frame(maxWidth: 320)
        .accessibilityElement()
        .accessibilityLabel("Driving stick")
        .accessibilityHint("Drag to drive. The further you drag, the faster the droid goes.")
        .accessibilityAddTraits(.allowsDirectInteraction)
        .sensoryFeedback(.impact(weight: .light), trigger: drag == nil)
    }

    private func knob(from center: CGPoint, radius: Double) -> CGSize {
        guard let drag else { return .zero }
        let dx = drag.x - center.x, dy = drag.y - center.y
        let scale = min(1, radius / max(hypot(dx, dy), 0.001))
        return CGSize(width: dx * scale, height: dy * scale)
    }
}

/// Drives while held, steering with the tilt of the phone.
private struct TiltPad: View {
    @Environment(Droid.self) private var droid
    let tilt: TiltReader
    @GestureState private var pressing = false

    var body: some View {
        ZStack {
            Circle().fill(Color.accentColor.opacity(pressing ? 0.35 : 0.12))
            Circle().stroke(Color.accentColor.opacity(0.5), lineWidth: 2)
            if pressing {
                Circle().fill(.white).frame(width: 28, height: 28).offset(x: tilt.x * 90, y: -tilt.y * 90)
            } else {
                Text(tilt.isAvailable ? "Hold here, then tilt the phone to drive" : "This device has no motion sensor")
                    .font(.callout).multilineTextAlignment(.center).padding(30)
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .frame(maxWidth: 320)
        .gesture(DragGesture(minimumDistance: 0).updating($pressing) { _, state, _ in state = true })
        .onChange(of: pressing) {
            if pressing { tilt.start() } else { tilt.stop(); droid.drive(speed: 0, heading: 0) }
        }
        .onChange(of: [tilt.x, tilt.y]) {
            guard pressing else { return }
            let drive = stickToDrive(x: tilt.x, y: tilt.y)
            droid.drive(speed: drive.speed, heading: drive.heading)
        }
        .accessibilityLabel("Tilt driving pad")
        .accessibilityAddTraits(.allowsDirectInteraction)
    }
}

/// Phone tilt as a stick position, measured from how the phone was held at the start.
@MainActor @Observable final class TiltReader {
    private(set) var x = 0.0
    private(set) var y = 0.0
    @ObservationIgnored private let manager = CMMotionManager()
    @ObservationIgnored private var neutral: (x: Double, y: Double)?
    var isAvailable: Bool { manager.isDeviceMotionAvailable }

    func start() {
        neutral = nil
        manager.deviceMotionUpdateInterval = 1.0 / 20
        manager.startDeviceMotionUpdates(to: .main) { [weak self] motion, _ in
            guard let gravity = motion?.gravity else { return }
            MainActor.assumeIsolated { self?.update(gravity) }
        }
    }

    func stop() {
        manager.stopDeviceMotionUpdates()
        x = 0
        y = 0
    }

    private func update(_ g: CMAcceleration) {
        // Turn the readings to match how the screen is rotated (iPad).
        let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene
        let sideways: Double, forward: Double
        switch scene?.interfaceOrientation {
        case .landscapeRight: (sideways, forward) = (-g.y, g.x)
        case .landscapeLeft: (sideways, forward) = (g.y, -g.x)
        case .portraitUpsideDown: (sideways, forward) = (-g.x, -g.y)
        default: (sideways, forward) = (g.x, g.y)
        }
        let start = neutral ?? (sideways, forward)
        neutral = start
        // Full stick at roughly 30 degrees.
        x = min(max((sideways - start.x) * 2, -1), 1)
        y = min(max((forward - start.y) * 2, -1), 1)
    }
}

struct DomeControl: View {
    @Environment(Droid.self) private var droid
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Dome")
                Spacer()
                Text("\(Int(droid.domeAngle))°").monospacedDigit().foregroundStyle(.secondary)
                Button("Center") { droid.turnDome(to: 0) }.buttonStyle(.bordered).controlSize(.small)
            }
            Slider(value: Binding { droid.domeAngle } set: { droid.turnDome(to: $0.rounded()) }, in: Command.domeRange) { Text("Dome angle") }
                minimumValueLabel: { Image(systemName: "arrow.counterclockwise") } maximumValueLabel: { Image(systemName: "arrow.clockwise") }
        }
    }
}

struct AimView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(Droid.self) private var droid
    @State private var angle = 0.0

    var body: some View {
        VStack(spacing: 20) {
            Text("Aim the droid").font(.title2.bold())
            Text("Turn the ring until the blue light on the droid's back faces you. Up on the stick will then drive it away from you.")
                .foregroundStyle(.secondary).multilineTextAlignment(.center)
            GeometryReader { space in
                let size = min(space.size.width, space.size.height)
                let center = CGPoint(x: space.size.width / 2, y: space.size.height / 2)
                ZStack {
                    Circle().stroke(Color.accentColor.opacity(0.35), lineWidth: 26)
                    DomeMark().frame(width: size * 0.4)
                    Circle().fill(.white).frame(width: 44, height: 44)
                        .offset(y: -size / 2)
                        .rotationEffect(.degrees(angle))
                }
                .frame(width: size, height: size)
                .position(center)
                .contentShape(Circle())
                .gesture(DragGesture(minimumDistance: 0).onChanged { value in
                    angle = Point(value.location.x - center.x, center.y - value.location.y).heading
                    droid.aim(angle)
                })
            }
            .padding(24)
            .frame(maxWidth: 340, maxHeight: 340)
            .accessibilityElement()
            .accessibilityLabel("Aim ring")
            .accessibilityValue("\(Int(angle)) degrees")
            .accessibilityAdjustableAction { direction in
                angle = normalizedHeading(angle + (direction == .increment ? 15 : -15))
                droid.aim(angle)
            }
            Button("Done") { dismiss() }.buttonStyle(.borderedProminent).controlSize(.large)
        }
        .padding()
        .presentationDetents([.large])
    }
}
