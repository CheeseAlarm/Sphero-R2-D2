// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "DroidKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "DroidKit", targets: ["DroidKit"])],
    targets: [
        .target(name: "DroidKit"),
        .testTarget(name: "DroidKitTests", dependencies: ["DroidKit"]),
    ]
)
