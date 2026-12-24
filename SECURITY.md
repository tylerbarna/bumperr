# Security and privacy

## Report a problem

Please use **Security › Report a vulnerability** on this project's GitHub page, not a public issue.

## Privacy

The app has no account, no tracking and no server of its own. It connects to:

- Plex, and what Plex's web app connects to, such as your own server
- the sign-in page of Google, Apple or Facebook, if you choose to use it
- phones you added, on the same network, or through Tailscale if you turn that on
- GitHub, only when you choose “Check for updates” or “Update now” in the menu. If you turn on “Check automatically”, which is off at first, it is also asked once a day when you open the menu. Like every website, it then sees your internet address and the browser's version, and nothing else about you

Plex servers get the name “Bumperr” as the device's name, in place of the browser's name that Plex's web app sends. The handheld's own name isn't sent.

The browser underneath also makes connections of its own, as it does in every other app that uses it. On Windows that is Microsoft's WebView2, on Linux it's Chrome or the browser you chose. Examples are checks for dangerous websites and updates of its parts. Those go to the browser's maker and follow its privacy terms, not this project's. What Plex collects is up to Plex.

A problem report is only put together when you choose it, and the app never sends it. It contains the app's and browser's version, Windows or Linux, the names of connected controllers, a few settings and the last few things that didn't work. You see the exact text, and send it yourself on GitHub. The list of problems is kept in memory only, until the app closes.

What you type with the on-screen keyboard or a phone, also a password, passes through the app on its way to the page. The app doesn't store it or write it to a log.

Your Plex sign-in is kept by WebView2 in `%LOCALAPPDATA%\Bumperr\Profile`, as in a browser. The app never reads it. [On Linux](docs/LINUX.md#how-it-works-and-how-safe-it-is) Chrome keeps it.

## What Plex's page can and can't do

- Only `plex.tv` and those sign-in pages load inside the app, only over HTTPS. Other links open in your normal browser.
- The page can ask the app for four things: move or click the mouse inside the page, press one of 13 keys, type text, and open the app's menu. It also tells the app what is playing, which only paired phones get to see, and which action didn't work, for a problem report. Anything that looks like an address or a key is dropped from that. It can't reach your files, start programs or change settings.
- The app's menu, including the pairing code, runs in a separate web view that the page can't see.
- Camera, microphone, location, notifications and downloads are refused.

## Updates

Bumperr never downloads or installs anything by itself. When you choose “Update now”, it downloads the new version from this project's GitHub page over HTTPS, using the system's own `curl`, into a folder only your account can open. It then compares the file with the checksum in the same release, and changes nothing if they differ.

The checksum finds a damaged or incomplete download. It can't show who made the file, because releases aren't signed. As when you download it yourself, you trust GitHub and this project's account there.

## The phone remote

It is off until you turn it on. While it is on, the app listens on port 48710.

- **Only the same network:** only devices with a private address, or in the same part of the network as the handheld, get an answer. Everyone else on the internet is ignored. Requests made through another website are refused: the page has to come from a private number, the handheld's own number or a `.local` name, with the app's own port. Such a page still needs a paired phone's key.
- **Tailscale** is off until you turn it on. Then devices with a Tailscale address get an answer too, but only through Tailscale's own connection. Some internet providers use the same addresses; those are still ignored.
- **Pairing:** the code contains a random 256-bit key. It works once, for five minutes. The phone then gets a new key of its own, so a photo of a used code is worthless. You can remove each phone.
- **Every message** is encrypted and checked with XSalsa20-Poly1305 (NaCl), with new keys for each connection. Messages can't be read, changed, repeated or reordered without the key. The phone page uses [TweetNaCl.js](https://github.com/dchest/tweetnacl-js).
- **A fixed list of commands.** A phone can press buttons, move the pointer, seek, and type into a field that is already selected. Text never triggers shortcuts.
- **Stored keys** are encrypted by Windows for your user account. On Linux they are in a file only your account can open.
- After several failed attempts, a device has to wait a minute.
- **Finding the handheld again:** over the protected connection, a phone learns the handheld's number and its `.local` name, and tries both when it can't connect. A page in a normal browser tab moves from the number to the name, but only after whoever answers there has proven that it knows this phone's key.

### Its limits

- **The page itself comes over plain HTTP.** A device at home can't get a certificate that phones trust, and phones block the usual workaround. Someone who can actively change traffic on your Wi-Fi, or answer there in the handheld's name, while the phone loads the page could replace the page and get that phone's key. They could then control Plex in this app, and nothing else on the handheld. Use the remote only on a network you trust, and turn it off elsewhere.
- **The phone's key is in the address of the page**, because an iPhone passes nothing else on to a home screen icon. Don't share that link or a screenshot of the address.
- Anyone holding a paired, unlocked phone can use it, like any remote.
