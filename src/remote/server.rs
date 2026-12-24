use super::{
    command::Command,
    crypto::{decode, encode, random, Device, Session},
};
use serde::Deserialize;
use std::{
    collections::HashMap,
    io::{ErrorKind, Read, Write},
    net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream, UdpSocket},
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
}

struct Shared {
    devices: Mutex<Vec<Device>>,
    pending: Mutex<Option<(Device, Instant)>>,
    failures: Mutex<HashMap<IpAddr, (u32, Instant)>>,
    state: Mutex<(u64, String)>,
    stop: AtomicBool,
    open: AtomicUsize,
    online: Mutex<Vec<String>>,
    name: String,
    send: Box<dyn Fn(Event) + Send + Sync>,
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
        *self.shared.pending.lock().unwrap() = Some((d.clone(), Instant::now()));
        d
    }
    pub fn stop_pairing(&self) {
        *self.shared.pending.lock().unwrap() = None;
    }
    /// Removes a phone. An open connection of it ends too.
    pub fn forget(&self, id: &str) {
        self.shared.devices.lock().unwrap().retain(|d| d.id != id);
    }
    pub fn online(&self) -> Vec<String> {
        self.shared.online.lock().unwrap().clone()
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
        self.shared.stop.store(true, Ordering::SeqCst);
        // Wakes the thread that waits for connections, so it notices.
        let _ =
            TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, self.port)), Duration::from_millis(300));
    }
}

/// The handheld's address on the home network. Nothing is sent to find it.
pub fn local_address() -> Option<Ipv4Addr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.0.2.1:9").ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if is_home(ip.into()) => Some(ip),
        _ => None,
    }
}

/// Home networks only: never answer someone on the internet.
fn is_home(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => v.is_private() || v.is_link_local() || v.is_loopback(),
        IpAddr::V6(v) => v.is_loopback(),
    }
}

/// The address the phone used has to be a number or a .local name. A web page
/// elsewhere that points its own name at the handheld is turned away.
fn good_host(host: &str, port: u16) -> bool {
    let name = match host.rsplit_once(':') {
        Some((n, p)) if p.parse() == Ok(port) => n,
        _ => return false,
    };
    name.parse::<Ipv4Addr>().is_ok_and(|ip| is_home(ip.into()))
        || name
            .strip_suffix(".local")
            .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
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
    let peer = s.peer_addr()?.ip();
    if !is_home(peer) {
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
    let Some(host) = host.filter(|h| good_host(h, port)) else {
        return reply(&mut s, "403 Forbidden", "text/plain", b"");
    };
    if path != "/ws" {
        return match asset(path.split('?').next().unwrap_or("")) {
            Some((kind, body)) => reply(&mut s, "200 OK", kind, body),
            None => reply(&mut s, "404 Not Found", "text/plain", b"Not here"),
        };
    }
    // Only our own page may open the connection, not another site in the phone.
    let (Some(key), true) = (ws_key, origin == Some(format!("http://{host}"))) else {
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
        Ok(_) => None,
        Err(_) => return true,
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
    shared.online.lock().unwrap().push(id.clone());
    (shared.send)(Event::Connected);
    run(shared, &mut ws, &mut session, &id, fresh);
    let mut on = shared.online.lock().unwrap();
    if let Some(i) = on.iter().position(|x| *x == id) {
        on.swap_remove(i);
    }
    drop(on);
    (shared.send)(Event::Gone);
    let _ = ws.close(None);
    let _ = ws.flush();
    true
}

fn run(shared: &Shared, ws: &mut WebSocket<TcpStream>, session: &mut Session, id: &str, fresh: Option<String>) {
    let hi = serde_json::json!({ "ok": 1, "name": shared.name, "secret": fresh }).to_string();
    if ws.send(Message::binary(session.seal(hi.as_bytes()))).is_err() {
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
        if !shared.devices.lock().unwrap().iter().any(|d| d.id == id) {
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
            if ws.send(Message::binary(session.seal(json.as_bytes()))).is_err() {
                return;
            }
        }
        match ws.read() {
            Ok(Message::Binary(b)) => {
                heard = Instant::now();
                let Some(plain) = session.open(&b) else { return };
                budget = (budget + filled.elapsed().as_secs_f64() * 90.0).min(120.0);
                filled = Instant::now();
                if budget < 1.0 {
                    continue;
                }
                budget -= 1.0;
                if let Some(c) = Command::parse(&plain) {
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
            assert!(good_host(ok, 48710), "{ok}");
        }
        for bad in [
            "evil.com:48710",
            "192.168.1.20",
            "8.8.8.8:48710",
            "x.local.evil.com:48710",
            ".local:48710",
            "",
            "192.168.1.20:80",
        ] {
            assert!(!good_host(bad, 48710), "{bad}");
        }
    }
    #[test]
    fn home_only() {
        assert!(is_home("192.168.0.4".parse().unwrap()));
        for bad in ["8.8.8.8", "172.32.0.1", "100.64.0.1", "2001:db8::1"] {
            assert!(!is_home(bad.parse().unwrap()), "{bad}");
        }
    }
}
