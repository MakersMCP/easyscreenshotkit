"use strict";

// The folder a run builds its files in (lib/outdir.js), in an out folder that
// others may write to as well: it is this user's alone, no file is written
// through a name that is there already, and nothing is removed by its name
// alone. And what the files the run saves come out as: with the access the
// out folder gives them.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { openShots, prepareDir } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { openDemo, prepareDemoDir } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { LOCK, stopAll } = require("../skills/easyscreenshotkit/scripts/lib/outdir");
const { OUT_MOST } = require("../skills/easyscreenshotkit/scripts/lib/options");
const { exact } = require("./build-cases");

const CLI = path.join(__dirname, "..", "skills", "easyscreenshotkit", "scripts", "easyscreenshotkit.js");
const MANIFEST = JSON.stringify({ version: 1, tool: "easyscreenshotkit 0.2.1" });
const noModes = process.platform === "win32" && "Windows keeps no modes";
const modeOf = (at) => fs.statSync(at).mode & 0o777;
const inRoot = (t) => {
  const root = path.resolve(fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-out-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};
const parts = (dir) => fs.readdirSync(dir).filter((name) => name.startsWith(".easyscreenshotkit"));

test("the folder a run builds its files in is this user's alone, and what it saves has the mode any file and folder made there has", { skip: noModes }, (t) => {
  const root = inRoot(t);
  // Folders and files as this umask and this folder make them.
  fs.mkdirSync(path.join(root, "plain"));
  fs.writeFileSync(path.join(root, "plain", "file"), "");
  const [folder, file] = [modeOf(path.join(root, "plain")), modeOf(path.join(root, "plain", "file"))];
  const dir = path.join(root, "shots");
  const run = openShots(dir, { pwa: true });
  assert.equal(modeOf(run.part), 0o700);
  const outputs = ["01-home-desktop.png", "pwa/screenshots/wide-01.png", "pwa/manifest-screenshots.json", "manifest.json"];
  for (const rel of outputs) run.write(rel, rel === "manifest.json" ? MANIFEST : "new");
  run.commit(outputs);
  assert.deepEqual(parts(dir), []);
  assert.equal(modeOf(dir), folder);
  for (const rel of outputs) assert.equal(modeOf(path.join(dir, rel)), file, rel);
  for (const rel of ["pwa", "pwa/screenshots"]) assert.equal(modeOf(path.join(dir, rel)), folder, rel);
  const demo = openDemo(path.join(root, "demo"));
  assert.equal(modeOf(demo.part), 0o700);
  demo.abort();
  assert.ok(!fs.existsSync(path.join(root, "demo")));
});

// A demo takes a folder of 4031 bytes as a whole path, and leaves room there
// for the page of its frames, the longest path it makes in its part folder
// (ROOM in options.js): nothing else a run makes there is longer, the mark
// that tells a part folder too.
test("a run builds its files in an out folder of the longest path a demo takes", (t) => {
  const dir = exact(inRoot(t), OUT_MOST.demo, "a");
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const run = openDemo(dir);
  run.write("frames/compose.html", "the longest path");
  run.write("steps.json", MANIFEST);
  run.commit(["steps.json"]);
  assert.deepEqual(fs.readdirSync(dir), ["steps.json"]);
});

// A default ACL is how a folder shares what is made in it, whatever each
// program's umask: with mode 0700 for the part folder the files still get
// it, as the mode cuts the folder's own access and not what it hands on.
test("the files a run saves in a folder with a default ACL get the access it gives", { skip: noModes }, (t) => {
  const root = inRoot(t);
  const dir = path.join(root, "shots");
  fs.mkdirSync(dir);
  const other = String(process.getuid() === 65534 ? 65533 : 65534);
  const set = spawnSync("setfacl", ["-d", "-m", `u:${other}:rwX,m::rwx`, dir], { encoding: "utf8" });
  if (set.status !== 0) return t.skip(`no default ACL here: ${set.error ? set.error.message : set.stderr.trim()}`);
  const aclOf = (at) => spawnSync("getfacl", ["-cnp", at], { encoding: "utf8" }).stdout.trim().split("\n");
  fs.mkdirSync(path.join(dir, "folder"));
  fs.writeFileSync(path.join(dir, "folder", "file"), "");
  const [folder, file] = [aclOf(path.join(dir, "folder")), aclOf(path.join(dir, "folder", "file"))];
  assert.ok(file.includes(`user:${other}:rwx\t#effective:rw-`), file.join("\n"));
  fs.rmSync(path.join(dir, "folder"), { recursive: true });
  const run = openShots(dir, { pwa: true });
  assert.ok(aclOf(run.part).includes(`user:${other}:rwx\t#effective:---`), aclOf(run.part).join("\n"));
  const outputs = ["01-home-desktop.png", "pwa/screenshots/wide-01.png", "pwa/manifest-screenshots.json", "manifest.json"];
  for (const rel of outputs) run.write(rel, rel === "manifest.json" ? MANIFEST : "new");
  run.commit(outputs);
  for (const rel of outputs) assert.deepEqual(aclOf(path.join(dir, rel)), file, rel);
  for (const rel of ["pwa", "pwa/screenshots"]) assert.deepEqual(aclOf(path.join(dir, rel)), folder, rel);
});

// In 0.2.0 the part folder had the mode of any folder made there, so in one
// that a group shares another member could put a link in it.
test("a run writes no file through a link that stands in its part folder under the file's name", { skip: noModes }, (t) => {
  const root = inRoot(t);
  const mine = path.join(root, "notes.txt");
  fs.writeFileSync(mine, "a file of the user's\n");
  const dir = path.join(root, "shots");
  const run = openShots(dir);
  fs.symlinkSync(mine, path.join(run.part, "SCREENSHOTS.md"));
  run.write("SCREENSHOTS.md", "# Screenshots");
  run.write("SCREENSHOTS.md", "# Screenshots, again");
  run.write("manifest.json", MANIFEST);
  run.commit(["SCREENSHOTS.md", "manifest.json"]);
  assert.equal(fs.readFileSync(mine, "utf8"), "a file of the user's\n");
  assert.ok(fs.lstatSync(path.join(dir, "SCREENSHOTS.md")).isFile());
  assert.equal(fs.readFileSync(path.join(dir, "SCREENSHOTS.md"), "utf8"), "# Screenshots, again");
});

// Whoever may write in the out folder may give another name to what is in
// it, a folder of this user's too that they may not read.
test("a run whose part folder another folder took the place of saves nothing there and leaves that folder whole, and so does one that finds another folder at the lock's name", { skip: noModes }, (t) => {
  const root = inRoot(t);
  const dir = path.join(root, "shots");
  const mine = path.join(root, "mine");
  const put = (folder) => {
    fs.mkdirSync(folder, { mode: 0o700 });
    fs.writeFileSync(path.join(folder, "manifest.json"), "the user's own\n");
  };
  const whole = (folder) => assert.deepEqual([fs.readdirSync(folder), fs.readFileSync(path.join(folder, "manifest.json"), "utf8")], [["manifest.json"], "the user's own\n"]);
  const swap = (run) => {
    fs.renameSync(run.part, path.join(root, `away-${path.basename(run.part)}`));
    fs.renameSync(mine, run.part);
  };
  const GONE = "the folder this run builds its files in is not there any more, or another stands in its place";

  put(mine);
  const failed = openShots(dir);
  failed.write("01-home-desktop.png", "new");
  swap(failed);
  assert.throws(() => failed.write("manifest.json", MANIFEST), (err) => err.saveFailed && err.message === `Could not save manifest.json in ${dir}: ${GONE}`);
  assert.throws(() => failed.file("01-home-desktop.png"), (err) => err.saveFailed && err.message === `Could not save 01-home-desktop.png in ${dir}: ${GONE}`);
  failed.abort();
  whole(failed.part);

  // At the end of the run, before its files move.
  fs.renameSync(failed.part, mine);
  const late = openShots(dir);
  late.write("manifest.json", MANIFEST);
  swap(late);
  assert.throws(() => late.commit(["manifest.json"]), (err) => err.message === `Could not move this run's files into ${dir}: the folder they were built in is not there any more, or another stands in its place. This run added nothing to the folder.`);
  whole(late.part);
  assert.deepEqual(parts(dir), [path.basename(late.part)]);

  // One moved to the name of the lock while the run holds it: a folder of
  // the user's stands there when the run lets the lock go.
  fs.renameSync(late.part, mine);
  const lock = path.join(dir, LOCK);
  const run = openShots(dir);
  run.write("manifest.json", MANIFEST);
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (to !== path.join(dir, "manifest.json")) return;
    rename(lock, path.join(root, "away-lock"));
    rename(mine, lock);
  };
  try {
    run.commit(["manifest.json"]);
  } finally {
    fs.renameSync = rename;
  }
  whole(lock);
});

// A file that cannot be put back stays in a folder no later run removes, with
// a note: made as any folder is there, where the part folder is private.
test("earlier files that a failed run could not put back stay in a folder of their own with the mode any folder made there has", { skip: noModes }, (t) => {
  const root = inRoot(t);
  const dir = path.join(root, "shots");
  const first = openShots(dir);
  for (const rel of ["01-home-desktop.png", "02-pricing-desktop.png"]) first.write(rel, "earlier");
  first.write("manifest.json", MANIFEST);
  first.commit(["01-home-desktop.png", "02-pricing-desktop.png", "manifest.json"]);
  const folder = modeOf(dir);
  const run = openShots(dir);
  run.write("01-home-desktop.png", "new");
  run.write("manifest.json", MANIFEST);
  // The new manifest cannot take its place, and one earlier file cannot go
  // back to its own.
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (to === path.join(dir, "manifest.json") || (to === path.join(dir, "02-pricing-desktop.png") && from.includes(`${path.sep}earlier${path.sep}`))) throw Object.assign(new Error("EACCES: permission denied, rename"), { code: "EACCES" });
    rename(from, to);
  };
  let said = "";
  try {
    run.commit(["01-home-desktop.png", "manifest.json"]);
  } catch (err) {
    said = err.message;
  } finally {
    fs.renameSync = rename;
  }
  const [kept] = fs.readdirSync(dir).filter((name) => name.startsWith("easyscreenshotkit-kept-"));
  assert.ok(kept, said);
  assert.equal(said, `Could not move this run's files into ${dir}: ${path.join(dir, "manifest.json")}: it may not be changed. Some of the earlier files could not be put back: they are in ${path.join(dir, kept)}.`);
  assert.equal(modeOf(path.join(dir, kept)), folder);
  assert.equal(modeOf(path.join(dir, kept, "earlier")), folder);
  assert.deepEqual(fs.readdirSync(path.join(dir, kept)).sort(), ["README.txt", "earlier"]);
  assert.equal(fs.readFileSync(path.join(dir, kept, "earlier", "02-pricing-desktop.png"), "utf8"), "earlier");
  assert.match(fs.readFileSync(path.join(dir, kept, "README.txt"), "utf8"), /could not put these files back in .*shots:\n {2}02-pricing-desktop\.png\nThey are in the earlier folder here\./);
  assert.deepEqual(parts(dir), []);
  assert.equal(fs.readFileSync(path.join(dir, "01-home-desktop.png"), "utf8"), "earlier");
});

const LINK = "it is a link, and easyscreenshotkit writes to no folder that is one: give the folder it leads to as --out.";
const OUT = "is a link that leads out of the folder easyscreenshotkit runs in: give the folder by its real path as --out.";

// A project or an archive can bring a link, and until 0.2.0 a run saved, and
// removed an earlier run's files, wherever it leads.
test("a link never leads a run's files, or its removal of the earlier ones, elsewhere: an --out that is a link to a folder is refused before any work, and so is one below a link in the folder the run was started in that leads out of it, for the screenshots and for a demo, while one below any other link of this user's is not", { skip: noModes }, (t) => {
  const root = fs.realpathSync.native(inRoot(t));
  const project = path.join(root, "project");
  const elsewhere = path.join(root, "elsewhere");
  fs.mkdirSync(path.join(project, "real"), { recursive: true });
  const earlier = openShots(path.join(elsewhere, "shots"));
  earlier.write("01-home-desktop.png", "earlier");
  earlier.write("manifest.json", MANIFEST);
  earlier.commit(["01-home-desktop.png", "manifest.json"]);
  const whole = () => assert.deepEqual([fs.readdirSync(elsewhere), fs.readdirSync(path.join(elsewhere, "shots")), fs.readFileSync(path.join(elsewhere, "shots", "01-home-desktop.png"), "utf8")], [["shots"], ["01-home-desktop.png", "manifest.json"], "earlier"]);
  fs.symlinkSync(path.join(elsewhere, "shots"), path.join(project, "shots"));
  fs.symlinkSync("../elsewhere", path.join(project, "out"));
  fs.symlinkSync("real", path.join(project, "inside"));
  fs.symlinkSync("project", path.join(root, "alias"));
  fs.symlinkSync("project/out", path.join(root, "users"));
  const was = process.cwd();
  try {
    for (const [cwd, at, why] of [
      [project, "shots", LINK],
      [project, "shots/", LINK],
      [root, path.join(project, "shots"), LINK],
      [project, "inside", LINK],
      [project, "out/shots", `out, on its way, ${OUT}`],
      [project, "out/new/shots", `out, on its way, ${OUT}`],
      [project, path.join(project, "out", "shots"), `${path.join(project, "out")}, on its way, ${OUT}`],
      // The start folder named through a link of the user's: the link in it
      // still leads out of it.
      [project, path.join(root, "alias", "out", "shots"), `${path.join(root, "alias", "out")}, on its way, ${OUT}`],
      // One of the user's own that leads through it.
      [project, "../users/shots", `${path.join("..", "users")}, on its way, leads through${OUT.slice("is".length)}`],
    ]) {
      process.chdir(cwd);
      for (const open of [prepareDir, openShots, prepareDemoDir, openDemo]) assert.throws(() => open(at), (err) => err.message === `Cannot write to ${at}: ${why}`, `${open.name} ${at}`);
      whole();
    }
    assert.deepEqual(fs.readdirSync(project).sort(), ["inside", "out", "real", "shots"]);
    for (const [cwd, at, made] of [
      [project, "inside/shots", path.join(project, "real", "shots")],
      [path.join(root, "alias"), "own", path.join(project, "own")],
      [root, path.join(root, "alias", "third"), path.join(project, "third")],
    ]) {
      process.chdir(cwd);
      prepareDir(at);
      const run = openShots(at);
      run.write("manifest.json", MANIFEST);
      run.commit(["manifest.json"]);
      assert.deepEqual(fs.readdirSync(made), ["manifest.json"], at);
    }
  } finally {
    process.chdir(was);
  }
  // The command says it before it opens a browser or asks for the page.
  const cli = spawnSync(process.execPath, [CLI, "http://127.0.0.1:9/", "--out", "out/shots"], { cwd: project, encoding: "utf8", timeout: 30_000 });
  assert.equal(cli.status, 1, cli.stderr);
  assert.equal(cli.stderr, `easyscreenshotkit: Cannot write to out/shots: out, on its way, ${OUT}\n`);
  whole();
});

// A program that runs the kit, as an MCP server does, starts it anywhere and
// names every file by its whole path: a project it reads a steps file or a
// background picture from is known by those.
test("a link that leads out of the folder a demo's steps file or its background picture is in is not gone through, wherever the demo was started", { skip: noModes }, (t) => {
  const root = fs.realpathSync.native(inRoot(t));
  const project = path.join(root, "project");
  const elsewhere = path.join(root, "elsewhere");
  const start = path.join(root, "start");
  for (const dir of [project, elsewhere, start]) fs.mkdirSync(dir);
  const steps = path.join(project, "demo.yaml");
  const picture = path.join(project, "back.png");
  fs.writeFileSync(steps, "- visit: /\n");
  fs.writeFileSync(picture, "");
  const out = path.join(project, "out");
  fs.symlinkSync("../elsewhere", out);
  const at = path.join(out, "demo");
  const leads = (file) => `Cannot write to ${at}: ${out}, on its way, is a link that leads out of the folder ${file} is in: give the folder by its real path as --out.`;
  const was = process.cwd();
  try {
    process.chdir(start);
    for (const open of [prepareDemoDir, openDemo]) {
      assert.throws(() => open(at, { steps }), (err) => err.message === leads(steps), open.name);
      assert.throws(() => open(at, { background: picture }), (err) => err.message === leads(picture), open.name);
    }
    // A colour is no file, and with no file of the project's the link is one
    // of this user's own.
    prepareDemoDir(at, { background: "#fff" });
    prepareDemoDir(at);
  } finally {
    process.chdir(was);
  }
  const url = "http://127.0.0.1:9/";
  for (const [given, file] of [[{ steps }, steps], [{ background: picture }, picture]]) {
    const cli = spawnSync(process.execPath, [CLI, "--params", "-"], { cwd: start, input: JSON.stringify({ command: "demo", url, ...given, out: at }), encoding: "utf8", timeout: 30_000 });
    assert.deepEqual([cli.status, cli.stderr], [1, `easyscreenshotkit demo: ${leads(file)}\n`]);
  }
  // The place the link leads to, named by its own path, is taken.
  prepareDemoDir(path.join(elsewhere, "demo"), { steps });
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

// The system names no place for such a start folder, and with that a link was
// taken for none in this release's first form.
test("a link is refused as well where the start folder is below one this user may not look in", { skip: noModes || (process.getuid() === 0 && "root looks in every folder") }, (t) => {
  const root = fs.realpathSync.native(inRoot(t));
  const closed = path.join(root, "closed");
  const elsewhere = path.join(root, "elsewhere");
  fs.mkdirSync(path.join(closed, "start"), { recursive: true });
  fs.mkdirSync(elsewhere);
  const link = path.join(root, "shots");
  fs.symlinkSync(elsewhere, link);
  const was = process.cwd();
  try {
    process.chdir(path.join(closed, "start"));
    fs.chmodSync(closed, 0);
    for (const open of [prepareDir, openShots, prepareDemoDir, openDemo]) assert.throws(() => open(link), (err) => err.message === `Cannot write to ${link}: ${LINK}`, open.name);
    // Below it, as any link of this user's out of the start folder.
    prepareDir(path.join(link, "new"));
  } finally {
    fs.chmodSync(closed, 0o700);
    process.chdir(was);
  }
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test("a link put at the out folder's name while the run works is not gone through: the run puts no file in place", { skip: noModes }, (t) => {
  const root = inRoot(t);
  const dir = path.join(root, "shots");
  const elsewhere = path.join(root, "elsewhere");
  fs.mkdirSync(elsewhere);
  const run = openShots(dir);
  run.write("manifest.json", MANIFEST);
  // The run's own folder goes elsewhere, with a link to it in its place, so
  // that its part folder is there still.
  fs.renameSync(dir, path.join(elsewhere, "shots"));
  fs.symlinkSync(path.join(elsewhere, "shots"), dir);
  assert.throws(() => run.commit(["manifest.json"]), (err) => err.message === `Could not move this run's files into ${dir}: Cannot write to ${dir}: ${LINK} This run added nothing to the folder.`);
  assert.deepEqual(fs.readdirSync(path.join(elsewhere, "shots")), []);
});

// Runs body with each path that whose gives a user for as that user's, as
// the system would say of a link another user put in a folder they may
// write in too. This user cannot make one.
function ownedBy(whose, body) {
  const real = { lstatSync: fs.lstatSync, statSync: fs.statSync };
  for (const name of Object.keys(real)) {
    fs[name] = (at, ...rest) => {
      const s = real[name](at, ...rest);
      const uid = s && whose(path.resolve(String(at)));
      return uid === undefined || !s ? s : Object.assign(s, { uid: typeof s.uid === "bigint" ? BigInt(uid) : uid });
    };
  }
  try {
    return body();
  } finally {
    Object.assign(fs, real);
  }
}

test("a link another user put on the way to the out folder is not gone through, where that user may write and the folder is not theirs", { skip: noModes }, (t) => {
  const root = fs.realpathSync.native(inRoot(t));
  const shared = path.join(root, "shared");
  const link = path.join(shared, "way");
  fs.mkdirSync(shared);
  fs.mkdirSync(path.join(root, "real"));
  fs.symlinkSync(path.join(root, "real"), link);
  const at = path.join(link, "shots");
  const another = 54321;
  assert.throws(() => ownedBy((file) => (file === link ? another : undefined), () => prepareDir(at)), (err) => err.message === `Cannot write to ${at}: ${link}, on its way, is a link another user made: give the folder by its real path as --out.`);
  // Theirs in a folder of theirs, which the user named, and the system's.
  ownedBy((file) => ([link, shared].includes(file) ? another : undefined), () => prepareDir(at));
  ownedBy((file) => (file === link ? 0 : undefined), () => prepareDir(at));
  prepareDir(at);
});

// A file in the part folder can be held a moment as a run ends, by a virus
// scanner on Windows for one, and Node.js 24's removal does not wait by
// itself: the folder was tried three times in 100 ms and left there. A run
// that is stopped has no time to wait for it: its own next one takes it away.
test("a part folder that something holds goes once it is let go, as a run fails and as it ends well, and a run that is stopped tries for a moment alone", (t) => {
  const root = inRoot(t);
  const dir = path.join(root, "shots");
  const remove = fs.rmSync;
  let held = 0;
  let tries = 0;
  t.after(() => (fs.rmSync = remove));
  fs.rmSync = (file, ...rest) => {
    if (!String(file).includes(`${path.sep}.easyscreenshotkit-part-`)) return remove(file, ...rest);
    tries += 1;
    if (held <= 0) return remove(file, ...rest);
    held -= 1;
    throw Object.assign(new Error(""), { code: "" });
  };
  const failed = openShots(dir);
  failed.write("01-home-desktop.png", "new");
  held = 6;
  failed.abort();
  assert.deepEqual([held, fs.existsSync(dir)], [0, false]);

  for (const words of ["earlier", "new"]) {
    const run = openShots(dir);
    run.write("01-home-desktop.png", words);
    run.write("manifest.json", MANIFEST);
    held = words === "new" ? 6 : 0;
    run.commit(["01-home-desktop.png", "manifest.json"]);
    assert.deepEqual([held, fs.readdirSync(dir).sort(), fs.readFileSync(path.join(dir, "01-home-desktop.png"), "utf8")], [0, ["01-home-desktop.png", "manifest.json"], words]);
  }

  const stopped = openShots(dir);
  stopped.write("01-home-desktop.png", "newer");
  held = Infinity;
  tries = 0;
  stopAll();
  assert.ok(tries >= 1 && tries <= 4, `${tries} tries`);
  assert.deepEqual(parts(dir), [path.basename(stopped.part)]);
});

// /proc is there and takes no folder: the system answers a mkdir in it with
// ENOENT, as if it were not there. Node.js's recursive mkdir then asked for
// the folder above, was told that it is there, and asked for the same one
// again, for good, with the process held, so that no Ctrl-C ended it. Each
// run here is killed after 20 s.
test("an out folder that the system makes nowhere, as one in /proc, is refused at once by both commands, before any browser is started", { skip: process.platform !== "linux" && "/proc is Linux's" }, (t) => {
  const root = inRoot(t);
  const chrome = path.join(root, "chrome");
  fs.writeFileSync(chrome, `#!/bin/sh\necho "$@" >> ${path.join(root, "started")}\nexit 1\n`, { mode: 0o755 });
  for (const [out, above] of [["/proc/films/acme", "/proc"], ["/proc/films", "/proc"], ["/proc/self/films/acme", "/proc/self"]]) {
    for (const [command, name] of [[[], "easyscreenshotkit"], [["demo"], "easyscreenshotkit demo"]]) {
      const run = spawnSync(process.execPath, [CLI, ...command, "http://127.0.0.1:9/", "--out", out], { encoding: "utf8", timeout: 20_000, killSignal: "SIGKILL", env: { ...process.env, CHROME_PATH: chrome } });
      assert.deepEqual([run.status, run.signal, run.stdout, run.stderr], [1, null, "", `${name}: ${out} cannot be made: the system makes no folder in ${above}. Pick another folder with --out.\n`], `${command} ${out}`);
    }
  }
  assert.ok(!fs.existsSync(path.join(root, "started")), "a browser was started");
});

// Node.js works fs.realpathSync out by itself, but for its native form: it
// takes a ".." in a link's text back by the text, where the system goes up
// from where the name before it leads, and on a link such as out to y/../out
// it can go on without end. What a run writes, starts or removes is judged by
// where the system goes.
test("no code of the kit asks Node.js, and not the system, where a path leads", () => {
  const scripts = path.dirname(CLI);
  const files = fs.readdirSync(scripts, { recursive: true }).map(String).filter((name) => name.endsWith(".js"));
  assert.ok(files.length > 25, files.join(" "));
  const own = files.flatMap((name) =>
    fs
      .readFileSync(path.join(scripts, name), "utf8")
      .split("\n")
      .flatMap((line, i) => (/realpathSync(?!\.native\b)|\bfs\.realpath\b/.test(line) ? [`${name}:${i + 1}`] : [])),
  );
  assert.deepEqual(own, []);
});
