//! The app's own settings. Plex's sign-in and settings are not here: they stay
//! in the browser profile next to this file.

use crate::remote::crypto::Device;
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::PathBuf};

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub fullscreen: bool,
    /// Size of everything on screen, in percent.
    pub zoom: u32,
    /// For controllers with A and B the other way round.
    pub swap_ab: bool,
    pub remote: bool,
    /// Use the handheld's name instead of its number in the pairing code.
    pub remote_by_name: bool,
    pub welcomed: bool,
    /// A phone whose key can't be read any more has to pair again; the rest stays.
    #[serde(deserialize_with = "readable")]
    pub devices: Vec<Device>,
}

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
            remote: false,
            remote_by_name: false,
            welcomed: false,
            devices: vec![],
        }
    }
}

pub fn folder() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
        .unwrap_or_else(std::env::temp_dir);
    // The tests use a folder of their own, never the user's.
    std::env::var_os("PFH_DATA").map(PathBuf::from).unwrap_or_else(|| base.join("PlexForHandhelds"))
}

impl Settings {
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
        s
    }

    /// Writes a new file and swaps it in, so a crash can't leave half a file.
    pub fn save(&self) {
        let dir = folder();
        let write = || -> std::io::Result<()> {
            fs::create_dir_all(&dir)?;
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
