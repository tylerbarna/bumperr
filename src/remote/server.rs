use super::{
    command::Command,
    crypto::{decode, encode, random, Device, Session},
    net,
};
use serde::Deserialize;
use std::{
    collections::HashMap,
    io::{ErrorKind, Read, Write},
    net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tungstenite::{
    handshake::derive_accept_key,
    protocol::{Role, WebSocketConfig},
    Error, Message, WebSocket,
};

pub const PORT: u16 = 48710;
const MAX_CONNECTIONS: usize = 12;
const PAIR_FOR: Duration = Duration::from_secs(300);

pub enum Event {
    Command(Command),
    /// A phone used the pairing code. It has to be saved.
    Paired(Device),
    Connected,
    Gone,
    /// A device has loaded the phone page, for the first time since the code was made.
    Reached,
}

struct Shared {
    devices: Mutex<Vec<Device>>,
    pending: Mutex<Option<(Device, Instant)>>,
    failures: Mutex<HashMap<IpAddr, (u32, Instant)>>,
    state: Mutex<(u64, String)>,
    stop: AtomicBool,
    open: AtomicUsize,
    online: Mutex<Vec<Arc<Line>>>,
    reached: AtomicBool,
    tailscale: AtomicBool,
    name: String,
    send: Box<dyn Fn(Event) + Send + Sync>,
}

/// A connected phone.
struct Line {
    id: String,
    session: Mutex<Session>,
    out: TcpStream,
}

impl Line {
    /// Tells the phone that the app or the remote is being closed. The thread
    /// that closes it does this itself: the program may end before the phone's
    /// own thread gets to it. So nothing here may take long.
    fn goodbye(&self) {
        let Ok(mut session) = self.session.try_lock() else { return };
        let sealed = session.seal(b"{\"bye\":1}");
        let mut frame = vec![0x82, sealed.len() as u8]; // One short binary WebSocket message.
        frame.extend(sealed);
        let _ = self.out.set_write_timeout(Some(Duration::from_millis(50)));
        let _ = (&self.out).write_all(&frame);
        let _ = self.out.shutdown(Shutdown::Write);
    }
}

pub struct Remote {
    shared: Arc<Shared>,
    pub port: u16,
}

impl Remote {
    pub fn start(
        port: u16,
        devices: Vec<Device>,
        name: String,
        send: impl Fn(Event) + Send + Sync + 'static,
    ) -> std::io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, port))?;
        let port = listener.local_addr()?.port();
        let shared = Arc::new(Shared {
            devices: Mutex::new(devices),
            pending: Mutex::new(None),
            failures: Mutex::default(),
            state: Mutex::new((0, String::new())),
            stop: AtomicBool::new(false),
            open: AtomicUsize::new(0),
            online: Mutex::default(),
            reached: AtomicBool::new(false),
            tailscale: AtomicBool::new(false),
            name,
            send: Box::new(send),
        });
        let s = shared.clone();
        thread::Builder::new().name("remote".into()).spawn(move || {
            for stream in listener.incoming() {
                if s.stop.load(Ordering::SeqCst) {
                    return;
                }
                let Ok(stream) = stream else {
                    thread::sleep(Duration::from_millis(50));
                    continue;
                };
                if s.open.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
                    s.open.fetch_sub(1, Ordering::SeqCst);
                    continue;
                }
                let s2 = s.clone();
                let started = thread::Builder::new().stack_size(256 * 1024).spawn(move || {
                    let _ = serve(&s2, stream);
                    s2.open.fetch_sub(1, Ordering::SeqCst);
                });
                if started.is_err() {
                    s.open.fetch_sub(1, Ordering::SeqCst);
                }
            }
        })?;
        Ok(Self { shared, port })
    }

    /// Makes a new code for one phone. It works once, for five minutes.
    pub fn pair(&self) -> Device {
        let d = Device::new();
        self.shared.reached.store(false, Ordering::SeqCst);
        *self.shared.pending.lock().unwrap() = Some((d.clone(), Instant::now()));
        d
    }
    pub fn reached(&self) -> bool {
        self.shared.reached.load(Ordering::SeqCst)
    }
    /// Whether phones may connect through Tailscale. Ends their connections if not.
    pub fn allow_tailscale(&self, on: bool) {
        self.shared.tailscale.store(on, Ordering::SeqCst);
    }
    pub fn stop_pairing(&self) {
        *self.shared.pending.lock().unwrap() = None;
    }
    /// Removes a phone. An open connection of it ends too.
    pub fn forget(&self, id: &str) {
        self.shared.devices.lock().unwrap().retain(|d| d.id != id);
    }
    pub fn online(&self) -> Vec<String> {
        self.shared.online.lock().unwrap().iter().map(|l| l.id.clone()).collect()
    }
    pub fn set_state(&self, json: String) {
        let mut s = self.shared.state.lock().unwrap();
        if s.1 != json {
            *s = (s.0 + 1, json);
        }
    }
}

impl Drop for Remote {
    fn drop(&mut self) {
        self.shared.online.lock().unwrap().iter().for_each(|l| l.goodbye());
        self.shared.stop.store(true, Ordering::SeqCst);
        // Wakes the thread that waits for connections, so it notices.
        let _ =
            TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, self.port)), Duration::from_millis(300));
    }
}

/// The address the phone used has to be a number or a .local name. A web page
/// elsewhere that points its own name at the handheld is turned away.
fn good_host(host: &str, port: u16, own: &[net::Adapter]) -> bool {
    let name = match host.rsplit_once(':') {
        Some((n, p)) if p.parse() == Ok(port) => n,
        _ => return false,
    };
    name.parse::<Ipv4Addr>().is_ok_and(|ip| net::is_private(ip.into()) || own.iter().any(|a| a.ip == ip))
        || name.strip_suffix(".local").is_some_and(is_label)
}

/// One part of a network name, such as a computer's name.
fn is_label(n: &str) -> bool {
    (1..=63).contains(&n.len())
        && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        && !n.starts_with('-')
        && !n.ends_with('-')
}

/// Where a connected phone can find the handheld later: the number it reached
/// it at, the name, which stays the same if the router changes the number, and
/// the number in the other network, with and without Tailscale.
fn addresses(number: Option<IpAddr>, name: &str, own: &[net::Adapter], tailscale: bool) -> Vec<String> {
    let name = is_label(name).then(|| format!("{}.local", name.to_ascii_lowercase()));
    let others = [net::nearby(own), net::tailscale(own).filter(|_| tailscale)];
    let others = others.into_iter().flatten().filter(|a| Some(IpAddr::V4(a.ip)) != number).map(|a| a.ip.to_string());
    number.map(|ip| ip.to_string()).into_iter().chain(name).chain(others).collect()
}

fn asset(path: &str) -> Option<(&'static str, &'static [u8])> {
    Some(match path {
        "/" => ("text/html; charset=utf-8", include_bytes!("../../web/remote/index.html")),
        "/remote.css" => ("text/css; charset=utf-8", include_bytes!("../../web/remote/remote.css")),
        "/remote.js" => ("text/javascript; charset=utf-8", include_bytes!("../../web/remote/remote.js")),
        "/nacl.js" => ("text/javascript; charset=utf-8", include_bytes!("../../web/remote/nacl.min.js")),
        "/icon.png" => ("image/png", include_bytes!("../../assets/icon-180.png")),
        _ => return None,
    })
}

fn reply(s: &mut TcpStream, status: &str, kind: &str, body: &[u8]) -> std::io::Result<()> {
    write!(s, "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-cache\r\n\
        X-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nReferrer-Policy: no-referrer\r\n\
        Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self' ws:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n\r\n", body.len())?;
    s.write_all(body)?;
    s.flush()
}

fn serve(shared: &Shared, mut s: TcpStream) -> std::io::Result<()> {
    let (peer, here, own) = (s.peer_addr()?.ip(), s.local_addr()?.ip(), net::adapters());
    let tailscale = shared.tailscale.load(Ordering::SeqCst);
    if !net::may_connect(peer, here, &own, tailscale) {
        return Ok(());
    }
    let port = s.local_addr()?.port();
    s.set_nodelay(true)?;
    s.set_write_timeout(Some(Duration::from_secs(4)))?;
    s.set_read_timeout(Some(Duration::from_secs(4)))?;

    // Read the request, with limits on its size and on how long it may take.
    let (mut buf, mut n, begun) = ([0u8; 8192], 0, Instant::now());
    let (path, host, origin, ws_key) = loop {
        if n == buf.len() || begun.elapsed() > Duration::from_secs(5) {
            return Ok(());
        }
        match s.read(&mut buf[n..])? {
            0 => return Ok(()),
            got => n += got,
        }
        let mut headers = [httparse::EMPTY_HEADER; 48];
        let mut req = httparse::Request::new(&mut headers);
        match req.parse(&buf[..n]) {
            Ok(httparse::Status::Complete(end)) => {
                if req.method != Some("GET") || end != n {
                    return reply(&mut s, "405 Method Not Allowed", "text/plain", b"");
                }
                let get = |name: &str| {
                    let mut all = req.headers.iter().filter(|h| h.name.eq_ignore_ascii_case(name));
                    let one = all.next().and_then(|h| std::str::from_utf8(h.value).ok()).map(str::to_owned);
                    if all.next().is_some() {
                        None
                    } else {
                        one
                    }
                };
                break (req.path.unwrap_or("").to_owned(), get("host"), get("origin"), get("sec-websocket-key"));
            }
            Ok(httparse::Status::Partial) => {}
            Err(_) => return reply(&mut s, "400 Bad Request", "text/plain", b""),
        }
    };
    if !host.is_some_and(|h| good_host(&h, port, &own)) {
        return reply(&mut s, "403 Forbidden", "text/plain", b"");
    }
    if path != "/ws" {
        if !shared.reached.swap(true, Ordering::SeqCst) {
            (shared.send)(Event::Reached);
        }
        return match asset(path.split('?').next().unwrap_or("")) {
            Some((kind, body)) => reply(&mut s, "200 OK", kind, body),
            None => reply(&mut s, "404 Not Found", "text/plain", b"Not here"),
        };
    }
    // Only our own page may open the connection, not another site in the phone.
    // The page may have been loaded from another address of the handheld.
    let ours = origin.is_some_and(|o| o.strip_prefix("http://").is_some_and(|h| good_host(h, port, &own)));
    let (Some(key), true) = (ws_key, ours) else {
        return reply(&mut s, "403 Forbidden", "text/plain", b"");
    };
    {
        let mut f = shared.failures.lock().unwrap();
        f.retain(|_, (_, at)| at.elapsed() < Duration::from_secs(60));
        if f.get(&peer).is_some_and(|(n, _)| *n >= 8) {
            drop(f);
            return reply(&mut s, "429 Too Many Requests", "text/plain", b"");
        }
    }
    write!(s, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n\r\n", derive_accept_key(key.as_bytes()))?;
    let mut config = WebSocketConfig::default();
    config.max_message_size = Some(4096);
    config.max_frame_size = Some(4096);
    if !talk(shared, WebSocket::from_raw_socket(s, Role::Server, Some(config))) {
        let mut f = shared.failures.lock().unwrap();
        let e = f.entry(peer).or_insert((0, Instant::now()));
        *e = (e.0 + 1, Instant::now());
    }
    Ok(())
}

#[derive(Deserialize)]
struct Hello {
    id: String,
    n: String,
    m: String,
}
#[derive(Deserialize)]
struct Intro {
    name: String,
}

/// Returns false if the phone couldn't prove that it is paired.
fn talk(shared: &Shared, mut ws: WebSocket<TcpStream>) -> bool {
    let server = random::<16>();
    if ws.send(Message::text(format!("{{\"v\":1,\"n\":\"{}\"}}", encode(&server)))).is_err() {
        return true;
    }
    let hello = match ws.read() {
        Ok(Message::Text(t)) => serde_json::from_str::<Hello>(&t).ok(),
        // It left without trying. That is no failed attempt.
        Ok(Message::Close(_)) | Err(_) => return true,
        Ok(_) => None,
    };
    let refuse = |mut ws: WebSocket<TcpStream>| {
        let _ = ws.send(Message::text("{\"no\":1}"));
        let _ = ws.close(None);
        let _ = ws.flush();
        false
    };
    let Some((mut id, client, sealed)) = hello.and_then(|h| {
        Some((
            h.id,
            decode::<16>(&h.n)?,
            base64::Engine::decode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, h.m).ok()?,
        ))
    }) else {
        return refuse(ws);
    };

    let known = shared.devices.lock().unwrap().iter().find(|d| d.id == id).cloned();
    let waiting = shared
        .pending
        .lock()
        .unwrap()
        .as_ref()
        .filter(|(d, at)| d.id == id && at.elapsed() < PAIR_FOR)
        .map(|(d, _)| d.clone());
    let (device, is_new) = match (known, waiting) {
        (Some(d), _) => (d, false),
        (None, Some(d)) => (d, true),
        _ => return refuse(ws),
    };
    let mut session = Session::new(&device.key, &server, &client);
    let Some(intro) = session.open(&sealed).and_then(|p| serde_json::from_slice::<Intro>(&p).ok()) else {
        return refuse(ws);
    };
    let Ok(out) = ws.get_ref().try_clone() else { return true };
    let mut fresh = None;
    if is_new {
        // Use up the code. If two phones raced for it, the first one has it.
        let mut p = shared.pending.lock().unwrap();
        if p.as_ref().is_none_or(|(d, _)| d.id != id) {
            drop(p);
            return refuse(ws);
        }
        *p = None;
        let name: String = intro.name.chars().filter(|c| !c.is_control()).take(40).collect();
        // The phone gets a new key over this protected connection. The one in the
        // code is worthless from here on, even to someone with a photo of it.
        let d = Device { name: if name.trim().is_empty() { "Phone".into() } else { name }, ..Device::new() };
        id.clone_from(&d.id);
        fresh = Some(d.secret());
        shared.devices.lock().unwrap().push(d.clone());
        (shared.send)(Event::Paired(d));
    }
    let line = Arc::new(Line { id, session: Mutex::new(session), out });
    shared.online.lock().unwrap().push(line.clone());
    (shared.send)(Event::Connected);
    run(shared, &mut ws, &line, fresh);
    shared.online.lock().unwrap().retain(|l| !Arc::ptr_eq(l, &line));
    (shared.send)(Event::Gone);
    let _ = ws.close(None);
    let _ = ws.flush();
    true
}

fn run(shared: &Shared, ws: &mut WebSocket<TcpStream>, line: &Line, fresh: Option<String>) {
    let tell = |ws: &mut WebSocket<TcpStream>, json: &str| {
        let mut session = line.session.lock().unwrap();
        ws.send(Message::binary(session.seal(json.as_bytes()))).is_ok()
    };
    let (here, own) = (line.out.local_addr().ok().map(|a| a.ip()), net::adapters());
    let through_tailscale = net::tailscale(&own).is_some_and(|a| Some(IpAddr::V4(a.ip)) == here);
    let at = addresses(here, &shared.name, &own, shared.tailscale.load(Ordering::SeqCst));
    let hi = serde_json::json!({ "ok": 1, "name": shared.name, "secret": fresh, "at": at });
    if !tell(ws, &hi.to_string()) {
        return;
    }
    if ws.get_ref().set_read_timeout(Some(Duration::from_millis(60))).is_err() {
        return;
    }
    let (mut seen, mut heard) = (0, Instant::now());
    // More commands than fingers can give: drop the rest.
    let (mut budget, mut filled) = (120.0_f64, Instant::now());
    loop {
        if shared.stop.load(Ordering::SeqCst) || heard.elapsed() > Duration::from_secs(40) {
            return;
        }
        let gone = through_tailscale && !shared.tailscale.load(Ordering::SeqCst);
        if gone || !shared.devices.lock().unwrap().iter().any(|d| d.id == line.id) {
            return;
        }
        let news = {
            let s = shared.state.lock().unwrap();
            if s.0 != seen {
                seen = s.0;
                Some(s.1.clone())
            } else {
                None
            }
        };
        if let Some(json) = news {
            if !tell(ws, &json) {
                return;
            }
        }
        match ws.read() {
            Ok(Message::Binary(b)) => {
                heard = Instant::now();
                let Some(plain) = line.session.lock().unwrap().open(&b) else { return };
                budget = (budget + filled.elapsed().as_secs_f64() * 90.0).min(120.0);
                filled = Instant::now();
                if budget < 1.0 {
                    continue;
                }
                budget -= 1.0;
                // The phone wants to know if this connection still works.
                if plain == br#"{"c":"alive"}"# {
                    if !tell(ws, r#"{"alive":1}"#) {
                        return;
                    }
                } else if let Some(c) = Command::parse(&plain) {
                    (shared.send)(Event::Command(c));
                }
            }
            Ok(Message::Ping(_) | Message::Pong(_)) => {}
            Ok(_) => return,
            Err(Error::Io(e)) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(_) => return,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hosts() {
        for ok in ["192.168.1.20:48710", "10.0.0.2:48710", "my-ally.local:48710"] {
            assert!(good_host(ok, 48710, &[]), "{ok}");
        }
        for bad in [
            "evil.com:48710",
            "192.168.1.20",
            "8.8.8.8:48710",
            "x.local.evil.com:48710",
            ".local:48710",
            "-x.local:48710",
            "my.ally.local:48710",
            "",
            "192.168.1.20:80",
        ] {
            assert!(!good_host(bad, 48710, &[]), "{bad}");
        }
    }
    #[test]
    fn known_addresses() {
        let ip = "192.168.1.20".parse().ok();
        assert_eq!(addresses(ip, "MY-Ally", &[], true), ["192.168.1.20", "my-ally.local"]);
        for bad in ["", "Sam's PC", "ally.lan", "-ally", "ally_1"] {
            assert_eq!(addresses(ip, bad, &[], true), ["192.168.1.20"], "{bad}");
        }
    }
}
