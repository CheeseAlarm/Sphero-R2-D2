import Foundation
import Observation

/// Carries bytes to and from a droid: Bluetooth in the app, a simulator in demo mode and in tests.
@MainActor public protocol DroidLink: AnyObject {
    var onReceive: (([UInt8]) -> Void)? { get set }
    func write(_ bytes: [UInt8])
}

/// The connected droid: everything the screens show, and everything they can ask for.
@MainActor @Observable public final class Droid {
    public enum Power: String, Sendable { case charged = "Charged", charging = "Charging", onBattery = "On battery", low = "Low battery", critical = "Battery critical", unknown = "Unknown" }

    // MARK: State shown on screen
    public private(set) var isConnected = false
    public private(set) var name = ""
    public private(set) var kind = DroidKind.r2d2
    public private(set) var firmware: String?
    public private(set) var volts: Double?
    public private(set) var power = Power.unknown
    public private(set) var stance: Stance?
    public private(set) var domeAngle = 0.0
    public private(set) var isWaddling = false
    public private(set) var isPerforming = false
    public private(set) var isAiming = false
    public private(set) var telemetry = Telemetry()
    public private(set) var heading = 0.0
    public private(set) var speed = 0.0
    public private(set) var collisions = 0
    public private(set) var distance = 0.0
    public private(set) var topSpeed = 0.0
    public private(set) var peakAcceleration = 0.0
    public private(set) var activity: (any Activity)?
    /// Why the last activity ended.
    public private(set) var notice: String?

    // MARK: Settings
    /// Fraction of full power, 0 to 1.
    public var speedLimit = 0.5
    public var fullSpeed = 1.0
    /// Lifts the speed limit for hand driving while held.
    public var isBoosting = false
    public var volume = 0.6 { didSet { if volume != oldValue { send(.volume(byte(volume))) } } }
    public var idleAnimations = false { didSet { if idleAnimations != oldValue { send(.idleAnimations(idleAnimations)) } } }
    /// 0 is least sensitive, 1 most.
    public var bumpSensitivity = 0.5 { didSet { if bumpSensitivity != oldValue { send(collisionCommand) } } }

    @ObservationIgnored private var link: (any DroidLink)?
    @ObservationIgnored private var queue = CommandQueue()
    @ObservationIgnored private var decoder = PacketDecoder()
    @ObservationIgnored private var now = 0.0
    @ObservationIgnored private var lastDrive = -Double.infinity
    @ObservationIgnored private var sentDrive: (speed: UInt8, heading: Int)?
    @ObservationIgnored private var stanceDeadline: Double?
    @ObservationIgnored private var stanceTarget: Stance?
    @ObservationIgnored private var performanceDeadline = 0.0
    @ObservationIgnored private var lastPoll = 0.0
    @ObservationIgnored private var lastBump = -Double.infinity
    /// How often the current drive command is repeated while moving. The droid stops by itself if they cease.
    private static let driveRepeat = 0.2

    public init() {}

    /// A rough figure: 3.4 V is treated as empty and 3.65 V as full.
    public var batteryLevel: Double? { volts.map { min(max(($0 - 3.4) / 0.25, 0), 1) } }

    private func byte(_ fraction: Double) -> UInt8 { UInt8((min(max(fraction, 0), 1) * 255).rounded()) }
    private var collisionCommand: Command { .detectCollisions(threshold: UInt8(150 - 110 * min(max(bumpSensitivity, 0), 1))) }

    // MARK: Connection

    public func attach(_ link: any DroidLink, name: String, kind: DroidKind) {
        detach()
        self.link = link
        self.name = name
        self.kind = kind
        isConnected = true
        link.onReceive = { [weak self] in self?.receive($0) }
        lastPoll = now
        [.wake, .volume(byte(volume)), .firmwareVersion, .batteryVoltage, .batteryState, .enableLegEvents, .legState, .domePosition,
         .alignPositionToHeading, collisionCommand, .idleAnimations(idleAnimations), .streamSensors(everyMilliseconds: 100)].forEach(send)
    }

    public func detach() {
        link?.onReceive = nil
        link = nil
        queue = CommandQueue()
        decoder = PacketDecoder()
        isConnected = false
        activity = nil
        firmware = nil; volts = nil; power = .unknown; stance = nil
        isWaddling = false; isPerforming = false; isAiming = false
        telemetry = Telemetry()
        heading = 0; speed = 0
        sentDrive = nil; stanceDeadline = nil; stanceTarget = nil
        resetTrip()
    }

    public func resetTrip() { distance = 0; topSpeed = 0; peakAcceleration = 0; collisions = 0 }

    private func send(_ command: Command) { if isConnected { queue.add(command) } }

    // MARK: Driving

    /// Drives by hand. Takes over from whatever the droid was doing. Speed is 0 to 1 of the speed limit.
    public func drive(speed: Double, heading: Double) {
        guard isConnected, !isAiming else { return }
        if speed > 0 { endActivity(nil) }
        setDrive(speed: speed * (isBoosting ? 1 : speedLimit), heading: speed > 0 ? heading : self.heading)
    }

    private func setDrive(speed: Double, heading: Double) {
        self.speed = min(max(speed, 0), 1)
        self.heading = normalizedHeading(heading)
        guard self.speed > 0 else { return }
        if isPerforming { stopPerformance() }
        if isWaddling { stopWaddle() }
        if stance != .tripod, stanceTarget != .tripod { setStance(.tripod) }
    }

    private var canDrive: Bool { stance == .tripod && stanceDeadline == nil && !isWaddling }

    /// Halts everything at once.
    public func stop() {
        endActivity(nil)
        speed = 0
        isAiming = false
        guard isConnected else { return }
        if isWaddling { stopWaddle() }
        isPerforming = false
        send(.stopSound)
        send(.stopEmote)
        sendDrive(force: true)
    }

    private func sendDrive(force: Bool = false) {
        let wanted: (speed: UInt8, heading: Int)
        if speed > 0 {
            guard canDrive else { return }
            wanted = (max(byte(speed), 1), Int(heading.rounded()) % 360)
        } else {
            wanted = (0, Int(heading.rounded()) % 360)
        }
        let changed = sentDrive.map { $0 != wanted } ?? (wanted.speed > 0 || isAiming)
        guard force || (changed && now - lastDrive >= 0.05) || (wanted.speed > 0 && now - lastDrive >= Self.driveRepeat) else { return }
        sentDrive = wanted
        lastDrive = now
        send(.drive(speed: wanted.speed, heading: Double(wanted.heading)))
    }

    // MARK: Aiming: turn the droid until its front points away from the user, then call that heading 0.

    public func beginAiming() {
        guard isConnected else { return }
        endActivity(nil)
        speed = 0
        isAiming = true
        if stance != .tripod { setStance(.tripod) }
        send(.lights(Lights(back: RGB(0, 0, 255)))!)
    }

    public func aim(_ heading: Double) { if isAiming { self.heading = normalizedHeading(heading) } }

    public func endAiming() {
        guard isAiming else { return }
        isAiming = false
        sendDrive(force: true)
        send(.resetHeading)
        send(.resetPosition)
        send(.lights(Lights(back: RGB(0, 0, 0)))!)
        heading = 0
        sentDrive = (0, 0)
    }

    // MARK: Body

    public func turnDome(to degrees: Double) {
        domeAngle = min(max(degrees, Command.domeRange.lowerBound), Command.domeRange.upperBound)
        send(.dome(domeAngle))
    }

    public func setStance(_ stance: Stance) {
        guard isConnected else { return }
        if stance == .bipod { speed = 0; sendDrive() }
        isWaddling = false
        stanceTarget = stance
        stanceDeadline = now + 3
        send(.stance(stance))
    }

    public func setWaddle(_ on: Bool) {
        guard isConnected, on != isWaddling else { return }
        if on {
            speed = 0
            sendDrive()
            isWaddling = true
            stance = nil
            send(.waddle)
        } else { stopWaddle() }
    }

    private func stopWaddle() {
        isWaddling = false
        send(.stopLegs)
        send(.legState)
    }

    public func perform(_ emote: Emote) {
        guard isConnected else { return }
        endActivity(nil)
        startPerformance(emote.id)
    }

    private func startPerformance(_ id: UInt16) {
        speed = 0
        if let sentDrive, sentDrive.speed > 0 { sendDrive(force: true) }
        isPerforming = true
        performanceDeadline = now + 20
        send(.emote(id))
    }

    private func stopPerformance() {
        isPerforming = false
        send(.stopEmote)
        send(.legState)
    }

    public func play(_ sound: DroidSound) { send(.sound(sound.id)) }
    public func stopSound() { send(.stopSound) }
    public func setLights(_ lights: Lights) { if let command = Command.lights(lights) { send(command) } }
    public func resumeAutomaticLights() { send(.idleLights) }

    public func sleep() {
        stop()
        send(.sleep)
    }

    // MARK: Activities

    public func start(_ activity: any Activity) {
        guard isConnected else { return }
        stop()
        notice = nil
        self.activity = activity
    }

    public func endActivity(_ reason: String?) {
        guard activity != nil else { return }
        activity = nil
        notice = reason
        speed = 0
        if isWaddling { stopWaddle() }
        sendDrive()
    }

    private func apply(_ output: ActivityOutput) {
        switch output {
        case .drive(let speed, let heading): setDrive(speed: min(speed, speedLimit), heading: heading)
        case .emote(let id): startPerformance(id)
        case .sound(let id): send(.sound(id))
        case .stopSound: send(.stopSound)
        case .dome(let degrees): turnDome(to: degrees)
        case .stance(let stance): setStance(stance)
        case .waddle(let on): setWaddle(on)
        case .lights(let lights): setLights(lights)
        case .finish(let reason): endActivity(reason)
        }
    }

    // MARK: Heartbeat

    /// Call about 20 times a second with a steadily increasing clock, in seconds.
    public func tick(now: Double) {
        self.now = now
        guard isConnected else { return }
        if let deadline = stanceDeadline, now >= deadline { finishStance(stanceTarget) }
        if isPerforming, now >= performanceDeadline { finishPerformance() }
        if let activity {
            let context = ActivityContext(now: now, telemetry: telemetry, collisions: collisions, isPerforming: isPerforming,
                                          canDrive: canDrive, speedLimit: speedLimit, fullSpeed: fullSpeed)
            activity.step(context).forEach(apply)
        }
        if speed > 0 || isAiming || sentDrive != nil { sendDrive() }
        if now - lastPoll >= 30 {
            lastPoll = now
            send(.batteryVoltage)
            send(.batteryState)
        }
        if let packet = queue.next(now: now) { link?.write(packet.encoded()) }
    }

    private func finishStance(_ reached: Stance?) {
        stance = reached
        stanceDeadline = nil
        stanceTarget = nil
    }

    private func finishPerformance() {
        isPerforming = false
        send(.legState) // a performance can leave the droid on two legs or three
    }

    // MARK: Messages from the droid

    private func receive(_ bytes: [UInt8]) {
        for packet in decoder.feed(bytes) {
            if packet.isResponse {
                guard queue.acknowledge(packet) != nil, packet.error == 0 else { continue }
                handleAnswer(packet)
            } else {
                handleEvent(packet)
            }
        }
    }

    private func handleAnswer(_ packet: Packet) {
        switch (packet.device, packet.command) {
        case (0x13, 0x03): volts = packet.data.integer(at: 0, as: UInt16.self).map { Double($0) / 100 }
        case (0x13, 0x04): updatePower(packet.data.first)
        case (0x11, 0x00):
            if let a: UInt16 = packet.data.integer(at: 0), let b: UInt16 = packet.data.integer(at: 2), let c: UInt16 = packet.data.integer(at: 4) { firmware = "\(a).\(b).\(c)" }
        case (0x17, 0x25):
            guard stanceDeadline == nil else { return }
            switch packet.data.first {
            case 1: stance = .tripod
            case 2: stance = .bipod
            default: stance = nil
            }
        case (0x17, 0x14): if let angle = packet.data.float(at: 0), Command.domeRange.contains(angle) { domeAngle = angle }
        default: break
        }
    }

    private func updatePower(_ code: UInt8?) {
        switch code {
        case 0: power = .charged
        case 1: power = .charging
        case 2, 3: power = .onBattery
        case 4: power = .low
        case 5: power = .critical
        default: power = .unknown
        }
    }

    private func handleEvent(_ packet: Packet) {
        switch (packet.device, packet.command) {
        case (0x17, 0x11): if isPerforming { finishPerformance() }
        case (0x17, 0x26): if stanceDeadline != nil { finishStance(stanceTarget) }
        case (0x18, 0x02): updateTelemetry(packet.data)
        case (0x18, 0x12):
            guard now - lastBump > 0.5 else { return }
            lastBump = now
            collisions += 1
        case (0x13, 0x06): updatePower(packet.data.first)
        default: break
        }
    }

    private func updateTelemetry(_ data: [UInt8]) {
        let v = (0..<10).compactMap { data.float(at: $0 * 4) }
        guard v.count == 10, v.allSatisfy(\.isFinite) else { return }
        var t = Telemetry()
        (t.pitch, t.roll, t.yaw) = (v[0], v[1], v[2])
        t.acceleration = (v[3] * v[3] + v[4] * v[4] + v[5] * v[5]).squareRoot()
        t.position = Point(v[6], v[7])
        t.velocity = Point(v[8], v[9])
        t.receivedAt = now
        if telemetry.receivedAt > 0 {
            let moved = (t.position - telemetry.position).length
            // Larger jumps are the position being reset, not travel.
            if moved > 0.002, moved < 0.6 { distance += moved }
        }
        topSpeed = max(topSpeed, t.speed)
        peakAcceleration = max(peakAcceleration, t.acceleration)
        telemetry = t
    }
}
