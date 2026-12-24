#!/bin/sh
# Installs Bumperr for you only. No administrator rights are needed.
#   ./install.sh                  install or update
#   ./install.sh --remove         remove the app, keep your sign-in and settings
#   ./install.sh --remove --all   remove those too
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bin=$HOME/.local/bin
share=${XDG_DATA_HOME:-$HOME/.local/share}
entry=$share/applications/bumperr.desktop
icon=$share/icons/hicolor/256x256/apps/bumperr.png

if [ "${1:-}" = --remove ]; then
  rm -f "$bin/bumperr" "$entry" "$icon"
  if [ "${2:-}" = --all ]; then rm -rf "$share/Bumperr"; echo "Bumperr, your sign-in and its settings are removed."
  else echo "Bumperr is removed. Your sign-in and settings are still in $share/Bumperr."; fi
  exit
fi

mkdir -p "$bin" "$(dirname "$entry")" "$(dirname "$icon")"
# A new file swapped in, so an open copy keeps working until it is closed.
cp "$here/bumperr" "$bin/bumperr.new" && chmod 755 "$bin/bumperr.new" && mv -f "$bin/bumperr.new" "$bin/bumperr"
cp "$here/bumperr.png" "$icon"
sed "s|@BIN@|$bin/bumperr|; s|@ICON@|$icon|" "$here/bumperr.desktop" > "$entry"
chmod 755 "$entry"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$share/applications" || true
echo "Bumperr is installed. You find it in the applications menu, under Multimedia."

if ! "$bin/bumperr" --browser >/dev/null; then
  echo
  echo "Bumperr needs Google Chrome, which isn't installed yet."
  if command -v flatpak >/dev/null 2>&1; then
    printf 'Install it now from Flathub? [y/N] '
    read -r answer || answer=n
    case $answer in
      [yY]*) flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
             flatpak install --user -y flathub com.google.Chrome ;;
      *) echo "Install Google Chrome from your software center before you open Bumperr." ;;
    esac
  else
    echo "Install Google Chrome from your software center before you open Bumperr."
  fi
fi
