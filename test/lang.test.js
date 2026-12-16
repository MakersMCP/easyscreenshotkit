"use strict";

// What the language a run asks for reaches, over the browser's DevTools
// protocol alone, as it stands on no command line of the browser's (D9 of
// the I2 design; argv.test.js): which requests of a page, of a frame of its
// own site and of one of another site, and of the page's workers, a shared
// worker and a service worker ask with Accept-Language: tr when --lang tr is
// asked for, and which with the browser's own languages, as the README
// says. The first build of 0.2.0's README said a page's frames and what they
// load all ask with tr, where what a frame of another site loads and a
// service worker's own script ask with the browser's own (its verify's
// should 3).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { findChrome } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { takeShots } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { serve, reachAt, tempProblem, missingOnCi } = require("./helpers");
const { tempDir, withNames } = require("./shots-helpers");

// On CI a runner without the browser fails the file here.
missingOnCi();

const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || tempProblem();

// Each request the page makes, by the site it goes to (A the page's, B the
// framed one's) and its path, and the languages it asks with: tr, or the
// browser's own.
const TR = ["A /", "A /page.png", "A /page-fetch", "A /same", "A /same.png", "A /same-fetch", "B /other", "A /w.js", "A /shared.js"];
const OWN = ["B /other.png", "B /other-fetch", "B /other-w.js", "B /from-other-worker", "A /sw.js", "A /from-worker", "A /from-shared", "A /from-sw"];

// The page, at 127.0.0.1, where a service worker may start, and a frame of
// another site at a public name, framed.example, which the run's proxy
// takes to the same server on port 80 as a frame of a public site comes
// (see helpers.js reachAt()): a run would not load another port of this
// machine in a frame. The page's last picture comes once every request
// above has come, or after 20 s, so the run takes the page after them.
test("with --lang tr the page and what it loads, a frame of its own site and what that loads, the page a frame of another site opens and the scripts of the page's workers ask for tr; what a frame of another site loads, a service worker's script and what a worker fetches ask with the browser's own languages, as README says", { skip: noBrowser, timeout: 240_000 }, () =>
  withNames({ "framed.example": "93.184.215.15" }, async () => {
    setTimeLimit(180_000);
    const asked = new Map();
    let last = null;
    const all = () => [...TR, ...OWN].every((key) => asked.has(key));
    const html = (res, body) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Acme</title></head><body>${body}</body></html>`);
    const js = (res, text) => res.writeHead(200, { "Content-Type": "text/javascript" }).end(text);
    const png = (res) => res.writeHead(200, { "Content-Type": "image/png" }).end(Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5f0000000049454e44ae426082", "hex"));
    const { server, origin } = await serve((req, res) => {
      const site = /^framed\.example(:80)?$/.test(req.headers.host || "") ? "B" : "A";
      const key = `${site} ${req.url}`;
      asked.set(key, [...(asked.get(key) || []), String(req.headers["accept-language"] || "")]);
      if (last && all()) last();
      if (site === "B") {
        if (req.url === "/other") return html(res, '<h2>Other</h2><img src="/other.png"><script>fetch("/other-fetch"); new Worker("/other-w.js");</script>');
        if (req.url === "/other.png") return png(res);
        if (req.url === "/other-w.js") return js(res, 'fetch("/from-other-worker");');
        return res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
      }
      if (req.url === "/") return html(res, '<h1>Acme</h1><img src="/page.png"><iframe src="/same"></iframe><iframe src="http://framed.example/other"></iframe><div style="height:900px"></div><img src="/last.png"><script>fetch("/page-fetch"); new Worker("/w.js"); new SharedWorker("/shared.js"); navigator.serviceWorker.register("/sw.js");</script>');
      if (req.url === "/same") return html(res, '<h2>Same</h2><img src="/same.png"><script>fetch("/same-fetch");</script>');
      if (req.url === "/last.png") {
        const timer = setTimeout(() => png(res), 20_000);
        last = () => {
          clearTimeout(timer);
          last = null;
          png(res);
        };
        if (all()) last();
        return;
      }
      if (/\.png$/.test(req.url)) return png(res);
      if (req.url === "/w.js") return js(res, 'fetch("/from-worker");');
      if (req.url === "/shared.js") return js(res, 'fetch("/from-shared");');
      if (req.url === "/sw.js") return js(res, 'self.addEventListener("install", (event) => event.waitUntil(fetch("/from-sw")));');
      res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
    });
    const stand = reachAt({ "93.184.215.15:80": `127.0.0.1:${new URL(origin).port}` });
    const root = tempDir();
    try {
      const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 1, sizes: "desktop", lang: "tr", timeLimit: 150_000 });
      assert.equal(manifest.pages.length, 1);
      for (const key of TR) assert.deepEqual(asked.get(key), (asked.get(key) || ["(not asked)"]).map(() => "tr"), key);
      // The browser's own languages, those of the machine's locale, as
      // en-US,en;q=0.9: never the tr the run asked for alone.
      for (const key of OWN) {
        const said = asked.get(key) || [];
        assert.ok(said.length && said.every((language) => language && language !== "tr"), `${key}: ${said.join(" | ") || "not asked"}`);
      }
    } finally {
      stand.restore();
      server.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
    // The README says so.
    const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8").replace(/\s+/g, " ");
    for (const sentence of [
      "the page and what it loads, a frame of its own site and what that loads, the page a frame of another site opens and the scripts of the page's workers and shared workers ask with `Accept-Language: tr`,",
      "A frame of another site sees the browser's own languages and locale, and what it loads asks with them; a page's workers see the browser's own languages in `navigator.languages`, and the script of a service worker and what a worker, a shared worker or a service worker fetches ask with them, as before.",
    ]) assert.ok(readme.includes(sentence), sentence);
  }),
);
