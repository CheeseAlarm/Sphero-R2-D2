import Foundation

/// One message of the droid's Bluetooth protocol.
///
/// On the wire: `8D | flags | [target] | [source] | device | command | sequence | [error] | data… | checksum | D8`.
/// The bytes AB, 8D and D8 are escaped wherever they occur between the two markers.
public struct Packet: Equatable, Sendable {
    public static let start: UInt8 = 0x8D
    public static let end: UInt8 = 0xD8
    static let escape: UInt8 = 0xAB
    static let escapeMask: UInt8 = 0x88 // AB<->23, 8D<->05, D8<->50

    public static let isResponse: UInt8 = 0x01
    static let hasTarget: UInt8 = 0x10
    static let hasSource: UInt8 = 0x20
    /// "Please answer" plus "this counts as activity", which resets the droid's sleep timer.
    public static let request: UInt8 = 0x0A
    /// The sequence number used by messages the droid sends unprompted.
    public static let notificationSequence: UInt8 = 0xFF

    public var flags: UInt8
    public var device: UInt8
    public var command: UInt8
    public var sequence: UInt8
    public var error: UInt8
    public var data: [UInt8]

    public init(flags: UInt8 = Packet.request, device: UInt8, command: UInt8, sequence: UInt8, error: UInt8 = 0, data: [UInt8] = []) {
        self.flags = flags
        self.device = device
        self.command = command
        self.sequence = sequence
        self.error = error
        self.data = data
    }

    public var isResponse: Bool { flags & Packet.isResponse != 0 }

    static func checksum(_ body: some Sequence<UInt8>) -> UInt8 {
        ~body.reduce(0, &+)
    }

    public func encoded() -> [UInt8] {
        var body: [UInt8] = [flags, device, command, sequence]
        if isResponse { body.append(error) }
        body += data
        body.append(Packet.checksum(body))
        var out: [UInt8] = [Packet.start]
        for byte in body {
            if byte == Packet.escape || byte == Packet.start || byte == Packet.end {
                out += [Packet.escape, byte ^ Packet.escapeMask]
            } else {
                out.append(byte)
            }
        }
        out.append(Packet.end)
        return out
    }

    /// Parses the unescaped bytes between the start and end markers.
    init?(body: [UInt8]) {
        guard let sum = body.last, Packet.checksum(body.dropLast()) == sum else { return nil }
        var rest = body.dropLast()
        guard let flags = rest.popFirst() else { return nil }
        if flags & Packet.hasTarget != 0, rest.popFirst() == nil { return nil }
        if flags & Packet.hasSource != 0, rest.popFirst() == nil { return nil }
        guard let device = rest.popFirst(), let command = rest.popFirst(), let sequence = rest.popFirst() else { return nil }
        var error: UInt8 = 0
        if flags & Packet.isResponse != 0 {
            guard let code = rest.popFirst() else { return nil }
            error = code
        }
        self.init(flags: flags, device: device, command: command, sequence: sequence, error: error, data: Array(rest))
    }
}

/// Rebuilds packets from Bluetooth notifications, which split and join them freely.
public struct PacketDecoder: Sendable {
    private var body: [UInt8]?
    private var escaping = false

    public init() {}

    public mutating func feed(_ bytes: some Sequence<UInt8>) -> [Packet] {
        var packets: [Packet] = []
        for byte in bytes {
            switch byte {
            case Packet.start:
                body = []
                escaping = false
            case Packet.end:
                if !escaping, let body, let packet = Packet(body: body) { packets.append(packet) }
                body = nil
                escaping = false
            case Packet.escape:
                escaping = true
            default:
                body?.append(escaping ? byte ^ Packet.escapeMask : byte)
                escaping = false
                if let body, body.count > 512 { self.body = nil }
            }
        }
        return packets
    }
}

extension FixedWidthInteger {
    var bigEndianBytes: [UInt8] { withUnsafeBytes(of: bigEndian) { Array($0) } }
}

extension Array where Element == UInt8 {
    func integer<T: FixedWidthInteger>(at offset: Int, as type: T.Type = T.self) -> T? {
        let size = MemoryLayout<T>.size
        guard offset >= 0, offset + size <= count else { return nil }
        return self[offset..<offset + size].reduce(T.zero) { ($0 << 8) | T(truncatingIfNeeded: $1) }
    }

    func float(at offset: Int) -> Double? {
        integer(at: offset, as: UInt32.self).map { Double(Float(bitPattern: $0)) }
    }
}
