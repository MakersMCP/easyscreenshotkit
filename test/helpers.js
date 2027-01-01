"use strict";

// Test helpers: a minimal PNG reader and writer, a local web server, a
// browser behind a relay of its pipe and the command line run to its end.

const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const { spawn } = require("node:child_process");
const path = require("node:path");
const zlib = require("node:zlib");
const { roomIn, findChrome } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { findFfmpeg } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");

// A path or a word quoted for sh as a whole, each ' written as '\'': in
// double quotes a $, a backquote or a ! of a temp folder's path would be
// read by the shell, and the stand-in would write somewhere else.
const sh = (text) => `'${String(text).replace(/'/g, "'\\''")}'`;

// Why the kit starts no browser from this temp folder, in its own words, or
// false, as a test's skip takes it (an empty reason skips the test too): on
// Linux one whose path holds PATH's delimiter, where the browser's
// stand-ins could not come first on its PATH, and on macOS one whose path
// leaves no room for the socket the browser opens there (see chrome.js). A
// test that starts a browser from it, or a program in its place, skips with
// that.
function tempProblem(tmp = os.tmpdir()) {
  if (process.platform === "linux" && tmp.includes(path.delimiter)) return `the temp folder's path, ${tmp}, has a ${path.delimiter} in it, which parts the folders of PATH`;
  if (process.platform === "darwin" && !roomIn(tmp)) return `the temp folder's path, ${tmp}, is too long for the socket the browser opens there`;
  return false;
}

// Whether the tests run on CI, as GitHub's runners say with CI=true.
function onCi() {
  const value = process.env.CI || "";
  return value !== "" && !/^(false|0)$/i.test(value);
}

// A test that needs the browser or ffmpeg is skipped where this machine has
// none, with the reason. On CI every runner has Google Chrome and the
// workflows install ffmpeg, and a runner on which either was not found
// would pass with every such test skipped. So a test file that needs them
// calls this before its first test: on CI it stops there, saying what is
// missing, and elsewhere it does nothing. A job that runs without a browser on
// purpose says why in EASYSCREENSHOTKIT_TESTS_WITHOUT_CHROME, as test.yml's
// no-chrome does, and needs ffmpeg alone.
function missingOnCi() {
  if (!onCi()) return;
  const without = String(process.env.EASYSCREENSHOTKIT_TESTS_WITHOUT_CHROME || "").trim();
  const missing = [!without && !findChrome() && "no Chrome, Chromium, Edge or Brave", !findFfmpeg() && "no ffmpeg"].filter(Boolean);
  if (missing.length) throw new Error(`${missing.join(" and ")} found on CI, where every runner has to have Google Chrome and ffmpeg: the tests that need them would be skipped, so this file fails instead`);
}

// Minimal PNG reader for 8-bit RGB/RGBA, non-interlaced (what Chrome
// writes), every filter type.
function readPng(fileOrBuffer) {
  const buf = Buffer.isBuffer(fileOrBuffer) ? fileOrBuffer : fs.readFileSync(fileOrBuffer);
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      channels = data[9] === 6 ? 4 : 3;
    } else if (type === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= channels ? pixels[y * stride + x - channels] : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0;
      let p = v;
      if (filter === 1) p = v + a;
      else if (filter === 2) p = v + b;
      else if (filter === 3) p = v + ((a + b) >> 1);
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        p = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      pixels[y * stride + x] = p & 0xff;
    }
  }
  return { width, height, pixel: (x, y) => [...pixels.subarray(y * stride + x * channels, y * stride + x * channels + 3)] };
}

function crc(buf) {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

// Minimal PNG writer: 8-bit RGB, each row filtered with filterOf(y), the
// way an encoder picks a filter per row.
function pngOf(width, height, color, filterOf = () => 0) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = width * 3;
  const plain = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) Buffer.from(color(x, y)).copy(plain, y * stride + x * 3);
  }
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const filter = filterOf(y);
    raw[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x++) {
      const v = plain[y * stride + x];
      const a = x >= 3 ? plain[y * stride + x - 3] : 0;
      const b = y > 0 ? plain[(y - 1) * stride + x] : 0;
      const c = x >= 3 && y > 0 ? plain[(y - 1) * stride + x - 3] : 0;
      let p = 0;
      if (filter === 1) p = a;
      else if (filter === 2) p = b;
      else if (filter === 3) p = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      raw[y * (stride + 1) + 1 + x] = (v - p) & 0xff;
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

async function serve(handler) {
  const server = http.createServer(handler).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

// Within a few levels of a color: anti-aliasing and color profiles differ.
function near(actual, expected, tolerance = 12) {
  return actual.every((v, i) => Math.abs(v - expected[i]) <= tolerance);
}

// The processes under pid, each with its command line, from /proc: none
// where there is no /proc.
function descendants(pid) {
  let kids = [];
  try {
    kids = fs.readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
  return kids.flatMap((kid) => {
    let args = "";
    try {
      args = fs.readFileSync(`/proc/${kid}/cmdline`, "utf8");
    } catch {
      // Gone already.
    }
    return [{ pid: kid, args }, ...descendants(kid)];
  });
}

// A browser for CHROME_PATH that is the real one, `browser`, behind a relay
// of the DevTools pipe (file descriptors 3 and 4) that drops the answer to
// an input event under way as the page's main frame starts to move on to
// another document, or as a frame of it that runs in a process of its own
// commits another (the browser says so of the frame's target), as Chrome
// does at times: it can drop such an event with the document it was for,
// and then the call that sent it never hears back. A tab's main frame is
// the target it was attached by. holdMs: how long the answer to each input
// event is held before it goes on, so that a frame's move a moment after
// the answer came, which the browser tells only once the frame has moved,
// still drops it; with `only` that of events of this one type alone, as a click
// comes after dozens of moves of the mouse. Returns the wrapper to set CHROME_PATH
// to, and dropped(): what it dropped, a line each.
function relayBrowser(root, browser, { holdMs = 0, only = "" } = {}) {
  const script = path.join(root, "relay.js");
  const log = path.join(root, "dropped.log");
  fs.writeFileSync(
    script,
    `"use strict";
const fs = require("fs");
const { spawn } = require("child_process");
const child = spawn(${JSON.stringify(browser)}, process.argv.slice(2), { stdio: ["ignore", "inherit", "inherit", "pipe", "pipe"] });
const fromKit = fs.createReadStream(null, { fd: 3 });
const toKit = fs.createWriteStream(null, { fd: 4 });
for (const stream of [fromKit, toKit, child.stdio[3], child.stdio[4]]) stream.on("error", () => {});
const inputs = new Map();
const attaching = new Map();
const mainOf = new Map();
const dropped = new Set();
const frameUrls = new Map();
const dropFor = (session, why) => {
  for (const [id, call] of inputs) {
    if (call.session !== session || dropped.has(id)) continue;
    dropped.add(id);
    fs.appendFileSync(${JSON.stringify(log)}, call.what + " as " + why + "\\n");
  }
};
const split = (stream, take) => {
  let held = Buffer.alloc(0);
  stream.on("data", (chunk) => {
    held = Buffer.concat([held, chunk]);
    let at;
    while ((at = held.indexOf(0)) >= 0) {
      const text = held.subarray(0, at).toString();
      held = held.subarray(at + 1);
      take(text);
    }
  });
};
split(fromKit, (text) => {
  const msg = JSON.parse(text);
  if (/^Input\\./.test(msg.method)) inputs.set(msg.id, { session: msg.sessionId, what: msg.method + " " + msg.params.type });
  if (msg.method === "Target.attachToTarget") attaching.set(msg.id, msg.params.targetId);
  child.stdio[3].write(text + "\\0");
});
split(child.stdio[4], (text) => {
  const msg = JSON.parse(text);
  if (attaching.has(msg.id)) {
    if (msg.result && msg.result.sessionId) mainOf.set(msg.result.sessionId, attaching.get(msg.id));
    attaching.delete(msg.id);
  }
  const moving = msg.method === "Page.frameRequestedNavigation" || (msg.method === "Page.frameStartedNavigating" && !/sameDocument/i.test(msg.params.navigationType || ""));
  if (moving && msg.sessionId && msg.params.frameId === mainOf.get(msg.sessionId)) dropFor(msg.sessionId, "the page moved on to " + msg.params.url);
  const frame = /^Target\\.target(Created|InfoChanged)$/.test(msg.method || "") && msg.params.targetInfo.type === "iframe" ? msg.params.targetInfo : null;
  if (frame) {
    const was = frameUrls.get(frame.targetId);
    frameUrls.set(frame.targetId, frame.url);
    if (was !== undefined && was !== frame.url) for (const [session, main] of mainOf) if (main === frame.parentFrameId) dropFor(session, "a frame of the page moved on to " + frame.url);
  }
  if (inputs.has(msg.id)) {
    if (dropped.has(msg.id)) return void inputs.delete(msg.id);
    if (${Number(holdMs)} > 0 && inputs.get(msg.id).what.endsWith(${JSON.stringify(only)})) {
      setTimeout(() => {
        inputs.delete(msg.id);
        if (!dropped.has(msg.id)) toKit.write(text + "\\0");
      }, ${Number(holdMs)});
      return;
    }
    inputs.delete(msg.id);
  }
  toKit.write(text + "\\0");
});
fromKit.on("end", () => child.stdio[3].end());
child.on("exit", (code) => process.exit(code === null ? 1 : code));
`,
  );
  const wrapper = path.join(root, "relayed-chrome");
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${sh(process.execPath)} ${sh(script)} "$@"\n`, { mode: 0o755 });
  return { browser: wrapper, dropped: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : []) };
}

// A browser for CHROME_PATH that is the real one, `browser`, behind a relay
// of the DevTools pipe that has it crash a tab's page as the kit takes the
// tab's first screenshot: it passes every message on, and right after the
// first Page.captureScreenshot to a tab that opened an address matching
// `page` (a regular expression; every tab when it is none), it sends
// Page.crash for that tab, which ends its page's process alone while the
// browser goes on, as the system can end one for its memory (Chrome does
// not do it while the tab has a navigation under way). The kit hears of it
// as Chrome 157 tells it, whatever the browser: the screenshot answered
// "Unable to capture screenshot", and 150 ms later Inspector.targetCrashed,
// where Chrome 155 sends that event first and no answer. The browser's own
// answer to that screenshot is dropped, whenever it comes: passed on where
// it came before the crash, it gave the kit the frame it took, and a demo
// whose frames tab the test crashed ended well. With committed (a
// regular expression), the crash comes instead delayMs after the browser
// says that a tab's main frame committed an address matching it, while the
// kit waits on that page with no call of its under way there, and the kit
// hears of it by Inspector.targetCrashed alone; no screenshot starts it then.
// Returns the wrapper to set CHROME_PATH to, crashed(): what it did, a line
// each, and times(): when it passed Inspector.targetCrashed on to the kit
// (crashed) and when the kit then first asked the browser to close a tab
// (closed), as Date.now() gives them, or 0.
function crashingBrowser(root, browser, { page = "", committed = "", delayMs = 0 } = {}) {
  const script = path.join(root, "crashing.js");
  const log = path.join(root, "crashing.log");
  const stamps = path.join(root, "crashing-times.log");
  fs.writeFileSync(
    script,
    `"use strict";
const fs = require("fs");
const { spawn } = require("child_process");
const child = spawn(${JSON.stringify(browser)}, process.argv.slice(2), { stdio: ["ignore", "inherit", "inherit", "pipe", "pipe"] });
const fromKit = fs.createReadStream(null, { fd: 3 });
const toKit = fs.createWriteStream(null, { fd: 4 });
for (const stream of [fromKit, toKit, child.stdio[3], child.stdio[4]]) stream.on("error", () => {});
const note = (line) => fs.appendFileSync(${JSON.stringify(log)}, line + "\\n");
const page = ${JSON.stringify(page)} ? new RegExp(${JSON.stringify(page)}) : null;
const committed = ${JSON.stringify(committed)} ? new RegExp(${JSON.stringify(committed)}) : null;
const stamp = (what) => fs.appendFileSync(${JSON.stringify(stamps)}, what + " " + Date.now() + "\\n");
const opened = new Set();
// The tab crashed and the screenshot under way there, once it is sent.
let crashing = null;
const split = (stream, take) => {
  let held = Buffer.alloc(0);
  stream.on("data", (chunk) => {
    held = Buffer.concat([held, chunk]);
    let at;
    while ((at = held.indexOf(0)) >= 0) {
      const text = held.subarray(0, at).toString();
      held = held.subarray(at + 1);
      take(text);
    }
  });
};
split(fromKit, (text) => {
  const msg = JSON.parse(text);
  if (msg.method === "Page.navigate" && msg.sessionId && (!page || page.test(msg.params.url))) opened.add(msg.sessionId);
  if (crashing && crashing.told && !crashing.closing && msg.method === "Target.closeTarget") {
    crashing.closing = true;
    stamp("closed");
  }
  child.stdio[3].write(text + "\\0");
  if (!committed && !crashing && msg.method === "Page.captureScreenshot" && opened.has(msg.sessionId)) {
    crashing = { session: msg.sessionId, id: msg.id, answered: false };
    note("Page.crash");
    child.stdio[3].write(JSON.stringify({ id: 2000000000, sessionId: crashing.session, method: "Page.crash", params: {} }) + "\\0");
  }
});
split(child.stdio[4], (text) => {
  const msg = JSON.parse(text);
  if (msg.id === 2000000000) return;
  const frame = msg.method === "Page.frameNavigated" && msg.sessionId && msg.params.frame;
  if (committed && !crashing && frame && !frame.parentId && committed.test(frame.url)) {
    crashing = { session: msg.sessionId, id: null, answered: true };
    setTimeout(() => {
      note("Page.crash");
      child.stdio[3].write(JSON.stringify({ id: 2000000000, sessionId: crashing.session, method: "Page.crash", params: {} }) + "\\0");
    }, ${Number(delayMs)});
  }
  if (crashing && msg.id === crashing.id && msg.sessionId === crashing.session) return;
  if (crashing && msg.method === "Inspector.targetCrashed" && msg.sessionId === crashing.session) {
    if (!crashing.answered) {
      crashing.answered = true;
      toKit.write(JSON.stringify({ id: crashing.id, sessionId: crashing.session, error: { code: -32000, message: "Unable to capture screenshot" } }) + "\\0");
    }
    note("Inspector.targetCrashed");
    return void setTimeout(() => {
      toKit.write(text + "\\0");
      crashing.told = true;
      stamp("crashed");
    }, 150);
  }
  toKit.write(text + "\\0");
});
fromKit.on("end", () => child.stdio[3].end());
child.on("exit", (code) => process.exit(code === null ? 1 : code));
`,
  );
  const wrapper = path.join(root, "crashing-chrome");
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${sh(process.execPath)} ${sh(script)} "$@"\n`, { mode: 0o755 });
  const times = () => {
    const read = fs.existsSync(stamps) ? fs.readFileSync(stamps, "utf8").split("\n").filter(Boolean) : [];
    const of = (what) => Number((read.find((line) => line.startsWith(`${what} `)) || " 0").split(" ")[1]);
    return { crashed: of("crashed"), closed: of("closed") };
  };
  return { browser: wrapper, crashed: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : []), times };
}

// Runs the command line with args and resolves to how it ended: { status,
// stdout, stderr } once it has, or { stdout, stderr, held: true } when it had
// printed its whole JSON (--json) holdMs before and still had not exited, as
// a run held by a program left running did; it is killed then.
function runUntilOver(cli, args, { env = process.env, holdMs = 20_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], { env });
    let stdout = "";
    let stderr = "";
    let timer = null;
    child.stdout.on("data", (d) => {
      stdout += d;
      if (timer || !/\n\}\n$/.test(stdout)) return;
      timer = setTimeout(() => {
        resolve({ stdout, stderr, held: true });
        child.kill("SIGKILL");
      }, holdMs);
    });
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

// Servers of this process standing in for sites on the public internet: the
// run's proxy connects the browser only to an address its rule judged (see
// proxy.js), the one the name's lookup gave, so a test whose names resolve
// to public addresses (see withNames() in the tests) has the proxy's
// connections to those addresses go to its servers on 127.0.0.1 instead.
// map: by "address" or "address:port", where the connection goes, as
// "127.0.0.1" on the same port or "127.0.0.1:<port>". A connection to any
// other address on the public internet fails, as no connection leaves this
// machine in a test, and one to an address that is not goes as it would.
// made(): the connections asked for, as "address:port", in order. Returns
// { made, restore }, restore putting the proxy's own back.
function reachAt(map) {
  const net = require("node:net");
  const { dialer } = require("../skills/easyscreenshotkit/scripts/lib/proxy");
  const { notPublicIp } = require("../skills/easyscreenshotkit/scripts/lib/address");
  const before = dialer.connect;
  const made = [];
  dialer.connect = (options) => {
    const at = `${options.host}:${options.port}`;
    made.push(at);
    const to = map[at] ?? map[options.host];
    if (to !== undefined) {
      const [host, port] = String(to).split(":");
      return before({ ...options, host, port: port ? Number(port) : options.port, family: 4 });
    }
    if (notPublicIp(options.host)) return before(options);
    const socket = new net.Socket();
    process.nextTick(() => socket.destroy(Object.assign(new Error(`no connection leaves this machine in a test: ${at}`), { code: "ECONNREFUSED" })));
    return socket;
  };
  return { made: () => [...made], restore: () => (dialer.connect = before) };
}

// A DNS server of a site's that answers the first question for each name of
// `names` with a public address, 93.184.215.14, and each later one with
// 127.0.0.1, as such a server can. A name is the same to it with the dots
// at its end or without, as the system's lookup asks it for cdn.example.
// and for cdn.example alike. Each request of the kit's to such a name stops
// before it connects, and reached() resolves to the addresses the lookup it
// was given hands back, the ones it would connect to; asked(): the names
// the DNS was asked for. Other names are looked up, and requests to other
// hosts sent, as they would be.
async function withRebinding(names, body) {
  const dns = require("node:dns");
  const https = require("node:https");
  const bare = (host) => String(host).replace(/\.+$/, "").toLowerCase();
  const held = (host) => names.includes(bare(host));
  const lookup = dns.lookup;
  const asked = [];
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    if (!held(host)) return lookup(host, options, callback);
    const before = asked.filter((one) => bare(one) === bare(host)).length;
    asked.push(host);
    const address = before ? "127.0.0.1" : "93.184.215.14";
    process.nextTick(callback, null, options && options.all ? [{ address, family: 4 }] : address, 4);
  };
  const reached = [];
  const saved = [http, https].map((client) => client.get);
  [http, https].forEach((client, i) => {
    client.get = (url, options, ...rest) => {
      const at = url instanceof URL ? url : new URL(String(url));
      if (!held(at.hostname)) return saved[i].call(client, url, options, ...rest);
      const resolve = (options && options.lookup) || dns.lookup;
      reached.push(new Promise((done) => resolve(at.hostname, { all: true }, (err, list) => done(err ? err.code : list.map((one) => one.address).join(",")))));
      throw new Error(`no request leaves this machine in a test: ${at.href}`);
    };
  });
  try {
    return await body({ reached: () => Promise.all(reached), asked: () => [...asked] });
  } finally {
    dns.lookup = lookup;
    [http, https].forEach((client, i) => (client.get = saved[i]));
  }
}

// The most addresses parsed between two turns of the event loop while
// body() ran, and what body() resolved to: each address made with new URL()
// is counted, by a class of its own in the place of the global URL
// meanwhile, and a ticker that runs at each turn of the event loop notes
// the count. A pass over a page's links parses a few addresses for each
// link, so this judges its longest stretch with no turn by the work in it,
// which no load moves. Judged by the main thread's CPU time between two
// turns of a timer, as it was, it counted the garbage collection a busy
// machine makes longer too: in a container on a loaded machine a pass that
// gave the event loop a turn every 1,000 links held the thread 1,159 ms.
async function mostParsed(body) {
  const Url = globalThis.URL;
  let parsed = 0;
  globalThis.URL = class extends Url {
    constructor(...args) {
      super(...args);
      parsed++;
    }
  };
  let last = 0;
  let most = 0;
  let ticking = true;
  const note = () => {
    most = Math.max(most, parsed - last);
    last = parsed;
  };
  const tick = () => {
    if (!ticking) return;
    note();
    setImmediate(tick);
  };
  setImmediate(tick);
  try {
    const result = await body();
    note();
    return { result, most };
  } finally {
    ticking = false;
    globalThis.URL = Url;
  }
}

// The addresses new URL() was asked to read while body() ran that which()
// picks (it is given the input and the base as strings, "" for none), each
// cut to its first 80 characters, and what body() resolved to: each call is
// counted as it starts, before the parser reads its input, by a class of
// its own in the place of the global URL meanwhile, so one the parser takes
// seconds over, or refuses, counts as read. It stands in for the thread's
// CPU time where what made a call slow was new URL() reading an address:
// a count, which no load and no slower machine moves.
async function urlsRead(body, which) {
  const Url = globalThis.URL;
  const read = [];
  globalThis.URL = class extends Url {
    constructor(input, base) {
      const text = String(input);
      if (which(text, base === undefined ? "" : String(base))) read.push(text.slice(0, 80));
      super(input, base);
    }
  };
  try {
    return { result: await body(), read };
  } finally {
    globalThis.URL = Url;
  }
}

// How a call under way ended, { value } or { err }, and how long it took on
// the test's own clock: node:test's mock timers, which the test has enabled
// for setTimeout and Date. The clock moves step ms at each turn of the event
// loop while the call is under way, most ms at most, so each wait of the
// kit's ends at the time it was set for, with no time taken and no load able
// to move it, and the time a call took is exact. While a file is read or
// written the clock stands, as the disk's time is none of the clock's: the
// most turns, all empty, took 31 ms on a machine whose disk was slower.
async function onTestClock(t, call, { step = 10, most = 120_000 } = {}) {
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  const started = Date.now();
  let end = null;
  Promise.resolve(call).then(
    (value) => (end = { value }),
    (err) => (end = { err }),
  );
  for (let moved = 0; moved <= most; ) {
    await turn();
    if (end) break;
    if (process.getActiveResourcesInfo().some((what) => what.startsWith("FSReq"))) continue;
    t.mock.timers.tick(step);
    moved += step;
  }
  if (!end) throw new Error(`the call was still under way ${most} ms in on the test's clock`);
  return { ...end, ms: Date.now() - started };
}

// A clock of the test's own for the kit's turns by time (see time.js
// pacer()), in the place of performance.now() while body() runs, which only
// the work moves: each unit of work adds 1 ms to it. So a pass that has held
// the thread its slice (SLICE_MS) of that clock takes a turn of the event
// loop at the next place where it looks, and the most units between two
// turns is a count that no load and no slower machine moves, where the
// thread's CPU time between two turns grew with a busy machine's load.
// body() is handed count(n), which adds n units (1 if none); with parses
// set, each address new URL() is asked to make is a unit too. onUnit() runs
// at each unit, so a test can move its own Date with the clock. Gives what
// body() resolved to, the most units between two turns, the turns taken and
// the units in all.
async function turnsByUnits(body, { parses = false, onUnit = () => {} } = {}) {
  const now = performance.now;
  const Url = globalThis.URL;
  let units = 0;
  let last = 0;
  let most = 0;
  let turns = 0;
  let ticking = true;
  const count = (n = 1) => {
    for (let i = 0; i < n; i++) {
      units++;
      onUnit();
    }
  };
  performance.now = () => units;
  if (parses) {
    globalThis.URL = class extends Url {
      constructor(...args) {
        count();
        super(...args);
      }
    };
  }
  const note = () => {
    most = Math.max(most, units - last);
    last = units;
  };
  const tick = () => {
    if (!ticking) return;
    turns++;
    note();
    setImmediate(tick);
  };
  setImmediate(tick);
  try {
    const result = await body(count);
    note();
    return { result, most, turns, units };
  } finally {
    ticking = false;
    performance.now = now;
    globalThis.URL = Url;
  }
}

// A browser for CHROME_PATH that is the real one, `browser`, behind a relay
// of the DevTools pipe that has a tab's page reload itself right after the
// kit asks for a screenshot of it (EREGRESS-1): it passes every message on,
// and right after each Page.captureScreenshot numbered first to last, or
// numbered as one of `at`, of the tabs whose main frame last committed an
// address matching `page` (a
// regular expression; every web address when it is none, so the kit's own
// pages on file: are not counted), it sends Runtime.evaluate of
// location.reload() to that tab, as the page's own script would, and keeps
// its answer from the kit. On Chrome 155 such a screenshot got no answer
// once the new document had committed, and one answered before the reload
// committed let the page be taken: so the relay keeps the answer of a
// screenshot it reloaded the page after from the kit too, and every such
// screenshot is lost to the reload, however late the reload commits on a
// busy machine. Returns the wrapper to set CHROME_PATH to, and reloads(): a
// line for each reload it sent, for each screenshot it counted that was
// answered, kept from the kit or never answered, and for each document such
// a tab committed.
function reloadingBrowser(root, browser, { page = "^https?:", first = 1, last = first, at = [] } = {}) {
  fs.mkdirSync(root, { recursive: true });
  const script = path.join(root, "reloading.js");
  const log = path.join(root, "reloading.log");
  fs.writeFileSync(
    script,
    `"use strict";
const fs = require("fs");
const { spawn } = require("child_process");
const child = spawn(${JSON.stringify(browser)}, process.argv.slice(2), { stdio: ["ignore", "inherit", "inherit", "pipe", "pipe"] });
const fromKit = fs.createReadStream(null, { fd: 3 });
const toKit = fs.createWriteStream(null, { fd: 4 });
for (const stream of [fromKit, toKit, child.stdio[3], child.stdio[4]]) stream.on("error", () => {});
const note = (line) => fs.appendFileSync(${JSON.stringify(log)}, line + "\\n");
const page = new RegExp(${JSON.stringify(page)});
const urlOf = new Map();
const asked = new Map();
const reloaded = new Set();
let captures = 0;
const split = (stream, take) => {
  let held = Buffer.alloc(0);
  stream.on("data", (chunk) => {
    held = Buffer.concat([held, chunk]);
    let at;
    while ((at = held.indexOf(0)) >= 0) {
      const text = held.subarray(0, at).toString();
      held = held.subarray(at + 1);
      take(text);
    }
  });
};
split(fromKit, (text) => {
  const msg = JSON.parse(text);
  child.stdio[3].write(text + "\\0");
  if (msg.method !== "Page.captureScreenshot" || !msg.sessionId || !page.test(urlOf.get(msg.sessionId) || "")) return;
  captures++;
  asked.set(msg.id, captures);
  if ((captures < ${Number(first)} || captures > ${Number(last)}) && !${JSON.stringify(at.map(Number))}.includes(captures)) return;
  note("reload after screenshot " + captures);
  reloaded.add(msg.id);
  child.stdio[3].write(JSON.stringify({ id: 2000000000 + captures, sessionId: msg.sessionId, method: "Runtime.evaluate", params: { expression: "location.reload()" } }) + "\\0");
});
split(child.stdio[4], (text) => {
  const msg = JSON.parse(text);
  if (msg.id >= 2000000000) return;
  if (asked.has(msg.id)) {
    const kept = reloaded.delete(msg.id);
    note("screenshot " + asked.get(msg.id) + (kept ? " answered, kept from the kit" : " answered"));
    asked.delete(msg.id);
    if (kept) return;
  }
  const frame = msg.method === "Page.frameNavigated" && msg.sessionId && msg.params.frame;
  if (frame && !frame.parentId) {
    urlOf.set(msg.sessionId, frame.url);
    if (page.test(frame.url)) note("commit after screenshot " + captures);
  }
  toKit.write(text + "\\0");
});
fromKit.on("end", () => child.stdio[3].end());
child.on("exit", (code) => {
  for (const n of asked.values()) note("screenshot " + n + " never answered");
  process.exit(code === null ? 1 : code);
});
`,
  );
  const wrapper = path.join(root, "reloading-chrome");
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${sh(process.execPath)} ${sh(script)} "$@"\n`, { mode: 0o755 });
  return { browser: wrapper, reloads: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : []) };
}

// A site in two languages (EREGRESS-2): English at the root, Turkish under
// /tr/, each page naming both versions by hreflang (and x-default). Its
// sitemap lists the English pages, or with both the second language's too;
// with template every version says lang="en", as a site's template can. The
// menu of the second language's pages links two of them, and the English
// home page. at: where the alternates name the versions, "own" (the site's
// own address), "elsewhere" (https://acme.example, as a site served on a dev
// server or a staging host names its public address), "localhost" (the
// server's port at localhost, as Jekyll writes a site served at 127.0.0.1),
// or "none" (no alternates, each page's lang alone) (W44-1, W44-2). lone:
// /customers and /integrations name no version of theirs in the second
// language, only themselves in English. second: the second language, "tr",
// or "de" with its pages under /de/, for a site that has no Turkish version
// (W44-3). asked: the paths asked for. Resolves to {server, origin, asked}.
async function langSite({ both = false, template = false, at = "own", lone = false, second = "tr" } = {}) {
  const pairs = {
    tr: [
      ["/", "/tr/", "Acme", "Acme ana sayfa"],
      ["/features", "/tr/ozellikler", "Features", "Ozellikler"],
      ["/pricing", "/tr/fiyatlar", "Pricing", "Fiyatlar"],
      ["/customers", "/tr/musteriler", "Customers", "Musteriler"],
      ["/integrations", "/tr/entegrasyonlar", "Integrations", "Entegrasyonlar"],
    ],
    de: [
      ["/", "/de/", "Acme", "Acme Startseite"],
      ["/features", "/de/funktionen", "Features", "Funktionen"],
      ["/pricing", "/de/preise", "Pricing", "Preise"],
      ["/customers", "/de/kunden", "Customers", "Kunden"],
      ["/integrations", "/de/integrationen", "Integrations", "Integrationen"],
    ],
  }[second];
  const asked = [];
  let origin = "";
  let named = "";
  const text = (lang) =>
    ({
      tr: "Urunumuz ekiplerin daha az toplanti ve daha net planlarla her hafta daha hizli is cikarmasina yardim eder.",
      de: "Unser Produkt hilft Teams, mit weniger Meetings und klareren Planen jede Woche schneller zu liefern.",
    })[lang] || "Our product helps teams ship faster with fewer meetings and clearer plans for every week of the year.";
  const links = (en, other) => {
    if (at === "none") return "";
    const theirs = lone && ["/customers", "/integrations"].includes(en) ? "" : `<link rel="alternate" hreflang="${second}" href="${named}${other}">`;
    return `<link rel="alternate" hreflang="en" href="${named}${en}">${theirs}<link rel="alternate" hreflang="x-default" href="${named}${en}">`;
  };
  const html = ({ lang, title, nav, en, other }) =>
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | Acme</title>${links(en, other)}<style>body{margin:0;font-family:sans-serif}header{padding:20px;background:#123}header a{color:#fff}</style></head><body><header><nav>${nav}</nav></header><main><h1>${title}</h1>${`<p>${text(lang)}</p>`.repeat(6)}</main></body></html>`;
  const navEn = `<a href="/features">Features</a> <a href="/pricing">Pricing</a> <a href="/${second}/">${second === "tr" ? "Turkce" : "Deutsch"}</a>`;
  const navOther = `<a href="${pairs[1][1]}">${pairs[1][3]}</a> <a href="${pairs[2][1]}">${pairs[2][3]}</a> <a href="/">English</a>`;
  const server = http.createServer((req, res) => {
    const where = req.url.split("?")[0];
    asked.push(where);
    const send = (type, body) => res.writeHead(200, { "Content-Type": type }).end(body);
    for (const [en, other, enTitle, otherTitle] of pairs) {
      if (where === en) return send("text/html; charset=utf-8", html({ lang: "en", title: enTitle, nav: navEn, en, other }));
      if (where === other) return send("text/html; charset=utf-8", html({ lang: template ? "en" : second, title: otherTitle, nav: navOther, en, other }));
    }
    if (where === "/robots.txt") return send("text/plain", `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
    if (where === "/sitemap.xml") return send("application/xml", `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pairs.flatMap(([en, other]) => (both ? [en, other] : [en])).map((loc) => `<url><loc>${origin}${loc}</loc></url>`).join("")}</urlset>`);
    res.writeHead(404).end("not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  named = { own: origin, elsewhere: "https://acme.example", localhost: `http://localhost:${server.address().port}`, none: "" }[at];
  return { server, origin, asked };
}

// A site with a host for each language (W45-1, W46-3): English at
// acme.example, given on the port of a server of this process, and Turkish
// at tr.acme.example on port 80, the pages of each naming both versions by
// hreflang. The English home page sends a browser that asks for Turkish on
// to the Turkish one, as a site that picks its host by the language asked
// for does. The Turkish home page links its pricing and features pages and
// /blog, a section with no Turkish version, which sends the browser on to
// the English /blog; the English sitemap lists the English pricing and
// features pages. names: the public address each name resolves to for the
// run's rule (see withNames() in the tests); reach: where the proxy's
// connections to those addresses go (see reachAt()), and the kit's own
// reads of the site (see readsAt()). asked: the paths each server was asked
// for, by "en" and "tr". Resolves to { en, tr, names, reach, asked, close }.
async function hostsSite() {
  const asked = { en: [], tr: [] };
  const tr = "http://tr.acme.example";
  let en = "";
  const alternates = (english, turkish) => `<link rel="alternate" hreflang="en" href="${en}${english}"><link rel="alternate" hreflang="tr" href="${tr}${turkish}">`;
  const html = (lang, title, head, body) =>
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>${head}<style>body{margin:0;font-family:sans-serif}header{padding:20px;background:#123}header a{color:#fff}</style></head><body><header><nav>${body}</nav></header><main><h1>${title}</h1>${"<p>Acme helps teams ship faster with fewer meetings and clearer plans for every week.</p>".repeat(6)}</main></body></html>`;
  const send = (res, body) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
  const english = await serve((req, res) => {
    const where = req.url.split("?")[0];
    asked.en.push(where);
    if (where === "/" && /^tr\b/i.test(String(req.headers["accept-language"] || ""))) return res.writeHead(302, { Location: `${tr}/` }).end();
    if (where === "/") return send(res, html("en", "Acme", alternates("/", "/"), '<a href="/pricing">Pricing</a> <a href="/features">Features</a>'));
    if (where === "/blog") return send(res, html("en", "Acme Blog", alternates("/blog", "/blog"), '<a href="/">Home</a>'));
    if (where === "/pricing") return send(res, html("en", "Pricing", alternates("/pricing", "/fiyatlar"), '<a href="/">Home</a>'));
    if (where === "/features") return send(res, html("en", "Features", alternates("/features", "/ozellikler"), '<a href="/">Home</a>'));
    if (where === "/robots.txt") return res.writeHead(200, { "Content-Type": "text/plain" }).end(`User-agent: *\nAllow: /\nSitemap: ${en}/sitemap.xml\n`);
    if (where === "/sitemap.xml") return res.writeHead(200, { "Content-Type": "application/xml" }).end(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${en}/pricing</loc></url><url><loc>${en}/features</loc></url></urlset>`);
    res.writeHead(404).end("not found");
  });
  const turkish = await serve((req, res) => {
    const where = req.url.split("?")[0];
    asked.tr.push(where);
    if (where === "/") return send(res, html("tr", "Acme TR", alternates("/", "/"), '<a href="/fiyatlar">Fiyatlar</a> <a href="/ozellikler">Ozellikler</a> <a href="/blog">Blog</a>'));
    if (where === "/fiyatlar") return send(res, html("tr", "Fiyatlar", alternates("/pricing", "/fiyatlar"), '<a href="/">Ana sayfa</a>'));
    if (where === "/ozellikler") return send(res, html("tr", "Ozellikler", alternates("/features", "/ozellikler"), '<a href="/">Ana sayfa</a>'));
    if (where === "/blog") return res.writeHead(302, { Location: `${en}/blog` }).end();
    res.writeHead(404).end("bulunamadi");
  });
  const port = new URL(english.origin).port;
  en = `http://acme.example:${port}`;
  return {
    en,
    tr,
    names: { "acme.example": "93.184.215.14", "tr.acme.example": "93.184.215.15" },
    reach: { "93.184.215.14": "127.0.0.1", "93.184.215.15:80": `127.0.0.1:${new URL(turkish.origin).port}` },
    asked,
    close: () => {
      english.server.close();
      turkish.server.close();
    },
  };
}

// The kit's own reads of a site, as its robots.txt and sitemap (see
// address.js getChecked()), for a name of names, which resolve to public
// addresses for the run's rule (see withNames() in the tests): each goes to
// a server of this process as reach says, by "address" or "address:port",
// as the proxy's connections do (see reachAt()), with the Host it was sent
// with. A read of any other host on the public internet fails, as no
// request leaves this machine in a test; one of this machine goes as it
// would. Returns { read, restore }: read() the addresses read, restore()
// putting the reads of node's own back.
function readsAt(names, reach) {
  const https = require("node:https");
  const net = require("node:net");
  const { notPublicIp } = require("../skills/easyscreenshotkit/scripts/lib/address");
  const saved = [http.get, https.get];
  const read = [];
  const bare = (host) => String(host).replace(/\.+$/, "").toLowerCase();
  [http, https].forEach((client, i) => {
    client.get = (url, options, ...rest) => {
      const at = url instanceof URL ? url : new URL(String(url));
      const host = bare(at.hostname).replace(/^\[|\]$/g, "");
      const address = names[host];
      if (address === undefined) {
        if (host === "localhost" || (net.isIP(host) && notPublicIp(host))) return saved[i].call(client, url, options, ...rest);
        throw new Error(`no request leaves this machine in a test: ${at.href}`);
      }
      const port = at.port || (at.protocol === "https:" ? "443" : "80");
      const to = reach[`${address}:${port}`] ?? reach[address];
      if (to === undefined || at.protocol !== "http:") throw new Error(`no request leaves this machine in a test: ${at.href}`);
      read.push(at.href);
      const [local, localPort] = String(to).split(":");
      const there = new URL(at.href);
      there.hostname = local;
      there.port = localPort || port;
      // The address is this machine's: the lookup of the run's rule, which
      // gave the name's public one, is not asked again.
      const { lookup, ...kept } = options && typeof options === "object" ? options : {};
      return saved[0].call(http, there, { ...kept, headers: { ...(kept.headers || {}), host: at.host } }, ...(typeof options === "function" ? [options, ...rest] : rest));
    };
  });
  return { read: () => [...read], restore: () => ([http.get, https.get] = saved) };
}

module.exports = { readPng, pngOf, serve, near, descendants, relayBrowser, crashingBrowser, runUntilOver, tempProblem, missingOnCi, sh, reachAt, withRebinding, mostParsed, urlsRead, turnsByUnits, onTestClock, langSite, hostsSite, readsAt, reloadingBrowser };
