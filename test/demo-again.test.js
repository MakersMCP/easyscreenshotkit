"use strict";

// A tour's demo.yaml recorded again as its own first lines say: the run
// again they give is the parameters, the folder and demo.yaml in it by
// their paths from the folder the demo was started in (see againWith() in
// demo.js), and a reader who writes that object to a file and runs the kit
// with it from that folder records the tour again into the same folder. A
// demo here is given its folder as makersmcp gives a hosted one, by its
// whole path through a link to the folder it starts in, with characters in
// its name that show nothing. Skipped where no browser or no ffmpeg is.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { findChrome } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { serve, tempProblem, missingOnCi } = require("./helpers");
const { CLI, ffmpeg, page, tempDir } = require("./demo-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

const missing = !findChrome() ? "no Chrome, Chromium, Edge or Brave installed" : !ffmpeg ? "no ffmpeg installed" : tempProblem();

// The kit as a program, started in `cwd`, with `input` on its stdin.
function run(argv, { cwd, input = "" }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...argv], { cwd });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

// The first build of 0.2.0 gave the run again from the folder's path as it
// was given, so a hosted tour's demo.yaml named the worker's job folder and
// a folder given through a link named the link, and wrote it through
// jsonText(), which left out what shows nothing in the folder's name, so it
// named another folder (its verify's should 4 and note); and no test read
// the run again a real tour's demo.yaml gives, so with its first lines put
// back to "easyscreenshotkit demo --steps demo.yaml" every test passed (its
// should 1).
test("a tour's demo.yaml gives its run again as the parameters from the folder the demo was started in, its folder's name whole, and they record the tour again into that folder", { skip: missing, timeout: 600_000 }, async () => {
  const menu = '<header><nav><a href="/features">Features</a> <a href="/pricing">Pricing</a></nav></header>';
  const sections = (name) => `<main><h1>${name}</h1>${[1, 2, 3].map((i) => `<section style="height:700px"><h2>Part ${i} of ${name}</h2><p>Words.</p></section>`).join("")}</main>`;
  const { server, origin } = await serve((req, res) => {
    const html = (name) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(name, `${menu}${sections(name)}`));
    if (req.url === "/") return html("Acme");
    if (req.url === "/pricing") return html("Pricing");
    if (req.url === "/features") return html("Features");
    res.writeHead(404).end("no");
  });
  const root = fs.realpathSync.native(tempDir());
  try {
    // The folder the demo starts in, and a link to it, through which the
    // parameters name the demo's folder by its whole path.
    const start = path.join(root, "start");
    fs.mkdirSync(start);
    fs.symlinkSync(start, path.join(root, "base"), "dir");
    const name = `tour​z⁠w﻿${String.fromCodePoint(0xe0041)}`;
    const tour = await run(["--params", "-"], { cwd: start, input: JSON.stringify({ command: "demo", url: `${origin}/`, pages: 2, "no-gif": true, out: path.join(root, "base", name) }) });
    assert.equal(tour.status, 0, tour.stderr);
    const dir = path.join(start, name);
    const yaml = fs.readFileSync(path.join(dir, "demo.yaml"), "utf8");
    const said = /record again from the folder this demo was started in with the parameters (\{.*\})\.$/m.exec(yaml);
    assert.ok(said, yaml.slice(0, 2_000));
    assert.deepEqual(JSON.parse(said[1]), { command: "demo", steps: `.${path.sep}${name}${path.sep}demo.yaml`, out: `.${path.sep}${name}` });
    // No folder above the one the demo was started in, as a worker's.
    assert.ok(!yaml.includes(root), yaml.slice(0, 2_000));
    // The summary gives the same, and names the folder from there, with
    // what shows nothing in its name written as an address writes it.
    const lines = tour.stdout.split("\n");
    assert.ok(lines.includes(`  demo.yaml   the tour as steps: edit it, and record again with the parameters ${said[1]}`), tour.stdout);
    const shown = `.${path.sep}tour%E2%80%8Bz%E2%81%A0w%EF%BB%BF%F3%A0%81%81`;
    assert.match(lines[0], /^Recorded a \d+ s demo of 127\.0\.0\.1 in /);
    assert.ok(lines[0].endsWith(` in ${shown}`), lines[0]);
    assert.ok(!tour.stdout.includes(root), tour.stdout);
    // Recorded again with them, from that folder, as a reader would: the
    // tour's steps into the same folder, which keeps its demo.yaml.
    const before = JSON.parse(fs.readFileSync(path.join(dir, "steps.json"), "utf8"));
    fs.writeFileSync(path.join(start, "again.json"), said[1]);
    const again = await run(["--params-once", "again.json"], { cwd: start });
    assert.equal(again.status, 0, again.stderr);
    assert.ok(!fs.existsSync(path.join(start, "again.json")));
    assert.ok(again.stdout.split("\n")[0].endsWith(` in ${shown}`), again.stdout);
    assert.doesNotMatch(again.stdout, /demo\.yaml {3}/);
    assert.equal(fs.readFileSync(path.join(dir, "demo.yaml"), "utf8"), yaml);
    const after = JSON.parse(fs.readFileSync(path.join(dir, "steps.json"), "utf8"));
    assert.equal(after.url, before.url);
    assert.deepEqual(after.steps.map((step) => step.label), before.steps.map((step) => step.label));
    assert.ok(fs.statSync(path.join(dir, "demo.mp4")).size > 0);
    assert.deepEqual(fs.readdirSync(start).sort(), [name]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
