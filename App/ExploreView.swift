import CoreMotion
import DroidKit
import SceneKit
import SwiftUI

/// A look around an invented starship. The droid's dome turns to face wherever the phone does.
struct ExploreView: View {
    @Environment(Droid.self) private var droid
    @State private var ship = Starship()
    @State private var room = Starship.Room.cockpit
    @State private var spot: Starship.Spot?
    @State private var domeFollows = true

    var body: some View {
        ZStack(alignment: .bottom) {
            SceneView(scene: ship.scene, pointOfView: ship.camera, options: [.rendersContinuously])
                .ignoresSafeArea(edges: .bottom)
                .overlay {
                    GeometryReader { space in
                        Color.clear.contentShape(Rectangle())
                            .gesture(DragGesture(minimumDistance: 8).onChanged { ship.drag(to: $0.translation) }.onEnded { _ in ship.endDrag() })
                            .simultaneousGesture(SpatialTapGesture().onEnded { tap in
                                spot = ship.spot(at: tap.location, in: space.size)
                                if spot != nil { droid.play(.random(in: "Chatty")) }
                            })
                    }
                }
                .accessibilityLabel("Starship interior")
            VStack(spacing: 12) {
                if let spot {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(spot.title).font(.headline)
                            Spacer()
                            Button("Close", systemImage: "xmark") { self.spot = nil }.labelStyle(.iconOnly)
                        }
                        Text(spot.fact).font(.subheadline)
                    }
                    .padding()
                    .background(.regularMaterial, in: .rect(cornerRadius: 16))
                } else {
                    Text("Move your phone or drag to look around. Tap a glowing marker.").font(.caption).padding(8).background(.regularMaterial, in: .capsule)
                }
                Picker("Room", selection: $room) { ForEach(Starship.Room.allCases, id: \.self) { Text($0.rawValue) } }.pickerStyle(.segmented)
                Toggle("Dome follows me", isOn: $domeFollows)
            }
            .padding()
            .background(.black.opacity(0.4))
        }
        .onAppear { ship.start() }
        .onDisappear { ship.stop(); droid.turnDome(to: 0) }
        .onChange(of: room) { spot = nil; ship.enter(room) }
        .onChange(of: ship.dome) { if domeFollows, droid.activity == nil { droid.turnDome(to: ship.dome) } }
    }
}

@MainActor @Observable final class Starship {
    enum Room: String, CaseIterable { case cockpit = "Cockpit", engine = "Engine room", hold = "Cargo hold" }
    struct Spot { let title: String; let fact: String }

    let scene = SCNScene()
    let camera = SCNNode()
    /// Where the viewer looks, in degrees to the right of the start, in 5 degree steps.
    private(set) var dome = 0.0

    @ObservationIgnored private let motion = CMMotionManager()
    @ObservationIgnored private var contents = SCNNode()
    @ObservationIgnored private var spots: [String: Spot] = [:]
    @ObservationIgnored private var motionStart: Double?
    @ObservationIgnored private var motionYaw = 0.0, motionPitch = 0.0
    @ObservationIgnored private var dragYaw = 0.0, dragPitch = 0.0
    @ObservationIgnored private var dragBase: (yaw: Double, pitch: Double)?

    init() {
        camera.camera = SCNCamera()
        camera.camera?.fieldOfView = 70
        camera.camera?.zNear = 0.05
        camera.camera?.zFar = 300
        camera.camera?.wantsHDR = true
        camera.camera?.bloomIntensity = 0.6
        camera.position = SCNVector3(0, 1.5, 0)
        scene.rootNode.addChildNode(camera)
        scene.rootNode.addChildNode(contents)
        scene.background.contents = UIColor(red: 0.01, green: 0.01, blue: 0.04, alpha: 1)
        enter(.cockpit)
    }

    // MARK: Looking

    func start() {
        guard motion.isDeviceMotionAvailable else { return }
        motionStart = nil
        motion.deviceMotionUpdateInterval = 1.0 / 60
        motion.startDeviceMotionUpdates(to: .main) { [weak self] data, _ in
            guard let data else { return }
            MainActor.assumeIsolated { self?.look(data) }
        }
    }

    func stop() { motion.stopDeviceMotionUpdates() }

    private func look(_ data: CMDeviceMotion) {
        // The direction out of the back of the phone, in a frame whose Z axis points up.
        let r = data.attitude.rotationMatrix
        let x = -r.m31, y = -r.m32, z = -r.m33
        motionPitch = asin(min(max(z, -1), 1))
        if hypot(x, y) > 0.2 {
            let yaw = atan2(y, x)
            if motionStart == nil { motionStart = yaw }
            motionYaw = yaw - motionStart!
        }
        aim()
    }

    func drag(to translation: CGSize) {
        let base = dragBase ?? (dragYaw, dragPitch)
        dragBase = base
        dragYaw = base.yaw + translation.width * 0.005
        dragPitch = min(max(base.pitch + translation.height * 0.005, -1.2), 1.2)
        aim()
    }

    func endDrag() { dragBase = nil }

    private func aim() {
        let yaw = motionYaw + dragYaw
        camera.eulerAngles = SCNVector3(Float(min(max(motionPitch + dragPitch, -1.4), 1.4)), Float(yaw), 0)
        let right = turn(from: 0, to: -yaw * 180 / .pi)
        let step = (right / 5).rounded() * 5
        if step != dome { dome = step }
    }

    /// Finds the marker nearest to a tap, by where each one appears on screen.
    func spot(at tap: CGPoint, in size: CGSize) -> Spot? {
        let half = tan(70 / 2 * Double.pi / 180)
        // SceneKit applies the field of view to the vertical axis by default.
        let scale = size.height / 2 / half
        var best: (distance: Double, spot: Spot)?
        for node in contents.childNodes {
            guard let name = node.name, let spot = spots[name] else { continue }
            let p = camera.convertPosition(node.position, from: scene.rootNode)
            guard p.z < 0 else { continue }
            let x = size.width / 2 + Double(p.x / -p.z) * scale, y = size.height / 2 - Double(p.y / -p.z) * scale
            let distance = hypot(x - tap.x, y - tap.y)
            if distance < 60, distance < best?.distance ?? .infinity { best = (distance, spot) }
        }
        return best?.spot
    }

    // MARK: Building

    func enter(_ room: Room) {
        contents.removeFromParentNode()
        contents = SCNNode()
        spots = [:]
        scene.rootNode.addChildNode(contents)
        shell(color: room == .cockpit ? .darkGray : room == .engine ? UIColor(red: 0.2, green: 0.12, blue: 0.1, alpha: 1) : UIColor(red: 0.16, green: 0.2, blue: 0.2, alpha: 1), window: room == .cockpit)
        switch room {
        case .cockpit: cockpit()
        case .engine: engineRoom()
        case .hold: cargoHold()
        }
    }

    private func material(_ color: UIColor, glow: Bool = false) -> SCNMaterial {
        let m = SCNMaterial()
        m.diffuse.contents = color
        m.roughness.contents = 0.6
        m.lightingModel = glow ? .constant : .physicallyBased
        if glow { m.emission.contents = color }
        return m
    }

    @discardableResult private func add(_ shape: SCNGeometry, _ color: UIColor, at p: (Double, Double, Double), glow: Bool = false, turned: (Double, Double, Double) = (0, 0, 0)) -> SCNNode {
        shape.materials = [material(color, glow: glow)]
        let node = SCNNode(geometry: shape)
        node.position = SCNVector3(p.0, p.1, p.2)
        node.eulerAngles = SCNVector3(turned.0, turned.1, turned.2)
        contents.addChildNode(node)
        return node
    }

    private func box(_ w: Double, _ h: Double, _ l: Double, bevel: Double = 0.02) -> SCNBox { SCNBox(width: w, height: h, length: l, chamferRadius: bevel) }

    private func light(_ color: UIColor, _ strength: Double, at p: (Double, Double, Double)) {
        let node = SCNNode()
        node.light = SCNLight()
        node.light?.type = .omni
        node.light?.color = color
        node.light?.intensity = strength
        node.light?.attenuationEndDistance = 14
        node.position = SCNVector3(p.0, p.1, p.2)
        contents.addChildNode(node)
    }

    private func mark(_ title: String, _ fact: String, at p: (Double, Double, Double)) {
        let node = add(SCNSphere(radius: 0.07), .cyan, at: p, glow: true)
        node.name = title
        spots[title] = Spot(title: title, fact: fact)
        node.runAction(.repeatForever(.sequence([.scale(to: 1.5, duration: 0.7), .scale(to: 1, duration: 0.7)])))
    }

    /// Eight wall panels around the viewer, with a floor, a ceiling and light strips.
    private func shell(color: UIColor, window: Bool) {
        add(SCNCylinder(radius: 4.4, height: 0.1), .black.withAlphaComponent(1), at: (0, -0.05, 0))
        add(SCNCylinder(radius: 4.4, height: 0.1), color, at: (0, 3.05, 0))
        for i in 0..<8 {
            let angle = Double(i) * .pi / 4
            if window && i == 0 { continue }
            let x = -sin(angle) * 4, z = -cos(angle) * 4
            add(box(3.4, 3, 0.15), color, at: (x, 1.5, z), turned: (0, angle, 0))
            add(box(3.2, 0.05, 0.05), UIColor(red: 0.3, green: 0.7, blue: 1, alpha: 1), at: (x * 0.97, 2.7, z * 0.97), glow: true, turned: (0, angle, 0))
            for k in [-1.0, 0, 1] {
                add(box(0.9, 0.7, 0.06), color.withAlphaComponent(1), at: (x * 0.97 + cos(angle) * k, 0.6, z * 0.97 - sin(angle) * k), turned: (0, angle, 0))
            }
        }
        light(.white, 500, at: (0, 2.7, 0))
        light(UIColor(red: 0.5, green: 0.7, blue: 1, alpha: 1), 400, at: (0, 1.5, -2.5))
    }

    private func cockpit() {
        var random = SystemRandomNumberGenerator()
        for _ in 0..<250 {
            let x = Double.random(in: -90...90, using: &random), y = Double.random(in: -50...60, using: &random)
            add(SCNSphere(radius: Double.random(in: 0.08...0.25, using: &random)), .white, at: (x, y, -120), glow: true)
        }
        let planet = add(SCNSphere(radius: 16), UIColor(red: 0.75, green: 0.45, blue: 0.25, alpha: 1), at: (-22, 10, -80))
        planet.runAction(.repeatForever(.rotateBy(x: 0, y: 1, z: 0, duration: 60)))
        add(SCNTorus(ringRadius: 24, pipeRadius: 0.8), UIColor(red: 0.85, green: 0.75, blue: 0.6, alpha: 1), at: (-22, 10, -80), turned: (0.4, 0, 0.2))
        let sun = SCNNode()
        sun.light = SCNLight()
        sun.light?.type = .directional
        sun.light?.intensity = 700
        sun.eulerAngles = SCNVector3(-0.4, -0.9, 0)
        contents.addChildNode(sun)

        for x in [-1.6, 0, 1.6] { add(box(0.09, 3, 0.12), .gray, at: (x, 1.5, -3.9)) }
        add(box(3.4, 0.7, 0.8), .darkGray, at: (0, 0.35, -3), turned: (-0.3, 0, 0))
        for i in 0..<18 {
            let colors: [UIColor] = [.systemRed, .systemGreen, .systemYellow, .cyan, .white]
            add(box(0.09, 0.04, 0.09), colors[i % 5], at: (-1.4 + Double(i % 9) * 0.35, 0.78 - Double(i / 9) * 0.06, -2.95 + Double(i / 9) * 0.2), glow: true)
        }
        for x in [-0.8, 0.8] {
            add(box(0.6, 0.15, 0.6, bevel: 0.05), .brown, at: (x, 0.5, -1.9))
            add(box(0.6, 0.8, 0.12, bevel: 0.05), .brown, at: (x, 0.95, -1.6))
        }
        mark("Ringed planet", "Saturn is not the only planet with rings. Jupiter, Uranus and Neptune have them too, but theirs are thin and dark.", at: (-1, 2.1, -3.5))
        mark("Navigation", "Spacecraft find their way with star trackers: cameras that compare the stars they see with a map stored on board.", at: (0.9, 1.1, -2.8))
        mark("Life support", "On the International Space Station, water is recycled from breath, sweat and urine, and used again for drinking.", at: (3.3, 1.5, 0.3))
        mark("Radio", "Radio signals travel at the speed of light. Even so, a message to Mars takes between about 3 and 22 minutes.", at: (-3.3, 1.4, 0.8))
    }

    private func engineRoom() {
        light(.orange, 700, at: (0, 1.2, -2.2))
        let core = add(SCNCylinder(radius: 0.5, height: 3), UIColor(red: 1, green: 0.55, blue: 0.2, alpha: 1), at: (0, 1.5, -2.8), glow: true)
        core.runAction(.repeatForever(.sequence([.fadeOpacity(to: 0.6, duration: 1.2), .fadeOpacity(to: 1, duration: 1.2)])))
        for y in [0.3, 1, 1.7, 2.4] {
            let ring = add(SCNTorus(ringRadius: 0.75, pipeRadius: 0.08), .lightGray, at: (0, y, -2.8))
            ring.runAction(.repeatForever(.rotateBy(x: 0, y: 2, z: 0, duration: 4)))
        }
        for i in 0..<6 {
            add(SCNCylinder(radius: 0.09, height: 3), i % 2 == 0 ? .systemTeal : .gray, at: (3.5, 1.5, -1.4 + Double(i) * 0.5))
            add(SCNCylinder(radius: 0.07, height: 3), .brown, at: (-3.5, 1.5, -1.4 + Double(i) * 0.5))
        }
        mark("Reactor", "The Voyager probes, launched in 1977, are powered by the heat of decaying plutonium.", at: (0, 1.4, -2))
        mark("Coolant", "In space there is no air to carry heat away. Spacecraft get rid of it by glowing in infrared from large radiators.", at: (3.2, 1.6, 0))
        mark("Ion drive", "Real ion engines push about as hard as a sheet of paper resting on your hand, but they can keep pushing for years.", at: (-3.2, 1.6, 0))
        mark("Tools", "Astronauts tie their tools on. One tool bag lost on a spacewalk in 2008 circled Earth for months.", at: (0.4, 1.2, 3.3))
    }

    private func cargoHold() {
        let crates: [(Double, Double, Double, Double)] = [(-2.4, 0.4, -2.2, 0.8), (-1.5, 0.3, -2.7, 0.6), (-2.3, 1.1, -2.2, 0.6), (2.3, 0.5, -2, 1), (2.5, 1.3, -2, 0.6), (2.7, 0.35, 1.6, 0.7), (-2.6, 0.45, 1.9, 0.9)]
        for (i, c) in crates.enumerated() {
            add(box(c.3, c.3, c.3, bevel: 0.04), [UIColor.brown, .systemIndigo, .olive, .gray][i % 4], at: (c.0, c.1, c.2), turned: (0, Double(i) * 0.4, 0))
        }
        add(box(1.8, 2.3, 0.1), .gray, at: (0, 1.15, -3.8))
        for y in [0.4, 0.8, 1.2, 1.6, 2] { add(box(1.6, 0.04, 0.05), .systemYellow, at: (0, y, -3.72), glow: true) }
        mark("Airlock", "An airlock has two doors that are never open together, so the crew can step outside without losing the ship's air.", at: (0, 1.5, -3.4))
        mark("Crates", "In orbit a crate weighs nothing, but it is still hard to start and stop. Its mass has not changed.", at: (-1.9, 1.1, -1.8))
        mark("Repair robots", "The rover Curiosity landed on Mars in 2012 and drives with six wheels, each with its own motor.", at: (2.2, 1.9, -1.8))
        mark("Garden", "Astronauts have grown and eaten lettuce on the International Space Station.", at: (-2.4, 1.3, 1.7))
    }
}

private extension UIColor {
    static let olive = UIColor(red: 0.35, green: 0.38, blue: 0.2, alpha: 1)
}
