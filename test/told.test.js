"use strict";

// An address with a user name and a password in it, as
// https://name:password@staging.acme.com: the kit reads the site with both,
// and tells the address without them in every file, name, line and refusal.
// The words first, with no browser, then whole runs in a real headless one
// (skipped when none is installed) of a site that answers nobody else, whose
// pages say their own address wherever a page can.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { withoutUser, unsigned, unsignedIn, line, told } = require("../skills/easyscreenshotkit/scripts/lib/signed");
const { readUrl } = require("../skills/easyscreenshotkit/scripts/lib/readurl");
const { withUserOf, asNamed, readAsPath } = require("../skills/easyscreenshotkit/scripts/lib/signedin");
const { shownAddress } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { homeOf, pathOf } = require("../skills/easyscreenshotkit/scripts/lib/pick");
const { takeShots, normalizeUrl, pagesAsked, slugOf } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { checkManifest, describeCheck } = require("../skills/easyscreenshotkit/scripts/lib/pwa");
const { makeDemo, summary, what } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { readArgv, readObject, build } = require("../skills/easyscreenshotkit/scripts/lib/options");
const { pngText } = require("../skills/easyscreenshotkit/scripts/lib/png");
const { findChrome } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { ffmpeg } = require("./demo-helpers");
const { serve, tempProblem, missingOnCi } = require("./helpers");
const { runCli, tempDir } = require("./shots-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || tempProblem();
const noDemo = noBrowser || (!ffmpeg && "no ffmpeg installed");
test.beforeEach(() => setTimeLimit(300_000));

// The user name ann and the password "s3 cr@t", as an address writes them.
const USER = "ann:s3%20cr%40t";
// Either of them, however it is written: with its space or its @ coded once
// and more, or as it is.
const TELLS = /\bann\b|2Fann|\bs3(?: |%)|cr(?:@|%(?:25)*40)t/i;

// A page that names itself, its heading, a section and a link by its own
// address with the two, as it is and percent coded. Its scripts read none of
// them from document.URL (see signin.js), so its server writes the address into
// it (self). The link's page has a sign-in's name in its path and is no page of
// a tour.
const selfNamed = (name, self) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title><link rel="manifest" href="/site.webmanifest"></head><body style="margin:0">
  <nav><a href="/features">Features</a> <a href="/pricing">Pricing</a></nav><h1>${name}</h1><input id="email" name="email"><h2 id="own"></h2><p>What Acme says on its page ${name}</p><div style="height:1700px"></div><h2 id="late"></h2><div style="height:900px"></div>
  <script>
    const self = ${JSON.stringify(self)};
    document.title = "${name} at " + self;
    document.querySelector("#own").textContent = "Copy " + self;
    document.querySelector("#late").textContent = self;
    const share = document.createElement("a");
    share.id = "share";
    share.href = "/share?u=" + encodeURIComponent(self);
    share.textContent = "Share " + self;
    document.querySelector("nav").append(" ", share);
  </script></body></html>`;

// A site behind Basic authentication. extra: other answers of its own, by
// their paths, each (res, host) => {}.
async function behindPassword(t, extra = {}) {
  const wanted = `Basic ${Buffer.from("ann:s3 cr@t").toString("base64")}`;
  const { server, origin } = await serve((req, res) => {
    const at = req.url.split("?")[0];
    if (req.headers.authorization !== wanted) return res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Acme"' }).end("Sign in");
    if (extra[at]) return extra[at](res, req.headers.host);
    if (at === "/site.webmanifest") {
      const src = `/shot.png?of=${encodeURIComponent(`http://${USER}@${req.headers.host}/`)}`;
      return res.writeHead(200, { "Content-Type": "application/manifest+json" }).end(JSON.stringify({ name: "Acme", screenshots: [{ src, sizes: "1x1", type: "image/png" }] }));
    }
    const name = { "/": "Home", "/features": "Features", "/pricing": "Pricing", "/share": "Share" }[at];
    if (!name) return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(selfNamed(name, `http://${USER}@${req.headers.host}${req.url}`));
  });
  const dir = tempDir();
  t.after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { origin, signed: origin.replace("//", `//${USER}@`), dir };
}

// robots.txt and a sitemap of that site, each read with the two (see
// signedFor() in pick.js).
const behindIndex = {
  "/robots.txt": (res, host) => res.end(`User-agent: *\nDisallow: /none\nSitemap: http://${host}/sitemap.xml\nSitemap: http://${USER}@10.0.0.1/map.xml\nSitemap: http://${host}/moved.xml\n`),
  "/sitemap.xml": (res, host) => res.end(`<urlset><url><loc>http://${host}/pricing</loc></url></urlset>`),
  "/moved.xml": (res) => res.writeHead(302, { Location: `http://${USER}@10.0.0.1/moved` }).end(),
};
const INDEX_NOTES = (origin) => [
  "The sitemap http://10.0.0.1/map.xml, which robots.txt names, was not read: it is not on the public internet, and not on the host and port given.",
  `The sitemap ${origin}/moved.xml, which robots.txt names, was not read: it leads to http://10.0.0.1/moved, which is not on the public internet, and not on the host and port given.`,
];

// Every name and every text a run left in a folder, a picture's own among
// them.
function written(dir) {
  const all = {};
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const name = path.relative(dir, file);
    all[name] = `${name}\n${/\.png$/.test(name) ? JSON.stringify(pngText(fs.readFileSync(file))) : /\.(mp4|gif)$/.test(name) ? "" : fs.readFileSync(file, "utf8")}`;
  }
  return all;
}


test("an address is told without the user name and the password in it: as an address, in a line of the kit's own, where it was refused as it was written, and in what the kit read of the page, whose own words stay as they are but for the ones given", () => {
  for (const [given, gives] of [
    ["https://ann:s3cret@acme.example/a?b=c@d#e@f", "https://acme.example/a?b=c@d#e@f"],
    ["http://ann@127.0.0.1:8080", "http://127.0.0.1:8080/"],
    ["https://:s3cret@acme.example/", "https://acme.example/"],
    // An address with none stays as it is written.
    ["https://acme.example", "https://acme.example"],
    ["https://cdn.example/logo@2x.png", "https://cdn.example/logo@2x.png"],
    ["mailto:ann@acme.example", "mailto:ann@acme.example"],
    ["", ""],
  ]) assert.equal(withoutUser(given), gives, given);
  assert.equal(line("http://ann:s3cret@acme.example/a led to https://b@c@other.example/, which answered 404: write to ann@acme.example"), "http://acme.example/a led to https://other.example/, which answered 404: write to ann@acme.example");
  for (const [given, gives] of [
    ["https://ann:s3/cret@acme.example/x", "https://...@acme.example/x"],
    ["https:\\\\ann:s3cret@acme.example", "https:\\\\...@acme.example"],
    ["ann:s3cret@acme.example:x", "...@acme.example:x"],
    ["not an address", "not an address"],
    // The name before the @ of these is the address's own, and no one signs in with it.
    ["mailto:ann@acme.example", "mailto:ann@acme.example"],
  ]) assert.equal(unsigned(given), gives, given);
  for (const [given, gives] of [
    ["--url=https://ann:s3/cret@acme.example", "--url=https://...@acme.example"],
    ["--icon@2x", "--icon@2x"],
    ["ann@acme.example:/x", "ann@acme.example:/x"],
  ]) assert.equal(unsignedIn(given), gives, given);
  // One address in another, as it is and percent coded, once and more.
  const signed = "https://ann:s3%20cr%40t@acme.example/a";
  const bare = "https://acme.example/a";
  const code = (text, times) => (times ? code(encodeURIComponent(text), times - 1) : text);
  for (const times of [0, 1, 2, 3, 4]) {
    for (const before of ["https://img.example/make?u=", "it led to ", "/login?to=a%3D"]) {
      assert.equal(line(before + code(signed, times)), before + code(bare, times), `${before}${times}`);
      assert.equal(told({ words: before + code(signed, times) }, signed).words, before + code(bare, times), `${before}${times}`);
    }
    assert.equal(withoutUser(`https://bob:pw@img.example/make?u=${code(signed, times)}`), `https://img.example/make?u=${code(bare, times)}`);
  }
  assert.equal(line("https%3A//ann%3As3cret%40acme.example/a"), "https%3A//acme.example/a", "the slashes left as they are");
  assert.equal(line("https://acme.example/ tried to open ftp://ann:s3cret@acme.example/"), "https://acme.example/ tried to open ftp://acme.example/");
  // What only stands near an address is no part of it.
  for (const text of ["to=https%3A%2F%2Facme.example&mail=ann%40acme.example", "https%3A%2F%2Facme.example%2F%40ann", "https://acme.example/@ann", "Not a web address: https://...@acme.example/"]) assert.equal(line(text), text);
  // With no https: before the two, in the page's words, and never a mail address.
  assert.equal(told("//ann:s3%20cr%40t@acme.example, ann:s3 cr@t@acme.example or ann@acme.example", signed), "//acme.example, acme.example or ann@acme.example");
  assert.equal(told("//ann@acme.example or ann@acme.example", "https://ann@acme.example/"), "//acme.example or ann@acme.example");
  // Of the address asked for and of the one it led to.
  assert.equal(told("https://ann:a@a.example https://bob:b@b.example https://eve:e@e.example", "https://ann:a@a.example/", "https://bob:b@b.example/"), "https://a.example https://b.example https://eve:e@e.example");
  const page = {
    url: "https://ann:s3%20cr@acme.example/",
    links: [{ url: "https://bob@other.example/a", from: "footer" }],
    text: { title: "Run curl https://user:pass@api.example/", headings: ["At https://ann:s3%20cr@acme.example/x, or https://ann:s3 cr@acme.example"] },
    count: 3,
    none: null,
  };
  assert.deepEqual(told(page, "https://ann:s3%20cr@acme.example/pricing"), {
    url: "https://acme.example/",
    links: [{ url: "https://other.example/a", from: "footer" }],
    text: { title: "Run curl https://user:pass@api.example/", headings: ["At https://acme.example/x, or https://acme.example"] },
    count: 3,
    none: null,
  });
  // As deep as a page may be, and what it was given is left as it was.
  let deep = { url: "https://ann:s3cret@acme.example/", kids: [] };
  for (let i = 0; i < 20_000; i++) deep = { tag: "div", kids: [deep] };
  let at = told(deep, "https://ann:s3cret@acme.example/");
  while (at.kids.length) at = at.kids[0];
  assert.equal(at.url, "https://acme.example/");
  assert.equal(page.url, "https://ann:s3%20cr@acme.example/");
  assert.throws(() => normalizeUrl("https://ann:s3/cret@acme.example/"), { message: "Not a web address: https://...@acme.example/" });
  // One typed with a slash or its colon short is no page of a host named http.
  for (const [typed, quoted] of [["http:/ann:s3cret@acme.example/", "http:/...@acme.example/"], ["https:\\\\ann:s3cret@acme.example", "https:\\\\...@acme.example"], ["http//ann:s3cret@acme.example", "...@acme.example"], ["https/ann:s3cret@acme.example", "...@acme.example"], ["https:/acme.example", "https:/acme.example"]]) {
    assert.throws(() => normalizeUrl(typed), { message: `Not a web address: ${quoted}` });
  }
  for (const [typed, read] of [["http.example/a", "https://http.example/a"], ["https.example", "https://https.example/"], ["http://http/a", "http://http/a"]]) assert.equal(normalizeUrl(typed), read);
});

test("words a page's reader cut to a length ahead of an address's @ are told without the part of the user name and the password left at their end", () => {
  const given = `https://${USER}@acme.example/`;
  for (const [cut, tells] of [
    ["Share http://ann:s3%20c", "Share http://"],
    ["Share http://ann:s3 cr@t", "Share http://"],
    [`Share ${encodeURIComponent("http://ann:s3%20c")}`, "Share http%3A%2F%2F"],
    ["Share http://annex.example", "Share http://annex.example"],
    ["https://acme.example/%2Fann", "https://acme.example/%2Fann"],
    ["Ask ann", "Ask ann"],
  ]) assert.equal(told(cut, given), tells, cut);
  assert.equal(told("Share http://ann:s3%20c", "https://acme.example/"), "Share http://ann:s3%20c", "another's address is the page's to say");
});

test("an address inside another is told without its user name and password in a path, a page's name and what names an address by its first 200 characters, and the home page is opened with those of the address given", () => {
  const signed = `https://${USER}@staging.acme.example/`;
  const inPath = `https://acme.example/out/${encodeURIComponent(signed)}`;
  assert.equal(pathOf(inPath), "/out/https%3A%2F%2Fstaging.acme.example%2F");
  assert.equal(slugOf(inPath, "https://acme.example/"), slugOf(`https://acme.example/out/${encodeURIComponent("https://staging.acme.example/")}`, "https://acme.example/"));
  assert.doesNotMatch(slugOf(inPath, "https://acme.example/"), /ann|cr/);
  // The cut at 200 comes after the two are gone: before, it left a part of a long password.
  assert.equal(shownAddress(`https://ann:${"s3cret".repeat(60)}@acme.example/a`), "https://acme.example/a");
  assert.equal(homeOf(`https://${USER}@acme.example/tr/fiyatlar?a=b`), `https://${USER}@acme.example/tr/`);
  assert.equal(homeOf("https://acme.example/tr/fiyatlar"), "https://acme.example/tr/");
  // Those of the address given go to its own scheme, host and port, and to no address with its own.
  const given = "https://ann:pw@acme.example/a";
  for (const [url, opened] of [
    ["https://acme.example/b", "https://ann:pw@acme.example/b"],
    ["https://bob:x@acme.example/b", "https://bob:x@acme.example/b"],
    ["http://acme.example/b", "http://acme.example/b"],
    ["https://acme.example:8443/b", "https://acme.example:8443/b"],
    ["https://other.example/b", "https://other.example/b"],
  ]) assert.equal(withUserOf(new URL(url), "", given).href, opened, url);
});

test("a refusal names an address, an option or a value that holds one without the user name and the password, whole or cut", () => {
  const secret = `ann:${"s3cret".repeat(20)}`;
  const long = `https://${secret}@acme.example/${"a".repeat(9000)}`;
  for (const refused of [
    () => build(readArgv([`--url=https://${secret}@acme.example`])),
    () => build(readObject({ [`https://${secret}@acme.example`]: true })),
    () => build(readObject({ [`--https://${secret}@acme.example`]: true })),
    () => build(readObject({ url: [`https://${secret}@acme.example`] })),
    () => build(readObject({ url: "acme.com", pwa: `https://${secret}@acme.example` })),
    () => build(readObject({ url: "acme.com", lang: `https://${secret}@acme.example` })),
    () => build(readObject({ url: long })),
    () => build(readObject({ "pwa-check": long })),
    () => build(readObject({ url: "acme.com", page: [long] })),
    () => normalizeUrl(`https://${secret}@acme.example:99999/?to=${encodeURIComponent(`https://${secret}@acme.example`)}`),
    () => pagesAsked([`https://${secret}@acme.example/a`], "https://other.example/", "https://other.example/"),
  ]) assert.throws(refused, (err) => !/ann|s3cret/.test(err.message) && /acme\.example/.test(err.message), String(refused));
});

// A call the command refuses, by its words on stderr.
async function refusedBy(args) {
  const run = await runCli(args);
  assert.ok([1, 2].includes(run.status), run.stderr);
  assert.doesNotMatch(run.stdout + run.stderr, /\bann\b|s3cret/, args.join(" "));
  return run.stderr.split("\n")[0];
}

test("every refusal of a call is told without the user name and the password of an address in it: where a file's name or a selector is due, by the flags and by the parameters, whole or cut, and one typed with a slash or its colon short", { timeout: 120_000 }, async (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let count = 0;
  const params = (object) => {
    const file = path.join(dir, `params-${++count}.json`);
    fs.writeFileSync(file, JSON.stringify(object));
    return ["--params", file];
  };
  const at = "http://ann:s3cret@127.0.0.1:9";
  const slash = "http://ann:s3/s3cret@127.0.0.1:9";
  for (const [args, said] of [
    [["--params", `${at}/`], "Cannot read http://127.0.0.1:9/: no such file"],
    [["--params-once", `${at}/`], "Cannot read http://127.0.0.1:9/: no such file"],
    [[`--params-once=${slash}`], "Cannot read http://...@127.0.0.1:9: no such file"],
    [["--params", "http//ann:s3cret@127.0.0.1:9"], "Cannot read ...@127.0.0.1:9: no such file"],
    [["--params", "http://ann:a,s3cret x@127.0.0.1:9/"], "Cannot read http://127.0.0.1:9/: no such file"],
    [["--params-once", "ann:s3cret@127.0.0.1:9/"], "Cannot read ...@127.0.0.1:9/: no such file"],
    [["demo", "acme.com", "--steps", "http://ann:a,s3cret x@127.0.0.1:9/x"], "could not read http://127.0.0.1:9/x: no such file"],
    [["acme.com", "--hide", `a[href='${at}/'`], "--hide takes a CSS selector, and \"a[href='http://...@127.0.0.1:9/'\" is not one: it opens a [ and does not close it"],
    [params({ url: "acme.com", hide: [`a[href='${at}/'`] }), "--hide takes a CSS selector, and \"a[href='http://...@127.0.0.1:9/'\" is not one: it opens a [ and does not close it"],
    [["acme.com", "--hide", `a[href='http://ann:${"s3cret".repeat(20)}@acme.example/'`], "--hide takes a CSS selector, and \"a[href='http://...\" is not one: it opens a [ and does not close it"],
    [params({ url: "acme.com", pwa: `http://ann:${"s3cret".repeat(90)}@acme.example/` }), '--pwa takes true or false, not "http://...'],
    [["acme.com", "--out", `${at}/${"x".repeat(300)}`], "--out holds a name of 300 characters, longer than the 255 a disk takes in one name: http://..."],
    [["http:/ann:s3cret@127.0.0.1:9/"], "Not a web address: http:/...@127.0.0.1:9/"],
    [["--pwa-check", "http:/ann:s3cret@127.0.0.1:9/"], "Not a web address: http:/...@127.0.0.1:9/"],
    [["--pwa-check", "http:\\\\ann:s3cret@127.0.0.1:9/"], "Not a web address: http:\\\\...@127.0.0.1:9/"],
    [["--pwa-check", "http//ann:s3cret@127.0.0.1:9/"], "Not a web address: ...@127.0.0.1:9/"],
    [["demo", "http//ann:s3cret@127.0.0.1:9/"], "Not a web address: ...@127.0.0.1:9/"],
    [["demo", "acme.com", "--steps", "http:/ann:s3cret@127.0.0.1:9/x"], "could not read http:/...@127.0.0.1:9/x: no such file"],
  ]) assert.equal(await refusedBy(args), `easyscreenshotkit${args[0] === "demo" ? " demo" : ""}: ${said}`);
  // A path that starts as such an address stays the file it names.
  assert.match(await refusedBy(["--pwa-check", "http/manifest.json"]), /Could not read http\/manifest\.json: there is no such file/);
});

test("an address of --page or of a visit that cannot be read, or that was typed so that it reads as a path, is told as a refusal quotes it, in the words that refuse it and in the step's label, and any other as it was", () => {
  const site = "http://127.0.0.1:9/";
  for (const [written, quoted] of [
    ["http://ann:pw/s3cret@127.0.0.1:9/x", "http://...@127.0.0.1:9/x"],
    ["//ann:pw/s3cret@127.0.0.1:9/x", "...@127.0.0.1:9/x"],
    ["http:/ann:s3cret@127.0.0.1:9/x", "http:/...@127.0.0.1:9/x"],
    ["http//ann:s3cret@127.0.0.1:9/x", "...@127.0.0.1:9/x"],
    ["http/ann:s3cret@127.0.0.1:9/x", "...@127.0.0.1:9/x"],
    ["ann:s3cret@127.0.0.1:9/x", "...@127.0.0.1:9/x"],
  ]) {
    assert.throws(() => pagesAsked([written], site, site), { message: `--page ${quoted} is not a page of \`127.0.0.1\`` });
    assert.equal(what({ action: "visit", url: written }), `Open ${quoted}`);
  }
  // Read from a page that has a user name too.
  assert.throws(() => pagesAsked(["http:/ann:s3cret@127.0.0.1:9/x"], `http://${USER}@127.0.0.1:9/`, `http://${USER}@127.0.0.1:9/`), { message: "--page http:/...@127.0.0.1:9/x is not a page of `127.0.0.1`" });
  assert.equal(readAsPath("http:/ann:s3cret@acme.example/x", new URL("http:/ann:s3cret@acme.example/x", "https://acme.example/")), false, "read as the address it means");
  for (const [written, opened] of [["http/2", "http/2"], ["https/@acme/kit", "https/@acme/kit"], ["/@ann", "@ann"], ["http://127.0.0.1:9/@ann", "@ann"], ["http:/docs", "docs"]]) {
    assert.deepEqual(pagesAsked([written], site, site), [`${site}${opened}`]);
    assert.equal(asNamed(written), written);
  }
  assert.equal(what({ action: "visit", url: `http://${USER}@127.0.0.1:9/x` }), "Open http://127.0.0.1:9/x");
});

test("an address whose host is longer than any the kit opens is not read to be told, whatever stands before it, and one with a long password or a long path is", () => {
  const far = "\u4e00".repeat(2_001);
  for (const text of [`https://${far}.example/a`, `https:\\\\${far}`, `https://ann:s3cret@${far}.example/a`, far]) assert.equal(readUrl(text), null);
  assert.equal(readUrl(`https://ann:${"s".repeat(8_000)}@acme.example/`).password.length, 8_000);
  assert.equal(readUrl(`https://acme.example/${"a".repeat(8_000)}`).hostname, "acme.example");
});

test("a site behind a password is taken with the user name and the password of the address given, and no file, name or line of the run tells them, whatever its pages say of their own address", { skip: noBrowser, timeout: 200_000 }, async (t) => {
  // robots.txt and the sitemaps are read with the two as well, and their
  // notes say what was not read: a sitemap at an address the run does not
  // open, which names the two itself, and one that leads there.
  const { origin, signed, dir } = await behindPassword(t, behindIndex);
  const lines = [];
  const { manifest } = await takeShots(`${signed}/`, { dir: path.join(dir, "shots"), pages: 3, extra: ["/share"], sizes: "desktop", pwa: true, log: (said) => lines.push(said) });
  assert.deepEqual(manifest.notes.filter((note) => /^The sitemap /.test(note)), INDEX_NOTES(origin));
  // The pages behind it were read, each by its own words.
  assert.deepEqual(manifest.pages.map((page) => page.url).sort(), [`${origin}/`, `${origin}/pricing`, `${origin}/share`]);
  const home = manifest.pages.find((page) => page.kind === "home");
  assert.equal(home.title, `Home at ${origin}/`);
  assert.equal(home.shots[0].headings.find((heading) => heading.level === 2).text, `Copy ${origin}/`);
  assert.equal(manifest.url, `${origin}/`);
  assert.equal(manifest.pwa.site.manifest, `${origin}/site.webmanifest`);
  const texts = written(path.join(dir, "shots"));
  assert.ok(Object.keys(texts).length >= 9, Object.keys(texts).join(" "));
  for (const [name, text] of Object.entries(texts)) assert.doesNotMatch(text, TELLS, name);
  assert.ok(texts["01-home-desktop.png"].includes(`"Source":"${origin}/"`), texts["01-home-desktop.png"]);
  assert.ok(lines.includes(`Opening ${origin}/`), lines.join("\n"));
  assert.doesNotMatch(lines.join("\n"), TELLS);
});

test("the command line tells no user name and no password on stdout or stderr: in the summary, with JSON asked for, in the check of a manifest and in the words of a run that fails", { skip: noBrowser, timeout: 200_000 }, async (t) => {
  const { origin, signed, dir } = await behindPassword(t, {
    "/moved": (res, host) => res.writeHead(302, { Location: `http://bob:pw@${host}/gone` }).end(),
    "/words": (res) => res.writeHead(200, { "Content-Type": "text/html" }).end("<h1>No manifest</h1>"),
  });
  const run = async (args, status) => {
    const said = await runCli(args);
    assert.equal(said.status, status, said.stderr);
    assert.doesNotMatch(said.stdout + said.stderr, TELLS, args.join(" "));
    assert.doesNotMatch(said.stdout + said.stderr, /bob|pw@/, args.join(" "));
    return said;
  };
  const taken = await run([`${signed}/pricing`, "--pages", "1", "--sizes", "desktop", "--pwa", "--out", path.join(dir, "one")], 0);
  assert.match(taken.stderr, new RegExp(`^Opening ${origin}/pricing$`, "m"));
  assert.match(taken.stdout, new RegExp(`The site's manifest, ${origin}/site.webmanifest, lists 1 screenshot already`));
  const json = await run([`${signed}/pricing`, "--pages", "1", "--sizes", "desktop", "--json", "--out", path.join(dir, "two")], 0);
  assert.equal(JSON.parse(json.stdout).url, `${origin}/pricing`);
  const check = await run(["--pwa-check", `${signed}/`], 1);
  assert.ok(check.stdout.startsWith(`Checked ${origin}/site.webmanifest, the manifest of ${origin}/\n`), check.stdout);
  // The src is whole, so nothing says it was cut.
  assert.ok(check.stdout.includes(`(/shot.png?of=${encodeURIComponent(`${origin}/`)}): could not be loaded`), check.stdout);
  await run(["--pwa-check", `${signed}/words`], 1);
  await run(["--pwa-check", `${signed}/nowhere.json`, "--json"], 1);
  const gone = await run([`${signed}/moved`, "--pages", "1", "--out", path.join(dir, "three")], 1);
  assert.match(gone.stderr, new RegExp(`${origin}/`));
});

test("the check of a manifest names each address of its report without a user name and a password, and an error too", async (t) => {
  const { origin, signed } = await behindPassword(t);
  const report = await checkManifest({ url: `${signed}/` });
  assert.equal(report.page, `${origin}/`);
  assert.equal(report.screenshots[0].error, "answered 404", "read with both");
  assert.doesNotMatch(JSON.stringify(report) + describeCheck(report), TELLS);
  await assert.rejects(checkManifest({ url: `${signed}/nowhere` }), (err) => !TELLS.test(err.message + err.stack) && err.message.includes(`${origin}/nowhere`));
});

test("a tour of a site behind a password tells neither in its files, and is recorded again from its demo.yaml with the address given beside it", { skip: noDemo, timeout: 280_000 }, async (t) => {
  const { origin, signed, dir } = await behindPassword(t, behindIndex);
  const lines = [];
  const at = path.join(dir, "tour");
  const made = await makeDemo(`${signed}/`, { dir: at, pages: 1, extra: ["/share"], gif: false, log: (said) => lines.push(said) });
  assert.equal(made.manifest.url, `${origin}/`);
  assert.deepEqual(made.manifest.pages.map((page) => page.title), [`Home at ${origin}/`, `Share at ${origin}/share?u=${encodeURIComponent(`${origin}/`)}`]);
  const texts = written(at);
  for (const [name, text] of Object.entries({ ...texts, lines: lines.join("\n") })) assert.doesNotMatch(text, TELLS, name);
  assert.ok(texts["poster.png"].includes(`"Source":"${origin}/"`), texts["poster.png"]);
  const words = summary(made);
  assert.doesNotMatch(words, TELLS);
  assert.match(words, /and the address you gave this demo as "url"$/m, "as the file no longer holds the two");
  // The link's own words and its href hold the address, so its click is
  // written by the path, which finds it on the page.
  assert.match(texts["demo.yaml"], /- click: "a\[href\*=\\"\/share\\"\]"/);
  // Its moves from page to page alone, which are what the two are needed for.
  const moves = path.join(dir, "moves.yaml");
  fs.writeFileSync(moves, texts["demo.yaml"].split("\n").slice(1).filter((said) => !/^ {2}- (wait|scroll):|^ {4}label:/.test(said)).join("\n"));
  const again = await makeDemo(`${signed}/`, { dir: at, steps: moves, gif: false });
  assert.deepEqual(again.manifest.pages.map((page) => page.title), made.manifest.pages.map((page) => page.title));
});

test("what a step types is typed and told as it is written, an address with a user name and a password too, and the step that visits one opens it with both and is told without", { skip: noDemo, timeout: 200_000 }, async (t) => {
  const { origin, signed, dir } = await behindPassword(t);
  const steps = path.join(dir, "steps.yaml");
  const typed = `${signed}/x`;
  fs.writeFileSync(steps, `url: ${JSON.stringify(`${signed}/`)}\nsteps:\n  - visit: ${JSON.stringify(`${signed}/pricing`)}\n  - type: { into: "#email", text: ${JSON.stringify(typed)} }\n  - visit: ${JSON.stringify(`${origin}/features`)}\n`);
  // A steps file's own address on this machine is refused with the file's words for it, without the two.
  await assert.rejects(makeDemo("", { dir: path.join(dir, "none"), steps, gif: false }), (err) => !TELLS.test(err.message) && err.message.includes(`Could not open ${origin}/: it comes from the steps file alone`));
  const lines = [];
  const { manifest } = await makeDemo(`${signed}/`, { dir: path.join(dir, "demo"), steps, gif: false, log: (said) => lines.push(said) });
  const [visit, type, last] = manifest.steps;
  assert.equal(visit.label, `Open ${origin}/pricing`);
  assert.equal(type.text, typed);
  assert.match(type.label, /^Type "http:\/\/ann:s3%20/);
  assert.ok(lines.includes(`02 ${type.label}`), lines.join("\n"));
  assert.equal(last.page, `${origin}/features`);
  assert.equal(manifest.pages.at(-1).title, `Features at ${origin}/features`, "opened with the two of the address given");
  const rest = { ...manifest, steps: [visit, last] };
  assert.doesNotMatch(JSON.stringify(rest), TELLS);
  assert.doesNotMatch(lines.filter((said) => said !== `02 ${type.label}`).join("\n"), TELLS);
});

test("a visit whose address cannot be read, or was typed so that it reads as a path, ends the demo with neither the user name nor the password in a line", { skip: noDemo, timeout: 200_000 }, async (t) => {
  const { origin, signed, dir } = await behindPassword(t);
  const host = origin.slice("http://".length);
  for (const [written, quoted] of [[`http://ann:pw/s3 cr@${host}/x`, `http://...@${host}/x`], [`http:/ann:s3 cr@${host}/x`, `http:/...@${host}/x`]]) {
    const steps = path.join(dir, "steps.yaml");
    fs.writeFileSync(steps, `steps:\n  - visit: ${JSON.stringify(written)}\n`);
    const lines = [];
    await assert.rejects(makeDemo(`${signed}/`, { dir: path.join(dir, "demo"), steps, gif: false, log: (said) => lines.push(said) }), { message: `step 1 (visit): Not a web address: ${quoted}` });
    assert.ok(lines.includes(`01 Open ${quoted}`), lines.join("\n"));
    assert.doesNotMatch(lines.join("\n"), TELLS);
  }
});

test("the user name and the password of an address that only a steps file gives, as its own or in a step, are told nowhere where another address hands them on", { skip: noDemo, timeout: 200_000 }, async (t) => {
  const { server, origin } = await serve((req, res) => res.writeHead(404, { "Content-Type": "text/html" }).end("<!doctype html><title>Not here</title>"));
  const dir = tempDir();
  t.after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  // Letters that end a user's part in an address that stands in another one.
  const signed = origin.replace("//", "//ann+x:p,w;a&b+c@");
  const handed = `  - visit: ${JSON.stringify(`${origin}/about/${signed}/`)}\n`;
  const steps = path.join(dir, "steps.yaml");
  for (const [where, written] of [["its own", `url: ${JSON.stringify(`${signed}/`)}\nsteps:\n${handed}`], ["in a step", `steps:\n${handed}  - visit: ${JSON.stringify(`${signed}/`)}\n`]]) {
    fs.writeFileSync(steps, written);
    const lines = [];
    await assert.rejects(makeDemo(`${origin}/`, { dir: path.join(dir, "demo"), steps, gif: false, log: (said) => lines.push(said) }), (err) => {
      lines.push(err.message);
      return err.message.includes("answered 404");
    });
    assert.ok(lines.join("\n").includes(`${origin}/about/${origin}/`), lines.join("\n"));
    assert.doesNotMatch(lines.join("\n"), /ann|p,w|b\+c/, where);
  }
});

test("an address that shares another one stays as it was given in manifest.json, steps.json and demo.yaml, whose tour opens that very address again, and a user name and a password with letters that end one there are told nowhere, however the page hands them on", { skip: noDemo, timeout: 280_000 }, async (t) => {
  const shared = "/share?text=https%3A%2F%2Facme.com%20by%20%40acme&via=@acme";
  const wanted = `Basic ${Buffer.from("ann+x:p,w;a&b+c").toString("base64")}`;
  const asked = [];
  const { server, origin } = await serve((req, res) => {
    if (req.headers.authorization !== wanted) return res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Acme"' }).end("Sign in");
    asked.push(req.url);
    res.writeHead(req.url === "/lost.css" ? 404 : 200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><head><title>Share</title></head><body><h1>Shares</h1><p>Words of the page.</p>
      <script>
        const form = new URLSearchParams({ of: ${JSON.stringify(`http://ann+x:p,w;a&b+c@${req.headers.host}${req.url}`)} }).toString();
        document.title = "Share at " + form;
        document.body.append(Object.assign(document.createElement("img"), { src: "http://10.0.0.1/a.png?" + form }));
      </script></body></html>`);
  });
  const dir = tempDir();
  t.after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const signed = origin.replace("//", "//ann+x:p,w;a&b+c@");
  const holds = /ann(?:\+|%|-x)|p(?:,|%(?:25)*2C|-)w|b(?:\+|%(?:25)*2B)c/i;
  const lines = [];
  const log = (said) => lines.push(said);
  const handed = `/about/${encodeURIComponent(`${signed}/`)}`;
  const { manifest } = await takeShots(`${signed}${shared}`, { dir: path.join(dir, "shots"), pages: 1, extra: [handed], sizes: "desktop", log });
  assert.ok(asked.includes(handed), "opened with the two in it");
  assert.ok(manifest.pages.some((page) => page.url === `${origin}${shared}`), JSON.stringify(manifest.pages.map((page) => page.url)));
  assert.ok(manifest.pages.some((page) => page.url === `${origin}/about/${encodeURIComponent(`${origin}/`)}` && page.slug.startsWith("about-http-127-0-0-1")), JSON.stringify(manifest.pages.map((page) => page.url)));
  assert.equal(manifest.url, `${origin}${shared}`);
  const at = path.join(dir, "tour");
  await makeDemo(`${signed}${shared}`, { dir: at, pages: 1, gif: false, log });
  for (const folder of ["shots", "tour"]) for (const [name, text] of Object.entries(written(path.join(dir, folder)))) assert.doesNotMatch(text, holds, name);
  assert.doesNotMatch(lines.join("\n"), holds);
  const tour = fs.readFileSync(path.join(at, "demo.yaml"), "utf8");
  assert.ok(tour.includes(`- visit: "${origin}${shared}"`), tour);
  const steps = path.join(dir, "again.yaml");
  fs.writeFileSync(steps, tour);
  asked.length = 0;
  const again = await makeDemo(`${signed}${shared}`, { dir: at, steps, gif: false });
  assert.ok(asked.includes(shared), asked.join("\n"));
  assert.ok(again.manifest.steps.some((step) => step.action === "visit" && step.url === `${origin}${shared}`), JSON.stringify(again.manifest.steps));
});
