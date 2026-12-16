"use strict";

// What the tests of the demo command (the demo-*.test.js files) share: the
// colours their pages are drawn in, the small site and the app most of them
// serve, a frame of a video, the files a demo left, and names that resolve as
// a test's DNS answers them. They were one file, whose tests ran one after
// another; split by what they look at, the files run side by side.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { findFfmpeg } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { readPng, serve } = require("./helpers");

const CLI = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
const ffmpeg = findFfmpeg();

const GREEN = [0, 160, 0];
const PURPLE = [120, 0, 200];
const RED = [200, 0, 0];
const ORANGE = [255, 140, 0];
const BLUE = [0, 0, 220];
const TEAL = [0, 200, 200];

const page = (title, body, style = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{margin:0;font-family:sans-serif}${style}</style></head><body>${body}</body></html>`;

// The home page: a menu, a green hero with a black button that turns it
// purple and a form, a red and an orange section, and floating over it a
// blue cookie bar and a magenta chat bubble.
const HOME = page(
  "Acme | Tools for teams",
  `<header><a href="/">Acme</a><nav><a href="/features">Features</a><a href="/pricing">Pricing</a><a href="/login">Log in</a><a class="fern" href="/app/#/plant/Fern" aria-label=""><i></i></a></nav></header>
  <div class="hero"><h1>Tools for teams</h1><button id="go" aria-label="Go"></button>
  <form action="/thanks"><input id="email" name="email" placeholder="Email"></form></div>
  <section class="fast"><h2>Fast</h2></section>
  <section class="simple"><h2>Simple</h2></section>
  <footer>Acme</footer>
  <div class="cookie">We use cookies</div><div class="chat"></div>
  <script>document.getElementById("go").onclick = () => { document.querySelector(".hero").style.background = "rgb(120,0,200)"; };</script>`,
  `header{height:70px;display:flex;align-items:center;gap:40px;padding:0 40px;font-size:22px;background:#fff}
  nav{display:flex;gap:30px}
  .fern{display:inline-block;width:28px;height:28px;background:rgb(120,0,200)}
  .hero{height:820px;background:rgb(0,160,0);position:relative}
  h1{margin:0;padding:40px;font-size:48px}
  #go{position:absolute;left:200px;top:300px;width:240px;height:80px;background:rgb(0,0,0);border:0}
  form{position:absolute;left:200px;top:500px}
  input{width:400px;height:50px;font-size:24px}
  section{height:900px}
  h2{margin:0;padding:40px}
  .fast{background:rgb(200,0,0)}
  .simple{background:rgb(255,140,0)}
  footer{height:300px;background:rgb(30,30,30)}
  .cookie{position:fixed;left:0;right:0;bottom:0;height:70px;background:rgb(0,0,220);z-index:9}
  .chat{position:fixed;right:24px;bottom:100px;width:60px;height:60px;border-radius:30px;background:rgb(255,0,255);z-index:9}`,
);

const plain = (title, color) => page(`${title} | Acme`, `<header><a href="/">Acme</a> <a href="/features">Features</a> <a href="/pricing">Pricing</a></header><h1>${title}</h1><div style="height:2400px;background:${color}"><h2 style="margin:0;padding-top:900px">More</h2></div>`, "header{height:70px;font-size:22px}");

// A single page app at /app/ with hash routes. Each view asks /api/<view>
// for its data, which comes after 800 ms, or 3 s for the report Today links
// to. Today names no plant; Your plants links to each one. Its menu ends
// with a link with no words to a view whose route is in Cyrillic.
const APP = page(
  "Today | Plants",
  `<nav><a href="#/today">Today</a> <a href="#/plants">Plants</a> <a href="#/light">Light</a> <a class="cacti" href="#/растения" aria-label=""><i></i></a></nav><main id="view"><h1>Loading…</h1><div class="band"></div></main>
  <script>
    const view = document.getElementById("view");
    async function go() {
      const route = (location.hash || "#/today").slice(2);
      view.innerHTML = '<h1>Loading…</h1><div class="band"></div>';
      const data = await (await fetch("/api/" + route)).json();
      if ((location.hash || "#/today").slice(2) !== route) return;
      view.innerHTML = "<h1>" + data.title + "</h1>" + data.body + '<div class="band" style="background:' + data.color + '"></div>';
      document.title = data.title + " | Plants";
    }
    addEventListener("hashchange", go);
    go();
  </script>`,
  "nav{height:60px;display:flex;gap:30px;align-items:center;padding:0 40px;font-size:22px} .cacti{display:inline-block;width:28px;height:28px;background:rgb(0,200,200)} h1{margin:0;height:60px;padding:0 40px} .plants{margin:0;height:60px;padding:0 40px;font-size:22px} .band{height:1600px;background:rgb(240,240,240)}",
);
const APP_VIEWS = {
  today: ["Today", "rgb(0,160,0)", '<p class="plants">Nothing to water today. <a href="#/report">Report</a></p>'],
  report: ["Report", "rgb(250,220,0)", '<p class="plants">Watered 12 times this week</p>', 3_000],
  plants: ["Your plants", "rgb(200,0,0)", '<p class="plants"><a href="#/plant/Fern">Fern</a> <a href="#/plant/Calathea">Calathea</a></p>'],
  light: ["Light check", "rgb(255,140,0)", '<p class="plants">1,850 lux</p>'],
  "plant/Fern": ["Fern", "rgb(120,0,200)", '<p class="plants">Water today</p>'],
  растения: ["Растения", "rgb(0,200,200)", '<p class="plants">Cacti</p>'],
};

// sitemap: the addresses the site's sitemap lists, as paths; it has none
// without.
async function fixture({ sitemap = null, home = null } = {}) {
  const seen = [];
  let origin = "";
  const { server, origin: base } = await serve((req, res) => {
    seen.push(req.url);
    const html = (body) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/sitemap.xml" && sitemap) return res.writeHead(200, { "Content-Type": "application/xml" }).end(`<urlset>${sitemap.map((at) => `<url><loc>${origin}${at}</loc></url>`).join("")}</urlset>`);
    if (url.pathname === "/") return home ? home(res) : html(HOME);
    if (url.pathname === "/features") return html(plain("Features", "rgb(0,200,200)"));
    if (url.pathname === "/pricing") return html(plain("Pricing", "rgb(0,120,255)"));
    if (url.pathname === "/login") return html(plain("Log in", "#eee"));
    // A page whose box moves on every frame, so a demo of it has as many
    // different frames to draw as it has frames.
    if (url.pathname === "/moving") return html(page("Moving | Acme", '<h1>Acme</h1><div class="box" style="width:160px;height:160px;background:rgb(255,80,0)"></div>', "@keyframes slide{from{transform:translateX(0)}to{transform:translateX(640px)}}.box{animation:slide 1s linear infinite}"));
    if (url.pathname === "/nothing") return res.writeHead(204).end();
    if (url.pathname === "/thanks") return html(page("Thanks | Acme", `<h1>Thanks, ${String(url.searchParams.get("email")).replace(/[<>&]/g, "")}</h1><div style="height:1400px"></div>`, "body{background:rgb(250,220,0)}"));
    if (url.pathname === "/app/") return html(APP);
    const view = url.pathname.startsWith("/api/") ? APP_VIEWS[decodeURIComponent(url.pathname.slice(5))] : null;
    if (view) return setTimeout(() => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ title: view[0], color: view[1], body: view[2] })), view[3] || 800);
    res.writeHead(404).end("not found");
  });
  origin = base;
  return { server, origin, seen };
}

// A frame of the video as a PNG, decoded by ffmpeg.
function frameOf(video, t) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ["-v", "error", "-ss", String(t), "-i", video, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"]);
    const chunks = [];
    child.stdout.on("data", (d) => chunks.push(d));
    child.on("close", (code) => (code === 0 ? resolve(readPng(Buffer.concat(chunks))) : reject(new Error(`ffmpeg exited ${code}`))));
  });
}

const tempDir = () => fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-demo-run-"));
// The page's CSS pixel (x, y) in the video when it is not zoomed: the
// window's content starts at (160, 112), one video pixel per CSS pixel.
const unzoomed = (png, x, y) => png.pixel(160 + x, 112 + y);

// Every file and folder under dir, with each file's bytes, hidden ones too.
function snapshot(dir) {
  const out = {};
  const walk = (at, rel) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out[`${name}/`] = "";
        walk(path.join(at, entry.name), name);
      } else out[name] = fs.readFileSync(path.join(at, entry.name)).toString("base64");
    }
  };
  if (fs.existsSync(dir)) walk(dir, "");
  return out;
}

// Names that resolve here as a DNS server answers them, for the run's rule:
// `answers`, by name, an address or an error code.
async function withNames(answers, body) {
  const dns = require("node:dns");
  const lookup = dns.lookup;
  dns.lookup = (host, options, callback) => {
    if (typeof options === "function") [options, callback] = [{}, options];
    const answer = answers[host];
    if (answer === undefined) return lookup(host, options, callback);
    if (!/^\d/.test(answer)) return process.nextTick(callback, Object.assign(new Error(`getaddrinfo ${answer} ${host}`), { code: answer, hostname: host }));
    process.nextTick(callback, null, options && options.all ? [{ address: answer, family: 4 }] : answer, 4);
  };
  try {
    return await body();
  } finally {
    dns.lookup = lookup;
  }
}

module.exports = { CLI, ffmpeg, GREEN, PURPLE, RED, ORANGE, BLUE, TEAL, page, HOME, plain, APP, APP_VIEWS, fixture, frameOf, tempDir, unzoomed, snapshot, withNames };
