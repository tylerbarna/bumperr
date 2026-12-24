//! Installs a newer version, only after someone chose "Update now".
//!
//! The system's own curl downloads the release from GitHub, and its SHA-256
//! has to be the one in the release's list. That finds a damaged or incomplete
//! download. It doesn't prove who made the file: releases aren't signed, so,
//! as with downloading by hand, that rests on GitHub and HTTPS.

use crate::{settings, system};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

const DOWNLOADS: &str = "https://github.com/tylerbarna/bumperr/releases/download";
const FILE: &str = if cfg!(windows) { "Bumperr-Setup.exe" } else { "Bumperr-Linux-x86_64.tar.gz" };
const SUMS: &str = "SHA256SUMS.txt";
const LARGEST: u64 = 50_000_000;

/// Held by whoever uses the download folder.
static FOLDER: Mutex<()> = Mutex::new(());

/// How far it is, for the menu.
#[derive(Serialize, Clone, PartialEq)]
#[serde(tag = "phase", content = "why", rename_all = "lowercase")]
pub enum Phase {
    Downloading,
    Installing,
    Failed(&'static str),
    /// The app has to close now.
    Done,
}

/// "0.10.2", as numbers. Nothing but digits and dots gets through.
fn numbers(v: &str) -> Option<[u16; 3]> {
    let number = |p: &str| (p.len() < 5 && p.bytes().all(|b| b.is_ascii_digit())).then(|| p.parse().ok()).flatten();
    v.split('.').map(number).collect::<Option<Vec<_>>>()?.try_into().ok()
}

/// The version, written in the plain way, if it is newer than this one.
pub fn newer(version: &str) -> Option<String> {
    let v = numbers(version).filter(|v| Some(*v) > numbers(env!("CARGO_PKG_VERSION")))?;
    Some(format!("{}.{}.{}", v[0], v[1], v[2]))
}

/// Where the installer puts the program. A copy that runs from somewhere else
/// can't update itself.
fn installed() -> Option<PathBuf> {
    #[cfg(windows)]
    let to = settings::data_home().join("Programs").join("Bumperr").join("bumperr.exe");
    #[cfg(not(windows))]
    let to = PathBuf::from(std::env::var_os("HOME")?).join(".local/bin/bumperr");
    let same = to.canonicalize().ok()? == std::env::current_exe().ok()?.canonicalize().ok()?;
    same.then_some(to)
}
pub fn possible() -> bool {
    installed().is_some()
}

fn folder() -> PathBuf {
    settings::folder().join("Update")
}

/// Removes what an earlier update left, without holding up the start. On
/// Windows, the setup that opened us may need a moment to end.
pub fn clean_up() {
    std::thread::spawn(|| {
        let _one = FOLDER.lock();
        for _ in 0..20 {
            let _ = fs::remove_dir_all(folder());
            if !folder().exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    });
}

/// `version` comes from `newer`.
pub fn start(version: String, tell: impl Fn(Phase) + Send + 'static) {
    std::thread::spawn(move || {
        let _one = FOLDER.lock();
        let (from, proto) = source(&version);
        let dir = folder();
        let result = download(&from, proto, &dir).and_then(|file| {
            tell(Phase::Installing);
            install(&file, &dir)
        });
        if result.is_err() {
            let _ = fs::remove_dir_all(&dir);
        }
        tell(result.map_or_else(Phase::Failed, |()| Phase::Done));
    });
}

/// Where a version's files are, and the only protocol curl may use.
fn source(version: &str) -> (String, &'static str) {
    // For tests/update.test.mjs, in debug builds only.
    #[cfg(debug_assertions)]
    if let Some(base) = std::env::var("BUMPERR_UPDATES").ok().filter(|b| b.starts_with("http://127.0.0.1:")) {
        return (format!("{base}/v{version}"), "=http");
    }
    (format!("{DOWNLOADS}/v{version}"), "=https")
}

/// Fetches this system's file into a new folder that only this user can open,
/// and checks it. It is run from there, so nobody else can swap it in between.
fn download(from: &str, proto: &str, dir: &Path) -> Result<PathBuf, &'static str> {
    const NO_ROOM: &str = "Bumperr couldn’t save the download.";
    const DAMAGED: &str = "The download is damaged, so nothing was changed.";
    let _ = fs::remove_dir_all(dir);
    if dir.exists() || settings::private_folder(dir).is_err() {
        return Err(NO_ROOM);
    }
    for name in [SUMS, FILE] {
        let done = system::curl()
            // First, or curl reads the user's own settings for it.
            .arg("-q")
            .args(["--proto", proto, "--proto-redir", proto, "--tlsv1.2", "--fail", "--location", "--silent"])
            .args(["--max-redirs", "5", "--max-time", "300", "--max-filesize", &LARGEST.to_string(), "--output"])
            .arg(dir.join(name))
            .arg(format!("{from}/{name}"))
            .status();
        match done.map(|s| s.code()) {
            Ok(Some(0)) => {}
            Ok(Some(22)) => return Err("GitHub doesn’t offer this version for download right now."),
            Ok(Some(23)) => return Err(NO_ROOM),
            Ok(_) => return Err("The download didn’t finish. Check the connection, then try again."),
            Err(_) => return Err("Updating needs the program curl, which isn’t on this device."),
        }
    }
    let file = dir.join(FILE);
    // Older versions of curl know a file's size only if the server tells it.
    let small = |p: &Path, max| fs::metadata(p).is_ok_and(|m| m.len() <= max);
    if !small(&dir.join(SUMS), 100_000) || !small(&file, LARGEST) {
        return Err(DAMAGED);
    }
    let sums = fs::read_to_string(dir.join(SUMS)).map_err(|_| DAMAGED)?;
    let is: String = Sha256::digest(fs::read(&file).map_err(|_| DAMAGED)?).iter().map(|b| format!("{b:02x}")).collect();
    if expected(&sums, FILE).is_none_or(|e| e != is) {
        return Err(DAMAGED);
    }
    Ok(file)
}

/// The SHA-256 of a file in a list made by `shasum`. There has to be exactly
/// one line for it.
fn expected(sums: &str, name: &str) -> Option<String> {
    let mut found = sums.lines().filter_map(|l| {
        let (sum, file) = l.split_once(' ')?;
        // A space or a star: how shasum read the file.
        (file.strip_prefix([' ', '*'])? == name).then_some(sum)
    });
    let sum = found.next().filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))?;
    found.next().is_none().then(|| sum.to_ascii_lowercase())
}

/// The setup waits until we have closed, and opens Bumperr again in any case.
#[cfg(windows)]
fn install(setup: &Path, _: &Path) -> Result<(), &'static str> {
    let started = std::process::Command::new(setup).args(["/S", "/REOPEN"]).spawn();
    started.map(|_| ()).map_err(|_| "Windows didn’t let the setup start. Nothing was changed.")
}

#[cfg(not(windows))]
fn install(archive: &Path, dir: &Path) -> Result<(), &'static str> {
    let ok = |c: &mut std::process::Command| c.status().is_ok_and(|s| s.success());
    let new = dir.join("bumperr");
    let is_file = |f: &str| fs::symlink_metadata(new.join(f)).is_ok_and(|m| m.is_file());
    if !ok(system::tool("tar").arg("-xzf").arg(archive).arg("-C").arg(dir))
        || !["bumperr", "install.sh", "bumperr.desktop", "bumperr.png"].into_iter().all(is_file)
    {
        return Err("The download couldn’t be unpacked, so nothing was changed.");
    }
    if !ok(system::tool("sh").arg(new.join("install.sh"))) {
        return Err("The new version couldn’t be installed.");
    }
    REOPEN.store(true, std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

#[cfg(not(windows))]
static REOPEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The very last thing before the program ends. The new version takes over this
/// process, because Steam's Gaming Mode takes the end of it for the app's end.
#[cfg(not(windows))]
pub fn reopen_if_updated() {
    if REOPEN.load(std::sync::atomic::Ordering::Relaxed) {
        if let Some(home) = std::env::var_os("HOME") {
            use std::os::unix::process::CommandExt;
            // Returns only if it didn't work.
            let _ = std::process::Command::new(PathBuf::from(home).join(".local/bin/bumperr")).exec();
        }
        system::complain("Bumperr was updated. Open it again.");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_newer_plain_version() {
        assert_eq!(numbers("0.10.2"), Some([0, 10, 2]));
        assert!(numbers("0.10.0") > numbers("0.9.12") && numbers("1.0.0") > numbers("0.99.99"));
        assert_eq!(newer("9999.0.01").as_deref(), Some("9999.0.1"));
        for bad in
            [env!("CARGO_PKG_VERSION"), "0.0.1", "", "9", "9.9", "9.9.9.9", "v9.9.9", "9.9.+9", "9..9", "9.9.99999"]
                .into_iter()
                .chain(["9.9.9/../x", "9.9.9\n", " 9.9.9", "9.9.9-beta", "९.9.9"])
        {
            assert_eq!(newer(bad), None, "{bad}");
        }
    }

    #[test]
    fn checksum_lists() {
        let (a, b) = ("a".repeat(64), "B".repeat(64));
        let list = format!("{a}  Bumperr-Setup.exe\r\n{b} *x.tar.gz\n");
        assert_eq!(expected(&list, "Bumperr-Setup.exe"), Some(a.clone()));
        assert_eq!(expected(&list, "x.tar.gz"), Some("b".repeat(64)));
        for bad in [
            "".into(),
            "<html>".into(),
            format!("{a}  other.exe"),
            format!("{a} f"),
            format!("{a}  dir/f"),
            format!("{a}  f.old"),
            format!("{}  f", &a[1..]),
            format!("{}g  f", &a[1..]),
            format!("{a}  f\n{b}  f"),
        ] {
            assert_eq!(expected(&bad, "f"), None, "{bad}");
        }
    }

    #[test]
    fn the_addresses_are_the_projects_own() {
        assert_eq!(
            source("9.9.9"),
            ("https://github.com/tylerbarna/bumperr/releases/download/v9.9.9".to_string(), "=https")
        );
        assert!(!possible(), "a test isn't an installed copy");
    }
}
