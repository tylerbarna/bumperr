//! Which addresses may load inside the app. Everything else opens in the
//! normal browser, or not at all.

use wry::http::Uri;

pub const HOME: &str = "https://app.plex.tv/desktop/";

/// Pages Plex offers for signing in.
const SIGN_IN: [&str; 3] = ["accounts.google.com", "appleid.apple.com", "www.facebook.com"];

fn https_host(url: &str) -> Option<String> {
    let uri: Uri = url.parse().ok()?;
    if uri.scheme_str() != Some("https") || uri.authority()?.as_str().contains('@') {
        return None;
    }
    if !matches!(uri.port_u16(), None | Some(443)) {
        return None;
    }
    Some(uri.host()?.to_ascii_lowercase())
}

/// May this page load in the main view, and ask for input inside itself?
pub fn is_allowed(url: &str) -> bool {
    https_host(url).is_some_and(|h| h == "plex.tv" || h.ends_with(".plex.tv") || SIGN_IN.contains(&h.as_str()))
}

/// Ordinary web links may open in the normal browser. No other kinds of link.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn may_open_outside(url: &str) -> bool {
    https_host(url).is_some() && url.len() < 2000 && !url.chars().any(|c| c.is_control() || c == '"' || c == ' ')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plex_and_its_sign_in_pages() {
        for ok in
            [HOME, "https://app.plex.tv/auth#?x=1", "https://plex.tv/link", "https://accounts.google.com/o/oauth2"]
        {
            assert!(is_allowed(ok), "{ok}");
        }
        for bad in [
            "http://app.plex.tv/desktop",
            "https://app.plex.tv.evil.com/",
            "https://evilplex.tv/",
            "https://app.plex.tv@evil.com/",
            "https://app.plex.tv:8443/",
            "file:///C:/Windows/win.ini",
            "javascript:alert(1)",
            "https://google.com/",
            "",
            "data:text/html,x",
        ] {
            assert!(!is_allowed(bad), "{bad}");
        }
    }

    #[test]
    fn outside_links_are_plain_https() {
        assert!(may_open_outside("https://example.com/a?b=c"));
        for bad in
            ["file:///C:/x.exe", "ms-settings:", "https://example.com/\" & calc", "C:\\x.exe", "http://example.com"]
        {
            assert!(!may_open_outside(bad), "{bad}");
        }
    }
}
