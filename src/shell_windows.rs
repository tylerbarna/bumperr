//! The window on Windows: WebView2, once for Plex's page and once for the menu.

use crate::{
    app::{App, Ev, Shell},
    assets, policy,
    settings::{self, Settings},
    system,
};
use tao::{
    dpi::{LogicalPosition, LogicalSize, PhysicalPosition},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    platform::windows::WindowExtWindows,
    window::{Fullscreen, Icon, Window, WindowBuilder},
};
use wry::{
    http::{Request, Response},
    NewWindowResponse, PageLoadEvent, PermissionResponse, Rect, WebContext, WebView, WebViewBuilder,
};

struct Views {
    window: Window,
    page: WebView,
    menu: Option<WebView>,
    context: WebContext,
    proxy: EventLoopProxy<Ev>,
}

pub fn run() {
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

    let p = proxy.clone();
    system::on_front_changed(move || {
        let _ = p.send_event(Ev::Front);
    });

    let _ = page.focus();
    let mut app = App::new(Views { window, page, menu: None, context, proxy }, settings);

    events.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                app.stop();
                *flow = ControlFlow::Exit;
            }
            Event::WindowEvent { event: WindowEvent::Focused(true), .. } => app.shell.focus(),
            Event::WindowEvent { event: WindowEvent::Resized(_), .. } => {
                if let Some(m) = &app.shell.menu {
                    let _ = m.set_bounds(menu_bounds(&app.shell.window));
                }
            }
            Event::UserEvent(e) => {
                if app.handle(e) {
                    *flow = ControlFlow::Exit;
                }
            }
            _ => {}
        }
    });
}

fn page_view<'a>(context: &'a mut WebContext, settings: &Settings, proxy: &EventLoopProxy<Ev>) -> WebViewBuilder<'a> {
    let (ipc, load) = (proxy.clone(), proxy.clone());
    let b = WebViewBuilder::new_with_web_context(context)
        .with_url(policy::HOME)
        .with_initialization_script_for_main_only(assets::page_script(&settings.for_page()), true)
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

fn tune(b: WebViewBuilder<'_>) -> WebViewBuilder<'_> {
    use wry::{ScrollBarStyle, WebViewBuilderExtWindows};
    b.with_additional_browser_args("--autoplay-policy=no-user-gesture-required --disable-features=msWebOOUI,msPdfOOUI")
        .with_browser_accelerator_keys(false)
        .with_default_context_menus(false)
        .with_scroll_bar_style(ScrollBarStyle::FluentOverlay)
}
fn menu_bounds(w: &Window) -> Rect {
    let s = w.inner_size().to_logical::<f64>(w.scale_factor());
    let width = (s.width * 0.5).clamp(380.0, 560.0).min(s.width);
    Rect { position: LogicalPosition::new(s.width - width, 0.0).into(), size: LogicalSize::new(width, s.height).into() }
}

impl Views {
    fn focus(&self) {
        let _ = self.menu.as_ref().unwrap_or(&self.page).focus();
    }
}

impl Shell for Views {
    const CAN_BE_A_WINDOW: bool = true;
    const SEES_OTHERS: bool = true;

    fn sender(&self) -> impl Fn(Ev) + Clone + Send + Sync + 'static {
        let p = self.proxy.clone();
        move |e| {
            let _ = p.send_event(e);
        }
    }
    fn page_script(&self, js: &str) {
        let _ = self.page.evaluate_script(js);
    }
    fn page_input(&self, method: &str, params: serde_json::Value) {
        system::cdp(&self.page, method, &params.to_string());
    }
    fn park_cursor(&self) {
        let s = self.window.inner_size();
        let _ = self.window.set_cursor_position(PhysicalPosition::new(s.width.saturating_sub(1), s.height / 2));
    }
    fn reload(&self) {
        let _ = self.page.load_url(policy::HOME);
    }
    fn zoom(&mut self, percent: u32) {
        let _ = self.page.zoom(f64::from(percent) / 100.0);
    }
    fn fullscreen(&self, on: bool) {
        self.window.set_fullscreen(on.then_some(Fullscreen::Borderless(None)));
    }
    fn is_covered(&self) -> bool {
        system::is_covered(self.window.hwnd())
    }
    fn bring_to_front(&self) {
        self.window.set_minimized(false);
        self.window.set_focus();
        self.focus();
    }
    fn menu_is_open(&self) -> bool {
        self.menu.is_some()
    }
    fn open_menu(&mut self) -> bool {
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
        }
        self.menu.is_some()
    }
    fn close_menu(&mut self) {
        self.menu = None;
        let _ = self.page.focus();
    }
    fn menu_script(&self, js: &str) {
        if let Some(m) = &self.menu {
            let _ = m.evaluate_script(js);
        }
    }
}
