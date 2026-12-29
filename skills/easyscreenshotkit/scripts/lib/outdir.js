"use strict";

// The folder a run saves in, and what a run that does not end well leaves
// there: what was there before, and nothing more.
//
// A run builds its files in a part folder inside the folder it saves in,
// .easyscreenshotkit-part-<pid>-<8 hex digits>, so they are on that disk
// and get the access its default ACL gives, as files written there directly
// would. The part folder itself is this user's alone (see makePart()), and
// the files are in a folder in it whose name no one else can know (see
// WORK), so in a folder that others may write to as well, no one else puts a
// file or a link where the run writes. Once the run has ended well, commit()
// puts them in place: the earlier run's files go aside into the part folder,
// the new ones come in, and the new manifest (manifest.json, or steps.json
// for a demo) takes the place of the old one in one rename, last. Only then
// do the earlier files go, with the part folder. So at no moment is the
// folder without a manifest, or without the files of one run or the other. A
// run that fails, is refused or is stopped removes its part folder and
// leaves the rest as it was. commit() is synchronous: Node runs a signal's
// handler between two synchronous steps, never in the middle of one.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { endPastLookups } = require("./address");
const { killBrowsers, removeProfiles } = require("./chrome");
const { killChildren } = require("./ffmpeg");
const { ofFile } = require("./given");
const { holdWay } = require("./links");
const { printed, jsonText, lineOf, startedIn } = require("./pick");
const { SHORT } = require("./programs");

// A run's part folder, named by the process that made it.
const PART = /^\.easyscreenshotkit-part-(\d+)-[0-9a-f]{8}$/;
// The folder in a part folder that a run builds its files in. Others who may
// write in the out folder cannot look in the part folder, but they can move
// it away at any moment and put a link, or another folder of this user's,
// under its name: whatever a step of the run, its browser or its ffmpeg then
// opened, wrote, moved or removed by the path was a file of that folder. So
// every path of a run goes through this folder, whose name is made at random
// and can be read by this user alone: behind anything else of the part
// folder's name there is none of that name, and the step finds nothing.
//
// On Windows a part folder has the access of any folder made there, so the
// name would hide nothing, and in an out folder of a path nearly as long as
// the system takes (1,023 bytes on macOS, 4,095 on Linux) it could make a
// longer one: there the files are in the part folder itself, and a run looks
// at that folder before a step.
const WORK = /^work-[0-9a-f]{16}$/;
const WORK_ROOM = { win32: 0, linux: 3_800 };
const hasWork = (target) => Buffer.byteLength(target) <= (WORK_ROOM[process.platform] ?? 800);
// A run killed outright (kill -9) cannot remove its part folder. A later run
// that ends well in that folder removes it once its process is gone and
// nothing in it has changed for this long: longer than a run can take, so a
// run on another machine or in a container, whose process this machine does
// not see, keeps its own while it works in a shared folder.
const STALE = 30 * 60 * 1000;

// What is at a path, or undefined when nothing is (a file where a folder of
// the path should be included). none: the answers that say so.
const lstat = (at, none = ["ENOTDIR"]) => {
  try {
    return fs.lstatSync(at, { throwIfNoEntry: false });
  } catch (err) {
    if (none.includes(err.code)) return undefined;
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
//   reads     the user's files the run reads, by their paths as given
//   homeOf    the look at the folder of one of them from when it was read
//             first, (file) => stat, or null (see homeOf() in given.js)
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
  // The way there is kept from this first look on (see wayTo()): above, by the
  // nearest folder that is there, and way, by the folder itself once it is made.
  const run = { dir, target, part, spec, made, above: wayTo(dir, spec), way: null, existed: made.length === 0, ended: false };
  try {
    overNoLink(dir, target, run.above);
    makeFolder(dir, target);
    run.way = made.length ? wayTo(dir, spec) : run.above;
    run.home = lstat(target);
    try {
      check(dir, target, spec);
      claim(dir, target, spec);
    } finally {
      // Said before what was found, which can be of another folder by now.
      if (made.length) onWay(dir, run.above);
      onWay(dir, run.way);
    }
    run.own = makePart(run);
  } catch (err) {
    removeMade(run);
    throw worded(dir, err);
  }
  run.work = path.join(part, run.own.work);
  run.file = (rel) => {
    stillThere(run, rel);
    return path.join(run.work, rel);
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
// (see isPart()), its owner and its mode, as the disk keeps them, and the
// name of the folder in it that the run builds its files in (see WORK).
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
// in options.js). It is this process's own and made as the part folder is,
// so it has the owner and the mode this disk gives what this user makes so,
// which is one owner for everything on some (a network share, a disk with no
// owners) and one mode on others, as NTFS often is on Linux: a part folder
// with another owner or mode came in the place of the one just made, and so
// did one with anything in it before the mark, or beside it once it is made
// ("._" is macOS's, see removePart()). All that is made in it is made from
// inside it (see inside()), or the mark could come into another folder of
// this user's that had the name for that moment, which the run then took for
// its own and removed. A folder and not a file, as it is made and removed
// with no file descriptor (see removePart()).
const markOf = (part) => `.part-${path.basename(part).slice(-8)}`;
function makePart(run) {
  const { dir, part } = run;
  const taken = () => new Error(`${dir} cannot be written to: the folder the run had just made there to build its files in is not there any more, or another stands in its place. Pick another folder with --out.`);
  const work = hasWork(path.dirname(part)) ? `work-${crypto.randomBytes(8).toString("hex")}` : "";
  const remove = (at) => {
    try {
      fs.rmdirSync(at);
    } catch {
      // Not made, or not the folder it made.
    }
  };
  const fill = (here, there) => {
    const at = path.join(here, markOf(part));
    try {
      const s = lstat(here);
      if (!s || !s.isDirectory() || !inHome(run, here, there) || fs.readdirSync(here).length) throw taken();
      fs.mkdirSync(at, { mode: 0o700 });
      const mark = lstat(at);
      if (!mark || mark.uid !== s.uid || (mark.mode & 0o777) !== (s.mode & 0o777)) throw taken();
      if (fs.readdirSync(here).some((name) => name !== markOf(part) && !name.startsWith("._"))) throw taken();
      if (work) fs.mkdirSync(path.join(here, work), { mode: 0o700 });
      return { uid: s.uid, mode: s.mode & 0o777, work };
    } catch (err) {
      remove(at);
      throw ["EEXIST", "ENOENT", "ENOTDIR"].includes(err.code) ? taken() : err;
    }
  };
  try {
    fs.mkdirSync(part, { mode: 0o700 });
    try {
      return inside(part, fill);
    } catch (err) {
      // Empty, as the run left it: a full disk can have room for the folder
      // and none for its mark.
      remove(part);
      throw err;
    }
  } catch (err) {
    onWay(dir, run.way);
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
function isPart(at, own, mark = markOf(at)) {
  if (!ofRun(lstat(at), own)) return false;
  const s = lstat(path.join(at, mark));
  return Boolean(s) && s.isDirectory();
}

// Whether two looks (see lstat()) were at one folder.
const sameFolder = (a, b) => Boolean(a && b) && a.dev === b.dev && a.ino === b.ino;

// Runs step in the folder at at, and gives what it returns. The process is
// in that folder meanwhile, so to the step `here` is the folder it looked at
// and `there` the one that folder stands in, whatever has their names by
// then: where others may write, they can put a link under a folder's name
// between a look at it and the step that goes by its path. Nothing else of
// this process runs in between, as a step is over when it returns. Where the
// process cannot go there and come back, as from a start folder that is
// gone, and on Windows, both are whole paths.
function inside(at, step) {
  let [here, there, back] = [at, path.dirname(at), ""];
  if (process.platform !== "win32") {
    try {
      const from = process.cwd();
      // The way back, tried first.
      process.chdir(from);
      process.chdir(at);
      [here, there, back] = [".", "..", from];
    } catch {
      // By the path.
    }
  }
  try {
    return step(here, there);
  } finally {
    if (back) {
      try {
        process.chdir(back);
      } catch {
        // Gone in this moment: the process stays in none of a run's folders.
        process.chdir(path.parse(at).root);
      }
    }
  }
}

// Whether there, the folder a part folder stands in, is the one the run holds
// as its out folder: at and there as inside() gives them. By the path, where
// the process cannot go inside, the whole way is asked about.
const inHome = (run, at, there) => (at === run.part ? !run.way.wrong() : sameFolder(lstat(there), run.home));

// Whether at is the run's part folder still, and there the out folder: one that
// was moved to another folder, as to the trash, has that one above it. The
// look the next step hangs on comes last: from inside the folder, the one at
// what is above it, and by the path the one at the folder's own name.
const stillOurs = (run, at, there) => (at === run.part ? inHome(run, at, there) && isPart(at, run.own) : isPart(at, run.own, markOf(run.part)) && inHome(run, at, there));

// Removes a part folder, its mark last, so that one whose removal is cut
// short is known as a run's by the next: with the mark in it, or empty.
// Whether it is gone is looked at, and one still there, as with a file in it
// that a virus scanner holds on Windows, is removed again a little later
// each time, for ms in all at most: Node.js 24's removal does not wait by
// itself, and gives an error with no code for a folder in use. BRIEF where
// there is no time: a process that is being stopped may have a second left
// before it is killed outright, and what a killed run left goes with a later
// one as well. An empty folder is removed with no file descriptor: Node.js
// 24's removal needs one, so a run whose process had as many files open as
// it may left its empty part folder, and the folder it made for it, in
// place.
//
// What is in it goes from inside it (see inside()), and of that only the
// folder the run built its files in (see WORK), this run's by its own name:
// by the names read at the part folder's path, a run removed all of another
// folder of this user's that had come there. With anything else in it the
// part folder stays, but for what macOS keeps beside a file on a disk that
// has no place of its own for that ("._" and the file's name), which goes
// with the file.
const BRIEF = 150;
function removePart(at, own, ms = 1_500) {
  const until = Date.now() + ms;
  const mark = markOf(at);
  const ofRuns = own.work ? (name) => name === own.work : hasWork(path.dirname(at)) ? (name) => WORK.test(name) : () => true;
  // Empties the folder, and gives whether nothing is left in it, its mark
  // neither.
  const clear = (here) => {
    const names = () => {
      try {
        return fs.readdirSync(here).filter((name) => name !== mark && !name.startsWith("._"));
      } catch {
        // No file descriptor is left to read it with.
        return null;
      }
    };
    let left = false;
    for (const name of names() || [own.work].filter(Boolean)) {
      if (!ofRuns(name)) continue;
      if (!isPart(here, own, mark)) return false;
      try {
        fs.rmdirSync(path.join(here, name));
        continue;
      } catch {
        // Not empty, or a file.
      }
      if (!isPart(here, own, mark)) return false;
      try {
        fs.rmSync(path.join(here, name), { recursive: true, force: true });
      } catch {
        // Something is still being written in it.
        left = true;
      }
    }
    if (left || (names() || []).length) return false;
    try {
      fs.rmdirSync(path.join(here, mark));
      return true;
    } catch {
      return false;
    }
  };
  let empty = false;
  for (let wait = 20; empty || isPart(at, own); wait = Math.min(2 * wait, 200)) {
    empty = empty || inside(at, clear);
    if (empty) {
      try {
        fs.rmdirSync(at);
        return;
      } catch {
        // Held open, or not that folder any more.
      }
    }
    if (Date.now() + wait > until) return;
    pause(wait);
  }
}

// Stops a write in a part folder that is not there any more, or that
// another folder stands in the place of.
function stillThere(run, rel, at = run.part) {
  if (isPart(at, run.own, markOf(run.part))) return;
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

// A process, or a system, with as many files open as it may cannot look into
// the folder a run saves in, or make its part folder there, and the way to that
// folder is held open too (links.js). It is said as the start of a program says
// it (see programs.SHORT), where it was Node.js's bare "EMFILE: too many open
// files, scandir '...'", or an earlier run's folder taken for anyone's.
const OUT_OF_FILES = new Set(["EMFILE", "ENFILE"]);
const worded = (dir, err) => (OUT_OF_FILES.has(err.code) ? new Error(`${dir} cannot be used: ${SHORT[err.code]}.`) : err);

// A folder on a share of the network can be written with a user name and a
// password in it, //ann:pw@nas/work, and is told without the two. A password
// can hold a slash, so it ends at the last @, and "C:/" is a drive.
const withoutLogin = (at) => at.replace(/^([\\/]{2})(?![a-z]:[\\/])[^\\/]*:.*@/is, "$1...@");

// Makes the folder a run saves in, with the folders above it. The first of
// them that is not there is made by itself: where the system answers ENOENT
// for a folder in one that is there, as it does in /proc, Node.js's
// recursive mkdir asks for the one above, is told that it is there and asks
// for the same one again, for good, and as it holds the process, no Ctrl-C
// ended a run given such an --out (0.2.0; Node.js 22 and 24).
function makeFolder(dir, target) {
  const first = toMake(target).pop();
  try {
    try {
      if (first) fs.mkdirSync(first);
    } catch (err) {
      // One another run made meanwhile, or a link that leads nowhere, is
      // left to the call below.
      if (err.code !== "EEXIST") throw err;
    }
    fs.mkdirSync(target, { recursive: true });
  } catch (err) {
    const root = path.parse(target).root;
    if (err.code === "ENOENT" && root && !fs.existsSync(root)) throw new Error(`${dir} cannot be made: ${root} is not there. Check the drive, or pick another folder with --out.`);
    // UNKNOWN is what Windows answers on a share that is not there.
    if (err.code === "UNKNOWN" && root && !fs.existsSync(root)) throw new Error(`${withoutLogin(dir)} cannot be made: the drive or share it is on cannot be reached. Check the connection to it, or pick another folder with --out.`);
    // And EINVAL for a sign that it takes in no name.
    const odd = err.code === "EINVAL" && process.platform === "win32" && /[<>:"|?*\u0000-\u001f]/.exec(dir.slice(path.win32.parse(dir).root.length));
    if (odd) throw new Error(`${dir} cannot be made: it holds a name with ${odd[0] < " " ? "a control character" : `a ${odd[0]}`} in it, which Windows takes in no name. Pick another folder with --out.`);
    // A link that leads nowhere fails as ENOENT.
    const file = ["EEXIST", "ENOTDIR", "ENOENT"].includes(err.code) && inTheWay(target);
    if (file) throw new Error(notAFolder(dir, target, file));
    if (refused(err)) throw new Error(`${dir} cannot be made: ${refused(err)}. Pick another folder with --out.`);
    if (err.code === "ENOENT" && first && fs.existsSync(path.dirname(first))) throw new Error(`${dir} cannot be made: the system makes no folder in ${path.dirname(first)}. Pick another folder with --out.`);
    throw err;
  }
}

// The way to the folder a run saves in, by the rule every kit has (links.js),
// which knows a project by the folder the run was started in and those of the
// files it reads. It is kept from when it is asked for: the folder it leads
// to, or the nearest one above it that is there, and those folders of the
// project, each by its number on its disk. Until 0.2.1 a run judged the names
// alone, at its start and before its files went in, and took whatever folder
// had the out folder's name for its own: it made its lock there, and where that
// folder came before one of 19 calls of its commit, it replaced the files an
// earlier run had left there.
const wayTo = (dir, { reads = [], homeOf }) => holdWay(dir, { kit: "easyscreenshotkit", start: startedIn(), files: reads, homeOf });

// Stops a run whose folder is reached through a link that can lead it
// elsewhere, or is not the one it was any more: asked before each step that
// makes, moves or removes something there by its name.
function onWay(dir, way) {
  const why = way.wrong();
  if (why) throw new Error(`Cannot write to ${dir}: ${why}.`);
}

// The same at the first look at the folder, where a file in the way and a link
// that leads nowhere are inTheWay()'s to name, and a path the disk does not
// take, or this user may not look into, makeFolder()'s.
function overNoLink(dir, target, way) {
  try {
    if (inTheWay(target)) return;
  } catch {
    // Judged all the same.
  }
  onWay(dir, way);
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
    // UNKNOWN as in makeFolder().
    const s = lstat(at, ["ENOTDIR", "UNKNOWN"]);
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

// The most the manifest that marks a folder may hold, as much as a file of
// parameters: a run's own is a few MB at most.
const MARKER_MOST = 64 * 1024 * 1024;

// The folder holds nothing, or an earlier run of the same kind.
function check(dir, target, spec) {
  const names = fs.readdirSync(target).filter((name) => !PART.test(name) && name !== LOCK && !SHOWN.has(name.toLowerCase()) && !(spec.ignore && spec.ignore(name, target)));
  if (!names.length) return;
  const marker = path.join(target, spec.marker);
  let earlier = null;
  try {
    // Only a regular file, and judged as it is open (see ofFile() in
    // given.js): reading a named pipe would wait for whatever writes to it,
    // and hold the process so that a stop cannot be heard. Until 0.2.1 one
    // that came to the name between a look and the read did.
    earlier = ofFile(marker, (fd, { size }) => (size <= MARKER_MOST ? JSON.parse(fs.readFileSync(fd, "utf8")) : null));
  } catch (err) {
    if (OUT_OF_FILES.has(err.code)) throw err;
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

// The refusal for something of the lock's name that is no lock (see
// isLock()): a run never takes it for one, nor goes through it.
function notALock(dir, s) {
  return `${path.join(dir, LOCK)} is ${s.isSymbolicLink() ? "a link" : s.isDirectory() ? "a folder with other files in it" : "a file"}, and this run makes a folder of that name there while it puts its files in place.`;
}

// Checked before any work, so a run does not fail at its end over a name it
// cannot save under.
function claim(dir, target, spec) {
  const held = lstat(path.join(target, LOCK));
  if (held && !isLock(path.join(target, LOCK), held)) throw new Error(`${notALock(dir, held)} Move it, or pick another folder with --out.`);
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
  overNoLink(dir, target, wayTo(dir, spec));
  if (!fs.existsSync(target)) return;
  try {
    check(dir, target, spec);
    claim(dir, target, spec);
  } catch (err) {
    throw worded(dir, err);
  }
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
  try {
    inside(run.part, (here) => {
      stillThere(run, rel, here);
      const work = path.join(here, run.own.work);
      folders(work, path.dirname(rel));
      const at = path.join(work, rel);
      try {
        fs.writeFileSync(at, data, { flag: "wx" });
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
        // Made anew, never written through a name that is there already.
        stillThere(run, rel, here);
        fs.rmSync(at, { force: true });
        fs.writeFileSync(at, data, { flag: "wx" });
      }
    });
  } catch (err) {
    stillThere(run, rel);
    if (err.saveFailed) throw err;
    const full = err.code === "ENOSPC" || err.code === "EDQUOT" || err.errno === -122;
    throw Object.assign(new Error(`Could not save ${rel.split(path.sep).join("/")} in ${run.dir}: ${full ? "the disk, or your disk quota, is full" : withoutPaths(err)}`), { saveFailed: true });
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

// Any other reason is told in the system's words, without the paths after
// them: a step's are from inside the part folder.
const withoutPaths = (err) => String(err.message).replace(/, \w+ '.*$/s, "");
function reasonOf(run, err) {
  if (err.told) return err.told;
  const name = err.rel ? path.join(run.dir, err.rel) : run.dir;
  return `${name}: ${WHY[err.code] || withoutPaths(err)}`;
}

// Puts the run's files in place of the earlier run's: outputs are the
// paths of its files in the part folder, its manifest among them. Any move
// that fails puts back what was moved, and the error says where things are.
function commit(run, outputs) {
  if (run.ended) throw new Error(`This run has stopped, so nothing more is saved in ${run.dir}.`);
  const { target, part, spec } = run;
  const marker = spec.marker;
  const fresh = [...new Set(outputs)].filter((rel) => rel !== marker);
  let held = "";
  // The folder is judged again, as it stands now: something else saved
  // there while the run worked, another tool's manifest or a run of another
  // kind, is not written over. A marker this kind of run accepts passes, so
  // two runs of one kind take turns.
  try {
    held = lock(run);
    try {
      check(run.dir, target, spec);
    } finally {
      onWay(run.dir, run.way);
    }
    if (!isPart(part, run.own)) throw new Error(`${GONE}.`);
  } catch (err) {
    if (held) release(held);
    abort(run);
    if (err.whole) throw err;
    // The part folder can be in it still, under a name another gave it.
    throw new Error(`Could not move this run's files into ${run.dir}: ${err.message} ${run.lost ? "What the folder held before this run is as it was" : "This run added nothing to the folder"}.`);
  }
  try {
    const failed = inside(part, (at, there) => putInPlace(run, fresh, { at, there, still: () => stillOurs(run, at, there) }));
    if (failed) {
      if (failed.goes) abort(run);
      else end(run);
      throw new Error(failed.said);
    }
    end(run);
    saved = run.dir;
    // The earlier files go with the part folder. From here on, nothing fails
    // the run: what cannot be removed now, a later run removes.
    removePart(part, run.own);
    for (const rel of spec.tidy || []) {
      if (run.way.wrong() || !realFolder(target, rel)) continue;
      try {
        fs.rmdirSync(path.join(target, rel));
      } catch {
        // Not empty: what is left there is not a run's.
      }
    }
  } finally {
    release(held);
  }
  sweep(run);
}

// The moves of a commit, from inside the part folder (see inside()): at is
// that folder, there the one it stands in, where the files go, and still()
// says whether at is the part folder, and there the out folder. Gives null
// once all are made, else what to say, and whether the part folder goes (see
// undo()).
const GONE = "the folder they were built in is not there any more, or another stands in its place";
function putInPlace(run, fresh, dirs) {
  const { at, there, still } = dirs;
  const { spec } = run;
  const marker = spec.marker;
  const work = path.join(at, run.own.work);
  const aside = path.join(work, "earlier");
  const moved = [];
  const madeHere = [];
  // The files would go in the run's own folder wherever that is by now, and its
  // summary would name the path it was given: so that one is asked about too.
  const look = () => {
    const why = still() ? run.way.wrong() : GONE;
    if (why) throw Object.assign(new Error(why), { told: why });
  };
  const move = (from, to, rel, old = false) => {
    try {
      // From inside the folder the length of a whole path stops no move, and
      // what came there on too long a one could not be removed again: asked
      // for by that path, the system refuses it here.
      if (old) lstat(path.join(run.work, "earlier", rel));
      // Right before the move.
      look();
      rename(from, to);
    } catch (err) {
      look();
      throw Object.assign(err, { rel });
    }
    moved.push({ from, to, rel, old });
  };
  try {
    // Read once the lock is held: a run that put its files in place a
    // moment ago left them, not the ones there when this run began. And read
    // in the folder they are moved from: by its name another folder can have
    // come there, with other files.
    const before = spec.earlier(there).filter((rel) => rel !== marker);
    look();
    fs.mkdirSync(aside);
    for (const rel of before) {
      folders(aside, path.dirname(rel));
      // None is taken through a link that came in the place of a folder the
      // earlier run made (pwa/).
      if (realFolder(there, path.dirname(rel))) move(path.join(there, rel), path.join(aside, rel), rel, true);
    }
    for (const rel of fresh) {
      try {
        folders(there, path.dirname(rel), madeHere);
      } catch (err) {
        if (!err.at) throw Object.assign(err, { rel: path.dirname(rel) });
        // A link or a file that came, while the run worked, where it saves
        // a folder (pwa/): refused as it is before a run.
        const name = path.relative(there, err.at);
        throw Object.assign(err, { rel: name, told: `${path.join(run.dir, name)} is ${err.link ? "a link" : "a file"}, and this run saves a folder of that name there` });
      }
      const other = lstat(path.join(there, rel));
      if (other) throw Object.assign(new Error(other.isDirectory() ? WHY.EISDIR : "a file of that name came there while the run worked"), { rel });
      move(path.join(work, rel), path.join(there, rel), rel);
    }
    // The commit point: the new manifest takes the old one's place.
    move(path.join(work, marker), path.join(there, marker), marker);
    return null;
  } catch (err) {
    return undo(run, dirs, moved, madeHere, err);
  }
}

// The lock a run holds in its folder while it puts its files in place, so
// that two runs ending at the same moment do not mix their files there: a
// folder, made in one step, that names the machine and the process holding
// it. A run that finds it waits; one left by a process that is gone, on
// this machine, or older than LOCK_STALE (a process elsewhere, or a number
// used again since), is taken over where it is (see takeOver()). It is made by
// the out folder's name, so the way there is asked about before each try. An
// error whose words are whole (whole) goes to the user as it is (commit()).
const LOCK = ".easyscreenshotkit-commit";
const LOCK_WAIT = 5_000;
const LOCK_STALE = 60_000;

function lock(run) {
  const at = path.join(run.target, LOCK);
  const failed = (why) => Object.assign(new Error(`Could not move this run's files into ${run.dir}: ${why}`), { whole: true });
  for (const started = Date.now(); ; pause(50)) {
    onWay(run.dir, run.way);
    let made = false;
    try {
      fs.mkdirSync(at);
      made = true;
    } catch (err) {
      if (err.code !== "EEXIST") throw failed(`${reasonOf(run, Object.assign(err, { rel: LOCK }))}. What the folder held before this run is as it was.`);
    }
    const s = lstat(at);
    const held = s && (s.isDirectory() ? inside(at, (here) => hold(here, made)) : null);
    if (held) return at;
    // Something else of that name, which came while the run worked.
    if (held === null) throw failed(`${notALock(run.dir, lstat(at) || s)} What the folder held before this run is as it was.`);
    if (Date.now() - started >= LOCK_WAIT) throw failed(`another run was still putting its files there after ${LOCK_WAIT / 1000} s. This run added nothing to the folder.`);
  }
}

// Makes the lock in the folder at this run's, one it has just made (made) or
// one that is stale. Gives whether it is, or null where the folder is no
// lock, looked at before and, as it can have come there meanwhile where a run
// goes by the path (see inside()), after.
function hold(at, made) {
  if (!isLock(at, lstat(at))) return null;
  // The lock just made is this run's, unless a run that found it stale named
  // itself in it first, as one held up for that long can find.
  const found = made ? null : staleLock(at);
  const held = made ? Boolean(name(at)) : Boolean(found) && takeOver(at, found);
  return isLock(at, lstat(at)) ? held : null;
}

// What a lock's folder holds: the holder.json of the run that holds it, and
// one that a run taking the lock over, or letting its own go, moved aside.
const ASIDE = /^holder-\d+-[0-9a-f]{8}\.json$/;

// The text of a file that says who holds a lock, as far as HOLDER_MOST, null
// when there is none that can be read. Judged as it is open: others may write
// in the folder of a lock where they may in the out folder, and until 0.2.1 a
// named pipe that came to the name between the look and the read, or to the
// name a run takes the file to (see takeHolder()), held the run for good.
const HOLDER_MOST = 4_096;
function holderText(file) {
  try {
    // Windows has no open that stops at a link, so it is looked at first.
    const s = lstat(file);
    if (!s || !s.isFile()) return null;
    return ofFile(file, (fd) => {
      const buf = Buffer.alloc(HOLDER_MOST);
      return buf.toString("utf8", 0, fs.readSync(fd, buf, 0, HOLDER_MOST, 0));
    }, { follow: false });
  } catch {
    // Made a moment ago, or by a process killed before it named itself.
    return null;
  }
}
// Whether that text is a lock's, whole or as far as a process killed while
// it wrote it came.
const HOLDS = '{"host":';
const isHolder = (text) => HOLDS.startsWith(text.slice(0, HOLDS.length));

// Whether what is at at (s, see lstat()) is a lock: a folder with the
// holder.json of one, or with nothing in it but what a lock can hold, beside
// what a file browser or the system leaves in a folder (hidden names, and
// @eaDir on some network disks). In a folder that others may write to,
// another folder of this user's can come under the lock's name, and a run
// then moved and removed the holder.json in that one.
function isLock(at, s) {
  if (s && !s.isDirectory()) return false;
  let names = [];
  try {
    names = fs.readdirSync(at);
  } catch {
    // Let go meanwhile, or no file descriptor is left to read it with.
  }
  const text = names.includes("holder.json") ? holderText(path.join(at, "holder.json")) : null;
  if (text !== null) return isHolder(text);
  return names.every((name) => name === "holder.json" || ASIDE.test(name) || /^[.@]/.test(name) || SHOWN.has(name.toLowerCase()));
}

// Names this run in the lock at at, as the one holding it, in a file only
// one run can make, as it is made only where there is none. Returns
// "named", "" when another run's name was there first or the lock is gone,
// or "unnamed" when the file could not be written (a full disk): the folder
// is the lock, and the name in it only tells who holds it.
let named = "";
function name(at) {
  // The token tells this lock from any other, one of a process that had the
  // same number before included.
  named = jsonText({ host: os.hostname(), pid: process.pid, token: crypto.randomBytes(8).toString("hex") }) + "\n";
  try {
    fs.writeFileSync(path.join(at, "holder.json"), named, { flag: "wx" });
    return "named";
  } catch (err) {
    return ["EEXIST", "ENOENT"].includes(err.code) ? "" : "unnamed";
  }
}

// A lock left over from a process that cannot release it, as {text}: its
// holder.json as read, null when it has none. null when the lock is not
// stale, or not there, or is no lock: nothing is read or moved through a
// link of that name, and no other holder.json is moved.
function staleLock(at) {
  const s = lstat(at);
  if (!s || !s.isDirectory()) return null;
  const age = Date.now() - s.mtimeMs;
  const text = holderText(path.join(at, "holder.json"));
  if (text !== null && !isHolder(text)) return null;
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

// Moves the holder.json in the lock at at to a name of this run's own, which
// only one run can do, and gives whether it is the one that ours, given its
// text, says: one that is not goes back to its name. In a folder that others
// may write to, another folder can come under the lock's name at any moment,
// so a file that has not been read under a name of the run's own is not
// known to be the lock's.
function takeHolder(at, ours) {
  const holder = path.join(at, "holder.json");
  const taken = path.join(at, `holder-${process.pid}-${crypto.randomBytes(4).toString("hex")}.json`);
  try {
    rename(holder, taken);
  } catch {
    // Another run took it first.
    return false;
  }
  // null where it was taken away with its lock meanwhile, or is no file.
  const text = holderText(taken);
  if (text !== null && ours(text)) return true;
  try {
    rename(taken, holder);
  } catch {
    // Its lock was released meanwhile.
  }
  return false;
}

// Takes over the stale lock found at at, where it is: it never leaves its
// place, so no other run can make a lock of its own meanwhile, and of two
// runs that find it stale at once only one can have it. The holder.json
// found in it, when there is one, is first moved aside, which only one of
// them can do, and only when it is the one read (see takeHolder()). Then
// this run names itself in the lock, which also only one run can do (see
// name()). True when this run holds the lock.
function takeOver(at, found) {
  if (found.text !== null && !takeHolder(at, (text) => text === found.text)) return false;
  return name(at) === "named";
}

// Lets a lock go: its own files, the holder.json only with what this run
// wrote in it, and then the folder, which stays where it holds anything
// else. In a folder that others may write to, they can move another folder
// to the lock's name, which a run then removed whole.
function release(at) {
  for (let tries = 0; tries < 3; tries++) {
    const s = lstat(at);
    if (!s || !s.isDirectory()) return;
    inside(at, (here) => {
      takeHolder(here, (text) => named.startsWith(text));
      let names = [];
      try {
        names = fs.readdirSync(here).filter((name) => ASIDE.test(name));
      } catch {
        // Gone meanwhile, or no file descriptor is left to read it with.
      }
      for (const name of names) {
        try {
          fs.unlinkSync(path.join(here, name));
        } catch {
          // Gone already, or held open for a moment.
        }
      }
    });
    try {
      fs.rmdirSync(at);
      return;
    } catch {
      // Once more a moment later.
      pause(50);
    }
  }
}

// Puts back what a commit moved before it failed. Gives what to say, and
// whether the part folder goes with the run: not one that still holds
// earlier files.
function undo(run, { at, there, still }, moved, madeHere, err) {
  const earlier = [];
  const fresh = [];
  for (const { from, to, rel, old } of moved.reverse()) {
    try {
      if (!realFolder(there, path.dirname(rel)) || !still()) throw new Error(GONE);
      rename(to, from);
    } catch {
      (old ? earlier : fresh).push(path.normalize(rel));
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
  if (!earlier.length && !fresh.length) return { said: `${head} What the folder held before this run is as it was.`, goes: true };
  // What could not be put back stays, with a note, in a folder no later run
  // removes.
  const lines = [];
  const kept = earlier.length ? keep(run, { at, there, still }, earlier, fresh) : null;
  if (kept) lines.push(`Some of the earlier files could not be put back: they are in ${kept.said}.`);
  if (fresh.length) lines.push(`Some of this run's files could not be taken out again: ${fresh.join(", ")}.`);
  return { said: `${head} ${lines.join(" ")}`, goes: !kept || kept.moved };
}

// The earlier files go into a folder that is made as any folder is made
// there, with the access the out folder gives, where the part folder is this
// user's alone. Gives where they are, to say, and whether they moved there.
function keep(run, { at, there, still }, earlier, fresh) {
  const name = path.basename(run.part).replace(/^\.easyscreenshotkit-part-/, "easyscreenshotkit-kept-");
  const to = path.join(there, name);
  let made = false;
  try {
    const note = [
      `An easyscreenshotkit run could not put these files back in ${run.target}:`,
      ...earlier.map((file) => `  ${file}`),
      ...(fresh.length ? ["and these files of the run that failed are still there:", ...fresh.map((file) => `  ${file}`)] : []),
      "They are in the earlier folder here. Move them where they belong, then remove this folder: easyscreenshotkit leaves it alone.",
      "",
    ];
    if (!still()) throw new Error(GONE);
    fs.mkdirSync(to);
    made = true;
    fs.writeFileSync(path.join(to, "README.txt"), note.join("\n"), { flag: "wx" });
    if (!still()) throw new Error(GONE);
    rename(path.join(at, run.own.work, "earlier"), path.join(to, "earlier"));
    return { said: path.join(run.target, name), moved: true };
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
    const said = isPart(run.part, run.own) ? run.work : `the folder this run built its files in, which is not at ${run.part} any more`;
    try {
      if (still()) fs.rmdirSync(path.join(at, markOf(run.part)));
    } catch {
      // Gone with the folder.
    }
    return { said, moved: false };
  }
}

function end(run) {
  run.ended = true;
  live.delete(run);
}

// The folders begin() made, deepest first, as far as they are empty, and only
// while the way there leads to them: by its name alone an empty folder can be
// any other.
function removeMade({ made, above, way }) {
  if (!made.length || (way && way.wrong())) return;
  for (const folder of made) {
    if (above.wrong()) return;
    try {
      fs.rmdirSync(folder);
    } catch (err) {
      if (err.code !== "ENOENT") break;
    }
  }
}

// An error as the user reads it, once the run's part folder is gone: a
// path in that folder is told by the folder the run saves in. Where the part
// folder was gone before the run took it away, that is what went wrong, and
// not that a file in it could not be opened.
const nothingSaved = (dir) => `Nothing was saved in ${dir}: the folder this run builds its files in is not there any more, or another stands in its place`;
function told(run, err) {
  if (!err || typeof err.message !== "string") return err;
  if (run.lost && !err.saveFailed) err.message = nothingSaved(run.dir);
  for (const at of [run.work, run.part]) err.message = err.message.split(at).join(run.dir);
  return err;
}

// Takes away what the run built, and the folders it made when they are
// empty. Nothing else in the folder is touched.
function abort(run, ms) {
  if (run.ended) return;
  end(run);
  run.lost = !isPart(run.part, run.own);
  removePart(run.part, run.own, ms);
  removeMade(run);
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
  for (const run of stopped) abort(run, BRIEF);
  if (browsers.length || children) {
    // A write of ffmpeg's may still be on its way. A browser's helpers end
    // a moment after they are killed, and write to its profile meanwhile,
    // which goes once they have ended, as removeProfiles() waits for (see
    // chrome.js endAll()): with a fixed 300 ms before that as well, a demo
    // stopped on a busy machine ended 1025 ms after its SIGTERM.
    if (children) pause(300);
    removeProfiles(browsers, until);
    for (const run of stopped) {
      removePart(run.part, run.own, BRIEF);
      removeMade(run);
    }
  }
  return stopped.map((run) => ({ dir: run.dir, existed: run.existed, lost: run.lost }));
}

// Whether a process has ended and only its number is left, as nobody took it
// up: the first process of many a container never does, so a run killed there
// answered for good, and its lock and its part folder stood.
function onlyNumber(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "latin1");
    return "ZX".includes(stat[stat.lastIndexOf(")") + 2]);
  } catch {
    return false;
  }
}

// Whether a process of that number runs on this machine.
function running(pid) {
  try {
    process.kill(pid, 0);
    return !onlyNumber(pid);
  } catch (err) {
    return err.code === "EPERM";
  }
}

// The newest time anything in a folder was changed, three levels down.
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
  look(folder, 3);
  return newest;
}

// Removes the part folders of runs killed outright in this folder, once
// their process is gone and they have not changed for STALE: those a run of
// this user's made (see isPart()), and an empty one with that owner and
// mode, as a run killed right as it made or removed it leaves. One of
// 0.2.0's or older holds no mark and stays, and so does a demo's frames
// folder of 0.1.1's or older: until 0.2.0 both were removed by their name.
function sweep({ target, own, way }) {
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
    if (way.wrong()) return;
    // The name of the folder in it was that run's alone to know.
    if (isPart(at, own)) removePart(at, { ...own, work: "" }, BRIEF);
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

// The signals that stop a run: those that end a process and can be caught,
// as Ctrl-C, Ctrl-\, a hang-up, and what a supervisor, a timer or a limit on
// processor time sends. Ctrl+Break sends SIGBREAK on Windows.
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP", ...(process.platform === "win32" ? ["SIGBREAK"] : ["SIGQUIT", "SIGUSR2", "SIGALRM", "SIGXCPU"])];
// Raised again, these would write the whole process to a core file: the run
// ends with their code, 128 and the signal's number, instead.
const CORE = new Set(["SIGQUIT", "SIGXCPU"]);
let stopping = false;

// For the command line: a run stopped with Ctrl-C or a signal kills its
// browsers and ffmpeg, leaves its folder as it was, says so, and ends by
// the same signal, as a process with no handler would, so whatever started
// it sees how it ended, or, for those of CORE, by its code. The handler stays
// on until all that is done: a supervisor that sends the signal twice (to the
// group, then to the process) would otherwise end it halfway. name: the
// command's name in the message; json: say it on stdout as
// {"ok":false,"error":...} too.
function stopOnSignals({ name, json = false }) {
  for (const signal of SIGNALS) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      const stopped = stopAll();
      let message = "stopped.";
      if (stopped.length) message = stopped.map(({ dir, existed, lost }) => (lost ? `stopped. ${nothingSaved(dir)}.` : existed ? `stopped. ${dir} is as it was before this run.` : "stopped. Nothing was saved.")).join(" ");
      else if (saved) message = `stopped after the run had saved its files in ${saved}.`;
      if (json) say(1, jsonText({ ok: false, error: message }) + "\n");
      // On one line, the folder's name escaped as in an address (see
      // lineOf() in pick.js).
      say(2, printed(`${name}: ${lineOf(message)}\n`));
      for (const other of SIGNALS) process.removeAllListeners(other);
      const code = 128 + (os.constants.signals[signal] || 1);
      const end = () => {
        endPastLookups();
        process.exit(code);
      };
      if (CORE.has(signal)) return end();
      try {
        process.kill(process.pid, signal);
      } catch {
        // Windows cannot raise every signal.
        process.exit(code);
      }
      // Only reached where that signal does not end a process, as the first
      // one of a container, whose exit waits for a name the system still
      // looks up (see endPastLookups() in address.js).
      setTimeout(end, 100);
    });
  }
}

module.exports = { begin, checkDir, stopAll, stopOnSignals, sweep, toMake, realFolder, staleLock, takeOver, PART, STALE, LOCK };
