import DroidKit
import SwiftUI
#if canImport(FoundationModels)
import FoundationModels
#endif

struct TalkView: View {
    private struct Line: Identifiable { let id = UUID(); let text: String; let isDroid: Bool }

    @Environment(Droid.self) private var droid
    @State private var lines: [Line] = []
    @State private var text = ""
    @State private var ears = Ears()
    @State private var mind = Mind()
    @State private var thinking = false

    var body: some View {
        VStack(spacing: 0) {
            ScrollViewReader { scroll in
                ScrollView {
                    VStack(spacing: 10) {
                        if lines.isEmpty { hints }
                        ForEach(lines) { line in
                            Text(line.text)
                                .padding(.horizontal, 14).padding(.vertical, 9)
                                .background(line.isDroid ? Color.accentColor.opacity(0.3) : Color.white.opacity(0.12), in: .rect(cornerRadius: 16))
                                .frame(maxWidth: .infinity, alignment: line.isDroid ? .leading : .trailing)
                                .id(line.id)
                        }
                        if thinking { ProgressView().frame(maxWidth: .infinity, alignment: .leading) }
                    }
                    .padding()
                }
                .onChange(of: lines.count) { if let last = lines.last { withAnimation { scroll.scrollTo(last.id, anchor: .bottom) } } }
            }
            if let problem = ears.problem { Label(problem, systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(.orange).padding(.horizontal) }
            HStack {
                Button(ears.isListening ? "Stop listening" : "Listen", systemImage: ears.isListening ? "mic.fill" : "mic") { toggleListening() }
                    .labelStyle(.iconOnly)
                    .font(.title2)
                    .foregroundStyle(ears.isListening ? .red : .accentColor)
                    .frame(width: 44, height: 44)
                TextField(ears.isListening ? (ears.heard.isEmpty ? "Listening…" : ears.heard) : "Say something", text: $text)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit(send)
                Button("Send", systemImage: "arrow.up.circle.fill", action: send).labelStyle(.iconOnly).font(.title2)
                    .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .padding()
        }
        .onDisappear { ears.stop() }
    }

    private var hints: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Orders").font(.headline)
            Text("Go forward. Turn left. Look right. Spin. Stop. Dance. Patrol. Louder. Stand up. Go to sleep.")
            Text("Chat").font(.headline).padding(.top, 8)
            Text(mind.usesLanguageModel ? "Say anything else and the droid answers in its own way. Apple's on-device model picks the mood, so nothing leaves this device."
                 : "Say anything else and the droid reacts to the words it recognises.")
        }
        .foregroundStyle(.secondary)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func send() {
        let sentence = text.trimmingCharacters(in: .whitespaces)
        text = ""
        if !sentence.isEmpty { handle(sentence) }
    }

    private func toggleListening() {
        if ears.isListening { return ears.stop() }
        ears.listen { partial in
            // Don't wait for the end of the sentence to stop.
            if VoiceCommand(partial) == .stop { droid.stop() }
        } sentence: { handle($0) }
    }

    private func handle(_ sentence: String) {
        lines.append(Line(text: sentence, isDroid: false))
        // Longer sentences are conversation, even if they contain a word like "go".
        let command = VoiceCommand(sentence)
        if let command, command == .stop || sentence.split(separator: " ").count <= 6 {
            droid.perform(command)
            lines.append(Line(text: command.summary, isDroid: true))
            return
        }
        thinking = true
        Task {
            let mood = await mind.mood(for: sentence)
            thinking = false
            lines.append(Line(text: mood.caption, isDroid: true))
            droid.react(with: mood)
        }
    }
}

/// Decides how the droid feels about a sentence.
@MainActor final class Mind {
    var usesLanguageModel: Bool {
        #if canImport(FoundationModels)
        if #available(iOS 26, *) { return SystemLanguageModel.default.isAvailable }
        #endif
        return false
    }

    func mood(for sentence: String) async -> Mood {
        #if canImport(FoundationModels)
        if #available(iOS 26, *), usesLanguageModel, let mood = await Thinker.shared.mood(for: sentence) { return mood }
        #endif
        return Mood(reactingTo: sentence)
    }
}

#if canImport(FoundationModels)
@available(iOS 26, *) @Generable private struct Feeling {
    @Guide(description: "How the robot feels about what was said", .anyOf(["happy", "excited", "amused", "sad", "scared", "angry", "curious", "agree", "disagree", "greeting", "neutral"]))
    var mood: String
}

@available(iOS 26, *) @MainActor private final class Thinker {
    static let shared = Thinker()
    private var session = Thinker.newSession()

    private static func newSession() -> LanguageModelSession {
        LanguageModelSession(instructions: """
        You are a small, brave, slightly cheeky repair robot who understands people but can only answer with beeps. \
        For each thing said to you, choose the one feeling you would express. Use agree or disagree to answer yes-or-no questions.
        """)
    }

    func mood(for sentence: String) async -> Mood? {
        guard !session.isResponding else { return nil }
        do {
            return Mood(rawValue: try await session.respond(to: sentence, generating: Feeling.self).content.mood)
        } catch {
            session = Self.newSession() // for example, the conversation grew too long
            return nil
        }
    }
}
#endif
