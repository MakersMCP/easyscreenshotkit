#!/usr/bin/env node
"use strict";

const fs = require("fs");
const { takeShots, normalizeUrl, schemeHint, parseSizes, pagesAsked } = require("./lib/shots");
const { pathOf, readable, printable, oneLine, printed, jsonText, lineOf, homeOf, fromStart, shownPath } = require("./lib/pick");
const { stopOnSignals } = require("./lib/outdir");
const { checkManifest, describeCheck } = require("./lib/pwa");
const { makeDemo, summary: demoSummary, USAGE: DEMO_USAGE } = require("./lib/demo");
const { backdropOf, PICTURE_FILE } = require("./lib/compose");
const { refusalsProblem, stopLookups, throughNoProxy } = require("./lib/address");
const { readArgv, readObject, build, VALUED, EXAMPLES } = require("./lib/options");
const version = require("./lib/version");

const USAGE = `Usage: easyscreenshotkit <url> [options]
       easyscreenshotkit --pwa-check <manifest>
       easyscreenshotkit demo <url> [options]
       easyscreenshotkit --params - | --params-once <file> | --params <file>

Opens a website the way a browser draws it, picks the pages worth showing
(home, pricing, features and the like), hides cookie banners, chat bubbles
and other floating boxes, and saves desktop, phone and whole-page
screenshots in one folder. manifest.json is for tools, SCREENSHOTS.md for
people and coding agents, sheet.png shows every page on one picture.

Options:
  --out <dir>       where to save (default: ./easyscreenshotkit-<host>, each
                    character of the host but a to z, 0 to 9, a dot and a
                    hyphen as a hyphen)
  --pages <n>       how many pages, the home page included (default: 5, at
                    most 12); each --page is taken even past it
  --page <path>     take this page too, e.g. --page /pricing, or a view of an
                    app such as '/app/#/plants' (repeat for more)
  --sizes <list>    desktop, mobile, iphone, full, mobile-full or WxH, each with
                    an optional @scale (default: desktop,mobile,full)
  --theme <name>    light, dark or both (default: light)
  --lang <code>     the site's version in this language, when it has one
  --hide <css>      hide one more element (repeat for more)
  --reduced-motion  ask the site for its reduced-motion version
  --no-clean        take the pages as they come, banners and bubbles included;
                    --hide still hides what it names
  --pwa             also save screenshots for a web app manifest, in pwa/
  --pwa-check <m>   check the screenshots of a web app manifest instead: give
                    the manifest's file or address, or the site's address
  --json            print manifest.json instead of a summary
  --timeout <s>     give up after this many seconds (default: 300)
  -h, --help        show this help
  -v, --version     show the version

The options can come as one JSON object instead, alone on the command
line, as a program or an assistant gives them: --params - reads it from
stdin, --params-once <file> from a file it removes once it has taken the
parameters, before any other work, and --params <file> from a file it
keeps. Its members are url, the address, command, demo for a demo, and
each option by its flag's name without the two dashes, a switch as true:
{"url": "acme.com", "pages": 3, "page": ["/pricing"], "no-clean": true}.
A number comes as a number or a text, --page and --hide as a list or one
text, and --sizes as a list or a comma text. A file it refuses, or whose
parameters it refuses, is left as it was, and the refusal says so. A
value of --pwa-check without a scheme, which names a file where one of
that name is there, is judged once the file has gone.

Sizes: desktop is 1600x900 at 2x, mobile 360x640 at 3x (1080x1920), iphone
440x956 at 3x (1320x2868), full the whole page at 1x, mobile-full the whole
phone page at 2x. 1270x760@2 is a Product Hunt gallery image.

--hide takes a CSS selector, as .cookie-bar or '#chat, .promo', which is a
rule of its own on the page: one that holds a comment or a control
character, as a line break or a tab, or {, }, ; or @ outside its quotes,
that leaves a quote, a bracket or a parenthesis open or closes one it did
not open, or that ends in a backslash, is refused before any work, and one
the browser does not read as a selector hides nothing, with a note.

A #route (#/ or #!) in the address or in --page is kept: the page opens on
that view, waits in each window until the view's data has come and it shows
no loading sign, 10 s at most in the first and 2 s in the others when it
was not ready by then (a note says so when it was not, and --pwa leaves
that window's capture out; a view that looks drawn with a request still
open, as a long poll keeps one, is kept, with a note), and is named after
it, 02-app-plants-desktop.png for /app/#/plants. A --page that is only a
route, such as '#/plants', is that view of the address given, with its
query, and a --page with a query and a route keeps both. Any other
fragment, such as #pricing or #inbox, is left out, with a note. The tour
follows paths only: the #route links on the home page, the address given
and each --page, and the #routes in the site's sitemap, are listed with the
pages it left out. An address that answers with a file to download is
refused and named in the report, and the browser saves nothing; so is a
page that sends the browser to a file before anything of it is drawn. One
drawn before it does, as a page that thanks for a download, is taken as
it is drawn, with a note.

An address written without a scheme, as acme.com or localhost:3000, is
read as https://: give a site that serves plain http, as one you run on
your machine often does, with http://, as http://localhost:3000.

From the address given the run opens web addresses on the public internet
only, on port 80 or 443 unless they are on the scheme, host and port given
or at https on the host and port of an http address given, and that host and
port when the address given is on this machine or its network, as a site you
run there is, with https on 443 of a name under a domain of the internet, as
intranet.acme.com, or a public IPv4 address given by http on port 80. On the
port given, localhost, 127.0.0.1 and [::1] are the host given when it is one
of them, where they reach an address of it: from localhost the other two,
and from 127.0.0.1 or [::1] localhost. Any other name is another host, a
name under localhost too, though it leads to the same address. Away from
that host and port, a page, a redirect or a sitemap at localhost, 127.0.0.1,
a private network or another address of that kind, or at an address of this
machine's own on the public internet, as its system lists them, is not
opened, and the report names it with the reason, and neither is a frame or a
window a page opens there, nor one on another port of a host on the public
internet, nor a host whose name does not resolve here or gives no answer in
10 s; an address given on such a host stops the run. A host whose name
answers both with an address on the public internet and with one the run
does not open away from the address given is not opened wherever the run
meets it, the address given included, which stops the run, with "on a host
whose name answers with an address on the public internet, <address>, and
with one ...": to take such a site, have the machine answer its name with
the address you mean alone, as a line in its hosts file does.
A page that moves on to one before it has loaded is refused as a redirect
there is. --pwa and --pwa-check read a manifest and its screenshots by the
same rule, and from a manifest file no screenshot at such an address or on
another port than 80 and 443. Nothing on update.googleapis.com, where
Chrome's own reports go, is opened: the browser sends that host past the
proxy, and its own lookup finds no name for it. The browser reaches the
network only through a proxy the run starts for it on 127.0.0.1, which holds
every other request it makes to the same rule, a page's pictures, styles,
scripts and data included, as its own DNS over HTTPS is off, or, where a
Chrome policy turns it on, ends inside the browser, and connects to an
address the run's own lookup gave a host's name and the rule judged. The run
keeps the answers of the last 10,000 names it looked up, and one asked again
past them is judged by the answer it then gets. On a site you run on your
machine, what a page takes from another port of it is not fetched, and the
page's notes say so. A user who may not connect to
127.0.0.1, and a browser that sends its requests past the proxy as the run
checks it, or that on Linux runs without the run's switches that keep it to
the proxy or with its own after them, stop the run before it opens the site.

MAKERSMCP_REFUSE_ADDRESSES, a comma list of IP addresses and CIDR ranges,
names addresses the machine refuses besides, as a service that runs the
kit for others names its own: no page is opened, no file read and no
request of the browser's sent at one as the run looks a name up, the
address given included, which then stops the run, nor at 0.0.0.0 or ::,
which a connection takes to the 127.0.0.1 or ::1 it names. Empty or unset,
it refuses nothing more; a value that does not parse stops every command
before any work, with exit code 2.

An address of another kind that a page goes to, such as mailto:, is no
page to open, and its notes say so: on Linux the browser hands it to no
program of the machine, and on macOS and Windows it can hand it to the
mail program there. A redirect to one is not followed. A page that goes
to one before anything of it is drawn, or an address that redirects to
one, is refused, as one that goes to a file then is: a --page, a page of
the tour and, above one page, the address given are left out, and with
one page the address given stops the run.

When the address given is another page than the home page, or a #route of
it, a home page that answers an error or a bot check, or cannot be opened,
is left out with a note, and the run starts at the address given. An
address given that is itself the home page still fails.

A --page, or above one page the address given, that answers an error or a
bot check, or cannot be opened, is left out with a note, and the run goes
on while it has taken the address given or a --page; one that took none of
them fails. A run keeps part of its time for each of them and for each
window, a smaller part when --timeout is under 135 s, so a short run still
takes those it has time for, the address given first, and names the rest
in its notes; one with no time left for the address given fails.

The folder has to be new, empty or hold an earlier run. A run builds its
files in a folder whose name starts with a dot, inside the folder it saves
in, and moves them into place once it has ended well, replacing the earlier
run's. A run that fails or is stopped with Ctrl-C or a TERM signal leaves
the earlier run's files as they were and adds nothing.

--pwa takes each page's first screen at 1920x1080 and on a phone at
1080x1920, checks them against Chrome's rules for its richer install
dialog, and writes pwa/manifest-screenshots.json with the entries for them.
--pwa-check needs no browser; it exits with 1 when something needs fixing,
or when it did not read a screenshot Chrome looks at, as one on another
port that a manifest file names: the manifest's own address there reads it.

For a demo video of the site instead, run easyscreenshotkit demo <url>; see
easyscreenshotkit demo --help.

Needs Node 22 or newer and Chrome, Chromium, Edge or Brave. Set CHROME_PATH
to pick the browser, as a path or a name on PATH; one the system cannot
start stops the run before any work, with what is wrong with it, and so
does one that preloads pages though its profile asks it not to, as a
Chrome policy can make it, or that does not use that profile, as a snap's
or a Flatpak's can, which sees a temp folder of its own, or that sends its
requests or WebRTC's UDP past the run's proxy, or on Linux runs without
the run's switches or with its own after them. The run drives it over a
pipe, so the browser opens no port; the run's one port is that proxy's, on
127.0.0.1.`;

// The options a command line gives, read as the command line and the
// parameters are (see lib/options.js), for the kit's tests and those of
// MakersMCP-Api, which call it with a command line makersmcp built.
const parse = (argv) => build(readArgv(argv));

// What --pwa-check reads: a manifest file on this machine, a named pipe
// among them (see pwa.js readGiven()), else a web address. A path whose
// file is not there is still a path, not an address
// on a host named after its first folder: one that starts with /, ., ~ or
// a drive letter, holds a backslash, starts with a folder name with no dot
// in it (public/manifest.json), or is a file's name alone
// (manifest.json). Any other value with no scheme, such as acme.com,
// acme.com/manifest.json or localhost:3000, is an address.
function manifestTarget(value) {
  const text = String(value);
  // An address with its scheme is one by its form alone, whatever the disk
  // holds, so the check of its form before a --params-once file goes looks
  // at no name on the disk (lib/params.js, (c)): a file at the path such an
  // address also reads as, under a folder named https:, was read in its
  // place.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return { url: normalizeUrl(value) };
  if (fs.existsSync(value) && (fs.statSync(value).isFile() || fs.statSync(value).isFIFO())) return { file: value };
  const first = text.split("/")[0];
  let local;
  if (/^([/.~\\]|[a-z]:)/i.test(text) || text.includes("\\")) local = true;
  else if (first === text) local = /\.(json|webmanifest)$/i.test(text);
  else local = !first.includes(".") && !first.includes(":") && first.toLowerCase() !== "localhost";
  return local ? { file: value } : { url: normalizeUrl(value) };
}

// The refusal of a --pwa-check of nothing but white space, which names no
// manifest and no site, with the check's example, the parameters' object
// after a run made with them: it was read as the address of a site, and
// refused with the screenshots' example, easyscreenshotkit acme.com, after a
// --params-once file had gone. null for any other value.
const blankCheck = (value, example) => (String(value).trim() ? null : new Error(`--pwa-check takes the manifest's file or address, or the site's address, for example: ${example}`));

// --pwa-check: a manifest file on this machine, else a web address. form:
// the parameters' spelling the run was made with, as the words of a
// failure say what became of a --params-once file.
async function pwaCheck(options, form) {
  let report;
  let target = null;
  const blank = blankCheck(options.pwaCheck, EXAMPLES.check[form ? 1 : 0]);
  if (blank) return failed("easyscreenshotkit", removedWords(blank.message, form), options);
  try {
    target = manifestTarget(options.pwaCheck);
    report = await checkManifest(target, { timeLimit: options.timeout * 1000 });
  } catch (caught) {
    const err = target && target.url ? schemeHint(caught, options.pwaCheck, target.url) : caught;
    return failed("easyscreenshotkit", removedWords(throughNoProxy(err.message), form), options);
  }
  process.stdout.write(options.json ? jsonText(report, 2) + "\n" : printed(printable(describeCheck(report))) + "\n");
  process.exitCode = report.ok ? 0 : 1;
}

// The lines a run with --pwa adds to the summary.
function pwaLines(pwa) {
  const lines = [];
  if (pwa.file) {
    const count = (form) => pwa.screenshots.filter((shot) => shot.form_factor === form).length;
    lines.push(`  PWA     ${pwa.file}: ${count("wide")} wide at 1920x1080 and ${count("narrow")} narrow at 1080x1920, within Chrome's rules`);
  } else lines.push("  PWA     no screenshot for a web app manifest could be taken");
  const left = [...new Set(pwa.leftOut.map((item) => item.reason))];
  for (const reason of left) {
    const pages = pwa.leftOut.filter((item) => item.reason === reason).map((item) => `${String(item.page).padStart(2, "0")} ${item.form_factor}`);
    lines.push(`          left out ${pages.join(", ")}: ${reason}`);
  }
  if (pwa.note) lines.push(`          ${pwa.note}${pwa.site && pwa.site.problems && pwa.site.problems.length ? " SCREENSHOTS.md says what to fix in it." : ""}`);
  return lines;
}

// The folder is named from the folder the run was started in, after ./ or
// ../, so a folder named like an option reads as none and a whole path, as
// makersmcp gives a hosted run, names no folder above that one, where the
// summary named it as it was given; a character in its name that shows
// nothing is written as an address writes it, not left out (see
// fromStart() and shownPath() in pick.js).
function summary({ dir: made, manifest }) {
  const dir = shownPath(fromStart(made));
  const lines = [`Saved ${manifest.pages.length === 1 ? "1 page" : `${manifest.pages.length} pages`} of ${new URL(manifest.url).hostname.replace(/^www\./, "")} to ${dir}`, ""];
  const width = Math.max(...manifest.pages.map((page) => page.slug.length));
  for (const page of manifest.pages) {
    const where = pathOf(page.url);
    lines.push(`  ${String(page.n).padStart(2, "0")} ${page.slug.padEnd(width)}  ${where}  (${page.why})`);
    lines.push(`     ${" ".repeat(width)}  ${page.shots.map((shot) => shot.file).join(", ") || "no files"}`);
  }
  if (manifest.sheet) lines.push("", `  Sheet   ${manifest.sheet.file} (${manifest.sheet.width}x${manifest.sheet.height})`);
  if (manifest.pwa) lines.push(...(manifest.sheet ? [] : [""]), ...pwaLines(manifest.pwa));
  // The first pages left out, those with the same reason together, each by
  // its path, or by its whole address when it is on another host or port
  // than the address given: a page of another port of this machine, left
  // out as not on the host and port given, read as a page of the site.
  const origin = new URL(manifest.url).origin;
  const where = (url) => {
    try {
      return new URL(url).origin === origin ? pathOf(url) : readable(url);
    } catch {
      return readable(url);
    }
  };
  const reasons = new Map();
  for (const skip of manifest.skipped.slice(0, 6)) reasons.set(skip.reason, [...(reasons.get(skip.reason) || []), where(skip.url)]);
  const left = [...reasons].map(([reason, paths]) => `${paths.join(", ")} (${reason})`);
  if (left.length) lines.push(`  Skipped ${left.join("; ")}${manifest.skipped.length > 6 ? ` and ${manifest.skipped.length - 6} more` : ""}`);
  for (const note of manifest.notes) lines.push(`  Note    ${note}`);
  lines.push("", `Read ${dir}/SCREENSHOTS.md for the details.`);
  // Each line one line, whatever a page or a manifest wrote in it, as in
  // SCREENSHOTS.md (see pick.js shown()).
  return lines.map(oneLine).join("\n");
}

const { spellingAt, paramsForm, takeParams, removedWords } = require("./lib/params");

// A run that failed at its work: its last words on stderr, one line with
// each character that acts on the terminal escaped (see lineOf() in
// pick.js), and with --json the error on stdout, the process ending with 1
// by its exit code once both are taken, or 10 s after a reader that takes
// none of them last took any (lib/params.js endInTime(), (h)), where it
// ended by process.exit() once each write was done. A name still waiting
// for its lookup is not asked.
function failed(name, message, { json }) {
  stopLookups();
  if (json) process.stdout.write(jsonText({ ok: false, error: message }) + "\n");
  process.stderr.write(printed(`${name}: ${lineOf(message)}\n`));
  process.exitCode = 1;
}

// The form of the values a run's work reads first, for a run made with the
// parameters, checked with the work's own functions before a --params-once
// file goes, so a value its work would refuse leaves the file, and the
// refusal has the work's words and its exit code, 1 (the lead's PARAMS-FIX
// 1b): the sizes, the address and each page of the site, and a demo's
// background given as colours. What the world says, as whether a file is
// there, the folder, the browser and the network, is the work's, after the
// file has gone. An address of nothing but white space gives its example as
// the parameters' object, where the work's words give a command line, and
// so does a --pwa-check of nothing but white space, the check's (see
// blankCheck()). Whether the check reads any other value as a file or as
// an address is the disk's to say, where a file of that name may be, so a
// value given without a scheme is judged once the file has gone; one with
// a scheme is an address whatever the disk holds, and is judged here.
function formOf(options) {
  try {
    if (options.command === "check") {
      const blank = blankCheck(options.pwaCheck, EXAMPLES.check[1]);
      if (blank) throw blank;
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(options.pwaCheck)) manifestTarget(options.pwaCheck);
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

async function main() {
  // First, before any write: when a write to stdout or stderr fails, as
  // when whatever reads it went away (EPIPE: a pipe into head or true), a
  // terminal was closed (EIO) or the disk is full (ENOSPC, /dev/full), the
  // run goes on quietly to its end, and ends with its own exit code,
  // instead of failing half way in Node's trace of an unhandled error.
  // Touching both streams also makes a pipe's descriptor not wait, as
  // writeAll() needs to give up on a reader that never reads
  // (lib/params.js, (f)).
  let quiet = false;
  for (const stream of [process.stdout, process.stderr]) {
    stream.on("error", () => {
      quiet = true;
    });
  }
  const argv = process.argv.slice(2);
  let options;
  let form = null;
  // Asked for JSON by --json, or by json in the parameters.
  let json = argv.includes("--json");
  // A run made with one of the parameters' spellings, which a program or an
  // assistant writes: its refusals come on one line, without the usage of
  // the flags. demo: the command whose words and usage a refusal has.
  const params = spellingAt(argv, VALUED) >= 0;
  let demo = !params && argv[0] === "demo";
  try {
    // The parameters as one JSON object, read and taken before any other
    // work: a --params-once file goes once they are taken, before any
    // folder is looked at and before any program starts, and stays where
    // the kit refuses them (lib/params.js takeParams()).
    form = paramsForm(argv, VALUED);
    if (form) {
      options = await takeParams(form, (object) => {
        json = object.json === true;
        demo = object.command === "demo";
        const built = build(readObject(object));
        formOf(built);
        return built;
      });
    } else options = build(readArgv(argv));
  } catch (err) {
    // A wrong argument: one line, after which the usage of the flags comes
    // for the person who typed them, and with JSON asked for, the error on
    // stdout too, as for any other failure. The process ends once both are
    // written, as a reader that reads slowly gets all of a refusal (an exit
    // here cut stdout at 64 KiB). A value the work would refuse, found for a
    // run made with the parameters before its file went, ends with the
    // work's exit code, 1.
    const name = demo ? "easyscreenshotkit demo" : "easyscreenshotkit";
    if (json) process.stdout.write(jsonText({ ok: false, error: err.message }) + "\n");
    const line = err.exitCode === 1 ? `${name}: ${lineOf(err.message)}` : oneLine(`${name}: ${err.message}`);
    process.stderr.write(`${printed(line)}\n${params || err.exitCode === 1 ? "" : `\n${demo ? DEMO_USAGE : USAGE}\n`}`);
    process.exitCode = err.exitCode === 1 ? 1 : 2;
    return;
  }
  const isDemo = options.command === "demo";
  if (options.help) return void process.stdout.write(`${isDemo ? DEMO_USAGE : USAGE}\n`);
  if (options.version) return void process.stdout.write(`${version}\n`);
  const name = isDemo ? "easyscreenshotkit demo" : "easyscreenshotkit";
  // A MAKERSMCP_REFUSE_ADDRESSES that does not parse is refused as an
  // argument is, before any work.
  const unread = refusalsProblem();
  if (unread) {
    const message = removedWords(unread, form);
    if (options.json) process.stdout.write(jsonText({ ok: false, error: message }) + "\n");
    process.stderr.write(printed(`${name}: ${lineOf(message)}\n`));
    process.exitCode = 2;
    return;
  }
  if (options.command === "check") return pwaCheck(options, form);
  stopOnSignals({ name, json: options.json });
  // A line of the progress is one line, whatever a page or a steps file
  // wrote in it.
  const log = options.json ? () => {} : (line) => quiet || process.stderr.write(`${printed(printable(oneLine(line)))}\n`);
  try {
    const common = { dir: options.out, pages: options.pages, extra: options.extra, theme: options.theme, lang: options.lang, hide: options.hide, reducedMotion: options.reducedMotion, clean: options.clean, timeLimit: options.timeout * 1000, log };
    const result = isDemo
      ? await makeDemo(options.url, { ...common, steps: options.steps, zoom: options.zoom, frame: options.frame, background: options.background, fps: options.fps, gif: options.gif })
      : await takeShots(options.url, { ...common, sizes: options.sizes, pwa: options.pwa });
    // The run is over: a name still waiting for its lookup is not asked.
    stopLookups();
    process.stdout.write(options.json ? jsonText(result.manifest, 2) + "\n" : printed(printable(isDemo ? demoSummary(result) : summary(result))) + "\n");
  } catch (err) {
    // The address given, for the words that name it, or its home page, by
    // their first 200 characters (see throughNoProxy() in address.js); a
    // --params-once file was removed once its parameters were taken, and
    // the words say so.
    failed(name, removedWords(throughNoProxy(err.message, options.url), form), options);
  }
}

// Run as a program; required, it gives its readers of options and the check
// that builds them, as makersmcp's and MakersMCP-Api's tests read them, and
// sets nothing in the process that required it.
if (require.main === module) {
  // The run looks names up with the system's lookup, on libuv's threads, at
  // most half of them at once (see lib/address.js addressesOf()), and its
  // proxy looks up the name of every request the browser makes but one for
  // update.googleapis.com, which ends inside the browser: a name whose DNS
  // gives no answer holds a thread for as long as the system waits, 10 s
  // with glibc's own settings, and the 4 threads Node starts with looked up
  // two names at once. 32 threads look up 16. Set before any of them
  // starts; a number the caller set is kept.
  if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = "32";
  // The process ends once main's last words are written, or 10 s after the
  // reader last took any of them (lib/params.js endInTime()).
  main().finally(() => require("./lib/params").endInTime());
}

module.exports = { parse, readArgv, readObject, build, summary, manifestTarget, USAGE };
