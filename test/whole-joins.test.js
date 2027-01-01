"use strict";

// Where the screens of a whole page are joined, in a real headless browser (skipped
// when none is installed): under a grain the page pins over itself, on a soft ground
// it pins behind itself, inside a frame round the screen, between a quote and the
// name under it, at the limit, at 2x. And a page whose cookie wall kept it from
// scrolling, and one whose wall is left where it is.

const assert = require("node:assert/strict");
const test = require("node:test");
const { findChrome } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { clean } = require("../skills/easyscreenshotkit/scripts/lib/clean");
const { sleep } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { tempProblem, missingOnCi } = require("./helpers");
const { SCREEN, wholeOf, blocks, sameColor, colorsOf, BLUE, YELLOW, RED, GREEN, GREY, box, span, blocksAt } = require("./whole-helpers");

// On CI a browser this machine lacks fails the file here.
missingOnCi();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || tempProblem();

// A box as large as the screen over the page, each of its points black or white at a
// strength of 8 of 255, and the same each time.
const GRAIN = `<div id="noise" style="position:fixed;inset:0;pointer-events:none;z-index:5"></div>
  <script>{
    const sheet = Object.assign(document.createElement("canvas"), { width: 800, height: 600 }), pen = sheet.getContext("2d"), all = pen.createImageData(800, 600);
    for (let i = 0, seed = 1; i < all.data.length; i += 4) { seed = (seed * 48271) % 2147483647; all.data.fill(seed % 2 ? 255 : 0, i, i + 3); all.data[i + 3] = 8; }
    pen.putImageData(all, 0, 0);
    noise.style.backgroundImage = "url(" + sheet.toDataURL() + ")";
  }</script>`;
const WALL = (inner) => `<div id="wall" style="position:fixed;inset:0;z-index:9;background:rgba(0,0,0,.5)">${inner}</div>`;
const DIALOG = `<div role="dialog" style="position:absolute;left:250px;top:200px;width:300px;height:200px;background:rgb(${YELLOW})"><p>We use cookies to see what people read.</p><button>Accept all</button></div>`;

test("a demo across a join under a faint grain the page pins over itself comes out as of one moment, and the page beside it in order", { skip: noBrowser, timeout: 120_000 }, async () => {
  const png = await wholeOf(`${blocks(24)}<div id="demo" style="position:absolute;left:100px;top:480px;width:500px;height:300px"></div>${GRAIN}
    <script>let n = 0; setInterval(() => { n++; demo.style.background = "rgb(" + (n * 9) % 250 + ", 250, " + (n * 5) % 250 + ")"; }, 120);</script>`);
  assert.equal(png.height, 2400);
  const seen = Array.from({ length: 296 }, (_, i) => png.pixel(300, 482 + i));
  // The grain alone moves each of them by 8 at most.
  for (const k of [0, 2]) assert.ok(Math.max(...seen.map((color) => color[k])) - Math.min(...seen.map((color) => color[k])) <= 10, `from ${seen[0]} to ${seen.at(-1)}`);
  blocksAt(png, "beside it", 0, 24, { x: 50, by: 9 });
});

// The same to the eye a quarter of a screen higher up, and another on each whole one.
test("a page on a soft ground pinned behind it has no edge where its screens are joined, whatever draws it, and gets three looks higher up at most", { skip: noBrowser, timeout: 240_000 }, async () => {
  const SPOT = "position:absolute;left:350px;top:120px;width:500px;height:360px;border-radius:50%;background:rgb(120, 120, 250);filter:blur(70px)";
  for (const [what, ground] of [
    ["a gradient", '<div style="position:fixed;inset:0;z-index:-1;background:linear-gradient(rgb(220, 220, 220), rgb(185, 185, 220))"></div>'],
    ["a blurred spot in it", `<div style="position:fixed;inset:0;z-index:-1"><i style="${SPOT}"></i></div>`],
    ["a blurred spot drawn by its ::before", `<style>#sky::before { content: ""; ${SPOT} }</style><div id="sky" style="position:fixed;inset:0;z-index:-1"></div>`],
  ]) {
    let pictures = 0;
    const png = await wholeOf(`${ground}<main style="width:200px">${blocks(30)}</main>`, undefined, {
      first: async (tab) => {
        const send = tab.send;
        tab.send = (method, ...rest) => {
          if (method === "Page.captureScreenshot") pictures++;
          return send.call(tab, method, ...rest);
        };
      },
    });
    assert.equal(png.height, 3000, what);
    blocksAt(png, what, 0, 30, { x: 100 });
    for (let y = 1; y < 3000; y++) assert.ok(Math.abs(png.pixel(600, y)[0] - png.pixel(600, y - 1)[0]) <= 4, `${what}, an edge at row ${y}: from ${png.pixel(600, y - 1)} to ${png.pixel(600, y)}`);
    // Seven screens, and two pictures more for each look.
    assert.ok(pictures <= 13, `${what}: ${pictures} pictures`);
  }
});

test("a frame the page pins round the screen stands round the whole page, with no line of it where its screens are joined", { skip: noBrowser, timeout: 120_000 }, async () => {
  const png = await wholeOf(`<style>body::before { content: ""; position: fixed; z-index: 9; inset: 0; border: 14px solid rgb(${RED}) }</style>${blocks(20)}`);
  const rows = Array.from({ length: png.height }, (_, y) => y).filter((y) => sameColor(png.pixel(400, y), RED));
  assert.deepEqual([png.height, rows.length, rows[13], rows[14]], [2000, 28, 13, 1986], `${rows}`);
  assert.deepEqual(span(png, RED, 5), [0, 2000, 2000]);
});

// Drawn in white between the two, the join had nothing that moved across it.
test("a quote and the name under it that change together as the page scrolls come from one moment", { skip: noBrowser, timeout: 120_000 }, async () => {
  const line = (id) => `<p id="${id}" style="margin:0;height:70px;font:700 60px/70px monospace;color:#000">MMMMMMMMMM</p>`;
  const png = await wholeOf(`<div style="height:480px"></div>${line("said")}<div style="height:80px"></div>${line("who")}<div style="height:1300px"></div>
    <script>addEventListener("scroll", () => { said.textContent = who.textContent = "MM"; });</script>`);
  assert.equal(png.height, 2000);
  const long = (top) => Array.from({ length: 70 * 50 }, (_, i) => png.pixel(150 + (i % 50), top + Math.floor(i / 50))).some((color) => color[0] < 100);
  assert.deepEqual([long(480), long(630)].filter(Boolean).length % 2, 0, `the quote is the ${long(480) ? "first" : "second"} one, the name under it the other's`);
});

test("a page that goes on past the limit ends without the bar it pins at the screen's foot", { skip: noBrowser, timeout: 120_000 }, async () => {
  let cut;
  // Lines of 7 px, no gap it could be cut in before the limit.
  const png = await wholeOf(`<div style="height:4000px;background:repeating-linear-gradient(rgb(${GREY}) 0 7px, rgb(${BLUE}) 7px 14px)"></div><nav style="position:fixed;left:0;right:0;bottom:0;height:40px;background:rgb(${GREEN})"></nav>`, async (ask, whole) => { cut = whole.cut; }, { maxHeight: 1500 });
  assert.deepEqual([cut, png.height, span(png, GREEN)], [{ why: "limit" }, 1500, []]);
  for (let y = 3; y < 1500; y += 7) assert.ok(sameColor(png.pixel(400, y), y % 14 < 7 ? GREY : BLUE), `row ${y}: ${png.pixel(400, y)}`);
});

test("a wall with a dialog that is left in the picture is on the first screen alone", { skip: noBrowser, timeout: 120_000 }, async () => {
  const png = await wholeOf(`${blocks(24)}${WALL(DIALOG)}`);
  assert.equal(png.height, 2400);
  assert.deepEqual(span(png, YELLOW, 540), [200, 400, 200]);
  blocksAt(png, "below the first screen", 700, 17, { from: 7 });
});

test("a wall beside its dialog that is left in the picture is on the first screen alone, and a film over all of the page that lets the pointer through on every one", { skip: noBrowser, timeout: 120_000 }, async () => {
  const veil = await wholeOf(`${blocks(24)}<div style="position:fixed;inset:0;background:rgba(0,0,0,.5)"></div>${DIALOG.replace("absolute", "fixed")}`);
  assert.deepEqual([veil.height, span(veil, YELLOW, 540)], [2400, [200, 400, 200]]);
  blocksAt(veil, "below the first screen", 700, 17, { from: 7 });

  const film = await wholeOf(`${box(GREY, 2400)}<div style="position:fixed;inset:0;pointer-events:none;background:rgba(0,0,0,.5)"></div>`);
  assert.deepEqual([film.height, span(film, GREY.map((one) => one / 2))], [2400, [0, 2400, 2400]]);
});

test("a page that held <html> and <body> at the height of the screen under its cookie wall is taken whole once that is gone", { skip: noBrowser, timeout: 120_000 }, async () => {
  for (const [what, style] of [["both held", "html, body { height: 100%; overflow: hidden }"], ["cut at the sides too", "html, body { height: 100%; overflow: hidden; overflow-x: clip } main { width: 1400px }"]]) {
    let cleaned;
    const png = await wholeOf(`<style>${style}</style><main>${blocks(24)}</main>${WALL(DIALOG)}`, async (ask) => assert.equal(await ask("document.documentElement.scrollWidth > innerWidth && getComputedStyle(document.documentElement).overflowX === 'auto'"), false, what), {
      first: async (tab) => { cleaned = await clean(tab, { viewport: { width: SCREEN.width, height: SCREEN.height } }); },
    });
    assert.deepEqual([cleaned.hidden, cleaned.unlocked, png.height], [1, true, 2400], what);
    blocksAt(png, what, 0, 24);
  }
});

test("a page at 2x with a film taller than the screen, parts that stick, one of them in an element of its own, and a ground fixed to the screen comes out whole, and is as it was after", { skip: noBrowser, timeout: 150_000 }, async () => {
  const SUNK = [90, 0, 90];
  const ends = [];
  const png = await wholeOf(
    `<style>html { scroll-snap-type: y mandatory } main > * { scroll-snap-align: start }</style>
    <nav id="menu" style="position:fixed;z-index:3;left:0;top:0;width:100%;height:50px;background:rgb(${RED})"></nav>
    <nav id="bar" style="position:fixed;z-index:3;left:0;bottom:0;width:100%;height:40px;background:rgb(${GREEN})"></nav>
    <main>${blocks(3)}<video id="film" muted autoplay style="display:block;width:800px;height:700px;object-fit:fill;background:#000"></video>
    <div style="height:1000px;background:rgb(${GREY})">${box(YELLOW, 40, "position:sticky;top:0")}</div>
    <x-box style="display:block"></x-box>
    <section id="ground" style="height:1200px;background:linear-gradient(rgb(0, 0, 0), rgb(0, 0, 200)) fixed"></section>${blocks(3)}</main>
    <script>
      document.querySelector("x-box").attachShadow({ mode: "open" }).innerHTML = '<div style="height:1000px;background:rgb(${GREY})"><div id="in" style="position:sticky;top:0;height:40px;background:rgb(${SUNK})"></div></div>';
      const sheet = Object.assign(document.createElement("canvas"), { width: 80, height: 70 }), pen = sheet.getContext("2d");
      let n = 0;
      const draw = setInterval(() => { n++; pen.fillStyle = "rgb(250, " + (n * 6) % 250 + ", 0)"; pen.fillRect(0, 0, 80, 70); }, 40);
      const parts = [], tape = new MediaRecorder(sheet.captureStream(25), { mimeType: "video/webm" });
      tape.ondataavailable = (e) => parts.push(e.data);
      tape.onstop = () => { clearInterval(draw); film.src = URL.createObjectURL(new Blob(parts, { type: "video/webm" })); };
      tape.start();
      setTimeout(() => tape.stop(), 5000);
    </script>`,
    async (ask) => ends.push(await ask(`(() => {
      const inner = document.querySelector("x-box").shadowRoot.getElementById("in"), stuck = document.querySelector("main div[style*=sticky]");
      return [...[inner, stuck].map((el) => getComputedStyle(el).position + el.style.top), ...[menu, bar].map((el) => getComputedStyle(el).opacity), film.playbackRate, getComputedStyle(ground).backgroundAttachment, getComputedStyle(document.documentElement).scrollSnapType, scrollY].join();
    })()`)),
    {
      screen: { ...SCREEN, scale: 2 },
      first: async (tab, ask) => {
        for (let i = 0; i < 100 && !(await ask("film.readyState > 2 && !film.paused && film.currentTime > 0")); i++) await sleep(100);
        assert.equal(await ask("film.readyState > 2 && !film.paused"), true, "the film plays");
      },
    },
  );
  assert.deepEqual(ends, ["sticky0px,sticky0px,1,1,1,fixed,y mandatory,0"]);
  assert.deepEqual([png.width, png.height], [1600, 9000]);
  assert.deepEqual([span(png, RED, 800), span(png, YELLOW, 800), span(png, SUNK, 800), span(png, GREEN, 800)], [[0, 100, 100], [2000, 2080, 80], [4000, 4080, 80], [8920, 9000, 80]]);
  assert.equal(colorsOf(png, 800, 604, 1996).length, 1, `the film: ${colorsOf(png, 800, 604, 1996).slice(0, 6).join(" and ")}`);
  for (let i = 0; i < 2400; i += 7) assert.ok(Math.abs(png.pixel(800, 6000 + i)[2] - i / 12) <= 3, `row ${i} of the ground: ${png.pixel(800, 6000 + i)}`);
});
