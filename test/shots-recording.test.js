"use strict";

// Pages that come again, in a real headless browser (skipped when none is
// installed) and with stand-in tabs: a page whose connection is closed is
// asked for once more, a run or a demo loses a page's own files to a closed
// connection, and the tab's history or the back/forward cache brings a page
// back while a demo records, which ready() makes ready off camera.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { pathToFileURL } = require("node:url");
const { takeShots, DEVICES } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { findChrome, launch, openTab, closeTab, navigate } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor, KEPT_OUT } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { setTimeLimit, sleep } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { watchRequests, watchFiles } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { Recorder, FADE, NAV_HOLD, HOLD_MS, DOC_WAIT_MS, READY_TRIES } = require("../skills/easyscreenshotkit/scripts/lib/record");
const { refusalNotes, pageEntries } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { findFfmpeg } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { layoutOf, stateAt } = require("../skills/easyscreenshotkit/scripts/lib/compose");
const { planCamera } = require("../skills/easyscreenshotkit/scripts/lib/motion");
const { toRgb } = require("../skills/easyscreenshotkit/scripts/lib/png");
const { readPng, serve, near, tempProblem, missingOnCi, onTestClock } = require("./helpers");
const { RED, BLUE, MAGENTA, SKY, page, tempDir, noOpenssl, navigationsOf, closingSite, asClosed, endsAsClosed, takingFiles } = require("./shots-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

// A temp folder the kit starts no browser from skips every test that
// starts one, real or a stand-in, with the kit's own reason (see
// helpers.js tempProblem).
const noTemp = tempProblem();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp;

// Chrome closes its connections as it builds its certificate verifier anew
// and as an address of the machine changes, and the page whose connection
// was being made then is not opened: a run with one try ends with "Could
// not open ...: net::ERR_CONNECTION_CLOSED" on a site that is up. Here the
// site's server ends every connection until the run has asked for the page
// a second time (Chrome 155 makes such a connection once more by itself
// first), and then answers 40 ms or 300 ms late, so that the browser's
// error page of the first try is in the tab before the page comes. The run
// gives what a run gives that got the page at once: the same manifest but
// for its time, the same pictures and the same SCREENSHOTS.md but for its
// day, and the page saw the same history.length, referrer and kind of
// navigation. A server that ends every connection ends the run as before,
// in the browser's words, after the page was asked for twice.
test("a page whose first connections are closed is asked for once more and the run gives what a run that got it at once gives, and one whose every connection is closed ends as before", { skip: noBrowser || noOpenssl || (process.platform === "win32" && "the browser's stand-in is a shell script"), timeout: 300_000 }, async () => {
  const root = tempDir();
  const site = await closingSite(root);
  const relay = navigationsOf(root, findChrome());
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = relay.browser;
  const asked = (since) => relay.navigated().slice(since).filter((url) => url === site.address);
  const run = async (name) => {
    const dir = path.join(root, name);
    const { manifest } = await takeShots(site.address, { dir, pages: 1, sizes: "desktop", timeLimit: 120_000 });
    const day = manifest.takenAt.slice(0, 10);
    return {
      manifest: { ...manifest, takenAt: "" },
      markdown: fs.readFileSync(path.join(dir, "SCREENSHOTS.md"), "utf8").replaceAll(day, "the day"),
      pictures: manifest.pages.flatMap((p) => p.shots.map((shot) => toRgb(fs.readFileSync(path.join(dir, shot.file))).rows)),
    };
  };
  try {
    const atOnce = await run("at-once");
    assert.deepEqual(atOnce.manifest.pages.map((p) => p.title), ["Opened 2 no referrer navigate"]);
    assert.equal(site.ended, 0);
    for (const late of [40, 300]) {
      const since = relay.navigated().length;
      Object.assign(site, { ended: 0, passed: 0, delay: late, cutting: () => asked(since).length < 2 });
      const again = await run(`again-${late}`);
      assert.ok(site.ended >= 1, `the first try was not cut (${late} ms)`);
      assert.deepEqual(asked(since), [site.address, site.address], `the page was asked for twice (${late} ms)`);
      assert.deepEqual(again.manifest, atOnce.manifest, `${late} ms`);
      assert.equal(again.markdown, atOnce.markdown, `${late} ms`);
      assert.equal(again.pictures.length, atOnce.pictures.length);
      again.pictures.forEach((picture, i) => assert.ok(picture.equals(atOnce.pictures[i]), `picture ${i} differs from the one taken at once (${late} ms)`));
    }
    const since = relay.navigated().length;
    Object.assign(site, { ended: 0, passed: 0, delay: 0, cutting: () => true });
    await assert.rejects(takeShots(site.address, { dir: path.join(root, "never"), pages: 1, sizes: "desktop", timeLimit: 120_000 }), { message: `Could not open ${site.address}: net::ERR_CONNECTION_CLOSED.` });
    assert.deepEqual(asked(since), [site.address, site.address]);
    assert.ok(site.ended >= 2, `the site's server was asked to connect ${site.ended} times`);
  } finally {
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    site.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A first try that a redirect had sent on, whose connection the browser
// then lost, is not asked for again (see navigate() in chrome.js): a cookie
// the redirect set went with a second ask. Here the site answers the
// address with a redirect, to /plain or back to the address itself, and
// then ends every connection, so the redirect's own request is cut: the run
// ends in the browser's words after one ask. The kit knows the try's
// redirect by the loader the browser's answer names, which on Chrome 155
// was the one the redirect was told with; were it another, the try would be
// asked for again and this test would fail. A page with no redirect whose
// every connection is ended is asked for twice in the same conditions.
test("a page whose connection is closed after a redirect had sent the browser on ends in the browser's words with one ask, and one with no redirect is asked for twice", { skip: noBrowser || noOpenssl || (process.platform === "win32" && "the browser's stand-in is a shell script"), timeout: 240_000 }, async () => {
  const root = tempDir();
  const site = await closingSite(root);
  const relay = navigationsOf(root, findChrome());
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = relay.browser;
  const run = (url, name) => takeShots(url, { dir: path.join(root, name), pages: 1, sizes: "desktop", timeLimit: 120_000 });
  try {
    for (const [from, cut] of [
      ["go", () => site.asked.includes("/go")],
      ["back", () => site.asked.includes("/back")],
      ["plain", () => true],
    ]) {
      const url = `${site.address}${from}`;
      const since = relay.navigated().length;
      Object.assign(site, { asked: [], ended: 0, passed: 0, delay: 0, cutting: cut });
      await assert.rejects(run(url, from), { message: `Could not open ${url}: net::ERR_CONNECTION_CLOSED.` }, from);
      assert.ok(site.ended >= 1, `${from}: no connection was ended`);
      const asks = from === "plain" ? [url, url] : [url];
      assert.deepEqual(relay.navigated().slice(since), asks, `${from}: asked for ${relay.navigated().length - since} times (the server got ${site.asked.join(" ") || "nothing"})`);
      if (from !== "plain") assert.deepEqual(site.asked, [`/${from}`], `${from}: the server got ${site.asked.join(" ")}, where the redirect's own request was to be cut`);
    }
  } finally {
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    site.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo records while it opens a page, and the browser's error page of a
// first try is in the tab for a moment before the page comes: no frame of
// it lands in the recording, with the page's answer 40 ms or 300 ms late.
// Each frame kept is read by ffmpeg and must show the page, whose ground is
// magenta; a frame of the error page, taken here in a tab of its own, is
// told apart by the same reading.
test("a demo's recording of a page asked for once more holds no frame of the browser's error page, with the page's answer 40 ms or 300 ms late", { skip: noBrowser || noOpenssl || (!findFfmpeg() && "no ffmpeg installed"), timeout: 240_000 }, async () => {
  const root = tempDir();
  const site = await closingSite(root);
  const ffmpeg = findFfmpeg();
  // The middle of a picture in JPEG, as ffmpeg reads it.
  const middle = (jpeg) => {
    const png = spawnSync(ffmpeg, ["-v", "error", "-i", "pipe:0", "-f", "image2pipe", "-c:v", "png", "-"], { input: jpeg, maxBuffer: 1 << 28 });
    assert.equal(png.status, 0, String(png.stderr));
    const picture = readPng(png.stdout);
    return picture.pixel(Math.floor(picture.width / 2), Math.floor(picture.height / 2));
  };
  setTimeLimit(220_000);
  let chrome = null;
  try {
    chrome = await launch({ args: ["--ignore-certificate-errors"] });
    chrome.guard = await guardFor(site.address);
    // The reading tells the error page from the page.
    const closed = await serve((req, res) => res.writeHead(200).end());
    const shut = new URL(closed.origin).port;
    closed.server.close();
    const probe = await openTab(chrome, DEVICES.desktop);
    try {
      chrome.guard = await guardFor(`http://127.0.0.1:${shut}/`);
      const { errorText } = await probe.send("Page.navigate", { url: `http://127.0.0.1:${shut}/` });
      assert.ok(errorText, "the closed port gave the error page");
      await sleep(500);
      const { data } = await probe.send("Page.captureScreenshot", { format: "jpeg", quality: 90 });
      assert.ok(!near(middle(Buffer.from(data, "base64")), MAGENTA, 40), "the error page reads as the page");
    } finally {
      await closeTab(chrome, probe);
      chrome.guard = await guardFor(site.address);
    }
    for (const late of [40, 300]) {
      const recorder = new Recorder(chrome, { dir: path.join(root, `frames-${late}`), base: site.address });
      fs.mkdirSync(path.join(root, `frames-${late}`), { recursive: true });
      await recorder.open();
      const asked = [];
      const send = recorder.tab.send;
      recorder.tab.send = (method, params, ...rest) => {
        if (method === "Page.navigate") asked.push(params.url);
        return send(method, params, ...rest);
      };
      Object.assign(site, { ended: 0, passed: 0, delay: late, cutting: () => asked.filter((url) => url === site.address).length < 2 });
      try {
        await recorder.run({ action: "visit", url: site.address });
        await recorder.hold(1);
        const { frames } = await recorder.finish();
        assert.ok(site.ended >= 1, `the first try was not cut (${late} ms)`);
        assert.deepEqual(asked, [site.address, site.address], `${late} ms`);
        assert.ok(frames.length > 0, `no frame was kept (${late} ms)`);
        for (const frame of frames) assert.ok(near(middle(fs.readFileSync(frame.file)), MAGENTA, 40), `${path.basename(frame.file)} is not the page (${late} ms)`);
      } finally {
        await recorder.close();
      }
    }
  } finally {
    if (chrome) await chrome.close();
    site.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The first frame of a screencast started anew can be one the browser has
// not drawn whole, and the page itself comes a moment later: on Chrome 155,
// with four demos at once on two cores, a black frame with a corner of a
// page drawn seconds before began a demo's recording of that page (see
// fresh() in record.js). The recorder starts on the last frame that comes
// within a moment of the first, also when the browser tells two in one read
// of the pipe, and on the first when no other comes, as from a page that
// holds still, without waiting longer than that moment; never on the frame
// it held from before the stream was started anew. Here frames given the
// same time are told in one read, each with a later timestamp. On the test's
// own clock (see helpers.js onTestClock()), where the moment is exact: the
// recorder starts 250 ms after the first frame came (SETTLE_MS in
// record.js), whatever came in it.
test("a demo's recording starts on the last frame that comes within a moment of the first of a stream started anew, and on the first when no other comes", { timeout: 30_000 }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  for (const [frames, taken] of [
    [[["partial", 0], ["page", 30]], "page"],
    [[["partial", 0], ["moving", 20], ["page", 60]], "page"],
    [[["partial", 0], ["page", 0]], "page"],
    [[["partial", 0], ["moving", 30], ["page", 30]], "page"],
    [[["still", 0]], "still"],
  ]) {
    const recorder = new Recorder({}, { dir: "unused", base: "https://acme.example/" });
    recorder.pending = { ts: 0, data: "before" };
    const sent = [];
    let firstAt = 0;
    recorder.tab = {
      send(method) {
        sent.push(method);
        if (method === "Page.startScreencast") {
          const reads = new Map();
          frames.forEach(([data, ms], i) => reads.set(ms, [...(reads.get(ms) || []), [data, i]]));
          for (const [ms, told] of reads) {
            setTimeout(() => {
              firstAt = firstAt || Date.now();
              told.forEach(([data, i]) => recorder.onFrame({ sessionId: 1, data, metadata: { timestamp: (Date.now() + i) / 1000 } }));
            }, ms);
          }
        }
        return Promise.resolve({});
      },
    };
    const end = await onTestClock(t, recorder.fresh());
    assert.equal(end.err, undefined, String(end.err));
    assert.equal(recorder.pending && recorder.pending.data, taken, frames.join(" "));
    assert.equal(Date.now() - firstAt, 250, `fresh() ended ${Date.now() - firstAt} ms after the first frame came`);
    assert.deepEqual(sent.filter((method) => method !== "Page.screencastFrameAck"), ["Page.stopScreencast", "Page.startScreencast"]);
  }
});

// What a tab's own listeners hear of a page asked for once more, in the real
// browser: the page's commit and its load event, and nothing of the error
// page that the first try left in the tab for a moment, which a second
// session of the same tab, one the kit does not keep anything from, hears.
// A visit takes the document of the first load event it hears for the
// page's (see visit() in shots.js), and its watch of failed moves the last
// one committed.
test("a tab's own listeners hear nothing of the browser's error page that a page asked for once more had in the tab", { skip: noBrowser || noOpenssl, timeout: 120_000 }, async () => {
  const root = tempDir();
  const site = await closingSite(root);
  setTimeLimit(100_000);
  let chrome = null;
  try {
    chrome = await launch({ args: ["--ignore-certificate-errors"] });
    chrome.guard = await guardFor(site.address);
    const tab = await openTab(chrome, DEVICES.desktop);
    const asked = [];
    const send = tab.send;
    tab.send = (method, params, ...rest) => {
      if (method === "Page.navigate") asked.push(params.url);
      return send(method, params, ...rest);
    };
    const heard = [];
    tab.on("Page.frameNavigated", ({ frame }) => !frame.parentId && heard.push(`commit ${frame.unreachableUrl ? `of an error page for ${frame.unreachableUrl}` : frame.url}`));
    tab.on("Page.loadEventFired", () => heard.push("load"));
    const { sessionId } = await chrome.browser.send("Target.attachToTarget", { targetId: tab.targetId, flatten: true });
    const watcher = chrome.browser.session(sessionId);
    const shown = [];
    watcher.on("Page.frameNavigated", ({ frame }) => !frame.parentId && shown.push(frame.url));
    await watcher.send("Page.enable");
    Object.assign(site, { ended: 0, passed: 0, delay: 300, cutting: () => asked.length < 2 });
    const nav = await navigate(tab, site.address);
    await sleep(500);
    assert.deepEqual(nav, { url: site.address, status: 200 });
    assert.deepEqual(asked, [site.address, site.address]);
    assert.deepEqual(shown, ["chrome-error://chromewebdata/", site.address], "what the second session heard");
    assert.deepEqual(heard, [`commit ${site.address}`, "load"]);
    const { result } = await tab.send("Runtime.evaluate", { expression: "document.title", returnByValue: true });
    assert.equal(result.value, "Opened 2 no referrer navigate");
    await closeTab(chrome, tab);
  } finally {
    if (chrome) await chrome.close();
    site.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page whose own style sheet, script, font or data its script builds its
// heading from is lost while it is read, as the browser's connection for it
// is closed under it, is not taken: its pictures would show it without its
// styles, without what its script draws, with its text in another font or
// without the heading drawn from that data, and no note, as a change of the
// machine's address gave them for a style sheet in the second try of a page
// asked for once more. Here the site's front ends every connection once the
// page was asked for, the file's and the one Chrome makes again by itself
// among them, and the browser tells net::ERR_CONNECTION_CLOSED: the run
// stops, naming the file, for the address given; a --page is left out, and
// a later window of the page, the phone's, is named in its notes. A picture
// of its own lost so leaves the page taken, its notes naming the picture. A
// page that lost one and then moved on by itself once it had loaded is
// taken as the page it moved to, whose own files came: its site's server,
// over HTTP/2, drops the file's connection each time it is asked for, and
// gives the next page.
test("a page that loses its own style sheet, script, font or data to a closed connection is not taken, as the address given, a --page or a later window, one that loses a picture so is taken with a note, and one that moved on from it once it had loaded is taken as the page it moved to", { skip: noBrowser || noOpenssl || (process.platform === "win32" && "the browser's stand-in is a shell script"), timeout: 420_000 }, () =>
  takingFiles(async ({ site, shots, reset, cutAfter }) => {
    const shown = { "style sheet": "the page without its styles", script: "the page without what that script does", font: "the page's text in another font", data: "the page without what its script draws from that data" };
    for (const kind of ["style sheet", "script", "font", "data"]) {
      reset({ kind, cutting: cutAfter("/") });
      await assert.rejects(shots(`cut-${kind}`), { message: `${site.address} lost its ${kind} ${site.file()} while it was taken (net::ERR_CONNECTION_CLOSED), so no screenshots were taken: taken without it, the pictures would show ${shown[kind]}. Try again, or check the page in a normal browser.` }, kind);
      assert.ok(site.ended >= 1, `the ${kind}'s connection was not ended`);
    }
    reset({ kind: "picture", cutting: cutAfter("/") });
    const picture = await shots("cut-picture");
    assert.ok(site.ended >= 1, "the picture's connection was not ended");
    assert.deepEqual(picture.manifest.pages.map((p) => [p.url, p.notes]), [[site.address, [`it lost its picture ${site.file()} while it was taken (net::ERR_CONNECTION_CLOSED): its screenshots may show it missing; run again to have it`]]]);
    reset({ kind: "picture", cutting: cutAfter("/", 2) });
    const phonePicture = await shots("phone-picture", { sizes: "desktop,mobile" });
    assert.deepEqual(phonePicture.manifest.pages[0].notes, [`mobile: it lost its picture ${site.file()} while it was taken (net::ERR_CONNECTION_CLOSED): its screenshots may show it missing; run again to have it`]);
    reset({ cutting: cutAfter("/p2") });
    const extra = await shots("page", { extra: ["/p2"] });
    assert.deepEqual(extra.manifest.pages.map((p) => p.url), [site.address]);
    assert.deepEqual(extra.manifest.skipped, [{ url: `${site.address}p2`, reason: `it lost its style sheet ${site.address}p2.css while it was taken (net::ERR_CONNECTION_CLOSED)` }]);
    reset({ cutting: cutAfter("/", 2) });
    const phone = await shots("phone", { sizes: "desktop,mobile" });
    assert.deepEqual(phone.manifest.pages[0].notes, [`mobile could not be taken: it lost its style sheet ${site.file()} while it was taken (net::ERR_CONNECTION_CLOSED)`]);
    reset({ h2: true, moves: true });
    const moved = await shots("moved");
    assert.ok(site.asked.includes("/s.css") && site.asked.includes("/plain"), `the server was asked for ${site.asked.join(" ")}`);
    assert.deepEqual(moved.manifest.pages.map((p) => [p.title, p.notes]), [["Plain", [`opened ${site.address}, which moved on to ${site.address}plain once it had loaded`]]]);
    // An address given deeper than the home page that loses its own style
    // sheet so (EWORDS-1; the site drops the file of /p2 alone): with more
    // than one page, the run starts at the home page and opens that address
    // as it opens a --page, so it is left out with the reason, as a --page
    // is. With a --page taken the run ends well; with none, it fails, naming
    // the address, with no words to try again. With one page the run starts
    // at that address, and it stops the run with the words to try again.
    const p2 = `${site.address}p2`;
    const lost = `it lost its style sheet ${site.address}p2.css while it was taken (net::ERR_CONNECTION_CLOSED)`;
    reset({ h2: true, drops: "p2" });
    await assert.rejects(shots("deeper", { address: p2, pages: 2 }), { message: `${p2} was asked for but not taken: ${lost}. No screenshots were saved.` });
    reset({ h2: true, drops: "p2" });
    const deeper = await shots("deeper-page", { address: p2, pages: 2, extra: ["/plain"] });
    assert.deepEqual(deeper.manifest.pages.map((p) => p.url), [site.address, `${site.address}plain`]);
    assert.deepEqual(deeper.manifest.skipped, [{ url: p2, reason: lost }]);
    assert.ok(deeper.manifest.notes.includes(`${p2} was asked for but not taken: ${lost}.`), deeper.manifest.notes.join("\n"));
    reset({ h2: true, drops: "p2" });
    await assert.rejects(shots("deeper-one", { address: p2 }), { message: `${p2} lost its style sheet ${site.address}p2.css while it was taken (net::ERR_CONNECTION_CLOSED), so no screenshots were taken: taken without it, the pictures would show the page without its styles. Try again, or check the page in a normal browser.` });
  }),
);

// A window after the first, a --page and the home page's version in the
// language asked for that fail for a reason of their own late in the run are
// told in that reason, as at any other time, and the run's notes say nothing
// of its time (see others() and takeShots() in shots.js): told by the time
// left as they failed, each read as left out for time, with the words to give
// more, which more time would not have mended, and the --page was not among
// the pages left out. Each here loses its own style sheet to a connection
// closed under it, as above, and the run's time is set, as the run opens it,
// to a moment more than the part of the run that a window is started with,
// 26.7 s of a run given 120 s (see reserveOf() in shots.js), so it fails with
// less than that left.
test("a window after the first, a --page and the home page's version in the language asked for that fail on their own late in the run are told in their own words, not as left out for time", { skip: noBrowser || noOpenssl || (process.platform === "win32" && "the browser's stand-in is a shell script"), timeout: 300_000 }, () =>
  takingFiles(async ({ site, shots, reset, cutAfter }) => {
    const late = (opening) => (line) => line === opening && setTimeLimit(Math.round((30_000 * 120_000) / 135_000) + 300);
    try {
      reset({ cutting: cutAfter("/", 2) });
      const phone = await shots("late-phone", { sizes: "desktop,mobile", log: late("01 home  mobile") });
      assert.deepEqual(phone.manifest.pages[0].shots.map((shot) => shot.size), ["desktop"]);
      assert.deepEqual(phone.manifest.pages[0].notes, [`mobile could not be taken: it lost its style sheet ${site.file()} while it was taken (net::ERR_CONNECTION_CLOSED)`]);
      assert.deepEqual(phone.manifest.notes, []);
      reset({ cutting: cutAfter("/p2") });
      const extra = await shots("late-page", { extra: ["/p2"], log: late(`Opening ${site.address}p2`) });
      const lost = `it lost its style sheet ${site.address}p2.css while it was taken (net::ERR_CONNECTION_CLOSED)`;
      assert.deepEqual(extra.manifest.pages.map((p) => p.url), [site.address]);
      assert.deepEqual(extra.manifest.skipped, [{ url: `${site.address}p2`, reason: lost }]);
      assert.deepEqual(extra.manifest.notes, [`${site.address}p2 was asked for but not taken: ${lost}.`]);
      reset({ alternate: true, cutting: cutAfter("/p2") });
      const turkish = await shots("late-alternate", { pages: 2, lang: "tr", log: late(`Opening its tr version, ${site.address}p2`) });
      assert.ok(site.asked.includes("/p2"), `the server was asked for ${site.asked.join(" ")}`);
      assert.deepEqual(turkish.manifest.pages.map((p) => p.url), [site.address]);
      assert.deepEqual(turkish.manifest.notes, [`The home page names its tr version at ${site.address}p2, which was left out (${lost}), and the home page was taken with tr as the browser's language.`]);
    } finally {
      site.alternate = false;
      setTimeLimit(120_000);
    }
  }),
);

// A page's own style sheet, script, font or data that the site itself does
// not give, as one whose connection it ends once asked over HTTP/1.1
// (net::ERR_EMPTY_RESPONSE), leaves the page taken with a note, and so does
// one on the host the kit opens nothing on, in the kit's words; a script
// or data that answers 404, which every visitor gets, leaves it taken with
// none, and a style sheet or a font with the note that it is missing. A
// picture the site does not give so is what every visitor gets too: no note.
test("a page whose own style sheet, script, font or data the site does not give, or that is on the host the kit opens nothing on, is taken with a note, and so is one whose style sheet or font answered 404, and a script or data answered 404, or a picture the site does not give, has none", { skip: noBrowser || noOpenssl || (process.platform === "win32" && "the browser's stand-in is a shell script"), timeout: 300_000 }, () =>
  takingFiles(async ({ site, shots, reset }) => {
    const maybe = { "style sheet": "lack styles it asks for", script: "lack what that script does", font: "show the page's text in another font", data: "lack what its script draws from that data" };
    for (const kind of ["style sheet", "script", "font", "data"]) {
      reset({ kind, sheet: "ends" });
      const ends = await shots(`ends-${kind}`);
      assert.deepEqual(ends.manifest.pages[0].notes, [`its ${kind} ${site.file()} did not load (net::ERR_EMPTY_RESPONSE): its pictures may ${maybe[kind]}`], kind);
    }
    reset({ kind: "picture", sheet: "ends" });
    const endsPicture = await shots("ends-picture");
    assert.ok(site.asked.includes("/s.png"), "the picture was asked for");
    assert.deepEqual(endsPicture.manifest.pages[0].notes, []);
    reset({ sheet: "missing" });
    const missing = await shots("missing");
    const gone = (url) => `its style sheet ${url} is missing: it answered 404, and its pictures show the page without it`;
    assert.deepEqual(missing.manifest.pages[0].notes, [gone(site.file())]);
    assert.ok(site.asked.includes("/s.css"), "the sheet was asked for");
    // From another origin the browser keeps such an answer from the page and
    // tells it as a failure, with the status apart.
    for (const kind of ["style sheet", "script", "font", "data"]) {
      reset({ kind, sheet: "missing", at: "other" });
      const other = await shots(`missing-other-${kind}`);
      const notes = { "style sheet": [gone(site.file())], font: [`its font "Kit" is missing: ${site.file()} answered 404, and words set in it stand in another font`] }[kind] || [];
      assert.deepEqual(other.manifest.pages[0].notes, notes, kind);
      assert.ok(site.asked.some((url) => /^\/s\.(css|js|woff2|json)$/.test(url)), `the ${kind} was asked for`);
    }
    reset({ at: "kept" });
    const kept = await shots("kept");
    assert.deepEqual(kept.manifest.pages[0].notes, [`its style sheet https://update.googleapis.com/s.css did not load: it is ${KEPT_OUT}, and its pictures may lack styles it asks for`]);
  }),
);

// The same in a demo, which answers for every page its video shows: one
// that loses a page's own style sheet, script, font or data to a closed
// connection makes no demo, also when it went on to another page once the
// video had shown that one, and one whose file the site does not give, or
// that is on the host the kit opens nothing on, is recorded, its notes
// naming the file. One that loses a picture of a page's own so is
// recorded, its notes naming the picture.
test("a demo that loses a page's own style sheet, script, font or data to a closed connection makes no demo, also after it went on to another page, and one whose file the site does not give, or that is on the host the kit opens nothing on, or that loses a picture so, is recorded with a note", { skip: noBrowser || noOpenssl, timeout: 300_000 }, async () => {
  const root = tempDir();
  const site = await closingSite(root);
  const shown = { "style sheet": "the page without its styles", script: "the page without what that script does", font: "the page's text in another font", data: "the page without what its script draws from that data" };
  const reset = (more) => Object.assign(site, { asked: [], ended: 0, passed: 0, sheet: "magenta", kind: "style sheet", at: "", moves: false, h2: false, cutting: () => false, ...more });
  const cutAfterPage = () => site.asked.includes("/");
  let chrome = null;
  try {
    setTimeLimit(250_000);
    chrome = await launch({ args: ["--ignore-certificate-errors"] });
    chrome.guard = await guardFor(site.address);
    // Records the steps, each step's `after` once it is done, and hands the
    // recorder to check before it is closed.
    const record = async (name, steps, check) => {
      fs.mkdirSync(path.join(root, name), { recursive: true });
      const recorder = new Recorder(chrome, { dir: path.join(root, name), base: site.address });
      await recorder.open();
      try {
        for (const { after, ...step } of steps) {
          await recorder.run(step);
          if (after) after();
        }
        await check(recorder);
      } finally {
        await recorder.close();
      }
    };
    for (const kind of ["style sheet", "script", "font", "data"]) {
      reset({ kind, cutting: cutAfterPage });
      await record(`cut-${kind}`, [{ action: "visit", url: site.address }], (recorder) => endsAsClosed(recorder.finish(), `${site.address} lost its ${kind} ${site.file()} while it was recorded (net::ERR_CONNECTION_CLOSED), so no demo was recorded: recorded without it, the video would show ${shown[kind]}. Try again, or check the page in a normal browser.`, kind));
      assert.ok(site.ended >= 1, `the ${kind}'s connection was not ended`);
    }
    reset({ kind: "picture", cutting: cutAfterPage });
    await record("cut-picture", [{ action: "visit", url: site.address }], async (recorder) => {
      const take = await recorder.finish();
      assert.deepEqual(asClosed([take.lost, take.pictures]), [[], [{ url: site.file(), kind: "picture", error: "net::ERR_CONNECTION_CLOSED", page: site.address }]]);
      assert.deepEqual(asClosed(refusalNotes(take)), [`${site.address} lost its picture ${site.file()} while it was recorded (net::ERR_CONNECTION_CLOSED): the video may show it missing. Run the demo again to have it.`]);
    });
    assert.ok(site.ended >= 1, "the picture's connection was not ended");
    // A page that came whole after the one that lost its sheet.
    reset({ cutting: cutAfterPage });
    await record("cut-then-plain", [{ action: "visit", url: site.address, after: () => (site.cutting = () => false) }, { action: "visit", url: `${site.address}plain` }], (recorder) => endsAsClosed(recorder.finish(), `${site.address} lost its style sheet ${site.file()} while it was recorded (net::ERR_CONNECTION_CLOSED), so no demo was recorded: recorded without it, the video would show the page without its styles. Try again, or check the page in a normal browser.`));
    assert.ok(site.asked.includes("/plain"), "the second page was not asked for");
    reset({ sheet: "ends" });
    await record("ends", [{ action: "visit", url: site.address }], async (recorder) => {
      const take = await recorder.finish();
      assert.deepEqual(take.lost, [{ url: site.file(), kind: "style sheet", error: "net::ERR_EMPTY_RESPONSE", page: site.address }]);
      assert.deepEqual(refusalNotes(take), [`The style sheet ${site.file()} of ${site.address} did not load (net::ERR_EMPTY_RESPONSE): the video may lack styles it asks for.`]);
    });
    reset({ at: "kept" });
    await record("kept", [{ action: "visit", url: site.address }], async (recorder) => {
      const take = await recorder.finish();
      assert.deepEqual(take.lost, [{ url: "https://update.googleapis.com/s.css", kind: "style sheet", why: KEPT_OUT, page: site.address }]);
      assert.deepEqual(refusalNotes(take), [`The style sheet https://update.googleapis.com/s.css of ${site.address} did not load: it is ${KEPT_OUT}, and the video may lack styles it asks for.`]);
    });
  } finally {
    if (chrome) await chrome.close();
    site.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A demo answers only for the pages its video shows (see finish() in
// record.js). A page the demo makes ready off camera that sends itself on
// to another one meanwhile is not in the video, which shows the page it
// went to (see ready()). Here the page the demo starts at moves on by its
// own script at the first turn of the mouse wheel, which the recorder gives
// as it walks the page it makes ready, and its site's server, over HTTP/2,
// drops the connection of a file of a page's own. When the start page loses
// its style sheet or a picture so, the demo is made and its notes name
// neither the file nor that page, though the tab's watch heard the loss;
// when the page it went to loses its style sheet so, the demo stops, as it
// does for a page it opened itself. A page the back/forward cache brings
// back is the document it was (see watchFiles() in page.js).
test("a demo whose start page loses its style sheet or a picture to a closed connection and sends itself on while it is made ready is made with no note of it, and one whose page it sent itself to loses its style sheet so makes no demo, and a page the back/forward cache brings back keeps the files it lost", { skip: noBrowser || noOpenssl, timeout: 300_000 }, async () => {
  const root = tempDir();
  const site = await closingSite(root);
  const reset = (more) => Object.assign(site, { asked: [], ended: 0, passed: 0, sheet: "magenta", kind: "style sheet", at: "", moves: "wheel", movesTo: "/plain", h2: true, drops: "", cutting: () => false, ...more });
  // Every document the tab had, the start page's included.
  const every = { has: () => true };
  let chrome = null;
  try {
    setTimeLimit(250_000);
    chrome = await launch({ args: ["--ignore-certificate-errors"] });
    chrome.guard = await guardFor(site.address);
    // Records a visit to the start page, and hands the recorder to check
    // before it is closed.
    const record = async (name, check) => {
      fs.mkdirSync(path.join(root, name), { recursive: true });
      const recorder = new Recorder(chrome, { dir: path.join(root, name), base: site.address });
      await recorder.open();
      try {
        await recorder.run({ action: "visit", url: site.address });
        await check(recorder);
      } finally {
        await recorder.close();
      }
    };
    for (const [kind, file] of [["style sheet", "/s.css"], ["picture", "/s.png"]]) {
      reset({ kind });
      await record(`start-${kind}`, async (recorder) => {
        const take = await recorder.finish();
        assert.deepEqual(recorder.pages.map((page) => [page.url, page.title]), [[`${site.address}plain`, "Plain"]], kind);
        assert.deepEqual([take.lost, take.pictures, refusalNotes(take)], [[], [], []], kind);
        assert.deepEqual([...recorder.files.lost(every), ...recorder.files.pictures(every)], [{ url: site.file(), kind, error: "net::ERR_CONNECTION_CLOSED", page: site.address }], kind);
      });
      assert.ok(site.asked.includes(file) && site.asked.includes("/plain"), `the server was asked for ${site.asked.join(" ")}`);
    }
    reset({ movesTo: "/p2", drops: "p2" });
    await record("to-p2", (recorder) => assert.rejects(recorder.finish(), { message: `${site.address}p2 lost its style sheet ${site.address}p2.css while it was recorded (net::ERR_CONNECTION_CLOSED), so no demo was recorded: recorded without it, the video would show the page without its styles. Try again, or check the page in a normal browser.` }));
    assert.ok(site.asked.includes("/s.css") && site.asked.includes("/p2.css"), `the server was asked for ${site.asked.join(" ")}`);
    // The tab's watch alone: the start page loses its style sheet so and
    // stays, the tab goes on to /plain by the page's own script, which keeps
    // the start page in its history, and back. Brought back by the
    // back/forward cache, as Chrome 155 brings it, the start page is the
    // document it was, and the style sheet it lost is its own again; loaded
    // anew, it loses it anew.
    reset({});
    const tab = await openTab(chrome, { width: 1600, height: 900, scale: 1, mobile: false, touch: false, agent: "desktop" });
    try {
      const types = [];
      let loads = 0;
      tab.on("Page.frameNavigated", (p) => {
        if (p.frame && !p.frame.parentId) types.push(p.type);
      });
      tab.on("Page.loadEventFired", () => loads++);
      await watchRequests(tab);
      const files = watchFiles(tab);
      const until = async (done) => {
        for (const end = Date.now() + 20_000; !done() && Date.now() < end; ) await sleep(50);
      };
      await navigate(tab, site.address);
      await tab.send("Runtime.evaluate", { expression: 'location.href = "/plain"' });
      await until(() => types.length >= 2 && loads >= 2);
      await tab.send("Runtime.evaluate", { expression: "history.back()" });
      await until(() => types.length >= 3 && files.lost().length > 0);
      assert.deepEqual(files.lost(), [{ url: site.file(), kind: "style sheet", error: "net::ERR_CONNECTION_CLOSED", page: site.address }], `the tab's documents came as ${types.join(", ")}`);
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    if (chrome) await chrome.close();
    site.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page a demo's click brings back with history.back(), for which Chrome
// 155 tells no Page.frameRequestedNavigation, is taken as a page a click
// opened (see onDocument() and back() in record.js): it is made ready off
// camera, with the consent banner of a tool the clean-up knows and what
// hide names hidden and the page at its top, then comes in with a
// crossfade, and steps.json's pages list it under the title it has then.
// Every frame the video keeps from the click on is read by ffmpeg: none
// shows the banner, magenta across the screen's foot, or the box hide
// names, green at the top. Here the start page sends itself on to the next
// page by its own script at the first turn of the mouse wheel, which the
// recorder gives as it makes the page ready, so the start page is in the
// tab's history, not cleaned and not in the video, until the next page's
// button runs history.back(). The back/forward cache brings it back,
// scrolled where the walk left it. Sent with Cache-Control: no-store before
// the next page changes a cookie, it is loaded anew, as Chrome 155 keeps
// such a page out of that cache, and its script sends it on again as it is
// made ready, so the page it goes to comes in. A shop page shown first is
// loaded anew so after the cart set its cookie, under another title. And a
// page that goes back so while it is made ready gives way to the page it
// went back to, and is not listed: the video never shows it.
test("a page a demo's click brings back with history.back(), from the back/forward cache or loaded anew, is made ready off camera with its banner and what hide names hidden, comes in with a crossfade under the title it has then, and a page that goes back while it is made ready gives way to the page it went back to", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 240_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const noStore = { ...html, "Cache-Control": "no-store" };
  const tall = '<div style="height:1400px"></div>';
  const banner = '<div id="onetrust-banner-sdk" style="position:fixed;left:0;right:0;bottom:0;height:200px;background:#f0f;z-index:9">We use cookies</div>';
  const box = '<div class="chat" style="position:absolute;left:0;top:300px;width:400px;height:200px;background:#0f0">Chat</div>';
  const back = '<button id="back" onclick="history.back()" style="font-size:40px">Back</button>';
  const { server, origin } = await serve((req, res) => {
    const items = /items=(\d+)/.exec(req.headers.cookie || "");
    if (req.url === "/start" || req.url === "/start-no-store") {
      const next = req.url === "/start" ? "/plain" : "/plain-cookie";
      return res.writeHead(200, next === "/plain" ? html : noStore).end(page("Start", `<h1>Start</h1>${banner}${box}${tall}<script>addEventListener("wheel", () => { location.href = "${next}"; }, { once: true });</script>`));
    }
    if (req.url === "/plain" || req.url === "/plain-cookie") return res.writeHead(200, html).end(page("Plain", `<h1>Plain</h1>${back}${tall}${req.url === "/plain" ? "" : '<script>document.cookie = "seen=" + Date.now();</script>'}`));
    if (req.url === "/shop") return res.writeHead(200, noStore).end(page(items ? `Shop (${items[1]} in the cart)` : "Shop", `<h1>Shop</h1>${banner}${box}${tall}`));
    if (req.url === "/cart") return res.writeHead(200, { ...html, "Set-Cookie": "items=1; Path=/" }).end(page("Cart", `<h1>Cart</h1>${back}${tall}`));
    if (req.url === "/away") return res.writeHead(200, html).end(page("Away", `<h1>Away</h1>${tall}<script>addEventListener("wheel", () => history.back(), { once: true });</script>`));
    res.writeHead(404).end("not found");
  });
  const ffmpeg = findFfmpeg();
  // A frame in JPEG as ffmpeg reads it: its colour at the screen's foot,
  // where the banner is, and where the box is, near the top.
  const colours = (file) => {
    const png = spawnSync(ffmpeg, ["-v", "error", "-i", file, "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 1 << 28 });
    assert.equal(png.status, 0, String(png.stderr));
    const picture = readPng(png.stdout);
    return { foot: picture.pixel(Math.floor(picture.width / 2), picture.height - 10), box: picture.pixel(Math.floor(picture.width * 0.1), Math.floor(picture.height * 0.4)) };
  };
  const root = tempDir();
  setTimeLimit(230_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    // Records the steps in a tab of their own, hide naming the box, and
    // hands back the steps' records, the recorder's pages, steps.json's
    // pages, take.urls, the kinds of the tab's documents as they came, what
    // the page shows after the click (the banner, the box and how far it is
    // scrolled), and the colours of every frame kept from the click on.
    const record = async (steps) => {
      const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/`, hide: [".chat"] });
      await recorder.open();
      const kinds = [];
      recorder.tab.on("Page.frameNavigated", (p) => {
        if (p.frame && !p.frame.parentId) kinds.push(`${p.type} ${at(p.frame.url)}`);
      });
      try {
        const records = [];
        let shown = null;
        for (const step of steps) {
          records.push(await recorder.run(step));
          if (step.action === "click") shown = await recorder.eval(`(() => { const shown = (css) => { const el = document.querySelector(css); return el ? getComputedStyle(el).display : "gone"; }; return { banner: shown("#onetrust-banner-sdk"), box: shown(".chat"), y: Math.round(scrollY) }; })()`);
        }
        const take = await recorder.finish();
        const entries = pageEntries(take, { fps: take.fps, frames: Math.round(take.duration * take.fps) });
        const urls = take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]);
        const click = records.find((one) => one.pressed !== undefined);
        const after = click ? take.frames.filter((frame) => frame.v >= click.pressed).map((frame) => ({ v: Math.round(frame.v * 1000) / 1000, ...colours(frame.file) })) : [];
        return { records, click, shown, after, kinds, pages: recorder.pages.map((one) => [at(one.url), one.title]), entries: entries.map((one) => [at(one.url), one.title]), urls, why: `the tab's documents came as ${kinds.join(", ")}; take.urls ${JSON.stringify(urls)}` };
      } finally {
        await recorder.close();
      }
    };
    // The tab's last documents came as the case says, the page made ready
    // shows what it is to show at its top and came in where the page
    // before left, and no frame from the click on shows the banner or the
    // box.
    const cameBack = (got, name, kinds, shown) => {
      assert.deepEqual(got.kinds.slice(-kinds.length), kinds, `${name}: ${got.why}`);
      assert.deepEqual(got.shown, { ...shown, y: 0 }, `${name}: ${got.why}`);
      const came = got.urls[got.urls.length - 1];
      assert.ok(Math.abs(came[0] - got.click.end) < 0.002, `${name}: the click from ${got.click.start} to ${got.click.end}; ${got.why}`);
      assert.ok(got.after.some((frame) => frame.v >= came[0]), `${name}: no frame kept of the page that came; ${got.why}`);
      const seen = got.after.filter((frame) => near(frame.foot, MAGENTA, 60) || near(frame.box, [0, 255, 0], 60));
      assert.deepEqual(seen, [], `${name}: frames from the click on show the banner or the box; ${got.why}`);
    };
    const hidden = { banner: "none", box: "none" };
    const cached = await record([{ action: "visit", url: "/start" }, { action: "click", target: { css: "#back" }, zoom: false }, { action: "wait", seconds: 1 }]);
    cameBack(cached, "/start", ["Navigation /plain", "BackForwardCacheRestore /start"], hidden);
    assert.deepEqual(cached.entries, [["/plain", "Plain"], ["/start", "Start"]], cached.why);
    assert.deepEqual([at(cached.click.url), at(cached.click.opened), cached.pages], ["/plain", "/start", [["/plain", "Plain"], ["/start", "Start"]]], cached.why);
    // Loaded anew, the start page's own script sends it on again as it is
    // made ready, as at its first visit: the page it goes to is made ready
    // and comes in, and no frame shows the start page as it came.
    const anew = await record([{ action: "visit", url: "/start-no-store" }, { action: "click", target: { css: "#back" }, zoom: false }, { action: "wait", seconds: 1 }]);
    cameBack(anew, "/start-no-store", ["Navigation /start-no-store", "Navigation /plain-cookie"], { banner: "gone", box: "gone" });
    assert.deepEqual(anew.entries, [["/plain-cookie", "Plain"]], anew.why);
    assert.deepEqual([at(anew.click.url), at(anew.click.opened), anew.pages], ["/plain-cookie", "/plain-cookie", [["/plain-cookie", "Plain"], ["/plain-cookie", "Plain"]]], anew.why);
    const shop = await record([{ action: "visit", url: "/shop" }, { action: "visit", url: "/cart" }, { action: "click", target: { css: "#back" }, zoom: false }, { action: "wait", seconds: 1 }]);
    cameBack(shop, "/shop", ["Navigation /cart", "Navigation /shop"], hidden);
    assert.deepEqual(shop.entries, [["/shop", "Shop"], ["/cart", "Cart"], ["/shop", "Shop (1 in the cart)"]], shop.why);
    assert.deepEqual([at(shop.click.url), at(shop.click.opened), shop.pages], ["/cart", "/shop", [["/shop", "Shop"], ["/cart", "Cart"], ["/shop", "Shop (1 in the cart)"]]], shop.why);
    const got = await record([{ action: "visit", url: "/plain" }, { action: "visit", url: "/away" }]);
    assert.deepEqual([got.entries, got.pages, at(got.records[1].url)], [[["/plain", "Plain"]], [["/plain", "Plain"], ["/plain", "Plain"]], "/plain"], got.why);
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page the back/forward cache brings back after a request of the page's
// that led nowhere, here an address answered 204, which loads nothing, is
// no request's page (see onDocument() in record.js): it is made ready off
// camera and comes in as one a click on the site's own Back button brings.
// Here a click's script asks for such an address and goes back 0.7 s
// later, to a start page that sent itself on while it was made ready, so it
// comes back with its banner and scrolled where the walk left it. The
// click's wait for its page ends at the answer 204 (see NO_DOCUMENT in
// record.js), so the page comes in at the end of the click's step or of
// the wait after it, where it is heard; with the wait ended by the page the
// cache brought back, the click's step opened it. And a page that does the
// same at the first turn of the mouse wheel goes back while it is made
// ready: the page before is made ready in its place, within the time a page
// takes, where it waited 40 s for the request to load something.
test("a page the back/forward cache brings back after a request of the page's that led nowhere is made ready and comes in, after a click and while a page is made ready", { skip: noBrowser, timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const tall = '<div style="height:1400px"></div>';
  const banner = '<div id="onetrust-banner-sdk" style="position:fixed;left:0;right:0;bottom:0;height:200px;background:#f0f;z-index:9">We use cookies</div>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/start") return res.writeHead(200, html).end(page("Start", `<h1>Start</h1>${banner}${tall}<script>addEventListener("wheel", () => { location.href = "/plain"; }, { once: true });</script>`));
    if (req.url === "/plain") return res.writeHead(200, html).end(page("Plain", `<h1>Plain</h1><button id="go" onclick="location.href = '/nocontent'; setTimeout(() => history.back(), 700);" style="font-size:40px">Go</button>${tall}`));
    if (req.url === "/gone") return res.writeHead(200, html).end(page("Gone", `<h1>Gone</h1>${tall}<script>addEventListener("wheel", () => { location.href = "/nocontent"; setTimeout(() => history.back(), 300); }, { once: true });</script>`));
    if (req.url === "/nocontent") return res.writeHead(204).end();
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    // Records the steps in a tab of their own, and hands back the steps'
    // records and how long each took, the banner and how far the page is
    // scrolled at the end, steps.json's pages, the tab's requests and
    // documents as they came, and the last of its documents.
    const record = async (steps) => {
      const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
      await recorder.open();
      const kinds = [];
      let last = "";
      recorder.tab.on("Page.frameRequestedNavigation", (p) => kinds.push(`asked ${at(p.url)}`));
      recorder.tab.on("Page.frameNavigated", (p) => {
        if (p.frame && !p.frame.parentId) kinds.push((last = `${p.type} ${at(p.frame.url)}`));
      });
      try {
        const records = [];
        const took = [];
        for (const step of steps) {
          const started = Date.now();
          records.push(await recorder.run(step));
          took.push(Date.now() - started);
        }
        const shown = await recorder.eval(`(() => { const el = document.querySelector("#onetrust-banner-sdk"); return { banner: el ? getComputedStyle(el).display : "gone", y: Math.round(scrollY) }; })()`);
        const take = await recorder.finish();
        const entries = pageEntries(take, { fps: take.fps, frames: Math.round(take.duration * take.fps) }).map((one) => [at(one.url), one.title]);
        const urls = take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]);
        return { records, took, shown, entries, kinds, last, why: `the tab's requests and documents came as ${kinds.join(", ")}; take.urls ${JSON.stringify(urls)}; the steps took ${took.join(", ")} ms` };
      } finally {
        await recorder.close();
      }
    };
    const clicked = await record([{ action: "visit", url: "/start" }, { action: "click", target: { css: "#go" }, zoom: false }, { action: "wait", seconds: 1 }, { action: "wait", seconds: 1 }]);
    assert.deepEqual([clicked.kinds.includes("asked /nocontent"), clicked.last], [true, "BackForwardCacheRestore /start"], clicked.why);
    assert.deepEqual([clicked.shown, clicked.entries], [{ banner: "none", y: 0 }, [["/plain", "Plain"], ["/start", "Start"]]], clicked.why);
    assert.deepEqual(clicked.records.slice(1, 3).map((one) => one.opened).filter(Boolean).map(at), ["/start"], clicked.why);
    const visited = await record([{ action: "visit", url: "/plain" }, { action: "visit", url: "/gone" }]);
    assert.deepEqual([visited.kinds.includes("asked /nocontent"), visited.last], [true, "BackForwardCacheRestore /plain"], visited.why);
    assert.deepEqual([visited.entries, at(visited.records[1].url)], [[["/plain", "Plain"]], "/plain"], visited.why);
    // The visit to /gone took 8.9 s here (a load of about 20), where it waited
    // 40 s for the request to load something: 35 s holds on a machine nearly
    // four times slower.
    assert.ok(visited.took[1] < 35_000, `the visit to /gone waited for its request: ${visited.why}`);
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page a demo's click brings back with history.back() that fails now is
// held to what a page a link opens is held to (see back() in record.js):
// one that answers 500 the second time stops the demo with "<url> answered
// 500.", and one whose server ends the connection the second time, which
// the browser shows as its error page, with "<url> could not be opened.".
// Each is sent with Cache-Control: no-store and the next page sets a
// cookie, so Chrome 155 loads it anew.
test("a page a demo's click brings back with history.back() that answers 500 now, or that the browser cannot open now, stops the demo as a link to it would", { skip: noBrowser, timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const noStore = { ...html, "Cache-Control": "no-store" };
  const tall = '<div style="height:1400px"></div>';
  const asked = {};
  const { server, origin } = await serve((req, res) => {
    const n = (asked[req.url] = (asked[req.url] || 0) + 1);
    if (req.url === "/e500") return res.writeHead(n === 1 ? 200 : 500, noStore).end(page(n === 1 ? "E500" : "Server error", `<h1>${n === 1 ? "E500" : "Server error"}</h1>${tall}`));
    if (req.url === "/econn") {
      if (n === 1) return res.writeHead(200, noStore).end(page("Econn", `<h1>Econn</h1>${tall}`));
      return req.socket.destroy();
    }
    if (req.url === "/cookie") return res.writeHead(200, html).end(page("Cookie", `<h1>Cookie</h1><button id="back" onclick="history.back()" style="font-size:40px">Back</button>${tall}<script>document.cookie = "seen=" + Date.now() + "; path=/";</script>`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    for (const [first, words] of [["/e500", `${origin}/e500 answered 500.`], ["/econn", `${origin}/econn could not be opened.`]]) {
      const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
      await recorder.open();
      const kinds = [];
      recorder.tab.on("Page.frameNavigated", (p) => {
        if (p.frame && !p.frame.parentId) kinds.push(`${p.type} ${String(p.frame.url).replace(origin, "")}`);
      });
      try {
        await recorder.run({ action: "visit", url: first });
        await recorder.run({ action: "visit", url: "/cookie" });
        let stopped = null;
        try {
          await recorder.run({ action: "click", target: { css: "#back" }, zoom: false });
        } catch (err) {
          stopped = err;
        }
        const why = `${first}: the tab's documents came as ${kinds.join(", ")}`;
        assert.equal(stopped ? stopped.message : "the demo went on", words, why);
        assert.ok(asked[first] >= 2, why);
      } finally {
        await recorder.close();
      }
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A move of the tab's history within the page, as a click whose script goes
// back past the entry the page added with pushState, brings no page (see
// Page.frameStartedNavigating in open() in record.js, and onView()): it is
// not waited for, and the recording goes on in the window it was in, with
// no cut. Taken as a move, it would stop the video at the click, wait for
// a page that never comes and start a window anew with a fade.
test("a click whose script goes back within the page is not waited for: the recording goes on in its window", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/within") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Within", '<h1>Within</h1><button id="back" onclick="history.back()" style="font-size:40px">Back</button><div style="height:1400px"></div><script>history.pushState({}, "", "#later");</script>'));
  });
  const root = tempDir();
  setTimeLimit(110_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    try {
      await recorder.run({ action: "visit", url: "/within" });
      assert.equal(recorder.url, `${origin}/within#later`);
      const [windows, cuts] = [recorder.windows.length, recorder.take.cuts.length];
      const record = await recorder.run({ action: "click", target: { css: "#back" }, zoom: false });
      assert.equal(recorder.url, `${origin}/within`, "the page went back within itself");
      assert.deepEqual([recorder.windows.length, recorder.take.cuts.length, recorder.navAt, record.opened], [windows, cuts, 0, undefined]);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A click whose script goes back to a page the back/forward cache keeps
// shows the click: the page before stays up NAV_HOLD after the press, as
// after a click on a link, before the page comes in made ready (see
// follow() in record.js). Followed as a move of the tab's history, the
// video stopped at the move, a few ms after the press, and the cache's page
// came in at once, where heard of only as it came, with the window live,
// it had come in NAV_HOLD after the press (see onDocument()).
test("a click that goes back to a page the back/forward cache keeps shows the click before that page comes in", { skip: noBrowser, timeout: 120_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/kept") return res.writeHead(200, html).end(page("Kept", '<h1>Kept</h1><div style="height:1400px"></div>'));
    if (req.url === "/next") return res.writeHead(200, html).end(page("Next", '<h1>Next</h1><button id="back" onclick="history.back()" style="font-size:40px">Back</button><div style="height:1400px"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(110_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const kinds = [];
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) kinds.push(`${p.type} ${String(p.frame.url).replace(origin, "")}`);
    });
    try {
      await recorder.run({ action: "visit", url: "/kept" });
      await recorder.run({ action: "visit", url: "/next" });
      const record = await recorder.run({ action: "click", target: { css: "#back" }, zoom: false });
      assert.equal(kinds.at(-1), "BackForwardCacheRestore /kept", kinds.join(", "));
      assert.equal(record.opened, `${origin}/kept`);
      const pressed = recorder.take.clicks.at(-1).t;
      const came = recorder.take.urls.at(-1);
      assert.equal(came.url, `${origin}/kept`);
      assert.ok(came.t - pressed >= NAV_HOLD, `the page came in ${came.t - pressed} s after the press`);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page the tab's history brings back once the last step has ended, as one
// a page's own timer goes back to, is judged at the demo's end, before the
// video is taken (see ending() in record.js): one that cannot be opened
// stops the demo in its words, and one that answers comes in and is shown.
// The test goes back itself once the click, the last step, has ended, and
// waits for the recorder to hear of the move. With the end before, the page
// shown last lingered and the video was taken as it stood: both pages were
// left out of it, and the demo was saved without a word. A page the cache
// brought back, heard of before the end holds anything, is judged as well.
test("a page the tab's history brings back after the last step is judged at the demo's end: one that cannot be opened stops the demo, and one that answers is shown, also one that is back already", { skip: noBrowser, timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const noStore = { ...html, "Cache-Control": "no-store" };
  const tall = '<div style="height:1400px"></div>';
  const asked = {};
  const { server, origin } = await serve((req, res) => {
    const n = (asked[req.url] = (asked[req.url] || 0) + 1);
    if (req.url === "/gone" || req.url === "/late") {
      if (n === 1) return res.writeHead(200, noStore).end(page(req.url.slice(1), `<h1>${req.url.slice(1)}</h1>${tall}`));
      return setTimeout(() => (req.url === "/gone" ? req.socket.destroy() : res.writeHead(200, noStore).end(page("Late again", `<h1>Late again</h1>${tall}`))), 2_500);
    }
    if (req.url === "/back") return res.writeHead(200, html).end(page("Back", `<h1>Back</h1>${tall}`));
    if (req.url === "/cookie") return res.writeHead(200, html).end(page("Cookie", `<h1>Cookie</h1><button id="stay" style="font-size:40px">Stay</button>${tall}<script>document.cookie = "seen=" + Date.now() + "; path=/";</script>`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    for (const [first, words, title] of [["/gone", `${origin}/gone could not be opened.`], ["/late", "", "Late again"], ["/back", "", "Back"]]) {
      const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
      await recorder.open();
      try {
        await recorder.run({ action: "visit", url: first });
        await recorder.run({ action: "visit", url: "/cookie" });
        await recorder.run({ action: "click", target: { css: "#stay" }, zoom: false });
        await recorder.tab.send("Runtime.evaluate", { expression: "history.back()" });
        for (let i = 0; i < 400 && !(first !== "/back" && recorder.navAt) && !recorder.unready; i++) await sleep(25);
        let ended = "";
        try {
          await recorder.ending(first === "/back" ? 0 : 1.1);
        } catch (err) {
          ended = err.message;
        }
        assert.equal(ended, words, first);
        assert.ok(asked[first] >= (first === "/back" ? 1 : 2), first);
        if (!words) assert.deepEqual(recorder.pages.map((one) => [one.url.replace(origin, ""), one.title]).at(-1), [first, title]);
      } finally {
        await recorder.close();
      }
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The recorder hears of a page the tab's history brings back when its loop
// gets to the browser's word (see onDocument() in record.js), and a busy
// machine holds that loop. Here the test holds it: for the page a click
// brings back, the recorder's own onDocument() runs after a busy wait of 40
// or 200 ms, which holds the loop as a busy machine does, or 200 ms later
// by a timer while the frames go on coming, as when frames drawn after the
// page came reach the recorder before the browser's word. No frame from
// the click on shows that page as it came, with the banner of a tool the
// clean-up knows or the box hide names, whether the back/forward cache
// brings it back (/start, which sent itself on to /plain while it was made
// ready) or it is loaded anew (/shop, sent with no-store, after /cart set a
// cookie). Nothing is added to the kit for it.
test("a page a demo's click brings back with history.back() shows in no frame as it came when the recorder hears of it late, from the back/forward cache or loaded anew", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 300_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const tall = '<div style="height:1400px"></div>';
  const banner = '<div id="onetrust-banner-sdk" style="position:fixed;left:0;right:0;bottom:0;height:200px;background:#f0f;z-index:9">We use cookies</div>';
  const box = '<div class="chat" style="position:absolute;left:0;top:300px;width:400px;height:200px;background:#0f0">Chat</div>';
  const back = '<button id="back" onclick="history.back()" style="font-size:40px">Back</button>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/start") return res.writeHead(200, html).end(page("Start", `<h1>Start</h1>${banner}${box}${tall}<script>addEventListener("wheel", () => { location.href = "/plain"; }, { once: true });</script>`));
    if (req.url === "/plain") return res.writeHead(200, html).end(page("Plain", `<h1>Plain</h1>${back}${tall}`));
    if (req.url === "/shop") return res.writeHead(200, { ...html, "Cache-Control": "no-store" }).end(page("Shop", `<h1>Shop</h1>${banner}${box}${tall}`));
    if (req.url === "/cart") return res.writeHead(200, { ...html, "Set-Cookie": "items=1; Path=/" }).end(page("Cart", `<h1>Cart</h1>${back}${tall}`));
    res.writeHead(404).end("not found");
  });
  const ffmpeg = findFfmpeg();
  // A frame in JPEG as ffmpeg reads it: its colour at the screen's foot,
  // where the banner is, and where the box is, near the top.
  const colours = (file) => {
    const png = spawnSync(ffmpeg, ["-v", "error", "-i", file, "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 1 << 28 });
    assert.equal(png.status, 0, String(png.stderr));
    const picture = readPng(png.stdout);
    return { foot: picture.pixel(Math.floor(picture.width / 2), picture.height - 10), box: picture.pixel(Math.floor(picture.width * 0.1), Math.floor(picture.height * 0.4)) };
  };
  const root = tempDir();
  setTimeLimit(290_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    // Records the steps in a tab of their own, the recorder hearing late of
    // the main frame's first document after the click, and hands back the
    // kinds of the tab's documents, how many it heard of late, take.urls and
    // the colours of every frame kept from the press on.
    const record = async (steps, late) => {
      const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/`, hide: [".chat"] });
      await recorder.open();
      const kinds = [];
      let clicked = false;
      let heardLate = 0;
      const own = recorder.onDocument.bind(recorder);
      recorder.onDocument = (p) => {
        const main = p.frame && !p.frame.parentId;
        if (main) kinds.push(`${p.type} ${at(p.frame.url)}`);
        if (!main || !clicked || heardLate) return own(p);
        heardLate++;
        if (late.timer) return void setTimeout(() => own(p), late.ms);
        const until = Date.now() + late.ms;
        while (Date.now() < until);
        own(p);
      };
      try {
        const records = [];
        for (const step of steps) {
          clicked = clicked || step.action === "click";
          records.push(await recorder.run(step));
        }
        const take = await recorder.finish();
        const click = records.find((one) => one.pressed !== undefined);
        const after = take.frames.filter((frame) => frame.v >= click.pressed).map((frame) => ({ v: Math.round(frame.v * 1000) / 1000, ...colours(frame.file) }));
        const urls = take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]);
        return { kinds, heardLate, after, urls, why: `the tab's documents came as ${kinds.join(", ")}; take.urls ${JSON.stringify(urls)}` };
      } finally {
        await recorder.close();
      }
    };
    const cases = [
      ["/start", "BackForwardCacheRestore /start", [{ action: "visit", url: "/start" }]],
      ["/shop", "Navigation /shop", [{ action: "visit", url: "/shop" }, { action: "visit", url: "/cart" }]],
    ];
    for (const late of [{ ms: 40 }, { ms: 200 }, { ms: 200, timer: true }]) {
      for (const [name, kind, before] of cases) {
        if (late.timer && name === "/shop") continue;
        const label = `${name}, heard ${late.ms} ms late ${late.timer ? "by a timer" : "by a busy loop"}`;
        const got = await record([...before, { action: "click", target: { css: "#back" }, zoom: false }, { action: "wait", seconds: 1 }], late);
        assert.deepEqual([got.kinds[got.kinds.length - 1], got.heardLate, got.urls[got.urls.length - 1][1]], [kind, 1, name], `${label}: ${got.why}`);
        const came = got.urls[got.urls.length - 1][0];
        assert.ok(got.after.some((frame) => frame.v >= came), `${label}: no frame kept of the page made ready; ${got.why}`);
        const seen = got.after.filter((frame) => near(frame.foot, MAGENTA, 60) || near(frame.box, [0, 255, 0], 60));
        assert.deepEqual(seen, [], `${label}: frames from the click on show the banner or the box; ${got.why}`);
      }
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page a demo brought in that the tab's history takes away at once: /b's
// keydown handler runs history.back(), and the key step presses Escape as
// soon as /b came in. The recorder hears of the page it went back to less
// than HOLD_MS after /b came in, and takes out every frame drawn in the
// HOLD_MS before (see onDocument() in record.js), but the one the recording
// started with, which it made sure is of /b made ready (see startLive()).
// So the video shows /b for the time it names it: after a click that opened
// it, and as the first page, which goes back to the tab's blank page. After
// a click the crossfade into the page it went back to starts before the one
// into /b has ended, and what the video draws there frame by frame (see
// stateAt() in compose.js) fades /b in and then out: /b does not go away
// and come back.
test("a page a demo brought in that the tab's history takes away at once shows in the frame it came in with, after a click and as the first page, and does not go away and come back in the video", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const esc = '<script>addEventListener("keydown", (e) => { if (e.key === "Escape") history.back(); });</script>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/a") return res.writeHead(200, html).end(page("A", '<div style="height:2000px;background:#c80000"><a id="to-b" href="/b" style="font-size:40px;color:#fff">To B</a></div>'));
    if (req.url === "/b") return res.writeHead(200, html).end(page("B", `<div style="height:2000px;background:#0000dc"><h1 style="color:#fff">B</h1></div>${esc}`));
    res.writeHead(404).end("not found");
  });
  const ffmpeg = findFfmpeg();
  // A frame in JPEG as ffmpeg reads it, by the page's colour where no words
  // are.
  const colour = (file) => {
    const png = spawnSync(ffmpeg, ["-v", "error", "-i", file, "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 1 << 28 });
    assert.equal(png.status, 0, String(png.stderr));
    const picture = readPng(png.stdout);
    const px = picture.pixel(Math.floor(picture.width * 0.7), Math.floor(picture.height * 0.6));
    return near(px, RED, 60) ? "red" : near(px, BLUE, 60) ? "blue" : `other ${px.join(",")}`;
  };
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    for (const [name, steps] of [
      ["after a click", [{ action: "visit", url: "/a" }, { action: "click", target: { css: "#to-b" }, zoom: false }, { action: "key", key: "Escape" }, { action: "wait", seconds: 1 }]],
      ["as the first page", [{ action: "visit", url: "/b" }, { action: "key", key: "Escape" }, { action: "wait", seconds: 1 }]],
    ]) {
      const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
      await recorder.open();
      // When /b came in, and when the recorder heard of the page it went
      // back to.
      let cameIn = 0;
      let heard = 0;
      const startLive = recorder.startLive.bind(recorder);
      recorder.startLive = async (options) => {
        await startLive(options);
        if (!cameIn && recorder.live && at(recorder.url) === "/b") cameIn = recorder.live.startReal;
      };
      const own = recorder.onDocument.bind(recorder);
      recorder.onDocument = (p) => {
        own(p);
        if (cameIn && !heard && recorder.unready) heard = recorder.unready;
      };
      try {
        for (const step of steps) await recorder.run(step);
        const take = await recorder.finish();
        const urls = take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]);
        const b = take.urls.findIndex((change) => at(change.url) === "/b");
        const next = take.urls[b + 1];
        const shown = next ? take.frames.filter((frame) => frame.v >= take.urls[b].t && frame.v < next.t).map((frame) => colour(frame.file)) : [];
        const why = `take.urls ${JSON.stringify(urls)}; the page /b went back to was heard ${heard - cameIn} ms after /b came in; the frames while /b is named: ${shown.join(", ")}`;
        // The recorder heard of the page that came 15 to 21 ms after /b came in
        // here (a load of about 20): HOLD_MS, 600 ms, holds on a machine twenty
        // times slower.
        assert.ok(cameIn > 0 && heard > 0 && heard - cameIn < HOLD_MS, `${name}: /b did not go back within HOLD_MS of coming in; ${why}`);
        assert.ok(take.urls.length === b + 2 && shown.length > 0 && shown.every((one) => one === "blue"), `${name}: ${why}`);
        // The share of /b in each frame of the video from just before it
        // came to the end of the crossfade into the page after it: the
        // frame shown at alpha over the one it fades from.
        const regions = planCamera(take, { zoom: 1.5 });
        const layout = layoutOf({ frame: true, viewport: take.viewport });
        const files = new Map(take.frames.map((frame) => [pathToFileURL(frame.file).href, frame.file]));
        const seen = new Map();
        const blue = (src) => {
          if (!seen.has(src)) seen.set(src, colour(files.get(src)) === "blue" ? 1 : 0);
          return seen.get(src);
        };
        const shares = [];
        for (let k = Math.max(0, Math.floor((take.urls[b].t - 0.1) * take.fps)); k / take.fps < Math.min(take.duration, next.t + FADE + 0.1); k++) {
          const state = stateAt(take, regions, layout, k / take.fps);
          shares.push(Math.round((blue(state.cur.src) * state.alpha + (state.prev ? blue(state.prev.src) * (1 - state.alpha) : 0)) * 1000) / 1000);
        }
        const peak = shares.indexOf(Math.max(...shares));
        const rises = shares.slice(0, peak + 1).every((share, i, all) => i === 0 || share >= all[i - 1]);
        const falls = shares.slice(peak).every((share, i, all) => i === 0 || share <= all[i - 1]);
        assert.ok(rises && falls && shares[peak] > 0.9 && shares.at(-1) === 0, `${name}: the share of /b in each frame of the video from ${Math.round((take.urls[b].t - 0.1) * 1000) / 1000} s: ${shares.join(" ")}; cuts ${JSON.stringify(take.cuts)}; ${why}`);
      } finally {
        await recorder.close();
      }
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page a demo's click brought in whose key handler at once asks for a file
// or for an address the run does not open: the request leads nowhere, and
// the recording goes on with a short crossfade of its own (see follow() in
// record.js) a moment after /b came in with its long one, so the short one
// comes and ends within the long one. What the video draws frame by frame
// (see stateAt() in compose.js) fades /a, the page before /b, out once: it
// does not go away and come back.
test("a page a demo's click brought in whose key at once asks for a file or an address the run does not open fades in once, and the page before it does not come back in the video", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  // /a-<kind> (red) links to /b-<kind> (blue), whose Enter asks for the
  // kind's address.
  const asks = { file: "/dl", away: "http://10.0.0.1/" };
  const { server, origin } = await serve((req, res) => {
    for (const [kind, go] of Object.entries(asks)) {
      if (req.url === `/a-${kind}`) return res.writeHead(200, html).end(page("A", `<div style="height:2000px;background:#c80000"><a id="to-b" href="/b-${kind}" style="font-size:40px;color:#fff">To B</a></div>`));
      if (req.url === `/b-${kind}`) return res.writeHead(200, html).end(page("B", `<div style="height:2000px;background:#0000dc"><h1 style="color:#fff">B</h1></div><script>addEventListener("keydown", (e) => { if (e.key === "Enter") location.href = ${JSON.stringify(go)}; });</script>`));
    }
    if (req.url === "/dl") return res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="x.bin"' }).end(Buffer.alloc(1000));
    res.writeHead(404).end("not found");
  });
  const ffmpeg = findFfmpeg();
  // A frame in JPEG as ffmpeg reads it, by the page's colour where no words
  // are.
  const colour = (file) => {
    const png = spawnSync(ffmpeg, ["-v", "error", "-i", file, "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 1 << 28 });
    assert.equal(png.status, 0, String(png.stderr));
    const picture = readPng(png.stdout);
    const px = picture.pixel(Math.floor(picture.width * 0.7), Math.floor(picture.height * 0.6));
    return near(px, RED, 60) ? "red" : near(px, BLUE, 60) ? "blue" : `other ${px.join(",")}`;
  };
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    for (const [name, kind] of [["a file", "file"], ["an address the run does not open", "away"]]) {
      const b = `/b-${kind}`;
      const go = asks[kind];
      const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
      await recorder.open();
      const asked = [];
      recorder.tab.on("Page.frameRequestedNavigation", (p) => asked.push(at(p.url)));
      try {
        for (const step of [{ action: "visit", url: `/a-${kind}` }, { action: "click", target: { css: "#to-b" }, zoom: false }, { action: "key", key: "Enter" }, { action: "wait", seconds: 1 }]) await recorder.run(step);
        const take = await recorder.finish();
        const urls = take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]);
        const came = take.urls.findIndex((change) => at(change.url) === b);
        const why = `take.urls ${JSON.stringify(urls)}; cuts ${JSON.stringify(take.cuts)}; the page asked for ${asked.join(", ")}; refused ${JSON.stringify(take.refused)}; barred ${JSON.stringify(take.barred.map((one) => one.url))}`;
        // The sequence: /b came in with its long crossfade, then the request
        // led nowhere and the short one came and ended within the long one.
        const [long, short] = take.cuts;
        assert.ok(came === take.urls.length - 1 && asked.includes(go) && take.cuts.length === 2, `${name}: the sequence did not come as meant: ${why}`);
        assert.ok(Math.abs(long.t - take.urls[came].t) < 1e-6 && long.fade === FADE && short.fade < FADE && short.t >= long.t && short.t + short.fade < long.t + long.fade, `${name}: the crossfades did not come as meant: ${why}`);
        // The share of /a in each frame of the video from just before /b
        // came to past the end of its crossfade: the frame shown at alpha
        // over the one it fades from.
        const regions = planCamera(take, { zoom: 1.5 });
        const layout = layoutOf({ frame: true, viewport: take.viewport });
        const files = new Map(take.frames.map((frame) => [pathToFileURL(frame.file).href, frame.file]));
        const seen = new Map();
        const red = (src) => {
          if (!seen.has(src)) seen.set(src, colour(files.get(src)) === "red" ? 1 : 0);
          return seen.get(src);
        };
        const shares = [];
        for (let k = Math.max(0, Math.floor((long.t - 0.1) * take.fps)); k / take.fps < Math.min(take.duration, long.t + FADE + 0.15); k++) {
          const state = stateAt(take, regions, layout, k / take.fps);
          shares.push(Math.round((red(state.cur.src) * state.alpha + (state.prev ? red(state.prev.src) * (1 - state.alpha) : 0)) * 1000) / 1000);
        }
        const falls = shares.every((share, i) => i === 0 || share <= shares[i - 1]);
        assert.ok(falls && shares[0] === 1 && shares.at(-1) === 0, `${name}: the share of /a in each frame of the video from ${Math.round((long.t - 0.1) * 1000) / 1000} s: ${shares.join(" ")}; ${why}`);
      } finally {
        await recorder.close();
      }
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page a link or a script opens while a step goes on on camera past the
// request. /fp scrolls its content by its own means, so a scroll step turns
// the wheel (see wheel() in record.js), and its wheel handler sends it on to
// /shop2 once a click armed it: the turns stop at the request, and none
// reaches the page that came. /mv sends itself on to /shop2 at the pointer's
// first move once a click armed it, and a hover's way to a target across the
// screen goes on about a second past the request, longer than HOLD_MS.
// /shop2 shows a known consent banner and a box hide names, and draws all the
// time. No frame of it as it came is kept in either, none that was kept
// already when the step got to follow() included, and it comes in made
// ready.
test("a page a link or a script opens while a demo turns the wheel or moves the pointer shows in no frame as it came, and the wheel stops at the request", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 240_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const banner = '<div id="onetrust-banner-sdk" style="position:fixed;left:0;right:0;bottom:0;height:200px;background:#f0f;z-index:9">We use cookies</div>';
  const box = '<div class="chat" style="position:absolute;left:0;top:300px;width:400px;height:200px;background:#0f0">Chat</div>';
  const spin = '<div style="position:fixed;right:40px;top:40px;width:60px;height:60px;background:#888;animation:spin 1s linear infinite"></div>';
  const arm = '<button id="arm" onclick="window.armed = true" style="position:absolute;left:100px;top:100px;font-size:40px">Arm</button>';
  const away = (event) => `<script>addEventListener("${event}", () => { if (window.armed && !window.gone) { window.gone = true; location.href = "/shop2"; } });</script>`;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/fp") return res.writeHead(200, html).end(page("FP", `<h1>Full page</h1>${arm}<a href="/fp" style="position:absolute;left:100px;top:200px">Home</a>${away("wheel")}`, { style: "html,body{height:100%;overflow:hidden}" }));
    if (req.url === "/mv") return res.writeHead(200, html).end(page("MV", `${arm}<div id="far" style="position:absolute;left:1500px;top:820px;width:60px;height:40px;background:#888"></div><div style="height:2000px"></div>${away("mousemove")}`));
    if (req.url === "/shop2") return res.writeHead(200, html).end(page("Shop", `<h1>Shop</h1>${banner}${box}${spin}<div style="height:3000px"></div>`, { style: "body{background:#0078ff}@keyframes spin{to{transform:rotate(360deg)}}" }));
    res.writeHead(404).end("not found");
  });
  const ffmpeg = findFfmpeg();
  // A frame in JPEG as ffmpeg reads it: its colour at the screen's foot,
  // where the banner is, and where the box is.
  const colours = (file) => {
    const png = spawnSync(ffmpeg, ["-v", "error", "-i", file, "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 1 << 28 });
    assert.equal(png.status, 0, String(png.stderr));
    const picture = readPng(png.stdout);
    return { foot: picture.pixel(Math.floor(picture.width / 2), picture.height - 10), box: picture.pixel(Math.floor(picture.width * 0.1), Math.floor(picture.height * 0.4)) };
  };
  const root = tempDir();
  setTimeLimit(230_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    for (const [name, steps] of [
      ["the wheel", [{ action: "visit", url: "/fp" }, { action: "click", target: { css: "#arm" }, zoom: false }, { action: "scroll", by: 1500, duration: 2 }, { action: "wait", seconds: 1 }]],
      ["the pointer's way", [{ action: "visit", url: "/mv" }, { action: "click", target: { css: "#arm" }, zoom: false }, { action: "hover", target: { css: "#far" } }, { action: "wait", seconds: 1 }]],
    ]) {
      const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/`, hide: [".chat"] });
      await recorder.open();
      // The turns of the wheel sent from when the recorder heard of the
      // request until it follows it.
      let asked = 0;
      let following = false;
      let turns = 0;
      recorder.tab.on("Page.frameRequestedNavigation", (p) => {
        if (!asked && at(p.url) === "/shop2") asked = Date.now();
      });
      const send = recorder.tab.send;
      recorder.tab.send = (method, params, ...rest) => {
        if (asked && !following && method === "Input.dispatchMouseEvent" && params && params.type === "mouseWheel") turns++;
        return send(method, params, ...rest);
      };
      const follow = recorder.follow.bind(recorder);
      recorder.follow = () => {
        if (recorder.navAt) following = true;
        return follow();
      };
      try {
        for (const step of steps) await recorder.run(step);
        const take = await recorder.finish();
        const came = take.urls[take.urls.length - 1];
        const frames = take.frames.map((frame) => ({ v: frame.v, ...colours(frame.file) }));
        const seen = frames.filter((frame) => near(frame.foot, MAGENTA, 60) || near(frame.box, [0, 255, 0], 60)).map((frame) => Math.round(frame.v * 1000) / 1000);
        const why = `take.urls ${JSON.stringify(take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]))}`;
        assert.ok(asked > 0 && at(came.url) === "/shop2", `${name}: ${why}`);
        assert.ok(frames.some((frame) => frame.v >= came.t && near(frame.box, SKY, 60)), `${name}: no frame of /shop2 made ready; ${why}`);
        assert.deepEqual([seen, turns], [[], 0], `${name}: frames that show the banner or the box, and turns of the wheel sent after the request; ${why}`);
      } finally {
        await recorder.close();
      }
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The frame the recording starts with is kept whatever comes later only
// where the tab, asked after that frame came, still showed the page made
// ready (see startLive() in record.js), not by the order in which the
// browser's word and the frames reach the recorder. Here /start sends itself
// on to /plain at the first turn of the wheel as it is made ready, so the
// back/forward cache holds it as the site sent it, its banner and the box
// hide names showing. A click on /plain's link opens /x, and once fresh()
// took its frame of /x made ready the test sends the tab two pages back, to
// /start, and waits for a frame of it; the recorder's own onDocument() for
// it runs only once the recording went on, and that the move began is kept
// from it, as by a browser that does not tell of one of the tab's history:
// told of it, the recorder waits for the page it brings (see startLive()).
// The frame it went on with shows /start as it came, and goes.
test("a page the tab's history brings back just before the recording goes on, heard of only after it went on, shows in no frame as it came", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const tall = '<div style="height:1400px"></div>';
  const banner = '<div id="onetrust-banner-sdk" style="position:fixed;left:0;right:0;bottom:0;height:200px;background:#f0f;z-index:9">We use cookies</div>';
  const box = '<div class="chat" style="position:absolute;left:0;top:300px;width:400px;height:200px;background:#0f0">Chat</div>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/start") return res.writeHead(200, html).end(page("Start", `<h1>Start</h1>${banner}${box}${tall}<script>addEventListener("wheel", () => { location.href = "/plain"; }, { once: true });</script>`));
    if (req.url === "/plain") return res.writeHead(200, html).end(page("Plain", `<h1>Plain</h1><a id="to-x" href="/x" style="font-size:40px">To X</a>${tall}`));
    if (req.url === "/x") return res.writeHead(200, html).end(page("X", `<h1>X</h1>${tall}`));
    res.writeHead(404).end("not found");
  });
  const ffmpeg = findFfmpeg();
  const colours = (file) => {
    const png = spawnSync(ffmpeg, ["-v", "error", "-i", file, "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 1 << 28 });
    assert.equal(png.status, 0, String(png.stderr));
    const picture = readPng(png.stdout);
    return { foot: picture.pixel(Math.floor(picture.width / 2), picture.height - 10), box: picture.pixel(Math.floor(picture.width * 0.1), Math.floor(picture.height * 0.4)) };
  };
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/`, hide: [".chat"] });
    await recorder.open();
    const kinds = [];
    // sent: when the test sent the tab back; came: when the browser's word
    // of the page that came reached the test; drawn: the frame the
    // recording went on with; heard: when the recorder's own onDocument()
    // ran for that page.
    const sequence = { sent: 0, came: 0, drawn: 0, heard: 0, live: false };
    let held = null;
    const own = recorder.onDocument.bind(recorder);
    recorder.onDocument = (p) => {
      const main = p.frame && !p.frame.parentId;
      if (main) kinds.push(`${p.type} ${at(p.frame.url)}`);
      if (!main || !sequence.sent || held) return own(p);
      held = p;
      sequence.came = Date.now();
    };
    const fresh = recorder.fresh.bind(recorder);
    recorder.fresh = async () => {
      await fresh();
      if (sequence.sent || at(recorder.url) !== "/x") return;
      sequence.sent = Date.now();
      await recorder.eval("history.go(-2)");
      // A frame drawn once the page came, which shows it as it came.
      for (const until = Date.now() + 5_000; Date.now() < until && !(held && recorder.pending && recorder.pending.ts > sequence.came); ) await sleep(20);
      recorder.navAt = 0;
    };
    const startLive = recorder.startLive.bind(recorder);
    recorder.startLive = async (options) => {
      const first = recorder.pending;
      await startLive(options);
      if (!held || sequence.heard) return;
      Object.assign(sequence, { drawn: first ? first.ts : 0, live: Boolean(recorder.live) });
      sequence.heard = Date.now();
      own(held);
    };
    try {
      for (const step of [{ action: "visit", url: "/start" }, { action: "click", target: { css: "#to-x" }, zoom: false }, { action: "wait", seconds: 1 }]) await recorder.run(step);
      const take = await recorder.finish();
      const urls = take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]);
      const why = `the tab's documents came as ${kinds.join(", ")}; take.urls ${JSON.stringify(urls)}; the page came ${sequence.came - sequence.sent} ms after the tab was sent back, the recording went on ${sequence.live ? "" : "not "}with a frame drawn ${sequence.drawn - sequence.came} ms after that, which the recorder heard of ${sequence.heard - sequence.drawn} ms after it was drawn`;
      assert.ok(held && sequence.live && sequence.drawn > sequence.came && sequence.heard - sequence.drawn < HOLD_MS - 100 && kinds.includes("BackForwardCacheRestore /start") && at(take.urls[take.urls.length - 1].url) === "/start", `the sequence did not come as meant: ${why}`);
      const came = take.urls[take.urls.length - 1];
      assert.equal(at(came.url), "/start", why);
      const frames = take.frames.map((frame) => ({ v: frame.v, ...colours(frame.file) }));
      assert.ok(frames.some((frame) => frame.v >= came.t), `no frame of /start made ready; ${why}`);
      const seen = frames.filter((frame) => near(frame.foot, MAGENTA, 60) || near(frame.box, [0, 255, 0], 60)).map((frame) => Math.round(frame.v * 1000) / 1000);
      assert.deepEqual(seen, [], `frames that show the banner or the box; ${why}`);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same check for a document that comes in ready()'s last moments: the
// mark ready() keeps is the one it read as it began (see ready() in
// record.js), not one read at its end, when the tab can show the document
// that came. Here the test sends the tab two pages back as soon as ready()
// measured /x, its last wait, and waits for a frame of /start as it came;
// the recorder's own onDocument() for /start runs only once the recording
// went on with that frame.
test("a page the tab's history brings back as a page is made ready, heard of only after the recording went on, shows in no frame as it came", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const tall = '<div style="height:1400px"></div>';
  const banner = '<div id="onetrust-banner-sdk" style="position:fixed;left:0;right:0;bottom:0;height:200px;background:#f0f;z-index:9">We use cookies</div>';
  const box = '<div class="chat" style="position:absolute;left:0;top:300px;width:400px;height:200px;background:#0f0">Chat</div>';
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/start") return res.writeHead(200, html).end(page("Start", `<h1>Start</h1>${banner}${box}${tall}<script>addEventListener("wheel", () => { location.href = "/plain"; }, { once: true });</script>`));
    if (req.url === "/plain") return res.writeHead(200, html).end(page("Plain", `<h1>Plain</h1><a id="to-x" href="/x" style="font-size:40px">To X</a>${tall}`));
    if (req.url === "/x") return res.writeHead(200, html).end(page("X", `<h1>X</h1>${tall}`));
    res.writeHead(404).end("not found");
  });
  const ffmpeg = findFfmpeg();
  const colours = (file) => {
    const png = spawnSync(ffmpeg, ["-v", "error", "-i", file, "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 1 << 28 });
    assert.equal(png.status, 0, String(png.stderr));
    const picture = readPng(png.stdout);
    return { foot: picture.pixel(Math.floor(picture.width / 2), picture.height - 10), box: picture.pixel(Math.floor(picture.width * 0.1), Math.floor(picture.height * 0.4)) };
  };
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/`, hide: [".chat"] });
    await recorder.open();
    const kinds = [];
    // As in the test above, with the tab sent back once ready() measured /x.
    const sequence = { sent: 0, came: 0, drawn: 0, heard: 0, live: false };
    let held = null;
    const own = recorder.onDocument.bind(recorder);
    recorder.onDocument = (p) => {
      const main = p.frame && !p.frame.parentId;
      if (main) kinds.push(`${p.type} ${at(p.frame.url)}`);
      if (!main || !sequence.sent || held) return own(p);
      held = p;
      sequence.came = Date.now();
    };
    const measure = recorder.measure.bind(recorder);
    recorder.measure = async () => {
      await measure();
      if (sequence.sent || (await recorder.eval("location.pathname")) !== "/x") return;
      sequence.sent = Date.now();
      await recorder.eval("history.go(-2)");
      for (const until = Date.now() + 5_000; Date.now() < until && !(held && recorder.pending && recorder.pending.ts > sequence.came); ) await sleep(20);
    };
    const startLive = recorder.startLive.bind(recorder);
    recorder.startLive = async (options) => {
      const first = recorder.pending;
      await startLive(options);
      if (!held || sequence.heard) return;
      Object.assign(sequence, { drawn: first ? first.ts : 0, live: Boolean(recorder.live) });
      sequence.heard = Date.now();
      own(held);
    };
    try {
      for (const step of [{ action: "visit", url: "/start" }, { action: "click", target: { css: "#to-x" }, zoom: false }, { action: "wait", seconds: 1 }]) await recorder.run(step);
      const take = await recorder.finish();
      const urls = take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]);
      const why = `the tab's documents came as ${kinds.join(", ")}; take.urls ${JSON.stringify(urls)}; the page came ${sequence.came - sequence.sent} ms after the tab was sent back, the recording went on ${sequence.live ? "" : "not "}with a frame drawn ${sequence.drawn - sequence.came} ms after that, which the recorder heard of ${sequence.heard - sequence.drawn} ms after it was drawn`;
      assert.ok(held && sequence.live && sequence.drawn > sequence.came && sequence.heard - sequence.drawn < HOLD_MS - 100 && kinds.includes("BackForwardCacheRestore /start") && at(take.urls[take.urls.length - 1].url) === "/start", `the sequence did not come as meant: ${why}`);
      const came = take.urls[take.urls.length - 1];
      const frames = take.frames.map((frame) => ({ v: frame.v, ...colours(frame.file) }));
      assert.ok(frames.some((frame) => frame.v >= came.t), `no frame of /start made ready; ${why}`);
      const seen = frames.filter((frame) => near(frame.foot, MAGENTA, 60) || near(frame.box, [0, 255, 0], 60)).map((frame) => Math.round(frame.v * 1000) / 1000);
      assert.deepEqual(seen, [], `frames that show the banner or the box; ${why}`);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same check where the tab left the page made ready and the
// back/forward cache brought it back between the frame the recording starts
// with and the tab's answer: the cache gives that page back with the clock
// it had (performance.timeOrigin), so only the count of the times the cache
// took it in (see docMark() in record.js) tells that the frame came while
// the tab showed another. /x (red) links to /y (blue), whose Escape key runs
// history.back() and which goes on drawing, as on Windows its one frame came
// before the browser's word of it; once /x brought back is made ready again,
// the test sends the tab forward to /y and waits for a frame of it, and as the
// recording is about to ask the tab for its mark, sends it back to /x. The
// recorder's own onDocument() for /y and /x runs only once the recording went
// on, with the frame of /y it started with.
test("a frame drawn while the tab showed another page is not kept as the page made ready when the back/forward cache brings that page back before the tab is asked", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/x") return res.writeHead(200, html).end(page("X", '<div style="height:2000px;background:#c80000"><a id="to-y" href="/y" style="font-size:40px;color:#fff">To Y</a></div>'));
    if (req.url === "/y") return res.writeHead(200, html).end(page("Y", '<div style="height:2000px;background:#0000dc"><h1 style="color:#fff">Y</h1></div><script>addEventListener("keydown", (e) => { if (e.key === "Escape") history.back(); }); setInterval(() => (document.querySelector("h1").style.opacity = performance.now() % 1000 < 500 ? 1 : 0.9), 100);</script>'));
    res.writeHead(404).end("not found");
  });
  const ffmpeg = findFfmpeg();
  const colour = (file) => {
    const png = spawnSync(ffmpeg, ["-v", "error", "-i", file, "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 1 << 28 });
    assert.equal(png.status, 0, String(png.stderr));
    const picture = readPng(png.stdout);
    const px = picture.pixel(Math.floor(picture.width * 0.7), Math.floor(picture.height * 0.6));
    return near(px, RED, 60) ? "red" : near(px, BLUE, 60) ? "blue" : `other ${px.join(",")}`;
  };
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    const kinds = [];
    // armed: /x came back by the Escape key; forward: when the test sent the
    // tab to /y; came: when the browser's word of /y reached the test; first:
    // the frame the recording started with; back: when the test sent the tab
    // back to /x; heard: when the recorder's own onDocument() ran for both.
    const sequence = { armed: false, forward: 0, came: 0, first: 0, back: 0, heard: 0, live: false };
    let holding = false;
    const held = [];
    const own = recorder.onDocument.bind(recorder);
    recorder.onDocument = (p) => {
      const main = p.frame && !p.frame.parentId;
      if (main) kinds.push(`${p.type} ${at(p.frame.url)}`);
      if (!main || !holding) return own(p);
      held.push(p);
      if (at(p.frame.url) === "/y" && !sequence.came) sequence.came = Date.now();
    };
    const fresh = recorder.fresh.bind(recorder);
    recorder.fresh = async () => {
      await fresh();
      if (!sequence.armed || sequence.forward || at(recorder.url) !== "/x") return;
      holding = true;
      sequence.forward = Date.now();
      await recorder.eval("history.forward()");
      for (const until = Date.now() + 5_000; Date.now() < until && !(sequence.came && recorder.pending && recorder.pending.ts > sequence.came); ) await sleep(10);
    };
    const docMark = recorder.docMark.bind(recorder);
    recorder.docMark = async () => {
      if (sequence.forward && !sequence.back) {
        sequence.first = recorder.pending ? recorder.pending.ts : 0;
        sequence.back = Date.now();
        await recorder.eval("history.back()");
        for (const until = Date.now() + 5_000; Date.now() < until && !held.some((p) => at(p.frame.url) === "/x"); ) await sleep(10);
        // The recorder hears of neither move, as in the first of these tests.
        recorder.navAt = 0;
      }
      return docMark();
    };
    const startLive = recorder.startLive.bind(recorder);
    recorder.startLive = async (options) => {
      await startLive(options);
      if (!sequence.back || sequence.heard) return;
      sequence.live = Boolean(recorder.live);
      sequence.heard = Date.now();
      holding = false;
      for (const p of held.splice(0)) own(p);
    };
    try {
      await recorder.run({ action: "visit", url: "/x" });
      await recorder.run({ action: "click", target: { css: "#to-y" }, zoom: false });
      sequence.armed = true;
      await recorder.run({ action: "key", key: "Escape" });
      await recorder.run({ action: "wait", seconds: 1 });
      const take = await recorder.finish();
      const urls = take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]);
      const y = take.urls.findIndex((change) => at(change.url) === "/y");
      const back = take.urls.findIndex((change, i) => i > y && at(change.url) === "/x");
      const shown = back > 0 ? take.frames.filter((frame) => frame.v >= take.urls[back].t - 1e-6).map((frame) => [Math.round(frame.v * 1000) / 1000, colour(frame.file)]) : [];
      const why = `the tab's documents came as ${kinds.join(", ")}; take.urls ${JSON.stringify(urls)}; /y came ${sequence.came - sequence.forward} ms after the tab was sent forward, the recording went on ${sequence.live ? "" : "not "}with a frame drawn ${sequence.first - sequence.came} ms after that, the tab was sent back ${sequence.back - sequence.first} ms after it was drawn, and the recorder heard of both ${sequence.heard - sequence.first} ms after it was drawn; the frames from /x's coming back: ${JSON.stringify(shown)}`;
      assert.ok(sequence.live && sequence.first > sequence.came && sequence.heard - sequence.first < HOLD_MS - 100 && kinds.includes("BackForwardCacheRestore /y") && kinds.lastIndexOf("BackForwardCacheRestore /x") > kinds.indexOf("BackForwardCacheRestore /y") && back > y && y > 0, `the sequence did not come as meant: ${why}`);
      assert.ok(shown.length > 0 && shown.every(([, one]) => one === "red"), why);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The wheel stops at a document that came with nothing announced, as it
// stops at a request (see wheel() in record.js): the rest would turn it on a
// page not made ready. /fp2 scrolls its content by its own means, so a
// scroll step turns the wheel, and once a click armed it, its wheel handler
// runs history.back(): the back/forward cache brings /h1 back. No turn is
// sent from when the recorder heard of /h1 until it makes it ready. /fp2's
// link, which no step clicks, lets ready() see at once that it shows
// content (see showsContent() in page.js).
test("a demo's wheel stops at a page the tab's history brings back while it turns", { skip: noBrowser, timeout: 200_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/h1") return res.writeHead(200, html).end(page("H1", '<h1>Home</h1><a id="to-fp" href="/fp2" style="font-size:40px">To FP</a><div style="height:2000px"></div>'));
    if (req.url === "/fp2") return res.writeHead(200, html).end(page("FP2", '<h1>Full page</h1><button id="arm" onclick="window.armed = true" style="font-size:40px">Arm</button><a href="/h1">Home</a><script>addEventListener("wheel", () => { if (window.armed && !window.gone) { window.gone = true; history.back(); } });</script>', { style: "html,body{height:100%;overflow:hidden}" }));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(190_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: fs.mkdtempSync(path.join(root, "frames-")), base: `${origin}/` });
    await recorder.open();
    // heard: when the recorder heard of /h1; turns: the wheel's turns sent
    // from then until back() makes /h1 ready, and before it.
    let armed = false;
    let heard = 0;
    let following = false;
    let turns = 0;
    let before = 0;
    const kinds = [];
    const own = recorder.onDocument.bind(recorder);
    recorder.onDocument = (p) => {
      own(p);
      if (p.frame && !p.frame.parentId) kinds.push(`${p.type} ${at(p.frame.url)}`);
      if (armed && !heard && recorder.unready) heard = Date.now();
    };
    const send = recorder.tab.send;
    recorder.tab.send = (method, params, ...rest) => {
      if (method === "Input.dispatchMouseEvent" && params && params.type === "mouseWheel") {
        if (heard && !following) turns++;
        else if (armed && !heard) before++;
      }
      return send.call(recorder.tab, method, params, ...rest);
    };
    const back = recorder.back.bind(recorder);
    recorder.back = () => {
      if (recorder.unready && heard) following = true;
      return back();
    };
    try {
      for (const step of [{ action: "visit", url: "/h1" }, { action: "click", target: { css: "#to-fp" }, zoom: false }, { action: "click", target: { css: "#arm" }, zoom: false }]) await recorder.run(step);
      armed = true;
      await recorder.run({ action: "scroll", by: 1500, duration: 2 });
      await recorder.run({ action: "wait", seconds: 1 });
      const take = await recorder.finish();
      const why = `the tab's documents came as ${kinds.join(", ")}; take.urls ${JSON.stringify(take.urls.map((change) => [Math.round(change.t * 1000) / 1000, at(change.url)]))}; turns of the wheel before the recorder heard of /h1: ${before}`;
      assert.ok(heard > 0 && before > 0 && following && kinds.includes("BackForwardCacheRestore /h1") && at(take.urls[take.urls.length - 1].url) === "/h1", `the sequence did not come as meant: ${why}`);
      assert.equal(turns, 0, `turns of the wheel sent after the recorder heard of /h1; ${why}`);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page of the tab's history that comes while ready() makes a page ready
// at its last depth, where it no longer gives way to one that came (see
// ready() in record.js): the page made ready there is not the page shown,
// so the one that came is made ready after it, by back(), and steps.json
// names it under its own title. Here /p1 sends itself on to /p2 at the
// first turn of the wheel as it is made ready (depth 1), /p2 goes back at a
// turn of the wheel more than 1.2 s after the one before (the cache brings
// /p1 back: depth 2), and /p1 brought back is sent forward by the test at
// the first turn of the wheel depth 2 sends (the cache brings /p2 back while
// depth 2 runs). /p1 went forward by itself at a turn of the wheel more than
// 1.2 s after the one before, which on a busy machine came before depth 2
// began, and the test failed its own check of the order of events.
test("a page the tab's history brings back while a page is made ready at the last depth is made ready after it, and steps.json names it under its own title", { skip: noBrowser, timeout: 180_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const tall = '<div style="height:2400px"></div>';
  const banner = '<div id="onetrust-banner-sdk" style="position:fixed;left:0;right:0;bottom:0;height:200px;background:#f0f;z-index:9">We use cookies</div>';
  const p1 = `<script>addEventListener("wheel", () => { location.href = "/p2"; }, { once: true });</script>`;
  const p2 = `<script>let since = performance.now(); addEventListener("wheel", function w() { const now = performance.now(); if (now - since > 1200) { removeEventListener("wheel", w); history.back(); } since = now; });</script>`;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/p1") return res.writeHead(200, html).end(page("P1", `<h1>P1</h1>${tall}${p1}`));
    if (req.url === "/p2") return res.writeHead(200, html).end(page("P2", `<h1>P2</h1>${banner}${tall}${p2}`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  setTimeLimit(170_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    const recorder = new Recorder(chrome, { dir: root, base: `${origin}/` });
    await recorder.open();
    // The tab's documents and each run of ready(), with their depth, in
    // the order they came, as the sequence above needs them.
    const events = [];
    recorder.tab.on("Page.frameNavigated", (p) => {
      if (p.frame && !p.frame.parentId) events.push(`${p.type} ${at(p.frame.url)}`);
    });
    // /p1 brought back goes forward once the last depth has turned the
    // wheel on it: right after the first turn depth 2 sends is answered.
    let forwardAtWheel = false;
    const send = recorder.tab.send;
    recorder.tab.send = async (method, params, ...rest) => {
      const answer = await send(method, params, ...rest);
      if (forwardAtWheel && method === "Input.dispatchMouseEvent" && params && params.type === "mouseWheel") {
        forwardAtWheel = false;
        await send("Runtime.evaluate", { expression: "history.forward()" });
      }
      return answer;
    };
    const ready = recorder.ready.bind(recorder);
    recorder.ready = async (depth = 0) => {
      events.push(`ready(${depth})`);
      if (depth === 2) forwardAtWheel = true;
      try {
        return await ready(depth);
      } finally {
        events.push(`ready(${depth}) ended`);
      }
    };
    try {
      const visit = await recorder.run({ action: "visit", url: "/p1" });
      await recorder.run({ action: "wait", seconds: 1 });
      const take = await recorder.finish();
      const why = `the tab's documents and ready() came as ${events.join(", ")}`;
      const forward = events.indexOf("BackForwardCacheRestore /p2");
      assert.ok(forward > events.indexOf("ready(2)") && events.indexOf("ready(2)") > events.indexOf("BackForwardCacheRestore /p1") && events.indexOf("ready(2) ended") > forward, `the sequence did not come as meant: ${why}`);
      const entries = pageEntries(take, { fps: take.fps, frames: Math.round(take.duration * take.fps) }).map((one) => [at(one.url), one.title]);
      assert.deepEqual([entries, recorder.pages.map((one) => [at(one.url), one.title]), at(visit.opened)], [[["/p2", "P2"]], [["/p1", "P1"], ["/p2", "P2"]], "/p2"], why);
    } finally {
      await recorder.close();
    }
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that sends itself on to another one only as the end of ready()
// reads its light and its pace (see readyAt() and sentOn() in record.js)
// gives way to that one, as one that did so before does. With 0.2.0 such a
// move was let go with the ones that lead nowhere once its document had
// come, so the video showed the page it brought under the address and the
// title of the page before, and with exit 0 also where that page answered
// 404. Here each page moves on at the first small scroll of the glide that
// measures its pace: /left to /next, opened by a visit and by a click, /lost
// to a page answered 404, and /twice, which asked for an address answered
// 204 at its load and so had a move let go before, to /next too. The pages
// that move on are dark and /next is light: the page shown sets the
// backdrop, not one that is not in the video.
test("a page that sends itself on to another one while a demo measures its pace gives way to it: steps.json names the page the video shows, and one answered 404 stops the demo", { skip: noBrowser, timeout: 300_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const tall = '<div style="height:2400px"></div>';
  const dark = { style: "body{background:rgb(10,10,10);color:#fff}" };
  const onward = (to) => `<script>addEventListener("scroll", function s() { if (scrollY > 0 && scrollY < 14) { removeEventListener("scroll", s); location.href = ${JSON.stringify(to)}; } });</script>`;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/start") return res.writeHead(200, html).end(page("Start", `<h1>Start</h1><a id="go" href="/left">Go</a>${tall}`, dark));
    if (req.url === "/left") return res.writeHead(200, html).end(page("Left", `<h1>Left</h1>${tall}${onward("/next")}`, dark));
    if (req.url === "/lost") return res.writeHead(200, html).end(page("Lost", `<h1>Lost</h1>${tall}${onward("/missing")}`, dark));
    if (req.url === "/twice") return res.writeHead(200, html).end(page("Twice", `<h1>Twice</h1>${tall}<script>addEventListener("load", () => { location.href = "/none"; });</script>${onward("/next")}`, dark));
    if (req.url === "/next") return res.writeHead(200, html).end(page("Next", `<h1>Next</h1>${tall}`));
    if (req.url === "/none") return res.writeHead(204).end();
    res.writeHead(404, html).end(page("Not found", "<h1>Not found</h1>"));
  });
  const root = tempDir();
  setTimeLimit(280_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replace(origin, "");
    // The steps run, with the title or the page each gave, and the pages of
    // the video, or the words the steps stopped in; the tab's documents and
    // the measures, in the order they came.
    const recorded = async (name, steps) => {
      const dir = path.join(root, name);
      fs.mkdirSync(dir);
      const recorder = new Recorder(chrome, { dir, base: `${origin}/` });
      await recorder.open();
      const events = [];
      recorder.tab.on("Page.frameNavigated", (p) => {
        if (p.frame && !p.frame.parentId) events.push(at(p.frame.url));
      });
      const measure = recorder.measure.bind(recorder);
      recorder.measure = async () => {
        events.push("measured");
        await measure();
      };
      try {
        const gave = [];
        for (const step of steps) {
          const done = await recorder.run(step);
          gave.push(done.opened ? at(done.opened) : done.title);
        }
        await recorder.ending(0.5);
        const take = await recorder.finish();
        return { events, gave, light: take.lightness > 0.8, pages: pageEntries(take, { fps: take.fps, frames: Math.round(take.duration * take.fps) }).map((one) => [at(one.url), one.title]) };
      } catch (err) {
        return { events, said: at(err.message) };
      } finally {
        await recorder.close();
      }
    };
    const left = await recorded("left", [{ action: "visit", url: "/left" }]);
    assert.deepEqual(left, { events: ["/left", "measured", "/next", "measured"], gave: ["Next"], light: true, pages: [["/next", "Next"]] });
    const click = await recorded("click", [{ action: "visit", url: "/start" }, { action: "click", target: { css: "#go" }, zoom: false }]);
    assert.deepEqual(click, { events: ["/start", "measured", "/left", "measured", "/next", "measured"], gave: ["Start", "/next"], light: false, pages: [["/start", "Start"], ["/next", "Next"]] });
    const lost = await recorded("lost", [{ action: "visit", url: "/lost" }]);
    assert.deepEqual(lost, { events: ["/lost", "measured", "/missing"], said: "/missing answered 404." });
    const twice = await recorded("twice", [{ action: "visit", url: "/twice" }]);
    assert.deepEqual(twice, { events: ["/twice", "measured", "/next", "measured"], gave: ["Next"], light: true, pages: [["/next", "Next"]] });
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// And a page that does so as the live view starts again once it is made
// ready, which takes about 0.3 s: the next page came before the video took a
// frame of it. steps.json then gave it 0.3 s of a video that showed the next
// one, and the poster of the start was of the next one too. Here a page moves
// on as fresh() begins (see record.js): /early to /next, opened by a visit
// and by a click, /one to /two to /three to /next, /gone to a page answered
// 404, and /again to itself, each time it comes.
test("a page that sends itself on to another one as a demo's live view starts again gives way to it: no page is named that no frame shows, and one that goes on so without end stops the demo", { skip: noBrowser || (!findFfmpeg() && "no ffmpeg installed"), timeout: 300_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const tall = '<div style="height:2400px"></div>';
  const dark = { style: "body{background:rgb(10,10,10);color:#fff}" };
  const ffmpeg = findFfmpeg();
  // Whether a frame in JPEG, as ffmpeg reads it, has a dark ground or a light one.
  const ground = (file) => {
    const png = spawnSync(ffmpeg, ["-v", "error", "-i", file, "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 1 << 28 });
    assert.equal(png.status, 0, String(png.stderr));
    const picture = readPng(png.stdout);
    return picture.pixel(Math.floor(picture.width / 2), Math.floor(picture.height / 2))[0] < 128 ? "dark" : "light";
  };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/start") return res.writeHead(200, html).end(page("Start", `<h1>Start</h1><a id="go" href="/early">Go</a>${tall}`, dark));
    if (["/early", "/one", "/two", "/three", "/gone", "/again"].includes(req.url)) return res.writeHead(200, html).end(page(req.url.slice(1), `<h1>Not for long</h1>${tall}`, dark));
    if (req.url === "/next") return res.writeHead(200, html).end(page("Next", `<h1>Next</h1>${tall}`));
    res.writeHead(404, html).end(page("Not found", "<h1>Not found</h1>"));
  });
  const root = tempDir();
  setTimeLimit(280_000);
  const chrome = await launch();
  try {
    chrome.guard = await guardFor(`${origin}/`);
    const at = (url) => String(url).replaceAll(origin, "");
    const onward = { "/early": "/next", "/one": "/two", "/two": "/three", "/three": "/next", "/gone": "/missing", "/again": "/again" };
    const recorded = async (name, steps) => {
      const dir = path.join(root, name);
      fs.mkdirSync(dir);
      const recorder = new Recorder(chrome, { dir, base: `${origin}/` });
      await recorder.open();
      const fresh = recorder.fresh.bind(recorder);
      let went = 0;
      recorder.fresh = async () => {
        const to = onward[at(recorder.url)];
        if (to && ++went) await recorder.tab.send("Runtime.evaluate", { expression: `location.href = ${JSON.stringify(to)}` });
        await fresh();
      };
      try {
        const gave = [];
        for (const step of steps) {
          const done = await recorder.run(step);
          gave.push(done.opened ? at(done.opened) : done.title);
        }
        await recorder.ending(0.5);
        const take = await recorder.finish();
        const pages = pageEntries(take, { fps: take.fps, frames: Math.round(take.duration * take.fps) });
        // The ground of the frame the video shows as each page comes in.
        const shows = pages.map((one) => ground((take.frames.filter((frame) => frame.v <= one.start + 1e-6).pop() || take.frames[0]).file));
        return { went, gave, light: take.lightness > 0.8, pages: pages.map((one, i) => [at(one.url), one.title, shows[i]]) };
      } catch (err) {
        return { went, said: at(err.message) };
      } finally {
        await recorder.close();
      }
    };
    assert.deepEqual(await recorded("visit", [{ action: "visit", url: "/early" }, { action: "wait", seconds: 0.5 }]), { went: 1, gave: ["Next", undefined], light: true, pages: [["/next", "Next", "light"]] });
    assert.deepEqual(await recorded("click", [{ action: "visit", url: "/start" }, { action: "click", target: { css: "#go" }, zoom: false }]), { went: 1, gave: ["Start", "/next"], light: false, pages: [["/start", "Start", "dark"], ["/next", "Next", "light"]] });
    assert.deepEqual(await recorded("chain", [{ action: "visit", url: "/one" }, { action: "wait", seconds: 0.5 }]), { went: 3, gave: ["Next", undefined], light: true, pages: [["/next", "Next", "light"]] });
    assert.deepEqual(await recorded("gone", [{ action: "visit", url: "/gone" }]), { went: 1, said: "/missing answered 404." });
    assert.deepEqual(await recorded("again", [{ action: "visit", url: "/again" }]), { went: 4, said: "/again moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded." });
  } finally {
    await chrome.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The count of the times running a page was replaced as ready() made it
// ready at its last depth (see READY_TRIES in record.js) starts again once a
// frame is kept, and so does it when a visit opens a page; a window that
// starts and keeps no frame leaves it, as that window showed nothing of the
// page. While a document that came is not made ready yet, no window starts
// and fresh() asks the tab for nothing, as Chrome 155 answered the restart of
// the screencast "Not attached to an active page" while a page that reloads
// itself at its load event reloaded. Here with a stand-in for the tab, and
// for the pace and the page's mark, which a window that starts reads.
test("a frame kept, or a visit, starts the count of pages replaced as they were made ready again, a window that keeps none does not, and fresh() asks nothing of the tab while a page is not made ready", { timeout: 20_000 }, async () => {
  assert.equal(READY_TRIES, 2);
  const sent = [];
  const tab = { send: async (method) => (sent.push(method), {}) };
  const dir = tempDir();
  try {
    const recorder = new Recorder({ gone: () => false }, { dir, base: "https://acme.example/" });
    Object.assign(recorder, { tab, replaced: 1, unready: Date.now(), pace: async () => {}, docMark: async () => null });
    await recorder.fresh();
    await recorder.startLive();
    assert.deepEqual([sent, recorder.live, recorder.replaced], [[], null, 1]);
    recorder.unready = 0;
    await recorder.startLive();
    assert.ok(recorder.live, "no window started with no document waiting to be made ready");
    assert.equal(recorder.replaced, 1, "a window that kept no frame started the count again");
    // A frame of the window, drawn HOLD_MS ago, which is kept at once.
    recorder.keep({ ts: Date.now() - HOLD_MS, data: "" }, recorder.v, { win: true });
    assert.deepEqual([recorder.frames.length, recorder.replaced], [1, 0]);
    // A visit, which stops where it opens the page, as this one has no tab.
    Object.assign(recorder, { replaced: 1, tab: null, linger: async () => {} });
    await assert.rejects(recorder.visit("https://acme.example/next"), TypeError);
    assert.equal(recorder.replaced, 0);
    await Promise.all(recorder.writes);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A restart of the stream that the browser answers "Not attached to an
// active page" while no document waits to be made ready (see
// replacedAtRestart() in record.js), as Chrome 155 did as /a and /b sent
// themselves on to each other at their load events: the page made ready is
// taken as replaced as it was made ready. The document that came since
// ready() began to make it ready, or one that comes within DOC_WAIT_MS,
// waits to be made ready as one nothing announced, so no window starts and
// back() makes it ready, and the round counts toward READY_TRIES: after a
// round that ready() counted, or at a wait step's second round, the step
// stops in the words for a page that cannot be recorded. A frame of a
// stream started later goes to no wait of the refused one. Another answer,
// and that answer once the browser ended, are let out as they are, with
// nothing counted. Here with a stand-in for the tab, which answers every
// restart of the stream so, and for ready(), which makes the page the tab
// shows ready as the recorder's own does where the document it began on
// came before it began; the page's next document then comes 40 ms later,
// announced as a move the page asked for is (see open()).
test("a restart of the stream answered as for a page being replaced takes the page made ready as replaced: no window starts, back() makes the document that came ready, and at READY_TRIES the step stops in the words for a page that cannot be recorded", { timeout: 20_000 }, async () => {
  setTimeLimit(60_000);
  const site = "https://acme.example/";
  const words = `${site}a moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`;
  const notActive = () => Object.assign(new Error("Not attached to an active page"), { answered: true });
  const dir = tempDir();
  // A document of the main frame that comes now, announced as a move the
  // page asked for.
  const comes = (recorder) => {
    recorder.navAt = recorder.navAt || Date.now();
    recorder.onDocument({ type: "Navigation", frame: { id: "main", url: `${site}b`, loaderId: `L${Date.now()}` } });
  };
  const made = ({ gone = () => false, answer = notActive, next = true } = {}) => {
    const recorder = new Recorder({ gone }, { dir, base: site });
    const sent = [];
    recorder.tab = {
      send: async (method) => {
        sent.push(method);
        if (method === "Page.getNavigationHistory") return { currentIndex: 0, entries: [{ url: `${site}a` }] };
        if (method === "Page.startScreencast") throw answer();
        return {};
      },
    };
    recorder.made = 0;
    recorder.ready = async () => {
      recorder.made++;
      Object.assign(recorder, { unready: 0, navAt: 0, url: `${site}a`, madeDoc: null, madeAt: Date.now() });
      if (next) setTimeout(() => comes(recorder), 40);
      const page = { url: `${site}a`, title: "A", heading: "", site: "", description: "", loaded: true, hidden: 0, t: recorder.v };
      recorder.pages.push(page);
      return page;
    };
    Object.assign(recorder, { pace: async () => {}, docMark: async () => null });
    return { recorder, sent };
  };
  try {
    // The page's next document comes 40 ms after the answer: fresh() waits
    // for it, it then waits to be made ready as it was heard, and no window
    // starts. A frame that comes after is the one set aside.
    {
      const { recorder, sent } = made();
      await recorder.ready();
      await recorder.fresh();
      const heard = recorder.committedAt;
      assert.deepEqual([sent, recorder.unready, recorder.cutFrom, recorder.replaced, recorder.waiters.length], [["Page.stopScreencast", "Page.startScreencast"], heard, heard - HOLD_MS, 1, 0]);
      assert.ok(heard >= recorder.madeAt, "no document came since the page was made ready");
      await recorder.startLive();
      assert.equal(recorder.live, null, "a window started on a document not made ready");
      recorder.onFrame({ sessionId: 1, data: "later", metadata: { timestamp: Date.now() / 1000, scrollOffsetY: 0 } });
      assert.equal(recorder.pending && recorder.pending.data, "later", "the frame went to the refused stream's wait");
    }
    // The page replaced before the restart, its next document come while
    // ready() still made it ready: fresh() takes it with no wait for another.
    {
      const { recorder } = made({ next: false });
      await recorder.ready();
      // As the tab told it: ready() began 50 ms ago, and the document came
      // 20 ms ago, announced (see onDocument()).
      Object.assign(recorder, { madeAt: Date.now() - 50, committedAt: Date.now() - 20 });
      const heard = recorder.committedAt;
      await recorder.fresh();
      assert.deepEqual([recorder.unready, recorder.committedAt, recorder.replaced], [heard, heard, 1]);
    }
    // After a round that ready() counted (see ready()), the next refused
    // restart stops the demo in the words.
    {
      const { recorder } = made();
      await recorder.ready();
      recorder.replaced = READY_TRIES - 1;
      await assert.rejects(recorder.fresh(), { message: words });
    }
    // Another answer is let out as it is, with nothing counted, and so is
    // that answer once the browser ended, though a document came.
    for (const [name, options, said] of [["another answer", { answer: () => new Error("Target closed") }, "Target closed"], ["the browser ended", { gone: () => true }, "Not attached to an active page"]]) {
      const { recorder } = made({ ...options, next: false });
      await recorder.ready();
      comes(recorder);
      recorder.navAt = 0;
      await assert.rejects(recorder.fresh(), { message: said }, name);
      assert.deepEqual([recorder.unready, recorder.replaced, recorder.waiters.length], [0, 0, 0], name);
    }
    // A wait step that starts with a document waiting to be made ready:
    // back() makes it ready and its restart is refused, the wait's hold has
    // back() make the next one ready, refused again, and the step stops.
    {
      const { recorder, sent } = made();
      recorder.unready = Date.now();
      await assert.rejects(recorder.run({ action: "wait", seconds: 2 }), { message: words });
      const round = ["Page.getNavigationHistory", "Page.stopScreencast", "Page.startScreencast"];
      assert.deepEqual([recorder.made, recorder.replaced, recorder.windows.length, sent], [READY_TRIES, READY_TRIES, 0, [...round, ...round]]);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A read of ready() that the browser refuses "Not attached to an active
// page" (see ready() in record.js), as Chrome 155 refused
// Page.getNavigationHistory as /a and /b sent themselves on to each other at
// their load events: the page is taken as replaced as it was made ready.
// Once the document that came since that depth began is told of, it is made
// ready at the next depth, with nothing counted; at the last depth that
// counts toward READY_TRIES and the last depth runs again, and at
// READY_TRIES the words name the document that came. Another answer, and
// that answer once the browser ended, are let out as they are. Here with a
// stand-in for the reads of each depth (readyAt()), which a script has give
// the page or be refused, the page's next document then coming 40 ms later,
// announced as a move the page asked for is (see open()).
test("a read of ready() refused as for a page being replaced makes the document that came ready at the next depth, and at the last depth counts toward READY_TRIES and makes it ready there again", { timeout: 20_000 }, async () => {
  const site = "https://acme.example/";
  const dir = tempDir();
  const notActive = () => Object.assign(new Error("Not attached to an active page"), { answered: true });
  const made = ({ script, gone = () => false, answer = notActive }) => {
    const recorder = new Recorder({ gone }, { dir, base: site });
    recorder.tab = { send: async () => ({}) };
    // Each depth the stand-in ran, and when.
    const depths = [];
    const began = [];
    recorder.readyAt = async (depth) => {
      depths.push(depth);
      began.push(Date.now());
      if (script[depths.length - 1] !== "refused") return { url: `${site}b`, title: "B" };
      setTimeout(() => {
        recorder.navAt = recorder.navAt || Date.now();
        recorder.onDocument({ type: "Navigation", frame: { id: "main", url: `${site}b`, loaderId: `L${depths.length}` } });
      }, 40);
      throw answer();
    };
    return { recorder, depths, began };
  };
  try {
    // At the first depth: the next one makes the page that came ready, once
    // the tab told of it.
    {
      const { recorder, depths, began } = made({ script: ["refused", "page"] });
      const page = await recorder.ready();
      assert.deepEqual([depths, page.title, recorder.replaced, recorder.navAt], [[0, 1], "B", 0, 0]);
      assert.ok(began[1] >= recorder.committedAt, `the next depth began ${recorder.committedAt - began[1]} ms before the document came`);
    }
    // At the last depth: counted, and the last depth runs again.
    {
      const { recorder, depths } = made({ script: ["refused", "page"] });
      const page = await recorder.ready(2);
      assert.deepEqual([depths, page.title, recorder.replaced], [[2, 2], "B", 1]);
    }
    // There after a round that was counted: the words, which name the page
    // that came.
    {
      const { recorder, depths } = made({ script: ["refused"] });
      recorder.replaced = READY_TRIES - 1;
      await assert.rejects(recorder.ready(2), { message: `${site}b moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.` });
      assert.deepEqual(depths, [2]);
    }
    // Another answer, and that answer once the browser ended.
    for (const [name, options, said] of [["another answer", { answer: () => new Error("Target closed") }, "Target closed"], ["the browser ended", { gone: () => true }, "Not attached to an active page"]]) {
      const { recorder, depths } = made({ ...options, script: ["refused", "page"] });
      await assert.rejects(recorder.ready(), { message: said }, name);
      assert.deepEqual([depths, recorder.replaced], [[0], 0], name);
    }
    // The documents the stand-in announced come before the folder goes.
    await sleep(60);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The same answer where the document that came is Chrome's own error page
// for an address that could not be opened (see replacedAsReady() in
// record.js), as where the page made ready sent itself on to an address
// whose connection failed: Chrome 155 commits that page with
// chrome-error://chromewebdata/ as its address and the address it could not
// open as unreachableUrl. At the last depth nothing is counted, and the demo
// stops at once in the words that page gives made ready (see readyAt()),
// which name that address, whatever was counted before; below the last
// depth that page is made ready at the next depth, as any page that came
// is. Counted, after a round that was counted the demo stopped in words
// that named Chrome's address as a page that moved on:
// "chrome-error://chromewebdata/ moved on or reloaded as it was made ready
// for the video, ...". Here with a stand-in for the reads of each depth
// (readyAt()) that refuses every read, another error page coming 40 ms
// after each refusal, announced as a move the page asked for is (see
// open()): made ready at the last depth again with nothing counted, such
// pages held ready() for as long as the stand-in went on.
test("a read of ready() refused as Chrome's error page replaces the page stops the demo at the last depth, with nothing counted, in the words for an address that could not be opened", { timeout: 20_000 }, async () => {
  const site = "https://acme.example/";
  const dir = tempDir();
  const made = (replaced) => {
    const recorder = new Recorder({ gone: () => false }, { dir, base: site });
    recorder.tab = { send: async () => ({}) };
    Object.assign(recorder, { url: `${site}a`, replaced });
    // Each depth the stand-in ran.
    const depths = [];
    recorder.readyAt = async (depth) => {
      depths.push(depth);
      setTimeout(() => {
        recorder.navAt = recorder.navAt || Date.now();
        recorder.onDocument({ type: "Navigation", frame: { id: "main", url: "chrome-error://chromewebdata/", unreachableUrl: `${site}dead`, loaderId: `E${depths.length}` } });
      }, 40);
      throw Object.assign(new Error("Not attached to an active page"), { answered: true });
    };
    return { recorder, depths };
  };
  try {
    for (const [name, replaced, depth, ran] of [
      ["at the last depth after a round that was counted", READY_TRIES - 1, 2, [2]],
      ["at the last depth with none counted", 0, 2, [2]],
      ["from the first depth", 0, 0, [0, 1, 2]],
    ]) {
      const { recorder, depths } = made(replaced);
      await assert.rejects(recorder.ready(depth), { message: `${site}dead could not be opened.` }, name);
      assert.deepEqual([depths, recorder.replaced], [ran, replaced], name);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The end of ready()'s last depth (see lastDepth() and moveToFollow() in
// record.js), in each order of events Chrome can give it. A move the page
// asked for since the depth began, or one asked before it whose document
// came since, as back() can start ready() with one, is one to follow below
// the last depth; at the last depth its document, come, is taken as one
// nothing announced, not made ready, so back() makes it ready, and the round
// counts toward READY_TRIES, at which the demo stops in the words for a page
// that cannot be recorded. Unfollowed, ready() returned the page it began on
// as made ready, and a window started on the document that came, as the
// site sent it (Chrome 155: a meta refresh of 2 s, and /p0 to /p4 that each
// sent themselves on 2.5 s after their load events). Chrome's own error page
// come so stops the demo in the words for the address it could not open,
// with nothing counted. A move under way at the end, or none, leaves the
// page made ready as it is. Here with the recorder's own onDocument() for
// the tab's word that a document came.
test("ready()'s last depth takes a document a move brought as one not made ready, counts the round, and stops at Chrome's error page in its address's words", () => {
  const site = "https://acme.example/";
  const words = (url) => `${url} moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`;
  const recorderAt = (replaced = 0) => {
    const recorder = new Recorder({ gone: () => false }, { dir: "unused", base: site });
    Object.assign(recorder, { url: `${site}a`, replaced });
    return recorder;
  };
  const comes = (recorder, url, unreachableUrl) => recorder.onDocument({ type: "Navigation", frame: { id: "main", url, loaderId: `L${url}`, ...(unreachableUrl ? { unreachableUrl } : {}) } });
  const now = Date.now();
  // [the case, when the move was asked against the depth's start, whether
  // its document is Chrome's error page]
  for (const [name, asked, error] of [
    ["a move asked within the depth", 10, false],
    ["a move asked before the depth, its document come within it", -10, false],
    ["a move asked within the depth, to an address that could not be opened", 10, true],
  ]) {
    for (const replaced of [0, READY_TRIES - 1]) {
      const recorder = recorderAt(replaced);
      const began = now;
      recorder.navAt = began + asked;
      // Before its document came, a move asked before the depth is none to
      // follow.
      assert.equal(recorder.moveToFollow(began), asked >= 0, name);
      const realNow = Date.now;
      Date.now = () => began + 20;
      try {
        comes(recorder, error ? "chrome-error://chromewebdata/" : `${site}b`, error ? `${site}dead` : "");
      } finally {
        Date.now = realNow;
      }
      assert.equal(recorder.unready, 0, `${name}: onDocument() took the document for the move's`);
      assert.equal(recorder.moveToFollow(began), true, name);
      const said = (() => {
        try {
          recorder.lastDepth(began, `${site}a`);
          return "";
        } catch (err) {
          return err.message;
        }
      })();
      if (error) assert.deepEqual([said, recorder.replaced], [`${site}dead could not be opened.`, replaced], name);
      else if (replaced) assert.equal(said, words(`${site}a`), name);
      else assert.deepEqual([said, recorder.unready, recorder.replaced], ["", began + 20, 1], name);
    }
  }
  // A move asked before the depth whose document came before it began is
  // the page the depth made ready; a move still under way, and none, leave
  // the page made ready as it is.
  {
    const recorder = recorderAt();
    Object.assign(recorder, { navAt: now - 30, committedAt: now - 20 });
    assert.equal(recorder.moveToFollow(now), false);
    recorder.lastDepth(now, `${site}a`);
    assert.deepEqual([recorder.unready, recorder.replaced], [0, 0]);
  }
  for (const navAt of [now + 10, 0]) {
    const recorder = recorderAt();
    Object.assign(recorder, { navAt, committedAt: now - 20 });
    assert.equal(recorder.moveToFollow(now), Boolean(navAt));
    recorder.lastDepth(now, `${site}a`);
    assert.deepEqual([recorder.unready, recorder.replaced], [0, 0], `navAt ${navAt - now}`);
  }
  // Chrome's error page that nothing announced: the words for its address,
  // nothing counted, also after a round that was counted.
  for (const replaced of [0, READY_TRIES - 1]) {
    const recorder = recorderAt(replaced);
    const began = Date.now() - 5;
    comes(recorder, "chrome-error://chromewebdata/", `${site}dead`);
    assert.ok(recorder.unready >= began);
    assert.throws(() => recorder.lastDepth(began, `${site}a`), { message: `${site}dead could not be opened.` });
    assert.equal(recorder.replaced, replaced);
  }
});

// A document nothing announced that comes once ready() has ended, before
// the restart of the stream right after it (see fresh() in record.js): the
// page made ready was replaced as it was made ready, and the round counts
// toward READY_TRIES, as a refused restart counts (see replacedAtRestart()),
// at which the demo stops in the words for a page that cannot be recorded;
// Chrome's own error page stops it at once in the words for the address it
// could not open, with nothing counted, and so does a refused restart with
// that page come. A document that came within ready(), which its last
// depth counted, and one that comes before a later restart, once the
// recording went on, are not counted here. Uncounted, a demo of /a and /b
// that sent themselves on to each other 50 ms after their load events
// ended in "No frame was recorded." in 1 of 4 runs (Chrome 155).
test("a document that replaces the page made ready before the stream restarts counts the round, and Chrome's error page stops the demo in its address's words", async () => {
  setTimeLimit(60_000);
  const site = "https://acme.example/";
  const words = `${site}a moved on or reloaded as it was made ready for the video, each time it was made ready anew, so it cannot be recorded.`;
  const recorderAt = (replaced = 0) => {
    const recorder = new Recorder({ gone: () => false }, { dir: "unused", base: site });
    const sent = [];
    recorder.tab = {
      send: async (method) => {
        sent.push(method);
        if (method === "Page.startScreencast") throw Object.assign(new Error("Not attached to an active page"), { answered: true });
        return {};
      },
    };
    // As readyAt() leaves it once it made /a ready.
    Object.assign(recorder, { url: `${site}a`, replaced, madeAt: Date.now() - 50, readyEnd: Date.now() - 10, freshDue: true });
    return { recorder, sent };
  };
  const comes = (recorder, url, unreachableUrl) => recorder.onDocument({ type: "Navigation", frame: { id: "main", url, loaderId: `L${url}`, ...(unreachableUrl ? { unreachableUrl } : {}) } });
  {
    const { recorder, sent } = recorderAt();
    comes(recorder, `${site}b`);
    await recorder.fresh();
    assert.deepEqual([recorder.replaced, sent, recorder.freshDue], [1, [], false]);
    // A later restart with that document still not made ready counts no
    // more.
    await recorder.fresh();
    assert.equal(recorder.replaced, 1);
  }
  {
    const { recorder } = recorderAt(READY_TRIES - 1);
    comes(recorder, `${site}b`);
    await assert.rejects(recorder.fresh(), { message: words });
  }
  for (const replaced of [0, READY_TRIES - 1]) {
    const { recorder } = recorderAt(replaced);
    comes(recorder, "chrome-error://chromewebdata/", `${site}dead`);
    await assert.rejects(recorder.fresh(), { message: `${site}dead could not be opened.` });
    assert.equal(recorder.replaced, replaced);
  }
  // Within ready(), which counted it, and before a restart that does not
  // follow ready() right after it.
  {
    const { recorder } = recorderAt();
    comes(recorder, `${site}b`);
    recorder.readyEnd = Date.now() + 10;
    await recorder.fresh();
    assert.equal(recorder.replaced, 0);
  }
  {
    const { recorder } = recorderAt();
    recorder.freshDue = false;
    comes(recorder, `${site}b`);
    await recorder.fresh();
    assert.equal(recorder.replaced, 0);
  }
  // A refused restart with Chrome's error page come since the page was made
  // ready: the words for its address, nothing counted.
  for (const replaced of [0, READY_TRIES - 1]) {
    const { recorder } = recorderAt(replaced);
    recorder.freshDue = false;
    setTimeout(() => {
      recorder.navAt = Date.now();
      comes(recorder, "chrome-error://chromewebdata/", `${site}dead`);
    }, 40);
    await assert.rejects(recorder.fresh(), { message: `${site}dead could not be opened.` });
    assert.equal(recorder.replaced, replaced);
  }
});

// The same answer while fresh() waits for the document (see
// replacedAtRestart() in record.js): one the back/forward cache brings back
// 40 ms after the answer, with nothing announced, ends the wait as it comes
// and is taken as onDocument() took it, counted; with none come since the
// page was made ready, and none within DOC_WAIT_MS, the answer is let out
// as it is once that time is up, not before, with nothing counted. A read
// of ready() refused so with none come since its depth began is let out
// the same way (see ready()). On the test's own clock.
test("a restart of the stream, or a read of ready(), answered as for a page being replaced waits for the document that replaced the page until DOC_WAIT_MS, and is let out as it is when none comes, with nothing counted", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  const answer = Object.assign(new Error("Not attached to an active page"), { answered: true });
  // How what call starts ended, and how long after it was called on the
  // test's clock.
  const ended = async (call) => {
    const started = Date.now();
    const end = { how: null, after: 0 };
    call().then(
      () => Object.assign(end, { how: "ended well", after: Date.now() - started }),
      (err) => Object.assign(end, { how: err, after: Date.now() - started }),
    );
    for (let i = 0; end.how === null && i < (DOC_WAIT_MS + 1_000) / 30; i++) {
      await turn();
      t.mock.timers.tick(30);
    }
    await turn();
    return end;
  };
  const made = () => {
    const recorder = new Recorder({ gone: () => false }, { dir: os.tmpdir(), base: "https://acme.example/" });
    recorder.tab = { send: async (method) => {
      if (method === "Page.startScreencast") throw answer;
      return {};
    } };
    return Object.assign(recorder, { url: "https://acme.example/a", madeAt: Date.now() });
  };
  {
    const recorder = made();
    let came = 0;
    setTimeout(() => {
      came = Date.now();
      recorder.onDocument({ type: "BackForwardCacheRestore", frame: { id: "main", url: "https://acme.example/b", loaderId: "L1" } });
    }, 40);
    const end = await ended(() => recorder.fresh());
    assert.equal(end.how, "ended well", `fresh() ended: ${end.how}`);
    assert.ok(end.after <= 100, `fresh() ended ${end.after} ms after the restart, the document came at 40 ms`);
    assert.deepEqual([recorder.unready, recorder.cutFrom, recorder.committedAt, recorder.replaced, recorder.waiters.length], [came, came - HOLD_MS, undefined, 1, 0]);
  }
  {
    const recorder = made();
    const end = await ended(() => recorder.fresh());
    assert.equal(end.how, answer, `fresh() ended: ${end.how}`);
    assert.ok(end.after >= DOC_WAIT_MS && end.after <= DOC_WAIT_MS + 100, `let out ${end.after} ms after the restart`);
    assert.deepEqual([recorder.unready, recorder.replaced, recorder.waiters.length], [0, 0, 0]);
  }
  {
    const recorder = made();
    const depths = [];
    recorder.readyAt = async (depth) => {
      depths.push(depth);
      throw answer;
    };
    const end = await ended(() => recorder.ready(2));
    assert.equal(end.how, answer, `ready() ended: ${end.how}`);
    assert.ok(end.after >= DOC_WAIT_MS && end.after <= DOC_WAIT_MS + 100, `let out ${end.after} ms after the read`);
    assert.deepEqual([depths, recorder.unready, recorder.replaced], [[2], 0, 0]);
  }
});
