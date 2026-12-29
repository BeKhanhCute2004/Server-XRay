//! The desktop app: the same page and the same engine as `xray open`, in a window of their own.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::Engine as _;
use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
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

/// A server named on the command line, to connect to right away.
#[tauri::command]
fn wanted() -> Option<String> {
    std::env::args().nth(1).filter(|a| !a.starts_with('-'))
}

/// Asks where a finished file should go and writes it there. None when the person changed their mind.
#[tauri::command]
async fn save(app: AppHandle, name: String, data: String) -> Result<Option<String>, Trouble> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(trouble)?;
    let (tell, told) = tokio::sync::oneshot::channel();
    app.dialog().file().set_title("Lưu ra file").set_file_name(name).save_file(move |p| {
        let _ = tell.send(p);
    });
    let Some(path) = told.await.ok().flatten() else { return Ok(None) };
    let path = path.into_path().map_err(trouble)?;
    std::fs::write(&path, bytes).map_err(|e| trouble(format!("Không ghi được {}: {e}", path.display())))?;
    Ok(Some(path.display().to_string()))
}

#[tauri::command]
fn hold(held: Held, why: Option<String>) {
    held.lock().unwrap().why = why;
}

/// The answer to the question whether to close the window all the same.
#[tauri::command]
fn leave(window: WebviewWindow, held: Held, yes: bool) {
    held.lock().unwrap().asking = false;
    if yes {
        let _ = window.destroy();
    }
}

/// How large the page is drawn. Kept for the next time.
struct Zoom(Mutex<f64>);
impl Zoom {
    fn file() -> Option<PathBuf> {
        Some(data_dir()?.join("zoom"))
    }
    fn kept() -> f64 {
        let said = Self::file().and_then(|f| std::fs::read_to_string(f).ok());
        said.and_then(|s| s.trim().parse().ok()).filter(|z| (0.5..=3.).contains(z)).unwrap_or(1.)
    }
}
/// Makes the page larger or smaller, 0 puts it back.
#[tauri::command]
fn zoom(window: WebviewWindow, now: State<Zoom>, way: i32) {
    let mut z = now.0.lock().unwrap();
    *z = if way == 0 { 1. } else { (*z * 1.1f64.powi(way.signum())).clamp(0.5, 3.) };
    let _ = window.set_zoom(*z);
    let _ = Zoom::file().map(|f| std::fs::write(f, z.to_string()));
}

fn main() {
    let engine = Engine::new(Store::open(data_dir()));
    let kept = engine.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(engine)
        .manage(Mutex::<Hold>::default())
        .manage(Zoom(Mutex::new(Zoom::kept())))
        .invoke_handler(tauri::generate_handler![call, wanted, save, hold, leave, zoom])
        .setup(|app| {
            // Large enough for the scene and a terminal below it, and never larger than the screen.
            let (w, h) = app.primary_monitor()?.map_or((1440., 900.), |m| {
                let s = m.size().to_logical::<f64>(m.scale_factor());
                (1440f64.min(s.width * 0.94), 900f64.min(s.height * 0.88))
            });
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("server-xray")
                // The web view keeps nothing on the disk: everything worth keeping is in the store. The driver of the tests cannot reach such a view.
                .incognito(std::env::var_os("TAURI_WEBVIEW_AUTOMATION").is_none())
                .inner_size(w, h)
                .min_inner_size(380., 480.)
                .center()
                .on_document_title_changed(|w, t| {
                    let _ = w.set_title(&t);
                })
                .build()?;
            window.set_zoom(*app.state::<Zoom>().0.lock().unwrap())?;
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
        .expect("không mở được cửa sổ")
        .run(move |_, e| {
            if let RunEvent::Exit = e {
                // Says goodbye to every server, but does not wait for one that no longer answers.
                let _ = tauri::async_runtime::block_on(async { tokio::time::timeout(Duration::from_secs(3), kept.close()).await });
            }
        });
}
