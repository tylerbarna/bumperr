#!/bin/sh
# Rebuilds assets/app.res (icon, version, manifest) after changing assets/app.rc.
set -eu
cd "$(dirname "$0")/../assets"
if command -v zig >/dev/null; then zig rc /fo app.res app.rc; else python3 -m ziglang rc /fo app.res app.rc; fi
