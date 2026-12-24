//! The problem report: what it says, and the address that opens the project's
//! form on GitHub with it filled in. Nothing is sent from here: the person
//! reads it, adds to it and sends it.

use crate::settings::Settings;
use qrcode::{render::svg::Color, EcLevel, QrCode};

const FORM: &str = "https://github.com/tylerbarna/bumperr/issues/new?template=problem.yml";
/// A longer address makes a QR code that phones have trouble with.
const LONGEST: usize = 1200;

/// What the menu shows, field by field as in the form.
#[derive(serde::Serialize)]
pub struct Report {
    device: String,
    version: String,
    what: String,
    qr: String,
    #[serde(skip)]
    pub url: String,
}

impl Report {
    /// `engine` and `pads` come from the menu's browser, so they are checked.
    pub fn new(engine: &str, pads: &[String], s: &Settings, can_be_a_window: bool, problems: &[String]) -> Self {
        let mut pads: Vec<_> = pads.iter().filter_map(|p| clean(p)).take(3).collect();
        let mut problems = problems;
        loop {
            let r = Self::compose(engine, &pads, s, can_be_a_window, problems);
            if r.url.len() <= LONGEST {
                let qr = QrCode::with_error_correction_level(&r.url, EcLevel::L);
                return Self { qr: qr.map(|q| q.render::<Color>().build()).unwrap_or_default(), ..r };
            }
            // The oldest problem is the least useful part.
            match problems {
                [_, rest @ ..] => problems = rest,
                [] => drop(pads.pop()),
            }
        }
    }

    fn compose(engine: &str, pads: &[String], s: &Settings, can_be_a_window: bool, problems: &[String]) -> Self {
        let system = if cfg!(windows) { "Windows" } else { "Linux" };
        let pads = if pads.is_empty() { "controller not known".into() } else { pads.join(", ") };
        let on = |b| if b { "on" } else { "off" };
        let mut what = format!(
            "(Please write here what happened.)\n\nSize {}%, full screen {}, swap A and B {}, phone remote {}",
            s.zoom,
            on(s.fullscreen || !can_be_a_window),
            on(s.swap_ab),
            on(s.remote)
        );
        if !problems.is_empty() {
            what += &format!("\nLast problems:\n- {}", problems.join("\n- "));
        }
        let device = format!("{system}, {pads}");
        let version = format!("{} ({system}, {})", env!("CARGO_PKG_VERSION"), browser(engine));
        let url = format!("{FORM}&device={}&version={}&what={}", percent(&device), percent(&version), percent(&what));
        Self { device, version, what, url, qr: String::new() }
    }
}

/// Keeps the last few different problems, in memory only.
pub fn remember(problems: &mut Vec<String>, line: String) {
    if !problems.contains(&line) {
        problems.push(line);
        if problems.len() > 6 {
            problems.remove(0);
        }
    }
}

/// Makes text from a page or a controller safe to show and to put in a public
/// form. None if nothing is left, or if it could hold an address or a key.
pub fn clean(s: &str) -> Option<String> {
    let kept: String = s
        .chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .filter(|c| c.is_ascii_alphanumeric() || " .,:'()-".contains(*c))
        .collect();
    let kept = kept.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.contains("//") || s.contains('@') || kept.split(' ').any(private) {
        return None;
    }
    let short: String = kept.chars().take(80).collect();
    Some(short.trim_end().to_string()).filter(|s| !s.is_empty())
}

/// Names of servers, numeric addresses, and long keys.
fn private(word: &str) -> bool {
    let word = word.trim_matches(|c: char| !c.is_ascii_alphanumeric());
    let (host, port) = word.split_once(':').unwrap_or((word, ""));
    let port = port.len() > 1 && port.chars().all(|c| c.is_ascii_digit());
    let parts: Vec<_> = host.split('.').filter(|p| !p.is_empty()).collect();
    let name =
        parts.len() > 1 && parts.last().is_some_and(|p| p.len() > 1 && p.chars().all(|c| c.is_ascii_alphabetic()));
    let number = parts.len() == 4 && parts.iter().all(|p| p.parse::<u8>().is_ok());
    let hex = |p: &str| (1..=4).contains(&p.len()) && p.chars().all(|c| c.is_ascii_hexdigit());
    let device = word.contains("::") || word.split([':', '-']).filter(|p| hex(p)).count() >= 4;
    let key = word.len() >= 20 && word.chars().any(|c| c.is_ascii_digit());
    name || number || port || device || key
}

/// "Edg/143.0.0.0" as "Edge 143". Browsers send zeros for the rest.
fn browser(engine: &str) -> String {
    let number =
        |v: &str| v.len() <= 20 && v.split('.').all(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()));
    match engine.split_once('/') {
        Some((name @ ("Edg" | "Chrome"), v)) if number(v) => {
            format!("{} {}", if name == "Edg" { "Edge" } else { name }, v.trim_end_matches(".0"))
        }
        _ => "browser not known".into(),
    }
}

fn percent(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => char::from(b).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_harmless_text_is_kept() {
        assert_eq!(clean("stop did not work").as_deref(), Some("stop did not work"));
        assert_eq!(clean(" a\u{7}<b>\n\u{202e}  \"c\" é&d").as_deref(), Some("ab c d"));
        assert_eq!(clean(&"ab ".repeat(100)).unwrap().len(), 80);
        for name in [
            "Xbox 360 Controller (XInput STANDARD GAMEPAD)",
            "Microsoft X-Box 360 pad 0 (STANDARD GAMEPAD Vendor: 28de Product: 11ff)",
            "Nintendo Co., Ltd. Pro Controller",
        ] {
            assert_eq!(clean(name).as_deref(), Some(name));
        }
        for bad in [
            "",
            "\n<>",
            "see https://example.com/a",
            "me@example.com",
            "on 192.168.0.12:32400 now",
            "192.\u{1}168.0.12",
            "at my-server.local.",
            "x.abc123.plex.direct:32400",
            "tower:32400",
            "fe80::1c2:3",
            "aa:bb:cc:dd:ee:ff",
            "token a1b2c3d4e5f6a7b8c9d0",
        ] {
            assert_eq!(clean(bad), None, "{bad}");
        }
    }

    #[test]
    fn problems_never_pile_up() {
        let mut p = vec![];
        for i in [0, 0, 1, 2, 3, 4, 5, 6, 6, 7] {
            remember(&mut p, format!("problem {i}"));
        }
        assert_eq!(p.len(), 6);
        assert_eq!((p[0].as_str(), p[5].as_str()), ("problem 2", "problem 7"));
    }

    #[test]
    fn the_report_fits_and_opens_only_the_form() {
        let s = Settings { zoom: 125, remote: true, ..Settings::default() };
        let r = Report::new("Edg/143.0.0.0", &["Pad & co\n#1".into()], &s, true, &["stop did not work".into()]);
        assert!(r.device.ends_with(", Pad co 1"), "{}", r.device);
        assert!(
            r.version.starts_with(env!("CARGO_PKG_VERSION")) && r.version.ends_with(", Edge 143)"),
            "{}",
            r.version
        );
        assert!(r.what.contains("Size 125%, full screen on, swap A and B off, phone remote on"), "{}", r.what);
        assert!(r.what.ends_with("Last problems:\n- stop did not work"), "{}", r.what);
        assert!(
            r.url.contains("&what=%28Please%20write") && r.url.contains("125%25%2C") && r.url.contains("%0A-%20stop")
        );
        assert!(crate::policy::may_open_outside(&r.url) && r.qr.contains("<svg"));

        for bad in ["", "Edg/", "Edg/1..2", "Firefox/1", "Chrome/1&x=2", "Chrome/143.0.0.0 https://x.y"] {
            assert_eq!(browser(bad), "browser not known", "{bad}");
        }
        // As much of everything as there can be, with the longest encoding.
        let (pads, problems) = (vec!["(:".repeat(99); 9], vec!["(:".repeat(40); 6]);
        let r = Report::new(&format!("Chrome/{}", "9".repeat(20)), &pads, &s, true, &problems);
        assert!(r.url.len() <= LONGEST && !r.qr.is_empty());
    }
}
