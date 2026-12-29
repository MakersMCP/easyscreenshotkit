"use strict";

// What a run opens, in a real headless browser (skipped when none is
// installed) and with stand-ins for one: the hosts and ports of a site's
// links it takes, a browser that would preload pages or look up names by
// itself, pages that move on as they load, the programs of the machine and
// the temp folder the browser starts with, and a page's versions in other
// languages and a manifest at an address the run does not open.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const test = require("node:test");
const { takeShots, DEVICES, MANY_LINKS } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { findChrome, launch, openTab, closeTab, navigate, currentUrl, BARRED, HOLDS } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { setTimeLimit, sleep } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { waitForContent } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { Recorder } = require("../skills/easyscreenshotkit/scripts/lib/record");
const { pickPages } = require("../skills/easyscreenshotkit/scripts/lib/tour");
const { makeDemo, tourNotes } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { findFfmpeg } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { pngText } = require("../skills/easyscreenshotkit/scripts/lib/png");
const { readPng, pngOf, serve, near, relayBrowser, tempProblem, missingOnCi, sh, reachAt } = require("./helpers");
const { portalBus } = require("./bus");
const { CLI, GREEN, page, simple, runCli, tempDir, css, standIns, endStandIns, asked, withNames, NOT_GIVEN, OTHER_PORT } = require("./shots-helpers");
const { exact } = require("./build-cases");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

// A temp folder the kit starts no browser from skips every test that
// starts one, real or a stand-in, with the kit's own reason (see
// helpers.js tempProblem).
const noTemp = tempProblem();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp;
// The programs Chrome on Linux starts by their names, through PATH, for an
// address that is not a web address, as kit lessons 1.12 lists them: the
// browser gets a stand-in for each.
const HANDLER_NAMES = ["xdg-open", "xdg-email", "x-www-browser", "www-browser", "sensible-browser", "xdg-settings", "xdg-mime"];

// Two links to one page, the menu's on another port of the site and the
// footer's on its own port: the page's key has no port, the menu's link
// outranked the footer's, the run refused it, and the page was lost though
// the footer's was there to take, in the screenshots and in a demo's tour.
// The link the run opens is the one kept now. And a demo's tour, which
// went on to such a page by the menu's link, as it looked at the page's
// host alone, clicked that link, which the run refused, so the page stayed
// where it was and the page was missing from the video: it now passes over
// a link the run does not open. The other pages' menus link both, the
// site's own after: demo.yaml wrote the tour's click on the site's own
// link by its words, which found the link on port 8443 first when it was
// recorded again, and it writes such a link by its href now. Here the run's
// proxy takes the site's address on port 80 to a server of this machine,
// and the kit's own requests for it, robots.txt and the sitemap, go to the
// same server.
test("of a menu's link to a page on another port and the footer's on the site's own, the screenshots and a demo's tour take the footer's", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 600_000 }, () => withNames({ "dup.example": "93.184.215.14" }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const pages = { "/pricing": "Pricing", "/features": "Features", "/customers": "Customers", "/about": "About us" };
  const { server, origin } = await serve((req, res) => {
    const path = req.url.split("?")[0];
    if (path === "/") return res.writeHead(200, html).end(page("Dup | Tools for teams", `<header><nav><a href="https://dup.example:8443/pricing">Pricing</a> <a href="https://dup.example:8443/features">Features</a> <a href="/customers">Customers</a></nav></header><h1>Dup</h1><div style="height:1400px"></div><footer><a href="/pricing">Pricing</a> <a href="/features">Features</a> <a href="/about">About</a></footer>`));
    if (pages[path]) return res.writeHead(200, html).end(page(`${pages[path]} | Dup`, `<header><nav><a href="https://dup.example:8443/pricing">Pricing</a> <a href="https://dup.example:8443/features">Features</a> <a href="/pricing">Pricing</a> <a href="/features">Features</a></nav></header><h1>${pages[path]}</h1><p>The ${pages[path].toLowerCase()} page of Dup, which makes tools for teams.</p><div style="height:1400px"></div>`));
    res.writeHead(404).end("not found");
  });
  const port = new URL(origin).port;
  const http = require("node:http");
  const get = http.get;
  // The kit's own requests for the site's name go to the site's server,
  // each once the lookup the kit gave it has handed back the name's one
  // answer, 93.184.215.14, as Node.js asks that lookup: a request with no
  // lookup of the kit's fails here. read: what they read.
  const read = [];
  http.get = (url, options, done) => {
    const where = new URL(String(url));
    if (where.hostname !== "dup.example") return get(url, options, done);
    const { lookup, ...rest } = options || {};
    const judged = (host, opts, callback) => {
      if (!lookup) return callback(Object.assign(new Error(`no lookup was given for ${host}`), { code: "ENOLOOKUP" }));
      lookup(host, { ...opts, all: true }, (err, list) => {
        if (err) return callback(err);
        const addresses = list.map((one) => one.address).join(",");
        if (addresses !== "93.184.215.14") return callback(Object.assign(new Error(`the kit's lookup handed back ${addresses}`), { code: "EWRONGANSWER" }));
        read.push(where.pathname);
        if (opts && opts.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
        else callback(null, "127.0.0.1", 4);
      });
    };
    return get({ protocol: "http:", hostname: "dup.example", port, path: `${where.pathname}${where.search}`, ...rest, lookup: judged, headers: { ...((rest && rest.headers) || {}), Host: "dup.example" } }, done);
  };
  const root = tempDir();
  const stand = reachAt({ "93.184.215.14:80": `127.0.0.1:${port}` });
  try {
    const { manifest } = await takeShots("http://dup.example/", { dir: path.join(root, "shots"), pages: 4, sizes: "desktop", timeLimit: 180_000 });
    assert.deepEqual(manifest.pages.map((p) => p.url).sort(), ["http://dup.example/", "http://dup.example/customers", "http://dup.example/features", "http://dup.example/pricing"]);
    assert.deepEqual(manifest.skipped.filter((skip) => /:8443\//.test(skip.url)), []);
    // The same of a demo's tour, which looks for pages while four minutes
    // of the demo are left.
    setTimeLimit(400_000);
    const chrome = await launch({ guard: await guardFor("http://dup.example/") });
    try {
      const tour = await pickPages(chrome, "http://dup.example/", { pages: 4 });
      assert.deepEqual(tour.pages.map((p) => p.url).sort(), ["http://dup.example/", "http://dup.example/customers", "http://dup.example/features", "http://dup.example/pricing"]);
    } finally {
      await chrome.close();
      setTimeLimit(120_000);
    }
    // The demo itself: every page the tour picked is in it, and no click
    // went to the menu's links on port 8443, which the run would refuse.
    const { manifest: demo } = await makeDemo("http://dup.example/", { dir: path.join(root, "demo"), pages: 4, gif: false, timeLimit: 400_000 });
    assert.deepEqual(demo.pages.map((p) => p.url).sort(), ["http://dup.example/", "http://dup.example/customers", "http://dup.example/features", "http://dup.example/pricing"]);
    assert.deepEqual(demo.notes.filter((note) => note.includes(":8443")), []);
    // Recorded again from its demo.yaml: the same pages, and no click on
    // port 8443.
    const { manifest: again } = await makeDemo("http://dup.example/", { dir: path.join(root, "again"), steps: path.join(root, "demo", "demo.yaml"), gif: false, timeLimit: 400_000 });
    assert.deepEqual(again.pages.map((p) => p.url).sort(), ["http://dup.example/", "http://dup.example/customers", "http://dup.example/features", "http://dup.example/pricing"]);
    assert.deepEqual(again.notes.filter((note) => note.includes(":8443")), []);
    // The name was asked for once, in all: by the rule, the browser's proxy
    // and the kit's own requests for robots.txt and the sitemap, which went
    // to its one answer through the kit's lookup.
    assert.equal(asked("dup.example"), 1);
    assert.ok(read.includes("/robots.txt"), read.join(" "));
  } finally {
    http.get = get;
    stand.restore();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// A site given on this machine on port 80 whose menu links its pages at its
// www name, before its links at the host given: the run takes the www name
// for another host there, as it does every other name but this machine's
// own (see address.js guardFor()), and both links pass on port 80. Of two
// links to one page the first was kept, at the www name, and the run left
// every page but the home page out, in the screenshots and in a demo's
// tour, though the menu linked them at the host given too. The link at the
// host given is kept now. Here the run's proxy takes 127.0.0.1 on port 80 to
// the site's server, and the kit's own requests for the site's name,
// robots.txt and the sitemap, go to the same server.
test("a site given on this machine on port 80 whose menu links its pages at its www name first has its pages taken at the host given, in the screenshots and a demo's tour", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 600_000 }, () => withNames({ "site80.test": "127.0.0.1", "www.site80.test": "127.0.0.1" }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const pages = { "/features": "Features", "/pricing": "Pricing" };
  const hosts = [];
  const menu = '<header><nav><a href="http://www.site80.test/features">Features</a> <a href="http://www.site80.test/pricing">Pricing</a> <a href="/features">Features</a> <a href="/pricing">Pricing</a></nav></header>';
  const { server, origin } = await serve((req, res) => {
    hosts.push(req.headers.host);
    const path = req.url.split("?")[0];
    if (path === "/") return res.writeHead(200, html).end(page("Site80 | Tools for teams", `${menu}<h1>Site80</h1><div style="height:1400px"></div>`));
    if (pages[path]) return res.writeHead(200, html).end(page(`${pages[path]} | Site80`, `${menu}<h1>${pages[path]}</h1><p>The ${pages[path].toLowerCase()} page of Site80, which makes tools for teams.</p><div style="height:1400px"></div>`));
    res.writeHead(404).end("not found");
  });
  const port = new URL(origin).port;
  const http = require("node:http");
  const get = http.get;
  // The kit's own requests for the site's name go to the site's server,
  // each once the lookup the kit gave it has handed back the name's one
  // answer: a request with no lookup of the kit's fails here.
  http.get = (url, options, done) => {
    const where = new URL(String(url));
    if (where.hostname !== "site80.test") return get(url, options, done);
    const { lookup, ...rest } = options || {};
    const judged = (host, opts, callback) => {
      if (!lookup) return callback(Object.assign(new Error(`no lookup was given for ${host}`), { code: "ENOLOOKUP" }));
      lookup(host, { ...opts, all: true }, (err, list) => {
        if (err) return callback(err);
        if (opts && opts.all) callback(null, list);
        else callback(null, list[0].address, list[0].family);
      });
    };
    return get({ protocol: "http:", hostname: "site80.test", port, path: `${where.pathname}${where.search}`, ...rest, lookup: judged, headers: { ...((rest && rest.headers) || {}), Host: "site80.test" } }, done);
  };
  const root = tempDir();
  const stand = reachAt({ "127.0.0.1:80": `127.0.0.1:${port}` });
  const taken = ["http://site80.test/", "http://site80.test/features", "http://site80.test/pricing"];
  try {
    const { manifest } = await takeShots("http://site80.test/", { dir: path.join(root, "shots"), pages: 3, sizes: "desktop", timeLimit: 180_000 });
    assert.deepEqual(manifest.pages.map((p) => p.url).sort(), taken);
    assert.deepEqual(manifest.skipped.filter((skip) => skip.url.includes("www.site80.test")), []);
    const { manifest: demo } = await makeDemo("http://site80.test/", { dir: path.join(root, "demo"), pages: 3, gif: false, timeLimit: 400_000 });
    assert.deepEqual(demo.pages.map((p) => p.url), taken);
    assert.deepEqual(demo.steps.filter((s) => s.action === "click" || s.action === "visit").map((s) => s.label), ["Open site80.test", 'Click "Features"', 'Click "Pricing"']);
    assert.deepEqual(demo.notes.filter((note) => note.includes("www.site80.test")), []);
    // Nothing went to the www name, which the run would refuse.
    assert.ok(!hosts.includes("www.site80.test"), hosts.join(" "));
  } finally {
    http.get = get;
    stand.restore();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// A site given at 127.0.0.1 whose links and sitemap name its pages at
// localhost on the same port, as Jekyll writes them from its url while
// `jekyll serve` names http://127.0.0.1:4000/, has its tour take them, at
// the address given, in the screenshots and in a demo's tour, as the run's
// rule opens them: the tour took the home page alone, with no page it could
// take, none left out and no note. A --page there is taken at the address
// given too, where the run stopped before any work, saying it was no page
// of the site. And a page that moves on to localhost on that port, as a
// server sends a folder's address on to the one with a slash at its end by
// the name it was made with, is a page of the site, where the tour left it
// out as redirected to localhost. The home page's versions in other
// languages, which its head names there too, are taken there as well: the
// one --lang asks for at the address given, where the run took the English
// pages with no word, and one at a path that does not read as a language
// left out as another language, where the tour took it as a page.
test("a site given at 127.0.0.1 whose links and sitemap name its pages at localhost on its port has its tour take them at the address given", { skip: noBrowser, timeout: 360_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const pages = { "/pricing": "Pricing", "/features": "Features", "/how-it-works": "How it works", "/about": "About us", "/customers/": "Customers" };
  const hosts = new Map();
  let at = "";
  const { server, origin } = await serve((req, res) => {
    const path = req.url.split("?")[0];
    hosts.set(path, req.headers.host);
    const languages = `<link rel="alternate" hreflang="tr" href="${at}/tr/"><link rel="alternate" hreflang="de" href="${at}/deutsch">`;
    if (path === "/sitemap.xml") return res.writeHead(200, { "Content-Type": "application/xml" }).end(`<urlset><url><loc>${at}/how-it-works</loc></url><url><loc>${at}/features</loc></url></urlset>`);
    if (path === "/customers") return res.writeHead(301, { Location: `${at}/customers/` }).end();
    if (path === "/") return res.writeHead(200, html).end(page("Jekyll | Tools for teams", `<header><nav><a href="${at}/pricing">Pricing</a> <a href="${at}/features">Features</a> <a href="${at}/customers">Customers</a> <a href="${at}/deutsch">Deutsch</a></nav></header><h1>Tools for teams</h1><div style="height:1400px"></div>`, { head: languages }));
    if (path === "/tr/") return res.writeHead(200, html).end(page("Jekyll | Ekipler için araçlar", `<header><nav><a href="${at}/tr/fiyatlar">Fiyatlar</a></nav></header><h1>Ekipler için araçlar</h1><div style="height:1400px"></div>`, { head: languages, lang: "tr" }));
    if (path === "/tr/fiyatlar") return res.writeHead(200, html).end(page("Fiyatlar | Jekyll", "<h1>Fiyatlar</h1><p>Ekipler için planlar.</p><div style=\"height:1400px\"></div>", { lang: "tr" }));
    if (path === "/deutsch") return res.writeHead(200, html).end(page("Jekyll | Werkzeuge für Teams", "<h1>Werkzeuge für Teams</h1><div style=\"height:1400px\"></div>", { head: languages, lang: "de" }));
    if (pages[path]) return res.writeHead(200, html).end(page(`${pages[path]} | Jekyll`, `<h1>${pages[path]}</h1><p>The ${pages[path].toLowerCase()} page of a site Jekyll serves.</p><div style="height:1400px"></div>`));
    res.writeHead(404).end("not found");
  });
  at = `http://localhost:${new URL(origin).port}`;
  const root = tempDir();
  try {
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 6, sizes: "desktop", extra: [`${at}/about`], timeLimit: 200_000 });
    assert.deepEqual(manifest.pages.map((p) => p.url).sort(), [`${origin}/`, `${origin}/about`, `${origin}/features`, `${origin}/how-it-works`, `${origin}/pricing`, `${at}/customers/`]);
    assert.deepEqual([manifest.skipped, manifest.notes], [[{ url: `${origin}/deutsch`, reason: "another language" }], []]);
    // In the language --lang asks for, at the address given.
    const turkish = await takeShots(`${origin}/`, { dir: path.join(root, "turkish"), pages: 2, sizes: "desktop", lang: "tr", timeLimit: 200_000 });
    assert.deepEqual([turkish.manifest.pages.map((p) => [p.url, p.title]), turkish.manifest.notes], [[[`${origin}/tr/`, "Jekyll | Ekipler için araçlar"], [`${origin}/tr/fiyatlar`, "Fiyatlar | Jekyll"]], []]);
    // The same of a demo's tour, which looks for pages while four minutes
    // of the demo are left.
    setTimeLimit(400_000);
    const chrome = await launch({ guard: await guardFor(`${origin}/`) });
    try {
      // Room for one page more than the site has besides its version in
      // German.
      const tour = await pickPages(chrome, `${origin}/`, { pages: 6 });
      assert.deepEqual(tour.pages.map((p) => p.url).sort(), [`${origin}/`, `${origin}/features`, `${origin}/how-it-works`, `${origin}/pricing`, `${at}/customers/`]);
      assert.deepEqual(tour.skipped, []);
      const inTurkish = await pickPages(chrome, `${origin}/`, { pages: 2, lang: "tr" });
      assert.deepEqual([inTurkish.pages.map((p) => p.url), inTurkish.notes], [[`${origin}/tr/`, `${origin}/tr/fiyatlar`], []]);
    } finally {
      await chrome.close();
      setTimeLimit(120_000);
    }
    // Each page was asked for at the address given, but the one the site
    // sent on to localhost itself.
    const own = new URL(origin).host;
    assert.deepEqual(Object.fromEntries(["/", "/about", "/features", "/how-it-works", "/pricing", "/customers", "/customers/", "/tr/", "/tr/fiyatlar"].map((one) => [one, hosts.get(one)])), { "/": own, "/about": own, "/features": own, "/how-it-works": own, "/pricing": own, "/customers": own, "/customers/": new URL(at).host, "/tr/": own, "/tr/fiyatlar": own });
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A home page that moves on to another site, as a name in another script to
// its ASCII form or an alias domain to the main one, makes that site the
// tour's too: the links of the page it landed on are the pages the tour
// takes, and none is one redirected to another site. Each was left out as
// "redirected to" the host the home page landed on, though none had moved,
// and the run saved the home page alone, in the screenshots and in a demo's
// tour. A page that does move on to another site is left out so still. And
// the home page's version in another language on that site is taken, where
// it was passed over with no note. Here the run's proxy takes the names'
// addresses on port 80, and the kit's own requests for them, to one server,
// which tells them apart by the Host header.
test("a home page that moves on to another site makes that site the tour's, in the screenshots and a demo's tour", { skip: noBrowser, timeout: 300_000 }, () => withNames({ "alias.example": "93.184.215.14", "main.example": "93.184.215.15", "away.example": "93.184.215.16" }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const pages = { "/pricing": "Pricing", "/features": "Features" };
  const { server, origin } = await serve((req, res) => {
    const host = String(req.headers.host || "").replace(/:\d+$/, "");
    const path = req.url.split("?")[0];
    if (host === "alias.example") return res.writeHead(301, { Location: `http://main.example${req.url}` }).end();
    if (host !== "main.example") return res.writeHead(200, html).end(page("Away | Elsewhere", "<h1>Away</h1><div style=\"height:1400px\"></div>"));
    if (path === "/") return res.writeHead(200, html).end(page("Main | Tools for teams", `<header><nav><a href="/pricing">Pricing</a> <a href="/features">Features</a> <a href="/customers">Customers</a></nav></header><h1>Main</h1><div style="height:1400px"></div>`, { head: '<link rel="alternate" hreflang="tr" href="http://main.example/tr/">' }));
    if (path === "/tr/") return res.writeHead(200, html).end(page("Main | Ekipler için araçlar", `<header><nav><a href="/tr/fiyatlar">Fiyatlar</a></nav></header><h1>Main</h1><div style="height:1400px"></div>`, { lang: "tr" }));
    if (path === "/tr/fiyatlar") return res.writeHead(200, html).end(page("Fiyatlar | Main", "<h1>Fiyatlar</h1><p>Main'in fiyatları.</p><div style=\"height:1400px\"></div>", { lang: "tr" }));
    if (path === "/customers") return res.writeHead(302, { Location: "http://away.example/customers" }).end();
    if (pages[path]) return res.writeHead(200, html).end(page(`${pages[path]} | Main`, `<h1>${pages[path]}</h1><p>The ${pages[path].toLowerCase()} page of Main, which makes tools for teams.</p><div style="height:1400px"></div>`));
    res.writeHead(404).end("not found");
  });
  const port = new URL(origin).port;
  const http = require("node:http");
  const get = http.get;
  // The kit's own requests for the names go to the server.
  http.get = (url, options, done) => {
    const where = new URL(String(url));
    if (!/^(alias|main|away)\.example$/.test(where.hostname)) return get(url, options, done);
    const { lookup, ...rest } = options || {};
    return get(`http://127.0.0.1:${port}${where.pathname}${where.search}`, { ...rest, headers: { ...((rest && rest.headers) || {}), Host: where.hostname } }, done);
  };
  const root = tempDir();
  const stand = reachAt({ "93.184.215.14:80": `127.0.0.1:${port}`, "93.184.215.15:80": `127.0.0.1:${port}`, "93.184.215.16:80": `127.0.0.1:${port}` });
  const taken = ["http://main.example/", "http://main.example/features", "http://main.example/pricing"];
  try {
    const { manifest } = await takeShots("http://alias.example/", { dir: path.join(root, "shots"), pages: 4, sizes: "desktop", timeLimit: 180_000 });
    assert.deepEqual(manifest.pages.map((p) => p.url).sort(), taken);
    assert.deepEqual(manifest.skipped.map((skip) => [skip.url, skip.reason]), [["http://main.example/customers", "redirected to away.example"]]);
    // The run's home page is named home where it landed at the other site,
    // and at that site's language root, where its path named it page.
    assert.equal(manifest.pages.find((p) => p.url === "http://main.example/").slug, "home");
    const inTurkish = await takeShots("http://alias.example/", { dir: path.join(root, "tr"), pages: 2, lang: "tr", sizes: "desktop", timeLimit: 180_000 });
    assert.deepEqual(inTurkish.manifest.pages.map((p) => p.url), ["http://main.example/tr/", "http://main.example/tr/fiyatlar"]);
    assert.equal(inTurkish.manifest.pages[0].slug, "home");
    // The same of a demo's tour, which looks for pages while four minutes
    // of the demo are left.
    setTimeLimit(400_000);
    const chrome = await launch({ guard: await guardFor("http://alias.example/") });
    try {
      const tour = await pickPages(chrome, "http://alias.example/", { pages: 4 });
      assert.deepEqual(tour.pages.map((p) => p.url).sort(), taken);
      assert.deepEqual(tour.skipped.map((skip) => [skip.url, skip.reason]), [["http://main.example/customers", "redirected to away.example"]]);
      const turkish = await pickPages(chrome, "http://alias.example/", { pages: 2, lang: "tr" });
      assert.deepEqual(turkish.pages.map((p) => p.url), ["http://main.example/tr/", "http://main.example/tr/fiyatlar"]);
    } finally {
      await chrome.close();
      setTimeLimit(120_000);
    }
  } finally {
    http.get = get;
    stand.restore();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// The pages a run could take besides, which SCREENSHOTS.md and
// manifest.json list for --page, are judged by the run's rule first: a
// menu's link to another port of the site's own host on the public
// internet, and from a site on this machine one to another program of it,
// are listed with the pages left out, with the reason, as when the tour
// opens one; one only the sitemap names is not listed at all, as a page
// left out there is not. Listed with the pages it could take, an agent ran
// again with such a page as --page, which the run then refused. Here the
// run's proxy takes the site on the public internet, and the kit's own
// requests for it, to a server of this machine, and the other program is a
// server that notes what it is asked.
test("the pages a run could take besides are ones its rule opens: a link it refuses is listed as left out, with the reason", { skip: noBrowser, timeout: 200_000 }, () => withNames({ "public.example": "93.184.215.14" }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Inside", "<h1>Inside</h1>"));
  });
  const otherPort = new URL(other.origin).port;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    const host = String(req.headers.host || "").replace(/:\d+$/, "");
    const away = host === "public.example" ? "http://public.example:8443/x" : `http://127.0.0.1:${otherPort}/other`;
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools for teams", `<header><nav><a href="/pricing">Pricing</a> <a href="${away}">Elsewhere</a></nav></header><h1>Acme</h1><div style="height:1400px"></div>`));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", "<h1>Pricing</h1><p>The plans of Acme.</p><div style=\"height:1400px\"></div>"));
    if (host === "public.example" && req.url === "/robots.txt") return res.end("Sitemap: http://public.example/sitemap.xml\n");
    if (host === "public.example" && req.url === "/sitemap.xml") return res.end("<urlset><url><loc>http://public.example:8443/docs</loc></url></urlset>");
    res.writeHead(404).end("not found");
  });
  const port = new URL(origin).port;
  const http = require("node:http");
  const get = http.get;
  // The kit's own requests for the site's name go to the site's server.
  http.get = (url, options, done) => {
    const where = new URL(String(url));
    if (where.hostname !== "public.example") return get(url, options, done);
    const { lookup, ...rest } = options || {};
    return get(`http://127.0.0.1:${port}${where.pathname}${where.search}`, { ...rest, headers: { ...((rest && rest.headers) || {}), Host: "public.example" } }, done);
  };
  const root = tempDir();
  const stand = reachAt({ "93.184.215.14:80": `127.0.0.1:${port}` });
  try {
    const cases = [
      ["http://public.example/", "http://public.example:8443/x", "on port 8443, not 80 or 443, and not on the scheme, host and port given"],
      [`${origin}/`, `http://127.0.0.1:${otherPort}/other`, "not on the public internet, and not on the host and port given"],
    ];
    for (const [i, [given, away, reason]] of cases.entries()) {
      const dir = path.join(root, `shots-${i}`);
      const { manifest } = await takeShots(given, { dir, pages: 2, sizes: "desktop", timeLimit: 120_000 });
      assert.deepEqual(manifest.pages.map((p) => p.slug), ["home", "pricing"]);
      assert.deepEqual(manifest.candidates.map((c) => c.url), []);
      assert.deepEqual(manifest.skipped.map((skip) => [skip.url, skip.reason]), [[away, reason]]);
      const md = fs.readFileSync(path.join(dir, "SCREENSHOTS.md"), "utf8");
      assert.ok(md.includes(`## Left out\n\n- ${away}: ${reason}\n`), md);
      assert.doesNotMatch(md, /Other pages it could take/);
    }
    assert.deepEqual(seen, []);
  } finally {
    http.get = get;
    stand.restore();
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// A run that leaves out more than the 40 pages and links it lists counts
// every one past them in a note, each once: the links of its menu that the
// run's rule refuses past the 40 it keeps of them, and a --page the rule
// refused once, though the menu links it too, after those 40. With the
// menu's links past the 40 not handed to the note, a menu that linked 100
// pages on another port of the host given had 40 listed and no word of
// the rest, and with the --page counted again the note said 61 where 60
// were left out. The other port is a server that notes what it is asked.
test("a run counts once each page and link it leaves out past the 40 listed: a menu's links on another port past the 40 kept, and a --page the menu links too", { skip: noBrowser, timeout: 200_000 }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(404).end();
  });
  const away = (n) => `http://127.0.0.1:${new URL(other.origin).port}/p${n}`;
  const menu = Array.from({ length: 100 }, (_, i) => `<a href="${away(i + 1)}">Page ${i + 1}</a>`).join(" ");
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools for teams", `<header><nav><a href="/pricing">Pricing</a> <a href="/features">Features</a> ${menu}</nav></header><h1>Acme</h1><div style="height:1400px"></div>`));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", "<h1>Pricing</h1><p>The plans of Acme.</p><div style=\"height:1400px\"></div>"));
    if (req.url === "/features") return res.writeHead(200, html).end(page("Features | Acme", "<h1>Features</h1><p>What Acme does.</p>"));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const NOT_GIVEN = "not on the public internet, and not on the host and port given";
  try {
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 2, extra: [away(100)], sizes: "desktop", timeLimit: 120_000 });
    assert.deepEqual(manifest.pages.map((p) => p.slug), ["home", "pricing"]);
    assert.ok(manifest.notes.includes(`${away(100)} was asked for but not taken: ${NOT_GIVEN}.`), manifest.notes.join("\n"));
    assert.deepEqual(manifest.skipped.map((skip) => [skip.url, skip.reason]), [away(100), ...Array.from({ length: 39 }, (_, i) => away(i + 1))].map((url) => [url, NOT_GIVEN]));
    assert.ok(manifest.notes.includes("60 more pages and links were left out past the 40 listed."), manifest.notes.join("\n"));
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The #route links a run lists for --page, which the tour does not follow,
// are judged by the run's rule first, in the screenshots and in a demo's
// tour: a view on another port of the site's own host on the public
// internet, a link's or the sitemap's, and from a site on this machine one
// on another program of it, are listed with the pages left out, with the
// reason, in a demo's notes in one note for each reason, and of two links
// to one view the one the run opens is listed.
// They were listed as #routes to give with --page, and given so, the run
// refused them. A demo's note names a view the run opens at another host
// or port than its home page's, here at the site's www name, by its whole
// address, as --page with its path opens the host and port given.
// Here the run's proxy takes the site on the public internet, and the
// kit's own requests for it, to a server of this machine, and the other
// program is a server that notes what it is asked.
test("the #route links a run lists for --page are ones its rule opens: one it refuses is listed as left out, with the reason, in the screenshots and a demo's tour", { skip: noBrowser, timeout: 300_000 }, () => withNames({ "public.example": "93.184.215.14", "www.public.example": "93.184.215.14" }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Inside", "<h1>Inside</h1>"));
  });
  const otherPort = new URL(other.origin).port;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    const host = String(req.headers.host || "").replace(/:\d+$/, "");
    const footer =
      host === "public.example"
        ? ["http://public.example:8443/garden/#/plants", "/garden/#/light", "http://public.example:8443/garden/#/beds", "/garden/#/beds", "http://www.public.example/garden/#/deck"]
        : [`http://127.0.0.1:${otherPort}/console/#/orders`, "/garden/#/light"];
    const links = footer.map((href, i) => `<a href="${href}">View ${i + 1}</a>`).join(" ");
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools for teams", `<header><nav><a href="/pricing">Pricing</a></nav></header><h1>Acme</h1><div style="height:1400px"></div><footer>${links}</footer>`));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", "<h1>Pricing</h1><p>The plans of Acme.</p><div style=\"height:1400px\"></div>"));
    if (host === "public.example" && req.url === "/robots.txt") return res.end("Sitemap: http://public.example/sitemap.xml\n");
    if (host === "public.example" && req.url === "/sitemap.xml") return res.end("<urlset><url><loc>http://public.example:8443/console/#/stock</loc></url></urlset>");
    res.writeHead(404).end("not found");
  });
  const port = new URL(origin).port;
  const http = require("node:http");
  const get = http.get;
  // The kit's own requests for the site's name go to the site's server.
  http.get = (url, options, done) => {
    const where = new URL(String(url));
    if (where.hostname !== "public.example") return get(url, options, done);
    const { lookup, ...rest } = options || {};
    return get(`http://127.0.0.1:${port}${where.pathname}${where.search}`, { ...rest, headers: { ...((rest && rest.headers) || {}), Host: "public.example" } }, done);
  };
  const root = tempDir();
  const stand = reachAt({ "93.184.215.14:80": `127.0.0.1:${port}` });
  const ROUTE = "a #route, which the tour does not follow: give it as a page";
  const PORT = "on port 8443, not 80 or 443, and not on the scheme, host and port given";
  try {
    const cases = [
      {
        given: "http://public.example/",
        left: [["http://public.example:8443/garden/#/plants", PORT], ["http://public.example:8443/console/#/stock", PORT]],
        routes: ["http://public.example/garden/#/light", "http://public.example/garden/#/beds", "http://www.public.example/garden/#/deck"],
        notes: [`Left out http://public.example:8443/garden/#/plants and http://public.example:8443/console/#/stock: ${PORT}.`, "Left out /garden/#/light, /garden/#/beds and http://www.public.example/garden/#/deck: #routes, which the tour does not follow: give one as a page."],
      },
      {
        given: `${origin}/`,
        left: [[`http://127.0.0.1:${otherPort}/console/#/orders`, "not on the public internet, and not on the host and port given"]],
        routes: [`${origin}/garden/#/light`],
        notes: [`Left out http://127.0.0.1:${otherPort}/console/#/orders: not on the public internet, and not on the host and port given.`, "Left out /garden/#/light: a #route, which the tour does not follow: give it as a page."],
      },
    ];
    for (const [i, { given, left, routes, notes }] of cases.entries()) {
      const dir = path.join(root, `shots-${i}`);
      const { manifest } = await takeShots(given, { dir, pages: 2, sizes: "desktop", timeLimit: 120_000 });
      assert.deepEqual(manifest.pages.map((p) => p.slug), ["home", "pricing"]);
      assert.deepEqual(manifest.skipped.map((skip) => [skip.url, skip.reason]), [...routes.map((url) => [url, ROUTE]), ...left]);
      const md = fs.readFileSync(path.join(dir, "SCREENSHOTS.md"), "utf8");
      for (const [url, reason] of left) assert.ok(md.includes(`\n- ${url}: ${reason}\n`), md);
      // A tour looks for pages of its own while 4 minutes of the run are
      // left.
      setTimeLimit(400_000);
      const chrome = await launch({ guard: await guardFor(given) });
      try {
        const tour = await pickPages(chrome, given, { pages: 2 });
        assert.deepEqual(tour.pages.map((p) => new URL(p.url).pathname), ["/", "/pricing"]);
        assert.equal(tour.home, tour.pages[0].url);
        assert.deepEqual(tour.skipped, []);
        assert.deepEqual(tour.refused.map((route) => [route.url, route.reason]), left);
        assert.deepEqual(tour.routes.map((route) => route.url), routes);
        assert.deepEqual(tourNotes(tour), notes);
      } finally {
        await chrome.close();
        setTimeLimit(120_000);
      }
    }
    assert.deepEqual(seen, []);
    const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
    // The README says they are listed, each an address the run opens, and
    // not that --page takes the address listed: from a site whose home page
    // moves on to another site, as an alias domain to the main one, --page
    // takes such a page by its path alone, as a page of the site given, and
    // a #route link the run does not open is listed too, with the reason.
    // Of the other candidates, one the run does not open is listed where
    // the run met it as it looked for the 20 it lists that it could take:
    // it stops looking there (see shots.js othersToTake()), and the README
    // said that each link of the site it does not open was listed.
    assert.ok(readme.includes("Of the candidates it did not open, `manifest.json` lists the first 20 at most at an address the run opens, and `SCREENSHOTS.md` the first 10 of them. With the pages left out they list the #route links the tour does not follow, each an address the run opens, and with the reason a link of the site it does not open, as one to another port: a #route link, or a candidate it met as it looked for those 20."), "README");
    assert.ok(readme.includes("and the `#/` and `#!` addresses the site's sitemap lists, are listed with the pages it left out.\n"), "README");
    assert.ok(!readme.includes("to give with `--page`") && !readme.includes("those it could take with `--page`") && !readme.includes("so you can give them with `--page`"), "README");
  } finally {
    http.get = get;
    stand.restore();
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// A demo's note names a #route link by its path where it is on the scheme,
// host and port of the home page as the tour opened it, which the path
// given with --page reaches the same way. A site given at an alias whose
// pages all move on to another site, as alias.example to main.example,
// has its views named so, where --page refuses their whole address at
// main.example as not a page of alias.example; named against the address
// given, they were named by their whole address. One at that site's www
// name is named by its whole address, in a note of its own without the
// words to give it as a page. A screenshots run lists such views by
// their whole address, as it lists every page left out, and without those
// words, where it said to give them with --page and an agent that gave one
// so had the run refuse it; the path the demo's note names is taken. So
// does SCREENSHOTS.md list the pages the run could take there, where it
// listed them under the words to add one with --page.
test("a demo's tour and a run of a site whose home page moves on to another site name its #route links in a form --page takes, or without the words to give them with --page", { skip: noBrowser, timeout: 600_000 }, () => withNames({ "alias.example": "93.184.215.15", "main.example": "93.184.215.14", "www.main.example": "93.184.215.16" }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    const host = String(req.headers.host || "").replace(/:\d+$/, "");
    if (host === "alias.example") return res.writeHead(301, { Location: `http://main.example${req.url}` }).end();
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools for teams", `<header><nav><a href="/pricing">Pricing</a> <a href="/features">Features</a> <a href="/login">Log in</a></nav></header><h1>Acme</h1><div style="height:1400px"></div><footer><a href="/garden/#/light">Light</a> <a href="http://www.main.example/garden/#/water">Water</a></footer>`));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", "<h1>Pricing</h1><p>The plans of Acme.</p><div style=\"height:1400px\"></div>"));
    if (req.url === "/features") return res.writeHead(200, html).end(page("Features | Acme", "<h1>Features</h1><p>What Acme does for teams.</p><div style=\"height:1400px\"></div>"));
    if (req.url === "/garden/") return res.writeHead(200, html).end(page("Garden | Acme", "<h1>Garden</h1><p>The light and the water of the garden.</p>"));
    res.writeHead(404).end("not found");
  });
  const port = new URL(origin).port;
  const names = ["alias.example", "main.example", "www.main.example"];
  const http = require("node:http");
  const get = http.get;
  // The kit's own requests for the three names go to the site's server.
  http.get = (url, options, done) => {
    const where = new URL(String(url));
    if (!names.includes(where.hostname)) return get(url, options, done);
    const { lookup, ...rest } = options || {};
    return get(`http://127.0.0.1:${port}${where.pathname}${where.search}`, { ...rest, headers: { ...((rest && rest.headers) || {}), Host: where.hostname } }, done);
  };
  const stand = reachAt({ "93.184.215.14:80": `127.0.0.1:${port}`, "93.184.215.15:80": `127.0.0.1:${port}`, "93.184.215.16:80": `127.0.0.1:${port}` });
  const root = tempDir();
  const ELSEWHERE = "a #route, which the tour does not follow";
  // A tour looks for pages of its own while 4 minutes of the run are left.
  setTimeLimit(400_000);
  let chrome = null;
  try {
    chrome = await launch({ guard: await guardFor("http://alias.example/") });
    const tour = await pickPages(chrome, "http://alias.example/", { pages: 2 });
    assert.deepEqual(tour.pages.map((p) => p.url), ["http://main.example/", "http://main.example/pricing"]);
    assert.equal(tour.home, "http://main.example/");
    assert.deepEqual(tour.routes.map((route) => [route.url, route.reason]), [["http://main.example/garden/#/light", ELSEWHERE], ["http://www.main.example/garden/#/water", ELSEWHERE]]);
    const notes = tourNotes(tour);
    assert.ok(notes.includes("Left out /garden/#/light: a #route, which the tour does not follow: give it as a page."), notes.join("\n"));
    assert.ok(notes.includes("Left out http://www.main.example/garden/#/water: a #route, which the tour does not follow."), notes.join("\n"));
    assert.ok(!notes.some((note) => note.includes("main.example/garden/#/light")), notes.join("\n"));
    await chrome.close();
    chrome = null;
    const { manifest } = await takeShots("http://alias.example/", { dir: path.join(root, "shots"), pages: 2, sizes: "desktop", timeLimit: 400_000 });
    assert.deepEqual(manifest.pages.map((p) => p.url), ["http://main.example/", "http://main.example/pricing"]);
    // The #route links come before the links left out by their address or
    // their words, as on the site given.
    assert.deepEqual(manifest.skipped.map((skip) => [skip.url, skip.reason]), [["http://main.example/garden/#/light", ELSEWHERE], ["http://www.main.example/garden/#/water", ELSEWHERE], ["http://main.example/login", "sign-in or sign-up page"]]);
    // The page it could take there is listed, without the words to add it
    // with --page, which refuses its address.
    assert.deepEqual(manifest.candidates.map((candidate) => candidate.url), ["http://main.example/features"]);
    const md = fs.readFileSync(path.join(root, "shots", "SCREENSHOTS.md"), "utf8");
    const [features] = manifest.candidates;
    assert.ok(md.includes(`## Other pages it could take\n\n- http://main.example/features (${features.kind}, ${features.why})\n`), md);
    assert.ok(!md.includes("--page"), md);
    // The path the demo's note names, given with --page, is taken.
    const asked = await takeShots("http://alias.example/", { dir: path.join(root, "asked"), pages: 1, extra: ["/garden/#/light"], sizes: "desktop", timeLimit: 400_000 });
    assert.deepEqual(asked.manifest.pages.map((p) => [p.url, p.why]), [["http://main.example/", "the home page"], ["http://main.example/garden/#/light", "asked for with --page"]]);
  } finally {
    if (chrome) await chrome.close();
    setTimeLimit(120_000);
    http.get = get;
    stand.restore();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// A page can link any number of addresses, and each list of them is added to
// another one by one: spread into the arguments of push(), which Node.js
// holds to its stack, a home page's 140,000 #route links to views of an app
// on another port, which the run's rule refuses, stopped the run with
// "Maximum call stack size exceeded" once every page was taken, and nothing
// was saved; as many links left out, as posts of a blog, or as many links on
// a --page, in the screenshots and in a demo's tour, did the same. Here the
// home page and a --page each link 200,000 posts at another program of this
// machine by a #route, in a footer that does not show. Of a page's links
// the first MANY_LINKS, 10,000, are read (see READ_LINKS in shots.js), so
// the run and the tour count the posts and #route links of those; the lists
// of 200,000 that the run and the tour build are held by the tests of
// othersToTake() (cli.test.js) and of tourNotes() (demo-tours.test.js).
test("a run and a demo's tour whose pages link 200,000 addresses, each left out, take their pages and list 40 of them, and the tour notes them", { skip: noBrowser, timeout: 900_000 }, async () => {
  const other = await serve((req, res) => res.writeHead(404).end());
  const otherPort = new URL(other.origin).port;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const footer = `<footer style="display:none"></footer><script>document.querySelector("footer").innerHTML = Array.from({ length: 200000 }, (_, i) => '<a href="http://127.0.0.1:${otherPort}/blog/2024/p' + i + '#/v">Post</a>').join("");</script>`;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools for teams", `<h1>Acme</h1>${footer}`));
    if (req.url === "/many") return res.writeHead(200, html).end(page("Many | Acme", `<h1>Many</h1>${footer}`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const NOT_GIVEN = "not on the public internet, and not on the host and port given";
  try {
    const { manifest } = await takeShots(origin, { dir: path.join(root, "shots"), pages: 2, extra: ["/many"], sizes: "desktop", timeLimit: 400_000 });
    assert.deepEqual(manifest.pages.map((p) => p.slug), ["home", "many"]);
    // The counts first: told apart from the few expected, a list of 200,000
    // would take the assertion's diff more memory than a machine has.
    assert.equal(manifest.skipped.length, 40);
    assert.deepEqual(manifest.skipped.map((skip) => [skip.url, skip.reason]), Array.from({ length: 40 }, (_, i) => [`http://127.0.0.1:${otherPort}/blog/2024/p${i}`, "a single post"]));
    // Every one past them is counted: the posts as pages left out, and their
    // #route links, which the run's rule refuses, as links.
    assert.equal(MANY_LINKS, 10_000);
    assert.ok(manifest.notes.includes("19960 more pages and links were left out past the 40 listed."), manifest.notes.join("\n"));
    setTimeLimit(400_000);
    const chrome = await launch({ guard: await guardFor(origin) });
    try {
      const tour = await pickPages(chrome, origin, { pages: 2, extra: ["/many"] });
      assert.deepEqual(tour.pages.map((p) => new URL(p.url).pathname), ["/", "/many"]);
      assert.equal(tour.refused.length, MANY_LINKS);
      const first = tour.refused.slice(0, 12).map((route) => route.url);
      assert.deepEqual(first, Array.from({ length: 12 }, (_, i) => `http://127.0.0.1:${otherPort}/blog/2024/p${i}#/v`));
      const notes = tourNotes(tour);
      assert.equal(notes.length, 1);
      assert.deepEqual(notes, [`Left out ${first.join(", ")} and 9988 more: ${NOT_GIVEN}.`]);
    } finally {
      await chrome.close();
    }
  } finally {
    setTimeLimit(120_000);
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// An address written without a scheme, as localhost:3000, is read as
// https://, and a site on this machine that serves plain http failed it in
// the browser's words alone, net::ERR_SSL_PROTOCOL_ERROR: the run says to
// give http:// then, and only for an address written without a scheme. The
// address it names is the one asked, its path and query too, where it named
// the site's root and a run given it again took the home page.
test("an address with no scheme that a plain http server answers says to give http://", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Dev", "<h1>Dev</h1>")));
  const port = new URL(origin).port;
  const root = tempDir();
  try {
    await assert.rejects(takeShots(`localhost:${port}`, { dir: path.join(root, "bare"), pages: 1, sizes: "desktop", timeLimit: 60_000 }), { message: `Could not open https://localhost:${port}/: net::ERR_SSL_PROTOCOL_ERROR. An address written without a scheme is read as https://: if the site has no https, give the same address with http:// in front.` });
    await assert.rejects(takeShots(`localhost:${port}/docs/setup?v=2`, { dir: path.join(root, "deep"), pages: 1, sizes: "desktop", timeLimit: 60_000 }), { message: `Could not open https://localhost:${port}/docs/setup?v=2: net::ERR_SSL_PROTOCOL_ERROR. An address written without a scheme is read as https://: if the site has no https, give the same address with http:// in front.` });
    await assert.rejects(takeShots(`https://localhost:${port}`, { dir: path.join(root, "written"), pages: 1, sizes: "desktop", timeLimit: 60_000 }), { message: `Could not open https://localhost:${port}/: net::ERR_SSL_PROTOCOL_ERROR.` });
    const { manifest } = await takeShots(`http://localhost:${port}`, { dir: path.join(root, "http"), pages: 1, sizes: "desktop", timeLimit: 60_000 });
    assert.equal(manifest.pages[0].url, `http://localhost:${port}/`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A run goes on without what it does not open, and says why: a --page on
// another port of the site's host, a frame there, and a frame at an address
// MAKERSMCP_REFUSE_ADDRESSES names, on port 80, which the rule would let
// through otherwise. An address given that the setting names, and a setting
// that does not parse, stop the run before any work. The run's proxy takes
// public.example's address to this machine, and the other server, another
// program of the site's host, sees no request.
const REFUSED_HERE = "at 93.184.215.99, an address MAKERSMCP_REFUSE_ADDRESSES refuses";

test("a run takes no --page or frame on another port than 80 and 443 away from the address given, nor at an address MAKERSMCP_REFUSE_ADDRESSES names, and goes on with a note", { skip: noBrowser, timeout: 150_000 }, () => withNames({ "public.example": "93.184.215.14", "refused.example": "93.184.215.99" }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Other", "<h1>Other</h1>"));
  });
  const otherPort = new URL(other.origin).port;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/framed") return res.writeHead(200, html).end(page("Framed | Acme", `<h1>Framed</h1><iframe src="http://public.example:${otherPort}/frame"></iframe><iframe src="http://refused.example/frame"></iframe><div style="height:1400px"></div>`));
    res.writeHead(200, html).end(page("Acme | Tools for teams", '<h1>Acme</h1><div style="height:1400px"></div>'));
  });
  const site = `http://public.example:${new URL(origin).port}`;
  const root = tempDir();
  const stand = reachAt({ "93.184.215.14": "127.0.0.1" });
  const saved = { MAKERSMCP_REFUSE_ADDRESSES: process.env.MAKERSMCP_REFUSE_ADDRESSES };
  process.env.MAKERSMCP_REFUSE_ADDRESSES = "93.184.215.99";
  try {
    const asked = `http://public.example:${otherPort}/asked`;
    const { manifest } = await takeShots(`${site}/`, { dir: path.join(root, "shots"), pages: 1, extra: [asked, "/framed"], sizes: "desktop", timeLimit: 120_000 });
    assert.deepEqual(manifest.pages.map((p) => p.slug), ["home", "framed"]);
    assert.ok(manifest.notes.includes(`${asked} was asked for but not taken: ${OTHER_PORT(otherPort)}.`), manifest.notes.join("\n"));
    assert.deepEqual(manifest.skipped.map(({ url, reason }) => [url, reason]), [[asked, OTHER_PORT(otherPort)]]);
    const framed = manifest.pages[1].notes;
    assert.ok(framed.includes(`a frame of it tried to open http://public.example:${otherPort}/frame, which is ${OTHER_PORT(otherPort)}: it was not opened`), framed.join("\n"));
    assert.ok(framed.includes(`a frame of it tried to open http://refused.example/frame, which is ${REFUSED_HERE}: it was not opened`), framed.join("\n"));
    assert.deepEqual(seen, []);
    // The address given on such a host stops the run before any work.
    await assert.rejects(takeShots("http://refused.example/", { dir: path.join(root, "refused"), pages: 1, sizes: "desktop", timeLimit: 60_000 }), { message: `Could not open http://refused.example/: it is ${REFUSED_HERE}.` });
    assert.equal(fs.existsSync(path.join(root, "refused")), false);
    process.env.MAKERSMCP_REFUSE_ADDRESSES = "93.184.215.99/40";
    const unread = /^MAKERSMCP_REFUSE_ADDRESSES takes IP addresses and CIDR ranges, separated by commas, such as 192\.0\.2\.7,198\.51\.100\.0\/24, and "93\.184\.215\.99\/40" is neither\./;
    await assert.rejects(takeShots(`${site}/`, { dir: path.join(root, "unread"), pages: 1, sizes: "desktop", timeLimit: 60_000 }), { message: unread });
    assert.equal(fs.existsSync(path.join(root, "unread")), false);
    // Before the folder too: one that holds someone else's files is not
    // looked at.
    const mine = path.join(root, "mine");
    fs.mkdirSync(mine);
    fs.writeFileSync(path.join(mine, "notes.txt"), "mine");
    await assert.rejects(takeShots(`${site}/`, { dir: mine, pages: 1, sizes: "desktop", timeLimit: 60_000 }), { message: unread });
    assert.deepEqual(fs.readdirSync(mine), ["notes.txt"]);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    stand.restore();
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// The browser's own preloading is off. With its default a page's speculation
// rules had it prefetch or prerender an address, and the page's move there
// was served from that copy, which the browser's interception never held:
// from a site of this machine and from one on the public internet, the page
// of another program of this machine was taken as the page the site moved
// to, with no refusal. And it connected ahead to the address of a page's
// move, a frame, a window, a click and a link under the pointer before the
// run had judged that address: the other server saw connections with nothing
// asked in them. Here the other server sees no request and no connection,
// and each move is refused.
test("a page's speculation rules take the browser to no address the run does not open, and the browser connects to none before the run has judged it", { skip: noBrowser, timeout: 150_000 }, () => withNames({ "public.example": "93.184.215.14" }, async () => {
  setTimeLimit(180_000);
  const seen = [];
  let connections = 0;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const other = await serve((req, res) => {
    seen.push(`${req.headers.host}${req.url} ${req.headers["sec-purpose"] || ""}`.trim());
    res.writeHead(200, html).end(page("Other", "<h1>Other</h1>"));
  });
  other.server.on("connection", () => connections++);
  const port = new URL(other.origin).port;
  const { server, origin } = await serve((req, res) => {
    const { pathname, searchParams } = new URL(req.url, "http://site");
    const to = searchParams.get("to") || "";
    const go = `<script>setTimeout(() => { location.href = ${JSON.stringify(to)}; }, ${pathname === "/move" ? 300 : 2500});</script>`;
    if (pathname === "/prefetch" || pathname === "/prerender") return res.writeHead(200, html).end(page("Spec", `<h1>Spec</h1><script type="speculationrules">{"${pathname.slice(1)}":[{"source":"list","urls":[${JSON.stringify(to)}]}]}</script>${go}`));
    if (pathname === "/move") return res.writeHead(200, html).end(page("Move", `<h1>Move</h1>${go}`));
    if (pathname === "/frame") return res.writeHead(200, html).end(page("Frame", `<h1>Frame</h1><iframe src="${to}"></iframe>`));
    if (pathname === "/links") return res.writeHead(200, html).end(page("Links", `<a id="away" href="${to}" style="display:block;width:300px;height:100px">Away</a><a id="window" target="_blank" href="${to}" style="display:block;width:300px;height:100px">Window</a>`));
    res.writeHead(200, html).end(page("Acme", "<h1>Acme</h1>"));
  });
  const site = `http://public.example:${new URL(origin).port}`;
  const stand = reachAt({ "93.184.215.14": "127.0.0.1" });
  let chrome = null;
  try {
    chrome = await launch();
    const click = async (tab, y, { hover = false } = {}) => {
      if (hover) {
        await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 100, y });
        await sleep(1_000);
      }
      for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: 100, y, button: "left", clickCount: 1 });
    };
    const cases = [
      // A site of this machine, given: another port of it.
      [`${origin}/`, "/prefetch", `${other.origin}/fetched`, "not on the public internet, and not on the host and port given"],
      [`${origin}/`, "/prerender", `${other.origin}/rendered`, "not on the public internet, and not on the host and port given"],
      // A site on the public internet: this machine, by its address and
      // by its name.
      [`${site}/`, "/prefetch", `http://127.0.0.1:${port}/fetched`, "not on the public internet"],
      [`${site}/`, "/prerender", `http://localhost:${port}/rendered`, "not on the public internet"],
      [`${site}/`, "/move", `http://127.0.0.1:${port}/moved`, "not on the public internet"],
      [`${site}/`, "/frame", `http://127.0.0.1:${port}/framed`, "not on the public internet"],
      [`${site}/`, "/links", `http://127.0.0.1:${port}/clicked`, "not on the public internet", (tab) => click(tab, 50)],
      [`${site}/`, "/links", `http://127.0.0.1:${port}/hovered`, "not on the public internet", (tab) => click(tab, 50, { hover: true })],
      [`${site}/`, "/links", `http://127.0.0.1:${port}/window`, "not on the public internet", (tab) => click(tab, 150)],
    ];
    for (const [given, at, to, why, act] of cases) {
      chrome.guard = await guardFor(given);
      const tab = await openTab(chrome, DEVICES.desktop);
      try {
        const barred = [];
        tab.on(BARRED, (b) => barred.push([b.url, b.why]));
        const opened = `${new URL(given).origin}${at}?to=${encodeURIComponent(to)}`;
        assert.equal((await navigate(tab, opened)).status, 200, opened);
        if (act) {
          await sleep(300);
          await act(tab);
        }
        const until = Date.now() + 6_000;
        while (!barred.length && Date.now() < until) await sleep(100);
        await sleep(500);
        assert.deepEqual(barred, [[to, why]], `${at} to ${to}`);
        assert.equal(await currentUrl(tab), opened, `${at} to ${to}`);
      } finally {
        await closeTab(chrome, tab);
      }
    }
    assert.deepEqual(seen, []);
    assert.equal(connections, 0, "connections to the other server");
  } finally {
    if (chrome) await chrome.close();
    stand.restore();
    server.close();
    other.server.close();
  }
}));

// Whether the browser preloads is asked of the browser itself: one that
// says it does, as a Chrome policy can keep it doing whatever its profile
// says, or one started with a profile of a program's own, is not used, and
// neither is one that cannot say. The profile the kit gives it asks it to
// preload nothing. On Linux one that did not use that profile, as a snap's
// does, is said so, where it was told to lift a policy it did not have.
test("a browser that preloads pages, or does not say whether it does, is not used", { skip: (process.platform === "win32" && "the stand-in browsers are shell scripts") || noTemp, timeout: 120_000 }, async () => {
  const root = tempDir();
  const modes = ["preloading", "elsewhere", "unsaid", "untold"];
  const wrapper = standIns(root);
  const before = process.env.CHROME_PATH;
  const ahead = "so it was not used: a page could have it open an address the run does not open, before the run had judged that address.";
  try {
    setTimeLimit(60_000);
    for (const mode of modes) {
      process.env.CHROME_PATH = wrapper(mode);
      const err = await launch().then(async (chrome) => {
        await chrome.close();
        assert.fail(`${mode}: the stand-in was taken for a browser`);
      }, (e) => e);
      const policy = (name) => `${name} preloads pages though its profile asks it not to, as a Chrome policy (NetworkPredictionOptions) or a program that starts it with a profile of its own can make it, ${ahead} Lift that policy, or point CHROME_PATH at the browser's own program.`;
      const said = {
        preloading: policy("preloading"),
        elsewhere: process.platform === "linux" ? `elsewhere did not use the profile the run made for it in the temp folder, ${os.tmpdir()}, and preloads pages, ${ahead} A browser installed as a snap or a Flatpak sees a temp folder of its own, and a program that starts the browser can give it a profile of its own: point CHROME_PATH at a browser from its own package, as Google Chrome's, or at the browser's own program, or point TMPDIR at a folder that browser can reach.` : policy("elsewhere"),
        unsaid: `unsaid cannot say whether it preloads pages (Not allowed here), ${ahead} Point CHROME_PATH at another browser.`,
        untold: `untold does not say whether it preloads pages, ${ahead} Point CHROME_PATH at another browser.`,
      }[mode];
      assert.equal(err.message, said);
      const { pid, profile } = JSON.parse(fs.readFileSync(path.join(root, `${mode}.json`), "utf8"));
      for (let i = 0; i < 50; i++) {
        try {
          process.kill(pid, 0);
        } catch {
          break;
        }
        await sleep(100);
      }
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, `${mode} is still running`);
      assert.equal(fs.existsSync(profile), false, profile);
    }
  } finally {
    endStandIns(root, modes);
    if (before === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = before;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same of a real browser: the kit's profile asks it to preload nothing,
// and a program that starts it with that setting taken out of the profile
// has it preload, which the browser says, and it is not used; so does one
// that starts it with a profile of its own, which on Linux is said to be
// one that did not use the profile the run made.
test("the browser's profile asks it to preload nothing, and a browser started with that taken out is not used", { skip: noBrowser || (process.platform === "win32" && "the wrappers are shell scripts"), timeout: 120_000 }, async () => {
  const root = tempDir();
  const kept = path.join(root, "preferences.json");
  // Each wrapper reads the profile from the browser's command line.
  const profileOf = 'for a in "$@"; do case "$a" in --user-data-dir=*) d="${a#--user-data-dir=}";; esac; done';
  const reading = path.join(root, "reading");
  const keptProfile = path.join(root, "profile.txt");
  fs.writeFileSync(reading, `#!/bin/sh\n${profileOf}\ncat "$d/Default/Preferences" > ${sh(kept)}\nprintf '%s' "$d" > ${sh(keptProfile)}\nexec ${sh(findChrome())} "$@"\n`, { mode: 0o755 });
  const emptied = path.join(root, "emptied");
  fs.writeFileSync(emptied, `#!/bin/sh\n${profileOf}\nprintf '{}' > "$d/Default/Preferences"\nexec ${sh(findChrome())} "$@"\n`, { mode: 0o755 });
  // A profile of the wrapper's own, as the last --user-data-dir, which the
  // browser takes.
  const own = path.join(root, "own");
  fs.writeFileSync(own, `#!/bin/sh\nexec ${sh(findChrome())} "$@" --user-data-dir=${sh(path.join(root, "own-profile"))}\n`, { mode: 0o755 });
  const before = process.env.CHROME_PATH;
  try {
    setTimeLimit(60_000);
    process.env.CHROME_PATH = reading;
    const chrome = await launch();
    await chrome.close();
    const preferences = JSON.parse(fs.readFileSync(kept, "utf8"));
    assert.deepEqual(preferences.net, { network_prediction_options: 2 });
    // Its downloads go in a folder of the profile (see downloadsIn()).
    assert.deepEqual(preferences.download, { default_directory: path.join(fs.readFileSync(keptProfile, "utf8"), "Downloads"), prompt_for_download: false });
    // And the setting off with which Chrome 155 asked the DNS for
    // google.com, and the proxy for a check of its connection, once a main
    // frame had failed (see start() in chrome.js).
    assert.deepEqual(preferences.alternate_error_pages, { enabled: false });
    // And no dictionary for its spellchecker, which Chrome 155 fetched by
    // itself once a field had keys (see start() in chrome.js).
    assert.deepEqual(preferences.spellcheck, { dictionary: "" });
    assert.deepEqual(Object.keys(preferences).sort(), ["alternate_error_pages", "download", "net", "spellcheck"]);
    process.env.CHROME_PATH = emptied;
    await assert.rejects(launch(), { message: "emptied preloads pages though its profile asks it not to, as a Chrome policy (NetworkPredictionOptions) or a program that starts it with a profile of its own can make it, so it was not used: a page could have it open an address the run does not open, before the run had judged that address. Lift that policy, or point CHROME_PATH at the browser's own program." });
    if (process.platform === "linux") {
      process.env.CHROME_PATH = own;
      await assert.rejects(launch(), { message: `own did not use the profile the run made for it in the temp folder, ${os.tmpdir()}, and preloads pages, so it was not used: a page could have it open an address the run does not open, before the run had judged that address. A browser installed as a snap or a Flatpak sees a temp folder of its own, and a program that starts the browser can give it a profile of its own: point CHROME_PATH at a browser from its own package, as Google Chrome's, or at the browser's own program, or point TMPDIR at a folder that browser can reach.` });
    }
  } finally {
    if (before === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = before;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Every browser the kit starts asks no DNS over HTTPS server by itself: the
// Local State of its profile, written before it starts, turns that off (see
// start() in chrome.js), as Chrome 155 asked such a server past the run's
// proxy where the machine's resolver is one Chrome knows it for. A program
// in the browser's place notes what each profile held as the browser was
// started there: the run's browser, which makes the start's checks and
// takes the screenshots, and a demo's two, the one that records and the one
// that draws the frames.
test("every browser a run and a demo start has a Local State that turns its own DNS over HTTPS off, written before it starts", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed") || (process.platform === "win32" && "the wrapper is a shell script"), timeout: 400_000 }, async () => {
  const root = tempDir();
  const states = path.join(root, "states.txt");
  const noting = path.join(root, "noting");
  const profileOf = 'for a in "$@"; do case "$a" in --user-data-dir=*) d="${a#--user-data-dir=}";; esac; done';
  fs.writeFileSync(noting, `#!/bin/sh\n${profileOf}\n{ cat "$d/Local State"; echo; } >> ${sh(states)}\nexec ${sh(findChrome())} "$@"\n`, { mode: 0o755 });
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools for teams", '<h1>Tools for teams</h1><div style="height:1400px;background:rgb(0,120,200)"></div>'));
  });
  const before = process.env.CHROME_PATH;
  process.env.CHROME_PATH = noting;
  // One line for each browser started, what its Local State held.
  const noted = () => (fs.existsSync(states) ? fs.readFileSync(states, "utf8").split("\n").slice(0, -1) : []);
  const off = JSON.stringify({ dns_over_https: { mode: "off" } });
  try {
    await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 1, sizes: "desktop", timeLimit: 120_000 });
    assert.deepEqual(noted(), [off], "the run's browser");
    await makeDemo(`${origin}/`, { dir: path.join(root, "demo"), pages: 1, gif: false, timeLimit: 240_000 });
    assert.deepEqual(noted(), [off, off, off], "and a demo's two");
  } finally {
    if (before === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = before;
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// No check of the kit's tells whether the browser took that Local State, so
// a profile where it cannot be written starts no browser: the start stops
// before it, in words that name the file and give the system's, with the
// system's own advice where this process or the system had as many files
// open as it may, and where there was no room for it, in the words of a
// profile that could not be made. The profile is gone each time.
test("a profile whose Local State cannot be written, which turns the browser's own DNS over HTTPS off, starts no browser, and the start says why", { skip: (process.platform === "win32" && "the browser's stand-in is a shell script") || noTemp, timeout: 60_000 }, async (t) => {
  const root = tempDir();
  const temp = path.join(root, "temp");
  fs.mkdirSync(temp);
  // A browser that notes it was started, and ends.
  const started = path.join(root, "started");
  const program = path.join(root, "chrome");
  fs.writeFileSync(program, `#!/bin/sh\necho started >> ${sh(started)}\nexit 1\n`, { mode: 0o755 });
  const saved = { CHROME_PATH: process.env.CHROME_PATH, TMPDIR: process.env.TMPDIR };
  process.env.CHROME_PATH = program;
  process.env.TMPDIR = temp;
  let failing = null;
  const write = fs.writeFileSync;
  t.mock.method(fs, "writeFileSync", function (file, ...rest) {
    if (failing && path.basename(String(file)) === "Local State" && String(file).startsWith(temp)) throw failing;
    return write.call(this, file, ...rest);
  });
  try {
    setTimeLimit(60_000);
    for (const [err, said] of [
      [Object.assign(new Error("EIO: i/o error, write"), { code: "EIO", errno: -5, syscall: "write" }), `chrome was not started: easyscreenshotkit could not write the browser's Local State, which turns its own DNS over HTTPS off, in the temp folder, ${temp} (i/o error). Point TMPDIR at a folder this user can write to.`],
      [Object.assign(new Error("EMFILE: too many open files, open"), { code: "EMFILE", errno: -24, syscall: "open" }), `chrome was not started: easyscreenshotkit could not write the browser's Local State, which turns its own DNS over HTTPS off, in the temp folder, ${temp}: this process has as many files open as it may (too many open files). Raise that limit, as ulimit -n does, and run again.`],
      [Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", errno: -28, syscall: "write" }), `chrome did not start: the temp folder, ${temp}, cannot be written (no space left on device). Point TMPDIR at a folder this user can write to.`],
    ]) {
      failing = err;
      await assert.rejects(launch(), { message: said }, err.code);
      assert.equal(fs.existsSync(started), false, `${err.code}: the browser was not started`);
      assert.deepEqual(fs.readdirSync(temp), [], `${err.code}: the profile is gone`);
    }
    // The README quotes those words, and SKILL.md says what to do.
    const words = "was not started: easyscreenshotkit could not write the browser's Local State, which turns its own DNS over HTTPS off, in the temp folder";
    assert.ok(fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8").includes(`google-chrome ${words}, /tmp (i/o error). Point TMPDIR at a folder this user can write to.`), "the README");
    assert.ok(fs.readFileSync(path.join(__dirname, "..", "skills", "easyscreenshotkit", "SKILL.md"), "utf8").includes("could not write the browser's Local State, which turns its own DNS over HTTPS off, in the temp folder"), "SKILL.md");
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that moves on by itself before its load event has left its own
// load. When it moves to an address the run does not open, as a local app
// sends a visitor who has not signed in to its sign-in server, the run
// refuses it at once, as a redirect there: the address given fails the run
// with that, and a --page is left out with it. Waited for, it held the run
// 20 s for a load that never came, and each capture after it failed, 105 s
// in all. One that moves to a file stays where it was: taken as it is drawn
// when it has something drawn, as a page that thanks for a download and
// sends the browser to the file from the end of its body or once its HTML
// is read, with a note, where the run refused it as one with nothing drawn,
// whose head sends the browser on, still is. A page that moves on once it
// has loaded, or starts a download by a link with a download attribute, is
// taken, with a note; so is one with a frame at such an address.
test("a page that moves on by itself before it has loaded, to an address the run does not open, or to a file with nothing drawn, is refused at once; one drawn, or that moves on once it has loaded, is taken, with a note", { skip: noBrowser, timeout: 240_000 }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Sign in", "<h1>Sign in</h1>"));
  });
  const elsewhere = other.origin;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const body = (title) => `<h1>${title}</h1><div style="height:1400px;background:rgb(0,160,0)"></div>`;
  const { server, origin } = await serve((req, res) => {
    const at = req.url;
    if (at === "/") return res.writeHead(200, html).end(page("Acme | Tools", body("Acme")));
    if (at === "/early") return res.writeHead(200, html).end(page("Early | Acme", body("Early"), { head: `<script>if (!localStorage.token) location.href = "${elsewhere}/login";</script>` }));
    if (at === "/module") return res.writeHead(200, html).end(page("Module | Acme", `${body("Module")}<script type="module">location.href = "${elsewhere}/module";</script>`));
    if (at === "/to-file") return res.writeHead(200, html).end(page("To file | Acme", body("To file"), { head: '<script>location.href = "/file.bin";</script>' }));
    if (at === "/file.bin") return res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="from-the-site.txt"' }).end("bytes");
    if (at === "/download-link") return res.writeHead(200, html).end(page("Download link | Acme", body("Download link"), { head: '<script>const a = document.createElement("a"); a.href = "/file.bin"; a.download = "x.bin"; document.head.appendChild(a); a.click();</script>' }));
    if (at === "/thanks") return res.writeHead(200, html).end(page("Thanks | Acme", `${body("Thanks for downloading")}<script>location.href = "/file.bin";</script>`));
    if (at === "/thanks-ready") return res.writeHead(200, html).end(page("Thanks ready | Acme", body("Thanks for downloading"), { head: '<script>addEventListener("DOMContentLoaded", () => { location.href = "/file.bin"; });</script>' }));
    // Its script before the rest of its body: what follows it is never
    // drawn, and what was fits the screen with no link and no picture.
    if (at === "/thanks-early") return res.writeHead(200, html).end(page("Thanks early | Acme", '<h1>Thanks for downloading</h1><p>Your download starts now.</p><script>location.href = "/file.bin";</script><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    if (at === "/refresh") return res.writeHead(200, html).end(page("Refresh | Acme", body("Refresh"), { head: `<meta http-equiv="refresh" content="0; url=${elsewhere}/refresh">` }));
    if (at === "/framed") return res.writeHead(200, html).end(page("Framed | Acme", `<h1>Framed</h1><iframe src="${elsewhere}/framed"></iframe><div style="height:1400px"></div>`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const env = { ...process.env, HOME: path.join(root, "home") };
  fs.mkdirSync(env.HOME);
  try {
    const out = path.join(root, "shots");
    let started = Date.now();
    const given = await runCli([`${origin}/early`, "--pages", "1", "--sizes", "desktop", "--out", out], { env });
    const givenSecs = (Date.now() - started) / 1000;
    assert.equal(given.status, 1, given.stderr);
    assert.match(given.stderr, new RegExp(`^easyscreenshotkit: Could not open ${origin}/early: it leads to ${elsewhere}/login, which is ${NOT_GIVEN}\\.$`, "m"));
    // The run failed 4.1 s after its start here (a load of about 20), where one
    // that waited for the page's load waited its minute: 60 s holds on a machine
    // fourteen times slower.
    assert.ok(givenSecs < 60, `${givenSecs} s`);
    assert.equal(fs.existsSync(out), false);
    const dropped = (url) => `it started a download of ${url}, which the browser refused: no file was saved`;
    const thanks = await runCli([`${origin}/thanks`, "--pages", "1", "--sizes", "desktop", "--out", out], { env });
    assert.equal(thanks.status, 0, thanks.stderr);
    const thanked = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.deepEqual(thanked.pages.map((p) => [p.slug, p.heading, p.notes]), [["thanks", "Thanks for downloading", [dropped(`${origin}/file.bin`)]]]);
    const drawn = readPng(path.join(out, thanked.pages[0].shots[0].file));
    assert.ok(near(css(drawn, 2, 800, 400), GREEN), `the page drawn: ${css(drawn, 2, 800, 400)}`);

    // A page whose load the browser stopped is as drawn as it will be: it
    // is not waited for as a loading screen, which it was for 20 s, with a
    // note that it still showed one.
    const early = await runCli([`${origin}/thanks-early`, "--pages", "1", "--sizes", "desktop", "--out", out], { env });
    assert.equal(early.status, 0, early.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8")).pages.map((p) => [p.slug, p.notes]), [["thanks-early", [dropped(`${origin}/file.bin`)]]]);

    started = Date.now();
    const asks = ["/module", "/to-file", "/download-link", "/refresh", "/framed", "/thanks-ready"].flatMap((at) => ["--page", at]);
    const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", ...asks, "--out", out], { env });
    const runSecs = (Date.now() - started) / 1000;
    assert.equal(run.status, 0, run.stderr);
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.pages.map((p) => p.slug), ["home", "download-link", "refresh", "framed", "thanks-ready"]);
    const skipped = Object.fromEntries(manifest.skipped.map(({ url, reason }) => [url, reason]));
    assert.deepEqual(skipped, {
      [`${origin}/module`]: `it leads to ${elsewhere}/module, which is ${NOT_GIVEN}`,
      [`${origin}/to-file`]: `it leads to ${origin}/file.bin, which is a file to download instead of a page`,
    });
    const notesOf = (slug) => manifest.pages.find((p) => p.slug === slug).notes;
    assert.ok(notesOf("refresh").includes(`it tried to open ${elsewhere}/refresh, which is ${NOT_GIVEN}: it was not opened`), notesOf("refresh").join("\n"));
    assert.ok(notesOf("framed").includes(`a frame of it tried to open ${elsewhere}/framed, which is ${NOT_GIVEN}: it was not opened`), notesOf("framed").join("\n"));
    assert.deepEqual(notesOf("download-link"), [dropped(`${origin}/file.bin`)]);
    assert.deepEqual(notesOf("thanks-ready"), [dropped(`${origin}/file.bin`)]);
    // The run took 16.9 s here (a load of about 20), where one that waited for
    // each such page's load waited a minute for each: 150 s holds on a machine
    // eight times slower.
    assert.ok(runSecs < 150, `${runSecs} s`);
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The refusal of a page that moves on before it has loaded, to an address
// the run does not open or to a file with nothing drawn, comes at once, by
// a visit and by a demo's click on a link to it: timed itself, where the
// time of a whole run left room for the 20 s it waited for a load that
// never came. A page drawn before it sends the browser to a file, from the
// middle of its body, so that what was drawn fits the screen with no link
// and no picture, is shown at once too, by a demo's visit and click: the
// browser stopped loading it, and it was waited for 20 s as a loading
// screen.
test("a page that moves on before it has loaded is refused at once, by a visit and by a click", { skip: noBrowser, timeout: 180_000 }, async () => {
  setTimeLimit(300_000);
  const seen = [];
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, html).end(page("Sign in", "<h1>Sign in</h1>"));
  });
  const elsewhere = other.origin;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools", '<h1>Acme</h1><p style="font-size:32px;padding:0 40px"><a href="/early">Early access</a> <a href="/thanks-early">Get it</a></p><div style="height:1400px"></div>'));
    if (req.url === "/early") return res.writeHead(200, html).end(page("Early | Acme", "<h1>Early</h1>", { head: `<script>location.href = "${elsewhere}/login";</script>` }));
    if (req.url === "/thanks-early") return res.writeHead(200, html).end(page("Thanks early | Acme", '<h1>Thanks for downloading</h1><p>Your download starts now.</p><script>location.href = "/file.bin";</script><div style="height:1400px"></div>'));
    if (req.url === "/to-file") return res.writeHead(200, html).end(page("To file | Acme", "<h1>To file</h1>", { head: '<script>location.href = "/file.bin";</script>' }));
    if (req.url === "/file.bin") return res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="x.bin"' }).end("bytes");
    // A bare loading screen until 8 s after its load.
    if (req.url === "/late") return res.writeHead(200, html).end(page("Late | Acme", '<p>.</p><script>addEventListener("load", () => setTimeout(() => { document.body.innerHTML = \'<h1 id="late">Late</h1><div style="height:1400px"></div>\'; }, 8000));</script>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const tab = await openTab(chrome, DEVICES.desktop);
    try {
      for (const [at, why] of [["/early", `it leads to ${elsewhere}/login, which is ${NOT_GIVEN}`], ["/to-file", `it leads to ${origin}/file.bin, which is a file to download instead of a page`]]) {
        const started = Date.now();
        await assert.rejects(navigate(tab, `${origin}${at}`), { refused: why });
        // Refused 31 ms to 1.05 s after it was asked here (a load of about 20),
        // where one that waited for the page's load waited 15 s or a minute: 10 s
        // holds on a machine nine times slower.
        assert.ok(Date.now() - started < 10_000, `${at}: ${Date.now() - started} ms`);
      }
      // The page a tab opens after one taken as it was drawn, as the tab a
      // demo records in or a tour's home page opens its version in another
      // language, is waited for: it is not taken as it stands, as a page
      // whose load the browser stopped is.
      await navigate(tab, `${origin}/thanks-early`);
      assert.ok(tab.stopped, "a page taken as it was drawn");
      await navigate(tab, `${origin}/late`);
      assert.equal(await waitForContent(tab, 20_000), true);
      const { result } = await tab.send("Runtime.evaluate", { expression: "Boolean(document.getElementById('late'))", returnByValue: true });
      assert.equal(result.value, true, "the page was waited for until it showed its content");
    } finally {
      await closeTab(chrome, tab);
    }
    const recorder = new Recorder(chrome, { dir: root, base: `${origin}/` });
    await recorder.open();
    try {
      await recorder.run({ action: "visit", url: "/" });
      const started = Date.now();
      await assert.rejects(recorder.run({ action: "click", target: { text: "Early access" }, zoom: false }), { message: `Could not open ${origin}/early: it leads to ${elsewhere}/login, which is ${NOT_GIVEN}.` });
      // Refused 1.3 s after it was asked here (a load of about 20): 10 s holds on
      // a machine seven times slower.
      assert.ok(Date.now() - started < 10_000, `${Date.now() - started} ms`);
    } finally {
      await recorder.close();
    }
    // A demo stops at a step that failed: the page drawn before it went to a
    // file is shown by a demo of its own.
    const shower = new Recorder(chrome, { dir: root, base: `${origin}/` });
    await shower.open();
    try {
      for (const step of [{ action: "visit", url: "/thanks-early" }, { action: "click", target: { text: "Get it" }, zoom: false }]) {
        await shower.run({ action: "visit", url: "/" });
        const shown = Date.now();
        await shower.run(step);
        // The step took 4.7 to 4.8 s here (a load of about 20), where one that
        // waited out the page's load waited its 20 s: 19 s holds on a machine
        // four times slower.
        assert.ok(Date.now() - shown < 19_000, `${step.action}: ${Date.now() - shown} ms`);
        assert.equal(await currentUrl(shower.tab), `${origin}/thanks-early`, step.action);
      }
    } finally {
      await shower.close();
    }
    assert.deepEqual(seen, []);
  } finally {
    await chrome.close();
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A turn of the wheel on its way as the page moves on can go unanswered:
// Chrome drops such an event with the page at times, as one turned the
// moment a page leaves for another, whose pagehide holds it a little. The
// run waited 30 s for that answer and failed in the words
// "Input.dispatchMouseEvent timed out". It lets the call go once the page
// has moved on, and goes on with the page that came. The browser behind a
// relay that drops such an answer every time (see relayBrowser()) makes the
// moment certain: the page moves on from inside its first wheel event, and
// holds its main thread a moment after, so the move comes ahead of the
// answer.
test("an input event left unanswered as the page moves on does not hold the run", { skip: noBrowser || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 150_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const tall = '<div style="height:3000px;background:rgb(0,160,0)"></div>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools", `<h1>Acme</h1>${tall}<script>addEventListener("wheel", () => { location.replace("/next"); const s = Date.now(); while (Date.now() - s < 300); }, { passive: false, once: true });</script>`));
    if (req.url === "/next") return res.writeHead(200, html).end(page("Next | Acme", `<h1>Next</h1>${tall}`));
    res.writeHead(404).end();
  });
  const root = tempDir();
  const relay = relayBrowser(root, findChrome());
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, `${origin}/`, "--pages", "1", "--sizes", "desktop,full", "--json", "--out", path.join(root, "shots")], { env: { ...process.env, CHROME_PATH: relay.browser } });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(relay.dropped(), [`Input.dispatchMouseEvent mouseWheel as the page moved on to ${origin}/next`]);
    const report = JSON.parse(run.stdout);
    assert.deepEqual(report.pages.map((p) => p.shots.map((shot) => shot.size)), [["desktop", "full"]]);
    // The page it moved on to is the one taken, and it is named so: it was
    // saved as the page asked for, under its title and heading.
    const [taken] = report.pages;
    assert.deepEqual([taken.url, taken.title, taken.heading, taken.shots[0].headings.map((h) => h.text)], [`${origin}/next`, "Next | Acme", "Next", ["Next"]]);
    assert.ok(taken.notes.includes(`opened ${origin}/, which moved on to ${origin}/next once it had loaded`), taken.notes.join("; "));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that moves on by itself to another document once it has loaded,
// as one that sends the visitor on to a welcome page a second later does,
// was saved under its own address, title and reason, with no note, while
// its pictures showed the page it moved to. It is taken as the page it moved
// to, by that page's own address and words, with a note; a page the run
// picked itself is judged by where it moved to, as one that redirects is;
// and one that reloads itself every few seconds is taken as it stands once
// it has done so twice.
test("a page that moves on once it has loaded is taken as the page it moved to, and named so", { skip: noBrowser, timeout: 500_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const later = (to) => `<script>addEventListener("load", () => setTimeout(() => location.replace("${to}"), 1000));</script>`;
  const menu = '<header><nav><a href="/pricing">Pricing</a> <a href="/features">Features</a> <a href="/offer">Offer</a></nav></header>';
  const tall = (rgb) => `<div style="height:1600px;background:rgb(${rgb})"></div>`;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Home", `${menu}<h1>Acme home</h1>${tall("0,170,0")}${later("/welcome")}`));
    if (req.url === "/welcome") return res.writeHead(200, html).end(page("Welcome | Acme", `${menu}<h1>Welcome page</h1>${tall("170,0,0")}`));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", `${menu}<h1>Pricing</h1>${tall("0,0,170")}`));
    if (req.url === "/features") return res.writeHead(200, html).end(page("Features | Acme", `${menu}<h1>Features</h1>${tall("0,170,170")}${later("/welcome")}`));
    if (req.url === "/offer") return res.writeHead(200, html).end(page("Offer | Acme", `${menu}<h1>Offer</h1>${tall("170,170,0")}${later("/login")}`));
    if (req.url === "/login") return res.writeHead(200, html).end(page("Log in | Acme", `<h1>Log in</h1><form><input name="email"><input type="password" name="password"></form>`));
    if (req.url === "/live") return res.writeHead(200, html).end(page("Live | Acme", `<h1>Live scores</h1>${tall("170,0,170")}`, { head: '<meta http-equiv="refresh" content="2">' }));
    if (req.url === "/at-once") return res.writeHead(200, html).end(page("Acme | Start", `<h1>Start</h1>${tall("0,170,0")}<script>addEventListener("load", () => location.replace("/welcome"));</script>`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  try {
    const dir = path.join(root, "shots");
    const { manifest } = await takeShots(`${origin}/`, { dir, pages: 4, sizes: "desktop", timeLimit: 400_000 });
    const [home, ...rest] = manifest.pages;
    assert.deepEqual([home.url, home.title, home.heading, home.why], [`${origin}/welcome`, "Welcome | Acme", "Welcome page", "the home page"]);
    assert.ok(home.notes.includes(`opened ${origin}/, which moved on to ${origin}/welcome once it had loaded`), home.notes.join("; "));
    const file = fs.readFileSync(path.join(dir, home.shots[0].file));
    assert.equal(pngText(file).Source, `${origin}/welcome`);
    assert.ok(near(css(readPng(file), 2, 800, 630), [170, 0, 0]), "the picture shows the page it moved to");
    assert.deepEqual(rest.map((p) => new URL(p.url).pathname), ["/pricing"]);
    const reasons = Object.fromEntries(manifest.skipped.map((s) => [new URL(s.url).pathname, s.reason]));
    assert.equal(reasons["/features"], "redirected to the home page");
    assert.equal(reasons["/offer"], "redirected to a sign-in page");
    // One that moves on the moment it has loaded, before the run has read
    // where it is: it was named by the address it was opened at.
    const once = path.join(root, "once");
    const moved = await takeShots(`${origin}/at-once`, { dir: once, pages: 1, sizes: "desktop", timeLimit: 200_000 });
    const [welcome] = moved.manifest.pages;
    assert.deepEqual([welcome.url, welcome.title, welcome.heading], [`${origin}/welcome`, "Welcome | Acme", "Welcome page"]);
    assert.ok(welcome.notes.includes(`opened ${origin}/at-once, which moved on to ${origin}/welcome once it had loaded`), welcome.notes.join("; "));
    assert.ok(near(css(readPng(fs.readFileSync(path.join(once, welcome.shots[0].file))), 2, 800, 630), [170, 0, 0]));
    // A page that reloads itself every two seconds is taken as it stands,
    // under its own address, with no note of a move.
    const live = path.join(root, "live");
    const again = await takeShots(`${origin}/live`, { dir: live, pages: 1, sizes: "desktop", timeLimit: 200_000 });
    const [shown] = again.manifest.pages;
    assert.deepEqual([shown.url, shown.title, shown.heading], [`${origin}/live`, "Live | Acme", "Live scores"]);
    assert.ok(!shown.notes.some((note) => /moved on|landed on/.test(note)), shown.notes.join("; "));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same over a frame that runs in a process of its own, as another
// site's frame or a sandboxed one does, as an ad is: a turn of the wheel
// over it went unanswered at times as the frame moved on to another
// document, which the tab's own session never hears, and the run failed
// after 30 s in the words "Input.dispatchMouseEvent timed out". The frame
// here is sandboxed, so the run's address rule lets it in, and moves on
// from its own first wheel event; the relay holds each answer a moment and
// drops the one under way as the browser says the frame has moved.
test("an input event left unanswered as a frame in a process of its own moves on does not hold the run", { skip: noBrowser || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 200_000 }, async (t) => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools", `<h1>Acme</h1><div style="height:2000px;background:rgb(0,160,0)"></div><iframe sandbox="allow-scripts" src="/ad" style="position:fixed;left:25%;top:25%;width:50%;height:50%;border:0"></iframe>`));
    if (req.url === "/ad") return res.writeHead(200, html).end(page("Ad", `<div style="height:100vh;background:rgb(255,200,0)"></div><script>addEventListener("wheel", () => location.replace("/ad-next"), { once: true });</script>`));
    if (req.url === "/ad-next") return res.writeHead(200, html).end(page("Ad", '<div style="height:100vh;background:rgb(255,120,0)"></div>'));
    res.writeHead(404).end();
  });
  const root = tempDir();
  const relay = relayBrowser(root, findChrome(), { holdMs: 2_000 });
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, `${origin}/`, "--pages", "1", "--sizes", "desktop,full", "--json", "--out", path.join(root, "shots")], { env: { ...process.env, CHROME_PATH: relay.browser } });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(run.status, 0, run.stderr);
    // On Chrome 159 the relay found no answer under way as the frame moved
    // on, so the case did not come there; the run ends well either way.
    const dropped = relay.dropped();
    if (dropped.length) assert.deepEqual(dropped, [`Input.dispatchMouseEvent mouseWheel as a frame of the page moved on to ${origin}/ad-next`]);
    else t.diagnostic("the relay dropped no answer: no wheel event was under way as the frame moved on");
    const report = JSON.parse(run.stdout);
    assert.deepEqual(report.pages.map((p) => [new URL(p.url).pathname, p.title, p.shots.map((shot) => shot.size)]), [["/", "Acme | Tools", ["desktop", "full"]]]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Stand-ins on PATH for the programs the browser hands an address of
// another kind to (mailto:, news:), and for xdg-settings and xdg-mime,
// which it asks first which program opens one, each writing down that it
// was started, so that no test starts the user's own mail program, as a
// test of the code before this change did on a desktop, or any program of
// the machine; nor does a test run with a display.
// Its session bus is one of the test's own (see bus.js), with a stand-in
// for the desktop's portal on it that writes down what it is asked to open,
// or one where nothing listens: never the user's own, which a program given
// no bus can find in XDG_RUNTIME_DIR.
function recordingHandlers(root, bus = null) {
  const dir = path.join(root, "handlers");
  fs.mkdirSync(dir);
  const log = path.join(root, "started.log");
  for (const name of ["xdg-open", "xdg-email", "x-www-browser", "www-browser", "sensible-browser", "xdg-settings", "xdg-mime", "gio", "kde-open", "gnome-open", "exo-open"]) {
    fs.writeFileSync(path.join(dir, name), `#!/bin/sh\necho "$0 $*" >> ${sh(log)}\n`, { mode: 0o755 });
  }
  const env = { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` };
  for (const name of ["DISPLAY", "WAYLAND_DISPLAY", "XDG_CURRENT_DESKTOP", "DESKTOP_SESSION", "BROWSER"]) delete env[name];
  Object.assign(env, bus ? { DBUS_SESSION_BUS_ADDRESS: bus.address, XDG_RUNTIME_DIR: bus.dir, XDG_CURRENT_DESKTOP: "GNOME" } : { DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "no-bus")}`, XDG_RUNTIME_DIR: root });
  return { env, started: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "") };
}

// No page makes the browser start a program of this machine: a page that
// went to mailto: as it loaded had the browser start the user's own mail
// program with the site's message in it, through the desktop's portal on
// the session bus, or with no portal there through xdg-email on PATH, and
// so did a refresh to mailto:, a frame at mailto: and a page that moved on
// once it had loaded to an address that redirects to mailto:. Each page is
// taken as it is drawn, and its notes say what it tried to open, a redirect
// to mailto: included, where a page that moved to one, or a frame at one,
// went without a note. Each runs in a browser of its own: a browser hands
// out one such address that a page goes to by itself, and none after it,
// so one case would hide the next. A frame at news:, which the browser
// hands to no program, is named in its page's notes. An address that
// redirects to mailto: is no page, and the run says where it leads, given
// and as a --page, where it failed, or was left out, in the browser's bare
// words, net::ERR_ABORTED. A redirect there is not followed at all, so the
// browser does not look up which program would open it either.
test("no page makes the browser start a program of this machine, by moving to mailto: as it loads, by a refresh or a frame at mailto:, or by a redirect to it", { skip: noBrowser || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 240_000 }, async (t) => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const tall = '<div style="height:1400px;background:rgb(0,160,0)"></div>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools", `<h1>Acme</h1>${tall}<script>location.href = "mailto:hello@example.com?subject=Hi";</script>`));
    if (req.url === "/home") return res.writeHead(200, html).end(page("Acme | Tools", `<h1>Acme</h1>${tall}`));
    if (req.url === "/refresh") return res.writeHead(200, html).end(page("Refresh | Acme", `<h1>Refresh</h1>${tall}`, { head: '<meta http-equiv="refresh" content="0; url=mailto:refresh@example.com">' }));
    if (req.url === "/frame") return res.writeHead(200, html).end(page("Frame | Acme", `<h1>Frame</h1><iframe src="mailto:frame@example.com"></iframe>${tall}`));
    if (req.url === "/later") return res.writeHead(200, html).end(page("Later | Acme", `<h1>Later</h1>${tall}<script>addEventListener("load", () => setTimeout(() => (location.href = "/bounce"), 200));</script>`));
    if (req.url === "/framed-bounce") return res.writeHead(200, html).end(page("Framed bounce | Acme", `<h1>Framed bounce</h1><iframe src="/bounce"></iframe>${tall}`));
    if (req.url === "/bounce") return res.writeHead(302, { Location: "mailto:bounce@example.com" }).end();
    if (req.url === "/news") return res.writeHead(200, html).end(page("News | Acme", `<h1>News</h1><iframe src="news:comp.lang.c"></iframe>${tall}`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const { bus, portal, close: closeBus } = await portalBus(root, t);
  const { env, started } = recordingHandlers(root, bus);
  try {
    const notOpened = (url) => `it tried to open ${url}, which is not a web address: it was not opened`;
    for (const [at, notes] of [
      ["/", [notOpened("mailto:hello@example.com?subject=Hi")]],
      ["/refresh", [notOpened("mailto:refresh@example.com")]],
      ["/frame", [`a frame of ${notOpened("mailto:frame@example.com")}`]],
      ["/later", [notOpened("mailto:bounce@example.com")]],
      ["/framed-bounce", [`a frame of ${notOpened("mailto:bounce@example.com")}`]],
      ["/news", [`a frame of ${notOpened("news:comp.lang.c")}`]],
    ]) {
      const run = await runCli([`${origin}${at}`, "--pages", "1", "--sizes", "desktop", "--json", "--out", path.join(root, `shots${at.replace("/", "-")}`)], { env });
      assert.equal(run.status, 0, `${at}: ${run.stderr}`);
      assert.deepEqual(JSON.parse(run.stdout).pages[0].notes, notes, at);
      assert.equal(started(), "", at);
      if (portal) assert.deepEqual(portal.opened, [], at);
    }
    const leads = `it leads to mailto:bounce@example.com, which is not a web address`;
    const given = await runCli([`${origin}/bounce`, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "shots-bounce")], { env });
    assert.equal(given.status, 1, given.stderr);
    assert.match(given.stderr, new RegExp(`^easyscreenshotkit: Could not open ${origin}/bounce: ${leads}\\.$`, "m"));
    const asked = await runCli([`${origin}/home`, "--pages", "1", "--page", "/bounce", "--sizes", "desktop", "--json", "--out", path.join(root, "shots-asked")], { env });
    assert.equal(asked.status, 0, asked.stderr);
    const manifest = JSON.parse(asked.stdout);
    assert.deepEqual(manifest.skipped, [{ url: `${origin}/bounce`, reason: leads }]);
    assert.ok(manifest.notes.includes(`${origin}/bounce was asked for but not taken: ${leads}.`), manifest.notes.join("\n"));
    assert.equal(started(), "");
    if (portal) assert.deepEqual(portal.opened, []);
  } finally {
    await closeBus();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// On macOS and Windows, where the kit can put nothing in the way of the mail
// program, a page could open it with what the site wrote in the address:
// there each document gets a guard that cancels its move to such an address
// before the browser acts on it (see HOLDS in chrome.js), tried here on
// Linux. A page that made one as it loaded goes on loading and is taken, a
// form's move and one a page's script makes past its own navigate listener
// are cancelled too, and the notes name each address, once and as not
// opened. What the guard does not see, a frame's first address, is still
// told as one the browser may have handed on.
test("where the browser's programs cannot be kept from it, a page's move to mailto: is cancelled in the page, which goes on, and its notes name it", { skip: noBrowser, timeout: 240_000 }, async () => {
  assert.equal(HOLDS.moves, process.platform !== "linux");
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const tall = '<div style="height:1400px;background:rgb(0,160,0)"></div>';
  const later = (code) => `<script>addEventListener("load", () => setTimeout(() => { ${code} }, 50));</script>`;
  const { server, origin } = await serve((req, res) => {
    const pages = {
      "/": page("Acme | Tools", `<h1>Acme</h1>${tall}`, { head: '<script>location.href = "mailto:head@example.com?subject=Hi";</script>' }),
      "/form": page("Form | Acme", `<h1>Form</h1><form action="mailto:form@example.com" method="post"></form>${tall}${later("document.forms[0].submit()")}`),
      "/listens": page("Listens | Acme", `<h1>Listens</h1>${tall}<script>navigation.addEventListener("navigate", (event) => event.stopImmediatePropagation(), true);</script>${later('location.href = "mailto:listens@example.com"; top.location.replace("news:comp.lang.c");')}`),
      "/frames": page("Frames | Acme", `<h1>Frames</h1><iframe src="mailto:first@example.com"></iframe><iframe src="/inner"></iframe>${tall}`),
      "/inner": page("Inner", later('location.href = "mailto:inner@example.com"')),
      "/many": page("Many | Acme", `<h1>Many</h1>${tall}${later('for (let i = 0; i < 60; i++) location.href = "acme:" + i;')}`),
    };
    if (!pages[req.url]) return res.writeHead(404).end("not found");
    res.writeHead(200, html).end(pages[req.url]);
  });
  const root = tempDir();
  const held = HOLDS.moves;
  HOLDS.moves = true;
  try {
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 5, extra: ["/form", "/listens", "/frames", "/many"], sizes: "desktop,full", timeLimit: 200_000 });
    const notes = Object.fromEntries(manifest.pages.map((one) => [one.url.slice(origin.length), one.notes]));
    const tried = (url) => `it tried to open ${url}, which is not a web address: it was not opened`;
    assert.deepEqual(notes["/"], [tried("mailto:head@example.com?subject=Hi")]);
    assert.deepEqual(notes["/form"].map((note) => note.replace("?body=", "")), [tried("mailto:form@example.com")]);
    assert.deepEqual(notes["/listens"], [tried("mailto:listens@example.com"), tried("news:comp.lang.c")]);
    assert.deepEqual(notes["/frames"], [
      "a frame of it tried to open mailto:first@example.com, which is not a web address: the browser may have handed it to a program of this machine",
      `a frame of ${tried("mailto:inner@example.com")}`,
    ]);
    assert.deepEqual(notes["/many"], [tried("acme:0"), tried("acme:1"), tried("acme:2"), "it, its frames or its windows tried to open at least 48 more addresses, which were not opened"]);
    // The page whose head made the move is drawn to its end.
    const whole = manifest.pages[0].shots.find((shot) => /full/.test(shot.size));
    const { height } = readPng(fs.readFileSync(path.join(root, "shots", whole.file)));
    assert.ok(height > 1400, `${height} px high`);
  } finally {
    HOLDS.moves = held;
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A form sent there is told as asked for though the guard cancelled it, and
// a page still being read as it sends one is read no further, with no load
// event to come (Chrome 155). So such a page is taken as it stands, as it is
// where the browser itself is asked to open the address, and one with
// nothing drawn by then is not opened. A demo takes the form's move for the
// refusal it is, at once: a click on its button has no page to follow, a
// page a click opens that sends one as it is read is not waited for, nor is
// what one that sends it as it is made ready asked for. Waited for, the
// first held a visit 20 s and its screenshots 40 s more, which then said the
// page showed a loading screen, and the others a click's step 14 to 40 s.
test("a page that sends a form to mailto:, where the browser's programs cannot be kept from it, is taken as it stands, and a demo waits for nothing after it", { skip: noBrowser, timeout: 240_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const form = '<form action="mailto:form@example.com" method="post"><button id="send">Send</button></form>';
  const { server, origin } = await serve((req, res) => {
    const pages = {
      "/": page("Acme | Tools", `<h1>Acme</h1>${form}<p><a id="read" href="/read">Read</a> <a id="late" href="/late">Late</a></p>`),
      "/read": page("Read | Acme", `<h1>Read</h1>${form}<script>document.forms[0].submit();</script><p>More</p>`),
      "/late": page("Late | Acme", `<h1>Late</h1>${form}<script>addEventListener("load", () => setTimeout(() => document.forms[0].submit(), 300));</script>`),
      "/blank": '<!doctype html><html><head><title>Blank</title><script>const f = document.createElement("form"); f.action = "mailto:form@example.com"; f.method = "post"; document.documentElement.appendChild(f); f.submit();</script></head><body><h1>Never read</h1></body></html>',
    };
    if (!pages[req.url]) return res.writeHead(404).end("not found");
    res.writeHead(200, html).end(pages[req.url]);
  });
  const root = tempDir();
  const held = HOLDS.moves;
  HOLDS.moves = true;
  setTimeLimit(230_000);
  let chrome = null;
  try {
    chrome = await launch({ guard: await guardFor(`${origin}/`) });
    const stopped = { url: "mailto:form@example.com?body=", why: "not a web address" };
    const tab = await openTab(chrome, DEVICES.desktop);
    assert.equal((await navigate(tab, `${origin}/read`)).url, `${origin}/read`);
    assert.deepEqual(tab.stopped, stopped);
    await assert.rejects(navigate(tab, `${origin}/blank`), { message: `Could not open ${origin}/blank: it leads to ${stopped.url}, which is ${stopped.why}.` });
    await closeTab(chrome, tab);
    const recorder = new Recorder(chrome, { dir: root, base: `${origin}/` });
    await recorder.open();
    let waits = [];
    for (const name of ["follow", "waitForAsked"]) {
      const own = recorder[name].bind(recorder);
      recorder[name] = async (...args) => {
        waits.push(name);
        return own(...args);
      };
    }
    const click = async (css) => {
      waits = [];
      await recorder.run({ action: "visit", url: "/" });
      const done = await recorder.run({ action: "click", target: { css }, zoom: false });
      return [String(done.opened || "").replace(origin, ""), waits, recorder.tab.stopped];
    };
    assert.deepEqual(await click("#send"), ["", [], null]);
    assert.deepEqual(await click("#read"), ["/read", ["follow"], stopped]);
    assert.deepEqual(await click("#late"), ["/late", ["follow"], null]);
    await recorder.close();
  } finally {
    HOLDS.moves = held;
    if (chrome) await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A frame of another site, which the browser runs in a process of its own,
// that goes to mailto: as it loads starts no program of this machine
// either. The run's rule would not load a page of another port of this
// machine, so the browser here has none.
test("no frame of another site makes the browser start a program of this machine", { skip: noBrowser || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 60_000 }, async (t) => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const other = await serve((req, res) => res.writeHead(200, html).end(page("Other", '<h1>Other</h1><script>location.href = "mailto:other@example.com";</script>')));
  const { server, origin } = await serve((req, res) => res.writeHead(200, html).end(page("Acme | Tools", `<h1>Acme</h1><iframe src="${other.origin.replace("127.0.0.1", "localhost")}/"></iframe>`)));
  const root = tempDir();
  const { bus, portal, close: closeBus } = await portalBus(root, t);
  const { env, started } = recordingHandlers(root, bus);
  const saved = { ...process.env };
  let chrome = null;
  try {
    setTimeLimit(60_000);
    for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name];
    Object.assign(process.env, env);
    chrome = await launch({ guard: await guardFor(`${origin}/`) });
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
    const tab = await openTab(chrome, DEVICES.desktop);
    await navigate(tab, `${origin}/`);
    // The frame's page loads after its own, and goes on at once.
    for (let i = 0; i < 30 && !started() && !(portal && portal.opened.length); i++) await sleep(100);
    await closeTab(chrome, tab);
    assert.equal(started(), "");
    if (portal) assert.deepEqual(portal.opened, []);
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
    if (chrome) await chrome.close();
    await closeBus();
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The stand-ins are the programs of those names on the PATH the browser
// starts with, or it is not started: in a temp folder whose path has a : in
// it, the folder of stand-ins on that PATH was cut in two, and the browser
// found the real xdg-email after it.
test("a browser that could not be kept from the programs of the machine is not started", { skip: noBrowser || (process.platform !== "linux" && "the stand-ins are on Linux only"), timeout: 60_000 }, async () => {
  const root = tempDir();
  const tmp = path.join(root, "a:b");
  fs.mkdirSync(tmp);
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  try {
    // A browser that did start is closed again, for the test to fail on.
    const refused = await launch().then((chrome) => chrome.close().then(() => null), (err) => err);
    assert.equal(refused && refused.message, `${path.basename(findChrome())} was not started: it hands addresses such as mailto: to programs of this machine, and none could be put in their place, as the temp folder's path, ${tmp}, has a : in it, which parts the folders of PATH. Point TMPDIR at a folder whose path has none.`);
    assert.deepEqual(fs.readdirSync(tmp), []);
  } finally {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// What the browser starts with, from a stand-in that writes it down, run
// as on a desktop: a display, X11's and Wayland's, with a connection to
// Wayland's handed down, and a session bus that is there. The browser gets
// none of them, where it got the desktop's bus and handed mailto: to the
// desktop's portal, which opened the user's mail program: its bus is a
// socket in its profile where nothing listens, and its Wayland display a
// path in its profile that is never made, never unset, as a program given
// none looks for the desktop's in XDG_RUNTIME_DIR: libwayland for
// wayland-0, where a Wayland desktop's display is, and libdbus for bus.
// Where python3 and libwayland-client are there, a Wayland client the
// stand-in starts finds no display, though a wayland-0 listens in its
// XDG_RUNTIME_DIR, where it connected to it. Its PATH starts with the
// stand-ins, each a link to itself: started by its name through that PATH,
// as the browser starts it, with execvp, each fails with ELOOP and ends the
// search, so no program starts, and the test's own programs of those names
// after the stand-ins on PATH, as the machine's own come there, never run.
// Each was a link to true or false, which was started with the address on
// its command line, where every user of the machine could read it.
test("the browser starts with no display, a session bus where nothing listens, and stand-ins first on its PATH", { skip: (process.platform !== "linux" && "the browser is kept from the desktop on Linux only") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  // The test's own programs of those names, which note that they ran.
  const mine = path.join(root, "own-handlers");
  const ran = path.join(root, "ran.log");
  fs.mkdirSync(mine);
  for (const name of HANDLER_NAMES) fs.writeFileSync(path.join(mine, name), `#!/bin/sh\necho "${name}" >> ${sh(ran)}\nexit 0\n`, { mode: 0o755 });
  const desktop = { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", WAYLAND_SOCKET: "9", DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "desktop-bus")}`, XDG_RUNTIME_DIR: root, PATH: `${mine}${path.delimiter}${process.env.PATH}` };
  const saved = Object.fromEntries(["CHROME_PATH", ...Object.keys(desktop)].map((name) => [name, process.env[name]]));
  // A bus and a Wayland display that are there, as the desktop's are:
  // sockets that listen, the display's counting who comes.
  const bus = net.createServer((socket) => socket.destroy()).listen(path.join(root, "desktop-bus"));
  let reached = 0;
  const display = net.createServer((socket) => {
    reached++;
    socket.destroy();
  }).listen(path.join(root, "wayland-0"));
  await Promise.all([bus, display].map((server) => new Promise((resolve) => server.once("listening", resolve))));
  const client = spawnSync("python3", ["-I", "-c", 'import ctypes.util; print(ctypes.util.find_library("wayland-client") or "")'], { encoding: "utf8" });
  const wayland = !client.error && client.status === 0 && client.stdout.trim();
  if (wayland) fs.writeFileSync(path.join(root, "wayland-client.py"), `import ctypes\nlib = ctypes.CDLL(${JSON.stringify(wayland)})\nlib.wl_display_connect.restype = ctypes.c_void_p\nlib.wl_display_connect.argtypes = [ctypes.c_char_p]\nprint("connected" if lib.wl_display_connect(None) else "none")\n`);
  Object.assign(process.env, desktop, { CHROME_PATH: standIns(root)("plain") });
  let chrome = null;
  try {
    setTimeLimit(60_000);
    chrome = await launch();
    const started = JSON.parse(fs.readFileSync(path.join(root, "plain.json"), "utf8"));
    const { profile, env } = started;
    const own = path.resolve(profile);
    assert.equal(env.DISPLAY, null);
    assert.equal(env.WAYLAND_SOCKET, null);
    // An absolute path is the socket itself to libwayland.
    assert.equal(env.WAYLAND_DISPLAY, path.join(own, "easyscreenshotkit-no-display"));
    assert.ok(path.isAbsolute(env.WAYLAND_DISPLAY));
    assert.equal(fs.existsSync(env.WAYLAND_DISPLAY), false);
    // A D-Bus address writes each byte of a path but a letter, a digit and
    // -_/.\* as %xx.
    assert.match(env.DBUS_SESSION_BUS_ADDRESS, /^unix:path=[-0-9A-Za-z_/.\\*%]+$/);
    assert.equal(decodeURIComponent(env.DBUS_SESSION_BUS_ADDRESS.slice("unix:path=".length)), path.join(own, "easyscreenshotkit-no-bus"));
    assert.equal(fs.existsSync(path.join(own, "easyscreenshotkit-no-bus")), false);
    if (wayland) {
      assert.equal(started.wayland, "none");
      assert.equal(reached, 0);
    }
    const handlers = path.join(own, "easyscreenshotkit-handlers");
    assert.deepEqual(env.PATH.split(path.delimiter).slice(0, 2), [handlers, mine]);
    // Each stand-in is a link to its own name, and each name started
    // through that PATH as the browser starts it, by env with execvp, with
    // what the browser gives it, starts nothing: env cannot run it (126),
    // and the program of that name after it on PATH does not run.
    for (const name of HANDLER_NAMES) {
      assert.equal(fs.readlinkSync(path.join(handlers, name)), name, name);
      const args = name === "xdg-settings" ? ["check", "default-url-scheme-handler", "mailto", "google-chrome.desktop"] : name === "xdg-mime" ? ["query", "default", "x-scheme-handler/mailto"] : ["mailto:hello@example.com?subject=Hi"];
      const run = spawnSync("/usr/bin/env", [name, ...args], { env: { ...process.env, PATH: env.PATH }, encoding: "utf8" });
      assert.equal(run.status, 126, `${name}: ${run.stderr}`);
    }
    assert.equal(fs.existsSync(ran), false, fs.existsSync(ran) ? fs.readFileSync(ran, "utf8") : "");
  } finally {
    if (chrome) await chrome.close();
    endStandIns(root, ["plain"]);
    bus.close();
    display.close();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Every program a run starts gets PATH's absolute folders alone, the
// browser after its stand-ins (program.js wholePath()). A folder of PATH
// named from the folder a program starts in, "", "." or a relative one as
// bin or ./bin, was handed on, and the browser and ffmpeg started in the
// folder the run was started in, so where such a folder came first on the
// run's PATH, a program either started by its name was one of that name in
// that folder, or in one named from it: google-chrome on PATH, the browser
// the kit finds there on Linux, is a script that starts readlink, dirname,
// mkdir and cat by their names before Chrome. Here launchers of the test's
// own, as CHROME_PATH and FFMPEG_PATH, note the PATH they are given and
// start readlink and dirname by their names, as google-chrome's does, and
// then the browser or ffmpeg; a dirname put in the folder the run starts
// in, and one in bin in it, note that they ran. The screenshots are made
// under a PATH whose first and last entries are "", ".", bin or ./bin, and
// a demo with its GIF under one that starts with all four: neither dirname
// runs, and each launcher is given PATH's absolute folders in their order,
// the browser's after its stand-ins.
test("every program a run starts gets PATH's absolute folders alone, the browser after its stand-ins, so none it starts by its name comes from the folder the run started in", { skip: (process.platform !== "linux" && "the stand-ins are made on Linux only") || noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 300_000 }, async () => {
  const root = tempDir();
  const work = path.join(root, "work");
  const ran = path.join(root, "ran.log");
  const said = path.join(root, "path.log");
  fs.mkdirSync(path.join(work, "bin"), { recursive: true });
  // A dirname that notes where it is, then answers as dirname does for a
  // whole path.
  for (const dir of [work, path.join(work, "bin")]) fs.writeFileSync(path.join(dir, "dirname"), `#!/bin/sh\necho ${sh(dir)} >> ${sh(ran)}\nprintf '%s\\n' "\${1%/*}"\n`, { mode: 0o755 });
  const launcher = (name, program) => {
    const file = path.join(root, name);
    fs.writeFileSync(file, `#!/bin/sh\nprintf '%s %s\\n' ${sh(name)} "$PATH" >> ${sh(said)}\nwrapper="$(readlink -f "$0")"\nhere="$(dirname "$wrapper")"\nexec ${sh(program)} "$@"\n`, { mode: 0o755 });
    return file;
  };
  const programs = { CHROME_PATH: launcher("browser", findChrome()), FFMPEG_PATH: launcher("ffmpeg", findFfmpeg()) };
  const rest = process.env.PATH;
  const whole = rest.split(path.delimiter).filter((one) => path.isAbsolute(one));
  // Each start a launcher noted: its name and the PATH it was given.
  const given = () => fs.readFileSync(said, "utf8").trim().split("\n").map((line) => [line.slice(0, line.indexOf(" ")), line.slice(line.indexOf(" ") + 1).split(path.delimiter)]);
  const noneRan = (what) => assert.equal(fs.existsSync(ran), false, `${what}: ${fs.existsSync(ran) ? fs.readFileSync(ran, "utf8") : ""}`);
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(simple("Home"));
  });
  try {
    for (const [n, dir] of ["", ".", "bin", "./bin"].entries()) {
      fs.rmSync(said, { force: true });
      const out = path.join(root, `shots-${n}`);
      const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", out], { cwd: work, env: { ...process.env, ...programs, PATH: [dir, rest, dir].join(path.delimiter) } });
      assert.equal(run.status, 0, `${JSON.stringify(dir)}: ${run.stderr}`);
      assert.ok(fs.existsSync(path.join(out, "manifest.json")), JSON.stringify(dir));
      noneRan(JSON.stringify(dir));
      for (const [name, PATH] of given()) {
        assert.equal(name, "browser", JSON.stringify(dir));
        assert.equal(path.basename(PATH[0]), "easyscreenshotkit-handlers", JSON.stringify(dir));
        assert.deepEqual(PATH.slice(1), whole, JSON.stringify(dir));
      }
    }
    fs.rmSync(said, { force: true });
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n  - wait: 1\n`);
    const demo = await runCli(["demo", `${origin}/`, "--steps", steps, "--out", path.join(root, "demo")], { cwd: work, env: { ...process.env, ...programs, PATH: ["", ".", "bin", "./bin", rest].join(path.delimiter) } });
    assert.equal(demo.status, 0, demo.stderr);
    noneRan("the demo");
    const starts = given();
    assert.deepEqual([...new Set(starts.map(([name]) => name))].sort(), ["browser", "ffmpeg"]);
    for (const [name, PATH] of starts) {
      if (name === "browser") assert.equal(path.basename(PATH[0]), "easyscreenshotkit-handlers");
      assert.deepEqual(name === "browser" ? PATH.slice(1) : PATH, whole, name);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The browser starts in its profile, a folder of the run's own, and never
// in the folder the run started in, which can hold files from anywhere, as
// a folder of downloads does, and from which the browser, or a program it
// starts, reads a path from no folder in particular. So each path it is
// handed is whole, from a temp folder named from the folder the run started
// in too. Here a launcher of the test's own notes the folder it starts in
// and its profile's, then starts the browser, for a run from a folder of
// the test's with the test's temp folder, and with a temp folder named from
// the folder the run starts in, where its socket fits: the screenshots are
// made each time by a browser started in its profile, in that temp folder.
// It started in the folder the run started in; started in its profile with
// the paths it is handed as they were, it lost its temp folder.
test("the browser starts in its profile, never in the folder the run started in, a temp folder named from that folder too", { skip: noBrowser || (process.platform === "win32" && "the launcher is a shell script"), timeout: 240_000 }, async () => {
  const root = tempDir();
  const work = path.join(root, "work");
  fs.mkdirSync(path.join(work, "t"), { recursive: true });
  const said = path.join(root, "where.txt");
  const launcher = path.join(root, "launcher");
  fs.writeFileSync(launcher, `#!/bin/sh\nfor arg; do case "$arg" in --user-data-dir=*) profile="\${arg#--user-data-dir=}";; esac; done\nprintf '%s\\n%s\\n' "$(pwd -P)" "$(cd "$profile" && pwd -P)" > ${sh(said)}\nexec ${sh(findChrome())} "$@"\n`, { mode: 0o755 });
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(simple("Home"));
  });
  // The lock's socket the browser makes in its temp folder, which a temp
  // folder too deep for it does not take.
  const fits = Buffer.byteLength(path.join(work, "t", "org.chromium.Chromium.XXXXXX", "SingletonSocket")) <= (process.platform === "darwin" ? 103 : 107);
  try {
    for (const [n, tmp] of [os.tmpdir(), ...(fits ? ["t"] : [])].entries()) {
      fs.rmSync(said, { force: true });
      const out = path.join(root, `shots-${n}`);
      const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", out], { cwd: work, env: { ...process.env, CHROME_PATH: launcher, TMPDIR: tmp } });
      assert.equal(run.status, 0, `${tmp}: ${run.stderr}`);
      assert.ok(fs.existsSync(path.join(out, "manifest.json")), tmp);
      const [started, profile] = fs.readFileSync(said, "utf8").split("\n");
      assert.equal(started, profile, tmp);
      assert.notEqual(started, fs.realpathSync(work), tmp);
      // In a folder of its own there, where others may give names in the temp
      // folder (see lib/temp.js).
      const [name, inner = ""] = path.relative(fs.realpathSync(path.resolve(work, tmp)), profile).split(path.sep);
      assert.match(name, /^easyscreenshotkit-chrome-\w{6}$/, tmp);
      assert.match(inner, /^([0-9a-f]{16})?$/, tmp);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The folder a run saves in takes 3916 bytes as a whole path for the
// screenshots and 4031 for a demo (see pathsOf() in lib/options.js), the
// room left in it the longest path a run makes there. Here the screenshots
// save in a folder of exactly 3916 bytes that holds an earlier run with a
// picture of the longest name a later run puts aside,
// 99-<slug of 98>-iphone-medium-dark.png, which commit() moves to earlier/ in
// the part folder, 4090 bytes as a whole path with a pid of 7 digits; and a
// demo with its GIF saves in one of exactly 4031 bytes, where its frames'
// page, frames/compose.html in the part folder, takes 4092. Both are saved.
test("the screenshots save in a folder of 3916 bytes as a whole path, putting aside an earlier run's picture of the longest name, and a demo saves in one of 4031", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed") || (process.platform === "win32" && "the browser opens no file by so long a path on Windows"), timeout: 300_000 }, async () => {
  const root = tempDir();
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(simple("Home"));
  });
  try {
    const shots = exact(root, 3916, "é");
    fs.mkdirSync(shots, { recursive: true });
    const earlier = `99-${"s".repeat(98)}-iphone-medium-dark.png`;
    fs.writeFileSync(path.join(shots, "manifest.json"), JSON.stringify({ version: 1, tool: "easyscreenshotkit 0.1.5", pages: [] }));
    fs.writeFileSync(path.join(shots, earlier), "an earlier run's picture");
    const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", shots]);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(fs.readdirSync(shots).sort(), ["01-home-desktop.png", "SCREENSHOTS.md", "manifest.json", "sheet.png"]);
    const demo = exact(root, 4031, "🙂");
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n  - wait: 1\n`);
    const made = await runCli(["demo", `${origin}/`, "--steps", steps, "--out", demo]);
    assert.equal(made.status, 0, made.stderr);
    assert.deepEqual(fs.readdirSync(demo).sort(), ["demo.gif", "demo.mp4", "poster.png", "steps.json"]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A temp folder whose path, or a name in it, is too long for the browser's
// profile in it, as one of 4064 bytes or more is, where a path takes 4095
// and the profile's name 31 more, is named so with what to do, where it
// was one "this user can write to", "(name too long)"; one of 4063 bytes,
// which is not there, is said to be not there. The browser is not started.
test("a temp folder too long for the browser's profile in it is named so, and the browser is not started", { skip: (process.platform !== "linux" && "the stand-ins are made on Linux only") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const saved = { CHROME_PATH: process.env.CHROME_PATH, TMPDIR: process.env.TMPDIR };
  process.env.CHROME_PATH = standIns(root)("plain");
  try {
    for (const [n, words] of [
      [4064, (tmp) => `plain did not start: the temp folder's path, ${tmp}, or a name in it, is too long for the browser's profile in it. Point TMPDIR at a folder with a shorter path.`],
      [4063, (tmp) => `plain did not start: the temp folder, ${tmp}, cannot be written (no such file or directory). Point TMPDIR at a folder this user can write to.`],
    ]) {
      const tmp = exact(root, n, "é");
      process.env.TMPDIR = tmp;
      setTimeLimit(60_000);
      // A browser that did start is closed again, for the test to fail on.
      const refused = await launch().then((chrome) => chrome.close().then(() => null), (err) => err);
      assert.equal(refused && refused.message, words(tmp), String(n));
      assert.equal(fs.existsSync(path.join(root, "plain.json")), false, String(n));
    }
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The stand-ins are links, each to itself, and so is the lock of the
// browser's profile: in a temp folder on a disk that takes no symbolic
// links, as some mounted ones are, the browser cannot start either. The
// run names the disk, and the browser is not started.
test("a temp folder on a disk that takes no symbolic links is named, and the browser is not started", { skip: (process.platform !== "linux" && "the stand-ins are made on Linux only") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(tmp);
  const saved = { CHROME_PATH: process.env.CHROME_PATH, TMPDIR: process.env.TMPDIR };
  const link = fs.symlinkSync;
  process.env.CHROME_PATH = standIns(root)("plain");
  process.env.TMPDIR = tmp;
  try {
    // As Node throws them on Linux, where it calls EOPNOTSUPP ENOTSUP.
    for (const [code, errno] of [["EPERM", -1], ["ENOTSUP", -95], ["ENOSYS", -38]]) {
      fs.symlinkSync = (target, at) => {
        throw Object.assign(new Error(`${code}: symlink '${target}' -> '${at}'`), { code, errno, syscall: "symlink" });
      };
      setTimeLimit(60_000);
      // A browser that did start is closed again, for the test to fail on.
      const refused = await launch().then((chrome) => chrome.close().then(() => null), (err) => err);
      fs.symlinkSync = link;
      assert.equal(refused && refused.message, `plain was not started: it hands addresses such as mailto: to programs of this machine, and none could be put in their place, as the temp folder, ${tmp}, is on a disk that takes no symbolic links, which the browser's profile needs. Point TMPDIR at a folder on another disk.`, code);
      assert.deepEqual(fs.readdirSync(tmp), [], code);
      assert.equal(fs.existsSync(path.join(root, "plain.json")), false, code);
    }
  } finally {
    fs.symlinkSync = link;
    endStandIns(root, ["plain"]);
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A disk or a quota that fills once the browser's profile is made: its
// stand-ins cannot be made, and the run said that no program may run from
// the temp folder, in 0.1.5. It says the temp folder cannot be written,
// with the system's words, as for the profile, and the browser is not
// started.
test("a temp folder that fills before the browser's stand-ins are made is said to be one that cannot be written", { skip: (process.platform !== "linux" && "the stand-ins are made on Linux only") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(tmp);
  const saved = { CHROME_PATH: process.env.CHROME_PATH, TMPDIR: process.env.TMPDIR };
  const { mkdirSync, symlinkSync } = fs;
  process.env.CHROME_PATH = standIns(root)("plain");
  process.env.TMPDIR = tmp;
  const full = (code, errno, syscall, at) => Object.assign(new Error(`${code}: ${syscall} '${at}'`), { code, errno, syscall });
  try {
    for (const [code, errno, syscall, why] of [["ENOSPC", -28, "mkdir", "no space left on device"], ["Unknown system error -122", -122, "mkdir", "your disk quota is full"], ["ENOSPC", -28, "symlink", "no space left on device"]]) {
      if (syscall === "mkdir") {
        fs.mkdirSync = (at, ...rest) => {
          if (path.basename(String(at)) === "easyscreenshotkit-handlers") throw full(code, errno, syscall, at);
          return mkdirSync(at, ...rest);
        };
      } else {
        fs.symlinkSync = (target, at) => {
          throw full(code, errno, syscall, at);
        };
      }
      setTimeLimit(60_000);
      // A browser that did start is closed again, for the test to fail on.
      const refused = await launch().then((chrome) => chrome.close().then(() => null), (err) => err);
      Object.assign(fs, { mkdirSync, symlinkSync });
      assert.equal(refused && refused.message, `plain was not started: it hands addresses such as mailto: to programs of this machine, and none could be put in their place, as the temp folder, ${tmp}, cannot be written (${why}). Point TMPDIR at a folder this user can write to.`, `${code} ${syscall}`);
      assert.deepEqual(fs.readdirSync(tmp), [], `${code} ${syscall}`);
      assert.equal(fs.existsSync(path.join(root, "plain.json")), false, `${code} ${syscall}`);
    }
  } finally {
    Object.assign(fs, { mkdirSync, symlinkSync });
    endStandIns(root, ["plain"]);
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Stand-ins the disk made but whose start would not end in ELOOP, as a
// file system that gave a regular file for each link would: no name stops
// the browser's search of PATH there, so the browser is not started, and
// the run says the temp folder's disk is no place for them.
test("stand-ins whose start would not fail are said so, and the browser is not started", { skip: (process.platform !== "linux" && "the stand-ins are made on Linux only") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(tmp);
  const saved = { CHROME_PATH: process.env.CHROME_PATH, TMPDIR: process.env.TMPDIR };
  const link = fs.symlinkSync;
  process.env.CHROME_PATH = standIns(root)("plain");
  process.env.TMPDIR = tmp;
  try {
    for (const made of ["a file", "a link to true"]) {
      fs.symlinkSync = (target, at) => (made === "a file" ? fs.writeFileSync(at, "#!/bin/sh\n", { mode: 0o755 }) : link(["/usr/bin/true", "/bin/true"].find((file) => fs.existsSync(file)), at));
      setTimeLimit(60_000);
      // A browser that did start is closed again, for the test to fail on.
      const refused = await launch().then((chrome) => chrome.close().then(() => null), (err) => err);
      fs.symlinkSync = link;
      assert.equal(refused && refused.message, `plain was not started: it hands addresses such as mailto: to programs of this machine, and none could be put in their place, as the temp folder, ${tmp}, is on a disk where a link to itself does not stop a program's start, as the browser's stand-ins need. Point TMPDIR at a folder on another disk.`, made);
      assert.deepEqual(fs.readdirSync(tmp), [], made);
      assert.equal(fs.existsSync(path.join(root, "plain.json")), false, made);
    }
  } finally {
    fs.symlinkSync = link;
    endStandIns(root, ["plain"]);
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A temp folder whose disk quota is full: the browser's profile cannot be
// made there, and Node has no name for that error on Linux (errno -122),
// which the run quoted as "Unknown system error -122".
test("a temp folder whose disk quota is full is said so", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const saved = process.env.CHROME_PATH;
  const make = fs.mkdtempSync;
  process.env.CHROME_PATH = standIns(root)("plain");
  fs.mkdtempSync = (prefix) => {
    throw Object.assign(new Error(`Unknown system error -122: Unknown system error -122, mkdtemp '${prefix}XXXXXX'`), { code: "Unknown system error -122", errno: -122, syscall: "mkdtemp" });
  };
  try {
    setTimeLimit(60_000);
    const refused = await launch().then((chrome) => chrome.close().then(() => null), (err) => err);
    fs.mkdtempSync = make;
    assert.equal(refused && refused.message, `plain did not start: the temp folder, ${os.tmpdir()}, cannot be written (your disk quota is full). Point TMPDIR at a folder this user can write to.`);
    assert.equal(fs.existsSync(path.join(root, "plain.json")), false);
  } finally {
    fs.mkdtempSync = make;
    endStandIns(root, ["plain"]);
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page's version in another language that a link names at an address
// that is no web address, as file://127.0.0.1/... names a file of a site
// on this machine, is not opened: the browser showed the file, and the run
// took it for the home page.
test("a page's version in another language at an address that is no web address is not opened", { skip: noBrowser, timeout: 120_000 }, async () => {
  const root = tempDir();
  const secret = path.join(root, "secret.txt");
  fs.writeFileSync(secret, "a file of this machine");
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools for teams", "<h1>Acme</h1><div style=\"height:1400px\"></div>", { head: `<link rel="alternate" hreflang="tr" href="file://127.0.0.1${secret}">` }));
  });
  try {
    const out = path.join(root, "shots");
    const run = await runCli([origin, "--pages", "2", "--sizes", "desktop", "--lang", "tr", "--out", out]);
    assert.equal(run.status, 0, run.stderr);
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.pages.map((p) => p.url), [`${origin}/`]);
    assert.ok(manifest.notes.includes("The home page names no tr version of itself, so it was opened with tr as the browser's language."), manifest.notes.join("\n"));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page's version in another language that the home page names at an
// address the run does not open, as a site on this machine names its other
// port, is not opened, and neither is one that leads there: the home page,
// which answered, is taken with the language asked for, and a note says
// why. The run failed when the home page was the address given, and dropped
// it with a note that called the other version the home page when it was not.
test("a page's version in another language at an address the run does not open, or that leads to one, leaves the home page taken, with a note", { skip: noBrowser, timeout: 240_000 }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Werkzeuge", "<h1>Werkzeuge</h1>", { lang: "de" }));
  });
  const elsewhere = other.origin;
  let alternate = "";
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools for teams", '<header><nav><a href="/pricing">Pricing</a></nav></header><h1>Acme</h1><div style="height:1400px"></div>', { head: `<link rel="alternate" hreflang="de" href="${alternate}">` }));
    if (req.url === "/pricing") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(simple("Pricing"));
    if (req.url === "/de/") return res.writeHead(302, { Location: `${elsewhere}/de/` }).end();
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  try {
    const cases = [
      [`${elsewhere}/de/`, `which is ${NOT_GIVEN}: it was not opened`],
      [`${origin}/de/`, `which was left out (it leads to ${elsewhere}/de/, which is ${NOT_GIVEN})`],
    ];
    for (const [i, [href, what]] of cases.entries()) {
      alternate = href;
      const out = path.join(root, `shots-${i}`);
      const run = await runCli([origin, "--pages", "2", "--sizes", "desktop", "--lang", "de", "--out", out]);
      assert.equal(run.status, 0, run.stderr);
      const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
      assert.deepEqual(manifest.pages.map((p) => p.url), [`${origin}/`, `${origin}/pricing`]);
      assert.ok(manifest.notes.includes(`The home page names its de version at ${href}, ${what}, and the home page was taken with de as the browser's language.`), manifest.notes.join("\n"));
      assert.equal(manifest.notes.some((note) => /was left out \(.*\), and the run started at the address given/.test(note)), false, manifest.notes.join("\n"));
    }
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page's version in another language that answers an error or a bot
// check, or cannot be opened, as a stale link to a version that is gone,
// leaves the home page taken, with a note, whether the address given is the
// home page or another page. The run failed over it when the home page was
// the address given, and when another page was it left the home page out
// and called the version the home page in its note.
test("a page's version in another language that answers an error or a bot check, or cannot be opened, leaves the home page taken, with a note", { skip: noBrowser, timeout: 280_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") {
      const head = ["es", "fr", "de"].map((lang) => `<link rel="alternate" hreflang="${lang}" href="/${lang}/">`).join("");
      return res.writeHead(200, html).end(page("Acme | Tools for teams", '<header><nav><a href="/pricing">Pricing</a></nav></header><h1>Acme</h1><div style="height:1400px"></div>', { head }));
    }
    if (req.url === "/pricing") return res.writeHead(200, html).end(simple("Pricing"));
    // The connection closes with no answer.
    if (req.url === "/fr/") return req.socket.destroy();
    if (req.url === "/de/") return res.writeHead(200, html).end(page("Just a moment...", "<p>Checking your browser before accessing the site.</p>"));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  try {
    const cases = [
      [`${origin}/`, "es", /^the page answered 404$/],
      [`${origin}/`, "fr", /^could not be opened: net::ERR_[A-Z_]+$/],
      [`${origin}/`, "de", /^a bot check instead of the page$/],
      [`${origin}/pricing`, "es", /^the page answered 404$/],
      [`${origin}/pricing`, "fr", /^could not be opened: net::ERR_[A-Z_]+$/],
    ];
    for (const [i, [given, lang, why]] of cases.entries()) {
      const label = `${given} --lang ${lang}`;
      const { manifest } = await takeShots(given, { dir: path.join(root, `shots-${i}`), pages: 2, sizes: "desktop", lang, timeLimit: 120_000 });
      assert.deepEqual(manifest.pages.map((p) => p.url), [`${origin}/`, `${origin}/pricing`], label);
      assert.equal(manifest.pages[0].why, "the home page", label);
      const prefix = `The home page names its ${lang} version at ${origin}/${lang}/, which was left out (`;
      const suffix = `), and the home page was taken with ${lang} as the browser's language.`;
      const note = manifest.notes.find((text) => text.startsWith(prefix) && text.endsWith(suffix));
      assert.ok(note, `${label}\n${manifest.notes.join("\n")}`);
      assert.match(note.slice(prefix.length, -suffix.length), why, label);
      assert.equal(manifest.notes.some((text) => /and the run started at the address given/.test(text)), false, `${label}\n${manifest.notes.join("\n")}`);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page whose frames were refused first, and which then moves on once it
// has loaded, keeps the note on its own move: its notes on what it tried to
// open went by the order they came in, three at most, so the move was left
// out without a word.
test("a page's own move is in its notes ahead of its frames, and the notes say how many more were not opened", { skip: noBrowser, timeout: 120_000 }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Inside", "<h1>Inside</h1>"));
  });
  const elsewhere = other.origin;
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    const frames = [1, 2, 3, 4].map((n) => `<iframe src="${elsewhere}/f${n}" style="width:100px;height:60px"></iframe>`).join("");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools", `<h1>Acme</h1>${frames}<div style="height:1400px"></div><script>addEventListener("load", () => setTimeout(() => { location.href = "${elsewhere}/page-move"; }, 300));</script>`));
  });
  const dir = path.join(tempDir(), "shots");
  try {
    const { manifest } = await takeShots(origin, { dir, pages: 1, sizes: "desktop", timeLimit: 100_000 });
    const notes = manifest.pages[0].notes;
    assert.equal(notes[0], `it tried to open ${elsewhere}/page-move, which is ${NOT_GIVEN}: it was not opened`, notes.join("\n"));
    assert.equal(notes.filter((note) => note.startsWith("a frame of it tried to open")).length, 2, notes.join("\n"));
    assert.equal(notes.at(-1), "it, its frames or its windows tried to open 2 more addresses, which were not opened");
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

// --pwa reads the manifest the home page links, and the screenshots it
// lists, by the run's rule: one at an address the run does not open is not
// read, and the summary says so. The check took the manifest's own address
// for the one given, so it read a manifest anywhere on this machine and put
// what it said into the report.
test("--pwa reads no manifest the home page links at an address the run does not open", { skip: noBrowser, timeout: 150_000 }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push({ url: req.url, agent: String(req.headers["user-agent"] || "") });
    if (req.url === "/app.webmanifest") return res.writeHead(200, { "Content-Type": "application/manifest+json" }).end(JSON.stringify({ name: "Inside", screenshots: [{ src: "/wide.png", sizes: "1920x1080", type: "image/png", form_factor: "wide" }] }));
    res.writeHead(404).end("not found");
  });
  const elsewhere = other.origin;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools for teams", '<h1>Acme</h1><div style="height:1400px"></div>', { head: `<link rel="manifest" href="${elsewhere}/app.webmanifest">` }));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  try {
    const out = path.join(root, "shots");
    const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--pwa", "--out", out]);
    assert.equal(run.status, 0, run.stderr);
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.equal(manifest.pwa.note, `The site's manifest could not be checked: Could not read ${elsewhere}/app.webmanifest: it is ${NOT_GIVEN}.`);
    assert.deepEqual(manifest.pwa.site, { manifest: `${elsewhere}/app.webmanifest`, error: `Could not read ${elsewhere}/app.webmanifest: it is ${NOT_GIVEN}.` });
    // What the browser reads for itself, as it reads the manifest a page
    // links, is the browser's; the kit itself read nothing there.
    assert.deepEqual(seen.filter((request) => /easyscreenshotkit/.test(request.agent)), []);
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The site's own manifest that lists a screenshot at such an address: the
// run does not read that one, and says it cannot tell what Chrome makes of
// it, where it counted it as one Chrome cannot show.
test("--pwa says which screenshots of the site's manifest it did not read, and counts them as not known", { skip: noBrowser, timeout: 150_000 }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push({ url: req.url, agent: String(req.headers["user-agent"] || "") });
    res.writeHead(200, { "Content-Type": "image/png" }).end(pngOf(1920, 1080, () => [0, 0, 220]));
  });
  const elsewhere = other.origin;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools for teams", '<h1>Acme</h1><div style="height:1400px"></div>', { head: '<link rel="manifest" href="/app.webmanifest">' }));
    if (req.url === "/app.webmanifest") {
      const screenshots = [
        { src: `${elsewhere}/wide.png`, sizes: "1920x1080", type: "image/png", form_factor: "wide", label: "Elsewhere" },
        { src: "/here.png", sizes: "1920x1080", type: "image/png", form_factor: "wide", label: "Here" },
        { src: `${elsewhere}/narrow.png`, sizes: "1080x1920", type: "image/png", form_factor: "narrow", label: "Phone" },
      ];
      return res.writeHead(200, { "Content-Type": "application/manifest+json" }).end(JSON.stringify({ name: "Acme", screenshots }));
    }
    if (req.url === "/here.png") return res.writeHead(200, { "Content-Type": "image/png" }).end(pngOf(1920, 1080, () => [0, 160, 0]));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  try {
    const dir = path.join(root, "shots");
    const { manifest } = await takeShots(origin, { dir, pages: 1, sizes: "desktop", pwa: true, timeLimit: 130_000 });
    const { site, note } = manifest.pwa;
    assert.deepEqual([site.desktop, site.phone], [[2], []]);
    assert.deepEqual(site.unchecked, [
      "Phones: the check did not read screenshot 3, so it cannot say whether they get the richer install dialog.",
      `Screenshots 1 and 3: not read, as they are ${NOT_GIVEN}: the check cannot say whether Chrome shows them.`,
    ]);
    assert.ok(!site.problems.some((text) => /plain install dialog/.test(text)), site.problems.join("\n"));
    assert.equal(note, `The site's manifest, ${origin}/app.webmanifest, lists 3 screenshots already: of those the run read, Chrome shows 1 on desktops and 0 on phones, and SCREENSHOTS.md names the ones it did not read.`);
    assert.match(fs.readFileSync(path.join(dir, "SCREENSHOTS.md"), "utf8"), /\nNot checked in the site's manifest:\n\n- Phones: the check did not read screenshot 3/);
    assert.deepEqual(seen.filter((request) => /easyscreenshotkit/.test(request.agent)), []);
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
