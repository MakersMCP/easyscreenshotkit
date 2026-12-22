"use strict";

// The folder a run saves in, and what a run that does not end well leaves
// there: what was there before, and nothing more.
//
// A run builds its files in a part folder inside the folder it saves in,
// .easyscreenshotkit-part-<pid>-<8 hex digits>, so they are on that disk
// and get the access its default ACL gives, as files written there directly
// would. The part folder itself is this user's alone (see makePart()), so in
// a folder that others may write to as well, no one else puts a file or a
// link where the run writes. Once the run has ended well, commit() puts them
// in place: the earlier run's files go aside into the part folder, the new
// ones come in, and the new manifest (manifest.json, or steps.json for a
// demo) takes the place of the old one in one rename, last. Only then do the
// earlier files go, with the part folder. So at no moment is the folder
// without a manifest, or without the files of one run or the other. A run
// that fails, is refused or is stopped removes its part folder and leaves
// the rest as it was. commit() is synchronous: Node runs a signal's handler
// between two synchronous steps, never in the middle of one.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { killBrowsers, removeProfiles } = require("./chrome");
const { killChildren } = require("./ffmpeg");
const { printed, jsonText, lineOf, startedIn } = require("./pick");

// A run's part folder, named by the process that made it.
const PART = /^\.easyscreenshotkit-part-(\d+)-[0-9a-f]{8}$/;
// A run killed outright (kill -9) cannot remove its part folder. A later run
// that ends well in that folder removes it once its process is gone and
// nothing in it has changed for this long: longer than a run can take, so a
// run on another machine or in a container, whose process this machine does
// not see, keeps its own while it works in a shared folder.
const STALE = 30 * 60 * 1000;

// What is at a path, or undefined when nothing is (a file where a folder of
// the path should be included).
const lstat = (at) => {
  try {
    return fs.lstatSync(at, { throwIfNoEntry: false });
  } catch (err) {
    if (err.code === "ENOTDIR") return undefined;
    throw err;
  }
};
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// The runs of this process that have begun and not ended.
const live = new Set();
// The folder the last run that ended well saved in.
let saved = "";
let hooked = false;

// Opens a run in dir, which is made when it is missing. spec says what the
// run saves there:
//   marker    the manifest that marks the folder as a run's, put in place last
//   accepts   whether a marker read from the folder is an earlier run's
//   refusal   the error for a folder that holds anything else
//   earlier   the earlier run's files in the folder, as paths inside it
//   ignore    names in the folder that do not count, (name, folder) => bool
//   files     names the run saves as files, refused when they are folders
//   folders   names the run saves as folders, refused when they are files
//   claim     more checks before the run starts, (dir, folder) => void
//   tidy      folders to remove once a run that ended well left them empty
// Returns the run: file(rel) is where a file of it is written, write(rel,
// data) writes one, commit(outputs) puts them in place, abort() takes them
// away and told(err) names, in what went wrong, the folder instead of the
// part folder. Until commit(), the run's part folder is all it adds to the
// folder.
function begin(dir, spec) {
  const target = path.resolve(dir);
  // The folders made for the run, deepest first, removed again when it
  // does not end well.
  const made = toMake(target);
  const part = path.join(target, `.easyscreenshotkit-part-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  let own;
  try {
    throughLink(dir, target);
    makeFolder(dir, target);
    check(dir, target, spec);
    claim(dir, target, spec);
    own = makePart(dir, part);
  } catch (err) {
    removeMade(made);
    throw err;
  }
  const run = { dir, target, part, own, spec, made, existed: made.length === 0, ended: false };
  run.file = (rel) => {
    stillThere(run, rel);
    return path.join(part, rel);
  };
  run.write = (rel, data) => write(run, rel, data);
  run.commit = (outputs) => commit(run, outputs);
  run.abort = () => abort(run);
  run.told = (err) => told(run, err);
  live.add(run);
  if (!hooked) {
    hooked = true;
    // However the process ends, a run that has not ended leaves no part
    // folder, and no browser or ffmpeg of it runs on.
    process.on("exit", () => stopAll());
  }
  return run;
}

// Makes a run's part folder and gives what tells it from any other folder
// (see isPart()): its owner and its mode, as the disk keeps them.
//
// Its mode is 0700 from the start, whatever the umask, the out folder and
// its default ACL give, so no one else reads in it what the run builds, or
// puts anything in it. Until 0.2.0 it had the mode of any folder made there,
// and in an out folder that a group shares, another member of the group who
// put a link in it under the name of a file of the run's had the run write
// that file where the link leads, over a file of this user's that they may
// not write to themselves. The files keep the access the out folder gives:
// the mode cuts what the part folder's own access is, and not the default
// ACL it hands on to what is made in it. mkdir and not mkdtemp, so that its
// name holds the process's number.
//
// The mark in it, an empty folder named by the last eight digits of its own
// name, tells it from a folder of another kind moved to its name (see
// isPart()). It has not the whole name: its path stays shorter so than the
// longest one a run makes there, which the out folder leaves room for (ROOM
// in options.js). It is this process's own, so its owner is the one this
// disk gives what this user makes, which is one user for everything on some
// (a network share, a disk with no owners): a part folder with another owner
// came in the place of the one just made. A disk that keeps no modes, as
// NTFS often is on Linux, gives the folder the mode every folder has there,
// which is all that is asked of it then. A folder and not a file, as it is
// made and removed with no file descriptor (see removePart()).
const markOf = (part) => path.join(part, `.part-${path.basename(part).slice(-8)}`);
function makePart(dir, part) {
  const taken = () => new Error(`${dir} cannot be written to: something else came in the place of the folder the run had just made there to build its files in. Pick another folder with --out.`);
  let made = false;
  try {
    fs.mkdirSync(part, { mode: 0o700 });
    made = true;
    const s = lstat(part);
    if (!s || !s.isDirectory()) throw taken();
    try {
      fs.mkdirSync(markOf(part));
    } catch (err) {
      throw err.code === "EEXIST" ? taken() : err;
    }
    const mark = lstat(markOf(part));
    if (!mark || mark.uid !== s.uid) {
      fs.rmdirSync(markOf(part));
      throw taken();
    }
    return { uid: s.uid, mode: s.mode & 0o777 };
  } catch (err) {
    // Empty, as the run left it: a full disk can have room for the folder
    // and none for its mark.
    if (made) {
      try {
        fs.rmdirSync(part);
      } catch {
        // Not the folder it made.
      }
    }
    if (!refused(err)) throw err;
    throw new Error(`${dir} cannot be written to: ${refused(err)}. Pick another folder with --out.`);
  }
}

// Whether what stands at a part folder's path is one, of this user's: a
// folder of its own and no link, with the owner and the mode that this run's
// own had when it was made (own, see makePart()), and the mark in it. By its
// name alone it can be any folder: in a folder that others may write to,
// they can move another folder of this user's to that name, and a run that
// removed it by its name took with it files they could not have removed
// themselves. They can give no folder of this user's that mode, and put
// nothing into one that has it.
const ofRun = (s, own) => Boolean(s) && s.isDirectory() && s.uid === own.uid && (s.mode & 0o777) === own.mode;
function isPart(at, own) {
  if (!ofRun(lstat(at), own)) return false;
  const mark = lstat(markOf(at));
  return Boolean(mark) && mark.isDirectory();
}

// Removes a part folder, its mark last, so that one whose removal is cut
// short is known as a run's by the next: with the mark in it, or empty.
// Synchronous and short: a process that is being stopped may have a second
// left before it is killed outright. Whether it is gone is looked at, and
// an empty folder is removed with no file descriptor: Node.js 24's removal
// needs one, so a run whose process had as many files open as it may left
// its empty part folder, and the folder it made for it, in place.
function removePart(at, own) {
  for (let tries = 0; tries < 3 && isPart(at, own); tries++) {
    let names = [];
    try {
      names = fs.readdirSync(at);
    } catch {
      // No file descriptor is left to read it with.
    }
    for (const name of names) {
      if (path.join(at, name) === markOf(at)) continue;
      try {
        fs.rmSync(path.join(at, name), { recursive: true, force: true });
      } catch {
        // Something is still being written in it.
      }
    }
    try {
      fs.rmdirSync(markOf(at));
      fs.rmdirSync(at);
      return;
    } catch {
      // Not empty yet: it keeps its mark.
      try {
        fs.mkdirSync(markOf(at));
      } catch {
        // There still, or its folder is gone.
      }
    }
    // Once more a moment later.
    pause(50);
  }
}

// Stops a write in a part folder that is not there any more, or that
// another folder stands in the place of.
function stillThere(run, rel) {
  if (isPart(run.part, run.own)) return;
  throw Object.assign(new Error(`Could not save ${rel.split(path.sep).join("/")} in ${run.dir}: the folder this run builds its files in is not there any more, or another stands in its place`), { saveFailed: true });
}

// The folders that are not there yet on the way to target, deepest first:
// up to the first one that is there, or to the root of its disk, which
// cannot be made. On Windows a drive or a network share that is not there
// (E:\ with no E: drive) is such a root.
function toMake(target, { exists = fs.existsSync, paths = path } = {}) {
  const missing = [];
  for (let at = target; !exists(at); at = paths.dirname(at)) {
    if (paths.dirname(at) === at) break;
    missing.push(at);
  }
  return missing;
}

// Why the disk refuses a folder made in a place, as a person says it. A
// full quota comes from Node as UNKNOWN (errno -122) on Linux.
const REFUSED = {
  EACCES: "permission to write there is denied",
  EPERM: "permission to write there is denied",
  EROFS: "its disk is read-only",
  ENOSPC: "the disk is full",
  EDQUOT: "your disk quota is full",
  // A name longer than the disk takes, or a path longer than the system
  // takes, for a folder that changed under the run: a run holds the folder
  // it is given, or the one by default, to the names and the room it needs
  // before any work (namesOf() and pathsOf() in options.js, and for a
  // demo's steps file's host demo.js). Node's words were "ENAMETOOLONG:
  // name too long, mkdir '...'", with the whole path.
  ENAMETOOLONG: "its path, or a name in it, is longer than its disk takes",
};
const refused = (err) => REFUSED[err.errno === -122 ? "EDQUOT" : err.code];

// Makes the folder a run saves in, with the folders above it.
function makeFolder(dir, target) {
  try {
    fs.mkdirSync(target, { recursive: true });
  } catch (err) {
    const root = path.parse(target).root;
    if (err.code === "ENOENT" && root && !fs.existsSync(root)) throw new Error(`${dir} cannot be made: ${root} is not there. Check the drive, or pick another folder with --out.`);
    // A link that leads nowhere fails as ENOENT.
    const file = ["EEXIST", "ENOTDIR", "ENOENT"].includes(err.code) && inTheWay(target);
    if (file) throw new Error(notAFolder(dir, target, file));
    if (refused(err)) throw new Error(`${dir} cannot be made: ${refused(err)}. Pick another folder with --out.`);
    throw err;
  }
}

// Whether a link was put in the folder `home` by one whose place that is:
// this user, the system's own (root), or the user the folder belongs to, as
// a service that lays out a folder for a run does. Another user who may
// write in the folder, as in a shared one, is none of these. Windows names
// no user of a file.
function rightful(s, home) {
  if (typeof process.getuid !== "function" || s.uid === process.getuid() || s.uid === 0) return true;
  const folder = fs.statSync(home, { throwIfNoEntry: false });
  return Boolean(folder) && s.uid === folder.uid;
}

// Refuses a folder that a run would save in over a link, as musicfit does. A
// project or an archive can bring a link, which git, tar and unzip make as
// this user, and through it a run would write, and remove the files of an
// earlier run, wherever it leads. So a run saves in no folder through a link
// at its own name, nor through one on its way that is in the folder the run
// started in and leads out of it, nor through one another user put there.
// Any other link on the way is the system's or this user's own, as /tmp is
// on a Mac. A file in the way and a link that leads nowhere are inTheWay()'s
// to name.
function throughLink(dir, target) {
  try {
    if (inTheWay(target)) return;
  } catch {
    // A path the disk does not take, or that this user may not look into:
    // nothing is made or saved there, and makeFolder() says why.
    return;
  }
  const refuse = (why) => {
    throw new Error(`Cannot write to ${dir}: ${why}: give the folder itself as --out.`);
  };
  const within = (at, folder) => at === folder || at.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);
  for (let at = target; path.dirname(at) !== at; at = path.dirname(at)) {
    let s;
    let home;
    let to;
    let here;
    try {
      s = lstat(at);
      if (!s || !s.isSymbolicLink()) continue;
      home = fs.realpathSync.native(path.dirname(at));
      to = fs.realpathSync.native(at);
      // None where the run started in a folder that is not there any more.
      const start = startedIn();
      here = start === null ? null : fs.realpathSync.native(start);
    } catch {
      continue;
    }
    if (at === target) refuse("it is a link, and easyscreenshotkit writes to no folder through one");
    const named = path.isAbsolute(dir) ? at : path.relative(process.cwd(), at) || at;
    if (here !== null && within(home, here) && !within(to, here)) refuse(`${named}, on its way, is a link that leads out of the folder easyscreenshotkit runs in`);
    if (!rightful(s, home)) refuse(`${named}, on its way, is a link another user made`);
  }
}

// What stands where the folder a run saves in, or a folder above it, has
// to be: the first path on the way that is there and is no folder, with
// what it is, or null.
function inTheWay(target) {
  const way = [];
  for (let at = target; ; at = path.dirname(at)) {
    way.unshift(at);
    if (path.dirname(at) === at) break;
  }
  for (const at of way) {
    const s = lstat(at);
    if (!s) return null;
    if (s.isDirectory()) continue;
    if (!s.isSymbolicLink()) return { at, what: "a file" };
    let real;
    try {
      real = fs.statSync(at);
    } catch {
      return { at, what: "a link that leads nowhere" };
    }
    if (!real.isDirectory()) return { at, what: "a link to a file" };
  }
  return null;
}

// The refusal for a folder that a file stands in the way of. The path is
// told the way dir is, from the current folder when dir is.
function notAFolder(dir, target, { at, what }) {
  if (at === target) return `${dir} is ${what}, and this run saves its files in a folder of that name. Move it, or pick another folder with --out.`;
  const shown = path.isAbsolute(dir) ? at : path.relative(process.cwd(), at) || at;
  return `${dir} cannot be made: ${shown} is ${what}. Move it, or pick another folder with --out.`;
}

// Files a file browser leaves in a folder it has shown (Finder, Windows
// Explorer): they make no folder anyone's, and a run leaves them be.
const SHOWN = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

// The folder holds nothing, or an earlier run of the same kind.
function check(dir, target, spec) {
  const names = fs.readdirSync(target).filter((name) => !PART.test(name) && name !== LOCK && !SHOWN.has(name.toLowerCase()) && !(spec.ignore && spec.ignore(name, target)));
  if (!names.length) return;
  const marker = path.join(target, spec.marker);
  let earlier = null;
  try {
    // Only a regular file: reading a named pipe would wait for whatever
    // writes to it, and hold the process so that a stop cannot be heard.
    if (fs.statSync(marker).isFile()) earlier = JSON.parse(fs.readFileSync(marker, "utf8"));
  } catch {
    // Not a run of ours.
  }
  if (!earlier || !spec.accepts(earlier)) throw new Error(spec.refusal(dir));
}

// Whether rel is a folder inside root, each folder on the way a folder of
// its own and not a link to one elsewhere (or a Windows junction): a run
// moves and removes nothing outside the folder it saves in.
function realFolder(root, rel) {
  let at = root;
  for (const name of String(rel).split(/[\\/]/).filter(Boolean)) {
    at = path.join(at, name);
    const s = lstat(at);
    if (!s || !s.isDirectory()) return false;
  }
  return true;
}

// The refusal for something of the lock's name that is no folder of its
// own (see lock()): a run never takes it for a lock, nor goes through it.
function notALock(dir, s) {
  return `${path.join(dir, LOCK)} is ${s.isSymbolicLink() ? "a link" : "a file"}, and this run makes a folder of that name there while it puts its files in place.`;
}

// Checked before any work, so a run does not fail at its end over a name it
// cannot save under.
function claim(dir, target, spec) {
  const held = lstat(path.join(target, LOCK));
  if (held && !held.isDirectory()) throw new Error(`${notALock(dir, held)} Move it, or pick another folder with --out.`);
  for (const name of spec.folders || []) {
    const s = lstat(path.join(target, name));
    if (s && !s.isDirectory()) throw new Error(`${path.join(dir, name)} is ${s.isSymbolicLink() ? "a link" : "a file"}, and this run saves a folder of that name there. Move it, or pick another folder with --out.`);
  }
  for (const name of spec.files || []) {
    const s = lstat(path.join(target, name));
    if (s && s.isDirectory()) throw new Error(`${path.join(dir, name)} is a folder, and this run saves its ${name.split(path.sep).join("/")} there. Move it, or pick another folder with --out.`);
  }
  if (spec.claim) spec.claim(dir, target);
}

// Whether a run may save in dir, as begin() decides it, without changing
// anything. A folder that is not there yet may.
function checkDir(dir, spec) {
  const target = path.resolve(dir);
  const file = inTheWay(target);
  if (file) throw new Error(notAFolder(dir, target, file));
  throughLink(dir, target);
  if (!fs.existsSync(target)) return;
  check(dir, target, spec);
  claim(dir, target, spec);
}

// Makes the folders of rel inside root one at a time, never root itself: a
// write that comes after the run was stopped finds no part folder and
// fails, instead of making it again. One that is there already has to be a
// folder of its own: through a link, the run would make its folders and
// put its files elsewhere, and a file is in the way. made, when given, gets
// the ones made.
function folders(root, rel, made = null) {
  let at = root;
  for (const name of String(rel).split(/[\\/]/).filter((part) => part && part !== ".")) {
    at = path.join(at, name);
    try {
      fs.mkdirSync(at);
      if (made) made.push(at);
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      const s = lstat(at);
      if (s && !s.isDirectory()) throw Object.assign(new Error(`${at} is ${s.isSymbolicLink() ? "a link" : "a file"}`), { code: "ENOTDIR", at, link: s.isSymbolicLink() });
    }
  }
}

// A file of the run, written whole in its part folder. A full disk or quota
// comes back from Node as "UNKNOWN: unknown error, write" (EDQUOT), which
// says nothing; this says what. saveFailed marks the error: a run that could
// not save one of its files has not ended well, whichever file it was.
function write(run, rel, data) {
  if (run.ended) throw new Error(`This run has stopped, so nothing more is saved in ${run.dir}.`);
  stillThere(run, rel);
  try {
    folders(run.part, path.dirname(rel));
    // Made anew, never written through a name that is there already.
    const at = path.join(run.part, rel);
    fs.rmSync(at, { force: true });
    fs.writeFileSync(at, data, { flag: "wx" });
  } catch (err) {
    const full = err.code === "ENOSPC" || err.code === "EDQUOT" || err.errno === -122;
    throw Object.assign(new Error(`Could not save ${rel.split(path.sep).join("/")} in ${run.dir}: ${full ? "the disk, or your disk quota, is full" : err.message}`), { saveFailed: true });
  }
}

// Windows can refuse a rename for a moment while a virus scanner or a sync
// client reads a file that was just written, so it is tried again for up
// to two seconds there. Synchronous, like the whole commit.
function rename(from, to) {
  for (let waited = 0; ; waited += 50) {
    try {
      return fs.renameSync(from, to);
    } catch (err) {
      if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(err.code) || waited >= 2_000) throw err;
      pause(50);
    }
  }
}

// What a move that failed says.
const WHY = {
  EBUSY: "it is held open by another program",
  EPERM: "it is held open by another program, or may not be changed",
  EACCES: "it may not be changed",
  ENOENT: "it is not there any more",
  ENOTDIR: "a file is in the way",
  EISDIR: "a folder of that name is in the way",
  ENOTEMPTY: "a folder of that name is in the way",
  EEXIST: "something of that name is in the way",
  ENOSPC: "the disk is full",
  EDQUOT: "your disk quota is full",
  // A name longer than the disk takes, or a path longer than the system
  // takes, as an earlier run's file of a longer name than this kit gives
  // one would make once put aside in the part folder (commit()): the room
  // a run leaves in its folder is for the names it gives (pathsOf() in
  // options.js). Node's words were "ENAMETOOLONG: name too long, ...".
  ENAMETOOLONG: "its path, or a name in it, is longer than its disk takes",
};

function reasonOf(run, err) {
  if (err.told) return err.told;
  const name = err.rel ? path.join(run.dir, err.rel) : run.dir;
  return `${name}: ${WHY[err.code] || err.message}`;
}

// Puts the run's files in place of the earlier run's: outputs are the
// paths of its files in the part folder, its manifest among them. Any move
// that fails puts back what was moved, and the error says where things are.
function commit(run, outputs) {
  if (run.ended) throw new Error(`This run has stopped, so nothing more is saved in ${run.dir}.`);
  const { target, part, spec } = run;
  const marker = spec.marker;
  const fresh = [...new Set(outputs)].filter((rel) => rel !== marker);
  let held;
  try {
    held = lock(run);
  } catch (err) {
    abort(run);
    throw err;
  }
  // The folder is judged again, as it stands now: something else saved
  // there while the run worked, another tool's manifest or a run of another
  // kind, is not written over. A marker this kind of run accepts passes, so
  // two runs of one kind take turns.
  try {
    throughLink(run.dir, target);
    check(run.dir, target, spec);
    if (!isPart(part, run.own)) throw new Error("the folder they were built in is not there any more, or another stands in its place.");
  } catch (err) {
    release(held);
    abort(run);
    throw new Error(`Could not move this run's files into ${run.dir}: ${err.message} This run added nothing to the folder.`);
  }
  const aside = path.join(part, "earlier");
  const moved = [];
  const madeHere = [];
  const move = (from, to, rel) => {
    try {
      rename(from, to);
    } catch (err) {
      throw Object.assign(err, { rel });
    }
    moved.push([from, to]);
  };
  try {
    // Read once the lock is held: a run that put its files in place a
    // moment ago left them, not the ones there when this run began.
    const before = spec.earlier(target).filter((rel) => rel !== marker);
    fs.mkdirSync(aside);
    for (const rel of before) {
      folders(aside, path.dirname(rel));
      move(path.join(target, rel), path.join(aside, rel), rel);
    }
    for (const rel of fresh) {
      try {
        folders(target, path.dirname(rel), madeHere);
      } catch (err) {
        if (!err.at) throw Object.assign(err, { rel: path.dirname(rel) });
        // A link or a file that came, while the run worked, where it saves
        // a folder (pwa/): refused as it is before a run.
        const at = path.relative(target, err.at);
        throw Object.assign(err, { rel: at, told: `${path.join(run.dir, at)} is ${err.link ? "a link" : "a file"}, and this run saves a folder of that name there` });
      }
      const there = lstat(path.join(target, rel));
      if (there) throw Object.assign(new Error(there.isDirectory() ? WHY.EISDIR : "a file of that name came there while the run worked"), { rel });
      move(path.join(part, rel), path.join(target, rel), rel);
    }
    // The commit point: the new manifest takes the old one's place.
    move(path.join(part, marker), path.join(target, marker), marker);
  } catch (err) {
    try {
      undo(run, moved, madeHere, err);
    } finally {
      release(held);
    }
  }
  end(run);
  saved = run.dir;
  // The earlier files go with the part folder. From here on, nothing fails
  // the run: what cannot be removed now, a later run removes.
  removePart(part, run.own);
  for (const rel of spec.tidy || []) {
    if (!realFolder(target, rel)) continue;
    try {
      fs.rmdirSync(path.join(target, rel));
    } catch {
      // Not empty: what is left there is not a run's.
    }
  }
  release(held);
  sweep(target, run.own);
}

// The lock a run holds in its folder while it puts its files in place, so
// that two runs ending at the same moment do not mix their files there: a
// folder, made in one step, that names the machine and the process holding
// it. A run that finds it waits; one left by a process that is gone, on
// this machine, or older than LOCK_STALE (a process elsewhere, or a number
// used again since), is taken over where it is (see takeOver()).
const LOCK = ".easyscreenshotkit-commit";
const LOCK_WAIT = 5_000;
const LOCK_STALE = 60_000;

function lock(run) {
  const at = path.join(run.target, LOCK);
  for (const started = Date.now(); ; pause(50)) {
    let made = false;
    try {
      fs.mkdirSync(at);
      made = true;
    } catch (err) {
      if (err.code !== "EEXIST") throw new Error(`Could not move this run's files into ${run.dir}: ${reasonOf(run, Object.assign(err, { rel: LOCK }))}. What the folder held before this run is as it was.`);
    }
    // The lock just made is this run's, unless a run that found it stale
    // named itself in it first, as one held up for that long can find.
    if (made) {
      if (name(at) !== "taken") return at;
      continue;
    }
    // A link or a file of that name that came while the run worked.
    const s = lstat(at);
    if (s && !s.isDirectory()) throw new Error(`Could not move this run's files into ${run.dir}: ${notALock(run.dir, s)} What the folder held before this run is as it was.`);
    const found = staleLock(at);
    if (found && takeOver(at, found)) return at;
    if (Date.now() - started >= LOCK_WAIT) throw new Error(`Could not move this run's files into ${run.dir}: another run was still putting its files there after ${LOCK_WAIT / 1000} s. This run added nothing to the folder.`);
  }
}

// Names this run in the lock at at, as the one holding it, in a file only
// one run can make, as it is made only where there is none. Returns
// "named", "taken" when another run's name was there first, or "unnamed"
// when the file could not be written (a full disk): the folder is the lock,
// and the name in it only tells who holds it.
function name(at) {
  try {
    // The token tells this lock from any other, one of a process that had
    // the same number before included.
    fs.writeFileSync(path.join(at, "holder.json"), jsonText({ host: os.hostname(), pid: process.pid, token: crypto.randomBytes(8).toString("hex") }) + "\n", { flag: "wx" });
    return "named";
  } catch (err) {
    return err.code === "EEXIST" ? "taken" : "unnamed";
  }
}

// A lock left over from a process that cannot release it, as {text}: its
// holder.json as read, null when it has none. null when the lock is not
// stale, or not there, or is not a folder of its own: nothing is read or
// moved through a link of that name.
function staleLock(at) {
  const s = lstat(at);
  if (!s || !s.isDirectory()) return null;
  const age = Date.now() - s.mtimeMs;
  let text = null;
  try {
    const named = lstat(path.join(at, "holder.json"));
    if (named && named.isFile()) text = fs.readFileSync(path.join(at, "holder.json"), "utf8");
  } catch {
    // Made a moment ago, or by a process killed before it named itself.
  }
  if (age > LOCK_STALE) return { text };
  let holder = null;
  try {
    holder = JSON.parse(text);
  } catch {
    // Written halfway by a process killed as it wrote it.
  }
  if (!holder) return age > LOCK_WAIT ? { text } : null;
  return holder.host === os.hostname() && Number.isInteger(holder.pid) && !running(holder.pid) ? { text } : null;
}

// Takes over the stale lock found at at, where it is: it never leaves its
// place, so no other run can make a lock of its own meanwhile, and of two
// runs that find it stale at once only one can have it. The holder.json
// found in it, when there is one, is first moved to a name of this run's
// own, which only one of them can do, and kept aside only when it is the
// one read, else put back. Then this run names itself in the lock, which
// also only one run can do (see name()). True when this run holds the lock.
function takeOver(at, found) {
  if (found.text !== null) {
    const holder = path.join(at, "holder.json");
    const taken = path.join(at, `holder-${process.pid}-${crypto.randomBytes(4).toString("hex")}.json`);
    try {
      rename(holder, taken);
    } catch {
      // Another run took it first.
      return false;
    }
    let text = null;
    try {
      text = fs.readFileSync(taken, "utf8");
    } catch {
      // Taken away with its lock meanwhile.
    }
    if (text !== found.text) {
      try {
        rename(taken, holder);
      } catch {
        // Its lock was released meanwhile.
      }
      return false;
    }
  }
  return name(at) === "named";
}

// Lets a lock go: its own files, and then the folder, which stays where it
// holds anything else. In a folder that others may write to, they can move
// another folder to the lock's name, which a run then removed whole.
const HOLDER = /^holder(-\d+-[0-9a-f]{8})?\.json$/;
function release(at) {
  for (let tries = 0; tries < 3; tries++) {
    const s = lstat(at);
    if (!s || !s.isDirectory()) return;
    let names = ["holder.json"];
    try {
      names = fs.readdirSync(at);
    } catch {
      // No file descriptor is left to read it with.
    }
    for (const name of names) {
      if (!HOLDER.test(name)) continue;
      try {
        fs.unlinkSync(path.join(at, name));
      } catch {
        // Gone already, or held open for a moment.
      }
    }
    try {
      fs.rmdirSync(at);
      return;
    } catch {
      // Once more a moment later.
      pause(50);
    }
  }
}

// Puts back what a commit moved before it failed, and throws.
function undo(run, moved, madeHere, err) {
  const earlier = [];
  const fresh = [];
  for (const [from, to] of moved.reverse()) {
    try {
      rename(to, from);
    } catch {
      (to.startsWith(run.part) ? earlier : fresh).push(to);
    }
  }
  for (const folder of madeHere.reverse()) {
    try {
      fs.rmdirSync(folder);
    } catch {
      // Not empty: a file of this run could not be taken out of it.
    }
  }
  const head = `Could not move this run's files into ${run.dir}: ${reasonOf(run, err)}.`;
  if (!earlier.length && !fresh.length) {
    abort(run);
    throw new Error(`${head} What the folder held before this run is as it was.`);
  }
  // What could not be put back stays, with a note, in a folder no later run
  // removes.
  end(run);
  const lines = [];
  if (earlier.length) lines.push(`Some of the earlier files could not be put back: they are in ${keep(run, earlier, fresh)}.`);
  else removePart(run.part, run.own);
  if (fresh.length) lines.push(`Some of this run's files could not be taken out again: ${fresh.map((file) => path.relative(run.target, file)).join(", ")}.`);
  throw new Error(`${head} ${lines.join(" ")}`);
}

// The earlier files go into a folder that is made as any folder is made
// there, with the access the out folder gives, where the part folder is this
// user's alone.
function keep(run, earlier, fresh) {
  const to = path.join(run.target, path.basename(run.part).replace(/^\.easyscreenshotkit-part-/, "easyscreenshotkit-kept-"));
  let made = false;
  try {
    const note = [
      `An easyscreenshotkit run could not put these files back in ${run.target}:`,
      ...earlier.map((file) => `  ${path.relative(path.join(run.part, "earlier"), file)}`),
      ...(fresh.length ? ["and these files of the run that failed are still there:", ...fresh.map((file) => `  ${path.relative(run.target, file)}`)] : []),
      "They are in the earlier folder here. Move them where they belong, then remove this folder: easyscreenshotkit leaves it alone.",
      "",
    ];
    fs.mkdirSync(to);
    made = true;
    fs.writeFileSync(path.join(to, "README.txt"), note.join("\n"), { flag: "wx" });
    rename(path.join(run.part, "earlier"), path.join(to, "earlier"));
    removePart(run.part, run.own);
    return to;
  } catch {
    if (made) {
      try {
        fs.rmSync(path.join(to, "README.txt"), { force: true });
        fs.rmdirSync(to);
      } catch {
        // Something of someone else's came in it.
      }
    }
    // They stay where they are, and without its mark no later run takes the
    // part folder for one to remove.
    try {
      fs.rmdirSync(markOf(run.part));
    } catch {
      // Gone with the folder.
    }
    return run.part;
  }
}

function end(run) {
  run.ended = true;
  live.delete(run);
}

// The folders begin() made, deepest first, as far as they are empty.
function removeMade(made) {
  for (const folder of made) {
    try {
      fs.rmdirSync(folder);
    } catch (err) {
      if (err.code !== "ENOENT") break;
    }
  }
}

// An error as the user reads it, once the run's part folder is gone: a
// path in that folder is told by the folder the run saves in.
function told(run, err) {
  if (err && typeof err.message === "string" && err.message.includes(run.part)) err.message = err.message.split(run.part).join(run.dir);
  return err;
}

// Takes away what the run built, and the folders it made when they are
// empty. Nothing else in the folder is touched.
function abort(run) {
  if (run.ended) return;
  end(run);
  removePart(run.part, run.own);
  removeMade(run.made);
}

// Stops everything this process has going, at once and synchronously, for a
// process that is being stopped or is ending: its browsers, with every
// process of each, and its ffmpeg are killed, and every run that has not
// ended takes its part folder away, so its folder is as it was. Then, once
// the browsers' processes and helpers have ended too, their profiles go.
// A supervisor that stops a process with SIGTERM, as makersmcp's does,
// kills it outright a second later, and a kill then leaves the profiles in
// the temp folder: the browsers' processes are waited for until half a
// second after the stop began at most. Returns the runs stopped.
function stopAll() {
  const until = Date.now() + 500;
  const browsers = killBrowsers();
  const children = killChildren();
  const stopped = [...live];
  for (const run of stopped) abort(run);
  if (browsers.length || children) {
    // A write of ffmpeg's may still be on its way. A browser's helpers end
    // a moment after they are killed, and write to its profile meanwhile,
    // which goes once they have ended, as removeProfiles() waits for (see
    // chrome.js endAll()): with a fixed 300 ms before that as well, a demo
    // stopped on a busy machine ended 1025 ms after its SIGTERM.
    if (children) pause(300);
    removeProfiles(browsers, until);
    for (const run of stopped) {
      removePart(run.part, run.own);
      removeMade(run.made);
    }
  }
  return stopped.map((run) => ({ dir: run.dir, existed: run.existed }));
}

// Whether a process of that number runs on this machine.
function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

// The newest time anything in a folder was changed, two levels down.
function touched(folder) {
  let newest = 0;
  const look = (at, depth) => {
    const s = lstat(at);
    if (!s) return;
    newest = Math.max(newest, s.mtimeMs);
    if (depth > 0 && s.isDirectory()) {
      let names = [];
      try {
        names = fs.readdirSync(at);
      } catch {
        return;
      }
      for (const name of names) look(path.join(at, name), depth - 1);
    }
  };
  look(folder, 2);
  return newest;
}

// Removes the part folders of runs killed outright in this folder, once
// their process is gone and they have not changed for STALE: those a run of
// this user's made (see isPart()), and an empty one with that owner and
// mode, as a run killed right as it made or removed it leaves. One of
// 0.2.0's or older holds no mark and stays, and so does a demo's frames
// folder of 0.1.1's or older: until 0.2.0 both were removed by their name.
function sweep(target, own) {
  let entries = [];
  try {
    entries = fs.readdirSync(target, { withFileTypes: true });
  } catch {
    return;
  }
  const ours = new Set([...live].map((run) => run.part));
  for (const entry of entries) {
    const m = PART.exec(entry.name);
    if (!m) continue;
    const at = path.join(target, entry.name);
    // One under this process's own number that is not one of its runs is a
    // leftover of an earlier process that had the same number.
    if (ours.has(at) || (Number(m[1]) !== process.pid && running(Number(m[1])))) continue;
    if (!ofRun(lstat(at), own) || Date.now() - touched(at) < STALE) continue;
    if (isPart(at, own)) removePart(at, own);
    else {
      try {
        fs.rmdirSync(at);
      } catch {
        // Not empty: no run of this kind made it.
      }
    }
  }
}

// Written whole at once, as the process ends next, where a signal stops the
// run: a pipe a reader reads slowly refuses a write when it is full, and
// writeAll writes on until all of it went (see params.js), where one
// write of 0.1.5 lost what the pipe could not take. An error but EAGAIN,
// as when nobody reads any more, ends the writing.
function say(fd, text) {
  try {
    require("./params").writeAll(fd, text);
  } catch {
    // Nobody is reading.
  }
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP", ...(process.platform === "win32" ? ["SIGBREAK"] : [])];
let stopping = false;

// For the command line: a run stopped with Ctrl-C or a signal kills its
// browsers and ffmpeg, leaves its folder as it was, says so, and ends by
// the same signal, as a process with no handler would, so whatever started
// it sees how it ended. The handler stays on until all that is done: a
// supervisor that sends the signal twice (to the group, then to the
// process) would otherwise end it halfway. name: the command's name in the
// message; json: say it on stdout as {"ok":false,"error":...} too.
function stopOnSignals({ name, json = false }) {
  for (const signal of SIGNALS) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      const stopped = stopAll();
      let message = "stopped.";
      if (stopped.length) message = stopped.map(({ dir, existed }) => (existed ? `stopped. ${dir} is as it was before this run.` : "stopped. Nothing was saved.")).join(" ");
      else if (saved) message = `stopped after the run had saved its files in ${saved}.`;
      if (json) say(1, jsonText({ ok: false, error: message }) + "\n");
      // On one line, the folder's name escaped as in an address (see
      // lineOf() in pick.js).
      say(2, printed(`${name}: ${lineOf(message)}\n`));
      for (const other of SIGNALS) process.removeAllListeners(other);
      const code = 128 + (os.constants.signals[signal] || 1);
      try {
        process.kill(process.pid, signal);
      } catch {
        // Windows cannot raise every signal.
        process.exit(code);
      }
      // Only reached where that signal does not end a process.
      setTimeout(() => process.exit(code), 100);
    });
  }
}

module.exports = { begin, checkDir, stopAll, stopOnSignals, sweep, toMake, realFolder, staleLock, takeOver, PART, STALE, LOCK };
