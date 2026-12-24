# Help with the project

## Report a problem

Open an issue and say:

- which handheld or PC, and which controller
- the version, shown at the bottom of the app's menu
- where in Plex you were, which button you pressed and what happened

Plex's version is helpful too: **Settings › General** in Plex. Please hide names, addresses and tokens in screenshots.

## Set up

You need [Rust](https://rustup.rs), [Node.js](https://nodejs.org) 22 or newer, and Google Chrome for the tests.

```bash
npm install
```

```bash
npm test
```

This runs the native tests, and then the page engine, the menu and the phone remote in a real browser with a pretend controller. To use Edge instead of Chrome, set `BROWSER_CHANNEL=msedge`.

To try the engine on the real Plex site, signed out:

```bash
node tests/live.mjs down,right,x,a,b
```

## Build the installer

**On Windows**, with the Visual Studio C++ tools, this makes a program you can run:

```bash
cargo build --release
```

**On macOS or Linux** you can build the complete Windows installer. Install `zig` and `makensis` (for example with Homebrew), then:

```bash
rustup target add x86_64-pc-windows-gnu
```

```bash
cargo install cargo-zigbuild
```

```bash
scripts/package.sh
```

The result is `dist/Plex-for-Handhelds-Setup.exe`.

## Change something

- **No Plex class names, ids or English texts** to find things. [How it works](docs/HOW_IT_WORKS.md) explains what to use instead. This is what keeps the app working after Plex updates.
- **Found a page structure that doesn't work?** Add it to `tests/mock.html` in a neutral form, with a test, and then fix it. Don't include titles, names or addresses from a real library.
- **New phone command?** Add it to the list in `src/remote/command.rs`, with limits on its values.
- Before you open a pull request: `cargo fmt`, `cargo clippy --all-targets -- -D warnings` and `npm test`.

## Try it on a handheld

A second profile keeps your own sign-in out of tests, and a debugging port lets you look inside. In a Command Prompt on the handheld:

```bat
set PFH_DATA=%TEMP%\pfh-test
set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333
"%LOCALAPPDATA%\Programs\PlexForHandhelds\plex-for-handhelds.exe"
```

Then open `edge://inspect` in Edge on the same device. Anyone who can reach that port controls the page, so close the app when you're done.

## Release

1. Change the version in `Cargo.toml` and `assets/app.rc`, and describe the changes in `CHANGELOG.md`.
2. Run `scripts/resources.sh`, `python3 scripts/notices.py`, `npm test` and `scripts/package.sh`.
3. Try the installer on a real device, over the previous version.
4. Upload the two files from `dist`.
