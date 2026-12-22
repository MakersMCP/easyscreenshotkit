"use strict";

// Whether the folder a run is to write in is reached through a link that can
// lead the run elsewhere. The file is the same in every kit that has it, and
// so is its test, test/links.test.js: a change to one is a change to all.

const fs = require("fs");
const path = require("path");

// The most links the system follows on one path, as Linux counts them. macOS
// follows 32, and says so itself (same()).
const MOST_LINKS = 40;

// The folder the run was started in, or null where it is gone since.
function startFolder() {
  try {
    return process.cwd();
  } catch {
    return null;
  }
}

// A path as the system names it, every link in it followed, or as it is where
// the system gives no other: that of a folder below one this user may not
// look in, or one longer than the system takes.
function real(at) {
  try {
    return fs.realpathSync.native(at);
  } catch {
    return at;
  }
}

// What the system finds at a path, every link in it followed, or null.
function reached(at) {
  try {
    return fs.statSync(at, { bigint: true, throwIfNoEntry: false }) || null;
  } catch {
    return null;
  }
}

// The same of a path whose last name is not followed where it is a link.
function there(at) {
  try {
    return fs.lstatSync(at, { throwIfNoEntry: false }) || null;
  } catch {
    return null;
  }
}

// Whether two paths lead to one folder, as the system tells it by its disk
// and its number there. A disk that gives no numbers has its real paths
// compared.
function same(a, b) {
  const x = reached(a);
  const y = reached(b);
  if (!x || !y) return false;
  return x.ino && y.ino ? x.dev === y.dev && x.ino === y.ino : real(a) === real(b);
}

// Whether what `s`, an lstat, tells of was put in the folder `home` by one
// whose place that is: this user, the system's own (root), or the user the
// folder belongs to, as a service that lays out a folder for the next run.
// Another user who may write in the folder, as in a shared one, is none of
// these. Windows names no user of a file.
function rightful(s, home) {
  if (typeof process.getuid !== "function" || s.uid === process.getuid() || s.uid === 0) return true;
  const folder = reached(home);
  return folder !== null && BigInt(s.uid) === folder.uid;
}

// The text of a link, or null where it is not UTF-8: read as text it would
// name another place than the one its bytes lead to.
function textOf(link) {
  const bytes = fs.readlinkSync(link, { encoding: "buffer" });
  const text = bytes.toString("utf8");
  return Buffer.from(text, "utf8").equals(bytes) ? text : null;
}

// Every link the system goes through on its way down the whole path `target`,
// in its order, those another link's text leads through among them, as
// { met, stuck }. Of each, `at` is the link, `home` the folder it is in, `to`
// where it leads in the end, null where the walk stopped on that way, `by`
// the part of `target` it was met at, and `below` says that the text of
// another link led to it. `stuck` is the part of `target` at a link that the
// system follows further than the walk can, else null.
// The walk goes name by name, as the system does. realpath() alone does not
// do: it names no link on the way, and it gives an error for a link that
// leads by a folder whose whole path is longer than the system takes, where
// the system goes all the same, by the few letters of each link's own text.
function linksTo(target) {
  const names = (text) => text.split(path.sep === "\\" ? /[\\/]/ : "/").filter(Boolean);
  const { root } = path.parse(target);
  const met = [];
  let at = root;
  let end = root.length;
  // What is still to walk, the next one last: a name, or the link whose text
  // ends there.
  const left = names(target.slice(root.length)).map((name) => {
    end = target.indexOf(name, end) + name.length;
    return { name, by: target.slice(0, end), below: false };
  }).reverse();
  while (left.length) {
    const { name, by, below, ends } = left.pop();
    if (ends) ends.to = at;
    else if (name === "..") at = path.dirname(at);
    else if (name !== ".") {
      const next = path.join(at, name);
      const stat = there(next);
      const link = Boolean(stat) && stat.isSymbolicLink();
      let text = null;
      try {
        if (link && met.length < MOST_LINKS) text = textOf(next);
      } catch {
        // Not to be read, so not to be followed.
      }
      if (!stat || (link && text === null)) {
        // Nothing is there, or nothing the walk can go through. Where the
        // system finds nothing either, there is nothing to be led to: what is
        // not there is still to be made, or the end of a link that leads
        // nowhere, which the kit names in its own words.
        if (!(below ? reached(by) : there(by))) return { met, stuck: null };
        return { met, stuck: link || below || !met.length ? by : met[met.length - 1].by };
      }
      if (!link) at = next;
      else {
        const one = { at: next, home: at, to: null, stat, by, below };
        met.push(one);
        left.push({ ends: one });
        for (const each of names(text.slice(path.parse(text).root.length)).reverse()) left.push({ name: each, by, below: true });
        if (path.isAbsolute(text)) at = path.resolve(at, path.parse(text).root);
      }
    }
  }
  return { met, stuck: null };
}

// Why `kit` writes nothing to `dir` over a link, in the words that follow the
// folder's name in a refusal, or null. A project or an archive can bring a
// link, which git, tar and unzip make as this user, and through it a run
// would write, and remove an earlier run's files, wherever it leads. So no
// folder is written to through a link at its own name, nor through one on its
// way that is in the folder the run was started in and leads out of it, nor
// through one another user put there, nor by a link that leads through one of
// these, nor by one whose end cannot be told. Any other link on the way is the
// system's or this user's own, as /tmp is on a Mac. One that leads nowhere is
// the kit's to name.
// What is judged is the whole path that path.resolve() makes of `dir`, so the
// run writes by that path alone. `start` is the folder the run was started
// in, null where it is gone, and `shown` gives a path of the user's as the
// kit's messages show one.
function throughLink(dir, { kit, start = startFolder(), shown = (at) => at }) {
  const target = start === null ? path.resolve(dir) : path.resolve(start, dir);
  const own = there(target);
  if (own && own.isSymbolicLink()) return `it is a link, and ${kit} writes to no folder through one: give the folder itself as --out`;
  const named = (at) => shown(start === null || path.isAbsolute(dir) ? at : path.relative(start, at) || at);
  const refused = ({ by, below }, why) => `${named(by)}, on its way, ${below ? "leads through" : "is"} a link ${why}: give the folder itself as --out`;
  const lost = (by) => `${named(by)}, on its way, is a link ${kit} cannot follow to its end: give a folder that is not below it as --out`;
  const within = (at, folder) => at === folder || at.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);
  const here = start === null ? null : real(start);
  const { met, stuck } = linksTo(target);
  // Told first, as Linux follows no other user's link in a folder like /tmp.
  const theirs = met.find(({ stat, home }) => !rightful(stat, home));
  if (theirs) return refused(theirs, "another user made");
  for (const link of met) {
    // One the walk stopped on the way of, which `stuck` speaks for.
    if (link.to === null) continue;
    // The end the walk came to is held against the one the system comes to.
    if (!same(link.at, link.to)) return lost(link.by);
    if (here !== null && within(real(link.home), here) && !within(real(link.to), here)) return refused(link, `that leads out of the folder ${kit} runs in`);
  }
  return stuck === null ? null : lost(stuck);
}

module.exports = { throughLink };
