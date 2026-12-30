import Foundation

/// A pretend droid that speaks the same protocol, for demo mode and tests. It lives in a square walled room.
@MainActor public final class SimulatedDroid: DroidLink {
    public var onReceive: (([UInt8]) -> Void)?
    public private(set) var received: [Packet] = []
    public private(set) var position = Point.zero
    public private(set) var facing = 0.0
    public private(set) var isAsleep = true
    public private(set) var stance = Stance.bipod
    /// Half the width of the room, in metres.
    public var room = 1.5
    public var topSpeed = 1.0
    /// Test aid: swallows this many commands without answering.
    public var dropNext = 0

    private var decoder = PacketDecoder()
    private var speed = 0.0
    private var target = 0.0
    private var velocity = Point.zero
    private var streamInterval = 0.0
    private var clock = 0.0
    private var nextStream = 0.0
    private var driveExpires = 0.0
    private var events: [(at: Double, packet: Packet)] = []
    private var touching = false

    public init() {}

    public func write(_ bytes: [UInt8]) {
        for packet in decoder.feed(bytes) {
            if dropNext > 0 { dropNext -= 1; continue }
            received.append(packet)
            var answer = Packet(flags: 0x09, device: packet.device, command: packet.command, sequence: packet.sequence)
            handle(packet, &answer)
            events.append((clock + 0.03, answer))
        }
    }

    private func notify(_ device: UInt8, _ command: UInt8, _ data: [UInt8] = [], after delay: Double) {
        events.append((clock + delay, Packet(flags: 0, device: device, command: command, sequence: Packet.notificationSequence, data: data)))
    }

    private func handle(_ p: Packet, _ answer: inout Packet) {
        switch (p.device, p.command) {
        case (0x13, 0x0D): isAsleep = false
        case (0x13, 0x01): isAsleep = true; speed = 0
        case (0x13, 0x03): answer.data = UInt16(358).bigEndianBytes
        case (0x13, 0x04): answer.data = [3]
        case (0x11, 0x00): answer.data = [0, 7, 0, 0, 0, 1]
        case (0x16, 0x07):
            guard p.data.count == 4, stance == .tripod || p.data[0] == 0 else { answer.error = 6; return }
            speed = Double(p.data[0]) / 255
            target = Double(p.data.integer(at: 1, as: UInt16.self)!)
            driveExpires = clock + 2
        case (0x16, 0x06): facing = 0; target = 0
        case (0x18, 0x13): position = .zero
        case (0x18, 0x00): streamInterval = Double(p.data.integer(at: 0, as: UInt16.self) ?? 0) / 1000
        case (0x17, 0x05): notify(0x17, 0x11, after: 2.5)
        case (0x17, 0x0D):
            if p.data == [1] { stance = .tripod }
            if p.data == [2] { stance = .bipod }
            if p.data == [1] || p.data == [2] { notify(0x17, 0x26, after: 1) }
        case (0x17, 0x25): answer.data = [stance == .tripod ? 1 : 2]
        case (0x17, 0x14): answer.data = Float(0).bitPattern.bigEndianBytes
        default: break
        }
    }

    public func advance(to now: Double) {
        let dt = min(max(now - clock, 0), 0.2)
        clock = now
        if clock > driveExpires { speed = 0 }
        let delta = turn(from: facing, to: target)
        facing = normalizedHeading(facing + min(max(delta, -514 * dt), 514 * dt))
        velocity = Point(heading: facing, length: speed * topSpeed)
        let next = position + velocity * dt
        let clamped = Point(min(max(next.x, -room), room), min(max(next.y, -room), room))
        if clamped != next {
            velocity = .zero
            if !touching {
                touching = true
                notify(0x18, 0x12, [UInt8](repeating: 0, count: 18), after: 0)
            }
        } else { touching = false }
        position = clamped
        if streamInterval > 0, now >= nextStream {
            nextStream = now + streamInterval
            let yaw = facing > 180 ? facing - 360 : facing
            let values = [0, 0, yaw, 0, 0, 1, position.x, position.y, velocity.x, velocity.y]
            notify(0x18, 0x02, values.flatMap { Float($0).bitPattern.bigEndianBytes }, after: 0)
        }
        let due = events.filter { $0.at <= now }
        events.removeAll { $0.at <= now }
        for event in due {
            // Real notifications arrive in pieces of at most 20 bytes.
            let bytes = event.packet.encoded()
            for i in stride(from: 0, to: bytes.count, by: 20) { onReceive?(Array(bytes[i..<min(i + 20, bytes.count)])) }
        }
    }
}
