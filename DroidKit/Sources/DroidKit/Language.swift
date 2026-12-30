import Foundation

/// What a spoken sentence asks the droid to do.
public enum VoiceCommand: Equatable, Sendable {
    case stop, sleep, patrol, dance
    /// Degrees relative to where the droid faces now.
    case go(Double)
    case turn(Double)
    case look(Double)
    case stance(Stance)
    case waddle
    case volume(Double)
    case emote(UInt16)
    case sound

    public init?(_ sentence: String) {
        let words = sentence.lowercased().split { !$0.isLetter && $0 != "'" }.map { $0.replacingOccurrences(of: "'", with: "") }
        let set = Set(words)
        func has(_ options: String...) -> Bool { options.contains { set.contains($0) } }
        func phrase(_ text: String) -> Bool { (" " + words.joined(separator: " ") + " ").contains(" \(text) ") }

        // Safety first: any mention of stopping wins.
        if has("stop", "halt", "freeze", "whoa") || phrase("hold it") { self = .stop; return }
        if phrase("shut down") || phrase("go to sleep") || phrase("power down") || has("sleep") { self = .sleep; return }
        if has("patrol", "explore", "wander") { self = .patrol; return }
        if has("dance") { self = .dance; return }
        if has("louder") || phrase("volume up") || phrase("speak up") || phrase("turn up") { self = .volume(0.2); return }
        if has("quieter", "quiet", "hush") || phrase("volume down") || phrase("turn down") { self = .volume(-0.2); return }
        if phrase("two legs") || phrase("stand up") { self = .stance(.bipod); return }
        if phrase("three legs") || phrase("third leg") { self = .stance(.tripod); return }
        if has("waddle", "walk") { self = .waddle; return }

        let side: Double? = has("left") ? -90 : has("right") ? 90 : nil
        if has("look", "head", "dome") {
            if phrase("look around") { self = .emote(22); return }
            self = .look(side ?? (has("behind", "back") ? 180 : 0))
            return
        }
        if has("spin") || phrase("turn around") { self = .turn(has("spin") ? 360 : 180); return }
        if has("turn", "rotate"), let side { self = .turn(side); return }
        if has("go", "drive", "move", "roll", "come", "forward", "forwards", "backward", "backwards", "back", "reverse", "left", "right"), !has("home") {
            if let side { self = .go(side); return }
            if has("back", "backward", "backwards", "reverse", "here") { self = .go(180); return }
            if has("forward", "forwards", "ahead", "straight", "go", "drive", "move", "roll") { self = .go(0); return }
        }
        if has("scan") { self = .emote(22); return }
        if has("search", "find") { self = .emote(13); return }
        if has("laugh") { self = .emote(15); return }
        if has("alarm", "danger") { self = .emote(7); return }
        if has("bow") { self = .emote(33); return }
        if has("speak", "talk", "beep", "whistle", "sing") { self = .sound; return }
        return nil
    }

    /// A short confirmation to show on screen.
    public var summary: String {
        switch self {
        case .stop: return "Stopping"
        case .sleep: return "Going to sleep"
        case .patrol: return "Starting a patrol"
        case .dance: return "Dancing"
        case .go(let d): return d == 0 ? "Driving forward" : d == 180 ? "Driving back" : d < 0 ? "Driving left" : "Driving right"
        case .turn(let d): return "Turning \(Int(abs(d)))° \(d < 0 ? "left" : "right")"
        case .look(let d): return d == 0 ? "Looking ahead" : d == 180 ? "Looking back" : d < 0 ? "Looking left" : "Looking right"
        case .stance(let s): return "Standing on \(s.title.lowercased())"
        case .waddle: return "Waddling"
        case .volume(let d): return d > 0 ? "Volume up" : "Volume down"
        case .emote(let id): return Emote.named(id)?.title ?? "Performing"
        case .sound: return "Speaking"
        }
    }
}

public enum Mood: String, CaseIterable, Codable, Sendable {
    case happy, excited, amused, sad, scared, angry, curious, agree, disagree, greeting, neutral

    public var emotes: [UInt16] {
        switch self {
        case .happy: return [40]
        case .excited: return [12, 37]
        case .amused: return [15, 42]
        case .sad: return [47]
        case .scared: return [48, 32]
        case .angry: return [8, 31, 39]
        case .curious: return [35, 13]
        case .agree: return [21, 19]
        case .disagree: return [16, 44]
        case .greeting: return [54, 9]
        case .neutral: return []
        }
    }

    /// Chooses a mood from keywords. Used when no on-device language model is available.
    public init(reactingTo sentence: String) {
        let text = " " + sentence.lowercased().replacingOccurrences(of: "'", with: "").map { $0.isLetter ? String($0) : " " }.joined() + " "
        func any(_ list: String...) -> Bool { list.contains { text.contains(" \($0) ") } }
        if any("hello", "hi", "hey", "greetings", "good morning", "good evening", "bye", "goodbye", "goodnight") { self = .greeting }
        else if any("not happy", "sad", "sorry", "miss", "lonely", "cry", "died", "lost", "goodbye forever") { self = .sad }
        else if any("scared", "scary", "danger", "monster", "ghost", "run", "afraid", "careful") { self = .scared }
        else if any("hate", "stupid", "bad", "shut up", "ugly", "useless", "scrap", "junk") { self = .angry }
        else if any("joke", "funny", "haha", "lol", "silly", "laugh") { self = .amused }
        else if any("amazing", "awesome", "wow", "adventure", "win", "won", "lets go", "party") { self = .excited }
        else if any("love", "good", "great", "nice", "thanks", "thank you", "friend", "happy", "cute", "best") { self = .happy }
        else if any("dont you", "wrong", "never", "vegetables", "bath", "bedtime") { self = .disagree }
        else if any("are you", "do you", "can you", "will you", "right", "okay", "ok", "ready") { self = .agree }
        else if any("what", "why", "where", "who", "how", "when", "which") || sentence.contains("?") { self = .curious }
        else { self = .neutral }
    }

    /// A caption for the droid's beeps.
    public var caption: String {
        switch self {
        case .happy: return "Bweep-boop! (pleased)"
        case .excited: return "Bee-doo-WEEP! (excited)"
        case .amused: return "Wah-wah-wah! (laughing)"
        case .sad: return "Ooooh… (sad)"
        case .scared: return "WAAAH! (alarmed)"
        case .angry: return "BRRZT! (offended)"
        case .curious: return "Bwoo? (curious)"
        case .agree: return "Beep-beep! (yes)"
        case .disagree: return "Bzzt. (no)"
        case .greeting: return "Dweet-doo! (hello)"
        case .neutral: return "Boop bip bwee. (chatting)"
        }
    }
}

extension Droid {
    public func react(with mood: Mood) {
        if let id = mood.emotes.randomElement(), let emote = Emote.named(id) { perform(emote) } else { play(.random(in: "Chatty")) }
    }

    public func perform(_ command: VoiceCommand) {
        func run(_ steps: RoutineStep.Action...) {
            start(RoutineActivity(routine: Routine(name: command.summary, steps: steps.map(RoutineStep.init)), heading: heading))
        }
        switch command {
        case .stop: stop()
        case .sleep: sleep()
        case .patrol: start(PatrolActivity(speed: 0.35))
        case .dance: run(.sound(DroidSound.random(in: "Excited").id), .spin(degrees: 360, seconds: 1.2), .spin(degrees: -360, seconds: 1.2), .waddle(seconds: 2.5), .stance(.tripod))
        case .go(let relative): run(.drive(speed: 0.35, heading: relative, seconds: 1.5))
        case .turn(let degrees): run(.spin(degrees: degrees, seconds: abs(degrees) / 360 * 1.2))
        case .look(let degrees): turnDome(to: degrees)
        case .stance(let stance): stop(); setStance(stance)
        case .waddle: run(.waddle(seconds: 4))
        case .volume(let change): volume = min(max(volume + change, 0), 1)
        case .emote(let id): if let emote = Emote.named(id) { perform(emote) }
        case .sound: play(.random(in: "Chatty"))
        }
    }
}
