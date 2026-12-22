"use strict";

// lib/params.js as every kit of MakersMCP has it, reframekit's settled copy
// (reframekit 2367f18) but for KIT and HOW, through this kit: what becomes
// of a --params-once file, and of what takes its name, at each moment of a
// run, on this disk and on an NTFS disk by ntfs-3g, with the signals held
// across the removal; the private name it is moved aside to; the rules a
// file keeps on the descriptor opened, as for a file of another user put at
// the name; reads that fail, said in words; a text that is not UTF-8; stats
// as bigints; a close that fails; the period after a cut value; the items
// (a) to (h) a kit gives the file; and what a refusal shows of a value.
// These are reframekit's tests, with this kit's parameters and words: a
// run whose parameters are taken goes on to its work, which fails at once
// here for want of a browser (CHROME_PATH names nothing), with exit code 1.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");

const CLI = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
const PARAMS = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/params.js");
const FIXTURES = path.join(__dirname, "fixtures");

const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "esk-file-"));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const NO_CHROME = path.join(dir, "no-chrome");
const env = { ...process.env, CHROME_PATH: NO_CHROME, FFMPEG_PATH: path.join(dir, "no-ffmpeg") };
delete env.MAKERSMCP_REFUSE_ADDRESSES;
const HOW = 'give the parameters as one JSON object, like {"url": "https://acme.com", "out": "screenshots/acme"}';
// A file of parameters as the kit's words name it: its path cut after 100
// characters, as lib/params.js cuts it, which a long TMPDIR makes a test's
// paths reach.
const asNamed = (file) => require(PARAMS).cut(file);
const escapedRe = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const write = (name, value) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
};
const kit = (argv, options = {}) => spawnSync(process.execPath, [...(options.preload || []).flatMap((p) => ["--require", p]), CLI, ...argv], { cwd: options.cwd || dir, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL", input: options.input, env: { ...env, ...(options.env || {}) } });

// Parameters the kit takes: the run then fails at its work for want of a
// browser, before it makes its folder, with exit code 1 (TAKEN), in these
// words, which say what became of a --params-once file.
const OBJECT = { url: "http://127.0.0.1:9/", out: path.join(dir, "never-made") };
const TAKEN = 1;
const NO_BROWSER = `No Chrome, Chromium, Edge or Brave found: CHROME_PATH is ${NO_CHROME}, and there is no file there. Point CHROME_PATH at the program of a browser that runs, or unset it to use one installed on this machine`;
const failedWords = (file) => `easyscreenshotkit: ${NO_BROWSER}${file ? `, and ${asNamed(file)} was removed.` : "."}\n`;

// What becomes of a --params-once file, and of what takes its name, when it
// changes at each moment of a run: after the read, after take(), before
// the run renames it aside, once it is aside, and right before the private
// name is removed. Each case is a change (test/fixtures/swap.js SWAP_HOW)
// at a moment (SWAP_AT), and what the run then does: its exit code, the
// words of its refusal after the file's name, where it refuses, and what
// the name holds after.
const REMOVAL = (() => {
  const left = (file) => `, and ${asNamed(file)} was left as it was`;
  const changed = "changed while it was read, so the run is refused";
  const linked = "has another name too, a hard link or the short DOS name Windows gives a long name on NTFS, which would keep the parameters once this name went, so the run is refused";
  const anew = ": write the parameters to a new file, or keep this one with --params";
  const rewritten = "was changed while it was read, so the run is refused";
  const gone = "was taken away while it was read, so the run is refused";
  const cases = [];
  for (const at of ["close", "take", "aside", "look", "unlink"]) {
    const before = ["close", "take", "aside"].includes(at);
    for (const how of ["rename", "recreate", "fifo", "link", "folder"]) {
      // What a change at the name makes of it after: once the file is
      // aside, the name is free, and the run removes the file it read.
      if (!before) cases.push([at, how, TAKEN, null, how]);
      else if (how === "folder" && at === "aside") cases.push([at, how, 2, (file) => new RegExp(`^${escapedRe(changed)}, and what was at its name was left under the name \\.${escapedRe(path.basename(file))}\\.params-[0-9a-f]{32} beside it, as it could not be linked back \\(permission denied\\)$`), "aside"]);
      else cases.push([at, how, 2, (file) => `${changed}${left(file)}`, how]);
    }
    if (at !== "unlink") {
      cases.push([at, "hardlink", 2, (file) => `${linked}${left(file)}${anew}`, "kept"]);
      cases.push([at, "rewrite", 2, (file) => `${rewritten}${left(file)}`, "rewritten"]);
      cases.push([at, "remove", 2, () => gone, "nothing"]);
    }
  }
  // A change of mode, which changes the file's change time and no byte of
  // it, before the removal looks at it.
  for (const at of ["close", "take"]) cases.push([at, "chmod", 2, (file) => `${rewritten}${left(file)}`, "original"]);
  // A disk that will not let the run look at the file aside, or remove it:
  // the refusal says so, and what is aside is left there, or put back.
  cases.push(["look", "fail:EACCES", 2, (file) => new RegExp(`^could not be looked at once moved aside \\(permission denied\\), so the run is refused, and what was at its name was left under the name \\.${escapedRe(path.basename(file))}\\.params-[0-9a-f]{32} beside it$`), "aside-file"]);
  cases.push(["unlink", "fail:EBUSY", 2, (file) => `could not be removed (it is in use), so the run is refused${left(file)}: --params-once removes its file once it takes the parameters, so give one in a folder you may write to, or keep the file with --params`, "original"]);
  // A name taken again while the file was aside, which the file read cannot
  // be put back over: left at its private name, which the refusal gives.
  cases.push(["look", "rewrite,take", 2, (file) => new RegExp(`^${escapedRe(rewritten)}, and what was at its name was left under the name \\.${escapedRe(path.basename(file))}\\.params-[0-9a-f]{32} beside it, as the name was taken again meanwhile$`), "taken"]);
  // Out of reach of any look: a change to the private name in the instant
  // between the look and the removal, as a rewrite, goes with the file.
  cases.push(["unlink", "rewrite", TAKEN, null, "nothing"]);
  // The file aside taken away in the instant before its removal, or
  // before its link back: no word of a file left there.
  cases.push(["unlink", "remove", 2, () => gone, "nothing"]);
  cases.push(["look,link", "rewrite;remove", 2, () => gone, "nothing"]);
  // A disk without hard links, FAT or exFAT, which refuses the link back
  // (EPERM on Linux; Windows's ERROR_INVALID_FUNCTION comes as EISDIR):
  // the file left at its private name, in words true there.
  for (const code of ["EPERM", "EISDIR"]) cases.push(["look,link", `rewrite;fail:${code}`, 2, (file) => new RegExp(`^${escapedRe(rewritten)}, and what was at its name was left under the name \\.${escapedRe(path.basename(file))}\\.params-[0-9a-f]{32} beside it, as it could not be linked back \\(the disk takes no hard links, as FAT and exFAT disks do not\\)$`), "aside-text"]);
  // A signal in the instant of the removal, as Ctrl-C or a supervisor
  // sends one: the removal ends first, then the run ends by the signal,
  // with nothing left under a private name.
  for (const at of ["aside", "look", "unlink"]) cases.push([at, "signal", "SIGTERM", null, "nothing"]);
  return cases;
})();

// Each case of REMOVAL in `folder`, given what that disk can make (`can`, a
// Set of the changes it takes), each checked as it says.
function removals(folder, can) {
  const swap = path.join(FIXTURES, "swap.js");
  const text = '{"url": "http://127.0.0.1:9/new"}';
  let n = 0;
  for (const [at, kind, status, words, after] of REMOVAL) {
    const [how, code = ""] = kind.split(":");
    if (!how.split(/[;,]/).every((h) => can.has(h))) continue;
    const file = path.join(folder, `job-${++n}.json`);
    fs.writeFileSync(file, JSON.stringify(OBJECT));
    const other = path.join(folder, `other-${n}.json`);
    if (how === "rename") fs.writeFileSync(other, JSON.stringify({ url: "http://127.0.0.1:9/other" }));
    if (how === "link") fs.writeFileSync(other, "{}");
    const label = `${at} ${kind}`;
    const r = kit(["--params-once", file], { preload: [swap], cwd: folder, env: { SWAP_AT: at, SWAP_HOW: how, SWAP_CODE: code, SWAP_FROM: other, SWAP_TO: file, SWAP_TEXT: text } });
    if (status === "SIGTERM") assert.deepEqual([r.status, r.signal], [null, "SIGTERM"], `${label}: ${r.stderr}`);
    else {
      assert.equal(r.signal, null, `${label}: held`);
      assert.equal(r.status, status, `${label}: ${r.stderr}`);
    }
    // A run that removed the file goes on to its work, whose failure says
    // the file was removed.
    if (status === TAKEN) assert.equal(r.stderr, failedWords(file), label);
    if (words) {
      const said = words(file);
      const line = r.stderr.replace(/\n$/, "");
      const prefix = `easyscreenshotkit: --params-once ${asNamed(file)} `;
      assert.ok(line.startsWith(prefix), `${label}: ${line}`);
      if (said instanceof RegExp) assert.match(line.slice(prefix.length), said, label);
      else assert.equal(line.slice(prefix.length), said, label);
    }
    // What the name holds after, and what is left aside.
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    const asides = fs.readdirSync(folder).filter((name) => name.startsWith(`.${path.basename(file)}.params-`));
    if (["nothing", "aside", "aside-file", "aside-text"].includes(after)) assert.equal(st, undefined, `${label}: the name holds something`);
    else if (after === "original") assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), OBJECT, label);
    else if (after === "rename") assert.match(fs.readFileSync(file, "utf8"), /\/other"/, label);
    else if (after === "recreate" || after === "rewritten" || after === "taken") assert.equal(fs.readFileSync(file, "utf8"), text, label);
    else if (after === "fifo") assert.ok(st.isFIFO(), label);
    else if (after === "link") assert.ok(st.isSymbolicLink(), label);
    else if (after === "folder") assert.ok(st.isDirectory(), label);
    else if (after === "kept") {
      assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), OBJECT, label);
      assert.deepEqual(JSON.parse(fs.readFileSync(other, "utf8")), OBJECT, label);
    }
    // Aside: a folder that takes no link, or a file whose name was taken
    // again; else nothing is left at a private name.
    assert.equal(asides.length, ["aside", "aside-file", "aside-text", "taken"].includes(after) ? 1 : 0, `${label}: ${asides.join(", ")}`);
    if (after === "taken" || after === "aside-text") assert.equal(fs.readFileSync(path.join(folder, asides[0]), "utf8"), text, label);
    if (after === "aside-file") assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder, asides[0]), "utf8")), OBJECT, label);
  }
  assert.ok(!fs.existsSync(OBJECT.out), "a run made its folder");
  return n;
}

// The first build of 0.2.0 removed the file by its name once it had read
// it, with unlink(), whatever stood at the name then: a file put there
// meanwhile, a second name of the file, or the file written anew in place,
// and a signal in that instant could end the run halfway.
test("a --params-once file is removed only as it was read, whatever changes at its name or in it, at each moment of the run, on this disk: before the run moves it aside, what took the name is left and the run refused in true words, and a second name or a rewrite in place refuses it too; once it is aside, what is put at the free name is left alone and the file read removed; what cannot be put back is left aside under the private name the refusal gives; a signal in that instant ends the run once the removal is over; and two runs given one file remove it once", { skip: process.platform === "win32" && "named pipes, links and signals" }, async () => {
  const folder = path.join(dir, "removals");
  fs.mkdirSync(folder);
  const n = removals(folder, new Set(["rename", "recreate", "fifo", "link", "folder", "hardlink", "rewrite", "remove", "take", "chmod", "fail", "signal"]));
  assert.equal(n, REMOVAL.length);
  // Two runs given one file, at once: one removes it, the other finds it
  // gone, and nothing is left aside.
  const both = path.join(folder, "both.json");
  fs.writeFileSync(both, JSON.stringify(OBJECT));
  const runs = [0, 1].map(() => spawn(process.execPath, [CLI, "--params-once", both], { cwd: folder, env, stdio: ["ignore", "ignore", "pipe"] }));
  const results = await Promise.all(
    runs.map(
      (child) =>
        new Promise((resolve) => {
          let stderr = "";
          child.stderr.on("data", (d) => (stderr += d));
          child.on("close", (status) => resolve({ status, stderr }));
        }),
    ),
  );
  assert.deepEqual(results.map((x) => x.status).sort(), [TAKEN, 2], JSON.stringify(results));
  const refused = results.find((x) => x.status === 2).stderr;
  assert.ok([`easyscreenshotkit: --params-once ${asNamed(both)} was taken away while it was read, so the run is refused\n`, `easyscreenshotkit: Cannot read ${asNamed(both)}: no such file\n`].includes(refused), refused);
  assert.ok(!fs.existsSync(both));
  assert.deepEqual(fs.readdirSync(folder).filter((name) => name.startsWith(".both.json.params-")), []);
});

test("the private name a --params-once file is moved aside to is drawn again while a file has it, as rename() would replace that file, and where every draw meets one the run is refused and the file left", () => {
  const random = path.join(FIXTURES, "random.js");
  const hex = "ab".repeat(16);
  for (const [times, status] of [[1, TAKEN], [99, 2]]) {
    const folder = path.join(dir, `drawn-${times}`);
    fs.mkdirSync(folder);
    const job = path.join(folder, "job.json");
    fs.writeFileSync(job, JSON.stringify(OBJECT));
    // A file of someone's at the first name drawn.
    const theirs = path.join(folder, `.job.json.params-${hex}`);
    fs.writeFileSync(theirs, "theirs");
    const r = kit(["--params-once", job], { preload: [random], cwd: folder, env: { RANDOM_HEX: hex, RANDOM_TIMES: String(times) } });
    assert.equal(r.status, status, r.stderr);
    assert.equal(fs.readFileSync(theirs, "utf8"), "theirs");
    if (status === TAKEN) {
      assert.equal(r.stderr, failedWords(job));
      assert.ok(!fs.existsSync(job));
    } else {
      assert.equal(r.stderr, `easyscreenshotkit: --params-once ${asNamed(job)} could not be moved aside to be removed, so the run is refused, and ${asNamed(job)} was left as it was\n`);
      assert.ok(fs.existsSync(job));
    }
  }
});

test("the private name a --params-once file is moved aside to stays within every disk's bound of a name, the file's own name in it cut to 32 bytes of UTF-8 at a character: a name of 217 bytes and one of 253 are removed, and the private name of each, left aside where the name was taken again, holds the start of the name, 73 bytes at most", { skip: process.platform === "win32" && "a name of 253 bytes" }, () => {
  const folder = path.join(dir, "long-names");
  fs.mkdirSync(folder);
  const swap = path.join(FIXTURES, "swap.js");
  // 53 and 62 clapper boards of 4 bytes each, and 20 characters of 3.
  for (const [name, start] of [[`${"\u{1F3AC}".repeat(53)}.json`, "\u{1F3AC}".repeat(8)], [`${"\u{1F3AC}".repeat(62)}.json`, "\u{1F3AC}".repeat(8)], [`${"字".repeat(20)}.json`, "字".repeat(10)]]) {
    const job = path.join(folder, name);
    fs.writeFileSync(job, JSON.stringify(OBJECT));
    const r = kit(["--params-once", job], { cwd: folder });
    assert.equal(r.status, TAKEN, `${Buffer.byteLength(name)} bytes: ${r.stderr}`);
    assert.deepEqual(fs.readdirSync(folder), []);
    // Left aside, as where the name was taken again meanwhile.
    fs.writeFileSync(job, JSON.stringify(OBJECT));
    const kept = kit(["--params-once", job], { preload: [swap], cwd: folder, env: { SWAP_AT: "look", SWAP_HOW: "rewrite,take", SWAP_TO: job } });
    assert.equal(kept.status, 2, kept.stderr);
    const asides = fs.readdirSync(folder).filter((x) => x !== name);
    assert.equal(asides.length, 1, asides.join(", "));
    assert.match(asides[0], new RegExp(`^\\.${start}\\.params-[0-9a-f]{32}$`, "u"));
    assert.ok(Buffer.byteLength(asides[0]) <= 73, asides[0]);
    assert.ok(kept.stderr.includes(`under the name ${asides[0]} beside it, as the name was taken again meanwhile`), kept.stderr);
    for (const x of fs.readdirSync(folder)) fs.rmSync(path.join(folder, x));
  }
});

test("on an NTFS disk by ntfs-3g, which keeps a removed open file under a hidden name until it is closed, a --params-once file is removed as on any other, with nothing left behind once the run is over, and each change at each moment of the run is met as there", { skip: (process.platform !== "linux" && "ntfs-3g is Linux's here") || (["mkntfs", "ntfs-3g", "fusermount"].some((tool) => spawnSync("sh", ["-c", `command -v ${tool}`]).status !== 0) && "mkntfs, ntfs-3g or fusermount is not on this system") }, (t) => {
  const image = path.join(dir, "ntfs.img");
  const mount = path.join(dir, "ntfs");
  fs.mkdirSync(mount);
  fs.closeSync(fs.openSync(image, "w"));
  fs.truncateSync(image, 24 * 1048576);
  const made = spawnSync("mkntfs", ["-F", "-f", "-Q", image], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const mounted = spawnSync("ntfs-3g", ["-o", `uid=${process.getuid()},gid=${process.getgid()}`, image, mount], { encoding: "utf8" });
  if (mounted.status !== 0) {
    t.skip(`ntfs-3g could not mount the image here: ${mounted.stderr.trim()}`);
    return;
  }
  // Whether the image is mounted at `mount`, as the system's table says.
  const isMounted = () => fs.readFileSync("/proc/self/mountinfo", "utf8").split("\n").some((line) => (line.split(" ")[4] || "").replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8))) === mount);
  try {
    // A plain run: the file removed, and no hidden name left after.
    const job = path.join(mount, "job.json");
    fs.writeFileSync(job, JSON.stringify(OBJECT));
    const r = kit(["--params-once", job], { cwd: mount });
    assert.equal(r.status, TAKEN, r.stderr);
    assert.equal(r.stderr, failedWords(job));
    assert.deepEqual(fs.readdirSync(mount), []);
    // Each change at each moment, of those this disk can make: ntfs-3g
    // mounted without its permissions keeps no mode, so a chmod changes
    // nothing there, and it may make no named pipe.
    const can = new Set(["rename", "recreate", "link", "folder", "hardlink", "rewrite", "remove", "take", "fail", "signal"]);
    const fifo = path.join(mount, "fifo-probe");
    if (spawnSync("mkfifo", [fifo]).status === 0) {
      can.add("fifo");
      fs.rmSync(fifo);
    }
    const n = removals(mount, can);
    assert.ok(n >= REMOVAL.length - 7, `${n} cases`);
    assert.deepEqual(fs.readdirSync(mount).filter((name) => name.startsWith(".fuse_hidden")), []);
    // A long name with the short DOS name Windows gives one, which ntfs-3g
    // counts as a second name: refused in words true there, and left.
    const python = spawnSync("python3", ["-c", "import os; os.setxattr"]).status === 0;
    if (python) {
      const long = path.join(mount, "jobparameters.json");
      fs.writeFileSync(long, JSON.stringify(OBJECT));
      const named = spawnSync("python3", ["-c", "import os, sys; os.setxattr(sys.argv[1], 'system.ntfs_dos_name', b'JOBPAR~1.JSO', follow_symlinks=False)", long], { encoding: "utf8" });
      assert.equal(named.status, 0, named.stderr);
      const dos = kit(["--params-once", long], { cwd: mount });
      assert.equal(dos.status, 2, dos.stderr);
      assert.equal(dos.stderr, `easyscreenshotkit: --params-once ${asNamed(long)} has another name too, a hard link or the short DOS name Windows gives a long name on NTFS, which would keep the parameters once this name went, so the run is refused, and ${asNamed(long)} was left as it was: write the parameters to a new file, or keep this one with --params\n`);
      assert.ok(fs.existsSync(long));
    } else t.diagnostic("no python3 with os.setxattr here: the short DOS name is not tried");
  } finally {
    const off = spawnSync("fusermount", ["-u", mount], { encoding: "utf8" });
    // Unmounted, or the test fails saying so, as a mount left would hold
    // the test's folder.
    assert.ok(!isMounted(), `the NTFS image is still mounted at ${mount}: ${off.stderr.trim()}`);
  }
});

// A regular file of another user that this user may read: one of the
// system's, or, for root, one root gives to user 1; null where none is.
function otherUsersFile() {
  if (typeof process.getuid !== "function") return null;
  if (process.getuid() === 0) {
    const file = path.join(dir, "root-gave.json");
    fs.writeFileSync(file, "{}");
    fs.chownSync(file, 1, 1);
    return file;
  }
  return (
    ["/etc/passwd", "/etc/hosts", "/etc/hostname"].find((file) => {
      try {
        fs.accessSync(file, fs.constants.R_OK);
        const st = fs.lstatSync(file);
        return st.isFile() && st.uid !== process.getuid();
      } catch {
        return false;
      }
    }) || null
  );
}

// The test below reaches its case only where the disk hands a new file the
// inode number of one just removed at once, as ext4 does and tmpfs need
// not; this one reaches it on every run, as reframekit's 014c5e4 does: at
// the kit's open, test/fixtures/same-ino.js makes a named pipe at the name
// or opens another user's file in its place, and gives the descriptor's
// fstat the dev and ino the look at the name gave, so only the kind and
// the owner of what was opened can refuse it. The first build of 0.2.0
// checked the rules on the name alone.
test("the rules a file of parameters keeps hold for the descriptor opened on every run, as where a disk hands a new file a removed one's inode number: a named pipe and another user's file opened at the name in place of the file looked at, given its dev and ino by a preload, are refused for their kind and their owner, and the name is left as it was", { skip: process.platform === "win32" && "named pipes and owners as POSIX has them" }, (t) => {
  const same = path.join(FIXTURES, "same-ino.js");
  const run = (job, as) => kit(["--params-once", job], { preload: [same], env: { SAME_INO_NAME: job, SAME_INO_AS: as } });
  // A named pipe made at the name.
  const piped = write("same-ino-fifo.json", OBJECT);
  const r = run(piped, "fifo");
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.stderr, `easyscreenshotkit: --params-once ${asNamed(piped)} is a named pipe, not a file, and ${asNamed(piped)} was left as it was\n`);
  assert.ok(fs.lstatSync(piped).isFIFO());
  // Another user's file, opened in the place of the one looked at.
  const theirs = otherUsersFile();
  if (!theirs) {
    t.diagnostic("no file of another user that this user may read here: the owner is not tried");
    return;
  }
  const job = write("same-ino-owner.json", OBJECT);
  const before = fs.readFileSync(job);
  const o = run(job, theirs);
  assert.equal(o.status, 2, o.stderr);
  assert.equal(o.stderr, `easyscreenshotkit: --params-once ${asNamed(job)} belongs to another user: easyscreenshotkit reads parameters only from a file of the user it runs as, and ${asNamed(job)} was left as it was\n`);
  assert.ok(fs.readFileSync(job).equals(before));
});

// Why no user namespace can be made here in which root gives a file to
// another user, or null where one can: unshare --map-auto maps this user's
// subordinate ids, and root there needs CAP_CHOWN, which Ubuntu 24.04's
// AppArmor rule for unprivileged user namespaces takes away, as on
// GitHub's ubuntu-24.04 runners, where reframekit's chown failed with
// EPERM (its first CI on main, 2026-12-16).
function noOtherUser() {
  if (process.platform !== "linux") return "user namespaces are Linux's";
  const probe = path.join(dir, "userns-probe");
  const r = spawnSync("unshare", ["--user", "--map-auto", "--map-root-user", process.execPath, "-e", "const fs = require('node:fs'); const f = process.argv[1]; fs.writeFileSync(f, ''); try { fs.chownSync(f, 1, 1); } finally { fs.rmSync(f); }", probe], { encoding: "utf8", timeout: 60000, killSignal: "SIGKILL" });
  fs.rmSync(probe, { force: true });
  if (r.error) return `unshare could not be run here (${r.error.code})`;
  if (r.status === 0) return null;
  const said = r.stderr.split("\n").map((line) => line.trim()).find((line) => /^(unshare|Error):/.test(line)) || `exit ${r.status}`;
  return `no user namespace here in which root may give a file to another user: ${said.replace(` '${probe}'`, "").slice(0, 160)}`;
}

test("the rules a file of parameters keeps, a regular file of this user's of 64 MiB at most, hold for the file opened, not only the name looked at: a file of another user, readable to all, put at the name between the look and the open, which ext4 gives the inode number of the one removed, is refused for its owner and left, in a user namespace where root inside may give a file to another user", { skip: noOtherUser() || false }, (t) => {
  const folder = path.join(dir, "other-user");
  fs.mkdirSync(folder);
  const job = path.join(folder, "job.json");
  fs.writeFileSync(job, JSON.stringify(OBJECT));
  // Before the run opens the name: the file removed and made again, until
  // the new one has the number of the one removed, given to user 1.
  const hook = path.join(folder, "hook.js");
  const marks = path.join(folder, "reused");
  fs.writeFileSync(
    hook,
    `"use strict";
const fs = require("node:fs");
const open = fs.openSync;
let done = false;
fs.openSync = function (name, ...rest) {
  if (!done && String(name) === ${JSON.stringify(job)}) {
    done = true;
    const ino = fs.lstatSync(name).ino;
    fs.unlinkSync(name);
    for (let i = 0; i < 200; i++) {
      fs.writeFileSync(name, '{"url": "http://127.0.0.1:9/theirs"}');
      if (fs.lstatSync(name).ino === ino) {
        fs.writeFileSync(${JSON.stringify(marks)}, "yes");
        break;
      }
      fs.renameSync(name, name + "." + i);
    }
    // Readable to all, whatever the umask there, so the kit opens it and
    // the rule of the owner on the descriptor opened is what refuses it.
    fs.chmodSync(name, 0o644);
    fs.chownSync(name, 1, 1);
  }
  return open.call(this, name, ...rest);
};
`,
  );
  const r = spawnSync("unshare", ["--user", "--map-auto", "--map-root-user", process.execPath, "--require", hook, CLI, "--params-once", job], { cwd: folder, encoding: "utf8", timeout: 60000, killSignal: "SIGKILL", env });
  if (!fs.existsSync(marks)) {
    t.skip("this disk gave the new file another inode number, as tmpfs can: the case is not reached");
    return;
  }
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.stderr, `easyscreenshotkit: --params-once ${asNamed(job)} belongs to another user: easyscreenshotkit reads parameters only from a file of the user it runs as, and ${asNamed(job)} was left as it was\n`);
  assert.ok(fs.existsSync(job));
});

test("a read that fails is said in words, never in Node's own, a text that is not UTF-8 is refused before any removal, and the stats a file is tied by are bigints, so two file ids that differ past 2 ** 53 are told apart", { skip: process.platform !== "linux" && "reads /proc" }, () => {
  // /proc's files, which the system will not read as files.
  for (const [file, said] of [["/proc/self/mem", "it gave an input or output error"], ["/proc/self/pagemap", "it cannot be read as a file"]]) {
    const r = kit(["--params", file]);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easyscreenshotkit: Cannot read ${file}: ${said}\n`);
  }
  // Latin-1, as a name typed on another system: no name read in its place.
  const latin = path.join(dir, "latin.json");
  fs.writeFileSync(latin, Buffer.from('{"url": "http://caf\xe9.example/"}', "latin1"));
  const r = kit(["--params-once", latin]);
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.stderr, `easyscreenshotkit: --params-once ${asNamed(latin)} is not UTF-8 text: ${HOW}, and ${asNamed(latin)} was left as it was\n`);
  assert.ok(fs.existsSync(latin));
  const stdin = kit(["--params", "-"], { input: Buffer.from('{"url": "http://caf\xe9.example/"}', "latin1") });
  assert.equal(stdin.status, 2, stdin.stderr);
  assert.equal(stdin.stderr, `easyscreenshotkit: What --params - read on stdin is not UTF-8 text: ${HOW}\n`);
  // File ids past 2 ** 53, as NTFS gives, that differ only in their low
  // bits: one for the name looked at, the next for the file opened.
  const lie = path.join(dir, "ino-lie.js");
  const job = write("ino.json", OBJECT);
  fs.writeFileSync(
    lie,
    `"use strict";
const fs = require("node:fs");
const { lstatSync, fstatSync, openSync } = fs;
let fd = null;
const big = (st, ino) => { st.ino = typeof st.ino === "bigint" ? ino : Number(ino); return st; };
fs.openSync = function (name, ...rest) { const got = openSync.call(this, name, ...rest); if (String(name) === ${JSON.stringify(job)}) fd = got; return got; };
fs.lstatSync = function (name, ...rest) { const st = lstatSync.call(this, name, ...rest); return String(name) === ${JSON.stringify(job)} && st ? big(st, 2n ** 60n + 1n) : st; };
fs.fstatSync = function (of, ...rest) { const st = fstatSync.call(this, of, ...rest); return of === fd ? big(st, 2n ** 60n + 2n) : st; };
`,
  );
  const told = kit(["--params-once", job], { preload: [lie] });
  assert.equal(told.status, 2, told.stderr);
  assert.equal(told.stderr, `easyscreenshotkit: --params-once ${asNamed(job)} changed while it was opened, so it is not read, and ${asNamed(job)} was left as it was\n`);
});

test("what the system said of a file is told in words, never as a bare code, and a loop of links on a name's way is told from a link at the name", () => {
  const { why } = require(PARAMS);
  for (const [code, words] of [
    ["ENOENT", "no such file"],
    ["ENOTDIR", "no such file"],
    ["ENAMETOOLONG", "its path or a name in it is too long"],
    ["EACCES", "permission denied"],
    ["EPERM", "permission denied"],
    ["EISDIR", "it is a folder"],
    ["EROFS", "the disk is read-only"],
    ["EBUSY", "it is in use"],
    ["EIO", "it gave an input or output error"],
    ["EMFILE", "too many files are open"],
    ["ENOSPC", "no space is left on the disk"],
    ["EXDEV", "the system refused it (EXDEV)"],
  ]) assert.equal(why(Object.assign(new Error("x"), { code })), words, code);
  assert.equal(why(Object.assign(new Error("x"), { code: "ELOOP" })), "it is a link");
  assert.equal(why(Object.assign(new Error("x"), { code: "ELOOP" }), true), "its path goes round through links");
});

test("a close of the file of parameters that fails, as on a disk gone, never takes the place of the run's own words: a run with --params and with --params-once goes on, and a refusal keeps its words and what became of the file", () => {
  const hook = path.join(dir, "close-fails.js");
  fs.writeFileSync(
    hook,
    `"use strict";
const fs = require("node:fs");
const { openSync, closeSync } = fs;
const held = new Set();
fs.openSync = function (name, ...rest) {
  const fd = openSync.call(this, name, ...rest);
  if (/close-fails-[a-z-]+\\.json$/.test(String(name))) held.add(fd);
  return fd;
};
fs.closeSync = function (fd) {
  closeSync.call(this, fd);
  if (held.delete(fd)) throw Object.assign(new Error("EIO: i/o error, close"), { code: "EIO", errno: -5, syscall: "close" });
};
`,
  );
  for (const flag of ["--params", "--params-once"]) {
    const job = write(`close-fails-${flag.slice(2)}.json`, OBJECT);
    const r = kit([flag, job], { preload: [hook] });
    assert.equal(r.status, TAKEN, `${flag}: ${r.stderr}`);
    assert.equal(r.stderr, failedWords(flag === "--params-once" ? job : null), flag);
    assert.equal(fs.existsSync(job), flag === "--params", flag);
    const wat = write(`close-fails-wat-${flag.slice(2)}.json`, { url: "acme.com", wat: 1 });
    const refused = kit([flag, wat], { preload: [hook] });
    assert.equal(refused.status, 2, refused.stderr);
    assert.equal(refused.stderr, `easyscreenshotkit: Unknown option: --wat${flag === "--params-once" ? `, and ${asNamed(wat)} was left as it was` : ""}\n`);
    assert.ok(fs.existsSync(wat));
  }
});

test("a value cut() cut that ends a sentence keeps its dots, and the sentence its one period after the words of what became of a --params-once file: removed, and left as it was", async () => {
  const { removedWords, takeParams, paramsForm } = require(PARAMS);
  const form = { flag: "--params-once", value: "job.json" };
  assert.equal(removedWords("Not taken: 999....", form), "Not taken: 999..., and job.json was removed.");
  assert.equal(removedWords("Not taken: 999...", form), "Not taken: 999..., and job.json was removed");
  assert.equal(removedWords("Not taken.", form), "Not taken, and job.json was removed.");
  assert.equal(removedWords("Not taken", form), "Not taken, and job.json was removed");
  const job = write("cut-period.json", { url: "acme.com" });
  await assert.rejects(
    takeParams(paramsForm(["--params-once", job], new Set()), () => {
      throw new Error(`Not taken: ${"9".repeat(100)}....`);
    }),
    { message: `Not taken: ${"9".repeat(100)}..., and ${asNamed(job)} was left as it was.` },
  );
  assert.ok(fs.existsSync(job));
});

test("params.js says at its top what a kit gives it, (a) to (h), so another kit takes the file as it is but for KIT and HOW: notFile() is given a stat of bigints, spellingAt() keeps the usage from a refusal of the parameters, the kit's own signal listeners come once the parameters are taken, every write error is quiet, writeAll() cannot give up on a blocking descriptor, and main ends by its exit code, never by process.exit() after writing; and this kit gives each", () => {
  const source = fs.readFileSync(PARAMS, "utf8");
  const head = source.slice(0, source.indexOf('const fs = require("node:fs");'));
  // The comment's lines as one text.
  const flat = head.replace(/\s*\n\/\/\s*/g, " ");
  for (const item of [
    "(a) ./errors, exporting ArgumentError(message)",
    "notFile(stat), what a file is that is no regular file or folder in words, for a stat of bigints (its methods, as isFIFO(), work on one; arithmetic on stat.mode throws)",
    "(b) paramsForm(argv, valued)",
    "spellingAt(argv, valued), which tells a run of the parameters even where paramsForm() threw, so its refusal comes without the usage of the flags.",
    "(c) to takeParams(), a take() that is synchronous",
    "(d) once takeParams() resolves",
    "and the kit's own listeners for SIGINT, SIGTERM and SIGHUP, as takeParams() holds those signals across the removal and sends the first that came again once it is over",
    "(e) every message printed with its control characters escaped",
    "(f) first thing in main, before any write: listeners for 'error' on process.stdout and process.stderr that throw nothing, so a reader gone (EPIPE), a terminal gone (EIO) or a full disk (ENOSPC) ends the run with its own exit code and no trace of Node's;",
    "writeAll() cannot give up on a descriptor that stays blocking: a terminal (one stopped by Ctrl-S holds it), a file and a pipe on Windows.",
    "(g) none of the old API",
    "(h) main ends by process.exitCode and return, never by process.exit() after writing, which cuts what a pipe has not taken yet (64 KiB);",
  ]) assert.ok(flat.includes(item), item);
  assert.ok(flat.indexOf("(g) ") < flat.indexOf("(h) "), "(g) before (h)");
  // Nothing of this kit's but its name and its example.
  const rest = source.replace(/^const KIT = .*$/m, "").replace(/^const HOW = .*$/m, "");
  assert.doesNotMatch(rest, /screenshot|acme|demo|manifest/i);
  // (a) notFile() with a stat of bigints, the kit's own exit code kept.
  const { ArgumentError, notFile } = require("../skills/easyscreenshotkit/scripts/lib/errors");
  assert.equal(new ArgumentError("x").exitCode, 2);
  const fifo = path.join(dir, "header-fifo");
  if (process.platform !== "win32") {
    assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
    assert.equal(notFile(fs.lstatSync(fifo, { bigint: true })), "a named pipe");
  }
  assert.equal(notFile(fs.lstatSync(dir, { bigint: true })), null);
  // (f), (g) and (h) in the kit's main: the listeners first, none of the
  // old API, and no process.exit() after a write in main or its failure.
  const bin = fs.readFileSync(CLI, "utf8");
  const main = bin.slice(bin.indexOf("async function main() {"));
  assert.ok(main.indexOf('stream.on("error"') > 0 && main.indexOf('stream.on("error"') < main.indexOf("process.argv"), "the listeners come first in main");
  for (const old of ["readParams", "fileFate", "refusalWords", "err.form", "err.once", "endWith"]) assert.ok(!bin.includes(old), old);
  const failed = bin.slice(bin.indexOf("function failed("), bin.indexOf("\n}\n", bin.indexOf("function failed(")));
  assert.doesNotMatch(`${failed}${main}`, /process\.exit\(/);
  // Main's end first of all sets the bound for a reader that takes nothing,
  // and then lets no name still looked up hold the process.
  assert.match(bin, /main\(\)\.finally\(\(\) => \{\s*require\("\.\/lib\/params"\)\.endInTime\(\);\s*endPastLookups\(\);\s*\}\);/);
});

// A list or an object whose reads are counted: each member read that the
// list or the object holds.
function counted(target) {
  let reads = 0;
  const proxy = new Proxy(target, {
    get(t, key, receiver) {
      if (key !== "length" && Object.hasOwn(t, key)) reads++;
      return Reflect.get(t, key, receiver);
    },
  });
  return [proxy, () => reads];
}

test("a refusal writes only the head of the value it shows: no list of all its characters, no JSON text of all of it, and no member of a list or an object read past what the message shows", () => {
  const { readObject, build } = require(CLI);
  const { cut, cutJson } = require(PARAMS);
  const big = "a".repeat(4 * 1048576);
  // The longest list Array.from made and the longest text JSON.stringify
  // wrote while the kit read each object and refused it.
  const longest = { from: 0, json: 0 };
  const { from } = Array;
  const { stringify } = JSON;
  Array.from = function (...args) {
    const made = from.apply(this, args);
    longest.from = Math.max(longest.from, made.length);
    return made;
  };
  JSON.stringify = function (...args) {
    const text = stringify.apply(this, args);
    longest.json = Math.max(longest.json, typeof text === "string" ? text.length : 0);
    return text;
  };
  try {
    for (const [object, said] of [
      [{ url: big }, `The address given is 4194304 bytes, longer than the 8192 easyscreenshotkit reads: ${"a".repeat(100)}...`],
      [{ [big]: 1 }, `Unknown option: --${"a".repeat(100)}...`],
      [{ command: big }, `command takes demo, or is left out for the screenshots and for --pwa-check, not "${"a".repeat(59)}...`],
      [{ url: "acme.com", page: ["/a", { x: big }] }, `--page takes a text or a list of texts, not ["/a",{"x":"${"a".repeat(48)}...`],
      [{ url: { [big]: 1 } }, `url takes the website's address as a text, not {"${"a".repeat(58)}...`],
      [{ url: "acme.com", lang: big }, `--lang takes a language code such as tr or pt-BR, not ${"a".repeat(100)}...`],
    ]) {
      assert.throws(() => build(readObject(object)), (err) => err.message === said, said);
    }
  } finally {
    Array.from = from;
    JSON.stringify = stringify;
  }
  assert.ok(longest.from <= 1000, `Array.from made a list of ${longest.from}`);
  assert.ok(longest.json <= 1000, `JSON.stringify wrote ${longest.json} characters`);
  // A list and an object of many members: the members past the message's
  // head are never read.
  const [list, listReads] = counted(new Array(1000000).fill(1));
  assert.equal(cutJson(list, 60), `[${"1,".repeat(29)}1...`);
  assert.ok(listReads() < 100, `${listReads()} items read`);
  const members = Object.fromEntries(Array.from({ length: 100000 }, (_, i) => [`k${i}`, 1]));
  const [object, objectReads] = counted(members);
  assert.equal(cutJson(object, 60), cut(JSON.stringify(members), 60));
  assert.ok(objectReads() < 100, `${objectReads()} members read`);
});

test("what a refusal shows of a value is what JSON.stringify writes of it and what a split into characters gives of a text, cut at the same character", () => {
  const { cut, cutJson } = require(PARAMS);
  // Cut as it was, from the whole value.
  const wholeCut = (value, most) => {
    const chars = Array.from(String(value));
    return chars.length > most ? `${chars.slice(0, most).join("")}...` : chars.join("");
  };
  const smile = "\u{1f600}";
  const texts = ["", "a", "ab", "a".repeat(250), smile.repeat(250), `a${smile.repeat(250)}`, `${"a".repeat(201)}${smile}`, `${smile.repeat(101)}\ud800`, "\ud800".repeat(300), "\udc00a".repeat(150), `x\u0001"\\\n${smile}`.repeat(60)];
  const values = [...texts, null, true, false, [], {}, [1, -0, Infinity, NaN, 1e21, 0.1], ...texts.map((t) => [t, t]), ...texts.map((t) => ({ [t]: t, b: [t] })), JSON.parse('{"__proto__": [1], "b": {"c": "d"}, "toJSON": "x"}'), JSON.parse('{"b": 1, "2": 2, "a": 3, "1": 4}'), JSON.parse(`${"[".repeat(400)}${"]".repeat(400)}`), JSON.parse(`${'{"a":'.repeat(300)}1${"}".repeat(300)}`), [[smile.repeat(200)], { [smile.repeat(200)]: 1 }]];
  for (const most of [1, 2, 3, 7, 60, 100]) {
    for (const text of texts) assert.equal(cut(text, most), wholeCut(text, most), `cut ${JSON.stringify(text).slice(0, 40)} at ${most}`);
    for (const value of values) assert.equal(cutJson(value, most), wholeCut(JSON.stringify(value), most), `cutJson ${JSON.stringify(value).slice(0, 40)} at ${most}`);
  }
});
