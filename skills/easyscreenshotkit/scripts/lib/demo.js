"use strict";

// easyscreenshotkit demo: a short video of a website. A tour of the pages the
// screenshots would take, or the steps written in a file, recorded in the
// user's own Chrome and encoded with their own ffmpeg. What comes out, in
// one folder:
//
//   demo.mp4     1920x1080, H.264: the page in a browser window on a
//                backdrop, with a pointer, smooth scrolling and a zoom on
//                each click
//   demo.gif     the same for a README, 5 MB at most
//   poster.png   a still of the first page, for a video's cover
//   steps.json   every step with where it starts and ends, in seconds and in
//                frames, for narration, music or captions laid over it
//   demo.yaml    the tour as steps, to edit and record again (tours only)

const fs = require("fs");
const path = require("path");
const { launch, browserProblem, busy, storedWords, CRASHED } = require("./chrome");
const { normalizeUrl, fragmentNotes, siteName, unreadNote, schemeHint, moreOf, missingKey, missingNote, missingAdvice, folderFor, LOSS } = require("./shots");
const { homeOf, routeOf, viewKey, viewOf, pathOf, readable, oneLine, HIDDEN, shown, jsonText, startedIn, fromStart, realOf, shownPath, paramsText, ROUTE_ELSEWHERE } = require("./pick");
const { Recorder, DOC_WAIT_MS } = require("./record");
const { loadSteps, toYaml, targetText, hideRefusal } = require("./steps");
const { pickPages, tourSteps } = require("./tour");
const { layoutOf, LOOKS, backdropOf, samePicture, checkBackdrop, renderVideo, renderStill } = require("./compose");
const givenFiles = require("./given");
const { cameraAt } = require("./motion");
const { ffmpegReady, pickEncoder, startVideo, makeGif, gifIsWhole } = require("./ffmpeg");
const { tagPng, pngSize, pngFileIsWhole } = require("./png");
const { setTimeLimit, timeLeft } = require("./time");
const { line, withoutUser, told, runWith } = require("./signed");
const { asNamed } = require("./signedin");
const { guardFor, hostRefusals, unresolvedError, refusedError, throughNoProxy, shownAddress, digestOf, ADDRESS_SHOWN } = require("./address");
const { begin, checkDir } = require("./outdir");
const { readArgv, build, namesOf, pathsOf, onDisk, filesRead, DEMO_DEFAULTS } = require("./options");
const programs = require("./programs");
const version = require("./version");

const USAGE = `Usage: easyscreenshotkit demo <url> [options]

Records a short demo video of a website: a tour of the pages worth showing,
or the steps you write in a file. The page plays in a browser window on a
backdrop, with a visible pointer, smooth scrolling and a zoom on each
click. Cookie banners and chat bubbles are hidden, never clicked. Saves
demo.mp4 (1920x1080, H.264), demo.gif, poster.png and steps.json, which
says where every step starts and ends, in seconds and in frames.

Options:
  --steps <file>      follow the steps in this YAML or JSON file instead of
                      a tour: visit, scroll, click, type, wait, hover, key
  --out <dir>         where to save (default: ./easyscreenshotkit-demo-<host>,
                      each character of the host but a to z, 0 to 9, a
                      dot and a hyphen as a hyphen)
  --pages <n>         pages in the tour, the home page included (default: 4,
                      at most 8)
  --page <path>       take this page in the tour, e.g. --page /pricing, or a
                      view of an app such as '/app/#/plants'
  --zoom <n>          how far a click zooms in, 1 to 2.5 (default: 1.5)
  --no-zoom           no zoom on clicks
  --background <bg>   behind the window: a colour, two colours for a
                      gradient, or a picture file
  --no-frame          the page alone, filling the video
  --fps <n>           frames a second, 24 to 60 (default: 30)
  --theme <name>      light or dark (default: light)
  --lang <code>       the site's version in this language, when it has one
  --hide <css>        hide one more element (repeat for more)
  --reduced-motion    ask the site for its reduced-motion version
  --no-clean          keep the banners and bubbles; --hide still hides what it
                      names
  --no-gif            skip demo.gif
  --json              print steps.json instead of a summary
  --timeout <s>       give up after this many seconds (default: 900)
  -h, --help          show this help

The options can come as one JSON object instead, alone on the command
line, with "command": "demo" in it, as easyscreenshotkit --help says:
{"command": "demo", "url": "acme.com", "steps": "demo.yaml"}.

--hide takes a CSS selector, as .cookie-bar or '#chat, .promo', and so does
each item of a steps file's hide: each is a rule of its own on the page,
and one that holds a comment or a control character, as a line break or a
tab, or {, }, ; or @ outside its quotes, that leaves a quote, a bracket or
a parenthesis open or closes one it did not open, or that ends in a
backslash, is refused before any work. One the browser does not read as a
selector hides nothing, with a note in steps.json.

A #route (#/ or #!) in the address, in --page or in a visit step is kept,
and every view the video shows, one a click opened included, is a page of
its own in steps.json. A --page that is only a route, such as '#/plants',
is that view of the address given, with its query, and a --page with a
query and a route keeps both. Any other fragment in the address or in
--page, such as #pricing or #inbox, is left out, with a note; a visit step
keeps it. A tour follows paths only: the notes in steps.json name the
#route links on the home page, the address given and each --page, and the
#routes in the site's sitemap. An address that answers with a file to
download is refused: a tour leaves it out and says so, a visit step to one
stops the demo, and the browser saves nothing. A visit or a click to a page
that moves on to a file before anything of it is drawn stops the demo too;
one drawn before it does, as a page that thanks for a download, is shown as
it is drawn, with a note in steps.json. A page that reloads itself, or
sends itself on to another page, every time before the demo has it ready,
stops the demo as well, as none of its pages stays while the demo gets it
ready: one that does so as soon as it has loaded, and on Chrome 155 one
with a meta refresh of 15 seconds or less, where one of 30 seconds was
recorded.

An address written without a scheme, as acme.com or localhost:3000, is
read as https://: give a site that serves plain http, as one you run on
your machine often does, with http://, as http://localhost:3000.

From the address given a demo opens web addresses on the public internet
only, on port 80 or 443 unless they are on the scheme, host and port given
or at https on the host and port of an http address given, and that host and
port when the address given is on this machine or its network, as a site you
run there is, with https on 443 of a name under a domain of the internet, as
intranet.acme.com, or a public IPv4 address given by http on port 80. A
steps file's url is the address given when the command line gives none and
it is on the public internet; on this machine or its network it stops the
demo before the browser starts, as a file can come from someone else: give
that address yourself, beside the steps file. On the port given, localhost,
127.0.0.1 and [::1] are the host given when it is one of them, where they
reach an address of it: from localhost the other two, and from 127.0.0.1 or
[::1] localhost. Any other name is another host, a name under localhost too,
though it leads to the same address. Away from that host and port, a visit
step to localhost, 127.0.0.1, a private network or another address of that
kind, or to an address of this machine's own on the public internet, as its
system lists them, to another port of a host on the public internet, or to a
page that redirects to one or moves on to one before it has loaded, stops
the demo, and so does a click on a link to a page that moves on so; a click
on a link to one, or to a page that redirects to one, leaves the page where
it was, with a note in steps.json, and a frame or a window a page opens
there is not loaded; a tour leaves such a page out and says so. A host whose
name does not resolve here or gives no answer in 10 s is not opened either,
and an address given on one stops the demo. A host whose name answers both
with an address on the public internet and with one the demo does not open
away from the address given is not opened wherever the demo meets it, the
address given included, which stops the demo, with "on a host whose name
answers with an address on the public internet, <address>, and with one
...": to take such a site, have the machine answer its name with the address
you mean alone, as a line in its hosts file does. Nothing on
update.googleapis.com, where Chrome's own reports go, is opened: the browser
sends that host past the proxy, and its own lookup finds no name for it.
The browser reaches the network only through a proxy the demo starts for it
on 127.0.0.1, which holds every other request it makes to the same rule, a
page's pictures, styles, scripts and data included, as its own DNS over
HTTPS is off, or, where a Chrome policy turns it on, ends inside the
browser, and connects to an address the demo's own lookup gave a host's
name and the rule judged. The demo keeps the answers of the last 10,000
names it looked up, and one asked again past them is judged by the answer
it then gets. On a site you run on your machine, what a page takes from
another port of it is not fetched, with a note in steps.json. A
user who may not connect to 127.0.0.1, and a browser that sends its requests
past the proxy as the demo checks it, or that on Linux runs without the
demo's switches that keep it to the proxy or with its own after them, stop
the demo before it opens the site.

MAKERSMCP_REFUSE_ADDRESSES, a comma list of IP addresses and CIDR ranges,
names addresses the machine refuses besides, as a service that runs the
kit for others names its own: no page is opened and no request of the
browser's sent at one as the demo looks a name up, the address given
included, which then stops the demo, nor at 0.0.0.0 or ::, which a
connection takes to the 127.0.0.1 or ::1 it names. Empty or unset, it
refuses nothing more; a value that does not parse stops the demo before
any work, with exit code 2.

A click on a link to an address of another kind, such as mailto:, or to
a page that redirects to one, or a page that goes to one, leaves the page
where it is, with a note in steps.json. On Linux the browser hands it to
no program of the machine. On macOS and Windows the page's own move to one
is cancelled, but a click that opens a new window, or a frame of another
site, can still open the mail program there. A redirect to one is not
followed. A visit to an address that redirects to one stops the demo, and
so does a visit or a click to a page that goes to one before anything of
it is drawn, as one that goes to a file then does, but on macOS and
Windows, where that page goes on loading and is shown unless it sends a
form there; a tour leaves such a page out and says so. Some versions of
Chrome take no more clicks or keys in the tab once a page of it has tried
to open a tel: or news: address, and the demo then stops at the next step
that clicks, types, presses a key or hovers, and says so.

When the address given is another page than the home page, or a #route of
it, a tour whose home page answers an error or a bot check, or cannot be
opened, leaves it out with a note and starts at the address given. An
address given that is itself the home page still fails.

A tour looks for pages of its own only while more than 4 minutes of
--timeout are left, so a shorter one takes the home page, the address
given and each --page. Short of time as it records, it leaves out the
scrolls and then the pages it picked itself, names each page it left out
in steps.json, and fails when it has no time to show the address given.
So does a tour that has none of the pages asked for, the address given and
each --page, to show, as when the address answers an error.

A demo builds its files inside the folder it saves in and moves them into
place once it has ended well, replacing an earlier demo's. One that fails or
is stopped with Ctrl-C or a TERM signal leaves an earlier demo there as it
was and adds nothing.

Needs Node 22 or newer, Chrome, Chromium, Edge or Brave, and ffmpeg. Set
CHROME_PATH or FFMPEG_PATH to pick them, as a whole path or a name on PATH;
one the system cannot start stops the demo before any work, with what is
wrong with it, and so does a browser that preloads pages though its
profile asks it not to, as a Chrome policy can make it, or that does not
use that profile, as a snap's or a Flatpak's can, which sees a temp folder
of its own, or that sends its requests or WebRTC's UDP past the demo's
proxy, or on Linux runs without the demo's switches or with its own after
them. The demo drives the browser over a pipe, so the browser opens no
port; the demo's one port is that proxy's, on 127.0.0.1.`;

// The demo's options where none is given, kept in options.js, whose
// build() starts a demo's from them (see DEMO_DEFAULTS there, where
// makersmcp's tests/facts.test.mjs reads the fps).
const DEFAULTS = DEMO_DEFAULTS;

// The demo's options a command line after the word demo gives, read as the
// command line and the parameters are (see options.js), for the kit's tests
// and those of MakersMCP-Api, which call it with a command line makersmcp
// built.
const parseDemo = (argv) => build(readArgv(["demo", ...argv]));

// Files a demo run writes, by name. demo.yaml is a tour's: a run from a
// steps file never touches it, since that may be the very file it follows.
const RUN_FILES = ["demo.mp4", "demo.gif", "poster.png", "steps.json"];
const TOUR_FILE = "demo.yaml";
// Where 0.1.1 kept a run's frames, in the folder itself.
const FRAMES = /^\.frames-[A-Za-z0-9]{6}$/;

const isFile = (at) => {
  const s = fs.lstatSync(at, { throwIfNoEntry: false });
  return Boolean(s) && !s.isDirectory();
};

// A file as the disk knows it, whatever path or name reaches it: on a disk
// that ignores letter case (macOS, Windows) Steps.json is steps.json, and a
// link or another spelling of the folder leads to the same file. "" when
// nothing is there, or the disk numbers no files. On Windows it is looked at by
// its real path: Node 22.12 to 22.16, 24.0 and 24.1 give a file's disk there by
// a link to it, and none by its own name.
function fileId(at) {
  try {
    const s = fs.statSync(process.platform === "win32" ? realOf(at) : at, { bigint: true });
    return s.ino ? `${s.dev}:${s.ino}` : "";
  } catch {
    return "";
  }
}

// The address a steps file gives, as normalizeUrl() reads it: where it is no
// web address, the refusal names the file and quotes nothing of it (see
// yaml.js).
function fileAddress(url, file) {
  try {
    return normalizeUrl(url);
  } catch {
    throw new Error(`${path.basename(file)}: url takes a web address`);
  }
}

// What stops a demo whose address is a steps file's own url, `asked`, on
// this machine or its network, before the browser starts. An address there
// is opened only as the person who runs the demo gives it, on the command
// line or as url in the parameters: until 0.2.0 the file's was opened as
// that one is, so whoever wrote the file chose which program of the
// person's machine or network the demo opened, clicked in and typed into.
// The address is given back, up to the length every line names one by, as
// the parameters write it, which no shell reads, and without a user name and
// a password in it, which a log of the run would keep. fake: the address a
// proxy in fake-ip mode gave for its name, behind which it can be anywhere.
function fileAloneWords(asked, fake) {
  const named = asked.replace(USER, "$1");
  const where = fake ? `its name answers at ${fake}, in the range a proxy in fake-ip mode gives every name, 198.18.0.0/15, so it can be on this machine or its network` : "is on this machine or its network";
  const give = named !== asked ? '"url", as the file has it' : asked.length > ADDRESS_SHOWN ? '"url"' : paramsText({ url: asked }).slice(1, -1);
  return `Could not open ${shownAddress(named)}: it comes from the steps file alone and ${where}, where a demo opens only the address you give it yourself. If this is the site you mean, give it beside the steps file, on the command line or in the parameters as ${give}.`;
}

// The run's folder, for outdir.js: created when missing, used when it is
// empty or an earlier demo made it, whose files the new run's replace once
// it has ended well, refused when it holds anything else, so a run never
// mixes into someone's own files. The steps file the run follows may sit in
// it, under any name the demo does not save: it is never moved, nor
// replaced. It is told by what the disk says it is, not by its path.
// home: the look at the steps file's folder from when it was read (makeDemo()).
function demoSpec({ steps = "", background = "", tour = false, home = null } = {}) {
  const keep = steps ? path.resolve(steps) : "";
  const keepId = keep ? fileId(keep) : "";
  const isKeep = (at) => Boolean(keep) && (path.resolve(at) === keep || (keepId !== "" && fileId(at) === keepId));
  const names = [...RUN_FILES, ...(tour ? [TOUR_FILE] : [])];
  return {
    marker: "steps.json",
    // Demos from when the tool was called easyscreenshot count too.
    accepts: (old) => old.kind === "demo" && /^easyscreenshot(kit)? /.test(String(old.tool || "")),
    refusal: (dir) => `${dir} is not empty and holds no earlier easyscreenshotkit demo. Pick another folder with --out.`,
    earlier: (target) => names.filter((name) => isFile(path.join(target, name)) && !isKeep(path.join(target, name))),
    ignore: (name, target) => FRAMES.test(name) || isKeep(path.join(target, name)),
    files: names,
    reads: filesRead({ command: "demo", steps, background }).map(([, file]) => file),
    homeOf: (file) => (file === steps && home) || givenFiles.homeOf(file),
    claim: (dir, target) => {
      const name = names.find((name) => isKeep(path.join(target, name)));
      if (name) throw new Error(`${steps} is the steps file this demo follows, and the demo saves its own ${name} in its place. Give the steps file another name, or pick another folder with --out.`);
    },
  };
}

// Opens a demo's run in dir (see outdir.js).
function openDemo(dir, given) {
  return begin(dir, demoSpec(given));
}

// Whether a demo may save in dir: it is missing, empty or holds an earlier
// demo. Throws the reason when it may not; changes nothing.
function prepareDemoDir(dir, given) {
  checkDir(dir, demoSpec(given));
}

// A browser or a tab lost in the middle of a demo leaves a video that shows
// the page standing still from that moment on, or a tour that ended early:
// the demo fails, and an earlier one stays as it was. So does a browser that
// stops answering.
const BROWSER_GONE = "The browser ended in the middle of the demo (it crashed, or was killed), so no demo was saved.";
const BROWSER_STALLED = "The browser stopped answering in the middle of the demo, so no demo was saved. The machine may be too busy: try again.";
const TAB_CRASHED = "The browser's tab crashed in the middle of the demo, so no demo was saved.";
// A page of the site that gave no answer to a call in its time while the
// browser went on answering (silent, see call() in chrome.js), as one whose
// own script keeps it busy gives none: the demo ended in the call's name
// alone, as "Page.getLayoutMetrics timed out".
const PAGE_SILENT_DEMO = "A page of the demo did not answer (its own script may keep it busy), so no demo was saved.";
// A browser that still answers, but took longer than a frame may take to
// draw one, as on a machine too busy to run it: cut, when the run's time
// made the wait shorter.
const drawnTooSlowly = (cut) => `The browser took too long to draw the demo's frames, so no demo was saved. ${busy(cut)}`;

// steps.json's note on a document the page did not open, as the run does
// not open its address: the page itself, a frame of it, or a window.
// handed: an address of another kind, as mailto:, on a system where the
// browser may have handed it to a program of the machine. The notes here
// name each address by its first 200 characters (see shownAddress() in
// address.js), as the lists keep it.
function barredNote({ url, why, kind, handed = false }) {
  const where = shownAddress(url);
  const end = handed ? "the browser may have handed it to a program of this machine" : "it was not opened";
  if (kind === "frame") return `A frame of the page tried to open ${where}, which is ${why}: ${end}.`;
  if (kind === "window") return `The page tried to open a window at ${where}, which is ${why}: ${end}.`;
  return `The page tried to open ${where}, which is ${why}: ${end}, and the page stayed where it was.`;
}

// steps.json's notes on what the demo's pages tried to open that the run
// does not open, on the downloads they started, on the pages they asked for
// that gave no answer in time, which the demo stopped (see watchDocs() in
// record.js), on their own style sheets,
// scripts, fonts and data that did not load, on those of their style sheets
// and fonts the site answered with an error status and on their own pictures lost
// to a connection closed under them: the pages' own moves first,
// then their windows, then their frames, NOTED at most of each, and how
// many more, at least that many where the pages asked for more addresses
// the run does not open, started more downloads or had more requests
// stopped than the recording keeps (see open() and the Recorder's
// constructor in record.js). Taken as they came, a page whose frames were refused first
// had its own move left out of the notes.
const NOTED = 5;

function refusalNotes({ barred = [], refused = [], stopped = [], unreached = [], lost = [], missing = [], pictures = [] }) {
  const rank = { page: 0, window: 1, frame: 2 };
  const sorted = [...barred].sort((a, b) => rank[a.kind] - rank[b.kind]);
  const notes = [];
  // Past what a list keeps (over, see keptOnce() in chrome.js), a count
  // says "at least".
  const countOf = (list) => Math.max(0, list.length - NOTED) + (list.over ? 1 : 0);
  const least = (list) => (list.over ? "at least " : "");
  for (const url of refused.slice(0, NOTED)) notes.push(`The page started a download of ${shownAddress(url)}, which the browser refused: no file was saved.`);
  const downloads = countOf(refused);
  if (downloads > 0) notes.push(`The pages started ${least(refused)}${downloads} more ${downloads === 1 ? "download" : "downloads"}, which the browser refused: no file was saved.`);
  notes.push(...sorted.slice(0, NOTED).map(barredNote));
  const more = countOf(barred);
  if (more > 0) notes.push(`The pages, their frames or their windows tried to open ${least(barred)}${more === 1 ? "1 more address, which was" : `${more} more addresses, which were`} not opened.`);
  const waited = `${DOC_WAIT_MS / 1000} s`;
  for (const url of stopped.slice(0, NOTED)) notes.push(`A page asked for ${shownAddress(url)}, which gave no answer in ${waited}: the demo stopped it, and the page stayed where it was.`);
  const unanswered = countOf(stopped);
  if (unanswered > 0) notes.push(`The pages asked for ${least(stopped)}${unanswered === 1 ? "1 more address" : `${unanswered} more addresses`} that gave no answer in ${waited}: the demo stopped ${unanswered === 1 ? "it" : "them"}.`);
  // What the run's proxy did not pass on of the pages' own requests, as a
  // picture or the data a page fetches (see watchProxy() in chrome.js).
  for (const { url, why } of unreached.slice(0, NOTED)) notes.push(`A page asked for ${shownAddress(url)}, which is ${why}: nothing was sent there.`);
  const others = Math.max(0, unreached.length - NOTED) + (unreached.over ? 1 : 0);
  if (others > 0) notes.push(`The pages asked for ${unreached.over ? "at least " : ""}${others === 1 ? "1 more address" : `${others} more addresses`} the run does not open: nothing was sent there.`);
  // The pages' own style sheets, scripts, fonts and data that did not load,
  // in other words than those of a connection closed under them (see
  // finish() in record.js), and on the host the kit opens nothing on in its
  // own.
  for (const { url, kind, error, why, page } of lost.slice(0, NOTED)) notes.push(`The ${kind} ${shownAddress(url)} of ${shownAddress(page)} did not load${why ? `: it is ${why}, and` : ` (${error}):`} the video may ${LOSS[kind].maybe}.`);
  // With the count of those the tab counted past the least that lost()
  // gives (see watchFiles() in page.js).
  const files = moreOf(lost, NOTED);
  if (files.words) notes.push(`${files.words} more of the pages' style sheets, scripts, fonts and data did not load.`);
  // The pages' own style sheets and fonts the site answered with an error
  // status (see missing() in page.js), each once with the first page of the
  // video it is missing on, and what to do about them.
  const byKey = new Map();
  for (const one of missing) byKey.set(missingKey(one), [...(byKey.get(missingKey(one)) || []), one]);
  const absent = [...byKey.values()].slice(0, NOTED);
  for (const [one, ...others] of absent) {
    const more = new Set(others.map((other) => other.page).filter((page) => page !== one.page)).size;
    const of = ` of ${shownAddress(one.page)}${more ? ` and ${more === 1 ? "1 more page" : `${more} more pages`}` : ""}`;
    notes.push(`${missingNote(one, { whose: "the ", of, shows: "the video shows" })}.`.replace(/^t/, "T"));
  }
  const unnamed = byKey.size - absent.length + (missing.over ? 1 : 0);
  if (unnamed > 0) notes.push(`${missing.over ? "At least " : ""}${unnamed} more of the pages' style sheets and fonts answered with an error status.`);
  if (missing.length) notes.push(missingAdvice(missing, "video is"));
  // The pages' own pictures lost with one of the browser's words for a
  // connection closed under them (see watchFiles() in page.js): the demo is
  // made, and may show them missing where another run would have them.
  for (const { url, error, page } of pictures.slice(0, NOTED)) notes.push(`${shownAddress(page)} lost its picture ${shownAddress(url)} while it was recorded (${error}): the video may show it missing. Run the demo again to have it.`);
  const lostPictures = moreOf(pictures, NOTED);
  if (lostPictures.words) notes.push(`The pages lost ${lostPictures.words} more ${lostPictures.more === 1 ? "picture" : "pictures"} the same way: the video may show ${lostPictures.more === 1 ? "it" : "them"} missing.`);
  return notes;
}

const round = (value, places = 3) => Math.round(value * 10 ** places) / 10 ** places;

// How long the page shown last stays on camera at least, in seconds of the
// video, as a tour waits after each page it opens.
const LAST_PAGE = 1.1;

// The frame of the video a moment falls on, counted from the seconds
// steps.json writes for it, so the two always agree: counted from the
// moment itself, one half a frame from the next could name the frame before
// the one its seconds say.
const frameAt = (t, fps) => Math.round(round(t) * fps);

// steps.json's note on a tour's link that led elsewhere than the page it
// names (expect): the page, and where it led, by their first 200 characters
// (see shownAddress() in address.js), as the tour keeps a page where it
// landed (see pickPages() in tour.js).
const ledNote = (expect, opened) => `The link for ${shownAddress(expect)} led to ${shownAddress(opened)}.`;

// steps.json's steps: each step the run took, with where it starts and
// ends in seconds and in the frames those seconds fall on, and the pages it
// was on and opened, each by the first 200 characters of its address (see
// shownAddress() in address.js). toVideo(t, point): where a point of the
// page is in the video at a moment. tell: a site's words told without the
// addresses' user names and passwords (see signed.js); what a step types,
// and its label, are as they were written.
function stepEntries(records, { fps, toVideo, tell = line }) {
  const frameOf = (t) => frameAt(t, fps);
  return records.map((record) => {
    const { step } = record;
    const written = asWritten(step, tell);
    const entry = { n: record.n, action: step.action, label: step.action === "type" ? what(step) : tell(what(step)) };
    if (step.action === "visit") entry.url = shownAddress(record.url);
    if (written.target) entry.target = tell(targetText(written.target));
    if (step.into) entry.target = tell(targetText(step.into));
    if (step.text !== undefined && step.action === "type") entry.text = step.text;
    if (step.key) entry.key = step.key;
    if (step.note) entry.note = tell(step.note);
    Object.assign(entry, { start: round(record.start), end: round(Math.max(record.start, record.end)), startFrame: frameOf(record.start), endFrame: frameOf(Math.max(record.start, record.end)) });
    // Where and when the pointer pressed, in the video's pixels: for a
    // callout, or a click sound laid on that frame.
    if (record.at && record.pressed !== undefined) Object.assign(entry, { at: toVideo(record.pressed, record.at), pressedAt: round(record.pressed), pressedFrame: frameOf(record.pressed) });
    else if (record.at) entry.at = toVideo(record.end, record.at);
    if (record.opened) entry.opened = shownAddress(record.opened);
    entry.page = shownAddress(record.url);
    return entry;
  });
}

// steps.json's pages: the pages in the order the video shows them, each
// #route a page of its own, with where each starts and ends in seconds and
// in frames; an address that comes again right after itself, or with
// another anchor, is the same page. A page no frame of the video shows is
// not one of them: frames, how many the video has. tour: the tour's pages,
// for why each was taken. Each has the title read last at its address by
// its end (take.pages, each with t, when it came in the video), as a page
// that comes again can have another one, as a shop's with a count of what
// is in the cart; else the first read there. A view is known by the digests
// the recorder keeps of it, as its address is cut (see viewAt() in
// record.js), and an entry with none, whose address is then whole, by its
// address; each is named as the recorder keeps it, by the first 200
// characters of its address.
function pageEntries(take, { fps, tour = null, frames = Infinity }) {
  const frameOf = (t) => frameAt(t, fps);
  const viewOfChange = (change) => (change.view !== undefined ? change.view : digestOf(viewOf(change.url)));
  const keyOfChange = (change) => (change.key !== undefined ? change.key : digestOf(change.url));
  const pageOfChange = (change) => (change.page !== undefined ? change.page : digestOf(viewKey(change.url)));
  const same = (a, b) => viewOfChange(a) === viewOfChange(b);
  const titles = take.pages.map((page) => ({ page, key: digestOf(page.url) }));
  const picks = tour ? tour.pages.map((page) => ({ page, key: digestOf(viewKey(page.url)) })) : [];
  const views = take.urls.filter((change, i) => i === 0 || !same(change, take.urls[i - 1]));
  // The first frame drawn at or after a moment: frame k shows what came by
  // k / fps (see compose.js).
  const firstAt = (t) => Math.max(0, Math.ceil((t - 1e-6) * fps));
  const shown = views.filter((change, i) => firstAt(change.t) < Math.min(frames, i + 1 < views.length ? firstAt(views[i + 1].t) : Infinity));
  const changes = shown.filter((change, i) => i === 0 || !same(change, shown[i - 1]));
  return changes.map((change, i) => {
    const end = i + 1 < changes.length ? changes[i + 1].t : take.duration;
    const key = keyOfChange(change);
    const read = titles.filter((one) => one.key === key).map((one) => one.page);
    const known = read.filter((page) => !(page.t > end)).pop() || read[0];
    const view = tour ? pageOfChange(change) : "";
    const picked = view && (picks.find((one) => one.key === view) || {}).page;
    return {
      n: i + 1,
      url: change.url,
      title: known ? known.title : "",
      ...(picked ? { kind: picked.kind, why: picked.why } : {}),
      start: round(change.t),
      end: round(end),
      startFrame: frameOf(change.t),
      endFrame: frameOf(end),
    };
  });
}

// A step's label, as the progress, the summary and steps.json give it: its
// own, else one made from what it does. A visit is named by the first 200
// characters of its address read back to its letters (see shownAddress() in
// address.js), as steps.json names the page it opens beside it, one that
// cannot be read as its refusal does (see asNamed() in signedin.js), and as a
// tour's labels name theirs (see tourSteps() in tour.js).
function what(step) {
  if (step.label) return step.label;
  if (step.action === "visit") return `Open ${shownAddress(readable(asNamed(step.url)))}`;
  if (step.action === "scroll") return step.by !== undefined ? `Scroll ${step.by > 0 ? "down" : "up"} ${Math.abs(step.by)} px` : typeof step.to === "object" ? `Scroll to ${targetText(step.to)}` : `Scroll to ${step.to}`;
  if (step.action === "click") return `Click ${targetText(step.target)}`;
  if (step.action === "hover") return `Point at ${targetText(step.target)}`;
  if (step.action === "type") return `Type "${step.text.length > 30 ? `${step.text.slice(0, 30)}…` : step.text}"`;
  if (step.action === "key") return `Press ${step.key}`;
  if (step.action === "wait") return step.for ? `Wait for ${targetText(step.for)}` : `Wait ${step.seconds} s`;
  return step.action;
}

// A tour's internal steps as a steps file writes them: a click on a link by
// its words when it has some that find it first (see tour.js tourSteps()),
// else by its href as the page wrote it (a[href="#/plants"]), so a route in
// other letters is matched as the page has it, not escaped as in the
// address. Without that, by its #route (a[href$="#/plants"]), else by its
// path. In the selector's quotes a quote and a backslash are escaped, and a
// line feed, a carriage return and a form feed are written as CSS escapes,
// \a , \d  and \c , as CSS.escape writes them: a page's HTML keeps a line
// break in an href, where the address leaves it out, and written as it was,
// it ended the selector's string, so the browser could not read the
// selector and a recording from demo.yaml stopped at that click. So is each
// character that shows nothing (see HIDDEN in pick.js), \200b  for U+200B:
// demo.yaml leaves those out of what a site wrote, and an href that held
// one was written without it, so a recording from it stopped at that click,
// as nothing on the page matched. A link's words or its href that hold an
// address with a user name and a password are told without the two (tell),
// and would find no link so: such a click is written by the next that does.
function asWritten(step, tell = line) {
  if (step.action !== "click" || !step.target.href) return step;
  const route = readable(routeOf(step.target.href));
  const quoted = (text) =>
    `"${text
      .replace(/["\\\n\r\f]/g, (c) => (c === '"' || c === "\\" ? `\\${c}` : `\\${c.charCodeAt(0).toString(16)} `))
      .replace(HIDDEN, (c) => `\\${c.codePointAt(0).toString(16)} `)}"`;
  let target;
  const whole = (text) => Boolean(text) && tell(text) === text;
  if (whole(step.text)) target = { text: step.text };
  else if (whole(step.attribute)) target = { css: `a[href=${quoted(step.attribute)}]` };
  else target = { css: route ? `a[href$=${quoted(route)}]` : `a[href*=${quoted(readable(new URL(step.target.href).pathname))}]` };
  return { action: "click", target, label: step.label === undefined ? undefined : tell(step.label) };
}

// The path and the #route of an address, to tell whether a link led where
// the tour meant it to.
const placeOf = (url) => `${new URL(url).pathname}${routeOf(url)}`;

const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

// How many names a note lists at most.
const NAMED = 12;

// The first NAMED of names, as a sentence lists them, and how many more of
// count, the names there are where it is not given.
function listOf(names, count = names.length) {
  const shown = names.slice(0, NAMED);
  const more = count - shown.length;
  return more ? `${shown.join(", ")} and ${more} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0];
}

// A user name and a password before an address's host.
const USER = /^(\w+:\/\/)[^/@]*@/;

// The #route links a tour left out, in a note: the first NAMED of them,
// and how many more. Each is named by its path and route where it is on
// the scheme, host and port of the home page as the tour opened it (home),
// as --page reads a path against the address given, which went there. Any
// other, as one at the site's www name, or on port 443 of a site given on
// another port, by its whole address: named by its path, it had an agent
// give --page that path, which opens it at the host and port given,
// another page or another program. One named so on another site than the
// one given, as a site given at an alias whose pages all move on to another
// site has at that site's www name, is no address --page takes (see pick.js
// ROUTE_ELSEWHERE): such links are in a note of their own, without the
// words to give one with --page. A link's address is the URL parser's own
// (see pick.js routeLinks()), so one on the home page's scheme, host and
// port starts with its origin and a slash, once a user name and a password
// before its host are taken out: each link's note is told so, with no
// address made for it, and only the links a note lists are named. With
// addresses made for each link to tell its note, and every link named, a
// home page that linked 200,000 views held the run's only thread 0.5 s in
// one pass, and one of a site given at an alias 1.1 s, where a stop was
// heard only after it. A link offered to give with --page is named whole,
// so that it can be given, and only where its name holds ADDRESS_SHOWN
// characters at most, as words name an address by its first ADDRESS_SHOWN
// (see shownAddress() in address.js): a longer one is counted, as a link of
// a site's can be as long as LONG_LINK in pick.js. One not offered is named
// by its first ADDRESS_SHOWN characters. Returns the notes, none for no
// link.
function routesNote(routes, { home = "" } = {}) {
  const origin = home ? `${new URL(home).origin}/` : "";
  const atHome = (url) => !origin || url.replace(USER, "$1").startsWith(origin);
  const notes = [
    { names: [], count: 0, offered: true },
    { names: [], count: 0, offered: false },
  ];
  for (const route of routes) {
    const here = atHome(route.url);
    const note = notes[route.reason === ROUTE_ELSEWHERE && !here ? 1 : 0];
    if (note.names.length < NAMED) {
      const name = here ? pathOf(route.url) : readable(route.url);
      if (!note.offered) note.names.push(shownAddress(name));
      else if (name.length <= ADDRESS_SHOWN) note.names.push(name);
    }
    note.count++;
  }
  return notes
    .filter((note) => note.count)
    .map(({ names, count, offered }) => {
      const give = offered ? `: give ${count === 1 ? "it" : "one"} as a page` : "";
      if (!names.length) return `Left out ${count === 1 ? "a #route" : `${count} #routes`} longer than ${ADDRESS_SHOWN} characters, which the tour does not follow${give}.`;
      const what = count === 1 ? "a #route, which the tour does not follow" : "#routes, which the tour does not follow";
      return `Left out ${listOf(names, count)}: ${what}${give}.`;
    });
}

// The notes a tour adds to steps.json (see tour.js pickPages()): the pages
// it left out with why, what else it noted, the #route links the run's
// rule refuses, in a note for each reason, NOTED at most, and one that
// counts the links of the rest, as a site can link many views of its app
// on another port of its host and a note for each link would fill
// steps.json and the summary, the #route links it does not follow, and
// whether time ran short. The port of a link is in its reason, so with a
// note for every reason, a home page that linked its views on 3,000 ports
// of its host had 3,000. Each link goes into its reason's list as it
// comes: with the list copied for each link, 40,000 links refused for one
// reason held the run's only thread 17 s. A page left out and a #route link
// refused are named by the first 200 characters of their addresses (see
// shownAddress() in address.js), as a link a site gave can be as long as
// LONG_LINK in pick.js.
function tourNotes(tour) {
  const notes = tour.skipped.map((skip) => `Left out ${shownAddress(skip.url)}: ${skip.reason}.`);
  notes.push(...tour.notes);
  const refused = new Map();
  for (const route of tour.refused) {
    if (!refused.has(route.reason)) refused.set(route.reason, []);
    refused.get(route.reason).push(route.url);
  }
  let shown = 0;
  let past = 0;
  for (const [reason, urls] of refused) {
    if (shown++ < NOTED) notes.push(`Left out ${listOf(urls.slice(0, NAMED).map(shownAddress), urls.length)}: ${reason}.`);
    else past += urls.length;
  }
  if (past) notes.push(`Left out ${past === 1 ? "1 more #route link" : `${past} more #route links`} the run does not open.`);
  notes.push(...routesNote(tour.routes, { home: tour.home }));
  if (tour.short) notes.push(`Time ran out after ${tour.pages.length === 1 ? "1 page" : `${tour.pages.length} pages`}: a tour looks for more only while 4 minutes of the run are left; give more with --timeout.`);
  return notes;
}

// Records a demo of a site. An address with a user name and a password in it
// is read with both and told without them in every error and every file, and
// in every line but what a step types (see signed.js).
function makeDemo(rawUrl, options = {}) {
  return runWith([rawUrl, ...(options.extra || [])], (know) => recordDemo(rawUrl, options, know));
}

// know: adds an address the steps file gives to those the run was given (see
// runWith() in signed.js).
async function recordDemo(rawUrl, options, know) {
  const {
    dir,
    steps: stepsFile = "",
    pages: wanted = 4,
    extra = [],
    zoom = 1.5,
    frame = true,
    background = "",
    fps = 30,
    theme = "light",
    lang = "",
    hide = [],
    reducedMotion = false,
    clean: tidy = true,
    gif = true,
    timeLimit = 900_000,
    log: said = () => {},
  } = options;
  const log = (text) => said(line(text));
  setTimeLimit(timeLimit);
  // The addresses the host that runs the kit refuses: a setting that does
  // not parse stops the demo before any work (see address.js).
  hostRefusals();
  // A selector to hide that could reach past its own rule stops the demo
  // before any work too (see steps.js).
  for (const selector of hide) {
    const refused = hideRefusal(String(selector).trim(), "hide takes CSS selectors");
    if (refused) throw new Error(refused);
  }
  // The programs an earlier run in this process found are found again.
  programs.forget();
  // Read without holding the process: a named pipe that nothing writes to
  // yet waits for as long as it takes, and a stop has to be heard meanwhile.
  // It is read once, whole, before anything is recorded, so the run asks for
  // the one file it is alone around that read: a person who edits it for the
  // next take while this one records loses nothing.
  givenFiles.forgetGiven();
  const sameSteps = () => {
    const why = stepsFile && givenFiles.keepGiven(stepsFile);
    if (why) throw new Error(`Cannot read ${stepsFile}: ${why}.`);
  };
  sameSteps();
  const script = stepsFile ? await loadSteps(stepsFile) : null;
  sameSteps();
  const home = stepsFile ? givenFiles.homeOf(stepsFile) : null;
  givenFiles.forgetGiven();
  samePicture(background);
  const asked = rawUrl || !(script && script.url) ? normalizeUrl(rawUrl || "") : fileAddress(script.url, stepsFile);
  // The folder by default, named after the address, or after the steps
  // file's host, which only the work reads: a name a disk takes, and room
  // for what a demo writes in it, as the run holds one named after the
  // address given before any work (options.js).
  if (!dir && (rawUrl || (script && script.url))) {
    const named = { command: "demo", url: rawUrl || script.url };
    namesOf(named);
    pathsOf(named, startedIn());
    onDisk(named);
  }
  const backdrop = backdropOf(background);
  // ffmpeg before any work: one that is not there, or that cannot be
  // started, is named with what is wrong with it.
  const ffmpeg = await ffmpegReady();
  const encoder = await pickEncoder(ffmpeg);
  if (!encoder) throw new Error(`${ffmpeg} has no H.264 encoder (x264, VideoToolbox, OpenH264 or Media Foundation). Install a full build of ffmpeg.`);
  const target = dir || folderFor("easyscreenshotkit-demo", asked);
  // Every file is made in the run's part folder, the frames too, and put in
  // place once the run has ended well (see outdir.js). A folder the demo may
  // not save in is refused before the browser and the name of the address's
  // host are looked at, as it was before.
  const run = openDemo(target, { steps: stepsFile, background, tour: !script, home });
  const frames = run.file("frames");
  const viewport = { width: 1600, height: 900 };
  // Drawn at least as sharp as the zoom goes deep, so a zoomed-in view is
  // not blown up: 1.5 pixels per CSS pixel for the default zoom.
  const density = Math.min(2, Math.max(zoom, frame ? 1 : 1.2));
  // A fragment that is no #route, in the address or in --page, is left
  // out, and said so; a visit step keeps whatever it is given.
  const notes = fragmentNotes(rawUrl || (script && script.url) || "", script ? [] : extra, asked, homeOf(asked));
  // The addresses the demo was given, whose user names and passwords no
  // file tells, those it opens with the two (see signInFor() in chrome.js,
  // which adds them here) and those the demo went to.
  const given = [asked, ...extra, ...(script ? script.steps.map((step) => step.url || "") : [])];
  if (script) know(script.url, ...given);
  const records = [];
  let take;
  let tour = null;
  let name = "";
  let gifInfo = null;
  let manifest;
  let chrome = null;
  let composer = null;
  let recorder = null;
  // Whether the frames are being drawn: a call that ran out of time then is
  // a browser too slow to draw them.
  let drawing = false;
  const lostWhy = () => {
    const lost = [chrome, composer].find((browser) => browser && browser.gone());
    // A browser killed as its pages stored too much in it is said so (see
    // STORED_MOST in chrome.js).
    if (lost) return lost.stalled() ? BROWSER_STALLED : lost.stored && lost.stored() ? storedWords(lost.stored(), "demo", "no demo was") : BROWSER_GONE;
    return recorder && recorder.crashed ? TAB_CRASHED : "";
  };
  const alive = () => {
    if (lostWhy()) throw new Error(lostWhy());
  };
  try {
    // The browser before it opens anything: one that is not there, or that
    // is no program this user may run, is named with what is wrong with it.
    const noBrowser = browserProblem();
    if (noBrowser) throw new Error(noBrowser);
    // The pages the demo opens, by a step, a click or the tour, are of the
    // address given or on the public internet, on port 80 or 443 away from
    // it (see address.js). One whose host's name cannot be looked up here,
    // or that MAKERSMCP_REFUSE_ADDRESSES refuses, opens nothing, and the demo
    // stops before it starts the browser.
    const guard = await guardFor(asked);
    if (guard.unresolved) throw unresolvedError(asked, guard);
    if (guard.refused) throw refusedError(asked, guard);
    if (guard.local && !rawUrl) throw new Error(fileAloneWords(asked, await guard.fakeAnswer()));
    fs.mkdirSync(frames);
    chrome = await launch({ args: [`--force-device-scale-factor=${density}`], guard });
    recorder = new Recorder(chrome, { dir: frames, out: target, base: asked, fps, viewport, hide: [...hide, ...(script ? script.hide : [])], clean: tidy, theme, lang, reducedMotion, log });
    chrome.given = given;
    try {
      await checkBackdrop(chrome, background, frames);
      if (!script) {
        tour = await pickPages(chrome, asked, { pages: wanted, extra, lang, theme, reducedMotion, log });
        alive();
        name = tour.site;
        notes.push(...tourNotes(tour));
      }
      await recorder.open();
      log("Recording");
      // A step starts while a minute of the run is left, or a quarter of
      // the run for one given less than four minutes: with a minute in all,
      // the least --timeout takes, no step could start. A tour keeps that
      // time too, and leaves out the pages it has no time for (see
      // tourSteps).
      const reserve = Math.min(60_000, timeLimit / 4);
      const outOfTime = [];
      // A steps file that does not start somewhere starts at the address
      // given; its own steps keep their numbers in what goes wrong.
      const added = script && script.steps[0].action !== "visit" ? 1 : 0;
      const steps = script ? [...(added ? [{ action: "visit", url: asked }] : []), ...script.steps] : tourSteps(recorder, tour.pages, { reserve, left: outOfTime, guard });
      let n = 0;
      for await (const step of steps) {
        n++;
        if (script && timeLeft() < reserve) throw new Error("time ran out while recording; give more with --timeout");
        const shows = `${added && n === 1 ? "  " : String(n - added).padStart(2, "0")} ${what(step)}`;
        if (step.action === "type") said(shows);
        else log(shows);
        let record;
        try {
          record = await recorder.run(step);
        } catch (err) {
          alive();
          // The first step opens the demo's first page, the address given or
          // the file's own first visit: when it could not reach it, the words
          // that the kit does not use a proxy a setting names go with it (see
          // address.js throughNoProxy()), before the step is named, as for a
          // tour's first page. Once a page was reached, another site's visit
          // that fails needs none. What a call set on the error goes with the
          // step's words (see call() in chrome.js): silent, so a page that
          // stopped answering as a step recorded it ends the demo in words
          // that say so, not in the name of the call it did not answer, and
          // its reason, timedOut and cut. The address the first step visited
          // goes with the words, which name an address by its first 200
          // characters (see throughNoProxy()), so the host judged is the one
          // it visited, read as the recorder reads it for a tab that shows no
          // page yet, against the address given (see runStep() in record.js).
          // A steps file's visit whose host fits in no name DNS can resolve,
          // and that new URL() would read slowly, was refused as the file
          // was read (see normalizeStep() in steps.js), and a tour's first
          // page is one its browser opened (see pickPages() in tour.js), so
          // new URL() reads here a host that fits or one it reads in a few
          // ms at most (see plainHost() in address.js), or the host of the
          // address given, which every part of the run reads.
          let words = err.message;
          if (n === 1) {
            let visited = asked;
            try {
              visited = new URL(step.url, asked).href;
            } catch {}
            words = throughNoProxy(err.message, visited);
          }
          const kept = {};
          for (const key of ["silent", "reason", "timedOut", "cut"]) if (err[key] !== undefined) kept[key] = err[key];
          throw Object.assign(new Error(added && n === 1 ? `opening ${asked}: ${words}` : `step ${n - added} (${step.action}): ${words}`), kept);
        }
        alive();
        records.push({ n: n - added, step, ...record });
        if (step.expect && record.opened && placeOf(record.opened) !== placeOf(step.expect)) notes.push(ledNote(step.expect, record.opened));
      }
      for (const skip of outOfTime) notes.push(`Left out ${skip.url}: ${skip.reason}.`);
      // The page shown last stays up a moment, as a tour's pages do, and a
      // page that came after the last step is judged before the video is
      // taken (see ending() in record.js).
      await recorder.ending(LAST_PAGE);
      alive();
      take = await recorder.finish();
      alive();
      // A steps file's demo names the site by its first page, as a tour
      // does by the page it starts at.
      if (!name) name = (take.pages[0] && take.pages[0].site) || siteName({ title: "" }, asked);
    } finally {
      await recorder.close();
      await chrome.close();
    }
    if (!take.frames.length) throw new Error("No frame was recorded.");
    notes.push(...refusalNotes(take));
    for (const selector of recorder.unread) notes.push(unreadNote(selector));
    for (const url of new Set(take.pages.filter((page) => page.blank).map((page) => page.url))) notes.push(`The map, game or scene at ${shownAddress(url)} was still next to empty as its part of the video began: where the video lacks it there, it was not drawn yet, and a computer with a graphics chip draws it sooner.`);
    if (take.slow) notes.push("A page drew slowly in this browser, so it was recorded in slow motion and played back at speed; its own animations look right, scripted ones may run fast.");

    // The video.
    const look = { ...LOOKS[take.lightness < 0.45 ? "dark" : "light"], ...(backdrop ? { backdrop } : {}) };
    const layout = layoutOf({ frame, viewport });
    // Drawing the frames has time of its own, however much of the run the
    // recording took, and so has the start of the browser it draws them in.
    if (timeLeft() < 120_000) setTimeLimit(Math.max(120_000, take.duration * 6_000));
    drawing = true;
    composer = await launch();
    let drawn;
    let poster;
    const video = run.file("demo.mp4");
    // The site's name in the poster's title, through the filter of a line
    // of SCREENSHOTS.md (see shown() in pick.js): a name's escape sequence,
    // its direction controls and the tag characters of hidden words reached
    // it raw. The video has no title, as the name would stand on ffmpeg's
    // command line (see startVideo() in ffmpeg.js).
    const titled = shown(`${name} demo`);
    try {
      const sink = startVideo(ffmpeg, video, { fps, encoder });
      try {
        drawn = await renderVideo(composer, take, { layout, look, background, zoom, dir: frames, sink, log });
        log("Encoding demo.mp4");
        await sink.end();
      } catch (err) {
        sink.kill();
        throw err;
      }
      // The poster: the first page at rest, before anything moves on it.
      const still = Math.min(take.duration, ...take.scrolls.map((s) => s.t0), ...take.cuts.map((c) => c.t), take.shownAt === null ? Infinity : take.shownAt);
      const posterAt = Math.max(0, Math.min(1, still - 0.05, take.duration - 1 / fps));
      poster = { at: round(posterAt), png: await renderStill(composer, take, { layout, look, background, zoom, dir: frames, t: posterAt }) };
      drawing = false;
      // That was the last time the picture was opened: one saved over while a
      // page read it is told now, and one saved over from here on harms nothing.
      samePicture(background);
      const other = givenFiles.changedGiven();
      if (other) throw new Error(`Cannot read ${other.file}: ${other.why}.`);
    } finally {
      await composer.close();
    }
    const png = tagPng(poster.png, { Title: titled, Source: withoutUser(asked), "Creation Time": new Date().toISOString(), Software: `easyscreenshotkit ${version}` });
    run.write("poster.png", png);
    if (!pngFileIsWhole(run.file("poster.png"))) throw new Error("poster.png came out cut short (the disk, or your disk quota, may be full), so no demo was saved.");
    if (gif) {
      log("Making demo.gif");
      gifInfo = await makeGif(ffmpeg, video, { dir: frames, width: layout.width, height: layout.height, seconds: drawn.frames / fps, log });
      run.write("demo.gif", gifInfo.data);
      if (!gifIsWhole(fs.readFileSync(run.file("demo.gif")))) throw new Error("demo.gif came out cut short (the disk, or your disk quota, may be full), so no demo was saved.");
      if (gifNote(gifInfo)) notes.push(gifNote(gifInfo));
    }

    // Where each step lands in the video.
    const toVideo = (t, point) => {
      const cam = cameraAt(drawn.regions, t, viewport);
      const k = layout.scale * cam.z;
      return [Math.round(layout.content.x + (point.x - cam.x) * k), Math.round(layout.content.y + (point.y - cam.y) * k)];
    };
    const total = drawn.frames;
    const signed = [...given, ...records.flatMap((record) => [record.url, record.opened])].filter(Boolean);
    const tell = (value) => told(value, ...signed);
    const steps = stepEntries(records, { fps, toVideo, tell });
    const pagesShown = pageEntries(take, { fps, tour, frames: total });
    manifest = {
      version: 1,
      kind: "demo",
      tool: `easyscreenshotkit ${version}`,
      url: withoutUser(asked),
      site: tell(name),
      madeAt: new Date().toISOString(),
      video: { file: "demo.mp4", width: layout.width, height: layout.height, fps, frames: total, duration: round(total / fps), codec: "h264", encoder: encoder.name },
      gif: gifInfo ? { file: "demo.gif", width: gifInfo.width, height: gifInfo.height, fps: gifInfo.fps, bytes: gifInfo.bytes } : null,
      poster: { file: "poster.png", ...pngSize(png), at: poster.at },
      page: { viewport, density, box: [layout.content.x, layout.content.y, layout.content.width, layout.content.height], framed: layout.frame },
      zoom,
      pages: tell(pagesShown).map((page) => (page.why ? { ...page, why: line(page.why) } : page)),
      steps,
      notes: notes.map(line),
    };
    run.write("steps.json", jsonText(manifest, 2) + "\n");
    if (tour) {
      const header = [`The tour easyscreenshotkit ${version} took of ${new URL(asked).hostname.replace(/^www\./, "")}.`, `Edit it, and record again from the folder this demo was started in with the parameters ${againWords(target, asked)}.`];
      run.write(TOUR_FILE, toYaml({ url: withoutUser(asked), steps: records.map((record) => tell(asWritten(record.step, tell))) }, header));
    }
  } catch (err) {
    // Whatever failed first, a browser or a tab that was lost is why: the
    // recording's, or a tab that picked the tour's pages or drew the frames.
    // A call that ran out of time as the frames were drawn is said so.
    const why = lostWhy() || (err.message === CRASHED ? TAB_CRASHED : "") || (drawing && err.timedOut ? drawnTooSlowly(err.cut) : "") || (err.silent ? PAGE_SILENT_DEMO : "");
    run.abort();
    throw run.told(why ? new Error(why) : schemeHint(err, rawUrl || (script && script.url) || "", asked));
  }
  // The run has ended well: its files take the place of the earlier demo's,
  // and the frames go with the part folder.
  run.commit(["demo.mp4", ...(gifInfo ? ["demo.gif"] : []), "poster.png", ...(tour ? [TOUR_FILE] : []), "steps.json"]);
  return { dir: target, manifest, tour: Boolean(tour), again: tour ? againWords(target, asked) : "" };
}

// The parameters that record a tour's demo.yaml in `dir` again, into the
// same folder, by their paths from the folder the demo was started in, as
// --params-once reads them from a file the reader writes: until 0.2.0
// demo.yaml and the summary said to record again with --steps, beside the
// folder's name, which a reader typed in a shell. A folder given by its
// whole path, as makersmcp gives a hosted run its folder on the worker, is
// named from the start folder too, so the demo.yaml a person downloads
// names no folder of the worker's (see fromStart() in pick.js). url: the
// address the tour was given, which stands beside the steps, as the one in
// the file is not opened on this machine or its network where nobody else
// gives it (see fileAloneWords()).
const againWith = (dir, url) => {
  const out = fromStart(dir);
  return { command: "demo", url, steps: `${out.replace(/[\\/]+$/, "")}${path.sep}${TOUR_FILE}`, out };
};

// Those parameters as the summary and demo.yaml's first lines give them. An
// address with a user name and a password in it, or with a query, which can
// hold a key, is not written out, as what is printed goes into the log of a
// job: until 0.2.0 the summary named no address there. demo.yaml's own url
// holds a query, and no user name and password either.
function againWords(dir, url) {
  const { url: given, ...rest } = againWith(dir, url);
  return withoutUser(given) !== given || new URL(given).search ? `${paramsText(rest)} and the address you gave this demo as "url"` : paramsText(againWith(dir, url));
}

// A file's size in words, a million bytes to the MB, as the GIF's most is
// counted.
const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

// The note on a GIF that weighs more than a README's should even at its smallest.
const gifNote = ({ overBudget, bytes, width }) => (overBudget ? `demo.gif is ${mb(bytes)} even at ${width} px wide; a shorter demo makes a smaller GIF.` : "");

// The files a run saved, and what it did. tour: whether it was a tour,
// which writes demo.yaml; a run from a steps file leaves an earlier tour's
// demo.yaml in the folder as it was, and it is not this run's. again: the
// parameters that record it again (see againWords()), made from the address
// given, as the manifest's own no longer says whether that held a user name
// and a password.
function summary({ dir, manifest, tour = false, again = "" }) {
  const size = (file) => {
    try {
      return mb(fs.statSync(path.join(dir, file)).size);
    } catch {
      return "";
    }
  };
  const lines = [`Recorded a ${Math.round(manifest.video.duration)} s demo of ${new URL(manifest.url).hostname.replace(/^www\./, "")} in ${shownPath(fromStart(dir))}`, ""];
  lines.push(`  demo.mp4    ${manifest.video.width}x${manifest.video.height}, ${manifest.video.fps} fps, ${size("demo.mp4")}`);
  if (manifest.gif) lines.push(`  demo.gif    ${manifest.gif.width}x${manifest.gif.height}, ${manifest.gif.fps} fps, ${mb(manifest.gif.bytes)}`);
  lines.push(`  poster.png  ${manifest.poster.width}x${manifest.poster.height}`);
  lines.push(`  steps.json  ${manifest.steps.length} steps with their start and end, in seconds and frames`);
  if (tour) lines.push(`  demo.yaml   the tour as steps: edit it, and record again with the parameters ${again || againWords(dir, manifest.url)}`);
  lines.push("");
  for (const step of manifest.steps) lines.push(`  ${clock(step.start).padStart(5)}  ${step.label}`);
  for (const note of manifest.notes) lines.push("", `  Note: ${note}`);
  // Each line one line, whatever a page or a steps file wrote in it.
  return lines.map(oneLine).join("\n");
}

module.exports = { makeDemo, gifNote, parseDemo, againWith, DEFAULTS, ledNote, prepareDemoDir, openDemo, routesNote, tourNotes, barredNote, refusalNotes, what, frameAt, stepEntries, pageEntries, summary, USAGE };
