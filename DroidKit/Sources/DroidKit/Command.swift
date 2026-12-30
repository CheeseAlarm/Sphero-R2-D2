import Foundation

public enum Stance: String, Codable, CaseIterable, Sendable {
    case tripod, bipod
    public var title: String { self == .tripod ? "Three legs" : "Two legs" }
}

public struct RGB: Codable, Hashable, Sendable {
    public var red, green, blue: UInt8
    public init(_ red: UInt8, _ green: UInt8, _ blue: UInt8) {
        self.red = red; self.green = green; self.blue = blue
    }
}

/// Every light on the droid. A nil value leaves that light alone.
public struct Lights: Codable, Hashable, Sendable {
    public var front: RGB?
    public var back: RGB?
    /// Brightness of the small display panels on the dome.
    public var logic: UInt8?
    public var projector: UInt8?

    public init(front: RGB? = nil, back: RGB? = nil, logic: UInt8? = nil, projector: UInt8? = nil) {
        self.front = front; self.back = back; self.logic = logic; self.projector = projector
    }
}

/// A request that can be sent to the droid.
public struct Command: Equatable, Sendable {
    public var device: UInt8
    public var command: UInt8
    public var data: [UInt8]
    /// A waiting command is replaced by a newer one with the same key, so controls never lag behind the finger.
    public var key: String?
    /// Jumps ahead of everything that is waiting.
    public var urgent = false
    public var retries = 0

    init(_ device: UInt8, _ command: UInt8, _ data: [UInt8] = [], key: String? = nil, urgent: Bool = false, retries: Int = 0) {
        self.device = device; self.command = command; self.data = data
        self.key = key; self.urgent = urgent; self.retries = retries
    }

    // MARK: Power (0x13) and system (0x11, 0x19)
    public static let wake = Command(0x13, 0x0D, retries: 2)
    public static let sleep = Command(0x13, 0x01, urgent: true, retries: 2)
    public static let batteryVoltage = Command(0x13, 0x03, key: "volts")
    public static let batteryState = Command(0x13, 0x04, key: "battery")
    public static let firmwareVersion = Command(0x11, 0x00, retries: 1)

    // MARK: Driving (0x16)
    /// - Parameters:
    ///   - speed: 0 to 255.
    ///   - heading: degrees clockwise from the direction the droid was aimed.
    public static func drive(speed: UInt8, heading: Double) -> Command {
        let degrees = UInt16(normalizedHeading(heading).rounded()) % 360
        return Command(0x16, 0x07, [speed] + degrees.bigEndianBytes + [0], key: "drive", urgent: speed == 0, retries: speed == 0 ? 3 : 0)
    }
    /// Makes the direction the droid faces now the new heading 0.
    public static let resetHeading = Command(0x16, 0x06, retries: 2)

    // MARK: Dome, legs and performances (0x17)
    public static let domeRange: ClosedRange<Double> = -160...180
    public static func dome(_ degrees: Double) -> Command {
        let value = Float(min(max(degrees, domeRange.lowerBound), domeRange.upperBound))
        return Command(0x17, 0x0F, value.bitPattern.bigEndianBytes, key: "dome")
    }
    public static let domePosition = Command(0x17, 0x14)
    public static func stance(_ stance: Stance) -> Command {
        Command(0x17, 0x0D, [stance == .tripod ? 1 : 2], key: "legs", retries: 1)
    }
    public static let waddle = Command(0x17, 0x0D, [3], key: "legs")
    public static let stopLegs = Command(0x17, 0x0D, [0], key: "legs", urgent: true, retries: 2)
    public static let legState = Command(0x17, 0x25, key: "legState")
    public static let enableLegEvents = Command(0x17, 0x2A, [1], retries: 1)
    public static func emote(_ id: UInt16) -> Command { Command(0x17, 0x05, id.bigEndianBytes, key: "emote") }
    public static let stopEmote = Command(0x17, 0x2B, key: "emote", urgent: true, retries: 2)
    public static func idleAnimations(_ on: Bool) -> Command { Command(0x17, 0x2C, [on ? 1 : 0], key: "idle", retries: 1) }

    // MARK: Sensors (0x18)
    /// Attitude, acceleration, position and velocity, in that order, as big-endian floats.
    static let sensorMask: UInt32 = 0x7E078
    public static func streamSensors(everyMilliseconds interval: UInt16) -> Command {
        Command(0x18, 0x00, interval.bigEndianBytes + [0] + (interval == 0 ? 0 : sensorMask).bigEndianBytes, retries: 2)
    }
    public static let resetPosition = Command(0x18, 0x13, retries: 1)
    /// With the flag off, the position's Y axis always points along heading 0.
    public static let alignPositionToHeading = Command(0x18, 0x17, [0], retries: 1)
    /// - Parameter threshold: lower is more sensitive. The same value is used for every axis because
    ///   published sources disagree on the order of the four threshold bytes.
    public static func detectCollisions(threshold: UInt8) -> Command {
        Command(0x18, 0x11, [1, threshold, threshold, threshold, threshold, 50], key: "collision", retries: 2)
    }

    // MARK: Sound and light (0x1A)
    public static func sound(_ id: UInt16) -> Command { Command(0x1A, 0x07, id.bigEndianBytes + [0], key: "sound") }
    public static func volume(_ level: UInt8) -> Command { Command(0x1A, 0x08, [level], key: "volume", retries: 1) }
    public static let stopSound = Command(0x1A, 0x0A, key: "sound", urgent: true, retries: 1)
    public static func lights(_ lights: Lights) -> Command? {
        // Bits 0-2 front RGB, 3 logic displays, 4-6 back RGB, 7 holo projector.
        var mask: UInt16 = 0
        var values: [UInt8] = []
        if let c = lights.front { mask |= 0x07; values += [c.red, c.green, c.blue] }
        if let level = lights.logic { mask |= 0x08; values.append(level) }
        if let c = lights.back { mask |= 0x70; values += [c.red, c.green, c.blue] }
        if let level = lights.projector { mask |= 0x80; values.append(level) }
        guard mask != 0 else { return nil }
        return Command(0x1A, 0x0E, mask.bigEndianBytes + values, key: "lights\(mask)")
    }
    public static let idleLights = Command(0x1A, 0x19)
}

/// Sends one command at a time, spaced so the droid keeps up, and repeats the ones that matter if they get lost.
public struct CommandQueue: Sendable {
    /// Shortest gap between two commands. 0.12 s is the figure other R2-D2 libraries use.
    public static let spacing = 0.12
    static let timeout = 0.6

    private struct InFlight { var command: Command; var sequence: UInt8; var sentAt: Double }

    public private(set) var waiting: [Command] = []
    private var inFlight: InFlight?
    private var lastSent = -Double.infinity
    private var sequence: UInt8 = 0

    public init() {}

    public var isIdle: Bool { waiting.isEmpty && inFlight == nil }

    public mutating func add(_ command: Command) {
        if let key = command.key {
            if !command.urgent, let index = waiting.firstIndex(where: { $0.key == key }) {
                if waiting[index].urgent {
                    // Keep order: a waiting stop still goes out before whatever comes next.
                    waiting.removeAll { $0.key == key && !$0.urgent }
                } else {
                    waiting[index] = command
                    return
                }
            } else {
                waiting.removeAll { $0.key == key }
            }
        }
        if command.urgent {
            waiting.insert(command, at: waiting.firstIndex { !$0.urgent } ?? waiting.endIndex)
        } else {
            waiting.append(command)
        }
    }

    /// Returns the next packet to transmit, or nil if it is not time yet.
    public mutating func next(now: Double) -> Packet? {
        if let lost = inFlight {
            guard now - lost.sentAt >= CommandQueue.timeout else { return nil }
            inFlight = nil
            retry(lost.command)
        }
        guard now - lastSent >= CommandQueue.spacing, !waiting.isEmpty else { return nil }
        let command = waiting.removeFirst()
        let packet = Packet(device: command.device, command: command.command, sequence: sequence, data: command.data)
        inFlight = InFlight(command: command, sequence: sequence, sentAt: now)
        sequence = sequence >= 0xFE ? 0 : sequence + 1
        lastSent = now
        return packet
    }

    /// Records the droid's answer. Returns the command it belongs to.
    public mutating func acknowledge(_ packet: Packet) -> Command? {
        guard let sent = inFlight, packet.isResponse, sent.sequence == packet.sequence,
              sent.command.device == packet.device, sent.command.command == packet.command else { return nil }
        inFlight = nil
        if packet.error == 0x08 { retry(sent.command) } // busy
        return sent.command
    }

    private mutating func retry(_ command: Command) {
        // Never bring back something a newer command has replaced.
        guard command.retries > 0, command.key == nil || !waiting.contains(where: { $0.key == command.key }) else { return }
        var again = command
        again.retries -= 1
        add(again)
    }
}
