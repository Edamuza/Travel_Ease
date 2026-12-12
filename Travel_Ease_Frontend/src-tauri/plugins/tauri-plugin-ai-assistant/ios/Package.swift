// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "tauri-plugin-ai-assistant",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "tauri-plugin-ai-assistant", type: .static, targets: ["tauri-plugin-ai-assistant"])
    ],
    dependencies: [.package(name: "Tauri", path: "../.tauri/tauri-api")],
    targets: [
        .target(name: "tauri-plugin-ai-assistant", dependencies: [.byName(name: "Tauri")], path: "Sources")
    ]
)
