"use strict";

// The options of the kit's three commands, the screenshots, the check of a
// web app manifest (--pwa-check) and the demo, as the command line's words
// (readArgv) and the parameters' JSON object (readObject, see params.js)
// give them. Both fill one record, and one check (build) makes from it the
// options each command runs with, so a value meets the same checks and the
// same words whichever way it came, and a value from the parameters never
// goes back through a reader of words: an address or a folder named --help
// or --out=/x is that value.

const fs = require("fs");
const path = require("path");
const { cut, cutJson } = require("./params");
const { unsigned, unsignedIn } = require("./signed");
const { hideRefusal } = require("./steps");
const { normalizeUrl, parseSizes, pagesAsked, folderFor, PICTURE_NAME_MOST } = require("./shots");
const { homeOf, WHOLE_MOST, OPENED_MOST, ADDRESS } = require("./pick");
const { backdropOf, PICTURE_FILE } = require("./compose");

// Each option by its flag's name without the two dashes, as the parameters
// name it too: the screenshots' (and the check's) and the demo's.
const SHOTS_VALUED = ["out", "pages", "page", "sizes", "theme", "lang", "hide", "pwa-check", "timeout"];
const SHOTS_SWITCHES = ["json", "no-clean", "reduced-motion", "pwa"];
const DEMO_VALUED = ["steps", "out", "pages", "page", "zoom", "background", "fps", "theme", "lang", "hide", "timeout"];
const DEMO_SWITCHES = ["json", "no-zoom", "no-frame", "no-gif", "no-clean", "reduced-motion"];
const VALUED_NAMES = [...new Set([...SHOTS_VALUED, ...DEMO_VALUED])];
const SWITCH_NAMES = [...new Set([...SHOTS_SWITCHES, ...DEMO_SWITCHES])];
// The flags that take the next word as their value, of either command, as
// params.js finds a spelling of the parameters past them.
const VALUED = new Set(VALUED_NAMES.map((name) => `--${name}`));
const SWITCHES = new Set(SWITCH_NAMES.map((name) => `--${name}`));
// Given again, each adds one more; the others keep the last.
const REPEATS = new Set(["page", "hide"]);
// Numbers, as a text Number() reads, as the flags' values are read, or a
// finite JSON number.
const NUMBERS = new Set(["pages", "timeout", "zoom", "fps"]);
// The options each command takes, by name.
const ONLY = {
  screenshots: new Set([...SHOTS_VALUED.filter((name) => name !== "pwa-check"), ...SHOTS_SWITCHES]),
  check: new Set(["pwa-check", "timeout", "json"]),
  demo: new Set([...DEMO_VALUED, ...DEMO_SWITCHES]),
};

// The bounds the command line gave each value for free, at 128 KiB a
// word, and the parameters, at 64 MiB in all, do not: held before any other
// check, as a value is read several times, and Node's URL took seconds for
// a host of megabytes. An address, the page given and a page asked for, to
// 8192 bytes, as launch-film keeps a page's address (its src/plan.js
// ADDRESS_MOST) and easyscreenshotkit reads a link of a page (pick.js
// LONG_LINK); a path, to 4096, as no path is longer; a selector to hide and
// the list of sizes, to 4096; a language code, to 35 characters, the most
// RFC 5646 asks a reader of one to take; a number's text, to 64 characters;
// and --page and --hide, each to 1000 items.
const ADDRESS_MOST = 8192;
const PATH_MOST = 4096;
const SELECTOR_MOST = 4096;
const SIZES_MOST = 4096;
const LANG_MOST = 35;
const NUMBER_MOST = 64;
const ITEMS_MOST = 1000;

const bytes = (value) => Buffer.byteLength(String(value));

// The two readers fill one record: the command (screenshots, or demo, the
// first word), the raw values by option name in a Map, a list for a
// repeat, the switches, the address and the flags given, in order.
const record = (from) => ({ from, command: "screenshots", raw: new Map(), switches: new Set(), inputs: [], given: [], help: false, version: false });

// The command line's words, as easyscreenshotkit 0.1.5's two readers took
// them: demo as the first word, -h, -v, the switches, the valued options as
// --name value or --name=value, and any other word as the address.
function readArgv(argv) {
  const r = record("argv");
  let words = argv;
  if (argv[0] === "demo") {
    r.command = "demo";
    words = argv.slice(1);
  }
  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") && eq > 0 ? arg.slice(0, eq) : arg;
    if (arg === "-h" || arg === "--help") r.help = true;
    else if (arg === "-v" || arg === "--version") r.version = true;
    else if (SWITCHES.has(arg)) {
      r.switches.add(arg.slice(2));
      r.given.push(arg);
    } else if (VALUED.has(name)) {
      const value = name !== arg ? arg.slice(eq + 1) : words[++i];
      if (value === undefined || value === "" || (name === arg && value.startsWith("--"))) throw new Error(`${name} needs a value`);
      const key = name.slice(2);
      // A selector to hide is refused as it is read, ahead of the words
      // after it, as 0.1.5 read it.
      if (key === "hide" && bytes(value) <= SELECTOR_MOST) {
        const refused = hideRefusal(value.trim(), "--hide takes a CSS selector");
        if (refused) throw new Error(refused);
      }
      if (REPEATS.has(key)) r.raw.set(key, [...(r.raw.get(key) || []), value]);
      else r.raw.set(key, value);
      r.given.push(name);
    } else if (arg.startsWith("-")) throw new Error(`Unknown option: ${cut(unsignedIn(arg))}`);
    else r.inputs.push(arg);
  }
  return r;
}

// What each member of the parameters takes. A Map, so __proto__,
// constructor and toString are no members (kit lessons 3.5).
const MEMBERS = new Map([["command", "command"], ["url", "url"], ...VALUED_NAMES.map((name) => [name, REPEATS.has(name) ? "repeat" : NUMBERS.has(name) ? "number" : name === "sizes" ? "list" : "valued"]), ...SWITCH_NAMES.map((name) => [name, "switch"])]);

// A value of the parameters as a message shows it: as JSON writes it, a
// number as JavaScript writes it, cut.
const shown = (value) => (typeof value === "number" ? cut(String(value), 60) : cut(unsignedIn(cutJson(value, 400)), 60));

const texts = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");

function readObject(object) {
  const r = record("params");
  for (const [name, value] of Object.entries(object)) {
    if (name === "help" || name === "version") throw new Error(`--${name} is not an option of the parameters; see easyscreenshotkit --${name}`);
    const kind = MEMBERS.get(name);
    if (!kind) throw new Error(/^-/.test(name) ? `Unknown option: ${cut(unsignedIn(name))}; the parameters name each option by its flag without the two dashes` : `Unknown option: --${cut(unsignedIn(name))}`);
    const label = kind === "command" || kind === "url" ? name : `--${name}`;
    // A NUL ends a name for the system and is in no address or value.
    const strings = typeof value === "string" ? [value] : Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
    if (strings.some((text) => text.includes("\0"))) throw new Error(`${label} holds a NUL character, which no address, no path and no option's value holds`);
    if (kind === "command") {
      if (value !== "demo") throw new Error(`command takes demo, or is left out for the screenshots and for --pwa-check, not ${shown(value)}`);
      r.command = "demo";
    } else if (kind === "url") {
      if (typeof value !== "string") throw new Error(`url takes the website's address as a text, not ${shown(value)}`);
      r.inputs = [value];
    } else if (kind === "switch") {
      if (typeof value !== "boolean") throw new Error(`${label} takes true or false, not ${shown(value)}`);
      if (value) {
        r.switches.add(name);
        r.given.push(label);
      }
    } else if (kind === "repeat") {
      // One text, or a list of texts, each one value of the flag.
      const list = typeof value === "string" ? [value] : texts(value) ? value : null;
      if (!list) throw new Error(`${label} takes a text or a list of texts, not ${shown(value)}`);
      if (list.some((item) => item === "")) throw new Error(`${label} needs a value`);
      if (!list.length) continue;
      r.raw.set(name, [...list]);
      r.given.push(label);
    } else if (kind === "list") {
      // A comma text, or a list of texts, each one item of it.
      if (typeof value !== "string" && !texts(value)) throw new Error(`${label} takes a text or a list of texts, not ${shown(value)}`);
      if (value === "" || (Array.isArray(value) && !value.length)) throw new Error(`${label} needs a value`);
      r.raw.set(name, Array.isArray(value) ? [...value] : value);
      r.given.push(label);
    } else {
      if (value === "") throw new Error(`${label} needs a value`);
      const number = kind === "number" && typeof value === "number" && Number.isFinite(value);
      if (typeof value !== "string" && !number) throw new Error(`${label} takes ${kind === "number" ? "a text or a finite number" : "a text"}, not ${shown(value)}`);
      // A number as JavaScript writes it, which Number() reads back as that
      // number, as a flag's value is read.
      r.raw.set(name, number ? String(value) : value);
      r.given.push(label);
    }
  }
  return r;
}

// The example run of a refusal: a command line after a run made with
// flags, the parameters' object after one made with the parameters, which
// a reader writes to a file.
const EXAMPLES = {
  screenshots: ["easyscreenshotkit acme.com", '{"url": "acme.com"}'],
  demo: ["easyscreenshotkit demo acme.com", '{"command": "demo", "url": "acme.com"}'],
  check: ["easyscreenshotkit --pwa-check acme.com", '{"pwa-check": "acme.com"}'],
};
const exampleOf = (r, command) => EXAMPLES[command][r.from === "params" ? 1 : 0];

// The demo's options as it runs with none given, which demo.js takes from
// here (DEFAULTS there): build() requires nothing as it runs, as makersmcp
// and MakersMCP-Api judge a call with it in a worker thread before any job
// (the lead's decision of 2026-12-17), where a require("./demo") in it read
// the disk to find demo.js. makersmcp's tests/facts.test.mjs reads the fps
// from this line, as fps: <number>, theme, so the two stay in that order.
const DEMO_DEFAULTS = { pages: 4, extra: [], hide: [], zoom: 1.5, frame: true, background: "", fps: 30, theme: "light", lang: "", reducedMotion: false, clean: true, gif: true, json: false, timeout: 900 };

// The form of the values a run's work reads first, for a run made with the
// parameters, checked with the work's own functions within build(), so a
// value its work would refuse is refused before a --params-once file goes,
// in the work's words and with its exit code, 1 (the lead's PARAMS-FIX 1b),
// and makersmcp and MakersMCP-Api, which judge a call with build() alone,
// refuse it too: the sizes, the address and each page of the site, and a
// demo's background given as colours. Until 0.2.0's release these were made
// in easyscreenshotkit.js, after build(), which took them: 18 of makersmcp's
// own cases (its RULE_CASES) were values build() took and the kit then
// refused. What the world says, as whether a file is there, the folder, the
// browser and the network, is the work's, after the file has gone: a
// background that names a picture by its ending is such a file, and so is a
// --pwa-check given with no scheme, as a file of that name may be on the
// disk. An address of nothing but white space gives its example as the
// parameters' object, where the work's words give a command line, and so
// does a --pwa-check of nothing but white space, the check's. Every check
// here reads the values alone: no file, no name and no setting.
function formOf(options) {
  try {
    if (options.command === "check") {
      if (!String(options.pwaCheck).trim()) throw new Error(`--pwa-check takes the manifest's file or address, or the site's address, for example: ${EXAMPLES.check[1]}`);
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(options.pwaCheck)) normalizeUrl(options.pwaCheck);
      return;
    }
    if (options.command === "screenshots") parseSizes(options.sizes);
    const demo = options.command === "demo";
    // A demo given no address takes its steps file's, which the work reads.
    if (!(demo && !options.url && options.steps !== undefined)) {
      if (!String(options.url).trim()) throw new Error(`Give a website address, for example: ${EXAMPLES[options.command][1]}`);
      const asked = normalizeUrl(options.url);
      const text = String(options.background || "").trim();
      if (demo && text && !PICTURE_FILE.test(text)) backdropOf(text);
      if (!(demo && options.steps !== undefined)) pagesAsked(options.extra, asked, homeOf(asked));
    }
  } catch (err) {
    throw Object.assign(err, { exitCode: 1 });
  }
}

// The most a name in a path may take: 255 characters of UTF-16, as on NTFS,
// on Linux too, and no more characters fit in the 255 bytes ext4 takes. What
// a name's own disk takes is asked of it once the parameters are taken
// (onDisk()). The folder a run saves in holds no longer name, by --out or by default, easyscreenshotkit-<site>
// or easyscreenshotkit-demo-<site> as shots.js folderFor() makes it from
// the address's host: a host of 238 characters or more, 233 for a demo's, as
// a name of the network may have up to 253, made a name no disk takes, and
// the run failed as it made the folder, in Node's words and with the whole
// path, "ENAMETOOLONG: name too long, mkdir '...'", a --params-once file
// gone by then. So build() refuses it before any work, in the kit's words,
// with the work's exit code, 1, as launch-film refuses its own (3384922).
// One whose host comes from a demo's steps file, which build() does not
// read, is judged so by the work once it has read that file (demo.js), as
// is the room for what a demo writes in it (pathsOf()).
const NAME_MOST = 255;
const WINDOWS = process.platform === "win32";

// The files a demo reads by a path it is given, each with its option and
// what it is: its steps file and its background picture. A web address given
// for one is no file's path, and a part of it, as a signed one's query, can
// be longer than any name: the work says there is no such file.
function filesRead(options) {
  if (options.command !== "demo") return [];
  const picture = String(options.background || "").trim();
  return [
    ["--steps", options.steps === undefined ? "" : String(options.steps), "a steps file"],
    ["--background", PICTURE_FILE.test(picture) ? picture : "", "a picture file"],
  ].filter(([, file]) => file && !ADDRESS.test(file));
}

function namesOf(options) {
  const named = (option, value) => {
    const name = String(value).split(WINDOWS ? /[\\/]/ : "/").find((one) => one.length > NAME_MOST);
    if (name !== undefined) throw Object.assign(new Error(`${option} holds a name of ${name.length} characters, longer than the ${NAME_MOST} a disk takes in one name: ${cut(value)}`), { exitCode: 1 });
  };
  // The files a run reads by their path, which held such a name too, and
  // failed as they were read in Node's words or in words that said there
  // was no such file: a demo's steps file and its background picture, and
  // the manifest file --pwa-check names by its form.
  if (options.command === "check") {
    if (fileByForm(options.pwaCheck)) named("--pwa-check", options.pwaCheck);
    return;
  }
  const demo = options.command === "demo";
  for (const [option, file] of filesRead(options)) named(option, file);
  if (options.out !== undefined) return named("--out", options.out);
  // A demo's address from its steps file, or an address the work refuses.
  if (!options.url) return;
  let asked;
  try {
    asked = normalizeUrl(options.url);
  } catch {
    return;
  }
  const folder = folderFor(demo ? "easyscreenshotkit-demo" : "easyscreenshotkit", asked);
  if (folder.length > NAME_MOST) throw Object.assign(new Error(`The ${demo ? "demo's" : "screenshots'"} folder by default, ${cut(folder)}, would have a name of ${folder.length} characters, longer than the ${NAME_MOST} a disk takes in one name: give a folder with --out`), { exitCode: 1 });
}

// The room a run needs in the folder it saves in, in bytes past that
// folder's whole path, counted from the code: its part folder,
// .easyscreenshotkit-part-<pid>-<8 hex digits> (outdir.js begin()), counted
// with a pid of 10 digits, the most a system gives, and in it the longest
// path the run makes there. For the screenshots that is an earlier run's
// picture, which commit() moves to earlier/ in it, as long as this run's
// (shots.js PICTURE_NAME_MOST); for a demo, frames/compose.html, which
// compose.js writes in the folder of the frames. Every other path a run
// makes in that folder is shorter, the lock's
// .easyscreenshotkit-commit/holder-<pid>-<8 hex digits>.json (outdir.js
// lock()) too. The folder in the part folder that a run builds its files in
// (outdir.js WORK) is not counted, as a run makes none in a folder of a path
// that long. So the folder takes WHOLE_MOST less that room as a whole
// path at most: 3916 bytes for the screenshots, 4031 for a demo, whose
// folder is held to less on Windows (see pathsOf()). Each path
// was held to 4096 bytes, as given, and failed once the work was under
// way, in Node's words: a folder of exactly 4096 bytes as it was made,
// "ENAMETOOLONG: name too long, mkdir '...'", and one of 4049 to 4095 at
// the lock, at the part folder or, for a demo, at the folder of its frames,
// which the words named in the folder and not in the part folder where it
// failed.
const PART_MOST = ".easyscreenshotkit-part-".length + 10 + 1 + 8;
const ROOM = { screenshots: 1 + PART_MOST + 1 + "earlier/".length + PICTURE_NAME_MOST, demo: 1 + PART_MOST + 1 + "frames/compose.html".length };
const OUT_MOST = { screenshots: WHOLE_MOST - ROOM.screenshots, demo: WHOLE_MOST - ROOM.demo };

// Whether a --pwa-check with no scheme names a file by its form alone, as
// the check takes one where no file of that name is there
// (manifestTarget() in easyscreenshotkit.js): a path from the root, from
// ./, ../ or ~, from a drive, or with a backslash; a name alone that ends
// in .json or .webmanifest; or a path whose first part names no host.
function fileByForm(value) {
  const text = String(value);
  if (ADDRESS.test(text)) return false;
  if (/^([/.~\\]|[a-z]:)/i.test(text) || text.includes("\\")) return true;
  const first = text.split("/")[0];
  if (first === text) return /\.(json|webmanifest)$/i.test(text);
  return !first.includes(".") && !first.includes(":") && first.toLowerCase() !== "localhost";
}

// The refusal of a file a run reads, given as `value` to `option`, whose
// whole path, `whole`, is longer than WHOLE_MOST, with what to give in its
// place, `what`.
const pastWhole = (option, value, whole, what) => `${option} ${cut(value)} is ${bytes(whole)} bytes as a whole path, longer than the ${WHOLE_MOST} a path may have: give ${what} whose whole path takes ${WHOLE_MOST} bytes at most`;

// Every path a run takes is held to WHOLE_MOST bytes as a whole path, the
// folder it saves in to that less the room the run needs there (ROOM): the
// folder --out gives, or the one by default, easyscreenshotkit-<site> or
// easyscreenshotkit-demo-<site> in the folder the run started in; a demo's
// steps file and its background picture; and the manifest file --pwa-check
// names by its form. Each is judged as the whole path the work reads, from
// cwd, the folder the run started in (startedIn() in pick.js), and where the
// system does not give that folder's path, null, a relative one is refused,
// the folder by default among them, a demo's too whose steps file names the
// site. Given no cwd, as build() is, which makersmcp and MakersMCP-Api judge
// a call with, only a whole path is judged, and no folder is read. Refused
// in the kit's words with exit code 1, the work's, as the work failed them:
// a steps file, a background or a manifest file of 4096 bytes in Node's
// words, "could not read ...: ENAMETOOLONG: name too long, open '...'", as
// "no such picture file", and as "Could not read ...: ENAMETOOLONG.", the
// code alone. Returns options.
function pathsOf(options, cwd) {
  if (options.help || options.version) return options;
  const refuse = (message) => {
    throw Object.assign(new Error(message), { exitCode: 1 });
  };
  const whole = (value) => {
    if (cwd === undefined) return path.isAbsolute(value) && !WINDOWS ? path.resolve(value) : null;
    // A check of a manifest saves nothing, and takes no --out.
    if (cwd === null && !path.isAbsolute(value)) refuse(`The folder easyscreenshotkit was started in is not there any more, or the system does not give its path: run it from another folder, or give ${options.command === "check" ? "the manifest file" : "--out and every other path"} as a whole path`);
    return cwd === null ? path.resolve(value) : path.resolve(cwd, value);
  };
  if (options.command === "check") {
    const at = fileByForm(options.pwaCheck) ? whole(String(options.pwaCheck)) : null;
    if (at && bytes(at) > WHOLE_MOST) refuse(pastWhole("--pwa-check", options.pwaCheck, at, "a manifest file"));
    return options;
  }
  const demo = options.command === "demo";
  // On Windows the browser draws a demo from files in that folder, which it
  // opens only by a far shorter path than Node.js writes them at (OPENED_MOST),
  // counted in characters: a demo in a deeper folder was recorded whole and
  // then failed. The room is for a process's number of 10 digits, so a folder
  // of the length told does for any run; one past it is taken where this
  // process's number is shorter by as much, as 0.3.3 made a demo there.
  const drawn = demo && WINDOWS;
  const room = ROOM[options.command];
  const [unit, size] = drawn ? ["characters", (at) => at.length] : ["bytes", bytes];
  const most = drawn ? OPENED_MOST - room : OUT_MOST[options.command];
  const spare = drawn ? 10 - String(process.pid).length : 0;
  const past = drawn ? `${OPENED_MOST} a path may have for the browser to open it on Windows` : `${WHOLE_MOST} a path may have`;
  const writes = `${demo ? "the demo writes" : "the screenshots write"} paths up to ${room} ${unit} longer in it, past the ${past}: give a folder whose whole path takes ${most} ${unit} at most`;
  if (options.out !== undefined) {
    const at = whole(String(options.out));
    if (at && size(at) > most + spare) refuse(`--out ${cut(options.out)} is ${size(at)} ${unit} as a whole path, and ${writes}`);
  } else if (options.url) {
    // A demo's address from its steps file is the work's (see demo.js).
    let asked = null;
    try {
      asked = normalizeUrl(options.url);
    } catch {
      // Refused by the work, in its words.
    }
    const at = asked && whole(folderFor(demo ? "easyscreenshotkit-demo" : "easyscreenshotkit", asked));
    if (at && size(at) > most + spare) refuse(`The ${demo ? "demo's" : "screenshots'"} folder by default, ${cut(at)}, is ${size(at)} ${unit} as a whole path, and ${writes} with --out`);
  } else if (cwd === null) whole(".");
  for (const [option, file, what] of filesRead(options)) {
    const at = whole(file);
    if (at && bytes(at) > WHOLE_MOST) refuse(pastWhole(option, file, at, what));
  }
  return options;
}

// Why the disk of the path `value` does not take it, or "": the whole path,
// with the room a run takes in a folder (`room`, ROOM), longer than the
// system takes, as macOS takes none of 1024 bytes, or a name in it longer
// than that disk takes, as ext4 takes 255 bytes. The disk is asked with
// lstat, which answers ENAMETOOLONG where making the file would and makes
// nothing; a name past a folder that is not there is not looked at, so each
// is asked for right under the nearest one that is, for a folder the run
// makes. Of a file it reads, with no room to leave, only the first name that
// is not there is asked for: the names after it can be another disk's, as
// one's that is not mounted, and the file is just not there, where it was
// told by such a name. The system answers the same for a whole path, so one
// as long, but of names of one letter, is asked first.
function longForDisk(value, room = 0) {
  const past = (file) => {
    try {
      fs.lstatSync(file);
      return false;
    } catch (err) {
      return err.code === "ENAMETOOLONG";
    }
  };
  const whole = path.resolve(String(value));
  const names = [];
  let at = whole;
  while (!fs.existsSync(at) && path.dirname(at) !== at) {
    names.unshift(path.basename(at));
    at = path.dirname(at);
  }
  const size = bytes(whole);
  const rest = size + room - bytes(at);
  if (past(`${at}${`${path.sep}a`.repeat(rest >> 1)}${"a".repeat(rest % 2)}`)) return `is ${size} bytes as a whole path${room ? `, ${size + room} with what easyscreenshotkit makes in it` : ""}, longer than the system takes`;
  const name = (room ? names : names.slice(0, 1)).find((each) => past(path.join(at, each)));
  return name === undefined ? "" : `holds a name of ${bytes(name)} bytes, longer than its disk takes`;
}

// Every path a run takes is asked of its disk (longForDisk()) once the
// parameters are taken and before any work, as no name on the disk but the
// parameters' own is looked at before a --params-once file is gone: one with
// a name its disk does not take is refused in words that name it, where the
// run said that the path, or a name in it, was too long, as it read the file
// or made the folder, the folders above it made by then. The paths are
// pathsOf()'s.
function onDisk(options) {
  const refuse = (message) => {
    throw Object.assign(new Error(message), { exitCode: 1 });
  };
  const asked = (option, value, room) => {
    const why = longForDisk(value, room);
    if (why) refuse(`${option} ${why}: ${cut(value)}`);
  };
  if (options.command === "check") {
    if (fileByForm(options.pwaCheck)) asked("--pwa-check", options.pwaCheck);
    return;
  }
  const demo = options.command === "demo";
  for (const [option, file] of filesRead(options)) asked(option, file);
  if (options.out !== undefined) return asked("--out", options.out, ROOM[options.command]);
  if (!options.url) return;
  let folder;
  try {
    folder = folderFor(demo ? "easyscreenshotkit-demo" : "easyscreenshotkit", normalizeUrl(options.url));
  } catch {
    // Refused by the work, in its words.
    return;
  }
  const why = longForDisk(folder, ROOM[options.command]);
  if (why) refuse(`The ${demo ? "demo's" : "screenshots'"} folder by default, ${cut(folder)}, ${why}: give a folder with --out`);
}

// The bytes of a list's items, with a comma between them, counted only as
// far as `most` and one more.
function listBytes(items, most) {
  let n = -1;
  for (const item of items) {
    n += bytes(item) + 1;
    if (n > most) break;
  }
  return Math.max(n, 0);
}

function build(r) {
  const demo = r.command === "demo";
  const raw = Object.assign(Object.create(null), Object.fromEntries(r.raw));
  const check = !demo && raw["pwa-check"] !== undefined;
  const command = demo ? "demo" : check ? "check" : "screenshots";
  const rest = r.inputs;

  // Bounded first, before any other check reads a value.
  for (const input of rest) if (bytes(input) > ADDRESS_MOST) throw new Error(`The address given is ${bytes(input)} bytes, longer than the ${ADDRESS_MOST} easyscreenshotkit reads: ${cut(unsigned(input))}`);
  if (raw["pwa-check"] !== undefined && bytes(raw["pwa-check"]) > ADDRESS_MOST) throw new Error(`--pwa-check takes a manifest's file or address, and was given ${bytes(raw["pwa-check"])} bytes, longer than the ${ADDRESS_MOST} easyscreenshotkit reads: ${cut(unsigned(raw["pwa-check"]))}`);
  for (const [key, what] of [["out", "a folder's path"], ["steps", "a file's path"], ["background", "a colour, two colours for a gradient, or a picture file"]]) {
    if (raw[key] !== undefined && bytes(raw[key]) > PATH_MOST) throw new Error(`--${key} takes ${what}, and was given ${bytes(raw[key])} bytes, longer than any path: ${cut(raw[key])}`);
  }
  for (const [key, most, what] of [["page", ADDRESS_MOST, "a page's path or address"], ["hide", SELECTOR_MOST, "a CSS selector"]]) {
    const items = raw[key] || [];
    if (items.length > ITEMS_MOST) throw new Error(`--${key} is given ${items.length} times, more than the ${ITEMS_MOST} a run takes`);
    for (const item of items) if (bytes(item) > most) throw new Error(`--${key} takes ${what}, and was given ${bytes(item)} bytes, longer than the ${most} easyscreenshotkit reads: ${cut(key === "page" ? unsigned(item) : unsignedIn(item))}`);
  }
  if (raw.sizes !== undefined) {
    const n = Array.isArray(raw.sizes) ? listBytes(raw.sizes, SIZES_MOST) : bytes(raw.sizes);
    if (n > SIZES_MOST) throw new Error(`--sizes takes a list of sizes, and was given ${Array.isArray(raw.sizes) ? "more than" : ""}${Array.isArray(raw.sizes) ? ` ${SIZES_MOST}` : n} bytes${Array.isArray(raw.sizes) ? "" : `, more than the ${SIZES_MOST} it may hold`}: ${cut(Array.isArray(raw.sizes) ? raw.sizes.slice(0, 20).join(",") : raw.sizes)}`);
  }

  // Each command takes its own options, the check none but its time and
  // JSON: in 0.1.5 an option of the other command was unknown, and the
  // check left any other out with no word.
  for (const given of r.given) {
    const name = given.slice(2);
    if (ONLY[command].has(name)) continue;
    if (command === "demo") throw new Error(`${given} is an option of the screenshots, not of the demo; see easyscreenshotkit --help`);
    if (!ONLY.screenshots.has(name)) throw new Error(r.from === "params" ? `${given} is an option of the demo, which "command": "demo" asks for, not of the screenshots` : `${given} is an option of easyscreenshotkit demo, not of the screenshots; see easyscreenshotkit demo --help`);
  }

  // The demo's defaults are kept here (see DEMO_DEFAULTS).
  const options = demo
    ? { ...DEMO_DEFAULTS, extra: [], hide: [] }
    : { pages: 5, extra: [], hide: [], sizes: "desktop,mobile,full", theme: "light", lang: "", reducedMotion: false, clean: true, pwa: false, pwaCheck: "", json: false, timeout: 300 };
  options.command = command;
  if (r.help) options.help = true;
  if (r.version) options.version = true;
  options.json = r.switches.has("json");
  options.clean = !r.switches.has("no-clean");
  options.reducedMotion = r.switches.has("reduced-motion");
  if (demo) {
    options.frame = !r.switches.has("no-frame");
    options.gif = !r.switches.has("no-gif");
  } else options.pwa = r.switches.has("pwa");
  // A number's text past its bound is no number of its own.
  const number = (key) => (bytes(raw[key]) > NUMBER_MOST ? NaN : Number(raw[key]));
  if (raw.out !== undefined) options.out = raw.out;
  if (raw.steps !== undefined) options.steps = raw.steps;
  if (raw["pwa-check"] !== undefined) options.pwaCheck = raw["pwa-check"];
  if (raw.pages !== undefined) options.pages = number("pages");
  if (raw.page !== undefined) options.extra = [...raw.page];
  if (raw.sizes !== undefined) options.sizes = Array.isArray(raw.sizes) ? raw.sizes.join(",") : raw.sizes;
  if (raw.theme !== undefined) options.theme = bytes(raw.theme) > 16 ? "" : raw.theme.toLowerCase();
  if (raw.lang !== undefined) options.lang = raw.lang;
  if (raw.hide !== undefined) {
    for (const selector of raw.hide) {
      const refused = hideRefusal(selector.trim(), "--hide takes a CSS selector");
      if (refused) throw new Error(refused);
    }
    options.hide = [...raw.hide];
  }
  if (raw.timeout !== undefined) options.timeout = number("timeout");
  if (demo) {
    // --no-zoom sets the zoom to 1 and --zoom sets it too, so on the
    // command line the last of the two wins, as it did; the parameters
    // give no order, and take one of them.
    const zooms = r.given.filter((given) => given === "--zoom" || given === "--no-zoom");
    if (r.from === "params" && zooms.length > 1) throw new Error("--zoom and --no-zoom are given together: give one of them");
    if (zooms.length) options.zoom = zooms[zooms.length - 1] === "--no-zoom" ? 1 : number("zoom");
    if (raw.background !== undefined) options.background = raw.background;
    if (raw.fps !== undefined) options.fps = number("fps");
  }

  // The checks of 0.1.5, in its order and in its words.
  const most = demo ? 8 : 12;
  if (!(Number.isInteger(options.pages) && options.pages >= 1 && options.pages <= most)) throw new Error(`--pages takes 1 to ${most}`);
  if (demo) {
    if (!(options.zoom >= 1 && options.zoom <= 2.5)) throw new Error("--zoom takes 1 to 2.5");
    if (!(Number.isInteger(options.fps) && options.fps >= 24 && options.fps <= 60)) throw new Error("--fps takes 24 to 60");
  }
  const [least, longest] = demo ? [60, 1800] : [30, 900];
  if (!(options.timeout >= least && options.timeout <= longest)) throw new Error(`--timeout takes ${least} to ${longest} seconds`);
  if (demo ? !["light", "dark"].includes(options.theme) : !["light", "dark", "both"].includes(options.theme)) throw new Error(demo ? "--theme takes light or dark" : "--theme takes light, dark or both");
  if (options.lang && (options.lang.length > LANG_MOST || !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(options.lang))) throw new Error(`--lang takes a language code such as tr or pt-BR, not ${cut(unsignedIn(options.lang))}`);
  if (check) {
    if (rest.length || options.pwa) throw new Error(`--pwa-check takes the manifest, or the site's address, as its value and runs on its own, for example: ${exampleOf(r, "check")}`);
    // The check saves nothing and opens no browser: in 0.1.5 it left any
    // other option out with no word.
    const other = r.given.find((given) => !ONLY.check.has(given.slice(2)));
    if (other) throw new Error(`${other} is not an option of --pwa-check, which checks a manifest and saves nothing: it takes --timeout and --json alone`);
  }
  if (demo && options.steps !== undefined && r.given.some((given) => given === "--page" || given === "--pages")) throw new Error("--pages and --page are for the tour; a steps file says which pages to visit");
  if (!options.help && !options.version && !check && (demo ? rest.length > 1 || (!rest.length && options.steps === undefined) : rest.length !== 1)) throw new Error(`Give one website address, for example: ${exampleOf(r, command)}`);
  options.url = demo ? rest[0] || "" : rest[0];
  // Flags as a person types them are judged so by the work, as they were.
  if (r.from === "params") formOf(options);
  if (!options.help && !options.version) namesOf(options);
  return pathsOf(options);
}

module.exports = { readArgv, readObject, build, namesOf, pathsOf, onDisk, filesRead, fileByForm, record, VALUED, MEMBERS, EXAMPLES, DEMO_DEFAULTS, ADDRESS_MOST, PATH_MOST, SELECTOR_MOST, SIZES_MOST, LANG_MOST, ITEMS_MOST, ROOM, OUT_MOST };
