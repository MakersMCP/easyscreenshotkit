"use strict";

// The recording. The site opens in a headless window of its own, drawn at
// 1.5 pixels per CSS pixel (or more, for a deeper zoom) so a zoomed-in view
// stays sharp, and is used the way a person would use it: the pointer moves
// to what it clicks, text goes in a key at a time, the page scrolls. Chrome
// streams the window's screen meanwhile (Page.startScreencast), and every
// frame it sends is kept with the moment of the video it belongs to.
//
// Nothing is drawn into the page. The pointer, the zoom and the window
// around the page are added afterwards (compose.js) from what is written
// down here: where the pointer went and when, each click, key and scroll.
// So they move smoothly whatever rate the page itself was drawn at.
//
// Video time is not the clock's:
// - Loading a page is cut out. The recording pauses while a page opens and
//   is cleaned up, and the next part comes in with a short crossfade.
// - A scroll is drawn a frame at a time: the page is moved to exactly where
//   each frame of the video needs it and the frame showing it is kept, so
//   the scroll is even however slowly the machine draws.
// - A page that draws slowly is recorded in slow motion, its animations and
//   videos slowed to match, and played back at speed.

const fs = require("fs");
const path = require("path");
const { openTab, closeTab, tellHeld, sendInput, navigate, drawnSoFar, currentUrl, evaluateOwn, callOwn, resolveOwn, OWN_CACHED, BARRED, UNREACHED, CAME, HALTED, NOT_A_PAGE, CLOSED_UNDER, keepUnreached, keptOnce, outside } = require("./chrome");
const { metrics, walk, waitForContent, settle, watchRequests, watchFiles, networkQuiet, waitForDrawn, waitForScene, waitForFonts, resetPictureWait, waitForPictures, hidden, OF_THE_PAGE } = require("./page");
const { shownAddress, digestOf, NOT_WEB } = require("./address");
const { saidBy, withUserOf, readAsPath, asNamed } = require("./signedin");
const { clean } = require("./clean");
const { readInfo, siteName, lostFiles, cutWords, LOSS, CUT_WORDS } = require("./shots");
const { routeOf, viewOf, viewKey, quotedWords, LONG_LINK } = require("./pick");
const { pageWords } = require("./text");
const { IN_PAGE } = require("./unseen");
const { ease, clamp, moveDuration, scrollDuration, curve, pointAt } = require("./motion");
const { lightnessOf } = require("./compose");
const { sleep, timeLeft } = require("./time");

// How long things take, in seconds of the video.
const FADE = 0.4; // crossfade into a page that was loaded off camera
const NAV_HOLD = 0.3; // the old page stays up after the click that leaves it
const DWELL = 0.12; // the pointer rests on its target before it presses
const AFTER = { click: 0.6, key: 0.5, type: 0.4, hover: 0.8 };
const LIVE_WAIT = 1.2; // waiting on camera for something to appear, at most
// A page stays on camera this long at least before a visit leaves it, as a
// tour waits after each page it opens and the page shown last stays up
// (see demo.js LAST_PAGE).
const SHOWN = 1.1;
const BACK = 0.25; // the crossfade back to the page after a wait off camera
// A page is walked this many screens down before it is recorded, so lazy
// pictures and scroll-revealed parts are there when the demo gets to them.
const WALK_SCREENS = 6;
// How long fresh() takes a later frame than the first of a stream started
// anew, in ms of the real time, off camera (see fresh()).
const SETTLE_MS = 250;
// Chrome's answer to a call for the page the tab shows while that page is
// being replaced by another document, as to the restart of the stream or to
// a read of the tab's history (see fresh() and ready()).
const NOT_ACTIVE = "Not attached to an active page";
// How long a frame is held back from when the browser drew it before it is
// kept, in ms of the real time (see keep()). It is also how late the
// recorder may hear of a document that came with nothing announced and
// still keep no frame of it as it came (see onDocument()): the recorder
// hears of it when its own loop gets to the browser's word, and a busy
// machine holds that loop. On Chrome 155, with sixteen recordings at once
// on two cores, it heard of a page loaded anew at most 84 ms after the time
// Chrome itself gives for that page's coming; Chrome gives none for a page
// the back/forward cache brings back. The tests make it hear of such a
// page 200 ms late on top of that, and this is about twice the two
// together.
const HOLD_MS = 600;
// How long a request for another document that a page made itself is given
// to answer, in ms of the real time from when the browser sent it, before
// the demo stops it (see watchDocs()), and how long follow() waits for the
// page a step asked for.
const DOC_WAIT_MS = 15_000;
// The answers to a request for a document after which the browser commits
// none and stays on the page it shows (No Content and Reset Content): on
// Chrome 155 the request then fails as aborted, and no page comes.
const NO_DOCUMENT = new Set([204, 205]);
// How long a request for a document that ended as canceled, as one that
// window.stop() right after a move ends, must stay the last of the page's
// moves and requests for a document before the waits for its page take it
// that none comes (see wentNowhere()): a second move the page makes ends
// the first's request in the same way, and Chrome 155 told of that second
// move within a few ms of the first's end, its own request then on its way.
const NOWHERE_MS = 500;
// How many pages the holds of one step follow within their seconds, a page
// the page moved on to or one of the tab's history alike (see holdWhole()):
// past them, the next move that brings a page, or that is still under way
// when the seconds are up, ends the hold at that move, and the step follows
// it after the hold, as a click's step follows the page its click opened.
// Each page followed is made ready off camera, which
// took about 13 s on Chrome 155 for a page that reloads itself 300 ms after
// its load event, and 7 to 50 s for one that reloads at it, while the video
// gains only the time the page stays on camera before it moves on again:
// followed with no bound, the first held wait: 3 for 155.5 s, and the
// second held it until the run's time was up, in runs of 180 s and 300 s
// alike, where the demo failed in the words for time.
const HOLD_PAGES = 2;
// The times running that the page made ready is replaced before the
// recording goes on from it, with no frame kept and no page visited between
// (see release() and visit()), at which the demo stops: ready() ends at its
// last depth with that page already replaced by a document nothing
// announced, or by one a move of the page's brought (see lastDepth()), or
// the browser refuses a read of that page at the last depth (see ready()),
// or the restart of the stream (see replacedAtRestart()), as it does while
// the page is being replaced, or a document nothing announced comes between
// ready()'s end and that restart (see fresh()), or a page the one made ready
// sent itself on to comes before the video has a frame of it, for the third
// time running or later (see comeIn()). The first time, the document that
// came is made ready after it, by back() as one the tab's history brings
// back is, or at the last depth again where a read was refused, or in the
// place of the page that gave way. At
// READY_TRIES the page moves on or reloads as soon as it has come, as one
// that reloads itself at its load event does: no page of it stays to be
// shown, as the video keeps no frame of a page that was not made ready (see
// keep()), and the demo stops in words that say so (see replacedWords()). A
// window that starts and keeps no frame does not start the count again: on
// a page that reloaded itself by history.go(0) at its load event a window
// started after the first time and kept nothing, and with the count started
// again there the demo went on to "No frame was recorded." at 326 s. With
// no bound, a demo of visit / and wait: 3 on a page that reloads itself at
// its load event made one page ready after another for 6.5 to 7.7 minutes
// and ended in "No frame was recorded.", or in a demo of a single frame, on
// Chrome 155. A read refused at the last depth where the document that came
// is Chrome's own error page, for an address the page went on to that could
// not be opened, is not counted: the demo stops in the words for an address
// that could not be opened, as that page made ready does (see
// replacedAsReady() and readyAt()), and so does such a page come in any of
// the other ways above (see lastDepth(), replacedAtRestart(), fresh() and
// comeIn()).
const READY_TRIES = 2;

// The words the demo stops in at READY_TRIES, which name the page made
// ready by the first 200 characters of its address (see shownAddress() in
// address.js), as a redirect can make it as long as it likes.
const replacedWords = (url) => `${shownAddress(url)} moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`;
// The words the demo stops in where Chrome's own error page came in place
// of a page, which name the address that could not be opened as
// replacedWords() names one.
const unopenedWords = (url) => `${shownAddress(url)} could not be opened.`;
// What a depth of ready() gives where the page it made ready is to be
// replaced by the one that came, made ready at the next depth (see ready()).
const DEEPER = Symbol("deeper");

// ─── in the page ───────────────────────────────────────────────────────────
// Every script here runs in easyscreenshotkit's own world in the page, out
// of the reach of the page's scripts (see OWN_WORLD in chrome.js).
//
// Finds what a step points at: a CSS selector, the words on it, or a link to
// an address. Interactive elements win over plain text, then the first in
// the page's order. Words are matched without the characters that show
// nothing (see HIDDEN in pick.js), on both sides: demo.yaml leaves them out
// of the words a tour read, and a recording from it still finds a link
// whose words hold them. A link to an address with a #route is a link to that
// view; for one without, a link to the page itself goes before a link to a
// view of it. A link to the address's path is a link to it at one of
// spec.places alone, each a host as written, without the one dot that can
// end a name, and a port that the run opens for it (see tour.js linkTo()),
// or at the address's own host and port where spec names none: at another of
// this machine's names on the address's port too, as a site given at
// http://127.0.0.1:4000/ links its pages at http://localhost:4000/, as
// Jekyll writes them, where the tour, which takes those pages at 127.0.0.1,
// found no link to them and moved on to each with a crossfade, though the
// menu had it; and not on another port of the address's own host, as a
// menu's https://acme.com:8443/pricing on a site given at http://acme.com/,
// which the tour clicked first, as it looked at the host alone, and the run
// refused, so the page stayed where it was and the page the tour picked was
// missing from the video; nor at its www name where the run does not open
// that, as a menu's http://www.site.test:4000/features on a site given at
// http://site.test:4000/, which the tour clicked first as it read hosts
// without www.; nor by another scheme than http and https, as a menu's
// news://acme.com/pricing, which the tour clicked first as it read the host,
// the port and the path of a link of any scheme, the browser did not open
// it, and the page stayed where it was. A link's host is read without that
// dot too, as the rule for the addresses a run opens reads it (see
// address.js hostOf()): on a site given at http://site.test.:4000/, the
// menu's /pricing on the page the tour reached at
// http://site.test.:4000/features, by a relative link of the home page, is a
// link to the page it took at http://site.test:4000/pricing, from an
// absolute one, where the tour found none and went on to it with a
// crossfade. Returns its box on the screen, its words and, for a link, its
// href as the page wrote it where that is LONG_LINK characters at most, as
// the tour passes over a longer link (see pick.js rankLinks()), or null;
// for a CSS selector the browser cannot read, { error: NOT_CSS }.
const NOT_CSS = "is not a CSS selector the browser can read";
// What lies on top at a point of the screen, in each open shadow root on the
// way: the document names a component by its host alone, whose own box can
// have no size, and not what lies over the page inside it.
const HIT_AT = `((x, y) => {
  let hit = document.elementFromPoint(x, y);
  while (hit && hit.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner.getRootNode() !== hit.shadowRoot) break;
    hit = inner;
  }
  return hit;
})`;

// The element another is drawn in: its parent, the place a component gives it,
// or that component, where contains() and parentElement end at its edge.
const ABOVE = `((el) => el.assignedSlot || el.parentElement || el.getRootNode().host || null)`;

const LOCATE = `((spec) => {
  const seen = ${IN_PAGE};
  const norm = (s) => seen(String(s || "").replace(/[\\u200b\\u2060\\ufeff\\u{e0000}-\\u{e007f}]/gu, "")).replace(/\\s+/g, " ").trim().toLowerCase();
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    return el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;
  };
  const hitAt = ${HIT_AT}, above = ${ABOVE};
  const within = (one, other) => { for (let at = one; at; at = above(at)) if (at === other) return true; return false; };
  const routeOf = (u) => { const m = /^#(?:\\/|!\\/?)(.*)$/.exec(u.hash); return m && m[1].replace(/^\\/+/, "") ? u.hash.replace(/\\/+$/, "") : ""; };
  const keyOf = (href) => {
    try { const u = new URL(href, location.href); if (u.protocol !== "http:" && u.protocol !== "https:") return null; return { host: u.hostname.toLowerCase().replace(/\\.$/, ""), port: u.port || (u.protocol === "https:" ? "443" : "80"), path: u.pathname.replace(/\\/+$/, "").toLowerCase() || "/", route: routeOf(u) }; } catch (e) { return null; }
  };
  let found = [];
  if (spec.css) {
    try { found = [...document.querySelectorAll(spec.css)].filter(shown); } catch (e) { return { error: ${JSON.stringify(NOT_CSS)} }; }
  } else if (spec.href) {
    const want = keyOf(spec.href);
    const places = (spec.places || (want ? [want.host + ":" + want.port] : [])).map((place) => String(place).toLowerCase());
    const page = (key) => key.path === want.path && places.includes(key.host + ":" + key.port);
    const links = [];
    for (const a of document.querySelectorAll("a[href]")) {
      const key = keyOf(a.href);
      if (want && key && page(key) && (!want.route || key.route === want.route) && shown(a)) links.push([a, key]);
    }
    const top = (a) => (a.closest("header, nav, [role=banner], [role=navigation]") ? 0 : 1);
    const view = (key) => (want.route || !key.route ? 0 : 1);
    found = links.sort((a, b) => view(a[1]) - view(b[1]) || top(a[0]) - top(b[0])).map(([a]) => a);
  } else {
    const want = norm(spec.text);
    const label = (el) => norm(el.innerText || el.value || el.getAttribute("aria-label") || el.title || "");
    // The words alone first, then words that hold them; something to click
    // before plain text, and of plain text the innermost element.
    const active = [...document.querySelectorAll("a, button, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=switch], input[type=submit], input[type=button], summary, label, select, [onclick]")].filter(shown);
    const text = () => [...document.querySelectorAll("h1, h2, h3, h4, h5, h6, p, span, div, li, td, th, dt, dd, strong, em, b, small")].filter((el) => norm(el.innerText).includes(want) && shown(el));
    const area = (el) => { const r = el.getBoundingClientRect(); return r.width * r.height; };
    found = active.filter((el) => label(el) === want);
    if (!found.length) found = text().filter((el) => norm(el.innerText) === want).sort((a, b) => area(a) - area(b));
    if (!found.length) found = active.filter((el) => want && label(el).includes(want));
    if (!found.length && want) found = text().sort((a, b) => area(a) - area(b));
  }
  const el = found[0];
  if (!el) return null;
  window.__easyscreenshotkitTarget = el;
  const r = el.getBoundingClientRect();
  // The point to press: the middle, or another spot of the box when
  // something lies over the middle.
  let x = r.left + r.width / 2, y = r.top + r.height / 2, covered = true;
  for (const [fx, fy] of [[0.5, 0.5], [0.3, 0.5], [0.7, 0.5], [0.5, 0.3], [0.5, 0.7]]) {
    const px = r.left + r.width * fx, py = r.top + r.height * fy;
    const hit = hitAt(px, py);
    if (hit && (within(hit, el) || within(el, hit))) { x = px; y = py; covered = false; break; }
  }
  const link = el.closest("a");
  const attribute = link ? link.getAttribute("href") || "" : "";
  return { x, y, left: r.left, top: r.top, width: r.width, height: r.height, covered, text: label0(el), attribute: attribute.length <= ${LONG_LINK} ? attribute : "", newTab: !!(link && /^_blank$/i.test(link.target)) };
  function label0(e) { return String(e.innerText || e.value || e.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 60); }
})`;

// What LOCATE handed over, held here to the bounds it keeps in the page, as
// shots.js heldInfo() holds what a page says of itself: numbers for the box
// and the point, its words to 60 characters, a link's href as written only
// where that is LONG_LINK characters at most (it goes into demo.yaml), and
// two booleans; or its one error; or null.
function heldPlace(value) {
  if (!value || typeof value !== "object") return null;
  if (value.error !== undefined) return value.error === NOT_CSS ? { error: NOT_CSS } : null;
  const number = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    x: number(value.x),
    y: number(value.y),
    left: number(value.left),
    top: number(value.top),
    width: number(value.width),
    height: number(value.height),
    covered: value.covered === true,
    text: typeof value.text === "string" ? pageWords(value.text.slice(0, 60)) : "",
    attribute: typeof value.attribute === "string" && value.attribute.length <= LONG_LINK ? value.attribute : "",
    newTab: value.newTab === true,
  };
}

// The page's scroll: where it is, how far it goes, and whether the page
// itself scrolls or a box inside it does (an app's main pane).
const SCROLLER = `(() => {
  const doc = document.scrollingElement || document.documentElement;
  const max = Math.max(0, doc.scrollHeight - innerHeight);
  if (max > 4) { window.__easyscreenshotkitScroller = null; return { inner: false, y: scrollY, max }; }
  let best = null, area = 0;
  for (const el of document.querySelectorAll("body *")) {
    if (el.scrollHeight <= el.clientHeight + 4) continue;
    const s = getComputedStyle(el);
    if (!/(auto|scroll|overlay)/.test(s.overflowY)) continue;
    const r = el.getBoundingClientRect();
    const a = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    if (a > area) { area = a; best = el; }
  }
  window.__easyscreenshotkitScroller = best;
  if (!best || area < innerWidth * innerHeight * 0.25) return { inner: false, y: scrollY, max: 0 };
  return { inner: true, y: best.scrollTop, max: best.scrollHeight - best.clientHeight };
})()`;

// Readies the page to hear the real mouse at the pointer (see
// inputReaches()): it listens for the next move, and the promise settles
// once the page has drawn twice, by when the browser routes a move by the
// page as it is now, with the frames under the pointer set aside, or after
// 300 ms.
const PROBE_START = `(() => {
  window.__easyscreenshotkitMoved = false;
  addEventListener("mousemove", () => { window.__easyscreenshotkitMoved = true; }, { capture: true, once: true });
  return new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(() => done(true)));
    setTimeout(() => done(true), 300);
  });
})()`;

// A frame, as a map or a video is, takes the moves over it in a document of
// its own, which the page does not hear (see inputReaches()). Called on an
// element the browser's hit test found under the pointer: one that holds a
// document of its own, or that is known to (owner), takes no pointer events
// until it is put back, and how its style was is returned for that; any
// other gives null. Its own style is set, which a page's
// Content-Security-Policy does not stop as it stops a style sheet. One
// whose own pointer-events the page wrote in more than 100 characters (a
// keyword is short, a var() of the page's need not be) is left as it is
// and gives null too, so what is handed back stays small.
const SET_ASIDE = `function (owner) {
  if (!owner && !/^(IFRAME|FRAME|OBJECT|EMBED|FENCEDFRAME|PORTAL)$/.test(this.tagName)) return null;
  const was = [this.style.getPropertyValue("pointer-events"), this.style.getPropertyPriority("pointer-events"), this.hasAttribute("style")];
  if (was[0].length > 100) return null;
  this.style.setProperty("pointer-events", "none", "important");
  return was;
}`;

// What SET_ASIDE handed back, held here to what it gives in the page: the
// frame's own pointer-events as written, 100 characters at most, its
// priority ("" or "important") and whether it had a style attribute; or
// null. It goes back to the page in PUT_BACK.
function heldAside(was) {
  if (!Array.isArray(was) || was.length !== 3) return null;
  const [value, priority, had] = was;
  if (typeof value !== "string" || value.length > 100 || (priority !== "" && priority !== "important") || typeof had !== "boolean") return null;
  return [value, priority, had];
}

// Gives a frame set aside its pointer events back, as they were.
const PUT_BACK = `function (value, priority, had) {
  if (value) this.style.setProperty("pointer-events", value, priority);
  else this.style.removeProperty("pointer-events");
  if (!had && !this.getAttribute("style")) this.removeAttribute("style");
}`;

const PROBE_GROUP = "easyscreenshotkit-probe";

// A glide: the page moves itself to the next position on each animation
// frame (every skip-th one), and notes where it really went and when.
const GLIDE = `((positions, inner, skip) => new Promise((done) => {
  const el = inner ? window.__easyscreenshotkitScroller : null;
  const out = [];
  let i = 0;
  let n = 0;
  const tick = () => {
    if (n++ % skip === 0) {
      if (i >= positions.length) return done(out);
      if (el) el.scrollTop = positions[i];
      else window.scrollTo({ top: positions[i], left: 0, behavior: "instant" });
      out.push([el ? el.scrollTop : scrollY, Date.now()]);
      i++;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}))`;

// What a fixed or sticky bar at the top of the screen covers: a scroll to
// an element stops below it.
// A pinned box of no size, as a component's own can be, covers what the boxes
// in it cover there.
const TOP_COVER = `(() => {
  const hitAt = ${HIT_AT}, above = ${ABOVE};
  let bottom = 0;
  for (const x of [0.25, 0.5, 0.75]) {
    let inside = 0;
    for (let el = hitAt(innerWidth * x, 4); el && el !== document.body && el !== document.documentElement; el = above(el)) {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const covers = r.top <= 4 && r.height < innerHeight * 0.4 ? r.bottom : 0;
      if (s.position === "fixed" || s.position === "sticky") {
        bottom = Math.max(bottom, r.width && r.height ? covers : inside);
        break;
      }
      inside = Math.max(inside, covers);
    }
  }
  return Math.round(bottom);
})()`;

// A box that floats up later (a newsletter offer after a few seconds, a
// chat bubble that loads late) is hidden the way the first clean-up hid the
// others: anything new fixed to the screen that is not the page's own top
// bar or side bar. What the demo opened on purpose stays: whatever comes up
// within a few seconds of a click or a key (a menu, a dialog), and what
// comes up next to the pointer as it moves (a tooltip, a hover card). So does what
// comes up in an app the page draws in a scaled frame (see OF_THE_PAGE in page.js).
const WATCH_FLOATING = `(function (keepMs) {
  if (window.__easyscreenshotkitFloating) return;
  let input = -1e9, moved = -1e9, px = -1e9, py = -1e9;
  addEventListener("pointerdown", () => { input = performance.now(); }, true);
  addEventListener("keydown", () => { input = performance.now(); }, true);
  // Not where the kit puts the pointer out of the way: an offer that came up in that corner stayed.
  addEventListener("pointermove", (e) => { if (e.clientX >= innerWidth - 2 && e.clientY >= innerHeight - 2) return; moved = performance.now(); px = e.clientX; py = e.clientY; }, true);
  const nearPointer = (r) => performance.now() - moved < keepMs && px >= r.left - 240 && px <= r.right + 240 && py >= r.top - 240 && py <= r.bottom + 240;
  const chromeOf = (r) => {
    const topBar = r.top <= 20 && r.height <= innerHeight * 0.3;
    const sideBar = r.height >= innerHeight * 0.5 && r.width <= innerWidth * 0.35 && (r.left <= 2 || r.right >= innerWidth - 2);
    return topBar || sideBar;
  };
  // A fixed box of no size is measured by what it holds, as the first
  // clean-up does: a site's header can sit in one.
  const boxOf = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width >= 1 && r.height >= 1) return r;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const child of Array.prototype.slice.call(el.querySelectorAll("*"), 0, 200)) {
      const c = child.getBoundingClientRect();
      if (c.width < 1 || c.height < 1) continue;
      left = Math.min(left, c.left); top = Math.min(top, c.top); right = Math.max(right, c.right); bottom = Math.max(bottom, c.bottom);
    }
    return right > left ? { left, top, right, bottom, width: right - left, height: bottom - top } : null;
  };
  const ofThePage = ${OF_THE_PAGE};
  const check = (el) => {
    if (!(el instanceof Element) || own.has(el) || el === document.body || el === document.documentElement) return;
    const s = getComputedStyle(el);
    if (s.position !== "fixed" || s.display === "none" || parseInt(s.zIndex, 10) < 0) return;
    const r = boxOf(el);
    if (!r || chromeOf(r) || nearPointer(r) || ofThePage.call(el)) return;
    el.style.setProperty("display", "none", "important");
  };
  // The boxes that show as the watch starts are the page's own, as the
  // clean-up left them (see overlaysOf() in clean.js): a button beside the
  // menu that changes its class as the page scrolls stays. Not a bar at an
  // edge, which can open over the page, nor a box kept hidden until its time
  // comes, as a newsletter offer can be. A component's boxes are in a shadow
  // root of its own, which neither a search of the document nor a watch of it
  // sees into, so each open one is searched and watched too.
  const own = new WeakSet();
  const watched = new WeakSet();
  const watch = (root) => {
    if (watched.has(root)) return;
    watched.add(root);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "open"] });
  };
  const visit = (root, each, most) => {
    const left = [root];
    while (left.length && most > 0) {
      const from = left.pop();
      for (const el of [...(from.nodeType === 1 ? [from] : []), ...Array.prototype.slice.call(from.querySelectorAll("*"), 0, most)]) {
        most--;
        each(el);
        if (!el.shadowRoot) continue;
        watch(el.shadowRoot);
        left.push(el.shadowRoot);
      }
    }
  };
  const seen = new Set();
  let queued = false;
  const observer = new MutationObserver((records) => {
    if (performance.now() - input < keepMs) return;
    for (const record of records) {
      if (record.type === "childList") record.addedNodes.forEach((node) => node.nodeType === 1 && seen.add(node));
      else seen.add(record.target);
    }
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      for (const el of seen) visit(el, check, 300);
      seen.clear();
    });
  });
  watch(document.documentElement);
  visit(document, (el) => {
    const s = getComputedStyle(el);
    if (s.position !== "fixed" || s.visibility !== "visible") return;
    const r = boxOf(el);
    if (r && !chromeOf(r)) own.add(el);
  }, Infinity);
  window.__easyscreenshotkitFloating = observer;
})`;

// Scroll snapping and smooth scrolling would fight the frame-by-frame scroll.
const STEADY = `(() => {
  const style = document.getElementById("easyscreenshotkit-steady") || document.createElement("style");
  style.id = "easyscreenshotkit-steady";
  style.textContent = "html,body{scroll-snap-type:none!important;scroll-behavior:auto!important}";
  (document.head || document.documentElement).appendChild(style);
})()`;

const KEY_CODES = {
  Enter: [13, "Enter", "\r"], Tab: [9, "Tab"], Escape: [27, "Escape"], Backspace: [8, "Backspace"], Delete: [46, "Delete"], Space: [32, "Space", " "],
  ArrowUp: [38, "ArrowUp"], ArrowDown: [40, "ArrowDown"], ArrowLeft: [37, "ArrowLeft"], ArrowRight: [39, "ArrowRight"],
  Home: [36, "Home"], End: [35, "End"], PageUp: [33, "PageUp"], PageDown: [34, "PageDown"],
  Control: [17, "ControlLeft"], Alt: [18, "AltLeft"], Shift: [16, "ShiftLeft"], Meta: [91, "MetaLeft"],
};
const MODIFIER_BITS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const KEY_LABELS = { Meta: "⌘", Control: "Ctrl", Alt: "⌥", Shift: "⇧", Enter: "Enter", Escape: "Esc", Backspace: "⌫", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Space: "Space" };

function keyEvent(key) {
  const known = KEY_CODES[key] || (/^F([1-9]|1[0-2])$/.test(key) ? [111 + Number(key.slice(1)), key] : null);
  if (known) return { key: key === "Space" ? " " : key, code: known[1], windowsVirtualKeyCode: known[0], text: known[2] };
  const upper = key.toUpperCase();
  const code = /^[A-Z]$/.test(upper) ? `Key${upper}` : /^[0-9]$/.test(key) ? `Digit${key}` : "";
  return { key, code, windowsVirtualKeyCode: /^[A-Z0-9]$/.test(upper) ? upper.charCodeAt(0) : 0, text: key };
}

// A target as a step's words name it. A tour's link is named by the first
// 200 characters of the page it leads to (see shownAddress() in
// address.js), as the tour keeps that page where it landed, and a site's
// redirect can make its address as long as it likes (see linkTo() and
// pickPages() in tour.js).
const describe = (target) => (target.text !== undefined ? `text=${target.text}` : target.href ? `the link to ${shownAddress(target.href)}` : target.css);

// An entry of take.urls: the view at url, shown in the video from t on. It
// keeps the address as steps.json and the video's title bar name it, cut
// to its first 200 characters (see shownAddress() in address.js), and, not
// enumerated, digests of the whole address (key), of the view it is (view,
// see viewOf() in pick.js) and of that view's key (page, see viewKey()
// there, "" for an address it cannot read), by which steps.json tells its
// pages apart and gives each its title and why the tour took it (see
// pageEntries() in demo.js). The video's time bounds how many there are: a
// page that changed its own address about 21 times a second by
// history.pushState, to paths of 100,000 characters, had each kept whole
// for the whole demo and written into steps.json, 82,451,486 bytes of it
// after 40 s (Chrome 155).
function viewAt(t, url) {
  const whole = String(url || "");
  let page = "";
  try {
    page = digestOf(viewKey(whole));
  } catch {
    page = "";
  }
  return hidden({ t, url: shownAddress(whole) }, { key: digestOf(whole), view: digestOf(viewOf(whole)), page });
}

class Recorder {
  // chrome: a browser launched with the pixel density wanted; dir: where the
  // frames go; out: the folder the demo saves in, as the user gave it, for
  // what goes wrong (the frames go in a part of it that is gone by then);
  // viewport: the page's screen in CSS px.
  constructor(chrome, { dir, out = dir, base, fps = 30, viewport = { width: 1600, height: 900 }, hide = [], clean: tidy = true, theme = "light", lang = "", reducedMotion = false, log = () => {} }) {
    Object.assign(this, { chrome, dir, out, base, fps, viewport, hide, tidy, theme, lang, reducedMotion, log });
    this.unread = new Set();
    this.v = 0;
    this.live = null;
    this.windows = [];
    this.frames = [];
    // When each frame the video keeps was drawn, which tells finish() the
    // pages the video shows.
    this.drawnAt = [];
    this.count = 0;
    this.writes = [];
    // The frames held back before they are kept (see keep()), and the timer
    // that keeps them when their time comes.
    this.held = [];
    this.timer = null;
    this.pending = null;
    this.waiters = [];
    this.factor = 1;
    this.stepMs = 0;
    this.navAt = 0;
    // The main frame's requests for a document that a page made itself and
    // that have had no answer yet, each with its address and the timer that
    // stops it, when the demo last stopped one and which, when the last one
    // answered so that no document comes was sent, and when the last one
    // that ended as canceled was sent and ended (see watchDocs()); came:
    // whether the page a visit opens has come while the visit still waits
    // for it (see CAME in chrome.js).
    this.docsOut = new Map();
    this.stoppedAt = 0;
    this.stoppedDoc = null;
    this.noDocSent = 0;
    this.canceledDoc = null;
    this.came = false;
    // When a document came that nothing announced and that is not made
    // ready yet (see onDocument()), or 0, as the recorder heard it; and the
    // earliest it can have come, on the browser's clock of the frames.
    this.unready = 0;
    this.cutFrom = 0;
    // How many times running the page made ready was replaced before the
    // recording went on from it, since a frame was last kept or a visit last
    // opened a page (see READY_TRIES).
    this.replaced = 0;
    // The mark of the document ready() made ready last (see docMark()), or
    // null where the page gave none, and when ready() read it.
    this.madeDoc = null;
    this.madeAt = 0;
    // When ready() last ended, and whether the stream has not restarted
    // since (see fresh()).
    this.readyEnd = 0;
    this.freshDue = false;
    this.quiet = false;
    this.url = "";
    // The address with a user name and a password that a visit opened last,
    // which the page it shows tells without them (see signInFor() in
    // chrome.js): a visit after it to a path of that site is opened with them.
    this.signedUrl = "";
    // The address of the main frame's document that came last, not from the
    // back/forward cache, as committedAt says when, and for Chrome's own
    // error page the address it could not open (see onDocument()).
    this.committedUrl = "";
    // Where the main frame's document that came last, from the cache or not,
    // is Chrome's own error page, the address it could not open, else ""
    // (see onDocument()).
    this.unopenedUrl = "";
    // The address of another kind a page tried to open, until the tab is
    // known to take input since (see inputReaches()).
    this.outside = "";
    this.cursor = { x: viewport.width * 0.64, y: viewport.height * 0.76 };
    this.take = { start: { ...this.cursor }, shownAt: null, moves: [], clicks: [], typing: [], keys: [], scrolls: [], cuts: [], urls: [], refused: [], barred: [], unreached: [], stopped: [], lost: [], missing: [], pictures: [] };
    // The downloads the pages started, the documents they tried to open that
    // the run does not open and their requests for a document the demo
    // stopped, for steps.json's notes: each address once, cut to what the
    // notes print, RECORDS_MOST at most (see keptOnce() in chrome.js).
    this.keepRefused = keptOnce(this.take.refused);
    this.keepBarred = keptOnce(this.take.barred);
    this.keepStopped = keptOnce(this.take.stopped);
    this.pages = [];
  }

  async open() {
    this.tab = await openTab(this.chrome, { width: this.viewport.width, height: this.viewport.height, scale: 0, mobile: false, touch: false, agent: "desktop" }, { lang: this.lang, theme: this.theme, reducedMotion: this.reducedMotion });
    const tab = this.tab;
    // A view of a single page app is recorded once the data it asks for has
    // come.
    await watchRequests(tab);
    // The pages' own style sheets, scripts, fonts and data that did not
    // load, and their pictures lost to a closed connection (see finish()).
    this.files = watchFiles(tab);
    const { frameTree } = await tab.send("Page.getFrameTree");
    this.frameId = frameTree.frame.id;
    tab.on("Page.screencastFrame", (p) => this.onFrame(p));
    tab.on("Inspector.targetCrashed", () => (this.crashed = true));
    // A navigation the page asks for (a link, a form, a script), which may
    // or may not load a new document: the page itself changing its address
    // (the history API, a #hash) starts "loading" too, on some sites at
    // every frame of a scroll, so only a new document committing counts. A
    // form's move to an address of another kind that the page's own guard
    // cancelled is told here all the same (see HOLDS in chrome.js), and by
    // nothing else until the step is done: it is taken as the refusal it
    // is, as the page goes nowhere, and is read no further. Waited for as a
    // move, a click on such a form's button held its step 14 s longer, and a
    // page that sent one as it was made ready 35 s.
    tab.on("Page.frameRequestedNavigation", (p) => {
      if (p.frameId !== this.frameId || (p.disposition && p.disposition !== "currentTab")) return;
      this.askedAt = Date.now();
      if (tab.holdsMoves && outside(p.url)) {
        this.refusedAt = this.askedAt;
        this.refusal = { url: p.url, why: NOT_WEB, left: true, stays: true };
        return;
      }
      if (this.quiet || this.navAt) return;
      this.navAt = Date.now();
      this.navUrl = p.url;
    });
    // A move of the tab's history to another document, by history.back(),
    // history.forward() or history.go(), as a click on a site's own Back
    // button makes: Chrome 155 tells no Page.frameRequestedNavigation for
    // it, but tells it starting with this, a few ms after the call. It is a
    // move the page asked for, waited for and judged as one (see follow()),
    // so a click's step waits for the page it brings, and one that cannot be
    // opened stops the demo at that step. With 0.1.5, which heard of it only
    // as its document came (see onDocument()), such a page came after the
    // click's step had ended where it was slow to come, or the machine
    // busy: the next step judged it, and stopped the demo in its own name,
    // and where the click was the last step the demo was saved without it,
    // and without a word. A move within the document (a #hash, or pushState
    // and the popstate back from it) brings no page and is not waited for
    // (see onView()), and one back to the tab's blank page, as from the
    // first page, brings nothing to make ready or judge and comes in as
    // before (see back()). historyAt: the move followed is one of the tab's
    // history, whose page the back/forward cache can bring back (see
    // follow()).
    tab.on("Page.frameStartedNavigating", (p) => {
      if (p.frameId !== this.frameId || p.navigationType !== "historyDifferentDocument" || /^about:/i.test(String(p.url))) return;
      this.askedAt = Date.now();
      if (this.quiet || this.navAt) return;
      this.navAt = Date.now();
      this.navUrl = p.url;
      this.historyAt = this.navAt;
    });
    this.watchDocs(tab);
    tab.on("Page.frameNavigated", (p) => this.onDocument(p));
    tab.on("Page.loadEventFired", () => (this.loadedAt = Date.now()));
    tab.on("Page.downloadWillBegin", (p) => this.onDownload(p));
    tab.on(BARRED, (b) => this.onBarred(b));
    // What the run's proxy did not pass on of a page's own requests, as a
    // picture or the data it fetches (see keepUnreached() in chrome.js).
    tab.on(UNREACHED, keepUnreached(this.take.unreached));
    tab.on("Page.navigatedWithinDocument", (p) => this.onView(p));
    await tab.send("Page.startScreencast", { format: "jpeg", quality: 90 });
  }

  // A download the page started, by a click or by itself: the browser
  // refuses it (see launch()), and the page stays where it is. left: the
  // page went to it itself, by a move that made it leave its own load
  // when that had not ended, and not by a link with a download attribute.
  // stays: a page that does so is still there, as drawn as it was.
  onDownload(p) {
    if (p.frameId !== this.frameId) return;
    this.refusedAt = Date.now();
    this.refusal = { url: p.url, why: NOT_A_PAGE, left: this.askedAt >= (this.committedAt || 0), stays: true };
    this.keepRefused(p.url);
  }

  // A document the page, a frame of it or a window it opened tried to open
  // (a link, a script) at an address the run does not open (see openTab):
  // it is not loaded, and the page stays where it is, as for a download.
  // One a visit's own page went to before it had loaded fails the visit
  // (see navigate()), and one after that is noted as any other. So is a move
  // the page's own guard cancelled (held, see HOLDS in chrome.js), heard of
  // once the step is done: the page never left for it.
  onBarred(b) {
    if (b.main && !b.held) {
      this.refusedAt = Date.now();
      this.refusal = { url: b.url, why: b.why, left: true, stays: Boolean(b.stays) };
    }
    // An address of another kind the browser itself was asked to open,
    // after which the tab may take no more input (see inputReaches()).
    // A redirect to one never reaches the browser, and the tab takes
    // input after it as before.
    if (b.asked && !this.outside) this.outside = b.url;
    const kind = b.main ? "page" : b.window ? "window" : "frame";
    this.keepBarred(b.url, (url) => ({ url, why: b.why, kind, handed: Boolean(b.handed) }));
  }

  // An app that changes its address without loading a page (its own
  // router): the title bar follows. A new #route is another page; a new
  // anchor (a page that marks the section scrolled to) is the same page.
  onView(p) {
    if (p.frameId !== this.frameId) return;
    this.sameAt = Date.now();
    this.sameUrl = p.url;
    const same = viewOf(p.url) === viewOf(this.url);
    this.url = p.url;
    if (!same) this.take.urls.push(viewAt(this.now(), p.url));
  }

  // The main frame's requests for a document. Each is out from when the
  // browser sends it until its answer comes or it fails, at the address it
  // was last sent to, as a redirect sends it on under the same id. One that a
  // page made itself (a link, a form, a script, the tab's history), not a
  // visit, and that has had no answer DOC_WAIT_MS after it was sent is
  // stopped there, as the browser's Stop button stops it, wherever the demo
  // is: in its wait for the page a step asked for (see follow()), in its
  // wait for what a step points at (see locate()), while it makes a page
  // ready (see ready()), and while a visit still waits for the page it
  // opened, once that page has come (see CAME in chrome.js). A request sent
  // while a visit is under way, before its page came, is the visit's own, or
  // the first try's (see navigate() in chrome.js), and is never timed (see
  // timeDocs()). A page that sent itself on so before its load event, as
  // one whose script at the end of its body sets location, holds the visit
  // that opened it until the stop, and so the wait for a page that a click
  // or the page before opened, as Chrome 155 fired its load event neither
  // while that request was out nor after the stop: the visit, or that wait,
  // then goes on with the page as it stands (see HALTED in chrome.js and
  // waitForLoad()). While such a request was out,
  // Chrome 155 answered no read of the page (Runtime.evaluate in either
  // world, Page.getLayoutMetrics) and no change of its pace
  // (Animation.setPlaybackRate) until it ended. With 0.1.4, which
  // had no such stop, a page whose request never got an answer held a click's
  // step 56 s, and a scroll after it failed in the words
  // "Page.getLayoutMetrics timed out"; a click on a target that came as the
  // page made such a request gave up after 55 s with the target on the page,
  // in the words "nothing on the page matches"; and a page that sent itself
  // on to such an address while it was made ready failed the visit in the
  // words "Page.getLayoutMetrics timed out" after 82 s. The page stays as it
  // is shown, and its own loads still under way end with the stop, as with
  // that button. A request that fails once the stop was sent is named in the
  // demo's notes (see refusalNotes() in demo.js); one whose answer came as
  // the stop went out is not, and its page, where it still comes, comes in
  // as a document nothing announced (see onDocument()).
  watchDocs(tab) {
    // Told only while a visit's navigate() runs (see visit()), until the
    // visit is done (see timeDocs()).
    tab.on(CAME, () => (this.came = true));
    tab.on("Network.requestWillBeSent", (p) => {
      if (this.docsDone || p.type !== "Document" || p.frameId !== this.frameId) return;
      const known = this.docsOut.get(p.requestId);
      if (known) return void (known.url = p.request.url);
      const doc = { id: p.requestId, url: p.request.url, sentAt: Date.now(), stopping: false, timer: null };
      this.docsOut.set(p.requestId, doc);
      if (!this.quiet || this.came) this.timeDoc(doc);
    });
    const ended = (p, failed) => {
      const doc = this.docsOut.get(p.requestId);
      if (!doc) return;
      clearTimeout(doc.timer);
      this.docsOut.delete(p.requestId);
      if (failed && doc.stopping) this.keepStopped(doc.url);
      // A request answered so that no document comes (see NO_DOCUMENT): the
      // waits for the page it would have brought end there (see follow()
      // and ready()), told by when it was sent. So may one that ended as
      // canceled with no answer, as one the page itself ends (see
      // wentNowhere()); the demo's own stop ends those waits by itself.
      if (!failed && NO_DOCUMENT.has(Number(p.response && p.response.status))) this.noDocSent = Math.max(this.noDocSent, doc.sentAt);
      if (failed && p.canceled) this.canceledDoc = { sentAt: doc.sentAt, at: Date.now() };
    };
    tab.on("Network.responseReceived", (p) => ended(p, false));
    tab.on("Network.loadingFailed", (p) => ended(p, true));
    // A new document of the main frame: each request for one sent before it
    // that is still out, but its own and one the demo is stopping, ended
    // with it, as the browser keeps one navigation of a frame at a time,
    // though the end can be kept from the tab's listeners, as the first
    // try's own failure is where Chrome tells it after the try's answer (see
    // keepOut() in chrome.js). Kept, such a request stayed in docsOut for
    // the rest of the demo, so wentNowhere() never held again, and a move
    // the page ended itself waited out DOC_WAIT_MS or the 40 s of
    // waitForAsked() (a stand-in in shots-browser.test.js).
    tab.on("Page.frameNavigated", (p) => {
      if (!p.frame || p.frame.parentId || p.frame.id !== this.frameId) return;
      for (const doc of [...this.docsOut.values()]) {
        if (doc.id === p.frame.loaderId || doc.stopping) continue;
        clearTimeout(doc.timer);
        this.docsOut.delete(doc.id);
      }
    });
  }

  timeDoc(doc) {
    doc.timer = setTimeout(() => this.stopDoc(doc), Math.max(0, doc.sentAt + DOC_WAIT_MS - Date.now()));
  }

  // Whether the page's own request for a document sent at or after at
  // ended so that no document comes, which ends the waits for the page it
  // would have brought (see follow() and waitForAsked()): answered so (see
  // NO_DOCUMENT), or ended as canceled with no answer, as window.stop()
  // right after a move ends it, with no other request for a document out,
  // no other move asked for since it was sent, and NOWHERE_MS gone since it
  // ended. A second move of the page's ends the first's request in the
  // same way: Chrome 155 told of that move first (see NOWHERE_MS).
  // Chrome 155 ended such a request as aborted 2 ms after it was sent, with
  // no answer and no page: a click's step waited out DOC_WAIT_MS and took
  // 16.6 s, and a visit to a page made ready that did so 1 s after its load
  // took 40.7 s, as the wait for the page it asked for ran out its 40 s.
  wentNowhere(at) {
    if (this.noDocSent >= at) return true;
    const ended = this.canceledDoc;
    return Boolean(ended) && ended.sentAt >= at && !this.docsOut.size && !(this.askedAt > ended.sentAt) && Date.now() - ended.at >= NOWHERE_MS;
  }

  // Once a visit is done: a request the page made after its page had come,
  // while the visit was still under way, that is not timed yet, as where the
  // tab was not told that page came (see CAME in chrome.js), is the page's,
  // and is stopped as above, DOC_WAIT_MS after it was sent. One sent before
  // that page came is the visit's own, or the first try's (see navigate()
  // in chrome.js), and is let be. That the visit's page came counts no more:
  // the next visit's own request is no page's.
  timeDocs() {
    this.came = false;
    for (const doc of this.docsOut.values()) if (!doc.timer && doc.sentAt > this.committedAt) this.timeDoc(doc);
  }

  // The stop, and the tab told of it, so a visit that waits for its page's
  // load event goes on with the page as it stands (see HALTED in chrome.js).
  // The request stopped is known as the stop is sent: the browser can end
  // it (Network.loadingFailed, which takes it out of docsOut) before it
  // answers the stop, and a wait for the page's requests (see
  // waitForDocsSince()) then asks undrawnStop() at once. Known only once
  // the browser answered, a click whose page's head sent it on 7 s after it
  // came went on in 1 of 12 runs on Chrome 155, and its step failed 53 s
  // after the stop, not at it.
  async stopDoc(doc) {
    if (this.docsOut.get(doc.id) !== doc) return;
    doc.stopping = true;
    this.stoppedDoc = { url: doc.url, sentAt: doc.sentAt };
    const tab = this.tab;
    await tab.send("Page.stopLoading", {}, 5_000).catch(() => {});
    this.stoppedAt = Date.now();
    tab.emit(HALTED, { url: doc.url });
  }

  // Once the recording has ended, or the tab is closed, no request is
  // stopped any more, and no timer is left to hold the run: a request the
  // page sends after that is not kept or timed either (docsDone). Kept and
  // timed, a request a page that asked for a move every 100 ms sent as the
  // demo closed its tab was stopped 15 s later in the tab the demo had
  // closed, which ended the process in a TypeError after the demo was made,
  // 2 of 20 runs (Chrome 155).
  dropDocs() {
    this.docsDone = true;
    for (const doc of this.docsOut.values()) clearTimeout(doc.timer);
    this.docsOut.clear();
  }

  // A new document of the main frame. A visit's is taken in visit(), and one
  // a request of the page's announced (a link, a form, a script, or a move
  // of the tab's history: see Page.frameRequestedNavigation and
  // Page.frameStartedNavigating in open()) where that move is followed (see
  // follow() and ready()). Any other is taken as a page a link opened is:
  // one the back/forward cache brings back, which no request brings,
  // whether the move of the tab's history that brings it was announced or
  // not, as one made while another move was awaited; one loaded anew for
  // such a move that was not announced; or one that came after the wait for
  // its request ended. It comes as the site sends it or as it was left, with
  // nothing of what ready() did to a page before: the clean-up, what hide
  // names and the watch for late boxes work in the document they ran in, and
  // the back/forward cache gives a page back scrolled where it was. So the
  // video stops where it is heard of, and the page before stays up a
  // moment, as for a link (see follow()). It is heard of when the
  // recorder's loop gets to the browser's word, which a busy machine holds,
  // and Chrome 155 tells no time of its own for a page the cache brings
  // back: so it is taken as come HOLD_MS before it was heard of, and no
  // frame drawn since then is kept, neither one held back now nor one that
  // comes later (see cutBack() and keep()), until it is made ready off
  // camera. Kept all the same is the frame a window started with where the
  // recorder made sure, after that frame came, that the tab still showed
  // the page made ready (see startLive()): a page that came in less than
  // HOLD_MS before, and that the tab's history took away, showed in no frame
  // without it, while the video named it. So the page before stands still
  // in the video for up to about HOLD_MS and the moment above. The
  // recording does not go on meanwhile (see startLive()): it is made ready
  // by back(), which run() and locate() call where they follow a link, or by
  // ready(), when it came while a page was made ready. A page the
  // back/forward cache brings back is no request's, as a request's page is
  // loaded anew: it is such a document also while a request is awaited, as
  // one that led nowhere (a link answered 204) before the page went back.
  // Of every one the recorder keeps whether it is Chrome's own error page,
  // and of one not from the cache when it came and its address. Chrome 155
  // gives its error page chrome-error://chromewebdata/ as its address and
  // the address it could not open as unreachableUrl: the second is kept, so
  // that words that name the document that came name the site's address
  // (see unansweredMove()), as the words do where a read of ready() was
  // refused as that page came (see replacedAsReady()).
  onDocument(p) {
    if (!p.frame || p.frame.parentId) return;
    const restored = p.type === "BackForwardCacheRestore";
    this.unopenedUrl = String(p.frame.unreachableUrl || "");
    if (!restored) {
      this.committedAt = Date.now();
      this.committedUrl = String(p.frame.unreachableUrl || p.frame.url || "");
    }
    if (this.quiet || (this.navAt && !restored)) return;
    const at = Date.now();
    if (this.live) {
      this.stopLive(at);
      this.v += NAV_HOLD;
    }
    // The earliest it can have come; while one is not made ready yet, the
    // earliest the first one can have come.
    if (!this.unready) this.cutFrom = at - HOLD_MS;
    this.unready = at;
    this.cutBack(this.cutFrom);
  }

  async close() {
    clearTimeout(this.timer);
    this.dropDocs();
    this.held = [];
    if (this.tab) {
      await this.tab.send("Page.stopScreencast", {}, 3_000).catch(() => {});
      await closeTab(this.chrome, this.tab);
      this.tab = null;
    }
  }

  // ─── time ────────────────────────────────────────────────────────────────
  now() {
    return this.live ? this.live.startV + (Date.now() - this.live.startReal) / 1000 / this.live.factor : this.v;
  }

  // Real milliseconds for seconds of video, at the pace being recorded.
  real(seconds) {
    return seconds * 1000 * (this.live ? this.live.factor : 1);
  }

  // Whether nothing more can be recorded: the browser ended or stopped
  // answering, or the tab crashed. No frame comes then, and the steps would
  // go on without any. The waits of the recorder that ask the tab nothing,
  // and look for what its events set or what a read of it gives, end here
  // (see hold(), waitForLoad(), follow(), ready(), locate() and redrawn()):
  // a page whose process died fires none of those events and gives no read,
  // while a call to such a tab fails at once (see openTab() in chrome.js).
  // The demo then fails in the words for what was lost (see lostWhy() in
  // demo.js). With 0.1.4, where hold() alone ended here, a demo's step held
  // in one of the others failed only after that wait had run out its time,
  // or, in redrawn()'s wait for the drawing to hold still, after a read had
  // equalled the one before three times running, as the reads of a crashed
  // tab all give the same nothing. The tests in shots-waits.test.js of a demo
  // whose tab crashes while it waits give the times on Chrome 155.
  lost() {
    return Boolean(this.crashed) || Boolean(this.chrome && this.chrome.gone());
  }

  // Waits for seconds of video, or until a navigation starts or a document
  // that nothing announced comes (see onDocument()).
  async hold(seconds) {
    const until = Date.now() + this.real(seconds);
    while (Date.now() < until && !this.navAt && !this.unready && !this.lost()) await sleep(Math.min(40, until - Date.now()));
  }

  // A wait step's seconds, or the pause of a visit, a scroll or a wait, held
  // whole: seconds of the video from when the hold begins. (The pause of a
  // click, a hover, typing or a key is held by hold(), which ends where the
  // page moves on, and a page the move brings comes in then, see runStep().)
  // A move the page makes meanwhile, by its own script, a link or the tab's
  // history, is recorded as it goes: one that brings no page, refused, to an
  // address of another kind, gone nowhere, stopped or within the document,
  // leaves the page that stayed on camera (see moveOutcome()), and one that
  // brings a page is followed within the hold, as one a click starts is after
  // its step (see follow() and back()): the video goes back to the move, the
  // page comes in made ready, the step names it as the page it opened
  // (record), and it shows for the seconds left. A move asked within the
  // seconds that is still under way when they are up is waited for off
  // camera, as follow() waits (see overtime()): the video stops at the
  // seconds' end, a page the move brings then is followed as above, the video
  // going back to the move, and where it brings none the video goes on from
  // the seconds' end. So the hold ends when its seconds are up, whichever
  // page shows then, or later only where following a move took longer than
  // the seconds left, and the time a page took to come is not in the video.
  // The holds of one step follow HOLD_PAGES pages at most between them
  // (held, which runStep() gives both): past them, a move that brings a page,
  // or one still under way when the seconds are up, ends the hold there, and
  // the step follows it once the hold is over, as a click's step follows the
  // page its click opened, so the step ends where that move was asked. So a
  // page that moves on again as soon as it is made ready has the holds of a
  // step follow two pages and leave one more to the step, however often it
  // moves on. A page to follow once the run's time is up ends the hold in
  // the words for time instead, also past HOLD_PAGES. With 0.1.4 a wait
  // ended at the first move its page asked for: a page that asked for a
  // refused address 3.3 s into wait: 10 had 3.3 s of it recorded, one that
  // asked for one every 500 ms through wait: 30 had a video of one frame,
  // and one that moved on to another page had the wait end as that page
  // came in (Chrome 155). Following each move that brings no page, as a
  // click's step does, took the video back to the move each time, so a page
  // that asked for one more often than the video could start again held a
  // wait without end. A move still under way at the seconds' end that was
  // left to the step's end, to be followed as a click's is, took the video
  // back to the move there: a page that came 5 s after a move 3 s into
  // wait: 6 had 3.3 s of the wait recorded, and with an address that never
  // answered steps.json gave the wait its 6 s over a video that went on from
  // the move, the next step starting 3 s before the wait's end (Chrome 155).
  async holdWhole(seconds, record, held = { pages: 0 }) {
    const end = this.now() + seconds;
    for (;;) {
      const until = Date.now() + this.real(end - this.now());
      let next = "";
      let from;
      while (!next && Date.now() < until && !this.lost()) {
        if (this.unready) next = "back";
        else if (this.navAt) {
          const outcome = this.moveOutcome(this.navAt);
          if (outcome === "page") next = "follow";
          else if (outcome === "none") this.navAt = 0;
        }
        if (!next) await sleep(Math.max(1, Math.min(40, until - Date.now())));
      }
      const win = this.live;
      const more = held.pages < HOLD_PAGES;
      if (!next && more && win && this.navAt && !this.unready && !this.lost() && Math.max(this.navAt, win.startReal) < until) ({ next, from } = await this.overtime(until));
      if (!next || this.lost()) return;
      if (timeLeft() <= 0) throw Object.assign(new Error("time ran out while recording; give more with --timeout"), { cut: true });
      if (!more) return;
      held.pages++;
      const page = next === "back" ? await this.back() : await this.follow(from);
      if (page && record) record.opened = page.url;
    }
  }

  // The end of a hold's seconds, at until, while the move the page asked for
  // within them (navAt) is still under way (see holdWhole()): the video
  // stops there, nothing a window took in after it kept, and the move is
  // waited for off camera until it is known what it brings (see
  // moveOutcome()), as follow() waits, DOC_WAIT_MS at most: the demo's stop
  // of a request that has had no answer (see watchDocs()) ends the wait
  // before. A page it brought is to be followed in the window that was live
  // (from), which goes back to the move (see follow()); where it brings none,
  // a document nothing announced came meanwhile (see onDocument()) or the
  // wait ran out, the move is let be and the video goes on from the seconds'
  // end, as it goes on in follow() where a move brought no page. An outcome
  // known by the end needs no stop: a page is followed, and the page that
  // stayed goes on on camera where the move brings none.
  async overtime(until) {
    const at = this.navAt;
    const known = this.moveOutcome(at);
    if (known === "page") return { next: "follow" };
    if (known === "none") {
      this.navAt = 0;
      return { next: "" };
    }
    const from = this.live;
    const stop = Math.min(Date.now(), until);
    this.stopLive(stop);
    this.cutAfter(stop);
    const started = Date.now();
    while (Date.now() - started < DOC_WAIT_MS && !this.moveOutcome(at) && !(this.unready >= at) && !this.lost()) await sleep(30);
    if (this.lost()) return { next: "" };
    if (this.committedAt >= at) return { next: "follow", from };
    this.navAt = 0;
    await this.fresh();
    await this.startLive({ fade: 0.15 });
    return { next: "" };
  }

  // ─── frames ──────────────────────────────────────────────────────────────
  onFrame(p) {
    this.tab.send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
    const frame = { ts: p.metadata.timestamp * 1000, y: p.metadata.scrollOffsetY || 0, data: p.data };
    if (this.tap) return void this.tap.push(frame);
    const waiter = this.waiters.find((w) => w.accepts(frame));
    if (waiter) {
      this.waiters.splice(this.waiters.indexOf(waiter), 1);
      clearTimeout(waiter.timer);
      waiter.resolve(frame);
      return;
    }
    for (let i = this.windows.length - 1; i >= 0; i--) {
      const win = this.windows[i];
      if (!(frame.ts >= win.startReal && frame.ts <= win.endReal)) continue;
      // None drawn since a document came with nothing announced, however
      // late it comes (see cutBack()).
      if (!(frame.ts >= win.cutAt)) this.keep(frame, win.startV + (frame.ts - win.startReal) / 1000 / win.factor, { win: true });
      return;
    }
    if (!this.pending || frame.ts >= this.pending.ts) this.pending = frame;
  }

  // The first frame that passes test, or null after ms.
  nextFrame(accepts, ms) {
    return new Promise((resolve) => {
      const waiter = { accepts, resolve };
      waiter.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        resolve(null);
      }, ms);
      this.waiters.push(waiter);
    });
  }

  // Ends the wait of nextFrame() whose test is accepts, as with no frame, so
  // that it takes no frame of a stream started later.
  endWait(accepts) {
    const waiter = this.waiters.find((one) => one.accepts === accepts);
    if (!waiter) return;
    this.waiters.splice(this.waiters.indexOf(waiter), 1);
    clearTimeout(waiter.timer);
    waiter.resolve(null);
  }

  // A frame of the video. It is held back until HOLD_MS after it was drawn,
  // then kept (see release()): a document that came with nothing announced
  // meanwhile takes it out (see cutBack()), and a request of the page's
  // takes out what a window took in after it (see cutAfter()). A frame with
  // no time of its own is taken as drawn when it is kept. One drawn since
  // such a document can have come, while it is not made ready yet, is not
  // kept: it can show that page as the site sent it (see onDocument()).
  // None after the recording ended (see finish()). win: a window took it
  // in, or started with it (see onFrame() and startLive()), where a glide's
  // frames are kept by scrollTo(); sure: the frame a window started with,
  // shown to be of the page made ready (see startLive()).
  keep(frame, v, { cut = false, win = false, sure = false } = {}) {
    const drawn = Number.isFinite(frame.ts) ? frame.ts : Date.now();
    if (this.ended || (this.unready && drawn >= this.cutFrom)) return;
    this.held.push({ drawn, data: frame.data, v, cut, win, sure });
    this.release();
  }

  // The frame kept last once more, at v: a position of a glide that no
  // frame showed (see scrollTo()). After the frames held back before it.
  again(v) {
    if (this.held.length) this.held.push({ drawn: this.held[this.held.length - 1].drawn, v, again: true });
    else if (this.lastFile) this.frames.push({ v, file: this.lastFile, cut: false });
  }

  // Keeps the frames held back whose time has come, or all of them, in the
  // order they came, each written to the frames folder; a timer keeps the
  // next when its time comes. A full disk is told when the step ends, not
  // left to fail the encoding later. A frame kept starts the count of pages
  // replaced as they were made ready again (see READY_TRIES).
  release(all = false) {
    const now = Date.now();
    while (this.held.length && (all || this.held[0].drawn + HOLD_MS <= now)) {
      const { drawn, data, v, cut, win, sure, again } = this.held.shift();
      if (again) {
        if (this.lastFile) this.frames.push({ v, file: this.lastFile, cut: false });
        continue;
      }
      this.drawnAt.push(drawn);
      const file = path.join(this.dir, `f${String(++this.count).padStart(6, "0")}.jpg`);
      this.writes.push(
        fs.promises.writeFile(file, Buffer.from(data, "base64")).catch((err) => {
          const full = err.code === "ENOSPC" || err.code === "EDQUOT" || err.errno === -122;
          this.writeError = this.writeError || `Could not save the video's frames in ${this.out}: ${full ? "the disk, or your disk quota, is full" : err.message}`;
        }),
      );
      // With what cutAfter() reads to take it out again.
      this.frames.push({ v, file, cut, drawn, win, sure });
      this.lastFile = file;
      this.replaced = 0;
    }
    clearTimeout(this.timer);
    this.timer = null;
    if (this.held.length) {
      this.timer = setTimeout(() => this.release(), Math.max(1, this.held[0].drawn + HOLD_MS - now));
      // The recording waits for nothing here: finish() keeps what is left.
      this.timer.unref();
    }
  }

  // Takes out every frame drawn since from that is held back, but one a
  // window started with that is shown to be of the page made ready (see
  // startLive()), and the one set aside for the next start of the
  // recording; the windows recorded so far keep none drawn since, however
  // late it comes (see onFrame()).
  cutBack(from) {
    this.held = this.held.filter((entry) => entry.drawn < from || entry.sure);
    if (this.pending && !(this.pending.ts < from)) this.pending = null;
    for (const win of this.windows) win.cutAt = Math.min(win.cutAt === undefined ? Infinity : win.cutAt, from);
    this.release();
  }

  // Takes out every frame a window took in that was drawn after at, held
  // back or kept already, with what finish() reads of it and a glide's place
  // that shows it again, but one a window started with that is shown to be
  // of the page made ready (see startLive()). A glide's own frames, which
  // scrollTo() keeps, stay: a page that sets its #hash as it scrolls keeps
  // its glide.
  cutAfter(at) {
    const after = (entry) => entry.win && !entry.sure && entry.drawn > at;
    this.held = this.held.filter((entry) => !after(entry));
    const gone = this.frames.filter(after);
    if (gone.length) {
      for (const frame of gone) this.drawnAt.splice(this.drawnAt.indexOf(frame.drawn), 1);
      const files = new Set(gone.map((frame) => frame.file));
      this.frames = this.frames.filter((frame) => !files.has(frame.file));
      this.lastFile = this.frames.length ? this.frames[this.frames.length - 1].file : null;
    }
    this.release();
  }

  // The screen as it is now: the stream is restarted, which sends a frame
  // even when nothing moves. The first frame of a stream started anew can
  // be one the browser has not drawn whole: on Chrome 155, with four demos
  // at once on two cores, it was black but for a corner of a page drawn
  // seconds before, in 5 of 24 runs whose page was asked for once more and
  // in 1 of 24 whose page came at once, and the page itself followed 16 to
  // 58 ms later. So the last frame that comes within SETTLE_MS of the first
  // is taken; a page that holds still sends no more. A frame that comes
  // while no wait for one is set, as the second of two the browser tells in
  // one read of the pipe, is kept as the pending one (see onFrame()), so the
  // later of that and the last one waited for is taken. None is taken while
  // a document that came is not made ready yet: no window starts on it (see
  // startLive()), and back() takes one once it is. A restart the browser
  // answers as it does while the page is being replaced is taken as that
  // page replaced (see replacedAtRestart()).
  async fresh() {
    const due = this.freshDue;
    this.freshDue = false;
    if (this.unready) {
      // A document nothing announced that came once ready() had ended,
      // before this restart of the stream right after it: the page made
      // ready was replaced as it was made ready, with no frame of it kept,
      // and the round counts toward READY_TRIES as a refused restart counts
      // (see replacedAtRestart()), Chrome's own error page stopping the demo
      // in the words for the address it could not open. Uncounted, a demo
      // of /a and /b that sent themselves on to each other 50 ms after
      // their load events ended in "No frame was recorded." in 1 of 4 runs,
      // and one was made of three pages of 0.3 s each (Chrome 155).
      if (due && this.unready >= this.readyEnd) {
        if (this.unopenedUrl) throw new Error(unopenedWords(this.unopenedUrl));
        if (++this.replaced >= READY_TRIES) throw new Error(replacedWords(this.url));
      }
      return;
    }
    const asked = Date.now();
    const accepts = (frame) => frame.ts >= asked - 50;
    const got = this.nextFrame(accepts, 2_000);
    await this.tab.send("Page.stopScreencast").catch(() => {});
    try {
      await this.tab.send("Page.startScreencast", { format: "jpeg", quality: 90 });
    } catch (err) {
      this.endWait(accepts);
      return this.replacedAtRestart(err);
    }
    let frame = await got;
    const until = Date.now() + SETTLE_MS;
    for (let next = frame; next; next = await this.nextFrame((later) => later.ts > frame.ts, Math.max(0, until - Date.now()))) frame = next;
    if (frame && !(this.pending && this.pending.ts >= frame.ts)) this.pending = frame;
  }

  // The restart of the stream answered err (see fresh()). Chrome 155
  // answered it NOT_ACTIVE as the page shown was replaced by another
  // document, on a page that reloads itself at its load event and on /a and
  // /b that send themselves on to each other at theirs. On the second,
  // ready() had ended with nothing heard of that document yet that keeps
  // the recording from going on (see onDocument()), and the answer, let
  // out, ended the demo in those words in 5 of 14 runs, before the demo
  // could tell that the page kept moving on. So it is taken as the page
  // made ready replaced: the document that came since ready() began to make
  // that page ready (see docMark()), or one that comes within DOC_WAIT_MS,
  // as follow() waits for a page, is taken as one nothing announced, not
  // made ready yet, so no window starts on it and back() makes it ready, or
  // follow() where the page asked for it, and the round counts toward
  // READY_TRIES as one whose page was replaced as it was made ready. Where
  // the tab crashed or the browser ended (see lost()), or no document comes,
  // the answer is let out as it is.
  async replacedAtRestart(err) {
    if (err.message !== NOT_ACTIVE) throw err;
    await this.cameSince(this.madeAt, err);
    // Chrome's own error page, as where the page made ready went on to an
    // address whose connection failed: nothing is counted and the demo stops
    // in the words for that address, as at the last depth (see lastDepth()).
    if (this.unopenedUrl) throw new Error(unopenedWords(this.unopenedUrl));
    if (++this.replaced >= READY_TRIES) throw new Error(replacedWords(this.url));
    if (this.unready) return;
    // As it was heard (see onDocument()).
    this.cutFrom = this.committedAt - HOLD_MS;
    this.unready = this.committedAt;
    this.cutBack(this.cutFrom);
  }

  // Slow motion: the page's animations, transitions and videos run at
  // 1/factor of their speed while it is recorded at that pace.
  async pace(rate) {
    await this.tab.send("Animation.setPlaybackRate", { playbackRate: rate }).catch(() => {});
    await this.eval(`document.querySelectorAll("video, audio").forEach((m) => { m.playbackRate = ${rate}; })`);
  }

  // The recording goes on, from the page shown, as a crossfade into it when
  // fade is given. Not while a document that came is not made ready yet
  // (see onDocument()), also one that came while the pace was set: it comes
  // in once it is (see back()). The frame it starts with is of the page made
  // ready where it was drawn after ready() read the tab's mark as it began,
  // and the tab, asked after that frame came, gives the same mark (see
  // docMark()): the tab showed that document and no other from the one read
  // to the other, the back/forward cache, which gives a document back as it
  // was left, included. No document that comes later takes that frame out
  // then, however soon (see cutBack()), as a page the tab's history takes
  // away a moment after it came in. This does not lean on the order in which
  // the browser's word and the frames reach the recorder: a frame that came
  // before the tab was asked was drawn before the tab answered. comes: the
  // page made ready comes in with this window. Where it asked for another
  // one since it was made ready and no frame is shown to be of it, that
  // request is waited for off camera, as one asked while it was made ready
  // is (see sentOn()), and where it brings a page no window starts and true
  // is given back (see comeIn()).
  async startLive({ fade = 0, comes = false } = {}) {
    await this.pace(1 / this.factor);
    if (this.unready) return false;
    const first = this.pending;
    const sure = Boolean(first) && first.ts >= this.madeAt && this.madeDoc !== null && (await this.docMark()) === this.madeDoc;
    if (this.unready) return false;
    if (comes && !sure && (await this.sentOn(this.readyEnd))) return true;
    if (this.unready) return false;
    if (fade) this.take.cuts.push({ t: this.v, fade });
    const shown = sure ? first : this.pending;
    if (shown) {
      this.keep(shown, this.v, { cut: fade > 0, win: true, sure });
      this.pending = null;
    }
    const win = { startReal: Date.now(), endReal: Infinity, startV: this.v, factor: this.factor };
    this.windows.push(win);
    this.live = win;
    return false;
  }

  // The recording stops at at, in the window live, or in win, one stopped
  // since, which then ends at at (see overtime() and follow()).
  stopLive(at = Date.now(), win = this.live) {
    if (!win) return;
    win.endReal = Math.max(win.startReal, at);
    this.v = win.startV + (win.endReal - win.startReal) / 1000 / win.factor;
    this.live = null;
  }

  // ─── the page ────────────────────────────────────────────────────────────
  // What an expression gives in easyscreenshotkit's own world in the page
  // (see OWN_WORLD in chrome.js), or undefined when it threw or the page
  // gave no answer.
  async eval(expression, timeout = 10_000) {
    const { result, exceptionDetails } = await evaluateOwn(this.tab, { expression, returnByValue: true, awaitPromise: true }, timeout).catch(() => ({ result: {} }));
    if (exceptionDetails) return undefined;
    return result ? result.value : undefined;
  }

  // A mark of the document the tab shows, and of each time it showed it:
  // the moment the page's own clock counts from (performance.timeOrigin),
  // and how many times the back/forward cache took that document in (see
  // OWN_CACHED in chrome.js). On Chrome 155 the clock stayed the same while
  // the tab showed that document, also once the cache brought it back, and
  // was another for each other document, the same page loaded anew and the
  // tab's blank page included; the count went up each time the tab left the
  // document for the cache, before the cache could bring it back. So two
  // reads give one mark only where the tab showed that one document between
  // them. null where the page gave no answer.
  async docMark() {
    const mark = await this.eval(`[performance.timeOrigin, globalThis[${JSON.stringify(OWN_CACHED)}]]`, 5_000);
    if (!Array.isArray(mark) || mark.length !== 2 || !Number.isFinite(mark[0]) || !Number.isSafeInteger(mark[1]) || mark[1] < 0) return null;
    return `${mark[0]} ${mark[1]}`;
  }

  // The title of the page shown, cut in the page and held here as readInfo()
  // cuts and holds a title (see shots.js READ_INFO and cutWords()).
  async viewTitle() {
    return saidBy(this.tab, pageWords(cutWords(await this.eval(`${CUT_WORDS}(document.title.trim())`))));
  }

  // Waits for the load event of the page that came after at, as follow()
  // and ready() wait for a page that a step or the page before opened,
  // until the time until (as Date.now() counts) or until done() says that
  // page left its own load. A page whose request for another page got no
  // answer, as one whose script at the end of its body sets location, is
  // taken as it stands once the demo stopped a request of the page's after
  // the page came (see watchDocs()), as a visit takes it (see HALTED in
  // chrome.js): Chrome 155 fired its load event neither while that request
  // was out nor after the stop. Before the stop ended this wait, follow()'s
  // ran out its 20 s, 5 s past the stop, and ready()'s its 45 s, 30 s past
  // the stop where the page before had sent itself on 0.3 s after its own
  // load. A stop before the page came ends nothing here, as in a visit.
  // A tab that crashed, or a browser that ended, ends it at once (see
  // lost()): with 0.1.4 a page whose load event a picture that never
  // answers held ran it out first, 17 s past the crash in follow() and 36 s
  // in ready() on Chrome 155.
  async waitForLoad(at, until, done = () => false) {
    while (Date.now() < until && !(this.loadedAt > at) && !done() && !(this.stoppedAt > this.committedAt) && !this.lost()) await sleep(50);
  }

  // ready()'s wait for the page that the page it makes ready asked for at
  // at: until that page came, the run refused it, a document came that
  // nothing announced, the demo stopped a request, the request went
  // nowhere (see wentNowhere()), or the tab or the browser was lost (see
  // lost()), and at most 40 s from began.
  async waitForAsked(at, began) {
    while (Date.now() - began < 40_000 && !(this.committedAt >= at) && !(this.refusedAt >= at) && !(this.unready >= at) && !(this.stoppedAt >= at) && !this.wentNowhere(at) && !this.lost()) await sleep(30);
  }

  // A wait while a request of the page's for another document, sent at or
  // after since, is still out: the demo stops each one DOC_WAIT_MS after it
  // was sent (see watchDocs()), so a step can tell by then whether the page
  // that sent it drew anything before it (see undrawnStop() and
  // unansweredMove()). It ends there, or where the tab or the browser was
  // lost (see lost()), and a few seconds after the stop at most, as the stop
  // itself may wait on the tab.
  async waitForDocsSince(since) {
    const until = Date.now() + DOC_WAIT_MS + 6_000;
    while (Date.now() < until && [...this.docsOut.values()].some((doc) => doc.sentAt >= since) && !this.lost()) await sleep(30);
  }

  // Gets the page the tab shows ready to be recorded, off camera (see
  // readyAt()), at depth: a page it sent itself on to meanwhile, or one of
  // the tab's history that came, is made ready at the next depth instead,
  // two at most. The browser refuses a read of a page that is being replaced
  // by another document as it refuses the restart of the stream then (see
  // replacedAtRestart()): with the restart taken care of, 2 of 37 demos of
  // /a and /b that send themselves on to each other at their load events
  // still ended in those words on Chrome 155, from a read of ready(),
  // Page.getNavigationHistory in the one where the call was noted. Such a
  // refusal is taken as the page replaced as it was made ready:
  // the document that came since the depth began, or one that comes within
  // DOC_WAIT_MS (see cameSince()), is made ready at the next depth, and at
  // the last depth, where that counts toward READY_TRIES, at the last depth
  // again; there Chrome's own error page, come in place of the page, stops
  // the demo in the words for an address that could not be opened (see
  // replacedAsReady()). Where the tab crashed or the browser ended, or no
  // document comes, the refusal is let out as it is.
  async ready(depth = 0) {
    const began = Date.now();
    let made;
    try {
      made = await this.readyAt(depth, began);
    } catch (err) {
      made = await this.replacedAsReady(err, depth, began);
    }
    if (made !== DEEPER) return made;
    this.navAt = 0;
    this.tab.stopped = null;
    return this.ready(Math.min(depth + 1, 2));
  }

  // A read of ready() at depth refused err (see ready()): DEEPER, or the
  // stop at READY_TRIES, which names the page by the address of the document
  // that came last (see onDocument()), as the one made ready can be unread.
  // At the last depth, where that document is Chrome's own error page, as
  // where the page went on to an address whose connection failed, nothing
  // is counted and the demo stops at once in the words that page gives made
  // ready (see readyAt()), which name the address it could not open; below
  // the last depth that page is made ready at the next depth, and gives
  // them there. Counted, a demo of /a and /b that send themselves on to
  // each other at their load events, where a probe refused this read as
  // Chrome refuses one while a page is replaced and sent the page on to an
  // address whose connection failed, after a round that was counted,
  // stopped in words that named chrome-error://chromewebdata/ as a page that
  // moved on, 3 of 3 on Chrome 155. It stops at once rather than make that
  // page ready at the last depth again, which ends in the same words: a
  // stand-in browser that refused every read and gave another error page
  // each time had it made ready again and again, uncounted, until it was
  // killed.
  async replacedAsReady(err, depth, began) {
    if (err.message !== NOT_ACTIVE) throw err;
    await this.cameSince(began, err);
    if (depth >= 2 && this.unopenedUrl) throw new Error(unopenedWords(this.unopenedUrl));
    if (depth >= 2 && ++this.replaced >= READY_TRIES) throw new Error(replacedWords(this.committedUrl || this.url));
    return DEEPER;
  }

  // Waits, as follow() waits for a page, DOC_WAIT_MS at most, for a document
  // of the main frame that came at since or later, as the tab told (see
  // onDocument()). err, a refusal of the browser's, is let out where the tab
  // crashed or the browser ended (see lost()), or none came.
  async cameSince(since, err) {
    const started = Date.now();
    const came = () => this.committedAt >= since || this.unready >= since;
    while (Date.now() - started < DOC_WAIT_MS && !came() && !this.lost()) await sleep(30);
    if (this.lost() || !came()) throw err;
  }

  // Gets a page that just loaded ready to be recorded, off camera: waits for
  // it to show its content, walks it so lazy parts load, hides what floats
  // over it, and measures how fast it draws. DEEPER where a page that came
  // since began is to be made ready instead (see ready()).
  async readyAt(depth, began) {
    const tab = this.tab;
    // The document made ready here, marked before anything is done to it
    // (see startLive()).
    const marked = Date.now();
    const doc = await this.docMark();
    if (routeOf(await currentUrl(tab))) await waitForDrawn(tab);
    const loaded = await waitForContent(tab, 20_000);
    await settle(tab, 6_000);
    const info = await readInfo(tab);
    const status = Number(await this.eval("(performance.getEntriesByType('navigation')[0] || {}).responseStatus || 0")) || 0;
    const { currentIndex, entries } = await tab.send("Page.getNavigationHistory");
    const url = (entries[currentIndex] || {}).url || this.url;
    // The words name the page by the first 200 characters of its address
    // (see shownAddress() in address.js): a redirect can make the address a
    // page lands on as long as it likes.
    const shown = shownAddress(url);
    if ((await this.eval('location.protocol === "chrome-error:"')) === true) throw new Error(unopenedWords(url));
    if (info.challenge) throw new Error(`${shown} answered with a bot check (${quotedWords(info.title || "a challenge page")}) instead of its page, so it cannot be recorded. Open the site in a normal browser to check it.`);
    if (status >= 400) throw new Error(`${shown} answered ${status}.`);
    // A page this one sent itself on to meanwhile, with nothing of it drawn
    // (see sentOnUndrawn()).
    await this.sentOnUndrawn(began);
    const m = await metrics(tab);
    await walk(tab, Math.min(m.height, this.viewport.height * WALK_SCREENS));
    const blank = await waitForScene(tab, { started: marked, learned: (this.scenes = this.scenes || {}) });
    let hidden = 0;
    // A selector of hide the browser does not read as one hides nothing,
    // and the demo's notes say so (unread).
    const tidied = (done) => {
      for (const selector of done.badSelectors || []) if (this.hide.includes(selector)) this.unread.add(selector);
      return done.hidden;
    };
    if (this.tidy) {
      hidden = tidied(await clean(tab, { hide: this.hide, viewport: this.viewport }));
      await this.eval(`${WATCH_FLOATING}(4000)`);
    } else if (this.hide.length) {
      // With --no-clean only what --hide names is hidden.
      hidden = tidied(await clean(tab, { hide: this.hide, viewport: this.viewport, auto: false }));
    }
    await this.eval(STEADY);
    await waitForFonts(tab);
    // While the page is there to be asked (see readMissing() in page.js).
    if (this.files) await this.files.readMissing();
    await this.eval(`window.scrollTo({ top: 0, left: 0, behavior: "instant" })`);
    await this.pointer(this.take.shownAt === null ? { x: this.viewport.width - 2, y: this.viewport.height - 2 } : this.cursor);
    resetPictureWait(tab);
    await waitForPictures(tab, { x: 0, y: 0, width: this.viewport.width, height: this.viewport.height });
    // A page that sent itself on to another one meanwhile gives way to it
    // (see sentOn()).
    if (depth < 2 && (await this.sentOn(began))) return DEEPER;
    // The first page shown sets the backdrop: dark behind a light site.
    const lightness = this.lightness === undefined ? await lightnessOf(tab, this.viewport) : this.lightness;
    await this.measure();
    // And one that did so only since, while its light and its pace were
    // read, about 0.7 s here. Not looked for again, such a move was let go
    // with the ones that lead nowhere, below, and where its document had
    // come by then nothing told the recorder of it any more (see
    // onDocument()): the video showed that page, one answered 404 too, under
    // the address and the title of the page before it, and steps.json named
    // the page before, 3 of 3 on Chrome 155 with a last click to a page that
    // goes on 4 s after its load, with 0.2.0 and before.
    if (depth < 2 && (await this.sentOn(began))) return DEEPER;
    // A page of the tab's history that came meanwhile, which nothing
    // announced, as one this page went back to by history.back() (see
    // onDocument()): that one is made ready instead, as a page this one sent
    // itself on to is, and this one is not in the video.
    if (this.unready >= began && depth < 2) return DEEPER;
    // At the last depth that one is left to back(), as one that comes once
    // this has ended is (see lastDepth()).
    if (depth >= 2) this.lastDepth(began, url);
    // One that came before this began is the page made ready here.
    if (this.unready < began) this.unready = 0;
    this.navAt = 0;
    this.lightness = lightness;
    if (this.factor > 1) this.slow = true;
    this.url = url;
    this.madeDoc = doc;
    this.madeAt = marked;
    this.readyEnd = Date.now();
    this.freshDue = true;
    // site: the site's name, read as a tour and the screenshots read it.
    // t: when it comes in the video, for its title in steps.json (see
    // pageEntries() in demo.js).
    const page = { url, title: info.title, heading: info.heading, site: siteName(info, url), lang: info.lang, description: info.description, loaded, hidden, blank, t: this.v };
    this.pages.push(page);
    return page;
  }

  // Whether the page ready() makes ready from began on, below the last
  // depth, sent itself on to another one that came (a script's redirect):
  // the other one is made ready instead, and the files the first one lost
  // count only where the video keeps a frame of it (see finish()). One that
  // went to an address the run does not open, or to a file, stays where it
  // was, and so does one whose request the demo stopped as it had no answer
  // (see watchDocs()): the reads of readyAt() waited for that request until
  // then. A page the cache brought back after such a request is made ready
  // in its place (see readyAt()). The other one is waited for until its load
  // event, or until the demo stopped a request of the page's after it came,
  // as where its script at the end of its body sent it on to an address that
  // gave no answer: it is then made ready as it stands (see waitForLoad()).
  // Both waits end where the tab crashed or the browser ended (see lost()).
  // A request for the other one after which no document comes, answered 204
  // or ended by the page itself (see wentNowhere()), ends the first: the
  // page stays, and is made ready as it is. With either the wait ran out its
  // 40 s, and the visit took 40.7 s on Chrome 155. A move that brought no
  // page is let go, so the next one the page asks for is heard of.
  async sentOn(began) {
    if (!this.moveToFollow(began)) return false;
    const at = this.navAt;
    await this.waitForAsked(at, began);
    if (!(this.committedAt >= at)) {
      this.navAt = 0;
      return false;
    }
    await this.waitForLoad(at, began + 45_000);
    return true;
  }

  // Whether ready()'s depth that began at began has a move of the page's to
  // follow (see readyAt()): one the page asked for since that depth began,
  // or one asked before it whose document came since, as back() starts
  // ready() with one it heard of while it asked the tab for its address
  // (see back()). Left unfollowed, that document came while the move was
  // the one awaited (see onDocument()), so nothing took it for one not
  // made ready: ready() returned the page it began on as made ready while
  // the tab showed the other, and a window could start on it as it came, on
  // a page that reloads itself at its load event (Chrome 155).
  moveToFollow(began) {
    return Boolean(this.navAt) && (this.navAt >= began || this.committedAt >= began);
  }

  // The end of ready()'s last depth, which began at began, for the page it
  // made ready at url (see readyAt()). A move to follow (see moveToFollow())
  // whose document came is not followed there: that document is taken as
  // one nothing announced, not made ready (see onDocument()), so back()
  // makes it ready and the round counts below. Returned as made ready, the
  // page the depth began on had the window start on the document that came,
  // as the site sent it, with nothing of the clean-up or of what --hide
  // names, on a page with a meta refresh of 2 s and on /p0 to /p4 that each
  // sent themselves on 2.5 s after their load events (Chrome 155).
  // READY_TRIES times running with no frame kept between, here, as a read
  // of the page was refused (see ready()) or as the stream restarted (see
  // replacedAtRestart() and fresh()), the page moves on or reloads as soon
  // as it has come, and no page of it stays to be shown: the demo stops
  // here. Where the document that came is Chrome's own error page, for an
  // address the page went on to that could not be opened, nothing is
  // counted and the demo stops at once in the words for that address, as
  // replacedAsReady() stops: counted, at READY_TRIES the words named the
  // page made ready, a site's page that did move on, and the address that
  // failed nowhere.
  lastDepth(began, url) {
    if (this.moveToFollow(began) && this.committedAt >= this.navAt && !(this.unready >= began)) {
      if (!this.unready) this.cutFrom = this.committedAt - HOLD_MS;
      this.unready = this.committedAt;
      this.cutBack(this.cutFrom);
    }
    if (!(this.unready >= began)) return;
    if (this.unopenedUrl) throw new Error(unopenedWords(this.unopenedUrl));
    if (++this.replaced >= READY_TRIES) throw new Error(replacedWords(url));
  }

  // How long one frame takes this page, from a glide of a few pixels.
  // Slower than about 18 frames a second, it is recorded in slow motion.
  // A page that the page ready() makes ready (from began on) sent itself on
  // to meanwhile, which came, and of which nothing is drawn yet, as one whose
  // head has not run: it is waited for until its load event, or until the
  // demo stopped a request of the page's after it came, as below, and then
  // while such a request is still out (see waitForDocsSince()). Where it
  // sent itself on again so, to an address that gave no answer, the step
  // fails at the stop (see undrawnStop()), before the walk sends the page
  // input it takes none of, in words that name the page it was sent on to
  // by the first 200 characters of its address (see shownAddress() in
  // address.js). Made ready as it stood, such a page failed the visit
  // 48.4 s in on Chrome 155, in the words "Input.dispatchMouseEvent timed
  // out"; with no wait before the check, one whose head sent it on 7 s
  // after it came failed so 33.4 s in, as the walk's input, sent before its
  // head did so, took no answer after the stop; and with no wait for its
  // requests still out, one whose head did so 35 s after it came failed
  // 31.8 s after the stop, as the wait for its load ran out first. A page of
  // which something is drawn is walked while it loads, and waited for after
  // the walk (see ready()): waited for here too, one whose picture never
  // answered took the visit 10.8 s longer. The page made ready itself, still
  // shown, goes on as before whatever it asked for.
  async sentOnUndrawn(began) {
    if (!(this.navAt >= began && this.committedAt >= this.navAt) || (await drawnSoFar(this.tab))) return;
    await this.waitForLoad(this.navAt, began + 45_000);
    if (!(this.loadedAt > this.navAt)) await this.waitForDocsSince(this.committedAt);
    await this.undrawnStop(shownAddress(this.navUrl), this.committedAt);
  }

  async measure() {
    this.factor = 1;
    this.skip = 1;
    const state = await this.eval(SCROLLER);
    if (!state || state.inner || state.max < 16) return;
    const { ms } = await this.glide([2, 4, 6, 8, 10, 12, 6, 0], state);
    this.pending = null;
    this.stepMs = ms;
    this.factor = ms > 55 ? 2 : 1;
  }

  // Puts the real mouse where the pointer is drawn.
  async pointer(at) {
    await sendInput(this.tab, "Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y }, 3_000).catch(() => {});
  }

  // Whether the page still takes input. Some versions of Chrome, 155 among
  // them, take none more in a tab once a page of it tried to open tel: or
  // news: (mailto: leaves it as it was): every later click, key and move
  // did nothing, on a page a visit opened after it too, while the steps
  // went on as if each had landed. The real mouse is moved a pixel off and
  // back at the pointer, and the page listens for it, with the frames under
  // the pointer set aside for the moment (see framesAside()): a frame there
  // took the move in a document of its own, and the page heard nothing.
  // Where frames covered the whole screen the check was left out, and the
  // next click did nothing again. The frames are given back whatever
  // happens, a check the page did not answer in time included, where they
  // took no pointer events for the rest of the page. A page that could not
  // be asked, as one going away, counts as one that takes it.
  async inputReaches() {
    const aside = await this.framesAside(this.cursor);
    try {
      if ((await this.eval(PROBE_START)) !== true) return true;
      let moved = false;
      for (let tries = 0; tries < 2 && !moved; tries++) {
        await this.pointer({ x: this.cursor.x + 1, y: this.cursor.y });
        await this.pointer(this.cursor);
        for (let i = 0; i < 10 && !moved; i++) {
          moved = (await this.eval("window.__easyscreenshotkitMoved")) !== false;
          if (!moved) await sleep(50);
        }
      }
      return moved;
    } finally {
      await this.putBack(aside);
    }
  }

  // Sets aside, for the moment of the check, each frame under the pointer
  // and under the pixel to its right (see SET_ASIDE), as the browser's own
  // hit test finds them: it sees into a shadow root the page keeps closed,
  // which the page's own elementFromPoint gives as its host, so a frame in
  // one, as a map's own element can hold, took the move and the demo
  // stopped after a click on a mailto: link with a sentence that blamed the
  // browser. A frame that runs in the page's process is hit inside, and set
  // aside by the element that holds it; one that runs in a process of its
  // own is hit as that element. Returns what putBack() needs.
  async framesAside(at) {
    const aside = [];
    const scroll = await this.eval("[scrollX, scrollY]", 5_000);
    if (!Array.isArray(scroll)) return aside;
    const send = (method, params) => this.tab.send(method, params, 5_000).catch(() => null);
    for (const x of [at.x, at.x + 1]) {
      for (let n = 0; n < 32; n++) {
        // In the page's own coordinates, its scroll included.
        const hit = await send("DOM.getNodeForLocation", { x: Math.round(x + scroll[0]), y: Math.round(at.y + scroll[1]) });
        if (!hit || !hit.backendNodeId) break;
        let node = hit.backendNodeId;
        const inside = Boolean(hit.frameId && hit.frameId !== this.tab.targetId);
        if (inside) {
          const owner = await send("DOM.getFrameOwner", { frameId: hit.frameId });
          if (!owner || !owner.backendNodeId) break;
          node = owner.backendNodeId;
        }
        const resolved = await resolveOwn(this.tab, { backendNodeId: node, objectGroup: PROBE_GROUP }, 5_000).catch(() => null);
        const objectId = resolved && resolved.object && resolved.object.objectId;
        if (!objectId) break;
        // Called with the check of the kit's world (see callOwn() in
        // chrome.js): on a node an old id of that world resolved in another,
        // it does nothing, and none is set aside.
        const set = await callOwn(this.tab, { objectId, functionDeclaration: SET_ASIDE, arguments: [{ value: inside }], returnByValue: true }, 5_000).catch(() => null);
        const was = heldAside(set && set.result && set.result.value);
        if (!was) break;
        aside.push({ objectId, was });
      }
    }
    return aside;
  }

  // Gives the frames framesAside() set aside their pointer events back, and
  // lets go of what it held of the page, all at once, so a page that
  // answers late holds the demo 5 s at most. The browser runs them in turn.
  async putBack(aside) {
    const calls = aside.reverse().map(({ objectId, was }) => callOwn(this.tab, { objectId, functionDeclaration: PUT_BACK, arguments: was.map((value) => ({ value })) }, 5_000));
    calls.push(this.tab.send("Runtime.releaseObjectGroup", { objectGroup: PROBE_GROUP }, 5_000));
    await Promise.all(calls.map((call) => call.catch(() => {})));
  }

  // ─── steps ───────────────────────────────────────────────────────────────
  // Opens an address off camera and starts the part that shows it. The page
  // on camera stays up SHOWN seconds of the video from when it came first
  // (see linger()): a visit right after the visit or the click that opened
  // a page took it off camera at once, so it was in the video for a
  // millisecond or not at all: a steps file of three visits made a video of
  // 1.1 s in which the second page never showed.
  async visit(url, { fade = true } = {}) {
    const first = this.windows.length === 0;
    if (!first) await this.linger(SHOWN);
    this.stopLive();
    // A page the demo opens itself starts the count of READY_TRIES anew.
    this.replaced = 0;
    await this.pace(1);
    this.quiet = true;
    const began = Date.now();
    let nav;
    try {
      nav = await navigate(this.tab, url);
    } finally {
      this.quiet = false;
      this.timeDocs();
    }
    if (nav.status >= 400) throw new Error(`${shownAddress(nav.url)} answered ${nav.status}.`);
    // A page that sent itself on before anything of it was drawn fails the
    // visit at the demo's stop of that request (see undrawnStop()): taken as
    // it stood, it failed the visit 67.5 s in, in the words
    // "Input.dispatchMouseEvent timed out". A request the demo stopped that
    // was sent after the visit began was sent once the visit's page had
    // come, so it is that page's own. Where that page did not load, its
    // requests for another document still out are waited for first (see
    // waitForDocsSince()).
    if (!(this.loadedAt > began)) await this.waitForDocsSince(this.committedAt);
    await this.undrawnStop(url, began);
    return this.comeIn(fade && !first ? FADE : 0);
  }

  // The page the tab shows is made ready off camera (see ready()) and comes
  // in in the video, with a crossfade of fade seconds where that is not 0.
  // One that sends itself on to another page after that, and before the
  // video has a frame shown to be of it (see startLive()), gives way to that
  // page, as one that does so while it is made ready does (see sentOn()):
  // nothing of it is kept, and two such pages running pass, as two do there
  // (see ready()). Each one after them counts toward READY_TRIES as one
  // whose page was replaced as the stream restarted (see replacedAtRestart()),
  // and Chrome's own error page stops the demo at once, in the words for the
  // address it could not open. With 0.2.0 a page that set location in the
  // 0.3 s in which the stream restarts stayed in steps.json for NAV_HOLD,
  // while the video showed the next page there, and so did a poster taken
  // then (Chrome 155).
  async comeIn(fade) {
    for (let round = 0; ; round++) {
      const { lightness, slow } = this;
      const page = await this.ready();
      await this.fresh();
      this.take.urls.push(viewAt(this.v, this.url));
      if (!(await this.startLive({ fade, comes: true }))) return page;
      if (this.unopenedUrl) throw new Error(unopenedWords(this.unopenedUrl));
      if (round >= 2 && ++this.replaced >= READY_TRIES) throw new Error(replacedWords(this.url));
      this.pages.pop();
      Object.assign(this, { lightness, slow });
    }
  }

  // A page that sent itself on before anything of it was drawn, as by a
  // script of its head that sets location, to an address that gave no
  // answer: the demo stopped that request (see watchDocs()), sent at or
  // after since, while it waited for the page, and the page as the stop
  // left it took no input on Chrome 155. The step that opened it, a visit,
  // a click or a key, or the step whose page sent itself on to it as the
  // demo made that page ready (see sentOnUndrawn()), fails at the stop, in
  // words that name the page (url) and that address, each by its first 200
  // characters (see shownAddress() in address.js), as a visit's url can be
  // where a redirect landed a page a tour picked. A page that drew something
  // goes on as it stands.
  async undrawnStop(url, since) {
    const stopped = this.stoppedDoc;
    if (stopped && stopped.sentAt >= since && !(await drawnSoFar(this.tab))) throw new Error(`Could not open ${shownAddress(url)}: it leads to ${shownAddress(stopped.url)}, which gave no answer in ${DOC_WAIT_MS / 1000} s.`);
  }

  // What a move the page asked for at `at` has come to (see follow()):
  // "page" where a document of the main frame came since, "none" where it
  // brings none, as it stayed in the document, the run refused it, the demo
  // stopped its request or it went nowhere (see wentNowhere()), and "" while
  // it is under way.
  moveOutcome(at) {
    if (this.committedAt >= at) return "page";
    const inDocument = this.sameAt >= at && String(this.sameUrl).split("#")[0] === String(this.navUrl).split("#")[0];
    if (inDocument || this.refusedAt >= at || this.stoppedAt >= at || this.wentNowhere(at)) return "none";
    return "";
  }

  // A navigation the last action started. When it loads a new document,
  // the page as it was when the click landed stays up a moment so the click
  // is seen, the next page loads off camera and comes in with a crossfade.
  // One that stays in the document, or leads nowhere (a download, a
  // cancelled request, one the demo stopped as it had no answer in 15 s, see
  // watchDocs()), is let go and the recording goes on. from: the window the
  // request was asked in, where it was stopped since, as at a hold's end
  // (see overtime()): the video goes back to the request in it, as in the
  // window live.
  async follow(from = this.live) {
    const at = this.navAt;
    if (!at) return null;
    // Nothing a window took in after the request is kept until it is known
    // what it was, but a frame a window started with that is shown to be of
    // the page made ready (see startLive()): the frames drawn since go, held
    // back or kept already, however long the step went on on camera past
    // the request (see cutAfter()). The wheel stops there (see wheel()); the
    // pointer's way to what a step clicks and the wait for a view a click
    // showed go on.
    const live = Boolean(from);
    if (live) this.stopLive(at, from);
    this.cutAfter(at);
    const started = Date.now();
    // A page the cache brought back meanwhile ends the wait: the request
    // led nowhere, and that page comes in instead (see onDocument()). So
    // does the demo's stop of a request that had no answer (see
    // watchDocs()), and a request sent since after which no document comes,
    // answered 204 or ended by the page itself (see wentNowhere()): with
    // either a click held its step the whole DOC_WAIT_MS, and the step took
    // 16.6 s on Chrome 155.
    // A tab that crashed, or a browser that ended, ends it at once (see
    // lost()).
    while (Date.now() - started < DOC_WAIT_MS && !this.moveOutcome(at) && !(this.unready >= at) && !this.lost()) await sleep(30);
    if (!(this.committedAt >= at)) {
      this.navAt = 0;
      // A move of the tab's history whose page the cache brought back (see
      // Page.frameStartedNavigating in open()): the page before stays up
      // a moment after the click, as it did where that page was heard of
      // with the window live (see onDocument()), and back() makes it ready.
      if (live && this.historyAt === at && this.unready >= at) this.v += NAV_HOLD;
      // The page stays as it is shown. Where the wait ended otherwise than
      // by the stop, a request still out may bring its page yet, which then
      // comes in as a document nothing announced (see onDocument()), or is
      // stopped once it has had no answer for DOC_WAIT_MS.
      if (live) {
        await this.fresh();
        await this.startLive({ fade: 0.15 });
      }
      return null;
    }
    if (live) this.v += NAV_HOLD;
    await this.pace(1);
    // A new page that moves on by itself before its load event has left its
    // own load: one that moves to an address the run does not open is
    // refused, as a visit to it is (see navigate()), and not waited for. One
    // that moves to a file, or to an address of another kind, stays where
    // it was, and is taken as it is drawn, as a page that thanks for a
    // download is; with nothing drawn yet it is refused too. One whose
    // request for another page got no answer, as one whose script at the
    // end of its body sets location, is taken as it stands once the demo
    // stopped a request of the page's after the page came (see
    // waitForLoad()), and one with nothing drawn by then, as where that
    // script is in its head, fails the step there (see undrawnStop()): where
    // the load wait ran out first, its requests for another document still
    // out are waited for (see waitForDocsSince()), so it fails at the stop.
    // Taken as it stood on Chrome 155, such a page failed the click's step
    // 68.8 s in, in the words "Input.dispatchMouseEvent timed out", where the
    // script was in its head, and held the step 41.6 s, ready() reading it
    // 24 s past the stop, where the script began its body; with no wait for
    // those requests, one whose head did so 7 s after the click failed 75.7 s
    // in, in those words, as the load wait ran out 2 s before the stop.
    const left = () => this.refusedAt > this.committedAt && this.refusal && this.refusal.left;
    await this.waitForLoad(at, started + 20_000, left);
    if (!(this.loadedAt > at) && left() && !(this.refusal.stays && (await drawnSoFar(this.tab)))) throw new Error(`Could not open ${shownAddress(this.navUrl)}: it leads to ${shownAddress(this.refusal.url)}, which is ${this.refusal.why}.`);
    if (!(this.loadedAt > at)) {
      await this.waitForDocsSince(this.committedAt);
      await this.undrawnStop(shownAddress(this.navUrl), at);
    }
    // One taken as it is drawn is all there will be of it (see navigate()).
    this.tab.stopped = !(this.loadedAt > at) && left() ? { url: this.refusal.url, why: this.refusal.why } : null;
    // Free to note a redirect the new page makes while it is made ready.
    this.navAt = 0;
    return this.comeIn(FADE);
  }

  // A document that came with nothing announced (see onDocument()), taken
  // as follow() takes a new page: the video stopped where it came and the
  // page before stays up there a moment; it is made ready off camera (its
  // refusals included, as Chrome's error page and an answer of 400 or more)
  // and comes in with a crossfade. The tab's blank page, which a click going
  // back from the first page brings, holds nothing to make ready.
  async back() {
    if (!this.unready) return null;
    await this.pace(1);
    this.tab.stopped = null;
    const fade = this.windows.length ? FADE : 0;
    const url = await currentUrl(this.tab);
    if (!/^about:/i.test(url)) return this.comeIn(fade);
    this.unready = 0;
    this.url = url;
    const page = { url, title: "", heading: "", site: "", description: "", loaded: true, hidden: 0, t: this.v };
    this.pages.push(page);
    await this.fresh();
    this.take.urls.push(viewAt(this.v, this.url));
    await this.startLive({ fade });
    return page;
  }

  // Where the page is scrolled and how far it goes.
  async scrollState() {
    return (await this.eval(SCROLLER)) || { inner: false, y: 0, max: 0 };
  }

  // Moves the page through positions (CSS px from the top), one each time
  // it draws a frame: the page does it itself on every animation frame, so
  // the browser draws each position once, in order, as fast as it can, and
  // the stream sends each drawing. Every frame sent meanwhile is kept aside
  // and matched to the position it shows (a frame of the page's own scroll
  // says where it was drawn; one of a box scrolling inside it is matched by
  // its time). Returns a frame or null for each position, how long each
  // took, and where the page really went.
  async glide(positions, state) {
    const caught = [];
    this.tap = caught;
    const started = Date.now();
    let applied;
    try {
      applied = await this.eval(`${GLIDE}(${JSON.stringify(positions.map((y) => Math.round(y * 100) / 100))}, ${state.inner}, ${this.skip || 1})`, Math.max(30_000, positions.length * 1_500));
      // The last drawings are still on their way.
      await sleep(120);
    } finally {
      this.tap = null;
    }
    const ms = (Date.now() - started) / Math.max(1, positions.length);
    if (!Array.isArray(applied)) return { frames: positions.map(() => null), ms, applied: [] };
    const frames = [];
    let from = 0;
    for (let i = 0; i < applied.length; i++) {
      const [y, at] = applied[i];
      const next = i + 1 < applied.length ? applied[i + 1][1] : Infinity;
      let match = -1;
      for (let j = from; j < caught.length; j++) {
        const f = caught[j];
        if (f.ts + 5 < at) continue;
        if (state.inner ? f.ts < next + 5 : Math.abs(f.y - y) < 0.75) {
          match = j;
          break;
        }
      }
      frames.push(match >= 0 ? caught[match] : null);
      if (match >= 0) from = match + 1;
    }
    // Drawings the stream could not keep up with: a page that draws faster
    // than it can send is moved every second or third frame instead.
    const shown = frames.filter(Boolean).length / Math.max(1, frames.length);
    if (shown < 0.85 && positions.length > 8) this.skip = Math.min(3, (this.skip || 1) + 1);
    return { frames, ms, applied };
  }

  // A smooth scroll to y (CSS px from the top), a frame of the video at a
  // time. Recorded live with the wheel when the page moves its content
  // some other way.
  async scrollTo(y, duration) {
    const state = await this.scrollState();
    if (state.max <= 0) return this.wheel(y, duration);
    const from = state.y;
    const to = clamp(Math.round(y), 0, state.max);
    if (Math.abs(to - from) < 2) return;
    const seconds = duration || scrollDuration(to - from);
    const n = Math.max(2, Math.round(seconds * this.fps));
    const positions = Array.from({ length: n }, (_, i) => from + (to - from) * ease((i + 1) / n));
    const t0 = this.now();
    this.stopLive();
    // Animations keep their speed relative to the video.
    if (this.stepMs) await this.pace(clamp(1000 / this.fps / this.stepMs, 0.1, 1));
    const { frames, ms, applied } = await this.glide(positions, state);
    this.pending = null;
    // A page that will not move this way (its own scrolling script holds
    // it) is scrolled with the wheel instead.
    const moved = applied.length && Math.abs(applied[applied.length - 1][0] - from) >= 1;
    if (!moved) {
      await this.eval(`window.scrollTo({ top: ${from}, left: 0, behavior: "instant" })`);
      await this.startLive();
      return this.wheel(y, duration);
    }
    frames.forEach((frame, i) => {
      if (frame) this.keep(frame, t0 + (i + 1) / this.fps);
      else this.again(t0 + (i + 1) / this.fps);
    });
    this.stepMs = ms;
    this.v = t0 + n / this.fps;
    this.take.scrolls.push({ t0, t1: this.v });
    await this.startLive();
  }

  // The wheel, for pages that scroll their content by their own means.
  async wheel(y, duration) {
    const m = await metrics(this.tab);
    const distance = y - m.scrollY;
    const seconds = duration || scrollDuration(distance);
    const t0 = this.now();
    const steps = Math.max(4, Math.round(seconds * 30));
    let done = 0;
    const started = Date.now();
    for (let i = 1; i <= steps; i++) {
      // A request of the page's, or a document that came with nothing
      // announced, ends the turns, as it ends typing (see type()): the rest
      // would turn the wheel on a page not made ready.
      if (this.navAt || this.unready) break;
      const delta = distance * ease(i / steps) - done;
      done += delta;
      await sendInput(this.tab, "Input.dispatchMouseEvent", { type: "mouseWheel", x: this.cursor.x, y: this.cursor.y, deltaX: 0, deltaY: delta });
      const wait = started + (i / steps) * this.real(seconds) - Date.now();
      if (wait > 0) await sleep(wait);
    }
    this.take.scrolls.push({ t0, t1: this.now() });
  }

  // What LOCATE finds of a target on the page as it stands, held here (see
  // heldPlace()).
  async place(spec) {
    return heldPlace(await this.eval(`${LOCATE}(${spec})`));
  }

  // Finds what a step points at, waiting on camera a moment and off camera
  // after that, up to timeout seconds. Scrolls it into view when it is not.
  async locate(target, { timeout = 8, scroll = true } = {}) {
    const spec = JSON.stringify(target);
    let found = await this.place(spec);
    if (found && found.error) throw new Error(`${describe(target)} ${found.error}`);
    if (!found) {
      const started = Date.now();
      const limit = timeout * 1000 * (this.live ? this.live.factor : 1);
      let shown = Date.now();
      let away = false;
      // A tab that crashed, or a browser that ended, ends the wait at once
      // (see lost()): the reads give nothing then, and with 0.1.4 the wait
      // ran out its time first.
      while (!found && Date.now() - started < limit && !this.lost()) {
        // A page that goes on to another one meanwhile (a click whose
        // script navigates late), or back in the tab's history (see
        // onDocument()): that one comes in as any other.
        if (this.navAt && (await this.follow()) && this.live) {
          away = false;
          shown = Date.now();
        }
        if (this.unready && (await this.back()) && this.live) {
          away = false;
          shown = Date.now();
        }
        if (!away && this.live && Date.now() - shown > this.real(LIVE_WAIT)) {
          this.stopLive();
          away = true;
        }
        await sleep(150);
        found = await this.place(spec);
      }
      // The page asked for another document after this wait last followed
      // one: a read made while that request was out waited for it, up to
      // its own 10 s, and gave nothing, even where the target had come on
      // the page by then. The request is followed as above, which ends by
      // the time the demo stops it (see watchDocs()), and the target is
      // looked for once more, on the page that shows then.
      if (!found && this.navAt) {
        if ((await this.follow()) && this.live) away = false;
        found = await this.place(spec);
      }
      if (away) {
        await this.fresh();
        await this.startLive({ fade: BACK });
      }
      if (!found) return null;
    }
    if (!scroll) return found;
    // On the screen and not under anything (a sticky header over it is
    // caught by the hit test): no need to scroll. A link in that header is
    // on the screen wherever the page is.
    const fits = !found.covered && found.top >= 0 && found.top + found.height <= this.viewport.height - 8;
    if (!fits) {
      const cover = (await this.eval(TOP_COVER)) || 0;
      const state = await this.scrollState();
      const want = state.y + found.top - Math.max(cover + 24, this.viewport.height * 0.3 - found.height / 2);
      await this.scrollTo(want);
      found = (await this.place(spec)) || found;
    }
    return found;
  }

  // The pointer goes to (x, y), the real mouse along the same path.
  async move(to) {
    const from = { ...this.cursor };
    if (this.take.shownAt === null) {
      // The pointer comes in from a little way off the first thing it does.
      const start = Math.hypot(to.x - from.x, to.y - from.y) < 220 ? { x: this.viewport.width * 0.36, y: this.viewport.height * 0.8 } : from;
      Object.assign(from, start);
      this.take.start = { ...from };
      this.take.shownAt = this.now();
      await this.pointer(from);
    }
    const seconds = moveDuration(from, to);
    const path = curve(from, to);
    const t0 = this.now();
    const move = { t0, t1: t0 + seconds, path };
    this.take.moves.push(move);
    const started = Date.now();
    const total = this.real(seconds);
    const steps = Math.max(3, Math.round(seconds * 40));
    for (let i = 1; i <= steps; i++) {
      const wait = started + (i / steps) * total - Date.now();
      if (wait > 0) await sleep(wait);
      await this.pointer(pointAt(path, ease(i / steps)));
    }
    this.cursor = { x: to.x, y: to.y };
    return move;
  }

  async press(at) {
    const event = { x: at.x, y: at.y, button: "left", clickCount: 1 };
    await sendInput(this.tab, "Input.dispatchMouseEvent", { type: "mousePressed", ...event });
    await sleep(Math.min(120, this.real(0.06)));
    await sendInput(this.tab, "Input.dispatchMouseEvent", { type: "mouseReleased", ...event });
  }

  async click(step) {
    const found = await this.locate(step.target);
    if (!found) throw new Error(`nothing on the page matches ${describe(step.target)}`);
    // Kept in this window: a demo in a second tab would not be recorded.
    if (found.newTab) await this.eval(`(() => { const a = window.__easyscreenshotkitTarget && window.__easyscreenshotkitTarget.closest("a"); if (a) a.target = "_self"; })()`);
    const point = { x: found.x, y: found.y };
    const move = await this.move(point);
    await this.hold(DWELL);
    const t = this.now();
    this.take.clicks.push({ t, x: point.x, y: point.y, from: move.t0, move, zoom: step.zoom });
    await this.press(point);
    await this.hold(step.pause !== undefined ? step.pause : AFTER.click);
    return { at: point, pressed: t, text: found.text };
  }

  async hover(step) {
    const found = await this.locate(step.target);
    if (!found) throw new Error(`nothing on the page matches ${describe(step.target)}`);
    const point = { x: found.x, y: found.y };
    const move = await this.move(point);
    if (step.zoom > 1) this.take.typing.push({ t0: move.t0, t1: this.now() + AFTER.hover, x: point.x, y: point.y, zoom: step.zoom });
    await this.hold(step.pause !== undefined ? step.pause : AFTER.hover);
    return { at: point, text: found.text };
  }

  async type(step) {
    let field;
    let pressed;
    if (step.into) {
      const clicked = await this.click({ target: step.into, zoom: step.zoom, pause: 0.15 });
      field = clicked.at;
      pressed = clicked.pressed;
    } else {
      const box = await this.eval(`(() => { const el = document.activeElement; if (!el || el === document.body) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      field = box || this.cursor;
    }
    const t0 = this.now();
    let i = 0;
    for (const ch of step.text) {
      if (this.navAt || this.unready) break;
      if (ch === "\n") await this.keys("Enter", false);
      else {
        await sendInput(this.tab, "Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch, unmodifiedText: ch });
        await sendInput(this.tab, "Input.dispatchKeyEvent", { type: "keyUp", key: ch });
      }
      // A person types unevenly: a little slower after a space.
      const gap = 0.055 + ((i * 37) % 11) / 200 + (ch === " " ? 0.05 : 0);
      i++;
      await this.hold(gap);
    }
    this.take.typing.push({ t0, t1: this.now(), x: field.x, y: field.y, zoom: step.zoom });
    await this.hold(step.pause !== undefined ? step.pause : AFTER.type);
    return { at: field, pressed };
  }

  // Presses a key or a combination such as Meta+K, shown in the video.
  async keys(combo, show = true) {
    const parts = combo.split("+").filter((part, i, all) => part || i === all.length - 1);
    const key = parts.pop() || "+";
    let modifiers = 0;
    for (const mod of parts) {
      modifiers |= MODIFIER_BITS[mod];
      const event = keyEvent(mod);
      await sendInput(this.tab, "Input.dispatchKeyEvent", { type: "rawKeyDown", modifiers, key: event.key, code: event.code, windowsVirtualKeyCode: event.windowsVirtualKeyCode });
    }
    const event = keyEvent(key);
    const typed = modifiers & (MODIFIER_BITS.Control | MODIFIER_BITS.Meta | MODIFIER_BITS.Alt) ? {} : event.text ? { text: event.text, unmodifiedText: event.text } : {};
    if (show) this.take.keys.push({ t: this.now(), label: [...parts, key].map((part) => KEY_LABELS[part] || (part.length === 1 ? part.toUpperCase() : part)).join(" ") });
    await sendInput(this.tab, "Input.dispatchKeyEvent", { type: typed.text ? "keyDown" : "rawKeyDown", modifiers, key: event.key, code: event.code, windowsVirtualKeyCode: event.windowsVirtualKeyCode, ...typed });
    await sendInput(this.tab, "Input.dispatchKeyEvent", { type: "keyUp", modifiers, key: event.key, code: event.code, windowsVirtualKeyCode: event.windowsVirtualKeyCode });
    for (const mod of parts.reverse()) {
      modifiers &= ~MODIFIER_BITS[mod];
      const up = keyEvent(mod);
      await sendInput(this.tab, "Input.dispatchKeyEvent", { type: "keyUp", modifiers, key: up.key, code: up.code, windowsVirtualKeyCode: up.windowsVirtualKeyCode });
    }
  }

  async waitFor(step) {
    const found = await this.locate(step.for, { timeout: step.timeout, scroll: false });
    if (!found) throw new Error(`${describe(step.for)} did not show up within ${step.timeout} s`);
    return { text: found.text };
  }

  // An app that swapped its content in place after a click (a new address,
  // no new page): it is given a moment on camera to draw it, then the rest
  // off camera: what the page has asked for (10 s at most), then its
  // drawing. Nothing is cleaned up here: the clean-up's rules for the
  // known tools and the watch for late boxes are still on in the same
  // document, and what the click opened (a dialog on a route of its own) is
  // meant to be seen. Returns whether it went off camera. Both waits end
  // where the tab crashed or the browser ended (see lost()).
  async redrawn() {
    const started = Date.now();
    let away = false;
    const offCamera = () => {
      if (!away && Date.now() - started > this.real(LIVE_WAIT)) {
        this.stopLive();
        away = true;
      }
    };
    while (!networkQuiet(this.tab) && Date.now() - started < 10_000 && !this.lost()) {
      offCamera();
      await sleep(100);
    }
    for (let waited = 0, last = "", same = 0; waited < 6_000 && same < 3 && !this.lost(); waited += 250) {
      const now = String(await this.eval("document.getElementsByTagName('*').length + ':' + document.documentElement.scrollHeight"));
      same = now === last ? same + 1 : 0;
      last = now;
      offCamera();
      await sleep(250);
    }
    if (away) {
      await this.fresh();
      await this.startLive({ fade: BACK });
    }
    return away;
  }

  // Runs one step; returns what happened, with its start and end in the
  // video. A step that fails as a page that did not answer, where the page
  // shown sent itself on to an address that gave no answer, fails in the
  // words for that (see unansweredMove()).
  async run(step) {
    try {
      const record = await this.runStep(step);
      await this.readHeld();
      return record;
    } catch (err) {
      throw (await this.unansweredMove(err)) || err;
    }
  }

  // The moves the guard in the page's documents cancelled since they came,
  // for the notes (see tellHeld() in chrome.js), read after each step, as a
  // page the next one leaves takes its own with it, and at the end.
  async readHeld() {
    // The fonts of words this step brought, while their page is there to be
    // asked: the next step can leave it.
    if (this.files) await this.files.readMissing();
    if (await tellHeld(this.tab)) this.take.barred.over = true;
  }

  // A step's failure as a page that did not answer (silent, see call() in
  // chrome.js) after the demo stopped a request of the document shown for
  // another document, sent since that document came, with nothing of it
  // drawn: that page sent the browser on to an address that gave no
  // answer, and took no input after the stop, as one whose head does so
  // later than the waits for it (see follow(), ready() and visit()), so
  // the step fails in undrawnStop()'s words, naming the document shown,
  // where it failed in the words for a page that did not answer. Where no
  // such stop is known yet and such a request is still out, as where the
  // head did so less than 15 s before the step's input ran out, that
  // request is waited for first (see waitForDocsSince()): read at once, a
  // click whose page's head did so 65 s after it came failed on Chrome 155
  // in the words for a page that did not answer, 7.6 s before the stop.
  // null for any other failure, as one with no such request out.
  async unansweredMove(err) {
    if (!err || !err.silent || this.lost()) return null;
    const known = () => Boolean(this.stoppedDoc) && this.stoppedDoc.sentAt >= this.committedAt;
    if (!known()) await this.waitForDocsSince(this.committedAt);
    const stopped = this.stoppedDoc;
    if (!known() || this.lost()) return null;
    if (await drawnSoFar(this.tab)) return null;
    return new Error(`Could not open ${shownAddress(this.committedUrl)}: it leads to ${shownAddress(stopped.url)}, which gave no answer in ${DOC_WAIT_MS / 1000} s.`);
  }

  async runStep(step) {
    if (this.writeError) throw new Error(this.writeError);
    if (this.navAt) await this.follow();
    if (this.unready) await this.back();
    // A step that clicks, types, presses a key or hovers, once the page has
    // tried to open an address of another kind: in a tab that takes no more
    // input it would do nothing, and the video would lack it without a word.
    if (this.outside && ["click", "type", "key", "hover"].includes(step.action)) {
      const url = this.outside;
      if (!(await this.inputReaches())) throw new Error(`the browser took no more clicks or keys after the page tried to open ${shownAddress(url)}, as some versions of Chrome do. Leave out the step that goes there, or make it the last click or key of the steps.`);
      this.outside = "";
    }
    const start = this.now();
    const record = { start };
    // The pages the step's holds followed, its wait's and its pause's
    // together (see holdWhole()).
    const held = { pages: 0 };
    const before = this.url;
    if (step.action === "visit") {
      // An address is read from the page shown, or from the address the
      // demo was given where the tab shows no web page, as the tab's blank
      // page that a click going back from the first page brings (see
      // back()). A steps file's visit whose host fits in no name DNS can
      // resolve and that new URL() would read slowly, as it reads a label
      // past ASCII in time that grows with its length times the different
      // characters in it, was refused as the file was read (see
      // normalizeStep() in steps.js); any other host is read in a few ms at
      // most (see plainHost() in address.js). One the parser refuses, as
      // https://a[/b]/, is told as the address given is (see parseAddress()
      // in shots.js), by its first 200 characters (see shownAddress() in
      // address.js): let out, Node's own words, "Invalid URL", named neither
      // the address nor what is wrong with it, with 0.1.4 too. So is one
      // typed with a slash short and read as a path (see readAsPath() in
      // signedin.js). A whole address of the site with no user name and
      // password of its own is opened as a path is, with those of the page
      // shown, or of the last visit that had them, or of the address given
      // where those are of another site.
      let url;
      try {
        const read = new URL(step.url, /^https?:/i.test(this.url) ? this.url : this.base);
        const opened = readAsPath(step.url, read) ? null : withUserOf(read, this.url, this.signedUrl, this.base);
        if (opened && (opened.username || opened.password)) this.signedUrl = opened.href;
        url = opened ? opened.href : "";
      } catch {
        url = "";
      }
      if (!url) throw new Error(`Not a web address: ${shownAddress(asNamed(step.url))}`);
      const page = await this.visit(url);
      Object.assign(record, { start: this.v, title: page.title });
    } else if (step.action === "scroll") {
      const state = await this.scrollState();
      let y;
      if (step.by !== undefined) y = state.y + step.by;
      else if (step.to === "top") y = 0;
      else if (step.to === "bottom") y = state.max;
      else if (typeof step.to === "number") y = step.to;
      else {
        const found = await this.locate(step.to, { scroll: false });
        if (!found) throw new Error(`nothing on the page matches ${describe(step.to)}`);
        const cover = (await this.eval(TOP_COVER)) || 0;
        y = state.y + found.top - cover - 24;
      }
      record.start = this.now();
      await this.scrollTo(y, step.duration);
    } else if (step.action === "click") {
      Object.assign(record, await this.click(step));
    } else if (step.action === "hover") {
      Object.assign(record, await this.hover(step));
    } else if (step.action === "type") {
      Object.assign(record, await this.type(step));
    } else if (step.action === "key") {
      await this.keys(step.key);
      await this.hold(step.pause !== undefined ? step.pause : AFTER.key);
    } else if (step.action === "wait") {
      if (step.for) Object.assign(record, await this.waitFor(step));
      else await this.holdWhole(step.seconds, record, held);
    }
    if (step.pause !== undefined && ["visit", "scroll", "wait"].includes(step.action)) await this.holdWhole(step.pause, record, held);
    record.end = this.now();
    record.url = this.url;
    // A click or a key that opened another page, or a move the step's holds
    // left to it past HOLD_PAGES (see holdWhole()): it comes in now, and the
    // step ends where the old page left. Where it brought none, the video
    // went back to the request all the same (see follow()), and the step
    // ends where the video goes on, so no step ends after the next starts.
    // A move asked before the window live started, as one asked while the
    // holds' last follow() still had its page made ready (see fresh()), is
    // taken back to that window's start, where follow() puts the video (see
    // stopLive()): ended at the step's end there, a step whose hold waited
    // for such a move ended after the next step started, by the time it
    // waited less NAV_HOLD (a stand-in in shots-limits.test.js).
    if (this.navAt) {
      const live = this.live;
      const at = this.navAt;
      const left = live ? live.startV + (Math.max(at, live.startReal) - live.startReal) / 1000 / live.factor + NAV_HOLD : record.end;
      const page = await this.follow();
      if (page) Object.assign(record, { end: Math.max(record.start, left), opened: page.url });
      else record.end = Math.max(record.start, Math.min(record.end, this.now()));
    }
    // A page of the tab's history that came meanwhile with nothing
    // announced, as one a click on the site's own Back button brings (see
    // onDocument()), or one the step's holds left to it past HOLD_PAGES: it
    // comes in now, as a page a click opened does, and the step ends where
    // the page before left, as the video stopped there.
    if (this.unready) {
      const left = this.v;
      const page = await this.back();
      if (page) Object.assign(record, { end: Math.max(record.start, left), opened: page.url });
    }
    // A click, a key or typing that showed another view of the page (see
    // Page.navigatedWithinDocument in open()).
    if (!record.opened && viewOf(this.url) !== viewOf(before) && ["click", "key", "type"].includes(step.action)) {
      // A view drawn off camera comes back in and stays up as long as the
      // step holds a view, so the next step or the video's end does not
      // cut it away.
      if (await this.redrawn()) await this.hold(BACK + (step.pause !== undefined ? step.pause : AFTER[step.action]));
      Object.assign(record, { end: this.now(), opened: this.url });
      // Its title, for steps.json, as a page that was opened has one, and
      // when it came. None where a document came meanwhile that is not made
      // ready yet: the title would be that page's. Where the page asked for
      // another document meanwhile (see follow()), the title is taken only
      // if the tab, asked after it was read, still shows the document made
      // ready (see docMark()), as when the request led nowhere, a file or an
      // address the run does not open, and the view stayed up: a document
      // the request brought could have come before the title was read.
      const came = this.take.urls[this.take.urls.length - 1];
      if (!this.unready) {
        const title = await this.viewTitle();
        const own = !this.navAt || (this.madeDoc !== null && (await this.docMark()) === this.madeDoc);
        if (own && !this.unready) this.pages.push({ url: this.url, title, heading: "", site: "", description: "", loaded: true, hidden: 0, t: came ? came.t : record.start });
      }
    }
    return record;
  }

  // Keeps the page or view shown last on camera for seconds of the video
  // from when it came, as a tour keeps each page it opens: a demo whose
  // last step opened one, or waited for what was there already, ended as it
  // came in, and no frame showed it.
  async linger(seconds) {
    const last = this.take.urls[this.take.urls.length - 1];
    if (!last || !this.live) return;
    const shown = this.now() - last.t;
    if (shown < seconds) await this.hold(seconds - shown);
  }

  // The demo's end, after its last step, before the video is taken (see
  // demo.js). The page shown last stays up seconds of the video from when
  // it came, held as a wait's are (see holdWhole()): a move the page makes
  // meanwhile that brings no page, to a refused address, an address of
  // another kind or one answered 204, is let go and the page stays on
  // camera, and one that brings a page is followed and judged, HOLD_PAGES
  // at most, as the holds of one step follow. Then a move still under way is
  // waited for off camera, as overtime() waits, DOC_WAIT_MS at most, the video
  // stopped where the wait begins, and is followed and judged where it brings
  // a page, and let go where it brings none, and else
  // a document that came with nothing announced and is not made ready, as a
  // page the tab's history brings back after the last step, is judged (see
  // back()): one page more at most, so the end follows HOLD_PAGES and one
  // more, and a page that cannot be opened stops the demo in its words.
  // With linger() alone the hold ended as such a page came, the video was
  // taken as it stood, and the demo was saved without that page and without
  // a word. Following each move as it came, the end of 50d0742 followed a
  // page that asked for a refused address every 100 ms 283 times, the next
  // move under way each time, until the run's time was up, and saved
  // nothing in the words for time, which more time would not have helped. And
  // with the wait on camera, a page that asked every 200 ms for an address
  // that answers 204 after 300 ms stood still for 7.5 s more at the end of
  // the video.
  async ending(seconds) {
    const last = this.take.urls[this.take.urls.length - 1];
    if (last && this.live) {
      const shown = this.now() - last.t;
      if (shown < seconds) await this.holdWhole(seconds - shown, null, { pages: 0 });
    }
    const at = this.navAt;
    if (at && !this.unready && !this.lost()) {
      const from = this.live;
      const started = Date.now();
      if (!this.moveOutcome(at)) {
        this.stopLive(started);
        this.cutAfter(started);
      }
      while (Date.now() - started < DOC_WAIT_MS && !this.moveOutcome(at) && !(this.unready >= at) && !this.lost()) await sleep(30);
      if (this.moveOutcome(at) === "page") return void (await this.follow(from));
      if (!(this.unready >= at)) this.navAt = 0;
    }
    if (this.unready && !this.lost()) await this.back();
  }

  // The recording, for compose.js. A demo answers only for the pages its
  // video shows: the files lost by each document of which it keeps a frame,
  // the frame counted for the document shown when it was drawn, lost before
  // that frame or after it alike, and none of a document that went before
  // any frame of it was kept, as one that sent itself on to another while it
  // was made ready (see ready()). A style sheet, script, font or data of
  // such a page's own that was lost while it was recorded with one of the
  // browser's words for a connection closed under it (see CLOSED_UNDER in
  // chrome.js) left the page in the video without its styles, without what
  // the script draws or draws from that data, or with its text in another
  // font: no demo is made, as the screenshots take no such page, the least
  // such file named. One that did not load in other words is the page's
  // own, as its visitors may get it too, and the demo's notes say so. A
  // picture of a page's own lost so leaves the demo made, and its notes name
  // the picture (see refusalNotes() in demo.js).
  async finish() {
    this.stopLive();
    this.dropDocs();
    await this.tab.send("Page.stopScreencast", {}, 3_000).catch(() => {});
    await this.readHeld();
    // The frames still held back are kept now, and none after.
    this.release(true);
    this.ended = true;
    await Promise.all(this.writes);
    if (this.writeError) throw new Error(this.writeError);
    const shown = new Set(this.files ? this.drawnAt.map((t) => this.files.docAt(t)) : []);
    const lost = this.files ? this.files.lost(shown) : [];
    const cut = lost.find((one) => CLOSED_UNDER.has(one.error));
    if (cut) throw new Error(`${cut.page} lost its ${cut.kind} ${cut.url} while it was recorded (${cut.error}), so no demo was recorded: recorded without it, the video would show ${LOSS[cut.kind].shown}. Try again, or check the page in a normal browser.`);
    this.take.lost = lostFiles(this.tab, lost);
    this.take.missing = this.files ? this.files.missing(shown) : [];
    this.take.pictures = this.files ? this.files.pictures(shown) : [];
    this.frames.sort((a, b) => a.v - b.v);
    return { fps: this.fps, viewport: this.viewport, duration: this.v, frames: this.frames, pages: this.pages, lightness: this.lightness, slow: this.slow || false, ...this.take };
  }
}

module.exports = { Recorder, viewAt, keyEvent, describe, heldPlace, heldAside, LOCATE, SET_ASIDE, SCROLLER, TOP_COVER, WATCH_FLOATING, FADE, NAV_HOLD, HOLD_MS, DOC_WAIT_MS, HOLD_PAGES, READY_TRIES };
