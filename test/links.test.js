"use strict";

// lib/links.js on real folders and links. The file is the same in every kit
// that has lib/links.js: a change to one is a change to all.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const LIB = path.join(__dirname, "..", "skills", require("../package.json").name, "scripts", "lib", "links.js");
const { throughLink } = require(LIB);

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "links-test-")));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const posix = { skip: process.platform === "win32" ? "Windows lets few users make a link" : false };
const linux = { skip: process.platform === "linux" ? false : "only Linux takes a name of any bytes" };
const users = { skip: process.platform === "win32" ? "Windows names no user of a file" : false };

const ITSELF = "it is a link, and the kit writes to no folder through one: give the folder itself as --out";
const OUT = "a link that leads out of the folder the kit runs in: give the folder itself as --out";
const THEIRS = "a link another user made: give the folder itself as --out";
const LOST = "is a link the kit cannot follow to its end: give a folder that is not below it as --out";

let made = 0;
// A place of its own for a test: `project`, the folder the run is started in,
// and `elsewhere` beside it.
function place() {
  const root = path.join(dir, `place-${++made}`);
  const project = path.join(root, "project");
  const elsewhere = path.join(root, "elsewhere");
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(elsewhere);
  return { root, project, elsewhere };
}

const judged = (start, at, more = {}) => throughLink(at, { kit: "the kit", start, ...more });

// Whether the system goes from `at`, read from `start`, to the folder
// `where`: a folder made there by that path is looked for in it.
function goesTo(start, at, where) {
  const name = "made-to-see";
  const by = path.resolve(start, at, name);
  fs.mkdirSync(by);
  try {
    return fs.existsSync(path.join(where, name));
  } finally {
    fs.rmdirSync(by);
  }
}

test("a folder with no link on the way to it is taken, there or not, named from the start folder or whole", () => {
  const { root, project } = place();
  fs.mkdirSync(path.join(project, "own", "deeper"), { recursive: true });
  for (const at of ["own", "own/deeper", "new", "new/and/deeper", ".", "../beside", path.join(root, "beside", "new"), path.parse(root).root]) assert.equal(judged(project, at), null, at);
});

test("a folder that is a link itself is refused wherever it leads, with a slash after it too", posix, () => {
  const { root, project, elsewhere } = place();
  fs.mkdirSync(path.join(project, "real"));
  fs.symlinkSync("real", path.join(project, "inside"));
  fs.symlinkSync("../elsewhere", path.join(project, "outside"));
  fs.symlinkSync("nowhere", path.join(project, "lost"));
  fs.symlinkSync(elsewhere, path.join(root, "users"));
  for (const at of ["inside", "outside", "outside/", "lost", path.join(root, "users"), "../users"]) assert.equal(judged(project, at), ITSELF, at);
});

test("a folder below a link in the start folder that leads out of it is refused, by the name of the link as the user gave it", posix, () => {
  const { root, project, elsewhere } = place();
  fs.mkdirSync(path.join(project, "sub"));
  fs.mkdirSync(path.join(elsewhere, "kits"));
  fs.symlinkSync("../elsewhere", path.join(project, "media"));
  fs.symlinkSync(elsewhere, path.join(project, "sub", "whole"));
  // Through another link of the project's, which leads out itself.
  fs.symlinkSync("media/kits", path.join(project, "chain"));
  assert.ok(goesTo(project, "media", elsewhere) && goesTo(project, "chain", path.join(elsewhere, "kits")));
  for (const [at, by] of [
    ["media/fit", "media"],
    ["media/new/fit", "media"],
    ["./sub/../media/fit", "media"],
    ["sub/whole/fit", path.join("sub", "whole")],
    ["chain/fit", "chain"],
    [path.join(project, "media", "fit"), path.join(project, "media")],
  ]) assert.equal(judged(project, at), `${by}, on its way, is ${OUT}`, at);
  // The start folder named by a link of the user's: the project's still leads
  // out of it.
  fs.symlinkSync("project", path.join(root, "alias"));
  assert.equal(judged(project, path.join(root, "alias", "media", "fit")), `${path.join(root, "alias", "media")}, on its way, is ${OUT}`);
  assert.equal(judged(project, "../alias/media/fit"), `${path.join("..", "alias", "media")}, on its way, is ${OUT}`);
});

test("a link that stays in the start folder, one that folder is reached by and one of the user's outside it are gone through", posix, () => {
  const { root, project, elsewhere } = place();
  fs.mkdirSync(path.join(project, "real", "deeper"), { recursive: true });
  fs.symlinkSync("real", path.join(project, "inside"));
  fs.symlinkSync(path.join(project, "real", "deeper"), path.join(project, "whole"));
  fs.symlinkSync("inside/../real/./deeper//", path.join(project, "round"));
  fs.symlinkSync("project", path.join(root, "alias"));
  fs.symlinkSync("elsewhere", path.join(root, "users"));
  fs.symlinkSync("users", path.join(root, "again"));
  assert.ok(goesTo(project, "round", path.join(project, "real", "deeper")) && goesTo(project, "../again", elsewhere));
  for (const at of ["inside/fit", "whole/fit", "round/fit", "inside/deeper/new/fit", "../alias/fit", "../alias/inside/fit", "../users/fit", "../again/new/fit", path.join(root, "users", "fit")]) assert.equal(judged(project, at), null, at);
});

test("a link of the user's that leads through one in the start folder that leads out is refused", posix, () => {
  const { root, project, elsewhere } = place();
  fs.symlinkSync("../elsewhere", path.join(project, "media"));
  fs.symlinkSync("project/media", path.join(root, "users"));
  assert.ok(goesTo(project, "../users", elsewhere));
  assert.equal(judged(project, "../users/fit"), `${path.join("..", "users")}, on its way, leads through ${OUT}`);
});

test("a .. in a link's text goes up from where the name before it leads, as the system goes, not back over that name", posix, () => {
  const { root, project } = place();
  // By its text, x is y/../z, the z in the folder x is in; y leads to the
  // project, so the system goes to the z beside the project.
  const deep = path.join(project, "a", "b", "c");
  fs.mkdirSync(path.join(deep, "z"), { recursive: true });
  fs.mkdirSync(path.join(root, "z"));
  fs.symlinkSync("../../..", path.join(deep, "y"));
  fs.symlinkSync("y/../z", path.join(deep, "x"));
  assert.ok(goesTo(project, "a/b/c/x", path.join(root, "z")));
  assert.equal(judged(project, "a/b/c/x/fit"), `${path.join("a", "b", "c", "x")}, on its way, is ${OUT}`);
});

test("a link that leads nowhere, below a file or round in a loop is left to the kit's own words, as the system finds nothing there", posix, () => {
  const { project } = place();
  fs.writeFileSync(path.join(project, "file"), "");
  fs.symlinkSync("nowhere/at/all", path.join(project, "lost"));
  fs.symlinkSync("lost/more", path.join(project, "again"));
  fs.symlinkSync("file/below", path.join(project, "below"));
  fs.symlinkSync("loop", path.join(project, "loop"));
  fs.symlinkSync("n".repeat(300), path.join(project, "long"));
  for (const at of ["lost/fit", "again/fit", "below/fit", "loop/fit", "long/fit", "file/fit", `${"n".repeat(300)}/fit`]) {
    assert.equal(judged(project, at), null, at);
    assert.throws(() => fs.mkdirSync(path.join(project, at), { recursive: true }), at);
  }
});

test("as many links as the system follows are followed, and past them there is nothing to be led to", posix, () => {
  const { root, project, elsewhere } = place();
  fs.symlinkSync("elsewhere", path.join(root, "link-1"));
  for (let n = 2; n <= 45; n++) fs.symlinkSync(`link-${n - 1}`, path.join(root, `link-${n}`));
  let most = 0;
  while (most < 45 && fs.existsSync(path.join(root, `link-${most + 1}`))) most++;
  assert.ok(most >= 8 && most < 45, `${most}`);
  // Each of them the user's, but for the last, in the start folder.
  fs.symlinkSync(`../link-${most - 1}`, path.join(project, "last"));
  fs.symlinkSync(`../link-${most}`, path.join(project, "past"));
  assert.ok(goesTo(project, "last", elsewhere));
  assert.equal(judged(project, "last/fit"), `last, on its way, is ${OUT}`);
  assert.equal(judged(project, `../link-${most}/fit`), null);
  assert.equal(judged(project, "past/fit"), null);
  assert.ok(!fs.existsSync(path.join(project, "past")));
});

// Folders below `base`, one in another, whose whole path is longer than any
// system takes, made from inside, with a link in the last to `to`. `steps`
// links lead down there, each by a text short enough for its system:
// step-1 four folders down, step-2 four below that, and so on.
function deepBelow(base, to) {
  const name = "d".repeat(200);
  const from = process.cwd();
  const count = 24;
  process.chdir(base);
  try {
    for (let n = 1; n <= count; n++) {
      fs.mkdirSync(name);
      process.chdir(name);
    }
    fs.symlinkSync(to, "end");
  } finally {
    process.chdir(from);
  }
  const four = Array(4).fill(name).join("/");
  for (let n = 1; n <= count / 4; n++) fs.symlinkSync(n === 1 ? four : `step-${n - 1}/${four}`, path.join(base, `step-${n}`));
  return {
    name,
    steps: count / 4,
    // Two halves, each of a path the system takes, so both can be removed.
    undo: () => fs.renameSync(path.join(base, ...Array(count / 2).fill(name)), path.join(base, "half")),
  };
}

test("a link that leads by a folder whose whole path is longer than the system takes is refused, as the system follows it to its end and the walk cannot", posix, () => {
  const { project, elsewhere } = place();
  const deep = deepBelow(project, elsewhere);
  try {
    fs.symlinkSync(`step-${deep.steps}/end`, path.join(project, "media"));
    assert.ok(goesTo(project, "media", elsewhere));
    assert.throws(() => fs.realpathSync.native(path.join(project, "media")), { code: "ENAMETOOLONG" });
    assert.equal(judged(project, "media/fit"), `media, on its way, ${LOST}`);
    assert.equal(judged(project, path.join(project, "media", "new", "fit")), `${path.join(project, "media")}, on its way, ${LOST}`);
    // Down the same folders by the user's own names, past the last link.
    assert.equal(judged(project, `step-${deep.steps - 1}/${deep.name}/${deep.name}/${deep.name}/${deep.name}/end/fit`), `step-${deep.steps - 1}, on its way, ${LOST}`);
    // A link among them whose end the walk reaches is gone through.
    assert.equal(judged(project, "step-1/fit"), null);
  } finally {
    deep.undo();
  }
});

test("a link whose text is not UTF-8 is refused where it leads somewhere, and never taken for the folder that text reads as", linux, () => {
  const { project, elsewhere } = place();
  const bytes = Buffer.from([0x66, 0xff]);
  // f and a byte that is no UTF-8 leads out, and a plain folder has the name
  // it reads as.
  fs.symlinkSync("../elsewhere", Buffer.concat([Buffer.from(`${project}/`), bytes]));
  fs.mkdirSync(path.join(project, bytes.toString("utf8")));
  fs.symlinkSync(bytes, path.join(project, "media"));
  assert.ok(goesTo(project, "media", elsewhere));
  assert.equal(judged(project, "media/fit"), `media, on its way, ${LOST}`);
  assert.equal(judged(project, `${bytes.toString("utf8")}/fit`), null);
});

test("a link whose end is another place for the system than for the walk is refused", posix, () => {
  const { project } = place();
  fs.mkdirSync(path.join(project, "one"));
  fs.mkdirSync(path.join(project, "two"));
  fs.symlinkSync("one", path.join(project, "media"));
  const read = fs.readlinkSync;
  // As a system that reads a link in a way of its own would answer.
  fs.readlinkSync = (at, ...rest) => (path.basename(String(at)) === "media" ? Buffer.from("two") : read(at, ...rest));
  try {
    assert.equal(judged(project, "media/fit"), `media, on its way, ${LOST}`);
  } finally {
    fs.readlinkSync = read;
  }
  assert.equal(judged(project, "media/fit"), null);
});

// Runs `body` with each path that `whose` gives a user for, by its number, as
// that user's, as the system would say of one another user put in a folder
// they may write in too. This user cannot make one.
function ownedBy(whose, body) {
  const kept = { lstatSync: fs.lstatSync, statSync: fs.statSync };
  for (const name of Object.keys(kept)) {
    fs[name] = (at, ...rest) => {
      const s = kept[name](at, ...rest);
      const uid = s && whose(path.resolve(String(at)));
      return uid === undefined || !s ? s : Object.assign(s, { uid: typeof s.uid === "bigint" ? BigInt(uid) : uid });
    };
  }
  try {
    return body();
  } finally {
    Object.assign(fs, kept);
  }
}
const ANOTHER = 54321;

test("a link another user put on the way is not gone through, one below another link either, but where the folder it is in is theirs, or where it is the system's", users, () => {
  const { root, project } = place();
  const way = path.join(root, "way");
  fs.symlinkSync("elsewhere", way);
  fs.symlinkSync("way", path.join(root, "users"));
  const by = (whose, at) => ownedBy(whose, () => judged(project, at));
  const theirs = (at) => (at === way ? ANOTHER : undefined);
  assert.equal(by(theirs, "../way/fit"), `${path.join("..", "way")}, on its way, is ${THEIRS}`);
  assert.equal(by(theirs, "../users/fit"), `${path.join("..", "users")}, on its way, leads through ${THEIRS}`);
  // Linux gives no way through such a link in a folder like /tmp.
  const stat = fs.statSync;
  fs.statSync = (at, ...rest) => {
    if ([way, path.join(root, "users")].includes(String(at))) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    return stat(at, ...rest);
  };
  try {
    assert.equal(by(theirs, "../users/fit"), `${path.join("..", "users")}, on its way, leads through ${THEIRS}`);
  } finally {
    fs.statSync = stat;
  }
  assert.equal(by((at) => (at === way || at === root ? ANOTHER : undefined), "../way/fit"), null);
  assert.equal(by((at) => (at === way ? 0 : undefined), "../way/fit"), null);
  assert.equal(judged(project, "../way/fit"), null);
});

test("with the start folder gone a whole path is judged all the same, and names are shown as the kit shows them", posix, () => {
  const { root, project } = place();
  fs.symlinkSync("../elsewhere", path.join(project, "media"));
  fs.symlinkSync("elsewhere", path.join(root, "way"));
  assert.equal(judged(null, path.join(project, "media", "fit")), null);
  assert.equal(judged(null, path.join(root, "way")), ITSELF);
  assert.equal(ownedBy((at) => (at === path.join(root, "way") ? ANOTHER : undefined), () => judged(null, path.join(root, "way", "fit"))), `${path.join(root, "way")}, on its way, is ${THEIRS}`);
  assert.equal(judged(project, "media/fit", { shown: (at) => `<${at}>` }), `<media>, on its way, is ${OUT}`);
});

test("the start folder is the one the process runs in where none is given", posix, () => {
  const { project } = place();
  fs.symlinkSync("../elsewhere", path.join(project, "media"));
  const run = spawnSync(process.execPath, ["-e", `process.stdout.write(String(require(${JSON.stringify(LIB)}).throughLink("media/fit", { kit: "the kit" })))`], { cwd: project, encoding: "utf8" });
  assert.equal(run.stdout, `media, on its way, is ${OUT}`, run.stderr);
});

test("the walk looks once at each name on the way, those in the texts of links among them", posix, () => {
  const { project } = place();
  fs.mkdirSync(path.join(project, "real"));
  const back = "real/../".repeat(100);
  for (let n = 1; n <= 8; n++) fs.symlinkSync(n === 1 ? `${back}real` : `back-${n - 1}/../${back}real`, path.join(project, `back-${n}`));
  assert.ok(goesTo(project, "back-8", path.join(project, "real")));
  const lstat = fs.lstatSync;
  let looks = 0;
  fs.lstatSync = (...args) => {
    looks++;
    return lstat(...args);
  };
  try {
    assert.equal(judged(project, `back-8/${"a/".repeat(400)}fit`), null);
  } finally {
    fs.lstatSync = lstat;
  }
  // 8 links, 101 names in the text of each, and the names of the folder.
  assert.ok(looks < 8 * 102 + project.split(path.sep).length + 10, `${looks} looks`);
});
