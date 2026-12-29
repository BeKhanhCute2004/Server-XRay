//! `xray open`: the page and its API, for this computer only.

use anyhow::Result;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use xray_engine::{explain, work::nonce, Engine, Fail};

const PAGE: &str = include_str!(concat!(env!("OUT_DIR"), "/index.html"));

struct App {
    engine: Arc<Engine>,
    /// Stands in the address that opens the page, and works once: other people on this computer may see that address.
    ticket: Mutex<Option<String>>,
    key: String,
    hosts: [String; 2],
}

fn head<'a>(h: &'a HeaderMap, k: &str) -> &'a str {
    h.get(k).and_then(|v| v.to_str().ok()).unwrap_or("")
}

/// Only this page may talk to the API. A website open in the same browser can neither send the
/// key header nor pass the Host check, so it cannot reach a server through this port.
async fn guard(State(a): State<Arc<App>>, req: Request, next: Next) -> Response {
    if !a.hosts.iter().any(|h| h == head(req.headers(), "host")) {
        return (StatusCode::FORBIDDEN, "sai địa chỉ").into_response();
    }
    let path = req.uri().path();
    if path.starts_with("/api/") && path != "/api/enter" && head(req.headers(), "x-xray-key") != a.key {
        return refuse(StatusCode::UNAUTHORIZED, Fail { code: "key", text: "Trang này đã hết hạn. Chạy lại xray open để có đường dẫn mới.".into() });
    }
    let mut r = next.run(req).await;
    let set = [
        (header::CACHE_CONTROL, "no-store"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::X_FRAME_OPTIONS, "DENY"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::CONTENT_SECURITY_POLICY, "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'self' data: blob:; worker-src blob:; base-uri 'none'; form-action 'none'"),
    ];
    for (k, v) in set {
        r.headers_mut().insert(k, HeaderValue::from_static(v));
    }
    r
}

fn refuse(code: StatusCode, f: Fail) -> Response {
    (code, Json(json!({ "error": f.text, "code": f.code }))).into_response()
}

/// Trades the one-time ticket for the key of this run.
async fn enter(State(a): State<Arc<App>>, h: HeaderMap) -> Response {
    let mut t = a.ticket.lock().unwrap();
    if t.is_some() && t.as_deref() == Some(head(&h, "x-xray-ticket")) {
        *t = None;
        return Json(json!({ "key": a.key })).into_response();
    }
    refuse(StatusCode::UNAUTHORIZED, Fail { code: "key", text: "Đường dẫn này đã được dùng rồi. Chạy lại xray open để có đường dẫn mới.".into() })
}

async fn call(State(a): State<Arc<App>>, Path(method): Path<String>, body: Bytes) -> Response {
    let args = if body.is_empty() { Ok(Value::Object(Default::default())) } else { serde_json::from_slice(&body) };
    let r = match args {
        Ok(v) => a.engine.call(&method, v).await,
        Err(e) => Err(xray_engine::fail("bad_request", e.to_string())),
    };
    match r {
        Ok(v) => Json(v).into_response(),
        Err(e) => refuse(StatusCode::BAD_GATEWAY, explain(&e)),
    }
}

fn show(url: &str) {
    let mut c = if cfg!(target_os = "windows") {
        let mut c = std::process::Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    } else {
        std::process::Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" })
    };
    if c.arg(url).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn().is_err() {
        eprintln!("Không tự mở được trình duyệt, bạn dán đường dẫn trên vào nha.");
    }
}

/// `to`: a server to connect to as soon as the page is open.
pub async fn open(engine: Arc<Engine>, to: Option<&str>, port: u16, browser: bool) -> Result<()> {
    let l = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    let port = l.local_addr()?.port();
    let ticket = nonce();
    // After # the browser keeps the ticket to itself: it is never sent in a request line.
    let mut url = format!("http://127.0.0.1:{port}/#t={ticket}");
    if let Some(to) = to {
        url += "&to=";
        for b in to.bytes() {
            if b.is_ascii_alphanumeric() || b"-_.~@:".contains(&b) {
                url.push(b as char)
            } else {
                url += &format!("%{b:02X}")
            }
        }
    }
    println!("{url}\nĐường dẫn dùng được một lần. Bấm Ctrl+C để đóng.");
    if browser {
        show(&url)
    }
    let app = Arc::new(App {
        engine: engine.clone(),
        ticket: Mutex::new(Some(ticket)),
        key: nonce(),
        hosts: [format!("127.0.0.1:{port}"), format!("localhost:{port}")],
    });
    let r = Router::new()
        // The same page also works as a plain file, so it is told that there is a program behind it.
        .route("/", get(|| async { Html(PAGE.replacen("<html ", "<html data-xray=\"web\" ", 1)) }))
        .route("/api/enter", post(enter))
        .route("/api/{method}", post(call))
        .layer(DefaultBodyLimit::max(24 * 1024 * 1024))
        .layer(middleware::from_fn_with_state(app.clone(), guard))
        .with_state(app);
    axum::serve(l, r)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    engine.close().await;
    Ok(())
}
