//! What the page may ask the app to do: move, click, scroll, a few keys and
//! text, all inside its own page. Sent as real input through WebView2's
//! DevTools channel, because pages treat scripted clicks differently.

use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum FromPage {
    Mouse {
        k: Mouse,
        x: f64,
        y: f64,
        #[serde(default)]
        dx: f64,
        #[serde(default)]
        dy: f64,
    },
    Key {
        key: String,
        #[serde(default)]
        mods: u8,
    },
    Text {
        s: String,
    },
    Menu,
    Cursor {
        hidden: bool,
    },
    State(State),
}

#[derive(Debug, Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Mouse {
    Move,
    Click,
    Context,
    Wheel,
}

/// What the phone shows. Only these fields are passed on.
#[derive(Debug, Deserialize, serde::Serialize, Default)]
#[serde(default)]
pub struct State {
    pub player: bool,
    pub media: bool,
    pub playing: bool,
    pub title: String,
    pub sub: String,
    pub at: u32,
    pub of: u32,
    pub vol: u8,
    pub muted: bool,
    pub field: bool,
    pub secret: bool,
    pub pointer: bool,
}

const KEYS: [(&str, &str, i32); 13] = [
    ("Escape", "Escape", 27),
    ("Enter", "Enter", 13),
    ("Backspace", "Backspace", 8),
    ("ArrowLeft", "ArrowLeft", 37),
    ("ArrowUp", "ArrowUp", 38),
    ("ArrowRight", "ArrowRight", 39),
    ("ArrowDown", "ArrowDown", 40),
    (" ", "Space", 32),
    ("x", "KeyX", 88),
    ("/", "Slash", 191),
    ("[", "BracketLeft", 219),
    ("]", "BracketRight", 221),
    ("Tab", "Tab", 9),
];

/// Turns a request into DevTools calls (method and parameters).
pub fn calls(m: &FromPage) -> Vec<(&'static str, String)> {
    let mouse = |kind: &str, x: f64, y: f64, extra: serde_json::Value| {
        let mut p = serde_json::json!({ "type": kind, "x": x, "y": y });
        p.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        ("Input.dispatchMouseEvent", p.to_string())
    };
    match m {
        FromPage::Mouse { k, x, y, dx, dy } if [x, y, dx, dy].iter().all(|v| v.is_finite() && v.abs() < 20_000.0) => {
            match k {
                Mouse::Move => vec![mouse("mouseMoved", *x, *y, serde_json::json!({}))],
                Mouse::Wheel => vec![mouse("mouseWheel", *x, *y, serde_json::json!({ "deltaX": dx, "deltaY": dy }))],
                Mouse::Click | Mouse::Context => {
                    let b = serde_json::json!({ "button": if *k == Mouse::Click { "left" } else { "right" }, "clickCount": 1 });
                    vec![mouse("mousePressed", *x, *y, b.clone()), mouse("mouseReleased", *x, *y, b)]
                }
            }
        }
        FromPage::Key { key, mods } => {
            let Some((k, code, vk)) = KEYS.iter().find(|(k, ..)| k == key) else { return vec![] };
            // Shift only: no Ctrl or Alt combinations.
            let mods = if *mods == 8 { 8 } else { 0 };
            let text = match *k {
                "Enter" => Some("\r"),
                k if k.len() == 1 => Some(k),
                _ => None,
            };
            let mut down = serde_json::json!({ "type": if text.is_some() { "keyDown" } else { "rawKeyDown" }, "key": k, "code": code, "windowsVirtualKeyCode": vk, "modifiers": mods });
            if let Some(t) = text {
                down["text"] = t.into();
            }
            let up = serde_json::json!({ "type": "keyUp", "key": k, "code": code, "windowsVirtualKeyCode": vk, "modifiers": mods });
            vec![("Input.dispatchKeyEvent", down.to_string()), ("Input.dispatchKeyEvent", up.to_string())]
        }
        // As key presses, because PIN fields listen for keys rather than text.
        FromPage::Text { s } => s
            .chars()
            .filter(|c| !c.is_control())
            .take(200)
            .flat_map(|c| {
                let c = c.to_string();
                [
                    (
                        "Input.dispatchKeyEvent",
                        serde_json::json!({ "type": "keyDown", "key": c, "text": c }).to_string(),
                    ),
                    ("Input.dispatchKeyEvent", serde_json::json!({ "type": "keyUp", "key": c }).to_string()),
                ]
            })
            .collect(),
        _ => vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn from(s: &str) -> Vec<(&'static str, String)> {
        serde_json::from_str::<FromPage>(s).map(|m| calls(&m)).unwrap_or_default()
    }

    #[test]
    fn known_input_only() {
        assert_eq!(from(r#"{"t":"mouse","k":"click","x":5,"y":6}"#).len(), 2);
        assert_eq!(from(r#"{"t":"key","key":"Escape"}"#).len(), 2);
        assert!(from(r#"{"t":"key","key":"ArrowRight","mods":8}"#)[0].1.contains("\"modifiers\":8"));
        assert!(from(r#"{"t":"key","key":"Tab","mods":1}"#)[0].1.contains("\"modifiers\":0"), "no Alt+Tab");
        for bad in
            [r#"{"t":"key","key":"F12"}"#, r#"{"t":"mouse","k":"click","x":1e9,"y":0}"#, r#"{"t":"run","s":"x"}"#, "1"]
        {
            assert!(from(bad).is_empty(), "{bad}");
        }
        assert_eq!(from(r#"{"t":"text","s":"a\u0007b"}"#).len(), 4);
    }
}
