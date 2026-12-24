//! The web files, built into the program.

/// The script that adds controller support to the page.
pub fn page_script(config: &str) -> String {
    format!(
        "(() => {{'use strict';\nwindow.__BUMPERR_CONFIG__ = {config};\n{}\n{}\n{}\n{}\n}})();",
        include_str!("../web/shared/gamepad.js"),
        include_str!("../web/page/nav.js"),
        include_str!("../web/page/overlay.js"),
        include_str!("../web/page/main.js"),
    )
}

pub fn menu(path: &str) -> Option<(&'static str, &'static [u8])> {
    Some(match path {
        "/" => ("text/html; charset=utf-8", include_bytes!("../web/menu/index.html")),
        "/menu.css" => ("text/css; charset=utf-8", include_bytes!("../web/menu/menu.css")),
        "/menu.js" => ("text/javascript; charset=utf-8", include_bytes!("../web/menu/menu.js")),
        "/gamepad.js" => ("text/javascript; charset=utf-8", include_bytes!("../web/shared/gamepad.js")),
        _ => return None,
    })
}
pub const MENU_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src https://api.github.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
