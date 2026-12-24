//! How a phone proves it is paired, and how its messages are protected.
//!
//! Every phone has its own random key, handed over once in the QR code. For
//! each connection both sides send a random number, and two keys (one per
//! direction) are derived from those and the phone's key. Messages are sealed
//! with XSalsa20-Poly1305 (NaCl's "secretbox") and a counter as the nonce, so
//! nobody without the key can read, change, repeat or reorder them.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use crypto_secretbox::{
    aead::{generic_array::GenericArray, Aead},
    KeyInit, XSalsa20Poly1305,
};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use sha2::{Digest, Sha512};

pub type Key = [u8; 32];

pub fn random<const N: usize>() -> [u8; N] {
    let mut b = [0; N];
    getrandom::fill(&mut b).expect("the system has no random numbers");
    b
}
pub fn encode(b: &[u8]) -> String {
    B64.encode(b)
}
pub fn decode<const N: usize>(s: &str) -> Option<[u8; N]> {
    B64.decode(s).ok()?.try_into().ok()
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    #[serde(serialize_with = "save_key", deserialize_with = "load_key")]
    pub key: Key,
}

impl Device {
    pub fn new() -> Self {
        Self { id: encode(&random::<9>()), name: String::new(), key: random() }
    }
    /// What goes after the # in the pairing address. Browsers never send it.
    pub fn secret(&self) -> String {
        format!("{}.{}", self.id, encode(&self.key))
    }
}

fn save_key<S: Serializer>(k: &Key, s: S) -> Result<S::Ok, S::Error> {
    s.serialize_str(&B64.encode(protect(k)))
}
fn load_key<'de, D: Deserializer<'de>>(d: D) -> Result<Key, D::Error> {
    let raw = B64.decode(String::deserialize(d)?).map_err(serde::de::Error::custom)?;
    unprotect(&raw).and_then(|k| k.try_into().ok()).ok_or_else(|| serde::de::Error::custom("unreadable key"))
}

/// Windows encrypts the stored keys for this user account.
#[cfg(windows)]
fn dpapi(data: &[u8], lock: bool) -> Option<Vec<u8>> {
    use windows::Win32::{
        Foundation::{LocalFree, HLOCAL},
        Security::Cryptography::*,
    };
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        let r = if lock {
            CryptProtectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        } else {
            CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        };
        r.ok()?;
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(Some(HLOCAL(out.pbData as *mut _)));
        Some(v)
    }
}
#[cfg(windows)]
fn protect(k: &[u8]) -> Vec<u8> {
    dpapi(k, true).unwrap_or_default()
}
#[cfg(windows)]
fn unprotect(b: &[u8]) -> Option<Vec<u8>> {
    dpapi(b, false)
}
#[cfg(not(windows))]
fn protect(k: &[u8]) -> Vec<u8> {
    k.to_vec()
}
#[cfg(not(windows))]
fn unprotect(b: &[u8]) -> Option<Vec<u8>> {
    Some(b.to_vec())
}

fn derive(label: &[u8; 12], key: &Key, server: &[u8; 16], client: &[u8; 16]) -> XSalsa20Poly1305 {
    let mut h = Sha512::new();
    h.update(label);
    h.update(key);
    h.update(server);
    h.update(client);
    XSalsa20Poly1305::new(GenericArray::from_slice(&h.finalize()[..32]))
}

/// One protected connection, seen from the handheld.
pub struct Session {
    incoming: XSalsa20Poly1305,
    outgoing: XSalsa20Poly1305,
    received: u64,
    sent: u64,
}

fn nonce(n: u64) -> [u8; 24] {
    let mut b = [0; 24];
    b[..8].copy_from_slice(&n.to_le_bytes());
    b
}

impl Session {
    pub fn new(key: &Key, server: &[u8; 16], client: &[u8; 16]) -> Self {
        Self {
            incoming: derive(b"bumperr1 c2s", key, server, client),
            outgoing: derive(b"bumperr1 s2c", key, server, client),
            received: 0,
            sent: 0,
        }
    }
    pub fn open(&mut self, sealed: &[u8]) -> Option<Vec<u8>> {
        let plain = self.incoming.decrypt(GenericArray::from_slice(&nonce(self.received)), sealed).ok()?;
        self.received += 1;
        Some(plain)
    }
    pub fn seal(&mut self, plain: &[u8]) -> Vec<u8> {
        let out =
            self.outgoing.encrypt(GenericArray::from_slice(&nonce(self.sent)), plain).expect("sealing can't fail");
        self.sent += 1;
        out
    }
    #[cfg(test)]
    pub fn phone(key: &Key, server: &[u8; 16], client: &[u8; 16]) -> Self {
        let s = Self::new(key, server, client);
        Self { incoming: s.outgoing, outgoing: s.incoming, received: 0, sent: 0 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_right_key_in_the_right_order() {
        let (k, s, c) = (random(), random(), random());
        let (mut phone, mut here) = (Session::phone(&k, &s, &c), Session::new(&k, &s, &c));
        let (one, two) = (phone.seal(b"one"), phone.seal(b"two"));
        assert!(here.open(&two).is_none(), "out of order");
        assert_eq!(here.open(&one).unwrap(), b"one");
        assert!(here.open(&one).is_none(), "repeated");
        let mut bent = two.clone();
        bent[3] ^= 1;
        assert!(here.open(&bent).is_none(), "changed");
        assert_eq!(here.open(&two).unwrap(), b"two");
        assert!(Session::new(&random(), &s, &c).open(&one).is_none(), "other key");
        assert!(Session::new(&k, &random(), &c).open(&one).is_none(), "other connection");
        let back = here.seal(b"x");
        assert!(here.open(&back).is_none(), "sent back to us");
    }

    #[test]
    fn stored_keys_come_back() {
        let d = Device::new();
        let again: Device = serde_json::from_str(&serde_json::to_string(&d).unwrap()).unwrap();
        assert_eq!(again.key, d.key);
    }
}
