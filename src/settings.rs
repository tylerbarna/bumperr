//! The app's own settings. Plex's sign-in and settings are not here: they stay
//! in the browser profile next to this file.

use crate::remote::crypto::Device;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, io::Write, path::PathBuf};

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub fullscreen: bool,
    /// Size of everything on screen, in percent.
    pub zoom: u32,
    /// For controllers with A and B the other way round.
    pub swap_ab: bool,
    /// What the user changed: a button, and what it does instead.
    pub buttons: BTreeMap<String, String>,
    pub vibrate: bool,
    /// Pause a video when another program comes to the front and covers it.
    pub pause_away: bool,
    pub remote: bool,
    /// Use the handheld's name instead of its number in the pairing code.
    pub remote_by_name: bool,
    /// Let phones connect through Tailscale. Off unless someone turns it on.
    pub remote_tailscale: bool,
    /// Use the number in Tailscale in the pairing code.
    pub code_for_tailscale: bool,
    /// Look for a new version once a day. Off unless someone turns it on.
    pub auto_check: bool,
    /// When that was last done, in seconds since 1970.
    pub checked: u64,
    pub welcomed: bool,
    /// A phone whose key can't be read any more has to pair again; the rest stays.
    #[serde(deserialize_with = "readable")]
    pub devices: Vec<Device>,
}

/// A, B, Menu and the D-pad stay as they are, so nobody can lock themselves out.
const CUSTOM: [&str; 9] = ["x", "y", "lb", "rb", "lt", "rt", "view", "l3", "r3"];
const MORE: [&str; 6] = ["playpause", "stop", "mute", "volup", "voldown", "none"];

fn readable<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<Device>, D::Error> {
    let all = Vec::<serde_json::Value>::deserialize(d)?;
    Ok(all.into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect())
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            fullscreen: true,
            zoom: 100,
            swap_ab: false,
            buttons: BTreeMap::new(),
            vibrate: false,
            pause_away: true,
            remote: false,
            remote_by_name: false,
            remote_tailscale: false,
            code_for_tailscale: false,
            auto_check: false,
            checked: 0,
            welcomed: false,
            devices: vec![],
        }
    }
}

/// Where this user's programs keep their data.
pub fn data_home() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .or_else(|| std::env::var_os("XDG_DATA_HOME").filter(|p| std::path::Path::new(p).is_absolute()))
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
        .unwrap_or_else(std::env::temp_dir)
}

pub fn folder() -> PathBuf {
    // The tests use a folder of their own, never the user's.
    std::env::var_os("BUMPERR_DATA").map(PathBuf::from).unwrap_or_else(|| data_home().join("Bumperr"))
}

/// Creates a folder that other users of the device can't look into.
pub fn private_folder(dir: &std::path::Path) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    #[cfg(unix)]
    fs::set_permissions(dir, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    Ok(())
}

impl Settings {
    pub fn set_button(&mut self, from: String, to: String) {
        if from == to {
            self.buttons.remove(&from);
        } else {
            self.buttons.insert(from, to);
            self.keep_known_buttons();
        }
    }
    fn keep_known_buttons(&mut self) {
        self.buttons.retain(|from, to| CUSTOM.contains(&&**from) && (CUSTOM.contains(&&**to) || MORE.contains(&&**to)));
    }

    /// What the page needs to know, as the `config` command.
    pub fn for_page(&self) -> String {
        serde_json::json!({ "c": "config", "swapAB": self.swap_ab, "vibrate": self.vibrate, "buttons": self.buttons })
            .to_string()
    }

    pub fn load() -> Self {
        let file = folder().join("settings.json");
        let Ok(text) = fs::read_to_string(&file) else { return Self::default() };
        let mut s: Self = serde_json::from_str(&text).unwrap_or_else(|_| {
            // Keep a damaged file for a look, and carry on with the defaults.
            let _ = fs::rename(&file, folder().join("settings.damaged.json"));
            Self::default()
        });
        s.zoom = s.zoom.clamp(50, 250);
        s.devices.truncate(20);
        s.keep_known_buttons();
        s
    }

    /// Writes a new file and swaps it in, so a crash can't leave half a file.
    pub fn save(&self) {
        let dir = folder();
        let write = || -> std::io::Result<()> {
            private_folder(&dir)?;
            let part = dir.join("settings.json.new");
            let mut f = fs::File::create(&part)?;
            f.write_all(&serde_json::to_vec_pretty(self)?)?;
            f.sync_all()?;
            fs::rename(&part, dir.join("settings.json"))
        };
        if let Err(e) = write() {
            eprintln!("could not save the settings: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_buttons() {
        let mut s = Settings::default();
        for (from, to) in
            [("x", "mute"), ("y", "lb"), ("a", "none"), ("menu", "x"), ("lb", "a"), ("rb", "'});alert(1)//")]
        {
            s.set_button(from.into(), to.into());
        }
        assert_eq!(s.for_page(), r#"{"buttons":{"x":"mute","y":"lb"},"c":"config","swapAB":false,"vibrate":false}"#);
        s.set_button("x".into(), "x".into());
        assert_eq!(s.buttons.len(), 1);
    }
}
