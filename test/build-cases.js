"use strict";

// The calls build.test.js and pure.test.js judge with the kit's own
// readObject() and build(), as makersmcp and MakersMCP-Api judge a call
// before any job: calls build() takes, the values it refuses before any
// work from the values alone, and the folders a run's name makes.

const os = require("node:os");
const path = require("node:path");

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
  ["an unknown size", S("https://example.com", { sizes: "tablet" }), "Unknown size: tablet. Use desktop, mobile, iphone, iphone-medium, duo-outer, duo-inner, ipad, mac, chrome, full, mobile-full or WxH, each with an optional @scale"],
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

// Calls build() takes, of every member of the three commands.
const TAKEN = [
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

// A host of n characters, in labels of at most 51.
const host = (n) => {
  const labels = [];
  let left = n;
  for (; left > 51; left -= 51) labels.push("a".repeat(50));
  labels.push("b".repeat(left));
  return labels.join(".");
};

// Calls of the folder a run saves in, named after the host or given by
// --out, at the edge of the 255 bytes a disk takes in one name: taken at
// 255, refused at 256 (see namesOf() in lib/options.js).
const NAMES = [
  { url: `https://${host(237)}/` },
  { url: `https://www.${host(237)}/` },
  { url: `https://${host(238)}/` },
  { command: "demo", url: `https://${host(232)}/` },
  { command: "demo", url: `https://${host(233)}/` },
  { url: "https://acme.com", out: path.join(OUT, "n".repeat(255)) },
  { url: "https://acme.com", out: path.join(OUT, "n".repeat(256)) },
  { url: "https://acme.com", out: path.join(OUT, "é".repeat(128)) },
];

// A whole path of exactly n bytes from base, a whole path, in names of 255
// bytes at most made of fill, a letter of one, two or four bytes (a, é or
// 🙂), with ASCII letters where the bytes left take no whole one, and last,
// a name that ends it, where given. n is past base by 400 bytes or more.
function exact(base, n, fill = "a", last = "") {
  const size = Buffer.byteLength(fill);
  const word = (bytes) => fill.repeat(Math.floor(bytes / size)) + "a".repeat(bytes % size);
  const tail = last ? `/${last}` : "";
  let at = base;
  let left = n - Buffer.byteLength(at) - Buffer.byteLength(tail);
  for (; left > 400; left -= 201) at += `/${word(200)}`;
  if (left > 256) {
    const first = Math.floor(left / 2);
    at += `/${word(first - 1)}`;
    left -= first;
  }
  return `${at}/${word(left - 1)}${tail}`;
}

// Calls at the edges of the bounds of the paths a run takes, as whole
// paths, which build() judges (see pathsOf() in lib/options.js): the folder
// a run saves in, taken at 3916 bytes for the screenshots and 4031 for a
// demo and refused a byte past, and a demo's steps file and background
// picture and the manifest file of --pwa-check, taken at 4095 and refused
// at 4096, each in letters of two bytes and of four; and a relative path,
// which build() leaves to the run, as it reads no folder.
const PATHS = [
  ...[3916, 3917].flatMap((n) => ["é", "🙂"].map((fill) => S("https://acme.com", { out: exact(OUT, n, fill) }))),
  ...[4031, 4032].flatMap((n) => ["é", "🙂"].map((fill) => D("https://acme.com", { out: exact(OUT, n, fill) }))),
  ...[4095, 4096].flatMap((n) => [
    D("https://acme.com", { steps: exact(OUT, n, "é", "steps.yaml") }),
    D("https://acme.com", { background: exact(OUT, n, "🙂", "backdrop.png") }),
    { "pwa-check": exact(OUT, n, "é", "app.webmanifest") },
  ]),
  S("https://acme.com", { out: exact("folder", 4000, "é") }),
  D("https://acme.com", { steps: exact("steps", 4000, "🙂", "steps.yaml") }),
];

module.exports = { OUT, S, D, CASES, TAKEN, NAMES, PATHS, flagsOf, host, exact };
