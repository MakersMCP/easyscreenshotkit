"use strict";

// The whole run in a real headless browser (skipped when none is installed),
// against small apps served from this process: #route views, each opened,
// waited for while its data comes or it shows a loading sign, named after
// its route and kept or left out, and the #route links a run lists.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { takeShots, readInfo, DEVICES } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { findChrome, launch, openTab, closeTab, navigate } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { setTimeLimit, sleep } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { watchRequests, networkQuiet, showsLoadingSign, looksEmpty } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { LOCATE } = require("../skills/easyscreenshotkit/scripts/lib/record");
const { pngText } = require("../skills/easyscreenshotkit/scripts/lib/png");
const { readPng, serve, near, tempProblem, missingOnCi } = require("./helpers");
const { page, tempDir, css } = require("./shots-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

// A temp folder the kit starts no browser from skips every test that
// starts one, real or a stand-in, with the kit's own reason (see
// helpers.js tempProblem).
const noTemp = tempProblem();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp;

// A single page app with hash routes. Each view asks /api/<view> for its
// data, which comes after `delay` ms, and draws "Loading…" until then: the
// same few nodes at the same height, so only the requests tell it is not
// done. Each view has a heading and a colour of its own. #/private sends
// itself on to #/login. At the root, the app opens on #/dashboard when the
// address has no route. At /hit/, each view sends a hit with keepalive once
// it is drawn, as an analytics tag does, and does not read the answer:
// answered with no-store, Chrome never says such a request has finished.
// With early, the data's answer sends its headers at once, a first byte of
// its body a second later and the rest at `delay`, as an API that streams,
// or flushes its headers before its slow query, does.
const VIEWS = {
  dashboard: ["Dashboard", [0, 120, 255]],
  today: ["Today", [0, 160, 0]],
  plants: ["Your plants", [200, 0, 0]],
  "plant/Fern": ["Fern", [120, 0, 200]],
  light: ["Light check", [255, 140, 0]],
  login: ["Sign in", [0, 200, 200]],
  settings: ["Settings", [250, 220, 0]],
};
const APP = (root, { hit = false } = {}) =>
  page(
    "App | Acme",
    `<nav><a href="#/today">Today</a> <a href="#/plants">Plants</a> <a href="#/light">Light</a> <a href="#/settings">Settings</a></nav>
    <main id="view"><h1>Loading…</h1><div class="band"></div></main>
    ${root ? "" : '<footer><a href="/app/">App home</a></footer>'}
    <script>
      ${root ? 'if (!location.hash) location.replace("#/dashboard");' : ""}
      const view = document.getElementById("view");
      async function go() {
        const route = (location.hash || "#/today").slice(2);
        if (route === "private") return location.replace("#/login");
        view.innerHTML = '<h1>Loading…</h1><div class="band"></div>';
        const data = await (await fetch("/api/" + route)).json();
        if ((location.hash || "#/today").slice(2) !== route) return;
        view.innerHTML = '<h1>' + data.title + '</h1><div class="band" style="background:' + data.color + '"></div>';
        document.title = data.title + " | Acme";
        ${hit ? 'fetch("/api/hit", { method: "POST", keepalive: true, body: route });' : ""}
      }
      addEventListener("hashchange", go);
      go();
    </script>`,
    { style: "nav{height:60px;background:rgb(30,30,30)} nav a{color:#fff;margin:0 10px} h1{margin:0;height:60px} .band{height:1200px;background:rgb(240,240,240)}" },
  );

async function appFixture({ delay = 5_000, early = false, sitemap = null, home = null } = {}) {
  let origin = "";
  const { server, origin: base } = await serve((req, res) => {
    const url = new URL(req.url, "http://x");
    const html = (body) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
    // sitemap: the addresses it lists, as paths.
    if (url.pathname === "/sitemap.xml" && sitemap) return res.writeHead(200, { "Content-Type": "application/xml" }).end(`<urlset>${sitemap.map((at) => `<url><loc>${origin}${at}</loc></url>`).join("")}</urlset>`);
    if (url.pathname === "/") return home ? home(res) : html(APP(true));
    if (url.pathname === "/app/") return html(APP(false));
    if (url.pathname === "/hit/") return html(APP(false, { hit: true }));
    if (url.pathname === "/api/hit") return res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end("{}");
    if (url.pathname === "/app") return res.writeHead(301, { Location: "/app/" }).end();
    const view = url.pathname.startsWith("/api/") ? VIEWS[decodeURIComponent(url.pathname.slice(5))] : null;
    const answer = view && JSON.stringify({ title: view[0], color: `rgb(${view[1].join(",")})` });
    if (view && early) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.flushHeaders();
      setTimeout(() => res.write(" "), Math.min(1_000, delay / 2));
      return setTimeout(() => res.end(answer), delay);
    }
    if (view) return setTimeout(() => res.writeHead(200, { "Content-Type": "application/json" }).end(answer), delay);
    res.writeHead(404).end("not found");
  });
  origin = base;
  return { server, origin };
}

test("a #route in the address and in --page: each view opened, waited for and named after its route", { skip: noBrowser, timeout: 150_000 }, async () => {
  const { server, origin } = await appFixture();
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(`${origin}/app/#/plants`, {
      dir,
      pages: 1,
      sizes: "desktop",
      extra: ["/app/#/plant/Fern", "/app/#/plants", "/app/#/private"],
      timeLimit: 130_000,
    });
    assert.equal(manifest.url, `${origin}/app/#/plants`);
    // Named by the last part of the view's title, not by the view.
    assert.equal(manifest.site, "Acme");
    assert.match(fs.readFileSync(path.join(dir, "SCREENSHOTS.md"), "utf8"), /^# Screenshots of "Acme"\n/);
    assert.deepEqual(
      manifest.pages.map((p) => [p.n, p.slug, p.url, p.heading, p.shots.map((s) => s.file)]),
      [
        [1, "app-plants", `${origin}/app/#/plants`, "Your plants", ["01-app-plants-desktop.png"]],
        [2, "app-plant-fern", `${origin}/app/#/plant/Fern`, "Fern", ["02-app-plant-fern-desktop.png"]],
        [3, "app-login", `${origin}/app/#/login`, "Sign in", ["03-app-login-desktop.png"]],
      ],
    );
    assert.deepEqual(manifest.pages[2].notes, [`opened ${origin}/app/#/private and landed on ${origin}/app/#/login`]);
    assert.ok(manifest.notes.includes(`${origin}/app/#/plants was asked for but not taken: the same page as app-plants.`), manifest.notes.join("\n"));
    // Each picture shows its view, drawn once its data had come.
    for (const [p, view] of [[0, "plants"], [1, "plant/Fern"], [2, "login"]]) {
      const png = readPng(path.join(dir, manifest.pages[p].shots[0].file));
      assert.ok(near(css(png, 2, 800, 400), VIEWS[view][1]), `${view}: ${css(png, 2, 800, 400)}`);
    }
    assert.equal(pngText(fs.readFileSync(path.join(dir, "01-app-plants-desktop.png"))).Source, `${origin}/app/#/plants`);
    assert.match(fs.readFileSync(path.join(dir, "SCREENSHOTS.md"), "utf8"), /## 02 app-plant-fern\n\n- Address: http:\/\/127\.0\.0\.1:\d+\/app\/#\/plant\/Fern/);
  } finally {
    server.close();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

// An app read by its query as well as by its route, on any of its views:
// a --page that is only a route is that view of the address given, query
// and all, and one with a query and a route keeps both. The query was
// dropped without a word, and the view opened on another address.
test("a --page with a #route keeps the query of the address it is a view of, or its own", { skip: noBrowser, timeout: 150_000 }, async () => {
  const seen = [];
  const { server, origin } = await serve((req, res) => {
    seen.push(req.url);
    if (new URL(req.url, "http://x").pathname === "/spa/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Spa | Acme", '<h1 id="h">Spa</h1><p><a href="#/one">One</a></p><script>const say = () => { document.getElementById("h").textContent = location.search + location.hash; }; addEventListener("hashchange", say); say();</script>'));
    res.writeHead(404).end("not found");
  });
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(`${origin}/spa/?mode=a#/one`, { dir, pages: 1, sizes: "desktop", extra: ["#/two", "/spa/?mode=b#/three", "/spa/?mode=c"], timeLimit: 130_000 });
    assert.deepEqual(
      manifest.pages.map((p) => [p.slug, p.url, p.heading]),
      [
        ["spa-one", `${origin}/spa/?mode=a#/one`, "?mode=a#/one"],
        ["spa-two", `${origin}/spa/?mode=a#/two`, "?mode=a#/two"],
        ["spa-three", `${origin}/spa/?mode=b#/three`, "?mode=b#/three"],
        ["spa", `${origin}/spa/`, ""],
      ],
    );
    assert.deepEqual(manifest.notes, []);
    assert.deepEqual([...new Set(seen.filter((at) => at.startsWith("/spa/")))].sort(), ["/spa/", "/spa/?mode=a", "/spa/?mode=b"]);
  } finally {
    server.close();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

// A home page the run chose to open by itself is left out when it cannot be
// taken and the address given is another page or a #route of it: a project
// site's root is often a 404. It stopped the run. What stops a run is the
// address the user gave.
const HOME_LOST = [
  ["the page answered 404", (res) => res.writeHead(404).end("not found")],
  ["a bot check instead of the page", (res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Just a moment...", "<p>Checking your browser.</p>"))],
  [/^could not be opened: net::ERR_[A-Z_]+$/, (res) => res.socket.destroy()],
  ["a file to download instead of a page", (res) => res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="x.bin"' }).end("x")],
];

test("a run starts at the address given when the home page cannot be taken, and says what it answered", { skip: noBrowser, timeout: 280_000 }, async () => {
  const root = tempDir();
  const ROUTE = "a #route, which the tour does not follow: give it as a page";
  try {
    for (const [i, [reason, home]] of HOME_LOST.entries()) {
      const { server, origin } = await appFixture({ delay: 300, home });
      try {
        const dir = path.join(root, `shots-${i}`);
        const { manifest } = await takeShots(`${origin}/app/#/plants`, { dir, pages: 2, sizes: "desktop", timeLimit: 100_000 });
        assert.deepEqual(manifest.pages.map((p) => [p.n, p.slug, p.url, p.kind, p.why, p.heading]), [[1, "app-plants", `${origin}/app/#/plants`, "given", "the address given", "Your plants"]], String(reason));
        assert.ok(fs.existsSync(path.join(dir, "01-app-plants-desktop.png")));
        // Named in the notes with what it answered, and first of the pages
        // left out, then the view's own #route links.
        const [left, ...routes] = manifest.skipped;
        assert.equal(left.url, `${origin}/`);
        assert.match(left.reason, typeof reason === "string" ? new RegExp(`^${reason}$`) : reason);
        assert.deepEqual(manifest.notes, [`The home page, ${origin}/, was left out (${left.reason}), and the run started at the address given.`]);
        assert.deepEqual(routes, ["today", "light", "settings"].map((view) => ({ url: `${origin}/app/#/${view}`, reason: ROUTE })));
      } finally {
        server.close();
      }
    }
    // A deeper page that is the address given, and the pages found on it.
    let rootAsked = 0;
    const { server, origin } = await serve((req, res) => {
      const html = (body) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
      if (req.url === "/") rootAsked++;
      if (req.url === "/deep/") return html(page("Deep | Acme", '<h1>Deep</h1><nav><a href="/">Home</a> <a href="/pricing">Pricing</a></nav><div style="height:1400px"></div>'));
      if (req.url === "/pricing") return html(page("Pricing | Acme", '<h1>Pricing</h1><div style="height:1400px"></div>'));
      res.writeHead(404).end("not found");
    });
    try {
      const { manifest } = await takeShots(`${origin}/deep/`, { dir: path.join(root, "deep"), pages: 3, sizes: "desktop", timeLimit: 100_000 });
      assert.deepEqual(manifest.pages.map((p) => [p.slug, p.kind]), [["deep", "given"], ["pricing", "pricing"]]);
      // A link to the home page that was left out does not open it again.
      assert.deepEqual(manifest.skipped, [{ url: `${origin}/`, reason: "the page answered 404" }]);
      assert.equal(rootAsked, 1);

      // An address given that is the home page still fails, and so does one
      // that cannot be taken either.
      const out = path.join(root, "none");
      await assert.rejects(takeShots(origin, { dir: out, pages: 2, sizes: "desktop", timeLimit: 60_000 }), new RegExp(`^Error: ${origin}/ answered 404, so no screenshots were taken\\.$`));
      await assert.rejects(takeShots(`${origin}/nowhere/#/x`, { dir: out, pages: 2, sizes: "desktop", timeLimit: 60_000 }), new RegExp(`^Error: ${origin}/nowhere/#/x answered 404, so no screenshots were taken\\.$`));
      assert.equal(fs.existsSync(out), false);
    } finally {
      server.close();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A view that draws at once and keeps a request open for as long as the page
// is there, as a long poll does. It was reported as still loading, and with
// --pwa all its captures were left out and no pwa/ folder was written. A
// capture is left out only when the view also still looks unready.
test("a #route view drawn while a request stays open is kept, and its notes say the request was still open", { skip: noBrowser, timeout: 150_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/poll/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Inbox | Acme", '<nav><a href="#/one">One</a></nav><h1>Drawn</h1><script>fetch("/longpoll");</script>'));
    if (req.url === "/longpoll") return;
    res.writeHead(404).end("not found");
  });
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(`${origin}/poll/#/one`, { dir, pages: 1, sizes: "desktop,mobile", pwa: true, timeLimit: 130_000 });
    // The phone's window takes the narrow capture for a manifest too, and
    // its note names both (see others() in shots.js).
    assert.deepEqual(manifest.pages[0].notes, ["a request was still open after 10 s", "mobile and pwa-narrow: a request was still open after 2 s"]);
    assert.deepEqual(manifest.pwa.leftOut, []);
    assert.deepEqual(manifest.pwa.screenshots.map((s) => [s.file, s.label]), [["pwa/screenshots/wide-01.png", "Drawn"], ["pwa/screenshots/narrow-01.png", "Drawn"]]);
    for (const s of manifest.pwa.screenshots) assert.ok(fs.existsSync(path.join(dir, s.file)), s.file);
  } finally {
    server.close();
    server.closeAllConnections();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

// A view that draws late with no request of its own (a timer here, or data
// over a WebSocket) was saved as its loading screen, with no note: only
// requests were waited for. It is waited for while it still shows a loading
// sign, inside the same 10 s, and the note says so when they ran out.
test("a #route view that draws late with no request is waited for while it shows a loading sign", { skip: noBrowser, timeout: 150_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/timed/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Loading", `<nav><a href="#/one">One</a></nav><main id="view"><h1>Loading…</h1></main><script>setTimeout(() => { document.getElementById("view").innerHTML = "<h1>Drawn</h1>"; document.title = "Drawn | Acme"; }, ${Number(url.searchParams.get("ms"))});</script>`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const take = async (ms, name) => (await takeShots(`${origin}/timed/?ms=${ms}#/one`, { dir: path.join(root, name), pages: 1, sizes: "desktop", pwa: true, timeLimit: 130_000 })).manifest;
  try {
    const late = await take(3_500, "late");
    assert.deepEqual([late.pages[0].heading, late.pages[0].title, late.pages[0].notes, late.pwa.leftOut], ["Drawn", "Drawn | Acme", [], []]);
    const never = await take(60_000, "never");
    assert.deepEqual([never.pages[0].heading, never.pages[0].notes], ["Loading…", ["still loading data after 10 s", "pwa-narrow: still loading data after 2 s"]]);
    assert.deepEqual(never.pwa.leftOut, [{ page: 1, form_factor: "wide", reason: "still loading data after 10 s" }, { page: 1, form_factor: "narrow", reason: "still loading data after 2 s" }]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("what counts as a loading sign: a heading or a line that says so, something busy, a progress bar with no value, on the screen", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(50_000);
  const chrome = await launch();
  try {
    const tab = await openTab(chrome, DEVICES.desktop);
    const sign = async (html) => {
      await tab.send("Runtime.evaluate", { expression: `document.body.innerHTML = ${JSON.stringify(html)}` });
      return showsLoadingSign(tab);
    };
    const signs = ["<h1>Loading…</h1>", "<h2>Loading your plants...</h2>", "<p>Loading</p>", "<div><span>Yükleniyor...</span></div>", "<h1>Please wait</h1>", "<h1>Loading <em>…</em></h1>", '<div aria-busy="true">x</div>', '<div role="progressbar" style="width:40px;height:40px"></div>', "<progress></progress>", "<p>Loading.</p>", "<p>Loading, please wait</p>", "<p>Loading… please wait</p>", "<p>One moment please</p>", "<p>Loading your plants…</p>", '<a href="#/x">Loading…</a>', "<table><tr><td>Unit 12</td><td>Loading…</td></tr></table>", '<table><tr><td colspan="2">Loading</td></tr></table>', '<h2><a href="#/loading">Loading…</a></h2>', '<h1>Loading <a href="#/cancel" aria-label="Cancel"></a></h1>'];
    const none = ["<h1>Your plants</h1>", "<p>Loadings</p>", "<p>Loading docks and lorries in Hamburg, the whole of the year</p>", '<div role="progressbar" aria-valuenow="70" style="width:40px;height:40px"></div>', '<progress value="1" max="2"></progress>', '<h1 style="display:none">Loading…</h1>', '<h1 style="opacity:0">Loading…</h1>', '<div aria-busy="true" style="display:none">x</div>', '<p style="position:absolute;top:2000px">Loading</p>', '<div aria-busy="false">x</div>', '<nav><a href="#/loading">Loading states</a></nav>', "<p>Loading docks</p>", '<nav><ul><li><a href="#/loading">Loading</a></li></ul></nav>', "<table><tr><th>Truck</th><th>Status</th></tr><tr><td>Unit 12</td><td>Loading</td></tr></table>", '<div role="row"><div role="cell">Loading</div></div>', '<span style="position:absolute;left:-9999px">Loading…</span>', '<p style="position:absolute;left:4000px">Loading</p>', '<div aria-busy="true" style="position:absolute;left:-9999px">x</div>', '<h2 id="loading"><a href="#/button?id=loading" data-id="loading" class="anchor"><span>Loading</span></a></h2>', '<h2><a href="#/loading">Loading</a></h2>', '<h3 role="heading"><a href="#loading">Please wait</a></h3>'];
    for (const html of signs) assert.equal(await sign(html), true, html);
    for (const html of none) assert.equal(await sign(html), false, html);
    await closeTab(chrome, tab);
  } finally {
    await chrome.close();
  }
});

// An app can put its own name in an h1 in its header bar, and the site's
// name was then taken for the view's and dropped from its title: a view's
// own heading is its first h1 outside the bars around it.
test("a view's own heading is its first h1 outside its menus and bars, and og:title and application-name are read on one line", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(50_000);
  const chrome = await launch();
  try {
    const tab = await openTab(chrome, DEVICES.desktop);
    const headings = async (html) => {
      await tab.send("Runtime.evaluate", { expression: `document.body.innerHTML = ${JSON.stringify(html)}` });
      const info = await readInfo(tab);
      return [info.heading, info.viewHeading];
    };
    assert.deepEqual(await headings("<header><h1>Brightmoss</h1></header><main><h1>Your plants</h1></main>"), ["Brightmoss", "Your plants"]);
    assert.deepEqual(await headings("<header><h1>Brightmoss</h1></header><main><h2>Plants</h2></main>"), ["Brightmoss", ""]);
    assert.deepEqual(await headings('<div role="banner"><h1>Brightmoss</h1></div><h1>Garden</h1>'), ["Brightmoss", "Garden"]);
    assert.deepEqual(await headings("<nav><h1>Menu</h1></nav><aside><h1>Side</h1></aside><footer><h1>Foot</h1></footer>"), ["Menu", ""]);
    assert.deepEqual(await headings("<main><header><h1>In the view</h1></header></main>"), ["In the view", "In the view"]);
    assert.deepEqual(await headings("<h1>Plants</h1>"), ["Plants", "Plants"]);
    // And og:title and application-name, on one line, for a site whose
    // title is too long to name it or names a view on either side.
    await tab.send("Runtime.evaluate", { expression: `document.head.insertAdjacentHTML("beforeend", '<meta property="og:title" content="Bright\\nmoss"><meta name="application-name" content=" Brightmoss ">')` });
    const named = await readInfo(tab);
    assert.deepEqual([named.ogTitle, named.appName], ["Bright moss", "Brightmoss"]);
    await closeTab(chrome, tab);
  } finally {
    await chrome.close();
  }
});

// An app that puts its own name in an h1 in its header: the view's heading
// in manifest.json and SCREENSHOTS.md, and the label of each of its
// captures for --pwa, were the app's name. They are the view's own h1. A
// page that is no view keeps its first h1, as before.
test("a #route view's heading and its labels for --pwa are its own h1, not the app's name in its header", { skip: noBrowser, timeout: 150_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    const html = (body) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
    if (req.url === "/") return html(page("Brightmoss", '<header><h1>Brightmoss</h1></header><main><h1>Plant care</h1><p><a href="/app/">Open the app</a></p></main>'));
    if (req.url === "/app/") return html(page("Brightmoss · Plants", '<header><h1>Brightmoss</h1></header><nav><a href="#/plants">Plants</a></nav><main><h1>Your plants</h1><p>Fern, calathea and the fiddle leaf fig, by the room they stand in.</p></main>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  try {
    const { manifest } = await takeShots(`${origin}/app/#/plants`, { dir: path.join(root, "view"), pages: 1, sizes: "desktop", pwa: true, timeLimit: 100_000 });
    assert.equal(manifest.site, "Brightmoss");
    assert.equal(manifest.pages[0].heading, "Your plants");
    assert.match(fs.readFileSync(path.join(root, "view", "SCREENSHOTS.md"), "utf8"), /^- Main heading: "Your plants"$/m);
    assert.deepEqual(manifest.pwa.screenshots.map((s) => s.label), ["Your plants", "Your plants"]);
    const home = (await takeShots(origin, { dir: path.join(root, "home"), pages: 1, sizes: "desktop", pwa: true, timeLimit: 100_000 })).manifest;
    assert.equal(home.pages[0].heading, "Brightmoss");
    assert.deepEqual(home.pwa.screenshots.map((s) => s.label), ["Brightmoss", "Brightmoss"]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("what counts as a view with nothing drawn: outside its menus and bars, no heading, no picture 100 px each way or more and fewer than 20 characters", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(50_000);
  const chrome = await launch();
  const words = "Three short sentences of a view's own words.";
  const menu = `<nav>${"<a href='#/x'>A link in the menu</a> ".repeat(4)}</nav>`;
  try {
    const tab = await openTab(chrome, DEVICES.desktop);
    const empty = async (html) => {
      await tab.send("Runtime.evaluate", { expression: `document.body.innerHTML = ${JSON.stringify(html)}` });
      return looksEmpty(tab);
    };
    const bare = [
      "",
      "<main></main>",
      `${menu}<main><div style="width:60px;height:60px;border:6px solid #ccc"></div></main>`,
      `<header><h1>Acme</h1>${menu}<p>Signed in as somebody with a long name</p></header><main><div></div></main>`,
      `<aside>${words}</aside><footer>${words}</footer><main><p>Just a second</p></main>`,
      `${menu}<main><img width="64" height="64" alt=""></main>`,
      `<h1 style="display:none">Hidden</h1><main></main>`,
      `<h1 style="position:absolute;left:-9999px">Parked</h1><main></main>`,
      `<main><img width="400" height="300" alt="" style="visibility:hidden"></main>`,
      `${menu}<main><svg width="96" height="96"><circle cx="48" cy="48" r="40" fill="none" stroke="#ccc" stroke-width="8"/></svg></main>`,
      `${menu}<main><img width="600" height="60" alt=""></main>`,
      // Nine characters of Japanese, "a moment, please": eighteen letters.
      "<main><p>少々お待ちください</p></main>",
    ];
    const drawn = [
      "<h1>Plants</h1>",
      `${menu}<main><h2>Plants</h2></main>`,
      '<div role="heading" aria-level="1">Plants</div>',
      `<main><p>${words}</p></main>`,
      `${menu}<p>${words}</p>`,
      '<main><header><h1>In the view</h1></header></main>',
      '<main><canvas width="800" height="500"></canvas></main>',
      '<main><img width="400" height="300" alt=""></main>',
      '<main><iframe width="400" height="300"></iframe></main>',
      // A menu that is not drawn takes nothing off the view's words.
      `<nav style="display:none">${"A link in a closed menu ".repeat(8)}</nav><main><p>${words}</p></main>`,
      // A gallery of thumbnails, a banner, and a sentence in Japanese: these
      // were taken for a view with nothing drawn, and a long poll cost them
      // their captures for --pwa.
      `${menu}<main>${'<img width="150" height="150" alt="">'.repeat(24)}</main>`,
      `${menu}<main><img width="1000" height="180" alt=""></main>`,
      "<main><p>これは短い説明文です。よろしく</p></main>",
    ];
    for (const html of bare) assert.equal(await empty(html), true, html);
    for (const html of drawn) assert.equal(await empty(html), false, html);
    await closeTab(chrome, tab);
  } finally {
    await chrome.close();
  }
});

// Views whose data has not come by the end of their wait, served to the two
// tests below. A blank view, one that shows a spinner beside a link and one
// with a fixed box that says Loading all went into
// pwa/manifest-screenshots.json with the note that a request was still
// open: nothing showed a sign when the capture was taken, the box because
// the clean-up had hidden it.
const LATE = '<script>fetch("/longpoll").then(() => document.body.append("came"));</script>';
const CLEANED_UP = (act) => `<script>new MutationObserver(() => { if (document.getElementById("easyscreenshotkit-hide")) { ${act} } }).observe(document.head, { childList: true });</script>`;
const UNREADY = {
  "/blank/": `<main></main>${LATE}`,
  "/spin/": `<div id="onetrust-banner-sdk">We use cookies to give you the best experience of this site.</div><nav><a href="#/one">One</a></nav><main><div style="width:60px;height:60px;border:6px solid #ccc"></div></main>${LATE}`,
  "/box/": `<div style="position:fixed;left:40%;top:40%;width:300px;height:120px;background:#fff"><span>Loading…</span></div><nav><a href="#/one">One</a></nav><main><h1>Plants</h1><p>The plants of the house, by the room they stand in.</p></main>${LATE}`,
  // The same sign in a box the clean-up hides by a chat tool's id.
  "/box-known/": `<div id="chat-widget-container"><span>Loading…</span></div><nav><a href="#/one">One</a></nav><main><h1>Plants</h1><p>The plants of the house, by the room they stand in.</p></main>${LATE}`,
  // Its sign goes by itself, the moment the clean-up starts.
  "/drew/": `<nav><a href="#/one">One</a></nav><h1 id="h">Loading…</h1>${CLEANED_UP('document.getElementById("h").textContent = "Drawn";')}`,
  // The same, with a chat box the clean-up hides, which shows no sign: it
  // counted as a sign hidden, and the view lost its captures.
  "/drew-chat/": `<div id="chat" style="position:fixed;right:20px;bottom:20px;width:300px;height:200px;background:rgb(255,0,0)">Chat with us</div><nav><a href="#/one">One</a></nav><h1 id="h">Loading…</h1>${CLEANED_UP('document.getElementById("h").textContent = "Drawn";')}`,
  // It goes to another route as the clean-up starts, one that never gets its data.
  "/moved/": `<nav><a href="#/one">One</a></nav><main id="view"><h1>One</h1></main>${CLEANED_UP('if (location.hash !== "#/two") { location.hash = "#/two"; document.getElementById("view").innerHTML = "<h1>Loading…</h1>"; fetch("/longpoll"); }')}`,
  // It goes to another route as the first clean-up hides its chat box, and
  // that route says Loading… until the second clean-up begins, then draws,
  // with no request out: the box hidden before the move is no sign hidden.
  "/moved-sign/": `<div id="chat" style="position:fixed;right:20px;bottom:20px;width:300px;height:200px;background:rgb(255,0,0)">Chat with us</div><nav><a href="#/one">One</a></nav><main id="view"><h1>One</h1></main><script>
    const view = document.getElementById("view");
    if (location.hash === "#/two") view.innerHTML = "<h1>Two is drawn</h1>";
    new MutationObserver(() => { if (location.hash !== "#/two") { location.hash = "#/two"; view.innerHTML = "<h1>Loading…</h1>"; } }).observe(document.getElementById("chat"), { attributes: true });
    let cleanups = 0;
    new MutationObserver(() => { if (document.getElementById("easyscreenshotkit-hide") && ++cleanups === 2) view.innerHTML = "<h1>Two is drawn</h1>"; }).observe(document.head, { childList: true });
  </script>`,
  // A heading of one word, but no link, no picture and nothing below the first screen.
  "/words/": `<main><h1>Plants</h1></main>${LATE}`,
  // Words enough to read under it, the same from the start on.
  "/said/": `<main><h1>Plants</h1><p>The plants of the house, by the room they stand in.</p></main>${LATE}`,
  // The one word, with a link that comes as the clean-up starts.
  "/link/": `<main id="view"><h1>Plants</h1></main>${LATE}${CLEANED_UP('if (!document.querySelector("a")) document.getElementById("view").insertAdjacentHTML("beforeend", \'<a href="#/two">Two</a>\');')}`,
};

async function unreadyFixture() {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/longpoll") return;
    if (UNREADY[req.url]) return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("View | Acme", UNREADY[req.url]));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  return {
    origin,
    take: async (name, options = {}) => (await takeShots(`${origin}/${name}/#/one`, { dir: path.join(root, name), pages: 1, sizes: "desktop", pwa: true, timeLimit: 130_000, ...options })).manifest,
    done: () => {
      server.close();
      server.closeAllConnections();
      fs.rmSync(root, { recursive: true, force: true });
    },
    folder: (name) => path.join(root, name),
  };
}

const UNREADY_LEFT_OUT = [
  { page: 1, form_factor: "wide", reason: "still loading data after 10 s" },
  { page: 1, form_factor: "narrow", reason: "still loading data after 2 s" },
];

test("a #route view still waiting for its data is left out for --pwa when it is blank, shows only a spinner or a sign the clean-up hides", { skip: noBrowser, timeout: 280_000 }, async () => {
  const { take, done, folder } = await unreadyFixture();
  try {
    const blank = await take("blank");
    assert.deepEqual(blank.pages[0].notes, ["still showed a loading screen after 20 s", "still loading data after 10 s", "pwa-narrow: still showed a loading screen after 20 s", "pwa-narrow: still loading data after 2 s"]);
    assert.deepEqual([blank.pwa.file, blank.pwa.leftOut], ["", UNREADY_LEFT_OUT]);
    const spin = await take("spin");
    assert.deepEqual([spin.pages[0].hidden, spin.pages[0].notes], [1, ["still loading data after 10 s", "pwa-narrow: still loading data after 2 s"]]);
    assert.deepEqual([spin.pwa.file, spin.pwa.leftOut], ["", UNREADY_LEFT_OUT]);
    for (const name of ["box", "box-known"]) {
      const box = await take(name);
      assert.deepEqual([box.pages[0].hidden, box.pages[0].heading, box.pages[0].notes], [1, "Plants", ["still loading data after 10 s", "pwa-narrow: still loading data after 2 s"]], name);
      assert.deepEqual([box.pwa.file, box.pwa.leftOut], ["", UNREADY_LEFT_OUT], name);
      assert.equal(fs.existsSync(path.join(folder(name), "pwa")), false, name);
    }
  } finally {
    done();
  }
});

// A sign that went by itself after the wait means the view has drawn. A view
// that went to another route is judged by what that route shows, and a box
// the clean-up hid before it went there is no sign hidden. In a run short
// of time, a view the wait for a page's content has not seen drawn counts
// as not ready while a request is out, and as drawn once a link has come, or
// where it has words enough to read.
test("a #route view whose sign has gone is kept, one that moved on is judged by the route it went to, and one short of time by what it has drawn", { skip: noBrowser, timeout: 280_000 }, async () => {
  const { origin, take, done } = await unreadyFixture();
  try {
    const drew = await take("drew");
    assert.deepEqual([drew.pages[0].hidden, drew.pages[0].notes, drew.pwa.leftOut, drew.pwa.screenshots.map((s) => s.label)], [0, [], [], ["Drawn", "Drawn"]]);
    const chat = await take("drew-chat");
    assert.deepEqual([chat.pages[0].hidden, chat.pages[0].notes, chat.pwa.leftOut, chat.pwa.screenshots.map((s) => s.label)], [1, [], [], ["Drawn", "Drawn"]]);
    const moved = await take("moved");
    assert.deepEqual(moved.pages[0].notes, ["still loading data after 10 s", `opened ${origin}/moved/#/one and landed on ${origin}/moved/#/two`]);
    assert.deepEqual(moved.pwa.leftOut, [UNREADY_LEFT_OUT[0]]);
    const signGone = await take("moved-sign");
    assert.deepEqual(
      [signGone.pages[0].hidden, signGone.pages[0].heading, signGone.pages[0].notes, signGone.pwa.leftOut],
      [1, "Two is drawn", [`opened ${origin}/moved-sign/#/one and landed on ${origin}/moved-sign/#/two`], []],
    );
    const words = await take("words", { timeLimit: 40_000 });
    assert.deepEqual(words.pages[0].notes.slice(0, 2), ["still loading data after 10 s", "taken while it still showed a loading screen: time ran short; give more with --timeout"]);
    // Its phone's window for --pwa is taken too while the run's time allows
    // it, a run given 40 s keeping 9 s for a window, and is left out as the
    // first one is, for its data: still loading it after its 2 s, or, on a
    // machine too busy for the run's time, taken before it had come, as
    // time ran short. Judged by the reason alone, the test failed in a
    // container on a busy machine, where the run's time ran short first.
    assert.deepEqual(words.pwa.leftOut[0], UNREADY_LEFT_OUT[0]);
    const forData = [UNREADY_LEFT_OUT[1].reason, "taken before its data had come: time ran short; give more with --timeout"];
    assert.ok(words.pwa.leftOut.slice(1).every((item) => item.form_factor === "narrow" && forData.includes(item.reason)), JSON.stringify(words.pwa.leftOut));
    assert.deepEqual(words.pwa.screenshots, []);
    for (const name of ["link", "said"]) {
      const drawn = await take(name, { timeLimit: 40_000 });
      assert.deepEqual(drawn.pages[0].notes.slice(0, 1), ["a request was still open after 10 s"], name);
      assert.deepEqual(drawn.pwa.leftOut, [], name);
    }
  } finally {
    done();
  }
});

// An app that goes to another route of its own a little after the wait for
// its data, as one whose sign-in check answers late does: it was reported
// and named by the route asked for. The address is read again just before
// the first capture, and the view it went to is waited for.
test("an app that goes to another route after the wait is named by that route, and that view is waited for", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/moves/") {
      return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
        page(
          "Moves | Acme",
          `<nav><a href="#/one">One</a></nav><main id="view"><h1>Loading…</h1></main><script>
            const view = document.getElementById("view");
            async function go() {
              const route = location.hash.slice(2);
              view.innerHTML = "<h1>Loading…</h1>";
              await (await fetch("/api/" + route)).json();
              if (location.hash.slice(2) === route) view.innerHTML = "<h1>View " + route + "</h1>";
            }
            addEventListener("hashchange", go);
            go();
            setTimeout(() => { location.hash = "#/login"; }, 1200);
          </script>`,
        ),
      );
    }
    if (req.url === "/api/one") return res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
    if (req.url === "/api/login") return setTimeout(() => res.writeHead(200, { "Content-Type": "application/json" }).end("{}"), 4_000);
    res.writeHead(404).end("not found");
  });
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(`${origin}/moves/#/one`, { dir, pages: 1, sizes: "desktop", timeLimit: 100_000 });
    assert.deepEqual(
      manifest.pages.map((p) => [p.slug, p.url, p.heading, p.notes, p.shots.map((s) => s.file)]),
      [["moves-login", `${origin}/moves/#/login`, "View login", [`opened ${origin}/moves/#/one and landed on ${origin}/moves/#/login`], ["01-moves-login-desktop.png"]]],
    );
  } finally {
    server.close();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

// The clean-up ran again for the route the app went to, and its result took
// the place of the first one's: the boxes the first one had hidden were not
// counted, and "scroll unlocked" was lost. Here the app goes to its other
// route as the first clean-up hides its box.
test("what the clean-up did before an app went to another route still counts", { skip: noBrowser, timeout: 120_000 }, async () => {
  const moves = '<script>new MutationObserver(() => { location.hash = "#/two"; }).observe(document.getElementById("box"), { attributes: true });</script>';
  const VIEWS = {
    "/bubble/": `<div id="box" style="position:fixed;right:20px;bottom:20px;width:300px;height:300px;background:rgb(255,0,0)">Chat with us</div><nav><a href="#/one">One</a></nav><h1>View</h1>${moves}`,
    "/dialog/": `<div id="box" style="position:fixed;inset:0;background:rgb(255,0,0)">Sign up to our letter</div><nav><a href="#/one">One</a></nav><h1>View</h1><div style="height:1400px"></div>${moves}`,
  };
  const { server, origin } = await serve((req, res) => {
    if (VIEWS[req.url]) return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("View | Acme", VIEWS[req.url], { style: "html,body{overflow:hidden}" }));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const take = async (name) => (await takeShots(`${origin}/${name}/#/one`, { dir: path.join(root, name), pages: 1, sizes: "desktop", timeLimit: 100_000 })).manifest.pages[0];
  try {
    const bubble = await take("bubble");
    assert.deepEqual([bubble.url, bubble.hidden, bubble.notes], [`${origin}/bubble/#/two`, 1, [`opened ${origin}/bubble/#/one and landed on ${origin}/bubble/#/two`]]);
    const png = readPng(path.join(root, "bubble", bubble.shots[0].file));
    assert.ok(!near(css(png, 2, 1400, 700), [255, 0, 0]), "the box is hidden");
    const dialog = await take("dialog");
    assert.deepEqual([dialog.url, dialog.hidden, dialog.notes], [`${origin}/dialog/#/two`, 1, [`opened ${origin}/dialog/#/one and landed on ${origin}/dialog/#/two`, "scroll unlocked"]]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A dialog held the tab until someone answered it, and nothing did: the run
// failed some way into its time limit with a message that said nothing of it.
test("a page that opens a dialog while it loads is taken", { skip: noBrowser, timeout: 100_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Dialogs | Acme", '<h1 id="h">Before</h1><p><a href="/x">x</a></p><script>alert("hello"); confirm("sure?"); prompt("your name?"); document.getElementById("h").textContent = "After the dialogs";</script>'));
    res.writeHead(404).end("not found");
  });
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(origin, { dir, pages: 1, sizes: "desktop", timeLimit: 60_000 });
    assert.equal(manifest.pages[0].heading, "After the dialogs");
  } finally {
    server.close();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

// A run given little time (--timeout 30, the least the command takes)
// still waits for a view's data, up to 10 s, as long as that leaves its
// first screenshot the time it needs, and says so when the time ran short
// first. No note tells of a wait that did not happen. A page whose app
// script did not load gets no advice to give more time, as more time
// cannot bring it (see waitNotes() in shots.js): one on
// update.googleapis.com, where the kit opens nothing, and one on a port
// Chrome refuses to send to, which fail inside the browser.
test("a short run waits for a #route view's data while its screenshots allow, and says when the time ran short", { skip: noBrowser, timeout: 240_000 }, async () => {
  const slow = await appFixture({ delay: 8_000 });
  const slower = await appFixture({ delay: 12_000 });
  const bare = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end('<!doctype html><html lang="en"><title>Bare</title><body><div id="app">Loading</div></body></html>'));
  const app = (src) => serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><title>Bare</title><body><div id="app">Loading</div><script src="${src}"></script></body></html>`));
  const kept = await app("https://update.googleapis.com/app.js");
  const unsafe = await app("http://127.0.0.1:9/app.js");
  const root = tempDir();
  const take = async (url, name, timeLimit) => (await takeShots(url, { dir: path.join(root, name), pages: 1, sizes: "desktop", timeLimit })).manifest.pages.map((p) => [p.heading, p.notes, p.shots.length]);
  try {
    assert.deepEqual(await take(`${slow.origin}/app/#/plants`, "slow", 30_000), [["Your plants", [], 1]]);
    assert.deepEqual(await take(`${slower.origin}/app/#/plants`, "slower", 20_000), [["Loading…", ["taken before its data had come: time ran short; give more with --timeout"], 1]]);
    assert.deepEqual(await take(bare.origin, "bare", 30_000), [["", ["taken while it still showed a loading screen: time ran short; give more with --timeout"], 1]]);
    for (const [site, name, script] of [[kept, "kept", "https://update.googleapis.com/app.js"], [unsafe, "unsafe", "http://127.0.0.1:9/app.js"]]) {
      const [[heading, notes, shots]] = await take(site.origin, name, 30_000);
      assert.deepEqual([heading, notes[0], shots], ["", "taken while it still showed a loading screen", 1], `${name}: ${notes.join(" | ")}`);
      assert.ok(notes.some((note) => note.includes(`its script ${script} did not load`)), `${name}: ${notes.join(" | ")}`);
    }
  } finally {
    for (const { server } of [slow, slower, bare, kept, unsafe]) server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// An address copied from the browser after a sign-in can end in what the
// sign-in left there, and a --page in an anchor. Kept, the first would open
// the app on a view that is not there (Loading… for good, here) and be
// written into every file; each is left out, with a note that names the
// anchor and not the rest.
test("a fragment that is no #route is left out of the address and of --page, with a note", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await appFixture({ delay: 300 });
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(`${origin}/app/#sid=SECRET&next=%2F`, { dir, pages: 1, sizes: "desktop", extra: ["#light-check", "/app/#/plants"], timeLimit: 100_000 });
    assert.equal(manifest.url, `${origin}/app/`);
    assert.deepEqual(
      manifest.pages.map((p) => [p.slug, p.url, p.heading]),
      [
        ["app", `${origin}/app/`, "Today"],
        ["app-plants", `${origin}/app/#/plants`, "Your plants"],
      ],
    );
    assert.deepEqual(manifest.notes, [
      "The address given ends in a fragment, which is no #route (#/ or #!): it was left out, and the page opens at its top.",
      "--page /app/ ends in #light-check, which is no #route (#/ or #!): it was left out, and the page opens at its top.",
      `${origin}/app/ was asked for but not taken: the same page as app.`,
    ]);
    for (const name of fs.readdirSync(dir)) assert.ok(!fs.readFileSync(path.join(dir, name)).includes("SECRET"), name);
  } finally {
    server.close();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

// What the browser says of each request, played to the network wait by
// hand. A request is done once the browser says it ended. Chrome never
// says so of a fetch sent with keepalive, so one whose whole answer came
// by its Content-Length is done too, and one that is not a GET once some
// of its answer came and nothing more for half a second. A GET with no
// length is waited for to its end, whatever came first: its headers, or
// the first part of its data.
test("the network wait: a request is done once it ends or its whole answer came, and a GET whose headers came first is waited for", async () => {
  const listeners = {};
  const cdp = { on: (method, fn) => (listeners[method] = listeners[method] || []).push(fn), send: async () => ({}) };
  const emit = (method, params) => (listeners[method] || []).forEach((fn) => fn(params));
  const sent = (requestId, method, type = "Fetch") => emit("Network.requestWillBeSent", { requestId, type, request: { method } });
  const answer = (requestId, headers = {}, status = 200) => emit("Network.responseReceived", { requestId, response: { status, headers } });
  const data = (requestId, encodedDataLength) => emit("Network.dataReceived", { requestId, dataLength: encodedDataLength, encodedDataLength });
  await watchRequests(cdp);
  // A view's data: its headers come at once, and a first part of its body;
  // another's headers only.
  sent("data", "GET");
  answer("data", { "Content-Type": "application/json" });
  data("data", 1);
  sent("more", "GET");
  answer("more", { "Content-Type": "application/json" });
  // Hits sent with keepalive, which never end: a POST with no length, a
  // GET with one, and a song, which is never waited for.
  sent("post-hit", "POST");
  answer("post-hit");
  data("post-hit", 17);
  sent("get-hit", "GET");
  answer("get-hit", { "content-length": "43" });
  data("get-hit", 43);
  sent("song", "GET", "Media");
  sent("empty", "POST");
  answer("empty", {}, 204);
  await sleep(700);
  assert.equal(networkQuiet(cdp), false, "the data's GETs have not ended");
  data("data", 200);
  emit("Network.loadingFinished", { requestId: "more" });
  await sleep(700);
  assert.equal(networkQuiet(cdp), false, "nor has the first now, with no data for half a second");
  emit("Network.loadingFinished", { requestId: "data" });
  assert.equal(networkQuiet(cdp), false, "half a second after the last request");
  await sleep(600);
  assert.equal(networkQuiet(cdp), true, "the data ended, and every hit is done");
  // A GET whose length says more is to come is waited for.
  sent("part", "GET", "XHR");
  answer("part", { "Content-Length": "1000" });
  data("part", 600);
  await sleep(700);
  assert.equal(networkQuiet(cdp), false, "400 bytes of it are still to come");
  data("part", 400);
  await sleep(600);
  assert.equal(networkQuiet(cdp), true);
  // A POST that has had no answer yet is waited for.
  sent("query", "POST");
  answer("query");
  await sleep(700);
  assert.equal(networkQuiet(cdp), false, "a POST with headers only");
  emit("Network.loadingFailed", { requestId: "query" });
  await sleep(600);
  assert.equal(networkQuiet(cdp), true);
  // A stream's data, an EventSource's messages or a video's, comes and
  // comes: it never keeps the page busy.
  sent("events", "GET", "EventSource");
  sent("film", "GET", "Media");
  answer("events");
  answer("film", { "Content-Length": "9000000" });
  for (let i = 0; i < 5; i++) {
    data("events", 40);
    data("film", 65536);
    await sleep(150);
  }
  assert.equal(networkQuiet(cdp), true, "an EventSource and a video still sending");
});

// Judged by the work, not by the clock: held for the whole wait, 10 s in a
// view's first window and 2 s in its others, each view noted that a request
// was still open, "a request was still open after 10 s" and "mobile: a
// request was still open after 2 s", and its notes are empty with the hit
// as without it. A time of its own, 22 s, failed this test on a busy
// machine, where the views took 20 to 26 s with the hit and without it
// alike, and so did the time of the same views without the hit and 6 s
// more: in a container held to 2 cores one take with the hit took 11 s
// longer than the one without it, no view held.
test("a view that sends a hit with keepalive is not held for the whole wait", { skip: noBrowser, timeout: 240_000 }, async () => {
  const { server, origin } = await appFixture({ delay: 300 });
  const root = tempDir();
  const take = async (at, folder) => {
    const { manifest } = await takeShots(`${origin}${at}`, { dir: path.join(root, folder), pages: 1, sizes: "desktop,mobile", extra: ["#/light"], timeLimit: 100_000 });
    return manifest.pages.map((p) => [p.slug, p.heading, p.notes]);
  };
  try {
    assert.deepEqual(await take("/app/#/plants", "plain"), [
      ["app-plants", "Your plants", []],
      ["app-light", "Light check", []],
    ]);
    assert.deepEqual(await take("/hit/#/plants", "hit"), [
      ["hit-plants", "Your plants", []],
      ["hit-light", "Light check", []],
    ]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a view whose data sends its headers first and its body seconds later is taken once the body came", { skip: noBrowser, timeout: 120_000 }, async () => {
  // Held 1.5 s after its headers came, or after its first byte, each view
  // was taken while it still said "Loading…".
  const { server, origin } = await appFixture({ delay: 4_000, early: true });
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(`${origin}/hit/#/plants`, { dir, pages: 1, sizes: "desktop", extra: ["#/light"], timeLimit: 100_000 });
    assert.deepEqual(
      manifest.pages.map((p) => [p.slug, p.heading, p.notes]),
      [
        ["hit-plants", "Your plants", []],
        ["hit-light", "Light check", []],
      ],
    );
    for (const [p, view] of [[0, "plants"], [1, "light"]]) {
      const png = readPng(path.join(dir, manifest.pages[p].shots[0].file));
      assert.ok(near(css(png, 2, 800, 400), VIEWS[view][1]), `${view}: ${css(png, 2, 800, 400)}`);
    }
  } finally {
    server.close();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

// A view's other windows: another size, the dark theme, a capture for a web
// app manifest. Chrome sends a second request for the same address only
// once the answer to the first has begun to come, so with data that takes
// 8 s, two windows of the view at once had the second one's after 16 s,
// past the 10 s wait and past the moment it was taken: it showed its
// loading screen, with no note. Each is taken once its data has come. A
// view whose data takes longer than any window waits says so for each
// window, by its sizes, and its captures for a manifest are left out of it,
// not labelled "Loading…".
test("each window of a #route view waits for its data, and one taken before it came says so", { skip: noBrowser, timeout: 280_000 }, async () => {
  const slow = await appFixture({ delay: 8_000 });
  const never = await appFixture({ delay: 30_000 });
  const root = tempDir();
  const plants = VIEWS.plants[1];
  const headingsOf = (manifest) => manifest.pages[0].shots.filter((s) => !s.full).map((s) => [s.file, s.headings.map((h) => h.text)]);
  try {
    const phones = (await takeShots(`${slow.origin}/app/#/plants`, { dir: path.join(root, "phones"), pages: 1, sizes: "iphone,mobile", pwa: true, timeLimit: 200_000 })).manifest;
    assert.deepEqual(phones.pages[0].notes, []);
    assert.deepEqual(headingsOf(phones), [
      ["01-app-plants-iphone.png", ["Your plants"]],
      ["01-app-plants-mobile.png", ["Your plants"]],
    ]);
    assert.deepEqual(phones.pwa.screenshots.map((s) => [s.file, s.label]), [
      ["pwa/screenshots/wide-01.png", "Your plants"],
      ["pwa/screenshots/narrow-01.png", "Your plants"],
    ]);

    const both = (await takeShots(`${slow.origin}/app/#/plants`, { dir: path.join(root, "both"), pages: 1, sizes: "mobile,full", theme: "both", timeLimit: 200_000 })).manifest;
    assert.deepEqual(both.pages[0].notes, []);
    assert.deepEqual(headingsOf(both), [
      ["01-app-plants-mobile.png", ["Your plants"]],
      ["01-app-plants-mobile-dark.png", ["Your plants"]],
    ]);
    for (const file of ["01-app-plants-full.png", "01-app-plants-full-dark.png"]) {
      const png = readPng(path.join(root, "both", file));
      assert.ok(near(png.pixel(800, 400), plants), `${file}: ${png.pixel(800, 400)}`);
    }

    const late = (await takeShots(`${never.origin}/app/#/plants`, { dir: path.join(root, "late"), pages: 1, sizes: "desktop,mobile", pwa: true, timeLimit: 200_000 })).manifest;
    assert.deepEqual(late.pages[0].notes, ["still loading data after 10 s", "mobile and pwa-narrow: still loading data after 2 s"]);
    assert.equal(late.pwa.file, "");
    // No word of screenshots in pwa/ that are not there.
    assert.equal(late.pwa.note, "The home page links no web app manifest, so Chrome does not offer to install the site yet.");
    assert.deepEqual(late.pwa.leftOut, [
      { page: 1, form_factor: "wide", reason: "still loading data after 10 s" },
      { page: 1, form_factor: "narrow", reason: "still loading data after 2 s" },
    ]);
    assert.equal(fs.existsSync(path.join(root, "late", "pwa")), false);
  } finally {
    for (const { server } of [slow, never]) {
      server.close();
      server.closeAllConnections();
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Two views of an app that each ask one address for their data before
// they draw, as an app that loads the signed-in user on every view does.
// Taken as the address and a --page, the first view's phone window was
// taken while the second view's first window loaded: one of them waited
// for the other's answer before its own went out, past the 10 s wait, and
// showed "Loading…". Each window now loads alone.
const SHARED = page(
  "Shared | Acme",
  `<nav><a href="#/a">A</a> <a href="#/b">B</a></nav><main id="view"><h1>Loading…</h1></main>
  <script>
    async function go() {
      const name = (location.hash.slice(2) || "a").split("/")[0];
      document.getElementById("view").innerHTML = "<h1>Loading…</h1>";
      await (await fetch("/api/me")).json();
      document.getElementById("view").innerHTML = "<h1>View " + name.toUpperCase() + "</h1><div style='height:1200px'></div>";
    }
    addEventListener("hashchange", go);
    go();
  </script>`,
);

test("the views of an app that ask one address for their data are each taken once it has come, in every window", { skip: noBrowser, timeout: 200_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/shared/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(SHARED);
    if (req.url === "/api/me") return setTimeout(() => res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end("{}"), 7_000);
    res.writeHead(404).end("not found");
  });
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(`${origin}/shared/#/a`, { dir, pages: 1, sizes: "desktop,mobile", extra: ["#/b"], timeLimit: 180_000 });
    assert.deepEqual(
      manifest.pages.map((p) => [p.slug, p.notes, p.shots.map((s) => [s.file, s.headings.map((h) => h.text)])]),
      [
        ["shared-a", [], [["01-shared-a-desktop.png", ["View A"]], ["01-shared-a-mobile.png", ["View A"]]]],
        ["shared-b", [], [["02-shared-b-desktop.png", ["View B"]], ["02-shared-b-mobile.png", ["View B"]]]],
      ],
    );
  } finally {
    server.close();
    server.closeAllConnections();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

test("an app at the site's root: the home page is home whatever route it opens on, and the #route links are listed", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await appFixture({ delay: 1_500 });
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(origin, { dir, pages: 3, sizes: "desktop", extra: ["#/plants"], timeLimit: 100_000 });
    assert.deepEqual(
      manifest.pages.map((p) => [p.slug, p.url, p.heading, p.notes]),
      [
        ["home", `${origin}/#/dashboard`, "Dashboard", []],
        ["home-plants", `${origin}/#/plants`, "Your plants", []],
      ],
    );
    assert.equal(manifest.pages[0].shots[0].file, "01-home-desktop.png");
    // The views the tour does not open, with the reason; the one taken is
    // not among them.
    assert.deepEqual(
      manifest.skipped.map((s) => [s.url, s.reason]),
      ["today", "light", "settings"].map((view) => [`${origin}/#/${view}`, "a #route, which the tour does not follow: give it as a page"]),
    );
  } finally {
    server.close();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

test("the #route links of the address given are listed with the pages left out, after the home page's, whatever the tour took", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await appFixture({ delay: 300 });
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(`${origin}/app/`, { dir, pages: 2, sizes: "desktop", timeLimit: 100_000 });
    assert.deepEqual(
      manifest.pages.map((p) => [p.slug, p.url]),
      [
        ["home", `${origin}/#/dashboard`],
        ["app", `${origin}/app/`],
      ],
    );
    const ROUTE = "a #route, which the tour does not follow: give it as a page";
    assert.deepEqual(
      manifest.skipped.map((s) => [s.url.slice(origin.length), s.reason]),
      ["/#/today", "/#/plants", "/#/light", "/#/settings", "/app/#/today", "/app/#/plants", "/app/#/light", "/app/#/settings"].map((view) => [view, ROUTE]),
    );
    assert.match(fs.readFileSync(path.join(dir, "SCREENSHOTS.md"), "utf8"), /- http:\/\/127\.0\.0\.1:\d+\/app\/#\/plants: a #route, which the tour does not follow: give it as a page/);
  } finally {
    server.close();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

// A sitemap can list views of an app by #route, as sites made for the old
// AJAX crawling scheme list their #! addresses: the tour does not follow
// those either, and they are listed after the links on its pages, each
// view once.
test("the #routes a site's sitemap lists are listed with the pages left out too", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await appFixture({ delay: 300, sitemap: ["/", "/app/#/x", "/app/#!/inbox", "/app/#/plants"] });
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(`${origin}/app/`, { dir, pages: 2, sizes: "desktop", timeLimit: 100_000 });
    assert.deepEqual(manifest.pages.map((p) => p.url.slice(origin.length)), ["/#/dashboard", "/app/"]);
    const ROUTE = "a #route, which the tour does not follow: give it as a page";
    assert.deepEqual(
      manifest.skipped.map((s) => [s.url.slice(origin.length), s.reason]),
      ["/#/today", "/#/plants", "/#/light", "/#/settings", "/app/#/today", "/app/#/plants", "/app/#/light", "/app/#/settings", "/app/#/x", "/app/#!/inbox"].map((view) => [view, ROUTE]),
    );
  } finally {
    server.close();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

test("opening another #route of the page already open does not wait for a load that never comes", { skip: noBrowser, timeout: 60_000 }, async () => {
  const { server, origin } = await appFixture({ delay: 100 });
  // Enough time left for the 20 s a load is waited for.
  setTimeLimit(120_000);
  const chrome = await launch({ guard: await guardFor(`${origin}/`) });
  try {
    const tab = await openTab(chrome, DEVICES.desktop);
    await navigate(tab, `${origin}/app/#/today`);
    const started = Date.now();
    const nav = await navigate(tab, `${origin}/app/#/plants`);
    // The try took 25 ms here (a load of about 20), where the load it does not
    // wait for would hold it the page's whole time: 3 s holds on a machine a
    // hundred times slower.
    assert.ok(Date.now() - started < 3_000, `took ${Date.now() - started} ms`);
    assert.equal(nav.url, `${origin}/app/#/plants`);
    await closeTab(chrome, tab);
  } finally {
    await chrome.close();
    server.close();
  }
});

test("a demo's link to a #route is to that view, and its link to a page goes before a link to a view of it", { skip: noBrowser, timeout: 60_000 }, async () => {
  const { server, origin } = await appFixture({ delay: 100 });
  setTimeLimit(120_000);
  const chrome = await launch({ guard: await guardFor(`${origin}/`) });
  try {
    const tab = await openTab(chrome, DEVICES.desktop);
    await navigate(tab, `${origin}/app/#/today`);
    const find = async (href) => (await tab.send("Runtime.evaluate", { expression: `${LOCATE}(${JSON.stringify({ href })})`, returnByValue: true })).result.value;
    assert.equal((await find(`${origin}/app/#/plants`)).text, "Plants");
    assert.equal((await find(`${origin}/app/#/light/`)).text, "Light");
    assert.equal((await find(`${origin}/app/`)).text, "App home");
    assert.equal(await find(`${origin}/app/#/nowhere`), null);
    await closeTab(chrome, tab);
  } finally {
    await chrome.close();
    server.close();
  }
});
