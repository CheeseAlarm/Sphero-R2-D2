import DroidKit
import SwiftUI

struct WatchView: View {
    @Environment(AppModel.self) private var model
    @Environment(Droid.self) private var droid
    @State private var sheet = CueSheet(name: "New film")
    @State private var record = true
    @State private var listens = false
    @State private var gap = 20.0
    @State private var ears = Ears()
    @State private var reactor = LoudnessReactor()

    private var watch: WatchActivity? { droid.activity as? WatchActivity }
    private let reactions: [UInt16] = [40, 37, 42, 50, 48, 47, 31, 35, 34, 51, 44, 54]

    var body: some View {
        Form {
            Section("Film") {
                TextField("Film name", text: $sheet.name)
                Menu("Open saved film", systemImage: "folder") {
                    ForEach(model.cueSheets.items) { item in Button("\(item.name), \(item.cues.count) reactions") { sheet = item } }
                    if model.cueSheets.items.isEmpty { Text("No saved films") }
                }
                .disabled(watch != nil)
                Button("New film") { sheet = CueSheet(name: "New film") }.disabled(watch != nil)
            }

            Section {
                if let watch {
                    HStack {
                        Text(clock(watch.time)).font(.largeTitle.monospacedDigit())
                        Spacer()
                        Button(watch.isPlaying ? "Pause" : "Play", systemImage: watch.isPlaying ? "pause.fill" : "play.fill") { watch.isPlaying ? watch.pause() : watch.play() }
                            .buttonStyle(.borderedProminent)
                    }
                    HStack {
                        ForEach([-60, -5, 5, 60], id: \.self) { jump in
                            Button(jump > 0 ? "+\(jump) s" : "\(jump) s") { watch.seek(to: watch.time + Double(jump)) }.buttonStyle(.bordered).frame(maxWidth: .infinity)
                        }
                    }
                    Button("Finish and save", systemImage: "checkmark") { finish() }
                } else {
                    Button("Start with the film", systemImage: "play.fill") {
                        let activity = WatchActivity(sheet: sheet)
                        droid.start(activity)
                        activity.play()
                    }
                }
            } footer: { Text("Press start at the same moment as the film. Use the jump buttons if they drift apart.") }

            Section {
                Toggle("React to the soundtrack", isOn: $listens)
                if listens {
                    LabeledContent("At most every \(Int(gap)) s") { Slider(value: $gap, in: 8...90).frame(maxWidth: 160).accessibilityLabel("Seconds between reactions") }
                    if let problem = ears.problem { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
                }
            } footer: { Text("Uses the microphone to notice loud and quiet moments. Nothing is recorded or sent anywhere.") }

            Section {
                Toggle("Remember my reactions", isOn: $record)
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 3), spacing: 8) {
                    ForEach(reactions.compactMap(Emote.named)) { emote in EmoteButton(emote: emote) { watch?.react(emote.id, record: record) } }
                }
                .disabled(watch == nil)
            } header: { Text("React now") } footer: { Text("Remembered reactions play again at the same moment next time.") }

            Section("Reactions in this film") {
                let cues = watch?.sheet.cues ?? sheet.cues
                if cues.isEmpty { Text("None yet").foregroundStyle(.secondary) }
                ForEach(cues) { cue in LabeledContent(Emote.named(cue.emote)?.title ?? "Reaction", value: clock(cue.time)) }
                    .onDelete { offsets in
                        if let watch { watch.sheet.cues.remove(atOffsets: offsets) } else { sheet.cues.remove(atOffsets: offsets); model.cueSheets.put(sheet) }
                    }
            }
            if model.cueSheets.items.contains(where: { $0.id == sheet.id }), watch == nil {
                Button("Delete this film", role: .destructive) {
                    model.cueSheets.items.removeAll { $0.id == sheet.id }
                    sheet = CueSheet(name: "New film")
                }
            }
        }
        .onAppear {
            // Coming back to the screen while a film is running.
            if let watch { sheet = watch.sheet }
        }
        .onChange(of: watch?.sheet) { old, new in
            // Also catches the Stop button and a lost connection.
            if let new { keep(new) }
        }
        .onChange(of: listens) {
            if listens {
                reactor = LoudnessReactor(now: ProcessInfo.processInfo.systemUptime)
                ears.measure { level in
                    guard let watch, watch.isPlaying,
                          let reaction = reactor.feed(level: level, now: ProcessInfo.processInfo.systemUptime, minimumGap: gap) else { return }
                    watch.react(to: reaction)
                }
            } else { ears.stop() }
        }
        .onDisappear { listens = false; ears.stop() }
    }

    private func keep(_ new: CueSheet) {
        let name = sheet.name
        sheet = new
        sheet.name = name
        if !sheet.cues.isEmpty { model.cueSheets.put(sheet) }
    }

    private func finish() {
        if let watch { keep(watch.sheet) }
        droid.stop()
    }

    private func clock(_ time: Double) -> String {
        let s = Int(time)
        return String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60)
    }
}
