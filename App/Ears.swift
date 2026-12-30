import AVFoundation
import Observation
import Speech

/// The microphone: measures loudness, or turns speech into text.
@MainActor @Observable final class Ears {
    private(set) var isListening = false
    /// What has been heard of the current sentence.
    private(set) var heard = ""
    private(set) var problem: String?

    @ObservationIgnored private let engine = AVAudioEngine()
    @ObservationIgnored private var recognizer: SFSpeechRecognizer?
    @ObservationIgnored private var request: SFSpeechAudioBufferRecognitionRequest?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    @ObservationIgnored private var pause: Task<Void, Never>?
    @ObservationIgnored private var session = 0

    /// Reports the level in decibels about ten times a second.
    func measure(_ report: @escaping @MainActor (Double) -> Void) {
        begin { [self] in
            try startEngine { buffer in
                let level = Self.level(of: buffer)
                Task { @MainActor in report(level) }
            }
        }
    }

    /// Listens for one sentence at a time until stopped. `partial` is called as words arrive, `sentence` after a pause.
    func listen(partial: @escaping @MainActor (String) -> Void, sentence: @escaping @MainActor (String) -> Void) {
        begin { [self] in
            guard await Self.speechAllowed() else { throw Problem("Speech recognition is not allowed. Turn it on in Settings > Apps > Astro Remote.") }
            guard let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else { throw Problem("Speech recognition is not available in this language right now.") }
            self.recognizer = recognizer
            try startSentence(partial: partial, sentence: sentence)
        }
    }

    func stop() {
        session += 1
        pause?.cancel()
        endSentence()
        if engine.isRunning {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
        isListening = false
        heard = ""
    }

    private struct Problem: LocalizedError {
        let errorDescription: String?
        init(_ text: String) { errorDescription = text }
    }

    private func begin(_ start: @escaping @MainActor () async throws -> Void) {
        stop()
        problem = nil
        let current = session
        Task {
            guard await AVAudioApplication.requestRecordPermission() else {
                problem = "The microphone is not allowed. Turn it on in Settings > Apps > Astro Remote."
                return
            }
            guard current == session else { return }
            do {
                try await start()
                if current == session { isListening = true }
            } catch {
                stop()
                problem = error.localizedDescription
            }
        }
    }

    private func startSentence(partial: @escaping @MainActor (String) -> Void, sentence: @escaping @MainActor (String) -> Void) throws {
        guard let recognizer else { return }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        // Keep speech on the device wherever the language allows it.
        request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
        self.request = request
        if engine.isRunning { engine.stop(); engine.inputNode.removeTap(onBus: 0) }
        try startEngine { request.append($0) }
        heard = ""

        let current = session
        let next: @MainActor () -> Void = { [weak self] in
            guard let self, current == self.session else { return }
            let text = self.heard
            self.session += 1
            self.endSentence()
            if !text.isEmpty { sentence(text) }
            do { try self.startSentence(partial: partial, sentence: sentence) } catch { self.stop(); self.problem = error.localizedDescription }
        }
        task = Self.recognize(request, with: recognizer) { [weak self] text, failed in
            guard let self, current == self.session else { return }
            if let text, text != self.heard {
                self.heard = text
                partial(text)
                self.pause?.cancel()
                self.pause = Task {
                    try? await Task.sleep(for: .seconds(1.1))
                    if !Task.isCancelled { next() }
                }
            }
            if failed {
                // Silence also ends up here. Wait a moment so a real fault can't spin.
                self.pause?.cancel()
                self.pause = Task {
                    try? await Task.sleep(for: .seconds(0.5))
                    if !Task.isCancelled { next() }
                }
            }
        }
    }

    private func endSentence() {
        request?.endAudio()
        task?.cancel()
        request = nil
        task = nil
    }

    private func startEngine(_ receive: @escaping @Sendable (AVAudioPCMBuffer) -> Void) throws {
        let audio = AVAudioSession.sharedInstance()
        try audio.setCategory(.playAndRecord, mode: .measurement, options: [.mixWithOthers, .defaultToSpeaker])
        try audio.setActive(true)
        let format = engine.inputNode.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw Problem("No microphone was found.") }
        Self.tap(engine.inputNode, format, receive)
        engine.prepare()
        try engine.start()
    }

    // These callbacks arrive on audio and system threads, so they are set up outside the main actor.

    private nonisolated static func tap(_ node: AVAudioInputNode, _ format: AVAudioFormat, _ receive: @escaping @Sendable (AVAudioPCMBuffer) -> Void) {
        node.installTap(onBus: 0, bufferSize: AVAudioFrameCount(format.sampleRate / 10), format: format) { buffer, _ in receive(buffer) }
    }

    private nonisolated static func recognize(_ request: SFSpeechAudioBufferRecognitionRequest, with recognizer: SFSpeechRecognizer,
                                              _ report: @escaping @MainActor (String?, Bool) -> Void) -> SFSpeechRecognitionTask {
        recognizer.recognitionTask(with: request) { result, error in
            let text = result?.bestTranscription.formattedString
            let ended = error != nil || result?.isFinal == true
            Task { @MainActor in report(text, ended) }
        }
    }

    private nonisolated static func speechAllowed() async -> Bool {
        await withCheckedContinuation { done in SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0 == .authorized) } }
    }

    private nonisolated static func level(of buffer: AVAudioPCMBuffer) -> Double {
        guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return -80 }
        var sum: Float = 0
        for i in 0..<Int(buffer.frameLength) { sum += samples[i] * samples[i] }
        return max(-80, Double(10 * log10(sum / Float(buffer.frameLength) + 1e-9)))
    }
}
