//! The few things each system does in its own way.

/// Left, top, right and bottom.
#[cfg(any(windows, test))]
type Edges = [i32; 4];

/// Whether a window over ours hides at least half of it. One on another screen,
/// or next to ours, doesn't.
#[cfg(any(windows, test))]
fn covers(over: Edges, ours: Edges) -> bool {
    let area = |[l, t, r, b]: Edges| i64::from((r - l).max(0)) * i64::from((b - t).max(0));
    let shared = [over[0].max(ours[0]), over[1].max(ours[1]), over[2].min(ours[2]), over[3].min(ours[3])];
    area(shared) * 2 >= area(ours)
}

#[cfg(windows)]
pub const TITLE: &str = "Bumperr for Plex (Unofficial)";

#[cfg(windows)]
mod imp {
    use super::TITLE;
    use std::{
        os::windows::process::CommandExt,
        process::{Command, Stdio},
        sync::{
            atomic::{AtomicBool, Ordering},
            OnceLock,
        },
        time::Duration,
    };
    use windows::{
        core::{w, HSTRING, PCWSTR},
        Win32::{
            Foundation::{GetLastError, ERROR_ALREADY_EXISTS, HWND, RECT},
            System::SystemInformation::{ComputerNamePhysicalDnsHostname, GetComputerNameExW, GetSystemDirectoryW},
            System::Threading::{CreateMutexW, GetCurrentProcessId, CREATE_NO_WINDOW},
            UI::{Accessibility::*, Shell::ShellExecuteW, WindowsAndMessaging::*},
        },
    };

    /// False if the app is already open. That window then comes to the front.
    pub fn first_instance() -> bool {
        unsafe {
            // Kept open until the program ends.
            let _ = CreateMutexW(None, false, w!("Local\\Bumperr"));
            if GetLastError() != ERROR_ALREADY_EXISTS {
                return true;
            }
            if let Ok(h) = FindWindowW(PCWSTR::null(), &HSTRING::from(TITLE)) {
                if IsIconic(h).as_bool() {
                    let _ = ShowWindow(h, SW_RESTORE);
                }
                let _ = SetForegroundWindow(h);
            }
            false
        }
    }
    pub fn open_outside(url: &str) {
        if crate::policy::may_open_outside(url) {
            unsafe {
                ShellExecuteW(None, w!("open"), &HSTRING::from(url), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL);
            }
        }
    }
    pub fn open_network_settings() {
        unsafe {
            ShellExecuteW(None, w!("open"), w!("ms-settings:network"), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL);
        }
    }
    /// The curl that is part of Windows, never one found elsewhere.
    pub fn curl() -> Command {
        let mut buf = [0u16; 260];
        let n = unsafe { GetSystemDirectoryW(Some(&mut buf)) } as usize;
        let folder = String::from_utf16_lossy(buf.get(..n).unwrap_or_default());
        let mut c = Command::new(format!("{folder}\\curl.exe"));
        c.stdin(Stdio::null()).creation_flags(CREATE_NO_WINDOW.0);
        c
    }
    pub fn computer_name() -> String {
        let mut buf = [0u16; 256];
        let mut n = buf.len() as u32;
        unsafe {
            GetComputerNameExW(ComputerNamePhysicalDnsHostname, Some(windows::core::PWSTR(buf.as_mut_ptr())), &mut n)
        }
        .map(|_| String::from_utf16_lossy(&buf[..n as usize]))
        .unwrap_or_default()
    }
    pub fn cdp(view: &wry::WebView, method: &str, params: &str) {
        use wry::WebViewExtWindows;
        unsafe {
            let _ = view.webview().CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params), None);
        }
    }
    /// Whether another program is in use and hides our window.
    pub fn is_covered(ours: isize) -> bool {
        let edges = |h: HWND| {
            let mut r = RECT::default();
            unsafe { GetWindowRect(h, &mut r) }.is_ok().then_some([r.left, r.top, r.right, r.bottom])
        };
        let ours = HWND(ours as _);
        unsafe {
            if IsIconic(ours).as_bool() {
                return true;
            }
            let front = GetForegroundWindow();
            let mut owner = 0;
            GetWindowThreadProcessId(front, Some(&mut owner));
            // The page and the menu belong to our own window.
            if owner == GetCurrentProcessId() {
                return false;
            }
            // Nobody has it, as on the lock screen.
            if front.is_invalid() {
                return true;
            }
            // The desktop is one window behind all others, as large as all screens.
            let mut name = [0u16; 16];
            let n = GetClassNameW(front, &mut name) as usize;
            let desktop = matches!(&*String::from_utf16_lossy(&name[..n]), "Progman" | "WorkerW");
            !desktop && edges(front).zip(edges(ours)).is_some_and(|(f, o)| super::covers(f, o))
        }
    }
    /// Calls back a second after another window came to the front, so one that
    /// is gone again by then can be ignored. The window's own focus events don't
    /// help: the page inside has the focus, not the window.
    /// For the thread with the window, once.
    pub fn on_front_changed(f: impl Fn() + Send + Sync + 'static) {
        static CALL: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();
        static WAITING: AtomicBool = AtomicBool::new(false);
        unsafe extern "system" fn changed(_: HWINEVENTHOOK, _: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) {
            if WAITING.swap(true, Ordering::SeqCst) {
                return;
            }
            std::thread::spawn(|| {
                std::thread::sleep(Duration::from_secs(1));
                WAITING.store(false, Ordering::SeqCst);
                if let Some(f) = CALL.get() {
                    f();
                }
            });
        }
        if CALL.set(Box::new(f)).is_ok() {
            let front = EVENT_SYSTEM_FOREGROUND;
            // Windows ends this with the program.
            unsafe { SetWinEventHook(front, front, None, Some(changed), 0, 0, WINEVENT_OUTOFCONTEXT) };
        }
    }
    /// Calls back when a page couldn't be loaded, for example without Wi-Fi.
    pub fn on_load_failed(view: &wry::WebView, f: impl Fn() + 'static) {
        use webview2_com::{
            Microsoft::Web::WebView2::Win32::COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED,
            NavigationCompletedEventHandler,
        };
        use wry::WebViewExtWindows;
        let mut token = 0;
        let handler = NavigationCompletedEventHandler::create(Box::new(move |_, args| {
            if let Some(a) = args {
                let (mut ok, mut why) = (windows::core::BOOL(1), Default::default());
                unsafe {
                    a.IsSuccess(&mut ok)?;
                    a.WebErrorStatus(&mut why)?;
                }
                if !ok.as_bool() && why != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED {
                    f();
                }
            }
            Ok(())
        }));
        unsafe {
            let _ = view.webview().add_NavigationCompleted(&handler, &mut token);
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use std::{
        fs::File,
        process::{Command, Stdio},
    };

    /// False if the app is already open.
    pub fn first_instance() -> bool {
        let dir = crate::settings::folder();
        let _ = crate::settings::private_folder(&dir);
        let Ok(f) = File::create(dir.join("open.lock")) else { return true };
        let first = !matches!(f.try_lock(), Err(std::fs::TryLockError::WouldBlock));
        // Kept locked until the program ends.
        std::mem::forget(f);
        first
    }
    fn quiet(program: &str) -> Command {
        let mut c = Command::new(program);
        c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        c
    }
    /// One of the system's own programs. Steam's libraries, which it gives to
    /// everything it starts, don't always fit them.
    pub fn tool(program: &str) -> Command {
        let mut c = quiet(program);
        c.env_remove("LD_LIBRARY_PATH").env_remove("LD_PRELOAD");
        c
    }
    pub fn curl() -> Command {
        tool("curl")
    }
    fn quietly(program: &str, args: &[&str]) -> bool {
        quiet(program)
            .args(args)
            .spawn()
            .map(|mut c| {
                std::thread::spawn(move || c.wait());
            })
            .is_ok()
    }
    pub fn open_outside(url: &str) {
        if crate::policy::may_open_outside(url) {
            quietly(if cfg!(target_os = "macos") { "open" } else { "xdg-open" }, &[url]);
        }
    }
    /// Only Windows sorts networks into public and private ones.
    pub fn open_network_settings() {}
    pub fn computer_name() -> String {
        std::fs::read_to_string("/proc/sys/kernel/hostname").map(|s| s.trim().to_string()).unwrap_or_default()
    }
    /// Says what is wrong in a window, because games are started without a terminal.
    pub fn complain(text: &str) {
        eprintln!("{text}");
        let _ = quietly("kdialog", &["--title", "Bumperr", "--error", text])
            || quietly("zenity", &["--error", "--title=Bumperr", "--no-markup", "--text", text]);
    }
}

pub use imp::*;

#[cfg(test)]
mod tests {
    use super::covers;

    #[test]
    fn only_what_really_covers() {
        let (ours, second) = ([0, 0, 1920, 1080], [1920, 0, 3840, 1080]);
        assert!(covers(ours, ours));
        // Maximised windows reach a little over the edge.
        assert!(covers([-8, -8, 1928, 1088], ours));
        assert!(covers([200, 100, 1700, 1000], ours), "a large window in the middle");
        assert!(!covers(second, ours), "on the other screen");
        assert!(!covers([-1920, 0, 0, 1080], ours), "on a screen to the left");
        assert!(!covers([700, 400, 1200, 700], ours), "a small question");
        assert!(!covers([960, 0, 1920, 1080], [0, 0, 960, 1080]), "side by side");
        assert!(covers(ours, [100, 100, 900, 600]), "ours is small and behind it");
    }
}
