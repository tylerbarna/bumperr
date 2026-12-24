#!/bin/sh
# Builds dist/Bumperr-Setup.exe on macOS or Linux.
# Needs cargo-zigbuild, zig, makensis and Rust's x86_64-pc-windows-gnu target.
set -eu
export LC_ALL=en_US.UTF-8 # makensis crashes on macOS without a UTF-8 locale
cd "$(dirname "$0")/.."
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
# The icon and version details have to say the same version.
grep -q "\"$version\\\\0\"" assets/app.rc || { echo "assets/app.rc has another version than Cargo.toml: change it, then run scripts/resources.sh" >&2; exit 1; }
# Without this, the program contains the folder names of whoever built it.
cargo_home=${CARGO_HOME:-$HOME/.cargo}
export RUSTFLAGS="--remap-path-prefix=$PWD=. --remap-path-prefix=$cargo_home=cargo"
CARGO_TARGET_DIR=target/win cargo zigbuild --release --locked --target x86_64-pc-windows-gnu
exe=$PWD/target/win/x86_64-pc-windows-gnu/release/bumperr.exe
if LC_ALL=C grep -qa "$HOME" "$exe"; then echo "The program contains folder names of this computer." >&2; exit 1; fi
# Microsoft's small loader for WebView2. The program doesn't start without it.
loader=$(ls -t target/win/x86_64-pc-windows-gnu/release/build/webview2-com-sys-*/out/x64/WebView2Loader.dll | head -1)
mkdir -p dist
makensis -V2 -DVERSION="$version" -DEXE="$exe" -DLOADER="$PWD/$loader" -DOUT="$PWD/dist/Bumperr-Setup.exe" installer/installer.nsi
(cd dist && shasum -a 256 Bumperr-Setup.exe > SHA256SUMS.txt && cat SHA256SUMS.txt)
