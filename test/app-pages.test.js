"use strict";

// What the kit waits for on a page of one screen and on one that is an app, in a real
// headless browser (skipped when none is installed): something to use or some words to
// read are content without a link or a picture, an app's canvas can come after its
// panels, and what a wait learned of a site is not waited for again in the run. And a
// home page given by the name of its own file is taken once.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { findChrome, launch, openTab, closeTab, navigate } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { takeShots } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { waitForContent, waitForScene } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { serve, tempProblem, missingOnCi } = require("./helpers");
const { SCREEN } = require("./whole-helpers");
const { page, tempDir } = require("./shots-helpers");

// On CI a browser this machine lacks fails the file here.
missingOnCi();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || tempProblem();

// Runs work with each body in a tab of its own, and hands it how long ago the page was asked for.
async function withBodies(rows, work) {
  let body = "";
  const html = (inner) => `<!doctype html><title>A page</title><style>body { margin: 0 }</style>${inner}`;
  const { server, origin } = await serve((req, res) => (["/", "/frame"].includes(req.url) ? res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html(req.url === "/" ? body : DRAWN_AFTER(4_000))) : res.writeHead(404).end()));
  const chrome = await launch({ guard: await guardFor(origin) });
  try {
    for (const row of rows) {
      body = row[1];
      const tab = await openTab(chrome, SCREEN);
      const started = Date.now();
      await navigate(tab, `${origin}/`);
      await work(tab, row, started);
      await closeTab(chrome, tab);
    }
  } finally {
    await chrome.close();
    server.close();
  }
}

// A canvas over the whole screen that is drawn ms after the page's load.
const DRAW = 'const pen = el.getContext("2d"); for (let i = 0; i < 12; i++) { pen.fillStyle = "rgb(" + i * 20 + ", 200, 40)"; pen.fillRect(i * 34, 0, 34, 300); } window.drawn = true;';
const CANVAS = (style = "") => `<canvas id="scene" width="400" height="300" style="display:block;width:100vw;height:100vh;${style}"></canvas>`;
const AFTER = (ms, code) => `<script>addEventListener("load", () => setTimeout(() => { ${code} }, ${ms}));</script>`;
const DRAWN_AFTER = (ms) => `${CANVAS()}${AFTER(ms, `const el = scene; ${DRAW}`)}`;
const SPEED = '<div style="position:fixed;left:20px;top:20px;width:200px;height:90px;background:#fff">0 km/h</div>';
const component = (inner) => `<x-box></x-box><script>document.querySelector("x-box").attachShadow({ mode: "open" }).innerHTML = ${JSON.stringify(inner)}</script>`;
const MAKER = '<h1>Password maker</h1><output>k3-Xw9</output><input type="range"><button>Copy</button>';

test("a page of one screen without a link or a picture shows content once it has something to use or some words to read, the same at three looks; not while it says it is loading, under a cookie bar, or while what it says goes on changing", { skip: noBrowser, timeout: 150_000 }, async () => {
  setTimeLimit(140_000);
  await withBodies(
    [
      ["a tool of words, a slider and a button", MAKER, true],
      ["the same in an element of its own kind", component(MAKER), true],
      ["some words alone", "<h1>The last page</h1><p>Jump from line to line until the book ends.</p>", true],
      ["some words in Japanese", "<p>毎日の練習をここに書き留めましょう。忘れないうちに。</p>", true],
      ["one word", "<h1>Acme</h1>", false],
      ["a button beside a line that it is loading", "<p>Loading…</p><button>Cancel</button>", false],
      ["a cookie bar over nothing", '<div style="position:fixed;left:0;right:0;bottom:0;height:120px">This site sets cookies to remember what you chose. <button>OK</button></div>', false],
      ["a button before the rest of an app", '<button>Theme</button><p id="rest"></p><script>let n = 0; setInterval(() => { rest.textContent = `Step ${++n}`; }, 300)</script>', false],
      ["words nobody sees", '<p style="opacity:0">Jump from line to line until the book ends, and then begin again.</p>', false],
    ],
    async (tab, [what, , content], started) => {
      assert.equal(await waitForContent(tab, 5_000), content, what);
      const took = Date.now() - started;
      assert.ok(content ? took >= 1_900 && took < 5_000 : took >= 5_000, `${what}: ${took} ms`);
    },
  );
});

test("a canvas an app puts in or shows some seconds after its panels is waited for, and what a wait learned of a site is not waited for again: a ground that stays plain, and panels no canvas comes to", { skip: noBrowser, timeout: 200_000 }, async () => {
  setTimeLimit(190_000);
  const words = '<main style="position:absolute;inset:0"><h1>Acme for teams</h1><p>Less work</p></main>';
  const learned = {};
  await withBodies(
    [
      ["put in after 3.5 s", `${SPEED}${AFTER(3_500, `const el = document.createElement("canvas"); el.width = 400; el.height = 300; el.style = "display:block;width:100vw;height:100vh"; document.body.append(el); ${DRAW}`)}`, true, 9_900, 13_000],
      ["shown after 6 s", `${SPEED}${CANVAS("display:none")}${AFTER(6_000, `const el = scene; el.style.display = "block"; ${DRAW}`)}`, true, 9_900, 13_000],
      ["panels alone", SPEED, undefined, 9_900, 13_000],
      ["the same again", SPEED, undefined, 0, 3_000],
      ["a plain ground", `${CANVAS()}${words}`, undefined, 9_900, 13_000],
      ["the same again", `${CANVAS()}${words}`, undefined, 0, 5_000],
      ["a page in a frame after them, drawn after 4 s", '<iframe src="/frame" style="display:block;border:0;width:100vw;height:100vh"></iframe>', undefined, 4_000, 9_500],
      ["an app drawn after 11 s after them", DRAWN_AFTER(11_000), true, 11_000, 15_000],
    ],
    async (tab, [what, , drawn, least, most], started) => {
      assert.equal(await waitForScene(tab, { started, learned }), false, what);
      const took = Date.now() - started;
      assert.ok(took >= least && took <= most, `${what}: ${took} ms`);
      assert.equal((await tab.send("Runtime.evaluate", { expression: "window.drawn", returnByValue: true })).result.value, drawn, what);
    },
  );
});

test("a run given the home page by the name of its file takes it once, where the site has nothing at its root too", { skip: noBrowser, timeout: 150_000 }, async () => {
  const links = ["/", "/index.html", "/pricing.html", "/about.html"].map((href) => `<a href="${href}">${href === "/" ? "Home" : href.slice(1, -5)}</a>`).join(" ");
  const pages = Object.fromEntries(["index", "pricing", "about"].map((name) => [`/${name}.html`, page(`Acme ${name}`, `<nav>${links}</nav><h1>Acme ${name}</h1><p>Words of ${name}</p>`)]));
  for (const root of [false, true]) {
    const { server, origin } = await serve((req, res) => {
      const html = pages[req.url] || (root && req.url === "/" && pages["/index.html"]);
      if (html) return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
      res.writeHead(req.url === "/" ? 403 : 404).end("no");
    });
    const dir = path.join(tempDir(), "shots");
    try {
      const { manifest } = await takeShots(`${origin}/index.html`, { dir, pages: 4, sizes: "desktop", timeLimit: 120_000 });
      assert.deepEqual(manifest.pages.map(({ url, kind }) => [url.replace(origin, ""), kind]).sort(), [["/about.html", "about"], ["/index.html", "home"], ["/pricing.html", "pricing"]], `root ${root}`);
      assert.ok(fs.existsSync(path.join(dir, "01-home-desktop.png")));
    } finally {
      server.close();
      fs.rmSync(path.dirname(dir), { recursive: true, force: true });
    }
  }
});
