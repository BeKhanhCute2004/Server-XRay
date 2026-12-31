//! Windows Firewall: what its rules mean for one program at one port.

use std::collections::BTreeSet;

/// How it stands for one kind of network: on, blocks what no rule allows, blocks everything
#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub(crate) struct Wall {
    pub on: bool,
    pub closed: bool,
    pub sealed: bool,
}
/// The networks in use now as a sum (1 Domain, 2 Private, 4 Public), and how the firewall stands for all of them
pub(crate) fn state(raw: &str) -> (u32, Vec<(u32, Wall)>) {
    let (mut now, mut all) = (0, vec![]);
    let yes = |x: &str| matches!(x, "1" | "True");
    for l in raw.lines() {
        let f: Vec<&str> = l.split('\t').collect();
        match f[..] {
            ["now", n, ..] => now = n.parse().unwrap_or(0),
            ["profile", n, on, then, .., sealed] => {
                all.push((n.parse().unwrap_or(0), Wall { on: yes(on), closed: then == "0", sealed: yes(sealed) }))
            }
            _ => {}
        }
    }
    (now, all)
}

/// "4" -> "Public"; the sum of all three is every network there is
pub(crate) fn places(bits: u32) -> String {
    let on: Vec<&str> = [(1, "Domain"), (2, "Private"), (4, "Public")].iter().filter(|x| bits & x.0 != 0).map(|x| x.1).collect();
    if on.len() == 3 {
        "mọi loại mạng".into()
    } else {
        on.join(", ")
    }
}
/// From whom a rule takes calls
pub(crate) fn whom(raw: &str) -> String {
    match raw {
        "" | "*" => EVERYONE.into(),
        "LocalSubnet" => "máy cùng mạng".into(),
        x => x
            .split(',')
            .map(|a| a.trim_end_matches("/255.255.255.255").replace("LocalSubnet", "máy cùng mạng"))
            .take(6)
            .collect::<Vec<_>>()
            .join(", "),
    }
}
const EVERYONE: &str = "mọi máy";

/// A rule for calls that come in
#[derive(Default, Debug, PartialEq)]
pub(crate) struct Rule {
    pub blocks: bool,
    /// The kinds of network it counts in
    pub bits: u32,
    pub from: String,
    pub app: String,
    pub service: String,
    pub name: String,
}
impl Rule {
    /// The way Windows keeps it: "v2.31|Action=Allow|Active=TRUE|Dir=In|Protocol=6|Profile=Domain|LPort=5432|App=C:\a.exe|Name=x|". None when it has nothing to do with this port.
    pub fn kept(raw: &str, port: u32) -> Option<Rule> {
        let (mut r, mut from, mut ports) = (Rule::default(), vec![], vec![]);
        for (k, v) in raw.split('|').filter_map(|x| x.split_once('=')) {
            match k {
                "Action" => r.blocks = v == "Block",
                "Active" if v != "TRUE" => return None,
                "Dir" if v != "In" => return None,
                "Protocol" if v != "6" => return None,
                "Profile" => r.bits |= [("Domain", 1), ("Private", 2), ("Public", 4)].iter().find(|x| x.0 == v).map_or(0, |x| x.1),
                "App" => r.app = v.to_lowercase(),
                "Svc" => r.service = v.to_lowercase(),
                "Name" => r.name = v.into(),
                _ if k.starts_with("LPort") => ports.push(v),
                _ if k.starts_with("RA4") || k.starts_with("RA6") => from.push(v),
                _ => {}
            }
        }
        // "5432", or "5000-5010". Words like "RPC" stand for numbers that change.
        let has = |x: &&str| {
            let (a, b) = x.split_once('-').unwrap_or((x, x));
            matches!((a.parse::<u32>(), b.parse::<u32>()), (Ok(a), Ok(b)) if (a..=b).contains(&port))
        };
        if !ports.is_empty() && !ports.iter().any(has) {
            return None;
        }
        from.dedup();
        r.from = from.join(",");
        if r.bits == 0 {
            r.bits = 7;
        }
        Some(r)
    }
    /// Whether it speaks of this program. A rule of an app from the store says nothing about any other program.
    pub fn fits(&self, exes: &[String], services: &[String]) -> bool {
        !self.name.starts_with("@{")
            && (self.app.is_empty() || self.app == "*" || exes.contains(&self.app))
            && (self.service.is_empty() || self.service == "*" || services.contains(&self.service))
    }
    pub fn counts(&self, now: u32) -> bool {
        now == 0 || self.bits & now != 0
    }
}

/// Who gets through to a port that is open on every address
#[derive(Debug, PartialEq)]
pub(crate) enum Way {
    Off,
    Shut,
    All,
    Some(Vec<String>),
}
/// `rules`: those that fit. None when nobody knows how the firewall stands.
pub(crate) fn way(now: u32, walls: &[(u32, Wall)], rules: &[Rule]) -> Option<Way> {
    let guard: Vec<Wall> = walls.iter().filter(|w| now & w.0 != 0).map(|w| w.1).collect();
    let live = || rules.iter().filter(|r| r.counts(now));
    let from: BTreeSet<String> = live().filter(|r| !r.blocks).map(|r| whom(&r.from)).collect();
    // A rule that blocks goes before all that allow.
    let shut = live().any(|r| r.blocks && matches!(r.from.as_str(), "" | "*"));
    if guard.is_empty() {
        None
    } else if guard.iter().any(|w| !w.on) {
        Some(Way::Off)
    } else if shut || guard.iter().all(|w| w.sealed) || from.is_empty() && guard.iter().all(|w| w.closed) {
        Some(Way::Shut)
    } else if from.is_empty() || from.contains(EVERYONE) {
        Some(Way::All)
    } else {
        Some(Way::Some(from.into_iter().collect()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RULE: &str = r"v2.31|Action=Allow|Active=TRUE|Dir=In|Protocol=6|Profile=Domain|Profile=Private|LPort=1433|LPort=5000-5010|RA4=LocalSubnet|RA6=LocalSubnet|App=C:\Sql\sqlservr.exe|Name=SQL|Desc=a=b|EmbedCtxt=x|";

    #[test]
    fn a_rule_is_read_the_way_windows_keeps_it() {
        let r = Rule::kept(RULE, 1433).unwrap();
        assert_eq!(r, Rule { bits: 3, from: "LocalSubnet".into(), app: r"c:\sql\sqlservr.exe".into(), name: "SQL".into(), ..Default::default() });
        assert!(Rule::kept(RULE, 5005).is_some());
        assert!(Rule::kept(RULE, 5432).is_none(), "another port");
        for (a, b) in [("Dir=In", "Dir=Out"), ("Active=TRUE", "Active=FALSE"), ("Protocol=6", "Protocol=17"), ("LPort=1433", "LPort=RPC")] {
            assert!(Rule::kept(&RULE.replace(a, b), 1433).is_none(), "{b}");
        }
        // Without a port it is about the whole program, without a network about all of them.
        let any = Rule::kept(r"v2.31|Action=Block|Active=TRUE|Dir=In|App=C:\a.exe|Name=x|", 80).unwrap();
        assert!(any.blocks && any.bits == 7 && any.from.is_empty());
        assert!(any.fits(&[r"c:\a.exe".into()], &[]) && !any.fits(&[r"c:\b.exe".into()], &[]));
        let service = Rule { service: "w3svc".into(), ..Default::default() };
        assert!(service.fits(&[], &["w3svc".into()]) && !service.fits(&[], &["was".into()]));
        assert!(!Rule { name: "@{Microsoft.x?ms-resource://y}".into(), ..Default::default() }.fits(&[], &[]));
    }

    #[test]
    fn who_gets_through() {
        let (now, walls) = state("now\t4\nprofile\t1\t1\t0\t0\nprofile\t2\t1\t0\t0\nprofile\t4\t1\t0\t0\n");
        assert_eq!((now, walls.len(), walls[2]), (4, 3, (4, Wall { on: true, closed: true, sealed: false })));
        let rule = |from: &str, bits| Rule { from: from.into(), bits, ..Default::default() };
        assert_eq!(way(now, &walls, &[]), Some(Way::Shut), "no rule lets anybody in");
        assert_eq!(way(now, &walls, &[rule("", 2)]), Some(Way::Shut), "a rule for another kind of network");
        assert_eq!(way(now, &walls, &[rule("*", 7)]), Some(Way::All));
        assert_eq!(
            way(now, &walls, &[rule("10.0.0.5/255.255.255.255", 7), rule("LocalSubnet", 4)]),
            Some(Way::Some(vec!["10.0.0.5".into(), "máy cùng mạng".into()]))
        );
        assert_eq!(way(now, &walls, &[rule("", 7), Rule { blocks: true, ..rule("", 7) }]), Some(Way::Shut), "a block goes first");
        let with = |w: Wall| [(4, w)];
        assert_eq!(way(4, &with(Wall { on: false, closed: true, sealed: false }), &[]), Some(Way::Off));
        assert_eq!(way(4, &with(Wall { on: true, closed: false, sealed: false }), &[]), Some(Way::All));
        assert_eq!(way(4, &with(Wall { on: true, closed: true, sealed: true }), &[rule("", 7)]), Some(Way::Shut));
        assert_eq!(way(0, &walls, &[]), None);
        assert_eq!(state(""), (0, vec![]));
    }
}
