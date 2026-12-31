//! The desktop app: the same page and the same engine as `xray open`, in a window of their own.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::Engine as _;
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::window::Color;
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::{DialogExt, FilePath, MessageDialogButtons, MessageDialogKind};
use xray_engine::sshconf::home;
use xray_engine::store::{data_dir, Store};
use xray_engine::{explain, Engine};

/// What the page understands as an error: the code says what can be done about it.
#[derive(Serialize)]
struct Trouble {
    code: &'static str,
    text: String,
}
fn trouble(text: impl ToString) -> Trouble {
    Trouble { code: "error", text: text.to_string() }
}

/// What would be lost if the window closed now, in the words of the page, and whether the page is asking about it.
#[derive(Default)]
struct Hold {
    why: Option<String>,
    asking: bool,
}
type Held<'a> = State<'a, Mutex<Hold>>;

#[tauri::command]
async fn call(engine: State<'_, Arc<Engine>>, method: String, args: Value) -> Result<Value, Trouble> {
    engine.call(&method, args).await.map_err(|e| {
        let f = explain(&e);
        Trouble { code: f.code, text: f.text }
    })
}

/// Small choices such as the height of the terminal, kept in a file next to the store.
struct Choices(Mutex<BTreeMap<String, String>>);
impl Choices {
    fn file() -> Option<PathBuf> {
        Some(data_dir()?.join("choices.json"))
    }
    fn kept() -> Self {
        let said = Self::file().and_then(|f| std::fs::read(f).ok()).and_then(|b| serde_json::from_slice(&b).ok());
        Choices(Mutex::new(said.unwrap_or_default()))
    }
    fn keep(&self, key: String, value: String) {
        let mut all = self.0.lock().unwrap();
        all.insert(key, value);
        let _ = Self::file().map(|f| std::fs::write(f, serde_json::to_vec_pretty(&*all).unwrap_or_default()));
    }
    fn zoom(&self) -> f64 {
        self.0.lock().unwrap().get("zoom").and_then(|z| z.parse().ok()).filter(|z| (0.5..=3.).contains(z)).unwrap_or(1.)
    }
}

/// What the page starts with: a server named on the command line, to connect to right away, and the choices made before.
/// A page that was loaded again has nothing to lose yet, whatever it said before.
#[tauri::command]
fn wanted(choices: State<Choices>, held: Held) -> Value {
    *held.lock().unwrap() = Hold::default();
    let to = std::env::args().nth(1).filter(|a| !a.starts_with('-'));
    serde_json::json!({ "to": to, "choices": *choices.0.lock().unwrap() })
}

#[tauri::command]
fn keep(choices: State<Choices>, key: String, value: String) {
    choices.keep(key, value);
}

/// Makes the page larger or smaller, 0 puts it back.
///
/// Async, as every command that touches the window has to be: the others run while WebView2 waits for their answer, and it would wait for ever
/// if it also had to do something in the meantime.
#[tauri::command]
async fn zoom(window: WebviewWindow, choices: State<'_, Choices>, way: i32) -> Result<(), Trouble> {
    let to = if way == 0 { 1. } else { (choices.zoom() * 1.1f64.powi(way.signum())).clamp(0.5, 3.) };
    window.set_zoom(to).map_err(trouble)?;
    choices.keep("zoom".into(), to.to_string());
    Ok(())
}

/// The place somebody chose in a dialog of the system; None when they changed their mind.
async fn chosen(ask: impl FnOnce(Box<dyn FnOnce(Option<FilePath>) + Send>)) -> Result<Option<PathBuf>, Trouble> {
    let (tell, told) = tokio::sync::oneshot::channel();
    ask(Box::new(move |p| {
        let _ = tell.send(p);
    }));
    told.await.ok().flatten().map(|p| p.into_path().map_err(trouble)).transpose()
}

/// Asks for a private key. Only its place goes back to the page, never what is in it.
#[tauri::command]
async fn pick(app: AppHandle) -> Result<Option<PathBuf>, Trouble> {
    let mut d = app.dialog().file().set_title("Chọn file khóa riêng");
    if let Some(ssh) = home().map(|h| h.join(".ssh")).filter(|d| d.is_dir()) {
        d = d.set_directory(ssh);
    }
    chosen(|done| d.pick_file(done)).await
}

/// Asks where a finished file should go and writes it there. None when the person changed their mind.
#[tauri::command]
async fn save(app: AppHandle, name: String, data: String) -> Result<Option<String>, Trouble> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(trouble)?;
    let Some(path) = chosen(|done| app.dialog().file().set_title("Lưu ra file").set_file_name(name).save_file(done)).await? else { return Ok(None) };
    std::fs::write(&path, bytes).map_err(|e| trouble(format!("Không ghi được {}: {e}", path.display())))?;
    Ok(Some(path.display().to_string()))
}

#[tauri::command]
fn hold(held: Held, why: Option<String>) {
    held.lock().unwrap().why = why;
}

/// The answer to the question whether to close the window all the same.
#[tauri::command]
async fn leave(window: WebviewWindow, held: Held<'_>, yes: bool) -> Result<(), Trouble> {
    held.lock().unwrap().asking = false;
    if yes {
        window.destroy().map_err(trouble)?;
    }
    Ok(())
}

/// The colour of the page, which follows Windows. Needed before there is a page: starting the web view can take seconds, and a white window
/// is no way to greet somebody in a dark room.
fn paper() -> Color {
    #[cfg(windows)]
    let dark = winreg::HKCU
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
        .and_then(|k| k.get_value::<u32, _>("AppsUseLightTheme"))
        .is_ok_and(|light| light == 0);
    #[cfg(not(windows))]
    let dark = false;
    if dark {
        Color(20, 23, 31, 255)
    } else {
        Color(228, 232, 240, 255)
    }
}

/// Says why nothing opens. The program has no console to write to, so it would just seem to do nothing.
fn sorry(text: &str) -> ! {
    #[cfg(windows)]
    rfd::MessageDialog::new().set_level(rfd::MessageLevel::Error).set_title("server-xray").set_description(text).show();
    eprintln!("{text}");
    std::process::exit(1)
}

fn main() {
    if tauri::webview_version().is_err() {
        sorry("Máy này chưa có WebView2, phần của Windows dùng để vẽ cửa sổ.\n\nTải Evergreen Bootstrapper ở https://developer.microsoft.com/microsoft-edge/webview2 rồi mở lại server-xray. Bản cài đặt của server-xray tự làm việc này.");
    }
    let engine = Engine::new(Store::open(data_dir()));
    let kept = engine.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(engine)
        .manage(Mutex::<Hold>::default())
        .manage(Choices::kept())
        .invoke_handler(tauri::generate_handler![call, wanted, keep, pick, save, hold, leave, zoom])
        .setup(|app| {
            // Large enough for the scene and a terminal below it, and never larger than the screen.
            let (w, h) = app.primary_monitor()?.map_or((1440., 900.), |m| {
                let s = m.size().to_logical::<f64>(m.scale_factor());
                (1440f64.min(s.width * 0.94), 900f64.min(s.height * 0.88))
            });
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("server-xray")
                // The web view keeps nothing on the disk: what is worth keeping is in the store. The driver of the tests on Linux cannot reach such a view.
                .incognito(cfg!(windows) || std::env::var_os("TAURI_WEBVIEW_AUTOMATION").is_none())
                .general_autofill_enabled(false)
                // Ctrl+R searches the history of a shell; it must not load the page again. The page zooms by itself.
                .browser_accelerator_keys(false)
                // For pasting into a terminal with the right mouse button.
                .enable_clipboard_access()
                // Files dropped on the page are taken by the page itself.
                .disable_drag_drop_handler()
                .inner_size(w, h)
                .min_inner_size(380., 480.)
                .center()
                .background_color(paper())
                .on_document_title_changed(|w, t| {
                    let _ = w.set_title(&t);
                })
                .build()
                .unwrap_or_else(|e| sorry(&format!("Không mở được cửa sổ: {e}")));
            window.set_zoom(app.state::<Choices>().zoom())?;
            Ok(())
        })
        .on_window_event(|w, e| {
            let WindowEvent::CloseRequested { api, .. } = e else { return };
            let held: Held = w.state();
            let (why, again) = {
                let mut h = held.lock().unwrap();
                let Some(why) = h.why.clone() else { return };
                (why, std::mem::replace(&mut h.asking, true))
            };
            api.prevent_close();
            if let (false, Some(page)) = (again, w.get_webview_window(w.label())) {
                let _ = page.eval("xrayClosing()");
                return;
            }
            // Closed a second time while the page should be asking: it may be stuck, so the system asks.
            let w = w.clone();
            w.dialog()
                .message(why)
                .title("Đóng server-xray?")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom("Vẫn đóng".into(), "Quay lại".into()))
                .show(move |yes| {
                    w.state::<Mutex<Hold>>().lock().unwrap().asking = false;
                    if yes {
                        let _ = w.destroy();
                    }
                });
        })
        .build(tauri::generate_context!())
        .unwrap_or_else(|e| sorry(&format!("Không khởi động được: {e}")))
        .run(move |_, e| {
            if let RunEvent::Exit = e {
                // Says goodbye to every server, but does not wait for one that no longer answers.
                let _ = tauri::async_runtime::block_on(async { tokio::time::timeout(Duration::from_secs(3), kept.close()).await });
            }
        });
}
