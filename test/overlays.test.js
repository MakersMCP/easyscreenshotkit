"use strict";

// What lies over a page and what the page pins of its own, in a real headless
// browser (skipped when none is installed): which boxes the clean-up hides,
// at first and in a demo as they come up later, where a component of the
// page's holds them too, and that the walk down a page ends at its top.

const assert = require("node:assert/strict");
const test = require("node:test");
const { findChrome, launch, openTab, navigate } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { clean } = require("../skills/easyscreenshotkit/scripts/lib/clean");
const { walk, metrics } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { LOCATE, TOP_COVER, WATCH_FLOATING } = require("../skills/easyscreenshotkit/scripts/lib/record");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { serve, tempProblem, missingOnCi } = require("./helpers");

// On CI a browser this machine lacks fails the file here.
missingOnCi();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || tempProblem();
test.beforeEach(() => setTimeLimit(180_000));

const VIEWPORT = { width: 1600, height: 900 };

const page = (body, style = "") => `<!doctype html><html><head><title>Acme</title><style>
  body{margin:0;background:#fff}
  a{display:inline-block}
  .pin{position:fixed}
  .all{position:fixed;inset:0}
  ${style}
</style></head><body>${body}</body></html>`;
// A header of a logo and two links, a heading and a button on the first screen,
// and more below it.
const LOGO = `<a href="/"><svg width="120" height="30"><rect width="120" height="30" fill="rgb(10,60,160)"/></svg></a>`;
const HEAD = `<header id="head" class="pin" style="left:0;right:0;top:0;height:60px;background:#fff">${LOGO}<a href="/a">Pricing</a></header>`;
const TOP = '<section style="height:1400px;padding-top:200px"><h1>Acme for teams</h1><a href="/start">Start now</a></section>';
const MORE = '<section style="height:900px"><h2>Plans that grow</h2><p>One</p><p>Two</p></section><footer style="height:200px">The end</footer>';
const PAGE = HEAD + TOP + MORE;
const DIALOG = '<div role="dialog" style="width:400px;height:300px;background:#fff">We use cookies <button>OK</button></div>';

// Runs work with a tab, on pages this process serves.
async function withTab(work) {
  let shown = "";
  const { server, origin } = await serve((req, res) => (req.url === "/" ? res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(shown) : res.writeHead(404).end()));
  let chrome = null;
  try {
    chrome = await launch({ guard: await guardFor(origin) });
    const tab = await openTab(chrome, { ...VIEWPORT, scale: 1, mobile: false, touch: false, agent: "desktop" });
    const ask = async (expression) => (await tab.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;
    await work({ tab, ask, show: async (html) => ((shown = html), navigate(tab, `${origin}/`)) });
  } finally {
    if (chrome) await chrome.close();
    server.close();
  }
}

// The ids of the elements hidden, those in an open shadow root too.
const HIDDEN = `(() => {
  const all = (root) => [...root.querySelectorAll("*")].flatMap((el) => [el, ...(el.shadowRoot ? all(el.shadowRoot) : [])]);
  return all(document).filter((el) => el.id && el.localName !== "style" && getComputedStyle(el).display === "none").map((el) => el.id).join(", ");
})()`;

// Each row: what is pinned, the page, and the ids of what is hidden for the
// first screen. All else that has an id stays.
const PINNED = {
  "what lies over the page": [
    ["a wall over a header the page pins, a heading and one button", `${PAGE}<div id="wall" class="all" style="background:rgba(0,0,0,.5)"></div>`, "wall"],
    ["a wall in a component", `${PAGE}<x-wall></x-wall><script>document.querySelector("x-wall").attachShadow({ mode: "open" }).innerHTML = '<div id="wall" style="position:fixed;inset:0;background:rgba(0,0,0,.5)"></div>'</script>`, "wall"],
    ["a wall one can see through over a heading alone", `<h1>Acme</h1><div id="wall" class="all" style="background:rgba(0,0,0,.5)"><p>Hello</p></div>`, "wall"],
    ["a solid one over a heading and a line", `<h1>Acme</h1><p>For teams</p><div id="wall" class="all" style="background:#fff"><p>Hello</p></div>`, "wall"],
    ["a solid one over a header and a heading", `${PAGE}<div id="wall" class="all" style="background:#fff"><p>Choose your country</p></div>`, "wall"],
    ["a dialog of the whole screen over a page of two words", `<h1>Acme</h1><div id="wall" class="all" role="dialog"><p>Choose</p></div>`, "wall"],
    ["a dialog of one color over a heading alone", `<h1>Acme</h1><div id="wall" class="all" role="dialog" style="background:#fff"></div>`, "wall"],
    ["a box around a dialog", `<h1>Acme</h1><div id="holder" class="all">${DIALOG}</div>`, "holder"],
    ["a modal box by aria-modal", `<h1>Acme</h1><div id="wall" class="all" aria-modal="true"><p>Choose</p></div>`, "wall"],
    ["a <dialog> the page pins", `<h1>Acme</h1><dialog id="wall" class="all" open>Choose</dialog>`, "wall"],
    ["a cookie bar in a <footer>", `${PAGE}<footer id="bar" class="pin cookie-consent" style="left:0;right:0;bottom:0;height:120px;background:#111">We use cookies</footer>`, "bar"],
    ["a cookie bar at the top", `${TOP}${MORE}<div id="bar" class="pin cookie-bar" style="left:0;right:0;top:0;height:60px;background:#111">We use cookies</div>`, "bar"],
    ["a chat bubble", `${PAGE}<div id="chat" class="pin" style="right:20px;bottom:20px;width:60px;height:60px;background:#0a0">Chat</div>`, "chat"],
    ["a box at the top, over the heading", `${HEAD}<h1 style="margin:90px 40px">Acme for teams</h1>${MORE}<div id="offer" class="pin" style="left:20px;top:70px;width:500px;height:200px;background:#fc0">20% off</div>`, "offer"],
    ["a menu of the whole screen moved off the page", `${PAGE}<div id="menu" class="all" style="background:#73e;transform:translateX(100%)"><a href="/a">Pricing</a></div>`, "menu"],
    ["one kept ready unseen", `${PAGE}<div id="ready" class="all" style="opacity:0"><p>Join our list</p></div>`, "ready"],
    ["a wall over slides, called as they are", `<div class="all slide" style="background:#a00"><h2>One</h2></div><div class="all slide" style="background:#0a0"><h2>Two</h2><p>Two</p></div><div id="wall" class="all" style="background:rgba(0,0,0,.5)"></div>`, "wall"],
    ["a note over an app's own box", `<div id="app" class="all" style="overflow:auto">${TOP}${MORE}</div><div id="note" class="pin" style="right:20px;bottom:20px;width:300px;height:80px;background:#c00">We use cookies</div>`, "note"],
  ],
  "what the page pins of its own": [
    ["a side of a split screen", `<div id="side" class="pin" style="left:0;top:0;bottom:0;width:40%;background:#0b3d91"><h1>We build houses</h1><a href="/call">Call us</a></div><main style="margin-left:40%"><h2>Our work</h2>${MORE}</main>`, ""],
    ["a button beside the menu", `<div id="logo" class="pin" style="left:24px;top:24px">${LOGO}</div><div id="menu" class="pin" style="left:700px;top:24px;height:40px"><a href="/a">Work</a></div><a id="call" class="pin" href="/start" style="right:24px;top:24px;width:160px;height:40px;background:#f50">Start a project</a>${TOP}${MORE}`, ""],
    ["a header in a see-through layer over the page", `${TOP.replace("</h1>", "</h1><p>Trusted by</p><p>12,000 shops</p>")}${MORE}<div id="layer" class="all" style="pointer-events:none"><div style="height:60px;background:#fd0">${LOGO}<a href="/a">Pricing</a></div></div>`, ""],
    ["a tab bar in a <nav> at the foot", `${PAGE}<nav id="tabs" class="pin" style="left:200px;right:200px;bottom:20px;height:60px;background:#fd0"><a href="/a">Home</a><a href="/b">Cart</a></nav>`, ""],
    ["a header called has-cookie-bar", `<header id="head" class="pin has-cookie-bar" style="left:0;right:0;top:0;height:60px;background:#fff">${LOGO}</header>${TOP}${MORE}`, ""],
    ["an app's own box, three links to skip before it", `${'<a href="#main" style="position:absolute;width:1px;height:1px;overflow:hidden">Skip</a>'.repeat(3)}<div id="app" class="all" style="overflow:auto;background:#fff">${TOP}${MORE}</div>`, ""],
    ["an app's own box, a loader left under it", `<p style="margin-top:300px">Loading</p><div id="app" class="all" style="overflow:auto;background:#fff">${TOP}${MORE}</div>`, ""],
    ["an app's bar at the left and its page beside it", `<div id="bar" class="pin" style="left:0;top:0;bottom:0;width:240px;background:#0b3d91"><a href="/a">Home</a></div><div id="app" class="pin" style="left:240px;top:0;right:0;bottom:0;overflow:auto">${TOP}${MORE}</div>`, ""],
    ["slides one on the other", '<main>'.concat(...["#a00", "#0a0", "#00a"].map((color, i) => `<section id="slide-${i + 1}" class="all slide" style="z-index:${3 - i};background:${color}"><h2>Slide ${i + 1}</h2><p>More</p><a href="/go">Go</a></section>`), "</main>"), ""],
    ["a first screen the rest slides over", `<section id="first" class="all" style="background:#0b3d91"><h1>Acme moves</h1><p>One</p><p>Two</p></section><main style="position:relative;margin-top:900px;background:#fff">${TOP}${MORE}</main>`, ""],
    ["a film behind the page, by its place", `<div id="film" class="all" style="background:#0b3d91"><p>One</p><p>Two</p></div><main style="position:relative">${TOP}${MORE}</main>`, ""],
    ["a film behind the page, by its z-index", `${TOP}${MORE}<div id="film" class="all" style="z-index:-1;background:#0b3d91"><p>One</p><p>Two</p></div>`, ""],
    ["a page pinned in place under a dialog", `<div id="wall" class="all" style="background:rgba(0,0,0,.5)">${DIALOG}</div>${TOP}${MORE}`, "wall", "body{position:fixed;inset:0;overflow:hidden}"],
  ],
};

test("the clean-up hides what lies over a page, a consent wall on a page of few words too, and leaves what the page pins of its own: a side of a split screen, a button beside the menu, a tab bar in a <nav>, slides and an app's own box", { skip: noBrowser, timeout: 150_000 }, async () => {
  await withTab(async ({ tab, ask, show }) => {
    const wrong = [];
    for (const [kind, rows] of Object.entries(PINNED)) {
      for (const [what, body, wanted, style] of rows) {
        await show(page(body, style));
        const { hidden } = await clean(tab, { viewport: VIEWPORT });
        const ids = await ask(HIDDEN);
        if (ids !== wanted || (hidden > 0) !== (wanted !== "")) wrong.push(`${kind}, ${what}: ${ids || "nothing"} hidden instead of ${wanted || "nothing"}`);
      }
    }
    assert.deepEqual(wrong, []);
  });
});

test("a box that comes up later in a demo is hidden in a component of the page's too, one that was there at the start and one that comes, and a box the clean-up left stays when the page changes it", { skip: noBrowser, timeout: 60_000 }, async () => {
  await withTab(async ({ tab, ask, show }) => {
    const button = '<a id="call" class="pin" href="/start" style="right:24px;top:24px;width:160px;height:40px;background:#f50">Start a project</a>';
    await show(page(`${button}<x-early></x-early>${TOP}${MORE}<script>document.querySelector("x-early").attachShadow({ mode: "open" })</script>`));
    await clean(tab, { viewport: VIEWPORT });
    await ask(`${WATCH_FLOATING}(0)`);
    await ask(`new Promise((done) => {
      const box = (id) => '<div id="' + id + '" style="position:fixed;right:20px;bottom:20px;width:300px;height:200px;background:#c00">20% off</div>';
      document.querySelector("x-early").shadowRoot.innerHTML = box("early");
      const late = document.createElement("x-late");
      late.attachShadow({ mode: "open" }).innerHTML = "<x-inner></x-inner>";
      late.shadowRoot.querySelector("x-inner").attachShadow({ mode: "open" }).innerHTML = box("late");
      document.body.append(late);
      document.body.insertAdjacentHTML("beforeend", box("plain"));
      document.querySelector("#call").className = "pin scrolled";
      setTimeout(done, 500);
    })`);
    assert.equal(await ask(HIDDEN), "early, late, plain");
  });
});

test("a bar at the top of the screen covers what it covers in a component too, whose own box has no size, and in a pinned box of no size", { skip: noBrowser, timeout: 60_000 }, async () => {
  const bar = '<div style="position:fixed;left:0;right:0;top:0;height:90px;background:#fff">Acme</div>';
  const component = (inner) => `<x-head></x-head>${TOP}<script>document.querySelector("x-head").attachShadow({ mode: "open" }).innerHTML = ${JSON.stringify(inner)}</script>`;
  await withTab(async ({ ask, show }) => {
    for (const [what, body, covers] of [
      ["a bar of the page's", `${bar}${TOP}`, 90],
      ["a bar in a component", component(bar), 90],
      ["a bar in a pinned box of no size", `<div style="position:fixed;top:0;left:0;width:0;height:0"><div style="width:1600px;height:90px;background:#fff">Acme</div></div>${TOP}`, 90],
      ["a component that is no bar", component("<div style='height:90px'>Acme</div>"), 0],
      ["no bar", TOP, 0],
    ]) {
      await show(page(body));
      assert.equal(await ask(TOP_COVER), covers, what);
    }
  });
});

test("a step's target under a wall a component holds is told as covered, where the page itself stands in that component too, and one a component draws is not", { skip: noBrowser, timeout: 60_000 }, async () => {
  const button = '<button id="go" style="margin:200px">Start</button>';
  const shell = (inner, light = button) => `<x-shell>${light}</x-shell><script>document.querySelector("x-shell").attachShadow({ mode: "open" }).innerHTML = ${JSON.stringify(inner)}</script>`;
  const wall = '<div style="position:fixed;inset:0;background:rgba(0,0,0,.5)"></div>';
  await withTab(async ({ ask, show }) => {
    for (const [what, body, css, covered] of [
      ["the page's own button", button, "#go", false],
      ["under a wall of the page's", button + wall, "#go", true],
      ["in a component", shell("<main><slot></slot></main>"), "#go", false],
      ["in a component, under its wall", shell(`<main><slot></slot></main>${wall}`), "#go", true],
      ["a component's own box", shell('<div style="width:200px;height:60px;background:#0a0">Start</div>', ""), "x-shell", false],
      ["a link around a component", `<a id="go" href="/">${shell('<div style="width:200px;height:60px;background:#0a0">Start</div>', "")}</a>`, "#go", false],
    ]) {
      await show(page(body));
      assert.equal((await ask(`${LOCATE}(${JSON.stringify({ css })})`)).covered, covered, what);
    }
  });
});

test("the walk down a page ends at its top once the page stands there: on one that eases its own scrolling, with a list at its left edge that takes the turns of the wheel", { skip: noBrowser, timeout: 60_000 }, async () => {
  const list = `<div id="list" style="position:fixed;left:0;top:0;bottom:0;width:200px;overflow:auto;overscroll-behavior:contain;background:#eee">${"<p>Item</p>".repeat(200)}</div>`;
  // Its own scrolling takes about two seconds to come to rest, and goes on
  // from where it was when somebody else scrolls the page.
  const eased = `<script>
    let to = 0, at = 0;
    const most = () => document.documentElement.scrollHeight - innerHeight;
    addEventListener("wheel", (event) => {
      if (event.target.closest && event.target.closest("#list")) return;
      event.preventDefault();
      to = Math.max(0, Math.min(most(), to + event.deltaY));
    }, { passive: false });
    (function step() {
      if (Math.abs(to - at) > 0.5) { at += (to - at) * 0.04; if (Math.abs(to - at) <= 0.5) at = to; scrollTo(0, at); }
      requestAnimationFrame(step);
    })();
  </script>`;
  await withTab(async ({ tab, ask, show }) => {
    for (const [what, body] of [["a plain page", ""], ["a list at its left edge", list], ["its own scrolling", eased], ["both", list + eased]]) {
      await show(page(`${body}${TOP}${MORE}${MORE}${MORE}`));
      await walk(tab);
      const at = (await metrics(tab)).scrollY;
      await ask("new Promise((done) => setTimeout(done, 500))");
      assert.deepEqual([at, (await metrics(tab)).scrollY], [0, 0], what);
    }
  });
});
