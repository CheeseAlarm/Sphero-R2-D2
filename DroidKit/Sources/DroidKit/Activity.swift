import Foundation

public struct Telemetry: Equatable, Sendable {
    public var position = Point.zero
    /// Metres per second.
    public var velocity = Point.zero
    public var pitch = 0.0, roll = 0.0, yaw = 0.0
    /// In g.
    public var acceleration = 0.0
    public var receivedAt = -Double.infinity
    public init() {}
    public var speed: Double { velocity.length }
    public func isFresh(at now: Double) -> Bool { now - receivedAt < 1 }
}

public struct ActivityContext {
    public var now: Double
    public var telemetry: Telemetry
    /// Counts up by one with each bump.
    public var collisions: Int
    public var isPerforming: Bool
    /// False while the legs are still moving into the driving stance.
    public var canDrive: Bool
    /// The user's speed limit, 0 to 1.
    public var speedLimit: Double
    /// How fast the droid travels at full power, used when there is no sensor data.
    public var fullSpeed: Double

    public init(now: Double, telemetry: Telemetry = Telemetry(), collisions: Int = 0, isPerforming: Bool = false,
                canDrive: Bool = true, speedLimit: Double = 1, fullSpeed: Double = 1) {
        self.now = now; self.telemetry = telemetry; self.collisions = collisions; self.isPerforming = isPerforming
        self.canDrive = canDrive; self.speedLimit = speedLimit; self.fullSpeed = fullSpeed
    }
}

public enum ActivityOutput: Equatable {
    /// Speed is 0 to 1. The heading is in degrees from the aimed direction.
    case drive(speed: Double, heading: Double)
    case emote(UInt16), sound(UInt16), stopSound
    case dome(Double), stance(Stance), waddle(Bool), lights(Lights)
    case finish(String)
}

/// Something the droid does by itself until it finishes or the user stops it. Stepped about 20 times a second.
@MainActor public protocol Activity: AnyObject {
    var title: String { get }
    var status: String { get }
    func step(_ context: ActivityContext) -> [ActivityOutput]
}

// MARK: - Routes

public struct Route: Codable, Identifiable, Hashable, Sendable {
    public var id = UUID()
    public var name: String
    public var points: [Point]
    public init(name: String, points: [Point]) { self.name = name; self.points = points }
    public var length: Double { pathLength(points) }

    public static func straight(distance: Double, heading: Double, andBack: Bool) -> Route {
        let end = Point(heading: heading, length: distance)
        return Route(name: "Straight line", points: andBack ? [.zero, end, .zero] : [.zero, end])
    }
}

/// Drives through the points of a route, correcting itself with the droid's position sensor.
public final class RouteActivity: Activity {
    public let route: Route
    public var title: String { route.name }
    public private(set) var status = "Getting ready"
    /// Where the droid is on the route, for drawing.
    public private(set) var position = Point.zero
    public private(set) var trail: [Point] = []

    private let speed: Double
    private let useSensors: Bool
    private let loops: Bool
    private var target = 1
    private var origin: Point?
    private var heading: Double?
    private var pivotUntil = 0.0
    private var lastNow: Double?
    private var commandedSpeed = 0.0
    private var closest = Double.infinity
    private var closestAt = 0.0
    private static let arrival = 0.07
    private static let secondsPerTurn = 0.7

    public init(route: Route, speed: Double, loops: Bool = false, useSensors: Bool = true) {
        self.route = route; self.speed = speed; self.useSensors = useSensors
        // A loop drives back to its first point before starting over.
        self.loops = loops
    }

    public func step(_ c: ActivityContext) -> [ActivityOutput] {
        guard route.points.count > 1 else { return [.finish("The route is empty")] }
        let start = route.points[0]
        let speed = min(self.speed, c.speedLimit)
        defer { lastNow = c.now }
        guard c.canDrive else {
            closestAt = c.now
            return [.drive(speed: 0.001, heading: (route.points[1] - start).heading)] // asks for the driving stance
        }

        let measured = useSensors && c.telemetry.isFresh(at: c.now)
        if measured {
            if origin == nil { origin = c.telemetry.position - position }
            position = c.telemetry.position - origin!
        } else {
            origin = nil
            if let lastNow, let heading, c.now >= pivotUntil {
                position = position + Point(heading: heading, length: commandedSpeed * c.fullSpeed * (c.now - lastNow))
            }
        }
        if trail.last.map({ (position - $0).length > 0.03 }) ?? true { trail.append(position) }

        var offset = route.points[target] - start - position
        while offset.length < Self.arrival {
            target += 1
            if target == route.points.count {
                guard loops, route.length > 4 * Self.arrival else { return [.drive(speed: 0, heading: heading ?? 0), .finish("Route complete")] }
                target = 0
            }
            closest = .infinity
            offset = route.points[target] - start - position
        }
        let distance = offset.length
        if distance < closest - 0.02 { closest = distance; closestAt = c.now }
        if distance > closest + 1 { return [.drive(speed: 0, heading: heading ?? 0), .finish("Stopped: strayed from the route")] }
        if c.now - closestAt > 4 { return [.drive(speed: 0, heading: heading ?? 0), .finish("Stopped: something is in the way")] }

        let wanted = offset.heading
        if abs(turn(from: heading ?? 0, to: wanted)) > 40 {
            pivotUntil = c.now + 0.2 + Self.secondsPerTurn * abs(turn(from: heading ?? 0, to: wanted)) / 360
        }
        heading = wanted
        status = target == 0 ? "Returning to start" : "Point \(target) of \(route.points.count - 1)"
        guard c.now >= pivotUntil else {
            commandedSpeed = 0
            closestAt = c.now
            return [.drive(speed: 0, heading: wanted)]
        }
        commandedSpeed = speed * min(1, max(0.4, distance / 0.35))
        return [.drive(speed: commandedSpeed, heading: wanted)]
    }
}

// MARK: - Patrol

/// Wanders on its own, turns away from whatever it bumps into, and chatters now and then.
public final class PatrolActivity: Activity {
    public let title = "Patrol"
    public private(set) var status = "Getting ready"
    public private(set) var bumps = 0

    private enum Phase { case driving, turning(until: Double), performing(until: Double) }
    private let speed: Double
    private let chatty: Bool
    private let duration: Double?
    private var random: any RandomNumberGenerator
    private var phase = Phase.turning(until: 0)
    private var heading = 0.0
    private var seenCollisions: Int?
    private var startedAt: Double?
    private var drivingSince = 0.0
    private var movingAt = 0.0
    private var nextTurn = 0.0
    private var nextChat = 0.0

    public init(speed: Double, chatty: Bool = true, minutes: Double? = nil, random: any RandomNumberGenerator = SystemRandomNumberGenerator()) {
        self.speed = speed; self.chatty = chatty; self.duration = minutes.map { $0 * 60 }; self.random = random
    }

    private func pick(_ range: ClosedRange<Double>) -> Double {
        range.lowerBound + (range.upperBound - range.lowerBound) * Double(random.next() >> 11) / Double(1 << 53)
    }

    public func step(_ c: ActivityContext) -> [ActivityOutput] {
        guard c.canDrive else { return [.drive(speed: 0.001, heading: heading)] }
        if startedAt == nil {
            startedAt = c.now
            nextChat = c.now + pick(8...16)
        }
        if let duration, c.now - startedAt! >= duration { return [.drive(speed: 0, heading: heading), .finish("Patrol complete")] }

        let bumped = c.collisions > (seenCollisions ?? c.collisions)
        seenCollisions = c.collisions

        switch phase {
        case .turning(let until):
            guard c.now >= until else { return [.drive(speed: 0, heading: heading)] }
            phase = .driving
            drivingSince = c.now
            movingAt = c.now
            nextTurn = c.now + pick(3...8)
            return [.drive(speed: speed, heading: heading)]

        case .performing(let until):
            guard c.now >= until || (c.now > until - 9 && !c.isPerforming) else { return [] }
            phase = .turning(until: c.now + 0.3)
            return []

        case .driving:
            status = "Exploring"
            let sensing = c.telemetry.isFresh(at: c.now)
            if !sensing || c.telemetry.speed > 0.04 { movingAt = c.now }
            let stuck = c.now - movingAt > 1.5
            if (bumped && c.now - drivingSince > 0.3) || stuck {
                bumps += 1
                status = stuck ? "Stuck, turning around" : "Bumped into something"
                heading = normalizedHeading(heading + 180 + pick(-70...70))
                phase = .turning(until: c.now + 0.9)
                let reaction: [ActivityOutput] = chatty ? [.sound(DroidSound.random(in: "Negative").id)] : []
                return [.drive(speed: 0, heading: heading)] + reaction
            }
            if chatty, c.now >= nextChat {
                nextChat = c.now + pick(12...25)
                status = "Looking around"
                phase = .performing(until: c.now + 10)
                let choices: [UInt16] = [13, 22, 35, 25, 26, 27]
                return [.drive(speed: 0, heading: heading), .emote(choices[Int(pick(0...5.99))])]
            }
            if c.now >= nextTurn {
                nextTurn = c.now + pick(3...8)
                heading = normalizedHeading(heading + pick(-60...60))
            }
            return [.drive(speed: speed, heading: heading)]
        }
    }
}

// MARK: - Routines

public struct RoutineStep: Codable, Identifiable, Hashable, Sendable {
    public enum Action: Codable, Hashable, Sendable {
        case emote(UInt16)
        case sound(UInt16)
        case drive(speed: Double, heading: Double, seconds: Double)
        /// Full turns are allowed: 720 spins twice.
        case spin(degrees: Double, seconds: Double)
        case dome(Double)
        case stance(Stance)
        case waddle(seconds: Double)
        case lights(Lights)
        case wait(seconds: Double)
    }
    public var id = UUID()
    public var action: Action
    public init(_ action: Action) { self.action = action }

    public var title: String {
        func seconds(_ s: Double) -> String { String(format: "%.1f s", s) }
        switch action {
        case .emote(let id): return "Perform: \(Emote.named(id)?.title ?? "#\(id)")"
        case .sound(let id): return "Sound: \(DroidSound.named(id)?.title ?? "#\(id)")"
        case .drive(let speed, let heading, let s): return "Drive \(Int(heading))° at \(Int(speed * 100))% for \(seconds(s))"
        case .spin(let degrees, let s): return "Spin \(Int(degrees))° in \(seconds(s))"
        case .dome(let degrees): return "Turn dome to \(Int(degrees))°"
        case .stance(let stance): return "Stand on \(stance.title.lowercased())"
        case .waddle(let s): return "Waddle for \(seconds(s))"
        case .lights: return "Set lights"
        case .wait(let s): return "Wait \(seconds(s))"
        }
    }

    public var symbol: String {
        switch action {
        case .emote: return "sparkles"
        case .sound: return "speaker.wave.2"
        case .drive: return "arrow.up"
        case .spin: return "arrow.clockwise"
        case .dome: return "circle.tophalf.filled"
        case .stance: return "figure.stand"
        case .waddle: return "figure.walk"
        case .lights: return "lightbulb"
        case .wait: return "clock"
        }
    }
}

public struct Routine: Codable, Identifiable, Hashable, Sendable {
    public var id = UUID()
    public var name: String
    public var steps: [RoutineStep]
    public init(name: String, steps: [RoutineStep]) { self.name = name; self.steps = steps }

    public static let examples: [Routine] = [
        Routine(name: "Hello there", steps: [
            RoutineStep(.sound(2813)), RoutineStep(.dome(-60)), RoutineStep(.wait(seconds: 0.6)), RoutineStep(.dome(60)),
            RoutineStep(.wait(seconds: 0.8)), RoutineStep(.dome(0)), RoutineStep(.emote(54)),
        ]),
        Routine(name: "Victory lap", steps: [
            RoutineStep(.lights(Lights(front: RGB(0, 80, 255), logic: 255, projector: 255))), RoutineStep(.sound(2600)),
            RoutineStep(.spin(degrees: 720, seconds: 2.4)), RoutineStep(.drive(speed: 0.35, heading: 0, seconds: 1)),
            RoutineStep(.drive(speed: 0.35, heading: 180, seconds: 1)), RoutineStep(.waddle(seconds: 2)), RoutineStep(.stance(.tripod)),
        ]),
    ]
}

public final class RoutineActivity: Activity {
    public let routine: Routine
    public var title: String { routine.name }
    public private(set) var index = 0
    public var status: String { index < routine.steps.count ? routine.steps[index].title : "Done" }

    private let loops: Bool
    private let baseHeading: Double
    private var heading: Double
    private var startedAt: Double?
    private var stanceRequested = false

    /// - Parameter heading: the direction the droid faces now. Steps are relative to it.
    public init(routine: Routine, heading: Double = 0, loops: Bool = false) {
        self.routine = routine; self.baseHeading = heading; self.heading = heading; self.loops = loops
    }

    public func step(_ c: ActivityContext) -> [ActivityOutput] {
        guard !routine.steps.isEmpty else { return [.finish("The routine is empty")] }
        let isNew = startedAt == nil
        let start = startedAt ?? c.now
        startedAt = start
        let elapsed = c.now - start

        switch routine.steps[index].action {
        case .emote(let id):
            if isNew { return [.emote(id)] }
            // Performances report when they end. Twenty seconds covers a lost report.
            return elapsed > 0.5 && !c.isPerforming || elapsed > 20 ? advance() : []
        case .sound(let id):
            return [.sound(id)] + advance()
        case .drive(let speed, let relative, let seconds):
            heading = normalizedHeading(baseHeading + relative)
            guard c.canDrive else { startedAt = nil; return [.drive(speed: 0.001, heading: heading)] }
            return elapsed < seconds ? [.drive(speed: speed, heading: heading)] : [.drive(speed: 0, heading: heading)] + advance()
        case .spin(let degrees, let seconds):
            guard c.canDrive else { startedAt = nil; return [.drive(speed: 0.001, heading: heading)] }
            let duration = max(seconds, abs(degrees) / 360 * 0.7)
            let now = normalizedHeading(heading + degrees * min(elapsed / duration, 1))
            guard elapsed >= duration else { return [.drive(speed: 0, heading: now)] }
            heading = now
            return [.drive(speed: 0, heading: now)] + advance()
        case .dome(let degrees):
            return [.dome(degrees)] + advance()
        case .stance(let stance):
            if isNew { return [.stance(stance)] }
            return elapsed > 2.5 ? advance() : []
        case .waddle(let seconds):
            if isNew { return [.waddle(true)] }
            return elapsed >= seconds ? [.waddle(false)] + advance() : []
        case .lights(let lights):
            return [.lights(lights)] + advance()
        case .wait(let seconds):
            return elapsed >= seconds ? advance() : []
        }
    }

    private func advance() -> [ActivityOutput] {
        startedAt = nil
        index += 1
        if index == routine.steps.count {
            guard loops else { return [.finish("Routine complete")] }
            index = 0
        }
        return []
    }
}
