"use strict";

// A demo's tour and whole recordings, in a real headless browser (with
// ffmpeg for the recordings) or with stand-ins, each test skipped when what
// it needs is missing, against small sites served from this process: the
// pages a tour takes with --lang and --page and in the time it has, where it
// starts when the home page cannot be taken, a #route view that is still
// loading, and a demo that fails, is stopped, or whose browser or tab ends in
// the middle, which leaves an earlier demo as it was.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { makeDemo } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { pickPages, tourSteps, SECTIONS } = require("../skills/easyscreenshotkit/scripts/lib/tour");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { findChrome, launch } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { readPng, serve, near, descendants, crashingBrowser, tempProblem, missingOnCi, reachAt, langSite, hostsSite, readsAt } = require("./helpers");
const { CLI, ffmpeg, GREEN, page, plain, fixture, tempDir, unzoomed, snapshot, withNames } = require("./demo-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

// A temp folder the kit starts no browser from skips every test that
// starts one, with the kit's own reason (see helpers.js tempProblem).
const noTemp = tempProblem();
const missing = !findChrome() ? "no Chrome, Chromium, Edge or Brave installed" : !ffmpeg ? "no ffmpeg installed" : noTemp;

// With --lang a tour leaves out a page it picked that is the site's version
// in another language, by what the page says of itself, as a run does
// (EREGRESS-2, see otherLanguage() in pick.js and the run's test in
// shots-pages.test.js): with 0.1.4 a tour of a site in English at the root
// and in Turkish under /tr/ showed the English pages its sitemap listed after
// the Turkish ones of the menu.
test("with --lang a tour leaves out a page it picked that is the site's version in another language", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 240_000 }, async () => {
  const { server, origin } = await langSite();
  // A tour opens a page it picks only while more than four minutes of the
  // run are left.
  setTimeLimit(600_000);
  const chrome = await launch({ guard: await guardFor(origin) });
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

// The same as a run (see the run's test in shots-pages.test.js): with --lang
// a tour counts a page's alternates only where they name an address on its
// own sites, judges a page with none there by its lang, and keeps the pages
// it picks of a site with no version in the language asked for (W44-1 to
// W44-3). Round 44's tour of the first two sites showed /tr/ alone, and of
// the last the home page alone.
test("with --lang a tour counts a page's alternates on its own sites only, judges a page with none there by its lang, and keeps the pages of a site with no version in that language", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 360_000 }, async () => {
  // A tour opens a page it picks only while more than four minutes of the
  // run are left.
  setTimeLimit(600_000);
  const tourOf = async (site, from) => {
    const { server, origin } = await langSite(site);
    const chrome = await launch({ guard: await guardFor(origin) });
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

// The same as a run (see the run's test in shots-pages.test.js, and
// helpers.js hostsSite()): a tour of a site with a host for each language,
// given the English host, whose home page sends a browser that asks for
// Turkish on to the Turkish host, picks its pages on the host the home page
// landed on, and leaves out the English page a link there leads to, by its
// alternates (W45-1, W46-3). Round 45's tour showed that English page.
// Nothing leaves the machine (see helpers.js reachAt() and readsAt()).
test("with --lang a tour sent on to the host of the language asked for leaves out a page of the other host that a link there leads to, by its alternates", { skip: (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp, timeout: 300_000 }, async () => {
  // A tour opens a page it picks only while more than four minutes of the
  // run are left.
  setTimeLimit(600_000);
  const site = await hostsSite();
  const stand = reachAt(site.reach);
  const reads = readsAt(site.names, site.reach);
  try {
    const tour = await withNames(site.names, async () => {
      const chrome = await launch({ guard: await guardFor(`${site.en}/`) });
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
// tour does not follow, whose note says to give one as a page, as it was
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
  const noWindow = /The browser did not open a window in 60 s\. The machine may be too busy: try again\./;
  const frames = new RegExp(`(?:${tab.source})|(?:${browser.source})|(?:${noWindow.source})`);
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
    // land as the tab opened its window. The tabs open one after another, so
    // on a slow machine the 300 ms can end as the next one opens: its page
    // is gone before it can be asked for anything, and the demo says after
    // 60 s that no window opened, which is true too (GitHub's Ubuntu 26.04,
    // 2026-12-22, one run of six).
    { args: ["--steps", moving], line: /^Drawing \d+ frames/m, ready: (all, before) => renderers(all).length > before, delay: 300, kill: renderers, told: frames },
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
