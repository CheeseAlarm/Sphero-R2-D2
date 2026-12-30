import Foundation

public struct DroidSound: Identifiable, Hashable, Sendable {
    public let id: UInt16
    public let title: String
    public let group: String
    public let voice: String

    public static let voices = ["R2-D2", "R2-Q5", "BB-8", "BB-9E"]
    public static func named(_ id: UInt16) -> DroidSound? { all.first { $0.id == id } }
    public static func random(in group: String) -> DroidSound {
        all.filter { $0.voice == "R2-D2" && $0.group == group }.randomElement() ?? all[0]
    }
}

/// A performance stored in the droid: movement, light and sound together.
public struct Emote: Identifiable, Hashable, Sendable {
    public enum Group: String, CaseIterable, Sendable { case big = "Performances", film = "Reactions", idle = "Idle", charger = "On the charger" }
    public let id: UInt16
    public let title: String
    public let symbol: String
    public let group: Group

    private static func make(_ group: Group, _ list: [(UInt16, String, String)]) -> [Emote] {
        list.map { Emote(id: $0.0, title: $0.1, symbol: $0.2, group: group) }
    }

    public static let all: [Emote] = make(.big, [
        (7, "Alarm", "bell.and.waves.left.and.right"), (8, "Angry", "flame"), (9, "Attention", "exclamationmark.bubble"),
        (10, "Frustrated", "cloud.bolt"), (11, "Drive", "car"), (12, "Excited", "sparkles"), (13, "Search", "magnifyingglass"),
        (14, "Short circuit", "bolt.trianglebadge.exclamationmark"), (15, "Laugh", "face.smiling"), (16, "No", "hand.thumbsdown"),
        (17, "Retreat", "arrow.uturn.backward"), (18, "Fiery", "flame.fill"), (19, "Understood", "checkmark.bubble"),
        (21, "Yes", "hand.thumbsup"), (22, "Scan", "dot.radiowaves.left.and.right"), (24, "Surprised", "exclamationmark.2"),
    ]) + make(.film, [
        (31, "Angry", "flame"), (32, "Anxious", "waveform.path.ecg"), (33, "Bow", "figure.cooldown"), (34, "Concern", "questionmark.bubble"),
        (35, "Curious", "eye"), (36, "Double take", "arrow.left.and.right"), (37, "Excited", "sparkles"), (38, "Fiery", "flame.fill"),
        (39, "Frustrated", "cloud.bolt"), (40, "Happy", "sun.max"), (41, "Jittery", "waveform"), (42, "Laugh", "face.smiling"),
        (43, "Long shake", "arrow.left.arrow.right"), (44, "No", "hand.thumbsdown"), (45, "Ominous", "moon.stars"), (46, "Relieved", "wind"),
        (47, "Sad", "cloud.rain"), (48, "Scared", "eyes"), (49, "Shake", "iphone.radiowaves.left.and.right"), (50, "Surprised", "exclamationmark.2"),
        (51, "Taunting", "theatermasks"), (52, "Whisper", "speaker.wave.1"), (53, "Yelling", "speaker.wave.3"), (54, "Yoo-hoo", "hand.wave"),
    ]) + make(.idle, [
        (25, "Idle 1", "circle.dotted"), (26, "Idle 2", "circle.dotted"), (27, "Idle 3", "circle.dotted"), (55, "Motor", "gearshape"),
    ]) + make(.charger, (0...6).map { (UInt16($0), "Charger \($0 + 1)", "bolt.batteryblock") })

    public static func named(_ id: UInt16) -> Emote? { all.first { $0.id == id } }
}

public enum DroidKind: String, Sendable {
    case r2d2 = "R2-D2", r2q5 = "R2-Q5"
    /// Droids advertise as, for example, "D2-1A2B".
    public init?(bluetoothName: String) {
        if bluetoothName.hasPrefix("D2-") { self = .r2d2 } else if bluetoothName.hasPrefix("Q5-") { self = .r2q5 } else { return nil }
    }
}
