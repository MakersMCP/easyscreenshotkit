"use strict";

// The browser and ffmpeg a run starts, found as lib/program.js finds a
// program: in PATH's absolute folders only, and started by the whole path
// found. A program of that name put in the folder the run starts in, which
// "." and an empty entry of PATH stand for, and which Windows looks in
// first (test/program.test.js), never runs; a CHROME_PATH or FFMPEG_PATH
// that is a relative path is refused in the kit's words, as the folder a
// program starts in would read it, and nothing at it runs; and a bare name
// in either is looked up in PATH's absolute folders, past one put in the
// folder the run starts in. The programs here are shell scripts that note
// each start in a log, and the ffmpeg among them answers its version.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");

const LIB = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
const CLI = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
const skip = process.platform === "win32" && "the programs here are shell scripts";

const root = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "esk-programs-"));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let made = 0;

// A folder of its own for a test: the folder the run starts in, `start`, a
// folder of PATH given by its whole path, `bin`, and the log every program
// notes its start in.
function place() {
  const dir = path.join(root, String(made++));
  const start = path.join(dir, "start");
  const bin = path.join(dir, "bin");
  fs.mkdirSync(start, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  const log = path.join(dir, "ran.log");
  const ran = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []);
  return { dir, start, bin, log, ran };
}

// A program `name` in `folder` that notes its whole path in `log` as it
// starts; one named like ffmpeg answers -version as ffmpeg does.
function program(folder, name, log) {
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, name);
  const answer = /ffmpeg/.test(name) ? 'case " $* " in *" -version "*) echo "ffmpeg version 0-test";; esac\n' : "";
  fs.writeFileSync(file, `#!/bin/sh\necho "${file}" >> '${log}'\n${answer}exit 0\n`, { mode: 0o755 });
  return file;
}

// What the run finds for its browser and its ffmpeg, from the folder
// `start` with the environment `env`: the browser's path (findChrome),
// what keeps it from being one (browserProblem), and the ffmpeg a demo asks
// its version (ffmpegReady), or what that said.
function looked(start, env) {
  // The stand-ins are the programs here: the file needs no browser or ffmpeg
  // of the machine's (test/cli.test.js runs each file that looks for one).
  const steps = `const { findChrome: browserFound, browserProblem } = require(${JSON.stringify(path.join(LIB, "chrome.js"))});
const { ffmpegReady } = require(${JSON.stringify(path.join(LIB, "ffmpeg.js"))});
(async () => {
  const out = { chrome: browserFound(), problem: browserProblem() };
  try {
    out.ffmpeg = await ffmpegReady();
  } catch (err) {
    out.refused = err.message;
  }
  process.stdout.write(JSON.stringify(out));
})();`;
  const r = spawnSync(process.execPath, ["-e", steps], { cwd: start, env, encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

// The entries of PATH that stand for the folder the run starts in, or a
// folder in it: ".", an empty one and a relative one.
const LEADS = [".", "", "sub"];

test("a browser or an ffmpeg put in the folder the run starts in never runs, under a PATH whose first entry is ., empty or relative: the ones in PATH's absolute folders are found and started", { skip }, () => {
  for (const lead of LEADS) {
    const at = place();
    for (const name of ["google-chrome", "ffmpeg"]) for (const folder of [at.start, path.join(at.start, "sub")]) program(folder, name, at.log);
    const chrome = program(at.bin, "google-chrome", at.log);
    const ffmpeg = program(at.bin, "ffmpeg", at.log);
    const PATH = `${lead}${path.delimiter}${at.bin}`;
    const found = looked(at.start, { PATH, HOME: at.dir });
    assert.deepEqual([found.chrome, found.problem, found.ffmpeg], [chrome, "", ffmpeg], PATH);
    // ffmpeg was asked its version by its whole path; the ones put in the
    // folder the run starts in never ran.
    assert.deepEqual(at.ran(), [ffmpeg], PATH);
  }
});

test("a run under a PATH that starts with . starts the browser and ffmpeg by the whole paths in PATH's absolute folders, never the ones put in the folder it starts in", { skip }, () => {
  const at = place();
  for (const name of ["google-chrome", "ffmpeg"]) program(at.start, name, at.log);
  const chrome = program(at.bin, "google-chrome", at.log);
  const ffmpeg = program(at.bin, "ffmpeg", at.log);
  const tmp = path.join(at.dir, "t");
  fs.mkdirSync(tmp);
  const env = { PATH: `.${path.delimiter}${at.bin}`, HOME: at.dir, TMPDIR: tmp };
  // The screenshots start the browser, which here ends at once; a demo asks
  // ffmpeg its version and its encoders, of which it lists none.
  const shots = spawnSync(process.execPath, [CLI, "http://127.0.0.1:9/", "--pages", "1", "--out", path.join(at.dir, "shots")], { cwd: at.start, env, encoding: "utf8", timeout: 120_000 });
  assert.match(shots.stderr, /^easyscreenshotkit: google-chrome did not start/, shots.stderr);
  const demo = spawnSync(process.execPath, [CLI, "demo", "http://127.0.0.1:9/", "--out", path.join(at.dir, "demo")], { cwd: at.start, env, encoding: "utf8", timeout: 120_000 });
  assert.match(demo.stderr, /has no H\.264 encoder/, demo.stderr);
  const ran = at.ran();
  assert.ok(ran.includes(chrome) && ran.includes(ffmpeg), ran.join(" "));
  assert.deepEqual(ran.filter((file) => file !== chrome && file !== ffmpeg), [], "nothing else ran");
});

test("a relative path in CHROME_PATH or FFMPEG_PATH is refused in the kit's words, as the folder a program starts in would read it, and nothing at it runs", { skip }, () => {
  const at = place();
  for (const relative of [path.join("bin", "chrome"), `.${path.sep}chrome`, path.join("..", "start", "bin", "chrome")]) {
    const ffmpeg = relative.replace(/chrome$/, "ffmpeg");
    program(path.join(at.start, "bin"), "chrome", at.log);
    program(path.join(at.start, "bin"), "ffmpeg", at.log);
    program(at.start, "chrome", at.log);
    program(at.start, "ffmpeg", at.log);
    const found = looked(at.start, { PATH: at.bin, HOME: at.dir, CHROME_PATH: relative, FFMPEG_PATH: ffmpeg });
    const why = "a path from no folder in particular, as the folder a program starts in would read it: give its whole path, or a name on PATH";
    assert.equal(found.chrome, "", relative);
    assert.equal(found.problem, `No Chrome, Chromium, Edge or Brave found: CHROME_PATH is ${relative}, ${why}. Point CHROME_PATH at the program of a browser that runs, or unset it to use one installed on this machine.`);
    assert.equal(found.refused, `The demo needs ffmpeg, and FFMPEG_PATH is ${ffmpeg}, ${why}. Point FFMPEG_PATH at an ffmpeg that runs, or unset it to use the one on PATH.`);
  }
  assert.deepEqual(at.ran(), [], "nothing ran");
});

test("a bare name in CHROME_PATH or FFMPEG_PATH is looked up in PATH's absolute folders, past one by that name put in the folder the run starts in", { skip }, () => {
  for (const lead of LEADS) {
    const at = place();
    for (const name of ["kit-chrome", "kit-ffmpeg"]) for (const folder of [at.start, path.join(at.start, "sub")]) program(folder, name, at.log);
    const chrome = program(at.bin, "kit-chrome", at.log);
    const ffmpeg = program(at.bin, "kit-ffmpeg", at.log);
    const PATH = `${lead}${path.delimiter}${at.bin}`;
    const found = looked(at.start, { PATH, HOME: at.dir, CHROME_PATH: "kit-chrome", FFMPEG_PATH: "kit-ffmpeg" });
    assert.deepEqual([found.chrome, found.problem, found.ffmpeg], [chrome, "", ffmpeg], PATH);
    assert.deepEqual(at.ran(), [ffmpeg], PATH);
  }
});

// The ffmpeg.exe that Chocolatey puts on PATH only starts the real one, which
// wrote on where Windows ended the first alone. Here both are Node.js, the
// second writing to a file for as long as it runs, and off Windows a script
// plays the taskkill that ends the two, by the numbers the second one wrote
// down before it wrote anything else.
test("on Windows an ffmpeg that only starts another is ended with that one, as the run is stopped, as it takes too long and as a video is given up, and one that has ended is left alone", { timeout: 120_000 }, async (t) => {
  const { run, startVideo, killChildren } = require(path.join(LIB, "ffmpeg.js"));
  const at = place();
  const [first, pids, stopped, late, given] = ["first.js", "pids", "stopped", "late", "given"].map((name) => path.join(at.dir, name));
  const second = `const fs = require("node:fs"); fs.writeFileSync(${JSON.stringify(pids)}, process.ppid + " " + process.pid); setInterval(() => fs.appendFileSync(process.argv[1], "."), 50); setTimeout(() => process.exit(), 30_000);`;
  fs.writeFileSync(first, `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(second)}, process.argv[2]], { stdio: "ignore" }).on("exit", () => process.exit());\n`);
  if (!skip) {
    fs.writeFileSync(path.join(at.bin, "taskkill.exe"), `#!/bin/sh\necho "$*" >> '${at.log}'\nkill -9 $(cat '${pids}')\n`, { mode: 0o755 });
    const system = Object.getOwnPropertyDescriptor(process, "platform");
    const { PATH } = process.env;
    t.after(() => {
      Object.defineProperty(process, "platform", system);
      process.env.PATH = PATH;
    });
    Object.defineProperty(process, "platform", { ...system, value: "win32" });
    process.env.PATH = `${at.bin}${path.delimiter}${PATH}`;
  }
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const size = (file) => (fs.existsSync(file) ? fs.statSync(file).size : 0);
  const writes = async (file) => {
    while (!size(file)) await wait(50);
  };
  // The second one wrote, and does no more.
  const stands = async (file) => {
    await wait(500);
    const was = size(file);
    await wait(1_000);
    assert.deepEqual([was > 0, size(file)], [true, was], path.basename(file));
  };
  const going = run(process.execPath, [first, stopped]);
  await writes(stopped);
  assert.equal(killChildren(), 1);
  await going;
  await stands(stopped);
  // The time it may take is over once the second one writes, however slow the
  // machine is.
  const { setTimeout: later } = globalThis;
  let over;
  globalThis.setTimeout = (done) => void (over = done);
  const long = run(process.execPath, [first, late]);
  globalThis.setTimeout = later;
  await writes(late);
  over();
  assert.equal((await long).late, true);
  await stands(late);
  if (skip) return;
  const ffmpeg = path.join(at.dir, "ffmpeg");
  fs.writeFileSync(ffmpeg, `#!/bin/sh\nexec '${process.execPath}' '${first}' '${given}'\n`, { mode: 0o755 });
  const video = startVideo(ffmpeg, path.join(at.dir, "demo.mp4"), { fps: 30, encoder: { args: [] } });
  await writes(given);
  video.kill();
  await assert.rejects(video.end(), /^Error: ffmpeg could not write demo\.mp4/);
  await stands(given);
  assert.equal(at.ran().length, 3, at.ran().join("\n"));
  video.kill();
  assert.equal(at.ran().length, 3, "asked of one that has ended");
  for (const asked of at.ran()) assert.match(asked, /^\/pid \d+ \/T \/F$/);
  // Where taskkill fails, and with none on PATH, the program itself is ended.
  const { forgetPrograms } = require(path.join(LIB, "program.js"));
  fs.writeFileSync(path.join(at.bin, "taskkill.exe"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  for (const PATH of [process.env.PATH, at.start]) {
    process.env.PATH = PATH;
    forgetPrograms();
    const alone = run(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"]);
    killChildren();
    assert.equal((await alone).signal, "SIGKILL");
  }
});

// What a program that did not start is, is read from the file itself, and by
// then a named pipe can have the name a look found a file at: opened to be read
// as a file is, one that nothing writes to holds the run for good, with no
// signal's handler run. In a process of its own, as this one would be held too.
test("a named pipe that comes at a program's name holds no run that asks what the program is", { skip, timeout: 30_000 }, () => {
  const { dir } = place();
  const pipe = path.join(dir, "ffmpeg");
  assert.equal(spawnSync("mkfifo", [pipe]).status, 0);
  const script = 'process.stdout.write(JSON.stringify(require(process.argv[1]).kindOf(process.argv[2])))';
  const asked = spawnSync(process.execPath, ["-e", script, path.join(LIB, "programs.js"), pipe], { encoding: "utf8", timeout: 10_000, killSignal: "SIGKILL" });
  assert.deepEqual([asked.signal, asked.status, asked.stdout], [null, 0, "{}"], asked.stderr);
});
