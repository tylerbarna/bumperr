# Phone remote

Your phone's browser becomes a remote: a D-pad, a touchpad, playback buttons, volume, what is playing, and your phone's keyboard for searching and signing in.

## Add a phone

1. Connect the phone to the same Wi-Fi as the handheld. At home or elsewhere makes no difference, see [Away from home](#away-from-home).
2. On the handheld, press **Menu** and open **Phone remote**. Turn it on.
3. The first time, Windows asks whether the app may use the network. Allow it on **private networks**. This window needs the touchscreen, and it can appear behind the app.
4. Choose **Add a phone**, point the phone's camera at the code and open the link.

Each code works for one phone, for five minutes. For another phone, make a new code.

A phone stays paired until you remove it, also after you close the page or restart the handheld.

## Away from home

The phone and the handheld have to be able to reach each other. Bumperr doesn't care whose network that is.

- **Someone else's Wi-Fi** works like yours. Windows usually treats a new network as public and may then keep phones out. **Add a phone** tells you so, and has a button for the settings: set the network to **Private**, but only if you trust the people on it.
- **Guest, hotel, café and office Wi-Fi** often keeps devices apart. Bumperr can't change that. If no phone has come by after half a minute, it says so.
- **Your phone's hotspot** is the usual way out: connect the handheld to it. Watching then uses your phone's data.
- **Tailscale** works across different networks, also over mobile data. See below.

In another network the handheld has another address, so an icon on the home screen may not find it there. Add the phone again for that network.

### Tailscale

[Tailscale](https://tailscale.com) is a separate app that connects your own devices privately over the internet. If it runs on the handheld, **Menu › Phone remote** has an item for it, which is off at first.

1. Install Tailscale on the phone too, and sign in to the same account.
2. On the handheld, turn on **Menu › Phone remote › Tailscale**.
3. Choose **Add a phone** and scan the code. It now has the handheld's Tailscale address, which stays the same everywhere.

While it's on, any device in your Tailscale network can open the remote's page, but still only phones you added can control anything. For a phone without Tailscale, set **Address in the code** to **Number** before you make its code.

## Put it on the home screen

- **iPhone:** in Safari, choose **Share › Add to Home Screen**. In newer versions, **Share** is behind the **•••** button, and you may have to tap **View More** first. Do this after the remote says **Connected**, because the icon remembers that exact address.
- **Android:** in Chrome, choose **⋮ › Add to Home screen**. It opens in the browser.

Right after connecting, the address in the browser may change from a number to your handheld's name, such as `my-ally.local`. That happens if your phone can find the handheld by name. An icon made then keeps working if the router gives the handheld another number.

## Choose a layout

**Layout** at the top changes how many buttons there are. Each phone keeps its own choice.

| Layout | What it has |
| :--- | :--- |
| Simple | A large D-pad, Back, Home, play and volume. Good for guests and children |
| Standard | Also search, subtitles, skipping back and forward, mute, stop and the app's menu |
| Full | Also the touchpad, tabs, playing an item right away, and previous and next episode |

A new phone starts with Standard. What is playing, and a field to type in, appear in every layout when they're needed.

## Use it

- **Touchpad** (Full) changes the D-pad into a touchpad for a mouse pointer. Tap to click, and use two fingers to scroll.
- **Type here** appears when a text field is selected on the handheld.
- **Options** opens the menu of the selected item. While you watch, it is called **Subtitles** and opens those.
- **Play item** (Full) plays the selected item right away.
- **Show Bumperr** appears while another app covers it, and brings it back to the front. **Menu** does that too. Neither can get past an app that runs as administrator or keeps itself on top. This is only on Windows.
- After the phone was locked, just press a button. The remote connects again and passes on your last press, if that takes less than two seconds.
- While you watch, the first press up or down only shows the player's controls.

## Remove a phone

On the handheld: **Menu › Phone remote**, then choose the phone. It is disconnected at once.

## It doesn't connect

The remote says what is probably wrong, and keeps trying by itself. If that doesn't help:

1. Is the app open on the handheld, and is the remote turned on?
2. Are both on the same Wi-Fi? Turn off mobile data or a VPN on the phone to be sure, unless you use [Tailscale](#tailscale).
3. Is the handheld's Wi-Fi set to **Private**? **Add a phone** warns you if it isn't. In Windows: **Settings › Network & internet › Wi-Fi › your network**.
4. Did you close or decline Windows' question about network access? Windows then blocks the app. Open **Windows Security › Firewall & network protection › Allow an app through firewall**, choose **Change settings**, and tick **Private** for **bumperr.exe**.
5. **It worked before and then stopped:** the router may have given the handheld another number. An open remote finds it again by itself if your phone can find devices by name. An icon that was made with the old number can't: add the phone again and make a new icon. To prevent it, reserve an address for the handheld in your router.
