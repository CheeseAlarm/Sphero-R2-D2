import DroidKit
import SwiftUI

struct LabView: View {
    @Environment(AppModel.self) private var model
    @Environment(Droid.self) private var droid
    @State private var path: [UUID] = []

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section {
                    ForEach(model.routines.items) { routine in
                        NavigationLink(value: routine.id) {
                            HStack {
                                VStack(alignment: .leading) {
                                    Text(routine.name)
                                    Text("\(routine.steps.count) steps").font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button("Play \(routine.name)", systemImage: "play.fill") { droid.start(RoutineActivity(routine: routine, heading: droid.heading)) }
                                    .labelStyle(.iconOnly).buttonStyle(.bordered)
                            }
                        }
                    }
                    .onDelete { model.routines.items.remove(atOffsets: $0) }
                    .onMove { model.routines.items.move(fromOffsets: $0, toOffset: $1) }
                } footer: { Text("Combine moves, sounds, lights and performances into your own routines.") }
                NoticeText()
            }
            .navigationTitle("Lab")
            .toolbar {
                Button("New routine", systemImage: "plus") {
                    let routine = Routine(name: "Routine \(model.routines.items.count + 1)", steps: [])
                    model.routines.put(routine)
                    path = [routine.id]
                }
            }
            .navigationDestination(for: UUID.self) { id in
                if let index = model.routines.items.firstIndex(where: { $0.id == id }) {
                    RoutineEditor(routine: Binding {
                        model.routines.items.indices.contains(index) ? model.routines.items[index] : Routine(name: "", steps: [])
                    } set: { model.routines.put($0) })
                }
            }
        }
    }
}

struct RoutineEditor: View {
    @Environment(Droid.self) private var droid
    @Binding var routine: Routine
    @State private var editing: RoutineStep?
    @State private var loops = false

    private let templates: [(String, RoutineStep.Action)] = [
        ("Performance", .emote(12)), ("Sound", .sound(2813)), ("Drive", .drive(speed: 0.3, heading: 0, seconds: 1)),
        ("Spin", .spin(degrees: 360, seconds: 1.2)), ("Turn dome", .dome(60)), ("Change stance", .stance(.tripod)),
        ("Waddle", .waddle(seconds: 3)), ("Lights", .lights(Lights(front: RGB(255, 0, 0), back: RGB(0, 0, 0), logic: 255, projector: 0))), ("Wait", .wait(seconds: 1)),
    ]

    private var playing: RoutineActivity? { (droid.activity as? RoutineActivity).flatMap { $0.routine.id == routine.id ? $0 : nil } }

    var body: some View {
        List {
            Section { TextField("Name", text: $routine.name) }
            Section("Steps") {
                if routine.steps.isEmpty { Text("Add a step to begin").foregroundStyle(.secondary) }
                ForEach(Array(routine.steps.enumerated()), id: \.element.id) { index, step in
                    Button { editing = step } label: {
                        Label(step.title, systemImage: step.symbol)
                            .foregroundStyle(playing?.index == index ? Color.accentColor : .primary)
                    }
                }
                .onDelete { routine.steps.remove(atOffsets: $0) }
                .onMove { routine.steps.move(fromOffsets: $0, toOffset: $1) }
                Menu("Add step", systemImage: "plus.circle.fill") {
                    ForEach(templates, id: \.0) { title, action in
                        Button(title) {
                            let step = RoutineStep(action)
                            routine.steps.append(step)
                            editing = step
                        }
                    }
                }
            }
            Section {
                Toggle("Repeat until stopped", isOn: $loops)
                if playing == nil {
                    Button("Play", systemImage: "play.fill") { droid.start(RoutineActivity(routine: routine, heading: droid.heading, loops: loops)) }.disabled(routine.steps.isEmpty)
                } else {
                    Button("Stop", systemImage: "stop.fill", role: .destructive) { droid.stop() }
                }
            }
        }
        .navigationTitle(routine.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { EditButton() }
        .sheet(item: $editing) { step in
            StepEditor(step: step) { changed in
                if let index = routine.steps.firstIndex(where: { $0.id == changed.id }) { routine.steps[index] = changed }
            }
        }
    }
}

struct StepEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State var step: RoutineStep
    let save: (RoutineStep) -> Void

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(step.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { save(step); dismiss() } }
                }
        }
        .presentationDetents([.medium, .large])
    }

    @ViewBuilder private var content: some View {
        switch step.action {
        case .emote: EmoteGrid { step.action = .emote($0.id) }
        case .sound: SoundBoard { step.action = .sound($0.id) }
        case .drive(let speed, let heading, let seconds):
            Form {
                slider("Speed", speed * 100, 10...100, "%") { step.action = .drive(speed: $0 / 100, heading: heading, seconds: seconds) }
                slider("Direction", heading, 0...345, "°", step: 15) { step.action = .drive(speed: speed, heading: $0, seconds: seconds) }
                slider("Time", seconds, 0.2...10, "s", step: 0.1) { step.action = .drive(speed: speed, heading: heading, seconds: $0) }
                Text("Directions are measured from the way the droid faces when the routine starts. 90° is to its right.").font(.caption).foregroundStyle(.secondary)
            }
        case .spin(let degrees, let seconds):
            Form {
                slider("Turn", degrees, -1080...1080, "°", step: 15) { step.action = .spin(degrees: $0, seconds: seconds) }
                slider("Time", seconds, 0.3...10, "s", step: 0.1) { step.action = .spin(degrees: degrees, seconds: $0) }
            }
        case .dome(let degrees): Form { slider("Angle", degrees, Command.domeRange, "°", step: 5) { step.action = .dome($0) } }
        case .stance(let stance):
            Form { Picker("Stance", selection: Binding { stance } set: { step.action = .stance($0) }) { ForEach(Stance.allCases, id: \.self) { Text($0.title) } }.pickerStyle(.inline) }
        case .waddle(let seconds): Form { slider("Time", seconds, 0.5...15, "s", step: 0.5) { step.action = .waddle(seconds: $0) } }
        case .wait(let seconds): Form { slider("Time", seconds, 0.1...15, "s", step: 0.1) { step.action = .wait(seconds: $0) } }
        case .lights(let lights): Form { LightsEditor(lights: Binding { lights } set: { step.action = .lights($0) }) }
        }
    }

    private func slider(_ title: String, _ value: Double, _ range: ClosedRange<Double>, _ unit: String, step: Double = 1, _ change: @escaping (Double) -> Void) -> some View {
        VStack(alignment: .leading) {
            LabeledContent(title, value: String(format: step < 1 ? "%.1f %@" : "%.0f %@", value, unit))
            Slider(value: Binding { value } set: { change($0) }, in: range, step: step).accessibilityLabel(title)
        }
    }
}
