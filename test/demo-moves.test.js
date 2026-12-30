"use strict";

// Whole recordings in a real headless browser with ffmpeg (skipped when
// either is missing) against small sites served from this process: a demo's
// waits, pauses and visits that hold their seconds while the page moves on,
// pages that reload themselves or send themselves on to each other, which a
// demo cannot record, and long addresses named by their first 200
// characters.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { tourSteps, SECTIONS } = require("../skills/easyscreenshotkit/scripts/lib/tour");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { findChrome } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { serve, tempProblem, missingOnCi } = require("./helpers");
const { CLI, ffmpeg, GREEN, BLUE } = require("./demo-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

// A temp folder the kit starts no browser from skips every test that
// starts one, with the kit's own reason (see helpers.js tempProblem).
const noTemp = tempProblem();
const missing = !findChrome() ? "no Chrome, Chromium, Edge or Brave installed" : !ffmpeg ? "no ffmpeg installed" : noTemp;

// A demo's wait, and a step's pause, hold their seconds of the video whole
// (see holdWhole() in record.js): a move the page makes meanwhile that
// brings no page leaves the page that stayed on camera, and one that brings
// a page is followed within them, the page shown for the seconds left. With
// 0.1.4 a wait ended at the first move its page asked for: a page that
// asked for a refused address 3.3 s into wait: 10 had 3.3 s of it recorded,
// and one that asked for one every 500 ms through wait: 30 had a video of
// one frame (Chrome 155). Here a page whose button, once clicked, has it ask
// 3.6 s later, about 3 s into the wait: 6 that follows the click, for a
// refused address, for a mailto: address and for /next, another page of the
// site; the refused address asked during a wait's pause (wait: 1 with
// pause: 5); and one whose button has it ask for another refused address
// every 500 ms through wait: 10, and every 100 ms through wait: 6. Each
// wait is recorded as at least its seconds, less 0.3 s and 0.5 s, and 5 s
// past them at most, the moves are in the notes, and /next shows from inside the wait to its end. Where each
// move that brought no page was followed as a click's is, the video went
// back to the move each time, and the one every 100 ms held the wait until
// the run's time was up.
async function waitsHold(cases) {
  const page = (title, color, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;background:rgb(${color})"><h1 style="margin:40px;font:48px sans-serif">${title}</h1><button id="go" style="margin:40px;font:40px sans-serif">Go</button><script>${script}</script></body></html>`;
  const later = (target) => `document.getElementById("go").addEventListener("click", () => setTimeout(() => { location.href = ${JSON.stringify(target)}; }, 3600));`;
  const every = (ms) => `document.getElementById("go").addEventListener("click", () => { let n = 0; setInterval(() => { location.href = "http://10.0.0.1:8080/" + n++; }, ${ms}); });`;
  const { server, origin } = await serve((req, res) => {
    const html = { "Content-Type": "text/html; charset=utf-8" };
    if (req.url === "/refused") return res.writeHead(200, html).end(page("Refused", GREEN.join(","), later("http://10.0.0.1:8080/x")));
    if (req.url === "/mailto") return res.writeHead(200, html).end(page("Mail", GREEN.join(","), later("mailto:a@acme.example")));
    if (req.url === "/move") return res.writeHead(200, html).end(page("Move", GREEN.join(","), later("/next")));
    if (req.url === "/every") return res.writeHead(200, html).end(page("Every", GREEN.join(","), every(500)));
    if (req.url === "/often") return res.writeHead(200, html).end(page("Often", GREEN.join(","), every(100)));
    if (req.url === "/next") return res.writeHead(200, html).end(page("Next", BLUE.join(",")));
    res.writeHead(404).end();
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-waits-"));
  // pause: the wait holds one second and its pause the rest.
  const demo = (name, seconds, pause = false) =>
    new Promise((resolve) => {
      const steps = path.join(root, `${name}-${pause}.yaml`);
      const wait = pause ? `wait: 1\n    pause: ${seconds - 1}` : `wait: ${seconds}`;
      fs.writeFileSync(steps, `url: ${origin}/${name}\nsteps:\n  - visit: /${name}\n  - click: "#go"\n  - ${wait}\n`);
      const out = path.join(root, `${name}-${pause}`);
      const child = spawn(process.execPath, [CLI, "demo", `${origin}/${name}`, "--steps", steps, "--no-gif", "--timeout", "200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr, json: status === 0 ? JSON.parse(fs.readFileSync(path.join(out, "steps.json"), "utf8")) : null }));
    });
  try {
    for (const [name, seconds, within, note, pause] of cases) {
      const run = await demo(name, seconds, pause);
      assert.equal(run.status, 0, `${name}: ${run.stderr.slice(-600)}`);
      const wait = run.json.steps.find((step) => step.action === "wait");
      const held = wait.end - wait.start;
      const why = `${name}${pause ? " (a pause)" : ""}: steps ${JSON.stringify(run.json.steps.map((step) => [step.action, step.start, step.end]))}, pages ${JSON.stringify(run.json.pages.map((one) => [one.url.replace(origin, ""), one.start, one.end]))}, notes ${JSON.stringify(run.json.notes)}`;
      // The wait holds its seconds: at least them, less a frame's margin
      // (6.000 to 6.001 s here at a load of about 20). Past them by 5 s at
      // most: a move that brings a page can take longer to follow than the
      // seconds left on a slower machine, which the wait then waits for, and
      // a wait held by every move it followed ran to the run's end.
      assert.ok(held >= seconds - within && held <= seconds + 5, `${name}: the wait was recorded as ${held.toFixed(3)} s. ${why}`);
      if (note) assert.ok(run.json.notes.some((one) => one.includes(note)), why);
      if (name === "move") {
        const next = run.json.pages.at(-1);
        assert.equal(next.url, `${origin}/next`, why);
        assert.ok(next.start > wait.start && next.start < wait.end - 1 && next.end >= wait.end, why);
      }
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("a demo's wait holds its seconds when the page moves meanwhile to a refused address, a mailto: address or another page", { skip: missing, timeout: 900_000 }, () =>
  waitsHold([
    ["refused", 6, 0.3, "The page tried to open http://10.0.0.1:8080/x, which is not on the public internet, and not on the host and port given: it was not opened, and the page stayed where it was."],
    ["mailto", 6, 0.3, "mailto:a@acme.example"],
    ["move", 6, 0.3, ""],
  ]));

test("a demo's pause holds its seconds when the page moves meanwhile, and a wait holds them when the page asks for a refused address every 500 ms or every 100 ms", { skip: missing, timeout: 900_000 }, () =>
  waitsHold([
    ["refused", 6, 0.3, "The page tried to open http://10.0.0.1:8080/x, which is not on the public internet, and not on the host and port given: it was not opened, and the page stayed where it was.", true],
    ["every", 10, 0.5, "The page tried to open http://10.0.0.1:8080/0, which is not on the public internet, and not on the host and port given: it was not opened, and the page stayed where it was."],
    ["often", 6, 0.5, "The page tried to open http://10.0.0.1:8080/0, which is not on the public internet, and not on the host and port given: it was not opened, and the page stayed where it was."],
  ]));

// A move asked within a wait that is still under way when its seconds are
// up is waited for off camera (see overtime() in record.js): a page it then
// brings shows for the seconds left after the move, the time it took to
// come left out of the video, and where it brings none the video goes on
// from the wait's end. Here a page whose button, once clicked, has it ask
// 3.6 s later, about 3 s into the wait: 6 that follows the click, for /slow,
// which answers 5 s after it is asked, and for /never, which never answers,
// so the demo stops the request 15 s after it was sent; /never also during
// a wait's pause (wait: 1 with pause: 5). A wait: 1 follows. Each wait is
// recorded as 6 s, the next step starts where it ends, and the video holds
// both; /slow shows from inside the wait to its end. Left to the step's end,
// to be followed as a click's is, the move took the video back to it: /slow
// had 3.3 s of the wait recorded, and with /never steps.json gave the wait
// its 6 s while the next step started 3 s before its end and the video
// ended 2 s before it (Chrome 155).
test("a demo's wait holds its seconds when a move asked within them is still under way at their end, to a page that comes after them or to one that never answers", { skip: missing, timeout: 900_000 }, async () => {
  const page = (title, color, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;background:rgb(${color})"><h1 style="margin:40px;font:48px sans-serif">${title}</h1><button id="go" style="margin:40px;font:40px sans-serif">Go</button><script>${script}</script></body></html>`;
  const later = (target) => `document.getElementById("go").addEventListener("click", () => setTimeout(() => { location.href = ${JSON.stringify(target)}; }, 3600));`;
  const held = [];
  const { server, origin } = await serve((req, res) => {
    const html = { "Content-Type": "text/html; charset=utf-8" };
    if (req.url === "/to-slow") return res.writeHead(200, html).end(page("Start", GREEN.join(","), later("/slow")));
    if (req.url === "/to-never") return res.writeHead(200, html).end(page("Start", GREEN.join(","), later("/never")));
    if (req.url === "/slow") return void setTimeout(() => res.writeHead(200, html).end(page("Slow", BLUE.join(","))), 5000);
    if (req.url === "/never") return void held.push(res);
    res.writeHead(404).end();
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-overtime-"));
  const demo = (name, pause) =>
    new Promise((resolve) => {
      const steps = path.join(root, `${name}-${pause}.yaml`);
      const wait = pause ? "wait: 1\n    pause: 5" : "wait: 6";
      fs.writeFileSync(steps, `url: ${origin}/${name}\nsteps:\n  - visit: /${name}\n  - click: "#go"\n  - ${wait}\n  - wait: 1\n`);
      const out = path.join(root, `${name}-${pause}`);
      const child = spawn(process.execPath, [CLI, "demo", `${origin}/${name}`, "--steps", steps, "--no-gif", "--timeout", "200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr, json: status === 0 ? JSON.parse(fs.readFileSync(path.join(out, "steps.json"), "utf8")) : null }));
    });
  try {
    for (const [name, pause] of [["to-slow", false], ["to-never", false], ["to-never", true]]) {
      const run = await demo(name, pause);
      assert.equal(run.status, 0, `${name}: ${run.stderr.slice(-600)}`);
      const [, , wait, after] = run.json.steps;
      const why = `${name}${pause ? " (a pause)" : ""}: steps ${JSON.stringify(run.json.steps.map((step) => [step.action, step.start, step.end, step.opened || ""]))}, pages ${JSON.stringify(run.json.pages.map((one) => [one.url.replace(origin, ""), one.start, one.end]))}, video ${run.json.video.duration} s, notes ${JSON.stringify(run.json.notes)}`;
      assert.deepEqual([wait.action, after.action], ["wait", "wait"], why);
      assert.ok(Math.abs(wait.end - wait.start - 6) <= 0.3, `the wait was recorded as ${(wait.end - wait.start).toFixed(3)} s. ${why}`);
      assert.ok(Math.abs(after.start - wait.end) <= 0.05, `the next step starts at ${after.start} s, the wait ends at ${wait.end} s. ${why}`);
      // The video holds the frame each step ends on: its frames are counted
      // from the seconds, so it can last a few ms less than the last step.
      assert.ok(wait.endFrame <= run.json.video.frames && after.endFrame <= run.json.video.frames, `the video has ${run.json.video.frames} frames, the wait ends at frame ${wait.endFrame} and the next step at ${after.endFrame}. ${why}`);
      if (name === "to-slow") {
        const slow = run.json.pages.at(-1);
        assert.deepEqual([slow.url, wait.opened], [`${origin}/slow`, `${origin}/slow`], why);
        assert.ok(slow.start > wait.start + 2 && slow.start < wait.end - 2 && slow.end >= wait.end, why);
      } else {
        assert.deepEqual(run.json.pages.map((one) => one.url), [`${origin}/to-never`], why);
        assert.ok(run.json.notes.some((one) => one.startsWith(`A page asked for ${origin}/never, which gave no answer in`)), why);
      }
    }
  } finally {
    for (const res of held) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A visit's pause holds its seconds as a wait does (see holdWhole() in
// record.js): a page that moves on to another one within it is followed,
// and the page it brings shows for the seconds left. Here a page that sends
// itself on to /next 2.5 s after the demo first moves the pointer to the
// corner of its view, as it does at the end of making the page ready (see
// readyAt()), so the move comes within the first 2.5 s of visit: /start
// with pause: 5; a wait: 1 follows. The visit is recorded as 5 s, names
// /next as the page it opened, and the next step starts where it ends. Held
// as a click's pause is (see hold()), the pause ended at the move, and the
// visit was recorded as 2.4 s (Chrome 155).
test("a demo's visit holds its pause when the page moves on to another page within it", { skip: missing, timeout: 600_000 }, async () => {
  const page = (title, color, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;background:rgb(${color})"><h1 style="margin:40px;font:48px sans-serif">${title}</h1><script>${script}</script></body></html>`;
  const onward = 'let armed = false; addEventListener("mousemove", (event) => { if (armed || event.clientX < innerWidth - 4 || event.clientY < innerHeight - 4) return; armed = true; setTimeout(() => { location.href = "/next"; }, 2500); });';
  const { server, origin } = await serve((req, res) => {
    const html = { "Content-Type": "text/html; charset=utf-8" };
    if (req.url === "/start") return res.writeHead(200, html).end(page("Start", GREEN.join(","), onward));
    if (req.url === "/next") return res.writeHead(200, html).end(page("Next", BLUE.join(",")));
    res.writeHead(404).end();
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-visit-pause-"));
  try {
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: ${origin}/start\nsteps:\n  - visit: /start\n    pause: 5\n  - wait: 1\n`);
    const out = path.join(root, "demo");
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", `${origin}/start`, "--steps", steps, "--no-gif", "--timeout", "200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.equal(run.status, 0, run.stderr.slice(-600));
    const json = JSON.parse(fs.readFileSync(path.join(out, "steps.json"), "utf8"));
    const [visit, after] = json.steps;
    const why = `steps ${JSON.stringify(json.steps.map((step) => [step.action, step.start, step.end, step.opened || ""]))}, pages ${JSON.stringify(json.pages.map((one) => [one.url.replace(origin, ""), one.start, one.end]))}`;
    assert.deepEqual([visit.action, after.action, visit.opened], ["visit", "wait", `${origin}/next`], why);
    assert.ok(Math.abs(visit.end - visit.start - 5) <= 0.3, `the visit was recorded as ${(visit.end - visit.start).toFixed(3)} s. ${why}`);
    assert.ok(Math.abs(after.start - visit.end) <= 0.05, `the next step starts at ${after.start} s, the visit ends at ${visit.end} s. ${why}`);
    const next = json.pages.find((one) => one.url === `${origin}/next`);
    assert.ok(next && next.start > visit.start && next.start < visit.end, why);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that moves on again as soon as it is made ready ends a demo's wait
// early (see holdWhole() and HOLD_PAGES in record.js): the wait follows two
// pages it brings, and the page its next move brings comes in as the step
// ends, as a page a click opens does. Followed with no bound, each page was
// made ready off camera in 11 to 13 s while the video gained about 0.3 s, so
// a page that reloaded itself 300 ms after its load event held wait: 3 for
// 155.5 s, and one that reloaded at its load event held it until the run's
// time was up, in runs of 180 s and 300 s alike (Chrome 155). Here a steps
// file of visit / and wait: 9 on a page that reloads itself two seconds
// after the demo has made it ready, as the glide of a few pixels that ends
// ready() tells it (see measure() in record.js): two seconds, as a page that
// goes on before the video has a frame of it gives way to the next (see
// comeIn()), and on a machine at a load of 60 and more a frame took longer
// than the 600 ms there were here. The demo is made, and a preload
// notes the steps, the wait's hold and the pages followed, and fails the
// step at a third page followed within the hold, so a hold with no bound
// fails the test in those words, a hold at a time. The demo's end follows
// and judges the pages the reloads bring while the page shown last stays
// up, three at most (see ending() in record.js). Not a page that reloads itself 300 ms after
// its load event, as here before: such a page is replaced while ready()
// still makes it ready, at every depth, so none of its pages is made ready,
// and since the last depth takes the document such a move brought as one
// not made ready (see lastDepth()), a demo of it stops in the words for a
// page that cannot be recorded, where the window had started on that
// document as it came. The demo's 600 s and the test's 900 s hold for a
// machine several times slower.
test("a demo's wait on a page that keeps reloading itself follows two pages, ends there and the demo is made", { skip: missing, timeout: 900_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Again</title><script>const seen = []; addEventListener("scroll", () => { seen.push(Math.round(scrollY)); if (seen.length > 3) seen.shift(); if (seen.join() === "12,6,0") setTimeout(() => location.reload(), 2_000); });</script></head><body style="margin:0;background:rgb(${GREEN.join(",")})"><h1 style="margin:40px;font:48px sans-serif">Again</h1><div style="height:2000px"></div></body></html>`);
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-again-"));
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n  - wait: 9\n`);
  const told = path.join(root, "told.txt");
  const preload = path.join(root, "told.js");
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  fs.writeFileSync(
    preload,
    `const fs = require("fs");
const { Recorder } = require(${JSON.stringify(path.join(lib, "record"))});
const tell = (line) => fs.appendFileSync(${JSON.stringify(told)}, line + "\\n");
const run = Recorder.prototype.run;
const holdWhole = Recorder.prototype.holdWhole;
let holding = 0;
let followed = 0;
Recorder.prototype.run = function (step) {
  tell("step " + step.action);
  return run.call(this, step);
};
Recorder.prototype.holdWhole = async function (...args) {
  holding++;
  followed = 0;
  tell("hold");
  try {
    return await holdWhole.apply(this, args);
  } finally {
    holding--;
    tell("held");
  }
};
for (const name of ["follow", "back"]) {
  const real = Recorder.prototype[name];
  Recorder.prototype[name] = function (...args) {
    tell(name + (holding ? " in the hold" : ""));
    if (holding && ++followed > 2) throw new Error("the wait's hold followed a third page");
    return real.apply(this, args);
  };
}
const ending = Recorder.prototype.ending;
Recorder.prototype.ending = function (...args) {
  tell("ending");
  return ending.apply(this, args);
};
`,
  );
  const out = path.join(root, "out");
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--require", preload, CLI, "demo", `${origin}/`, "--steps", steps, "--no-gif", "--timeout", "600", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    const lines = fs.existsSync(told) ? fs.readFileSync(told, "utf8").trim().split("\n") : [];
    assert.equal(run.status, 0, `${run.stderr.slice(-600)}\n${lines.join(", ")}`);
    const json = JSON.parse(fs.readFileSync(path.join(out, "steps.json"), "utf8"));
    const wait = json.steps.find((step) => step.action === "wait");
    const why = `noted ${lines.join(", ")}; steps ${JSON.stringify(json.steps.map((step) => [step.action, step.start, step.end, step.opened || ""]))}`;
    // The wait's step: what it followed before its hold, from where the
    // visit left the page, then its hold, which follows two pages, and what
    // the step follows after it: the page the hold left, and a document that
    // came with nothing announced meanwhile, as after a click's page (see
    // runStep() in record.js).
    const step = lines.slice(lines.indexOf("step wait"), lines.indexOf("ending"));
    const inHold = step.slice(step.indexOf("hold") + 1, step.indexOf("held"));
    const after = step.slice(step.indexOf("held") + 1);
    assert.deepEqual([step.filter((line) => line === "hold").length, inHold.length, inHold.every((line) => line.endsWith(" in the hold"))], [1, 2, true], why);
    assert.ok(after.length >= 1 && after.length <= 2 && after.every((line) => /^(follow|back)$/.test(line)), why);
    // The demo's end, held as a wait's hold, as the page shown last stays
    // up: the page's reloads then are followed and judged too, HOLD_PAGES
    // within the hold and one more after it at most (see ending() in
    // record.js).
    const ended = lines.slice(lines.indexOf("ending") + 1).filter((line) => /^(follow|back)/.test(line));
    assert.ok(lines.includes("ending") && ended.length <= 3, why);
    assert.equal(wait.opened, `${origin}/`, why);
    assert.ok(wait.end - wait.start < 9, `the wait was recorded as ${(wait.end - wait.start).toFixed(3)} s. ${why}`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The demo's end, after its last step (see ending() in record.js), lets a
// move that brings no page go, as a hold does (see holdWhole()), and
// follows HOLD_PAGES and one more at most: a demo whose last click has its
// page ask for a refused address every 100 ms, for an address of a scheme
// of its own every 150 ms, or for one that answers 204 every 200 ms, is
// made in about the time 0.1.5 took (10.8 s, 13.5 s and 11.7 s with
// --timeout 120 in the verify of 50d0742), where 50d0742's end followed
// each such move as it came, about 150 in 52 s, the next one under way each
// time, ran out the run's time and saved nothing, a hosted worker held 15
// minutes at the default 900 s. A preload counts what the end follows; the
// run's own --timeout of 120 s is a bound against a hang alone. The end waits
// for what a move brings off camera: a page that asks every 200 ms for an
// address answered 300 ms later, by a 204 or by a redirect to a refused
// address, has a move under way at every moment, and the wait for them was
// recorded, about 7.5 s of a page that stands still, in a video of 8.9 to
// 9.4 s where 0.1.5's was 1.4 to 1.6 s. And the page a demo ends on stays up
// its moment though it asks for refused addresses from its load on: held as
// a click's step holds, to the first move, it was not in the video.
test("a demo's end lets go a move that brings no page, follows three pages at most and waits for one off camera: a last click whose page keeps asking for a refused address, an address of its own scheme or a 204, at once or 300 ms later, is made, and a last page that asks for them from its load is shown", { skip: missing, timeout: 900_000 }, async () => {
  const page = (title, script) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;background:rgb(${GREEN.join(",")})"><h1 style="margin:40px;font:48px sans-serif">${title}</h1><button id="go" style="margin:40px;font:40px sans-serif">Go</button><script>${script}</script></body></html>`;
  const every = (ms, target) => `document.getElementById("go").addEventListener("click", () => { let n = 0; setInterval(() => { location.href = ${target}; }, ${ms}); });`;
  const { server, origin } = await serve((req, res) => {
    const html = { "Content-Type": "text/html; charset=utf-8" };
    if (req.url === "/refused") return res.writeHead(200, html).end(page("Refused", every(100, '"http://10.0.0.1:8080/" + n++')));
    if (req.url === "/scheme") return res.writeHead(200, html).end(page("Scheme", every(150, '"acme-app://open/" + n++')));
    if (req.url === "/empty") return res.writeHead(200, html).end(page("Empty", every(200, '"/nothing?" + n++')));
    if (req.url === "/slow") return res.writeHead(200, html).end(page("Slow", every(200, '"/later/nothing?" + n++')));
    if (req.url === "/away") return res.writeHead(200, html).end(page("Away", every(200, '"/later/away?" + n++')));
    if (req.url === "/first") return res.writeHead(200, html).end(page("First", ""));
    if (req.url === "/asks") return res.writeHead(200, html).end(page("Asks", `let n = 0; addEventListener("load", () => setInterval(() => { location.href = "http://10.0.0.1:8080/" + n++; }, 100));`));
    if (req.url.startsWith("/nothing")) return res.writeHead(204).end();
    if (req.url.startsWith("/later/nothing")) return setTimeout(() => res.writeHead(204).end(), 300);
    if (req.url.startsWith("/later/away")) return setTimeout(() => res.writeHead(302, { Location: "http://10.0.0.1:8080/x" }).end(), 300);
    res.writeHead(404).end();
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-end-"));
  const told = path.join(root, "told.txt");
  const preload = path.join(root, "told.js");
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  fs.writeFileSync(
    preload,
    `const fs = require("fs");
const { Recorder } = require(${JSON.stringify(path.join(lib, "record"))});
const tell = (line) => fs.appendFileSync(${JSON.stringify(told)}, line + "\\n");
for (const name of ["ending", "follow", "back"]) {
  const real = Recorder.prototype[name];
  Recorder.prototype[name] = function (...args) {
    tell(name);
    return real.apply(this, args);
  };
}
`,
  );
  try {
    for (const name of ["refused", "scheme", "empty", "slow", "away", "asks"]) {
      fs.rmSync(told, { force: true });
      const steps = path.join(root, `${name}.yaml`);
      fs.writeFileSync(steps, name === "asks" ? `url: ${origin}/first\nsteps:\n  - visit: /first\n  - visit: /asks\n    pause: 0\n` : `url: ${origin}/${name}\nsteps:\n  - visit: /${name}\n  - click: "#go"\n    zoom: false\n`);
      const out = path.join(root, name);
      const run = await new Promise((resolve) => {
        const child = spawn(process.execPath, ["--require", preload, CLI, "demo", `${origin}/${name === "asks" ? "first" : name}`, "--steps", steps, "--no-gif", "--timeout", "120", "--out", out]);
        let stderr = "";
        child.stderr.on("data", (d) => (stderr += d));
        child.on("close", (status) => resolve({ status, stderr }));
      });
      const lines = fs.existsSync(told) ? fs.readFileSync(told, "utf8").trim().split("\n") : [];
      const end = lines.slice(lines.indexOf("ending") + 1);
      const why = `${name}: the end followed ${end.length}; ${run.stderr.slice(-400)}`;
      assert.equal(run.status, 0, why);
      assert.ok(lines.includes("ending") && end.length <= 3, why);
      const made = JSON.parse(fs.readFileSync(path.join(out, "steps.json"), "utf8"));
      if (name === "asks") {
        const last = made.pages.at(-1);
        assert.ok(last.url.endsWith("/asks") && last.end - last.start >= 0.8, JSON.stringify(made.pages));
      } else assert.ok(made.video.duration < 5, `${name}: a video of ${made.video.duration} s`);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that reloads itself at its load event cannot be recorded, and a
// demo of it stops in words that say so (see READY_TRIES in record.js):
// each time the demo makes it ready, ready() follows the reload twice, and at
// its last depth the page is replaced by a reload whose request came while
// the demo still followed the one before, so that nothing announced it to
// the demo (Chrome 155). The first time, that document is left to back(); the
// second time running, the demo stops. Where a depth's reload was asked only
// once the demo had stopped waiting for the one before, it is announced, and
// that round does not count, so the stop can come a round later, at the wait:
// in 1 of 16 runs here. With no bound the demo made one page ready after
// another for 6.5 to 7.7 minutes and ended in "No frame was recorded.", in a
// demo of a single frame, or in "Not attached to an active page", Chrome's
// answer to the restart of the screencast as the page reloaded. Here a steps
// file of visit / and wait: 3 on such a page, with a preload that notes each
// run of ready() at its last depth and fails the step at a seventh, so a demo
// with no bound fails the test in those words and one that stops at the
// first such round fails it by the count, and that has the tab answer the
// restart of the screencast so whenever a document is not made ready yet, as
// Chrome did, so a demo that still asks for one then fails it in Chrome's
// words. Each run of ready() on this page took 20 to 55 s, and the demo
// stopped 87 to 273 s in, four runs at once (Chrome 155): the demo's 1,200 s
// and the test's 1,500 s hold for a machine several times slower.
test("a demo of a page that reloads itself at its load event stops in words that say the page cannot be recorded", { skip: missing, timeout: 1_500_000 }, async () => {
  const { READY_TRIES } = require("../skills/easyscreenshotkit/scripts/lib/record");
  const { server, origin } = await serve((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Reload</title><script>addEventListener("load", () => location.reload());</script></head><body style="margin:0;background:rgb(${GREEN.join(",")})"><h1 style="margin:40px;font:48px sans-serif">Reload</h1><div style="height:2000px"></div></body></html>`);
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-reload-"));
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n  - wait: 3\n`);
  const told = path.join(root, "told.txt");
  const preload = path.join(root, "told.js");
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  fs.writeFileSync(
    preload,
    `const fs = require("fs");
const { Recorder } = require(${JSON.stringify(path.join(lib, "record"))});
const tell = (line) => fs.appendFileSync(${JSON.stringify(told)}, line + "\\n");
const open = Recorder.prototype.open;
Recorder.prototype.open = async function (...args) {
  await open.apply(this, args);
  const send = this.tab.send;
  this.tab.send = (method, ...rest) => {
    if (method === "Page.startScreencast" && this.unready) return Promise.reject(new Error("Not attached to an active page"));
    return send.call(this.tab, method, ...rest);
  };
};
const ready = Recorder.prototype.ready;
let last = 0;
Recorder.prototype.ready = async function (depth = 0) {
  if (depth !== 2) return ready.call(this, depth);
  if (++last > 6) throw new Error("ready() made the page ready at its last depth a seventh time");
  tell("begun");
  const page = await ready.call(this, depth);
  tell("last depth: " + this.replaced + " running, " + this.frames.length + " frames kept");
  return page;
};
`,
  );
  const out = path.join(root, "out");
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--require", preload, CLI, "demo", `${origin}/`, "--steps", steps, "--no-gif", "--timeout", "1200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    const lines = fs.existsSync(told) ? fs.readFileSync(told, "utf8").trim().split("\n").filter(Boolean) : [];
    const why = `${run.stderr.slice(-600)}\nnoted ${lines.join(", ")}`;
    assert.equal(run.status, 1, why);
    const end = run.stderr.trim().split("\n").pop();
    const words = `${origin}/ moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`;
    assert.ok([`easyscreenshotkit demo: step 1 (visit): ${words}`, `easyscreenshotkit demo: step 2 (wait): ${words}`].includes(end), why);
    // The runs at the last depth that ended, each but the one that stopped
    // the demo: one at least, as the first such round goes to back(). Where
    // the browser refuses a read in each of them (see replacedAsReady()) none
    // ends, and as many have begun as it takes to stop the demo: seen in one
    // run of many on GitHub's machines (Chrome 155).
    const ended = lines.filter((line) => line !== "begun").length;
    assert.ok((ended >= READY_TRIES - 1 || lines.length >= READY_TRIES) && ended <= 5, why);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that refreshes itself some seconds after it has loaded, here by a
// meta refresh of 2 s, is replaced while the demo still gets it ready, each
// time, as getting a page ready took the demo 11 to 13 s on Chrome 155: a
// demo of it stops in the words for a page that cannot be recorded, as the
// README says (see lastDepth() in record.js). Returned as made ready, the
// page the last depth began on had the window start on the document that
// came, as the site sent it, and 0.1.4 recorded such a page so. On Chrome
// 155 demos of a page with a meta refresh of 2, 5, 8 and 15 s stopped so,
// each about 141 s in at a load of about 10, and one of 30 s was recorded.
// The demo's 1,200 s and the test's 1,500 s hold for a machine several
// times slower.
test("a demo of a page with a meta refresh of 2 s stops in words that say the page cannot be recorded", { skip: missing, timeout: 1_500_000 }, async () => {
  let loads = 0;
  const { server, origin } = await serve((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>Board</title></head><body><h1>Status board</h1><p>Load ${++loads}</p></body></html>`);
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-refresh-"));
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n  - wait: 3\n`);
  const out = path.join(root, "out");
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", `${origin}/`, "--steps", steps, "--no-gif", "--timeout", "1200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    const why = `${run.stderr.slice(-600)}\nthe page was served ${loads} times`;
    assert.equal(run.status, 1, why);
    const end = run.stderr.trim().split("\n").pop();
    const words = `${origin}/ moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`;
    assert.ok([`easyscreenshotkit demo: step 1 (visit): ${words}`, `easyscreenshotkit demo: step 2 (wait): ${words}`].includes(end), why);
    assert.equal(fs.existsSync(path.join(out, "steps.json")), false, why);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo of /a and /b that send themselves on to each other, delay ms after
// their load events, by a steps file of visit /a and wait: 3. A preload has
// the tab answer every restart of the stream "Not attached to an active
// page", as Chrome 155 did at random as such a page was replaced (see
// replacedAtRestart() in record.js), and with history, also every read of
// the page's history while the demo first makes a page ready at the first
// depth, as Chrome refused such a read (see ready()); so a demo that lets
// that answer out ends in Chrome's words wherever it is refused. The
// preload notes each refusal and each run of ready() at its last depth, and
// fails the step at a seventh run there, so a demo with no bound ends in
// those words. Gives the demo's exit status and last line, what the preload
// noted, the end of its stderr with those notes (why), and the words of a
// stop at READY_TRIES at a step, for each page.
const pingPong = async (delay, { history = false } = {}) => {
  const { server, origin } = await serve((req, res) => {
    const other = req.url === "/a" ? "/b" : "/a";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page ${req.url}</title><script>addEventListener("load", () => setTimeout(() => { location.href = "${other}"; }, ${delay}));</script></head><body style="margin:0;background:rgb(${GREEN.join(",")})"><h1 style="margin:40px;font:48px sans-serif">Page ${req.url}</h1><div style="height:2000px"></div></body></html>`);
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-pingpong-"));
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /a\n  - wait: 3\n`);
  const told = path.join(root, "told.txt");
  const preload = path.join(root, "told.js");
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  fs.writeFileSync(
    preload,
    `const fs = require("fs");
const { Recorder } = require(${JSON.stringify(path.join(lib, "record"))});
const tell = (line) => fs.appendFileSync(${JSON.stringify(told)}, line + "\\n");
const open = Recorder.prototype.open;
Recorder.prototype.open = async function (...args) {
  await open.apply(this, args);
  const send = this.tab.send;
  this.tab.send = (method, ...rest) => {
    if (method === "Page.getNavigationHistory" && this.refuseHistory) {
      tell("history refused");
      return Promise.reject(new Error("Not attached to an active page"));
    }
    if (method !== "Page.startScreencast") return send.call(this.tab, method, ...rest);
    tell("refused");
    return Promise.reject(new Error("Not attached to an active page"));
  };
};
const ready = Recorder.prototype.ready;
let last = 0;
let first = true;
Recorder.prototype.ready = async function (depth = 0) {
  this.refuseHistory = ${history} && depth === 0 && first;
  if (depth === 0) first = false;
  if (depth !== 2) return ready.call(this, depth);
  if (++last > 6) throw new Error("ready() made the page ready at its last depth a seventh time");
  const page = await ready.call(this, depth);
  tell("last depth: " + this.replaced + " running");
  return page;
};
`,
  );
  const out = path.join(root, "out");
  try {
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--require", preload, CLI, "demo", `${origin}/`, "--steps", steps, "--no-gif", "--timeout", "1200", "--out", out]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    const lines = fs.existsSync(told) ? fs.readFileSync(told, "utf8").trim().split("\n").filter(Boolean) : [];
    const words = (step) => ["/a", "/b"].map((at) => `easyscreenshotkit demo: ${step}: ${origin}${at} moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`);
    return { status: run.status, end: run.stderr.trim().split("\n").pop(), lines, why: `${run.stderr.slice(-600)}\nnoted ${lines.join(", ")}`, words };
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
};

// /a and /b that send themselves on to each other at their load events
// cannot be recorded either, and a demo of them stops in the same words
// (see READY_TRIES in record.js). Each time the demo makes one ready, the
// other replaces it: mostly while ready() still makes it ready, else as the
// recording is about to go on from it. Chrome 155 answered the restart of
// the stream, or a read of the page made ready, "Not attached to an active
// page" in some runs, as the page was replaced. Let out, that answer ended
// the demo in those words in 5 of 14 runs, from the restart, and in 2 of 37
// from a read once the restart was taken care of. Here such a demo, with
// every restart of the stream refused (see pingPong()), checks the words a
// real page of that kind ends in: in most runs both rounds stop inside
// ready() and no restart is sent, so this case pins neither the refused
// restart nor the refused read: the 300 ms case below pins the refused read,
// and a stand-in in shots-recording.test.js the refused restart. Each run of
// ready() on these pages took 12 to 47 s alone, and the test 85 to 116 s in
// 20 runs four at once (Chrome 155): the demo's 1,200 s and the test's
// 1,500 s hold for a machine several times slower.
test("a demo of pages that send themselves on to each other at their load events stops in words that say the page cannot be recorded", { skip: missing, timeout: 1_500_000 }, async () => {
  const demo = await pingPong(0);
  assert.equal(demo.status, 1, demo.why);
  assert.ok([...demo.words("step 1 (visit)"), ...demo.words("step 2 (wait)")].includes(demo.end), demo.why);
  assert.ok(demo.lines.filter((line) => line.startsWith("last depth")).length <= 5, demo.why);
});

// The same 300 ms after their load events, with the reads of the page's
// history refused while the demo first makes a page ready at the first
// depth. That refusal is taken as the page replaced (see ready() in
// record.js), and the page that came is made ready at the next depth. The
// page moves on again at each depth, so the last depth takes the document
// its move brought as one not made ready (see lastDepth()), or one comes
// before the stream restarts (see fresh()), and each such round counts:
// the visit's step stops in the words, mostly before any restart of the
// stream, which the browser refuses here where one is sent (see
// replacedAtRestart(), which the stand-in in shots-recording.test.js pins). A
// demo that lets either answer out fails the test in Chrome's words at the
// first. Here 26 to 42 s in 20 runs four at once (Chrome 155): the demo's
// 1,200 s and the test's 1,500 s hold for a machine several times slower.
test("a demo of pages that send themselves on to each other 300 ms after their load events, whose reads and restarts of the stream the browser refuses as for a page being replaced, stops in the visit's step in words that say the page cannot be recorded", { skip: missing, timeout: 1_500_000 }, async () => {
  const { READY_TRIES } = require("../skills/easyscreenshotkit/scripts/lib/record");
  const demo = await pingPong(300, { history: true });
  assert.equal(demo.status, 1, demo.why);
  assert.ok(demo.words("step 1 (visit)").includes(demo.end), demo.why);
  const refused = demo.lines.filter((line) => line === "refused").length;
  assert.ok(demo.lines.includes("history refused") && refused <= READY_TRIES, demo.why);
});

// The same 50 ms after their load events, with nothing refused by a
// preload: each page is replaced as the demo makes it ready, or once ready()
// has ended and before the stream restarts, where a document nothing
// announced comes in the moment between (see fresh() in record.js), and that
// round counts toward READY_TRIES too. Uncounted, 2 of 4 such demos ended
// otherwise than in the words: one in "No frame was recorded.", and one was
// made of three pages of 0.3 s each (Chrome 155). The demo's 1,200 s and
// the test's 1,500 s hold for a machine several times slower, as above.
test("a demo of pages that send themselves on to each other 50 ms after their load events stops in words that say the page cannot be recorded", { skip: missing, timeout: 1_500_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    const other = req.url === "/a" ? "/b" : "/a";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page ${req.url}</title><script>addEventListener("load", () => setTimeout(() => { location.href = "${other}"; }, 50));</script></head><body style="margin:0;background:rgb(${GREEN.join(",")})"><h1 style="margin:40px;font:48px sans-serif">Page ${req.url}</h1><div style="height:2000px"></div></body></html>`);
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-pingpong50-"));
  try {
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: ${origin}/a\nsteps:\n  - visit: /a\n  - wait: 3\n`);
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", `${origin}/a`, "--steps", steps, "--no-gif", "--timeout", "1200", "--out", path.join(root, "demo")]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    const end = run.stderr.trim().split("\n").pop();
    const words = ["step 1 (visit)", "step 2 (wait)"].flatMap((step) => ["/a", "/b"].map((at) => `easyscreenshotkit demo: ${step}: ${origin}${at} moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`));
    assert.equal(run.status, 1, run.stderr.slice(-600));
    assert.ok(words.includes(end), run.stderr.slice(-600));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A tour keeps a page where it landed (see pickPages() in tour.js), which a
// site's redirect can make as long as it likes: its steps' labels, which
// steps.json, demo.yaml and the summary print, and the note of a page left
// out for time name it by its first 200 characters, of whole characters, an
// emoji at the cut left out (see shownAddress() in address.js); the visit
// keeps the whole address, which opens the page. Here with stand-ins for the
// recorder and the run's clock: a page at a path of 12,000 characters, one
// whose 200th character is the first half of an emoji, and the long one left
// out for time.
test("a tour names a page at a long address by its first 200 characters in its steps' labels and in the note of a page left out for time", async () => {
  const recorder = { viewport: { width: 1600, height: 900 }, factor: 1, eval: async (expression) => (expression === SECTIONS ? { max: 900, tops: [] } : 0), locate: async () => null, scrollState: async () => ({ y: 0 }) };
  const far = `https://acme.com/b/${"x".repeat(12_000)}`;
  const smile = `https://acme.com/${"y".repeat(198)}%F0%9F%98%80z`;
  const steps = [];
  setTimeLimit(300_000);
  try {
    for await (const step of tourSteps(recorder, [{ url: far, kind: "other" }, { url: smile }])) steps.push(step);
  } finally {
    setTimeLimit(120_000);
  }
  assert.deepEqual(
    steps.filter((step) => step.action === "visit").map((step) => [step.url, step.label]),
    [
      [far, `Open ${`/b/${"x".repeat(12_000)}`.slice(0, 200)}`],
      [smile, `Open /${"y".repeat(198)}`],
    ],
  );
  // 22 s of the run left and 15 kept: after the home page, which takes 6.6 s
  // with its wait, there is no room for the next.
  let now = 0;
  let budget = 22_000;
  const left = [];
  setTimeLimit(budget);
  try {
    for await (const step of tourSteps(recorder, [{ url: "https://acme.com/", kind: "home" }, { url: far }], { reserve: 15_000, left, clock: () => now })) {
      const ms = step.action === "visit" ? 5_000 : step.seconds * 1000;
      now += ms;
      budget -= ms;
      setTimeLimit(budget);
    }
  } finally {
    setTimeLimit(120_000);
  }
  assert.deepEqual(left, [{ url: far.slice(0, 200), reason: "time ran out; give more with --timeout" }]);
});

// The same with the real browser and the whole demo: a tour whose --page is
// sent on by a redirect to a path of 12,000 characters, the home page
// linking nothing, so the tour visits it. The step's label in steps.json and
// demo.yaml, and its line in the summary, name it by the path's first 200
// characters, and demo.yaml's visit keeps the whole address. Named whole,
// the label had 12,008 characters and the summary's line 12,017 (Chrome
// 155).
test("a demo's tour names a page that a redirect sent to a long address by its first 200 characters in its step's label and the summary", { skip: missing, timeout: 300_000 }, async () => {
  const far = `/b/${"x".repeat(12_000)}`;
  const tall = (title, more = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0"><main><h1 style="margin:40px;font:48px sans-serif">${title}</h1><p>Words about ${title}.</p>${more}<div style="height:2400px;background:rgb(30,120,200)"></div></main></body></html>`;
  const { server, origin } = await serve((req, res) => {
    const html = { "Content-Type": "text/html; charset=utf-8" };
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (req.url === "/") return res.writeHead(200, html).end(tall("Home"));
    if (req.url === "/a") return res.writeHead(302, { Location: far }).end();
    if (req.url.startsWith("/b/")) return res.writeHead(200, html).end(tall("Bee"));
    res.writeHead(404).end();
  });
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-landed-"));
  try {
    const out = path.join(root, "out");
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "demo", `${origin}/`, "--page", "/a", "--pages", "2", "--no-gif", "--timeout", "240", "--out", out]);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(run.status, 0, run.stderr.slice(-600));
    const label = `Open ${far.slice(0, 200)}`;
    const json = JSON.parse(fs.readFileSync(path.join(out, "steps.json"), "utf8"));
    const visit = json.steps.filter((step) => step.action === "visit").at(-1);
    assert.equal(visit.label, label, JSON.stringify(json.steps.map((step) => [step.action, String(step.label).slice(0, 60)])));
    // The summary also names the run's own folder, whose path is as long as the
    // folder the tests run in.
    const own = [root, path.relative(process.cwd(), root)].sort((a, b) => b.length - a.length);
    const said = own.reduce((text, folder) => text.split(folder).join("<root>"), run.stdout);
    const longest = (text) => Math.max(...text.split("\n").map((line) => line.length));
    assert.ok(longest(said) < 300, `the summary has a line of ${longest(said)} characters`);
    assert.ok(run.stdout.includes(`  ${label}\n`), run.stdout.slice(0, 1200));
    const yaml = fs.readFileSync(path.join(out, "demo.yaml"), "utf8");
    assert.ok(yaml.includes(`    label: "${label}"\n`), yaml.slice(0, 1200));
    assert.ok(yaml.includes(`  - visit: "${origin}${far}"\n`), "demo.yaml's visit does not keep the whole address");
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
