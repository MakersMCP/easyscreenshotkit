"use strict";

// What a whole page's picture shows of a page that changes as it is scrolled: a
// section a script pins while its steps go by, a header that leaves its place, a
// banner that folds, a hero the page slides over, a page that scrolls itself. Its
// screens are taken one after the other, so each of these came out missing, twice,
// or with a stretch of the page cut out.

const assert = require("node:assert/strict");
const test = require("node:test");
const { findChrome } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { tempProblem, missingOnCi } = require("./helpers");
const { wholeOf, BLOCK, blocks, sameColor, BLUE, YELLOW, RED, GREY, box, span, blocksAt } = require("./whole-helpers");

// On CI a browser this machine lacks fails the file here.
missingOnCi();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || tempProblem();

test("a section a script pins while the page is scrolled past it stands whole where it begins, once, and a bar pinned for a stretch in its own place", { skip: noBrowser, timeout: 120_000 }, async () => {
  const section = await wholeOf(
    `${blocks(8)}<div id="room" style="height:1800px;background:rgb(${GREY})"><section id="steps" style="height:600px;background:rgb(${YELLOW})">${box(BLUE, 60)}<div style="height:480px"></div>${box(RED, 60)}</section></div>${blocks(10)}
    <script>addEventListener("scroll", () => {
      const y = room.getBoundingClientRect().top, to = steps.style, on = y <= 0 && y > -1200;
      to.position = on ? "fixed" : ""; to.top = to.left = on ? "0px" : ""; to.width = on ? "100%" : "";
      to.transform = on ? "translate(0px, 0px)" : y <= -1200 ? "translate(0px, 1200px)" : "";
    });</script>`,
    async (ask) => assert.equal(await ask("[steps.getAttribute('style'), scrollY].join()"), `height: 600px; background: rgb(${YELLOW.join(", ")});,0`, "the page is as it was"),
  );
  assert.equal(section.height, 3600);
  assert.deepEqual([span(section, BLUE), span(section, YELLOW), span(section, RED), span(section, GREY)], [[800, 860, 60], [860, 1340, 480], [1340, 1400, 60], [1400, 2600, 1200]]);
  blocksAt(section, "above it", 0, 8);
  blocksAt(section, "below it", 2600, 10);

  const bar = await wholeOf(
    `${blocks(4)}<div style="height:50px"><nav id="bar" style="width:100%;height:50px;background:rgb(${RED})"></nav></div>${blocks(25)}
    <script>addEventListener("scroll", () => { const on = scrollY > 400 && scrollY < 1500; bar.style.position = on ? "fixed" : ""; bar.style.top = on ? "0" : ""; });</script>`,
  );
  assert.deepEqual([bar.height, span(bar, RED)], [2950, [400, 450, 50]]);
  blocksAt(bar, "below the bar", 450, 25);
});

test("a page that moves what is on it as it is scrolled comes out whole: a header pinned with and without its room, at once and a moment later, one higher than what two screens share, one that gets lower, a banner that folds", { skip: noBrowser, timeout: 240_000 }, async () => {
  const onScroll = (code) => `<script>addEventListener("scroll", () => { const on = scrollY > 50; ${code} });</script>`;
  for (const [what, head, high] of [
    ["a header pinned", `<header id="bar" style="height:80px;background:rgb(${RED})"></header>${onScroll('bar.style.position = on ? "fixed" : ""; bar.style.top = on ? "0" : ""; bar.style.width = on ? "100%" : "";')}`, 80],
    ...[0, 400].map((ms) => [`a header pinned ${ms} ms after the scroll`, `<header id="bar" style="height:80px;background:rgb(${RED})"></header>${onScroll(`setTimeout(() => { bar.style.position = on ? "fixed" : ""; bar.style.top = on ? "0" : ""; bar.style.width = on ? "100%" : ""; }, ${ms});`)}`, 80]),
    ...[0, 600].map((ms) => [`a high header pinned ${ms} ms after the scroll`, `<header id="bar" style="height:200px;background:rgb(${RED})"></header>${onScroll(`setTimeout(() => { bar.style.position = on ? "fixed" : ""; bar.style.top = on ? "0" : ""; bar.style.width = on ? "100%" : ""; }, ${ms});`)}`, 200]),
    ["a header pinned, its room kept", `<header id="bar" style="height:80px;background:rgb(${RED})"></header>${onScroll('bar.style.position = on ? "fixed" : ""; bar.style.top = on ? "0" : ""; bar.style.width = on ? "100%" : ""; document.body.style.paddingTop = on ? "80px" : "";')}`, 80],
    ["a header that gets lower", `<header id="bar" style="position:sticky;top:0;z-index:2;height:120px;background:rgb(${RED})"></header>${onScroll('bar.style.height = on ? "56px" : "120px";')}`, 120],
    ["a banner that folds", `<div id="bar" style="height:180px;background:rgb(${RED});transition:height .2s"></div>${onScroll('bar.style.height = on ? "60px" : "180px";')}`, 180],
  ]) {
    const png = await wholeOf(`${head}${blocks(24)}`, async (ask) => assert.deepEqual(await ask("[document.adoptedStyleSheets.length, document.documentElement.outerHTML.includes('data-easyscreenshotkit')]"), [0, false], `${what}: the kit's marks are gone`));
    assert.deepEqual([png.height, span(png, RED)], [high + 2400, [0, high, high]], what);
    blocksAt(png, what, high, 24);
  }
});

test("a page that scrolls itself is taken whole: to its nearest section, to a slide on a timer, by a loop of its own, and by a few px alone", { skip: noBrowser, timeout: 240_000 }, async () => {
  for (const [what, script] of [
    ["to its nearest section", 'let t; const at = [0, 760, 1860, 2760, 3600]; addEventListener("scroll", () => { clearTimeout(t); t = setTimeout(() => { const to = at.reduce((a, b) => (Math.abs(b - scrollY) < Math.abs(a - scrollY) ? b : a)); if (Math.abs(to - scrollY) > 2) scrollTo({ top: to, behavior: "smooth" }); }, 150); });'],
    ["to a slide on a timer", 'setInterval(() => document.querySelectorAll("div")[11].scrollIntoView({ behavior: "smooth", block: "nearest" }), 700);'],
    ["by a loop that sets its place at each frame", 'let to = 0, at = 0; addEventListener("wheel", (event) => { event.preventDefault(); to += event.deltaY; }, { passive: false }); (function step() { at += (to - at) * 0.1; scrollTo(0, at); requestAnimationFrame(step); })();'],
    ["by 30 px alone", 'let at = 0; addEventListener("scroll", () => { if (scrollY > at + 30) { at += 30; scrollTo({ top: at, behavior: "instant" }); } else if (scrollY < at) at = scrollY; });'],
  ]) {
    const started = Date.now();
    const png = await wholeOf(`${blocks(42)}<script>${script}</script>`, async (ask, whole) => assert.equal(whole.cut, null, what));
    assert.equal(png.height, 4200, what);
    blocksAt(png, what, 0, 42);
    assert.ok(Date.now() - started < 60_000, `${what}: ${Date.now() - started} ms`);
  }
});

test("a page that goes on to its nearest section has every section it shows only while it is on the screen, by a loop of its own or as it hears of the scroll", { skip: noBrowser, timeout: 240_000 }, async () => {
  const part = (from) => `<section style="opacity:0">${Array.from({ length: 7 }, (_, i) => `<div style="height:100px;background:rgb(${BLOCK(from + i)})"></div>`).join("")}</section>`;
  const body = Array.from({ length: 6 }, (_, i) => part(i * 7)).join("");
  for (const [what, runs] of [
    ["by a loop", "const again = () => { shown(); requestAnimationFrame(again); }; again();"],
    ["as it hears of the scroll", 'shown(); addEventListener("scroll", shown);'],
  ]) {
    const png = await wholeOf(`${body}<script>
      const all = [...document.querySelectorAll("section")];
      const shown = () => all.forEach((one) => { const r = one.getBoundingClientRect(); one.style.opacity = r.top < 540 && r.bottom > 60 ? 1 : 0; });
      ${runs}
      let t;
      addEventListener("scroll", () => {
        clearTimeout(t);
        t = setTimeout(() => {
          const by = all.map((one) => one.getBoundingClientRect().top).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
          if (Math.abs(by) > 2) scrollBy({ top: by, behavior: "smooth" });
        }, 150);
      });
    </script>`);
    assert.equal(png.height, 4200, what);
    blocksAt(png, what, 0, 42);
  }
});

test("a hero pinned behind the page that slides over it is on the first screen, and where the page lets it through again", { skip: noBrowser, timeout: 120_000 }, async () => {
  const png = await wholeOf(
    `<div style="position:fixed;inset:0;z-index:0;background:rgb(${YELLOW})">${box(BLUE, 60)}<h1 style="margin:0">Coffee from one farm</h1></div>
    <main style="position:relative;z-index:1;margin-top:600px">${blocks(9)}<div style="height:400px"></div>${blocks(8)}</main>`,
  );
  assert.equal(png.height, 2700);
  blocksAt(png, "the page over it", 600, 9);
  blocksAt(png, "the page's end", 1900, 8);
  assert.deepEqual(span(png, YELLOW, 780).slice(0, 1), [60]);
  // The hero to its end, and through the gap in the page.
  for (const y of [70, 300, 590, 1510, 1700, 1890]) assert.ok([YELLOW, BLUE].some((color) => sameColor(png.pixel(780, y), color)), `row ${y}: ${png.pixel(780, y)}`);
  for (let y = 62; y < 600; y++) assert.ok(!sameColor(png.pixel(780, y), BLUE), `its first line once more at row ${y}`);
});

test("a bar that comes up pinned at the screen's foot and docks in its place lower down is there once, in that place", { skip: noBrowser, timeout: 120_000 }, async () => {
  const png = await wholeOf(
    `${blocks(20)}<div style="height:50px"><nav id="dock" style="display:none;width:100%;height:50px;background:rgb(${RED})"></nav></div>${blocks(4)}
    <script>addEventListener("scroll", () => { const on = scrollY > 300, pinned = on && scrollY < 1500; dock.style.display = on ? "" : "none"; dock.style.position = pinned ? "fixed" : ""; dock.style.bottom = pinned ? "0" : ""; });</script>`,
  );
  assert.deepEqual([png.height, span(png, RED)], [2450, [2000, 2050, 50]]);
});

// Taken for a wall that lies over the page, it was gone from the second screen on.
test("a page that stands pinned for its first stretch, over the box that gives it room, is there to its end once its script lets it go", { skip: noBrowser, timeout: 120_000 }, async () => {
  const pins = (id, until) => `<script>addEventListener("scroll", () => { const on = scrollY < ${until}; ${id}.style.position = on ? "fixed" : "absolute"; ${id}.style.top = on ? "0" : "${until}px"; });</script>`;
  const all = await wholeOf(`<div style="height:3700px"></div><main id="all" style="position:fixed;top:0;left:0;right:0"><b style="position:absolute;left:10px;top:10px">Coffee</b>${blocks(30)}</main>${pins("all", 700)}`);
  assert.equal(all.height, 3700);
  blocksAt(all, "after its first stretch", 1200, 25, { from: 5 });
  for (let y = 0; y < 3700; y += 10) assert.ok(!sameColor(all.pixel(400, y), [255, 255, 255]), `row ${y} is empty`);

  const hero = await wholeOf(`<div style="height:1300px"></div><section id="hero" style="position:fixed;top:0;left:0;right:0;height:600px;background:rgb(${YELLOW})"><b style="position:absolute;left:10px;top:10px">Coffee</b></section>${blocks(12)}${pins("hero", 700)}`);
  assert.equal(hero.height, 2500);
  assert.ok([1100, 1200, 1290].every((y) => sameColor(hero.pixel(400, y), YELLOW)), `a first screen let go at 700 px: ${hero.pixel(400, 1200)} at row 1200`);
  blocksAt(hero, "below it", 1300, 12);
});

test("what is pinned to a box of the page that is moved or scaled scrolls with that box, and a menu whose script writes its own style is at the top alone", { skip: noBrowser, timeout: 120_000 }, async () => {
  const png = await wholeOf(
    `<header id="menu" style="position:fixed;z-index:2;left:0;top:0;width:100%;height:50px;background:rgb(${RED})"></header>${blocks(14)}
    <div style="height:600px;background:rgb(${GREY})"><div style="transform:translateX(100px);position:relative;width:300px;height:600px"><div style="position:fixed;left:0;right:0;top:0;height:56px;background:rgb(${BLUE})"></div><div style="position:fixed;left:0;right:0;bottom:0;height:60px;background:rgb(${YELLOW})"></div></div></div>${blocks(10)}
    <script>addEventListener("scroll", () => { menu.style.opacity = scrollY % 2 ? "0.99" : "1"; });</script>`,
  );
  assert.equal(png.height, 3000);
  assert.deepEqual([span(png, RED, 600), span(png, BLUE, 250), span(png, YELLOW, 250)], [[0, 50, 50], [1400, 1456, 56], [1940, 2000, 60]]);
});

test("a table of thousands of rows whose first column sticks is taken to the limit, with no call that runs out of its time", { skip: noBrowser, timeout: 120_000 }, async () => {
  let cut;
  const png = await wholeOf(
    `<style>table { border-collapse: collapse; width: 1600px } th { position: sticky; left: 0; background: #eee } th, td { height: 20px; padding: 0; border: 0 }</style><table>${Array.from({ length: 6000 }, (_, i) => `<tr><th>${i}</th><td>a</td><td>b</td><td>c</td></tr>`).join("")}</table>`,
    async (ask, whole) => { cut = whole.cut; },
  );
  assert.deepEqual([cut, png.height > 14_000], [{ why: "limit" }, true]);
});
