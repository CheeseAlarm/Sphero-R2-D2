import XCTest
@testable import DroidKit

final class ProtocolTests: XCTestCase {
    func testKnownPackets() {
        // Published captures from astagi's reverse-engineering article.
        XCTAssertEqual(Packet(device: 0x13, command: 0x0D, sequence: 0).encoded(), [0x8D, 0x0A, 0x13, 0x0D, 0x00, 0xD5, 0xD8])
        XCTAssertEqual(Packet(device: 0x13, command: 0x01, sequence: 0x20).encoded(), [0x8D, 0x0A, 0x13, 0x01, 0x20, 0xC1, 0xD8])
    }

    func testEscapingSurvivesRoundTripInPieces() {
        let sent = (0..<4).map { Packet(flags: 0x09, device: 0x17, command: 5, sequence: $0, error: 0, data: [0xAB, 0x8D, 0xD8, 0x23, 0x05, 0x50, 0]) }
        var decoder = PacketDecoder()
        var got: [Packet] = []
        let bytes: [UInt8] = [1, 2, 0xD8] + sent.flatMap { $0.encoded() }
        for i in stride(from: 0, to: bytes.count, by: 3) { got += decoder.feed(bytes[i..<min(i + 3, bytes.count)]) }
        XCTAssertEqual(got, sent)
        XCTAssertFalse(sent[0].encoded().dropFirst().dropLast().contains { $0 == 0x8D || $0 == 0xD8 })
    }

    func testDamagedPacketIsDroppedAndNextOneRead() {
        var bad = Packet(device: 1, command: 2, sequence: 3, data: [4]).encoded()
        bad[2] ^= 1
        let good = Packet(device: 1, command: 2, sequence: 4)
        var decoder = PacketDecoder()
        XCTAssertEqual(decoder.feed(bad + bad.dropLast() + good.encoded()), [good])
    }

    func testCommandBytes() {
        XCTAssertEqual(Command.drive(speed: 100, heading: 270).data, [100, 0x01, 0x0E, 0])
        XCTAssertEqual(Command.drive(speed: 100, heading: 359.7).data, [100, 0, 0, 0])
        XCTAssertEqual(Command.drive(speed: 100, heading: -90).data, [100, 0x01, 0x0E, 0])
        XCTAssertEqual(Command.dome(500).data, Command.dome(180).data)
        XCTAssertEqual(Command.dome(1).data, [0x3F, 0x80, 0, 0])
        XCTAssertEqual(Command.lights(Lights(front: RGB(1, 2, 3), projector: 9))?.data, [0, 0x87, 1, 2, 3, 9])
        XCTAssertEqual(Command.lights(Lights(front: RGB(1, 2, 3), back: RGB(5, 6, 7), logic: 4, projector: 8))?.data, [0, 0xFF, 1, 2, 3, 4, 5, 6, 7, 8])
        XCTAssertNil(Command.lights(Lights()))
        // The same mask freer2 uses for these ten values.
        XCTAssertEqual(Command.streamSensors(everyMilliseconds: 150).data, [0, 0x96, 0, 0, 0x07, 0xE0, 0x78])
    }

    func testQueueCoalescesAndPutsStopFirst() {
        var q = CommandQueue()
        q.add(.sound(1))
        q.add(.drive(speed: 10, heading: 0))
        q.add(.drive(speed: 20, heading: 0))
        q.add(.drive(speed: 0, heading: 0))
        XCTAssertEqual(q.waiting, [.drive(speed: 0, heading: 0), .sound(1)])
        q.add(.drive(speed: 30, heading: 0))
        XCTAssertEqual(q.waiting.map(\.data.first), [0, 0, 30]) // stop, sound, then the new drive
    }

    func testQueueSpacingAndRetry() {
        var q = CommandQueue()
        q.add(.drive(speed: 0, heading: 0))
        q.add(.sound(1))
        let first = q.next(now: 0)!
        XCTAssertNil(q.next(now: 0.3)) // unanswered
        XCTAssertEqual(q.next(now: 0.7)?.command, 0x07) // stop is repeated
        XCTAssertNil(q.acknowledge(Packet(flags: 9, device: first.device, command: first.command, sequence: first.sequence)))
        XCTAssertNotNil(q.acknowledge(Packet(flags: 9, device: 0x16, command: 0x07, sequence: 1)))
        XCTAssertNil(q.next(now: 0.75))
        XCTAssertEqual(q.next(now: 0.9)?.device, 0x1A)
    }

    func testLostStopIsNotRevivedOverNewDrive() {
        var q = CommandQueue()
        q.add(.drive(speed: 0, heading: 0))
        _ = q.next(now: 0)
        q.add(.drive(speed: 50, heading: 0))
        XCTAssertEqual(q.next(now: 1)?.data.first, 50)
        XCTAssertTrue(q.waiting.isEmpty)
    }

    func testCatalogIsConsistent() {
        XCTAssertEqual(Set(DroidSound.all.map(\.id)).count, DroidSound.all.count)
        XCTAssertEqual(Set(Emote.all.map(\.id)).count, Emote.all.count)
        for mood in Mood.allCases { for id in mood.emotes { XCTAssertNotNil(Emote.named(id)) } }
        XCTAssertEqual(DroidSound.named(1915)?.title, "Burnout")
        XCTAssertEqual(DroidKind(bluetoothName: "D2-55A2"), .r2d2)
        XCTAssertNil(DroidKind(bluetoothName: "BB-1234"))
    }

    func testGeometry() {
        XCTAssertEqual(turn(from: 350, to: 10), 20)
        XCTAssertEqual(turn(from: 10, to: 350), -20)
        XCTAssertEqual(stickToDrive(x: 1, y: 0).heading, 90)
        XCTAssertEqual(stickToDrive(x: 0.05, y: 0).speed, 0)
        XCTAssertEqual(stickToDrive(x: 0, y: 5).speed, 1)
        XCTAssertEqual(simplify([Point(0, 0), Point(0.001, 1), Point(0, 2), Point(2, 2)], tolerance: 0.05), [Point(0, 0), Point(0, 2), Point(2, 2)])
    }

    func testVoice() {
        let cases: [(String, VoiceCommand?)] = [
            ("Go forward", .go(0)), ("please stop going forward", .stop), ("R2, turn left", .turn(-90)), ("turn around", .turn(180)),
            ("look to the right", .look(90)), ("come back", .go(180)), ("Go left!", .go(-90)), ("go to sleep", .sleep), ("turn it up, volume up", .volume(0.2)),
            ("stand up", .stance(.bipod)), ("do a dance", .dance), ("spin", .turn(360)), ("what is the weather", nil), ("don't move, freeze", .stop), ("look around", .emote(22)),
        ]
        for (text, expected) in cases { XCTAssertEqual(VoiceCommand(text), expected, text) }
    }

    func testMood() {
        XCTAssertEqual(Mood(reactingTo: "Hello, little friend"), .greeting)
        XCTAssertEqual(Mood(reactingTo: "I'm so sad today"), .sad)
        XCTAssertEqual(Mood(reactingTo: "This is it"), .neutral) // "hi" inside "this" does not count
        XCTAssertEqual(Mood(reactingTo: "Where are we?"), .curious)
    }

    func testLoudness() {
        var r = LoudnessReactor(sensitivity: 12, now: 0)
        var hits: [(Double, LoudnessReactor.Reaction)] = []
        for i in 0..<600 {
            let t = Double(i) / 10
            let level = (30.0..<30.5).contains(t) ? -15.0 : -40.0
            if let x = r.feed(level: level, now: t) { hits.append((t, x)) }
        }
        XCTAssertEqual(hits.map(\.1), [.startled])
        XCTAssertEqual(hits[0].0, 30, accuracy: 0.05)
    }
}

/// Runs the whole controller against the simulated droid on a fake clock.
final class DroidTests: XCTestCase {
    @MainActor var droid: Droid!
    @MainActor var sim: SimulatedDroid!
    @MainActor var now = 0.0

    @MainActor func connect() {
        droid = Droid(); sim = SimulatedDroid(); now = 0
        droid.attach(sim, name: "D2-TEST", kind: .r2d2)
        run(3)
    }

    @MainActor func run(_ seconds: Double, until done: () -> Bool = { false }) {
        let end = now + seconds
        while now < end, !done() {
            now += 0.02
            sim.advance(to: now)
            droid.tick(now: now)
        }
    }

    @MainActor var drives: [Packet] { sim.received.filter { $0.device == 0x16 && $0.command == 7 } }

    @MainActor func testConnectReadsStatus() async {
        connect()
        XCTAssertFalse(sim.isAsleep)
        XCTAssertEqual(droid.firmware, "7.0.1")
        XCTAssertEqual(droid.volts, 3.58)
        XCTAssertEqual(droid.power, .onBattery)
        XCTAssertEqual(droid.stance, .bipod)
        XCTAssertTrue(droid.telemetry.isFresh(at: now))
        XCTAssertTrue(drives.isEmpty)
    }

    @MainActor func testDrivingWaitsForThreeLegsAndStopsOnRelease() async {
        connect()
        droid.speedLimit = 0.5
        droid.drive(speed: 1, heading: 90)
        run(0.8)
        XCTAssertTrue(drives.filter { $0.data[0] > 0 }.isEmpty)
        run(1.5)
        XCTAssertEqual(drives.last?.data, [128, 0, 90, 0])
        XCTAssertGreaterThan(sim.position.x, 0.2)
        XCTAssertGreaterThan(droid.distance, 0.2)
        droid.drive(speed: 0, heading: 0)
        run(0.3)
        XCTAssertEqual(drives.last?.data, [0, 0, 90, 0])
        let rest = sim.position, count = drives.count
        run(5)
        XCTAssertEqual(sim.position, rest)
        XCTAssertEqual(drives.count, count) // silent when idle
    }

    @MainActor func testStopSurvivesLostPackets() async {
        connect()
        droid.drive(speed: 1, heading: 0)
        run(1.6)
        XCTAssertGreaterThan(droid.telemetry.speed, 0)
        sim.dropNext = 2
        droid.stop()
        run(1.6)
        XCTAssertEqual(drives.last?.data[0], 0)
        XCTAssertEqual(droid.telemetry.speed, 0)
    }

    @MainActor func testAimMakesCurrentDirectionZero() async {
        connect()
        droid.beginAiming()
        run(1.5)
        droid.aim(120)
        run(1)
        XCTAssertEqual(sim.facing, 120, accuracy: 1)
        droid.endAiming()
        run(1)
        XCTAssertEqual(sim.facing, 0)
        XCTAssertEqual(droid.heading, 0)
        droid.drive(speed: 1, heading: 0)
        run(1)
        XCTAssertGreaterThan(sim.position.y, 0.2)
    }

    @MainActor func testRouteReachesEveryCorner() async {
        for sensors in [true, false] {
            connect()
            let square = Route(name: "Square", points: [Point(5, 5), Point(5, 6), Point(6, 6), Point(6, 5), Point(5, 5)])
            let activity = RouteActivity(route: square, speed: 0.4, useSensors: sensors)
            droid.start(activity)
            run(60) { droid.activity == nil }
            XCTAssertEqual(droid.notice, "Route complete")
            XCTAssertEqual(sim.position.length, 0, accuracy: sensors ? 0.12 : 0.35)
            for corner in [Point(0, 1), Point(1, 1), Point(1, 0)] {
                XCTAssertLessThan(activity.trail.map { ($0 - corner).length }.min()!, 0.12)
            }
        }
    }

    @MainActor func testRouteGivesUpAtAWall() async {
        connect()
        sim.room = 0.5
        droid.start(RouteActivity(route: .straight(distance: 2, heading: 0, andBack: false), speed: 0.4))
        run(30) { droid.activity == nil }
        XCTAssertEqual(droid.notice, "Stopped: something is in the way")
        run(1)
        XCTAssertEqual(drives.last?.data[0], 0)
    }

    @MainActor func testPatrolTurnsAwayFromWallsAndEnds() async {
        connect()
        let patrol = PatrolActivity(speed: 0.4, minutes: 2)
        droid.start(patrol)
        run(150) { droid.activity == nil }
        XCTAssertEqual(droid.notice, "Patrol complete")
        XCTAssertGreaterThan(patrol.bumps, 2)
        XCTAssertGreaterThan(droid.distance, 5)
    }

    @MainActor func testTouchingTheStickEndsAnActivity() async {
        connect()
        droid.start(PatrolActivity(speed: 0.4))
        run(3)
        droid.drive(speed: 0, heading: 0) // an idle stick does not
        XCTAssertNotNil(droid.activity)
        droid.drive(speed: 0.5, heading: 10)
        XCTAssertNil(droid.activity)
    }

    @MainActor func testRoutineRunsInOrder() async {
        connect()
        let steps: [RoutineStep.Action] = [.stance(.tripod), .sound(2813), .dome(45), .drive(speed: 0.3, heading: 0, seconds: 1), .spin(degrees: -90, seconds: 0.5), .emote(12),
                                           .waddle(seconds: 1), .lights(Lights(logic: 9)), .wait(seconds: 0.5)]
        droid.start(RoutineActivity(routine: Routine(name: "All", steps: steps.map(RoutineStep.init))))
        let from = sim.received.count
        run(30) { droid.activity == nil }
        XCTAssertEqual(droid.notice, "Routine complete")
        XCTAssertEqual(sim.facing, 270, accuracy: 2)
        run(1)
        let sent = sim.received[from...].map { [$0.device, $0.command] }
        let order: [[UInt8]] = [[0x17, 0x0D], [0x1A, 0x07], [0x17, 0x0F], [0x16, 0x07], [0x17, 0x05], [0x17, 0x0D], [0x1A, 0x0E]]
        var rest = sent[...]
        for item in order {
            guard let i = rest.firstIndex(of: item) else { return XCTFail("missing \(item)") }
            rest = rest[(i + 1)...]
        }
    }

    @MainActor func testVoiceDrive() async {
        connect()
        droid.perform(VoiceCommand("go right")!)
        run(10) { droid.activity == nil }
        XCTAssertGreaterThan(sim.position.x, 0.2)
        XCTAssertEqual(droid.heading, 90)
        droid.perform(VoiceCommand("turn left")!)
        run(10) { droid.activity == nil }
        XCTAssertEqual(droid.heading, 0)
    }

    @MainActor func testWatchPlaysCuesOnceAndRecords() async {
        connect()
        let watch = WatchActivity(sheet: CueSheet(name: "Film", cues: [.init(time: 2, emote: 40), .init(time: 6, emote: 47)]))
        droid.start(watch)
        watch.play()
        run(4)
        watch.react(50, record: true)
        run(4)
        let emotes = sim.received.filter { $0.device == 0x17 && $0.command == 5 }.map { $0.data[1] }
        XCTAssertEqual(emotes, [40, 50, 47])
        XCTAssertEqual(watch.sheet.cues.map(\.emote), [40, 50, 47])
        watch.pause()
        let t = watch.time
        run(1)
        XCTAssertEqual(watch.time, t)
    }

    @MainActor func testPerformanceEndIsNoticed() async {
        connect()
        droid.perform(Emote.named(12)!)
        XCTAssertTrue(droid.isPerforming)
        run(4)
        XCTAssertFalse(droid.isPerforming)
    }

    @MainActor func testDisconnectClearsEverything() async {
        connect()
        droid.start(PatrolActivity(speed: 0.4))
        run(3)
        droid.detach()
        XCTAssertNil(droid.activity)
        XCTAssertEqual(droid.speed, 0)
        let count = sim.received.count
        droid.drive(speed: 1, heading: 0)
        run(1)
        XCTAssertEqual(sim.received.count, count)
    }

    @MainActor func testLibraryPersistsAndRescuesDamage() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".json")
        let library = Library<Routine>(file: file, defaults: Routine.examples)
        library.put(Routine(name: "Mine", steps: [RoutineStep(.lights(Lights(front: RGB(1, 2, 3)))), RoutineStep(.spin(degrees: 90, seconds: 1))]))
        XCTAssertEqual(Library<Routine>(file: file).items, library.items)
        try Data("nonsense".utf8).write(to: file)
        XCTAssertEqual(Library<Routine>(file: file, defaults: Routine.examples).items.count, 2)
        XCTAssertTrue(try FileManager.default.contentsOfDirectory(atPath: file.deletingLastPathComponent().path).contains { $0.hasPrefix(file.lastPathComponent + ".unreadable") })
    }
}
