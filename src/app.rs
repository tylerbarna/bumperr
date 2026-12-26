//! What the app does, whatever system it runs on: the settings, the menu, the
//! phone remote, and what Plex's page may ask for. The windows themselves are
//! in `shell_windows.rs` and `shell_linux.rs`.

use crate::{
    input::{self, FromPage, State},
    policy,
    remote::{self, command::Command, crypto::Device, Event as RemoteEvent, Remote},
    settings::Settings,
    system,
    update::{self, Phase},
};
use serde::Deserialize;

mod report;
use report::Report;

const RELEASES: &str = "https://github.com/tylerbarna/bumperr/releases/latest";

pub enum Ev {
    Page {
        from: String,
        body: String,
    },
    Menu(String),
    Remote(RemoteEvent),
    Loaded,
    LoadFailed,
    /// Another window came to the front, ours or not. Only Windows tells.
    #[cfg_attr(not(windows), expect(dead_code))]
    Front,
    Update(Phase),
}

/// The window with Plex's page, and the menu that page can't see.
pub trait Shell {
    /// Whether "Full screen" can be turned off.
    const CAN_BE_A_WINDOW: bool;
    /// Whether it notices when another program covers it, with `Ev::Front`.
    const SEES_OTHERS: bool;
    /// Hands events to `App::handle` from any thread.
    fn sender(&self) -> impl Fn(Ev) + Clone + Send + Sync + 'static;
    fn page_script(&self, js: &str);
    /// Real input, as a DevTools call from `input::calls`.
    fn page_input(&self, method: &str, params: serde_json::Value);
    fn park_cursor(&self);
    fn reload(&self);
    fn zoom(&mut self, percent: u32);
    fn fullscreen(&self, on: bool);
    /// Another program is in use and hides the window.
    fn is_covered(&self) -> bool;
    fn bring_to_front(&self);
    fn menu_is_open(&self) -> bool;
    fn open_menu(&mut self) -> bool;
    /// Closes the menu and gives the page the focus again.
    fn close_menu(&mut self);
    fn menu_script(&self, js: &str);
}

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum FromMenu {
    Ready,
    Close,
    Quit,
    Reload,
    Home,
    Search,
    Pointer,
    Zoom {
        to: u32,
    },
    Fullscreen {
        on: bool,
    },
    Swap {
        on: bool,
    },
    Button {
        from: String,
        to: String,
    },
    ResetButtons,
    Vibrate {
        on: bool,
    },
    Away {
        on: bool,
    },
    Remote {
        on: bool,
    },
    Tailscale {
        on: bool,
    },
    /// Which address is in the pairing code: number, name or tailscale.
    Address {
        to: String,
    },
    NetworkSettings,
    Pair {
        on: bool,
    },
    Forget {
        id: String,
    },
    Releases,
    Report {
        engine: String,
        pads: Vec<String>,
    },
    OpenReport,
    Checked {
        version: String,
    },
    Autocheck {
        on: bool,
    },
    Update {
        version: String,
    },
}

pub struct App<S> {
    pub shell: S,
    settings: Settings,
    remote: Option<Remote>,
    remote_error: bool,
    pairing: Option<Device>,
    offline: bool,
    /// What phones show.
    playing: State,
    /// The last few problems, for a report. Never saved.
    problems: Vec<String>,
    report: Option<Report>,
    /// A newer version the menu has found.
    found: Option<String>,
    update: Option<Phase>,
}

impl<S: Shell> App<S> {
    pub fn new(shell: S, settings: Settings) -> Self {
        let mut app = Self {
            shell,
            settings,
            remote: None,
            remote_error: false,
            pairing: None,
            offline: false,
            playing: State::default(),
            problems: vec![],
            report: None,
            found: None,
            update: None,
        };
        update::clean_up();
        if app.settings.remote {
            app.start_remote();
        }
        app
    }

    /// Before the program ends: phones are told right away.
    pub fn stop(&mut self) {
        self.remote = None;
    }

    /// True if the app should close.
    pub fn handle(&mut self, e: Ev) -> bool {
        match e {
            Ev::Page { from, body } => self.on_page(&from, &body),
            Ev::Menu(body) => return self.on_menu(&body),
            Ev::Remote(e) => self.on_remote(e),
            Ev::Loaded => {
                // The script in the page still has the settings from when the app started.
                self.tell_page(&self.settings.for_page());
                if self.shell.menu_is_open() {
                    self.tell_page(r#"{"c":"pause","on":true}"#);
                }
                if !self.settings.welcomed && !self.shell.menu_is_open() && !self.offline {
                    self.settings.welcomed = true;
                    self.settings.save();
                    self.open_menu();
                }
            }
            Ev::LoadFailed => {
                self.offline = true;
                self.problem("Plex's page did not load");
                self.open_menu();
                self.refresh_menu();
            }
            Ev::Front => {
                self.check_covered();
                if self.settings.pause_away && self.playing.covered {
                    self.tell_page(r#"{"c":"away"}"#);
                }
            }
            Ev::Update(Phase::Done) => {
                self.stop();
                return true;
            }
            Ev::Update(phase) => {
                if matches!(phase, Phase::Failed(_)) {
                    self.problem("An update did not work");
                }
                self.update = Some(phase);
                self.refresh_menu();
            }
        }
        false
    }

    fn problem(&mut self, line: &str) {
        report::remember(&mut self.problems, line.into());
    }

    /// `json` always comes from our own serialiser or is a constant.
    fn tell_page(&self, json: &str) {
        self.shell.page_script(&format!("window.__bumperr&&window.__bumperr.command({json})"));
    }

    fn on_page(&mut self, from: &str, body: &str) {
        if body.len() > 4096 {
            return;
        }
        let Ok(m) = serde_json::from_str::<FromPage>(body) else { return };
        // Opening the menu is harmless, and has to work on an error page too.
        if matches!(m, FromPage::Menu) {
            self.open_menu();
            return;
        }
        if !policy::is_allowed(from) {
            return;
        }
        match m {
            FromPage::State(mut s) => {
                for t in [&mut s.title, &mut s.sub] {
                    *t = t.chars().take(120).collect();
                }
                self.playing = State { covered: self.playing.covered, ..s };
                self.tell_phones();
            }
            FromPage::Problem { s } => {
                if let Some(line) = report::clean(&s) {
                    self.problem(&line);
                }
            }
            // Out of the way, so the real mouse pointer doesn't sit on the picture.
            FromPage::Cursor { hidden: true } => self.shell.park_cursor(),
            m => {
                if !self.shell.menu_is_open() {
                    for (method, params) in input::calls(&m) {
                        self.shell.page_input(method, params);
                    }
                }
            }
        }
    }

    fn tell_phones(&self) {
        if let Some(r) = &self.remote {
            r.set_state(serde_json::to_string(&self.playing).unwrap_or_default());
        }
    }

    fn check_covered(&mut self) {
        self.playing.covered = self.shell.is_covered();
        self.tell_phones();
    }

    fn on_remote(&mut self, e: RemoteEvent) {
        match e {
            RemoteEvent::Command(Command::Show {}) => {
                self.shell.bring_to_front();
                self.check_covered();
            }
            RemoteEvent::Command(Command::Menu {}) => {
                // A menu that nobody can see is no use, and one that's covered shouldn't close.
                let covered = self.shell.is_covered();
                if covered {
                    self.shell.bring_to_front();
                    self.check_covered();
                }
                if self.shell.menu_is_open() && !covered {
                    self.close_menu()
                } else {
                    self.open_menu()
                }
            }
            RemoteEvent::Command(c) => {
                let json = serde_json::to_string(&c).unwrap_or_default();
                if self.shell.menu_is_open() {
                    self.shell.menu_script(&format!("window.menuCommand&&window.menuCommand({json})"));
                } else {
                    self.tell_page(&json);
                }
            }
            RemoteEvent::Paired(d) => {
                self.pairing = None;
                self.settings.devices.push(d);
                self.settings.save();
                self.refresh_menu();
            }
            RemoteEvent::Connected | RemoteEvent::Gone | RemoteEvent::Reached => self.refresh_menu(),
        }
    }

    fn start_remote(&mut self) {
        let send = self.shell.sender();
        self.remote = Remote::start(remote::PORT, self.settings.devices.clone(), system::computer_name(), move |e| {
            send(Ev::Remote(e));
        })
        .ok();
        self.allow_tailscale();
        self.tell_phones();
        self.remote_error = self.remote.is_none();
        if self.remote_error {
            self.problem("The phone remote could not start");
        }
    }

    fn allow_tailscale(&self) {
        if let Some(r) = &self.remote {
            r.allow_tailscale(self.settings.remote_tailscale);
        }
    }

    fn open_menu(&mut self) {
        if self.shell.menu_is_open() {
            return;
        }
        if self.shell.open_menu() {
            self.tell_page(r#"{"c":"pause","on":true}"#);
        } else {
            self.problem("The menu could not open");
        }
    }

    fn close_menu(&mut self) {
        self.shell.close_menu();
        self.stop_pairing();
        self.tell_page(r#"{"c":"pause","on":false}"#);
    }

    fn stop_pairing(&mut self) {
        self.pairing = None;
        if let Some(r) = &self.remote {
            r.stop_pairing();
        }
    }

    fn on_menu(&mut self, body: &str) -> bool {
        let Ok(m) = serde_json::from_str::<FromMenu>(body) else { return false };
        match m {
            FromMenu::Ready => {}
            FromMenu::Close => {
                self.close_menu();
                return false;
            }
            FromMenu::Quit => {
                self.stop();
                return true;
            }
            FromMenu::Reload => {
                self.offline = false;
                self.close_menu();
                self.shell.reload();
                return false;
            }
            FromMenu::Home | FromMenu::Search | FromMenu::Pointer => {
                self.close_menu();
                self.tell_page(match m {
                    FromMenu::Home => r#"{"c":"home","from":"menu"}"#,
                    FromMenu::Search => r#"{"c":"search","from":"menu"}"#,
                    _ => r#"{"c":"pointer","from":"menu"}"#,
                });
                return false;
            }
            FromMenu::Releases => {
                system::open_outside(RELEASES);
                return false;
            }
            FromMenu::NetworkSettings => {
                system::open_network_settings();
                return false;
            }
            FromMenu::OpenReport => {
                if let Some(r) = &self.report {
                    system::open_outside(&r.url);
                }
                return false;
            }
            // Both come from the menu's browser: its version and the controllers' names.
            FromMenu::Report { engine, pads } => {
                self.report = Some(Report::new(&engine, &pads, &self.settings, S::CAN_BE_A_WINDOW, &self.problems));
                self.refresh_menu();
                return false;
            }
            FromMenu::Update { version } => {
                let busy = matches!(self.update, Some(Phase::Downloading | Phase::Installing));
                if let Some(v) = update::newer(&version).filter(|_| !busy && update::possible()) {
                    self.update = Some(Phase::Downloading);
                    let send = self.shell.sender();
                    update::start(v, move |p| send(Ev::Update(p)));
                }
                self.refresh_menu();
                return false;
            }
            // Sent when the menu looks for a new version, and again if there is one.
            FromMenu::Checked { version } => {
                self.settings.checked = now();
                self.found = update::newer(&version).or(self.found.take());
                if matches!(self.update, Some(Phase::Failed(_))) {
                    self.update = None;
                }
            }
            FromMenu::Autocheck { on } => self.settings.auto_check = on,
            FromMenu::Zoom { to } => {
                self.settings.zoom = to.clamp(50, 250);
                self.shell.zoom(self.settings.zoom);
            }
            FromMenu::Fullscreen { on } => {
                self.settings.fullscreen = on;
                self.shell.fullscreen(on);
            }
            FromMenu::Swap { on } => {
                self.settings.swap_ab = on;
                self.tell_page(&self.settings.for_page());
            }
            FromMenu::Button { from, to } => {
                self.settings.set_button(from, to);
                self.tell_page(&self.settings.for_page());
            }
            FromMenu::ResetButtons => {
                self.settings.buttons.clear();
                self.tell_page(&self.settings.for_page());
            }
            FromMenu::Vibrate { on } => {
                self.settings.vibrate = on;
                self.tell_page(&self.settings.for_page());
            }
            FromMenu::Away { on } => self.settings.pause_away = on,
            FromMenu::Remote { on } => {
                self.settings.remote = on;
                self.pairing = None;
                self.remote = None;
                self.remote_error = false;
                if on {
                    self.start_remote();
                }
            }
            FromMenu::Tailscale { on } => {
                self.settings.remote_tailscale = on;
                self.settings.code_for_tailscale = on;
                self.allow_tailscale();
            }
            FromMenu::Address { to } => {
                self.settings.remote_by_name = to == "name";
                self.settings.code_for_tailscale = to == "tailscale";
            }
            FromMenu::Pair { on } => {
                self.stop_pairing();
                if on {
                    self.pairing = self.remote.as_ref().map(Remote::pair);
                }
            }
            FromMenu::Forget { id } => {
                self.settings.devices.retain(|d| d.id != id);
                if let Some(r) = &self.remote {
                    r.forget(&id);
                }
            }
        }
        self.settings.save();
        self.refresh_menu();
        false
    }

    fn refresh_menu(&self) {
        if !self.shell.menu_is_open() {
            return;
        }
        let (s, online) = (&self.settings, self.remote.as_ref().map(Remote::online).unwrap_or_default());
        let name = system::computer_name();
        let own = remote::net::adapters();
        let (nearby, tailscale) = (remote::net::nearby(&own), remote::net::tailscale(&own));
        let through = tailscale.filter(|_| s.remote_tailscale && s.code_for_tailscale);
        let (kind, address) = match (through, nearby) {
            (Some(t), _) => ("tailscale", Some(t.ip.to_string())),
            (_, Some(_)) if s.remote_by_name && !name.is_empty() => ("name", Some(format!("{name}.local"))),
            (_, n) => ("number", n.map(|a| a.ip.to_string())),
        };
        // Asking Windows takes a moment, so only while someone adds a phone.
        let public = self.pairing.is_some() && through.or(nearby).is_some_and(|a| a.is_public());
        let pair = self.pairing.as_ref().zip(self.remote.as_ref()).zip(address.as_ref()).and_then(|((d, r), a)| {
            let host = format!("http://{a}:{}/", r.port);
            let qr = qrcode::QrCode::new(format!("{host}#{}", d.secret())).ok()?;
            Some(serde_json::json!({ "host": host, "qr": qr.render::<qrcode::render::svg::Color>().min_dimensions(260, 260).build() }))
        });
        let state = serde_json::json!({
            "version": env!("CARGO_PKG_VERSION"), "zoom": s.zoom, "fullscreen": S::CAN_BE_A_WINDOW.then_some(s.fullscreen), "swap": s.swap_ab, "buttons": s.buttons, "vibrate": s.vibrate, "away": S::SEES_OTHERS.then_some(s.pause_away), "offline": self.offline, "report": self.report,
            "found": self.found, "update": self.update, "updatable": update::possible(), "autocheck": s.auto_check, "due": s.auto_check && now().abs_diff(s.checked) >= 86_400,
            "remote": { "on": self.remote.is_some(), "failed": self.remote_error, "address": kind, "tailscale": { "found": tailscale.is_some(), "on": s.remote_tailscale },
                "network": address.is_some(), "public": public, "reached": self.remote.as_ref().is_some_and(Remote::reached), "pair": pair, "pairing": self.pairing.is_some(),
                "phones": s.devices.iter().map(|d| serde_json::json!({ "id": d.id, "name": d.name, "online": online.contains(&d.id) })).collect::<Vec<_>>() },
        });
        self.shell.menu_script(&format!("window.menuState&&window.menuState({state})"));
    }
}

fn now() -> u64 {
    std::time::SystemTime::UNIX_EPOCH.elapsed().map_or(0, |d| d.as_secs())
}
