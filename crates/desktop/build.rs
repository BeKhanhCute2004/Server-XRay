fn main() {
    // Named here so that the page may call these and nothing else.
    let ours = tauri_build::AppManifest::new().commands(&["call", "wanted", "keep", "pick", "save", "hold", "leave", "zoom"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(ours)).expect("tauri-build");
}
