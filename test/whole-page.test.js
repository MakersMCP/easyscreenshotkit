"use strict";

// What a picture of a page shows of what moves in it and of what is pinned to it.
//
// A whole page is joined from screens taken one after the other, each at a later
// moment and each with what the page pins to the screen. What this file holds, in
// a real browser: a thing that moves comes out as it was at one moment, and a
// pinned one where a reader of the page would look for it. In the sample of sixty
// makers' sites these tests come from, nine had a video, a demo or a drawing torn
// at a join, and five a background, a bar or a footer that was cut, repeated or gone.
// Two showed the empty ground of a map or a scene that was not drawn yet.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { findChrome, launch, openTab, closeTab, navigate } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { takeShots } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { setTimeLimit, sleep } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { waitForScene, SCENE_MS } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { readPng, serve, tempProblem, missingOnCi } = require("./helpers");
const { runCli, tempDir } = require("./shots-helpers");
const { SCREEN, wholeOf, BLOCK, blocks, sameColor, colorsOf } = require("./whole-helpers");

// On CI a browser this machine lacks fails the file here.
missingOnCi();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || tempProblem();

test("a demo, a drawing and an endless animation across the joins of a whole page each come out as of one moment", { skip: noBrowser, timeout: 120_000 }, async () => {
  const png = await wholeOf(
    `${blocks(40)}
    <div id="demo" style="position:absolute;left:100px;top:480px;width:500px;height:300px"></div>
    <canvas id="scene" width="500" height="300" style="position:absolute;left:100px;top:1130px"></canvas>
    <div style="position:absolute;left:640px;top:200px;width:100px;height:3300px;animation:hue 2s linear infinite"></div>
    <style>@keyframes hue { from { background: rgb(0, 0, 0) } to { background: rgb(250, 120, 0) } }</style>
    <script>
      let n = 0;
      setInterval(() => { n++; demo.style.background = "rgb(" + (n * 5) % 250 + ", 250, " + (n * 3) % 250 + ")"; }, 120);
      const pen = scene.getContext("2d");
      (function draw(t) { pen.fillStyle = "rgb(250, " + Math.floor(t / 20) % 250 + ", 0)"; pen.fillRect(0, 0, 500, 300); requestAnimationFrame(draw); })(0);
    </script>`,
    async (ask) => assert.equal(await ask("document.getAnimations()[0].playState"), "running", "the animation goes on"),
  );
  assert.equal(png.height, 4000);
  for (const [what, x, top, bottom] of [["the demo", 300, 482, 778], ["the drawing", 300, 1132, 1428], ["the animation", 690, 202, 3498]]) {
    assert.equal(colorsOf(png, x, top, bottom).length, 1, `${what}: ${colorsOf(png, x, top, bottom).slice(0, 6).join(" and ")}`);
  }
  for (let y = 5; y < 4000; y += 10) assert.ok(sameColor(png.pixel(50, y), BLOCK(Math.floor(y / 100))), `row ${y}: ${png.pixel(50, y)}`);
});

test("a whole page shows what it pins once, where it belongs: a menu at its top, a bar at the screen's foot at its end, a footer behind it there too", { skip: noBrowser, timeout: 120_000 }, async () => {
  const MENU = [200, 0, 0];
  const BAR = [0, 200, 0];
  const LATE = [0, 0, 200];
  const FOOTER = [90, 0, 90];
  const png = await wholeOf(
    `<div style="position:relative;z-index:1;margin-bottom:300px">${blocks(20)}</div>
    <div id="menu" style="position:fixed;z-index:3;left:0;top:0;width:100%;height:50px;background:rgb(${MENU});transition:opacity 1s"></div>
    <div id="bar" style="position:fixed;z-index:3;left:0;bottom:0;width:100%;height:40px;background:rgb(${BAR});transition:opacity 1s"></div>
    <div id="late" style="position:fixed;z-index:3;right:20px;bottom:60px;width:60px;height:60px;background:rgb(${LATE});display:none"></div>
    <footer style="position:fixed;z-index:0;left:0;bottom:0;width:100%;height:300px;background:rgb(${FOOTER});visibility:hidden"></footer>
    <script>addEventListener("scroll", () => { late.style.display = scrollY > 300 ? "block" : "none"; document.querySelector("footer").style.visibility = scrollY > 900 ? "visible" : "hidden"; });</script>`,
    async (ask) => assert.deepEqual(await ask("[menu, bar].map((el) => [el.style.opacity, getComputedStyle(el).opacity, el.style.transitionDuration].join())"), [",1,1s", ",1,1s"], "the menu and the bar are as the page had them"),
  );
  assert.equal(png.height, 2300);
  const rowsOf = (color, x) => Array.from({ length: 2300 }, (_, y) => y).filter((y) => sameColor(png.pixel(x, y), color));
  const span = (rows) => (rows.length ? [rows[0], rows.at(-1) + 1, rows.length] : []);
  assert.deepEqual([span(rowsOf(MENU, 400)), span(rowsOf(BAR, 400)), rowsOf(LATE, 750).length, span(rowsOf(FOOTER, 400))], [[0, 50, 50], [2260, 2300, 40], 0, [2000, 2260, 260]]);
});

test("a background the page pins behind itself is under all of a whole page, with no edge where the screens are joined", { skip: noBrowser, timeout: 120_000 }, async () => {
  for (const [what, ground] of [
    ["a box", `<div style="position:fixed;z-index:-1;inset:0;background:linear-gradient(rgb(240,60,60), rgb(60,60,240))"></div>`],
    ["a ::before of the body", `<style>body::before { content: ""; position: fixed; z-index: -1; inset: 0; background: linear-gradient(rgb(240,60,60), rgb(60,60,240)) }</style>`],
  ]) {
    const png = await wholeOf(`<style>body { background: none }</style>${ground}<main style="height:2600px;padding:20px 400px 0 20px">${'<p style="height:80px;margin:0 0 50px;background:#222"></p>'.repeat(19)}</main>`, async (ask) =>
      assert.deepEqual(await ask("[document.adoptedStyleSheets.length, document.querySelectorAll('[data-easyscreenshotkit-before], [data-easyscreenshotkit-after]').length]"), [0, 0], `${what}: the kit's own marks are gone`),
    );
    let steepest = 0;
    for (let y = 1; y < png.height; y++) {
      const [now, before] = [png.pixel(780, y), png.pixel(780, y - 1)];
      assert.ok(now[0] + now[2] > 270 && now[0] + now[2] < 330, `${what}, row ${y}: ${now} is not of the background`);
      steepest = Math.max(steepest, Math.abs(now[0] - before[0]));
    }
    assert.ok(steepest <= 6, `${what}: an edge of ${steepest}`);
  }
});

test("the page's own pinned lines of ::before and ::after are at its top alone, as its menu is", { skip: noBrowser, timeout: 120_000 }, async () => {
  const LINE = [250, 0, 120];
  const png = await wholeOf(`<style>body::after { content: ""; position: fixed; left: 0; top: 0; width: 100%; height: 8px; background: rgb(${LINE}) }</style>${blocks(24)}`, async (ask) =>
    assert.deepEqual(await ask("[document.adoptedStyleSheets.length, document.querySelectorAll('[data-easyscreenshotkit-before], [data-easyscreenshotkit-after]').length, getComputedStyle(document.body, '::after').opacity]"), [0, 0, "1"], "the kit's own marks are gone"),
  );
  const rows = Array.from({ length: png.height }, (_, y) => y).filter((y) => sameColor(png.pixel(400, y), LINE));
  assert.deepEqual([rows.length, rows[0]], [8, 0], `${rows}`);
});

test("a first screen that fades as the page scrolls is taken as it stands at the top", { skip: noBrowser, timeout: 120_000 }, async () => {
  const png = await wholeOf(`<section id="hero" style="height:600px;background:rgb(20, 160, 90)"></section>${blocks(20)}<script>addEventListener("scroll", () => { hero.style.opacity = Math.max(0.1, 1 - scrollY / 500); });</script>`);
  assert.equal(png.height, 2600);
  for (const y of [5, 300, 560]) assert.ok(sameColor(png.pixel(400, y), [20, 160, 90]), `row ${y}: ${png.pixel(400, y)}`);
  for (let y = 650; y < 2600; y += 100) assert.ok(sameColor(png.pixel(400, y), BLOCK(Math.floor(y / 100) - 6)), `row ${y}: ${png.pixel(400, y)}`);
});

// A canvas over the first screen, or a part of it, that is one color until its
// first frame, ms after the page's load. sign: a small one turns in its middle till then.
const scene = (ms, size = "width:100vw;height:100vh", sign = false) => `<canvas id="scene" width="400" height="300" style="display:block;${size}"></canvas>
  <script>
    addEventListener("load", () => setTimeout(() => {
      const pen = scene.getContext("2d");
      pen.reset();
      for (let i = 0; i < 12; i++) { pen.fillStyle = "rgb(" + i * 20 + ", 200, 40)"; pen.fillRect(i * 34, 0, 34, 300); }
      window.drawn = true;
    }, ${ms}));
    ${sign ? 'const turning = setInterval(() => { if (window.drawn) return clearInterval(turning); const pen = scene.getContext("2d"); pen.reset(); pen.translate(200, 150); pen.rotate(Date.now() / 300); pen.fillRect(-24, -4, 48, 8); }, 40);' : ""}
  </script>`;

// Words in the middle of a page as high as the screen, over a canvas the pointer meets on
// both sides of them, which draws the same at all times but for where it stands.
const over = (draw) => `<canvas id="ground" width="800" height="600" style="position:fixed;inset:0;width:100%;height:100%"></canvas>
  <main style="position:relative;width:300px;margin:0 auto;padding-top:200px;text-align:center"><h1>Acme for teams</h1><button>Join the waitlist</button></main>
  <script>const pen = ground.getContext("2d"); (function next() { const s = performance.now() / 1000; pen.clearRect(0, 0, 800, 600); ${draw} requestAnimationFrame(next); })();</script>`;
const FLOWING = over('const sky = pen.createLinearGradient(0, 0, 800 * (1 + Math.sin(s)), 600); sky.addColorStop(0, "rgb(255, 217, 194)"); sky.addColorStop(1, "rgb(191, 227, 255)"); pen.fillStyle = sky; pen.fillRect(0, 0, 800, 600);');
const DOTS = over('pen.fillStyle = "rgb(107, 124, 255)"; for (let i = 0; i < 90; i++) pen.fillRect((i * 733 + s * 20 * (i % 7 - 3)) % 800, (i * 419 + s * 30) % 600, 5, 5);');

// What an app drawn in the screen has round its canvas, which is clear until its first
// frame: a sky under it, and a layer over all of it that holds a panel.
const inApp = (canvas) => `<div style="position:fixed;inset:0;background:linear-gradient(rgb(20, 40, 90), rgb(250, 200, 150))"></div><div style="position:relative">${canvas}</div>
  <div style="position:fixed;inset:0"><div style="position:absolute;left:16px;top:16px;width:240px;height:160px;background:#fff">Clouds <button>Rain</button></div></div>`;

// The page's own words over all of its first screen.
const WORDS = '<main style="position:absolute;inset:0"><h1>Acme for teams</h1><p>Less work</p></main>';

test("a page that is one scene is waited for until that is drawn, 16 s at most, and no page with a small drawing waits, nor one over a ground that shows; one over a blank ground and one in a frame are given 10 s at most", { skip: noBrowser, timeout: 240_000 }, async () => {
  setTimeLimit(220_000);
  let body = "";
  const { server, origin } = await serve((req, res) => (["/", "/frame"].includes(req.url) ? res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><title>A scene</title><style>body { margin: 0 }</style>${req.url === "/" ? body : scene(4_000)}`) : res.writeHead(404).end()));
  const chrome = await launch({ guard: await guardFor(origin) });
  try {
    for (const [what, page, drawn, least, most, blank = false, flows = false] of [
      ["a ground drawn at once under the page's words", `${scene(0)}${WORDS}`, true, 0, 7_000],
      ["one that stays blank", `${scene(60_000)}${WORDS}`, undefined, 9_900, 13_000],
      ["one the pointer meets, in the hero of a page that goes on", `${scene(60_000)}<section style="height:2000px">Acme for teams</section>`, undefined, 9_900, 13_000],
      ["a page in a frame, drawn after 4 s", '<iframe src="/frame" style="display:block;border:0;width:100vw;height:100vh"></iframe>', undefined, 4_000, 9_500],
      ["a frame kept unseen", `<iframe src="/frame" style="position:fixed;inset:0;width:100%;height:100%;opacity:0;pointer-events:none"></iframe><h1>Acme</h1>`, undefined, 0, 3_000],
      ["a scene drawn after 11 s, a sign of loading in its middle till then", scene(11_000, undefined, true), true, 11_000, 15_000],
      ["soft colors that flow behind the words of a page that ends with the screen", FLOWING, undefined, 0, 9_000, false, true],
      ["dots that wander there", DOTS, undefined, 0, 9_000, false, true],
      ["the same in an element of its own kind", `<x-scene></x-scene><script>document.querySelector("x-scene").attachShadow({ mode: "open" }).innerHTML = '<canvas width="400" height="300" style="position:fixed;inset:0;width:100%;height:100%"></canvas>'</script>${scene(60_000, "width:10px;height:10px")}`, undefined, 15_900, 19_000, true],
      ["a scene drawn after 11 s under an app's panels", `${scene(11_000)}<div style="position:fixed;left:0;top:0;width:25%;height:100%;background:linear-gradient(red, blue)"></div><div style="position:fixed;right:0;top:0;width:20%;height:60%;background:linear-gradient(green, yellow)"></div>`, true, 11_000, 15_000],
      ["a scene drawn after 11 s over a sky, its app's panel in a clear layer over it", inApp(scene(11_000)), true, 11_000, 15_000],
      ["the same that stays that sky", inApp(scene(60_000)), undefined, 15_900, 19_000, true],
      ["a small drawing", scene(60_000, "width:300px;height:150px"), undefined, 0, 3_000],
      ["a scene far down the page", `<div style="height:3000px">Acme</div>${scene(60_000)}`, undefined, 0, 3_000],
    ]) {
      body = page;
      const tab = await openTab(chrome, SCREEN);
      const started = Date.now();
      await navigate(tab, `${origin}/`);
      const learned = {};
      const answer = await waitForScene(tab, { started, learned });
      const took = Date.now() - started;
      assert.ok(took >= least && took <= most, `${what}: ${took} ms`);
      assert.equal(answer, blank, what);
      assert.equal(Boolean(learned.flows), flows, what);
      if (flows) {
        const again = Date.now();
        assert.equal(await waitForScene(tab, { started: again - SCENE_MS, learned }), false, `${what}, again`);
        assert.ok(Date.now() - again < 5_000, `${what}, again: ${Date.now() - again} ms`);
      }
      assert.equal((await tab.send("Runtime.evaluate", { expression: "window.drawn", returnByValue: true })).result.value, drawn, what);
      await closeTab(chrome, tab);
    }
  } finally {
    await chrome.close();
    server.close();
  }
});

test("a scene whose small picture does not come holds up no run, and a tab that is gone ends the wait", async () => {
  const tab = (gone) => ({
    closed: () => gone,
    async send(method) {
      if (method === "Page.captureScreenshot") throw new Error("Page.captureScreenshot did not answer");
      if (method === "Page.getLayoutMetrics") return { cssLayoutViewport: { clientWidth: 800, clientHeight: 600 }, cssVisualViewport: { pageY: 0, clientWidth: 800, clientHeight: 600 }, cssContentSize: { height: 600 } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 7 };
      return { result: { value: { part: [0, 0, 800, 600], open: "" } } };
    },
  });
  setTimeLimit(110_000);
  const started = Date.now();
  await waitForScene(tab(false), { started });
  assert.ok(Date.now() - started < 2_000);
  await assert.rejects(waitForScene(tab(true), { started }), /did not answer/);
});

test("a page that is a map or a game and holds no link is no loading screen, what stays pinned over it is told, and so is one not drawn yet", { skip: noBrowser, timeout: 240_000 }, async () => {
  const pages = {
    "/": `${scene(500)}<div style="position:fixed;right:20px;bottom:20px;width:200px;height:90px;background:#fff">0 km/h</div>`,
    "/blank": `<a href="/" style="position:absolute;left:40px;top:40px">Acme</a>${scene(200_000)}`,
  };
  const { server, origin } = await serve((req, res) => (pages[req.url] ? res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><title>A scene</title><style>body { margin: 0 }</style>${pages[req.url]}`) : res.writeHead(404).end()));
  const root = tempDir();
  try {
    const out = path.join(root, "shots");
    const { status, stdout, stderr } = await runCli([`${origin}/`, "--page", "/blank", "--sizes", "desktop", "--out", out, "--json"]);
    assert.equal(status, 0, `${stderr}\n${stdout}`);
    const notes = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8")).pages.map((page) => page.notes);
    assert.deepEqual(notes, [
      ["it is one drawing, as a map or a game is, so what it pins over that stays: give --hide the selector of a box that is not its own"],
      ["the map, game or scene it is was still next to empty when it was taken: where the picture lacks it, it was not drawn yet, and a computer with a graphics chip draws it sooner"],
    ]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a run's picture of a page that is one scene shows the scene, however late its first frame comes", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await serve((req, res) => (req.url === "/" ? res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><title>A scene</title><style>body { margin: 0 }</style><h1 style="position:absolute;left:40px;top:40px">Trams now</h1>${scene(8_500)}`) : res.writeHead(404).end()));
  const root = tempDir();
  try {
    const out = path.join(root, "shots");
    const { status, stdout, stderr } = await runCli([`${origin}/`, "--pages", "1", "--sizes", "desktop", "--out", out, "--json"]);
    assert.equal(status, 0, `${stderr}\n${stdout}`);
    const png = readPng(fs.readFileSync(path.join(out, "01-home-desktop.png")));
    assert.ok(sameColor(png.pixel(1600, 900).slice(0, 3), [120, 200, 40], 20), `${png.pixel(1600, 900)}`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that its own script keeps busy takes a minute for each screen of its whole page.
// Here the run's clock goes on by one as the page comes to the next on its second way
// down, the first being the walk before the pictures.
test("a whole page that takes a minute a screen leaves the phone the time its first screen needs, and takes all of it where no other window waits", { skip: noBrowser, timeout: 120_000 }, async () => {
  const now = Date.now;
  let ahead = 0;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/screen") ahead += 60_000;
    if (req.url !== "/") return res.writeHead(204).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><title>A busy page</title><meta name="viewport" content="width=device-width"><style>body { margin: 0 }</style><h1>Acme for teams</h1>${blocks(80)}<script>
  let [ways, low] = [0, 0];
  addEventListener("scroll", () => {
    if (scrollY === 0) [ways, low] = [ways + 1, 0];
    else if (ways && scrollY > low + 300) { low = scrollY; fetch("/screen"); }
  });
</script>`);
  });
  const root = tempDir();
  Date.now = () => now() + ahead;
  const shotsOf = async (sizes) => {
    ahead = 0;
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, sizes.replace(/,/g, "-")), pages: 1, sizes, timeLimit: 300_000 });
    return { notes: manifest.pages[0].notes, heights: Object.fromEntries(manifest.pages[0].shots.map((shot) => [shot.size, shot.height])) };
  };
  try {
    const both = await shotsOf("desktop,mobile,full");
    assert.deepEqual(Object.keys(both.heights).sort(), ["desktop", "full", "mobile"], both.notes.join("; "));
    assert.match(both.notes.join("; "), /^full cut at its first [\d,]+ px: time ran out; give more with --timeout$/);
    const alone = await shotsOf("desktop,full");
    assert.ok(alone.heights.full > both.heights.full + 500, `${alone.heights.full} beside ${both.heights.full}: ${alone.notes.join("; ")}`);
  } finally {
    Date.now = now;
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
