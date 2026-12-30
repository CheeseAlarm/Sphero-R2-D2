import DroidKit
import SwiftUI

struct ModesView: View {
    enum Mode: String, CaseIterable, Hashable {
        case route, straight, patrol, watch, talk, explore
        var title: String {
            switch self {
            case .route: "Draw and drive"
            case .straight: "Straight line"
            case .patrol: "Patrol"
            case .watch: "Watch with me"
            case .talk: "Talk"
            case .explore: "Explore a starship"
            }
        }
        var detail: String {
            switch self {
            case .route: "Draw a route and the droid follows it"
            case .straight: "Drive an exact distance, and back"
            case .patrol: "The droid wanders on its own"
            case .watch: "The droid reacts to a film"
            case .talk: "Give orders or have a chat, by voice or text"
            case .explore: "Look around and the dome turns with you"
            }
        }
        var symbol: String {
            switch self {
            case .route: "scribble.variable"
            case .straight: "arrow.up"
            case .patrol: "shield.lefthalf.filled"
            case .watch: "popcorn"
            case .talk: "bubble.left.and.bubble.right"
            case .explore: "airplane"
            }
        }
    }

    @State private var path = UserDefaults.standard.string(forKey: "mode").flatMap(Mode.init).map { [$0] } ?? []

    var body: some View {
        NavigationStack(path: $path) {
            List(Mode.allCases, id: \.self) { mode in
                NavigationLink(value: mode) {
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(mode.title)
                            Text(mode.detail).font(.caption).foregroundStyle(.secondary)
                        }
                    } icon: { Image(systemName: mode.symbol) }
                    .padding(.vertical, 6)
                }
            }
            .navigationTitle("Modes")
            .navigationDestination(for: Mode.self) { mode in
                Group {
                    switch mode {
                    case .route: RouteView()
                    case .straight: StraightView()
                    case .patrol: PatrolView()
                    case .watch: WatchView()
                    case .talk: TalkView()
                    case .explore: ExploreView()
                    }
                }
                .navigationTitle(mode.title)
                .navigationBarTitleDisplayMode(.inline)
            }
        }
    }
}

/// Says why the last activity ended.
struct NoticeText: View {
    @Environment(Droid.self) private var droid
    var body: some View {
        if droid.activity == nil, let notice = droid.notice { Label(notice, systemImage: "info.circle").foregroundStyle(.secondary) }
    }
}

struct RouteView: View {
    @Environment(AppModel.self) private var model
    @Environment(Droid.self) private var droid
    @AppStorage("mapWidth") private var mapWidth = 2.0
    @State private var points: [Point] = []
    @State private var drawing = false
    @State private var speed = 0.35
    @State private var loops = false
    @State private var naming = false
    @State private var name = ""

    private var running: RouteActivity? { droid.activity as? RouteActivity }

    var body: some View {
        VStack(spacing: 12) {
            map
            Text("The map is \(mapWidth, specifier: "%.1f") m wide. Start where the droid stands. Up is the way it was aimed.")
                .font(.caption).foregroundStyle(.secondary)
            LabeledContent("Map width") { Slider(value: $mapWidth, in: 1...8, step: 0.5).accessibilityLabel("Map width") }
            LabeledContent("Speed") { Slider(value: $speed, in: 0.15...1).accessibilityLabel("Speed") }
            Toggle("Repeat until stopped", isOn: $loops)
            NoticeText()
            HStack {
                Menu("Saved", systemImage: "folder") {
                    ForEach(model.routes.items) { route in Button("\(route.name), \(route.length, specifier: "%.1f") m") { load(route) } }
                    if !model.routes.items.isEmpty {
                        Menu("Delete") { ForEach(model.routes.items) { route in Button(route.name, role: .destructive) { model.routes.items.removeAll { $0.id == route.id } } } }
                    } else { Text("No saved routes") }
                }
                Button("Save") { name = "Route \(model.routes.items.count + 1)"; naming = true }.disabled(points.count < 2)
                Spacer()
                Button("Clear") { points = [] }.disabled(points.isEmpty)
                Button("Drive it", systemImage: "play.fill") {
                    droid.start(RouteActivity(route: Route(name: "Draw and drive", points: points), speed: speed, loops: loops, useSensors: model.useSensors))
                }
                .buttonStyle(.borderedProminent)
                .disabled(points.count < 2 || running != nil)
            }
        }
        .padding()
        .alert("Save route", isPresented: $naming) {
            TextField("Name", text: $name)
            Button("Save") { model.routes.put(Route(name: name.isEmpty ? "Route" : name, points: points)) }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func load(_ route: Route) {
        points = route.points
        let reach = points.map { max(abs($0.x) * 2, abs($0.y)) }.max() ?? 2
        mapWidth = min(max(mapWidth, (reach * 2).rounded(.up) / 2), 8)
    }

    private var map: some View {
        GeometryReader { space in
            let scale = space.size.width / mapWidth
            let toScreen = { (p: Point) in CGPoint(x: space.size.width / 2 + p.x * scale, y: space.size.height - p.y * scale) }
            let toFloor = { (p: CGPoint) in
                Point((min(max(p.x, 0), space.size.width) - space.size.width / 2) / scale, (space.size.height - min(max(p.y, 0), space.size.height)) / scale)
            }
            Canvas { context, size in
                var grid = Path()
                for x in stride(from: size.width / 2, through: size.width, by: scale / 2) {
                    for x in [x, size.width - x] { grid.move(to: CGPoint(x: x, y: 0)); grid.addLine(to: CGPoint(x: x, y: size.height)) }
                }
                for y in stride(from: size.height, through: 0, by: -scale / 2) { grid.move(to: CGPoint(x: 0, y: y)); grid.addLine(to: CGPoint(x: size.width, y: y)) }
                context.stroke(grid, with: .color(.white.opacity(0.08)))

                guard let first = points.first else {
                    context.draw(Text("Draw a route here").foregroundStyle(.secondary), at: CGPoint(x: size.width / 2, y: size.height / 2))
                    return
                }
                context.stroke(Path { $0.addLines(points.map(toScreen)) }, with: .color(.accentColor), style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
                if let last = points.last { context.fill(dot(toScreen(last), 7), with: .color(.accentColor)) }
                if let running {
                    context.stroke(Path { $0.addLines(running.trail.map { toScreen($0 + first) }) }, with: .color(.white), lineWidth: 2)
                    context.fill(dot(toScreen(running.position + first), 9), with: .color(.white))
                } else {
                    context.fill(dot(toScreen(first), 9), with: .color(.white))
                }
            }
            .gesture(DragGesture(minimumDistance: 0).onChanged { value in
                guard running == nil else { return }
                if !drawing { drawing = true; points = [] }
                points.append(toFloor(value.location))
            }.onEnded { _ in
                drawing = false
                points = simplify(points, tolerance: 0.03)
                if pathLength(points) < 0.1 { points = [] }
            })
        }
        .background(.black.opacity(0.35), in: .rect(cornerRadius: 12))
        .accessibilityLabel("Route map")
    }

    private func dot(_ center: CGPoint, _ r: Double) -> Path { Path(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: 2 * r, height: 2 * r)) }
}

struct StraightView: View {
    @Environment(AppModel.self) private var model
    @Environment(Droid.self) private var droid
    @State private var distance = 1.0
    @State private var heading = 0.0
    @State private var andBack = true
    @State private var speed = 0.35

    var body: some View {
        Form {
            Section {
                Stepper("Distance: \(distance, specifier: "%.1f") m", value: $distance, in: 0.2...10, step: 0.1)
                Picker("Direction", selection: $heading) {
                    Text("Forward").tag(0.0); Text("Right").tag(90.0); Text("Back").tag(180.0); Text("Left").tag(270.0)
                }
                Toggle("Come back to the start", isOn: $andBack)
                LabeledContent("Speed") { Slider(value: $speed, in: 0.15...1).frame(maxWidth: 200).accessibilityLabel("Speed") }
            }
            Section {
                Button("Start", systemImage: "play.fill") {
                    droid.start(RouteActivity(route: .straight(distance: distance, heading: heading, andBack: andBack), speed: speed, useSensors: model.useSensors))
                }
                .disabled(droid.activity != nil)
                NoticeText()
            }
        }
    }
}

struct PatrolView: View {
    @Environment(Droid.self) private var droid
    @State private var speed = 0.35
    @State private var minutes = 5
    @State private var chatty = true

    var body: some View {
        Form {
            Section {
                LabeledContent("Speed") { Slider(value: $speed, in: 0.15...1).frame(maxWidth: 200).accessibilityLabel("Speed") }
                Picker("Duration", selection: $minutes) {
                    ForEach([1, 5, 15, 30], id: \.self) { Text("\($0) min").tag($0) }
                    Text("Until stopped").tag(0)
                }
                Toggle("Sounds and performances", isOn: $chatty)
            } footer: { Text("The droid turns around when it bumps into something. It can't see stairs or edges, so block those first.") }
            Section {
                if let patrol = droid.activity as? PatrolActivity {
                    LabeledContent("Now", value: patrol.status)
                    LabeledContent("Bumps", value: "\(patrol.bumps)")
                    Button("End patrol", systemImage: "stop.fill", role: .destructive) { droid.stop() }
                } else {
                    Button("Start patrol", systemImage: "play.fill") {
                        droid.resetTrip()
                        droid.start(PatrolActivity(speed: speed, chatty: chatty, minutes: minutes == 0 ? nil : Double(minutes)))
                    }
                    NoticeText()
                }
            }
            Section("Trip") {
                LabeledContent("Distance", value: String(format: "%.1f m", droid.distance))
                LabeledContent("Top speed", value: String(format: "%.1f m/s", droid.topSpeed))
                LabeledContent("Hardest bump", value: String(format: "%.1f g", droid.peakAcceleration))
            }
        }
    }
}
