"use strict";

// A demo's waits, in a real headless browser (skipped when none is
// installed) and with stand-in tabs: for a view to draw, for the page a
// click or a step asked for, for a request, and for a page that sends itself
// on to an address that never answers; a tab that crashes or a browser that
// ends while it waits; and what README.md and SKILL.md say of those waits.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { findChrome, launch, CAME, HALTED, CRASHED } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { setTimeLimit, timeLeft, sleep } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { watchRequests, settle } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { Recorder, DOC_WAIT_MS } = require("../skills/easyscreenshotkit/scripts/lib/record");
const { pickPages } = require("../skills/easyscreenshotkit/scripts/lib/tour");
const { refusalNotes, pageEntries } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { findFfmpeg } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { readPng, pngOf, serve, near, tempProblem, missingOnCi, onTestClock } = require("./helpers");
const { ORANGE, page, tempDir, noOpenssl, closingSite, asClosed, endsAsClosed } = require("./shots-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

// A temp folder the kit starts no browser from skips every test that
// starts one, real or a stand-in, with the kit's own reason (see
// helpers.js tempProblem).
const noTemp = tempProblem();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp;

// A view a click showed whose app sends the tab on to another page while
// run() waits for the view to draw (see redrawn() in record.js): /app's
// hashchange handler names the view "App account", and as the wait starts
// the test sets location.href to /login in the page, as the app's own script
// would, and lets the wait begin once /login is in the tab. The title read
// then is the title of the page that came, and the tab no longer shows the
// document made ready: steps.json names the view with none, and /login with
// its own.
test("a view whose app sends the tab on to another page while a demo waits for the view to draw is not named in steps.json with that page's title", { skip: noBrowser, timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/app") return res.writeHead(200, html).end(page("App", '<h1 id="h">Home</h1><a id="acc" href="#/account" style="font-size:40px">Account</a><div style="height:2000px"></div><script>addEventListener("hashchange", () => { document.getElementById("h").textContent = "Account"; document.title = "App account"; });</script>'));
    if (req.url === "/login") return res.writeHead(200, html).end(page("Login", '<h1>Login</h1><a href="/app">Back</a><div style="height:2000px"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const asked = [];
    recorder.tab.on("Page.frameRequestedNavigation", (p) => asked.push(at(p.url)));
    const committed = [];
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
    });
    let inFirst = false;
    const redrawn = recorder.redrawn.bind(recorder);
    recorder.redrawn = async () => {
      await recorder.tab.send("Runtime.evaluate", { expression: 'location.href = "/login"' });
      for (const end = Date.now() + 10_000; !committed.includes("/login") && Date.now() < end; ) await sleep(20);
      inFirst = committed.includes("/login");
      return redrawn();
    };
    try {
      await recorder.run({ action: "visit", url: "/app" });
      const click = await recorder.run({ action: "click", target: { css: "#acc" }, zoom: false });
      const during = [...asked];
      await recorder.run({ action: "wait", seconds: 1 });
      const take = await recorder.finish();
      const why = `the page asked for ${during.join(", ") || "nothing"} during the click; /login was in the tab before the wait began: ${inFirst}; take.urls ${JSON.stringify(take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]))}; the recorder's pages ${JSON.stringify(recorder.pages.map((one) => [at(one.url), one.title]))}`;
      assert.ok(at(click.opened) === "/app#/account" && during.includes("/login") && inFirst, `the sequence did not come as meant: ${why}`);
      const entries = pageEntries(take, { fps: take.fps, frames: Math.round(take.duration * take.fps) }).map((one) => [at(one.url), one.title]);
      assert.deepEqual(entries, [["/app", "App"], ["/app#/account", ""], ["/login", "Login"]], why);
      // Nor is the view kept with no title, which would take the place of a
      // title read for it when it came before.
      assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [["/app", "App"], ["/login", "Login"]], why);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same view, whose page asks for a file or for an address the run does
// not open as the wait for the view to draw starts: the request leads
// nowhere and the tab keeps the view, so steps.json names it with its own
// title, as when the page asks for nothing.
test("a view whose page asks for a file or an address the run does not open while a demo waits for the view to draw keeps its own title in steps.json", { skip: noBrowser, timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/app") return res.writeHead(200, html).end(page("App", '<h1 id="h">Home</h1><a id="acc" href="#/account" style="font-size:40px">Account</a><div style="height:2000px"></div><script>addEventListener("hashchange", () => { document.getElementById("h").textContent = "Account"; document.title = "App account"; });</script>'));
    if (req.url === "/dl") return res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="x.bin"' }).end(Buffer.alloc(1000));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    for (const [name, go] of [["a file", "/dl"], ["an address the run does not open", "http://10.0.0.1/"]]) {
      const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
      await recorder.open();
      const asked = [];
      recorder.tab.on("Page.frameRequestedNavigation", (p) => asked.push(at(p.url)));
      const redrawn = recorder.redrawn.bind(recorder);
      recorder.redrawn = async () => {
        await recorder.tab.send("Runtime.evaluate", { expression: `location.href = ${JSON.stringify(go)}` });
        return redrawn();
      };
      try {
        await recorder.run({ action: "visit", url: "/app" });
        const click = await recorder.run({ action: "click", target: { css: "#acc" }, zoom: false });
        const during = [...asked];
        await recorder.run({ action: "wait", seconds: 1 });
        const take = await recorder.finish();
        const shown = await recorder.eval("document.title");
        const why = `the page asked for ${during.join(", ") || "nothing"} during the click; the tab's title at the end ${JSON.stringify(shown)}; take.urls ${JSON.stringify(take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]))}; refused ${JSON.stringify(take.refused.map(at))}; barred ${JSON.stringify(take.barred.map((one) => one.url))}; the recorder's pages ${JSON.stringify(recorder.pages.map((one) => [at(one.url), one.title]))}`;
        assert.ok(at(click.opened) === "/app#/account" && during.includes(go) && shown === "App account", `${name}: the sequence did not come as meant: ${why}`);
        const entries = pageEntries(take, { fps: take.fps, frames: Math.round(take.duration * take.fps) }).map((one) => [at(one.url), one.title]);
        assert.deepEqual(entries, [["/app", "App"], ["/app#/account", "App account"]], `${name}: ${why}`);
        assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [["/app", "App"], ["/app#/account", "App account"]], `${name}: ${why}`);
      } finally {
        await recorder.close();
      }
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same view in run() with a stand-in for the tab (see the view block of
// run() in record.js): a click shows /app#/account of /app, made ready with
// the mark "1 0", and as the wait for the view to draw starts the row's page
// asks for another document, or a document comes that nothing announced.
// /login, whose mark is "2 0", comes in the tab before the recorder reads
// anything, after its first read, or never. A title read in /app is "App
// account", in /login "Login". The view keeps its title only where the tab,
// asked after the title was read, still showed /app.
test("a view's title is kept only where the tab, asked after the title was read, still shows the document made ready", async () => {
  const rows = [
    // name, what the page does, when /login comes, the mark of /app, the reads, the recorder's pages
    ["nothing asked", {}, "never", "1 0", ["title"], [["/app#/account", "App account"]]],
    ["a request that led nowhere", { ask: true }, "never", "1 0", ["title", "mark"], [["/app#/account", "App account"]]],
    ["a request whose page came before the title was read", { ask: true }, "first", "1 0", ["title", "mark"], []],
    ["a request whose page came after the title was read", { ask: true }, "between", "1 0", ["title", "mark"], []],
    ["a request that led nowhere in a page that gave no mark", { ask: true }, "never", null, ["title"], []],
    ["a document nothing announced", { unready: true }, "never", "1 0", [], []],
    ["a document nothing announced heard of while the title was read", { unreadyAtTitle: true }, "never", "1 0", ["title"], []],
  ];
  for (const [name, does, comes, made, reads, pages] of rows) {
    const recorder = new Recorder(null, { dir: os.tmpdir(), base: "https://acme.com/" });
    recorder.url = "https://acme.com/app";
    recorder.madeDoc = made;
    let shows = "/app";
    const order = [];
    const read = (what, value) => {
      order.push(what);
      if (comes === "between") shows = "/login";
      return value;
    };
    recorder.click = async () => {
      recorder.url = "https://acme.com/app#/account";
      return {};
    };
    recorder.redrawn = async () => {
      if (does.ask) recorder.navAt = Date.now();
      if (does.unready) recorder.unready = Date.now();
      if (comes === "first") shows = "/login";
      return false;
    };
    recorder.viewTitle = async () => {
      if (does.unreadyAtTitle) recorder.unready = Date.now();
      return read("title", shows === "/app" ? "App account" : "Login");
    };
    recorder.docMark = async () => read("mark", shows === "/app" ? made : "2 0");
    // No tab to read the moves of its guard from (see readHeld()).
    recorder.readHeld = async () => {};
    const record = await recorder.run({ action: "click", target: { css: "#acc" } });
    const got = recorder.pages.map((one) => [one.url.replace("https://acme.com", ""), one.title]);
    assert.deepEqual([record.opened, order, got], ["https://acme.com/app#/account", reads, pages], name);
  }
});

// A page a demo's click asks for whose server never answers (see
// watchDocs() and follow() in record.js): once it has had no answer for
// 15 s, the request is stopped, as the browser's Stop button stops it, the
// steps after it read the page at once, and the demo's notes name it.
// Chrome 155 answered no read of the page while the request was out:
// without the stop the click's step took 61.6 s and the scroll after it
// failed in the words "Page.getLayoutMetrics timed out". The page's own
// request still under way ends with the stop, as with that button. Then a
// link answered 204, which leads nowhere too but leaves no request for a
// document of the page out, a frame's request for one being no such
// request: nothing is stopped, the page's own request gets its answer, and
// no note names it.
test("a page a demo's click asks for that never answers is stopped once the demo has waited for it, and the steps after it read the page at once", { skip: noBrowser, timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const hung = [];
  const closed = [];
  let slow = null;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/app") return res.writeHead(200, html).end(page("App", '<h1>App</h1><a id="go" href="/hang" style="font-size:40px">Go</a> <a id="none" href="/none" style="font-size:40px">None</a><div style="height:4000px"></div><script>for (const id of ["go", "none"]) document.getElementById(id).addEventListener("click", () => { document.body.append(Object.assign(document.createElement("iframe"), { src: "/frame" })); fetch("/slow").then((r) => r.text()).then((t) => (document.title = `App ${t}`), () => (document.title = "App failed")); });</script>'));
    if (req.url === "/hang") {
      hung.push(res);
      return void res.on("close", () => closed.push("/hang"));
    }
    if (req.url === "/frame") return void hung.push(res);
    if (req.url === "/none") return res.writeHead(204).end();
    if (req.url === "/slow") {
      let gone = false;
      res.on("close", () => (gone = true));
      return void (slow = () => gone || res.writeHead(200, { "Content-Type": "text/plain" }).end("got"));
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const asked = [];
    recorder.tab.on("Page.frameRequestedNavigation", (p) => asked.push(at(p.url)));
    const committed = [];
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
    });
    const why = () => `the page asked for ${asked.join(", ") || "nothing"}; documents ${committed.join(", ")}; the server's connection of /hang closed: ${closed.length > 0}`;
    // The page's title once its own request has its answer or has failed.
    const titled = async (title) => {
      let shown = "";
      for (const end = Date.now() + 5_000; Date.now() < end && shown !== title; await sleep(50)) shown = String(await recorder.eval("document.title"));
      return shown;
    };
    try {
      await recorder.run({ action: "visit", url: "/app" });
      let began = Date.now();
      const click = await recorder.run({ action: "click", target: { css: "#go" }, zoom: false });
      const clickMs = Date.now() - began;
      assert.ok(asked.includes("/hang") && committed.join() === "/app" && !click.opened, `the sequence did not come as meant: ${why()}`);
      assert.ok(clickMs < 30_000, `the click's step took ${clickMs} ms, where the demo waits 15 s for the page a click asks for: ${why()}`);
      // The browser ended the request, and the proxy then its connection
      // to the server.
      for (const end = Date.now() + 2_000; !closed.length && Date.now() < end; ) await sleep(20);
      assert.deepEqual(closed, ["/hang"], why());
      assert.equal(await titled("App failed"), "App failed", "the page's own request, as the request it made for /hang was stopped");
      began = Date.now();
      await recorder.run({ action: "scroll", by: 300 });
      const scrollMs = Date.now() - began;
      const y = await recorder.eval("scrollY");
      assert.ok(scrollMs < 10_000 && y === 300, `the scroll took ${scrollMs} ms and left the page at ${y}`);
      slow = null;
      const none = await recorder.run({ action: "click", target: { css: "#none" }, zoom: false });
      assert.ok(asked.includes("/none") && committed.join() === "/app" && !none.opened && slow, `the sequence did not come as meant: ${why()}`);
      // What the page asked for as the link was clicked comes now.
      slow();
      assert.equal(await titled("App got"), "App got", "the page's own request, after a link answered 204");
      await recorder.run({ action: "wait", seconds: 1 });
      const take = await recorder.finish();
      const entries = pageEntries(take, { fps: take.fps, frames: Math.round(take.duration * take.fps) }).map((one) => [at(one.url), one.title]);
      assert.deepEqual([entries, take.refused, take.unreached, take.lost], [[["/app", "App"]], [], [], []], why());
      assert.deepEqual(refusalNotes(take), [`A page asked for ${origin}/hang, which gave no answer in 15 s: the demo stopped it, and the page stayed where it was.`], why());
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    for (const res of hung) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo's click on a link whose server answers 204 or 205, after which
// the browser commits no document and stays on the page it shows (see
// NO_DOCUMENT in record.js): the step goes on at that answer, and the page
// stays. And a page a demo's visit makes ready that sends itself on 300 ms
// after its load to an address answered so: it is made ready as it is,
// at that answer. Nothing ended the waits for the page such a request
// would have brought: on Chrome 155 the click's step took 16.6 s, as
// follow() waited its whole 15 s, and the visit 40.7 s, as ready()'s first
// wait ran out its 40 s.
test("a demo's click on a link answered 204 or 205 goes on at that answer, and a page made ready that sends itself on to such an address is made ready at it", { skip: noBrowser, timeout: 150_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const answered = {};
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Home", '<h1>Home</h1><p><a id="no" href="/no-content" style="font-size:40px">No content</a> <a id="reset" href="/reset" style="font-size:40px">Reset</a></p><div style="height:3000px"></div>'));
    if (req.url === "/r1") return res.writeHead(200, html).end(page("R1", '<h1>R1</h1><div style="height:3000px"></div><script>addEventListener("load", () => setTimeout(() => { location.href = "/no-content"; }, 300));</script>'));
    const status = { "/no-content": 204, "/reset": 205 }[req.url];
    if (!status) return res.writeHead(404).end("not found");
    answered[req.url] = [...(answered[req.url] || []), Date.now()];
    res.writeHead(status).end();
  });
  const root = tempDir();
  setTimeLimit(140_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const committed = [];
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
    });
    try {
      await recorder.run({ action: "visit", url: "/" });
      for (const [css, where] of [
        ["#no", "/no-content"],
        ["#reset", "/reset"],
      ]) {
        await recorder.run({ action: "click", target: { css } });
        const endedAt = Date.now();
        const last = (answered[where] || []).slice(-1)[0];
        assert.ok(last, `${where} was not asked for: documents ${committed.join(", ")}`);
        assert.ok(endedAt - last < 8_000, `the click on ${css} went on ${endedAt - last} ms after ${where} was answered`);
      }
      assert.deepEqual(committed, ["/"]);
      assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [["/", "Home"]]);
      await recorder.run({ action: "visit", url: "/r1" });
      const visited = Date.now();
      const sent = (answered["/no-content"] || []).slice(-1)[0];
      assert.ok(answered["/no-content"].length === 2, `/no-content was asked ${answered["/no-content"].length} times`);
      assert.ok(visited - sent < 20_000, `the visit went on ${visited - sent} ms after /no-content was answered`);
      assert.deepEqual(committed, ["/", "/r1"]);
      assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [
        ["/", "Home"],
        ["/r1", "R1"],
      ]);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo's click on a button whose script sets location and then calls
// window.stop(), which ends the request at once with no answer and no page
// (Chrome 155 ended it as aborted 2 ms after it was sent): the step goes on
// within a few seconds of that end, and the page stays (see wentNowhere() in
// record.js). A click whose script moves on a second time 50 ms later still
// opens the second page, whose move ended the first's request in the same
// way. And a page a demo's visit makes ready that does the same 1 s after
// its load is made ready as it is, within a few seconds. Nothing ended the
// waits for the page such a request would have brought: on Chrome 155 the
// click's step took 16.6 s and the visit 40.7 s.
test("a demo's click whose page ends the move it asked for goes on at once, and a page made ready that does so is made ready at once", { skip: noBrowser, timeout: 150_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const held = [];
  const tall = '<div style="height:3000px"></div>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Home", `<h1>Home</h1><p><button id="stop" onclick="location.href = '/held'; window.stop();" style="font-size:40px">Stop</button> <button id="twice" onclick="location.href = '/held'; setTimeout(() => { location.href = '/r2'; }, 50);" style="font-size:40px">Twice</button></p>${tall}`));
    if (req.url === "/r2") return res.writeHead(200, html).end(page("R2", `<h1>R2</h1>${tall}`));
    if (req.url === "/onstop") return res.writeHead(200, html).end(page("On", `<h1>On</h1>${tall}<script>addEventListener("load", () => setTimeout(() => { location.href = "/held"; window.stop(); }, 1000));</script>`));
    if (req.url === "/held") return void held.push(res);
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(140_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const committed = [];
    const ended = [];
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
    });
    recorder.tab.on("Network.loadingFailed", (p) => {
      if (p.type === "Document" && p.canceled) ended.push(Date.now());
    });
    const why = () => `documents ${committed.join(", ")}; requests the page ended: ${ended.length}`;
    try {
      await recorder.run({ action: "visit", url: "/" });
      const stop = await recorder.run({ action: "click", target: { css: "#stop" }, zoom: false });
      const stopped = Date.now();
      assert.equal(ended.length, 1, why());
      assert.ok(stopped - ended[0] < 5_000, `the click on #stop went on ${stopped - ended[0]} ms after the page ended its request: ${why()}`);
      assert.equal(stop.opened, undefined, why());
      assert.deepEqual(committed, ["/"], why());
      const twice = await recorder.run({ action: "click", target: { css: "#twice" }, zoom: false });
      assert.equal(at(twice.opened), "/r2", why());
      assert.deepEqual(committed, ["/", "/r2"], why());
      await recorder.run({ action: "visit", url: "/onstop" });
      const visited = Date.now();
      assert.equal(ended.length, 3, why());
      assert.ok(visited - ended[2] < 10_000, `the visit went on ${visited - ended[2]} ms after the page ended its request: ${why()}`);
      assert.deepEqual(committed, ["/", "/r2", "/onstop"], why());
      assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [
        ["/", "Home"],
        ["/r2", "R2"],
        ["/onstop", "On"],
      ]);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    for (const res of held) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// wentNowhere() in record.js, the rule of the test above, with a stand-in
// recorder: a request for a document the page ended itself, sent at or
// after the move a wait waits for, counts as going nowhere only with no other
// such request out, no other move asked for since it was sent, and 500 ms
// gone since it ended; one answered 204 or 205 counts at once. On the test's
// own clock, which stands still, so "ago" is exact.
test("a request for a document the page ended itself goes nowhere only where no other request or move came since and half a second has gone", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const at = Date.now() - 10_000;
  const rows = [
    ["ended 600 ms ago, nothing since", { canceledDoc: { sentAt: at + 100, at: Date.now() - 600 } }, true],
    ["ended 100 ms ago", { canceledDoc: { sentAt: at + 100, at: Date.now() - 100 } }, false],
    ["another request for a document out", { canceledDoc: { sentAt: at + 100, at: Date.now() - 600 }, docsOut: new Map([["R2", {}]]) }, false],
    ["another move asked for since it was sent", { canceledDoc: { sentAt: at + 100, at: Date.now() - 600 }, askedAt: at + 150 }, false],
    ["a move asked for before it was sent", { canceledDoc: { sentAt: at + 100, at: Date.now() - 600 }, askedAt: at + 50 }, true],
    ["sent before the move waited for", { canceledDoc: { sentAt: at - 100, at: Date.now() - 600 } }, false],
    ["nothing ended", {}, false],
    ["one answered 204 or 205 sent since", { noDocSent: at + 100 }, true],
    ["one answered so sent before", { noDocSent: at - 100 }, false],
  ];
  for (const [name, fields, nowhere] of rows) {
    const recorder = new Recorder(null, { dir: os.tmpdir(), base: "https://acme.com/" });
    Object.assign(recorder, fields);
    assert.equal(recorder.wentNowhere(at), nowhere, name);
  }
});

// follow() in record.js with a stand-in for the tab: its wait for the page
// a step asked for ends at once where the page moved within itself, where
// the browser refused a download, where a document came that nothing
// announced, where the demo stopped a request that had no answer (see
// watchDocs()), and where a request sent since was answered so that no
// document comes (see NO_DOCUMENT) or was ended by the page itself (see
// wentNowhere()), and it sends nothing to the tab itself. A request out
// then may still bring its page, which then comes in as a document nothing
// announced (see onDocument() in record.js), or is stopped once it has had
// no answer for 15 s. On the test's own clock (see helpers.js
// onTestClock()), where at once is no time at all.
test("a demo's wait for the page a step asked for ends at once where the page went nowhere, the demo's stop of its request included", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const site = "https://acme.com/";
  const rows = [
    ["the page moved within itself", (recorder) => Object.assign(recorder, { sameAt: Date.now(), sameUrl: `${site}plain#b` })],
    ["the browser refused a download", (recorder) => Object.assign(recorder, { refusedAt: Date.now() })],
    ["a document came that nothing announced", (recorder) => Object.assign(recorder, { unready: Date.now() })],
    ["the demo stopped the request", (recorder) => Object.assign(recorder, { stoppedAt: Date.now() })],
    ["a request sent since was answered so that no document comes, as 204", (recorder) => Object.assign(recorder, { noDocSent: Date.now() })],
    ["a request sent since was ended by the page itself, as window.stop() ends it", (recorder) => Object.assign(recorder, { canceledDoc: { sentAt: Date.now(), at: Date.now() - 1_000 } })],
  ];
  for (const [name, ended] of rows) {
    const recorder = new Recorder(null, { dir: os.tmpdir(), base: site });
    const sent = [];
    recorder.tab = {
      send: (method) => {
        sent.push(method);
        return Promise.resolve({});
      },
    };
    recorder.url = `${site}plain`;
    recorder.navAt = Date.now();
    recorder.navUrl = `${site}plain#b`;
    ended(recorder);
    const end = await onTestClock(t, recorder.follow());
    assert.equal(end.err, undefined, `${name}: ${end.err}`);
    assert.equal(end.value, null, name);
    assert.equal(end.ms, 0, `${name}: follow() took ${end.ms} ms of the test's clock`);
    assert.deepEqual(sent, [], name);
  }
});

// follow() in record.js with a stand-in for the tab, once the page a step
// asked for has come: its wait for that page's load event ends where the
// demo stopped a request of the page's after the page came (see
// watchDocs()), as when the page's script at the end of its body sent it on
// to an address that gave no answer, and the page is taken as it stands. A
// stop before the page came ends nothing: the wait goes on until the load
// event, which comes here 500 ms in. What follow() does with the page once
// it is taken (ready() and the rest) is a stand-in too. On the test's own
// clock (see helpers.js onTestClock()): the wait looks for the load event
// every 50 ms, so it takes the page at 500 or 550 ms, and at once is no time.
test("a demo's wait for the load event of a page a step opened ends at the demo's stop of a request after that page came, and not at a stop before it came", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const site = "https://acme.com/";
  const rows = [
    ["the demo stopped a request after the page came", (came) => came + 1, false],
    ["the demo stopped a request after the step asked for the page, before the page came", (came) => came - 1, true],
    ["the demo stopped a request before the step asked for the page", (came) => came - 60_000, true],
    ["the demo stopped nothing", () => 0, true],
  ];
  for (const [name, stopAt, waits] of rows) {
    const recorder = new Recorder(null, { dir: os.tmpdir(), base: site });
    recorder.tab = { send: () => Promise.resolve({}) };
    recorder.url = `${site}plain`;
    recorder.navAt = Date.now() - 20;
    recorder.navUrl = `${site}next`;
    recorder.committedAt = recorder.navAt + 10;
    recorder.stoppedAt = stopAt(recorder.committedAt);
    let readyAt = 0;
    Object.assign(recorder, {
      pace: async () => {},
      ready: async () => {
        readyAt = Date.now();
        return { url: `${site}next` };
      },
      fresh: async () => {},
      startLive: async () => {},
    });
    const started = Date.now();
    const load = setTimeout(() => (recorder.loadedAt = Date.now()), 500);
    let end;
    try {
      end = await onTestClock(t, recorder.follow());
    } finally {
      clearTimeout(load);
    }
    assert.equal(end.err, undefined, `${name}: ${end.err}`);
    assert.equal(end.value && end.value.url, `${site}next`, name);
    const took = readyAt - started;
    if (waits) assert.ok(took >= 500 && took <= 550, `${name}: the page was taken ${took} ms in, not at the first look after its load event 500 ms in`);
    else assert.equal(took, 0, `${name}: the page was taken ${took} ms in, not at once`);
  }
});

// The demo's waits in record.js with a stand-in for the tab, each in a run
// whose tab crashes (Inspector.targetCrashed), or whose browser ends, 100 ms
// into the wait, while what the wait waits for comes 2 s in: each ends
// within a turn of its loop of the crash (see lost()), as hold() does, and
// not when what it waits for comes or at its limit. follow()'s wait for the
// page a step asked for and its wait for that page's load event; ready()'s
// wait for the page that the page it makes ready asked for (waitForAsked());
// locate()'s wait for what a step points at; redrawn()'s waits for a view's
// requests and for its drawing to hold still. A page whose process died
// fires nothing any of them looks for and gives no read. With 0.1.4, on
// Chrome 155, each of the first five ran out its time before a demo's step
// in it failed, 10 to 24 s after the crash (see the tests below of a demo's
// step whose tab crashes while it waits, which give each time); the last,
// which ends once its reads of the page stop changing, ended about 1 s after
// the crash, as the reads of a crashed tab all give the same nothing. A
// real page cannot hold ready()'s wait here: the reads before it wait for
// any request of the page's for another document that is out, and a
// request that ends at once ends that wait too (see wentNowhere()). On the
// test's own clock (see helpers.js onTestClock()), so the times are exact.
test("a demo's waits for a page, a target or a view end where its tab crashed or its browser ended", { timeout: 60_000 }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const site = "https://acme.com/";
  // name, the most a wait may go on past the crash (a turn of its loop and
  // a margin), and the wait: given the recorder and comes(fn), which runs
  // fn 2 s in, it returns the wait's promise.
  const waits = [
    ["follow()'s wait for the page a step asked for", 300, (recorder, comes) => {
      recorder.navAt = Date.now();
      recorder.navUrl = `${site}next`;
      comes(() => Object.assign(recorder, { committedAt: Date.now(), loadedAt: Date.now() }));
      return recorder.follow();
    }],
    ["follow()'s wait for the load event of the page that came", 300, (recorder, comes) => {
      recorder.navAt = Date.now() - 20;
      recorder.navUrl = `${site}next`;
      recorder.committedAt = recorder.navAt + 10;
      comes(() => (recorder.loadedAt = Date.now()));
      return recorder.follow();
    }],
    ["ready()'s wait for the page that the page it makes ready asked for", 300, (recorder, comes) => {
      const at = Date.now();
      comes(() => (recorder.committedAt = Date.now()));
      return recorder.waitForAsked(at, at);
    }],
    ["locate()'s wait for what a step points at", 400, (recorder, comes) => {
      let there = false;
      comes(() => (there = true));
      recorder.place = async () => (there ? { x: 10, y: 10, left: 0, top: 0, width: 20, height: 20, covered: false, text: "Late" } : null);
      return recorder.locate({ css: "#late" }, { timeout: 8, scroll: false });
    }],
    ["redrawn()'s wait for the view's requests", 300, (recorder, comes) => {
      watchRequests(recorder.tab);
      recorder.tab.emit("Network.requestWillBeSent", { requestId: "R1", type: "Fetch", request: { url: `${site}data`, method: "GET" } });
      comes(() => recorder.tab.emit("Network.loadingFinished", { requestId: "R1" }));
      recorder.eval = async () => "40:900";
      return recorder.redrawn();
    }],
    ["redrawn()'s wait for the view to hold still", 500, (recorder, comes) => {
      let drawn = 40;
      let still = false;
      comes(() => (still = true));
      recorder.eval = async () => `${still ? drawn : ++drawn}:900`;
      return recorder.redrawn();
    }],
  ];
  for (const [wait, most, start] of waits) {
    for (const end of ["the tab crashed", "the browser ended"]) {
      const name = `${wait}, ${end}`;
      let gone = false;
      const recorder = new Recorder({ gone: () => gone }, { dir: os.tmpdir(), base: site });
      const on = {};
      recorder.tab = {
        on: (event, fn) => (on[event] = on[event] || []).push(fn),
        emit: (event, p) => (on[event] || []).forEach((fn) => fn(p)),
        send: () => Promise.resolve({}),
      };
      recorder.url = `${site}plain`;
      Object.assign(recorder, {
        pace: async () => {},
        ready: async () => ({ url: `${site}next` }),
        fresh: async () => {},
        startLive: async () => {},
      });
      const timers = [];
      const comes = (fn) => timers.push(setTimeout(fn, 2_000));
      let lostAt = 0;
      timers.push(
        setTimeout(() => {
          lostAt = Date.now();
          if (end === "the tab crashed") recorder.crashed = true;
          else gone = true;
        }, 100),
      );
      let waited;
      try {
        waited = await onTestClock(t, start(recorder, comes));
      } finally {
        timers.forEach(clearTimeout);
      }
      if (waited.err) throw waited.err;
      const ended = Date.now();
      assert.ok(lostAt, `${name}: the wait ended before ${end}`);
      assert.ok(ended - lostAt < most, `${name}: the wait ended ${ended - lostAt} ms after it, not within ${most} ms`);
    }
  }
});

// settle() in page.js with a stand-in for a tab whose calls all fail, as a
// tab's do once it crashed or closed or its browser ended: where the tab
// says it is gone (closed()), the wait ends at its first failed read; where
// it does not, the reads that give the same nothing hold still after three
// turns of 500 ms, as before. In a demo whose browser was killed while
// settle()'s read waited on a page's request for another document, those
// turns came first, and the step failed 2.2 s after the kill at a load of
// 11 (see the test below of a demo's step whose browser ends while it waits
// for a new page). On the test's own clock (see helpers.js onTestClock()):
// at once is no time, and three turns are 1,500 ms.
test("settle() ends at once where the tab is gone, and holds three turns where its reads only fail", async (t) => {
  const timeBefore = timeLeft();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.after(() => {
    t.mock.timers.reset();
    setTimeLimit(timeBefore);
  });
  setTimeLimit(120_000);
  for (const gone of [true, false]) {
    let calls = 0;
    const tab = {
      send: () => {
        calls++;
        return Promise.reject(new Error("The browser connection closed."));
      },
      on: () => {},
      closed: () => gone,
    };
    const end = await onTestClock(t, settle(tab, 8_000));
    assert.equal(end.err, undefined, String(end.err));
    const took = end.ms;
    if (gone) assert.ok(took === 0 && calls <= 2, `settle() took ${took} ms and ${calls} calls on a tab that is gone`);
    else assert.equal(took, 1_500, `settle() took ${took} ms on a tab whose reads fail`);
  }
});

// The rule of watchDocs() in record.js, with a stand-in for the tab and the
// test's own clock: a request of the page for a document of its main frame
// that has had no answer DOC_WAIT_MS after the browser sent it is stopped
// there, not a millisecond later, whether the demo is on camera or off it,
// the tab is told of the stop (HALTED), and the address it was last sent
// to, after a redirect too, is kept for the notes. None other is stopped:
// one answered or failed in time, a frame's, one of another kind, a visit's
// own (sent while the recorder is quiet, before the visit's page came), one
// still out when the recording ended or the tab was closed. One the page
// sent once its page had come, while the visit still waited for it (the
// tab told the recorder so, CAME), is stopped 15 s after it was sent, the
// visit still under way; one the tab was not told of is timed as the visit
// ends, for what is left of its 15 s (see timeDocs()). One whose answer came
// as the stop went out is not named.
test("a demo stops a request of the page for a document once it has had no answer for 15 s, on camera or off it, and keeps its address for the notes", async (t) => {
  // The recorder reads the clock as it arms a timer for what is left of a
  // request's time (see timeDoc()): the test's clock is the only one.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const site = "https://acme.com/";
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  const stand = (end = "Network.loadingFailed") => {
    const recorder = new Recorder({ browser: { send: () => Promise.resolve({}) } }, { dir: os.tmpdir(), base: site });
    const on = {};
    const sent = [];
    const emit = (event, p) => (on[event] || []).forEach((fn) => fn(p));
    recorder.tab = {
      on: (event, fn) => (on[event] = on[event] || []).push(fn),
      emit,
      send: (method) => {
        sent.push(method);
        // Chrome 155 told the request's end 2 ms after the stop was sent,
        // before its answer to the stop.
        if (method === "Page.stopLoading") for (const requestId of [...recorder.docsOut.keys()]) emit(end, { requestId, errorText: "net::ERR_ABORTED", canceled: true, response: { status: 200 } });
        return Promise.resolve({});
      },
      close: () => {},
    };
    recorder.frameId = "F";
    // halts: the address of each stop the tab was told of (see HALTED).
    const halts = [];
    recorder.tab.on(HALTED, (p) => halts.push(p.url));
    recorder.watchDocs(recorder.tab);
    return { recorder, sent, emit, halts };
  };
  const ask = (requestId, url, more = {}) => ({ requestId, type: "Document", frameId: "F", request: { url }, ...more });
  // Each row acts, and gives how long ago the first request of it was sent;
  // left: how many requests the recorder still counts as out at the end.
  const rows = [
    ["no answer, the demo on camera", [`${site}hang`], (s) => {
      s.recorder.live = { startReal: Date.now(), startV: 0, factor: 1 };
      s.emit("Network.requestWillBeSent", ask("R1", `${site}hang`));
      return 0;
    }],
    ["no answer, the demo off camera", [`${site}hang`], (s) => {
      s.emit("Network.requestWillBeSent", ask("R1", `${site}hang`));
      return 0;
    }],
    ["no answer after a redirect", [`${site}hang`], (s) => {
      s.emit("Network.requestWillBeSent", ask("R1", `${site}go`));
      t.mock.timers.tick(5_000);
      s.emit("Network.requestWillBeSent", ask("R1", `${site}hang`, { redirectResponse: { status: 302 } }));
      return 5_000;
    }],
    ["answered in time", [], (s) => {
      s.emit("Network.requestWillBeSent", ask("R1", `${site}slow`));
      t.mock.timers.tick(DOC_WAIT_MS - 1);
      s.emit("Network.responseReceived", { requestId: "R1", response: { status: 200 } });
      return DOC_WAIT_MS - 1;
    }],
    ["failed in time", [], (s) => {
      s.emit("Network.requestWillBeSent", ask("R1", `${site}gone`));
      t.mock.timers.tick(1_000);
      s.emit("Network.loadingFailed", { requestId: "R1", errorText: "net::ERR_ABORTED", canceled: true });
      return 1_000;
    }],
    ["a frame's request", [], (s) => {
      s.emit("Network.requestWillBeSent", ask("R1", `${site}frame`, { frameId: "G" }));
      return 0;
    }],
    ["a request of another kind", [], (s) => {
      s.emit("Network.requestWillBeSent", ask("R1", `${site}data`, { type: "Fetch" }));
      return 0;
    }],
    ["a visit's own request", [], (s) => {
      s.recorder.quiet = true;
      s.emit("Network.requestWillBeSent", ask("R1", `${site}visit`));
      // Its page comes after it was sent, and the tab says so; the visit
      // then ends, as visit() ends it.
      s.recorder.committedAt = s.recorder.docsOut.get("R1").sentAt + 1;
      s.emit(CAME, { loaderId: "R1" });
      s.recorder.quiet = false;
      s.recorder.timeDocs();
      return 0;
    }, 1],
    ["the next visit's own request, after a visit whose page came", [], (s) => {
      s.recorder.quiet = true;
      s.emit(CAME, { loaderId: "R1" });
      s.recorder.quiet = false;
      s.recorder.timeDocs();
      s.recorder.quiet = true;
      s.emit("Network.requestWillBeSent", ask("R2", `${site}next`));
      return 0;
    }, 1],
    ["the page's own request, sent once the tab said the visit's page had come, the visit still under way", [`${site}hang`], (s) => {
      s.recorder.quiet = true;
      s.emit(CAME, { loaderId: "R1" });
      s.emit("Network.requestWillBeSent", ask("R2", `${site}hang`));
      return 0;
    }],
    ["the page's own request, sent while the visit was still read, the tab not having said its page came", [`${site}hang`], (s) => {
      s.recorder.quiet = true;
      s.recorder.committedAt = Date.now() - 1;
      s.emit("Network.requestWillBeSent", ask("R2", `${site}hang`));
      t.mock.timers.tick(5_000);
      s.recorder.quiet = false;
      s.recorder.timeDocs();
      return 5_000;
    }],
    ["still out when the recording ended", [], async (s) => {
      s.emit("Network.requestWillBeSent", ask("R1", `${site}hang`));
      t.mock.timers.tick(1_000);
      await s.recorder.finish();
      return 1_000;
    }],
    ["still out when the tab was closed", [], async (s) => {
      s.emit("Network.requestWillBeSent", ask("R1", `${site}hang`));
      t.mock.timers.tick(1_000);
      await s.recorder.close();
      return 1_000;
    }],
  ];
  const stops = (sent) => sent.filter((method) => method === "Page.stopLoading");
  for (const [name, stopped, act, left = 0] of rows) {
    const s = stand();
    const ago = await act(s);
    t.mock.timers.tick(DOC_WAIT_MS - 1 - ago);
    await turn();
    assert.deepEqual(stops(s.sent), [], `${name}: sent before the wait ran out`);
    // DOC_WAIT_MS from when the first request of the row was sent: the stop
    // is there, not later, as from a redirect or from when the visit ended.
    t.mock.timers.tick(1);
    await turn();
    const want = stopped.length ? ["Page.stopLoading"] : [];
    assert.deepEqual([stops(s.sent), s.recorder.take.stopped, s.halts], [want, stopped, stopped], `${name}: as the wait ran out`);
    assert.equal(s.recorder.stoppedAt > 0, stopped.length > 0, `${name}: stoppedAt ${s.recorder.stoppedAt}`);
    // And nothing more after it.
    t.mock.timers.tick(DOC_WAIT_MS);
    await turn();
    assert.deepEqual([stops(s.sent), s.recorder.take.stopped, s.halts, s.recorder.docsOut.size], [want, stopped, stopped, left], name);
  }
  // The answer came as the stop went out: the request is no page that gave
  // none, and is not named.
  const s = stand("Network.responseReceived");
  s.emit("Network.requestWillBeSent", ask("R1", `${site}late`));
  t.mock.timers.tick(DOC_WAIT_MS);
  await turn();
  assert.deepEqual([s.sent, s.recorder.take.stopped, s.recorder.docsOut.size, s.recorder.stoppedAt > 0, s.halts], [["Page.stopLoading"], [], 0, true, [`${site}late`]]);
});

// A page that asks for another page whose server never answers while a
// demo's step waits off camera for what it points at (see watchDocs() and
// locate() in record.js): the demo stops the request once it has had no
// answer for 15 s, and the step finds its target, which came on the page in
// the meantime. Chrome 155 answered no read of the page while the request
// was out. With the stop made only where follow() ran on camera, a wait for
// a target that came 1 s after the page made its request failed after
// 83.1 s in the words "#late did not show up within 30 s"; and with no
// follow() once the wait ran out, a click on a target that came 0.5 s after
// the request failed after 59.9 s in the words "nothing on the page
// matches", as the read made while the request was out gave nothing at its
// 10 s.
test("a request for another page that the page makes while a demo's step waits off camera for its target is stopped once it has had no answer for 15 s, and the step finds its target", { skip: noBrowser, timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const hung = [];
  const closed = [];
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/app") return res.writeHead(200, html).end(page("App", '<h1>App</h1><div style="height:3000px"></div><script>const add = (id) => document.body.prepend(Object.assign(document.createElement("button"), { id, textContent: id })); addEventListener("keydown", (e) => { if (e.key === "a") { setTimeout(() => { location.href = "/hang"; }, 3000); setTimeout(() => add("late"), 4000); } if (e.key === "b") { setTimeout(() => { location.href = "/hang2"; }, 5000); setTimeout(() => add("late2"), 5500); } });</script>'));
    if (req.url === "/hang" || req.url === "/hang2") {
      hung.push(res);
      return void res.on("close", () => closed.push(req.url));
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const asked = [];
    recorder.tab.on("Page.frameRequestedNavigation", (p) => asked.push(at(p.url)));
    const committed = [];
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
    });
    const why = () => `the page asked for ${asked.join(", ") || "nothing"}; documents ${committed.join(", ")}; the server's connections closed: ${closed.join(", ") || "none"}`;
    const timed = async (step) => {
      const began = Date.now();
      const record = await recorder.run(step);
      return { record, ms: Date.now() - began };
    };
    try {
      await recorder.run({ action: "visit", url: "/app" });
      await recorder.run({ action: "key", key: "a" });
      // The page asks for /hang 3 s after the key and shows #late 1 s
      // later; the wait has time left once its read made while /hang was out
      // gave nothing.
      const waited = await timed({ action: "wait", for: { css: "#late" }, timeout: 40 });
      assert.ok(asked.includes("/hang") && committed.join() === "/app", `the sequence did not come as meant: ${why()}`);
      // The demo's own 15 s for a request with no answer, then the wait: 18.0 s
      // here (a load of about 20), so 30 s leaves 12 s to a slower machine.
      assert.ok(waited.ms < 30_000 && waited.record.text === "late", `the wait for #late took ${waited.ms} ms and gave ${JSON.stringify(waited.record.text)}: ${why()}`);
      await recorder.run({ action: "key", key: "b" });
      // The page asks for /hang2 5 s after the key and shows #late2 0.5 s
      // later, so the click's 8 s run out while its read waits for /hang2.
      const clicked = await timed({ action: "click", target: { css: "#late2" }, zoom: false });
      assert.ok(asked.includes("/hang2") && committed.join() === "/app" && !clicked.record.opened, `the sequence did not come as meant: ${why()}`);
      // The same 15 s and the click: 21.7 s here (a load of about 20), so 35 s
      // leaves 13 s to a slower machine.
      assert.ok(clicked.ms < 35_000, `the click on #late2 took ${clicked.ms} ms: ${why()}`);
      for (const end = Date.now() + 2_000; closed.length < 2 && Date.now() < end; ) await sleep(20);
      assert.deepEqual([...closed].sort(), ["/hang", "/hang2"], why());
      const scrolled = await timed({ action: "scroll", by: 300 });
      const y = await recorder.eval("scrollY");
      // The scroll took 0.56 s here (a load of about 20): 10 s holds on a machine
      // fifteen times slower, where one held by the request waited its 15 s.
      assert.ok(scrolled.ms < 10_000 && y === 300, `the scroll took ${scrolled.ms} ms and left the page at ${y}`);
      const take = await recorder.finish();
      const entries = pageEntries(take, { fps: take.fps, frames: Math.round(take.duration * take.fps) }).map((one) => [at(one.url), one.title]);
      assert.deepEqual(entries, [["/app", "App"]], why());
      assert.deepEqual(refusalNotes(take), ["/hang", "/hang2"].map((one) => `A page asked for ${origin}${one}, which gave no answer in 15 s: the demo stopped it, and the page stayed where it was.`), why());
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    for (const res of hung) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that sends itself on to another page whose server never answers
// while a demo makes it ready (see ready() and watchDocs() in record.js):
// the demo stops that request once it has had no answer for 15 s, and the
// page is made ready as it stays. Without the stop, Chrome 155 answered no
// read of the page and the visit failed after 82.1 s in the words
// "Page.getLayoutMetrics timed out", as with 0.1.4. Then a click on a link
// whose page answers 20 s after it was asked for: the demo stops it at
// 15 s, the page stays, and the late answer does not come in. Then a visit
// to a page that sends itself on in its load handler, while the visit's
// own page is still read (see timeDocs()): the same. The notes name the
// three addresses.
test("a page that sends itself on to an address that never answers while a demo makes it ready is made ready as it stays, and a click's page that answers after 20 s is stopped at 15 s, each named in the notes", { skip: noBrowser, timeout: 240_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const hung = [];
  const closed = [];
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/r") return res.writeHead(200, html).end(page("R", '<h1>R</h1><a id="late" href="/late" style="font-size:40px">Late</a><div style="height:4000px"></div><script>addEventListener("load", () => setTimeout(() => { location.href = "/hang"; }, 300));</script>'));
    if (req.url === "/r0") return res.writeHead(200, html).end(page("R0", '<h1>R0</h1><div style="height:4000px"></div><script>addEventListener("load", () => { location.href = "/hang0"; });</script>'));
    if (req.url === "/hang" || req.url === "/hang0") {
      hung.push(res);
      return void res.on("close", () => closed.push(req.url));
    }
    if (req.url === "/late") {
      let gone = false;
      res.on("close", () => {
        gone = true;
        closed.push(req.url);
      });
      return void setTimeout(() => gone || res.writeHead(200, html).end(page("Late", "<h1>Late</h1>")), 20_000);
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(230_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const asked = [];
    recorder.tab.on("Page.frameRequestedNavigation", (p) => asked.push(at(p.url)));
    const committed = [];
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
    });
    const why = () => `the page asked for ${asked.join(", ") || "nothing"}; documents ${committed.join(", ")}; the server's connections closed: ${closed.join(", ") || "none"}`;
    try {
      let began = Date.now();
      await recorder.run({ action: "visit", url: "/r" });
      const visitMs = Date.now() - began;
      assert.ok(asked.includes("/hang") && committed.join() === "/r", `the sequence did not come as meant: ${why()}`);
      assert.ok(visitMs < 35_000, `the visit took ${visitMs} ms: ${why()}`);
      assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [["/r", "R"]], why());
      began = Date.now();
      await recorder.run({ action: "scroll", by: 300 });
      const scrollMs = Date.now() - began;
      const y = await recorder.eval("scrollY");
      assert.ok(scrollMs < 10_000 && y === 300, `the scroll took ${scrollMs} ms and left the page at ${y}`);
      began = Date.now();
      const click = await recorder.run({ action: "click", target: { css: "#late" }, zoom: false });
      const clickMs = Date.now() - began;
      assert.ok(asked.includes("/late") && !click.opened, `the sequence did not come as meant: ${why()}`);
      assert.ok(clickMs < 25_000, `the click's step took ${clickMs} ms: ${why()}`);
      // Past the 20 s at which /late would have answered.
      await recorder.run({ action: "wait", seconds: 6 });
      assert.deepEqual([committed.join(), [...closed].sort()], ["/r", ["/hang", "/late"]], why());
      began = Date.now();
      await recorder.run({ action: "visit", url: "/r0" });
      const visit0Ms = Date.now() - began;
      assert.ok(asked.includes("/hang0") && committed.join() === "/r,/r0", `the sequence did not come as meant: ${why()}`);
      assert.ok(visit0Ms < 35_000, `the visit to /r0 took ${visit0Ms} ms: ${why()}`);
      assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [["/r", "R"], ["/r0", "R0"]], why());
      await recorder.run({ action: "wait", seconds: 1 });
      const take = await recorder.finish();
      const entries = pageEntries(take, { fps: take.fps, frames: Math.round(take.duration * take.fps) }).map((one) => [at(one.url), one.title]);
      assert.deepEqual(entries, [["/r", "R"], ["/r0", "R0"]], why());
      assert.deepEqual(refusalNotes(take), ["/hang", "/late", "/hang0"].map((one) => `A page asked for ${origin}${one}, which gave no answer in 15 s: the demo stopped it, and the page stayed where it was.`), why());
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    for (const res of hung) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that sends itself on before its load event to an address whose
// server never answers, by a script at the end of its body that sets
// location, while a demo's visit opens it (see watchDocs() in record.js and
// openOnce() in chrome.js): the demo stops that request 15 s after the
// browser sent it, while the visit still waits for the page's load event,
// and the visit goes on at the stop with the page as it stands. Chrome 155
// fired that load event neither while the request was out nor after the
// stop. With the request timed only once the visit's navigate() was done,
// the stop came 25 s after the request: the visit waited out its 20 s for
// the load event, then its read of the page's status 5 s more.
test("a page that sends itself on before its load event to an address that never answers, while a demo's visit opens it, is stopped 15 s after that request was sent, and the visit goes on at the stop", { skip: noBrowser, timeout: 120_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const hung = [];
  const times = { asked: 0, closed: 0 };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/r1") return res.writeHead(200, html).end(page("R1", '<h1>R1</h1><div style="height:3000px"></div><script>location.href = "/hang";</script>'));
    if (req.url === "/hang") {
      times.asked = Date.now();
      hung.push(res);
      return void res.on("close", () => (times.closed = Date.now()));
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(110_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const committed = [];
    let loads = 0;
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
    });
    recorder.tab.on("Page.loadEventFired", () => loads++);
    // When the demo stopped the request, and when the visit's navigate()
    // went on after its wait for the load event: its read of the tab's
    // history comes first.
    const calls = { stop: 0, after: 0 };
    const send = recorder.tab.send.bind(recorder.tab);
    recorder.tab.send = (method, ...rest) => {
      if (method === "Page.stopLoading" && !calls.stop) calls.stop = Date.now();
      if (method === "Page.getNavigationHistory" && calls.stop && !calls.after) calls.after = Date.now();
      return send(method, ...rest);
    };
    const why = () => `documents ${committed.join(", ")}; load events ${loads}; /hang asked ${times.asked ? "" : "never "}and closed ${times.closed ? `${times.closed - times.asked} ms after` : "never"}; the stop sent ${calls.stop ? `${calls.stop - times.asked} ms after` : "never"}, the visit on ${calls.after ? `${calls.after - calls.stop} ms after it` : "never"}`;
    try {
      const began = Date.now();
      await recorder.run({ action: "visit", url: "/r1" });
      const visitMs = Date.now() - began;
      assert.ok(times.asked && committed.join() === "/r1", `the sequence did not come as meant: ${why()}`);
      // The demo's own 15 s (DOC_WAIT_MS): the stop reached the server 14,983
      // to 15,002 ms after the request here (a load of about 20), the browser's
      // and the server's part a few milliseconds, which the second past the 15 s
      // leaves room for on a machine many times slower.
      assert.ok(times.closed - times.asked >= 14_500 && times.closed - times.asked < 16_000, `the stop did not come 15 s after the request: ${why()}`);
      // The wait for the page looks for the demo's stop every 50 ms (see
      // waitForLoad() in record.js), so the step goes on a look and a call after
      // it: 2 s leaves a slower machine forty looks.
      assert.ok(calls.after && calls.after - calls.stop < 2_000, `the visit did not go on at the stop: ${why()}`);
      assert.ok(visitMs < 40_000, `the visit took ${visitMs} ms: ${why()}`);
      assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [["/r1", "R1"]], why());
      await recorder.run({ action: "wait", seconds: 1 });
      const take = await recorder.finish();
      assert.deepEqual(refusalNotes(take), [`A page asked for ${origin}/hang, which gave no answer in 15 s: the demo stopped it, and the page stayed where it was.`], why());
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    for (const res of hung) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same page with the script in its head, so it sends itself on before
// anything of it is drawn (see visit() in record.js): the demo stops the
// request for /hang 15 s after the browser sent it, as above, and the visit
// fails there, in words that name the address that gave no answer. Left as
// the stop leaves it, such a page took no input on Chrome 155, and the visit
// failed 67.5 s in, in the words "Input.dispatchMouseEvent timed out". The
// page above, drawn when the stop comes, goes on as it stands.
test("a page that sends itself on to an address that never answers before anything of it is drawn, while a demo's visit opens it, fails the visit at the demo's stop of that request in words that name that address", { skip: noBrowser, timeout: 120_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const hung = [];
  const times = { asked: 0, closed: 0 };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/r1") return res.writeHead(200, html).end(page("R1", '<h1>R1</h1><div style="height:3000px"></div>', { head: '<script>location.href = "/hang";</script>' }));
    if (req.url === "/hang") {
      times.asked = Date.now();
      hung.push(res);
      return void res.on("close", () => (times.closed = Date.now()));
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(110_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const committed = [];
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
    });
    const calls = { stop: 0, input: 0 };
    const send = recorder.tab.send.bind(recorder.tab);
    recorder.tab.send = (method, ...rest) => {
      if (method === "Page.stopLoading" && !calls.stop) calls.stop = Date.now();
      if (method.startsWith("Input.")) calls.input++;
      return send(method, ...rest);
    };
    const why = () => `documents ${committed.join(", ")}; /hang asked ${times.asked ? "" : "never "}and closed ${times.closed ? `${times.closed - times.asked} ms after` : "never"}; the stop sent ${calls.stop ? `${calls.stop - times.asked} ms after` : "never"}; ${calls.input} input calls`;
    try {
      const began = Date.now();
      const failed = await recorder.run({ action: "visit", url: "/r1" }).then(
        () => null,
        (err) => err,
      );
      const failedAt = Date.now();
      assert.ok(failed, `the visit went on: ${why()}`);
      assert.equal(failed.message, `Could not open ${origin}/r1: it leads to ${origin}/hang, which gave no answer in 15 s.`, why());
      assert.ok(times.asked && committed.join() === "/r1", `the sequence did not come as meant: ${why()}`);
      // The demo's own 15 s (DOC_WAIT_MS): the stop reached the server 14,983
      // to 15,002 ms after the request here (a load of about 20), the browser's
      // and the server's part a few milliseconds, which the second past the 15 s
      // leaves room for on a machine many times slower.
      assert.ok(times.closed - times.asked >= 14_500 && times.closed - times.asked < 16_000, `the stop did not come 15 s after the request: ${why()}`);
      // The step failed 1.0 to 3.6 s after the stop here (a load of about 20),
      // so 12 s holds on a machine three times slower, where a step that waited
      // out its input or its load failed 18 s or more after it.
      assert.ok(failedAt - calls.stop < 12_000, `the visit failed ${failedAt - calls.stop} ms after the stop: ${why()}`);
      assert.equal(calls.input, 0, why());
      assert.ok(failedAt - began < 30_000, `the visit took ${failedAt - began} ms: ${why()}`);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    for (const res of hung) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The page of the test above, its script in its head, opened by a demo's
// click on a link to it, and by a page a demo's visit makes ready that sends
// itself on to it 1 s after its own load (see undrawnStop() in record.js):
// the demo stops its request for /hang 15 s after the browser sent it, and
// the click's step, and the visit, fail there, in words that name the page
// and the address that gave no answer, the visit before any input is sent.
// Taken as it stood, the page took no input on Chrome 155: the click's step
// failed 68.8 s in and the visit 48.4 s in, each in the words
// "Input.dispatchMouseEvent timed out", which a demo gives as a page that
// did not answer. So does /late, whose head sends it on 7 s after it came,
// its script streamed late, opened the same two ways: the waits for such a
// page hold until the stop (see waitForDocsSince() and ready() in
// record.js), where with a check at a fixed point the click's step failed
// 75.7 s in and the visit 33.4 s in, in those words, the click's wait for
// the page's load having run out 2 s before the stop, and the visit's walk
// having sent its input before /late's head ran. A page made ready that is
// itself still shown goes on as it stands at the stop of what it asked for,
// also where nothing of it is drawn in the way the kit counts (words, a
// picture, a field or a frame): here a page drawn by a colored block alone
// that sends itself on to /hang.
test("a page a demo's click opens, or one a page made ready sends itself on to, that sends itself on before anything of it is drawn to an address that never answers fails the step at the demo's stop of that request in words that name that address", { skip: noBrowser, timeout: 300_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const hung = [];
  const times = { asked: 0, closed: 0 };
  const tall = '<div style="height:3000px"></div>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Home", `<h1>Home</h1><p><a id="go" href="/head" style="font-size:40px">Go</a> <a id="late" href="/late" style="font-size:40px">Late</a></p>${tall}`));
    if (req.url === "/on" || req.url === "/onlate") return res.writeHead(200, html).end(page("On", `<h1>On</h1>${tall}<script>addEventListener("load", () => setTimeout(() => { location.href = "${req.url === "/on" ? "/head" : "/late"}"; }, 1000));</script>`));
    if (req.url === "/head") return res.writeHead(200, html).end(page("Head", `<h1>Head</h1>${tall}`, { head: '<script>location.href = "/hang";</script>' }));
    if (req.url === "/late") {
      res.writeHead(200, html);
      res.write('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Late</title>');
      return void setTimeout(() => res.end(`<script>location.href = "/hang";</script></head><body><h1>Late</h1>${tall}</body></html>`), 7_000);
    }
    if (req.url === "/block") return res.writeHead(200, html).end(page("Block", `<div style="height:3000px;background:rgb(0,120,200)"></div><script>addEventListener("load", () => setTimeout(() => { location.href = "/hang"; }, 1000));</script>`));
    if (req.url === "/hang") {
      times.asked = Date.now();
      hung.push(res);
      return void res.on("close", () => (times.closed = Date.now()));
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(260_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const steps = {
      click: [{ action: "click", target: { css: "#go" }, zoom: false }, "/head", ["/", "/head"]],
      visit: [{ action: "visit", url: "/on" }, "/head", ["/on", "/head"]],
      click7: [{ action: "click", target: { css: "#late" }, zoom: false }, "/late", ["/", "/late"]],
      visit7: [{ action: "visit", url: "/onlate" }, "/late", ["/onlate", "/late"]],
    };
    for (const [kind, [step, named, documents]] of Object.entries(steps)) {
      const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
      await recorder.open();
      const committed = [];
      recorder.tab.on("Page.frameNavigated", (p) => {
        if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
      });
      const calls = { stop: 0, input: 0 };
      const send = recorder.tab.send.bind(recorder.tab);
      recorder.tab.send = (method, ...rest) => {
        if (method === "Page.stopLoading" && !calls.stop) calls.stop = Date.now();
        if (method.startsWith("Input.")) calls.input++;
        return send(method, ...rest);
      };
      times.asked = 0;
      times.closed = 0;
      const why = () => `${kind}: documents ${committed.join(", ")}; /hang asked ${times.asked ? "" : "never "}and closed ${times.closed ? `${times.closed - times.asked} ms after` : "never"}; the stop sent ${calls.stop ? `${calls.stop - times.asked} ms after` : "never"}; ${calls.input} input calls`;
      try {
        if (step.action === "click") await recorder.run({ action: "visit", url: "/" });
        const inputs = calls.input;
        const began = Date.now();
        const failed = await recorder.run(step).then(
          () => null,
          (err) => err,
        );
        const failedAt = Date.now();
        assert.ok(failed, `the ${kind} went on: ${why()}`);
        assert.equal(failed.message, `Could not open ${origin}${named}: it leads to ${origin}/hang, which gave no answer in 15 s.`, why());
        assert.deepEqual(committed, documents, why());
        // The demo's own 15 s (DOC_WAIT_MS): the stop reached the server 14,983
        // to 15,002 ms after the request here (a load of about 20), the browser's
        // and the server's part a few milliseconds, which the second past the 15 s
        // leaves room for on a machine many times slower.
        assert.ok(times.closed - times.asked >= 14_500 && times.closed - times.asked < 16_000, `the stop did not come 15 s after the request: ${why()}`);
        // The step failed 1.0 to 3.6 s after the stop here (a load of about 20),
        // so 12 s holds on a machine three times slower, where a step that waited
        // out its input or its load failed 18 s or more after it.
        assert.ok(failedAt - calls.stop < 12_000, `the ${kind} failed ${failedAt - calls.stop} ms after the stop: ${why()}`);
        assert.ok(failedAt - began < 30_000, `the ${kind} took ${failedAt - began} ms: ${why()}`);
        if (step.action === "visit") assert.equal(calls.input - inputs, 0, why());
      } finally {
        await recorder.close();
      }
    }
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    times.asked = 0;
    times.closed = 0;
    try {
      await recorder.run({ action: "visit", url: "/block" });
      assert.ok(times.closed - times.asked >= 14_500, `/block's request for /hang was not stopped: asked ${times.asked}, closed ${times.closed}`);
      assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [["/block", "Block"]]);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    for (const res of hung) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The test above for a page whose head sends the browser on later, while a
// wait of the demo's for that page still runs, so that the request for
// /hang is still out as that wait ends: a page made ready that sends itself
// on to a page whose head does so 35 s after it came, where ready()'s wait
// for that page's load ends 45 s after ready() began, and a visit to a page
// whose head does so 15 s after it came, where navigate() gives up its last
// read of the page 25 s after the visit began, as Chrome 155 answers no read
// while such a request is out (see ready() and visit() in record.js). Each
// then waits for that request (see waitForDocsSince()) and fails at the
// demo's stop of it, with no input sent to the page. Without that wait on
// Chrome 155 the first failed 31.8 s after the stop and the second 53.4 s
// after it, each once the walk's input had gone unanswered for 30 s.
test("a page made ready that sends itself on to a page whose head sends the browser on to an address that never answers as the demo's wait for that page ends, or a visit to such a page, fails at the demo's stop of that request", { skip: noBrowser, timeout: 240_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const hung = [];
  const timers = [];
  const times = { asked: 0, closed: 0 };
  const tall = '<div style="height:3000px"></div>';
  const { server, origin } = await serve((req, res) => {
    const late = /^\/late(\d+)$/.exec(req.url);
    if (req.url === "/onlate35") return res.writeHead(200, html).end(page("On", `<h1>On</h1>${tall}<script>addEventListener("load", () => setTimeout(() => { location.href = "/late35"; }, 1000));</script>`));
    if (late) {
      res.writeHead(200, html);
      res.write('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Late</title>');
      return void timers.push(setTimeout(() => res.end(`<script>location.href = "/hang";</script></head><body><h1>Late</h1>${tall}</body></html>`), Number(late[1]) * 1000));
    }
    if (req.url === "/hang") {
      times.asked = Date.now();
      hung.push(res);
      return void res.on("close", () => (times.closed = Date.now()));
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(200_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const steps = {
      chain35: [{ action: "visit", url: "/onlate35" }, "/late35", ["/onlate35", "/late35"]],
      visit15: [{ action: "visit", url: "/late15" }, "/late15", ["/late15"]],
    };
    for (const [kind, [step, named, documents]] of Object.entries(steps)) {
      const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
      await recorder.open();
      const committed = [];
      recorder.tab.on("Page.frameNavigated", (p) => {
        if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
      });
      const calls = { stop: 0, input: 0 };
      const send = recorder.tab.send.bind(recorder.tab);
      recorder.tab.send = (method, ...rest) => {
        if (method === "Page.stopLoading" && !calls.stop) calls.stop = Date.now();
        if (method.startsWith("Input.")) calls.input++;
        return send(method, ...rest);
      };
      times.asked = 0;
      times.closed = 0;
      const began = Date.now();
      const why = () => `${kind}: documents ${committed.join(", ")}; /hang asked ${times.asked ? `${times.asked - began} ms after the step began` : "never"} and closed ${times.closed ? `${times.closed - times.asked} ms after` : "never"}; the stop sent ${calls.stop ? `${calls.stop - times.asked} ms after` : "never"}; ${calls.input} input calls`;
      try {
        const failed = await recorder.run(step).then(
          () => null,
          (err) => err,
        );
        const failedAt = Date.now();
        assert.ok(failed, `the ${kind} went on: ${why()}`);
        assert.equal(failed.message, `Could not open ${origin}${named}: it leads to ${origin}/hang, which gave no answer in 15 s.`, why());
        assert.deepEqual(committed, documents, why());
        // The demo's own 15 s (DOC_WAIT_MS): the stop reached the server 14,983
        // to 15,002 ms after the request here (a load of about 20), the browser's
        // and the server's part a few milliseconds, which the second past the 15 s
        // leaves room for on a machine many times slower.
        assert.ok(times.closed - times.asked >= 14_500 && times.closed - times.asked < 16_000, `the stop did not come 15 s after the request: ${why()}`);
        // The step failed 1.0 to 3.6 s after the stop here (a load of about 20),
        // so 12 s holds on a machine three times slower, where a step that waited
        // out its input or its load failed 18 s or more after it.
        assert.ok(failedAt - calls.stop < 12_000, `the ${kind} failed ${failedAt - calls.stop} ms after the stop: ${why()}`);
        assert.equal(calls.input, 0, why());
      } finally {
        await recorder.close();
      }
    }
  } finally {
    await chrome.close();
    for (const timer of timers) clearTimeout(timer);
    for (const res of hung) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ready() in record.js for a page made ready that sends itself on to a page
// of which something is drawn, whose picture answers 20 s late: that page
// is walked while it loads, and waited for after the walk, so the walk's
// first input goes before that page's load event, and it is made ready in
// the place of the page that sent itself on. The wait before the walk is
// for a page of which nothing is drawn (the tests above): taken for this
// one too, the walk waited for that load, and with a picture that never
// answered the visit took 10.8 s longer on Chrome 155.
test("a page made ready that sends itself on to a page of which something is drawn walks that page while it loads", { skip: noBrowser, timeout: 120_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const timers = [];
  const tall = '<div style="height:3000px"></div>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/onimg") return res.writeHead(200, html).end(page("On", `<h1>On</h1>${tall}<script>addEventListener("load", () => setTimeout(() => { location.href = "/img"; }, 1000));</script>`));
    if (req.url === "/img") return res.writeHead(200, html).end(page("Img", `<h1>Img</h1><p>Words of the page.</p><img src="/slow.png" width="40" height="40">${tall}`));
    if (req.url === "/slow.png") return void timers.push(setTimeout(() => res.writeHead(200, { "Content-Type": "image/png" }).end(pngOf(40, 40, () => ORANGE)), 20_000));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(100_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const times = { came: 0, loaded: 0, input: 0 };
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId && at(p.frame.url) === "/img" && !times.came) times.came = Date.now();
    });
    recorder.tab.on("Page.loadEventFired", () => {
      if (times.came && !times.loaded) times.loaded = Date.now();
    });
    const send = recorder.tab.send.bind(recorder.tab);
    recorder.tab.send = (method, ...rest) => {
      if (method.startsWith("Input.") && !times.input) times.input = Date.now();
      return send(method, ...rest);
    };
    const began = Date.now();
    const why = () => `/img came ${times.came ? `${times.came - began} ms in` : "never"}, loaded ${times.loaded ? `${times.loaded - began} ms in` : "never"}; the first input ${times.input ? `${times.input - began} ms in` : "never"}`;
    try {
      await recorder.run({ action: "visit", url: "/onimg" });
      assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [["/img", "Img"]], why());
      assert.ok(times.came && times.loaded && times.input, why());
      assert.ok(times.input < times.loaded, `the walk waited for the page's load: ${why()}`);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    for (const timer of timers) clearTimeout(timer);
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// run() in record.js with a stand-in for the step and the tab: a step that
// fails as a page that did not answer (silent) after the demo stopped a
// request of the document shown for another document, sent since that
// document came, with nothing of it drawn, fails in undrawnStop()'s words,
// naming the document shown, as where that page sends the browser on later
// than the waits of the test above (see unansweredMove()). Any other
// failure is the step's own, the same error with what it carries: one with
// something drawn, one whose stopped request was sent before the document
// came, one with no stop, one that is not silent, and one where the tab was
// lost, whose words say so.
test("a demo's step that fails as a page that did not answer after the demo stopped what the page shown asked for, with nothing of it drawn, fails in words that name that page and that address", async () => {
  setTimeLimit(120_000);
  const silent = () => Object.assign(new Error("Input.dispatchMouseEvent timed out"), { timedOut: true, silent: true, reason: "the page did not answer (its own script may keep it busy)" });
  const now = Date.now();
  const since = { stoppedDoc: { url: "https://acme.com/hang", sentAt: now }, committedAt: now - 1_000 };
  const words = "Could not open https://acme.com/late: it leads to https://acme.com/hang, which gave no answer in 15 s.";
  const rows = [
    ["nothing drawn, stopped since it came", false, since, silent(), words],
    ["something drawn", true, since, silent(), ""],
    ["stopped before it came", false, { stoppedDoc: { url: "https://acme.com/hang", sentAt: now - 2_000 }, committedAt: now - 1_000 }, silent(), ""],
    ["no stop", false, { committedAt: now - 1_000 }, silent(), ""],
    ["not silent", false, since, new Error("nothing on the page matches #x"), ""],
    ["the tab was lost", false, { ...since, crashed: true }, silent(), ""],
  ];
  for (const [name, drawn, fields, error, said] of rows) {
    const recorder = new Recorder(null, { dir: os.tmpdir(), base: "https://acme.com/" });
    const evaluated = [];
    recorder.tab = {
      targetId: "main",
      on() {},
      closed: () => false,
      send: async (method) => {
        if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
        if (method !== "Runtime.evaluate") throw new Error(`the stand-in tab was sent ${method}`);
        evaluated.push(method);
        return { result: { type: "boolean", value: drawn } };
      },
    };
    Object.assign(recorder, { committedUrl: "https://acme.com/late" }, fields);
    recorder.runStep = async () => {
      throw error;
    };
    const err = await recorder.run({ action: "click", target: { css: "#x" } }).then(
      () => null,
      (got) => got,
    );
    if (said) {
      assert.equal(err && err.message, said, name);
      assert.equal(err.silent, undefined, name);
    } else assert.equal(err, error, name);
    // The page is read only where the rest of the rule holds.
    assert.equal(evaluated.length > 0, ["nothing drawn, stopped since it came", "something drawn"].includes(name), `${name}: ${evaluated.length} reads`);
  }
});

// onDocument() in record.js keeps the address of the main frame's document
// that came last (committedUrl), which the words of the test above name
// (see unansweredMove()): a stand-in tab tells of a document of the main
// frame, then of a frame's, then of the main frame's next, then of Chrome's
// own error page for an address that could not be opened, each while a
// visit waits for its page (quiet), so that nothing but what is kept of the
// document is done. Kept nowhere, the words named no page: "Could not open
// : it leads to ...". Chrome 155 gives its error page
// chrome-error://chromewebdata/ as its address and the address it could
// not open as unreachableUrl: kept by the first, the words named Chrome's
// address and not the site's.
test("a demo's step that fails after the demo stopped what the page shown asked for names the main frame's document that came last, Chrome's error page by the address it could not open", async () => {
  setTimeLimit(60_000);
  const recorder = new Recorder(null, { dir: os.tmpdir(), base: "https://acme.com/" });
  recorder.tab = {
    targetId: "main",
    on() {},
    closed: () => false,
    send: async (method) => {
      if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (method === "Runtime.evaluate") return { result: { type: "boolean", value: false } };
      throw new Error(`the stand-in tab was sent ${method}`);
    },
  };
  const words = (url) => `Could not open ${url}: it leads to https://acme.com/hang, which gave no answer in 15 s.`;
  const failedAfterStop = async () => {
    recorder.stoppedDoc = { url: "https://acme.com/hang", sentAt: recorder.committedAt };
    recorder.runStep = async () => {
      throw Object.assign(new Error("Input.dispatchMouseEvent timed out"), { timedOut: true, silent: true, reason: "the page did not answer (its own script may keep it busy)" });
    };
    const err = await recorder.run({ action: "click", target: { css: "#x" } }).then(
      () => null,
      (got) => got,
    );
    return err && err.message;
  };
  recorder.quiet = true;
  recorder.onDocument({ frame: { id: "main", url: "https://acme.com/late", loaderId: "L1" }, type: "Navigation" });
  assert.equal(await failedAfterStop(), words("https://acme.com/late"), "the main frame's document");
  recorder.onDocument({ frame: { id: "sub", parentId: "main", url: "https://acme.com/frame", loaderId: "L2" }, type: "Navigation" });
  assert.equal(await failedAfterStop(), words("https://acme.com/late"), "a frame's document");
  recorder.onDocument({ frame: { id: "main", url: "https://acme.com/next", loaderId: "L3" }, type: "Navigation" });
  assert.equal(await failedAfterStop(), words("https://acme.com/next"), "the main frame's next document");
  recorder.onDocument({ frame: { id: "main", url: "chrome-error://chromewebdata/", unreachableUrl: "https://acme.com/dead", loaderId: "L4" }, type: "Navigation" });
  assert.equal(await failedAfterStop(), words("https://acme.com/dead"), "Chrome's error page");
});

// stopDoc() in record.js with a stand-in for the tab: the request the demo
// stops is known as the stop is sent, so a wait for the page's requests for
// another document that ends as the browser ends that request (see
// waitForDocsSince()) finds the stop, and undrawnStop() fails the step at
// once. The browser can end the request (Network.loadingFailed) before it
// answers Page.stopLoading; known only once it answered, a click whose
// page's head sent it on 7 s after it came went on in 1 of 12 runs on
// Chrome 155 (and in 1 of 20 runs of the test above), and its step failed
// 53 s after the stop.
test("the request a demo stops is known as the stop is sent, so the wait for the page's requests that ends with it finds the stop", async () => {
  setTimeLimit(120_000);
  const listeners = new Map();
  const tab = {
    targetId: "main",
    on: (method, listener) => listeners.set(method, [...(listeners.get(method) || []), listener]),
    emit: (method, params) => (listeners.get(method) || []).forEach((listener) => listener(params)),
    closed: () => false,
    send: async (method) => {
      if (method === "Page.stopLoading") {
        tab.emit("Network.loadingFailed", { requestId: "R", errorText: "net::ERR_ABORTED", canceled: true });
        await sleep(300);
        return {};
      }
      if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (method === "Runtime.evaluate") return { result: { type: "boolean", value: false } };
      throw new Error(`the stand-in tab was sent ${method}`);
    },
  };
  const recorder = new Recorder(null, { dir: os.tmpdir(), base: "https://acme.com/" });
  Object.assign(recorder, { tab, frameId: "main", committedAt: Date.now() - 1_000 });
  recorder.watchDocs(tab);
  try {
    tab.emit("Network.requestWillBeSent", { requestId: "R", type: "Document", frameId: "main", request: { url: "https://acme.com/hang" } });
    const stopping = recorder.stopDoc(recorder.docsOut.get("R"));
    await recorder.waitForDocsSince(recorder.committedAt);
    const failed = await recorder.undrawnStop("https://acme.com/late", recorder.committedAt).then(
      () => null,
      (err) => err,
    );
    assert.equal(failed && failed.message, "Could not open https://acme.com/late: it leads to https://acme.com/hang, which gave no answer in 15 s.");
    await stopping;
    assert.deepEqual(recorder.take.stopped, ["https://acme.com/hang"]);
  } finally {
    recorder.dropDocs();
  }
});

// unansweredMove() in record.js with a stand-in tab: a step that fails as a
// page that did not answer while a request of the document shown for
// another document, sent since that document came, is still out with no
// stop of such a request known yet, as where that page's head sent the
// browser on less than 15 s before the step's input ran out, waits for that
// request. Here the demo stops it a second after the failure and the tab
// ends it, and the step fails in the words that name that page and that
// address. Read at once, a click whose page's head did so 65 s after it came
// failed on Chrome 155 in the words for a page that did not answer, 7.6 s
// before the stop. A stop of the page before, of a request sent before that
// document came, is no such stop: waiting only while no stop at all was
// known, the same click, on a page whose request for another document the
// demo had stopped, failed so too. A request the page ends itself, with no
// stop of the demo's, leaves the step's own error once it ended; one sent
// before the document came, no request out, and a failure that is not
// silent leave it at once, before the request ends. The page is read only
// where the stop came.
test("a demo's step that fails as a page that did not answer while what the page shown asked for is still out waits for the demo's stop of it, and then fails in words that name that page and that address", async () => {
  setTimeLimit(120_000);
  const silent = () => Object.assign(new Error("Input.dispatchMouseEvent timed out"), { timedOut: true, silent: true, reason: "the page did not answer (its own script may keep it busy)" });
  const words = "Could not open https://acme.com/late: it leads to https://acme.com/hang, which gave no answer in 15 s.";
  // The name, when the request was sent from when the document came (null:
  // no request), what ends it a second after the failure (the demo's stop,
  // or the page itself), the step's error, the words wanted ("" for the
  // step's own error), whether the step waited for the request, and when
  // the demo stopped a request of the page before, from when the document
  // came (null: no such stop).
  const rows = [
    ["out, then stopped by the demo", 500, "stop", silent(), words, true, null],
    ["out after a stop of the page before, then stopped by the demo", 500, "stop", silent(), words, true, -1_000],
    ["out, then ended by the page", 500, "page", silent(), "", true, null],
    ["out since before the document came", -500, "stop", silent(), "", false, null],
    ["no request out", null, "stop", silent(), "", false, null],
    ["not silent", 500, "stop", new Error("nothing on the page matches #x"), "", false, null],
  ];
  for (const [name, sent, end, error, said, waits, before] of rows) {
    const listeners = new Map();
    const evaluated = [];
    const timers = [];
    const tab = {
      targetId: "main",
      on: (method, listener) => listeners.set(method, [...(listeners.get(method) || []), listener]),
      emit: (method, params) => (listeners.get(method) || []).forEach((listener) => listener(params)),
      closed: () => false,
      send: async (method) => {
        if (method === "Page.stopLoading") {
          tab.emit("Network.loadingFailed", { requestId: "R", errorText: "net::ERR_ABORTED", canceled: true });
          return {};
        }
        if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
        if (method === "Runtime.evaluate") {
          evaluated.push(method);
          return { result: { type: "boolean", value: false } };
        }
        throw new Error(`the stand-in tab was sent ${method}`);
      },
    };
    const recorder = new Recorder(null, { dir: os.tmpdir(), base: "https://acme.com/" });
    const came = Date.now();
    Object.assign(recorder, { tab, frameId: "main", committedAt: came, committedUrl: "https://acme.com/late" });
    // A stop of the page before as stopDoc() leaves it: the request sent
    // 15 s before the stop (see timeDoc()), the stop before the document
    // came.
    if (before !== null) Object.assign(recorder, { stoppedDoc: { url: "https://acme.com/hang0", sentAt: came + before - 15_000 }, stoppedAt: came + before });
    recorder.watchDocs(tab);
    try {
      let doc = null;
      if (sent !== null) {
        tab.emit("Network.requestWillBeSent", { requestId: "R", type: "Document", frameId: "main", request: { url: "https://acme.com/hang" } });
        doc = recorder.docsOut.get("R");
        clearTimeout(doc.timer);
        doc.sentAt = came + sent;
      }
      recorder.runStep = async () => {
        timers.push(setTimeout(() => (end === "stop" && doc ? recorder.stopDoc(doc) : tab.emit("Network.loadingFailed", { requestId: "R", errorText: "net::ERR_ABORTED", canceled: true })), 1_000));
        throw error;
      };
      const err = await recorder.run({ action: "click", target: { css: "#x" } }).then(
        () => null,
        (got) => got,
      );
      if (said) {
        assert.equal(err && err.message, said, name);
        assert.equal(err.silent, undefined, name);
      } else assert.equal(err, error, name);
      // Waited for, the request has ended by the failure; not waited for,
      // it is still out then.
      if (doc) assert.equal(recorder.docsOut.has("R"), !waits, `${name}: the request ${recorder.docsOut.has("R") ? "was still out" : "had ended"} when the step failed`);
      assert.deepEqual(recorder.take.stopped, end === "stop" && waits ? ["https://acme.com/hang"] : [], name);
      assert.equal(evaluated.length > 0, Boolean(said), `${name}: ${evaluated.length} reads`);
    } finally {
      for (const timer of timers) clearTimeout(timer);
      recorder.dropDocs();
    }
  }
});

// The page of the visit three tests above, /r1 with its script at the end of
// its body, opened by a demo's click on a link to it (see
// follow() in record.js): the demo stops its request for /hang 15 s after
// the browser sent it, and the page is taken as it stands at the stop, so
// ready() makes it ready from then on. Chrome 155 fired /r1's load event
// neither while the request was out nor after the stop, and with the wait
// for that event left to run, ready() went on 5 s after the stop, at the
// end of the wait's 20 s.
test("a page a demo's click opens that sends itself on before its load event to an address that never answers is taken as it stands at the demo's stop of that request", { skip: noBrowser, timeout: 120_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const hung = [];
  const times = { asked: 0, closed: 0 };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Home", '<h1>Home</h1><p><a id="go" href="/r1" style="font-size:40px">Go to R1</a></p><div style="height:3000px"></div>'));
    if (req.url === "/r1") return res.writeHead(200, html).end(page("R1", '<h1>R1</h1><div style="height:3000px"></div><script>location.href = "/hang";</script>'));
    if (req.url === "/hang") {
      times.asked = Date.now();
      hung.push(res);
      return void res.on("close", () => (times.closed = Date.now()));
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(110_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const committed = [];
    let loads = 0;
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
    });
    recorder.tab.on("Page.loadEventFired", () => loads++);
    // When the demo stopped the request, and when ready() began to make the
    // page ready: its read of the tab's history comes first.
    const calls = { stop: 0, after: 0 };
    const send = recorder.tab.send.bind(recorder.tab);
    recorder.tab.send = (method, ...rest) => {
      if (method === "Page.stopLoading" && !calls.stop) calls.stop = Date.now();
      if (method === "Page.getNavigationHistory" && calls.stop && !calls.after) calls.after = Date.now();
      return send(method, ...rest);
    };
    const why = () => `documents ${committed.join(", ")}; load events ${loads}; /hang asked ${times.asked ? "" : "never "}and closed ${times.closed ? `${times.closed - times.asked} ms after` : "never"}; the stop sent ${calls.stop ? `${calls.stop - times.asked} ms after` : "never"}, ready() on ${calls.after ? `${calls.after - calls.stop} ms after it` : "never"}`;
    try {
      await recorder.run({ action: "visit", url: "/" });
      const began = Date.now();
      const click = await recorder.run({ action: "click", target: { css: "#go" }, zoom: false });
      const clickMs = Date.now() - began;
      assert.ok(times.asked && committed.join() === "/,/r1", `the sequence did not come as meant: ${why()}`);
      // The demo's own 15 s (DOC_WAIT_MS): the stop reached the server 14,983
      // to 15,002 ms after the request here (a load of about 20), the browser's
      // and the server's part a few milliseconds, which the second past the 15 s
      // leaves room for on a machine many times slower.
      assert.ok(times.closed - times.asked >= 14_500 && times.closed - times.asked < 16_000, `the stop did not come 15 s after the request: ${why()}`);
      // The wait for the page looks for the demo's stop every 50 ms (see
      // waitForLoad() in record.js), so the step goes on a look and a call after
      // it: 2 s leaves a slower machine forty looks.
      assert.ok(calls.after && calls.after - calls.stop < 2_000, `the page was not taken at the stop: ${why()}`);
      assert.ok(clickMs < 40_000, `the click's step took ${clickMs} ms: ${why()}`);
      assert.equal(at(click.opened), "/r1", why());
      assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [["/", "Home"], ["/r1", "R1"]], why());
      await recorder.run({ action: "wait", seconds: 1 });
      const take = await recorder.finish();
      assert.deepEqual(refusalNotes(take), [`A page asked for ${origin}/hang, which gave no answer in 15 s: the demo stopped it, and the page stayed where it was.`], why());
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    for (const res of hung) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The page above, /r1, which a page a demo's visit makes ready sends itself
// on to 1 s after its own load, while the demo still makes it ready (see
// ready() in record.js), which took about 4.5 s for such a page here. With
// 0.3 s, as verify2-38's probe had it, the page moved before the visit's
// navigate() was done in 1 of 8 runs at once on two cores, and the first
// ready() then began on /r1. The demo stops /r1's request for /hang 15 s
// after the browser sent it, and /r1 is made ready as it stands as soon as
// the reads of the first ready(), which the request held, are done. Chrome
// 155 fired /r1's load event neither while the request was out nor after
// the stop, and with the wait for that event left to run, the second
// ready() began 25 s after the tab's last call before it, at the end of the
// wait's 45 s.
test("a page that a page made ready sends itself on to, and that sends itself on before its load event to an address that never answers, is made ready as it stands at the demo's stop of that request", { skip: noBrowser, timeout: 120_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const hung = [];
  const times = { asked: 0, closed: 0 };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/a") return res.writeHead(200, html).end(page("A", '<h1>A</h1><div style="height:3000px"></div><script>addEventListener("load", () => setTimeout(() => { location.href = "/r1"; }, 1000));</script>'));
    if (req.url === "/r1") return res.writeHead(200, html).end(page("R1", '<h1>R1</h1><div style="height:3000px"></div><script>location.href = "/hang";</script>'));
    if (req.url === "/hang") {
      times.asked = Date.now();
      hung.push(res);
      return void res.on("close", () => (times.closed = Date.now()));
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(110_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const committed = [];
    let loads = 0;
    let loadedAt = 0;
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) committed.push(at(p.frame.url));
    });
    recorder.tab.on("Page.loadEventFired", () => {
      loads++;
      loadedAt = loadedAt || Date.now();
    });
    // When the demo stopped the request, when the tab last got or answered a
    // call (the frames' acknowledgements aside), and when each ready() began,
    // with that time as it began: the first ready()'s reads end there.
    const calls = { stop: 0, last: 0 };
    const send = recorder.tab.send.bind(recorder.tab);
    recorder.tab.send = (method, ...rest) => {
      if (method === "Page.stopLoading" && !calls.stop) calls.stop = Date.now();
      const sent = send(method, ...rest);
      if (method !== "Page.screencastFrameAck") {
        calls.last = Date.now();
        sent.then(
          () => (calls.last = Date.now()),
          () => (calls.last = Date.now()),
        );
      }
      return sent;
    };
    const readies = [];
    const ready = recorder.ready.bind(recorder);
    recorder.ready = (depth = 0) => {
      readies.push({ depth, at: Date.now(), last: calls.last });
      return ready(depth);
    };
    const second = () => readies.find((one) => one.depth === 1);
    const why = () => {
      const next = second();
      const from = next && Math.max(calls.stop, next.last);
      return `documents ${committed.join(", ")}; load events ${loads}; /hang asked ${times.asked ? "" : "never "}and closed ${times.closed ? `${times.closed - times.asked} ms after` : "never"}; the stop sent ${calls.stop ? `${calls.stop - times.asked} ms after` : "never"}; ready() began ${readies.length} times${readies.length && loadedAt ? `, the first ${readies[0].at - loadedAt} ms after /a's load event` : ""}${next ? `, the second ${next.at - from} ms after the ${from === calls.stop ? "stop" : "tab's last call before it"}` : ""}`;
    };
    try {
      const began = Date.now();
      await recorder.run({ action: "visit", url: "/a" });
      const visitMs = Date.now() - began;
      assert.ok(times.asked && committed.join() === "/a,/r1" && readies.map((one) => one.depth).join() === "0,1", `the sequence did not come as meant: ${why()}`);
      // The demo's own 15 s (DOC_WAIT_MS): the stop reached the server 14,983
      // to 15,002 ms after the request here (a load of about 20), the browser's
      // and the server's part a few milliseconds, which the second past the 15 s
      // leaves room for on a machine many times slower.
      assert.ok(times.closed - times.asked >= 14_500 && times.closed - times.asked < 16_000, `the stop did not come 15 s after the request: ${why()}`);
      // The waits look for the demo's stop every 30 to 50 ms (see
      // waitForAsked() and waitForDocsSince() in record.js): 2 s leaves a slower
      // machine forty looks.
      assert.ok(second().at - Math.max(calls.stop, second().last) < 2_000, `the page was not made ready at the stop: ${why()}`);
      assert.ok(visitMs < 40_000, `the visit took ${visitMs} ms: ${why()}`);
      assert.deepEqual(recorder.pages.map((one) => [at(one.url), one.title]), [["/r1", "R1"]], why());
      await recorder.run({ action: "wait", seconds: 1 });
      const take = await recorder.finish();
      assert.deepEqual(refusalNotes(take), [`A page asked for ${origin}/hang, which gave no answer in 15 s: the demo stopped it, and the page stayed where it was.`], why());
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    for (const res of hung) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The words of the rule above and of its class (kit-lessons 8.44): the
// README says which pages have 15 s and which a minute, and that a tour
// opens a page whose click was stopped as a visit does; its Limits name the
// parts that stop no such request, the screenshots and a tour's checks; and
// SKILL.md says what to tell the user when the same page fails so again.
test("the README and SKILL.md say which pages have 15 s to answer and which a minute, what stops no such request, and what to do when the same page fails so again", () => {
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  const skill = fs.readFileSync(path.join(__dirname, "..", "skills", "easyscreenshotkit", "SKILL.md"), "utf8");
  assert.match(readme, /A page that would have answered later is not shown, where a page the run opens itself, as the address given, a `--page` or a demo's `visit` step, has up to a minute to answer/);
  assert.match(readme, /When a demo's tour clicks a link to one of its pages and that page is stopped so, the tour then opens it as a `visit` step does/);
  assert.match(readme, /The screenshots stop no such request, and neither does a demo's tour as it checks its pages before it records/);
  assert.match(skill, /A tour that clicked a link to one of its pages and had it stopped so opens that page next as a visit step does, which waits up to a minute for it/);
  assert.match(skill, /When the same page fails so again, it may send its visitors on to an address that never answers/);
});

// The pages of the three tests below: a link to a page whose load event a
// picture that never answers holds (/r1), a page that sends itself on to it
// 1 s after its own load (/on), a link to an address that never answers
// (/hang), a page that sends itself on to that address 1 s after its own
// load (/onhang), and a page whose button moves it to /view2 by the history
// API and asks for data that never comes (/view). held: the answers kept
// from coming. A request for a page that gets no answer holds the wait for
// that page until the demo stops it, 15 s after it was sent (see
// watchDocs() in record.js). Until round 53 these pages held those waits
// with a request answered 204, and then with one the page ended itself at
// once (window.stop()), each of which now ends the wait at once (see
// wentNowhere()).
function crashSite(held) {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const tall = '<div style="height:3000px"></div>';
  const sendsOn = (to) => `<script>addEventListener("load", () => setTimeout(() => { location.href = "${to}"; }, 1000));</script>`;
  return serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Home", `<h1>Home</h1><p><a id="go" href="/r1" style="font-size:40px">Go</a> <a id="hang" href="/hang" style="font-size:40px">Hang</a></p>${tall}`));
    if (req.url === "/r1") return res.writeHead(200, html).end(page("R1", `<h1>R1</h1><img src="/hang" width="10" height="10">${tall}`));
    if (req.url === "/on") return res.writeHead(200, html).end(page("On", `<h1>On</h1>${tall}${sendsOn("/r1")}`));
    if (req.url === "/onhang") return res.writeHead(200, html).end(page("On", `<h1>On</h1>${tall}${sendsOn("/hang")}`));
    if (req.url === "/view") return res.writeHead(200, html).end(page("View", `<h1>View</h1><p><button id="push" style="font-size:40px" onclick="history.pushState({}, '', '/view2'); fetch('/hang');">Push</button></p>${tall}`));
    if (req.url === "/hang") return void held.push(res);
    res.writeHead(404).end("not found");
  });
}

// A demo's recording in the browser given whose tab crashes (Page.crash, as
// the system can end a page's process), or whose browser is killed, where
// play() has it: play runs the steps with step() and sends the crash with
// crash(), gives the kit the browser's word of one with told(), or kills
// the browser with kill(). Gives when the browser said the
// tab crashed, when the browser was killed, when the last step ended and
// its error, whether the recorder took itself for lost (which demo.js turns
// into the words for what was lost, see lostWhy()), and what the tab did,
// for the words on a failure.
async function crashedRecording(chrome, origin, root, play) {
  const at = (url) => String(url).replace(origin, "");
  const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
  await recorder.open();
  const tab = recorder.tab;
  const t0 = Date.now();
  const seen = [];
  const note = (what) => seen.push(`${Date.now() - t0} ms ${what}`);
  tab.on("Network.requestWillBeSent", (p) => note(`asked ${at(p.request.url)}`));
  tab.on("Page.frameNavigated", (p) => p.frame && !p.frame.parentId && note(`came ${at(p.frame.url)}`));
  let crashedAt = 0;
  tab.on("Inspector.targetCrashed", () => {
    crashedAt = Date.now();
    note("crashed");
  });
  let sent = false;
  const crash = () => {
    if (sent) return;
    sent = true;
    note("crash sent");
    tab.send("Page.crash").catch((error) => note(`the crash answered ${error.message}`));
  };
  // The browser's word that the tab crashed, given to the kit's listeners
  // as the browser gives it, for a tab with a navigation under way: Chrome
  // 155 refuses Page.crash then ("Page has pending navigations, not
  // killing"), where the system can still end that page's process.
  const told = () => {
    if (sent) return;
    sent = true;
    note("crash told");
    tab.emit("Inspector.targetCrashed", {});
  };
  let killedAt = 0;
  const kill = () => {
    if (killedAt) return;
    killedAt = Date.now();
    note("browser killed");
    process.kill(chrome.pid, "SIGKILL");
  };
  const ended = { at: 0, error: "" };
  const step = async (one) => {
    try {
      await recorder.run(one);
      note(`${one.action} done`);
    } catch (error) {
      ended.error = error.message;
      note(`${one.action} failed: ${error.message.replace(origin, "")}`);
      throw error;
    } finally {
      ended.at = Date.now();
    }
  };
  try {
    await play({ recorder, tab, step, crash, told, kill }).catch(() => {});
  } finally {
    await recorder.close();
  }
  return { crashedAt, killedAt, endedAt: ended.at, error: ended.error, lost: recorder.lost(), why: () => seen.join("; ") };
}

// The end of a case, end(), 1 s into the recorder's first wait for a load
// event (see waitForLoad() in record.js), or ms after /r1 came, whichever
// comes first: the second holds where that wait is written otherwise.
function inLoadWait(recorder, tab, ms, end) {
  const wait = recorder.waitForLoad.bind(recorder);
  recorder.waitForLoad = (...args) => {
    setTimeout(end, 1_000);
    return wait(...args);
  };
  tab.on("Page.frameNavigated", (p) => p.frame && !p.frame.parentId && p.frame.url.endsWith("/r1") && setTimeout(end, ms));
}

// The end of a case, end(), ms after the tab asked for the address that
// ends with ending.
function afterAsked(tab, ending, ms, end) {
  tab.on("Network.requestWillBeSent", (p) => p.request.url.endsWith(ending) && setTimeout(end, ms));
}

// A demo whose tab crashes while it waits for a new page (see follow(), ready()
// and waitForLoad() in record.js): for the load event of a page a click opened,
// which a picture that never answers holds; for that of the same page where a
// page the demo made ready sent itself on to it; for the page of a click on a
// link to an address that never answers, 2 s after it was asked for; and for
// that address where a page made ready sent itself on to it, 4 s after, while
// ready()'s reads of the page wait for that request (see crashSite()). In the
// last two the browser's word of the crash is given to the kit (see told() in
// crashedRecording()), as Chrome refuses Page.crash while a navigation is under
// way. The step fails within 2 s of the crash, in the words for a crashed tab,
// which the demo gives as "The browser's tab crashed in the middle of the demo"
// (see the test of it in demo-pages.test.js). A page whose process died fires
// nothing these waits look for: with 0.1.4, on Chrome 155, the step failed
// 17.0 s and 36.0 s after the crash in the first two, at the end of each wait;
// and 13.0 s and 24.0 s after it in the waits of the last two, held then by a
// request answered 204, which 0.1.4 let run its time.
test("a demo's step whose tab crashes while it waits for a new page fails at once, in the words for a crashed tab", { skip: noBrowser, timeout: 150_000 }, async () => {
  const held = [];
  const { server, origin } = await crashSite(held);
  const root = tempDir();
  setTimeLimit(140_000);
  const chrome = await launch();
  const cases = [
    ["the load event of a page a click opened", async ({ recorder, tab, step, crash }) => {
      await step({ action: "visit", url: "/" });
      inLoadWait(recorder, tab, 3_000, crash);
      await step({ action: "click", target: { css: "#go" }, zoom: false });
    }],
    ["the load event of a page a page made ready sent itself on to", async ({ recorder, tab, step, crash }) => {
      inLoadWait(recorder, tab, 8_000, crash);
      await step({ action: "visit", url: "/on" });
    }],
    ["the page a click asked for, which never answers", async ({ tab, step, told }) => {
      await step({ action: "visit", url: "/" });
      afterAsked(tab, "/hang", 2_000, told);
      await step({ action: "click", target: { css: "#hang" }, zoom: false });
    }],
    ["the page a page made ready asked for, which never answers", async ({ tab, step, told }) => {
      afterAsked(tab, "/hang", 4_000, told);
      await step({ action: "visit", url: "/onhang" });
    }],
  ];
  try {
    chrome.guard = await guardFor(`${origin}/`);
    for (const [name, play] of cases) {
      const got = await crashedRecording(chrome, origin, root, play);
      assert.ok(got.crashedAt, `${name}: the tab did not crash: ${got.why()}`);
      assert.ok(got.endedAt - got.crashedAt < 2_000, `${name}: the step ended ${got.endedAt - got.crashedAt} ms after the crash: ${got.why()}`);
      assert.equal(got.error, CRASHED, `${name}: ${got.why()}`);
      assert.ok(got.lost, `${name}: ${got.why()}`);
    }
  } finally {
    await chrome.close();
    for (const res of held) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo whose tab crashes while it waits for what a step points at (see
// locate() in record.js), here for a target that never comes, and while it
// waits for the requests of a view a click showed (see redrawn()), here
// data that never comes: the step ends within 2 s of the crash, and the
// recorder takes itself for lost, which the demo gives as "The browser's
// tab crashed in the middle of the demo". With 0.1.4, on Chrome 155, the
// step failed 18.0 s and 10.1 s after the crash, after each wait had run
// out its time.
test("a demo's step whose tab crashes while it waits for a target or for a view's requests ends at once", { skip: noBrowser, timeout: 120_000 }, async () => {
  const held = [];
  const { server, origin } = await crashSite(held);
  const root = tempDir();
  setTimeLimit(110_000);
  const chrome = await launch();
  const cases = [
    ["a wait for a target that never comes", async ({ step, crash }) => {
      await step({ action: "visit", url: "/" });
      setTimeout(crash, 2_000);
      await step({ action: "wait", for: { css: "#never" }, timeout: 20 });
    }],
    ["a view whose data never comes", async ({ tab, step, crash }) => {
      await step({ action: "visit", url: "/view" });
      tab.on("Network.requestWillBeSent", (p) => p.request.url.endsWith("/hang") && setTimeout(crash, 1_500));
      await step({ action: "click", target: { css: "#push" }, zoom: false });
    }],
  ];
  try {
    chrome.guard = await guardFor(`${origin}/`);
    for (const [name, play] of cases) {
      const got = await crashedRecording(chrome, origin, root, play);
      assert.ok(got.crashedAt, `${name}: the tab did not crash: ${got.why()}`);
      assert.ok(got.endedAt - got.crashedAt < 2_000, `${name}: the step ended ${got.endedAt - got.crashedAt} ms after the crash: ${got.why()}`);
      assert.ok(got.lost, `${name}: ${got.why()}`);
    }
  } finally {
    await chrome.close();
    for (const res of held) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo whose browser ends while it waits for a new page (see lost() in
// record.js), killed as the system can kill it: for the load event of a
// page a click opened, which a picture that never answers holds, and for
// the address that never answers that a page made ready sent itself on to,
// 4 s after it was asked for (see crashSite()). The step fails within 2 s
// of the kill, and the browser is gone and did not stop answering, which
// the demo gives as "The browser ended in the middle of the demo (it
// crashed, or was killed)". With 0.1.4, on Chrome 155, the first failed
// 17.0 s after the kill.
test("a demo's step whose browser ends while it waits for a new page fails at once, in the words for a browser that ended", { skip: noBrowser || (process.platform !== "linux" && "the browser is killed by its process id, as in demo-pages.test.js's test of a demo whose browser ends"), timeout: 120_000 }, async () => {
  const held = [];
  const { server, origin } = await crashSite(held);
  const root = tempDir();
  setTimeLimit(110_000);
  const cases = [
    ["the load event of a page a click opened", async ({ recorder, tab, step, kill }) => {
      await step({ action: "visit", url: "/" });
      inLoadWait(recorder, tab, 3_000, kill);
      await step({ action: "click", target: { css: "#go" }, zoom: false });
    }],
    ["the page a page made ready asked for, which never answers", async ({ tab, step, kill }) => {
      afterAsked(tab, "/hang", 4_000, kill);
      await step({ action: "visit", url: "/onhang" });
    }],
  ];
  try {
    for (const [name, play] of cases) {
      const chrome = await launch();
      try {
        chrome.guard = await guardFor(`${origin}/`);
        const got = await crashedRecording(chrome, origin, root, play);
        assert.ok(got.killedAt, `${name}: the browser was not killed: ${got.why()}`);
        assert.ok(got.endedAt - got.killedAt < 2_000, `${name}: the step ended ${got.endedAt - got.killedAt} ms after the kill: ${got.why()}`);
        assert.ok(got.error, `${name}: the step did not fail: ${got.why()}`);
        assert.ok(chrome.gone() && !chrome.stalled() && got.lost, `${name}: ${got.why()}`);
      } finally {
        await chrome.close();
      }
    }
  } finally {
    for (const res of held) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// back() makes a page ready as a visit does (see back() in record.js), and
// clears the tab's mark of a page whose load the browser stopped, which a
// visit to such a page leaves and which tells waitForContent() in page.js
// to wait for nothing more (see navigate() in chrome.js). Here a visit to
// /a, whose script moves to a file 0.4 s in, before its load event (a
// picture of it takes 6 s), so the browser stops its load; then a click on
// its Back button brings /b back, loaded anew, which shows a bare loader for
// 8 s, longer than settle() lets a page settle, and then its content.
test("a page a demo's click brings back after a visit whose load the browser stopped is waited for until it shows its content", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    // A bare loader once /a has set its cookie; its content at once before.
    const content = '<div style="height:600px;background:#0a0"><h1>B</h1><p>Content</p></div>';
    const loader = `<div id="spin" style="width:40px;height:40px;border:4px solid #ccc;border-radius:50%"></div><script>setTimeout(() => { document.body.innerHTML = '${content}'; }, 8000);</script>`;
    if (req.url === "/b") return res.writeHead(200, { ...html, "Cache-Control": "no-store" }).end(page("B", /seen=/.test(req.headers.cookie || "") ? loader : content));
    if (req.url === "/a") return res.writeHead(200, html).end(page("A", `<h1>A</h1><button id="back" onclick="history.back()" style="font-size:40px">Back</button><img src="/slow.png" width="10" height="10"><script>document.cookie = "seen=" + Date.now() + "; path=/"; setTimeout(() => { location.href = "/file.zip"; }, 400);</script>`));
    if (req.url === "/slow.png") return void setTimeout(() => res.writeHead(404).end(), 6000);
    if (req.url === "/file.zip") return res.writeHead(200, { "Content-Type": "application/zip", "Content-Disposition": "attachment; filename=f.zip" }).end("PK");
    res.writeHead(404).end("not found");
  });
  const ffmpeg = findFfmpeg();
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: root, base: `${origin}/` });
    await recorder.open();
    const kinds = [];
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) kinds.push(`${p.type} ${at(p.frame.url)}`);
    });
    try {
      await recorder.run({ action: "visit", url: "/b" });
      await recorder.run({ action: "visit", url: "/a" });
      const stopped = recorder.tab.stopped;
      await recorder.run({ action: "click", target: { css: "#back" }, zoom: false });
      const shown = await recorder.eval("document.body.innerText");
      await recorder.run({ action: "wait", seconds: 1 });
      const take = await recorder.finish();
      const came = take.urls[take.urls.length - 1];
      // The colour of every frame kept from when /b came back, at the
      // height of its content.
      const colours = take.frames.filter((frame) => frame.v >= came.t).map((frame) => {
        const png = spawnSync(ffmpeg, ["-v", "error", "-i", frame.file, "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 1 << 28 });
        assert.equal(png.status, 0, String(png.stderr));
        const picture = readPng(png.stdout);
        return near(picture.pixel(Math.floor(picture.width / 2), 200), [0, 170, 0], 60) ? "green" : "not green";
      });
      const why = `the tab's documents came as ${kinds.join(", ")}; the page shows ${JSON.stringify(shown)}; frames from when it came: ${colours.join(", ")}`;
      assert.ok(stopped && /file\.zip$/.test(stopped.url), `the visit to /a left no stopped mark: ${why}`);
      assert.deepEqual([kinds[kinds.length - 1], at(came.url), /Content/.test(String(shown)), colours.length > 0 && colours.every((one) => one === "green")], ["Navigation /b", "/b", true, true], why);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo's tour reads each page it keeps, its title, its text and its
// links, in a window of its own before it records any, and chooses its
// pages by what it read. One that loses a style sheet, script, font or data
// of its own while it is read, as the browser's connection for it is closed
// under it, is not kept, as the screenshots keep no such page: a --page is
// left out with the reason, and the page the tour starts at stops the demo
// with words that say to try again. Uncut, the tour keeps both pages, and
// so it does when such a file did not load for another reason, and when a
// picture of the page's own was lost so, which changes nothing the tour
// reads. The version of the home page in the language asked for is left
// out the same way, with a note, and the tour starts at the home page: here
// its site's server, over HTTP/2, drops the connection of that version's
// style sheet.
test("a demo's tour that loses a page's own style sheet, script, font or data to a closed connection as it reads the page leaves a --page or the home page's version in the language asked out with that reason, and stops at the page it starts at, and keeps a page whose file did not load for another reason or that lost a picture so", { skip: noBrowser || noOpenssl, timeout: 300_000 }, async () => {
  const root = tempDir();
  const site = await closingSite(root);
  const reset = (more) => Object.assign(site, { asked: [], ended: 0, passed: 0, sheet: "magenta", kind: "style sheet", at: "", moves: false, h2: false, alternate: false, drops: "", cutting: () => false, ...more });
  const cutAfter = (asked) => () => site.asked.includes(asked);
  let chrome = null;
  try {
    setTimeLimit(250_000);
    chrome = await launch({ args: ["--ignore-certificate-errors"] });
    chrome.guard = await guardFor(site.address);
    reset();
    const whole = await pickPages(chrome, site.address, { pages: 1, extra: ["/p2"] });
    assert.deepEqual(whole.pages.map((p) => [p.url, p.why]), [[site.address, "the home page"], [`${site.address}p2`, "asked for with --page"]]);
    assert.deepEqual(whole.skipped, []);
    // A file of a page's own that the site does not give, its connection
    // ended over HTTP/1.1 once it was asked for (net::ERR_EMPTY_RESPONSE),
    // or that is on the host the kit opens nothing on, was not lost to a
    // connection closed under the browser: the tour keeps both pages, as
    // the screenshots take them.
    reset({ sheet: "ends" });
    const ends = await pickPages(chrome, site.address, { pages: 1, extra: ["/p2"] });
    assert.ok(site.asked.includes("/s.css") && site.asked.includes("/p2.css"), `the server was asked for ${site.asked.join(" ")}`);
    assert.deepEqual([ends.pages.map((p) => [p.url, p.why]), ends.skipped], [whole.pages.map((p) => [p.url, p.why]), []], "a file the site does not give");
    reset({ at: "kept" });
    const kept = await pickPages(chrome, site.address, { pages: 1, extra: ["/p2"] });
    assert.deepEqual([kept.pages.map((p) => [p.url, p.why]), kept.skipped], [whole.pages.map((p) => [p.url, p.why]), []], "a file on the host the kit opens nothing on");
    for (const kind of ["style sheet", "script", "font", "data"]) {
      reset({ kind, cutting: cutAfter("/") });
      await endsAsClosed(pickPages(chrome, site.address, { pages: 1 }), `${site.address} lost its ${kind} ${site.file()} while it was opened (net::ERR_CONNECTION_CLOSED), so no demo was recorded: the tour would have chosen its pages from what the page showed without it. Try again, or check the page in a normal browser.`, kind);
      assert.ok(site.ended >= 1, `the ${kind}'s connection was not ended`);
    }
    reset({ kind: "picture", cutting: cutAfter("/") });
    const picture = await pickPages(chrome, site.address, { pages: 1 });
    assert.ok(site.ended >= 1, "the picture's connection was not ended");
    assert.deepEqual([picture.pages.map((p) => [p.url, p.why]), picture.skipped], [[[site.address, "the home page"]], []], "a picture lost to a closed connection");
    reset({ cutting: cutAfter("/p2") });
    const cut = await pickPages(chrome, site.address, { pages: 1, extra: ["/p2"] });
    assert.deepEqual(cut.pages.map((p) => p.url), [site.address]);
    assert.deepEqual(asClosed(cut.skipped), [{ url: `${site.address}p2`, reason: `it lost its style sheet ${site.address}p2.css while it was opened (net::ERR_CONNECTION_CLOSED)` }]);
    reset({ h2: true, alternate: true, drops: "p2" });
    const turkish = await pickPages(chrome, site.address, { pages: 1, lang: "tr" });
    assert.ok(site.asked.includes("/p2.css"), `the server was asked for ${site.asked.join(" ")}`);
    assert.deepEqual(turkish.pages.map((p) => p.url), [site.address]);
    assert.deepEqual(asClosed(turkish.notes), [`The home page names its tr version at ${site.address}p2, which was left out (it lost its style sheet ${site.address}p2.css while it was opened (net::ERR_CONNECTION_CLOSED)), and the home page was taken with tr as the browser's language.`]);
  } finally {
    if (chrome) await chrome.close();
    site.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
