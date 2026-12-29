"use strict";

// The folder a run builds its files in (lib/outdir.js), in an out folder that
// others may write to as well: it is this user's alone, no file is written
// through a name that is there already, and nothing is removed by its name
// alone. And what the files the run saves come out as: with the access the
// out folder gives them.

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { openShots, prepareDir, PICTURE_NAME_MOST } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { openDemo, prepareDemoDir } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { LOCK, stopAll, sweep } = require("../skills/easyscreenshotkit/scripts/lib/outdir");
const { OUT_MOST } = require("../skills/easyscreenshotkit/scripts/lib/options");
const { exact } = require("./build-cases");

const CLI = path.join(__dirname, "..", "skills", "easyscreenshotkit", "scripts", "easyscreenshotkit.js");
const MANIFEST = JSON.stringify({ version: 1, tool: "easyscreenshotkit 0.2.2" });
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
  fs.symlinkSync(mine, path.join(run.work, "SCREENSHOTS.md"));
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
  assert.throws(() => late.commit(["manifest.json"]), (err) => err.message === `Could not move this run's files into ${dir}: the folder they were built in is not there any more, or another stands in its place. What the folder held before this run is as it was.`);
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
    if (path.resolve(to) !== path.join(dir, "manifest.json")) return;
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
    const at = path.resolve(to);
    if (at === path.join(dir, "manifest.json") || (at === path.join(dir, "02-pricing-desktop.png") && from.includes(`${path.sep}earlier${path.sep}`))) throw Object.assign(new Error("EACCES: permission denied, rename"), { code: "EACCES" });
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
    if (!path.resolve(String(file)).includes(`${path.sep}.easyscreenshotkit-part-`)) return remove(file, ...rest);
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

// In a folder that others may write to, another user can give a run's part
// folder another name at any moment and put a link, or another folder of
// this user's, under the one it had, and do the same with the run's lock and
// with what an earlier run left. Here that is done right before each single
// call a run makes to the file system while such a folder is there, once a
// call, and so is what this user's file manager does with a folder put in the
// trash: the run's folder goes into that other one (away). No one else can do
// that with it, as it takes the right to write in it, so there the moment
// between a look and the move after it is left out. Whatever the run does
// next, the other folder keeps every file, none of its files comes into the
// out folder, and what the run says of that one is so. A run of 0.2.0 moved,
// wrote over and removed files in it.
const STEPS = ["writeFileSync", "mkdirSync", "rmdirSync", "unlinkSync", "renameSync", "rmSync"];
const CALLS = ["existsSync", "lstatSync", "statSync", "readdirSync", "readFileSync", "openSync", ...STEPS];
const EARLIER = { "01-home-desktop.png": "earlier", "02-pricing-desktop.png": "earlier too", "SCREENSHOTS.md": "earlier", "pwa/screenshots/wide-01.png": "earlier", "pwa/manifest-screenshots.json": "{}", "manifest.json": MANIFEST };
const NEW = { "01-home-desktop.png": "new", "SCREENSHOTS.md": "new", "pwa/screenshots/wide-01.png": "new", "pwa/manifest-screenshots.json": "{ }", "manifest.json": `${MANIFEST}\n` };
// A folder of the user's own, with the names a run gives among its files.
const MINE = Object.fromEntries(["letters/one.txt", "holder.json", "README.txt", ".DS_Store", ...Object.keys(EARLIER)].map((rel) => [rel, `my own ${rel}`]));
const putAll = (folder, files) => {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
    fs.writeFileSync(path.join(folder, rel), text);
  }
};
// The files below a folder with their words, through no link, those below a
// folder that skip names left out.
const filesIn = (folder, skip = () => false, rel = "") => {
  const files = {};
  for (const entry of fs.readdirSync(path.join(folder, rel), { withFileTypes: true })) {
    const at = path.join(rel, entry.name);
    if (skip(entry.name)) continue;
    if (entry.isDirectory()) Object.assign(files, filesIn(folder, skip, at));
    else if (entry.isFile()) files[at.split(path.sep).join("/")] = fs.readFileSync(path.join(folder, at), "utf8");
  }
  return files;
};
const HOUR_AGO = new Date(Date.now() - 3_600_000);
const aged = (folder) => {
  for (const name of fs.readdirSync(folder, { recursive: true })) fs.utimesSync(path.join(folder, name), HOUR_AGO, HOUR_AGO);
  fs.utimesSync(folder, HOUR_AGO, HOUR_AGO);
};

// One run in root, over an earlier one, with the change made before the call
// number at (0 for none), or, given turn(), the two names exchanged before
// each call it says true for and, with steps, only while that call is made:
// then every look is at the run's own folder and what follows it meets the
// other. Gives how many calls or exchanges there were, and what the run said.
// how: the name of the folder changed (name), what stands there before the
// run (before), what of the run goes wrong (fails, stays), what the user's
// own folder holds (own), and whether the process can go into no folder
// (byPath), or the out folder's path is too long for the folder a run adds
// in its part folder (deep).
function runWithChange(root, { name, before = () => {}, fails = false, stays = [], own = MINE, byPath = false, deep = false }, { at = 0, kind = "link", turn = null, steps = false } = {}) {
  const dir = deep ? exact(path.join(root, "shared"), process.platform === "linux" ? 3_850 : 900) : path.join(root, "shared", "shots");
  // Exchanged are two names in the out folder: another user moves no folder
  // of this one's to another folder.
  const mine = path.join(turn && kind === "folder" ? dir : root, "mine");
  putAll(dir, EARLIER);
  putAll(mine, own);
  fs.chmodSync(mine, 0o700);
  aged(mine);
  before(dir);
  // Node.js 22 takes the calls its removal of a folder makes at its first.
  fs.rmSync(path.join(root, "none"), { recursive: true, force: true });
  const real = Object.fromEntries(CALLS.map((call) => [call, fs[call]]));
  const [chdir, wait, now, start] = [process.chdir, Atomics.wait, Date.now, process.cwd()];
  // The calls that can meet a change of a name in the out folder: those for a
  // name in it, and those a run makes from inside a folder of its own. A look at
  // the way there (holdWay() in links.js) meets none, so a change before one is
  // the change before the call that follows it.
  const meets = (call, at) => typeof at === "string" && (path.isAbsolute(at) ? at.startsWith(dir + path.sep) || (at === dir && call === "readdirSync") : process.cwd() !== start);
  // By the path and with no such folder, as on Windows, a run has its looks
  // alone, and the moment between one and the step after it is left out too.
  const looks = byPath && deep;
  const { ino } = fs.statSync(mine);
  let [calls, changed, waited, said] = [0, "", 0, ""];
  const other = path.join(dir, kind === "link" ? "a-link" : "mine");
  if (turn && kind === "link") fs.symlinkSync(mine, other);
  const exchange = (call) => {
    changed = changed || real.readdirSync(dir).filter((one) => name.test(one)).map((one) => path.join(dir, one))[0] || "";
    if (!changed || !turn(call) || !real.lstatSync(changed, { throwIfNoEntry: false })) return false;
    calls++;
    const between = path.join(dir, "between");
    real.renameSync(changed, between);
    real.renameSync(other, changed);
    real.renameSync(between, other);
    return true;
  };
  const change = (call = "") => {
    if (turn) return exchange(call);
    const there = changed ? "" : real.readdirSync(dir).find((one) => name.test(one));
    if (!there || ++calls !== at || (kind === "away" && call === "renameSync") || (looks && ["unlinkSync", "renameSync", "rmSync"].includes(call))) return false;
    changed = path.join(dir, there);
    real.renameSync(changed, path.join(kind === "away" ? mine : dir, `moved-${there}`));
    if (kind === "link") fs.symlinkSync(mine, changed);
    else if (kind === "folder") real.renameSync(mine, changed);
    return true;
  };
  for (const call of CALLS) {
    fs[call] = (...args) => {
      const met = meets(call, args[0]) && change(call);
      if (call === "renameSync" && !args[0].includes("earlier/manifest") && stays.includes(path.relative(dir, path.resolve(args[1])))) throw Object.assign(new Error("EACCES: permission denied, rename"), { code: "EACCES" });
      try {
        return real[call](...args);
      } finally {
        if (steps && met) exchange(call);
      }
    };
  }
  // No wait of a run's takes time here.
  Atomics.wait = (array, index, value, ms) => ((waited += ms), "timed-out");
  Date.now = () => now() + waited;
  process.chdir = (to) => {
    if (byPath) throw new Error("ENOENT: process.chdir");
    const met = change("chdir");
    try {
      chdir(to);
    } finally {
      if (steps && met) exchange("chdir");
    }
  };
  try {
    const run = openShots(dir, { pwa: true });
    try {
      for (const [rel, text] of Object.entries(NEW)) run.write(rel, text);
      if (fails) throw new Error("the site did not answer");
    } catch (err) {
      run.abort();
      throw run.told(err);
    }
    run.commit(Object.keys(NEW));
  } catch (err) {
    said = err.message;
  } finally {
    Object.assign(fs, real);
    [process.chdir, Atomics.wait, Date.now] = [chdir, wait, now];
  }
  // Where the user's folder is now.
  const behind = [mine, changed].find((at) => at && (fs.lstatSync(at, { throwIfNoEntry: false }) || {}).ino === ino);
  return { calls, said, dir, behind };
}

const PART_NAME = /^\.easyscreenshotkit-part-/;
const DEAD_NAME = /^\.easyscreenshotkit-part-99999999-/;
const deadPart = (dir) => {
  const dead = path.join(dir, ".easyscreenshotkit-part-99999999-0123abcd");
  fs.mkdirSync(path.join(dead, ".part-0123abcd"), { recursive: true });
  putAll(path.join(dead, "work-0123456789abcdef"), { "01-home-desktop.png": "half", "earlier/SCREENSHOTS.md": "half" });
  fs.chmodSync(dead, 0o700);
  aged(dead);
};
const staleLockIn = (dir) => {
  putAll(path.join(dir, LOCK), { "holder.json": `${JSON.stringify({ host: os.hostname(), pid: 99999999, token: "0" })}\n` });
  aged(path.join(dir, LOCK));
};
const LOCK_NAME = new RegExp(`^${LOCK.replace(/\./g, "\\.")}$`);
for (const [what, how] of Object.entries({
  "its files in place of an earlier run's": { name: PART_NAME },
  "its files in place of an earlier run's below a long path": { name: PART_NAME, deep: true },
  "nothing, as it fails": { name: PART_NAME, fails: true },
  "nothing below a long path, as it fails": { name: PART_NAME, fails: true, deep: true },
  "nothing, as its manifest cannot take its place": { name: PART_NAME, stays: ["manifest.json"] },
  "nothing, as one earlier file cannot go back either": { name: PART_NAME, stays: ["manifest.json", "02-pricing-desktop.png"] },
  "its files, and takes away what a killed run left": { name: DEAD_NAME, before: deadPart },
  "its files, its lock changed": { name: LOCK_NAME },
  "its files, its lock changed for a folder without a holder.json": { name: LOCK_NAME, own: { "letters/one.txt": "my own" }, inside: true },
  "its files, and takes over a lock that a killed run left": { name: LOCK_NAME, before: staleLockIn },
})) {
  for (const byPath of how.inside ? [false] : [false, true]) {
    test(`a run that saves ${what} touches no file of a folder that another user puts in the place of its own at any moment${byPath ? ", where it cannot go into its folders" : ""}`, { skip: noModes }, (t) => {
      const root = inRoot(t);
      let count = 0;
      const once = (change) => {
        const place = path.join(root, String(count++));
        const told = runWithChange(place, { ...how, byPath }, change);
        const at = change ? `${change.kind}, call ${change.at}: ${told.said}` : told.said;
        const runs = (one) => /^((moved-)?\.easyscreenshotkit-|a-link$|mine$)/.test(one);
        assert.ok(told.behind, `the user's folder is gone, ${at}`);
        const theirs = filesIn(told.behind, runs);
        // By the path a new file under a name of the run's own can come there.
        if (byPath) for (const rel of Object.keys(theirs)) if (/^(\.part|work)-/.test(rel)) delete theirs[rel];
        assert.deepEqual(theirs, how.own || MINE, at);
        if (!change) assert.deepEqual(parts(told.dir), [], "the run leaves no folder of its own");
        const holds = filesIn(told.dir, runs);
        if (!told.said) assert.deepEqual(holds, NEW, at);
        else if (/(is as it was|added nothing to the folder|pick another folder with --out)\.$|^(Could not save|Nothing was saved) /i.test(told.said) || how.fails) assert.deepEqual(holds, EARLIER, at);
        else {
          // Not all of the earlier files could go back: they are where it says.
          assert.match(told.said, /Some of (the earlier|this run's) files could not be/, at);
          const all = [told.dir, told.behind].flatMap((one) => Object.values(filesIn(one)));
          for (const text of Object.values(EARLIER)) assert.ok(all.includes(text), at);
        }
        fs.rmSync(place, { recursive: true, force: true });
        return told.calls;
      };
      const calls = once();
      assert.ok(calls > 20, `${calls} calls`);
      for (let at = 1; at <= calls; at++) for (const kind of ["link", "folder", "away"]) once({ at, kind });
      // And as a program does that gives the two names in turn, over and over:
      // so that each step meets the other folder, and by seeds, for the same
      // turns each time. By the path a run can take the holder.json of another
      // folder for its lock's then, and where it has its looks alone (see
      // runWithChange()) they are not enough.
      if (byPath && (how.name === LOCK_NAME || how.deep)) return;
      let turns = 0;
      for (const kind of ["link", "folder"]) for (const last of ["", "chdir"]) turns += once({ at: `each step ${last}`, kind, steps: true, turn: (call) => STEPS.includes(call) || call === last });
      for (let seed = 1; seed <= 24; seed++) {
        for (const kind of ["link", "folder"]) {
          let n = seed;
          const turn = () => (n = (n * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648 < [0.5, 0.25, 0.1][seed % 3];
          turns += once({ at: `seed ${seed}`, kind, turn });
        }
      }
      assert.ok(turns > 50, `${turns} exchanges`);
    });
  }
}

// The out folder itself can get another name at any moment as well, with
// another folder, a link to one or nothing at the name the run was given: here
// right before each single call of a run for a name in it, and for its own. The
// other one is of an earlier run too, so every look at what is in it passes. A
// run is held to the folder it saw first: until 0.2.1 it had looked at its
// folder for a while before it built its files there, and in between it took
// the other one for its own, whose files went as the new ones came.
const OTHERS = { "01-home-desktop.png": "another project's", "07-about-desktop.png": "another project's", "SCREENSHOTS.md": "another project's", "manifest.json": `${MANIFEST}\n\n` };
test("a run whose out folder another folder, a link or nothing comes in the place of, at any moment, saves nothing there, takes nothing out of it and says so", { skip: noModes }, (t) => {
  const root = inRoot(t);
  const start = process.cwd();
  const WHY = new RegExp(
    `^(Could not move this run's files into \\S+shots: )?((?:Cannot write to \\S+shots: )?(another folder came in its place while the run worked\\.|it was moved or removed while the run worked\\.|${LINK.replace(/\./g, "\\.")})|the folder they were built in is not there any more|\\S+/\\.easyscreenshotkit-commit: it is not there any more|\\S+shots cannot be written to: the folder the run had just made there)|^Could not save \\S+ in \\S+shots: the folder this run builds its files in is not there any more`,
  );
  let count = 0;
  const once = ({ at = 0, kind = "" } = {}) => {
    const place = path.join(root, String(count++));
    const [dir, mine, away] = ["shots", "mine", "away"].map((name) => path.join(place, name));
    putAll(dir, EARLIER);
    putAll(mine, OTHERS);
    const real = Object.fromEntries(CALLS.map((call) => [call, fs[call]]));
    const [wait, now] = [Atomics.wait, Date.now];
    let [calls, waited, changed, said, last] = [0, 0, false, "", 0];
    // No wait of a run's takes time here.
    Atomics.wait = (array, index, value, ms) => ((waited += ms), "timed-out");
    Date.now = () => now() + waited;
    for (const call of CALLS) {
      fs[call] = (...args) => {
        const meets = typeof args[0] === "string" && (path.isAbsolute(args[0]) ? args[0] === dir || args[0].startsWith(dir + path.sep) : process.cwd() !== start);
        if (call === "renameSync" && path.basename(args[1]) === "manifest.json") last = calls + 1;
        if (meets && ++calls === at) {
          changed = true;
          real.renameSync(dir, away);
          if (kind === "link") fs.symlinkSync(mine, dir);
          else if (kind === "folder") real.renameSync(mine, dir);
        }
        return real[call](...args);
      };
    }
    try {
      const run = openShots(dir, { pwa: true });
      for (const [rel, text] of Object.entries(NEW)) run.write(rel, text);
      run.commit(Object.keys(NEW));
    } catch (err) {
      said = err.message;
    } finally {
      Object.assign(fs, real);
      [Atomics.wait, Date.now] = [wait, now];
      stopAll();
    }
    const [there, theirs] = [changed ? away : dir, changed && kind === "folder" ? dir : mine];
    const told = `${kind}, call ${at}: ${said}`;
    // The folder was another one before the run saw it first.
    const first = changed && !said && fs.existsSync(dir) && filesIn(dir)["01-home-desktop.png"] === "new";
    if (!first) {
      assert.deepEqual([filesIn(theirs), parts(theirs)], [OTHERS, []], told);
      assert.deepEqual(filesIn(there, (name) => name.startsWith(".easyscreenshotkit-")), said ? EARLIER : NEW, told);
      // All its files are in only once its manifest is: before that, a run that
      // says nothing would name a folder its files are not in.
      if (said || at < whole) assert.match(said, WHY, told);
    }
    fs.rmSync(place, { recursive: true, force: true });
    return { calls, first, last };
  };
  let whole = 0;
  const { calls, last } = once();
  assert.ok(calls > 100 && last > 50 && last < calls, `${calls} calls, the manifest in by ${last}`);
  whole = last;
  for (const kind of ["folder", "link", "gone"]) {
    for (let at = 1; at <= calls; at++) if (once({ at, kind }).first) assert.ok(at <= 3, `${kind}: another folder was the run's own after ${at - 1} looks at the first`);
  }
  // One that comes right before the run makes its folder for its files gets
  // none of them, also where the run cannot go into its folders: that is looked
  // at before the first is written.
  const [mkdir, chdir] = [fs.mkdirSync, process.chdir];
  for (const place of ["inside", "by path"].map((name) => path.join(root, name))) {
    const [dir, mine] = ["shots", "mine"].map((name) => path.join(place, name));
    putAll(dir, EARLIER);
    putAll(mine, OTHERS);
    fs.mkdirSync = (at, ...rest) => {
      if (/^\.easyscreenshotkit-part-/.test(path.basename(at)) && fs.existsSync(mine)) {
        fs.renameSync(dir, path.join(place, "away"));
        fs.renameSync(mine, dir);
      }
      return mkdir(at, ...rest);
    };
    if (place.endsWith("path")) process.chdir = () => {
      throw new Error("ENOENT: process.chdir");
    };
    try {
      assert.throws(() => openShots(dir, { pwa: true }), { message: `Cannot write to ${dir}: another folder came in its place while the run worked.` });
    } finally {
      Object.assign(fs, { mkdirSync: mkdir });
      process.chdir = chdir;
    }
    assert.deepEqual([filesIn(dir), parts(dir)], [OTHERS, []]);
  }
  // Nor does it make its lock in one that comes before it saves, or wait for the
  // lock another run has there.
  const [dir, theirs] = ["saved", "theirs"].map((name) => path.join(root, name));
  putAll(dir, EARLIER);
  putAll(theirs, { ...OTHERS, [path.join(LOCK, "holder.json")]: JSON.stringify({ host: os.hostname(), pid: process.pid }) });
  const run = openShots(dir, { pwa: true });
  run.write("manifest.json", MANIFEST);
  fs.renameSync(dir, path.join(root, "away"));
  fs.renameSync(theirs, dir);
  const started = Date.now();
  assert.throws(() => run.commit(["manifest.json"]), { message: `Could not move this run's files into ${dir}: Cannot write to ${dir}: another folder came in its place while the run worked. What the folder held before this run is as it was.` });
  assert.ok(Date.now() - started < 5_000, `it waited ${Date.now() - started} ms`);
});

// The folder a run was started in, and that of a file it was given, are what a
// project is known by (links.js): with one of them moved away and a link or
// another folder at its name, an --out given from there led behind that name.
test("a run whose start folder, or the folder of whose steps file, has another name by the time it saves puts nothing where the old name leads", { skip: noModes }, (t) => {
  const root = fs.realpathSync.native(inRoot(t));
  const [project, elsewhere] = ["project", "elsewhere"].map((name) => path.join(root, name));
  const was = process.cwd();
  const MOVED = "was moved or removed, or another came in its place, while the run worked.";
  t.after(() => process.chdir(was));
  let count = 0;
  // Node.js asks the system for the folder a process is in once, and a kit's
  // process has it from its start.
  const enter = () => {
    fs.mkdirSync(project);
    process.chdir(project);
    assert.equal(process.cwd(), project);
  };
  const swap = (kind) => {
    const away = path.join(root, `away-${count++}`);
    fs.renameSync(project, away);
    putAll(path.join(elsewhere, "shots"), OTHERS);
    if (kind === "link") fs.symlinkSync(elsewhere, project);
    else fs.renameSync(elsewhere, project);
    return away;
  };
  const back = (kind) => {
    process.chdir(was);
    const theirs = path.join(kind === "link" ? elsewhere : project, "shots");
    assert.deepEqual([filesIn(theirs), parts(theirs)], [OTHERS, []], kind);
    for (const one of [project, elsewhere]) fs.rmSync(one, { recursive: true, force: true });
  };
  for (const kind of ["link", "folder"]) {
    // Before the run looked at its folder first: it is the start folder's name
    // that leads elsewhere, not the folder itself.
    enter();
    swap(kind);
    for (const open of [prepareDir, openShots, prepareDemoDir, openDemo]) assert.throws(() => open("shots"), (err) => err.message === `Cannot write to shots: the folder easyscreenshotkit runs in ${MOVED}`, `${open.name}, ${kind}`);
    back(kind);

    enter();
    const run = openShots("shots");
    run.write("manifest.json", MANIFEST);
    const away = swap(kind);
    assert.throws(() => run.commit(["manifest.json"]), (err) => err.message === `Could not move this run's files into shots: Cannot write to shots: the folder easyscreenshotkit runs in ${MOVED} What the folder held before this run is as it was.`);
    assert.deepEqual(fs.readdirSync(path.join(away, "shots")), [path.basename(run.part)]);
    back(kind);

    // Given by whole paths, as a program that runs the kit does: the folder of
    // the steps file is looked at as the file is read.
    fs.mkdirSync(project);
    const steps = path.join(project, "demo.yaml");
    const out = path.join(project, "shots");
    fs.writeFileSync(steps, "- visit: /\n");
    const home = fs.statSync(project, { bigint: true });
    swap(kind);
    assert.throws(() => openDemo(out, { steps, home }), (err) => err.message === `Cannot write to ${out}: the folder ${steps} is in ${MOVED}`);
    back(kind);
  }
});

// The folders a run made for its files go with it where it does not end well,
// by their names, which can be another's by then: an empty one was removed.
test("a run that fails, or is stopped, removes the folders it made and none that came in their place", { skip: noModes }, (t) => {
  const root = inRoot(t);
  const made = path.join(root, "made");
  const dir = path.join(made, "deep", "shots");
  for (const end of [(run) => run.abort(), () => stopAll()]) {
    const run = openShots(dir);
    end(run);
    assert.ok(!fs.existsSync(made));
    for (const swapped of [made, path.join(made, "deep"), dir]) {
      const other = openShots(dir);
      fs.renameSync(swapped, path.join(root, "away"));
      fs.mkdirSync(dir, { recursive: true });
      end(other);
      assert.ok(fs.existsSync(dir), swapped);
      for (const one of [made, path.join(root, "away")]) fs.rmSync(one, { recursive: true });
    }
  }
  // The folder it makes them in is another one, with one of the same name in it,
  // as soon as the first is made: that is not the run's to save in.
  const mine = path.join(root, "mine");
  const mkdir = fs.mkdirSync;
  mkdir(made);
  mkdir(path.join(mine, "shots"), { recursive: true });
  fs.mkdirSync = (at, ...rest) => {
    const said = mkdir(at, ...rest);
    if (at === path.join(made, "shots") && fs.existsSync(mine)) {
      fs.renameSync(made, path.join(root, "away"));
      fs.renameSync(mine, made);
    }
    return said;
  };
  try {
    assert.throws(() => openShots(path.join(made, "shots")), { message: `Cannot write to ${path.join(made, "shots")}: another folder came in the place of ${made} while the run worked.` });
  } finally {
    fs.mkdirSync = mkdir;
  }
  assert.deepEqual(fs.readdirSync(path.join(made, "shots")), []);
});

// What is left to do in the out folder once a run's files are in place: the
// folders its files left empty, and what a killed run left there.
test("a run that has saved its files tidies its own out folder alone, and not one that came in its place", { skip: noModes }, (t) => {
  const root = inRoot(t);
  const [dir, mine] = ["shots", "mine"].map((name) => path.join(root, name));
  putAll(dir, EARLIER);
  putAll(mine, { "notes.txt": "mine" });
  fs.mkdirSync(path.join(mine, "pwa", "screenshots"), { recursive: true });
  deadPart(mine);
  const run = openShots(dir);
  run.write("01-home-desktop.png", "new");
  run.write("manifest.json", MANIFEST);
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (path.basename(to) !== "manifest.json" || to.includes("earlier")) return;
    rename(dir, path.join(root, "away"));
    rename(mine, dir);
  };
  try {
    run.commit(["01-home-desktop.png", "manifest.json"]);
  } finally {
    fs.renameSync = rename;
  }
  sweep(run);
  assert.deepEqual(filesIn(path.join(root, "away"), (name) => name.startsWith(".easyscreenshotkit-")), { "01-home-desktop.png": "new", "manifest.json": MANIFEST });
  assert.ok(fs.existsSync(path.join(dir, "pwa", "screenshots")));
  assert.deepEqual(parts(dir), [".easyscreenshotkit-part-99999999-0123abcd"]);
});

// A run's own manifest is a few MB at most, and one of any size in a folder the
// run was pointed at was read whole, into memory, to see whose it is.
test("a manifest of more than 64 MiB is not read, and the folder it is in is refused as one of something else's", (t) => {
  const dir = path.join(inRoot(t), "shots");
  putAll(dir, EARLIER);
  const manifest = path.join(dir, "manifest.json");
  fs.appendFileSync(manifest, Buffer.alloc(64 * 1024 * 1024 - MANIFEST.length, " "));
  const run = openShots(dir, { pwa: true });
  run.abort();
  fs.appendFileSync(manifest, " ");
  assert.throws(() => openShots(dir, { pwa: true }), /shots is not empty and holds no earlier easyscreenshotkit run\./);
  assert.equal(fs.statSync(manifest).size, 64 * 1024 * 1024 + 1);
  assert.deepEqual(parts(dir), []);
});

// With as many files open as the process, or the system, may have, the manifest
// that tells an earlier run's folder cannot be read, and the folder was refused
// as one of something else's, with the advice to pick another; one that cannot
// be listed ended the run in Node.js's bare "EMFILE: too many open files,
// scandir '...'". Both are said as the limit they are, and the folder stays as
// it was. A run keeps the way to its folder open too (lib/links.js).
test("an earlier run's folder that a process short of file descriptors cannot look into is said to be that, and not taken for one of something else's", (t) => {
  const words = {
    EMFILE: "this process has as many files open as it may (too many open files). Raise that limit, as ulimit -n does, and run again.",
    ENFILE: "the system has as many files open as it may (file table overflow). Run fewer jobs at once.",
  };
  const steps = JSON.stringify({ kind: "demo", tool: "easyscreenshotkit 0.2.2" });
  for (const [marker, kept, ...looks] of [["manifest.json", MANIFEST, prepareDir, openShots], ["steps.json", steps, prepareDemoDir, openDemo]]) {
    const dir = path.join(inRoot(t), "out");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, marker), kept);
    looks[0](dir);
    for (const [code, said] of Object.entries(words)) {
      for (const [call, at] of [["openSync", path.join(dir, marker)], ["readdirSync", dir]]) {
        for (const look of looks) {
          const real = fs[call];
          let failed = 0;
          fs[call] = function short(file, ...rest) {
            if (path.resolve(String(file)) !== at) return real.call(this, file, ...rest);
            failed += 1;
            throw Object.assign(new Error(`${code}: x, ${call} '${file}'`), { code, syscall: call });
          };
          try {
            assert.throws(() => look(dir), { message: `${dir} cannot be used: ${said}` }, `${marker}, ${call}, ${code}`);
          } finally {
            fs[call] = real;
          }
          assert.ok(failed > 0, `${marker}, ${call}: not asked for`);
        }
      }
    }
    assert.deepEqual(fs.readdirSync(dir), [marker]);
    assert.equal(fs.readFileSync(path.join(dir, marker), "utf8"), kept);
  }
});

// A file in the out folder is looked at by its name and then read, and where
// others may write a named pipe can come to the name in between. Read by the
// name it waits for a writer for good, in the system, where neither Ctrl-C nor a
// kill reaches the run, so each run here is a process of its own.
// A process that has ended and that nobody took up, so its number still
// answers, as in many a container: what the shell turns into never asks for
// the child it started. The shell itself does, before its next words, so the
// child is ended once the shell has turned. Beside it one that runs.
async function untaken(t) {
  const keeper = spawn("/bin/sh", ["-c", "sleep 60 & echo $!; exec sleep 60"], { stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => keeper.kill("SIGKILL"));
  const pid = Number(await new Promise((resolve) => keeper.stdout.once("data", resolve)));
  const told = (of, file) => fs.readFileSync(`/proc/${of}/${file}`, "latin1");
  const until = async (what, holds) => {
    for (const began = Date.now(); !holds(); await new Promise((resolve) => setTimeout(resolve, 5))) assert.ok(Date.now() - began < 40_000, what);
  };
  await until("the shell turns into the other program", () => told(keeper.pid, "cmdline").startsWith("sleep"));
  process.kill(pid, "SIGKILL");
  await until("the child ends", () => /\) Z/.test(told(pid, "stat")));
  process.kill(pid, 0);
  return { ended: pid, runs: keeper.pid };
}

test("the lock of a run that was killed is taken over at once where no process takes it up, though its number still answers", { skip: process.platform !== "linux" && "reads /proc", timeout: 60_000 }, async (t) => {
  const { ended } = await untaken(t);
  const dir = path.join(inRoot(t), "untaken");
  putAll(dir, { [path.join(LOCK, "holder.json")]: `${JSON.stringify({ host: os.hostname(), pid: ended, token: "0" })}\n` });
  const run = openShots(dir, { pwa: true });
  run.write("manifest.json", MANIFEST);
  const started = Date.now();
  run.commit(["manifest.json"]);
  assert.ok(Date.now() - started < 5_000, `moved in after ${Date.now() - started} ms`);
  assert.deepEqual(fs.readdirSync(dir), ["manifest.json"]);
});

test("a named pipe that comes to the name of an earlier run's manifest, or of a lock's holder.json, right before it is read holds no run", { skip: noModes, timeout: 120_000 }, (t) => {
  const root = inRoot(t);
  const lib = path.join(path.dirname(CLI), "lib");
  const run = (name, body) => {
    const dir = path.join(root, name);
    putAll(dir, EARLIER);
    const script = `
      const fs = require("node:fs");
      const path = require("node:path");
      const { spawnSync } = require("node:child_process");
      const dir = ${JSON.stringify(dir)};
      const lock = path.join(dir, ${JSON.stringify(LOCK)});
      // The file whose name match takes is a named pipe by the time it is opened.
      const pipeAt = (match) => {
        const real = { readFileSync: fs.readFileSync, openSync: fs.openSync };
        for (const call of Object.keys(real)) fs[call] = (file, ...rest) => {
          if (typeof file === "string" && match(path.basename(file)) && fs.lstatSync(file).isFile()) {
            fs.rmSync(file);
            spawnSync("mkfifo", [file]);
          }
          return real[call](file, ...rest);
        };
      };
      const { openShots } = require(${JSON.stringify(path.join(lib, "shots.js"))});
      ${body}`;
    const child = spawnSync(process.execPath, ["-e", script], { encoding: "utf8", timeout: 20_000, killSignal: "SIGKILL" });
    assert.deepEqual([child.status, child.signal, child.stderr], [0, null, ""], name);
    return child.stdout;
  };
  assert.equal(run("manifest", 'pipeAt((name) => name === "manifest.json"); try { openShots(dir); } catch (err) { console.log(err.message); }'), `${path.join(root, "manifest")} is not empty and holds no earlier easyscreenshotkit run. Pick another folder with --out.\n`);
  // The lock of a process that is gone: the holder.json a run finds in it, and
  // the one it takes aside.
  const stale = `fs.mkdirSync(lock); fs.writeFileSync(path.join(lock, "holder.json"), JSON.stringify({ host: require("node:os").hostname(), pid: 99999999 }));
      const { staleLock, takeOver } = require(${JSON.stringify(path.join(lib, "outdir.js"))});`;
  assert.equal(run("found", `${stale} pipeAt((name) => name === "holder.json"); console.log(staleLock(lock));`), "null\n");
  // A link that comes there is not followed either: a file elsewhere says
  // nothing of who holds this lock.
  assert.equal(run("linked", `${stale}
      const open = fs.openSync;
      const elsewhere = path.join(dir, "elsewhere.json");
      fs.openSync = (file, ...rest) => {
        if (path.basename(String(file)) === "holder.json") {
          fs.renameSync(file, elsewhere);
          fs.symlinkSync(elsewhere, file);
        }
        return open(file, ...rest);
      };
      console.log(staleLock(lock), fs.lstatSync(path.join(lock, "holder.json")).isSymbolicLink());`), "null true\n");
  assert.equal(run("taken", `${stale} const found = staleLock(lock); pipeAt((name) => /^holder-.*json$/.test(name)); console.log(takeOver(lock, found));`), "false\n");
});

// By the path, what a run reads in its part folder and what it then removes
// can be of two folders, where another user gives the names in turn.
test("a run that cannot go into its part folder removes of what is in it the folder it built its files in, and nothing else", { skip: noModes }, (t) => {
  const dir = path.join(inRoot(t), "shots");
  const run = openShots(dir);
  run.write("01-home-desktop.png", "new");
  fs.writeFileSync(path.join(run.part, "letter.txt"), "mine");
  const chdir = process.chdir;
  process.chdir = () => {
    throw new Error("ENOENT: process.chdir");
  };
  try {
    run.abort();
  } finally {
    process.chdir = chdir;
  }
  assert.deepEqual(fs.readdirSync(run.part).sort(), [`.part-${run.part.slice(-8)}`, "letter.txt"]);
});

// On a disk with no place for what macOS notes of a file, macOS can keep it
// in a file beside that one, "._" and its name, which moves and goes with it.
// It is done here for each file and folder a run makes, as nobody has run the
// kit on macOS yet: a run that takes its own folder or its lock for another's
// by such a file would save nothing on that disk.
test("the files macOS can leave beside a run's own do not make its folder or its lock another's", { skip: noModes }, (t) => {
  const dir = path.join(inRoot(t), "shots");
  putAll(dir, EARLIER);
  const real = Object.fromEntries(CALLS.map((call) => [call, fs[call]]));
  const beside = (at) => path.join(path.dirname(at), `._${path.basename(at)}`);
  const drop = (at) => real.rmSync(beside(at), { force: true });
  let made = 0;
  for (const call of ["writeFileSync", "mkdirSync"]) {
    fs[call] = (at, ...rest) => {
      const result = real[call](at, ...rest);
      real.writeFileSync(beside(at), "a note");
      made += 1;
      return result;
    };
  }
  fs.renameSync = (from, to) => {
    real.renameSync(from, to);
    if (real.existsSync(beside(from))) real.renameSync(beside(from), beside(to));
  };
  for (const call of ["unlinkSync", "rmSync"]) fs[call] = (at, ...rest) => (real[call](at, ...rest), drop(at));
  fs.rmdirSync = (at) => {
    // Nothing but such files stands in no folder's way there.
    const names = real.readdirSync(at);
    if (names.length && names.every((name) => name.startsWith("._"))) for (const name of names) real.unlinkSync(path.join(at, name));
    real.rmdirSync(at);
    drop(at);
  };
  try {
    const run = openShots(dir, { pwa: true });
    for (const [rel, text] of Object.entries(NEW)) run.write(rel, text);
    run.commit(Object.keys(NEW));
    const failed = openShots(dir, { pwa: true });
    failed.write("01-home-desktop.png", "newer");
    failed.abort();
  } finally {
    Object.assign(fs, real);
  }
  assert.ok(made > 10, `${made} made`);
  assert.deepEqual(filesIn(dir, (name) => name.startsWith("._")), NEW);
  assert.deepEqual(fs.readdirSync(dir).filter((name) => /easyscreenshotkit-/.test(name)), []);
});

// What a run whose part folder was moved away says of the folder it saves
// in: not in the system's words that a file in it is not there, nor, stopped
// with a signal, that the folder is as it was, with the moved one still in it.
test("a run whose part folder is gone as it fails, or as it is stopped, says that nothing was saved and why", { skip: noModes }, (t) => {
  const root = inRoot(t);
  const dir = path.join(root, "shots");
  const words = `Nothing was saved in ${dir}: the folder this run builds its files in is not there any more, or another stands in its place`;
  const failed = openShots(dir);
  const file = failed.file("frames");
  fs.renameSync(failed.part, path.join(root, "away"));
  failed.abort();
  assert.equal(failed.told(new Error(`ENOENT: no such file or directory, open '${file}'`)).message, words);
  for (const before of [false, true]) {
    if (before) putAll(dir, EARLIER);
    const lib = path.join(path.dirname(CLI), "lib");
    const script = `
      require(${JSON.stringify(path.join(lib, "outdir.js"))}).stopOnSignals({ name: "easyscreenshotkit" });
      const run = require(${JSON.stringify(path.join(lib, "shots.js"))}).openShots(${JSON.stringify(dir)});
      require("node:fs").renameSync(run.part, ${JSON.stringify(path.join(root, `away-${before}`))});
      process.kill(process.pid, "SIGTERM");
      setTimeout(() => {}, 20_000);`;
    const stopped = spawnSync(process.execPath, ["-e", script], { encoding: "utf8", timeout: 20_000 });
    assert.deepEqual([stopped.signal, stopped.stderr], ["SIGTERM", `easyscreenshotkit: stopped. ${words}.\n`]);
  }
});

// Ctrl-\ and three signals more ended a run at once, its part folder and its
// browser left. Two of them would write a core file, raised again.
test("a run stopped by SIGQUIT, SIGUSR2, SIGALRM or SIGXCPU leaves its folder as it was and says so, a second signal too, and ends by it, or with its code where the signal writes a core file", { skip: noModes }, (t) => {
  const dir = path.join(inRoot(t), "shots");
  putAll(dir, EARLIER);
  const before = fs.readdirSync(dir).sort();
  const lib = path.join(path.dirname(CLI), "lib");
  for (const [signal, code] of [["SIGQUIT", 131], ["SIGUSR2", null], ["SIGALRM", null], ["SIGXCPU", os.constants.signals.SIGXCPU + 128]]) {
    const script = `
      require(${JSON.stringify(path.join(lib, "outdir.js"))}).stopOnSignals({ name: "easyscreenshotkit" });
      require(${JSON.stringify(path.join(lib, "shots.js"))}).openShots(${JSON.stringify(dir)});
      process.kill(process.pid, "${signal}");
      process.kill(process.pid, "${signal}");
      setTimeout(() => {}, 20_000);`;
    const stopped = spawnSync(process.execPath, ["-e", script], { encoding: "utf8", timeout: 20_000 });
    assert.deepEqual([stopped.status, stopped.signal], [code, code ? null : signal], stopped.stderr);
    assert.equal(stopped.stderr, `easyscreenshotkit: stopped. ${dir} is as it was before this run.\n`);
    assert.deepEqual(fs.readdirSync(dir).sort(), before, signal);
  }
});

// A run's files are in one folder more than in 0.2.0, which the system, where
// a path takes 1,023 bytes at most on macOS and 4,095 on Linux, has room for
// only up to a length of the out folder's own path: past it a run makes that
// folder no more. A name of the longest a run gives, an earlier run's put
// aside among them, and with a process's number of the most digits a system
// gives (see ROOM in options.js).
test("a run makes no path longer than the system takes with the folder it adds in its part folder, and none of that name where there is no room for it", { skip: noModes }, (t) => {
  const picture = `01-${"n".repeat(PICTURE_NAME_MOST - "01--desktop.png".length)}-desktop.png`;
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  t.after(() => Object.defineProperty(process, "platform", platform));
  for (const [system, takes, bytes, adds] of [["darwin", 1_023, 800, true], ["darwin", 1_023, 801, false], ...(process.platform === "linux" ? [["linux", 4_095, 3_800, true], ["linux", 4_095, 3_801, false]] : [])]) {
    Object.defineProperty(process, "platform", { ...platform, value: system });
    const dir = exact(inRoot(t), bytes);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const real = Object.fromEntries(CALLS.map((call) => [call, fs[call]]));
    let longest = "";
    let added = false;
    const see = (at) => {
      const whole = path.resolve(String(at));
      if (Buffer.byteLength(whole) > Buffer.byteLength(longest)) longest = whole;
      added = added || whole.includes(`${path.sep}work-`);
    };
    for (const call of CALLS) {
      fs[call] = (...args) => {
        for (const at of call === "renameSync" ? args.slice(0, 2) : args.slice(0, 1)) see(at);
        return real[call](...args);
      };
    }
    try {
      for (let i = 0; i < 2; i++) {
        const run = openShots(dir, { pwa: true });
        for (const [rel, text] of Object.entries({ ...NEW, [picture]: "new" })) run.write(rel, text);
        run.commit([...Object.keys(NEW), picture]);
      }
      fs.rmSync(dir, { recursive: true });
      const demo = openDemo(dir);
      demo.write("frames/compose.html", "the page of the frames");
      demo.abort();
    } finally {
      Object.assign(fs, real);
    }
    assert.equal(added, adds, `${system}, ${bytes} bytes`);
    assert.match(longest, /[/]earlier[/]01-n+-desktop[.]png$/);
    const most = Buffer.byteLength(longest) + 10 - String(process.pid).length;
    assert.ok(most <= takes, `${most} bytes: ${longest}`);
  }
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

// A share of the network that is not there, as one behind a VPN that is off:
// Windows answers UNKNOWN to a look at it and to a mkdir there, and the run
// ended in that answer, with the user name and the password written in the path
// of one: "UNKNOWN: unknown error, mkdir '\\ada:pw@nas\work\shots'". Here the
// system answers so of such paths, and gives each the root it has on Windows,
// the share itself.
test("a folder to save in on a share that cannot be reached is told as that, with no user name and no password of it", (t) => {
  const SHARE = /^[\\/]{1,2}(nas\.example|ada:)/;
  const { realpathSync } = fs;
  const { native } = realpathSync;
  const { parse } = path;
  const real = Object.fromEntries(["lstat", "stat", "mkdir", "rmdir", "exists"].map((name) => [`${name}Sync`, fs[`${name}Sync`]]));
  t.after(() => {
    Object.assign(fs, real);
    Object.assign(realpathSync, { native });
    Object.assign(path, { parse });
  });
  const unknown = (ask, name) => (at, ...rest) => {
    if (!SHARE.test(String(at))) return ask(at, ...rest);
    throw Object.assign(new Error(`UNKNOWN: unknown error, ${name} '${at}'`), { errno: -4094, code: "UNKNOWN", syscall: name, path: at });
  };
  for (const name of ["lstat", "stat", "mkdir", "rmdir"]) fs[`${name}Sync`] = unknown(fs[`${name}Sync`], name);
  fs.existsSync = (at) => !SHARE.test(String(at)) && real.existsSync(at);
  realpathSync.native = unknown(native, "realpath");
  if (process.platform !== "win32") path.parse = (at) => (SHARE.test(at) ? { ...parse(at), root: path.win32.parse(path.win32.resolve(`/${at}`)).root } : parse(at));
  for (const [given, told] of [
    ["//nas.example/work/@acme", "//nas.example/work/@acme"],
    ["//ada:PLANTED@files.example/work/shots", "//...@files.example/work/shots"],
    ["//ada:PLAN/T@ED@files.example/work/shots", "//...@files.example/work/shots"],
  ]) {
    for (const open of [openShots, openDemo]) assert.throws(() => open(given), { message: `${told} cannot be made: the drive or share it is on cannot be reached. Check the connection to it, or pick another folder with --out.` });
    // A folder that is not there yet, to the look that makes nothing.
    prepareDir(given);
    prepareDemoDir(given);
  }
});

test("a folder to save in whose name holds a sign Windows takes in no name is told as that there", (t) => {
  const root = inRoot(t);
  const { mkdirSync } = fs;
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  t.after(() => {
    fs.mkdirSync = mkdirSync;
    Object.defineProperty(process, "platform", platform);
  });
  if (process.platform !== "win32") {
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    fs.mkdirSync = (at, ...rest) => {
      if (/[<>:"|?*\u0001]/.test(at)) throw Object.assign(new Error(`EINVAL: invalid argument, mkdir '${at}'`), { errno: -4071, code: "EINVAL", syscall: "mkdir", path: at });
      return mkdirSync(at, ...rest);
    };
  }
  for (const [name, sign] of [["take ? one", "a ?"], ["a:b", "a :"], ['"shots"', 'a "'], ["x\u0001y", "a control character"]]) {
    const given = path.join(root, name, "shots");
    for (const open of [openShots, openDemo]) assert.throws(() => open(given), { message: `${given} cannot be made: it holds a name with ${sign} in it, which Windows takes in no name. Pick another folder with --out.` });
  }
  assert.deepEqual(fs.readdirSync(root), []);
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
