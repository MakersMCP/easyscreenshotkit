"use strict";

// What the kit puts on the command lines of the programs it starts, the
// browser and ffmpeg, and the names it gives its folders: no value from
// outside, as the owner's rule of 2026-11-23 asks (I2 of the injection
// plan), but the paths of the run's own files where I3 allows them.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { findChrome } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { findFfmpeg } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { serve, sh, tempProblem, missingOnCi } = require("./helpers");
const { page, runCli, tempDir } = require("./shots-helpers");

// On CI a runner without the browser or ffmpeg fails the file here.
missingOnCi();

const noTemp = tempProblem();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp;
const noFfmpeg = noBrowser || (!findFfmpeg() && "no ffmpeg installed");

// A browser for CHROME_PATH that writes the switches it was given, one a
// line and a line of --- after them, to `log`, and is then the real one,
// in the same process, as a launcher script of a browser's own is.
function noting(root, log) {
  const wrapper = path.join(root, "noting-browser");
  fs.writeFileSync(wrapper, `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done >> ${sh(log)}\necho --- >> ${sh(log)}\nexec ${sh(findChrome())} "$@"\n`, { mode: 0o755 });
  return wrapper;
}

// The language a run asks for reached the browser's command line as
// --lang=<code> until 0.2.0, where every user of the machine could read it
// in /proc, and on Linux the browser took nothing from it there (see
// launch() in chrome.js): the page has the language over DevTools alone,
// its navigator.language and the Accept-Language of its requests. A demo's
// recording browser was started with it too.
test("the language a run or a demo asks for reaches the page and stands on no command line of the browser's", { skip: noBrowser || (process.platform === "win32" && "the browser's stand-in is a shell script"), timeout: 300_000 }, async () => {
  const asked = [];
  const { server, origin } = await serve((req, res) => {
    asked.push([req.url, req.headers["accept-language"]]);
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools", '<h1 id="h"></h1><div style="height:600px"></div><script>document.getElementById("h").textContent = `Language ${navigator.language} of ${navigator.languages.join(" ")}`;</script>'));
  });
  const root = tempDir();
  const log = path.join(root, "switches.log");
  const env = { ...process.env, CHROME_PATH: noting(root, log) };
  try {
    const run = await runCli([`${origin}/`, "--lang", "tr", "--pages", "1", "--sizes", "desktop", "--json", "--out", path.join(root, "shots")], { env });
    assert.equal(run.status, 0, run.stderr);
    const manifest = JSON.parse(run.stdout);
    assert.deepEqual(manifest.pages[0].shots[0].headings.map((heading) => heading.text), ["Language tr of tr"]);
    assert.ok(asked.length && asked.every(([, language]) => language === "tr"), JSON.stringify(asked));
    if (!noFfmpeg) {
      const demo = await runCli(["demo", `${origin}/`, "--lang", "tr", "--pages", "1", "--no-gif", "--timeout", "240", "--out", path.join(root, "demo")], { env });
      assert.equal(demo.status, 0, demo.stderr);
    }
    const starts = fs.readFileSync(log, "utf8").split("---\n").filter(Boolean);
    // The run's browser, and a demo's two: its recording and its frames'.
    assert.equal(starts.length, noFfmpeg ? 1 : 3);
    for (const start of starts) assert.ok(!start.split("\n").some((arg) => arg.startsWith("--lang")), start);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
