"use strict";

// Reading a page as the browser draws it: its size, a walk from top to
// bottom so lazy and scroll-revealed parts render, and screenshots that wait
// for their pictures. The walk, the waits and the capture come from
// easybrandkit 0.2.1; a whole page is taken a screen at a time and joined.
// Every script here runs in easyscreenshotkit's own world in the page, out
// of the reach of the page's scripts (see OWN_WORLD in chrome.js).

const { timeLeft, sleep } = require("./time");
const { joinScreens, sharedRows, joinRow, stillRows, gapIn, oneColor, edgesIn, changedIn } = require("./png");
const { sendInput, screenshot, evaluateOwn, CLOSED_UNDER } = require("./chrome");
const { keptOut, digestOf, shownAddress, ownCopy, ADDRESS_SHOWN } = require("./address");
const { authorityOf, keyOf, keyOfUrl, kindOf, AUTHORITY_MOST } = require("./proxy");

const STEP_PAUSE_MS = 350;

async function metrics(cdp) {
  const m = await cdp.send("Page.getLayoutMetrics");
  const viewport = m.cssLayoutViewport || m.layoutViewport || {};
  const visual = m.cssVisualViewport || m.visualViewport || {};
  const content = m.cssContentSize || m.contentSize || {};
  return {
    width: Math.max(1, Math.floor(viewport.clientWidth || 0)),
    viewportHeight: Math.max(1, Math.floor(viewport.clientHeight || 0)),
    scrollY: Math.max(0, Math.floor(visual.pageY || 0)),
    height: Math.max(1, Math.ceil(content.height || 0)),
    contentWidth: Math.max(1, Math.ceil(content.width || 0)),
    // What the screen shows, in CSS pixels: wider than the device when a
    // phone page is zoomed out to fit content wider than the screen.
    visualWidth: visual.clientWidth || viewport.clientWidth || 1,
    visualHeight: visual.clientHeight || viewport.clientHeight || 1,
    // How large the screen shows a CSS pixel of the page, against one of its
    // own: under 1 on a page zoomed out, over 1 on a phone page whose tag
    // names a width below the screen's.
    zoom: visual.scale > 0 ? visual.scale : 1,
  };
}

function wheel(cdp, x, y, deltaY) {
  return sendInput(cdp, "Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY });
}

function scrollTo(cdp, top) {
  return evaluateOwn(cdp, { expression: `window.scrollTo({ top: ${Math.round(top)}, left: 0, behavior: "instant" })` }).catch(() => {});
}

// The places across the screen, of its left edge, its middle and its right edge,
// at which a turn of the wheel goes to the page itself. Not where a thing stands
// that takes it: a map or a scene zooms by it, and a list, a table in a box of its
// own or a page within the page scrolls. A large svg counts too, as a map drawn in one
// zooms. Turned over them as the page was walked, a globe came out as a blur of one
// sea, and a table without its first rows. Nor
// where such a thing lies on the pointer's way over the page, turn px of it down or
// up: a browser scrolls by the turn at once and can tell the page of it afterwards,
// and then what came under the pointer hears it.
const WHEEL_PLACES = `((turn) => {
  const y = innerHeight / 2;
  const around = (el) => el.parentElement || el.getRootNode().host;
  const takes = (el) => {
    if (el === document.body || el === document.documentElement) return false;
    if (/^(?:canvas|iframe|object|embed|frame)$/i.test(el.tagName)) return true;
    if (el.localName === "svg" && !el.ownerSVGElement && el.clientWidth >= innerWidth * 0.4 && el.clientHeight >= innerHeight * 0.4) return true;
    const style = getComputedStyle(el);
    return style.touchAction === "none" || (el.scrollHeight > el.clientHeight + 1 && /^(?:auto|scroll)$/.test(style.overflowY));
  };
  const under = (x) => {
    let el = document.elementFromPoint(x, y);
    for (let inner = el; inner && inner.shadowRoot; ) {
      inner = inner.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };
  const free = (x) => {
    for (let el = under(x); el; el = around(el)) if (takes(el)) return false;
    return true;
  };
  // What is pinned to the screen does not come under the pointer by a turn.
  const pinned = (el) => {
    for (; el; el = around(el)) if (getComputedStyle(el).position === "fixed") return true;
    return false;
  };
  const places = [8, Math.floor(innerWidth / 2), document.documentElement.clientWidth - 9].filter(free);
  const [from, to] = turn < 0 ? [y + Math.max(turn, -scrollY), y] : [y, y + turn];
  const met = new Set();
  const look = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) look(el.shadowRoot);
      const r = el.getBoundingClientRect();
      if (r.height < 2 || r.bottom <= from || r.top >= to) continue;
      const over = places.filter((x) => !met.has(x) && r.left <= x && r.right > x);
      if (over.length && takes(el) && !pinned(el)) for (const x of over) met.add(x);
    }
  };
  if (places.length) look(document);
  return places.filter((x) => !met.has(x));
})`;
async function wheelPlaces(cdp, width, turn) {
  const { result } = await evaluateOwn(cdp, { expression: `${WHEEL_PLACES}(${Math.round(turn)})`, returnByValue: true, timeout: 4_000 }, 5_000).catch(() => ({}));
  const places = Array.isArray(result?.value) ? result.value : [];
  return places.slice(0, 3).filter((x) => typeof x === "number" && x >= 0 && x < width);
}

// A phone page whose tag zooms it in shows a part of its width, and of its screen. The
// wheel moves that part within the page and no script's scroll does, so a page sent to
// its top could go on showing what lies lower; and a slow computer had not drawn what
// lies beside it, which was white in the whole page's picture. At the scale all of its
// width fits in there is no such part. Gives the page's sizes then.
async function showWidth(cdp, m) {
  if (m.visualWidth >= m.width - 1) return m;
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: (m.zoom * m.visualWidth) / m.width });
  return metrics(cdp);
}

// Back to the top in one turn of the wheel, from the left edge where it can be,
// as nothing opens under the pointer there, and, where the page is not there
// then, from the next such place, which is looked for anew, as other things stand
// there once the page has moved. A page neither brings there is sent there by a
// script.
async function toTop(cdp, { width, height, viewportHeight }) {
  const turn = -(height + viewportHeight);
  for (const turned = []; turned.length < 2; ) {
    const x = (await wheelPlaces(cdp, width, turn)).find((place) => !turned.includes(place));
    if (x === undefined) break;
    turned.push(x);
    await wheel(cdp, x, Math.floor(viewportHeight / 2), turn);
    if (await comesToTop(cdp)) return;
  }
  const m = await metrics(cdp);
  const all = await showWidth(cdp, m);
  await scrollTo(cdp, 0);
  if (all !== m) await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: m.zoom });
  await comesToTop(cdp);
}

// Whether the page comes to its top, by itself or by the wheel's last turn:
// one that snaps or eases its scrolling is on its way for some time, and one
// sent to its top meanwhile went on from where it was, and was taken there.
// Asked until it says the same three times, as a busy machine can have no new
// frame between two looks, TOP_WAIT_MS at most. One within a tenth of a screen of
// its top is given all of that: an eased page goes its last pixel slowest.
const TOP_WAIT_MS = 5_000;
async function comesToTop(cdp) {
  await sleep(600);
  let last = Infinity;
  let same = 0;
  for (const end = Date.now() + TOP_WAIT_MS; ; ) {
    const { scrollY, viewportHeight } = await metrics(cdp);
    if (scrollY <= 0) return true;
    same = scrollY === last ? same + 1 : 0;
    if (Date.now() >= end || (same >= 2 && scrollY > viewportHeight / 10)) return false;
    last = scrollY;
    await sleep(250);
  }
}

// Wheel down a screen at a time until the bottom, re-reading the height so
// lazily loaded content extends the walk. Where no place on the screen takes the
// turn to the page (see WHEEL_PLACES), or the page does not move by it, a script
// scrolls it. A walk for a capture that keeps only the page's top goes no further
// than that. Then back to the top (see toTop()). The walk only has to bring
// lazy parts in and let boxes that come up on scrolling come up: a whole
// page is taken screen by screen afterwards, and each screen waits for its
// own pictures. A page that ends with the screen gets no turn at all: the one
// back to its top zoomed into the map or the scene such a page is.
const WALK_PAUSE_MS = 250;

async function walk(cdp, until = Infinity) {
  let m = await metrics(cdp);
  const step = Math.max(200, m.viewportHeight);
  const midY = Math.floor(m.viewportHeight / 2);
  let walked = m.scrollY > 0;
  for (let i = 0; i < 80 && timeLeft() > 20_000; i++) {
    if (m.scrollY + m.viewportHeight >= Math.min(m.height, until) - 2) break;
    walked = true;
    const before = m.scrollY;
    const [x] = await wheelPlaces(cdp, m.width, step);
    if (x !== undefined) {
      await wheel(cdp, x, midY, step);
      await sleep(WALK_PAUSE_MS);
      m = await metrics(cdp);
      if (m.scrollY !== before) continue;
    }
    await scrollTo(cdp, before + step);
    await sleep(STEP_PAUSE_MS);
    m = await metrics(cdp);
    if (m.scrollY === before) break;
  }
  if (!walked) return;
  await sleep(800);
  await toTop(cdp, m);
}

// The most of a snapshot of the page's document (DOMSnapshot) that is read:
// it carries every word and attribute of the page, and the run reads it in
// one turn of its event loop. A page of 400,000 nodes (100,000 paragraphs,
// each with a link and words of its own) gave a snapshot of 45 MB. A page
// whose script set a title of 100,000,000 characters gave one of 200 MB,
// which held the run's only thread 519 ms as it was read, and a short page
// with a title of 140,000,000 characters one over the 256 MB the browser's
// connection reads at all, which ended the run with that error.
const SNAPSHOT_MOST = 64 * 1024 * 1024;

// What the page shows on the screen by itself: whether there is a field or a button to
// use, its words from the start, each text on a line, and whether there is a picture of
// PICTURE_PX or more each way. What stands in a box smaller than half of the screen with
// one of these positions is no part of that, as a cookie bar over a loading screen or the
// panels of an app. The page's elements of their own kind are looked into as well. And two
// signs of a page still on its way: a small box that turns without an end, a thin bar or
// three dots that do, as an app shows beside what it says while it starts (turns), and empty
// bars that pulse in the place of what is to come (bars).
const SHOWS_MOST = 500;
const SHOWS = `((positions, most, size) => {
  const known = new Map();
  const floats = (el) => {
    const way = [];
    let at = el;
    for (; at && !known.has(at); at = at.parentElement || at.getRootNode().host) way.push(at);
    let said = at ? known.get(at) : false;
    for (const one of way.reverse()) {
      const r = one.getBoundingClientRect();
      said = said || (positions.includes(getComputedStyle(one).position) && r.width * r.height < (innerWidth * innerHeight) / 2);
      known.set(one, said);
    }
    return said;
  };
  const shown = (el, least = 1) => {
    const r = el.getBoundingClientRect();
    if (r.width < least || r.height < least || r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false;
    return (!el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) && !floats(el);
  };
  const roots = [document];
  for (const root of roots) for (const el of root.querySelectorAll("*")) if (el.shadowRoot && roots.length < 200) roots.push(el.shadowRoot);
  const any = (selector, least) => roots.some((root) => [...root.querySelectorAll(selector)].slice(0, 1_000).some((el) => shown(el, least)));
  const lines = [];
  let length = 0;
  for (const root of roots) {
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = 0; n < 5_000 && length < most && texts.nextNode(); n++) {
      const text = texts.currentNode.data.replace(/\\s+/g, " ").trim().slice(0, most);
      const el = texts.currentNode.parentElement || root.host;
      if (!text || !el || /^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE|CANVAS)$/i.test(el.tagName) || !shown(el)) continue;
      lines.push(text);
      length += text.length;
    }
  }
  let turns = 0;
  let bars = roots.reduce((sum, root) => sum + [...root.querySelectorAll('[class*="skeleton" i], [class*="shimmer" i]')].slice(0, 200).filter((el) => !el.textContent.trim() && shown(el)).length, 0);
  // A ring that an svg turns by itself has no animation of the page's.
  for (const one of roots.flatMap((root) => [...root.querySelectorAll('svg [repeatCount="indefinite"]')]).slice(0, 200)) {
    const svg = one.ownerSVGElement;
    const r = svg ? svg.getBoundingClientRect() : { width: 0, height: 0 };
    if (Math.min(r.width, r.height) >= 12 && Math.max(r.width, r.height) <= 160 && shown(svg)) turns++;
  }
  const dots = new Map();
  for (const one of [...new Set(roots.flatMap((root) => root.getAnimations()))].slice(0, 1_000)) {
    const { target: el, pseudoElement } = one.effect || {};
    if (!el || one.playState !== "running" || one.effect.getComputedTiming().iterations !== Infinity || !shown(el)) continue;
    const style = getComputedStyle(el, pseudoElement);
    const r = pseudoElement ? { width: parseFloat(style.width), height: parseFloat(style.height) } : el.getBoundingClientRect();
    const [small, large] = [Math.min(r.width, r.height), Math.max(r.width, r.height)];
    const empty = !el.textContent.trim();
    if ((small >= 12 && large <= 160) || (empty && r.height < 8 && r.width >= 40)) turns++;
    else if (large < 12) dots.set(el.parentElement, (dots.get(el.parentElement) || 0) + 1);
    else if (empty && small >= 8 && r.width >= 40 && /^(?:static|relative)$/.test(getComputedStyle(el).position) && !el.querySelector("img, svg, canvas, video, iframe, button, input")) bars += Math.max(1, [...el.querySelectorAll("*")].slice(0, 200).filter((inner) => !inner.childElementCount).length);
  }
  return {
    control: any('button, input:not([type="hidden"]), select, textarea, [role="button"]'),
    words: lines.join("\\n"),
    picture: any("img, svg, canvas, video, iframe", size),
    turns: turns > 0 || [...dots.values()].some((count) => count >= 3),
    bars: bars >= 3,
  };
})`;
async function showsOf(cdp, positions) {
  const { result } = await evaluateOwn(cdp, { expression: `${SHOWS}(${JSON.stringify(positions)}, ${SHOWS_MOST}, ${PICTURE_PX})`, returnByValue: true, timeout: 4_000 }, 5_000).catch(() => ({}));
  const { control, words, picture, turns, bars } = (result && result.value) || { picture: true };
  return { control: control === true, words: typeof words === "string" ? words : "", picture: picture === true, turns: turns === true, bars: bars === true };
}

// A page without a link or a picture shows content all the same where it has something to
// use or some words to read, as a password maker or a small game has. A Chinese, Japanese
// or Korean sign, a syllable or a word and not a letter, counts as two. Words beside a sign
// that turns are those of an app that starts.
const LETTERS_LEAST = 40;
const saysEnough = ({ control, words, turns, bars }) => !bars && (control || (!turns && (words.match(/\p{L}/gu) || []).length + (words.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) || []).length >= LETTERS_LEAST));

// Whether what such a page said at one look after the other (seen) will do: enough, and
// the same at SAME_LOOKS looks in a row, as an app's first buttons can come before the rest
// of it; enough at ENOUGH_LOOKS looks, whatever it says, as a countdown and a headline that
// types itself never say the same twice; or a few words alone, the same but for their
// figures at FEW_LOOKS looks, as "Coming soon" under a name, or a clock. loads: whether it
// says it is loading. still: whether no request of the page is out. A look while one is
// counts for the second of the three alone, and by half.
const SAME_LOOKS = 3;
const ENOUGH_LOOKS = 8;
const FEW_LOOKS = 10;
function saysAllItWill(seen, shows, { loads, still = true }) {
  const now = JSON.stringify(shows);
  const words = now.replace(/\d+/g, "0");
  const enough = saysEnough(shows) && !loads;
  const few = !enough && !loads && still && !shows.turns && !shows.bars && /\p{L}{2}|\d:\d/u.test(shows.words);
  seen.same = enough && still ? (now === seen.now ? seen.same + 1 : 1) : 0;
  seen.enough = enough ? seen.enough + (still ? 1 : 0.5) : 0;
  seen.few = few ? (words === seen.words ? seen.few + 1 : 1) : 0;
  [seen.now, seen.words] = [now, words];
  return seen.same >= SAME_LOOKS || seen.enough >= ENOUGH_LOOKS || seen.few >= FEW_LOOKS;
}

// Whether the page shows content and not a bare loading screen: it is
// taller than the screen, has a link or an image, is a map, a game or a page in a
// frame that has been drawn, or shows no loading sign and says enough. With seen, what
// it said at the looks before counts too (see saysAllItWill()). A page whose snapshot is
// larger than SNAPSHOT_MOST is no bare loading screen either, and its snapshot is not read.
async function showsContent(cdp, seen = null) {
  const m = await metrics(cdp);
  if (m.height > m.viewportHeight + 50) return true;
  const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] }, 30_000, { most: SNAPSHOT_MOST }).catch((err) => {
    if (err.tooLarge) return null;
    throw err;
  });
  if (!snap) return true;
  const names = (((snap.documents || [])[0] || {}).nodes || {}).nodeName || [];
  const has = (...kinds) => names.some((i) => kinds.includes(snap.strings[i]));
  if (has("A", "IMG")) return true;
  const scene = has("CANVAS", "IFRAME") ? await sceneOf(cdp) : null;
  const look = scene && (await lookAt(cdp, scene));
  if (look && look.drawn) return true;
  const shows = await showsOf(cdp, ["fixed"]);
  const loads = await showsLoadingSign(cdp);
  return seen ? saysAllItWill(seen, shows, { loads, still: networkQuiet(cdp, 0) }) : saysEnough(shows) && !loads;
}

// A single-page app can show a bare loading screen for a long time (25 s on
// one site, in a fresh browser). Wait, up to 30 s, until it shows content.
// True once it does; false when it is still a bare loader at the limit;
// null when it still was one as the run's time ran short, before the limit.
// A page whose load the browser stopped, as it went to a file or to mailto:
// before its load event (the tab's stopped, see navigate()), is as drawn as
// it will be: true at once.
async function waitForContent(cdp, limitMs = 30_000) {
  if (cdp.stopped) return true;
  const started = Date.now();
  const seen = { now: "", words: "", same: 0, enough: 0, few: 0 };
  for (;;) {
    if (await showsContent(cdp, seen)) return true;
    if (Date.now() - started >= limitMs) return false;
    if (timeLeft() <= 50_000) return null;
    await sleep(1_000);
  }
}

// A single-page app goes on building its screen after the load event: wait
// until its node count and height hold for a second and a half. A tab that
// crashed or closed, or a browser that ended, ends the wait at once: each
// read then gives the same nothing, and a demo whose browser was killed
// while this wait's read waited on a page's request for another document
// failed its step only after three more turns of 500 ms, 2.2 s after the
// kill at a load of 11.
async function settle(cdp, limitMs = 8_000) {
  let last = "";
  let same = 0;
  for (let waited = 0; waited < limitMs && timeLeft() > 45_000; waited += 500) {
    const { result } = await evaluateOwn(cdp, { expression: "document.getElementsByTagName('*').length + ':' + document.documentElement.scrollHeight", returnByValue: true }, 5_000).catch(() => ({ result: {} }));
    if (cdp.closed && cdp.closed()) return;
    const now = String(result && result.value);
    same = now === last ? same + 1 : 0;
    if (same >= 3) return;
    last = now;
    await sleep(500);
  }
}

// The requests a page has out, for a view of a single page app: it draws
// once the data it asked for has come, and until then the two waits above
// see a page that holds still ("Loading…" stays as long as the data takes).
// Watched from before the page opens, with no response bodies kept. A
// stream that never ends (an EventSource, a video or a song) is not
// counted; a WebSocket is not a request here at all.
const requests = new WeakMap();
const ENDLESS = new Set(["EventSource", "Media"]);
// A request is done once the browser says it has ended. Chrome never says
// so of a fetch sent with keepalive (the way analytics tags send their
// hits), though its whole answer came, so a request also counts as done
// once as much of its answer has come as its Content-Length says, and one
// that is not a GET (a hit is mostly a POST) once some of its answer has
// come and nothing more for this long. A GET is otherwise waited for to
// its end: a view's data can come in parts, and its headers long before
// the data.
const STILL_MS = 500;

// The Content-Length an answer gives, or null.
function lengthOf(headers) {
  for (const [name, value] of Object.entries(headers || {})) {
    if (name.toLowerCase() === "content-length" && /^\s*\d+\s*$/.test(String(value))) return Number(value);
  }
  return null;
}

function watchRequests(cdp) {
  if (requests.has(cdp)) return Promise.resolve();
  // Each request out: its method, the length its answer gives, how much
  // of the answer has come and when the last of it came (0 while nothing
  // has).
  const state = { out: new Map(), last: Date.now() };
  requests.set(cdp, state);
  // A request counted, as something came for it: a stream's data (a
  // video's, or an EventSource's messages) never keeps the page busy.
  const heard = (p) => {
    const request = state.out.get(p.requestId);
    if (request) state.last = Date.now();
    return request;
  };
  cdp.on("Network.requestWillBeSent", (p) => {
    if (ENDLESS.has(p.type)) return;
    state.last = Date.now();
    const method = String((p.request && p.request.method) || "GET").toUpperCase();
    state.out.set(p.requestId, { method, length: null, received: 0, heardAt: 0 });
  });
  cdp.on("Network.responseReceived", (p) => {
    const request = heard(p);
    if (!request) return;
    const response = p.response || {};
    // An answer to HEAD, a 204 and a 304 have no body to wait for.
    request.length = request.method === "HEAD" || response.status === 204 || response.status === 304 ? 0 : lengthOf(response.headers);
  });
  cdp.on("Network.dataReceived", (p) => {
    const request = heard(p);
    if (!request) return;
    // The bytes as they came, which is what a Content-Length counts.
    request.received += Number(p.encodedDataLength) || 0;
    request.heardAt = state.last;
  });
  const done = (p) => {
    if (heard(p)) state.out.delete(p.requestId);
  };
  cdp.on("Network.loadingFinished", done);
  cdp.on("Network.loadingFailed", done);
  // A new document: what the one before had out went with it.
  cdp.on("Page.frameNavigated", (p) => {
    if (p.frame && !p.frame.parentId) state.out.clear();
  });
  return cdp.send("Network.enable", { maxTotalBufferSize: 1, maxResourceBufferSize: 1 }, 5_000).catch(() => {});
}

// The page's own style sheets, scripts, fonts and the data its scripts ask
// for (fetch() and XMLHttpRequest) that did not load, as the browser tells
// them (Network.loadingFailed): one lost while a page is read leaves its
// pictures without its styles, without what its script draws or draws from
// that data, or with its text in another font, and nothing else says so.
// lost(): [{ url, kind, error, page }] of the main frame's document shown
// now, each file once and the least address first, kind "style sheet",
// "script", "font" or "data", error the browser's own words, page the
// address the document was shown at, and, not enumerated, what its note
// takes of its whole address (see lostFile() in shots.js): out, whether it
// is on the host the kit opens nothing on, and tunnel, where the browser's
// words are those of a failed tunnel, the key the proxy keeps what it did
// not pass on of the tunnel's host and port by (see keyOf() in proxy.js);
// lost(docs)
// the same of the documents whose numbers the set docs holds, the documents
// numbered from 1 as they came since the watch began, as a demo answers for
// those its video shows (see finish() in record.js). One the back/forward
// cache brings back is the document it was, with its number and the files
// it lost as it first loaded. docAt(t): the number of the document shown at
// t, a time on Date.now()'s clock as a frame of the screencast tells when it
// was drawn, each document taken as shown from when the tab heard it come; 0
// before the first. One the site answered with a status of 400 or more is
// not lost, as that answer is what every visitor gets, and missing() tells
// its style sheets and fonts; one answered 200 whose answer was then cut
// is. A request the browser canceled, as for a document it left, one the
// run's proxy did not pass on, which the notes name already (see
// watchProxy() in chrome.js), a frame's, and one of another kind, as the
// page's icon, are not lost files of the page.
// pictures(): the same of the page's own pictures (an <img>, or one its
// styles draw), kind "picture", but only one lost with one of the browser's
// words for a connection closed under it (see CLOSED_UNDER in chrome.js):
// the page is taken, and the picture may be missing from what is shown of
// it where another run would have it. One lost in other words is what a
// visitor may get too, and is not kept. Watched from before the page
// opens, in a tab whose network is watched (see openTab()).
//
// What it costs, however many files a page loses (ECOST-1, ECOST-2). Each
// list a document has (see KEPT_FILES) keeps a record of each file it holds,
// as many as the tab knows at most (see SEEN_FILES), and lost() and
// pictures() give the least KEPT_FILES addresses of each with more, the
// count of the others, and over, true where the tab stopped counting, both
// not enumerated; the notes name the least few and count the rest. A file
// is known by a digest of its whole address and by its request, and a
// record keeps a copy of the first FILE_URL_KEPT characters of the file's
// address and of its page's, and what its note takes of the whole address
// (see whereOf()), all taken as the request is sent where its address is
// longer than that, so a request still out keeps no more of a long address
// either. Each failure and each answer is then one look in a map and a
// few steps in a heap (see heapAdd()): round 44 kept every lost file with
// its whole address until the tab closed, and looked through all of them
// at each failure and at each answer of 400 or more, so a page that lost
// 40,000 files of its own cost the kit 11.4 s of its thread against 3.0 s
// for 0.1.4, and 3,000 lost requests of 100,000 characters each kept
// 294 MB until the run ended. A tab that lost SEEN_FILES files, each
// address a string of its own, keeps 38 MB for them where their addresses
// have about 70 characters, and 49 MB where they have 300 (Node 22).
const OWN_FILES = { Stylesheet: "style sheet", Script: "script", Font: "font", Fetch: "data", XHR: "data" };
// How many records of each list of a document lost() and pictures() give,
// the least addresses: its own files lost with one of the browser's words
// for a connection closed under them, its other lost files, and its
// pictures. The others are counted, and the least of them takes the place
// of one of these that the site answers with an error status after its
// failure (see watchFiles()).
const KEPT_FILES = 20;
// The most of a lost file's address, and of its page's, a record keeps: as
// much as the notes print, cut by the helper the kit names an address by
// (see shownAddress() in address.js), a copy, as a part cut from a string
// keeps the whole string in V8.
const FILE_URL_KEPT = ADDRESS_SHOWN;
// The most lost files a tab knows by their digest and keeps a record of,
// its documents together. Past it a file lost again cannot be told from a
// new one, so a file lost that is not among them is not counted, and its
// list says so (over); a document's first file lost with one of the
// browser's words for a connection closed under it is kept all the same,
// as it stops the page.
const SEEN_FILES = 100_000;

// target with values that are not enumerated, as what lost() and pictures()
// give besides each file's address, kind, error and page: a list and a record
// read, compare and print as they did.
function hidden(target, values) {
  for (const [name, value] of Object.entries(values)) Object.defineProperty(target, name, { value });
  return target;
}

// The scheme, host and port of an address the browser asks for, as an
// address of their own ("https://acme.com:8443/"), a copy of its own: all
// that a lost file's note reads of its whole address, the proxy's records
// for it (see refusalOf() in proxy.js), the host the kit opens nothing on
// (see keptOut() in address.js) and the host and port of a tunnel that
// failed. The part between the scheme and the path is found by one scan
// to its end, however long, as the digest reads the whole address anyway
// (see digestOf() in address.js), and its host and port are what comes
// after the last @ in it, so a user part of any length is left out. "" for
// an address with no host, as data: and blob:, and for a long one no URL
// parser takes, as one whose port is past 65535. For a host and port longer
// than AUTHORITY_MOST characters, more than a name DNS can resolve and a
// port take, { key, out }, read from them now: the key the proxy keeps what it
// did not pass on of them by (see keyOf() in proxy.js), its refusal or the
// code of a connection to them it could not make, and whether the host is
// the one the kit opens nothing on. Such a host can be connected to: the
// run's rule reads a name without the dots that can end it, so localhost
// with 300 dots after it is localhost. With no key kept for a tunnel that
// failed there, a style sheet on that host, on a port no longer listening,
// was told as net::ERR_TUNNEL_CONNECTION_FAILED, where the same name with
// 5 dots got the proxy's net::ERR_CONNECTION_REFUSED (Chrome 155). With
// the scan ended at 300 characters and "" past them, an address whose user
// part was longer than about 280 characters, or whose host was longer than
// 300, gave "" (Chrome 155, a page's XMLHttpRequest): a file on
// update.googleapis.com was told as net::ERR_NAME_NOT_RESOLVED, and a
// request the proxy refused, on a host of 319 characters or behind a user
// part of 400, got a note of a lost file besides the refusal's, where the
// whole address gave the kit's words for that host and the refusal alone.
function whereOf(url) {
  const colon = url.indexOf(":");
  if (colon < 1 || colon > 30 || !url.startsWith("//", colon + 1)) return "";
  const start = colon + 3;
  let end = start;
  for (; end < url.length; end++) {
    const code = url.charCodeAt(end);
    if (code === 0x2f || code === 0x3f || code === 0x23 || code === 0x5c) break;
  }
  const at = url.lastIndexOf("@", end - 1);
  const host = at >= start ? at + 1 : start;
  if (end - host <= AUTHORITY_MOST) return ownCopy(`${url.slice(0, start)}${url.slice(host, end)}/`);
  let parsed;
  try {
    parsed = new URL(`${url.slice(0, start)}${url.slice(host, end)}/`);
  } catch {
    return "";
  }
  const authority = authorityOf(parsed);
  if (authority.length <= AUTHORITY_MOST) return ownCopy(`${parsed.protocol}//${authority}/`);
  return { key: keyOf(kindOf(url), authority), out: keptOut(parsed) };
}

// The order of a document's lost files: the least address first, as far as
// a record keeps it, then by digest.
const before = (a, b) => a.url < b.url || (a.url === b.url && a.key < b.key);
const byAddress = (a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0);
const byUrl = (a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0);

// The records of a list past its KEPT_FILES least (see watchFiles()): a
// heap in that order, the least first, each record knowing its place in it
// (at, -1 for one that is not in it), so the least is found, and any one
// taken out, in a few steps however many there are.
function heapUp(heap, at) {
  const record = heap[at];
  while (at > 0) {
    const parent = (at - 1) >> 1;
    if (!before(record, heap[parent])) break;
    heap[at] = heap[parent];
    heap[at].at = at;
    at = parent;
  }
  heap[at] = record;
  record.at = at;
}

function heapDown(heap, at) {
  const record = heap[at];
  for (;;) {
    const left = 2 * at + 1;
    if (left >= heap.length) break;
    const child = left + 1 < heap.length && before(heap[left + 1], heap[left]) ? left + 1 : left;
    if (!before(heap[child], record)) break;
    heap[at] = heap[child];
    heap[at].at = at;
    at = child;
  }
  heap[at] = record;
  record.at = at;
}

function heapAdd(heap, record) {
  heap.push(record);
  heapUp(heap, heap.length - 1);
}

// The record at place at, taken out of the heap.
function heapTake(heap, at) {
  const taken = heap[at];
  const last = heap.pop();
  if (last !== taken) {
    heap[at] = last;
    heapUp(heap, at);
    heapDown(heap, last.at);
  }
  taken.at = -1;
  return taken;
}

// The style sheets and the fonts of the page's own that the site answered
// with an error status, for missing() (see watchFiles()): as many as a tab
// keeps, its documents together, and the longest address of a font it keeps
// whole, as the page's rules name it by (see FAILED_FONTS). A font at a
// longer one is not told.
const OWN_REFUSED = new Set(["style sheet", "font"]);
const REFUSED_MOST = 1_000;
const FONT_URL_MOST = 2_000;

// Which of those fonts the page's words went without: called in the page
// with the addresses of the fonts that answered an error status, it gives
// { families, files } of each family that stands in another font for it,
// files the places of its addresses in that list. The browser tells a face
// that failed for good, none of its sources having come, by its status
// "error" in document.fonts, and tells there no address. So a face is
// brought together with the @font-face rule of its family, style, weight,
// stretch and characters, and by its src with the addresses. The rules of a
// style sheet of another origin that lets no page read them, and a face a
// script made, are in no rule the page can read: the families left over so
// are told together, with the addresses no rule names (seen on Chrome 155:
// a font's request names the sheet that asked for it, and not the family).
//
// A face fails only where something asked for it, but that can be a script,
// with document.fonts.load(), or words the clean-up hid since. So a family
// counts only where words shown want one of its faces that did not come, the
// words of a field, those a slot of a component draws, a first letter in a font
// of its own, a list's numbers and what ::before and ::after write, as an icon
// font's signs are, among them; past WORDS_LOOKED elements the rest are taken
// to want it. Of a frame's fonts its own document tells.
const WORDS_LOOKED = 20_000;
const FAMILIES_MOST = REFUSED_MOST;
const FAMILY_SHOWN = 60;
const FAILED_FONTS = String.raw`(function (asked) {
  // A family as a rule, a style or a face names it, without its quotes and
  // its escapes.
  var plain = function (name) {
    return String(name).trim().replace(/^(["'])(.*)\1$/s, "$2").replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, function (all, code, sign) {
      return code ? String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff)) : sign;
    }).toLowerCase();
  };
  var signOf = function (family, face) { return [plain(family), face.style, face.weight, face.stretch, face.unicodeRange].join("|"); };
  // Of a face declared twice, as by a theme's sheet and a plugin's, the one that
  // came is drawn, and its words lack nothing.
  var faces = Array.from(document.fonts);
  var stands = new Set(faces.filter(function (face) { return face.status === "loaded"; }).map(function (face) { return signOf(face.family, face); }));
  var failed = faces.filter(function (face) { return face.status === "error" && !stands.has(signOf(face.family, face)); });
  if (!failed.length) return [];

  // The families words shown went without.
  var out = new Set(failed.map(function (face) { return plain(face.family); }));
  var wanted = new Set();
  var lists = new Map();
  var namesOf = function (list) {
    if (!lists.has(list)) lists.set(list, (list.match(/"[^"\\]*(?:\\.[^"\\]*)*"|[^,]+/g) || []).map(plain).filter(function (name) { return out.has(name); }));
    return lists.get(list);
  };
  var look = function (el, pseudo, text) {
    if (!text || !text.trim()) return;
    var css = getComputedStyle(el, pseudo);
    namesOf(css.fontFamily).forEach(function (name) {
      if (wanted.has(name)) return;
      var came = false;
      try {
        came = document.fonts.check(css.fontStyle + " " + css.fontWeight + ' 16px "' + name.replace(/["\\]/g, "\\$&") + '"', text.slice(0, 2000));
      } catch (err) {}
      if (!came) wanted.add(name);
    });
  };
  var written = function (el, pseudo) {
    var content = getComputedStyle(el, pseudo).content;
    return content === "none" || content === "normal" ? "" : content.replace(/^"([^]*)"$/, "$1");
  };
  var looked = 0;
  var roots = [document];
  while (roots.length && looked < ${WORDS_LOOKED} && wanted.size < out.size) {
    var walker = document.createTreeWalker(roots.pop(), NodeFilter.SHOW_ELEMENT);
    for (var el = walker.nextNode(); el && looked < ${WORDS_LOOKED} && wanted.size < out.size; el = walker.nextNode()) {
      looked++;
      if (el.shadowRoot) roots.push(el.shadowRoot);
      // One without a box of its own, as a slot, is shown where the one
      // around it is.
      var seen = el;
      while (seen && getComputedStyle(seen).display === "contents") seen = seen.parentElement || seen.getRootNode().host;
      if (!seen || (seen.checkVisibility && !seen.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true }))) continue;
      var text = "";
      var hint = "";
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        text = el.value;
        hint = text ? "" : el.placeholder;
      } else if (el instanceof HTMLSelectElement) text = el.selectedOptions.length ? el.selectedOptions[0].text : "";
      else {
        // The words a page gives a component stand in the font of the slot
        // they are drawn in, not of the component.
        var nodes = el instanceof HTMLSlotElement && el.assignedNodes().length ? el.assignedNodes() : el.shadowRoot ? [] : el.childNodes;
        for (var i = 0; i < nodes.length && text.length < 2000; i++) if (nodes[i].nodeType === 3) text += nodes[i].data;
      }
      look(el, null, text);
      look(el, "::placeholder", hint);
      // A first letter or line in a font of its own, and a list's numbers.
      var css = getComputedStyle(el);
      ["::first-letter", "::first-line"].forEach(function (part) {
        if (getComputedStyle(el, part).fontFamily !== css.fontFamily) look(el, part, el.textContent.slice(0, 200));
      });
      if (css.display === "list-item" && !/^(none|disc|circle|square)$/.test(css.listStyleType)) look(el, "::marker", "1");
      look(el, "::before", written(el, "::before"));
      look(el, "::after", written(el, "::after"));
    }
  }
  if (looked >= ${WORDS_LOOKED}) wanted = out;
  failed = failed.filter(function (face) { return wanted.has(plain(face.family)); });

  // The addresses each rule of a font names, by the sign of its face.
  var places = new Map(asked.map(function (url, at) { return [url, at]; }));
  var bySign = new Map();
  var named = new Set();
  var read = function (sheet, base) {
    var rules = [];
    try {
      rules = Array.from(sheet.cssRules);
    } catch (err) {}
    rules.forEach(function (rule) {
      if (rule.styleSheet) read(rule.styleSheet, rule.styleSheet.href || base);
      else if (rule instanceof CSSFontFaceRule) {
        var given = function (name, other) { return rule.style.getPropertyValue(name) || other; };
        var files = [];
        for (var found of given("src", "").matchAll(/url\("([^"\\]*(?:\\.[^"\\]*)*)"\)/g)) {
          if (/^data:/i.test(found[1])) continue;
          var said = found[1].replace(/\\(.)/g, "$1");
          try {
            var url = new URL(said, base);
            url.hash = "";
            if (places.has(url.href)) {
              files.push(places.get(url.href));
              continue;
            }
          } catch (err) {}
          // A style sheet a redirect led to reads its addresses from there,
          // and tells where it was asked for alone: by the end of an address.
          var tail = "/" + said.replace(/#.*$/s, "").replace(/^(?:\.{0,2}\/)+/, "");
          if (tail !== "/") asked.forEach(function (one, at) { if (one.endsWith(tail)) files.push(at); });
        }
        try {
          var face = new FontFace("x", "local(x)", { style: given("font-style", "normal"), weight: given("font-weight", "normal"), stretch: given("font-stretch", "normal"), unicodeRange: given("unicode-range", "U+0-10FFFF") });
          var sign = signOf(given("font-family", ""), face);
          bySign.set(sign, (bySign.get(sign) || []).concat(files));
        } catch (err) {}
        files.forEach(function (at) { named.add(at); });
      } else if (rule.cssRules) read(rule, base);
    });
  };
  Array.from(document.styleSheets).concat(Array.from(document.adoptedStyleSheets || [])).forEach(function (sheet) { read(sheet, sheet.href || document.baseURI); });

  var families = new Map();
  var loose = new Map();
  failed.forEach(function (face) {
    var files = bySign.get(signOf(face.family, face));
    var name = plain(face.family);
    var shown = String(face.family).trim().replace(/^(["'])(.*)\1$/s, "$2");
    shown = Array.from(shown).slice(0, ${FAMILY_SHOWN}).join("");
    if (!files) loose.set(name, shown);
    else if (files.length) families.set(name, { families: [shown], files: Array.from(new Set((families.get(name) || { files: [] }).files.concat(files))) });
  });
  var rest = asked.map(function (url, at) { return at; }).filter(function (at) { return !named.has(at); });
  var all = Array.from(families.values());
  if (loose.size && rest.length) all.push({ families: Array.from(loose.values()).sort().slice(0, ${FAMILIES_MOST}), files: rest });
  return all.slice(0, ${FAMILIES_MOST});
})`;

// The addresses of the style sheets the page asked for that its window has no
// use for: one for print or for another width, an alternate one, one only
// preloaded. The page looks the same without them. One with a script for its
// coming, as a sheet is asked for late (media="print" until it has come), is
// of use.
const UNUSED_SHEETS = String.raw`(function () {
  var fits = function (media) { return matchMedia(media || "all").matches; };
  var all = Array.from(document.querySelectorAll("link[href]")).map(function (link) {
    return { href: link.href, used: link.hasAttribute("onload") || (link.relList.contains("stylesheet") && !link.relList.contains("alternate") && fits(link.media)) };
  });
  var read = function (sheet, used) {
    var rules = [];
    try {
      rules = Array.from(sheet.cssRules);
    } catch (err) {}
    rules.forEach(function (rule) {
      if (!(rule instanceof CSSImportRule)) return;
      var also = used && fits(rule.media.mediaText);
      try {
        all.push({ href: new URL(rule.href, sheet.href || document.baseURI).href, used: also });
      } catch (err) {}
      if (rule.styleSheet) read(rule.styleSheet, also);
    });
  };
  Array.from(document.styleSheets).forEach(function (sheet) { read(sheet, fits(sheet.media.mediaText)); });
  var used = new Set(all.filter(function (one) { return one.used; }).map(function (one) { return one.href; }));
  return all.map(function (one) { return one.href; }).filter(function (href) { return !used.has(href); });
})()`;

function watchFiles(cdp) {
  // Each request of the page's own files and pictures, from its send until
  // it ends, by its id: an address longer than FILE_URL_KEPT as a cut copy
  // (see shownAddress() in address.js), with its digest and its scheme, host
  // and port (see whereOf()) taken as it is sent, and a shorter one whole,
  // as its own cut copy, those two taken from it if it fails, as most
  // requests end well.
  // Kept whole until it ended, a page's requests with long addresses to a
  // server that never answers stayed whole in the kit: 2,000 of 100,000
  // characters kept 191 MB. Taken at every send, the digest and the copy
  // cost 125 to 200 ms of the thread for 40,000 requests of 70 characters,
  // where the watch took 17 to 24 ms.
  const asked = new Map();
  // Each document's lists (see KEPT_FILES), by its number: cut, other and
  // pictures, each { records, pool, over, seen }: records the KEPT_FILES
  // least of the files it holds, by address, pool the others (see
  // heapAdd()), and seen the digests of the files lost, the first two lists
  // with one set of them, the third with its own.
  const lists = new Map();
  // The record of each file a list holds, by its request, for an answer of
  // 400 or more that comes after the failure, whether it is among the least
  // or counted past them. As many as the tab knows by their digest at most
  // (see SEEN_FILES).
  const byRequest = new Map();
  let known = 0;
  // The style sheets and fonts the site answered with an error status, by
  // their request, REFUSED_MOST at most: { kind, url, status, page, doc },
  // and the families that went without a font of theirs (see
  // readMissing()), by their document and their name.
  const refused = new Map();
  const unfonted = new Map();
  let refusedOver = false;
  const refuse = (requestId, status) => {
    const one = asked.get(requestId) || byRequest.get(requestId);
    if (!one || one.came || refused.has(requestId) || !OWN_REFUSED.has(one.kind)) return;
    if (refused.size >= REFUSED_MOST) refusedOver = true;
    else refused.set(requestId, { kind: one.kind, url: one.first || (one.kind === "font" ? "" : one.url), status, page: one.page, doc: one.doc });
  };
  // Each document's coming, as the tab heard it: { at, doc }. One the
  // back/forward cache brings back takes the number it had, found by its
  // loader: Chrome 155 gave such a document the loaderId of its first load.
  const came = [];
  const numbers = new Map();
  let count = 0;
  let doc = 0;
  let shown = "";
  const listsOf = (number) => {
    let found = lists.get(number);
    if (!found) {
      const list = (seen) => ({ records: [], pool: [], over: false, seen });
      const lostSeen = new Set();
      found = { cut: list(lostSeen), other: list(lostSeen), pictures: list(new Set()) };
      lists.set(number, found);
    }
    return found;
  };
  cdp.on("Page.frameNavigated", ({ frame, type }) => {
    if (!frame || frame.parentId) return;
    const back = type === "BackForwardCacheRestore" && numbers.get(frame.loaderId);
    doc = back || ++count;
    if (!back && frame.loaderId) numbers.set(frame.loaderId, doc);
    came.push({ at: Date.now(), doc });
    shown = shownAddress(String(frame.url || ""));
  });
  cdp.on("Network.requestWillBeSent", (p) => {
    if (p.frameId !== cdp.targetId || !p.request) return;
    const kind = Object.hasOwn(OWN_FILES, p.type) ? OWN_FILES[p.type] : p.type === "Image" ? "picture" : "";
    if (!kind) return;
    const url = String(p.request.url);
    // The address the page asked for, whatever a redirect led to since, as
    // the style sheet names a font by it: whole, for a font of a length its
    // rule is found by (see FAILED_FONTS).
    const earlier = p.redirectResponse && asked.get(p.requestId);
    const first = earlier ? earlier.first : url.length > (kind === "font" ? FONT_URL_MOST : FILE_URL_KEPT) ? "" : url;
    asked.set(p.requestId, url.length > FILE_URL_KEPT ? { url: shownAddress(url), first, key: digestOf(url), where: whereOf(url), kind, doc, page: shown } : { url, first, key: "", where: null, kind, doc, page: shown });
  });
  cdp.on("Network.loadingFinished", ({ requestId }) => asked.delete(requestId));
  // One answered with an error status is what every visitor gets, also
  // where the browser then keeps it from the page and says it failed:
  // Chrome 155 told a style sheet and a script of another origin answered
  // 404 with a page as net::ERR_BLOCKED_BY_ORB, and such a font as
  // net::ERR_FAILED (its answer let no other origin read it), each with its
  // status in Network.responseReceivedExtraInfo alone, which can come
  // before or after the failure. After it, the status takes the file out of
  // its list, one of the least KEPT_FILES or one counted past them alike,
  // and the least of those counted takes the place of one of the least.
  // Round 45 took out the least alone: where 25 such scripts failed before
  // their statuses came, in that order in the tests, the notes said "5 more
  // of its style sheets, scripts, fonts and data did not load" (W45-2).
  // Round 46 took those counted out too, but kept no record of them, so
  // none could take the place of one of the least. A page that lost 21
  // style sheets with one of the browser's words for a connection closed
  // under them, the 20 least then told 404, was taken with the note "1 more
  // of its style sheets, scripts, fonts and data did not load", where its
  // 21st should have stopped it (W46-1); a page whose 20 least scripts went
  // so had none of its 5 other lost scripts named (W46-2).
  const errorStatus = (requestId, status) => {
    if (!(status >= 400)) return;
    refuse(requestId, status);
    asked.delete(requestId);
    const record = byRequest.get(requestId);
    if (!record) return;
    byRequest.delete(requestId);
    const { list } = record;
    if (record.at >= 0) heapTake(list.pool, record.at);
    else {
      const at = list.records.indexOf(record);
      if (at >= 0) list.records.splice(at, 1);
      if (list.pool.length) list.records.push(heapTake(list.pool, 0));
    }
    if (list.seen.delete(record.key)) known--;
  };
  cdp.on("Network.responseReceived", ({ requestId, response }) => {
    const status = response && response.status;
    // A file behind a sign-in is answered 401 first, and then comes, and a
    // page can ask again for one it did not get.
    if (status < 400) {
      refused.delete(requestId);
      const one = asked.get(requestId);
      if (one) one.came = true;
      if (one && one.first && OWN_REFUSED.has(one.kind)) for (const [id, other] of refused) if (other.doc === one.doc && other.url === one.first) refused.delete(id);
    }
    errorStatus(requestId, status);
  });
  cdp.on("Network.responseReceivedExtraInfo", ({ requestId, statusCode }) => errorStatus(requestId, statusCode));
  cdp.on("Network.loadingFailed", (p) => {
    const request = asked.get(p.requestId);
    asked.delete(p.requestId);
    if (!request) return;
    // A short address was kept whole: what is read of it is taken now.
    const where = request.where === null ? whereOf(request.url) : request.where;
    const long = typeof where !== "string";
    if (p.canceled || (cdp.proxy && (long ? cdp.proxy.refusalOfKey(where.key) : cdp.proxy.refusalOf(where)))) return;
    const error = String(p.errorText || "");
    const closed = CLOSED_UNDER.has(error);
    if (request.kind === "picture" && !closed) return;
    const mine = listsOf(request.doc);
    const list = mine[request.kind === "picture" ? "pictures" : closed ? "cut" : "other"];
    const key = request.key || digestOf(request.url);
    if (list.seen.has(key)) return;
    if (known >= SEEN_FILES && !(list === mine.cut && !list.records.length)) {
      list.over = true;
      return;
    }
    list.seen.add(key);
    known++;
    let out = long && where.out;
    if (!long) {
      try {
        out = keptOut(new URL(where));
      } catch {}
    }
    const record = { url: request.url, first: request.first.length > FILE_URL_KEPT ? "" : request.first, doc: request.doc, kind: request.kind, error, page: request.page, out, tunnel: error === "net::ERR_TUNNEL_CONNECTION_FAILED" ? (long ? where.key : keyOfUrl(where)) : "", key, list, at: -1 };
    byRequest.set(p.requestId, record);
    // Among the least KEPT_FILES, its place found by halves, the greatest of
    // them then counted past them; or counted past them.
    const { records, pool } = list;
    if (records.length >= KEPT_FILES && !before(record, records[KEPT_FILES - 1])) {
      heapAdd(pool, record);
      return;
    }
    let low = 0;
    let high = records.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (before(records[mid], record)) low = mid + 1;
      else high = mid;
    }
    records.splice(low, 0, record);
    if (records.length > KEPT_FILES) heapAdd(pool, records.pop());
  });
  const of = (names, docs) => {
    const records = [];
    let more = 0;
    let over = false;
    for (const [number, found] of lists) {
      if (docs ? !docs.has(number) : number !== doc) continue;
      for (const name of names) {
        for (const record of found[name].records) records.push(record);
        more += found[name].pool.length;
        over = over || found[name].over;
      }
    }
    records.sort(byAddress);
    return hidden(
      records.map(({ url, kind, error, page, out, tunnel }) => hidden({ url, kind, error, page }, { out, tunnel })),
      { more, over },
    );
  };
  return {
    lost: (docs) => of(["cut", "other"], docs),
    pictures: (docs) => of(["pictures"], docs),
    // Asks the page shown which of the style sheets the site answered with an
    // error status it has no use for (see UNUSED_SHEETS), and which families
    // its words went without for a font answered so (see FAILED_FONTS), for
    // missing(). Called once the page's fonts are done; a page that lost
    // neither is asked nothing.
    readMissing: async () => {
      const at = doc;
      const sheets = [...refused.values()].filter((one) => one.doc === at && one.kind === "style sheet");
      if (sheets.length) {
        const { result } = await evaluateOwn(cdp, { expression: UNUSED_SHEETS, returnByValue: true }, 5_000).catch(() => ({ result: {} }));
        if (doc === at && result && Array.isArray(result.value)) for (const one of sheets) one.unused = result.value.includes(one.url);
      }
      const byAsked = new Map();
      for (const one of refused.values()) if (one.doc === at && one.kind === "font" && one.url) byAsked.set(one.url, one);
      const fonts = [...byAsked.values()];
      if (!fonts.length) return;
      const { result } = await evaluateOwn(cdp, { expression: `${FAILED_FONTS}(${JSON.stringify(fonts.map((one) => one.url))})`, returnByValue: true }, 5_000).catch(() => ({ result: {} }));
      if (doc !== at || !result || !Array.isArray(result.value)) return;
      if (!unfonted.has(at)) unfonted.set(at, new Map());
      for (const { families, files } of result.value) {
        // Told by the first of its addresses, and how many more there are.
        const [one, ...others] = files.map((place) => fonts[place]).sort(byUrl);
        unfonted.get(at).set(JSON.stringify(families), { kind: "font", families, url: one.url, status: one.status, page: one.page, more: others.length });
      }
    },
    // The page's own style sheets the site answered with an error status,
    // and the families its words went without for a font it answered so,
    // each once: { kind, url, status, page }, a font's with families and
    // more, how many of its other files were answered so. docs: as lost()
    // takes them. over: the tab stopped keeping them, not enumerated.
    missing: (docs) => {
      const mine = (number) => (docs ? docs.has(number) : number === doc);
      const sheets = new Map();
      for (const one of refused.values()) if (one.kind === "style sheet" && !one.unused && mine(one.doc) && !sheets.has(`${one.doc} ${one.url}`)) sheets.set(`${one.doc} ${one.url}`, { kind: one.kind, url: one.url, status: one.status, page: one.page });
      const fonts = [...unfonted].filter(([number]) => mine(number)).flatMap(([, found]) => [...found.values()]);
      return hidden([...[...sheets.values()].sort(byUrl), ...fonts.sort((a, b) => (a.families[0] < b.families[0] ? -1 : a.families[0] > b.families[0] ? 1 : byUrl(a, b)))], { over: refusedOver });
    },
    // A search by halves: a page that loads itself again and again makes a
    // document each time, and a long demo keeps tens of thousands of frames.
    docAt: (t) => {
      let low = 0;
      let high = came.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (came[mid].at <= t) low = mid + 1;
        else high = mid;
      }
      return low ? came[low - 1].doc : 0;
    },
  };
}

// Whether a request still out counts as done (see STILL_MS).
function answered(request, now) {
  if (request.length !== null && request.received >= request.length) return true;
  return request.method !== "GET" && request.heardAt > 0 && now - request.heardAt >= STILL_MS;
}

// Whether the page has had no request out for quietMs: none still waits
// for its answer, and nothing came or went in that time.
function networkQuiet(cdp, quietMs = 500) {
  const state = requests.get(cdp);
  if (!state) return true;
  const now = Date.now();
  for (const request of state.out.values()) if (!answered(request, now)) return false;
  return now - state.last >= quietMs;
}

// Waits until the page has had no request out for half a second, at most
// limitMs, and never into the last reserveMs of the run's time, which what
// comes after the wait needs. Returns "quiet", "busy" when the page still
// had requests going at the limit, or "short" when it still had them as
// the wait reached the reserve.
async function quietNetwork(cdp, { quietMs = 500, limitMs = 10_000, reserveMs = 45_000 } = {}) {
  const started = Date.now();
  for (;;) {
    // A browser that ended, or a tab that crashed, sends nothing more: no
    // wait for it. The call fails at once and says which.
    if (cdp.closed && cdp.closed()) await cdp.send("Runtime.evaluate", { expression: "0" });
    if (networkQuiet(cdp, quietMs)) return "quiet";
    if (Date.now() - started >= limitMs) return "busy";
    if (timeLeft() <= reserveMs) return "short";
    await sleep(100);
  }
}

// Whether an element is drawn at all, as a function for the page: it has a
// size, nothing hides it, and it is not parked off the page's left or right
// edge.
const DRAWN = `(el) => {
  const r = el.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth)) return false;
  return el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : getComputedStyle(el).visibility !== "hidden";
}`;

// What a view shows while it is not drawn yet, on the screen: something
// marked as busy, a progress bar with no value, or a line of its own that
// says it is loading, as a heading or an element with nothing else in it.
// A line says so in nothing but such words ("Loading", "Loading, please
// wait") or by trailing off ("Loading your plants..."). One that goes on in
// words of its own is a name ("Loading states", "Loading docks"), and so is
// the word alone in a link, a heading whose words are all a link's in it
// too (the anchor a docs site puts in each heading), or in a table's cell,
// a truck's status say, where dots still make it a sign. A cell across the
// whole table is a placeholder.
const LOADING_WORDS = "loading|please wait|one moment(?: please)?|yükleniyor|lütfen bekleyin|wird geladen|lädt|bitte warten|chargement|veuillez patienter|cargando|carregando|aguarde";
const A_NAME = 'a[href], td:not([colspan]), th:not([colspan]), [role="cell"], [role="gridcell"]';
// Whether an element, or anything in it, shows such a sign: as a function
// for the page, of the element. The clean-up asks it of each box it hides.
const SIGN_IN = `((root) => {
  const drawn = ${DRAWN};
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && drawn(el);
  };
  const all = (selector) => [...(root.matches(selector) ? [root] : []), ...root.querySelectorAll(selector)];
  if (all('[aria-busy="true"], [role="progressbar"]:not([aria-valuenow]), progress:not([value])').some(shown)) return true;
  const starts = /^(?:${LOADING_WORDS})(?![\\p{L}\\p{N}])/iu;
  const nothingElse = /^(?:${LOADING_WORDS})(?:[\\s,.:;…!–—-]+(?:${LOADING_WORDS}))*[\\s.…]*$/iu;
  const trailsOff = /(?:…|\\.{2,3})$/;
  const words = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const name = (el, text) => el.closest(${JSON.stringify(A_NAME)}) || [...el.querySelectorAll("a[href]")].some((a) => words(a) === text);
  for (const el of all("*")) {
    if (el.children.length && !/^H[1-6]$/.test(el.tagName) && el.getAttribute("role") !== "heading") continue;
    const text = words(el);
    if (text.length > 40 || !starts.test(text) || !shown(el)) continue;
    if (trailsOff.test(text) || (nothingElse.test(text) && !name(el, text))) return true;
  }
  return false;
})`;
const LOADING_SIGN = `${SIGN_IN}(document.documentElement)`;

async function showsLoadingSign(cdp) {
  const { result } = await evaluateOwn(cdp, { expression: LOADING_SIGN, returnByValue: true }, 5_000).catch(() => ({ result: {} }));
  return Boolean(result && result.value);
}

// What stands around a view on every view of an app: its menus and side
// panes, and the bars along the top and the bottom of the page. A header or
// a footer inside the view's own content is part of it.
const AROUND = 'nav, aside, header:not(main *, article *, section *), footer:not(main *, article *, section *), [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"]';

// Whether a view has drawn nothing of its own yet, as one that shows a
// spinner beside its menu has not: outside what stands around it there is
// no heading, no picture of PICTURE_PX or more each way, as a thumbnail in
// a gallery or a banner is and a spinner or an icon is not, and fewer than
// 20 characters other than spaces. A Chinese, Japanese or Korean character,
// a syllable or a word and not a letter, counts as two.
const PICTURE_PX = 100;
const LOOKS_EMPTY = `(() => {
  const drawn = ${DRAWN};
  const around = ${JSON.stringify(AROUND)};
  const own = (el) => !el.closest(around) && drawn(el);
  if ([...document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')].some((el) => el.textContent.trim() && own(el))) return false;
  const picture = (el) => {
    const r = el.getBoundingClientRect();
    return r.width >= ${PICTURE_PX} && r.height >= ${PICTURE_PX} && own(el);
  };
  if ([...document.querySelectorAll("img, svg, canvas, video, iframe")].some(picture)) return false;
  const wide = /[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}]/gu;
  const letters = (el) => {
    const text = el.innerText.replace(/\\s+/g, "");
    return text.length + (text.match(wide) || []).length;
  };
  const menus = [...document.querySelectorAll(around)].filter((el) => el.getClientRects().length && !el.parentElement.closest(around));
  return letters(document.body) - menus.reduce((sum, el) => sum + letters(el), 0) < 20;
})()`;

async function looksEmpty(cdp) {
  const { result } = await evaluateOwn(cdp, { expression: LOOKS_EMPTY, returnByValue: true }, 5_000).catch(() => ({ result: {} }));
  return Boolean(result && result.value);
}

// Waits until a view has drawn, as far as can be told from outside: no
// request out for half a second (see quietNetwork) and no loading sign, as
// a view can draw late with no request at all, on a timer or from data over
// a WebSocket. started: when the wait began, for one that goes on after
// another. Returns as quietNetwork does.
async function waitForDrawn(cdp, { limitMs = 10_000, reserveMs = 45_000, started = Date.now() } = {}) {
  const left = () => Math.max(0, limitMs - (Date.now() - started));
  for (;;) {
    const state = await quietNetwork(cdp, { limitMs: left(), reserveMs });
    if (state !== "quiet" || !(await showsLoadingSign(cdp))) return state;
    if (!left()) return "busy";
    if (timeLeft() <= reserveMs) return "short";
    await sleep(200);
  }
}

// The box a map's library draws in, by the class it gives it. Leaflet lays a map out
// of pictures side by side, so there is no drawing in it to go by.
const MAP_CLASSES = ["leaflet-container", "gm-style", "ol-viewport", "mapboxgl-map", "maplibregl-map", "esri-view"];

// On how much of the screen a visitor's pointer meets a large drawing, by points across
// and down it: on most of it in an app that is a map, a game or a scene, of sixty sites
// on 0.53 and more of it in each. A ground drawn under a page, as waves or dots are, lies
// under what the page lays over it, and the pointer meets that: in all of them on none.
// What is pinned over the drawing is looked through, as a panel and a dialog with its
// wall are, in an element of its own kind too. The page does nothing else meanwhile, and
// one of thousands of elements, each in the other, would take minutes: after two seconds
// what was met so far is the answer.
//
// Told beside that share (open): whether the page ends with the screen (ends), as an app
// does that is a drawing, while a hero's moving dots can be met too. It does by its
// height, give or take the margin of <body> and the line a <canvas> stands on, or as
// nobody can scroll it, where no wall over the page does that. And how much of the screen
// the tiles of a map fill that has no class of MAP_CLASSES (tiles): square pictures of one
// size, side by side without a gap. Nothing of it where the page cannot be asked.
const OPEN_LEAST = 0.25;
const ENDS_WITHIN = 24;
const OPEN_SHARE = `((maps, within) => {
  const until = performance.now() + 2_000;
  const [PLAIN, PINNED, DRAWING, NOTHING] = [0, 1, 2, 3];
  const shareOf = (r) => (Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0))) / (innerWidth * innerHeight);
  const bySize = {};
  for (const el of [...document.images].slice(0, 1_000)) {
    const r = el.getBoundingClientRect();
    if (r.width >= 128 && Math.abs(r.width - r.height) <= 1 && shareOf(r) > 0 && [el, el.parentElement].some((one) => one && one.parentElement && one.parentElement.childElementCount >= 4 && getComputedStyle(one).position === "absolute")) (bySize[Math.round(r.width)] = bySize[Math.round(r.width)] || []).push({ el, r });
  }
  const [tiles, filled] = [new Set(), []];
  for (const [size, all] of Object.entries(bySize)) {
    const inLine = (a, b) => Math.abs((a - b) / size - Math.round((a - b) / size)) * size <= 2;
    const field = all.filter(({ r }) => inLine(r.left, all[0].r.left) && inLine(r.top, all[0].r.top));
    const share = Math.min(1, field.reduce((sum, { r }) => sum + shareOf(r), 0));
    if (field.length < 4 || share < 0.5) continue;
    filled.push(share);
    for (const { el } of field) tiles.add(el);
  }
  const isDrawing = (el) => tiles.has(el) || ((/^(?:canvas|svg)$/i.test(el.tagName) || maps.some((name) => el.classList.contains(name))) && shareOf(el.getBoundingClientRect()) >= 0.5);
  let [open, walls] = [0, 0];
  // What an element is or stands in: a large drawing, else something pinned. Each is
  // looked at once, on the way up from the first point that meets what it holds.
  const known = new Map();
  const kindOf = (el) => {
    const way = [];
    let at = el;
    for (; at && !known.has(at); at = at.parentElement || at.getRootNode().host) {
      known.set(at, PLAIN);
      way.push(at);
    }
    let kind = at ? known.get(at) : PLAIN;
    for (const one of way.reverse()) {
      if (kind !== DRAWING && isDrawing(one)) kind = DRAWING;
      else if (kind === PLAIN && getComputedStyle(one).position === "fixed") kind = PINNED;
      known.set(one, kind);
    }
    return kind;
  };
  // What stands at a point, from the top down, behind all that is pinned there.
  const met = (root, x, y, deep) => {
    let found = NOTHING;
    for (const el of root.elementsFromPoint(x, y)) {
      if (performance.now() > until) return PLAIN;
      if (el.getRootNode() !== root) continue;
      let kind = el.shadowRoot && deep < 20 ? met(el.shadowRoot, x, y, deep + 1) : NOTHING;
      if (kind === NOTHING) kind = kindOf(el);
      if (kind !== PINNED) return kind;
      found = PINNED;
    }
    return found;
  };
  for (let i = 0; i < 24; i++) for (let j = 0; j < 14; j++) {
    const at = [((i + 0.5) * innerWidth) / 24, ((j + 0.5) * innerHeight) / 14];
    if (met(document, ...at, 0) === DRAWING) open++;
    const [first] = document.elementsFromPoint(...at);
    if (first && kindOf(first) === PINNED) walls++;
  }
  const [root, body] = [document.documentElement, document.body].map((el) => (el ? getComputedStyle(el).overflowY : ""));
  const held = /^(?:hidden|clip)$/.test(root === "visible" ? body : root) && walls < (24 * 14) / 2;
  const ends = !document.scrollingElement || document.scrollingElement.scrollHeight <= innerHeight + within || held;
  return [open / (24 * 14), ends, Math.max(0, ...filled)];
})(${JSON.stringify(MAP_CLASSES)}, ${ENDS_WITHIN})`;
async function openShare(cdp) {
  const { result } = await evaluateOwn(cdp, { expression: OPEN_SHARE, returnByValue: true, timeout: 4_000 }, 5_000).catch(() => ({}));
  const [open, ends, tiles] = Array.isArray(result && result.value) ? result.value : [];
  return { open: Number(open) || 0, ends: ends === true, tiles: Number(tiles) || 0 };
}
// Whether a page is one drawing, by that: an app that is a map, a game or a scene.
const isOneDrawing = ({ open, ends }) => ends && open >= OPEN_LEAST;

// The part of the first screen a scene takes, [left, top, width, height], where that
// is half of it or more: its largest canvas, shown or still kept hidden, in the page
// or in an element of its own kind, or a page in a frame (framed) that the pointer
// meets. open: of points across and down it, "1" for each at which the scene itself is
// seen, and "0" where a panel or a word lies over it: a layer that is clear there, as the
// one an app puts its panels in, hides none of it.
const SCENE_POINTS = [24, 14];
const SCENE = `((across, down) => {
  const all = [...document.querySelectorAll("canvas, iframe")];
  for (const el of document.querySelectorAll("*")) if (el.shadowRoot) all.push(...el.shadowRoot.querySelectorAll("canvas, iframe"));
  const parts = all.map((el) => {
    const r = el.getBoundingClientRect();
    const [left, top] = [Math.max(r.left, 0), Math.max(r.top, 0)];
    return { el, part: [left, top, Math.max(0, Math.min(r.right, innerWidth) - left), Math.max(0, Math.min(r.bottom, innerHeight) - top)] };
  });
  const size = ({ part }) => part[2] * part[3];
  const until = performance.now() + 500;
  const layers = new Map();
  const clear = (one) => {
    if (!layers.has(one)) {
      const style = getComputedStyle(one);
      const bare = !(one instanceof SVGElement) && !/^(?:canvas|iframe|img|video|input|select|textarea)$/.test(one.localName) && ![...one.childNodes].some((node) => node.nodeType === 3 && node.data.trim());
      layers.set(one, bare && style.backgroundImage === "none" && /^(?:transparent|rgba\\(.*, 0\\))$/.test(style.backgroundColor) && (!style.backdropFilter || style.backdropFilter === "none"));
    }
    return layers.get(one);
  };
  for (const { el, part } of parts.filter((one) => size(one) >= innerWidth * innerHeight * 0.5).sort((a, b) => size(b) - size(a)).slice(0, 5)) {
    const root = el.getRootNode();
    const framed = el.localName === "iframe";
    let open = "";
    for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) {
      const at = [part[0] + ((x + 0.5) * part[2]) / across, part[1] + ((y + 0.5) * part[3]) / down];
      const all = framed || performance.now() > until ? [root.elementFromPoint(...at)] : root.elementsFromPoint(...at);
      const under = all.indexOf(el);
      open += under >= 0 && all.slice(0, under).every(clear) ? "1" : "0";
    }
    if (!framed || open.split("1").length > open.length / 10) return { part, open, framed };
  }
  return null;
})(${SCENE_POINTS})`;
// Null where the page has none, undefined where it was too busy to say.
async function sceneOf(cdp) {
  const { result } = await evaluateOwn(cdp, { expression: SCENE, returnByValue: true, timeout: 4_000 }, 5_000).catch(() => ({}));
  if (!result) return undefined;
  const { part, open, framed } = result.value || {};
  if (!Array.isArray(part) || part.length !== 4 || !part.every((n) => Number.isFinite(n) && n >= 0) || !(part[2] >= 1 && part[3] >= 1)) return null;
  return { part, open: typeof open === "string" && open.length === SCENE_POINTS[0] * SCENE_POINTS[1] ? open : "", framed: framed === true };
}

// A small picture of a scene: whether more than next to one color shows in it, looked
// at where no panel of the app's lies over it, and how long it took to come. Null
// where none came. app: the page is that scene, and has to show an edge in it too: many a
// canvas is clear until its first frame, over a sky or a ground that goes softly from one
// color to another. small: no more than one small thing shows there, on a ground of one
// color, which can be the scene and can be its own sign of loading. ground: an earlier such
// picture (png) that showed nothing drawn; moved then says whether a tenth of the scene is
// another by now, and is null where the two cannot be compared.
const SCENE_PLAIN = 0.9;
const EDGES_LEAST = 0.02;
const SMALL_LEAST = 0.005;
const MOVES_LEAST = 0.1;
async function lookAt(cdp, { part: [x, y, width, height], open }, app = false, ground = null) {
  const { scrollY } = await metrics(cdp);
  const at = Date.now();
  const shot = await screenshot(cdp, { format: "png", clip: { x, y: y + scrollY, width, height, scale: Math.min(1, 80 / width) } }, 30_000).catch((err) => {
    if (err.moved || (cdp.closed && cdp.closed())) throw err;
  });
  if (!shot) return null;
  const took = Date.now() - at;
  const png = Buffer.from(shot.data || "", "base64");
  const places = open || "1".repeat(SCENE_POINTS[0] * SCENE_POINTS[1]);
  const plain = (await oneColor(png, open, SCENE_POINTS[0])) >= SCENE_PLAIN;
  const edges = app ? await edgesIn(png, places, SCENE_POINTS[0]) : 1;
  const drawn = !plain && edges >= EDGES_LEAST;
  const other = drawn || !ground ? null : await changedIn(png, ground, places, SCENE_POINTS[0]);
  return { took, drawn, small: app && plain && edges >= SMALL_LEAST, png, moved: other === null ? null : other >= MOVES_LEAST };
}

// Waits for a scene, a map, a figure in 3D or a game say, that the first screen
// is. It comes last of all: its data is there, no request is out and no loading
// sign is shown, and the machine still makes its first frame, for seconds where
// it has no graphics chip. Meanwhile the screen is empty, or shows the ground that
// stands in for the scene. So a page that is a drawing the pointer meets (see
// openShare()) is given SCENE_MS from when it opened (started), and SCENE_MOST_MS at
// most while a small picture of it is slow to come, as one is that has to wait for the
// scene, or shows no more than its ground. A page that only has a drawing under it, and one
// that holds another page in a frame, are given SCENE_MS at most, and no more of it once
// that shows: waited for as an app is, each page with a ground of dots cost 10 s. One
// whose picture does not come at all is left to the picture itself, which has longer.
// What shows nothing drawn and moves all over, at FLOWS_LEAST looks, is as it stays: soft
// colors that flow, or dots, behind the words of a page that ends with the screen.
// An app can put its <canvas> in, or show it, some seconds after its panels: a page that
// ends with the screen and shows nothing but such boxes is looked at again until SCENE_MS.
// learned: what the waits of a run learned, for the next ones: that a ground (or a frame)
// of this site stays next to one color, as one of a few dots does, that one moves all over
// and shows nothing else, that a scene shows one small thing and no more to the end of its
// time, and that no <canvas> came to such panels. Each page of a site with such a ground
// cost 10 s in each window.
// True where a page that is a drawing still showed no more than its ground at the end.
const SCENE_MS = 10_000;
const SCENE_MOST_MS = 16_000;
const SCENE_QUICK_MS = 400;
const FLOWS_LEAST = 5;
// Whether a small box with words or something to use stands in the middle of the screen: a
// login or a "Coming soon" is often put there so, and is the page.
const MIDDLE_IS_TAKEN = `(() => {
  const small = (el) => {
    const r = el.getBoundingClientRect();
    return !/^(?:HTML|BODY)$/.test(el.tagName) && r.width * r.height < (innerWidth * innerHeight) / 2;
  };
  let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  if (!el || !small(el)) return false;
  while (el.parentElement && small(el.parentElement)) el = el.parentElement;
  const use = "input, button, select, textarea";
  return Boolean(el.textContent.trim()) || el.matches(use) || Boolean(el.querySelector(use));
})()`;
async function showsPanelsAlone(cdp) {
  const m = await metrics(cdp);
  if (m.height > m.viewportHeight + ENDS_WITHIN) return false;
  const { control, words, picture } = await showsOf(cdp, ["fixed", "absolute"]);
  if (control || words || picture) return false;
  const { result } = await evaluateOwn(cdp, { expression: MIDDLE_IS_TAKEN, returnByValue: true }, 5_000).catch(() => ({}));
  return !(result && result.value === true);
}
async function waitForScene(cdp, { started = Date.now(), reserveMs = 45_000, learned = {} } = {}) {
  let scene = await sceneOf(cdp);
  let waited = false;
  while (!scene && !learned.none && Date.now() - started < SCENE_MS && timeLeft() > reserveMs && (await showsPanelsAlone(cdp))) {
    waited = true;
    await sleep(500);
    scene = await sceneOf(cdp);
  }
  // One that came between the two questions: the panels were no longer alone. A page too
  // busy to answer the first is not asked again, which cost it 5 s more in each window.
  if (scene === null) scene = await sceneOf(cdp);
  if (!scene) {
    learned.none = learned.none || (waited && Date.now() - started >= SCENE_MS);
    return false;
  }
  const app = !scene.framed && isOneDrawing(await openShare(cdp));
  const kind = scene.framed ? "frame" : "ground";
  const until = app ? started + SCENE_MOST_MS : Math.min(started + SCENE_MS, learned[kind] ? Date.now() + 4 * SCENE_QUICK_MS : Infinity);
  let [plain, small] = [false, false];
  let [ground, flows] = [null, 0];
  for (let quick = 0; quick < 2 || (app && Date.now() - started < SCENE_MS); ) {
    if (Date.now() >= until || timeLeft() <= reserveMs) break;
    const look = await lookAt(cdp, scene, app, ground);
    if (!look) break;
    [plain, small] = [!look.drawn, look.small];
    if (look.drawn) [ground, flows] = [null, 0];
    else if (!ground || look.moved !== false) [ground, flows] = [look.png, flows + (look.moved ? 1 : 0)];
    if (!scene.framed && flows >= (learned.flows ? 1 : FLOWS_LEAST)) {
      learned.flows = true;
      return false;
    }
    quick = (look.drawn || (small && learned.small)) && (!app || look.took <= SCENE_QUICK_MS) ? quick + 1 : 0;
    await sleep(Math.max(0, SCENE_QUICK_MS - look.took));
    scene = (await sceneOf(cdp)) || scene;
  }
  if (plain && !app && Date.now() - started >= SCENE_MS) learned[kind] = true;
  if (small && Date.now() >= until) learned.small = true;
  return app && plain;
}

// Web fonts that are still on their way would be drawn in a fallback face.
async function waitForFonts(cdp) {
  await evaluateOwn(cdp, { expression: "Promise.race([document.fonts ? document.fonts.ready.then(() => true) : true, new Promise((r) => setTimeout(r, 3000))])", awaitPromise: true }, 5_000).catch(() => {});
}

// The pointer goes to the screen's bottom-right corner first: left where a
// wheel turned last, it can keep a hover tooltip or a dropdown in a capture.
async function clearHover(cdp, width, height) {
  const moved = await sendInput(cdp, "Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.max(0, width - 2), y: Math.max(0, height - 2) }, 1_500).then(
    () => true,
    () => false,
  );
  if (moved) await sleep(250);
}

// Pictures still on their way when a capture starts: a capture first waits
// until every video in its frame shows a picture, every picture in it has
// loaded, no fade-in in it is still running and (once the page is watched)
// nothing in it changed in the last 200 ms. 8 s at most for the page in all.
// This only reads the page.
const PICTURE_WAIT_MS = 8_000;
// A picture that has no address yet, and a frame that keeps changing, are
// waited for this long and no more: some placeholders never get an address,
// and some pages never stop moving.
const PATIENCE_MS = 1_500;
const pictureWait = new WeakMap();
const PENDING_PICTURES = `(clip, patient) => {
  const inFrame = (r) => r.width >= 16 && r.height >= 16 &&
    r.left + scrollX < clip.x + clip.width && r.right + scrollX > clip.x &&
    r.top + scrollY < clip.y + clip.height && r.bottom + scrollY > clip.y;
  // A picture in a closed menu (see-through, hidden) is not waited for.
  const shown = (el) => el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden";
  let pending = 0;
  for (const el of document.querySelectorAll("video, img")) {
    if (!inFrame(el.getBoundingClientRect()) || !shown(el)) continue;
    if (el.tagName === "VIDEO") {
      // A video with a picture, a poster, an error or no source is done.
      if (el.readyState >= 2 || el.poster || el.error || el.networkState === 3) continue;
      if (el.currentSrc || el.getAttribute("src") || el.querySelector("source[src]")) pending++;
    } else if (!el.complete) {
      // Still loading.
      pending++;
    } else if (!(el.currentSrc || el.getAttribute("src")) && patient) {
      // A lazy picture whose address the page sets once it sees it.
      pending++;
    }
  }
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    const timing = effect && effect.getComputedTiming ? effect.getComputedTiming() : null;
    // A fade-in ends; a spinner, a marquee or a carousel's loop does not.
    if (animation.playState !== "running" || !timing || !(timing.endTime <= 3000)) continue;
    if (effect.target && effect.target.getBoundingClientRect && inFrame(effect.target.getBoundingClientRect())) pending++;
  }
  return pending;
}`;

function resetPictureWait(cdp, ms = PICTURE_WAIT_MS) {
  pictureWait.set(cdp, ms);
}

async function waitForPictures(cdp, clip) {
  const frame = JSON.stringify(clip);
  const started = Date.now();
  let left = pictureWait.has(cdp) ? pictureWait.get(cdp) : PICTURE_WAIT_MS;
  let waited = false;
  while (left > 0 && timeLeft() > 30_000) {
    const patient = Date.now() - started < PATIENCE_MS;
    const expression = `(${PENDING_PICTURES})(${frame}, ${patient}) + (window.__easyscreenshotkit && ${patient} ? window.__easyscreenshotkit.moving(${frame}) : 0)`;
    const pending = await evaluateOwn(cdp, { expression, returnByValue: true }, 5_000).then(({ result }) => Number(result && result.value) || 0, () => 0);
    if (!pending) break;
    waited = true;
    await sleep(250);
    left -= 250;
  }
  pictureWait.set(cdp, left);
  // The last picture to arrive is painted on the next frame.
  if (waited) await sleep(200);
}

// A frame that lies on the screen is captured as the screen shows it: drawn
// again beyond the viewport, videos and some pictures came out as blank
// boxes. Only a frame that does not fit on the screen is drawn beyond it.
// scale is the capture's own: pixels per CSS pixel are scale times the
// device's.
async function capture(cdp, x, y, width, height, scale = 1, beyondViewport = true) {
  await waitForPictures(cdp, { x, y, width, height });
  if (beyondViewport) {
    const m = await metrics(cdp);
    const onScreen = x >= 0 && x + width <= m.width + 1 && y >= m.scrollY - 1 && y + height <= m.scrollY + m.viewportHeight + 1;
    if (onScreen) beyondViewport = false;
  }
  return screenshot(cdp, { format: "png", captureBeyondViewport: beyondViewport, clip: { x, y, width, height, scale } }, 60_000);
}

// The screen as the device shows it: no clip, so the image is the device's
// own size (1080x1920 for a phone) even when the page is zoomed out.
async function captureScreen(cdp) {
  const m = await metrics(cdp);
  await waitForPictures(cdp, { x: 0, y: m.scrollY, width: m.visualWidth, height: m.visualHeight });
  return screenshot(cdp, { format: "png" }, 60_000);
}

// ─── screen by screen ──────────────────────────────────────────────────────
// A whole page is captured a screen at a time, each screen as the screen
// shows it. Drawn beyond the viewport in one piece, a page left every video
// and every lazy picture out: a catalogue of cards came back as blank boxes
// and alt texts, while a capture of the screen showed their covers. So the
// page is scrolled to each screen, which plays its videos and loads its lazy
// pictures there, and that screen is captured; the page is the screens
// joined.
//
// A screen also waits while the page is still changing what it shows: a
// count-up that runs when its section comes into view (figures came out at
// half their values), a fade-in a script drives. A record of the page's
// changes (text, children, classes and styles; not data-* or aria-*, not
// <html> or <body>, nothing hidden) answers whether anything in the screen's
// frame changed in the last 200 ms. An element that has kept changing for
// over a second and a half is a loop (a carousel, a ticker, an animated
// background) that never settles, and is no longer waited for: on a page
// full of them, every screen waited its whole three seconds.
const WATCH = `(function () {
  if (window.__easyscreenshotkit) return false;
  var kept = window.__easyscreenshotkit = { places: new Map(), hid: new Map(), held: new Map(), was: new WeakMap(), back: new Map(), near: [], said: new Map(), undo: [], changes: [], restyled: new Set(), lastMove: 0, streaks: new Map() };
  var root = document.documentElement;
  kept.undo.push([root, "scroll-snap-type", root.style.getPropertyValue("scroll-snap-type"), root.style.getPropertyPriority("scroll-snap-type")]);
  root.style.setProperty("scroll-snap-type", "none", "important");
  kept.observer = new MutationObserver(function (records) {
    var now = performance.now();
    records.forEach(function (r) {
      // Only an attribute and an element that came can pin something, a style its own element.
      if (r.attributeName === "style") kept.restyled.add(r.target);
      else if (r.type === "attributes" || Array.from(r.addedNodes).some(function (node) { return node.nodeType === 1; })) kept.touched = true;
      if (r.type !== "attributes" || !/^(data|aria)-/.test(r.attributeName)) kept.changes.push([r.target, now]);
    });
    if (kept.changes.length > 5000) kept.changes.splice(0, kept.changes.length - 5000);
  });
  kept.observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  // While deaf, the page's own listeners hear of no scroll of the page.
  kept.hush = function (event) {
    if (kept.deaf && event.target === document) event.stopImmediatePropagation();
  };
  ["scroll", "scrollend"].forEach(function (type) { addEventListener(type, kept.hush, true); });
  kept.moving = function (clip) {
    var seen = new Set();
    for (var i = kept.changes.length - 1; i >= 0; i--) {
      var node = kept.changes[i][0], at = kept.changes[i][1];
      var el = node.nodeType === 1 ? node : node.parentElement;
      if (!el || seen.has(el) || el === document.body || el === root || !el.isConnected) continue;
      seen.add(el);
      var streak = kept.streaks.get(el);
      if (!streak || at - streak[1] > 400) streak = [at, at];
      else streak[1] = Math.max(streak[1], at);
      kept.streaks.set(el, streak);
      if (streak[1] - streak[0] > 1500 || at <= kept.lastMove) continue;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      var r = el.getBoundingClientRect();
      if (r.right + scrollX > clip.x && r.left + scrollX < clip.x + clip.width && r.bottom + scrollY > clip.y && r.top + scrollY < clip.y + clip.height) kept.lastMove = at;
    }
    kept.changes = [];
    return performance.now() - kept.lastMove < 200 ? 1 : 0;
  };
  return true;
})()`;

// Whether a box its style pins is pinned to a part of the page and not to the screen: the
// browser pins one in a box that is moved, turned, scaled or blurred to that box, as the
// menu and the tabs of an app drawn in the frame of a phone, and it goes with it as the
// page scrolls. One whose holder spans the screen, as the shell of an app or the page's own
// wrapper does that came in moving, or runs from its top to its foot, as an app's column
// does, or has no size, one that hangs out of its holder, as a box put into a header of
// glass does, and one in a box that is pinned itself, are the screen's.
const OF_THE_PAGE = `function () {
  if (getComputedStyle(this).position !== "fixed" || !this.offsetParent) return false;
  const above = (el) => el.assignedSlot || el.parentElement || (el.parentNode && el.parentNode.host) || null;
  const holds = (s) =>
    [s.transform, s.translate, s.rotate, s.scale, s.perspective, s.filter, s.backdropFilter].some((value) => value && value !== "none") ||
    /paint|layout|strict|content/.test(s.contain) || /transform|translate|rotate|scale|perspective|filter|contain/.test(s.willChange);
  let holder = null;
  for (let at = above(this); at; at = above(at)) {
    const s = getComputedStyle(at);
    if (!holder && holds(s)) holder = at;
    if (s.position === "fixed" && !at.offsetParent) return false;
  }
  const [r, own] = [holder || this.offsetParent, this].map((el) => el.getBoundingClientRect());
  const wide = (Math.min(r.right, innerWidth) - Math.max(r.left, 0)) / innerWidth;
  const high = (Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) / innerHeight;
  const spans = (r.top <= 0.1 * innerHeight && r.bottom >= innerHeight - 1) || r.height >= 1.5 * innerHeight || (wide >= 0.95 && high >= 0.5);
  const [x, y] = [own.left + own.width / 2, own.top + own.height / 2];
  return r.width >= 1 && r.height >= 1 && !spans && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}`;

// What stays on the screen while the page scrolls would come back on every
// screen of the image. For the captures, sticky parts (a header, a table's
// head) stay where the page puts them, backgrounds fixed to the screen
// scroll with their block, and what is pinned to the screen is shown once,
// see-through on the other screens: a bar at the foot of the first screen (a
// phone's tabs, a footer that lies behind the page) on the last one, where
// the page ends, and all else (the navigation, an app's sidebar) on the
// first. One that comes later, as a "back to top" button, is shown on none,
// but for a footer that lies behind the page and is seen at its end alone.
// One that was in the page before a script pinned it, as a section whose
// steps go by while it stands still, goes back to where it was: shown on no
// later screen, it was gone from the picture. What is pinned to a box of the
// page that is moved or scaled, as the menu of a phone drawn on a page,
// scrolls with that box and is left alone: it has an offsetParent.
// A box as large as the screen is the ground the page lies on, or a veil
// over all of it, and is on every screen where the page lets it through: a page
// whose colours lay in such a box had them down to the end of its first screen
// alone, and a first screen that stays behind while the page slides over it
// showed its own first line once more at its foot. One that lies over the page
// and holds something that stands as it stood there, as a dialog holds its
// buttons, is on the first alone. The same goes for
// what ::before and ::after of the page's own frame draw, which came back on
// each screen. Scroll snapping is off. All is put back afterwards. Tells
// whether such a ground draws something (ground), and how many things it set
// aside or showed again that were not so before (did). last: whether the page ends
// with this screen. At a limit it does not, and its bar at the foot is on none.
//
// A page's script that pins its header at each turn of the wheel writes the
// style the kit wrote over, and it was on the next screen again. So what goes back
// to its place or is see-through is so by a rule of a sheet of the kit's too, which
// no style a script writes on the element gets past. And what a script pins a moment
// after the scroll is set aside right before and looked for right after each picture:
// again, where the page has changed something of itself since that can pin a box
// (kept.touched, kept.restyled), ends with this screen after all, or has parts in a
// shadow root, whose changes the record does not hear of. On a page of 20,000 elements
// each look through all of them takes a tenth of a second.
//
// All is read before anything is written. Asked for the next element after
// each write, the page is laid out anew each time, and a table of some
// thousand rows whose first column sticks took longer than a call may.
const SET_ASIDE = `(function (first, last, W, H, again) {
  var kept = window.__easyscreenshotkit;
  if (!kept) return { ground: false, did: 0, gone: true };
  var changed = kept.touched || kept.shadows || kept.last !== last || Array.from(kept.restyled).some(function (el) {
    return kept.hid.has(el) || /^(fixed|sticky)$/.test(getComputedStyle(el).position);
  });
  kept.restyled.clear();
  if (again && !changed) return { ground: kept.ground, did: 0 };
  var ground = false, did = 0;
  // An element's mark, for the rules of the kit's sheet, in the page and in its shadow roots.
  var mark = function (el, key, value) {
    if (!kept.sheet) {
      kept.sheet = new CSSStyleSheet();
      kept.sheet.replaceSync('[data-easyscreenshotkit-before]::before, [data-easyscreenshotkit-after]::after, [data-easyscreenshotkit-off]:not(#a#a#a) { opacity: 0 !important; transition: none !important }');
      kept.marked = new Set();
      kept.roots = new Set();
    }
    var root = el.getRootNode();
    if (!kept.roots.has(root)) {
      root.adoptedStyleSheets = root.adoptedStyleSheets.concat([kept.sheet]);
      kept.roots.add(root);
    }
    kept.marked.add(el);
    el.setAttribute("data-easyscreenshotkit-" + key, value || "");
  };
  var unmark = function (el, key) { el.removeAttribute("data-easyscreenshotkit-" + key); };
  var put = function (el, name, value) {
    kept.undo.push([el, name, el.style.getPropertyValue(name), el.style.getPropertyPriority(name)]);
    el.style.setProperty(name, value, "important");
  };
  // Where a pinned box lies: left, top, right and bottom on the screen.
  var placeOf = function (left, top, right, bottom) {
    if (left <= W * 0.02 && right >= W * 0.98 && top <= H * 0.02 && bottom >= H * 0.98) return "ground";
    if (right - left >= W * 0.9 && bottom >= H - 2 && top > H * 0.04) return "foot";
    return top >= H / 2 && H - bottom < top - H / 2 ? "foot" : "head";
  };
  var shows = function (place) {
    return place === "ground" || (first && last) || (place === "foot" ? last : place === "head" && first);
  };
  // A page's script can have written over it since, as one that fades its
  // header with each turn of the wheel does.
  var ours = { opacity: "0", transition: "none" };
  var hide = function (el) {
    var was = kept.hid.get(el);
    kept.hid.set(el, ["opacity", "transition"].map(function (name, i) {
      var now = [name, el.style.getPropertyValue(name), el.style.getPropertyPriority(name)];
      return was && now[1].indexOf(ours[name]) === 0 && now[2] ? was[i] : now;
    }));
    el.style.setProperty("transition", "none", "important");
    el.style.setProperty("opacity", "0", "important");
    mark(el, "off");
  };
  kept.show = function (el) {
    unmark(el, "off");
    (kept.hid.get(el) || []).forEach(function (was) {
      if (was[1]) el.style.setProperty(was[0], was[1], was[2]);
      else el.style.removeProperty(was[0]);
      // Seen at once, not by the page's own fade.
      void getComputedStyle(el).opacity;
    });
    kept.hid.delete(el);
  };
  var seen = function (el) {
    return el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;
  };
  // Whether an element covers what lies under it with a colour or a picture of its own.
  var covers = function (one) {
    var style = getComputedStyle(one), clear = /^rgba.*,\\s*([\\d.]+)\\)$|[/]\\s*([\\d.]+)\\)$/.exec(style.backgroundColor);
    return Number(style.opacity) >= 0.95 && (/^(img|video|iframe)$/i.test(one.tagName) || !clear || Number(clear[1] || clear[2]) >= 0.95);
  };
  // Whether a ground is another in its one place than in the next: one plain colour all over is not.
  var drawn = function (el) {
    var paints = function (one, which) {
      var style = getComputedStyle(one, which);
      if (which && style.content === "none") return false;
      return style.backgroundImage !== "none" || ((which || one !== el) && !/^(transparent|rgba\\(.*, 0\\))$/.test(style.backgroundColor));
    };
    return [el].concat(Array.from(el.querySelectorAll("*")).slice(0, 200)).some(function (one) {
      return /^(img|picture|video|canvas|svg)$/i.test(one.tagName) || paints(one) || paints(one, "::before") || paints(one, "::after");
    });
  };
  // What a box as large as the screen holds to read or to press, with its place.
  var heldIn = function (el) {
    var all = Array.from(el.querySelectorAll("*")).filter(function (one) {
      return (/^(a|button|input|select|textarea|dialog)$/i.test(one.tagName) || Array.from(one.childNodes).some(function (node) { return node.nodeType === 3 && node.data.trim(); })) && seen(one);
    });
    return all.slice(0, 20).map(function (one) {
      var r = one.getBoundingClientRect();
      return [one, r.left, r.top];
    });
  };
  // Whether such a box is on this screen too: whether the page lets it through,
  // below the end of the first one, at more than one point in ten, where nothing
  // of the page with a colour or a picture of its own lies over it. Not where it
  // lies over the page itself, and what it holds has not moved, or it holds nothing
  // and takes the pointer, as the veil beside a dialog does.
  var through = function (el, held) {
    var takes = getComputedStyle(el).pointerEvents !== "none";
    var events = [el.style.getPropertyValue("pointer-events"), el.style.getPropertyPriority("pointer-events")];
    el.style.setProperty("pointer-events", "auto", "important");
    var from = Math.max(0, H - scrollY) + 1, open = 0, over = 0, asked = 0;
    var frame = function (one) { return one === document.documentElement || one === document.body; };
    for (var i = 0; i < 12; i++) for (var j = 0; j < 8; j++) {
      asked++;
      var there = document.elementsFromPoint((i + 0.5) * W / 12, from + (j + 0.5) * (H - from) / 8).filter(function (one) {
        return el.contains(one) || !Array.from(kept.hid.keys()).some(function (hid) { return hid.contains(one); });
      });
      var at = there.findIndex(function (one) { return el.contains(one) || frame(one) || covers(one); });
      if (at >= 0 && !el.contains(there[at]) && !frame(there[at])) continue;
      open++;
      if (at >= 0 && el.contains(there[at]) && there.slice(at).some(function (one) { return !el.contains(one) && !one.contains(el) && !frame(one); })) over++;
    }
    if (events[0]) el.style.setProperty("pointer-events", events[0], events[1]);
    else el.style.removeProperty("pointer-events");
    var stands = function (one) {
      var r = one[0].getBoundingClientRect();
      return r.width > 0 && Math.abs(r.left - one[1]) <= 2 && Math.abs(r.top - one[2]) <= 2;
    };
    return open > asked / 10 && !(over > asked / 2 && (held.length ? held.some(stands) : takes));
  };
  // A pinned ::before or ::after is hidden by a rule of a style sheet of the
  // kit's, as it has no style of its own.
  var pseudo = function (el, which) {
    var style = getComputedStyle(el, which);
    if (style.position !== "fixed" || style.content === "none" || style.display === "none") return;
    var key = which === "::before" ? "before" : "after";
    var mine = kept.places.get(el) || {};
    if (!mine[key]) {
      mine[key] = first ? placeOf(parseFloat(style.left), parseFloat(style.top), W - parseFloat(style.right), H - parseFloat(style.bottom)) : "later";
      kept.places.set(el, mine);
    }
    if (mine[key] === "ground" && Number(style.opacity) > 0) ground = ground || style.backgroundImage !== "none";
    var off = el.hasAttribute("data-easyscreenshotkit-" + key);
    if (shows(mine[key]) === !off) return;
    did++;
    if (off) unmark(el, key);
    else mark(el, key);
  };
  var SIDES = ["top", "right", "bottom", "left"];
  var PLACED = SIDES.concat(["position", "transform"]);
  var sticky = [], pinned = [], attached = [], frames = [], off = [];
  var read = function (scope) {
    scope.querySelectorAll("*").forEach(function (el) {
      if (el.shadowRoot) {
        kept.shadows = true;
        read(el.shadowRoot);
      }
      if (!el.style) return;
      var style = getComputedStyle(el), at = style.position;
      if (at === "sticky") sticky.push(el);
      else if (at === "fixed" && !el.offsetParent) pinned.push({ el: el, r: el.getBoundingClientRect(), seen: seen(el) });
      else if (kept.back.has(el)) pinned.push({ el: el, back: PLACED.some(function (name) { return style[name] !== kept.back.get(el)[name]; }) });
      else {
        if (kept.hid.has(el)) off.push(el);
        if (!kept.was.has(el) && el.offsetWidth > 0 && el.offsetHeight > 0 && seen(el)) kept.was.set(el, PLACED.reduce(function (all, name) { all[name] = at === "static" && SIDES.indexOf(name) >= 0 ? "auto" : style[name]; return all; }, {}));
      }
      if (style.backgroundAttachment.indexOf("fixed") >= 0) attached.push(el);
      if (el === document.documentElement || el === document.body || (el.offsetWidth >= W * 0.9 && el.offsetHeight >= H * 0.9)) frames.push(el);
    });
  };
  read(document);
  var putBack = function (el) {
    var was = kept.back.get(el);
    PLACED.forEach(function (name) { put(el, name, was[name]); });
    did++;
    if (el.hasAttribute("data-easyscreenshotkit-back")) return;
    mark(el, "back", String(kept.back.size));
    kept.sheet.insertRule('[data-easyscreenshotkit-back="' + kept.back.size + '"]:not(#a#a#a) {' + PLACED.map(function (name) { return name + ":" + was[name] + " !important"; }).join(";") + "}");
  };
  // Whether words of its section go by over a sticky box as large as the screen: at more
  // than one point in four something that scrolls lies over it, and nothing that covers it.
  var under = function (el) {
    var r = el.getBoundingClientRect(), top = Math.max(0, r.top), high = Math.min(H, r.bottom) - top, over = 0;
    if (r.width < W * 0.98 || r.height < H * 0.9 || high < 2) return false;
    var aside = function (one) {
      for (; one; one = one.parentElement) if (/^(sticky|fixed)$/.test(getComputedStyle(one).position)) return true;
      return false;
    };
    for (var i = 0; i < 6; i++) for (var j = 0; j < 6; j++) {
      var there = document.elementsFromPoint((i + 0.5) * W / 6, top + (j + 0.5) * high / 6);
      var before = there.slice(0, Math.max(0, there.findIndex(function (one) { return el.contains(one); })));
      if (before.some(function (one) { return !aside(one); }) && !before.some(covers)) over++;
    }
    return over > 9;
  };
  sticky = sticky.filter(function (el) {
    if (!under(el)) return true;
    ground = ground || drawn(el);
    return false;
  });
  sticky.forEach(function (el) {
    SIDES.forEach(function (side) { put(el, side, "auto"); });
    put(el, "position", "relative");
  });
  attached.forEach(function (el) { put(el, "background-attachment", "scroll"); });
  did += sticky.length + attached.length;
  // No longer pinned, it is in its own place again.
  off.forEach(function (el) {
    if (!/^(later|ground)$/.test((kept.places.get(el) || {}).box)) return;
    kept.show(el);
    did++;
  });
  pinned.forEach(function (one) {
    var el = one.el, r = one.r;
    if (!r) return one.back && putBack(el);
    if (!kept.places.has(el) && kept.was.has(el)) {
      kept.back.set(el, kept.was.get(el));
      return putBack(el);
    }
    if (!kept.places.has(el)) kept.places.set(el, {});
    var mine = kept.places.get(el);
    if (!mine.box) mine.box = first && one.seen ? placeOf(r.left, r.top, r.right, r.bottom) : "later";
    if (mine.box === "ground" && first) mine.held = heldIn(el);
    if (mine.box === "later" && last && placeOf(r.left, r.top, r.right, r.bottom) === "foot" && (r.height > H * 0.25 || el.matches("footer, [role=contentinfo]") || el.querySelector("footer, [role=contentinfo]"))) mine.box = "foot";
    // One much higher than the screen is the page itself, which stands still for a stretch.
    if (!shows(mine.box) || (mine.box === "ground" && !first && r.height <= H * 1.5 && !through(el, mine.held || []))) {
      if (one.seen) did++;
      return hide(el);
    }
    if (kept.hid.has(el)) {
      kept.show(el);
      did++;
    }
    if (mine.box === "ground" && !ground && seen(el)) ground = drawn(el);
  });
  frames.forEach(function (el) {
    pseudo(el, "::before");
    pseudo(el, "::after");
  });
  // These changes are ours, not the page's.
  kept.observer.takeRecords();
  kept.touched = false;
  kept.last = last;
  kept.ground = ground;
  return { ground: ground, did: did };
})`;

// What moves by itself and lies across the row y of the screen, where the
// next screen is joined, is held for the captures: a video that plays stays
// at the picture it shows, once it has played for a second, and an animation
// without an end where it is. Both go on once the page is done. Tells how
// many are held.
const HOLD = `(async function (y) {
  var kept = window.__easyscreenshotkit;
  if (!kept) return 0;
  var across = function (el) {
    var r = el.getBoundingClientRect();
    return r.width > 1 && r.right > 0 && r.left < innerWidth && r.top < y - 1 && r.bottom > y + 1;
  };
  var videos = [];
  var visit = function (scope) {
    scope.querySelectorAll("*").forEach(function (el) {
      if (el.shadowRoot) visit(el.shadowRoot);
      if (el.tagName === "VIDEO" && !kept.held.has(el) && !el.paused && !el.ended && el.readyState >= 2 && across(el)) videos.push(el);
    });
  };
  visit(document);
  for (var until = performance.now() + 1000; performance.now() < until && videos.some(function (video) { return video.currentTime < 1 && !video.ended; }); ) await new Promise(function (done) { setTimeout(done, 50); });
  videos.forEach(function (video) {
    kept.held.set(video, video.playbackRate);
    video.playbackRate = 0;
  });
  var count = videos.length;
  document.getAnimations().forEach(function (animation) {
    var target = animation.effect && animation.effect.target;
    if (animation.playState !== "running" || kept.held.has(animation) || !target || !target.getBoundingClientRect || animation.effect.getComputedTiming().endTime !== Infinity || !across(target)) return;
    kept.held.set(animation, 0);
    animation.pause();
    count++;
  });
  return count;
})`;
// How far what stood in the lower half of the screen as the last picture was
// taken has moved up in the page since, in CSS px. Told by where the page lays
// it out, which no transform that moves with the scroll changes, and only where
// most of it moved alike. What moves in a box that stays as high as it was, as the
// lines of a live list, the messages of a chat, or the words of a hero a script moves
// by their top, is no move of the page: the outermost such box of a screen and a half
// at most tells that, and a stretch of the page was cut out where each told for itself.
// A wrapper as high as the screen that the whole page hangs out of holds nothing.
// With mind, asked right after a picture, it keeps what
// stands there now for the next time, and tells where the page's words are others
// than at an earlier picture, as [top, bottom] in px of the page, which has moved
// up by moved: a quote and the
// name under it, or one of them, change together, and where the screen ended in
// the white between them, one person's words stood over the name of another.
const MOVED = `(function (mind, W, H, moved) {
  var kept = window.__easyscreenshotkit;
  if (!kept) return mind ? { by: 0, others: [] } : 0;
  var laid = function (el) {
    var y = el.offsetTop, last = el;
    for (var up = el.offsetParent; up; up = up.offsetParent) {
      y += up.offsetTop + up.clientTop;
      last = up;
    }
    return last === document.body || last === document.documentElement ? y : NaN;
  };
  var by = [], far = new Map();
  kept.near.forEach(function (one) {
    var now = one[0].isConnected ? laid(one[0]) : NaN, high = one[0].offsetHeight;
    far.set(one[0], Math.abs(high - one[2]) <= 1 ? one[1] - now : NaN);
    one[1] = now;
    one[2] = high;
  });
  kept.near.forEach(function (one) {
    if (!one[3]) return;
    var move = NaN;
    for (var el = one[0]; el; el = el.parentElement) if (far.has(el) && !isNaN(far.get(el))) move = far.get(el);
    if (!isNaN(move)) by.push(move);
  });
  by.sort(function (a, b) { return a - b; });
  var middle = by[by.length >> 1] || 0;
  if (Math.abs(middle) <= 1 || by.filter(function (one) { return Math.abs(one - middle) <= 1; }).length < by.length * 0.6) middle = 0;
  if (!mind) return middle;
  moved += middle;
  var there = new Map();
  for (var i = 0; i < 5; i++) for (var j = 0; j < 6; j++) {
    var at = document.elementsFromPoint((i + 0.5) * W / 5, H * (0.45 + 0.09 * j)).find(function (el) { return el.offsetTop !== undefined && el !== document.body && el !== document.documentElement && laid(el) === laid(el); });
    if (!at) continue;
    there.set(at, true);
    for (var up = at.parentElement; up && up !== document.body; up = up.parentElement) {
      if (!there.has(up) && up.offsetHeight <= H * 1.5 && !isNaN(laid(up)) && (getComputedStyle(up).overflowY !== "visible" || up.scrollHeight <= up.clientHeight * 1.5)) there.set(up, false);
    }
  }
  kept.near = Array.from(there, function (one) { return [one[0], laid(one[0]), one[0].offsetHeight, one[1]]; });
  var says = function (el) {
    if (!el.isConnected || (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) return "";
    return Array.from(el.childNodes, function (node) { return node.nodeType === 3 ? node.data : ""; }).join(" ").trim();
  };
  var others = [];
  kept.said.forEach(function (was, el) {
    var now = says(el);
    if (now !== was[0]) others.push([was[1], was[2]]);
    if (now && was[2] > scrollY + moved - 2 * H) was[0] = now;
    else kept.said.delete(el);
  });
  // From the middle of this screen to a third of one below it.
  var words = document.createTreeWalker(document.body || document.documentElement, 4);
  for (var node = words.nextNode(); node && kept.said.size < 2000; node = words.nextNode()) {
    var el = node.parentElement;
    if (!el || kept.said.has(el) || !node.data.trim() || el.offsetTop === undefined) continue;
    var r = el.getBoundingClientRect();
    if (!(r.height > 0) || r.bottom < H * 0.5 || r.top > H * 1.35) continue;
    var y = laid(el), text = y === y && says(el);
    if (text) kept.said.set(el, [text, y + moved, y + moved + el.offsetHeight]);
  }
  others.sort(function (a, b) { return a[0] - b[0]; });
  return { by: middle, others: others.reduce(function (all, one) {
    var last = all[all.length - 1];
    if (last && one[0] <= last[1] + H * 0.15) last[1] = Math.max(last[1], one[1]);
    else all.push(one);
    return all;
  }, []).slice(0, 200) };
})`;
// Scrolls the page to a place and, with hear, waits until it has heard of that, a second
// at most: on a slow computer the browser tells it some frames later, and a page held
// deaf too early showed what belongs to another place. Tells how many elements it has.
const SCROLL_TO = `(function (y, hear) {
  return new Promise(function (done) {
    var was = scrollY, count = 0;
    var heard = function (event) {
      if (event && event.target !== document) return;
      removeEventListener("scroll", heard, true);
      done(count);
    };
    if (hear) addEventListener("scroll", heard, true);
    window.scrollTo({ top: y, left: 0, behavior: "instant" });
    count = document.getElementsByTagName("*").length;
    if (!hear || Math.abs(scrollY - was) < 1) heard();
    else setTimeout(heard, 1000);
  });
})`;
const DEAF = `(function (deaf) {
  if (window.__easyscreenshotkit) window.__easyscreenshotkit.deaf = deaf;
})`;
const PUT_BACK = `(function () {
  var kept = window.__easyscreenshotkit;
  window.__easyscreenshotkit = null;
  if (kept) {
    kept.observer.disconnect();
    ["scroll", "scrollend"].forEach(function (type) { removeEventListener(type, kept.hush, true); });
    kept.held.forEach(function (rate, one) {
      if (one.tagName) one.playbackRate = rate;
      else one.play();
    });
    Array.from(kept.hid.keys()).forEach(kept.show);
    if (kept.sheet) {
      kept.roots.forEach(function (root) { root.adoptedStyleSheets = root.adoptedStyleSheets.filter(function (sheet) { return sheet !== kept.sheet; }); });
      kept.marked.forEach(function (el) { ["before", "after", "off", "back"].forEach(function (key) { el.removeAttribute("data-easyscreenshotkit-" + key); }); });
    }
    for (var i = kept.undo.length - 1; i >= 0; i--) {
      var u = kept.undo[i];
      if (u[2]) u[0].style.setProperty(u[1], u[2], u[3]);
      else u[0].style.removeProperty(u[1]);
    }
  }
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
})()`;

// Gives whether the page was not watched yet: whether it is another document than before.
function watch(cdp) {
  return evaluateOwn(cdp, { expression: WATCH, returnByValue: true }, 10_000).then(({ result } = {}) => Boolean(result && result.value === true), () => false);
}

// Each screen waits up to 3 s for its own videos, pictures and changes, out
// of the time the run has left. A whole page's first screen is taken whole,
// as the page stands at its top: a hero that fades as the page scrolls came
// out half faded when taken partly from the next screen. The later screens
// overlap by a quarter, each giving its top three quarters: scroll-reveal
// libraries show a block only once its top is well inside the screen and
// hide it again when it is not, and joined edge to edge a block starting in
// a screen's bottom band came out with its top missing.
//
// Two screens are taken a second or two apart, and what moved meanwhile was
// torn where they were joined: a demo played in HTML showed one of its views
// above the row and the next one below it. So each later screen begins
// JOIN_MARGIN of a screen above the row it is joined at, the rows both have
// are compared (see sharedRows() in png.js), and the join goes to the
// nearest row nothing that moved lies across (see joinRow()). Where there is
// none, the page is scrolled back up, LOOK_BACK of a screen below the top of
// the one before, to find where the thing begins, and the next screen is
// taken from there and has it whole. A page where that finds nothing three
// times moves all over, and is joined as it comes. What a page lies on while
// it scrolls (see SET_ASIDE) is at another place in each screen: there one
// screen goes over into the next within JOIN_SOFT of a screen.
//
// A page can move what is on it up or down as it is scrolled: a header leaves
// its place as a script pins it, a banner folds, a part above loads late.
// Taken at the place the page was to be scrolled to, the next screen lacked
// that many px of it, or had them twice. So each screen is taken, and counted,
// where the page stood at its first one (see MOVED).
//
// What changes its words by itself counts as what moves, whatever rows the two
// screens share (see MOVED too). Under a faint grain pinned over the page every
// row differs by little, and what moves by more: the two go over into one
// another where nothing but the grain does, and such a page gets LOOKS_MOST looks
// higher up in all. Under a ground that is another in most rows there is no such
// place, and the two go over as they come.
//
// And a page can scroll itself: to the nearest section once nobody scrolls, or
// to a slide on a timer. One that stands elsewhere right before its picture is
// scrolled back. It hears of that once, for what it shows by its scroll to be that
// of this place; from then on its listeners hear of no scroll until the picture is
// taken, as a script that does would move it on again, or pin once more what is set
// aside, and where a timer it had set still moves it, it is brought back. One that
// goes on all the same, as with a loop of its own that sets its place at each frame,
// or that has moved on by the picture's end, has its scripts stopped. That ends such
// a loop for good: a page whose sections a loop shows while they are on the screen
// was empty from its second screen on when its scripts were stopped at once, so only
// a page nothing else holds is held so. Each holds for the screens that follow too.
// A page that still goes on by less than SCROLLS_LEAST of a screen scrolls no
// further, and no page gets more than SCREENS_MOST times the screens its height
// needs.
const SCREEN_WAIT_MS = 3_000;
const PAGE_SCREEN_STEP = 0.75;
const JOIN_MARGIN = 0.035;
const JOIN_SOFT = 0.14;
const LOOK_BACK = 0.25;
const LOOKS_MOST = 3;
const SCROLLS_LEAST = 0.15;
const SCREENS_MOST = 3;
// A page that goes on below its picture is cut in a gap at least this high, in CSS
// px: the lines of a paragraph stand closer.
const GAP_LEAST = 16;
// How far apart two pixels are that are not the same to the eye, and how far
// on a page that lies on such a ground, whose soft colours end in an edge
// that is seen where they are off by little.
const SLACK = 12;
const SLACK_GROUND = 2;

// The whole page down to maxHeight CSS px, at the given capture scale.
// Returns {png, height (CSS px shown), truncated, cut}. cut says why a page
// that was cut stops where it does, for its note (see captureNote() in
// shots.js): {why: "time"} where less than 25 s of the run were left for
// its later screens, beside what keepMs keeps of it, or a later screen's call
// got no answer in a time the run's own made shorter than it asked for (cut,
// see call() in chrome.js),
// {why: "failed", words} where a later screen failed otherwise, in that
// failure's words, or the page scrolled no further, and {why: "limit"} where
// every screen was taken and the page goes on past maxHeight; null for a page
// taken whole. A page cut for
// time was told as one cut, with no word of time, and one whose call the
// run's time cut as the browser's failure, "Page.captureScreenshot timed
// out". A first screen that fails throws. The page must have been walked
// and watched.
//
// keepMs: what of the run's time the page's other windows still need, which its whole
// page leaves them. One that takes a minute for each screen, as on a page whose own script
// keeps it busy, took all there was, and the phone's first screen was left out for it: while
// others wait, no screen is begun that would take longer than what is left.
async function capturePage(cdp, { scale = 1, maxHeight = 15_000, keepMs = 0 } = {}) {
  const m = await showWidth(cdp, await metrics(cdp));
  // Where the page ends, and the picture, in px of the page as it stood at its
  // first screen, and how far what is on the screen has moved up since.
  let whole = m.height;
  let height = Math.min(whole, maxHeight);
  let moved = 0;
  let elements = 0;
  // How a page that scrolls itself is held for its pictures: 0, not at all; 1, its
  // listeners hear of no scroll; 2, its scripts are stopped. And whether it pins something
  // anew again and again, as a page full of confetti does, or loads itself anew so, and is
  // taken as it comes.
  let held = 0;
  let restless = false;
  const view = m.viewportHeight;
  const part = (share) => Math.max(1, Math.round(view * share));
  const step = part(PAGE_SCREEN_STEP);
  const margin = part(JOIN_MARGIN);
  const shots = [];
  // Where words are others than at an earlier picture, and since which one.
  const others = [];
  let cut = null;
  let taken = 0;
  let looks = 0;
  const started = Date.now();
  const evaluate = (expression) => evaluateOwn(cdp, { expression, returnByValue: true, awaitPromise: true }, 10_000);
  const valueOf = ({ result } = {}) => result && result.value;
  // How many screens are still to come from one that begins at top.
  const toCome = (top) => Math.max(1, Math.ceil((height - top - view) / step) + 1);
  // What of the run's time is this picture's, and how long each screen has taken so far.
  const spare = () => timeLeft() - keepMs;
  const each = () => (Date.now() - started) / Math.max(1, taken);
  const to = (y, hear = false) => evaluate(`${SCROLL_TO}(${Math.max(0, y - moved)}, ${hear})`);
  // Where the page stands, and the part of it the screen shows, with how far what is on it
  // has moved since the last answer added to moved. All of it is of one state of the page:
  // a header its script pins a moment after the scroll, and the kit puts back, flips
  // between two questions, and a stretch as high as the header was gone from the picture.
  const stands = async () => {
    let now = await metrics(cdp);
    let by = 0;
    for (let tries = 0; tries < 4; tries++) {
      const were = now;
      const more = Number(valueOf(await evaluate(`${MOVED}(false)`))) || 0;
      by += more;
      moved += more;
      now = await metrics(cdp);
      if (now.height === were.height && now.scrollY === were.scrollY) break;
    }
    const top = Math.max(0, Math.min(now.scrollY, Math.max(0, now.height - view)));
    return { now, top, tall: Math.min(view, now.height - top), by };
  };
  // Watches the page, and looks at one that has loaded itself anew since, as a page of live
  // scores does, from its top first, as the first screen was. Gives whether it had.
  const watched = async () => {
    if (!(await watch(cdp)) || !shots.length) return false;
    moved = 0;
    await to(0, true);
    await sleep(STEP_PAUSE_MS);
    await evaluate(`${SET_ASIDE}(true, false, ${m.width}, ${view}, false)`);
    await evaluate(`${MOVED}(true, ${m.width}, ${view}, 0)`);
    return true;
  };
  // Whether a screen from y on is the last one, by where the page ends now:
  // parts measured only once they are near move its end. A list that goes on as
  // its end comes near has none, and is taken as long as it was.
  const endsAt = ({ now }, count, y) => {
    const end = now.height + moved;
    whole = end > m.height + view && count > elements * 1.05 + 20 ? m.height : end;
    height = Math.min(whole, maxHeight);
    return y + view >= height;
  };
  const take = async (y) => {
    const first = !shots.length;
    let last = false;
    let ground = false;
    let at;
    // Sets aside what the page pins, and tells whether it had to (did), and whether it is
    // another document by now (gone). again: only where the page has changed since the last time.
    const aside = async (ends, again) => {
      const { ground: drawn, did, gone } = valueOf(await evaluate(`${SET_ASIDE}(${first}, ${ends && whole <= maxHeight}, ${m.width}, ${view}, ${again})`)) || {};
      ground = drawn === true;
      return { did: did > 0, gone: gone === true };
    };
    await watched();
    for (let round = 0; round < 3; round++) {
      const were = moved;
      const count = Number(valueOf(await to(y, true))) || 0;
      if (first) elements = count;
      // Scroll handlers swap headers, lazy pictures get their address and
      // fade-ins start.
      await sleep(STEP_PAUSE_MS);
      const guess = endsAt(await stands(), count, y);
      await aside(guess, false);
      at = await stands();
      last = endsAt(at, count, y);
      if (moved === were && last === guess) break;
    }
    resetPictureWait(cdp, Math.min(SCREEN_WAIT_MS, Math.max(0, (spare() - 30_000) / toCome(at.top + moved) - 1_000)));
    if (!last) {
      await waitForPictures(cdp, { x: 0, y: at.top, width: m.width, height: at.tall });
      // Held, a video shows the picture it stopped at on the next frame.
      if (valueOf(await evaluate(`${HOLD}(${first ? view - 1 : step + margin})`)) > 0) await sleep(100);
    }
    const off = () => Math.abs(at.top - Math.max(0, Math.min(y - moved, at.now.height - view))) > 1;
    let shot;
    let top;
    for (let tries = 0; tries < 4; tries++) {
      if (await watched()) {
        await to(y, true);
        await sleep(STEP_PAUSE_MS);
      }
      await aside(last, true);
      at = await stands();
      if (off()) held = Math.max(held, 1);
      const hold = held;
      // Whether the page stood still for the picture, whether it scrolled itself, and what
      // its script did meanwhile.
      let [still, own, meanwhile] = [false, true, {}];
      try {
        // Heard once, for what it shows by its scroll to be that of this place.
        if (hold === 1 && off()) await to(y, true);
        if (hold) await evaluate(`${DEAF}(true)`);
        if (hold > 1) await cdp.send("Emulation.setScriptExecutionDisabled", { value: true });
        // A turn under way can still move it, and a timer it set as it heard.
        for (let turns = 0; off() && turns < 5; turns++) {
          await to(y);
          await sleep(hold > 1 ? 40 : STEP_PAUSE_MS);
          await aside(last, true);
          at = await stands();
        }
        if (hold > 1 || !off()) {
          top = at.top + moved;
          shot = await capture(cdp, 0, at.top, m.width, at.tall, scale, false);
          // What its script pinned meanwhile can be in the picture.
          meanwhile = await aside(last, true);
          const since = await stands();
          still = !since.by && Math.abs(since.top - at.top) <= 1;
          // Where what is on it moved alone, as by a part above that changed its height, the
          // picture is taken again, and nothing is held for it.
          own = Math.min(Math.abs(since.top - at.top), Math.abs(since.top + since.by - at.top)) > 1;
        }
      } finally {
        if (hold > 1) await cdp.send("Emulation.setScriptExecutionDisabled", { value: false }).catch(() => {});
        if (hold) await evaluate(`${DEAF}(false)`).catch(() => {});
      }
      const { did: pinned, gone } = meanwhile;
      if ((still || gone) && (!(pinned || gone) || restless)) break;
      if (!gone && own) held = Math.min(2, hold + 1);
      else if (pinned) held = Math.max(hold, 1);
      restless = restless || ((pinned || gone) && tries > 1);
    }
    taken++;
    const said = valueOf(await evaluate(`${MOVED}(true, ${m.width}, ${view}, ${moved})`)) || { by: 0, others: [] };
    moved += said.by;
    for (const [from, to] of said.others) others.push({ taken, top: from, bottom: to });
    return { top, ground, taken, png: Buffer.from(shot.data || "", "base64") };
  };
  // The row a screen is joined to the one before it at, as joinScreens()
  // takes it, or null where what moved lies across all of them. want: the row
  // wanted, in CSS px of the page. anyhow: where there is none too.
  const joinOf = async (before, shot, want, { drawn = 0, anyhow = false } = {}) => {
    const ground = before.ground && shot.ground;
    const shared = async (slack) => {
      const rows = await sharedRows(before, shot, m.width, slack);
      for (const { taken: at, top, bottom } of others) {
        if (at <= before.taken || at > shot.taken) continue;
        const [from, to] = [Math.floor((top - shot.top) * rows.ratio), Math.ceil((bottom - shot.top) * rows.ratio)].map((y) => Math.max(0, y));
        rows.differs.fill(1, from, to);
        rows.blank.fill(0, from, to);
      }
      return rows;
    };
    const rows = await shared(ground ? SLACK_GROUND : SLACK);
    const start = Math.round(shot.top * rows.ratio);
    const px = (css) => Math.max(1, Math.round(css * rows.ratio));
    const wanted = Math.max(0, Math.min(rows.differs.length, Math.round(want * rows.ratio) - start));
    const at = joinRow(rows, wanted, { least: px(margin / 8), drawn: drawn && px(drawn), edge: px(margin) });
    if (at >= 0) return { row: start + at, at: shot.top + at / rows.ratio };
    if (!ground) return anyhow ? { row: start + wanted } : null;
    // From the row wanted on, or ending there for the first screen, whose
    // rows end with it.
    const most = Math.min(rows.differs.length, px(part(JOIN_SOFT)));
    const soft = anyhow ? { from: Math.min(wanted, rows.differs.length - most), over: most } : stillRows((await shared(SLACK)).differs, wanted, { least: px(part(JOIN_SOFT) / 4), most });
    return soft && { row: start + soft.from, over: soft.over, at: shot.top + soft.from / rows.ratio };
  };
  const join = async (before, shot) => {
    const late = shots.length === 1;
    const want = late ? before.top + view : before.top + step + margin;
    const found = await joinOf(before, shot, want);
    if (found) return Object.assign(shot, found);
    const up = before.top + part(LOOK_BACK);
    if (looks < LOOKS_MOST && up < shot.top && spare() - 30_000 > (toCome(before.top) + 2) * each()) {
      const ground = before.ground && shot.ground;
      if (ground) looks++;
      try {
        // A first screen that fades as the page scrolls is no thing that
        // moves: something above it has to be the same in both.
        const higher = await take(up);
        const still = ground ? (await sharedRows(before, higher, m.width, SLACK)).differs : null;
        const other = Boolean(still) && still.reduce((sum, one) => sum + one, 0) > still.length * (2 / 3);
        if (other) looks = LOOKS_MOST;
        const place = other ? null : await joinOf(before, higher, want, { drawn: late ? part(0.02) : 0 });
        if (place) {
          const top = Math.floor(place.at) - margin;
          if (top - higher.top < view / 10) return Object.assign(higher, place);
          const all = await take(top);
          const there = await joinOf(before, all, place.at);
          // A drawing that turns with the scroll is the same in the look higher up, and another
          // on this screen: the look has it whole, and the next screen goes on from there.
          if (!there && !ground) {
            looks++;
            return Object.assign(higher, place);
          }
          // A soft ground is the same to the eye in a look higher up, and another on a
          // whole screen further down: there the two go over where they did.
          return Object.assign(all, there || { row: place.row, over: place.over });
        }
      } catch (err) {
        if (err.moved || (cdp.closed && cdp.closed())) throw err;
      }
      if (!ground) looks++;
    }
    return Object.assign(shot, await joinOf(before, shot, want, { anyhow: true }));
  };
  await clearHover(cdp, m.width, view);
  try {
    await watch(cdp);
    for (let y = 0; ; ) {
      const before = shots.at(-1);
      if (before && spare() < (keepMs ? Math.max(25_000, 1.5 * each()) : 25_000)) {
        cut = { why: "time" };
        break;
      }
      if (shots.length > SCREENS_MOST * Math.ceil(height / step) + 2) {
        cut = { why: "failed", words: "the page scrolls only a little at a time" };
        break;
      }
      try {
        const shot = await take(y);
        if (before && shot.top + view < height && shot.top < before.top + view * SCROLLS_LEAST) {
          cut = { why: "failed", words: "the page scrolls no further" };
          break;
        }
        shots.push(before ? await join(before, shot) : shot);
        if (before) before.plain = null;
      } catch (err) {
        // A page too busy to answer partway down keeps the screens taken so
        // far, and says it was cut, and by what. A tab that crashed, or a
        // browser that ended, answers nothing more: that window is lost, not
        // cut. Nor is a page that moved on to another document as a screen
        // was captured (moved, see screenshot() in chrome.js) cut there: the
        // screens before were of the document before, and the visit takes
        // the page anew (see visit() in shots.js).
        if (!shots.length || err.moved || (cdp.closed && cdp.closed())) throw err;
        cut = err.cut ? { why: "time" } : { why: "failed", words: err.reason || err.message };
        break;
      }
      const shot = shots.at(-1);
      if (shot.top + view >= height || (before && shot.top <= before.top)) break;
      y = Math.min(height - view, before ? shot.top + step : view - part(shot.ground ? JOIN_SOFT : JOIN_MARGIN));
    }
  } finally {
    await evaluate(PUT_BACK).catch(() => {});
    await sleep(300);
  }
  // Every page has a first screen (metrics() gives a height of 1 at least),
  // which is taken or throws, so shots holds one here.
  if (!cut && whole > maxHeight) cut = { why: "limit" };
  const end = cut && shots.length > 1 ? await gapIn(shots.at(-1), m.width, { to: height, least: GAP_LEAST }) : null;
  const joined = await joinScreens(shots, m.width, end || height);
  return { png: joined.png, height: joined.height, truncated: Boolean(cut), cut };
}

module.exports = {
  hidden,
  AROUND,
  SIGN_IN,
  OF_THE_PAGE,
  SNAPSHOT_MOST,
  metrics,
  scrollTo,
  walk,
  MAP_CLASSES,
  openShare,
  isOneDrawing,
  showsContent,
  waitForContent,
  settle,
  watchRequests,
  watchFiles,
  KEPT_FILES,
  FILE_URL_KEPT,
  SEEN_FILES,
  networkQuiet,
  quietNetwork,
  showsLoadingSign,
  looksEmpty,
  waitForDrawn,
  SCENE_MS,
  waitForScene,
  waitForFonts,
  clearHover,
  resetPictureWait,
  waitForPictures,
  capture,
  captureScreen,
  watch,
  capturePage,
};
