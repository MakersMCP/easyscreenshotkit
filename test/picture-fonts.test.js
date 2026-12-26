"use strict";

// The words of sheet.png and of a demo on computers with other fonts: each accent comes over its
// letter also where the computer's first font is one made for Japanese, a bold name in another
// script is bold, and a host stands as a browser shows it.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");
const { findChrome, launch, navigate, openTab } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { sheetHtml } = require("../skills/easyscreenshotkit/scripts/lib/sheet");
const { LOOKS, addressOf, composeHtml, layoutOf } = require("../skills/easyscreenshotkit/scripts/lib/compose");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { missingOnCi, tempProblem } = require("./helpers");
const { JAPANESE, computerWith, lacking, onComputer, roomFor } = require("./computers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || tempProblem();
const accents = { skip: noBrowser || lacking(JAPANESE, "DejaVu Sans"), timeout: 240_000 };
const scripts = { skip: noBrowser || lacking("DejaVu Sans", "Noto Sans Arabic", "Noto Sans Thai", JAPANESE), timeout: 240_000 };

const FONTS = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,';

// A run's manifest with one page, at the path `at`.
const manifestOf = ({ site = "Acme", host = "https://www.acme.example", at = "/" }) => ({
  url: `${host}/`, site, pages: [{ n: 1, slug: "page-1", url: `${host}${encodeURI(at)}`, shots: [] }],
});

const VIEWPORT = { width: 1600, height: 900 };

// The page a demo's frames are drawn in, for a take at this address with this key pressed, with
// both in their places.
function demoHtml(url, label) {
  const html = composeHtml(layoutOf({ viewport: VIEWPORT }), LOOKS.light, { viewport: VIEWPORT, urls: [{ t: 0, url: "https://acme.example/" }, { t: 1, url }], keys: [{ t: 1, label }] });
  return html.replace('<span id="addr">', `$&${addressOf(url)}`).replace('<div id="key">', `$&${label}`);
}

async function withBrowser(conf, work) {
  return onComputer(conf, async () => {
    setTimeLimit(120_000);
    const browser = await launch();
    try {
      return await work(browser);
    } finally {
      await browser.close();
    }
  });
}

// The names of the fonts a computer draws each of these places of a page with.
const fontsOf = (conf, file, ...selectors) =>
  withBrowser(conf, async (browser) => {
    const tab = await openTab(browser, { width: 1600, height: 900, scale: 1, mobile: false, touch: false, agent: "desktop" }, { own: true });
    await navigate(tab, pathToFileURL(file).href);
    await tab.send("DOM.enable");
    await tab.send("CSS.enable");
    const { root } = await tab.send("DOM.getDocument", { depth: 0 });
    const names = [];
    for (const selector of selectors) {
      const { nodeId } = await tab.send("DOM.querySelector", { nodeId: root.nodeId, selector });
      const { fonts } = await tab.send("CSS.getPlatformFontsForNode", { nodeId });
      names.push(fonts.map((font) => font.postScriptName).sort());
    }
    return names;
  });

test("a sheet's name, host and paths come whole out of one font that has their accents, also where the computer's first font is one made for Japanese", accents, async (t) => {
  const room = roomFor(t);
  const conf = computerWith(room, JAPANESE, "DejaVu Sans");
  const file = path.join(room, "sheet.html");
  fs.writeFileSync(file, sheetHtml(manifestOf({ site: "İnci Doğuş Żółć Řeka", host: "https://xn--ekerleme-mwb.example", at: "/cennik-źródło" }), room));
  assert.deepEqual(await fontsOf(conf, file, "h1", "header span", "figcaption span"), [["DejaVuSans-Bold"], ["DejaVuSans"], ["DejaVuSans"]]);
});

test("a path keeps letters that are all as wide where the computer has a font of them beside one made for Japanese", { ...accents, skip: accents.skip || lacking("DejaVu Sans Mono") }, async (t) => {
  const room = roomFor(t);
  const conf = computerWith(room, JAPANESE, "DejaVu Sans", "DejaVu Sans Mono");
  const file = path.join(room, "sheet.html");
  fs.writeFileSync(file, sheetHtml(manifestOf({ at: "/ceník-řemesla" }), room));
  assert.deepEqual(await fontsOf(conf, file, "figcaption span"), [["DejaVuSansMono"]]);
});

test("a demo's address and key caption come whole out of one font that has their accents, also where the computer's first font is one made for Japanese", accents, async (t) => {
  const room = roomFor(t);
  const conf = computerWith(room, JAPANESE, "DejaVu Sans");
  const file = path.join(room, "demo.html");
  fs.writeFileSync(file, demoHtml("https://xn--ekerleme-mwb.example/cen%C3%ADk-%C5%99emesla", "Ź"));
  assert.deepEqual(await fontsOf(conf, file, "#addr", "#key"), [["DejaVuSans"], ["DejaVuSans-Bold"]]);
});

test("a sheet's name and a demo's key in another script come in the bold face", scripts, async (t) => {
  const room = roomFor(t);
  const conf = computerWith(room, "DejaVu Sans", "Noto Sans Arabic", "Noto Sans Thai", JAPANESE);
  for (const [word, family] of [["مخبز", "NotoSansArabic"], ["ทอง", "NotoSansThai"], ["パン", "NotoSansCJKjp"]]) {
    const file = path.join(room, `${family}.html`);
    fs.writeFileSync(file, sheetHtml(manifestOf({ site: `Luma ${word}` }), room));
    assert.deepEqual(await fontsOf(conf, file, "h1"), [["DejaVuSans-Bold", `${family}-Bold`]]);
    fs.writeFileSync(file, demoHtml("https://acme.example/", `Ctrl ${word}`));
    assert.deepEqual(await fontsOf(conf, file, "#key"), [["DejaVuSans-Bold", `${family}-Bold`]]);
  }
});

test("a sheet draws a name and a path in signs alone as the page's language does", () => {
  const families = (lang) => [...sheetHtml({ ...manifestOf({ site: "三菱電機", at: "/大山" }), lang }, os.tmpdir()).matchAll(/font(?:-family)?:[^;}]*?"Noto Sans CJK (\w+)"/g)].map(([, one]) => one);
  assert.deepEqual(["ja", "", undefined].map(families), [["JP", "JP"], ["TC", "SC"], ["TC", "SC"]]);
});

test("a sheet and a demo name no family for words that need none, and each list goes by its own words", () => {
  const listsOf = (html) => [...html.matchAll(/font(?:-family)?:([^;}]*(?:sans-serif|monospace))[;}]/g)].map(([, list]) => list);
  const room = os.tmpdir();
  assert.deepEqual(listsOf(sheetHtml(manifestOf({ at: "/prices" }), room)).slice(0, 2), [`${FONTS}Helvetica,Arial,sans-serif`, "16px ui-monospace,SFMono-Regular,Menlo,monospace"]);
  const [name, where] = listsOf(sheetHtml(manifestOf({ at: "/fiyatlandırma" }), room));
  assert.equal(name, `${FONTS}Helvetica,Arial,sans-serif`);
  assert.match(where, /Menlo,"DejaVu Sans Mono",/);
  const demo = (url, label) => listsOf(demoHtml(url, label));
  assert.deepEqual(demo("https://acme.example/a", "⌘ K").map((list) => list.replace(/^.*?-apple/, "-apple")), Array(2).fill(`${FONTS}"Helvetica Neue",Arial,sans-serif`));
  assert.deepEqual(demo("https://acme.example/fiyatland%C4%B1rma", "⌘ K").map((list) => list.includes("DejaVu")), [true, false]);
});

test("a sheet's head and a demo's bar show a host as a browser does, and keep one coded that mixes Latin letters with Cyrillic ones", () => {
  assert.match(sheetHtml(manifestOf({ site: "", host: "https://www.şekerleme.com" }), os.tmpdir()), /<h1>şekerleme\.com<\/h1><span>şekerleme\.com<\/span>/);
  assert.equal(addressOf("https://www.şekerleme.com:8443/fiyat/"), "şekerleme.com:8443/fiyat");
  assert.equal(addressOf("https://пример.рф/"), "пример.рф");
  // The first letter is Cyrillic or Greek, the others are Latin.
  assert.equal(addressOf("https://\u0430pple.com/"), "xn--pple-43d.com");
  assert.equal(addressOf("https://shop.\u03b1pple.com:3000/a"), "shop.xn--pple-zld.com:3000/a");
  // Browsers leave these coded too: a sign like a slash, a small capital, an emoji, Latin letters with
  // one of Cherokee, and only Cyrillic letters that look like Latin ones.
  for (const name of ["acme.com\u2044login.example", "\u0280esmi.com", "\u{1f4a9}.la", "\uab8bello.com", "\u0430\u0440\u0440\u04cf\u0435.com"]) assert.equal(addressOf(`https://${name}:3000/`), new URL(`https://${name}:3000/`).host, name);
  for (const name of ["сухо.ru", "дом.com", "ひだ・まり.jp", "東京shop.jp", "col·legi.cat"]) assert.equal(addressOf(`https://${name}/`), name);
});
