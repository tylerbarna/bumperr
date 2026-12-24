# Bumperr

Use Plex on a Windows gaming handheld with the controller, or with your phone as a remote. **Bumperr is an unofficial app for Plex**, named after the bumper buttons on a controller and the short clips between TV programs.

It opens Plex's own web app full screen and adds what's missing: controller support, an on-screen keyboard and a phone remote. It was made for the ASUS ROG Ally and should work on any handheld or PC with Windows 10 or 11.

> This is a free community project. It is not made by, connected to or endorsed by Plex Inc. Plex is a trademark of Plex Inc.

| On the handheld | On the phone |
| :---: | :---: |
| <img src="docs/images/menu.png" width="330" alt="The app's menu: home, search, phone remote, buttons, pointer, size"> | <img src="docs/images/phone.png" width="230" alt="The phone remote: what is playing, a text field, a D-pad and playback buttons"> |

## What it does

- **Controller:** works with the handheld's own controls and with Xbox, PlayStation, Switch and most other controllers, by USB or Bluetooth. You can connect and disconnect them at any time.
- **Everything in Plex:** libraries, tabs, search, item menus, settings, choosing a user, subtitles, sound and quality.
- **Phone remote:** for iPhone and Android, in the browser. There's no app to install and no account.
- **Stays signed in:** your Plex sign-in and settings are kept on the device, also after an update.
- **Small:** the download is under 1 MB. It uses the WebView2 browser that is already part of Windows 11.
- **Ready for changes:** it finds its way by what is on the screen, not by Plex's internal names. If a Plex update ever goes too far, there is always a mouse pointer on the stick.

## Status

This is a first version. On a ROG Ally, the installer, navigation, playback, signing in and staying signed in were tried with simulated button presses. The phone remote was tested with its real server and page in a desktop browser. Reports from real controllers, phones and other handhelds are very welcome.

## Install

1. Download `Bumperr-Setup.exe` from this project's **Releases** page, or [build it yourself](CONTRIBUTING.md#build-the-installer).
2. Open it on the handheld. It needs no administrator rights. Windows may warn you that the publisher is unknown, because the app isn't signed: choose **More info**, then **Run anyway**.
3. Open **Bumperr** from the Start menu.
4. In Plex, choose **Sign In**, then **Continue with Email**. Google and Apple open a separate window that needs the touchscreen, and Google often refuses to work inside other apps. If you normally use one of those, choose **Forgot?** on the email page to set a password for the same account.
5. If Plex asks for a user every time, turn on **Automatically Sign In** in Plex under **Settings › General**.

**On a ROG Ally:** set **Control Mode** to **Gamepad** in Armoury Crate's Command Center. In Desktop mode the controls act as a mouse and keyboard instead.

To update, run the newer setup file. To remove the app, use Windows' **Installed apps**.

## Buttons

| Button | Everywhere | While watching |
| :--- | :--- | :--- |
| D-pad, left stick | Move | Left and right: back 10 or forward 30 seconds. Up and down: show the controls |
| A | Choose | Pause and play. Also takes an offer such as "Skip intro" |
| B | Back. Hold for Home | Leave the player |
| X | Play the selected item | Pause and play |
| Y | More options for it | Show the controls |
| LB, RB | Previous or next tab | Previous or next episode |
| LT, RT | Page up or down | Back or forward 10 minutes |
| Right stick | Scroll. Press for a mouse pointer | Press for a mouse pointer |
| Left stick, pressed | Home | Home |
| View | Search | Search |
| Menu | The app's own menu | The app's own menu |

PlayStation controllers work by position: ✕ is A, ○ is B. For Nintendo controllers there is **Swap A and B** in the menu.

On the on-screen keyboard: X deletes, Y is space, Menu is enter, LB is capitals and RB is symbols.

## Phone remote

Open **Menu › Phone remote**, turn it on, choose **Add a phone** and point the phone's camera at the code. [The guide](docs/PHONE_REMOTE.md) covers the home screen icon and what to do if it doesn't connect.

It works only on your home network and only for phones you added. [How that is protected, and its limits](SECURITY.md).

## Good to know

- **Picture quality** is that of Plex's web app. On a ROG Ally, Windows can play HEVC, AV1, AC3 and EAC3 directly, but Plex may still convert some videos on your server. There is no HDR switching and no surround sound passthrough.
- **Memory:** the app itself takes about 25 MB. Plex's web page runs in WebView2 and takes several hundred more, as it does in a browser.
- **Downloads for offline use** aren't part of Plex's web app, so they aren't here either.
- Plex has its own apps, [Plex for Windows and Plex HTPC](https://www.plex.tv/media-server-downloads/). Try those too if you mostly use a keyboard or a TV.

## More

- [If something doesn't work](docs/TROUBLESHOOTING.md)
- [How it works inside](docs/HOW_IT_WORKS.md)
- [Security and privacy](SECURITY.md)
- [Help with the project, or build it yourself](CONTRIBUTING.md)
- [What changed](CHANGELOG.md)

[MIT License](LICENSE). Parts by others are listed in the [third-party notices](THIRD_PARTY_NOTICES.md).
