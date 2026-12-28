"use strict";

// The fonts and the style sheets of a page's own that the site answers with an
// error status: every visitor may see the page without them, so they stop
// nothing, and the notes of a run and of a demo say so once (see missing() in
// page.js and missingNote() in shots.js). The words first, with no browser,
// then what a real headless one tells (skipped when none is installed).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { takeShots, missingFiles, missingNote, DEVICES } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { makeDemo, refusalNotes } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { watchFiles, watchRequests, waitForFonts } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { findChrome, launch, openTab, closeTab, navigate } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { ffmpeg } = require("./demo-helpers");
const { serve, tempProblem, missingOnCi } = require("./helpers");
const { tempDir, filesTab } = require("./shots-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || tempProblem();
const noDemo = noBrowser || (!ffmpeg && "no ffmpeg installed");
test.beforeEach(() => setTimeLimit(300_000));

const SITE = "https://acme.example/";
const font = (name, more = {}) => ({ kind: "font", families: [name], url: `${SITE}${name.toLowerCase()}.woff2`, status: 404, page: SITE, more: 0, ...more });
const sheet = (name, more = {}) => ({ kind: "style sheet", url: `${SITE}${name}.css`, status: 404, page: SITE, ...more });
const GONE = "a file that answered 404 or 410 is not at its address, or the address in the page or its style sheet is wrong";
const REFUSED = "a file the site refused here may come in a visitor's own browser";

test("a missing font is told by its family, its address and its status, and a missing style sheet by its address and its status, one the site refused here in other words, and what a site wrote is cut and stays in its quotes", () => {
  const its = { whose: "its " };
  assert.equal(missingNote(font("Slab"), its), `its font "Slab" is missing: ${SITE}slab.woff2 answered 404, and words set in it stand in another font`);
  assert.equal(missingNote(font("Slab", { status: 410, more: 2 }), its), `its font "Slab" is missing: ${SITE}slab.woff2 answered 410 (and 2 more of its files an error too), and words set in it stand in another font`);
  for (const status of [401, 403, 429, 503]) assert.equal(missingNote(font("Slab", { status }), its), `the site refused its font "Slab" here: ${SITE}slab.woff2 answered ${status}, and words set in it stand in another font`);
  assert.equal(missingNote(sheet("s"), its), `its style sheet ${SITE}s.css is missing: it answered 404, and its pictures show the page without it`);
  assert.equal(missingNote(sheet("s", { status: 403 }), its), `the site refused its style sheet ${SITE}s.css here: it answered 403, and its pictures show the page without it`);
  assert.equal(missingNote(font("A", { families: ["A", "B", "C", "D", "E"] }), its), `its fonts "A", "B", "C" and 2 more are missing: ${SITE}a.woff2 answered 404, and words set in them stand in another font`);
  assert.match(missingNote(font("x", { families: ['Say "hi" `run`\n\u202eand go'] }), its), /^its font "Say \\"hi\\" \\`run\\` \?and go" is missing: /);
  const long = `${SITE}${"f".repeat(5_000)}`;
  assert.ok(missingNote(font("Slab", { url: long }), its).includes(` ${long.slice(0, 200)} answered`));
  assert.ok(!missingNote(sheet("s", { url: "https://ann:s3cret@acme.example/s.css" }), its).includes("s3cret"));
});

test("a run says a missing file whole on the first page it is missing on, names that page on the others, says it once for a page however many windows it was missing in, and what to do about it once", () => {
  const files = missingFiles();
  assert.equal(files.runNote(5), "");
  const pages = [1, 2, 3, 4, 5].map((n) => ({ n, slug: n === 1 ? "home" : `p${n}` }));
  const said = pages.map((page) => [files.notes(page, [font("Slab", { url: `${SITE}${page.n}.woff2` })]), files.notes(page, [font("Slab")])]);
  assert.deepEqual(said, [[[`its font "Slab" is missing: ${SITE}1.woff2 answered 404, and words set in it stand in another font`], []], ...[2, 3, 4, 5].map(() => [['its font "Slab" is missing, as on 01 home'], []])]);
  assert.equal(files.runNote(5), `The pictures lack the font "Slab" (${SITE}1.woff2 answered 404) on 5 of 5 pages. Tell the person before the pictures are used: ${GONE}.`);
  // Three of a page are named and the rest counted, in the run's note too.
  const many = missingFiles();
  const five = [...["a", "b"].map((name) => sheet(name)), ...["C", "D", "E"].map((name) => font(name, { status: 403 }))];
  const notes = many.notes(pages[0], five);
  assert.equal(notes.length, 4);
  assert.equal(notes[3], "2 more of its style sheets and fonts answered with an error status");
  assert.equal(many.runNote(1), `The pictures lack the style sheet ${SITE}a.css (it answered 404) on 1 of 1 page, the style sheet ${SITE}b.css (it answered 404) on 1 of 1 page, the font "C" (${SITE}c.woff2 answered 403) on 1 of 1 page and 2 more. Tell the person before the pictures are used: ${GONE}; ${REFUSED}.`);
});

test("a demo says each missing file once, with the first page and how many more, and what to do about them once", () => {
  const on = (page, one) => ({ ...one, page: `${SITE}${page}` });
  assert.deepEqual(refusalNotes({ missing: [on("", sheet("s", { status: 503 })), on("", font("Slab")), on("a", font("Slab")), on("b", font("Slab")), on("b", font("Slab"))] }), [
    `The site refused the style sheet ${SITE}s.css of ${SITE} here: it answered 503, and the video shows the page without it.`,
    `The font "Slab" of ${SITE} and 2 more pages is missing: ${SITE}slab.woff2 answered 404, and words set in it stand in another font.`,
    `Tell the person before the video is used: ${GONE}; ${REFUSED}.`,
  ]);
  const notes = refusalNotes({ missing: Array.from({ length: 8 }, (_, i) => font(`F${i}`)) });
  assert.equal(notes.length, 7);
  assert.equal(notes[5], "3 more of the pages' style sheets and fonts answered with an error status.");
});

// The watch alone, told of requests as the browser tells of them.
test("the watch of a page's own files keeps the style sheets the site answered with an error status, each once, by the address the page asked for, and none that a sign-in gave after all, of a frame, or of another kind", () => {
  const { tab, tell } = filesTab();
  const files = watchFiles(tab);
  const shown = (url, loaderId) => tell("Page.frameNavigated", { frame: { id: "main", url, loaderId } });
  let n = 0;
  const ask = (url, { type = "Stylesheet", frameId = "main" } = {}) => {
    const requestId = `r${++n}`;
    tell("Network.requestWillBeSent", { requestId, frameId, type, request: { url } });
    return requestId;
  };
  const extra = (requestId, statusCode) => tell("Network.responseReceivedExtraInfo", { requestId, statusCode });
  const answer = (requestId, status) => tell("Network.responseReceived", { requestId, response: { status } });
  shown(SITE, "L1");
  for (const [url, options] of [["b.css"], ["a.css"], ["a.css"], ["app.js", { type: "Script" }], ["i.png", { type: "Image" }], ["d.json", { type: "Fetch" }], ["frame.css", { frameId: "other" }]]) {
    const id = ask(`${SITE}${url}`, options);
    extra(id, 404);
    answer(id, 404);
    tell("Network.loadingFailed", { requestId: id, errorText: "net::ERR_ABORTED" });
  }
  // A status that comes after the failure, as for a file of another origin.
  const late = ask("https://cdn.example/late.css");
  tell("Network.loadingFailed", { requestId: late, errorText: "net::ERR_FAILED" });
  extra(late, 403);
  // One a redirect sent to the site's page for what it does not have.
  const moved = ask(`${SITE}moved.css`);
  tell("Network.requestWillBeSent", { requestId: moved, frameId: "main", type: "Stylesheet", request: { url: `${SITE}404` }, redirectResponse: { status: 302 } });
  answer(moved, 404);
  // Asked for a sign-in and then given, its 401 told before the answer and after it.
  const signed = ask(`${SITE}signed.css`);
  extra(signed, 401);
  answer(signed, 200);
  const signedLate = ask(`${SITE}signed-late.css`);
  answer(signedLate, 200);
  extra(signedLate, 401);
  // Asked for again by the page, and given then.
  answer(ask(`${SITE}again.css`), 503);
  answer(ask(`${SITE}again.css`), 200);
  const told = files.missing();
  assert.deepEqual(told.map((one) => [one.kind, one.url, one.status, one.page]), [[`${SITE}a.css`, 404], [`${SITE}b.css`, 404], [`${SITE}moved.css`, 404], ["https://cdn.example/late.css", 403]].map(([url, status]) => ["style sheet", url, status, SITE]));
  assert.equal(told.over, false);
  assert.deepEqual(files.lost(), []);
  // Of the document shown, or of the ones asked for.
  shown(`${SITE}next`, "L2");
  assert.deepEqual(files.missing(), []);
  assert.equal(files.missing(new Set([1])).length, 4);
  // As many as the watch keeps, 1,000, the five of the first page among them.
  for (let i = 0; i < 1_200; i++) answer(ask(`${SITE}${i}.css`), 404);
  assert.deepEqual([files.missing().length, files.missing().over], [995, true]);
});

// A font of 836 bytes whose every letter is one box, made for this test.
const FONT = Buffer.from("AAEAAAAKAIAAAwAgT1MvMml5Tv0AAACsAAAAYGNtYXAAXwGeAAABDAAAAOpnbHlmB3wKoAAAAfgAAABIaGVhZGFuQ6EAAAJAAAAANmhoZWEFegH3AAACeAAAACRobXR4BLAAyAAAApwAAAAIbG9jYQAkABIAAAKkAAAABm1heHAABAAFAAACrAAAACBuYW1lA6oTcgAAAswAAABWcG9zdAADAAAAAAMkAAAAIAAEAlgBkAAFAAACigK8AAAAjAKKArwAAAHgADIA+gAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAABCT1ggAEAAIAB+AyD/OAAAAyAAyAAAAAEAAAAAAfQCvAAAACAAAQAAAAEAAwABAAAADAAEAN4AAAAEAAQAAQAAAH7//wAAACD//wAAAAEABAAAAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAAAAEAZAAAAfQCvAADAAABAQEBAGQAAAGQAAAAAAK8AAD9RAAAAAEAZAAAAfQCvAADAAABAQEBAGQAAAGQAAAAAAK8AAD9RAAAAAEAAAABAAAAAAAAXw889QADA+gAAAAAAAAAAAAAAAAAAAAAAGQAAAH0ArwAAAAIAAIAAAAAAAAAAQAAAyD/OAAAAlgAZABkAfQAAQAAAAAAAAAAAAAAAAAAAAICWABkAlgAZAAAABIAJAAAAAEAAAACAAQAAQAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAEADYAAwABBAkAAQAGAAAAAwABBAkAAgAOAAYAAwABBAkABAAGABQAAwABBAkABgAGABoAQgBvAHgAUgBlAGcAdQBsAGEAcgBCAG8AeABCAG8AeAAAAAMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", "base64");
const html = (title, head, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body><h1><a href="/">${title}</a></h1>${body}</body></html>`;

// A site whose pages and files are `answers`, by path, each a text, its type
// told by its ending, or a function; a font "ok" comes, one of the statuses
// 401, 403, 410 and 503 answers it, and anything else 404.
async function fontSite(answers) {
  const asked = [];
  const { server, origin } = await serve((req, res) => {
    asked.push(req.url);
    const at = req.url.split("?")[0];
    const send = (status, type, body, headers = {}) => res.writeHead(status, { "Content-Type": type, ...headers }).end(body);
    if (typeof answers[at] === "function") return answers[at](req, res);
    if (answers[at]) return send(200, at.endsWith(".css") ? "text/css" : "text/html; charset=utf-8", answers[at]);
    if (/^\/ok/.test(at)) return send(200, "font/ttf", FONT, { "Access-Control-Allow-Origin": "*" });
    const [, status] = /^\/(401|403|410|503)/.exec(at) || [];
    send(Number(status) || 404, "text/html", "<h1>Not here</h1>");
  });
  return { server, origin, asked };
}

// What the watch of a tab says of each page of a site: its missing files, as
// [families or address, address's path, status].
async function missingOn(site, paths) {
  const chrome = await launch({ guard: await guardFor(site.origin) });
  const found = {};
  try {
    for (const at of paths) {
      const tab = await openTab(chrome, DEVICES.desktop);
      try {
        await watchRequests(tab);
        const files = watchFiles(tab);
        await navigate(tab, `${site.origin}${at}`);
        await waitForFonts(tab);
        await files.readMissing();
        found[at] = files.missing().map((one) => [one.families ? one.families.join("+") : "sheet", new URL(one.url).pathname, one.status, ...(one.more ? [one.more] : [])]);
      } finally {
        await closeTab(chrome, tab);
      }
    }
  } finally {
    await chrome.close();
  }
  return found;
}

const face = (family, src, more = "") => `@font-face{font-family:${family};src:${src};${more}}`;
const url = (...files) => files.map((file) => `url(${file})`).join(",");

test("a browser tells the fonts a page's shown words went without: of a face none of whose sources came, brought together with its address through the rules of its style sheets, imported, in a media rule or added by a script, and of no other", { skip: noBrowser, timeout: 200_000 }, async (t) => {
  const site = await fontSite({
    // A face in a media rule, a local source first, a part after # in its
    // address, and a weight of its own missing too.
    "/slab": html("Slab", "<link rel=stylesheet href=/slab.css>", "<p>Words</p>"),
    "/slab.css": `@media screen{${face('"Roboto Slab"', 'local("None such"),url(/slab.woff2?v=1#iefix) format("woff2")', "font-weight:200 500")}}${face("'Roboto Slab'", url("/slab-bold.woff2"), "font-weight:600 900")}body{font-family:"Roboto Slab",sans-serif}`,
    // The second source came.
    "/second": html("Second", `<style>${face("Two", url("/two.woff2", "/ok.woff2"))}body{font-family:Two}</style>`, "<p>Words</p>"),
    // Faces that no shown words need: never asked for, asked for by a script
    // alone, and by words that are not shown.
    "/unneeded": html("Unneeded", `<style>${["A", "B", "C"].map((name) => face(name, url(`/${name}.woff2`))).join("")}.c{font-family:C;visibility:hidden}</style>`, '<p class="c">Hidden</p><script>document.fonts.load("1em B")</script>'),
    // An icon's sign, a field's words, and a shadow tree's.
    "/signs": html("Signs", `<style>${["Icon", "Field", "Shade"].map((name) => face(name, url(`/${name}.woff2`))).join("")}.i::before{content:"\\2605";font-family:Icon}input{font-family:Field}</style>`, '<i class="i"></i><input placeholder="Your name"><div id="s"></div><script>s.attachShadow({mode:"open"}).innerHTML="<p style=font-family:Shade>Shade</p>"</script>'),
    // A rule imported, one a script added, and a missing import.
    "/ways": html("Ways", `<style>@import "/deep/in.css";@import "/gone.css";.a{font-family:Imported}.b{font-family:Added}</style>`, `<p class="a">A</p><p class="b">B</p><script>const s = document.head.appendChild(document.createElement("style")); s.sheet.insertRule("@font-face{font-family:Added;src:url(added.woff2)}")</script>`),
    "/deep/in.css": face("Imported", url("font.woff2")),
    // Refused, and told gone.
    "/refused": html("Refused", `<style>${face("Kept", url("/403.woff2"))}${face("Gone", url("/410.woff2"))}.a{font-family:Kept}.b{font-family:Gone}</style><link rel=stylesheet href=/503.css>`, '<p class="a">A</p><p class="b">B</p>'),
    // Of a range of letters, the one the page has none of is not asked for.
    "/range": html("Range", `<style>${face("Part", url("/latin.woff2"), "unicode-range:U+0-FF")}${face("Part", url("/greek.woff2"), "unicode-range:U+370-3FF")}body{font-family:Part}</style>`, "<p>Words</p>"),
    // Fonts and style sheets of a frame are its own.
    "/holds": html("Holds", "", '<iframe src="/slab"></iframe>'),
    // An address a redirect leads to a page for what is not there.
    "/led": html("Led", `<style>${face("Led", url("/led.woff2"))}body{font-family:Led}</style>`, "<p>Words</p>"),
    "/led.woff2": (req, res) => res.writeHead(302, { Location: "/nowhere" }).end(),
    // A script's pictures, data and scripts that are missing are not told.
    "/others": html("Others", '<script src="/x.js"></script>', '<img src="/x.png" alt=""><script>fetch("/x.json")</script>'),
  });
  t.after(() => {
    site.server.close();
    site.server.closeAllConnections();
  });
  assert.deepEqual(await missingOn(site, ["/slab", "/second", "/unneeded", "/signs", "/ways", "/refused", "/range", "/holds", "/led", "/others"]), {
    "/slab": [["Roboto Slab", "/slab-bold.woff2", 404, 1]],
    "/second": [],
    "/unneeded": [],
    "/signs": [["Field", "/Field.woff2", 404], ["Icon", "/Icon.woff2", 404], ["Shade", "/Shade.woff2", 404]],
    "/ways": [["sheet", "/gone.css", 404], ["Added", "/added.woff2", 404], ["Imported", "/deep/font.woff2", 404]],
    "/refused": [["sheet", "/503.css", 503], ["Gone", "/410.woff2", 410], ["Kept", "/403.woff2", 403]],
    "/range": [["Part", "/latin.woff2", 404]],
    "/holds": [],
    "/led": [["Led", "/led.woff2", 404]],
    "/others": [],
  });
  // The browser asked for the first source, and for the script's font.
  for (const at of ["/two.woff2", "/B.woff2"]) assert.ok(site.asked.includes(at), at);
});

// What is missing and leaves the page as it is would be a fault told that the
// pictures do not have, and what words stand in another font for is told wherever
// they are drawn.
test("a browser tells no style sheet its window has no use for and no font declared twice of which one came, and tells the fonts of the words in a component's slot, of a first letter, a placeholder and a list's numbers, those a redirected style sheet names, and all of many", { skip: noBrowser, timeout: 120_000 }, async (t) => {
  const word = (name, more = "") => `<p style="font-family:${name}"${more}>Words</p>`;
  const many = Array.from({ length: 120 }, (_, i) => `F${String(i).padStart(3, "0")}`);
  const site = await fontSite({
    // For print, another width, an alternate one, one preloaded alone and an
    // import for print; and those of use: one that is asked for late, by its
    // script, and an import.
    "/sheets": html("Sheets", `<link rel=stylesheet media=print href=/print.css><link rel=stylesheet media="(max-width: 500px)" href=/narrow.css><link rel="alternate stylesheet" title=Other href=/other.css><link rel=preload as=style href=/early.css><link rel=stylesheet media=print onload="this.media='all'" href=/late.css><style>@import "/paper.css" print;@import "/in.css";</style>`, "<p>Words</p>"),
    // Two sheets that declare one font, the later one's file gone.
    "/twice": html("Twice", `<style>${face("Dup", url("/ok.woff2"))}</style><style>${face("Dup", url("/dup.woff2"))}body{font-family:Dup}</style>`, "<p>Words</p>"),
    // A component that draws the page's words in its own font, a first letter,
    // a placeholder and numbers of theirs; and words of a font that are drawn
    // in another: a component's, a page's whose paragraphs have their own, and
    // a list's with dots.
    "/parts": html("Parts", `<style>${["Slot", "Cap", "Hint", "Count", "Host", "All", "Dots"].map((name) => face(name, url(`/${name}.woff2`))).join("")}.c::first-letter{font-family:Cap}input::placeholder{font-family:Hint}ol li::marker{font-family:Count}ul li::marker{font-family:Dots}x-card{font-family:Host}.a{font-family:All}.a p,li,input{font-family:serif}</style>`, `<x-card>Words</x-card><p class="c">Once</p><input placeholder="Your name"><ol><li>One</li></ol><ul><li>Two</li></ul><div class="a"><p>Three</p></div><script>customElements.define("x-card", class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = '<div style="font-family:Slot"><slot></slot></div>'; } }); for (const name of ["Host", "All", "Dots"]) document.fonts.load("1em " + name);</script>`),
    // Its address leads elsewhere, where it names its font from.
    "/moved": html("Moved", "<link rel=stylesheet href=/latest/kit.css>", "<p>Words</p>"),
    "/latest/kit.css": (req, res) => res.writeHead(302, { Location: "/v3/css/kit.css" }).end(),
    "/v3/css/kit.css": `${face("Moved", url("../fonts/moved.woff2?v=2"))}body{font-family:Moved}`,
    "/many": html("Many", `<style>${many.map((name) => face(name, url(`/${name}.woff2`))).join("")}</style>`, many.map((name) => word(name)).join("")),
  });
  t.after(() => {
    site.server.close();
    site.server.closeAllConnections();
  });
  const found = await missingOn(site, ["/sheets", "/twice", "/parts", "/moved", "/many"]);
  assert.deepEqual(found["/many"].map(([name]) => name), many);
  delete found["/many"];
  assert.deepEqual(found, {
    "/sheets": [["sheet", "/in.css", 404], ["sheet", "/late.css", 404]],
    "/twice": [],
    "/parts": ["Cap", "Count", "Hint", "Slot"].map((name) => [name, `/${name}.woff2`, 404]),
    "/moved": [["Moved", "/v3/fonts/moved.woff2", 404]],
  });
  for (const at of ["/print.css", "/narrow.css", "/other.css", "/early.css", "/paper.css", "/dup.woff2", "/Host.woff2", "/All.woff2", "/Dots.woff2"]) assert.ok(site.asked.includes(at), at);
});

// The rules of a style sheet of another origin are not the page's to read, and
// a face a script made is in none.
test("a font missing from a style sheet of another origin, or of a face a script made, is told by its family and its address too", { skip: noBrowser, timeout: 120_000 }, async (t) => {
  const site = await fontSite({
    "/far": (req, res) => res.writeHead(200, { "Content-Type": "text/html" }).end(html("Far", `<link rel=stylesheet href="http://localhost:${req.headers.host.split(":")[1]}/far.css">`, "<p>Words</p>")),
    "/far.css": `${face("Far", url("far.woff2"))}body{font-family:Far}`,
    "/made": html("Made", "", '<p style="font-family:Made">Words</p><script>document.fonts.add(new FontFace("Made", "url(/made.woff2)"))</script>'),
  });
  t.after(() => {
    site.server.close();
    site.server.closeAllConnections();
  });
  assert.deepEqual(await missingOn(site, ["/far", "/made"]), { "/far": [["Far", "/far.woff2", 404]], "/made": [["Made", "/made.woff2", 404]] });
});

test("a site without its font and one of its style sheets is taken whole, and SCREENSHOTS.md, manifest.json, steps.json and the last lines say so", { skip: noDemo, timeout: 280_000 }, async (t) => {
  const pages = ["Pricing", "Team"];
  const head = '<link rel="stylesheet" href="/site.css">';
  const site = await fontSite({
    "/": html("Home", head, `<p>What Home says</p><nav>${pages.map((name) => `<a href="/${name.toLowerCase()}">${name}</a>`).join(" ")}</nav>`),
    ...Object.fromEntries(pages.map((name) => [`/${name.toLowerCase()}`, html(name, `${head}${name === "Team" ? '<link rel="stylesheet" href="/team.css">' : ""}`, `<p>What ${name} says</p>${name === "Team" ? `<button onclick="document.body.insertAdjacentHTML('beforeend', '<p style=font-family:Late>More</p>')">More</button><style>${face("Late", url("/late.woff2"))}</style>` : ""}`)])),
    "/site.css": `${face('"Roboto Slab"', url("/slab.woff2"))}body{font-family:"Roboto Slab",sans-serif}`,
  });
  const dir = tempDir();
  t.after(() => {
    site.server.close();
    site.server.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { manifest } = await takeShots(`${site.origin}/`, { dir: path.join(dir, "shots"), pages: 3, sizes: "desktop,mobile", theme: "both" });
  const whole = `its font "Roboto Slab" is missing: ${site.origin}/slab.woff2 answered 404, and words set in it stand in another font`;
  assert.deepEqual(manifest.pages.map((page) => [page.title, page.shots.length, page.notes]), [
    ["Home", 4, [whole]],
    ["Pricing", 4, ['its font "Roboto Slab" is missing, as on 01 home']],
    ["Team", 4, [`its style sheet ${site.origin}/team.css is missing: it answered 404, and its pictures show the page without it`, 'its font "Roboto Slab" is missing, as on 01 home']],
  ]);
  const note = `The pictures lack the font "Roboto Slab" (${site.origin}/slab.woff2 answered 404) on 3 of 3 pages and the style sheet ${site.origin}/team.css (it answered 404) on 1 of 3 pages. Tell the person before the pictures are used: ${GONE}.`;
  assert.equal(manifest.notes[0], note);
  assert.ok(fs.readFileSync(path.join(dir, "shots", "SCREENSHOTS.md"), "utf8").includes(`- Notes: ${whole}\n`));
  // A demo that goes from one page to another tells the first one's too, and
  // the font of words a step brought there.
  const steps = path.join(dir, "steps.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /team\n  - click: button\n  - wait: 1\n  - visit: /\n");
  const demo = await makeDemo(`${site.origin}/`, { dir: path.join(dir, "demo"), steps, gif: false });
  assert.deepEqual(demo.manifest.notes.slice(0, 4), [
    `The style sheet ${site.origin}/team.css of ${site.origin}/team is missing: it answered 404, and the video shows the page without it.`,
    `The font "Late" of ${site.origin}/team is missing: ${site.origin}/late.woff2 answered 404, and words set in it stand in another font.`,
    `The font "Roboto Slab" of ${site.origin}/team and 1 more page is missing: ${site.origin}/slab.woff2 answered 404, and words set in it stand in another font.`,
    `Tell the person before the video is used: ${GONE}.`,
  ]);
});
