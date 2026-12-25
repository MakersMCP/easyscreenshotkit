"use strict";

// What floats over a page and is not the page: cookie and consent banners,
// chat bubbles, promo boxes, "back to top" buttons, modal backdrops. They
// are hidden for the capture, never clicked: pressing "Accept" would give
// consent on the user's behalf, and hiding gives the same picture. Every
// script here runs in easyscreenshotkit's own world in the page, out of the
// reach of the page's scripts (see OWN_WORLD in chrome.js).

const { sleep } = require("./time");
const { SIGN_IN, SNAPSHOT_MOST } = require("./page");
const { evaluateOwn, callOwn, resolveOwn, OWN_MOST } = require("./chrome");

// The consent and chat tools seen most, by the ids and classes that are
// theirs alone. The rule below catches what is fixed over the page; these
// catch what it misses: a cookie bar at the very top that looks like a menu
// and does not say what it is, a sticky or in-flow banner, a frame.
const KNOWN = [
  // Consent banners
  "#onetrust-consent-sdk", "#onetrust-banner-sdk", ".onetrust-pc-dark-filter",
  "#CybotCookiebotDialog", "#CybotCookiebotDialogBodyUnderlay",
  "#didomi-host", "#didomi-notice",
  "#usercentrics-root", "#usercentrics-cmp-ui",
  ".qc-cmp2-container", "#qc-cmp2-container",
  "#truste-consent-track", "#consent_blackbar", ".truste_overlay", ".truste_box_overlay",
  ".osano-cm-window", ".osano-cm-dialog",
  ".cky-consent-container", ".cky-overlay", "#cookie-law-info-bar",
  "#iubenda-cs-banner",
  "#cmplz-cookiebanner-container", ".cmplz-cookiebanner",
  "#axeptio_overlay", ".axeptio_mount",
  "div[id^='sp_message_container']",
  "#shopify-pc__banner",
  "#BorlabsCookieBox",
  "#cookiescript_injected",
  "#lanyard_root",
  "#cookie-notice",
  "#moove_gdpr_cookie_info_bar",
  "#ccc", "#ccc-overlay",
  "#cmpbox", "#cmpbox2",
  ".fc-consent-root",
  ".cookiefirst-root",
  "#coiOverlay",
  ".klaro .cookie-notice", ".klaro .cookie-modal",
  // Chat bubbles and their windows
  "#intercom-container", ".intercom-lightweight-app", "#intercom-frame", "iframe[name='intercom-launcher-frame']",
  "#crisp-chatbox", ".crisp-client",
  "#drift-widget-container", "#drift-frame-controller", "#drift-frame-chat",
  "#hubspot-messages-iframe-container",
  "iframe#launcher", "#webWidget", "iframe[title='Button to launch messaging window']", "iframe[title='Messaging window']",
  "iframe[title='chat widget']",
  "#chat-widget-container",
  "#tidio-chat",
  "#fc_frame", "#freshworks-container",
  "#gorgias-chat-container",
  "#beacon-container", ".BeaconFabButtonFrame",
  ".woot-widget-holder", ".woot--bubble-holder",
  "#olark-wrapper",
  "#front-chat-container",
  "#smartsupp-widget-container",
  "jdiv", "#jivo-iframe-container",
  ".fb_dialog", ".fb-customerchat",
  // The reCAPTCHA badge in the corner
  ".grecaptcha-badge",
];

// Hides every element the selectors match, with a rule for ones that come
// later and inline for ones the page styled inline. Each selector is a rule
// of its own, added to the style sheet with insertRule, never joined to the
// others as text: joined, a comment or a quote one selector opened ran on
// into the next, and the text between them became rules of their own, one
// that had the page ask an address the run does not open for a picture of
// every element. A selector the browser cannot read is not used and is
// named in bad. One it reads is its own display:none rule: querySelectorAll
// throws on a selector that CSS reads with a block, a ; or an at-rule at
// its top level; inside :is() or :where(), whose list forgives what the
// browser does not read, the browser drops such a part, so the selector is
// read without it; and insertRule takes the text as one rule or throws.
// Before any work steps.js hideProblem refuses what plainly could reach
// past a rule, a comment, a quote or a bracket left open, a brace, a
// semicolon or an @ outside quotes; a selector it passes that CSS reads
// otherwise, as one whose quote stands inside url(, where CSS opens no
// string, is one querySelectorAll throws on, or one whose :is() drops that
// part. Returns how many elements were showing, and how many of those
// showed a loading sign (signIn, see page.js).
const HIDE_SELECTORS = `(function (selectors, signIn) {
  var style = document.getElementById("easyscreenshotkit-hide");
  if (!style) {
    style = document.createElement("style");
    style.id = "easyscreenshotkit-hide";
  }
  // Emptied, then put in the page, so it has a sheet to add rules to. A
  // page whose policy takes no style element of the kit's (CSP style-src)
  // gives it none: its elements are hidden inline only, as before.
  style.textContent = "";
  (document.head || document.documentElement).appendChild(style);
  var sheet = style.sheet || null;
  var bad = [], hidden = 0, signs = 0, big = false;
  selectors.forEach(function (selector) {
    var found;
    try {
      found = document.querySelectorAll(selector);
    } catch (e) {
      bad.push(selector);
      return;
    }
    // Measured before its rule hides them.
    var shown = [], showing = 0, signing = 0, large = false;
    found.forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        showing++;
        if (signIn(el)) signing++;
        if (r.width * r.height >= 0.5 * innerWidth * innerHeight) large = true;
      }
      shown.push(el);
    });
    if (sheet) {
      try {
        sheet.insertRule(selector + "{display:none!important}", sheet.cssRules.length);
      } catch (e) {
        bad.push(selector);
        return;
      }
    }
    hidden += showing;
    signs += signing;
    if (large) big = true;
    shown.forEach(function (el) {
      el.style.setProperty("display", "none", "important");
    });
  });
  return { hidden: hidden, signs: signs, bad: bad, big: big };
})`;

// What HIDE_SELECTORS handed back, held here to what it gives in the page:
// two counts, the selectors it was given that the browser could not read,
// and a boolean. Those selectors go into the notes.
function heldHidden(value, selectors) {
  const read = value && typeof value === "object" ? value : {};
  const count = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
  const given = new Set(selectors);
  const bad = Array.isArray(read.bad) ? read.bad.slice(0, selectors.length).filter((selector) => typeof selector === "string" && given.has(selector)) : [];
  return { hidden: count(read.hidden), signs: count(read.signs), bad, big: read.big === true };
}

// Floating overlays repeat over the content in every capture: a promo box, a
// chat bubble, a cookie bar, a modal backdrop. Each position:fixed element is
// one except the page's own: its chrome, a short bar on the top edge
// (navigation) and a tall, narrow bar on the left or right edge (an app's
// sidebar), and what overlaysOf() tells as its own below.
function isPageChrome([x, y, width, height], viewportWidth, viewportHeight) {
  const topBar = y <= 20 && height <= viewportHeight * 0.3;
  const sideBar =
    height >= viewportHeight * 0.5 &&
    width <= viewportWidth * 0.35 &&
    (x <= 2 || x + width >= viewportWidth - 2);
  return topBar || sideBar;
}

// What the nearest of an element and those above it says, by what own says
// of each one (something truthy), asked once per element: a page can nest its
// elements as deep as it likes, and a walk up from each of them would then
// hold the one thread that answers Ctrl-C and the run's own time limit.
function nearest(parents, own) {
  const known = new Map();
  return (start) => {
    const passed = [];
    let said;
    for (let at = start; at >= 0; at = parents[at]) {
      if (known.has(at)) {
        said = known.get(at);
        break;
      }
      passed.push(at);
      said = own(at);
      if (said) break;
    }
    for (const at of passed) known.set(at, said);
    return said;
  };
}

// What a snapshot's elements are to have of their styles for overlaysOf.
const OVERLAY_STYLES = ["position", "z-index", "opacity", "background-color", "background-image"];
const DRAWN = new Set(["#text", "IMG", "svg", "VIDEO", "CANVAS"]);
const OWN_BARS = new Set(["HEADER", "NAV", "FOOTER"]);
// How many of the page's words and pictures a box that fills the screen can lie
// over and still be the page itself: a loader left under it.
const A_FEW = 1;
// A pinned box that begins in this part of the screen, from its top, can be a
// piece of the page's header, or a side of it. A chat bubble and a cookie bar
// stand lower.
const TOP_PART = 0.15;
// How many pieces of a pinned box are held against what lies under it, one by
// one, and how many such looks one page gets: a page can have any number.
// Of the boxes told by what they paint over, the first BOXES_MOST are.
const PIECES_MOST = 500;
const LOOKS_MOST = 20_000_000;
const BOXES_MOST = 500;

// How much of what is under it a ground hides, from 0 to 1: a wall that dims
// the page has one of half a colour.
function solidity(color, image) {
  if (/url\(/.test(image)) return 1;
  const alphaOf = (text) => {
    const alpha = /^rgba\((?:[^,]+,){3}\s*([\d.]+)\)$|\/\s*([\d.]+)\)$/.exec(text);
    return alpha ? Number(alpha[1] || alpha[2]) : /^(?:rgb|color|hsl|hwb|lab|lch|oklab|oklch)\(/.test(text) ? 1 : 0;
  };
  const stops = /gradient\(/.test(image) ? image.match(/(?:rgba?|color|oklab|oklch|lab|lch)\([^()]*\)/g) || [] : [];
  return Math.max(alphaOf(color || ""), stops.length ? Math.min(...stops.map(alphaOf)) : 0);
}

// How much of the screen a box takes, in square pixels.
const seenOf = ([x, y, w, h], viewportWidth, viewportHeight) => Math.max(0, Math.min(x + w, viewportWidth) - Math.max(x, 0)) * Math.max(0, Math.min(y + h, viewportHeight) - Math.max(y, 0));

// Whether an element says that it is a dialog, and whether its class or id says
// that it is a cookie bar. Not "has-cookie-bar" and the like, which stand on
// what is around one.
const saysDialog = (name, { role = "", "aria-modal": modal }) => name !== "HTML" && name !== "BODY" && (name === "DIALOG" || /^\s*(?:alert)?dialog\s*$/i.test(role) || modal === "true");
const CONSENT_NAME = /^(?!(?:has|no|is|with|without|hide|show|accept|accepted)[-_])(?:[a-z]{1,12}[-_]{1,2})?(?:[Cc]ookies?|[Cc]onsent|gdpr|GDPR)(?![a-z])/;
const saysConsent = ({ id = "", class: names = "" }) => `${id} ${names}`.slice(0, 2_000).split(/\s+/).some((word) => CONSENT_NAME.test(word));

// The overlays of a snapshot, each node's place with the box it takes, [x, y,
// width, height]: each pinned box that says it is a dialog or a cookie bar, or
// that lies over the page. The page itself is never one. Not <html> and <body>, which a consent dialog pins with
// position:fixed to stop the page from scrolling: hidden with the overlays,
// they left one flat color for the first screen. Not a <header>, <nav> or
// <footer> of up to half of the screen, wherever it floats, nor what the page
// pins behind itself with a z-index below 0. A box that fills half of the
// screen, and one at its top, is told by what it paints over: under a dialog
// there are words and pictures painted before it, and there is nothing under
// the box an app scrolls its page in, a first screen that stays in place as the
// rest slides over it, a side of a split screen, a button beside the menu or a
// background. Lower on the screen a smaller box is an overlay.
function overlaysOf(doc, strings, styleOf, viewportWidth, viewportHeight) {
  const names = (doc.nodes.nodeName || []).map((at) => strings[at] || "");
  const parents = doc.nodes.parentIndex || [];
  const paints = doc.layout.paintOrders || [];
  const pinned = new Map();
  const unseen = new Set();
  doc.layout.nodeIndex.forEach((node, i) => {
    const [, , w, h] = doc.layout.bounds[i] || [];
    if (styleOf(i, 2) === "0" || (w > 0 && h > 0 && w <= 1 && h <= 1)) unseen.add(node);
    if (names[node] === "HTML" || names[node] === "BODY" || styleOf(i, 0) !== "fixed" || parseInt(styleOf(i, 1), 10) < 0) return;
    pinned.set(node, { bounds: doc.layout.bounds[i] || [], paint: paints[i] || 0, held: null, drawn: [], pieces: [], dialog: 0 });
  });
  const overlays = new Map();
  if (!pinned.size) return overlays;
  const attributesOf = (node) => {
    const [at, list] = [{}, ((doc.nodes.attributes || [])[node]) || []];
    for (let k = 0; k + 1 < list.length; k += 2) at[strings[list[k]]] = strings[list[k + 1]] || "";
    return at;
  };
  // One above the node's place, so that the first node counts as something.
  const pinnedAbove = nearest(parents, (n) => (pinned.has(n) ? n + 1 : 0));
  const dialogAbove = nearest(parents, (n) => saysDialog(names[n], attributesOf(n)));
  const unseenAbove = nearest(parents, (n) => unseen.has(n));
  const boxAbove = (node) => pinned.get((pinnedAbove(parents[node]) || 0) - 1) || null;
  // What is drawn on the first screen outside of every pinned box, by its
  // middle, but for what nobody sees, as a link for screen readers.
  const under = [];
  // A fixed box of no size still shows what overflows it: a shop's cookie
  // banner sat in a 0 px wide fixed wrapper. Such a box is measured by what
  // it holds.
  doc.layout.nodeIndex.forEach((node, i) => {
    const [x, y, w, h] = doc.layout.bounds[i] || [];
    if (!(w > 0 && h > 0)) return;
    const box = boxAbove(node);
    const of = pinned.get(node) || box;
    const paint = paints[i] || 0;
    if (!unseenAbove(node)) {
      const drawn = DRAWN.has(names[node]);
      if (drawn && y + h / 2 < viewportHeight) {
        (of ? of.drawn : under).push([x + w / 2, y + h / 2, paint]);
        if (of && dialogAbove(node)) of.dialog++;
      }
      if (of && of.pieces.length <= PIECES_MOST) {
        const solid = drawn ? 1 : solidity(styleOf(i, 3), styleOf(i, 4)) * Number(styleOf(i, 2) || 1);
        if (solid) of.pieces.push([x, y, w, h, paint, solid]);
      }
    }
    if (!box) return;
    const [x0, y0, x1, y1] = box.held || [x, y, x + w, y + h];
    box.held = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + w), Math.max(y1, y + h)];
  });
  const told = [];
  for (const [node, box] of pinned) {
    const { bounds, held, drawn, pieces } = box;
    box.at = bounds[2] > 0 && bounds[3] > 0 ? bounds : held ? [held[0], held[1], held[2] - held[0], held[3] - held[1]] : null;
    if (!box.at) continue;
    const [x, y, w, h] = box.at;
    // A box around a dialog alone is that dialog, and one nobody sees is kept
    // ready for later.
    if (unseenAbove(node) || dialogAbove(node) || saysConsent(attributesOf(node)) || (drawn.length && box.dialog === drawn.length)) overlays.set(node, box.at);
    else if (isPageChrome(box.at, viewportWidth, viewportHeight) || (OWN_BARS.has(names[node]) && h <= viewportHeight * 0.5)) for (const one of drawn) under.push(one);
    else {
      overlays.set(node, box.at);
      const seen = seenOf(box.at, viewportWidth, viewportHeight);
      box.large = seen >= 0.5 * viewportWidth * viewportHeight;
      if (box.large || (seen && y < viewportHeight * TOP_PART)) told.push([node, box]);
      // The ground of the whole box, its own or that of a box in it: how solid it
      // is, and from which place in the order of painting on.
      for (const [px, py, pw, ph, paint, solid] of pieces) {
        if (px > x + 2 || py > y + 2 || px + pw < x + w - 2 || py + ph < y + h - 2) continue;
        if (!box.ground || solid > box.ground.solid) box.ground = { solid, paint };
      }
    }
  }
  // From the lowest up, each on the page as those before it left it. One in an
  // overlay is hidden with it, and one like the page's own beside it, as of
  // slides pinned one on the other, is the page's as well.
  told.sort((a, b) => a[1].paint - b[1].paint || a[0] - b[0]);
  const overlayAbove = (node) => {
    for (let at = pinnedAbove(parents[node]) || 0; at; at = pinnedAbove(parents[at - 1]) || 0) if (overlays.has(at - 1)) return true;
    return false;
  };
  const kindOf = (node) => {
    const [first] = (attributesOf(node).class || "").trim().split(/\s+/);
    return first || /^(?:SECTION|ARTICLE|LI)$/.test(names[node]) ? `${parents[node]} ${names[node]} ${first}` : "";
  };
  const own = new Set();
  let looks = 0;
  for (const [node, { at: [x, y, w, h], drawn, pieces, ground, large }] of told.slice(0, BOXES_MOST)) {
    if (overlayAbove(node)) continue;
    const dims = Boolean(ground) && ground.solid < 1;
    const few = large && !dims ? A_FEW : 0;
    const whole = ground || (pieces.length > PIECES_MOST ? { paint: Infinity } : null);
    let covered = 0;
    if (dims || !own.has(kindOf(node))) {
      for (const [mx, my, painted] of under) {
        if (!(mx > x && mx < x + w && my > y && my < y + h)) continue;
        looks += whole ? 1 : pieces.length;
        if (whole ? painted < whole.paint : pieces.some(([px, py, pw, ph, paint]) => painted < paint && mx > px && mx < px + pw && my > py && my < py + ph)) covered++;
        if (covered > few || looks > LOOKS_MOST) break;
      }
    }
    if (looks > LOOKS_MOST) break;
    if (covered > few) continue;
    overlays.delete(node);
    if (large && kindOf(node)) own.add(kindOf(node));
    for (const one of drawn) under.push(one);
  }
  return overlays;
}

// Hides them. Returns how many boxes it hid, how many of them showed a loading
// sign as they were hidden, and whether one filled half of the screen (big). A
// page whose snapshot is larger than SNAPSHOT_MOST (see page.js) has none of
// its fixed boxes hidden here: the snapshot is not read, and the call fails.
async function hideFixed(cdp, viewportWidth, viewportHeight) {
  const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: OVERLAY_STYLES, includePaintOrder: true }, 30_000, { most: SNAPSHOT_MOST });
  const doc = (snap.documents || [])[0];
  if (!doc || !doc.layout) return { hidden: 0, signs: 0, big: false };
  const strings = snap.strings || [];
  const styleOf = (i, k) => strings[(doc.layout.styles[i] || [])[k]] || "";
  const overlays = overlaysOf(doc, strings, styleOf, viewportWidth, viewportHeight);
  const backendIds = [...overlays.keys()].sort((a, b) => a - b).map((node) => doc.nodes.backendNodeId[node]);
  const big = [...overlays.values()].some((box) => seenOf(box, viewportWidth, viewportHeight) >= 0.5 * viewportWidth * viewportHeight);
  if (backendIds.length === 0) return { hidden: 0, signs: 0, big };
  await cdp.send("DOM.getDocument", { depth: 0 });
  const { nodeIds = [] } = await cdp.send("DOM.pushNodesByBackendIdsToFrontend", {
    backendNodeIds: backendIds,
  });
  let hidden = 0;
  let signs = 0;
  for (const nodeId of nodeIds) {
    if (!nodeId) continue;
    // Whether the box shows a loading sign, asked before it is hidden: a
    // sign that is gone afterwards may only be hidden.
    if (await signIn(cdp, nodeId)) signs++;
    try {
      const { attributes = [] } = await cdp.send("DOM.getAttributes", { nodeId });
      const at = attributes.indexOf("style");
      const style = at >= 0 && at % 2 === 0 ? attributes[at + 1] : "";
      await cdp.send("DOM.setAttributeValue", {
        nodeId,
        name: "style",
        value: `${style};display:none !important`,
      });
      hidden++;
    } catch {
      // A node that vanished meanwhile needs no hiding.
    }
  }
  await cdp.send("Runtime.releaseObjectGroup", { objectGroup: GROUP }).catch(() => {});
  return { hidden, signs, big };
}

// Whether the element a node of the DOM agent is shows a loading sign.
const GROUP = "easyscreenshotkit-clean";
async function signIn(cdp, nodeId) {
  try {
    const { object } = await resolveOwn(cdp, { nodeId, objectGroup: GROUP }, 5_000);
    // With the check of the kit's world (see callOwn() in chrome.js): on a
    // node an old id of that world resolved in another, it fails.
    const { result } = await callOwn(cdp, { objectId: object.objectId, functionDeclaration: `function () { return ${SIGN_IN}(this); }`, returnByValue: true });
    return Boolean(result && result.value);
  } catch {
    return false;
  }
}

// A consent dialog often stops the page from scrolling while it is open:
// overflow:hidden on <html> or <body>, or <body> pinned with position:fixed.
// With the dialog hidden the page would still not scroll, and a whole-page
// capture would end at the first screen. Undone only after a dialog-sized
// overlay was hidden: some apps scroll inside a pane of their own on purpose.
const UNLOCK = `(function () {
  var changed = 0;
  [document.documentElement, document.body].forEach(function (el) {
    if (!el) return;
    var s = getComputedStyle(el);
    if (s.overflowY === "hidden" || s.overflowY === "clip") {
      el.style.setProperty("overflow-y", "auto", "important");
      changed++;
    }
    if (el === document.body && s.position === "fixed") {
      el.style.setProperty("position", "static", "important");
      el.style.setProperty("top", "auto", "important");
      changed++;
    }
  });
  return changed;
})()`;

// Cleans the page as it stands (scrolled to its top, after the walk, so a
// box that comes up on scrolling is caught too). hide: more selectors the
// user asked to hide. auto: the clean-up's own work too, the known tools'
// boxes and what floats over the page; without it (--no-clean) only what
// hide names is hidden, and the rest of the page is taken as it came.
// Returns {hidden, signs, unlocked, badSelectors}: signs, how many of the
// boxes hidden showed a loading sign then.
async function clean(cdp, { hide = [], viewport, auto = true }) {
  const selectors = [...(auto ? KNOWN : []), ...hide];
  // Its answer can name every selector it was given, each as long as the
  // browser writes it, six bytes a character at most.
  const most = Math.max(OWN_MOST, 6 * JSON.stringify(selectors).length + 4_096);
  const { result } = await evaluateOwn(cdp, { expression: `${HIDE_SELECTORS}(${JSON.stringify(selectors)}, ${SIGN_IN})`, returnByValue: true }, 10_000, most).catch(() => ({ result: {} }));
  const known = heldHidden(result && result.value, selectors);
  const fixed = auto ? await hideFixed(cdp, viewport.width, viewport.height).catch(() => ({ hidden: 0, signs: 0, big: false })) : { hidden: 0, signs: 0, big: false };
  let unlocked = 0;
  if (known.big || fixed.big) {
    const answer = await evaluateOwn(cdp, { expression: UNLOCK, returnByValue: true }, 5_000).catch(() => ({ result: {} }));
    unlocked = Number(answer.result && answer.result.value) || 0;
  }
  await sleep(300);
  return { hidden: known.hidden + fixed.hidden, signs: (known.signs || 0) + fixed.signs, unlocked: unlocked > 0, badSelectors: known.bad || [] };
}

module.exports = { KNOWN, isPageChrome, hideFixed, heldHidden, clean };
