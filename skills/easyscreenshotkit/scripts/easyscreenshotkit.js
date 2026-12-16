#!/usr/bin/env node
"use strict";

// The run looks names up with the system's lookup, on libuv's threads, at
// most half of them at once (see lib/address.js addressesOf()), and its
// proxy looks up the name of every request the browser makes but one for
// update.googleapis.com, which ends inside the browser: a name whose DNS
// gives no answer holds a thread for as long as the system waits, 10 s
// with glibc's own settings, and the 4 threads Node starts with looked up
// two names at once. 32 threads look up 16. Set before any of them starts;
// a number the caller set is kept.
if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = "32";

const fs = require("fs");
const { takeShots, normalizeUrl, schemeHint } = require("./lib/shots");
const { pathOf, readable, printable, oneLine, printed, jsonText } = require("./lib/pick");
const { hideRefusal } = require("./lib/steps");
const { stopOnSignals, endWith } = require("./lib/outdir");
const { checkManifest, describeCheck } = require("./lib/pwa");
const { refusalsProblem, stopLookups, throughNoProxy } = require("./lib/address");
const version = require("./lib/version");

const USAGE = `Usage: easyscreenshotkit <url> [options]
       easyscreenshotkit --pwa-check <manifest>
       easyscreenshotkit demo <url> [options]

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

function parse(argv) {
  const options = { pages: 5, extra: [], hide: [], sizes: "desktop,mobile,full", theme: "light", lang: "", reducedMotion: false, clean: true, pwa: false, pwaCheck: "", json: false, timeout: 300 };
  const rest = [];
  const VALUED = new Set(["--out", "--pages", "--page", "--sizes", "--theme", "--lang", "--hide", "--pwa-check", "--timeout"]);
  const set = (name, value) => {
    if (name === "--out") options.out = value;
    else if (name === "--pwa-check") options.pwaCheck = value;
    else if (name === "--pages") options.pages = Number(value);
    else if (name === "--page") options.extra.push(value);
    else if (name === "--sizes") options.sizes = value;
    else if (name === "--theme") options.theme = value.toLowerCase();
    else if (name === "--lang") options.lang = value;
    else if (name === "--hide") {
      const refused = hideRefusal(value.trim(), "--hide takes a CSS selector");
      if (refused) throw new Error(refused);
      options.hide.push(value);
    } else if (name === "--timeout") options.timeout = Number(value);
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") && eq > 0 ? arg.slice(0, eq) : arg;
    if (arg === "-h" || arg === "--help") options.help = true;
    else if (arg === "-v" || arg === "--version") options.version = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--no-clean") options.clean = false;
    else if (arg === "--reduced-motion") options.reducedMotion = true;
    else if (arg === "--pwa") options.pwa = true;
    else if (VALUED.has(name)) {
      const value = name !== arg ? arg.slice(eq + 1) : argv[++i];
      if (value === undefined || value === "" || (name === arg && value.startsWith("--"))) throw new Error(`${name} needs a value`);
      set(name, value);
    } else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else rest.push(arg);
  }
  if (!(Number.isInteger(options.pages) && options.pages >= 1 && options.pages <= 12)) throw new Error("--pages takes 1 to 12");
  if (!(options.timeout >= 30 && options.timeout <= 900)) throw new Error("--timeout takes 30 to 900 seconds");
  if (!["light", "dark", "both"].includes(options.theme)) throw new Error("--theme takes light, dark or both");
  if (options.lang && !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(options.lang)) throw new Error(`--lang takes a language code such as tr or pt-BR, not ${options.lang}`);
  if (options.pwaCheck && (rest.length || options.pwa)) throw new Error("--pwa-check takes the manifest, or the site's address, as its value and runs on its own, for example: easyscreenshotkit --pwa-check acme.com");
  if (!options.help && !options.version && !options.pwaCheck && rest.length !== 1) throw new Error("Give one website address, for example: easyscreenshotkit acme.com");
  return { ...options, url: rest[0] };
}

// What --pwa-check reads: a manifest file on this machine, a named pipe
// among them (see pwa.js readGiven()), else a web address. A path whose
// file is not there is still a path, not an address
// on a host named after its first folder: one that starts with /, ., ~ or
// a drive letter, holds a backslash, starts with a folder name with no dot
// in it (public/manifest.json), or is a file's name alone
// (manifest.json). Any other value with no scheme, such as acme.com,
// acme.com/manifest.json or localhost:3000, is an address.
function manifestTarget(value) {
  if (fs.existsSync(value) && (fs.statSync(value).isFile() || fs.statSync(value).isFIFO())) return { file: value };
  const text = String(value);
  let local = false;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const first = text.split("/")[0];
    if (/^([/.~\\]|[a-z]:)/i.test(text) || text.includes("\\")) local = true;
    else if (first === text) local = /\.(json|webmanifest)$/i.test(text);
    else local = !first.includes(".") && !first.includes(":") && first.toLowerCase() !== "localhost";
  }
  return local ? { file: value } : { url: normalizeUrl(value) };
}

// --pwa-check: a manifest file on this machine, else a web address.
async function pwaCheck(options) {
  let report;
  let target = null;
  try {
    target = manifestTarget(options.pwaCheck);
    report = await checkManifest(target, { timeLimit: options.timeout * 1000 });
  } catch (caught) {
    const err = target && target.url ? schemeHint(caught, options.pwaCheck, target.url) : caught;
    const message = throughNoProxy(err.message);
    // Ended once the last words are taken (see endWith() in outdir.js).
    return endWith(1, [...(options.json ? [[process.stdout, jsonText({ ok: false, error: message }) + "\n"]] : []), [process.stderr, printed(`easyscreenshotkit: ${printable(message)}\n`)]]);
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

function summary({ dir, manifest }) {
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

async function main() {
  if (process.argv[2] === "demo") return require("./lib/demo").main(process.argv.slice(3));
  let options;
  try {
    options = parse(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(printed(`easyscreenshotkit: ${err.message}\n\n${USAGE}\n`));
    process.exit(2);
  }
  if (options.help) return void process.stdout.write(`${USAGE}\n`);
  if (options.version) return void process.stdout.write(`${version}\n`);
  // A MAKERSMCP_REFUSE_ADDRESSES that does not parse is refused as an
  // argument is, before any work.
  const unread = refusalsProblem();
  if (unread) {
    if (options.json) process.stdout.write(jsonText({ ok: false, error: unread }) + "\n");
    process.stderr.write(printed(`easyscreenshotkit: ${printable(unread)}\n`));
    process.exit(2);
  }
  if (options.pwaCheck) return pwaCheck(options);
  stopOnSignals({ name: "easyscreenshotkit", json: options.json });
  try {
    const result = await takeShots(options.url, {
      dir: options.out,
      pages: options.pages,
      extra: options.extra,
      sizes: options.sizes,
      theme: options.theme,
      lang: options.lang,
      hide: options.hide,
      reducedMotion: options.reducedMotion,
      clean: options.clean,
      pwa: options.pwa,
      timeLimit: options.timeout * 1000,
      // A line of the progress is one line, whatever a page wrote in it.
      log: options.json ? () => {} : (line) => process.stderr.write(`${printed(printable(oneLine(line)))}\n`),
    });
    // The run is over: a name still waiting for its lookup is not asked.
    stopLookups();
    process.stdout.write(options.json ? jsonText(result.manifest, 2) + "\n" : printed(printable(summary(result))) + "\n");
  } catch (err) {
    // The address given, for the words that name it, or its home page, by
    // their first 200 characters (see throughNoProxy() in address.js).
    const message = throughNoProxy(err.message, options.url);
    // Ended once the last words are taken (see endWith() in outdir.js).
    endWith(1, [...(options.json ? [[process.stdout, jsonText({ ok: false, error: message }) + "\n"]] : []), [process.stderr, printed(`easyscreenshotkit: ${printable(message)}\n`)]]);
  }
}

if (require.main === module) main();

module.exports = { parse, summary, manifestTarget };
