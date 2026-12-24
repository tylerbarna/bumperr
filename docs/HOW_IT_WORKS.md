# How it works

```mermaid
flowchart LR
  pad[Controllers] -->|Gamepad API| engine
  phone[Phone browser] <-->|encrypted WebSocket| server
  subgraph app[Bumperr]
    server[Remote server] --> shell[Window and rules]
    shell -->|commands| engine
    menu[App menu, separate web view] <--> shell
    subgraph view[WebView2]
      engine[Page engine] --> plex[app.plex.tv]
    end
    engine -->|asks for a click, key or text| shell
    shell -->|real input, DevTools protocol| plex
  end
```

| Part | Where | What it does |
| :--- | :--- | :--- |
| Shell | `src/` | Rust. `app.rs` has what is the same everywhere: the menu, settings, the phone remote and the rules for what may load. `shell_windows.rs` is the window with WebView2, through [wry](https://github.com/tauri-apps/wry). `shell_linux.rs` starts Chrome and steers it through a private DevTools pipe; the menu is a second tab there |
| Updates | `src/update.rs` | Downloads a new version with the system's `curl`, compares its checksum and starts the setup, only after someone chose that |
| Remote server | `src/remote/` | Serves the phone page and checks and decrypts commands |
| Page engine | `web/page/` | Finds what can be selected, moves the ring, controls the player |
| Controller reader | `web/shared/gamepad.js` | Turns every connected controller into the same button names |
| App menu | `web/menu/` | The app's own menu |
| Phone page | `web/remote/` | The remote |

## Staying useful when Plex changes

Plex's class names change with every version, so the engine doesn't use them.

1. **Finding things.** It collects links, buttons, fields and web-standard roles that are really visible: not clipped, hidden or covered. If a page has none, it takes whatever shows a pointer cursor.
2. **Moving.** The next item is chosen by position. Lists that build themselves while scrolling are scrolled and looked at again. If an element is replaced, the same item is found again by its link or label, or else by its place.
3. **Item buttons.** Play is the button in the middle of a hovered poster. More options is the one that says it opens a menu.
4. **Layers.** Menus and dialogs are recognised by role, or by being drawn outside the page's main part. If a layer can't be closed, it stops holding the controller.
5. **Doing things.** Each action has several ways, for example the page's own media controls, then a keyboard shortcut, then the video itself. The engine checks whether it worked, tries the next way if not, and starts with the one that worked next time. Leaving the player ends with reloading the page, so there is always a way out.
6. **Real input.** Clicks go through the browser's DevTools channel, because pages treat scripted clicks differently. The engine measures where they arrive and corrects for display scaling. If none arrive, it falls back to scripted clicks.
7. **Preview pictures.** The mouse is put over Plex's own bar, and the picture that Plex then shows is shown larger. Bumperr doesn't ask the server for anything itself. If no picture appears, or it doesn't load, only the times and the bar are shown.
8. **The pointer** needs nothing from the page at all.

In one place names are used as a hint: buttons called "close" or "stop" in the player. If there are none, the next way is tried.

`tests/mock.html` contains the structures found in Plex Web 4.163, and a variant without any roles, labels, shortcuts or media controls, as if the site had been redesigned.
