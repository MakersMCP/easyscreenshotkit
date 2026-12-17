"use strict";

// makersmcp and MakersMCP-Api judge a call with the installed kit's own
// readObject() and build(), loaded from the main script's exports, not as
// main, in a worker thread, before any job (the lead's decision of
// 2026-12-17). So the kit's load changes nothing in the process that loads
// it, build() does no I/O and requires nothing, and build() refuses every
// value the kit refuses before any work from the values alone, in the kit's
// words. Whether a file is there, a folder or a link is the work's to say,
// after a --params-once file has gone (see params.js): build() takes a
// value such a branch refuses.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");

const CLI = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
const { readObject, build } = require(CLI);
const { findFfmpeg } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { missingOnCi } = require("./helpers");

// On CI a runner without the browser or ffmpeg fails the file here: a
// demo's values are run as flags only where ffmpeg is.
missingOnCi();

// The folder each call names, which none makes: build() looks at no disk.
const OUT = path.join(os.tmpdir(), "easyscreenshotkit-build-test-never-made");

// The values build() took at f30c245 that the kit then refused before any
// work, in formOf() of easyscreenshotkit.js, for a run made with the
// parameters: the address, the manifest's address, the sizes, a page of
// another site, a demo's background given as colours, as judged by its
// ending, and an address or a --pwa-check of nothing but white space. 18 of
// them are those of makersmcp's RULE_CASES that its survey of 2026-12-17
// found build() took. Each: its label, the parameters, build()'s words, the
// words the kit prints of them where they differ, as a tab written out, and
// the words the same values as flags get where those differ, as an example
// in them is a command line's.
const S = (url, more = {}) => ({ url, out: OUT, ...more });
const D = (url, more = {}) => ({ command: "demo", url, out: OUT, ...more });
const COLOUR = "--background takes a colour, two colours for a gradient, or a picture file, not";
const CASES = [
  ["an address with no host", S("https://:80"), "Not a web address: https://:80"],
  ["a demo's address whose host is a NUL escaped", D("https://%00.com/"), "Not a web address: https://%00.com/"],
  ["a size given twice, at another scale", S("https://example.com", { sizes: "desktop,desktop@2" }), "desktop is given twice in --sizes"],
  ["a whole page given twice", S("https://example.com", { sizes: "full,full@2" }), "full is given twice in --sizes"],
  ["a size given twice, once with a leading zero", S("https://example.com", { sizes: "0800x0600,800x600" }), "800x600 is given twice in --sizes"],
  ["a size too narrow", S("https://example.com", { sizes: "200x720" }), "200x720: width and height go from 240 to 3840"],
  ["a scale past 4", S("https://example.com", { sizes: "desktop@4.5" }), "desktop@4.5: a scale goes from 0.5 to 4"],
  ["an unknown size", S("https://example.com", { sizes: "tablet" }), "Unknown size: tablet. Use desktop, mobile, iphone, full, mobile-full or WxH, each with an optional @scale"],
  ["sizes of nothing but white space", S("https://example.com", { sizes: " " }), "--sizes needs at least one size"],
  ["a page on another port", S("http://127.0.0.1:4000/", { page: ["http://localhost:4001/about"] }), "--page http://localhost:4001/about is not a page of `127.0.0.1`"],
  ["a page of another site", S("https://acme.com", { page: ["https://other.example.com/x"] }), "--page https://other.example.com/x is not a page of `acme.com`"],
  ["a demo's page of another site, with no scheme", D("https://acme.com", { page: ["//other.example.com/x"] }), "--page //other.example.com/x is not a page of `acme.com`"],
  ["a page that is no web address", S("https://acme.com", { page: ["mailto:team@acme.com"] }), "--page mailto:team@acme.com is not a page of `acme.com`"],
  ["a page whose tab makes it another site's", S("https://acme.com", { page: ["/\t/other.example.com/x"] }), "--page /\t/other.example.com/x is not a page of `acme.com`", "--page /%09/other.example.com/x is not a page of `acme.com`"],
  // The URL parser keeps a backtick, *, _, ~, braces and quotes in a host:
  // the host stands in a code span, fenced past its own backticks, so it
  // starts no code span, emphasis or strikethrough of its own where an
  // assistant shows the refusal, where it stood raw.
  ["a page of another site, whose host holds a backtick and *", S("http://a`b*c.example/", { page: ["https://other.example/x"] }), "--page https://other.example/x is not a page of ``a`b*c.example``"],
  ["a page of another site, whose host holds emphasis, strikethrough, braces and quotes", S('http://x*y*_z_~w~{q}"r".example/', { page: ["https://other.example/x"] }), '--page https://other.example/x is not a page of `x*y*_z_~w~{q}"r".example`'],
  ["a page of another site, whose host starts with a backtick", S("http://`t.example/", { page: ["https://other.example/x"] }), "--page https://other.example/x is not a page of `` `t.example ``"],
  ["a background whose ending is no picture's", D("https://example.com", { background: "backdrop.bmp" }), `${COLOUR} backdrop.bmp`],
  ["a background of a folder's path", D("https://example.com", { background: "./pictures" }), `${COLOUR} ./pictures`],
  ["a background of a CSS keyword", D("https://example.com", { background: "inherit" }), `${COLOUR} inherit`],
  ["a background of a colour and a CSS keyword", D("https://example.com", { background: "red, unset" }), `${COLOUR} red, unset`],
  ["a manifest's address with no host", { "pwa-check": "https://:80/manifest.json" }, "Not a web address: https://:80/manifest.json"],
  ["a --pwa-check of nothing but white space", { "pwa-check": " " }, `--pwa-check takes the manifest's file or address, or the site's address, for example: {"pwa-check": "acme.com"}`, undefined, "--pwa-check takes the manifest's file or address, or the site's address, for example: easyscreenshotkit --pwa-check acme.com"],
  ["an address of nothing but white space", S(" "), `Give a website address, for example: {"url": "acme.com"}`, undefined, "Give a website address, for example: easyscreenshotkit acme.com"],
  ["a demo's address of nothing but white space", D(" "), `Give a website address, for example: {"command": "demo", "url": "acme.com"}`, undefined, "Give a website address, for example: easyscreenshotkit acme.com"],
];

// The same values as flags, as a person types them.
const flagsOf = (object) => {
  const argv = object.command === "demo" ? ["demo"] : [];
  if (object.url !== undefined) argv.push(object.url);
  for (const [key, value] of Object.entries(object)) {
    if (key === "command" || key === "url") continue;
    for (const one of [].concat(value)) argv.push(`--${key}`, String(one));
  }
  return argv;
};

const kit = (argv, input) => spawnSync(process.execPath, [CLI, ...argv], { input, encoding: "utf8", timeout: 60_000 });

// A demo made with flags looks for ffmpeg before it reads its pages.
test("build() refuses each value the kit refuses before any work from the values alone, in the kit's words, as a run with the parameters does, and the same values as flags are refused as before", (t) => {
  const ffmpeg = Boolean(findFfmpeg());
  if (!ffmpeg) t.diagnostic("no ffmpeg installed: a demo's values are not run as flags");
  for (const [label, object, words, printed = words, flagWords = printed] of CASES) {
    assert.throws(() => build(readObject(object)), { message: words }, label);
    const name = object.command === "demo" ? "easyscreenshotkit demo" : "easyscreenshotkit";
    const params = kit(["--params", "-"], JSON.stringify(object));
    assert.deepEqual([params.status, params.stderr, params.stdout], [1, `${name}: ${printed}\n`, ""], label);
    if (object.command === "demo" && !ffmpeg) continue;
    const flags = kit(flagsOf(object));
    assert.deepEqual([flags.status, flags.stderr, flags.stdout], [1, `${name}: ${flagWords}\n`, ""], `${label}, as flags`);
  }
  // A background that names a picture by its ending is a file's, which the
  // work judges once a --params-once file has gone: build() takes it, and
  // the work refuses one that is not there.
  const picture = D("https://example.com", { background: "shot.png" });
  build(readObject(picture));
  const work = kit(["--params", "-"], JSON.stringify(picture));
  assert.deepEqual([work.status, work.stderr], [1, "easyscreenshotkit demo: --background: no such picture file: shot.png\n"]);
});

// The main script loaded in a fresh process, not as main, with every way
// out of the process watched, then build(readObject()) run over a corpus
// with the file system, the network and child processes made to throw.
// A call Node's module loader makes as the kit loads is how it loads, and
// is not counted; one in build() is, as a require there reads the disk.
const HARNESS = `"use strict";
const [cli, corpusFile] = process.argv.slice(2);
const fs = require("fs");
const corpus = JSON.parse(fs.readFileSync(corpusFile, "utf8"));
const writeSync = fs.writeSync;
const seen = [];
let phase = "load";
let stubbed = false;
const short = (value) => { try { return String(typeof value === "string" ? value : JSON.stringify(value)).slice(0, 80); } catch { return "?"; } };
const watch = (label, target) => {
  for (const key of Object.keys(target)) {
    const fn = target[key];
    if (typeof fn !== "function" || /^[A-Z]/.test(key) || key === "promises") continue;
    const watched = function (...args) {
      const loader = (new Error().stack || "").split("\\n")[2].includes("node:internal/modules");
      if (loader && phase === "load") return fn.apply(this, args);
      seen.push(phase + " " + (loader ? "require " : "") + label + "." + key + "(" + short(args[0]) + ")");
      if (stubbed && !loader) throw new Error("STUBBED " + label + "." + key);
      return fn.apply(this, args);
    };
    Object.assign(watched, fn);
    target[key] = watched;
  }
};
watch("fs", fs);
watch("fs.promises", fs.promises);
for (const name of ["net", "tls", "http", "https", "http2", "dns", "dgram", "child_process", "worker_threads"]) watch(name, require(name));
watch("dns.promises", require("dns").promises);
for (const key of ["on", "addListener", "once", "prependListener", "prependOnceListener"]) {
  const fn = process[key];
  process[key] = function (event, ...rest) { seen.push(phase + " process." + key + "(" + String(event) + ")"); return fn.call(this, event, ...rest); };
}
const exit = process.exit;
process.exit = (code) => { seen.push(phase + " process.exit(" + code + ")"); throw new Error("STUBBED process.exit"); };
for (const key of ["setTimeout", "setInterval", "setImmediate", "queueMicrotask"]) {
  const fn = globalThis[key];
  globalThis[key] = function (...args) { seen.push(phase + " " + key); return fn.apply(this, args); };
}
for (const stream of ["stdout", "stderr"]) process[stream].write = (chunk) => { seen.push(phase + " " + stream + " " + short(String(chunk))); return true; };
const env = new Proxy(process.env, {
  get(target, key) { if (typeof key === "string") seen.push(phase + " env " + key); return Reflect.get(target, key); },
  has(target, key) { if (typeof key === "string") seen.push(phase + " env " + key + "?"); return Reflect.has(target, key); },
  set(target, key, value) { seen.push(phase + " env set " + String(key)); return Reflect.set(target, key, value); },
  deleteProperty(target, key) { seen.push(phase + " env delete " + String(key)); return Reflect.deleteProperty(target, key); },
  ownKeys(target) { seen.push(phase + " env keys"); return Reflect.ownKeys(target); },
});
Object.defineProperty(process, "env", { value: env, configurable: true, writable: true, enumerable: true });
const state = () => ({
  listeners: Object.fromEntries(process.eventNames().map((name) => [String(name), process.listenerCount(name)])),
  resources: process.getActiveResourcesInfo(),
  exitCode: process.exitCode,
  globals: Object.getOwnPropertyNames(globalThis).sort(),
  title: process.title,
  cwd: process.cwd(),
});
const before = state();
const kit = require(cli);
const after = state();
const changed = Object.keys(before).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
phase = "build";
stubbed = true;
const outcomes = corpus.map((object) => {
  try {
    kit.build(kit.readObject(object));
    return "taken";
  } catch (err) {
    return String(err && err.message);
  }
});
phase = "done";
writeSync(1, JSON.stringify({ changed, seen, outcomes }) + "\\n");
exit.call(process, 0);
`;

test("the main script, loaded not as main, changes nothing in the process, and build() does no I/O, requires nothing and reads no environment", () => {
  const taken = [
    S("https://acme.com"),
    S("https://acme.com/de/", { pages: 3, page: ["/pricing", "#/plants", "https://www.acme.com/a", "about"], sizes: "desktop, Mobile ,full", theme: "both", lang: "pt-BR", hide: [".promo", "#cookie > .bar"], timeout: 120, json: true, "no-clean": true, "reduced-motion": true, pwa: true }),
    S("https://localhost:3000/#/app", { sizes: "1280X720@2x,iphone@3" }),
    D("https://acme.com", { pages: 2, page: ["/pricing"], zoom: 2, background: "#000, rgb(1, 2, 3), navy", fps: 30, theme: "dark", lang: "de", hide: [".a"], timeout: 300, json: true, "no-zoom": false, "no-frame": true, "no-gif": true, "no-clean": true, "reduced-motion": true }),
    D("https://acme.com", { steps: "steps.yaml" }),
    { command: "demo", steps: "steps.yaml", out: OUT },
    D("https://acme.com", { background: "backdrop.png" }),
    { "pwa-check": "https://acme.com/manifest.json", timeout: 60, json: true },
    { "pwa-check": "manifest.json" },
  ];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "easyscreenshotkit-build-"));
  try {
    const harness = path.join(root, "harness.js");
    const corpus = path.join(root, "corpus.json");
    fs.writeFileSync(harness, HARNESS);
    fs.writeFileSync(corpus, JSON.stringify([...taken, ...CASES.map(([, object]) => object)]));
    const run = spawnSync(process.execPath, [harness, CLI, corpus], { encoding: "utf8", timeout: 60_000 });
    assert.equal(run.status, 0, run.stderr);
    const { changed, seen, outcomes } = JSON.parse(run.stdout);
    assert.deepEqual(changed, [], "the load changed the process");
    assert.deepEqual(seen, [], "the load or build() used the system");
    assert.deepEqual(outcomes, [...taken.map(() => "taken"), ...CASES.map(([, , words]) => words)]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The folder a run saves in holds no name longer than a disk takes (see
// namesOf() in lib/options.js): build() refuses one given by --out, and the
// folder by default, named after the address's host as the kit names it,
// where the host makes it too long, before any work, in the kit's words and
// with exit code 1, by the parameters, a --params-once file left as it was,
// and by flags; a name of 255 bytes is taken, and a host's "www." counts
// for nothing, as the folder leaves it out. Until now each failed as the
// folder was made, in Node's words with the whole path ("ENAMETOOLONG:
// name too long, mkdir '...'"), the file gone by then. One named after a
// demo steps file's host, which build() does not read, is told of in the
// kit's words as the folder is made (see REFUSED in lib/outdir.js).
test("a folder whose name no disk takes, given by --out or named after a long host, is refused before any work in the kit's words, and a name of 255 bytes is taken", (t) => {
  const { cut } = require("../skills/easyscreenshotkit/scripts/lib/params");
  // A host of n characters, in labels of at most 51.
  const host = (n) => {
    const labels = [];
    let left = n;
    for (; left > 51; left -= 51) labels.push("a".repeat(50));
    labels.push("b".repeat(left));
    return labels.join(".");
  };
  const unit = process.platform === "win32" ? "characters" : "bytes";
  const byDefault = (kind, name) => `The ${kind} folder by default, ${cut(name)}, would have a name of ${name.length} ${unit}, longer than the 255 a disk takes in one name: give a folder with --out`;
  const longOut = (out, size) => `--out holds a name of ${size} ${unit}, longer than the 255 a disk takes in one name: ${cut(out)}`;
  const taken = (object) => build(readObject(object));
  const refused = (object, words) => assert.throws(() => taken(object), (err) => err.message === words && err.exitCode === 1, words.slice(0, 60));
  // The screenshots' folder, easyscreenshotkit-<site>: 255 bytes at a host
  // of 237 characters; a demo's, easyscreenshotkit-demo-<site>, at 232.
  taken({ url: `https://${host(237)}/` });
  taken({ url: `https://www.${host(237)}/` });
  refused({ url: `https://${host(238)}/` }, byDefault("screenshots'", `easyscreenshotkit-${host(238)}`));
  refused({ url: `https://www.${host(238)}/` }, byDefault("screenshots'", `easyscreenshotkit-${host(238)}`));
  taken({ command: "demo", url: `https://${host(232)}/` });
  refused({ command: "demo", url: `https://${host(233)}/` }, byDefault("demo's", `easyscreenshotkit-demo-${host(233)}`));
  // Given a folder, the host's name is no folder's.
  taken({ url: `https://${host(253)}/`, out: OUT });
  // --out: each name in its path, 255 bytes at most.
  const out = (name) => path.join(OUT, name);
  taken({ url: "https://acme.com", out: out("n".repeat(255)) });
  refused({ url: "https://acme.com", out: out("n".repeat(256)) }, longOut(out("n".repeat(256)), 256));
  refused({ command: "demo", url: "https://acme.com", out: path.join(out("n".repeat(300)), "x") }, longOut(path.join(out("n".repeat(300)), "x"), 300));
  if (process.platform !== "win32") {
    taken({ url: "https://acme.com", out: out("é".repeat(127)) });
    refused({ url: "https://acme.com", out: out("é".repeat(128)) }, longOut(out("é".repeat(128)), 256));
  }
  // Through the kit: the parameters, with --params-once, and flags.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "easyscreenshotkit-names-"));
  try {
    const run = (argv, input) => spawnSync(process.execPath, [CLI, ...argv], { cwd: root, input, encoding: "utf8", timeout: 60_000 });
    const words = byDefault("screenshots'", `easyscreenshotkit-${host(238)}`);
    const file = path.join(root, "job.json");
    fs.writeFileSync(file, JSON.stringify({ url: `https://${host(238)}/` }));
    const once = run(["--params-once", file]);
    assert.deepEqual([once.status, once.stderr, fs.existsSync(file)], [1, `easyscreenshotkit: ${words}, and ${file} was left as it was\n`, true]);
    const flags = run([`https://${host(238)}/`]);
    assert.deepEqual([flags.status, flags.stderr], [1, `easyscreenshotkit: ${words}\n`]);
    const given = run(["demo", "https://acme.com", "--out", out("n".repeat(256))]);
    assert.deepEqual([given.status, given.stderr], [1, `easyscreenshotkit demo: ${longOut(out("n".repeat(256)), 256)}\n`]);
    assert.deepEqual(fs.readdirSync(root), ["job.json"]);
    // A demo steps file's host: the folder is refused as it is made.
    if (!findFfmpeg()) return t.diagnostic("no ffmpeg installed: no demo starts");
    const steps = path.join(root, "steps.yaml");
    fs.writeFileSync(steps, `url: https://${host(233)}/\nsteps:\n  - visit: /\n`);
    const fromSteps = run(["demo", "--steps", steps]);
    assert.deepEqual([fromSteps.status, fromSteps.stderr], [1, `easyscreenshotkit demo: easyscreenshotkit-demo-${host(233)} cannot be made: its path, or a name in it, is longer than its disk takes. Pick another folder with --out.\n`]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
