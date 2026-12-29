// The page is built by `npm run build` in ui/. Without it the tool still compiles and says so.
use std::{env, fs, path::Path};

fn main() {
    // One file that runs on a fresh Windows, which has no Visual C++ runtime. Tauri does the same for the app.
    static_vcruntime::metabuild();
    let page = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../ui/dist/index.html");
    println!("cargo:rerun-if-changed={}", page.display());
    let html = fs::read_to_string(&page).unwrap_or_else(|_| {
        "<!doctype html><meta charset=utf-8><p>Chưa có giao diện. Chạy <code>npm ci && npm run build</code> trong thư mục ui rồi build lại.".into()
    });
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("index.html"), html).unwrap();
}
