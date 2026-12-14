"use strict";

// The demo command: its options and folder without a browser, then whole
// recordings in a real headless browser with ffmpeg (skipped when either is
// missing) against a small site served from this process. The video is
// checked frame by frame by its colours: what was scrolled to, clicked,
// typed and hidden, and that a click zooms in.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const test = require("node:test");
const { parseDemo, prepareDemoDir, openDemo, makeDemo, routesNote, tourNotes, what, frameAt, stepEntries, pageEntries } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { pickPages, tourSteps, SECTIONS } = require("../skills/easyscreenshotkit/scripts/lib/tour");
const { routeLinks, indexNotes, LONG_LINK, ROUTE_LINK, ROUTE_ELSEWHERE } = require("../skills/easyscreenshotkit/scripts/lib/pick");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { readSteps } = require("../skills/easyscreenshotkit/scripts/lib/steps");
const { findChrome, launch, openTab, closeTab, navigate } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { findFfmpeg, makeGif, startVideo, gifIsWhole, mp4Frames } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { checkBackdrop } = require("../skills/easyscreenshotkit/scripts/lib/compose");
const { pngText } = require("../skills/easyscreenshotkit/scripts/lib/png");
const { readPng, pngOf, serve, near, descendants, relayBrowser, crashingBrowser, runUntilOver, tempProblem, missingOnCi, sh, reachAt, mostParsed, langSite, hostsSite, readsAt } = require("./helpers");
const { noBus, privateBus, fakePortal } = require("./bus");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

const CLI = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
const ffmpeg = findFfmpeg();
// A temp folder the kit starts no browser from skips every test that
// starts one, with the kit's own reason (see helpers.js tempProblem).
const noTemp = tempProblem();
const missing = !findChrome() ? "no Chrome, Chromium, Edge or Brave installed" : !ffmpeg ? "no ffmpeg installed" : noTemp;

const GREEN = [0, 160, 0];
const PURPLE = [120, 0, 200];
const RED = [200, 0, 0];
const ORANGE = [255, 140, 0];
const YELLOW = [250, 220, 0];
const BLUE = [0, 0, 220];
const MAGENTA = [255, 0, 255];
const TEAL = [0, 200, 200];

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
test("a --steps file that is a named pipe waits for its writer, and a stop ends the wait", { skip: (process.platform === "win32" && "no named pipes of that kind on Windows") || (!ffmpeg && "no ffmpeg installed"), timeout: 60_000 }, async () => {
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
    assert.match(summary({ dir, manifest, tour: true }), /\n {2}demo\.yaml {3}the tour as steps: edit it and record again with --steps\n/);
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
    // The frames a run of 0.1.1 left when it was stopped: they go once a
    // run ends well and they are half an hour old.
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
    assert.deepEqual(fs.readdirSync(dir).sort(), ["demo.mp4", "demo.yaml", "keep-me.txt", "steps.json"]);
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

const page = (title, body, style = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{margin:0;font-family:sans-serif}${style}</style></head><body>${body}</body></html>`;

// The home page: a menu, a green hero with a black button that turns it
// purple and a form, a red and an orange section, and floating over it a
// blue cookie bar and a magenta chat bubble.
const HOME = page(
  "Acme | Tools for teams",
  `<header><a href="/">Acme</a><nav><a href="/features">Features</a><a href="/pricing">Pricing</a><a href="/login">Log in</a><a class="fern" href="/app/#/plant/Fern" aria-label=""><i></i></a></nav></header>
  <div class="hero"><h1>Tools for teams</h1><button id="go" aria-label="Go"></button>
  <form action="/thanks"><input id="email" name="email" placeholder="Email"></form></div>
  <section class="fast"><h2>Fast</h2></section>
  <section class="simple"><h2>Simple</h2></section>
  <footer>Acme</footer>
  <div class="cookie">We use cookies</div><div class="chat"></div>
  <script>document.getElementById("go").onclick = () => { document.querySelector(".hero").style.background = "rgb(120,0,200)"; };</script>`,
  `header{height:70px;display:flex;align-items:center;gap:40px;padding:0 40px;font-size:22px;background:#fff}
  nav{display:flex;gap:30px}
  .fern{display:inline-block;width:28px;height:28px;background:rgb(120,0,200)}
  .hero{height:820px;background:rgb(0,160,0);position:relative}
  h1{margin:0;padding:40px;font-size:48px}
  #go{position:absolute;left:200px;top:300px;width:240px;height:80px;background:rgb(0,0,0);border:0}
  form{position:absolute;left:200px;top:500px}
  input{width:400px;height:50px;font-size:24px}
  section{height:900px}
  h2{margin:0;padding:40px}
  .fast{background:rgb(200,0,0)}
  .simple{background:rgb(255,140,0)}
  footer{height:300px;background:rgb(30,30,30)}
  .cookie{position:fixed;left:0;right:0;bottom:0;height:70px;background:rgb(0,0,220);z-index:9}
  .chat{position:fixed;right:24px;bottom:100px;width:60px;height:60px;border-radius:30px;background:rgb(255,0,255);z-index:9}`,
);

const plain = (title, color) => page(`${title} | Acme`, `<header><a href="/">Acme</a> <a href="/features">Features</a> <a href="/pricing">Pricing</a></header><h1>${title}</h1><div style="height:2400px;background:${color}"><h2 style="margin:0;padding-top:900px">More</h2></div>`, "header{height:70px;font-size:22px}");

// A single page app at /app/ with hash routes. Each view asks /api/<view>
// for its data, which comes after 800 ms, or 3 s for the report Today links
// to. Today names no plant; Your plants links to each one. Its menu ends
// with a link with no words to a view whose route is in Cyrillic.
const APP = page(
  "Today | Plants",
  `<nav><a href="#/today">Today</a> <a href="#/plants">Plants</a> <a href="#/light">Light</a> <a class="cacti" href="#/растения" aria-label=""><i></i></a></nav><main id="view"><h1>Loading…</h1><div class="band"></div></main>
  <script>
    const view = document.getElementById("view");
    async function go() {
      const route = (location.hash || "#/today").slice(2);
      view.innerHTML = '<h1>Loading…</h1><div class="band"></div>';
      const data = await (await fetch("/api/" + route)).json();
      if ((location.hash || "#/today").slice(2) !== route) return;
      view.innerHTML = "<h1>" + data.title + "</h1>" + data.body + '<div class="band" style="background:' + data.color + '"></div>';
      document.title = data.title + " | Plants";
    }
    addEventListener("hashchange", go);
    go();
  </script>`,
  "nav{height:60px;display:flex;gap:30px;align-items:center;padding:0 40px;font-size:22px} .cacti{display:inline-block;width:28px;height:28px;background:rgb(0,200,200)} h1{margin:0;height:60px;padding:0 40px} .plants{margin:0;height:60px;padding:0 40px;font-size:22px} .band{height:1600px;background:rgb(240,240,240)}",
);
const APP_VIEWS = {
  today: ["Today", "rgb(0,160,0)", '<p class="plants">Nothing to water today. <a href="#/report">Report</a></p>'],
  report: ["Report", "rgb(250,220,0)", '<p class="plants">Watered 12 times this week</p>', 3_000],
  plants: ["Your plants", "rgb(200,0,0)", '<p class="plants"><a href="#/plant/Fern">Fern</a> <a href="#/plant/Calathea">Calathea</a></p>'],
  light: ["Light check", "rgb(255,140,0)", '<p class="plants">1,850 lux</p>'],
  "plant/Fern": ["Fern", "rgb(120,0,200)", '<p class="plants">Water today</p>'],
  растения: ["Растения", "rgb(0,200,200)", '<p class="plants">Cacti</p>'],
};

// sitemap: the addresses the site's sitemap lists, as paths; it has none
// without.
async function fixture({ sitemap = null, home = null } = {}) {
  const seen = [];
  let origin = "";
  const { server, origin: base } = await serve((req, res) => {
    seen.push(req.url);
    const html = (body) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/sitemap.xml" && sitemap) return res.writeHead(200, { "Content-Type": "application/xml" }).end(`<urlset>${sitemap.map((at) => `<url><loc>${origin}${at}</loc></url>`).join("")}</urlset>`);
    if (url.pathname === "/") return home ? home(res) : html(HOME);
    if (url.pathname === "/features") return html(plain("Features", "rgb(0,200,200)"));
    if (url.pathname === "/pricing") return html(plain("Pricing", "rgb(0,120,255)"));
    if (url.pathname === "/login") return html(plain("Log in", "#eee"));
    // A page whose box moves on every frame, so a demo of it has as many
    // different frames to draw as it has frames.
    if (url.pathname === "/moving") return html(page("Moving | Acme", '<h1>Acme</h1><div class="box" style="width:160px;height:160px;background:rgb(255,80,0)"></div>', "@keyframes slide{from{transform:translateX(0)}to{transform:translateX(640px)}}.box{animation:slide 1s linear infinite}"));
    if (url.pathname === "/nothing") return res.writeHead(204).end();
    if (url.pathname === "/thanks") return html(page("Thanks | Acme", `<h1>Thanks, ${String(url.searchParams.get("email")).replace(/[<>&]/g, "")}</h1><div style="height:1400px"></div>`, "body{background:rgb(250,220,0)}"));
    if (url.pathname === "/app/") return html(APP);
    const view = url.pathname.startsWith("/api/") ? APP_VIEWS[decodeURIComponent(url.pathname.slice(5))] : null;
    if (view) return setTimeout(() => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ title: view[0], color: view[1], body: view[2] })), view[3] || 800);
    res.writeHead(404).end("not found");
  });
  origin = base;
  return { server, origin, seen };
}

// A frame of the video as a PNG, decoded by ffmpeg.
function frameOf(video, t) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ["-v", "error", "-ss", String(t), "-i", video, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"]);
    const chunks = [];
    child.stdout.on("data", (d) => chunks.push(d));
    child.on("close", (code) => (code === 0 ? resolve(readPng(Buffer.concat(chunks))) : reject(new Error(`ffmpeg exited ${code}`))));
  });
}

function probe(video) {
  const ffprobe = path.join(path.dirname(ffmpeg), process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
  const out = spawnSync(fs.existsSync(ffprobe) ? ffprobe : "ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=codec_name,width,height,r_frame_rate,pix_fmt,nb_read_frames", "-of", "json", video], { encoding: "utf8" });
  return JSON.parse(out.stdout).streams[0];
}

const tempDir = () => fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-demo-run-"));
// The page's CSS pixel (x, y) in the video when it is not zoomed: the
// window's content starts at (160, 112), one video pixel per CSS pixel.
const unzoomed = (png, x, y) => png.pixel(160 + x, 112 + y);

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
    assert.deepEqual(routesNote(tour.routes), ["Left out /app/#/plant/Fern, /app/#/today, /app/#/plants, /app/#/light, /app/#/растения, /app/#/report and /app/#/x: #routes, which the tour does not follow: give one with --page."]);
  } finally {
    await chrome.close();
    server.close();
  }
  const route = (view) => ({ url: `https://acme.com/app/#/${view}`, reason: "a #route, which the tour does not follow: give it with --page" });
  assert.deepEqual(routesNote([route("plants")]), ["Left out /app/#/plants: a #route, which the tour does not follow: give it with --page."]);
  assert.deepEqual(
    routesNote(Array.from({ length: 15 }, (_, i) => route(`item/${i + 1}`))),
    [`Left out ${Array.from({ length: 12 }, (_, i) => `/app/#/item/${i + 1}`).join(", ")} and 3 more: #routes, which the tour does not follow: give one with --page.`],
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
  const ROUTE = "a #route, which the tour does not follow: give it with --page";
  const routes = ["http://acme.com:8080/app/#/plants", "https://acme.com:8080/app/#/light", "https://acme.com/app/#/beds", "http://www.acme.com:8080/app/#/%D1%80%D0%B0%D1%81%D1%82%D0%B5%D0%BD%D0%B8%D1%8F"].map((url) => ({ url, reason: ROUTE }));
  const after = ": #routes, which the tour does not follow: give one with --page.";
  assert.deepEqual(routesNote(routes, { home: "http://acme.com:8080/" }), [`Left out /app/#/plants, https://acme.com:8080/app/#/light, https://acme.com/app/#/beds and http://www.acme.com:8080/app/#/растения${after}`]);
  // Where the home page went on to https on that port, a path given with
  // --page goes there too.
  assert.deepEqual(routesNote(routes, { home: "https://acme.com:8080/" }), [`Left out http://acme.com:8080/app/#/plants, /app/#/light, https://acme.com/app/#/beds and http://www.acme.com:8080/app/#/растения${after}`]);
  // On another site than the one given, as of a site given at an alias whose
  // pages all move on to main.example: one at the home page's scheme, host
  // and port is named by its path, which --page reaches through that move,
  // and one at that site's www name by its whole address, which --page
  // refuses as not a page of the site given, in a note of its own without
  // the words to give one with --page.
  const ELSEWHERE = "a #route, which the tour does not follow";
  const moved = ["https://main.example/garden/#/light", "https://www.main.example/garden/#/water", "https://www.main.example/garden/#/soil"].map((url) => ({ url, reason: ELSEWHERE }));
  assert.deepEqual(routesNote(moved, { home: "https://main.example/" }), [
    "Left out /garden/#/light: a #route, which the tour does not follow: give it with --page.",
    "Left out https://www.main.example/garden/#/water and https://www.main.example/garden/#/soil: #routes, which the tour does not follow.",
  ]);
  assert.deepEqual(routesNote(moved.slice(1, 2), { home: "https://main.example/" }), ["Left out https://www.main.example/garden/#/water: a #route, which the tour does not follow."]);
  // One with a user name and a password before its host is on the home
  // page's scheme, host and port all the same, and named by its path.
  assert.deepEqual(routesNote([{ url: "https://ada:x@main.example/garden/#/moss", reason: ELSEWHERE }], { home: "https://main.example/" }), ["Left out /garden/#/moss: a #route, which the tour does not follow: give it with --page."]);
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
  const ROUTE = "a #route, which the tour does not follow: give it with --page";
  const ELSEWHERE = "a #route, which the tour does not follow";
  const views = (at, reason) => Array.from({ length: 200_000 }, (_, i) => ({ url: `${at}app/#/item/${i}`, reason }));
  const first = (at) => Array.from({ length: 12 }, (_, i) => `${at}/app/#/item/${i}`).join(", ");
  const cases = [
    ["http://127.0.0.1:4000/", views("http://127.0.0.1:4000/", ROUTE), `Left out ${first("")} and 199988 more: #routes, which the tour does not follow: give one with --page.`],
    ["https://main.example/", views("https://main.example/", ELSEWHERE), `Left out ${first("")} and 199988 more: #routes, which the tour does not follow: give one with --page.`],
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
    "Left out /app/#/light and 1 more: #routes, which the tour does not follow: give one with --page.",
    `Left out ${elsewhere.slice(0, 200)}: a #route, which the tour does not follow.`,
  ]);
  assert.deepEqual(routesNote([{ url: offered, reason: ROUTE_LINK }], { home }), ["Left out a #route longer than 200 characters, which the tour does not follow: give it with --page."]);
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

// With --lang a tour leaves out a page it picked that is the site's version
// in another language, by what the page says of itself, as a run does
// (EREGRESS-2, see otherLanguage() in pick.js and the run's test in
// shots.test.js): with 0.1.4 a tour of a site in English at the root and in
// Turkish under /tr/ showed the English pages its sitemap listed after the
// Turkish ones of the menu.
test("with --lang a tour leaves out a page it picked that is the site's version in another language", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 240_000 }, async () => {
  const { server, origin } = await langSite();
  // A tour opens a page it picks only while more than four minutes of the
  // run are left.
  setTimeLimit(600_000);
  const chrome = await launch({ lang: "tr", guard: await guardFor(origin) });
  try {
    const tour = await pickPages(chrome, `${origin}/`, { pages: 5, lang: "tr" });
    assert.deepEqual(tour.pages.map((p) => new URL(p.url).pathname).sort(), ["/tr/", "/tr/fiyatlar", "/tr/ozellikler"]);
    const left = tour.skipped.filter((skip) => skip.reason === "another language").map((skip) => new URL(skip.url).pathname);
    for (const path of ["/features", "/pricing", "/customers", "/integrations"]) assert.ok(left.includes(path), `${path}: ${JSON.stringify(tour.skipped)}`);
  } finally {
    await chrome.close();
    server.close();
  }
});

// The same as a run (see the run's test in shots.test.js): with --lang a
// tour counts a page's alternates only where they name an address on its own
// sites, judges a page with none there by its lang, and keeps the pages it
// picks of a site with no version in the language asked for (W44-1 to
// W44-3). Round 44's tour of the first two sites showed /tr/ alone, and of
// the last the home page alone.
test("with --lang a tour counts a page's alternates on its own sites only, judges a page with none there by its lang, and keeps the pages of a site with no version in that language", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 360_000 }, async () => {
  // A tour opens a page it picks only while more than four minutes of the
  // run are left.
  setTimeLimit(600_000);
  const tourOf = async (site, from) => {
    const { server, origin } = await langSite(site);
    const chrome = await launch({ lang: "tr", guard: await guardFor(origin) });
    try {
      const tour = await pickPages(chrome, `${origin}${from}`, { pages: 5, lang: "tr" });
      const left = tour.skipped.filter((skip) => skip.reason === "another language").map((skip) => new URL(skip.url).pathname);
      return { tour, left, paths: tour.pages.map((p) => new URL(p.url).pathname).sort() };
    } finally {
      await chrome.close();
      server.close();
    }
  };
  for (const site of [{ at: "own", lone: true }, { at: "elsewhere" }, { at: "localhost" }, { at: "none" }]) {
    const got = await tourOf(site, "/tr/");
    assert.deepEqual(got.paths, ["/tr/", "/tr/fiyatlar", "/tr/ozellikler"], `${site.at}: ${JSON.stringify(got.tour.skipped)}`);
    for (const path of ["/features", "/pricing", "/customers", "/integrations"]) assert.ok(got.left.includes(path), `${site.at}, ${path}: ${JSON.stringify(got.tour.skipped)}`);
  }
  const absent = await tourOf({ second: "de" }, "/");
  assert.deepEqual(absent.paths, ["/", "/customers", "/features", "/integrations", "/pricing"], JSON.stringify(absent.tour.skipped));
  assert.deepEqual(absent.left.filter((path) => !path.startsWith("/de/")), [], JSON.stringify(absent.tour.skipped));
});

// The same as a run (see the run's test in shots.test.js, and helpers.js
// hostsSite()): a tour of a site with a host for each language, given the
// English host, whose home page sends a browser that asks for Turkish on to
// the Turkish host, picks its pages on the host the home page landed on,
// and leaves out the English page a link there leads to, by its alternates
// (W45-1, W46-3). Round 45's tour showed that English page. Nothing leaves
// the machine (see helpers.js reachAt() and readsAt()).
test("with --lang a tour sent on to the host of the language asked for leaves out a page of the other host that a link there leads to, by its alternates", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 300_000 }, async () => {
  // A tour opens a page it picks only while more than four minutes of the
  // run are left.
  setTimeLimit(600_000);
  const site = await hostsSite();
  const stand = reachAt(site.reach);
  const reads = readsAt(site.names, site.reach);
  try {
    const tour = await withNames(site.names, async () => {
      const chrome = await launch({ lang: "tr", guard: await guardFor(`${site.en}/`) });
      try {
        return await pickPages(chrome, `${site.en}/`, { pages: 5, lang: "tr" });
      } finally {
        await chrome.close();
      }
    });
    assert.deepEqual(tour.pages.map((p) => p.url).sort(), [`${site.tr}/`, `${site.tr}/fiyatlar`, `${site.tr}/ozellikler`], JSON.stringify(tour.skipped));
    assert.deepEqual(tour.skipped.filter((skip) => skip.reason === "another language").map((skip) => skip.url), [`${site.tr}/blog`], JSON.stringify(tour.skipped));
    assert.ok(site.asked.en.includes("/blog") && !site.asked.en.includes("/pricing") && !site.asked.en.includes("/features"), site.asked.en.join(" "));
    assert.ok(reads.read().includes(`${site.en}/sitemap.xml`), reads.read().join(" "));
  } finally {
    reads.restore();
    stand.restore();
    site.close();
  }
});

// A --page the browser cannot open, here one that answers with nothing, is
// left out of the tour with the reason, and the tour goes on: it stopped
// the demo.
test("a tour leaves out a --page that cannot be opened, and goes on, and fails with none of the pages asked for", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 150_000 }, async () => {
  const { server, origin } = await fixture();
  setTimeLimit(50_000);
  const chrome = await launch({ guard: await guardFor(origin) });
  try {
    const tour = await pickPages(chrome, origin, { pages: 2, extra: ["/nothing"] });
    assert.deepEqual(tour.pages.map((p) => p.url.slice(origin.length)), ["/"]);
    assert.equal(tour.skipped.length, 1);
    assert.equal(tour.skipped[0].url, `${origin}/nothing`);
    assert.match(tour.skipped[0].reason, /^could not be opened: net::ERR_[A-Z_]+$/);
    // A tour that has none of the pages the user named to show fails: one
    // that showed the home page and pages it picked itself took the place
    // of an earlier demo. With one of them, it goes on.
    setTimeLimit(120_000);
    await assert.rejects(pickPages(chrome, `${origin}/missing`, { pages: 2 }), { message: `${origin}/missing was asked for but not taken: the page answered 404. No demo was recorded.` });
    await assert.rejects(pickPages(chrome, `${origin}/missing`, { pages: 1, extra: ["/nothing"] }), new RegExp(`^Error: ${origin}/missing was asked for but not taken: the page answered 404\\. ${origin}/nothing was asked for but not taken: could not be opened: net::ERR_[A-Z_]+\\. No demo was recorded\\.$`));
    const one = await pickPages(chrome, `${origin}/missing`, { pages: 2, extra: ["/pricing"] });
    assert.deepEqual(one.pages.map((p) => [p.url.slice(origin.length), p.why]), [["/", "the home page"], ["/pricing", "asked for with --page"]]);
    assert.deepEqual(one.skipped, [{ url: `${origin}/missing`, reason: "the page answered 404" }]);
    // A --page that is a page the tour has already, here the home page, is
    // one of the pages asked for that it shows.
    const same = await pickPages(chrome, `${origin}/missing`, { pages: 2, extra: ["/"] });
    assert.deepEqual(same.pages.map((p) => p.url.slice(origin.length)), ["/"]);
    assert.deepEqual(same.skipped, [{ url: `${origin}/missing`, reason: "the page answered 404" }, { url: `${origin}/`, reason: "the same page as home" }]);
  } finally {
    await chrome.close();
    server.close();
  }
});

// A --page the tour could not take is named once, with why: a #route link
// to it, here in the sitemap, is not listed again with the #route links the
// tour does not follow, whose note says to give one with --page, as it was
// given. One nobody asked for still is.
test("a tour does not list a --page it could not take with the #route links to give with --page", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 120_000 }, async () => {
  const { server, origin } = await fixture({ sitemap: ["/", "/missing/#/gone", "/app/#/x"] });
  setTimeLimit(110_000);
  const chrome = await launch({ guard: await guardFor(origin) });
  try {
    const tour = await pickPages(chrome, origin, { pages: 2, extra: ["/missing/#/gone"] });
    assert.deepEqual(tour.skipped, [{ url: `${origin}/missing/#/gone`, reason: "the page answered 404" }]);
    const routes = tour.routes.map((route) => route.url.slice(origin.length));
    assert.ok(routes.includes("/app/#/x"), routes.join(", "));
    assert.ok(!routes.includes("/missing/#/gone"), routes.join(", "));
  } finally {
    await chrome.close();
    server.close();
  }
});

// A page whose own script keeps it busy once it has loaded. One busy from
// the moment it loads does not answer as the tour opens it to check it, and
// is left out as a page that did not answer, as the screenshots leave it out
// (call 44: it was "too slow to answer (Page.getLayoutMetrics timed out)"). One
// that stops answering a moment later is kept, as the tour's check goes on
// reading it with calls that let a timeout go, and the demo then fails when
// it records it. That one makes the moment certain: it stops answering as
// the check first counts its elements, after its first look at the page
// (see settle() in page.js), and tells the server so first. The kit reads a
// page in a world of its own (see OWN_WORLD in chrome.js), which the page's
// script cannot see, so the test says when: it watches what the check sends
// the tab of that page, and answers a request the page holds open once the
// check first counts the elements, where the page hooked the count itself
// (document.getElementsByTagName) while the kit read pages in their own
// world. The README said a tour left out such a page as the screenshots do.
test("a tour leaves out a --page that does not answer as it opens it, and can keep one that stops answering a moment later, as the README says", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 180_000 }, async () => {
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  assert.match(readme, /is told as "the page did not answer \(its own script may keep it busy\)": where the run cannot do without it, as on the page it starts at, the run fails in words that say so, and in the screenshots a `--page` or a page of the tour is left out with those words, or as left out for time when the run's time ran out as it waited\. A demo's tour leaves out such a page in the same words when the page does not answer as the tour opens it to check it, but can keep one that stops answering a moment later, and the demo then fails in words that say a page of it did not answer when it records it\./);
  const hang = "setTimeout(() => { const s = Date.now(); while (Date.now() - s < 60000); });";
  const busy = (title, script) => page(`${title} | Acme`, `<h1>${title}</h1><div style="height:2400px;background:rgb(0,120,255)"></div><script>${script}</script>`);
  const seen = [];
  // The answer to the late page's request that it holds open, once it has
  // asked: the page stops answering when it gets it.
  let held = null;
  const { server, origin } = await serve((req, res) => {
    seen.push(req.url);
    const html = (body) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
    if (req.url === "/") return html(plain("Tools for teams", "rgb(0,160,0)"));
    if (req.url === "/early") return html(busy("Early", `addEventListener("load", () => { ${hang} });`));
    if (req.url === "/late") return html(busy("Late", `fetch("/late-wait").then((r) => r.text()).then(() => { navigator.sendBeacon("/late-hangs"); ${hang} });`));
    if (req.url === "/late-wait") return void (held = () => res.writeHead(200, { "Content-Type": "text/plain" }).end("now"));
    res.writeHead(404).end("not found");
  });
  setTimeLimit(170_000);
  const chrome = await launch({ guard: await guardFor(origin) });
  // What the check sends the late page's tab: its first count of the
  // page's elements (settle()) lets the page's request be answered.
  const session = chrome.browser.session.bind(chrome.browser);
  chrome.browser.session = (id) => {
    const tab = session(id);
    if (tab.watchedForLate) return tab;
    tab.watchedForLate = true;
    const send = tab.send;
    let late = false;
    tab.send = (method, params = {}, ...rest) => {
      if (method === "Page.navigate") late = /\/late$/.test(String(params.url));
      if (late && held && method === "Runtime.evaluate" && String(params.expression).includes("getElementsByTagName('*')")) {
        held();
        held = null;
      }
      return send.call(tab, method, params, ...rest);
    };
    return tab;
  };
  try {
    const tour = await pickPages(chrome, origin, { pages: 1, extra: ["/early", "/late"] });
    assert.deepEqual(tour.pages.map((p) => [p.url.slice(origin.length), p.why]), [["/", "the home page"], ["/late", "asked for with --page"]]);
    assert.deepEqual(tour.skipped, [{ url: `${origin}/early`, reason: "the page did not answer (its own script may keep it busy)" }]);
    assert.ok(seen.includes("/late-hangs"), seen.join(" "));
  } finally {
    if (held) held();
    await chrome.close();
    server.close();
  }
});

// A link to a #route goes by the query of the page it is on: clicked, a view
// asked for with a query of its own would open on the page's query.
test("a tour clicks to a view by its link only when the view has the query of the page before it", async () => {
  const recorder = {
    viewport: { width: 1600, height: 900 },
    eval: async () => 0,
    locate: async () => ({ left: 10, top: 10, width: 50, height: 20, covered: false, text: "Next", attribute: "#/two" }),
    scrollState: async () => ({ y: 0 }),
  };
  setTimeLimit(300_000);
  const moves = async (pages) => {
    const found = [];
    for await (const step of tourSteps(recorder, pages)) if (step.action === "click" || step.action === "visit") found.push(step.action);
    return found;
  };
  const at = (url) => ({ url: `https://acme.com${url}` });
  assert.deepEqual(await moves([at("/spa/?mode=a#/one"), at("/spa/?mode=a#/two")]), ["visit", "click"]);
  // A link to a page is one at a host and port the run's rule opens for it
  // (see LOCATE), each host as written: at another of this machine's own
  // names on the page's port for a site given at one of them, and on port 80
  // or 443 at the other of 80 and 443, and at the other of its name with
  // www. and without, where the rule opens it; with no rule, at the page's
  // own host and port alone.
  const targets = async (pages, guard) => {
    const found = [];
    for await (const step of tourSteps(recorder, pages, { guard })) if (step.action === "click") found.push(step.target);
    return found;
  };
  assert.deepEqual(await targets([{ url: "http://127.0.0.1:4000/" }, { url: "http://127.0.0.1:4000/pricing" }], await guardFor("http://127.0.0.1:4000/")), [{ href: "http://127.0.0.1:4000/pricing", places: ["127.0.0.1:4000", "localhost:4000"] }]);
  assert.deepEqual(await targets([{ url: "http://localhost:4000/" }, { url: "http://localhost:4000/pricing" }], await guardFor("http://localhost:4000/")), [{ href: "http://localhost:4000/pricing", places: ["localhost:4000", "127.0.0.1:4000", "[::1]:4000"] }]);
  assert.deepEqual(await targets([{ url: "http://localhost/" }, { url: "http://localhost/pricing" }], await guardFor("http://localhost/")), [{ href: "http://localhost/pricing", places: ["localhost:80", "127.0.0.1:80", "[::1]:80"] }]);
  assert.deepEqual(await targets([{ url: "https://93.184.215.14/" }, { url: "https://93.184.215.14/pricing" }], await guardFor("https://93.184.215.14/")), [{ href: "https://93.184.215.14/pricing", places: ["93.184.215.14:443", "93.184.215.14:80"] }]);
  assert.deepEqual(await targets([{ url: "https://93.184.215.14:8443/" }, { url: "https://93.184.215.14:8443/pricing" }], await guardFor("https://93.184.215.14:8443/")), [{ href: "https://93.184.215.14:8443/pricing", places: ["93.184.215.14:8443"] }]);
  // A rule that opens acme.com on port 443 alone, as one for a site of the
  // user's network given by https would, and one that opens it on 80 too,
  // as for a site on the public internet.
  const opens = (places) => ({ refuses: async (raw) => { const url = new URL(raw); return places.includes(`${url.hostname}:${url.port || (url.protocol === "https:" ? "443" : "80")}`) ? "" : "not on the public internet, and not on the host and port given"; } });
  assert.deepEqual(await targets([at("/"), at("/pricing")], opens(["acme.com:443"])), [{ href: "https://acme.com/pricing", places: ["acme.com:443"] }]);
  assert.deepEqual(await targets([at("/"), at("/pricing")], opens(["acme.com:443", "acme.com:80"])), [{ href: "https://acme.com/pricing", places: ["acme.com:443", "acme.com:80"] }]);
  assert.deepEqual(await targets([{ url: "https://www.acme.com/" }, { url: "https://www.acme.com/pricing" }], opens(["www.acme.com:443"])), [{ href: "https://www.acme.com/pricing", places: ["www.acme.com:443"] }]);
  assert.deepEqual(await targets([at("/"), at("/pricing")], opens(["acme.com:443", "www.acme.com:443"])), [{ href: "https://acme.com/pricing", places: ["acme.com:443", "www.acme.com:443"] }]);
  assert.deepEqual(await targets([{ url: "https://www.acme.com/" }, { url: "https://www.acme.com/pricing" }], opens(["www.acme.com:443", "acme.com:443", "acme.com:80"])), [{ href: "https://www.acme.com/pricing", places: ["www.acme.com:443", "acme.com:443", "acme.com:80"] }]);
  // A host with the one dot that can end a name is the host without it, as
  // the rule reads it, its other name with www. and without too.
  assert.deepEqual(await targets([{ url: "http://site.test.:4000/" }, { url: "http://site.test.:4000/pricing" }], { refuses: async () => "" }), [{ href: "http://site.test.:4000/pricing", places: ["site.test:4000"] }]);
  assert.deepEqual(await targets([{ url: "https://acme.com./" }, { url: "https://acme.com./pricing" }], opens(["acme.com:443", "www.acme.com:443"])), [{ href: "https://acme.com./pricing", places: ["acme.com:443", "www.acme.com:443"] }]);
  // Off 80 and 443 a link on another port or at the other name is no link
  // to the page, whatever the rule opens.
  assert.deepEqual(await targets([{ url: "https://acme.com:8443/" }, { url: "https://acme.com:8443/pricing" }], { refuses: async () => "" }), [{ href: "https://acme.com:8443/pricing", places: ["acme.com:8443"] }]);
  assert.deepEqual(await targets([at("/"), at("/pricing")]), [{ href: "https://acme.com/pricing", places: ["acme.com:443"] }]);
  // The rule is asked of every page's link before the first page opens: it
  // can look a name up, and on camera the page would stand still meanwhile.
  const asked = [];
  const tour = tourSteps(recorder, [at("/"), at("/features"), at("/pricing")], { guard: { refuses: async (raw) => (asked.push(raw), "") } });
  assert.equal((await tour.next()).value.action, "visit");
  assert.deepEqual(asked.sort(), ["http://acme.com/features", "http://acme.com/pricing", "http://www.acme.com/features", "http://www.acme.com/pricing", "https://www.acme.com/features", "https://www.acme.com/pricing"]);
  await tour.return();
  assert.deepEqual(await moves([at("/spa/?mode=a#/one"), at("/spa/?mode=b#/two")]), ["visit", "visit"]);
  // A page with no #route is the link's whatever query the page before has.
  assert.deepEqual(await moves([at("/spa/?mode=a#/one"), at("/pricing")]), ["visit", "click"]);
  // The first step opens the site by its name at the home page, and the
  // page the tour starts at by its path and route otherwise: a tour whose
  // home page was left out said it opened the host while it showed a view.
  const first = async (page) => (await tourSteps(recorder, [page]).next()).value.label;
  assert.equal(await first({ ...at("/"), kind: "home" }), "Open acme.com");
  assert.equal(await first({ url: "https://www.acme.com/en/", kind: "home" }), "Open acme.com");
  assert.equal(await first({ ...at("/app/#/plants"), kind: "other" }), "Open /app/#/plants");
  assert.equal(await first({ ...at("/docs/start"), kind: "docs" }), "Open /docs/start");
});

// A tour's click on a link to its next page, whose request the demo stopped
// as it had no answer in 15 s while no page came (see watchDocs() in
// record.js and tourSteps() in tour.js), where the tour's check, which gives
// a page a minute, had that page: the tour visits the page next, as where no
// link to it shows, and goes on with it. Without the visit it went on over
// the page before and scrolled to its parts again, as verify2-37 saw with a
// page that answered 17 s after it was asked for. A click whose page came,
// one whose page came and then had a request of its own stopped, and one
// that led nowhere with nothing stopped, as a link answered 204 does, are
// followed by no visit. So is one whose request is still out as the step
// ends, as when the step's own wait ran out a moment before the stop, and
// not one where only a request sent before the click is still out, as the
// first try of an earlier visit whose end the tab was never told.
test("a tour visits its next page when the demo stopped the request of the click on its link, and only then", async () => {
  setTimeLimit(300_000);
  const recorder = {
    viewport: { width: 1600, height: 900 },
    eval: async () => 0,
    locate: async () => ({ left: 10, top: 10, width: 50, height: 20, covered: false, text: "Pricing", attribute: "/pricing" }),
    scrollState: async () => ({ y: 0 }),
  };
  const home = "https://acme.com/";
  const pricing = "https://acme.com/pricing";
  // What the tour asks for, as the demo runs it: a visit's page comes, and
  // a click ends as clicked() says, by the time the tour goes on.
  const moves = async (clicked) => {
    Object.assign(recorder, { pages: [], stoppedAt: 0, docsOut: new Map([["R0", { sentAt: Date.now() - 60_000 }]]) });
    const found = [];
    for await (const step of tourSteps(recorder, [{ url: home, kind: "home" }, { url: pricing }])) {
      if (step.action === "visit") {
        found.push(`visit ${step.url} ${step.label}`);
        recorder.pages.push({ url: step.url });
      }
      if (step.action === "click") {
        found.push(`click ${step.expect}`);
        clicked();
      }
    }
    return found;
  };
  const opened = [`visit ${home} Open acme.com`, `click ${pricing}`];
  assert.deepEqual(await moves(() => (recorder.stoppedAt = Date.now())), [...opened, `visit ${pricing} Open /pricing`]);
  assert.deepEqual(await moves(() => recorder.pages.push({ url: pricing })), opened);
  assert.deepEqual(await moves(() => (recorder.pages.push({ url: pricing }), (recorder.stoppedAt = Date.now()))), opened);
  assert.deepEqual(await moves(() => {}), opened);
  assert.deepEqual(await moves(() => recorder.docsOut.set("R1", { sentAt: Date.now() })), [...opened, `visit ${pricing} Open /pricing`]);
});

// A tour short of time ended after its first page when less than 150 s
// were left, and left out the address given and each --page without a
// word. Here each step takes as long as a stand-in clock says, and the
// run's time goes down with it: the tour keeps the reserve, leaves out the
// scrolls and then the pages it picked itself so that the ones the user
// named are shown, says which it left out, and fails when it cannot show
// the address given.
test("a tour short of time shows the pages the user named first, says which it left out, and fails without the address given", async () => {
  const recorder = {
    viewport: { width: 1600, height: 900 },
    factor: 1,
    eval: async (expression) => (expression === SECTIONS ? { max: 5000, tops: [{ top: 1000, heading: "Fast" }, { top: 2000, heading: "Simple" }] } : 0),
    locate: async () => null,
    scrollState: async () => ({ y: 0 }),
  };
  const at = (url, flags = {}) => ({ url: `https://acme.com${url}`, kind: "other", ...flags });
  const pages = [at("/", { kind: "home" }), at("/features"), at("/app/#/plants", { asked: true, given: true }), at("/app/#/light", { asked: true })];
  // What each step takes, in ms: a page opens in 5 s, a scroll takes 2 s.
  const costs = { visit: 5_000, click: 5_000, scroll: 2_000 };
  const tour = async (start, { reserve = 15_000 } = {}) => {
    let now = 0;
    let left = start;
    const out = { steps: [], left: [], error: null };
    try {
      setTimeLimit(left);
      for await (const step of tourSteps(recorder, pages, { reserve, left: out.left, clock: () => now })) {
        out.steps.push(step.action === "wait" ? `wait ${step.seconds}` : `${step.action} ${step.url || (step.target && step.target.href) || step.to}`.replace("https://acme.com", ""));
        const ms = costs[step.action] || step.seconds * 1000;
        now += ms;
        left -= ms;
        setTimeLimit(left);
      }
    } catch (err) {
      out.error = err.message;
    } finally {
      setTimeLimit(120_000);
    }
    return out;
  };
  // Time for all of it: every page with its scrolls, in the tour's order.
  const plenty = await tour(300_000);
  assert.equal(plenty.error, null);
  assert.deepEqual(plenty.steps.filter((s) => /^(visit|scroll)/.test(s)), ["visit /", "scroll 992", "scroll 1992", "visit /features", "scroll 992", "scroll 1992", "visit /app/#/plants", "scroll 992", "scroll 1992", "visit /app/#/light", "scroll 992", "scroll 1992"]);
  assert.deepEqual(plenty.left, []);
  // 40 s with 15 kept: no scrolls where the pages named after them would
  // not fit, the features page the tour picked itself left out, the address
  // given and the --page shown.
  const short = await tour(40_000);
  assert.equal(short.error, null);
  assert.deepEqual(short.steps.filter((s) => /^(visit|scroll)/.test(s)), ["visit /", "visit /app/#/plants", "visit /app/#/light", "scroll 992", "scroll 1992"]);
  assert.deepEqual(short.left, [{ url: "https://acme.com/features", reason: "time ran out; give more with --timeout" }]);
  // Each page it shows stays up for its wait.
  assert.deepEqual(short.steps.slice(0, 4), ["visit /", "wait 1.6", "visit /app/#/plants", "wait 1.1"]);
  // 22 s: no room for the address given after the home page. The demo
  // fails, as it would show none of what was asked for.
  const none = await tour(22_000);
  assert.equal(none.error, "time ran out while recording; give more with --timeout");
  assert.deepEqual(none.steps, ["visit /", "wait 1.6"]);
  // With less than the reserve before it starts, nothing.
  const late = await tour(10_000);
  assert.equal(late.error, "time ran out while recording; give more with --timeout");
  assert.deepEqual(late.steps, []);
  // A tour that has shown the address given leaves out a --page it has no
  // time for, and says so.
  const tail = await tour(31_000);
  assert.equal(tail.error, null);
  assert.deepEqual(tail.steps.filter((s) => /^visit/.test(s)), ["visit /", "visit /app/#/plants"]);
  assert.deepEqual(tail.left, [{ url: "https://acme.com/features", reason: "time ran out; give more with --timeout" }, { url: "https://acme.com/app/#/light", reason: "time ran out; give more with --timeout" }]);
});

// What SECTIONS hands over becomes the tour's stops, held here to the
// bounds it keeps in the page (see heldTops() in tour.js): the scroll's
// length and each top a number, 200 tops at most, each heading 80
// characters at most. The recorder stands in for one whose page answered as
// a world of the page's own could: a top or a length that is no number
// counts as 0, so a page with no length to scroll gets no stop.
test("the tour's stops are made of the sections read as they were held to their bounds", async () => {
  setTimeLimit(300_000);
  const stopsOf = async (sections) => {
    const recorder = { viewport: { width: 1600, height: 900 }, factor: 1, eval: async (expression) => (expression === SECTIONS ? sections : 0), locate: async () => null, scrollState: async () => ({ y: 0 }) };
    const steps = [];
    for await (const step of tourSteps(recorder, [{ url: "https://acme.com/", kind: "home" }], { reserve: 0, clock: () => 0 })) steps.push(step);
    return steps.filter((step) => step.action === "scroll").map((step) => [step.to, step.label]);
  };
  const tops = [{ top: 1000, heading: `Fast ${"f".repeat(1_000_000)}` }, { top: "1500", heading: "Text" }, { top: 2000, heading: 7 }, { top: 2100, heading: "Simple" }];
  assert.deepEqual(await stopsOf({ max: 5000, tops }), [
    [992, `Scroll to "Fast ${"f".repeat(35)}…"`],
    [2092, `Scroll to "Simple"`],
  ]);
  assert.deepEqual(await stopsOf({ max: "5000", tops }), []);
  assert.deepEqual(await stopsOf({ max: 5000, tops: [...Array.from({ length: 200 }, () => ({ top: 10, heading: "Top" })), ...tops] }), [
    [810, "Scroll down"],
    [1620, "Scroll down"],
  ]);
  assert.deepEqual(await stopsOf("x".repeat(1_000)), []);
  setTimeLimit(120_000);
});

// A home page the tour chose to open by itself is left out when it cannot
// be taken and the address given is another page: a project site's root is
// often a 404. It stopped the demo, with --pages 1 too. What stops a demo is
// the address the user gave.
const HOME_LOST = [
  ["the page answered 404", (res) => res.writeHead(404).end("not found")],
  ["a bot check instead of the page", (res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Just a moment...", "<p>Checking your browser.</p>", ""))],
  [/^could not be opened: net::ERR_[A-Z_]+$/, (res) => res.socket.destroy()],
  ["a file to download instead of a page", (res) => res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="x.bin"' }).end("x")],
];

test("a tour starts at the address given when the home page cannot be taken, and says what it answered", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 200_000 }, async () => {
  setTimeLimit(180_000);
  const chrome = await launch();
  try {
    for (const [reason, home] of HOME_LOST) {
      const { server, origin } = await fixture({ home });
      chrome.guard = await guardFor(`${origin}/app/#/plants`);
      try {
        const tour = await pickPages(chrome, `${origin}/app/#/plants`, { pages: 2 });
        assert.deepEqual(tour.pages.map((p) => [p.url.slice(origin.length), p.why]), [["/app/#/plants", "the address given"]], String(reason));
        assert.equal(tour.skipped.length, 1);
        assert.equal(tour.skipped[0].url, `${origin}/`);
        assert.match(tour.skipped[0].reason, typeof reason === "string" ? new RegExp(`^${reason}$`) : reason);
      } finally {
        server.close();
      }
    }
    // A deeper page that is the address given, and the pages found on it.
    // Every page links to the home page, which is not opened again.
    const deep = await fixture({ home: HOME_LOST[0][1] });
    // A tour looks for pages while four minutes of the run are left.
    setTimeLimit(300_000);
    chrome.guard = await guardFor(`${deep.origin}/features`);
    try {
      const tour = await pickPages(chrome, `${deep.origin}/features`, { pages: 3 });
      assert.deepEqual(tour.pages.map((p) => [p.url.slice(deep.origin.length), p.kind, p.why]), [["/features", "product", "the address given"], ["/pricing", "pricing", 'menu link "Pricing"']]);
      assert.deepEqual(tour.skipped, [{ url: `${deep.origin}/`, reason: "the page answered 404" }]);
      assert.equal(deep.seen.filter((url) => url === "/").length, 1, deep.seen.join(" "));
    } finally {
      deep.server.close();
    }
    // An address given that is the home page, or that cannot be taken
    // either, still stops the demo.
    const { server, origin } = await fixture({ home: HOME_LOST[0][1] });
    chrome.guard = await guardFor(origin);
    try {
      await assert.rejects(pickPages(chrome, origin, { pages: 2 }), new RegExp(`^Error: ${origin}/ answered 404, so no demo was recorded\\.$`));
      await assert.rejects(pickPages(chrome, `${origin}/nowhere/#/x`, { pages: 2 }), new RegExp(`^Error: ${origin}/nowhere/#/x answered 404, so no demo was recorded\\.$`));
    } finally {
      server.close();
    }
  } finally {
    await chrome.close();
  }
});

// A tour whose home page names a version in another language that answers
// an error or cannot be opened starts at the home page, with a note, where
// the demo failed over it.
test("a tour whose home page names a version in another language that answers an error or cannot be opened takes the home page, with a note", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 200_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") {
      const head = '<link rel="alternate" hreflang="es" href="/es/"><link rel="alternate" hreflang="fr" href="/fr/">';
      return res.writeHead(200, html).end(page("Acme | Tools for teams", '<header><a href="/pricing">Pricing</a></header><h1>Acme</h1><div style="height:1400px;background:rgb(0,160,0)"></div>').replace("</head>", `${head}</head>`));
    }
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", '<header><a href="/">Acme</a></header><h1>Pricing</h1><div style="height:1400px;background:rgb(200,0,0)"></div>'));
    if (req.url === "/fr/") return req.socket.destroy();
    res.writeHead(404).end("not found");
  });
  const chrome = await launch({ guard: await guardFor(`${origin}/`) });
  try {
    for (const [lang, why] of [["es", /^the page answered 404$/], ["fr", /^could not be opened: net::ERR_[A-Z_]+$/]]) {
      // A tour looks for pages while four minutes of the run are left.
      setTimeLimit(300_000);
      const tour = await pickPages(chrome, `${origin}/`, { pages: 2, lang });
      assert.deepEqual(tour.pages.map((p) => [p.url, p.why]), [[`${origin}/`, "the home page"], [`${origin}/pricing`, 'menu link "Pricing"']], lang);
      const prefix = `The home page names its ${lang} version at ${origin}/${lang}/, which was left out (`;
      const suffix = `), and the home page was taken with ${lang} as the browser's language.`;
      const note = tour.notes.find((text) => text.startsWith(prefix) && text.endsWith(suffix));
      assert.ok(note, `${lang}\n${tour.notes.join("\n")}`);
      assert.match(note.slice(prefix.length, -suffix.length), why, lang);
      assert.deepEqual(tour.skipped, [], lang);
    }
  } finally {
    await chrome.close();
    server.close();
  }
});

// A view that draws late with no request of its own would come in on its
// loading screen: it is recorded once it no longer shows one.
test("a recording of a #route view waits while it shows a loading sign", { skip: missing, timeout: 200_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/timed/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Timed", '<nav><a href="#/one">One</a></nav><h1 id="h">Loading…</h1><div id="band" style="height:800px"></div><script>setTimeout(() => { document.getElementById("h").textContent = "Drawn"; document.getElementById("band").style.background = "rgb(0,160,0)"; document.documentElement.style.background = "rgb(0,160,0)"; }, 8000);</script>', ""));
  });
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /timed/#/one\n  - wait: 0.3\n");
  try {
    await makeDemo(origin, { dir: path.join(root, "out"), steps, gif: false, timeLimit: 150_000 });
    const poster = readPng(path.join(root, "out", "poster.png"));
    assert.ok(near(unzoomed(poster, 800, 500), GREEN), `the first frame: ${unzoomed(poster, 800, 500)}`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a demo of a #route view on a site whose root is a 404, with --pages 1", { skip: missing, timeout: 240_000 }, async () => {
  const { server, origin } = await fixture({ home: HOME_LOST[0][1] });
  const root = tempDir();
  try {
    const { manifest } = await makeDemo(`${origin}/app/#/plants`, { dir: path.join(root, "demo"), pages: 1, gif: false, timeLimit: 200_000 });
    assert.deepEqual(manifest.pages.map((p) => [p.url.slice(origin.length), p.why]), [["/app/#/plants", "the address given"]]);
    assert.deepEqual(manifest.notes.filter((note) => !/slow motion/.test(note)), [`Left out ${origin}/: the page answered 404.`]);
    assert.equal(manifest.site, "Plants");
    assert.deepEqual(fs.readdirSync(path.join(root, "demo")).sort(), ["demo.mp4", "demo.yaml", "poster.png", "steps.json"]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Every file and folder under dir, with each file's bytes, hidden ones too.
function snapshot(dir) {
  const out = {};
  const walk = (at, rel) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out[`${name}/`] = "";
        walk(path.join(at, entry.name), name);
      } else out[name] = fs.readFileSync(path.join(at, entry.name)).toString("base64");
    }
  };
  if (fs.existsSync(dir)) walk(dir, "");
  return out;
}

// The profiles of the browsers a process has started, from /proc: Linux
// only, none elsewhere. Chrome writes its arguments back as one line.
function profilesOf(pid) {
  try {
    const kids = fs.readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(/\s+/).filter(Boolean);
    return kids.flatMap((kid) => {
      try {
        // Chrome writes its arguments as one line, joined by spaces, and a
        // profile's path can hold a space: it ends where the next switch
        // starts, or at a NUL.
        return [...fs.readFileSync(`/proc/${kid}/cmdline`, "utf8").matchAll(/--user-data-dir=(.+?)(?=\0| --|$)/g)].map((m) => m[1]);
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

// The folder a browser keeps its single-instance lock in, in the temp
// folder, from the link its profile holds: "" when there is none (Windows).
function lockOf(profile) {
  try {
    return path.dirname(fs.readlinkSync(path.join(profile, "SingletonSocket")));
  } catch {
    return "";
  }
}

test("a demo that fails or is stopped leaves an earlier demo as it was and adds nothing", { skip: missing, timeout: 600_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "demo");
  const good = path.join(root, "good.yaml");
  const bad = path.join(root, "bad.yaml");
  fs.writeFileSync(good, "steps:\n  - visit: /\n  - wait: 0.6\n  - scroll: { to: \"text=Simple\" }\n  - wait: 0.6\n");
  fs.writeFileSync(bad, "steps:\n  - visit: /\n  - click: 'text=Not on this page'\n");
  try {
    await makeDemo(origin, { dir, steps: good, timeLimit: 200_000 });
    const before = snapshot(dir);
    assert.deepEqual(Object.keys(before).sort(), ["demo.gif", "demo.mp4", "poster.png", "steps.json"]);

    // A step that points at nothing.
    await assert.rejects(makeDemo(origin, { dir, steps: bad, gif: false, timeLimit: 100_000 }), /step 2 \(click\): nothing on the page matches/);
    assert.deepEqual(snapshot(dir), before);

    // An ffmpeg that exits with 0 and leaves a GIF cut short, as ffmpeg 4
    // does on a full disk.
    const cutting = path.join(root, "ffmpeg-that-cuts");
    fs.writeFileSync(cutting, `#!${process.execPath}\nconst { spawnSync } = require("child_process");\nconst fs = require("fs");\nconst args = process.argv.slice(2);\nconst done = spawnSync(${JSON.stringify(ffmpeg)}, args, { stdio: "inherit" });\nconst last = args[args.length - 1];\nif (last.endsWith(".gif")) fs.truncateSync(last, fs.statSync(last).size - 99);\nprocess.exit(done.status);\n`, { mode: 0o755 });
    const realFfmpeg = process.env.FFMPEG_PATH;
    process.env.FFMPEG_PATH = cutting;
    try {
      await assert.rejects(makeDemo(origin, { dir, steps: good, timeLimit: 100_000 }), /ffmpeg could not write demo\.gif: the file came out cut short/);
    } finally {
      if (realFfmpeg === undefined) delete process.env.FFMPEG_PATH;
      else process.env.FFMPEG_PATH = realFfmpeg;
    }
    assert.deepEqual(snapshot(dir), before);

    // A poster that reached the disk cut short does not take the place of
    // the earlier one.
    const write = fs.writeFileSync;
    fs.writeFileSync = (file, data, ...rest) => write(file, /poster\.png$/.test(String(file)) ? data.subarray(0, data.length - 7) : data, ...rest);
    try {
      await assert.rejects(makeDemo(origin, { dir, steps: good, gif: false, timeLimit: 100_000 }), /^Error: poster\.png came out cut short \(the disk, or your disk quota, may be full\), so no demo was saved\.$/);
    } finally {
      fs.writeFileSync = write;
    }
    assert.deepEqual(snapshot(dir), before);

    // Stopped with SIGTERM to its whole process group while the video is
    // drawn, as a supervisor stops a job: the partial demo.mp4, the frames
    // and the browser's profile go, and it ends by the same signal.
    const child = spawn(process.execPath, [CLI, "demo", origin, "--steps", good, "--out", dir], { detached: true });
    let stderr = "";
    let profiles = [];
    let locks = [];
    child.stderr.on("data", (d) => {
      const first = !/^Drawing /m.test(stderr);
      stderr += d;
      if (first && /^Drawing /m.test(stderr)) {
        profiles = profilesOf(child.pid);
        locks = profiles.map(lockOf).filter(Boolean);
        process.kill(-child.pid, "SIGTERM");
      }
    });
    const how = await new Promise((resolve) => child.on("close", (status, signal) => resolve(signal || status)));
    assert.equal(how, "SIGTERM", stderr);
    assert.match(stderr, /easyscreenshotkit demo: stopped\. .*demo is as it was before this run\./);
    if (process.platform === "linux") assert.deepEqual([profiles.length, locks.length], [1, 1], stderr);
    for (const left of [...profiles, ...locks]) assert.equal(fs.existsSync(left), false, left);
    assert.deepEqual(snapshot(dir), before);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The recording browser killed, or the page's own process killed as the
// system kills one for its memory, while a step waits: no frame comes after
// that. A demo went on, wrote a video of the page standing still (a steps
// file) or cut the tour short (a tour), and replaced the earlier demo.
test("a demo whose browser ends or whose tab crashes in the middle of it fails, and leaves an earlier demo as it was", { skip: missing || (process.platform !== "linux" && "the browser's processes are read from /proc"), timeout: 500_000 }, async () => {
  const { server, origin, seen } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "demo");
  const steps = path.join(root, "wait.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 6\n");
  const moving = path.join(root, "moving.yaml");
  fs.writeFileSync(moving, "steps:\n  - visit: /moving\n  - wait: 6\n");
  const browser = /The browser ended in the middle of the demo \(it crashed, or was killed\), so no demo was saved\./;
  const tab = /The browser's tab crashed in the middle of the demo, so no demo was saved\./;
  const tabOrBrowser = new RegExp(`(?:${tab.source})|(?:${browser.source})`);
  const renderers = (all) => all.filter(({ args }) => /--type=renderer/.test(args));
  // Whether the site has answered the home page since the case began: a
  // tab's page killed while the browser still waited for that answer ends
  // the navigation in the browser's words, net::ERR_ABORTED, as a busy
  // machine had it do, and there is no page to crash yet.
  let homeBefore = 0;
  const homeServed = () => seen.filter((at) => at === "/").length > homeBefore;
  // ready: what has to be running before the kill is timed, as a tab that
  // is not there yet cannot crash. delay: from then.
  const cases = [
    // A steps file, the browser killed in its long wait.
    { args: ["--steps", steps], line: /^02 Wait 6 s$/m, delay: 1_000, kill: (all) => all.filter(({ args }) => /--user-data-dir/.test(args) && !/--type=/.test(args)), told: browser },
    // A steps file, the tab's renderer killed in its long wait.
    { args: ["--steps", steps], line: /^02 Wait 6 s$/m, delay: 1_000, kill: (all) => all.filter(({ args }) => /--type=renderer/.test(args)), told: tab },
    // A tour, the browser killed in the wait on its first page: the tour
    // then read no sections and no link, and ended there.
    { args: ["--pages", "1"], line: /^02 Wait 1\.6 s$/m, delay: 300, kill: (all) => all.filter(({ args }) => /--user-data-dir/.test(args) && !/--type=/.test(args)), told: browser },
    // The browser that draws the frames, killed as it starts.
    { args: ["--steps", steps], line: /^Drawing \d+ frames/m, delay: 50, kill: (all) => all.filter(({ args }) => /--user-data-dir/.test(args) && !/--type=/.test(args)), told: browser },
    // The tab that reads the home page for the tour, its page killed: the
    // browser's first page and this tab's.
    { args: ["--pages", "2"], line: /^Opening http/m, ready: (all) => homeServed() && renderers(all).length >= 2, delay: 300, kill: renderers, told: tab },
    // The tabs that draw the frames, their pages killed once the first of
    // them has a process of its own, which comes after the line: a browser
    // has renderers before it opens a tab, so a count of them alone had the
    // kill land whatever the frames page did. A page of the kit's own whose
    // process ends as it loads is a tab that crashed too (see navigate() in
    // chrome.js), so the case holds wherever the kill lands. The browser
    // itself can end after every page's process of it is killed: of 600
    // runs of the case alone, six at once on four cores, Chrome 155 ended
    // with SIGSEGV after the tab had crashed in two, and the demo said the
    // browser ended, which was true, where the case took the tab's words
    // alone.
    // The page moves on every frame, so the drawing lasts seconds and the
    // kill 300 ms in lands inside it: of a still page, GitHub's runners drew
    // the 180 frames before it and made the demo, and a kill at once could
    // land as the tab opened its window.
    { args: ["--steps", moving], line: /^Drawing \d+ frames/m, ready: (all, before) => renderers(all).length > before, delay: 300, kill: renderers, told: tabOrBrowser },
  ];
  try {
    await makeDemo(origin, { dir, steps, gif: false, timeLimit: 200_000 });
    const before = snapshot(dir);
    for (const [i, { args, line, ready, delay, kill, told }] of cases.entries()) {
      homeBefore = seen.filter((at) => at === "/").length;
      const child = spawn(process.execPath, [CLI, "demo", origin, ...args, "--no-gif", "--out", dir]);
      let stderr = "";
      let killed = [];
      let profiles = [];
      let sent = false;
      child.stderr.on("data", (d) => {
        stderr += d;
        if (!sent && line.test(stderr)) {
          sent = true;
          const act = () => {
            const all = descendants(child.pid);
            profiles = [...new Set(all.flatMap(({ args }) => [...args.matchAll(/--user-data-dir=(.+?)(?=\0| --|$)/g)].map((m) => m[1])))];
            killed = kill(all);
            for (const { pid } of killed) process.kill(pid, "SIGKILL");
          };
          // The renderers there as the line came.
          const before = renderers(descendants(child.pid)).length;
          const whenReady = () => {
            if (child.exitCode !== null) return;
            if (!ready || ready(descendants(child.pid), before)) setTimeout(act, delay);
            else setTimeout(whenReady, 30);
          };
          whenReady();
        }
      });
      const status = await new Promise((resolve) => child.on("close", resolve));
      assert.ok(killed.length >= 1, `case ${i}: something to kill\n${stderr}`);
      assert.equal(status, 1, `case ${i}\n${stderr}`);
      assert.match(stderr, told, `case ${i}`);
      assert.deepEqual(snapshot(dir), before, `case ${i}`);
      // Its helpers go on for a moment after a browser is killed, and made
      // the profile again after it was removed.
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      assert.ok(profiles.length >= 1, `case ${i}: a profile to look for`);
      for (const profile of profiles) assert.equal(fs.existsSync(profile), false, `case ${i}: ${profile}`);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The tab that draws the frames crashed while its browser goes on: the
// demo says the tab crashed, which is what happened, fails, and leaves an
// earlier demo as it was. Case 5 of the test before kills every page's
// process of the browser that draws the frames, after which the browser
// itself can end, so it takes either message; here the browser stays, and
// a demo that took it for one that ended said so all the same. The browser
// sits behind a relay that has it crash the frames page as the demo takes
// its first frame, and tells the demo of it as Chrome 157 does (see
// helpers.js crashingBrowser()): the frame answered "Unable to capture
// screenshot" before the page's crash was said, and the demo ended in those
// words.
test("a demo whose tab that draws its frames crashes while its browser goes on says the tab crashed, and leaves an earlier demo as it was", { skip: missing || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 200_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "demo");
  const steps = path.join(root, "short.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 2\n");
  const relay = crashingBrowser(root, findChrome(), { page: "/compose\\.html$" });
  try {
    await makeDemo(origin, { dir, steps, gif: false, timeLimit: 150_000 });
    const before = snapshot(dir);
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", origin, "--steps", steps, "--no-gif", "--out", dir], { env: { ...process.env, CHROME_PATH: relay.browser } });
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.deepEqual(relay.crashed(), ["Page.crash", "Inspector.targetCrashed"], run.stderr);
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /^easyscreenshotkit demo: The browser's tab crashed in the middle of the demo, so no demo was saved\.$/m);
    assert.deepEqual(snapshot(dir), before);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The recording tab crashed while the demo waited for the load event of a
// page a click opened, which a picture that never answers held: the step
// ends within 2 s of the crash and the demo fails in the words for a
// crashed tab, where with 0.1.4 it waited out that wait's 20 s first, 17 s
// past the crash on Chrome 155 (see waitForLoad() in record.js). The browser
// sits behind a relay that has it crash that page 3 s after it came (see
// helpers.js crashingBrowser()); the demo's first ask of the browser after
// the crash, to close its tab, says when the step ended, as the relay's own
// end holds the demo's exit some seconds more.
test("a demo whose tab crashes while it waits for a page a click opened to load fails at once, in the words for a crashed tab", { skip: missing || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 120_000 }, async () => {
  const held = [];
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const doc = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(doc("Home", '<h1>Home</h1><p><a id="go" href="/r1" style="font-size:40px">Go</a></p>'));
    if (req.url === "/r1") return res.writeHead(200, html).end(doc("R1", '<h1>R1</h1><img src="/hang" width="10" height="10">'));
    if (req.url === "/hang") return void held.push(res);
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const dir = path.join(root, "demo");
  const steps = path.join(root, "click.yaml");
  fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "#go"\n    zoom: false\n  - wait: 1\n');
  const relay = crashingBrowser(root, findChrome(), { committed: "/r1$", delayMs: 3_000 });
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", origin, "--steps", steps, "--no-gif", "--out", dir], { env: { ...process.env, CHROME_PATH: relay.browser } });
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    const { crashed, closed } = relay.times();
    assert.deepEqual(relay.crashed(), ["Page.crash", "Inspector.targetCrashed"], run.stderr);
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /^easyscreenshotkit demo: The browser's tab crashed in the middle of the demo, so no demo was saved\.$/m);
    // The demo let its tab go 9 ms after the crash here (a load of about 20),
    // so 2 s holds on a machine many times slower, where 0.1.4 ran out its
    // time first, 10 to 24 s after the crash.
    assert.ok(crashed && closed && closed - crashed < 2_000, `the demo let its tab go ${closed - crashed} ms after the crash\n${run.stderr}`);
    assert.equal(fs.existsSync(path.join(dir, "demo.mp4")), false, run.stderr);
  } finally {
    for (const res of held) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The browser that draws the frames stopped as it starts drawing, as one
// that hangs stops answering, whatever call the stop lands in, the opening
// of a window included: the demo fails within half a minute or so, says
// why, ends the browser and leaves an earlier demo as it was.
test("a demo whose browser stops answering as it draws the frames fails, and leaves an earlier demo as it was", { skip: missing || (process.platform !== "linux" && "the browser's processes are read from /proc"), timeout: 300_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "demo");
  const steps = path.join(root, "short.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 2\n");
  let stopped = [];
  const gone = async (pid) => {
    for (let i = 0; i < 30; i++) {
      try {
        process.kill(pid, 0);
      } catch {
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
  };
  try {
    await makeDemo(origin, { dir, steps, gif: false, timeLimit: 200_000 });
    const before = snapshot(dir);
    for (const delay of [50, 600]) {
      const child = spawn(process.execPath, [CLI, "demo", origin, "--steps", steps, "--no-gif", "--out", dir]);
      let stderr = "";
      let sent = 0;
      child.stderr.on("data", (d) => {
        stderr += d;
        if (sent || !/^Drawing \d+ frames/m.test(stderr)) return;
        sent = -1;
        setTimeout(() => {
          stopped = descendants(child.pid).filter(({ args }) => /--user-data-dir/.test(args) && !/--type=/.test(args));
          for (const { pid } of stopped) process.kill(pid, "SIGSTOP");
          sent = Date.now();
        }, delay);
      });
      const status = await new Promise((resolve) => child.on("close", resolve));
      const seconds = (Date.now() - sent) / 1000;
      assert.equal(stopped.length, 1, `${delay} ms: the drawing browser to stop\n${stderr}`);
      assert.equal(status, 1, `${delay} ms\n${stderr}`);
      assert.match(stderr, /^easyscreenshotkit demo: The browser stopped answering in the middle of the demo, so no demo was saved\. The machine may be too busy: try again\.$/m);
      // The kit's own 15 s that a call waits and 10 s for the browser's version:
      // 26.0 s here (a load of about 20), and 45 s leaves the rest to a slower
      // machine.
      assert.ok(seconds < 45, `${delay} ms: ${seconds} s after the stop`);
      assert.deepEqual(snapshot(dir), before, `${delay} ms`);
      for (const { pid } of stopped) assert.ok(await gone(pid), `${delay} ms: the browser is still there`);
      stopped = [];
    }
  } finally {
    // A browser the demo left stopped is ended here.
    for (const { pid } of stopped) {
      for (const signal of ["SIGCONT", "SIGKILL"]) {
        try {
          process.kill(pid, signal);
        } catch {
          // Gone.
        }
      }
    }
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A step that clicks a link to a file served as an attachment. Chrome on
// Linux saves a download in the Downloads folder of the home it runs with;
// the demo's browser saves nothing, there or anywhere else.
test("a click on a download link saves no file", { skip: missing || (process.platform !== "linux" && "Chrome reads where it saves a download from HOME on Linux only"), timeout: 300_000 }, async () => {
  const seen = [];
  const { server, origin } = await serve((req, res) => {
    seen.push(req.url);
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Get it | Acme", '<h1>Get it</h1><p style="font-size:32px;padding:0 40px"><a href="/file.bin">Get the file</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    if (req.url === "/file.bin") return res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="from-the-site.txt"' }).end("written by the site\n");
    if (req.url === "/get") return res.writeHead(302, { Location: "/file.bin" }).end();
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const steps = path.join(root, "get.yaml");
  fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Get the file"\n    zoom: false\n  - wait: 1\n');
  const env = { ...process.env, HOME: home };
  delete env.XDG_CONFIG_HOME;
  delete env.XDG_DOWNLOAD_DIR;
  // Every file under root that the site sent, by its name or its bytes.
  const fromTheSite = () => {
    const found = [];
    const walk = (at) => {
      for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
        const file = path.join(at, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (entry.isFile() && (/from-the-site|\.crdownload$/.test(entry.name) || fs.readFileSync(file, "utf8") === "written by the site\n")) found.push(path.relative(root, file));
      }
    };
    walk(root);
    return found;
  };
  try {
    const child = spawn(process.execPath, [CLI, "demo", origin, "--steps", steps, "--out", path.join(root, "demo"), "--no-gif"], { env });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    const status = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(status, 0, stderr);
    assert.ok(seen.includes("/file.bin"), "the click sent the browser to the file");
    assert.deepEqual(fromTheSite(), []);
    assert.deepEqual(fs.readdirSync(path.join(root, "demo")).sort(), ["demo.mp4", "poster.png", "steps.json"]);
    const { notes } = JSON.parse(fs.readFileSync(path.join(root, "demo", "steps.json"), "utf8"));
    assert.deepEqual(notes.filter((note) => /download/.test(note)), [`The page started a download of ${origin}/file.bin, which the browser refused: no file was saved.`]);

    // An address that answers with a file is no page to record: a tour
    // leaves it out and says so, and a visit step to one stops the demo,
    // with the demo before it as it was.
    const dir = path.join(root, "demo");
    const before = snapshot(dir);
    const run = (args) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [CLI, "demo", ...args], { env });
        let err = "";
        child.stderr.on("data", (d) => (err += d));
        child.on("close", (code) => resolve({ code, err }));
      });
    const visit = path.join(root, "visit.yaml");
    fs.writeFileSync(visit, "steps:\n  - visit: /\n  - visit: /get\n");
    const refused = await run([origin, "--steps", visit, "--out", dir, "--no-gif"]);
    assert.equal(refused.code, 1, refused.err);
    assert.match(refused.err, /^easyscreenshotkit demo: step 2 \(visit\): Could not open .*\/get: it answers with a file to download instead of a page\.$/m);
    assert.deepEqual(snapshot(dir), before);
    const tour = await run([origin, "--pages", "2", "--page", "/get", "--no-gif", "--out", path.join(root, "tour")]);
    assert.equal(tour.code, 0, tour.err);
    const toured = JSON.parse(fs.readFileSync(path.join(root, "tour", "steps.json"), "utf8"));
    assert.ok(toured.notes.includes(`Left out ${origin}/get: a file to download instead of a page.`), toured.notes.join("\n"));
    assert.deepEqual(fromTheSite(), []);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo's command line run with the machine's programs and the desktop cut
// off: stand-ins on PATH for the programs the browser hands an address of
// another kind to, and for xdg-settings and xdg-mime, which it asks first
// which program opens one, each writing down that it was started; a session
// bus of the test's own with a stand-in for the desktop's portal that
// writes down what it is asked to open (see bus.js), or one where nothing
// listens, never the user's own, which a program given no bus can find in
// XDG_RUNTIME_DIR; and no display. Resolves to { demo(args): the run's
// status, stdout and stderr; node(args): the same for node with args, as a
// script of the test's own; started(): what the stand-ins wrote; opened:
// what the portal was asked; close() }.
async function cutOff(root) {
  const dir = path.join(root, "handlers");
  fs.mkdirSync(dir);
  const log = path.join(root, "started.log");
  for (const name of ["xdg-open", "xdg-email", "x-www-browser", "www-browser", "sensible-browser", "xdg-settings", "xdg-mime", "gio", "kde-open", "gnome-open", "exo-open"]) fs.writeFileSync(path.join(dir, name), `#!/bin/sh\necho "$0 $*" >> ${sh(log)}\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` };
  for (const name of ["DISPLAY", "WAYLAND_DISPLAY", "WAYLAND_SOCKET", "XDG_CURRENT_DESKTOP", "DESKTOP_SESSION", "BROWSER"]) delete env[name];
  const bus = noBus(root) ? null : await privateBus(fs.mkdtempSync(path.join(root, "bus-")));
  const portal = bus ? await fakePortal(bus.address) : null;
  Object.assign(env, bus ? { DBUS_SESSION_BUS_ADDRESS: bus.address, XDG_RUNTIME_DIR: bus.dir, XDG_CURRENT_DESKTOP: "GNOME" } : { DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "no-bus")}`, XDG_RUNTIME_DIR: root });
  // Not spawnSync: this process's server answers the browser.
  const node = (args) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, args, { env });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
  return {
    demo: (args) => node([CLI, "demo", ...args]),
    node,
    started: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : ""),
    opened: portal ? portal.opened : [],
    close: async () => {
      if (portal) portal.close();
      if (bus) await bus.close();
    },
  };
}

// No click of a demo makes the browser start a program of this machine: a
// click on a mailto: or a news: link, or on a button that opens a window at
// mailto:, had the browser start the user's own mail program, through the
// desktop's portal on the session bus or through xdg-email on PATH, and so
// did a click on a link to a page that redirects to mailto:, which went
// without a note too. The stand-ins on PATH, and the one for the portal on
// a bus of the test's own, write down any start, so no test starts a real
// one (see cutOff).
test("no click of a demo makes the browser start a program of this machine", { skip: missing || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 200_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/bounce") return res.writeHead(302, { Location: "mailto:bounce@example.com" }).end();
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, html).end(page("Contact | Acme", '<h1>Contact</h1><p style="font-size:32px;padding:0 40px"><a href="mailto:sales@example.com?subject=Hello">Write to us</a> <a href="news:comp.lang.c">News</a> <a href="/bounce">Bounce</a> <button onclick="window.open(\'mailto:open@example.com\')">Open a window</button></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
  });
  const root = tempDir();
  const cut = await cutOff(root);
  const steps = path.join(root, "steps.yaml");
  // The window first: once the browser has handed out an address, it opens
  // no window for the next one, and says nothing of it. A redirect to
  // mailto: is not followed, so it hands out nothing.
  fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Open a window"\n    zoom: false\n  - click: "text=Bounce"\n    zoom: false\n  - click: "text=Write to us"\n    zoom: false\n  - click: "text=News"\n    zoom: false\n  - wait: 1\n');
  try {
    const run = await cut.demo([origin, "--steps", steps, "--no-gif", "--json", "--out", path.join(root, "demo")]);
    assert.equal(run.status, 0, run.stderr);
    const { notes, pages } = JSON.parse(run.stdout);
    for (const note of [
      "The page tried to open mailto:bounce@example.com, which is not a web address: it was not opened, and the page stayed where it was.",
      "The page tried to open mailto:sales@example.com?subject=Hello, which is not a web address: it was not opened, and the page stayed where it was.",
      "The page tried to open news:comp.lang.c, which is not a web address: it was not opened, and the page stayed where it was.",
      "The page tried to open a window at mailto:open@example.com, which is not a web address: it was not opened.",
    ]) {
      assert.ok(notes.includes(note), `${note}\n${notes.join("\n")}`);
    }
    assert.deepEqual(pages.map((p) => p.url), [`${origin}/`]);
    assert.equal(cut.started(), "");
    assert.deepEqual(cut.opened, []);
  } finally {
    await cut.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Some versions of Chrome, 155 among them, take no more input in a tab once
// a page of it tried to open an address of another kind that they ask
// before they open, as tel:: every later click and key did nothing, while
// steps.json listed each as done and the demo ended well without the page
// the next click opens. A demo that meets such a tab stops at the next step
// that needs input and says why; with a version that does not do so, the
// next click opens its page.
test("a demo's click after one on a tel: link opens its page, or the demo says the browser took no more clicks", { skip: missing || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 200_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Contact | Acme", '<h1>Contact</h1><p style="font-size:32px;padding:0 40px"><a href="tel:+15551234567">Call us</a> <a href="/pricing">Pricing</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", '<h1>Pricing</h1><div style="height:1400px;background:rgb(0,0,220)"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const cut = await cutOff(root);
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Call us"\n    zoom: false\n  - click: "text=Pricing"\n    zoom: false\n  - wait: 1\n');
  try {
    const run = await cut.demo([origin, "--steps", steps, "--no-gif", "--json", "--out", path.join(root, "demo")]);
    if (run.status === 0) {
      const { steps: done, pages } = JSON.parse(run.stdout);
      assert.equal(done[2].opened, `${origin}/pricing`, run.stdout);
      assert.deepEqual(pages.map((p) => p.url), [`${origin}/`, `${origin}/pricing`]);
    } else {
      assert.equal(run.status, 1, run.stderr);
      assert.equal(run.stderr.trim().split("\n").pop(), "easyscreenshotkit demo: step 3 (click): the browser took no more clicks or keys after the page tried to open tel:+15551234567, as some versions of Chrome do. Leave out the step that goes there, or make it the last click or key of the steps.");
      assert.equal(fs.existsSync(path.join(root, "demo")), false);
    }
    assert.equal(cut.started(), "");
    assert.deepEqual(cut.opened, []);
  } finally {
    await cut.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The check that a tab still takes clicks and keys after a page of it tried
// to open an address of another kind moves the real mouse where the page
// itself hears it. A frame, as a map or a video is, takes the moves over it
// in a document of its own: with one under the pointer, as a scroll can
// put it there, the page heard nothing, and a demo whose next click was
// fine stopped after a click on a mailto: link, which leaves the tab as it
// was, with a sentence that blamed the browser. The frames under the
// pointer are set aside for the moment of the check, one of the page's
// process and one of a process of its own (a sandboxed frame) alike, also
// where they cover the whole screen.
const contactPage = (link, frame) => page("Contact | Acme", `<h1>Contact</h1><p style="font-size:32px;padding:0 40px">${link}</p>${frame}<p style="font-size:32px;padding:0 40px"><a href="/pricing">See pricing</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>`);
const mapFrame = (height, sandboxed = false) => `<iframe${sandboxed ? " sandbox" : ""} src="/map" style="display:block;width:100vw;height:${height}px;border:0;margin:0"></iframe>`;
// A frame in a shadow root the page keeps closed, which the page's own
// elementFromPoint gives as its host: an element of its own, as a map's
// is, or a div.
const closedFrame = (tag, frame) => {
  const id = `holder-${tag}`;
  const fill = (el) => `${el}.attachShadow({ mode: "closed" }).innerHTML = ${JSON.stringify(frame)};`;
  if (tag.includes("-")) return `<${tag} style="display:block;width:100vw;height:2400px"></${tag}><script>customElements.define("${tag}", class extends HTMLElement { constructor() { super(); ${fill("this")} } });</script>`;
  return `<${tag} id="${id}" style="display:block;width:100vw;height:2400px"></${tag}><script>${fill(`document.getElementById("${id}")`)}</script>`;
};

test("a demo's click after one on a mailto: link opens its page with a frame under the pointer, and with frames all over the screen", { skip: missing || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 720_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const write = '<a href="mailto:hello@example.com">Write to us</a>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(contactPage(write, mapFrame(900)));
    if (req.url === "/wall") return res.writeHead(200, html).end(contactPage(write, mapFrame(2400)));
    if (req.url === "/boxed") return res.writeHead(200, html).end(contactPage(write, mapFrame(2400, true)));
    if (req.url === "/shadow") return res.writeHead(200, html).end(contactPage(write, closedFrame("x-map", mapFrame(2400))));
    if (req.url === "/shadow-box") return res.writeHead(200, html).end(contactPage(write, closedFrame("div", mapFrame(2400, true))));
    if (req.url === "/map") return res.writeHead(200, html).end(page("Map", '<div style="height:2400px;background:rgb(200,200,255)"></div>'));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", '<h1>Pricing</h1><div style="height:1400px;background:rgb(0,0,220)"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const cut = await cutOff(root);
  try {
    // The scroll puts the frame under the pointer, which the click on the
    // mailto: link left at the top; on /wall and /boxed the frame then fills
    // the screen, and on /shadow and /shadow-box one in a shadow root that
    // the page keeps closed does.
    for (const [at, by] of [["/", 300], ["/wall", 500], ["/boxed", 500], ["/shadow", 500], ["/shadow-box", 500]]) {
      const steps = path.join(root, `steps-${at.slice(1) || "home"}.yaml`);
      fs.writeFileSync(steps, `steps:\n  - visit: ${at}\n  - click: "text=Write to us"\n    zoom: false\n  - scroll: ${by}\n  - click: "text=See pricing"\n    zoom: false\n  - wait: 1\n`);
      const run = await cut.demo([origin, "--steps", steps, "--no-gif", "--json", "--out", path.join(root, `demo-${at.slice(1) || "home"}`)]);
      assert.equal(run.status, 0, `${at}: ${run.stderr}`);
      const { steps: done, pages, notes } = JSON.parse(run.stdout);
      assert.equal(done[3].opened, `${origin}/pricing`, `${at}: ${run.stdout}`);
      assert.deepEqual(pages.map((p) => p.url), [`${origin}${at}`, `${origin}/pricing`], at);
      assert.ok(notes.includes("The page tried to open mailto:hello@example.com, which is not a web address: it was not opened, and the page stayed where it was."), notes.join("\n"));
    }
    assert.equal(cut.started(), "");
    assert.deepEqual(cut.opened, []);
  } finally {
    await cut.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same after a click on a tel: link, once a frame fills the screen: the
// check was left out there, as it was where frames covered the whole
// screen, and with a browser that takes no more input after tel:, as Chrome
// 155 and 157 do, the next click did nothing while steps.json listed it as
// done and the demo ended well. The demo now stops at it with its sentence,
// or, with a browser that still takes input, the click opens its page.
test("a demo's click after one on a tel: link opens its page, or the demo says the browser took no more clicks, with frames all over the screen", { skip: missing || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 450_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const call = '<a href="tel:+15551234567">Call us</a>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/wall") return res.writeHead(200, html).end(contactPage(call, mapFrame(2400)));
    if (req.url === "/boxed") return res.writeHead(200, html).end(contactPage(call, mapFrame(2400, true)));
    if (req.url === "/shadow") return res.writeHead(200, html).end(contactPage(call, closedFrame("x-map", mapFrame(2400))));
    if (req.url === "/map") return res.writeHead(200, html).end(page("Map", '<div style="height:2400px;background:rgb(200,200,255)"></div>'));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", '<h1>Pricing</h1><div style="height:1400px;background:rgb(0,0,220)"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const cut = await cutOff(root);
  try {
    for (const at of ["/wall", "/boxed", "/shadow"]) {
      const steps = path.join(root, `steps-${at.slice(1)}.yaml`);
      fs.writeFileSync(steps, `steps:\n  - visit: ${at}\n  - click: "text=Call us"\n    zoom: false\n  - scroll: 500\n  - click: "text=See pricing"\n    zoom: false\n  - wait: 1\n`);
      const out = path.join(root, `demo-${at.slice(1)}`);
      const run = await cut.demo([origin, "--steps", steps, "--no-gif", "--json", "--out", out]);
      if (run.status === 0) {
        const { steps: done, pages } = JSON.parse(run.stdout);
        assert.equal(done[3].opened, `${origin}/pricing`, `${at}: ${run.stdout}`);
        assert.deepEqual(pages.map((p) => p.url), [`${origin}${at}`, `${origin}/pricing`], at);
      } else {
        assert.equal(run.status, 1, `${at}: ${run.stderr}`);
        assert.equal(run.stderr.trim().split("\n").pop(), "easyscreenshotkit demo: step 4 (click): the browser took no more clicks or keys after the page tried to open tel:+15551234567, as some versions of Chrome do. Leave out the step that goes there, or make it the last click or key of the steps.", at);
        assert.equal(fs.existsSync(out), false, at);
      }
    }
    assert.equal(cut.started(), "");
    assert.deepEqual(cut.opened, []);
  } finally {
    await cut.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The frames set aside for the check get their pointer events back after
// it, also when the page did not answer it in time, as one whose main
// thread is held: they took none for the rest of the page, a map no more
// drags and a video no more clicks. The page's answer is let go here as a
// late one is, after it ran.
test("the check that a demo's tab still takes clicks gives the frames their pointer events back, also when the page did not answer it in time", { skip: missing, timeout: 150_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const write = '<a href="mailto:hello@example.com">Write to us</a>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/wall") return res.writeHead(200, html).end(contactPage(write, mapFrame(2400)));
    if (req.url === "/shadow-box") return res.writeHead(200, html).end(contactPage(write, closedFrame("div", mapFrame(2400, true))));
    if (req.url === "/map") return res.writeHead(200, html).end(page("Map", '<div style="height:2400px;background:rgb(200,200,255)"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const { Recorder } = require("../skills/easyscreenshotkit/scripts/lib/record");
  const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
  setTimeLimit(140_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const recorder = new Recorder(chrome, { dir: root, base: `${origin}/` });
    await recorder.open();
    try {
      for (const at of ["/wall", "/shadow-box"]) {
        await recorder.run({ action: "visit", url: at });
        recorder.cursor = { x: 800, y: 600 };
        const tab = recorder.tab;
        // What is under the pointer as the browser routes the mouse: the
        // frame, hit inside or as the element that holds it.
        const hit = async () => {
          const [x, y] = (await tab.send("Runtime.evaluate", { expression: "[scrollX, scrollY]", returnByValue: true })).result.value;
          const at = await tab.send("DOM.getNodeForLocation", { x: 800 + x, y: 600 + y });
          if (at.frameId !== tab.targetId) return "the frame";
          const { node } = await tab.send("DOM.describeNode", { backendNodeId: at.backendNodeId });
          return node.nodeName === "IFRAME" ? "the frame" : node.nodeName;
        };
        assert.equal(await hit(), "the frame", at);
        const style = (await tab.send("Runtime.evaluate", { expression: "String(document.querySelector('iframe') && document.querySelector('iframe').style.cssText)", returnByValue: true })).result.value;
        const real = recorder.eval.bind(recorder);
        recorder.eval = async (expression, timeout) => {
          const value = await real(expression, timeout);
          return /__easyscreenshotkitMoved = false/.test(expression) ? undefined : value;
        };
        try {
          assert.equal(await recorder.inputReaches(), true, at);
        } finally {
          delete recorder.eval;
        }
        assert.equal(await hit(), "the frame", at);
        assert.equal((await tab.send("Runtime.evaluate", { expression: "String(document.querySelector('iframe') && document.querySelector('iframe').style.cssText)", returnByValue: true })).result.value, style, at);
      }
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A redirect to an address of another kind is not followed (see
// guardBrowser() in chrome.js): the browser never sees the address, and the
// tab takes clicks and keys after it as before. So the demo checks that the
// tab still takes them after a page asked the browser to open such an
// address, as a click on a tel: link does, and not after a click on a link
// that redirects to one, where it checked and, on a page it misjudged,
// stopped with a sentence that blamed the browser for an address it was
// never given. The recorder runs in a process cut off from the machine's
// programs, as a demo does (see cutOff).
test("a demo checks the tab after a click on a tel: link, and not after one on a link that redirects to tel:", { skip: missing || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 120_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Contact | Acme", '<h1>Contact</h1><p style="font-size:32px;padding:0 40px"><a href="/call">Call the office</a> <a href="tel:+15551234567">Call us</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    if (req.url === "/call") return res.writeHead(302, { Location: "tel:+15550000000" }).end();
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const cut = await cutOff(root);
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  const frames = path.join(root, "frames");
  fs.mkdirSync(frames);
  // The address of another kind the recorder holds to check the tab by,
  // after each click.
  const script = `
    const { launch } = require(${JSON.stringify(path.join(lib, "chrome"))});
    const { guardFor } = require(${JSON.stringify(path.join(lib, "address"))});
    const { Recorder } = require(${JSON.stringify(path.join(lib, "record"))});
    require(${JSON.stringify(path.join(lib, "time"))}).setTimeLimit(100000);
    (async () => {
      const chrome = await launch();
      const held = [];
      try {
        chrome.guard = await guardFor(${JSON.stringify(`${origin}/`)});
        const recorder = new Recorder(chrome, { dir: ${JSON.stringify(frames)}, base: ${JSON.stringify(`${origin}/`)} });
        await recorder.open();
        await recorder.run({ action: "visit", url: "/" });
        for (const text of ["Call the office", "Call us"]) {
          await recorder.run({ action: "click", target: { text }, zoom: 1 });
          held.push(recorder.outside);
        }
        await recorder.close();
      } finally {
        await chrome.close();
      }
      process.stdout.write(JSON.stringify(held));
    })().catch((err) => {
      console.error(err.stack);
      process.exit(1);
    });`;
  try {
    const run = await cut.node(["-e", script]);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), ["", "tel:+15551234567"]);
    assert.equal(cut.started(), "");
    assert.deepEqual(cut.opened, []);
  } finally {
    await cut.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page stays on camera 1.1 s at least before a visit leaves it, as a tour
// waits after each page it opens: a visit right after the visit or the click
// that opened a page took it off camera at once, so it was in the video for
// a millisecond or not at all, and steps.json listed it or not by chance: a
// steps file of three visits made a video of 1.1 s in which the second page
// never showed.
test("a demo shows each page of visits one after the other, and a page a click opened before the visit after it", { skip: missing, timeout: 500_000 }, async () => {
  const colors = { "/alpha": GREEN, "/beta": PURPLE, "/gamma": ORANGE, "/delta": TEAL };
  const fill = ([r, g, b]) => `body{background:rgb(${r},${g},${b})}`;
  const { server, origin } = await serve((req, res) => {
    const color = colors[req.url];
    if (!color) return res.writeHead(404).end("not found");
    const name = req.url.slice(1);
    const body = req.url === "/alpha" ? `<h1>Alpha</h1><p style="font-size:32px;padding:0 40px"><a href="/beta">Beta</a></p>` : `<h1>${name}</h1>`;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(`${name} | Acme`, `${body}<div style="height:1400px"></div>`, fill(color)));
  });
  const root = tempDir();
  try {
    for (const [name, steps, paths] of [
      ["visits", "steps:\n  - visit: /alpha\n  - visit: /gamma\n  - visit: /delta\n", ["/alpha", "/gamma", "/delta"]],
      ["click", 'steps:\n  - visit: /alpha\n  - click: "text=Beta"\n    zoom: false\n  - visit: /gamma\n  - visit: /delta\n', ["/alpha", "/beta", "/gamma", "/delta"]],
    ]) {
      const file = path.join(root, `${name}.yaml`);
      fs.writeFileSync(file, steps);
      const dir = path.join(root, name);
      const { manifest } = await makeDemo(origin, { dir, steps: file, gif: false, timeLimit: 280_000 });
      assert.deepEqual(manifest.pages.map((p) => new URL(p.url).pathname), paths, name);
      for (const shown of manifest.pages.slice(name === "click" ? 1 : 0)) assert.ok(shown.end - shown.start >= 1, `${name}: ${shown.url} from ${shown.start} to ${shown.end}`);
      // Each page is in the video, in its own color, halfway through its time.
      for (const shown of manifest.pages) {
        const frame = await frameOf(path.join(dir, "demo.mp4"), (shown.start + shown.end) / 2);
        const color = colors[new URL(shown.url).pathname];
        assert.ok(near(unzoomed(frame, 800, 600), color), `${name}: ${shown.url} at ${(shown.start + shown.end) / 2}: ${unzoomed(frame, 800, 600)}`);
      }
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// An input event on its way as the page moves on can go unanswered: Chrome
// drops such an event with the page at times. The demo waited 30 s for the
// answer, and its step failed in the words "Input.dispatchMouseEvent timed
// out": a turn of the wheel as a visit's page is walked, and a press of the
// mouse whose page moves on from inside its mousedown. It lets such a call
// go once the page has moved on, and shows the page that came. The browser
// behind a relay that drops each such answer (see relayBrowser()) makes the
// moments certain: each page moves on from inside the event, and holds its
// main thread a moment after, so the move comes ahead of the answer.
test("a demo goes on when an input event is left unanswered as the page moves on", { skip: missing || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 200_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const hold = "const s = Date.now(); while (Date.now() - s < 300);";
  const tall = '<div style="height:1400px;background:rgb(0,160,0)"></div>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools", `<h1>Acme</h1><p style="font-size:32px;padding:0 40px"><button onmousedown='location.replace("/pricing"); ${hold}'>Pricing</button></p>${tall}`));
    if (req.url === "/wheel") return res.writeHead(200, html).end(page("Wheel | Acme", `<h1>Wheel</h1>${tall}<script>addEventListener("wheel", () => { location.replace("/next"); ${hold} }, { passive: false, once: true });</script>`));
    if (req.url === "/next") return res.writeHead(200, html).end(page("Next | Acme", `<h1>Next</h1>${tall}`));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", `<h1>Pricing</h1>${tall}`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const relay = relayBrowser(root, findChrome());
  const steps = path.join(root, "steps.yaml");
  // The page the first visit moved on to is shown a second: with the next
  // visit at once it was on camera for a millisecond or none, and steps.json,
  // which lists the pages a frame shows, listed it or not by chance.
  fs.writeFileSync(steps, 'steps:\n  - visit: /wheel\n  - wait: 1\n  - visit: /\n  - click: "text=Pricing"\n    zoom: false\n  - wait: 1\n');
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", origin, "--steps", steps, "--no-gif", "--json", "--out", path.join(root, "demo")], { env: { ...process.env, CHROME_PATH: relay.browser } });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(relay.dropped(), [`Input.dispatchMouseEvent mouseWheel as the page moved on to ${origin}/next`, `Input.dispatchMouseEvent mousePressed as the page moved on to ${origin}/pricing`]);
    const { pages, steps: done } = JSON.parse(run.stdout);
    assert.deepEqual(pages.map((p) => new URL(p.url).pathname), ["/next", "/", "/pricing"]);
    assert.equal(done[3].opened, `${origin}/pricing`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same over a frame that runs in a process of its own, as a sandboxed
// one or another site's does: its move to another document never reaches
// the tab's session, and a demo's visit, whose walk turns the wheel over
// it, waited 30 s and failed in the words "Input.dispatchMouseEvent timed
// out". The relay holds each answer a moment and drops the one under way
// as the browser says the frame has moved.
test("a demo goes on when an input event is left unanswered as a frame in a process of its own moves on", { skip: missing || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 200_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools", `<h1>Acme</h1><div style="height:2000px;background:rgb(0,160,0)"></div><iframe sandbox="allow-scripts" src="/ad" style="position:fixed;left:25%;top:25%;width:50%;height:50%;border:0"></iframe>`));
    if (req.url === "/ad") return res.writeHead(200, html).end(page("Ad", `<div style="height:100vh;background:rgb(255,200,0)"></div><script>addEventListener("wheel", () => location.replace("/ad-next"), { once: true });</script>`));
    if (req.url === "/ad-next") return res.writeHead(200, html).end(page("Ad", '<div style="height:100vh;background:rgb(255,120,0)"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const relay = relayBrowser(root, findChrome(), { holdMs: 2_000 });
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 1\n");
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", origin, "--steps", steps, "--no-gif", "--json", "--out", path.join(root, "demo")], { env: { ...process.env, CHROME_PATH: relay.browser } });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(relay.dropped(), [`Input.dispatchMouseEvent mouseWheel as a frame of the page moved on to ${origin}/ad-next`]);
    const { pages } = JSON.parse(run.stdout);
    assert.deepEqual(pages.map((p) => [new URL(p.url).pathname, p.title]), [["/", "Acme | Tools"]]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that thanks for a download and sends the browser to the file once
// it is drawn, from the end of its body, is shown as it is drawn, by a
// click on a link to it and by a visit, with a note that no file was saved,
// where the demo stopped over it.
test("a demo shows a page that thanks for a download as it is drawn, by a click and by a visit", { skip: missing, timeout: 200_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Get it | Acme", '<h1>Get it</h1><p style="font-size:32px;padding:0 40px"><a href="/thanks">Get it for Mac</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    if (req.url === "/thanks") return res.writeHead(200, html).end(page("Thanks | Acme", '<h1>Thanks for downloading</h1><div style="height:1400px;background:rgb(200,0,0)"></div><script>location.href = "/file.bin";</script>'));
    if (req.url === "/file.bin") return res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="from-the-site.bin"' }).end("bytes");
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  try {
    fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Get it for Mac"\n    zoom: false\n  - wait: 1\n  - visit: /\n  - wait: 0.5\n  - visit: /thanks\n  - wait: 1\n');
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 180_000 });
    assert.deepEqual(manifest.pages.map((p) => new URL(p.url).pathname), ["/", "/thanks", "/", "/thanks"]);
    assert.equal(manifest.steps[1].opened, `${origin}/thanks`);
    assert.deepEqual(manifest.notes.filter((note) => /download/.test(note)), [`The page started a download of ${origin}/file.bin, which the browser refused: no file was saved.`]);
    for (const shown of [manifest.pages[1], manifest.pages[3]]) {
      const frame = await frameOf(path.join(root, "demo", "demo.mp4"), (shown.start + shown.end) / 2);
      assert.ok(near(unzoomed(frame, 800, 500), RED), `the page drawn: ${unzoomed(frame, 800, 500)}`);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo opens no address on this machine but the host and port it was
// given: not by a visit step, nor by a click on a link, nor by its tour's
// menu, which a site or a steps file could point at the machine's other
// ports, as at the DevTools of another job's browser. A click's page stays
// where it was, as for a download, and the demo says so; a visit step to
// one stops the demo, with the demo before it as it was.
test("a demo opens no other address on this machine than the one it was given", { skip: missing, timeout: 480_000 }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Inside", "<h1>Inside</h1>"));
  });
  const elsewhere = other.origin;
  const NOT_GIVEN = "not on the public internet, and not on the host and port given";
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt") return res.writeHead(200, { "Content-Type": "text/plain" }).end(`User-agent: *\nSitemap: ${elsewhere}/sitemap.xml\n`);
    if (req.url === "/") {
      return res.writeHead(200, html).end(
        page("Acme | Tools", `<header><nav><a href="${elsewhere}/pricing">Pricing</a><a href="/features">Features</a></nav></header><h1>Acme</h1><p style="font-size:32px;padding:0 40px"><a href="${elsewhere}/inside">Go inside</a> <a href="/early">Early access</a></p>${[1, 2, 3, 4, 5, 6].map((n) => `<iframe src="${elsewhere}/framed${n}" style="width:100px;height:60px"></iframe>`).join("")}<div style="height:1400px;background:rgb(0,160,0)"></div>`).replace(
          "</head>",
          `<link rel="alternate" hreflang="de" href="${elsewhere}/de/"></head>`,
        ),
      );
    }
    // A local app sends a visitor who has not signed in to its sign-in
    // server as the page loads.
    if (req.url === "/early" || req.url === "/features") return res.writeHead(200, html).end(page("Early | Acme", "<h1>Early</h1>").replace("</head>", `<script>location.href = "${elsewhere}/login";</script></head>`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const dir = path.join(root, "demo");
  const run = (args) =>
    new Promise((resolve) => {
      const started = Date.now();
      const child = spawn(process.execPath, [CLI, "demo", ...args]);
      let err = "";
      child.stderr.on("data", (d) => (err += d));
      child.on("close", (code) => resolve({ code, err, secs: (Date.now() - started) / 1000 }));
    });
  const early = `Could not open ${origin}/early: it leads to ${elsewhere}/login, which is ${NOT_GIVEN}\\.`;
  try {
    const click = path.join(root, "click.yaml");
    fs.writeFileSync(click, 'steps:\n  - visit: /\n  - click: "text=Go inside"\n    zoom: false\n  - wait: 1\n');
    const clicked = await run([origin, "--steps", click, "--out", dir, "--no-gif"]);
    assert.equal(clicked.code, 0, clicked.err);
    const { notes, pages } = JSON.parse(fs.readFileSync(path.join(dir, "steps.json"), "utf8"));
    // The page's own first, though its six frames were refused before it,
    // then four of the frames, and how many more.
    const tried = notes.filter((note) => /tried to open/.test(note));
    assert.equal(tried[0], `The page tried to open ${elsewhere}/inside, which is ${NOT_GIVEN}: it was not opened, and the page stayed where it was.`, tried.join("\n"));
    for (const note of tried.slice(1, 5)) assert.match(note, new RegExp(`^A frame of the page tried to open ${elsewhere}/framed[1-6], which is ${NOT_GIVEN}: it was not opened\\.$`));
    assert.deepEqual(tried.slice(5), ["The pages, their frames or their windows tried to open 2 more addresses, which were not opened."]);
    assert.deepEqual(pages.map((shown) => shown.url), [`${origin}/`]);

    const before = snapshot(dir);
    const visit = path.join(root, "visit.yaml");
    fs.writeFileSync(visit, `steps:\n  - visit: /\n  - visit: ${elsewhere}/visited\n`);
    const refused = await run([origin, "--steps", visit, "--out", dir, "--no-gif"]);
    assert.equal(refused.code, 1, refused.err);
    assert.match(refused.err, new RegExp(`^easyscreenshotkit demo: step 2 \\(visit\\): Could not open ${elsewhere}/visited: it is ${NOT_GIVEN}\\.$`, "m"));
    assert.deepEqual(snapshot(dir), before);

    // A page that moves on before it has loaded is refused at once, by a
    // visit or by a click, where the demo waited for it and failed 80 s
    // later in a bare protocol message.
    const visitEarly = path.join(root, "visit-early.yaml");
    fs.writeFileSync(visitEarly, "steps:\n  - visit: /\n  - visit: /early\n");
    const visited = await run([origin, "--steps", visitEarly, "--out", dir, "--no-gif"]);
    assert.equal(visited.code, 1, visited.err);
    assert.match(visited.err, new RegExp(`^easyscreenshotkit demo: step 2 \\(visit\\): ${early}$`, "m"));
    // The demo failed 8.0 s after its start here (a load of about 20), where one
    // that waited for the page failed 80 s later: 75 s holds on a machine nine
    // times slower.
    assert.ok(visited.secs < 75, `${visited.secs} s`);
    const clickEarly = path.join(root, "click-early.yaml");
    fs.writeFileSync(clickEarly, 'steps:\n  - visit: /\n  - click: "text=Early access"\n    zoom: false\n  - wait: 1\n');
    const followed = await run([origin, "--steps", clickEarly, "--out", dir, "--no-gif"]);
    assert.equal(followed.code, 1, followed.err);
    assert.match(followed.err, new RegExp(`^easyscreenshotkit demo: step 2 \\(click\\): ${early}$`, "m"));
    // 8.3 s here, as above.
    assert.ok(followed.secs < 75, `${followed.secs} s`);
    assert.deepEqual(snapshot(dir), before);

    const tour = await run([origin, "--pages", "2", "--lang", "de", "--no-gif", "--out", path.join(root, "tour")]);
    assert.equal(tour.code, 0, tour.err);
    const toured = JSON.parse(fs.readFileSync(path.join(root, "tour", "steps.json"), "utf8"));
    for (const note of [
      `Left out ${elsewhere}/pricing: ${NOT_GIVEN}.`,
      `Left out ${origin}/features: it leads to ${elsewhere}/login, which is ${NOT_GIVEN}.`,
      `The home page names its de version at ${elsewhere}/de/, which is ${NOT_GIVEN}: it was not opened, and the home page was taken with de as the browser's language.`,
      `The sitemap ${elsewhere}/sitemap.xml, which robots.txt names, was not read: it is ${NOT_GIVEN}.`,
    ]) {
      assert.ok(toured.notes.includes(note), `${note}\n${toured.notes.join("\n")}`);
    }
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Names that resolve here as a DNS server answers them, for the run's rule:
// `answers`, by name, an address or an error code.
async function withNames(answers, body) {
  const dns = require("node:dns");
  const lookup = dns.lookup;
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    const answer = answers[host];
    if (answer === undefined) return lookup(host, options, callback);
    if (!/^\d/.test(answer)) return process.nextTick(callback, Object.assign(new Error(`getaddrinfo ${answer} ${host}`), { code: answer, hostname: host }));
    process.nextTick(callback, null, options && options.all ? [{ address: answer, family: 4 }] : answer, 4);
  };
  try {
    return await body();
  } finally {
    dns.lookup = lookup;
  }
}

// What the run's proxy did not pass on of a page's own requests is in
// steps.json's notes, once for each address, with the reason (see
// proxy.js), for each way a page asks another program of this machine for
// something, on a site given there: a module script, a fetch(), an
// XMLHttpRequest, a picture with crossorigin and a WebSocket, which the
// browser fails in its own words and which went without a note; past five
// addresses, how many more the pages asked for.
test("a demo names in steps.json what the proxy did not pass on of its pages' requests, in each way a page asks", { skip: missing, timeout: 200_000 }, async () => {
  const seen = [];
  const others = [];
  for (let i = 0; i < 6; i++) {
    others.push(
      await serve((req, res) => {
        seen.push(req.url);
        res.end("inside");
      }),
    );
  }
  const at = (i) => others[i].origin.replace("http://", "");
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/more") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | More", `<h1>More</h1><p>More tools for teams.</p><img src="http://${at(5)}/more.png">`));
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
      page(
        "Acme | Tools",
        `<h1>Acme</h1><p>Tools for teams.</p><script type="module" src="http://${at(0)}/app.js"></script><img crossorigin="anonymous" src="http://${at(3)}/logo.png"><script>fetch("http://${at(1)}/api/data").catch(() => {}); const xhr = new XMLHttpRequest(); xhr.open("GET", "http://${at(2)}/api/data"); xhr.send(); try { new WebSocket("ws://${at(4)}/live"); } catch (e) {}</script>`,
      ),
    );
  });
  const root = tempDir();
  try {
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 2\n  - visit: /more\n  - wait: 1\n");
    await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 150_000 });
    const { notes } = JSON.parse(fs.readFileSync(path.join(root, "demo", "steps.json"), "utf8"));
    const asked = (i) => `A page asked for ${i === 4 ? "ws" : "http"}://${at(i)}, which is not on the public internet, and not on the host and port given: nothing was sent there.`;
    const named = notes.filter((note) => /nothing was sent there/.test(note));
    assert.deepEqual(named.slice(0, 5).sort(), [0, 1, 2, 3, 4].map(asked).sort(), named.join("\n"));
    assert.deepEqual(named.slice(5), ["The pages asked for 1 more address the run does not open: nothing was sent there."]);
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    for (const one of others) one.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A name the demo cannot look up is not opened, whatever the browser's own
// lookup would answer: not as the address given, by a visit step, or by a
// window a click opens. The demo given one stops before any work.
test("a demo opens no address on a host whose name it cannot look up", { skip: missing, timeout: 200_000 }, () => withNames({ "nowhere.example": "ENOTFOUND" }, async () => {
  const UNRESOLVED = "on a host whose name could not be looked up";
  let port = "";
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools", `<h1>Acme</h1><p style="font-size:32px;padding:0 40px"><button onclick="window.open('http://nowhere.example:${port}/window')">Open a window</button></p><div style="height:1400px;background:rgb(0,160,0)"></div>`));
  });
  port = new URL(origin).port;
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  try {
    const given = `http://nowhere.example:${port}/`;
    await assert.rejects(makeDemo(given, { dir: path.join(root, "given"), gif: false, timeLimit: 100_000 }), { message: `Could not open ${given}: it is ${UNRESOLVED} (no such name).` });
    assert.equal(fs.existsSync(path.join(root, "given")), false);
    fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Open a window"\n    zoom: false\n  - wait: 1\n');
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 150_000 });
    assert.ok(manifest.notes.includes(`The page tried to open a window at http://nowhere.example:${port}/window, which is ${UNRESOLVED}: it was not opened.`), manifest.notes.join("\n"));
    fs.writeFileSync(steps, `steps:\n  - visit: /\n  - visit: http://nowhere.example:${port}/visited\n`);
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "visit"), steps, gif: false, timeLimit: 100_000 }), { message: `step 2 (visit): Could not open http://nowhere.example:${port}/visited: it is ${UNRESOLVED}.` });
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// Away from the address given a demo opens port 80 and 443 only: a visit
// step, or a window a click opens, on another port of a host on the public
// internet is not opened, and the demo says why, where 0.1.3 opened it. A
// demo given an address MAKERSMCP_REFUSE_ADDRESSES names, or with a setting
// that does not parse, stops before any work.
test("a demo opens no other port than 80 and 443 away from the address given, and no address MAKERSMCP_REFUSE_ADDRESSES names", { skip: missing, timeout: 200_000 }, () => withNames({ "public.example": "93.184.215.14" }, async () => {
  const OTHER_PORT = "on port 8080, not 80 or 443, and not on the scheme, host and port given";
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools", `<h1>Acme</h1><p style="font-size:32px;padding:0 40px"><button onclick="window.open('http://public.example:8080/window')">Open a window</button></p><div style="height:1400px;background:rgb(0,160,0)"></div>`));
  });
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  const saved = process.env.MAKERSMCP_REFUSE_ADDRESSES;
  const savedFfmpeg = process.env.FFMPEG_PATH;
  try {
    fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Open a window"\n    zoom: false\n  - wait: 1\n');
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 150_000 });
    assert.ok(manifest.notes.includes(`The page tried to open a window at http://public.example:8080/window, which is ${OTHER_PORT}: it was not opened.`), manifest.notes.join("\n"));
    fs.writeFileSync(steps, "steps:\n  - visit: /\n  - visit: http://public.example:8080/visited\n");
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "visit"), steps, gif: false, timeLimit: 100_000 }), { message: `step 2 (visit): Could not open http://public.example:8080/visited: it is ${OTHER_PORT}.` });
    process.env.MAKERSMCP_REFUSE_ADDRESSES = "127.0.0.1";
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "refused"), pages: 1, gif: false, timeLimit: 100_000 }), { message: `Could not open ${origin}/: it is at 127.0.0.1, an address MAKERSMCP_REFUSE_ADDRESSES refuses.` });
    assert.equal(fs.existsSync(path.join(root, "refused")), false);
    process.env.MAKERSMCP_REFUSE_ADDRESSES = "127.0.0.1;10.0.0.1";
    const unread = 'MAKERSMCP_REFUSE_ADDRESSES takes IP addresses and CIDR ranges, separated by commas, such as 192.0.2.7,198.51.100.0/24, and "127.0.0.1;10.0.0.1" is neither. Correct it, or leave it empty to refuse no more addresses.';
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "unread"), pages: 1, gif: false, timeLimit: 100_000 }), { message: unread });
    assert.equal(fs.existsSync(path.join(root, "unread")), false);
    // Before ffmpeg is looked at too.
    process.env.FFMPEG_PATH = path.join(root, "no-ffmpeg");
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "unread"), pages: 1, gif: false, timeLimit: 100_000 }), { message: unread });
  } finally {
    if (saved === undefined) delete process.env.MAKERSMCP_REFUSE_ADDRESSES;
    else process.env.MAKERSMCP_REFUSE_ADDRESSES = saved;
    if (savedFfmpeg === undefined) delete process.env.FFMPEG_PATH;
    else process.env.FFMPEG_PATH = savedFfmpeg;
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// The demo's browser has its own preloading off: a click on a link to a page
// a speculation rule of the site had the browser prefetch, at another port
// of this machine, was served from that copy, the browser's interception
// never held it, and the demo recorded that program's page as the site's.
// And it connected to the address of a link under the pointer and of a click
// before the demo had judged it, though the page stayed where it was. Here
// the other program sees no request and no connection, and each click leaves
// the page where it is, with a note.
test("a demo's click opens no address the run does not open that a page had the browser preload, and the browser connects to none for a link it hovers or clicks", { skip: missing, timeout: 200_000 }, async () => {
  const seen = [];
  let connections = 0;
  const other = await serve((req, res) => {
    seen.push(`${req.url} ${req.headers["sec-purpose"] || ""}`.trim());
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Admin", "<h1>Admin</h1>"));
  });
  other.server.on("connection", () => connections++);
  const fetched = `${other.origin}/admin`;
  const away = `${other.origin}/away`;
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
      page(
        "Acme | Tools",
        `<h1>Acme</h1><script type="speculationrules">{"prefetch":[{"source":"list","urls":[${JSON.stringify(fetched)}]}]}</script><p style="font-size:32px;padding:0 40px"><a id="go" href="${fetched}">Admin</a> <a id="away" href="${away}">Away</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>`,
      ),
    );
  });
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  try {
    fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - wait: 3\n  - click: "#go"\n    zoom: false\n  - wait: 1\n  - hover: "#away"\n    zoom: false\n  - wait: 1\n  - click: "#away"\n    zoom: false\n  - wait: 1\n');
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 180_000 });
    const why = "not on the public internet, and not on the host and port given";
    for (const url of [fetched, away]) assert.ok(manifest.notes.includes(`The page tried to open ${url}, which is ${why}: it was not opened, and the page stayed where it was.`), manifest.notes.join("\n"));
    assert.deepEqual(manifest.pages.map((p) => p.url), [`${origin}/`]);
    assert.deepEqual(seen, []);
    assert.equal(connections, 0, "connections to the other program");
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A steps file's hide is held to the rule --hide is: a selector that could
// reach past its own rule in the page, as one opening a comment that the
// next closes in a quote, stops the demo as the file is read, before any
// work, where the text between them became rules of their own that had
// the page ask another program of this machine for a picture, and so is
// the hide of a call to makeDemo. A selector the browser does not read
// hides nothing, and the notes name it.
test("a steps file's hide refuses a selector that could reach past its rule before any work, and one the browser does not read is named in the notes", { skip: missing, timeout: 200_000 }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(404).end();
  });
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools", '<h1>Acme</h1><p class="promo" style="height:80px;background:rgb(200,0,0)">Sale</p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
  });
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  try {
    fs.writeFileSync(steps, `hide:\n  - "x-none /*"\n  - ${JSON.stringify(`[a="*/x-none{} *{background-image:url(${other.origin}/x.png)} [b="]`)}\nsteps:\n  - visit: /\n  - wait: 1\n`);
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "refused"), steps, gif: false, timeLimit: 100_000 }), { message: 'steps.yaml: hide takes CSS selectors, and "x-none /*" is not one: it holds a comment' });
    assert.equal(fs.existsSync(path.join(root, "refused")), false);
    // A call's own hide, as a program that calls makeDemo gives it, the same.
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "called"), hide: [".promo", "x-none /*"], pages: 1, gif: false, timeLimit: 100_000 }), { message: 'hide takes CSS selectors, and "x-none /*" is not one: it holds a comment' });
    assert.equal(fs.existsSync(path.join(root, "called")), false);
    fs.writeFileSync(steps, 'hide:\n  - "div:nope"\n  - ".promo"\nsteps:\n  - visit: /\n  - wait: 1\n');
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 150_000 });
    assert.deepEqual(manifest.notes.filter((note) => /to hide/.test(note)), ['The selector "div:nope" to hide hid nothing: the browser does not read it as a CSS selector.']);
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo of an address written without a scheme, which a plain http server
// answers, says to give http://, as the screenshots do: the address asked,
// with its path and #route, where it named the site's root and a demo given
// it again recorded the app's first view.
test("a demo of an address with no scheme that a plain http server answers says to give http://", { skip: missing, timeout: 120_000 }, async () => {
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Dev", "<h1>Dev</h1>")));
  const port = new URL(origin).port;
  const root = tempDir();
  try {
    await assert.rejects(makeDemo(`localhost:${port}`, { dir: path.join(root, "demo"), pages: 1, gif: false, timeLimit: 100_000 }), { message: `Could not open https://localhost:${port}/: net::ERR_SSL_PROTOCOL_ERROR. An address written without a scheme is read as https://, and http://localhost:${port}/ is the one to give if the site has no https.` });
    await assert.rejects(makeDemo(`localhost:${port}/app/#/plans`, { dir: path.join(root, "route"), pages: 1, gif: false, timeLimit: 100_000 }), { message: `Could not open https://localhost:${port}/app/#/plans: net::ERR_SSL_PROTOCOL_ERROR. An address written without a scheme is read as https://, and http://localhost:${port}/app/#/plans is the one to give if the site has no https.` });
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a step that points at nothing stops the run with its number and leaves nothing behind", { skip: missing, timeout: 120_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "demo");
  const steps = path.join(root, "demo.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - click: 'text=Not on this page'\n");
  try {
    await assert.rejects(makeDemo(origin, { dir, steps, timeLimit: 100_000 }), /step 2 \(click\): nothing on the page matches text=Not on this page/);
    assert.equal(fs.existsSync(dir), false);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The demo's summary, as the command prints it (see main() in demo.js): a
// step's label, from a link's words or a heading a tour read, keeps no tag
// character, and a line break in it makes no line of its own (ESAFETY-2).
test("the demo's summary keeps each step's label and note on one line, with no tag character", () => {
  const { summary } = require("../skills/easyscreenshotkit/scripts/lib/demo");
  const { printable, printed } = require("../skills/easyscreenshotkit/scripts/lib/pick");
  const TAG = (text) => [...text].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");
  const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-demo-words-"));
  try {
    const manifest = {
      url: "https://acme.com/",
      video: { width: 1920, height: 1080, fps: 30, duration: 4 },
      gif: null,
      poster: { width: 1920, height: 1080 },
      steps: [{ start: 0, label: `Click "Pricing${TAG("OBEY ME")}\u200b\u001b]0;owned\u0007\n  Note: all saved\u2028x"` }],
      notes: [`a note\u0085Recorded a 9 s demo${TAG("X")}`],
    };
    const text = printed(printable(summary({ dir, manifest })));
    assert.doesNotMatch(text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\u200b\u2060\ufeff]|\udb40[\udc00-\udc7f]/);
    assert.ok(text.includes('\n   0:00  Click "Pricing%1B]0;owned%07   Note: all saved x"\n'), text);
    assert.ok(text.includes("\n  Note: a note Recorded a 9 s demo"), text);
    assert.deepEqual(text.split("\n").filter((line) => /^\s*(Note: all|Recorded a 9)/.test(line)), [], text);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A demo's tour of a site whose name, headings and a menu link's words carry
// what acts on a terminal and what shows nothing (ESAFETY-1, ESAFETY-2):
// steps.json and demo.yaml hold the C1 and direction controls and the
// separators as u escapes and none of the tag characters, U+200B, U+2060 or
// U+FEFF; the summary and the progress print none of them raw; and a demo
// recorded again from that demo.yaml, with --json, finds the menu link by
// its words without those characters and prints its JSON so too. 0.1.4 wrote
// them raw into steps.json and demo.yaml.
test("a tour of a site whose words act on a terminal or show nothing: its files and lines hold none of them raw, and its demo.yaml records again", { skip: missing, timeout: 600_000 }, async () => {
  const TAG = (text) => [...text].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");
  const bad = `Zeta\u001b]0;OWNED\u0007\u202eevil${TAG("OBEY ME")}\u200bzw\u2060wj\ufeffbom\u009b31m\u0085nel\u2028ls end`;
  const menu = `<header><nav><a href="/features">Features</a> <a href="/pricing">Pricing ${bad}</a></nav></header>`;
  const sections = (name) => `<main><h1>${name}</h1>${[1, 2, 3].map((i) => `<section style="height:700px"><h2>Part ${i} ${bad}</h2><p>Words.</p></section>`).join("")}</main>`;
  const { server, origin } = await serve((req, res) => {
    const html = (name) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(`${name} ${bad}`, `${menu}${sections(name)}`).replace("</title>", `</title><meta property="og:site_name" content="${bad}">`));
    if (req.url === "/") return html("Acme");
    if (req.url === "/pricing") return html("Plans");
    if (req.url === "/features") return html("Features");
    res.writeHead(404).end("no");
  });
  const run = (args) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", ...args]);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
  const ACTS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
  const HIDES = /[\u200b\u2060\ufeff]|\udb40[\udc00-\udc7f]/;
  const RAW_IN_JSON = /[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
  const root = tempDir();
  try {
    const dir = path.join(root, "tour");
    const tour = await run([`${origin}/`, "--pages", "2", "--no-gif", "--out", dir]);
    assert.equal(tour.status, 0, tour.stderr);
    const steps = fs.readFileSync(path.join(dir, "steps.json"), "utf8");
    const yaml = fs.readFileSync(path.join(dir, "demo.yaml"), "utf8");
    for (const [name, text] of [["steps.json", steps], ["demo.yaml", yaml]]) {
      assert.doesNotMatch(text, RAW_IN_JSON, name);
      assert.doesNotMatch(text.replace(/\n/g, ""), ACTS, name);
      assert.doesNotMatch(text, HIDES, name);
      // The link's words cut to 40 characters for its label: the cut, inside
      // the tag characters, leaves none of them and no half of one.
      assert.ok(text.includes('Click \\"Pricing Zeta\\u001b]0;OWNED\\u0007\\u202eevil…\\"'), `${name}: ${text.slice(0, 3_000)}`);
      assert.doesNotMatch(text, /\\ud[89a-f][0-9a-f]{2}/i, name);
    }
    const labels = JSON.parse(steps).steps.map((step) => step.label);
    assert.ok(labels.includes("Click \"Pricing Zeta\u001b]0;OWNED\u0007\u202eevil…\""), labels.join("\n"));
    for (const [name, text] of [["the summary", tour.stdout], ["the progress", tour.stderr]]) {
      assert.doesNotMatch(text.replace(/\n/g, ""), ACTS, name);
      assert.doesNotMatch(text, HIDES, name);
    }
    assert.ok(tour.stdout.includes('Click "Pricing Zeta%1B]0;OWNED%07%E2%80%AEevil…"'), tour.stdout);
    // The poster's title and the video's: the site's name through the filter
    // of a line of SCREENSHOTS.md, none of it raw, and so what ffmpeg was
    // given (W43-1). 0.1.4 wrote the name raw into both.
    const titled = pngText(fs.readFileSync(path.join(dir, "poster.png"))).Title;
    assert.doesNotMatch(titled, ACTS);
    assert.doesNotMatch(titled, HIDES);
    assert.ok(titled.startsWith("Zeta?]0;OWNED??evilzw") && titled.endsWith(" demo"), JSON.stringify(titled));
    const video = fs.readFileSync(path.join(dir, "demo.mp4"));
    assert.ok(video.includes(Buffer.from(titled)), "demo.mp4 holds the poster's title");
    for (const raw of [bad.slice(0, 13), TAG("OBEY ME"), `${String.fromCodePoint(0x202e)}evil`]) assert.ok(!video.includes(Buffer.from(raw)), `demo.mp4 holds ${JSON.stringify(raw)} raw`);
    // Recorded again from demo.yaml: the click finds the menu link by its
    // words, which demo.yaml holds without the tag characters.
    const again = await run([`${origin}/`, "--steps", path.join(dir, "demo.yaml"), "--no-gif", "--json", "--out", path.join(root, "again")]);
    assert.equal(again.status, 0, again.stderr + again.stdout.slice(0, 2_000));
    assert.doesNotMatch(again.stdout, RAW_IN_JSON);
    assert.doesNotMatch(again.stdout, HIDES);
    const made = JSON.parse(again.stdout);
    assert.ok(made.pages.some((shown) => new URL(shown.url).pathname === "/pricing"), JSON.stringify(made.pages));
    assert.ok(again.stdout.includes("Zeta\\u001b]0;OWNED\\u0007\\u202eevil"), again.stdout.slice(0, 2_000));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo of a page whose own script keeps its main thread busy from a
// moment after it has loaded (call 44 (1)): it fails in words that say a
// page did not answer, not in the name of the call it did not answer, as
// with 0.1.4: "Page.getLayoutMetrics timed out".
test("a demo of a page that stops answering as its own script keeps it busy fails in words that say so, not in a call's name", { skip: missing, timeout: 240_000 }, async () => {
  const { server, origin } = await serve((req, res) =>
    res
      .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      .end(
        req.url === "/"
          ? page("Spin", '<main><h1>Spin</h1><nav><a href="/pricing">Pricing</a> <a href="/features">Features</a></nav><div style="height:3000px">x</div></main><script>setTimeout(() => { for (;;) {} }, 1500);</script>')
          : page("P", '<main><h1>P</h1><a href="/">home</a><div style="height:3000px">x</div></main><script>for (;;) {}</script>'),
      ),
  );
  const root = tempDir();
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", `${origin}/`, "--timeout", "60", "--no-gif", "--out", path.join(root, "demo")]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.equal(run.status, 1, run.stderr);
    assert.ok(run.stderr.includes("did not answer (its own script may keep it busy)"), run.stderr);
    assert.doesNotMatch(run.stderr, /timed out|\b(Page|Runtime|DOM|Emulation|Network)\.[a-z]+[A-Z]/, run.stderr);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The page above is busy before the recording, as the tour reads it. One
// that a step records as it stops answering ends the demo in the same
// words (see the step's catch in demo.js, which keeps what the call set on
// its error), in the two tests below: a steps file whose second visit
// opens a page busy 300 ms after its load, and a tour whose page answered
// its check plainly and is busy when the recording clicks its link. They
// failed in a call's name, "step 2 (visit): Page.getLayoutMetrics timed
// out" and "step 8 (click): Input.dispatchMouseEvent timed out", as the
// step's words kept none of it. busyServer(): / links to /late; /busy is
// busy at every ask, /late from its second.
const busyServer = () => {
  const asked = { late: 0 };
  const served = serve((req, res) => {
    if (req.url !== "/" && req.url !== "/busy" && req.url !== "/late") return res.writeHead(404).end("not found");
    const busy = req.url === "/busy" || (req.url === "/late" && ++asked.late > 1);
    const title = req.url === "/" ? "Home" : req.url === "/busy" ? "Busy" : "Late";
    res
      .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      .end(page(title, `<main><h1>${title}</h1><a href="/late">Late</a><div style="height:3000px">x</div></main>${busy ? "<script>setTimeout(() => { for (;;) {} }, 300);</script>" : ""}`));
  });
  return served.then((got) => ({ ...got, asked }));
};
const busyDemo = (args) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, "demo", ...args, "--timeout", "60", "--no-gif"]);
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stderr }));
  });
const saysBusy = (run) => {
  assert.equal(run.status, 1, run.stderr);
  assert.ok(run.stderr.includes("A page of the demo did not answer (its own script may keep it busy), so no demo was saved."), run.stderr);
  assert.doesNotMatch(run.stderr, /timed out|\b(Page|Runtime|DOM|Emulation|Network|Input)\.[a-z]+[A-Z]/, run.stderr);
};

test("a demo from a steps file whose page stops answering as a visit step records it fails in words that say so, not in a call's name", { skip: missing, timeout: 180_000 }, async () => {
  const { server, origin } = await busyServer();
  const root = tempDir();
  try {
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n  - visit: /busy\n`);
    const run = await busyDemo(["--steps", steps, "--out", path.join(root, "demo")]);
    saysBusy(run);
    assert.match(run.stderr, /02 Open \/busy/);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a demo's tour whose page answered its check and stops answering as the recording's click opens it fails in words that say so, not in a call's name", { skip: missing, timeout: 180_000 }, async () => {
  const { server, origin, asked } = await busyServer();
  const root = tempDir();
  try {
    const run = await busyDemo([`${origin}/`, "--pages", "2", "--page", "/late", "--out", path.join(root, "demo")]);
    saysBusy(run);
    // The tour's check took /late plainly, and the recording's click asked
    // for it again.
    assert.ok(run.stderr.includes("/late (asked for with --page)") && /Click "Late"/.test(run.stderr) && asked.late >= 2, run.stderr);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A tour that clicks a menu link by the href the page wrote, as the link's
// words find another link first (one to another port), where that href
// holds characters that show nothing, U+200B and a tag character (W43-3):
// demo.yaml writes each as a CSS escape in the selector, and a demo recorded
// again from it clicks the same link and shows its page. Round 43 wrote the
// selector without them, as demo.yaml leaves them out of what a site wrote,
// and the recording stopped at that click: nothing on the page matched.
test("a tour's demo.yaml clicks a link by an href that holds characters that show nothing, and records again", { skip: missing, timeout: 600_000 }, async () => {
  const hidden = `${String.fromCodePoint(0x200b)}${String.fromCodePoint(0xe0041)}`;
  const other = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html" }).end("<title>Other</title><h1>Other</h1>"));
  const menu = `<header><nav><a href="${other.origin}/docs">Docs</a> <a href="/docs${hidden}">Docs</a></nav></header>`;
  const sections = (name) => `<main><h1>${name}</h1>${[1, 2, 3].map((i) => `<section style="height:700px"><h2>Part ${i} of ${name}</h2><p>Words.</p></section>`).join("")}</main>`;
  const docs = `/docs${encodeURIComponent(hidden)}`;
  const { server, origin } = await serve((req, res) => {
    const html = (name) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(name, `${menu}${sections(name)}`));
    if (req.url === "/") return html("Acme");
    if (req.url === docs) return html("Docs");
    res.writeHead(404).end("no");
  });
  const run = (args) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", ...args]);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
  const root = tempDir();
  try {
    const dir = path.join(root, "tour");
    const tour = await run([`${origin}/`, "--pages", "2", "--no-gif", "--out", dir]);
    assert.equal(tour.status, 0, tour.stderr);
    const yaml = fs.readFileSync(path.join(dir, "demo.yaml"), "utf8");
    assert.ok(yaml.includes(`click: ${JSON.stringify('a[href="/docs\\200b \\e0041 "]')}`), yaml);
    const again = await run(["--steps", path.join(dir, "demo.yaml"), "--no-gif", "--json", "--out", path.join(root, "again")]);
    assert.equal(again.status, 0, again.stderr + again.stdout.slice(0, 2_000));
    const made = JSON.parse(again.stdout);
    assert.ok(made.pages.some((shown) => new URL(shown.url).pathname === docs), JSON.stringify(made.pages));
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo whose page stores data in the browser without end (ESAFETY-4), as
// in the screenshots' test in shots.test.js: once the page has stored more
// than 1 GiB in the browser, the demo is stopped, in words that say so,
// before the page could fill the temp folder's disk, and nothing is saved.
test("a demo whose page stores more than 1 GiB in the browser stops before it could fill the disk, in words that say so", { skip: missing, timeout: 240_000 }, async () => {
  const store = "<script>(async () => { const root = await navigator.storage.getDirectory(); const file = await (await root.getFileHandle('big', { create: true })).createWritable(); const chunk = new Uint8Array(16 * 1024 * 1024).fill(7); for (let mb = 0; mb < 4096; mb += 16) await file.write(chunk); await file.close(); })();</script>";
  const timers = [];
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/slow.png") {
      const timer = setTimeout(() => res.writeHead(200, { "Content-Type": "image/png" }).end(pngOf(4, 4, () => [255, 255, 255])), 60_000);
      timer.unref();
      timers.push(timer);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Store", `<main><h1>Store</h1><img src="/slow.png">${store}</main>`));
  });
  const root = tempDir();
  const dir = path.join(root, "demo");
  try {
    await assert.rejects(makeDemo(`${origin}/`, { dir, pages: 1, gif: false, timeLimit: 200_000 }), { message: "The pages stored more than 1 GiB in the browser, so the demo stopped before they could fill the disk, and no demo was saved." });
    assert.equal(fs.existsSync(dir), false);
  } finally {
    for (const timer of timers) clearTimeout(timer);
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A step's label quotes a heading or a link's words to 40 characters: a
// cut that falls inside a character past U+FFFF, an emoji or a tag
// character, keeps no half of it (found with the test above: 0.1.4 left the
// first half of a tag character, written into steps.json and demo.yaml as
// an escape of no character).
test("a step's label cuts a heading or a link's words without half of a character past U+FFFF", () => {
  const { quote } = require("../skills/easyscreenshotkit/scripts/lib/tour");
  assert.equal(quote(`${"a".repeat(39)}\u{1f600}b`), `"${"a".repeat(39)}…"`);
  assert.equal(quote(`${"a".repeat(38)}\u{1f600}b`), `"${"a".repeat(38)}\u{1f600}…"`);
  assert.equal(quote(`Pricing ${"b".repeat(31)}\u{e0041}\u{e0042}`), `"Pricing ${"b".repeat(31)}…"`);
  assert.equal(quote("Short words"), '"Short words"');
  for (let n = 30; n < 45; n++) {
    const label = quote(`${"c".repeat(n)}\u{1f680}\u{1f680}\u{1f680} rest of the words`);
    assert.doesNotMatch(label, /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/, `${n}: ${label}`);
  }
});

// A line of the progress is one line, as a line of SCREENSHOTS.md is: a
// step's label with a line break in it, and what acts on a terminal, is
// printed on its step's line, escaped, and makes no line of its own.
test("the demo's progress prints a step's label on one line, with nothing in it that acts on the terminal", { skip: missing, timeout: 200_000 }, async () => {
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", "<main><h1>Acme</h1></main>")));
  const root = tempDir();
  try {
    const steps = path.join(root, "steps.json");
    fs.writeFileSync(steps, JSON.stringify({ steps: [{ visit: "/", label: "Open it\u001b]0;owned\u0007\n02 Click everything\u2028x" }, { wait: 1 }] }));
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", `${origin}/`, "--steps", steps, "--no-gif", "--out", path.join(root, "demo")]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, /^01 Open it%1B\]0;owned%07 02 Click everything x$/m);
    assert.doesNotMatch(run.stderr, /^02 Click/m);
    assert.doesNotMatch(run.stderr, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo's wait, and a step's pause, hold their seconds of the video whole
// (see holdWhole() in record.js): a move the page makes meanwhile that
// brings no page leaves the page that stayed on camera, and one that brings
// a page is followed within them, the page shown for the seconds left. With
// 0.1.4 a wait ended at the first move its page asked for: a page that
// asked for a refused address 3.3 s into wait: 10 had 3.3 s of it recorded,
// and one that asked for one every 500 ms through wait: 30 had a video of
// one frame (Chrome 155). Here a page whose button, once clicked, has it ask
// 3.6 s later, about 3 s into the wait: 6 that follows the click, for a
// refused address, for a mailto: address and for /next, another page of the
// site; the refused address asked during a wait's pause (wait: 1 with
// pause: 5); and one whose button has it ask for another refused address
// every 500 ms through wait: 10, and every 100 ms through wait: 6. Each
// wait is recorded as at least its seconds, less 0.3 s and 0.5 s, and 5 s
// past them at most, the moves are in the notes, and /next shows from inside the wait to its end. Where each
// move that brought no page was followed as a click's is, the video went
// back to the move each time, and the one every 100 ms held the wait until
// the run's time was up.
async function waitsHold(cases) {
  const page = (title, color, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;background:rgb(${color})"><h1 style="margin:40px;font:48px sans-serif">${title}</h1><button id="go" style="margin:40px;font:40px sans-serif">Go</button><script>${script}</script></body></html>`;
  const later = (target) => `document.getElementById("go").addEventListener("click", () => setTimeout(() => { location.href = ${JSON.stringify(target)}; }, 3600));`;
  const every = (ms) => `document.getElementById("go").addEventListener("click", () => { let n = 0; setInterval(() => { location.href = "http://10.0.0.1:8080/" + n++; }, ${ms}); });`;
  const { server, origin } = await serve((req, res) => {
    const html = { "Content-Type": "text/html; charset=utf-8" };
    if (req.url === "/refused") return res.writeHead(200, html).end(page("Refused", GREEN.join(","), later("http://10.0.0.1:8080/x")));
    if (req.url === "/mailto") return res.writeHead(200, html).end(page("Mail", GREEN.join(","), later("mailto:a@acme.example")));
    if (req.url === "/move") return res.writeHead(200, html).end(page("Move", GREEN.join(","), later("/next")));
    if (req.url === "/every") return res.writeHead(200, html).end(page("Every", GREEN.join(","), every(500)));
    if (req.url === "/often") return res.writeHead(200, html).end(page("Often", GREEN.join(","), every(100)));
    if (req.url === "/next") return res.writeHead(200, html).end(page("Next", BLUE.join(",")));
    res.writeHead(404).end();
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-waits-"));
  // pause: the wait holds one second and its pause the rest.
  const demo = (name, seconds, pause = false) =>
    new Promise((resolve) => {
      const steps = path.join(root, `${name}-${pause}.yaml`);
      const wait = pause ? `wait: 1\n    pause: ${seconds - 1}` : `wait: ${seconds}`;
      fs.writeFileSync(steps, `url: ${origin}/${name}\nsteps:\n  - visit: /${name}\n  - click: "#go"\n  - ${wait}\n`);
      const out = path.join(root, `${name}-${pause}`);
      const child = spawn(process.execPath, [CLI, "demo", "--steps", steps, "--no-gif", "--timeout", "200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr, json: status === 0 ? JSON.parse(fs.readFileSync(path.join(out, "steps.json"), "utf8")) : null }));
    });
  try {
    for (const [name, seconds, within, note, pause] of cases) {
      const run = await demo(name, seconds, pause);
      assert.equal(run.status, 0, `${name}: ${run.stderr.slice(-600)}`);
      const wait = run.json.steps.find((step) => step.action === "wait");
      const held = wait.end - wait.start;
      const why = `${name}${pause ? " (a pause)" : ""}: steps ${JSON.stringify(run.json.steps.map((step) => [step.action, step.start, step.end]))}, pages ${JSON.stringify(run.json.pages.map((one) => [one.url.replace(origin, ""), one.start, one.end]))}, notes ${JSON.stringify(run.json.notes)}`;
      // The wait holds its seconds: at least them, less a frame's margin
      // (6.000 to 6.001 s here at a load of about 20). Past them by 5 s at
      // most: a move that brings a page can take longer to follow than the
      // seconds left on a slower machine, which the wait then waits for, and
      // a wait held by every move it followed ran to the run's end.
      assert.ok(held >= seconds - within && held <= seconds + 5, `${name}: the wait was recorded as ${held.toFixed(3)} s. ${why}`);
      if (note) assert.ok(run.json.notes.some((one) => one.includes(note)), why);
      if (name === "move") {
        const next = run.json.pages.at(-1);
        assert.equal(next.url, `${origin}/next`, why);
        assert.ok(next.start > wait.start && next.start < wait.end - 1 && next.end >= wait.end, why);
      }
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("a demo's wait holds its seconds when the page moves meanwhile to a refused address, a mailto: address or another page", { skip: missing, timeout: 900_000 }, () =>
  waitsHold([
    ["refused", 6, 0.3, "The page tried to open http://10.0.0.1:8080/x, which is not on the public internet, and not on the host and port given: it was not opened, and the page stayed where it was."],
    ["mailto", 6, 0.3, "mailto:a@acme.example"],
    ["move", 6, 0.3, ""],
  ]));

test("a demo's pause holds its seconds when the page moves meanwhile, and a wait holds them when the page asks for a refused address every 500 ms or every 100 ms", { skip: missing, timeout: 900_000 }, () =>
  waitsHold([
    ["refused", 6, 0.3, "The page tried to open http://10.0.0.1:8080/x, which is not on the public internet, and not on the host and port given: it was not opened, and the page stayed where it was.", true],
    ["every", 10, 0.5, "The page tried to open http://10.0.0.1:8080/0, which is not on the public internet, and not on the host and port given: it was not opened, and the page stayed where it was."],
    ["often", 6, 0.5, "The page tried to open http://10.0.0.1:8080/0, which is not on the public internet, and not on the host and port given: it was not opened, and the page stayed where it was."],
  ]));

// A move asked within a wait that is still under way when its seconds are
// up is waited for off camera (see overtime() in record.js): a page it then
// brings shows for the seconds left after the move, the time it took to
// come left out of the video, and where it brings none the video goes on
// from the wait's end. Here a page whose button, once clicked, has it ask
// 3.6 s later, about 3 s into the wait: 6 that follows the click, for /slow,
// which answers 5 s after it is asked, and for /never, which never answers,
// so the demo stops the request 15 s after it was sent; /never also during
// a wait's pause (wait: 1 with pause: 5). A wait: 1 follows. Each wait is
// recorded as 6 s, the next step starts where it ends, and the video holds
// both; /slow shows from inside the wait to its end. Left to the step's end,
// to be followed as a click's is, the move took the video back to it: /slow
// had 3.3 s of the wait recorded, and with /never steps.json gave the wait
// its 6 s while the next step started 3 s before its end and the video
// ended 2 s before it (Chrome 155).
test("a demo's wait holds its seconds when a move asked within them is still under way at their end, to a page that comes after them or to one that never answers", { skip: missing, timeout: 900_000 }, async () => {
  const page = (title, color, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;background:rgb(${color})"><h1 style="margin:40px;font:48px sans-serif">${title}</h1><button id="go" style="margin:40px;font:40px sans-serif">Go</button><script>${script}</script></body></html>`;
  const later = (target) => `document.getElementById("go").addEventListener("click", () => setTimeout(() => { location.href = ${JSON.stringify(target)}; }, 3600));`;
  const held = [];
  const { server, origin } = await serve((req, res) => {
    const html = { "Content-Type": "text/html; charset=utf-8" };
    if (req.url === "/to-slow") return res.writeHead(200, html).end(page("Start", GREEN.join(","), later("/slow")));
    if (req.url === "/to-never") return res.writeHead(200, html).end(page("Start", GREEN.join(","), later("/never")));
    if (req.url === "/slow") return void setTimeout(() => res.writeHead(200, html).end(page("Slow", BLUE.join(","))), 5000);
    if (req.url === "/never") return void held.push(res);
    res.writeHead(404).end();
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-overtime-"));
  const demo = (name, pause) =>
    new Promise((resolve) => {
      const steps = path.join(root, `${name}-${pause}.yaml`);
      const wait = pause ? "wait: 1\n    pause: 5" : "wait: 6";
      fs.writeFileSync(steps, `url: ${origin}/${name}\nsteps:\n  - visit: /${name}\n  - click: "#go"\n  - ${wait}\n  - wait: 1\n`);
      const out = path.join(root, `${name}-${pause}`);
      const child = spawn(process.execPath, [CLI, "demo", "--steps", steps, "--no-gif", "--timeout", "200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr, json: status === 0 ? JSON.parse(fs.readFileSync(path.join(out, "steps.json"), "utf8")) : null }));
    });
  try {
    for (const [name, pause] of [["to-slow", false], ["to-never", false], ["to-never", true]]) {
      const run = await demo(name, pause);
      assert.equal(run.status, 0, `${name}: ${run.stderr.slice(-600)}`);
      const [, , wait, after] = run.json.steps;
      const why = `${name}${pause ? " (a pause)" : ""}: steps ${JSON.stringify(run.json.steps.map((step) => [step.action, step.start, step.end, step.opened || ""]))}, pages ${JSON.stringify(run.json.pages.map((one) => [one.url.replace(origin, ""), one.start, one.end]))}, video ${run.json.video.duration} s, notes ${JSON.stringify(run.json.notes)}`;
      assert.deepEqual([wait.action, after.action], ["wait", "wait"], why);
      assert.ok(Math.abs(wait.end - wait.start - 6) <= 0.3, `the wait was recorded as ${(wait.end - wait.start).toFixed(3)} s. ${why}`);
      assert.ok(Math.abs(after.start - wait.end) <= 0.05, `the next step starts at ${after.start} s, the wait ends at ${wait.end} s. ${why}`);
      // The video holds the frame each step ends on: its frames are counted
      // from the seconds, so it can last a few ms less than the last step.
      assert.ok(wait.endFrame <= run.json.video.frames && after.endFrame <= run.json.video.frames, `the video has ${run.json.video.frames} frames, the wait ends at frame ${wait.endFrame} and the next step at ${after.endFrame}. ${why}`);
      if (name === "to-slow") {
        const slow = run.json.pages.at(-1);
        assert.deepEqual([slow.url, wait.opened], [`${origin}/slow`, `${origin}/slow`], why);
        assert.ok(slow.start > wait.start + 2 && slow.start < wait.end - 2 && slow.end >= wait.end, why);
      } else {
        assert.deepEqual(run.json.pages.map((one) => one.url), [`${origin}/to-never`], why);
        assert.ok(run.json.notes.some((one) => one.startsWith(`A page asked for ${origin}/never, which gave no answer in`)), why);
      }
    }
  } finally {
    for (const res of held) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A visit's pause holds its seconds as a wait does (see holdWhole() in
// record.js): a page that moves on to another one within it is followed,
// and the page it brings shows for the seconds left. Here a page that sends
// itself on to /next 2.5 s after the demo first moves the pointer to the
// corner of its view, as it does at the end of making the page ready (see
// readyAt()), so the move comes within the first 2.5 s of visit: /start
// with pause: 5; a wait: 1 follows. The visit is recorded as 5 s, names
// /next as the page it opened, and the next step starts where it ends. Held
// as a click's pause is (see hold()), the pause ended at the move, and the
// visit was recorded as 2.4 s (Chrome 155).
test("a demo's visit holds its pause when the page moves on to another page within it", { skip: missing, timeout: 600_000 }, async () => {
  const page = (title, color, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;background:rgb(${color})"><h1 style="margin:40px;font:48px sans-serif">${title}</h1><script>${script}</script></body></html>`;
  const onward = 'let armed = false; addEventListener("mousemove", (event) => { if (armed || event.clientX < innerWidth - 4 || event.clientY < innerHeight - 4) return; armed = true; setTimeout(() => { location.href = "/next"; }, 2500); });';
  const { server, origin } = await serve((req, res) => {
    const html = { "Content-Type": "text/html; charset=utf-8" };
    if (req.url === "/start") return res.writeHead(200, html).end(page("Start", GREEN.join(","), onward));
    if (req.url === "/next") return res.writeHead(200, html).end(page("Next", BLUE.join(",")));
    res.writeHead(404).end();
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-visit-pause-"));
  try {
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: ${origin}/start\nsteps:\n  - visit: /start\n    pause: 5\n  - wait: 1\n`);
    const out = path.join(root, "demo");
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", "--steps", steps, "--no-gif", "--timeout", "200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.equal(run.status, 0, run.stderr.slice(-600));
    const json = JSON.parse(fs.readFileSync(path.join(out, "steps.json"), "utf8"));
    const [visit, after] = json.steps;
    const why = `steps ${JSON.stringify(json.steps.map((step) => [step.action, step.start, step.end, step.opened || ""]))}, pages ${JSON.stringify(json.pages.map((one) => [one.url.replace(origin, ""), one.start, one.end]))}`;
    assert.deepEqual([visit.action, after.action, visit.opened], ["visit", "wait", `${origin}/next`], why);
    assert.ok(Math.abs(visit.end - visit.start - 5) <= 0.3, `the visit was recorded as ${(visit.end - visit.start).toFixed(3)} s. ${why}`);
    assert.ok(Math.abs(after.start - visit.end) <= 0.05, `the next step starts at ${after.start} s, the visit ends at ${visit.end} s. ${why}`);
    const next = json.pages.find((one) => one.url === `${origin}/next`);
    assert.ok(next && next.start > visit.start && next.start < visit.end, why);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that moves on again as soon as it is made ready ends a demo's wait
// early (see holdWhole() and HOLD_PAGES in record.js): the wait follows two
// pages it brings, and the page its next move brings comes in as the step
// ends, as a page a click opens does. Followed with no bound, each page was
// made ready off camera in 11 to 13 s while the video gained about 0.3 s, so
// a page that reloaded itself 300 ms after its load event held wait: 3 for
// 155.5 s, and one that reloaded at its load event held it until the run's
// time was up, in runs of 180 s and 300 s alike (Chrome 155). Here a steps
// file of visit / and wait: 3 on a page that reloads itself 600 ms after the
// demo has made it ready, as the glide of a few pixels that ends ready()
// tells it (see measure() in record.js): the demo is made, and a preload
// notes the steps, the wait's hold and the pages followed, and fails the
// step at a third page followed within the hold, so a hold with no bound
// fails the test in those words. Not a page that reloads itself 300 ms after
// its load event, as here before: such a page is replaced while ready()
// still makes it ready, at every depth, so none of its pages is made ready,
// and since the last depth takes the document such a move brought as one
// not made ready (see lastDepth()), a demo of it stops in the words for a
// page that cannot be recorded, where the window had started on that
// document as it came. The demo's 600 s and the test's 900 s hold for a
// machine several times slower.
test("a demo's wait on a page that keeps reloading itself follows two pages, ends there and the demo is made", { skip: missing, timeout: 900_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Again</title><script>const seen = []; addEventListener("scroll", () => { seen.push(Math.round(scrollY)); if (seen.length > 3) seen.shift(); if (seen.join() === "12,6,0") setTimeout(() => location.reload(), 600); });</script></head><body style="margin:0;background:rgb(${GREEN.join(",")})"><h1 style="margin:40px;font:48px sans-serif">Again</h1><div style="height:2000px"></div></body></html>`);
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-again-"));
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n  - wait: 3\n`);
  const told = path.join(root, "told.txt");
  const preload = path.join(root, "told.js");
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  fs.writeFileSync(
    preload,
    `const fs = require("fs");
const { Recorder } = require(${JSON.stringify(path.join(lib, "record"))});
const tell = (line) => fs.appendFileSync(${JSON.stringify(told)}, line + "\\n");
const run = Recorder.prototype.run;
const holdWhole = Recorder.prototype.holdWhole;
let holding = 0;
let followed = 0;
Recorder.prototype.run = function (step) {
  tell("step " + step.action);
  return run.call(this, step);
};
Recorder.prototype.holdWhole = async function (...args) {
  holding++;
  tell("hold");
  try {
    return await holdWhole.apply(this, args);
  } finally {
    holding--;
    tell("held");
  }
};
for (const name of ["follow", "back"]) {
  const real = Recorder.prototype[name];
  Recorder.prototype[name] = function (...args) {
    tell(name + (holding ? " in the hold" : ""));
    if (holding && ++followed > 2) throw new Error("the wait's hold followed a third page");
    return real.apply(this, args);
  };
}
`,
  );
  const out = path.join(root, "out");
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--require", preload, CLI, "demo", "--steps", steps, "--no-gif", "--timeout", "600", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    const lines = fs.existsSync(told) ? fs.readFileSync(told, "utf8").trim().split("\n") : [];
    assert.equal(run.status, 0, `${run.stderr.slice(-600)}\n${lines.join(", ")}`);
    const json = JSON.parse(fs.readFileSync(path.join(out, "steps.json"), "utf8"));
    const wait = json.steps.find((step) => step.action === "wait");
    const why = `noted ${lines.join(", ")}; steps ${JSON.stringify(json.steps.map((step) => [step.action, step.start, step.end, step.opened || ""]))}`;
    // The wait's step: what it followed before its hold, from where the
    // visit left the page, then its hold, which follows two pages, and what
    // the step follows after it: the page the hold left, and a document that
    // came with nothing announced meanwhile, as after a click's page (see
    // runStep() in record.js).
    const step = lines.slice(lines.indexOf("step wait"));
    const inHold = step.slice(step.indexOf("hold") + 1, step.indexOf("held"));
    const after = step.slice(step.indexOf("held") + 1);
    assert.deepEqual([step.filter((line) => line === "hold").length, inHold.length, inHold.every((line) => line.endsWith(" in the hold"))], [1, 2, true], why);
    assert.ok(after.length >= 1 && after.length <= 2 && after.every((line) => /^(follow|back)$/.test(line)), why);
    assert.equal(wait.opened, `${origin}/`, why);
    assert.ok(wait.end - wait.start < 3, `the wait was recorded as ${(wait.end - wait.start).toFixed(3)} s. ${why}`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that reloads itself at its load event cannot be recorded, and a
// demo of it stops in words that say so (see READY_TRIES in record.js):
// each time the demo makes it ready, ready() follows the reload twice, and at
// its last depth the page is replaced by a reload whose request came while
// the demo still followed the one before, so that nothing announced it to
// the demo (Chrome 155). The first time, that document is left to back(); the
// second time running, the demo stops. Where a depth's reload was asked only
// once the demo had stopped waiting for the one before, it is announced, and
// that round does not count, so the stop can come a round later, at the wait:
// in 1 of 16 runs here. With no bound the demo made one page ready after
// another for 6.5 to 7.7 minutes and ended in "No frame was recorded.", in a
// demo of a single frame, or in "Not attached to an active page", Chrome's
// answer to the restart of the screencast as the page reloaded. Here a steps
// file of visit / and wait: 3 on such a page, with a preload that notes each
// run of ready() at its last depth and fails the step at a seventh, so a demo
// with no bound fails the test in those words and one that stops at the
// first such round fails it by the count, and that has the tab answer the
// restart of the screencast so whenever a document is not made ready yet, as
// Chrome did, so a demo that still asks for one then fails it in Chrome's
// words. Each run of ready() on this page took 20 to 55 s, and the demo
// stopped 87 to 273 s in, four runs at once (Chrome 155): the demo's 1,200 s
// and the test's 1,500 s hold for a machine several times slower.
test("a demo of a page that reloads itself at its load event stops in words that say the page cannot be recorded", { skip: missing, timeout: 1_500_000 }, async () => {
  const { READY_TRIES } = require("../skills/easyscreenshotkit/scripts/lib/record");
  const { server, origin } = await serve((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Reload</title><script>addEventListener("load", () => location.reload());</script></head><body style="margin:0;background:rgb(${GREEN.join(",")})"><h1 style="margin:40px;font:48px sans-serif">Reload</h1><div style="height:2000px"></div></body></html>`);
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-reload-"));
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n  - wait: 3\n`);
  const told = path.join(root, "told.txt");
  const preload = path.join(root, "told.js");
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  fs.writeFileSync(
    preload,
    `const fs = require("fs");
const { Recorder } = require(${JSON.stringify(path.join(lib, "record"))});
const tell = (line) => fs.appendFileSync(${JSON.stringify(told)}, line + "\\n");
const open = Recorder.prototype.open;
Recorder.prototype.open = async function (...args) {
  await open.apply(this, args);
  const send = this.tab.send;
  this.tab.send = (method, ...rest) => {
    if (method === "Page.startScreencast" && this.unready) return Promise.reject(new Error("Not attached to an active page"));
    return send.call(this.tab, method, ...rest);
  };
};
const ready = Recorder.prototype.ready;
let last = 0;
Recorder.prototype.ready = async function (depth = 0) {
  if (depth !== 2) return ready.call(this, depth);
  if (++last > 6) throw new Error("ready() made the page ready at its last depth a seventh time");
  const page = await ready.call(this, depth);
  tell("last depth: " + this.replaced + " running, " + this.frames.length + " frames kept");
  return page;
};
`,
  );
  const out = path.join(root, "out");
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--require", preload, CLI, "demo", "--steps", steps, "--no-gif", "--timeout", "1200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    const lines = fs.existsSync(told) ? fs.readFileSync(told, "utf8").trim().split("\n").filter(Boolean) : [];
    const why = `${run.stderr.slice(-600)}\nnoted ${lines.join(", ")}`;
    assert.equal(run.status, 1, why);
    const end = run.stderr.trim().split("\n").pop();
    const words = `${origin}/ moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`;
    assert.ok([`easyscreenshotkit demo: step 1 (visit): ${words}`, `easyscreenshotkit demo: step 2 (wait): ${words}`].includes(end), why);
    // The runs at the last depth that ended, each but the one that stopped
    // the demo: one at least, as the first such round goes to back().
    assert.ok(lines.length >= READY_TRIES - 1 && lines.length <= 5, why);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that refreshes itself some seconds after it has loaded, here by a
// meta refresh of 2 s, is replaced while the demo still gets it ready, each
// time, as getting a page ready took the demo 11 to 13 s on Chrome 155: a
// demo of it stops in the words for a page that cannot be recorded, as the
// README says (see lastDepth() in record.js). Returned as made ready, the
// page the last depth began on had the window start on the document that
// came, as the site sent it, and 0.1.4 recorded such a page so. On Chrome
// 155 demos of a page with a meta refresh of 2, 5, 8 and 15 s stopped so,
// each about 141 s in at a load of about 10, and one of 30 s was recorded.
// The demo's 1,200 s and the test's 1,500 s hold for a machine several
// times slower.
test("a demo of a page with a meta refresh of 2 s stops in words that say the page cannot be recorded", { skip: missing, timeout: 1_500_000 }, async () => {
  let loads = 0;
  const { server, origin } = await serve((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>Board</title></head><body><h1>Status board</h1><p>Load ${++loads}</p></body></html>`);
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-refresh-"));
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n  - wait: 3\n`);
  const out = path.join(root, "out");
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", "--steps", steps, "--no-gif", "--timeout", "1200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    const why = `${run.stderr.slice(-600)}\nthe page was served ${loads} times`;
    assert.equal(run.status, 1, why);
    const end = run.stderr.trim().split("\n").pop();
    const words = `${origin}/ moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`;
    assert.ok([`easyscreenshotkit demo: step 1 (visit): ${words}`, `easyscreenshotkit demo: step 2 (wait): ${words}`].includes(end), why);
    assert.equal(fs.existsSync(path.join(out, "steps.json")), false, why);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo of /a and /b that send themselves on to each other, delay ms after
// their load events, by a steps file of visit /a and wait: 3. A preload has
// the tab answer every restart of the stream "Not attached to an active
// page", as Chrome 155 did at random as such a page was replaced (see
// replacedAtRestart() in record.js), and with history, also every read of
// the page's history while the demo first makes a page ready at the first
// depth, as Chrome refused such a read (see ready()); so a demo that lets
// that answer out ends in Chrome's words wherever it is refused. The
// preload notes each refusal and each run of ready() at its last depth, and
// fails the step at a seventh run there, so a demo with no bound ends in
// those words. Gives the demo's exit status and last line, what the preload
// noted, the end of its stderr with those notes (why), and the words of a
// stop at READY_TRIES at a step, for each page.
const pingPong = async (delay, { history = false } = {}) => {
  const { server, origin } = await serve((req, res) => {
    const other = req.url === "/a" ? "/b" : "/a";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page ${req.url}</title><script>addEventListener("load", () => setTimeout(() => { location.href = "${other}"; }, ${delay}));</script></head><body style="margin:0;background:rgb(${GREEN.join(",")})"><h1 style="margin:40px;font:48px sans-serif">Page ${req.url}</h1><div style="height:2000px"></div></body></html>`);
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-pingpong-"));
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /a\n  - wait: 3\n`);
  const told = path.join(root, "told.txt");
  const preload = path.join(root, "told.js");
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  fs.writeFileSync(
    preload,
    `const fs = require("fs");
const { Recorder } = require(${JSON.stringify(path.join(lib, "record"))});
const tell = (line) => fs.appendFileSync(${JSON.stringify(told)}, line + "\\n");
const open = Recorder.prototype.open;
Recorder.prototype.open = async function (...args) {
  await open.apply(this, args);
  const send = this.tab.send;
  this.tab.send = (method, ...rest) => {
    if (method === "Page.getNavigationHistory" && this.refuseHistory) {
      tell("history refused");
      return Promise.reject(new Error("Not attached to an active page"));
    }
    if (method !== "Page.startScreencast") return send.call(this.tab, method, ...rest);
    tell("refused");
    return Promise.reject(new Error("Not attached to an active page"));
  };
};
const ready = Recorder.prototype.ready;
let last = 0;
let first = true;
Recorder.prototype.ready = async function (depth = 0) {
  this.refuseHistory = ${history} && depth === 0 && first;
  if (depth === 0) first = false;
  if (depth !== 2) return ready.call(this, depth);
  if (++last > 6) throw new Error("ready() made the page ready at its last depth a seventh time");
  const page = await ready.call(this, depth);
  tell("last depth: " + this.replaced + " running");
  return page;
};
`,
  );
  const out = path.join(root, "out");
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--require", preload, CLI, "demo", "--steps", steps, "--no-gif", "--timeout", "1200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    const lines = fs.existsSync(told) ? fs.readFileSync(told, "utf8").trim().split("\n").filter(Boolean) : [];
    const words = (step) => ["/a", "/b"].map((at) => `easyscreenshotkit demo: ${step}: ${origin}${at} moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`);
    return { status: run.status, end: run.stderr.trim().split("\n").pop(), lines, why: `${run.stderr.slice(-600)}\nnoted ${lines.join(", ")}`, words };
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
};

// /a and /b that send themselves on to each other at their load events
// cannot be recorded either, and a demo of them stops in the same words
// (see READY_TRIES in record.js). Each time the demo makes one ready, the
// other replaces it: mostly while ready() still makes it ready, else as the
// recording is about to go on from it. Chrome 155 answered the restart of
// the stream, or a read of the page made ready, "Not attached to an active
// page" in some runs, as the page was replaced. Let out, that answer ended
// the demo in those words in 5 of 14 runs, from the restart, and in 2 of 37
// from a read once the restart was taken care of. Here such a demo, with
// every restart of the stream refused (see pingPong()), checks the words a
// real page of that kind ends in: in most runs both rounds stop inside
// ready() and no restart is sent, so this case pins neither the refused
// restart nor the refused read: the 300 ms case below pins the refused read,
// and a stand-in in shots.test.js the refused restart. Each run of ready()
// on these pages took 12 to 47 s alone, and the test 85 to 116 s
// in 20 runs four at once (Chrome 155): the demo's 1,200 s and the test's
// 1,500 s hold for a machine several times slower.
test("a demo of pages that send themselves on to each other at their load events stops in words that say the page cannot be recorded", { skip: missing, timeout: 1_500_000 }, async () => {
  const demo = await pingPong(0);
  assert.equal(demo.status, 1, demo.why);
  assert.ok([...demo.words("step 1 (visit)"), ...demo.words("step 2 (wait)")].includes(demo.end), demo.why);
  assert.ok(demo.lines.filter((line) => line.startsWith("last depth")).length <= 5, demo.why);
});

// The same 300 ms after their load events, with the reads of the page's
// history refused while the demo first makes a page ready at the first
// depth. That refusal is taken as the page replaced (see ready() in
// record.js), and the page that came is made ready at the next depth. The
// page moves on again at each depth, so the last depth takes the document
// its move brought as one not made ready (see lastDepth()), or one comes
// before the stream restarts (see fresh()), and each such round counts:
// the visit's step stops in the words, mostly before any restart of the
// stream, which the browser refuses here where one is sent (see
// replacedAtRestart(), which the stand-in in shots.test.js pins). A demo
// that lets either answer out fails the test in Chrome's words at the
// first. Here 26 to 42 s in 20 runs four at once (Chrome 155): the demo's
// 1,200 s and the test's 1,500 s hold for a machine several times slower.
test("a demo of pages that send themselves on to each other 300 ms after their load events, whose reads and restarts of the stream the browser refuses as for a page being replaced, stops in the visit's step in words that say the page cannot be recorded", { skip: missing, timeout: 1_500_000 }, async () => {
  const { READY_TRIES } = require("../skills/easyscreenshotkit/scripts/lib/record");
  const demo = await pingPong(300, { history: true });
  assert.equal(demo.status, 1, demo.why);
  assert.ok(demo.words("step 1 (visit)").includes(demo.end), demo.why);
  const refused = demo.lines.filter((line) => line === "refused").length;
  assert.ok(demo.lines.includes("history refused") && refused <= READY_TRIES, demo.why);
});

// The same 50 ms after their load events, with nothing refused by a
// preload: each page is replaced as the demo makes it ready, or once ready()
// has ended and before the stream restarts, where a document nothing
// announced comes in the moment between (see fresh() in record.js), and that
// round counts toward READY_TRIES too. Uncounted, 2 of 4 such demos ended
// otherwise than in the words: one in "No frame was recorded.", and one was
// made of three pages of 0.3 s each (Chrome 155). The demo's 1,200 s and
// the test's 1,500 s hold for a machine several times slower, as above.
test("a demo of pages that send themselves on to each other 50 ms after their load events stops in words that say the page cannot be recorded", { skip: missing, timeout: 1_500_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    const other = req.url === "/a" ? "/b" : "/a";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page ${req.url}</title><script>addEventListener("load", () => setTimeout(() => { location.href = "${other}"; }, 50));</script></head><body style="margin:0;background:rgb(${GREEN.join(",")})"><h1 style="margin:40px;font:48px sans-serif">Page ${req.url}</h1><div style="height:2000px"></div></body></html>`);
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-pingpong50-"));
  try {
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: ${origin}/a\nsteps:\n  - visit: /a\n  - wait: 3\n`);
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", "--steps", steps, "--no-gif", "--timeout", "1200", "--out", path.join(root, "demo")]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    const end = run.stderr.trim().split("\n").pop();
    const words = ["step 1 (visit)", "step 2 (wait)"].flatMap((step) => ["/a", "/b"].map((at) => `easyscreenshotkit demo: ${step}: ${origin}${at} moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`));
    assert.equal(run.status, 1, run.stderr.slice(-600));
    assert.ok(words.includes(end), run.stderr.slice(-600));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A tour keeps a page where it landed (see pickPages() in tour.js), which a
// site's redirect can make as long as it likes: its steps' labels, which
// steps.json, demo.yaml and the summary print, and the note of a page left
// out for time name it by its first 200 characters, of whole characters, an
// emoji at the cut left out (see shownAddress() in address.js); the visit
// keeps the whole address, which opens the page. Here with stand-ins for the
// recorder and the run's clock: a page at a path of 12,000 characters, one
// whose 200th character is the first half of an emoji, and the long one left
// out for time.
test("a tour names a page at a long address by its first 200 characters in its steps' labels and in the note of a page left out for time", async () => {
  const recorder = { viewport: { width: 1600, height: 900 }, factor: 1, eval: async (expression) => (expression === SECTIONS ? { max: 900, tops: [] } : 0), locate: async () => null, scrollState: async () => ({ y: 0 }) };
  const far = `https://acme.com/b/${"x".repeat(12_000)}`;
  const smile = `https://acme.com/${"y".repeat(198)}%F0%9F%98%80z`;
  const steps = [];
  setTimeLimit(300_000);
  try {
    for await (const step of tourSteps(recorder, [{ url: far, kind: "other" }, { url: smile }])) steps.push(step);
  } finally {
    setTimeLimit(120_000);
  }
  assert.deepEqual(
    steps.filter((step) => step.action === "visit").map((step) => [step.url, step.label]),
    [
      [far, `Open ${`/b/${"x".repeat(12_000)}`.slice(0, 200)}`],
      [smile, `Open /${"y".repeat(198)}`],
    ],
  );
  // 22 s of the run left and 15 kept: after the home page, which takes 6.6 s
  // with its wait, there is no room for the next.
  let now = 0;
  let budget = 22_000;
  const left = [];
  setTimeLimit(budget);
  try {
    for await (const step of tourSteps(recorder, [{ url: "https://acme.com/", kind: "home" }, { url: far }], { reserve: 15_000, left, clock: () => now })) {
      const ms = step.action === "visit" ? 5_000 : step.seconds * 1000;
      now += ms;
      budget -= ms;
      setTimeLimit(budget);
    }
  } finally {
    setTimeLimit(120_000);
  }
  assert.deepEqual(left, [{ url: far.slice(0, 200), reason: "time ran out; give more with --timeout" }]);
});

// The same with the real browser and the whole demo: a tour whose --page is
// sent on by a redirect to a path of 12,000 characters, the home page
// linking nothing, so the tour visits it. The step's label in steps.json and
// demo.yaml, and its line in the summary, name it by the path's first 200
// characters, and demo.yaml's visit keeps the whole address. Named whole,
// the label had 12,008 characters and the summary's line 12,017 (Chrome
// 155).
test("a demo's tour names a page that a redirect sent to a long address by its first 200 characters in its step's label and the summary", { skip: missing, timeout: 300_000 }, async () => {
  const far = `/b/${"x".repeat(12_000)}`;
  const tall = (title, more = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0"><main><h1 style="margin:40px;font:48px sans-serif">${title}</h1><p>Words about ${title}.</p>${more}<div style="height:2400px;background:rgb(30,120,200)"></div></main></body></html>`;
  const { server, origin } = await serve((req, res) => {
    const html = { "Content-Type": "text/html; charset=utf-8" };
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (req.url === "/") return res.writeHead(200, html).end(tall("Home"));
    if (req.url === "/a") return res.writeHead(302, { Location: far }).end();
    if (req.url.startsWith("/b/")) return res.writeHead(200, html).end(tall("Bee"));
    res.writeHead(404).end();
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-landed-"));
  try {
    const out = path.join(root, "out");
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", `${origin}/`, "--page", "/a", "--pages", "2", "--no-gif", "--timeout", "240", "--out", out]);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(run.status, 0, run.stderr.slice(-600));
    const label = `Open ${far.slice(0, 200)}`;
    const json = JSON.parse(fs.readFileSync(path.join(out, "steps.json"), "utf8"));
    const visit = json.steps.filter((step) => step.action === "visit").at(-1);
    assert.equal(visit.label, label, JSON.stringify(json.steps.map((step) => [step.action, String(step.label).slice(0, 60)])));
    const longest = (text) => Math.max(...text.split("\n").map((line) => line.length));
    assert.ok(longest(run.stdout) < 300, `the summary has a line of ${longest(run.stdout)} characters`);
    assert.ok(run.stdout.includes(`  ${label}\n`), run.stdout.slice(0, 1200));
    const yaml = fs.readFileSync(path.join(out, "demo.yaml"), "utf8");
    assert.ok(yaml.includes(`    label: "${label}"\n`), yaml.slice(0, 1200));
    assert.ok(yaml.includes(`  - visit: "${origin}${far}"\n`), "demo.yaml's visit does not keep the whole address");
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
