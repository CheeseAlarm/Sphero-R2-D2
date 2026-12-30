import Foundation

public func normalizedHeading(_ degrees: Double) -> Double {
    guard degrees.isFinite else { return 0 }
    let r = degrees.truncatingRemainder(dividingBy: 360)
    return r < 0 ? r + 360 : r
}

/// Shortest signed turn from one heading to another, -180 to 180.
public func turn(from a: Double, to b: Double) -> Double {
    let d = normalizedHeading(b - a)
    return d > 180 ? d - 360 : d
}

/// Metres on the floor. Y points along heading 0, X to its right.
public struct Point: Codable, Hashable, Sendable {
    public var x, y: Double
    public init(_ x: Double, _ y: Double) { self.x = x; self.y = y }
    public static let zero = Point(0, 0)
    public static func + (a: Point, b: Point) -> Point { Point(a.x + b.x, a.y + b.y) }
    public static func - (a: Point, b: Point) -> Point { Point(a.x - b.x, a.y - b.y) }
    public static func * (a: Point, k: Double) -> Point { Point(a.x * k, a.y * k) }
    public var length: Double { (x * x + y * y).squareRoot() }
    public var heading: Double { normalizedHeading(atan2(x, y) * 180 / .pi) }
    public init(heading: Double, length: Double) {
        self.init(sin(heading * .pi / 180) * length, cos(heading * .pi / 180) * length)
    }
}

/// Turns a stick position (-1...1 each way, y up) into a heading and speed.
public func stickToDrive(x: Double, y: Double, deadZone: Double = 0.12) -> (speed: Double, heading: Double) {
    let p = Point(x, y)
    let magnitude = min(p.length, 1)
    guard magnitude > deadZone else { return (0, p.heading) }
    let t = (magnitude - deadZone) / (1 - deadZone)
    return (t * t * 0.6 + t * 0.4, p.heading) // gentle near the centre, full at the rim
}

/// Drops points that add nothing to the shape of a hand-drawn line (Ramer-Douglas-Peucker).
public func simplify(_ points: [Point], tolerance: Double) -> [Point] {
    guard points.count > 2, let first = points.first, let last = points.last else { return points }
    let line = last - first
    var worst = 0.0, index = 0
    for i in 1..<points.count - 1 {
        let v = points[i] - first
        let t = line.length == 0 ? 0 : min(max((v.x * line.x + v.y * line.y) / (line.length * line.length), 0), 1)
        let d = (v - line * t).length
        if d > worst { worst = d; index = i }
    }
    guard worst > tolerance else { return [first, last] }
    return simplify(Array(points[...index]), tolerance: tolerance).dropLast() + simplify(Array(points[index...]), tolerance: tolerance)
}

public func pathLength(_ points: [Point]) -> Double {
    zip(points, points.dropFirst()).reduce(0) { $0 + ($1.1 - $1.0).length }
}
