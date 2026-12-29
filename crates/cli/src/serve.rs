//! `xray open`: the page and a small read-only API, for this computer only.

use crate::{ssh::Conn, work};
use anyhow::Result;
use axum::extract::{Query, Request, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use std::sync::{Arc, Mutex};
use xray_core::look::Ask;

const PAGE: &str = include_str!(concat!(env!("OUT_DIR"), "/index.html"));

struct App {
    conn: Conn,
    key: String,
    hosts: [String; 2],
    names: Mutex<work::Names>,
}

fn head(r: &Request, k: &str) -> String {
    r.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_string()
}

/// Only this page may talk to the API. A website open in the same browser can neither send the
/// key header nor pass the Host check, so it cannot read the server through this port.
async fn guard(State(a): State<Arc<App>>, req: Request, next: Next) -> Response {
    let (host, key) = (head(&req, "host"), head(&req, "x-xray-key"));
    if !a.hosts.contains(&host) {
        return (StatusCode::FORBIDDEN, "sai địa chỉ").into_response();
    }
    if req.uri().path().starts_with("/api/") && key != a.key {
        return fail(StatusCode::UNAUTHORIZED, "Phiên này đã hết hạn. Mở lại bằng đường dẫn mà lệnh xray open in ra.");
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

fn fail(code: StatusCode, text: impl std::fmt::Display) -> Response {
    (code, Json(json!({ "error": text.to_string() }))).into_response()
}

#[derive(Deserialize)]
struct How {
    #[serde(default)]
    patient: bool,
}

async fn scan(State(a): State<Arc<App>>, Query(how): Query<How>) -> Response {
    match work::scan_raw(&a.conn, if how.patient { work::PATIENT } else { work::WAIT }).await.and_then(|r| work::parse(&r)) {
        Ok(s) => {
            *a.names.lock().unwrap() = work::names(&s);
            Json(json!({ "schema": 3, "target": a.conn.name(), "snapshot": s })).into_response()
        }
        Err(e) => fail(StatusCode::BAD_GATEWAY, format!("{e:#}")),
    }
}

#[derive(Deserialize)]
struct Place {
    id: String,
    at: Option<String>,
    #[serde(default)]
    raw: bool,
}

async fn look(State(a): State<Arc<App>>, Query(p): Query<Place>) -> Response {
    let ask = Ask { at: p.at, raw: p.raw, ..Ask::new(&p.id) };
    if let Err(e) = xray_core::look::plan(&ask, "") {
        return fail(StatusCode::BAD_REQUEST, e);
    }
    let names = a.names.lock().unwrap().clone();
    match work::look(&a.conn, &ask, &names).await {
        Ok(d) => Json(d).into_response(),
        Err(e) => fail(StatusCode::BAD_GATEWAY, format!("{e:#}")),
    }
}

fn show(url: &str) {
    let r = if cfg!(target_os = "windows") {
        std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).spawn()
    } else if cfg!(target_os = "macos") {
        std::process::Command::new("open").arg(url).spawn()
    } else {
        std::process::Command::new("xdg-open").arg(url).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn()
    };
    if r.is_err() {
        eprintln!("Không tự mở được trình duyệt, bạn dán đường dẫn trên vào nha.");
    }
}

pub async fn open(conn: Conn, port: u16, browser: bool) -> Result<()> {
    let l = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    let port = l.local_addr()?.port();
    let key = work::nonce();
    // After # the browser keeps the key to itself: it is never sent in a request line.
    let url = format!("http://127.0.0.1:{port}/#k={key}");
    println!("Đang xem {}\n{url}\nBấm Ctrl+C để đóng.", conn.name());
    if browser {
        show(&url)
    }
    let app = Arc::new(App { conn, key, hosts: [format!("127.0.0.1:{port}"), format!("localhost:{port}")], names: Mutex::default() });
    let r = Router::new()
        .route("/", get(|| async { Html(PAGE) }))
        .route("/api/scan", get(scan))
        .route("/api/look", get(look))
        .layer(middleware::from_fn_with_state(app.clone(), guard))
        .with_state(app.clone());
    axum::serve(l, r)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    app.conn.close().await;
    Ok(())
}
