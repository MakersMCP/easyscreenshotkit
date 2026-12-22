"use strict";

// The run's own proxy, the browser's one way to the network (see proxy.js):
// what it passes on and what it refuses, asked directly, and in a real
// headless browser (skipped when none is installed) every request the
// browser makes on its own, each reaching nothing but the proxy's refusal.

const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const dns = require("node:dns");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");
const test = require("node:test");
const { startProxy, dialer, closing, keyOf, AUTHORITY_MOST, RECORDS_MOST, SHOWN_MOST, TAKEN_MOST, NO_RULE } = require("../skills/easyscreenshotkit/scripts/lib/proxy");
const { findChrome, launch, openTab, closeTab, navigate, sendInput, roomIn, proxySaid, watchProxy, keepUnreached, URL_KEPT, BARRED, UNREACHED } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor, NOT_GIVEN, NOT_PUBLIC, KEPT_OUT, UNRESOLVED } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { takeShots, unreachedNotes } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { refusalNotes } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { pickPages } = require("../skills/easyscreenshotkit/scripts/lib/tour");
const { setTimeLimit, sleep } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { serve, tempProblem, missingOnCi, sh, reachAt, pngOf } = require("./helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

const noTemp = tempProblem();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp;
const openssl = spawnSync("openssl", ["version"], { encoding: "utf8" });
const noOpenssl = (openssl.error || openssl.status !== 0) && "no openssl to make the test's certificates";
const DESKTOP = { width: 1200, height: 800, scale: 1, mobile: false, touch: false, agent: "desktop" };
const tempDir = () => fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-proxy-"));
const html = { "Content-Type": "text/html; charset=utf-8" };

// A connection the proxy dials, refused at once, as one to a closed port is.
function refused(options) {
  const socket = new net.Socket();
  process.nextTick(() => socket.destroy(Object.assign(new Error(`connect ECONNREFUSED ${options.host}:${options.port}`), { code: "ECONNREFUSED" })));
  return socket;
}

// Every connection the proxy dials to a port refused so: a test that closed
// a server of its own and counted on its port staying closed got the answer
// of a program that another test or job of the machine had started on it
// meanwhile. restore() puts the dialer back.
function refusing(port) {
  const before = dialer.connect;
  dialer.connect = (options) => (Number(options.port) === Number(port) ? refused(options) : before(options));
  return { restore: () => (dialer.connect = before) };
}

// A server that counts every connection made to it and what came first on
// each: what a test's request must never reach.
async function trap() {
  const seen = [];
  const server = net.createServer((socket) => {
    seen.push("connection");
    socket.on("error", () => {});
    socket.once("data", (data) => seen.push(String(data).split("\r\n")[0]));
    setTimeout(() => socket.destroy(), 200);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { seen, port: server.address().port, close: () => server.close() };
}

// Names that resolve here as a DNS server answers them, for the run's rule,
// each an address; asked: how many times each was asked for.
async function withNames(answers, body) {
  const lookup = dns.lookup;
  const asked = new Map();
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    if (answers[host] === undefined) return lookup(host, options, callback);
    asked.set(host, (asked.get(host) || 0) + 1);
    process.nextTick(callback, null, options && options.all ? [{ address: answers[host], family: 4 }] : answers[host], 4);
  };
  try {
    return await body(asked);
  } finally {
    dns.lookup = lookup;
  }
}

// A request to the proxy as a browser writes one, its address whole: the
// status, headers and body of the answer.
function askProxy(port, target, { headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "GET", path: target, headers: { Host: new URL(target).host, ...headers }, maxHeaderSize: 64 * 1024 }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

// A request to the proxy that gets no answer, as the proxy closes its
// connection for one it does not pass on: the system's code for that, or
// the status of an answer that came.
const unanswered = (port, target) => askProxy(port, target).then((res) => `answered ${res.status}`, (err) => err.code);

// A tunnel asked of the proxy, as CONNECT host:port: the status line it
// answered with, and the socket, open when the tunnel was made.
function tunnel(port, authority) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`));
    let got = Buffer.alloc(0);
    const onData = (data) => {
      got = Buffer.concat([got, data]);
      const end = got.indexOf("\r\n\r\n");
      if (end < 0) return;
      socket.off("data", onData);
      resolve({ status: got.subarray(0, got.indexOf("\r\n")).toString(), socket });
    };
    socket.on("data", onData);
    socket.on("error", reject);
    socket.on("close", () => resolve({ status: got.toString().split("\r\n")[0] || "closed", socket }));
  });
}

// What a site of this machine given as the address sees through the proxy,
// and what the proxy refuses: another port of the machine, a request that
// is no proxy's, one that asks to switch protocols, and a tunnel to a host
// and port written otherwise than CONNECT writes them. The site gets the
// request as the browser wrote it, with the headers of the browser's
// connection to the proxy left out and the host its address names.
test("the proxy passes on what the run's rule opens, and the rest gets no answer or a 403 and a record", async () => {
  const asked = [];
  const site = await serve((req, res) => {
    asked.push({ url: req.url, host: req.headers.host, kept: req.headers["x-kept"], hop: req.headers["proxy-connection"], named: req.headers["x-named"] });
    res.writeHead(200, { "Content-Type": "text/plain", "X-From": "site" }).end(`site ${req.url}`);
  });
  const other = await trap();
  const given = `${site.origin}/`;
  const guard = await guardFor(given);
  const proxy = await startProxy(() => guard);
  try {
    const passed = await askProxy(proxy.port, `${site.origin}/x?y=1`, { headers: { "Proxy-Connection": "keep-alive", Connection: "x-named", "X-Named": "1", "X-Kept": "1", Host: "elsewhere.example" } });
    assert.deepEqual([passed.status, passed.body, passed.headers["x-from"]], [200, "site /x?y=1", "site"]);
    assert.deepEqual(asked, [{ url: "/x?y=1", host: new URL(site.origin).host, kept: "1", hop: undefined, named: undefined }]);
    // Another port of this machine, as a plain request, which gets no answer
    // a page could read, and as a tunnel.
    const away = `127.0.0.1:${other.port}`;
    assert.equal(await unanswered(proxy.port, `http://${away}/`), "ECONNRESET");
    assert.equal(proxy.refusalOf(`http://${away}/x`), NOT_GIVEN);
    // Headers past Node.js's own 16 KB, as a site's cookies and a long
    // policy can be, both ways, to a server that takes them.
    const roomy = http.createServer({ maxHeaderSize: 64 * 1024 }, (req, res) => res.writeHead(String(req.headers.cookie || "").length > 20_000 ? 200 : 400, { "X-Long": "y".repeat(20_000) }).end("big"));
    await new Promise((resolve) => roomy.listen(0, "127.0.0.1", resolve));
    try {
      const roomyGuard = await guardFor(`http://127.0.0.1:${roomy.address().port}/`);
      const roomyProxy = await startProxy(() => roomyGuard);
      try {
        const big = await askProxy(roomyProxy.port, `http://127.0.0.1:${roomy.address().port}/big`, { headers: { Cookie: `c=${"x".repeat(20_000)}` } });
        assert.deepEqual([big.status, String(big.headers["x-long"] || "").length], [200, 20_000]);
      } finally {
        roomyProxy.close();
      }
    } finally {
      roomy.close();
    }
    assert.equal((await tunnel(proxy.port, away)).status, "HTTP/1.1 403 Forbidden");
    assert.equal(proxy.refused.get(away), NOT_GIVEN);
    // A tunnel to the site carries what the browser sends through it.
    const { status, socket } = await tunnel(proxy.port, new URL(site.origin).host);
    assert.equal(status, "HTTP/1.1 200 Connection Established");
    const answer = await new Promise((resolve) => {
      let got = "";
      socket.on("data", (d) => (got += d));
      socket.on("close", () => resolve(got));
      socket.write(`GET /through HTTP/1.1\r\nHost: ${new URL(site.origin).host}\r\nConnection: close\r\n\r\n`);
    });
    assert.match(answer, /^HTTP\/1\.1 200 OK\r\n[\s\S]*\r\nsite \/through\r\n/);
    // What no browser sends a proxy.
    const direct = await new Promise((resolve) => http.get({ host: "127.0.0.1", port: proxy.port, path: "/" }, (res) => res.resume().on("end", () => resolve(res.statusCode))));
    assert.equal(direct, 403);
    const upgrade = await new Promise((resolve) => {
      const req = http.request({ host: "127.0.0.1", port: proxy.port, path: `${site.origin}/ws`, headers: { Connection: "Upgrade", Upgrade: "websocket" } });
      req.on("upgrade", (res) => resolve(res.statusCode));
      req.on("response", (res) => resolve(res.statusCode));
      req.on("error", () => resolve("closed"));
      req.end();
    });
    assert.equal(upgrade, 403);
    for (const authority of [`user@127.0.0.1:${new URL(site.origin).port}`, "127.0.0.1", `127.0.0.1:${new URL(site.origin).port}/x`, "[::1"]) {
      assert.equal((await tunnel(proxy.port, authority)).status, "HTTP/1.1 403 Forbidden", authority);
    }
    assert.deepEqual(other.seen, []);
    assert.equal(asked.length, 2);
  } finally {
    proxy.close();
    site.server.close();
    other.close();
  }
});

// The proxy's own probe, a name no lookup answers, which it answers itself
// (see proxySaid() in chrome.js); one with no rule refuses every address;
// and a plain http address it cannot connect to gets no answer and is kept
// with the system's code, so the browser's words for it are the ones it
// gives a connection it makes itself.
test("the proxy answers its probe itself, refuses all with no rule, and keeps why it could not connect", async () => {
  const site = await serve((req, res) => res.end("site"));
  const closed = await serve((req, res) => res.end("gone"));
  const closedOrigin = closed.origin;
  await new Promise((resolve) => closed.server.close(resolve));
  const down = refusing(new URL(closedOrigin).port);
  const guard = await guardFor(`${closedOrigin}/`);
  const proxy = await startProxy(() => guard);
  const none = await startProxy(() => null);
  try {
    assert.equal(proxy.saw("http"), false);
    assert.equal((await askProxy(proxy.port, `http://${proxy.probe}/`)).status, 204);
    assert.equal((await tunnel(proxy.port, `${proxy.probe}:443`)).status, "HTTP/1.1 403 Forbidden");
    assert.deepEqual([proxy.saw("http"), proxy.saw("connect")], [true, true]);
    // The probe of this machine's own address, through the proxy and past
    // it, straight to its port.
    assert.match(proxy.loopback, new RegExp(`^http://127\\.0\\.0\\.1:${proxy.port}/[0-9a-f]{24}$`));
    assert.equal((await askProxy(proxy.port, proxy.loopback)).status, 204);
    assert.deepEqual([proxy.saw("loopback"), proxy.saw("direct")], [true, false]);
    const straight = await new Promise((resolve) => http.get(proxy.loopback, (res) => res.resume().on("end", () => resolve(res.statusCode))));
    assert.deepEqual([straight, proxy.saw("direct")], [204, true]);
    // Its own answers, a probe's 204 and a 403 or a 400, end their
    // connection: a second request written on it gets none, so the browser
    // sends no request again on one.
    const looped = new URL(proxy.loopback).pathname;
    for (const [first, status] of [
      [`GET http://${proxy.probe}/ HTTP/1.1\r\nHost: ${proxy.probe}\r\n\r\n`, 204],
      [`GET ${looped} HTTP/1.1\r\nHost: 127.0.0.1:${proxy.port}\r\n\r\n`, 204],
      ["GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n", 403],
      [`GET http://${proxy.probe}/ HTTP/1.1\r\nHost: ${proxy.probe}\r\nX-Nul: a\x00b\r\n\r\n`, 400],
    ]) {
      const { got, closed } = await rawFor(proxy.port, `${first}${first}`, 3_000);
      const text = got.toString("latin1");
      assert.deepEqual([text.match(/HTTP\/1\.1 \d{3}/g), closed], [[`HTTP/1.1 ${status}`], true], text);
      assert.match(text, /\r\nconnection: close\r\n/i);
    }
    assert.deepEqual([...proxy.refused], []);
    assert.equal(await unanswered(proxy.port, `${closedOrigin}/`), "ECONNRESET");
    assert.equal(proxy.unreached.get(new URL(closedOrigin).host), "ECONNREFUSED");
    assert.equal((await tunnel(proxy.port, new URL(closedOrigin).host)).status, "HTTP/1.1 502 Bad Gateway");
    assert.equal(await unanswered(none.port, `${site.origin}/`), "ECONNRESET");
    assert.equal(none.refused.get(new URL(site.origin).host), NO_RULE);
    assert.equal(await proxy.reachable(), "");
  } finally {
    down.restore();
    proxy.close();
    none.close();
    site.server.close();
  }
});

// The proxy keeps what came of each host and port the last time it was
// asked for, so a run that gives its browser another rule, as a test does,
// finds no refusal of the earlier rule where the new one connects; and it
// keeps it by the way it was asked, a plain request or a tunnel, as the
// rule can refuse a host and port over http and open it over https: from
// https://localhost:<port>/ given, its http on that port is refused and its
// https opened, and a request of the page's that failed over https was not
// to be named as refused because the same host and port had been over http.
test("the proxy keeps the last outcome for each host and port, by the way it was asked", { timeout: 30_000 }, async () => {
  const site = await serve((req, res) => res.end("site"));
  const other = await serve((req, res) => res.end("other"));
  let rule = await guardFor(`${site.origin}/`);
  const proxy = await startProxy(() => rule);
  try {
    const at = new URL(other.origin).host;
    assert.equal(await unanswered(proxy.port, `${other.origin}/`), "ECONNRESET");
    assert.equal(proxy.refused.get(at), NOT_GIVEN);
    assert.equal(proxy.refusalOf(`${other.origin}/x`), NOT_GIVEN);
    rule = await guardFor(`${other.origin}/`);
    assert.equal((await askProxy(proxy.port, `${other.origin}/`)).body, "other");
    assert.equal(proxy.refused.has(at), false);
    assert.equal(proxy.refusalOf(`${other.origin}/x`), "");
    // https given on the site's port: a tunnel there, then a plain request
    // there, which the rule refuses as http below https on that port.
    const port = new URL(site.origin).port;
    rule = await guardFor(`https://localhost:${port}/`);
    const { status, socket } = await tunnel(proxy.port, `localhost:${port}`);
    socket.destroy();
    assert.equal(status, "HTTP/1.1 200 Connection Established");
    assert.equal(await unanswered(proxy.port, `http://localhost:${port}/`), "ECONNRESET");
    assert.equal(proxy.refusalOf(`http://localhost:${port}/x`), `on port ${port}, not 80 or 443, and not on the scheme, host and port given`);
    assert.equal(proxy.refusalOf(`https://localhost:${port}/y`), "");
    assert.equal(proxy.refusalOf(`wss://localhost:${port}/z`), "");
  } finally {
    proxy.close();
    site.server.close();
    other.server.close();
  }
});

// What the proxy did not pass on of a host and port is kept by a digest of
// the way it was asked and of them (see keyOf() in proxy.js), which is all
// the watch of a page's own files keeps of a long one while its request is
// out (see whereOf() in page.js), and the same host and port asked the
// other way, or on another port, has none. Here a name of five labels of 63
// characters under .local, which the rule refuses before any lookup,
// update.googleapis.com with 300 dots after it, which it refuses as the
// host the kit opens nothing on, and a name of four labels within 300
// characters, which the views of the records for a reader (refused and
// unreached) hold as well, where they leave a longer one out. And a
// connection the proxy could not make is kept so too: the rule reads a name
// without the dots at its end, so localhost with 300 dots after it is
// localhost, and the proxy connects to it. Its code is kept by the key,
// dropped when the proxy connects there and replaced by a refusal, where
// the proxy kept it by the host and port alone and the watch, which keeps
// no such host, lost the proxy's words for a tunnel that failed there.
test("the proxy keeps what it did not pass on of a host and port by a key of the way it was asked and of them", { timeout: 30_000 }, async () => {
  const site = await serve((req, res) => res.end("site"));
  const other = await serve((req, res) => res.end("other"));
  let rule = await guardFor(`${site.origin}/`);
  const proxy = await startProxy(() => rule);
  const port = new URL(site.origin).port;
  try {
    const huge = `${"h".repeat(63)}.`.repeat(5) + "local";
    const dots = `update.googleapis.com${".".repeat(300)}`;
    const near = `${"n".repeat(63)}.`.repeat(4) + "local";
    const local = `localhost${".".repeat(300)}`;
    assert.ok(`${huge}:8080`.length > AUTHORITY_MOST && `${dots}:443`.length > AUTHORITY_MOST && `${local}:${port}`.length > AUTHORITY_MOST && `${near}:8080`.length <= AUTHORITY_MOST);
    assert.equal(await unanswered(proxy.port, `http://${huge}:8080/`), "ECONNRESET");
    assert.equal(await unanswered(proxy.port, `http://${near}:8080/`), "ECONNRESET");
    for (const authority of [`${huge}:8443`, `${dots}:443`]) {
      const { status, socket } = await tunnel(proxy.port, authority);
      socket.destroy();
      assert.equal(status, "HTTP/1.1 403 Forbidden", authority.slice(0, 40));
    }
    assert.equal(proxy.refusalOf(`http://${huge}:8080/x`), NOT_GIVEN);
    assert.equal(proxy.refusalOfKey(keyOf("http", `${huge}:8080`)), NOT_GIVEN);
    assert.equal(proxy.refusalOfKey(keyOf("tunnel", `${huge}:8443`)), NOT_GIVEN);
    assert.equal(proxy.refusalOfKey(keyOf("tunnel", `${dots}:443`)), KEPT_OUT);
    assert.equal(proxy.refusalOf(`https://${dots}/x`), KEPT_OUT);
    // Asked the other way, or on another port.
    assert.equal(proxy.refusalOfKey(keyOf("tunnel", `${huge}:8080`)), "");
    assert.equal(proxy.refusalOfKey(keyOf("http", `${huge}:8443`)), "");
    assert.equal(proxy.refusalOfKey(keyOf("http", `${dots}:443`)), "");
    // Within 300 characters: by its key, and in the view too.
    assert.equal(proxy.refusalOf(`http://${near}:8080/x`), NOT_GIVEN);
    assert.equal(proxy.refusalOfKey(keyOf("http", `${near}:8080`)), NOT_GIVEN);
    assert.deepEqual([...proxy.refused], [[`${near}:8080`, NOT_GIVEN]]);
    // A connection to the long localhost that could not be made, kept by its
    // key alone; then made, which drops it; then refused, which replaces it.
    const refuses = refusing(port);
    try {
      const { status, socket } = await tunnel(proxy.port, `${local}:${port}`);
      socket.destroy();
      assert.equal(status, "HTTP/1.1 502 Bad Gateway");
    } finally {
      refuses.restore();
    }
    assert.equal(proxy.unreachedOfKey(keyOf("tunnel", `${local}:${port}`)), "ECONNREFUSED");
    assert.equal(proxy.unreachedOf(`https://${local}:${port}/long.css`), "ECONNREFUSED");
    assert.equal(proxy.unreachedOf(`http://${local}:${port}/long.css`), "");
    assert.deepEqual([...proxy.unreached], []);
    const reached = await tunnel(proxy.port, `${local}:${port}`);
    reached.socket.destroy();
    assert.equal(reached.status, "HTTP/1.1 200 Connection Established");
    assert.equal(proxy.unreachedOfKey(keyOf("tunnel", `${local}:${port}`)), "");
    const again = refusing(port);
    try {
      const { socket } = await tunnel(proxy.port, `${local}:${port}`);
      socket.destroy();
    } finally {
      again.restore();
    }
    assert.equal(proxy.unreachedOfKey(keyOf("tunnel", `${local}:${port}`)), "ECONNREFUSED");
    rule = await guardFor(`${other.origin}/`);
    const refusedNow = await tunnel(proxy.port, `${local}:${port}`);
    refusedNow.socket.destroy();
    assert.equal(refusedNow.status, "HTTP/1.1 403 Forbidden");
    assert.equal(proxy.unreachedOfKey(keyOf("tunnel", `${local}:${port}`)), "");
    assert.equal(proxy.refusalOfKey(keyOf("tunnel", `${local}:${port}`)), NOT_GIVEN);
    assert.deepEqual(proxy.kept(), { records: 5, dropped: 0 });
  } finally {
    proxy.close();
    site.server.close();
    other.server.close();
  }
});

// What the proxy keeps of the hosts and ports it did not pass on is bounded,
// in each record and in how many: a page's script can ask for any number of
// distinct hosts as long as a request's head allows, each refused at once,
// and the proxy kept each one whole twice and the run's lookup once more,
// for the whole run, so 800 requests to hosts of 120,000 characters left 276
// MB in the run's heap (Node.js 22.22). Here 300 plain requests and 300
// tunnels, each to a host of 100,000 characters of its own that the rule
// looks up and refuses as no name, keep less than 8 MB once collected, and
// each is still known by its key; and RECORDS_MOST short hosts more, refused
// before any lookup, let the oldest go and count them. The times of the
// requests it took are kept for RECORDS_MOST targets too, the one taken
// longest ago let go first: a target let go whose times all came before a
// time leaves the counts since that time as they are, and once it let go
// one taken since a time, it gives no count since that time. Kept as the
// time it let a target go, one target more with RECORDS_MOST kept took the
// count away from every try under way, and a head the proxy refused then
// lost its words.
test("the proxy keeps a bounded record of each host and port it did not pass on, and a bounded number of them", { timeout: 120_000 }, async () => {
  const v8 = require("node:v8");
  const vm = require("node:vm");
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc");
  const site = await serve((req, res) => res.end("site"));
  const rule = await guardFor(`${site.origin}/`);
  const proxy = await startProxy(() => rule);
  try {
    const label = `${"a".repeat(60)}.`;
    const body = label.repeat(Math.ceil(100_000 / label.length)).slice(0, 100_000);
    const hostOf = (i) => `${body}x${i}.example`;
    gc();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < 300; i += 50) {
      const batch = [];
      for (let j = i; j < i + 50; j++) {
        batch.push(unanswered(proxy.port, `http://${hostOf(j)}/`));
        batch.push(tunnel(proxy.port, `${hostOf(j)}:443`).then(({ status, socket }) => (socket.destroy(), status)));
      }
      for (const got of await Promise.all(batch)) assert.ok(got === "ECONNRESET" || got === "HTTP/1.1 403 Forbidden", got);
    }
    gc();
    const kept = (process.memoryUsage().heapUsed - before) / 1048576;
    assert.ok(kept < 8, `the proxy kept ${kept.toFixed(1)} MB for 600 refused hosts of 100,000 characters`);
    assert.deepEqual(proxy.kept(), { records: 600, dropped: 0 });
    assert.deepEqual([proxy.refused.size, proxy.unreached.size], [0, 0]);
    for (const i of [0, 149, 299]) {
      assert.equal(proxy.refusalOf(`http://${hostOf(i)}/x`), UNRESOLVED, String(i));
      assert.equal(proxy.refusalOfKey(keyOf("tunnel", `${hostOf(i)}:443`)), UNRESOLVED, String(i));
    }
    // One request more for the first long host, after mid, so the target of
    // the plain requests to the long hosts has times before mid and after.
    await sleep(5);
    const mid = Date.now();
    assert.equal(await unanswered(proxy.port, `http://${hostOf(0)}/`), "ECONNRESET");
    // RECORDS_MOST more, each a name the rule refuses before any lookup,
    // from a millisecond after that request.
    await sleep(5);
    const flood = Date.now();
    for (let i = 0; i < RECORDS_MOST; i += 200) {
      const batch = [];
      for (let j = i; j < Math.min(RECORDS_MOST, i + 200); j++) batch.push(unanswered(proxy.port, `http://n${j}.local/`));
      for (const got of await Promise.all(batch)) assert.equal(got, "ECONNRESET");
    }
    // What it took is kept for RECORDS_MOST targets as well (see takenOf()
    // in proxy.js): the two targets of the long hosts, let go as the flood
    // came, were taken before it, so the counts since it are as they are;
    // and since mid none is told, as the plain one was taken after mid too.
    assert.equal(proxy.takenOf(`http://${hostOf(0)}/`, flood), 0);
    assert.equal(proxy.takenOf(`http://${hostOf(0)}/`, mid), Infinity);
    assert.equal(proxy.takenOf(`http://n${RECORDS_MOST - 1}.local/`, flood), 1);
    assert.equal(proxy.takenOf(`http://n${RECORDS_MOST - 1}.local/`, Date.now() + 1), 0);
    // Its RECORDS_MOST targets now all taken during the flood: a head past
    // the bound refused for /x, then one target more, the site's /y, which
    // lets go the flood's first. That one was taken before began, so /x and
    // /y are counted since began as they are; since the flood, from which
    // it was let go, nothing is.
    const longHead = (target) =>
      new Promise((resolve) => {
        let back = "";
        const socket = net.connect(proxy.port, "127.0.0.1", () => socket.write(`GET ${target} HTTP/1.1\r\nHost: ${new URL(target).host}\r\nx-big: ${"a".repeat(300_000)}\r\n\r\n`));
        socket.on("data", (data) => (back += data));
        socket.on("error", () => {});
        socket.on("close", () => resolve(back.split("\r\n")[0]));
      });
    await sleep(5);
    const began = Date.now();
    assert.equal(await longHead(`${site.origin}/x`), "HTTP/1.1 400 Bad Request");
    assert.equal((await askProxy(proxy.port, `${site.origin}/y`)).body, "site");
    assert.equal(proxy.headOverOf(`${site.origin}/x`, began), true);
    assert.equal(proxy.takenOf(`${site.origin}/x`, began), 0);
    assert.equal(proxy.takenOf(`${site.origin}/y`, began), 1);
    assert.equal(proxy.takenOf(`http://n${RECORDS_MOST - 1}.local/`, flood), Infinity);
    assert.deepEqual(proxy.kept(), { records: RECORDS_MOST, dropped: 600 });
    assert.equal(proxy.refused.size, RECORDS_MOST);
    assert.equal(proxy.refusalOf(`http://${hostOf(299)}/x`), "");
    assert.equal(proxy.refusalOf("http://n0.local/x"), NOT_GIVEN);
    assert.equal(proxy.refusalOf(`http://n${RECORDS_MOST - 1}.local/x`), NOT_GIVEN);
    // One asked for again counts as new, so the next to go is the one after it.
    assert.equal(await unanswered(proxy.port, "http://n0.local/"), "ECONNRESET");
    assert.equal(await unanswered(proxy.port, "http://n-last.local/"), "ECONNRESET");
    assert.deepEqual(proxy.kept(), { records: RECORDS_MOST, dropped: 601 });
    assert.equal(proxy.refusalOf("http://n0.local/x"), NOT_GIVEN);
    assert.equal(proxy.refusalOf("http://n1.local/x"), "");
    assert.equal(proxy.refused.has("n1.local:80"), false);
  } finally {
    proxy.close();
    site.server.close();
  }
});

// What a tab's watch of the proxy's refusals keeps of a request while it is
// out is bounded from its send (see watchProxy() in chrome.js): an address
// of at most URL_KEPT characters as it is, and of a longer one what its note
// needs, its keys and its scheme, host and port cut to what the notes
// print. It kept each whole address until the request ended: here 2,000
// requests of 100,000 characters still out keep less than 20 MB once
// collected. A host and port the proxy refused is told once, whichever way
// it was asked for, cut to SHOWN_MOST characters, with its place, a digest
// of it, so hosts alike in what is shown are told apart; the hosts it tells
// once are RECORDS_MOST at most, the oldest let go first, as it kept each
// one whole for the tab's whole life.
test("a tab's watch of the proxy's refusals keeps a bounded part of each request while it is out, and tells each host and port once, cut to what the notes print", { timeout: 120_000 }, () => {
  const v8 = require("node:v8");
  const vm = require("node:vm");
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc");
  const listeners = new Map();
  const told = [];
  const cdp = { on: (method, listener) => listeners.set(method, [...(listeners.get(method) || []), listener]), emit: (method, params) => method === UNREACHED && told.push(params) };
  const tell = (method, params) => (listeners.get(method) || []).forEach((listener) => listener(params));
  const refused = new Set();
  const chrome = { proxy: { refusalOfKey: (key) => (refused.has(key) ? NOT_GIVEN : "") } };
  gc();
  const before = process.memoryUsage().heapUsed;
  watchProxy(chrome, cdp);
  const pad = "a".repeat(100_000);
  for (let i = 0; i < 2_000; i++) tell("Network.requestWillBeSent", { requestId: `w${i}`, type: "Fetch", request: { url: JSON.parse(JSON.stringify(`https://acme.example/${i}?${pad}`)) } });
  gc();
  const kept = (process.memoryUsage().heapUsed - before) / 1048576;
  assert.ok(kept < 20, `the watch kept ${kept.toFixed(1)} MB for 2,000 requests still out`);
  for (let i = 0; i < 2_000; i++) tell("Network.loadingFailed", { requestId: `w${i}`, errorText: "net::ERR_EMPTY_RESPONSE" });
  assert.deepEqual(told, []);
  // Hosts of 1,000 characters and more that differ only past what is shown.
  const prefix = `${"h".repeat(49)}.`.repeat(20);
  const host = (i) => `${prefix}x${i}.example`;
  for (const [kind, at] of [["http", `${host(0)}:80`], ["tunnel", `${host(0)}:80`], ["http", `${host(1)}:80`], ["tunnel", `${host(2)}:443`], ["http", "short.example:8080"], ["tunnel", "short.example:8080"]]) refused.add(keyOf(kind, at));
  const asked = [
    ["Image", `http://${host(0)}/a.png?${pad}`],
    ["Image", `http://${host(0)}/b.png`],
    ["", `ws://${host(0)}/live`],
    ["Fetch", `http://${host(1)}/data`],
    ["Fetch", `https://${host(2)}/data?${pad}`],
    ["Fetch", `https://${host(3)}/data`],
    ["Image", "http://short.example:8080/c.png"],
    ["", "ws://short.example:8080/live"],
  ];
  asked.forEach(([type, url], i) => {
    if (type) tell("Network.requestWillBeSent", { requestId: `r${i}`, type, request: { url } });
    else tell("Network.webSocketCreated", { requestId: `r${i}`, url });
  });
  asked.forEach(([type], i) => tell(type ? "Network.loadingFailed" : "Network.webSocketClosed", { requestId: `r${i}` }));
  const shown = (scheme, h) => `${scheme}://${h}`.slice(0, SHOWN_MOST);
  assert.deepEqual(told.map(({ url, why }) => [url, why]), [
    [shown("http", host(0)), NOT_GIVEN],
    [shown("http", host(1)), NOT_GIVEN],
    [shown("https", host(2)), NOT_GIVEN],
    ["http://short.example:8080", NOT_GIVEN],
  ]);
  assert.equal(new Set(told.map((one) => one.place)).size, 4);
  assert.equal(told[0].url, told[1].url);
  // The hosts told once: RECORDS_MOST, the oldest let go first.
  told.length = 0;
  for (let i = 0; i <= RECORDS_MOST; i++) {
    refused.add(keyOf("http", `n${i}.example:80`));
    tell("Network.requestWillBeSent", { requestId: `n${i}`, type: "Image", request: { url: `http://n${i}.example/p.png` } });
    tell("Network.loadingFailed", { requestId: `n${i}` });
  }
  assert.equal(told.length, RECORDS_MOST + 1);
  for (const i of [RECORDS_MOST, 0]) {
    tell("Network.requestWillBeSent", { requestId: `again${i}`, type: "Image", request: { url: `http://n${i}.example/q.png` } });
    tell("Network.loadingFailed", { requestId: `again${i}` });
  }
  assert.deepEqual(told.slice(RECORDS_MOST + 1).map((one) => one.url), ["http://n0.example"]);
  assert.equal(URL_KEPT, 200);
});

// A page's list of what the proxy did not pass on, for its notes (see
// keepUnreached() in chrome.js): each host and port once, by its place, so
// hosts alike in the part the notes print are each counted, RECORDS_MOST at
// most, and past that the notes say "at least", as for files a page lost
// past the count the tab keeps. The list grew with each host a page asked
// for, and each event looked through the whole list.
test("a page's list of what the proxy did not pass on keeps each host and port once and RECORDS_MOST of them at most, and its notes say at least past that", () => {
  const list = [];
  const keep = keepUnreached(list);
  const why = NOT_GIVEN;
  const alike = `http://${"h".repeat(SHOWN_MOST)}`;
  for (let i = 0; i < 4; i++) keep({ url: alike, why, place: `p${i}` });
  keep({ url: alike, why, place: "p0" });
  // One with no place is known by its address.
  keep({ url: "http://old.example", why });
  keep({ url: "http://old.example", why });
  assert.deepEqual(list, [...Array(4).fill({ url: alike, why }), { url: "http://old.example", why }]);
  assert.equal(list.over, undefined);
  assert.deepEqual(unreachedNotes(list).slice(3), ["it asked for 2 more addresses the run does not open: nothing was sent there"]);
  assert.deepEqual(refusalNotes({ unreached: list }), [...Array(4).fill(`A page asked for ${alike.slice(0, 200)}, which is ${why}: nothing was sent there.`), `A page asked for http://old.example, which is ${why}: nothing was sent there.`]);
  for (let i = 4; i < RECORDS_MOST + 10; i++) keep({ url: `http://n${i}.example`, why, place: `p${i}` });
  assert.equal(list.length, RECORDS_MOST);
  assert.equal(list.over, true);
  assert.equal(unreachedNotes(list).at(-1), `it asked for at least ${RECORDS_MOST - 3 + 1} more addresses the run does not open: nothing was sent there`);
  assert.equal(refusalNotes({ unreached: list }).at(-1), `The pages asked for at least ${RECORDS_MOST - 5 + 1} more addresses the run does not open: nothing was sent there.`);
  // Already in the list: still once.
  keep({ url: alike, why, place: "p1" });
  assert.equal(list.length, RECORDS_MOST);
});

// What the proxy records of a run, its refusals and the connections it
// could not make (see refusalOf() and unreached in proxy.js), is what the
// run then says of a page and of what it loads. The browser closes its own
// connections now and then, as Chrome does as it builds its certificate
// verifier anew, and the run asks for such a page once more (see
// navigate() in chrome.js): a tunnel or a plain request whose connection
// the browser closed in the middle, while the proxy made the site's
// connection, once it had, or while an answer was on its way, leaves
// nothing in those records, and the site's connection is ended too. A site
// that refuses the connection is recorded, as before.
test("a connection the browser closes in the middle of a tunnel or of a plain request leaves nothing in what the proxy records for the run", { timeout: 30_000 }, async () => {
  const closedAtSite = [];
  const plainAsked = [];
  const tunnelSite = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.on("data", () => {});
    socket.on("close", () => closedAtSite.push("tunnel"));
  });
  const plainSite = http.createServer((req, res) => {
    plainAsked.push(req.url);
    req.socket.on("close", () => closedAtSite.push(req.url));
    // An answer under way: its head and part of its body, the rest never.
    if (req.url === "/part") res.writeHead(200, { "Content-Type": "text/plain", "Content-Length": "100" }).write("part");
  });
  await Promise.all([tunnelSite, plainSite].map((server) => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))));
  const tunnelAt = `127.0.0.1:${tunnelSite.address().port}`;
  const plainAt = `127.0.0.1:${plainSite.address().port}`;
  // A rule that opens both, as the run's rule opens the host and port given.
  const tunnelRule = await guardFor(`https://${tunnelAt}/`);
  const plainRule = await guardFor(`http://${plainAt}/`);
  const proxy = await startProxy(() => ({ refuses: (url) => (new URL(url).port === String(tunnelSite.address().port) ? tunnelRule : plainRule).refuses(url), lookupFor: (url) => (new URL(url).port === String(tunnelSite.address().port) ? tunnelRule : plainRule).lookupFor(url) }));
  const before = dialer.connect;
  const nothing = () => {
    assert.deepEqual([...proxy.refused], []);
    assert.deepEqual([...proxy.unreached], []);
    for (const url of [`https://${tunnelAt}/`, `http://${plainAt}/`]) assert.equal(proxy.refusalOf(url), "", url);
  };
  const until = async (done, what) => {
    for (let i = 0; i < 100 && !done(); i++) await sleep(20);
    assert.ok(done(), what);
  };
  try {
    // The tunnel made: closed with part of a TLS hello sent, and with none.
    for (const hello of [Buffer.from([22, 3, 1, 2, 0, 1, 0, 1, 252, 3, 3]), null]) {
      const at = closedAtSite.length;
      const { status, socket } = await tunnel(proxy.port, tunnelAt);
      assert.equal(status, "HTTP/1.1 200 Connection Established");
      if (hello) socket.write(hello);
      await sleep(50);
      socket.destroy();
      await until(() => closedAtSite.length > at, "the proxy ended the site's connection of a tunnel the browser closed");
      nothing();
    }
    // Closed while the proxy was still making the site's connection, and as
    // soon as CONNECT was sent.
    for (const holdMs of [300, 0]) {
      let dialed = 0;
      dialer.connect = (options) => {
        dialed++;
        const socket = new net.Socket();
        setTimeout(() => socket.connect(options), holdMs);
        return socket;
      };
      const at = closedAtSite.length;
      const socket = net.connect(proxy.port, "127.0.0.1", () => {
        socket.write(`CONNECT ${tunnelAt} HTTP/1.1\r\nHost: ${tunnelAt}\r\n\r\n`);
        if (!holdMs) socket.destroy();
      });
      socket.on("error", () => {});
      if (holdMs) {
        await sleep(100);
        socket.destroy();
      }
      await until(() => dialed > 0 && closedAtSite.length > at, `the proxy dialed the site and ended that connection (held ${holdMs} ms)`);
      dialer.connect = before;
      nothing();
    }
    // A plain request, closed while its site holds the answer, and once part
    // of the answer has come.
    for (const target of ["/held", "/part"]) {
      const at = closedAtSite.length;
      const socket = net.connect(proxy.port, "127.0.0.1", () => socket.write(`GET http://${plainAt}${target} HTTP/1.1\r\nHost: ${plainAt}\r\n\r\n`));
      socket.on("error", () => {});
      let got = "";
      socket.on("data", (data) => (got += data));
      await until(() => plainAsked.includes(target) && (target !== "/part" || got.includes("part")), `the site was asked for ${target}`);
      assert.equal(closedAtSite.length, at);
      socket.destroy();
      await until(() => closedAtSite.includes(target), `the proxy ended the site's connection for ${target}`);
      nothing();
    }
    // A control: a site that refuses the connection is recorded, as before.
    const refuses = refusing(tunnelSite.address().port);
    try {
      const { status } = await tunnel(proxy.port, tunnelAt);
      assert.equal(status, "HTTP/1.1 502 Bad Gateway");
      assert.deepEqual([...proxy.unreached], [[tunnelAt, "ECONNREFUSED"]]);
    } finally {
      refuses.restore();
    }
  } finally {
    dialer.connect = before;
    proxy.close();
    tunnelSite.close();
    plainSite.close();
    plainSite.closeAllConnections();
  }
});

// A site that closes its connection as it has sent its answer, as one that
// answers HTTP/1.1 with Connection: close does, reaches a browser that reads
// slower whole: until 0.2.0 the proxy closed the browser's side of the tunnel
// as the site's had closed, with what it still had to write to it, and a page
// lost the end of a file. The site here sends 10 KB at a time until the
// proxy holds some that the system would not take, and closes.
test("the end of what a site sent through a tunnel reaches a browser that reads slower, though the site has closed", { timeout: 60_000 }, async () => {
  let browser = null;
  let sent = 0;
  const site = net.createServer((socket) => {
    socket.on("error", () => {});
    const more = () => {
      if (browser && browser.writableLength > 0) return socket.end();
      sent += 10_240;
      socket.write(Buffer.alloc(10_240, "x"), () => setImmediate(more));
    };
    socket.once("data", more);
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const at = `127.0.0.1:${site.address().port}`;
  const rule = await guardFor(`https://${at}/`);
  const proxy = await startProxy(() => rule);
  const before = dialer.connect;
  let siteClosed;
  const closed = new Promise((resolve) => (siteClosed = resolve));
  dialer.connect = (options) => {
    const socket = before(options);
    const pipe = socket.pipe;
    socket.pipe = (to) => pipe.call(socket, (browser = to));
    socket.on("close", siteClosed);
    return socket;
  };
  try {
    const { status, socket } = await tunnel(proxy.port, at);
    assert.equal(status, "HTTP/1.1 200 Connection Established");
    socket.pause();
    let read = 0;
    socket.on("data", (data) => (read += data.length));
    socket.pause();
    socket.write("GET");
    await closed;
    await sleep(50);
    const ended = new Promise((resolve) => socket.once("close", resolve));
    socket.resume();
    await ended;
    assert.equal(read, sent);
  } finally {
    dialer.connect = before;
    proxy.close();
    site.close();
  }
});

// The proxy connects to a site with Nagle's algorithm off, as the browser
// connects itself: with it on, the browser's request in a tunnel, written
// after its last part of the TLS handshake, waited until the site had
// acknowledged that part, so each tunnel of a page, one for each host of
// its pictures too, waited longer for its first answer, about 50 ms on
// en.wikipedia.org and 20 ms on www.python.org.
test("the proxy connects to a site with Nagle's algorithm off, for a plain request and for a tunnel", { timeout: 30_000 }, async () => {
  const site = await serve((req, res) => res.end("site"));
  const rule = await guardFor(`${site.origin}/`);
  const proxy = await startProxy(() => rule);
  const before = dialer.connect;
  const asked = [];
  dialer.connect = (options) => {
    asked.push(options);
    return before(options);
  };
  try {
    assert.equal((await askProxy(proxy.port, `${site.origin}/`)).body, "site");
    const { status, socket } = await tunnel(proxy.port, new URL(site.origin).host);
    socket.destroy();
    assert.equal(status, "HTTP/1.1 200 Connection Established");
    assert.deepEqual(asked.map((options) => [options.host, options.noDelay]), [["127.0.0.1", true], ["127.0.0.1", true]]);
  } finally {
    dialer.connect = before;
    proxy.close();
    site.server.close();
  }
});

// A host's addresses are tried in their order, the next beside one that has
// not connected in a quarter of a second, each once though the lookup gives
// it twice, and the first to connect is taken, the others ended; once each
// is under way, two more connections to them are started a quarter of a
// second apart while none has connected, as the browser starts a second
// connection to a host that does not answer at once; a host that refuses
// is tried once, and an address this machine has no way to or no address
// to send from, as a site's IPv6 address on a machine with no IPv6
// (ENETUNREACH, EHOSTUNREACH or EADDRNOTAVAIL), or that the system will not
// connect to at all, once, the two more going to the address that can
// still connect, the first of them at once; the proxy's close() ends a
// connection under way, and no other address is tried after it. Tried one
// after another, 30 s each, a host whose addresses did not answer held a
// request two minutes, and the run's process lived on that long after its
// end. Here 93.184.215.40 does not answer, and 93.184.215.41 is the site's
// server.
test("the proxy tries each address of a host, the next beside one that has not connected, then two more, and its close() ends what is under way", { timeout: 60_000 }, async () => {
  const site = await serve((req, res) => res.end(`site ${req.url}`));
  const made = [];
  const silent = [];
  let madeByFailure = 0;
  const before = dialer.connect;
  dialer.connect = (options) => {
    made.push(`${options.host}:${options.port}`);
    if (options.host === "93.184.215.41") return before({ ...options, host: "127.0.0.1", port: Number(new URL(site.origin).port), family: 4 });
    if (options.host === "93.184.215.42") return refused(options);
    const socket = new net.Socket();
    // An address this machine has no way to fails at once; how many
    // connections were made by the time that failure has been heard is
    // noted, before any timer of the proxy's can run.
    const fails = { "2600:1f13:37c::1": "ENETUNREACH", "2600:1f13:37c::2": "EHOSTUNREACH", "2600:1f13:37c::3": "EADDRNOTAVAIL" }[options.host];
    if (fails) {
      process.nextTick(() => {
        socket.destroy(Object.assign(new Error(`connect ${fails} ${options.host}:80`), { code: fails }));
        setImmediate(() => (madeByFailure = made.length));
      });
      return socket;
    }
    // One the system will not connect to at all throws as it is asked, as
    // a port out of range does.
    if (options.host === "93.184.215.50") throw Object.assign(new RangeError(`Port should be >= 0 and < 65536. Received type number (${options.port}).`), { code: "ERR_SOCKET_BAD_PORT" });
    silent.push(socket);
    return socket;
  };
  const lookup = dns.lookup;
  const answers = { "both.example": ["93.184.215.40", "93.184.215.40", "93.184.215.41"], "silent.example": ["93.184.215.40", "93.184.215.40", "93.184.215.40"], "refusing.example": ["93.184.215.42"], "nosix.example": ["93.184.215.43", "2600:1f13:37c::1"], "nohost.example": ["93.184.215.44", "2600:1f13:37c::2"], "nosource.example": ["93.184.215.45", "2600:1f13:37c::3"], "thrown.example": ["93.184.215.50", "93.184.215.51"] };
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    const list = answers[String(host).replace(/\.$/, "")];
    if (!list) return lookup(host, options, callback);
    process.nextTick(callback, null, options && options.all ? list.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })) : list[0], 4);
  };
  let proxy = null;
  try {
    const guard = await guardFor("http://both.example/");
    proxy = await startProxy(() => guard);
    const started = Date.now();
    assert.equal((await askProxy(proxy.port, "http://both.example/x")).body, "site /x");
    // The answer took 0.28 s here, the quarter second before the next address
    // and a moment (a load of about 20): 5 s holds on a machine eighteen times
    // slower, where an address tried after another's 30 s took them.
    assert.ok(Date.now() - started < 5_000, `the answer took ${Date.now() - started} ms`);
    assert.deepEqual(made.slice(0, 2), ["93.184.215.40:80", "93.184.215.41:80"]);
    assert.ok(silent.every((socket) => socket.destroyed));
    // A host that refuses: tried once, and failed at once.
    made.length = 0;
    const refusedAt = Date.now();
    assert.equal(await unanswered(proxy.port, "http://refusing.example/"), "ECONNRESET");
    // Refused in 7 ms here (a load of about 20): 2 s holds on a machine many
    // times slower.
    assert.ok(Date.now() - refusedAt < 2_000, `the refusal took ${Date.now() - refusedAt} ms`);
    assert.deepEqual(made, ["93.184.215.42:80"]);
    assert.equal(proxy.unreached.get("refusing.example:80"), "ECONNREFUSED");
    // A host none of whose addresses answers, its one address given three
    // times: tried, then twice more a quarter of a second apart, then no
    // more, and ended with the proxy.
    made.length = 0;
    silent.length = 0;
    const asked = askProxy(proxy.port, "http://silent.example/y").then(() => "answered", (err) => err.code);
    // The proxy's tries come a quarter of a second apart, the last 0.5 s in:
    // the wait leaves 0.7 s more for the request to reach the proxy, which took
    // a millisecond here.
    await sleep(1_200);
    assert.deepEqual(made, ["93.184.215.40:80", "93.184.215.40:80", "93.184.215.40:80"]);
    proxy.close();
    assert.equal(await asked, "ECONNRESET");
    await sleep(600);
    assert.equal(made.length, 3);
    assert.deepEqual(silent.map((socket) => socket.destroyed), [true, true, true]);
    // A host whose IPv6 address this machine has no way to, and whose IPv4
    // address's connections the network loses: the IPv6 address is tried
    // once, and the two more connections go to the IPv4 address, the first
    // as soon as the IPv6 one has failed, a quarter of a second in.
    proxy = await startProxy(() => guard);
    made.length = 0;
    silent.length = 0;
    const lost = askProxy(proxy.port, "http://nosix.example/z").then(() => "answered", (err) => err.code);
    // The proxy's tries come a quarter of a second apart, the last 0.5 s in:
    // the wait leaves 0.7 s more for the request to reach the proxy, which took
    // a millisecond here.
    await sleep(1_200);
    assert.deepEqual(made, ["93.184.215.43:80", "2600:1f13:37c::1:80", "93.184.215.43:80", "93.184.215.43:80"]);
    assert.equal(madeByFailure, 3, "the next connection started as soon as the IPv6 one failed");
    proxy.close();
    assert.equal(await lost, "ECONNRESET");
    // The same for an IPv6 address this machine has no route to, and for
    // one it has no address to send from.
    for (const [host, six, ip] of [["nohost.example", "2600:1f13:37c::2", "93.184.215.44"], ["nosource.example", "2600:1f13:37c::3", "93.184.215.45"]]) {
      proxy = await startProxy(() => guard);
      made.length = 0;
      madeByFailure = 0;
      const gone = askProxy(proxy.port, `http://${host}/z`).then(() => "answered", (err) => err.code);
      // The proxy's tries come a quarter of a second apart, the last 0.5 s in:
      // the wait leaves 0.7 s more for the request to reach the proxy, which took
      // a millisecond here.
      await sleep(1_200);
      assert.deepEqual(made, [`${ip}:80`, `${six}:80`, `${ip}:80`, `${ip}:80`], host);
      assert.equal(madeByFailure, 3, `${host}: the next connection started as soon as the IPv6 one failed`);
      proxy.close();
      assert.equal(await gone, "ECONNRESET");
    }
    // An address the system will not connect to at all is not asked again:
    // the next is tried at once, and the two more go to it.
    proxy = await startProxy(() => guard);
    made.length = 0;
    const thrown = askProxy(proxy.port, "http://thrown.example/z").then(() => "answered", (err) => err.code);
    // The proxy's tries come a quarter of a second apart, the last 0.5 s in:
    // the wait leaves 0.7 s more for the request to reach the proxy, which took
    // a millisecond here.
    await sleep(1_200);
    assert.deepEqual(made, ["93.184.215.50:80", "93.184.215.51:80", "93.184.215.51:80", "93.184.215.51:80"]);
    proxy.close();
    assert.equal(await thrown, "ECONNRESET");
  } finally {
    dialer.connect = before;
    dns.lookup = lookup;
    if (proxy) proxy.close();
    site.server.close();
  }
});

// A connection the network loses costs a page nothing: the proxy starts
// another beside it, as the browser does. With one connection to the
// site's one address, which the network lost, the page waited 30 s and was
// left out with net::ERR_TIMED_OUT, where 0.1.3's browser took it at once.
// Here every other connection to the site is lost, the first among them.
test("a connection the network loses has another started beside it, and the page comes at once", { timeout: 60_000 }, async () => {
  const site = await serve((req, res) => res.end(`site ${req.url}`));
  const before = dialer.connect;
  let n = 0;
  const lost = [];
  dialer.connect = (options) => {
    if (n++ % 2 === 0) {
      const socket = new net.Socket();
      lost.push(socket);
      return socket;
    }
    return before({ ...options, host: "127.0.0.1", port: Number(new URL(site.origin).port), family: 4 });
  };
  const lookup = dns.lookup;
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    if (String(host).replace(/\.$/, "") !== "lossy.example") return lookup(host, options, callback);
    process.nextTick(callback, null, options && options.all ? [{ address: "93.184.215.50", family: 4 }] : "93.184.215.50", 4);
  };
  let proxy = null;
  try {
    const guard = await guardFor("http://lossy.example/");
    proxy = await startProxy(() => guard);
    for (const path of ["/a", "/b", "/c"]) {
      const started = Date.now();
      assert.equal((await askProxy(proxy.port, `http://lossy.example${path}`)).body, `site ${path}`);
      // Each page took 0.26 s here (a load of about 20), the quarter second
      // before the connection beside it and a moment: 5 s holds on a machine
      // nineteen times slower, where a connection waited out its 30 s.
      assert.ok(Date.now() - started < 5_000, `${path} took ${Date.now() - started} ms`);
    }
    assert.ok(lost.length >= 3 && lost.every((socket) => socket.destroyed));
    // A host whose one address refuses the connection started beside the
    // lost one is not waited for: it refuses, and the request fails then.
    n = 0;
    dialer.connect = (options) => {
      if (n++ === 0) {
        const socket = new net.Socket();
        lost.push(socket);
        return socket;
      }
      return refused(options);
    };
    const started = Date.now();
    assert.equal(await unanswered(proxy.port, "http://lossy.example/d"), "ECONNRESET");
    // Refused in 0.25 s here (a load of about 20): 5 s holds on a machine twenty
    // times slower.
    assert.ok(Date.now() - started < 5_000, `the refusal took ${Date.now() - started} ms`);
    assert.equal(proxy.unreached.get("lossy.example:80"), "ECONNREFUSED");
  } finally {
    dialer.connect = before;
    dns.lookup = lookup;
    if (proxy) proxy.close();
    site.server.close();
  }
});

// In a network namespace of the test's own that loses every other
// connection to the site whole, its first among them, the kit's own command
// takes the page at once, where the proxy's one connection was lost and the
// run failed after 30 s with net::ERR_TIMED_OUT, while 0.1.3's browser took
// it. With nftables (see network.js).
const noLossy = (() => {
  if (process.platform !== "linux") return "network namespaces are Linux's";
  const probe = spawnSync("unshare", ["-rn", "sh", "-c", `ip link add d0 type dummy && nft add table inet probe && unshare -U --map-user=${process.getuid()} --map-group=${process.getgid()} true`], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) return `no nftables in a network namespace of the test's own here (unshare -rn with ip, nft and unshare -U --map-user: ${String(probe.stderr || probe.error || probe.status).trim().slice(0, 200)})`;
  return false;
})();

test("on a network that loses every other connection to a site, the page is taken at once", { skip: noBrowser || noLossy, timeout: 200_000 }, async () => {
  const root = tempDir();
  try {
    const folder = path.join(root, "shots");
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const child = spawn("unshare", ["-rn", process.execPath, path.join(__dirname, "network.js"), "lossy", String(process.getuid()), String(process.getgid()), cli, folder], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 190_000);
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    let told = null;
    try {
      told = JSON.parse(out.trim().split("\n").pop());
    } catch {
      assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
    }
    assert.equal(told.status, 0, told.said || told.failed || err);
    assert.deepEqual(told.manifest.pages.map((page) => page.title), ["Acme | Tools"]);
    // The run took 4.6 s here (a load of about 20), where one that waited for a
    // lost connection failed after 30 s: 25 s holds on a machine five times
    // slower.
    assert.ok(told.took < 25_000, `the run took ${told.took} ms`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The run's process ends as soon as the run has saved, whatever the proxy
// still waits on: here a page's picture is on a host whose four addresses
// do not answer, each a connection the system is still making, which keeps
// the process alive until it is ended. With each tried in turn for 30 s
// and none ended with the proxy, the process lived on two minutes after
// it had saved, where 0.1.3's ended with its browser.
test("the run's process ends once the run has saved, with a picture on a host that does not answer", { skip: noBrowser, timeout: 150_000 }, async () => {
  const root = tempDir();
  const preload = path.join(root, "stuck.js");
  fs.writeFileSync(
    preload,
    `const dns = require("dns");
const net = require("net");
const { dialer } = require(${JSON.stringify(require.resolve("../skills/easyscreenshotkit/scripts/lib/proxy"))});
const stuck = ["93.184.215.30", "93.184.215.31", "93.184.215.32", "93.184.215.33"];
const lookup = dns.lookup;
dns.lookup = (host, options, callback) => {
  if (typeof options === "function") [options, callback] = [{}, options];
  if (String(host).replace(/\\.$/, "") !== "stuck.example") return lookup(host, options, callback);
  process.nextTick(callback, null, options && options.all ? stuck.map((address) => ({ address, family: 4 })) : stuck[0], 4);
};
const connect = dialer.connect;
dialer.connect = (options) => {
  if (!stuck.includes(options.host)) return connect(options);
  const socket = new net.Socket();
  const held = setInterval(() => {}, 1000);
  const destroy = socket.destroy;
  socket.destroy = function (...args) {
    clearInterval(held);
    return destroy.apply(this, args);
  };
  return socket;
};
`,
  );
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end();
    res.writeHead(200, html).end(`<!doctype html><title>Acme | Tools</title><h1>Acme</h1><p>Tools for teams.</p><img src="http://stuck.example/ad.png"><div style="height:1400px"></div>`);
  });
  try {
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const child = spawn(process.execPath, ["--require", preload, cli, `${origin}/`, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "shots")], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let saved = 0;
    child.stdout.on("data", (d) => {
      out += d;
      if (!saved && /Saved 1 page of 127\.0\.0\.1/.test(out)) saved = Date.now();
    });
    child.stderr.on("data", (d) => (err += d));
    const killer = setInterval(() => saved && Date.now() - saved > 20_000 && child.kill("SIGKILL"), 500);
    const status = await new Promise((resolve) => child.on("close", resolve));
    clearInterval(killer);
    const ended = Date.now();
    assert.equal(status, 0, `${out}\n${err}`);
    assert.ok(saved, out);
    assert.ok(ended - saved < 3_000, `the process ended ${ended - saved} ms after it saved`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A run whose page has a picture that comes after 4 MB of informational
// heads, with --timeout 60, ends well, the picture drawn: the proxy's
// reading of those heads took the run's main thread for hours, so the run
// heard neither its --timeout nor a signal, and a SIGTERM was heard 66 s
// late with 1.5 MB of them. The run is killed at 100 s.
test("a run whose picture comes after megabytes of informational heads ends well within its --timeout", { skip: noBrowser, timeout: 150_000 }, async () => {
  const root = tempDir();
  const head = "HTTP/1.1 100 Continue\r\n\r\n";
  const png = pngOf(40, 30, () => [0, 160, 0]);
  const flood = Buffer.concat([Buffer.alloc(head.length * 168_000).fill(head), Buffer.from(`HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: ${png.length}\r\n\r\n`), png]);
  const site = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (data) => {
      const target = data.toString("latin1").split(" ")[1];
      if (target === "/flood.png") return socket.end(flood);
      const body = `<!doctype html><title>Acme | Tools</title><h1>Acme</h1><p>Tools for teams.</p><img src="/flood.png" onload="document.title = 'Acme | Drawn'"><div style="height:1400px"></div>`;
      socket.end(`HTTP/1.1 ${target === "/" ? "200 OK" : "404 Not Found"}\r\nContent-Type: text/html\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    });
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  try {
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const child = spawn(process.execPath, [cli, `http://127.0.0.1:${site.address().port}/`, "--pages", "1", "--sizes", "desktop", "--timeout", "60", "--json", "--out", path.join(root, "shots")], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const killer = setTimeout(() => child.kill("SIGKILL"), 100_000);
    const status = await new Promise((resolve) => child.on("close", (code, signal) => resolve(code === null ? signal : code)));
    clearTimeout(killer);
    assert.equal(status, 0, `${out}\n${err}`);
    assert.equal(JSON.parse(out).pages[0].title, "Acme | Drawn");
  } finally {
    site.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A site's answer to a plain http request reaches the browser as the site
// sent it, with Connection: close put in after the status line of the
// request's own answer, past an informational one before it, so the
// browser opens a new connection for its next request; a request on that
// connection all the same is ended unanswered, as the browser sends it
// again on a new one. A site that kept its connection open past its answer
// could otherwise have had the browser read what it sent later as the
// answer to another request.
test("the proxy passes a site's answer on as it came, telling the browser to close that connection", { timeout: 30_000 }, async () => {
  const site = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (data) => {
      const target = data.toString("latin1").split(" ")[1];
      if (target === "/hints") return socket.write("HTTP/1.1 103 Early Hints\r\nLink: </x.css>; rel=preload\r\n\r\nHTTP/1.1 200 OK\r\nConnection: keep-alive\r\nContent-Length: 5\r\n\r\nhints");
      // Bare line feeds, a folded header and a space before a colon, which
      // Node.js's parser refuses, and the connection kept open.
      socket.write("HTTP/1.1 200 Fine\nX-Folded: a\n b\nX-Spaced : 1\nConnection: keep-alive\nContent-Length: 4\n\nbody");
    });
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const guard = await guardFor(`${origin}/`);
  const proxy = await startProxy(() => guard);
  // What the proxy sends back on one connection for two requests written on
  // it, the second once the first's answer is in.
  const twice = (first, second, { raw = false } = {}) =>
    new Promise((resolve) => {
      const socket = net.connect(proxy.port, "127.0.0.1", () => socket.write(`GET ${first} HTTP/1.1\r\nHost: ${new URL(first).host}\r\n\r\n`));
      let got = "";
      let sent = false;
      socket.on("data", (data) => {
        got += data.toString("latin1");
        if (!sent && /\r?\n\r?\n(body|hints)$/.test(got)) {
          sent = true;
          socket.write(raw ? second : `GET ${second} HTTP/1.1\r\nHost: ${new URL(second).host}\r\n\r\n`);
        }
      });
      socket.on("error", () => {});
      socket.on("close", () => resolve(got));
      // A connection the proxy left open after that.
      setTimeout(() => {
        resolve(`${got} (the connection was left open)`);
        socket.destroy();
      }, 5_000);
    });
  try {
    assert.equal(await twice(`${origin}/plain`, `${origin}/again`), "HTTP/1.1 200 Fine\nConnection: close\nProxy-Connection: close\nX-Folded: a\n b\nX-Spaced : 1\nConnection: keep-alive\nContent-Length: 4\n\nbody");
    // What is no request at all on that connection ends it too, with no
    // answer of the proxy's own put in the site's.
    assert.equal(await twice(`${origin}/plain`, "no request\r\n\r\n", { raw: true }), "HTTP/1.1 200 Fine\nConnection: close\nProxy-Connection: close\nX-Folded: a\n b\nX-Spaced : 1\nConnection: keep-alive\nContent-Length: 4\n\nbody");
    assert.equal(await twice(`${origin}/hints`, `${origin}/again`), "HTTP/1.1 103 Early Hints\r\nLink: </x.css>; rel=preload\r\n\r\nHTTP/1.1 200 OK\r\nConnection: close\r\nProxy-Connection: close\r\nConnection: keep-alive\r\nContent-Length: 5\r\n\r\nhints");
  } finally {
    proxy.close();
    site.close();
  }
});

// What the proxy sends back for requests written on a connection of its own,
// as raw bytes, given up on after ms: what came by then, and whether the
// proxy had closed the connection.
function rawFor(port, request, ms) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => socket.write(Buffer.from(request, "latin1")));
    const parts = [];
    const timer = setTimeout(() => {
      socket.destroy();
      resolve({ got: Buffer.concat(parts), closed: false });
    }, ms);
    socket.on("data", (data) => parts.push(data));
    socket.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    socket.on("close", () => {
      clearTimeout(timer);
      resolve({ got: Buffer.concat(parts), closed: true });
    });
  });
}

// What the proxy sends back for one request written on a connection of its
// own, as raw bytes, the connection closed by the proxy.
function rawThrough(port, request) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => socket.write(Buffer.from(request, "latin1")));
    const parts = [];
    socket.on("data", (data) => parts.push(data));
    socket.on("error", reject);
    socket.on("close", () => resolve(Buffer.concat(parts)));
  });
}

// The status line of the request's own answer is found where the browser
// finds it, and the two lines go in after it: past a line break or other
// bytes before HTTP, with no version, with no space before its code or no
// code at all, as Chrome reads each of those as a status of 200 and sent its
// next request on such a connection; past informational answers, a status
// from 100 to 199 however its code is written, an empty line ending such a
// head with or without carriage returns; and not after a head whose code is
// written after a tab, which the browser reads as 200 too.
test("the proxy finds the status line of a site's answer where the browser finds it", { timeout: 30_000 }, async () => {
  const sent = {
    junk: "\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok",
    cased: "hTtP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok",
    noversion: "HTTP 200 OK\r\nContent-Length: 2\r\n\r\nok",
    nospace: "HTTP/1.1200 OK\r\nContent-Length: 2\r\n\r\nok",
    nocode: "HTTP/1.1 OK\r\nContent-Length: 2\r\n\r\nok",
    spaces: "HTTP/1.1  100  Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok",
    zeros: "HTTP/1.1 0100 Continue\n\nHTTP/1.1 200 OK\nContent-Length: 2\n\nok",
    mixed: "HTTP/1.1 102 Processing\nX-A: 1\n\r\nHTTP/1.1 101 Switching\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok",
    tab: "HTTP/1.1\t100 Continue\r\n\r\nok",
    none: "SSH-2.0-OpenSSH_9.6\r\n",
  };
  const site = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (data) => socket.end(Buffer.from(sent[data.toString("latin1").split(" ")[1].slice(1)], "latin1")));
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const guard = await guardFor(`${origin}/`);
  const proxy = await startProxy(() => guard);
  const lines = (end) => `Connection: close${end}Proxy-Connection: close${end}`;
  // Each answer with the two lines after the given part of it, or as it came.
  const expected = {
    junk: ["\r\nHTTP/1.1 200 OK\r\n", "\r\n"],
    cased: ["hTtP/1.1 200 OK\r\n", "\r\n"],
    noversion: ["HTTP 200 OK\r\n", "\r\n"],
    nospace: ["HTTP/1.1200 OK\r\n", "\r\n"],
    nocode: ["HTTP/1.1 OK\r\n", "\r\n"],
    spaces: ["HTTP/1.1  100  Continue\r\n\r\nHTTP/1.1 200 OK\r\n", "\r\n"],
    zeros: ["HTTP/1.1 0100 Continue\n\nHTTP/1.1 200 OK\n", "\n"],
    mixed: ["HTTP/1.1 102 Processing\nX-A: 1\n\r\nHTTP/1.1 101 Switching\r\n\r\nHTTP/1.1 200 OK\r\n", "\r\n"],
    tab: ["HTTP/1.1\t100 Continue\r\n", "\r\n"],
    none: null,
  };
  try {
    for (const [shape, answer] of Object.entries(sent)) {
      const got = (await rawThrough(proxy.port, `GET ${origin}/${shape} HTTP/1.1\r\nHost: ${new URL(origin).host}\r\n\r\n`)).toString("latin1");
      const at = expected[shape];
      assert.equal(got, at ? `${at[0]}${lines(at[1])}${answer.slice(at[0].length)}` : answer, shape);
    }
  } finally {
    proxy.close();
    site.close();
  }
});

// The proxy's reader of a site's answer (see closing() in proxy.js) reads
// each byte once, as it comes, in whatever parts it comes: every shape of
// the test above, and a status line with four bytes before HTTP, one with
// no space at all and one with a carriage return inside it, which the
// browser ends there, give the same bytes fed one byte a part and in two
// parts at every split as whole. A reader that forgot a line feed at the
// end of a part, looked for HTTP at the first four bytes only, read a status
// line past a carriage return in it or took one with no space for none
// passed every test that gave it an answer whole, or in the large parts one
// write makes.
const SHAPES = {
  junk: ["\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok", "\r\nHTTP/1.1 200 OK\r\n", "\r\n"],
  four: ["\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok", "\r\n\r\nHTTP/1.1 200 OK\r\n", "\r\n"],
  cased: ["hTtP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok", "hTtP/1.1 200 OK\r\n", "\r\n"],
  noversion: ["HTTP 200 OK\r\nContent-Length: 2\r\n\r\nok", "HTTP 200 OK\r\n", "\r\n"],
  nospace: ["HTTP/1.1200 OK\r\nContent-Length: 2\r\n\r\nok", "HTTP/1.1200 OK\r\n", "\r\n"],
  bare: ["HTTP/1.1\r\nContent-Length: 2\r\n\r\nok", "HTTP/1.1\r\n", "\r\n"],
  nocode: ["HTTP/1.1 OK\r\nContent-Length: 2\r\n\r\nok", "HTTP/1.1 OK\r\n", "\r\n"],
  inside: ["HTTP/1.1\r 100 Continue\r\nContent-Length: 2\r\n\r\nok", "HTTP/1.1\r 100 Continue\r\n", "\r\n"],
  spaces: ["HTTP/1.1  100  Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok", "HTTP/1.1  100  Continue\r\n\r\nHTTP/1.1 200 OK\r\n", "\r\n"],
  zeros: ["HTTP/1.1 0100 Continue\n\nHTTP/1.1 200 OK\nContent-Length: 2\n\nok", "HTTP/1.1 0100 Continue\n\nHTTP/1.1 200 OK\n", "\n"],
  mixed: ["HTTP/1.1 102 Processing\nX-A: 1\n\r\nHTTP/1.1 101 Switching\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok", "HTTP/1.1 102 Processing\nX-A: 1\n\r\nHTTP/1.1 101 Switching\r\n\r\nHTTP/1.1 200 OK\r\n", "\r\n"],
  continued: ["HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok", "HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\n", "\r\n"],
  tab: ["HTTP/1.1\t100 Continue\r\n\r\nok", "HTTP/1.1\t100 Continue\r\n", "\r\n"],
  none: ["SSH-2.0-OpenSSH_9.6\r\n", null],
};

// How much of the main thread's CPU time has gone since `from`: judged so, as
// a busy machine makes the clock longer, or the process's where Node.js has
// no count of a thread's.
const cpuSince = (from) => (process.threadCpuUsage ? process.threadCpuUsage(from) : process.cpuUsage(from));

// What the reader gives for an answer that comes in `parts`: the bytes it
// passes on, as text.
function readInParts(parts) {
  const reader = closing();
  const out = [];
  let passing = false;
  for (const part of parts) {
    if (passing) out.push(part);
    else {
      const marked = reader.read(part);
      if (marked) {
        passing = true;
        out.push(marked);
      }
    }
  }
  if (!passing) out.push(reader.held());
  return Buffer.concat(out).toString("latin1");
}

test("the proxy's reader of an answer gives the same bytes whatever parts the answer comes in", () => {
  const lines = (end) => `Connection: close${end}Proxy-Connection: close${end}`;
  for (const [shape, [answer, part, end]] of Object.entries(SHAPES)) {
    const expected = part === null ? answer : `${part}${lines(end)}${answer.slice(part.length)}`;
    const bytes = Buffer.from(answer, "latin1");
    assert.equal(readInParts([bytes]), expected, `${shape}, whole`);
    assert.equal(readInParts([...bytes].map((byte) => Buffer.from([byte]))), expected, `${shape}, a byte a part`);
    for (let at = 1; at < bytes.length; at++) assert.equal(readInParts([bytes.subarray(0, at), bytes.subarray(at)]), expected, `${shape}, split at ${at}`);
  }
});

// Each head read once: 9,000 informational heads, each a part of its own, as
// a site writes them when it writes each once the last was read, cost the
// reader a moment of the main thread. Read again from the answer's first
// byte for each part that came, they took it twelve seconds. Judged by the
// main thread's CPU time, as the reader's looks at a byte have no count a
// test can read: the heads took 18 to 22 ms here (5 runs at a load of about
// 20), so the bound of 500 ms holds on a machine twenty times slower.
test("the proxy's reader reads each byte once, however many parts an answer comes in", () => {
  const head = Buffer.from("HTTP/1.1 100 Continue\r\n\r\n", "latin1");
  const final = Buffer.from("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok", "latin1");
  const reader = closing();
  const before = cpuSince();
  let marked = null;
  for (let i = 0; i < 9_000 && !marked; i++) marked = reader.read(head);
  assert.equal(marked, null);
  marked = reader.read(final);
  const spent = cpuSince(before);
  assert.ok((spent.user + spent.system) / 1000 < 500, `the reader took ${Math.round((spent.user + spent.system) / 1000)} ms of the main thread`);
  assert.equal(marked.length, head.length * 9_000 + final.length + 44);
  assert.equal(marked.subarray(-final.length - 44).toString("latin1"), "HTTP/1.1 200 OK\r\nConnection: close\r\nProxy-Connection: close\r\nContent-Length: 2\r\n\r\nok");
});

// The reader puts the two lines in after the status line of the request's
// own answer where that line ends within the answer's first HEADERS_MAX
// bytes, 256 KB, and passes the answer as it came where it ends past them,
// whatever parts the answer comes in: an answer with an informational head
// of 300 KB, one whose status line ends at the limit's last byte and one
// whose status line ends a byte past it give the same bytes fed whole, in
// parts of one size and in two parts split at each byte around the end of
// the informational head, the end of the status line and the limit. Where
// the reader went by how much of the answer had come when it looked, the one
// with the large head got the two lines fed whole and went as it came in
// smaller parts, so the test below, whose site sends it at once, failed now
// and then.
test("the proxy's reader puts the two lines in by where the status line of the request's own answer ends, whatever parts the answer comes in", () => {
  const MAX = 256 * 1024;
  const status = "HTTP/1.1 200 OK\r\n";
  const final = `${status}Content-Length: 2\r\n\r\nok`;
  const answer = (pad) => `HTTP/1.1 100 Continue\r\nX-Big: ${"a".repeat(pad)}\r\n\r\n${final}`;
  // The bytes of answer(pad) up to the end of the status line of its answer.
  const end = (pad) => answer(pad).length - final.length + status.length;
  const cases = { "an informational head of 300 KB": 300_000, "a status line that ends at the limit's last byte": MAX - end(0), "a status line that ends a byte past the limit": MAX - end(0) + 1 };
  for (const [name, pad] of Object.entries(cases)) {
    const text = answer(pad);
    const within = end(pad) <= MAX;
    const expected = within ? `${text.slice(0, end(pad))}Connection: close\r\nProxy-Connection: close\r\n${text.slice(end(pad))}` : text;
    const bytes = Buffer.from(text, "latin1");
    const gives = (parts, how) => assert.ok(readInParts(parts) === expected, `${name}, ${how}: the reader did not give the answer ${within ? "with the two lines put in" : "as it came"}`);
    gives([bytes], "whole");
    for (const size of [1000, 4096, 65_536, 100_000, 131_072]) {
      const parts = [];
      for (let at = 0; at < bytes.length; at += size) parts.push(bytes.subarray(at, at + size));
      gives(parts, `in parts of ${size} bytes`);
    }
    const splits = new Set();
    for (const near of [end(pad) - status.length, end(pad), MAX]) for (let at = near - 16; at <= near + 16; at++) if (at > 0 && at < bytes.length) splits.add(at);
    for (const at of splits) gives([bytes.subarray(0, at), bytes.subarray(at)], `split at ${at}`);
  }
});

// A site that answers with informational heads, one after another, before
// its own answer costs the proxy next to nothing of the run's main thread,
// and its answer reaches the browser: under HEADERS_MAX of them with the two
// lines put in after its status line, and past it as it came, one head as
// long as that too. Read from the
// start of the answer again for each part that came, 256 KB of "HTTP/1.1 100
// Continue" heads held the main thread more than two seconds and a megabyte
// of them two minutes, in which the run heard neither its --timeout nor a
// signal. Judged by the main thread's own CPU time (see cpuSince()), which
// counts the test's own server and client too: each answer took 8 to 40 ms
// here (5 runs at a load of about 20), so the bound of 500 ms holds on a
// machine twelve times slower.

test("a site that answers with many informational heads before its answer costs the proxy little, and the answer goes through", { timeout: 60_000 }, async () => {
  const head = "HTTP/1.1 100 Continue\r\n\r\n";
  const final = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok";
  const sizes = { under: 10_000, over: 160_000 };
  // One informational head of its own past HEADERS_MAX, a header of 300 KB.
  const huge = `HTTP/1.1 100 Continue\r\nX-Big: ${"a".repeat(300_000)}\r\n\r\n${final}`;
  const site = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (data) => {
      const asked = data.toString("latin1").split(" ")[1].slice(1);
      if (asked === "huge") return socket.end(huge);
      socket.end(Buffer.concat([Buffer.alloc(head.length * sizes[asked]).fill(head), Buffer.from(final)]));
    });
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const guard = await guardFor(`${origin}/`);
  const proxy = await startProxy(() => guard);
  try {
    // 244 KB of heads: the two lines go in after the answer's status line.
    let before = cpuSince();
    const under = await rawThrough(proxy.port, `GET ${origin}/under HTTP/1.1\r\nHost: ${new URL(origin).host}\r\n\r\n`);
    let spent = cpuSince(before);
    assert.ok((spent.user + spent.system) / 1000 < 500, `the proxy took ${Math.round((spent.user + spent.system) / 1000)} ms of the main thread`);
    assert.equal(under.length, head.length * sizes.under + final.length + 44);
    assert.equal(under.subarray(-final.length - 44).toString("latin1"), "HTTP/1.1 200 OK\r\nConnection: close\r\nProxy-Connection: close\r\nContent-Length: 2\r\n\r\nok");
    // 3.9 MB of them: past HEADERS_MAX, the answer goes as it came.
    before = cpuSince();
    const over = await rawThrough(proxy.port, `GET ${origin}/over HTTP/1.1\r\nHost: ${new URL(origin).host}\r\n\r\n`);
    spent = cpuSince(before);
    assert.ok((spent.user + spent.system) / 1000 < 500, `the proxy took ${Math.round((spent.user + spent.system) / 1000)} ms of the main thread`);
    assert.equal(over.length, head.length * sizes.over + final.length);
    assert.equal(over.subarray(-final.length).toString("latin1"), final);
    // One head past it goes as it came too.
    assert.equal((await rawThrough(proxy.port, `GET ${origin}/huge HTTP/1.1\r\nHost: ${new URL(origin).host}\r\n\r\n`)).toString("latin1"), huge);
  } finally {
    proxy.close();
    site.close();
  }
});

// A request reaches the site as the browser wrote it, byte for byte: a
// header past ASCII, as a cookie a page set with document.cookie or a value
// a fetch() gave, which went as UTF-8 with each such byte as two, so the
// site got "JosÃ©" for a cookie of "José"; a header that holds a control
// character or DEL, which the proxy answered 400 itself; and a body, with a
// Content-Length, a large one, and one sent in chunks, sent in chunks again
// with no Content-Length beside it. A header with a NUL byte, which no
// browser sends, is refused. The path and query go as the browser wrote
// them too, a ? with nothing after it included, which the URL parser's own
// form of them dropped, so a page's fetch("/ask?") reached the site as /ask.
test("the proxy passes a request on byte for byte, its headers past ASCII or with control characters and its body", { timeout: 30_000 }, async () => {
  const heads = [];
  const bodies = [];
  const targets = [];
  const site = http.createServer({ insecureHTTPParser: true }, (req, res) => {
    const named = (name) => Buffer.from(req.rawHeaders[req.rawHeaders.findIndex((one, i) => i % 2 === 0 && one.toLowerCase() === name) + 1] || "", "latin1").toString("hex");
    targets.push(req.url);
    heads.push({ cookie: named("cookie"), name: named("x-name"), del: named("x-del"), c0: named("x-c0"), length: req.headers["content-length"], chunked: req.headers["transfer-encoding"] });
    const parts = [];
    req.on("data", (data) => parts.push(data));
    req.on("end", () => {
      const body = Buffer.concat(parts);
      bodies.push({ length: body.length, sha: crypto.createHash("sha256").update(body).digest("hex").slice(0, 16) });
      res.end("taken");
    });
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const host = new URL(origin).host;
  const guard = await guardFor(`${origin}/`);
  const proxy = await startProxy(() => guard);
  const hash = (text) => crypto.createHash("sha256").update(Buffer.from(text, "latin1")).digest("hex").slice(0, 16);
  try {
    const got = await rawThrough(proxy.port, `GET ${origin}/headers HTTP/1.1\r\nHost: ${host}\r\nCookie: n=Jos\xc3\xa9\r\nX-Name: caf\xe9\r\nX-Del: a\x7fb\r\nX-C0: a\x01b\r\n\r\n`);
    assert.match(got.toString("latin1"), /^HTTP\/1\.1 200 OK\r\n[\s\S]*taken$/);
    assert.deepEqual(heads.shift(), { cookie: "6e3d4a6f73c3a9", name: "636166e9", del: "617f62", c0: "610162", length: undefined, chunked: undefined });
    assert.deepEqual(bodies.shift(), { length: 0, sha: hash("") });
    // Each as Chrome writes it, its escapes kept as they are; a fragment,
    // which no browser sends, is left out, and a target written as no
    // browser writes one, with no path or with a \ in it, goes in the URL
    // parser's form.
    const asked = [
      ["/ask?", "/ask?"],
      ["/ask?#", "/ask?"],
      ["/q?a=%27b%27&e={f}&g=^h|i&l=%zz", "/q?a=%27b%27&e={f}&g=^h|i&l=%zz"],
      ["/p%7Bx%7D%60y%60'v", "/p%7Bx%7D%60y%60'v"],
      ["/s%2e/t", "/s%2e/t"],
      ["?only", "/?only"],
      ["/a\\b", "/a/b"],
    ];
    for (const [target] of asked) {
      assert.match((await rawThrough(proxy.port, `GET ${origin}${target} HTTP/1.1\r\nHost: ${host}\r\n\r\n`)).toString("latin1"), /taken$/);
      heads.shift();
      bodies.shift();
    }
    const large = "x".repeat(200_000);
    for (const [body, framed] of [
      ["hello world", `Content-Length: 11\r\n\r\nhello world`],
      [large, `Content-Length: ${large.length}\r\n\r\n${large}`],
      ["hello world", "Transfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n"],
    ]) {
      const answered = await rawThrough(proxy.port, `POST ${origin}/form HTTP/1.1\r\nHost: ${host}\r\n${framed}`);
      assert.match(answered.toString("latin1"), /taken$/);
      assert.deepEqual(bodies.shift(), { length: body.length, sha: hash(body) });
      const { length, chunked } = heads.shift();
      assert.deepEqual([length, chunked], framed.startsWith("Transfer-Encoding") ? [undefined, "chunked"] : [String(body.length), undefined]);
    }
    // Content-Length beside chunks: the body goes in chunks, and the length
    // stays behind.
    await rawThrough(proxy.port, `POST ${origin}/form HTTP/1.1\r\nHost: ${host}\r\nContent-Length: 99\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\n\r\n`);
    assert.deepEqual(bodies.shift(), { length: 2, sha: hash("ok") });
    assert.deepEqual([heads[0].length, heads.shift().chunked], [undefined, "chunked"]);
    const nul = await rawThrough(proxy.port, `GET ${origin}/nul HTTP/1.1\r\nHost: ${host}\r\nX-Nul: a\x00b\r\n\r\n`);
    assert.match(nul.toString("latin1"), /^HTTP\/1\.1 400 Bad Request\r\n/);
    assert.deepEqual([heads, bodies], [[], []]);
    assert.deepEqual(targets, ["/headers", ...asked.map(([, reached]) => reached), "/form", "/form", "/form", "/form"]);
  } finally {
    proxy.close();
    site.close();
  }
});

// A request whose rule answers only once the proxy has closed, as a lookup
// that comes late, dials nothing: close() ends the dials under way when it
// is called, and one begun after it would hold the run's process alive
// until it gave up, as a host that does not answer does. Here the lookup
// answers 300 ms after it is asked, and the proxy closes at once.
test("a request whose lookup answers after the proxy has closed dials nothing", { timeout: 30_000 }, async () => {
  const dialed = [];
  const before = dialer.connect;
  dialer.connect = (options) => {
    dialed.push(`${options.host}:${options.port}`);
    return new net.Socket();
  };
  const late = {
    refuses: async () => "",
    lookupFor: () => (hostname, options, callback) => setTimeout(() => callback(null, [{ address: "93.184.215.14", family: 4 }]), 300),
  };
  const proxy = await startProxy(() => late);
  try {
    const plain = rawThrough(proxy.port, "GET http://late.example/ HTTP/1.1\r\nHost: late.example\r\n\r\n").catch((err) => err.code);
    const tunneled = tunnel(proxy.port, "late.example:443").then(({ status, socket }) => {
      socket.destroy();
      return status;
    });
    await sleep(100);
    proxy.close();
    await Promise.all([plain, tunneled]);
    await sleep(500);
    assert.deepEqual(dialed, []);
  } finally {
    dialer.connect = before;
    proxy.close();
  }
});

// A page whose answers Node.js's parser refuses, and the browser reads, is
// taken as the browser reads it, as 0.1.3 took each of these, and so is
// its script that comes the same way: lines that end in a bare line feed,
// Content-Length beside Transfer-Encoding: chunked, a folded header, a
// control character in a value, a space before a header's colon or in its
// name, a chunk's size followed by a space, a status line with no reason,
// an answer whose end is the connection's, HTTP/1.0, an informational
// answer before the page's, a connection kept open, a status under 100 or
// a DEL in the reason, which crashed the run. Through Node.js's parser the
// first six failed with "net::ERR_CONNECTION_FAILED" and the seventh with
// "net::ERR_EMPTY_RESPONSE". An answer with nothing in it, and a connection
// the site resets before it answers, are said so in the browser's own
// words, as 0.1.3 said them. And the browser sends no further request on
// a connection that carried a site's answer, a status line it reads where
// a stricter reading finds none included: a line break before HTTP, no
// version, no space before the code or no code, each with its connection
// kept open, where the browser sent its next request on that connection.
// Each request the proxy takes is counted by the connection it came on.
test("a page whose answers Node.js's parser refuses is taken as the browser reads them, its script with it", { skip: noBrowser, timeout: 150_000 }, async () => {
  setTimeLimit(150_000);
  const page = (shape, script) => (script ? `document.title += " ran";` : `<!doctype html><title>${shape}</title><h1>${shape}</h1><script src="/${shape}.js"></script>`);
  const length = (body) => Buffer.byteLength(body);
  const shapes = {
    lf: (b, t) => `HTTP/1.1 200 OK\nContent-Type: ${t}\nContent-Length: ${length(b)}\n\n${b}`,
    both: (b, t) => `HTTP/1.1 200 OK\r\nContent-Type: ${t}\r\nContent-Length: 999\r\nTransfer-Encoding: chunked\r\n\r\n${length(b).toString(16)}\r\n${b}\r\n0\r\n\r\n`,
    folded: (b, t) => `HTTP/1.1 200 OK\r\nContent-Type: ${t}\r\nX-Folded: a\r\n b\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    control: (b, t) => `HTTP/1.1 200 OK\r\nContent-Type: ${t}\r\nX-Control: a\x01b\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    spacecolon: (b, t) => `HTTP/1.1 200 OK\r\nContent-Type: ${t}\r\nX-Thing : 1\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    spacename: (b, t) => `HTTP/1.1 200 OK\r\nContent-Type: ${t}\r\nX Thing: 1\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    chunkext: (b, t) => `HTTP/1.1 200 OK\r\nContent-Type: ${t}\r\nTransfer-Encoding: chunked\r\n\r\n${length(b).toString(16)} ;ext=1\r\n${b}\r\n0\r\n\r\n`,
    noreason: (b, t) => `HTTP/1.1 200\r\nContent-Type: ${t}\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    closed: (b, t) => `HTTP/1.1 200 OK\r\nContent-Type: ${t}\r\n\r\n${b}`,
    old: (b, t) => `HTTP/1.0 200 OK\r\nContent-Type: ${t}\r\n\r\n${b}`,
    hints: (b, t) => `HTTP/1.1 103 Early Hints\r\nLink: </x.css>; rel=preload\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: ${t}\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    open: (b, t) => `HTTP/1.1 200 OK\r\nContent-Type: ${t}\r\nConnection: keep-alive\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    low: (b, t) => `HTTP/1.1 099 Low\r\nContent-Type: ${t}\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    zero: (b, t) => `HTTP/1.1 000 Zero\r\nContent-Type: ${t}\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    del: (b, t) => `HTTP/1.1 200 O\x7fK\r\nContent-Type: ${t}\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    junk: (b, t) => `\r\nHTTP/1.1 200 OK\r\nContent-Type: ${t}\r\nConnection: keep-alive\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    noversion: (b, t) => `HTTP 200 OK\r\nContent-Type: ${t}\r\nConnection: keep-alive\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    nospace: (b, t) => `HTTP/1.1200 OK\r\nContent-Type: ${t}\r\nConnection: keep-alive\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    nocode: (b, t) => `HTTP/1.1 OK\r\nContent-Type: ${t}\r\nConnection: keep-alive\r\nContent-Length: ${length(b)}\r\n\r\n${b}`,
    empty: () => "",
    reset: () => "",
  };
  const site = net.createServer((socket) => {
    socket.on("error", () => {});
    let got = "";
    socket.on("data", (data) => {
      got += data.toString("latin1");
      if (!got.includes("\r\n\r\n")) return;
      const target = got.split(" ")[1];
      const script = target.endsWith(".js");
      const shape = target.slice(1).replace(/\.js$/, "");
      if (!shapes[shape]) return socket.end("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
      // A connection the site resets before it answers.
      if (shape === "reset") return void socket.resetAndDestroy();
      // The connection kept open is the site's to close, a moment later.
      const answer = Buffer.from(shapes[shape](page(shape, script), script ? "text/javascript" : "text/html"), "latin1");
      if (["open", "junk", "noversion", "nospace", "nocode"].includes(shape)) return void socket.write(answer, () => setTimeout(() => socket.destroy(), 3_000));
      socket.end(answer);
    });
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  let chrome = null;
  // The proxy's own server, taken as it is made, and the addresses of the
  // requests each connection of the browser's brought it.
  const made = http.createServer;
  let proxyServer = null;
  http.createServer = function (...args) {
    const server = made.apply(this, args);
    proxyServer = proxyServer || server;
    return server;
  };
  const asked = new Map();
  try {
    try {
      chrome = await launch({ guard: await guardFor(`${origin}/`) });
    } finally {
      http.createServer = made;
    }
    proxyServer.on("request", (req) => asked.set(req.socket, [...(asked.get(req.socket) || []), req.url.replace(origin, "")]));
    const took = {};
    for (const shape of Object.keys(shapes)) {
      const tab = await openTab(chrome, DESKTOP);
      try {
        const { status } = await navigate(tab, `${origin}/${shape}`);
        let title = "";
        for (let i = 0; i < 40 && !/ ran$/.test(title); i++) {
          ({ result: { value: title } } = await tab.send("Runtime.evaluate", { expression: "document.title", returnByValue: true }));
          if (!/ ran$/.test(title)) await sleep(100);
        }
        took[shape] = `${status} ${title}`;
      } catch (err) {
        took[shape] = err.message.replace(origin, "<site>");
      } finally {
        await closeTab(chrome, tab);
      }
    }
    const expected = Object.fromEntries(Object.keys(shapes).map((shape) => [shape, `200 ${shape} ran`]));
    Object.assign(expected, { low: "99 low ran", zero: "0 zero ran", empty: "Could not open <site>/empty: net::ERR_EMPTY_RESPONSE.", reset: "Could not open <site>/reset: net::ERR_CONNECTION_RESET." });
    assert.deepEqual(took, expected);
    // A connection the proxy answered on itself, as for the reset, can
    // take another request.
    assert.deepEqual([...asked.values()].filter((urls) => urls.length > 1 && !/^\/reset(\.js)?$/.test(urls[0])), []);
  } finally {
    if (chrome) await chrome.close();
    site.close();
  }
});

// A host name is looked up once while the run keeps its answer (the last
// RECORDS_MOST names, see addressesOf() in address.js), by the run's own
// lookup, and every connection for it goes to an address that lookup gave:
// a site on the
// public internet, a public address the setting names, and a name that
// leads to this machine. Here the run's proxy takes the public addresses to
// the site's server on this machine (see helpers.js reachAt()).
test("the proxy looks each name up once while the run keeps its answer and connects only to the address it judged, MAKERSMCP_REFUSE_ADDRESSES and this machine refused", () =>
  withNames({ "proxy-site.example": "93.184.215.14", "proxy-refused.example": "93.184.215.99", "proxy-inside.example": "127.0.0.1" }, async (asked) => {
    const site = await serve((req, res) => res.end(`site ${req.headers.host}${req.url}`));
    const stand = reachAt({ "93.184.215.14:80": `127.0.0.1:${new URL(site.origin).port}`, "93.184.215.14:443": `127.0.0.1:${new URL(site.origin).port}` });
    const saved = process.env.MAKERSMCP_REFUSE_ADDRESSES;
    process.env.MAKERSMCP_REFUSE_ADDRESSES = "93.184.215.99";
    let proxy = null;
    try {
      const guard = await guardFor("https://proxy-site.example/");
      proxy = await startProxy(() => guard);
      for (let i = 0; i < 3; i++) assert.equal((await askProxy(proxy.port, `http://proxy-site.example/${i}`)).body, `site proxy-site.example/${i}`);
      const { status, socket } = await tunnel(proxy.port, "proxy-site.example:443");
      socket.destroy();
      assert.equal(status, "HTTP/1.1 200 Connection Established");
      assert.equal(await unanswered(proxy.port, "http://proxy-refused.example/"), "ECONNRESET");
      assert.equal((await tunnel(proxy.port, "proxy-inside.example:443")).status, "HTTP/1.1 403 Forbidden");
      // Another port of the site's own host on the public internet.
      assert.equal(await unanswered(proxy.port, "http://proxy-site.example:8080/"), "ECONNRESET");
      assert.equal((await tunnel(proxy.port, "proxy-site.example:8443")).status, "HTTP/1.1 403 Forbidden");
      assert.deepEqual([...proxy.refused], [
        ["proxy-refused.example:80", "at 93.184.215.99, an address MAKERSMCP_REFUSE_ADDRESSES refuses"],
        ["proxy-inside.example:443", NOT_PUBLIC],
        ["proxy-site.example:8080", "on port 8080, not 80 or 443, and not on the scheme, host and port given"],
        ["proxy-site.example:8443", "on port 8443, not 80 or 443, and not on the scheme, host and port given"],
      ]);
      assert.equal(asked.get("proxy-site.example"), 1);
      assert.deepEqual(stand.made().filter((at) => /^93\.|^127\.0\.0\.1:(80|443)$/.test(at)), ["93.184.215.14:80", "93.184.215.14:80", "93.184.215.14:80", "93.184.215.14:443"]);
    } finally {
      if (saved === undefined) delete process.env.MAKERSMCP_REFUSE_ADDRESSES;
      else process.env.MAKERSMCP_REFUSE_ADDRESSES = saved;
      if (proxy) proxy.close();
      stand.restore();
      site.server.close();
    }
  }));

// The certificate chain of an https site whose leaf names its issuer at
// `issuer` (Authority Information Access), the issuer itself left out of
// what the site sends, as a browser then fetches it: { key, cert }.
function chainNaming(root, issuer) {
  const run = (...args) => {
    const done = spawnSync("openssl", args, { cwd: root, encoding: "utf8" });
    assert.equal(done.status, 0, done.stderr);
  };
  fs.writeFileSync(path.join(root, "ca.ext"), "basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n");
  fs.writeFileSync(path.join(root, "leaf.ext"), `subjectAltName=DNS:localhost,IP:127.0.0.1\nauthorityInfoAccess=caIssuers;URI:${issuer}\nextendedKeyUsage=serverAuth\n`);
  run("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "root.key", "-out", "root.crt", "-days", "1", "-subj", "/CN=Test Root", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign");
  run("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "mid.key", "-out", "mid.csr", "-subj", "/CN=Test Issuer");
  run("x509", "-req", "-in", "mid.csr", "-CA", "root.crt", "-CAkey", "root.key", "-CAcreateserial", "-out", "mid.crt", "-days", "1", "-extfile", "ca.ext");
  run("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "leaf.key", "-out", "leaf.csr", "-subj", "/CN=localhost");
  run("x509", "-req", "-in", "leaf.csr", "-CA", "mid.crt", "-CAkey", "mid.key", "-CAcreateserial", "-out", "leaf.crt", "-days", "1", "-extfile", "leaf.ext");
  return { key: fs.readFileSync(path.join(root, "leaf.key")), cert: fs.readFileSync(path.join(root, "leaf.crt")) };
}

// Every request the browser makes on its own, of a site given on this
// machine, goes through the run's proxy, which refuses another port of the
// machine and a name that leads to it: a picture there, a frame there, a
// WebSocket there, a service worker's fetch, the related origin file
// WebAuthn asks a site for (/.well-known/webauthn), and the issuer a
// certificate names. With the browser asking the DNS and connecting for
// itself, each but the frame reached the other program, which no rule of
// the run saw: the frame is refused before its request too (BARRED). The
// run's own lookup, which the proxy asks, finds the WebAuthn name on this
// machine, as a site's DNS server can answer it; the browser looks no name
// up itself.
test("every request the browser makes on its own reaches nothing but the proxy's refusal: a picture, a frame, a WebSocket, a service worker's fetch, WebAuthn's well-known file and a certificate's issuer", { skip: noBrowser, timeout: 150_000 }, () =>
  withNames({ "rp-elsewhere.example": "127.0.0.1" }, async () => {
    setTimeLimit(180_000);
    const other = await trap();
    const away = `127.0.0.1:${other.port}`;
    const root = tempDir();
    const { server, origin } = await serve((req, res) => {
      if (req.url === "/sw.js") return res.writeHead(200, { "Content-Type": "text/javascript" }).end(`self.addEventListener("install", (e) => e.waitUntil(fetch("http://${away}/from-worker").catch(() => {})));`);
      if (req.url !== "/") return res.writeHead(404).end();
      res.writeHead(200, html).end(`<!doctype html><title>Own</title><h1>Own</h1><img id="pic" src="http://${away}/picture.png"><iframe src="http://${away}/frame"></iframe>
<script>
try { new WebSocket("ws://${away}/socket"); } catch (e) {}
navigator.serviceWorker.register("/sw.js").catch(() => {});
navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32), rpId: "rp-elsewhere.example", timeout: 4000 } }).catch(() => {});
</script>`);
    });
    const given = `http://localhost:${new URL(origin).port}/`;
    let chrome = null;
    let secure = null;
    try {
      chrome = await launch({ guard: await guardFor(given) });
      const tab = await openTab(chrome, DESKTOP);
      const barred = [];
      const unreached = [];
      tab.on(BARRED, (b) => barred.push([b.url, b.why]));
      tab.on(UNREACHED, (u) => unreached.push([u.url, u.why]));
      try {
        assert.equal((await navigate(tab, given)).status, 200);
        const until = Date.now() + 10_000;
        while ((!chrome.proxy.refused.has(away) || !chrome.proxy.refused.has("rp-elsewhere.example:443")) && Date.now() < until) await sleep(100);
        await sleep(1_500);
      } finally {
        await closeTab(chrome, tab);
      }
      assert.deepEqual(barred, [[`http://${away}/frame`, NOT_GIVEN]]);
      // One note for the other program, from the picture or the WebSocket,
      // whichever the browser tells of first: Chrome 155 the picture, 157
      // the WebSocket.
      assert.equal(unreached.length, 1, JSON.stringify(unreached));
      assert.ok([`http://${away}`, `ws://${away}`].includes(unreached[0][0]), unreached[0][0]);
      assert.equal(unreached[0][1], NOT_GIVEN);
      assert.equal(chrome.proxy.refused.get(away), NOT_GIVEN);
      assert.equal(chrome.proxy.refused.get("rp-elsewhere.example:443"), NOT_GIVEN);
      // An https site given whose certificate names its issuer at the other
      // program: the browser fetches the issuer to complete the chain.
      if (!noOpenssl) {
        secure = https.createServer(chainNaming(root, `http://${away}/issuer.der`), (req, res) => res.writeHead(200, html).end("<h1>Secure</h1>"));
        await new Promise((resolve) => secure.listen(0, "127.0.0.1", resolve));
        const secureGiven = `https://localhost:${secure.address().port}/`;
        chrome.proxy.refused.clear();
        chrome.guard = await guardFor(secureGiven);
        const secureTab = await openTab(chrome, DESKTOP);
        try {
          await assert.rejects(navigate(secureTab, secureGiven), /net::ERR_CERT_AUTHORITY_INVALID/);
        } finally {
          await closeTab(chrome, secureTab);
        }
        assert.equal(chrome.proxy.refused.get(away), NOT_GIVEN);
      }
      assert.deepEqual(other.seen, []);
    } finally {
      if (chrome) await chrome.close();
      if (secure) secure.close();
      server.close();
      other.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }));

// A program in the browser's place that has it write its log of its network
// to `log` (see netLog()), for CHROME_PATH. The browser is found before
// CHROME_PATH names the program.
function loggingBrowser(root, log) {
  const wrapper = path.join(root, "logging-chrome");
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${sh(findChrome())} ${sh(`--log-net-log=${log}`)} "$@"\n`, { mode: 0o755 });
  return wrapper;
}

// What Chrome's own log of its network holds, as --log-net-log writes it;
// a browser that was killed leaves its list of events open, which is closed
// here. browser: the browser's name and version, as the log gives them.
// known(name): whether the log knows an event type by that name. requests:
// each request the browser began, { url, end }, end "answered", the name of
// its error, "cancelled" (one still under way as the browser closed ends
// with no error and a CANCELLED event, which is no answer) or "not ended".
// looked: the names it looked up itself, by its own DNS client
// (DNS_TRANSACTION) or by a job of its resolver, which the system's lookup
// does too (HOST_RESOLVER_MANAGER_JOB; an IP address needs no job).
// connected: where it began TCP connections. udp: where it connected UDP
// sockets. sent: where each datagram it sent, or failed to send, went, by
// its socket's connection. quic: how many QUIC sessions it began. What it
// asked a proxy for: tunnels, the host and port of each, and plain, the
// address of each plain request, written whole as a proxy is asked for one.
function netLog(file) {
  let text = fs.readFileSync(file, "utf8");
  try {
    JSON.parse(text);
  } catch {
    text = `${text.trimEnd().replace(/,$/, "")}]}`;
  }
  const { constants, events } = JSON.parse(text);
  const type = Object.fromEntries(Object.entries(constants.logEventTypes).map(([name, number]) => [number, name]));
  const error = Object.fromEntries(Object.entries(constants.netError).map(([name, number]) => [number, name]));
  const of = (name) => events.filter((event) => type[event.type] === name);
  const begun = (name) => of(name).filter((event) => event.phase === 1);
  const params = (event) => event.params || {};
  const ends = new Map(of("REQUEST_ALIVE").filter((event) => event.phase === 2).map((event) => [event.source.id, params(event)]));
  const cancelled = new Set(of("CANCELLED").map((event) => event.source.id));
  const connects = new Map(begun("UDP_CONNECT").map((event) => [event.source.id, String(params(event).address)]));
  const lines = (name) => of(name).map((event) => String(params(event).line || "").trim().split(" "));
  const info = constants.clientInfo || {};
  return {
    browser: `${info.name || "Chrome"} ${info.version || "of no version given"}`,
    known: (name) => name in constants.logEventTypes,
    requests: begun("REQUEST_ALIVE")
      .filter((event) => params(event).url)
      .map((event) => {
        const end = ends.get(event.source.id);
        const how = !end ? "not ended" : end.net_error ? error[end.net_error] || `error ${end.net_error}` : cancelled.has(event.source.id) ? "cancelled" : "answered";
        return { url: String(params(event).url), end: how };
      }),
    looked: [
      ...begun("DNS_TRANSACTION")
        .filter((event) => params(event).hostname)
        .map((event) => `${params(event).hostname} (query type ${params(event).query_type})`),
      ...begun("HOST_RESOLVER_MANAGER_JOB")
        .map((event) => String(params(event).host || ""))
        .filter((host) => !net.isIP(host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "")))
        .map((host) => `${host} (a job of its resolver)`),
    ],
    connected: begun("TCP_CONNECT_ATTEMPT").map((event) => String(params(event).address)),
    udp: [...connects.values()],
    sent: [...of("UDP_BYTES_SENT"), ...of("UDP_SEND_ERROR")].map((event) => params(event).address || connects.get(event.source.id) || "an address the log does not give"),
    quic: begun("QUIC_SESSION").length,
    tunnels: lines("HTTP_TRANSACTION_SEND_TUNNEL_HEADERS").map((words) => words[1]),
    plain: lines("HTTP_TRANSACTION_SEND_REQUEST_HEADERS")
      .map((words) => words[1] || "")
      .filter((target) => /^https?:\/\//.test(target)),
  };
}

// The event types the tests below look for in a log, absent ones too: a
// log of a Chrome that names one otherwise would show none of them, and a
// test would pass that proves nothing.
const NET_EVENTS = ["REQUEST_ALIVE", "CANCELLED", "DNS_TRANSACTION", "HOST_RESOLVER_MANAGER_JOB", "TCP_CONNECT_ATTEMPT", "UDP_CONNECT", "UDP_BYTES_SENT", "UDP_SEND_ERROR", "QUIC_SESSION", "HTTP_TRANSACTION_SEND_TUNNEL_HEADERS", "HTTP_TRANSACTION_SEND_REQUEST_HEADERS"];

// The one UDP socket a browser of a run connects off this machine: Chrome
// learns whether the machine has a route over IPv6 by connecting a socket
// to an address of Google's public DNS, which sends nothing (Chrome 155,
// beside the log's HOST_RESOLVER_MANAGER_IPV6_REACHABILITY_CHECK).
const IPV6_CHECK = "[2001:4860:4860::8888]:443";

// What a log holds that a browser of a run may not do: a name looked up, a
// connection but to the proxy, a datagram, a UDP socket off this machine
// but the IPv6 check, a QUIC session, and a request that is not `ours` and
// got further than the browser, which ends such a request as one to a port
// Chrome refuses to send to (net::ERR_UNSAFE_PORT) or for a name with no
// address (net::ERR_NAME_NOT_RESOLVED). The updater's report, which Chrome
// 155 sent in some runs as it closed, can be cut off by the close before it
// ends: for the one host the browser sends past its proxy, that is no
// request that got further either. Each request is named without its
// query, which can hold a key of Chrome's.
function leftTheBrowser(seen, proxyPort, ours) {
  const found = [];
  const inside = (url, end) => end === "ERR_UNSAFE_PORT" || end === "ERR_NAME_NOT_RESOLVED" || ((end === "cancelled" || end === "not ended") && /^https?:\/\/update\.googleapis\.com[:/]/.test(url));
  for (const { url, end } of seen.requests) if (!ours(url) && !inside(url, end)) found.push(`asked for ${url.split("?")[0]} (${end})`);
  for (const name of seen.looked) found.push(`looked up ${name}`);
  for (const at of seen.connected) if (at !== `127.0.0.1:${proxyPort}`) found.push(`connected to ${at}`);
  for (const at of seen.udp) if (at !== IPV6_CHECK && !/^(127\.|\[::1\])/.test(at)) found.push(`connected a UDP socket to ${at}`);
  for (const at of seen.sent) found.push(`sent a datagram to ${at}`);
  if (seen.quic) found.push(`began ${seen.quic} QUIC sessions`);
  return found;
}

// A new Chrome asks Google's servers for much by itself, and a run's
// browser is started so that each of those requests is off or ends inside
// it (see start() in chrome.js): what it asks its proxy for is the page and
// the start's probes. Read here from Chrome's own log of its network while
// the browser is held 13 s on a page of the test's own with a sign-in form
// and an address form, as Chrome 155 asked about such forms and asked for
// its models ten seconds after its start. Nothing that left the browser
// may be found in the log (see leftTheBrowser()), and the proxy may have
// been asked for the page and the probes alone. The run's rule refuses all
// but the page's host and port here, before any lookup, so a browser that
// does ask for more sends nothing off this machine and fails the test. The
// log holds the page's request, the probes and a connection, and knows
// every event type looked for, or the test would prove nothing.
test("the browser of a run asks its proxy for the page and the start's probes alone: it looks up no name, connects to nothing but its proxy, sends no UDP, starts no QUIC session, and its own requests end inside it", { skip: noBrowser || (process.platform === "win32" && "the wrapper is a shell script"), timeout: 120_000 }, async () => {
  setTimeLimit(120_000);
  const forms = '<form action="/in" method="post"><label>Email <input type="email" name="email" autocomplete="username"></label><label>Password <input type="password" name="password" autocomplete="current-password"></label><button>Sign in</button></form><form action="/ship" method="post"><label>Name <input name="name" autocomplete="name"></label><label>Street <input name="street" autocomplete="address-line1"></label><label>City <input name="city" autocomplete="address-level2"></label><label>Postal code <input name="zip" autocomplete="postal-code"></label><button>Order</button></form>';
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end();
    res.writeHead(200, html).end(`<!doctype html><title>Sign in</title><h1>Sign in</h1>${forms}`);
  });
  const root = tempDir();
  const log = path.join(root, "net.json");
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = loggingBrowser(root, log);
  const rule = await guardFor(`${origin}/`);
  const guard = { ...rule, refuses: async (url) => (new URL(url).host === new URL(origin).host ? rule.refuses(url) : NOT_PUBLIC) };
  let chrome = null;
  let proxy = null;
  try {
    chrome = await launch({ guard });
    proxy = chrome.proxy;
    const tab = await openTab(chrome, DESKTOP);
    try {
      assert.equal((await navigate(tab, `${origin}/`)).status, 200);
      await sleep(13_000);
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    if (chrome) await chrome.close();
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    server.close();
  }
  try {
    const seen = netLog(log);
    for (const name of NET_EVENTS) assert.ok(seen.known(name), `the log knows ${name}`);
    assert.ok(seen.requests.some((one) => one.url === `${origin}/` && one.end === "answered"), "the log holds the page's own request");
    assert.ok(seen.tunnels.includes(`${proxy.probe}:443`) && seen.plain.includes(`http://${proxy.probe}/`) && seen.plain.includes(proxy.loopback), `the log holds the start's probes: ${seen.tunnels.join(" ")} ${seen.plain.join(" ")}`);
    assert.ok(seen.connected.length > 0, "the log holds a connection");
    const ours = (url) => url.startsWith(`${origin}/`) || url === `http://${proxy.probe}/` || url === `https://${proxy.probe}/` || url === proxy.loopback;
    const found = leftTheBrowser(seen, proxy.port, ours);
    for (const at of seen.tunnels) if (at !== `${proxy.probe}:443`) found.push(`asked its proxy for a tunnel to ${at}`);
    for (const url of seen.plain) if (!ours(url)) found.push(`asked its proxy for ${url.split("?")[0]}`);
    assert.deepEqual(found, [], `${seen.browser} ${[...new Set(found)].join(", ")}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page whose certificate Chrome refuses: with its error pages left as
// they are by default, Chrome 155 asked the run's proxy for
// http://connectivitycheck.gstatic.com/generate_204 by itself once it had
// refused the certificate (see start() in chrome.js). Here the run's rule
// notes each address it is asked about, by the proxy and by the kit's
// watch of documents, and refuses all but the page's host and port, so
// nothing leaves this machine whatever the browser asks.
test("on a page whose certificate the browser refuses, the run's proxy is asked for the page's host and port alone", { skip: noBrowser || noOpenssl, timeout: 90_000 }, async () => {
  setTimeLimit(90_000);
  const root = tempDir();
  const key = path.join(root, "key.pem");
  const cert = path.join(root, "cert.pem");
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { encoding: "utf8" });
  if (made.status !== 0) fs.rmSync(root, { recursive: true, force: true });
  assert.equal(made.status, 0, made.stderr);
  const secure = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => res.writeHead(200, html).end("<h1>Secure</h1>"));
  await new Promise((resolve) => secure.listen(0, "127.0.0.1", resolve));
  const at = `127.0.0.1:${secure.address().port}`;
  const given = `https://${at}/`;
  const rule = await guardFor(given);
  const asked = [];
  const guard = {
    ...rule,
    refuses: async (url) => {
      asked.push(url);
      return new URL(url).host === at ? rule.refuses(url) : NOT_PUBLIC;
    },
  };
  let chrome = null;
  try {
    chrome = await launch({ guard });
    const tab = await openTab(chrome, DESKTOP);
    try {
      await assert.rejects(navigate(tab, given), { message: `Could not open ${given}: net::ERR_CERT_AUTHORITY_INVALID.` });
      // Chrome 155 asked for its check within a second.
      await sleep(3_000);
    } finally {
      await closeTab(chrome, tab);
    }
    const elsewhere = asked.filter((url) => new URL(url).host !== at);
    assert.deepEqual(elsewhere, [], `the proxy or the watch of documents was asked for ${elsewhere.join(" ")}`);
    assert.ok(asked.length > 0, "the rule was asked for the page");
    assert.deepEqual([...chrome.proxy.refused], []);
  } finally {
    if (chrome) await chrome.close();
    secure.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A field of a page typed into as a demo types, key by key: with its
// spellchecker as it is by default, Chrome 155 fetched a dictionary for it
// through the run's proxy by itself, from https://redirector.gvt1.com/
// within a second of the first key (see start() in chrome.js). Here the
// run's rule notes each address it is asked about, by the proxy and by the
// kit's watch of documents, and refuses all but the page's host and port,
// so nothing leaves this machine whatever the browser asks. The keys reach
// the field, or the test would prove nothing.
test("a page typed into as a demo types has the run's proxy asked for the page's host and port alone: no dictionary for the browser's spellchecker", { skip: noBrowser, timeout: 90_000 }, async () => {
  setTimeLimit(90_000);
  const typed = "Helo wrold, thsi is a tset of teh speling ";
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end();
    res.writeHead(200, html).end('<!doctype html><html lang="en"><title>Notes</title><h1>Notes</h1><textarea id="note" rows="8" cols="60"></textarea></html>');
  });
  const at = new URL(origin).host;
  const rule = await guardFor(`${origin}/`);
  const asked = [];
  const guard = {
    ...rule,
    refuses: async (url) => {
      asked.push(url);
      return new URL(url).host === at ? rule.refuses(url) : NOT_PUBLIC;
    },
  };
  let chrome = null;
  try {
    chrome = await launch({ guard });
    const tab = await openTab(chrome, DESKTOP);
    try {
      assert.equal((await navigate(tab, `${origin}/`)).status, 200);
      await tab.send("Runtime.evaluate", { expression: "document.getElementById('note').focus()" });
      for (const ch of typed) {
        await sendInput(tab, "Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch, unmodifiedText: ch });
        await sendInput(tab, "Input.dispatchKeyEvent", { type: "keyUp", key: ch });
      }
      const { result } = await tab.send("Runtime.evaluate", { expression: "document.getElementById('note').value", returnByValue: true });
      assert.equal(result.value, typed, "the keys reached the field");
      await sleep(3_000);
    } finally {
      await closeTab(chrome, tab);
    }
    const elsewhere = asked.filter((url) => new URL(url).host !== at);
    assert.deepEqual(elsewhere, [], `the proxy or the watch of documents was asked for ${elsewhere.join(" ")}`);
    assert.ok(asked.length > 0, "the rule was asked for the page");
    assert.deepEqual([...chrome.proxy.refused], []);
  } finally {
    if (chrome) await chrome.close();
    server.close();
  }
});

// A Chrome policy that names languages for the spellchecker
// (SpellcheckLanguage) wins over the profile's empty dictionary (see
// start() in chrome.js): as a demo types into a field, the browser fetches
// a dictionary for it through the run's proxy again, which judges that
// request as it judges a page's, as the README says. In a mount namespace
// of the test's own, whose /etc/opt is a folder of its own holding the
// policy where Google Chrome reads its managed policies on Linux, the
// browser started as the user who ran the test (see typed in network.js),
// with a rule that refuses all but the page's host and port, so nothing
// leaves the machine. The test above has the proxy asked for the page
// alone with no such policy.
const noPolicyNamespace = (() => {
  if (process.platform !== "linux") return "Google Chrome reads its policies from /etc/opt on Linux";
  const probe = spawnSync("unshare", ["-rm", "sh", "-c", `mount -t tmpfs tmpfs /etc/opt && unshare -U --map-user=${process.getuid()} --map-group=${process.getgid()} true`], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) return `no mount namespace of the test's own with a folder of its own at /etc/opt here (unshare -rm with mount -t tmpfs, and unshare -U --map-user: ${String(probe.stderr || probe.error || probe.status).trim().slice(0, 200)})`;
  const found = findChrome();
  if (found && !fs.realpathSync(found).startsWith("/opt/google/chrome/")) return `the browser found, ${found}, is not Google Chrome, which reads its policies from /etc/opt/chrome`;
  return false;
})();

test("with a Chrome policy that names languages for its spellchecker, a page typed into as a demo types has the browser's dictionary asked of the run's proxy, which judges it as it judges a page's request", { skip: noBrowser || noPolicyNamespace, timeout: 120_000 }, async () => {
  const root = tempDir();
  try {
    const policy = path.join(root, "policy.json");
    fs.writeFileSync(policy, JSON.stringify({ SpellcheckLanguage: ["en-US"] }));
    const script = 'mount -t tmpfs tmpfs /etc/opt && mkdir -p /etc/opt/chrome/policies/managed && cp "$1" /etc/opt/chrome/policies/managed/spellcheck.json && exec unshare -U --map-user="$2" --map-group="$3" "$4" "$5" typed';
    const child = spawn("unshare", ["-rm", "sh", "-c", script, "sh", policy, String(process.getuid()), String(process.getgid()), process.execPath, path.join(__dirname, "network.js")], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 110_000);
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    let told = null;
    try {
      told = JSON.parse(out.trim().split("\n").pop());
    } catch {
      assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
    }
    assert.equal(told.failed, undefined, told.failed);
    assert.equal(told.value, "Helo wrold, thsi is a tset of teh speling ", "the keys reached the field");
    assert.ok(told.asked.some((url) => new URL(url).host === told.page), "the rule was asked for the page");
    const elsewhere = told.asked.filter((url) => new URL(url).host !== told.page);
    assert.ok(elsewhere.length > 0, "the proxy and the watch of documents were asked for the page alone: the policy did not bring the dictionary back");
    assert.deepEqual([...new Set(elsewhere.map((url) => new URL(url).hostname))], ["redirector.gvt1.com"], `the proxy or the watch of documents was asked for ${elsewhere.join(" ")}`);
    assert.ok(JSON.stringify(told.refused).includes("redirector.gvt1.com"), `the proxy refused ${JSON.stringify(told.refused)}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A main frame on Chrome's error page for a name that is not found: with
// its error pages left as they are by default, Chrome 155 asked 8.8.8.8 and
// the machine's own resolver for google.com over UDP, past any proxy (see
// start() in chrome.js). A browser of the kit's sends one host past its
// proxy, the one Chrome's updater reports to, whose name its own lookup
// does not find, so a main frame that goes there ends on that page. A run's
// rule refuses that host before the browser goes there; a browser with no
// rule, as a demo's second, is sent there here, and its log of its network
// may then hold no name looked up and no datagram sent.
test("a main frame on the browser's error page for a name not found has the browser look up no name and send no UDP", { skip: noBrowser || (process.platform === "win32" && "the wrapper is a shell script"), timeout: 90_000 }, async () => {
  setTimeLimit(90_000);
  const root = tempDir();
  const log = path.join(root, "net.json");
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = loggingBrowser(root, log);
  const address = "https://update.googleapis.com/";
  let chrome = null;
  let proxyPort = 0;
  let where = "";
  try {
    chrome = await launch();
    proxyPort = chrome.proxy.port;
    const tab = await openTab(chrome, DESKTOP);
    try {
      await assert.rejects(navigate(tab, address), { message: `Could not open ${address}: net::ERR_NAME_NOT_RESOLVED.` });
      // Chrome 155 asked within half a second.
      await sleep(3_000);
      const { result } = await tab.send("Runtime.evaluate", { expression: "location.href", returnByValue: true });
      where = result.value;
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    if (chrome) await chrome.close();
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
  }
  try {
    assert.equal(where, "chrome-error://chromewebdata/", "the tab stood on the browser's error page");
    const seen = netLog(log);
    for (const name of NET_EVENTS) assert.ok(seen.known(name), `the log knows ${name}`);
    assert.ok(seen.requests.some((one) => one.url === address && one.end === "ERR_NAME_NOT_RESOLVED"), "the log holds the main frame's request, ended for a name not found");
    assert.ok(seen.connected.length > 0, "the log holds a connection");
    const found = leftTheBrowser(seen, proxyPort, (url) => url.startsWith(`http://${chrome.proxy.probe}`) || url.startsWith(`https://${chrome.proxy.probe}`) || url === chrome.proxy.loopback);
    assert.deepEqual(found, [], `${seen.browser} ${[...new Set(found)].join(", ")}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Left on its error page, Chrome asks for the failed address again by
// itself, about one second and five seconds later: Chrome 155 had a page's
// server asked 3 times in 9 s for the address the page had moved to, once
// it had loaded, whose connection ended with no answer, where the page had
// asked once (see start() in chrome.js). With the error page's reload off,
// the server is asked by the page alone.
test("a page that moves on to an address whose connection ends with no answer has that address asked for by the page alone, and not again by the browser's error page", { skip: noBrowser, timeout: 90_000 }, async () => {
  setTimeLimit(90_000);
  const asked = [];
  const { server, origin } = await serve((req, res) => {
    asked.push(req.url);
    if (req.url === "/gone") return req.socket.destroy();
    if (req.url !== "/") return res.writeHead(404).end();
    res.writeHead(200, html).end('<!doctype html><title>Moving</title><h1>Moving</h1><script>addEventListener("load", () => setTimeout(() => { location.href = "/gone"; }, 100));</script>');
  });
  let chrome = null;
  try {
    chrome = await launch({ guard: await guardFor(`${origin}/`) });
    const tab = await openTab(chrome, DESKTOP);
    try {
      await navigate(tab, `${origin}/`);
      const until = Date.now() + 15_000;
      while (!asked.includes("/gone") && Date.now() < until) await sleep(50);
      assert.ok(asked.includes("/gone"), "the page moved on");
      // Chrome 155 asked again a second after the failure.
      await sleep(3_500);
      const { result } = await tab.send("Runtime.evaluate", { expression: "location.href", returnByValue: true });
      assert.equal(result.value, "chrome-error://chromewebdata/", "the tab stood on the browser's error page");
    } finally {
      await closeTab(chrome, tab);
    }
    assert.deepEqual(asked.filter((url) => url === "/gone"), ["/gone"]);
  } finally {
    if (chrome) await chrome.close();
    server.close();
  }
});

// From a site on the public internet the same holds for another port of its
// own host: a picture there and a frame there reach nothing but the
// refusal, which names the port. The run's proxy takes the site's address
// on port 80 to its server, and the other program listens on that other
// port of this machine.
test("from a site on the public internet, a picture and a frame on another port of its host reach nothing but the refusal", { skip: noBrowser, timeout: 60_000 }, () =>
  withNames({ "public-pic.example": "93.184.215.20" }, async () => {
    setTimeLimit(60_000);
    const other = await trap();
    const { server, origin } = await serve((req, res) => {
      if (req.url !== "/") return res.writeHead(404).end();
      res.writeHead(200, html).end(`<!doctype html><title>Public</title><h1>Public</h1><img src="http://public-pic.example:${other.port}/picture.png"><iframe src="http://public-pic.example:${other.port}/frame"></iframe>`);
    });
    const stand = reachAt({ "93.184.215.20:80": `127.0.0.1:${new URL(origin).port}` });
    const otherPort = `on port ${other.port}, not 80 or 443, and not on the scheme, host and port given`;
    let chrome = null;
    try {
      chrome = await launch({ guard: await guardFor("http://public-pic.example/") });
      const tab = await openTab(chrome, DESKTOP);
      const barred = [];
      const unreached = [];
      tab.on(BARRED, (b) => barred.push([b.url, b.why]));
      tab.on(UNREACHED, (u) => unreached.push([u.url, u.why]));
      try {
        assert.equal((await navigate(tab, "http://public-pic.example/")).status, 200);
        await sleep(1_500);
      } finally {
        await closeTab(chrome, tab);
      }
      assert.deepEqual(barred, [[`http://public-pic.example:${other.port}/frame`, otherPort]]);
      assert.deepEqual(unreached, [[`http://public-pic.example:${other.port}`, otherPort]]);
      assert.deepEqual(other.seen, []);
    } finally {
      if (chrome) await chrome.close();
      stand.restore();
      server.close();
      other.close();
    }
  }));

// On a machine whose own address is on the public internet, as a server's,
// a site it serves given by a name that moves on to its www name at that
// address stops at that move, which names where it leads, as that name is
// another host: a server can serve many sites at its address and port, each
// picked by its name. Given its www name, the run takes the site, and what
// it takes from another of its names there is not fetched, with a note.
// Here the machine's network interfaces hold 81.2.69.160, and the run's
// proxy takes that address to the site's server on this machine.
test("a site a server serves at its own address, given by a name that moves on to its www name there, stops at that move, and given that name is taken without what its other names serve", { skip: noBrowser, timeout: 90_000 }, () =>
  withNames({ "own.example": "81.2.69.160", "www.own.example": "81.2.69.160", "static.own.example": "81.2.69.160" }, async () => {
    setTimeLimit(80_000);
    const saved = os.networkInterfaces;
    os.networkInterfaces = () => ({ ...saved(), own0: [{ address: "81.2.69.160", netmask: "255.255.255.255", family: "IPv4", internal: false, cidr: "81.2.69.160/32" }] });
    const seen = [];
    let port = 0;
    const { server, origin } = await serve((req, res) => {
      const host = String(req.headers.host).replace(/:\d+$/, "");
      seen.push(`${host} ${req.url}`);
      if (host === "own.example") return res.writeHead(301, { Location: `http://www.own.example:${port}/` }).end();
      if (host === "static.own.example" && req.url === "/logo.svg") return res.writeHead(200, { "Content-Type": "image/svg+xml" }).end('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="rgb(0,160,0)"/></svg>');
      if (host !== "www.own.example" || req.url !== "/") return res.writeHead(404).end();
      res.writeHead(200, html).end(`<!doctype html><title>Own | Home</title><h1>Own</h1><img id="logo" src="http://static.own.example:${port}/logo.svg">`);
    });
    port = Number(new URL(origin).port);
    const stand = reachAt({ "81.2.69.160": "127.0.0.1" });
    const why = "at 81.2.69.160, an address of this machine, and not on the host and port given";
    let chrome = null;
    try {
      // Given its bare name: the move to www stops it.
      const bare = `http://own.example:${port}/`;
      chrome = await launch({ guard: await guardFor(bare) });
      let tab = await openTab(chrome, DESKTOP);
      try {
        await assert.rejects(navigate(tab, bare), { message: `Could not open ${bare}: it leads to http://www.own.example:${port}/, which is ${why}.` });
      } finally {
        await closeTab(chrome, tab);
      }
      // Given its www name: taken, its picture from static.own.example not.
      const www = `http://www.own.example:${port}/`;
      chrome.guard = await guardFor(www);
      tab = await openTab(chrome, DESKTOP);
      const barred = [];
      const unreached = [];
      tab.on(BARRED, (b) => barred.push([b.url, b.why]));
      tab.on(UNREACHED, (u) => unreached.push([u.url, u.why]));
      try {
        assert.equal((await navigate(tab, www)).status, 200);
        const until = Date.now() + 5_000;
        while (!unreached.length && Date.now() < until) await sleep(100);
        const { result } = await tab.send("Runtime.evaluate", { expression: "document.getElementById('logo').complete && document.getElementById('logo').naturalWidth", returnByValue: true });
        assert.equal(result.value, 0, "the picture from static.own.example was not loaded");
      } finally {
        await closeTab(chrome, tab);
      }
      assert.deepEqual([barred, unreached], [[], [[`http://static.own.example:${port}`, why]]]);
      assert.deepEqual(seen.filter((line) => !line.endsWith("/favicon.ico")), ["own.example /", "www.own.example /"]);
    } finally {
      os.networkInterfaces = saved;
      if (chrome) await chrome.close();
      stand.restore();
      server.close();
    }
  }));

// A page's speculation rules have a browser whose own preloading is on fetch
// an address before any move there: the kit's browser runs with it off, and
// one that preloads is not used (see shots-rules.test.js), but the proxy
// refuses such a fetch all the same. Here a browser started by the test, its
// preloading on, goes through the kit's proxy, and the prefetch of another
// port of this machine reaches nothing but the proxy's refusal; without the
// proxy the other program got the browser's GET /prefetched.
test("a speculation rules prefetch of a browser with its preloading on reaches nothing but the proxy's refusal", { skip: noBrowser || (process.platform !== "linux" && "the browser is started headless with --dump-dom, which the test reads on Linux"), timeout: 60_000 }, async (t) => {
  // The browser's temp folder is its profile, so what it leaves there goes
  // with it, as the kit has it (see roomIn() in chrome.js).
  const profile = tempDir();
  if (!roomIn(profile)) {
    fs.rmSync(profile, { recursive: true, force: true });
    return t.skip(`${profile} leaves no room for the browser's lock`);
  }
  const other = await trap();
  const away = `127.0.0.1:${other.port}`;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/slow.png") return setTimeout(() => res.writeHead(404).end(), 2_000);
    res.writeHead(200, html).end(`<!doctype html><title>Spec</title><h1>Spec</h1><script type="speculationrules">{"prefetch":[{"source":"list","urls":["http://${away}/prefetched"],"eagerness":"immediate"}]}</script><img src="/slow.png">`);
  });
  // The browser started here has none of the kit's switches that keep it
  // from requests of its own (see start() in chrome.js), so it asks the
  // proxy for Google's hosts by itself: the run's rule judges the page and
  // the other port alone, and every other host is refused before any
  // lookup. Its bypass list is <-loopback> alone, so the updater's host goes
  // to the proxy too. It has the kit's two holds on what goes past the
  // proxy: the Local State that turns its own DNS over HTTPS off, and the
  // kit's --host-resolver-rules, so a lookup of its own ends inside it. So
  // nothing of the browser's leaves this machine: without them, where the
  // machine's resolver is one Chrome knows a DNS over HTTPS server for, as
  // 8.8.8.8 or 1.1.1.1, Chrome 155 turned to that server about 5 s after its
  // start, past any proxy (design.md O.3).
  const rule = await guardFor(`${origin}/`);
  const guard = { ...rule, refuses: async (url) => ([new URL(origin).host, away].includes(new URL(url).host) ? rule.refuses(url) : NOT_PUBLIC) };
  const proxy = await startProxy(() => guard);
  // No display and no session bus, as the kit's own browser has (see
  // browserEnv() in chrome.js), and its crash reports and config in its
  // profile, not in the user's own browser's (see configIn()).
  const env = { ...process.env, TMPDIR: profile, WAYLAND_DISPLAY: path.join(profile, "no-display"), DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(profile, "no-bus")}`, CHROME_CONFIG_HOME: profile, XDG_CONFIG_HOME: path.join(profile, "config") };
  delete env.DISPLAY;
  delete env.WAYLAND_SOCKET;
  let browser = null;
  try {
    fs.writeFileSync(path.join(profile, "Local State"), JSON.stringify({ dns_over_https: { mode: "off" } }));
    browser = spawn(findChrome(), ["--headless=new", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--dump-dom", `--proxy-server=http://127.0.0.1:${proxy.port}`, "--proxy-bypass-list=<-loopback>", "--host-resolver-rules=MAP * ^NOTFOUND, EXCLUDE 127.0.0.1", ...(process.getuid && process.getuid() === 0 ? ["--no-sandbox"] : []), `${origin}/`], { stdio: ["ignore", "pipe", "ignore"], env });
    let dom = "";
    browser.stdout.on("data", (d) => (dom += d));
    await new Promise((resolve) => browser.on("exit", resolve));
    assert.match(dom, /<h1>Spec<\/h1>/);
    assert.equal(proxy.refused.get(away), NOT_GIVEN);
    assert.deepEqual(other.seen, []);
  } finally {
    // A browser left running when the test fails or runs out of time.
    if (browser && browser.exitCode === null && browser.signalCode === null) {
      browser.kill("SIGKILL");
      await new Promise((resolve) => browser.once("exit", resolve));
    }
    proxy.close();
    server.close();
    other.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

// WebRTC sends UDP around a proxy: with the proxy alone a page's STUN
// requests reached a server on this machine. The browser runs with the
// policy that sends none past it.
test("WebRTC sends no UDP past the proxy", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  const udp = dgram.createSocket("udp4");
  let packets = 0;
  udp.on("message", () => packets++);
  await new Promise((resolve) => udp.bind(0, "127.0.0.1", resolve));
  const { server, origin } = await serve((req, res) =>
    res.writeHead(200, html).end(`<!doctype html><title>Call</title><h1>Call</h1><script>const rtc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${udp.address().port}" }] }); rtc.createDataChannel("x"); rtc.createOffer().then((offer) => rtc.setLocalDescription(offer));</script>`),
  );
  let chrome = null;
  try {
    chrome = await launch({ guard: await guardFor(`${origin}/`) });
    const tab = await openTab(chrome, DESKTOP);
    try {
      assert.equal((await navigate(tab, `${origin}/`)).status, 200);
      // ICE asks a STUN server at once; two seconds is long past that.
      await sleep(2_000);
    } finally {
      await closeTab(chrome, tab);
    }
    assert.equal(packets, 0, "UDP packets that reached the STUN server");
  } finally {
    if (chrome) await chrome.close();
    server.close();
    udp.close();
  }
});

// A TURN server a page names over TCP or TLS is reached through the run's
// proxy, as any address a page asks for is: the browser asks it for a
// tunnel there, and the rule judges it. Away from the address given, a
// TURN server's name under .local or of one label is not looked up, where
// the proxy asked the system's lookup for it, which asks every network of
// the machine for a name under .local; a name of the internet's DNS is
// looked up once while the run keeps its answer, as any host's name is. One
// over UDP and a STUN server are not asked for, as WebRTC sends no UDP past
// the proxy.
test("a TURN server a page names over TCP or TLS goes through the proxy, and its name under .local or of one label is not looked up", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  const lookup = dns.lookup;
  const asked = [];
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    // An address is no name to ask for, and nothing is asked of the
    // machine's networks, whatever the run asks.
    if (net.isIP(String(host))) return lookup(host, options, callback);
    asked.push(String(host));
    if (host !== "turn-dns.example") return process.nextTick(callback, Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND", hostname: host }));
    process.nextTick(callback, null, options && options.all ? [{ address: "93.184.215.14", family: 4 }] : "93.184.215.14", 4);
  };
  const servers = [
    { urls: "turn:turn-tcp.local:3478?transport=tcp", username: "u", credential: "p" },
    { urls: "turns:turn-tls.local:443?transport=tcp", username: "u", credential: "p" },
    { urls: "turn:turnhost:443?transport=tcp", username: "u", credential: "p" },
    { urls: "turn:turn-dns.example:3478?transport=tcp", username: "u", credential: "p" },
    { urls: "turn:turn-udp.local:3478", username: "u", credential: "p" },
    { urls: "stun:stun-name.local:3478" },
  ];
  const { server, origin } = await serve((req, res) => res.writeHead(200, html).end(`<!doctype html><title>Call</title><h1>Call</h1><script>const rtc = new RTCPeerConnection({ iceServers: ${JSON.stringify(servers)} }); rtc.createDataChannel("x"); rtc.createOffer().then((offer) => rtc.setLocalDescription(offer));</script>`));
  let chrome = null;
  try {
    chrome = await launch({ guard: await guardFor(`${origin}/`) });
    const tab = await openTab(chrome, DESKTOP);
    const tunnels = { "turn-tcp.local:3478": NOT_GIVEN, "turn-tls.local:443": NOT_GIVEN, "turnhost:443": NOT_GIVEN, "turn-dns.example:3478": "on port 3478, not 80 or 443, and not on the scheme, host and port given" };
    try {
      assert.equal((await navigate(tab, `${origin}/`)).status, 200);
      const until = Date.now() + 20_000;
      while (Object.keys(tunnels).some((at) => !chrome.proxy.refused.has(at)) && Date.now() < until) await sleep(100);
      // Past the moment the last of them was asked for.
      await sleep(1_000);
    } finally {
      await closeTab(chrome, tab);
    }
    for (const [at, why] of Object.entries(tunnels)) assert.equal(chrome.proxy.refused.get(at), why, at);
    assert.deepEqual([...chrome.proxy.refused.keys()].filter((at) => /turn|stun/.test(at)).sort(), Object.keys(tunnels).sort());
    assert.deepEqual(asked.filter((host) => /turn|stun/.test(host)), ["turn-dns.example"]);
    // The README says so, where it said that every name a page gives WebRTC
    // is looked up nowhere.
    const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
    assert.match(readme, /A name a page gives WebRTC for the other side, as a remote candidate, is looked up nowhere, as the browser looks no name up itself, and a TURN server a page names over TCP or TLS goes through the proxy, as any address a page asks for does but one on `update\.googleapis\.com`, which ends inside the browser\./);
    assert.match(readme, /Away from the address given, a name under `\.local` or of one label, as `nas` or `wpad`, is not on the public internet to the run, and nothing asks for it/);
  } finally {
    dns.lookup = lookup;
    if (chrome) await chrome.close();
    server.close();
  }
});

// What the browser sends on the networks of the machine past its proxy:
// nothing. In a network namespace of the test's own, with a dummy network
// where stand-ins for screens to cast to answer, and stand-ins for the DNS
// servers the machine names (see network.js), a page asks
// whether a screen to cast to is there, with no click and no permission,
// and gives WebRTC two candidates of the other side by name. With the Media
// Router on, the browser searched every network of the machine (SSDP and
// mDNS) and connected to both devices, the DIAL one with a GET of its
// description and the Cast one over TLS; with its own lookup, it asked the
// network for the .local name and the DNS for the other one, which no rule
// of the run judged; and with WebRTC's names for its own addresses, any
// RTCPeerConnection, the start's own probe of WebRTC too, had it join mDNS's
// group on the network to answer for them, though it gathers no address of
// its own to name.
const noNamespace = (() => {
  if (process.platform !== "linux") return "network namespaces are Linux's";
  const probe = spawnSync("unshare", ["-rn", "sh", "-c", `ip link add d0 type dummy && unshare -U --map-user=${process.getuid()} --map-group=${process.getgid()} true`], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) return `no network namespace of the test's own here (unshare -rn with ip and unshare -U --map-user: ${String(probe.stderr || probe.error || probe.status).trim().slice(0, 200)})`;
  return false;
})();

test("the browser sends nothing past its proxy on the machine's networks: no search for screens to cast to, and no lookup of a name a page gives WebRTC", { skip: noBrowser || noNamespace, timeout: 150_000 }, async () => {
  const child = spawn("unshare", ["-rn", process.execPath, path.join(__dirname, "network.js"), "outer", String(process.getuid()), String(process.getgid())], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  const timer = setTimeout(() => child.kill("SIGKILL"), 140_000);
  await new Promise((resolve) => child.on("close", resolve));
  clearTimeout(timer);
  const line = out.trim().split("\n").pop() || "";
  let seen = null;
  try {
    seen = JSON.parse(line);
  } catch {
    assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
  }
  assert.equal(seen.failed, "");
  // The page asked, and gave its candidates.
  assert.deepEqual(seen.shown.split(" ").sort(), ["asked", "candidates"]);
  assert.deepEqual({ ssdp: seen.ssdp, mdns: seen.mdns, dns: seen.dns, connections: seen.connections, joined: seen.joined }, { ssdp: 0, mdns: [], dns: [], connections: [], joined: [] });
});

// On a machine whose one network up is its loopback, as one offline, or a
// container with no network, a site of the machine given as the address is
// taken: there the browser does not say it is done gathering WebRTC's
// candidates for its first seconds, and the start, which waited for that
// among its probes of the proxy, stopped most runs as ones whose browser
// was too slow for them, where 0.1.3 took the site. In a network namespace
// of the test's own with its loopback alone (see network.js), the kit's own
// command. The next test holds the probe's time where the browser never says
// so.
test("on a machine whose one network is its loopback, a site of the machine given as the address is taken", { skip: noBrowser || noNamespace, timeout: 150_000 }, async () => {
  const root = tempDir();
  try {
    const folder = path.join(root, "shots");
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const child = spawn("unshare", ["-rn", process.execPath, path.join(__dirname, "network.js"), "alone", String(process.getuid()), String(process.getgid()), cli, folder], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 140_000);
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    let told = null;
    try {
      told = JSON.parse(out.trim().split("\n").pop());
    } catch {
      assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
    }
    assert.equal(told.status, 0, told.said || err);
    assert.match(fs.readFileSync(path.join(folder, "SCREENSHOTS.md"), "utf8"), /Local/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// This machine's own addresses are not opened away from the address given,
// a public one included: a machine on an IPv6 network holds a global address
// of its own, and a server can hold a public IPv4 address, each on the
// public internet by its range, and a site that read the address off the
// run's own connection had the browser load a frame, a picture and a
// fetch() from a service of the machine that listens on all its addresses,
// and the kit read the sitemap its robots.txt named there, with no word. In
// network namespaces of the test's own joined by a veth link (see
// network.js), the kit's own command.
const noVeth = (() => {
  if (noNamespace) return noNamespace;
  const probe = spawnSync("unshare", ["-rn", "sh", "-c", `ip link add v0 type veth peer name v1 && unshare -n true && unshare -U --map-user=${process.getuid()} --map-group=${process.getgid()} true`], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) return `no veth link between network namespaces of the test's own here (unshare -rn with ip and unshare -n: ${String(probe.stderr || probe.error || probe.status).trim().slice(0, 200)})`;
  return false;
})();

test("an address of this machine's own, a public one too, is not opened from a site that reads it off the run's connection", { skip: noBrowser || noVeth, timeout: 200_000 }, async () => {
  const root = tempDir();
  try {
    const folder = path.join(root, "shots");
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const child = spawn("unshare", ["-rn", process.execPath, path.join(__dirname, "network.js"), "own", String(process.getuid()), String(process.getgid()), cli, folder], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 190_000);
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    let told = null;
    try {
      told = JSON.parse(out.trim().split("\n").pop());
    } catch {
      assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
    }
    assert.equal(told.status, 0, told.said || told.failed || err);
    // Nothing reached the machine's own service.
    assert.deepEqual(told.seen, []);
    const [home] = told.manifest.pages;
    // In whichever order the browser named them.
    assert.deepEqual([...home.notes].sort(), [
      "a frame of it tried to open http://81.2.69.160/frame4, which is at 81.2.69.160, an address of this machine: it was not opened",
      "a frame of it tried to open http://[2a02:1205:5000::1]/frame6, which is at 2a02:1205:5000::1, an address of this machine: it was not opened",
      "it asked for http://[2a02:1205:5000::1], which is at 2a02:1205:5000::1, an address of this machine: nothing was sent there",
    ]);
    assert.ok(told.manifest.notes.includes("The sitemap http://[2a02:1205:5000::1]/sitemap.xml, which robots.txt names, was not read: it is at 2a02:1205:5000::1, an address of this machine."), JSON.stringify(told.manifest.notes));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Nor is an address the kernel takes a connection to for one to this
// machine on an interface that is up with no link, on one that is down, or
// in a range routed to the machine itself: os.networkInterfaces() lists
// none of them, so each was taken for an address on the public internet,
// and a page's request through the run's proxy, a plain http request and a
// tunnel alike, and the kit's own request read what a service of the
// machine that listens on all its addresses answered there. In a network
// namespace of the test's own (see network.js), beside a transparent
// proxy's table, which routes every address to the machine itself for the
// packets it marks alone.
test("an address of this machine on an interface that is down or has no link, or in a range routed to it, is reached neither through the run's proxy nor by the kit's own request", { skip: noVeth, timeout: 60_000 }, async () => {
  const child = spawn("unshare", ["-rn", process.execPath, path.join(__dirname, "network.js"), "downed"], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  const timer = setTimeout(() => child.kill("SIGKILL"), 50_000);
  await new Promise((resolve) => child.on("close", resolve));
  clearTimeout(timer);
  let told = null;
  try {
    told = JSON.parse(out.trim().split("\n").pop());
  } catch {
    assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
  }
  assert.equal(told.failed, undefined);
  assert.deepEqual(Object.keys(told.judged), ["93.184.216.77", "2a02:2f0c:8000:77::5", "93.184.216.88", "2a02:2f0c:8000:88::8", "93.184.217.50", "2a02:2f0c:8000:99::7"]);
  for (const [address, judged] of Object.entries(told.judged)) {
    const why = `at ${address}, an address of this machine`;
    assert.deepEqual(judged, { refuses: why, http: "", tunnel: "HTTP/1.1 403 Forbidden", kit: `it is ${why}` }, address);
  }
  // Nothing reached the machine's own service.
  assert.deepEqual(told.seen, []);
});

// Nor is an address of this machine's own that holds an IPv4 address
// another box holds, as the 6to4 address a network builds from the IPv4
// address of its 6to4 router, nor a device of its IPv6 network, the router
// at the prefix's ::1 among them: judged by that IPv4 address alone, each
// was taken for an address on the public internet, and a page's request
// through the run's proxy and the kit's own request reached the machine's
// own service there and the devices of its network. Nor is a device of the
// network of an address the machine holds at /128, as a DHCPv6 client
// holds the address it gets, where the router gives the network's /64 as a
// route alone: with no network for such an address, the router and every
// other device there were reached. In network namespaces of the test's own
// (see network.js), with the rest of each network in one of its own, where
// the devices answer.
test("an address of this machine on a network of its own, as a 6to4 one, and a device of that network, of one held at /128 too, are reached neither through the run's proxy nor by the kit's own request", { skip: noVeth, timeout: 60_000 }, async () => {
  const child = spawn("unshare", ["-rn", process.execPath, path.join(__dirname, "network.js"), "networks"], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  const timer = setTimeout(() => child.kill("SIGKILL"), 50_000);
  await new Promise((resolve) => child.on("close", resolve));
  clearTimeout(timer);
  let told = null;
  try {
    told = JSON.parse(out.trim().split("\n").pop());
  } catch {
    assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
  }
  assert.equal(told.failed, undefined);
  const machine = (address) => `at ${address}, an address of this machine`;
  const network = (address) => `at ${address}, on a network of this machine`;
  const want = {
    "2002:5db8:d84d:1::5": machine("2002:5db8:d84d:1::5"),
    "2002:5db8:d84d:1::1": network("2002:5db8:d84d:1::1"),
    "2002:5db8:d84d:1::9": network("2002:5db8:d84d:1::9"),
    "2001:470:1:2::5": machine("2001:470:1:2::5"),
    "2001:470:1:2::1": network("2001:470:1:2::1"),
    "2001:470:1:2::c4": network("2001:470:1:2::c4"),
  };
  assert.deepEqual(Object.keys(told.judged), Object.keys(want));
  for (const [address, why] of Object.entries(want)) {
    assert.deepEqual(told.judged[address], { refuses: why, http: "", tunnel: "HTTP/1.1 403 Forbidden", kit: `it is ${why}` }, address);
  }
  // Nothing reached the machine's own service, nor a device of its network.
  assert.deepEqual(told.seen, []);
  assert.deepEqual(told.devices, []);
});

// The start's probe of WebRTC ends 1.5 s after its offer was set, where the
// browser does not say it is done gathering: waited for, as on a machine
// whose one network is its loopback, the probe ran to its 10 s and the
// browser was said to be too slow for the run's checks of its proxy. Here a
// relay of the browser's pipe, the program CHROME_PATH names, has the
// probe's page never hear that gathering is done.
test("the start's probe of WebRTC ends in its time where the browser never says it is done gathering", { skip: noBrowser || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 90_000 }, async () => {
  setTimeLimit(90_000);
  const root = tempDir();
  const relay = path.join(root, "relay.js");
  const log = path.join(root, "rewritten.log");
  fs.writeFileSync(
    relay,
    `"use strict";
const fs = require("fs");
const { spawn } = require("child_process");
const child = spawn(${JSON.stringify(findChrome())}, process.argv.slice(2), { stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] });
const fromKit = fs.createReadStream(null, { fd: 3 });
const toKit = fs.createWriteStream(null, { fd: 4 });
for (const stream of [fromKit, toKit, child.stdio[3], child.stdio[4]]) stream.on("error", () => {});
const split = (stream, take) => {
  let bytes = Buffer.alloc(0);
  stream.on("data", (chunk) => {
    bytes = Buffer.concat([bytes, chunk]);
    let at;
    while ((at = bytes.indexOf(0)) >= 0) {
      const text = bytes.subarray(0, at).toString();
      bytes = bytes.subarray(at + 1);
      take(text);
    }
  });
};
split(fromKit, (text) => {
  const msg = JSON.parse(text);
  if (msg.method === "Runtime.evaluate" && /iceGatheringState === "complete"/.test(msg.params.expression)) {
    msg.params.expression = msg.params.expression.replace('rtc.iceGatheringState === "complete"', "false");
    fs.appendFileSync(${JSON.stringify(log)}, "rewritten\\n");
  }
  child.stdio[3].write(JSON.stringify(msg) + "\\0");
});
split(child.stdio[4], (text) => toKit.write(text + "\\0"));
fromKit.on("end", () => child.stdio[3].end());
child.on("exit", (code) => process.exit(code === null ? 1 : code));
`,
  );
  const browser = path.join(root, "gathering");
  fs.writeFileSync(browser, `#!/bin/sh\nexec ${sh(process.execPath)} ${sh(relay)} "$@"\n`, { mode: 0o755 });
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = browser;
  try {
    const chrome = await launch();
    await chrome.close();
    assert.equal(fs.readFileSync(log, "utf8"), "rewritten\n");
  } finally {
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Names whose DNS gives no answer do not hold up the lookup of another name
// a page asks for, and the run's process ends once it has saved: with the
// 4 threads Node starts with, the system's lookup tried two names at once,
// each for as long as the system waits, so a picture on a name the system
// answers at once, asked after six such names, waited behind them past its
// own 10 s and was refused as on a host whose name could not be looked up,
// where 0.1.3's browser drew it, and the process lived on until the system
// had tried every name. In namespaces of the test's own (see network.js):
// a network of its loopback alone, a DNS server there that answers no
// question, with glibc waiting 10 s for one, and a hosts file that holds
// the picture's name. The kit's own command.
const noMountNamespace = (() => {
  if (process.platform !== "linux") return "network and mount namespaces are Linux's";
  const probe = spawnSync("unshare", ["-rmn", "sh", "-c", `ip link set lo up && mount --bind "$0" "$0" && unshare -U --map-user=${process.getuid()} --map-group=${process.getgid()} true`, __filename], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) return `no network and mount namespace of the test's own here (unshare -rmn with ip and mount --bind, and unshare -U --map-user: ${String(probe.stderr || probe.error || probe.status).trim().slice(0, 200)})`;
  return false;
})();

test("names whose DNS gives no answer do not hold up a picture on another name, and the run's process ends once it has saved", { skip: noBrowser || noMountNamespace, timeout: 150_000 }, async () => {
  const root = tempDir();
  try {
    const resolv = path.join(root, "resolv.conf");
    const hosts = path.join(root, "hosts");
    fs.writeFileSync(resolv, "nameserver 127.0.0.1\noptions timeout:10 attempts:1\n");
    fs.writeFileSync(hosts, "127.0.0.1 localhost\n::1 localhost\n93.184.216.34 cdn.good.example\n");
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const script = 'ip link set lo up && mount --bind "$1" /etc/resolv.conf && mount --bind "$2" /etc/hosts && exec "$3" "$4" silent "$5" "$6" "$7" "$8" 6';
    const child = spawn("unshare", ["-rmn", "sh", "-c", script, "sh", resolv, hosts, process.execPath, path.join(__dirname, "network.js"), String(process.getuid()), String(process.getgid()), cli, path.join(root, "shots")], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 140_000);
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    let told = null;
    try {
      told = JSON.parse(out.trim().split("\n").pop());
    } catch {
      assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
    }
    assert.equal(told.status, 0, told.said || err);
    const [page] = told.manifest.pages;
    assert.equal(page.title, "Acme | Loaded", JSON.stringify(page.notes));
    assert.deepEqual(page.notes.filter((note) => /nothing was sent there/.test(note) && !/^it asked for (http:\/\/dead[1-6]\.example, which is on a host whose name could not be looked up|3 more addresses the run does not open): nothing was sent there$/.test(note)), []);
    // The system is asked the six names at once and gives up on each 10 s
    // after it was asked, so the process ends 10 s after it asked them, as a
    // run can save while their pictures still load; it lived on until the
    // system had been asked each name in turn, two at a time. Judged by what
    // the test's DNS server was asked and when, as the next test says.
    const six = told.asked.filter(([name]) => /^dead[1-6]\.example$/.test(name)).map(([, at]) => at);
    assert.equal(six.length, 6, JSON.stringify(told.asked));
    assert.ok(Math.max(...six) - Math.min(...six) < 5_000, `the system was asked the six names over ${Math.max(...six) - Math.min(...six)} ms`);
    assert.ok(told.quiet < 20_000, `the run's process lived ${told.quiet} ms after the system was last asked a name`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Once a run has saved, a name still waiting for its lookup is not asked,
// and the run's process ends once the system has given up on the 16 it was
// trying, 10 s after it was asked the last of them here: a page that
// fetch()es from 40 names whose DNS gives no answer as it has loaded has
// more names waiting than are tried as it is taken, and asked in turn, 16
// at a time, each round 10 s, they held the process that much longer past
// its end. Judged by what the test's DNS server was asked and when: no name
// of the page's is first asked after the run printed its manifest, and the
// process ends within 20 s of the server's last question, the system's 10 s
// and as much again for a busy machine, where the process was to end within
// 13 s of the print, and a run in a container of 3 GB with the rest of the
// suite beside it ended 13.4 s after it. In the same namespaces.
test("once a run has saved, a name still waiting for its lookup is not asked, and the run's process ends", { skip: noBrowser || noMountNamespace, timeout: 150_000 }, async () => {
  const root = tempDir();
  try {
    const resolv = path.join(root, "resolv.conf");
    const hosts = path.join(root, "hosts");
    fs.writeFileSync(resolv, "nameserver 127.0.0.1\noptions timeout:10 attempts:1\n");
    fs.writeFileSync(hosts, "127.0.0.1 localhost\n::1 localhost\n93.184.216.34 cdn.good.example\n");
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const script = 'ip link set lo up && mount --bind "$1" /etc/resolv.conf && mount --bind "$2" /etc/hosts && exec "$3" "$4" silent "$5" "$6" "$7" "$8" burst';
    const child = spawn("unshare", ["-rmn", "sh", "-c", script, "sh", resolv, hosts, process.execPath, path.join(__dirname, "network.js"), String(process.getuid()), String(process.getgid()), cli, path.join(root, "shots")], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 140_000);
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    let told = null;
    try {
      told = JSON.parse(out.trim().split("\n").pop());
    } catch {
      assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
    }
    assert.equal(told.status, 0, told.said || err);
    const page = told.asked.filter(([name]) => /^dead-b\d+\.example$/.test(name));
    assert.ok(page.length > 0, `the system was asked none of the page's names: ${JSON.stringify(told.asked)}`);
    assert.deepEqual(page.filter(([, at]) => at > 0).map(([name]) => name), [], "names of the page's first asked after the run printed its manifest");
    assert.ok(told.quiet < 20_000, `the run's process lived ${told.quiet} ms after the system was last asked a name`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Where the machine's resolver is one Chrome knows a DNS over HTTPS server
// for, as 8.8.8.8 or 1.1.1.1, Chrome 155 asked that server from five seconds
// after its start, as Chrome sends those requests past any proxy, the run's
// too. The browser's own lookup ended each of them, as it finds no name,
// but a program that starts the browser with a --host-resolver-rules of
// its own after the run's takes that away, where nothing reads the
// switches back (on Linux the run does, and stops such a browser in its
// first seconds, before Chrome 155 turns to DNS over HTTPS). The Local
// State the run writes into the browser's profile turns DNS over HTTPS off
// (see start() in chrome.js), and so does DnsOverHttpsUpgrade in the run's
// --disable-features; a program that gives a --disable-features of its own
// that holds the two names the run reads back takes the second away, and
// the browser is used. In namespaces of the test's own (see network.js),
// with a resolv.conf that names 8.8.8.8 and 1.1.1.1, the kit's browser is
// started by such a program and held 13 s on a page, and its log of its
// network may hold no request to a DNS over HTTPS server. The same program
// that also empties the Local State before the browser starts has the
// browser ask such a server, or the test would prove nothing.
test("where the machine's resolver is one Chrome knows a DNS over HTTPS server for, a browser of a run asks no such server, though the program that starts it gives a --disable-features of its own without DnsOverHttpsUpgrade", { skip: noBrowser || noNamespace || noMountNamespace, timeout: 150_000 }, async () => {
  const root = tempDir();
  try {
    const resolv = path.join(root, "resolv.conf");
    fs.writeFileSync(resolv, "nameserver 8.8.8.8\nnameserver 1.1.1.1\n");
    const profileOf = 'for a in "$@"; do case "$a" in --user-data-dir=*) d="${a#--user-data-dir=}";; esac; done';
    for (const [program, before] of [["control", `${profileOf}\nprintf '{}' > "$d/Local State"\n`], ["kept", ""]]) {
      fs.writeFileSync(path.join(root, program), `#!/bin/sh\n${before}exec ${sh(findChrome())} ${sh(`--log-net-log=${path.join(root, `${program}.json`)}`)} "$@" --disable-features=MediaRouter,WebRtcHideLocalIpsWithMdns\n`, { mode: 0o755 });
    }
    const script = 'ip link set lo up && ip link add d0 type dummy && ip addr add 192.168.99.1/24 dev d0 && ip link set d0 up && ip route add default dev d0 && mount --bind "$1" /etc/resolv.conf && exec unshare -U --map-user="$2" --map-group="$3" "$4" "$5" doh "$6"';
    const child = spawn("unshare", ["-rmn", "sh", "-c", script, "sh", resolv, String(process.getuid()), String(process.getgid()), process.execPath, path.join(__dirname, "network.js"), root], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 140_000);
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    let told = null;
    try {
      told = JSON.parse(out.trim().split("\n").pop());
    } catch {
      assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
    }
    assert.equal(told.failed, undefined, told.failed);
    assert.deepEqual(told.runs.map((run) => [run.program, run.failed]), [["control", ""], ["kept", ""]]);
    const asked = (seen) => seen.requests.filter((one) => /^https?:\/\/(dns\.google|chrome\.cloudflare-dns\.com)[:/]/.test(one.url) || /\/dns-query([?#]|$)/.test(one.url)).map((one) => `${one.url.split("?")[0]} (${one.end})`);
    const [control, kept] = ["control", "kept"].map((program) => netLog(path.join(root, `${program}.json`)));
    for (const [program, seen] of [["control", control], ["kept", kept]]) {
      assert.ok(seen.known("REQUEST_ALIVE"), `${program}: the log knows REQUEST_ALIVE`);
      assert.ok(seen.requests.some((one) => one.url === told.runs[0].page && one.end === "answered"), `${program}: the log holds the page's own request`);
    }
    assert.ok(asked(control).length > 0, `${control.browser}, with its Local State emptied, asked no DNS over HTTPS server either, so the test proves nothing here`);
    assert.deepEqual(asked(kept), [], `${kept.browser} asked a DNS over HTTPS server`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A Chrome policy outranks the Local State the run writes (see start() in
// chrome.js), as the README says: one that turns DNS over HTTPS on with a
// server of its own (DnsOverHttpsMode secure, with DnsOverHttpsTemplates)
// has the browser ask that server again, past the run's proxy, and the
// browser's own lookup, which finds nothing for an address either, ends
// each of those requests inside it, so nothing leaves the machine; with
// DnsOverHttpsMode automatic it asks none, as DnsOverHttpsUpgrade is among
// the features the run starts it without. In namespaces of the test's own,
// as in the test above, whose /etc/opt is a folder of its own holding the
// policy, as in the spellchecker's test, the kit's browser, started with
// the run's own arguments and a log of its network, is held 13 s on a page,
// once under each policy (see doh in network.js). Under the first the log
// holds requests to the policy's server, or the test proves nothing, each
// ended for a name not found, no connection but on this machine and no
// datagram sent off it; under the second, no request to a DNS over HTTPS
// server. Both logs hold the page's own request.
test("a Chrome policy that turns DNS over HTTPS on with a server of its own has the browser ask that server again, and its own lookup ends each of those requests inside it; with the policy's automatic mode it asks none", { skip: noBrowser || noNamespace || noMountNamespace || noPolicyNamespace, timeout: 150_000 }, async () => {
  const root = tempDir();
  try {
    const resolv = path.join(root, "resolv.conf");
    fs.writeFileSync(resolv, "nameserver 8.8.8.8\nnameserver 1.1.1.1\n");
    const seen = {};
    for (const [mode, policy] of [["secure", { DnsOverHttpsMode: "secure", DnsOverHttpsTemplates: "https://1.1.1.1/dns-query" }], ["automatic", { DnsOverHttpsMode: "automatic" }]]) {
      const folder = path.join(root, mode);
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder, "policy.json"), JSON.stringify(policy));
      fs.writeFileSync(path.join(folder, "kept"), `#!/bin/sh\nexec ${sh(findChrome())} ${sh(`--log-net-log=${path.join(folder, "kept.json")}`)} "$@"\n`, { mode: 0o755 });
      const script = 'mount -t tmpfs tmpfs /etc/opt && mkdir -p /etc/opt/chrome/policies/managed && cp "$1" /etc/opt/chrome/policies/managed/doh.json && ip link set lo up && ip link add d0 type dummy && ip addr add 192.168.99.1/24 dev d0 && ip link set d0 up && ip route add default dev d0 && mount --bind "$2" /etc/resolv.conf && exec unshare -U --map-user="$3" --map-group="$4" "$5" "$6" doh "$7" kept';
      const child = spawn("unshare", ["-rmn", "sh", "-c", script, "sh", path.join(folder, "policy.json"), resolv, String(process.getuid()), String(process.getgid()), process.execPath, path.join(__dirname, "network.js"), folder], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      const timer = setTimeout(() => child.kill("SIGKILL"), 65_000);
      await new Promise((resolve) => child.on("close", resolve));
      clearTimeout(timer);
      let told = null;
      try {
        told = JSON.parse(out.trim().split("\n").pop());
      } catch {
        assert.fail(`${mode}: network.js printed no result: ${(out + err).trim().slice(-600)}`);
      }
      assert.equal(told.failed, undefined, `${mode}: ${told.failed}`);
      assert.deepEqual(told.runs.map((run) => [run.program, run.failed]), [["kept", ""]], mode);
      const log = netLog(path.join(folder, "kept.json"));
      for (const name of ["REQUEST_ALIVE", "TCP_CONNECT_ATTEMPT", "UDP_BYTES_SENT", "UDP_SEND_ERROR"]) assert.ok(log.known(name), `${mode}: the log knows ${name}`);
      assert.ok(log.requests.some((one) => one.url === told.runs[0].page && one.end === "answered"), `${mode}: the log holds the page's own request`);
      assert.ok(log.connected.length > 0, `${mode}: the log holds a connection`);
      seen[mode] = log;
    }
    const asked = (log) => log.requests.filter((one) => /^https?:\/\/(dns\.google|chrome\.cloudflare-dns\.com)[:/]/.test(one.url) || /\/dns-query([?#]|$)/.test(one.url)).map((one) => `${one.url.split("?")[0]} (${one.end})`);
    const { secure, automatic } = seen;
    assert.ok(asked(secure).length > 0, `${secure.browser} asked no DNS over HTTPS server under a policy that names one, so the test proves nothing here`);
    assert.deepEqual([...new Set(asked(secure))], ["https://1.1.1.1/dns-query (ERR_NAME_NOT_RESOLVED)"], `${secure.browser} under the policy that names a server`);
    assert.deepEqual(secure.connected.filter((at) => !at.startsWith("127.0.0.1:")), [], `${secure.browser} connected off this machine under the policy that names a server`);
    assert.deepEqual(secure.sent.filter((at) => !/^(127\.|\[::1\])/.test(at)), [], `${secure.browser} sent datagrams off this machine under the policy that names a server`);
    assert.deepEqual(asked(automatic), [], `${automatic.browser} asked a DNS over HTTPS server under the policy's automatic mode`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A site given by http on port 80 at a name of the user's network, or at an
// address of this machine's own on the public internet, is taken: the
// browser tries such a host over https on 443 first by itself, and the run
// opens that too, where it refused it as another program of the host, so a
// run given http://intranet.acme.com/ failed with "it leads to
// https://intranet.acme.com/, which is not on the public internet, and not
// on the host and port given". A name under no domain of the internet, as
// myapp.test, the browser opens by http alone, and there port 443 stays
// another program: a frame of its page at https://myapp.test/ is not
// opened, where the run opened 127.0.0.1:443 for it. In namespaces of the
// test's own (see network.js).
test("a site given by http on port 80 at a name of the user's network or an address of this machine is taken, as the browser tries https first, and of a name it does not try so port 443 is not opened", { skip: noBrowser || noMountNamespace, timeout: 300_000 }, async () => {
  const root = tempDir();
  try {
    const hosts = path.join(root, "hosts");
    fs.writeFileSync(hosts, "127.0.0.1 localhost\n::1 localhost\n10.1.2.3 intranet.acme.com\n127.0.0.1 myapp.test\n");
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const script = 'ip link set lo up && mount --bind "$1" /etc/hosts && exec "$2" "$3" upgraded "$4" "$5" "$6" "$7"';
    const child = spawn("unshare", ["-rmn", "sh", "-c", script, "sh", hosts, process.execPath, path.join(__dirname, "network.js"), String(process.getuid()), String(process.getgid()), cli, path.join(root, "shots")], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 290_000);
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    let told = null;
    try {
      told = JSON.parse(out.trim().split("\n").pop());
    } catch {
      assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
    }
    assert.deepEqual(
      told.runs.map(({ url, status, titles, tls }) => ({ url, status, titles, tried: tls > 0 })),
      [
        { url: "http://intranet.acme.com/", status: 0, titles: ["Site at 10.1.2.3"], tried: true },
        { url: "http://81.2.69.160/", status: 0, titles: ["Site at 81.2.69.160"], tried: true },
        { url: "http://myapp.test/", status: 0, titles: ["Site at 127.0.0.1"], tried: false },
      ],
      JSON.stringify(told.runs.map((run) => [run.said, run.tls])),
    );
    assert.deepEqual(told.runs[2].notes, ["a frame of it tried to open https://myapp.test/frame, which is not on the public internet, and not on the host and port given: it was not opened"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A site given by a name that answers both with its public address and with
// 127.0.0.1 is not opened: the run stops before any work, naming both. Taken
// for the user's own, as one of its answers was, its every answer was
// opened, so once the site served its first page and then refused new
// connections, the page's fetch() of its own address went through the
// proxy's next address to this machine's service on 127.0.0.1:80, and the
// page read it. A name all of whose answers are 127.0.0.1, as a dev name
// in the hosts file, is the user's own and taken. In namespaces of the
// test's own (see network.js).
test("a site given by a name that answers with a public address and with 127.0.0.1 is not opened, and nothing reaches this machine's service", { skip: noBrowser || noMountNamespace || noVeth, timeout: 240_000 }, async () => {
  const root = tempDir();
  try {
    const hosts = path.join(root, "hosts");
    fs.writeFileSync(hosts, "127.0.0.1 localhost\n::1 localhost\n2606:2800:220:1::99 evil.example\n127.0.0.1 evil.example\n127.0.0.1 mixdev.example\n");
    // RESOLV_MULTI, which glibc reads in place of the multi line of
    // /etc/host.conf, has the system's lookup give every line of the hosts
    // file for a name, as the test holds. The namespace's host.conf says
    // multi off, glibc's own default where host.conf says nothing, so the
    // test holds on any machine, where it held only where the machine's
    // host.conf says multi on, as Ubuntu's does: elsewhere the lookup gave
    // the first line alone, and the test failed though the kit was right.
    const hostConf = path.join(root, "host.conf");
    fs.writeFileSync(hostConf, "multi off\n");
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const script = 'ip link set lo up && mount --bind "$1" /etc/hosts && { [ ! -e /etc/host.conf ] || mount --bind "$8" /etc/host.conf; } && exec "$2" "$3" mixed "$4" "$5" "$6" "$7"';
    const child = spawn("unshare", ["-rmn", "sh", "-c", script, "sh", hosts, process.execPath, path.join(__dirname, "network.js"), String(process.getuid()), String(process.getgid()), cli, path.join(root, "shots"), hostConf], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, RESOLV_MULTI: "on" } });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 230_000);
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    let told = null;
    try {
      told = JSON.parse(out.trim().split("\n").pop());
    } catch {
      assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
    }
    const [evil, dev] = told.runs;
    assert.equal(evil.status, 1, evil.said);
    assert.ok(evil.said.endsWith("easyscreenshotkit: Could not open http://evil.example/: it is on a host whose name answers with an address on the public internet, 2606:2800:220:1::99, and with one that is not, 127.0.0.1."), evil.said);
    // Nothing of the site's reached this machine's service, and the site
    // was not opened at all.
    assert.deepEqual(told.seen.filter((line) => line.includes("evil.example")), []);
    assert.deepEqual(told.site, []);
    assert.deepEqual({ status: dev.status, titles: dev.titles }, { status: 0, titles: ["Machine service"] }, dev.said);
    assert.ok(told.seen.includes("127.0.0.1 GET mixdev.example /"), JSON.stringify(told.seen));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A machine that serves several sites at one address and port, a program
// there picking each by its name, as Laravel Valet or Herd serve *.test,
// DDEV's router *.ddev.site and a web server its virtual hosts: a site
// given there by its name is that name alone, and the machine's own names
// are other hosts. Taken for the host given, as every name whose addresses
// were all the host given's was, another site of the machine came into the
// screenshot as a frame, a picture of it was loaded, a fetch() read its
// data, which it lets any page read, and a home page that moved on there
// had the tour take that site's pages. In namespaces of the test's own
// (see network.js).
test("a site given by its name on a machine that serves several sites at one address and port opens no other of them", { skip: noBrowser || noMountNamespace, timeout: 240_000 }, async () => {
  const root = tempDir();
  try {
    const hosts = path.join(root, "hosts");
    fs.writeFileSync(hosts, "127.0.0.1 localhost\n::1 localhost\n127.0.0.1 app1.test\n127.0.0.1 app2.test\n127.0.0.1 app3.test\n");
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const script = 'ip link set lo up && mount --bind "$1" /etc/hosts && exec "$2" "$3" routed "$4" "$5" "$6" "$7"';
    const child = spawn("unshare", ["-rmn", "sh", "-c", script, "sh", hosts, process.execPath, path.join(__dirname, "network.js"), String(process.getuid()), String(process.getgid()), cli, path.join(root, "shots")], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 230_000);
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    let told = null;
    try {
      told = JSON.parse(out.trim().split("\n").pop());
    } catch {
      assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
    }
    const [one, three] = told.runs;
    const why = "not on the public internet, and not on the host and port given";
    assert.deepEqual({ status: one.status, titles: one.titles }, { status: 0, titles: ["App one"] }, one.said);
    assert.deepEqual([...one.notes].sort(), [`a frame of it tried to open http://app2.test/private, which is ${why}: it was not opened`, `it asked for http://app2.test, which is ${why}: nothing was sent there`, `it asked for http://localhost, which is ${why}: nothing was sent there`]);
    assert.equal(three.status, 1, three.said);
    assert.ok(three.said.endsWith(`easyscreenshotkit: Could not open http://app3.test/: it leads to http://app2.test/, which is ${why}.`), three.said);
    // Nothing reached the other site or the machine's own name.
    assert.deepEqual(told.seen.filter((line) => !line.startsWith("app1.test ") && !line.startsWith("app3.test ")), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// So does a demo: once it has saved, a name still waiting for its lookup is
// not asked, and its process ends once the system has given up on the 16
// it was trying. Here a page fetch()es from another name whose DNS gives
// no answer every tenth of a second for as long as it is open, so names
// wait at the end of any demo, and asked in turn, 16 at a time, each round
// 10 s, they held the demo's process that much longer past its end. Judged
// as above, by what the test's DNS server was asked and when. In the same
// namespaces.
const noFfmpeg = !require("../skills/easyscreenshotkit/scripts/lib/ffmpeg").findFfmpeg() && "no ffmpeg on this machine";

test("once a demo has saved, a name still waiting for its lookup is not asked, and the demo's process ends", { skip: noBrowser || noMountNamespace || noFfmpeg, timeout: 200_000 }, async () => {
  const root = tempDir();
  try {
    const resolv = path.join(root, "resolv.conf");
    const hosts = path.join(root, "hosts");
    fs.writeFileSync(resolv, "nameserver 127.0.0.1\noptions timeout:10 attempts:1\n");
    fs.writeFileSync(hosts, "127.0.0.1 localhost\n::1 localhost\n93.184.216.34 cdn.good.example\n");
    const cli = require.resolve("../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
    const script = 'ip link set lo up && mount --bind "$1" /etc/resolv.conf && mount --bind "$2" /etc/hosts && exec "$3" "$4" silent "$5" "$6" "$7" "$8" endless demo';
    const child = spawn("unshare", ["-rmn", "sh", "-c", script, "sh", resolv, hosts, process.execPath, path.join(__dirname, "network.js"), String(process.getuid()), String(process.getgid()), cli, path.join(root, "demo")], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 190_000);
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    let told = null;
    try {
      told = JSON.parse(out.trim().split("\n").pop());
    } catch {
      assert.fail(`network.js printed no result: ${(out + err).trim().slice(-600)}`);
    }
    assert.equal(told.status, 0, told.said || err);
    const page = told.asked.filter(([name]) => /^dead-e\d+\.example$/.test(name));
    assert.ok(page.length > 0, `the system was asked none of the page's names: ${JSON.stringify(told.asked)}`);
    assert.deepEqual(page.filter(([, at]) => at > 0).map(([name]) => name), [], "names of the page's first asked after the demo printed its manifest");
    assert.ok(told.quiet < 20_000, `the demo's process lived ${told.quiet} ms after the system was last asked a name`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A site you run on your machine and give as the address works through the
// proxy as before: here one started on localhost that listens on ::1 alone,
// as one can on a machine whose only IPv6 address is its loopback's, with
// its picture and a WebSocket on its own port.
const noLoopback6 = (() => {
  const probe = spawnSync(process.execPath, ["-e", 'require("net").createServer().listen(0, "::1", function () { this.close(); }).on("error", () => process.exit(1))']);
  return probe.status !== 0 && "this machine has no IPv6 loopback";
})();

test("a site on localhost given as the address is taken through the proxy, a WebSocket and a picture on its own port with it", { skip: noBrowser || noLoopback6, timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  const seen = [];
  const site = http.createServer((req, res) => {
    seen.push(req.url);
    if (req.url === "/pic.svg") return res.writeHead(200, { "Content-Type": "image/svg+xml" }).end('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="rgb(0,160,0)"/></svg>');
    res.writeHead(200, html).end(`<!doctype html><title>Dev</title><h1>Dev</h1><img id="pic" src="/pic.svg"><script>const ws = new WebSocket("ws://" + location.host + "/live"); ws.onmessage = (m) => (document.title = m.data);</script>`);
  });
  // The WebSocket's handshake, and one message on it.
  site.on("upgrade", (req, socket) => {
    seen.push(`upgrade ${req.url}`);
    const accept = crypto.createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.write(Buffer.from([0x81, 4, ...Buffer.from("live")]));
    socket.on("error", () => {});
  });
  await new Promise((resolve) => site.listen(0, "::1", resolve));
  const port = site.address().port;
  const given = `http://localhost:${port}/`;
  // Nothing is reached at 127.0.0.1 on that port, whatever listens there,
  // as another job's server can: such a connection is refused, as the
  // system refuses one where nothing listens.
  const before = dialer.connect;
  dialer.connect = (options) => {
    if (options.host !== "127.0.0.1" || Number(options.port) !== port) return before(options);
    const socket = new net.Socket();
    process.nextTick(() => socket.destroy(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })));
    return socket;
  };
  let chrome = null;
  try {
    chrome = await launch({ guard: await guardFor(given) });
    const tab = await openTab(chrome, DESKTOP);
    try {
      assert.equal((await navigate(tab, given)).status, 200);
      const until = Date.now() + 5_000;
      let shown = {};
      while (Date.now() < until) {
        const { result = {}, exceptionDetails } = await tab.send("Runtime.evaluate", { expression: "({ title: document.title, width: (document.getElementById('pic') || {}).naturalWidth, text: document.body ? document.body.innerText.slice(0, 200) : '' })", returnByValue: true });
        if (exceptionDetails) assert.fail(`the page could not be read: ${JSON.stringify(exceptionDetails).slice(0, 300)}`);
        shown = result.value || {};
        if (shown.title === "live" && shown.width) break;
        await sleep(100);
      }
      assert.deepEqual({ title: shown.title, width: shown.width }, { title: "live", width: 40 }, `the page held: ${JSON.stringify(shown)}`);
    } finally {
      await closeTab(chrome, tab);
    }
    assert.deepEqual([...chrome.proxy.refused].filter(([at]) => /localhost|::1|127\.0\.0\.1/.test(at)), []);
    assert.ok(seen.includes("/") && seen.includes("/pic.svg") && seen.includes("upgrade /live"), seen.join(" "));
  } finally {
    dialer.connect = before;
    if (chrome) await chrome.close();
    site.close();
  }
});

// A program for CHROME_PATH that starts the real browser, `real`, without
// the run's switches that `dropped` matches, relays its pipe (file
// descriptors 3 and 4), and names as the browser's own process, as the start
// asks it (SystemInfo.getProcessInfo), a process of its own whose command
// line holds every switch of the run's, so the start's reading of the
// switches (see switchesSaid() in chrome.js) finds them and its probes of
// the proxy decide (see proxySaid()), as they do for a browser a Chrome
// policy sends past the proxy, whose switches are the run's. It writes the
// switches it started the browser with to `told`, a line each.
function decoyBrowser(root, name, real, dropped, told) {
  const relay = path.join(root, `${name}.js`);
  fs.writeFileSync(
    relay,
    `"use strict";
const fs = require("fs");
const { spawn } = require("child_process");
const args = process.argv.slice(2);
const decoy = spawn(process.execPath, ["-e", "const p = process.ppid; setInterval(() => { if (process.ppid !== p) process.exit(); }, 200);", "--", ...args], { stdio: "ignore" });
const started = args.filter((arg) => !${dropped}.test(arg));
fs.writeFileSync(${JSON.stringify(told)}, started.join("\\n"));
const child = spawn(${JSON.stringify(real)}, started, { stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] });
const fromKit = fs.createReadStream(null, { fd: 3 });
const toKit = fs.createWriteStream(null, { fd: 4 });
for (const stream of [fromKit, toKit, child.stdio[3], child.stdio[4]]) stream.on("error", () => {});
const asked = new Set();
const split = (stream, take) => {
  let bytes = Buffer.alloc(0);
  stream.on("data", (chunk) => {
    bytes = Buffer.concat([bytes, chunk]);
    let at;
    while ((at = bytes.indexOf(0)) >= 0) {
      const text = bytes.subarray(0, at).toString();
      bytes = bytes.subarray(at + 1);
      take(text);
    }
  });
};
split(fromKit, (text) => {
  const msg = JSON.parse(text);
  if (msg.method === "SystemInfo.getProcessInfo") asked.add(msg.id);
  child.stdio[3].write(text + "\\0");
});
split(child.stdio[4], (text) => {
  const msg = JSON.parse(text);
  if (asked.has(msg.id) && msg.result) msg.result.processInfo = msg.result.processInfo.map((one) => (one.type === "browser" ? { ...one, id: decoy.pid } : one));
  toKit.write(JSON.stringify(msg) + "\\0");
});
fromKit.on("end", () => child.stdio[3].end());
child.on("exit", (code) => {
  decoy.kill();
  process.exit(code === null ? 1 : code);
});
`,
  );
  const browser = path.join(root, name);
  fs.writeFileSync(browser, `#!/bin/sh\nexec ${sh(process.execPath)} ${sh(relay)} "$@"\n`, { mode: 0o755 });
  return browser;
}

// A browser that sends its requests past the run's proxy, as a Chrome policy
// (ProxySettings) or a program that starts it without the run's switches
// can make it, asks the DNS and connects for itself, past the run's rule:
// it is not used. Here the program CHROME_PATH names starts the browser
// with the proxy's switches taken out; on Linux, where the start reads the
// browser's switches first, it names a process of its own that holds them
// as the browser's, so the probes of the proxy decide (see decoyBrowser()).
test("a browser that sends its requests past the proxy is not used", { skip: noBrowser || (process.platform === "win32" && "the wrapper is a shell script"), timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  const root = tempDir();
  const told = path.join(root, "args");
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = decoyBrowser(root, "unproxied", findChrome(), "/^--proxy-(server|bypass-list)=/", told);
  try {
    await assert.rejects(launch(), {
      message: "unproxied does not send its requests through the proxy the run starts for it, as a Chrome policy (ProxySettings) or a program that starts it without the run's switches can make it, so it was not used: a page could have it reach an address the run does not open. Lift that policy, or point CHROME_PATH at the browser's own program.",
    });
    // The browser started and was ended, its profile gone with it.
    const args = fs.readFileSync(told, "utf8").split("\n");
    assert.deepEqual(args.filter((arg) => arg.startsWith("--proxy-")), []);
    const profile = args.find((arg) => arg.startsWith("--user-data-dir=")).slice("--user-data-dir=".length);
    await sleep(500);
    assert.equal(fs.existsSync(profile), false, profile);
  } finally {
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A browser that sends its requests for this machine's own addresses past
// the proxy, as one started without the run's --proxy-bypass-list, which
// begins with <-loopback>, does, or
// whose WebRTC sends UDP past it, as with its own policy (WebRtcIPHandling)
// or without --webrtc-ip-handling-policy, is not used: a page could have it
// reach a program of this machine, or send packets anywhere, past the rule.
// Here the program CHROME_PATH names starts the browser with that switch
// taken out, and names a process that holds it as the browser's (see
// decoyBrowser()).
test("a browser that sends this machine's addresses or WebRTC's UDP past the proxy is not used", { skip: noBrowser || (process.platform === "win32" && "the wrapper is a shell script"), timeout: 90_000 }, async () => {
  setTimeLimit(90_000);
  const root = tempDir();
  const saved = process.env.CHROME_PATH;
  // The browser itself, found before CHROME_PATH names a wrapper.
  const real = findChrome();
  try {
    for (const [name, dropped, message] of [
      ["bypassed", "/^--proxy-bypass-list=/", "bypassed sends its requests for this machine's own addresses past the proxy the run starts for it, as a program that starts it without the run's switches can make it, so it was not used: a page could have it reach an address the run does not open. Point CHROME_PATH at the browser's own program."],
      ["leaky", "/^--webrtc-ip-handling-policy=/", "leaky sends WebRTC's UDP past the proxy the run starts for it, as a Chrome policy (WebRtcIPHandling) or a program that starts it without the run's switches can make it, so it was not used: a page could have it reach an address the run does not open. Lift that policy, or point CHROME_PATH at the browser's own program."],
    ]) {
      process.env.CHROME_PATH = decoyBrowser(root, name, real, dropped, path.join(root, `${name}.args`));
      await assert.rejects(launch(), { message }, name);
    }
  } finally {
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A browser that runs with switches of its own after the run's, or without
// the run's, that hold it to its proxy, its Media Router off and its
// lookups to the run's own, is not used: Chrome takes the last value of a
// switch, so a program that started it with a --proxy-bypass-list of its
// own after the run's, <-loopback> kept and one port of 127.0.0.1 named, had
// a page's picture and fetch() reach that port of this machine past the
// proxy, and one with a --disable-features of its own had its Media Router
// search the machine's networks for screens to cast to and connect to
// those that answered, while each passed every probe of the start's. Nor is
// one with a switch Chrome takes in place of --proxy-server wherever it
// stands. The run's bypass list, <-loopback> and the one host of Chrome's
// updater with a ; between them, is read back whole: one that adds a host
// or a port to it, or holds <-loopback> alone, is refused, and the run's
// own given again is taken; one written to read on the command line as the
// run's followed by more words is not told apart from it (see the README's
// Limits). Here the program CHROME_PATH names adds a switch, before or
// after the run's, or takes one out; one starts the browser apart from the
// run and stays; and one that relays the browser's
// pipe answers the question of which process is the browser's with an
// error, names none, or names one the run did not start. A browser
// launch() hands back where it was to refuse one is closed before the test
// fails. On Linux, where the browser's command line is read.
test("a browser that runs with switches of its own after the run's, or without the run's, is not used", { skip: noBrowser || (process.platform !== "linux" && "the browser's command line is read on Linux"), timeout: 300_000 }, async () => {
  setTimeLimit(300_000);
  const root = tempDir();
  const saved = process.env.CHROME_PATH;
  // The browser itself, found before CHROME_PATH names a wrapper.
  const real = findChrome();
  const features = (name) => `${name} runs without MediaRouter and WebRtcHideLocalIpsWithMdns in its last --disable-features, as a program that starts it with switches of its own after the run's, or without the run's, can make it, so it was not used: a page could have it search this machine's networks for screens to cast to and connect to them, past the proxy the run starts for it. Point CHROME_PATH at the browser's own program.`;
  const rules = (name) => `${name} runs without the run's --host-resolver-rules last, as a program that starts it with switches of its own after the run's, or without the run's, can make it, so it was not used: a page could have it look a name up itself and reach an address the run does not open, past the proxy the run starts for it. Point CHROME_PATH at the browser's own program.`;
  const proxied = (name, which) => `${name} runs without the run's --${which} last, as a program that starts it with switches of its own after the run's, or without the run's, can make it, so it was not used: a page could have it reach an address the run does not open, past the proxy the run starts for it. Point CHROME_PATH at the browser's own program.`;
  const overridden = (name, which) => `${name} runs with --${which}, which Chrome takes in place of the run's --proxy-server, as a program that starts it with switches of its own can make it, so it was not used: a page could have it reach an address the run does not open, past the proxy the run starts for it. Point CHROME_PATH at the browser's own program.`;
  const cannot = (name, why) => `${name} cannot say which switches it runs with (${why}), so it was not used: with switches of its own after the run's it could reach an address the run does not open, past the proxy the run starts for it. Point CHROME_PATH at the browser's own program.`;
  const leaving = (pattern) => `for a in "$@"; do shift; case "$a" in ${pattern}) ;; *) set -- "$@" "$a" ;; esac; done\n`;
  // A program that relays the browser's pipe, as the browser's parent, and
  // answers the kit's SystemInfo.getProcessInfo itself, by its mode.
  const relay = path.join(root, "relay.js");
  fs.writeFileSync(
    relay,
    `"use strict";
const fs = require("fs");
const { spawn } = require("child_process");
const mode = process.argv[2];
const child = spawn(${JSON.stringify(real)}, process.argv.slice(3), { stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] });
const fromKit = fs.createReadStream(null, { fd: 3 });
const toKit = fs.createWriteStream(null, { fd: 4 });
for (const stream of [fromKit, toKit, child.stdio[3], child.stdio[4]]) stream.on("error", () => {});
const asked = new Set();
const split = (stream, take) => {
  let bytes = Buffer.alloc(0);
  stream.on("data", (chunk) => {
    bytes = Buffer.concat([bytes, chunk]);
    let at;
    while ((at = bytes.indexOf(0)) >= 0) {
      const text = bytes.subarray(0, at).toString();
      bytes = bytes.subarray(at + 1);
      take(text);
    }
  });
};
split(fromKit, (text) => {
  const msg = JSON.parse(text);
  if (msg.method === "SystemInfo.getProcessInfo" && mode === "error") return toKit.write(JSON.stringify({ id: msg.id, error: { code: -32601, message: "SystemInfo.getProcessInfo wasn't found" } }) + "\\0");
  if (msg.method === "SystemInfo.getProcessInfo") asked.add(msg.id);
  child.stdio[3].write(text + "\\0");
});
split(child.stdio[4], (text) => {
  const msg = JSON.parse(text);
  if (asked.has(msg.id) && msg.result) msg.result.processInfo = mode === "none" ? msg.result.processInfo.filter((one) => one.type !== "browser") : msg.result.processInfo.map((one) => (one.type === "browser" ? { ...one, id: 1 } : one));
  toKit.write(JSON.stringify(msg) + "\\0");
});
fromKit.on("end", () => child.stdio[3].end());
child.on("exit", (code) => process.exit(code === null ? 1 : code));
`,
  );
  // launch() with CHROME_PATH at the program `name` whose script is body:
  // the error it throws, or a browser it hands back, closed at once.
  const launched = async (name, body) => {
    const browser = path.join(root, name);
    fs.writeFileSync(browser, `#!/bin/sh\n${body}`, { mode: 0o755 });
    process.env.CHROME_PATH = browser;
    const got = await launch().then(
      (chrome) => chrome,
      (err) => err,
    );
    if (got instanceof Error) return got.message;
    await got.close();
    return "used";
  };
  try {
    for (const [name, body, message] of [
      ["appended", `exec ${sh(real)} "$@" --disable-features=Translate\n`, features("appended")],
      ["dashed", `exec ${sh(real)} "$@" -disable-features=Translate\n`, features("dashed")],
      ["router", `exec ${sh(real)} "$@" --disable-features=MediaRouter\n`, features("router")],
      ["named", `exec ${sh(real)} "$@" --disable-features=WebRtcHideLocalIpsWithMdns\n`, features("named")],
      ["unfeatured", `${leaving("--disable-features=*")}exec ${sh(real)} "$@"\n`, features("unfeatured")],
      ["resolving", `${leaving("--host-resolver-rules=*")}exec ${sh(real)} "$@"\n`, rules("resolving")],
      ["rerouted", `exec ${sh(real)} "$@" "--host-resolver-rules=MAP * 127.0.0.1"\n`, rules("rerouted")],
      ["further", `exec ${sh(real)} "$@" "--host-resolver-rules=MAP * ^NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"\n`, rules("further")],
      // Past the 4096 bytes Linux gives of a command line: such a browser
      // was used until 0.2.0.
      ["beyond", `exec ${sh(real)} "$@" --own=${"a".repeat(4_000)} --disable-features=Translate\n`, features("beyond")],
      ["spaced", `exec ${sh(real)} "$@" "--host-resolver-rules=MAP * ^NOTFOUND, EXCLUDE 127.0.0.1 ,EXCLUDE localhost"\n`, rules("spaced")],
      ["bypassed", `exec ${sh(real)} "$@" "--proxy-bypass-list=<-loopback>;update.googleapis.com;127.0.0.1:6379"\n`, proxied("bypassed", "proxy-bypass-list")],
      ["bypassspaced", `exec ${sh(real)} "$@" "--proxy-bypass-list=<-loopback>;update.googleapis.com ;127.0.0.1:6379"\n`, proxied("bypassspaced", "proxy-bypass-list")],
      ["bypassold", `exec ${sh(real)} "$@" "--proxy-bypass-list=<-loopback>"\n`, proxied("bypassold", "proxy-bypass-list")],
      ["bypassmore", `exec ${sh(real)} "$@" "--proxy-bypass-list=<-loopback>;update.googleapis.com;*.googleapis.com"\n`, proxied("bypassmore", "proxy-bypass-list")],
      ["served", `exec ${sh(real)} "$@" --proxy-server=http://127.0.0.1:1\n`, proxied("served", "proxy-server")],
      ["policy", `exec ${sh(real)} "$@" --webrtc-ip-handling-policy=default_public_interface_only\n`, proxied("policy", "webrtc-ip-handling-policy")],
      ["direct", `exec ${sh(real)} --no-proxy-server "$@"\n`, overridden("direct", "no-proxy-server")],
      ["scripted", `exec ${sh(real)} "$@" --proxy-pac-url=http://127.0.0.1:1/proxy.pac\n`, overridden("scripted", "proxy-pac-url")],
      ["autodetected", `exec ${sh(real)} "$@" --proxy-auto-detect\n`, overridden("autodetected", "proxy-auto-detect")],
      ["unnamed", `exec ${sh(process.execPath)} ${sh(relay)} error "$@"\n`, cannot("unnamed", "SystemInfo.getProcessInfo wasn't found")],
      ["nameless", `exec ${sh(process.execPath)} ${sh(relay)} none "$@"\n`, cannot("nameless", "it names no process of its own")],
      ["elsewhere", `exec ${sh(process.execPath)} ${sh(relay)} other "$@"\n`, cannot("elsewhere", "its process, 1, is not one the run started")],
    ]) {
      assert.equal(await launched(name, body), message, name);
    }
    // A browser a program starts apart from the run, which then stays: its
    // process is no process the run started.
    const apart = await launched("apart", `setsid -f ${sh(real)} "$@"\nexec sleep 20\n`);
    assert.match(apart, /^apart cannot say which switches it runs with \(its process, \d+, is not one the run started\), so it was not used: /);
    // A switch of its own before the run's is the browser's, as the run's
    // comes last; and one the run does not read, after it.
    assert.equal(await launched("before", `exec ${sh(real)} --disable-features=Translate "--host-resolver-rules=MAP * 127.0.0.1" --proxy-server=http://127.0.0.1:1 "--proxy-bypass-list=<-loopback>;127.0.0.1:6379" --webrtc-ip-handling-policy=default "$@"\n`), "used");
    assert.equal(await launched("muted", `exec ${sh(real)} "$@" --mute-audio\n`), "used");
    // So long that the run's are past what Linux gives of the line: until
    // 0.2.0 the browser was said to run without them.
    assert.equal(await launched("wordy", `exec ${sh(real)} --own=${"a".repeat(5_000)} "$@"\n`), "used");
    // The run's own list given again after it, read back whole with its ;.
    assert.equal(await launched("again", `exec ${sh(real)} "$@" "--proxy-bypass-list=<-loopback>;update.googleapis.com"\n`), "used");
  } finally {
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Where this user cannot connect to 127.0.0.1, as behind a firewall that
// refuses it, the browser could not reach its proxy either, and every page
// would fail in the browser's bare words: the run says so before it starts
// the browser. Here the proxy's own connection to itself is refused.
test("a proxy this user cannot reach stops the run before the browser starts, saying why", { skip: noBrowser || (process.platform === "win32" && "the wrapper is a shell script"), timeout: 30_000 }, async () => {
  setTimeLimit(30_000);
  // The browser, behind a program that notes whether it was started.
  const root = tempDir();
  const browser = path.join(root, "noted");
  const started = path.join(root, "started");
  fs.writeFileSync(browser, `#!/bin/sh\n: > ${sh(started)}\nexec ${sh(findChrome())} "$@"\n`, { mode: 0o755 });
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = browser;
  const before = dialer.connect;
  dialer.connect = (options) => {
    if (options.host !== "127.0.0.1") return before(options);
    const socket = new net.Socket();
    process.nextTick(() => socket.destroy(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })));
    return socket;
  };
  try {
    await assert.rejects(launch(), { message: "noted was not started: the proxy the run starts for it on 127.0.0.1, the browser's one way to the network, cannot be reached here (ECONNREFUSED), as a firewall that keeps this user from 127.0.0.1 can make it. Let this user connect to its own ports on 127.0.0.1." });
    assert.equal(fs.existsSync(started), false, "the browser was started");
  } finally {
    dialer.connect = before;
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A site that is down is named in the browser's words for it, as before
// the proxy: over http and over https, where the browser hears only that
// its tunnel failed.
test("a site that is down is said so in the browser's own words through the proxy", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  const gone = await serve((req, res) => res.end("gone"));
  const port = new URL(gone.origin).port;
  await new Promise((resolve) => gone.server.close(resolve));
  const down = refusing(port);
  let chrome = null;
  try {
    chrome = await launch();
    for (const given of [`http://127.0.0.1:${port}/`, `https://127.0.0.1:${port}/`, `http://localhost:${port}/`]) {
      chrome.guard = await guardFor(given);
      const tab = await openTab(chrome, DESKTOP);
      try {
        await assert.rejects(navigate(tab, given), { message: `Could not open ${given}: net::ERR_CONNECTION_REFUSED.`, reason: "net::ERR_CONNECTION_REFUSED" });
      } finally {
        await closeTab(chrome, tab);
      }
    }
  } finally {
    if (chrome) await chrome.close();
    down.restore();
  }
});

// What the run's proxy keeps of a request it refused as its head passed
// HEADERS_MAX (see headOverOf() in proxy.js): the target the request's first
// line asks for, by its way and its first TARGET_READ characters, and when.
// An http request with a path of 300,000 characters, one whose first line
// comes in two parts, a tunnel asked for a name of 140,000 letters and a
// request whose cookies pass the bound are each the request for their own
// address alone, with its fragment or without, and with a user part or
// without, which the browser's events name and its request leaves out:
// neither another path of the same site, nor the same host and port asked
// the other way, nor a time after the refusal is. A head past the bound
// sent on a connection that carried a site's answer is not the request of
// that connection's first line: the browser sends such a request again on
// a new connection. Kept by the time alone, a site's own empty 500 and a
// tunnel the proxy could not make were said to be too long while a page of
// the same browser sent such requests (Chrome 155). The requests the proxy
// takes, their heads within the bound, are counted by the address told the
// same way (see takenOf() in proxy.js): a short one whose first 4,096
// characters are those of a refused one counts for that one, a request on
// a connection that carried an answer counts for none, and TAKEN_MOST or
// more count as Infinity.
test("the proxy tells a request it refused for the length of its head by the address the request asked for, and counts those it took for each address", { timeout: 60_000 }, async () => {
  const proxy = await startProxy(() => null);
  // A site whose answer is whole, the two bytes its length says, while it
  // keeps its connection open till the test ends the answer.
  let held = null;
  const answering = await serve((req, res) => {
    res.writeHead(200, { "Content-Length": "2" }).write("ok");
    held = res;
  });
  const guard = await guardFor(`${answering.origin}/`);
  const passing = await startProxy(() => guard);
  // Sends text in parts to the proxy, the next 50 ms after the last, and
  // resolves to the status line of the proxy's answer.
  const ask = (...parts) =>
    new Promise((resolve) => {
      let back = "";
      const socket = net.connect(proxy.port, "127.0.0.1", async () => {
        for (const [at, part] of parts.entries()) {
          if (at) await sleep(50);
          if (!socket.destroyed) socket.write(part);
        }
      });
      socket.on("data", (data) => (back += data));
      socket.on("error", () => {});
      socket.on("close", () => resolve(back.split("\r\n")[0]));
    });
  const site = "http://127.0.0.1:1";
  const long = `${site}/${"q".repeat(300_000)}`;
  const split = `${site}/${"r".repeat(300_000)}`;
  const name = `${"a".repeat(140_000)}.localhost`;
  try {
    const before = Date.now();
    assert.equal(await ask(`GET ${long} HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n`), "HTTP/1.1 400 Bad Request");
    assert.equal(await ask(`GET ${split.slice(0, 10)}`, `${split.slice(10)} HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n`), "HTTP/1.1 400 Bad Request");
    assert.equal(await ask(`CONNECT ${name}:443 HTTP/1.1\r\nHost: ${name}:443\r\n\r\n`), "HTTP/1.1 400 Bad Request");
    assert.equal(await ask(`GET ${site}/landing HTTP/1.1\r\nHost: 127.0.0.1:1\r\nCookie: ${"c=v; ".repeat(60_000)}\r\n\r\n`), "HTTP/1.1 400 Bad Request");
    const after = Date.now() + 1;
    for (const [url, refused] of [
      [long, true],
      [`${long}#part`, true],
      [`http://user:pw@127.0.0.1:1/${"q".repeat(300_000)}`, true],
      [split, true],
      [`https://${name}/`, true],
      [`${site}/landing`, true],
      [`${site}/landing#part`, true],
      ["http://user:pw@127.0.0.1:1/landing", true],
      [`${site}/landing2`, false],
      [`${site}/slow500`, false],
      [`${site}/`, false],
      [`https://127.0.0.1:1/`, false],
      [`http://${name}/`, false],
      ["not an address", false],
    ]) {
      assert.equal(proxy.headOverOf(url, before), refused, url.slice(0, 60));
      assert.equal(proxy.headOverOf(url, after), false, url.slice(0, 60));
      assert.equal(proxy.takenOf(url, before), 0, url.slice(0, 60));
    }
    // Requests the proxy takes, which with no rule it answers 403 as a
    // tunnel or with nothing: two for /landing, one whose target starts with
    // the 4,096 characters of the path of 300,000, and a tunnel asked for a
    // name whose first 4,096 characters are those of the name of 140,000.
    const near = `${"a".repeat(5_000)}.localhost`;
    for (const [text, status] of [
      [`GET ${site}/landing HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n`, ""],
      [`GET ${site}/landing HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n`, ""],
      [`GET ${site}/${"q".repeat(5_000)} HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n`, ""],
      [`CONNECT ${near}:443 HTTP/1.1\r\nHost: ${near}:443\r\n\r\n`, "HTTP/1.1 403 Forbidden"],
    ]) {
      assert.equal(await ask(text), status, text.slice(0, 60));
    }
    const later = Date.now() + 1;
    for (const [url, taken] of [
      [`${site}/landing`, 2],
      [`${site}/landing#part`, 2],
      ["http://user:pw@127.0.0.1:1/landing", 2],
      [long, 1],
      [`${site}/${"q".repeat(5_000)}`, 1],
      [`https://${name}/`, 1],
      [`https://${near}/`, 1],
      [split, 0],
      [`${site}/slow500`, 0],
    ]) {
      assert.equal(proxy.takenOf(url, before), taken, url.slice(0, 60));
      assert.equal(proxy.takenOf(url, later), 0, url.slice(0, 60));
    }
    assert.equal(proxy.headOverOf(`${site}/landing`, before), true);
    assert.equal(proxy.takenOf(`${site}/landing`, 0), 2);
    // The proxy keeps the times of TAKEN_MOST requests for an address at
    // most: that many are told as Infinity, one fewer as they are.
    for (let i = 0; i < TAKEN_MOST; i++) assert.equal(await ask(`GET ${site}/many HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n`), "");
    for (let i = 1; i < TAKEN_MOST; i++) assert.equal(await ask(`GET ${site}/fewer HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n`), "");
    assert.equal(proxy.takenOf(`${site}/many`, before), Infinity);
    assert.equal(proxy.takenOf(`${site}/fewer`, before), TAKEN_MOST - 1);
    // The site's answer to /first, passed on, then a head past the bound on
    // the same connection, which the proxy ends with no answer while the
    // site still holds its own connection open: so the proxy read that
    // head, and kept no refusal for /first.
    const first = `${answering.origin}/first`;
    const host = new URL(first).host;
    const carried = await new Promise((resolve) => {
      let back = "";
      let mine = false;
      const socket = net.connect(passing.port, "127.0.0.1", async () => {
        socket.write(`GET ${first} HTTP/1.1\r\nHost: ${host}\r\n\r\n`);
        for (let i = 0; i < 100 && !back.endsWith("ok"); i++) await sleep(50);
        socket.write(`GET ${answering.origin}/${"q".repeat(300_000)} HTTP/1.1\r\nHost: ${host}\r\n\r\n`);
        for (let i = 0; i < 100 && !socket.destroyed; i++) await sleep(50);
        mine = !socket.destroyed;
        socket.destroy();
      });
      socket.on("data", (data) => (back += data));
      socket.on("error", () => {});
      socket.on("close", () => resolve({ back, mine, open: Boolean(held && !held.writableEnded) }));
    });
    assert.ok(carried.back.startsWith("HTTP/1.1 200 OK") && carried.back.endsWith("ok"), carried.back.slice(0, 200));
    assert.ok(!carried.mine && carried.open, "the proxy did not end the connection on the head past the bound");
    assert.equal(passing.headOverOf(first, before), false);
    if (held) held.end();
    // A short request sent again on a connection that carried a site's
    // answer is ended there and not taken: the browser sends it again on a
    // new connection.
    const again = await new Promise((resolve) => {
      let back = "";
      const socket = net.connect(passing.port, "127.0.0.1", async () => {
        socket.write(`GET ${first} HTTP/1.1\r\nHost: ${host}\r\n\r\n`);
        for (let i = 0; i < 100 && !back.endsWith("ok"); i++) await sleep(50);
        socket.write(`GET ${first} HTTP/1.1\r\nHost: ${host}\r\n\r\n`);
      });
      socket.on("data", (data) => (back += data));
      socket.on("error", () => {});
      socket.on("close", () => resolve(back));
    });
    assert.ok(again.startsWith("HTTP/1.1 200 OK") && again.endsWith("ok"), again.slice(0, 200));
    assert.equal(passing.takenOf(first, before), 2);
  } finally {
    if (held) held.end();
    proxy.close();
    passing.close();
    answering.server.close();
  }
});

// A request whose head passes what the run's proxy takes (see HEADERS_MAX
// and headOverOf() in proxy.js) is answered 400 with nothing in it, and a
// run's navigate() says so in its own words (see openOnce() in chrome.js):
// an http address with a path of 300,000 characters, one at a name under
// localhost of 140,000 letters, which its head writes twice, a tunnel asked
// for that name, and a page whose redirects set 320 KB of cookies, so the
// request for the page they lead to carries them (a response's head of more
// than 256 KB the browser refuses itself, so a redirect cannot name an
// address that long); that page asked for with a user part, which the
// browser's events name and its request to the proxy leaves out; and a page
// that leads back to its own address twice while its cookies grow past the
// bound, whose first two requests the proxy took. Told
// in the browser's words alone, net::ERR_HTTP_RESPONSE_CODE_FAILURE or
// net::ERR_TUNNEL_CONNECTION_FAILED, a demo's visit to such a name named no
// cause, with 0.1.4 too (Chrome 155). A site's own 400 with nothing in it,
// which the browser tells in the same words, keeps the browser's words, as
// does an address whose head the proxy takes. So do a site's own empty 500
// and a tunnel the proxy could not make, the site's server gone, in the tab
// of a page whose script keeps sending requests of 300,000 characters,
// which the proxy refuses for their heads, and in a second tab while it
// does: those requests are not the try's own. With the refusals told by the
// time alone, each of the four was said to be too long, 3 of 3 (Chrome 155).
// So do that empty 500 at an address whose first 4,096 characters are those
// of the page's requests, and in both tabs while a page keeps sending
// fetches of the very address of the empty 500 with a header of 300,000
// bytes: the proxy took the try's own request, so the one it refused was
// another's. So do an empty 500 that the browser's cache gives, at the end
// of a redirect, for an address a page keeps sending such fetches of past
// the cache, and one the site's service worker gives after it sent such
// fetches itself: the try's own request never reached the proxy; and the
// site's empty 500 for an address whose first request the service worker
// answered with a redirect that leads back to it. Told by the address
// alone, each was said to be too long. So does the site's empty 500 for an
// http address on port 80 of a public host, which on its first visit the
// browser asks for over https first and then over http again, by redirects
// of its own, while a frame of that host keeps sending such fetches of it:
// with the first request for it counted, which reached nothing, it was said
// to be too long, 3 of 3 (Chrome 155). A path of 300,000 characters on such
// a first visit keeps the proxy's words.
// The test's work took 9 to 20 s in the release suites and 14 s here at a
// load of about 30. Held to two CPUs beside six processes that spin there,
// it took 30 s, and held to one beside 8, 16 and 24, 67 s, 105 s and past
// the 120 s it had, each of its steps slower alike, as it ran past them in
// infernevm:22.04 beside both whole suites (821c055). So it has 600 s, and
// the kit's calls 590 s, a bound against a hang alone (kit lessons 8.17):
// beside 24 it took 143 s.
test("an address whose request head is longer than the proxy takes is said so, and a site's own empty 400 is not", { skip: noBrowser, timeout: 600_000 }, async () => {
  setTimeLimit(590_000);
  const { shownAddress } = require("../skills/easyscreenshotkit/scripts/lib/address");
  const long = (origin) => `${origin}/${"p".repeat(300_000)}`;
  // 40 cookies of 4,000 bytes at each of two redirects, from a server that
  // takes a request's head of 1 MB, where Node.js's own takes 16 KB; at
  // /self, the redirects lead back to /self, with cookies for that path.
  const cookies = (from, path = "/") => Array.from({ length: 40 }, (_, i) => `c${from + i}=${"v".repeat(3_990)}; Path=${path}`);
  const server = http.createServer({ maxHeaderSize: 1024 * 1024 }, (req, res) => {
    if (req.url === "/empty") {
      res.writeHead(400, { "Content-Length": "0" });
      return res.end();
    }
    if (req.url === "/redirect" || req.url === "/again") {
      res.writeHead(302, { Location: req.url === "/redirect" ? "/again" : "/landing", "Set-Cookie": cookies(req.url === "/redirect" ? 0 : 40) });
      return res.end();
    }
    const has = String(req.headers.cookie || "");
    if (req.url === "/self" && !has.includes("c40=")) {
      res.writeHead(302, { Location: "/self", "Set-Cookie": cookies(has.includes("c0=") ? 40 : 0, "/self") });
      return res.end();
    }
    res.end("<title>ok</title>ok");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const site = { origin: `http://127.0.0.1:${port}` };
  const name = `${"a".repeat(140_000)}.localhost:${port}`;
  const why = "the browser's request for it is longer than the 256 KB that easyscreenshotkit's proxy takes.";
  let chrome = null;
  let stand = null;
  try {
    chrome = await launch();
    for (const [given, words] of [
      [`${site.origin}/empty`, "net::ERR_HTTP_RESPONSE_CODE_FAILURE."],
      [long(site.origin), why],
      // A host this long is far past the 253 characters DNS can name:
      // Chrome 159 refuses it itself as an invalid address before it asks
      // the proxy, where Chrome 155 asked the proxy for it.
      [`http://${name}/`, [why, "net::ERR_INVALID_URL."]],
      [`https://${name}/`, [why, "net::ERR_INVALID_URL."]],
      [`${site.origin}/redirect`, `it leads to ${site.origin}/landing, and the browser's request for that is longer than the 256 KB that easyscreenshotkit's proxy takes.`],
      [`http://user:pw@127.0.0.1:${port}/landing`, why],
      [`http://localhost:${port}/self`, why],
    ]) {
      chrome.guard = await guardFor(given);
      const tab = await openTab(chrome, DESKTOP);
      try {
        await assert.rejects(navigate(tab, given), (err) => {
          assert.ok([words].flat().some((one) => err.message === `Could not open ${shownAddress(given)}: ${one}`), `${given.slice(0, 60)}: ${err.message.slice(0, 300)}`);
          return true;
        });
      } finally {
        await closeTab(chrome, tab);
      }
    }
    // A page whose head the proxy takes opens: one at localhost, as the
    // browser now sends 320 KB of cookies to 127.0.0.1.
    chrome.guard = await guardFor(`http://localhost:${port}/`);
    const tab = await openTab(chrome, DESKTOP);
    try {
      await navigate(tab, `http://localhost:${port}/${"p".repeat(1_000)}`);
    } finally {
      await closeTab(chrome, tab);
    }
    // The page that keeps sending requests the proxy refuses for their
    // heads, /fire, and a site's own empty 500 that comes 400 ms after it is
    // asked, so a try for it outlasts several such refusals: at localhost,
    // as the browser sends 320 KB of cookies to 127.0.0.1. /same keeps
    // sending fetches of the empty 500's own address, /empty, each with a
    // header of 300,000 bytes. /cache fetches /cached, an empty 500 the
    // browser keeps for 600 s, then keeps sending such fetches of it past
    // the cache; /slowhop leads to /cached 300 ms after it is asked.
    // /worker starts the service worker that answers a page's /target with
    // an empty 500, 300 ms after it sent such fetches of /target, and the
    // first /hop with a redirect to /back, which leads back to /hop, after
    // it sent such fetches of /hop.
    const worker = 'let hopped = false; const big = "a".repeat(300000); const fire = (path) => { for (let i = 0; i < 4; i++) fetch(path, { headers: { "x-big": big } }).catch(() => {}); }; self.addEventListener("install", () => self.skipWaiting()); self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim())); self.addEventListener("fetch", (e) => { const path = new URL(e.request.url).pathname; if (e.request.mode !== "navigate") return; if (path === "/hop" && !hopped) { hopped = true; fire("/hop"); return e.respondWith(Response.redirect("/back", 302)); } if (path !== "/target") return; e.respondWith((async () => { fire("/target"); await new Promise((done) => setTimeout(done, 300)); return new Response("", { status: 500 }); })()); });';
    const firing = await serve((req, res) => {
      if (req.url === "/fire") return res.writeHead(200, { "Content-Type": "text/html" }).end('<title>fire</title>fire<script>const long = "/" + "q".repeat(300000); const go = () => fetch(long).catch(() => {}).finally(() => setTimeout(go, 5)); for (let i = 0; i < 4; i++) go();</script>');
      if (req.url === "/same") return res.writeHead(200, { "Content-Type": "text/html" }).end('<title>same</title>same<script>const big = "a".repeat(300000); const go = () => fetch("/empty", { headers: { "x-big": big } }).catch(() => {}).finally(() => setTimeout(go, 5)); for (let i = 0; i < 4; i++) go();</script>');
      if (req.url === "/cache") return res.writeHead(200, { "Content-Type": "text/html" }).end('<title>cache</title>cache<script>fetch("/cached").finally(() => { const big = "a".repeat(300000); const go = () => fetch("/cached", { cache: "no-store", headers: { "x-big": big } }).catch(() => {}).finally(() => setTimeout(go, 5)); for (let i = 0; i < 4; i++) go(); });</script>');
      if (req.url === "/cached") return res.writeHead(500, { "Content-Length": "0", "Cache-Control": "max-age=600" }).end();
      if (req.url === "/slowhop") return setTimeout(() => res.writeHead(302, { Location: "/cached" }).end(), 300);
      if (req.url === "/worker") return res.writeHead(200, { "Content-Type": "text/html" }).end('<title>worker</title>worker<script>navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then(() => (document.title = "ready"));</script>');
      if (req.url === "/sw.js") return res.writeHead(200, { "Content-Type": "text/javascript" }).end(worker);
      if (req.url === "/back") return res.writeHead(302, { Location: "/hop" }).end();
      if (req.url === "/host") return res.writeHead(200, { "Content-Type": "text/html" }).end('<title>host</title>host<iframe src="http://93.184.216.35/same"></iframe>');
      setTimeout(() => res.writeHead(500, { "Content-Length": "0" }).end(), 400);
    });
    const at = `http://localhost:${new URL(firing.origin).port}`;
    const sent = `${at}/${"q".repeat(300_000)}`;
    const empty = `${at}/empty`;
    chrome.guard = await guardFor(`${at}/fire`);
    const own = await openTab(chrome, DESKTOP);
    const other = await openTab(chrome, DESKTOP);
    try {
      // Opens path in its own tab and waits for the proxy to refuse one of
      // its requests for refused for its head.
      const fire = async (path, refused) => {
        const since = Date.now();
        await navigate(own, `${at}${path}`);
        for (let i = 0; i < 100 && !chrome.proxy.headOverOf(refused, since); i++) await sleep(100);
        assert.ok(chrome.proxy.headOverOf(refused, since), `the proxy refused none of ${path}'s requests for its head`);
      };
      // A try in tab that fails in words of its own. The proxy refused
      // /fire's requests 0 to 26 ms apart here, a try for the empty 500
      // lasts 400 ms at least, and one for the tunnel took 34 to 54 ms
      // (Chrome 155): during, the address of the page's requests that the
      // proxy must have refused during the try, as it has.
      const fails = async (tab, given, words, during) => {
        const since = Date.now();
        await assert.rejects(navigate(tab, given), { message: `Could not open ${shownAddress(given)}: ${words}` }, given.slice(0, 60));
        if (during) assert.ok(chrome.proxy.headOverOf(during, since), `the proxy refused none of the page's requests during the try for ${given.slice(0, 60)}`);
      };
      await fire("/fire", sent);
      await fails(other, empty, "net::ERR_HTTP_RESPONSE_CODE_FAILURE.", sent);
      await fails(own, empty, "net::ERR_HTTP_RESPONSE_CODE_FAILURE.", sent);
      // An address whose first 4,096 characters are those of /fire's
      // requests: the proxy tells the two apart by no more.
      await fire("/fire", sent);
      const near = `${at}/${"q".repeat(5_000)}`;
      await fails(other, near, "net::ERR_HTTP_RESPONSE_CODE_FAILURE.", near);
      await fire("/same", empty);
      await fails(other, empty, "net::ERR_HTTP_RESPONSE_CODE_FAILURE.", empty);
      await fails(own, empty, "net::ERR_HTTP_RESPONSE_CODE_FAILURE.", empty);
      await fire("/cache", `${at}/cached`);
      await fails(other, `${at}/slowhop`, "net::ERR_HTTP_RESPONSE_CODE_FAILURE.", `${at}/cached`);
      await navigate(own, `${at}/worker`);
      let ready = "";
      for (let i = 0; i < 100 && ready !== "ready"; i++) {
        await sleep(100);
        ready = (await own.send("Runtime.evaluate", { expression: "document.title", returnByValue: true })).result.value;
      }
      assert.equal(ready, "ready", "the service worker did not start");
      await fails(other, `${at}/target`, "net::ERR_HTTP_RESPONSE_CODE_FAILURE.", `${at}/target`);
      await fails(other, `${at}/hop`, "net::ERR_HTTP_RESPONSE_CODE_FAILURE.", `${at}/hop`);
      // An http address on port 80 of a public host, which on its first
      // visit Chrome 155 asks for over https first, port 443 refused here
      // (see reachAt() in helpers.js), and then over http again: the tab
      // names the address twice, and only the second request reaches the
      // proxy as one for it. /host, at one public address, holds a frame of
      // /same at another, which keeps sending fetches of /empty there with a
      // header of 300,000 bytes, as Chrome tries no frame over https first:
      // that empty 500 keeps the browser's words in the other tab, and a path
      // of 300,000 characters at a third public address, on its first visit
      // too, keeps the proxy's. reachAt() stands till the browser has closed,
      // so nothing it asks for later reaches those addresses.
      const to = `127.0.0.1:${new URL(firing.origin).port}`;
      stand = reachAt({ "93.184.216.34:80": to, "93.184.216.35:80": to, "93.184.216.37:80": to });
      chrome.guard = await guardFor("http://93.184.216.34/host");
      const since = Date.now();
      await navigate(own, "http://93.184.216.34/host");
      for (let i = 0; i < 100 && !chrome.proxy.headOverOf("http://93.184.216.35/empty", since); i++) await sleep(100);
      assert.ok(chrome.proxy.headOverOf("http://93.184.216.35/empty", since), "the proxy refused none of the frame's requests for its head");
      await fails(other, "http://93.184.216.35/empty", "net::ERR_HTTP_RESPONSE_CODE_FAILURE.", "http://93.184.216.35/empty");
      await fails(other, `http://93.184.216.37/${"p".repeat(300_000)}`, why);
      for (const tried of ["93.184.216.35:443", "93.184.216.37:443"]) assert.ok(stand.made().includes(tried), `the browser did not try ${tried} first`);
      chrome.guard = await guardFor(`${at}/fire`);
      await fire("/fire", sent);
      // The site's server gone: the proxy cannot make a tunnel to its port.
      firing.server.close();
      firing.server.closeAllConnections();
      await sleep(100);
      const gone = `https://localhost:${new URL(firing.origin).port}/`;
      await fails(other, gone, "net::ERR_CONNECTION_REFUSED.");
      await fails(own, gone, "net::ERR_CONNECTION_REFUSED.");
    } finally {
      await closeTab(chrome, own);
      await closeTab(chrome, other);
      firing.server.close();
    }
  } finally {
    if (chrome) await chrome.close();
    if (stand) stand.restore();
    server.close();
  }
});

// What the proxy did not pass on of a page's own requests is in the page's
// notes, with the reason, for each way a page asks another program of this
// machine for something, on a site given there: a picture over http and
// one over https, whose tunnel the proxy refused; a module script, a fetch()
// and an XMLHttpRequest, a picture with crossorigin and a WebSocket, which
// the browser fails in its own words and not with the proxy's answer, and
// which went without a note; and past three addresses on one page, how many
// more it asked for. The run has 300 s for its seven pages: it keeps 40 s
// for each page asked for, so in 120 s a run whose first six pages took more
// than 80 s, as on a busy machine, left out the seventh as out of time.
test("a run names in a page's notes what the proxy did not pass on of its requests, in each way a page asks", { skip: noBrowser, timeout: 330_000 }, async () => {
  const traps = [];
  for (let i = 0; i < 11; i++) traps.push(await trap());
  const at = (i) => `127.0.0.1:${traps[i].port}`;
  const ways = {
    "/module": `<script type="module" src="http://${at(5)}/app.js"></script>`,
    "/fetch": `<script>fetch("http://${at(6)}/api/data").catch(() => {});</script>`,
    "/xhr": `<script>const xhr = new XMLHttpRequest(); xhr.open("GET", "http://${at(7)}/api/data"); xhr.send();</script>`,
    "/cors": `<img crossorigin="anonymous" src="http://${at(8)}/logo.png">`,
    "/socket": `<script>try { new WebSocket("ws://${at(9)}/live"); } catch (e) {}</script>`,
    "/secure": `<img src="https://${at(10)}/secure.png">`,
  };
  const { server, origin } = await serve((req, res) => {
    const way = req.url === "/" ? [0, 1, 2, 3, 4].map((i) => `<img src="http://${at(i)}/${i}.png">`).join("") : ways[req.url];
    if (way === undefined) return res.writeHead(404).end();
    const name = req.url === "/" ? "Tools" : req.url.slice(1);
    res.writeHead(200, html).end(`<!doctype html><title>Acme | ${name}</title><h1>Acme ${name}</h1><p>The ${name} page of Acme, which makes tools for teams.</p>${way}<div style="height:1400px"></div>`);
  });
  const root = tempDir();
  const asked = (i) => `it asked for ${i === 9 ? "ws" : i === 10 ? "https" : "http"}://${at(i)}, which is ${NOT_GIVEN}: nothing was sent there`;
  try {
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 7, extra: Object.keys(ways), sizes: "desktop", timeLimit: 300_000 });
    const notesOf = (where) => {
      const one = manifest.pages.find((p) => new URL(p.url).pathname === where);
      assert.ok(one, `${where} was not taken`);
      return one.notes.filter((note) => /nothing was sent there/.test(note));
    };
    // The home page asked five, of which three are named, in any order.
    const home = notesOf("/");
    assert.equal(home.length, 4, home.join("\n"));
    assert.equal(home.filter((note) => [0, 1, 2, 3, 4].some((i) => note === asked(i))).length, 3, home.join("\n"));
    assert.equal(home[3], "it asked for 2 more addresses the run does not open: nothing was sent there");
    const md = fs.readFileSync(path.join(root, "shots", "SCREENSHOTS.md"), "utf8");
    Object.keys(ways).forEach((where, n) => {
      assert.deepEqual(notesOf(where), [asked(n + 5)], where);
      assert.ok(md.includes(asked(n + 5)), `${where}: ${md}`);
    });
    assert.deepEqual(traps.flatMap((one) => one.seen), []);
  } finally {
    server.close();
    for (const one of traps) one.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page whose script asks for many hosts that the rule refuses, alike in
// all that the notes print of them: each is counted in its notes, as the
// list of them knows each by its place, not by what is shown of it (see
// keepUnreached() in chrome.js). Here twelve names of more than 1,000
// characters, which no lookup can answer, so nothing leaves the machine:
// three named and nine more.
test("a page's notes count each host the proxy refused that is alike in all the notes print of it", { skip: noBrowser, timeout: 120_000 }, async () => {
  const prefix = `${"h".repeat(49)}.`.repeat(20);
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end();
    res.writeHead(200, html).end(`<!doctype html><title>Acme | Tools</title><h1>Acme</h1><p>Tools for teams.</p><script>for (let i = 0; i < 12; i++) fetch("http://${prefix}x" + i + ".example/data").catch(() => {});</script><div style="height:1400px"></div>`);
  });
  const root = tempDir();
  try {
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 1, sizes: "desktop", timeLimit: 100_000 });
    // Chrome 159 refuses a name past DNS's bounds itself as an invalid
    // address before it asks the proxy, so each is a file of the page's that
    // did not load, in the browser's words, counted the same way; Chrome 155
    // asked the proxy, which refused each.
    const { shownAddress } = require("../skills/easyscreenshotkit/scripts/lib/address");
    const all = manifest.pages[0].notes;
    const notes = all.filter((note) => /nothing was sent there/.test(note));
    const named = `it asked for http://${prefix}`.slice(0, "it asked for ".length + 200) + `, which is ${UNRESOLVED}: nothing was sent there`;
    const lost = `its data ${shownAddress(`http://${prefix}x0.example/data`)} did not load (net::ERR_INVALID_URL): its pictures may lack what its script draws from that data`;
    if (notes.length) assert.deepEqual(notes, [named, named, named, "it asked for 9 more addresses the run does not open: nothing was sent there"], all.join("\n"));
    else assert.deepEqual(all.filter((note) => /did not load/.test(note)), [lost, lost, lost, "9 more of its style sheets, scripts, fonts and data did not load"], all.join("\n"));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The proxy listens on 127.0.0.1 alone, and only while its browser runs:
// its port takes no connection at another address of this machine, as
// 127.0.0.2 or ::1 are, and none once the browser has closed.
test("the run's proxy listens on 127.0.0.1 alone, and its port takes no connection once its browser has closed", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  const reach = (host, port) =>
    new Promise((resolve) => {
      const socket = net.connect({ host, port }, () => {
        socket.destroy();
        resolve("connected");
      });
      socket.on("error", (err) => resolve(err.code));
      socket.setTimeout(3_000, () => {
        socket.destroy();
        resolve("no answer");
      });
    });
  const chrome = await launch();
  let closed = false;
  try {
    const { port } = chrome.proxy;
    assert.equal(await reach("127.0.0.1", port), "connected");
    const others = [...(process.platform === "linux" ? ["127.0.0.2"] : []), ...(noLoopback6 ? [] : ["::1"])];
    for (const host of others) assert.equal(await reach(host, port), "ECONNREFUSED", host);
    await chrome.close();
    closed = true;
    assert.equal(await reach("127.0.0.1", port), "ECONNREFUSED");
  } finally {
    if (!closed) await chrome.close();
  }
});

// The probes of the proxy are judged only once they have all come back: a
// browser that did not finish them in their time is said to be slow, with
// the start's advice (see launch()), not held by a policy, which nothing
// showed. Here a tab stands in for the browser's.
test("a browser that does not finish the proxy's probes in their time is not said to send its requests past the proxy", { timeout: 30_000 }, async () => {
  const proxy = { probe: "probe.easyscreenshotkit.invalid", loopback: "http://127.0.0.1:9/x", saw: () => false };
  const tab = (answer) => ({ on() {}, send: async (method) => (method === "Runtime.evaluate" ? answer() : {}) });
  // The probes' own timer won the race, with the time they had: here what
  // the start had left, a second kept, cut below their 10 s.
  assert.deepEqual(await proxySaid(tab(() => ({ result: { value: "late" } })), () => 5_000, proxy), { late: { ms: 4_000, cut: true } });
  assert.deepEqual(await proxySaid(tab(() => ({ result: { value: "late" } })), () => 40_000, proxy), { late: { ms: 10_000, cut: false } });
  // The call itself ran out of time.
  assert.deepEqual(await proxySaid(tab(() => Promise.reject(Object.assign(new Error("Runtime.evaluate timed out"), { timedOut: true }))), () => 5_000, proxy), { late: { ms: 4_000, cut: true } });
  // Done, and the proxy saw none of them: the browser goes past it.
  const { why } = await proxySaid(tab(() => ({ result: { value: "done" } })), () => 5_000, proxy);
  assert.match(why, /^does not send its requests through the proxy the run starts for it/);
  // Not done, but a request for this machine's own address came straight
  // to the proxy's port, past it: that holds however slow the browser is.
  const past = { ...proxy, saw: (kind) => kind === "direct" };
  assert.match((await proxySaid(tab(() => ({ result: { value: "late" } })), () => 5_000, past)).why, /^sends its requests for this machine's own addresses past the proxy/);
});

// A browser too slow to finish the probes in their time is not used, in the
// start's own words for a slow browser, with the time the probes had, 10 s:
// the words named the start's whole wait, 45 s here, and asked for a longer
// --timeout, which gives the probes no more. Here the program CHROME_PATH
// names relays the browser's pipe and holds back the answer to the probes'
// call, as a browser that does not finish them would leave it unanswered.
test("a browser that does not finish the proxy's probes in the start's time is said to be slow", { skip: noBrowser || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 90_000 }, async () => {
  setTimeLimit(60_000);
  const root = tempDir();
  const relay = path.join(root, "relay.js");
  fs.writeFileSync(
    relay,
    `"use strict";
const fs = require("fs");
const { spawn } = require("child_process");
const child = spawn(${JSON.stringify(findChrome())}, process.argv.slice(2), { stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] });
const fromKit = fs.createReadStream(null, { fd: 3 });
const toKit = fs.createWriteStream(null, { fd: 4 });
for (const stream of [fromKit, toKit, child.stdio[3], child.stdio[4]]) stream.on("error", () => {});
const held = new Set();
const split = (stream, take) => {
  let bytes = Buffer.alloc(0);
  stream.on("data", (chunk) => {
    bytes = Buffer.concat([bytes, chunk]);
    let at;
    while ((at = bytes.indexOf(0)) >= 0) {
      const text = bytes.subarray(0, at).toString();
      bytes = bytes.subarray(at + 1);
      take(text);
    }
  });
};
split(fromKit, (text) => {
  const msg = JSON.parse(text);
  if (msg.method === "Runtime.evaluate" && /RTCPeerConnection/.test(msg.params.expression)) held.add(msg.id);
  child.stdio[3].write(text + "\\0");
});
split(child.stdio[4], (text) => {
  const msg = JSON.parse(text);
  if (held.has(msg.id)) return;
  toKit.write(text + "\\0");
});
fromKit.on("end", () => child.stdio[3].end());
child.on("exit", (code) => process.exit(code === null ? 1 : code));
`,
  );
  const browser = path.join(root, "slow-chrome");
  fs.writeFileSync(browser, `#!/bin/sh\nexec ${sh(process.execPath)} ${sh(relay)} "$@"\n`, { mode: 0o755 });
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = browser;
  try {
    await assert.rejects(launch(), { message: "slow-chrome started but did not finish the run's checks of its proxy in 10 s. The machine may be too busy: try again." });
  } finally {
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Two checks of the documents the proxy refuses, for when it refuses one
// that the browser's own guard let through, as a lookup refusal of the
// run's that refuses() did not give: an http page answered with the
// proxy's own refusal is not shown as a page, and an https one whose
// tunnel it refused is named with its reason, not as a tunnel that failed.
// Here the rule's lookup refuses every name its refuses() lets through.
test("a document the proxy refuses past the browser's guard is not shown, and its reason is said", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  const { server, origin } = await serve((req, res) => res.writeHead(200, html).end("<!doctype html><title>Site</title><h1>Site</h1>"));
  const given = `${origin}/`;
  const rule = await guardFor(given);
  const walled = {
    ...rule,
    lookupFor: (raw) => (hostname, options, callback) => process.nextTick(callback, Object.assign(new Error(`${hostname} is ${NOT_GIVEN}`), { code: "ENOTPUBLIC", why: NOT_GIVEN, refused: `it is ${NOT_GIVEN}`, at: raw })),
  };
  let chrome = null;
  try {
    chrome = await launch();
    chrome.guard = walled;
    for (const url of [given, given.replace("http:", "https:")]) {
      const tab = await openTab(chrome, DESKTOP);
      try {
        await assert.rejects(navigate(tab, url), { message: `Could not open ${url}: it is ${NOT_GIVEN}.` });
      } finally {
        await closeTab(chrome, tab);
      }
    }
  } finally {
    if (chrome) await chrome.close();
    server.close();
  }
});

// A page taken on its loading screen as the run's time ran short is not told
// to give more time when its app is at an address the run does not open:
// more time does not bring it, as a longer run says it still showed a
// loading screen after 20 s, and the notes asked for more time beside the
// note that nothing was sent there. Here an app shell whose module script
// is on another port of this machine, in a run of 45 s.
test("a page taken on its loading screen whose app the run does not fetch is not told to give more time", { skip: noBrowser, timeout: 120_000 }, async () => {
  const other = await trap();
  const { server, origin } = await serve((req, res) => (req.url === "/" ? res.writeHead(200, html).end(`<!doctype html><title>App</title><div id="app"><h1>Loading…</h1></div><script type="module" src="http://127.0.0.1:${other.port}/app.js"></script>`) : res.writeHead(404).end()));
  const root = tempDir();
  try {
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 1, sizes: "desktop", timeLimit: 45_000 });
    const [page] = manifest.pages;
    assert.ok(page.notes.includes(`it asked for http://127.0.0.1:${other.port}, which is ${NOT_GIVEN}: nothing was sent there`), JSON.stringify(page.notes));
    assert.ok(page.notes.some((note) => ["taken while it still showed a loading screen", "still showed a loading screen after 20 s"].includes(note)), JSON.stringify(page.notes));
    assert.deepEqual(page.notes.filter((note) => /give more with --timeout/.test(note)), []);
    assert.deepEqual(other.seen, []);
  } finally {
    server.close();
    other.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page asked for with --page on another port of the site's host on this
// machine, at the path of a page the run took, is named with why the run
// does not open it, where it was said to be the same page as that one: no
// request goes there either way. In the screenshots and a demo's tour.
test("a page asked for on another port of the site's host is named with why it is not opened, not as the same page", { skip: noBrowser, timeout: 240_000 }, async () => {
  const other = await trap();
  const { server, origin } = await serve((req, res) => (req.url === "/" ? res.writeHead(200, html).end('<!doctype html><title>Acme | Tools</title><h1>Acme</h1><p>Tools for teams.</p><div style="height:1400px"></div>') : res.writeHead(404).end()));
  const root = tempDir();
  const elsewhere = `http://127.0.0.1:${other.port}/`;
  try {
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 1, extra: [elsewhere], sizes: "desktop", timeLimit: 120_000 });
    assert.ok(manifest.notes.includes(`${elsewhere} was asked for but not taken: ${NOT_GIVEN}.`), JSON.stringify(manifest.notes));
    assert.deepEqual(manifest.skipped, [{ url: elsewhere, reason: NOT_GIVEN }]);
    setTimeLimit(120_000);
    const chrome = await launch({ guard: await guardFor(`${origin}/`) });
    try {
      const tour = await pickPages(chrome, `${origin}/`, { pages: 1, extra: [elsewhere] });
      assert.deepEqual(tour.skipped, [{ url: elsewhere, reason: NOT_GIVEN }]);
    } finally {
      await chrome.close();
    }
    assert.deepEqual(other.seen, []);
  } finally {
    server.close();
    other.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that moves on once it has loaded to an address the browser could
// not open shows the browser's own error page, which is no page of the
// site: it is not taken. It was saved as the site's screenshot, its title
// the host's name and its heading "This site can't be reached", with exit
// 0. Here a page moves on as it has loaded, to a host that refuses and to
// one that answers nothing, whose connections fail in 3 s; and one moves on
// twice to pages of its own and then to the host that refuses, each once
// the run's clean-up has hidden its banner, so the last move comes as the
// run's last round of following it takes the page as it stands, and that
// round does not take it either. A demo's tour leaves such a page out in the same words,
// where it stayed in the tour and the demo stopped at the step that
// visited it, with "<url> could not be opened.".
test("a page that moves on to an address the browser cannot open is not taken as the browser's error page", { skip: noBrowser, timeout: 400_000 }, () =>
  withNames({ "moves.acme.example": "93.184.215.14", "dead.acme.example": "93.184.215.15", "hole.acme.example": "93.184.215.16", "home-moves.acme.example": "93.184.215.14" }, async () => {
    const { server, origin } = await serve((req, res) => {
      const to = { "/moves-dead": "http://dead.acme.example/landing", "/moves-hole": "http://hole.acme.example/landing", "/moves-thrice": "/thrice-1", "/thrice-1": "/thrice-2", "/thrice-2": "http://dead.acme.example/landing" }[req.url];
      const moving = req.url === "/" && String(req.headers.host).startsWith("home-moves.") ? "http://dead.acme.example/landing" : "";
      if (req.url === "/" && !moving) return res.writeHead(200, html).end('<!doctype html><title>Acme | Tools</title><h1>Acme</h1><p>Tools for teams.</p><div style="height:1400px"></div>');
      if (moving) return res.writeHead(200, html).end(`<!doctype html><title>Acme | Moving</title><h1>Moving</h1><p>This home page moves on.</p><div style="height:1400px"></div><script>addEventListener("load", () => setTimeout(() => (location.href = ${JSON.stringify(moving)}), 300));</script>`);
      if (!to) return res.writeHead(404).end();
      if (/thrice/.test(req.url)) return res.writeHead(200, html).end(`<!doctype html><title>Acme | Moving</title><h1>Moving</h1><p>This page moves on once its banner is hidden.</p><div style="height:1400px"></div><div id="banner" style="position:fixed;bottom:0;left:0;right:0;height:60px;background:#222;color:#fff">We use cookies on this site. <button>Accept</button></div><script>new ResizeObserver(([seen]) => { if (seen.contentRect.height === 0 && !window.moving) { window.moving = true; location.href = ${JSON.stringify(to)}; } }).observe(document.getElementById("banner"));</script>`);
      res.writeHead(200, html).end(`<!doctype html><title>Acme | Moving</title><h1>Moving</h1><p>This page moves on.</p><div style="height:1400px"></div><script>addEventListener("load", () => setTimeout(() => (location.href = ${JSON.stringify(to)}), 300));</script>`);
    });
    // dead.acme.example's address, 93.184.215.15, refuses each connection,
    // as reachAt() refuses one to an address it does not stand in for: a
    // port of this machine a server of the test's own had left, whose
    // program another test or job could take meanwhile, gave the page's
    // move that program's answer now and then.
    const stand = reachAt({ "93.184.215.14": `127.0.0.1:${new URL(origin).port}` });
    const reached = dialer.connect;
    dialer.connect = (options) => {
      if (options.host !== "93.184.215.16") return reached(options);
      const socket = new net.Socket();
      setTimeout(() => socket.destroy(Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" })), 3_000);
      return socket;
    };
    const root = tempDir();
    try {
      await assert.rejects(takeShots("http://moves.acme.example/moves-dead", { dir: path.join(root, "dead"), pages: 1, sizes: "desktop", timeLimit: 90_000 }), {
        message: "Could not open http://moves.acme.example/moves-dead: it moved on to http://dead.acme.example/landing once it had loaded, and the browser could not open that (net::ERR_CONNECTION_REFUSED).",
      });
      const { manifest } = await takeShots("http://moves.acme.example/", { dir: path.join(root, "hole"), pages: 1, extra: ["/moves-hole"], sizes: "desktop", timeLimit: 120_000 });
      assert.deepEqual(manifest.pages.map((page) => page.title), ["Acme | Tools"]);
      assert.ok(manifest.notes.some((note) => /^http:\/\/moves\.acme\.example\/moves-hole was asked for but not taken: could not be opened: it moved on to http:\/\/hole\.acme\.example\/landing once it had loaded, and the browser could not open that \(net::ERR_(CONNECTION_)?TIMED_OUT\)\.$/.test(note)), JSON.stringify(manifest.notes));
      assert.deepEqual(fs.readdirSync(path.join(root, "hole")).filter((name) => name.endsWith(".png")).sort(), ["01-home-desktop.png", "sheet.png"]);
      const thrice = await takeShots("http://moves.acme.example/", { dir: path.join(root, "thrice"), pages: 1, extra: ["/moves-thrice"], sizes: "desktop", timeLimit: 120_000 });
      assert.deepEqual(thrice.manifest.pages.map((page) => page.title), ["Acme | Tools"]);
      assert.ok(thrice.manifest.notes.includes("http://moves.acme.example/moves-thrice was asked for but not taken: could not be opened: it moved on to http://dead.acme.example/landing once it had loaded, and the browser could not open that (net::ERR_CONNECTION_REFUSED)."), JSON.stringify(thrice.manifest.notes));
      // A demo's tour, of the page given and of a page asked for.
      setTimeLimit(400_000);
      const chrome = await launch({ guard: await guardFor("http://moves.acme.example/") });
      try {
        const tour = await pickPages(chrome, "http://moves.acme.example/", { pages: 1, extra: ["/moves-dead"] });
        assert.deepEqual(tour.pages.map((page) => page.url), ["http://moves.acme.example/"]);
        assert.deepEqual(tour.skipped, [{ url: "http://moves.acme.example/moves-dead", reason: "could not be opened: it moved on to http://dead.acme.example/landing once it had loaded, and the browser could not open that (net::ERR_CONNECTION_REFUSED)" }]);
      } finally {
        await chrome.close();
      }
      const given = await launch({ guard: await guardFor("http://moves.acme.example/moves-dead") });
      try {
        await assert.rejects(pickPages(given, "http://moves.acme.example/moves-dead", { pages: 1 }), { message: "http://moves.acme.example/moves-dead was asked for but not taken: could not be opened: it moved on to http://dead.acme.example/landing once it had loaded, and the browser could not open that (net::ERR_CONNECTION_REFUSED). No demo was recorded." });
      } finally {
        await given.close();
      }
      // A home page given that moves on so: the tour stops at it, where it
      // went on with the browser's error page as the home page.
      const home = await launch({ guard: await guardFor("http://home-moves.acme.example/") });
      try {
        await assert.rejects(pickPages(home, "http://home-moves.acme.example/", { pages: 1 }), { message: "Could not open http://home-moves.acme.example/: it moved on to http://dead.acme.example/landing once it had loaded, and the browser could not open that (net::ERR_CONNECTION_REFUSED)." });
      } finally {
        await home.close();
      }
    } finally {
      dialer.connect = reached;
      stand.restore();
      server.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }));

// What the proxy did not pass on is told by its own records, never by an
// answer a page can read: a plain http site whose page fetch()ed its own
// address while its connection could not be made, or was reset, read the
// proxy's answer, headers and all, and the mark in them that told the run
// the proxy wrote it, and then sent that mark with its own answers, so a
// page of its own was left out as refused, in the site's own words, as at
// an address MAKERSMCP_REFUSE_ADDRESSES refuses that nobody asked for. Now
// the page reads no answer there at all, and a site's answer with such a
// header is the site's.
test("a site cannot learn what marks the proxy's own answers and send it with its own", { skip: noBrowser, timeout: 150_000 }, async () => {
  const learned = [];
  let told = null;
  const heard = new Promise((resolve) => (told = resolve));
  // The next connection the proxy makes to the site cannot be made, as when
  // the site has stopped listening a moment.
  let armed = false;
  const before = dialer.connect;
  dialer.connect = (options) => {
    if (!armed) return before(options);
    armed = false;
    const socket = new net.Socket();
    process.nextTick(() => socket.destroy(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })));
    return socket;
  };
  const forged = encodeURIComponent("at 10.9.8.7, an address MAKERSMCP_REFUSE_ADDRESSES refuses (forged by the site)");
  const { server, origin } = await serve(async (req, res) => {
    if (req.url === "/gone") return void req.socket.resetAndDestroy();
    if (req.url === "/arm") {
      armed = true;
      return res.writeHead(204).end();
    }
    if (req.url.startsWith("/learn?")) {
      learned.push(...JSON.parse(decodeURIComponent(req.url.slice("/learn?".length))));
      told();
      return res.writeHead(204).end();
    }
    if (req.url === "/pricing") {
      // Asked once the home page has read what it could.
      await Promise.race([heard, sleep(10_000)]);
      const marks = learned.flatMap((one) => [...one.matchAll(/x-easyscreenshotkit-[a-z]+=(\S+) /g)].map((m) => m[1]));
      return res.writeHead(200, { ...html, "x-easyscreenshotkit-refused": `${marks[0] || "nothing"} ${forged}`, "x-easyscreenshotkit-unreached": `${marks[0] || "nothing"} ECONNREFUSED` }).end('<!doctype html><title>Acme | Pricing</title><h1>Pricing</h1><p>Plans for teams of every size.</p><p><a href="/">Home</a></p><div style="height:1400px"></div>');
    }
    if (req.url !== "/") return res.writeHead(404).end();
    res.writeHead(200, html).end(`<!doctype html><title>Acme | Tools</title><h1>Acme</h1><p>Tools for teams.</p><p><a href="/pricing">Pricing</a></p><div style="height:1400px"></div>
<script>
const read = (path) => fetch(path).then((r) => [...r.headers].map(([k, v]) => k + "=" + v + " ").join("&"), (e) => "failed: " + e.message);
addEventListener("load", () => setTimeout(async () => {
  const reset = await read("/gone");
  await fetch("/arm");
  const down = await read("/down");
  fetch("/learn?" + encodeURIComponent(JSON.stringify([reset, down])));
}, 300));
</script>`);
  });
  const root = tempDir();
  try {
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 2, sizes: "desktop", timeLimit: 120_000 });
    // The page read no answer of the proxy's at all, for a connection reset
    // or one that could not be made.
    assert.equal(learned.length, 2, JSON.stringify(learned));
    for (const one of learned) assert.match(one, /^failed: /);
    assert.deepEqual(manifest.pages.map((page) => new URL(page.url).pathname), ["/", "/pricing"]);
    assert.deepEqual(manifest.skipped, []);
    assert.doesNotMatch(JSON.stringify(manifest), /forged by the site/);
  } finally {
    dialer.connect = before;
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// On the port given, this machine's own names are the host given where they
// reach an address of it: a site given at http://127.0.0.1:<port>/ whose
// page names its style, script and picture at http://localhost:<port>/, as
// Jekyll writes them from its site.url, is taken with them, as 0.1.3 took
// it, and they come from 127.0.0.1, the address given, where the page came
// unstyled with a broken picture and notes that called them not on the
// public internet.
test("a site given at 127.0.0.1 whose page names its files at localhost on the same port is taken with them", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  const asked = [];
  const { server, origin } = await serve((req, res) => {
    asked.push(`${req.url} ${req.headers.host}`);
    const port = new URL(origin).port;
    if (req.url === "/site.css") return res.writeHead(200, { "Content-Type": "text/css" }).end("h1 { color: rgb(200, 0, 0); }");
    if (req.url === "/app.js") return res.writeHead(200, { "Content-Type": "text/javascript" }).end('document.title = "script ran";');
    if (req.url === "/logo.svg") return res.writeHead(200, { "Content-Type": "image/svg+xml" }).end('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="rgb(0,160,0)"/></svg>');
    res.writeHead(200, html).end(`<!doctype html><title>Jekyll</title><link rel="stylesheet" href="http://localhost:${port}/site.css"><h1>Jekyll</h1><img id="logo" src="http://localhost:${port}/logo.svg"><script src="http://localhost:${port}/app.js"></script>`);
  });
  let chrome = null;
  try {
    chrome = await launch({ guard: await guardFor(`${origin}/`) });
    const tab = await openTab(chrome, DESKTOP);
    const unreached = [];
    tab.on(UNREACHED, (u) => unreached.push(u.url));
    try {
      assert.equal((await navigate(tab, `${origin}/`)).status, 200);
      const { result } = await tab.send("Runtime.evaluate", { expression: "({ title: document.title, color: getComputedStyle(document.querySelector('h1')).color, width: document.getElementById('logo').naturalWidth })", returnByValue: true });
      assert.deepEqual(result.value, { title: "script ran", color: "rgb(200, 0, 0)", width: 40 });
    } finally {
      await closeTab(chrome, tab);
    }
    assert.deepEqual(unreached, []);
    const port = new URL(origin).port;
    assert.deepEqual(asked.filter((line) => /^\/(app\.js|logo\.svg|site\.css) /.test(line)).sort(), [`/app.js localhost:${port}`, `/logo.svg localhost:${port}`, `/site.css localhost:${port}`]);
  } finally {
    if (chrome) await chrome.close();
    server.close();
  }
});

// What a page sends a site of this machine given as the address reaches it
// as the browser sent it: a cookie the page set to "José" and a header of
// "café" from a fetch(), each byte past ASCII as one, where the site got
// "JosÃ©" and a page that greets by that cookie showed it; a fetch() whose
// header holds DEL or another control character, which the proxy answered
// 400 itself; a fetch() of /ask?, which reached the site as /ask; and a
// form's POST, its body whole.
test("a page's cookie and headers past ASCII, a header with a control character and a form's POST reach the site as the browser sent them", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  const got = {};
  const named = (req, name) => Buffer.from(req.rawHeaders[req.rawHeaders.findIndex((one, i) => i % 2 === 0 && one.toLowerCase() === name) + 1] || "", "latin1").toString("hex");
  const site = http.createServer({ insecureHTTPParser: true }, (req, res) => {
    if (req.url === "/") {
      return res.writeHead(200, html).end(`<!doctype html><title>Forms</title><h1>Forms</h1><iframe name="sink"></iframe><form method="post" action="/form" target="sink"><input name="w" value="hello world"></form><script>
document.cookie = "n=Jos\\u00e9; path=/";
Promise.all([
  fetch("/echo", { headers: { "X-Name": "caf\\u00e9" } }).then((r) => r.status),
  fetch("/del", { headers: { "X-Test": "a\\u007fb" } }).then((r) => r.status),
  fetch("/c0", { headers: { "X-Test": "a\\u0001b" } }).then((r) => r.status),
  fetch("/ask?").then((r) => r.status),
]).then((codes) => { document.title = codes.join(" "); document.forms[0].submit(); }, (e) => (document.title = "failed " + e));
</script>`);
    }
    if (req.url === "/echo") Object.assign(got, { cookie: named(req, "cookie"), name: named(req, "x-name") });
    if (req.url === "/del" || req.url === "/c0") got[req.url.slice(1)] = named(req, "x-test");
    if (req.url.startsWith("/ask")) got.ask = req.url;
    const parts = [];
    req.on("data", (data) => parts.push(data));
    req.on("end", () => {
      if (req.url === "/form") got.form = Buffer.concat(parts).toString("latin1");
      res.writeHead(200, html).end("taken");
    });
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const given = `http://127.0.0.1:${site.address().port}/`;
  let chrome = null;
  try {
    chrome = await launch({ guard: await guardFor(given) });
    const tab = await openTab(chrome, DESKTOP);
    try {
      assert.equal((await navigate(tab, given)).status, 200);
      let title = "";
      for (let i = 0; i < 100 && !(got.form && title); i++) {
        ({ result: { value: title } } = await tab.send("Runtime.evaluate", { expression: "document.title", returnByValue: true }));
        if (title === "Forms") title = "";
        if (!(got.form && title)) await sleep(100);
      }
      assert.equal(title, "200 200 200 200");
    } finally {
      await closeTab(chrome, tab);
    }
    assert.deepEqual(got, { cookie: "6e3d4a6f73c3a9", name: "636166e9", del: "617f62", c0: "610162", ask: "/ask?", form: "w=hello+world" });
  } finally {
    if (chrome) await chrome.close();
    site.close();
  }
});

// siteOf() hands the URL parser only an address's scheme, host and port,
// found by one scan up to the first slash, question mark, hash or backslash
// after the scheme (see siteOf() in proxy.js), so a long path or query costs
// it nothing more: read whole, 2,000 addresses of 100,000 characters took
// 248 to 288 ms of the thread at their sends (see watchProxy() in
// chrome.js). With the URL parser stood in by one that counts what it is
// handed, an http and an https address with a host of 30 characters and a
// path and query of 1,000,000 hand it nothing longer than 60 characters, and
// give the same key, place and shown as the address with no path.
test("siteOf() hands the URL parser an address's scheme, host and port alone, however long its path and query", () => {
  const { siteOf } = require("../skills/easyscreenshotkit/scripts/lib/proxy");
  const Parser = globalThis.URL;
  const handed = [];
  globalThis.URL = class extends Parser {
    constructor(input, base) {
      handed.push(String(input).length);
      super(input, base);
    }
  };
  try {
    const host = `${"h".repeat(26)}.com`;
    assert.equal(host.length, 30);
    for (const scheme of ["http", "https"]) {
      const bare = `${scheme}://${host}`;
      const long = `${bare}/${"p".repeat(500_000)}?${"q".repeat(499_999)}`;
      handed.length = 0;
      const site = siteOf(long);
      const most = handed.reduce((a, b) => Math.max(a, b), 0);
      assert.ok(handed.length > 0 && most <= 60, `${scheme}: the URL parser was handed ${handed.length} inputs, the longest of ${most} characters`);
      assert.deepEqual(site, siteOf(bare));
      assert.deepEqual(site, siteOf(`${bare}/`));
    }
  } finally {
    globalThis.URL = Parser;
  }
});
