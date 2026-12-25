"use strict";

// Which addresses a run opens and reads (lib/address.js): only web
// addresses, and from a site on the public internet only addresses on it,
// on port 80 or 443 away from the address given, and none the host's
// MAKERSMCP_REFUSE_ADDRESSES names, so a site, a steps file or a manifest
// cannot send the kit to this machine, its network or another program of a
// host. No browser here.

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const dns = require("node:dns");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { domainToASCII } = require("node:url");
const { guardFor, getChecked, hostFits, plainHost, notPublicIp, hostRefusals, refusalsProblem, unresolvedError, refusedError, throughNoProxy, keptOut, noEnd, UNRESOLVED, KEPT_OUT } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { alternateFor } = require("../skills/easyscreenshotkit/scripts/lib/pick");
const CASES = require("./address-cases.json");
const { urlsRead, onTestClock } = require("./helpers");

const NOT_PUBLIC = "not on the public internet";
const NOT_GIVEN = "not on the public internet, and not on the host and port given";
const SETTING = "MAKERSMCP_REFUSE_ADDRESSES";
const port = (n) => `on port ${n}, not 80 or 443, and not on the scheme, host and port given`;
const here = (address) => `at ${address}, an address ${SETTING} refuses`;

// Names as a DNS server of the site's own would answer them, for the run's
// rule: by name, an address, a list of them, or none for no such name.
// Puts the lookup back as it was.
async function withNames(names, body) {
  const lookup = dns.lookup;
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    const known = names[host];
    if (!known) return process.nextTick(callback, Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND", hostname: host }));
    process.nextTick(callback, null, [known].flat().map((address) => ({ address, family: address.includes(":") ? 6 : 4 })));
  };
  try {
    return await body();
  } finally {
    dns.lookup = lookup;
  }
}

// The run with MAKERSMCP_REFUSE_ADDRESSES set to value, or unset for
// undefined; put back as it was, deleted when it was unset.
async function withSetting(value, body) {
  const saved = process.env[SETTING];
  if (value === undefined) delete process.env[SETTING];
  else process.env[SETTING] = value;
  try {
    return await body();
  } finally {
    if (saved === undefined) delete process.env[SETTING];
    else process.env[SETTING] = saved;
  }
}

// The dots at the end of a host are taken off by a loop (see noEnd() in
// address.js): /\.+$/ starts over at each dot of a run, new URL() takes a
// host of 40,000 dots between two letters, and the pattern held the run's
// only thread 1.2 s on it, the time growing with the square of the run; a
// sitemap index can name such a host, which the rule then reads. Judged by
// the CPU time of the call in a process of its own, ended after 30 s: no
// count of steps can stand for it, as a pattern's steps are V8's own. The
// loop took at most 1 ms here (5 runs at a load of about 20), so the bound
// of 200 ms holds on a machine a hundred times slower, and the pattern,
// which took 1.2 s for 40,000 dots, fails it on any.
test("the dots at the end of a host are taken off in a moment, however long a run of dots before it", { timeout: 60_000 }, () => {
  assert.equal(noEnd("a..b...", "."), "a..b");
  assert.equal(noEnd("...", "."), "");
  assert.equal(keptOut(new URL("https://update.googleapis.com.../x")), true);
  assert.equal(keptOut(new URL("https://update.googleapis.com.x/")), false);
  const timed = [
    "const { keptOut } = require(process.argv[1]);",
    "const cpu = () => { const used = process.threadCpuUsage ? process.threadCpuUsage() : process.cpuUsage(); return (used.user + used.system) / 1000; };",
    'const url = new URL("http://a" + ".".repeat(300000) + "b/");',
    "const before = cpu();",
    "const kept = keptOut(url);",
    "process.stdout.write(JSON.stringify({ length: url.hostname.length, kept, ms: cpu() - before }));",
  ].join("\n");
  const child = spawnSync(process.execPath, ["-e", timed, require.resolve("../skills/easyscreenshotkit/scripts/lib/address")], { encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
  assert.equal(child.signal, null, "keptOut() gave no answer within 30 s for a host of 300,000 dots between two letters");
  assert.equal(child.status, 0, child.stderr);
  const told = JSON.parse(child.stdout);
  assert.deepEqual([told.length, told.kept], [300_002, false]);
  assert.ok(told.ms < 200, `keptOut() took ${told.ms} ms of CPU time`);
});

// An address a site wrote is held to DNS's bounds before new URL() reads it
// (see hostFits() in address.js): new URL() turns a host label past ASCII
// into its ASCII form in time that grows with the label's length times the
// number of different characters in it, 102 ms for 8,000 CJK ideographs and
// 6.7 s for 200,000, the same for a host it then refuses, and a sitemap index
// of one such address kept a run given --timeout 30 going 93 s. A host of
// more than 253 characters, or with a label of more than 63, is no name DNS
// can resolve, and a name written past ASCII is longer still as xn--, so one
// that fits is read: a label of 20 ideographs as it is written, with the
// escapes encodeURI() writes, or parted by an ideographic full stop. The host
// is the one new URL() reads, found the way it finds it: drawn hosts in drawn
// wrappings (schemes in any case, any slashes, a user part, a port, a path,
// tabs, escapes, spaces and control characters around the address) each name
// the host new URL() gives, and each fits as that host's own count says. The
// kit trims a link and a sitemap's address with String.prototype.trim()
// before new URL() reads it (see pick.js linkUrl() and pageUrl()), so what
// trim() takes off in front, a no-break space, U+FEFF, U+3000, U+2028 and
// the rest, is left out too: a sitemap's <loc>&#160;https://...</loc> at a
// host of one label of 8,000 CJK ideographs fitted, as no host was found
// after the no-break space, and new URL() then read that host in 105 ms in
// rankLinks() and again in routeLinks(). Every character trim() takes off is
// found by trim() itself, and the drawn addresses are read trimmed so too.
test("an address's host is held to DNS's bounds as new URL() finds it, before new URL() reads it", { timeout: 60_000 }, () => {
  const ideographs = (n, k = 0) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x4e00 + (((i + k * 13) * 7919) % 20992))).join("");
  const twenty = ideographs(20);
  const forty = ideographs(40);
  const labels = (...lengths) => lengths.map((n, i) => String.fromCharCode(97 + i).repeat(n)).join(".");
  assert.equal(labels(63, 63, 63, 61).length, 253);
  const fits = [
    "https://acme.com/pricing",
    `https://${twenty}.jp/`,
    encodeURI(`https://${twenty}.jp/`),
    `https://${forty}\u3002${forty}\uff0e${forty}\uff61jp/`,
    `https://${"a".repeat(63)}.com/`,
    `https://${labels(63, 63, 63, 61)}/`,
    `https://${labels(63, 63, 63, 61)}./`,
    `https://${"a.".repeat(127)}/`,
    `https://${"%61".repeat(63)}.com/`,
    `https://${"a".repeat(32)}\t\n${"a".repeat(31)}.com/`,
    `https://${"u".repeat(300)}:${"p".repeat(300)}@acme.com:8443/`,
    `https://[${"0:".repeat(7)}1]:8443/`,
    `https://acme.com/${ideographs(8_000)}`,
    `https://acme.com?${ideographs(8_000)}`,
    `/${ideographs(8_000)}`,
    `${ideographs(8_000)}/x`,
    `mailto:${ideographs(8_000)}@acme.com`,
    `foo://${ideographs(8_000)}/`,
    // A file: address has a host only after exactly two slashes or
    // backslashes; with fewer or more, new URL() reads none, and what
    // follows is a path it reads in a moment.
    `file:///${ideographs(8_000)}/x`,
    `FILE:////${ideographs(8_000)}`,
    `file://\\${ideographs(8_000)}/x`,
    `file:/\t//${ideographs(8_000)}/x`,
    `file:/${ideographs(8_000)}/x`,
    `file:${ideographs(8_000)}/x`,
    "",
    "\u00a0https://acme.com/pricing",
    `\ufeff\u3000https://${twenty}.jp/`,
    `\u2028//${twenty}.jp/x`,
  ];
  const passedOver = [
    `https://${"a".repeat(64)}.com/`,
    `https://${labels(63, 63, 63, 62)}/`,
    `https://${ideographs(64)}.jp/`,
    `https://${forty}${forty}.jp/`,
    `https://${ideographs(8_000)}.com/p`,
    `https://${ideographs(8_000)} x.com/p`,
    `HTTPS://${ideographs(8_000)}/`,
    `https:${ideographs(8_000)}`,
    `https:\\\\${ideographs(8_000)}\\x`,
    `//${ideographs(8_000)}/x`,
    `\\/${ideographs(8_000)}/x`,
    ` \u0001https://u:p@${ideographs(8_000)}:8443/x?q#f `,
    `ws://${ideographs(8_000)}/`,
    `ftp://${ideographs(8_000)}/`,
    `file://${ideographs(8_000)}/x`,
    `file://${ideographs(8_000)}@acme.com/x`,
    `file:\\\\${ideographs(8_000)}/x`,
    `FILE:/\\${ideographs(8_000)}/x`,
    `https://${"%61".repeat(64)}.com/`,
    `https://${"a.".repeat(126)}aa/`,
    `https://[a:${"b".repeat(70)}]/`,
    `\u00a0https://${ideographs(8_000)}.com/p`,
    `\ufeffhttps://${ideographs(8_000)}.com/p`,
    `\u3000https://${ideographs(8_000)}.com/p`,
    `\u2028https://${ideographs(8_000)}.com/p`,
    `\u00a0//${ideographs(8_000)}/x`,
    ` \u00a0\t\ufeff\u0001https://${ideographs(64)}.jp/`,
    // A /, \ or ? that a [ holds is read as a part of the host, up to the
    // next ], or to a # or the end with none: https://a[/ then 100,000
    // ideographs then ]/ took new URL() 3.2 s before it refused it, where
    // the host was found as a[ and fit.
    `https://a[/${ideographs(8_000)}]/`,
    `https://a[?${ideographs(8_000)}]/`,
    `https://a[\\${ideographs(8_000)}]/`,
    `https://a[/${ideographs(8_000)}`,
    `https://a[/${ideographs(8_000)}#f`,
    `https://a[/${ideographs(8_000)}@b]/`,
    `https://u@a[/${ideographs(8_000)}]:8443/x`,
    `https://a[/x]b[/${ideographs(8_000)}]/`,
    `//a[/${ideographs(8_000)}]/x`,
    `ws://a[ /${ideographs(8_000)}]/`,
  ];
  // The parser parts a user part at the last @ before the first /, \, ? or #,
  // and a # ends the host whatever a [ holds: these fit, and new URL() reads
  // them in a moment.
  fits.push(`https://${ideographs(8_000)}@a[/b]/`, `https://a[#${ideographs(8_000)}]/`, `https://acme.com/[/${ideographs(8_000)}]`, `https://acme.com?[/${ideographs(8_000)}]`, "https://[::1]:8443/[/x]");
  // A host a [ holds that runs to the end of the address loses the C0
  // controls and spaces at that end, as new URL() trims them: this is the
  // host [::1] to the parser, where counted with them it was one label of
  // 77 characters.
  fits.push(`https://[${"0:".repeat(7)}1]${"\u0001".repeat(60)}`);
  for (const raw of fits) assert.equal(hostFits(raw), true, raw.slice(0, 80));
  for (const raw of passedOver) assert.equal(hostFits(raw), false, raw.slice(0, 80));
  // Every character String.prototype.trim() takes off, as trim() itself
  // finds them, in front of a host that does not fit and of one that does.
  const trimmed = [];
  for (let code = 0; code <= 0xffff; code++) if (String.fromCharCode(code).trim() === "") trimmed.push(String.fromCharCode(code));
  assert.ok(trimmed.length >= 25 && trimmed.includes("\u00a0") && trimmed.includes("\ufeff"), `${trimmed.length} characters`);
  for (const blank of trimmed) {
    const code = blank.charCodeAt(0).toString(16);
    assert.equal(hostFits(`${blank}https://${ideographs(8_000)}.com/p`), false, `U+${code} in front of a host of 8,000 ideographs`);
    assert.equal(hostFits(`${blank}https://${ideographs(64)}.jp/`), false, `U+${code} in front of a label of 64 ideographs`);
    assert.equal(hostFits(`${blank}https://${twenty}.jp/`), true, `U+${code} in front of a label of 20 ideographs`);
    assert.equal(new URL(`${blank}https://${twenty}.jp/`.trim()).hostname, domainToASCII(`${twenty}.jp`), `U+${code}`);
  }
  // Drawn hosts, each made of labels of letters, digits, hyphens, letters
  // past ASCII and a character past U+FFFF, parted by the four dots, long
  // ones in ASCII so that new URL() reads them in a moment.
  let state = 2463534242;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const chars = ["a", "z", "0", "9", "-", "例", "え", "ü", "é", "ß", "Ω", "\u{20000}"];
  const escaped = (text) => [...Buffer.from(text, "utf8")].map((byte) => `%${byte.toString(16).padStart(2, "0")}`).join("");
  let read = 0;
  let over = 0;
  for (let i = 0; i < 5_000; i++) {
    const long = random() < 0.3;
    const parts = Array.from({ length: 1 + Math.floor(random() * 4) }, () => `a${Array.from({ length: long ? 50 + Math.floor(random() * 30) : Math.floor(random() * 12) }, () => pick(chars)).join("")}a`);
    let host = parts.map((part, k) => (k ? pick([".", "\u3002", "\uff0e", "\uff61"]) : "") + part).join("") + (random() < 0.2 ? "." : "");
    if (long) host = host.replace(/[^\x00-\x7f\u3002\uff0e\uff61]/gu, "q");
    const written = random() < 0.3 ? escaped(host) : random() < 0.2 ? host.replace(/^(.)/u, "$1\t") : host;
    const raw = `${pick(["", " ", "\u0001", "\u00a0", "\ufeff", "\u3000", "\u2028", " \u00a0\u0001"])}${pick(["https://", "http://", "HTTPS://", "https:", "https:\\\\", "https:/\\", "http:///", "ws://", "ftp://"])}${pick(["", "u@", "u:p@", "x@y@"])}${written}${pick(["", ":8080"])}${pick(["", "/", "/p?q#f", "?x", "#f", "\\x"])}${pick(["", "  "])}`;
    const parsed = new URL(raw.trim());
    assert.equal(parsed.hostname, domainToASCII(host.replace(/[\u3002\uff0e\uff61]/g, ".")), JSON.stringify(raw));
    const count = [...host].length - (/[.\u3002\uff0e\uff61]$/u.test(host) ? 1 : 0);
    const own = count <= 253 && host.split(/[.\u3002\uff0e\uff61]/u).every((label) => [...label].length <= 63);
    assert.equal(hostFits(raw), own, JSON.stringify(raw));
    if (own) read++;
    else over++;
  }
  assert.ok(read > 1_000 && over > 1_000, `${read} drawn hosts fit and ${over} did not`);
  // Linear in the address: a host of 900,000 ideographs, and hosts of
  // 5,000,000 characters of short labels, of escapes and of [, in a process
  // of its own ended after 30 s. A host longer than any that fits is passed
  // over without its escapes read and its labels counted: read so, the three
  // of 5,000,000 characters took 527 ms. The bound holds the least of three
  // tries, as the cost test of the watch of a page's own files does: here a
  // try of the five takes 27 to 46 ms, the first up to 98 ms as it first
  // reads the long strings, and the least of the three was at most 43 ms in
  // 60 runs, half of them at a load of 30 to 42; the one try there was took
  // 160 and 234 ms in two whole suites, each in the suite's first two
  // seconds, where the ten test files start at once: time the busy machine
  // added, not hostFits()'s own work.
  const timed = [
    "const { hostFits } = require(process.argv[1]);",
    "const cpu = () => { const used = process.threadCpuUsage ? process.threadCpuUsage() : process.cpuUsage(); return (used.user + used.system) / 1000; };",
    "const ideographs = Array.from({ length: 900000 }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20992))).join('');",
    "const rows = ['https://' + ideographs + '.com/sitemap.xml', 'https://' + 'a.'.repeat(2500000) + 'com/', 'https://' + '%61'.repeat(1600000) + '/', 'https://' + '['.repeat(5000000) + '/', 'https://acme.com/' + 'a'.repeat(5000000)];",
    "hostFits('https://acme.com/');",
    "const said = [];",
    "const tries = [];",
    "for (let i = 0; i < 3; i++) {",
    "  const before = cpu();",
    "  said.push(rows.map(hostFits));",
    "  tries.push(cpu() - before);",
    "}",
    "process.stdout.write(JSON.stringify({ said, tries }));",
  ].join("\n");
  const child = spawnSync(process.execPath, ["-e", timed, require.resolve("../skills/easyscreenshotkit/scripts/lib/address")], { encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
  assert.equal(child.signal, null, "hostFits() gave no answer within 30 s");
  assert.equal(child.status, 0, child.stderr);
  const told = JSON.parse(child.stdout);
  for (const said of told.said) assert.deepEqual(said, [false, false, false, false, true]);
  assert.equal(told.tries.length, 3);
  assert.ok(Math.min(...told.tries) < 150, `hostFits() took ${told.tries.map((ms) => ms.toFixed(1)).join(", ")} ms of CPU time in three tries`);
});

// A host new URL() reads in a moment is plain (see plainHost() in
// address.js): it holds no [, which the parser follows past a / it holds,
// where writtenHost() follows it no further than LONG_WRITTEN characters;
// its escapes read, each label past ASCII holds at most 1,000 characters,
// each label written xn-- in any letter case stands for at most 1,000, and
// such labels come to at most 2,000 together; and the host is written in
// at most 3,048 characters where it holds a label past ASCII, 33,240 where
// it holds one written xn--. A label in ASCII alone counts only toward
// those last bounds, so a host in ASCII alone is plain whatever its length.
// A steps file's visit whose host does not fit is refused only where its
// host is not plain either (see normalizeStep() in steps.js), as the kit
// opens a name under localhost with a label longer than 63, and a tour's
// demo.yaml writes a label past ASCII as xn--, which new URL() writes in
// about three characters for each different ideograph. An escape is read
// once, as the parser reads it, so %2578 is no x. Each short form is tried
// again after 3,100 letters, in a host written in more than 3,048
// characters, where it makes the host plain only if it holds no label past
// ASCII, and after 33,300, where it makes it plain only if it holds no
// label past ASCII or written xn--. An address with no host of its own is
// plain. Linear in the address: rows of 2,000,000 characters, of short
// labels, of escapes, of labels that start with an escaped x, n and hyphen,
// of letters with a [ at their end and of letters with an escaped ü at
// their end, and a row of 33,010 whose one label written xn-- is 33,000
// letters long, in a process of its own; the bound holds the least of three
// tries, as the test above does, which was 38 to 39 ms in ten runs at a
// load of 2.1.
test("a host new URL() reads in a moment is plain: no [, no label past ASCII longer than 1,000 characters or written xn-- for more than 1,000, its escapes read, 2,000 together, and none past ASCII in a host written in more than 3,048 or written xn-- in one of more than 33,240", { timeout: 60_000 }, () => {
  let wide = "";
  for (let i = 0; i < 2_100; i++) wide += String.fromCodePoint(0x4e00 + i);
  // Characters, not the code units of a string: 1,000 ideographs of the
  // supplementary planes are written in 2,000.
  let astral = "";
  for (let i = 0; i < 1_001; i++) astral += String.fromCodePoint(0x20000 + i);
  // A label written xn-- counts the characters it stands for, as new URL()
  // reads it back, however many it is written in: the xn-- forms new URL()
  // writes of different ideographs out of order take about three a
  // character, and those of 340 took 1,012. Before its last hyphen it
  // stands for each character, hyphens too; a label that is no Punycode, as
  // one with a _, a number of 2^31 or more, a number its end cuts, or a
  // number that takes a character past 2^31 - 1, counts by its length.
  const spread = (n, from = 0) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x4e00 + (((i + from) * 7919) % 20_000))).join("");
  const xnOf = (host) => new URL(`http://${host}.localhost/`).hostname.replace(/\.localhost$/, "");
  const xn1000 = xnOf(spread(1_000));
  assert.ok(xn1000.length > 2_900, xn1000.length);
  const atMost = `${"a".repeat(33_240 - ".xn--tda.localhost".length)}.xn--tda.localhost`;
  const plain = [
    `http://${"a".repeat(70)}.localhost:3000/`,
    `http://${"a".repeat(1_000_000)}.localhost:3000/`,
    "/pricing",
    "mailto:ada@acme.com",
    "HTTP://ACME.COM:8080/",
    `http://${"%61".repeat(70)}.localhost/`,
    "https://acme.com/xn--path?q=xn--#xn--",
    `http://xn--tda@${"a".repeat(3_100)}.localhost/`,
    `http://${wide.slice(0, 1_000)}.localhost/`,
    `http://${astral.slice(0, 2_000)}.localhost/`,
    `http://${"a".repeat(999)}%C3%BC.localhost/`,
    `http://${encodeURIComponent(wide.slice(0, 200))}.localhost/`,
    `http://xn--${"a".repeat(996)}.localhost/`,
    `http://%78n--${"a".repeat(996)}.localhost/`,
    `http://%2578n--${"a".repeat(997)}.localhost/`,
    ...[".", "。", "．", "｡"].map((stop) => `http://${wide.slice(0, 1_000)}${stop}${wide.slice(1_000, 2_000)}.localhost/`),
    `http://${"a".repeat(3_036)}.ü.localhost/`,
    // Labels written xn-- for 1,000 characters in seven spellings, the xn--
    // forms new URL() writes of names kept as written, 500 letters and
    // hyphens before the last hyphen with 500 ideographs after it, labels
    // that are no Punycode written in 1,000, and 2,000 labels for one
    // character each.
    `http://xn--${"a".repeat(1_000)}.localhost/`,
    `http://XN--${"A".repeat(1_000)}.localhost/`,
    `http://Xn--${"a".repeat(1_000)}.localhost/`,
    `http://%78n--${"a".repeat(1_000)}.localhost/`,
    `http://%58%4E%2D%2D${"a".repeat(1_000)}.localhost/`,
    `http://www%2Exn--${"a".repeat(1_000)}.localhost/`,
    `http://u@xn--${"a".repeat(1_000)}.localhost/`,
    `http://${xnOf(spread(340))}.localhost/`,
    `http://${xn1000}.localhost/`,
    `http://${xnOf(`${spread(250)}.${spread(250, 250)}.${spread(250, 500)}`)}.localhost/`,
    `http://${xnOf(`${spread(1_000)}.${spread(1_000, 1_000)}`)}.localhost/`,
    `http://${xnOf(`${"a".repeat(3_036)}.ü`)}.localhost/`,
    `http://${xnOf(`${"a-".repeat(250)}${spread(500)}`)}.localhost/`,
    `http://xn--${"_".repeat(996)}.localhost/`,
    `http://xn--${"9".repeat(996)}.localhost/`,
    `http://xn--${"a".repeat(995)}9.localhost/`,
    // Written in 1,001, for 990: its first number, 2^31 - 129, takes the
    // first character to 2^31 - 1.
    `http://xn--8016146o${"a".repeat(989)}.localhost/`,
    `http://${Array(2_000).fill("xn--tda").join(".")}.localhost/`,
    // A host of 33,240 characters with a label written xn--, with its port
    // and a user part.
    `http://${atMost}/`,
    `http://u@${atMost}:3000/`,
  ];
  const notPlain = [
    "https://a[/b]/",
    "http://[::1]:3000/",
    `http://${wide.slice(0, 1_001)}.localhost/`,
    `http://${astral}.localhost/`,
    `http://${"a".repeat(1_000)}%C3%BC.localhost/`,
    `http://xn--${"a".repeat(1_001)}.localhost/`,
    `http://XN--${"A".repeat(1_001)}.localhost/`,
    `http://Xn--${"a".repeat(1_001)}.localhost/`,
    `http://%78n--${"a".repeat(1_001)}.localhost/`,
    `http://%58%4E%2D%2D${"a".repeat(1_001)}.localhost/`,
    `http://www%2Exn--${"a".repeat(1_001)}.localhost/`,
    `http://u@xn--${"a".repeat(1_001)}.localhost/`,
    `http://${xnOf(spread(1_001))}.localhost/`,
    `http://${xnOf(`${"a-".repeat(250)}${spread(501)}`)}.localhost/`,
    `http://xn--${"_".repeat(997)}.localhost/`,
    `http://xn--${"9".repeat(997)}.localhost/`,
    `http://xn--${"a".repeat(996)}9.localhost/`,
    // No Punycode, so counted by its length, 1,001: its first number, 2^31
    // - 128, takes the first character past 2^31 - 1.
    `http://xn--9016146o${"a".repeat(989)}.localhost/`,
    `http://${wide.slice(0, 700)}.${wide.slice(700, 1_400)}.${wide.slice(1_400, 2_100)}.localhost/`,
    `http://${xn1000}.${xnOf(spread(1_000, 1_000))}.xn--tda.localhost/`,
    `http://${Array(2_001).fill("xn--tda").join(".")}.localhost/`,
    `http://${"a".repeat(3_037)}.ü.localhost/`,
    `http://a${atMost}/`,
    `http://u@a${atMost}:3000/`,
  ];
  for (const raw of plain) assert.equal(plainHost(raw), true, raw.slice(0, 80));
  for (const raw of notPlain) assert.equal(plainHost(raw), false, raw.slice(0, 80));
  // Short forms: plain in a short host; in one of more than 3,048
  // characters only where they hold no label past ASCII; in one of more
  // than 33,240 only where they hold no label past ASCII or written xn--.
  const forms = [
    ["ü", false, false],
    ["%C3%BC", false, false],
    ["%ff", false, false],
    ["a。b", false, false],
    ["xn--tda", true, false],
    ["XN--TDA", true, false],
    ["Xn--tda", true, false],
    ["%78n--tda", true, false],
    ["%58%4E%2D%2Dtda", true, false],
    ["www%2Exn--tda", true, false],
    ["axn--b", true, true],
    ["a-b--c.xn-", true, true],
    ["%2578n--tda", true, true],
    ["%61%62", true, true],
  ];
  for (const [form, long, longer] of forms) {
    assert.equal(plainHost(`http://${form}.localhost/`), true, form);
    assert.equal(plainHost(`http://u@${form}.localhost:3000/`), true, form);
    assert.equal(plainHost(`http://${"a".repeat(3_100)}.${form}.localhost/`), long, `3,100 letters and ${form}`);
    assert.equal(plainHost(`http://u@${"a".repeat(3_100)}.${form}.localhost:3000/`), long, `a user part, 3,100 letters and ${form}`);
    assert.equal(plainHost(`http://${"a".repeat(33_300)}.${form}.localhost/`), longer, `33,300 letters and ${form}`);
    assert.equal(plainHost(`http://u@${"a".repeat(33_300)}.${form}.localhost:3000/`), longer, `a user part, 33,300 letters and ${form}`);
  }
  // An IPv6 host holds a [ and fits, so a steps file's visit to one is kept.
  assert.equal(hostFits("http://[::1]:3000/"), true);
  const timed = [
    "const { plainHost } = require(process.argv[1]);",
    "const cpu = () => { const used = process.threadCpuUsage ? process.threadCpuUsage() : process.cpuUsage(); return (used.user + used.system) / 1000; };",
    "const rows = ['https://' + 'a.'.repeat(1000000) + 'com/', 'https://' + '%61'.repeat(700000) + '/', 'https://' + '%2Ex%6E%2D'.repeat(200000) + '/', 'https://' + 'a'.repeat(2000000) + '[/', 'https://' + 'a'.repeat(2000000) + '.%C3%BC/', 'https://%78n--' + 'a'.repeat(33000) + '.com/'];",
    "plainHost('https://acme.com/');",
    "const said = [];",
    "const tries = [];",
    "for (let i = 0; i < 3; i++) {",
    "  const before = cpu();",
    "  said.push(rows.map(plainHost));",
    "  tries.push(cpu() - before);",
    "}",
    "process.stdout.write(JSON.stringify({ said, tries }));",
  ].join("\n");
  const child = spawnSync(process.execPath, ["-e", timed, require.resolve("../skills/easyscreenshotkit/scripts/lib/address")], { encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
  assert.equal(child.signal, null, "plainHost() gave no answer within 30 s");
  assert.equal(child.status, 0, child.stderr);
  const told = JSON.parse(child.stdout);
  for (const said of told.said) assert.deepEqual(said, [true, true, true, false, false, false]);
  assert.equal(told.tries.length, 3);
  assert.ok(Math.min(...told.tries) < 150, `plainHost() took ${told.tries.map((ms) => ms.toFixed(1)).join(", ")} ms of CPU time in three tries`);
});

test("an address on this machine, a private network or a range kept aside is not on the public internet, in any form it is written in", () => {
  for (const ip of ["127.0.0.1", "127.8.9.10", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fd12::1", "[::1]", "fe80::1%eth0"]) {
    assert.equal(notPublicIp(ip), true, ip);
  }
  // IPv6 forms that hold an IPv4 address are judged by that address.
  for (const ip of ["::ffff:7f00:1", "::ffff:127.0.0.1", "::7f00:1", "::ffff:0:7f00:1", "2002:7f00:1::", "64:ff9b::a00:1", "64:ff9b:1::1"]) {
    assert.equal(notPublicIp(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "93.184.215.14", "2606:4700::1111", "::ffff:8.8.8.8", "2002:808:808::", "64:ff9b::808:808"]) {
    assert.equal(notPublicIp(ip), false, ip);
  }
  assert.equal(notPublicIp("not an address"), true);
});

// The cases easybrandkit and easyscreenshotkit judge alike
// (address-cases.json): every IPv6 form that holds an IPv4 address by that
// address, NAT64's well known prefix among them (publicInKitsOnly), and
// Teredo and the other ranges kept aside as not public. 0.1.3 took Teredo's
// 2001::/32 for public, so 2001:0:7f00:1::1, which names the Teredo server
// 127.0.0.1, passed for a site's address. In an address, as the URL parser
// writes them, each IP address of the table the same, but for the one with
// a zone, which no address holds.
test("the shared table of addresses: every IPv6 form that holds an IPv4 address is judged by it, and Teredo and the other ranges kept aside are not public", async () => {
  const { isIP } = require("node:net");
  const reachable = [...CASES.public, ...CASES.publicInKitsOnly];
  for (const ip of CASES.notPublic) assert.equal(notPublicIp(ip), true, ip);
  for (const ip of reachable) assert.equal(notPublicIp(ip), false, ip);
  const guard = await guardFor("");
  const url = (ip) => (ip.includes(":") ? `http://[${ip}]/` : `http://${ip}/`);
  const ips = (list) => list.filter((ip) => isIP(ip) && !ip.includes("%"));
  for (const ip of ips(CASES.notPublic)) assert.equal(await guard.refuses(url(ip)), NOT_PUBLIC, ip);
  for (const ip of ips(reachable)) assert.equal(await guard.refuses(url(ip)), "", ip);
});

// The cases of the host given that easybrandkit and easyscreenshotkit judge
// alike (address-cases.json): the host given is its own name, and where it
// is one of this machine's own names, localhost, 127.0.0.1 or [::1],
// localhost and the others it reaches on its port (theHostGiven). Nothing
// else is, though it lead to an address of the host given
// (notTheHostGiven): many sites are served at one address and port, a
// program there picking each by its name, as Laravel Valet or Herd serve
// *.test and DDEV's router *.ddev.site, so taken for the host given, a page
// of http://app1.test/ had the run load http://app2.test/, another site at
// 127.0.0.1:80, as a frame, a picture and a fetch() that read its data.
test("the shared table of the host given: this machine's own names on its port, and no other host that leads to an address of it", async () => {
  for (const { given, opened } of CASES.theHostGiven) {
    const guard = await guardFor(given);
    assert.equal(guard.local, true, given);
    for (const url of opened) assert.equal(await guard.refuses(url), "", `${given} ${url}`);
  }
  for (const { given, names, refused } of CASES.notTheHostGiven) {
    await withNames(names, async () => {
      const guard = await guardFor(given);
      assert.equal(guard.local, true, given);
      assert.equal(await guard.refuses(given), "", given);
      for (const url of refused) assert.equal(await guard.refuses(url), NOT_GIVEN, `${given} ${url}`);
    });
  }
});

// This machine's own addresses, as its network interfaces hold them, and
// the IPv6 network of each, are not opened away from the address given,
// though their ranges are public: a machine on an IPv6 network holds a
// global address of its own, and a server can hold a public IPv4 address,
// and a site that read one off the run's connection had the browser load a
// service of this machine there. The rest of a public IPv4 range on an
// interface is other people's servers. The interfaces are read as the run
// goes, as their addresses change while it does, at most once a second;
// and an address of this machine given is the user's own choice, as
// localhost is.
test("an address this machine's network interfaces hold, a public one included, and the IPv6 network of one are not opened away from the address given", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const os = require("node:os");
  const saved = os.networkInterfaces;
  const loopback = { lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true, cidr: "127.0.0.1/8" }, { address: "::1", netmask: "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", family: "IPv6", internal: true, cidr: "::1/128", scopeid: 0 }] };
  const server = {
    ...loopback,
    eth0: [
      { address: "81.2.69.160", netmask: "255.255.255.0", family: "IPv4", internal: false, cidr: "81.2.69.160/24" },
      { address: "2a02:1205:5000::1", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: false, cidr: "2a02:1205:5000::1/64", scopeid: 0 },
      { address: "2a02:1205:5000:0:5c1b:2e:9a4f:11d0", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: false, cidr: "2a02:1205:5000:0:5c1b:2e:9a4f:11d0/64", scopeid: 0 },
    ],
  };
  let interfaces = server;
  os.networkInterfaces = () => interfaces;
  // The kernel's lists of this machine's own, which on a machine of many
  // routes are read less often than once a second (see the test of them
  // below), are none here.
  const { kernel } = require("../skills/easyscreenshotkit/scripts/lib/address");
  const savedRead = kernel.read;
  kernel.read = () => "";
  try {
    await withNames({ "own-machine.example": "81.2.69.160", "own-machine.acme.com": "81.2.69.160", "own-machine6.example": "2a02:1205:5000::1", "own-lan6.example": ["93.184.215.14", "2a02:1205:5000::77"], "own-site.example": "93.184.215.14" }, async () => {
      const guard = await guardFor("https://own-site.example/");
      assert.equal(guard.local, false);
      for (const [url, why] of [
        ["http://81.2.69.160/", "at 81.2.69.160, an address of this machine"],
        ["http://[2a02:1205:5000::1]/frame", "at 2a02:1205:5000::1, an address of this machine"],
        ["http://[2a02:1205:5000:0:5c1b:2e:9a4f:11d0]/", "at 2a02:1205:5000:0:5c1b:2e:9a4f:11d0, an address of this machine"],
        ["http://[::ffff:81.2.69.160]/", "at ::ffff:5102:45a0, an address of this machine"],
        ["http://[64:ff9b::81.2.69.160]/", "at 64:ff9b::5102:45a0, an address of this machine"],
        ["http://1359103392/", "at 81.2.69.160, an address of this machine"],
        ["http://[2a02:1205:5000::77]/api", "at 2a02:1205:5000::77, on a network of this machine"],
        ["http://own-machine.example/sitemap.xml", "at 81.2.69.160, an address of this machine"],
        ["http://own-machine6.example/", "at 2a02:1205:5000::1, an address of this machine"],
        // A name that also answers on the public internet is named so, in
        // the words of the address given.
        ["http://own-lan6.example/", "on a host whose name answers with an address on the public internet, 93.184.215.14, and with one on a network of this machine, 2a02:1205:5000::77"],
        // Other people's servers in the public IPv4 range of the interface,
        // and another IPv6 network.
        ["http://81.2.69.161/", ""],
        ["http://[2a02:1205:5001::1]/", ""],
        ["https://own-site.example/pricing", ""],
      ]) {
        assert.equal(await guard.refuses(url), why, url);
      }
      // A connection of the kit's or the proxy's to a name that answers with
      // one is refused before it is made.
      const answer = await new Promise((resolve) => guard.lookupFor("http://own-machine.example/")("own-machine.example", { all: true }, (err, list) => resolve(err || list)));
      assert.deepEqual({ code: answer.code, refused: answer.refused }, { code: "ENOTPUBLIC", refused: "it is at 81.2.69.160, an address of this machine" });
      // Read as the run goes: once a second has passed, an address the
      // machine no longer holds is any other.
      interfaces = loopback;
      t.mock.timers.tick(1_000);
      assert.equal(await guard.refuses("http://81.2.69.160/"), "");
      assert.equal(await guard.refuses("http://[2a02:1205:5000::77]/"), "");
      interfaces = server;
      t.mock.timers.tick(1_000);
      // Given as the address, it is the user's own choice, as localhost is:
      // that host and port are opened, and no other address of the machine;
      // given by http on port 80, its https on 443 too, where the browser
      // tries it first.
      const given = await guardFor("http://81.2.69.160:8080/");
      assert.equal(given.local, true);
      assert.equal(await given.refuses("http://81.2.69.160:8080/app.js"), "");
      assert.equal(await given.refuses("http://[2a02:1205:5000::1]/"), "at 2a02:1205:5000::1, an address of this machine, and not on the host and port given");
      assert.equal(await given.refuses("https://81.2.69.160/"), "at 81.2.69.160, an address of this machine, and not on the host and port given");
      const web = await guardFor("http://own-machine.acme.com/");
      assert.equal(await web.refuses("https://own-machine.acme.com/"), "");
      // Its address is another host, on any port: many sites can be served
      // there, each picked by its name.
      assert.equal(await web.refuses("https://81.2.69.160/"), "at 81.2.69.160, an address of this machine, and not on the host and port given");
      assert.equal(await web.refuses("https://81.2.69.160:8443/"), "at 81.2.69.160, an address of this machine, and not on the host and port given");
      assert.equal(await (await guardFor("http://81.2.69.160/")).refuses("https://81.2.69.160/"), "");
      // Not for a name under a domain of a network's own, nor an IPv6
      // address, which the browser opens by http alone.
      assert.equal(await (await guardFor("http://own-machine.example/")).refuses("https://own-machine.example/"), "at 81.2.69.160, an address of this machine, and not on the host and port given");
      assert.equal(await (await guardFor("http://[2a02:1205:5000::1]/")).refuses("https://[2a02:1205:5000::1]/"), "at 2a02:1205:5000::1, an address of this machine, and not on the host and port given");
      // A run that could not reach it adds no word about a proxy setting.
      const proxySaved = process.env.HTTPS_PROXY;
      process.env.HTTPS_PROXY = "http://127.0.0.1:9";
      try {
        assert.equal(throughNoProxy("Could not open http://81.2.69.160:8080/: net::ERR_CONNECTION_REFUSED."), "Could not open http://81.2.69.160:8080/: net::ERR_CONNECTION_REFUSED.");
      } finally {
        if (proxySaved === undefined) delete process.env.HTTPS_PROXY;
        else process.env.HTTPS_PROXY = proxySaved;
      }
    });
  } finally {
    os.networkInterfaces = saved;
    kernel.read = savedRead;
  }
});

// An IPv6 address that holds an IPv4 one is judged by that IPv4 address and
// by itself, as any other IPv6 address. A network that gives this machine a
// 6to4 address (2002::/16) builds it from the IPv4 address of its 6to4
// router, which another box holds: judged by that IPv4 address alone, the
// machine's own 6to4 address and every device of its 6to4 network, the
// router at the prefix's ::1 among them, were taken for the public
// internet, so a page's frames, pictures and fetch() reached them.
test("an address of this machine's that holds an IPv4 address, as a 6to4 one, and its IPv6 network are this machine's, though another box holds that IPv4 address", async () => {
  const os = require("node:os");
  const { ownIp, kernel } = require("../skills/easyscreenshotkit/scripts/lib/address");
  const saved = os.networkInterfaces;
  const savedRead = kernel.read;
  os.networkInterfaces = () => ({
    lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true, cidr: "127.0.0.1/8" }],
    dm0: [
      { address: "93.184.215.14", netmask: "255.255.255.255", family: "IPv4", internal: false, cidr: "93.184.215.14/32" },
      { address: "2002:5db8:d822:1::5", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: false, cidr: "2002:5db8:d822:1::5/64", scopeid: 0 },
    ],
  });
  // The kernel's lists, none here.
  kernel.read = () => "";
  try {
    assert.equal(ownIp("2002:5db8:d822:1::5"), "machine");
    assert.equal(ownIp("2002:5db8:d822:1::1"), "network");
    assert.equal(ownIp("[2002:5db8:d822:1::50]"), "network");
    // The IPv4 address it holds is another box's, and another 6to4 network
    // of that address is another network.
    assert.equal(ownIp("93.184.216.34"), "");
    assert.equal(ownIp("2002:5db8:d822:2::1"), "");
    // An IPv6 form of this machine's own IPv4 address is this machine's.
    assert.equal(ownIp("2002:5db8:d70e::1"), "machine");
    assert.equal(ownIp("::ffff:93.184.215.14"), "machine");
    await withNames({ "sixtofour-site.example": "93.184.216.34", "sixtofour-router.example": "2002:5db8:d822:1::1" }, async () => {
      // Each name of its own, as the run keeps each name's answer for the
      // process.
      const site = await guardFor("https://sixtofour-site.example/");
      for (const [url, why] of [
        ["http://[2002:5db8:d822:1::5]/pixel.png", "at 2002:5db8:d822:1::5, an address of this machine"],
        ["http://[2002:5db8:d822:1::1]/admin", "at 2002:5db8:d822:1::1, on a network of this machine"],
        ["http://sixtofour-router.example/api", "at 2002:5db8:d822:1::1, on a network of this machine"],
        ["http://[2002:5db8:d70e::1]/", "at 2002:5db8:d70e::1, an address of this machine"],
        ["http://93.184.216.34/", ""],
        ["http://[2002:5db8:d822:2::1]/", ""],
      ]) {
        assert.equal(await site.refuses(url), why, url);
      }
    });
  } finally {
    os.networkInterfaces = saved;
    kernel.read = savedRead;
  }
});

// The IPv6 network of a global address of this machine's is the prefix its
// interface gives it, held to /48 at the widest and /64 at the narrowest.
// A DHCPv6 client holds the address it gets at /128, and the network's /64
// comes from the router's advertisement as a route alone, which the run
// does not take for a network: with no network for such an address, the
// router at the prefix's ::1 and every other device of the user's own
// network counted as the public internet, so a page's picture, frame and
// fetch() reached them, and a device of that network given by its name,
// which answers with its private IPv4 address and its global IPv6 one, was
// refused as a name whose answers mix, where on a network that gives
// addresses by SLAAC, at /64, it was taken. ::1, which every machine holds
// at /128, is no global address and gives no network.
test("the IPv6 network of an address of this machine's is the prefix its interface gives it, /48 at the widest and /64 at the narrowest, so the /64 around one held at /128, as DHCPv6 gives one", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 3_000_000 });
  const os = require("node:os");
  const { kernel } = require("../skills/easyscreenshotkit/scripts/lib/address");
  const saved = os.networkInterfaces;
  const savedRead = kernel.read;
  const v6 = (address, bits) => ({ address, netmask: "", family: "IPv6", internal: false, cidr: `${address}/${bits}`, scopeid: 0 });
  const lo = { lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true, cidr: "127.0.0.1/8" }, { address: "::1", netmask: "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", family: "IPv6", internal: true, cidr: "::1/128", scopeid: 0 }] };
  // An address whose prefix Node.js could not tell, with cidr null, as for
  // a netmask that is not one, is held alone, at /128.
  let interfaces = { ...lo, eth0: [{ address: "192.168.1.20", netmask: "255.255.255.0", family: "IPv4", internal: false, cidr: "192.168.1.20/24" }, v6("2001:470:1:2::5", 128), v6("fe80::5", 64)], tun0: [{ ...v6("2001:470:9:9::5", 0), cidr: null }] };
  os.networkInterfaces = () => interfaces;
  // The kernel's lists, none here.
  kernel.read = () => "";
  const network = (address) => `at ${address}, on a network of this machine`;
  try {
    await withNames({ "dhcp-site.example": "93.184.216.34", "dhcp-router.example": "2001:470:1:2::1", "dhcp-nas.example": ["192.168.1.50", "2001:470:1:2::50"] }, async () => {
      const site = await guardFor("https://dhcp-site.example/");
      for (const [url, why] of [
        ["http://[2001:470:1:2::1]/pixel.png", network("2001:470:1:2::1")],
        ["http://dhcp-router.example/api", network("2001:470:1:2::1")],
        ["https://[2001:470:1:2:ffff:ffff:ffff:fffe]/", network("2001:470:1:2:ffff:ffff:ffff:fffe")],
        ["http://[2001:470:1:2::5]/", "at 2001:470:1:2::5, an address of this machine"],
        ["http://[2001:470:9:9::7]/", network("2001:470:9:9::7")],
        // Held at /128, its network is the /64 around it, not the /48.
        ["http://[2001:470:9:a::1]/", ""],
        // Another /64 is another network.
        ["http://[2001:470:1:3::1]/", ""],
        ["http://[2001:470:1:1:ffff:ffff:ffff:ffff]/", ""],
        // ::/64, around ::1, holds no network of this machine's.
        ["http://[::1:0:0:1]/", ""],
      ]) {
        assert.equal(await site.refuses(url), why, url);
      }
      // A device of that network given by its name is the user's own, every
      // address of it, as on a network that gives addresses by SLAAC; away
      // from the address given it is refused by its first address that is
      // not on the public internet.
      const nas = await guardFor("http://dhcp-nas.example:5000/");
      assert.deepEqual([nas.local, nas.refused], [true, ""]);
      assert.equal(await nas.refuses("http://dhcp-nas.example:5000/files"), "");
      assert.equal(await site.refuses("http://dhcp-nas.example/"), NOT_PUBLIC);
      // A prefix from /48 to /64 is the network: from a /56, another address
      // of it outside any /64 of the machine's is refused, and one past the
      // /56 is not.
      interfaces = { ...lo, eth0: [v6("2a02:1205:5000:ab00::5", 56)] };
      t.mock.timers.tick(1_000);
      assert.equal(await site.refuses("http://[2a02:1205:5000:abff::9]/"), network("2a02:1205:5000:abff::9"));
      assert.equal(await site.refuses("http://[2a02:1205:5000:ac00::1]/"), "");
      // A shorter prefix gives the /48 around the address, and no more of it.
      interfaces = { ...lo, eth0: [v6("2a02:1205:5000::5", 40)] };
      t.mock.timers.tick(1_000);
      assert.equal(await site.refuses("http://[2a02:1205:5000:ffff::1]/"), network("2a02:1205:5000:ffff::1"));
      assert.equal(await site.refuses("http://[2a02:1205:5001::1]/"), "");
      // At /64, as SLAAC gives one, the /64 alone.
      interfaces = { ...lo, eth0: [v6("2001:470:1:2::5", 64)] };
      t.mock.timers.tick(1_000);
      assert.equal(await site.refuses("http://[2001:470:1:2::1]/"), network("2001:470:1:2::1"));
      assert.equal(await site.refuses("http://[2001:470:1:3::1]/"), "");
    });
  } finally {
    os.networkInterfaces = saved;
    kernel.read = savedRead;
  }
  // The README names the rule, and the route a router gives as one the run
  // does not take for a network, as it reads the kernel's local routes
  // alone.
  const fs = require("node:fs");
  const path = require("node:path");
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  const limits = readme.slice(readme.indexOf("\n## Limits\n")).replace(/\s+/g, " ");
  assert.ok(limits.includes("The network of an IPv6 address is the prefix its interface gives it, held to /48 at the widest and /64 at the narrowest, so an address held at /128, as a DHCPv6 server gives one while the router gives its network as a route alone, which easyscreenshotkit does not take for a network of this machine, has the /64 around it."));
  assert.ok(readme.includes("and the IPv6 network of each address of an interface, the prefix its interface gives it held to /48 at the widest and /64 at the narrowest,"));
});

// The rest of the user's own network at public addresses outside the
// networks of this machine's interfaces, as another IPv6 network of the
// same site, such as a home router's guest network in the range its
// provider gives it, cannot be told from the public internet: the README's
// Limits and SKILL.md say so, and that MAKERSMCP_REFUSE_ADDRESSES can name
// its ranges, which it then refuses as the address given too. They said
// the rule refuses the IPv6 network of an interface, whoever's machines
// answer there, which read as the user's whole network.
test("the user's other networks at public addresses are taken for the public internet, as the texts say, and MAKERSMCP_REFUSE_ADDRESSES that names their ranges refuses them, the address given too", async () => {
  const os = require("node:os");
  const { kernel } = require("../skills/easyscreenshotkit/scripts/lib/address");
  const saved = os.networkInterfaces;
  const savedRead = kernel.read;
  os.networkInterfaces = () => ({
    lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true, cidr: "127.0.0.1/8" }],
    eth0: [{ address: "2001:470:1:2::5", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: false, cidr: "2001:470:1:2::5/64", scopeid: 0 }],
  });
  // The kernel's lists, none here.
  kernel.read = () => "";
  try {
    const site = await guardFor("https://93.184.216.34/");
    assert.equal(await site.refuses("http://[2001:470:1:2::1]/"), "at 2001:470:1:2::1, on a network of this machine");
    assert.equal(await site.refuses("http://[2001:470:1:3::1]/"), "");
    await withSetting("2001:470:1::/56", async () => {
      const guest = await guardFor("https://93.184.216.34/");
      assert.equal(await guest.refuses("http://[2001:470:1:3::1]/"), here("2001:470:1:3::1"));
      assert.equal((await guardFor("http://[2001:470:1:3::9]:3000/")).refused, here("2001:470:1:3::9"));
    });
  } finally {
    os.networkInterfaces = saved;
    kernel.read = savedRead;
  }
  const fs = require("node:fs");
  const path = require("node:path");
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8").replace(/\s+/g, " ");
  const limits = readme.slice(readme.indexOf(" ## Limits "));
  assert.match(limits, /Nor can the run tell the rest of your own network where it is at public addresses outside the networks of your machine's interfaces, [^.]*: a page can have the run reach a device there too\. On such a network, name its ranges in `MAKERSMCP_REFUSE_ADDRESSES`, which then refuses them as the address you give too\./);
  assert.ok(readme.includes("nor is the rest of your network at public addresses outside the networks of your machine's interfaces, as a home router's guest network, and the run cannot tell them from any other on the public internet (see [Limits](#limits))."));
  const skill = fs.readFileSync(path.join(__dirname, "..", "skills", "easyscreenshotkit", "SKILL.md"), "utf8").replace(/\s+/g, " ");
  assert.match(skill, /The kit takes the rest of the user's own network for the public internet where it is at public addresses outside the networks of the machine's interfaces, [^.]*\. When the user says their network is such, tell them that `MAKERSMCP_REFUSE_ADDRESSES` can name its ranges, which are then refused as the address given too\./);
  // So what they say a site of the user's network comes out without is
  // what comes from a host of that network at a private address, where
  // they said it of every other host of it, one taken at a public address
  // too.
  assert.ok(readme.includes("- A site on your network whose styles, scripts or pictures come from another host of that network at a private address, as an intranet's often do, or a company's own site where its DNS answers its names with internal addresses, is taken without them:"));
  assert.ok(skill.includes("Before a run of a site on the user's network whose styles, scripts or pictures come from another host of that network at a private address, as an intranet's often do, tell the user it comes out without them too: the run opens the host and port given and no other such address."));
});

// On the port given, the host given is its own name, wherever it is: a name
// every address of which is one of the host given's is another host, as a
// server's www name at its own address is, and so is that address itself.
// Many sites are served at one address and port, a program there picking
// each by its name, so such a name can be another site: taken for the host
// given, a page of http://app1.test/ had the run load a frame and a
// picture of http://app2.test/, another site at 127.0.0.1:80, and a
// fetch() read its data. A site that moves on to another of its names
// there stops the run at that move, which names where it leads, and that
// name given is taken, its other names there left out.
test("on the port given, a name every address of which is one of the host given's is another host, as a server's www name at its own address", async () => {
  const os = require("node:os");
  const saved = os.networkInterfaces;
  os.networkInterfaces = () => ({
    lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true, cidr: "127.0.0.1/8" }],
    eth0: [
      { address: "81.2.69.160", netmask: "255.255.255.0", family: "IPv4", internal: false, cidr: "81.2.69.160/24" },
      { address: "81.2.69.161", netmask: "255.255.255.0", family: "IPv4", internal: false, cidr: "81.2.69.161/24" },
    ],
  });
  const ask = (resolve, host) => new Promise((done) => resolve(host, { all: true }, (err, list) => done(err ? err.refused : list.map((one) => one.address))));
  const at = (address) => `at ${address}, an address of this machine, and not on the host and port given`;
  try {
    await withNames({ "own.example": "81.2.69.160", "www.own.example": "81.2.69.160", "static.own.example": "81.2.69.160", "two.own.example": ["81.2.69.160", "81.2.69.161"], "other.own.example": "81.2.69.161", "own.acme.com": "81.2.69.160", "www.own.acme.com": "81.2.69.160", "loop.example": "127.0.0.1" }, async () => {
      const guard = await guardFor("https://own.example/");
      assert.equal(guard.local, true);
      for (const [url, why] of [
        ["https://own.example/pricing", ""],
        ["https://own.example./pricing", ""],
        ["https://www.own.example/", at("81.2.69.160")],
        ["https://www.own.example/pricing", at("81.2.69.160")],
        ["https://static.own.example/site.css", at("81.2.69.160")],
        ["https://81.2.69.160/logo.png", at("81.2.69.160")],
        ["https://www.own.example:8443/", at("81.2.69.160")],
        ["http://www.own.example:443/", at("81.2.69.160")],
        ["https://other.own.example/", at("81.2.69.161")],
        ["https://two.own.example/", at("81.2.69.160")],
        ["https://81.2.69.161/", at("81.2.69.161")],
        ["https://loop.example/", NOT_GIVEN],
      ]) {
        assert.equal(await guard.refuses(url), why, url);
      }
      // No connection is made to them either.
      assert.equal(await ask(guard.lookupFor("https://www.own.example/pricing"), "www.own.example"), `it is ${at("81.2.69.160")}`);
      assert.equal(await ask(guard.lookupFor("https://static.own.example/site.css"), "static.own.example"), `it is ${at("81.2.69.160")}`);
      assert.deepEqual(await ask(guard.lookupFor("https://own.example/pricing"), "own.example"), ["81.2.69.160"]);
      // Given, its www name is the host given, and the bare name another.
      const www = await guardFor("https://www.own.example/");
      assert.equal(await www.refuses("https://www.own.example/pricing"), "");
      assert.equal(await www.refuses("https://own.example/"), at("81.2.69.160"));
      assert.equal(await www.refuses("https://static.own.example/site.css"), at("81.2.69.160"));
      // From http on port 80 of a name the browser tries over https first,
      // its own https on 443, and not its www name.
      const web = await guardFor("http://own.acme.com/");
      assert.equal(await web.refuses("https://own.acme.com/"), "");
      assert.equal(await web.refuses("https://www.own.acme.com/"), at("81.2.69.160"));
      assert.equal(await web.refuses("http://www.own.acme.com/"), at("81.2.69.160"));
      // A site given on this machine by 127.0.0.1: a name at that address
      // alone is another host on any port.
      const local = await guardFor("http://127.0.0.1:4000/");
      assert.equal(await local.refuses("http://loop.example:4000/app.js"), NOT_GIVEN);
      assert.equal(await local.refuses("http://loop.example:4001/"), NOT_GIVEN);
    });
  } finally {
    os.networkInterfaces = saved;
  }
});

// The machine's network interfaces are read once a second at most, however
// many addresses the run judges meanwhile: read at each judgement, twice for
// each address of each request the proxy judged, a page of many hosts loaded
// 3 to 5 times more slowly on a machine of 200 interfaces than with 0.1.3,
// the run's main thread busy reading them. A change in them is seen once the
// second has passed, and at once where the clock went back.
test("this machine's network interfaces are read once a second at most, whatever the run judges meanwhile", (t) =>
  withNames({ "four.example": ["93.184.216.1", "93.184.216.2", "93.184.216.3", "93.184.216.4"] }, async () => {
    const os = require("node:os");
    const saved = os.networkInterfaces;
    let reads = 0;
    let interfaces = { lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true, cidr: "127.0.0.1/8" }] };
    os.networkInterfaces = () => {
      reads++;
      return interfaces;
    };
    // The kernel's lists, none here, as above.
    const { kernel } = require("../skills/easyscreenshotkit/scripts/lib/address");
    const savedRead = kernel.read;
    kernel.read = () => "";
    t.mock.timers.enable({ apis: ["Date"], now: 5_000_000 });
    const lookup = (guard, raw) => new Promise((resolve) => guard.lookupFor(raw)(new URL(raw).hostname, { all: true }, (err, list) => resolve(err || list)));
    try {
      const guard = await guardFor("");
      for (let n = 0; n < 50; n++) {
        assert.equal(await guard.refuses(`https://four.example/${n}`), "");
        assert.equal((await lookup(guard, `https://four.example/${n}`)).length, 4);
      }
      assert.equal(reads, 1);
      t.mock.timers.tick(999);
      interfaces = { eth0: [{ address: "93.184.216.2", netmask: "255.255.255.0", family: "IPv4", internal: false, cidr: "93.184.216.2/24" }] };
      assert.equal(await guard.refuses("https://four.example/"), "");
      assert.equal(reads, 1);
      t.mock.timers.tick(1);
      assert.equal(await guard.refuses("https://four.example/"), "on a host whose name answers with an address on the public internet, 93.184.216.1, and with one of this machine's, 93.184.216.2");
      assert.equal(reads, 2);
      interfaces = {};
      t.mock.timers.setTime(4_000_000);
      assert.equal(await guard.refuses("https://four.example/"), "");
      assert.equal(reads, 3);
      // And at once where the function that reads them is another, as a
      // test puts one in its place.
      os.networkInterfaces = () => {
        reads++;
        return { eth1: [{ address: "93.184.216.3", netmask: "255.255.255.0", family: "IPv4", internal: false, cidr: "93.184.216.3/24" }] };
      };
      assert.equal(await guard.refuses("https://four.example/"), "on a host whose name answers with an address on the public internet, 93.184.216.1, and with one of this machine's, 93.184.216.3");
      assert.equal(reads, 4);
    } finally {
      os.networkInterfaces = saved;
      kernel.read = savedRead;
    }
  }));

// A reading of the interfaces that the system refuses, as where a Linux
// service's RestrictAddressFamilies leaves out AF_NETLINK, or where this
// process has as many files open as it may, throws, and Node.js names its
// error by its number alone. Let go, it left this machine with no address
// of its own but those the kernel's lists hold, so each of them was opened
// away from the address given. The last reading holds; with none, why not
// is told, and the run's rule is not made, so a run stops before any work.
test("a reading of this machine's network interfaces that the system refuses keeps the last one, and with none says why and makes no rule", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 7_000_000 });
  const os = require("node:os");
  const { kernel, interfacesUnread } = require("../skills/easyscreenshotkit/scripts/lib/address");
  const saved = os.networkInterfaces;
  const savedRead = kernel.read;
  // The kernel's lists, none here.
  kernel.read = () => "";
  // As Node.js throws it, the error's number given as it is, with no code.
  const refusal = (errno) => Object.assign(new Error(`A system error occurred: uv_interface_addresses returned Unknown system error ${errno} (Unknown system error ${errno})`), { code: "ERR_SYSTEM_ERROR", errno, syscall: "uv_interface_addresses" });
  const server = {
    lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true, cidr: "127.0.0.1/8" }],
    eth0: [
      { address: "81.2.69.160", netmask: "255.255.255.0", family: "IPv4", internal: false, cidr: "81.2.69.160/24" },
      { address: "2a02:1205:5000::1", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: false, cidr: "2a02:1205:5000::1/64", scopeid: 0 },
    ],
  };
  let errno = 0;
  let reads = 0;
  os.networkInterfaces = () => {
    reads++;
    if (errno) throw refusal(errno);
    return server;
  };
  try {
    const guard = await guardFor("https://93.184.216.34/");
    assert.equal(await guard.refuses("http://81.2.69.160/"), "at 81.2.69.160, an address of this machine");
    errno = 24;
    for (let n = 1; n <= 3; n++) {
      t.mock.timers.tick(1_000);
      assert.equal(await guard.refuses("http://81.2.69.160/"), "at 81.2.69.160, an address of this machine");
      assert.equal(await guard.refuses("http://[2a02:1205:5000::77]/"), "at 2a02:1205:5000::77, on a network of this machine");
      assert.equal(interfacesUnread(), null);
      // Tried again once a second at most.
      assert.equal(reads, 1 + n);
    }
    // A rule made meanwhile is made from the last reading.
    assert.equal(await (await guardFor("https://93.184.216.34/")).refuses("http://81.2.69.160/"), "at 81.2.69.160, an address of this machine");
    // Read again once the system lets it.
    errno = 0;
    t.mock.timers.tick(1_000);
    assert.equal(interfacesUnread(), null);
    assert.equal(reads, 5);
    // With no reading before it, why not, in the system's words for its
    // number, or its message where it has none; and the rule is not made,
    // for the address given or for a manifest file.
    const advice = "Run it where the system lets a program read them: on Linux, a service needs AF_NETLINK among its RestrictAddressFamilies.";
    for (const [error, why, then] of [
      [refusal(24), { code: "EMFILE", words: "too many open files (EMFILE)" }, "This process has as many files open as it may: raise that limit, as ulimit -n does, and run again."],
      [refusal(23), { code: "ENFILE", words: "file table overflow (ENFILE)" }, "The system has as many files open as it may: run fewer jobs at once."],
      [refusal(97), { code: "EAFNOSUPPORT", words: "address family not supported (EAFNOSUPPORT)" }, advice],
      [Object.assign(new Error("A system error occurred:\nuv_interface_addresses returned nothing"), { code: "ERR_SYSTEM_ERROR" }), { code: "", words: "A system error occurred: uv_interface_addresses returned nothing" }, advice],
      [new Error("x".repeat(300)), { code: "", words: "x".repeat(200) }, advice],
    ]) {
      let tries = 0;
      os.networkInterfaces = () => {
        tries++;
        throw error;
      };
      assert.deepEqual(interfacesUnread(), why);
      // Within the second, from the same reading.
      assert.deepEqual(interfacesUnread(), why);
      assert.equal(tries, 1);
      const words = `This machine's network interfaces could not be read: ${why.words}. Without them easyscreenshotkit cannot tell this machine's own addresses from those on the public internet, so it opened nothing. ${then}`;
      for (const start of ["https://93.184.216.34/", "http://localhost:3000/", ""]) await assert.rejects(guardFor(start), (err) => err.message === words, start);
    }
  } finally {
    os.networkInterfaces = saved;
    kernel.read = savedRead;
  }
});

// The kernel's lists of a machine with an interface up with no link (eth9,
// a veth whose other end is down), one that is down (kd0, as kube-proxy
// leaves kube-ipvs0), an address held with a prefix shorter than /48 (w0),
// ranges routed to the machine itself, in IPv4 a /24 in the local table,
// one in the main table, which the kernel lists under "Main:" apart from
// "Local:" where the machine has a rule of its own, and one in the default
// table, under "Id 253:", and in IPv6 a /64, a /56, a /48, a /47, a /40 and
// a /128 of an address no interface holds, as an AnyIP or virtual IP setup
// routes one, and a transparent proxy's table 100, which routes every
// address to the machine itself for the packets it marks alone, as a
// network namespace of such a machine lists them (see the test in
// proxy.test.js that sets one up); prefixes and routes6 stand for the
// counts of routes the kernel gives. They are easybrandkit's, which reads
// the kernel's lists with the same code, and its tests of that reading are
// this kit's too.
const KERNEL = {
  trieStats: (prefixes = [1, 4, 9, 1]) => `Basic info: size of leaf: 48 bytes, size of tnode: 40 bytes.\n${["Id 100", "Main", "Local", "Id 253"].map((name, i) => `${name}:\n\tAver depth:     1.00\n\tMax depth:      1\n\tLeaves:         ${prefixes[i]}\n\tPrefixes:       ${prefixes[i]}\n\tInternal nodes: 1\n\tPointers: 8\nNull ptrs: 5\nTotal size: 1  kB\n\nCounters:\n---------\ngets = 0\n`).join("\n")}`,
  trie: `Id 100:
  |-- 0.0.0.0
     /0 host LOCAL
Main:
  +-- 0.0.0.0/0 3 0 5
     |-- 0.0.0.0
        /0 link UNICAST
     +-- 93.184.216.0/22 2 0 2
        |-- 93.184.216.0
           /24 link UNICAST
        |-- 93.184.218.0
           /24 host LOCAL
     |-- 198.51.100.0
        /24 link UNICAST
Local:
  +-- 0.0.0.0/0 3 0 5
     +-- 93.184.216.0/23 3 0 5
        +-- 93.184.216.64/27 2 0 2
           |-- 93.184.216.77
              /32 host LOCAL
           |-- 93.184.216.88
              /32 host LOCAL
        |-- 93.184.216.255
           /32 link BROADCAST
        |-- 93.184.217.0
           /24 host LOCAL
     +-- 127.0.0.0/8 2 0 2
        +-- 127.0.0.0/31 1 0 0
           |-- 127.0.0.0
              /8 host LOCAL
           |-- 127.0.0.1
              /32 host LOCAL
        |-- 127.255.255.255
           /32 link BROADCAST
     +-- 198.51.100.0/24 2 0 2
        |-- 198.51.100.9
           /32 host LOCAL
        |-- 198.51.100.255
           /32 link BROADCAST
Id 253:
  |-- 93.184.219.0
     /24 host LOCAL
`,
  inet6: `2a022f0c800000880000000000000008 05 80 00 82      kd0
2a022f0c800000770000000000000005 04 40 00 82     eth9
00000000000000000000000000000001 01 80 10 80       lo
2a022f0c800000010000000000000009 02 40 00 82       d0
fe80000000000000acdbd3fffef59979 02 40 20 80       d0
2a022f0c900000000000000000000005 06 28 00 80       w0
`,
  routeStats6: (routes6 = 18) => `0012 000b 0002 ${routes6.toString(16).padStart(4, "0")} 0000 0000 0000\n`,
  route6: `00000000000000000000000000000000 00 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000001 00000000 80000001       lo
2a022f0c800000010000000000000000 40 00000000000000000000000000000000 00 00000000000000000000000000000000 00000100 00000002 00000000 00000001       d0
2a022f0c800000770000000000000000 40 00000000000000000000000000000000 00 00000000000000000000000000000000 00000100 00000001 00000000 00000001     eth9
00000000000000000000000000000000 00 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000001 00000000 00000001       d0
00000000000000000000000000000001 80 00000000000000000000000000000000 00 00000000000000000000000000000000 00000000 00000003 00000000 80200001       lo
2a022f0c800000010000000000000009 80 00000000000000000000000000000000 00 00000000000000000000000000000000 00000000 00000005 00000000 80200001       d0
2a022f0c800000770000000000000005 80 00000000000000000000000000000000 00 00000000000000000000000000000000 00000000 00000002 00000000 80200001     eth9
2a022f0c800000880000000000000008 80 00000000000000000000000000000000 00 00000000000000000000000000000000 00000000 00000003 00000000 80200001      kd0
2a022f0c800000990000000000000000 40 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000001 00000000 80000001       lo
2a022f0c800000b00000000000000005 80 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000001 00000000 80000001       lo
2a022f0c8000a0000000000000000000 38 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000001 00000000 80000001       lo
2a022f0c810000000000000000000000 28 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000001 00000000 80000001       lo
2a022f0c820000000000000000000000 30 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000002 00000000 80000001       lo
2a022f0c830000000000000000000000 2f 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000001 00000000 80000001       lo
ff000000000000000000000000000000 08 00000000000000000000000000000000 00 00000000000000000000000000000000 00000100 00000002 00000000 00000001       d0
00000000000000000000000000000000 00 00000000000000000000000000000000 00 00000000000000000000000000000000 ffffffff 00000001 00000000 00200200       lo
`,
};

// On Linux the kernel takes a connection to more of this machine's
// addresses for one to itself than os.networkInterfaces() lists, which
// leaves out each interface that is not up with a link: an address of an
// interface up with no link, as a veth whose other end is down, of one
// that is down, as kube-proxy's kube-ipvs0, and every address of a range
// routed to the machine itself (ip route add local ... dev lo), in the
// kernel's local, main and default tables, and in IPv6 one of /48 or
// longer. Read from the interfaces alone, each was taken for an address on
// the public internet, and through the run's proxy a page reached this
// machine's service there. A transparent proxy's table of its own is not
// this machine's; nor, as the kernel names no table for an IPv6 route, is
// an IPv6 range routed to the machine shorter than /48. A machine of more
// routes than the kernel lists in a few milliseconds is not read by them,
// and read again only once a second has passed for each 20,000 of them,
// both kinds counted, and a list whose count of routes cannot be read is
// not read either. A file that cannot be read a moment later is taken as it
// was last read, and where the files cannot be read at all, the interfaces
// stand alone. With the local IPv6 routes taken from /64, /49 or /47 on, or
// from /48 to /127 alone, a list read with no count, or the IPv6 routes
// left out of the count, every test still passed.
test("on Linux an address the kernel holds for this machine on an interface that is down or has no link, or in a range routed to it, is this machine's", { skip: process.platform !== "linux" && "the kernel's lists are read on Linux only" }, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 7_000_000 });
  const os = require("node:os");
  const { kernel } = require("../skills/easyscreenshotkit/scripts/lib/address");
  const savedInterfaces = os.networkInterfaces;
  const savedRead = kernel.read;
  // What libuv lists of such a machine: lo and the running dummy d0.
  os.networkInterfaces = () => ({
    lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true, cidr: "127.0.0.1/8" }, { address: "::1", netmask: "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", family: "IPv6", internal: true, cidr: "::1/128", scopeid: 0 }],
    d0: [{ address: "198.51.100.9", netmask: "255.255.255.0", family: "IPv4", internal: false, cidr: "198.51.100.9/24" }, { address: "2a02:2f0c:8000:1::9", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: false, cidr: "2a02:2f0c:8000:1::9/64", scopeid: 0 }],
  });
  let prefixes = [1, 4, 9, 1];
  let routes6 = 18;
  // The files that cannot be read for a while, as where this process has as
  // many files open as it may.
  let refusing = [];
  const reads = [];
  const files = { "/proc/net/fib_triestat": () => KERNEL.trieStats(prefixes), "/proc/net/fib_trie": () => KERNEL.trie, "/proc/net/if_inet6": () => KERNEL.inet6, "/proc/net/rt6_stats": () => KERNEL.routeStats6(routes6), "/proc/net/ipv6_route": () => KERNEL.route6 };
  const reader = (file) => {
    reads.push(file.replace("/proc/net/", ""));
    if (refusing.includes(file)) throw Object.assign(new Error(`EMFILE: too many open files, open '${file}'`), { code: "EMFILE" });
    if (!files[file]) throw Object.assign(new Error(`ENOENT: ${file}`), { code: "ENOENT" });
    return files[file]();
  };
  kernel.read = reader;
  const at = (address) => `at ${address}, an address of this machine`;
  const url = (address) => (address.includes(":") ? `http://[${address}]/secret` : `http://${address}/secret`);
  try {
    const guard = await guardFor("https://93.184.215.14/");
    const kept = [
      // An interface up with no link, its IPv6 network too.
      ["93.184.216.77", at("93.184.216.77")],
      ["2a02:2f0c:8000:77::5", at("2a02:2f0c:8000:77::5")],
      ["2a02:2f0c:8000:77::99", "at 2a02:2f0c:8000:77::99, on a network of this machine"],
      // An interface that is down; its IPv6 address, held at /128, has the
      // /64 around it as its network.
      ["93.184.216.88", at("93.184.216.88")],
      ["2a02:2f0c:8000:88::8", at("2a02:2f0c:8000:88::8")],
      ["2a02:2f0c:8000:88::99", "at 2a02:2f0c:8000:88::99, on a network of this machine"],
      // An address held at /40 has the /48 around it, and no more of it.
      ["2a02:2f0c:9000::5", at("2a02:2f0c:9000::5")],
      ["2a02:2f0c:9000:ffff::1", "at 2a02:2f0c:9000:ffff::1, on a network of this machine"],
      ["2a02:2f0c:9001::1", ""],
      // Ranges routed to the machine itself: in IPv4 in the local table,
      // in the main table, which the kernel lists apart under "Main:"
      // where the machine has a rule of its own, and in the default table,
      // each of which every connection is looked up in; in IPv6 a /64, a
      // /56 and a /48, and a /128 of an address no interface holds, which
      // ipv6_route lists alone, as /proc/net/if_inet6 does not.
      ["93.184.217.50", at("93.184.217.50")],
      ["93.184.218.7", at("93.184.218.7")],
      ["93.184.219.7", at("93.184.219.7")],
      ["::ffff:93.184.217.50", "at ::ffff:5db8:d932, an address of this machine"],
      ["2a02:2f0c:8000:99::7", at("2a02:2f0c:8000:99::7")],
      ["2a02:2f0c:8000:a0ab::7", at("2a02:2f0c:8000:a0ab::7")],
      ["2a02:2f0c:8200:ab::1", at("2a02:2f0c:8200:ab::1")],
      ["2a02:2f0c:8000:b0::5", at("2a02:2f0c:8000:b0::5")],
    ];
    for (const [address, why] of [
      ...kept,
      // The running interface, as before.
      ["198.51.100.9", NOT_PUBLIC],
      ["2a02:2f0c:8000:1::9", at("2a02:2f0c:8000:1::9")],
      // Not this machine's: the rest of eth9's IPv4 range, the transparent
      // proxy's table, an address past the /56, IPv6 ranges routed to the
      // machine shorter than /48, a /47 and a /40, beyond eth9's and kd0's
      // /64, and the address next to the /128, which gives no network.
      ["93.184.216.99", ""],
      ["93.184.215.14", ""],
      ["2606:4700::1", ""],
      ["2a02:2f0c:8000:a100::7", ""],
      ["2a02:2f0c:8301:5::1", ""],
      ["2a02:2f0c:8100::7", ""],
      ["2a02:2f0c:8000:89::1", ""],
      ["2a02:2f0c:8000:b0::6", ""],
    ]) {
      assert.equal(await guard.refuses(url(address)), why, address);
    }
    assert.deepEqual(reads.sort(), ["fib_trie", "fib_triestat", "if_inet6", "ipv6_route", "rt6_stats"]);
    // A connection of the kit's or the proxy's is refused before it is made.
    const answer = await new Promise((resolve) => guard.lookupFor(url("93.184.217.50"))("93.184.217.50", { all: true }, (err, list) => resolve(err || list)));
    assert.deepEqual({ code: answer.code, refused: answer.refused }, { code: "ENOTPUBLIC", refused: `it is ${at("93.184.217.50")}` });
    // Files that cannot be read a moment later are taken as they were last
    // read.
    refusing = ["/proc/net/fib_trie", "/proc/net/if_inet6", "/proc/net/ipv6_route"];
    reads.length = 0;
    t.mock.timers.tick(1_000);
    for (const [address, why] of kept) assert.equal(await guard.refuses(url(address)), why, address);
    assert.deepEqual(reads.sort(), ["fib_trie", "fib_triestat", "if_inet6", "ipv6_route", "rt6_stats"]);
    refusing = [];
    // Where the interfaces list none, as on a machine whose interfaces are
    // all down or have no link, the kernel's addresses are this machine's
    // all the same.
    const listed = os.networkInterfaces;
    os.networkInterfaces = () => ({});
    t.mock.timers.tick(1_000);
    for (const [address, why] of kept) assert.equal(await guard.refuses(url(address)), why, address);
    os.networkInterfaces = listed;
    // More routes than the kernel lists in a few milliseconds: the lists of
    // routes are not read, the addresses of the interfaces are.
    prefixes = [1, 2_000, 2_000, 0];
    routes6 = 4_001;
    reads.length = 0;
    t.mock.timers.tick(1_000);
    assert.equal(await guard.refuses(url("93.184.216.77")), "");
    assert.equal(await guard.refuses(url("2a02:2f0c:8000:99::7")), "");
    assert.equal(await guard.refuses(url("2a02:2f0c:8000:77::5")), at("2a02:2f0c:8000:77::5"));
    assert.deepEqual(reads.sort(), ["fib_triestat", "if_inet6", "rt6_stats"]);
    // At most as many as it may: read.
    prefixes = [1, 1_000, 2_998, 1];
    routes6 = 4_000;
    reads.length = 0;
    t.mock.timers.tick(1_000);
    assert.equal(await guard.refuses(url("93.184.216.77")), at("93.184.216.77"));
    assert.equal(await guard.refuses(url("2a02:2f0c:8000:99::7")), at("2a02:2f0c:8000:99::7"));
    assert.deepEqual(reads.sort(), ["fib_trie", "fib_triestat", "if_inet6", "ipv6_route", "rt6_stats"]);
    // A machine of 100,000 routes is read again once 5 s have passed, where
    // one of a few is read again each second.
    prefixes = [0, 50_000, 50_000, 0];
    routes6 = 0;
    t.mock.timers.tick(1_000);
    await guard.refuses(url("93.184.216.77"));
    reads.length = 0;
    t.mock.timers.tick(4_999);
    await guard.refuses(url("93.184.216.77"));
    assert.deepEqual(reads, []);
    t.mock.timers.tick(1);
    await guard.refuses(url("93.184.216.77"));
    assert.deepEqual(reads.sort(), ["fib_triestat", "if_inet6", "ipv6_route", "rt6_stats"]);
    // So is one whose routes are nearly all IPv6 ones, as the routes of
    // both kinds are counted: 100,000 in all.
    prefixes = [1, 4, 9, 1];
    routes6 = 100_000 - 15;
    t.mock.timers.tick(5_000);
    await guard.refuses(url("93.184.216.77"));
    reads.length = 0;
    t.mock.timers.tick(4_999);
    await guard.refuses(url("93.184.216.77"));
    assert.deepEqual(reads, []);
    t.mock.timers.tick(1);
    await guard.refuses(url("93.184.216.77"));
    assert.deepEqual(reads.sort(), ["fib_trie", "fib_triestat", "if_inet6", "rt6_stats"]);
    // A line the kit cannot read is passed over, and the rest is read: no
    // address that is not one, as 999.1.1.1 or 32 characters that are not
    // hex digits, and no prefix past an address's bits, which a list of
    // addresses would not take, nor a route whose kind is not written as
    // one.
    kernel.read = (file) => ({
      "/proc/net/fib_triestat": "Local:\n\tPrefixes:       3\nId 253:\n\tPrefixes:       1\n",
      "/proc/net/fib_trie": "Local:\n  +-- 93.184.219.0/24 2 0 2\n     |-- 999.1.1.1\n        /32 host LOCAL\n     |-- 93.184.219.1\n        /40 host LOCAL\n     |-- 93.184.219.2\n        /32 host LOCAL\nId 253:\n  |-- 93.184.220.0\n     /24 host LOCAL\n",
      "/proc/net/if_inet6": "zz022f0c800000aa0000000000000001 04 40 00 82     eth8\n2a022f0c800000aa0000000000000001 04 40 00 82     eth8\n",
      "/proc/net/rt6_stats": "0012 000b 0002 0003 0000 0000 0000\n",
      "/proc/net/ipv6_route": "2a022f0c800000bb0000000000000000 ff 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000001 00000000 80000001       lo\n2a022f0c800000cc0000000000000000 40 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000001 00000000 80000001zz       lo\n2a022f0c800000dd0000000000000000 40 00000000000000000000000000000000 00 00000000000000000000000000000000 00000400 00000001 00000000 80000001       lo\n",
    })[file];
    for (const [address, why] of [
      ["93.184.219.2", at("93.184.219.2")],
      // The default table is one every connection is looked up in too.
      ["93.184.220.9", at("93.184.220.9")],
      ["93.184.219.1", ""],
      ["2a02:2f0c:8000:aa::1", at("2a02:2f0c:8000:aa::1")],
      ["2a02:2f0c:8000:bb::7", ""],
      ["2a02:2f0c:8000:cc::7", ""],
      ["2a02:2f0c:8000:dd::7", at("2a02:2f0c:8000:dd::7")],
    ]) {
      assert.equal(await guard.refuses(url(address)), why, address);
    }
    // A count of the kernel's that cannot be read, as where its file is not
    // there, keeps the list it counts unread, as that list could be a
    // router's, which takes the kernel a minute to give: fib_triestat for
    // fib_trie, the IPv4 one, and rt6_stats for ipv6_route, the IPv6 one.
    // The other lists are read.
    prefixes = [1, 4, 9, 1];
    routes6 = 18;
    for (const [count, list, unread, others] of [
      ["fib_triestat", "fib_trie", ["93.184.216.77", "93.184.217.50", "93.184.218.7", "93.184.219.7"], ["2a02:2f0c:8000:77::5", "2a02:2f0c:8000:99::7"]],
      ["rt6_stats", "ipv6_route", ["2a02:2f0c:8000:99::7", "2a02:2f0c:8000:a0ab::7", "2a02:2f0c:8200:ab::1", "2a02:2f0c:8000:b0::5"], ["2a02:2f0c:8000:77::5", "93.184.217.50", "93.184.218.7", "93.184.219.7"]],
    ]) {
      const seen = [];
      kernel.read = (file) => {
        seen.push(file.replace("/proc/net/", ""));
        if (file === `/proc/net/${count}`) throw Object.assign(new Error(`ENOENT: ${file}`), { code: "ENOENT" });
        return files[file]();
      };
      for (const address of unread) assert.equal(await guard.refuses(url(address)), "", `${address} with no ${count}`);
      for (const address of others) assert.equal(await guard.refuses(url(address)), at(address), `${address} with no ${count}`);
      assert.deepEqual(seen.sort(), ["fib_trie", "fib_triestat", "if_inet6", "ipv6_route", "rt6_stats"].filter((one) => one !== list));
    }
    // Where the kernel's files cannot be read, the interfaces alone, read
    // at once where the function that reads the files is another, as a
    // test puts one in its place.
    kernel.read = () => {
      throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    };
    assert.equal(await guard.refuses(url("2a02:2f0c:8000:77::5")), "");
    assert.equal(await guard.refuses(url("93.184.216.77")), "");
    assert.equal(await guard.refuses(url("2a02:2f0c:8000:1::9")), at("2a02:2f0c:8000:1::9"));
    // What another function read last is not this one's.
    assert.equal(await guard.refuses(url("93.184.219.2")), "");
  } finally {
    os.networkInterfaces = savedInterfaces;
    kernel.read = savedRead;
  }
  // The texts say whose addresses the run knows, where they said every
  // address the network interfaces hold, which macOS and Windows list for
  // the interfaces that are up and have a link alone.
  const fs = require("node:fs");
  const path = require("node:path");
  const cli = path.join(__dirname, "..", "skills", "easyscreenshotkit", "scripts", "easyscreenshotkit.js");
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  assert.ok(readme.includes("every address your machine holds that its system lists (see [Limits](#limits)), on Linux those of an interface that is down or has no link and every address of a range routed to the machine itself too"));
  assert.ok(readme.includes("- The run knows your machine's own addresses as its system lists them. On macOS and Windows that is the addresses of the network interfaces that are up and have a link"));
  assert.ok(readme.includes("an IPv4 one in the kernel's local, main and default tables, which its own rules look every connection up in, and an IPv6 one when it is /48 or longer"));
  assert.ok(fs.readFileSync(path.join(__dirname, "..", "skills", "easyscreenshotkit", "SKILL.md"), "utf8").includes("an address of the user's machine on the public internet that its system lists (the README's Limits say which)"));
  for (const args of [[], ["demo"]]) {
    const help = spawnSync(process.execPath, [cli, ...args, "--help"], { encoding: "utf8" }).stdout.replace(/\s+/g, " ");
    assert.ok(help.includes("address of this machine's own on the public internet, as its system lists them,"), `${args.join(" ")} --help`);
  }
});

test("from a public address a run opens web addresses on the public internet only, and from one on this machine that host and port too", async () => {
  const lookup = dns.lookup;
  // Names as a DNS server of the site's own would answer them.
  const names = { "public.example": "93.184.215.14", "inside.example": "10.0.0.7", "both.example": ["93.184.215.14", "127.0.0.1"] };
  dns.lookup = (host, options, callback) => {
    const known = names[host];
    if (!known) return process.nextTick(callback, Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND", hostname: host }));
    process.nextTick(callback, null, [known].flat().map((address) => ({ address, family: 4 })));
  };
  try {
    const fromPublic = await guardFor("https://public.example/app/#/plants");
    assert.equal(fromPublic.local, false);
    for (const [url, why] of [
      ["https://public.example/pricing", ""],
      ["http://93.184.215.14/", ""],
      ["http://127.0.0.1:9222/json/list", NOT_PUBLIC],
      ["http://0x7f000001/", NOT_PUBLIC],
      ["http://127.1:40000/", NOT_PUBLIC],
      ["http://[::ffff:127.0.0.1]/", NOT_PUBLIC],
      ["http://localhost:3000/", NOT_PUBLIC],
      ["http://app.localhost/", NOT_PUBLIC],
      ["http://169.254.169.254/latest/meta-data/", NOT_PUBLIC],
      ["http://inside.example/", NOT_PUBLIC],
      ["http://both.example/", "on a host whose name answers with an address on the public internet, 93.184.215.14, and with one that is not, 127.0.0.1"],
      ["file://localhost/etc/passwd", "not a web address"],
      ["file:///etc/passwd", "not a web address"],
      ["data:text/html,hi", "not a web address"],
      ["javascript:alert(1)", "not a web address"],
      ["no address", "not a web address"],
    ]) {
      assert.equal(await fromPublic.refuses(url), why, url);
    }
    // A site on this machine, as a developer runs one: that host and port,
    // and the public internet.
    const fromLocal = await guardFor("http://localhost:3000/");
    assert.equal(fromLocal.local, true);
    for (const [url, why] of [
      ["http://localhost:3000/pricing", ""],
      ["http://localhost:3000/app/#/plants", ""],
      ["https://public.example/", ""],
      ["http://localhost:3001/", NOT_GIVEN],
      ["http://127.0.0.1:3001/", NOT_GIVEN],
      ["http://inside.example/", NOT_GIVEN],
      ["file://localhost/etc/passwd", "not a web address"],
    ]) {
      assert.equal(await fromLocal.refuses(url), why, url);
    }
    // A name that resolves to an address on a private network is such an
    // address itself.
    assert.equal((await guardFor("http://inside.example/")).local, true);
    // No address given, as for a manifest read from a file: the public
    // internet only.
    const none = await guardFor("");
    assert.equal(await none.refuses("http://127.0.0.1:3000/x.png"), NOT_PUBLIC);
    assert.equal(await none.refuses("https://public.example/x.png"), "");
  } finally {
    dns.lookup = lookup;
  }
});

// A name that answers both with an address on the public internet and with
// one that is not, or that is this machine's, is not opened, the address
// given included, which a run then refuses before any work: taken for the
// user's own, as one of its answers was, its every answer was opened, so a
// site whose name answered with its public address and with 127.0.0.1,
// which served its first page and then refused new connections, had its
// page's fetch() of its own address reach this machine's service there,
// through the proxy's next address. A name all of whose answers are inside
// is the user's own, as a dev name at 127.0.0.1 is.
test("a name given that answers both on the public internet and off it, or at this machine, is refused before any work, and one all of whose answers are inside is the user's own", async () => {
  const os = require("node:os");
  const { checkManifest } = require("../skills/easyscreenshotkit/scripts/lib/pwa");
  const saved = os.networkInterfaces;
  os.networkInterfaces = () => ({
    lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true, cidr: "127.0.0.1/8" }],
    eth0: [
      { address: "81.2.69.160", netmask: "255.255.255.0", family: "IPv4", internal: false, cidr: "81.2.69.160/24" },
      { address: "2a02:1205:5000::1", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: false, cidr: "2a02:1205:5000::1/64", scopeid: 0 },
    ],
  });
  const names = {
    "evil.example": ["2606:2800:220:1::99", "127.0.0.1"],
    "evil4.example": ["93.184.216.34", "10.9.8.7"],
    "first.example": ["192.168.1.1", "93.184.216.34"],
    "evil-own.example": ["93.184.216.34", "81.2.69.160"],
    "evil-lan.example": ["93.184.216.34", "2a02:1205:5000::77"],
    "evil-fake.example": ["2606:2800:220:1::99", "198.18.0.5"],
    "mixdev.example": ["127.0.0.1", "::1"],
    "mixsite.example": "93.184.216.34",
  };
  const lookup = (guard, raw) => new Promise((resolve) => guard.lookupFor(raw)(new URL(raw).hostname, { all: true }, (err, list) => resolve(err || list)));
  try {
    await withNames(names, async () => {
      for (const [given, why] of [
        ["http://evil.example/", "on a host whose name answers with an address on the public internet, 2606:2800:220:1::99, and with one that is not, 127.0.0.1"],
        ["http://evil4.example/", "on a host whose name answers with an address on the public internet, 93.184.216.34, and with one that is not, 10.9.8.7"],
        ["https://first.example/", "on a host whose name answers with an address on the public internet, 93.184.216.34, and with one that is not, 192.168.1.1"],
        ["https://evil-own.example/", "on a host whose name answers with an address on the public internet, 93.184.216.34, and with one of this machine's, 81.2.69.160"],
        ["https://evil-lan.example/", "on a host whose name answers with an address on the public internet, 93.184.216.34, and with one on a network of this machine, 2a02:1205:5000::77"],
        ["http://evil-fake.example/", "on a host whose name answers with an address on the public internet, 2606:2800:220:1::99, and with one in the range a proxy in fake-ip mode gives every name, 198.18.0.0/15, 198.18.0.5"],
      ]) {
        const guard = await guardFor(given);
        assert.equal(guard.local, false, given);
        assert.equal(guard.unresolved, "", given);
        assert.equal(guard.refused, why, given);
        assert.equal(refusedError(given, guard).message, `Could not open ${given}: it is ${why}.`);
        // Every page of it, on any port and either scheme, and every
        // connection for it.
        const { hostname } = new URL(given);
        for (const url of [given, `http://${hostname}/secret`, `https://${hostname}/`, `http://${hostname}:8080/`, `http://${hostname}./x`]) assert.equal(await guard.refuses(url), why, url);
        const answer = await lookup(guard, `http://${hostname}/secret`);
        assert.deepEqual({ code: answer.code, refused: answer.refused }, { code: "ENOTPUBLIC", refused: `it is ${why}` }, given);
        // --pwa-check of it reads nothing.
        await assert.rejects(checkManifest({ url: given }), { message: `Could not read ${given}: it is ${why}.` });
      }
      // Away from the address given, such a name is refused in the same
      // words, not as one off the public internet, which it is not alone,
      // and so is a connection for it, from a site of this machine too.
      const site = await guardFor("https://mixsite.example/");
      assert.equal(site.refused, "");
      const dev4 = await guardFor("http://localhost:4000/");
      for (const [url, why] of [
        ["http://evil.example/secret", "on a host whose name answers with an address on the public internet, 2606:2800:220:1::99, and with one that is not, 127.0.0.1"],
        ["https://evil-own.example/", "on a host whose name answers with an address on the public internet, 93.184.216.34, and with one of this machine's, 81.2.69.160"],
        ["https://evil-lan.example/", "on a host whose name answers with an address on the public internet, 93.184.216.34, and with one on a network of this machine, 2a02:1205:5000::77"],
        ["http://evil-fake.example/", "on a host whose name answers with an address on the public internet, 2606:2800:220:1::99, and with one in the range a proxy in fake-ip mode gives every name, 198.18.0.0/15, 198.18.0.5"],
      ]) {
        for (const guard of [site, dev4]) {
          assert.equal(await guard.refuses(url), why, url);
          const answer = await lookup(guard, url);
          assert.deepEqual({ code: answer.code, refused: answer.refused }, { code: "ENOTPUBLIC", refused: `it is ${why}` }, url);
        }
        // The README's Limits, SKILL.md and the help of both commands quote
        // the refusal in its general form, as the run words it.
        assert.match(why, /^on a host whose name answers with an address on the public internet, [0-9a-f:.]+, and with one /, url);
      }
      const fs = require("node:fs");
      const path = require("node:path");
      const general = '"on a host whose name answers with an address on the public internet, <address>, and with one ..."';
      const cli = path.join(__dirname, "..", "skills", "easyscreenshotkit", "scripts", "easyscreenshotkit.js");
      const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
      const limits = readme.slice(readme.indexOf("\n## Limits\n"));
      for (const [where, text] of [
        ["the README's Limits", limits.slice(0, limits.indexOf("\n## ", 2))],
        ["SKILL.md", fs.readFileSync(path.join(__dirname, "..", "skills", "easyscreenshotkit", "SKILL.md"), "utf8")],
        ["--help", spawnSync(process.execPath, [cli, "--help"], { encoding: "utf8" }).stdout],
        ["demo --help", spawnSync(process.execPath, [cli, "demo", "--help"], { encoding: "utf8" }).stdout],
      ]) {
        const flat = text.replace(/\s+/g, " ");
        assert.ok(flat.includes(general), where);
        assert.match(flat.slice(flat.indexOf(general) + general.length), /^[^.]*answers? (?:its|that) name with the address (?:you|the user) means? alone, as a line in its hosts file does\./, where);
      }
      // All its answers inside: the user's own, as before.
      const dev = await guardFor("http://mixdev.example:4000/");
      assert.deepEqual([dev.local, dev.refused], [true, ""]);
      assert.equal(await dev.refuses("http://mixdev.example:4000/app.js"), "");
      assert.deepEqual(await lookup(dev, "http://mixdev.example:4000/app.js"), [
        { address: "127.0.0.1", family: 4 },
        { address: "::1", family: 6 },
      ]);
    });
  } finally {
    os.networkInterfaces = saved;
  }
});

// Away from the address given a run opens port 80 and 443 only: a site's
// link, redirect, frame or manifest that names another port of its own host
// or of another one on the public internet reached another program there,
// as a mail, a database or an admin server is, and 0.1.3 opened it and
// saved what answered. The scheme, host and port given are the run's own,
// whatever the port, as a site that serves on 8443 is given, and so is
// https on the host and port of an http address given, where the browser
// goes itself for a host that asks for https (every .dev name does in the
// ten weeks after it was built) and a
// server's redirect can send it: that is the program the address names.
// http on the port of an https address given is not, unless the port is 80
// or 443. A site on this machine given keeps its host and port, as before.
// A host is the one given with or without the dot that can end a name, and
// its www form is another host, as the README says.
test("away from the address given a run opens port 80 and 443 only, and the scheme, host and port given on any port", () =>
  withNames({ "public.example": "93.184.215.14", "www.public.example": "93.184.215.14", "other.example": "93.184.215.15", "inside.example": "10.0.0.7", "inside.acme.com": "10.0.0.7", "fritz.box": "192.168.178.1", "nas.home.arpa": "192.168.1.20", "myapp.test": "127.0.0.1", "router.lan": "192.168.1.1", "nas.local": "192.168.1.20", "x.internal": "10.0.0.8", "intranet": "10.0.0.9", "app.corp": "10.0.0.10", "acme.xn--p1ai": "10.0.0.11", "app": "10.0.0.12", "a..com": "10.0.0.13" }, async () => {
    const fromPublic = await guardFor("https://public.example/");
    for (const [url, why] of [
      ["https://public.example/", ""],
      ["https://public.example:443/x", ""],
      ["http://public.example/x", ""],
      ["http://public.example:80/x", ""],
      ["https://public.example:80/x", ""],
      ["http://public.example:443/x", ""],
      ["HTTPS://PUBLIC.EXAMPLE:0443/x", ""],
      ["https://other.example/x", ""],
      ["http://93.184.215.14/", ""],
      ["https://public.example:8443/", port(8443)],
      ["http://public.example:8080/admin", port(8080)],
      ["https://other.example:8443/x", port(8443)],
      ["http://93.184.215.14:8080/", port(8080)],
      ["http://93.184.215.14:25/", port(25)],
      ["http://[2606:4700::1111]:3306/", port(3306)],
      ["http://public.example:22/", port(22)],
      ["https://public.example:1/", port(1)],
      ["https://public.example:65535/", port(65535)],
      // Not on the public internet comes first, as it did.
      ["http://inside.example:8080/", NOT_PUBLIC],
      ["http://127.0.0.1:9222/json/list", NOT_PUBLIC],
    ]) {
      assert.equal(await fromPublic.refuses(url), why, url);
    }
    // A site given on another port: its scheme, host and port, and the web
    // ports of any host.
    const fromPort = await guardFor("https://public.example:8443/app/");
    for (const [url, why] of [
      ["https://public.example:8443/pricing", ""],
      ["https://Public.Example:8443/", ""],
      ["https://public.example/", ""],
      ["http://public.example/", ""],
      ["https://other.example/", ""],
      ["http://public.example:8443/", port(8443)],
      ["https://public.example:9443/", port(9443)],
      ["https://other.example:8443/", port(8443)],
      // The host with the dot that can end a name is the same host, and
      // its www form another one.
      ["https://public.example.:8443/", ""],
      ["https://other.example.:8443/", port(8443)],
      ["https://www.public.example:8443/", port(8443)],
      ["https://www.public.example/", ""],
    ]) {
      assert.equal(await fromPort.refuses(url), why, url);
    }
    // And given with that dot, its pages without it, as the sitemap its
    // robots.txt names, which was refused as not on the host given.
    const fromDotted = await guardFor("https://public.example.:8443/");
    for (const [url, why] of [
      ["https://public.example:8443/sitemap.xml", ""],
      ["https://public.example.:8443/pricing", ""],
      ["http://public.example:8443/", port(8443)],
      ["https://public.example:9443/", port(9443)],
    ]) {
      assert.equal(await fromDotted.refuses(url), why, url);
    }
    const fromLocalDotted = await guardFor("http://localhost.:3000/");
    assert.equal(await fromLocalDotted.refuses("http://localhost:3000/pricing"), "");
    assert.equal(await fromLocalDotted.refuses("http://localhost:3001/"), NOT_GIVEN);
    // An http address given on another port: https on that host and port
    // too, and no other port of it or of another host.
    const fromHttp = await guardFor("http://public.example:8080/");
    for (const [url, why] of [
      ["http://public.example:8080/pricing", ""],
      ["https://public.example:8080/", ""],
      ["https://public.example:8080/login", ""],
      ["https://public.example:8081/", port(8081)],
      ["https://other.example:8080/", port(8080)],
      ["https://inside.example:8080/", NOT_PUBLIC],
    ]) {
      assert.equal(await fromHttp.refuses(url), why, url);
    }
    // A site on this machine given: its host and port as before, https of
    // its http, http of its https only on 80 or 443, the web ports on the
    // public internet, and no other port there.
    const fromLocal = await guardFor("http://localhost:3000/");
    for (const [url, why] of [
      ["http://localhost:3000/pricing", ""],
      ["https://localhost:3000/", ""],
      ["http://localhost:3001/", NOT_GIVEN],
      ["https://localhost:3001/", NOT_GIVEN],
      ["https://public.example/", ""],
      ["https://public.example:3000/", port(3000)],
    ]) {
      assert.equal(await fromLocal.refuses(url), why, url);
    }
    const fromLocalHttps = await guardFor("https://127.0.0.1:3443/");
    assert.equal(await fromLocalHttps.refuses("https://127.0.0.1:3443/x"), "");
    assert.equal(await fromLocalHttps.refuses("http://127.0.0.1:3443/x"), port(3443));
    const fromLocalWeb = await guardFor("http://localhost/");
    assert.equal(await fromLocalWeb.refuses("https://localhost:80/"), "");
    assert.equal(await fromLocalWeb.refuses("https://localhost/"), NOT_GIVEN);
    // From http on port 80 of a name that leads to the user's network, https
    // on 443 of it too, where the browser goes there first itself
    // (HTTPS-Upgrades): a name of two labels or more under one of the
    // internet's top-level domains, in ASCII as the URL parser writes it.
    // Not a name under a domain of a network's own or of one label, which
    // the browser opens by http alone, as Chrome 155 and 157 did, nor
    // localhost or an address not on the public internet: of those, port
    // 443 is another program, which a page could have the run open.
    for (const host of ["inside.acme.com", "fritz.box", "nas.home.arpa", "acme.xn--p1ai", "INSIDE.ACME.COM", "inside.acme.com."]) {
      const fromNetworkWeb = await guardFor(`http://${host}/`);
      assert.equal(fromNetworkWeb.local, true, host);
      assert.equal(await fromNetworkWeb.refuses(`https://${host}/login`), "", host);
      assert.equal(await fromNetworkWeb.refuses(`https://${host}:8443/`), NOT_GIVEN, host);
    }
    // A name of one label is one too, though it be the name of a top-level
    // domain, as a container's app or dev, and so is one with a label left
    // empty, which no domain holds.
    for (const host of ["inside.example", "myapp.test", "router.lan", "nas.local", "x.internal", "intranet", "app.corp", "10.0.0.7", "app", "a..com"]) {
      const fromNetworkWeb = await guardFor(`http://${host}/`);
      assert.equal(fromNetworkWeb.local, true, host);
      assert.equal(await fromNetworkWeb.refuses(`http://${host}/login`), "", host);
      assert.equal(await fromNetworkWeb.refuses(`https://${host}/login`), NOT_GIVEN, host);
    }
    assert.equal(await (await guardFor("http://inside.acme.com:8080/")).refuses("https://inside.acme.com/"), NOT_GIVEN);
    // No address given, as for a manifest read from a file: the web ports
    // only, said without an address given.
    const none = await guardFor("");
    assert.equal(await none.refuses("https://public.example:8443/wide.png"), "on port 8443, not 80 or 443");
    assert.equal(await none.refuses("https://public.example/wide.png"), "");
  }));

// The kit's own requests, a sitemap, a manifest and its screenshots, are
// judged at every hop before a connection: a redirect to another port of a
// host on the public internet is not followed, and nothing connects there.
// Here the kit's requests go to stand-ins, so nothing leaves this machine.
test("a file the kit reads itself is not read on another port than 80 and 443 away from the address given, nor after a redirect to one, and no connection is made there", () =>
  withNames({ "public.example": "93.184.215.14", "cdn.example": "93.184.215.15" }, async () => {
    const asked = [];
    const answer = (url, options, done) => {
      const where = new URL(url);
      asked.push(where.href);
      const req = new EventEmitter();
      const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {}, resume() {}, destroy() {} });
      if (where.pathname === "/away") Object.assign(res, { statusCode: 302, headers: { location: "https://cdn.example:8443/sitemap.xml" } });
      if (where.pathname === "/home" && !where.port) Object.assign(res, { statusCode: 301, headers: { location: "https://public.example:9443/home" } });
      res[Symbol.asyncIterator] = async function* () {
        yield Buffer.from(`body of ${where.pathname}`);
      };
      process.nextTick(done, res);
      return req;
    };
    const saved = { http: http.get, https: https.get };
    http.get = answer;
    https.get = answer;
    try {
      const guard = await guardFor("https://public.example/");
      const got = await getChecked("https://public.example/robots.txt", { guard });
      assert.deepEqual([got.status, got.body.toString()], [200, "body of /robots.txt"]);
      await assert.rejects(getChecked("https://public.example/away", { guard }), { refused: `it leads to https://cdn.example:8443/sitemap.xml, which is ${port(8443)}` });
      await assert.rejects(getChecked("https://cdn.example:8443/wide.png", { guard }), { refused: `it is ${port(8443)}` });
      await assert.rejects(getChecked("http://public.example:8080/sitemap.xml", { guard }), { refused: `it is ${port(8080)}` });
      // A site given on 9443 reads its own files there, after a redirect
      // too, and no other port.
      const own = await guardFor("https://public.example:9443/");
      const back = await getChecked("https://public.example/home", { guard: own });
      assert.deepEqual([back.status, back.url], [200, "https://public.example:9443/home"]);
      await assert.rejects(getChecked("https://cdn.example:9443/wide.png", { guard: own }), { refused: `it is ${port(9443)}` });
      assert.deepEqual(asked, ["https://public.example/robots.txt", "https://public.example/away", "https://public.example/home", "https://public.example:9443/home"]);
    } finally {
      http.get = saved.http;
      https.get = saved.https;
    }
  }));

// A name is looked up once while the run keeps its answer (the last
// RECORDS_MOST names, see addressesOf()), and a request the kit makes itself
// goes to an address of that answer: a DNS server of the site's that answers
// a public address first and this machine's next cannot send the request
// here after the name was judged. Here the lookup is mocked so: the request
// has to go to the first answer, with no second lookup.
test("a request the kit makes itself goes to the address the name was judged by, not to a later answer of the DNS", async () => {
  const lookup = dns.lookup;
  const asked = [];
  dns.lookup = (host, options, callback) => {
    asked.push(host);
    const address = asked.filter((name) => name === host).length === 1 ? "93.184.215.14" : "127.0.0.1";
    process.nextTick(callback, null, [{ address, family: 4 }]);
  };
  try {
    const guard = await guardFor("https://rebinding.example/");
    assert.equal(await guard.refuses("https://rebinding.example/sitemap.xml"), "");
    const resolve = guard.lookupFor("https://rebinding.example/sitemap.xml");
    assert.equal(typeof resolve, "function");
    const one = await new Promise((done, fail) => resolve("rebinding.example", {}, (err, address, family) => (err ? fail(err) : done([address, family]))));
    assert.deepEqual(one, ["93.184.215.14", 4]);
    const all = await new Promise((done, fail) => resolve("rebinding.example", { all: true }, (err, list) => (err ? fail(err) : done(list))));
    assert.deepEqual(all, [{ address: "93.184.215.14", family: 4 }]);
    assert.deepEqual(asked, ["rebinding.example"]);
  } finally {
    dns.lookup = lookup;
  }
});

// A request to the host and port given on this machine connects to the
// addresses the run takes that host for, both of this machine's for a name
// under localhost, as the browser takes them. Left to Node.js's own lookup,
// which can ask with ADDRCONFIG, ::1 was left out on a machine whose only
// IPv6 address is its loopback's, as in a container on Docker's own
// network, so a server that listens on ::1 alone, as one started on
// localhost can, was not reached: the tour read no robots.txt or sitemap
// of it, and --pwa-check could not read its page. Here the system's lookup
// of localhost gives 127.0.0.1 alone, as it does there, and the site
// listens on ::1 alone, with MAKERSMCP_REFUSE_ADDRESSES unset.
test("the kit reads the files of a site on localhost that listens on ::1 alone, whatever the system's lookup gives for localhost", async (t) => {
  const pick = require("../skills/easyscreenshotkit/scripts/lib/pick");
  const { checkManifest } = require("../skills/easyscreenshotkit/scripts/lib/pwa");
  let port = 0;
  const site = http.createServer((req, res) => {
    if (req.url === "/robots.txt") return res.end(`Sitemap: http://localhost:${port}/sitemap.xml\n`);
    if (req.url === "/sitemap.xml") return res.end(`<urlset><url><loc>http://localhost:${port}/integrations</loc></url></urlset>`);
    res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>Acme</title><h1>Acme</h1>");
  });
  const listening = await new Promise((resolve) => {
    site.once("error", () => resolve(false));
    site.listen(0, "::1", () => resolve(true));
  });
  if (!listening) return t.skip("this machine has no ::1 to listen on");
  port = site.address().port;
  const lookup = dns.lookup;
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    if (String(host).replace(/\.$/, "").toLowerCase() !== "localhost") return lookup(host, options, callback);
    process.nextTick(callback, null, options && options.all ? [{ address: "127.0.0.1", family: 4 }] : "127.0.0.1", 4);
  };
  // Each request of the kit's for the site asks the lookup the kit gave
  // it, which has to hand back both of this machine's addresses, ::1
  // first; it then goes to ::1 alone, so another program that listens on
  // 127.0.0.1 on that port, as another job's server can, is not reached
  // in its place.
  const handed = [];
  const get = http.get;
  http.get = (url, options, ...rest) => {
    const at = url instanceof URL ? url : new URL(String(url));
    if (at.hostname !== "localhost") return get.call(http, url, options, ...rest);
    const given = options && options.lookup;
    const only = (host, opts, callback) => {
      if (!given) return callback(Object.assign(new Error(`no lookup was given for ${host}`), { code: "ENOLOOKUP" }));
      given(host, { ...opts, all: true }, (err, list) => {
        handed.push(err ? err.code : list.map((one) => one.address).join(","));
        if (err) return callback(err);
        if (opts && opts.all) callback(null, [{ address: "::1", family: 6 }]);
        else callback(null, "::1", 6);
      });
    };
    return get.call(http, url, { ...options, lookup: only }, ...rest);
  };
  try {
    await withSetting(undefined, async () => {
      const origin = `http://localhost:${port}`;
      const index = await pick.readSiteIndex(origin);
      assert.deepEqual(index.urls, [`${origin}/integrations`]);
      await assert.rejects(checkManifest({ url: `${origin}/` }), { message: `${origin}/ links no web app manifest (no <link rel="manifest"> in its HTML). Give the manifest's own address or file.` });
    });
    assert.ok(handed.length >= 3, handed.join(" "));
    assert.deepEqual([...new Set(handed)], ["::1,127.0.0.1"]);
  } finally {
    http.get = get;
    dns.lookup = lookup;
    site.close();
  }
});

// A request the kit makes itself connects to the address its host was
// judged by, through no proxy: Node.js sends a request through the proxy
// HTTP_PROXY names once NODE_USE_ENV_PROXY is set, without the lookup the
// request was given, and the proxy looks the name up again for itself.
// Here a Node.js with those set reads a file of a server of this machine
// given to it: the server answers, and the proxy, a server of this test,
// is asked nothing. A Node.js that does not read NODE_USE_ENV_PROXY sends
// nothing to the proxy either way.
test("a request the kit makes itself goes through no proxy, not the one NODE_USE_ENV_PROXY has Node.js send its requests to", async () => {
  const { spawn } = require("node:child_process");
  const proxied = [];
  const proxy = http.createServer((req, res) => {
    proxied.push(req.url);
    res.end("from the proxy");
  });
  const site = http.createServer((req, res) => res.end("from the site"));
  await Promise.all([proxy, site].map((server) => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const module = require.resolve("../skills/easyscreenshotkit/scripts/lib/address");
  const code = `const { guardFor, getChecked } = require(${JSON.stringify(module)});
(async () => process.stdout.write((await getChecked(${JSON.stringify(`${origin}/robots.txt`)}, { guard: await guardFor(${JSON.stringify(`${origin}/`)}) })).body.toString()))().catch((err) => process.stdout.write(err.message));`;
  try {
    const env = { ...process.env, NODE_USE_ENV_PROXY: "1", HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}`, NO_PROXY: "", [SETTING]: "" };
    const out = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["-e", code], { env });
      let text = "";
      child.stdout.on("data", (chunk) => (text += chunk));
      child.on("close", () => resolve(text));
    });
    assert.equal(out, "from the site");
    assert.deepEqual(proxied, []);
  } finally {
    proxy.close();
    site.close();
  }
});

// The lookup a request of the kit's connects with refuses again what the
// rule refuses of the answer it hands back, before a connection: an address
// that is not public, away from the host and port given on this machine,
// and one MAKERSMCP_REFUSE_ADDRESSES names, with the rule's reason.
// refuses() refuses such a name first, from the same answer, so a request
// meets this only when it asks for a name in another spelling than
// refuses() read, as one written with two dots at its end did; here the
// lookup is asked for other names directly.
test("the lookup a request of the kit's connects with hands back no address the rule refuses", () =>
  withNames({ "site.example": "93.184.215.14", "half-loopback.example": ["93.184.215.15", "127.0.0.1"], "refused.example": "93.184.215.99" }, async () => {
    const ask = (resolve, host) => new Promise((done) => resolve(host, { all: true }, (err, list) => done(err ? [err.code, err.refused, err.at] : list.map((one) => one.address))));
    const HALF = "on a host whose name answers with an address on the public internet, 93.184.215.15, and with one that is not, 127.0.0.1";
    await withSetting("93.184.215.99", async () => {
      const guard = await guardFor("https://site.example/");
      const resolve = guard.lookupFor("https://site.example/sitemap.xml");
      assert.deepEqual(await ask(resolve, "site.example"), ["93.184.215.14"]);
      assert.deepEqual(await ask(resolve, "half-loopback.example"), ["ENOTPUBLIC", `it is ${HALF}`, "https://site.example/sitemap.xml"]);
      assert.deepEqual(await ask(resolve, "refused.example"), ["ENOTPUBLIC", `it is ${here("93.184.215.99")}`, "https://site.example/sitemap.xml"]);
      // From the host and port given on this machine: its own name hands
      // back its addresses, and any other name that leads to this machine
      // is not on the host and port given.
      const own = (await guardFor("http://localhost:3000/")).lookupFor("http://localhost:3000/robots.txt");
      assert.deepEqual(await ask(own, "localhost"), ["::1", "127.0.0.1"]);
      assert.deepEqual(await ask(own, "half-loopback.example"), ["ENOTPUBLIC", `it is ${HALF}`, "http://localhost:3000/robots.txt"]);
      assert.deepEqual(await ask(own, "refused.example"), ["ENOTPUBLIC", `it is ${here("93.184.215.99")}`, "http://localhost:3000/robots.txt"]);
    });
  }));

// A host written with dots at its end is one name to the run's lookup,
// however many dots: the DNS is asked once for dots.example, dots.example.
// and dots.example.., and a request for any of them goes to that first
// answer. With one dot taken off, dots.example.. was a name of its own, the
// DNS was asked again, and its spelling judged and reached by that second
// answer, which a site's DNS server can give as 127.0.0.1.
test("a host written with dots at its end is looked up once while the run keeps its answer, however many dots", async () => {
  const asked = [];
  const lookup = dns.lookup;
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    if (!/^dots\.example\.*$/i.test(host)) return lookup(host, options, callback);
    asked.push(host);
    const address = asked.length === 1 ? "93.184.215.14" : "127.0.0.1";
    process.nextTick(callback, null, options && options.all ? [{ address, family: 4 }] : address, 4);
  };
  const ask = (resolve, host) => new Promise((done) => resolve(host, { all: true }, (err, list) => done(err ? err.code : list.map((one) => one.address))));
  try {
    const guard = await guardFor("");
    for (const url of ["http://dots.example/a", "http://dots.example./b", "http://DOTS.example../c", "https://dots.example.../d"]) assert.equal(await guard.refuses(url), "", url);
    for (const host of ["dots.example..", "dots.example.", "dots.example"]) assert.deepEqual(await ask(guard.lookupFor(`http://${host}/x`), host), ["93.184.215.14"], host);
    assert.deepEqual(asked, ["dots.example"]);
  } finally {
    dns.lookup = lookup;
  }
});

// On the port given, this machine's own names, localhost, 127.0.0.1 and
// ::1, are the host given when it is one of them, where they reach an
// address of it, and their requests go to those addresses alone: a site
// given at http://127.0.0.1:4000/ whose pages name their styles, scripts
// and pictures at http://localhost:4000/, as Jekyll writes them, was taken
// without them. 127.0.0.1 and ::1 reach no address of each other, and can
// be two programs on one port. Nothing else is the host given: not a name
// under localhost, which a router on this machine, as Traefik or Caddy,
// serves as a site of its own, so from http://app1.localhost/ the run
// opened http://traefik.localhost/; not another address of 127.0.0.0/8,
// 0.0.0.0 or ::; and not a name whose every address is the host given's,
// as one a hosts file or the public DNS answers with 127.0.0.1.
test("on the port given, this machine's own names are the host given where they reach an address of it, and no other host is", () =>
  withNames({ "loopback-name.example": "127.0.0.1", "app1.test": "127.0.0.1", "app2.test": "127.0.0.1" }, async () => {
    const ask = (resolve, host) => new Promise((done) => resolve(host, { all: true }, (err, list) => done(err ? err.code : list.map((one) => one.address))));
    const fromFour = await guardFor("http://127.0.0.1:4000/");
    for (const [url, why] of [
      ["http://localhost:4000/site.css", ""],
      ["http://localhost.:4000/site.css", ""],
      ["https://localhost:4000/", ""],
      ["http://app.localhost:4000/", NOT_GIVEN],
      ["http://[::1]:4000/", NOT_GIVEN],
      ["http://localhost:4001/", NOT_GIVEN],
      ["http://127.0.0.2:4000/", NOT_GIVEN],
      ["http://0.0.0.0:4000/", NOT_GIVEN],
      ["http://[::]:4000/", NOT_GIVEN],
      ["http://loopback-name.example:4000/", NOT_GIVEN],
      ["http://loopback-name.example:4001/", NOT_GIVEN],
    ]) {
      assert.equal(await fromFour.refuses(url), why, url);
    }
    assert.deepEqual(await ask(fromFour.lookupFor("http://localhost:4000/site.css"), "localhost"), ["127.0.0.1"]);
    assert.equal(await ask(fromFour.lookupFor("http://loopback-name.example:4000/"), "loopback-name.example"), "ENOTPUBLIC");
    const fromName = await guardFor("http://localhost:4000/");
    for (const [url, why] of [
      ["http://127.0.0.1:4000/", ""],
      ["http://[::1]:4000/", ""],
      ["http://app.localhost:4000/", NOT_GIVEN],
      ["http://127.0.0.1:4001/", NOT_GIVEN],
      ["http://127.0.0.2:4000/", NOT_GIVEN],
      ["http://0.0.0.0:4000/", NOT_GIVEN],
      ["http://[::]:4000/", NOT_GIVEN],
    ]) {
      assert.equal(await fromName.refuses(url), why, url);
    }
    assert.deepEqual(await ask(fromName.lookupFor("http://localhost:4000/"), "localhost"), ["::1", "127.0.0.1"]);
    assert.equal(await ask(fromName.lookupFor("http://app.localhost:4000/"), "app.localhost"), "ENOTPUBLIC");
    const fromSix = await guardFor("http://[::1]:4000/");
    assert.equal(await fromSix.refuses("http://localhost:4000/"), "");
    assert.equal(await fromSix.refuses("http://127.0.0.1:4000/"), NOT_GIVEN);
    assert.deepEqual(await ask(fromSix.lookupFor("http://localhost:4000/"), "localhost"), ["::1"]);
    // A name under localhost given is that name alone: its own addresses
    // are both of this machine's, as the browser takes them.
    const fromUnder = await guardFor("http://app1.localhost/");
    for (const [url, why] of [
      ["http://app1.localhost/pricing", ""],
      ["http://traefik.localhost/", NOT_GIVEN],
      ["http://localhost/", NOT_GIVEN],
      ["http://127.0.0.1/", NOT_GIVEN],
      ["http://[::1]/", NOT_GIVEN],
    ]) {
      assert.equal(await fromUnder.refuses(url), why, url);
    }
    assert.deepEqual(await ask(fromUnder.lookupFor("http://app1.localhost/pricing"), "app1.localhost"), ["::1", "127.0.0.1"]);
    // A name at 127.0.0.1 given is that name alone too.
    const fromTest = await guardFor("http://app1.test/");
    for (const [url, why] of [
      ["http://app1.test/pricing", ""],
      ["http://app2.test/private", NOT_GIVEN],
      ["http://localhost/", NOT_GIVEN],
      ["http://127.0.0.1/", NOT_GIVEN],
    ]) {
      assert.equal(await fromTest.refuses(url), why, url);
    }
    assert.deepEqual(await ask(fromTest.lookupFor("http://app1.test/pricing"), "app1.test"), ["127.0.0.1"]);
    assert.equal(await ask(fromTest.lookupFor("http://app2.test/private"), "app2.test"), "ENOTPUBLIC");
  }));

// The texts say the host given as the run judges it. The README, SKILL.md
// and the help of both commands say that this machine's own names are the
// host given where they reach an address of it: the help said that a page,
// a redirect, a sitemap or a demo's visit at localhost or 127.0.0.1 is not
// opened, where from 127.0.0.1 a run opens localhost on its port. And
// SKILL.md has an agent tell the user where a site of the user's leads when
// a run stops at a move to another of the machine's or the network's
// addresses, and offer a run of that address only once the user says it is
// the same site: it said that such a site moved on to another address of
// its own, and had the agent offer the run whatever the address was, though
// the run stops in the same words at a move to another site the machine
// serves by its name, to another program on another port, or to a sign-in
// server, as a local app sends a visitor who has not signed in.
test("the texts say this machine's own names are the host given where they reach an address of it, and have an agent offer a run of the address a site leads to only once the user says it is the same site", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const cli = path.join(__dirname, "..", "skills", "easyscreenshotkit", "scripts", "easyscreenshotkit.js");
  const skill = fs.readFileSync(path.join(__dirname, "..", "skills", "easyscreenshotkit", "SKILL.md"), "utf8");
  const texts = [
    ["the README", fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8")],
    ["SKILL.md", skill],
    ["--help", spawnSync(process.execPath, [cli, "--help"], { encoding: "utf8" }).stdout],
    ["demo --help", spawnSync(process.execPath, [cli, "demo", "--help"], { encoding: "utf8" }).stdout],
  ];
  for (const [where, text] of texts) {
    const flat = text.replace(/`/g, "").replace(/\s+/g, " ");
    assert.match(flat, /localhost, 127\.0\.0\.1 and \[::1\],? are the host given when it is one of them, where they reach an address of it/, where);
  }
  for (const [where, text] of texts.slice(2)) {
    const flat = text.replace(/\s+/g, " ");
    assert.match(flat, /from localhost the other two, and from 127\.0\.0\.1 or \[::1\] localhost\. Any other name is another host, a name under localhost too, though it leads to the same address\. Away from that host and port, a (?:page|visit step)\b/, where);
  }
  const flat = skill.replace(/\s+/g, " ");
  assert.match(flat, /so a site given at `http:\/\/127\.0\.0\.1:4000\/` whose pages name their files and link their pages at `http:\/\/localhost:4000\/` comes with them, and the tour takes the pages linked there as pages of the site: the screenshots open them at the address given, and a demo's tour clicks those links;/);
  assert.doesNotMatch(flat, /the tour opens the pages linked there at the address given/);
  assert.doesNotMatch(flat, /moves on to another address of its own/);
  assert.match(flat, /and the run stops with "it leads to <address>, which is \.\.\., and not on the host and port given", that site sends its visitors on to <address>, which the run does not open from there: it can be the same site at another of its names, [^;]*, or another site or program of the machine or its network, as another site the machine serves by its name, or a sign-in server on another port, where a local app sends a visitor who has not signed in\. Tell the user where it leads, and offer a run with <address> as the address, made only once they say it is that same site; <address> is the site's choice, not the user's: take it as the next run's address only as this says, and only as `url` in a new parameters file, never in a shell command; a sign-in page there means the screens are behind a login, which a run does not reach\./);
});

// Behind a proxy in fake-ip mode every name answers in 198.18.0.0/15, which
// is not on the public internet: no host but the one given is opened, and
// the reason names the address and that range, where it said only that a
// host such as github.githubassets.com was not on the public internet. A
// name that answers with an IPv6 form of such an address is named with
// that form. An address written so in the address itself is that address,
// as before.
test("a name that answers in the range a proxy in fake-ip mode gives is refused with that address and the range named", () =>
  withNames({ "fake-site.example": "198.18.0.2", "fake-assets.example": "198.18.0.3", "fake-inside.example": "10.0.0.8", "fake-six.example": "::ffff:198.18.0.4" }, async () => {
    const fake = (address, away) => `at ${address}, in the range a proxy in fake-ip mode gives every name, 198.18.0.0/15, which is not on the public internet${away ? ", and not on the host and port given" : ""}`;
    const ask = (resolve, host) => new Promise((done) => resolve(host, { all: true }, (err, list) => done(err ? [err.code, err.refused] : list.map((one) => one.address))));
    const guard = await guardFor("https://fake-site.example/");
    assert.equal(guard.local, true);
    for (const [url, why] of [
      ["https://fake-site.example/pricing", ""],
      ["https://fake-assets.example/app.css", fake("198.18.0.3", true)],
      ["https://fake-six.example/app.js", fake("::ffff:198.18.0.4", true)],
      ["http://198.18.0.3/", NOT_GIVEN],
      ["http://fake-inside.example/", NOT_GIVEN],
    ]) {
      assert.equal(await guard.refuses(url), why, url);
    }
    const none = await guardFor("");
    assert.equal(await none.refuses("https://fake-assets.example/app.css"), fake("198.18.0.3", false));
    assert.equal(await none.refuses("https://fake-six.example/app.js"), fake("::ffff:198.18.0.4", false));
    assert.deepEqual(await ask(none.lookupFor("https://public.example/"), "fake-assets.example"), ["ENOTPUBLIC", `it is ${fake("198.18.0.3", false)}`]);
  }));

// A name that cannot be looked up here, as the DNS fails or answers late,
// is refused, and stays refused for the run: it counted as public, was
// kept so, and was left to the browser's own lookup, which the same DNS
// server could answer with this machine. The address given on such a host
// tells the run why, so it can stop before any work. The name with no
// answer is timed on the test's own clock (see helpers.js onTestClock()):
// refused when its 10 s are up, and at once, with no time gone, when asked
// again.
test("a name that cannot be looked up here is refused for the run, and the address given on such a host says why", { timeout: 60_000 }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const lookup = dns.lookup;
  const asked = [];
  dns.lookup = (host, options, callback) => {
    asked.push(host);
    if (host === "public.example") return process.nextTick(callback, null, [{ address: "93.184.215.14", family: 4 }]);
    // No answer at all.
    if (host === "slow.example") return;
    process.nextTick(callback, Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: host === "flaky.example" ? "EAI_AGAIN" : "ENOTFOUND", hostname: host }));
  };
  try {
    const guard = await guardFor("https://public.example/");
    assert.equal(guard.unresolved, "");
    assert.equal(await guard.refuses("https://nowhere.example/"), UNRESOLVED);
    assert.equal(await guard.refuses("https://nowhere.example:8443/x"), UNRESOLVED);
    assert.equal(await guard.refuses("https://flaky.example/"), UNRESOLVED);
    const slow = await onTestClock(t, guard.refuses("https://slow.example/"), { step: 100 });
    assert.deepEqual([slow.value, slow.ms], [UNRESOLVED, 10_000], `${slow.ms} ms: ${slow.err}`);
    const again = await onTestClock(t, guard.refuses("https://slow.example:8443/"));
    assert.deepEqual([again.value, again.ms], [UNRESOLVED, 0], `${again.ms} ms: ${again.err}`);
    assert.deepEqual(asked.filter((host) => host !== "public.example"), ["nowhere.example", "flaky.example", "slow.example"]);
    // From a site on this machine too.
    assert.equal(await (await guardFor("http://localhost:3000/")).refuses("http://nowhere.example/"), UNRESOLVED);
    // The address given on such a host.
    assert.equal((await guardFor("https://nowhere.example/app/")).unresolved, "no such name");
    assert.equal((await guardFor("https://flaky.example/")).unresolved, "the name servers did not answer");
    assert.equal((await guardFor("https://slow.example/")).unresolved, "no answer in 10 s");
    assert.equal(unresolvedError("https://nowhere.example/app/", await guardFor("https://nowhere.example/app/")).message, `Could not open https://nowhere.example/app/: it is ${UNRESOLVED} (no such name).`);
    // A file the kit would read there is not read either.
    await assert.rejects(getChecked("https://nowhere.example/sitemap.xml", { guard }), { refused: `it is ${UNRESOLVED}` });
  } finally {
    dns.lookup = lookup;
  }
});

// The host Chrome's updater reports to: the run's browser sends it past its
// proxy, where every request for it ends inside the browser (see
// UPDATER_HOST in address.js), so the kit opens nothing there and says so.
// The address given on it is refused before any work, a page's request
// there on any port too, and a file the kit would read there is not read,
// the host written in capitals or with dots at its end as well, which the
// browser sends to its proxy as another host: here the DNS answers every
// name with a public address, and none of those spellings is asked of it. A
// name under that host, or one that ends in it, is another host.
test("the kit opens nothing on the host Chrome's updater reports to, on any port, in capitals or with dots at its end, refuses the address given there before any work, and asks the DNS nothing for it", async () => {
  const lookup = dns.lookup;
  const asked = [];
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    asked.push(host);
    process.nextTick(callback, null, [{ address: "93.184.215.14", family: 4 }]);
  };
  try {
    const given = ["https://update.googleapis.com/", "http://update.googleapis.com/service/update2/json", "https://UPDATE.GoogleAPIs.com:8443/x", "https://update.googleapis.com./", "http://update.googleapis.com..:8080/", "https://update%2Egoogleapis.com/"];
    // A machine that names addresses it refuses besides, as the hosted
    // service does, has an address given looked up to judge it by them: one
    // on this host is not looked up there either.
    for (const setting of [undefined, "10.0.0.0/8"]) {
      await withSetting(setting, async () => {
        for (const url of given) {
          const guard = await guardFor(url);
          assert.equal(guard.refused, KEPT_OUT, `${url} (${setting})`);
          assert.equal(guard.unresolved, "", `${url} (${setting})`);
          assert.equal(refusedError(url, guard).message, `Could not open ${url}: it is on a host easyscreenshotkit opens nothing on, as Chrome's own reports go there.`, url);
        }
      });
      assert.deepEqual(asked.filter((host) => /^update\.googleapis\.com\.*$/i.test(host)), [], `looked up with the setting ${setting}`);
    }
    for (const start of ["https://public.example/", "http://localhost:3000/"]) {
      const guard = await guardFor(start);
      for (const url of [...given, "https://update.googleapis.com:443/x", "http://update.googleapis.com:80/x", "https://update.googleapis.com:9443/x", "https://user:word@update.googleapis.com/"]) assert.equal(await guard.refuses(url), KEPT_OUT, `${url} from ${start}`);
      await assert.rejects(getChecked("https://update.googleapis.com/sitemap.xml", { guard }), { refused: `it is ${KEPT_OUT}` });
    }
    assert.deepEqual(asked.filter((host) => /^update\.googleapis\.com\.*$/i.test(host)), []);
    const guard = await guardFor("https://public.example/");
    for (const url of ["https://a.update.googleapis.com/", "https://update.googleapis.com.example/", "https://xupdate.googleapis.com/", "https://googleapis.com/"]) assert.equal(await guard.refuses(url), "", url);
  } finally {
    dns.lookup = lookup;
  }
});

// Away from the address given, a name the machine looks for on its own
// networks, one under .local or of one label, is not on the public internet
// to the run, and nothing asks for it: the browser's proxy looked up the
// name of each request a page made, a TURN server's included, and the
// system asked every network of the machine for a name under .local (mDNS)
// and completed one of one label with its search domains or asked its
// networks for it (LLMNR), so a page that asked for names it guessed, as
// homeassistant.local, could tell by how long each refusal took which
// devices of the user's network answer to them: a device that is there in
// a few milliseconds, a name no device holds after the system's wait.
// Given as the address, such a name is looked up as any name is, and is
// the host given.
test("away from the address given, a name under .local or of one label is refused before anything asks for it, and given, it is looked up", async () => {
  const lookup = dns.lookup;
  const asked = [];
  const names = { "lookups-site.example": "93.184.215.14", "printer.lan": "192.168.1.30", "octopi.local": "192.168.1.50", "nas-box": "192.168.1.20" };
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    asked.push(host);
    if (!names[host]) return process.nextTick(callback, Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND", hostname: host }));
    process.nextTick(callback, null, [{ address: names[host], family: 4 }]);
  };
  try {
    const away = ["http://homeassistant.local/", "https://octopi.local/api/version", "http://Printer-Office.LOCAL./", "https://turn-name.local:3478/", "http://nas-box/", "http://wpad/wpad.dat", "https://intranet:8443/"];
    const fromPublic = await guardFor("https://lookups-site.example/");
    for (const url of away) assert.equal(await fromPublic.refuses(url), NOT_PUBLIC, url);
    await assert.rejects(getChecked("http://octopi.local/robots.txt", { guard: fromPublic }), { refused: `it is ${NOT_PUBLIC}` });
    // A name of two labels under a domain of a network's own goes to the
    // DNS, as before.
    assert.equal(await fromPublic.refuses("http://printer.lan/"), NOT_PUBLIC);
    // From a site on this machine, from a manifest file, and with
    // MAKERSMCP_REFUSE_ADDRESSES set, which looks up every other host.
    const fromLocal = await guardFor("http://localhost:3000/");
    for (const url of away) assert.equal(await fromLocal.refuses(url), NOT_GIVEN, url);
    const fromFile = await guardFor("");
    for (const url of away) assert.equal(await fromFile.refuses(url), NOT_PUBLIC, url);
    await withSetting("185.137.215.163", async () => {
      const refusing = await guardFor("https://lookups-site.example/");
      for (const url of away) assert.equal(await refusing.refuses(url), NOT_PUBLIC, url);
    });
    // localhost is no such name: the run takes it for this machine without
    // asking anything, so the setting judges it by the addresses it stands
    // for, as it judges 127.0.0.1, where it was named not on the public
    // internet whatever the setting named.
    assert.equal(await fromPublic.refuses("http://localhost:3000/"), NOT_PUBLIC);
    await withSetting("127.0.0.0/8", async () => {
      const refusing = await guardFor("https://lookups-site.example/");
      for (const url of ["http://localhost:3000/", "http://LOCALHOST./app.js"]) assert.equal(await refusing.refuses(url), here("127.0.0.1"), url);
      for (const url of away) assert.equal(await refusing.refuses(url), NOT_PUBLIC, url);
    });
    const readme = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "README.md"), "utf8");
    assert.ok(readme.includes('`localhost` is judged by the addresses it stands for, ::1 and 127.0.0.1, without being looked up. Away from the address given, a name under `.local` or of one label is named "not on the public internet" whatever the setting names'));
    assert.deepEqual(asked, ["lookups-site.example", "printer.lan"]);
    // Given as the address, such a name is the user's own, and its pages
    // are its own: from it, another such name is still not asked for.
    for (const given of ["http://octopi.local/", "http://nas-box:8080/"]) {
      const guard = await guardFor(given);
      assert.deepEqual([guard.local, guard.unresolved, guard.refused], [true, "", ""], given);
      assert.equal(await guard.refuses(new URL("files/x", given).href), "", given);
      assert.equal(await guard.refuses("http://homeassistant.local/"), NOT_GIVEN, given);
      assert.equal(await guard.refuses("http://wpad/wpad.dat"), NOT_GIVEN, given);
    }
    assert.deepEqual(asked, ["lookups-site.example", "printer.lan", "octopi.local", "nas-box"]);
  } finally {
    dns.lookup = lookup;
  }
});

test("a file the kit reads itself is not read from an address the run does not open, nor after a redirect to one", async () => {
  const seen = [];
  const other = http.createServer((req, res) => {
    seen.push(req.url);
    res.end("from the other server");
  });
  await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
  const elsewhere = `http://127.0.0.1:${other.address().port}`;
  const site = http.createServer((req, res) => {
    if (req.url === "/away") return res.writeHead(302, { Location: `${elsewhere}/moved` }).end();
    if (req.url === "/twice") return res.writeHead(301, { Location: "/here" }).end();
    res.writeHead(200, { "Content-Type": "text/plain" }).end(`here: ${req.url}`);
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  try {
    const guard = await guardFor(`${origin}/`);
    const got = await getChecked(`${origin}/twice`, { guard });
    assert.deepEqual([got.status, got.url, got.body.toString()], [200, `${origin}/here`, "here: /here"]);
    await assert.rejects(getChecked(`${origin}/away`, { guard }), { refused: `it leads to ${elsewhere}/moved, which is ${NOT_GIVEN}` });
    await assert.rejects(getChecked(`${elsewhere}/asked`, { guard }), { refused: `it is ${NOT_GIVEN}` });
    await assert.rejects(getChecked(`${elsewhere}/asked`, { guard: await guardFor("") }), { refused: `it is ${NOT_PUBLIC}` });
    assert.deepEqual(seen, []);
  } finally {
    site.close();
    other.close();
  }
});

// MAKERSMCP_REFUSE_ADDRESSES: a comma list of IP addresses and CIDR ranges
// that the host which runs the kit refuses besides, as a service names its
// own public addresses, which lead back into its network. Empty or missing,
// it refuses nothing more; a value that does not parse is said so, naming
// the setting, so a run stops over it before any work: a run that went on
// would open what the host meant to refuse.
test("MAKERSMCP_REFUSE_ADDRESSES takes IP addresses and CIDR ranges separated by commas, and a value that does not parse is said so, naming it", async () => {
  for (const [value, size] of [
    [undefined, 0],
    ["", 0],
    ["  ", 0],
    [" , ,", 0],
    ["185.137.215.163", 1],
    [" 185.137.215.163 , 185.137.215.165 ", 2],
    ["185.137.215.163,", 1],
    ["10.0.0.0/8,192.168.0.0/16", 2],
    ["185.137.215.163/24", 1],
    ["2001:db8::/32,::1", 2],
    ["::ffff:185.137.215.163,0.0.0.0/0,::/0", 3],
  ]) {
    assert.equal(refusalsProblem(value), "", String(value));
    assert.equal(hostRefusals(value).size, size, String(value));
  }
  const said = (entry) => `${SETTING} takes IP addresses and CIDR ranges, separated by commas, such as 192.0.2.7,198.51.100.0/24, and "${entry}" is neither. Correct it, or leave it empty to refuse no more addresses.`;
  for (const entry of ["foo", "localhost", "127.1", "0x7f000001", "1.2.3", "1.2.3.4.5", "1.2.3.4/33", "::1/129", "1.2.3.4/", "/24", "1.2.3.4/-1", "1.2.3.4/+8", "1.2.3.4/ 8", "1.2.3.4/0x8", "1.2.3.4 5.6.7.8", "1.2.3.4;5.6.7.8", "[::1]", "fe80::1%eth0", "300.1.2.3", "01.2.3.4"]) {
    assert.equal(refusalsProblem(entry), said(entry), entry);
    assert.equal(refusalsProblem(`185.137.215.163,${entry}`), said(entry), entry);
    assert.throws(() => hostRefusals(entry), { message: said(entry) });
  }
  const long = `${"1".repeat(80)}`;
  assert.equal(refusalsProblem(long), said(`${"1".repeat(57)}...`));
  // What is no printable ASCII is shown escaped, a line break and a lone
  // surrogate too, so the message stays on its line.
  assert.equal(refusalsProblem("10.0.0.1\nSaved 12 pages, 1.2.3.4"), said("10.0.0.1%0ASaved 12 pages"));
  assert.equal(refusalsProblem("10.0.0.1 ‮x\ud800"), said("10.0.0.1%E2%80%A8%E2%80%AEx%EF%BF%BD"));
  assert.equal(refusalsProblem(`${"é".repeat(70)}`), said(`${"%C3%A9".repeat(57)}...`));
  // A run's rule reads the setting as the run starts.
  await withSetting("not an address", () => assert.rejects(guardFor("https://acme.com/"), { message: said("not an address") }));
});

// What MAKERSMCP_REFUSE_ADDRESSES names is refused for every address the run
// opens, the address given included, whatever the rule would let through:
// a site on this machine given, a name that resolves to it among other
// addresses, and each IPv6 form that holds an IPv4 address it names. The
// words name the setting and the address.
test("the addresses MAKERSMCP_REFUSE_ADDRESSES names are refused wherever they come from, the address given included", () =>
  withNames(
    {
      "public.example": "93.184.215.14",
      "vm.example": "185.137.215.163",
      "mixed.example": ["93.184.215.14", "185.137.215.165"],
      "v6.example": "2a00:1450:4001::1",
      "devbox.example": "10.0.0.7",
    },
    async () => {
      await withSetting("185.137.215.163, 185.137.215.165,2a00:1450::/32", async () => {
        const guard = await guardFor("https://public.example/");
        assert.equal(guard.refused, "");
        for (const [url, why] of [
          ["https://public.example/", ""],
          ["https://vm.example/", here("185.137.215.163")],
          ["http://185.137.215.165/", here("185.137.215.165")],
          ["https://185.137.215.163:443/x", here("185.137.215.163")],
          ["https://mixed.example/", here("185.137.215.165")],
          ["https://v6.example/", here("2a00:1450:4001::1")],
          ["http://[::ffff:185.137.215.163]/", here("::ffff:b989:d7a3")],
          ["http://[::185.137.215.163]/", here("::b989:d7a3")],
          ["http://[::ffff:0:185.137.215.163]/", here("::ffff:0:b989:d7a3")],
          ["http://[2002:b989:d7a3::1]/", here("2002:b989:d7a3::1")],
          ["http://[64:ff9b::185.137.215.165]/", here("64:ff9b::b989:d7a5")],
          // Before the port's rule, and with the scheme, host and port given.
          ["https://vm.example:8443/", here("185.137.215.163")],
        ]) {
          assert.equal(await guard.refuses(url), why, url);
        }
        // The address given on such a host: the run stops over it.
        const given = await guardFor("https://vm.example/app/");
        assert.equal(given.refused, here("185.137.215.163"));
        assert.equal(await given.refuses("https://vm.example/app/"), here("185.137.215.163"));
        assert.equal(refusedError("https://vm.example/app/", given).message, `Could not open https://vm.example/app/: it is ${here("185.137.215.163")}.`);
        // A name that cannot be looked up is refused as such. A name of its
        // own: the run keeps each name's answer for the process, and the
        // test of names that cannot be looked up asks for nowhere.example.
        assert.equal(await guard.refuses("https://nowhere-refused.example/"), UNRESOLVED);
      });
      // A site on this machine or its network given, which the setting names.
      await withSetting("127.0.0.0/8", async () => {
        const local = await guardFor("http://localhost:3000/");
        assert.equal(local.refused, here("127.0.0.1"));
        assert.equal(await local.refuses("http://localhost:3000/pricing"), here("127.0.0.1"));
        assert.equal((await guardFor("http://127.0.0.1:3000/")).refused, here("127.0.0.1"));
      });
      await withSetting("::1", async () => assert.equal((await guardFor("http://app.localhost:3000/")).refused, here("::1")));
      await withSetting("10.0.0.0/8", async () => assert.equal((await guardFor("http://devbox.example:8080/")).refused, here("10.0.0.7")));
      // Empty or missing, it refuses nothing more.
      for (const value of ["", undefined, " , "]) {
        await withSetting(value, async () => {
          const guard = await guardFor("https://vm.example/");
          assert.equal(guard.refused, "");
          assert.equal(await guard.refuses("https://vm.example/x"), "");
          assert.equal(await (await guardFor("http://localhost:3000/")).refuses("http://localhost:3000/x"), "");
        });
      }
    },
  ));

// An entry written as an IPv6 form of an IPv4 address or range, as a log
// shows a client's address (::ffff:185.137.215.163), refuses that IPv4
// address and range too, and every other form of it, as an IPv4 entry does:
// it named only itself, so 185.137.215.163 itself was opened. NAT64's local
// use prefix written with the IPv4 address last is such a form too, where
// 64:ff9b:1::b989:d7a3 named only itself.
test("an entry of MAKERSMCP_REFUSE_ADDRESSES in an IPv6 form of an IPv4 address or range refuses that IPv4 address or range and its other forms", () => {
  const forms = ["185.137.215.163", "::ffff:185.137.215.163", "::185.137.215.163", "::ffff:0:185.137.215.163", "2002:b989:d7a3::", "2002:b989:d7a3:1::5", "64:ff9b::b989:d7a3", "64:ff9b:1::b989:d7a3", "2001:0:b989:d7a3::", "2001:0:4136:e378:8000:63bf:4676:285c"];
  for (const entry of ["::ffff:185.137.215.163", "::ffff:b989:d7a3/128", "::185.137.215.163", "::ffff:0:185.137.215.163", "64:ff9b::185.137.215.163", "64:ff9b:1::185.137.215.163", "64:ff9b:1::b989:d7a3", "64:ff9b:1:fffe::b989:d7a3", "2002:b989:d7a3::/48", "2002:b989:d7a3:1::/64", "::ffff:185.137.215.0/120", "2002:b989:d700::/40"]) {
    const refusals = hostRefusals(entry);
    for (const address of forms) assert.equal(refusals.has(address), true, `${entry} ${address}`);
    assert.equal(refusals.has("185.137.214.163"), false, entry);
  }
  // A range holds the IPv4 range of its bits.
  assert.equal(hostRefusals("::ffff:185.137.215.0/120").has("185.137.215.7"), true);
  assert.equal(hostRefusals("::ffff:185.137.215.0/120").has("185.137.216.7"), false);
  assert.equal(hostRefusals("2002:b989:d700::/40").has("185.137.215.250"), true);
  assert.equal(hostRefusals("2002:b989:d700::/40").has("185.137.216.1"), false);
  // An IPv6 entry of no such form, ::1 and :: among them, holds no IPv4
  // address, nor does a range of such a form shorter than /96, or than /16
  // for 6to4, nor a Teredo entry, which names the IPv6 addresses it covers
  // alone; and with no IPv4 address named, an address of NAT64's local use
  // prefix is refused only as an entry names it.
  for (const entry of ["::1", "::", "2606:4700::/32", "2001:0:b989:d7a3::", "2001::/32", "2002::/15", "::/95", "::ffff:0:0/95", "64:ff9b::/95", "64:ff9b:1::/48"]) {
    for (const address of ["185.137.215.163", "93.184.215.14", "0.0.0.0", "0.0.0.1"]) assert.equal(hostRefusals(entry).has(address), false, `${entry} ${address}`);
    assert.equal(hostRefusals(entry).has("64:ff9b:1:abcd::7f00:1"), entry === "64:ff9b:1::/48", entry);
  }
});

// A Teredo address holds two IPv4 addresses, its server's and, each bit
// turned over, its client's, and NAT64's local use prefix can stand for any
// IPv4 address in a way of its network's choosing, in its last 32 bits as
// RFC 6052 puts it for a /96, in another place for a /48, or by a table of
// its own: an IPv4 entry refuses a Teredo address whose server or client it
// is, and while the setting names an IPv4 address, every address of the
// local use prefix. Both were opened as the user's own local site, the
// address given at 64:ff9b:1::7f00:1 with 127.0.0.1 refused among them.
test("MAKERSMCP_REFUSE_ADDRESSES refuses a Teredo address whose server or client it names, and while it names an IPv4 address every address of NAT64's local use prefix", async () => {
  const refusals = hostRefusals("185.137.215.163,10.20.0.0/16");
  for (const [address, refused] of [
    ["64:ff9b:1::b989:d7a3", true],
    ["64:ff9b:1::185.137.215.163", true],
    // RFC 6052's layout for a /48: 185.137 before the u octet, 215.163 after it.
    ["64:ff9b:1:b989:d7:a300::", true],
    ["64:ff9b:1::a14:5", true],
    ["64:ff9b:1::5db8:d70e", true],
    // A Teredo server, then a client, at 185.137.215.163 and in 10.20.0.0/16.
    ["2001:0:b989:d7a3::", true],
    ["2001:0:4136:e378:8000:63bf:4676:285c", true],
    ["2001:0:a14:5::1", true],
    ["2001:0:4136:e378:8000:63bf:f5eb:fffa", true],
    // Both on the public internet, neither of them named.
    ["2001:0:5db8:d70e::", false],
    ["2001:0:4136:e378:8000:63bf:a247:28f1", false],
    ["2606:4700::1111", false],
  ]) {
    assert.equal(refusals.has(address), refused, address);
  }
  await withSetting("127.0.0.1", async () => {
    for (const address of ["64:ff9b:1::7f00:1", "2001:0:7f00:1::", "2001:0:4136:e378:8000:63bf:80ff:fffe"]) {
      const url = `http://[${address}]:3000/`;
      const guard = await guardFor(url);
      assert.equal(guard.refused, here(address), url);
      assert.equal(await guard.refuses(`${url}app/`), here(address), url);
      assert.equal(refusedError(url, guard).message, `Could not open ${url}: it is ${here(address)}.`);
    }
    // The setting's other forms as before.
    assert.equal((await guardFor("http://[64:ff9b::7f00:1]:3000/")).refused, here("64:ff9b::7f00:1"));
  });
});

// An entry that holds every IPv4 address in an IPv6 form, as a host copies
// a firewall's list of the IPv6 ranges it refuses whole, would refuse them
// all, with a reason that blamed each site's address: it stops a run as a
// value that does not parse does, saying so.
test("an entry of MAKERSMCP_REFUSE_ADDRESSES that holds every IPv4 address in an IPv6 form is refused, saying so", () => {
  const said = (entry) => `${SETTING} takes IP addresses and CIDR ranges, and "${entry}" holds every IPv4 address, each in an IPv6 form, so it would refuse them all. An IPv6 form of an IPv4 address is judged by that address: name the IPv4 addresses to refuse, or leave it empty to refuse no more addresses.`;
  for (const entry of ["64:ff9b::/96", "::ffff:0:0/96", "::ffff:0:0:0/96", "::/96", "2002::/16", "64:ff9b:1::/96", "64:ff9b:1:fffe::/96"]) {
    assert.equal(refusalsProblem(entry), said(entry), entry);
    assert.equal(refusalsProblem(`185.137.215.163,${entry}`), said(entry), entry);
    assert.throws(() => hostRefusals(entry), { message: said(entry) });
  }
  // One bit longer, it holds half of them, as written.
  assert.equal(refusalsProblem("2002::/17"), "");
  assert.equal(hostRefusals("2002::/17").has("93.184.215.14"), true);
  assert.equal(hostRefusals("2002::/17").has("185.137.215.163"), false);
});

// A connection to 0.0.0.0 reaches this machine's 127.0.0.1, and one to ::
// reaches ::1, so a setting that refuses those refuses 0.0.0.0 in each of
// its forms and ::, as the address given, at a page and for a name found
// there, by the shared table (address-cases.json), and names both the
// address and the one it reaches. Judged as written, with 127.0.0.0/8 and
// ::1 refused, the address given at 0.0.0.0, 0, [::ffff:0.0.0.0] or [::],
// and at a name whose answer was 0.0.0.0, was opened, and the program on
// this machine's loopback at that port answered.
test("MAKERSMCP_REFUSE_ADDRESSES that refuses 127.0.0.1 or ::1 refuses 0.0.0.0 and ::, which a connection takes there, in every form and for a name found at one", () =>
  withNames({ "zero.example": "0.0.0.0", "zero6.example": "::", "zeromap.example": "::ffff:0.0.0.0", "zeropage.example": "93.184.215.14" }, async () => {
    const reached = (address, loop) => `at ${address}, where a connection reaches ${loop}, an address ${SETTING} refuses`;
    const lookup = (guard, raw) => new Promise((resolve) => guard.lookupFor(raw)(new URL(raw).hostname, { all: true }, (err, list) => resolve(err || list)));
    for (const [loop, list] of Object.entries(CASES.reachesLoopback)) {
      const other = loop === "::1" ? "127.0.0.1" : "::1";
      for (const address of list) {
        assert.deepEqual([hostRefusals(loop).has(address), hostRefusals(loop).via(address)], [true, loop], address);
        assert.equal(hostRefusals(other).has(address), false, address);
        assert.equal(hostRefusals("185.137.215.163").has(address), false, address);
      }
    }
    // A range that holds 127.0.0.1 does as well; one that names 0.0.0.0
    // names it itself; any other address of 0.0.0.0/8 reaches no program of
    // this machine.
    assert.deepEqual([hostRefusals("127.0.0.0/8").has("0.0.0.0"), hostRefusals("127.0.0.0/8").via("0.0.0.0")], [true, "127.0.0.1"]);
    assert.deepEqual([hostRefusals("0.0.0.0/8").has("0.0.0.0"), hostRefusals("0.0.0.0/8").via("0.0.0.0")], [true, ""]);
    assert.equal(hostRefusals("127.0.0.1").has("0.1.2.3"), false);
    assert.equal(hostRefusals("127.0.0.1").has("::1"), false);
    assert.equal(hostRefusals("::1").has("0.0.0.0"), false);
    await withSetting("127.0.0.0/8,::1", async () => {
      const page = await guardFor("https://zeropage.example/");
      for (const [loop, hosts] of Object.entries(CASES.reachesLoopbackHosts)) {
        for (const host of hosts) {
          const url = `http://${host}:3000/`;
          const guard = await guardFor(url);
          const why = reached(new URL(url).hostname.replace(/^\[|\]$/g, ""), loop);
          assert.equal(guard.refused, why, url);
          assert.equal(refusedError(url, guard).message, `Could not open ${url}: it is ${why}.`);
          assert.equal(await guard.refuses(`${url}app.js`), why, url);
          assert.equal(await page.refuses(url), why, url);
        }
      }
      for (const [host, address, loop] of [["zero.example", "0.0.0.0", "127.0.0.1"], ["zero6.example", "::", "::1"], ["zeromap.example", "::ffff:0.0.0.0", "127.0.0.1"]]) {
        const url = `http://${host}:3000/`;
        const guard = await guardFor(url);
        assert.equal(guard.refused, reached(address, loop), url);
        const answer = await lookup(guard, `${url}robots.txt`);
        assert.deepEqual({ code: answer.code, refused: answer.refused }, { code: "ENOTPUBLIC", refused: `it is ${reached(address, loop)}` }, url);
      }
      // 127.0.0.1 itself, as before.
      assert.equal((await guardFor("http://127.0.0.1:3000/")).refused, here("127.0.0.1"));
    });
    // Unset, 0.0.0.0 given is the user's own, as 127.0.0.1 is.
    await withSetting(undefined, async () => {
      const guard = await guardFor("http://0.0.0.0:3000/");
      assert.deepEqual([guard.local, guard.refused], [true, ""]);
    });
  }));

// A file the kit reads itself is held to the setting too, on the host and
// port given on this machine, whose lookup the run otherwise leaves to the
// system: no request is sent to an address it names.
test("a file the kit reads itself is not read at an address MAKERSMCP_REFUSE_ADDRESSES names, from the address given either", async () => {
  const seen = [];
  const site = http.createServer((req, res) => {
    seen.push(req.url);
    res.end("here");
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  try {
    await withSetting("127.0.0.1", async () => {
      const guard = await guardFor(`${origin}/`);
      assert.equal(guard.refused, here("127.0.0.1"));
      await assert.rejects(getChecked(`${origin}/robots.txt`, { guard }), { refused: `it is ${here("127.0.0.1")}` });
      // A name under localhost too, before any connection: nothing listens
      // on that port, and a request sent there would fail otherwise.
      await assert.rejects(getChecked("http://localhost:9/robots.txt", { guard: await guardFor("http://localhost:9/") }), { refused: `it is ${here("127.0.0.1")}` });
    });
    await withSetting(undefined, async () => {
      const got = await getChecked(`${origin}/robots.txt`, { guard: await guardFor(`${origin}/`) });
      assert.equal(got.body.toString(), "here");
    });
    assert.deepEqual(seen, ["/robots.txt"]);
  } finally {
    site.close();
  }
});

test("a page's version in another language is taken only at a web address", () => {
  const alternates = [
    { lang: "tr", href: "file://127.0.0.1/etc/hostname" },
    { lang: "tr", href: "file://localhost/etc/passwd" },
    { lang: "de", href: "javascript:alert(1)" },
  ];
  assert.equal(alternateFor(alternates, "tr"), null);
  assert.equal(alternateFor(alternates, "de"), null);
  assert.deepEqual(alternateFor([...alternates, { lang: "tr", href: "https://acme.com/tr/" }], "tr"), { lang: "tr", href: "https://acme.com/tr/" });
});

// Nor at an address of more than 8,192 characters, or whose host fits in no
// name DNS can resolve (see alternateFor() in pick.js and hostFits()): the
// browser hands such an address over as it is written, new URL() can take
// seconds to read it, and DNS carries no such name. A name past ASCII that
// fits is taken. Nor does the kit's own GET read such an address (see
// getChecked()), which fails as one that does not parse, with no refusal
// for the notes and before new URL() reads it. Judged by the addresses of
// more than 8,000 characters new URL() is asked to read (see helpers.js
// urlsRead()): none.
test("a page's version in another language, and a file the kit reads, are not taken at a host that fits in no name DNS can resolve", async () => {
  const ideographs = (n) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20992))).join("");
  const far = [
    { lang: "de", href: `https://${ideographs(8_000)}.com/de/` },
    { lang: "de", href: `https://acme.com/${"a".repeat(8_176)}` },
  ];
  const long = (input, base) => input.length > 8_000 || base.length > 8_000;
  assert.equal(far[1].href.length, 8_193);
  assert.equal(alternateFor(far, "de"), null);
  const near = { lang: "de-DE", href: `https://${ideographs(20)}.de/` };
  assert.deepEqual(alternateFor([...far, near], "de"), near);
  const guard = await guardFor("https://acme.com/");
  const checked = await urlsRead(() => getChecked(`https://${ideographs(8_000)}.com/sitemap.xml`, { guard }).then(() => null, (err) => err), long);
  const failed = checked.result;
  assert.equal(failed && failed.message, "its host is longer than DNS allows");
  assert.equal(failed.refused, undefined);
  assert.deepEqual(checked.read, [], "getChecked() had new URL() read an address at a host of 8,000 ideographs");
});

// A name waits its turn for the system's lookup, which runs on libuv's
// threads, at most half of them at once, and its 10 s are counted from when
// its own lookup starts: two names whose DNS gives no answer for 12 s held
// both turns of Node's 4 threads, and a name asked beside them, which the
// system answers at once, ran out of its 10 s while it waited, and was
// refused for the run as one that could not be looked up. Once the run is
// over, a name still waiting for its turn is not asked at all, and fails at
// once: the run's process lived on until the system had been asked each of
// them, in turn, and had given up on them. In a process of its own, with
// UV_THREADPOOL_SIZE at 4, as Node starts, and the system's lookup stood in
// for, slow for the names that start with slow. On a clock of the test's own
// there (node:test's mock timers, moved 100 ms at each turn of the event
// loop while the process waits), so the 12 s of the slow names and the 10 s
// of a lookup take no time, and the names still waiting fail with no time
// gone.
test("a name waits its turn for a lookup, its time counted from when its lookup starts, and none still waiting is asked once the run is over", { timeout: 60_000 }, () => {
  const script = `
const { mock } = require("node:test");
mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
const turn = () => new Promise((done) => setImmediate(done));
const onClock = async (promise) => {
  let end = null;
  promise.then((value) => (end = { value }), (err) => (end = { err }));
  for (let i = 0; !end && i < 2_000; i++) {
    await turn();
    if (!end) mock.timers.tick(100);
  }
  if (!end) throw new Error("still waiting 200 s in on the test's clock");
  if (end.err) throw end.err;
  return end.value;
};
const dns = require("dns");
const asked = [];
dns.lookup = (host, options, callback) => {
  asked.push(host);
  setTimeout(() => callback(null, [{ address: "93.184.215.14", family: 4 }]), host.startsWith("slow") ? 12_000 : 0);
};
const { guardFor, stopLookups } = require(${JSON.stringify(require.resolve("../skills/easyscreenshotkit/scripts/lib/address"))});
(async () => {
  const guard = await onClock(guardFor(""));
  const said = await onClock(Promise.all(["slow1.example", "slow2.example", "fast.example"].map((host) => guard.refuses("http://" + host + "/"))));
  const waits = ["slow3.example", "slow4.example", "after1.example", "after2.example"].map((host) => guard.refuses("http://" + host + "/"));
  await onClock(new Promise((done) => setTimeout(done, 200)));
  const before = asked.slice();
  stopLookups();
  const started = Date.now();
  const after = await onClock(Promise.all(waits.slice(2)));
  process.stdout.write(JSON.stringify({ said, after, ms: Date.now() - started, before, asked }));
  process.exit(0);
})();
`;
  const run = spawnSync(process.execPath, ["-e", script], { encoding: "utf8", timeout: 50_000, env: { ...process.env, UV_THREADPOOL_SIZE: "4" } });
  assert.equal(run.status, 0, run.stderr);
  const { said, after, ms, before, asked } = JSON.parse(run.stdout);
  assert.deepEqual(said, [UNRESOLVED, UNRESOLVED, ""]);
  assert.deepEqual(after, [UNRESOLVED, UNRESOLVED]);
  assert.equal(ms, 0, `the names still waiting took ${ms} ms of the test's clock`);
  assert.deepEqual(before, ["slow1.example", "slow2.example", "fast.example", "slow3.example", "slow4.example"]);
  assert.deepEqual(asked, before);
});

// On a machine that reaches the web only through a proxy that a setting
// names, as a server or a CI runner can, the kit's browser and its own
// requests connect to each site themselves and reach none: a run that
// cannot reach the address given says so then, naming the setting and not
// its value, which can hold a password, where it gave only the browser's
// words for a connection that failed. An address of this machine or of a
// private network by its form, as a server under development that is not
// running, gets no such word, and nor does another address than the one
// given, as the manifest a page links.
// Once a run has saved, a name it asks for the first time is not looked up
// (see stopLookups()), and gives no answer at once, so the run's process
// waits for no lookup of it: in a process of its own, as the stop holds for
// the process's life, on a clock of the test's own there that nothing moves
// (node:test's mock timers), so the answer comes with no wait at all, and a
// wait on a timer would leave it with none.
test("a name first asked once the run has stopped its lookups is not looked up", () => {
  const script = `require("node:test").mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
const dns = require("dns");
const asked = [];
const lookup = dns.lookup;
dns.lookup = (host, ...rest) => { asked.push(host); return lookup(host, ...rest); };
const address = require(${JSON.stringify(require.resolve("../skills/easyscreenshotkit/scripts/lib/address"))});
address.stopLookups();
const started = Date.now();
address.guardFor("https://after-the-stop.example/").then((guard) => process.stdout.write(JSON.stringify({ unresolved: guard.unresolved, asked, ms: Date.now() - started })));`;
  const run = spawnSync(process.execPath, ["-e", script], { encoding: "utf8", timeout: 30_000 });
  let told = null;
  try {
    told = JSON.parse(run.stdout);
  } catch {
    assert.fail(`the lookup gave nothing: ${run.stdout}${run.stderr}`);
  }
  assert.deepEqual({ unresolved: told.unresolved, asked: told.asked }, { unresolved: "no answer in 10 s", asked: [] });
  assert.equal(told.ms, 0, `${told.ms} ms of the test's clock`);
});

// A name whose DNS gives no answer is let go after 10 s, while the system
// still looks it up on one of libuv's threads, and Node.js ends no process
// before those are done, not by process.exit() either: a run that had said
// its last words went on until the system gave up. The thread is held here
// by a named pipe opened for reading that nobody writes to, for good.
const HELD = `const fs = require("fs");
const dns = require("dns");
const { lookup } = dns;
dns.lookup = (host, options, done) => host === "dead.example" ? void fs.open(process.env.HELD_PIPE, "r", () => done(new Error("the pipe was opened"))) : lookup(host, options, done);
const timer = globalThis.setTimeout;
globalThis.setTimeout = (run, ms, ...rest) => timer(run, ms === 10_000 ? 100 : ms, ...rest);
`;
const holds = { skip: process.platform === "win32" ? "Windows has no execve()" : typeof process.execve !== "function" && "Node.js before 22.15 has no execve()" };

function heldFolder() {
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-held-"));
  const preload = path.join(root, "held.js");
  fs.writeFileSync(preload, HELD);
  const pipe = path.join(root, "pipe");
  assert.equal(spawnSync("mkfifo", [pipe]).status, 0);
  // The browser and ffmpeg a run looks for before it looks up a name: none of
  // these runs comes as far as to start either, so both are a stand-in, and
  // the tests need neither.
  const tool = path.join(root, "tool");
  fs.writeFileSync(tool, "#!/bin/sh\necho 'ffmpeg version 8.0'\necho ' V....D libx264 H.264'\n", { mode: 0o755 });
  return { root, preload, env: { ...process.env, HELD_PIPE: pipe, CHROME_PATH: tool, FFMPEG_PATH: tool } };
}

test("a run that could not look up the name of the address given ends once it has said so, by its own exit code, while the system still looks for the name", holds, () => {
  const { root, preload, env } = heldFolder();
  try {
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    for (const command of [[], ["demo"]]) {
      const run = spawnSync(process.execPath, ["--require", preload, cli, ...command, "https://dead.example/", "--out", path.join(root, "kit"), "--json"], { env, encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL" });
      assert.deepEqual([run.status, run.signal], [1, null], run.stderr);
      assert.match(run.stderr, /dead\.example/);
      assert.equal(JSON.parse(run.stdout).ok, false);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a run that is over ends while the system still looks up a name, once all it wrote is taken, by a slow reader as well, and leaves the pipe it wrote to as it found it", holds, async () => {
  const { root, preload, env } = heldFolder();
  try {
    const script = path.join(root, "run.js");
    fs.writeFileSync(script, `const { guardFor, stopLookups, endPastLookups } = require(${JSON.stringify(require.resolve("../skills/easyscreenshotkit/scripts/lib/address"))});
process.on("exit", () => fs.writeSync(2, "the run's own end\\n"));
const fs = require("fs");
guardFor("https://dead.example/").then(({ unresolved }) => {
  stopLookups();
  process.stdout.write("x".repeat(1_000_000) + "\\n" + unresolved + "\\n");
  process.exitCode = Number(process.argv[2]);
  endPastLookups();
});
`);
    for (const code of [0, 1]) {
      const child = spawn(process.execPath, ["--require", preload, script, String(code)], { env, stdio: ["ignore", "pipe", "pipe"] });
      const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
      let [stdout, stderr] = ["", ""];
      child.stderr.on("data", (data) => (stderr += data));
      // Nothing is read for a second, which more than fills the pipe.
      await new Promise((resolve) => setTimeout(resolve, 1000));
      child.stdout.on("data", (data) => (stdout += data));
      const ended = await new Promise((resolve) => child.on("close", (...how) => resolve(how)));
      clearTimeout(timer);
      assert.deepEqual([ended, stdout.length, stdout.slice(-19), stderr], [[code, null], 1_000_019, "x\nno answer in 10 s\n".slice(-19), "the run's own end\n"]);
    }
    if (process.platform !== "linux") return;
    const shell = spawnSync("sh", ["-c", '("$0" --require "$1" "$2" 0 >&3; cat /proc/self/fdinfo/3 >&2) 3>&1 | cat | wc -c', process.execPath, preload, script], { env, encoding: "utf8", timeout: 60_000 });
    assert.equal(shell.stdout.trim(), "1000019", shell.stderr);
    const [, flags] = /flags:\s*(\d+)/.exec(shell.stderr);
    assert.equal(parseInt(flags, 8) & fs.constants.O_NONBLOCK, 0, shell.stderr);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Node.js's permission model lets a process start no program: the shell the
// process would hand its place to is refused with an error, which stood
// after the run's own words as a stack trace. The process waits then, here
// until its next listener opens the pipe that holds the thread.
test("a run that is over where Node.js lets it start no program waits as before, with no word on it", holds, () => {
  const { root, preload, env } = heldFolder();
  try {
    const script = path.join(root, "run.js");
    fs.writeFileSync(script, `const { guardFor, stopLookups, endPastLookups } = require(${JSON.stringify(require.resolve("../skills/easyscreenshotkit/scripts/lib/address"))});
const fs = require("fs");
guardFor("https://dead.example/").then(({ unresolved }) => {
  stopLookups();
  process.stdout.write(unresolved + "\\n");
  process.exitCode = 1;
  endPastLookups();
  process.on("exit", () => fs.openSync(process.env.HELD_PIPE, "w"));
});
`);
    const run = spawnSync(process.execPath, ["--permission", "--allow-fs-read=*", "--allow-fs-write=*", "--require", preload, script], { env, encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
    assert.deepEqual([run.status, run.signal, run.stdout], [1, null, "no answer in 10 s\n"], run.stderr);
    assert.doesNotMatch(run.stderr, /Error|^\s+at /m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The first process of a container is not ended by the signal it sends
// itself once it has said that it was stopped (see stopOnSignals() in
// outdir.js), so it ends by its exit code, which waited for the name the
// system still looked up. process.kill() does nothing here, as there.
test("a run stopped where its own signal does not end it, as the first process of a container, ends while the system still looks up a name", holds, async () => {
  const { root, env } = heldFolder();
  try {
    const preload = path.join(root, "first.js");
    fs.writeFileSync(preload, `const fs = require("fs");
const dns = require("dns");
dns.lookup = () => {
  fs.open(process.env.HELD_PIPE, "r", () => {});
  fs.writeSync(2, "looked up\\n");
};
process.kill = () => true;
`);
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const child = spawn(process.execPath, ["--require", preload, cli, "https://dead.example/", "--out", path.join(root, "kit")], { env, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    let timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.stderr.on("data", (data) => {
      const asked = stderr.includes("looked up");
      stderr += data;
      if (asked || !stderr.includes("looked up")) return;
      child.kill("SIGTERM");
      clearTimeout(timer);
      timer = setTimeout(() => child.kill("SIGKILL"), 9_000);
    });
    const ended = await new Promise((resolve) => child.on("close", (...how) => resolve(how)));
    clearTimeout(timer);
    assert.deepEqual(ended, [143, null], stderr);
    assert.match(stderr, /stopped\. Nothing was saved\./);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a run that cannot reach the address given says that the kit does not use the proxy a setting names", () => {
  const names = ["https_proxy", "HTTPS_PROXY", "http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const word = (name) => ` easyscreenshotkit does not use the proxy ${name} names: its browser and its own requests connect to each site themselves, so on a network that reaches the web only through that proxy, it reaches no site.`;
  const failed = [
    "Could not open https://acme.com/: net::ERR_CONNECTION_TIMED_OUT.",
    "Could not open https://acme.com/: net::ERR_TUNNEL_CONNECTION_FAILED.",
    "Could not open https://acme.com/pricing: it is on a host whose name could not be looked up (the name servers did not answer).",
    "Could not open https://acme.com/: no answer in 60 s. The site may be down or slow, or the machine too busy: try again.",
    "Could not read https://acme.com/manifest.json: ECONNREFUSED",
    "Could not read https://acme.com/: acme.com was not found",
  ];
  const kept = [
    "Could not open http://127.0.0.1:3000/: net::ERR_CONNECTION_REFUSED.",
    "Could not open http://localhost:3000/: net::ERR_CONNECTION_REFUSED.",
    "Could not open http://192.168.1.20/: net::ERR_ADDRESS_UNREACHABLE.",
    // A name of the machine's networks by its form, as a device of the
    // user's network or an intranet's host, which a network's proxy
    // settings send past the proxy.
    "Could not open http://octopi.local/: net::ERR_CONNECTION_REFUSED.",
    "Could not open http://intranet/wiki: net::ERR_CONNECTION_TIMED_OUT.",
    "Could not open https://nas:8443/: it is on a host whose name could not be looked up (no such name).",
    "Could not read https://acme.com/manifest.json, the manifest https://acme.com/ links: ECONNREFUSED",
    "Could not open https://acme.com/: net::ERR_CERT_AUTHORITY_INVALID.",
    "Could not open https://acme.com/: it is at 185.137.215.163, an address MAKERSMCP_REFUSE_ADDRESSES refuses.",
  ];
  try {
    for (const name of names) delete process.env[name];
    for (const message of [...failed, ...kept]) assert.equal(throughNoProxy(message), message, message);
    process.env.HTTPS_PROXY = "http://user:secret@proxy.example:3128";
    for (const message of failed) assert.equal(throughNoProxy(message), `${message}${/[.]$/.test(message) ? "" : "."}${word("HTTPS_PROXY")}`, message);
    for (const message of kept) assert.equal(throughNoProxy(message), message, message);
    delete process.env.HTTPS_PROXY;
    // The README says which addresses get no such word.
    const readme = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "README.md"), "utf8");
    assert.match(readme, /naming the setting and not its value, unless that address is the machine's or a private network's by its form, as `localhost:3000`, `192\.168\.1\.20` or a name under `\.local` or of one label\./);
    // Each of the six settings, set alone, is named.
    for (const name of names) {
      process.env[name] = "socks5://127.0.0.1:1080";
      assert.equal(throughNoProxy(failed[0]), `${failed[0]}${/[.]$/.test(failed[0]) ? "" : "."}${word(name)}`, name);
      delete process.env[name];
    }
  } finally {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
});

// The words name an address by its first 200 characters (see openOnce() in
// chrome.js), so a run and a demo hand throughNoProxy() the address given,
// or the one the demo's first step visited, and where the address the words
// name is its start, or is cut inside a host and port it starts with,
// whatever scheme and user part either has, the host is read from the
// address given, as the kit reads one, https:// where it names no scheme
// (see wholeOf() in address.js). Read from the words, a name under
// localhost or .local of labels of 60, 60, 60 and 50 characters, which DNS
// allows, lost its end and was taken for a public name: the word came, and
// it still came where a run of more than one page or a tour opened the home
// page, which has no user part, of such a name given with one. A public
// name whose first 200 characters end in .local was taken for a name of the
// user's network: none came. The words' own address counts where it is not
// the start of the address given and its host is not either.
test("the word on a proxy setting reads the host of the address given where the words name it by its first 200 characters", () => {
  const { shownAddress } = require("../skills/easyscreenshotkit/scripts/lib/address");
  const names = ["https_proxy", "HTTPS_PROXY", "http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const word = " easyscreenshotkit does not use the proxy HTTPS_PROXY names: its browser and its own requests connect to each site themselves, so on a network that reaches the web only through that proxy, it reaches no site.";
  const labels = `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(50)}`;
  // The address the words name, by its first 200 characters.
  const failed = (url) => `Could not open ${shownAddress(url)}: net::ERR_CONNECTION_REFUSED.`;
  // 183 characters of labels, then 10 more: the first 200 of the address
  // end in .local.
  const nearLocal = `http://${labels.slice(0, 183)}xxxx.localcdn.example/`;
  assert.equal(shownAddress(nearLocal), `http://${labels.slice(0, 183)}xxxx.local`);
  try {
    for (const name of names) delete process.env[name];
    process.env.HTTPS_PROXY = "http://user:secret@proxy.example:3128";
    // [the address given, the address the words name, whether the word comes]
    for (const [given, named, told] of [
      [`http://${labels}.localhost:3000/`, `http://${labels}.localhost:3000/`, false],
      [`${labels}.localhost:3000`, `https://${labels}.localhost:3000/`, false],
      [`HTTP://${labels.toUpperCase()}.LOCALHOST:3000/docs`, `http://${labels}.localhost:3000/docs`, false],
      [`http://${labels}.local/`, `http://${labels}.local/`, false],
      // A first visit of a demo on the host given, at another path.
      [`http://${labels}.localhost:3000/`, `http://${labels}.localhost:3000/pricing`, false],
      // A user name of 240 characters, inside which the words are cut.
      [`http://${"token.".repeat(40)}:pw@localhost:3000/`, `http://${"token.".repeat(40)}:pw@localhost:3000/`, false],
      // The home page of an address given with a user part, which a run of
      // more than one page and a tour open first (see homeOf() in pick.js).
      [`http://user:pw@${labels}.localhost:3000/`, `http://${labels}.localhost:3000/`, false],
      // Another scheme on the host and port given, and a user part in the
      // words that the address given has not.
      [`http://${labels}.localhost:3000/`, `https://${labels}.localhost:3000/`, false],
      [`${labels}.localhost:3000`, `http://user:pw@${labels}.localhost:3000/`, false],
      [nearLocal, nearLocal, true],
      [`http://${labels}.example/`, `http://${labels}.example/`, true],
      // Not the start of the address given: the words' own address.
      [`http://${labels}.localhost:3000/`, "https://acme.com/", true],
      ["https://acme.com/", "http://localhost:3000/", false],
      // Named whole, at a host that the host given starts with: the words'
      // own address, as a host is cut only where no slash follows it.
      ["http://acme.com.localhost:3000/", "https://acme.com/", true],
      // Cut inside a host the address given does not start with: the words'
      // own address, with a user part in either or none.
      [`http://${labels}.localhost:3000/`, `http://x${labels}.example/`, true],
      [`http://user:pw@${labels}.localhost:3000/`, `https://user:pw@x${labels}.example/`, true],
    ]) {
      const message = failed(named);
      assert.equal(throughNoProxy(message, given), told ? `${message}${word}` : message, `${given.slice(0, 40)} ${named.slice(-30)}`);
    }
  } finally {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
});

// The run's lookup keeps the answers of the last RECORDS_MOST names it was
// asked, a name asked again counting as asked then, and lets the oldest go
// (see addressesOf() in address.js); the name of the address given it keeps
// for the whole run, as how the run takes that host was judged by its first
// answer (see guardFor()). It kept every name it was asked until the process
// ended, about 1.2 KB a name: a demo whose page fetched distinct names 32 at
// once held 595.5 MB of them after 300 s on Chrome 155. A name it let go is
// looked up anew, and the answer it then gets is judged as every answer is
// (see lookupFor()). In a process of its own, with the system's lookup
// stood in, each call counted: the name given, then RECORDS_MOST plus 1,000
// distinct names of 249 characters, each not found, then the last of them
// and the oldest still kept (neither asked again), the first (asked again,
// which lets the oldest go: the one asked again a moment before stays), and
// the name given (not asked again).
test("the run's lookup keeps the answers of its last RECORDS_MOST names and of the name given, and asks a name it let go anew", { timeout: 60_000 }, () => {
  const script = `
const dns = require("dns");
const asked = new Map();
dns.lookup = (host, options, callback) => {
  if (typeof options === "function") [options, callback] = [{}, options];
  asked.set(host, (asked.get(host) || 0) + 1);
  if (host === "given.example") return process.nextTick(callback, null, [{ address: "93.184.215.14", family: 4 }]);
  process.nextTick(callback, Object.assign(new Error("getaddrinfo ENOTFOUND " + host), { code: "ENOTFOUND", hostname: host }));
};
const { guardFor, RECORDS_MOST, UNRESOLVED } = require(${JSON.stringify(require.resolve("../skills/easyscreenshotkit/scripts/lib/address"))});
const name = (i) => "n" + String(i).padStart(6, "0") + "a".repeat(56) + "." + "b".repeat(63) + "." + "c".repeat(63) + "." + "d".repeat(53) + ".com";
const calls = () => [...asked.values()].reduce((sum, n) => sum + n, 0);
(async () => {
  const guard = await guardFor("https://given.example/");
  const n = RECORDS_MOST + 1_000;
  const said = new Set();
  for (let i = 0; i < n; i++) said.add(await guard.refuses("https://" + name(i) + "/"));
  const all = calls();
  // The oldest name still kept, the name given taking one of the places.
  const oldest = n - RECORDS_MOST + 1;
  await guard.refuses("https://" + name(n - 1) + "/");
  await guard.refuses("https://" + name(oldest) + "/");
  const kept = calls();
  await guard.refuses("https://" + name(0) + "/");
  const first = calls();
  await guard.refuses("https://" + name(oldest) + "/");
  const moved = calls();
  const given = await guard.refuses("https://given.example/pricing");
  process.stdout.write(JSON.stringify({ length: name(0).length, n, said: [...said], unresolved: UNRESOLVED, all, kept, first, moved, given, end: calls(), counts: [asked.get("given.example"), asked.get(name(0)), asked.get(name(oldest)), asked.get(name(n - 1))] }));
})();
`;
  const run = spawnSync(process.execPath, ["-e", script], { encoding: "utf8", timeout: 50_000, killSignal: "SIGKILL" });
  assert.equal(run.signal, null, "the lookups gave no answer within 50 s");
  assert.equal(run.status, 0, run.stderr);
  const told = JSON.parse(run.stdout);
  assert.equal(told.length, 249);
  assert.deepEqual(told.said, [told.unresolved]);
  assert.equal(told.all, 1 + told.n, "each name asked once on its way in");
  assert.equal(told.kept, told.all, "the last name and the oldest still kept were asked again");
  assert.equal(told.first, told.all + 1, "the first name, let go, was not asked anew");
  assert.equal(told.moved, told.first, "the name asked again a moment before was let go in place of the oldest");
  assert.equal(told.given, "");
  assert.equal(told.end, told.first, "the name given was asked again");
  assert.deepEqual(told.counts, [1, 2, 1, 1]);
});

// A file the kit reads itself whose server sends it on to an address the run
// does not open names that address by its first 200 characters (see
// shownAddress() in address.js), as a page's notes and the run's words name
// an address a site gave: a Location of 10,000 characters is named so, and
// the address it led to is kept whole where it is compared (at).
test("a redirect to an address the run does not open is named by its first 200 characters", async () => {
  const far = `http://10.0.0.1:8080/${"a".repeat(10_000)}`;
  const site = http.createServer((req, res) => res.writeHead(302, { Location: far }).end());
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  try {
    const guard = await guardFor(`${origin}/`);
    await assert.rejects(getChecked(`${origin}/away`, { guard }), { refused: `it leads to ${far.slice(0, 200)}, which is ${NOT_GIVEN}`, at: far });
  } finally {
    site.close();
  }
});

// Every word the kit builds from an address a site gave or led a page to
// names it by its first 200 characters through the one helper for it (see
// shownAddress() in address.js), which cuts no character past U+FFFF in
// two, as README says where it lists those places. Here each place the end
// run's sweep moved to that helper or found naming such an address whole,
// with an address of 10,000 characters whose 200th character is the first
// half of an emoji, or the longest a place can be given: a host of 253
// characters, a name as long as DNS takes, where a place names the host a
// page landed on, and a link of 8,000 where it is a link's, as the kit
// reads no link longer than LONG_LINK (8,192, see pick.js). The places:
// the notes of a page (shots.js) and of a demo (demo.js) on the pages,
// frames, windows and downloads it tried and the requests a demo stopped,
// on what the proxy did not pass on, on its lost files and pictures, and
// the page that lost them; what the watch of a page's files keeps for
// those notes (page.js) and what the proxy's notes take of a host (proxy.js);
// a step's label and steps.json (demo.js); the reason a picked link's page
// gives (pick.js) and a page redirected to another site's (shots.js); a
// tour's first label (tour.js) and its link in a step's words (record.js),
// and the words a demo stops in where its page sends itself to an address
// the browser could not open (record.js, replacedAsReady()); and what
// --pwa-check names a screenshot and a host not found by (pwa.js). A place
// whose words held the address whole, or the half of the emoji left by a
// plain slice, fails here.
test("every word built from an address of 10,000 characters names it by its first 200, of whole characters", { timeout: 30_000 }, async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const lib = "../skills/easyscreenshotkit/scripts/lib";
  const { shownAddress } = require(`${lib}/address`);
  const shots = require(`${lib}/shots`);
  const demo = require(`${lib}/demo`);
  const { watchFiles } = require(`${lib}/page`);
  const { siteOf } = require(`${lib}/proxy`);
  const { checkScreenshots, cutManifest, reasonOf } = require(`${lib}/pwa`);
  const { Recorder, describe } = require(`${lib}/record`);
  const { rankLinks } = require(`${lib}/pick`);
  const { tourSteps, SECTIONS } = require(`${lib}/tour`);
  const { setTimeLimit, timeLeft } = require(`${lib}/time`);
  const site = "https://acme.example/";
  const long = `${site}${"a".repeat(199 - site.length)}\u{1F600}${"b".repeat(10_000 - 201)}`;
  const head = long.slice(0, 199);
  const host = [63, 63, 63, 61].map((n, i) => String.fromCharCode(97 + i).repeat(n)).join(".");
  assert.deepEqual([long.length, shownAddress(long), host.length], [10_000, head, 253]);
  // A lone half of a character past U+FFFF.
  const half = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  // words name whole by its cut, times times, with mark after it, and hold
  // nothing of whole past the cut, nor half a character.
  const holds = (name, words, { whole = long, times = 1, mark = "" } = {}) => {
    const shown = shownAddress(whole);
    const text = String(words);
    assert.equal(text.split(`${shown}${mark}`).length - 1, times, `${name}: ${text.slice(0, 300)}`);
    assert.ok(!text.includes(whole.slice(0, shown.length + 1)), `${name} names more than the cut`);
    assert.ok(!half.test(text), `${name} cuts a character in two`);
    assert.ok(text.length <= times * shown.length + 200, `${name} has ${text.length} characters`);
  };
  const why = "not on the public internet";
  for (const [name, words] of [
    ["a page's move", shots.barredNote({ url: long, why, main: true })],
    ["a window", shots.barredNote({ url: long, why, window: true })],
    ["a frame", shots.barredNote({ url: long, why })],
    ["a download", shots.downloadNotes([long])[0]],
    ["a request the proxy did not pass on", shots.unreachedNotes([{ url: long, why }])[0]],
    ["a lost script", shots.fileNotes([{ url: long, kind: "script", error: "net::ERR_FAILED" }])[0]],
    ["a lost picture", shots.pictureNotes([{ url: long, error: "net::ERR_CONNECTION_CLOSED" }])[0]],
  ]) holds(`a page's note on ${name}`, words);
  const told = demo.refusalNotes({
    refused: [long],
    barred: [{ url: long, why, kind: "page" }],
    stopped: [long],
    unreached: [{ url: long, why }],
    lost: [{ url: long, kind: "script", error: "net::ERR_FAILED", page: long }],
    pictures: [{ url: long, error: "net::ERR_CONNECTION_CLOSED", page: long }],
  });
  assert.equal(told.length, 6);
  told.forEach((words, i) => holds(`a demo's note ${i + 1}`, words, { times: i < 4 ? 1 : 2 }));
  // The watch of a page's files keeps the address of a file and of its page
  // cut so, and the notes name both from what it keeps.
  const listeners = new Map();
  const tab = { targetId: "main", on: (method, listener) => listeners.set(method, [...(listeners.get(method) || []), listener]) };
  const tell = (method, params) => (listeners.get(method) || []).forEach((listener) => listener(params));
  const files = watchFiles(tab);
  tell("Page.frameNavigated", { frame: { id: "main", url: long, loaderId: "L" } });
  tell("Network.requestWillBeSent", { requestId: "r1", frameId: "main", type: "Script", request: { url: long } });
  tell("Network.loadingFailed", { requestId: "r1", errorText: "net::ERR_FAILED", canceled: false });
  const kept = files.lost();
  assert.deepEqual(kept.map((one) => [one.url, one.page]), [[head, head]]);
  // A page asked at that address that moved on to one the browser could not
  // open, as a run's later window opens the address its first landed on.
  const failedMove = shots.watchFailedMoves(tab, long);
  tell("Page.frameNavigated", { frame: { id: "main", loaderId: "E", url: "chrome-error://chromewebdata/", unreachableUrl: long } });
  holds("the words for a page that moved on to an address the browser could not open", failedMove().message, { times: 2 });
  holds("the reason a window gives for it", failedMove().reason);
  holds("a page's note on a script the watch kept", shots.fileNotes(shots.lostFiles(tab, kept))[0]);
  holds("a demo's note on a script the watch kept", demo.refusalNotes({ lost: shots.lostFiles(tab, kept) })[0], { times: 2 });
  // The proxy's notes take the scheme, host and port of a request, here a
  // host of 10,000 characters, which DNS cannot hold and a page can ask for.
  holds("the proxy's note on a host", siteOf(`http://${"h".repeat(10_000)}:8080/x`).shown, { whole: `http://${"h".repeat(10_000)}:8080` });
  // A step's label, and steps.json, for a steps file's visit.
  holds("a visit's label", demo.what({ action: "visit", url: long }));
  const [entry] = demo.stepEntries([{ n: 1, step: { action: "visit", url: long }, url: long, start: 0, end: 1 }], { fps: 30, toVideo: () => [0, 0] });
  for (const key of ["label", "url", "page"]) holds(`steps.json's ${key}`, entry[key]);
  // The reason a picked link's page gives, and a page that a redirect sent
  // to a host of another site.
  const link = `/pricing/${"p".repeat(8_000 - `${site}pricing/`.length)}`;
  const { candidates } = await rankLinks([{ href: link, text: "", where: "header" }], [], { home: site });
  assert.equal(candidates.length, 1);
  holds("a picked link's reason", candidates[0].why, { whole: link });
  const landed = `https://${host}/${"r".repeat(10_000 - host.length - 9)}`;
  holds("a page redirected to another site", shots.rejectAtOnce({ asked: `${site}x`, nav: { status: 200, url: landed }, info: {} }, { sites: ["acme.example"], homeKey: "" }), { whole: host });
  // A tour's first label, for a home page on that host, and a tour's link
  // to a page in a step's words.
  const left = timeLeft();
  setTimeLimit(300_000);
  try {
    const recorder = { viewport: { width: 1600, height: 900 }, factor: 1, eval: async (expression) => (expression === SECTIONS ? { max: 900, tops: [] } : 0), locate: async () => null, scrollState: async () => ({ y: 0 }) };
    const steps = [];
    for await (const step of tourSteps(recorder, [{ url: landed, kind: "home" }])) steps.push(step);
    holds("a tour's first label", steps[0].label, { whole: host });
  } finally {
    setTimeLimit(Math.max(0, left));
  }
  holds("a tour's link in a step's words", describe({ href: long }));
  // --pwa-check: a screenshot named by its src, and a host not found, each
  // with ... after what was cut.
  const report = checkScreenshots([{ src: long, sizes: "1920x1080", type: "image/png", form_factor: "wide", label: "Home" }], [{ error: "answered 404" }]);
  const line = report.problems.find((text) => text.includes("could not be loaded")) || "";
  holds("--pwa-check's line on a screenshot", line, { mark: "..." });
  holds("--pwa-check's cut", cutManifest(long), { mark: "..." });
  holds("--pwa-check's host not found", reasonOf({ code: "ENOTFOUND", hostname: host }), { whole: host, mark: "..." });
  // A page made ready that sends itself on to an address the browser could
  // not open, at the last depth (see replacedAsReady() in record.js), as the
  // stand-in of shots-recording.test.js has it with a short address.
  const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "esk-words-"));
  try {
    const ready = new Recorder({ gone: () => false }, { dir, base: site });
    ready.tab = { send: async () => ({}) };
    Object.assign(ready, { url: `${site}a`, replaced: 0 });
    ready.readyAt = async () => {
      setTimeout(() => {
        ready.navAt = ready.navAt || Date.now();
        ready.onDocument({ type: "Navigation", frame: { id: "main", url: "chrome-error://chromewebdata/", unreachableUrl: long, loaderId: "E1" } });
      }, 40);
      throw Object.assign(new Error("Not attached to an active page"), { answered: true });
    };
    let said = "";
    await ready.ready(2).catch((err) => {
      said = err.message;
    });
    holds("the words a demo stops in at an error page", said);
    assert.equal(said, `${head} could not be opened.`);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 60));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
