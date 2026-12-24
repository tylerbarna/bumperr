//! Bumperr: Plex's own web app in a full-screen
//! window, with controller support and a phone remote added.

#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod assets;
mod input;
mod policy;
mod remote;
mod settings;
mod system;

use input::FromPage;
use remote::{command::Command, crypto::Device, Event as RemoteEvent, Remote};
use serde::Deserialize;
use settings::Settings;
use tao::{
    dpi::{LogicalPosition, LogicalSize, PhysicalPosition},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Fullscreen, Icon, Window, WindowBuilder},
};
use wry::{
    http::{Request, Response},
    NewWindowResponse, PageLoadEvent, PermissionResponse, Rect, WebContext, WebView, WebViewBuilder,
};

enum Ev {
    Page { from: String, body: String },
    Menu(String),
    Remote(RemoteEvent),
    Loaded,
    LoadFailed,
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
    Zoom { to: u32 },
    Fullscreen { on: bool },
    Swap { on: bool },
    Remote { on: bool },
    Byname { on: bool },
    Pair { on: bool },
    Forget { id: String },
}

struct App {
    window: Window,
    page: WebView,
    menu: Option<WebView>,
    context: WebContext,
    settings: Settings,
    remote: Option<Remote>,
    remote_error: bool,
    pairing: Option<Device>,
    offline: bool,
    proxy: EventLoopProxy<Ev>,
}

fn main() {
    #[cfg(debug_assertions)]
    if std::env::var_os("BUMPERR_REMOTE_ONLY").is_some() {
        return remote_only();
    }
    if !system::first_instance() {
        return;
    }
    let settings = Settings::load();
    let events = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = events.create_proxy();
    let window = WindowBuilder::new()
        .with_title(system::TITLE)
        .with_window_icon(Icon::from_rgba(include_bytes!("../assets/icon-64.rgba").to_vec(), 64, 64).ok())
        .with_inner_size(LogicalSize::new(1280.0, 720.0))
        .with_background_color((16, 17, 21, 255))
        .with_fullscreen(settings.fullscreen.then_some(Fullscreen::Borderless(None)))
        .build(&events)
        .expect("could not open a window");

    // Cookies, the Plex sign-in and Plex's own settings are kept here.
    let mut context = WebContext::new(Some(settings::folder().join("Profile")));
    let page = match page_view(&mut context, &settings, &proxy).build(&window) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("WebView2 did not start: {e}");
            system::open_outside("https://developer.microsoft.com/microsoft-edge/webview2/consumer/");
            return;
        }
    };
    let _ = page.zoom(f64::from(settings.zoom) / 100.0);
    let p = proxy.clone();
    system::on_load_failed(&page, move || {
        let _ = p.send_event(Ev::LoadFailed);
    });

    let mut app = App {
        window,
        page,
        menu: None,
        context,
        settings,
        remote: None,
        remote_error: false,
        pairing: None,
        offline: false,
        proxy,
    };
    if app.settings.remote {
        app.start_remote();
    }
    let _ = app.page.focus();

    events.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                app.remote = None;
                *flow = ControlFlow::Exit;
            }
            Event::WindowEvent { event: WindowEvent::Focused(true), .. } => app.focus(),
            Event::WindowEvent { event: WindowEvent::Resized(_), .. } => {
                if let Some(m) = &app.menu {
                    let _ = m.set_bounds(menu_bounds(&app.window));
                }
            }
            Event::UserEvent(e) => {
                if app.handle(e) {
                    app.remote = None;
                    *flow = ControlFlow::Exit;
                }
            }
            _ => {}
        }
    });
}

/// For tests/remote.test.mjs, in debug builds: just the phone remote, driven
/// through standard input and output.
#[cfg(debug_assertions)]
fn remote_only() {
    let r = Remote::start(0, vec![], "test".into(), |e| match e {
        RemoteEvent::Command(c) => println!("{}", serde_json::to_string(&c).unwrap()),
        RemoteEvent::Paired(d) => println!("paired {} {}", d.id, d.name),
        RemoteEvent::Connected => println!("connected"),
        RemoteEvent::Gone => println!("gone"),
    })
    .unwrap();
    println!("port {}", r.port);
    for line in std::io::stdin().lines().map_while(Result::ok) {
        match line.split_once(' ').unwrap_or((&line, "")) {
            ("pair", _) => println!("secret {}", r.pair().secret()),
            ("forget", id) => r.forget(id),
            ("state", json) => r.set_state(json.into()),
            _ => {}
        }
    }
}

fn page_view<'a>(context: &'a mut WebContext, settings: &Settings, proxy: &EventLoopProxy<Ev>) -> WebViewBuilder<'a> {
    let (ipc, load) = (proxy.clone(), proxy.clone());
    let b = WebViewBuilder::new_with_web_context(context)
        .with_url(policy::HOME)
        .with_initialization_script_for_main_only(assets::page_script(settings.swap_ab), true)
        .with_ipc_handler(move |r: Request<String>| {
            let _ = ipc.send_event(Ev::Page { from: r.uri().to_string(), body: r.into_body() });
        })
        .with_navigation_handler(|url| {
            let ok = policy::is_allowed(&url);
            if !ok {
                system::open_outside(&url);
            }
            ok
        })
        .with_new_window_req_handler(|url, _| {
            if policy::is_allowed(&url) {
                return NewWindowResponse::Allow;
            }
            system::open_outside(&url);
            NewWindowResponse::Deny
        })
        .with_download_started_handler(|_, _| false)
        .with_permission_handler(|_| PermissionResponse::Deny)
        .with_on_page_load_handler(move |e, _| {
            if let PageLoadEvent::Finished = e {
                let _ = load.send_event(Ev::Loaded);
            }
        })
        .with_devtools(cfg!(debug_assertions))
        .with_background_color((16, 17, 21, 255));
    tune(b)
}

#[cfg(windows)]
fn tune(b: WebViewBuilder<'_>) -> WebViewBuilder<'_> {
    use wry::{ScrollBarStyle, WebViewBuilderExtWindows};
    b.with_additional_browser_args("--autoplay-policy=no-user-gesture-required --disable-features=msWebOOUI,msPdfOOUI")
        .with_browser_accelerator_keys(false)
        .with_default_context_menus(false)
        .with_scroll_bar_style(ScrollBarStyle::FluentOverlay)
}
#[cfg(not(windows))]
fn tune(b: WebViewBuilder<'_>) -> WebViewBuilder<'_> {
    b
}

fn menu_bounds(w: &Window) -> Rect {
    let s = w.inner_size().to_logical::<f64>(w.scale_factor());
    let width = (s.width * 0.5).clamp(380.0, 560.0).min(s.width);
    Rect { position: LogicalPosition::new(s.width - width, 0.0).into(), size: LogicalSize::new(width, s.height).into() }
}

impl App {
    fn handle(&mut self, e: Ev) -> bool {
        match e {
            Ev::Page { from, body } => self.on_page(&from, &body),
            Ev::Menu(body) => return self.on_menu(&body),
            Ev::Remote(e) => self.on_remote(e),
            Ev::Loaded => {
                if self.menu.is_some() {
                    self.tell_page(r#"{"c":"pause","on":true}"#);
                }
                if !self.settings.welcomed && self.menu.is_none() && !self.offline {
                    self.settings.welcomed = true;
                    self.settings.save();
                    self.open_menu();
                }
            }
            Ev::LoadFailed => {
                self.offline = true;
                self.open_menu();
                self.refresh_menu();
            }
        }
        false
    }

    fn focus(&self) {
        let _ = self.menu.as_ref().unwrap_or(&self.page).focus();
    }

    /// `json` always comes from our own serialiser or is a constant.
    fn tell_page(&self, json: &str) {
        let _ = self.page.evaluate_script(&format!("window.__bumperr&&window.__bumperr.command({json})"));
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
        match &m {
            FromPage::State(s) => {
                if let Some(r) = &self.remote {
                    let cut = |t: &str| t.chars().take(120).collect::<String>();
                    let s = input::State {
                        title: cut(&s.title),
                        sub: cut(&s.sub),
                        ..serde_json::from_value(serde_json::to_value(s).unwrap_or_default()).unwrap_or_default()
                    };
                    r.set_state(serde_json::to_string(&s).unwrap_or_default());
                }
            }
            // Out of the way, so the real mouse pointer doesn't sit on the picture.
            FromPage::Cursor { hidden: true } => {
                let s = self.window.inner_size();
                let _ = self.window.set_cursor_position(PhysicalPosition::new(s.width.saturating_sub(1), s.height / 2));
            }
            m => {
                if self.menu.is_none() {
                    for (method, params) in input::calls(m) {
                        system::cdp(&self.page, method, &params);
                    }
                }
            }
        }
    }

    fn on_remote(&mut self, e: RemoteEvent) {
        match e {
            RemoteEvent::Command(Command::Menu {}) => {
                if self.menu.is_some() {
                    self.close_menu()
                } else {
                    self.open_menu()
                }
            }
            RemoteEvent::Command(c) => {
                let json = serde_json::to_string(&c).unwrap_or_default();
                match &self.menu {
                    Some(m) => {
                        let _ = m.evaluate_script(&format!("window.menuCommand&&window.menuCommand({json})"));
                    }
                    None => self.tell_page(&json),
                }
            }
            RemoteEvent::Paired(d) => {
                self.pairing = None;
                self.settings.devices.push(d);
                self.settings.save();
                self.refresh_menu();
            }
            RemoteEvent::Connected | RemoteEvent::Gone => self.refresh_menu(),
        }
    }

    fn start_remote(&mut self) {
        let p = self.proxy.clone();
        let start = |port| {
            let p = p.clone();
            Remote::start(port, self.settings.devices.clone(), system::computer_name(), move |e| {
                let _ = p.send_event(Ev::Remote(e));
            })
        };
        self.remote = start(remote::PORT).ok();
        self.remote_error = self.remote.is_none();
    }

    fn open_menu(&mut self) {
        if self.menu.is_some() {
            return;
        }
        let p = self.proxy.clone();
        let b = WebViewBuilder::new_with_web_context(&mut self.context)
            .with_custom_protocol("bumperr".into(), |_, r| {
                let (status, kind, body) = match assets::menu(r.uri().path()) {
                    Some((k, b)) => (200, k, b),
                    None => (404, "text/plain", &b""[..]),
                };
                Response::builder()
                    .status(status)
                    .header("Content-Type", kind)
                    .header("Content-Security-Policy", assets::MENU_CSP)
                    .body(body.into())
                    .unwrap()
            })
            .with_url("bumperr://localhost/")
            .with_ipc_handler(move |r: Request<String>| {
                let _ = p.send_event(Ev::Menu(r.into_body()));
            })
            .with_navigation_handler(|url| {
                url.starts_with("bumperr://localhost/") || url.starts_with("http://bumperr.localhost/")
            })
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_devtools(cfg!(debug_assertions))
            .with_background_color((20, 22, 28, 255))
            .with_bounds(menu_bounds(&self.window));
        // The same browser options as the page, or WebView2 refuses to share.
        if let Ok(v) = tune(b).build_as_child(&self.window) {
            let _ = v.focus();
            self.menu = Some(v);
            self.tell_page(r#"{"c":"pause","on":true}"#);
        }
    }

    fn close_menu(&mut self) {
        self.menu = None;
        self.stop_pairing();
        self.tell_page(r#"{"c":"pause","on":false}"#);
        let _ = self.page.focus();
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
            FromMenu::Quit => return true,
            FromMenu::Reload => {
                self.offline = false;
                self.close_menu();
                let _ = self.page.load_url(policy::HOME);
                return false;
            }
            FromMenu::Home => {
                self.close_menu();
                self.tell_page(r#"{"c":"home","from":"menu"}"#);
                return false;
            }
            FromMenu::Search => {
                self.close_menu();
                self.tell_page(r#"{"c":"search","from":"menu"}"#);
                return false;
            }
            FromMenu::Pointer => {
                self.close_menu();
                self.tell_page(r#"{"c":"pointer","from":"menu"}"#);
                return false;
            }
            FromMenu::Zoom { to } => {
                self.settings.zoom = to.clamp(50, 250);
                let _ = self.page.zoom(f64::from(self.settings.zoom) / 100.0);
            }
            FromMenu::Fullscreen { on } => {
                self.settings.fullscreen = on;
                self.window.set_fullscreen(on.then_some(Fullscreen::Borderless(None)));
            }
            FromMenu::Swap { on } => {
                self.settings.swap_ab = on;
                self.tell_page(if on { r#"{"c":"config","swapAB":true}"# } else { r#"{"c":"config","swapAB":false}"# });
            }
            FromMenu::Remote { on } => {
                self.settings.remote = on;
                self.pairing = None;
                self.remote = None;
                self.remote_error = false;
                if on {
                    self.start_remote();
                }
            }
            FromMenu::Byname { on } => self.settings.remote_by_name = on,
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
        let Some(menu) = &self.menu else { return };
        let (s, online) = (&self.settings, self.remote.as_ref().map(Remote::online).unwrap_or_default());
        let name = system::computer_name();
        let address = match remote::local_address() {
            _ if s.remote_by_name && !name.is_empty() => Some(format!("{name}.local")),
            ip => ip.map(|i| i.to_string()),
        };
        let pair = self.pairing.as_ref().zip(self.remote.as_ref()).zip(address.as_ref()).and_then(|((d, r), a)| {
            let host = format!("http://{a}:{}/", r.port);
            let qr = qrcode::QrCode::new(format!("{host}#{}", d.secret())).ok()?;
            Some(serde_json::json!({ "host": host, "qr": qr.render::<qrcode::render::svg::Color>().min_dimensions(260, 260).build() }))
        });
        let state = serde_json::json!({
            "version": env!("CARGO_PKG_VERSION"), "zoom": s.zoom, "fullscreen": s.fullscreen, "swap": s.swap_ab, "offline": self.offline,
            "remote": { "on": self.remote.is_some(), "failed": self.remote_error, "byname": s.remote_by_name, "network": address.is_some(), "pair": pair, "pairing": self.pairing.is_some(),
                "phones": s.devices.iter().map(|d| serde_json::json!({ "id": d.id, "name": d.name, "online": online.contains(&d.id) })).collect::<Vec<_>>() },
        });
        let _ = menu.evaluate_script(&format!("window.menuState&&window.menuState({state})"));
    }
}
