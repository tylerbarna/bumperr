#!/bin/sh
# Builds dist/Bumperr-Linux-x86_64.tar.gz on macOS or Linux.
# Needs cargo-zigbuild, zig and Rust's x86_64-unknown-linux-musl target.
set -eu
cd "$(dirname "$0")/.."
target=x86_64-unknown-linux-musl
# Without this, the program contains the folder names of whoever built it.
cargo_home=${CARGO_HOME:-$HOME/.cargo}
export RUSTFLAGS="--remap-path-prefix=$PWD=. --remap-path-prefix=$cargo_home=cargo"
CARGO_TARGET_DIR=target/linux cargo zigbuild --release --locked --target $target
exe=target/linux/$target/release/bumperr
if LC_ALL=C grep -qa "$HOME" "$exe"; then echo "The program contains folder names of this computer." >&2; exit 1; fi
dir=target/linux/package/bumperr
rm -rf target/linux/package && mkdir -p "$dir" dist
cp "$exe" installer/linux/install.sh installer/linux/bumperr.desktop LICENSE THIRD_PARTY_NOTICES.md "$dir"
cp assets/icon-256.png "$dir/bumperr.png"
chmod 755 "$dir/bumperr" "$dir/install.sh"
# No names or numbers of the builder's account in the archive.
python3 - "$dir" dist/Bumperr-Linux-x86_64.tar.gz <<'PY'
import sys, tarfile
def plain(t): t.uid = t.gid = 0; t.uname = t.gname = ""; return t
with tarfile.open(sys.argv[2], "w:gz") as f: f.add(sys.argv[1], "bumperr", filter=plain)
PY
(cd dist && shasum -a 256 Bumperr-Setup.exe Bumperr-Linux-x86_64.tar.gz > SHA256SUMS.txt && cat SHA256SUMS.txt)
