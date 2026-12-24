//! The networks this device is on, and who may connect from them.

use std::net::{IpAddr, Ipv4Addr, UdpSocket};

#[derive(Clone, Debug, PartialEq)]
pub struct Adapter {
    pub ip: Ipv4Addr,
    /// How many bits of the address are the same in the whole network.
    pub prefix: u8,
    /// Tailscale, a private network over the internet between someone's own devices.
    pub tailscale: bool,
    /// Windows' name for it.
    id: String,
}

impl Adapter {
    fn reaches(&self, peer: Ipv4Addr) -> bool {
        let mask = u32::MAX.checked_shl(32 - u32::from(self.prefix.min(32))).unwrap_or(0);
        mask != 0 && u32::from(self.ip) & mask == u32::from(peer) & mask
    }
    /// Whether Windows treats this network as public. Its firewall then usually
    /// keeps phones out.
    pub fn is_public(&self) -> bool {
        imp::is_public(&self.id).unwrap_or(false)
    }
}

pub fn adapters() -> Vec<Adapter> {
    imp::adapters().into_iter().filter(|a| !a.ip.is_loopback() && !a.ip.is_unspecified()).collect()
}
pub fn tailscale(all: &[Adapter]) -> Option<&Adapter> {
    all.iter().find(|a| a.tailscale)
}
/// The adapter that phones nearby can reach. Nothing is sent to find it.
pub fn nearby(all: &[Adapter]) -> Option<&Adapter> {
    let route = || {
        let s = UdpSocket::bind("0.0.0.0:0").ok()?;
        s.connect("192.0.2.1:9").ok()?;
        Some(s.local_addr().ok()?.ip())
    };
    let used = route();
    let mut near = all.iter().filter(|a| !a.tailscale && !a.ip.is_link_local());
    // Everything may go through Tailscale. Then it is the first ordinary one.
    near.clone().find(|a| Some(IpAddr::V4(a.ip)) == used).or_else(|| near.next())
}

pub fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => v.is_private() || v.is_link_local() || v.is_loopback(),
        IpAddr::V6(v) => v.is_loopback(),
    }
}
/// The addresses Tailscale gives out. Some internet providers use them too.
fn is_shared(ip: Ipv4Addr) -> bool {
    ip.octets()[0] == 100 && ip.octets()[1] & 0xc0 == 64
}

/// Only someone in the same network, never the internet. `here` is the address
/// of this device that `peer` has reached.
pub fn may_connect(peer: IpAddr, here: IpAddr, all: &[Adapter], tailscale: bool) -> bool {
    let (IpAddr::V4(p), IpAddr::V4(h)) = (peer, here) else { return is_private(peer) };
    match all.iter().find(|a| a.ip == h) {
        Some(a) if a.tailscale => tailscale && is_shared(p),
        Some(a) => is_private(peer) || a.reaches(p),
        None => is_private(peer),
    }
}

#[cfg(windows)]
mod imp {
    use super::Adapter;
    use std::net::Ipv4Addr;
    use windows::Win32::{
        NetworkManagement::{
            IpHelper::{
                GetAdaptersAddresses, GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER,
                GAA_FLAG_SKIP_MULTICAST, IP_ADAPTER_ADDRESSES_LH,
            },
            Ndis::IfOperStatusUp,
        },
        Networking::{
            NetworkListManager::{INetworkListManager, NetworkListManager, NLM_NETWORK_CATEGORY_PUBLIC},
            WinSock::{AF_INET, SOCKADDR_IN},
        },
        System::Com::{CoCreateInstance, CLSCTX_ALL},
    };

    pub fn adapters() -> Vec<Adapter> {
        let flags =
            GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER | GAA_FLAG_INCLUDE_GATEWAYS;
        let mut size = 16 * 1024u32;
        let mut buf: Vec<u64> = vec![];
        // A second and third time, should the list be longer than the space for it.
        let done = (0..3).any(|_| {
            buf = vec![0; size as usize / 8 + 1];
            size = (buf.len() * 8) as u32;
            unsafe {
                GetAdaptersAddresses(AF_INET.0.into(), flags, None, Some(buf.as_mut_ptr().cast()), &mut size) == 0
            }
        });
        let mut list = vec![];
        let mut next: *const IP_ADAPTER_ADDRESSES_LH = if done { buf.as_ptr().cast() } else { std::ptr::null() };
        // The list and all it points to lie in `buf`, which stays until the end.
        while let Some(a) = unsafe { next.as_ref() } {
            next = a.Next;
            let text = |p: windows::core::PWSTR| unsafe { p.to_string() }.unwrap_or_default();
            let mut address = a.FirstUnicastAddress;
            while let Some(u) = unsafe { address.as_ref() } {
                address = u.Next;
                let Some(s) = (unsafe { u.Address.lpSockaddr.as_ref() }) else { continue };
                if a.OperStatus != IfOperStatusUp || s.sa_family != AF_INET {
                    continue;
                }
                let four = unsafe { (*u.Address.lpSockaddr.cast::<SOCKADDR_IN>()).sin_addr.S_un.S_addr };
                let found = Adapter {
                    ip: Ipv4Addr::from(four.to_ne_bytes()),
                    prefix: u.OnLinkPrefixLength,
                    tailscale: text(a.Description).starts_with("Tailscale"),
                    id: unsafe { a.AdapterName.to_string() }.unwrap_or_default(),
                };
                list.push((a.FirstGatewayAddress.is_null(), found));
            }
        }
        // First those that lead somewhere. Virtual ones usually don't.
        list.sort_by_key(|(nowhere, _)| *nowhere);
        list.into_iter().map(|(_, a)| a).collect()
    }

    pub fn is_public(id: &str) -> Option<bool> {
        unsafe {
            let all: INetworkListManager = CoCreateInstance(&NetworkListManager, None, CLSCTX_ALL).ok()?;
            let list = all.GetNetworkConnections().ok()?;
            loop {
                let mut one = [None];
                let _ = list.Next(&mut one, None);
                let c = one[0].take()?;
                let guid = format!("{:?}", c.GetAdapterId().ok()?);
                if guid.eq_ignore_ascii_case(id.trim_matches(['{', '}'])) {
                    return Some(c.GetNetwork().ok()?.GetCategory().ok()? == NLM_NETWORK_CATEGORY_PUBLIC);
                }
            }
        }
    }
}

#[cfg(unix)]
mod imp {
    use super::Adapter;
    use std::{ffi::CStr, net::Ipv4Addr};

    pub fn adapters() -> Vec<Adapter> {
        let (mut all, mut list) = (std::ptr::null_mut(), vec![]);
        if unsafe { libc::getifaddrs(&mut all) } != 0 {
            return list;
        }
        let mut next = all;
        while let Some(a) = unsafe { next.as_ref() } {
            next = a.ifa_next;
            let up = a.ifa_flags & libc::IFF_UP as libc::c_uint != 0;
            if !up || a.ifa_addr.is_null() || a.ifa_netmask.is_null() {
                continue;
            }
            if i32::from(unsafe { (*a.ifa_addr).sa_family }) != libc::AF_INET {
                continue;
            }
            let four = |p: *mut libc::sockaddr| unsafe { (*p.cast::<libc::sockaddr_in>()).sin_addr.s_addr };
            let ip = Ipv4Addr::from(four(a.ifa_addr).to_ne_bytes());
            let id = unsafe { CStr::from_ptr(a.ifa_name) }.to_string_lossy().into_owned();
            list.push(Adapter {
                ip,
                prefix: four(a.ifa_netmask).count_ones() as u8,
                // A Mac doesn't give it a name of its own.
                tailscale: id.starts_with("tailscale") || (id.starts_with("utun") && super::is_shared(ip)),
                id,
            });
        }
        unsafe { libc::freeifaddrs(all) };
        list
    }
    /// There is no such thing here.
    pub fn is_public(_: &str) -> Option<bool> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on(ip: &str, prefix: u8, tailscale: bool) -> Adapter {
        Adapter { ip: ip.parse().unwrap(), prefix, tailscale, id: String::new() }
    }
    #[test]
    fn only_the_same_network() {
        let all = [on("192.168.1.20", 24, false), on("203.0.113.7", 25, false), on("100.101.102.103", 32, true)];
        let may = |peer: &str, here: &str, ts| may_connect(peer.parse().unwrap(), here.parse().unwrap(), &all, ts);
        // Private addresses, as before.
        for peer in ["192.168.1.4", "10.0.0.9", "172.20.10.1", "127.0.0.1"] {
            assert!(may(peer, "192.168.1.20", false), "{peer}");
        }
        // Networks that give out other addresses, such as offices.
        assert!(may("203.0.113.100", "203.0.113.7", false));
        for peer in ["203.0.113.200", "8.8.8.8", "172.32.0.1", "2001:db8::1"] {
            assert!(!may(peer, "203.0.113.7", true), "{peer}");
            assert!(!may(peer, "192.168.1.20", true), "{peer}");
        }
        // Tailscale, only if it is turned on, and only through Tailscale itself.
        assert!(may("100.64.0.9", "100.101.102.103", true));
        assert!(!may("100.64.0.9", "100.101.102.103", false));
        assert!(!may("100.64.0.9", "192.168.1.20", true));
        for peer in ["192.168.1.4", "100.128.0.1", "100.63.0.1", "8.8.8.8"] {
            assert!(!may(peer, "100.101.102.103", true), "{peer}");
        }
        // An address that has just gone.
        assert!(may("192.168.1.4", "192.168.7.7", false) && !may("203.0.113.100", "203.0.113.8", true));
    }
    #[test]
    fn sizes_of_networks() {
        assert!(on("10.1.2.3", 8, false).reaches("10.200.0.1".parse().unwrap()));
        assert!(!on("10.1.2.3", 32, false).reaches("10.1.2.4".parse().unwrap()));
        assert!(!on("10.1.2.3", 0, false).reaches("8.8.8.8".parse().unwrap()), "never everyone");
    }
    #[test]
    fn this_device() {
        for a in adapters() {
            assert!(a.prefix <= 32 && !a.ip.is_loopback(), "{a:?}");
        }
    }
    #[test]
    #[cfg(windows)]
    fn windows_knows_the_kind_of_network() {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        let all: Vec<_> = adapters().iter().map(|a| (a.clone(), imp::is_public(&a.id))).collect();
        assert!(all.iter().any(|(_, public)| public.is_some()), "{all:?}");
        assert_eq!(imp::is_public("{00000000-0000-0000-0000-000000000000}"), None);
    }
}
