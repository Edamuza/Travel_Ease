#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default()
    .plugin(tauri_plugin_ai_assistant::init());
  #[cfg(mobile)]
  let builder = builder.plugin(tauri_plugin_geolocation::init());
  #[cfg(target_os = "ios")]
  let builder = builder.plugin(
    tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build(),
  );
  builder
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
