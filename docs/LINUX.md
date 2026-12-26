# Bumperr on Linux (experimental)

For the Steam Deck and other Linux handhelds and PCs with an Intel or AMD processor.

**Experimental** means: it was tried on Debian, with Google Chrome from Flathub and a simulated Xbox controller. Browsing, playing, pausing, seeking, the menu, changing the size, staying signed in and starting without internet all worked. Nobody has tried it on a real Steam Deck, in Steam's Gaming Mode or with a real phone yet. [Tell us how it goes](https://github.com/tylerbarna/bumperr/issues).

## What you need

**Google Chrome.** Bumperr opens Plex in Chrome, in a profile of its own, so your normal Chrome stays as it is. On a Steam Deck, get Chrome from Discover in Desktop Mode. Google's terms for Chrome apply.

Microsoft Edge, Brave and Chromium also work, but Edge may ignore the **Size** setting. Chromium from Ubuntu's Snap store doesn't work.

## Install

1. On a Steam Deck, press the Steam button and choose **Power › Switch to Desktop**.
2. Download **[Bumperr-Linux-x86_64.tar.gz](https://github.com/tylerbarna/bumperr/releases/latest/download/Bumperr-Linux-x86_64.tar.gz)** and extract it: right-click the file and choose **Extract**.
3. Open the new `bumperr` folder, right-click an empty spot, open a terminal there and run:

```bash
./install.sh
```

It installs Bumperr only for you, without a password, and offers to install Chrome if it's missing. SteamOS updates don't remove it.

## Add it to Steam's Gaming Mode

1. In Desktop Mode, find **Bumperr** in the applications menu, under Multimedia.
2. Right-click it and choose **Add to Steam**. If that isn't there, open Steam and choose **Games › Add a Non-Steam Game to My Library**.
3. Go back to Gaming Mode. Bumperr is in your library under **Non-Steam**.
4. In its controller settings, choose a **Gamepad** layout. With a mouse or keyboard layout, Bumperr can't see the buttons.

## Use it

The [buttons, the menu and signing in](GUIDE.md#sign-in-to-plex) are the same as on Windows, with these differences:

- Bumperr is always full screen. The menu covers the page while it's open, and a video goes on playing behind it.
- The volume is that of the device.
- **Pause when another app opens** isn't in the menu: Bumperr can't tell there.

**Phone remote:** if your system has a firewall, allow port 48710 (TCP) on networks you trust. With `firewalld`, for example on Bazzite or Fedora:

```bash
sudo firewall-cmd --permanent --add-port=48710/tcp && sudo firewall-cmd --reload
```

## Update or remove

**Update:** open **Menu › Check for updates**, then choose **Update now**. Bumperr installs the new version and opens again. Your sign-in and settings stay. This needs `curl`, which SteamOS and most other systems have.

Version 0.2.1 and older can't do that: close Bumperr, then download and install the newer version as you did the first time.

**Remove:** run this in the `bumperr` folder. Add `--all` to remove your sign-in and settings too.

```bash
./install.sh --remove
```

## If something doesn't work

**Nothing opens.** Start it from a terminal to see why:

```bash
BUMPERR_LOG=1 ~/.local/bin/bumperr
```

The messages come mostly from Chrome and can contain names of your device, folders and servers. Remove those before you share them.

**The controller does nothing.** Press a button once. In Gaming Mode, check that the layout is a gamepad one. In Desktop Mode, Steam's desktop layout turns the controls into a mouse.

**Use another browser.** Give its program in `BUMPERR_BROWSER`:

```bash
BUMPERR_BROWSER=/usr/bin/chromium ~/.local/bin/bumperr
```

**Start over.** Close Bumperr and delete `~/.local/share/Bumperr`.

## How it works, and how safe it is

- Bumperr is one small program without other parts. It starts Chrome and talks to it through a private pipe that other programs and websites can't use.
- The same [limits](../SECURITY.md) apply as on Windows: only Plex and its sign-in pages load inside Bumperr, and other links open in your normal browser.
- For a Chrome from Flathub, Bumperr gives it two permissions, only while Bumperr runs: its own folder, and the list of connected controllers.
- Your Plex sign-in and the keys of paired phones are in `~/.local/share/Bumperr`. Other users of the device can't open that folder, but unlike on Windows they aren't encrypted. Bumperr turns off the password manager question that would otherwise cover the screen.
