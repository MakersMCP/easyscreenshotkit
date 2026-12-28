"use strict";

// Which addresses a run opens and reads. A run opens the address it is given,
// whatever host it is on, as long as its host's name can be looked up here
// (see below). A steps file's url is that address when the command line gives
// none, but on the public internet alone: one on this machine or its network
// stops the demo, as the file can be someone else's (see fileAloneWords() in
// demo.js). And a run opens what it finds from there
// (a page of the tour, a step's visit, a redirect, a move of a page or of a
// frame in it, a window a page opens, a sitemap, a manifest and its
// screenshots) only while that is a web address on the public internet that
// is not this machine's own, on port 80 or 443 or on the scheme, host and
// port of the address given. So no page, link, redirect, step or manifest
// of a site can send the browser or the kit to an address that is not on
// the public internet, to an address of this machine's own or the IPv6
// network of one (see ownIp()), as the run looks a name up (the browser's
// own lookup is below), nor to another program of a host on the public
// internet, to find what answers there and save it in a screenshot, a demo
// or a report. An address that leads into this machine or its network from
// outside, as the public IPv4 address of a router that turns a connection
// to it back inside, is no address this machine holds, and the run cannot
// tell it from any other on the public internet, nor the rest of the
// user's own network at addresses on the public internet outside the
// networks of this machine's interfaces, as another IPv6 network of the
// same site: MAKERSMCP_REFUSE_ADDRESSES (below) is for those (the README's
// Limits say so). A run given such an address itself, as a developer gives
// the address of a site on their own machine, opens that host and port and
// no other address of the kind. That is an address given whose host is such an address, or a name
// every address of which is one: a name that answers both with an address
// on the public internet and with one that is not, or is this machine's,
// is not opened, the address given included (see standing()).
//
// The host that runs the kit can refuse more addresses with
// MAKERSMCP_REFUSE_ADDRESSES, a comma list of IP addresses and CIDR ranges,
// as a service that runs it for others names its own public addresses,
// which lead back into its network: those are refused wherever they come
// from, the address given included (see hostRefusals()).
//
// The rule holds for every request of the run's browser, which goes through
// the run's own proxy (see proxy.js), but those for update.googleapis.com,
// which end inside the browser (see UPDATER_HOST): the documents it loads for
// the run's pages, judged first over the DevTools protocol for the words they
// are named with (see guardBrowser() in chrome.js), and whatever else the
// browser asks for, a page's pictures, styles, scripts and data, a WebSocket,
// a service worker's fetches and the requests the browser makes for itself.
// It holds too for the files the kit reads itself.
//
// A host name is judged by every address it resolves to here, as the run
// looks it up, keeping the answers of its last RECORDS_MOST names (see
// addressesOf()), and a connection the browser's proxy or the kit itself
// makes (a sitemap, a manifest, a screenshot's file) goes to one of the
// addresses the rule judged, never to an answer of the DNS it did not judge
// (see lookupFor()). The browser asks the DNS for nothing: left to its own
// lookup, a DNS server of the site's that answered the run with a public
// address and the browser with 127.0.0.1 had the browser show the
// machine's own page on port 80, as the address given, a frame or after a
// redirect. A name that does not resolve here, or gives no answer in
// LOOKUP_MS, is not opened: such a name has no address the rule could
// judge. The address given on such a host stops the run before any work.
// Away from the address given, a name the machine looks for on its own
// networks, one under .local or of one label, is not looked up at all (see
// networkName()).

const { spawnSync } = require("child_process");
const crypto = require("crypto");
const dns = require("dns");
const fs = require("fs");
const net = require("net");
const os = require("os");
const http = require("http");
const https = require("https");
const util = require("util");
const zlib = require("zlib");
const { TLDS } = require("./tlds");
const { withoutUser } = require("./signed");

// The most records of one kind the run keeps: the names its lookup keeps
// the answers of (see addressesOf()), what its proxy did not pass on (see
// startProxy() in proxy.js), and each host and port, each address a page
// tried to open and each download a tab or a demo keeps for its notes (see
// keepUnreached() and keptOnce() in chrome.js), and the failures of the
// documents a tab's page moved on to (see watchFailedMoves() in shots.js).
// Past it the oldest goes, or, for a page's notes, the rest is counted as
// "at least". A record is read as the browser tells of a request's failure,
// a few ms after the proxy made it, or as a page's notes are written.
const RECORDS_MOST = 10_000;

// The most of an address a site gave that the kit's words, its notes and
// steps.json name: as much as the notes print of an address they list.
const ADDRESS_SHOWN = 200;

// The first ADDRESS_SHOWN characters of an address a site gave, a copy of
// its own, as a part cut from a string keeps the whole string in V8: what a
// run's or a demo's words, a page's notes and steps.json name it by, as the
// notes of a page's refusals name it. The whole address is kept only where
// it is compared, and a digest of it (see digestOf()) where it is kept to be
// compared later. Named whole, a refused address of 1,000,000 characters
// that a page moved on to made the last line of the run that opened it as
// long, cut inside the address as the process ended, and a page left out
// over it wrote lines of 2,000,000 bytes in SCREENSHOTS.md and
// manifest.json (Chrome 155). A tour's step names a page by the place of
// such an address read back to its letters (see readable() in pick.js),
// cut so too: the cut leaves no half of a character past U+FFFF, as an
// emoji is. A user name and a password in it go first (see signed.js): cut
// ahead of its @, the address would show a part of the two that nothing
// finds.
function shownAddress(raw) {
  const text = withoutUser(raw);
  if (text.length <= ADDRESS_SHOWN) return text;
  const code = text.charCodeAt(ADDRESS_SHOWN - 1);
  return ownCopy(text.slice(0, code >= 0xd800 && code <= 0xdbff ? ADDRESS_SHOWN - 1 : ADDRESS_SHOWN));
}

// A string of its own with the same UTF-16 code units, a lone surrogate
// included, made from their bytes, so it keeps nothing of the string it was
// cut from. structuredClone() made such a copy on Node 22 and 24.22, but
// what it gave back on Node 24.23.0 still kept the whole string: 2,000
// addresses of 100,000 characters, each cut to 200, kept 191 MB on GitHub's
// Ubuntu 22.04 runner, where Node 22 kept under 20 MB.
function ownCopy(text) {
  return Buffer.from(text, "utf16le").toString("utf16le");
}

// A digest of a whole address, which a record that keeps less of it, or
// none, knows it by.
const digestOf = (url) => crypto.createHash("sha256").update(String(url)).digest("base64");

// What an address that is not opened is, as said after "it is".
const NOT_WEB = "not a web address";
const NOT_PUBLIC = "not on the public internet";
const NOT_GIVEN = "not on the public internet, and not on the host and port given";
const UNRESOLVED = "on a host whose name could not be looked up";
// The host Chrome's updater reports to by itself. No switch, feature or
// preference was found that stops the report Chrome 158 sends as it closes
// and five minutes after its start, so the run's browser sends this one
// host past its proxy, where its own lookup finds no name and every request
// for the host ends inside the browser (see the launch arguments in
// chrome.js), Chrome 155's check for newer components as it starts too.
// The kit so opens nothing there, its own reads of a sitemap, robots.txt
// or a manifest included, and says so in its own words: the browser's,
// net::ERR_NAME_NOT_RESOLVED, would say that a name the DNS knows has none.
// The rule says it of the address given, before the browser starts, of a
// page that leads there and of every request on the host the proxy is
// asked for, on any port, and asks no lookup for it.
// The name with dots at its end is the same host to the DNS (see
// lookupKey()) and another to the browser: Chrome 155 sent
// update.googleapis.com. and update.googleapis.com.. to its proxy, so the
// rule takes every dot off the end before it compares. What a page loads
// from the host fails in the browser, as any request of a page that fails
// does, and a style sheet, script, font or data of the page's own there is
// named in its notes in the kit's words (see lostFile() in shots.js).
const UPDATER_HOST = "update.googleapis.com";
const KEPT_OUT = "on a host easyscreenshotkit opens nothing on, as Chrome's own reports go there";
const keptOut = (url) => lookupKey(url.hostname) === UPDATER_HOST;
// An address on another port than 80 and 443, away from the address given:
// given, whether the run has an address given, as --pwa-check of a
// manifest file has none.
const otherPort = (port, given) => `on port ${port}, not 80 or 443${given ? ", and not on the scheme, host and port given" : ""}`;
// An address that MAKERSMCP_REFUSE_ADDRESSES names, by the address of its
// host that the setting refuses.
const REFUSE_SETTING = "MAKERSMCP_REFUSE_ADDRESSES";
const refusedHere = (address) => `at ${address}, an address ${REFUSE_SETTING} refuses`;
// One the setting refuses as the address a connection to it reaches, this
// machine's 127.0.0.1 or ::1 (see hostRefusals()).
const reachesHere = (address, reached) => `at ${address}, where a connection reaches ${reached}, an address ${REFUSE_SETTING} refuses`;

// The ports a run opens on any host on the public internet: those of the
// web. Any other is opened only on the scheme, host and port of the address
// given, as a site that serves on 8443 is given: a site that links or
// redirects to another port, of its own host or of another one, reached
// another program there, as a mail or a database server is, and the run
// told an open port from a closed one.
const WEB_PORTS = new Set(["80", "443"]);

// The ranges that are not on the public internet: this machine, private and
// shared networks, link-local, and in IPv4 the ranges kept for
// documentation, benchmarks, multicast and later use; in IPv6 the
// documentation ranges 2001:db8::/32 and 3fff::/20, the benchmarking one,
// 2001:2::/48, the discard range 100::/64 and the dummy one beside it,
// 100:0:0:1::/64, the identifiers of segment routing (5f00::/16), the old
// site local range and multicast. Until 0.2.0 the four newer of them,
// 100:0:0:1::/64, 2001:2::/48, 3fff::/20 and 5f00::/16, passed for public:
// the registry of special addresses at IANA counts none of them as
// reachable from everywhere. MakersMCP's worker refuses the same ones for a
// link (helpers/kits/fetch-input.js), and NAT64's well known prefix whole
// besides. An IPv6 address that holds an IPv4 one is judged by that address
// (see heldIpv4()), and Teredo's 2001::/32 is not public at all: such an
// address carries the IPv4 addresses of a Teredo server and of a client,
// either of which can be this machine (2001:0:7f00:1::1 names the server
// 127.0.0.1), and a machine with a Teredo client reaches it through them.
// NAT64's local use prefix, 64:ff9b:1::/48, is not public whatever IPv4
// address it holds. test/address-cases.json holds the cases.
const V4 = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const V6 = [
  ["::", 128], ["::1", 128], ["64:ff9b:1::", 48], ["100::", 64], ["100:0:0:1::", 64], ["2001::", 32],
  ["2001:2::", 48], ["2001:db8::", 32], ["3fff::", 20], ["5f00::", 16], ["fc00::", 7], ["fe80::", 10],
  ["fec0::", 10], ["ff00::", 8],
];
// The two lists, made at their first use and not as the module loads, as
// the kit's load calls nothing of net's (see test/fixtures/pure.js).
let blocked = null;
const blockedLists = () => {
  if (!blocked) {
    const v4 = new net.BlockList();
    for (const [address, prefix] of V4) v4.addSubnet(address, prefix, "ipv4");
    const v6 = new net.BlockList();
    for (const [address, prefix] of V6) v6.addSubnet(address, prefix, "ipv6");
    blocked = { v4, v6 };
  }
  return blocked;
};

// An IPv6 address as its eight 16-bit groups, or null.
function groupsOf(text) {
  let s = String(text).toLowerCase();
  const tail = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number);
    s = `${s.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (h) => (h ? h.split(":") : []);
  const head = part(halves[0]);
  const rest = halves.length === 2 ? part(halves[1]) : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  const all = [...head, ...Array(Math.max(0, fill)).fill("0"), ...rest];
  if (all.length !== 8 || all.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map((g) => parseInt(g, 16));
}

// The IPv4 address an IPv6 one holds, as ::ffff:127.0.0.1 does, or "".
// Forms: mapped (::ffff:a.b.c.d), compatible (::a.b.c.d), translated
// (::ffff:0:a.b.c.d), NAT64 (64:ff9b::a.b.c.d) and 6to4 (2002:aabb:ccdd::).
function heldIpv4(groups) {
  const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  const zero = (from, to) => groups.slice(from, to).every((g) => g === 0);
  if (zero(0, 5) && groups[5] === 0xffff) return v4(groups[6], groups[7]);
  if (zero(0, 6) && (groups[6] || groups[7] > 1)) return v4(groups[6], groups[7]);
  if (zero(0, 4) && groups[4] === 0xffff && groups[5] === 0) return v4(groups[6], groups[7]);
  if (groups[0] === 0x64 && groups[1] === 0xff9b && zero(2, 6)) return v4(groups[6], groups[7]);
  if (groups[0] === 0x2002) return v4(groups[1], groups[2]);
  return "";
}

// The IPv4 addresses a Teredo address (2001::/32) holds: its server's, the
// 32 bits after 2001:0, and its client's, the last 32 bits with each bit
// turned over. Either can be this machine or the host's own: a machine
// with a Teredo client reaches such an address through them. [] for any
// other address.
function teredoIpv4(groups) {
  if (groups[0] !== 0x2001 || groups[1] !== 0) return [];
  const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  return [v4(groups[2], groups[3]), v4(groups[6] ^ 0xffff, groups[7] ^ 0xffff)];
}

// Whether an IPv6 address is in NAT64's local use prefix, 64:ff9b:1::/48,
// where a network puts the IPv4 address its translator reaches in a way of
// its own choosing: in the last 32 bits, in one of the other places RFC
// 6052 gives it, or by a table of its own.
const localNat64 = (groups) => groups[0] === 0x64 && groups[1] === 0xff9b && groups[2] === 1;

// The IPv4 address or range an IPv6 address or range holds, in one of the
// forms heldIpv4() reads or NAT64's local use prefix, as [address,
// prefix], or null: the IPv4 part is the last 32 bits of the mapped,
// compatible, translated and NAT64 forms, the local use prefix's too, as
// 64:ff9b:1::185.137.215.163 writes it, so a range of them at /96 or longer
// holds the IPv4 range of its last bits, and the 32 bits after 2002 in
// 6to4, so a range of those at /16 or longer holds the IPv4 range of its
// next bits, /32 from /48 on. A shorter range holds none. A compatible
// range that holds only :: and ::1, which are no IPv4 address, holds none.
// ::ffff:185.137.215.0/120 holds 185.137.215.0/24, and ::ffff:0:0/96 every
// IPv4 address, 0.0.0.0/0.
function heldRange(groups, bits) {
  const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  const zero = (from, to) => groups.slice(from, to).every((g) => g === 0);
  if (bits >= 96) {
    const prefix = bits - 96;
    if ((zero(0, 5) && groups[5] === 0xffff) || (zero(0, 4) && groups[4] === 0xffff && groups[5] === 0) || (groups[0] === 0x64 && groups[1] === 0xff9b && zero(2, 6)) || localNat64(groups)) return [v4(groups[6], groups[7]), prefix];
    if (zero(0, 6)) {
      const low = ((groups[6] << 16) | groups[7]) >>> 0;
      const size = 2 ** (32 - prefix);
      const first = low - (low % size);
      return first + size - 1 >= 2 ? [v4(groups[6], groups[7]), prefix] : null;
    }
  }
  if (groups[0] === 0x2002 && bits >= 16) return [v4(groups[1], groups[2]), Math.min(bits, 48) - 16];
  return null;
}

// An IP address as written in a URL's host or by a lookup, without the
// brackets and the zone (%eth0) that are no part of it.
const bareIp = (address) => String(address || "").replace(/^\[|\]$/g, "").replace(/%.*$/, "");

// Whether an IP address is not on the public internet. Anything that is no
// IP address counts as not on it.
function notPublicIp(address) {
  const ip = bareIp(address);
  const family = net.isIP(ip);
  if (family === 4) return blockedLists().v4.check(ip, "ipv4");
  if (family !== 6) return true;
  const groups = groupsOf(ip);
  if (!groups) return true;
  const held = heldIpv4(groups);
  if (held) return blockedLists().v4.check(held, "ipv4");
  return blockedLists().v6.check(ip, "ipv6");
}

// Whether an IP address is this machine's own: "machine" for one of the
// addresses it holds (see machineNow()), "network" for one of the IPv6
// network of such an address on the public internet, the prefix its
// interface gives it, held to /48 at the widest and /64 at the narrowest
// (see machineNow()), else "". A machine on an IPv6 network holds global
// addresses of its own (SLAAC, or DHCPv6), temporary ones among them that
// come and go, and a server
// can hold a public IPv4 address on an interface: such an address is on the
// public internet by its range, so a site that read it off the run's own
// connection had the browser load a frame, a picture or a fetch() from a
// service of this machine that listens on all its addresses, and the kit
// read the sitemap robots.txt named there, with no word. A global IPv6
// network is mostly the user's own, whose router and other machines answer
// there, and on a server whose provider puts other customers' servers in
// it, as a DigitalOcean droplet's /64, theirs, which are refused all the
// same (the README's Limits say so); the rest of a public IPv4 range on an
// interface is other people's servers, so in IPv4 the address alone. An
// IPv6 address that holds an IPv4 one is judged by that IPv4 address (see
// heldIpv4()) and by itself, as any other IPv6 address: a network that
// gives this machine a 6to4 address builds it from the IPv4 address of its
// 6to4 router, which another box holds, and judged by that IPv4 address
// alone, the machine's own 6to4 address and every device of its 6to4
// network, the router at the prefix's ::1 among them, were taken for the
// public internet, so a page's frames, pictures and fetch() reached them.
// The machine's addresses are read as the run goes, as they change while
// it does, at most once a second (see machineNow()).
function ownIp(address) {
  const ip = bareIp(address);
  const family = net.isIP(ip);
  if (!family) return "";
  const groups = family === 6 ? groupsOf(ip) : null;
  if (family === 6 && !groups) return "";
  const { mine, networks } = machineNow();
  if (family === 4) return mine.check(ip, "ipv4") ? "machine" : "";
  const held = heldIpv4(groups);
  if ((held && mine.check(held, "ipv4")) || mine.check(ip, "ipv6")) return "machine";
  return networks.check(ip, "ipv6") ? "network" : "";
}

// This machine's own addresses (mine) and the IPv6 networks of them
// (networks), read again once a second has passed since the last reading
// (see wait below), or the clock went back, or a function that reads them is
// another, as a test puts one in its place. os.networkInterfaces() lists the
// addresses of the interfaces that are up and have a link alone, as
// Node.js's libuv leaves the others out, on every system. On Linux the
// kernel takes a connection to more of them for one to this machine, which
// its own files list (see kernelAddresses()), and those are read too: an
// address of an interface that is up with no link, as a cable out, a veth
// whose other end is down or a tun no program holds, of an interface that is
// down, as kube-proxy keeps every Service's address on kube-ipvs0, and every
// address of a range routed to the machine itself, as a pool of addresses
// for a proxy is set up (ip route add local ... dev lo). Read from the
// interfaces alone, each was taken for an address on the public internet,
// and a page had the browser, through the run's proxy, and the kit's own
// requests reach a service of this machine that listens on all its addresses
// there and read what it answered. Read at each judgement, twice for each
// address of each request the proxy judged, the interfaces were read 4001
// times for one load of a news site's home page, each reading longer the
// more interfaces the machine has, as a Docker host has one for each
// container: with 200 of them a page of many hosts loaded 3 to 5 times more
// slowly than with 0.1.3, the run's main thread busy reading them. The
// kernel's count of its routes (see KERNEL_ROUTES) takes longer to read the
// more routes it holds, so a machine of many, as a router that holds the
// internet's a million, is read again only once a second has passed for each
// ROUTES_A_SECOND of them, where that is longer.
//
// The IPv6 network of an address on the public internet is the prefix its
// interface gives it, held to /48 at the widest, as a wider one would take
// in other people's networks, and to /64 at the narrowest, as IPv6
// networks are /64 (RFC 7421): a DHCPv6 client holds the address it gets
// at /128, as NetworkManager, systemd-networkd and dhclient do, and the
// network's /64 comes from the router's advertisement as a route alone,
// which the run does not take for a network (of the kernel's routes it
// takes the local ones alone, see kernelAddresses()), so with the
// interface's prefix alone the router at the prefix's ::1 and every other
// device of such a network counted as the public internet, and a device of
// it given by its name, which answers with its private IPv4 address and
// its global IPv6 one, was refused as a name whose answers mix. ::1 and the
// other addresses that are not on the public internet give none: ::1 is
// held at /128, and the /64 around it holds addresses the rule takes for
// public by their range.
//
// A reading of the interfaces that the system refuses, as where a Linux
// service's RestrictAddressFamilies leaves out AF_NETLINK, or where this
// process has as many files open as it may, leaves the last one of the same
// functions in its place, as this machine's addresses seldom change while a
// run goes, and is tried again once a second has passed. With none, it
// gives why not (unread, see interfacesUnread()), and a run stops before
// any work (see guardFor()): where the error was let go, the machine was
// taken for one with no addresses but those the kernel's lists hold, so on
// macOS and Windows every address of this machine and of its IPv6
// networks, and on Linux those of a machine whose IPv4 routes are too many
// to list, were opened away from the address given, and a name that
// answered with one of them beside an address on the public internet was
// no name whose answers mix, with no word.
const INTERFACES_MS = 1_000;
const ROUTES_A_SECOND = 20_000;
let machine = null;

// The kernel's lists of this machine's addresses and routes, on Linux, and
// how the kit reads one (read(file), the file's text), which a test puts
// another function in place of.
const KERNEL_FILES = {
  trieStats: "/proc/net/fib_triestat",
  trie: "/proc/net/fib_trie",
  inet6: "/proc/net/if_inet6",
  routeStats6: "/proc/net/rt6_stats",
  route6: "/proc/net/ipv6_route",
};
const kernel = { read: (file) => fs.readFileSync(file, "latin1") };

// The text each of the kernel's files last gave, for the function that read
// it: a file that cannot be read is taken as it was last read, as a reading
// of the interfaces that the system refuses is (see machineNow()), so a
// moment where this process has as many files open as it may does not have
// the addresses it lists taken for the public internet until it is read
// again. A file never read, as where /proc is not there or the system does
// not let it be read, is taken as empty, and the interfaces stand alone for
// what it lists.
let kernelTexts = { read: null, texts: {} };

// The most routes the kernel's list of them is read with: it lists them a
// page at a time, each page counted from the first route again, so the time
// a reading takes grows with the square of their number, the run's main
// thread doing nothing else meanwhile. /proc/net/fib_trie took 7 ms to
// read with 2,000 IPv4 routes, which /proc/net/fib_triestat counts as
// 4,000 where the kernel keeps its local and main tables as one, 150 ms
// with 20,000 and 69 s with 300,000; /proc/net/ipv6_route took 8 ms with
// 2,000 IPv6 routes, 36 ms with 5,000 and 1.2 s with 20,000. A machine of
// more, as a router, is read by its interfaces that are up and have a
// link, and in IPv6 by the addresses of all its interfaces too
// (/proc/net/if_inet6, a line for each address).
const KERNEL_ROUTES = 4_000;

// An IPv6 address as the kernel's files write it, 32 hex digits, in the
// form a BlockList takes, or "".
function hexIpv6(hex) {
  if (!/^[0-9a-f]{32}$/i.test(hex)) return "";
  return hex.match(/.{4}/g).join(":");
}

// The addresses the kernel takes a connection to for one to this machine,
// as [address, prefix] pairs: in IPv4 (four) every LOCAL entry of the
// tables every connection is looked up in by the kernel's own rules, local,
// main and default (the parts of /proc/net/fib_trie after "Local:", "Main:"
// and "Id 253:"), an address of an interface, whatever its state, or a
// range routed to the machine itself; in IPv6 (six) every address of an
// interface, whatever its state (/proc/net/if_inet6), and every route of
// the kind local (RTF_LOCAL in /proc/net/ipv6_route) of /48 or longer; and
// each address of an interface with the prefix its interface gives it
// (prefixes), for its network (see machineNow()). A transparent proxy
// routes every address to the machine itself in a table of its own,
// 0.0.0.0/0 and ::/0, which only the packets it marks go by, as a rule of
// its own says: taken, it made every address of the internet one of this
// machine's. In IPv4 such a table is a part of fib_trie of its own, as
// "Id 100:"; the kernel names no table for an IPv6 route, so a local route
// shorter than /48 is left out. The routes are listed only where the
// kernel's counts of them (/proc/net/fib_triestat, /proc/net/rt6_stats) are
// KERNEL_ROUTES at most. Empty on any other system; routes: how many
// routes the kernel counted.
function kernelAddresses() {
  const found = { four: [], six: [], prefixes: [], routes: 0 };
  if (process.platform !== "linux") return found;
  if (kernelTexts.read !== kernel.read) kernelTexts = { read: kernel.read, texts: {} };
  const { texts } = kernelTexts;
  const text = (file) => {
    try {
      texts[file] = String(kernel.read(file));
    } catch {
      // As it was last read, or empty (see kernelTexts).
    }
    return texts[file] || "";
  };
  // fib_triestat names each table and its count of prefixes, the routes
  // fib_trie lists for it.
  const counts4 = [...text(KERNEL_FILES.trieStats).matchAll(/^\s*Prefixes:\s*(\d+)\s*$/gm)].map((m) => Number(m[1]));
  const routes4 = counts4.reduce((sum, n) => sum + n, 0);
  // rt6_stats: seven counts in hex, the fourth the routes.
  const counts6 = text(KERNEL_FILES.routeStats6).trim().split(/\s+/);
  const routes6 = /^[0-9a-f]+$/i.test(counts6[3] || "") ? parseInt(counts6[3], 16) : Infinity;
  found.routes = routes4 + (Number.isFinite(routes6) ? routes6 : 0);
  let local = false;
  let leaf = "";
  for (const line of counts4.length && routes4 <= KERNEL_ROUTES ? text(KERNEL_FILES.trie).split("\n") : []) {
    if (/^\S/.test(line)) {
      local = /^(?:Local|Main|Id 253):/.test(line);
      leaf = "";
      continue;
    }
    if (!local) continue;
    const key = /^\s*\|-- (\d{1,3}(?:\.\d{1,3}){3})\s*$/.exec(line);
    if (key) {
      leaf = key[1];
      continue;
    }
    if (/^\s*\+--/.test(line)) {
      leaf = "";
      continue;
    }
    const entry = /^\s*\/(\d{1,2}) \S+ (\S+)/.exec(line);
    if (entry && leaf && entry[2] === "LOCAL" && net.isIP(leaf) === 4 && Number(entry[1]) <= 32) found.four.push([leaf, Number(entry[1])]);
  }
  for (const line of text(KERNEL_FILES.inet6).split("\n")) {
    const [hex, , bits] = line.trim().split(/\s+/);
    const at = hexIpv6(hex || "");
    if (!at) continue;
    found.six.push([at, 128]);
    found.prefixes.push([at, parseInt(bits, 16)]);
  }
  for (const line of routes6 <= KERNEL_ROUTES ? text(KERNEL_FILES.route6).split("\n") : []) {
    const fields = line.trim().split(/\s+/);
    const at = hexIpv6(fields[0] || "");
    const prefix = parseInt(fields[1], 16);
    if (!at || !(prefix >= 48 && prefix <= 128) || !/^[0-9a-f]{8}$/i.test(fields[8] || "")) continue;
    if (parseInt(fields[8], 16) & 0x80000000) found.six.push([at, prefix]);
  }
  return found;
}

function machineNow() {
  const now = Date.now();
  if (machine && machine.read === os.networkInterfaces && machine.kernel === kernel.read && now >= machine.at && now - machine.at < machine.wait) return machine;
  const read = os.networkInterfaces;
  let interfaces = {};
  try {
    interfaces = read.call(os);
  } catch (err) {
    const last = machine && machine.read === read && machine.kernel === kernel.read ? machine : null;
    machine = last ? { ...last, at: now } : { at: now, read, kernel: kernel.read, wait: INTERFACES_MS, mine: new net.BlockList(), networks: new net.BlockList(), unread: unreadWhy(err) };
    return machine;
  }
  const mine = new net.BlockList();
  const networks = new net.BlockList();
  // The network of an IPv6 address on the public internet (see above); one
  // whose prefix is not given is held alone, at /128.
  const network = (at, bits) => {
    if (!notPublicIp(at)) networks.addSubnet(at, Math.min(64, Math.max(48, bits || 128)), "ipv6");
  };
  for (const list of Object.values(interfaces || {})) {
    for (const one of list || []) {
      const at = bareIp(one && one.address);
      const kind = net.isIP(at);
      if (!kind) continue;
      mine.addAddress(at, kind === 4 ? "ipv4" : "ipv6");
      if (kind === 6) network(at, Number(String(one.cidr || "").split("/")[1]));
    }
  }
  const { four, six, prefixes, routes } = kernelAddresses();
  for (const [at, bits] of four) mine.addSubnet(at, bits, "ipv4");
  for (const [at, bits] of six) mine.addSubnet(at, bits, "ipv6");
  for (const [at, bits] of prefixes) network(at, bits);
  // wait: how long this reading is kept.
  machine = { at: now, read, kernel: kernel.read, wait: Math.max(INTERFACES_MS, (routes / ROUTES_A_SECOND) * 1_000), mine, networks };
  return machine;
}

// Why this machine's network interfaces could not be read, as
// { code, words }: the system's words for the error by its code, as "too
// many open files (EMFILE)", where Node.js names it by its number alone, as
// "Unknown system error 24", or its message cut to 200 characters, its
// control characters made spaces, when it has no number.
function unreadWhy(err) {
  const number = err && Number.isInteger(err.errno) ? -Math.abs(err.errno) : 0;
  const known = number ? util.getSystemErrorMap().get(number) : null;
  if (known) return { code: known[0], words: `${known[1]} (${known[0]})` };
  return { code: "", words: String((err && err.message) || err).replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 200) };
}

// Why this machine's network interfaces cannot be read, as { code, words },
// or null where they could be read, now or earlier in the run (see
// machineNow()): a run stops before any work then, as it could not tell
// this machine's own addresses from those on the public internet (see
// guardFor()).
const interfacesUnread = () => machineNow().unread || null;

// What a run that stops so says, and what to do: with as many files open
// as this process or the system may, what the start of a program says
// then; else to run where the system lets a program read them.
const UNREAD_ADVICE = {
  EMFILE: "This process has as many files open as it may: raise that limit, as ulimit -n does, and run again.",
  ENFILE: "The system has as many files open as it may: run fewer jobs at once.",
};
const unreadText = (unread) => `This machine's network interfaces could not be read: ${unread.words}. Without them easyscreenshotkit cannot tell this machine's own addresses from those on the public internet, so it opened nothing. ${UNREAD_ADVICE[unread.code] || "Run it where the system lets a program read them: on Linux, a service needs AF_NETLINK among its RestrictAddressFamilies."}`;

// Whether the run takes an IP address for one it does not open away from
// the address given: one not on the public internet, or this machine's own
// (see ownIp()).
const insideIp = (address) => notPublicIp(address) || Boolean(ownIp(address));

// The addresses the host that runs the kit refuses besides those, from
// MAKERSMCP_REFUSE_ADDRESSES: a comma list of IP addresses and CIDR ranges,
// as 185.137.215.163,10.20.0.0/16, spaces around each allowed. A service
// that runs the kit for others names its own public addresses there, which
// lead back into its network. An IPv4 entry refuses that address in every
// IPv6 form that holds it too (see heldIpv4()), and a Teredo address whose
// server or client it is (see teredoIpv4()); and while the setting names
// an IPv4 address or range, every address of NAT64's local use prefix is
// refused, as one can stand for any IPv4 address (see localNat64()). It
// opened 64:ff9b:1::7f00:1 and 2001:0:7f00:1:: with 127.0.0.1 refused. An
// IPv6 entry refuses the IPv6 addresses it covers, and one in such a form,
// local use prefix included, the IPv4 address or range it holds as well
// (see heldRange()). A connection to 0.0.0.0 goes to this machine's
// 127.0.0.1, and one to :: to its ::1, so 0.0.0.0 in every form, the IPv6
// ones that hold it too, is judged as 127.0.0.1 as well, and :: as ::1:
// judged as written, with 127.0.0.0/8 and ::1 refused, the address given at
// 0.0.0.0, 0, [::ffff:0.0.0.0] or [::], or at a name whose answer was
// 0.0.0.0, was opened, and the program on this machine's loopback at that
// port answered. An empty or missing value refuses nothing more.
// A value that does not parse throws, naming the setting, so that a run
// stops before any work: a run that went on would open what the host meant
// to refuse. So does an entry that holds every IPv4 address, as
// 64:ff9b::/96 and 2002::/16 do, which would refuse them all: an entry a
// host copies from a firewall's list of IPv6 ranges it refuses whole.
// has(address): whether an address, as a URL or a lookup gives it, is one
// of those; via(address): for one the setting refuses only as the address a
// connection to it reaches, that address, 127.0.0.1 or ::1, else "". Read
// again for each run, and parsed once a value.
const ENTRY = /^([0-9A-Fa-f:.]+)(?:\/(\d{1,3}))?$/;
const settings = new Map();

function hostRefusals(value = process.env[REFUSE_SETTING]) {
  const text = value === undefined || value === null ? "" : String(value);
  if (settings.has(text)) return settings.get(text);
  const v4 = new net.BlockList();
  const v6 = new net.BlockList();
  // size: the entries; fours: those that refuse IPv4 addresses.
  let size = 0;
  let fours = 0;
  for (const part of text.split(",")) {
    const entry = part.trim();
    if (!entry) continue;
    const match = ENTRY.exec(entry);
    const family = match ? net.isIP(match[1]) : 0;
    const bits = match && match[2] !== undefined ? Number(match[2]) : family === 4 ? 32 : 128;
    if (!family || bits > (family === 4 ? 32 : 128)) {
      // Shown cut, and with every character but printable ASCII escaped,
      // as no address holds one: a line break in it starts no line.
      const chars = [...entry];
      const cut = chars.length > 60 ? `${chars.slice(0, 57).join("")}...` : entry;
      const shown = cut.replace(/[^\x20-\x7e]/gu, (c) => {
        try {
          return encodeURIComponent(c);
        } catch {
          return "%EF%BF%BD";
        }
      });
      throw new Error(`${REFUSE_SETTING} takes IP addresses and CIDR ranges, separated by commas, such as 192.0.2.7,198.51.100.0/24, and "${shown}" is neither. Correct it, or leave it empty to refuse no more addresses.`);
    }
    // An entry written as an IPv6 form of an IPv4 address or range refuses
    // that IPv4 address or range too, and so each form of it, as an IPv4
    // entry does: ::ffff:185.137.215.163 named only itself, and
    // 185.137.215.163 was opened. One that holds every IPv4 address is not
    // taken.
    const held = family === 6 ? heldRange(groupsOf(match[1]) || [], bits) : null;
    if (held && held[1] === 0) throw new Error(`${REFUSE_SETTING} takes IP addresses and CIDR ranges, and "${entry}" holds every IPv4 address, each in an IPv6 form, so it would refuse them all. An IPv6 form of an IPv4 address is judged by that address: name the IPv4 addresses to refuse, or leave it empty to refuse no more addresses.`);
    (family === 4 ? v4 : v6).addSubnet(match[1], bits, family === 4 ? "ipv4" : "ipv6");
    if (held) v4.addSubnet(held[0], held[1], "ipv4");
    if (family === 4 || held) fours++;
    size++;
  }
  // What the list says of an address: "" for one it does not refuse, "self"
  // for one it names, or the loopback address it names that a connection to
  // the address reaches.
  const verdict = (address) => {
    if (!size) return "";
    const ip = bareIp(address);
    const family = net.isIP(ip);
    const four = (one) => (v4.check(one, "ipv4") ? "self" : one === "0.0.0.0" && v4.check("127.0.0.1", "ipv4") ? "127.0.0.1" : "");
    if (family === 4) return four(ip);
    if (family !== 6) return "";
    if (v6.check(ip, "ipv6")) return "self";
    const groups = groupsOf(ip);
    if (!groups) return "";
    if (fours && localNat64(groups)) return "self";
    const named = [heldIpv4(groups), ...teredoIpv4(groups)].filter(Boolean).map(four);
    if (named.includes("self")) return "self";
    return named.find(Boolean) || (groups.every((group) => group === 0) && v6.check("::1", "ipv6") ? "::1" : "");
  };
  const has = (address) => Boolean(verdict(address));
  const via = (address) => (verdict(address) === "self" ? "" : verdict(address));
  const refusals = { size, has, via };
  settings.set(text, refusals);
  return refusals;
}

// Why MAKERSMCP_REFUSE_ADDRESSES cannot be read, for a run to stop over
// before any work, or "".
function refusalsProblem(value = process.env[REFUSE_SETTING]) {
  try {
    hostRefusals(value);
    return "";
  } catch (err) {
    return err.message;
  }
}

// A name every browser takes for this machine without asking the DNS, and
// the addresses it takes it for, in the order the browser tries them, ::1
// first, as this machine's resolver gives them: with 127.0.0.1 first, a
// site started on localhost that listens on ::1 alone was passed over for
// another program that listens on 127.0.0.1 on the same port, whose pages
// the run then saved with no word.
const localName = (host) => /(^|\.)localhost\.?$/i.test(host);
const LOOPBACK = [
  { address: "::1", family: 6 },
  { address: "127.0.0.1", family: 4 },
];

// A name, as lookupKey() reads it, that the machine looks for on its own
// networks or completes with names of its own, and that no DNS server of
// the internet holds: one under .local, which the system asks every
// network of the machine for (mDNS, RFC 6762), as Ubuntu's does through
// nss-mdns and macOS and Windows do by themselves, and one of one label,
// as nas or wpad, which it completes with its search domains or asks its
// networks for (LLMNR, NetBIOS). Away from the address given such a name
// is not on the public internet to the run, and nothing asks for it (see
// guardFor()): looked up, as the browser's proxy looked up the name of
// each request a page made, a TURN server's among them, a page that asked
// for names it guessed, as homeassistant.local or octopi.local, could tell
// by how long each refusal took which devices of the user's network answer
// to them, a device that is there in a few milliseconds and a name no
// device holds after the system's wait, and send that to its own server.
// localhost is none: the run takes it for this machine without asking
// anything (see LOOPBACK), so MAKERSMCP_REFUSE_ADDRESSES judges it by the
// addresses it stands for, as it judges 127.0.0.1, where a page's
// http://localhost:3000/ with 127.0.0.0/8 refused was named not on the
// public internet, not in the setting's words.
const networkName = (host) => !net.isIP(host) && !localName(host) && (/\.local$/i.test(host) || !host.includes("."));

// The addresses of this machine one of its own names stands for: localhost
// both of them, and 127.0.0.1 and ::1 themselves; null for any other host,
// read as lookupKey() reads it, a name under localhost included, which a
// router on this machine, as Traefik or Caddy, serves as a site of its own
// (see guardFor()).
function machineAddresses(host) {
  if (/^localhost$/i.test(host)) return LOOPBACK.map((one) => one.address);
  return host === "127.0.0.1" || host === "::1" ? [host] : null;
}

// The addresses of this machine that two hosts, as URLs give them, both
// stand for where each is one of its own names (see machineAddresses()), or
// null: localhost and 127.0.0.1 share 127.0.0.1, localhost and ::1 share
// ::1, and 127.0.0.1 and ::1 share none, as they can be two programs on one
// port. On the port given, a host that shares one with the host given is
// the host given (see guardFor()), and the tour takes a link of the site
// there at the home page's own host (see pick.js).
function sharedAddresses(one, other) {
  const mine = machineAddresses(lookupKey(one));
  const theirs = mine && machineAddresses(lookupKey(other));
  const both = theirs ? theirs.filter((address) => mine.includes(address)) : [];
  return both.length ? both : null;
}

// A host as a URL gives it, as its addresses are asked for and kept (see
// addressesOf()): without the brackets of an IPv6 address and the dots that
// can end a name, every one of them, as the DNS takes rebind.example.. and
// rebind.example. for rebind.example. standing(), lookupWhy() and
// addressesFor() read it so, and the lookup each request of the kit's
// connects with hands addressesFor() the name as the request asks for it
// (see lookupFor()), so a request goes to the answer its host was judged
// by. When that lookup took a dot off before addressesFor() took another, a
// host written with two dots at its end, as cdn.evil.example.., was judged
// by the answer for cdn.evil.example., and its request went to a second
// answer of the DNS, for cdn.evil.example, which a site's DNS server gave
// as 127.0.0.1. With one dot taken off, such a host was a name of its own
// in the run's answers, asked of the DNS a second time. The dots are taken
// off by noEnd().
const lookupKey = (hostname) => noEnd(String(hostname || "").replace(/^\[|\]$/g, ""), ".");

// The text without the run of one character at its end, found by a loop.
// A pattern for it, as /\.+$/, starts over at each character of a run, so
// a run in the middle of the text costs the square of its length: new URL()
// takes a host of 40,000 dots between two letters, and /\.+$/ held the
// run's only thread 1.2 s on it, where a sitemap index can name such a host
// in a sitemap's address.
function noEnd(text, char) {
  let end = text.length;
  while (end > 0 && text[end - 1] === char) end--;
  return text.slice(0, end);
}

// What a host name resolves to here: {list} of {address, family}, or
// {error}. A name is asked for LOOKUP_MS at most from when its lookup
// starts, and its answer is kept: the run keeps the answers of the last
// RECORDS_MOST names it was asked, a name asked again counting as asked
// then, and lets the oldest go, so a name asked again past them is looked
// up anew, and every connection for it is judged by that answer as by any
// (see lookupFor() in guardFor()). The name of an address a run was given
// is never let go (see keepName()): how the run takes that host, its own
// network's or a name whose answers mix, was judged by its first answer
// (see guardFor()). Kept for the whole run, each name a page's requests
// gave the run's proxy stayed with its answer, about 1.2 KB a name, after
// the page and its browser were gone: a demo whose page fetched distinct
// names 32 at once held 595.5 MB of them after 300 s (Chrome 155). The
// system's lookup (dns.lookup) runs on libuv's
// threads, at most half of them at once, UV_THREADPOOL_SIZE, 4 unless it is
// set, and the run's proxy looks up the name of every request the browser
// makes but one for update.googleapis.com, which ends inside the browser (see
// UPDATER_HOST): a name whose DNS gives no answer holds a thread for as long
// as the system waits, 10 s with glibc's own settings, so with the 4 threads
// Node starts with, two such names on a page held every name asked after them
// past its 10 s, counted from when it was asked, and the requests for those
// were refused as names that could not be looked up, where 0.1.3's browser
// looked them up itself, side by side. So the run asks no more names at
// once than libuv looks up (atOnce()), and each waits its turn before its
// time starts; the command sets UV_THREADPOOL_SIZE to 32, 16 names at once
// (see easyscreenshotkit.js). A name's lookup that has run out of time
// keeps its turn until the system has given up on it, as its thread is
// busy till then. stopLookups(): the run is over, so a name still waiting
// for its turn is not asked, and fails as a name that gave no answer: the
// run's process ended only once the system had been asked each of them,
// in turn, and had given up on them. A name longer than LONG_NAME, which
// the DNS cannot carry (Node.js 22's lookup gave EINVAL at once for one of
// 308 characters, ENOTFOUND for one of 254), is asked each time and not
// kept: kept, each such name a page's requests gave the run's proxy stayed
// whole in the run, a host as long as a request's head allows (see
// HEADERS_MAX in proxy.js).
const LOOKUP_MS = 10_000;
const answers = new Map();
const keptNames = new Set();
const waiting = [];
let looking = 0;
let stopped = false;
const atOnce = () => Math.max(1, Math.floor((Math.min(1024, Math.max(1, Number(process.env.UV_THREADPOOL_SIZE) || 4)) + 1) / 2));
const noAnswer = (host) => ({ error: Object.assign(new Error(`${host} gave no answer in ${LOOKUP_MS / 1000} s`), { code: "ETIMEOUT", hostname: host }) });

function nextLookups() {
  while (!stopped && waiting.length && looking < atOnce()) {
    const { host, resolve } = waiting.shift();
    looking++;
    let over = false;
    const timer = setTimeout(() => {
      over = true;
      resolve(noAnswer(host));
    }, LOOKUP_MS);
    dns.lookup(host, { all: true, verbatim: true }, (error, list) => {
      looking--;
      clearTimeout(timer);
      if (!over) resolve(error ? { error } : { list });
      nextLookups();
    });
  }
}

function addressesOf(host) {
  const ask = () =>
    new Promise((resolve) => {
      if (stopped) return resolve(noAnswer(host));
      waiting.push({ host, resolve });
      nextLookups();
    });
  if (host.length > LONG_NAME) return ask();
  const answer = answers.get(host) || ask();
  answers.delete(host);
  answers.set(host, answer);
  if (answers.size > RECORDS_MOST) {
    for (const name of answers.keys()) {
      if (keptNames.has(name)) continue;
      answers.delete(name);
      break;
    }
  }
  return answer;
}

// The name of an address a run was given, as addressesOf() keeps it (see
// lookupKey()), kept with its answer for as long as the process runs.
function keepName(host) {
  keptNames.add(host);
}

function stopLookups() {
  stopped = true;
  for (const { host, resolve } of waiting.splice(0)) resolve(noAnswer(host));
}

// For the command, once its run is over and its last words are written: a
// name the system still looks up then, as one whose DNS gives no answer,
// held the process until the system had given up on it, 10 s with glibc's
// own settings and one name server, more with several. No exit of Node.js's
// own helps, as process.exit() waits for libuv's threads too. So once all
// the process wrote is taken, it hands its place to a shell that ends with
// its exit code: execve() waits for no thread. Where execve() fails Node.js
// ends the process by SIGABRT, so the same shell is run once before, and
// where that gives not the code asked for, as on Windows and with a Node.js
// before 22.15, which have no execve(), or under Node.js's permission model
// where it lets no program start, the process waits as it did. The
// pipe it wrote to is set back to blocking, as Node.js does when it ends by
// itself: another program of the shell that started the run may write on
// into it.
const SHELL = "/bin/sh";
function endPastLookups(streams = [process.stdout, process.stderr]) {
  if (!looking || process.platform === "win32" || typeof process.execve !== "function") return;
  process.once("exit", (code) => {
    if (!looking) return;
    try {
      if (spawnSync(SHELL, ["-c", "exit 7"], { env: {}, stdio: "ignore", timeout: 2_000 }).status !== 7) return;
      for (const { _handle: handle } of streams) if (handle && handle.setBlocking) handle.setBlocking(true);
      process.execve(SHELL, ["sh", "-c", `exit ${code}`], {});
    } catch {
      // No program may be started: the process waits for the system.
    }
  });
  const timer = setInterval(() => {
    if (!looking) clearInterval(timer);
    else if (streams.every((stream) => !stream.writableLength)) process.exit();
  }, 50);
  timer.unref();
}

// Where a host, as a URL gives it, stands: "inside" when it is not on the
// public internet or is this machine's own (an address of that kind, a
// name for this machine, or a name every address of which is), "mixed" for
// a name that answers both with such an address and with one on the
// public internet, "unknown" for a name that could not be looked up here,
// "" for one on the public internet. A failed lookup counts as unknown,
// never as public, while its answer is kept (see addressesOf()). A mixed
// name is refused wherever it is, as an inside one is away from the
// address given, and given as the address it stops the run (see
// guardFor()): taken for the user's own, as one of its
// answers was, its every answer was opened, so a site whose name answered
// with its public address and with 127.0.0.1, which served its first page
// and then refused new connections, had its page's fetch() of its own
// address reach this machine's service on port 80 there, through the
// proxy's next address, and send what it read to another host; and where
// the system put 127.0.0.1 first, the run saved that service's page as the
// site's.
async function standing(hostname) {
  const host = lookupKey(hostname);
  if (!host) return "inside";
  if (net.isIP(host)) return insideIp(host) ? "inside" : "";
  if (localName(host)) return "inside";
  const { list } = await addressesOf(host);
  if (!list || !list.length) return "unknown";
  const inside = list.filter((answer) => insideIp(answer.address)).length;
  return !inside ? "" : inside === list.length ? "inside" : "mixed";
}

// Behind a proxy in fake-ip mode, as Clash, Surge or sing-box run with a
// TUN device, every name the run looks up answers in 198.18.0.0/15, and the
// proxy takes a connection there to the host the name is for. Such an
// address is not on the public internet, so behind such a proxy no host but
// the one given is opened: its reason names the address and the range,
// where it said only that the host, as github.githubassets.com, was not on
// the public internet. Taken for public, such an address would be judged
// for nothing: the proxy looks the name up again for itself and connects
// where that answers, to this machine too.
// Made at its first use, as the lists above are.
let fakeIp = null;
const fakeRange = () => {
  if (!fakeIp) {
    fakeIp = new net.BlockList();
    fakeIp.addSubnet("198.18.0.0", 15, "ipv4");
  }
  return fakeIp;
};

function inFakeRange(address) {
  const ip = bareIp(address);
  if (net.isIP(ip) === 4) return fakeRange().check(ip, "ipv4");
  const groups = net.isIP(ip) === 6 ? groupsOf(ip) : null;
  const held = groups ? heldIpv4(groups) : "";
  return Boolean(held) && fakeRange().check(held, "ipv4");
}

// Why a host refuses() or a lookup finds not on the public internet, or
// this machine's own, is refused, as said after "it is": for an address of
// this machine's, or a name whose first such answer in `list` is one, that
// address and that it is this machine's (see ownIp()); for a name whose
// first such answer is in fake-ip's range, that address and the range;
// else not on the public internet; and with the address given on this
// machine or its network (local), not on the host and port given either.
function insideWhy(hostname, list, local) {
  const host = lookupKey(hostname);
  const literal = net.isIP(bareIp(host)) ? [{ address: bareIp(host) }] : null;
  const hit = localName(host) ? null : (literal || list || []).find((answer) => insideIp(answer.address));
  const tail = local ? ", and not on the host and port given" : "";
  const own = hit && !notPublicIp(hit.address) ? ownIp(hit.address) : "";
  if (own) return `at ${bareIp(hit.address)}, ${own === "network" ? "on a network of this machine" : "an address of this machine"}${tail}`;
  if (hit && !literal && inFakeRange(hit.address)) return `at ${bareIp(hit.address)}, in the range a proxy in fake-ip mode gives every name, 198.18.0.0/15, which is not on the public internet${tail}`;
  return local ? NOT_GIVEN : NOT_PUBLIC;
}

// The answer in fake-ip's range that has a name counted as on this machine or
// its network, or "": where the name leads cannot be told behind such a proxy.
async function fakeAnswer(hostname) {
  const host = lookupKey(hostname);
  if (localName(host) || net.isIP(bareIp(host))) return "";
  const hit = ((await addressesFor(host)).list || []).find((answer) => insideIp(answer.address));
  return hit && inFakeRange(hit.address) ? bareIp(hit.address) : "";
}

// Why a name whose answers mix (see standing()) is refused, as said after
// "it is": its first answer on the public internet and its first that is
// not, or is this machine's, named as insideWhy() names it. The same words
// wherever the run meets such a name, the address given or a page's
// request away from it: a page's note named it not on the public internet,
// though it answers there too.
function mixedWhy(list) {
  const outside = list.find((answer) => !insideIp(answer.address));
  const hit = list.find((answer) => insideIp(answer.address));
  const own = !notPublicIp(hit.address) ? ownIp(hit.address) : "";
  const kind = own === "network" ? "one on a network of this machine" : own ? "one of this machine's" : inFakeRange(hit.address) ? "one in the range a proxy in fake-ip mode gives every name, 198.18.0.0/15" : "one that is not";
  return `on a host whose name answers with an address on the public internet, ${bareIp(outside.address)}, and with ${kind}, ${bareIp(hit.address)}`;
}

// Why a name could not be looked up, in a few words.
async function lookupWhy(hostname) {
  const { error } = await addressesOf(lookupKey(hostname));
  const code = (error && error.code) || "";
  if (code === "ENOTFOUND" || code === "ENODATA" || !error) return "no such name";
  if (code === "ETIMEOUT") return `no answer in ${LOOKUP_MS / 1000} s`;
  if (code === "EAI_AGAIN") return "the name servers did not answer";
  return code;
}

const portOf = (url) => url.port || (url.protocol === "https:" ? "443" : "80");

// Whether the browser, given http://<host>/, tries https on port 443 of it
// first by itself (HTTPS-Upgrades), as a URL gives the host: for an IPv4
// address on the public internet, and for a name of two labels or more
// under one of the internet's top-level domains (see tlds.js), as
// intranet.acme.com, fritz.box and nas.home.arpa; not for an IPv6 address,
// an address not on the public internet, a name of one label, though it be
// a domain's, or with a label left empty, nor a name under a domain of a
// network's own, as myapp.test, router.lan, nas.local, x.internal or one
// under localhost, which Chrome 155 and 157 opened by http alone.
function triedOverHttps(hostname) {
  const host = lookupKey(hostname).toLowerCase();
  const family = net.isIP(host);
  if (family) return family === 4 && !notPublicIp(host);
  const labels = host.split(".");
  return labels.length >= 2 && labels.every(Boolean) && TLDS.has(labels[labels.length - 1]);
}

// A host as a URL gives it, with the one dot that can end a name left out,
// as standing() looks it up: portal.example. and portal.example are one
// host to the DNS, and on one port one program. Compared as written, an
// address given at https://portal.example.:8443/ had the sitemap its
// robots.txt names at https://portal.example:8443/ refused as not on the
// host given. The tour reads the site's host so too (see pick.js siteOf
// and opensPort).
const hostOf = (url) => url.hostname.replace(/\.$/, "");

// The most a name DNS can resolve holds: 253 characters written out, with
// no dot at its end, and 63 in a label (RFC 1035 2.3.4).
const LONG_NAME = 253;
const LONG_LABEL = 63;
const WEB_SCHEMES = new Set(["http", "https", "ws", "wss", "ftp", "file"]);
// A character of a host is written in 12 characters at most, as the escapes
// of its four UTF-8 bytes, so a host that fits is written in this many.
const LONG_WRITTEN = (LONG_NAME + 1) * 12;
// The most characters a label past ASCII holds, or a label written xn--
// stands for, and such labels together, in a host new URL() reads in a
// moment (see plainHost()).
const SLOW_LABEL = 1_000;
const SLOW_LABELS = 2_000;
// The most characters a host in ASCII alone that holds a label written xn--
// is written in, for new URL() to read it in a moment: as many as the xn--
// form new URL() writes of a host kept as written can take (see
// plainHost()). new URL() writes each label of a host, its escapes read, as
// one label: a label in ASCII in as many characters or fewer, one it maps
// into ASCII alone in at most four a character (U+2167 as viii and U+3389 as
// kcal take the most of all the characters it takes, Node.js 22.22), and one
// past ASCII as xn--, a hyphen and at most nine characters for each
// character the label stands for, as a label that stands for at most
// SLOW_LABEL characters writes each of its numbers below 2^31, which
// Punycode writes in nine digits at most (RFC 3492). So new URL() writes a
// host written in at most LONG_WRITTEN characters, whose labels written
// xn-- then stand for at most SLOW_LABELS characters together, in at most
// five characters for each it was written in and nine for each those labels
// stand for. Of the hosts tried, it wrote the longest in 13,680 (1,519
// labels of one Hangul syllable), and it read a host of this many in ASCII
// with a label written xn-- in 0.05 ms.
const LONG_XN = 5 * LONG_WRITTEN + 9 * SLOW_LABELS;

// The host of an address as the URL parser finds it before it turns it
// into ASCII, or null for an address with no host of its own to read so:
// with tabs and line breaks left out, and the spaces and control characters
// before the address and after it, after the scheme of a web address and
// the slashes after it, or after the two slashes that start an address with
// no scheme, up to a /, \, ?, # or the end, or past a /, \ or ? that a [
// holds (see below), and after the last @ and before a : outside [ ] but in
// a file: address, which has no user part or port, and a host only after
// exactly two slashes (see below).
// At the start it also leaves out what String.prototype.trim() takes off,
// a no-break space, U+FEFF, U+3000, U+2028 and the other spaces and line
// ends past ASCII, since the kit trims a link and a sitemap's address so
// before new URL() reads them (see pick.js linkUrl() and pageUrl()). A
// sitemap's <loc>&#160;https://...</loc> is such an address once its
// character references are read. With the no-break space counted in front,
// no host was found here, and new URL() took about 105 ms to read the host
// of one label of 8,000 CJK ideographs after it, in rankLinks() and again in
// routeLinks(). An address read as it is, in which new URL() finds no host
// after such a character, is then passed over where that host does not fit.
// At the end such characters are counted: one more can only pass an address
// over.
function writtenHost(raw) {
  let text = String(raw);
  if (/[\t\n\r]/.test(text)) text = text.replace(/[\t\n\r]/g, "");
  const slash = (at) => {
    const code = text.charCodeAt(at);
    return code === 0x2f || code === 0x5c;
  };
  let at = 0;
  while (at < text.length && blank(text.charCodeAt(at))) at++;
  let scheme = "";
  const letter = (code) => (code | 0x20) >= 0x61 && (code | 0x20) <= 0x7a;
  const schemeChar = (code) => letter(code) || (code >= 0x30 && code <= 0x39) || code === 0x2b || code === 0x2d || code === 0x2e;
  if (letter(text.charCodeAt(at))) {
    let end = at + 1;
    while (schemeChar(text.charCodeAt(end))) end++;
    if (text.charCodeAt(end) === 0x3a) {
      scheme = text.slice(at, end).toLowerCase();
      at = end + 1;
    }
  }
  if (scheme ? !WEB_SCHEMES.has(scheme) : !(slash(at) && slash(at + 1))) return null;
  // A file: address has a host only after exactly two slashes or
  // backslashes: with fewer, or with a third, the parser reads no host, and
  // what follows is a path, which it reads in a moment however long (1 ms
  // for 30,000 CJK ideographs after file:///, Node.js 22.22). Read as a
  // host, the folder of file:/// then 64 such characters had a steps file's
  // visit refused with words about a host the address does not have.
  if (scheme === "file") {
    if (!slash(at) || !slash(at + 1) || slash(at + 2)) return null;
    at += 2;
  } else while (slash(at)) at++;
  HOST_END.lastIndex = at;
  let end = HOST_END.test(text) ? HOST_END.lastIndex - 1 : text.length;
  if (end === text.length) while (end > at && text.charCodeAt(end - 1) <= 0x20) end--;
  // A file: address has no user part and no port: its host runs to its end.
  if (scheme === "file") return text.slice(at, end);
  const user = text.lastIndexOf("@", end - 1);
  if (user >= at) at = user + 1;
  // Node.js's URL parser reads a /, \ or ? that a [ of the host holds, up to
  // the next ], as a part of the host, and refuses such a host only once it
  // has read it so: https://a[/ then 100,000 CJK ideographs then ]/ took it
  // 3.2 s, as a label of that length does, where the host was found here as
  // a[ and fit (Node.js 22.22). So where a [ comes before the host ends, the
  // host runs on past such characters to the first one that no [ holds, a #
  // or the end. The user part stays parted at the last @ before the first /,
  // \, ? or #, as the parser parts it: with an @ among the ideographs, the
  // parser took as long. A host longer than LONG_WRITTEN does not fit, so the
  // [ is looked for, and the host followed past it, no further than that.
  if (end - at <= LONG_WRITTEN) {
    let open = at;
    while (open < end && text.charCodeAt(open) !== 0x5b) open++;
    if (open < end) {
      let held = false;
      let i = open;
      for (; i < text.length && i <= at + LONG_WRITTEN; i++) {
        const code = text.charCodeAt(i);
        if (code === 0x5b) held = true;
        else if (code === 0x5d) held = false;
        else if (code === 0x23 || (!held && (code === 0x2f || code === 0x5c || code === 0x3f))) break;
      }
      end = i;
      if (end === text.length) while (end > at && text.charCodeAt(end - 1) <= 0x20) end--;
    }
  }
  // A host longer than LONG_WRITTEN does not fit, whatever follows it, and
  // one longer than LONG_XN is looked at whole by NOT_PLAIN, its port with
  // it (see plainHost()), so the : before a port is looked for no further
  // than LONG_XN.
  let inside = false;
  for (let i = at; i < end && i <= at + LONG_XN; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x5b) inside = true;
    else if (code === 0x5d) inside = false;
    else if (code === 0x3a && !inside) return text.slice(at, i);
  }
  return text.slice(at, end);
}
const HOST_END = /[/\\?#]/g;
// A character left out before an address: a space or a control character
// of ASCII, which new URL() leaves out, or a space or a line end past ASCII,
// which String.prototype.trim() takes off (Unicode's spaces, U+2028, U+2029
// and U+FEFF).
const blank = (code) =>
  code <= 0x20 || code === 0xa0 || code === 0x1680 || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000 || code === 0xfeff;

// Whether an address a site wrote, as a link, a sitemap, robots.txt or a
// manifest gives it, or a steps file's visit (see normalizeStep() in
// steps.js), names a host that fits in a name DNS can resolve: at most
// LONG_NAME characters, not counting one dot at its end, and no label
// longer than LONG_LABEL. new URL() turns a label past ASCII into its ASCII
// form in time that grows with the label's length times the number of
// different characters in it, and takes that time for a host it then
// refuses too: 102 ms for a label of 8,000 different CJK ideographs, 6.7 s
// for 200,000, and a sitemap index of one such address kept a run given
// --timeout 30 going 93 s, where a stop was heard only at its end. DNS
// carries no such name. The kit's browser opened one under localhost, which
// the kit takes for this machine without asking DNS (Chrome 155, a label of
// 70 letters); such a name a site wrote is held to the same bounds, and a
// steps file's visit to one is refused only where new URL() would read its
// host slowly (see plainHost()). A label written past
// ASCII is longer still once it is written as xn--, so a name DNS can carry
// is not passed over by this, but for one written with characters that
// IDNA leaves out or joins, as a soft hyphen or a letter and its accent
// written as two, which are counted as written. The host is read as
// writtenHost() finds it, each run of escapes read as the UTF-8 it stands
// for (encodeURI() writes a host past ASCII so), parted into labels at a
// dot and at the three stops IDNA reads as dots (U+3002, U+FF0E and
// U+FF61), and counted in characters; one written in more than LONG_WRITTEN
// characters is passed over before that, as reading the escapes and
// counting the characters of a host of 5,000,000 characters took up to
// 387 ms. An address with no host of its own (a path), or whose scheme is
// no web scheme, whose host new URL() reads as written, fits. Linear in the
// address, as a sitemap can write an address of megabytes.
function hostFits(raw) {
  let host = writtenHost(raw);
  if (host === null) return true;
  if (host.length > LONG_WRITTEN) return false;
  host = escapesRead(host);
  let name = 0;
  let label = 0;
  let dot = false;
  for (const char of host) {
    dot = char === "." || char === "\u3002" || char === "\uff0e" || char === "\uff61";
    label = dot ? 0 : label + 1;
    name++;
    if (label > LONG_LABEL) return false;
  }
  return name - (dot ? 1 : 0) <= LONG_NAME;
}

// A host with each run of escapes read as the UTF-8 it stands for, once, as
// the URL parser reads it: %2578 is %78, no x.
function escapesRead(host) {
  if (!host.includes("%")) return host;
  return host.replace(/(?:%[0-9a-f]{2})+/gi, (run) => Buffer.from(run.replace(/%/g, ""), "hex").toString("utf8"));
}

// Whether new URL() reads the host of an address in a moment, a few ms at
// most: the host as writtenHost() finds it holds no [; once its escapes are
// read (see escapesRead()), each label in it past ASCII holds at most
// SLOW_LABEL characters, each label written xn-- in any letter case stands
// for at most SLOW_LABEL (see standsFor()), and such labels come to at most
// SLOW_LABELS together; and the host is written in at most LONG_WRITTEN
// characters where it holds a label past ASCII, and in at most LONG_XN
// where it holds one written xn--. A label in ASCII alone counts only toward
// those last bounds. new URL() turns a label past ASCII into its ASCII form
// in time that grows with the label's length times the number of different
// characters in it, puts the marks of a label in their order in time that
// grows with the square of their number, and reads a label written xn--
// back in time that grows with the square of the characters it stands for,
// where it reads a host in ASCII alone in a moment, however long, and the
// rest of a host that holds a label past ASCII at about 40 ns a character.
// On Node.js 22.22, in CPU time a read: a label of 1,000 different CJK
// ideographs 1.6 ms and two of them 3.3 ms, against 154 ms for 10,000; a
// letter and 999 marks out of order 0.45 ms, against 4.5 s for 99,999; a
// label written xn-- that stands for a letter and 999 marks of 18 classes,
// falling, 0.9 ms, against 3.5 ms for one that stands for 2,000 such, and
// the xn-- forms of 340 and of 1,000 different ideographs 0.02 and 0.06 ms;
// 3,036 letters and one U+00FC 0.05 ms, against 115 ms for 3,000,000
// letters and one U+00FC, where a label of 1,000,000 letters alone took 1
// ms. A label written xn-- is held to the bounds of the label it stands
// for, so the xn-- form new URL() writes of a host kept as written is kept
// too (see LONG_XN), but where new URL() maps labels to more characters
// than those bounds, one alone or together, as it maps U+3316 to six and
// U+3389 to four: three labels of 120 U+3316 are 720 characters each and
// 2,160 together once mapped (see SLOW_LABELS). A [ makes
// no plain host: the parser reads a host on past a /, \ or ? that a [
// holds, where writtenHost() follows it no further than LONG_WRITTEN
// characters, so the host found there can be in ASCII where the one the
// parser reads is not:
// https://a[/ then 4,000 letters, 30,000 ideographs and ]/ took it 1.1 s.
// No host with a [ that does not fit is one new URL() takes. A steps file's
// visit is refused where its host neither fits nor is plain (see
// normalizeStep() in steps.js): the kit opens a name under localhost with a
// label longer than 63 without asking DNS (see localName()), and the
// demo.yaml of a tour of one visits it as new URL() writes it, a label past
// ASCII in its xn-- form. An address with no host of its own to find (see
// writtenHost()) is plain. Linear in the address: a host written in more
// than LONG_XN characters is looked at by NOT_PLAIN alone, and no escape of
// it is read.
function plainHost(raw) {
  let host = writtenHost(raw);
  if (host === null) return true;
  if (host.length > LONG_XN) return !NOT_PLAIN.test(host);
  if (host.includes("[")) return false;
  if (host.length > LONG_WRITTEN && PAST_ASCII.test(host)) return false;
  host = escapesRead(host);
  let together = 0;
  for (const label of host.split(STOPS)) {
    let length;
    if (/[^\x00-\x7f]/.test(label)) length = [...label].length;
    else if (/^xn--/i.test(label)) length = standsFor(label);
    else continue;
    together += length;
    if (length > SLOW_LABEL || together > SLOW_LABELS) return false;
  }
  return true;
}
// A dot and the three stops IDNA reads as dots (U+3002, U+FF0E and U+FF61).
const STOPS = /[.\u3002\uff0e\uff61]/;
// A character past ASCII or an escape of a byte past ASCII, which a host
// written in more than LONG_WRITTEN characters holds in no label new URL()
// reads in a moment (see plainHost()).
const PAST_ASCII = /[^\x00-\x7f]|%[89a-f][0-9a-f]/i;
// What makes a host written in more than LONG_XN characters no plain one: a
// character past ASCII or an escape of a byte past ASCII, a [, or xn-- at
// the start of a label, each of its characters and the dot before it
// written as itself or as an escape (%2E, %78 or %58, %6E or %4E, %2D).
const NOT_PLAIN = /[^\x00-\x7f]|%[89a-f][0-9a-f]|\[|(?:^|\.|%2e)(?:x|%[57]8)(?:n|%[46]e)(?:-|%2d)(?:-|%2d)/i;

// The characters a label written xn-- stands for, as new URL() reads it
// back: those before its last hyphen, and one for each number its digits
// after that hyphen write (RFC 3492 6.2, its numbers held below 2^31),
// counted in one pass that builds no label. A label that is no Punycode, as
// one with a character that is no digit of it or a number of 2^31 or more,
// counts by its length, which is never less than what a label stands for.
function standsFor(label) {
  const code = label.slice(4);
  const last = code.lastIndexOf("-");
  let count = Math.max(last, 0);
  let at = last > 0 ? last + 1 : 0;
  let n = 0x80;
  let i = 0;
  let bias = 72;
  while (at < code.length) {
    const old = i;
    let w = 1;
    for (let k = 36; ; k += 36) {
      if (at >= code.length) return label.length;
      const digit = punycodeDigit(code.charCodeAt(at++));
      if (digit < 0 || digit > Math.floor((PUNYCODE_MOST - i) / w)) return label.length;
      i += digit * w;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (digit < t) break;
      if (w > Math.floor(PUNYCODE_MOST / (36 - t))) return label.length;
      w *= 36 - t;
    }
    bias = punycodeBias(i - old, count + 1, old === 0);
    if (Math.floor(i / (count + 1)) > PUNYCODE_MOST - n) return label.length;
    n += Math.floor(i / (count + 1));
    i = (i % (count + 1)) + 1;
    count++;
  }
  return count;
}
// The largest number a label written xn-- holds (RFC 3492 6.4).
const PUNYCODE_MOST = 0x7fffffff;
// What a character of a label written xn-- stands for as a digit: a to z
// and A to Z for 0 to 25, 0 to 9 for 26 to 35, and -1 for any other.
const punycodeDigit = (code) =>
  code >= 0x30 && code <= 0x39 ? code - 22 : code >= 0x41 && code <= 0x5a ? code - 0x41 : code >= 0x61 && code <= 0x7a ? code - 0x61 : -1;
// The bias of RFC 3492 6.1 after a number, which says where the digits of
// the next one end.
function punycodeBias(delta, points, first) {
  delta = first ? Math.floor(delta / 700) : Math.floor(delta / 2);
  delta += Math.floor(delta / points);
  let k = 0;
  for (; delta > 455; k += 36) delta = Math.floor(delta / 35);
  return k + Math.floor((36 * delta) / (delta + 38));
}

// An address, or a part of one, with each escape that stands for a
// character read back as that character, as decodeURI() reads it, so an
// address the browser gives and the address asked are written alike where
// they differ in writing alone: Chrome 155 writes a | of a path as %7C, in
// the request it makes and in the address it gives back, where new URL()
// keeps the | as it is. An escape of a character that parts an address (/,
// ?, # and the like) or of % itself stays as it is, as %2F is no / of the
// path, and so does one that stands for no character (%zz, a lone byte).
// For comparing addresses only: what it gives is no address to open.
const ESCAPED = /%[0-7][0-9a-f]|%[cd][0-9a-f]%[89ab][0-9a-f]|%e[0-9a-f](?:%[89ab][0-9a-f]){2}|%f[0-7](?:%[89ab][0-9a-f]){3}/gi;
function unescaped(text) {
  const written = String(text);
  if (!written.includes("%")) return written;
  return written.replace(ESCAPED, (escape) => {
    if (escape === "%25") return escape;
    try {
      return decodeURI(escape);
    } catch {
      return escape;
    }
  });
}

// The addresses a host, as a URL gives it, stands for here: an IP address
// itself, the browser's own for a name under localhost, or what the name
// resolves to (see addressesOf). {list} of {address, family}, or {error}.
function addressesFor(hostname) {
  const host = lookupKey(hostname);
  const family = net.isIP(bareIp(host));
  if (family) return Promise.resolve({ list: [{ address: bareIp(host), family }] });
  if (localName(host)) return Promise.resolve({ list: LOOPBACK });
  return addressesOf(host);
}

// The rule for a run that starts at `start`, the address it was given, or
// at no address ("", for a manifest read from a file). refuses(url)
// resolves to "" for an address the run may open, else to what it is, as
// said after "it is": not a web address, on the host the kit opens nothing
// on (see UPDATER_HOST), at an address the host's
// MAKERSMCP_REFUSE_ADDRESSES refuses, not on the public internet, on a host
// whose name could not be looked up, or on a port other than 80 and 443
// away from the address given. lookupWhy(url): why the name of a host
// refuses() calls one whose name could not be looked up was not, in a few
// words (see lookupWhy()). unresolved: why the host of the address given
// could not be looked up, or "": a run given it opens nothing. refused: why
// MAKERSMCP_REFUSE_ADDRESSES refuses the address given, or why a name of it
// that answers both on the public internet and off it is not opened (see
// standing()), or that it is on the host the kit opens nothing on, or ""
// likewise. Throws when MAKERSMCP_REFUSE_ADDRESSES does not parse, and
// when this machine's network interfaces cannot be read (see
// interfacesUnread()), so a run stops before any work.
async function guardFor(start) {
  const refusals = hostRefusals();
  const unread = interfacesUnread();
  if (unread) throw new Error(unreadText(unread));
  let from = null;
  try {
    from = start ? new URL(start) : null;
  } catch {
    from = null;
  }
  const web = Boolean(from) && /^https?:$/.test(from.protocol);
  // An address given on the host the kit opens nothing on is refused as it
  // stands, its name looked up nowhere. The name given is kept with its
  // answer for the whole run (see addressesOf()).
  const kept = web && keptOut(from);
  if (web && !kept) keepName(lookupKey(from.hostname));
  const at = web && !kept ? await standing(from.hostname) : "";
  const local = at === "inside";
  // A name given whose answers mix, which the run refuses as a whole, the
  // address given and every page of it.
  const mixed = at === "mixed" ? mixedWhy((await addressesFor(from.hostname)).list) : "";
  const ofMixed = (url) => Boolean(mixed) && hostOf(url) === hostOf(from);
  // The host and port given on this machine or its network, which the run
  // opens though they are not on the public internet; and the scheme, host
  // and port given, which the run opens on any port, and https on the host
  // and port of an http address given, the same program: the browser goes
  // there itself for a host that asks for https, as every .dev and .app
  // name does (HSTS) in the ten weeks after it was built, and a server can redirect there on its own port, so
  // http://myapp.dev:8080/ stopped the run on the address the browser
  // itself opened for it. A move from https down to http on that port is
  // not the address given. From an http address given on port 80, https on
  // port 443 of that host is the address given too where the browser goes
  // there first by itself (see triedOverHttps()): a site given by http at a
  // name of the user's network that leads to one of its addresses, as
  // intranet.acme.com, failed as the browser tried it there, and so would
  // one given at an address of this machine's own on the public internet,
  // as a server holds, which the run takes for this machine (see ownIp()).
  // Of a host the browser does not try so, as myapp.test, port 443 is
  // another program, which a page of the site could have the run open.
  // On the port given, this machine's own names (localhost, 127.0.0.1 and
  // ::1) are the host given when it is one of them, where they reach an
  // address of it, which is all they reach (see lookupFor()): a site given
  // at http://127.0.0.1:4000/ whose pages name their styles, scripts and
  // pictures at http://localhost:4000/, as Jekyll writes them, was taken
  // without them, where 0.1.3, which judged documents alone, took them.
  // 127.0.0.1 and ::1 reach no address of each other, and can be two
  // programs on one port. No other host is the host given: not a name under
  // localhost, and not a name every address of which is one of the host
  // given's, however it is looked up. Many sites are served at one address
  // and port, a program there picking each by its name, as Laravel Valet or
  // Herd serve *.test, DDEV's router *.ddev.site, which the public DNS
  // answers with 127.0.0.1, Traefik or Caddy *.localhost, a web server its
  // virtual hosts, and an ingress an intranet's apps: taken for the host
  // given, such a name had a page of http://app1.test/ have the run load a
  // frame and a picture of http://app2.test/, another site at 127.0.0.1:80,
  // and a fetch() read its data, and a home page that moved on there had
  // the tour take that site's pages. So a site that moves on to another of
  // its names, as a server's own.example to www.own.example at its own
  // address, stops the run at that move, which names where it leads: given
  // that name, the run takes it. shared(url): the addresses of this
  // machine the host of url stands for that the host given does too, or
  // null (see sharedAddresses()).
  const shared = (url) => (local ? sharedAddresses(from.hostname, url.hostname) : null);
  const sameHost = (url) => hostOf(url) === hostOf(from) || Boolean(shared(url));
  const tried = web && from.protocol === "http:" && portOf(from) === "80" && triedOverHttps(from.hostname);
  const upgraded = (url) => tried && url.protocol === "https:" && portOf(url) === "443";
  const samePort = (url) => portOf(url) === portOf(from) || upgraded(url);
  const given = (url) => local && sameHost(url) && samePort(url);
  const own = (url) => web && sameHost(url) && samePort(url) && (url.protocol === from.protocol || (from.protocol === "http:" && url.protocol === "https:"));
  const parse = (raw) => {
    try {
      return new URL(String(raw));
    } catch {
      return null;
    }
  };
  // Why the host's setting refuses an address of a host, as said after "it
  // is", by the address, and by the address a connection to it reaches
  // where that is the one it names.
  const refusedWhy = (address) => {
    const reached = refusals.via(address);
    return reached ? reachesHere(bareIp(address), reached) : refusedHere(bareIp(address));
  };
  // Why the host's setting refuses the first address of a host that it
  // refuses, or "". A name that cannot be looked up has none to judge: it
  // is refused as such.
  const refusedAt = async (hostname) => {
    if (!refusals.size) return "";
    const { list } = await addressesFor(hostname);
    const hit = (list || []).find((answer) => refusals.has(answer.address));
    return hit ? refusedWhy(hit.address) : "";
  };
  const firstRefused = web && !kept ? await refusedAt(from.hostname) : "";
  return {
    local,
    fakeAnswer: async () => (local ? fakeAnswer(from.hostname) : ""),
    unresolved: at === "unknown" ? await lookupWhy(from.hostname) : "",
    refused: kept ? KEPT_OUT : firstRefused || mixed,
    async refuses(raw) {
      const url = parse(raw);
      if (!url || !/^https?:$/.test(url.protocol)) return NOT_WEB;
      if (keptOut(url)) return KEPT_OUT;
      // Away from the host given, a name the machine looks for on its own
      // networks is refused before anything asks for it (see networkName()).
      if (!(web && sameHost(url)) && networkName(lookupKey(url.hostname))) return local ? NOT_GIVEN : NOT_PUBLIC;
      const hit = await refusedAt(url.hostname);
      if (hit) return hit;
      if (ofMixed(url)) return mixed;
      const port = portOf(url);
      const anyPort = own(url) || WEB_PORTS.has(port);
      if (given(url)) return anyPort ? "" : otherPort(port, web);
      const where = await standing(url.hostname);
      if (where === "unknown") return UNRESOLVED;
      if (where === "mixed") return mixedWhy((await addressesFor(url.hostname)).list);
      if (where === "inside") return insideWhy(url.hostname, (await addressesFor(url.hostname)).list, local);
      return anyPort ? "" : otherPort(port, web);
    },
    lookupWhy(raw) {
      const url = parse(raw);
      return lookupWhy(url ? url.hostname : "");
    },
    // For a connection the kit or the browser's proxy makes, to an address
    // refuses() took: the lookup that connects it to the addresses
    // refuses() judged, the answer the run keeps for the name (see
    // addressesOf()), and never to an answer of the DNS that was not judged:
    // a name the run has let go since is looked up anew, and the answer it
    // then gets is judged here. For the host and port given it hands back the
    // addresses the run takes that host for, both of this machine's for a
    // name under localhost, as the browser takes them (see addressesFor()):
    // left to Node.js's own lookup, which can ask with ADDRCONFIG, ::1 was
    // left out where the machine's only IPv6 address is its loopback's, as
    // in a container on Docker's own network, so a server that listens on
    // ::1 alone, as one started on localhost can, was not reached, and its
    // robots.txt, its sitemaps and its page for --pwa-check were not read.
    // It reads the host as refuses() does (see lookupKey()), and refuses
    // again an answer that is not public, away from the host and port
    // given, or that MAKERSMCP_REFUSE_ADDRESSES names, failing the request
    // before it connects, with the reason as refuses() gives it. refuses()
    // refuses such a name first, from the same answer; with this refusal
    // taken out, a host the lookup read otherwise than refuses(), one
    // written with two dots at its end, had the kit's request connect to
    // 127.0.0.1. undefined for what is no address.
    lookupFor(raw) {
      const url = parse(raw);
      if (!url) return undefined;
      return (hostname, options, callback) => {
        const refuse = (why) => callback(Object.assign(new Error(`${hostname} is ${why}`), { code: "ENOTPUBLIC", hostname, refused: `it is ${why}`, why, at: url.href }));
        // The host and port given on this machine or its network, asked for
        // by its own name: every address of it goes, as the run opens it,
        // and of another of this machine's names only those it shares with
        // the host given (see shared()).
        const inside = given(url) && lookupKey(hostname) === lookupKey(url.hostname);
        const only = inside ? shared(url) : null;
        addressesFor(hostname).then(({ list, error }) => {
          if (error) return callback(error);
          const hit = list.find((answer) => refusals.has(answer.address));
          if (hit) return refuse(refusedWhy(hit.address));
          if (ofMixed(url) && lookupKey(hostname) === lookupKey(url.hostname)) return refuse(mixed);
          if (!inside && list.some((answer) => insideIp(answer.address))) return refuse(list.every((answer) => insideIp(answer.address)) ? insideWhy(hostname, list, local) : mixedWhy(list));
          const family = options && options.family;
          const fit = list.filter((answer) => (!family || answer.family === family) && (!only || only.includes(bareIp(answer.address))));
          if (!fit.length) return callback(Object.assign(new Error(`${hostname} has no address`), { code: "ENOTFOUND", hostname }));
          if (options && options.all) callback(null, fit);
          else callback(null, fit[0].address, fit[0].family);
        });
      };
    },
  };
}

// A GET the kit makes itself, as fetch makes it, with every address on the
// way judged by guard first: redirects are followed by hand, 5 at most, and
// each is judged again. Resolves to {url, status, ok, type, body}, the body
// decompressed and cut at maxBytes; fails with refused set, the reason, for
// an address the guard refuses, why, what the guard said of it, and at, that
// address. An address whose host fits in no name DNS can resolve (see
// hostFits()) fails before new URL() reads it, as one that does not parse
// does: a page's manifest link comes as the browser hands it over, as it
// is written where the browser could not read it. A redirect's Location
// comes as Node.js reads a header, a byte a character, 16 KB at most, which
// new URL() reads in a moment whatever it holds (0.2 ms for 16,000
// characters past ASCII); the words name where it leads by its first
// ADDRESS_SHOWN characters (see shownAddress()). headersFor(url): headers of
// the one address alone, asked for each address on the way (see signedFor()
// in pick.js).
const REDIRECTS = 5;

async function getChecked(raw, { guard, headers = {}, headersFor = () => ({}), timeoutMs = 15_000, maxBytes = Infinity } = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  if (!hostFits(raw)) throw new Error("its host is longer than DNS allows");
  let url = new URL(raw);
  for (let hop = 0; ; hop++) {
    const why = await guard.refuses(url.href);
    if (why) {
      const reason = hop ? `it leads to ${shownAddress(url.href)}, which is ${why}` : `it is ${why}`;
      throw Object.assign(new Error(reason), { refused: reason, why, at: url.href });
    }
    const res = await requestOf(url, { headers: { "accept-encoding": "gzip, deflate, br", ...headers, ...headersFor(url) }, lookup: guard.lookupFor(url.href), signal });
    const location = res.headers.location;
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && location && hop < REDIRECTS) {
      res.resume();
      url = new URL(location, url);
      continue;
    }
    const body = await bodyOf(res, maxBytes);
    return { url: url.href, status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, type: String(res.headers["content-type"] || ""), body };
  }
}

// A request goes to the address the lookup hands back, through no proxy (an
// agent of its own): Node.js sends a request through the proxy HTTP_PROXY or
// HTTPS_PROXY names once NODE_USE_ENV_PROXY is set, or with
// --use-env-proxy, without the lookup the request was given, and the proxy
// looks the name up again for itself, as a site's DNS server can answer
// with 127.0.0.1.
function requestOf(url, { headers, lookup, signal }) {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const req = client.get(url, { headers, agent: false, ...(lookup ? { lookup } : {}), signal }, resolve);
    req.on("error", reject);
  });
}

async function bodyOf(res, maxBytes) {
  const coding = String(res.headers["content-encoding"] || "").trim().toLowerCase();
  const decoder = coding === "gzip" || coding === "x-gzip" ? zlib.createGunzip() : coding === "deflate" ? zlib.createInflate() : coding === "br" ? zlib.createBrotliDecompress() : null;
  const stream = decoder ? res.pipe(decoder) : res;
  if (decoder) res.on("error", (err) => decoder.destroy(err));
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      chunks.push(chunk);
      size += chunk.length;
      if (size > maxBytes) break;
    }
  } finally {
    res.destroy();
  }
  return Buffer.concat(chunks);
}

// The error for an address given whose host could not be looked up, before
// any work: guard is the run's rule for it.
function unresolvedError(url, guard) {
  return new Error(`Could not open ${url}: it is ${UNRESOLVED} (${guard.unresolved}).`);
}

// The error for an address given that the rule refuses as it stands (see
// refused in guardFor()), before any work, likewise.
function refusedError(url, guard) {
  return new Error(`Could not open ${url}: it is ${guard.refused}.`);
}

// The settings that name a proxy for programs to reach the web through, as
// a network that reaches the web only through one gives them, which the
// kit does not use: its browser goes through the run's own proxy, which
// connects to each site itself, as the kit's own requests do (see proxy.js
// and requestOf()).
const PROXY_SETTINGS = ["https_proxy", "HTTPS_PROXY", "http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"];

// What the address given did when such a network makes it fail: no name is
// found, no connection is made, or no answer comes, in the browser's words
// or in those of a file the kit reads itself (see pwa.js reasonOf()).
const UNREACHED_GIVEN = /^Could not (?:open|read) (\S+): (?:net::ERR_(?:NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|CONNECTION_[A-Z_]+|ADDRESS_UNREACHABLE|INTERNET_DISCONNECTED|TIMED_OUT|EMPTY_RESPONSE|TUNNEL_CONNECTION_FAILED)\b|it is on a host whose name could not be looked up|no answer in \d+ s|\S+ was not found|E(?:CONNREFUSED|TIMEDOUT|HOSTUNREACH|NETUNREACH|CONNRESET|AI_AGAIN)\b)/;

// An address on the host of the address the words name (named): the
// address given, read as the kit reads one, https:// where it names no
// scheme (see parseAddress() in shots.js), where named is its start, or
// where named was cut inside its host or port and the host and port of the
// address given start with what named has of them, whatever scheme and user
// part either has; else named itself (see throughNoProxy()). An address of
// the web has a slash after its host and port, so named was cut before it
// where it has none after its scheme's //, and a user part there is passed
// over. A run's words name every address without its user name and password
// (see signed.js), the home page's too, which is opened with those of the
// address given (see homeOf() in pick.js): for an address given with them,
// the words are no start of it, and a name under localhost of 243 characters
// read from them alone got the word (Chrome 155). Where the words
// name an address whole, it can be the start of the given one only on the
// same host and port, as an address writes its path after them.
function wholeOf(named, given) {
  const text = String(given || "").trim();
  if (!text) return named;
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return named;
  }
  if (url.href.startsWith(named)) return url.href;
  const cut = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?([^/@]*)$/i.exec(named);
  return cut && url.host.startsWith(cut[1]) ? url.href : named;
}

// A run's last words for an address given that it could not reach, with
// the word, when one of those settings is set, that the kit does not use
// the proxy it names; the setting's value is not said, as it can hold a
// password. An address of this machine or of a private network by its
// form, as a server under development that is not running, a name under
// .local or of one label among them (see networkName()), as a device of
// the user's network or an intranet's host that a network's proxy
// settings send past the proxy, gets no such word. On a server or a CI
// runner that reaches the web only through such a proxy, 0.1.3's browser
// went through it; without this word a run there gave only the browser's
// words for a connection that failed. given: the address the run or the
// demo was given, as written or whole, or the one the demo's first step
// visited. The words name an address by its first 200 characters (see
// openOnce() in chrome.js), so where the address they name is the start of
// the given one, or is cut inside a host and port the given one starts
// with, the host is read from the given one (see wholeOf()): read from the
// words, a name under localhost of 243 characters, which DNS allows, lost
// its end there, was taken for a public name, and the run and the demo
// that could not reach it got the word (Chrome 155).
function throughNoProxy(message, given = "") {
  const name = PROXY_SETTINGS.find((one) => process.env[one]);
  const found = name ? UNREACHED_GIVEN.exec(String(message)) : null;
  if (!found) return message;
  let host = "";
  try {
    host = lookupKey(new URL(wholeOf(found[1], given)).hostname);
  } catch {
    return message;
  }
  if (localName(host) || networkName(host) || (net.isIP(bareIp(host)) && insideIp(host))) return message;
  const text = String(message).trim();
  return `${text}${/[.!?]$/.test(text) ? "" : "."} easyscreenshotkit does not use the proxy ${name} names: its browser and its own requests connect to each site themselves, so on a network that reaches the web only through that proxy, it reaches no site.`;
}

module.exports = { guardFor, getChecked, shownAddress, ownCopy, digestOf, RECORDS_MOST, ADDRESS_SHOWN, hostOf, hostFits, plainHost, unescaped, noEnd, sharedAddresses, notPublicIp, ownIp, kernel, interfacesUnread, hostRefusals, refusalsProblem, unresolvedError, refusedError, otherPort, refusedHere, stopLookups, endPastLookups, throughNoProxy, keptOut, NOT_WEB, NOT_PUBLIC, NOT_GIVEN, UNRESOLVED, UPDATER_HOST, KEPT_OUT, REFUSE_SETTING };
