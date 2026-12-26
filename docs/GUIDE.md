# Install and use Bumperr

This guide is about Windows. For a Steam Deck or another Linux handheld, start with [Bumperr on Linux](LINUX.md). The buttons and the menu are the same.

- [What you need](#what-you-need)
- [Install](#install)
- [Set up the controls](#set-up-the-controls)
- [Sign in to Plex](#sign-in-to-plex)
- [Find your way around](#find-your-way-around)
- [Watch something](#watch-something)
- [Type with the controller](#type-with-the-controller)
- [The app's menu](#the-apps-menu)
- [Use your phone as a remote](#use-your-phone-as-a-remote)
- [Update or remove](#update-or-remove)
- [Questions](#questions)

## What you need

- A handheld or PC with 64-bit Windows 10 or 11. Bumperr is made for ordinary Intel and AMD processors; Windows on Arm hasn't been tried.
- A Plex account. You don't need Plex Pass for Bumperr itself, but Plex may ask for it for some of its own features.
- A controller: the one built into the handheld, or any that Windows recognizes. A mouse, a keyboard and the touchscreen work as well.
- Microsoft Edge WebView2. Windows 11 has it. The setup tells you if it's missing.

## Install

1. On the handheld, download **[Bumperr-Setup.exe](https://github.com/tylerbarna/bumperr/releases/latest/download/Bumperr-Setup.exe)**. All versions are on the [Releases page](https://github.com/tylerbarna/bumperr/releases).
2. Open the file. Bumperr isn't signed with a paid certificate, so Windows may say that it protected your PC. Choose **More info**, then **Run anyway**. Edge may also ask whether to keep the file.
3. Follow the steps. Bumperr is installed only for you, so no administrator password is needed.
4. Open **Bumperr** from the Start menu.

**Check the download first (optional).** Every release has a `SHA256SUMS.txt`. Open PowerShell in the folder with the download and compare the long number:

```powershell
Get-FileHash .\Bumperr-Setup.exe
```

**Install without questions.** Run `Bumperr-Setup.exe /S`. The exit code is 0 if it worked, and 2 if Bumperr was still open.

**Add it to a game launcher.** If your launcher lets you add a program by hand, choose this file:

```text
%LOCALAPPDATA%\Programs\Bumperr\bumperr.exe
```

## Set up the controls

The handheld has to send real controller buttons, not a mouse and keyboard.

- **ROG Ally:** press the Command Center button and switch **Control Mode** to **Gamepad**. Bumperr doesn't work in Desktop mode, where the controls act as a mouse and keyboard. Don't rely on Auto either: it may choose Desktop, because Bumperr isn't a game. If a stick moves the mouse arrow, the mode is wrong.
- **Other handhelds:** look in the maker's own software for a setting called gamepad, controller or Xbox mode.
- **External controllers:** connect them by USB, or pair them in Windows under **Settings › Bluetooth & devices**. You can do this while Bumperr is open. All connected controllers work at the same time.
- **Steam:** if it's running, its desktop layout can turn the controls into a mouse. Close Steam or turn that layout off.

Press any button once after Bumperr opens. Controllers are only reported to an app after their first press.

PlayStation controllers work by position: ✕ is A and ○ is B. If A and B feel swapped on a Nintendo-style controller, turn on **Menu › Swap A and B**.

## Sign in to Plex

1. Choose **Sign In**, then **Continue with Email**.
2. Select a field and press **A** for the on-screen keyboard. [A phone](#use-your-phone-as-a-remote) or a connected keyboard is quicker.

You stay signed in after closing Bumperr, restarting the device and updating.

**You normally use Google or Apple?** Those open a separate window that needs the touchscreen, and Google often refuses to work inside other apps. Choose **Forgot?** on the email page instead, and set a password for the same Plex account.

**Plex asks for a user every time?** In Plex, open **Settings › General** and turn on **Automatically Sign In**.

## Find your way around

A frame shows what is selected. Move it with the D-pad or the left stick.

| To do this | Do that |
| :--- | :--- |
| Open something | **A** |
| Go back | **B** |
| Go to Plex's home page | Hold **B**, or press the left stick |
| Open another library | Go left to the sidebar, choose a library, **A** |
| Change tabs, such as Recommended, Library, Collections | **LB** and **RB** |
| Move through a long page | **LT** and **RT**, or the right stick |
| Search | **View** |
| Play the selected item right away | **X** |
| Mark as watched, add to a playlist and more | **Y** |
| Change Plex's own settings | Go up to the top right of the page and choose the settings icon |
| Reach something the frame can't get to | Press the right stick for a mouse pointer. The left stick moves it, **A** clicks. Press the right stick again to go back |

## Watch something

| Button | What it does |
| :--- | :--- |
| **A** or **X** | Pause and play. **A** also takes an offer on the screen, such as "Skip intro" |
| Left, right | Choose another place in the film. See below |
| **LT**, **RT** | Back or forward 10 minutes |
| **LB**, **RB** | Previous or next episode |
| **Y** | Subtitles. **LB** and **RB** then switch to sound and quality |
| Up, down | Show the player's controls |
| **B** | Hide the controls, or leave the player |

**Jump to another place:** press left or right. A bar shows the place you would go to, while the film goes on. Each press is 10 seconds, and holding goes faster and faster. **A** jumps there, and so does waiting for a moment. **B** cancels. The stick needs a firm push, and the first one only shows the bar, so touching it by accident does nothing.

**Preview pictures** appear above the bar if your Plex server has made them. Whoever runs the server can turn them on in the library's settings, as **video preview thumbnails**. Without them you see the times and the bar, and everything else works the same.

**Subtitles, sound and quality:** press **Y**, choose with up and down, and press **A**. The film goes on, and the choices close by themselves. If Bumperr can't find them, it shows the player's controls instead: the settings icon there has the same choices.

**The volume** is that of the handheld: use its own volume buttons.

## Type with the controller

Select a text field and press **A**. The on-screen keyboard opens.

| Button | What it does |
| :--- | :--- |
| D-pad, **A** | Choose a letter |
| **X** | Delete |
| **Y** | Space |
| **LB** | Capitals |
| **RB** | Symbols |
| **Menu** | Enter |
| **B** | Close the keyboard |

## The app's menu

Press **Menu** at any time.

| Item | What it does |
| :--- | :--- |
| Home, Search | Go straight there |
| Phone remote | Add and remove phones |
| Buttons | The list of buttons, on the screen |
| Mouse pointer | For anything the D-pad can't reach |
| Size | Makes everything in Plex larger or smaller, from 75% to 200% |
| Full screen | Switches between full screen and a window |
| Pause when another app opens | Pauses the video if another app comes to the front and covers Bumperr, such as Steam starting by itself. It stays paused until you play it again. Music goes on, and so does the video if the other app is on another screen. On until you turn it off |
| Swap A and B | For Nintendo-style controllers |
| Change buttons | Choose what X, Y, LB, RB, LT, RT, View and pressing the sticks do, for example mute or volume. **Back to normal** undoes it. A, B, Menu and the D-pad always stay the same |
| Vibration | A light tap when you reach the end of a list, on controllers that can vibrate. Off until you turn it on |
| Reload Plex | If the page is stuck |
| Check for updates | Looks for a newer version, and installs it if you want. See [Update or remove](#update-or-remove) |
| Problem report | Shows a code for your phone. It opens a form on GitHub with the technical details filled in. You see the text first, and nothing is sent until you send it there. You need a GitHub account |
| Close the app | Quits Bumperr |

The time is at the top, with the battery on devices that have one. The version number is at the bottom.

## Use your phone as a remote

This works with iPhone and Android, in the phone's browser. There's nothing to install.

1. Connect the phone to the same Wi-Fi as the handheld.
2. In Bumperr, open **Menu › Phone remote** and turn it on.
3. The first time, Windows asks about network access. Allow it on **private networks**. You need the touchscreen for this, and the question can appear behind Bumperr.
4. Choose **Add a phone** and point the phone's camera at the code.
5. On the phone, **Layout** switches between a simple, a standard and a full remote.

The remote is off until you turn it on, and only phones you added can use it. It works on any Wi-Fi that both are connected to, not only at home, but use it only on networks you trust. [More about the phone remote](PHONE_REMOTE.md), including other networks, the home screen icon and what to do if it doesn't connect.

## Update or remove

**Update:** open **Menu › Check for updates**. If there is a newer version, choose **Update now**. Bumperr downloads it, checks that the file is complete, closes, and opens again as the new version. Your sign-in and settings stay. If something goes wrong, you keep the version you had.

Bumperr doesn't look for updates by itself. If you want it to, turn on **Check automatically** on the same screen. It then asks GitHub at most once a day, when you open the menu, and tells you there if it found something. It never installs anything without you.

**Update by hand:** download the newer setup file and run it. Do this if you have version 0.2.1 or older, which can't update itself.

**Remove:** open Windows' **Settings › Apps › Installed apps**, find **Bumperr** and choose **Uninstall**. It asks whether to remove your sign-in and settings too.

## Questions

**Is this made by Plex?**
No. Bumperr is a free community project. It is not made by, connected to or endorsed by Plex Inc.

**Can Bumperr see my password or my library?**
You sign in on Plex's own page inside Bumperr. What you type with the on-screen keyboard or a phone passes through Bumperr to that page, but Bumperr doesn't store it. It sends nothing to its makers. [Security and privacy](../SECURITY.md) has the details.

**Where are my settings?**
In `%LOCALAPPDATA%\Bumperr`. Plex's sign-in is in the `Profile` folder there, so don't share that folder.

**Can I download things to watch offline?**
No. Plex's web app doesn't offer it.

**Does it do HDR or surround sound passthrough?**
No. For those, try Plex's own [Plex HTPC](https://www.plex.tv/media-server-downloads/).

**Will a Plex update break it?**
Small changes shouldn't. Bumperr finds buttons and rows by where they are on the screen, not by Plex's internal names. If something can't be reached, the mouse pointer still works, and [a report](../CONTRIBUTING.md#report-a-problem) helps to fix it.

**Something else is wrong.**
See [If something doesn't work](TROUBLESHOOTING.md).

**What does the owner of the Plex server see?**
The device is called **Bumperr**, where Plex's web app would give the browser's name. The product is still called Plex Web, because that is what runs inside.
