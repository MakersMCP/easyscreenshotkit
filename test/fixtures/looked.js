"use strict";

// Loaded with --require before the kit: each time the run starts a program,
// through any of child_process's ways, or looks at a folder or a file on
// the disk, by any of the calls below that a run makes for its folder, its
// steps file, the browser and ffmpeg, notes whether the file LOOKED_WATCH
// names, a --params-once file, is still there, a line in the file
// LOOKED_LOG names. A --params-once file has to be gone before the first.
// The kit's own reads of its parameters (lstatSync, openSync, fstatSync,
// readSync, closeSync, unlinkSync) are not among these, nor is its look at
// the folder they are in, which tells whether a link leads there (see ledAway()
// in lib/params.js), nor are the loads of the kit's own modules.

const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");

const watch = process.env.LOOKED_WATCH;
const log = process.env.LOOKED_LOG;
const kit = path.resolve(__dirname, "..", "..", "skills");
const there = fs.existsSync;
const note = (name, what) => fs.appendFileSync(log, `${there(watch) ? "there" : "gone"} ${name} ${JSON.stringify(String(what))}\n`);
const own = (what) => what === log || what === watch || what === path.dirname(watch) || what.startsWith(kit);
for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"]) {
  const original = cp[name];
  cp[name] = function (...args) {
    note(name, args[0]);
    return original.apply(this, args);
  };
}
for (const name of ["existsSync", "statSync", "readdirSync", "opendirSync", "mkdirSync", "mkdtempSync", "accessSync", "readFileSync", "writeFileSync", "renameSync", "rmSync"]) {
  const original = fs[name];
  fs[name] = function (...args) {
    const what = String(args[0]);
    if (!own(what)) note(name, what);
    return original.apply(this, args);
  };
}
for (const name of ["readFile", "stat", "lstat", "readdir", "mkdir", "open"]) {
  const original = fs.promises[name];
  fs.promises[name] = function (...args) {
    const what = String(args[0]);
    if (!own(what)) note(`promises.${name}`, what);
    return original.apply(this, args);
  };
}
