"use strict";

// A tour's demo.yaml recorded again as its own first lines say: the run
// again they give is the parameters, the folder and demo.yaml in it by
// their paths from the folder the demo was started in (see againWith() in
// demo.js), and a reader who writes that object to a file and runs the kit
// with it from that folder records the tour again into the same folder. A
// demo here is given its folder as makersmcp gives a hosted one, by its
// whole path through a link to the folder it starts in, with characters in
// its name that show nothing. The run again gives the address too, as a
// steps file's own url on this machine or its network opens nothing. Skipped
// where no browser or no ffmpeg is.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { findChrome } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { serve, tempProblem, missingOnCi } = require("./helpers");
const { CLI, ffmpeg, page, tempDir, withNames } = require("./demo-helpers");
const { makeDemo } = require("../skills/easyscreenshotkit/scripts/lib/demo");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

const missing = !findChrome() ? "no Chrome, Chromium, Edge or Brave installed" : !ffmpeg ? "no ffmpeg installed" : tempProblem();

// The kit as a program, started in `cwd`, with `input` on its stdin.
function run(argv, { cwd, input = "", env = process.env }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...argv], { cwd, env });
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
    assert.deepEqual(JSON.parse(said[1]), { command: "demo", url: `${origin}/`, steps: `.${path.sep}${name}${path.sep}demo.yaml`, out: `.${path.sep}${name}` });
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

// Until 0.2.0 a steps file's own url was opened as the address on the
// command line is, whatever host it was on, so the one who wrote a file
// chose the program of this machine or its network a demo opened, clicked
// in and typed into. Such a url stops the demo now before the browser
// starts, with the address to give beside the file: by --steps, by the
// parameters, on every host guardFor() finds here or on a private network.
// Nothing reaches the site, the browser is not started (CHROME_PATH is a
// program that notes each start), and no folder is made. The one on the
// public internet goes on to the browser, and so does the same local
// address once it is given beside the file, which wins over the file's.
test("a steps file's own url on this machine or its network stops the demo before the browser starts and is given back as what to add, and is opened once it is given beside the file", { skip: missing || (process.platform === "win32" && "the stand-in for the browser is a shell script"), timeout: 200_000 }, async () => {
  const seen = [];
  const { server, origin } = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", "<h1>Acme</h1><button id=pay>Pay</button>"));
  });
  const { port } = new URL(origin);
  const root = fs.realpathSync.native(tempDir());
  const started = path.join(root, "started");
  const browser = path.join(root, "browser");
  fs.writeFileSync(browser, `#!/bin/sh\necho started >> '${started}'\nexit 7\n`, { mode: 0o755 });
  const env = { ...process.env, CHROME_PATH: browser };
  const words = (url) => `easyscreenshotkit demo: Could not open ${url}: it comes from the steps file alone and is on this machine or its network, where a demo opens only the address you give it yourself. If this is the site you mean, give it beside the steps file, on the command line or in the parameters as "url": ${JSON.stringify(url)}.\n`;
  const file = (url) => {
    const at = path.join(root, "steps.yaml");
    fs.writeFileSync(at, `url: ${url}\nsteps:\n  - visit: /\n  - click: "#pay"\n`);
    return at;
  };
  try {
    for (const [given, url] of [
      [`${origin}/`, `${origin}/`],
      [`${origin}/pay?to=a`, `${origin}/pay?to=a`],
      [`http://localhost:${port}`, `http://localhost:${port}/`],
      [`http://app.localhost:${port}/`, `http://app.localhost:${port}/`],
      ["http://192.168.1.1/", "http://192.168.1.1/"],
      ["https://10.0.0.1:8443/", "https://10.0.0.1:8443/"],
      ["http://[::1]:9/", "http://[::1]:9/"],
      ["http://169.254.169.254/latest/", "http://169.254.169.254/latest/"],
    ]) {
      for (const [argv, input] of [[["demo", "--steps", file(given)], ""], [["--params", "-"], JSON.stringify({ command: "demo", steps: file(given) })]]) {
        const one = await run(argv, { cwd: root, input, env });
        assert.deepEqual([one.status, one.stderr, one.stdout], [1, words(url), ""], given);
      }
    }
    // An address past what a line names one by is given back by its start.
    const long = `${origin}/${"a".repeat(300)}`;
    const cut = await run(["demo", "--steps", file(long)], { cwd: root, env });
    assert.deepEqual([cut.status, cut.stderr], [1, words("x").replace("open x:", `open ${long.slice(0, 200)}:`).replace('"url": "x".', '"url".')]);
    // One with a user name and a password in it is named without them, as a
    // log of the run would keep them.
    const user = await run(["demo", "--steps", file(`http://ada:pw1234@127.0.0.1:${port}/pay?to=a`)], { cwd: root, env });
    assert.deepEqual([user.status, user.stderr], [1, words("x").replace("open x:", `open ${origin}/pay?to=a:`).replace('"url": "x".', '"url", as the file has it.')]);
    // Behind a proxy in fake-ip mode every name answers in one range, and
    // what is behind the name cannot be told: the words said that it is on
    // this machine or its network.
    await withNames({ "proxied.example": "198.18.0.3" }, () =>
      assert.rejects(makeDemo("", { steps: file("http://proxied.example/"), dir: path.join(root, "fake") }), {
        message: 'Could not open http://proxied.example/: it comes from the steps file alone and its name answers at 198.18.0.3, in the range a proxy in fake-ip mode gives every name, 198.18.0.0/15, so it can be on this machine or its network, where a demo opens only the address you give it yourself. If this is the site you mean, give it beside the steps file, on the command line or in the parameters as "url": "http://proxied.example/".',
      }),
    );
    assert.deepEqual([seen, fs.existsSync(started), fs.readdirSync(root).sort()], [[], false, ["browser", "steps.yaml"]]);
    // Given beside the file, the address goes on to the browser, and so
    // does a file's own on the public internet.
    const beside = await run(["demo", `${origin}/`, "--steps", file(`${origin}/`)], { cwd: root, env });
    assert.equal(beside.status, 1);
    assert.doesNotMatch(beside.stderr, /comes from the steps file alone/);
    assert.ok(fs.existsSync(started), beside.stderr);
    fs.rmSync(started);
    const was = process.env.CHROME_PATH;
    process.env.CHROME_PATH = browser;
    try {
      await withNames({ "acme.example": "93.184.216.34" }, () => assert.rejects(makeDemo("", { steps: file("https://acme.example/"), dir: path.join(root, "public") }), (err) => !/comes from the steps file alone/.test(err.message)));
    } finally {
      if (was === undefined) delete process.env.CHROME_PATH;
      else process.env.CHROME_PATH = was;
    }
    assert.ok(fs.existsSync(started));
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
