//! The few things that need Windows itself. Elsewhere they do nothing, so the
//! app can be built and tried on other systems.

pub const TITLE: &str = "Plex for Handhelds (Unofficial)";

#[cfg(windows)]
mod imp {
    use super::TITLE;
    use windows::{
        core::{w, HSTRING, PCWSTR},
        Win32::{
            Foundation::{GetLastError, ERROR_ALREADY_EXISTS},
            System::SystemInformation::{ComputerNamePhysicalDnsHostname, GetComputerNameExW},
            System::Threading::CreateMutexW,
            UI::{Shell::ShellExecuteW, WindowsAndMessaging::*},
        },
    };

    /// False if the app is already open. That window then comes to the front.
    pub fn first_instance() -> bool {
        unsafe {
            // Kept open until the program ends.
            let _ = CreateMutexW(None, false, w!("Local\\PlexForHandhelds"));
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
    pub fn first_instance() -> bool {
        true
    }
    pub fn open_outside(_: &str) {}
    pub fn computer_name() -> String {
        "handheld".into()
    }
    pub fn cdp(_: &wry::WebView, _: &str, _: &str) {}
    pub fn on_load_failed(_: &wry::WebView, _: impl Fn() + 'static) {}
}

pub use imp::*;
