"use strict";

// The demo command: its options and folder without a browser, its GIF and
// video and what ffmpeg says of them, then whole recordings in a real
// headless browser with ffmpeg (skipped when either is missing) against a
// small site served from this process: a scripted demo, checked frame by
// frame by its colours (what was scrolled to, clicked, typed and hidden, and
// that a click zooms in), a tour through the site's menu on the host it was
// given, #route views, and the notes a tour writes.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const test = require("node:test");
const { parseDemo, prepareDemoDir, openDemo, makeDemo, routesNote, tourNotes, what, frameAt, stepEntries, pageEntries } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { pickPages } = require("../skills/easyscreenshotkit/scripts/lib/tour");
const { routeLinks, indexNotes, LONG_LINK, ROUTE_LINK, ROUTE_ELSEWHERE } = require("../skills/easyscreenshotkit/scripts/lib/pick");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { readSteps } = require("../skills/easyscreenshotkit/scripts/lib/steps");
const { findChrome, launch, openTab, closeTab, navigate } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { makeGif, startVideo, gifIsWhole, mp4Frames } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { kindOf } = require("../skills/easyscreenshotkit/scripts/lib/programs");
const { checkBackdrop, framesOf, samePicture } = require("../skills/easyscreenshotkit/scripts/lib/compose");
const { forgetGiven } = require("../skills/easyscreenshotkit/scripts/lib/given");
const { readPng, pngOf, serve, near, runUntilOver, tempProblem, missingOnCi, sh, reachAt, mostParsed } = require("./helpers");
const { CLI, ffmpeg, GREEN, PURPLE, RED, ORANGE, BLUE, TEAL, page, fixture, frameOf, tempDir, unzoomed, snapshot, withNames } = require("./demo-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

// A temp folder the kit starts no browser from skips every test that
// starts one, with the kit's own reason (see helpers.js tempProblem).
const noTemp = tempProblem();
const missing = !findChrome() ? "no Chrome, Chromium, Edge or Brave installed" : !ffmpeg ? "no ffmpeg installed" : noTemp;

const YELLOW = [250, 220, 0];
const MAGENTA = [255, 0, 255];

// A demo from a steps file whose first page cannot be reached says that the
// kit does not use the proxy a setting names, as a tour's does, whether the
// kit opens the address given first or the file's own first step visits
// it, with the step's own words before it; a later visit to another site
// that fails says nothing of it, as the first page was reached. Here the
// address is on the public internet, and no connection to it leaves this
// machine (see helpers.js reachAt()).
test("a demo whose first page cannot be reached with a proxy setting set says the kit does not use it, after the step's words", { skip: missing, timeout: 240_000 }, async () => {
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-proxied-demo-"));
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end('<!doctype html><title>Site</title><body style="margin:0;background:rgb(0,160,0)"><h1>Site</h1><div style="height:1400px"></div></body>'));
  const stand = reachAt({});
  const saved = process.env.HTTPS_PROXY;
  process.env.HTTPS_PROXY = "http://user:secret@proxy.example:3128";
  const word = " easyscreenshotkit does not use the proxy HTTPS_PROXY names: its browser and its own requests connect to each site themselves, so on a network that reaches the web only through that proxy, it reaches no site.";
  const steps = (name, text) => {
    const file = path.join(root, name);
    fs.writeFileSync(file, text);
    return file;
  };
  try {
    const failed = (url) => `Could not open ${url}: net::ERR_CONNECTION_REFUSED.`;
    await assert.rejects(makeDemo("http://93.184.215.14/", { dir: path.join(root, "added"), steps: steps("wait.yaml", "steps:\n  - wait: 1\n"), gif: false, timeLimit: 120_000 }), { message: `opening http://93.184.215.14/: ${failed("http://93.184.215.14/")}${word}` });
    await assert.rejects(makeDemo("http://93.184.215.14/", { dir: path.join(root, "first"), steps: steps("visit.yaml", "steps:\n  - visit: /\n"), gif: false, timeLimit: 120_000 }), { message: `step 1 (visit): ${failed("http://93.184.215.14/")}${word}` });
    await assert.rejects(makeDemo(`${origin}/`, { dir: path.join(root, "later"), steps: steps("later.yaml", "steps:\n  - visit: /\n  - visit: http://93.184.215.15/\n"), gif: false, timeLimit: 120_000 }), { message: `step 2 (visit): ${failed("http://93.184.215.15/")}` });
  } finally {
    if (saved === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = saved;
    stand.restore();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The first page of a demo from a steps file is judged by the address its
// first step visited, not by the address given: words name an address by
// its first 200 characters (see shownAddress() in address.js), and a first
// visit on a public name whose first 193 characters are those of the name
// under localhost given, of labels of 60, 60, 60 and 50 characters, which
// DNS allows, has the same first 200 characters as the address given.
// Judged by the address given, the demo that could not reach the public
// name said nothing of the proxy a setting names (Chrome 155). No
// connection to the public address leaves this machine (see helpers.js
// reachAt()).
test("a demo whose first visit on a public name that starts as the long local name given cannot be reached says the kit does not use the proxy", { skip: missing, timeout: 240_000 }, async () => {
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-proxied-visit-"));
  const labels = `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(50)}`;
  const given = `http://${labels}.localhost:3000/`;
  const visited = `http://${labels}.example/`;
  assert.equal(visited.slice(0, 200), given.slice(0, 200));
  const names = ["https_proxy", "HTTPS_PROXY", "http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const stand = reachAt({});
  const word = " easyscreenshotkit does not use the proxy HTTPS_PROXY names: its browser and its own requests connect to each site themselves, so on a network that reaches the web only through that proxy, it reaches no site.";
  const file = path.join(root, "visit.yaml");
  fs.writeFileSync(file, `steps:\n  - visit: ${visited}\n`);
  try {
    for (const name of names) delete process.env[name];
    process.env.HTTPS_PROXY = "http://user:secret@proxy.example:3128";
    await withNames({ [`${labels}.example`]: "93.184.215.14" }, () =>
      assert.rejects(makeDemo(given, { dir: path.join(root, "out"), steps: file, gif: false, timeLimit: 120_000 }), {
        message: `step 1 (visit): Could not open ${visited.slice(0, 200)}: net::ERR_CONNECTION_REFUSED.${word}`,
      }),
    );
    assert.ok(stand.made().includes("93.184.215.14:80"), stand.made().join(" "));
  } finally {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    stand.restore();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A steps file whose first visit names a host that fits in no name DNS can
// resolve, with a label past ASCII longer than 1,000 characters or held by
// a [, stops the demo as the file is read (see normalizeStep() in
// steps.js), and the URL parser never reads that address, which takes it
// seconds: read as it came, a host of one label of 100,000 Chinese
// characters was read four times on its way to the words that its name
// could not be looked up, and six with a proxy setting set, as the step's
// words were judged against it as the address the first step visited. So
// is a host the parser reads on past a / that a [ holds (see writtenHost()
// in address.js): https://a[/ then those characters then ]/ took it 3.2 s a
// read before it refused it, and so is one with 4,000 letters between the [
// and those characters, whose host is found in ASCII before the [ is
// followed to its end (see plainHost() in address.js). Counted by a URL of
// the test's own in the place of the global one, with and without a proxy
// setting; no browser and no ffmpeg is started.
test("a demo whose steps file visits a host longer than any name DNS can resolve, with a label past ASCII longer than 1,000 characters or held by a [, stops as the file is read, and the URL parser never reads that address", { timeout: 120_000 }, async () => {
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-long-visit-"));
  let label = "";
  for (let i = 0; i < 100_000; i++) label += String.fromCodePoint(0x4e00 + (i % 20_000));
  const files = { "visit.yaml": `http://${label}.example/`, "held.yaml": `https://a[/${label}]/`, "held-late.yaml": `https://a[/${"b".repeat(4_000)}${label}]/` };
  for (const [name, visit] of Object.entries(files)) fs.writeFileSync(path.join(root, name), `steps:\n  - visit: ${visit}\n`);
  const names = ["https_proxy", "HTTPS_PROXY", "http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const Parser = globalThis.URL;
  const long = [];
  globalThis.URL = class extends Parser {
    constructor(input, base) {
      if (String(input).length > 10_000 || String(base || "").length > 10_000) long.push(String(input).length);
      super(input, base);
    }
  };
  try {
    // The stand-in counts what is parsed in its place.
    new URL(`http://${"a".repeat(10_001)}.localhost/`);
    assert.deepEqual(long, [10_019]);
    long.length = 0;
    for (const file of Object.keys(files)) {
      for (const proxy of ["", "http://user:secret@proxy.example:3128"]) {
        for (const name of names) delete process.env[name];
        if (proxy) process.env.HTTPS_PROXY = proxy;
        const dir = path.join(root, `${file}-${proxy ? "proxied" : "plain"}`);
        await assert.rejects(makeDemo("http://127.0.0.1:9/", { dir, steps: path.join(root, file), gif: false, timeLimit: 120_000 }), {
          message: `${file}: step 1 (visit): its host is longer than any name DNS can resolve, 253 characters or a label of 63`,
        });
        assert.deepEqual(long, [], `${file} ${proxy ? "with" : "without"} a proxy setting: the URL parser read the visit's address ${long.length} times`);
        assert.equal(fs.existsSync(dir), false);
      }
    }
    const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
    assert.ok(readme.includes("A demo's steps file that visits such a host, or gives one as its `url:`, is refused as it is read, before any work, where the host holds a [, a label past ASCII longer than 1,000 characters, a label written xn-- that is the ASCII form of more than 1,000, or that is no such form and is longer than 1,000, such labels of more than 2,000 characters together, a label past ASCII in a host of more than 3,048 characters as written, or a label written xn-- in a host of more than 33,240; any other visit to such a host is kept, as the kit opens a name under localhost with a label longer than 63. The demo.yaml a tour of such a name writes gives a label past ASCII in its xn-- form, and is kept wherever the name as written would be, but for a name whose labels the URL parser makes longer than those bounds as it reads them, one alone or together, as it reads U+3316 (㌖) as six characters."));
  } finally {
    globalThis.URL = Parser;
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("demo options: defaults, flags, and what is refused", () => {
  const plain = parseDemo(["acme.com"]);
  assert.equal(plain.url, "acme.com");
  assert.equal(plain.pages, 4);
  assert.equal(plain.zoom, 1.5);
  assert.equal(plain.fps, 30);
  assert.equal(plain.frame, true);
  assert.equal(plain.gif, true);
  const set = parseDemo(["acme.com", "--pages=6", "--page", "/pricing", "--zoom", "2", "--no-frame", "--no-gif", "--background", "#111,#333", "--fps", "60", "--hide", ".promo", "--theme", "Dark", "--json", "--out", "x"]);
  assert.deepEqual([set.pages, set.extra, set.zoom, set.frame, set.gif, set.background, set.fps, set.hide, set.theme, set.json, set.out], [6, ["/pricing"], 2, false, false, "#111,#333", 60, [".promo"], "dark", true, "x"]);
  assert.equal(parseDemo(["acme.com", "--no-zoom"]).zoom, 1);
  // A steps file may carry the address itself.
  assert.equal(parseDemo(["--steps", "demo.yaml"]).url, "");
  assert.throws(() => parseDemo([]), /Give one website address/);
  assert.throws(() => parseDemo(["acme.com", "--pages", "12"]), /--pages takes 1 to 8/);
  assert.throws(() => parseDemo(["acme.com", "--zoom", "4"]), /--zoom takes 1 to 2.5/);
  assert.throws(() => parseDemo(["acme.com", "--fps", "29.97"]), /--fps takes 24 to 60/);
  assert.throws(() => parseDemo(["acme.com", "--steps", "a.yaml", "--page", "/x"]), /a steps file says which pages/);
  assert.throws(() => parseDemo(["acme.com", "--theme", "both"]), /light or dark/);
  assert.throws(() => parseDemo(["acme.com", "--wat"]), /Unknown option/);
});

test("a visit's label reads its address as a person does, the visit a steps file starts with too", () => {
  // The address given, which a steps file that starts with another step
  // opens first, comes escaped from the URL parser.
  assert.equal(
    what({ action: "visit", url: "http://127.0.0.1:19281/uygulama%20%C3%A7al%C4%B1%C5%9Fma/#/%C5%9Fehir/%C4%B0zmir" }),
    "Open http://127.0.0.1:19281/uygulama çalışma/#/şehir/İzmir",
  );
  assert.equal(what({ action: "visit", url: "/uygulama çalışma/#/ayarlar" }), "Open /uygulama çalışma/#/ayarlar");
  assert.equal(what({ action: "visit", url: "/100%-cotton" }), "Open /100%-cotton");
  assert.equal(what({ action: "visit", url: "/pricing", label: "Prices" }), "Prices");
});

test("a video has the frame its last step ends on, also where its length is half a frame from the next", () => {
  // 9.5497 s is frame 286.491 at 30 frames a second, written as 9.55 s,
  // which is frame 286.5: the video had 286 frames, and its last step ended
  // on frame 287.
  assert.equal(framesOf(9.5497, 30), 287);
  assert.equal(framesOf(0, 30), 1);
  for (const fps of [24, 25, 30, 60]) {
    for (let t = 0.0204; t < 60; t += 0.0137) assert.equal(framesOf(t, fps), Math.max(1, frameAt(t, fps)), `${t} s at ${fps} frames a second`);
  }
});

test("a step's frame is the one its seconds in steps.json say, also half a frame from the next", () => {
  // 5.6166 s is frame 168.498 at 30 frames a second, written as 5.617 s,
  // which is frame 168.51.
  assert.equal(frameAt(5.6166, 30), 169);
  assert.equal(frameAt(5.6166, 30), Math.round(5.617 * 30));
  assert.equal(frameAt(2, 30), 60);
  assert.equal(frameAt(0, 24), 0);
  for (let t = 0; t < 30; t += 0.0137) assert.equal(frameAt(t, 30), Math.round((Math.round(t * 1000) / 1000) * 30), String(t));
  // steps.json as the demo writes it: every frame of a step and of a page
  // is the one the seconds next to it say.
  const records = [
    { n: 1, step: { action: "visit", url: "https://acme.com/" }, url: "https://acme.com/", start: 0, end: 1.2 },
    { n: 2, step: { action: "click", target: { text: "Pricing" } }, url: "https://acme.com/", start: 5.6166, end: 7.0166, at: { x: 10, y: 20 }, pressed: 5.6166, opened: "https://acme.com/pricing" },
  ];
  const steps = stepEntries(records, { fps: 30, toVideo: () => [100, 200] });
  assert.deepEqual(
    steps.map((s) => [s.start, s.startFrame, s.end, s.endFrame, s.pressedAt, s.pressedFrame]),
    [
      [0, 0, 1.2, 36, undefined, undefined],
      [5.617, 169, 7.017, 211, 5.617, 169],
    ],
  );
  const take = { urls: [{ t: 0, url: "https://acme.com/" }, { t: 5.6166, url: "https://acme.com/pricing" }], pages: [], duration: 9.98335 };
  const pages = pageEntries(take, { fps: 30 });
  assert.deepEqual(
    pages.map((p) => [p.start, p.startFrame, p.end, p.endFrame]),
    [
      [0, 0, 5.617, 169],
      [5.617, 169, 9.983, 299],
    ],
  );
  for (const entry of [...steps, ...pages]) {
    assert.equal(entry.startFrame, Math.round(entry.start * 30));
    assert.equal(entry.endFrame, Math.round(entry.end * 30));
  }
  // A page no frame shows is no page of the video: one that came as the
  // video ended, and one that another took the place of before the next
  // frame. They were listed, with a start on the video's last frame or
  // past it, and a caption timed from them landed on another page.
  const late = { urls: [{ t: 0, url: "https://acme.com/app/#/today" }, { t: 1.004, url: "https://acme.com/app/#/light" }], pages: [], duration: 1.004 };
  assert.deepEqual(pageEntries(late, { fps: 30, frames: 30 }).map((p) => [p.url, p.start, p.end, p.startFrame, p.endFrame]), [["https://acme.com/app/#/today", 0, 1.004, 0, 30]]);
  const passing = { urls: [{ t: 0, url: "https://acme.com/a" }, { t: 1.002, url: "https://acme.com/b" }, { t: 1.01, url: "https://acme.com/c" }], pages: [], duration: 3 };
  assert.deepEqual(pageEntries(passing, { fps: 30, frames: 90 }).map((p) => [p.url, p.start, p.end]), [["https://acme.com/a", 0, 1.01], ["https://acme.com/c", 1.01, 3]]);
  // A page that comes back after one no frame showed is still one page.
  const back = { urls: [{ t: 0, url: "https://acme.com/a" }, { t: 1.002, url: "https://acme.com/b" }, { t: 1.01, url: "https://acme.com/a" }], pages: [], duration: 3 };
  assert.deepEqual(pageEntries(back, { fps: 30, frames: 90 }).map((p) => [p.url, p.start, p.end]), [["https://acme.com/a", 0, 3]]);
});

// steps.json gives each page the title read last at its address by that
// page's end (see pageEntries() in demo.js), as a page that comes again can
// have another: here a shop's page counts what is in the cart once the cart
// set its cookie, and a title read after a page's end is not its own. A
// page with no title read by its end, as a view a scroll showed and a click
// opened later, has the first read at its address.
test("steps.json gives a page that comes again the title read when it came, not the one it had the first time", () => {
  const shop = "https://acme.com/shop";
  const cart = "https://acme.com/cart";
  const take = {
    urls: [{ t: 0, url: shop }, { t: 1.1, url: cart }, { t: 2.4, url: shop }],
    pages: [{ url: shop, title: "Shop", t: 0 }, { url: cart, title: "Cart", t: 1.1 }, { url: shop, title: "Shop (1 in the cart)", t: 2.4 }],
    duration: 5,
  };
  assert.deepEqual(pageEntries(take, { fps: 30 }).map((p) => [p.url, p.title]), [[shop, "Shop"], [cart, "Cart"], [shop, "Shop (1 in the cart)"]]);
  const app = "https://acme.com/app/#/plants";
  const later = { urls: [{ t: 0, url: app }, { t: 1, url: cart }, { t: 2, url: app }], pages: [{ url: cart, title: "Cart", t: 1 }, { url: app, title: "Plants", t: 2 }], duration: 3 };
  assert.deepEqual(pageEntries(later, { fps: 30 }).map((p) => [p.url, p.title]), [[app, "Plants"], [cart, "Cart"], [app, "Plants"]]);
});

test("frames that cannot be saved are told by the folder the demo saves in, not the part of it that is gone by then", async () => {
  const { Recorder } = require("../skills/easyscreenshotkit/scripts/lib/record");
  const root = tempDir();
  try {
    const run = openDemo(path.join(root, "demo"));
    const recorder = new Recorder(null, { dir: path.join(run.file("frames"), "missing"), out: path.join(root, "demo"), base: "https://acme.com/" });
    // Kept and written now, as finish() keeps the frames still held back.
    recorder.keep({ data: "" }, 0);
    recorder.release(true);
    await Promise.all(recorder.writes);
    assert.match(recorder.writeError, /^Could not save the video's frames in .*demo: ENOENT/);
    assert.ok(!recorder.writeError.startsWith(`Could not save the video's frames in ${run.part}`));
    // Any other path in the part folder, in what went wrong, is told by the
    // folder itself once the part folder is gone.
    const err = new Error(`ffmpeg could not write demo.mp4: ${run.file("demo.mp4")}: No space left on device`);
    run.abort();
    assert.equal(run.told(err).message, `ffmpeg could not write demo.mp4: ${path.join(root, "demo", "demo.mp4")}: No space left on device`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ffmpeg reads a % in the path of a picture as a frame number: the GIF's
// palette, made in the run's folder, failed under a folder named like
// these, "Q3 100%" with ffmpeg 4 only, and ffmpeg 4 wrote it outside, at
// the path cut short at its %.
test("demo.gif is made in a folder whose path holds a %, and nothing is written outside it", { skip: !ffmpeg && "no ffmpeg installed", timeout: 120_000 }, async () => {
  const root = tempDir();
  try {
    for (const name of ["Q3 100%", "run%dx", "a%20b%dx"]) {
      const frames = path.join(root, name, "frames");
      fs.mkdirSync(frames, { recursive: true });
      const video = path.join(root, name, "demo.mp4");
      const made = spawnSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=10:duration=1", "-pix_fmt", "yuv420p", video], { encoding: "utf8" });
      assert.equal(made.status, 0, made.stderr);
      const before = fs.readdirSync(root).sort();
      const gif = await makeGif(ffmpeg, video, path.join(root, name, "demo.gif"), { dir: frames });
      assert.equal(fs.readFileSync(path.join(root, name, "demo.gif")).subarray(0, 6).toString(), "GIF89a", name);
      assert.deepEqual([gif.width, gif.height], [960, 540], name);
      assert.deepEqual(fs.readdirSync(frames), [], `${name}: the palette is gone`);
      assert.deepEqual(fs.readdirSync(root).sort(), before, `${name}: nothing was written next to the folder`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ffmpeg 4.4 to 7 cut the path of a picture their image2 muxer writes past
// 1023 bytes (lib/ffmpeg.js makeGif): 4.4.2 wrote a palette meant for a
// path of 1033 bytes to another name in its folder, and one meant for a
// path of 1100 bytes into the folder above, each with exit 0, and the GIF
// then failed, so a demo into an out folder of 1000 or 1100 bytes failed at
// its end and left that file behind. The palette goes to ffmpeg as
// ./palette.png, both passes started in its folder. The recorder stands in for
// ffmpeg and notes, for each run, the longest word it was given that names
// a picture, and the folder it was started in.

// A folder under `from` whose whole path is `bytes` long, made.
function deepFolder(from, bytes) {
  let at = from;
  let need = bytes - Buffer.byteLength(at);
  while (need > 0) {
    let take = need > 202 ? 201 : need;
    if (need - take === 1) take -= 1;
    at = path.join(at, "d".repeat(take - 1));
    need -= take;
  }
  fs.mkdirSync(at, { recursive: true });
  return at;
}

// Every file under `base`, by its whole path, sorted.
const filesUnder = (base) =>
  fs
    .readdirSync(base, { recursive: true })
    .map((name) => path.join(base, name))
    .filter((file) => fs.statSync(file).isFile())
    .sort();

function pictureRecorder(root) {
  const log = path.join(root, "runs.log");
  const file = path.join(root, "ffmpeg-recorder");
  fs.writeFileSync(file, `#!/bin/sh\nn=0\nfor w; do case "$w" in *.png) [ \${#w} -gt $n ] && n=\${#w} ;; esac; done\necho "$n $(pwd -P)" >> ${sh(log)}\nexec ${sh(ffmpeg)} "$@"\n`, { mode: 0o755 });
  const runs = () => fs.readFileSync(log, "utf8").trim().split("\n").map((line) => [Number(line.slice(0, line.indexOf(" "))), line.slice(line.indexOf(" ") + 1)]);
  return { file, runs };
}

test("demo.gif is made in a folder whose palette's path passes 1023 bytes, which ffmpeg 4.4 to 7 cut, the palette given as ./palette.png from its folder, and nothing is written outside it", { skip: (!ffmpeg && "no ffmpeg installed") || (process.platform === "win32" && "the recorder is a shell script"), timeout: 120_000 }, async () => {
  const root = tempDir();
  try {
    const video = path.join(root, "demo.mp4");
    const made = spawnSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=10:duration=1", "-pix_fmt", "yuv420p", video], { encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    const tools = pictureRecorder(root);
    const started = [];
    // Past the bound inside the palette's name, and inside a folder's name.
    for (const bytes of [1033, 1100]) {
      const base = path.join(root, String(bytes));
      const frames = deepFolder(base, bytes - Buffer.byteLength("/palette.png"));
      assert.equal(Buffer.byteLength(path.join(frames, "palette.png")), bytes);
      started.push(fs.realpathSync(frames), fs.realpathSync(frames));
      const gif = path.join(root, `demo-${bytes}.gif`);
      const told = await makeGif(tools.file, video, gif, { dir: frames });
      assert.deepEqual([told.width, told.height], [960, 540], String(bytes));
      assert.ok(gifIsWhole(fs.readFileSync(gif)), `${bytes}: the GIF is whole`);
      // The palette is gone, and no file of a cut name is anywhere.
      assert.deepEqual(filesUnder(base), [], `${bytes}: nothing is left under the folder`);
    }
    // Each pass of each GIF named the palette ./palette.png, 13 bytes,
    // started in its folder.
    assert.deepEqual(tools.runs(), started.map((at) => [13, at]));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a demo into an out folder of 1000 or 1100 bytes saves its files there, its GIF's palette given to ffmpeg as ./palette.png from its folder, and writes nothing outside it", { skip: missing || (process.platform === "win32" && "the recorder is a shell script"), timeout: 300_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 0.5\n");
  const tools = pictureRecorder(root);
  const outs = [];
  try {
    for (const bytes of [1000, 1100]) {
      const base = path.join(root, String(bytes));
      const out = deepFolder(base, bytes);
      assert.equal(Buffer.byteLength(out), bytes);
      outs.push(fs.realpathSync(out));
      const run = await runUntilOver(CLI, ["demo", origin, "--steps", steps, "--json", "--out", out], { env: { ...process.env, FFMPEG_PATH: tools.file } });
      assert.equal(run.held, undefined, `${bytes}: the demo printed steps.json and had not exited 20 s later\n${run.stderr}`);
      assert.equal(run.status, 0, `${bytes}: ${run.stderr}\nleft: ${filesUnder(base).map((file) => path.relative(base, file).replace(/d{2,}/g, (m) => `d{${m.length}}`)).join(", ")}`);
      assert.deepEqual(filesUnder(base), ["demo.gif", "demo.mp4", "poster.png", "steps.json"].map((name) => path.join(out, name)), `${bytes}: the demo's files, and nothing else`);
      assert.ok(gifIsWhole(fs.readFileSync(path.join(out, "demo.gif"))), `${bytes}: the GIF is whole`);
      assert.ok(mp4Frames(path.join(out, "demo.mp4")) > 0, `${bytes}: the video is whole`);
    }
    // Every run of ffmpeg that named a picture named the palette
    // ./palette.png, started in the frames folder of the folder the demo
    // builds its files in, in its part folder in the out folder; the others
    // named none.
    const named = tools.runs().filter(([n]) => n > 0);
    assert.ok(named.length >= 4, `${named.length} runs named a picture`);
    for (const [n, at] of named) {
      assert.equal(n, 13, `ffmpeg was given a picture's path of ${n} bytes`);
      assert.equal(path.basename(at), "frames");
      // On macOS a path this long leaves no room for that folder, and the
      // files are in the part folder itself (see WORK in outdir.js).
      const work = path.dirname(at);
      const part = process.platform === "linux" ? path.dirname(work) : work;
      if (part !== work) assert.match(path.basename(work), /^work-[0-9a-f]{16}$/);
      assert.match(path.basename(part), /^\.easyscreenshotkit-part-/);
      assert.ok(outs.includes(path.dirname(part)), "in an out folder");
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Every user of the machine can read a command line, and in 0.2.0 ffmpeg's
// held the whole path of the folder a demo builds its files in. Here the
// video goes to ffmpeg through a named pipe, so each pass of the GIF waits
// until its command line has been read.
test("ffmpeg's command line, which every user of the machine can read, names a demo's files without the folder they are built in, and ffmpeg writes no video over a file that is there", { skip: (!ffmpeg && "no ffmpeg installed") || (process.platform !== "linux" && "a command line is read from /proc") || (kindOf(ffmpeg).script && "a script is given whole paths"), timeout: 120_000 }, async () => {
  const root = tempDir();
  // The command lines of the ffmpegs this process has going.
  const lines = () =>
    fs.readdirSync("/proc").flatMap((pid) => {
      try {
        const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
        if (Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) !== process.pid) return [];
        const words = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").slice(0, -1);
        return words[0] === ffmpeg ? [words] : [];
      } catch {
        return [];
      }
    });
  const seen = async (which) => {
    for (;;) {
      const line = lines().find(which);
      if (line) return line;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  try {
    const dir = path.join(root, "hidden-0123456789abcdef");
    const frames = path.join(dir, "frames");
    fs.mkdirSync(frames, { recursive: true });
    const whole = path.join(root, "whole.mp4");
    const made = spawnSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=10:duration=1", "-pix_fmt", "yuv420p", "-movflags", "+faststart", whole], { encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);

    const sink = startVideo(ffmpeg, path.join(dir, "demo.mp4"), { fps: 10, encoder: { args: ["-c:v", "mpeg4"] } });
    const encode = await seen(() => true);
    sink.kill();
    await assert.rejects(sink.end());
    assert.equal(encode[encode.length - 1], "demo.mp4");

    const pipe = path.join(dir, "piped.mp4");
    assert.equal(spawnSync("mkfifo", [pipe]).status, 0);
    const gif = makeGif(ffmpeg, pipe, path.join(dir, "demo.gif"), { dir: frames });
    const passes = [];
    for (const last of ["./palette.png", "../demo.gif"]) {
      passes.push(await seen((words) => words[words.length - 1] === last));
      await fs.promises.writeFile(pipe, fs.readFileSync(whole));
    }
    assert.equal((await gif).width, 960);
    for (const line of [encode, ...passes]) assert.deepEqual(line.filter((word) => word.includes(root) || word.includes("hidden-")), [], line.join(" "));
    assert.ok(passes.every((line) => line.includes("../piped.mp4")));

    fs.writeFileSync(path.join(dir, "demo.mp4"), "something of the user's");
    const over = startVideo(ffmpeg, path.join(dir, "demo.mp4"), { fps: 10, encoder: { args: ["-c:v", "mpeg4"] } });
    await assert.rejects(over.end(), /^Error: ffmpeg could not write demo\.mp4: /);
    assert.equal(fs.readFileSync(path.join(dir, "demo.mp4"), "utf8"), "something of the user's");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A whole GIF and MP4 as ffmpeg writes them, and the same files cut short at
// any point: what the run reads before it counts a file as made.
test("a GIF or a video cut short is told from a whole one, by its blocks and by its index", { skip: !ffmpeg && "no ffmpeg installed", timeout: 60_000 }, () => {
  const root = tempDir();
  try {
    const video = path.join(root, "whole.mp4");
    const gif = path.join(root, "whole.gif");
    const lavfi = ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=1"];
    for (const args of [[...lavfi, "-pix_fmt", "yuv420p", "-movflags", "+faststart", video], [...lavfi, gif]]) {
      const made = spawnSync(ffmpeg, args, { encoding: "utf8" });
      assert.equal(made.status, 0, made.stderr);
    }
    assert.equal(mp4Frames(video), 10);
    const bytes = fs.readFileSync(video);
    for (const at of [0, 4, 7, 200, bytes.length >> 1, bytes.length - 1]) {
      const cut = path.join(root, "cut.mp4");
      fs.writeFileSync(cut, bytes.subarray(0, at));
      assert.equal(mp4Frames(cut), 0, `cut at ${at}`);
    }
    assert.equal(mp4Frames(path.join(root, "no-such.mp4")), 0);
    const whole = fs.readFileSync(gif);
    assert.equal(gifIsWhole(whole), true);
    for (const at of [0, 5, 12, 13, 400, whole.length >> 1, whole.length - 1]) assert.equal(gifIsWhole(whole.subarray(0, at)), false, `cut at ${at}`);
    // Cut where the last byte happens to be the trailer's.
    const lookalike = Buffer.from(whole.subarray(0, whole.length - 1));
    lookalike[lookalike.length - 1] = 0x3b;
    assert.equal(gifIsWhole(lookalike), false);
    assert.equal(gifIsWhole(Buffer.concat([whole, Buffer.from([0])])), false, "more after its trailer");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ffmpeg 4, on a full disk, only logs that it could not write the end of the
// file and exits with 0, and a GIF or a video cut short replaced the earlier
// demo. Here a stand-in that does the same: every call asks it to fail, and
// what it leaves is read and refused.
test("a GIF or a video that ffmpeg cut short while exiting with 0 is no output", { skip: process.platform === "win32" && "the stand-in for ffmpeg is a shell script", timeout: 30_000 }, async () => {
  const root = tempDir();
  const log = path.join(root, "args.txt");
  const fake = path.join(root, "ffmpeg");
  fs.writeFileSync(fake, `#!/bin/sh\necho "$*" >> ${sh(log)}\nfor last; do :; done\nprintf 'GIF89a\\001\\000\\001\\000\\000\\000\\000' > "$last"\ncat > /dev/null\nexit 0\n`, { mode: 0o755 });
  try {
    await assert.rejects(makeGif(fake, path.join(root, "in.mp4"), path.join(root, "out.gif"), { dir: root }), /^Error: ffmpeg could not write out\.gif: the file came out cut short \(the disk, or your disk quota, may be full\)$/);
    const sink = startVideo(fake, path.join(root, "out.mp4"), { fps: 30, encoder: { name: "x", args: [] } });
    await sink.write(Buffer.from("a frame"));
    await assert.rejects(sink.end(), /^Error: ffmpeg could not write out\.mp4: the file came out cut short/);
    const calls = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.equal(calls.length, 3, calls.join("\n"));
    for (const call of calls) assert.match(call, /(^| )-xerror( |$)/, call);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The encoder and the GIF's passes are given their threads, so their memory
// does not grow with the cores ffmpeg sees (ECOST-4, kit-lessons 5.20 and
// 5.21): x264 4, and each pass of the GIF 2 to decode the video. Given none,
// the encode of 10 s of 1920x1080 noise took 1,211 MB on 24 cores, 554 MB
// with 4 threads. A stand-in ffmpeg writes each call's arguments, one a line.
test("the H.264 encoder gets 4 threads and each pass of the GIF 2 to decode the video", { skip: process.platform === "win32" && "the stand-in for ffmpeg is a shell script", timeout: 30_000 }, async () => {
  const { pickEncoder, ENCODE_THREADS, GIF_THREADS } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
  const root = tempDir();
  const log = path.join(root, "args.txt");
  const fake = path.join(root, "ffmpeg");
  const gif = "GIF89a\\001\\000\\001\\000\\200\\000\\000\\000\\000\\000\\377\\377\\377!\\371\\004\\001\\000\\000\\000\\000,\\000\\000\\000\\000\\001\\000\\001\\000\\000\\002\\002D\\001\\000;";
  fs.writeFileSync(fake, `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done >> ${sh(log)}\nprintf -- '--\\n' >> ${sh(log)}\ncase "$*" in *-encoders*) printf ' V....D libx264              libx264 H.264\\n'; exit 0;; esac\nfor last; do :; done\nprintf '${gif}' > "$last"\ncat > /dev/null\nexit 0\n`, { mode: 0o755 });
  const calls = () => fs.readFileSync(log, "utf8").split("--\n").filter(Boolean).map((call) => call.split("\n").slice(0, -1));
  const at = (list, run) => list.findIndex((_, i) => run.every((one, k) => list[i + k] === one));
  try {
    assert.deepEqual([ENCODE_THREADS, GIF_THREADS], [4, 2]);
    const encoder = await pickEncoder(fake);
    assert.deepEqual(encoder, { name: "libx264", args: ["-c:v", "libx264", "-threads", "4", "-preset", "medium", "-crf", "18", "-profile:v", "high", "-bf", "0"] });
    // The encode: x264's threads come after the input, for the output.
    const sink = startVideo(fake, path.join(root, "out.mp4"), { fps: 30, encoder });
    await sink.write(Buffer.from("a frame"));
    await assert.rejects(sink.end(), /cut short/);
    const video = path.join(root, "in.mp4");
    const made = await makeGif(fake, video, path.join(root, "out.gif"), { dir: root });
    assert.equal(made.fps, 12);
    const [list, encode, palette, pass] = calls();
    assert.deepEqual(list, ["-hide_banner", "-encoders"]);
    assert.ok(at(encode, ["-c:v", "libx264", "-threads", "4"]) > encode.indexOf("-i"), encode.join(" "));
    assert.equal(encode.filter((arg) => arg === "-threads").length, 1, encode.join(" "));
    // The GIF's two passes: 2 threads to decode the video, given before it.
    for (const one of [palette, pass]) {
      assert.ok(at(one, ["-threads", "2", "-i", video]) > 0, one.join(" "));
      assert.equal(one.filter((arg) => arg === "-threads").length, 1, one.join(" "));
    }
    assert.ok(palette.some((arg) => arg.includes("palettegen")) && pass.some((arg) => arg.includes("paletteuse")));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ffmpeg 4 on a full disk says why on one line and ends on another with
// nothing after its "--": the kit printed only that one.
test("what ffmpeg said of why it stopped is told, when its last line ends with no reason", { skip: process.platform === "win32" && "the stand-in for ffmpeg is a shell script", timeout: 30_000 }, async () => {
  const root = tempDir();
  const fake = path.join(root, "ffmpeg");
  const WHY = "Could not write header for output file #0 (incorrect codec parameters ?): No space left on device";
  fs.writeFileSync(fake, `#!/bin/sh\necho '${WHY}' >&2\necho 'Error initializing output stream 0:0 -- ' >&2\nexit 1\n`, { mode: 0o755 });
  const told = (text) => new RegExp(`^Error: ${text}${WHY.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&")}$`);
  try {
    await assert.rejects(makeGif(fake, path.join(root, "in.mp4"), path.join(root, "out.gif"), { dir: root }), told("ffmpeg could not make the GIF's palette: "));
    const ended = startVideo(fake, path.join(root, "out.mp4"), { fps: 30, encoder: { name: "x", args: [] } });
    await assert.rejects(ended.end(), told("ffmpeg could not write out\\.mp4: "));
    const stopped = startVideo(fake, path.join(root, "out.mp4"), { fps: 30, encoder: { name: "x", args: [] } });
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await assert.rejects(stopped.write(Buffer.from("a frame")), told("ffmpeg stopped: "));
    await stopped.end().catch(() => {});
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A machine can ask ffmpeg for colours where it writes to no terminal too, and
// 0.2.1 then gave the code that ends the last one in place of its reason.
test("what ffmpeg said of why it stopped is told without its colours, on a machine that asks for them", { skip: !ffmpeg && "no ffmpeg installed", timeout: 30_000 }, async () => {
  const root = tempDir();
  const video = path.join(root, "in.mp4");
  const names = ["AV_LOG_FORCE_COLOR", "AV_LOG_FORCE_256COLOR"];
  const saved = names.map((name) => process.env[name]);
  fs.writeFileSync(video, "no video\n".repeat(40));
  const said = async () => {
    const words = [];
    await makeGif(ffmpeg, video, path.join(root, "out.gif"), { dir: root }).catch((err) => words.push(err.message));
    const sink = startVideo(ffmpeg, path.join(root, "out.mp4"), { fps: 30, encoder: { args: ["-c:v", "no-such-encoder"] } });
    await sink.end().catch((err) => words.push(err.message));
    return words.map((text) => text.replace(/0x[0-9a-f]+/g, "0x"));
  };
  try {
    const plain = await said();
    for (const name of names) process.env[name] = "1";
    assert.deepEqual(await said(), plain);
    assert.match(plain[0], /^ffmpeg could not make the GIF's palette: .*Invalid data found when processing input$/);
    assert.match(plain[1], /^ffmpeg could not write out\.mp4: \w/);
    assert.doesNotMatch(plain.join(""), /\x1b/);
  } finally {
    for (const [i, name] of names.entries()) {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Whether a --background file can be drawn is the browser's to say: it
// draws nothing for one that is no picture, and the backdrop came out plain
// grey with no word of why. A check of its first bytes passed what the
// browser cannot draw and refused the BMP and the ICO it can. A picture cut
// short is one the browser draws a strip of, over grey, and says it loaded:
// it is read to its end. The JPEG, the GIF and the WebP come from ffmpeg,
// when there is one that makes them.
test("a --background file is judged by the browser: what it draws is taken, what it does not is refused, and a picture cut short too", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 120_000 }, async () => {
  const root = tempDir();
  const png = pngOf(32, 32, () => [0, 170, 119]);
  const bmp = Buffer.alloc(70);
  bmp.write("BM", 0, "latin1");
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(2, 18);
  bmp.writeInt32LE(2, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  const ico = Buffer.alloc(22);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(1, 4);
  ico[6] = 32;
  ico[7] = 32;
  ico.writeUInt16LE(1, 10);
  ico.writeUInt16LE(32, 12);
  ico.writeUInt32LE(png.length, 14);
  ico.writeUInt32LE(22, 18);
  const svg = (attributes = 'width="10" height="10"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect width="10" height="10" fill="#00aa77"/></svg>`;
  const pictures = {
    "a.png": png,
    "bmp-named.png": bmp,
    "ico-named.png": Buffer.concat([ico, png]),
    "a.svg": svg(),
    "viewbox.svg": svg('viewBox="0 0 10 10"'),
    "no-size.svg": svg(""),
    "long-head.svg": `<?xml version="1.0"?>\n<!-- ${"a long comment ".repeat(400)} -->\n${svg()}`,
    "prefixed.svg": '<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="10" height="10"><svg:rect width="10" height="10"/></svg:svg>',
    "utf16.svg": Buffer.from(`\ufeff<?xml version="1.0" encoding="UTF-16"?>\n${svg()}`, "utf16le"),
  };
  const notPictures = {
    "sound.png": Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt "), Buffer.alloc(64)]),
    "empty.png": "",
    "cut.png": png.subarray(0, 40),
    "text.webp": "not a picture at all",
    "raster.svg": png,
    "drawing.png": svg(),
    "no-xmlns.svg": '<svg width="10" height="10"><rect width="10" height="10"/></svg>',
    "html-with-svg.svg": `<!doctype html><html><body>${svg()}</body></html>`,
    "comment-only.svg": `<?xml version="1.0"?>\n<!-- ${svg()} -->\n`,
  };
  const noisy = pngOf(200, 150, (x, y) => [(x * 37 + y * 11) % 256, (x * y) % 256, (x * 13 + y * 7) % 256]);
  pictures["noisy.png"] = noisy;
  // Bytes after a picture's end are no part of it: the browser draws it.
  pictures["trailing.png"] = Buffer.concat([noisy, Buffer.alloc(4)]);
  const cut = { "cut-half.png": noisy.subarray(0, Math.floor(noisy.length / 2)) };
  for (const [name, args] of ffmpeg ? [["cut.jpg", []], ["cut.gif", []], ["cut.webp", ["-c:v", "libwebp"]], ["cut.avif", ["-c:v", "libaom-av1", "-still-picture", "1"]]] : []) {
    const whole = path.join(root, `whole-${name}`);
    if (spawnSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x240", "-frames:v", "1", ...args, whole]).status !== 0) continue;
    const data = fs.readFileSync(whole);
    pictures[`whole-${name}`] = data;
    cut[name] = data.subarray(0, Math.floor(data.length / 2));
  }
  // Whole pictures that were refused as cut short, though the browser draws
  // them whole: a JPEG with bytes of padding between two of its segments,
  // as some writers leave, a GIF whose last picture's data is all there and
  // whose one-byte trailer is not, and an AVIF with a few bytes after its
  // last box.
  if (pictures["whole-cut.jpg"]) {
    const jpeg = pictures["whole-cut.jpg"];
    const after = 4 + jpeg.readUInt16BE(4);
    pictures["padded.jpg"] = Buffer.concat([jpeg.subarray(0, after), Buffer.alloc(2), jpeg.subarray(after)]);
    pictures["trailing.jpg"] = Buffer.concat([jpeg, Buffer.alloc(4)]);
  }
  if (pictures["whole-cut.gif"]) pictures["no-trailer.gif"] = pictures["whole-cut.gif"].subarray(0, pictures["whole-cut.gif"].length - 1);
  if (pictures["whole-cut.avif"]) pictures["trailing.avif"] = Buffer.concat([pictures["whole-cut.avif"], Buffer.alloc(4)]);
  setTimeLimit(100_000);
  const chrome = await launch();
  const file = (name, data) => {
    const at = path.join(root, name);
    fs.writeFileSync(at, data);
    return at;
  };
  try {
    // Colours and gradients are no files: the browser says whether each is a
    // colour. A word CSS does not know drew a plain white backdrop.
    await checkBackdrop(chrome, "#0f172a, rgb(1, 2, 3)", root);
    await checkBackdrop(chrome, "", root);
    for (const color of ["slategray", "SlateGray", "rgb(10 20 30 / 50%)", "hsl(200, 50%, 40%), tomato"]) await checkBackdrop(chrome, color, root);
    for (const color of ["notacolour", "charcoal", "#12345", "red, slate", "none", "inherit", "red, inherit"]) await assert.rejects(checkBackdrop(chrome, color, root), { message: `--background takes a colour, two colours for a gradient, or a picture file, not ${color}` }, color);
    for (const [name, data] of Object.entries(pictures)) await checkBackdrop(chrome, file(name, data), root);
    for (const [name, data] of Object.entries(notPictures)) await assert.rejects(checkBackdrop(chrome, file(name, data), root), new RegExp(`^Error: --background: .*${name} is no picture the browser can draw: PNG, JPEG, WebP, GIF, AVIF or SVG\\.$`), name);
    // ffmpeg makes a JPEG and a GIF with encoders of its own; a WebP only
    // when it was built with libwebp.
    if (ffmpeg) for (const name of ["cut.jpg", "cut.gif"]) assert.ok(name in cut, name);
    for (const [name, data] of Object.entries(cut)) await assert.rejects(checkBackdrop(chrome, file(name, data), root), new RegExp(`^Error: --background: .*${name} is cut short, so the browser would draw only part of it\\.$`), name);
  } finally {
    await chrome.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The browser opens no file by a longer path on Windows, and a good picture was
// told as none that it can draw.
test("on Windows a --background picture whose whole path the browser cannot open is told as that, before a page is opened for it", async (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  t.after(() => Object.defineProperty(process, "platform", platform));
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  const long = "p".repeat(260 - path.resolve("x.png").length + 1);
  const at = `${long}.png`;
  assert.equal(path.resolve(at).length, 260);
  await assert.rejects(checkBackdrop(null, at, "."), { message: `--background: the whole path of ${at} has 260 characters, more than the 259 a path may have for the browser to open it on Windows. Move it to a shorter one.` });
});

// The browser and the run open the picture in turn, before anything is
// recorded, and the run knows it from its first look at it. Here another one is
// saved over it as the page that judges it opens, and as that page is closed,
// before the run reads it whole. A named pipe that has its name as the run opens
// it waits for no writer.
test("a --background picture that changes while it is judged is told so before anything is recorded, and a named pipe that comes at its name holds nothing up", { skip: missing, timeout: 60_000 }, async () => {
  const root = tempDir();
  const picture = path.join(root, "bg.png");
  const whole = pngOf(40, 30, (x, y) => [x * 6, y * 8, 90]);
  setTimeLimit(60_000);
  const chrome = await launch();
  const { send } = chrome.browser;
  const open = fs.openSync;
  try {
    for (const [step, saved] of [["Target.createTarget", "no picture yet"], ["Target.closeTarget", whole.subarray(0, whole.length >> 1)]]) {
      fs.writeFileSync(picture, whole);
      forgetGiven();
      samePicture(picture);
      chrome.browser.send = function (method, ...rest) {
        if (method === step) fs.writeFileSync(picture, saved);
        return send.call(this, method, ...rest);
      };
      await assert.rejects(checkBackdrop(chrome, picture, root), { message: `Cannot read ${picture}: it changed while the run worked. Run it again once nothing writes to it.` }, step);
    }
    chrome.browser.send = send;
    if (process.platform === "win32") return;
    fs.writeFileSync(picture, whole);
    forgetGiven();
    // The run opens it twice: to know it again, and to read it whole once the
    // page has judged it, which is when the pipe comes.
    let opens = 0;
    fs.openSync = (at, ...rest) => {
      if (at === picture && ++opens === 2) {
        fs.rmSync(picture);
        assert.equal(spawnSync("mkfifo", [picture]).status, 0);
      }
      return open(at, ...rest);
    };
    await assert.rejects(checkBackdrop(chrome, picture, root), { message: `--background: ${picture} is no picture the browser can draw: PNG, JPEG, WebP, GIF, AVIF or SVG.` });
  } finally {
    fs.openSync = open;
    forgetGiven();
    await chrome.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a demo is refused a --background the browser cannot draw, or one cut short, before it records, and draws one it can", { skip: missing, timeout: 200_000 }, async () => {
  const { server, origin, seen } = await fixture();
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 0.3\n");
  const out = path.join(root, "out");
  // A 2x2 BMP in one colour, under a picture's name.
  const bmp = Buffer.alloc(70);
  bmp.write("BM", 0, "latin1");
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(2, 18);
  bmp.writeInt32LE(2, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  for (const at of [54, 57, 62, 65]) Buffer.from([119, 170, 0]).copy(bmp, at);
  const bad = path.join(root, "no-xmlns.svg");
  fs.writeFileSync(bad, '<svg width="10" height="10"><rect width="10" height="10"/></svg>');
  const good = path.join(root, "bmp-named.png");
  fs.writeFileSync(good, bmp);
  // A picture of a backdrop, cut short: the browser draws its first rows.
  const noisy = pngOf(400, 300, (x, y) => [(x * 37 + y * 11) % 256, (x * y) % 256, (x * 13 + y * 7) % 256]);
  const cut = path.join(root, "kırık.png");
  fs.writeFileSync(cut, noisy.subarray(0, Math.floor(noisy.length / 3)));
  try {
    for (const [file, why] of [[bad, "is no picture the browser can draw"], [cut, "is cut short, so the browser would draw only part of it."]]) {
      const refused = spawnSync(process.execPath, [CLI, "demo", origin, "--steps", steps, "--background", file, "--no-gif", "--out", out], { encoding: "utf8", timeout: 60_000 });
      // In a child process that cannot reach this one's server while this
      // one is held: the refusal comes before anything is opened.
      assert.equal(refused.status, 1, refused.stderr);
      assert.ok(refused.stderr.includes(`easyscreenshotkit demo: --background: ${file} ${why}`), refused.stderr);
      assert.equal(fs.existsSync(out), false);
      assert.deepEqual(seen, []);
    }
    await makeDemo(origin, { dir: out, steps, background: good, gif: false, timeLimit: 150_000 });
    const poster = readPng(path.join(out, "poster.png"));
    assert.ok(near(poster.pixel(20, 20), [0, 170, 119], 30), `backdrop: ${poster.pixel(20, 20)}`);
    // A word that is no colour is refused before anything is recorded, and
    // the earlier demo stays as it was, where it drew a white backdrop and
    // replaced it.
    const before = snapshot(out);
    const visits = seen.length;
    const word = spawnSync(process.execPath, [CLI, "demo", origin, "--steps", steps, "--background", "charcoal", "--no-gif", "--out", out], { encoding: "utf8", timeout: 60_000 });
    assert.equal(word.status, 1, word.stderr);
    assert.equal(word.stderr, "easyscreenshotkit demo: --background takes a colour, two colours for a gradient, or a picture file, not charcoal\n");
    assert.deepEqual(snapshot(out), before);
    assert.equal(seen.length, visits);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A picture is opened again by each page that draws the frames, and by the
// poster's once the video is drawn: 0.2.1 ended well with a poster on another
// backdrop than the video's where the file was saved over in between.
test("a demo whose --background picture is saved over, replaced or moved away while the demo is made says so and saves nothing, and one saved over once it was drawn, or a steps file edited meanwhile, changes nothing", { skip: missing, timeout: 240_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  const picture = path.join(root, "back.png");
  const out = path.join(root, "out");
  const colour = (rgb) => pngOf(8, 8, () => rgb);
  const [first, second] = [colour([0, 170, 119]), colour([200, 0, 0])];
  // A demo with the picture, and what is done as it logs a line that starts so.
  const made = async (at, body, options = {}) => {
    fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 0.3\n");
    fs.writeFileSync(picture, first);
    const said = [];
    const log = (line) => {
      said.push(line);
      if (line.startsWith(at)) body();
    };
    try {
      return { said, ...(await makeDemo(origin, { dir: out, steps, background: picture, gif: false, timeLimit: 150_000, log, ...options })) };
    } catch (err) {
      return { said, why: err.message };
    }
  };
  const look = fs.statSync;
  try {
    const over = await made("Recording", () => fs.writeFileSync(picture, second));
    assert.equal(over.why, `Cannot read ${picture}: it changed while the run worked. Run it again once nothing writes to it.`);
    // No frame was drawn on it.
    assert.ok(!over.said.includes("Encoding demo.mp4"), over.said.join("\n"));
    assert.equal(fs.existsSync(out), false);

    // Moved away, which the browser drew as a plain backdrop.
    const gone = await made("Recording", () => fs.renameSync(picture, path.join(root, "kept.png")));
    assert.equal(gone.why, `Cannot read ${picture}: it was moved or removed while the run worked.`);
    assert.ok(!gone.said.includes("Encoding demo.mp4"), gone.said.join("\n"));
    assert.equal(fs.existsSync(out), false);

    // Replaced right after the run asked for the last time before the poster's
    // page opens it, as nothing else can tell between the two.
    const other = await made("Encoding demo.mp4", () => {
      fs.writeFileSync(path.join(root, "new.png"), second);
      fs.statSync = (at, ...rest) => {
        const seen = look(at, ...rest);
        if (at === picture) {
          fs.statSync = look;
          fs.renameSync(path.join(root, "new.png"), picture);
        }
        return seen;
      };
    });
    assert.equal(other.why, `Cannot read ${picture}: another file came in its place while the run worked.`);
    assert.equal(fs.existsSync(out), false);

    const whole = await made("Making demo.gif", () => fs.writeFileSync(picture, second), { gif: true });
    assert.equal(whole.why, undefined);
    const edited = await made("Recording", () => fs.writeFileSync(steps, "steps:\n  - visit: /pricing\n"));
    assert.deepEqual(edited.manifest.steps.map((step) => step.action), ["visit", "wait"]);
    const backdrop = readPng(path.join(out, "poster.png")).pixel(20, 20);
    assert.ok(near(backdrop, [0, 170, 119], 30), `backdrop: ${backdrop}`);
  } finally {
    fs.statSync = look;
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A steps file is read once, before any browser starts: an editor that saves
// it right then can have written half of it. And its folder is the project the
// run knows from that read on: what comes at its name a moment later, as the
// kit asks ffmpeg its version, is no way to the --out in it.
test("a steps file that is saved as it is read, or whose folder is another by the time the demo makes its own, stops the demo", { skip: missing || (process.platform === "win32" && "Windows keeps a folder with an open file"), timeout: 60_000 }, async () => {
  const root = fs.realpathSync.native(tempDir());
  const project = path.join(root, "project");
  const steps = path.join(project, "steps.yaml");
  const out = path.join(project, "out");
  const open = fs.promises.open;
  // The change comes as the kit lets the file go, its bytes read.
  const once = async (change) => {
    fs.mkdirSync(project);
    fs.writeFileSync(steps, "steps:\n  - visit: /\n");
    fs.promises.open = async (file, ...rest) => {
      const handle = await open(file, ...rest);
      if (file !== steps) return handle;
      const close = handle.close.bind(handle);
      handle.close = async () => {
        await close();
        change();
      };
      return handle;
    };
    try {
      await makeDemo("http://127.0.0.1:9/", { dir: out, steps, gif: false, timeLimit: 60_000 });
    } catch (err) {
      return err.message;
    } finally {
      fs.promises.open = open;
    }
    return "";
  };
  try {
    assert.equal(await once(() => fs.writeFileSync(steps, "steps:\n  - visit: /\n  - visit: /pricing\n")), `Cannot read ${steps}: it changed while the run worked. Run it again once nothing writes to it.`);
    fs.rmSync(project, { recursive: true });
    const elsewhere = path.join(root, "elsewhere");
    fs.mkdirSync(elsewhere);
    const said = await once(() => {
      fs.renameSync(project, path.join(root, "away"));
      fs.renameSync(elsewhere, project);
    });
    assert.equal(said, `Cannot write to ${out}: the folder ${steps} is in was moved or removed, or another came in its place, while the run worked.`);
    assert.deepEqual(fs.readdirSync(project), []);
  } finally {
    fs.promises.open = open;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The least --timeout a demo takes, a minute, could record no step: each
// step needed a minute of the run left, and the browser's start had taken
// some of it before the first one.
test("a demo given a minute records its steps", { skip: missing, timeout: 200_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 0.5\n  - scroll: 300\n");
  try {
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "out"), steps, gif: false, timeLimit: 60_000 });
    assert.deepEqual(manifest.steps.map((step) => step.action), ["visit", "wait", "scroll"]);
    assert.ok(fs.existsSync(path.join(root, "out", "demo.mp4")));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// An ffmpeg that a wrapper script starts, which leaves a program of its own
// running as it is asked its version and its encoders: that program holds
// the other ends of the pipes the demo read them on, and the demo's process
// waited for it to end before it exited, its files saved and its summary
// printed, where 0.1.1 waited for it before it recorded.
test("a demo exits once it is over, while a program an ffmpeg wrapper left running goes on", { skip: missing || (process.platform === "win32" && "the wrapper is a shell script"), timeout: 200_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 0.5\n");
  const pids = path.join(root, "leftovers.pid");
  const wrapper = path.join(root, "ffmpeg-leftover");
  fs.writeFileSync(wrapper, `#!/bin/sh\ncase " $* " in *" -version "*|*" -encoders "*) sleep 600 & echo $! >> ${sh(pids)};; esac\nexec ${sh(ffmpeg)} "$@"\n`, { mode: 0o755 });
  const leftovers = () => (fs.existsSync(pids) ? fs.readFileSync(pids, "utf8").trim().split("\n").filter(Boolean).map(Number) : []);
  try {
    const run = await runUntilOver(CLI, ["demo", origin, "--steps", steps, "--no-gif", "--json", "--out", path.join(root, "out")], { env: { ...process.env, FFMPEG_PATH: wrapper } });
    assert.equal(run.held, undefined, `the demo printed steps.json and had not exited 20 s later\n${run.stderr}`);
    assert.equal(run.status, 0, run.stderr);
    assert.ok(fs.existsSync(path.join(root, "out", "demo.mp4")));
    // Not waited for: both are still running.
    assert.equal(leftovers().length, 2);
    for (const pid of leftovers()) assert.doesNotThrow(() => process.kill(pid, 0));
  } finally {
    for (const pid of leftovers()) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Ended already.
      }
    }
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Drawing the frames has time of its own, however much of the run the
// recording took, and the browser they are drawn in starts in that time: it
// started in what the recording had left, as little as a second for each of
// its calls, and on a busy machine the demo failed after the whole
// recording with "started but did not answer in 20 s". A preload notes the
// time the run has left at each start of a browser.
test("the browser a demo's frames are drawn in starts in the time the drawing has, not in what the recording left", { skip: missing, timeout: 200_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 0.3\n");
  const notes = path.join(root, "starts.txt");
  const preload = path.join(root, "starts.js");
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  fs.writeFileSync(preload, `const chrome = require(${JSON.stringify(path.join(lib, "chrome"))});\nconst { timeLeft } = require(${JSON.stringify(path.join(lib, "time"))});\nconst launch = chrome.launch;\nchrome.launch = (...args) => {\n  require("fs").appendFileSync(${JSON.stringify(notes)}, timeLeft() + "\\n");\n  return launch(...args);\n};\n`);
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--require", preload, CLI, "demo", origin, "--steps", steps, "--timeout", "90", "--no-gif", "--out", path.join(root, "out")]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.equal(run.status, 0, run.stderr);
    const [recording, drawing] = fs.readFileSync(notes, "utf8").trim().split("\n").map(Number);
    // The run's first browser started 0.16 s into its 90 s here (a load of
    // about 20): the 10 s the bound gives hold on a machine sixty times slower.
    assert.ok(recording > 80_000 && recording <= 90_000, `recording: ${recording}`);
    assert.ok(drawing > 115_000, `drawing: ${drawing}`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A browser that still answers but takes longer than a frame may take to
// draw one, as on a machine too busy to run it, fails the demo in a sentence
// that says so and what to do, where it failed in the bare words of the call
// that ran out of time, "Page.captureScreenshot timed out". A preload makes
// each capture of a drawn frame wait for what never comes, for 3 s.
test("a demo whose frames the browser draws too slowly says so", { skip: missing, timeout: 200_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 0.3\n");
  const preload = path.join(root, "slow.js");
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  fs.writeFileSync(
    preload,
    `const chrome = require(${JSON.stringify(path.join(lib, "chrome"))});
const openTab = chrome.openTab;
chrome.openTab = async (browser, device, options = {}) => {
  const tab = await openTab(browser, device, options);
  if (!options.own) return tab;
  const send = tab.send;
  tab.send = (method, params, timeoutMs, more) => (method === "Page.captureScreenshot" ? send("Runtime.evaluate", { expression: "new Promise(() => {})", awaitPromise: true }, 3_000, more) : send(method, params, timeoutMs, more));
  return tab;
};
`,
  );
  try {
    const out = path.join(root, "out");
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--require", preload, CLI, "demo", origin, "--steps", steps, "--no-gif", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /^easyscreenshotkit demo: The browser took too long to draw the demo's frames, so no demo was saved\. The machine may be too busy: try again\.$/m);
    assert.equal(fs.existsSync(out), false);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A named pipe nothing writes to holds a read of it for as long as it takes,
// and a synchronous one held the process so that only SIGKILL ended it. A
// read that is not synchronous lets a stop through, and a pipe that is
// written to, as --steps <(a generator) gives, is read as before.
test("a --steps file that is a named pipe waits for its writer, and a stop ends the wait", { skip: (process.platform === "win32" && "no named pipes of that kind on Windows") || (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || (!ffmpeg && "no ffmpeg installed"), timeout: 60_000 }, async () => {
  const root = tempDir();
  const pipe = path.join(root, "steps.yaml");
  try {
    assert.equal(spawnSync("mkfifo", [pipe]).status, 0);
    const stopped = spawn(process.execPath, [CLI, "demo", "--steps", pipe, "--out", path.join(root, "out")]);
    let stderr = "";
    stopped.stderr.on("data", (d) => (stderr += d));
    setTimeout(() => stopped.kill("SIGTERM"), 1_000);
    // The check below waits no longer than this for a process that is held.
    const kill = setTimeout(() => stopped.kill("SIGKILL"), 8_000);
    const how = await new Promise((resolve) => stopped.on("close", (status, signal) => resolve(signal || status)));
    clearTimeout(kill);
    assert.equal(how, "SIGTERM", stderr);
    assert.equal(stderr, "easyscreenshotkit demo: stopped.\n");
    assert.equal(fs.existsSync(path.join(root, "out")), false);

    // What is written to it is read: here a step that is not one, which
    // stops the demo before a browser is started.
    const reading = spawn(process.execPath, [CLI, "demo", "--steps", pipe, "--out", path.join(root, "out")]);
    let told = "";
    reading.stderr.on("data", (d) => (told += d));
    const writer = spawnSync("sh", ["-c", 'printf "steps:\\n  - jump: 1\\n" > "$1"', "sh", pipe], { timeout: 10_000 });
    assert.equal(writer.status, 0);
    const status = await new Promise((resolve) => reading.on("close", resolve));
    assert.equal(status, 1, told);
    assert.match(told, /steps\.yaml: step 1: no action; use one of visit/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo from a steps file leaves the demo.yaml an earlier tour wrote in its
// folder, as it may be the file it follows: that is not one of its files.
test("the summary lists demo.yaml after a tour, which wrote it, not after a steps run that left an earlier tour's there", () => {
  const { summary } = require("../skills/easyscreenshotkit/scripts/lib/demo");
  const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-demo-summary-"));
  try {
    fs.writeFileSync(path.join(dir, "demo.yaml"), "steps:\n  - wait: 1\n");
    fs.writeFileSync(path.join(dir, "demo.mp4"), "video");
    const manifest = { url: "https://acme.com/", video: { width: 1920, height: 1080, fps: 30, duration: 4 }, gif: null, poster: { width: 1920, height: 1080 }, steps: [{ start: 0, label: "Open acme.com" }], notes: [] };
    assert.doesNotMatch(summary({ dir, manifest, tour: false }), /demo\.yaml/);
    // The run again the summary gives is the parameters, the site's address
    // beside demo.yaml, as one on this machine is opened only as it is given
    // there, and the folder and demo.yaml in it by their paths from the
    // folder the demo was started in, a relative one after ./, where it said
    // to record again with --steps beside the folder's name, which a reader
    // typed in a shell.
    const again = (out, steps) => `  demo.yaml   the tour as steps: edit it, and record again with the parameters {"command": "demo", "url": "https://acme.com/", "steps": ${steps}, "out": ${out}}`;
    // A folder given by its whole path, as this one, is named from there
    // too, after ../ where it leads out (see fromStart() in pick.js).
    const rel = path.relative(fs.realpathSync.native(process.cwd()), fs.realpathSync.native(dir));
    const named = rel.startsWith("..") ? rel : `.${path.sep}${rel}`;
    assert.ok(summary({ dir, manifest, tour: true }).split("\n").includes(again(JSON.stringify(named), JSON.stringify(`${named}${path.sep}demo.yaml`))), summary({ dir, manifest, tour: true }));
    const lines = (folder) => summary({ dir: folder, manifest, tour: true }).split("\n");
    assert.ok(lines("demo/acme").includes(again('"./demo/acme"', '"./demo/acme/demo.yaml"')));
    assert.ok(lines("-x").includes(again('"./-x"', '"./-x/demo.yaml"')));
    assert.equal(lines("-x")[0], "Recorded a 4 s demo of acme.com in ./-x");
    // A folder's name with a quote, a backquote and a line break in it is
    // written as JSON writes it, the backquote as its escape, on its line.
    const odd = lines('a"b`c\nd');
    assert.ok(odd.includes(again('"./a\\"b\\u0060c\\nd"', '"./a\\"b\\u0060c\\nd/demo.yaml"')), odd.join("\n"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI hands demo to its own command, with its own help", () => {
  const help = spawnSync(process.execPath, [CLI, "demo", "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: easyscreenshotkit demo <url>/);
  assert.match(help.stdout, /^A #route \(#\/ or #!\) in the address, in --page or in a visit step is kept/m);
  // The demo's proxy holds the browser's requests but those for the host the
  // kit opens nothing on, which end at the browser's own lookup, as the
  // browser's own DNS over HTTPS is off, or, where a Chrome policy turns it
  // on, ends inside the browser (see the README); and it connects to an
  // address its own lookup gave and the rule judged, which keeps the
  // answers of the last 10,000 names it looked up.
  assert.match(help.stdout.replace(/\s+/g, " "), /the browser sends that host past the proxy, and its own lookup finds no name for it\. The browser reaches the network only through a proxy the demo starts for it on 127\.0\.0\.1, which holds every other request it makes to the same rule, a page's pictures, styles, scripts and data included, as its own DNS over HTTPS is off, or, where a Chrome policy turns it on, ends inside the browser, and connects to an address the demo's own lookup gave a host's name and the rule judged\. The demo keeps the answers of the last 10,000 names it looked up, and one asked again past them is judged by the answer it then gets\./);
  const none = spawnSync(process.execPath, [CLI, "demo"], { encoding: "utf8" });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /easyscreenshotkit demo: Give one website address/);
  assert.match(spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" }).stdout, /easyscreenshotkit demo <url>/);
});

test("a demo never writes into a folder that holds someone else's files, and its files take an earlier demo's place once it has ended well", () => {
  // Absolute, so a link made to a folder in it leads there under a TMPDIR
  // given as a relative path too.
  const dir = path.resolve(fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-demo-dir-")));
  const earlier = () => fs.writeFileSync(path.join(dir, "steps.json"), JSON.stringify({ version: 1, kind: "demo", tool: "easyscreenshotkit 0.1.0" }));
  const record = (options, files) => {
    const run = openDemo(dir, options);
    for (const [name, text] of Object.entries(files)) run.write(name, text);
    run.write("steps.json", JSON.stringify({ version: 1, kind: "demo", tool: "easyscreenshotkit 0.1.2" }));
    run.commit([...Object.keys(files), "steps.json"]);
  };
  const read = (name) => fs.readFileSync(path.join(dir, name), "utf8");
  const hourAgo = new Date(Date.now() - 3_600_000);
  try {
    fs.writeFileSync(path.join(dir, "notes.txt"), "mine");
    // A folder of someone else's is refused, and nothing in it is touched,
    // not even a folder that looks like the frames of a run.
    fs.mkdirSync(path.join(dir, ".frames-cache"));
    assert.throws(() => openDemo(dir), /not empty/);
    assert.throws(() => prepareDemoDir(dir), /not empty/);
    assert.deepEqual(fs.readdirSync(dir).sort(), [".frames-cache", "notes.txt"]);
    fs.rmSync(path.join(dir, "notes.txt"));
    fs.rmSync(path.join(dir, ".frames-cache"), { recursive: true });
    earlier();
    fs.writeFileSync(path.join(dir, "demo.mp4"), "old");
    fs.writeFileSync(path.join(dir, "demo.gif"), "old");
    fs.writeFileSync(path.join(dir, "demo.yaml"), "steps:\n  - wait: 1\n");
    fs.writeFileSync(path.join(dir, "keep-me.txt"), "mine");
    // The frames a run of 0.1.1 left when it was stopped: they stay, however
    // old they are, as nothing but a name tells such a folder from one of the
    // user's (see sweep() in outdir.js). Until 0.2.0 they went after half an
    // hour.
    fs.mkdirSync(path.join(dir, ".frames-abc123"));
    fs.writeFileSync(path.join(dir, ".frames-abc123", "f000001.jpg"), "x");
    // A run that does not end well leaves the earlier demo as it was.
    const stopped = openDemo(dir, { tour: true });
    stopped.write("demo.mp4", "half");
    stopped.abort();
    assert.deepEqual(fs.readdirSync(dir).sort(), [".frames-abc123", "demo.gif", "demo.mp4", "demo.yaml", "keep-me.txt", "steps.json"]);
    assert.equal(read("demo.mp4"), "old");
    // Recording again from the tour's own demo.yaml, edited: it stays, and
    // the earlier GIF goes, as this run makes none.
    record({ steps: path.join(dir, "demo.yaml") }, { "demo.mp4": "new", "poster.png": "new" });
    assert.deepEqual(fs.readdirSync(dir).sort(), [".frames-abc123", "demo.mp4", "demo.yaml", "keep-me.txt", "poster.png", "steps.json"]);
    assert.deepEqual([read("demo.mp4"), read("demo.yaml")], ["new", "steps:\n  - wait: 1\n"]);
    // A new tour replaces the old tour's demo.yaml.
    for (const at of [path.join(dir, ".frames-abc123", "f000001.jpg"), path.join(dir, ".frames-abc123")]) fs.utimesSync(at, hourAgo, hourAgo);
    record({ tour: true }, { "demo.mp4": "tour", "demo.yaml": "steps:\n  - wait: 2\n" });
    assert.deepEqual(fs.readdirSync(dir).sort(), [".frames-abc123", "demo.mp4", "demo.yaml", "keep-me.txt", "steps.json"]);
    assert.equal(read(path.join(".frames-abc123", "f000001.jpg")), "x");
    assert.equal(read("demo.yaml"), "steps:\n  - wait: 2\n");
    // A steps file that sits where the demo saves its steps.json is refused.
    fs.mkdirSync(path.join(dir, "inner"));
    fs.writeFileSync(path.join(dir, "inner", "steps.json"), JSON.stringify({ steps: [{ wait: 1 }] }));
    assert.throws(() => openDemo(path.join(dir, "inner"), { steps: path.join(dir, "inner", "steps.json") }), /inner\/steps\.json is the steps file this demo follows, and the demo saves its own steps\.json in its place\./);
    // A folder that holds only the steps file is the run's to use, and so is
    // one that Explorer has shown.
    fs.rmSync(path.join(dir, "inner", "steps.json"));
    fs.writeFileSync(path.join(dir, "inner", "flow.yaml"), "steps:\n  - wait: 1\n");
    fs.writeFileSync(path.join(dir, "inner", "desktop.ini"), "[.ShellClassInfo]");
    openDemo(path.join(dir, "inner"), { steps: path.join(dir, "inner", "flow.yaml") }).abort();
    assert.deepEqual(fs.readdirSync(path.join(dir, "inner")).sort(), ["desktop.ini", "flow.yaml"]);
    // The steps file is told by what the disk says it is, not by its path:
    // reached through a link to its folder it is still the steps file, and
    // under a name the demo saves (here a second name of the same file, as
    // Steps.json is steps.json on a disk that ignores letter case) it is
    // refused.
    let linked = true;
    try {
      fs.symlinkSync(path.join(dir, "inner"), path.join(dir, "through"), "junction");
    } catch {
      // Windows without the right to make links.
      linked = false;
    }
    if (linked) openDemo(path.join(dir, "inner"), { steps: path.join(dir, "through", "flow.yaml") }).abort();
    fs.linkSync(path.join(dir, "inner", "flow.yaml"), path.join(dir, "inner", "steps.json"));
    assert.throws(() => openDemo(path.join(dir, "inner"), { steps: path.join(dir, "inner", "flow.yaml") }), /inner\/flow\.yaml is the steps file this demo follows, and the demo saves its own steps\.json in its place\./);
    assert.deepEqual(fs.readdirSync(path.join(dir, "inner")).sort(), ["desktop.ini", "flow.yaml", "steps.json"]);
    fs.rmSync(path.join(dir, "inner"), { recursive: true });
    fs.rmSync(path.join(dir, "through"), { force: true });
    // A demo from when the tool was called easyscreenshot counts too.
    fs.writeFileSync(path.join(dir, "steps.json"), JSON.stringify({ version: 1, kind: "demo", tool: "easyscreenshot 0.1.0" }));
    openDemo(dir, { steps: path.join(dir, "demo.yaml") }).abort();
    // A screenshots run is not a demo.
    fs.writeFileSync(path.join(dir, "steps.json"), JSON.stringify({ version: 1, tool: "easyscreenshotkit 0.1.0" }));
    assert.throws(() => openDemo(dir), /no earlier easyscreenshotkit demo/);
    // A file where the folder goes, or a folder above it, is refused by
    // what it is and stays as it was.
    assert.throws(() => openDemo(path.join(dir, "keep-me.txt")), /^Error: .*keep-me\.txt is a file, and this run saves its files in a folder of that name\. Move it, or pick another folder with --out\.$/);
    assert.throws(() => prepareDemoDir(path.join(dir, "keep-me.txt", "demo")), /keep-me\.txt\/demo cannot be made: .*keep-me\.txt is a file\. Move it, or pick another folder with --out\./);
    assert.throws(() => openDemo(path.join(dir, "keep-me.txt", "demo")), /keep-me\.txt\/demo cannot be made: .*keep-me\.txt is a file\./);
    assert.equal(read("keep-me.txt"), "mine");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// So Node 22.12 to 22.16, 24.0 and 24.1 look at a file on Windows 11: by its own
// name it has no disk, by a link to it it has one.
test("a steps file given by a link to a file the demo saves is refused on Windows where a look by its own name gives no disk too, and one by a link to another file is taken", () => {
  const dir = tempDir();
  const { statSync } = fs;
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  try {
    const [own, other] = ["steps.json", "flow.json"].map((name) => path.join(dir, "demo", name));
    fs.mkdirSync(path.join(dir, "demo"));
    fs.writeFileSync(own, JSON.stringify({ version: 1, kind: "demo", tool: "easyscreenshotkit 0.3.1" }));
    const [link, away] = ["link.json", "away.json"].map((name) => path.join(dir, name));
    fs.writeFileSync(path.join(dir, "flow.json"), "{}");
    fs.symlinkSync(own, link);
    fs.symlinkSync(path.join(dir, "flow.json"), away);
    fs.statSync = (at, ...rest) => {
      const s = statSync(at, ...rest);
      return s && typeof s.dev === "bigint" && !fs.lstatSync(at).isSymbolicLink() ? Object.assign(s, { dev: 0n }) : s;
    };
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    assert.throws(() => prepareDemoDir(path.join(dir, "demo"), { steps: link }), /link\.json is the steps file this demo follows, and the demo saves its own steps\.json in its place\./);
    prepareDemoDir(path.join(dir, "demo"), { steps: away });
    // One that is there under a name the demo does not save stays, and is no
    // file of somebody else's.
    fs.writeFileSync(other, "{}");
    fs.rmSync(own);
    fs.symlinkSync(other, path.join(dir, "flow-link.json"));
    prepareDemoDir(path.join(dir, "demo"), { steps: path.join(dir, "flow-link.json") });
    assert.throws(() => prepareDemoDir(path.join(dir, "demo"), { steps: away }), /holds no earlier easyscreenshotkit demo/);
  } finally {
    fs.statSync = statSync;
    Object.defineProperty(process, "platform", platform);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function probe(video) {
  const ffprobe = path.join(path.dirname(ffmpeg), process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
  const out = spawnSync(fs.existsSync(ffprobe) ? ffprobe : "ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=codec_name,width,height,r_frame_rate,pix_fmt,nb_read_frames", "-of", "json", video], { encoding: "utf8" });
  return JSON.parse(out.stdout).streams[0];
}

test("a scripted demo: scroll, click, type and a form sent with Enter, in an MP4, a GIF, a poster and steps.json", { skip: missing, timeout: 300_000 }, async () => {
  const { server, origin, seen } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "demo");
  const steps = path.join(root, "demo.yaml");
  fs.writeFileSync(
    steps,
    `steps:
  - visit: /
  - wait: 0.6
  - scroll: { to: "text=Simple" }
  - wait: 0.6
  - scroll: top
  - click: "#go"
  - type: ada@example.com
    into: "#email"
  - key: Enter
  - wait: "text=Thanks"
  - wait: 0.6
`,
  );
  try {
    const { manifest } = await makeDemo(origin, { dir, steps, timeLimit: 280_000 });
    assert.deepEqual(fs.readdirSync(dir).sort(), ["demo.gif", "demo.mp4", "poster.png", "steps.json"]);

    // The video: H.264, 1920x1080, 30 frames a second, as long as steps.json says.
    const stream = probe(path.join(dir, "demo.mp4"));
    assert.deepEqual([stream.codec_name, stream.width, stream.height, stream.r_frame_rate, stream.pix_fmt], ["h264", 1920, 1080, "30/1", "yuv420p"]);
    assert.equal(Number(stream.nb_read_frames), manifest.video.frames);
    assert.equal(manifest.video.duration, Math.round((manifest.video.frames / 30) * 1000) / 1000);

    // Every step with its start and end, in seconds and frames, in order.
    assert.deepEqual(manifest.steps.map((s) => s.action), ["visit", "wait", "scroll", "wait", "scroll", "click", "type", "key", "wait", "wait"]);
    for (const [i, s] of manifest.steps.entries()) {
      assert.ok(s.start <= s.end, `${s.n} ${s.label}`);
      assert.equal(s.startFrame, Math.round(s.start * 30));
      assert.equal(s.endFrame, Math.round(s.end * 30));
      if (i) assert.ok(s.start >= manifest.steps[i - 1].start, `${s.n} starts after the step before it`);
    }
    const [, firstWait, , scrolled, , click, typed, enter] = manifest.steps;
    assert.ok(Math.abs(firstWait.end - firstWait.start - 0.6) < 0.05, "a wait lasts its seconds in the video");
    assert.equal(enter.opened, `${origin}/thanks?email=ada%40example.com`);
    assert.deepEqual(manifest.pages.map((p) => new URL(p.url).pathname), ["/", "/thanks"]);
    assert.ok(seen.includes("/thanks?email=ada%40example.com"), "the form was sent with what was typed");

    // The poster: the home page, the cookie bar and the chat bubble hidden.
    const poster = readPng(path.join(dir, "poster.png"));
    assert.deepEqual([poster.width, poster.height], [1920, 1080]);
    assert.ok(near(unzoomed(poster, 800, 400), GREEN), `hero: ${unzoomed(poster, 800, 400)}`);
    assert.ok(!near(unzoomed(poster, 800, 870), BLUE), "cookie bar hidden");
    assert.ok(!near(unzoomed(poster, 1546, 770), MAGENTA), "chat bubble hidden");

    // Scrolled to the orange section, and held there.
    const held = await frameOf(path.join(dir, "demo.mp4"), (scrolled.start + scrolled.end) / 2);
    assert.ok(near(unzoomed(held, 800, 450), ORANGE), `scrolled to Simple: ${unzoomed(held, 800, 450)}`);
    assert.ok(!near(unzoomed(held, 800, 870), BLUE), "cookie bar still hidden");

    // The click: zoomed in 1.5 times by the time it lands, so the 240 px
    // button is 360 px wide in the video, then the hero turns purple and a
    // white ring shows where it landed.
    const [x, y] = click.at;
    assert.ok(x > 160 && x < 1760 && y > 112 && y < 1012, `the click is inside the window: ${click.at}`);
    assert.ok(click.pressedAt > click.start && click.pressedAt < click.end && click.pressedFrame === Math.round(click.pressedAt * 30));
    const zoomed = await frameOf(path.join(dir, "demo.mp4"), click.pressedAt - 0.05);
    let left = x;
    let right = x;
    while (left > 160 && near(zoomed.pixel(left - 1, y - 20), [0, 0, 0], 40)) left--;
    while (right < 1759 && near(zoomed.pixel(right + 1, y - 20), [0, 0, 0], 40)) right++;
    assert.ok(Math.abs(right - left + 1 - 360) <= 12, `the button is ${right - left + 1} px wide`);
    assert.ok(near(zoomed.pixel(x, y - 75), GREEN), `the hero before the click: ${zoomed.pixel(x, y - 75)}`);
    const ring = await frameOf(path.join(dir, "demo.mp4"), click.pressedAt + 0.2);
    assert.ok(near(ring.pixel(x, y - 75), PURPLE), `the hero turned purple: ${ring.pixel(x, y - 75)}`);
    // Over the black button, the fading white ring is the only light thing
    // on either side of where the click landed.
    const light = (dx) => ring.pixel(x + dx, y).reduce((sum, v) => sum + v, 0) / 3 > 70;
    assert.ok([...Array(60).keys()].some((i) => light(20 + i)) && [...Array(60).keys()].some((i) => light(-20 - i)), "a ring is drawn around the click");

    // Typing went into the field, zoomed in on it.
    assert.ok(typed.end - typed.start > 1, "typing takes its time");
    // The end: the thank-you page.
    const end = await frameOf(path.join(dir, "demo.mp4"), manifest.video.duration - 0.1);
    assert.ok(near(unzoomed(end, 800, 600), YELLOW), `the thank-you page: ${unzoomed(end, 800, 600)}`);

    // The GIF.
    const gif = fs.readFileSync(path.join(dir, "demo.gif"));
    assert.equal(gif.toString("latin1", 0, 6), "GIF89a");
    assert.equal(gif.readUInt16LE(6), manifest.gif.width);
    assert.ok(manifest.gif.bytes <= 8 * 1024 * 1024);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// --hide with --no-clean hides what it names, and only that, where it was
// dropped without a word.
test("a demo with --no-clean hides what --hide names, and only that", { skip: missing, timeout: 200_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 1\n");
  try {
    await makeDemo(origin, { dir: path.join(root, "out"), steps, gif: false, clean: false, hide: [".chat"], timeLimit: 150_000 });
    const poster = readPng(path.join(root, "out", "poster.png"));
    assert.ok(near(unzoomed(poster, 800, 870), BLUE), `cookie bar kept: ${unzoomed(poster, 800, 870)}`);
    assert.ok(!near(unzoomed(poster, 1546, 770), MAGENTA), `chat bubble hidden: ${unzoomed(poster, 1546, 770)}`);
    assert.ok(near(unzoomed(poster, 800, 400), GREEN), `hero: ${unzoomed(poster, 800, 400)}`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a tour: the pages the menu puts forward, clicked through the menu, pricing last, and the tour written as steps", { skip: missing, timeout: 500_000 }, async () => {
  const { server, origin, seen } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "tour");
  try {
    const { manifest } = await makeDemo(origin, { dir, pages: 3, gif: false, timeLimit: 400_000 });
    assert.deepEqual(manifest.pages.map((p) => new URL(p.url).pathname), ["/", "/features", "/pricing"]);
    assert.ok(!seen.includes("/login"), "a sign-in page is never opened");
    const clicks = manifest.steps.filter((s) => s.action === "click");
    assert.deepEqual(clicks.map((s) => s.label), ['Click "Features"', 'Click "Pricing"']);
    assert.ok(manifest.steps.some((s) => s.action === "scroll" && s.label === 'Scroll to "Fast"'), manifest.steps.map((s) => s.label).join(", "));
    assert.equal(manifest.gif, null);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["demo.mp4", "demo.yaml", "poster.png", "steps.json"]);
    // The tour as a steps file, which reads back as the same steps.
    const again = readSteps(path.join(dir, "demo.yaml"));
    assert.equal(again.url, `${origin}/`);
    assert.deepEqual(again.steps.map((s) => s.action), manifest.steps.map((s) => s.action));
    assert.deepEqual(again.steps.filter((s) => s.action === "click").map((s) => s.target), [{ text: "Features" }, { text: "Pricing" }]);
    // The features page, in the middle of the video.
    const middle = await frameOf(path.join(dir, "demo.mp4"), (manifest.pages[1].start + manifest.pages[1].end) / 2);
    assert.ok(near(unzoomed(middle, 800, 700), TEAL) || near(unzoomed(middle, 800, 400), TEAL), `features: ${unzoomed(middle, 800, 700)}`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A site given at 127.0.0.1 whose menu links its pages at localhost on its
// port, as Jekyll writes them, has its tour click through that menu to the
// pages it takes at the address given, where it found no link to them, as
// it looked for one at 127.0.0.1 alone, and moved on to each with a
// crossfade. A link to the same path on another port is no link to the
// page, as the run does not open that port, at localhost and at the host
// given alike: the tour looked at the page's own host alone for that, so a
// menu's link to 127.0.0.1 on another port before the page's own was
// clicked, the run refused the click, the page stayed where it was and the
// page the tour picked was missing from the video. And demo.yaml writes the
// click on a link by its href where its words find the other port's link
// first: written by its words, a recording from it clicked that link, the
// run refused it, and the page was missing from the new video. The page's
// own links end in line breaks, a line feed in one and a carriage return
// and a form feed in the other, which the page's HTML keeps in the href and
// the address leaves out: demo.yaml writes them as CSS escapes, where it
// wrote them as they were, the browser could not read the selector, and a
// recording from it stopped at that click.
test("a tour of a site given at 127.0.0.1 whose menu links its pages at localhost clicks through that menu, and passes over a link to another port, in demo.yaml too", { skip: missing, timeout: 900_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  let at = "";
  let elsewhere = "";
  let elsewhereGiven = "";
  const { server, origin } = await serve((req, res) => {
    const page = (title, color) => `<!doctype html><html><head><meta charset="utf-8"><title>${title} | Jekyll</title><style>body{margin:0;font-family:sans-serif} header{background:#c00;padding:20px} header a{color:#fff;margin-right:30px;font-size:22px} main{background:rgb(${color});height:2000px;padding:40px}</style></head><body><header><nav><a href="${elsewhere}/features">Features</a><a href="${elsewhereGiven}/pricing">Pricing</a><a href="${at}/features&#10;">Features</a><a href="${at}/pricing&#13;&#12;">Pricing</a></nav></header><main><h1>${title}</h1><p>The ${title.toLowerCase()} page of a site Jekyll serves.</p></main></body></html>`;
    const path = req.url.split("?")[0];
    if (path === "/") return res.writeHead(200, html).end(page("Tools for teams", GREEN.join(",")));
    if (path === "/features") return res.writeHead(200, html).end(page("Features", TEAL.join(",")));
    if (path === "/pricing") return res.writeHead(200, html).end(page("Pricing", ORANGE.join(",")));
    res.writeHead(404).end("not found");
  });
  const port = Number(new URL(origin).port);
  const other = port === 65535 ? port - 1 : port + 1;
  at = `http://localhost:${port}`;
  elsewhere = `http://localhost:${other}`;
  elsewhereGiven = `http://127.0.0.1:${other}`;
  const root = tempDir();
  try {
    const { manifest } = await makeDemo(`${origin}/`, { dir: path.join(root, "tour"), pages: 3, gif: false, timeLimit: 400_000 });
    assert.deepEqual(manifest.pages.map((p) => new URL(p.url).pathname), ["/", "/features", "/pricing"]);
    assert.deepEqual(manifest.steps.filter((s) => s.action === "click" || s.action === "visit").map((s) => s.label), ["Open 127.0.0.1", 'Click "Features"', 'Click "Pricing"']);
    // No click went to the other port, so the run refused none.
    assert.deepEqual(manifest.notes.filter((note) => note.includes(`:${other}/`)), []);
    // demo.yaml, recorded again: the same pages, and no click there either.
    assert.deepEqual(readSteps(path.join(root, "tour", "demo.yaml")).steps.filter((s) => s.action === "click").map((s) => s.target), [{ css: `a[href="${at}/features\\a "]` }, { css: `a[href="${at}/pricing\\d \\c "]` }]);
    const { manifest: again } = await makeDemo(`${origin}/`, { dir: path.join(root, "again"), steps: path.join(root, "tour", "demo.yaml"), gif: false, timeLimit: 400_000 });
    assert.deepEqual(again.pages.map((p) => new URL(p.url).pathname), ["/", "/features", "/pricing"]);
    assert.deepEqual(again.notes.filter((note) => note.includes(`:${other}/`)), []);
    const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
    assert.ok(readme.includes("goes on to the next page through a link to it in the site's own menu that the run opens, one at another of your machine's own names on the port given included, as `http://localhost:4000/pricing` on a site given at `http://127.0.0.1:4000/`, and not one to the same path on another port, or with a crossfade when the menu has none."));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A site given on this machine whose menu links its pages at its www name
// on the port given, before its links at the host given: the run takes the
// www name for another host there, as it does every other name but this
// machine's own (see address.js guardFor()), and the screenshots take the
// links at the host given. The tour read the hosts of links without www.,
// so it clicked the first link, the run refused the click, the page stayed
// where it was, and every page the tour picked was missing from the video.
// So it did with a link of another scheme at the host given, the port and
// the path of the page, as news://site.test:<port>/pricing, which the
// browser does not open, as it read a link of any scheme by its host, its
// port and its path.
test("a tour of a site given on this machine whose menu links its pages at its www name, or by another scheme, clicks the links of the host given", { skip: missing, timeout: 500_000 }, () => withNames({ "site.test": "127.0.0.1", "www.site.test": "127.0.0.1" }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  let www = "";
  let news = "";
  const hosts = [];
  const { server, origin } = await serve((req, res) => {
    hosts.push(req.headers.host);
    const page = (title, color) => `<!doctype html><html><head><meta charset="utf-8"><title>${title} | Site</title><style>body{margin:0;font-family:sans-serif} header{background:#c00;padding:20px} header a{color:#fff;margin-right:30px;font-size:22px} main{background:rgb(${color});height:2000px;padding:40px}</style></head><body><header><nav><a href="${www}/features">Features</a><a href="${www}/pricing">Pricing</a><a href="${news}/features">Features</a><a href="${news}/pricing">Pricing</a><a href="/features">Features</a><a href="/pricing">Pricing</a></nav></header><main><h1>${title}</h1><p>The ${title.toLowerCase()} page of a site on this machine.</p></main></body></html>`;
    const path = req.url.split("?")[0];
    if (path === "/") return res.writeHead(200, html).end(page("Tools for teams", GREEN.join(",")));
    if (path === "/features") return res.writeHead(200, html).end(page("Features", TEAL.join(",")));
    if (path === "/pricing") return res.writeHead(200, html).end(page("Pricing", ORANGE.join(",")));
    res.writeHead(404).end("not found");
  });
  const port = new URL(origin).port;
  www = `http://www.site.test:${port}`;
  news = `news://site.test:${port}`;
  const root = tempDir();
  try {
    const { manifest } = await makeDemo(`http://site.test:${port}/`, { dir: path.join(root, "tour"), pages: 3, gif: false, timeLimit: 400_000 });
    assert.deepEqual(manifest.pages.map((p) => p.url), [`http://site.test:${port}/`, `http://site.test:${port}/features`, `http://site.test:${port}/pricing`]);
    assert.deepEqual(manifest.steps.filter((s) => s.action === "click" || s.action === "visit").map((s) => s.label), ["Open site.test", 'Click "Features"', 'Click "Pricing"']);
    assert.deepEqual(manifest.steps.filter((s) => s.action === "click").map((s) => s.opened), [`http://site.test:${port}/features`, `http://site.test:${port}/pricing`]);
    // No click went to the www name, which the run would refuse, or to
    // news:, which the browser does not open.
    assert.deepEqual(manifest.notes.filter((note) => note.includes("www.site.test") || note.includes("news:")), []);
    assert.ok(!hosts.includes(`www.site.test:${port}`), hosts.join(" "));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// A site given with the one dot that can end its name, whose home page's
// menu links one page by a relative link, at the host as given, and another
// by an absolute link without the dot, and whose other pages link both by
// relative links: the run's rule reads the host with the dot and without
// as one (see address.js hostOf()), and so does the tour now. It read hosts
// as written, so on the page it reached by the relative link, at the host
// with the dot, the menu's /pricing was no link to the page it took without
// the dot, and it went on there with a crossfade.
test("a tour of a site given with the dot that can end its name clicks through a menu that links its pages with the dot and without", { skip: missing, timeout: 500_000 }, () => withNames({ "dot.test": "127.0.0.1" }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  let port = "";
  const { server, origin } = await serve((req, res) => {
    const page = (title, color, nav) => `<!doctype html><html><head><meta charset="utf-8"><title>${title} | Dot</title><style>body{margin:0;font-family:sans-serif} header{background:#c00;padding:20px} header a{color:#fff;margin-right:30px;font-size:22px} main{background:rgb(${color});height:2000px;padding:40px}</style></head><body><header><nav>${nav}</nav></header><main><h1>${title}</h1><p>The ${title.toLowerCase()} page of a site on this machine.</p></main></body></html>`;
    const inner = '<a href="/features">Features</a><a href="/pricing">Pricing</a>';
    const path = req.url.split("?")[0];
    if (path === "/") return res.writeHead(200, html).end(page("Tools for teams", GREEN.join(","), `<a href="/features">Features</a><a href="http://dot.test:${port}/pricing">Pricing</a>`));
    if (path === "/features") return res.writeHead(200, html).end(page("Features", TEAL.join(","), inner));
    if (path === "/pricing") return res.writeHead(200, html).end(page("Pricing", ORANGE.join(","), inner));
    res.writeHead(404).end("not found");
  });
  port = new URL(origin).port;
  const root = tempDir();
  try {
    const { manifest } = await makeDemo(`http://dot.test.:${port}/`, { dir: path.join(root, "tour"), pages: 3, gif: false, timeLimit: 400_000 });
    assert.deepEqual(manifest.pages.map((p) => new URL(p.url).pathname), ["/", "/features", "/pricing"]);
    assert.deepEqual(manifest.steps.filter((s) => s.action === "click" || s.action === "visit").map((s) => s.label), ["Open dot.test.", 'Click "Features"', 'Click "Pricing"']);
    assert.deepEqual(manifest.steps.filter((s) => s.action === "click").map((s) => s.opened), [`http://dot.test.:${port}/features`, `http://dot.test.:${port}/pricing`]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// The run opens https on port 443 of a site on the public internet given at
// http on port 80, and a demo's tour counts a menu's link there as a link to
// a page it takes on port 80, as the run's rule is handed to the tour for
// that (see tour.js linkTo()): with no rule the tour looked on port 80
// alone, and went on to the page with a crossfade, though the menu had its
// link. Here the site's name answers with a public address, which the run's
// proxy takes to this machine, to an http server for its port 80 and an
// https server for its 443, whose certificate, made here, the browser is
// told to take by the program CHROME_PATH names; the kit's own requests for
// robots.txt and the sitemap go to the http server.
const openssl = spawnSync("openssl", ["version"], { encoding: "utf8" });
const noOpenssl = (openssl.error || openssl.status !== 0) && "no openssl to make the test's certificate";

test("a tour of a site given at http on port 80 clicks the menu's link to a page it takes there where the link is at https on port 443", { skip: missing || noOpenssl || (process.platform === "win32" && "the browser's stand-in is a shell script"), timeout: 500_000 }, () => withNames({ "tls.example": "93.184.215.16", "www.tls.example": "ENOTFOUND" }, async () => {
  const root = tempDir();
  const key = path.join(root, "key.pem");
  const cert = path.join(root, "cert.pem");
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=tls.example", "-addext", "subjectAltName=DNS:tls.example"], { encoding: "utf8" });
  if (made.status !== 0) fs.rmSync(root, { recursive: true, force: true });
  assert.equal(made.status, 0, made.stderr);
  const http = require("node:http");
  const https = require("node:https");
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const seen = [];
  const handler = (scheme) => (req, res) => {
    const path = req.url.split("?")[0];
    seen.push(`${scheme} ${path}`);
    if (path === "/") return res.writeHead(200, html).end(page("Tls | Tools for teams", `<header style="height:70px;font-size:22px;padding:20px"><nav><a href="https://tls.example/pricing">Pricing</a></nav></header><h1>Tls</h1><div style="height:1400px;background:rgb(0,160,0)"></div>`));
    if (path === "/pricing") return res.writeHead(200, html).end(page("Pricing | Tls", `<h1>Pricing over ${scheme}</h1><div style="height:1400px;background:rgb(255,140,0)"></div>`));
    res.writeHead(404).end("not found");
  };
  const plain = http.createServer(handler("http"));
  const secure = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, handler("https"));
  await Promise.all([plain, secure].map((server) => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))));
  const stand = reachAt({ "93.184.215.16:80": `127.0.0.1:${plain.address().port}`, "93.184.215.16:443": `127.0.0.1:${secure.address().port}` });
  // The kit's own requests for the site's name go to the http server, once
  // the lookup the kit gave them has handed back the name's one answer.
  const get = http.get;
  http.get = (url, options, done) => {
    const where = new URL(String(url));
    if (where.hostname !== "tls.example") return get(url, options, done);
    const { lookup, ...rest } = options || {};
    const judged = (host, opts, callback) => {
      if (!lookup) return callback(Object.assign(new Error(`no lookup was given for ${host}`), { code: "ENOLOOKUP" }));
      lookup(host, { ...opts, all: true }, (err, list) => {
        if (err) return callback(err);
        if (list.map((one) => one.address).join(",") !== "93.184.215.16") return callback(Object.assign(new Error("the kit's lookup handed back another address"), { code: "EWRONGANSWER" }));
        if (opts && opts.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
        else callback(null, "127.0.0.1", 4);
      });
    };
    return get({ protocol: "http:", hostname: "tls.example", port: plain.address().port, path: `${where.pathname}${where.search}`, ...rest, lookup: judged, headers: { ...((rest && rest.headers) || {}), Host: "tls.example" } }, done);
  };
  const browser = path.join(root, "chrome");
  fs.writeFileSync(browser, `#!/bin/sh\nexec ${sh(findChrome())} --ignore-certificate-errors "$@"\n`, { mode: 0o755 });
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = browser;
  try {
    const { manifest } = await makeDemo("http://tls.example/", { dir: path.join(root, "demo"), pages: 2, extra: ["/pricing"], gif: false, timeLimit: 400_000 });
    assert.deepEqual(manifest.steps.filter((s) => s.action === "click" || s.action === "visit").map((s) => [s.label, s.opened || s.url]), [["Open tls.example", "http://tls.example/"], ['Click "Pricing"', "https://tls.example/pricing"]]);
    assert.ok(seen.includes("https /pricing"), seen.join(" "));
  } finally {
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    http.get = get;
    stand.restore();
    for (const server of [plain, secure]) {
      server.close();
      server.closeAllConnections();
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

test("a #route in the address and in a steps file: each view opened on its route, a route clicked to is a page of its own", { skip: missing, timeout: 300_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "demo");
  const steps = path.join(root, "app.yaml");
  fs.writeFileSync(
    steps,
    `steps:
  - click: "text=Fern"
    zoom: false
  - visit: /app/#/today
  - click: "text=Plants"
    zoom: false
  - wait: 0.5
`,
  );
  try {
    const { manifest } = await makeDemo(`${origin}/app/#/plants`, { dir, steps, gif: false, timeLimit: 280_000 });
    assert.equal(manifest.url, `${origin}/app/#/plants`);
    // The site is named by its first page as a tour names it, where a demo
    // from a steps file took the host's name, 127.0.0.1.
    assert.equal(manifest.site, "Plants");
    assert.deepEqual(
      manifest.pages.map((p) => [p.url.slice(origin.length), p.title]),
      [
        ["/app/#/plants", "Your plants | Plants"],
        ["/app/#/plant/Fern", "Fern | Plants"],
        ["/app/#/today", "Today | Plants"],
        ["/app/#/plants", "Your plants | Plants"],
      ],
    );
    const clicks = manifest.steps.filter((s) => s.action === "click");
    assert.deepEqual(clicks.map((s) => s.opened), [`${origin}/app/#/plant/Fern`, `${origin}/app/#/plants`]);
    // Each view on camera once its data had come.
    for (const [i, color] of [[0, RED], [1, PURPLE], [2, GREEN], [3, RED]]) {
      const shown = manifest.pages[i];
      const frame = await frameOf(path.join(dir, "demo.mp4"), shown.end - 0.15);
      assert.ok(near(unzoomed(frame, 800, 700), color), `${shown.url}: ${unzoomed(frame, 800, 700)}`);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A tour given the least --timeout, a minute, of a #route view with a
// --page: it recorded the home page alone, the view given and the --page
// dropped without a word, and said it was done. Every page asked for is in
// the video or named in the notes, the view given is in it or the demo
// fails, and the tour says why it looked for no more pages.
test("a tour given a minute shows the #route view given or fails, and names every page it left out", { skip: missing, timeout: 200_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "tour");
  const asked = [`${origin}/app/#/plants`, `${origin}/app/#/light`];
  try {
    let manifest = null;
    try {
      ({ manifest } = await makeDemo(asked[0], { dir, pages: 4, extra: ["#/light"], gif: false, timeLimit: 60_000 }));
    } catch (err) {
      assert.equal(err.message, "time ran out while recording; give more with --timeout");
      assert.equal(fs.existsSync(dir), false);
      return;
    }
    const shown = manifest.pages.map((p) => p.url);
    assert.ok(shown.includes(asked[0]), shown.join(", "));
    for (const url of asked) assert.ok(shown.includes(url) || manifest.notes.includes(`Left out ${url}: time ran out; give more with --timeout.`), `${url}\n${manifest.notes.join("\n")}`);
    assert.ok(manifest.notes.includes("Time ran out after 3 pages: a tour looks for more only while 4 minutes of the run are left; give more with --timeout."), manifest.notes.join("\n"));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A steps file that ends on a visit, or on a wait for what the page shows
// already: the video ended as the view came in, and steps.json listed the
// view with no frame of it. It stays up a moment, as a tour's pages do.
test("a demo that ends on a visit shows the view it opened, and steps.json lists only views the video shows", { skip: missing, timeout: 300_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const ends = {
    visit: "steps:\n  - visit: /app/#/today\n  - wait: 1\n  - visit: /app/#/light\n",
    met: "steps:\n  - visit: /app/#/today\n  - wait: 1\n  - visit: /app/#/light\n  - wait: h1\n",
  };
  try {
    for (const [name, text] of Object.entries(ends)) {
      const steps = path.join(root, `${name}.yaml`);
      fs.writeFileSync(steps, text);
      const dir = path.join(root, name);
      const { manifest } = await makeDemo(origin, { dir, steps, gif: false, timeLimit: 200_000 });
      assert.deepEqual(manifest.pages.map((p) => p.url.slice(origin.length)), ["/app/#/today", "/app/#/light"], name);
      const last = manifest.pages[1];
      assert.ok(last.end - last.start >= 1, `${name}: ${last.start} to ${last.end}`);
      assert.ok(last.startFrame < manifest.video.frames, `${name}: frame ${last.startFrame} of ${manifest.video.frames}`);
      const frame = await frameOf(path.join(dir, "demo.mp4"), manifest.video.duration - 0.2);
      assert.ok(near(unzoomed(frame, 800, 700), ORANGE), `${name}: ${unzoomed(frame, 800, 700)}`);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// An address copied from the browser after a sign-in can end in what the
// sign-in left there. Kept, it would open the app on a view that is not
// there (Loading… for good, here) and be written into steps.json.
test("a fragment that is no #route is left out of the address, with a note that does not repeat it", { skip: missing, timeout: 120_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "demo");
  const steps = path.join(root, "rest.yaml");
  fs.writeFileSync(steps, "steps:\n  - wait: 0.5\n");
  try {
    const { manifest } = await makeDemo(`${origin}/app/#sid=SECRET&next=%2F`, { dir, steps, gif: false, timeLimit: 100_000 });
    assert.equal(manifest.url, `${origin}/app/`);
    assert.equal(manifest.notes[0], "The address given ends in a fragment, which is no #route (#/ or #!): it was left out, and the page opens at its top.");
    assert.deepEqual(manifest.pages.map((p) => p.title), ["Today | Plants"]);
    for (const name of fs.readdirSync(dir)) assert.ok(!fs.readFileSync(path.join(dir, name)).includes("SECRET"), name);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a click to a #route whose data comes late shows the view drawn before the next page or the end", { skip: missing, timeout: 300_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "demo");
  const steps = path.join(root, "report.yaml");
  fs.writeFileSync(steps, "steps:\n  - click: \"text=Report\"\n    zoom: false\n  - visit: /app/#/today\n  - click: \"text=Report\"\n    zoom: false\n");
  try {
    const { manifest } = await makeDemo(`${origin}/app/#/today`, { dir, steps, gif: false, timeLimit: 280_000 });
    assert.deepEqual(
      manifest.pages.map((p) => [p.url.slice(origin.length), p.title]),
      [
        ["/app/#/today", "Today | Plants"],
        ["/app/#/report", "Report | Plants"],
        ["/app/#/today", "Today | Plants"],
        ["/app/#/report", "Report | Plants"],
      ],
    );
    // The report, drawn off camera, is up for half a second at least before
    // the visit cuts away and before the video ends, not its loading screen.
    const video = path.join(dir, "demo.mp4");
    for (const t of [manifest.pages[1].end - 0.5, manifest.pages[1].end - 0.1, manifest.video.duration - 0.5, manifest.video.duration - 0.05]) {
      const frame = await frameOf(video, t);
      assert.ok(near(unzoomed(frame, 800, 700), YELLOW), `at ${t} s: ${unzoomed(frame, 800, 700)}`);
    }
    const clicks = manifest.steps.filter((s) => s.action === "click");
    assert.ok(clicks.every((s) => s.end - s.start > 0.8), JSON.stringify(clicks.map((s) => [s.start, s.end])));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a tour with #routes asked for with --page: clicked to through their links, and written so in demo.yaml", { skip: missing, timeout: 300_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "tour");
  try {
    const { manifest } = await makeDemo(origin, { dir, pages: 3, extra: ["/app/#/plant/Fern", "/app/#/растения"], gif: false, timeLimit: 280_000 });
    assert.deepEqual(manifest.pages.map((p) => decodeURI(p.url.slice(origin.length))), ["/", "/app/#/plant/Fern", "/app/#/растения"]);
    assert.equal(manifest.pages[1].why, "asked for with --page");
    const clicks = manifest.steps.filter((s) => s.action === "click");
    assert.deepEqual(clicks.map((s) => s.label), ["Open /app/#/plant/Fern", "Open /app/#/растения"]);
    assert.deepEqual(clicks.map((s) => decodeURI(s.opened.slice(origin.length))), ["/app/#/plant/Fern", "/app/#/растения"]);
    // The icon links have no words: the steps file finds each by its href
    // as the page wrote it, the Cyrillic one too, and that finds it again.
    const again = readSteps(path.join(dir, "demo.yaml"));
    const targets = again.steps.filter((s) => s.action === "click").map((s) => s.target);
    assert.deepEqual(targets, [{ css: 'a[href="/app/#/plant/Fern"]' }, { css: 'a[href="#/растения"]' }]);
    setTimeLimit(120_000);
    const chrome = await launch({ guard: await guardFor(`${origin}/`) });
    try {
      for (const [at, target] of [[`${origin}/`, targets[0]], [`${origin}/app/#/plant/Fern`, targets[1]]]) {
        const tab = await openTab(chrome, { width: 1600, height: 900, scale: 1, mobile: false, touch: false, agent: "desktop" });
        await navigate(tab, at);
        const { result } = await tab.send("Runtime.evaluate", { expression: `!!document.querySelector(${JSON.stringify(target.css)})`, returnByValue: true });
        assert.equal(result.value, true, `${target.css} on ${at}`);
        await closeTab(chrome, tab);
      }
    } finally {
      await chrome.close();
    }
    for (const [i, color] of [[1, PURPLE], [2, TEAL]]) {
      const middle = await frameOf(path.join(dir, "demo.mp4"), (manifest.pages[i].start + manifest.pages[i].end) / 2);
      assert.ok(near(unzoomed(middle, 800, 700), color), `${manifest.pages[i].url}: ${unzoomed(middle, 800, 700)}`);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a tour lists the #route links of the home page and the address given, and the #routes its sitemap lists, in one note, also when it needs no more pages", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 120_000 }, async () => {
  const { server, origin } = await fixture({ sitemap: ["/", "/app/#/x", "/app/#/plants"] });
  setTimeLimit(110_000);
  const chrome = await launch({ guard: await guardFor(`${origin}/app/`) });
  try {
    const tour = await pickPages(chrome, `${origin}/app/`, { pages: 2 });
    assert.deepEqual(tour.pages.map((p) => p.url.slice(origin.length)), ["/", "/app/"]);
    assert.deepEqual(tour.skipped, []);
    assert.deepEqual(
      tour.routes.map((r) => decodeURI(r.url.slice(origin.length))),
      ["/app/#/plant/Fern", "/app/#/today", "/app/#/plants", "/app/#/light", "/app/#/растения", "/app/#/report", "/app/#/x"],
    );
    assert.deepEqual(routesNote(tour.routes), ["Left out /app/#/plant/Fern, /app/#/today, /app/#/plants, /app/#/light, /app/#/растения, /app/#/report and /app/#/x: #routes, which the tour does not follow: give one as a page."]);
  } finally {
    await chrome.close();
    server.close();
  }
  const route = (view) => ({ url: `https://acme.com/app/#/${view}`, reason: "a #route, which the tour does not follow: give it as a page" });
  assert.deepEqual(routesNote([route("plants")]), ["Left out /app/#/plants: a #route, which the tour does not follow: give it as a page."]);
  assert.deepEqual(
    routesNote(Array.from({ length: 15 }, (_, i) => route(`item/${i + 1}`))),
    [`Left out ${Array.from({ length: 12 }, (_, i) => `/app/#/item/${i + 1}`).join(", ")} and 3 more: #routes, which the tour does not follow: give one as a page.`],
  );
  assert.deepEqual(routesNote([]), []);
});

// A demo's note names a #route the tour does not follow by its path where
// --page with that path opens it: at the scheme, host and port of the home
// page as the tour opened it, as --page reads a path against the address
// given, which went there. Any other by its whole address, as one at the
// site's www name or at https on port 443 of a site given at http on
// another port: named by its path, it had an agent give --page that path,
// which opens it at the host and port given, another page or another
// program. The #route links the run's rule refuses are in a note for each
// reason.
test("a demo's notes name a #route the tour does not follow by its path at its home page's host and port and by its whole address elsewhere, and those the run refuses in a note for each reason", () => {
  const ROUTE = "a #route, which the tour does not follow: give it as a page";
  const routes = ["http://acme.com:8080/app/#/plants", "https://acme.com:8080/app/#/light", "https://acme.com/app/#/beds", "http://www.acme.com:8080/app/#/%D1%80%D0%B0%D1%81%D1%82%D0%B5%D0%BD%D0%B8%D1%8F"].map((url) => ({ url, reason: ROUTE }));
  const after = ": #routes, which the tour does not follow: give one as a page.";
  assert.deepEqual(routesNote(routes, { home: "http://acme.com:8080/" }), [`Left out /app/#/plants, https://acme.com:8080/app/#/light, https://acme.com/app/#/beds and http://www.acme.com:8080/app/#/растения${after}`]);
  // Where the home page went on to https on that port, a path given with
  // --page goes there too.
  assert.deepEqual(routesNote(routes, { home: "https://acme.com:8080/" }), [`Left out http://acme.com:8080/app/#/plants, /app/#/light, https://acme.com/app/#/beds and http://www.acme.com:8080/app/#/растения${after}`]);
  // On another site than the one given, as of a site given at an alias whose
  // pages all move on to main.example: one at the home page's scheme, host
  // and port is named by its path, which --page reaches through that move,
  // and one at that site's www name by its whole address, which --page
  // refuses as not a page of the site given, in a note of its own without
  // the words to give one as a page.
  const ELSEWHERE = "a #route, which the tour does not follow";
  const moved = ["https://main.example/garden/#/light", "https://www.main.example/garden/#/water", "https://www.main.example/garden/#/soil"].map((url) => ({ url, reason: ELSEWHERE }));
  assert.deepEqual(routesNote(moved, { home: "https://main.example/" }), [
    "Left out /garden/#/light: a #route, which the tour does not follow: give it as a page.",
    "Left out https://www.main.example/garden/#/water and https://www.main.example/garden/#/soil: #routes, which the tour does not follow.",
  ]);
  assert.deepEqual(routesNote(moved.slice(1, 2), { home: "https://main.example/" }), ["Left out https://www.main.example/garden/#/water: a #route, which the tour does not follow."]);
  // One with a user name and a password before its host is on the home
  // page's scheme, host and port all the same, and named by its path.
  assert.deepEqual(routesNote([{ url: "https://ada:x@main.example/garden/#/moss", reason: ELSEWHERE }], { home: "https://main.example/" }), ["Left out /garden/#/moss: a #route, which the tour does not follow: give it as a page."]);
  // A tour's notes: the pages left out, what else it noted, the #route
  // links the run refuses, in a note for each reason, the first 12 of them
  // and how many more, then the #route links to give with --page, named
  // against the home page the tour opened.
  const PORT = "on port 9443, not 80 or 443, and not on the scheme, host and port given";
  const stock = Array.from({ length: 14 }, (_, i) => `https://acme.com:9443/app/#/stock/${i + 1}`);
  const tour = {
    pages: [{ url: "https://acme.com:8080/" }],
    skipped: [{ url: "https://acme.com:8080/start", reason: "redirected to a sign-in page" }],
    notes: ["The sitemap at https://acme.com:8080/sitemap.xml could not be read."],
    refused: [...stock.slice(0, 7).map((url) => ({ url, reason: PORT })), { url: "http://www.acme.com:8080/app/#/vault", reason: "at 93.184.215.99, an address MAKERSMCP_REFUSE_ADDRESSES refuses" }, ...stock.slice(7).map((url) => ({ url, reason: PORT }))],
    routes,
    home: "https://acme.com:8080/",
    short: false,
  };
  assert.deepEqual(tourNotes(tour), [
    "Left out https://acme.com:8080/start: redirected to a sign-in page.",
    "The sitemap at https://acme.com:8080/sitemap.xml could not be read.",
    `Left out ${stock.slice(0, 12).join(", ")} and 2 more: ${PORT}.`,
    "Left out http://www.acme.com:8080/app/#/vault: at 93.184.215.99, an address MAKERSMCP_REFUSE_ADDRESSES refuses.",
    `Left out http://acme.com:8080/app/#/plants, /app/#/light, https://acme.com/app/#/beds and http://www.acme.com:8080/app/#/растения${after}`,
  ]);
  assert.deepEqual(tourNotes({ ...tour, routes: [], short: true }).slice(-1), ["Time ran out after 1 page: a tour looks for more only while 4 minutes of the run are left; give more with --timeout."]);
});

// How much of the main thread's CPU time has gone since `from`: judged so, as
// a busy machine makes the clock longer, or the process's where Node.js has
// no count of a thread's.
const cpuSince = (from) => (process.threadCpuUsage ? process.threadCpuUsage(from) : process.cpuUsage(from));

// Each #route link the run refuses goes into its reason's list as it comes:
// with the list copied for each link, 40,000 links refused for one reason
// held the run's only thread 17 s, where no signal to stop it was heard,
// and 100,000 well over a minute. Judged by the main thread's CPU time, as
// the copies a list makes have no count a test can read: the notes took 12
// to 20 ms here (5 runs at a load of about 20), so the bound of 5 s holds on
// a machine a hundred times slower.
test("a tour's notes take time in step with the #route links the run refuses, however many share a reason", () => {
  const PORT = "on port 8443, not 80 or 443, and not on the scheme, host and port given";
  const refused = Array.from({ length: 100_000 }, (_, i) => ({ url: `https://acme.com:8443/app/#/v${i}`, reason: PORT }));
  const before = cpuSince();
  const notes = tourNotes({ pages: [{ url: "https://acme.com/" }], skipped: [], notes: [], refused, routes: [], home: "https://acme.com/", short: false });
  const spent = cpuSince(before);
  const ms = Math.round((spent.user + spent.system) / 1000);
  assert.deepEqual(notes, [`Left out ${refused.slice(0, 12).map((route) => route.url).join(", ")} and 99988 more: ${PORT}.`]);
  assert.ok(ms < 5_000, `the notes took ${ms} ms of the main thread for 100,000 links`);
});

// A tour's note of the #route links it does not follow names the first 12
// and counts the rest, and each link's note is told by its reason and how
// its address starts, with no address made for it: with addresses made for
// each link to tell its note, and every link named, a home page that
// linked 200,000 views held the run's only thread 0.5 s in one pass, and
// one of a site given at an alias 1.1 s, where a stop was heard only after
// it. Judged by the addresses parsed (see helpers.js mostParsed()): 600,000
// and more for these links, as it was.
test("a tour's notes on the #route links it does not follow parse a few addresses, however many links there are", async () => {
  const ROUTE = "a #route, which the tour does not follow: give it as a page";
  const ELSEWHERE = "a #route, which the tour does not follow";
  const views = (at, reason) => Array.from({ length: 200_000 }, (_, i) => ({ url: `${at}app/#/item/${i}`, reason }));
  const first = (at) => Array.from({ length: 12 }, (_, i) => `${at}/app/#/item/${i}`).join(", ");
  const cases = [
    ["http://127.0.0.1:4000/", views("http://127.0.0.1:4000/", ROUTE), `Left out ${first("")} and 199988 more: #routes, which the tour does not follow: give one as a page.`],
    ["https://main.example/", views("https://main.example/", ELSEWHERE), `Left out ${first("")} and 199988 more: #routes, which the tour does not follow: give one as a page.`],
    ["https://main.example/", views("https://www.main.example/", ELSEWHERE), `Left out ${first("https://www.main.example")} and 199988 more: #routes, which the tour does not follow.`],
  ];
  for (const [home, routes, note] of cases) {
    const notes = await mostParsed(() => tourNotes({ pages: [{ url: home }], skipped: [], notes: [], refused: [], routes, home, short: false }));
    assert.deepEqual(notes.result, [note]);
    assert.ok(notes.most < 100, `the notes parsed ${notes.most} addresses for 200,000 links`);
  }
});

// The run's rule names the port of a #route link it refuses for its port,
// so a tour's notes name those of the first 5 reasons and count the links
// of the rest: with a note for each reason, a home page that linked its
// views on 3,000 ports of its public host had 3,000 notes, 376,889
// characters in steps.json and in the summary.
test("a tour's notes name the #route links the run refuses for the first 5 reasons and count the rest", async () => {
  const home = "http://93.184.215.14/";
  const guard = await guardFor(home);
  const links = Array.from({ length: 3_000 }, (_, i) => ({ href: `http://93.184.215.14:${10_000 + i}/app/#/view${i}` }));
  const refused = await routeLinks(links, { home, refuses: (url) => guard.refuses(url) });
  assert.equal(refused.length, 3_000);
  const tour = { pages: [{ url: home }], skipped: [], notes: [], refused, routes: [], home, short: false };
  const port = (i) => `on port ${10_000 + i}, not 80 or 443, and not on the scheme, host and port given`;
  assert.deepEqual(tourNotes(tour), [...[0, 1, 2, 3, 4].map((i) => `Left out http://93.184.215.14:${10_000 + i}/app/#/view${i}: ${port(i)}.`), "Left out 2995 more #route links the run does not open."]);
  assert.deepEqual(tourNotes({ ...tour, refused: refused.slice(0, 6) }).slice(4), [`Left out http://93.184.215.14:10004/app/#/view4: ${port(4)}.`, "Left out 1 more #route link the run does not open."]);
  assert.equal(tourNotes({ ...tour, refused: refused.slice(0, 5) }).length, 5);
});

// A tour's notes name a page it left out, a #route link the run refused and
// a #route link it does not follow by the first 200 characters of their
// addresses (see shownAddress() in address.js), as a link a site gave can
// be as long as LONG_LINK: a link offered to give with --page is named whole
// where it holds 200 characters at most, so it can be given, and counted
// where it is longer. The notes on the sitemaps and robots.txt a run did not
// read name them so too (see indexNotes() in pick.js). Each named a link of
// 8,192 characters whole, in steps.json and in the summary.
test("a tour's notes name long addresses by their first 200 characters, and offer a #route to give with --page only whole", () => {
  const long = (at) => `${at}${"x".repeat(LONG_LINK - at.length)}`;
  const home = "https://acme.com/";
  const PORT = "on port 8443, not 80 or 443, and not on the scheme, host and port given";
  const skipped = long("https://acme.com/start/");
  const refusedUrl = long("https://acme.com:8443/app/#/");
  const offered = long("https://acme.com/app/#/plants/");
  const elsewhere = long("https://www.acme.com/app/#/beds/");
  const tour = {
    pages: [{ url: home }],
    skipped: [{ url: skipped, reason: "redirected to a sign-in page" }],
    notes: [],
    refused: [{ url: refusedUrl, reason: PORT }],
    routes: [{ url: offered, reason: ROUTE_LINK }, { url: "https://acme.com/app/#/light", reason: ROUTE_LINK }, { url: elsewhere, reason: ROUTE_ELSEWHERE }],
    home,
    short: false,
  };
  assert.deepEqual(tourNotes(tour), [
    `Left out ${skipped.slice(0, 200)}: redirected to a sign-in page.`,
    `Left out ${refusedUrl.slice(0, 200)}: ${PORT}.`,
    "Left out /app/#/light and 1 more: #routes, which the tour does not follow: give one as a page.",
    `Left out ${elsewhere.slice(0, 200)}: a #route, which the tour does not follow.`,
  ]);
  assert.deepEqual(routesNote([{ url: offered, reason: ROUTE_LINK }], { home }), ["Left out a #route longer than 200 characters, which the tour does not follow: give it as a page."]);
  const sitemap = long("https://acme.com/sitemaps/");
  const inner = long("https://cdn.example/sitemap-");
  const said = indexNotes([
    { url: `https://${"a".repeat(240)}.com/robots.txt`, from: "", reason: "at 10.0.0.1, an address of your network" },
    { url: sitemap, from: "robots.txt", reason: PORT },
    { url: inner, from: `the sitemap ${sitemap.slice(0, 200)}`, reason: PORT },
  ]);
  assert.deepEqual(said, [
    `https://${"a".repeat(192)} was not read: at 10.0.0.1, an address of your network.`,
    `The sitemap ${sitemap.slice(0, 200)}, which robots.txt names, was not read: ${PORT}.`,
    `The sitemap ${inner.slice(0, 200)}, which the sitemap ${sitemap.slice(0, 200)} names, was not read: ${PORT}.`,
  ]);
});
