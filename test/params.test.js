"use strict";

// The options as one JSON object (--params -, --params-once <file>, --params
// <file>), and the proofs of the owner's rule of 2026-11-23: no value from
// outside on any command line. The hostile values are those of I8 in the
// injection plan; I9's canary is in canary.test.js. A run the options let
// through stops here before any work, with made.js, which writes down what
// the run would have run its command's work with, or at a browser or an
// ffmpeg it cannot find (CHROME_PATH and FFMPEG_PATH name nothing).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { ownMs, plainPass } = require("./fixtures/plain-pass");

const CLI = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
const PARAMS = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/params.js");
const FIXTURES = path.join(__dirname, "fixtures");
const MADE = path.join(FIXTURES, "made.js");

const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "esk-params-"));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const NO_CHROME = path.join(dir, "no-chrome");
const NO_FFMPEG = path.join(dir, "no-ffmpeg");
const env = { ...process.env, CHROME_PATH: NO_CHROME, FFMPEG_PATH: NO_FFMPEG };
delete env.MAKERSMCP_REFUSE_ADDRESSES;
const HOW = 'give the parameters as one JSON object, like {"url": "https://acme.com", "out": "screenshots/acme"}';
const MADE_SAID = "made: the test stops the run before any work";

const first = (text) => String(text).split("\n")[0];
const write = (name, value) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
};
// A file of parameters as the kit's words name it: its path cut after 100
// characters, as lib/params.js cuts it, which a long TMPDIR makes a test's
// paths reach.
const asNamed = (file) => require(PARAMS).cut(file);

// The kit as a program, in the test's folder, with no browser or ffmpeg it
// could start: each preload is loaded before it.
function kit(argv, { input, env: more = {}, preload = [], cwd = dir, node = [] } = {}) {
  return spawnSync(process.execPath, [...node, ...preload.flatMap((p) => ["--require", p]), CLI, ...argv], { cwd, encoding: "utf8", timeout: 300000, killSignal: "SIGKILL", input, env: { ...env, ...more } });
}
const runParams = (object, options = {}) => kit(["--params", "-"], { ...options, input: typeof object === "string" ? object : JSON.stringify(object) });

// What the run would have run its work with, as made.js writes it down, and
// the run as it ended: call null where it ended before.
let madeRuns = 0;
function made(argv, options = {}) {
  const log = path.join(dir, `made-${++madeRuns}.json`);
  const r = kit(argv, { ...options, preload: [MADE, ...(options.preload || [])], env: { ...(options.env || {}), MADE_LOG: log } });
  return { ...r, call: fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8")) : null };
}
const madeParams = (object, options = {}) => made(["--params", "-"], { ...options, input: typeof object === "string" ? object : JSON.stringify(object) });

// The kit run without waiting.
function runAsync(argv, { input, env: more = {}, cwd = dir, preload = [] } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...preload.flatMap((p) => ["--require", p]), CLI, ...argv], { cwd, env: { ...env, ...more }, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status, signal) => resolve({ status, signal, stdout, stderr }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

test("the parameters in each of the three spellings run as the same flags do, for the screenshots, a demo and the check: --params - from stdin, --params-once from a file it removes, --params from a file it keeps, each also as --name=value, and the objects makersmcp 0.2.9 writes", () => {
  const flags = made(["https://acme.com/pricing", "--out", "shots/acme", "--pages", "3", "--page", "/a", "--page=/b", "--sizes", "desktop,iphone", "--theme", "Dark", "--lang", "pt-BR", "--hide", ".x", "--hide=#y", "--reduced-motion", "--no-clean", "--pwa", "--timeout", "120"]);
  assert.equal(flags.status, 1, flags.stderr);
  assert.equal(flags.stderr, `easyscreenshotkit: ${MADE_SAID}\n`);
  const want = { work: "takeShots", first: "https://acme.com/pricing", dir: "shots/acme", pages: 3, extra: ["/a", "/b"], theme: "dark", lang: "pt-BR", hide: [".x", "#y"], reducedMotion: true, clean: false, timeLimit: 120000, sizes: "desktop,iphone", pwa: true };
  assert.deepEqual(flags.call, want);
  const object = { url: "https://acme.com/pricing", out: "shots/acme", pages: 3, page: ["/a", "/b"], sizes: ["desktop", "iphone"], theme: "Dark", lang: "pt-BR", hide: [".x", "#y"], "reduced-motion": true, "no-clean": true, pwa: true, timeout: 120 };
  // One line and a line feed, as makersmcp writes it.
  for (const argv of [["--params", "-"], ["--params=-"]]) {
    const r = made(argv, { input: `${JSON.stringify(object)}\n` });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stderr, `easyscreenshotkit: ${MADE_SAID}\n`);
    assert.deepEqual(r.call, want);
  }
  for (const spelling of ["--params-once", "--params"]) {
    for (const eq of [false, true]) {
      // A file an editor saved with a byte order mark is read as well.
      const file = write(`spelled${spelling}-${eq}.json`, `\u{feff}${JSON.stringify(object, null, 2)}\n`);
      const r = made(eq ? [`${spelling}=${file}`] : [spelling, file]);
      assert.equal(r.status, 1, r.stderr);
      assert.deepEqual(r.call, want);
      assert.equal(r.stderr, `easyscreenshotkit: ${MADE_SAID}${spelling === "--params-once" ? `, and ${asNamed(file)} was removed` : ""}\n`);
      assert.equal(fs.existsSync(file), spelling === "--params", `${spelling} ${eq}`);
    }
  }
  // A name without a folder is read from the folder the run is in.
  write("relative.json", object);
  const rel = made(["--params-once", "relative.json"]);
  assert.deepEqual(rel.call, want);
  assert.ok(!fs.existsSync(path.join(dir, "relative.json")));
  // A demo, and the check, the same way.
  for (const [argv, given, work] of [
    [["demo", "https://acme.com/", "--steps", "demo.yaml", "--zoom", "2", "--background", "#111,#333", "--no-frame", "--fps", "60", "--theme", "dark", "--no-gif", "--out", "d", "--timeout", "600"], { command: "demo", url: "https://acme.com/", steps: "demo.yaml", zoom: 2, background: "#111,#333", "no-frame": true, fps: 60, theme: "dark", "no-gif": true, out: "d", timeout: 600 }, "makeDemo"],
    [["demo", "--steps", "demo.yaml"], { command: "demo", steps: "demo.yaml" }, "makeDemo"],
    [["demo", "acme.com", "--pages", "2", "--page", "/pricing", "--no-zoom", "--lang", "tr", "--hide", ".x"], { command: "demo", url: "acme.com", pages: 2, page: "/pricing", "no-zoom": true, lang: "tr", hide: ".x" }, "makeDemo"],
    [["--pwa-check", "public/manifest.json", "--timeout", "60", "--json"], { "pwa-check": "public/manifest.json", timeout: 60, json: true }, "checkManifest"],
  ]) {
    const f = made(argv);
    const p = madeParams(given);
    assert.equal(f.status, 1, f.stderr);
    assert.equal(p.status, 1, p.stderr);
    assert.equal(f.call.work, work);
    assert.deepEqual(p.call, f.call, argv.join(" "));
    assert.equal(p.stderr, f.stderr);
  }
  // The numbers as text, as makersmcp 0.2.8 writes every value, and as
  // JSON numbers, as 0.2.9 writes them: each read as the flag reads its
  // value, as Number() does, so 0x40 is 64 and " 60 " is 60.
  for (const [timeout, seconds] of [["240", 240], [240, 240], ["0x40", 64], [" 60 ", 60], ["30.5", 30.5], ["1e2", 100], [1e2, 100], [600, 600]]) {
    const r = madeParams({ url: "acme.com", timeout });
    assert.equal(r.call.timeLimit, seconds * 1000, JSON.stringify(timeout));
    const flag = made(["acme.com", "--timeout", String(timeout)]);
    assert.equal(flag.call.timeLimit, seconds * 1000, JSON.stringify(timeout));
  }
  for (const [zoom, fps] of [[1.5, 30], ["2.5", "24"], [1, 60]]) {
    const r = madeParams({ command: "demo", url: "acme.com", zoom, fps });
    assert.deepEqual([r.call.zoom, r.call.fps], [Number(zoom), Number(fps)]);
  }
  // What makersmcp 0.2.9 writes on stdin for take_screenshots,
  // record_demo_video and check_pwa_screenshots: each runs as the flags it
  // passed did.
  const shots = path.join(dir, "easyscreenshotkit-linear.app");
  const mm = madeParams({ url: "https://linear.app", pages: 5, page: ["/pricing", "/app/#/plants"], sizes: "desktop,mobile,full", theme: "both", lang: "de", hide: [".promo"], "reduced-motion": true, "no-clean": true, pwa: true, timeout: 300, out: shots });
  assert.deepEqual(mm.call, made(["https://linear.app", "--pages", "5", "--page", "/pricing", "--page", "/app/#/plants", "--sizes", "desktop,mobile,full", "--theme", "both", "--lang", "de", "--hide", ".promo", "--reduced-motion", "--no-clean", "--pwa", "--timeout", "300", "--out", shots]).call);
  const steps = path.join(dir, "demo.yaml");
  const recorded = madeParams({ command: "demo", url: "https://linear.app", steps, zoom: 1.5, background: "#0f172a", "no-frame": true, fps: 30, theme: "light", "no-gif": true, timeout: 900, out: path.join(dir, "easyscreenshotkit-demo-linear.app") });
  assert.deepEqual(recorded.call, made(["demo", "https://linear.app", "--steps", steps, "--zoom", "1.5", "--background", "#0f172a", "--no-frame", "--fps", "30", "--theme", "light", "--no-gif", "--timeout", "900", "--out", path.join(dir, "easyscreenshotkit-demo-linear.app")]).call);
  const manifest = write("app.webmanifest", { name: "Acme" });
  const checked = madeParams({ "pwa-check": manifest });
  assert.deepEqual(checked.call, { work: "checkManifest", first: { file: manifest }, timeLimit: 300000 });
  // A switch given false is not given.
  assert.deepEqual(madeParams({ url: "acme.com", pwa: false, "no-clean": false, "reduced-motion": false, json: false }).call, made(["acme.com"]).call);
  // A repeat given as one text is one value of it.
  assert.deepEqual(madeParams({ url: "acme.com", page: "/pricing", hide: ".x" }).call, made(["acme.com", "--page", "/pricing", "--hide", ".x"]).call);
});

test("with any of the three spellings nothing else stands on the command line: what else was given is named, the run exits with 2 before it reads them, and a --params-once file is left as it was", () => {
  const file = write("beside.json", { url: "acme.com" });
  for (const [argv, flag, named] of [
    [["--params", "-", "acme.com"], "--params", '"acme.com" was given'],
    [["acme.com", "--params-once", file], "--params-once", '"acme.com" was given'],
    [["demo", "--params", "-"], "--params", '"demo" was given'],
    [["--params", file, "--json"], "--params", '"--json" was given'],
    [["--params=-", "--pwa"], "--params", '"--pwa" was given'],
    [["--out", "x", `--params-once=${file}`], "--params-once", '"--out" and "x" were given'],
    [["a", "b", "c", "d", "e", "f", "g", "h", "--params", "-"], "--params", '"a", "b", "c", "d", "e", "f" and 2 more were given'],
  ]) {
    const r = kit(argv, { input: "{}" });
    assert.equal(r.status, 2, r.stderr);
    const left = flag === "--params-once" ? `, and ${asNamed(file)} was left as it was` : "";
    assert.equal(r.stderr, `easyscreenshotkit: ${flag} takes nothing else on the command line, and ${named} with it: put every option in the parameters${left}\n`);
  }
  assert.ok(fs.existsSync(file));
  for (const [argv, said] of [
    [["--params"], "--params needs a value: the file that holds the parameters, or \"-\" to read them from stdin"],
    [["--params", "--json"], "--params needs a value: the file that holds the parameters, or \"-\" to read them from stdin"],
    [["--params-once"], "--params-once needs a value: a file that holds the parameters"],
    [["--params-once="], "--params-once needs a value: a file that holds the parameters"],
    [["--params-once", "-"], "--params-once takes a file, which it removes once it takes the parameters; --params - reads the parameters from stdin"],
  ]) {
    const r = kit(argv, { input: "{}" });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easyscreenshotkit: ${said}\n`);
  }
  // As an option's value, a spelling is that value.
  const value = made(["acme.com", "--out=--params", "--hide", "--params-x"]);
  assert.equal(value.status, 2, value.stderr);
  assert.equal(first(value.stderr), "easyscreenshotkit: --hide needs a value");
  const out = made(["acme.com", "--out=--params"]);
  assert.equal(out.status, 1, out.stderr);
  assert.equal(out.call.dir, "--params");
});

// Runs a program in a terminal of its own and gives what it printed there.
const PTY = `
import os, pty, sys
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[1], sys.argv[1:])
out = b""
while True:
    try:
        chunk = os.read(fd, 65536)
    except OSError:
        break
    if not chunk:
        break
    out += chunk
_, status = os.waitpid(pid, 0)
sys.stdout.write(out.decode("utf8", "replace"))
sys.exit(status >> 8)
`;

test("--params - is refused with exit 2 past 64 MiB on stdin, when stdin has not ended in its time, 120 s, as the kit waits for no input without end, and when stdin is a terminal", async (t) => {
  // 64 MiB is taken, a byte more is not.
  const object = Buffer.from(JSON.stringify({ url: "acme.com" }));
  const full = Buffer.alloc(64 * 1048576, 0x20);
  object.copy(full, 0);
  const at = made(["--params", "-"], { input: full });
  assert.equal(at.status, 1, at.stderr);
  assert.equal(at.call.first, "acme.com");
  const over = kit(["--params", "-"], { input: Buffer.concat([full, Buffer.from(" ")]) });
  assert.equal(over.status, 2, over.stderr);
  assert.equal(over.stderr, "easyscreenshotkit: --params - read more than 64 MiB on stdin, more than any parameters may hold\n");
  // stdin that held nothing, as from a program that wrote no parameters:
  // said as such. A closed stdin reads as an empty one, as Node gives it
  // /dev/null.
  for (const [input, said] of [["", "nothing"], [" \n\t\r\n", "nothing but white space"], ["\u{feff}\n", "nothing but white space"]]) {
    const r = kit(["--params", "-"], { input });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easyscreenshotkit: --params - read ${said} on stdin: ${HOW}\n`);
  }
  for (const redirect of ["</dev/null", "0<&-"]) {
    if (process.platform === "win32") break;
    const r = spawnSync("sh", ["-c", `exec "$0" "$1" --params - ${redirect}`, process.execPath, CLI], { cwd: dir, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL", env });
    assert.equal(r.status, 2, `${redirect}: ${r.stderr}`);
    assert.equal(r.stderr, `easyscreenshotkit: --params - read nothing on stdin: ${HOW}\n`, redirect);
  }
  // A pipe that stays open, with part of an object in it: refused once the
  // wait ends, set here to 0.4 s, where the kit gives it 120 s.
  const child = spawn(process.execPath, ["--require", path.join(FIXTURES, "params-wait.js"), CLI, "--params", "-"], { cwd: dir, env: { ...env, PARAMS_WAIT: "400" }, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.on("error", () => {});
  child.stdin.write('{"url": "acme.com"');
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  // Killed after 120 s, a bound no machine nears, so a kit that waits
  // without end fails the test.
  const bound = setTimeout(() => child.kill("SIGKILL"), 120000);
  const code = await new Promise((resolve) => child.on("close", (c) => resolve(c)));
  clearTimeout(bound);
  child.stdin.destroy();
  assert.equal(code, 2, stderr);
  assert.equal(stderr, "easyscreenshotkit: --params - read no end of stdin in 0.4 s, and easyscreenshotkit waits for no input without end: write the parameters and close stdin\n");
  // The bounds the kit itself holds, read from its module.
  assert.deepEqual(require(PARAMS).LIMITS, { bytes: 64 * 1048576, wait: 120000 });
  // A terminal: refused at once, as no program writes parameters to one.
  if (spawnSync("python3", ["-c", "import pty"]).status !== 0) {
    t.diagnostic("no python3 with its pty module here: the terminal is not tried");
    return;
  }
  const tty = spawnSync("python3", ["-c", PTY, process.execPath, CLI, "--params", "-"], { cwd: dir, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL", env });
  assert.equal(tty.status, 2, tty.stdout);
  assert.match(tty.stdout, /easyscreenshotkit: --params - reads the parameters from stdin, and stdin is a terminal here: pipe them in, or give them in a file with --params-once or --params\r?\n/);
});

test("--params-once and --params read only a regular file of the user who runs the kit, opened without following a link and without waiting: a link, a folder, a named pipe, a file past 64 MiB, a missing one and another user's are refused with exit 2 before any read, and left as they were, as a refusal of --params-once says", (t) => {
  const good = write("good.json", { url: "acme.com" });
  const link = path.join(dir, "params-link.json");
  fs.symlinkSync(good, link);
  const folder = path.join(dir, "params-folder");
  fs.mkdirSync(folder);
  const fifo = path.join(dir, "params-fifo");
  assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
  const big = path.join(dir, "params-big.json");
  fs.closeSync(fs.openSync(big, "w"));
  fs.truncateSync(big, 64 * 1048576 + 1);
  for (const flag of ["--params-once", "--params"]) {
    for (const [file, said] of [
      [link, "is a link: give the file itself, which a link could lead away from"],
      [folder, "is a folder, not a file"],
      [fifo, "is a named pipe, not a file"],
      [big, `holds ${64 * 1048576 + 1} bytes, more than the 64 MiB any parameters may hold`],
    ]) {
      const r = kit([flag, file]);
      assert.equal(r.signal, null, `${flag} ${file}: held`);
      assert.equal(r.status, 2, `${flag} ${file}: ${r.stderr}`);
      assert.equal(r.stderr, `easyscreenshotkit: ${flag} ${asNamed(file)} ${said}${flag === "--params-once" ? `, and ${asNamed(file)} was left as it was` : ""}\n`);
    }
    // A file that is not there, or that no name of a path can give, as one
    // under a file or one of a name too long: nothing to leave or remove.
    for (const [file, said] of [[path.join(dir, "no-params.json"), "no such file"], [path.join(good, "params.json"), "no such file"], ["p".repeat(5000), "its path or a name in it is too long"]]) {
      const r = kit([flag, file]);
      assert.equal(r.status, 2, r.stderr);
      assert.equal(r.stderr, `easyscreenshotkit: Cannot read ${asNamed(file)}: ${said}\n`);
    }
  }
  for (const f of [link, good, folder, fifo, big]) assert.ok(fs.lstatSync(f), f);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  fs.rmSync(big);
  if (typeof process.getuid !== "function") {
    t.diagnostic("no owner of a file to tell on this system: not tried, as the README says");
    return;
  }
  // A file of the user's own, read by a kit that runs as another user, as a
  // preload makes it: refused on every machine, as root too.
  const other = write("other-user.js", "process.getuid = () => Number(process.env.OTHER_UID);\n");
  for (const flag of ["--params-once", "--params"]) {
    const mine = write("mine.json", { url: "acme.com" });
    const r = kit([flag, mine], { preload: [other], env: { OTHER_UID: String(process.getuid() + 1) } });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easyscreenshotkit: ${flag} ${asNamed(mine)} belongs to another user: easyscreenshotkit reads parameters only from a file of the user it runs as${flag === "--params-once" ? `, and ${asNamed(mine)} was left as it was` : ""}\n`);
    assert.ok(fs.existsSync(mine));
  }
  // And a file of another user of this machine, where it has one this user
  // may read.
  const theirs = ["/etc/hostname", "/etc/hosts", "/etc/passwd"].find((f) => {
    try {
      const s = fs.lstatSync(f);
      return s.isFile() && s.uid !== process.getuid();
    } catch {
      return false;
    }
  });
  if (!theirs) {
    t.diagnostic("no file of another user here: that case is not tried");
    return;
  }
  for (const flag of ["--params-once", "--params"]) {
    const r = kit([flag, theirs]);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easyscreenshotkit: ${flag} ${asNamed(theirs)} belongs to another user: easyscreenshotkit reads parameters only from a file of the user it runs as${flag === "--params-once" ? `, and ${asNamed(theirs)} was left as it was` : ""}\n`);
  }
  assert.ok(fs.existsSync(theirs));
});

test("a --params-once file that cannot be removed refuses the run with exit 2 before any work, and one swapped for another while it is opened, or between the read and the removal, is not read or not removed: the file there is left as it was, and the refusal says so", (t) => {
  const swap = path.join(FIXTURES, "swap.js");
  for (const at of ["open", "close"]) {
    const file = write(`swap-${at}.json`, { url: "acme.com" });
    const other = write(`swap-${at}-other.json`, { url: "other.example" });
    const r = made(["--params-once", file], { preload: [swap], env: { SWAP_AT: at, SWAP_FROM: other, SWAP_TO: file } });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, at === "open" ? `easyscreenshotkit: --params-once ${asNamed(file)} changed while it was opened, so it is not read, and ${asNamed(file)} was left as it was\n` : `easyscreenshotkit: --params-once ${asNamed(file)} changed while it was read, so the run is refused, and ${asNamed(file)} was left as it was\n`);
    // What was put in its place is left as it is, and no work was done.
    assert.match(fs.readFileSync(file, "utf8"), /other\.example/);
    assert.equal(r.call, null);
  }
  // One taken away between the read and the removal: the run is refused,
  // with nothing left to say was left.
  const gone = write("swap-gone.json", { url: "acme.com" });
  const taken = made(["--params-once", gone], { preload: [swap], env: { SWAP_AT: "close", SWAP_FROM: "", SWAP_TO: gone } });
  assert.equal(taken.status, 2, taken.stderr);
  assert.equal(taken.stderr, `easyscreenshotkit: --params-once ${asNamed(gone)} was taken away while it was read, so the run is refused\n`);
  assert.equal(taken.call, null);
  // A named pipe swapped in as it is opened is not waited on, and a link
  // swapped in then is not followed.
  for (const kind of ["pipe", "link"]) {
    const file = write(`swap-${kind}.json`, { url: "acme.com" });
    const other = path.join(dir, `swap-${kind}-other`);
    if (kind === "pipe") assert.equal(spawnSync("mkfifo", [other]).status, 0);
    else fs.symlinkSync(write(`swap-${kind}-target.json`, { url: "other.example" }), other);
    const r = kit(["--params-once", file], { preload: [swap], env: { SWAP_AT: "open", SWAP_FROM: other, SWAP_TO: file } });
    assert.equal(r.signal, null, `${kind}: held`);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `${kind === "pipe" ? `easyscreenshotkit: --params-once ${asNamed(file)} changed while it was opened, so it is not read` : `easyscreenshotkit: Cannot read ${asNamed(file)}: it is a link`}, and ${asNamed(file)} was left as it was\n`);
  }
  // Where a folder's mode keeps no file from being removed (root, Windows,
  // a disk that keeps no modes), no file can be made that cannot be
  // removed: tried first in a folder of its own.
  const probe = path.join(dir, "params-probe");
  fs.mkdirSync(probe);
  fs.writeFileSync(path.join(probe, "x"), "");
  fs.chmodSync(probe, 0o555);
  let stays = true;
  try {
    fs.unlinkSync(path.join(probe, "x"));
    stays = false;
  } catch {
    // Kept, as the part below needs.
  } finally {
    fs.chmodSync(probe, 0o755);
    fs.rmSync(probe, { recursive: true, force: true });
  }
  if (!stays) {
    t.diagnostic("a folder's mode keeps no file from being removed here: the file that cannot be removed is not tried");
    return;
  }
  const kept = path.join(dir, "params-readonly");
  fs.mkdirSync(kept);
  const file = path.join(kept, "job.json");
  fs.writeFileSync(file, JSON.stringify({ url: "acme.com" }));
  fs.chmodSync(kept, 0o555);
  try {
    const r = made(["--params-once", file]);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easyscreenshotkit: --params-once ${asNamed(file)} could not be removed (permission denied), so the run is refused, and ${asNamed(file)} was left as it was: --params-once removes its file once it takes the parameters, so give one in a folder you may write to, or keep the file with --params\n`);
    assert.ok(fs.existsSync(file));
    assert.equal(r.call, null);
  } finally {
    fs.chmodSync(kept, 0o755);
  }
});

test("a refusal before any work is its one line on stderr after a run made with the parameters, in each spelling and for a spelling refused itself, and comes with the usage of the flags after a run made with flags, the demo's after demo, which a person types", () => {
  const file = (name, object = { url: "a.example", wat: 1 }) => write(name, object);
  for (const [argv, input, said] of [
    [["--params", "-"], JSON.stringify({ url: "a.example", wat: 1 }), "easyscreenshotkit: Unknown option: --wat"],
    [["--params", "-"], JSON.stringify({ command: "demo", url: "a.example", wat: 1 }), "easyscreenshotkit demo: Unknown option: --wat"],
    [["--params", "-"], JSON.stringify({ "pwa-check": "m.json", out: "x" }), "easyscreenshotkit: --out is not an option of --pwa-check, which checks a manifest and saves nothing: it takes --timeout and --json alone"],
    [["--params-once", file("usage-once.json")], "", `easyscreenshotkit: Unknown option: --wat, and ${asNamed(path.join(dir, "usage-once.json"))} was left as it was`],
    [["--params", file("usage-kept.json")], "", "easyscreenshotkit: Unknown option: --wat"],
    [["--params"], "", 'easyscreenshotkit: --params needs a value: the file that holds the parameters, or "-" to read them from stdin'],
    [["--params-once", "-"], "", "easyscreenshotkit: --params-once takes a file, which it removes once it takes the parameters; --params - reads the parameters from stdin"],
  ]) {
    const r = kit(argv, { input });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `${said}\n`, argv.join(" "));
    assert.equal(r.stdout, "");
  }
  for (const [argv, said, usage] of [[["acme.com", "--wat"], "easyscreenshotkit: Unknown option: --wat", "Usage: easyscreenshotkit <url> [options]\n"], [["--json", "acme.com", "--wat"], "easyscreenshotkit: Unknown option: --wat", "Usage: easyscreenshotkit <url> [options]\n"], [["demo", "acme.com", "--wat"], "easyscreenshotkit demo: Unknown option: --wat", "Usage: easyscreenshotkit demo <url> [options]\n"]]) {
    const r = kit(argv);
    assert.equal(r.status, 2, r.stderr);
    assert.ok(r.stderr.startsWith(`${said}\n\n${usage}`), r.stderr.slice(0, 200));
    // Asked for JSON, the refusal comes on stdout too, as for any other
    // failure, where a wrong argument printed nothing there.
    assert.equal(r.stdout, argv.includes("--json") ? `${JSON.stringify({ ok: false, error: "Unknown option: --wat" })}\n` : "");
  }
});

test("a --params-once file whose parameters the kit takes is gone before the run looks at its folder, its steps file or any program, and before it starts the first: the browser for the screenshots, ffmpeg for a demo", () => {
  const looked = path.join(FIXTURES, "looked.js");
  // A browser and an ffmpeg that end at once, which the run starts.
  const ends = write("ends-at-once", "#!/bin/sh\nexit 3\n");
  fs.chmodSync(ends, 0o755);
  const steps = write("once-steps.yaml", "url: http://127.0.0.1:9/\nsteps:\n  - visit: /\n");
  const spawns = /^\S+ (spawn|spawnSync|execFile|execFileSync|exec|execSync|fork) /;
  for (const [name, object] of [["shots", { url: "http://127.0.0.1:9/", out: path.join(dir, "once-shots") }], ["demo", { command: "demo", steps, out: path.join(dir, "once-demo") }]]) {
    const file = write(`once-${name}.json`, object);
    const log = path.join(dir, `once-${name}.log`);
    const r = kit(["--params-once", file], { preload: [looked], env: { LOOKED_WATCH: file, LOOKED_LOG: log, CHROME_PATH: ends, FFMPEG_PATH: ends } });
    assert.equal(r.status, 1, r.stderr);
    assert.ok(!fs.existsSync(file));
    const lines = fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
    assert.deepEqual(lines.filter((l) => !l.startsWith("gone ")), [], name);
    // The folder looked at, or the steps file read, and a program started.
    if (name === "shots") assert.ok(lines.some((l) => l.includes(JSON.stringify(path.join(dir, "once-shots")))), lines.join("\n"));
    else assert.ok(lines.some((l) => l.includes(JSON.stringify(steps))), lines.join("\n"));
    assert.ok(lines.some((l) => spawns.test(l) && l.includes(JSON.stringify(ends))), lines.join("\n"));
  }
  // The check: a manifest's address with its scheme is one by its form
  // alone, so the check of its form before the file goes looks at no name
  // on the disk (lib/params.js, (c)), where it asked the disk first whether
  // a file stood at the path the address also reads as, and read a file
  // there in its place; a value with no scheme names a file where one of
  // that name is there, and is looked up once the file is gone.
  const address = "http://127.0.0.1:9/app.webmanifest";
  fs.mkdirSync(path.join(dir, "http:", "127.0.0.1:9"), { recursive: true });
  fs.writeFileSync(path.join(dir, "http:", "127.0.0.1:9", "app.webmanifest"), "{}");
  // The path the address also reads as, from the run's folder.
  assert.ok(fs.existsSync(path.join(dir, address)));
  for (const value of [address, "once-missing.webmanifest"]) {
    const file = write("once-check.json", { "pwa-check": value });
    const log = path.join(dir, "once-check.log");
    fs.rmSync(log, { force: true });
    const r = kit(["--params-once", file], { preload: [looked], env: { LOOKED_WATCH: file, LOOKED_LOG: log } });
    assert.equal(r.status, 1, r.stderr);
    assert.ok(r.stderr.endsWith(`, and ${asNamed(file)} was removed.\n`), r.stderr);
    assert.ok(!fs.existsSync(file));
    const lines = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [];
    assert.deepEqual(lines.filter((l) => !l.startsWith("gone ")), [], value);
    if (value !== address) assert.ok(lines.some((l) => l.includes(JSON.stringify(value))), lines.join("\n"));
  }
  assert.deepEqual(madeParams({ "pwa-check": address }).call.first, { url: address });
  assert.deepEqual(made(["--pwa-check", address]).call.first, { url: address });
});

test("a file --params-once refuses is left as it was, byte for byte, and the refusal says so: the kit's own manifest.json and steps.json and a screenshot given there by mistake, a text that is no JSON, no object or nested too deep, a member no option has, a value out of bounds, and a value the work would refuse by its form, an address, a page or a size, with the work's words and exit code", () => {
  // A screenshot, and the files a run and a demo write, as an assistant
  // could give one of them by mistake.
  const png = write("left-shot.png", Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108020000009077", "hex").toString("latin1"));
  const manifest = write("left-manifest.json", JSON.stringify({ version: 1, tool: "easyscreenshotkit 0.1.5", url: "https://acme.com/", site: "Acme", pages: [] }, null, 2));
  const stepsJson = write("left-steps.json", JSON.stringify({ version: 1, kind: "demo", tool: "easyscreenshotkit 0.1.5", url: "https://acme.com/" }, null, 2));
  const cases = [
    [png, 2, `--params-once ${asNamed(png)} is not JSON: ${HOW}`],
    [manifest, 2, "--version is not an option of the parameters; see easyscreenshotkit --version"],
    [stepsJson, 2, "--version is not an option of the parameters; see easyscreenshotkit --version"],
    [write("left-empty.json", ""), 2, `--params-once ${asNamed(path.join(dir, "left-empty.json"))} is not JSON: ${HOW}`],
    [write("left-list.json", "[1]"), 2, `--params-once ${asNamed(path.join(dir, "left-list.json"))} holds a list, not one JSON object: ${HOW}`],
    [write("left-deep.json", `{"page": ${"[".repeat(8)}"/a"${"]".repeat(8)}}`), 2, `--params-once ${asNamed(path.join(dir, "left-deep.json"))} is nested more than 8 levels deep, deeper than any parameters go`],
    [write("left-member.json", { url: "acme.com", wat: 1 }), 2, "Unknown option: --wat"],
    [write("left-help.json", { help: true }), 2, "--help is not an option of the parameters; see easyscreenshotkit --help"],
    [write("left-pages.json", { url: "acme.com", pages: 13 }), 2, "--pages takes 1 to 12"],
    [write("left-url.json", { url: "a".repeat(9000) }), 2, `The address given is 9000 bytes, longer than the 8192 easyscreenshotkit reads: ${"a".repeat(100)}...`],
    // The form of a value the work reads first, as the work would refuse
    // it, with its words and its exit code, 1.
    [write("left-ftp.json", { url: "ftp://acme.com/" }), 1, "Not a web address: ftp://acme.com/"],
    [write("left-blank.json", { url: "  " }), 1, 'Give a website address, for example: {"url": "acme.com"}'],
    [write("left-blank-demo.json", { command: "demo", url: "  " }), 1, 'Give a website address, for example: {"command": "demo", "url": "acme.com"}'],
    [write("left-empty-demo.json", { command: "demo", url: "" }), 1, 'Give a website address, for example: {"command": "demo", "url": "acme.com"}'],
    [write("left-space.json", { url: "https://ac me.com/" }), 1, "Not a web address: https://ac me.com/"],
    [write("left-page.json", { url: "acme.com", page: ["https://other.example/"] }), 1, "--page https://other.example/ is not a page of `acme.com`"],
    [write("left-size.json", { url: "acme.com", sizes: "desktop,watch" }), 1, "Unknown size: watch. Use desktop, mobile, iphone, iphone-medium, duo-outer, duo-inner, ipad, mac, chrome, full, mobile-full or WxH, each with an optional @scale"],
    [write("left-colour.json", { command: "demo", url: "acme.com", background: "red, inherit" }), 1, "--background takes a colour, two colours for a gradient, or a picture file, not red, inherit"],
    [write("left-check.json", { "pwa-check": "ftp://acme.com/app.webmanifest" }), 1, "Not a web address: ftp://acme.com/app.webmanifest"],
  ];
  for (const [file, status, said] of cases) {
    const before = fs.readFileSync(file);
    const r = made(["--params-once", file]);
    assert.equal(r.status, status, `${file}: ${r.stderr}`);
    const name = /-demo|colour/.test(file) ? "easyscreenshotkit demo" : "easyscreenshotkit";
    assert.equal(r.stderr, `${name}: ${said}, and ${asNamed(file)} was left as it was\n`);
    assert.ok(fs.readFileSync(file).equals(before), `${file} changed`);
    assert.equal(r.call, null);
  }
  // Asked for JSON, the refusal on stdout says so too.
  const asked = write("left-json.json", { json: true, url: "acme.com", wat: 1 });
  const r = kit(["--params-once", asked]);
  assert.equal(r.status, 2, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: `Unknown option: --wat, and ${asNamed(asked)} was left as it was` });
  assert.ok(fs.existsSync(asked));
  // A value whose form the flags' run refuses at its work, with the same
  // words and exit code.
  for (const [argv, said] of [[["ftp://acme.com/"], "Not a web address: ftp://acme.com/"], [["acme.com", "--page", "https://other.example/"], "--page https://other.example/ is not a page of `acme.com`"], [["acme.com", "--sizes", "desktop,watch"], "Unknown size: watch. Use desktop, mobile, iphone, iphone-medium, duo-outer, duo-inner, ipad, mac, chrome, full, mobile-full or WxH, each with an optional @scale"]]) {
    const flags = kit([...argv, "--out", path.join(dir, "left-flags")]);
    assert.equal(flags.status, 1, flags.stderr);
    assert.equal(flags.stderr, `easyscreenshotkit: ${said}\n`);
  }
});

test("a --params-once run that fails once it took its parameters says the file was removed, on stderr and in JSON", () => {
  for (const json of [false, true]) {
    const file = write(`removed-${json}.json`, { url: "http://127.0.0.1:9/", out: path.join(dir, `removed-${json}`), json });
    const r = kit(["--params-once", file]);
    assert.equal(r.status, 1, r.stderr);
    const said = `No Chrome, Chromium, Edge or Brave found: CHROME_PATH is ${NO_CHROME}, and there is no file there. Point CHROME_PATH at the program of a browser that runs, or unset it to use one installed on this machine, and ${asNamed(file)} was removed.`;
    assert.equal(r.stderr, `easyscreenshotkit: ${said}\n`);
    assert.equal(r.stdout, json ? `${JSON.stringify({ ok: false, error: said })}\n` : "");
    assert.ok(!fs.existsSync(file));
    assert.ok(!fs.existsSync(path.join(dir, `removed-${json}`)));
  }
  // A setting of the machine's that does not parse, which stops a run
  // before any work once its parameters are taken.
  const file = write("removed-setting.json", { url: "acme.com" });
  const r = kit(["--params-once", file], { env: { MAKERSMCP_REFUSE_ADDRESSES: "10.0.0.0/33" } });
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.stderr, `easyscreenshotkit: MAKERSMCP_REFUSE_ADDRESSES takes IP addresses and CIDR ranges, separated by commas, such as 192.0.2.7,198.51.100.0/24, and "10.0.0.0/33" is neither. Correct it, or leave it empty to refuse no more addresses, and ${asNamed(file)} was removed.\n`);
});

// A --pwa-check of nothing but white space names no manifest and no site:
// the first build of 0.2.0 judged it, as any value without a scheme, once
// the --params-once file had gone, as an address, and refused it with the
// screenshots' example, "Give a website address, for example:
// easyscreenshotkit acme.com, and <file> was removed" (its verify's should
// 5). It is refused before the file goes now, with the check's example.
// Whether the check reads any other value without a scheme as a file or as
// an address is the disk's to say, where a file of that name may stand, so
// such a value is judged once the file has gone, and --help and the README
// say so.
test("a --pwa-check of nothing but white space is refused before a --params-once file goes, with the check's example, and one with no scheme is judged once the file has gone, as --help and the README say", () => {
  const blank = "--pwa-check takes the manifest's file or address, or the site's address, for example:";
  for (const value of ["   ", " \t\n "]) {
    const file = write("check-blank.json", { "pwa-check": value });
    const before = fs.readFileSync(file);
    const r = made(["--params-once", file]);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stderr, `easyscreenshotkit: ${blank} {"pwa-check": "acme.com"}, and ${asNamed(file)} was left as it was\n`);
    assert.ok(fs.readFileSync(file).equals(before));
    assert.equal(r.call, null);
    // A file of that name in the folder makes no difference.
    fs.writeFileSync(path.join(dir, value), "{}");
    const stdin = madeParams({ "pwa-check": value, json: true });
    fs.rmSync(path.join(dir, value), { force: true });
    assert.equal(stdin.status, 1, stdin.stderr);
    assert.equal(stdin.stderr, `easyscreenshotkit: ${blank} {"pwa-check": "acme.com"}\n`);
    assert.deepEqual(JSON.parse(stdin.stdout), { ok: false, error: `${blank} {"pwa-check": "acme.com"}` });
    assert.equal(stdin.call, null);
    // With flags, the check's command line is its example.
    const flags = kit(["--pwa-check", value]);
    assert.equal(flags.status, 1, flags.stderr);
    assert.equal(flags.stderr, `easyscreenshotkit: ${blank} easyscreenshotkit --pwa-check acme.com\n`);
  }
  fs.rmSync(path.join(dir, "check-blank.json"), { force: true });
  // A value with no scheme names the file of that name where one is there,
  // so the check reads it, and an address where none is, judged once the
  // file has gone.
  const named = "a b";
  fs.writeFileSync(path.join(dir, named), "{}");
  const read = made(["--params-once", write("check-file.json", { "pwa-check": named })]);
  fs.rmSync(path.join(dir, named), { force: true });
  assert.deepEqual(read.call && read.call.first, { file: named }, read.stderr);
  const file = write("check-schemeless.json", { "pwa-check": named });
  const r = kit(["--params-once", file]);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stderr, `easyscreenshotkit: Not a web address: a b, and ${asNamed(file)} was removed\n`);
  assert.ok(!fs.existsSync(file));
  const { USAGE } = require(CLI);
  assert.ok(USAGE.replace(/\s+/g, " ").includes("A file it refuses, or whose parameters it refuses, is left as it was, and the refusal says so. A value of --pwa-check without a scheme, which names a file where one of that name is there, is judged once the file has gone."));
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8").replace(/\s+/g, " ");
  assert.ok(readme.includes("A `pwa-check` given without a scheme names a file where one of that name is there, so the check judges it once the file has gone, and a refusal of it says the file was removed; one of nothing but white space is refused before, with the check's example."));
});

// The most of its main thread's own time a kit may take to refuse 60 MB of
// parameters before JSON.parse meets them, counted in plain passes over a
// text of the same length, which the kit's own process makes right after
// (test/fixtures/used.js and plain-pass.js). No number of seconds holds on
// every machine (kit lessons 8.17): in a container on a loaded host, whose
// virtual processors' waits for the host count as the thread's own time, a
// refusal that takes half a second here took 11.8 s, while JSON.parse of
// such a text takes 5 s to 23 s here. The pass is lengthened as the refusal
// is, so the count of passes stays.
//
// Measured on 2026-12-22 on an AMD EPYC 7453 of 24 virtual processors with
// Node 22.22, beside other suites at a load of 60 and with 40 spinning
// processes more at one of 110, which came to the same, and with Node 24.22
// at one of 110. A plain pass over 60 million characters takes 0.17 s, 0.13
// s with Node 24. In such passes:
//
//                                    the refusal   JSON.parse   with Node 24
//   60 million nested brackets       2.5 to 2.9    62 to 63     2.3 and 45
//   5.2 million members              2.6 to 2.7    26 to 40     1.8 and 40
//   as many in an object inside      2.8 to 3.3    39 to 47     2.3 and 49
//   20 million empty objects         2.3 to 3.1    125 to 135   2.5 and 49
//   30 million numbers               2.4 to 3.0    7
//   60 million brackets in a string  3.0 to 3.6    0.5
//   30 million escaped quotes        3.7 to 4.3    0.9
//
// So 12: nearly three times the longest refusal, and less than half of the
// fastest JSON.parse of the shapes the pass before it is there for. For the
// last three the time tells nothing, as JSON.parse reads them quickly too:
// the lists of numbers are held by the memory, the heap of 256 MB and the
// 512 MB in all, which the values JSON.parse makes of them, 0.9 GB, do not
// fit in, as those of the shapes above them do not either; and the pass
// over the quotes by its count of calls of indexOf (the test of anything
// but an object at the top). A parse of a string alone, of 60 MB, costs
// little and is held by nothing here. The 60 s are only a guard against a
// refusal that never ends.
const REFUSAL_PASSES = 12;
const HANG_MS = 60000;

// What `measure` gives, { ms, pass }, held to that bound. What else the host
// does only ever adds to a time, and can fall on the work and not on the
// pass after it: in a container on a host at a load of 60, two of nine such
// refusals took 15.7 and 21.7 passes. So one past the bound is measured
// again, five times at most, and the least time of the work is held to the
// least of the passes. With each measure both come nearer to what they are
// on a quiet machine, where a refusal takes about 3 passes and a parse 26 or
// more.
const MEASURES = 5;
function heldToPasses(name, measure) {
  const taken = [];
  for (let [ms, pass] = [Infinity, Infinity]; ; ) {
    const now = measure();
    ms = Math.min(ms, now.ms);
    pass = Math.min(pass, now.pass);
    taken.push(`${Math.round(now.ms)} ms, ${(now.ms / now.pass).toFixed(1)} plain passes of ${Math.round(now.pass)} ms`);
    if (ms < Math.min(HANG_MS, REFUSAL_PASSES * pass)) return;
    assert.ok(taken.length < MEASURES, `${name}: ${taken.join("; ")}`);
  }
}

// The kit given `length` characters of parameters it refuses with exit code
// 2, in a process of its own with a heap of 256 MB, held to REFUSAL_PASSES
// and to 512 MB of memory in all. Gives the run back.
function refusedInTime(name, length, argv, options = {}) {
  const log = path.join(dir, "used.json");
  let r;
  heldToPasses(name, () => {
    fs.rmSync(log, { force: true });
    r = kit(argv, { ...options, node: ["--max-old-space-size=256"], preload: [path.join(FIXTURES, "used.js")], env: { USED_LOG: log, USED_LENGTH: String(length) } });
    assert.equal(r.signal, null, `${name}\n${r.stderr.slice(0, 600)}`);
    assert.equal(r.status, 2, `${name}\n${r.stderr.slice(0, 600)}`);
    const { ms, rss, pass } = JSON.parse(fs.readFileSync(log, "utf8"));
    assert.ok(rss < 512 * 1048576, `${name}: ${rss} bytes`);
    return { ms, pass };
  });
  return r;
}

test("a time past the bound of plain passes is measured again, and the least time of the work held to the least of the passes, so one that another's work on the host lengthened passes and one that takes as long each time fails", () => {
  const run = (...taken) => {
    let at = 0;
    heldToPasses("the work", () => taken[at++]);
    return at;
  };
  const quiet = { ms: 500, pass: 170 };
  assert.equal(run(quiet), 1);
  // The two the container gave, then one with the work let alone.
  assert.equal(run({ ms: 6606, pass: 421 }, quiet), 2);
  assert.equal(run({ ms: 4524, pass: 209 }, { ms: 5000, pass: 170 }, { ms: 900, pass: 400 }), 3);
  // JSON.parse's 26 passes, its host busy or not: the pass that was
  // lengthened helps it at the first measure alone.
  const parse = { ms: 4420, pass: 170 };
  assert.throws(() => run(parse, parse, { ms: 4420, pass: 400 }, { ms: 9000, pass: 420 }, parse), /^AssertionError.*: the work: 4420 ms, 26\.0 plain passes of 170 ms; 4420 ms, 26\.0 plain passes of 170 ms; 4420 ms, 11\.1 plain passes of 400 ms; 9000 ms, 21\.4 plain passes of 420 ms; 4420 ms, 26\.0 plain passes of 170 ms$/);
});

test("a text nested more than 8 levels deep is refused before JSON.parse meets it, by one pass that skips each string with its escapes: 60 MB of brackets is refused in the time of a few plain passes over the text and a heap of 256 MB, where JSON.parse took 62 of them and 3.2 GB, and as much inside a string passes that pass", () => {
  const { outOfBounds, DEEPEST } = require(PARAMS);
  assert.equal(DEEPEST, 8);
  for (const [text, deep] of [
    [`{"a": ${"[".repeat(7)}1${"]".repeat(7)}}`, false],
    [`{"a": ${"[".repeat(8)}1${"]".repeat(8)}}`, true],
    [`{"a": "${"[".repeat(20)}"}`, false],
    [`{"a": "\\\\\\"${"[".repeat(20)}"}`, false],
    [`{"a\\"${"[".repeat(20)}": 1}`, false],
    [`{"a": "\\\\", "b": ${"[".repeat(8)}1${"]".repeat(8)}}`, true],
    [`{"a": "x\\\\\\\\", "b": ${"[".repeat(8)}1${"]".repeat(8)}}`, true],
    [`[${"{}, ".repeat(100)}{}]`, false],
    [`{"a": "${"[".repeat(20)}`, false],
  ]) assert.equal(outOfBounds(text), deep ? "nested" : null, text);
  // Through the kit.
  for (const [text, said] of [
    [`{"url": ${"[".repeat(30e6)}${"]".repeat(30e6)}}`, "What --params - read on stdin is nested more than 8 levels deep, deeper than any parameters go"],
    [JSON.stringify({ url: `${"[".repeat(30e6)}${"]".repeat(30e6)}` }), `The address given is 60000000 bytes, longer than the 8192 easyscreenshotkit reads: ${"[".repeat(100)}...`],
  ]) {
    const r = refusedInTime(said, text.length, ["--params", "-"], { input: text });
    assert.equal(r.stderr, `easyscreenshotkit: ${said}\n`);
  }
});

test("an object of more than 64 members is refused before JSON.parse meets it, by the same pass, which counts the colons on its first level: 5.2 million members in 60 MB are refused in the time of a few plain passes over the text and a heap of 256 MB, where JSON.parse alone took 26 of them or more, and with the check of each member 27 s and 1.56 GB, and an object of 64 members is still read", () => {
  const { outOfBounds, MEMBERS } = require(PARAMS);
  assert.equal(MEMBERS, 64);
  const object = (n) => `{${Array.from({ length: n }, (_, i) => `"m${i}": {"a": 1, "b": [1, 2], "c": "x:y"}`).join(", ")}}`;
  assert.equal(outOfBounds(object(64)), null);
  assert.equal(outOfBounds(object(65)), "members");
  const file = path.join(dir, "members.json");
  const parts = [];
  for (let i = 0; i < 5.2e6; i++) parts.push(`"${i.toString(36).padStart(5, "0")}":123`);
  fs.writeFileSync(file, `{${parts.join(",")}}`);
  parts.length = 0;
  try {
    const r = refusedInTime("5.2 million members", fs.statSync(file).size, ["--params", file]);
    assert.equal(r.stderr, `easyscreenshotkit: --params ${asNamed(file)} holds more than 64 members, more than any parameters have\n`);
  } finally {
    fs.rmSync(file, { force: true });
  }
  // 64 members are read, here one member given again and again, as
  // JSON.parse keeps the last; 65 are not.
  const many = (n) => `{"url": "acme.com"${', "pages": 2'.repeat(n - 1)}}`;
  const at = madeParams(many(64));
  assert.equal(at.status, 1, at.stderr);
  assert.equal(at.call.pages, 2);
  const over = runParams(many(65));
  assert.equal(over.status, 2, over.stderr);
  assert.equal(over.stderr, "easyscreenshotkit: What --params - read on stdin holds more than 64 members, more than any parameters have\n");
});

// The first build of 0.2.0 parsed whatever came: a list at the top was
// refused only once JSON.parse had made it, and a text of 20 million empty
// objects took 22 s and 1.9 GB before its refusal (reframekit's verify). The
// bounds are judged by the thread's own time with room for a slow runner,
// and what the bound of 270 ms told apart, a pass that calls indexOf a
// handful of times and one that called it for each quote, by the calls
// themselves, as reframekit's test is since its first CI on main.
test("anything but an object at the top of the parameters is refused at once, and the whole text holds at most 65,536 values, before JSON.parse: the verify's five shapes of 60 MB, a list of 20 million empty objects, an object holding 5.2 million members, one holding such a list, a list of 30 million numbers and an object holding one, and a string of 30 million escaped quotes, are each refused in words in the time of a few plain passes over the text and a heap of 256 MB, where JSON.parse took up to 135 of them, 23 s, and 1.9 GB, and the pass over the quotes walks them with a handful of calls of indexOf", () => {
  const { outOfBounds, VALUES } = require(PARAMS);
  assert.equal(VALUES, 65536);
  // The values JSON.parse makes: 65,536 are taken, one more is not.
  assert.equal(outOfBounds(`{"a": [${Array(65534).fill(1).join(",")}]}`), null);
  assert.equal(outOfBounds(`{"a": [${Array(65535).fill(1).join(",")}]}`), "values");
  assert.equal(outOfBounds(`{"a": [${Array(32766).fill("{}").join(",")}]}`), null);
  assert.equal(outOfBounds(`{"a": [${Array(32767).fill("[1]").join(",")}]}`), null);
  assert.equal(outOfBounds(`{"a": [${Array(32768).fill("[1]").join(",")}]}`), "values");
  // A comma or a bracket in a string is none.
  assert.equal(outOfBounds(`{"a": "${",".repeat(70000)}", "b": "${"[{".repeat(40000)}"}`), null);
  const stdin = "What --params - read on stdin";
  const list = `holds a list, not one JSON object: ${HOW}`;
  const values = "holds more than 65,536 values, more than any parameters have";
  for (const [name, make, words] of [
    ["a list of 20 million empty objects", () => `[${"{},".repeat(20e6 - 1)}{}]`, list],
    ["an object holding 5.2 million members", () => `{"url": {${Array.from({ length: 5.2e6 }, (_, i) => `"${i.toString(36)}":1`).join(",")}}}`, values],
    ["an object holding a list of 20 million empty objects", () => `{"page": [${"{},".repeat(20e6 - 1)}{}]}`, values],
    ["a list of 30 million numbers", () => `[${"1,".repeat(30e6 - 1)}1]`, list],
    ["an object holding a list of 30 million numbers", () => `{"sizes": [${"1,".repeat(30e6 - 1)}1]}`, values],
  ]) {
    const text = make();
    const r = refusedInTime(name, text.length, ["--params", "-"], { input: text });
    assert.equal(r.stderr, `easyscreenshotkit: ${stdin} ${words}\n`, name);
  }
  // The pass itself over 30 million escaped quotes, in this process. It
  // walks the string from its first backslash, where going from quote to
  // quote by indexOf took a call for each quote and two to three times as
  // long: the calls are counted, as that work does not change with the
  // machine, and the pass is held to the same number of plain passes as a
  // refusal, of which it takes about one.
  const quotes = `{"url": "${'\\"'.repeat(30e6)}"}`;
  heldToPasses("the pass over the quotes", () => {
    const before = ownMs();
    assert.equal(outOfBounds(quotes), null);
    return { ms: ownMs() - before, pass: plainPass(quotes.length) };
  });
  const { indexOf } = String.prototype;
  let calls = 0;
  String.prototype.indexOf = function (...args) {
    calls++;
    return indexOf.apply(this, args);
  };
  try {
    assert.equal(outOfBounds(quotes), null);
  } finally {
    String.prototype.indexOf = indexOf;
  }
  assert.ok(calls < 10, `the pass called indexOf ${calls} times`);
  // 30 million escaped quotes in a string: passed over within the bound,
  // and the value then refused as the address it cannot be.
  const r = refusedInTime("escaped quotes", quotes.length, ["--params", "-"], { input: quotes });
  assert.equal(r.stderr, `easyscreenshotkit: The address given is 30000000 bytes, longer than the 8192 easyscreenshotkit reads: ${'"'.repeat(100)}...\n`);
});

// README and SKILL.md said nothing of the rules of the file of
// parameters, of what its refusals mean and of the hidden file a run killed
// in the instant of its removal leaves, until reframekit's settled
// params.js came to this kit; the words they quote are held to the code.
test("a refusal of the file of parameters or of its text, made before the object is read, goes to stderr only, json true or not, and README and SKILL.md tell each refusal of the parameters as it is, in words the code gives: what became of a --params-once file where one was there, and nothing where none was", () => {
  for (const text of [`{"json": true, "url": ${"[".repeat(9)}1${"]".repeat(9)}}`, `{"json": true, ${Array.from({ length: 65 }, (_, i) => `"m${i}": 1`).join(", ")}}`, '[{"json": true}]', '{"json": true,']) {
    const r = runParams(text);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stdout, "", text.slice(0, 40));
    assert.match(r.stderr, /^easyscreenshotkit: What --params - read on stdin /);
  }
  // Once the object is read, json true sends a refusal to stdout too.
  const after = runParams({ json: true, url: "acme.com", wat: 1 });
  assert.deepEqual(JSON.parse(after.stdout), { ok: false, error: "Unknown option: --wat" });
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8").replace(/\s+/g, " ");
  for (const words of [
    "(a file it refuses, as a screenshot or a run's manifest.json given there by mistake, stays as it was, and the refusal says so)",
    "and leaves as it was when it refuses them, as the refusal then says wherever a file was there to leave,",
    "So are, with exit code 2 and before the text is parsed, a text that is not UTF-8, a list at its top, an object nested more than 8 levels deep, one of more than 64 members and one of more than 65,536 values in all, which no parameters reach, and, once it is parsed, a text, a number, `true`, `false` or `null` at its top;",
    "but a refusal of the file of parameters or of its text, made before the object is read, goes to stderr only, as its `json` is not read then.",
    "stdin is read to its end within 120 s and 64 MiB, and never from a terminal; a file only as a regular file of 64 MiB at most, not a link, owned by the user who runs easyscreenshotkit (on Windows the owner is not checked);",
    "and a `--params-once` file that has a second name (a hard link), that is replaced or written anew while it is read, or that cannot be removed refuses the run, and is left as it was, or, where its name was taken again meanwhile, or on a disk without hard links (FAT, exFAT), where it cannot be linked back, beside it under the private name the refusal gives.",
    "A file named `.<name>.params-` and 32 hex digits beside a file of parameters, `<name>` its name or the start of a long one, holds the parameters of a run killed in the instant of their removal, and is safe to remove unless a refusal named it, as it then holds what was at that name, which can be another file of yours;",
    "\"has another name too\" means the file has a second name, a hard link elsewhere or, on NTFS, the short DOS name Windows gives a long name: write the parameters to a new file, or keep this one with `--params`.",
  ]) assert.ok(readme.includes(words), words);
  const skill = fs.readFileSync(path.join(__dirname, "..", "skills", "easyscreenshotkit", "SKILL.md"), "utf8").replace(/\s+/g, " ");
  const sentences = [
    '"is not JSON", "is not UTF-8 text", "holds a list", "is nested more than 8 levels deep", "holds more than 64 members" or "holds more than 65,536 values" means its text, to write again;',
    '"is a link", "belongs to another user", "has another name too", "changed while it was read" or "could not be removed" means the file itself',
    'Where a refusal of a `--params-once` run says the file "was left as it was" or "was removed", at its end or within it, that is what became of it:',
    'one that says neither, as "no such file" or "was taken away while it was read", found no file there to leave, and one that says what was at its name "was left under the name" of a hidden file beside it gives where that is: tell the user.',
    "A file named `.<name>.params-` and 32 hex digits beside a parameters file (`<name>` its name, or the start of a long one) holds the parameters of a run killed in the instant of their removal: it is safe to remove, unless a refusal named it, as it then holds what was at that name, which can be a file of the user's: tell the user.",
    '"has another name too" means the parameters file has a second name, a hard link elsewhere or, on NTFS, its short DOS name: write the parameters to a new file.',
  ];
  for (const words of sentences) assert.ok(skill.includes(words), words);
  // Each refusal SKILL.md and README quote, as the code gives it: the three
  // a parameters' text meets in words parsed() makes from its bounds, and
  // the rest as params.js writes them.
  const { parsed } = require(PARAMS);
  const said = (text) => {
    try {
      parsed(text, "X");
    } catch (err) {
      return err.message;
    }
    return "";
  };
  const made = [said(`{"a": ${"[".repeat(9)}1${"]".repeat(9)}}`), said(`{${Array.from({ length: 65 }, (_, i) => `"m${i}": 1`).join(", ")}}`), said(`{"a": [${Array(65536).fill(1).join(",")}]}`)].join("\n");
  const code = `${fs.readFileSync(PARAMS, "utf8")}\n${made}`;
  const quotes = [...new Set([...sentences.join(" ").matchAll(/"([^"]+)"/g)].map((m) => m[1]))];
  assert.equal(quotes.length, 16, quotes.join(" | "));
  for (const quote of quotes) {
    // The words of what was left aside: "was left under ${away}", where
    // `away` begins with "the name".
    const at = quote === "was left under the name" ? /was left under \$\{away\}/.test(code) && /const away = `the name /.test(code) : code.includes(quote);
    assert.ok(at, `${quote}: not in the code`);
  }
});

// Runs the kit with its stdout read slowly: nothing is read until the run
// has said its words on stderr and half a second more, then a chunk every
// 20 ms, as a reader busy with other work takes it. Resolves { status,
// signal, stdout, stderr }.
function readSlowly(argv, more = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...argv], { cwd: dir, env: { ...env, ...more }, stdio: ["ignore", "pipe", "pipe"] });
    const chunks = [];
    let stderr = "";
    let reading = false;
    child.stdout.pause();
    const read = () => {
      if (reading) return;
      reading = true;
      setTimeout(() => {
        child.stdout.on("data", (chunk) => {
          chunks.push(chunk);
          child.stdout.pause();
          setTimeout(() => child.stdout.resume(), 20);
        });
        child.stdout.resume();
      }, 500);
    };
    child.stderr.on("data", (d) => {
      stderr += d;
      if (stderr.includes("\n")) read();
    });
    child.on("exit", read);
    child.on("close", (status, signal) => resolve({ status, signal, stdout: Buffer.concat(chunks).toString("utf8"), stderr }));
  });
}

test("a failure of 300 KB asked for as JSON reaches a reader that reads stdout slowly whole, where an exit right after the write cut it at 64 KiB, and says the --params-once file was removed", async () => {
  // The demo stands in as one that fails with 300,000 characters: every
  // value a refusal shows is cut, and since 0.2.1 the steps file's own line,
  // which this test had quoted, is in none.
  const rest = "x".repeat(300000);
  const stand = path.join(dir, "long-failure.js");
  fs.writeFileSync(stand, `require(${JSON.stringify(path.join(path.dirname(PARAMS), "demo.js"))}).makeDemo = async () => { throw new Error("x".repeat(300000)); };\n`);
  const file = write("long-failure.json", { command: "demo", url: "acme.com", out: path.join(dir, "long-failure"), json: true });
  const r = await readSlowly(["--params-once", file], { NODE_OPTIONS: `--require ${JSON.stringify(stand)}` });
  assert.equal(r.status, 1, r.stderr.slice(0, 600));
  const { ok, error } = JSON.parse(r.stdout);
  assert.equal(ok, false);
  assert.ok(Buffer.byteLength(r.stdout) > 300000, `${Buffer.byteLength(r.stdout)} bytes`);
  assert.equal(error, `${rest}, and ${asNamed(file)} was removed`);
  assert.equal(r.stderr, `easyscreenshotkit demo: ${error}\n`);
  assert.ok(!fs.existsSync(file));
});

// A reader of stdin, a pipe that does not wait, in a process of its own: it
// prints a line once it runs, starts after the ms of its first argument,
// then takes 4 KiB each time the ms of its second have passed, and prints how
// much it took and the longest, in ms, that it took nothing.
const SLOW_READER = `
const fs = require("node:fs");
const [start, every] = process.argv.slice(1).map(Number);
const buf = Buffer.alloc(4096);
const pause = new Int32Array(new SharedArrayBuffer(4));
let got = 0;
let longest = 0;
let last = Date.now();
fs.writeSync(1, "reading\\n");
Atomics.wait(pause, 0, 0, start);
for (;;) {
  const asked = Date.now();
  let n;
  try {
    n = fs.readSync(0, buf, 0, buf.length, null);
  } catch (err) {
    if (err.code !== "EAGAIN") throw err;
    Atomics.wait(pause, 0, 0, every);
    continue;
  }
  if (!n) break;
  got += n;
  longest = Math.max(longest, Date.now() - last);
  last = asked;
  Atomics.wait(pause, 0, 0, every);
}
process.stdout.write(got + " " + longest);
`;

// A named pipe of its own, full, as a reader busy elsewhere leaves it.
let pipes = 0;
function fullPipe() {
  pipes += 1;
  const fifo = path.join(dir, `write-all-fifo-${pipes}`);
  assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
  const { O_RDONLY, O_WRONLY, O_NONBLOCK } = fs.constants;
  const reader = fs.openSync(fifo, O_RDONLY | O_NONBLOCK);
  const writer = fs.openSync(fifo, O_WRONLY | O_NONBLOCK);
  let filled = 0;
  for (;;) {
    try {
      filled += fs.writeSync(writer, Buffer.alloc(4096, 0x2e));
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
      return { reader, writer, filled };
    }
  }
}

// What writeAll made of `text` and a full pipe whose reader takes 4 KiB every
// `every` ms.
async function slowly(writeAll, text, wait, every) {
  const { reader, writer, filled } = fullPipe();
  const child = spawn(process.execPath, ["-e", SLOW_READER, "100", String(every)], { stdio: [reader, "pipe", "inherit"] });
  fs.closeSync(reader);
  let said = "";
  const ended = new Promise((resolve) => child.on("close", resolve));
  // Its start is no part of the wait: on a busy machine it took longer than that.
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => {
      said += d;
      if (said.startsWith("reading\n")) resolve();
    });
    child.on("close", () => reject(new Error("the reader ended before it read")));
  });
  const began = Date.now();
  let wrote;
  let spent;
  try {
    wrote = writeAll(writer, text, wait);
    spent = Date.now() - began;
  } finally {
    // The reader ends once the pipe is closed, whatever writeAll did.
    fs.closeSync(writer);
  }
  const code = await ended;
  const [got, longest] = said.slice("reading\n".length).split(" ").map(Number);
  return { wrote, spent, code, got, longest, filled };
}

test("writeAll, which the last words before a signal ends the run go through, writes all of a text into a pipe that is full while its reader takes what is there, and gives up once the reader has taken nothing for its wait", { skip: process.platform === "win32" && "named pipes" }, async () => {
  const { writeAll } = require("../skills/easyscreenshotkit/scripts/lib/params");
  // Nobody reads: it gives up once its wait is over, and holds no longer.
  const alone = fullPipe();
  const started = Date.now();
  assert.equal(writeAll(alone.writer, "words", 300), false);
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
  fs.closeSync(alone.reader);
  fs.closeSync(alone.writer);
  // A reader that reads slowly gets every byte, though it takes it longer
  // than the wait, as the wait starts again with each write that went: 4 KiB
  // every 20 ms take it about 2.5 s, where the wait is 1 s. On a machine with
  // far more to do than it has cores the reader itself takes nothing for that
  // long now and then, and is given up rightly: such a try says nothing, and
  // the next one has twice the time.
  const text = "w".repeat(400000);
  for (let times = 1; ; times *= 2) {
    const wait = 1000 * times;
    const r = await slowly(writeAll, text, wait, 20 * times);
    if (!r.wrote && r.longest >= wait && times < 8) continue;
    assert.equal(r.wrote, true, `given up after ${r.spent} ms, where the reader took nothing for ${r.longest} ms at most and the wait is ${wait} ms`);
    assert.ok(r.spent > wait, `${r.spent} ms`);
    assert.equal(r.code, 0);
    assert.equal(r.got, r.filled + text.length);
    break;
  }
});

// A command line's words as the parameters give them: demo as the command,
// each option by its flag's name without the two dashes, --page and --hide
// as lists, and the address as url.
const { VALUED } = require("../skills/easyscreenshotkit/scripts/lib/options");
function paramsOf(argv) {
  const p = {};
  let args = argv;
  if (argv[0] === "demo") {
    p.command = "demo";
    args = argv.slice(1);
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const eq = a.indexOf("=");
    const name = a.startsWith("--") && eq > 0 ? a.slice(0, eq) : a;
    const put = (key, value) => (key === "page" || key === "hide" ? (p[key] = [...(p[key] || []), value]) : (p[key] = value));
    if (VALUED.has(name)) put(name.slice(2), name !== a ? a.slice(eq + 1) : args[++i] === undefined ? "" : args[i]);
    else if (a.startsWith("--")) p[a.slice(2)] = true;
    else p.url = a;
  }
  return p;
}

// The refusals of the flags' own tests (cli.test.js, demo-tours.test.js
// and pwa.test.js), each a command line and the words it is refused in,
// and the bounds 0.1.5 held, which a run made with flags meets the same.
const REFUSALS = [
  [["acme.com", "--theme", "blue"], "--theme takes light, dark or both"],
  [["acme.com", "--lang", "turkish!"], "--lang takes a language code such as tr or pt-BR, not turkish!"],
  [["acme.com", "--lang", `en-${"a".repeat(40)}`], `--lang takes a language code such as tr or pt-BR, not en-${"a".repeat(40)}`],
  [["acme.com", "--out"], "--out needs a value"],
  [["acme.com", "--wat"], "Unknown option: --wat"],
  [["acme.com", "--pages", "40"], "--pages takes 1 to 12"],
  [["acme.com", "--pages", "2.5"], "--pages takes 1 to 12"],
  [["acme.com", "--timeout", "20"], "--timeout takes 30 to 900 seconds"],
  [["acme.com", "--timeout", "1".repeat(70)], "--timeout takes 30 to 900 seconds"],
  [["acme.com", "--hide", "a{b}"], '--hide takes a CSS selector, and "a{b}" is not one: it holds { outside quotes, where no selector has one'],
  // A selector refused as it is read, ahead of a value after it that would
  // read as an option, as 0.1.5 read the command line.
  [["acme.com", "--hide", "b{", "--hide", "--x"], '--hide takes a CSS selector, and "b{" is not one: it holds { outside quotes, where no selector has one'],
  [["acme.com", "--zoom", "2"], null],
  [["acme.com", "--steps", "demo.yaml"], null],
  [["demo", "acme.com", "--sizes", "desktop"], "--sizes is an option of the screenshots, not of the demo; see easyscreenshotkit --help"],
  [["demo", "acme.com", "--pwa"], "--pwa is an option of the screenshots, not of the demo; see easyscreenshotkit --help"],
  [["demo", "acme.com", "--pwa-check", "m.json"], "--pwa-check is an option of the screenshots, not of the demo; see easyscreenshotkit --help"],
  [["demo", "acme.com", "--pages", "12"], "--pages takes 1 to 8"],
  [["demo", "acme.com", "--zoom", "4"], "--zoom takes 1 to 2.5"],
  [["demo", "acme.com", "--fps", "29.97"], "--fps takes 24 to 60"],
  [["demo", "acme.com", "--timeout", "30"], "--timeout takes 60 to 1800 seconds"],
  [["demo", "acme.com", "--steps", "a.yaml", "--page", "/x"], "--pages and --page are for the tour; a steps file says which pages to visit"],
  [["demo", "acme.com", "--steps", "a.yaml", "--pages", "2"], "--pages and --page are for the tour; a steps file says which pages to visit"],
  [["demo", "acme.com", "--theme", "both"], "--theme takes light or dark"],
  [["demo", "acme.com", "--wat"], "Unknown option: --wat"],
  [["--pwa-check", "m.json", "--out", "x"], "--out is not an option of --pwa-check, which checks a manifest and saves nothing: it takes --timeout and --json alone"],
  [["--pwa-check", "m.json", "--sizes", "desktop"], "--sizes is not an option of --pwa-check, which checks a manifest and saves nothing: it takes --timeout and --json alone"],
  [["--pwa-check", "m.json", "--no-clean"], "--no-clean is not an option of --pwa-check, which checks a manifest and saves nothing: it takes --timeout and --json alone"],
  [["--pwa-check", "m.json", "--timeout", "1000"], "--timeout takes 30 to 900 seconds"],
];

test("each option's bounds and refusals, the very cases of the flags' tests, give the same exit code and the same words through the parameters, an option of the other command and one the check does not take among them, and the numbers JSON writes are read as the flags' texts are", () => {
  for (const [argv, said] of REFUSALS) {
    const flags = made(argv);
    const object = paramsOf(argv);
    const params = madeParams(object);
    const name = argv[0] === "demo" ? "easyscreenshotkit demo" : "easyscreenshotkit";
    if (said === null) {
      // An option of the demo given to the screenshots: in words for each.
      assert.equal(flags.status, 2, flags.stderr);
      assert.equal(first(flags.stderr), `${name}: ${argv[1]} is an option of easyscreenshotkit demo, not of the screenshots; see easyscreenshotkit demo --help`);
      assert.equal(params.status, 2, params.stderr);
      assert.equal(params.stderr, `${name}: ${argv[1]} is an option of the demo, which "command": "demo" asks for, not of the screenshots\n`);
      continue;
    }
    assert.equal(flags.status, 2, `${argv.join(" ")}: ${flags.stderr}`);
    assert.equal(first(flags.stderr), `${name}: ${said}`, argv.join(" "));
    assert.equal(params.status, 2, `${JSON.stringify(object)}: ${params.stderr}`);
    assert.equal(params.stderr, `${name}: ${said.replace("--out needs a value", "--out needs a value")}\n`, JSON.stringify(object));
  }
  // The values at each bound, which both take.
  for (const argv of [["acme.com", "--pages", "12"], ["acme.com", "--pages", "1"], ["acme.com", "--timeout", "30"], ["acme.com", "--timeout", "900"], ["acme.com", "--theme", "BOTH"], ["acme.com", "--lang", "zh-Hant-TW"], ["demo", "acme.com", "--pages", "8"], ["demo", "acme.com", "--zoom", "2.5"], ["demo", "acme.com", "--zoom", "1"], ["demo", "acme.com", "--fps", "24"], ["demo", "acme.com", "--fps", "60"], ["demo", "acme.com", "--timeout", "1800"], ["--pwa-check", "m.json", "--timeout", "900", "--json"]]) {
    const flags = made(argv);
    const params = madeParams(paramsOf(argv));
    assert.equal(flags.status, 1, `${argv.join(" ")}: ${flags.stderr}`);
    assert.deepEqual(params.call, flags.call, argv.join(" "));
  }
  // --zoom and --no-zoom: on the command line the last wins, as before;
  // the parameters give no order and take one of them.
  assert.equal(made(["demo", "acme.com", "--zoom", "2", "--no-zoom"]).call.zoom, 1);
  assert.equal(made(["demo", "acme.com", "--no-zoom", "--zoom", "2"]).call.zoom, 2);
  const both = runParams({ command: "demo", url: "acme.com", zoom: 2, "no-zoom": true });
  assert.equal(both.status, 2, both.stderr);
  assert.equal(both.stderr, "easyscreenshotkit demo: --zoom and --no-zoom are given together: give one of them\n");
  assert.equal(madeParams({ command: "demo", url: "acme.com", zoom: 2, "no-zoom": false }).call.zoom, 2);
});

test("a refusal's example run comes as the parameters' object after a run with the parameters, and as a command line after one with flags (D4)", () => {
  for (const [argv, object, command, flagsWords, paramsWords] of [
    [[], {}, "easyscreenshotkit", "Give one website address, for example: easyscreenshotkit acme.com", 'Give one website address, for example: {"url": "acme.com"}'],
    [["demo"], { command: "demo" }, "easyscreenshotkit demo", "Give one website address, for example: easyscreenshotkit demo acme.com", 'Give one website address, for example: {"command": "demo", "url": "acme.com"}'],
    [["acme.com", "--pwa-check", "m.json"], { url: "acme.com", "pwa-check": "m.json" }, "easyscreenshotkit", "--pwa-check takes the manifest, or the site's address, as its value and runs on its own, for example: easyscreenshotkit --pwa-check acme.com", '--pwa-check takes the manifest, or the site\'s address, as its value and runs on its own, for example: {"pwa-check": "acme.com"}'],
    [["--pwa", "--pwa-check", "m.json"], { pwa: true, "pwa-check": "m.json" }, "easyscreenshotkit", "--pwa-check takes the manifest, or the site's address, as its value and runs on its own, for example: easyscreenshotkit --pwa-check acme.com", '--pwa-check takes the manifest, or the site\'s address, as its value and runs on its own, for example: {"pwa-check": "acme.com"}'],
  ]) {
    const flags = kit(argv);
    assert.equal(flags.status, 2, flags.stderr);
    assert.equal(first(flags.stderr), `${command}: ${flagsWords}`);
    const params = runParams(object);
    assert.equal(params.status, 2, params.stderr);
    assert.equal(params.stderr, `${command}: ${paramsWords}\n`);
  }
  // An example a reader runs as it stands names no value of the user's:
  // each example object is one the kit takes.
  const { readObject, build } = require(CLI);
  for (const example of ['{"url": "acme.com"}', '{"command": "demo", "url": "acme.com"}', '{"pwa-check": "acme.com"}']) assert.ok(build(readObject(JSON.parse(example))), example);
});

test("the parameters refuse with exit 2, in a flag's words and on one line, what no command line gives: no JSON, no object, a member no option has, help and version, a command other than demo, a value of another type, a NUL, and with json true the refusal also goes to stdout as JSON", () => {
  const RAW = /[\u{0}-\u{9}\u{b}-\u{1f}\u{7f}-\u{9f}\u{2028}\u{2029}\u{202a}-\u{202e}]/u;
  for (const [input, said] of [
    ["{", `What --params - read on stdin is not JSON: ${HOW}`],
    ["[1, 2]", `What --params - read on stdin holds a list, not one JSON object: ${HOW}`],
    ['"acme.com"', `What --params - read on stdin holds a string, not one JSON object: ${HOW}`],
    ["null", `What --params - read on stdin holds null, not one JSON object: ${HOW}`],
    ['{"url": "acme.com", "wat": 1}', "Unknown option: --wat"],
    ['{"url": "acme.com", "--out": "x"}', "Unknown option: --out; the parameters name each option by its flag without the two dashes"],
    ['{"url": "acme.com", "__proto__": {"out": "x"}}', "Unknown option: --__proto__"],
    ['{"url": "acme.com", "constructor": 1}', "Unknown option: --constructor"],
    ['{"help": true}', "--help is not an option of the parameters; see easyscreenshotkit --help"],
    ['{"version": true}', "--version is not an option of the parameters; see easyscreenshotkit --version"],
    ['{"command": "screenshots", "url": "acme.com"}', 'command takes demo, or is left out for the screenshots and for --pwa-check, not "screenshots"'],
    ['{"command": "Demo", "url": "acme.com"}', 'command takes demo, or is left out for the screenshots and for --pwa-check, not "Demo"'],
    ['{"url": 5}', "url takes the website's address as a text, not 5"],
    ['{"url": ["acme.com"]}', 'url takes the website\'s address as a text, not ["acme.com"]'],
    ['{"url": "acme.com", "pages": true}', "--pages takes a text or a finite number, not true"],
    ['{"url": "acme.com", "pages": [3]}', "--pages takes a text or a finite number, not [3]"],
    ['{"url": "acme.com", "pages": 1e400}', "--pages takes a text or a finite number, not Infinity"],
    ['{"url": "acme.com", "out": 5}', "--out takes a text, not 5"],
    ['{"url": "acme.com", "out": ""}', "--out needs a value"],
    ['{"url": "acme.com", "page": [1]}', "--page takes a text or a list of texts, not [1]"],
    ['{"url": "acme.com", "page": ["/a", ""]}', "--page needs a value"],
    ['{"url": "acme.com", "hide": {"a": 1}}', '--hide takes a text or a list of texts, not {"a":1}'],
    ['{"url": "acme.com", "sizes": 5}', "--sizes takes a text or a list of texts, not 5"],
    ['{"url": "acme.com", "sizes": []}', "--sizes needs a value"],
    ['{"url": "acme.com", "json": "yes"}', '--json takes true or false, not "yes"'],
    ['{"url": "acme.com", "pwa": 1}', "--pwa takes true or false, not 1"],
    ['{"url": "acme.\\u0000com"}', "url holds a NUL character, which no address, no path and no option's value holds"],
    ['{"url": "acme.com", "page": ["/a\\u0000"]}', "--page holds a NUL character, which no address, no path and no option's value holds"],
    ['{"url": "acme.com", "out": "x\\u0000y"}', "--out holds a NUL character, which no address, no path and no option's value holds"],
  ]) {
    const r = kit(["--params", "-"], { input });
    assert.equal(r.status, 2, `${input}: ${r.stderr}`);
    assert.equal(r.stderr, `easyscreenshotkit: ${said}\n`, input);
    assert.equal(r.stdout, "");
  }
  // json true: the refusal on stdout too, every character that acts on a
  // terminal escaped there, on one line on stderr.
  const r = runParams({ url: "acme.com", json: true, "wat\u001b]0;x\u0007\nNext": 1 });
  assert.equal(r.status, 2, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: "Unknown option: --wat\u001b]0;x\u0007\nNext" });
  assert.doesNotMatch(r.stdout.trimEnd(), RAW);
  assert.equal(r.stderr, "easyscreenshotkit: Unknown option: --wat?]0;x? Next\n");
});

test("an address, a page and --pwa-check are held to 8192 bytes, --out, --steps and --background to 4096, a selector to hide and --sizes to 4096, --lang to 35 characters and --page and --hide to 1000 items, from the parameters and the command line alike, and refused with exit 2 before any address is read", () => {
  const long = (n) => "a".repeat(n);
  for (const [object, said] of [
    [{ url: `https://${long(8192)}` }, `The address given is 8200 bytes, longer than the 8192 easyscreenshotkit reads: https://${long(92)}...`],
    [{ url: "acme.com", page: ["/ok", `/${long(8192)}`] }, `--page takes a page's path or address, and was given 8193 bytes, longer than the 8192 easyscreenshotkit reads: /${long(99)}...`],
    [{ "pwa-check": long(8193) }, `--pwa-check takes a manifest's file or address, and was given 8193 bytes, longer than the 8192 easyscreenshotkit reads: ${long(100)}...`],
    [{ url: "acme.com", out: long(4097) }, `--out takes a folder's path, and was given 4097 bytes, longer than any path: ${long(100)}...`],
    [{ command: "demo", url: "acme.com", steps: long(4097) }, `--steps takes a file's path, and was given 4097 bytes, longer than any path: ${long(100)}...`],
    [{ command: "demo", url: "acme.com", background: long(4097) }, `--background takes a colour, two colours for a gradient, or a picture file, and was given 4097 bytes, longer than any path: ${long(100)}...`],
    [{ url: "acme.com", hide: [`.${long(4096)}`] }, `--hide takes a CSS selector, and was given 4097 bytes, longer than the 4096 easyscreenshotkit reads: .${long(99)}...`],
    [{ url: "acme.com", sizes: long(4097) }, `--sizes takes a list of sizes, and was given 4097 bytes, more than the 4096 it may hold: ${long(100)}...`],
    [{ url: "acme.com", page: Array.from({ length: 1001 }, (_, i) => `/p${i}`) }, "--page is given 1001 times, more than the 1000 a run takes"],
    [{ url: "acme.com", hide: Array.from({ length: 1001 }, (_, i) => `.h${i}`) }, "--hide is given 1001 times, more than the 1000 a run takes"],
  ]) {
    const name = object.command === "demo" ? "easyscreenshotkit demo" : "easyscreenshotkit";
    const r = runParams(object);
    assert.equal(r.status, 2, r.stderr.slice(0, 400));
    assert.equal(r.stderr, `${name}: ${said}\n`);
  }
  // A list of sizes is held as its text would be, before it is joined.
  const sizes = runParams({ url: "acme.com", sizes: Array.from({ length: 2000 }, () => "desktop") });
  assert.equal(sizes.status, 2, sizes.stderr);
  assert.match(sizes.stderr, /^easyscreenshotkit: --sizes takes a list of sizes, and was given more than 4096 bytes: desktop,desktop,/);
  // The flags meet the same bounds.
  for (const [argv, said] of [
    [[`https://${long(8192)}`], `The address given is 8200 bytes, longer than the 8192 easyscreenshotkit reads: https://${long(92)}...`],
    [["acme.com", "--out", long(4097)], `--out takes a folder's path, and was given 4097 bytes, longer than any path: ${long(100)}...`],
    [["acme.com", ...Array.from({ length: 1001 }, (_, i) => ["--page", `/p${i}`]).flat()], "--page is given 1001 times, more than the 1000 a run takes"],
  ]) {
    const r = kit(argv);
    assert.equal(r.status, 2, r.stderr.slice(0, 400));
    assert.equal(first(r.stderr), `easyscreenshotkit: ${said}`);
  }
  // At the bounds, the run takes them.
  for (const object of [{ url: `https://${long(8184)}` }, { url: "acme.com", out: long(4096) }, { url: "acme.com", page: Array.from({ length: 1000 }, (_, i) => `/p${i}`), hide: Array.from({ length: 1000 }, (_, i) => `.h${i}`) }, { url: "acme.com", lang: `en-${"a".repeat(8)}-${"b".repeat(8)}-${"c".repeat(8)}-ab` }]) {
    const r = madeParams(object);
    assert.equal(r.status, 1, r.stderr.slice(0, 400));
  }
});

test("a value of 60 MB that a refusal shows is cut before it is split into characters: an address, a member's name, a page given as a list and a language are each refused with exit 2 and their head, at once", () => {
  const big = "\u{4e00}".repeat(20e6);
  for (const [object, said] of [
    [{ url: big }, `The address given is 60000000 bytes, longer than the 8192 easyscreenshotkit reads: ${"\u{4e00}".repeat(100)}...`],
    [{ url: "acme.com", [big]: 1 }, `Unknown option: --${"\u{4e00}".repeat(100)}...`],
    [{ url: "acme.com", page: big }, `--page takes a page's path or address, and was given 60000000 bytes, longer than the 8192 easyscreenshotkit reads: ${"\u{4e00}".repeat(100)}...`],
    [{ url: "acme.com", lang: big }, `--lang takes a language code such as tr or pt-BR, not ${"\u{4e00}".repeat(100)}...`],
  ]) {
    const started = Date.now();
    const r = runParams(object);
    assert.equal(r.status, 2, r.stderr.slice(0, 300));
    assert.equal(r.stderr, `easyscreenshotkit: ${said}\n`);
    assert.ok(Date.now() - started < 60000, `${Date.now() - started} ms`);
  }
});

// The work's refusals of a value's form, which a run made with the
// parameters meets before its file goes (formOf() in the bin) and one made
// with flags at its work, before any browser starts, named the value whole
// in the first build of 0.2.0: an address of 3,000 characters gave a line
// of 3,044, up to 8 KB for one of 8192 bytes (its verify's should 2), where
// every other refusal of an option's value cuts it after 100 characters, as
// the README says.
test("the work's refusals of a value's form cut it after 100 characters, through the parameters and the flags alike: an address it cannot read, a page of another site and the site, a size, a scale, a width and height and a colour", () => {
  const long = (head, fill = "x") => `${head}${fill.repeat(3000)}`;
  const shown = (value) => `${[...value].slice(0, 100).join("")}...`;
  const site = `acme${"x".repeat(3000)}.com`;
  const cases = [
    [{ url: long("https://ac me") }, [long("https://ac me")], `Not a web address: ${shown(long("https://ac me"))}`],
    [{ url: long("ftp://acme.com/") }, [long("ftp://acme.com/")], `Not a web address: ${shown(long("ftp://acme.com/"))}`],
    [{ url: "acme.com", page: [long("https://other.example/")] }, ["acme.com", "--page", long("https://other.example/")], `--page ${shown(long("https://other.example/"))} is not a page of \`acme.com\``],
    [{ url: site, page: ["https://other.example/"] }, [site, "--page", "https://other.example/"], `--page https://other.example/ is not a page of \`${shown(site)}\``],
    [{ url: "acme.com", sizes: long("desktop,w", "w") }, ["acme.com", "--sizes", long("desktop,w", "w")], `Unknown size: ${shown(long("w", "w"))}. Use desktop, mobile, iphone, iphone-medium, duo-outer, duo-inner, ipad, mac, chrome, full, mobile-full or WxH, each with an optional @scale`],
    [{ url: "acme.com", sizes: long("desktop@9", "0") }, ["acme.com", "--sizes", long("desktop@9", "0")], `${shown(long("desktop@9", "0"))}: a scale goes from 0.5 to 4`],
    [{ url: "acme.com", sizes: long("100x100@1.", "0") }, ["acme.com", "--sizes", long("100x100@1.", "0")], `${shown(long("100x100@1.", "0"))}: width and height go from 240 to 3840`],
    [{ command: "demo", url: "acme.com", background: long("red, x") }, ["demo", "acme.com", "--background", long("red, x")], `--background takes a colour, two colours for a gradient, or a picture file, not ${shown(long("red, x"))}`],
    [{ "pwa-check": long("ftp://acme.com/") }, ["--pwa-check", long("ftp://acme.com/")], `Not a web address: ${shown(long("ftp://acme.com/"))}`],
  ];
  for (const [object, argv, said] of cases) {
    const name = object.command === "demo" ? "easyscreenshotkit demo" : "easyscreenshotkit";
    const params = madeParams(object);
    assert.equal(params.status, 1, params.stderr.slice(0, 300));
    assert.equal(params.stderr, `${name}: ${said}\n`);
    assert.equal(params.call, null);
    // The check saves nothing, and takes no folder.
    const flags = kit(object["pwa-check"] ? argv : [...argv, "--out", path.join(dir, "cut-flags")]);
    assert.equal(flags.status, 1, flags.stderr.slice(0, 300));
    assert.equal(flags.stderr, `${name}: ${said}\n`);
    assert.ok(flags.stderr.length < 400, `${flags.stderr.length} characters`);
  }
  assert.ok(!fs.existsSync(path.join(dir, "cut-flags")));
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8").replace(/\s+/g, " ");
  assert.ok(readme.includes("an option's value in a refusal of its form, as an address, a page, a size or a colour the kit cannot read, is cut to at most 100 characters, every refusal is on one line, and the path of a file or a folder in a failure or in the words of a stopped run is named whole, with a line break in it written as `%0A`;"));
  assert.ok(readme.includes("while the words that refuse one for its form, as an address the kit cannot read or a page of another site, name it by its first 100 characters, as they name any value they refuse."));
});

test("the bin, required as makersmcp's and MakersMCP-Api's tests require it for its readers of options, runs nothing and changes nothing of the process: no run, no output, and UV_THREADPOOL_SIZE as it was", () => {
  const script = `const b = require(${JSON.stringify(CLI)}); process.stdout.write(JSON.stringify({ keys: Object.keys(b), threads: process.env.UV_THREADPOOL_SIZE ?? null }));`;
  const { UV_THREADPOOL_SIZE, ...base } = env;
  const r = spawnSync(process.execPath, ["-e", script, "acme.com", "--wat"], { cwd: dir, encoding: "utf8", env: base, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.deepEqual(JSON.parse(r.stdout), { keys: ["parse", "readArgv", "readObject", "build", "summary", "manifestTarget", "USAGE"], threads: null });
  // As a program it still sets it, as the cli test of 0.1.5 holds.
});

test("every value the parameters give is a value, never an option: an address that reads like --help, -h or --out=/tmp/x, a folder, a page, a selector, a steps file and a manifest that read like options", () => {
  // Each an address, which the work reads as a host of that name.
  for (const url of ["--help", "-h", "-v", "--out=/tmp/x", "--pwa-check=m.json", "demo", "--params", "-"]) {
    const r = madeParams({ url });
    assert.equal(r.status, 1, `${url}: ${r.stderr}`);
    assert.equal(r.call.first, url);
    assert.equal(r.stdout, "");
  }
  const r = madeParams({ url: "acme.com", out: "--json", page: ["--hide", "-x"], hide: ["--x"] });
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual([r.call.dir, r.call.extra, r.call.hide], ["--json", ["--hide", "-x"], ["--x"]]);
  const d = madeParams({ command: "demo", steps: "--steps", background: "--help.png" });
  assert.equal(d.status, 1, d.stderr);
  assert.deepEqual([d.call.steps, d.call.background], ["--steps", "--help.png"]);
  // A manifest named so is read as the check reads a name with no folder
  // and no ending of a manifest: an address.
  const c = madeParams({ "pwa-check": "--help" });
  assert.deepEqual(c.call.first, { url: "https://--help/" });
  const m = madeParams({ "pwa-check": "--help.json" });
  assert.deepEqual(m.call.first, { file: "--help.json" });
});

// The hostile set of I8.
const HOSTILE = ["$(id)", "`id`", ";id", "|id", "&&id", "$HOME", "${HOME}", "$$", "%h", "%n", "%%", "-h", "--help", "--out=/tmp/x", "-o/tmp/x", "-", "--", " -x", "\u{2212}x", "\u{ff0d}x", "a\nb", "a\rb", "a\tb", "'", '"', "\\", "{\\fs99}", "{\\p1}", "[Events]", "[Script Info]", "Dialogue:", "file '/etc/passwd'", "ffconcat version 1.0", "concat:/etc/passwd|x", "subfile,,start,0,end,0,,:/etc/passwd", "movie=/etc/passwd", "amovie=", "sendcmd=", "%d", "*", "?", "file:///etc/passwd", "javascript:", "data:", "chrome://", "about:", "<img src=x onerror=alert(1)>", "</script>", "../../etc/passwd", "\u{202e}"];

// The hostile set of I8 as it would run a program: each would make the
// marker where a shell read it, as the test first shows by giving each to
// sh. The first build of 0.2.0 held only that no marker was made, while no
// value of the set would have made one (its verify's should 6).
test("the hostile set of I8 in every member of the parameters: none is taken for an option, none runs anything, none reaches the terminal raw or adds a line, in the words of a refusal and in its JSON", { skip: process.platform === "win32" && "sh and touch" }, () => {
  const RAW = /[\u{0}-\u{8}\u{b}-\u{1f}\u{7f}-\u{9f}\u{2028}\u{2029}\u{202a}-\u{202e}]/u;
  const marker = path.join(dir, "ran");
  assert.match(marker, /^[\w/.-]+$/, "a marker's path a shell reads as one word");
  const RUNNING = [`$(touch ${marker})`, `\`touch ${marker}\``, `;touch ${marker}`, `|touch ${marker}`, `&&touch ${marker}`, `\ntouch ${marker}`, `$(touch\t${marker})`];
  for (const value of RUNNING) {
    // Read by a shell, as a command line it stood on would be, it runs.
    const ran = spawnSync("sh", ["-c", `: ${value}`], { encoding: "utf8" });
    assert.ok(fs.existsSync(marker), `${JSON.stringify(value)} makes no marker in sh: ${ran.stderr}`);
    fs.rmSync(marker);
  }
  for (const value of [...HOSTILE, ...RUNNING]) {
    for (const object of [{ url: value }, { url: "acme.com", out: value }, { url: "acme.com", page: [value] }, { url: "acme.com", hide: [value] }, { url: "acme.com", sizes: value }, { url: "acme.com", lang: value }, { url: "acme.com", theme: value }, { url: "acme.com", pages: value }, { command: "demo", url: "acme.com", steps: value }, { command: "demo", url: "acme.com", background: value }, { "pwa-check": value }, { url: "acme.com", [value]: 1 }]) {
      const r = madeParams({ ...object, json: true });
      assert.ok([1, 2].includes(r.status), `${JSON.stringify(object)}: ${r.stderr}`);
      // One line on stderr, which a value adds none to.
      assert.equal(r.stderr.split("\n").length, 2, `${JSON.stringify(object)}: ${r.stderr}`);
      assert.doesNotMatch(r.stderr.slice(0, -1), RAW, JSON.stringify(object));
      assert.doesNotMatch(r.stdout.trimEnd(), RAW, JSON.stringify(object));
      assert.ok(!fs.existsSync(marker));
      // A run let through has the value as it was given.
      if (r.call && object.out !== undefined) assert.equal(r.call.dir, value);
    }
  }
});

// The words of a run stopped by a signal, which ends next, went out in one
// write in 0.1.5: on a pipe that a reader had not emptied, as a full one,
// that write failed with EAGAIN where the pipe does not wait, as Node opens
// a run's stdout once the run wrote to it, and the words were lost. They go
// through writeAll now (outdir.js say()), which writes on as the reader
// takes what is there. Here the run's stdout is a named pipe the test fills
// first, opened by the run as it is once written to (fixtures/stdout-open.js),
// the run waits on a browser that never answers, and the test stops it with
// SIGTERM, then reads the pipe: the JSON of the stop comes whole after what
// filled it.
test("the words of a run stopped by a signal reach stdout whole through a pipe that was full when they came, as the reader takes what is there", { skip: process.platform === "win32" && "named pipes and signals" }, async () => {
  const fifo = path.join(dir, "stop-fifo");
  assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
  const { O_RDONLY, O_WRONLY, O_NONBLOCK } = fs.constants;
  const reader = fs.openSync(fifo, O_RDONLY | O_NONBLOCK);
  const writer = fs.openSync(fifo, O_WRONLY | O_NONBLOCK);
  let filled = 0;
  for (;;) {
    try {
      filled += fs.writeSync(writer, Buffer.alloc(4096, 0x2e));
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
      break;
    }
  }
  // A browser that starts, notes it, and never answers.
  const started = path.join(dir, "stop-started");
  const mute = write("stop-browser", `#!/bin/sh\necho started > '${started}'\nexec sleep 60\n`);
  fs.chmodSync(mute, 0o755);
  const out = path.join(dir, "stop-out");
  const child = spawn(process.execPath, ["--require", path.join(FIXTURES, "stdout-open.js"), CLI, "--params", "-"], { cwd: dir, env: { ...env, CHROME_PATH: mute }, stdio: ["pipe", writer, "pipe"] });
  fs.closeSync(writer);
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  child.stdin.end(JSON.stringify({ url: "http://127.0.0.1:9/", out, json: true }));
  const ended = new Promise((resolve) => child.on("close", (status, signal) => resolve({ status, signal })));
  for (let i = 0; i < 600 && !fs.existsSync(started); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(fs.existsSync(started), stderr);
  child.kill("SIGTERM");
  // The run is now writing into the full pipe; read it slowly.
  await new Promise((resolve) => setTimeout(resolve, 500));
  const chunks = [];
  const buf = Buffer.alloc(4096);
  for (const until = Date.now() + 60000; Date.now() < until; ) {
    let n;
    try {
      n = fs.readSync(reader, buf, 0, buf.length, null);
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
      await new Promise((resolve) => setTimeout(resolve, 20));
      continue;
    }
    if (!n) break;
    chunks.push(Buffer.from(buf.subarray(0, n)));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  fs.closeSync(reader);
  const end = await ended;
  assert.equal(end.signal, "SIGTERM", stderr);
  const read = Buffer.concat(chunks).toString("utf8");
  assert.equal(read.slice(0, filled), ".".repeat(filled));
  assert.deepEqual(JSON.parse(read.slice(filled)), { ok: false, error: "stopped. Nothing was saved." });
  assert.equal(stderr, "easyscreenshotkit: stopped. Nothing was saved.\n");
});
