//! What the page may ask the app to do: move, click, scroll, a few keys and
//! text, all inside its own page. Sent as real input through WebView2's
//! DevTools channel, because pages treat scripted clicks differently.

use serde::Deserialize;
use serde_json::{json, Value};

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
    /// Something the page engine tried and that didn't work, for a problem report.
    Problem {
        s: String,
    },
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
    /// Another program hides the window. The page can't know, so it can't say.
    #[serde(skip_deserializing)]
    pub covered: bool,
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
pub fn calls(m: &FromPage) -> Vec<(&'static str, Value)> {
    const MOUSE: &str = "Input.dispatchMouseEvent";
    const KEY: &str = "Input.dispatchKeyEvent";
    match m {
        FromPage::Mouse { k, x, y, dx, dy } if [x, y, dx, dy].iter().all(|v| v.is_finite() && v.abs() < 20_000.0) => {
            let button = match k {
                Mouse::Move => return vec![(MOUSE, json!({ "type": "mouseMoved", "x": x, "y": y }))],
                Mouse::Wheel => {
                    return vec![(MOUSE, json!({ "type": "mouseWheel", "x": x, "y": y, "deltaX": dx, "deltaY": dy }))]
                }
                Mouse::Click => "left",
                Mouse::Context => "right",
            };
            ["mousePressed", "mouseReleased"]
                .map(|t| (MOUSE, json!({ "type": t, "x": x, "y": y, "button": button, "clickCount": 1 })))
                .into()
        }
        FromPage::Key { key, mods } => {
            let Some((key, code, vk)) = KEYS.iter().find(|(k, ..)| k == key) else { return vec![] };
            // Shift only: no Ctrl or Alt combinations.
            let mods = if *mods == 8 { 8 } else { 0 };
            let text = match *key {
                "Enter" => Some("\r"),
                k if k.len() == 1 => Some(k),
                _ => None,
            };
            let event = |t: &str| json!({ "type": t, "key": key, "code": code, "windowsVirtualKeyCode": vk, "modifiers": mods });
            let mut down = event(if text.is_some() { "keyDown" } else { "rawKeyDown" });
            if let Some(t) = text {
                down["text"] = t.into();
            }
            vec![(KEY, down), (KEY, event("keyUp"))]
        }
        // As key presses, because PIN fields listen for keys rather than text.
        FromPage::Text { s } => s
            .chars()
            .filter(|c| !c.is_control())
            .take(200)
            .flat_map(|c| {
                [(KEY, json!({ "type": "keyDown", "key": c, "text": c })), (KEY, json!({ "type": "keyUp", "key": c }))]
            })
            .collect(),
        _ => vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn from(s: &str) -> Vec<(&'static str, Value)> {
        serde_json::from_str::<FromPage>(s).map(|m| calls(&m)).unwrap_or_default()
    }

    #[test]
    fn known_input_only() {
        assert_eq!(from(r#"{"t":"mouse","k":"click","x":5,"y":6}"#).len(), 2);
        assert_eq!(from(r#"{"t":"key","key":"Escape"}"#).len(), 2);
        assert!(from(r#"{"t":"key","key":"ArrowRight","mods":8}"#)[0].1["modifiers"] == 8);
        assert!(from(r#"{"t":"key","key":"Tab","mods":1}"#)[0].1["modifiers"] == 0, "no Alt+Tab");
        for bad in
            [r#"{"t":"key","key":"F12"}"#, r#"{"t":"mouse","k":"click","x":1e9,"y":0}"#, r#"{"t":"run","s":"x"}"#, "1"]
        {
            assert!(from(bad).is_empty(), "{bad}");
        }
        assert_eq!(from(r#"{"t":"text","s":"a\u0007b"}"#).len(), 4);
    }
}
