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

const { OUT, S, D, CASES, flagsOf, host, exact } = require("./build-cases");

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
// demo steps file's host, which build() does not read, is refused in the
// same words once the work has read that file, before the folder is made
// (see makeDemo() in lib/demo.js).
test("a folder whose name no disk takes, given by --out or named after a long host, is refused before any work in the kit's words, and a name of 255 bytes is taken", () => {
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
    // A demo steps file's host, which only the work reads: refused in the
    // same words once the work has read it, before ffmpeg is looked for
    // and before the folder is made, where it was refused as the folder
    // was made, "cannot be made: its path, or a name in it, is longer than
    // its disk takes".
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: https://${host(233)}/\nsteps:\n  - visit: /\n`);
    const fromSteps = run(["demo", "--steps", steps]);
    assert.deepEqual([fromSteps.status, fromSteps.stderr], [1, `easyscreenshotkit demo: ${byDefault("demo's", `easyscreenshotkit-demo-${host(233)}`)}\n`]);
    assert.deepEqual(fs.readdirSync(root).sort(), ["job.json", "steps.yaml"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Linux takes no path of 4096 bytes, as PATH_MAX counts the NUL that ends
// one, and a run makes paths of its own in the folder it saves in: its part
// folder, and in it an earlier run's pictures or a demo's frames, counted
// from the code (see pathsOf() in lib/options.js). build() judges whole
// paths: the folder --out gives, taken at 3918 bytes for the screenshots
// and at 4031 for a demo and refused a byte past, and a demo's steps file
// and background picture and the manifest file of --pwa-check, taken at
// 4095 and refused at 4096, each in letters of two bytes and of four, in
// the kit's words with exit code 1; and a name of more than 255 bytes in
// any of them. A path from the folder the run starts in is the run's to
// judge (see the next test), and a colour or an address names no file.
// Each path was held to 4096 bytes as given: a folder past its room failed
// once the work was under way, in Node's words, at the lock, at the part
// folder, at the folder of a demo's frames, or as it was made at 4096; a
// steps file of 4096 bytes in Node's words within the kit's, a background
// as "no such picture file" and a manifest file as "ENAMETOOLONG." alone.
test("build() holds the folder a run saves in to 4095 bytes less the room the run writes in it, 3918 for the screenshots and 4031 for a demo, and a file it reads to 4095, as whole paths, and a name in each to 255 bytes", () => {
  const { cut } = require("../skills/easyscreenshotkit/scripts/lib/params");
  const bytes = (text) => Buffer.byteLength(text);
  const taken = (object) => build(readObject(object));
  const refused = (object, words) => assert.throws(() => taken(object), (err) => err.message === words && err.exitCode === 1, words.slice(0, 80));
  const writes = (demo) => `${demo ? "the demo writes" : "the screenshots write"} paths up to ${demo ? 64 : 177} bytes longer in it, past the 4095 a path may have: give a folder whose whole path takes ${demo ? 4031 : 3918} bytes at most`;
  const past = (option, value, what) => `${option} ${cut(value)} is ${bytes(value)} bytes as a whole path, longer than the 4095 a path may have: give ${what} whose whole path takes 4095 bytes at most`;
  for (const fill of ["é", "🙂"]) {
    taken(S("https://acme.com", { out: exact(OUT, 3918, fill) }));
    const shots = exact(OUT, 3919, fill);
    refused(S("https://acme.com", { out: shots }), `--out ${cut(shots)} is 3919 bytes as a whole path, and ${writes(false)}`);
    taken(D("https://acme.com", { out: exact(OUT, 4031, fill) }));
    const demo = exact(OUT, 4032, fill);
    refused(D("https://acme.com", { out: demo }), `--out ${cut(demo)} is 4032 bytes as a whole path, and ${writes(true)}`);
    for (const [key, last, what] of [["steps", "steps.yaml", "a steps file"], ["background", "backdrop.png", "a picture file"]]) {
      taken(D("https://acme.com", { [key]: exact(OUT, 4095, fill, last) }));
      const file = exact(OUT, 4096, fill, last);
      refused(D("https://acme.com", { [key]: file }), past(`--${key}`, file, what));
    }
    taken({ "pwa-check": exact(OUT, 4095, fill, "app.webmanifest") });
    const manifest = exact(OUT, 4096, fill, "app.webmanifest");
    refused({ "pwa-check": manifest }, past("--pwa-check", manifest, "a manifest file"));
  }
  // The demo's steps file in the folder, the default folder's whole path
  // and a path from the folder the run starts in are the run's.
  taken(S("https://acme.com", { out: exact("folder", 4000, "é") }));
  taken(D("https://acme.com", { steps: exact("steps", 4000, "🙂", "steps.yaml") }));
  taken(D("https://acme.com", { background: "#000, navy" }));
  taken({ "pwa-check": `acme.com/${"m".repeat(4000)}.json` });
  if (process.platform === "win32") return;
  // A name of 255 bytes, in letters of two bytes and of four, is taken in
  // each file a run reads, and one of 256 refused.
  const name = (fill, n, end) => fill.repeat(Math.floor((n - end.length) / bytes(fill))) + "a".repeat((n - end.length) % bytes(fill)) + end;
  for (const fill of ["é", "🙂"]) {
    for (const [key, end, object] of [["steps", ".yaml", (v) => D("https://acme.com", { steps: v })], ["background", ".png", (v) => D("https://acme.com", { background: v })], ["pwa-check", ".json", (v) => ({ "pwa-check": v })]]) {
      taken(object(path.join(OUT, name(fill, 255, end))));
      const file = path.join(OUT, name(fill, 256, end));
      refused(object(file), `--${key} holds a name of 256 bytes, longer than the 255 a disk takes in one name: ${cut(file)}`);
    }
  }
});

// Through the kit, a path from the folder the run started in is judged as
// the whole path the work reads, before any work, with flags and with
// --params-once, whose file is left as it was where the path is refused,
// and so is the folder by default there, easyscreenshotkit-<site> or
// easyscreenshotkit-demo-<site>. Here the run starts in folders deep enough
// that a short path from them, or the folder by default, takes the bound or
// a byte more as a whole path, in letters of two bytes and of four: one a
// byte past is refused, in the kit's words with exit code 1, and nothing is
// made; one at the bound goes on to the work, which stops at the browser,
// at ffmpeg or at a file that is not there, as none is here, and leaves
// nothing either.
test("a path from the folder a run starts in, and the folder by default there, are judged as whole paths before any work, with flags and with --params-once, whose file is left where one is refused", () => {
  const { cut } = require("../skills/easyscreenshotkit/scripts/lib/params");
  const bytes = (text) => Buffer.byteLength(text);
  const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-paths-"));
  const env = { ...process.env, CHROME_PATH: path.join(root, "no-browser"), FFMPEG_PATH: path.join(root, "no-ffmpeg") };
  const writes = (demo) => `${demo ? "the demo writes" : "the screenshots write"} paths up to ${demo ? 64 : 177} bytes longer in it, past the 4095 a path may have: give a folder whose whole path takes ${demo ? 4031 : 3918} bytes at most`;
  const past = (option, value, whole, what) => `${option} ${cut(value)} is ${bytes(whole)} bytes as a whole path, longer than the 4095 a path may have: give ${what} whose whole path takes 4095 bytes at most`;
  // A folder of n bytes as a whole path, made, and a name of k bytes.
  const folder = (n, fill) => {
    const at = exact(root, n, fill);
    fs.mkdirSync(at, { recursive: true });
    return at;
  };
  const word = (k, fill, end = "") => fill.repeat(Math.floor((k - end.length) / bytes(fill))) + "a".repeat((k - end.length) % bytes(fill)) + end;
  let jobs = 0;
  const kit = (cwd, argv) => spawnSync(process.execPath, [CLI, ...argv], { cwd, env, encoding: "utf8", timeout: 60_000 });
  const once = (cwd, object) => {
    const file = path.join(root, `job-${++jobs}.json`);
    const text = JSON.stringify(object);
    fs.writeFileSync(file, text);
    return { ...kit(cwd, ["--params-once", file]), file, text };
  };
  // Refused before any work, by flags and by the parameters, the file left
  // as it was, and nothing made where the run started.
  const refused = (cwd, argv, object, name, words) => {
    const flags = kit(cwd, argv);
    assert.deepEqual([flags.status, flags.stderr], [1, `${name}: ${words}\n`]);
    const params = once(cwd, object);
    assert.deepEqual([params.status, params.stderr, fs.readFileSync(params.file, "utf8")], [1, `${name}: ${words}, and ${params.file} was left as it was\n`, params.text]);
    assert.deepEqual(fs.readdirSync(cwd), []);
  };
  // Taken: the work goes on to what stops it here, and leaves nothing.
  const taken = (cwd, argv, object, stop) => {
    const flags = kit(cwd, argv);
    assert.equal(flags.status, 1, flags.stderr);
    assert.match(flags.stderr, stop);
    const params = once(cwd, object);
    assert.match(params.stderr, stop);
    assert.equal(fs.existsSync(params.file), false, params.stderr);
    assert.deepEqual(fs.readdirSync(cwd), []);
  };
  try {
    for (const fill of ["é", "🙂"]) {
      // --out from a folder of 3800 bytes, for the screenshots: 3918 and
      // 3919 bytes as a whole path; for a demo, from one of 3900: 4031 and
      // 4032.
      const shots = folder(3800, fill);
      const shot = (k) => word(k, fill);
      taken(shots, ["acme.com", "--out", shot(117)], { url: "acme.com", out: shot(117) }, /CHROME_PATH/);
      refused(shots, ["acme.com", "--out", shot(118)], { url: "acme.com", out: shot(118) }, "easyscreenshotkit", `--out ${cut(shot(118))} is 3919 bytes as a whole path, and ${writes(false)}`);
      const demos = folder(3900, fill);
      taken(demos, ["demo", "acme.com", "--out", shot(130)], { command: "demo", url: "acme.com", out: shot(130) }, /FFMPEG_PATH/);
      refused(demos, ["demo", "acme.com", "--out", shot(131)], { command: "demo", url: "acme.com", out: shot(131) }, "easyscreenshotkit demo", `--out ${cut(shot(131))} is 4032 bytes as a whole path, and ${writes(true)}`);
      // The folder by default, from a folder one byte longer than it may be.
      for (const [demo, kitName] of [[false, "easyscreenshotkit-acme.com"], [true, "easyscreenshotkit-demo-acme.com"]]) {
        const most = demo ? 4031 : 3918;
        const at = folder(most - kitName.length - 1, fill);
        const over = folder(most - kitName.length, fill);
        const argv = demo ? ["demo", "acme.com"] : ["acme.com"];
        const object = demo ? { command: "demo", url: "acme.com" } : { url: "acme.com" };
        taken(at, argv, object, demo ? /FFMPEG_PATH/ : /CHROME_PATH/);
        refused(over, argv, object, demo ? "easyscreenshotkit demo" : "easyscreenshotkit", `The ${demo ? "demo's" : "screenshots'"} folder by default, ${cut(path.join(over, kitName))}, is ${most + 1} bytes as a whole path, and ${writes(demo)} with --out`);
      }
      // A demo's steps file and background picture, and a manifest file,
      // from a folder of 3990 bytes: 4095 and 4096 bytes as whole paths.
      const files = folder(3990, fill);
      const file = (k, end) => word(k, fill, end);
      taken(files, ["demo", "--steps", file(104, ".yaml")], { command: "demo", steps: file(104, ".yaml") }, /no such file/);
      refused(files, ["demo", "--steps", file(105, ".yaml")], { command: "demo", steps: file(105, ".yaml") }, "easyscreenshotkit demo", past("--steps", file(105, ".yaml"), path.join(files, file(105, ".yaml")), "a steps file"));
      taken(files, ["demo", "acme.com", "--background", file(104, ".png")], { command: "demo", url: "acme.com", background: file(104, ".png") }, /no such picture file/);
      refused(files, ["demo", "acme.com", "--background", file(105, ".png")], { command: "demo", url: "acme.com", background: file(105, ".png") }, "easyscreenshotkit demo", past("--background", file(105, ".png"), path.join(files, file(105, ".png")), "a picture file"));
      taken(files, ["--pwa-check", file(104, ".json")], { "pwa-check": file(104, ".json") }, /there is no such file/);
      refused(files, ["--pwa-check", file(105, ".json")], { "pwa-check": file(105, ".json") }, "easyscreenshotkit", past("--pwa-check", file(105, ".json"), path.join(files, file(105, ".json")), "a manifest file"));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The work, past build() and the run's judging of the paths it takes, as a
// program that calls the kit's modules reaches it: a path the system
// refuses as too long, whole past 4095 bytes or with a name past 255, is
// said so in the kit's words, where a background was "no such picture
// file", a steps file was Node's words, "ENAMETOOLONG: name too long, open
// '...'", and a manifest file "ENAMETOOLONG." alone.
test("the work says a path the system refuses as too long is too long, in the kit's words", async () => {
  const { cut } = require("../skills/easyscreenshotkit/scripts/lib/params");
  const { backdropOf } = require("../skills/easyscreenshotkit/scripts/lib/compose");
  const { readSteps } = require("../skills/easyscreenshotkit/scripts/lib/steps");
  const { checkManifest } = require("../skills/easyscreenshotkit/scripts/lib/pwa");
  const said = "its path, or a name in it, is longer than the system takes";
  // A whole path of 4096 bytes, and a name of 256 in a folder that is there.
  const paths = (end) => [exact(OUT, 4096, "é", `a${end}`), path.join(path.resolve(os.tmpdir()), "é".repeat(128) + end)];
  for (const file of paths(".png")) assert.throws(() => backdropOf(file), { message: `--background: ${cut(file)}: ${said}` });
  for (const file of paths(".yaml")) assert.throws(() => readSteps(file), { message: `could not read ${file}: ${said}` });
  for (const file of paths(".json")) await assert.rejects(checkManifest({ file }), { message: `Could not read ${file}: ${said}.` });
});

// The room a folder to save in leaves is the longest path a run makes in
// it, from the code (see ROOM in lib/options.js): its part folder, with a
// pid of 10 digits, and in it an earlier run's picture under earlier/, of
// the longest name the screenshots give one, or a demo's
// frames/compose.html. A picture's name is its page's number, up to 4
// digits, its slug, whose longest slugOf() gives here, 93 characters, with
// -<k> for a slug taken, its size, mobile-full the longest, and -dark.
test("the room the folder a run saves in leaves is the longest path the run makes in it, counted from the code", () => {
  const { slugOf, PICTURE_NAME_MOST } = require("../skills/easyscreenshotkit/scripts/lib/shots");
  const { ROOM, OUT_MOST } = require("../skills/easyscreenshotkit/scripts/lib/options");
  const words = "abcdefghij-".repeat(10);
  const longest = [`https://acme.com/${words}/${words}.html#/${words}/фикус`, `https://acme.com/${"z".repeat(300)}#/${"q".repeat(300)}/植物`].map((url) => slugOf(url, "https://acme.com/"));
  assert.deepEqual(longest.map((slug) => slug.length), [93, 93]);
  assert.ok(longest.every((slug) => /^[a-z0-9-]+$/.test(slug)));
  assert.equal(PICTURE_NAME_MOST, `1012-${longest[0]}-1012-mobile-full-dark.png`.length);
  const part = ".easyscreenshotkit-part-4294967295-0123abcd";
  assert.deepEqual(ROOM, { screenshots: `/${part}/earlier/`.length + PICTURE_NAME_MOST, demo: `/${part}/frames/compose.html`.length });
  assert.deepEqual(OUT_MOST, { screenshots: 3918, demo: 4031 });
});
