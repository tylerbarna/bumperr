//! The window on Linux: the device's own Chrome (or a relative of it), with a
//! profile of its own, full screen. The page and the menu are two tabs without
//! a tab bar. The app talks to it through a private pipe with the DevTools
//! protocol, so no other program or website can.
//!
//! Chrome is used instead of a web view because the usual one on Linux often
//! can't use controllers or play Plex's videos, and SteamOS doesn't have it.

use crate::{
    app::{App, Ev, Shell},
    assets, policy,
    settings::{self, Settings},
    system, update,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        mpsc::{channel, Sender},
        Mutex,
    },
    time::{Duration, Instant},
};

/// Never looked up: every request to it is answered by this program.
const MENU: &str = "https://menu.bumperr.invalid";
/// The only thing the menu may ask the internet, when "Check for updates" is chosen.
const LATEST: &str = "https://api.github.com/repos/tylerbarna/bumperr/releases/latest";
const NO_BROWSER: &str = "Bumperr needs Google Chrome. Install it from your software center (Discover on a Steam Deck), then open Bumperr again.";

enum Msg {
    Chrome(Value),
    App(Ev),
    Closed,
}

struct Tab {
    target: String,
    /// Empty until Chrome has attached us to it.
    session: String,
    /// Script contexts of the tab's own document, with their origins.
    contexts: HashMap<i64, String>,
}

/// The tabs we open ourselves, in the order we asked for them.
enum Expected {
    Page,
    Menu,
    Zoom(u32),
}

struct Chrome {
    pipe: Mutex<(ChildStdin, u64)>,
    tx: Sender<Msg>,
    page: Option<Tab>,
    menu: Option<Tab>,
    /// Sign-in windows: session and target.
    popups: HashMap<String, String>,
    expected: VecDeque<Expected>,
    /// Hidden tabs with Chrome's settings: session, target and the size to set.
    zooms: HashMap<String, (String, u32)>,
    script: String,
    failed: bool,
}

pub fn run() {
    let settings = Settings::load();
    let Some(mut child) = browser().and_then(|b| start(&b)) else {
        system::complain(NO_BROWSER);
        return;
    };
    let (tx, rx) = channel();
    let (input, output) = (child.stdin.take().unwrap(), child.stdout.take().unwrap());
    let from_chrome = tx.clone();
    std::thread::spawn(move || {
        for m in BufReader::new(output).split(0).map_while(Result::ok) {
            if let Ok(v) = serde_json::from_slice(&m) {
                if from_chrome.send(Msg::Chrome(v)).is_err() {
                    return;
                }
            }
        }
        let _ = from_chrome.send(Msg::Closed);
    });

    let chrome = Chrome {
        pipe: Mutex::new((input, 0)),
        tx,
        page: None,
        menu: None,
        popups: HashMap::new(),
        expected: VecDeque::from([Expected::Page]),
        zooms: HashMap::new(),
        script: assets::page_script(&settings.for_page()),
        failed: false,
    };
    chrome.send("", "Browser.setDownloadBehavior", json!({ "behavior": "deny" }));
    chrome.send(
        "",
        "Target.setAutoAttach",
        json!({ "autoAttach": true, "waitForDebuggerOnStart": true, "flatten": true }),
    );

    let started = Instant::now();
    let mut app = App::new(chrome, settings);
    for m in rx {
        let events = match m {
            Msg::Chrome(v) => app.shell.on_message(&v),
            Msg::App(e) => vec![e],
            Msg::Closed => break,
        };
        // Every event counts, also after one that closes the app.
        let mut quit = false;
        for e in events {
            quit |= app.handle(e);
        }
        if quit || app.shell.page_was_closed() {
            break;
        }
    }
    app.stop();
    if app.shell.page.is_none() && started.elapsed() < Duration::from_secs(20) {
        system::complain("Bumperr could not start the browser. Update Google Chrome, then try again.");
    }
    // Chrome saves its cookies when it is closed in the normal way.
    app.shell.send("", "Browser.close", json!({}));
    end(&mut child);
    update::reopen_if_updated();
}

fn end(child: &mut Child) {
    let limit = Instant::now() + Duration::from_secs(5);
    while Instant::now() < limit {
        if !matches!(child.try_wait(), Ok(None)) {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let _ = child.wait();
}

enum Browser {
    Program(PathBuf),
    /// The app's name on Flathub, and the program inside it.
    Flatpak(&'static str, &'static str),
}

pub fn print_browser() -> i32 {
    match browser() {
        Some(Browser::Program(p)) => println!("{}", p.display()),
        Some(Browser::Flatpak(id, _)) => println!("{id} (Flatpak)"),
        None => return 1,
    }
    0
}

/// Chrome and Edge first: they can play the most kinds of video.
fn browser() -> Option<Browser> {
    if let Some(p) = std::env::var_os("BUMPERR_BROWSER") {
        return Some(Browser::Program(p.into()));
    }
    let paths: Vec<PathBuf> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    // Ubuntu's Chromium is a snap, which can't use our profile folder.
    let program = |name: &str| {
        paths
            .iter()
            .map(|d| d.join(name))
            .find(|p| p.is_file() && !p.canonicalize().is_ok_and(|r| r.starts_with("/snap") || r.ends_with("snap")))
            .map(Browser::Program)
    };
    let flatpak = |id: &'static str, inside: &'static str| {
        [Path::new("/var/lib/flatpak").to_path_buf(), settings::data_home().join("flatpak")]
            .iter()
            .any(|d| d.join("app").join(id).join("current").exists())
            .then_some(Browser::Flatpak(id, inside))
    };
    program("google-chrome-stable")
        .or_else(|| program("google-chrome"))
        .or_else(|| flatpak("com.google.Chrome", "/app/bin/chrome"))
        .or_else(|| program("microsoft-edge-stable"))
        .or_else(|| flatpak("com.microsoft.Edge", "/app/bin/edge"))
        .or_else(|| program("brave-browser"))
        .or_else(|| flatpak("com.brave.Browser", "/app/bin/brave"))
        .or_else(|| program("chromium"))
        .or_else(|| program("chromium-browser"))
        .or_else(|| flatpak("org.chromium.Chromium", "/app/bin/chromium"))
}

fn start(b: &Browser) -> Option<Child> {
    let data = settings::folder();
    let profile = data.join("Profile");
    settings::private_folder(&profile).ok()?;
    // Chrome reads our messages from 3 and writes its own to 4. Going through
    // standard input and output also works across Flatpak's border.
    const PIPES: &str = "exec \"$@\" 3<&0 4>&1 </dev/null >&2";
    let mut c;
    match b {
        Browser::Program(p) => {
            c = Command::new("/bin/sh");
            c.args(["-c", PIPES, "sh"]).arg(p);
        }
        Browser::Flatpak(id, inside) => {
            c = Command::new("flatpak");
            let mut own = std::ffi::OsString::from("--filesystem=");
            own.push(&data);
            // Both only for this start: our own folder, and the list of controllers.
            c.arg("run").arg(own).args(["--filesystem=/run/udev:ro", "--command=sh", id, "-c", PIPES, "sh", inside]);
        }
    }
    let mut dir = std::ffi::OsString::from("--user-data-dir=");
    dir.push(&profile);
    c.arg(dir)
        .args([
            "--remote-debugging-pipe",
            "--kiosk",
            "--no-first-run",
            "--no-default-browser-check",
            "--hide-crash-restore-bubble",
            "--noerrdialogs",
            "--autoplay-policy=no-user-gesture-required",
            "--deny-permission-prompts",
            "--disable-sync",
            "--disable-extensions",
            "--disable-features=Translate",
            // Otherwise a question about a password manager can cover the screen.
            "--password-store=basic",
        ])
        .args(std::env::var("BUMPERR_BROWSER_ARGS").unwrap_or_default().split_whitespace())
        // An empty page that Chrome doesn't take for a new tab, where one types an address.
        .arg("data:text/html,<title>Bumperr</title>")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(if std::env::var_os("BUMPERR_LOG").is_some() { Stdio::inherit() } else { Stdio::null() });
    c.spawn().ok()
}

impl Chrome {
    /// `session` is empty for the browser itself.
    fn send(&self, session: &str, method: &str, params: Value) {
        let mut p = self.pipe.lock().unwrap();
        p.1 += 1;
        let mut m = json!({ "id": p.1, "method": method, "params": params });
        if !session.is_empty() {
            m["sessionId"] = session.into();
        }
        let mut bytes = m.to_string().into_bytes();
        bytes.push(0);
        // If Chrome is gone, the reader notices and ends the app.
        let _ = p.0.write_all(&bytes);
    }
    fn to(&self, tab: &Option<Tab>, method: &str, params: Value) {
        if let Some(t) = tab.as_ref().filter(|t| !t.session.is_empty()) {
            self.send(&t.session, method, params);
        }
    }
    fn page_was_closed(&self) -> bool {
        self.page.as_ref().is_some_and(|p| p.session.is_empty())
    }

    fn on_message(&mut self, m: &Value) -> Vec<Ev> {
        if let Some(e) = m.get("error") {
            if std::env::var_os("BUMPERR_LOG").is_some() {
                eprintln!("bumperr: {e}");
            }
        }
        let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
        let (session, p) = (text(&m["sessionId"]), &m["params"]);
        match m["method"].as_str().unwrap_or_default() {
            "Target.attachedToTarget" => self.on_tab(&p["targetInfo"], text(&p["sessionId"])),
            "Target.detachedFromTarget" => return self.on_tab_gone(&text(&p["sessionId"])),
            "Fetch.requestPaused" => self.on_request(&session, p),
            "Runtime.executionContextCreated" => {
                let c = &p["context"];
                if let Some(t) = self.tab(&session) {
                    // Only the tab's own document, never something embedded in it.
                    if c["auxData"]["isDefault"] == true && c["auxData"]["frameId"] == t.target.as_str() {
                        t.contexts.insert(c["id"].as_i64().unwrap_or(-1), text(&c["origin"]));
                    }
                }
            }
            "Runtime.executionContextDestroyed" => {
                self.tab(&session).and_then(|t| t.contexts.remove(&p["executionContextId"].as_i64()?));
            }
            "Runtime.executionContextsCleared" => {
                self.tab(&session).into_iter().for_each(|t| t.contexts.clear());
            }
            "Runtime.bindingCalled" => {
                let is_menu = self.menu.as_ref().is_some_and(|t| t.session == session);
                let origin =
                    self.tab(&session).and_then(|t| t.contexts.get(&p["executionContextId"].as_i64()?).cloned());
                match origin {
                    Some(o) if is_menu && o == MENU => return vec![Ev::Menu(text(&p["payload"]))],
                    Some(from) if !is_menu => return vec![Ev::Page { from, body: text(&p["payload"]) }],
                    _ => {}
                }
            }
            "Page.frameNavigated" if self.is_page(&session) && p["frame"].get("parentId").is_none() => {
                self.failed = p["frame"].get("unreachableUrl").is_some();
                if self.failed {
                    return vec![Ev::LoadFailed];
                }
            }
            "Page.loadEventFired" if self.zooms.contains_key(&session) => {
                if let Some((target, to)) = self.zooms.remove(&session) {
                    let js = format!("chrome.settingsPrivate.setDefaultZoom({})", f64::from(to) / 100.0);
                    self.send(&session, "Runtime.evaluate", json!({ "expression": js, "awaitPromise": true }));
                    self.send("", "Target.closeTarget", json!({ "targetId": target }));
                }
            }
            "Page.loadEventFired" if self.is_page(&session) && !self.failed => {
                // Chrome starts with the focus in its hidden address bar, and a page
                // without the focus ignores the controller.
                if self.menu.is_none() {
                    self.send(&session, "Page.bringToFront", json!({}));
                }
                // Chrome's first empty tab isn't Plex yet.
                if self.page.as_ref().is_some_and(|t| t.contexts.values().any(|o| policy::is_allowed(o))) {
                    return vec![Ev::Loaded];
                }
            }
            "Page.javascriptDialogOpening" if p["type"] == "beforeunload" => {
                self.send(&session, "Page.handleJavaScriptDialog", json!({ "accept": true }));
            }
            _ => {}
        }
        vec![]
    }

    fn is_page(&self, session: &str) -> bool {
        self.page.as_ref().is_some_and(|t| t.session == session)
    }
    fn tab(&mut self, session: &str) -> Option<&mut Tab> {
        [self.page.as_mut(), self.menu.as_mut()].into_iter().flatten().find(|t| t.session == session)
    }

    fn on_tab(&mut self, info: &Value, session: String) {
        let target = info["targetId"].as_str().unwrap_or_default().to_string();
        if info["type"] == "page" {
            let tab = Tab { target: target.clone(), session: session.clone(), contexts: HashMap::new() };
            // A window opened by a page has an opener; ours don't.
            let ours = info.get("openerId").is_none().then(|| self.expected.pop_front()).flatten();
            match ours {
                Some(Expected::Page) => {
                    self.page = Some(tab);
                    self.prepare(&session, &self.script);
                    self.send(&session, "Fetch.enable", json!({ "patterns": [{ "resourceType": "Document" }] }));
                    self.send(&session, "Page.navigate", json!({ "url": policy::HOME }));
                }
                // Closed again before it was there.
                Some(Expected::Menu) if self.menu.is_none() => {
                    self.send("", "Target.closeTarget", json!({ "targetId": target }));
                }
                Some(Expected::Menu) => {
                    self.menu = Some(tab);
                    self.prepare(&session, "");
                    self.send(&session, "Fetch.enable", json!({ "patterns": [{ "urlPattern": "*" }] }));
                    self.send(&session, "Page.navigate", json!({ "url": format!("{MENU}/") }));
                }
                Some(Expected::Zoom(to)) => {
                    self.zooms.insert(session.clone(), (target, to));
                    self.send(&session, "Page.enable", json!({}));
                }
                None => {
                    self.popups.insert(session.clone(), target);
                    self.send(&session, "Fetch.enable", json!({ "patterns": [{ "resourceType": "Document" }] }));
                }
            }
        }
        self.send(&session, "Runtime.runIfWaitingForDebugger", json!({}));
    }

    /// Gives a tab's own document `window.ipc`, as on Windows, and a script.
    fn prepare(&self, session: &str, script: &str) {
        self.send(session, "Page.enable", json!({}));
        self.send(session, "Runtime.enable", json!({}));
        self.send(session, "Runtime.addBinding", json!({ "name": "__bumperr_ipc" }));
        let source = format!("if (window === top) {{ {{ const f = window.__bumperr_ipc; delete window.__bumperr_ipc; Object.defineProperty(window, 'ipc', {{ value: Object.freeze({{ postMessage: (s) => f(String(s)) }}) }}); }}\n{script}\n}}");
        self.send(session, "Page.addScriptToEvaluateOnNewDocument", json!({ "source": source }));
    }

    fn on_tab_gone(&mut self, session: &str) -> Vec<Ev> {
        self.popups.remove(session);
        if let Some(t) = self.page.as_mut().filter(|t| t.session == session) {
            t.session.clear();
        }
        if self.menu.as_ref().is_some_and(|t| t.session == session) {
            return vec![Ev::Menu(r#"{"t":"close"}"#.into())];
        }
        vec![]
    }

    /// Decides which addresses may load, and answers the menu's requests.
    fn on_request(&mut self, session: &str, p: &Value) {
        let id = &p["requestId"];
        let url = p["request"]["url"].as_str().unwrap_or_default();
        if self.menu.as_ref().is_some_and(|t| t.session == session) {
            if url == LATEST && p["request"]["method"] == "GET" {
                self.send(session, "Fetch.continueRequest", json!({ "requestId": id }));
                return;
            }
            let path = url.strip_prefix(MENU).unwrap_or("none");
            let (status, kind, body) = match assets::menu(path) {
                Some((k, b)) => (200, k, b),
                None => (404, "text/plain", &b""[..]),
            };
            let header = |n: &str, v: &str| json!({ "name": n, "value": v });
            self.send(session, "Fetch.fulfillRequest", json!({ "requestId": id, "responseCode": status, "body": B64.encode(body),
                "responseHeaders": [header("Content-Type", kind), header("Content-Security-Policy", assets::MENU_CSP)] }));
            return;
        }
        let popup = self.popups.get(session);
        let own = popup.or(self.page.as_ref().map(|t| &t.target));
        // What Plex embeds in its page is its own business, as in a browser.
        let embedded = own.is_none_or(|t| p["frameId"] != t.as_str());
        if embedded || policy::is_allowed(url) {
            self.send(session, "Fetch.continueRequest", json!({ "requestId": id }));
            return;
        }
        self.send(session, "Fetch.failRequest", json!({ "requestId": id, "errorReason": "Aborted" }));
        if let Some(target) = popup {
            self.send("", "Target.closeTarget", json!({ "targetId": target }));
        }
        system::open_outside(url);
    }
}

impl Shell for Chrome {
    const CAN_BE_A_WINDOW: bool = false;
    const SEES_OTHERS: bool = false;

    fn sender(&self) -> impl Fn(Ev) + Clone + Send + Sync + 'static {
        let tx = self.tx.clone();
        move |e| {
            let _ = tx.send(Msg::App(e));
        }
    }
    fn page_script(&self, js: &str) {
        self.to(&self.page, "Runtime.evaluate", json!({ "expression": js }));
    }
    fn page_input(&self, method: &str, params: Value) {
        self.to(&self.page, method, params);
    }
    /// Steam's Gaming Mode hides an idle pointer itself.
    fn park_cursor(&self) {}
    fn reload(&self) {
        self.to(&self.page, "Page.navigate", json!({ "url": policy::HOME }));
    }
    /// The page size of Chrome's own settings, set where a person would do it.
    /// Chrome uses it at once, for the menu too, and remembers it.
    fn zoom(&mut self, percent: u32) {
        self.expected.push_back(Expected::Zoom(percent));
        self.send("", "Target.createTarget", json!({ "url": "chrome://settings/", "background": true }));
    }
    fn fullscreen(&self, _on: bool) {}
    fn is_covered(&self) -> bool {
        false
    }
    fn bring_to_front(&self) {}
    fn menu_is_open(&self) -> bool {
        self.menu.is_some()
    }
    fn open_menu(&mut self) -> bool {
        self.menu = Some(Tab { target: String::new(), session: String::new(), contexts: HashMap::new() });
        self.expected.push_back(Expected::Menu);
        self.send("", "Target.createTarget", json!({ "url": "about:blank" }));
        true
    }
    fn close_menu(&mut self) {
        if let Some(t) = self.menu.take().filter(|t| !t.target.is_empty()) {
            self.send("", "Target.closeTarget", json!({ "targetId": t.target }));
        }
        self.to(&self.page, "Page.bringToFront", json!({}));
    }
    fn menu_script(&self, js: &str) {
        self.to(&self.menu, "Runtime.evaluate", json!({ "expression": js }));
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_menu_asks_for_the_address_that_is_let_through() {
        let (_, js) = crate::assets::menu("/menu.js").unwrap();
        assert!(String::from_utf8_lossy(js).contains(&format!("'{}'", super::LATEST)));
    }
}
