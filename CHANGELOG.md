# What changed

## 0.3.2

- New: when another app comes to the front and covers Bumperr, the video pauses. It goes on if the other app is on another screen or next to Bumperr. **Pause when another app opens** in the menu turns this off. Windows only.
- New: while another app covers Bumperr, the phone remote shows a **Show Bumperr** button that brings it back to the front. Its **Menu** button does that too. Windows only.
- Fixed: the first press on the phone remote could get lost after the phone had been locked for a while, or after its connection dropped.

## 0.3.1

- New: **Add a phone** says when Windows treats the network as public, which may keep phones out, and opens the right settings. It also says so when no phone has come by after half a minute, as on hotel Wi-Fi.
- New: the phone remote can work from anywhere through Tailscale, if you have it on both devices. It's off until you turn it on.
- The phone remote also works on networks that don't give out private addresses, such as some offices and campuses.
- The guides said that the remote only works at home. It works on any network that both devices share.

## 0.3.0

- New: left and right no longer jump right away while you watch. They choose a place, with preview pictures if your Plex server has them. Holding goes faster, **A** jumps and **B** cancels. The stick needs a firmer push there.
- New: the owner of a Plex server sees the device as **Bumperr** instead of the browser's name.
- New: **Y** opens the subtitles while you watch. **LB** and **RB** switch to sound and quality.
- New: **Change buttons** in the menu lets you choose what most buttons do.
- New: a light vibration at the end of a list, if you turn it on.
- New: the menu shows the time and the battery.
- New: **Check for updates** in the menu. Bumperr can install a new version itself, but only when you choose it. Looking for updates once a day is possible too, and off at first.
- New: **Problem report** in the menu prepares a report that you can send from your phone.
- New: the phone remote has a simple, a standard and a full layout. Standard is the one you start with, so the touchpad, tabs and episode buttons are now under **Layout › Full**.
- The phone remote finds the handheld again when the router gives it another number, if the phone can find devices by name. A home screen icon made at the name keeps working too.
- The phone remote says what is probably wrong when it can't connect.
- Fixed: right after signing in, the controller did nothing on the screen where you choose a user, until you clicked something.
- Fixed: after opening **Add to** in an item's menu, there was no way back to the first menu.
- Fixed: now and then a click landed next to the button it was meant for.
- Fixed: **Swap A and B** went back to the old setting when Plex was reloaded.

## 0.2.1

- Button presses take about half the processing they did, and far less on long lists.
- The phone remote was tested in Safari on a simulated iPhone, and the guide now says where newer iPhones keep **Add to Home Screen**.

## 0.2.0

- New: an experimental version for Linux handhelds such as the Steam Deck. It uses Google Chrome. See [Bumperr on Linux](docs/LINUX.md).
- Fixed: the first button press after the menu opened was ignored. Right after the app starts, a very short first press can still be missed, because browsers only show a controller to a page once it is used.

## 0.1.0

First version: Plex's web app full screen, controller support, on-screen keyboard, mouse pointer, phone remote and Windows installer.
