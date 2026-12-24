//! Bumperr: Plex's own web app in a full-screen
//! window, with controller support and a phone remote added.

#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod app;
mod assets;
mod input;
mod policy;
mod remote;
mod settings;
#[cfg(not(windows))]
#[path = "shell_linux.rs"]
mod shell;
#[cfg(windows)]
#[path = "shell_windows.rs"]
mod shell;
mod system;
mod update;

fn main() {
    #[cfg(debug_assertions)]
    if let Ok(name) = std::env::var("BUMPERR_REMOTE_ONLY") {
        return remote_only(name);
    }
    // For the installer: which browser would be used, if any.
    #[cfg(not(windows))]
    if std::env::args().nth(1).as_deref() == Some("--browser") {
        std::process::exit(shell::print_browser());
    }
    if system::first_instance() {
        shell::run();
    }
}

/// For tests/remote.test.mjs, in debug builds: just the phone remote, driven
/// through standard input and output. It stops when the input ends.
#[cfg(debug_assertions)]
fn remote_only(name: String) {
    use remote::{Event as RemoteEvent, Remote};
    let r = Remote::start(0, vec![], name, |e| match e {
        RemoteEvent::Command(c) => println!("{}", serde_json::to_string(&c).unwrap()),
        RemoteEvent::Paired(d) => println!("paired {} {}", d.id, d.name),
        RemoteEvent::Connected => println!("connected"),
        RemoteEvent::Gone => println!("gone"),
        RemoteEvent::Reached => println!("reached"),
    })
    .unwrap();
    println!("port {}", r.port);
    for line in std::io::stdin().lines().map_while(Result::ok) {
        match line.split_once(' ').unwrap_or((&line, "")) {
            ("pair", _) => println!("secret {}", r.pair().secret()),
            ("forget", id) => r.forget(id),
            ("tailscale", on) => r.allow_tailscale(on == "on"),
            ("state", json) => r.set_state(json.into()),
            _ => {}
        }
    }
}
