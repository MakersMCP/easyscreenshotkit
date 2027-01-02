"use strict";

// What floats over a page and is not the page: cookie and consent banners,
// chat bubbles, promo boxes, "back to top" buttons, modal backdrops. They
// are hidden for the capture, never clicked: pressing "Accept" would give
// consent on the user's behalf, and hiding gives the same picture. Every
// script here runs in easyscreenshotkit's own world in the page, out of the
// reach of the page's scripts (see OWN_WORLD in chrome.js).

const { sleep } = require("./time");
const { SIGN_IN, OF_THE_PAGE, SNAPSHOT_MOST, MAP_CLASSES, openShare, isOneDrawing } = require("./page");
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
const OVERLAY_STYLES = ["position", "z-index", "opacity", "background-color", "background-image", "backdrop-filter", "overflow-x", "overflow-y", "visibility", "pointer-events"];
const DRAWN = new Set(["#text", "IMG", "svg", "VIDEO", "CANVAS"]);
// Of these the ones a program draws, which can be seen through where nothing is drawn.
const DRAWINGS = new Set(["svg", "CANVAS"]);
const isMap = ({ class: names = "" }) => names.split(/\s+/).some((name) => MAP_CLASSES.includes(name));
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
// How much of the screen a drawing fills on a page that is that drawing, as a map
// beside a list does.
const STAGE = 0.6;
// How many buttons pinned side by side are the keys of an app.
const KEYS_LEAST = 3;

// Whether an element blurs or dims what is under it by a filter of its own, as
// a sheet of glass does. A blur of 0 px does nothing.
const isGlass = (filter) => Boolean(filter) && filter !== "none" && filter !== "blur(0px)";

// How much of what is under it a ground hides, from 0 to 1: a wall that dims
// the page has one of half a colour, and one that only blurs it counts as such.
function solidity(color, image, filter) {
  if (/url\(/.test(image)) return 1;
  const alphaOf = (text) => {
    const alpha = /^rgba\((?:[^,]+,){3}\s*([\d.]+)\)$|\/\s*([\d.]+)\)$/.exec(text);
    return alpha ? Number(alpha[1] || alpha[2]) : /^(?:rgb|color|hsl|hwb|lab|lch|oklab|oklch)\(/.test(text) ? 1 : 0;
  };
  const stops = /gradient\(/.test(image) ? image.match(/(?:rgba?|color|oklab|oklch|lab|lch)\([^()]*\)/g) || [] : [];
  return Math.max(isGlass(filter) ? 0.5 : 0, alphaOf(color || ""), stops.length ? Math.min(...stops.map(alphaOf)) : 0);
}

// How much of the screen a box takes, in square pixels.
const seenOf = ([x, y, w, h], viewportWidth, viewportHeight) => Math.max(0, Math.min(x + w, viewportWidth) - Math.max(x, 0)) * Math.max(0, Math.min(y + h, viewportHeight) - Math.max(y, 0));

// A box reaches over a line of text or a picture once it does so by more than
// these few pixels each way.
const A_FEW_PIXELS = 4;

// The part two boxes, [x, y, width, height], have in common. One side of it is
// 0 or less where they have none.
function common([x, y, w, h], [x2, y2, w2, h2]) {
  const [left, top] = [Math.max(x, x2), Math.max(y, y2)];
  return [left, top, Math.min(x + w, x2 + w2) - left, Math.min(y + h, y2 + h2) - top];
}
const hasSize = ([, , w, h]) => w > 0 && h > 0;
// Whether they have none, asked millions of times on a page of many boxes, so
// without taking the boxes apart.
const apart = (a, b) => a[0] + a[2] <= b[0] || b[0] + b[2] <= a[0] || a[1] + a[3] <= b[1] || b[1] + b[3] <= a[1];
// Whether a box fills half of the screen.
const isLarge = (box, screen) => hasSize(box) && box[2] * box[3] >= 0.5 * screen[2] * screen[3];
// The box around all of them.
function around(boxes) {
  const [left, top] = [0, 1].map((k) => boxes.reduce((least, box) => Math.min(least, box[k]), Infinity));
  return [left, top, ...[0, 1].map((k) => boxes.reduce((most, box) => Math.max(most, box[k] + box[k + 2]), -Infinity) - [left, top][k])];
}

// Whether a box has the place and the shape of a header: near the top, as low
// as one and long.
const isStrip = ([, y, w, h], viewportHeight) => y < viewportHeight * TOP_PART && h <= viewportHeight * TOP_PART && w >= 4 * h;

// Whether a pinned box, or a piece of one, reaches over a thing of the page: a
// line of a text or a picture. The letters of a line leave blank its upper
// edge, so a quarter of its height has to be reached. A picture is also what a
// page stands on: a button or a bar beside the menu can lie on a banner, and a
// panel on a map of the whole screen. So a picture is covered where its middle
// is, or a tenth of it, and by its middle alone where it fills half of the
// screen or the box is as a header.
function reachesOver(box, { boxes, picture, large }, viewportHeight) {
  return boxes.some((one) => {
    if (apart(box, one)) return false;
    const [x, y, w, h] = common(box, one);
    if (w <= Math.min(A_FEW_PIXELS, one[2] / 2) || h <= Math.min(A_FEW_PIXELS, one[3] / 2)) return false;
    if (!picture) return h > one[3] / 4;
    const [middleX, middleY] = [one[0] + one[2] / 2, one[1] + one[3] / 2];
    if (middleX > x && middleX < x + w && middleY > y && middleY < y + h) return true;
    return !large && !isStrip(box, viewportHeight) && w * h > (one[2] * one[3]) / 10;
  });
}

// The part of the screen each node can be seen in, as what scrolls or cuts off
// around it leaves it: a long label in a narrow side bar goes on, unseen, under
// the pane beside it. <html> and <body> cut off nothing, as theirs is the
// screen's. placeOf says where a node stands in the layout, and a text has the
// style of what it stands in.
function windowsOf(doc, names, placeOf, styleOf, screen) {
  const windows = [];
  names.forEach((name, node) => {
    const above = windows[doc.nodes.parentIndex[node]] || { own: screen, positioned: screen };
    const i = placeOf.get(node);
    if (i === undefined || /^(?:#text|HTML|BODY)$/.test(name)) {
      windows[node] = above;
      return;
    }
    const position = styleOf(i, 0);
    let own = position === "fixed" ? screen : position === "absolute" ? above.positioned : above.own;
    const [cutsX, cutsY] = [6, 7].map((k) => /^(?:hidden|clip|auto|scroll)$/.test(styleOf(i, k)));
    if (cutsX || cutsY) {
      const [x, y, w, h] = doc.layout.bounds[i];
      own = common(own, [cutsX ? x : own[0], cutsY ? y : own[1], cutsX ? w : own[2], cutsY ? h : own[3]]);
    }
    windows[node] = { own, positioned: position === "static" ? above.positioned : own };
  });
  return (node) => (windows[node] || { own: screen }).own;
}

// Whether an element says that it is a dialog, and whether its class or id says
// that it is a cookie bar, also in one word, as "cookiebanner" or
// "privacyNotice". Not "has-cookie-bar" and the like, which stand on what is
// around one.
const saysDialog = (name, { role = "", "aria-modal": modal }) => name !== "HTML" && name !== "BODY" && (name === "DIALOG" || /^\s*(?:alert)?dialog\s*$/i.test(role) || modal === "true");
const CONSENT_NAME = new RegExp(
  "^(?!(?:has|no|is|with|without|hide|show|accept|accepted)[-_])(?:[a-z]{1,12}[-_]{1,2})?" +
    "(?:(?:cookies?|consent|gdpr)(?![a-z])|(?:cookies?|consent|gdpr)(?:banner|bar|box|notice|note|popup|modal|dialog|message|msg|alert|info|law|wall|overlay|layer|panel|prompt|toast|hint|disclaimer|manager|consent|hinweis|leiste)+(?![a-z])|privacy[-_]?(?:banner|bar|notice|popup|prompt)(?![a-z]))",
);
const saysConsent = ({ id = "", class: names = "" }) => `${id} ${names}`.slice(0, 2_000).split(/\s+/).some((word) => CONSENT_NAME.test(word.replace(/([a-z])(?=[A-Z])/g, "$1-").toLowerCase()));

// The word for cookies in the languages that do not all write "cookie".
const COOKIES = /cookie|çerez|クッキー|쿠키|куки|eväste|süti|ciastecz|עוגיות|ملفات تعريف الارتباط/iu;
// How many links a cookie bar has at most, to its rules and the firm's, how many
// nodes of a bar are read, and in how many bars of a page.
const LINKS_FEW = 4;
const BAR_NODES = 1_000;
const BARS_MOST = 50;
// How far from a link, in nodes, the text beside it is looked for.
const BESIDE_NODES = 20;

// Whether a click on the element does something, rather than lead to a page.
function isButton(name, { role = "", type = "", href, class: names = "" }) {
  if (name === "INPUT") return /^(?:submit|button)$/i.test(type);
  return name === "BUTTON" || /^\s*button\s*$/i.test(role) || (name === "A" && (!href || /^\s*(?:#|javascript:)/i.test(href) || /(?:^|[\s_-])(?:btn|button)(?![a-z])/i.test(names)));
}

// Whether the words right beside a link make a sentence with it, as "We use
// cookies" does and "Imprint, Cookies, Terms" or "Privacy and Cookies" do not.
function inSentence(before, after) {
  if (before.includes("©") || !(/\p{L}\s*$/u.test(before) || /^\s*\p{L}/u.test(after))) return false;
  return (`${before}${after}`.match(/\p{L}/gu) || []).length >= 5;
}

// Whether a <header>, <nav> or <footer>, bar, asks about cookies by its own
// words: it speaks of them outside of its buttons and of a list of links, has a
// button and few links. A page's footer has a link or a button "Cookies" among
// others. shown says whether a node is there to see.
function asksAboutCookies(bar, { parents, names, textOf, attributesOf, shown }) {
  const last = Math.min(parents.length, bar + BAR_NODES);
  const kindAt = (n) => (names[n] === "#text" ? "" : isButton(names[n], attributesOf(n)) ? "button" : names[n] === "A" ? "link" : "");
  // What stands in the bar follows it, each node after the one it is in.
  const inside = new Map([[bar, { kind: "", at: bar }]]);
  // The text right beside a node, before it (-1) or after it (1).
  const beside = (node, way) => {
    for (let n = node + way; n > bar && n < last && Math.abs(n - node) <= BESIDE_NODES; n += way) if (parents[n] === parents[node]) return names[n] === "#text" ? textOf(n) : "";
    return "";
  };
  let [speaks, buttons, links] = [false, 0, 0];
  for (let n = bar + 1; n < last && parents[n] >= bar; n++) {
    const kind = kindAt(n);
    const holder = inside.get(parents[n]) || inside.get(bar);
    const control = holder.kind ? holder : { kind, at: n };
    inside.set(n, control);
    if (!shown(n)) continue;
    if (kind === "button") buttons++;
    if (kind === "link") links++;
    if (speaks || names[n] !== "#text" || !COOKIES.test(textOf(n))) continue;
    speaks = !control.kind || (control.kind === "link" && inSentence(beside(control.at, -1), beside(control.at, 1)));
  }
  return speaks && buttons > 0 && links <= LINKS_FEW;
}

// What a box holds to press, each link and button with its words, its label and where it
// leads, what the box says outside of them (loose), whether it can be closed, whether it
// shows a page in a frame (framed), whether it has a field to write in, but for one for an
// address or a number to be reached at, as a newsletter's is (field), and whether all it
// says stands in a toast. Of a text its first WORDS_MOST characters are read. An X closes a
// box that is an offer: one with more than OFFER_MOST things to press, or with a field to
// write in, is a part of the app's, and among three keys with one letter each X is a key.
const OFFER_MOST = 6;
const WORDS_MOST = 2_000;
const TOAST = /(?:^|[\s_-])(?:toast|snack(?:bar)?(?![a-z]))/i;
const isToast = (attributes) => "data-sonner-toast" in attributes || "data-sonner-toaster" in attributes || TOAST.test(`${attributes.id || ""} ${attributes.class || ""}`.slice(0, WORDS_MOST).replace(/([a-z])(?=[A-Z])/g, "$1-"));
const CLOSE_SIGN = /^\s*[×✕✖╳⨯]\s*$/u;
const CLOSES = /^\s*(?:[×✕✖╳⨯]|x|no,? thanks|not now|later|(?:close|dismiss|kapat|schlie(?:ß|ss)en|fermer|cerrar|chiudi|fechar|sluiten|zamknij|закрыть|閉じる|关闭|關閉|닫기)(?![\p{L}\p{N}]).{0,30})\s*$/iu;
function controlsOf(box, { parents, names, textOf, attributesOf, shown }) {
  const last = Math.min(parents.length, box + BAR_NODES);
  const inside = new Map();
  const controls = new Map();
  const loose = [];
  const toasts = new Set();
  let [closes, framed, outside, field, mail] = [false, false, false, false, false];
  for (let n = box; n < last && (n === box || parents[n] >= box); n++) {
    const holder = n !== box && inside.has(parents[n]) ? inside.get(parents[n]) : -1;
    const attributes = attributesOf(n);
    if (toasts.has(parents[n]) || isToast(attributes)) toasts.add(n);
    const button = isButton(names[n], attributes);
    const control = holder >= 0 ? holder : button || names[n] === "A" ? n : -1;
    inside.set(n, control);
    if (control === n) controls.set(n, { button, said: [], label: attributes["aria-label"] || attributes.title || "", href: attributes.href || "", shown: false });
    if (n !== box && !shown(n)) continue;
    if (control >= 0) controls.get(control).shown = true;
    if (names[n] === "IFRAME") framed = true;
    if (names[n] === "INPUT" && /^(?:email|tel)|mail|posta|correo|почт|メール|邮箱|郵箱|메일/iu.test(["type", "name", "placeholder", "autocomplete"].map((name) => attributes[name] || "").join(" "))) mail = true;
    else if (names[n] === "TEXTAREA" || attributes.role === "textbox" || /^(?:|true|plaintext-only)$/i.test(attributes.contenteditable ?? "false") || (names[n] === "INPUT" && /^(?:text|search)?$/i.test(attributes.type || ""))) field = true;
    const words = names[n] === "#text" ? textOf(n) : names[n] === "INPUT" && control === n ? attributes.value || "" : "";
    const said = words.slice(0, WORDS_MOST).replace(/\s+/g, " ").trim();
    if (said && !toasts.has(n)) outside = true;
    if (CLOSE_SIGN.test(said)) closes = true;
    if (/[\p{L}\p{N}×✕✖╳⨯]/u.test(said)) (control < 0 ? loose : controls.get(control).said).push(said);
  }
  const all = [...controls.values()].filter((one) => one.shown).map(({ said, ...one }) => ({ ...one, says: said.join(" ") }));
  field = field && !mail;
  const keyed = all.filter(({ says }) => /^[\p{L}\p{N}]$/u.test(says)).length >= KEYS_LEAST;
  closes = all.length <= OFFER_MOST && !field && !keyed && (closes || all.some(({ says, label }) => CLOSES.test(says) || CLOSES.test(label)));
  return { controls: all, loose: loose.join(" "), closes, framed, field, toast: toasts.size > 0 && !outside };
}

// Whether buttons are the answers to a question about cookies that they alone ask: one
// says yes or no to it, and another the same or leads to its settings. In the languages
// the kit reads, each by the beginning of a word of its own, and in Chinese, Japanese and
// Korean, which write a word right behind another, by the word itself, but for one said to
// be done or not yet so. A link to another page is no answer, and such a bar holds answers
// and settings and nothing else: an app's tabs can be named Accepted and Settings too.
const beginsWord = (words) => new RegExp(`(?:^|[^\\p{L}]|(?<=[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}])(?<![已未]))(?:${words})`, "iu");
const ANSWERS = beginsWord(
  "accept(?!ed|ance)|agree(?!d|ment)|allow(?!ed|ance)|reject(?!ed|ion)|decline(?!d)|refus|deny|necessary|essential(?!s)|akzeptier|zustimm|erlaub|ablehn|annehm|zulass(?!ung)|notwendig|erforderlich|essenziell|autoriser|nécessaire|continuer sans|acept|permitir|rechaz|necesari|aceit|rejeit|recus|necessári|accett|consent|rifiut|necessari|toestaan|weiger|noodzakelijk|akceptuj|zaakceptuj|zgadzam|odrzuć|niezbędn|kabul|izin ver|onayla(?!n)|onaylıyorum|reddet|zorunlu|gerekli|прин(?:ять|имаю|яти)|разреш|дозвол|отклон|відхил|необход|godkänn|avböj|avvis|nødvendig|nödvändig|godta|hyväksy|hylkää|přijmout|odmítnout|elfogad|elutasít|αποδοχή|απόρριψη|accept[ăa]|respinge|同意|接受|允许|允許|許可|受け入れ|承諾|拒否|拒绝|拒絕|必要|必須|必须|동의|수락|허용|거부|필수|قبول|موافق|رفض|אישור|אשר|קבל|דחה|דחייה",
);
const CHOICES = beginsWord(
  "settings|preferences|customi[sz]e|manage|options|einstellung|auswahl|anpass|personnalis|paramètr|paramétr|gérer|configura|personaliza|preferenc|gestion|gerenciar|personalizz|preferenz|gestisci|instelling|aanpass|ustawieni|dostosuj|ayarla|ayarlar|tercih|özelleştir|настро|налашт|inställning|innstilling|indstilling|asetuks|nastaven|beállítás|ρυθμίσ|setări|设置|設定|自定义|カスタマイズ|설정|الإعدادات|إعدادات|הגדרות",
);
function asksForConsent(controls) {
  const pressed = controls.filter(({ button, href }) => button || !href || /^\s*(?:#|javascript:)/i.test(href));
  const kinds = pressed.map(({ says, label }) => (ANSWERS.test(says || label) ? 2 : CHOICES.test(says || label) ? 1 : 0));
  return kinds.length >= 2 && !kinds.includes(0) && kinds.includes(2);
}

// A bar at the screen's foot and as wide as it, that holds buttons and links alone,
// each of a few words: the tabs of an app, or the button a page is made for, as
// "Start" or "Add to cart" with the price beside it. Not one that says more than they
// do, as an offer and a notice do, nor one that can be closed or asks for consent, nor
// one link, or one or two controls that name a price cut or an app, as "Open in the app"
// does. Three or more are tabs without a word on them too, where they lead within the site,
// and in a narrower bar in the middle or one that stands a little above the edge. And one
// with a field to write in, as a chat's is, with a line on what it is beside it.
const MONEY = "(?:\\p{Sc}|[A-Z]{2,3}|kr|zł|Kč|lei|Ft|руб)\\.?";
const PRICES = new RegExp(`^(?:(?:${MONEY})?\\s*\\d[\\d\\s.,'’–-]*(?:${MONEY})?\\s*){1,2}$`, "u");
const LURES = /%|(?:^|[^\p{L}])(?:app(?:s|li|en)?(?!\p{L})|l['’]application|applicazione|uygulama|aplicaci|aplicați|aplicativo|aplikac|sovellu|alkalmazás|приложени|застосун|εφαρμογ)|アプリ|应用|應用|앱|تطبيق|אפליקצי/iu;
const FOOT_WORDS = 30;
const FIELD_WORDS = 120;
const FOOT_SHARE = 0.2;
const FOOT_GAP = 32;
const TABS_LEAST = 3;
function isFootBar(bar, [x, y, w, h], read, viewportWidth, viewportHeight, reading) {
  const gap = viewportHeight - (y + h);
  const centred = Math.abs(x + w / 2 - viewportWidth / 2) <= viewportWidth * 0.05;
  // A chat beside a menu has its field in the middle of the rest.
  if (!(centred || w >= viewportWidth / 2) || h > viewportHeight * FOOT_SHARE || gap < -A_FEW_PIXELS || gap > FOOT_GAP) return false;
  reading();
  const { controls, loose, closes, field } = controlsOf(bar, read);
  if (closes || asksForConsent(controls) || controls.some(({ says }) => says.length > FOOT_WORDS || COOKIES.test(says))) return false;
  if (field) return loose.length <= FIELD_WORDS && !COOKIES.test(loose) && !LURES.test(loose);
  if (!centred || (loose && !(loose.length <= FOOT_WORDS && PRICES.test(loose)))) return false;
  const tabs = controls.length >= TABS_LEAST;
  if (!tabs && (gap > A_FEW_PIXELS || w < viewportWidth * 0.9 || controls.some(({ says }) => LURES.test(says)))) return false;
  const worded = controls.some(({ says }) => /\p{L}{2}/u.test(says));
  if (controls.length === 1) return worded && controls[0].button;
  return worded || (tabs && controls.every(({ button, href }) => button || !/^\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)));
}

// Whether a box holds three or more buttons and says nothing else, as the keys of a game do.
const isKeypad = (node, read) => {
  const { controls, loose, closes } = controlsOf(node, read);
  return !loose && !closes && !asksForConsent(controls) && controls.filter(({ button }) => button).length >= KEYS_LEAST && controls.every(({ says }) => says.length <= FOOT_WORDS && !COOKIES.test(says));
};

// Which of some buttons, as [node, [x, y, width, height]], stand side by side as the keys
// of an app do: KEYS_LEAST or more in one block, each no further from another than it is
// large, or in one row. A chat's button, one back to the top above it and one for larger
// letters in the other corner are none.
function keysOf(buttons) {
  const apart = (a, b, k) => Math.max(0, Math.max(a[k], b[k]) - Math.min(a[k] + a[k + 2], b[k] + b[k + 2]));
  const near = (a, b) => [0, 1].every((k) => apart(a, b, k) <= Math.max(a[k + 2], b[k + 2]));
  const inRow = (a, b) => Math.abs(a[1] + a[3] / 2 - b[1] - b[3] / 2) <= 8 && Math.max(a[3], b[3]) <= 1.5 * Math.min(a[3], b[3]);
  const keys = new Set();
  for (const [node, at] of buttons) {
    if (keys.has(node)) continue;
    const block = new Map([[node, at]]);
    for (const one of block.values()) for (const [other, there] of buttons) if (!block.has(other) && near(one, there)) block.set(other, there);
    const row = buttons.filter(([, there]) => inRow(at, there));
    if (block.size >= KEYS_LEAST) for (const other of block.keys()) keys.add(other);
    if (row.length >= KEYS_LEAST) for (const [other] of row) keys.add(other);
  }
  return keys;
}

// Whether a small box pinned over a drawing is there for a visit alone, and no part of
// the app: one that can be closed, as an offer, a welcome or a notice, a toast, one that
// speaks of cookies, one that asks about a visitor's privacy with a button to answer by, a
// chat's button, and one that holds a page in a frame and nothing else, as an ad does. One
// with more to press than an offer has, or with a field to search by, is a panel of the
// app's, whatever in it closes, and so is a narrow one that runs down a side of the screen
// (beside).
const isBeside = ([x, , w, h], viewportWidth, viewportHeight) => h >= viewportHeight * 0.8 && w <= viewportWidth * 0.35 && (x <= FOOT_GAP || x + w >= viewportWidth - FOOT_GAP);
const PRIVACY = /privacy|gdpr|datenschutz|confidentialité|privacidad|privacidade|riservatezza|gizlilik|プライバシー|隐私|隱私|개인정보/iu;
const CHAT = /(?:^|[^\p{L}])(?:live ?)?chat(?:$|[^\p{L}])|message us|talk to us|ask us/iu;
function isForAVisit(node, read, beside) {
  const { controls, loose, closes, framed, toast } = controlsOf(node, read);
  return (closes && !beside) || toast || asksForConsent(controls) || (framed && !loose && !controls.length) || COOKIES.test(loose) || (PRIVACY.test(loose) && controls.some(({ button }) => button)) || (controls.length > 0 && controls.length <= 2 && controls.some(({ says, label }) => CHAT.test(says) || CHAT.test(label)));
}

// The pinned boxes of a snapshot, by the place of their nodes, with what each
// draws, and what the page draws on the first screen outside of them, under.
// Nothing that nobody sees is among it, as a link for screen readers or a menu
// kept hidden. <html> and <body> are no such box, as a consent dialog pins them
// with position:fixed to stop the page from scrolling: hidden with the overlays,
// they left one flat color for the first screen. Nor is a text, which has the
// style of what it stands in, or what the page pins behind itself with a
// z-index below 0.
function pinnedOf(doc, strings, styleOf, screen) {
  const names = (doc.nodes.nodeName || []).map((at) => strings[at] || "");
  const parents = doc.nodes.parentIndex || [];
  const paints = doc.layout.paintOrders || [];
  const pinned = new Map();
  const unseen = new Set();
  doc.layout.nodeIndex.forEach((node, i) => {
    const [, , w, h] = doc.layout.bounds[i] || [];
    if (styleOf(i, 2) === "0" || (w > 0 && h > 0 && w <= 1 && h <= 1)) unseen.add(node);
    if (/^(?:#text|HTML|BODY)$/.test(names[node]) || styleOf(i, 0) !== "fixed" || parseInt(styleOf(i, 1), 10) < 0) return;
    pinned.set(node, { bounds: doc.layout.bounds[i] || [], paint: paints[i] || 0, held: null, drawn: [], pieces: [], things: 0, dialog: 0 });
  });
  if (!pinned.size) return { pinned };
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
  const placeOf = new Map(doc.layout.nodeIndex.map((node, i) => [node, i]));
  const windowOf = windowsOf(doc, names, placeOf, styleOf, screen);
  const { layoutIndex = [], bounds: lines } = doc.textBoxes || {};
  const linesOf = new Map();
  layoutIndex.forEach((i, k) => (linesOf.has(i) ? linesOf.get(i).push(lines[k]) : linesOf.set(i, [lines[k]])));
  // A text, line by line, or a picture, as far as one sees it.
  const thingOf = (node, i, bounds) => {
    const picture = names[node] !== "#text";
    const boxes = ((!picture && linesOf.get(i)) || [bounds]).map((box) => common(box, windowOf(node))).filter(hasSize);
    return boxes.length ? { boxes, extent: around(boxes), picture, drawing: DRAWINGS.has(names[node]), large: picture && isLarge(boxes[0], screen), paint: paints[i] || 0 } : null;
  };
  // The box of a map counts as a drawing, whatever the map is laid out of.
  const mapOf = (node, i, bounds) => {
    const thing = names[node] === "DIV" && isMap(attributesOf(node)) ? thingOf(node, i, bounds) : null;
    return thing && { ...thing, drawing: true, map: true };
  };
  const under = [];
  doc.layout.nodeIndex.forEach((node, i) => {
    const [x, y, w, h] = doc.layout.bounds[i] || [];
    if (!(w > 0 && h > 0)) return;
    const box = boxAbove(node);
    const of = pinned.get(node) || box;
    if (!unseenAbove(node)) {
      // Many a header keeps a menu hidden in it, and it is not there to see.
      const shown = styleOf(i, 8) !== "hidden";
      const drawn = DRAWN.has(names[node]);
      const thing = drawn ? thingOf(node, i, [x, y, w, h]) : mapOf(node, i, [x, y, w, h]);
      if (thing && shown) (of ? of.drawn : under).push(thing);
      if (thing && of && !thing.map) {
        of.things++;
        if (dialogAbove(node)) of.dialog++;
      }
      if (shown && of && of.pieces.length <= PIECES_MOST) {
        const seen = common([x, y, w, h], windowOf(node));
        const solid = drawn ? 1 : solidity(styleOf(i, 3), styleOf(i, 4), styleOf(i, 5)) * Number(styleOf(i, 2) || 1);
        // The lines an app draws over all of its map, in the box of its panels.
        const lines = DRAWINGS.has(names[node]) && !pinned.has(node);
        const drawing = DRAWINGS.has(names[node]);
        const tint = drawn ? 0 : solidity(styleOf(i, 3), "", "") * Number(styleOf(i, 2) || 1);
        if (solid && hasSize(seen)) of.pieces.push({ at: seen, paint: paints[i] || 0, solid, glass: !drawn && isGlass(styleOf(i, 5)), lines, drawing, tint });
      }
    }
    // A fixed box of no size still shows what overflows it: a shop's cookie
    // banner sat in a 0 px wide fixed wrapper. Such a box is measured by what it
    // holds.
    if (!box) return;
    const [x0, y0, x1, y1] = box.held || [x, y, x + w, y + h];
    box.held = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + w), Math.max(y1, y + h)];
  });
  const textOf = (node) => strings[(doc.nodes.nodeValue || [])[node]] || "";
  // The page's words that no box pins, as under gets those of its header too.
  const words = under.filter(({ picture }) => !picture);
  return { pinned, under, words, names, parents, placeOf, attributesOf, pinnedAbove, dialogAbove, unseenAbove, textOf, shown: (node) => placeOf.has(node) && !unseenAbove(node) && styleOf(placeOf.get(node), 8) !== "hidden" };
}

// The ground of the whole of a box, its own or that of a box in it: how solid it
// is, and from which place in the order of painting on. A drawing in it is none, as
// it can be seen through.
function groundOf([x, y, w, h], pieces) {
  let ground = null;
  for (const { at: [px, py, pw, ph], paint, solid, glass, lines } of pieces) {
    if (lines || px > x + 2 || py > y + 2 || px + pw < x + w - 2 || py + ph < y + h - 2) continue;
    if (!ground || solid > ground.solid) ground = { solid, paint, glass };
  }
  return ground;
}

// The boxes that stand in a layer an app pins over all of its page, or in one in it that
// fills half of the screen as well, each as [node, its box]: a wrapper is no box of its
// own, and what is in a box is a part of it.
function boxesIn(layer, { parents, names, placeOf, shown }, bounds, screen) {
  const [boxes, open] = [[], new Set([layer])];
  for (let n = layer + 1; n < parents.length && parents[n] >= layer && boxes.length < BARS_MOST; n++) {
    const at = bounds[placeOf.get(n)];
    if (!open.has(parents[n]) || !at || /^(?:#text|svg|CANVAS)$/.test(names[n]) || !shown(n)) continue;
    const seen = common(at, screen);
    // A wrapper of no size still shows what overflows it.
    if (isLarge(seen, screen) || !hasSize(at)) open.add(n);
    else if (hasSize(seen)) boxes.push([n, at]);
  }
  return boxes;
}

// Whether a box is a header of glass, by what it draws. It covers nothing: a
// text that goes on under it is meant to show through.
const isGlassHeader = ({ ground, pieces }, viewportHeight) => !(ground && ground.solid === 1) && pieces.some(({ glass }) => glass) && isStrip(around(pieces.map(({ at }) => at)), viewportHeight);

// The overlays of a snapshot, each node's place with the box it takes, [x, y,
// width, height]: each pinned box that says it is a dialog or a cookie bar, or
// that lies over the page. The page itself is never one, nor is a <header>,
// <nav> or <footer> of up to half of the screen, wherever it floats, but for one
// low on the screen that asks about cookies. A box that fills half of the
// screen, and one at its top, is told by what it paints over: under a dialog
// there are words and pictures painted before it, and there is nothing under
// the box an app scrolls its page in, a first screen that stays in place as the
// rest slides over it, a side of a split screen, a button beside the menu or a
// background. Over a wall that dims the page, a box taller than a header is what
// the wall was put up for, whatever is under it. Lower on the screen a smaller
// box is an overlay, but on a page that is one drawing, as a map, a game or an
// editor is: it ends with the screen, a drawing fills most of that, and the pointer
// meets it (share, see openShare()). What such an app pins over it, a panel, a dial, a
// scale or a layer that holds all of them, is its own (kept counts the small ones), but
// for what is there for a visit alone (see isForAVisit()), which goes out of that layer
// too. So are three or more buttons pinned side by side (see keysOf()) or in one box on a
// page that ends with the screen, as the keys of a game on a phone, and the bar of
// buttons at the foot of any page (see isFootBar()).
function overlaysOf(doc, strings, styleOf, viewportWidth, viewportHeight, share = {}) {
  const screen = [0, 0, viewportWidth, viewportHeight];
  const overlays = new Map();
  const read = pinnedOf(doc, strings, styleOf, screen);
  const { pinned, under, names, parents, attributesOf, pinnedAbove, dialogAbove, unseenAbove, words } = read;
  let [asked, feet] = [0, 0];
  const asks = (node) => asked++ < BARS_MOST && asksAboutCookies(node, read);
  const visits = (node, at) => asks(node) || (asked++ < BARS_MOST && isForAVisit(node, read, isBeside(at, viewportWidth, viewportHeight)));
  const told = [];
  const ends = Boolean(share.ends);
  for (const [node, box] of pinned) {
    const { bounds, held, drawn } = box;
    box.at = bounds[2] > 0 && bounds[3] > 0 ? bounds : held ? [held[0], held[1], held[2] - held[0], held[3] - held[1]] : null;
    if (!box.at) continue;
    const [, y, , h] = box.at;
    const ownBar = OWN_BARS.has(names[node]) && h <= viewportHeight * 0.5;
    // A box around a dialog alone is that dialog, and one nobody sees is kept
    // ready for later.
    if (unseenAbove(node) || dialogAbove(node) || saysConsent(attributesOf(node)) || (box.things && box.dialog === box.things) || (ownBar && y + h / 2 > viewportHeight / 2 && asks(node))) overlays.set(node, box.at);
    else if (ownBar || isPageChrome(box.at, viewportWidth, viewportHeight) || (feet < BARS_MOST && isFootBar(node, box.at, read, viewportWidth, viewportHeight, () => feet++))) for (const one of drawn) under.push(one);
    else {
      overlays.set(node, box.at);
      box.seen = common(box.at, screen);
      box.large = isLarge(box.seen, screen);
      box.ground = groundOf(box.seen, box.pieces);
      box.low = !box.large && y >= viewportHeight * TOP_PART;
      if (box.large || (hasSize(box.seen) && (!box.low || ends))) told.push([node, box]);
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
  const onStage = () => isOneDrawing(share) && (share.tiles >= STAGE || under.some(({ drawing, extent }) => drawing && seenOf(extent, viewportWidth, viewportHeight) >= STAGE * viewportWidth * viewportHeight));
  const buttons = new Map();
  for (const [node, { at }] of ends ? told.slice(0, BOXES_MOST) : []) if (isButton(names[node], attributesOf(node))) buttons.set(parents[node], [...(buttons.get(parents[node]) || []), [node, at]]);
  const keys = new Set([...buttons.values()].flatMap((all) => [...keysOf(all)]));
  let kept = 0;
  const own = new Set();
  let looks = 0;
  let walled = false;
  const takes = (node) => styleOf(read.placeOf.get(node), 9) !== "none";
  // What is drawn over all of the page and lets the pointer and the eye through to it, with
  // nothing on it to read or to press, is the page's own: the frame round a game's board, a
  // grain, confetti. One color over all of it is a dialog's dimming.
  const decorates = (node, { large, pieces }) =>
    large &&
    !takes(node) &&
    pieces.length <= PIECES_MOST &&
    pieces.every(({ at, solid, glass, drawing, tint }) => isLarge(at, screen) && (drawing || (solid < 0.5 && tint < 0.1 && !glass))) &&
    !controlsOf(node, read).controls.length;
  for (const [node, box] of told.slice(0, BOXES_MOST)) {
    const { seen, drawn, pieces, ground, large } = box;
    if (overlayAbove(node) || (walled && !large && seen[3] > viewportHeight * TOP_PART)) continue;
    if (decorates(node, box)) {
      overlays.delete(node);
      continue;
    }
    // A wall put up over the drawing has a ground, and what stands on it comes after it.
    const panel = !walled && !(large && ground) && (onStage() || keys.has(node) || (ends && !large && asked++ < BARS_MOST && isKeypad(node, read)));
    if (panel ? (large ? isToast(attributesOf(node)) : visits(node, box.at)) : box.low) continue;
    const dims = Boolean(ground) && ground.solid < 1;
    const few = large && !dims ? A_FEW : 0;
    const whole = ground ? [{ at: seen, paint: ground.paint }] : pieces.length > PIECES_MOST ? [{ at: seen, paint: Infinity }] : pieces;
    // A sheet of glass with pictures alone under it and the page's words over
    // it is a background: drawn shapes, blurred.
    const sheet = large && dims && ground.glass;
    const behindWords = sheet && words.some((one) => one.paint > ground.paint && !apart(seen, one.extent));
    const covers = (thing) => {
      // A sheet of glass as large as the screen stands on a wallpaper.
      if (thing.map || apart(seen, thing.extent) || (sheet && (thing.large || (thing.picture && behindWords)))) return false;
      looks += whole.length * thing.boxes.length;
      return whole.some(({ at, paint }) => thing.paint < paint && reachesOver(at, thing, viewportHeight));
    };
    let covered = 0;
    if (!panel && (isGlassHeader(box, viewportHeight) ? asks(node) : dims || !own.has(kindOf(node)))) {
      for (const thing of under) {
        if (covers(thing)) covered++;
        if (covered > few || looks > LOOKS_MOST) break;
      }
    }
    if (looks > LOOKS_MOST) break;
    if (covered > few) {
      // Over a drawing alone it is a wall where it takes the pointer from that.
      walled = walled || (large && dims && under.some((thing) => (!thing.large || (thing.drawing && takes(node))) && covers(thing)));
      continue;
    }
    overlays.delete(node);
    // What is there for a visit alone goes out of the layer an app pins over all of its page.
    if (panel && large) for (const [one, at] of boxesIn(node, read, doc.layout.bounds, screen)) if (visits(one, at)) overlays.set(one, at);
    if (panel && !large && box.low && onStage()) kept++;
    if (large && kindOf(node)) own.add(kindOf(node));
    for (const one of drawn) under.push(one);
  }
  return { overlays, kept };
}

// The boxes of a snapshot in the page's own pixels. A browser started at a scale of
// its own, as a demo is recorded in, gives them in the screen's: read so, a bar at the
// page's foot stood off the screen, and the clean-up of a demo hid the panels of a map
// and the tabs of an app.
async function inPagePixels(cdp, doc) {
  const { layoutViewport = {}, cssLayoutViewport = {} } = await cdp.send("Page.getLayoutMetrics");
  const scale = layoutViewport.clientWidth / cssLayoutViewport.clientWidth;
  if (!(scale > 0) || !Number.isFinite(scale) || scale === 1) return;
  const scaled = (boxes) => (boxes || []).map((box) => box.map((n) => n / scale));
  doc.layout.bounds = scaled(doc.layout.bounds);
  if (doc.textBoxes) doc.textBoxes.bounds = scaled(doc.textBoxes.bounds);
}

// Hides them, but for those pinned to a part of the page (see OF_THE_PAGE in page.js) or
// behind it (see BEHIND) that do not say they are a cookie bar. Returns how many boxes it
// hid, how many of them showed a loading sign as they were hidden, whether one filled half
// of the screen (big), and how many were kept over a drawing. A page whose snapshot is larger than
// SNAPSHOT_MOST (see page.js) has none of its fixed boxes hidden here: the snapshot is
// not read, and the call fails.
async function hideFixed(cdp, viewportWidth, viewportHeight) {
  const share = await openShare(cdp);
  const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: OVERLAY_STYLES, includePaintOrder: true }, 30_000, { most: SNAPSHOT_MOST });
  const doc = (snap.documents || [])[0];
  if (!doc || !doc.layout) return { hidden: 0, signs: 0, big: false, kept: 0 };
  await inPagePixels(cdp, doc);
  const strings = snap.strings || [];
  const styleOf = (i, k) => strings[(doc.layout.styles[i] || [])[k]] || "";
  const { overlays, kept } = overlaysOf(doc, strings, styleOf, viewportWidth, viewportHeight, share);
  const boxes = [...overlays].sort(([a], [b]) => a - b);
  if (boxes.length === 0) return { hidden: 0, signs: 0, big: false, kept };
  await cdp.send("DOM.getDocument", { depth: 0 });
  const { nodeIds = [] } = await cdp.send("DOM.pushNodesByBackendIdsToFrontend", {
    backendNodeIds: boxes.map(([node]) => doc.nodes.backendNodeId[node]),
  });
  let [hidden, signs, big] = [0, 0, false];
  for (const [i, [, box]] of boxes.entries()) {
    const nodeId = nodeIds[i];
    const { sign, ofThePage, behind } = nodeId ? await askBox(cdp, nodeId) : {};
    const { attributes } = nodeId ? await cdp.send("DOM.getAttributes", { nodeId }).catch(() => ({})) : {};
    const own = new Map((attributes || []).flatMap((name, k) => (k % 2 ? [] : [[name, attributes[k + 1]]])));
    if ((ofThePage || behind) && !saysConsent({ id: own.get("id"), class: own.get("class") })) continue;
    big = big || seenOf(box, viewportWidth, viewportHeight) >= 0.5 * viewportWidth * viewportHeight;
    if (sign) signs++;
    // A node that vanished meanwhile needs no hiding.
    if (!attributes) continue;
    await cdp.send("DOM.setAttributeValue", { nodeId, name: "style", value: `${own.get("style") || ""};display:none !important` }).then(
      () => hidden++,
      () => {},
    );
  }
  await cdp.send("Runtime.releaseObjectGroup", { objectGroup: GROUP }).catch(() => {});
  return { hidden, signs, big, kept };
}

// Whether nobody sees a box where it is pinned: what it stands in cuts it off there, or the
// page itself lies over it with a colour or a picture of its own. A footer that comes out
// from under the page at its end is pinned so, whatever it is made of.
const BEHIND = `function () {
  // One that is hidden for now only waits for its time.
  if (this.checkVisibility && !this.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const r = this.getBoundingClientRect();
  const [left, top, right, bottom] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)];
  if (!(right - left > 1 && bottom - top > 1)) return false;
  const pinned = (el) => {
    for (; el; el = el.parentElement || el.getRootNode().host) if (getComputedStyle(el).position === "fixed") return true;
    return false;
  };
  const lies = (el) => {
    const style = getComputedStyle(el);
    const clear = /^rgba.*,\\s*([\\d.]+)\\)$|[/]\\s*([\\d.]+)\\)$/.exec(style.backgroundColor);
    return Number(style.opacity) >= 0.95 && (/^(?:img|video|iframe|canvas)$/i.test(el.tagName) || !clear || Number(clear[1] || clear[2]) >= 0.95) && !pinned(el);
  };
  const were = [this.style.getPropertyValue("pointer-events"), this.style.getPropertyPriority("pointer-events")];
  this.style.setProperty("pointer-events", "auto", "important");
  let seen = false;
  for (let i = 0; i < 9 && !seen; i++) for (let j = 0; j < 5 && !seen; j++) {
    const there = this.getRootNode().elementsFromPoint(left + ((i + 0.5) * (right - left)) / 9, top + ((j + 0.5) * (bottom - top)) / 5);
    const at = there.findIndex((el) => this.contains(el));
    seen = at >= 0 && !there.slice(0, at).some(lies);
  }
  if (were[0]) this.style.setProperty("pointer-events", were[0], were[1]);
  else this.style.removeProperty("pointer-events");
  return !seen;
}`;

// What the element a node of the DOM agent is says before it is hidden: whether it shows
// a loading sign, as one that is gone afterwards may only be hidden, whether it is
// pinned to a part of the page, and whether it lies behind it.
const GROUP = "easyscreenshotkit-clean";
async function askBox(cdp, nodeId) {
  try {
    const { object } = await resolveOwn(cdp, { nodeId, objectGroup: GROUP }, 5_000);
    // With the check of the kit's world (see callOwn() in chrome.js): on a
    // node an old id of that world resolved in another, it fails.
    const { result } = await callOwn(cdp, { objectId: object.objectId, functionDeclaration: `function () { return [Boolean(${SIGN_IN}(this)), (${OF_THE_PAGE}).call(this), (${BEHIND}).call(this)]; }`, returnByValue: true });
    const [sign, ofThePage, behind] = (result && result.value) || [];
    return { sign: sign === true, ofThePage: ofThePage === true, behind: behind === true };
  } catch {
    return {};
  }
}

// A consent dialog often stops the page from scrolling while it is open:
// overflow:hidden on <html> or <body>, or <body> pinned with position:fixed.
// With the dialog hidden the page would still not scroll, and a whole-page
// capture would end at the first screen. Undone only after a dialog-sized
// overlay was hidden: some apps scroll inside a pane of their own on purpose.
// Where <html> has an overflow of its own the page scrolls by that, and <body>
// gets none beside it: it would be such a pane too, and a page that held both at
// the height of the screen ended with its first one.
const UNLOCK = `(function () {
  var changed = 0;
  var root = document.documentElement;
  [root, document.body].forEach(function (el) {
    if (!el) return;
    var s = getComputedStyle(el);
    if (s.overflowY === "hidden" || s.overflowY === "clip") {
      if (el !== root && getComputedStyle(root).overflowY !== "visible") {
        if (/^(hidden|clip)$/.test(s.overflowX)) root.style.setProperty("overflow-x", "hidden", "important");
        el.style.setProperty("overflow", "visible", "important");
      } else el.style.setProperty("overflow-y", "auto", "important");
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
// Returns {hidden, signs, unlocked, badSelectors, kept}: signs, how many of the
// boxes hidden showed a loading sign then; kept, how many stayed over a drawing.
async function clean(cdp, { hide = [], viewport, auto = true }) {
  const selectors = [...(auto ? KNOWN : []), ...hide];
  // Its answer can name every selector it was given, each as long as the
  // browser writes it, six bytes a character at most.
  const most = Math.max(OWN_MOST, 6 * JSON.stringify(selectors).length + 4_096);
  const { result } = await evaluateOwn(cdp, { expression: `${HIDE_SELECTORS}(${JSON.stringify(selectors)}, ${SIGN_IN})`, returnByValue: true }, 10_000, most).catch(() => ({ result: {} }));
  const known = heldHidden(result && result.value, selectors);
  const none = { hidden: 0, signs: 0, big: false, kept: 0 };
  const fixed = auto ? await hideFixed(cdp, viewport.width, viewport.height).catch(() => none) : none;
  let unlocked = 0;
  if (known.big || fixed.big) {
    const answer = await evaluateOwn(cdp, { expression: UNLOCK, returnByValue: true }, 5_000).catch(() => ({ result: {} }));
    unlocked = Number(answer.result && answer.result.value) || 0;
  }
  await sleep(300);
  return { hidden: known.hidden + fixed.hidden, signs: (known.signs || 0) + fixed.signs, unlocked: unlocked > 0, badSelectors: known.bad || [], kept: fixed.kept };
}

module.exports = { KNOWN, isPageChrome, hideFixed, heldHidden, clean };
