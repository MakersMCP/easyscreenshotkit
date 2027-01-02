"use strict";

// What the kit waits for on a page of one screen and on one that is an app, in a real
// headless browser (skipped when none is installed): something to use or some words to
// read are content without a link or a picture, the screen an app starts on is not, an
// app's canvas can come after its panels, and what a wait learned of a site is not waited
// for again in the run. And a home page given by the name of its own file is taken once.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { findChrome, launch, openTab, closeTab, navigate } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { takeShots } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { makeDemo } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { waitForContent, waitForScene, watchRequests } = require("../skills/easyscreenshotkit/scripts/lib/page");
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
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/late") return setTimeout(() => res.end("Inbox"), 3_500);
    return ["/", "/frame"].includes(req.url) ? res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html(req.url === "/" ? body : DRAWN_AFTER(4_000))) : res.writeHead(404).end();
  });
  const chrome = await launch({ guard: await guardFor(origin) });
  try {
    for (const row of rows) {
      body = row[1];
      const tab = await openTab(chrome, SCREEN);
      await watchRequests(tab);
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

// What an app shows while it starts: what it says, beside a sign that moves, and the grey
// bars that stand in for what is to come. A page that says few words all its life, or never
// the same twice, looks much like it.
test("the screen an app starts on is no content, whatever it says beside a sign that turns, and nor are the grey bars under its first buttons; a page of a few words is after ten looks, and one whose words never stand still after eight", { skip: noBrowser, timeout: 150_000 }, async () => {
  setTimeLimit(140_000);
  const MOVES = "<style>@keyframes turn { to { transform: rotate(360deg) } } @keyframes fade { 50% { opacity: .4 } }</style>";
  const STARTS = "<h1>Setting up your workspace</h1><p>This usually takes less than a minute. Please keep this tab open.</p>";
  const fades = "animation:fade 1.5s infinite";
  const bars = (attributes) => `<button>Menu</button>${`<div ${attributes}></div>`.repeat(3)}`;
  const wrong = [];
  await withBodies(
    [
      ["words beside a ring that turns", `${MOVES}<div style="width:40px;height:40px;border:4px solid #ccc;border-top-color:#06c;border-radius:50%;animation:turn 1s linear infinite"></div>${STARTS}`, false],
      ["beside one its svg turns", `<svg width="40" height="40" viewBox="0 0 40 40"><path d="M20 4a16 16 0 0 1 16 16" stroke="#06c" fill="none"><animateTransform attributeName="transform" type="rotate" from="0 20 20" to="360 20 20" dur="1s" repeatCount="indefinite"/></path></svg>${STARTS}`, false],
      ["beside three dots that fade", `${MOVES}<p>${`<i style="display:inline-block;width:8px;height:8px;background:#06c;${fades}"></i> `.repeat(3)}</p>${STARTS}`, false],
      ["beside a thin bar that does", `${MOVES}<div style="width:240px;height:4px;background:#06c;${fades}"></div>${STARTS}`, false],
      ["grey bars that fade under an app's first button", `${MOVES}${bars(`style="height:60px;margin:16px;background:#eee;${fades}"`)}`, false],
      ["the same that stand still, by their name", bars('class="card-skeleton" style="height:60px;margin:16px;background:#eee"'), false],
      ["the same without one, while the app asks for its data", `${bars('style="height:60px;margin:16px;background:#eee"')}<script>fetch("/late").then((answer) => answer.text()).then((text) => { document.title = text; })</script>`, true, 5_000],
      ["a button that fades beside some words", `${MOVES}<p>Jump from line to line until the book ends.</p><button style="${fades}">Start</button>`, true, 1_900],
      ["a name, and when it opens by a clock", '<h1>Driftwood</h1><p>Opens in <b id="clock"></b></p><script>setInterval(() => { clock.textContent = new Date().toISOString().slice(11, 19); }, 250)</script>', true, 8_900],
      ["a headline that types itself beside a button", '<h1 id="line"></h1><button>Start</button><script>let n = 0; setInterval(() => { line.textContent = "Lamps for every room of the house".slice(0, n++ % 33); }, 200)</script>', true, 6_900],
    ],
    async (tab, [what, , content, least = 0], started) => {
      const answer = await waitForContent(tab, content ? 15_000 : 4_000);
      const took = Date.now() - started;
      if (answer !== content || took < least) wrong.push(`${what}: ${answer} after ${took} ms`);
    },
  );
  assert.deepEqual(wrong, []);
});

test("one small thing on a flat ground is given the full time of a scene once in a run, as its sign of loading looks so too, and a login or a few words put in the middle of the screen are the page and no panel beside a scene still to come", { skip: noBrowser, timeout: 90_000 }, async () => {
  setTimeLimit(85_000);
  const middle = (inner) => `<div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)">${inner}</div>`;
  const CUBE = '[["230, 120, 60", "0,-28 24,-14 0,0 -24,-14"], ["180, 80, 40", "-24,-14 0,0 0,28 -24,14"], ["250, 170, 90", "24,-14 0,0 0,28 24,14"]].forEach(([color, side]) => { pen.fillStyle = "rgb(" + color + ")"; pen.beginPath(); for (const at of side.split(" ")) pen.lineTo(...at.split(",").map((n, k) => 1 * n + [200, 150][k])); pen.fill(); });';
  const wrong = [];
  await withBodies(
    [
      // Asked for 10 s ago, as what is drawn is looked at that long in any case.
      ["a small figure", `${CANVAS("background:#101828")}<h1 style="position:absolute;left:40px;top:40px;color:#fff">Acme</h1><script>const pen = scene.getContext("2d"); ${CUBE}</script>`, 10_000],
      ["a login", middle("<h1>Sign in</h1><input><button>Go</button>"), 0],
      ["a few words", middle("<h1>Driftwood</h1><p>Opening in spring</p>"), 0],
      ["a field alone", middle('<input placeholder="Your code">'), 0],
    ],
    async (tab, [what, , ago]) => {
      const learned = {};
      for (const [look, least, most] of ago ? [["first", 5_500, 9_000], ["second", 0, 4_000]] : [["first", 0, 4_000]]) {
        const began = Date.now();
        const blank = await waitForScene(tab, { started: began - ago, learned });
        const took = Date.now() - began;
        if (blank !== Boolean(ago) || took < least || took > most) wrong.push(`${what}, at the ${look} look: ${blank ? "told as next to empty" : "right"} after ${took} ms`);
      }
    },
  );
  assert.deepEqual(wrong, []);
});

// A ground that stays plain is waited for 10 s, and once in a run alone.
test("what the wait for a scene learned at a run's first window or page holds for the next, in screenshots and in a demo", { skip: noBrowser, timeout: 200_000 }, async () => {
  const seen = [];
  const { server, origin } = await serve((req, res) => {
    const [at, ms] = req.url.split("?");
    if (ms) seen.push([at, Number(ms)]);
    if (!["/", "/two"].includes(at) || ms) return res.writeHead(204).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><title>Acme</title><style>body { margin: 0 }</style>${CANVAS()}<main style="position:absolute;inset:0"><h1>Acme for teams</h1><p>Less work</p><a href="/two">More</a></main>
      <script>addEventListener("pointermove", () => fetch(location.pathname + "?" + Math.round(performance.now())), { once: true })</script>`);
  });
  const root = tempDir();
  const timed = async (sizes) => {
    const began = Date.now();
    await takeShots(origin, { dir: path.join(root, sizes), pages: 1, sizes, timeLimit: 90_000 });
    return Date.now() - began;
  };
  try {
    const [one, both] = [await timed("desktop"), await timed("desktop,mobile")];
    assert.ok(one > 9_900 && both - one < 9_000, `one window ${one} ms, two ${both} ms`);
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, "steps:\n  - visit: /\n  - visit: /two\n  - wait: 0.3\n");
    await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 120_000 });
    const [first, second] = ["/", "/two"].map((at) => (seen.find(([path]) => path === at) || [])[1]);
    assert.ok(first > 9_000 && second < 8_000, `the first page of the demo after ${first} ms, the second after ${second} ms`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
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

test("a canvas that comes between the two questions of that wait, whether there is a scene and whether the panels are alone, is waited for like any other", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(110_000);
  await withBodies([["put in between them", `${SPEED}<script>window.put = () => { const el = document.createElement("canvas"); el.width = 400; el.height = 300; el.style = "display:block;width:100vw;height:100vh"; document.body.append(el); ${DRAW} };</script>`]], async (tab) => {
    let put = 0;
    const between = Object.create(tab);
    between.send = async (method, params, ...rest) => {
      // The second question alone asks for the page's animations.
      if (method === "Runtime.evaluate" && params.expression.includes("getAnimations") && !put++) await tab.send("Runtime.evaluate", { expression: "put()" });
      return tab.send(method, params, ...rest);
    };
    const began = Date.now();
    assert.equal(await waitForScene(between, { started: began - 8_000, learned: {} }), false);
    assert.ok(put > 0 && Date.now() - began >= 1_900, `after ${Date.now() - began} ms`);
  });
  // A page too busy to say whether it has one is asked once: each such question took 5 s.
  for (const [what, answers, times] of [["it says it has none", true, 2], ["it does not answer", false, 1]]) {
    await withBodies([[what, "<main><h1>Acme for teams</h1><p>Less work</p></main>"]], async (tab) => {
      let asked = 0;
      const busy = Object.create(tab);
      busy.send = (method, params, ...rest) => {
        if (method !== "Runtime.evaluate" || !params.expression.includes("elementsFromPoint")) return tab.send(method, params, ...rest);
        asked++;
        return answers ? tab.send(method, params, ...rest) : Promise.reject(Object.assign(new Error("Runtime.evaluate timed out"), { timedOut: true }));
      };
      assert.equal(await waitForScene(busy, { learned: {} }), false);
      assert.equal(asked, times, what);
    });
  }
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
