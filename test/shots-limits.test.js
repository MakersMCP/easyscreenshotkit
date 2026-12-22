"use strict";

// Limits of a run, in a real headless browser (skipped when none is
// installed) and with stand-ins: a page that crashes, moves on or reloads
// as it is taken, or keeps its script busy; a site's words that act on a
// terminal; a profile that grows past 1 GiB; a demo's holds; and a long
// address, named in notes and printed lines by its first 200 characters.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { takeShots, DEVICES } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { findChrome, launch, openTab, closeTab, navigate, screenshot, folderSize, storedWords, STORED_FILES, STORED_EVERY_MS, BARRED, CRASHED } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { setTimeLimit, timeLeft, sleep } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { Recorder, NAV_HOLD, DOC_WAIT_MS, HOLD_PAGES } = require("../skills/easyscreenshotkit/scripts/lib/record");
const { refusalNotes, pageEntries } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { findFfmpeg } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { pngText } = require("../skills/easyscreenshotkit/scripts/lib/png");
const { pngOf, serve, tempProblem, missingOnCi, reloadingBrowser, onTestClock } = require("./helpers");
const { WHITE, SKY, page, fixture, runCli, tempDir, stopCli, turn, navigating, unreachedBy, filesTab, noOpenssl, takingFiles } = require("./shots-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

// A temp folder the kit starts no browser from skips every test that
// starts one, real or a stand-in, with the kit's own reason (see
// helpers.js tempProblem).
const noTemp = tempProblem();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp;

// A page of the kit's own whose tab's process ends as it loads, as the
// demo's frames page can when the system kills that process for its memory,
// is a tab that crashed, which the demo names as such: the browser's word
// for the navigation, net::ERR_ABORTED, comes a moment before the one for
// the crash, and the demo stopped in the first, naming the kit's own file.
// Here a browser stands in for the real one: its tab of the kit's own, as
// openTab() opens it, answers the navigation with net::ERR_ABORTED and says
// 150 ms later that it crashed (Inspector.targetCrashed), as a tab whose
// renderer is killed before its page has come does; openTab() hears that
// word, and navigate() waits for it.
test("a page of the kit's own whose tab crashes as it loads is said to have crashed", async () => {
  // A tab's session as the browser's connection gives one, with its events
  // and its calls, which answer at once; navigate answers as `answer` says.
  const stand = (answer) => {
    const listeners = new Map();
    const tab = {
      over: new Promise(() => {}),
      on: (method, listener) => listeners.set(method, [...(listeners.get(method) || []), listener]),
      off: (method, listener) => listeners.set(method, (listeners.get(method) || []).filter((one) => one !== listener)),
      emit: (method, params) => (listeners.get(method) || []).forEach((listener) => listener(params)),
      send: async (method) => (method === "Page.navigate" ? answer(tab) : method === "Runtime.evaluate" ? { result: {} } : {}),
      fail: (message) => (tab.failed = message),
      close() {},
      closed: () => false,
    };
    return { guard: null, userAgent: "", owners: new Map(), browser: { on() {}, off() {}, send: async (method) => (method === "Target.createTarget" ? { targetId: "kit-tab" } : method === "Target.attachToTarget" ? { sessionId: "kit-session" } : {}), session: () => tab } };
  };
  const DEVICE = { width: 1200, height: 800, scale: 1, mobile: false, touch: false, agent: "desktop" };
  const crashing = stand((tab) => {
    setTimeout(() => tab.emit("Inspector.targetCrashed", {}), 150);
    return { errorText: "net::ERR_ABORTED", loaderId: "kit-loader" };
  });
  const tab = await openTab(crashing, DEVICE, { own: true });
  await assert.rejects(navigate(tab, "https://easyscreenshotkit.invalid/frames/compose.html"), { message: CRASHED });
  assert.equal(tab.failed, CRASHED);
  // One that failed with no crash keeps the browser's words.
  const still = await openTab(stand(() => ({ errorText: "net::ERR_FILE_NOT_FOUND" })), DEVICE, { own: true });
  await assert.rejects(navigate(still, "https://easyscreenshotkit.invalid/frames/compose.html"), { message: "Could not open https://easyscreenshotkit.invalid/frames/compose.html: net::ERR_FILE_NOT_FOUND." });
});

// A screenshot asked just before the tab's page moves on to another
// document (EREGRESS-1): on Chrome 155 it got no answer once the new
// document had committed, and the kit waited out its 60 s. Here a tab
// stands in for the browser's, as openTab() opens it, whose screenshot is
// never answered and whose page commits another document 20 ms after it is
// asked: the screenshot is let go a second after that, MOVED_MS, and fails
// with moved set, as the run then takes the page anew. A frame of the page
// that moves on, as an ad does, leaves the screenshot to its answer.
test("a screenshot under way as the tab's page moves on to another document is let go as moved, a second later", { timeout: 30_000 }, async (t) => {
  const stand = (capture) => {
    const listeners = new Map();
    const tab = {
      over: new Promise(() => {}),
      on: (method, listener) => listeners.set(method, [...(listeners.get(method) || []), listener]),
      off: (method, listener) => listeners.set(method, (listeners.get(method) || []).filter((one) => one !== listener)),
      emit: (method, params) => (listeners.get(method) || []).forEach((listener) => listener(params)),
      send: async (method, params, ms, options = {}) => (method === "Page.captureScreenshot" ? capture(tab, options) : method === "Runtime.evaluate" ? { result: {} } : {}),
      fail: (message) => (tab.failed = message),
      close() {},
      closed: () => false,
    };
    return { guard: null, userAgent: "", owners: new Map(), browser: { on() {}, off() {}, send: async (method) => (method === "Target.createTarget" ? { targetId: "kit-tab" } : method === "Target.attachToTarget" ? { sessionId: "kit-session" } : {}), session: () => tab } };
  };
  const DEVICE = { width: 1200, height: 800, scale: 1, mobile: false, touch: false, agent: "desktop" };
  // Never answered: settles only when the kit lets it go (until).
  const unanswered = (tab, { until }) => {
    setTimeout(() => tab.emit("Page.frameNavigated", { frame: { id: "kit-tab", loaderId: "L2", url: "https://acme.com/" } }), 20);
    return new Promise((resolve) => until && until.then(() => resolve({ unanswered: true })));
  };
  // The kit's wait a second after the move holds no process open (unref),
  // as the browser's connection does in a run: this stands in for it.
  const alive = setInterval(() => {}, 1_000);
  t.after(() => clearInterval(alive));
  const tab = await openTab(stand(unanswered), DEVICE);
  const asked = Date.now();
  await assert.rejects(screenshot(tab, { format: "png" }, 60_000), (err) => err.moved === true && err.message === "The page moved on to another document as it was captured.");
  const ms = Date.now() - asked;
  // MOVED_MS, a second, is waited first: let go 1,022 ms after the move here
  // (a load of about 20), and the 4 s more hold on a machine many times
  // slower, where one not let go waited out its 60 s.
  assert.ok(ms >= 1_000 && ms < 5_000, `let go after ${ms} ms`);
  assert.equal(tab.captures.size, 0);
  // A frame of the page that moves on: the answer that comes 1.5 s later is
  // the screenshot's.
  const framed = (tab, { until }) => {
    setTimeout(() => tab.emit("Page.frameNavigated", { frame: { id: "ad", parentId: "kit-tab", loaderId: "L3", url: "https://ads.example/" } }), 20);
    return new Promise((resolve) => {
      setTimeout(() => resolve({ data: "aGk=" }), 1_500);
      if (until) until.then(() => resolve({ unanswered: true }));
    });
  };
  const other = await openTab(stand(framed), DEVICE);
  assert.deepEqual(await screenshot(other, { format: "png" }, 60_000), { data: "aGk=" });
  // One answered before the move is the answer, and the move after it lets
  // nothing go.
  const answered = await openTab(stand(async () => ({ data: "b2s=" })), DEVICE);
  assert.deepEqual(await screenshot(answered, { format: "png" }, 60_000), { data: "b2s=" });
  answered.emit("Page.frameNavigated", { frame: { id: "kit-tab", loaderId: "L4", url: "https://acme.com/" } });
  assert.equal(answered.captures.size, 0);
});

// A page that reloads itself by script right after the kit asks for a
// screenshot of it (EREGRESS-1, see screenshot() in chrome.js and MOVES in
// shots.js): with 0.1.4 that screenshot got no answer on Chrome 155, so a run
// waited its 60 s and then failed for the address given, or left a --page
// out as too slow, while the page went on loading. A browser behind a relay
// does it (see reloadingBrowser() in helpers.js). The page is taken anew:
// the address given, in under 50 s, a --page, a whole page at its second
// screen in the last round, and a page that reloads at its first three
// screenshots, the third in the last round. One that reloads at every screenshot has that size left
// out once it was taken anew MOVES more times in the last round, with a note
// that says so: a --page so is left out with those words, and the address
// given so fails the run in them, each in a bounded time.
test("a page that reloads itself right after a screenshot is asked for is taken anew, and one that does so at every screenshot has that size left out with a note", { skip: noBrowser, timeout: 900_000 }, async () => {
  const root = tempDir();
  const { server, origin } = await serve((req, res) => {
    const at = req.url.split("?")[0];
    const named = { "/": "Acme", "/features": "Features" }[at];
    if (named) return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(named, `<main><h1>${named}</h1><div style="height:2600px;background:rgb(0,120,200)"></div></main>`));
    res.writeHead(404).end("not found");
  });
  const saved = process.env.CHROME_PATH;
  // The browser each case's relay starts, found before any case points
  // CHROME_PATH at its relay. Found in each case, it was the case before's
  // relay, so each relay started all those before it and every relay's
  // reloads reached the page: the third case's page, meant to reload at its
  // first three screenshots, reloaded 7 times, at its first four, and was
  // taken at its fifth, in the last round it had (see MOVES in shots.js). A
  // reload asked while another was under way ran in the document after it,
  // later still on a loaded machine: there the third case failed, its size
  // left out (0.2.0's release suite at 821c055, ffmpeg 8.0.1), and the
  // every-page case left /features out after 4 of its own 5 reloads, once in
  // 20 runs here beside a load of 30 to 50.
  const browser = findChrome();
  const RELOADED = "the page moved on or reloaded as it was captured, each time it was taken anew";
  // Whether a screenshot after the nth was answered: the page was taken anew.
  // The relay keeps from the kit the answer of each screenshot it reloaded
  // the page after (see reloadingBrowser()), so a reload that commits late
  // lets none go: with that answer passed on, the every-page case took
  // /features in the whole suite on a loaded machine, as the page was
  // captured before its reload came.
  const answeredAfter = (lines, n) => lines.some((line) => Number((/^screenshot (\d+) answered$/.exec(line) || [])[1]) > n);
  const run = async (name, relayed, options = {}) => {
    const relay = reloadingBrowser(path.join(root, name), browser, relayed);
    process.env.CHROME_PATH = relay.browser;
    const started = Date.now();
    try {
      const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, name, "shots"), pages: 1, sizes: "desktop", timeLimit: 120_000, ...options });
      return { manifest, ms: Date.now() - started, reloads: relay.reloads() };
    } catch (err) {
      return { err, ms: Date.now() - started, reloads: relay.reloads() };
    }
  };
  try {
    const given = await run("given", { first: 1 });
    assert.ok(given.manifest, given.err && given.err.message);
    // The run took 13.4 s here (a load of about 20), where a screenshot lost
    // to the reload was waited for its 60 s: 50 s holds on a machine nearly
    // four times slower.
    assert.ok(given.ms < 50_000, `the run took ${given.ms} ms`);
    assert.deepEqual(given.manifest.pages.map((p) => p.shots.map((s) => s.file)), [["01-home-desktop.png"]]);
    assert.ok(given.reloads.includes("reload after screenshot 1") && answeredAfter(given.reloads, 1), given.reloads.join("\n"));
    const asked = await run("page", { page: "/features$", first: 1 }, { pages: 2, extra: ["/features"] });
    assert.ok(asked.manifest, asked.err && asked.err.message);
    assert.deepEqual(asked.manifest.pages.map((p) => new URL(p.url).pathname), ["/", "/features"]);
    assert.ok(asked.reloads.includes("reload after screenshot 1"), asked.reloads.join("\n"));
    // A whole page: reloaded at its first screen in the first two rounds,
    // then at its second screen in the last round, where a later screen that
    // failed otherwise would have cut it there.
    const whole = await run("whole", { first: 1, last: 2, at: [4] }, { sizes: "full" });
    assert.ok(whole.manifest, whole.err && whole.err.message);
    const [full] = whole.manifest.pages[0].shots;
    assert.deepEqual([full.size, full.truncated], ["full", false]);
    assert.ok(full.cssHeight >= 2600, `the whole page is ${full.cssHeight} px high`);
    assert.ok(whole.reloads.includes("reload after screenshot 4") && answeredAfter(whole.reloads, 4), whole.reloads.join("\n"));
    const third = await run("third", { first: 1, last: 3 });
    assert.ok(third.manifest, third.err && third.err.message);
    assert.deepEqual(third.manifest.pages[0].shots.map((s) => s.file), ["01-home-desktop.png"]);
    assert.ok(third.reloads.includes("reload after screenshot 3") && answeredAfter(third.reloads, 3), third.reloads.join("\n"));
    // The two runs of a page that reloads at every screenshot took 31 s and
    // 25 s here (a load of about 30), the kit's own waits for each round of
    // the page most of it: each is given 300 s and held to 250 s, which holds
    // on a machine eight times slower, where 0.1.4 waited 60 s for each
    // screenshot lost to the reload.
    const everyPage = await run("every-page", { page: "/features$", first: 1, last: 1_000 }, { pages: 2, extra: ["/features"], timeLimit: 300_000 });
    assert.ok(everyPage.manifest, everyPage.err && everyPage.err.message);
    assert.deepEqual(everyPage.manifest.pages.map((p) => new URL(p.url).pathname), ["/"]);
    assert.deepEqual(everyPage.manifest.skipped, [{ url: `${origin}/features`, reason: RELOADED }]);
    assert.ok(everyPage.manifest.notes.includes(`${origin}/features was asked for but not taken: ${RELOADED}.`), everyPage.manifest.notes.join("\n"));
    assert.equal(everyPage.reloads.filter((line) => line.startsWith("reload after")).length, 5);
    assert.ok(everyPage.ms < 250_000, `the run took ${everyPage.ms} ms`);
    const every = await run("every", { first: 1, last: 1_000 }, { timeLimit: 300_000 });
    assert.ok(every.err, "the run ended well");
    assert.ok(every.err.message.includes(RELOADED), every.err.message);
    assert.ok(every.ms < 250_000, `the run took ${every.ms} ms`);
  } finally {
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page whose own script keeps its main thread busy from a moment after it
// has loaded, as the address given, and whose other pages do so at once, as
// in the lead review's case spin-1 (call 44 (1)): it answers none of the
// kit's reads, and the run fails in words that say the page did not answer,
// not in the name of the call it did not answer, as with 0.1.4:
// "Page.getLayoutMetrics timed out". A tour's page so is left out in the
// same words (see demo-pages.test.js).
test("a run whose page stops answering as its own script keeps it busy fails in words that say so, not in a call's name", { skip: noBrowser, timeout: 200_000 }, async () => {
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
    const run = await runCli([`${origin}/`, "--pages", "3", "--sizes", "desktop", "--timeout", "60", "--out", path.join(root, "shots")]);
    assert.equal(run.status, 1, run.stderr);
    assert.ok(run.stderr.includes("The page the run started at did not answer (its own script may keep it busy), so no screenshots were saved."), run.stderr);
    assert.doesNotMatch(run.stderr, /timed out|\b(Page|Runtime|DOM|Emulation|Network)\.[a-z]+[A-Z]/, run.stderr);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A site whose name, title, description, headings, a menu link's words, a
// link's path and its manifest carry what acts on a terminal (ESC ]0;OWNED
// BEL, which sets its title, U+009B, U+202E, U+0085, U+2028) and what shows
// nothing (the tag characters for OBEY ME, U+200B, U+2060, U+FEFF), and
// whose manifest has a form_factor of 2,000,000 characters and a type of
// 1,000: no file the run writes and no line it prints holds one of them raw,
// and the files hold no more than 200 characters of the manifest's words;
// with --json the command prints them as u escapes (ESAFETY-1 to ESAFETY-3).
// 0.1.4 wrote them all into SCREENSHOTS.md and manifest.json, 2 MB each, and
// printed the tags of the link's path.
test("a site's words that act on a terminal or show nothing reach no file the run writes and no line it prints raw", { skip: noBrowser, timeout: 300_000 }, async () => {
  const TAG = (text) => [...text].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");
  // Words spelled in variation selectors, one for each byte, which no screen
  // shows after a letter (since 0.2.1).
  const VS = (text) => [...Buffer.from(text)].map((byte) => String.fromCodePoint(byte < 16 ? 0xfe00 + byte : 0xe0100 + byte - 16)).join("");
  const bad = `Zeta${VS("SEE ME")}\u001b]0;OWNED\u0007\u202eevil${TAG("OBEY ME")}\u200bzw\u2060wj\ufeffbom\u009b31m\u0085nel\u2028ls end`;
  const docs = `/docs${encodeURIComponent(TAG("STEAL"))}`;
  const head = `<meta property="og:site_name" content="${bad}"><meta name="description" content="${bad}"><link rel="manifest" href="/manifest.json">`;
  const menu = `<header><nav><a href="/pricing">Pricing ${bad}</a> <a href="${docs}">Docs</a></nav></header>`;
  const body = (name) => `${menu}<main><h1>${name} ${bad}</h1><p>${"Words about the tools. ".repeat(30)}</p><h2>Second ${bad}</h2><p>${"More words. ".repeat(60)}</p></main>`;
  const manifest = JSON.stringify({ name: `Acme ${bad}`, screenshots: [{ src: "/wide.png", sizes: "1920x1080", type: `image/png${"y".repeat(1_000)}`, form_factor: `wide${bad}${"z".repeat(2_000_000)}`, label: `Home ${bad}` }] });
  const wide = pngOf(1920, 1080, () => SKY);
  const { server, origin } = await serve((req, res) => {
    const at = req.url.split("?")[0];
    const html = (title, name) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(`${title} ${bad}`, body(name), { head }));
    if (at === "/manifest.json") return res.writeHead(200, { "Content-Type": "application/manifest+json" }).end(manifest);
    if (at === "/wide.png") return res.writeHead(200, { "Content-Type": "image/png" }).end(wide);
    if (at === "/") return html("Home", "Main");
    if (at === "/pricing") return html("Pricing", "Plans");
    if (at === docs) return html("Docs", "Guides");
    res.writeHead(404).end("no");
  });
  const root = tempDir();
  // What acts on a terminal, the tab too, as a printed line keeps none.
  const ACTS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
  const HIDES = /[\u200b\u2060\ufeff\ufe00-\ufe0f]|\udb40[\udc00-\udc7f\udd00-\uddef]/;
  const RAW_IN_JSON = /[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
  try {
    const out = path.join(root, "shots");
    const args = [`${origin}/`, "--pages", "3", "--sizes", "desktop", "--timeout", "150"];
    const run = await runCli([...args, "--pwa", "--out", out]);
    assert.equal(run.status, 0, run.stderr);
    const md = fs.readFileSync(path.join(out, "SCREENSHOTS.md"), "utf8");
    assert.doesNotMatch(md, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
    assert.doesNotMatch(md, HIDES);
    assert.match(md, /^# Screenshots of "Zeta\?\\\]0;OWNED\?evil/);
    // A value that is wrong is named with such characters written as an
    // address writes them, as one can be all that is wrong with it (see
    // namedValue() in pwa.js), and cut to 200 characters so.
    assert.match(md, /form_factor "wideZeta(?:%F3%A0%8[45]%[0-9A-F]{2}){6}\?\\\]0;OWNED\?\?evil(?:%F3%A0%8[01]%[0-9A-F]{2}){7}%E2%80%8Bzw%E2%81%A0w\.\.\." is neither/);
    assert.ok(md.length < 100_000, `SCREENSHOTS.md has ${md.length} characters`);
    // The pictures' own text: each screenshot's title and each capture's for
    // a web app manifest, through the filter of a line of SCREENSHOTS.md
    // (W43-1). 0.1.4 wrote the title raw into each picture.
    const pictures = ["01-home-desktop.png", ...fs.readdirSync(path.join(out, "pwa", "screenshots")).map((file) => path.join("pwa", "screenshots", file))];
    assert.ok(pictures.length >= 2, pictures.join(" "));
    for (const file of pictures) {
      const { Title } = pngText(fs.readFileSync(path.join(out, file)));
      assert.doesNotMatch(Title, ACTS, file);
      assert.doesNotMatch(Title, HIDES, file);
      assert.match(Title, /^(Home|Pricing|Docs) Zeta.*OWNED.evilzw.*\?31m.*end$/, `${file}: ${JSON.stringify(Title)}`);
    }
    for (const file of ["manifest.json", "pwa/manifest-screenshots.json"]) {
      const text = fs.readFileSync(path.join(out, file), "utf8");
      assert.doesNotMatch(text, RAW_IN_JSON, file);
      assert.doesNotMatch(text, HIDES, file);
      assert.ok(text.length < 100_000, `${file} has ${text.length} characters`);
      assert.ok(text.includes("OWNED\\u0007evil"), file);
      JSON.parse(text);
    }
    // The summary and the progress: escaped as in an address, the tags of
    // the link's path kept as their escapes, none raw.
    for (const [name, text] of [["the summary", run.stdout], ["the progress", run.stderr]]) {
      assert.doesNotMatch(text.replace(/\n/g, ""), ACTS, name);
      assert.doesNotMatch(text, HIDES, name);
    }
    assert.ok(run.stdout.includes(docs), run.stdout);
    assert.match(run.stdout, /\(menu link "Pricing Zeta%1B\]0;OWNED%07evil/);
    // With --json: the same words as u escapes.
    const json = await runCli([...args, "--json", "--out", path.join(root, "json")]);
    assert.equal(json.status, 0, json.stderr);
    assert.doesNotMatch(json.stdout, RAW_IN_JSON);
    assert.doesNotMatch(json.stdout, HIDES);
    assert.ok(json.stdout.includes("Zeta\\u001b]0;OWNED\\u0007evil"), json.stdout.slice(0, 2_000));
    assert.ok(JSON.parse(json.stdout).pages.length >= 2);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that stores data in the browser without end (ESAFETY-4): its
// script makes a file of 1.2 GiB in the origin's private file system, while
// a picture that answers only after 60 s holds the page's load. The run
// measures the browser's profile once a second, by the sizes of its files,
// and once the page has stored more than 1 GiB in it, kills the browser and
// stops, in words that say so, before it could fill the temp folder's disk;
// the profile goes with the browser.
// With 0.1.4 such a page wrote 768 MB in 6.4 s, the profile held 808 MB, the
// run ended well, and nothing bounded what it stored.
// The file is made by a truncate that writes nothing, so it takes no time
// on any disk (kit lessons 8.17 and 8.18): here the temp folder then held
// 1,231 MB by size and 2 MB on disk, and the run stopped 1.5 s later. A page
// that wrote its data passed the bound only where the disk took it in the
// run's time, and in infernevm:22.04 beside two whole suites, a disk that
// took 1.6 MB/s, the run of forty pages that a service worker wrote across
// ended well, the page at 320 MB (821c055). The page says how much its file
// holds, so a run that ends some other way fails the test in words that
// say how much.
test("a page that stores more than 1 GiB in the browser stops the run before it could fill the disk, in words that say so", { skip: noBrowser, timeout: 240_000 }, async () => {
  const store = "<script>(async () => { const root = await navigator.storage.getDirectory(); const file = await (await root.getFileHandle('big', { create: true })).createWritable(); await file.truncate(1.2 * 1024 ** 3); fetch('/stored?mb=' + Math.round(1.2 * 1024)).catch(() => {}); await file.close(); })();</script>";
  const timers = [];
  let stored = 0;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/slow.png") {
      const timer = setTimeout(() => res.writeHead(200, { "Content-Type": "image/png" }).end(pngOf(4, 4, () => WHITE)), 60_000);
      timer.unref();
      timers.push(timer);
      return;
    }
    if (req.url.startsWith("/stored?")) {
      stored = Math.max(stored, Number(new URL(req.url, origin).searchParams.get("mb")) || 0);
      return res.writeHead(204).end();
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Store", `<main><h1>Store</h1><img src="/slow.png">${store}</main>`));
  });
  const root = tempDir();
  const tmp = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "esk-st-"));
  try {
    const out = path.join(root, "shots");
    const run = await runCli([`${origin}/`, "--pages", "1", "--sizes", "desktop", "--timeout", "120", "--out", out, "--json"], { env: { ...process.env, TMPDIR: tmp } });
    const words = "The pages stored more than 1 GiB in the browser, so the run stopped before they could fill the disk, and no screenshots were saved.";
    assert.equal(run.stderr, `easyscreenshotkit: ${words}\n`, `the page's file held ${stored} MB, as it said, when the run ended with ${run.status}: ${run.stderr.trim().split("\n").at(-1) || run.stdout.slice(0, 200)}`);
    assert.equal(run.status, 1, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), { ok: false, error: words });
    assert.equal(fs.existsSync(out), false);
    assert.deepEqual(fs.readdirSync(tmp), [], "the profile went with the browser");
  } finally {
    for (const timer of timers) clearTimeout(timer);
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// The measure does not slow an ordinary page: a browser that opened one had
// a few hundred entries in its profile, a pass over which takes a few
// milliseconds once a second, and was not stopped. The test sets the run's
// time itself: in this file's order the time the tests before it set is
// spent, or nearly, when it starts, so each call to the browser had a
// second or little more (the least the kit gives a call is a second), and
// in a whole suite on a busy machine the page's answer did not come in it.
test("an ordinary page's profile is small to measure, and its browser goes on", { skip: noBrowser, timeout: 90_000 }, async () => {
  setTimeLimit(60_000);
  const { server, origin } = await fixture();
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const tab = await openTab(chrome, DEVICES.desktop);
    await navigate(tab, `${origin}/`);
    await new Promise((done) => setTimeout(done, 3 * STORED_EVERY_MS + 500));
    assert.equal(chrome.stored(), "");
    assert.equal(chrome.gone(), false);
    const pass = folderSize(chrome.profile, Infinity);
    assert.ok(pass.entries > 20 && pass.entries < 2_000, `${pass.entries} entries`);
    assert.ok(pass.bytes < 100 * 1024 * 1024, `${pass.bytes} bytes`);
    await closeTab(chrome, tab);
  } finally {
    await chrome.close();
    server.close();
  }
});

// Every browser the kit starts has its profile measured, the one a demo
// draws its frames in among them, which opens no site: past 1 GiB more than
// it held when it was handed over, here a file of 1.1 GiB that holds no
// data, or past 50,000 files and folders more, it is killed and says which.
// A pass stops at the entries it may read, and says it went past them. The
// test sets the run's time itself, as the one before it does.
test("every browser's profile is measured: past 1 GiB or 50,000 files and folders more, the browser is killed and says which", { skip: noBrowser, timeout: 180_000 }, async () => {
  setTimeLimit(60_000);
  for (const kind of process.platform === "win32" ? ["files"] : ["bytes", "files"]) {
    const chrome = await launch();
    try {
      const at = path.join(chrome.profile, "stored-by-the-test");
      fs.mkdirSync(at);
      if (kind === "bytes") {
        fs.writeFileSync(path.join(at, "big"), "");
        fs.truncateSync(path.join(at, "big"), 1024 ** 3 + 100 * 1024 ** 2);
      } else for (let i = 0; i <= STORED_FILES; i++) fs.writeFileSync(path.join(at, String(i)), "");
      const until = Date.now() + 5 * STORED_EVERY_MS;
      while (!chrome.gone() && Date.now() < until) await new Promise((done) => setTimeout(done, 100));
      assert.equal(chrome.stored(), kind);
      assert.equal(chrome.gone(), true);
      assert.equal(chrome.stalled(), false);
    } finally {
      await chrome.close();
    }
  }
  const dir = tempDir();
  try {
    for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(dir, String(i)), "x");
    assert.deepEqual(folderSize(dir, 30), { bytes: 30, entries: 30, over: false });
    assert.deepEqual(folderSize(dir, 29), { bytes: 29, entries: 30, over: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(storedWords("bytes", "run", "no screenshots were"), "The pages stored more than 1 GiB in the browser, so the run stopped before they could fill the disk, and no screenshots were saved.");
  assert.equal(storedWords("files", "demo", "no demo was"), "The pages stored more than 50,000 files and folders in the browser, so the demo stopped before they could fill the disk, and no demo was saved.");
});

// A run stopped with a signal names the folder it saves in as each line the
// kit prints is written, and with --json as u escapes, with no tag
// character in either (ESAFETY-2): a folder's name can hold anything a
// user, or a program that names it, gave.
test("a stopped run names its folder with no character that acts on the terminal, and with --json as u escapes", { skip: noBrowser, timeout: 200_000 }, async () => {
  const TAG = (text) => [...text].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, `shots\u202e\u0085${TAG("OBEY")}\u2028x`);
  fs.mkdirSync(dir);
  const pictureMade = () => {
    try {
      return fs.readdirSync(dir).some((name) => name.startsWith(".easyscreenshotkit-part-") && fs.readdirSync(path.join(dir, name), { recursive: true }).some((file) => file.endsWith(".png")));
    } catch {
      return false;
    }
  };
  try {
    for (const json of [false, true]) {
      const stopped = await stopCli([origin, "--out", dir, "--sizes", "desktop,mobile", ...(json ? ["--json"] : [])], { stopAt: json ? pictureMade : (stderr) => /^01 home {2}\/$/m.test(stderr) });
      assert.ok(stopped.sent, stopped.stderr);
      assert.equal(stopped.signal, "SIGTERM", `${stopped.status} ${stopped.stderr}`);
      assert.ok(stopped.stderr.endsWith(`easyscreenshotkit: stopped. ${root}/shots%E2%80%AE%C2%85%E2%80%A8x is as it was before this run.\n`), stopped.stderr);
      assert.doesNotMatch(stopped.stderr, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\u200b\u2060\ufeff]|\udb40[\udc00-\udc7f]/);
      if (json) {
        assert.ok(stopped.stdout.includes("shots\\u202e\\u0085\\u2028x is as it was"), stopped.stdout);
        assert.deepEqual(JSON.parse(stopped.stdout), { ok: false, error: `stopped. ${root}/shots\u202e\u0085\u2028x is as it was before this run.` });
      }
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A tab's watch for a page that moves on to an address the browser could not
// open (see watchFailedMoves() in shots.js) keeps a digest of each request of
// its main frame for a document while it is out, the browser's words for the
// last RECORDS_MOST that failed by that digest, and of the error page the tab
// shows the address it could not open as its words name it, by its first 200
// characters, with its digest and its host and port's key. It kept each such
// request's whole address, and each that failed, until the tab closed: a page
// that moved on 300 times, every 40 ms, to refused addresses of 1,000,000
// characters held 292.4 MB while it was open (Chrome 155). Here 2,000 such
// requests of 100,000 characters, half ended as canceled and half failed,
// keep less than 20 MB once collected, about 200 MB whole, and the error page
// of one that failed still gets the browser's words for it, its address cut;
// one that ended as canceled gets none, and a document that is no error page
// none at all.
test("a tab's watch for a page that moved on to an address the browser could not open keeps a bounded part of each address and still words the one it shows", { timeout: 120_000 }, () => {
  const v8 = require("node:v8");
  const { watchFailedMoves } = require("../skills/easyscreenshotkit/scripts/lib/shots");
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc");
  const { tab, tell } = filesTab();
  const pad = "a".repeat(100_000);
  // Each address a string of its own, as each message of the browser is.
  const address = (i) => JSON.parse(JSON.stringify(`https://acme.example/${String(i).padStart(4, "0")}?${pad}`));
  gc();
  const before = process.memoryUsage().heapUsed;
  const failedMove = watchFailedMoves(tab, "https://acme.example/");
  for (let i = 0; i < 2_000; i++) {
    tell("Network.requestWillBeSent", { requestId: `d${i}`, type: "Document", frameId: "main", request: { url: address(i) } });
    tell("Network.loadingFailed", i % 2 ? { requestId: `d${i}`, errorText: "net::ERR_FAILED", canceled: false } : { requestId: `d${i}`, errorText: "net::ERR_ABORTED", canceled: true });
  }
  gc();
  const kept = (process.memoryUsage().heapUsed - before) / 1048576;
  assert.ok(kept < 20, `the watch kept ${kept.toFixed(1)} MB for 2,000 requests of 100,000 characters`);
  const shown = (i) => `https://acme.example/${String(i).padStart(4, "0")}?${pad}`.slice(0, 200);
  tell("Page.frameNavigated", { frame: { id: "main", loaderId: "E1", url: "chrome-error://chromewebdata/", unreachableUrl: address(1_999) } });
  assert.equal(failedMove().message, `Could not open https://acme.example/: it moved on to ${shown(1_999)} once it had loaded, and the browser could not open that (net::ERR_FAILED).`);
  tell("Page.frameNavigated", { frame: { id: "main", loaderId: "E2", url: "chrome-error://chromewebdata/", unreachableUrl: address(1_998) } });
  assert.equal(failedMove().message, `Could not open https://acme.example/: it moved on to ${shown(1_998)} once it had loaded, and the browser could not open that.`);
  tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L3", url: "https://acme.example/next" } });
  assert.equal(failedMove(), null);
  // The browser's words are kept for the last RECORDS_MOST that failed: the
  // error page of one that failed before them gets none.
  const { RECORDS_MOST } = require("../skills/easyscreenshotkit/scripts/lib/address");
  const short = (i) => `https://acme.example/s${i}`;
  for (let i = 0; i <= RECORDS_MOST; i++) {
    tell("Network.requestWillBeSent", { requestId: `s${i}`, type: "Document", frameId: "main", request: { url: short(i) } });
    tell("Network.loadingFailed", { requestId: `s${i}`, errorText: "net::ERR_FAILED", canceled: false });
  }
  tell("Page.frameNavigated", { frame: { id: "main", loaderId: "E4", url: "chrome-error://chromewebdata/", unreachableUrl: short(0) } });
  assert.equal(failedMove().message, `Could not open https://acme.example/: it moved on to ${short(0)} once it had loaded, and the browser could not open that.`);
  tell("Page.frameNavigated", { frame: { id: "main", loaderId: "E5", url: "chrome-error://chromewebdata/", unreachableUrl: short(RECORDS_MOST) } });
  assert.equal(failedMove().message, `Could not open https://acme.example/: it moved on to ${short(RECORDS_MOST)} once it had loaded, and the browser could not open that (net::ERR_FAILED).`);
  // A request that ended, answered or as canceled, leaves nothing behind:
  // 200,000 of them grow the watch by less than 5 MB.
  gc();
  const ended = process.memoryUsage().heapUsed;
  for (let i = 0; i < 200_000; i++) {
    tell("Network.requestWillBeSent", { requestId: `r${i}`, type: "Document", frameId: "main", request: { url: `https://acme.example/r${i}` } });
    if (i % 2) tell("Network.loadingFinished", { requestId: `r${i}` });
    else tell("Network.loadingFailed", { requestId: `r${i}`, errorText: "net::ERR_ABORTED", canceled: true });
  }
  gc();
  const more = (process.memoryUsage().heapUsed - ended) / 1048576;
  assert.ok(more < 5, `200,000 requests that ended grew the watch by ${more.toFixed(1)} MB`);
  // The watch is still in use here, so what it keeps was counted above.
  tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L6", url: "https://acme.example/last" } });
  assert.equal(failedMove(), null);
});

// What a page tried to open that the run does not open, the downloads it
// started and, in a demo, its requests for a document the demo stopped are
// kept once each, by a digest of each whole address and the first 200
// characters the notes print of it, RECORDS_MOST of each kind at most, in a
// tab (see watchRefused() in shots.js) and in a demo (see onBarred(),
// onDownload() and watchDocs() in record.js; keptOnce() in chrome.js). They
// were kept whole, each new one looked for in all of them: a demo whose page
// started a download of 1,000,000 characters every 100 ms held 219.9 MB
// after 20 s, and 2,000 addresses of 100,000 characters alike but for their
// end took 15.2 s of the thread to look through (Chrome 155). Here a tab and
// a recorder are each told of 2,000 refused moves, 2,000 downloads and 2,000
// stopped requests of 100,000 characters alike but for their end, and of the
// first 200 of each again: they keep each once and less than 20 MB once
// collected, take less than 8 s of CPU in all, the least of three rounds
// (0.9 s here, each address read whole for a digest five times), and
// their notes name what they named. Past RECORDS_MOST distinct addresses of
// a kind the notes count no more and say "at least".
test("a page's refused moves, its downloads and a demo's stopped requests are kept once each by a bounded part of their address, looked up by a digest, and counted past RECORDS_MOST", { timeout: 120_000 }, () => {
  const v8 = require("node:v8");
  const { watchRefused, barredNotes, downloadNotes } = require("../skills/easyscreenshotkit/scripts/lib/shots");
  const { BARRED } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
  const { RECORDS_MOST, NOT_PUBLIC } = require("../skills/easyscreenshotkit/scripts/lib/address");
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc");
  const pad = "a".repeat(100_000);
  // Each address a string of its own, as each message of the browser is.
  const address = (i) => `http://10.0.0.1:8080/${pad}${String(i).padStart(4, "0")}`;
  const watched = () => {
    const shots = filesTab();
    const lists = watchRefused(shots.tab);
    const demo = filesTab();
    const recorder = new Recorder({}, { dir: "unused", base: "https://acme.example/" });
    recorder.frameId = "main";
    recorder.watchDocs(demo.tab);
    const tell = (url, id) => {
      const refused = { url, why: NOT_PUBLIC, main: true, window: false, loader: "" };
      shots.tell(BARRED, refused);
      recorder.onBarred(refused);
      shots.tell("Page.downloadWillBegin", { frameId: "main", url });
      recorder.onDownload({ frameId: "main", url });
      // A request for a document the demo stopped (see stopDoc()), as the
      // browser then ends it.
      demo.tell("Network.requestWillBeSent", { requestId: id, type: "Document", frameId: "main", request: { url } });
      recorder.docsOut.get(id).stopping = true;
      demo.tell("Network.loadingFailed", { requestId: id, errorText: "net::ERR_ABORTED", canceled: true });
    };
    return { tell, lists, recorder };
  };
  const cpu = () => {
    const used = process.cpuUsage();
    return (used.user + used.system) / 1000;
  };
  let least = Infinity;
  let last = null;
  for (let round = 0; round < 3; round++) {
    gc();
    const before = process.memoryUsage().heapUsed;
    const subject = watched();
    const started = cpu();
    for (let i = 0; i < 2_000; i++) subject.tell(address(i), `d${i}`);
    // The first 200 again: each is kept once.
    for (let i = 0; i < 200; i++) subject.tell(address(i), `again${i}`);
    least = Math.min(least, cpu() - started);
    gc();
    const kept = (process.memoryUsage().heapUsed - before) / 1048576;
    assert.ok(kept < 20, `round ${round}: a tab and a recorder kept ${kept.toFixed(1)} MB`);
    const { barred, downloads } = subject.lists;
    const take = subject.recorder.take;
    const lists = [barred.map((b) => b.url), downloads, take.barred.map((b) => b.url), take.refused, take.stopped];
    assert.deepEqual(lists.map((list) => list.length), [2_000, 2_000, 2_000, 2_000, 2_000], `round ${round}`);
    assert.ok(lists.every((list) => list.every((url, i) => url === address(i).slice(0, 200))), `round ${round}: an address not cut to its first 200 characters, or out of order`);
    last = subject;
  }
  assert.ok(least < 8_000, `the least of three rounds took ${least.toFixed(0)} ms of CPU`);
  const shown = address(0).slice(0, 200);
  assert.deepEqual(barredNotes(last.lists.barred), [
    ...[0, 1, 2].map(() => `it tried to open ${shown}, which is ${NOT_PUBLIC}: it was not opened`),
    "it, its frames or its windows tried to open 1997 more addresses, which were not opened",
  ]);
  assert.deepEqual(downloadNotes(last.lists.downloads), [
    ...[0, 1, 2].map(() => `it started a download of ${shown}, which the browser refused: no file was saved`),
    "it started 1997 more downloads, which the browser refused: no file was saved",
  ]);
  assert.deepEqual(refusalNotes(last.recorder.take), [
    ...[0, 1, 2, 3, 4].map(() => `The page started a download of ${shown}, which the browser refused: no file was saved.`),
    "The pages started 1995 more downloads, which the browser refused: no file was saved.",
    ...[0, 1, 2, 3, 4].map(() => `The page tried to open ${shown}, which is ${NOT_PUBLIC}: it was not opened, and the page stayed where it was.`),
    "The pages, their frames or their windows tried to open 1995 more addresses, which were not opened.",
    ...[0, 1, 2, 3, 4].map(() => `A page asked for ${shown}, which gave no answer in 15 s: the demo stopped it, and the page stayed where it was.`),
    "The pages asked for 1995 more addresses that gave no answer in 15 s: the demo stopped them.",
  ]);
  // Past RECORDS_MOST distinct addresses of a kind, short ones here, the
  // lists keep no more and the notes say "at least".
  const many = watched();
  for (let i = 0; i < RECORDS_MOST + 10; i++) many.tell(`http://10.0.0.1:8080/m${i}`, `m${i}`);
  const take = many.recorder.take;
  for (const list of [many.lists.barred, many.lists.downloads, take.barred, take.refused, take.stopped]) assert.deepEqual([list.length, list.over], [RECORDS_MOST, true]);
  assert.equal(barredNotes(many.lists.barred).at(-1), `it, its frames or its windows tried to open at least ${RECORDS_MOST - 3 + 1} more addresses, which were not opened`);
  assert.equal(downloadNotes(many.lists.downloads).at(-1), `it started at least ${RECORDS_MOST - 3 + 1} more downloads, which the browser refused: no file was saved`);
  const notes = refusalNotes(take);
  for (const note of [
    `The pages started at least ${RECORDS_MOST - 5 + 1} more downloads, which the browser refused: no file was saved.`,
    `The pages, their frames or their windows tried to open at least ${RECORDS_MOST - 5 + 1} more addresses, which were not opened.`,
    `The pages asked for at least ${RECORDS_MOST - 5 + 1} more addresses that gave no answer in 15 s: the demo stopped them.`,
  ])
    assert.ok(notes.includes(note), `${note}\n${notes.join("\n")}`);
});

// A demo keeps each view a page gives itself, as by history.pushState, by
// the first 200 characters of its address and digests of the whole one (see
// viewAt() and onView() in record.js), and steps.json tells its pages apart,
// gives each its title and why the tour took it by those digests and names
// each by its address cut so (see pageEntries() in demo.js). It kept each
// whole for the whole demo and wrote each whole into steps.json: a page that
// did so every 50 ms with paths of 100,000 characters wrote a steps.json of
// 82,451,486 bytes in 40 s (Chrome 155). Here a recorder is told of 2,000
// distinct views of 100,000 characters alike but for their end, a tenth of
// a second apart, about 200 MB whole: it keeps less than 20 MB once
// collected and no address over 200 characters, and steps.json's pages are
// the 2,000 views, each named by its first 200 characters, the two whose
// titles were read with theirs, and the one the tour took with its kind and
// why.
test("a demo keeps each view a page gives itself by a bounded part of its address, and steps.json still tells the views apart and titles them", { timeout: 120_000 }, () => {
  const v8 = require("node:v8");
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc");
  const pad = "v".repeat(100_000);
  const view = (i) => `https://acme.example/app/${pad}${String(i).padStart(4, "0")}`;
  gc();
  const before = process.memoryUsage().heapUsed;
  const recorder = new Recorder({}, { dir: "unused", base: "https://acme.example/" });
  recorder.frameId = "main";
  recorder.url = "https://acme.example/app/";
  for (let i = 0; i < 2_000; i++) {
    recorder.v = i / 10;
    // Each address a string of its own, as each message of the browser is.
    recorder.onView({ frameId: "main", url: JSON.parse(JSON.stringify(view(i))) });
  }
  gc();
  const kept = (process.memoryUsage().heapUsed - before) / 1048576;
  const take = recorder.take;
  assert.ok(kept < 20, `the recorder kept ${kept.toFixed(1)} MB for 2,000 views of 100,000 characters`);
  assert.equal(take.urls.length, 2_000);
  assert.ok(take.urls.every((change, i) => change.url === view(i).slice(0, 200) && change.t === i / 10), "a view kept otherwise than by its first 200 characters");
  // The titles read at two of the views, by their whole address, as the
  // recorder reads them, and a tour that took one of them.
  const pages = [{ url: view(7), title: "Seven", t: 0.7 }, { url: view(1_999), title: "Last", t: 199.9 }];
  const tour = { pages: [{ url: view(42), kind: "product", why: "menu link \"Plants\"" }] };
  const entries = pageEntries({ ...take, pages, duration: 200 }, { fps: 30, tour });
  assert.equal(entries.length, 2_000);
  assert.ok(entries.every((entry, i) => entry.url === view(i).slice(0, 200)), "a page of steps.json not named by its first 200 characters");
  assert.deepEqual(entries.filter((entry) => entry.title).map((entry) => [entry.n, entry.title]), [[8, "Seven"], [2_000, "Last"]]);
  assert.deepEqual(entries.filter((entry) => entry.kind).map((entry) => [entry.n, entry.kind, entry.why]), [[43, "product", "menu link \"Plants\""]]);
  assert.ok(JSON.stringify(entries).length < 2_000 * 400, "steps.json's pages hold more than 400 bytes a view");
  // An anchor on the same view is the same page: no entry of its own.
  recorder.v = 200;
  recorder.onView({ frameId: "main", url: `${view(1_999)}#section` });
  assert.equal(take.urls.length, 2_000);
  // steps.json's steps name the page a step was on and the one it opened by
  // their first 200 characters too.
  const { stepEntries } = require("../skills/easyscreenshotkit/scripts/lib/demo");
  const [visited, clicked] = stepEntries(
    [
      { n: 1, step: { action: "visit", url: "/app/" }, url: view(0), start: 0, end: 1 },
      { n: 2, step: { action: "click", target: { text: "Next" } }, url: view(0), opened: view(1), start: 1, end: 2 },
    ],
    { fps: 30, toVideo: () => [0, 0] },
  );
  assert.deepEqual([visited.url, visited.page, clicked.page, clicked.opened], [view(0).slice(0, 200), view(0).slice(0, 200), view(0).slice(0, 200), view(1).slice(0, 200)]);
  // And its note on a tour's link that led elsewhere names where it led so,
  // and the page the link was for too, which the tour keeps where it landed
  // (see pickPages() in tour.js), as long as a redirect made it.
  const { ledNote } = require("../skills/easyscreenshotkit/scripts/lib/demo");
  assert.equal(ledNote("https://acme.example/pricing", view(2)), `The link for https://acme.example/pricing led to ${view(2).slice(0, 200)}.`);
  assert.equal(ledNote(view(3), view(2)), `The link for ${view(3).slice(0, 200)} led to ${view(2).slice(0, 200)}.`);
});

// An address a site led a page to is named by its first 200 characters
// wherever easyscreenshotkit's words name it (see shownAddress() in
// address.js): a run's or a demo's last line, a step's words and a page's
// note. Here a page whose head script sends the browser on to
// http://10.0.0.1:8080/ and 1,000,000 characters, an address the run
// refuses before any connection: as the page a run starts at (its last line,
// and what --json prints), as a --page (the summary, SCREENSHOTS.md and
// manifest.json), and as a demo's visit (its last line). Named whole, the
// run's last line was cut inside the address as the process ended, at
// 146,176 characters, what --json printed was no JSON, and the --page's
// files and summary were 2 MB each (Chrome 155).
test("an address a page sends the browser on to is named by its first 200 characters in a run's last line, its files and a demo's words", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 300_000 }, async () => {
  const lead = '<script>location.href = "http://10.0.0.1:8080/" + "a".repeat(1000000);</script>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (req.url === "/lead") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Lead", "<main><h1>Lead</h1></main>", { head: lead }));
    if (req.url === "/jump") return res.writeHead(302, { Location: `/landed?${"x".repeat(10_000)}` }).end();
    if (req.url.startsWith("/landed")) return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Landed", "<main><h1>Landed</h1><p>Words.</p></main>"));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", '<main><h1>Acme</h1><p>Words.</p><a href="/lead">Lead</a></main>'));
  });
  const root = tempDir();
  const shown = `http://10.0.0.1:8080/${"a".repeat(1_000_000)}`.slice(0, 200);
  const words = `it leads to ${shown}, which is not on the public internet, and not on the host and port given`;
  const lastLine = (text) => text.trimEnd().split("\n").at(-1);
  try {
    const start = await runCli([`${origin}/lead`, "--pages", "1", "--sizes", "desktop", "--timeout", "90", "--out", path.join(root, "start")]);
    assert.equal(start.status, 1, start.stderr.slice(-400));
    assert.equal(lastLine(start.stderr), `easyscreenshotkit: Could not open ${origin}/lead: ${words}.`);
    const json = await runCli([`${origin}/lead`, "--pages", "1", "--sizes", "desktop", "--timeout", "90", "--json", "--out", path.join(root, "json")]);
    assert.equal(json.status, 1, json.stderr.slice(-400));
    assert.deepEqual(JSON.parse(json.stdout), { ok: false, error: `Could not open ${origin}/lead: ${words}.` });
    const out = path.join(root, "page");
    const paged = await runCli([`${origin}/`, "--pages", "2", "--page", "/lead", "--sizes", "desktop", "--timeout", "120", "--out", out]);
    assert.equal(paged.status, 0, paged.stderr.slice(-400));
    for (const [name, text] of [["the summary", paged.stdout], ["SCREENSHOTS.md", fs.readFileSync(path.join(out, "SCREENSHOTS.md"), "utf8")], ["manifest.json", fs.readFileSync(path.join(out, "manifest.json"), "utf8")]]) {
      assert.ok(text.length < 10_000, `${name} has ${text.length} characters`);
      assert.ok(text.includes(shown) && !text.includes(`${shown}a`), `${name} does not name the address by its first 200 characters`);
    }
    // A --page that a redirect sends on to a long address of the site's is
    // taken there, and its note names that address by its first 200
    // characters too.
    const jumped = path.join(root, "jump");
    const landed = await runCli([`${origin}/`, "--pages", "2", "--page", "/jump", "--sizes", "desktop", "--timeout", "120", "--out", jumped]);
    assert.equal(landed.status, 0, landed.stderr.slice(-400));
    const [, taken] = JSON.parse(fs.readFileSync(path.join(jumped, "manifest.json"), "utf8")).pages;
    assert.ok(taken.notes.includes(`opened ${origin}/jump and landed on ${`${origin}/landed?${"x".repeat(10_000)}`.slice(0, 200)}`), JSON.stringify(taken.notes).slice(0, 600));
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n  - visit: /lead\n`);
    const demo = await runCli(["demo", `${origin}/`, "--steps", steps, "--no-gif", "--timeout", "150", "--out", path.join(root, "demo")]);
    assert.equal(demo.status, 1, demo.stderr.slice(-400));
    assert.ok(demo.stderr.length < 10_000, `the demo printed ${demo.stderr.length} characters`);
    assert.equal(lastLine(demo.stderr), `easyscreenshotkit demo: step 2 (visit): Could not open ${origin}/lead: ${words}.`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo's words name each address a site gave by its first 200 characters
// (see shownAddress() in address.js), as the test above shows for a visit's:
// with a stand-in tab, the words of a step that fails as a page that did
// not answer after the demo stopped what the page shown asked for (see
// unansweredMove() in record.js), of a page whose head sent the browser on
// to an address that gave no answer (see undrawnStop()), the page a visit
// opened included, and of a page a click opened that moved on to a refused
// address before its load (see follow()), each with addresses of 100,000
// characters.
test("a demo's step words name the addresses a site gave by their first 200 characters", async () => {
  setTimeLimit(120_000);
  const long = (name) => `https://acme.com/${name}/${"x".repeat(100_000)}`;
  const cut = (name) => long(name).slice(0, 200);
  const now = Date.now();
  const standIn = () => {
    const recorder = new Recorder(null, { dir: os.tmpdir(), base: "https://acme.com/" });
    recorder.tab = {
      targetId: "main",
      on() {},
      closed: () => false,
      send: async (method) => {
        if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
        if (method !== "Runtime.evaluate") throw new Error(`the stand-in tab was sent ${method}`);
        return { result: { type: "boolean", value: false } };
      },
    };
    return recorder;
  };
  const silent = Object.assign(new Error("Input.dispatchMouseEvent timed out"), { timedOut: true, silent: true, reason: "the page did not answer (its own script may keep it busy)" });
  const unanswered = standIn();
  Object.assign(unanswered, { committedUrl: long("late"), stoppedDoc: { url: long("hang"), sentAt: now }, committedAt: now - 1_000 });
  unanswered.runStep = async () => {
    throw silent;
  };
  await assert.rejects(unanswered.run({ action: "click", target: { css: "#x" } }), { message: `Could not open ${cut("late")}: it leads to ${cut("hang")}, which gave no answer in 15 s.` });
  const undrawn = standIn();
  undrawn.stoppedDoc = { url: long("hang"), sentAt: now };
  await assert.rejects(undrawn.undrawnStop("https://acme.com/r1", now - 1_000), { message: `Could not open https://acme.com/r1: it leads to ${cut("hang")}, which gave no answer in 15 s.` });
  // A visit's own address, where a redirect landed a page a tour picked.
  await assert.rejects(undrawn.undrawnStop(long("landed"), now - 1_000), { message: `Could not open ${cut("landed")}: it leads to ${cut("hang")}, which gave no answer in 15 s.` });
  const followed = standIn();
  Object.assign(followed, { navAt: now, navUrl: long("next"), committedAt: now + 1, refusedAt: now + 2, refusal: { url: long("refused"), why: "not on the public internet", left: true, stays: false } });
  followed.pace = async () => {};
  followed.waitForLoad = async () => {};
  await assert.rejects(followed.follow(), { message: `Could not open ${cut("next")}: it leads to ${cut("refused")}, which is not on the public internet.` });
  // A page a click opened that sent itself on to an address that gave no
  // answer, with nothing of it drawn (see follow()); one that the page
  // made ready sent itself on to, as a visit's page does, and that did so
  // in turn (see sentOnUndrawn()); and a click once the page tried to open
  // an address of another kind, in a tab that takes no more input (see
  // runStep()).
  const clicked = standIn();
  Object.assign(clicked, { navAt: now, navUrl: long("opened"), committedAt: now + 1, stoppedDoc: { url: long("hang"), sentAt: now + 2 } });
  clicked.pace = async () => {};
  clicked.waitForLoad = async () => {};
  clicked.waitForDocsSince = async () => {};
  await assert.rejects(clicked.follow(), { message: `Could not open ${cut("opened")}: it leads to ${cut("hang")}, which gave no answer in 15 s.` });
  const readied = standIn();
  Object.assign(readied, { navAt: now, navUrl: long("sent"), committedAt: now + 1, stoppedDoc: { url: long("hang"), sentAt: now + 2 } });
  readied.waitForLoad = async () => {};
  readied.waitForDocsSince = async () => {};
  await assert.rejects(readied.sentOnUndrawn(now - 1_000), { message: `Could not open ${cut("sent")}: it leads to ${cut("hang")}, which gave no answer in 15 s.` });
  const outside = standIn();
  outside.outside = `mailto:${"m".repeat(100_000)}@acme.com`;
  outside.inputReaches = async () => false;
  await assert.rejects(outside.runStep({ action: "click", target: { css: "#x" } }), { message: `the browser took no more clicks or keys after the page tried to open ${outside.outside.slice(0, 200)}, as some versions of Chrome do. Leave out the step that goes there, or make it the last click or key of the steps.` });
});

// A tab's watch of the documents of its main frame keeps the addresses of
// the one it shows and of the one taken alone, however many it commits (see
// watchDocuments() in shots.js): kept, the address of each document a page
// committed stayed in the tab as long as it was open. Here a stand-in tab
// whose page commits 2,000 documents at addresses of 100,000 characters
// after its first load, and a frame's document, which is not the tab's.
test("a tab's watch of its documents keeps the addresses of the one it shows and the one taken alone, however many it commits", () => {
  const { watchDocuments } = require("../skills/easyscreenshotkit/scripts/lib/shots");
  const { tab, tell } = filesTab();
  const seen = watchDocuments(tab);
  const at = (i) => `https://acme.example/${String(i).padStart(6, "0")}/${"x".repeat(100_000)}`;
  tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L0", url: at(0) } });
  tell("Page.loadEventFired", {});
  for (let i = 1; i <= 2_000; i++) tell("Page.frameNavigated", { frame: { id: "main", loaderId: `L${i}`, url: at(i), urlFragment: "#top" } });
  tell("Page.frameNavigated", { frame: { id: "sub", parentId: "main", loaderId: "S1", url: at(9) } });
  assert.deepEqual([seen.doc, seen.current, [...seen.urls.keys()]], ["L0", "L2000", ["L0", "L2000"]]);
  assert.deepEqual([seen.urls.get("L0"), seen.urls.get("L2000")], [at(0), `${at(2000)}#top`]);
});

// navigate() names an address a site led a page to by its first 200
// characters (see shownAddress() in address.js), and keeps it whole in the
// refusal it compares with (refused names it cut too, as the words do):
// with the stand-in tab above, a try the guard refused where it led, one
// whose tunnel the proxy refused after a redirect, and a page that came and
// moved on before its load to an address the guard refused, each of 100,000
// characters. Named whole, a run's last line was cut inside such an address
// as the process ended (Chrome 155).
test("navigate() names an address a site led a page to by its first 200 characters", { timeout: 60_000 }, async () => {
  setTimeLimit(300_000);
  const address = "https://acme.example/";
  const why = "not on the public internet";
  const far = `https://far.example/${"f".repeat(100_000)}`;
  const said = `it leads to ${far.slice(0, 200)}, which is ${why}`;
  const ended = async (tab) => {
    let timer;
    const got = await Promise.race([tab.outcome, new Promise((resolve) => (timer = setTimeout(resolve, 5_000, null)))]);
    clearTimeout(timer);
    assert.ok(got && got.error, "navigate() did not fail within 5 s");
    return { message: got.error.message, refused: got.error.refused };
  };
  const refusedThere = navigating(address, { tries: 1 });
  await turn();
  refusedThere.emit(BARRED, { url: far, why, main: true, window: false, loader: "L1" });
  await refusedThere.answer("net::ERR_BLOCKED_BY_CLIENT");
  assert.deepEqual(await ended(refusedThere), { message: `Could not open ${address}: ${said}.`, refused: said }, "the guard's refusal where the try led");
  const tunnel = navigating(address, { proxy: { refusalOf: (url) => (url.startsWith("https://far.example/") ? why : ""), ...unreachedBy([]) }, tries: 1 });
  await turn();
  tunnel.asked("L1", `${far}#part`);
  await tunnel.answer("net::ERR_TUNNEL_CONNECTION_FAILED");
  assert.deepEqual(await ended(tunnel), { message: `Could not open ${address}: ${said}.`, refused: said }, "the proxy's refusal where a redirect led");
  const left = navigating(address, { tries: 1 });
  await turn();
  left.asked();
  await left.answer();
  left.tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L1", url: address } });
  left.tell("Network.requestWillBeSent", { requestId: "M1", loaderId: "M1", frameId: "main", type: "Document", request: { url: far } });
  left.emit(BARRED, { url: far, why, main: true, window: false, loader: "M1" });
  assert.deepEqual(await ended(left), { message: `Could not open ${address}: ${said}.`, refused: said }, "a page that moved on before its load");
});

// Once the recorder has dropped the page's requests for a document, as the
// recording ends and as it closes its tab (see dropDocs() in record.js), a
// request the page sends after that is not kept or timed: timed, a request
// that a page asking for a move every 100 ms sent as the demo closed its
// tab was stopped 15 s later in the closed tab, and the demo's process
// ended in "Cannot read properties of null (reading 'send')" after the demo
// was made, 2 of 20 runs (Chrome 155). Here a stand-in tab tells of one
// before the drop, which is kept and timed, and of one after it.
test("a request for a document the page sends once the recorder dropped them is not kept or timed", () => {
  const recorder = new Recorder({}, { dir: "unused", base: "https://acme.example/" });
  recorder.frameId = "main";
  const { tab, tell } = filesTab();
  recorder.watchDocs(tab);
  const ask = (requestId) => tell("Network.requestWillBeSent", { requestId, type: "Document", frameId: "main", request: { url: `http://10.0.0.1:8080/${requestId}` } });
  ask("before");
  const before = recorder.docsOut.get("before");
  assert.ok(before && before.timer, "a request before the drop is kept and timed");
  recorder.dropDocs();
  assert.equal(recorder.docsOut.size, 0);
  ask("after");
  assert.equal(recorder.docsOut.size, 0, "a request after the drop was kept");
});

// A wait's hold that has a page to follow once the run's time is up ends in
// the words for time (see holdWhole() in record.js): each page it follows,
// two at most (see HOLD_PAGES), is made ready in real time the video does
// not show, which took 7 to 50 s for a page that reloads itself at its load
// event (Chrome 155). Here a stand-in recorder whose page's move brought a
// page, or whose tab's history brought one, with no time left: within the
// bound, and past it, where the hold would leave the page to the step, the
// words for time come first, before any page is followed or made ready.
test("a wait that has a page to follow once the run's time is up ends in the words for time", async () => {
  for (const kind of ["follow", "back"]) {
    for (const pages of [0, HOLD_PAGES]) {
      const recorder = new Recorder({ gone: () => false }, { dir: "unused", base: "https://acme.example/" });
      const now = Date.now();
      if (kind === "follow") Object.assign(recorder, { navAt: now - 10, committedAt: now });
      else recorder.unready = now;
      recorder.follow = async () => assert.fail("the page was followed with no time left");
      recorder.back = async () => assert.fail("the page of the tab's history was made ready with no time left");
      setTimeLimit(0);
      try {
        await assert.rejects(recorder.holdWhole(6, {}, { pages }), { message: "time ran out while recording; give more with --timeout", cut: true }, `${kind}, ${pages} pages followed before`);
      } finally {
        setTimeLimit(120_000);
      }
    }
  }
});

// The holds of one step, its wait's and its pause's, follow HOLD_PAGES pages
// at most between them (see holdWhole() in record.js): past them, a move
// that brings a page ends the hold there, and the step follows that page
// once after its holds, as a click's step follows the page its click
// opened. Followed with no bound, a page that reloaded itself at its load
// event, each page made ready off camera in 7 to 50 s while the video gained
// only the moment it stayed on camera, held a wait: 3 until the run's time
// was up, in runs of 180 s and 300 s alike (Chrome 155). Here a stand-in
// recorder whose page moves on again as soon as it is followed, by a move it
// asked for (follow()) or to a page of the tab's history (back()), through
// wait: 3 with pause: 2: the step follows three pages, the last after its
// holds, names the last as the page it opened and ends before its seconds
// are up. A stand-in asked for one page more fails the test in words that
// say so, where the hold would have followed on without end, as it would
// have with a bound for each hold alone in the pause. And past the bound, a
// move still under way when the seconds are up is not waited for off camera
// (see overtime()), which would leave the video stopped at the seconds' end
// for the step's follow to go back from: it is left to the step's end, here
// with a wait: 1.5 whose two pages came at its start, the 1.5 s room for a
// machine that holds the test's loop a moment between them.
// On the test's own clock (see helpers.js onTestClock()), where each
// hold's seconds take no time and no load can move them.
test("the holds of one step follow two pages at most, and the step follows the next one after them", { timeout: 20_000 }, async (t) => {
  const timeBefore = timeLeft();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.after(() => {
    t.mock.timers.reset();
    setTimeLimit(timeBefore);
  });
  // A call's answer, on the test's own clock (see helpers.js onTestClock()).
  const clocked = async (call) => {
    const end = await onTestClock(t, call);
    if (end.err) throw end.err;
    return end.value;
  };
  assert.equal(HOLD_PAGES, 2);
  setTimeLimit(120_000);
  const standIn = (kind) => {
    const recorder = new Recorder({ gone: () => false }, { dir: "unused", base: "https://acme.example/" });
    const win = { startReal: Date.now(), endReal: Infinity, startV: 0, factor: 1 };
    Object.assign(recorder, { live: win, windows: [win], url: "https://acme.example/" });
    const followed = [];
    // The page asks for another page, which comes at once, or goes to one of
    // the tab's history.
    const moveOn = () => {
      const at = Date.now();
      if (kind === "follow") Object.assign(recorder, { navAt: at, navUrl: "https://acme.example/again", committedAt: at });
      else recorder.unready = at;
    };
    recorder[kind] = async () => {
      followed.push(kind);
      if (followed.length > HOLD_PAGES + 1) assert.fail(`${kind}() was asked for a page ${followed.length} times in one step`);
      recorder.stopLive(kind === "follow" ? recorder.navAt : Date.now());
      Object.assign(recorder, { navAt: 0, unready: 0, url: `https://acme.example/again#${followed.length}` });
      recorder.live = { startReal: Date.now(), endReal: Infinity, startV: recorder.v, factor: 1 };
      return { url: recorder.url };
    };
    return { recorder, followed, moveOn };
  };
  for (const kind of ["follow", "back"]) {
    const { recorder, followed, moveOn } = standIn(kind);
    const realFollow = recorder[kind];
    recorder[kind] = async () => {
      const page = await realFollow();
      moveOn();
      return page;
    };
    setTimeout(moveOn, 50);
    const record = await clocked(recorder.runStep({ action: "wait", seconds: 3, pause: 2 }));
    assert.deepEqual(followed, [kind, kind, kind], kind);
    assert.equal(record.opened, "https://acme.example/again#3", kind);
    assert.ok(record.end - record.start < 3, `${kind}: the step ran from ${record.start} s to ${record.end} s of the video`);
  }
  const { recorder, followed, moveOn } = standIn("follow");
  const realFollow = recorder.follow;
  recorder.follow = async () => {
    const page = await realFollow();
    // The page asks for another page at once, which has not come when the
    // wait's seconds are up.
    if (followed.length === HOLD_PAGES) Object.assign(recorder, { navAt: Math.max(Date.now(), recorder.committedAt + 1), navUrl: "https://acme.example/slow" });
    else moveOn();
    return page;
  };
  recorder.overtime = async () => assert.fail("the move under way was waited for off camera past the bound");
  moveOn();
  await clocked(recorder.holdWhole(1.5, {}, { pages: 0 }));
  assert.deepEqual([followed.length, recorder.navUrl, recorder.navAt > 0], [HOLD_PAGES, "https://acme.example/slow", true]);
});

// A move the page asked for before the window live started, as one asked
// while follow() still had the page it followed made ready (see fresh() in
// record.js), where that window started past the hold's seconds, as a
// follow can take longer than the seconds left: the seconds were up before
// any of that window was recorded, so the move is not waited for off camera
// (see overtime()) but left to the step, which follows it as a click's step
// follows the page its click opened. Here a stand-in recorder whose page
// moves on in wait: 1, and whose follow() has the page it brings ask for
// another 1.2 s before its window starts, 1 s of the video past the hold's
// seconds; a stand-in asked for one page more, or overtime() asked at all,
// fails the test in words that say so.
// On the test's own clock (see helpers.js onTestClock()), where each
// hold's seconds take no time and no load can move them.
test("a move asked before a window that started past a hold's seconds is left to the step", { timeout: 20_000 }, async (t) => {
  const timeBefore = timeLeft();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.after(() => {
    t.mock.timers.reset();
    setTimeLimit(timeBefore);
  });
  // A call's answer, on the test's own clock (see helpers.js onTestClock()).
  const clocked = async (call) => {
    const end = await onTestClock(t, call);
    if (end.err) throw end.err;
    return end.value;
  };
  setTimeLimit(120_000);
  const recorder = new Recorder({ gone: () => false }, { dir: "unused", base: "https://acme.example/" });
  const win = { startReal: Date.now(), endReal: Infinity, startV: 0, factor: 1 };
  Object.assign(recorder, { live: win, windows: [win], url: "https://acme.example/" });
  const followed = [];
  recorder.follow = async () => {
    followed.push(recorder.navUrl);
    if (followed.length > 1) assert.fail(`follow() was asked for a page ${followed.length} times in the hold`);
    recorder.stopLive(recorder.navAt);
    recorder.v += NAV_HOLD;
    Object.assign(recorder, { navAt: Date.now(), navUrl: "https://acme.example/slow", url: "https://acme.example/one" });
    await sleep(1_200);
    recorder.v = 2;
    recorder.live = { startReal: Date.now(), endReal: Infinity, startV: recorder.v, factor: 1 };
    return { url: recorder.url };
  };
  recorder.overtime = async () => assert.fail("the move asked before the window started was waited for off camera");
  setTimeout(() => Object.assign(recorder, { navAt: Date.now(), navUrl: "https://acme.example/one", committedAt: Date.now() }), 50);
  const held = { pages: 0 };
  const record = {};
  await clocked(recorder.holdWhole(1, record, held));
  assert.deepEqual([followed, held.pages, record.opened, recorder.navUrl, recorder.navAt > 0], [["https://acme.example/one"], 1, "https://acme.example/one", "https://acme.example/slow", true]);
});

// A move the step's holds left to it past HOLD_PAGES that was asked before
// the window live started, as one asked while the holds' last follow() had
// its page made ready (see fresh() in record.js): the step's follow() takes
// the video back to that window's start, and the step ends there, after the
// old page stays up NAV_HOLD (see runStep()), so the next step starts no
// earlier than it ends. Ended where the hold did, the step ended 0.95 s
// after the next one started in this stand-in. Here the kit's own runStep(),
// holdWhole() and follow(), with what needs a tab stubbed: in wait: 3 the
// page moves on twice, each page coming at once, and the third move is
// asked in fresh() of the second follow, its page coming 1.5 s later, while
// the tab still shows the page made ready, so that page's window starts (see
// comeIn()); a wait: 0.5 follows.
// On the test's own clock (see helpers.js onTestClock()), where each
// hold's seconds take no time and no load can move them.
test("a step whose holds left it a move asked before its window started ends where the video goes back to", { timeout: 30_000 }, async (t) => {
  const timeBefore = timeLeft();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.after(() => {
    t.mock.timers.reset();
    setTimeLimit(timeBefore);
  });
  // A call's answer, on the test's own clock (see helpers.js onTestClock()).
  const clocked = async (call) => {
    const end = await onTestClock(t, call);
    if (end.err) throw end.err;
    return end.value;
  };
  setTimeLimit(120_000);
  const recorder = new Recorder({ gone: () => false }, { dir: "unused", base: "https://acme.example/" });
  recorder.tab = { send: async () => ({}), on() {}, stopped: null };
  const win = { startReal: Date.now(), endReal: Infinity, startV: 0, factor: 1 };
  Object.assign(recorder, { live: win, windows: [win], url: "https://acme.example/" });
  let made = 0;
  const starts = [];
  const move = (url, commitIn) => {
    Object.assign(recorder, { navAt: Date.now(), navUrl: url });
    setTimeout(() => Object.assign(recorder, { committedAt: Date.now(), committedUrl: url }), commitIn);
  };
  recorder.pace = async () => {};
  recorder.docMark = async () => recorder.madeDoc;
  recorder.keep = () => {};
  recorder.waitForLoad = async () => {
    recorder.loadedAt = Date.now();
  };
  recorder.waitForDocsSince = async () => {};
  recorder.undrawnStop = async () => {};
  recorder.ready = async () => {
    made++;
    if (made > HOLD_PAGES + 1) assert.fail(`ready() was asked for a page ${made} times`);
    Object.assign(recorder, { navAt: 0, madeDoc: `p${made}`, madeAt: Date.now() });
    recorder.url = `https://acme.example/p${made}`;
    return { url: recorder.url, title: "" };
  };
  recorder.fresh = async () => {
    if (made === HOLD_PAGES) move("https://acme.example/slow", 1_500);
    await sleep(260);
    recorder.pending = { ts: Date.now(), y: 0, data: "" };
  };
  const startLive = recorder.startLive.bind(recorder);
  recorder.startLive = async (options) => {
    await startLive(options);
    starts.push(recorder.live.startV);
    if (made === 1) setTimeout(() => move("https://acme.example/two", 5), 100);
  };
  setTimeout(() => move("https://acme.example/one", 5), 50);
  const one = await clocked(recorder.runStep({ action: "wait", seconds: 3 }));
  const two = await clocked(recorder.runStep({ action: "wait", seconds: 0.5 }));
  const why = `step 1 ${one.start} to ${one.end}, step 2 from ${two.start}, windows from ${starts.join(", ")}`;
  assert.deepEqual([made, one.opened], [HOLD_PAGES + 1, "https://acme.example/p3"], why);
  assert.ok(Math.abs(one.end - (starts[HOLD_PAGES - 1] + NAV_HOLD)) < 1e-9, why);
  assert.ok(one.end <= two.start, why);
});

// A steps file's visit to an address the URL parser refuses, as
// https://a[/b]/, whose host fits so the file kept it (see normalizeStep() in
// steps.js), is told as the address given is when it is no web address (see
// parseAddress() in shots.js), by its first 200 characters (see
// shownAddress() in address.js), and nothing is opened (see runStep() in
// record.js). With 0.1.4 the demo ended in Node's own words, "step 1 (visit):
// Invalid URL", which named neither the address nor what is wrong with it.
test("a visit to an address the URL parser refuses is told as no web address, by its first 200 characters", async () => {
  const recorder = new Recorder({ gone: () => false }, { dir: "unused", base: "https://acme.example/" });
  recorder.url = "https://acme.example/";
  recorder.visit = async (url) => assert.fail(`${url} was opened`);
  // A host with a blank, which fits, and a path of 10,000 characters.
  const long = `http://exa mple.com/${"p".repeat(10_000)}`;
  for (const [url, words] of [["https://a[/b]/", "Not a web address: https://a[/b]/"], [long, `Not a web address: ${long.slice(0, 200)}`], ["http://exa mple.com/", "Not a web address: http://exa mple.com/"]]) {
    await assert.rejects(recorder.runStep({ action: "visit", url }), { message: words }, url.slice(0, 40));
  }
});

// The end of a hold's seconds while a move the page asked for within them is
// still under way (see overtime() in record.js): an outcome known by then
// needs no stop, a page to follow is followed and one that brings none lets
// the page that stayed go on on camera; one still under way stops the video
// at the seconds' end, takes out what a window took in after it, and is
// waited for off camera: a page it then brings is followed in the window
// that was live, which the video goes back in to the move (see follow()),
// and where it brings none, or a document nothing announced comes
// meanwhile, the video goes on from the seconds' end with a short
// crossfade. Here a stand-in recorder whose window has been live 3 s, the
// seconds ending at its 3 s, and a move asked 1 s before them.
// On the test's own clock (see helpers.js onTestClock()), where each
// hold's seconds take no time and no load can move them.
test("a hold whose seconds end while a move asked within them is still under way waits for it off camera and goes on from their end where it brought no page", { timeout: 20_000 }, async (t) => {
  const timeBefore = timeLeft();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.after(() => {
    t.mock.timers.reset();
    setTimeLimit(timeBefore);
  });
  // A call's answer, on the test's own clock (see helpers.js onTestClock()).
  const clocked = async (call) => {
    const end = await onTestClock(t, call);
    if (end.err) throw end.err;
    return end.value;
  };
  const standIn = () => {
    const recorder = new Recorder({ gone: () => false }, { dir: "unused", base: "https://acme.example/" });
    const now = Date.now();
    const win = { startReal: now - 3_000, endReal: Infinity, startV: 2, factor: 1 };
    Object.assign(recorder, { live: win, windows: [win], navAt: now - 1_000, navUrl: "https://acme.example/next" });
    // A frame kept 0.5 s before the seconds' end and one drawn 20 ms after it.
    recorder.frames.push({ v: 4.5, file: "a", cut: false, drawn: now - 500, win: true, sure: false }, { v: 5.02, file: "b", cut: false, drawn: now + 20, win: true, sure: false });
    recorder.drawnAt.push(now - 500, now + 20);
    recorder.went = [];
    recorder.fresh = async () => recorder.went.push("fresh");
    recorder.startLive = async ({ fade = 0 } = {}) => {
      recorder.went.push(`live ${fade} at ${recorder.v}`);
      recorder.live = { startReal: Date.now(), endReal: Infinity, startV: recorder.v, factor: 1 };
    };
    return { recorder, win, until: now };
  };
  const later = (fn) => setTimeout(fn, 80);
  // Known by the end: no stop.
  const page = standIn();
  page.recorder.committedAt = Date.now();
  assert.deepEqual(await clocked(page.recorder.overtime(page.until)), { next: "follow" });
  assert.equal(page.recorder.live, page.win, "a page known by the end stopped the window");
  const none = standIn();
  none.recorder.refusedAt = Date.now();
  assert.deepEqual(await clocked(none.recorder.overtime(none.until)), { next: "" });
  assert.deepEqual([none.recorder.navAt, none.recorder.live, none.recorder.went], [0, none.win, []], "a move known to bring no page by the end stopped the window");
  // Under way, then a page: the window ends at the seconds' end, the frame
  // after it goes, and the page is followed in that window.
  const came = standIn();
  later(() => (came.recorder.committedAt = Date.now()));
  const followed = await clocked(came.recorder.overtime(came.until));
  assert.deepEqual(followed, { next: "follow", from: came.win });
  assert.deepEqual([came.recorder.live, came.win.endReal, Math.round(came.recorder.v * 1000) / 1000, came.recorder.frames.map((f) => f.file), came.recorder.went], [null, came.until, 5, ["a"], []]);
  // Followed so, the video goes back to the move in that window.
  came.recorder.pace = async () => assert.fail("followed past the stand-in's end");
  came.recorder.cutAfter = () => {};
  await assert.rejects(clocked(came.recorder.follow(followed.from)), /followed past the stand-in's end/);
  assert.equal(Math.round(came.recorder.v * 1000) / 1000, 4 + NAV_HOLD, "the video did not go back to the move");
  // The demo's end waits for a move under way so too (see ending()), and
  // hands the page it brings to follow() with the window that was live.
  const ended = standIn();
  let handed;
  ended.recorder.follow = async (from = ended.recorder.live) => (handed = from);
  later(() => (ended.recorder.committedAt = Date.now()));
  await clocked(ended.recorder.ending(0));
  assert.equal(handed, ended.win, "the demo's end followed the page in no window");
  // Under way, then stopped by the demo, or a document nothing announced
  // came: the move is let be and the video goes on from the seconds' end.
  for (const [what, end] of [["stopped", (r) => (r.stoppedAt = Date.now())], ["a document nothing announced", (r) => (r.unready = Date.now())]]) {
    const one = standIn();
    later(() => end(one.recorder));
    assert.deepEqual(await clocked(one.recorder.overtime(one.until)), { next: "" }, what);
    assert.deepEqual([one.recorder.navAt, one.win.endReal, one.recorder.frames.map((f) => f.file), one.recorder.went], [0, one.until, ["a"], ["fresh", "live 0.15 at 5"]], what);
  }
  // No word of the move at all: the wait ends DOC_WAIT_MS after the
  // seconds' end, as follow()'s does, here with the clock set on by it.
  const silent = standIn();
  const clock = Date.now;
  let skew = 0;
  Date.now = () => clock() + skew;
  later(() => (skew = DOC_WAIT_MS + 1_000));
  try {
    assert.deepEqual(await clocked(silent.recorder.overtime(silent.until)), { next: "" });
  } finally {
    Date.now = clock;
  }
  assert.deepEqual([silent.recorder.navAt, silent.recorder.went], [0, ["fresh", "live 0.15 at 5"]]);
});

// A step whose request for another page, followed after the step, brought
// none ends where the video goes on, which follow() takes back to the
// request (see runStep() in record.js), so the next step does not start
// before it ends. Here a stand-in recorder whose wait's page asked for a
// move 30 ms before the wait's end, which brought no page.
// On the test's own clock (see helpers.js onTestClock()), where each
// hold's seconds take no time and no load can move them.
test("a step whose page's request, followed after it, brought no page ends where the video goes on", async (t) => {
  const timeBefore = timeLeft();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.after(() => {
    t.mock.timers.reset();
    setTimeLimit(timeBefore);
  });
  // A call's answer, on the test's own clock (see helpers.js onTestClock()).
  const clocked = async (call) => {
    const end = await onTestClock(t, call);
    if (end.err) throw end.err;
    return end.value;
  };
  const recorder = new Recorder({ gone: () => false }, { dir: "unused", base: "https://acme.example/" });
  const win = { startReal: Date.now() - 2_000, endReal: Infinity, startV: 0, factor: 1 };
  Object.assign(recorder, { live: win, windows: [win], url: "https://acme.example/" });
  recorder.holdWhole = async () => {
    await sleep(200);
    recorder.navAt = Date.now() - 30;
    recorder.navUrl = "https://acme.example/next";
  };
  recorder.follow = async () => {
    recorder.stopLive(recorder.navAt);
    recorder.navAt = 0;
    recorder.live = { startReal: Date.now(), endReal: Infinity, startV: recorder.v, factor: 1 };
    return null;
  };
  const record = await clocked(recorder.runStep({ action: "wait", seconds: 2 }));
  const next = recorder.now();
  assert.ok(record.end <= next, `the step ends at ${record.end} s, after the video goes on at ${next} s`);
  assert.ok(record.end > record.start + 0.1, `the step ends at ${record.end} s, its start ${record.start} s`);
});

// A page that a site's redirect sent to a long address is named there by
// the first 200 characters of that address in the words of what fails on it
// (see shownAddress() in address.js): the last line of a run whose start
// page answers 404 or with a bot check there (takeShots()), of a demo whose
// tour's home page does (pickPages() in tour.js), and of a demo whose visit,
// or whose click on a link, opens such a page, or one the browser could not
// open (visit() and ready() in record.js); and the note of a later window
// that landed elsewhere than the first (visit() in shots.js). Here each
// address has a query of 10,000 characters. Named whole, each of those last
// lines was 10,000 characters longer.
test("a page a redirect sent to a long address is named by its first 200 characters in the last line of a run, a tour and a demo that fail on it, and in a later window's note", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 600_000 }, async () => {
  const far = (path, letter) => `${path}?${letter.repeat(10_000)}`;
  const gone = far("/gone", "x");
  const bot = far("/bot", "y");
  const dead = far("/dead", "z");
  const desk = far("/d", "d");
  const phone = far("/m", "m");
  // The title of a page in the site's own words stands in quotes that no
  // quote in it ends, and starts no code span.
  const asks = 'Just a moment... "now" `run` \\';
  const asked = '"Just a moment... \\"now\\" \\`run\\` \\\\"';
  let home = "page";
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    const android = /Android/.test(req.headers["user-agent"] || "");
    if (req.url === "/" && home === "404") return res.writeHead(302, { Location: gone }).end();
    if (req.url === "/" && home === "bot") return res.writeHead(302, { Location: bot }).end();
    if (req.url === "/to404") return res.writeHead(302, { Location: gone }).end();
    if (req.url === "/tobot") return res.writeHead(302, { Location: bot }).end();
    if (req.url === "/todead") return res.writeHead(302, { Location: dead }).end();
    if (req.url.startsWith("/gone?")) return res.writeHead(404, html).end(page("Gone", "<main><h1>Gone</h1></main>"));
    if (req.url.startsWith("/bot?")) return res.writeHead(200, html).end(page(asks, "<p>Checking your browser before accessing the site.</p>"));
    if (req.url.startsWith("/dead?")) return void req.socket.destroy();
    if (req.url === "/twin") return res.writeHead(302, { Location: android ? phone : desk }).end();
    if (req.url.startsWith("/d?") && android) return res.writeHead(302, { Location: phone }).end();
    if (req.url.startsWith("/m?") || req.url.startsWith("/d?")) return res.writeHead(200, html).end(page("Twin", '<main><h1>Twin</h1><div style="height:1400px;background:rgb(0,120,200)"></div></main>'));
    res.writeHead(200, html).end(page("Acme", '<main><h1>Acme</h1><p>Words.</p><a id="to404" href="/to404">Gone</a> <a id="tobot" href="/tobot">Bot</a> <a id="todead" href="/todead">Dead</a></main>'));
  });
  const root = tempDir();
  const cut = (path) => `${origin}${path}`.slice(0, 200);
  const lastLine = (text) => text.trimEnd().split("\n").at(-1);
  try {
    // The run's start page and the tour's home page.
    for (const [mode, words, tour] of [
      ["404", `${cut(gone)} answered 404, so no screenshots were taken.`, false],
      ["bot", `${cut(bot)} answered with a bot check (${asked}) instead of its page, so no screenshots were taken. Open the site in a normal browser to check it.`, false],
      ["404", `${cut(gone)} answered 404, so no demo was recorded.`, true],
      ["bot", `${cut(bot)} answered with a bot check (${asked}) instead of its page, so no demo was recorded. Open the site in a normal browser to check it.`, true],
    ]) {
      home = mode;
      const out = path.join(root, `${mode}-${tour}`);
      const run = await runCli([...(tour ? ["demo"] : []), `${origin}/`, "--pages", "1", ...(tour ? ["--no-gif"] : ["--sizes", "desktop"]), "--timeout", "90", "--out", out]);
      assert.equal(run.status, 1, `${mode} ${tour}: ${run.stderr.slice(-400)}`);
      assert.ok(lastLine(run.stderr).endsWith(` ${words}`) && lastLine(run.stderr).length < 400, `${mode} ${tour}: ${lastLine(run.stderr).slice(0, 400)}`);
    }
    home = "page";
    // A demo's visit, and its clicks on links.
    for (const [steps, words] of [
      ["  - visit: /to404\n", `step 1 (visit): ${cut(gone)} answered 404.`],
      ['  - visit: /\n  - click: "#to404"\n', `step 2 (click): ${cut(gone)} answered 404.`],
      ['  - visit: /\n  - click: "#tobot"\n', `step 2 (click): ${cut(bot)} answered with a bot check (${asked}) instead of its page, so it cannot be recorded. Open the site in a normal browser to check it.`],
      ['  - visit: /\n  - click: "#todead"\n', `step 2 (click): ${cut(dead)} could not be opened.`],
    ]) {
      const file = path.join(root, `steps-${words.slice(0, 6)}-${steps.length}.yaml`);
      fs.writeFileSync(file, `url: ${origin}/\nsteps:\n${steps}`);
      const run = await runCli(["demo", `${origin}/`, "--steps", file, "--no-gif", "--timeout", "120", "--out", path.join(root, "demo")]);
      assert.equal(run.status, 1, `${steps}: ${run.stderr.slice(-400)}`);
      assert.equal(lastLine(run.stderr), `easyscreenshotkit demo: ${words}`, steps);
    }
    // A later window, the phone's, that landed elsewhere than the first.
    const out = path.join(root, "twin");
    const twin = await runCli([`${origin}/twin`, "--pages", "1", "--sizes", "desktop,mobile-full", "--timeout", "120", "--out", out]);
    assert.equal(twin.status, 0, twin.stderr.slice(-400));
    const [taken] = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8")).pages;
    assert.deepEqual([...taken.notes].sort(), [`mobile-full: opened ${cut(desk)} and landed on ${cut(phone)}`, `opened ${origin}/twin and landed on ${cut(desk)}`]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that loses its own style sheet to a closed connection is named in
// the words that stop the run by the first 200 characters of its address
// (see visit() in shots.js), as a tour names one that does so while it is
// read (see readWhole() in tour.js). Here the page of takingFiles() at an
// address given with a query of 10,000 characters, and a stand-in for the
// tour's watch of a page's files. Named whole, those words were 10,000
// characters longer.
test("a page at a long address that loses its own style sheet to a closed connection is named by its first 200 characters in the words that stop the run, and in a tour's", { skip: noBrowser || noOpenssl || (process.platform === "win32" && "the browser's stand-in is a shell script"), timeout: 300_000 }, () =>
  takingFiles(async ({ site, shots, reset, cutAfter }) => {
    const query = `?${"x".repeat(10_000)}`;
    const address = `${site.address}long${query}`;
    reset({ cutting: cutAfter(`/long${query}`) });
    await assert.rejects(shots("cut-long", { address }), { message: `${address.slice(0, 200)} lost its style sheet ${site.file()} while it was taken (net::ERR_CONNECTION_CLOSED), so no screenshots were taken: taken without it, the pictures would show the page without its styles. Try again, or check the page in a normal browser.` });
    assert.ok(site.ended >= 1, "the style sheet's connection was not ended");
    const { readWhole } = require("../skills/easyscreenshotkit/scripts/lib/tour");
    const files = { lost: () => [{ kind: "style sheet", url: "https://acme.example/s.css", error: "net::ERR_CONNECTION_CLOSED" }] };
    assert.throws(() => readWhole(files, address), { message: `${address.slice(0, 200)} lost its style sheet https://acme.example/s.css while it was opened (net::ERR_CONNECTION_CLOSED), so no demo was recorded: the tour would have chosen its pages from what the page showed without it. Try again, or check the page in a normal browser.` });
  }),
);

// navigate() names the address asked by its first 200 characters in each of
// its words (see openOnce() in chrome.js), as it names one the site led to:
// a demo's tour visits a page where a redirect landed it, and a run's later
// window opens the address its first window landed on, so the address is
// often one a site gave. Here a stand-in tab asked for an address with a
// query of 10,000 characters, for each way a try ends in words: the run's
// rule refuses the address before the browser opens it; it gives no answer
// in its time; it answers with a download; it, or where it led, is refused
// as the browser reaches it; the proxy refuses it, or where it led; the
// browser's own error; and a move its page makes before its load to an
// address the run refuses. Named whole, each of those words held all 10,026
// characters of the address. A page of the kit's own, a file of its run's
// folder, keeps its address whole.
test("navigate() names the address asked by its first 200 characters in each of its words, and a page of the kit's own whole", { timeout: 60_000 }, async () => {
  setTimeLimit(300_000);
  const address = `https://acme.example/long?${"x".repeat(10_000)}`;
  const shown = address.slice(0, 200);
  const away = "https://elsewhere.example/";
  const why = "not on the public internet";
  const ended = async (tab) => {
    const { error } = await tab.outcome;
    assert.ok(error, "navigate() did not fail");
    return { message: error.message, ...(error.reason ? { reason: error.reason } : {}), ...(error.refused ? { refused: error.refused } : {}) };
  };
  const there = { message: `Could not open ${shown}: it is ${why}.`, refused: why };
  const led = { message: `Could not open ${shown}: it leads to ${away}, which is ${why}.`, refused: `it leads to ${away}, which is ${why}` };
  const said = [];
  const refused = navigating(address, { guard: { refuses: async () => why }, tries: 0 });
  said.push(["refused by the run's rule", await ended(refused), there, refused]);
  const silent = navigating(address, { tries: 1 });
  await turn();
  await silent.answer(null, { timedOut: true });
  said.push(["no answer", await ended(silent), { message: `Could not open ${shown}: no answer in 60 s. The site may be down or slow, or the machine too busy: try again.`, reason: "no answer in 60 s" }, silent]);
  const download = navigating(address, { tries: 1 });
  await turn();
  await download.answer("net::ERR_ABORTED", { isDownload: true });
  said.push(["a download", await ended(download), { message: `Could not open ${shown}: it answers with a file to download instead of a page.`, refused: "a file to download instead of a page" }, download]);
  for (const [url, words] of [
    [address, there],
    [away, led],
  ]) {
    const tab = navigating(address, { tries: 1 });
    await turn();
    tab.emit(BARRED, { url, why, main: true, window: false, loader: "L1" });
    await tab.answer("net::ERR_CONNECTION_CLOSED");
    said.push([`refused as the browser reached ${url === address ? "it" : "where it led"}`, await ended(tab), words, tab]);
  }
  for (const [at, words] of [
    [address, there],
    [away, led],
  ]) {
    const tab = navigating(address, { proxy: { refusalOf: () => why, ...unreachedBy([]) }, tries: 1 });
    await turn();
    tab.asked("L1", at);
    await tab.answer("net::ERR_TUNNEL_CONNECTION_FAILED");
    said.push([`the proxy refused ${at === address ? "it" : "where it led"}`, await ended(tab), words, tab]);
  }
  const failed = navigating(address, { tries: 1 });
  await turn();
  await failed.answer("net::ERR_CONNECTION_REFUSED");
  said.push(["the browser's own error", await ended(failed), { message: `Could not open ${shown}: net::ERR_CONNECTION_REFUSED.`, reason: "net::ERR_CONNECTION_REFUSED" }, failed]);
  const moved = navigating(address, { tries: 1 });
  await turn();
  moved.asked();
  await moved.answer();
  moved.tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L1", url: address } });
  moved.tell("Network.requestWillBeSent", { requestId: "M1", loaderId: "M1", frameId: "main", type: "Document", request: { url: away } });
  moved.emit(BARRED, { url: away, why, main: true, window: false, loader: "M1" });
  said.push(["a move before its load", await ended(moved), led, moved]);
  // A page of the kit's own, a file of its run's folder, which no site gave,
  // keeps its address whole.
  const file = `file:///tmp/${"r".repeat(300)}/frames.html`;
  const own = navigating(file, { own: true, tries: 1 });
  await turn();
  await own.answer("net::ERR_FILE_NOT_FOUND");
  said.push(["a page of the kit's own", await ended(own), { message: `Could not open ${file}: net::ERR_FILE_NOT_FOUND.`, reason: "net::ERR_FILE_NOT_FOUND" }, own]);
  for (const [label, got, words, tab] of said) {
    assert.deepEqual(got, words, label);
    assert.deepEqual(tab.sent.filter((method) => method === "Page.navigate").length, label === "refused by the run's rule" ? 0 : 1, label);
  }
});

// Whether a head the run's proxy refused was the try's own is told by the
// requests for the page's document that the try sent against those the
// proxy took (see sent in openOnce() in chrome.js). A redirect the browser
// answers a request with itself, which carries a Non-Authoritative-Reason
// header or no address it came from, leaves that request out: on its first
// visit of an http address on port 80 of a public host, Chrome 155 named the
// address, then the same at https, then the address again, each after such
// a redirect with both signs. With the first request counted, the site's
// own empty 500 there was said to be too long while a frame of that host
// sent fetches of it with a header of 300,000 bytes, as the proxy took the
// one request of the try's that reached it. Either sign alone leaves the
// request out; a site's redirect through the proxy, with the proxy's
// address and no such header, does not. A final answer is told by the
// caches' and the service worker's flags alone: the proxy's own 400 keeps
// the proxy's words whatever the browser writes beside it.
test("a request the browser answered with a redirect of its own is not one the run's proxy took or refused, and one a site's redirect or the proxy answered is", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const address = "http://93.184.216.35/empty";
  const upgraded = "https://93.184.216.35/empty";
  const browsers = "net::ERR_HTTP_RESPONSE_CODE_FAILURE.";
  const proxys = "the browser's request for it is longer than the 256 KB that easyscreenshotkit's proxy takes.";
  const proxyTaking = (taken) => ({ refusalOf: () => "", ...unreachedBy([]), headOverOf: () => true, takenOf: () => taken });
  const own = (location, more = {}) => ({ status: 307, statusText: "Temporary Redirect", headers: { Location: location, "Non-Authoritative-Reason": "HttpsUpgrades" }, ...more });
  for (const [label, redirect, words] of [
    ["the browser's own, as Chrome 155 gives it", (location) => own(location), browsers],
    ["the browser's own header with an address", (location) => own(location, { remoteIPAddress: "127.0.0.1", remotePort: 9 }), browsers],
    ["no header and no address", (location) => ({ status: 307, statusText: "Temporary Redirect", headers: { Location: location } }), browsers],
    ["the site's, through the proxy", (location) => ({ status: 302, statusText: "Found", headers: { Location: location }, remoteIPAddress: "127.0.0.1", remotePort: 9 }), proxys],
  ]) {
    const tab = navigating(address, { proxy: proxyTaking(1), tries: 1 });
    await turn();
    tab.asked("L1", address);
    tab.tell("Network.requestWillBeSent", { requestId: "L1", loaderId: "L1", frameId: "main", type: "Document", request: { url: upgraded }, redirectResponse: redirect(upgraded) });
    tab.tell("Network.requestWillBeSent", { requestId: "L1", loaderId: "L1", frameId: "main", type: "Document", request: { url: address }, redirectResponse: redirect(address) });
    await tab.answer("net::ERR_HTTP_RESPONSE_CODE_FAILURE");
    const { error } = await tab.outcome;
    assert.equal(error && error.message, `Could not open ${address}: ${words}`, label);
  }
  const final = navigating(address, { proxy: proxyTaking(0), tries: 1 });
  await turn();
  final.asked("L1", address);
  final.tell("Network.responseReceived", { requestId: "L1", loaderId: "L1", frameId: "main", type: "Document", response: { url: address, status: 400, statusText: "Bad Request", headers: { "Non-Authoritative-Reason": "HttpsUpgrades" } } });
  await final.answer("net::ERR_HTTP_RESPONSE_CODE_FAILURE");
  const { error } = await final.outcome;
  assert.equal(error && error.message, `Could not open ${address}: ${proxys}`, "a final answer");
});

// A page that a site's redirect sent to a long address, and that the browser
// could not open when it was asked for there again, is named by the first
// 200 characters of that address (see openOnce() in chrome.js): in the last
// line of a demo whose tour kept the page where it landed (pickPages() in
// tour.js) and whose visit of it was answered with a download (visit() in
// record.js), and in the note of a run's later window, the phone's, that
// opened the address the first window landed on and was answered with a
// download, or sent to an address the run refuses (visit() in shots.js).
// Here each address has a query of 10,000 characters. Named whole, the
// demo's last line was 10,135 characters long (Chrome 155).
test("a page a redirect sent to a long address is named by its first 200 characters where the browser could not open it again: the last line of a demo whose tour visits it, and a later window's note", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 600_000 }, async () => {
  const far = (path, letter) => `${path}?${letter.repeat(10_000)}`;
  const landed = far("/b", "b");
  const desk = far("/d", "d");
  let phone = "download";
  let visits = 0;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const attachment = { "Content-Type": "application/octet-stream", "Content-Disposition": "attachment; filename=file.bin" };
  const tall = (title) => page(title, `<main><h1>${title}</h1><p>Words about ${title}.</p><div style="height:2400px;background:rgb(0,120,200)"></div></main>`);
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    const android = /Android/.test(req.headers["user-agent"] || "");
    if (req.url === "/a") return res.writeHead(302, { Location: landed }).end();
    // The tour's check of the page gets it; the demo's visit, a download.
    if (req.url.startsWith("/b?")) return ++visits === 1 ? res.writeHead(200, html).end(tall("B")) : res.writeHead(200, attachment).end("b");
    if (req.url === "/twin") return res.writeHead(302, { Location: desk }).end();
    if (req.url.startsWith("/d?") && android) return phone === "download" ? res.writeHead(200, attachment).end("d") : res.writeHead(302, { Location: "http://10.0.0.1:8080/x" }).end();
    if (req.url.startsWith("/d?")) return res.writeHead(200, html).end(tall("Twin"));
    res.writeHead(200, html).end(tall("Acme"));
  });
  const root = tempDir();
  const cut = (path) => `${origin}${path}`.slice(0, 200);
  const lastLine = (text) => text.trimEnd().split("\n").at(-1);
  try {
    const demo = await runCli(["demo", `${origin}/`, "--page", "/a", "--pages", "2", "--no-gif", "--timeout", "150", "--out", path.join(root, "demo")]);
    assert.equal(demo.status, 1, demo.stderr.slice(-400));
    const said = lastLine(demo.stderr);
    assert.ok(said.length < 400, `the last line is ${said.length} characters: ${said.slice(0, 300)}`);
    assert.ok(said.startsWith("easyscreenshotkit demo: step ") && said.endsWith(` (visit): Could not open ${cut(landed)}: it answers with a file to download instead of a page.`), said);
    assert.ok(visits >= 2, `the page was asked for ${visits} times, not by the tour's check and the demo's visit`);
    for (const [mode, words] of [
      ["download", `mobile-full could not be taken: Could not open ${cut(desk)}: it answers with a file to download instead of a page.`],
      ["refused", `mobile-full could not be taken: Could not open ${cut(desk)}: it leads to http://10.0.0.1:8080/x, which is not on the public internet, and not on the host and port given.`],
    ]) {
      phone = mode;
      const out = path.join(root, `twin-${mode}`);
      const twin = await runCli([`${origin}/twin`, "--pages", "1", "--sizes", "desktop,mobile-full", "--timeout", "120", "--out", out]);
      assert.equal(twin.status, 0, `${mode}: ${twin.stderr.slice(-400)}`);
      const [taken] = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8")).pages;
      assert.ok(taken.notes.includes(words), `${mode}: ${taken.notes.map((note) => `[${note.length}] ${note.slice(0, 120)}`).join(" | ")}`);
      for (const note of taken.notes) assert.ok(note.length < 400, `${mode}: a note of ${note.length} characters: ${note.slice(0, 120)}`);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// An address written without a scheme on a host that fills the first 200
// characters navigate() names an address by (see shownAddress() in
// address.js) still gets the words to give http://, from a run (see
// schemeHint()): the scheme, host and port are matched as far as those
// words name them. --pwa-check names the address given whole where it could
// not read it, and is matched so. A host of labels of 60, 60, 60 and 50
// characters and example, 241 in all, is a name DNS can hold.
test("an address with no scheme on a host as long as the words name says to give http://", () => {
  const { schemeHint } = require("../skills/easyscreenshotkit/scripts/lib/shots");
  const host = `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(50)}.example`;
  const raw = `${host}:3000/docs`;
  const asked = `https://${raw}`;
  for (const words of [`Could not open ${asked.slice(0, 200)}: net::ERR_SSL_PROTOCOL_ERROR.`, `Could not read ${asked}: EPROTO.`]) {
    const got = schemeHint(new Error(words), raw, asked);
    assert.equal(got.message, `${words.replace(/\.$/, "")}. An address written without a scheme is read as https://: if the site has no https, give the same address with http:// in front.`, words.slice(0, 20));
  }
  // Another host whose first 200 characters differ is not the one asked.
  const other = `https://${"z".repeat(60)}${host.slice(60)}:3000/docs`;
  const elsewhere = new Error(`Could not open ${other.slice(0, 200)}: net::ERR_SSL_PROTOCOL_ERROR.`);
  assert.equal(schemeHint(elsewhere, raw, asked), elsewhere);
});

// The note on a version of the home page in the language asked for that was
// not taken names it by the first 200 characters of the address the home
// page gave for it (see alternateNote() in shots.js), in a run's files and in
// a demo's tour, which share the note, and so does the progress line that
// opens that version (see takeShots() in shots.js and pickPages() in
// tour.js). Here a home page that names its tr version at an address with a
// query of 8,000 characters, which answers 404. Named whole, the note was
// 8,175 characters long in SCREENSHOTS.md, and the progress line 8,051.
test("the note on a version of the home page in the language asked for names it by the first 200 characters of its address", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 600_000 }, async () => {
  const { alternateNote } = require("../skills/easyscreenshotkit/scripts/lib/shots");
  const alt = `/tr/?${"x".repeat(8_000)}`;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme", '<main><h1>Acme</h1><p>Words.</p><div style="height:1400px;background:rgb(0,120,200)"></div></main>', { head: `<link rel="alternate" hreflang="tr" href="${alt}">` }));
    if (req.url.startsWith("/tr/")) return res.writeHead(404, html).end(page("Missing", "<main><h1>Missing</h1></main>"));
    res.writeHead(404).end();
  });
  const root = tempDir();
  const note = `The home page names its tr version at ${`${origin}${alt}`.slice(0, 200)}, which was left out (the page answered 404), and the home page was taken with tr as the browser's language.`;
  try {
    assert.equal(alternateNote({ lang: "tr", href: `${origin}${alt}` }, "tr", "which was left out (the page answered 404)"), note);
    const out = path.join(root, "out");
    const run = await runCli([`${origin}/`, "--lang", "tr", "--pages", "2", "--sizes", "desktop", "--timeout", "120", "--out", out]);
    assert.equal(run.status, 0, run.stderr.slice(-400));
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.ok(manifest.notes.includes(note), manifest.notes.map((one) => `[${one.length}] ${one.slice(0, 120)}`).join(" | "));
    const longest = (text) => Math.max(...text.split("\n").map((line) => line.length));
    assert.ok(longest(fs.readFileSync(path.join(out, "SCREENSHOTS.md"), "utf8")) < 400, "SCREENSHOTS.md has a long line");
    assert.ok(longest(run.stdout) < 400, `the summary has a line of ${longest(run.stdout)} characters`);
    const opening = `Opening its tr version, ${`${origin}${alt}`.slice(0, 200)}\n`;
    assert.ok(run.stderr.includes(opening) && longest(run.stderr) < 400, `the progress has a line of ${longest(run.stderr)} characters`);
    const demo = await runCli(["demo", `${origin}/`, "--lang", "tr", "--no-gif", "--timeout", "240", "--out", path.join(root, "demo")]);
    assert.equal(demo.status, 0, demo.stderr.slice(-400));
    assert.ok(demo.stderr.includes(opening) && longest(demo.stderr) < 400, `the demo's progress has a line of ${longest(demo.stderr)} characters`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A run with --pwa names the site's manifest in its note by the first 200
// characters of its address (see checkSite() in shots.js and cutManifest()
// in pwa.js), as --pwa-check does: here a home page that links its manifest
// at an address with a query of 8,000 characters, which answers 404. Named
// whole, the summary had a line of 8,107 characters, SCREENSHOTS.md one of
// 8,097 and manifest.json a note of 8,111.
test("a run with --pwa names a manifest at a long address by its first 200 characters in its note", { skip: noBrowser, timeout: 600_000 }, async () => {
  const link = `/m?${"x".repeat(8_000)}`;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme", '<main><h1>Acme</h1><p>Words about Acme and what it makes for teams.</p><div style="height:1400px;background:rgb(0,120,200)"></div></main>', { head: `<link rel="manifest" href="${link}">` }));
    res.writeHead(404, { "Content-Type": "text/plain" }).end("missing");
  });
  const root = tempDir();
  const note = `The site's manifest could not be checked: Could not read ${`${origin}${link}`.slice(0, 200)}...: answered 404.`;
  try {
    const out = path.join(root, "out");
    const run = await runCli([`${origin}/`, "--pwa", "--pages", "1", "--sizes", "desktop", "--timeout", "150", "--out", out]);
    assert.equal(run.status, 0, run.stderr.slice(-400));
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.equal(manifest.pwa.note, note);
    assert.equal(manifest.pwa.site.manifest, `${origin}${link}`, "manifest.json keeps the whole address");
    const longest = (text) => Math.max(...text.split("\n").map((line) => line.length));
    const markdown = fs.readFileSync(path.join(out, "SCREENSHOTS.md"), "utf8");
    assert.ok(markdown.includes(note) && longest(markdown) < 400, "SCREENSHOTS.md");
    assert.ok(run.stdout.includes(note) && longest(run.stdout) < 400, `the summary has a line of ${longest(run.stdout)} characters`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A run and a demo that cannot reach the address given, a name under
// localhost of labels of 60, 60, 60 and 50 characters, 243 in all, which DNS
// allows, at port 2, with http_proxy set, add nothing on
// that proxy, as README says of an address of this machine: the words name
// the address by its first 200 characters (see openOnce() in chrome.js), and
// the host is read from the address given, or from the one the first step
// of a demo visited (see throughNoProxy() in address.js). Read from the
// words, it had lost its end, and the run's last line, 471 characters, and
// the tour's, 476, said the kit does not use that proxy (Chrome 155). A run
// of one page opens the address given; a run of more than one page and a
// tour open its home page first (see homeOf() in pick.js), which has no
// user part: given with a user part, they said it too, 471 and 476
// characters, and so did a demo from a steps file whose first step visited
// the host and port given by https, 492 (Chrome 155). The demos: a
// tour, which opens the home page before it records (pickPages() in
// tour.js), and two from a steps file whose first step visits the address
// given or that host and port by https (makeDemo() in demo.js).
test("a run and a demo that cannot reach a long name under localhost given add nothing on a proxy setting", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 300_000 }, async () => {
  const host = `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(50)}.localhost`;
  // Port 2, which Chrome sends to and which only root may listen on: a port
  // that was free a moment ago could be taken meanwhile by any program of
  // the machine, a parallel test file's server among them, which the runs
  // would then reach, as the dialer of proxy.test.js says it happened to the
  // kit's tests before (see refusing() there).
  const port = 2;
  await new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => assert.fail("something of this machine listens on port 2"));
    socket.once("error", (err) => resolve(assert.equal(err.code, "ECONNREFUSED")));
  });
  const address = `http://${host}:${port}/`;
  const words = `Could not open ${address.slice(0, 200)}: net::ERR_CONNECTION_REFUSED.`;
  const user = `http://user:pw@${host}:${port}/`;
  const secure = `Could not open ${`https://${host}:${port}/`.slice(0, 200)}: net::ERR_CONNECTION_REFUSED.`;
  const { https_proxy, HTTPS_PROXY, http_proxy, HTTP_PROXY, all_proxy, ALL_PROXY, ...base } = process.env;
  const env = { ...base, http_proxy: "http://127.0.0.1:9" };
  const root = tempDir();
  const steps = path.join(root, "visit.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n");
  const bySecure = path.join(root, "https.yaml");
  fs.writeFileSync(bySecure, `steps:\n  - visit: https://${host}:${port}/\n`);
  try {
    for (const [name, args, line] of [
      ["run", [address, "--pages", "1", "--sizes", "desktop", "--timeout", "60", "--out", path.join(root, "shots")], `easyscreenshotkit: ${words}`],
      ["tour", ["demo", address, "--no-gif", "--timeout", "60", "--out", path.join(root, "tour")], `easyscreenshotkit demo: ${words}`],
      ["steps", ["demo", address, "--steps", steps, "--no-gif", "--timeout", "60", "--out", path.join(root, "steps")], `easyscreenshotkit demo: step 1 (visit): ${words}`],
      ["run of more than one page, with a user part", [user, "--sizes", "desktop", "--timeout", "60", "--out", path.join(root, "home")], `easyscreenshotkit: ${words}`],
      ["tour, with a user part", ["demo", user, "--no-gif", "--timeout", "60", "--out", path.join(root, "tour-user")], `easyscreenshotkit demo: ${words}`],
      ["steps, visiting by https", ["demo", address, "--steps", bySecure, "--no-gif", "--timeout", "60", "--out", path.join(root, "https")], `easyscreenshotkit demo: step 1 (visit): ${secure}`],
    ]) {
      const got = await runCli(args, { env });
      assert.equal(got.status, 1, `${name}: ${got.stderr.slice(-600)}`);
      const last = got.stderr.trimEnd().split("\n").at(-1);
      assert.ok(last === line, `${name}: the last line is [${last.length}] ${last}`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
