//! Who talks to whom: with other machines, and between the programs and containers of this one.
use crate::kube::Way;
use crate::model::Talk;
use crate::parse::{kernel_addr, pids, scope, socket, split_addr};
use std::collections::{BTreeMap, HashMap, HashSet};

/// Far addresses kept in a scan. What this machine calls comes first, then its own network, then the public.
pub(crate) const MAX_TALKS: usize = 600;

/// What the rest of the scan already knows.
pub(crate) struct Known<'a> {
    /// Addresses of this machine
    pub own: &'a [String],
    /// Which program or container each process belongs to
    pub procs: &'a HashMap<u32, String>,
    /// Port number to every address it listens on, with its node
    pub listening: &'a HashMap<String, Vec<(String, String)>>,
    /// Container and the port inside it, to the port of this machine that leads there
    pub published: &'a HashMap<(String, String), String>,
    /// Addresses that lead to pods, by address and port
    pub ways: &'a HashMap<(String, String), Way>,
    /// Addresses of containers to their nodes; the scan section adds those it sees.
    pub ips: HashMap<String, String>,
}

#[derive(Default)]
pub(crate) struct Heard {
    pub far: Vec<Talk>,
    /// Calls that stay inside this machine: who calls, the port or container called, how many connections
    pub near: BTreeMap<(String, String), usize>,
    /// Connections of each port of this machine
    pub per_port: BTreeMap<String, usize>,
    /// Addresses of containers, also of those whose own list nobody could ask
    pub ips: BTreeMap<String, String>,
    /// Open connections that were read, and how many there really are when they were too many to read
    pub count: usize,
    pub crowd: Option<usize>,
}

/// Home networks and the like: an address nobody has to themselves in the world.
pub(crate) fn private(ip: &str) -> bool {
    match ip.parse() {
        Ok(std::net::IpAddr::V4(a)) => a.is_private() || a.is_link_local() || a.octets()[0] == 100 && a.octets()[1] & 0xc0 == 64,
        Ok(std::net::IpAddr::V6(a)) => a.segments()[0] & 0xfe00 == 0xfc00 || a.segments()[0] & 0xffc0 == 0xfe80,
        Err(_) => false,
    }
}

type Key = (String, String, bool, String);
#[derive(Default)]
struct Far(BTreeMap<Key, [usize; 3]>);
impl Far {
    fn add(&mut self, ip: &str, port: &str, out: bool, who: &str, [open, past, stuck]: [usize; 3]) {
        let t = self.0.entry((ip.into(), port.into(), out, who.into())).or_default();
        *t = [t[0] + open, t[1] + past, t[2] + stuck];
    }
}

/// `talk` together with the calls that were only just made when it was written and that nobody had answered by the end of the scan either: the
/// same call is still there in `late`, or the kernel had to send one to that place again.
pub(crate) fn patient(talk: &str, late: &str) -> String {
    let late: HashSet<&str> = late.lines().filter_map(|l| l.split_once(' ')).map(|x| x.1).collect();
    let more = talk.lines().filter_map(|l| {
        let call = l.strip_prefix("1 ")?;
        let (to, _) = call.rsplit_once(' ').filter(|_| call.contains(" 00 out "))?;
        let sure = to.replacen(" 00 ", " 02 ", 1);
        (late.contains(call) || late.contains(sure.as_str())).then(|| format!("1 {sure}"))
    });
    talk.lines().map(String::from).chain(more).collect::<Vec<_>>().join("\n")
}

/// `conn` is what `ss` said about open connections, `wait` about those nobody answers, `talk` what the kernel's own tables add to that.
/// `boxed` finds the container behind the short ids of `talk`.
pub(crate) fn read(conn: &str, wait: &str, talk: &str, mut k: Known, boxed: impl Fn(&str) -> Option<String>) -> Heard {
    let (mut h, mut far) = (Heard::default(), Far::default());
    let lines: Vec<_> = talk
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split(' ').collect();
            let [n, who, state, way, here, port, there] = f[..] else { return None };
            let (here, _) = split_addr(&kernel_addr(&format!("{here}:{port}"))?)?;
            let (there, port) = split_addr(&kernel_addr(&format!("{there}:{port}"))?)?;
            let who = if who == "-" { None } else { Some(boxed(who)?) };
            Some((n.parse::<usize>().ok()?, who, state, way == "out", here, port, there))
        })
        .collect();
    let own = |a: &str| scope(a) == "local" || k.own.iter().any(|x| x == a);
    for (_, who, _, _, here, ..) in &lines {
        if let Some(c) = who.as_ref().filter(|_| !own(here)) {
            k.ips.entry(here.clone()).or_insert_with(|| c.clone());
        }
    }
    let port_at = |port: &str, addr: &str| {
        let v = k.listening.get(port)?;
        v.iter().find(|(a, _)| a == addr).or_else(|| v.iter().find(|(a, _)| scope(a) == "public")).map(|(_, id)| id.clone())
    };
    let low = |p: &str| p.parse::<u16>().is_ok_and(|p| p < 32768);
    // Nobody has the address of a Service: the kernel hands each call on to one of its pods. If that pod is here, it has a line of its own about
    // the caller. The address the call came from is not always known.
    let took: HashSet<(String, String, String)> = lines.iter().filter(|l| !l.3).map(|l| (l.4.clone(), l.5.clone(), l.6.clone())).collect();
    let led = |ip: &str, port: &str, here: &str| -> Option<String> {
        let to: Vec<_> = k.ways.get(&(ip.to_string(), port.to_string()))?.to.iter().filter_map(|x| split_addr(x)).collect();
        let node = |(a, p): &(String, String)| k.ips.get(a).cloned().or_else(|| own(a).then(|| port_at(p, a)).flatten());
        let sure = to.iter().find(|(a, p)| took.contains(&(a.clone(), p.clone(), here.to_string())));
        sure.or(if to.len() == 1 { to.first() } else { None }).and_then(node)
    };

    for l in conn.lines() {
        if let Some(n) = l.strip_prefix("total ESTAB ") {
            h.crowd = n.parse().ok();
        }
        let Some(x) = socket(l).filter(|x| matches!(x.state, "" | "ESTAB")) else { continue };
        let (Some((la, lp)), Some((pa, pp))) = (split_addr(x.here), split_addr(x.there)) else { continue };
        h.count += 1;
        if let Some(port) = port_at(&lp, &la) {
            *h.per_port.entry(port.clone()).or_default() += 1;
            match k.ips.get(&pa) {
                // The other end is on this machine too, and has a line of its own.
                _ if own(&pa) => {}
                Some(c) => *h.near.entry((c.clone(), port)).or_default() += 1,
                None => far.add(&pa, &lp, false, &port, [1, 0, 0]),
            }
            continue;
        }
        let who = pids(l).first().and_then(|p| k.procs.get(p)).cloned();
        if own(&pa) {
            if let (Some(who), Some(port)) = (who, port_at(&pp, &pa)) {
                *h.near.entry((who, port)).or_default() += 1;
            }
        } else if let Some(c) = k.ips.get(&pa) {
            if let Some(who) = who {
                *h.near.entry((who, c.clone())).or_default() += 1;
            }
        } else {
            // A visitor may outlive the program that let it in; its port says that it came from outside.
            let out = !(low(&lp) && !low(&pp));
            if let (true, Some(who), Some(to)) = (out, &who, led(&pa, &pp, &la)) {
                *h.near.entry((who.clone(), to)).or_default() += 1;
                continue;
            }
            far.add(&pa, if out { &pp } else { &lp }, out, &who.unwrap_or_default(), [1, 0, 0]);
        }
    }

    // Nobody can tell any more who made a call that is over, unless the same program is calling there again.
    let mut callers: HashMap<(String, String), Vec<String>> = HashMap::new();
    for l in wait.lines() {
        let (Some(x), Some(who)) = (socket(l), pids(l).first().and_then(|p| k.procs.get(p))) else { continue };
        callers.extend(split_addr(x.there).map(|to| (to, vec![who.clone()])));
    }
    for (ip, port, out, who) in far.0.keys().filter(|x| x.2 && !x.3.is_empty()) {
        debug_assert!(out);
        let v = callers.entry((ip.clone(), port.clone())).or_default();
        if !v.contains(who) {
            v.push(who.clone());
        }
    }
    for (n, who, state, out, here, port, there) in lines {
        let n = match state {
            "01" => [n, 0, 0],
            "06" => [0, n, 0],
            _ => [0, 0, n],
        };
        if own(&there) {
            // A container that calls the machine it runs on
            if let (Some(c), true, Some(p)) = (who, out && n[0] > 0, port_at(&port, &there)) {
                let e = h.near.entry((c, p)).or_default();
                *e = n[0].max(*e);
            }
            continue;
        }
        if let Some(to) = k.ips.get(&there) {
            // Between two containers the one that calls tells it.
            if let Some(c) = who.filter(|c| out && n[0] > 0 && c != to) {
                *h.near.entry((c, to.clone())).or_default() += n[0];
            }
            continue;
        }
        if let (true, Some(c), Some(to)) = (out && n[2] == 0, &who, led(&there, &port, &here)) {
            if n[0] > 0 && *c != to {
                *h.near.entry((c.clone(), to)).or_default() += n[0];
            }
            continue;
        }
        match who {
            Some(c) if out => far.add(&there, &port, true, &c, n),
            Some(c) => {
                // Visitors knock at a port of this machine and are led on into the container.
                let outer = k.published.get(&(c.clone(), port.clone()));
                let node = outer.and_then(|p| port_at(p, "")).inspect(|id| *h.per_port.entry(id.clone()).or_default() += n[0]);
                far.add(&there, outer.unwrap_or(&port), false, &node.unwrap_or(c), n);
            }
            None if out => {
                let who = callers.get(&(there.clone(), port.clone())).filter(|v| v.len() == 1).map_or("", |v| &v[0]);
                far.add(&there, &port, true, who, n);
            }
            None => far.add(&there, &port, false, &port_at(&port, &here).unwrap_or_default(), n),
        }
    }

    h.far = far
        .0
        .into_iter()
        .filter_map(|((ip, port, out, who), [open, past, stuck])| {
            let number = port.parse().ok()?;
            let way = k.ways.get(&(ip.clone(), port)).filter(|_| out).cloned().unwrap_or_default();
            Some(Talk { ip, port: number, out, who, open, past, stuck, via: way.name, to: way.to })
        })
        .collect();
    h.far.sort_by_cached_key(|t| (!t.out, t.stuck == 0, !private(&t.ip), usize::MAX - t.open, usize::MAX - t.past, t.ip.clone(), t.port));
    h.ips = k.ips.into_iter().collect();
    h
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A machine at 10.0.0.5 that runs an API in a container, its database in another one, and a worker of its own.
    fn heard(conn: &str, wait: &str, talk: &str) -> Heard {
        let own = ["10.0.0.5".to_string(), "172.17.0.1".into()];
        let procs = [(10, "svc:worker"), (11, "svc:nginx")].map(|(p, n)| (p, n.to_string())).into();
        let listening = [
            ("443", "0.0.0.0", "port:tcp:public:443"),
            ("8080", "0.0.0.0", "port:tcp:public:8080"),
            ("5432", "172.17.0.1", "port:tcp:172.17.0.1:5432"),
        ]
        .map(|(p, a, id)| (p.to_string(), vec![(a.to_string(), id.to_string())]))
        .into();
        let published = [(("ctr:api".to_string(), "80".to_string()), "8080".to_string())].into();
        let known = Known {
            own: &own,
            procs: &procs,
            listening: &listening,
            published: &published,
            ways: &HashMap::new(),
            ips: [("172.17.0.3".to_string(), "ctr:db".to_string())].into(),
        };
        read(conn, wait, talk, known, |id| (id == "aaaaaaaaaaaa").then(|| "ctr:api".into()))
    }
    fn far(h: &Heard) -> Vec<String> {
        h.far
            .iter()
            .map(|t| format!("{} {}:{} [{}] {}/{}/{}", if t.out { "to" } else { "from" }, t.ip, t.port, t.who, t.open, t.past, t.stuck))
            .collect()
    }
    fn near(h: &Heard) -> Vec<String> {
        h.near.iter().map(|((a, b), n)| format!("{a} {b} {n}")).collect()
    }

    #[test]
    fn calls_of_programs_and_visitors() {
        let h = heard(
            "Recv-Q Send-Q Local Address:Port Peer Address:Port Process\n\
             0 0 10.0.0.5:443 203.0.113.9:51000 users:((\"nginx\",pid=11,fd=9))\n\
             0 0 10.0.0.5:50110 10.0.0.7:5432 users:((\"worker\",pid=10,fd=3))\n\
             0 0 10.0.0.5:50112 10.0.0.7:5432 users:((\"worker\",pid=10,fd=4))\n\
             0 0 10.0.0.5:50114 10.0.0.8:6379\n\
             0 0 10.0.0.5:9100 10.0.0.9:51844 users:((\"worker\",pid=10,fd=7))\n\
             0 0 172.17.0.1:44000 172.17.0.3:5432 users:((\"worker\",pid=10,fd=8))\n\
             0 0 172.17.0.1:5432 172.17.0.3:40100 users:((\"nginx\",pid=11,fd=5))\n",
            "",
            "",
        );
        // What it calls comes first. Without the right to know who called, the call still counts.
        assert_eq!(
            far(&h),
            [
                "to 10.0.0.7:5432 [svc:worker] 2/0/0",
                "to 10.0.0.8:6379 [] 1/0/0",
                // The program that opened 9100 no longer listens, but its visitor is still here.
                "from 10.0.0.9:9100 [svc:worker] 1/0/0",
                "from 203.0.113.9:443 [port:tcp:public:443] 1/0/0",
            ]
        );
        assert_eq!(near(&h), ["ctr:db port:tcp:172.17.0.1:5432 1", "svc:worker ctr:db 1"]);
        assert_eq!((h.count, h.per_port["port:tcp:public:443"]), (7, 1));
    }

    #[test]
    fn inside_containers() {
        let h = heard(
            "",
            "",
            "3 aaaaaaaaaaaa 01 out 020011AC 1538 030011AC\n\
             2 aaaaaaaaaaaa 01 out 020011AC 01BB 097100CB\n\
             4 aaaaaaaaaaaa 01 in 020011AC 0050 0900000A\n\
             1 aaaaaaaaaaaa 01 out 020011AC 1538 010011AC\n\
             1 aaaaaaaaaaaa 01 in 020011AC 0050 010011AC\n\
             9 bbbbbbbbbbbb 01 out 090011AC 0050 0900000A\n",
        );
        // Visitors of the container came through port 8080 out here.
        assert_eq!(far(&h), ["to 203.0.113.9:443 [ctr:api] 2/0/0", "from 10.0.0.9:8080 [port:tcp:public:8080] 4/0/0"]);
        assert_eq!(near(&h), ["ctr:api ctr:db 3", "ctr:api port:tcp:172.17.0.1:5432 1"]);
        assert_eq!(h.ips["172.17.0.2"], "ctr:api");
        assert_eq!(h.per_port["port:tcp:public:8080"], 4);
    }

    #[test]
    fn calls_that_are_over_and_calls_nobody_answers() {
        let h = heard(
            "0 0 10.0.0.5:50110 10.0.0.7:5432 users:((\"worker\",pid=10,fd=3))\n",
            "0 1 10.0.0.5:50200 10.0.0.66:3306 users:((\"worker\",pid=10,fd=9))\n",
            "7 - 06 out 0500000A 1538 0700000A\n\
             5 - 06 out 0500000A 01BB 097100CB\n\
             8 - 06 in 0500000A 01BB 0900000A\n\
             2 - 02 out 0500000A 0CEA 4200000A\n\
             1 aaaaaaaaaaaa 02 out 020011AC 0CEA 4200000A\n",
        );
        assert_eq!(
            far(&h),
            [
                "to 10.0.0.66:3306 [ctr:api] 0/0/1",
                "to 10.0.0.66:3306 [svc:worker] 0/0/2",
                "to 10.0.0.7:5432 [svc:worker] 1/7/0",
                "to 203.0.113.9:443 [] 0/5/0",
                "from 10.0.0.9:443 [port:tcp:public:443] 0/8/0",
            ]
        );
    }

    /// A program that gives up after a few seconds and calls again is often caught right after it did.
    #[test]
    fn a_call_just_made_counts_when_it_still_waits_later() {
        let wait = "0 1 10.0.0.5:50200 10.0.0.66:3306 users:((\"worker\",pid=10,fd=9))\n";
        let talk = "1 - 06 out 0500000A 1538 0700000A\n\
                    1 - 00 out 0500000A 0CEA 4200000A C418\n\
                    1 - 00 out 0500000A 01BB 097100CB C419\n\
                    1 aaaaaaaaaaaa 00 out 020011AC 0CEA 4200000A C420\n";
        let seen = |late: &str| far(&heard("", wait, &patient(talk, late))).into_iter().filter(|l| !l.ends_with("/0")).collect::<Vec<_>>();
        // Answered in the meantime, or another call altogether
        assert_eq!(seen(""), [""; 0]);
        assert_eq!(seen("1 - 00 out 0500000A 01BB 097100CB C4FF\n"), [""; 0]);
        // The same one, and one that had to be sent again
        assert_eq!(seen("1 - 00 out 0500000A 0CEA 4200000A C418\n"), ["to 10.0.0.66:3306 [svc:worker] 0/0/1"]);
        assert_eq!(
            seen("1 - 02 out 0500000A 0CEA 4200000A\n1 aaaaaaaaaaaa 02 out 020011AC 0CEA 4200000A\n"),
            ["to 10.0.0.66:3306 [ctr:api] 0/0/1", "to 10.0.0.66:3306 [svc:worker] 0/0/1"]
        );
    }
}
