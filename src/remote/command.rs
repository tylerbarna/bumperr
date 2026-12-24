//! The only things a phone can ask for. Anything else is dropped here, before
//! it gets near the web page.

use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(tag = "c", rename_all = "lowercase", deny_unknown_fields)]
pub enum Command {
    Up {
        #[serde(default)]
        r: bool,
    },
    Down {
        #[serde(default)]
        r: bool,
    },
    Left {
        #[serde(default)]
        r: bool,
    },
    Right {
        #[serde(default)]
        r: bool,
    },
    Ok {},
    Back {},
    Home {},
    Info {},
    PlayItem {},
    Search {},
    TabPrev {},
    TabNext {},
    PlayPause {},
    Fwd {},
    Rew {},
    Next {},
    Prev {},
    Stop {},
    VolUp {},
    VolDown {},
    Mute {},
    SeekTo {
        to: f64,
    },
    Move {
        dx: f64,
        dy: f64,
    },
    Click {},
    Wheel {
        dy: f64,
    },
    Text {
        s: String,
    },
    Enter {},
    Erase {},
    /// The app's own menu.
    Menu {},
}

impl Command {
    pub fn parse(raw: &[u8]) -> Option<Self> {
        let mut c: Self = serde_json::from_slice(raw).ok()?;
        match &mut c {
            Self::Move { dx, dy } => {
                *dx = dx.clamp(-200.0, 200.0);
                *dy = dy.clamp(-200.0, 200.0);
            }
            Self::Wheel { dy } => *dy = dy.clamp(-600.0, 600.0),
            Self::SeekTo { to } if !(0.0..1e6).contains(to) => return None,
            Self::Text { s } => {
                *s = s.chars().filter(|c| !c.is_control()).take(200).collect();
                if s.is_empty() {
                    return None;
                }
            }
            _ => {}
        }
        Some(c)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fixed_list() {
        assert_eq!(Command::parse(br#"{"c":"up","r":true}"#), Some(Command::Up { r: true }));
        assert_eq!(Command::parse(br#"{"c":"move","dx":9999,"dy":1}"#), Some(Command::Move { dx: 200.0, dy: 1.0 }));
        assert_eq!(Command::parse(b"{\"c\":\"text\",\"s\":\"a\\nb\"}"), Some(Command::Text { s: "ab".into() }));
        for bad in [
            r#"{"c":"eval","s":"x"}"#,
            r#"{"c":"config","swapAB":true}"#,
            r#"{"c":"up","x":1}"#,
            r#"{"c":"seekto","to":-1}"#,
            r#"{"c":"text","s":""}"#,
            "[]",
            "",
        ] {
            assert_eq!(Command::parse(bad.as_bytes()), None, "{bad}");
        }
    }
}
