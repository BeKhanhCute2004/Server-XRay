//! What is kept on this computer: saved servers, past scans, and a journal of actions.
//! Never a password, a passphrase, a file's contents or an unmasked value.

use crate::sshconf::{home, Spec};
use crate::{fail, now};
use anyhow::{Context, Result};
use flate2::{read::GzDecoder, write::GzEncoder, Compression};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use xray_core::{Severity, Snapshot};

/// The newest scans of a server that are all kept, however close together.
const RECENT: usize = 60;

pub struct Store {
    db: Mutex<Connection>,
    /// None: nothing can be written here, so it is all forgotten at the end.
    pub path: Option<PathBuf>,
    pub trouble: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Profile {
    pub id: i64,
    pub name: String,
    #[serde(flatten)]
    pub spec: Spec,
    pub sudo: bool,
    /// Actions on this one ask for its name to be typed.
    pub production: bool,
    /// Which part of the list it stands in; empty for none.
    pub group: String,
    pub note: String,
    pub used: u64,
}

/// One line of the timeline.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Entry {
    pub id: i64,
    pub taken: u64,
    pub user: String,
    pub root: bool,
    pub hostname: String,
    pub label: String,
    pub pinned: bool,
    pub crit: u32,
    pub warn: u32,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Action {
    pub id: i64,
    pub at: u64,
    pub target: String,
    pub user: String,
    pub what: String,
    pub command: String,
    pub ok: bool,
    pub result: String,
}

pub fn data_dir() -> Option<PathBuf> {
    let var = |k: &str| std::env::var_os(k).map(PathBuf::from).filter(|p| p.is_absolute());
    if let Some(p) = var("XRAY_DATA") {
        return Some(p);
    }
    let base = if cfg!(windows) { var("APPDATA") } else { var("XDG_DATA_HOME").or_else(|| home().map(|h| h.join(".local/share"))) };
    base.map(|b| b.join("server-xray"))
}

const TABLES: &str = "
CREATE TABLE profile(id INTEGER PRIMARY KEY, name TEXT NOT NULL, spec TEXT NOT NULL, sudo INTEGER NOT NULL, production INTEGER NOT NULL, note TEXT NOT NULL, used INTEGER NOT NULL);
CREATE TABLE scan(id INTEGER PRIMARY KEY, target TEXT NOT NULL, taken INTEGER NOT NULL, user TEXT NOT NULL, root INTEGER NOT NULL, hostname TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0, crit INTEGER NOT NULL, warn INTEGER NOT NULL, data BLOB NOT NULL);
CREATE INDEX scan_target ON scan(target, taken);
CREATE TABLE action(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, target TEXT NOT NULL, user TEXT NOT NULL, what TEXT NOT NULL, command TEXT NOT NULL, ok INTEGER NOT NULL, result TEXT NOT NULL);
PRAGMA user_version = 1;";
/// What newer versions added, one step per version, so that data of any age ends up the same.
const STEPS: [&str; 1] = ["ALTER TABLE profile ADD COLUMN team TEXT NOT NULL DEFAULT ''; PRAGMA user_version = 2;"];

fn prepare(db: &Connection) -> Result<()> {
    db.busy_timeout(std::time::Duration::from_secs(4))?;
    // What is deleted is overwritten, not just unlinked.
    db.pragma_update(None, "secure_delete", true)?;
    let at = |db: &Connection| db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0));
    if at(db)? == 0 {
        db.execute_batch(&format!("BEGIN; {TABLES} COMMIT;"))?;
    }
    let was = at(db)?;
    if was > STEPS.len() as i64 + 1 {
        return Err(fail("store", format!("Dữ liệu trên máy bạn do bản mới hơn tạo ra (bản {was}).")));
    }
    for step in &STEPS[was as usize - 1..] {
        db.execute_batch(&format!("BEGIN; {step} COMMIT;"))?;
    }
    Ok(())
}

fn open_file(dir: &Path) -> Result<(Connection, PathBuf)> {
    std::fs::create_dir_all(dir)?;
    let file = dir.join("xray.db");
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
        std::fs::OpenOptions::new().create(true).append(true).mode(0o600).open(&file)?;
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600))?;
    }
    let db = Connection::open(&file)?;
    prepare(&db)?;
    Ok((db, file))
}

fn pack(s: &Snapshot) -> Result<Vec<u8>> {
    let mut z = GzEncoder::new(Vec::new(), Compression::new(6));
    z.write_all(&serde_json::to_vec(s)?)?;
    Ok(z.finish()?)
}
fn unpack(b: &[u8]) -> Result<Snapshot> {
    let mut v = Vec::new();
    // A damaged row must not be able to fill the memory.
    GzDecoder::new(b).take(256 * 1024 * 1024).read_to_end(&mut v)?;
    serde_json::from_slice(&v).context("bản quét đã lưu không đọc được")
}

fn hide(s: &str) -> String {
    s.lines().map(|l| xray_core::redact::line(l, &mut 0)).collect::<Vec<_>>().join("\n")
}

fn entry(r: &Row) -> rusqlite::Result<Entry> {
    Ok(Entry {
        id: r.get(0)?,
        taken: r.get(1)?,
        user: r.get(2)?,
        root: r.get(3)?,
        hostname: r.get(4)?,
        label: r.get(5)?,
        pinned: r.get(6)?,
        crit: r.get(7)?,
        warn: r.get(8)?,
    })
}
const ENTRY: &str = "id, taken, user, root, hostname, label, pinned, crit, warn";

impl Store {
    /// Falls back to memory when the folder cannot be written, a live USB stick for example.
    pub fn open(dir: Option<PathBuf>) -> Store {
        let r = dir.context("không biết lưu ở đâu").and_then(|d| open_file(&d));
        let (db, path, trouble) = match r {
            Ok((db, p)) => (db, Some(p), None),
            Err(e) => {
                let db = Connection::open_in_memory().expect("bộ nhớ tạm");
                prepare(&db).expect("bộ nhớ tạm");
                (db, None, Some(format!("{e:#}")))
            }
        };
        Store { db: Mutex::new(db), path, trouble }
    }

    pub fn profiles(&self) -> Result<Vec<Profile>> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare("SELECT id, name, spec, sudo, production, note, used, team FROM profile ORDER BY used DESC, name")?;
        let rows = q.query_map([], |r| {
            Ok(Profile {
                id: r.get(0)?,
                name: r.get(1)?,
                spec: serde_json::from_str(&r.get::<_, String>(2)?).unwrap_or_default(),
                sudo: r.get(3)?,
                production: r.get(4)?,
                note: r.get(5)?,
                used: r.get(6)?,
                group: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
    pub fn profile(&self, id: i64) -> Result<Profile> {
        self.profiles()?.into_iter().find(|p| p.id == id).ok_or_else(|| fail("missing", "Server này không còn trong danh sách."))
    }
    pub fn save_profile(&self, p: &Profile) -> Result<i64> {
        let db = self.db.lock().unwrap();
        let id = if p.id > 0 { Some(p.id) } else { None };
        db.execute(
            "INSERT INTO profile(id, name, spec, sudo, production, note, used, team) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET name = ?2, spec = ?3, sudo = ?4, production = ?5, note = ?6, team = ?8",
            params![id, p.name, serde_json::to_string(&p.spec)?, p.sudo, p.production, hide(&p.note), p.used, p.group.trim()],
        )?;
        Ok(id.unwrap_or_else(|| db.last_insert_rowid()))
    }
    pub fn delete_profile(&self, id: i64) -> Result<()> {
        self.db.lock().unwrap().execute("DELETE FROM profile WHERE id = ?1", [id])?;
        Ok(())
    }
    pub fn touch_profile(&self, id: i64) -> Result<()> {
        self.db.lock().unwrap().execute("UPDATE profile SET used = ?2 WHERE id = ?1", params![id, now()])?;
        Ok(())
    }

    pub fn add_scan(&self, target: &str, user: &str, root: bool, s: &Snapshot) -> Result<i64> {
        let count = |v| s.health.findings.iter().filter(|f| f.severity == v).count() as u32;
        let data = pack(s)?;
        let db = self.db.lock().unwrap();
        db.execute(
            "INSERT INTO scan(target, taken, user, root, hostname, crit, warn, data) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![target, s.taken_at, user, root, s.host.hostname, count(Severity::Crit), count(Severity::Warn), data],
        )?;
        let id = db.last_insert_rowid();
        thin(&db, target)?;
        Ok(id)
    }
    pub fn scans(&self, target: &str) -> Result<Vec<Entry>> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare(&format!("SELECT {ENTRY} FROM scan WHERE target = ?1 ORDER BY taken DESC, id DESC"))?;
        let v = q.query_map([target], entry)?.collect::<rusqlite::Result<_>>()?;
        Ok(v)
    }
    /// Every server that has been scanned, with its newest scan.
    pub fn targets(&self) -> Result<Vec<(String, u32, Entry)>> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare(&format!(
            "SELECT {ENTRY}, target, n FROM (SELECT *, count(*) OVER (PARTITION BY target) AS n, row_number() OVER (PARTITION BY target ORDER BY taken DESC, id DESC) AS k FROM scan) WHERE k = 1 ORDER BY taken DESC"
        ))?;
        let v = q.query_map([], |r| Ok((r.get(9)?, r.get(10)?, entry(r)?)))?.collect::<rusqlite::Result<_>>()?;
        Ok(v)
    }
    pub fn scan(&self, id: i64) -> Result<(Entry, String, Snapshot)> {
        let db = self.db.lock().unwrap();
        let r = db
            .query_row(&format!("SELECT {ENTRY}, target, data FROM scan WHERE id = ?1"), [id], |r| {
                Ok((entry(r)?, r.get::<_, String>(9)?, r.get::<_, Vec<u8>>(10)?))
            })
            .optional()?;
        let (e, target, data) = r.ok_or_else(|| fail("missing", "Lần quét này không còn trong máy."))?;
        Ok((e, target, unpack(&data)?))
    }
    pub fn label_scan(&self, id: i64, label: Option<&str>, pinned: Option<bool>) -> Result<()> {
        let db = self.db.lock().unwrap();
        db.execute("UPDATE scan SET label = coalesce(?2, label), pinned = coalesce(?3, pinned) WHERE id = ?1", params![id, label, pinned])?;
        Ok(())
    }
    pub fn delete_scan(&self, id: i64) -> Result<()> {
        self.db.lock().unwrap().execute("DELETE FROM scan WHERE id = ?1", [id])?;
        Ok(())
    }
    /// Drops a scan that nobody has named or pinned. False when it stays.
    pub fn drop_plain(&self, id: i64) -> Result<bool> {
        Ok(self.db.lock().unwrap().execute("DELETE FROM scan WHERE id = ?1 AND pinned = 0 AND label = ''", [id])? > 0)
    }
    /// Everything about one server, pinned scans included.
    pub fn forget(&self, target: &str) -> Result<()> {
        let db = self.db.lock().unwrap();
        db.execute("DELETE FROM scan WHERE target = ?1", [target])?;
        db.execute("DELETE FROM action WHERE target = ?1", [target])?;
        Ok(())
    }

    /// A line in the journal; its number is for `noted`.
    pub fn note(&self, target: &str, user: &str, what: &str, command: &str, ok: bool, result: &str) -> Result<i64> {
        let db = self.db.lock().unwrap();
        db.execute(
            "INSERT INTO action(at, target, user, what, command, ok, result) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![now(), target, user, what, hide(command), ok, hide(result)],
        )?;
        Ok(db.last_insert_rowid())
    }
    /// How it ended. None when it never started: then the line goes away.
    pub fn noted(&self, id: i64, end: Option<(bool, &str)>) -> Result<()> {
        let db = self.db.lock().unwrap();
        match end {
            Some((ok, result)) => db.execute("UPDATE action SET ok = ?2, result = ?3 WHERE id = ?1", params![id, ok, hide(result)])?,
            None => db.execute("DELETE FROM action WHERE id = ?1", [id])?,
        };
        Ok(())
    }
    pub fn actions(&self, target: Option<&str>) -> Result<Vec<Action>> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare(
            "SELECT id, at, target, user, what, command, ok, result FROM action WHERE ?1 IS NULL OR target = ?1 ORDER BY id DESC LIMIT 500",
        )?;
        let v = q
            .query_map([target], |r| {
                Ok(Action {
                    id: r.get(0)?,
                    at: r.get(1)?,
                    target: r.get(2)?,
                    user: r.get(3)?,
                    what: r.get(4)?,
                    command: r.get(5)?,
                    ok: r.get(6)?,
                    result: r.get(7)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(v)
    }
}

/// Keeps the newest scans, then one a day for three months, then one a month. Pinned and named ones stay.
fn thin(db: &Connection, target: &str) -> Result<()> {
    let mut q =
        db.prepare("SELECT id, taken FROM scan WHERE target = ?1 AND pinned = 0 AND label = '' ORDER BY taken DESC, id DESC LIMIT -1 OFFSET ?2")?;
    let old: Vec<(i64, u64)> = q.query_map(params![target, RECENT as i64], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
    let mut last = None;
    for (id, taken) in old {
        let day = taken / 86400;
        let slot = if day + 90 > now() / 86400 { day } else { day / 30 * 30 };
        if last == Some(slot) {
            db.execute("DELETE FROM scan WHERE id = ?1", [id])?;
        }
        last = Some(slot);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snap(at: u64) -> Snapshot {
        Snapshot { taken_at: at, ..xray_core::parse("@@XRAY host\nhostname=web1\n@@END host 0\n", at) }
    }

    #[test]
    fn scans_are_kept_thinned_and_forgotten() {
        let s = Store::open(None);
        assert!(s.path.is_none() && s.trouble.is_some());
        let t = now();
        let pinned = s.add_scan("a", "root", true, &snap(t - 400 * 86400)).unwrap();
        s.label_scan(pinned, Some("trước khi nâng cấp"), Some(true)).unwrap();
        // Two a day for 200 days
        for i in (0..400).rev() {
            s.add_scan("a", "root", true, &snap(t - i * 43200)).unwrap();
        }
        let v = s.scans("a").unwrap();
        assert!(v.len() > RECENT + 50 && v.len() < 140, "{}", v.len());
        assert_eq!((v[0].taken, v.last().unwrap().label.as_str()), (t, "trước khi nâng cấp"));
        let (e, target, back) = s.scan(v[3].id).unwrap();
        assert_eq!((target.as_str(), back.taken_at, back.host.hostname.as_str()), ("a", e.taken, "web1"));
        s.add_scan("b", "ops", false, &snap(t - 5)).unwrap();
        assert_eq!(s.targets().unwrap().iter().map(|x| (x.0.as_str(), x.1)).collect::<Vec<_>>(), [("a", v.len() as u32), ("b", 1)]);
        s.forget("a").unwrap();
        assert!(s.scans("a").unwrap().is_empty() && s.scan(pinned).is_err() && s.scans("b").unwrap().len() == 1);
    }

    #[test]
    fn profiles_hold_no_secret_and_the_journal_masks() {
        let dir = std::env::temp_dir().join(format!("xray-store-{}", std::process::id()));
        let s = Store::open(Some(dir.clone()));
        assert_eq!(s.trouble, None);
        let mut p = Profile {
            name: "Web".into(),
            spec: Spec::parse("an@web1:2200").unwrap(),
            production: true,
            group: "Khách A".into(),
            ..Default::default()
        };
        p.id = s.save_profile(&p).unwrap();
        p.note = "máy chính, password: hunter2".into();
        assert_eq!(s.save_profile(&p).unwrap(), p.id);
        let line = s.note("web1", "an", "restart", "PASSWORD=hunter2 systemctl restart x", false, "đang chạy").unwrap();
        let never = s.note("web1", "an", "stop", "systemctl stop x", false, "đang chạy").unwrap();
        s.noted(line, Some((true, "token=abcdef123456"))).unwrap();
        s.noted(never, None).unwrap();
        drop(s);
        let s = Store::open(Some(dir.clone()));
        assert_eq!(s.profiles().unwrap(), [Profile { note: "máy chính, password: ***".into(), ..p.clone() }]);
        let a = s.actions(Some("web1")).unwrap();
        assert!(a.len() == 1 && a[0].ok && !a[0].command.contains("hunter2") && !a[0].result.contains("abcdef"), "{a:?}");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(dir.join("xray.db")).unwrap().permissions().mode() & 0o777, 0o600);
        }
        s.delete_profile(p.id).unwrap();
        assert!(s.profiles().unwrap().is_empty() && s.profile(p.id).is_err());
        drop(s); // Windows does not remove a file that is in use.
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn data_of_the_first_version_keeps_working() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(TABLES).unwrap();
        db.execute("INSERT INTO profile VALUES(7, 'Web', '{\"host\":\"web1\"}', 1, 0, 'ghi chú', 5)", []).unwrap();
        for _ in 0..2 {
            prepare(&db).unwrap();
        }
        let s = Store { db: Mutex::new(db), path: None, trouble: None };
        let mut p = s.profile(7).unwrap();
        assert!(p.group.is_empty() && p.name == "Web" && p.spec.host == "web1" && p.sudo, "{p:?}");
        p.group = " Kho ".into();
        s.save_profile(&p).unwrap();
        assert_eq!(s.profile(7).unwrap().group, "Kho");
        s.db.lock().unwrap().pragma_update(None, "user_version", 99).unwrap();
        assert!(prepare(&s.db.lock().unwrap()).is_err());
    }
}
