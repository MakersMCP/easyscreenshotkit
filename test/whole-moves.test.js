"use strict";

// What a whole page's picture shows of a page that goes on by itself while it is
// taken: words a script moves in their own box, a live list, a heading that types
// its last word, a page that loads itself anew, a drawing that turns with the
// scroll, a story told over a picture that sticks.

const assert = require("node:assert/strict");
const test = require("node:test");
const { findChrome } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { sleep } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { metrics, walk, scrollTo } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { tempProblem, missingOnCi } = require("./helpers");
const { wholeOf, BLOCK, blocks, sameColor, colorsOf, BLUE, YELLOW, RED, GREY, box, span, blocksAt } = require("./whole-helpers");

// On CI a browser this machine lacks fails the file here.
missingOnCi();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || tempProblem();

// Told by where each of them stood, the page had moved, and a stretch of it was cut
// out or came twice.
test("what moves by itself in one part of a page takes no stretch out of it: a hero's words moved by their top, a live list, a news list, a side column that is pinned for a stretch", { skip: noBrowser, timeout: 240_000 }, async () => {
  const line = (i) => `<p style="margin:0;height:58px">line ${i}</p>`;
  const lines = Array.from({ length: 12 }, (_, i) => line(i)).join("");
  for (const [what, top, high] of [
    ["a hero's words moved by their top", `<section style="position:relative;height:600px;background:rgb(${GREY})"><div id="words" style="position:relative;height:200px">${box(YELLOW, 200)}</div><div id="more" style="position:relative;height:400px">${box(BLUE, 300)}</div></section>
      <script>addEventListener("scroll", () => { words.style.top = more.style.top = scrollY * 0.4 + "px"; });</script>`, 600],
    ["a live list", `<section id="list" style="height:600px;overflow:hidden">${lines}</section>
      <script>setInterval(() => { const one = list.lastElementChild; one.textContent = "line at " + Date.now(); list.prepend(one.cloneNode(true)); one.remove(); }, 90);</script>`, 600],
    ["a news list", `<section style="height:600px;overflow:hidden"><div id="news">${lines}${lines}</div></section>
      <script>let at = 0; setInterval(() => { at = (at + 7) % 700; news.style.marginTop = -at + "px"; }, 30);</script>`, 600],
  ]) {
    const png = await wholeOf(`${top}${blocks(24)}`);
    assert.equal(png.height, high + 2400, what);
    blocksAt(png, what, high, 24);
  }

  // Its menu leaves a box in its place as it is pinned, so the page moves once the kit has
  // put the menu back, and the column beside the page is nowhere in the page meanwhile.
  const side = await wholeOf(
    `<div id="room" style="display:none;height:80px"></div><header id="bar" style="height:80px;width:100%;background:rgb(${RED})"></header>
    <div style="display:flex"><main style="width:450px">${blocks(24)}</main><aside style="position:relative;width:350px"><div id="column" style="width:350px">${Array.from({ length: 6 }, () => box(YELLOW, 90, "margin-bottom:10px")).join("")}</div></aside></div>
    <script>addEventListener("scroll", () => {
      const on = scrollY > 50, free = scrollY > 300 && scrollY < 1500;
      room.style.display = on ? "" : "none"; bar.style.position = on ? "fixed" : ""; bar.style.top = on ? "0" : "";
      column.style.position = free ? "fixed" : scrollY >= 1500 ? "absolute" : ""; column.style.top = free ? "20px" : scrollY >= 1500 ? "1200px" : "";
    });</script>`,
  );
  assert.deepEqual([side.height, span(side, RED, 200)], [2480, [0, 80, 80]]);
  blocksAt(side, "beside a column that is pinned for a stretch", 80, 24, { x: 200 });
});

// Taken for a page that scrolls itself, it had its scripts stopped, and the loop that
// shows its sections ended with them.
test("a part above that changes its height as a picture is taken stops no script of the page", { skip: noBrowser, timeout: 120_000 }, async () => {
  let pictures = 0;
  const png = await wholeOf(
    `<h1 id="head" style="margin:0;height:140px;background:rgb(${RED})"></h1><main>${Array.from({ length: 24 }, (_, i) => `<div style="height:100px;background:rgb(${BLOCK(i)});opacity:0"></div>`).join("")}</main>
    <script>const all = [...document.querySelectorAll("main div")];
    (function show() { for (const one of all) { const r = one.getBoundingClientRect(); one.style.opacity = r.bottom > 0 && r.top < innerHeight ? 1 : 0; } requestAnimationFrame(show); })();</script>`,
    undefined,
    {
      first: async (tab) => {
        const send = tab.send;
        tab.send = async (method, ...rest) => {
          // Typed on between the question where the page stands and its picture.
          if (method === "Page.captureScreenshot" && ++pictures % 2 === 0) await send.call(tab, "Runtime.evaluate", { expression: 'head.style.height = head.style.height === "200px" ? "140px" : "200px"' });
          return send.call(tab, method, ...rest);
        };
      },
    },
  );
  assert.deepEqual([png.height, span(png, RED)], [2540, [0, 140, 140]]);
  blocksAt(png, "below the heading", 140, 24);
});

test("a page that loads itself anew as it is scrolled is taken to its end, with its menu once and the ground it lies on under all of it", { skip: noBrowser, timeout: 120_000 }, async () => {
  const png = await wholeOf(
    `<header style="position:fixed;z-index:2;left:0;top:0;width:100%;height:50px;background:rgb(${RED})"></header><div style="position:fixed;inset:0;z-index:-1;background:linear-gradient(rgb(200, 200, 250), rgb(170, 170, 250))"></div><main style="width:500px">${blocks(30)}</main>
    <script>addEventListener("scroll", () => { if (scrollY > 600 && !sessionStorage.again) { sessionStorage.again = "1"; location.reload(); } });</script>`,
    async (ask, whole) => assert.deepEqual([whole.cut, await ask("sessionStorage.again")], [null, "1"]),
  );
  assert.deepEqual([png.height, span(png, RED)], [3000, [0, 50, 50]]);
  blocksAt(png, "to its end", 100, 29, { from: 1 });
  for (let y = 60; y < 3000; y += 5) assert.ok(png.pixel(700, y)[0] < 205, `row ${y}, beside the page: ${png.pixel(700, y)}`);
});

// Whole in the look higher up, it was joined to the screen on which it had turned on.
test("a drawing that turns on from a certain place of the scroll comes out as of one moment where the first screen ends", { skip: noBrowser, timeout: 120_000 }, async () => {
  const png = await wholeOf(`${blocks(4)}${box(GREY, 50)}<div id="turn" style="height:250px;background:rgb(${RED})"></div>${blocks(14)}
    <script>addEventListener("scroll", () => { turn.style.background = scrollY > 300 ? "rgb(0, " + Math.min(250, scrollY / 8) + ", 250)" : "rgb(${RED})"; });</script>`);
  assert.equal(png.height, 2100);
  assert.equal(colorsOf(png, 400, 452, 698).length, 1, `${colorsOf(png, 400, 452, 698).slice(0, 4).join(" and ")}`);
  blocksAt(png, "above it", 0, 4);
  blocksAt(png, "below it", 700, 14);
});

test("the picture of a story that sticks while its words go by over it lies behind all of them, and what slides over a part that sticks covers it", { skip: noBrowser, timeout: 120_000 }, async () => {
  const words = Array.from({ length: 4 }, () => `<div style="height:600px;padding-top:200px">${box(YELLOW, 200, "width:300px;margin-left:100px")}</div>`).join("");
  const story = await wholeOf(`${blocks(3)}<section style="position:relative"><div style="position:sticky;top:0;height:100vh;background:rgb(${BLUE})"></div><div style="position:relative;margin-top:-100vh">${words}</div></section>${blocks(6)}`);
  assert.deepEqual([story.height, span(story, BLUE, 700)], [3300, [300, 2700, 2400]]);
  for (let i = 0; i < 4; i++) assert.ok(Array.from({ length: 190 }, (_, k) => story.pixel(200, 505 + i * 600 + k)).every((color) => sameColor(color, YELLOW)), `the words of step ${i + 1}`);
  blocksAt(story, "above it", 0, 3);
  blocksAt(story, "below it", 2700, 6);

  const stacked = await wholeOf([RED, YELLOW, BLUE, GREY].map((color) => `<section style="position:sticky;top:0;height:100vh;background:rgb(${color})"></section>`).join(""));
  assert.deepEqual([stacked.height, ...[RED, YELLOW, BLUE, GREY].map((color) => span(stacked, color))], [2400, [0, 600, 600], [600, 1200, 600], [1200, 1800, 600], [1800, 2400, 600]]);
});

// A phone page whose tag zooms it in: the screen shows a part of it, which the wheel moves
// within the page where no script's scroll does.
test("a phone page its tag zooms in comes whole from its top, wherever the wheel has left the part of it the screen shows, and a walk ends at its top", { skip: noBrowser, timeout: 120_000 }, async () => {
  const screen = { width: 360, height: 640, scale: 1, mobile: true, touch: true, agent: "android" };
  const zoomed = `<meta name="viewport" content="width=device-width, initial-scale=2">`;
  const png = await wholeOf(`${zoomed}${blocks(20)}`, undefined, {
    screen,
    first: async (tab) => {
      await tab.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 90, y: 160, deltaX: 0, deltaY: 900 });
      await sleep(700);
      await scrollTo(tab, 0);
      assert.ok((await metrics(tab)).scrollY > 200, "the wheel has moved it");
    },
  });
  assert.deepEqual([png.width, png.height], [360, 2000]);
  for (const x of [5, 355]) blocksAt(png, `at ${x}`, 0, 20, { x });
  // The way back to the top is a script's where the wheel would meet a drawing.
  await wholeOf(`${zoomed}<canvas style="display:block;width:100%;height:400px"></canvas>${blocks(20)}`, undefined, {
    screen,
    first: async (tab) => {
      await walk(tab);
      const { scrollY, zoom } = await metrics(tab);
      assert.deepEqual([scrollY, zoom], [0, 2]);
    },
  });
});
