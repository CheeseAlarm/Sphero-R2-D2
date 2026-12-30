import DroidKit
import SwiftUI

struct EmoteButton: View {
    @Environment(Droid.self) private var droid
    let emote: Emote
    var action: (() -> Void)?

    var body: some View {
        Button { if let action { action() } else { droid.perform(emote) } } label: {
            VStack(spacing: 6) {
                Image(systemName: emote.symbol).font(.title3).frame(height: 24)
                Text(emote.title).font(.caption).lineLimit(1).minimumScaleFactor(0.7)
            }
            .frame(maxWidth: .infinity, minHeight: 52)
        }
        .buttonStyle(.bordered)
    }
}

struct ReactionsView: View {
    private enum Page: String, CaseIterable { case perform = "Perform", sounds = "Sounds", lights = "Lights" }
    @State private var page = Page.perform

    var body: some View {
        VStack(spacing: 0) {
            Picker("Show", selection: $page) { ForEach(Page.allCases, id: \.self) { Text($0.rawValue) } }
                .pickerStyle(.segmented)
                .padding()
            switch page {
            case .perform: EmoteGrid()
            case .sounds: SoundBoard()
            case .lights: LightsView()
            }
        }
    }
}

struct EmoteGrid: View {
    var action: ((Emote) -> Void)?
    var body: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: 10)], alignment: .leading, spacing: 10) {
                ForEach(Emote.Group.allCases, id: \.self) { group in
                    Section {
                        ForEach(Emote.all.filter { $0.group == group }) { emote in
                            EmoteButton(emote: emote, action: action.map { action in { action(emote) } })
                        }
                    } header: { Text(group.rawValue).font(.headline).padding(.top, 8) }
                }
            }
            .padding()
        }
    }
}

struct SoundBoard: View {
    @Environment(Droid.self) private var droid
    @State private var voice = "R2-D2"
    @State private var search = ""
    var action: ((DroidSound) -> Void)?

    private var groups: [(name: String, sounds: [DroidSound])] {
        let matching = DroidSound.all.filter { $0.voice == voice && (search.isEmpty || $0.title.localizedCaseInsensitiveContains(search)) }
        return Dictionary(grouping: matching, by: \.group).sorted { $0.key < $1.key }.map { ($0.key, $0.value) }
    }

    var body: some View {
        List {
            Section {
                Picker("Voice", selection: $voice) { ForEach(DroidSound.voices, id: \.self) { Text($0) } }
                TextField("Search sounds", text: $search).autocorrectionDisabled()
                HStack {
                    Button("Surprise me", systemImage: "shuffle") { if let sound = groups.flatMap(\.sounds).randomElement() { choose(sound) } }
                    Spacer()
                    Button("Silence", systemImage: "speaker.slash") { droid.stopSound() }
                }
                .buttonStyle(.borderless)
            } footer: { Text("All sounds are stored in the droid and play from its speaker.") }
            ForEach(groups, id: \.name) { group in
                DisclosureGroup("\(group.name) (\(group.sounds.count))") {
                    ForEach(group.sounds) { sound in
                        Button { choose(sound) } label: { Label(sound.title, systemImage: "play.circle") }
                    }
                }
            }
        }
    }

    private func choose(_ sound: DroidSound) {
        droid.play(sound)
        action?(sound)
    }
}

struct LightsView: View {
    @Environment(Droid.self) private var droid
    @State private var lights = Lights(front: RGB(0, 60, 255), back: RGB(0, 0, 0), logic: 128, projector: 0)

    var body: some View {
        Form {
            Section { LightsEditor(lights: $lights) }
            Section {
                Button("Lights off") { lights = Lights(front: RGB(0, 0, 0), back: RGB(0, 0, 0), logic: 0, projector: 0) }
                Button("Let the droid control its lights") { droid.resumeAutomaticLights() }
            }
        }
        .onChange(of: lights) { droid.setLights(lights) }
    }
}

struct LightsEditor: View {
    @Binding var lights: Lights
    var body: some View {
        ColorPicker("Front light", selection: color(\.front), supportsOpacity: false)
        ColorPicker("Back light", selection: color(\.back), supportsOpacity: false)
        level("Dome displays", \.logic)
        level("Projector", \.projector)
    }

    private func color(_ key: WritableKeyPath<Lights, RGB?>) -> Binding<Color> {
        Binding {
            let c = lights[keyPath: key] ?? RGB(0, 0, 0)
            return Color(red: Double(c.red) / 255, green: Double(c.green) / 255, blue: Double(c.blue) / 255)
        } set: { color in
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0
            UIColor(color).getRed(&r, green: &g, blue: &b, alpha: nil)
            func byte(_ v: CGFloat) -> UInt8 { UInt8((min(max(v, 0), 1) * 255).rounded()) }
            lights[keyPath: key] = RGB(byte(r), byte(g), byte(b))
        }
    }

    private func level(_ title: String, _ key: WritableKeyPath<Lights, UInt8?>) -> some View {
        LabeledContent(title) {
            Slider(value: Binding { Double(lights[keyPath: key] ?? 0) } set: { lights[keyPath: key] = UInt8($0) }, in: 0...255)
                .frame(maxWidth: 200)
                .accessibilityLabel(title)
        }
    }
}
