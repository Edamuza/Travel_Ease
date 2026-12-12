fn main() {
    tauri_plugin::Builder::new(&["availability", "ask"])
        .ios_path("ios")
        .build();
}
