"use strict";

// makersmcp and MakersMCP-Api judge a call with the installed kit's own
// readObject() and build(), loaded from the main script's exports, not as
// main, in a worker thread, before any job (the lead's decision of
// 2026-12-17). So the kit's load changes nothing in the process that loads
// it, build() does no I/O and requires nothing, and build() refuses every
// value the kit refuses before any work from the values alone, in the kit's
// words. Whether a file is there, a folder or a link is the work's to say,
// after a --params-once file has gone (see params.js): build() takes a
// value such a branch refuses. That the load and build() do nothing outside
// the call is pure.test.js's to hold.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");

const CLI = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
const { readObject, build } = require(CLI);
const { findFfmpeg } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { missingOnCi } = require("./helpers");

// On CI a runner without the browser or ffmpeg fails the file here: a
// demo's values are run as flags only where ffmpeg is.
missingOnCi();

const { OUT, D, CASES, flagsOf, host } = require("./build-cases");

const kit = (argv, input) => spawnSync(process.execPath, [CLI, ...argv], { input, encoding: "utf8", timeout: 60_000 });

// A demo made with flags looks for ffmpeg before it reads its pages.
test("build() refuses each value the kit refuses before any work from the values alone, in the kit's words, as a run with the parameters does, and the same values as flags are refused as before", (t) => {
  const ffmpeg = Boolean(findFfmpeg());
  if (!ffmpeg) t.diagnostic("no ffmpeg installed: a demo's values are not run as flags");
  for (const [label, object, words, printed = words, flagWords = printed] of CASES) {
    assert.throws(() => build(readObject(object)), { message: words }, label);
    const name = object.command === "demo" ? "easyscreenshotkit demo" : "easyscreenshotkit";
    const params = kit(["--params", "-"], JSON.stringify(object));
    assert.deepEqual([params.status, params.stderr, params.stdout], [1, `${name}: ${printed}\n`, ""], label);
    if (object.command === "demo" && !ffmpeg) continue;
    const flags = kit(flagsOf(object));
    assert.deepEqual([flags.status, flags.stderr, flags.stdout], [1, `${name}: ${flagWords}\n`, ""], `${label}, as flags`);
  }
  // A background that names a picture by its ending is a file's, which the
  // work judges once a --params-once file has gone: build() takes it, and
  // the work refuses one that is not there.
  const picture = D("https://example.com", { background: "shot.png" });
  build(readObject(picture));
  const work = kit(["--params", "-"], JSON.stringify(picture));
  assert.deepEqual([work.status, work.stderr], [1, "easyscreenshotkit demo: --background: no such picture file: shot.png\n"]);
});

// The folder a run saves in holds no name longer than a disk takes (see
// namesOf() in lib/options.js): build() refuses one given by --out, and the
// folder by default, named after the address's host as the kit names it,
// where the host makes it too long, before any work, in the kit's words and
// with exit code 1, by the parameters, a --params-once file left as it was,
// and by flags; a name of 255 bytes is taken, and a host's "www." counts
// for nothing, as the folder leaves it out. Until now each failed as the
// folder was made, in Node's words with the whole path ("ENAMETOOLONG:
// name too long, mkdir '...'"), the file gone by then. One named after a
// demo steps file's host, which build() does not read, is told of in the
// kit's words as the folder is made (see REFUSED in lib/outdir.js).
test("a folder whose name no disk takes, given by --out or named after a long host, is refused before any work in the kit's words, and a name of 255 bytes is taken", (t) => {
  const { cut } = require("../skills/easyscreenshotkit/scripts/lib/params");
  const unit = process.platform === "win32" ? "characters" : "bytes";
  const byDefault = (kind, name) => `The ${kind} folder by default, ${cut(name)}, would have a name of ${name.length} ${unit}, longer than the 255 a disk takes in one name: give a folder with --out`;
  const longOut = (out, size) => `--out holds a name of ${size} ${unit}, longer than the 255 a disk takes in one name: ${cut(out)}`;
  const taken = (object) => build(readObject(object));
  const refused = (object, words) => assert.throws(() => taken(object), (err) => err.message === words && err.exitCode === 1, words.slice(0, 60));
  // The screenshots' folder, easyscreenshotkit-<site>: 255 bytes at a host
  // of 237 characters; a demo's, easyscreenshotkit-demo-<site>, at 232.
  taken({ url: `https://${host(237)}/` });
  taken({ url: `https://www.${host(237)}/` });
  refused({ url: `https://${host(238)}/` }, byDefault("screenshots'", `easyscreenshotkit-${host(238)}`));
  refused({ url: `https://www.${host(238)}/` }, byDefault("screenshots'", `easyscreenshotkit-${host(238)}`));
  taken({ command: "demo", url: `https://${host(232)}/` });
  refused({ command: "demo", url: `https://${host(233)}/` }, byDefault("demo's", `easyscreenshotkit-demo-${host(233)}`));
  // Given a folder, the host's name is no folder's.
  taken({ url: `https://${host(253)}/`, out: OUT });
  // --out: each name in its path, 255 bytes at most.
  const out = (name) => path.join(OUT, name);
  taken({ url: "https://acme.com", out: out("n".repeat(255)) });
  refused({ url: "https://acme.com", out: out("n".repeat(256)) }, longOut(out("n".repeat(256)), 256));
  refused({ command: "demo", url: "https://acme.com", out: path.join(out("n".repeat(300)), "x") }, longOut(path.join(out("n".repeat(300)), "x"), 300));
  if (process.platform !== "win32") {
    taken({ url: "https://acme.com", out: out("é".repeat(127)) });
    refused({ url: "https://acme.com", out: out("é".repeat(128)) }, longOut(out("é".repeat(128)), 256));
  }
  // Through the kit: the parameters, with --params-once, and flags.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "easyscreenshotkit-names-"));
  try {
    const run = (argv, input) => spawnSync(process.execPath, [CLI, ...argv], { cwd: root, input, encoding: "utf8", timeout: 60_000 });
    const words = byDefault("screenshots'", `easyscreenshotkit-${host(238)}`);
    const file = path.join(root, "job.json");
    fs.writeFileSync(file, JSON.stringify({ url: `https://${host(238)}/` }));
    const once = run(["--params-once", file]);
    assert.deepEqual([once.status, once.stderr, fs.existsSync(file)], [1, `easyscreenshotkit: ${words}, and ${file} was left as it was\n`, true]);
    const flags = run([`https://${host(238)}/`]);
    assert.deepEqual([flags.status, flags.stderr], [1, `easyscreenshotkit: ${words}\n`]);
    const given = run(["demo", "https://acme.com", "--out", out("n".repeat(256))]);
    assert.deepEqual([given.status, given.stderr], [1, `easyscreenshotkit demo: ${longOut(out("n".repeat(256)), 256)}\n`]);
    assert.deepEqual(fs.readdirSync(root), ["job.json"]);
    // A demo steps file's host: the folder is refused as it is made.
    if (!findFfmpeg()) return t.diagnostic("no ffmpeg installed: no demo starts");
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: https://${host(233)}/\nsteps:\n  - visit: /\n`);
    const fromSteps = run(["demo", "--steps", steps]);
    assert.deepEqual([fromSteps.status, fromSteps.stderr], [1, `easyscreenshotkit demo: easyscreenshotkit-demo-${host(233)} cannot be made: its path, or a name in it, is longer than its disk takes. Pick another folder with --out.\n`]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
