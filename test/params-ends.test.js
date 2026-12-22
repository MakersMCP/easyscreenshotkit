"use strict";

// How a run ends where its words cannot all be written, as lib/params.js's
// header asks of a kit's main ((f) and (h)): a reader of stdout or stderr
// gone (EPIPE), a terminal gone (EIO) or a full disk (ENOSPC) ends the run
// with its own exit code and no trace of Node's, and a run whose words a
// reader never takes ends 10 s after it last took any (endInTime()). These
// are reframekit's tests of its main, with this kit's runs: a refusal of
// the parameters, one after flags, the help, the version, and a run that
// fails at its work, here at once for want of a browser.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");

const CLI = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "esk-ends-"));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, CHROME_PATH: path.join(dir, "no-chrome"), FFMPEG_PATH: path.join(dir, "no-ffmpeg") };
delete env.MAKERSMCP_REFUSE_ADDRESSES;
const write = (name, value) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
};

// Before 0.2.0 a write to a stdout or stderr whose reader went away ended
// the run in Node's trace of an unhandled 'error' event.
test("a refusal or a run whose reader went away ends with the kit's own exit code and no trace of Node's, stdout's reader or stderr's, as into | true: a refusal of the parameters asked for as JSON, one after flags, the help, the version and a run that fails at its work", async () => {
  const job = write("pipe-gone.json", { json: true, url: "acme.com", wat: 1 });
  const gone = (argv, closing) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, ...argv], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
      let stderr = "";
      if (closing === "stdout") {
        child.stdout.destroy();
        child.stderr.on("data", (d) => (stderr += d));
      } else {
        child.stderr.destroy();
        child.stdout.on("data", () => {});
      }
      child.on("close", (status) => resolve({ status, stderr }));
    });
  for (const [argv, status] of [[["--params-once", job], 2], [["acme.com", "--wat", "--json"], 2], [["--help"], 0], [["--version"], 0], [["http://127.0.0.1:9/", "--json", "--out", path.join(dir, "gone-out")], 1], [["demo", "http://127.0.0.1:9/", "--json", "--out", path.join(dir, "gone-demo")], 1]]) {
    for (const closing of ["stdout", "stderr"]) {
      const r = await gone(argv, closing);
      assert.equal(r.status, status, `${argv.join(" ")} with ${closing} gone: ${r.stderr}`);
      assert.doesNotMatch(r.stderr, /Unhandled 'error' event|EPIPE|node:internal/, `${argv.join(" ")} with ${closing} gone`);
    }
  }
  assert.ok(fs.existsSync(job));
});

// The run ended by process.exit() once each write was done, and at most
// 10 s after its start where a reader took none of them (outdir.js's
// endWith() until 0.2.0); it ends by its exit code now, and endInTime()
// ends it 10 s after a reader that takes none of its words last took any.
test("a run that ends by its exit code with words still held for a reader that takes none of them ends anyway once the reader has taken nothing for 10 s, as writeAll gives up, with its own exit code", async () => {
  // A manifest file of 3,000 screenshots that are not there: the check
  // fails, and its report asked for as JSON holds 1 MB.
  const manifest = write("held-words.webmanifest", { name: "Acme", screenshots: Array.from({ length: 3000 }, (_, i) => ({ src: `none-${i}.png`, sizes: "1920x1080", type: "image/png", form_factor: "wide" })) });
  const job = write("held-words.json", { "pwa-check": manifest, json: true });
  const child = spawn(process.execPath, [CLI, "--params", job], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pause();
  child.stderr.on("data", () => {});
  const began = Date.now();
  const bound = setTimeout(() => child.kill("SIGKILL"), 40000);
  const [status, signal] = await new Promise((resolve) => child.on("exit", (code, sig) => resolve([code, sig])));
  clearTimeout(bound);
  child.stdout.destroy();
  assert.deepEqual([status, signal], [1, null]);
  const spent = Date.now() - began;
  assert.ok(spent >= 9000 && spent < 30000, `${spent} ms`);
});

test("a write to stdout that fails ends the run with its own exit code and no trace of Node's: a terminal gone (EIO), as a pty closed on its other side gives, for a refusal, the help and the version, and a full disk (ENOSPC), as /dev/full gives, for the same", { skip: (process.platform !== "linux" && "/dev/full and a pty") || (spawnSync("python3", ["-c", "import os; os.openpty"]).status !== 0 && "no python3 to open a pty") }, () => {
  const job = write("write-fails.json", { json: true, url: "acme.com", wat: 1 });
  // A pty whose other side is closed before the kit starts: every write
  // to it fails with EIO.
  const GONE = "import os, subprocess, sys\nm, s = os.openpty()\nos.close(m)\np = subprocess.Popen(sys.argv[1:], stdin=subprocess.DEVNULL, stdout=s, stderr=subprocess.PIPE)\nos.close(s)\nerr = p.stderr.read()\nsys.stderr.buffer.write(err)\nsys.exit(p.wait() & 255)\n";
  const cases = [[["--params", job], 2, "easyscreenshotkit: Unknown option: --wat\n"], [["--help"], 0, ""], [["--version"], 0, ""]];
  for (const [argv, status, said] of cases) {
    const r = spawnSync("python3", ["-c", GONE, process.execPath, CLI, ...argv], { cwd: dir, env, encoding: "utf8", timeout: 60000 });
    assert.equal(r.status, status, `${argv.join(" ")} on a terminal gone: ${r.stderr}`);
    assert.equal(r.stderr, said, `${argv.join(" ")} on a terminal gone`);
  }
  // /dev/full, where every write fails with ENOSPC.
  for (const [argv, status, said] of cases) {
    const full = fs.openSync("/dev/full", "w");
    try {
      const r = spawnSync(process.execPath, [CLI, ...argv], { cwd: dir, env, encoding: "utf8", stdio: ["ignore", full, "pipe"], timeout: 60000 });
      assert.equal(r.status, status, `${argv.join(" ")} into /dev/full: ${r.stderr}`);
      assert.equal(r.stderr, said, `${argv.join(" ")} into /dev/full`);
    } finally {
      fs.closeSync(full);
    }
  }
});
