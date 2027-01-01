"use strict";

// The tour a demo takes when no steps are given. Its pages are the ones the
// screenshots would take: the home page, then the pages its menu puts
// forward (features, pricing and the like), each opened first to make sure
// it is a page of its own and not a sign-in redirect, a bot check or a page
// already taken. Pricing goes last, as a visitor's tour would end there.
//
// On each page: a moment on the first screen, a scroll down to a section or
// two, and on to the next page through the link in the site's own menu (a
// cut when the menu has none).

const net = require("net");
const { openTab, closeTab, navigate, CLOSED_UNDER } = require("./chrome");
const { waitForContent, settle, walk, watchRequests, watchFiles } = require("./page");
const { readInfo, readLinks, rejectAtOnce, rejectReason, slugOf, siteName, identity, pagesAsked, waitForView, notOpened, alternateNote, watchFailedMoves } = require("./shots");
const { homeOf, homeKeysOf, pageKey, routeOf, viewKey, pathOf, readable, siteOf, atHomeHost, sitesOf, rankLinks, routeLinks, visitOrder, readSiteIndex, indexNotes, kindOf, alternateFor, inLanguage, quotedWords, ROUTE_LINK, ROUTE_ELSEWHERE } = require("./pick");
const { TOP_COVER } = require("./record");
const { pageWords } = require("./text");
const { timeLeft } = require("./time");
const { NOT_WEB, hostOf, shownAddress } = require("./address");
const { saidBy } = require("./signedin");

const PROBE = { width: 1600, height: 900, scale: 1, mobile: false, touch: false, agent: "desktop" };

// A style sheet, script, font or data of the page's own that was lost while
// the tour read the page, with one of the browser's words for a connection
// closed under it (see CLOSED_UNDER in chrome.js): what the tour read of it,
// its title, its text and its links, is not what the page gives, so the
// page is not kept, as the screenshots keep no such page (see visit() in
// shots.js), the least such file named. Fails as a page that could not be
// opened fails: one of the tour's is left out with the reason, and the page
// a demo starts at stops it. A picture lost so changes nothing the tour
// reads, and the tour keeps the page. files: the tab's watch (see
// watchFiles()). The words name the page by the first 200 characters of
// its address (see shownAddress() in address.js), where it landed.
function readWhole(files, url) {
  const cut = files.lost().find((one) => CLOSED_UNDER.has(one.error));
  if (!cut) return;
  const why = `it lost its ${cut.kind} ${cut.url} while it was opened (${cut.error})`;
  throw Object.assign(new Error(`${shownAddress(url)} lost its ${cut.kind} ${cut.url} while it was opened (${cut.error}), so no demo was recorded: the tour would have chosen its pages from what the page showed without it. Try again, or check the page in a normal browser.`), { lost: why });
}

// Opens a candidate in a window of its own and says whether it is a page
// worth showing: {nav, info, links}, or {rejected: reason}. The address it
// loaded at (nav) decides whether it went to a sign-in page or to the home
// page, and what it shows a few seconds later (info: its title, canonical
// link and text) whether it is a page already taken. So one that moves on
// by itself in those seconds to a sign-in page stays in the tour, and the
// video shows that page, and one that moves on to a page the tour already
// has is left out as that page; the screenshots judge such a page by where
// it went (see shots.js). One that moves on in those seconds to an address
// the browser could not open, which shows its own error page, is left out
// as one that could not be opened, as the screenshots leave it out, where it
// stayed in the tour and the demo stopped at the step that visited it. A
// view of a single page app is waited for as the screenshots wait for it.
// links: read the page's links too, for the #routes in its menu. One that
// lost a file of its own while it was read is not kept (see readWhole()).
async function probe(chrome, url, check, ctx, { links = false } = {}) {
  const tab = await openTab(chrome, PROBE, ctx);
  try {
    const failedMove = watchFailedMoves(tab, url);
    await watchRequests(tab);
    const files = watchFiles(tab);
    const nav = await navigate(tab, url);
    const glance = await readInfo(tab);
    const early = rejectAtOnce({ asked: url, nav, info: glance }, check);
    if (early) return { rejected: early };
    await waitForView(tab, nav, url, false);
    const loaded = await waitForContent(tab, 15_000);
    await settle(tab, 4_000);
    if (failedMove()) throw failedMove();
    const info = await readInfo(tab);
    const reason = rejectReason({ asked: url, nav, info, loaded }, check);
    if (reason) return { rejected: reason };
    const read = links ? await readLinks(tab) : [];
    readWhole(files, nav.url);
    return { nav, info, links: read };
  } finally {
    await closeTab(chrome, tab);
  }
}

// The pages of the tour, the home page first: [{url, kind, why, title}],
// with the ones opened and left out and why (skipped), the #route links on
// the home page, the address given and each --page, and the #routes the
// sitemap lists, which the tour does not follow (routes), those of them
// the run's rule refuses, with the reason (refused), the home page as it
// was opened (home), and what else the demo's notes say (notes): a version
// of the home page in the language asked for that was not taken,
// robots.txt and the sitemaps not read.
//
// The tour opens a page of its own only while more than LOOK_MS of the run
// are left, as recording takes the rest, and stops reading the home page's
// links and the sitemap there too (see pick.js rankLinks()): read to the
// run's end, as they were, 3,000 links of 1,000 characters and a robots.txt
// of 10,000 rules /*ab kept a demo given --timeout 150 reading them, which
// then failed with no time left to record.
const LOOK_MS = 240_000;

async function pickPages(chrome, asked, { pages: wanted = 4, extra = [], lang = "", theme = "light", reducedMotion = false, log = () => {} } = {}) {
  const ctx = { lang, theme, reducedMotion };
  let home = homeOf(asked);
  // An address deeper than its home page, or a #route of it, is a page of
  // its own in the tour.
  const given = viewKey(asked) !== viewKey(home) ? asked : "";
  const asks = pagesAsked(extra, asked, home);
  log(`Opening ${home}`);
  const indexing = wanted > 1 ? readSiteIndex(new URL(home).origin, { guard: chrome.guard, given: home }).catch(() => ({ robots: null, urls: [] })) : Promise.resolve({ robots: null, urls: [] });
  const notes = [];
  // Opens the page the tour starts at. refused: why it cannot be, in the
  // words of the pages left out. alternates: look for its version in the
  // language asked for. One the run does not open, or that is left out as
  // it is opened, as one that answers an error or a bot check or cannot be
  // opened is, leaves the home page as it was taken, with a note; the home
  // page is opened again then, as the tab holds that version, or a page
  // that left its own load. A browser that ended fails the demo. One that
  // moves on once it has loaded to an address the browser could not open,
  // or that lost a file of its own while it was read, is one that could not
  // be opened (see probe()).
  const opening = async (url, { alternates = false } = {}) => {
    let again = false;
    const tab = await openTab(chrome, PROBE, ctx);
    try {
      const failedMove = watchFailedMoves(tab, url);
      await watchRequests(tab);
      const files = watchFiles(tab);
      let nav = await navigate(tab, url);
      // The page is named where it landed, by the first 200 characters of
      // its address (see shownAddress() in address.js), in these words as
      // in a step's (see tourSteps()).
      if (nav.status >= 400) throw Object.assign(new Error(`${shownAddress(nav.url)} answered ${nav.status}, so no demo was recorded.`), { refused: `the page answered ${nav.status}` });
      await waitForView(tab, nav, url, false);
      await waitForContent(tab, 20_000);
      await settle(tab, 6_000);
      if (failedMove()) throw failedMove();
      let info = await readInfo(tab);
      if (info.challenge) throw Object.assign(new Error(`${shownAddress(nav.url)} answered with a bot check (${quotedWords(info.title || "a challenge page")}) instead of its page, so no demo was recorded. Open the site in a normal browser to check it.`), { refused: "a bot check instead of the page" });
      // The site's own home page in the language asked for, when it names
      // one, at the home page's host when it is at another of this
      // machine's own names on its port, as a link of the site is.
      const named = alternates && alternateFor(info.alternates, lang);
      const alternate = named && { ...named, href: atHomeHost(named.href, nav.url) };
      if (alternate && pageKey(alternate.href) !== pageKey(nav.url) && [siteOf(home), siteOf(nav.url)].includes(siteOf(alternate.href))) {
        const barred = chrome.guard ? await chrome.guard.refuses(alternate.href) : "";
        if (barred) notes.push(alternateNote(alternate, lang, `which is ${barred}: it was not opened`));
        else {
          // Named by the first 200 characters of the address the home page
          // gave for it, as its note names it (see alternateNote() in
          // shots.js): named whole, the progress had a line of 8,051
          // characters for an address with a query of 8,000.
          log(`Opening its ${alternate.lang} version, ${shownAddress(alternate.href)}`);
          let why = "";
          try {
            const next = await navigate(tab, alternate.href);
            if (next.status >= 400) why = `the page answered ${next.status}`;
            else {
              await waitForContent(tab, 20_000);
              await settle(tab, 6_000);
              const read = await readInfo(tab);
              if (read.challenge) why = "a bot check instead of the page";
              else {
                readWhole(files, next.url);
                nav = next;
                info = read;
                home = homeOf(alternate.href);
              }
            }
          } catch (err) {
            if (chrome.gone()) throw err;
            why = notOpened(err);
          }
          if (why) {
            notes.push(alternateNote(alternate, lang, `which was left out (${why})`));
            again = true;
          }
        }
      }
      if (!again) {
        let links = [];
        if (wanted > 1) {
          await walk(tab, 12_000);
          links = await readLinks(tab);
        }
        readWhole(files, nav.url);
        return { nav, info, links };
      }
    } finally {
      await closeTab(chrome, tab);
    }
    return opening(url);
  };
  const skipped = [];
  // A home page the tour chose to open by itself is left out when it cannot
  // be taken and the address given is there to start at: what stops a demo
  // is the address the user gave.
  let opened;
  let homeLost = "";
  try {
    opened = await opening(home, { alternates: true });
  } catch (err) {
    if (!given || chrome.gone()) throw err;
    homeLost = notOpened(err);
    skipped.push({ url: home, reason: homeLost });
    home = homeOf(asked);
    log(`Opening ${asked}`);
    opened = await opening(asked);
  }
  const { nav, info, links } = opened;
  const homeKey = pageKey(nav.url);
  const kept = [];
  // asked: a page the user named, the address given or a --page, which a
  // tour short of time shows before the ones it picked itself; given: the
  // address given, without which it has no video to make.
  if (homeLost) {
    const { keys, named } = identity(asked, nav.url, info.canonical);
    kept.push({ url: nav.url, kind: (kindOf(new URL(asked), "") || { kind: "other" }).kind, why: "the address given", title: info.title, slug: slugOf(named, home), textHash: info.textHash, keys, asked: true, given: true });
  } else {
    const keys = new Set([...identity(home, nav.url, info.canonical).keys, ...homeKeysOf(home)]);
    kept.push({ url: nav.url, kind: "home", why: "the home page", title: info.title, slug: "home", textHash: info.textHash, keys, asked: !given, given: !given });
  }
  // The links on the pages given and asked for, for their #routes.
  const namedLinks = [];
  const keep = (url, kind, why, got, flags = {}) => {
    const { keys, named } = identity(url, got.nav.url, got.info.canonical);
    kept.push({ url: got.nav.url, kind, why, title: got.info.title, slug: slugOf(named, home), textHash: got.info.textHash, keys, asked: Boolean(flags.asked), given: Boolean(flags.given) });
    log(`  ${pathOf(got.nav.url)} (${why})`);
  };
  // The site given, and the one the home page landed on, whose links the
  // tour takes (see rejectAtOnce() in shots.js), with this machine's other
  // names on their port (see pick.js sitesOf()); with --lang, the language
  // asked for, the lang of the page the tour starts at and whether that page
  // is in the language asked for by what it says of itself (see inLanguage()
  // in pick.js), by which a page it picks in another language is left out
  // (see rejectReason() in shots.js).
  const sites = [...sitesOf(home), ...sitesOf(nav.url)];
  const check = { sites, homeKey, kept, lang, homeLang: info.lang || "", homeIn: inLanguage(info, nav.url, lang, sites) };
  // The page given and the ones asked for come whatever they are, unless
  // they fail to open, as a link to a file does; one the tour has already
  // is said so. A page that fails because the browser ended fails the demo.
  // So does a tour that has none of the pages the user named, the address
  // given and each --page, to show: one that showed the home page and pages
  // it picked itself took the place of an earlier demo.
  let shown = kept[0].asked;
  const missed = [];
  const named = [...(given && !homeLost ? [[given, "the address given"]] : []), ...asks.map((url) => [url, "asked for with --page"])];
  for (const [url, why] of named) {
    // One the run does not open is said so first: a page on another port of
    // the site's host has the path of a page there, and was named as the
    // same page as that one.
    const barred = chrome.guard ? await chrome.guard.refuses(url).catch(() => NOT_WEB) : "";
    if (barred) {
      skipped.push({ url, reason: barred });
      missed.push({ url, reason: barred });
      continue;
    }
    const same = kept.find((page) => page.keys.has(viewKey(url)));
    if (same) {
      skipped.push({ url, reason: `the same page as ${same.slug}` });
      shown = true;
      continue;
    }
    let got;
    try {
      got = await probe(chrome, url, { sites: check.sites, homeKey: "", kept: [] }, ctx, { links: wanted > 1 });
    } catch (err) {
      if (chrome.gone()) throw err;
      skipped.push({ url, reason: notOpened(err) });
      missed.push({ url, reason: notOpened(err) });
      continue;
    }
    if (got.rejected) {
      skipped.push({ url, reason: got.rejected });
      missed.push({ url, reason: got.rejected });
    } else {
      keep(url, (kindOf(new URL(url), "") || { kind: "other" }).kind, why, got, { asked: true, given: why === "the address given" });
      shown = true;
      // One by one: a page can link more addresses than a call takes
      // arguments (see shots.js takeShots()).
      for (const link of got.links) namedLinks.push(link);
    }
  }
  if (!shown) throw new Error(`${missed.map(({ url, reason }) => `${url} was asked for but not taken: ${reason}.`).join(" ")} No demo was recorded.`);
  const index = await indexing;
  notes.push(...indexNotes(index.refused));
  // short: the tour looked for no more pages of its own as time ran short,
  // with fewer than it was asked for.
  let short = false;
  if (wanted > kept.length) {
    const ranked = await rankLinks(links, index.urls || [], {
      home: nav.url,
      robots: index.robots,
      alternates: (info.alternates || []).map((alt) => alt.href),
      exclude: kept.map((page) => page.url),
      // A home page left out is not opened again from a link to it.
      keys: [...kept.flatMap((page) => [...page.keys]), ...(homeLost ? homeKeysOf(home) : [])],
      until: LOOK_MS,
    });
    const queue = visitOrder(ranked.candidates);
    let visits = 0;
    while (queue.length && kept.length < wanted && visits < wanted * 3 && timeLeft() > LOOK_MS) {
      const candidate = queue.shift();
      if (kept.some((page) => page.keys.has(viewKey(candidate.url)))) continue;
      visits++;
      let got;
      try {
        got = await probe(chrome, candidate.url, check, ctx);
      } catch (err) {
        if (chrome.gone()) throw err;
        skipped.push({ url: candidate.url, reason: notOpened(err) });
        continue;
      }
      if (got.rejected) skipped.push({ url: candidate.url, reason: got.rejected });
      else keep(candidate.url, candidate.kind, candidate.why, got);
    }
    // A tour that stopped reading its links as the run's time ran down to
    // LOOK_MS (see pick.js rankLinks()) is short of time too, with no page
    // left to open.
    short = (queue.length > 0 || ranked.cut) && kept.length < wanted && visits < wanted * 3;
  }
  // The views of an app that the home page, the address given and each
  // --page link to by #route, and those the sitemap lists, whether the
  // tour still needed pages or not, each one the run's rule opens; one it
  // refuses, as a view on another port of the site's host, is listed apart
  // with the reason (see pick.js routeLinks()). A page the user named is
  // not one of them, taken or not: one left out was named twice, the second
  // time with the words to give it with --page. They are read as long as
  // more than LOOK_MS of the run is left, as the links are, and those read
  // by then are listed: read to the end, 1,500 links at hosts that
  // new URL() took 105 ms each to read kept a demo given --timeout 150
  // reading them, which then failed with no time left to record.
  const listed = (index.urls || []).map((href) => ({ href }));
  const refuses = chrome.guard ? (url) => chrome.guard.refuses(url).catch(() => NOT_WEB) : undefined;
  const views = wanted > 1 ? await routeLinks([...links, ...namedLinks, ...listed], { home: nav.url, given: asked, keys: [...kept.flatMap((page) => [...page.keys]), ...named.map(([url]) => viewKey(url))], refuses, until: LOOK_MS }) : [];
  const route = (view) => view.reason === ROUTE_LINK || view.reason === ROUTE_ELSEWHERE;
  const routes = views.filter(route);
  const refused = views.filter((view) => !route(view));
  // A visitor's order: what the product is first, what it costs last.
  const [first, ...rest] = kept;
  const ordered = [first, ...rest.filter((page) => page.kind !== "pricing"), ...rest.filter((page) => page.kind === "pricing")];
  return { pages: ordered.map(({ url, kind, why, title, slug, asked, given }) => ({ url, kind, why, title, slug, asked, given })), skipped, routes, refused, home: nav.url, notes, site: siteName(info, nav.url), short };
}

// Where a page is worth stopping on the way down: the tops of its first
// sections (blocks opened by an h2), in CSS px from the page's top, read in
// the kit's own world in the page (see Recorder.eval() in record.js). The
// MANY_SECTIONS nearest the page's top are handed over: the tour stops twice
// at most, within its first three and a half screens (see chooseStops()),
// and a page can have any number of them.
const MANY_SECTIONS = 200;
const SECTIONS = `(() => {
  const doc = document.scrollingElement || document.documentElement;
  const max = Math.max(0, doc.scrollHeight - innerHeight);
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  let heads = [...document.querySelectorAll("h2")].filter(shown);
  if (heads.length < 2) heads = [...document.querySelectorAll("h2, h3")].filter(shown);
  const tops = [];
  for (const el of heads) {
    const text = el.innerText.replace(/\\s+/g, " ").trim();
    if (!text || text.length > 120) continue;
    let block = el.closest("section, article, [class*='section' i]");
    if (block && block.getBoundingClientRect().width < 0.6 * innerWidth) block = null;
    const top = (block || el).getBoundingClientRect().top + scrollY - (block ? 0 : 40);
    tops.push({ top: Math.max(0, Math.round(top)), heading: text.slice(0, 80) });
  }
  tops.sort((a, b) => a.top - b.top);
  return { max, tops: tops.slice(0, ${MANY_SECTIONS}) };
})()`;

// What SECTIONS handed over, held here to the bounds it keeps in the page,
// as shots.js heldInfo() holds what a page says of itself: the scroll's
// length, and the MANY_SECTIONS first tops, each a number with a heading of
// 80 characters at most. The headings go into the tour's stops.
function heldTops(value) {
  const number = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const read = value && typeof value === "object" ? value : {};
  const tops = [];
  for (const top of Array.isArray(read.tops) ? read.tops.slice(0, MANY_SECTIONS) : []) {
    if (top && typeof top.heading === "string") tops.push({ top: number(top.top), heading: pageWords(top.heading.slice(0, 80)) });
  }
  return { max: number(read.max), tops };
}

// Up to two stops between half a screen and three and a half screens down,
// at least two thirds of a screen apart; plain screens when the page has
// no sections to stop at.
function chooseStops({ max, tops }, height, cover = 0) {
  if (max < height * 0.3) return [];
  const limit = Math.min(max, height * 3.5);
  const stops = [];
  for (const section of tops) {
    const y = Math.min(max, Math.max(0, section.top - cover - 8));
    if (y < height * 0.5 || y > limit) continue;
    if (stops.length && y - stops[stops.length - 1].y < height * 0.65) continue;
    stops.push({ y, heading: section.heading });
    if (stops.length === 2) break;
  }
  if (!stops.length) {
    for (const k of [0.9, 1.8]) if (height * k <= limit + height * 0.2) stops.push({ y: Math.min(max, Math.round(height * k)), heading: "" });
  }
  return stops.filter((stop, i, all) => i === 0 || stop.y - all[i - 1].y > height * 0.3);
}

// What a click on the link to url points at: its address, and the places,
// each a host as written, without the one dot that can end a name, as the
// run's rule reads it (see address.js hostOf()), and a port, at which a link
// to its path is a link to it: its own host on its port, the other names of
// this machine that the run takes for its host on its port (see pick.js
// sitesOf()), and on port 80 or 443, where the run's rule opens it (guard,
// see address.js guardFor()), its host on the other of 80 and 443, as it
// does on a host on the public internet, and the other of its name with www.
// and without, as www.acme.com of acme.com, on either. A link the run does
// not open is no link to the page: a menu's link to the same path on another
// port of the site, which the rule refuses, was clicked as the link to it,
// as the tour looked at the page's host alone, the run refused the click,
// and the page stayed where it was (see LOCATE in record.js); and so was a
// menu's link at the site's www name, which the rule takes for another host
// on a port other than 80 and 443, of a site given on this machine or its
// network, or where that name does not answer. With no rule, the page's own
// host and port alone. Read with the dot, the place of a page the tour took
// at http://site.test.:4000/pricing, from a relative link on the home page
// of a site given there, was site.test.:4000 alone, so on a page it reached
// at http://site.test:4000/ by an absolute link the menu's /pricing was no
// link to it, and the tour went on with a crossfade.
async function linkTo(url, guard) {
  const page = new URL(url);
  const portOf = (u) => u.port || (u.protocol === "https:" ? "443" : "80");
  const host = hostOf(page).toLowerCase();
  const port = portOf(page);
  const places = [`${host}:${port}`, ...sitesOf(url).slice(1).map((name) => `${name}:${port}`)];
  // Off 80 and 443 a link on another port is to another program, and the
  // rule opens no other name there.
  if (!guard || (port !== "80" && port !== "443")) return { href: url, places };
  const named = !net.isIP(host.replace(/^\[|\]$/g, ""));
  const forms = [host, ...(named ? [host.startsWith("www.") ? host.slice(4) : `www.${host}`] : [])];
  for (const form of forms) {
    for (const at of [port, port === "80" ? "443" : "80"]) {
      if (form === host && at === port) continue;
      const there = new URL(url);
      there.protocol = at === "443" ? "https:" : "http:";
      there.hostname = form;
      there.port = "";
      if (!(await guard.refuses(there.href).catch(() => NOT_WEB))) places.push(`${form}:${at}`);
    }
  }
  return { href: url, places };
}

// The link a target points at on the screen as it is, or null.
async function linkOnScreen(recorder, target) {
  const found = await recorder.locate(target, { timeout: 0, scroll: false });
  if (!found || found.covered) return null;
  const inside = found.top >= 0 && found.top + found.height <= recorder.viewport.height && found.left >= 0 && found.left + found.width <= recorder.viewport.width;
  return inside ? found : null;
}

// Whether the link a target points at shows on the page's first screen: a
// menu that scrolled away with the page is there again at the top.
async function linkAtTop(recorder, target) {
  const found = await recorder.locate(target, { timeout: 0, scroll: false });
  if (!found) return false;
  const { y } = await recorder.scrollState();
  return found.top + y >= 0 && found.top + y + found.height <= recorder.viewport.height;
}

// A heading or a link's words in a step's label: whole words, 40
// characters at most, without half of a character past U+FFFF at the cut,
// as an emoji or a tag character is: a cut that left one half alone put it
// in steps.json and demo.yaml as an escape of no character, and on the
// terminal as a sign of a character that could not be shown.
function quote(text) {
  const words = String(text).replace(/\s+/g, " ").trim();
  if (words.length <= 40) return `"${words}"`;
  const cut = words.slice(0, 40);
  let kept = cut.slice(0, cut.lastIndexOf(" ") > 20 ? cut.lastIndexOf(" ") : 40);
  const code = kept.charCodeAt(kept.length - 1);
  if (code >= 0xd800 && code <= 0xdbff) kept = kept.slice(0, -1);
  return `"${kept.replace(/[\s,;:.-]+$/, "")}…"`;
}

// What a tour says when it cannot show the address given, and of each page
// it leaves out as time runs short.
const RAN_OUT = "time ran out while recording; give more with --timeout";
const LEFT_FOR_TIME = "time ran out; give more with --timeout";

// How long a scroll down to a stop and the second spent there take, in
// seconds of the video, before the tour has seen what a page takes.
const STOP_SECONDS = 2.5;

// The tour as steps, made one page at a time: what a page shows is only
// known once it is open. Its first step opens the site by its host's name
// when it starts at the home page, and the page it starts at by its path
// and route otherwise, as a tour whose home page was left out does.
//
// It keeps reserve of the run's time for its end, as a demo's steps do,
// and goes on to a page only while the time left over would take a page
// as long as the longest one it showed so far, from the step that opened
// it to its last. Short of time, it shows the pages the user named first:
// a page's scrolls are left out when they would leave no room for the ones
// still to come, and so is a page it picked itself. Each page it does not
// show goes in left, with why, and a tour that cannot show the address
// given fails. clock: what the time is, in ms. guard: the run's rule, by
// which a link to the next page is one the run opens (see linkTo()).
async function* tourSteps(recorder, pages, { reserve = 60_000, left = [], clock = Date.now, guard = null } = {}) {
  // A step's label names a page, and the demo's note of a page left out for
  // time names its address, by their first 200 characters (see
  // shownAddress() in address.js): a page is kept where it landed, and a
  // site's redirect can make that address as long as it likes (see
  // pickPages()), its host as long as a name DNS takes, 253 characters,
  // which the first label names for a home page. The steps keep the whole
  // address where a visit opens it, and in expect, which the demo compares
  // with the page a click opened (see ledNote() in demo.js). Named whole, a
  // page that a redirect sent to a path of 12,000 characters gave a step's
  // label, and the summary's line of it, as long (Chrome 155).
  const host = shownAddress(new URL(pages[0].url).hostname.replace(/^www\./, ""));
  const placeOf = (url) => shownAddress(readable(`${new URL(url).pathname}${routeOf(url)}`));
  const spare = () => timeLeft() - reserve;
  // The pages from the one at index on that the user named.
  const owed = (from) => pages.slice(from).filter((page) => page.asked).length;
  const leave = (from, to = pages.length) => {
    for (const page of pages.slice(from, to)) left.push({ url: shownAddress(page.url), reason: LEFT_FOR_TIME });
    if (pages.slice(from, to).some((page) => page.given)) throw new Error(RAN_OUT);
  };
  if (spare() < 0) throw new Error(RAN_OUT);
  // The link to each page after the first, worked out before the first
  // opens: the rule can look a name up for it (see linkTo()), which takes as
  // long as the name's servers do, and on camera the page would stand still
  // meanwhile.
  const targets = await Promise.all(pages.map((page, i) => (i ? linkTo(page.url, guard) : null)));
  let longest = 0;
  let opened = clock();
  yield { action: "visit", url: pages[0].url, label: `Open ${pages[0].kind === "home" ? host : placeOf(pages[0].url)}` };
  for (let i = 0; i < pages.length; i++) {
    yield { action: "wait", seconds: i === 0 ? 1.6 : 1.1 };
    const cover = (await recorder.eval(TOP_COVER)) || 0;
    let stops = chooseStops(saidBy(recorder.tab, heldTops(await recorder.eval(SECTIONS))), recorder.viewport.height, cover);
    // A page with its scrolls, as this one would take with them, or as
    // long as the longest so far.
    const scrolls = stops.length * STOP_SECONDS * 1000 * (recorder.factor || 1);
    const whole = Math.max(longest, clock() - opened + scrolls);
    if (stops.length && spare() < scrolls + whole * owed(i + 1)) stops = [];
    for (const stop of stops) {
      yield { action: "scroll", to: stop.y, label: stop.heading ? `Scroll to ${quote(stop.heading)}` : "Scroll down" };
      yield { action: "wait", seconds: 1 };
    }
    longest = Math.max(longest, clock() - opened);
    // The next page: one the tour picked is left out while showing it
    // would leave no room for the ones the user named after it.
    let j = i + 1;
    while (j < pages.length && !pages[j].asked && spare() < longest * (1 + owed(j + 1))) j++;
    leave(i + 1, j);
    const next = pages[j];
    const room = spare();
    if (next && room < longest) leave(j);
    if (!next || room < longest) {
      yield { action: "wait", seconds: stops.length ? 0.6 : 1.2 };
      return;
    }
    opened = clock();
    // A link to a #route goes by the query of the page it is on: a view
    // asked for with a query of its own is visited.
    const linkable = !routeOf(next.url) || new URL(next.url).search === new URL(pages[i].url).search;
    const target = linkable ? targets[j] : null;
    let link = target ? await linkOnScreen(recorder, target) : null;
    if (!link && target && stops.length && (await linkAtTop(recorder, target))) {
      yield { action: "scroll", to: "top", label: "Back to the top" };
      link = await linkOnScreen(recorder, target);
    }
    const where = placeOf(next.url);
    if (link) {
      // demo.yaml writes the click by the link's words only where they find
      // this link first, as a recording from it looks for them (see demo.js
      // asWritten()), and by its href as the page wrote it otherwise: by its
      // words, the click on a menu's link that came after one with the same
      // words on another port, which the tour passed over, was recorded
      // again on that one, the run refused it, and the page was missing
      // from the new video.
      const byWords = link.text ? await recorder.locate({ text: link.text }, { timeout: 0, scroll: false }) : null;
      const words = byWords && byWords.attribute === link.attribute ? link.text : "";
      const said = saidBy(recorder.tab, link.text);
      // The demo stops a page a click asks for that has given no answer in
      // 15 s (see watchDocs() in record.js), where the tour's check gave the
      // page a minute and had it. A click whose page it stopped so, with no
      // page come, is followed by a visit to that page, which waits for it
      // as long as a visit does, as where no link to it shows: else the tour
      // went on over the page before, scrolling to its parts again. So is
      // one whose request is still out as the step ends, as when the step's
      // own wait for the page ran out a moment before that stop (see
      // follow() in record.js): the visit takes the place of that request.
      const asked = Date.now();
      const stopped = recorder.stoppedAt || 0;
      const shown = (recorder.pages || []).length;
      yield { action: "click", target, label: link.text ? `Click ${quote(said)}` : `Open ${where}`, text: words, attribute: link.attribute, expect: next.url };
      const out = [...(recorder.docsOut || new Map()).values()].some((doc) => doc.sentAt >= asked);
      if ((recorder.pages || []).length === shown && ((recorder.stoppedAt || 0) > stopped || out)) yield { action: "visit", url: next.url, label: `Open ${where}` };
    } else yield { action: "visit", url: next.url, label: `Open ${where}` };
    // The pages left out on the way are passed over.
    i = j - 1;
  }
}

module.exports = { pickPages, tourSteps, readWhole, chooseStops, heldTops, quote, SECTIONS, MANY_SECTIONS, RAN_OUT, LEFT_FOR_TIME };
