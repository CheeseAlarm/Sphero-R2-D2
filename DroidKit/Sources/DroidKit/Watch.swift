import Foundation
import Observation

/// Reactions placed along the running time of a film.
public struct CueSheet: Codable, Identifiable, Hashable, Sendable {
    public struct Cue: Codable, Identifiable, Hashable, Sendable {
        public var id = UUID()
        public var time: Double
        public var emote: UInt16
        public init(time: Double, emote: UInt16) { self.time = time; self.emote = emote }
    }
    public var id = UUID()
    public var name: String
    public var cues: [Cue]
    public init(name: String, cues: [Cue] = []) { self.name = name; self.cues = cues }

    public mutating func add(_ emote: UInt16, at time: Double) {
        cues.append(Cue(time: time, emote: emote))
        cues.sort { $0.time < $1.time }
    }
}

/// Decides when the soundtrack got dramatic enough to deserve a reaction.
public struct LoudnessReactor: Sendable {
    public enum Reaction: Equatable, Sendable { case startled, excited, calm }
    private var baseline: Double?
    private var loudSince: Double?
    private var quietSince: Double?
    private var lastReaction: Double
    /// Decibels above the running average that count as sudden.
    public var sensitivity: Double

    public init(sensitivity: Double = 12, now: Double = 0) {
        self.sensitivity = sensitivity
        lastReaction = now - 5
    }

    /// - Parameter level: microphone level in decibels, at most 0.
    public mutating func feed(level: Double, now: Double, minimumGap: Double = 15) -> Reaction? {
        guard level.isFinite else { return nil }
        let base = baseline ?? level
        let rise = level - base
        // Slow average: about ten seconds at ten readings a second.
        baseline = base + (level - base) * 0.01
        loudSince = rise > sensitivity * 0.5 ? loudSince ?? now : nil
        quietSince = rise < -sensitivity * 0.6 ? quietSince ?? now : nil
        guard now - lastReaction >= minimumGap else { return nil }
        var reaction: Reaction?
        if rise > sensitivity { reaction = .startled }
        else if let loudSince, now - loudSince > 3 { reaction = .excited }
        else if let quietSince, now - quietSince > 6 { reaction = .calm }
        if reaction != nil { lastReaction = now; self.loudSince = nil; self.quietSince = nil }
        return reaction
    }
}

@Observable public final class WatchActivity: Activity {
    public let title = "Watch with me"
    public var status: String { isPlaying ? "Watching" : "Paused" }
    public var sheet: CueSheet
    public private(set) var time = 0.0
    public private(set) var isPlaying = false
    private var lastNow: Double?
    private var pending: [UInt16] = []

    public init(sheet: CueSheet) { self.sheet = sheet }

    public func play() { isPlaying = true; lastNow = nil }
    public func pause() { isPlaying = false }
    public func seek(to time: Double) { self.time = max(0, time) }

    /// Performs a reaction now, and optionally keeps it at this moment of the film.
    public func react(_ emote: UInt16, record: Bool) {
        pending.append(emote)
        if record { sheet.add(emote, at: time) }
    }

    public func react(to reaction: LoudnessReactor.Reaction) {
        let choices: [UInt16]
        switch reaction {
        case .startled: choices = [50, 48, 36, 24]
        case .excited: choices = [37, 41, 53, 12]
        case .calm: choices = [35, 46, 52, 45]
        }
        pending = [choices.randomElement()!]
    }

    public func step(_ c: ActivityContext) -> [ActivityOutput] {
        // Reactions made by hand play at once, and are not repeated when the clock passes the cue just recorded.
        var emote = pending.last
        pending = []
        if isPlaying {
            let before = time
            if let lastNow { time += c.now - lastNow }
            lastNow = c.now
            if emote == nil { emote = sheet.cues.last { $0.time > before && $0.time <= time }?.emote }
        }
        return emote.map { [.emote($0)] } ?? []
    }
}
