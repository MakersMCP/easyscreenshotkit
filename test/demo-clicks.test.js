"use strict";

// Whole recordings in a real headless browser with ffmpeg (skipped when
// either is missing) against small sites served from this process: what a
// demo's clicks and visits open and what they cannot (a download, a program
// of this machine through tel: or mailto:, an address the run does not
// open), pages that stop answering or store past 1 GiB, and the words a site
// gives, held to one line with nothing that acts on the terminal.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { makeDemo } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { findChrome, launch, HOLDS } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { pngText } = require("../skills/easyscreenshotkit/scripts/lib/png");
const { serve, near, relayBrowser, tempProblem, missingOnCi, sh } = require("./helpers");
const { portalBus } = require("./bus");
const { CLI, ffmpeg, GREEN, PURPLE, RED, ORANGE, TEAL, page, fixture, frameOf, tempDir, unzoomed, snapshot, withNames } = require("./demo-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

// A temp folder the kit starts no browser from skips every test that
// starts one, with the kit's own reason (see helpers.js tempProblem).
const noTemp = tempProblem();
const missing = !findChrome() ? "no Chrome, Chromium, Edge or Brave installed" : !ffmpeg ? "no ffmpeg installed" : noTemp;

// A step that clicks a link to a file served as an attachment. Chrome on
// Linux saves a download in the Downloads folder of the home it runs with;
// the demo's browser saves nothing, there or anywhere else.
test("a click on a download link saves no file", { skip: missing || (process.platform !== "linux" && "Chrome reads where it saves a download from HOME on Linux only"), timeout: 300_000 }, async () => {
  const seen = [];
  const { server, origin } = await serve((req, res) => {
    seen.push(req.url);
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Get it | Acme", '<h1>Get it</h1><p style="font-size:32px;padding:0 40px"><a href="/file.bin">Get the file</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    if (req.url === "/file.bin") return res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="from-the-site.txt"' }).end("written by the site\n");
    if (req.url === "/get") return res.writeHead(302, { Location: "/file.bin" }).end();
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const steps = path.join(root, "get.yaml");
  fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Get the file"\n    zoom: false\n  - wait: 1\n');
  const env = { ...process.env, HOME: home };
  delete env.XDG_CONFIG_HOME;
  delete env.XDG_DOWNLOAD_DIR;
  // Every file under root that the site sent, by its name or its bytes.
  const fromTheSite = () => {
    const found = [];
    const walk = (at) => {
      for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
        const file = path.join(at, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (entry.isFile() && (/from-the-site|\.crdownload$/.test(entry.name) || fs.readFileSync(file, "utf8") === "written by the site\n")) found.push(path.relative(root, file));
      }
    };
    walk(root);
    return found;
  };
  try {
    const child = spawn(process.execPath, [CLI, "demo", origin, "--steps", steps, "--out", path.join(root, "demo"), "--no-gif"], { env });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    const status = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(status, 0, stderr);
    assert.ok(seen.includes("/file.bin"), "the click sent the browser to the file");
    assert.deepEqual(fromTheSite(), []);
    assert.deepEqual(fs.readdirSync(path.join(root, "demo")).sort(), ["demo.mp4", "poster.png", "steps.json"]);
    const { notes } = JSON.parse(fs.readFileSync(path.join(root, "demo", "steps.json"), "utf8"));
    assert.deepEqual(notes.filter((note) => /download/.test(note)), [`The page started a download of ${origin}/file.bin, which the browser refused: no file was saved.`]);

    // An address that answers with a file is no page to record: a tour
    // leaves it out and says so, and a visit step to one stops the demo,
    // with the demo before it as it was.
    const dir = path.join(root, "demo");
    const before = snapshot(dir);
    const run = (args) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [CLI, "demo", ...args], { env });
        let err = "";
        child.stderr.on("data", (d) => (err += d));
        child.on("close", (code) => resolve({ code, err }));
      });
    const visit = path.join(root, "visit.yaml");
    fs.writeFileSync(visit, "steps:\n  - visit: /\n  - visit: /get\n");
    const refused = await run([origin, "--steps", visit, "--out", dir, "--no-gif"]);
    assert.equal(refused.code, 1, refused.err);
    assert.match(refused.err, /^easyscreenshotkit demo: step 2 \(visit\): Could not open .*\/get: it answers with a file to download instead of a page\.$/m);
    assert.deepEqual(snapshot(dir), before);
    const tour = await run([origin, "--pages", "2", "--page", "/get", "--no-gif", "--out", path.join(root, "tour")]);
    assert.equal(tour.code, 0, tour.err);
    const toured = JSON.parse(fs.readFileSync(path.join(root, "tour", "steps.json"), "utf8"));
    assert.ok(toured.notes.includes(`Left out ${origin}/get: a file to download instead of a page.`), toured.notes.join("\n"));
    assert.deepEqual(fromTheSite(), []);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo's command line run with the machine's programs and the desktop cut
// off: stand-ins on PATH for the programs the browser hands an address of
// another kind to, and for xdg-settings and xdg-mime, which it asks first
// which program opens one, each writing down that it was started; a session
// bus of the test's own with a stand-in for the desktop's portal that
// writes down what it is asked to open (see bus.js), or one where nothing
// listens, never the user's own, which a program given no bus can find in
// XDG_RUNTIME_DIR; and no display. Resolves to { demo(args): the run's
// status, stdout and stderr; node(args): the same for node with args, as a
// script of the test's own; started(): what the stand-ins wrote; opened:
// what the portal was asked; close() }. t: the test, whose end stops the
// bus whatever happens (see portalBus() in bus.js).
async function cutOff(root, t) {
  const dir = path.join(root, "handlers");
  fs.mkdirSync(dir);
  const log = path.join(root, "started.log");
  for (const name of ["xdg-open", "xdg-email", "x-www-browser", "www-browser", "sensible-browser", "xdg-settings", "xdg-mime", "gio", "kde-open", "gnome-open", "exo-open"]) fs.writeFileSync(path.join(dir, name), `#!/bin/sh\necho "$0 $*" >> ${sh(log)}\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` };
  for (const name of ["DISPLAY", "WAYLAND_DISPLAY", "WAYLAND_SOCKET", "XDG_CURRENT_DESKTOP", "DESKTOP_SESSION", "BROWSER"]) delete env[name];
  const { bus, portal, close } = await portalBus(root, t);
  Object.assign(env, bus ? { DBUS_SESSION_BUS_ADDRESS: bus.address, XDG_RUNTIME_DIR: bus.dir, XDG_CURRENT_DESKTOP: "GNOME" } : { DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "no-bus")}`, XDG_RUNTIME_DIR: root });
  // Not spawnSync: this process's server answers the browser.
  const node = (args) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, args, { env });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
  return {
    demo: (args) => node([CLI, "demo", ...args]),
    node,
    started: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : ""),
    opened: portal ? portal.opened : [],
    close,
  };
}

// No click of a demo makes the browser start a program of this machine: a
// click on a mailto: or a news: link, or on a button that opens a window at
// mailto:, had the browser start the user's own mail program, through the
// desktop's portal on the session bus or through xdg-email on PATH, and so
// did a click on a link to a page that redirects to mailto:, which went
// without a note too. The stand-ins on PATH, and the one for the portal on
// a bus of the test's own, write down any start, so no test starts a real
// one (see cutOff).
test("no click of a demo makes the browser start a program of this machine", { skip: missing || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 200_000 }, async (t) => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/bounce") return res.writeHead(302, { Location: "mailto:bounce@example.com" }).end();
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, html).end(page("Contact | Acme", '<h1>Contact</h1><p style="font-size:32px;padding:0 40px"><a href="mailto:sales@example.com?subject=Hello">Write to us</a> <a href="news:comp.lang.c">News</a> <a href="/bounce">Bounce</a> <button onclick="window.open(\'mailto:open@example.com\')">Open a window</button></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
  });
  const root = tempDir();
  const cut = await cutOff(root, t);
  const steps = path.join(root, "steps.yaml");
  // The window first: once the browser has handed out an address, it opens
  // no window for the next one, and says nothing of it. A redirect to
  // mailto: is not followed, so it hands out nothing.
  fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Open a window"\n    zoom: false\n  - click: "text=Bounce"\n    zoom: false\n  - click: "text=Write to us"\n    zoom: false\n  - click: "text=News"\n    zoom: false\n  - wait: 1\n');
  try {
    const run = await cut.demo([origin, "--steps", steps, "--no-gif", "--json", "--out", path.join(root, "demo")]);
    assert.equal(run.status, 0, run.stderr);
    const { notes, pages } = JSON.parse(run.stdout);
    for (const note of [
      "The page tried to open mailto:bounce@example.com, which is not a web address: it was not opened, and the page stayed where it was.",
      "The page tried to open mailto:sales@example.com?subject=Hello, which is not a web address: it was not opened, and the page stayed where it was.",
      "The page tried to open news:comp.lang.c, which is not a web address: it was not opened, and the page stayed where it was.",
      "The page tried to open a window at mailto:open@example.com, which is not a web address: it was not opened.",
    ]) {
      assert.ok(notes.includes(note), `${note}\n${notes.join("\n")}`);
    }
    assert.deepEqual(pages.map((p) => p.url), [`${origin}/`]);
    assert.equal(cut.started(), "");
    assert.deepEqual(cut.opened, []);
  } finally {
    await cut.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// On macOS and Windows the page's own guard cancels such a click's move (see
// HOLDS in chrome.js), tried here on Linux: the browser is not asked to open
// the address, so the tab takes the next click, one on a tel: link before
// it too, and steps.json names each address as not opened, also of a page
// a later step left. A window a click opens at mailto: is no move of the
// page's, and its note says the browser may have handed the address on.
test("where the browser's programs cannot be kept from it, a demo's click on a mailto: or a tel: link is cancelled in the page, and the next click lands", { skip: missing, timeout: 200_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Contact | Acme", '<h1>Contact</h1><p style="font-size:32px;padding:0 40px"><a href="mailto:sales@example.com?subject=Hello">Write to us</a> <a href="tel:+15551234567">Call us</a> <a href="/pricing">Pricing</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", `<h1>Pricing</h1><p style="font-size:32px;padding:0 40px"><a href="acme-app:open">Open the app</a> <button onclick="window.open('mailto:open@example.com')">Open a window</button></p><div style="height:1400px;background:rgb(0,0,220)"></div>`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Write to us"\n    zoom: false\n  - click: "text=Call us"\n    zoom: false\n  - click: "text=Pricing"\n    zoom: false\n  - click: "text=Open the app"\n    zoom: false\n  - click: "text=Open a window"\n    zoom: false\n  - wait: 1\n');
  const held = HOLDS.moves;
  HOLDS.moves = true;
  try {
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 180_000 });
    assert.equal(manifest.steps[3].opened, `${origin}/pricing`);
    assert.deepEqual(manifest.pages.map((one) => one.url), [`${origin}/`, `${origin}/pricing`]);
    const tried = (url) => `The page tried to open ${url}, which is not a web address: it was not opened, and the page stayed where it was.`;
    assert.deepEqual(manifest.notes.filter((note) => /tried to open/.test(note)), [
      tried("mailto:sales@example.com?subject=Hello"),
      tried("tel:+15551234567"),
      tried("acme-app:open"),
      "The page tried to open a window at mailto:open@example.com, which is not a web address: the browser may have handed it to a program of this machine.",
    ]);
  } finally {
    HOLDS.moves = held;
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Some versions of Chrome, 155 among them, take no more input in a tab once
// a page of it tried to open an address of another kind that they ask
// before they open, as tel:: every later click and key did nothing, while
// steps.json listed each as done and the demo ended well without the page
// the next click opens. A demo that meets such a tab stops at the next step
// that needs input and says why; with a version that does not do so, the
// next click opens its page.
test("a demo's click after one on a tel: link opens its page, or the demo says the browser took no more clicks", { skip: missing || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 200_000 }, async (t) => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Contact | Acme", '<h1>Contact</h1><p style="font-size:32px;padding:0 40px"><a href="tel:+15551234567">Call us</a> <a href="/pricing">Pricing</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", '<h1>Pricing</h1><div style="height:1400px;background:rgb(0,0,220)"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const cut = await cutOff(root, t);
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Call us"\n    zoom: false\n  - click: "text=Pricing"\n    zoom: false\n  - wait: 1\n');
  try {
    const run = await cut.demo([origin, "--steps", steps, "--no-gif", "--json", "--out", path.join(root, "demo")]);
    if (run.status === 0) {
      const { steps: done, pages } = JSON.parse(run.stdout);
      assert.equal(done[2].opened, `${origin}/pricing`, run.stdout);
      assert.deepEqual(pages.map((p) => p.url), [`${origin}/`, `${origin}/pricing`]);
    } else {
      assert.equal(run.status, 1, run.stderr);
      assert.equal(run.stderr.trim().split("\n").pop(), "easyscreenshotkit demo: step 3 (click): the browser took no more clicks or keys after the page tried to open tel:+15551234567, as some versions of Chrome do. Leave out the step that goes there, or make it the last click or key of the steps.");
      assert.equal(fs.existsSync(path.join(root, "demo")), false);
    }
    assert.equal(cut.started(), "");
    assert.deepEqual(cut.opened, []);
  } finally {
    await cut.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The check that a tab still takes clicks and keys after a page of it tried
// to open an address of another kind moves the real mouse where the page
// itself hears it. A frame, as a map or a video is, takes the moves over it
// in a document of its own: with one under the pointer, as a scroll can
// put it there, the page heard nothing, and a demo whose next click was
// fine stopped after a click on a mailto: link, which leaves the tab as it
// was, with a sentence that blamed the browser. The frames under the
// pointer are set aside for the moment of the check, one of the page's
// process and one of a process of its own (a sandboxed frame) alike, also
// where they cover the whole screen.
const contactPage = (link, frame) => page("Contact | Acme", `<h1>Contact</h1><p style="font-size:32px;padding:0 40px">${link}</p>${frame}<p style="font-size:32px;padding:0 40px"><a href="/pricing">See pricing</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>`);
const mapFrame = (height, sandboxed = false) => `<iframe${sandboxed ? " sandbox" : ""} src="/map" style="display:block;width:100vw;height:${height}px;border:0;margin:0"></iframe>`;
// A frame in a shadow root the page keeps closed, which the page's own
// elementFromPoint gives as its host: an element of its own, as a map's
// is, or a div.
const closedFrame = (tag, frame) => {
  const id = `holder-${tag}`;
  const fill = (el) => `${el}.attachShadow({ mode: "closed" }).innerHTML = ${JSON.stringify(frame)};`;
  if (tag.includes("-")) return `<${tag} style="display:block;width:100vw;height:2400px"></${tag}><script>customElements.define("${tag}", class extends HTMLElement { constructor() { super(); ${fill("this")} } });</script>`;
  return `<${tag} id="${id}" style="display:block;width:100vw;height:2400px"></${tag}><script>${fill(`document.getElementById("${id}")`)}</script>`;
};

test("a demo's click after one on a mailto: link opens its page with a frame under the pointer, and with frames all over the screen", { skip: missing || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 720_000 }, async (t) => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const write = '<a href="mailto:hello@example.com">Write to us</a>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(contactPage(write, mapFrame(900)));
    if (req.url === "/wall") return res.writeHead(200, html).end(contactPage(write, mapFrame(2400)));
    if (req.url === "/boxed") return res.writeHead(200, html).end(contactPage(write, mapFrame(2400, true)));
    if (req.url === "/shadow") return res.writeHead(200, html).end(contactPage(write, closedFrame("x-map", mapFrame(2400))));
    if (req.url === "/shadow-box") return res.writeHead(200, html).end(contactPage(write, closedFrame("div", mapFrame(2400, true))));
    if (req.url === "/map") return res.writeHead(200, html).end(page("Map", '<div style="height:2400px;background:rgb(200,200,255)"></div>'));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", '<h1>Pricing</h1><div style="height:1400px;background:rgb(0,0,220)"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const cut = await cutOff(root, t);
  try {
    // The scroll puts the frame under the pointer, which the click on the
    // mailto: link left at the top; on /wall and /boxed the frame then fills
    // the screen, and on /shadow and /shadow-box one in a shadow root that
    // the page keeps closed does.
    for (const [at, by] of [["/", 300], ["/wall", 500], ["/boxed", 500], ["/shadow", 500], ["/shadow-box", 500]]) {
      const steps = path.join(root, `steps-${at.slice(1) || "home"}.yaml`);
      fs.writeFileSync(steps, `steps:\n  - visit: ${at}\n  - click: "text=Write to us"\n    zoom: false\n  - scroll: ${by}\n  - click: "text=See pricing"\n    zoom: false\n  - wait: 1\n`);
      const run = await cut.demo([origin, "--steps", steps, "--no-gif", "--json", "--out", path.join(root, `demo-${at.slice(1) || "home"}`)]);
      assert.equal(run.status, 0, `${at}: ${run.stderr}`);
      const { steps: done, pages, notes } = JSON.parse(run.stdout);
      assert.equal(done[3].opened, `${origin}/pricing`, `${at}: ${run.stdout}`);
      assert.deepEqual(pages.map((p) => p.url), [`${origin}${at}`, `${origin}/pricing`], at);
      assert.ok(notes.includes("The page tried to open mailto:hello@example.com, which is not a web address: it was not opened, and the page stayed where it was."), notes.join("\n"));
    }
    assert.equal(cut.started(), "");
    assert.deepEqual(cut.opened, []);
  } finally {
    await cut.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same after a click on a tel: link, once a frame fills the screen: the
// check was left out there, as it was where frames covered the whole
// screen, and with a browser that takes no more input after tel:, as Chrome
// 155 and 157 do, the next click did nothing while steps.json listed it as
// done and the demo ended well. The demo now stops at it with its sentence,
// or, with a browser that still takes input, the click opens its page.
test("a demo's click after one on a tel: link opens its page, or the demo says the browser took no more clicks, with frames all over the screen", { skip: missing || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 450_000 }, async (t) => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const call = '<a href="tel:+15551234567">Call us</a>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/wall") return res.writeHead(200, html).end(contactPage(call, mapFrame(2400)));
    if (req.url === "/boxed") return res.writeHead(200, html).end(contactPage(call, mapFrame(2400, true)));
    if (req.url === "/shadow") return res.writeHead(200, html).end(contactPage(call, closedFrame("x-map", mapFrame(2400))));
    if (req.url === "/map") return res.writeHead(200, html).end(page("Map", '<div style="height:2400px;background:rgb(200,200,255)"></div>'));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", '<h1>Pricing</h1><div style="height:1400px;background:rgb(0,0,220)"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const cut = await cutOff(root, t);
  try {
    for (const at of ["/wall", "/boxed", "/shadow"]) {
      const steps = path.join(root, `steps-${at.slice(1)}.yaml`);
      fs.writeFileSync(steps, `steps:\n  - visit: ${at}\n  - click: "text=Call us"\n    zoom: false\n  - scroll: 500\n  - click: "text=See pricing"\n    zoom: false\n  - wait: 1\n`);
      const out = path.join(root, `demo-${at.slice(1)}`);
      const run = await cut.demo([origin, "--steps", steps, "--no-gif", "--json", "--out", out]);
      if (run.status === 0) {
        const { steps: done, pages } = JSON.parse(run.stdout);
        assert.equal(done[3].opened, `${origin}/pricing`, `${at}: ${run.stdout}`);
        assert.deepEqual(pages.map((p) => p.url), [`${origin}${at}`, `${origin}/pricing`], at);
      } else {
        assert.equal(run.status, 1, `${at}: ${run.stderr}`);
        assert.equal(run.stderr.trim().split("\n").pop(), "easyscreenshotkit demo: step 4 (click): the browser took no more clicks or keys after the page tried to open tel:+15551234567, as some versions of Chrome do. Leave out the step that goes there, or make it the last click or key of the steps.", at);
        assert.equal(fs.existsSync(out), false, at);
      }
    }
    assert.equal(cut.started(), "");
    assert.deepEqual(cut.opened, []);
  } finally {
    await cut.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The frames set aside for the check get their pointer events back after
// it, also when the page did not answer it in time, as one whose main
// thread is held: they took none for the rest of the page, a map no more
// drags and a video no more clicks. The page's answer is let go here as a
// late one is, after it ran.
test("the check that a demo's tab still takes clicks gives the frames their pointer events back, also when the page did not answer it in time", { skip: missing, timeout: 150_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const write = '<a href="mailto:hello@example.com">Write to us</a>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/wall") return res.writeHead(200, html).end(contactPage(write, mapFrame(2400)));
    if (req.url === "/shadow-box") return res.writeHead(200, html).end(contactPage(write, closedFrame("div", mapFrame(2400, true))));
    if (req.url === "/map") return res.writeHead(200, html).end(page("Map", '<div style="height:2400px;background:rgb(200,200,255)"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const { Recorder } = require("../skills/easyscreenshotkit/scripts/lib/record");
  const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
  setTimeLimit(140_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const recorder = new Recorder(chrome, { dir: root, base: `${origin}/` });
    await recorder.open();
    try {
      for (const at of ["/wall", "/shadow-box"]) {
        await recorder.run({ action: "visit", url: at });
        recorder.cursor = { x: 800, y: 600 };
        const tab = recorder.tab;
        // What is under the pointer as the browser routes the mouse: the
        // frame, hit inside or as the element that holds it.
        const hit = async () => {
          const [x, y] = (await tab.send("Runtime.evaluate", { expression: "[scrollX, scrollY]", returnByValue: true })).result.value;
          const at = await tab.send("DOM.getNodeForLocation", { x: 800 + x, y: 600 + y });
          if (at.frameId !== tab.targetId) return "the frame";
          const { node } = await tab.send("DOM.describeNode", { backendNodeId: at.backendNodeId });
          return node.nodeName === "IFRAME" ? "the frame" : node.nodeName;
        };
        assert.equal(await hit(), "the frame", at);
        const style = (await tab.send("Runtime.evaluate", { expression: "String(document.querySelector('iframe') && document.querySelector('iframe').style.cssText)", returnByValue: true })).result.value;
        const real = recorder.eval.bind(recorder);
        recorder.eval = async (expression, timeout) => {
          const value = await real(expression, timeout);
          return /__easyscreenshotkitMoved = false/.test(expression) ? undefined : value;
        };
        try {
          assert.equal(await recorder.inputReaches(), true, at);
        } finally {
          delete recorder.eval;
        }
        assert.equal(await hit(), "the frame", at);
        assert.equal((await tab.send("Runtime.evaluate", { expression: "String(document.querySelector('iframe') && document.querySelector('iframe').style.cssText)", returnByValue: true })).result.value, style, at);
      }
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A redirect to an address of another kind is not followed (see
// guardBrowser() in chrome.js): the browser never sees the address, and the
// tab takes clicks and keys after it as before. So the demo checks that the
// tab still takes them after a page asked the browser to open such an
// address, as a click on a tel: link does, and not after a click on a link
// that redirects to one, where it checked and, on a page it misjudged,
// stopped with a sentence that blamed the browser for an address it was
// never given. The recorder runs in a process cut off from the machine's
// programs, as a demo does (see cutOff).
test("a demo checks the tab after a click on a tel: link, and not after one on a link that redirects to tel:", { skip: missing || (process.platform !== "linux" && "the browser starts these programs through PATH and the session bus on Linux only"), timeout: 120_000 }, async (t) => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Contact | Acme", '<h1>Contact</h1><p style="font-size:32px;padding:0 40px"><a href="/call">Call the office</a> <a href="tel:+15551234567">Call us</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    if (req.url === "/call") return res.writeHead(302, { Location: "tel:+15550000000" }).end();
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const cut = await cutOff(root, t);
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  const frames = path.join(root, "frames");
  fs.mkdirSync(frames);
  // The address of another kind the recorder holds to check the tab by,
  // after each click.
  const script = `
    const { launch } = require(${JSON.stringify(path.join(lib, "chrome"))});
    const { guardFor } = require(${JSON.stringify(path.join(lib, "address"))});
    const { Recorder } = require(${JSON.stringify(path.join(lib, "record"))});
    require(${JSON.stringify(path.join(lib, "time"))}).setTimeLimit(100000);
    (async () => {
      const chrome = await launch();
      const held = [];
      try {
        chrome.guard = await guardFor(${JSON.stringify(`${origin}/`)});
        const recorder = new Recorder(chrome, { dir: ${JSON.stringify(frames)}, base: ${JSON.stringify(`${origin}/`)} });
        await recorder.open();
        await recorder.run({ action: "visit", url: "/" });
        for (const text of ["Call the office", "Call us"]) {
          await recorder.run({ action: "click", target: { text }, zoom: 1 });
          held.push(recorder.outside);
        }
        await recorder.close();
      } finally {
        await chrome.close();
      }
      process.stdout.write(JSON.stringify(held));
    })().catch((err) => {
      console.error(err.stack);
      process.exit(1);
    });`;
  try {
    const run = await cut.node(["-e", script]);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), ["", "tel:+15551234567"]);
    assert.equal(cut.started(), "");
    assert.deepEqual(cut.opened, []);
  } finally {
    await cut.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page stays on camera 1.1 s at least before a visit leaves it, as a tour
// waits after each page it opens: a visit right after the visit or the click
// that opened a page took it off camera at once, so it was in the video for
// a millisecond or not at all, and steps.json listed it or not by chance: a
// steps file of three visits made a video of 1.1 s in which the second page
// never showed.
test("a demo shows each page of visits one after the other, and a page a click opened before the visit after it", { skip: missing, timeout: 500_000 }, async () => {
  const colors = { "/alpha": GREEN, "/beta": PURPLE, "/gamma": ORANGE, "/delta": TEAL };
  const fill = ([r, g, b]) => `body{background:rgb(${r},${g},${b})}`;
  const { server, origin } = await serve((req, res) => {
    const color = colors[req.url];
    if (!color) return res.writeHead(404).end("not found");
    const name = req.url.slice(1);
    const body = req.url === "/alpha" ? `<h1>Alpha</h1><p style="font-size:32px;padding:0 40px"><a href="/beta">Beta</a></p>` : `<h1>${name}</h1>`;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(`${name} | Acme`, `${body}<div style="height:1400px"></div>`, fill(color)));
  });
  const root = tempDir();
  try {
    for (const [name, steps, paths] of [
      ["visits", "steps:\n  - visit: /alpha\n  - visit: /gamma\n  - visit: /delta\n", ["/alpha", "/gamma", "/delta"]],
      ["click", 'steps:\n  - visit: /alpha\n  - click: "text=Beta"\n    zoom: false\n  - visit: /gamma\n  - visit: /delta\n', ["/alpha", "/beta", "/gamma", "/delta"]],
    ]) {
      const file = path.join(root, `${name}.yaml`);
      fs.writeFileSync(file, steps);
      const dir = path.join(root, name);
      const { manifest } = await makeDemo(origin, { dir, steps: file, gif: false, timeLimit: 280_000 });
      assert.deepEqual(manifest.pages.map((p) => new URL(p.url).pathname), paths, name);
      for (const shown of manifest.pages.slice(name === "click" ? 1 : 0)) assert.ok(shown.end - shown.start >= 1, `${name}: ${shown.url} from ${shown.start} to ${shown.end}`);
      // Each page is in the video, in its own color, halfway through its time.
      for (const shown of manifest.pages) {
        const frame = await frameOf(path.join(dir, "demo.mp4"), (shown.start + shown.end) / 2);
        const color = colors[new URL(shown.url).pathname];
        assert.ok(near(unzoomed(frame, 800, 600), color), `${name}: ${shown.url} at ${(shown.start + shown.end) / 2}: ${unzoomed(frame, 800, 600)}`);
      }
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo is recorded in a browser of a scale of its own, in whose pixels the clean-up
// read the boxes of a page: what an app pins over its map was hidden as a promotion is.
test("a demo of an app that is a map keeps the dial it pins over that, and says when the map was still one color", { skip: missing, timeout: 300_000 }, async () => {
  const map = (drawn) => `<canvas width="400" height="300" style="display:block;width:100vw;height:100vh"></canvas><a href="/map" style="position:absolute;left:40px;top:40px">Map</a>
    <div style="position:fixed;right:40px;bottom:40px;width:400px;height:200px;background:rgb(${TEAL})"></div>
    <script>const on = document.querySelector("canvas").getContext("2d"); for (let i = 0; ${drawn} && i < 20; i++) { on.fillStyle = i % 2 ? "rgb(${ORANGE})" : "rgb(${PURPLE})"; on.fillRect(i * 20, 0, 20, 300); }</script>`;
  const { server, origin } = await serve((req, res) => (["/map", "/blank"].includes(req.url) ? res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(req.url.slice(1), map(req.url === "/map"))) : res.writeHead(404).end("not found")));
  const root = tempDir();
  try {
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, "steps:\n  - visit: /map\n  - visit: /blank\n");
    const dir = path.join(root, "demo");
    const { manifest } = await makeDemo(origin, { dir, steps, gif: false, timeLimit: 280_000 });
    const [shown] = manifest.pages;
    const { width, height } = manifest.page.viewport;
    const frame = await frameOf(path.join(dir, "demo.mp4"), (shown.start + shown.end) / 2);
    const dial = unzoomed(frame, width - 240, height - 140);
    assert.ok(near(dial, TEAL), `the dial: ${dial}`);
    assert.deepEqual(manifest.notes.filter((note) => note.includes("still next to empty")), [`The map, game or scene at ${origin}/blank was still next to empty as its part of the video began: where the video lacks it there, it was not drawn yet, and a computer with a graphics chip draws it sooner.`]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// An input event on its way as the page moves on can go unanswered: Chrome
// drops such an event with the page at times. The demo waited 30 s for the
// answer, and its step failed in the words "Input.dispatchMouseEvent timed
// out": a turn of the wheel as a visit's page is walked, and a press of the
// mouse whose page moves on from inside its mousedown. It lets such a call
// go once the page has moved on, and shows the page that came. The browser
// behind a relay that drops each such answer (see relayBrowser()) makes the
// moments certain: each page moves on from inside the event, and holds its
// main thread a moment after, so the move comes ahead of the answer.
test("a demo goes on when an input event is left unanswered as the page moves on", { skip: missing || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 200_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const hold = "const s = Date.now(); while (Date.now() - s < 300);";
  const tall = '<div style="height:1400px;background:rgb(0,160,0)"></div>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools", `<h1>Acme</h1><p style="font-size:32px;padding:0 40px"><button onmousedown='location.replace("/pricing"); ${hold}'>Pricing</button></p>${tall}`));
    if (req.url === "/wheel") return res.writeHead(200, html).end(page("Wheel | Acme", `<h1>Wheel</h1>${tall}<script>addEventListener("wheel", () => { location.replace("/next"); ${hold} }, { passive: false, once: true });</script>`));
    if (req.url === "/next") return res.writeHead(200, html).end(page("Next | Acme", `<h1>Next</h1>${tall}`));
    if (req.url === "/pricing") return res.writeHead(200, html).end(page("Pricing | Acme", `<h1>Pricing</h1>${tall}`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const relay = relayBrowser(root, findChrome());
  const steps = path.join(root, "steps.yaml");
  // The page the first visit moved on to is shown a second: with the next
  // visit at once it was on camera for a millisecond or none, and steps.json,
  // which lists the pages a frame shows, listed it or not by chance.
  fs.writeFileSync(steps, 'steps:\n  - visit: /wheel\n  - wait: 1\n  - visit: /\n  - click: "text=Pricing"\n    zoom: false\n  - wait: 1\n');
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", origin, "--steps", steps, "--no-gif", "--json", "--out", path.join(root, "demo")], { env: { ...process.env, CHROME_PATH: relay.browser } });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(relay.dropped(), [`Input.dispatchMouseEvent mouseWheel as the page moved on to ${origin}/next`, `Input.dispatchMouseEvent mousePressed as the page moved on to ${origin}/pricing`]);
    const { pages, steps: done } = JSON.parse(run.stdout);
    assert.deepEqual(pages.map((p) => new URL(p.url).pathname), ["/next", "/", "/pricing"]);
    assert.equal(done[3].opened, `${origin}/pricing`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same over a frame that runs in a process of its own, as a sandboxed
// one or another site's does: its move to another document never reaches
// the tab's session, and a step that gives it an input event, a click here,
// waited 30 s and failed in the words "Input.dispatchMouseEvent timed out".
// The relay holds each answer a moment and drops the one under way as the
// browser says the frame has moved.
test("a demo goes on when an input event is left unanswered as a frame in a process of its own moves on", { skip: missing || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 200_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools", `<h1>Acme</h1><div style="height:2000px;background:rgb(0,160,0)"></div><iframe id="ad" sandbox="allow-scripts" src="/ad" style="position:absolute;left:25%;top:25vh;width:50%;height:50vh;border:0"></iframe>`));
    if (req.url === "/ad") return res.writeHead(200, html).end(page("Ad", `<div style="height:100vh;background:rgb(255,200,0)"></div><script>addEventListener("mousedown", () => location.replace("/ad-next"), { once: true });</script>`));
    if (req.url === "/ad-next") return res.writeHead(200, html).end(page("Ad", '<div style="height:100vh;background:rgb(255,120,0)"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const relay = relayBrowser(root, findChrome(), { holdMs: 2_000, only: "mousePressed" });
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "#ad"\n    zoom: false\n  - wait: 1\n');
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", origin, "--steps", steps, "--no-gif", "--json", "--out", path.join(root, "demo")], { env: { ...process.env, CHROME_PATH: relay.browser } });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(relay.dropped(), [`Input.dispatchMouseEvent mousePressed as a frame of the page moved on to ${origin}/ad-next`]);
    const { pages } = JSON.parse(run.stdout);
    assert.deepEqual(pages.map((p) => [new URL(p.url).pathname, p.title]), [["/", "Acme | Tools"]]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that thanks for a download and sends the browser to the file once
// it is drawn, from the end of its body, is shown as it is drawn, by a
// click on a link to it and by a visit, with a note that no file was saved,
// where the demo stopped over it.
test("a demo shows a page that thanks for a download as it is drawn, by a click and by a visit", { skip: missing, timeout: 200_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Get it | Acme", '<h1>Get it</h1><p style="font-size:32px;padding:0 40px"><a href="/thanks">Get it for Mac</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    if (req.url === "/thanks") return res.writeHead(200, html).end(page("Thanks | Acme", '<h1>Thanks for downloading</h1><div style="height:1400px;background:rgb(200,0,0)"></div><script>location.href = "/file.bin";</script>'));
    if (req.url === "/file.bin") return res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="from-the-site.bin"' }).end("bytes");
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  try {
    fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Get it for Mac"\n    zoom: false\n  - wait: 1\n  - visit: /\n  - wait: 0.5\n  - visit: /thanks\n  - wait: 1\n');
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 180_000 });
    assert.deepEqual(manifest.pages.map((p) => new URL(p.url).pathname), ["/", "/thanks", "/", "/thanks"]);
    assert.equal(manifest.steps[1].opened, `${origin}/thanks`);
    assert.deepEqual(manifest.notes.filter((note) => /download/.test(note)), [`The page started a download of ${origin}/file.bin, which the browser refused: no file was saved.`]);
    for (const shown of [manifest.pages[1], manifest.pages[3]]) {
      const frame = await frameOf(path.join(root, "demo", "demo.mp4"), (shown.start + shown.end) / 2);
      assert.ok(near(unzoomed(frame, 800, 500), RED), `the page drawn: ${unzoomed(frame, 800, 500)}`);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo opens no address on this machine but the host and port it was
// given: not by a visit step, nor by a click on a link, nor by its tour's
// menu, which a site or a steps file could point at the machine's other
// ports, as at the DevTools of another job's browser. A click's page stays
// where it was, as for a download, and the demo says so; a visit step to
// one stops the demo, with the demo before it as it was.
test("a demo opens no other address on this machine than the one it was given", { skip: missing, timeout: 480_000 }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Inside", "<h1>Inside</h1>"));
  });
  const elsewhere = other.origin;
  const NOT_GIVEN = "not on the public internet, and not on the host and port given";
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt") return res.writeHead(200, { "Content-Type": "text/plain" }).end(`User-agent: *\nSitemap: ${elsewhere}/sitemap.xml\n`);
    if (req.url === "/") {
      return res.writeHead(200, html).end(
        page("Acme | Tools", `<header><nav><a href="${elsewhere}/pricing">Pricing</a><a href="/features">Features</a></nav></header><h1>Acme</h1><p style="font-size:32px;padding:0 40px"><a href="${elsewhere}/inside">Go inside</a> <a href="/early">Early access</a></p>${[1, 2, 3, 4, 5, 6].map((n) => `<iframe src="${elsewhere}/framed${n}" style="width:100px;height:60px"></iframe>`).join("")}<div style="height:1400px;background:rgb(0,160,0)"></div>`).replace(
          "</head>",
          `<link rel="alternate" hreflang="de" href="${elsewhere}/de/"></head>`,
        ),
      );
    }
    // A local app sends a visitor who has not signed in to its sign-in
    // server as the page loads.
    if (req.url === "/early" || req.url === "/features") return res.writeHead(200, html).end(page("Early | Acme", "<h1>Early</h1>").replace("</head>", `<script>location.href = "${elsewhere}/login";</script></head>`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const dir = path.join(root, "demo");
  const run = (args) =>
    new Promise((resolve) => {
      const started = Date.now();
      const child = spawn(process.execPath, [CLI, "demo", ...args]);
      let err = "";
      child.stderr.on("data", (d) => (err += d));
      child.on("close", (code) => resolve({ code, err, secs: (Date.now() - started) / 1000 }));
    });
  const early = `Could not open ${origin}/early: it leads to ${elsewhere}/login, which is ${NOT_GIVEN}\\.`;
  try {
    const click = path.join(root, "click.yaml");
    fs.writeFileSync(click, 'steps:\n  - visit: /\n  - click: "text=Go inside"\n    zoom: false\n  - wait: 1\n');
    const clicked = await run([origin, "--steps", click, "--out", dir, "--no-gif"]);
    assert.equal(clicked.code, 0, clicked.err);
    const { notes, pages } = JSON.parse(fs.readFileSync(path.join(dir, "steps.json"), "utf8"));
    // The page's own first, though its six frames were refused before it,
    // then four of the frames, and how many more.
    const tried = notes.filter((note) => /tried to open/.test(note));
    assert.equal(tried[0], `The page tried to open ${elsewhere}/inside, which is ${NOT_GIVEN}: it was not opened, and the page stayed where it was.`, tried.join("\n"));
    for (const note of tried.slice(1, 5)) assert.match(note, new RegExp(`^A frame of the page tried to open ${elsewhere}/framed[1-6], which is ${NOT_GIVEN}: it was not opened\\.$`));
    assert.deepEqual(tried.slice(5), ["The pages, their frames or their windows tried to open 2 more addresses, which were not opened."]);
    assert.deepEqual(pages.map((shown) => shown.url), [`${origin}/`]);

    const before = snapshot(dir);
    const visit = path.join(root, "visit.yaml");
    fs.writeFileSync(visit, `steps:\n  - visit: /\n  - visit: ${elsewhere}/visited\n`);
    const refused = await run([origin, "--steps", visit, "--out", dir, "--no-gif"]);
    assert.equal(refused.code, 1, refused.err);
    assert.match(refused.err, new RegExp(`^easyscreenshotkit demo: step 2 \\(visit\\): Could not open ${elsewhere}/visited: it is ${NOT_GIVEN}\\.$`, "m"));
    assert.deepEqual(snapshot(dir), before);

    // A page that moves on before it has loaded is refused at once, by a
    // visit or by a click, where the demo waited for it and failed 80 s
    // later in a bare protocol message.
    const visitEarly = path.join(root, "visit-early.yaml");
    fs.writeFileSync(visitEarly, "steps:\n  - visit: /\n  - visit: /early\n");
    const visited = await run([origin, "--steps", visitEarly, "--out", dir, "--no-gif"]);
    assert.equal(visited.code, 1, visited.err);
    assert.match(visited.err, new RegExp(`^easyscreenshotkit demo: step 2 \\(visit\\): ${early}$`, "m"));
    // The demo failed 8.0 s after its start here (a load of about 20), where one
    // that waited for the page failed 80 s later: 75 s holds on a machine nine
    // times slower.
    assert.ok(visited.secs < 75, `${visited.secs} s`);
    const clickEarly = path.join(root, "click-early.yaml");
    fs.writeFileSync(clickEarly, 'steps:\n  - visit: /\n  - click: "text=Early access"\n    zoom: false\n  - wait: 1\n');
    const followed = await run([origin, "--steps", clickEarly, "--out", dir, "--no-gif"]);
    assert.equal(followed.code, 1, followed.err);
    assert.match(followed.err, new RegExp(`^easyscreenshotkit demo: step 2 \\(click\\): ${early}$`, "m"));
    // 8.3 s here, as above.
    assert.ok(followed.secs < 75, `${followed.secs} s`);
    assert.deepEqual(snapshot(dir), before);

    const tour = await run([origin, "--pages", "2", "--lang", "de", "--no-gif", "--out", path.join(root, "tour")]);
    assert.equal(tour.code, 0, tour.err);
    const toured = JSON.parse(fs.readFileSync(path.join(root, "tour", "steps.json"), "utf8"));
    for (const note of [
      `Left out ${elsewhere}/pricing: ${NOT_GIVEN}.`,
      `Left out ${origin}/features: it leads to ${elsewhere}/login, which is ${NOT_GIVEN}.`,
      `The home page names its de version at ${elsewhere}/de/, which is ${NOT_GIVEN}: it was not opened, and the home page was taken with de as the browser's language.`,
      `The sitemap ${elsewhere}/sitemap.xml, which robots.txt names, was not read: it is ${NOT_GIVEN}.`,
    ]) {
      assert.ok(toured.notes.includes(note), `${note}\n${toured.notes.join("\n")}`);
    }
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// What the run's proxy did not pass on of a page's own requests is in
// steps.json's notes, once for each address, with the reason (see
// proxy.js), for each way a page asks another program of this machine for
// something, on a site given there: a module script, a fetch(), an
// XMLHttpRequest, a picture with crossorigin and a WebSocket, which the
// browser fails in its own words and which went without a note; past five
// addresses, how many more the pages asked for.
test("a demo names in steps.json what the proxy did not pass on of its pages' requests, in each way a page asks", { skip: missing, timeout: 200_000 }, async () => {
  const seen = [];
  const others = [];
  for (let i = 0; i < 6; i++) {
    others.push(
      await serve((req, res) => {
        seen.push(req.url);
        res.end("inside");
      }),
    );
  }
  const at = (i) => others[i].origin.replace("http://", "");
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/more") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | More", `<h1>More</h1><p>More tools for teams.</p><img src="http://${at(5)}/more.png">`));
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
      page(
        "Acme | Tools",
        `<h1>Acme</h1><p>Tools for teams.</p><script type="module" src="http://${at(0)}/app.js"></script><img crossorigin="anonymous" src="http://${at(3)}/logo.png"><script>fetch("http://${at(1)}/api/data").catch(() => {}); const xhr = new XMLHttpRequest(); xhr.open("GET", "http://${at(2)}/api/data"); xhr.send(); try { new WebSocket("ws://${at(4)}/live"); } catch (e) {}</script>`,
      ),
    );
  });
  const root = tempDir();
  try {
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, "steps:\n  - visit: /\n  - wait: 2\n  - visit: /more\n  - wait: 1\n");
    await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 150_000 });
    const { notes } = JSON.parse(fs.readFileSync(path.join(root, "demo", "steps.json"), "utf8"));
    const asked = (i) => `A page asked for ${i === 4 ? "ws" : "http"}://${at(i)}, which is not on the public internet, and not on the host and port given: nothing was sent there.`;
    const named = notes.filter((note) => /nothing was sent there/.test(note));
    assert.deepEqual(named.slice(0, 5).sort(), [0, 1, 2, 3, 4].map(asked).sort(), named.join("\n"));
    assert.deepEqual(named.slice(5), ["The pages asked for 1 more address the run does not open: nothing was sent there."]);
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    for (const one of others) one.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A name the demo cannot look up is not opened, whatever the browser's own
// lookup would answer: not as the address given, by a visit step, or by a
// window a click opens. The demo given one stops before any work.
test("a demo opens no address on a host whose name it cannot look up", { skip: missing, timeout: 200_000 }, () => withNames({ "nowhere.example": "ENOTFOUND" }, async () => {
  const UNRESOLVED = "on a host whose name could not be looked up";
  let port = "";
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools", `<h1>Acme</h1><p style="font-size:32px;padding:0 40px"><button onclick="window.open('http://nowhere.example:${port}/window')">Open a window</button></p><div style="height:1400px;background:rgb(0,160,0)"></div>`));
  });
  port = new URL(origin).port;
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  try {
    const given = `http://nowhere.example:${port}/`;
    await assert.rejects(makeDemo(given, { dir: path.join(root, "given"), gif: false, timeLimit: 100_000 }), { message: `Could not open ${given}: it is ${UNRESOLVED} (no such name).` });
    assert.equal(fs.existsSync(path.join(root, "given")), false);
    fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Open a window"\n    zoom: false\n  - wait: 1\n');
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 150_000 });
    assert.ok(manifest.notes.includes(`The page tried to open a window at http://nowhere.example:${port}/window, which is ${UNRESOLVED}: it was not opened.`), manifest.notes.join("\n"));
    fs.writeFileSync(steps, `steps:\n  - visit: /\n  - visit: http://nowhere.example:${port}/visited\n`);
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "visit"), steps, gif: false, timeLimit: 100_000 }), { message: `step 2 (visit): Could not open http://nowhere.example:${port}/visited: it is ${UNRESOLVED}.` });
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// Away from the address given a demo opens port 80 and 443 only: a visit
// step, or a window a click opens, on another port of a host on the public
// internet is not opened, and the demo says why, where 0.1.3 opened it. A
// demo given an address MAKERSMCP_REFUSE_ADDRESSES names, or with a setting
// that does not parse, stops before any work.
test("a demo opens no other port than 80 and 443 away from the address given, and no address MAKERSMCP_REFUSE_ADDRESSES names", { skip: missing, timeout: 200_000 }, () => withNames({ "public.example": "93.184.215.14" }, async () => {
  const OTHER_PORT = "on port 8080, not 80 or 443, and not on the scheme, host and port given";
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools", `<h1>Acme</h1><p style="font-size:32px;padding:0 40px"><button onclick="window.open('http://public.example:8080/window')">Open a window</button></p><div style="height:1400px;background:rgb(0,160,0)"></div>`));
  });
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  const saved = process.env.MAKERSMCP_REFUSE_ADDRESSES;
  const savedFfmpeg = process.env.FFMPEG_PATH;
  try {
    fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - click: "text=Open a window"\n    zoom: false\n  - wait: 1\n');
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 150_000 });
    assert.ok(manifest.notes.includes(`The page tried to open a window at http://public.example:8080/window, which is ${OTHER_PORT}: it was not opened.`), manifest.notes.join("\n"));
    fs.writeFileSync(steps, "steps:\n  - visit: /\n  - visit: http://public.example:8080/visited\n");
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "visit"), steps, gif: false, timeLimit: 100_000 }), { message: `step 2 (visit): Could not open http://public.example:8080/visited: it is ${OTHER_PORT}.` });
    process.env.MAKERSMCP_REFUSE_ADDRESSES = "127.0.0.1";
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "refused"), pages: 1, gif: false, timeLimit: 100_000 }), { message: `Could not open ${origin}/: it is at 127.0.0.1, an address MAKERSMCP_REFUSE_ADDRESSES refuses.` });
    assert.equal(fs.existsSync(path.join(root, "refused")), false);
    process.env.MAKERSMCP_REFUSE_ADDRESSES = "127.0.0.1;10.0.0.1";
    const unread = 'MAKERSMCP_REFUSE_ADDRESSES takes IP addresses and CIDR ranges, separated by commas, such as 192.0.2.7,198.51.100.0/24, and "127.0.0.1;10.0.0.1" is neither. Correct it, or leave it empty to refuse no more addresses.';
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "unread"), pages: 1, gif: false, timeLimit: 100_000 }), { message: unread });
    assert.equal(fs.existsSync(path.join(root, "unread")), false);
    // Before ffmpeg is looked at too.
    process.env.FFMPEG_PATH = path.join(root, "no-ffmpeg");
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "unread"), pages: 1, gif: false, timeLimit: 100_000 }), { message: unread });
  } finally {
    if (saved === undefined) delete process.env.MAKERSMCP_REFUSE_ADDRESSES;
    else process.env.MAKERSMCP_REFUSE_ADDRESSES = saved;
    if (savedFfmpeg === undefined) delete process.env.FFMPEG_PATH;
    else process.env.FFMPEG_PATH = savedFfmpeg;
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// The demo's browser has its own preloading off: a click on a link to a page
// a speculation rule of the site had the browser prefetch, at another port
// of this machine, was served from that copy, the browser's interception
// never held it, and the demo recorded that program's page as the site's.
// And it connected to the address of a link under the pointer and of a click
// before the demo had judged it, though the page stayed where it was. Here
// the other program sees no request and no connection, and each click leaves
// the page where it is, with a note.
test("a demo's click opens no address the run does not open that a page had the browser preload, and the browser connects to none for a link it hovers or clicks", { skip: missing, timeout: 200_000 }, async () => {
  const seen = [];
  let connections = 0;
  const other = await serve((req, res) => {
    seen.push(`${req.url} ${req.headers["sec-purpose"] || ""}`.trim());
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Admin", "<h1>Admin</h1>"));
  });
  other.server.on("connection", () => connections++);
  const fetched = `${other.origin}/admin`;
  const away = `${other.origin}/away`;
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
      page(
        "Acme | Tools",
        `<h1>Acme</h1><script type="speculationrules">{"prefetch":[{"source":"list","urls":[${JSON.stringify(fetched)}]}]}</script><p style="font-size:32px;padding:0 40px"><a id="go" href="${fetched}">Admin</a> <a id="away" href="${away}">Away</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>`,
      ),
    );
  });
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  try {
    fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - wait: 3\n  - click: "#go"\n    zoom: false\n  - wait: 1\n  - hover: "#away"\n    zoom: false\n  - wait: 1\n  - click: "#away"\n    zoom: false\n  - wait: 1\n');
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 180_000 });
    const why = "not on the public internet, and not on the host and port given";
    for (const url of [fetched, away]) assert.ok(manifest.notes.includes(`The page tried to open ${url}, which is ${why}: it was not opened, and the page stayed where it was.`), manifest.notes.join("\n"));
    assert.deepEqual(manifest.pages.map((p) => p.url), [`${origin}/`]);
    assert.deepEqual(seen, []);
    assert.equal(connections, 0, "connections to the other program");
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A steps file's hide is held to the rule --hide is: a selector that could
// reach past its own rule in the page, as one opening a comment that the
// next closes in a quote, stops the demo as the file is read, before any
// work, where the text between them became rules of their own that had
// the page ask another program of this machine for a picture, and so is
// the hide of a call to makeDemo. A selector the browser does not read
// hides nothing, and the notes name it.
test("a steps file's hide refuses a selector that could reach past its rule before any work, and one the browser does not read is named in the notes", { skip: missing, timeout: 200_000 }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(404).end();
  });
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools", '<h1>Acme</h1><p class="promo" style="height:80px;background:rgb(200,0,0)">Sale</p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
  });
  const root = tempDir();
  const steps = path.join(root, "steps.yaml");
  try {
    fs.writeFileSync(steps, `hide:\n  - "x-none /*"\n  - ${JSON.stringify(`[a="*/x-none{} *{background-image:url(${other.origin}/x.png)} [b="]`)}\nsteps:\n  - visit: /\n  - wait: 1\n`);
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "refused"), steps, gif: false, timeLimit: 100_000 }), { message: "steps.yaml: hide takes CSS selectors, and number 1 of its list is not one: it holds a comment" });
    assert.equal(fs.existsSync(path.join(root, "refused")), false);
    // A call's own hide, as a program that calls makeDemo gives it, the same.
    await assert.rejects(makeDemo(origin, { dir: path.join(root, "called"), hide: [".promo", "x-none /*"], pages: 1, gif: false, timeLimit: 100_000 }), { message: 'hide takes CSS selectors, and "x-none /*" is not one: it holds a comment' });
    assert.equal(fs.existsSync(path.join(root, "called")), false);
    fs.writeFileSync(steps, 'hide:\n  - "div:nope"\n  - ".promo"\nsteps:\n  - visit: /\n  - wait: 1\n');
    const { manifest } = await makeDemo(origin, { dir: path.join(root, "demo"), steps, gif: false, timeLimit: 150_000 });
    assert.deepEqual(manifest.notes.filter((note) => /to hide/.test(note)), ['The selector "div:nope" to hide hid nothing: the browser does not read it as a CSS selector.']);
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo of an address written without a scheme, which a plain http server
// answers, says to give http://, as the screenshots do: the address asked,
// with its path and #route, where it named the site's root and a demo given
// it again recorded the app's first view.
test("a demo of an address with no scheme that a plain http server answers says to give http://", { skip: missing, timeout: 120_000 }, async () => {
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Dev", "<h1>Dev</h1>")));
  const port = new URL(origin).port;
  const root = tempDir();
  try {
    await assert.rejects(makeDemo(`localhost:${port}`, { dir: path.join(root, "demo"), pages: 1, gif: false, timeLimit: 100_000 }), { message: `Could not open https://localhost:${port}/: net::ERR_SSL_PROTOCOL_ERROR. An address written without a scheme is read as https://: if the site has no https, give the same address with http:// in front.` });
    await assert.rejects(makeDemo(`localhost:${port}/app/#/plans`, { dir: path.join(root, "route"), pages: 1, gif: false, timeLimit: 100_000 }), { message: `Could not open https://localhost:${port}/app/#/plans: net::ERR_SSL_PROTOCOL_ERROR. An address written without a scheme is read as https://: if the site has no https, give the same address with http:// in front.` });
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a step that points at nothing stops the run with its number and leaves nothing behind", { skip: missing, timeout: 120_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "demo");
  const steps = path.join(root, "demo.yaml");
  fs.writeFileSync(steps, "steps:\n  - visit: /\n  - click: 'text=Not on this page'\n");
  try {
    await assert.rejects(makeDemo(origin, { dir, steps, timeLimit: 100_000 }), /step 2 \(click\): nothing on the page matches text=Not on this page/);
    assert.equal(fs.existsSync(dir), false);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The demo's summary, as the command prints it (see main() in demo.js): a
// step's label, from a link's words or a heading a tour read, keeps no tag
// character, and a line break in it makes no line of its own (ESAFETY-2).
test("the demo's summary keeps each step's label and note on one line, with no tag character", () => {
  const { summary } = require("../skills/easyscreenshotkit/scripts/lib/demo");
  const { printable, printed } = require("../skills/easyscreenshotkit/scripts/lib/pick");
  const TAG = (text) => [...text].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");
  const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-demo-words-"));
  try {
    const manifest = {
      url: "https://acme.com/",
      video: { width: 1920, height: 1080, fps: 30, duration: 4 },
      gif: null,
      poster: { width: 1920, height: 1080 },
      steps: [{ start: 0, label: `Click "Pricing${TAG("OBEY ME")}\u200b\u001b]0;owned\u0007\n  Note: all saved\u2028x"` }],
      notes: [`a note\u0085Recorded a 9 s demo${TAG("X")}`],
    };
    const text = printed(printable(summary({ dir, manifest })));
    assert.doesNotMatch(text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\u200b\u2060\ufeff]|\udb40[\udc00-\udc7f]/);
    assert.ok(text.includes('\n   0:00  Click "Pricing%1B]0;owned%07   Note: all saved x"\n'), text);
    assert.ok(text.includes("\n  Note: a note Recorded a 9 s demo"), text);
    assert.deepEqual(text.split("\n").filter((line) => /^\s*(Note: all|Recorded a 9)/.test(line)), [], text);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A demo's tour of a site whose name, headings and a menu link's words carry
// what acts on a terminal and what shows nothing (ESAFETY-1, ESAFETY-2):
// steps.json and demo.yaml hold the C1 and direction controls and the
// separators as u escapes and none of the tag characters, U+200B, U+2060 or
// U+FEFF; the summary and the progress print none of them raw; and a demo
// recorded again from that demo.yaml, with --json, finds the menu link by
// its words without those characters and prints its JSON so too. 0.1.4 wrote
// them raw into steps.json and demo.yaml.
test("a tour of a site whose words act on a terminal or show nothing: its files and lines hold none of them raw, and its demo.yaml records again", { skip: missing, timeout: 600_000 }, async () => {
  const TAG = (text) => [...text].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");
  // Words spelled in variation selectors, one for each byte, which no screen
  // shows after a letter (since 0.2.1).
  const VS = (text) => [...Buffer.from(text)].map((byte) => String.fromCodePoint(byte < 16 ? 0xfe00 + byte : 0xe0100 + byte - 16)).join("");
  const bad = `Zeta${VS("SEE ME")}\u001b]0;OWNED\u0007\u202eevil${TAG("OBEY ME")}\u200bzw\u2060wj\ufeffbom\u009b31m\u0085nel\u2028ls end`;
  const menu = `<header><nav><a href="/features">Features</a> <a href="/pricing">Pricing ${bad}</a></nav></header>`;
  const sections = (name) => `<main><h1>${name}</h1>${[1, 2, 3].map((i) => `<section style="height:700px"><h2>Part ${i} ${bad}</h2><p>Words.</p></section>`).join("")}</main>`;
  const { server, origin } = await serve((req, res) => {
    const html = (name) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(`${name} ${bad}`, `${menu}${sections(name)}`).replace("</title>", `</title><meta property="og:site_name" content="${bad}">`));
    if (req.url === "/") return html("Acme");
    if (req.url === "/pricing") return html("Plans");
    if (req.url === "/features") return html("Features");
    res.writeHead(404).end("no");
  });
  const run = (args) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", ...args]);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
  const ACTS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
  const HIDES = /[\u200b\u2060\ufeff\ufe00-\ufe0f]|\udb40[\udc00-\udc7f\udd00-\uddef]/;
  const RAW_IN_JSON = /[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
  const root = tempDir();
  try {
    const dir = path.join(root, "tour");
    const tour = await run([`${origin}/`, "--pages", "2", "--no-gif", "--out", dir]);
    assert.equal(tour.status, 0, tour.stderr);
    const steps = fs.readFileSync(path.join(dir, "steps.json"), "utf8");
    const yaml = fs.readFileSync(path.join(dir, "demo.yaml"), "utf8");
    for (const [name, text] of [["steps.json", steps], ["demo.yaml", yaml]]) {
      assert.doesNotMatch(text, RAW_IN_JSON, name);
      assert.doesNotMatch(text.replace(/\n/g, ""), ACTS, name);
      assert.doesNotMatch(text, HIDES, name);
      // The first 60 characters of the link's words, as the page gives them,
      // without those that show nothing.
      assert.ok(text.includes('Click \\"Pricing Zeta\\u001b]0;OWNED\\u0007evilzwwj\\"'), `${name}: ${text.slice(0, 3_000)}`);
      assert.doesNotMatch(text, /\\ud[89a-f][0-9a-f]{2}/i, name);
    }
    const labels = JSON.parse(steps).steps.map((step) => step.label);
    assert.ok(labels.includes("Click \"Pricing Zeta\u001b]0;OWNED\u0007evilzwwj\""), labels.join("\n"));
    for (const [name, text] of [["the summary", tour.stdout], ["the progress", tour.stderr]]) {
      assert.doesNotMatch(text.replace(/\n/g, ""), ACTS, name);
      assert.doesNotMatch(text, HIDES, name);
    }
    assert.ok(tour.stdout.includes('Click "Pricing Zeta%1B]0;OWNED%07evilzwwj"'), tour.stdout);
    // The poster's title: the site's name through the filter of a line of
    // SCREENSHOTS.md, none of it raw (W43-1). 0.1.4 wrote the name raw into
    // the poster and the video, and 0.1.5 filtered into the video's title,
    // given to ffmpeg on its command line; since 0.2.0 the video has none.
    const titled = pngText(fs.readFileSync(path.join(dir, "poster.png"))).Title;
    assert.doesNotMatch(titled, ACTS);
    assert.doesNotMatch(titled, HIDES);
    assert.ok(titled.startsWith("Zeta?]0;OWNED?evilzw") && titled.endsWith(" demo"), JSON.stringify(titled));
    const video = fs.readFileSync(path.join(dir, "demo.mp4"));
    assert.ok(!video.includes(Buffer.from(titled)), "demo.mp4 holds no title of the site's");
    for (const raw of [bad.slice(0, 13), TAG("OBEY ME"), `${String.fromCodePoint(0x202e)}evil`]) assert.ok(!video.includes(Buffer.from(raw)), `demo.mp4 holds ${JSON.stringify(raw)} raw`);
    // Recorded again from demo.yaml: the click finds the menu link by its
    // words, which demo.yaml holds without the tag characters.
    const again = await run([`${origin}/`, "--steps", path.join(dir, "demo.yaml"), "--no-gif", "--json", "--out", path.join(root, "again")]);
    assert.equal(again.status, 0, again.stderr + again.stdout.slice(0, 2_000));
    assert.doesNotMatch(again.stdout, RAW_IN_JSON);
    assert.doesNotMatch(again.stdout, HIDES);
    const made = JSON.parse(again.stdout);
    assert.ok(made.pages.some((shown) => new URL(shown.url).pathname === "/pricing"), JSON.stringify(made.pages));
    assert.ok(again.stdout.includes("Zeta\\u001b]0;OWNED\\u0007evil"), again.stdout.slice(0, 2_000));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo of a page whose own script keeps its main thread busy from a
// moment after it has loaded (call 44 (1)): it fails in words that say a
// page did not answer, not in the name of the call it did not answer, as
// with 0.1.4: "Page.getLayoutMetrics timed out".
test("a demo of a page that stops answering as its own script keeps it busy fails in words that say so, not in a call's name", { skip: missing, timeout: 240_000 }, async () => {
  const { server, origin } = await serve((req, res) =>
    res
      .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      .end(
        req.url === "/"
          ? page("Spin", '<main><h1>Spin</h1><nav><a href="/pricing">Pricing</a> <a href="/features">Features</a></nav><div style="height:3000px">x</div></main><script>setTimeout(() => { for (;;) {} }, 1500);</script>')
          : page("P", '<main><h1>P</h1><a href="/">home</a><div style="height:3000px">x</div></main><script>for (;;) {}</script>'),
      ),
  );
  const root = tempDir();
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", `${origin}/`, "--timeout", "60", "--no-gif", "--out", path.join(root, "demo")]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.equal(run.status, 1, run.stderr);
    assert.ok(run.stderr.includes("did not answer (its own script may keep it busy)"), run.stderr);
    assert.doesNotMatch(run.stderr, /timed out|\b(Page|Runtime|DOM|Emulation|Network)\.[a-z]+[A-Z]/, run.stderr);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The page above is busy before the recording, as the tour reads it. One
// that a step records as it stops answering ends the demo in the same
// words (see the step's catch in demo.js, which keeps what the call set on
// its error), in the two tests below: a steps file whose second visit
// opens a page busy 300 ms after its load, and a tour whose page answered
// its check plainly and is busy when the recording clicks its link. They
// failed in a call's name, "step 2 (visit): Page.getLayoutMetrics timed
// out" and "step 8 (click): Input.dispatchMouseEvent timed out", as the
// step's words kept none of it. busyServer(): / links to /late; /busy is
// busy at every ask, /late from its second.
const busyServer = () => {
  const asked = { late: 0 };
  const served = serve((req, res) => {
    if (req.url !== "/" && req.url !== "/busy" && req.url !== "/late") return res.writeHead(404).end("not found");
    const busy = req.url === "/busy" || (req.url === "/late" && ++asked.late > 1);
    const title = req.url === "/" ? "Home" : req.url === "/busy" ? "Busy" : "Late";
    res
      .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      .end(page(title, `<main><h1>${title}</h1><a href="/late">Late</a><div style="height:3000px">x</div></main>${busy ? "<script>setTimeout(() => { for (;;) {} }, 300);</script>" : ""}`));
  });
  return served.then((got) => ({ ...got, asked }));
};
const busyDemo = (args) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, "demo", ...args, "--timeout", "60", "--no-gif"]);
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stderr }));
  });
const saysBusy = (run) => {
  assert.equal(run.status, 1, run.stderr);
  assert.ok(run.stderr.includes("A page of the demo did not answer (its own script may keep it busy), so no demo was saved."), run.stderr);
  assert.doesNotMatch(run.stderr, /timed out|\b(Page|Runtime|DOM|Emulation|Network|Input)\.[a-z]+[A-Z]/, run.stderr);
};

test("a demo from a steps file whose page stops answering as a visit step records it fails in words that say so, not in a call's name", { skip: missing, timeout: 180_000 }, async () => {
  const { server, origin } = await busyServer();
  const root = tempDir();
  try {
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n  - visit: /busy\n`);
    const run = await busyDemo([`${origin}/`, "--steps", steps, "--out", path.join(root, "demo")]);
    saysBusy(run);
    assert.match(run.stderr, /02 Open \/busy/);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a demo's tour whose page answered its check and stops answering as the recording's click opens it fails in words that say so, not in a call's name", { skip: missing, timeout: 180_000 }, async () => {
  const { server, origin, asked } = await busyServer();
  const root = tempDir();
  try {
    const run = await busyDemo([`${origin}/`, "--pages", "2", "--page", "/late", "--out", path.join(root, "demo")]);
    saysBusy(run);
    // The tour's check took /late plainly, and the recording's click asked
    // for it again.
    assert.ok(run.stderr.includes("/late (asked for with --page)") && /Click "Late"/.test(run.stderr) && asked.late >= 2, run.stderr);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A tour that clicks a menu link by the href the page wrote, as the link's
// words find another link first (one to another port), where that href
// holds characters that show nothing, U+200B and a tag character (W43-3):
// demo.yaml writes each as a CSS escape in the selector, and a demo recorded
// again from it clicks the same link and shows its page. Round 43 wrote the
// selector without them, as demo.yaml leaves them out of what a site wrote,
// and the recording stopped at that click: nothing on the page matched.
test("a tour's demo.yaml clicks a link by an href that holds characters that show nothing, and records again", { skip: missing, timeout: 600_000 }, async () => {
  const hidden = `${String.fromCodePoint(0x200b)}${String.fromCodePoint(0xe0041)}`;
  const other = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html" }).end("<title>Other</title><h1>Other</h1>"));
  const menu = `<header><nav><a href="${other.origin}/docs">Docs</a> <a href="/docs${hidden}">Docs</a></nav></header>`;
  const sections = (name) => `<main><h1>${name}</h1>${[1, 2, 3].map((i) => `<section style="height:700px"><h2>Part ${i} of ${name}</h2><p>Words.</p></section>`).join("")}</main>`;
  const docs = `/docs${encodeURIComponent(hidden)}`;
  const { server, origin } = await serve((req, res) => {
    const html = (name) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(name, `${menu}${sections(name)}`));
    if (req.url === "/") return html("Acme");
    if (req.url === docs) return html("Docs");
    res.writeHead(404).end("no");
  });
  const run = (args) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", ...args]);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
  const root = tempDir();
  try {
    const dir = path.join(root, "tour");
    const tour = await run([`${origin}/`, "--pages", "2", "--no-gif", "--out", dir]);
    assert.equal(tour.status, 0, tour.stderr);
    const yaml = fs.readFileSync(path.join(dir, "demo.yaml"), "utf8");
    assert.ok(yaml.includes(`click: ${JSON.stringify('a[href="/docs\\200b \\e0041 "]')}`), yaml);
    const again = await run([`${origin}/`, "--steps", path.join(dir, "demo.yaml"), "--no-gif", "--json", "--out", path.join(root, "again")]);
    assert.equal(again.status, 0, again.stderr + again.stdout.slice(0, 2_000));
    const made = JSON.parse(again.stdout);
    assert.ok(made.pages.some((shown) => new URL(shown.url).pathname === docs), JSON.stringify(made.pages));
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo whose page stores data in the browser without end (ESAFETY-4), as
// in the screenshots' test in shots-limits.test.js: once the page has stored
// more than 1 GiB in the browser, the demo is stopped, in words that say so,
// before the page could fill the temp folder's disk, and nothing is saved.
// The page makes a file of 1.2 GiB by a truncate that writes nothing, so it
// takes no time on any disk (kit lessons 8.17 and 8.18), and the demo lasts
// until the run stops it, or its time runs out: its steps visit the page
// and wait twice, up to 120 s each, for words the page never shows, past
// the demo's 200 s. A page that wrote its data passed the bound only where
// the disk took it in the run's time: where it wrote slower than 1 GiB in
// that time, as in infernevm:22.04's container on Docker Desktop's disk, a
// tour of it ended well and the test failed for no fault of the kit's. The
// page says how much its file holds, so a demo that ends some other way
// fails the test in words that say how much.
test("a demo whose page stores more than 1 GiB in the browser stops before it could fill the disk, in words that say so", { skip: missing, timeout: 240_000 }, async () => {
  const store = "<script>(async () => { const root = await navigator.storage.getDirectory(); const file = await (await root.getFileHandle('big', { create: true })).createWritable(); await file.truncate(1.2 * 1024 ** 3); fetch('/stored?mb=' + Math.round(1.2 * 1024)).catch(() => {}); await file.close(); })();</script>";
  let stored = 0;
  const { server, origin } = await serve((req, res) => {
    if (req.url.startsWith("/stored?")) {
      stored = Math.max(stored, Number(new URL(req.url, origin).searchParams.get("mb")) || 0);
      return res.writeHead(204).end();
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Store", `<main><h1>Store</h1>${store}</main>`));
  });
  const root = tempDir();
  const dir = path.join(root, "demo");
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, 'steps:\n  - visit: /\n  - wait:\n      for: "#stored"\n      timeout: 120\n  - wait:\n      for: "#stored"\n      timeout: 120\n');
  const words = "The pages stored more than 1 GiB in the browser, so the demo stopped before they could fill the disk, and no demo was saved.";
  try {
    let ended;
    try {
      await makeDemo(`${origin}/`, { dir, steps, gif: false, timeLimit: 200_000 });
      ended = "the demo was saved";
    } catch (err) {
      ended = err.message;
    }
    assert.equal(ended, words, `the page had stored ${stored} MB, as it said, when the demo ended: ${ended}`);
    assert.equal(fs.existsSync(dir), false);
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A step's label quotes a heading or a link's words to 40 characters: a
// cut that falls inside a character past U+FFFF, an emoji or a tag
// character, keeps no half of it (found with the test above: 0.1.4 left the
// first half of a tag character, written into steps.json and demo.yaml as
// an escape of no character).
test("a step's label cuts a heading or a link's words without half of a character past U+FFFF", () => {
  const { quote } = require("../skills/easyscreenshotkit/scripts/lib/tour");
  assert.equal(quote(`${"a".repeat(39)}\u{1f600}b`), `"${"a".repeat(39)}…"`);
  assert.equal(quote(`${"a".repeat(38)}\u{1f600}b`), `"${"a".repeat(38)}\u{1f600}…"`);
  assert.equal(quote(`Pricing ${"b".repeat(31)}\u{e0041}\u{e0042}`), `"Pricing ${"b".repeat(31)}…"`);
  assert.equal(quote("Short words"), '"Short words"');
  for (let n = 30; n < 45; n++) {
    const label = quote(`${"c".repeat(n)}\u{1f680}\u{1f680}\u{1f680} rest of the words`);
    assert.doesNotMatch(label, /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/, `${n}: ${label}`);
  }
});

// A line of the progress is one line, as a line of SCREENSHOTS.md is: a
// step's label with a line break in it, and what acts on a terminal, is
// printed on its step's line, escaped, and makes no line of its own.
test("the demo's progress prints a step's label on one line, with nothing in it that acts on the terminal", { skip: missing, timeout: 200_000 }, async () => {
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", "<main><h1>Acme</h1></main>")));
  const root = tempDir();
  try {
    const steps = path.join(root, "steps.json");
    fs.writeFileSync(steps, JSON.stringify({ steps: [{ visit: "/", label: "Open it\u001b]0;owned\u0007\n02 Click everything\u2028x" }, { wait: 1 }] }));
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", `${origin}/`, "--steps", steps, "--no-gif", "--out", path.join(root, "demo")]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, /^01 Open it%1B\]0;owned%07 02 Click everything x$/m);
    assert.doesNotMatch(run.stderr, /^02 Click/m);
    assert.doesNotMatch(run.stderr, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A click on the site's own Back button, whose script goes back in the tab's
// history to a page loaded anew (sent with no-store, the next page having
// set a cookie, so Chrome 155 keeps no copy of it): the click's step waits
// for that page and judges it, as it does a page a link opens (see
// Page.frameStartedNavigating in open() in record.js). The server here
// answers the page the second time 2.5 s after it is asked, past the
// click's own pause: a page that cannot be opened then, as its connection
// ends, stops the demo at the click, in words that name it, whether the
// click is the last step or not, and nothing is saved; one that answers 200
// then is the page the click opened, and the demo goes on with it. With
// 0.1.5 and 0.2.0's builds before, nothing told the click's step of such a
// move: a page that came after the step had ended was left to the next
// step, which stopped the demo in its own name ("step 4 (wait)"), and
// where the click was the last step the demo was saved without the page
// and without a word, as the demo's end looked at nothing that came after
// the last step (see ending() in record.js).
test("a click that goes back in the tab's history waits for the page it brings: one that cannot be opened stops the demo at the click, also as the last step, and one that answers late is the page the click opened", { skip: missing, timeout: 300_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const noStore = { ...html, "Cache-Control": "no-store" };
  const tall = '<div style="height:1400px"></div>';
  const asked = {};
  const { server, origin } = await serve((req, res) => {
    const at = req.url.split("?")[0];
    const n = (asked[at] = (asked[at] || 0) + 1);
    if (at === "/gone" || at === "/late") {
      if (n === 1) return res.writeHead(200, noStore).end(page(at === "/gone" ? "Gone" : "Late", `<h1>${at.slice(1)}</h1>${tall}`));
      // The second time, 2.5 s after it is asked: the connection ends, or
      // the page comes.
      return setTimeout(() => (at === "/gone" ? req.socket.destroy() : res.writeHead(200, noStore).end(page("Late again", `<h1>Late again</h1>${tall}`))), 2_500);
    }
    if (at === "/cookie") return res.writeHead(200, html).end(page("Cookie", `<h1>Cookie</h1><button id="back" onclick="history.back()" style="font-size:40px">Back</button>${tall}<script>document.cookie = "seen=" + Date.now() + "; path=/";</script>`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const demo = async (name, steps) => {
    for (const key of Object.keys(asked)) delete asked[key];
    const file = path.join(root, `${name}.yaml`);
    fs.writeFileSync(file, steps);
    const dir = path.join(root, name);
    try {
      await makeDemo(`${origin}/`, { dir, steps: file, gif: false, timeLimit: 200_000 });
      return { dir, json: JSON.parse(fs.readFileSync(path.join(dir, "steps.json"), "utf8")) };
    } catch (err) {
      return { dir, err };
    }
  };
  const back = (first) => `steps:\n  - visit: ${first}\n  - visit: /cookie\n  - click: "#back"\n    zoom: false\n`;
  try {
    for (const [name, steps] of [["last", back("/gone")], ["then", `${back("/gone")}  - wait: 1\n`]]) {
      const run = await demo(name, steps);
      assert.equal(run.err ? run.err.message : "the demo was saved", `step 3 (click): ${origin}/gone could not be opened.`, name);
      assert.equal(fs.existsSync(run.dir), false, name);
      assert.ok(asked["/gone"] >= 2, name);
    }
    const late = await demo("late", back("/late"));
    assert.ok(late.json, late.err && late.err.message);
    assert.equal(late.json.steps[2].opened, `${origin}/late`);
    assert.deepEqual(late.json.pages.map((one) => [one.url.replace(origin, ""), one.title]), [["/late", "Late"], ["/cookie", "Cookie"], ["/late", "Late again"]]);
    assert.ok(asked["/late"] >= 2);
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
