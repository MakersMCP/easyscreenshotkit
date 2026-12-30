"use strict";

// The whole run in a real headless browser (skipped when none is installed),
// and with stand-ins for one: a run that fails, is stopped or runs out of
// time leaves the earlier run's files as they were; how the browser is
// started and what a start that fails says; a page's tries, the pipe and
// the watch of a page's own files; a browser or a tab that is busy, crashes
// or is killed, and what it leaves in the temp folder; how a window after
// the first and a page left out for time, an error or a missing picture are
// named in the notes; and what a site cannot make the browser do: save a
// file, or open a port or an address of this machine.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const test = require("node:test");
const vm = require("node:vm");
const { takeShots, fileNotes, pictureNotes, lostFile, lostFiles, DEVICES } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { makeTemp } = require("../skills/easyscreenshotkit/scripts/lib/temp");
const { findChrome, launch, startWait, openTab, closeTab, navigate, pipeTo, currentUrl, killBrowsers, unwritten, removeProfiles, removeStrayLocks, removeFetchFolders, fetchFolders, roomIn, BARRED, CAME, HALTED, CLOSED_UNDER, CRASHED } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor, KEPT_OUT } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { keyOf } = require("../skills/easyscreenshotkit/scripts/lib/proxy");
const { setTimeLimit, timeLeft, sleep } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { watchFiles, KEPT_FILES, FILE_URL_KEPT, SEEN_FILES } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { Recorder, NAV_HOLD, FADE, HOLD_MS } = require("../skills/easyscreenshotkit/scripts/lib/record");
const { refusalNotes, pageEntries } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { stopAll } = require("../skills/easyscreenshotkit/scripts/lib/outdir");
const { findFfmpeg } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { readPng, pngOf, serve, near, descendants, relayBrowser, crashingBrowser, runUntilOver, tempProblem, missingOnCi, sh, reachAt, onTestClock } = require("./helpers");
const { exact } = require("./build-cases");
const { CLI, MAGENTA, page, fixture, runCli, tempDir, preloadedRun, profilesOf, lockOf, stopCli, standIns, endStandIns, turn, navigating, unreachedBy, filesTab, asked, withNames, NOT_GIVEN, OTHER_PORT, noOpenssl } = require("./shots-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();

// A temp folder the kit starts no browser from skips every test that
// starts one, real or a stand-in, with the kit's own reason (see
// helpers.js tempProblem).
const noTemp = tempProblem();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || noTemp;

// A path as long as that of a browser's profile in the temp folder tmp: with one
// folder more where others may write in tmp, as on Ubuntu they may, by its mode
// alone, in any folder a user makes (see profileIn() in chrome.js).
function profileIn(tmp) {
  const { mode } = fs.statSync(tmp);
  return path.join(tmp, "easyscreenshotkit-chrome-XXXXXX", ...(mode & 0o022 && !(mode & 0o1000) ? ["0123456789abcdef"] : []));
}

// Every file and folder under dir, with each file's bytes, hidden ones too.
function snapshot(dir) {
  const out = {};
  const walk = (at, rel) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out[`${name}/`] = "";
        walk(path.join(at, entry.name), name);
      } else out[name] = fs.readFileSync(path.join(at, entry.name)).toString("base64");
    }
  };
  if (fs.existsSync(dir)) walk(dir, "");
  return out;
}

// The processes that have not ended whose command line names a profile
// anywhere, as a helper of its browser names it, from /proc: Linux only.
function naming(profile) {
  if (process.platform !== "linux") return [];
  return fs.readdirSync("/proc").filter((pid) => {
    try {
      return /^\d+$/.test(pid) && running(Number(pid)) && fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(profile);
    } catch {
      return false;
    }
  });
}

// Whether a process runs: on Linux one that has ended and waits to be
// reaped has ended too.
function running(pid) {
  if (process.platform === "linux") {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      return !/^[ZX]/.test(stat.slice(stat.lastIndexOf(")") + 2));
    } catch {
      return false;
    }
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// The processes whose command line names a profile, from /proc.
function runningWith(profile) {
  if (process.platform !== "linux") return [];
  return fs.readdirSync("/proc").filter((pid) => {
    try {
      return /^\d+$/.test(pid) && fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(`--user-data-dir=${profile}`);
    } catch {
      return false;
    }
  });
}

test("a run that fails or is stopped leaves the earlier run's files as they were and adds nothing", { skip: noBrowser, timeout: 280_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "shots");
  try {
    const { manifest } = await takeShots(origin, { dir, pages: 2, sizes: "desktop", timeLimit: 120_000 });
    assert.equal(manifest.pages.length, 2);
    fs.writeFileSync(path.join(dir, "keep-me.txt"), "mine");
    const before = snapshot(dir);
    assert.deepEqual(Object.keys(before).sort(), ["01-home-desktop.png", "02-pricing-desktop.png", "SCREENSHOTS.md", "keep-me.txt", "manifest.json", "sheet.png"]);

    // A home page that answers 404.
    await assert.rejects(takeShots(`${origin}/missing`, { dir, pages: 1, sizes: "desktop", timeLimit: 60_000 }), /answered 404, so no screenshots were taken/);
    assert.deepEqual(snapshot(dir), before);

    // No browser where CHROME_PATH points: nothing changes, and a new folder
    // is not made.
    for (const out of [dir, path.join(root, "new", "shots")]) {
      const none = spawnSync(process.execPath, [CLI, origin, "--out", out], { env: { ...process.env, CHROME_PATH: path.join(root, "no-chrome") }, encoding: "utf8" });
      assert.equal(none.status, 1);
      assert.match(none.stderr, /No Chrome, Chromium, Edge or Brave found/);
    }
    assert.deepEqual(snapshot(dir), before);
    assert.equal(fs.existsSync(path.join(root, "new")), false);

    // Stopped with SIGTERM once a page is taken, sent to the process, then
    // to its whole group as a supervisor sends it (with --json, which logs
    // nothing, once a picture is in the run's part folder): the browser, its
    // profile and the files the run had made go, and it ends by the same
    // signal. Ctrl-\ reaches the group too, and ends it with its code, as
    // raised again it would write a core file. On Windows a signal ends the
    // process at once, and nothing of the run is asked.
    const pageTaken = (stderr) => /^01 home {2}\/$/m.test(stderr);
    const pictureMade = () => {
      try {
        return fs.readdirSync(dir).some((name) => name.startsWith(".easyscreenshotkit-part-") && fs.readdirSync(path.join(dir, name), { recursive: true }).some((file) => file.endsWith(".png")));
      } catch {
        return false;
      }
    };
    for (const [group, signal] of process.platform === "win32" ? [] : [[false, "SIGTERM"], [true, "SIGTERM"], [true, "SIGQUIT"]]) {
      const stopped = await stopCli([origin, "--out", dir, "--sizes", "desktop,mobile", ...(group ? ["--json"] : [])], { stopAt: group ? pictureMade : pageTaken, group, signal });
      assert.ok(stopped.sent, stopped.stderr);
      if (process.platform === "linux") assert.equal(stopped.profiles.length, 1);
      assert.deepEqual([stopped.status, stopped.signal], signal === "SIGQUIT" ? [131, null] : [null, signal], stopped.stderr);
      assert.match(stopped.stderr, new RegExp(`easyscreenshotkit: stopped\\. ${dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} is as it was before this run\\.`));
      if (group) assert.deepEqual(JSON.parse(stopped.stdout || "null"), { ok: false, error: `stopped. ${dir} is as it was before this run.` });
      assert.deepEqual(snapshot(dir), before, group ? "group" : "process");
      // Nothing of the browser is left in the temp folder: its profile, nor
      // the lock folder that a browser killed outright cannot remove.
      if (process.platform === "linux") assert.equal(stopped.locks.length, 1, "a lock folder to look for");
      for (const left of [...stopped.profiles, ...stopped.locks]) assert.equal(fs.existsSync(left), false, left);
      // Nor any process of the browser, which could make its profile again.
      for (const profile of stopped.profiles) assert.deepEqual(naming(profile), [], profile);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A run given little time keeps a share of it for each page the user named
// and each window, in step with its --timeout: given 30 s it kept 45 s for
// each page, so it left out the address given and each --page as time ran
// out a few seconds in, and put the home page alone in the place of an
// earlier run.
test("a short --timeout takes the pages asked for, in each size", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "shots");
  try {
    const earlier = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", dir]);
    assert.equal(earlier.status, 0, earlier.stderr);
    const quick = await runCli([`${origin}/pricing`, "--pages", "2", "--page", "/features", "--sizes", "desktop,mobile", "--timeout", "30", "--out", dir]);
    assert.equal(quick.status, 0, quick.stderr);
    const { pages } = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
    assert.deepEqual(pages.map((p) => [p.slug, p.why, p.shots.map((shot) => shot.size)]), [["home", "the home page", ["desktop", "mobile"]], ["pricing", "the address given", ["desktop", "mobile"]], ["features", "asked for with --page", ["desktop", "mobile"]]]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A --page a short run has no time for is named in its notes, and only
// there: when a page it took links to it by #route, it was listed with the
// #route links the tour does not follow too, with the words to give it as
// a page, as it was given. Here a --page that never answers takes the run's
// time, and the home page links to the view asked for after it.
test("a --page left out for want of time is not listed as a #route link to give with --page", { skip: noBrowser, timeout: 150_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const held = [];
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools", '<h1>Acme</h1><p><a href="/app/#/light">Light</a> <a href="/app/#/plants">Plants</a></p><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    if (req.url === "/app/") return res.writeHead(200, html).end(page("App | Acme", "<h1>App</h1><div style=\"height:1400px\"></div>"));
    if (req.url === "/slow") return void held.push(res);
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  try {
    const run = await runCli([origin, "--pages", "2", "--page", "/slow", "--page", "/app/#/light", "--sizes", "desktop", "--timeout", "30", "--json", "--out", path.join(root, "shots")]);
    assert.equal(run.status, 0, run.stderr);
    const manifest = JSON.parse(run.stdout);
    const light = `${origin}/app/#/light`;
    assert.ok(manifest.notes.includes(`${light} was asked for but not taken: time ran out; give more with --timeout.`), manifest.notes.join("\n"));
    assert.deepEqual(manifest.skipped.filter((skip) => skip.url === light || skip.url === `${origin}/slow`), []);
    // A #route link to a view nobody asked for is still listed.
    assert.ok(manifest.skipped.some((skip) => skip.url === `${origin}/app/#/plants` && /give it as a page/.test(skip.reason)), JSON.stringify(manifest.skipped));
  } finally {
    for (const res of held) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A run whose home page left no time for the address given fails, and
// leaves an earlier run as it was, as a demo's tour does with no time to
// show it: with the home page asked for with --page as well, it went on
// with the home page alone, exited with 0 and replaced the earlier run.
test("a run with no time left for the address given fails and leaves the earlier run as it was", { skip: noBrowser, timeout: 150_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  let slow = false;
  const { server, origin } = await serve((req, res) => {
    const answer = () => res.writeHead(200, html).end(page(req.url === "/" ? "Acme | Tools" : "Pricing | Acme", `<h1>${req.url === "/" ? "Acme" : "Pricing"}</h1><div style="height:1400px;background:rgb(0,160,0)"></div>`));
    if (req.url !== "/" && req.url !== "/pricing") return res.writeHead(404).end("not found");
    // Given 60 s, the run keeps 20 s for the address given: the home page
    // leaves it about 14.
    if (req.url === "/" && slow) setTimeout(answer, 44_000);
    else answer();
  });
  const root = tempDir();
  const dir = path.join(root, "shots");
  try {
    const earlier = await runCli([`${origin}/pricing`, "--pages", "1", "--sizes", "desktop", "--out", dir]);
    assert.equal(earlier.status, 0, earlier.stderr);
    const before = snapshot(dir);
    slow = true;
    const late = await runCli([`${origin}/pricing`, "--pages", "2", "--page", "/", "--sizes", "desktop", "--timeout", "60", "--out", dir]);
    assert.equal(late.status, 1, late.stdout);
    assert.equal(late.stderr.trim().split("\n").pop(), `easyscreenshotkit: ${origin}/pricing was asked for but not taken: time ran out; give more with --timeout. No screenshots were saved.`);
    assert.deepEqual(snapshot(dir), before);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A run that takes none of the pages the user named, the address given and
// each --page, fails and leaves an earlier run as it was, as a run of one
// page does over the address given: one that left out an address given that
// answered an error, a bot check or with a file put the home page and pages
// it picked itself in its place, with 0.
test("a run that takes none of the pages asked for fails and leaves the earlier run as it was", { skip: noBrowser, timeout: 240_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "shots");
  const manifestOf = () => JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  try {
    const earlier = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", dir]);
    assert.equal(earlier.status, 0, earlier.stderr);
    const before = snapshot(dir);
    const missing = `${origin}/missing`;
    const words = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const [args, message] of [
      [[missing], words(`${missing} was asked for but not taken: the page answered 404. No screenshots were saved.`)],
      [[`${origin}/docs`], words(`${origin}/docs was asked for but not taken: a bot check instead of the page. No screenshots were saved.`)],
      [[missing, "--page", "/nothing"], `${words(`${missing} was asked for but not taken: the page answered 404. ${origin}/nothing was asked for but not taken: could not be opened: net::`)}ERR_[A-Z_]+\\. No screenshots were saved\\.`],
    ]) {
      const failed = await runCli([...args, "--pages", "3", "--sizes", "desktop", "--out", dir]);
      assert.equal(failed.status, 1, failed.stdout);
      assert.match(failed.stderr.trim().split("\n").pop(), new RegExp(`^easyscreenshotkit: ${message}$`));
      assert.deepEqual(snapshot(dir), before, args.join(" "));
    }
    // One whose --page is a page it took already, here the home page, has
    // one of the pages asked for: it goes on, and names both.
    const same = await runCli([missing, "--pages", "2", "--page", "/", "--sizes", "desktop", "--out", dir]);
    assert.equal(same.status, 0, same.stderr);
    assert.equal(manifestOf().pages[0].slug, "home");
    for (const note of [`${missing} was asked for but not taken: the page answered 404.`, `${origin}/ was asked for but not taken: the same page as home.`]) {
      assert.ok(manifestOf().notes.includes(note), manifestOf().notes.join("\n"));
    }
    // One that took a page asked for goes on, and names the other.
    const one = await runCli([missing, "--pages", "3", "--page", "/features", "--sizes", "desktop", "--out", dir]);
    assert.equal(one.status, 0, one.stderr);
    assert.deepEqual(manifestOf().pages.map((p) => p.slug), ["home", "features", "pricing"]);
    assert.ok(manifestOf().notes.includes(`${missing} was asked for but not taken: the page answered 404.`), manifestOf().notes.join("\n"));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A browser that ends in the middle of a run, as a crash or an out-of-memory
// kill ends it, takes the pages and windows the run had still to take. The
// run fails and says why, and leaves the earlier run's files as they were,
// with nothing of the browser in the temp folder, whether it ended as the
// pages were taken or as the sheet was drawn. Before, the run went on, left
// the pages it had still to open out as too slow to answer, or the sheet
// out without a word, and put what it had in place of the earlier run.
test("a run whose browser ends in the middle of it fails, and leaves the earlier run's files as they were", { skip: noBrowser || (process.platform !== "linux" && "the browser's process is read from /proc"), timeout: 240_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "shots");
  try {
    await takeShots(origin, { dir, pages: 2, sizes: "desktop", timeLimit: 100_000 });
    const before = snapshot(dir);
    const points = [(stderr) => /^01 home {2}\/$/m.test(stderr), (stderr) => /^Drawing the sheet$/m.test(stderr)];
    for (const [i, stopAt] of points.entries()) {
      const killed = await stopCli([origin, "--out", dir, "--pages", "2", "--sizes", "desktop,mobile", "--timeout", "90"], { stopAt, browser: true });
      assert.ok(killed.sent, killed.stderr);
      assert.equal(killed.profiles.length, 1);
      for (const left of [...killed.profiles, ...killed.locks]) assert.equal(fs.existsSync(left), false, left);
      // Ended a moment after the sheet was drawn, the run had all it needed.
      if (i === 1 && killed.status === 0) {
        assert.ok(JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")).sheet, killed.stdout);
        assert.ok(fs.existsSync(path.join(dir, "sheet.png")));
        continue;
      }
      assert.equal(killed.status, 1, `${killed.stdout}\n${killed.stderr}`);
      assert.match(killed.stderr, /^easyscreenshotkit: The browser ended in the middle of the run \(it crashed, or was killed\), so no screenshots were saved\.$/m);
      assert.deepEqual(snapshot(dir), before, `killed at point ${i}`);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A browser that stops answering in the middle of a run, as one that hangs
// does, stopped here after the first page: every window and page after it
// waited out its minute, the sheet a minute more past --timeout, and the run
// ended with 0 and put its one picture in place of the earlier run's. It
// fails within half a minute or so of the stop, whatever call or window's
// connection the stop lands in, its browser killed and gone from the temp
// folder, and the earlier files stay as they were.
test("a run whose browser stops answering in the middle of it fails, and leaves the earlier run's files as they were", { skip: noBrowser || (process.platform !== "linux" && "the browser's process is read from /proc"), timeout: 240_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "shots");
  let frozen = null;
  try {
    await takeShots(origin, { dir, pages: 2, sizes: "desktop", timeLimit: 100_000 });
    const before = snapshot(dir);
    frozen = await stopCli([origin, "--out", dir, "--pages", "3", "--sizes", "desktop,mobile", "--timeout", "120"], { stopAt: (stderr) => /^01 home {2}\/$/m.test(stderr), browser: "stop" });
    assert.ok(frozen.sent, frozen.stderr);
    assert.equal(frozen.status, 1, `${frozen.stdout}\n${frozen.stderr}`);
    assert.match(frozen.stderr, /^easyscreenshotkit: The browser stopped answering in the middle of the run, so no screenshots were saved\. The machine may be too busy: try again\.$/m);
    // The kit's own 15 s that a call waits and 10 s for the browser's version:
    // 26.1 s here (a load of about 20), and 45 s leaves the rest to a slower
    // machine.
    assert.ok(frozen.seconds < 45, `${frozen.seconds} s after the stop`);
    assert.deepEqual(snapshot(dir), before);
    assert.throws(() => process.kill(frozen.target, 0), { code: "ESRCH" }, "the browser is still there");
    assert.equal(frozen.profiles.length, 1);
    for (const left of [...frozen.profiles, ...frozen.locks]) assert.equal(fs.existsSync(left), false, left);
  } finally {
    // A browser the run left stopped is ended here, told by its profile.
    if (frozen && frozen.target && frozen.profiles.length && runningWith(frozen.profiles[0]).includes(String(frozen.target))) {
      for (const signal of ["SIGCONT", "SIGKILL"]) {
        try {
          process.kill(frozen.target, signal);
        } catch {
          // Gone.
        }
      }
    }
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A run ends well only with whole files: a picture that reached the disk cut
// short does not take the place of the earlier run's.
test("a run whose picture came out cut short fails, and leaves the earlier run's files as they were", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "shots");
  const write = fs.writeFileSync;
  try {
    await takeShots(origin, { dir, pages: 1, sizes: "desktop", timeLimit: 50_000 });
    const before = snapshot(dir);
    fs.writeFileSync = (file, data, ...rest) => write(file, /-desktop\.png$/.test(String(file)) ? data.subarray(0, data.length - 7) : data, ...rest);
    await assert.rejects(takeShots(origin, { dir, pages: 1, sizes: "desktop", timeLimit: 50_000 }), /^Error: 01-home-desktop\.png came out cut short \(the disk, or your disk quota, may be full\), so no screenshots were saved\.$/);
    fs.writeFileSync = write;
    assert.deepEqual(snapshot(dir), before);
  } finally {
    fs.writeFileSync = write;
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A preload for the CLI: writing a file whose path matches FULL_FOR fails as
// a full disk fails it, or as a full quota does, which Node calls UNKNOWN.
// FULL_TOLD, a file it makes the moment that happens.
const FULL_DISK = `
  const fs = require("fs");
  const write = fs.writeFileSync;
  fs.writeFileSync = (file, ...rest) => {
    if (!new RegExp(process.env.FULL_FOR).test(String(file))) return write(file, ...rest);
    if (process.env.FULL_TOLD) write(process.env.FULL_TOLD, "");
    throw Object.assign(new Error("full"), process.env.FULL_AS === "quota" ? { code: "UNKNOWN", errno: -122, syscall: "write" } : { code: "ENOSPC", errno: -28, syscall: "write" });
  };
`;
const asPattern = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A run that could not save a file has not ended well, whichever file it
// was. A window after the first and the sheet were each a note, the run
// exited with 0, and it replaced an earlier run with one that lacked them.
test("a window after the first or a sheet that cannot be saved fails the run, and leaves the earlier run's files as they were", { skip: noBrowser, timeout: 200_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "shots");
  const preload = path.join(root, "full-disk.js");
  fs.writeFileSync(preload, FULL_DISK);
  try {
    await takeShots(origin, { dir, pages: 1, sizes: "desktop,mobile", timeLimit: 100_000 });
    const before = snapshot(dir);
    assert.deepEqual(Object.keys(before).sort(), ["01-home-desktop.png", "01-home-mobile.png", "SCREENSHOTS.md", "manifest.json", "sheet.png"]);
    for (const [file, as] of [["01-home-mobile.png", "ENOSPC"], ["01-home-mobile.png", "quota"], ["sheet.png", "ENOSPC"], ["sheet.png", "quota"], ["sheet.html", "ENOSPC"]]) {
      const env = { ...process.env, FULL_FOR: `${asPattern(file)}$`, FULL_AS: as };
      const failed = await runCli([origin, "--pages", "1", "--sizes", "desktop,mobile", "--out", dir], { env, preload });
      assert.equal(failed.status, 1, `${file} ${as}\n${failed.stdout}\n${failed.stderr}`);
      assert.ok(failed.stderr.includes(`easyscreenshotkit: Could not save ${file} in ${dir}: the disk, or your disk quota, is full\n`), failed.stderr);
      assert.deepEqual(snapshot(dir), before, `${file} ${as}`);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Windows and pages that are still to be taken once a window could not be
// saved are not opened: the run fails over that one, and the rest cost it no
// time. The page opened meanwhile is held back by the server until the save
// has failed, so what comes after it is known to come after that.
const untilMade = async (file) => {
  for (let i = 0; i < 1_600 && !fs.existsSync(file); i++) await sleep(50);
};

test("a run opens no more windows once one could not be saved", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin, seen } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "shots");
  const preload = path.join(root, "full-disk.js");
  fs.writeFileSync(preload, FULL_DISK);
  try {
    // Two windows at a time: the phone's and the iPhone's cannot be saved,
    // whichever ends first, and 1024x768 is the one still to come.
    const failed = await runCli([origin, "--pages", "1", "--sizes", "desktop,mobile,iphone,1024x768", "--out", dir], { env: { ...process.env, FULL_FOR: "-home-(mobile|iphone)\\.png$" }, preload });
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.stderr, /Could not save 01-home-(mobile|iphone)\.png in .*: the disk, or your disk quota, is full/);
    assert.equal(fs.existsSync(dir), false);
    // The desktop's window, and no second one with a desktop's browser.
    assert.equal(seen.filter(({ url, agent }) => url === "/" && !/Android|iPhone/.test(agent)).length, 1, seen.map(({ url }) => url).join(" "));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a run opens no --page after a window could not be saved", { skip: noBrowser, timeout: 120_000 }, async () => {
  const root = tempDir();
  const told = path.join(root, "told");
  const { server, origin, seen } = await fixture({ hold: (req) => (req.url === "/integrations" ? untilMade(told) : null) });
  const dir = path.join(root, "shots");
  const preload = path.join(root, "full-disk.js");
  fs.writeFileSync(preload, FULL_DISK);
  try {
    const failed = await runCli([origin, "--pages", "1", "--page", "/integrations", "--page", "/about", "--sizes", "desktop,mobile", "--out", dir], { env: { ...process.env, FULL_FOR: "-home-mobile\\.png$", FULL_TOLD: told }, preload });
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.stderr, /Could not save 01-home-mobile\.png in .*: the disk, or your disk quota, is full/);
    assert.equal(fs.existsSync(dir), false);
    assert.ok(seen.some(({ url }) => url === "/integrations"), seen.map(({ url }) => url).join(" "));
    assert.deepEqual(seen.filter(({ url }) => url === "/about"), []);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a tour opens no more pages after a window could not be saved", { skip: noBrowser, timeout: 120_000 }, async () => {
  const root = tempDir();
  const told = path.join(root, "told");
  const { server, origin, seen } = await fixture({ hold: (req) => (req.url === "/pricing" ? untilMade(told) : null) });
  const dir = path.join(root, "shots");
  const preload = path.join(root, "full-disk.js");
  fs.writeFileSync(preload, FULL_DISK);
  try {
    const failed = await runCli([origin, "--pages", "3", "--sizes", "desktop,mobile", "--out", dir], { env: { ...process.env, FULL_FOR: "-home-mobile\\.png$", FULL_TOLD: told }, preload });
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.stderr, /Could not save 01-home-mobile\.png in .*: the disk, or your disk quota, is full/);
    assert.equal(fs.existsSync(dir), false);
    // The first page of the tour may have been on its way. The others on
    // the home page's menu get no request.
    assert.deepEqual(seen.filter(({ url }) => ["/features", "/old-features", "/integrations", "/blog", "/about", "/docs"].includes(url)), []);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A browser that cannot start on a disk with no room for its profile was
// told to try again.
test("a browser that did not start with a nearly full temp folder says so", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const fake = path.join(root, "browser");
  fs.writeFileSync(fake, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const before = process.env.CHROME_PATH;
  const statfs = fs.statfsSync;
  process.env.CHROME_PATH = fake;
  try {
    fs.statfsSync = () => ({ bsize: 4096, bavail: 75 });
    await assert.rejects(launch(), new RegExp(`^Error: browser did not start: the temp folder, ${asPattern(os.tmpdir())}, has only 300 KB free\\. Free some space there, or point TMPDIR at another disk\\.$`));
    fs.statfsSync = () => ({ bsize: 4096, bavail: 1_000_000 });
    await assert.rejects(launch(), /^Error: browser did not start\. Try again, or point CHROME_PATH at another browser\.$/);
  } finally {
    fs.statfsSync = statfs;
    if (before === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = before;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Until 0.4.0 the way out was TMPDIR on Windows too, which nothing reads there.
test("a temp folder that cannot take the browser's profile is said with the setting that names it on each system", (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  t.after(() => Object.defineProperty(process, "platform", platform));
  for (const [system, setting] of [["win32", "TEMP"], ["darwin", "TMPDIR"], ["linux", "TMPDIR"]]) {
    Object.defineProperty(process, "platform", { ...platform, value: system });
    assert.equal(unwritten(Object.assign(new Error("EACCES: permission denied, mkdtemp 'x'"), { code: "EACCES", errno: -13, syscall: "mkdtemp" })), `the temp folder, ${os.tmpdir()}, cannot be written (permission denied). Point ${setting} at a folder this user can write to`);
    assert.equal(unwritten({ code: "ENAMETOOLONG" }), `the temp folder's path, ${os.tmpdir()}, or a name in it, is too long for the browser's profile in it. Point ${setting} at a folder with a shorter path`);
  }
});

// The profile of a browser that did not start is removed a second time, as
// its helpers can make it again a moment after it went: a removal that
// failed then, as one a helper writing in it can make fail, gave the run
// Node's bare words in place of why the browser did not start. Here every
// removal of a profile fails.
test("a profile that cannot be removed after a browser that did not start leaves the reason as it was", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(tmp, { mode: 0o700 });
  const fake = path.join(root, "browser");
  fs.writeFileSync(fake, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const saved = { CHROME_PATH: process.env.CHROME_PATH, TMPDIR: process.env.TMPDIR };
  const remove = fs.rmSync;
  Object.assign(process.env, { CHROME_PATH: fake, TMPDIR: tmp });
  try {
    fs.rmSync = (file, ...rest) => {
      if (path.basename(String(file)).startsWith("easyscreenshotkit-chrome-")) throw Object.assign(new Error(`ENOTEMPTY: directory not empty, rmdir '${file}'`), { code: "ENOTEMPTY", syscall: "rmdir" });
      return remove(file, ...rest);
    };
    setTimeLimit(60_000);
    await assert.rejects(launch(), { message: "browser did not start. Try again, or point CHROME_PATH at another browser." });
  } finally {
    fs.rmSync = remove;
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Node.js 24's removal does not wait between the tries it is asked for, and
// gives an error with an empty code for a folder something still writes in,
// or says nothing and leaves it: two rounds of it were over in a moment, and
// the profile stayed in the temp folder. Here a removal does nothing eight
// times, in either way, before the system lets the folder go.
test("a browser's profile that something still holds as the browser ends goes once it is let go, whether its removal fails with no code or says nothing", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(tmp, { mode: 0o700 });
  const fake = path.join(root, "browser");
  fs.writeFileSync(fake, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const saved = { CHROME_PATH: process.env.CHROME_PATH, TMPDIR: process.env.TMPDIR };
  const remove = fs.rmSync;
  Object.assign(process.env, { CHROME_PATH: fake, TMPDIR: tmp });
  let held = 0;
  let fails = false;
  try {
    fs.rmSync = (file, ...rest) => {
      if (!path.basename(String(file)).startsWith("easyscreenshotkit-chrome-") || held <= 0) return remove(file, ...rest);
      held -= 1;
      if (fails) throw Object.assign(new Error(""), { code: "" });
    };
    setTimeLimit(60_000);
    for (fails of [true, false]) {
      const how = fails ? "fails" : "says nothing";
      held = 8;
      await assert.rejects(launch(), { message: "browser did not start. Try again, or point CHROME_PATH at another browser." });
      assert.deepEqual([held, fs.readdirSync(tmp)], [0, []], how);
      // As a run that is stopped removes it, with the time it has left.
      const profile = makeTemp(tmp, "easyscreenshotkit-chrome-");
      held = 8;
      removeProfiles([{ profile, lock: "", fetching: null, processes: [] }], Date.now() + 5_000);
      assert.deepEqual([held, fs.readdirSync(tmp)], [0, []], how);
    }
  } finally {
    fs.rmSync = remove;
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A browser that ended before it answered and printed why, in words that
// trying again or another browser would not help with, was told to try
// again or to get another: Chrome's line is quoted, with what to do. A
// program CHROME_PATH names that starts the browser with its file
// descriptors 3 and 4 closed worked with 0.1.1, which read a port; the
// browser takes its pipe on them now. A sandbox that cannot start, as in a
// container that does not let it for a user who is not root, failed every
// run the same way. So do the lock of its profile, the files, processes and
// threads it may have, and what the loader or the shell said of the program
// a launcher script starts. Lines of Chrome's that say nothing of it, as
// its D-Bus lines, are not quoted.
test("a browser that did not start and said why is quoted, with what to do", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const before = process.env.CHROME_PATH;
  const fake = path.join(root, "browser");
  const sandbox = "Its sandbox could not start: on Linux a browser's own package sets the sandbox up, and a container has to let it start, as Docker does with --security-opt seccomp=unconfined.";
  const threads = "[3:3:1112/050000.1:ERROR:base/threading/platform_thread_posix.cc:162] pthread_create: Resource temporarily unavailable (11)";
  const short = "The system started no more processes or threads for this user: run fewer jobs at once, or raise that limit (ulimit -u, or a container's pids limit).";
  const deepLauncher = `/home/ada/${"browsers/".repeat(9)}chrome`;
  try {
    for (const [printed, said] of [
      ["[123:123:1112/050000.123456:ERROR:chrome/app/chrome_main_delegate.cc:1171] Remote debugging pipe file descriptors are not open.", `it printed "Remote debugging pipe file descriptors are not open.". A program that starts the browser has to hand it easyscreenshotkit's pipe, its file descriptors 3 and 4: point CHROME_PATH at the browser's own program, or at one that hands those on.`],
      ["[1:1:1112/050000.1:FATAL:zygote_host_impl_linux.cc(127)] No usable sandbox! If you are running on Ubuntu 23.10+ or another Linux distro that has disabled unprivileged user namespaces with AppArmor, see https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md.", `it printed "${"No usable sandbox! If you are running on Ubuntu 23.10+ or another Linux distro that has disabled unprivileged user namespaces with AppArmor, see https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md".slice(0, 200)}...". ${sandbox}`],
      ["Failed to move to new namespace: PID namespaces supported, Network namespace supported, but failed: errno = Operation not permitted", `it printed "Failed to move to new namespace: PID namespaces supported, Network namespace supported, but failed: errno = Operation not permitted". ${sandbox}`],
      ["[1:1:1112/050000.1:ERROR:base/files/file_util_posix.cc(612)] mkstemp: Too many open files (24)", 'it printed "mkstemp: Too many open files (24)". The browser had as many files open as it may: raise that limit, as ulimit -n does, and run again.'],
      // Chrome's two lines in a temp folder on a disk that takes no
      // symbolic links, which the run said nothing of: the first is quoted.
      ["[3762707:3762707:1112/073448.953915:ERROR:chrome/browser/process_singleton_posix.cc:347] Failed to create /tmp/t/easyscreenshotkit-chrome-a1b2c3/SingletonLock: Operation not permitted (1)\n[3762707:3762707:1112/073448.954745:ERROR:chrome/app/chrome_main_delegate.cc:569] Failed to create a ProcessSingleton for your profile directory. This means that running multiple instances would start multiple browser processes rather than opening a new window in the existing process. Aborting now to avoid profile corruption.", `it printed "Failed to create /tmp/t/easyscreenshotkit-chrome-a1b2c3/SingletonLock: Operation not permitted (1)". The lock of the browser's profile, a symbolic link in the temp folder, could not be made: point TMPDIR at a folder on another disk, one that takes symbolic links.`],
      // A user with as many processes and threads as it may have, as ulimit
      // -u or a container's pids limit allows, which the run told to try
      // again or to get another browser.
      [threads, `it printed "pthread_create: Resource temporarily unavailable (11)". ${short}`],
      // The same line in the middle of much more, as a browser short of
      // threads prints from each of its processes: what is kept of it, its
      // last 8,000 characters, starts 12 characters into the line, and the
      // place in Chrome's code it starts with, cut short, was quoted too.
      [`${threads}\n${"y".repeat(8010 - threads.length)}`, `it printed "pthread_create: Resource temporarily unavailable (11)". ${short}`],
      // And with far more after it, as a browser short of threads prints of
      // its network service, which it starts again and again: its last
      // 8,000 characters held none of the line, and the run said only that
      // it did not start.
      [`${threads}\n${"[1:1:1112/050000.1:ERROR:content/browser/network_service_instance_impl.cc:653] Network service crashed or was terminated, restarting service.\n".repeat(200)}`, `it printed "pthread_create: Resource temporarily unavailable (11)". ${short}`],
      // What the loader and the shell print of a program that a launcher
      // script starts, as google-chrome on PATH does on Linux, that needs a
      // library the machine lacks or is made for another system: only a
      // program started itself was looked at, and the run said to try again.
      ["/opt/google/chrome/chrome: error while loading shared libraries: libnss3.so: cannot open shared object file: No such file or directory", `it printed "/opt/google/chrome/chrome: error while loading shared libraries: libnss3.so: cannot open shared object file: No such file or directory". A library the browser needs is missing, or it is made for another system: reinstall it with its package manager, or point CHROME_PATH at one that runs.`],
      ["/usr/bin/google-chrome: line 45: /opt/google/chrome/chrome: cannot execute binary file: Exec format error", `it printed "/usr/bin/google-chrome: line 45: /opt/google/chrome/chrome: cannot execute binary file: Exec format error". A library the browser needs is missing, or it is made for another system: reinstall it with its package manager, or point CHROME_PATH at one that runs.`],
      // The same of a launcher in a deep folder: the line names both paths
      // in more than 200 characters before its words, and its first 200
      // were quoted, the paths alone. Its last 200 are, and a line whose
      // words end in its first 200, as the sandbox's above, keeps those.
      [`${deepLauncher}/google-chrome: line 30: ${deepLauncher}/chrome: cannot execute binary file: Exec format error`, `it printed "...${`${deepLauncher}/google-chrome: line 30: ${deepLauncher}/chrome: cannot execute binary file: Exec format error`.slice(-200)}". A library the browser needs is missing, or it is made for another system: reinstall it with its package manager, or point CHROME_PATH at one that runs.`],
      // What bash 5.2 and later print of a program whose loader the machine
      // lacks, as one built for another libc, which the run did not know.
      ["/usr/bin/google-chrome: line 45: /opt/google/chrome/chrome: cannot execute: required file not found", `it printed "/usr/bin/google-chrome: line 45: /opt/google/chrome/chrome: cannot execute: required file not found". A library the browser needs is missing, or it is made for another system: reinstall it with its package manager, or point CHROME_PATH at one that runs.`],
    ]) {
      fs.writeFileSync(fake, `#!/bin/sh\necho '[1:1:1112/050000.1:ERROR:dbus/bus.cc:408] Failed to connect to the bus: Could not parse server address' >&2\necho '${printed.replace(/'/g, "'\\''")}' >&2\nexit 1\n`, { mode: 0o755 });
      process.env.CHROME_PATH = fake;
      await assert.rejects(launch(), { message: `browser did not start: ${said}` });
    }
    fs.writeFileSync(fake, "#!/bin/sh\necho '[1:1:1112/050000.1:ERROR:dbus/bus.cc:408] Failed to connect to the bus: Could not parse server address' >&2\nexit 1\n", { mode: 0o755 });
    await assert.rejects(launch(), { message: "browser did not start. Try again, or point CHROME_PATH at another browser." });
  } finally {
    if (before === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = before;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Chrome short of threads, under a limit of processes or threads, closes
// its pipe at once and can still be running seconds later. It did not
// answer because it could not start, not because the machine was slow:
// the line it printed is quoted, where the run said it started but did not
// answer in 60 s, a few seconds in.
test("a browser that closes its pipe and goes on running is quoted, not said to be slow to answer", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const before = process.env.CHROME_PATH;
  const fake = path.join(root, "browser");
  fs.writeFileSync(fake, "#!/bin/sh\nexec 3<&- 4>&-\necho '[3:3:1112/050000.1:ERROR:base/threading/platform_thread_posix.cc:162] pthread_create: Resource temporarily unavailable (11)' >&2\nexec sleep 5\n", { mode: 0o755 });
  process.env.CHROME_PATH = fake;
  try {
    setTimeLimit(120_000);
    const started = Date.now();
    await assert.rejects(launch(), { message: 'browser did not start: it printed "pthread_create: Resource temporarily unavailable (11)". The system started no more processes or threads for this user: run fewer jobs at once, or raise that limit (ulimit -u, or a container\'s pids limit).' });
    const seconds = (Date.now() - started) / 1000;
    // The run ended 3.3 s after its start here (a load of about 20), where one
    // that took such a browser for slow waited its minute: 30 s holds on a
    // machine nine times slower.
    assert.ok(seconds < 30, `${seconds} s`);
  } finally {
    if (before === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = before;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same with Chrome itself behind a program that closes the pipe's file
// descriptors before it starts it: the run stops before any work, makes no
// folder and leaves nothing in the temp folder.
test("a program that starts the browser without the kit's pipe is named so, before any work", { skip: noBrowser || (process.platform === "win32" && "the wrapper is a shell script"), timeout: 90_000 }, async () => {
  const root = tempDir();
  const wrapper = path.join(root, "chrome-closefds");
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec 3<&- 4<&-\nexec ${sh(findChrome())} "$@"\n`, { mode: 0o755 });
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(tmp);
  try {
    const run = await runCli(["http://127.0.0.1:9/", "--pages", "1", "--out", path.join(root, "shots")], { env: { ...process.env, CHROME_PATH: wrapper, TMPDIR: tmp } });
    assert.equal(run.status, 1, run.stderr);
    assert.equal(run.stderr.trim().split("\n").pop(), `easyscreenshotkit: chrome-closefds did not start: it printed "Remote debugging pipe file descriptors are not open.". A program that starts the browser has to hand it easyscreenshotkit's pipe, its file descriptors 3 and 4: point CHROME_PATH at the browser's own program, or at one that hands those on.`);
    assert.equal(fs.existsSync(path.join(root, "shots")), false);
    assert.deepEqual(fs.readdirSync(tmp), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A program that CHROME_PATH names and that starts the browser can leave a
// program of its own running, which holds the other ends of the browser's
// pipes: the run's process waited for it to end before it exited, its
// files saved and its summary printed, where 0.1.1 exited at once. On
// Linux it is a process of the browser's, which ends with it.
test("a run exits once it is over, though a program the browser's wrapper left running holds its pipes", { skip: noBrowser || (process.platform === "win32" && "the wrapper is a shell script"), timeout: 120_000 }, async () => {
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools", "<h1>Acme</h1>")));
  const root = tempDir();
  const pid = path.join(root, "leftover.pid");
  const wrapper = path.join(root, "chrome-leftover");
  fs.writeFileSync(wrapper, `#!/bin/sh\nsleep 600 &\necho $! > ${sh(pid)}\nexec ${sh(findChrome())} "$@"\n`, { mode: 0o755 });
  try {
    const run = await runUntilOver(CLI, [origin, "--pages", "1", "--sizes", "desktop", "--json", "--out", path.join(root, "shots")], { env: { ...process.env, CHROME_PATH: wrapper } });
    assert.equal(run.held, undefined, `the run printed its manifest and had not exited 20 s later\n${run.stderr}`);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(run.stdout).pages.length, 1);
    // Not waited for: on Linux it ended with the browser, as every process
    // of the browser does (see chrome.js endAll()), and elsewhere it is
    // still running.
    assert.equal(running(Number(fs.readFileSync(pid, "utf8"))), process.platform !== "linux");
  } finally {
    try {
      process.kill(Number(fs.readFileSync(pid, "utf8")), "SIGKILL");
    } catch {
      // Not started, or ended already.
    }
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A browser that is slow to answer, as one is on a busy machine, has more
// time when the run has it, and says what did not answer and what to do.
// Its start, its address and its connection ended in a browser that "did
// not start"; a window, in "Target.createTarget timed out"; a page that did
// not answer, in "Page.navigate timed out".
// A browser too busy to take the order that holds its pages to the run's
// addresses in time fails that window with a sentence of its own, and the
// next window asks it again: the failure was kept for the browser's life,
// and every window after it failed at once with "The browser did not open a
// window in 60 s", which had not happened. Here the browser is a stand-in
// whose first answer to that order never comes.
test("a browser that did not take the order for the run's addresses in time says so, and the next window asks it again", async () => {
  setTimeLimit(600_000);
  let asked = 0;
  const heard = {};
  const browser = {
    on(method) {
      heard[method] = (heard[method] || 0) + 1;
    },
    off() {},
    async send(method) {
      if (method === "Fetch.enable" && ++asked === 1) throw Object.assign(new Error("Fetch.enable timed out"), { timedOut: true });
      if (method === "Target.createTarget") return { targetId: `T${asked}` };
      if (method === "Target.attachToTarget") return { sessionId: `S${asked}` };
      return {};
    },
    session() {
      return { on() {}, off() {}, send: async () => ({}), close() {}, closed: () => false, fail() {}, over: new Promise(() => {}) };
    },
  };
  const chrome = { browser, guard: { refuses: async () => "" }, owners: new Map(), guarding: null, watch: async () => null, stalled: () => false, userAgent: "" };
  await assert.rejects(openTab(chrome, DEVICES.desktop), {
    message: /^The browser did not take the order that holds its pages to the addresses the run opens in \d+ s\. The machine may be too busy: try again\.$/,
    reason: /^the browser did not take the order that holds its pages to the addresses the run opens in \d+ s$/,
  });
  assert.ok(await openTab(chrome, DEVICES.desktop));
  assert.ok(await openTab(chrome, DEVICES.desktop));
  assert.equal(asked, 2);
  assert.equal(heard["Fetch.requestPaused"], 1);
});

test("a browser that starts gets up to a minute to answer, as the run's time allows", () => {
  try {
    setTimeLimit(400_000);
    assert.deepEqual(startWait(), { ms: 60_000, cut: false });
    setTimeLimit(50_000);
    const middle = startWait();
    assert.ok(middle.ms > 34_000 && middle.ms <= 35_000 && middle.cut, JSON.stringify(middle));
    setTimeLimit(30_000);
    assert.deepEqual(startWait(), { ms: 20_000, cut: true });
  } finally {
    setTimeLimit(120_000);
  }
});

// The launchers of the stand-in browsers and of the relay quote the paths
// they start for sh as a whole: in double quotes a $ of the temp folder's
// path was read by sh, node was given a script that is not there, and ten
// tests failed under a TMPDIR that holds one. Here the folder's name holds
// a space, an apostrophe, a $, a % and a !, whatever TMPDIR is.
test("the launchers of the tests' stand-in browsers start their scripts from a folder whose path holds a space, a ', a $, a % and a !", { skip: process.platform === "win32" && "the launchers are shell scripts", timeout: 60_000 }, () => {
  const root = path.join(tempDir(), "a b'c$d%e!f");
  fs.mkdirSync(root);
  const nothing = fs.openSync(os.devNull, "r+");
  try {
    const pipes = { stdio: ["ignore", "ignore", "pipe", nothing, nothing], encoding: "utf8", timeout: 30_000 };
    // The relay starts its browser, here node itself, with what the
    // launcher was given.
    const { browser } = relayBrowser(root, process.execPath);
    const relayed = spawnSync(browser, ["-e", "process.exit(7)"], pipes);
    assert.equal(relayed.status, 7, String(relayed.stderr));
    // A stand-in writes <mode>.json in root once it runs, with its profile.
    const profile = path.join(root, "profile");
    const plain = spawnSync(standIns(root)("plain"), [`--user-data-dir=${profile}`], pipes);
    assert.equal(plain.status, 0, String(plain.stderr));
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, "plain.json"), "utf8")).profile, profile);
  } finally {
    fs.closeSync(nothing);
    fs.rmSync(path.dirname(root), { recursive: true, force: true });
  }
});

// Chrome 157 turns HTTPS-First on by itself and then refuses a plain http
// address of a site on the public internet that answers on no https: the
// run, or a hosted job, failed with "net::ERR_BLOCKED_BY_CLIENT". The browser
// is started with that turn-on left off, as Chrome 155 has it, with no
// Media Router, which searched the machine's networks for screens to cast
// to and connected to what answered, past the run's proxy, and with no
// names of WebRTC's for the machine's own addresses, for which it joined
// mDNS's group on the network (proxy.test.js holds what each sent). The six
// after those are Chrome's own: Chrome 158 builds its certificate verifier
// anew whenever a time from the network reaches it and closes its
// connections with each new one, which is left off, and so are the
// browser's requests to Google that no page asked for: for the time, about
// the page's forms, about AI Mode, for Safe Browsing's key and for the
// optimization guide's models (see start() in chrome.js). And so is its
// turn to a DNS over HTTPS server by itself where the machine's resolver is
// one Chrome knows such a server for (DnsOverHttpsUpgrade), which Chrome
// 155 asked past the run's proxy; the Local State the run writes holds that
// too. Chrome reads one value of --disable-features, the last, so all ten
// are in it.
test("the browser is started with HTTPS-First's own turn-on, the Media Router, WebRTC's names for its addresses, the certificate verifier's time from the network, Chrome's own requests to Google and its turn to DNS over HTTPS left off, in one --disable-features", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = standIns(root)("plain");
  let chrome = null;
  try {
    setTimeLimit(60_000);
    chrome = await launch();
    const { args } = JSON.parse(fs.readFileSync(path.join(root, "plain.json"), "utf8"));
    assert.deepEqual(args.filter((arg) => /^--?disable-features(=|$)/.test(arg)), ["--disable-features=HttpsFirstBalancedModeAutoEnable,MediaRouter,WebRtcHideLocalIpsWithMdns,CertVerificationNetworkTime,NetworkTimeServiceQuerying,AutofillServerCommunication,AimEnabled,SafeBrowsingHashPrefixRealTimeLookups,OptimizationHints,DnsOverHttpsUpgrade"]);
  } finally {
    if (chrome) await chrome.close();
    endStandIns(root, ["plain"]);
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Every request of the browser goes through the run's proxy on 127.0.0.1,
// those for this machine's own addresses too, WebRTC sends no UDP past it,
// and the browser's own lookup fails for every name but the proxy's
// address (see start() in chrome.js; proxy.test.js holds what each keeps
// out). The one host sent past the proxy is the one Chrome's updater
// reports to, where the browser's own lookup finds no name, so every
// request for it ends inside the browser. --force-webrtc-ip-handling-policy
// did not hold WebRTC in Chrome 155 or 157: a page's STUN requests reached
// a server on 127.0.0.1. And ^NOTFOUND is the word that fails a name:
// ~NOTFOUND only changes it, and with WebRTC's mDNS names on, a name a page
// gave WebRTC was asked of the local network as "~NOTFOUND".
test("the browser is started with the run's proxy, this machine's own addresses sent through it too and only the updater's host past it, WebRTC held to it and no name looked up by itself", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = standIns(root)("plain");
  let chrome = null;
  try {
    setTimeLimit(60_000);
    chrome = await launch();
    const { args } = JSON.parse(fs.readFileSync(path.join(root, "plain.json"), "utf8"));
    assert.deepEqual(args.filter((arg) => /^--?(proxy-|webrtc-|force-webrtc-|host-resolver-|no-proxy-server)/.test(arg)), ["--host-resolver-rules=MAP * ^NOTFOUND, EXCLUDE 127.0.0.1", `--proxy-server=http://127.0.0.1:${chrome.proxy.port}`, "--proxy-bypass-list=<-loopback>;update.googleapis.com", "--webrtc-ip-handling-policy=disable_non_proxied_udp"]);
  } finally {
    if (chrome) await chrome.close();
    endStandIns(root, ["plain"]);
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// With HTTP/3 a site's Alt-Svc answer sends the browser's next requests for
// an address of the site to another port, or another host, over UDP, past
// the host and port the run judged the address by. The browser is started
// with no HTTP/3, so each request goes over TCP to the host and port its
// address names.
test("the browser is started with no HTTP/3", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = standIns(root)("plain");
  let chrome = null;
  try {
    setTimeLimit(60_000);
    chrome = await launch();
    const { args } = JSON.parse(fs.readFileSync(path.join(root, "plain.json"), "utf8"));
    assert.deepEqual(args.filter((arg) => /quic/i.test(arg)), ["--disable-quic"]);
  } finally {
    if (chrome) await chrome.close();
    endStandIns(root, ["plain"]);
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A new Chrome asks Google's servers for much by itself, through the run's
// proxy as a page's requests go: its variations seed, the accounts signed
// in to it, a sign-up for Google's push messages. Each has its switch, the
// last two an address on a port Chrome refuses to send to, where they end
// inside the browser; the component updater of Chrome 158 makes no check.
// And left on its error page the browser asks for the failed address
// again by itself, which it does not with auto reload off (see start() in
// chrome.js). A desktop set to subpixel smoothing gives letters red and blue
// edges, which stood in every picture of a page up to 0.2.2.
test("the browser is started with no background networking, no component update, the accounts and the check-in for push messages at a port Chrome refuses to send to, no reload of its error page, and no colored edges on letters", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = standIns(root)("plain");
  let chrome = null;
  try {
    setTimeLimit(60_000);
    chrome = await launch();
    const { args } = JSON.parse(fs.readFileSync(path.join(root, "plain.json"), "utf8"));
    const given = (name) => args.filter((arg) => arg.replace(/^--?/, "").split("=")[0] === name);
    assert.deepEqual(given("disable-background-networking"), ["--disable-background-networking"]);
    assert.deepEqual(given("disable-component-update"), ["--disable-component-update"]);
    assert.deepEqual(given("gaia-url"), ["--gaia-url=http://127.0.0.1:9/"]);
    assert.deepEqual(given("gcm-checkin-url"), ["--gcm-checkin-url=http://127.0.0.1:9/"]);
    assert.deepEqual(given("disable-auto-reload"), ["--disable-auto-reload"]);
    assert.deepEqual(given("disable-lcd-text"), ["--disable-lcd-text"]);
  } finally {
    if (chrome) await chrome.close();
    endStandIns(root, ["plain"]);
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The host Chrome's updater reports to: the run's browser sends its
// requests past the proxy, where they end inside the browser (see
// UPDATER_HOST in address.js), so the kit opens nothing there and says so
// in its own words. The browser's, net::ERR_NAME_NOT_RESOLVED, would say
// that a name the DNS knows has none. An address given there is refused
// before the browser starts, on any port and with a dot at its end.
test("an address given on the host Chrome's updater reports to is refused before the browser starts, saying why", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = standIns(root)("plain");
  try {
    setTimeLimit(60_000);
    for (const given of ["https://update.googleapis.com/", "http://update.googleapis.com:8080/service/update2/json", "https://update.googleapis.com./"]) {
      await assert.rejects(takeShots(given, { dir: path.join(root, "shots"), pages: 1, sizes: "desktop", timeLimit: 60_000 }), { message: `Could not open ${given}: it is on a host easyscreenshotkit opens nothing on, as Chrome's own reports go there.` });
    }
    assert.equal(fs.existsSync(path.join(root, "plain.json")), false, "no browser was started");
  } finally {
    endStandIns(root, ["plain"]);
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page that leads its main frame to that host, by its server's redirect
// or by its own script before it has loaded, ends the run with the same
// reason. A page that loads a picture, a script's request and a frame from
// there is taken as it is drawn: the picture and the request fail in the
// browser, as any request that fails does, and nothing of them comes to
// the proxy, while the frame, a document the run's rule judges, is named in
// the notes, and so is the request, as data its script asked for, with the
// kit's reason. No lookup was made for the host, so its name resolving here
// or not changes nothing.
test("a page that leads the run to the host Chrome's updater reports to ends it with the kit's reason, and one that loads from there is taken, its frame and its script's data named in the notes", { skip: noBrowser, timeout: 150_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/hop") return res.writeHead(302, { Location: "https://update.googleapis.com/service/update2/json" }).end();
    if (req.url === "/script") return res.writeHead(200, html).end(page("Script | Acme", "<h1>Script</h1>", { head: '<script>location.href = "https://update.googleapis.com/";</script>' }));
    if (req.url === "/loads") return res.writeHead(200, html).end(page("Loads | Acme", '<h1>Loads</h1><img src="https://update.googleapis.com/p.png" width="40" height="40" alt=""><iframe src="https://update.googleapis.com/frame"></iframe><script>fetch("https://update.googleapis.com/x", { mode: "no-cors" }).catch(() => {});</script><div style="height:1400px;background:rgb(0,160,0)"></div>'));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const reason = "on a host easyscreenshotkit opens nothing on, as Chrome's own reports go there";
  try {
    setTimeLimit(150_000);
    await assert.rejects(takeShots(`${origin}/hop`, { dir: path.join(root, "hop"), pages: 1, sizes: "desktop", timeLimit: 60_000 }), { message: `Could not open ${origin}/hop: it leads to https://update.googleapis.com/service/update2/json, which is ${reason}.` });
    await assert.rejects(takeShots(`${origin}/script`, { dir: path.join(root, "script"), pages: 1, sizes: "desktop", timeLimit: 60_000 }), { message: `Could not open ${origin}/script: it leads to https://update.googleapis.com/, which is ${reason}.` });
    const { manifest } = await takeShots(`${origin}/loads`, { dir: path.join(root, "loads"), pages: 1, sizes: "desktop", timeLimit: 60_000 });
    assert.deepEqual(manifest.pages.map((p) => p.url), [`${origin}/loads`]);
    assert.deepEqual(manifest.pages[0].notes, [`a frame of it tried to open https://update.googleapis.com/frame, which is ${reason}: it was not opened`, `its data https://update.googleapis.com/x did not load: it is ${reason}, and its pictures may lack what its script draws from that data`]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Starts the stand-in in mode probing, which takes the start's probes of its
// proxy round by round as `rounds` say (see standIns()), in a run of
// `limit` ms: { error, rounds }, the start's error, "" when the browser was
// used, and the rounds of probes the start asked for, each with the time it
// had.
async function probingStart(rounds, { limit = 120_000 } = {}) {
  const root = tempDir();
  const saved = process.env.CHROME_PATH;
  fs.writeFileSync(path.join(root, "rounds.json"), JSON.stringify(rounds));
  process.env.CHROME_PATH = standIns(root)("probing");
  let chrome = null;
  let error = "";
  try {
    setTimeLimit(limit);
    chrome = await launch().catch((err) => {
      error = err.message;
      return null;
    });
    const log = path.join(root, "rounds.log");
    const asked = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
    return { error, rounds: asked };
  } finally {
    if (chrome) await chrome.close();
    endStandIns(root, ["probing"]);
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// The start's words for a browser whose requests do not reach the run's
// proxy, as they were before a round of its probes could be asked once more.
const PROBED_UNPROXIED = "probing does not send its requests through the proxy the run starts for it, as a Chrome policy (ProxySettings) or a program that starts it without the run's switches can make it, so it was not used: a page could have it reach an address the run does not open. Lift that policy, or point CHROME_PATH at the browser's own program.";
const PROBED_PAST = "probing sends its requests for this machine's own addresses past the proxy the run starts for it, as a program that starts it without the run's switches can make it, so it was not used: a page could have it reach an address the run does not open. Point CHROME_PATH at the browser's own program.";
const PROBED_UDP = "probing sends WebRTC's UDP past the proxy the run starts for it, as a Chrome policy (WebRtcIPHandling) or a program that starts it without the run's switches can make it, so it was not used: a page could have it reach an address the run does not open. Lift that policy, or point CHROME_PATH at the browser's own program.";
const PROBED_LATE = "probing started but did not finish the run's checks of its proxy in 10 s. The machine may be too busy: try again.";

// The start proves that the browser sends its requests through the run's
// proxy with three probes (see proxySaid() in chrome.js). Chrome closes
// its connections as it builds its certificate verifier anew, which Chrome
// 158 still did once in each of 30 runs on the hosted service, at the time
// of these probes, and as an address of the machine changes: a probe whose
// connection the browser closed so never reached the proxy, and one round
// of probes then refused a browser that goes through it (seen on Chrome 155
// with an address added while a probe waited). Such a round is asked once
// more, when the browser's own words for each probe the proxy did not see
// are one of those five, and nothing reached the run past the proxy.
test("a start whose probe the browser's own connection dropped, in any of the five words, is asked once more and the browser is used", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 180_000 }, async () => {
  for (const words of ["net::ERR_CONNECTION_CLOSED", "net::ERR_CONNECTION_ABORTED", "net::ERR_SOCKET_NOT_CONNECTED", "net::ERR_CERT_VERIFIER_CHANGED", "net::ERR_NETWORK_CHANGED"]) {
    const { error, rounds } = await probingStart([{ send: ["http", "loopback"], words: { connect: words } }, {}]);
    assert.equal(error, "", words);
    assert.equal(rounds.length, 2, words);
  }
  // Any probe, and two at once.
  for (const [send, words] of [[["connect", "loopback"], { http: "net::ERR_CONNECTION_CLOSED" }], [["http", "connect"], { loopback: "net::ERR_NETWORK_CHANGED" }], [["loopback"], { http: "net::ERR_SOCKET_NOT_CONNECTED", connect: "net::ERR_CONNECTION_CLOSED" }]]) {
    const { error, rounds } = await probingStart([{ send, words }, {}]);
    assert.equal(error, "", JSON.stringify(words));
    assert.equal(rounds.length, 2, JSON.stringify(words));
  }
  // The second round has the time the start has left, as the first had: a
  // first round that took 9.5 s of a start's 20 s, as a run of 30 s gives
  // its start, leaves less than 10 s.
  const slow = await probingStart([{ send: ["http", "loopback"], words: { connect: "net::ERR_CONNECTION_CLOSED" }, ms: 9_500 }, {}], { limit: 30_000 });
  assert.equal(slow.error, "");
  assert.equal(slow.rounds[0].wait, 10_000);
  assert.ok(slow.rounds[1].wait < 9_600 && slow.rounds[1].wait >= 1, `the second round had ${slow.rounds[1].wait} ms`);
});

test("a start's probes are asked once only when the proxy saw them all, when something reached the run past the proxy, when a probe failed in other words, or when the round was late", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 240_000 }, async () => {
  const closed = { connect: "net::ERR_CONNECTION_CLOSED" };
  for (const [label, rounds, error, asked] of [
    // The proxy saw every probe: the browser's words for one change nothing.
    ["seen", [{ words: closed }, {}], "", 1],
    // A request straight to the proxy's port, or a STUN request: judged at
    // once, as before, in the words of the first check that fails.
    ["direct", [{ send: ["http", "loopback"], words: closed, direct: true }, {}], PROBED_UNPROXIED, 1],
    ["direct alone", [{ direct: true, words: { loopback: "net::ERR_CONNECTION_CLOSED" } }, {}], PROBED_PAST, 1],
    ["udp", [{ send: ["http", "loopback"], words: closed, udp: true }, {}], PROBED_UNPROXIED, 1],
    ["udp alone", [{ udp: true }, {}], PROBED_UDP, 1],
    // Other words, none, or one probe of two in other words.
    ["refused", [{ send: ["http", "loopback"], words: { connect: "net::ERR_CONNECTION_REFUSED" } }, {}], PROBED_UNPROXIED, 1],
    ["unresolved", [{ send: ["http", "loopback"], words: { connect: "net::ERR_NAME_NOT_RESOLVED" } }, {}], PROBED_UNPROXIED, 1],
    ["empty", [{ send: ["connect", "loopback"], words: { http: "net::ERR_EMPTY_RESPONSE" } }, {}], PROBED_UNPROXIED, 1],
    ["tunnel", [{ send: ["http", "loopback"], words: { connect: "net::ERR_TUNNEL_CONNECTION_FAILED" } }, {}], PROBED_UNPROXIED, 1],
    // On macOS a reset is one of the words of a connection that was closed.
    ["reset", [{ send: ["http", "loopback"], words: { connect: "net::ERR_CONNECTION_RESET" } }, {}], ...(process.platform === "darwin" ? ["", 2] : [PROBED_UNPROXIED, 1])],
    ["unsaid", [{ send: ["http", "loopback"] }, {}], PROBED_UNPROXIED, 1],
    ["mixed", [{ send: ["loopback"], words: { http: "net::ERR_CONNECTION_CLOSED", connect: "net::ERR_EMPTY_RESPONSE" } }, {}], PROBED_UNPROXIED, 1],
    ["loopback", [{ send: ["http", "connect"], words: { loopback: "net::ERR_ADDRESS_UNREACHABLE" } }, {}], PROBED_PAST, 1],
    // A round that did not end in its time.
    ["late", [{ late: true }, {}], PROBED_LATE, 1],
    ["late dropped", [{ send: ["http", "loopback"], words: closed, late: true }, {}], PROBED_LATE, 1],
  ]) {
    const got = await probingStart(rounds);
    assert.equal(got.error, error, label);
    assert.equal(got.rounds.length, asked, `${label}: ${got.rounds.length} rounds of probes`);
  }
});

// A second round that fails as the first did, that goes past the proxy or
// sends UDP, or that is late, ends as one round that did so ends, in the
// same words, and there is no third.
test("a start's second round of probes that fails ends with the words of one round that fails so, and there is no third", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 180_000 }, async () => {
  const dropped = { send: ["http", "loopback"], words: { connect: "net::ERR_CONNECTION_CLOSED" } };
  for (const [label, rounds, error] of [
    ["again", [dropped], PROBED_UNPROXIED],
    ["again in other words", [dropped, { send: ["http", "loopback"], words: { connect: "net::ERR_EMPTY_RESPONSE" } }], PROBED_UNPROXIED],
    ["again direct", [dropped, { direct: true }], PROBED_PAST],
    ["again udp", [dropped, { udp: true }], PROBED_UDP],
    ["again late", [dropped, { late: true }], PROBED_LATE],
  ]) {
    const got = await probingStart(rounds);
    assert.equal(got.error, error, label);
    assert.equal(got.rounds.length, 2, `${label}: ${got.rounds.length} rounds of probes`);
  }
});

const RESET = "net::ERR_CONNECTION_RESET";
const FIVE = ["net::ERR_CONNECTION_CLOSED", "net::ERR_CONNECTION_ABORTED", "net::ERR_SOCKET_NOT_CONNECTED", "net::ERR_CERT_VERIFIER_CHANGED", "net::ERR_NETWORK_CHANGED", ...(process.platform === "darwin" ? [RESET] : [])];

// Chrome on macOS 15 answered a page whose site closed the connection in its TLS
// handshake with net::ERR_CONNECTION_RESET, which on Linux is the site's own
// reset: such a page was not asked for again there, and one that lost its style
// sheet so was taken without it.
test("a reset is one of the words of a connection closed under a page on macOS and on no other system", () => {
  const chrome = path.join(__dirname, "..", "skills", "easyscreenshotkit", "scripts", "lib", "chrome.js");
  const words = (platform) => {
    const r = spawnSync(process.execPath, ["-e", `Object.defineProperty(process, "platform", { value: ${JSON.stringify(platform)} }); console.log(JSON.stringify([...require(${JSON.stringify(chrome)}).CLOSED_UNDER]));`], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const five = FIVE.filter((word) => word !== RESET);
  assert.deepEqual(["linux", "win32", "darwin"].map(words), [five, five, [...five, RESET]]);
});

// The browser closes its connections as it builds its certificate verifier
// anew and as an address of the machine changes, and a page whose
// connection was being made then is answered with one of four errors, or on
// Windows, where a site closes it in its handshake, with a fifth,
// net::ERR_CONNECTION_ABORTED, as on macOS with net::ERR_CONNECTION_RESET, and
// a run with one try ends with "Could not
// open ...: net::ERR_CONNECTION_CLOSED" on a site that is up. Such a page is
// asked for once more, once the browser's error page of the first try is in
// the tab, and the run gets what a run that got the page at once gets: the
// same result, the same calls after the second Page.navigate, and no event
// of the first try's error page for the tab's listeners.
test("a page answered with any of the five errors of a closed connection is asked for once more, after the first try's error page, which no listener of the tab hears, and gives what a page that came at once gives", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const address = "https://acme.example/";
  const once = navigating(address, { tries: 1 });
  await turn();
  once.asked();
  await once.answer();
  once.page();
  const clean = await once.outcome;
  assert.deepEqual(clean, { now: { url: address, status: 200 } });
  assert.deepEqual(once.sent, ["Page.navigate", "Page.getNavigationHistory", "Page.createIsolatedWorld", "Runtime.evaluate"]);
  // A try that worked is heard whole: its commit shows no error page.
  assert.deepEqual(once.heard, ["Network.requestWillBeSent L1", "Network.requestWillBeSent L1.2", `Page.frameNavigated L1 ${address}`, "Page.domContentEventFired", "Page.loadEventFired"]);
  for (const errorText of FIVE) {
    const tab = navigating(address);
    await turn();
    tab.asked();
    tab.tell("Network.loadingFailed", { requestId: "L1", errorText, canceled: false });
    await tab.answer(errorText);
    assert.deepEqual(tab.sent, ["Page.navigate"], `${errorText}: the second try waits for the first one's error page`);
    tab.errorPage();
    // The first try's own request, told late, is the first try's too.
    tab.tell("Network.loadingFailed", { requestId: "L1", errorText, canceled: false });
    await turn();
    assert.deepEqual(tab.sent, ["Page.navigate", "Page.navigate"], errorText);
    tab.asked();
    await tab.answer();
    assert.equal(tab.ended, false, `${errorText}: the page has not loaded yet`);
    tab.page();
    assert.deepEqual(await tab.outcome, clean, errorText);
    assert.deepEqual(tab.sent, ["Page.navigate", "Page.navigate", "Page.getNavigationHistory", "Page.createIsolatedWorld", "Runtime.evaluate"], errorText);
    // The tab's own listeners heard the first try's request and its failure
    // as the browser told them before it answered, and from the second try
    // what they heard of the page that came at once.
    assert.deepEqual(tab.heard, ["Network.requestWillBeSent L1", "Network.loadingFailed L1", ...once.heard.map((one) => one.replace(/L1/g, "L2"))], errorText);
  }
});

// A demo's watch of the page's requests for a document (see watchDocs() in
// record.js) lets go of each one still out at the main frame's next commit,
// but that document's own: the first try's own request, whose failure
// Chrome told after the try's answer, is kept from the tab's listeners (see
// keepOut() in chrome.js), and stayed out for the rest of the demo, so the
// waits that end where a move the page made went nowhere (see wentNowhere())
// held for their whole time ever after. Here the navigate() stand-in, with
// the recorder's own watch on its tab.
test("a demo's watch of the page's requests for a document lets go of the first try's own request at the next commit", async () => {
  setTimeLimit(300_000);
  const address = "https://acme.example/";
  const tab = navigating(address);
  const recorder = new Recorder({ gone: () => false }, { dir: "unused", base: address });
  Object.assign(recorder, { frameId: "main", quiet: true });
  recorder.watchDocs(tab);
  try {
    await turn();
    tab.asked();
    await tab.answer("net::ERR_CONNECTION_CLOSED");
    tab.errorPage();
    tab.tell("Network.loadingFailed", { requestId: "L1", errorText: "net::ERR_CONNECTION_CLOSED", canceled: false });
    await turn();
    assert.ok(!tab.heard.includes("Network.loadingFailed L1"), "the first try's failure reached the tab's listeners");
    assert.deepEqual([...recorder.docsOut.keys()], ["L1"]);
    tab.asked();
    tab.tell("Network.responseReceived", { requestId: "L2", response: { status: 200 } });
    await tab.answer();
    tab.page();
    assert.deepEqual(await tab.outcome, { now: { url: address, status: 200 } });
    assert.deepEqual([...recorder.docsOut.keys()], [], "a request was left out after the commit");
    // A request the page sends after that commit is kept until it ends.
    tab.tell("Network.requestWillBeSent", { requestId: "M1", loaderId: "M1", frameId: "main", type: "Document", request: { url: `${address}next` } });
    assert.deepEqual([...recorder.docsOut.keys()], ["M1"]);
  } finally {
    recorder.dropDocs();
  }
});

// The first try's error page can come after the second Page.navigate was
// sent, as it does when it is slower than ERROR_PAGE_MS, and its commit
// and its load event then come while the second try is under way, before
// or after the browser answers it. Taken for the page's, the load event
// ended the wait for the page, and a visit took the error page for the
// page's own document. Here they come late, the second try being sent once
// ERROR_PAGE_MS has passed with no error page.
test("the first try's error page that comes late, its commit with unreachableUrl and its load event, ends no wait and reaches no listener of the tab, before or after the second answer", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const address = "https://acme.example/";
  for (const before of [true, false]) {
    const tab = navigating(address);
    await turn();
    await tab.answer("net::ERR_CONNECTION_CLOSED");
    await sleep(800);
    assert.deepEqual(tab.sent, ["Page.navigate"], "the second try was sent before the error page's second was over");
    for (let i = 0; i < 100 && tab.sent.length < 2; i++) await sleep(50);
    assert.deepEqual(tab.sent, ["Page.navigate", "Page.navigate"], "the error page is waited for a second at most");
    if (!before) await tab.answer();
    tab.errorPage();
    if (before) await tab.answer();
    await turn();
    assert.equal(tab.ended, false, `a load event of the error page ended the wait (told ${before ? "before" : "after"} the answer)`);
    assert.deepEqual(tab.heard, [], "no listener of the tab heard the error page");
    tab.tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L2", url: address } });
    await turn();
    assert.equal(tab.ended, false, "the page's commit ended the wait before the page had loaded");
    tab.tell("Page.loadEventFired");
    assert.deepEqual(await tab.outcome, { now: { url: address, status: 200 } });
    assert.deepEqual(tab.heard, [`Page.frameNavigated L2 ${address}`, "Page.loadEventFired"]);
    assert.deepEqual(tab.sent, ["Page.navigate", "Page.navigate", "Page.getNavigationHistory", "Page.createIsolatedWorld", "Runtime.evaluate"]);
  }
});

// The browser can tell the first try's error page, its commit and its load
// event, before it answers that try, or in the same read of the pipe as the
// answer, whose events reach the tab's listeners before navigate() goes on
// from the answer. Heard, they had a visit take the error page's document
// for the page's. They are kept out all the same: told before the answer,
// by the loader of the last document of the main frame asked for at the
// address, the try's own; told with the answer or after it, by the loader
// the answer names, which the pipe hands on as it reads the answer. The
// page before's own move to the same address, made while the run checks it
// and canceled by the try, comes before the try's request and is not taken
// for it, nor, while the try is under way, a frame's document at the
// address, a document of the main frame at another, or a request of the
// page before's for the address that is no document, as a fetch: taken for
// it, the error page told before the answer reached the listeners and its
// load ended no wait. Told after the answer, the failure of the try's own
// request is kept out too. A page's own move, before its load, to an
// address the browser cannot open, the one asked included, as a page that
// reloads itself makes, is another loader's: the tab's listeners hear its
// error page, as a visit's watch of failed moves needs (see
// watchFailedMoves() in shots.js), and its load ends the wait for the page,
// as before, also when the browser tells it in the same read as the try's
// answer.
test("the first try's error page told before its answer, with it or after it, and that try's own request told late reach no listener of the tab, also when the page before moved on to the address first or a frame, another address or a fetch asked meanwhile, and a page's own move to an error page before its load is heard, to the address asked too", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const address = "https://acme.example/";
  const once = navigating(address, { tries: 1 });
  await turn();
  once.asked();
  await once.answer();
  once.page();
  const clean = await once.outcome;
  for (const when of ["before", "with", "after"]) {
    const tab = navigating(address);
    // Told while the run checks the address, before the first try is sent:
    // the page before's move to the same address, and a request of that
    // page's for it of another kind. The try then cancels the move.
    tab.tell("Network.requestWillBeSent", { requestId: "L0", loaderId: "L0", frameId: "main", type: "Document", request: { url: address } });
    tab.tell("Network.requestWillBeSent", { requestId: "P0", loaderId: "B0", frameId: "main", type: "Other", request: { url: address } });
    await turn();
    tab.tell("Network.loadingFailed", { requestId: "L0", errorText: "net::ERR_ABORTED", canceled: true });
    tab.asked();
    // Told while the try is under way: a frame's document at the same
    // address, a document of the main frame at another, and a fetch of the
    // page before's for the address.
    tab.tell("Network.requestWillBeSent", { requestId: "F1", loaderId: "F1", frameId: "inner", type: "Document", request: { url: address } });
    tab.tell("Network.requestWillBeSent", { requestId: "M1", loaderId: "M1", frameId: "main", type: "Document", request: { url: `${address}before` } });
    tab.tell("Network.requestWillBeSent", { requestId: "P1", loaderId: "B0", frameId: "main", type: "Fetch", request: { url: address } });
    const failed = () => tab.tell("Network.loadingFailed", { requestId: "L1", errorText: "net::ERR_CONNECTION_CLOSED", canceled: false });
    if (when === "before") {
      failed();
      tab.errorPage();
      await tab.answer("net::ERR_CONNECTION_CLOSED");
    } else if (when === "with") {
      failed();
      await tab.answer("net::ERR_CONNECTION_CLOSED", { told: () => tab.errorPage() });
    } else {
      await tab.answer("net::ERR_CONNECTION_CLOSED");
      failed();
      tab.errorPage();
    }
    await turn();
    assert.deepEqual(tab.sent, ["Page.navigate", "Page.navigate"], `${when}: the error page's load did not end the wait for it`);
    tab.asked();
    await tab.answer();
    tab.page();
    assert.deepEqual(await tab.outcome, clean, when);
    // What was asked for before the first try and while it was under way,
    // its own request and, told before its answer, that request's failure,
    // then the second try as a page that came at once is heard.
    const first = ["Network.requestWillBeSent L0", "Network.requestWillBeSent P0", "Network.loadingFailed L0", "Network.requestWillBeSent L1", "Network.requestWillBeSent F1", "Network.requestWillBeSent M1", "Network.requestWillBeSent P1", ...(when === "after" ? [] : ["Network.loadingFailed L1"])];
    assert.deepEqual(tab.heard, [...first, ...once.heard.map((one) => one.replace(/L1/g, "L2"))], when);
  }
  // A page's own move before its load, to another address or to the one
  // asked, whose error page the browser tells after the try's answer or in
  // the same read.
  for (const [to, read] of [["https://gone.example/", "after"], [address, "after"], [address, "with"]]) {
    const moved = navigating(address, { tries: 1 });
    await turn();
    moved.asked();
    const move = () => {
      moved.tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L1", url: address } });
      moved.tell("Network.requestWillBeSent", { requestId: "L9", loaderId: "L9", frameId: "main", type: "Document", request: { url: to } });
      moved.tell("Network.loadingFailed", { requestId: "L9", errorText: "net::ERR_CONNECTION_CLOSED", canceled: false });
      moved.tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L9", url: "chrome-error://chromewebdata/", unreachableUrl: to } });
      moved.tell("Page.loadEventFired");
    };
    if (read === "with") await moved.answer(undefined, { told: move });
    else {
      await moved.answer();
      move();
    }
    await turn();
    assert.equal(moved.ended, true, `${to}, told ${read} the answer: the error page's load did not end the wait for the page`);
    assert.deepEqual(await moved.outcome, clean, to);
    assert.deepEqual(moved.heard, ["Network.requestWillBeSent L1", `Page.frameNavigated L1 ${address}`, "Network.requestWillBeSent L9", "Network.loadingFailed L9", "Page.frameNavigated L9 chrome-error://chromewebdata/", "Page.loadEventFired"], `${to}, told ${read} the answer`);
  }
});

// The browser tells the try's own request as it writes the address: Chrome
// 155 writes a | of a path as %7C, where new URL() keeps it. Such a request
// told before the answer is the try's all the same: taken for another, its
// error page told before the answer reached the tab's listeners, and the
// second try waited ERROR_PAGE_MS for a load the listeners had heard.
test("the first try's error page told before its answer reaches no listener of the tab also when the browser writes the address in its own form, a | of the path as %7C", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const address = "https://acme.example/a|b";
  const told = "https://acme.example/a%7Cb";
  const tab = navigating(address);
  tab.at = told;
  await turn();
  tab.asked("L1", told);
  tab.tell("Network.loadingFailed", { requestId: "L1", errorText: "net::ERR_CONNECTION_CLOSED", canceled: false });
  tab.errorPage();
  await tab.answer("net::ERR_CONNECTION_CLOSED");
  await turn();
  assert.deepEqual(tab.sent, ["Page.navigate", "Page.navigate"], "the error page's load did not end the wait for it");
  tab.asked("L2", told);
  await tab.answer();
  tab.page();
  assert.deepEqual(await tab.outcome, { now: { url: told, status: 200 } });
  assert.deepEqual(tab.heard, ["Network.requestWillBeSent L1", "Network.loadingFailed L1", "Network.requestWillBeSent L2", "Network.requestWillBeSent L2.2", `Page.frameNavigated L2 ${address}`, "Page.domContentEventFired", "Page.loadEventFired"]);
});

// The wait for the first try's error page ends as the tab goes, as one
// that crashed or whose browser ended does: the second try is sent then,
// not ERROR_PAGE_MS later. Once navigate() is done, the tab's listeners
// hear every event again: here the second try had no answer in its time,
// and the first try's error page, kept out while navigate() ran, was still
// the main frame's document. A commit with no frame and a document's
// request with no request, which the browser does not send, are heard and
// change nothing.
test("the wait for the first try's error page ends as the tab goes, and once navigate() is done the tab's listeners hear every event again", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const address = "https://acme.example/";
  const gone = navigating(address);
  await turn();
  gone.asked();
  gone.tell("Page.frameNavigated", {});
  gone.tell("Network.requestWillBeSent", { requestId: "N1", loaderId: "N1", frameId: "main", type: "Document" });
  await gone.answer("net::ERR_CONNECTION_CLOSED");
  assert.deepEqual(gone.sent, ["Page.navigate"], "the second try was sent before the error page or the tab's end");
  gone.goes();
  await turn();
  assert.deepEqual(gone.sent, ["Page.navigate", "Page.navigate"], "the second try waited for the error page after the tab had gone");
  await gone.answer("net::ERR_ABORTED");
  assert.equal((await gone.outcome).error.message, `Could not open ${address}: net::ERR_ABORTED.`);
  assert.deepEqual(gone.heard, ["Network.requestWillBeSent L1", "Page.frameNavigated", "Network.requestWillBeSent N1"]);
  const after = navigating(address);
  await turn();
  after.asked();
  after.tell("Network.loadingFailed", { requestId: "L1", errorText: "net::ERR_CONNECTION_CLOSED", canceled: false });
  await after.answer("net::ERR_CONNECTION_CLOSED");
  after.errorPage();
  await turn();
  assert.deepEqual(after.sent, ["Page.navigate", "Page.navigate"]);
  await after.answer(undefined, { timedOut: true });
  const { error } = await after.outcome;
  assert.match(error.message, /^Could not open https:\/\/acme\.example\/: no answer in \d+ s\./);
  assert.deepEqual(after.heard, ["Network.requestWillBeSent L1", "Network.loadingFailed L1"]);
  after.tell("Network.loadingFinished", { requestId: "icon" });
  after.tell("Page.loadEventFired");
  assert.deepEqual(after.heard.slice(2), ["Network.loadingFinished icon", "Page.loadEventFired"], "what the tab's listeners heard once navigate() was done");
});

// The tab is told when the page a try opened has come (CAME, see openOnce()
// in chrome.js): once, at the main frame's commit by the loader the try's
// answer named, or as the answer is read where that commit was told first;
// never for the first try's error page, nor for a commit by another loader,
// as the page before's own move. A demo's recorder takes a request for
// another document sent after it as the page's own (see watchDocs() in
// record.js). A try whose page has come and whose caller then stopped such
// a request (HALTED) takes the page as it stands at once: Chrome 155 fired
// no load event after such a stop, and the try waited out its limit, 20 s.
// A stop told before the page came ends nothing. On the test's own clock
// (node:test's mock timers), which only the test's ticks move and it never
// ticks: at once is no time at all, and a try that waited on a timer would
// never end.
test("navigate() tells the tab when the try's page has come, and a try whose page came takes the page as it stands once its caller stopped a request of the page's", { timeout: 30_000 }, async (t) => {
  const timeBefore = timeLeft();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.after(() => {
    t.mock.timers.reset();
    setTimeLimit(timeBefore);
  });
  setTimeLimit(300_000);
  const address = "https://acme.example/";
  const loaded = { now: { url: address, status: 200 } };
  const after = ["Page.navigate", "Page.getNavigationHistory", "Page.createIsolatedWorld", "Runtime.evaluate"];
  const opening = (options) => {
    const tab = navigating(address, options);
    tab.came = [];
    tab.on(CAME, (p) => tab.came.push(p.loaderId));
    return tab;
  };
  const commit = (tab, loaderId) => tab.tell("Page.frameNavigated", { frame: { id: "main", loaderId, url: address } });
  // A page that came and loaded; before it, the page before's own move
  // committed by a loader of its own.
  const clean = opening({ tries: 1 });
  await turn();
  clean.asked();
  commit(clean, "L0");
  await clean.answer();
  assert.deepEqual(clean.came, [], "told before the try's page came");
  clean.page();
  assert.deepEqual([await clean.outcome, clean.sent, clean.came], [loaded, after, ["L1"]]);
  // The commit told before the answer.
  const early = opening({ tries: 1 });
  await turn();
  early.asked();
  commit(early, "L1");
  assert.deepEqual(early.came, [], "told before the answer");
  await early.answer();
  assert.deepEqual(early.came, ["L1"]);
  early.tell("Page.loadEventFired");
  assert.deepEqual([await early.outcome, early.came], [loaded, ["L1"]]);
  // A first try answered with one of the five, its error page, and the
  // second try's page.
  const twice = opening();
  await turn();
  twice.asked();
  await twice.answer("net::ERR_CONNECTION_CLOSED");
  twice.errorPage();
  await turn();
  assert.deepEqual([twice.sent, twice.came], [["Page.navigate", "Page.navigate"], []]);
  twice.asked();
  await twice.answer();
  twice.page();
  assert.deepEqual([await twice.outcome, twice.came], [loaded, ["L2"]]);
  // A page that came and has not loaded: a stop told before it came ends
  // nothing, one told after it ends the wait at once.
  const held = opening({ tries: 1 });
  await turn();
  held.asked();
  held.emit(HALTED, { url: `${address}hang` });
  await held.answer();
  held.emit(HALTED, { url: `${address}hang` });
  commit(held, "L1");
  await turn();
  assert.equal(held.ended, false, "a stop told before the page came ended the wait");
  held.tell("Network.requestWillBeSent", { requestId: "L3", loaderId: "L3", frameId: "main", type: "Document", request: { url: `${address}hang` } });
  const began = Date.now();
  held.emit(HALTED, { url: `${address}hang` });
  assert.deepEqual([await held.outcome, held.sent, held.came], [loaded, after, ["L1"]]);
  assert.equal(Date.now() - began, 0, `the try went on ${Date.now() - began} ms after the stop`);
});

// The pipe hands an answer to the onAnswer its call was sent with as it
// reads it: an event read before the answer reaches its listeners first,
// one read with it after it once onAnswer has the answer, and the code that
// waited for the answer goes on after both (see pipeTo() in chrome.js), as
// keepOut() needs for a first try's error page that the browser tells in
// the same read as its answer. An answer that is an error goes to no
// onAnswer.
test("the pipe hands an answer to its call's onAnswer as it reads it, before an event read with it after it", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const toBrowser = new PassThrough();
  const fromBrowser = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdio: [null, null, null, toBrowser, fromBrowser] });
  const sent = [];
  toBrowser.on("data", (chunk) => sent.push(...String(chunk).split("\0").filter(Boolean).map((text) => JSON.parse(text))));
  const browser = pipeTo(child);
  const tab = browser.session("S1");
  const order = [];
  tab.on("Page.frameNavigated", ({ frame }) => order.push(`commit ${frame.loaderId}`));
  const asked = tab.send("Page.navigate", { url: "https://acme.example/" }, 10_000, { onAnswer: (result) => order.push(`onAnswer ${result.loaderId} ${result.errorText}`) });
  asked.then(() => order.push("went on"));
  const refused = tab.send("Page.navigate", { url: "https://acme.example/" }, 10_000, { onAnswer: () => order.push("an error went to onAnswer") });
  await turn();
  assert.deepEqual(sent.map((one) => one.method), ["Page.navigate", "Page.navigate"]);
  const message = (body) => `${JSON.stringify({ sessionId: "S1", ...body })}\0`;
  const commit = (loaderId) => message({ method: "Page.frameNavigated", params: { frame: { id: "main", loaderId, url: "chrome-error://chromewebdata/" } } });
  fromBrowser.write(commit("L0") + message({ id: sent[0].id, result: { frameId: "main", loaderId: "L1", errorText: "net::ERR_CONNECTION_CLOSED" } }) + commit("L1") + message({ id: sent[1].id, error: { message: "Cannot navigate to invalid URL" } }));
  await assert.rejects(refused, { message: "Cannot navigate to invalid URL" });
  await asked;
  assert.deepEqual(order, ["commit L0", "onAnswer L1 net::ERR_CONNECTION_CLOSED", "commit L1", "went on"]);
  browser.close();
  fromBrowser.end();
});

// A call to a site's tab that gets no answer in its time, while the browser
// answers, fails as before ("<method> timed out", timedOut) and is told as
// a page that did not answer (silent, with those words as its reason), as a
// page whose own script keeps it busy answers nothing (call 44 (1)); one to
// a page of the kit's own, as the sheet or a demo's frames, and one to the
// browser itself are not, as no site's script runs there.
test("a site's tab that gives a call no answer is told as a page that did not answer, a page of the kit's own and the browser not", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const toBrowser = new PassThrough();
  const fromBrowser = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdio: [null, null, null, toBrowser, fromBrowser] });
  const browser = pipeTo(child);
  const site = browser.session("S1");
  const own = browser.session("S2");
  own.own = true;
  const words = "the page did not answer (its own script may keep it busy)";
  await assert.rejects(site.send("Page.getLayoutMetrics", {}, 1_000), (err) => err.message === "Page.getLayoutMetrics timed out" && err.timedOut === true && err.silent === true && err.reason === words);
  await assert.rejects(own.send("Page.getLayoutMetrics", {}, 1_000), (err) => err.message === "Page.getLayoutMetrics timed out" && err.timedOut === true && !err.silent && err.reason === undefined);
  await assert.rejects(browser.send("Browser.getVersion", {}, 1_000), (err) => err.message === "Browser.getVersion timed out" && !err.silent);
  assert.equal(own.own, true);
  assert.equal(site.own, false);
  browser.close();
  fromBrowser.end();
});

// A call sent with most reads no answer longer than that many bytes: once
// its answer passes that, the parts are let go of as they come, the call
// fails with tooLarge set and words that say so, and the pipe goes on with
// the next message whole; a call sent without it reads the same answer, and
// the first bytes of a message that come in two parts still name the call
// it answers (see pipeTo() in chrome.js). The page's snapshot is read so
// (see SNAPSHOT_MOST in page.js): one of 200 MB held the run's only thread
// 519 ms as it was read. The answers end with their session's id, as the
// browser writes them.
test("a call sent with most fails with tooLarge once its answer passes that many bytes, and the pipe goes on whole", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const toBrowser = new PassThrough();
  const fromBrowser = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdio: [null, null, null, toBrowser, fromBrowser] });
  const sent = [];
  toBrowser.on("data", (chunk) => sent.push(...String(chunk).split("\0").filter(Boolean).map((text) => JSON.parse(text))));
  const browser = pipeTo(child);
  const tab = browser.session("S1");
  const heard = [];
  tab.on("Page.loadEventFired", () => heard.push("load"));
  const capped = assert.rejects(tab.send("DOMSnapshot.captureSnapshot", {}, 10_000, { most: 1_000 }), (err) => err.tooLarge === true && /^The browser's answer to DOMSnapshot\.captureSnapshot is over [\d.]+ MB, too large to read\.$/.test(err.message));
  const whole = tab.send("DOMSnapshot.captureSnapshot", {}, 10_000);
  const split = assert.rejects(tab.send("Runtime.evaluate", {}, 10_000, { most: 1_000 }), (err) => err.tooLarge === true);
  const small = tab.send("Runtime.evaluate", {}, 10_000, { most: 1_000 });
  await turn();
  assert.equal(sent.length, 4);
  const answer = (id, value) => `${JSON.stringify({ id, result: { value }, sessionId: "S1" })}\0`;
  const big = "x".repeat(4_000);
  const text = answer(sent[0].id, big) + answer(sent[1].id, big) + `${JSON.stringify({ method: "Page.loadEventFired", params: {}, sessionId: "S1" })}\0`;
  for (let at = 0; at < text.length; at += 300) fromBrowser.write(text.slice(at, at + 300));
  const third = answer(sent[2].id, big);
  fromBrowser.write(third.slice(0, 5));
  await turn();
  fromBrowser.write(third.slice(5) + answer(sent[3].id, "ok"));
  await capped;
  assert.equal((await whole).value, big);
  await split;
  assert.equal((await small).value, "ok");
  assert.deepEqual(heard, ["load"]);
  browser.close();
  fromBrowser.end();
});

// A first try that a redirect had sent on, and whose connection the browser
// then lost: on Chrome 155 its error page stood in the tab's history at the
// address the redirect named, a second ask of the address given came after
// it, and a cookie the redirect set went with that ask, so the page saw what
// a page opened at once does not. It ends as one try did, with one
// Page.navigate, also when the redirects come back to the address asked. A
// redirect of the page before's own move, still under way as the first try
// was sent and told after it (B1, that move's loader), to another address or
// to the one asked, did not send the try on: that try is asked for once more
// and gives what a page that came at once gives.
test("a first try that a redirect had sent on, whose connection was then closed, ends as one try did, with one Page.navigate, and one that only the page before's own move was redirected beside is asked for once more", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const address = "https://acme.example/";
  for (const hops of [[`${address}home`], [`${address}home`, address]]) {
    const tab = navigating(address, { tries: 1 });
    await turn();
    tab.asked();
    hops.forEach((url, i) => tab.tell("Network.requestWillBeSent", { requestId: "L1", loaderId: "L1", frameId: "main", type: "Document", request: { url }, redirectResponse: { status: 302, url: i ? hops[i - 1] : address } }));
    await tab.answer("net::ERR_CONNECTION_CLOSED");
    tab.errorPage();
    const { error } = await tab.outcome;
    assert.equal(error && error.message, `Could not open ${address}: net::ERR_CONNECTION_CLOSED.`, hops.join(" "));
    assert.deepEqual(tab.sent, ["Page.navigate"], hops.join(" "));
  }
  const once = navigating(address, { tries: 1 });
  await turn();
  once.asked();
  await once.answer();
  once.page();
  const clean = await once.outcome;
  for (const to of [`${address}next`, address]) {
    const tab = navigating(address);
    await turn();
    assert.deepEqual(tab.sent, ["Page.navigate"], `${to}: the first try was sent`);
    tab.tell("Network.requestWillBeSent", { requestId: "B1", loaderId: "B1", frameId: "main", type: "Document", request: { url: to }, redirectResponse: { status: 301, url: `${to}old` } });
    tab.tell("Network.loadingFailed", { requestId: "B1", errorText: "net::ERR_ABORTED", canceled: true });
    tab.asked();
    tab.tell("Network.loadingFailed", { requestId: "L1", errorText: "net::ERR_CONNECTION_CLOSED", canceled: false });
    await tab.answer("net::ERR_CONNECTION_CLOSED");
    tab.errorPage();
    await turn();
    const now = tab.ended ? await tab.outcome : null;
    assert.deepEqual(tab.sent, ["Page.navigate", "Page.navigate"], `${to}: no second try (${now && now.error ? now.error.message : "under way"})`);
    tab.asked();
    await tab.answer();
    tab.page();
    assert.deepEqual(await tab.outcome, clean, to);
  }
});

// The run's check of a move the page before was making can end after the
// first try was sent, as one of a host whose lookup is slow can, and the
// tab hears that refusal then (BARRED, of that move's loader B0), before
// the try's answer or after it: the answer comes with the page's response,
// and its load event waits for its pictures. It is not the try's, whether
// the tab heard that move's request after the send or not at all: a page
// that came is taken as one with no such refusal is, the refusal heard
// before the answer or after it, and a try the browser dropped, the refusal
// heard before its answer, is asked for once more. Nor is a refusal that
// names no loader, as one of a move to mailto: the page before asked for,
// or a download the page before went to, heard before the answer (the
// refusal also when the try's page was in the tab before the answer was
// read), or after the answer and before the try's page is in the tab, also
// when the page before had moved on in the tab after the send (B0's
// commit). Each refusal or download heard after the answer gets a turn
// before the page's load is told, as a load told in the same turn would
// hide one taken for the try's. A move of the try's page before its load is
// the page's own: one whose request came after the try's own, or that names
// no loader, heard once the page is in the tab, ends the run with the
// address it asked for, as before, and so does a download it goes to, also
// when the browser tells them in the read of the answer, after the page's
// commit. A try within the page is answered with no loader (Chrome 155
// answered a Page.navigate to another fragment of the page in the tab so),
// and its page is the page before. It owns that answer and the browser's
// word that the page has moved within itself to the address asked, in the
// main frame, told as fragment, as other when the page's navigate listener
// takes the move (both Chrome 155), or with no kind: it ends there at once
// and gives that address and the page's status. All else the browser tells
// while it runs is the page's own, in whatever order and whatever read it
// comes: a history API move of the page's own, at the address before or at
// the address asked, a move within itself to another address, a frame's
// move within itself, a move of the page to another document with its
// refusal, a refusal that names no loader, as of a move to mailto:, and a
// download it starts; told before the answer, in its read, after it, in
// the read of the try's own word before it or after it, in the read of the
// answer after that word, or after that word told before the answer. None
// ends the try or is its refusal, and the tab is not marked stopped: a try
// that ended at one of those words gave the address the tab showed then
// (at, here the address before), and a refusal taken for the try's ended
// the run saying the address asked led where the page was going, though
// the page stayed where it was. The same goes for B0's move, its request
// told before the try was sent, after it, in the read of the answer or
// later, and its refusal before the answer or after it. A try within the page whose own
// word never comes, as when the page's navigate listener sends it
// elsewhere as it is asked for the fragment, ends at its limit with the
// page as it stands. A page opened as a new document that moves within
// itself before its load is the try's until its load event, and so is one
// asked for while the page before keeps moving within itself, which the
// browser can say after the try was sent and before its answer: such a try
// still hears its page's load and its page's moves.
test("a refusal of the page before's own move heard after the first try was sent is not the try's, nor a download it went to, and a refusal of a move the try's page makes before its load is, as a download it goes to, and a try within the page, whose page is the page before, ends at its own word that the page has moved within itself and takes nothing else the browser tells while it runs for its own", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const address = "https://acme.example/";
  const away = "http://10.0.0.1/";
  const why = "an address of a private network";
  const mailto = { url: "mailto:hello@acme.example", why: "an address of another kind, not a web page", main: true, window: false, stays: true, asked: true };
  const once = navigating(address, { tries: 1 });
  await turn();
  once.asked();
  await once.answer();
  once.page();
  const clean = await once.outcome;
  for (const heard of [false, true]) {
    for (const cut of [false, true]) {
      const label = `the move ${heard ? "heard" : "unheard"}, the try ${cut ? "cut" : "whole"}`;
      const tab = navigating(address, { tries: cut ? 2 : 1 });
      await turn();
      if (heard) tab.tell("Network.requestWillBeSent", { requestId: "B0", loaderId: "B0", frameId: "main", type: "Document", request: { url: away } });
      tab.emit(BARRED, { url: away, why, main: true, window: false, loader: "B0" });
      tab.asked();
      if (cut) {
        tab.tell("Network.loadingFailed", { requestId: "L1", errorText: "net::ERR_CONNECTION_CLOSED", canceled: false });
        await tab.answer("net::ERR_CONNECTION_CLOSED");
        tab.errorPage();
        await turn();
        const now = tab.ended ? await tab.outcome : null;
        assert.deepEqual(tab.sent, ["Page.navigate", "Page.navigate"], `${label}: no second try (${now && now.error ? now.error.message : "under way"})`);
        tab.asked();
      }
      await tab.answer();
      tab.page();
      const got = await tab.outcome;
      assert.deepEqual(got, clean, `${label}: ${got.error ? got.error.message : ""}`);
    }
  }
  // The same refusal heard after the try's answer, before its page has
  // loaded.
  for (const heard of [false, true]) {
    const label = `the move ${heard ? "heard" : "unheard"}, its refusal after the answer`;
    const tab = navigating(address, { tries: 1 });
    await turn();
    if (heard) tab.tell("Network.requestWillBeSent", { requestId: "B0", loaderId: "B0", frameId: "main", type: "Document", request: { url: away } });
    tab.asked();
    await tab.answer();
    tab.emit(BARRED, { url: away, why, main: true, window: false, loader: "B0" });
    await turn();
    tab.page();
    const got = await tab.outcome;
    assert.deepEqual(got, clean, `${label}: ${got.error ? got.error.message : ""}`);
  }
  for (const committed of [false, true]) {
    const tab = navigating(address, { tries: 1 });
    await turn();
    tab.emit(BARRED, { ...mailto });
    tab.asked();
    if (committed) tab.tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L1", url: address } });
    await tab.answer();
    tab.page();
    const got = await tab.outcome;
    assert.deepEqual(got, clean, `mailto: before the answer, the page ${committed ? "in" : "not in"} the tab: ${got.error ? got.error.message : ""}`);
  }
  // A download the page before went to, heard after the send, is not the
  // try's either.
  const file = "https://acme.example/file.bin";
  const download = (tab) => {
    tab.tell("Page.frameRequestedNavigation", { frameId: "main", url: file, reason: "scriptInitiated", disposition: "currentTab" });
    tab.tell("Page.downloadWillBegin", { frameId: "main", guid: "d1", url: file, suggestedFilename: "file.bin" });
  };
  {
    const tab = navigating(address, { tries: 1 });
    await turn();
    download(tab);
    tab.asked();
    await tab.answer();
    tab.page();
    const got = await tab.outcome;
    assert.deepEqual(got, clean, `a download of the page before: ${got.error ? got.error.message : ""}`);
  }
  // A refusal that names no loader, and a download, heard after the answer
  // and before the try's page is in the tab, are the page before's, also
  // when that page had moved on in the tab after the send (B0's commit at
  // another address of the site).
  for (const [kind, after] of [
    ["mailto:", (tab) => tab.emit(BARRED, { ...mailto })],
    ["a download", download],
  ]) {
    for (const moved of [false, true]) {
      const label = `${kind} after the answer, before the try's page${moved ? ", the page before moved on" : ""}`;
      const tab = navigating(address, { tries: 1 });
      await turn();
      if (moved) tab.tell("Page.frameNavigated", { frame: { id: "main", loaderId: "B0", url: `${address}before` } });
      tab.asked();
      await tab.answer();
      after(tab);
      await turn();
      tab.page();
      const got = await tab.outcome;
      assert.deepEqual(got, clean, `${label}: ${got.error ? got.error.message : ""}`);
    }
  }
  for (const [label, move, said] of [
    [
      "a request of its own",
      (tab) => {
        tab.tell("Network.requestWillBeSent", { requestId: "M1", loaderId: "M1", frameId: "main", type: "Document", request: { url: away } });
        tab.emit(BARRED, { url: away, why, main: true, window: false, loader: "M1" });
      },
      `Could not open ${address}: it leads to ${away}, which is ${why}.`,
    ],
    ["no loader", (tab) => tab.emit(BARRED, { ...mailto }), `Could not open ${address}: it leads to ${mailto.url}, which is ${mailto.why}.`],
    ["a download", download, `Could not open ${address}: it leads to ${file}, which is a file to download instead of a page.`],
  ]) {
    // The page's commit and its move told after the answer, or in the read
    // of the answer, after it: the answer is heard as it is read.
    for (const inRead of [false, true]) {
      const tab = navigating(address, { tries: 1 });
      await turn();
      tab.asked();
      const after = () => {
        tab.tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L1", url: address } });
        move(tab);
      };
      if (inRead) await tab.answer(undefined, { told: after });
      else {
        await tab.answer();
        after();
      }
      const which = `${label}${inRead ? ", told in the read of the answer" : ""}`;
      let timer;
      const got = await Promise.race([tab.outcome, new Promise((resolve) => (timer = setTimeout(resolve, 5_000, null)))]);
      clearTimeout(timer);
      if (!got) {
        tab.tell("Page.loadEventFired");
        await tab.outcome;
        assert.fail(`${which}: the move did not end the wait for the page`);
      }
      assert.equal(got.error && got.error.message, said, which);
    }
  }
  // A try within the page. The tab's history shows the address before
  // (within()) until the browser says the page has moved within itself to
  // the address asked (word), which moves it there.
  const inPage = `${address}#part`;
  const opened = JSON.stringify({ url: inPage, status: 200 });
  const within = () => {
    const tab = navigating(inPage, { tries: 1 });
    tab.at = address;
    return tab;
  };
  const word = (tab, navigationType = "fragment") => {
    tab.at = inPage;
    tab.tell("Page.navigatedWithinDocument", { frameId: "main", url: inPage, ...(navigationType ? { navigationType } : {}) });
  };
  const outcome = async (tab) => {
    const got = await tab.outcome;
    return got.error ? got.error.message : JSON.stringify(got.now);
  };
  // Its own word ends it at once, told as fragment, as other or with no kind.
  for (const type of ["fragment", "other", null]) {
    const label = `a try within the page, its own word told ${type ? `as ${type}` : "with no kind"}`;
    const tab = within();
    await turn();
    await tab.answer(undefined, { loaderId: null });
    word(tab, type);
    await turn();
    assert.ok(tab.ended, `${label}: the try did not end at that word`);
    assert.equal(await outcome(tab), opened, label);
  }
  // Its own word names the address as the browser writes it: Chrome 155
  // writes a | of a path as %7C, where new URL() keeps it, and the try ends
  // at that word all the same. An escape of a character that parts an
  // address is not the character: a word at #a%2Fb is the page's own move
  // within itself, not the try's at #a/b.
  {
    const label = "a try within the page at an address with a | in its path, its own word told with %7C";
    const tab = navigating("https://acme.example/a|b#part", { tries: 1 });
    tab.at = "https://acme.example/a%7Cb";
    await turn();
    await tab.answer(undefined, { loaderId: null });
    tab.at = "https://acme.example/a%7Cb#part";
    tab.tell("Page.navigatedWithinDocument", { frameId: "main", url: "https://acme.example/a%7Cb#part", navigationType: "fragment" });
    await turn();
    assert.ok(tab.ended, `${label}: the try did not end at that word`);
    assert.equal(await outcome(tab), JSON.stringify({ url: "https://acme.example/a%7Cb#part", status: 200 }), label);
  }
  {
    const label = "a try within the page at #a/b, a move within itself to #a%2Fb";
    const tab = navigating(`${address}#a/b`, { tries: 1 });
    tab.at = address;
    await turn();
    await tab.answer(undefined, { loaderId: null });
    tab.tell("Page.navigatedWithinDocument", { frameId: "main", url: `${address}#a%2Fb`, navigationType: "fragment" });
    await turn();
    if (tab.ended) assert.fail(`${label}: the try ended before its own word: ${await outcome(tab)}`);
    tab.at = `${address}#a/b`;
    tab.tell("Page.navigatedWithinDocument", { frameId: "main", url: `${address}#a/b`, navigationType: "fragment" });
    await turn();
    assert.ok(tab.ended, `${label}: the try did not end at its own word`);
    assert.equal(await outcome(tab), JSON.stringify({ url: `${address}#a/b`, status: 200 }), label);
  }
  // What the page does by itself while the try runs: words that it moved
  // within itself, which are not the try's own, and its moves.
  const pageWord = (url, navigationType, frameId = "main") => (tab) => tab.tell("Page.navigatedWithinDocument", { frameId, url, navigationType });
  const words = [
    ["a history API move of its own", pageWord(address, "historyApi")],
    ["a history API move of its own to the address asked", pageWord(inPage, "historyApi")],
    ["a move within itself to another address", pageWord(`${address}#other`, "fragment")],
    ["a frame's move within itself", pageWord(inPage, "fragment", "frame")],
  ];
  const leaves = (tab) => {
    tab.tell("Page.frameRequestedNavigation", { frameId: "main", url: away, reason: "scriptInitiated", disposition: "currentTab" });
    tab.tell("Network.requestWillBeSent", { requestId: "M2", loaderId: "M2", frameId: "main", type: "Document", request: { url: away } });
    tab.emit(BARRED, { url: away, why, main: true, window: false, loader: "M2" });
  };
  const moves = [
    ["a move to another document and its refusal", leaves],
    ["mailto:", (tab) => tab.emit(BARRED, { ...mailto })],
    ["a download", download],
  ];
  // Where the browser tells it. early(): the try is still under way, before
  // its own word is told in a read of its own.
  const places = [
    [
      "before its answer",
      async (tab, event, early) => {
        event(tab);
        await tab.answer(undefined, { loaderId: null });
        await early();
        word(tab);
      },
    ],
    [
      "in the read of its answer",
      async (tab, event, early) => {
        await tab.answer(undefined, { loaderId: null, told: () => event(tab) });
        await early();
        word(tab);
      },
    ],
    [
      "after its answer",
      async (tab, event, early) => {
        await tab.answer(undefined, { loaderId: null });
        event(tab);
        await turn();
        await early();
        word(tab);
      },
    ],
    [
      "in the read of its own word, before it",
      async (tab, event) => {
        await tab.answer(undefined, { loaderId: null });
        event(tab);
        word(tab);
      },
    ],
    [
      "in the read of its own word, after it",
      async (tab, event) => {
        await tab.answer(undefined, { loaderId: null });
        word(tab);
        event(tab);
      },
    ],
    [
      "in the read of its answer, after its own word",
      async (tab, event) => {
        await tab.answer(undefined, { loaderId: null, told: () => (word(tab), event(tab)) });
      },
    ],
    [
      "in the read of its answer, its own word told before the answer",
      async (tab, event) => {
        word(tab);
        await tab.answer(undefined, { loaderId: null, told: () => event(tab) });
      },
    ],
  ];
  // A word comes before the try's own (a word with it or after it reaches
  // the listeners once the try has its own); a download the page asked for
  // before the answer is the page before's, as for a new document.
  const rows = [...words.map(([kind, event]) => [kind, event, places.slice(0, 3)]), ...moves.map(([kind, event]) => [kind, event, event === download ? places.slice(1) : places])];
  for (const [kind, event, at] of rows) {
    for (const [where, play] of at) {
      const label = `a try within the page, ${kind} ${where}`;
      const tab = within();
      await turn();
      await play(tab, event, async () => {
        if (tab.ended) assert.fail(`${label}: the try ended before its own word: ${await outcome(tab)}`);
      });
      assert.equal(await outcome(tab), opened, label);
      assert.equal(tab.stopped, null, `${label}: the tab was marked stopped`);
    }
  }
  // B0's move: its request told before the try was sent (before the turn in
  // which navigate() sends it), after it and before the answer, in the read
  // of the answer, after it, or later, and its refusal.
  const moving = (tab) => tab.tell("Network.requestWillBeSent", { requestId: "B0", loaderId: "B0", frameId: "main", type: "Document", request: { url: away } });
  const refusal = (tab) => tab.emit(BARRED, { url: away, why, main: true, window: false, loader: "B0" });
  // told: what the browser tells in the read of the answer, after it.
  for (const [label, sent, before, told, after] of [
    ["told before it was sent, the refusal before its answer", moving, refusal, null, null],
    ["told before it was sent, the refusal after its answer", moving, null, null, refusal],
    ["told after it was sent, the refusal before its answer", null, (tab) => (moving(tab), refusal(tab)), null, null],
    ["told after it was sent, the refusal after its answer", null, moving, null, refusal],
    ["told after its answer, and its refusal", null, null, null, (tab) => (moving(tab), refusal(tab))],
    ["told in the read of its answer, after it, the refusal later", null, null, moving, refusal],
    ["told with its refusal in the read of its answer, after it", null, null, (tab) => (moving(tab), refusal(tab)), null],
    ["told after it was sent, the refusal in the read of its answer, after it", null, moving, refusal, null],
  ]) {
    const which = `a try within the page, the move's request ${label}`;
    const tab = within();
    if (sent) sent(tab);
    await turn();
    if (before) before(tab);
    await tab.answer(undefined, { loaderId: null, told: told ? () => told(tab) : undefined });
    if (after) after(tab);
    await turn();
    if (tab.ended) assert.fail(`${which}: the try ended before its own word: ${await outcome(tab)}`);
    word(tab);
    assert.equal(await outcome(tab), opened, which);
    assert.equal(tab.stopped, null, `${which}: the tab was marked stopped`);
  }
  // Its own word never comes: the page's navigate listener sends it to an
  // address the run refuses as it is asked for the fragment, and the page
  // stays where it was. The try ends at its limit, 2 s, with the page as it
  // stands.
  {
    const tab = within();
    await turn();
    const started = Date.now();
    await tab.answer(undefined, { loaderId: null });
    leaves(tab);
    const got = await outcome(tab);
    const took = Date.now() - started;
    assert.equal(got, JSON.stringify({ url: address, status: 200 }), "a try within the page whose own word never comes");
    assert.ok(took >= 1_900, `a try within the page whose own word never comes ended after ${took} ms, before its limit`);
    assert.equal(tab.stopped, null, "a try within the page whose own word never comes: the tab was marked stopped");
  }
  // A page opened as a new document that moves within itself before its
  // load, as one whose script sets location.hash as it loads, is still the
  // try's until its load event: a move of it with a request of its own after
  // that word ends the run with where it leads.
  {
    const tab = navigating(address, { tries: 1 });
    await turn();
    tab.asked();
    await tab.answer();
    tab.tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L1", url: address } });
    tab.tell("Page.navigatedWithinDocument", { frameId: "main", url: `${address}#top` });
    await turn();
    tab.tell("Network.requestWillBeSent", { requestId: "M1", loaderId: "M1", frameId: "main", type: "Document", request: { url: away } });
    tab.emit(BARRED, { url: away, why, main: true, window: false, loader: "M1" });
    let timer;
    const got = await Promise.race([tab.outcome, new Promise((resolve) => (timer = setTimeout(resolve, 5_000, null)))]);
    clearTimeout(timer);
    if (!got) {
      tab.goes();
      await tab.outcome;
      assert.fail("a page that moved within itself as it loaded: its move did not end the wait for the page");
    }
    assert.equal(got.error && got.error.message, `Could not open ${address}: it leads to ${away}, which is ${why}.`, "a page that moved within itself as it loaded, then a move of its own");
  }
  // A page asked for as a new document while the page before keeps moving
  // within itself, as a page that sets its own address every few ms with
  // history.replaceState does: Chrome 155 said a page had moved within
  // itself after such a try was sent and before its answer. That word is the
  // page before's, and the try's listeners stay: the try ends at its page's
  // load, and a move of its page with a request of its own after the try's
  // (M1) ends the run with where it leads, each within 5 s.
  for (const [label, next, said] of [
    ["its load", (tab) => tab.page(), null],
    [
      "a move of its own",
      (tab) => {
        tab.tell("Page.frameNavigated", { frame: { id: "main", loaderId: "L1", url: address } });
        tab.tell("Network.requestWillBeSent", { requestId: "M1", loaderId: "M1", frameId: "main", type: "Document", request: { url: away } });
        tab.emit(BARRED, { url: away, why, main: true, window: false, loader: "M1" });
      },
      `Could not open ${address}: it leads to ${away}, which is ${why}.`,
    ],
  ]) {
    const which = `the page before moved within itself before the answer, then ${label}`;
    const tab = navigating(address, { tries: 1 });
    await turn();
    tab.asked();
    tab.tell("Page.navigatedWithinDocument", { frameId: "main", url: `${address}before#t1` });
    await tab.answer();
    await turn();
    next(tab);
    let timer;
    const got = await Promise.race([tab.outcome, new Promise((resolve) => (timer = setTimeout(resolve, 5_000, null)))]);
    clearTimeout(timer);
    if (!got) {
      tab.goes();
      await tab.outcome;
      assert.fail(`${which}: the wait for the page did not end`);
    }
    if (said) assert.equal(got.error && got.error.message, said, which);
    else assert.deepEqual(got, clean, `${which}: ${got.error ? got.error.message : ""}`);
  }
});

// The tab hears each refusal of the run's guard with the loader of the
// request it held, the one the browser's answer names, so a refusal of the
// page's own request is told as before: here a page whose request the guard
// let through and the run's proxy then refused, as the proxy judges each
// request by the rule again, which the browser tells as the request's
// answer failed; and a page that redirects to an address the rule refuses.
test("a page the run's proxy refuses once the guard let it through, and one that redirects to an address the run refuses, end with the reason, the refusal naming the page's own loader", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  const other = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Other", "<h1>Other</h1>")));
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/hop") return res.writeHead(302, { Location: `${other.origin}/x` }).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", "<h1>Acme</h1>"));
  });
  const rule = await guardFor(`${origin}/`);
  const late = `${origin}/late`;
  let calls = 0;
  const guard = { ...rule, refuses: async (url) => (url === late && ++calls > 2 ? "refused by the proxy for this test" : rule.refuses(url)) };
  let chrome = null;
  try {
    chrome = await launch({ guard });
    const tab = await openTab(chrome, DEVICES.desktop);
    const barred = [];
    tab.on(BARRED, (b) => barred.push(b));
    const answers = [];
    const send = tab.send;
    tab.send = (method, params, timeoutMs, options = {}) => (method === "Page.navigate" ? send(method, params, timeoutMs, { ...options, onAnswer: (a) => (answers.push(a.loaderId), options.onAnswer && options.onAnswer(a)) }) : send(method, params, timeoutMs, options));
    try {
      await assert.rejects(navigate(tab, late), { message: `Could not open ${late}: it is refused by the proxy for this test.` });
      assert.equal(calls, 3, "the rule was not asked by the run, by the guard and by the proxy");
      await assert.rejects(navigate(tab, `${origin}/hop`), { message: `Could not open ${origin}/hop: it leads to ${other.origin}/x, which is ${NOT_GIVEN}.` });
      assert.deepEqual(barred.map((b) => [b.url, b.main, b.loader]), [[late, true, answers[0]], [`${other.origin}/x`, true, answers[1]]]);
      assert.ok(answers.every(Boolean), `the answers named ${answers.join(", ")}`);
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    if (chrome) await chrome.close();
    server.close();
    other.server.close();
  }
});

// The run's check of a move the page before is making can end once the run
// has gone on to open the next page in the same tab, as one of a host whose
// lookup is slow can. Here the page before moves on by itself to another
// server of the test's, and the test's rule answers for that address only
// once the next page's answer was read, or once the next page was asked for
// and before its answer; the next page's picture, or its answer, waits until
// the tab has heard the refusal, so each order comes as the test says and
// not by chance. The refusal is of the page before's move: the next page is
// opened in either order as a page with no such refusal is, and the other
// server is asked for nothing.
test("a refusal of the page before's own move that the run's check gives late is not the next page's, heard after that page's answer or before it", { skip: noBrowser, timeout: 120_000 }, async () => {
  setTimeLimit(120_000);
  let reached = 0;
  const away = await serve((req, res) => {
    reached++;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Away", "<h1>Away</h1>"));
  });
  // held: what the next page's picture, or its answer, waits for.
  let held = Promise.resolve();
  const { server, origin } = await serve(async (req, res) => {
    if (req.url === "/b.png" || req.url === "/held") await held;
    if (req.url === "/b.png") return res.writeHead(200, { "Content-Type": "image/png" }).end(pngOf(10, 10, () => [0, 0, 220]));
    if (req.url === "/b") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("B", '<h1>B</h1><img src="/b.png" width="10" height="10" alt="">'));
    if (req.url === "/held") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("B", "<h1>B</h1>"));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("A", "<h1>A</h1>"));
  });
  const rule = await guardFor(`${origin}/`);
  const target = `${away.origin}/away`;
  // move: told when the rule is asked for the page before's move, which it
  // refuses once move.until settles.
  let move = null;
  const guard = {
    ...rule,
    refuses: async (url) => {
      if (url !== target) return rule.refuses(url);
      const now = move;
      now.asked();
      await now.until;
      await sleep(50);
      return "refused for this test";
    },
  };
  let chrome = null;
  try {
    chrome = await launch({ guard });
    const tab = await openTab(chrome, DEVICES.desktop);
    const barred = [];
    let heard = () => {};
    tab.on(BARRED, (b) => {
      barred.push(b);
      if (b.url === target) heard();
    });
    // next: the next page's Page.navigate, told as it is sent and as its
    // answer is read.
    let next = null;
    const send = tab.send;
    tab.send = (method, params, timeoutMs, options = {}) => {
      if (method !== "Page.navigate" || !next || params.url !== next.url) return send(method, params, timeoutMs, options);
      next.sent();
      return send(method, params, timeoutMs, { ...options, onAnswer: (a) => (next.answered(), options.onAnswer && options.onAnswer(a)) });
    };
    try {
      for (const [order, url] of [
        ["after its answer", `${origin}/b`],
        ["before its answer", `${origin}/held`],
      ]) {
        await navigate(tab, `${origin}/a`);
        barred.length = 0;
        let go;
        let release;
        const until = new Promise((resolve) => (go = resolve));
        const asked = new Promise((resolve) => (move = { asked: resolve, until }));
        held = new Promise((resolve) => (release = resolve));
        heard = () => setTimeout(release, 100);
        next = { url, sent: order === "before its answer" ? go : () => {}, answered: order === "after its answer" ? go : () => {} };
        await tab.send("Runtime.evaluate", { expression: `location.href = ${JSON.stringify(target)}` }, 5_000);
        let timer;
        await Promise.race([asked, new Promise((resolve, reject) => (timer = setTimeout(() => reject(new Error(`${order}: the rule was not asked for the page before's move`)), 10_000)))]);
        clearTimeout(timer);
        const got = await navigate(tab, url).catch((err) => ({ error: err.message }));
        next = null;
        assert.ok(barred.some((b) => b.url === target && b.main), `${order}: the page before's move was not refused (${JSON.stringify(barred)})`);
        assert.deepEqual(got, { url, status: 200 }, order);
      }
      assert.equal(reached, 0, "the other server was asked");
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    if (chrome) await chrome.close();
    server.close();
    away.server.close();
  }
});

// A try within the page, as a demo's visit to another #route of the page in
// the tab: Chrome 155 answered its Page.navigate with no loader, which is
// the answer the stand-in gives such a try in "a refusal of the page
// before's own move heard after the first try was sent ...", and navigate()
// gives that address and the page's status. A page that moves on once it
// has moved within itself, as one whose hashchange listener moves it:
// Chrome 155 told that move after it said the page had moved within itself,
// where the try ends, and the run gets the fragment, the page staying there
// as the run refuses where it was going, as a page that moves on once it
// has loaded does. A page that moves on as it is asked for another fragment
// of itself, as one whose script handles the Navigation API's navigate
// event can: Chrome 155 told that move after the answer, and never that the
// page had moved within itself to the fragment asked. The move is the
// page's own, as one a page makes once it has loaded is: the run refuses
// it, the tab's own listeners hear that, and the try ends at its limit with
// the page as it stands, still at the fragment before.
test("the browser answers a try within the page with no loader, a page that moves on once it has moved within itself stays at the fragment asked for, and a page that moves on to an address the run refuses as it is asked for another fragment of itself stays where it was and is taken as it stands", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  let reached = 0;
  const other = await serve((req, res) => {
    reached++;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Other", "<h1>Other</h1>"));
  });
  const away = `${other.origin}/x`;
  const gone = `${other.origin}/go`;
  const script = `<script>navigation.addEventListener("navigate", (e) => { if (new URL(e.destination.url).hash === "#away") location.href = ${JSON.stringify(away)}; }); addEventListener("hashchange", () => { if (location.hash === "#go") location.href = ${JSON.stringify(gone)}; });</script>`;
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", `<h1 id="part">Acme</h1><h2 id="go">Go</h2>${script}`)));
  const guard = await guardFor(`${origin}/`);
  let chrome = null;
  try {
    chrome = await launch({ guard });
    const tab = await openTab(chrome, DEVICES.desktop);
    const barred = [];
    tab.on(BARRED, (b) => barred.push(b));
    const answers = [];
    const send = tab.send;
    tab.send = (method, params, timeoutMs, options = {}) => (method === "Page.navigate" ? send(method, params, timeoutMs, { ...options, onAnswer: (a) => (answers.push(a), options.onAnswer && options.onAnswer(a)) }) : send(method, params, timeoutMs, options));
    try {
      assert.deepEqual(await navigate(tab, `${origin}/`), { url: `${origin}/`, status: 200 });
      const within = `${origin}/#part`;
      assert.deepEqual(await navigate(tab, within), { url: within, status: 200 });
      const go = `${origin}/#go`;
      assert.deepEqual(await navigate(tab, go), { url: go, status: 200 });
      // The hashchange listener's move, refused once the try had ended.
      for (let i = 0; i < 100 && !barred.some((b) => b.url === gone && b.main); i++) await sleep(50);
      assert.ok(barred.some((b) => b.url === gone && b.main), `the page's move on its hashchange was not refused (${JSON.stringify(barred)})`);
      const { result } = await tab.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, 5_000);
      assert.equal(result.value, go, "the page did not stay at the fragment asked for");
      // The navigate listener's move as the page is asked for #away.
      assert.deepEqual(await navigate(tab, `${origin}/#away`), { url: go, status: 200 }, "the page asked for #away was not taken as it stands");
      assert.ok(barred.some((b) => b.url === away && b.main), `the page's move as it was asked for #away was not refused (${JSON.stringify(barred)})`);
      assert.equal(tab.stopped, null, "the tab was marked stopped");
      const now = await tab.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, 5_000);
      assert.equal(now.result.value, go, "the page did not stay where it was");
      assert.equal(answers.length, 4, `Page.navigate was answered ${answers.length} times`);
      assert.ok(answers[0].loaderId, "the answer for the page itself named no loader");
      assert.deepEqual(answers.slice(1).map((a) => a.loaderId || ""), ["", "", ""], "a try within the page named a loader");
      assert.equal(reached, 0, "the other server was asked");
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    if (chrome) await chrome.close();
    server.close();
    other.server.close();
  }
});

// A page that moves on by itself once it has loaded, to an address whose
// check by the run ends once a try within the page was sent, as one of a
// host whose lookup is slow can: Chrome 155 dropped that move as the try was
// made (its request ended with net::ERR_ABORTED) and left the page at the
// fragment asked for. Its refusal is the page's own, as all a try within
// the page hears but its own word is: the run gets the fragment and the
// page's status, the page is there after it, and the other server is asked
// for nothing. The test's rule refuses that address as soon as the try's
// Page.navigate is sent, so the tab hears the refusal while the try listens,
// before its answer.
test("a refusal of a move the page began by itself before a try within the page was sent is not that try's, and the page is taken at the fragment asked for", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(60_000);
  let reached = 0;
  const other = await serve((req, res) => {
    reached++;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Other", "<h1>Other</h1>"));
  });
  const target = `${other.origin}/held`;
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", '<h1 id="y">Acme</h1>')));
  const rule = await guardFor(`${origin}/`);
  // asked: settles as the rule is asked for the page's move; go(): lets the
  // rule refuse it.
  let asked;
  const askedYet = new Promise((resolve) => (asked = resolve));
  let go;
  const until = new Promise((resolve) => (go = resolve));
  const guard = {
    ...rule,
    refuses: async (url) => {
      if (url !== target) return rule.refuses(url);
      asked();
      await until;
      return "refused for this test";
    },
  };
  let chrome = null;
  try {
    chrome = await launch({ guard });
    const tab = await openTab(chrome, DEVICES.desktop);
    const within = `${origin}/#y`;
    // trying: from the try's Page.navigate until navigate() is done; heard:
    // the tab heard the move's refusal then.
    let trying = false;
    let heard = false;
    tab.on(BARRED, (b) => {
      if (b.url === target && b.main && trying) heard = true;
    });
    const send = tab.send;
    tab.send = (method, params, timeoutMs, options = {}) => {
      if (method !== "Page.navigate" || params.url !== within) return send(method, params, timeoutMs, options);
      trying = true;
      const answer = send(method, params, timeoutMs, options);
      go();
      return answer;
    };
    try {
      assert.deepEqual(await navigate(tab, `${origin}/`), { url: `${origin}/`, status: 200 });
      await tab.send("Runtime.evaluate", { expression: `location.href = ${JSON.stringify(target)}` }, 5_000);
      let timer;
      await Promise.race([askedYet, new Promise((resolve, reject) => (timer = setTimeout(() => reject(new Error("the rule was not asked for the page's move")), 10_000)))]);
      clearTimeout(timer);
      const got = await navigate(tab, within).catch((err) => ({ error: err.message }));
      trying = false;
      assert.ok(heard, "the tab did not hear the move's refusal while the try listened");
      assert.deepEqual(got, { url: within, status: 200 });
      const { result } = await tab.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, 5_000);
      assert.equal(result.value, within, "the page is not at the fragment asked for");
      assert.equal(reached, 0, "the other server was asked");
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    if (chrome) await chrome.close();
    server.close();
    other.server.close();
  }
});

// The same move, begun just before a try within the page while the kit's
// thread is held, as a demo's work on its frames can hold it, so that the
// kit reads the move's request only after it has sent the try: Chrome 155
// told that request before the try's answer and dropped the move as it took
// the try, and the page stays at the fragment asked for. Its refusal is the
// page's own, as all a try within the page hears but its own word is,
// though the tab hears both while the try listens: the run gets the
// fragment and the page's status,
// the page is there after it, and the other server is asked for nothing.
// So is a move to mailto: that a page with nothing drawn begins just before
// such a try, whose refusal names no loader: the browser tells it before
// the try's answer, the run gets the fragment, and the tab is not marked
// stopped. In each round the test holds its thread 200 ms once the page has
// begun to move on, then makes the try, and notes where the tab heard the
// move against the try's send and its answer, the answer as it is read. A
// round whose move came before the answer must give the page; a busy
// machine can have the tab read the move before the send, which tests
// nothing, and one the browser told after the answer is not the order this
// test is for, so the test runs up to five rounds until one has the tab
// hear the move between the send and the answer.
test("a move the page began by itself just before a try within the page, which the kit reads only after it sent the try, is not that try's, to an address the run refuses or to mailto:", { skip: noBrowser, timeout: 120_000 }, async () => {
  setTimeLimit(120_000);
  let reached = 0;
  const other = await serve((req, res) => {
    reached++;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Other", "<h1>Other</h1>"));
  });
  const target = `${other.origin}/held`;
  const mailto = "mailto:hello@acme.example";
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(req.url.startsWith("/blank") ? page("Blank", '<div id="y"></div>') : page("Acme", '<h1 id="y">Acme</h1>')));
  const guard = await guardFor(`${origin}/`);
  let chrome = null;
  try {
    chrome = await launch({ guard });
    const tab = await openTab(chrome, DEVICES.desktop);
    try {
      // phase: "" until a try within the page is sent, "sent" until its
      // answer is read, then "answered". heard: the phase in which the tab read
      // the move's request to target ("request"), and heard the refusal of
      // each address the page moved to.
      let phase = "";
      let heard = {};
      tab.on("Network.requestWillBeSent", (p) => {
        if (p.type === "Document" && p.request && p.request.url === target && !("request" in heard)) heard.request = phase;
      });
      tab.on(BARRED, (b) => {
        if (b.main && !(b.url in heard)) heard[b.url] = phase;
      });
      const send = tab.send;
      tab.send = (method, params, timeoutMs, options = {}) => {
        if (method !== "Page.navigate" || !params.url.includes("#")) return send(method, params, timeoutMs, options);
        phase = "sent";
        return send(method, params, timeoutMs, { ...options, onAnswer: (a) => ((phase = "answered"), options.onAnswer && options.onAnswer(a)) });
      };
      // One round: the page at `at` begins to move on by `expression`, waited
      // on or not, the thread is held 200 ms, then the try for `${at}#y`.
      const round = async (at, expression, wait) => {
        assert.deepEqual(await navigate(tab, at), { url: at, status: 200 });
        phase = "";
        heard = {};
        const moving = tab.send("Runtime.evaluate", { expression, returnByValue: true }, 5_000);
        if (wait) await moving;
        const end = Date.now() + 200;
        while (Date.now() < end);
        const within = `${at}#y`;
        const got = await navigate(tab, within).catch((err) => ({ error: err.message }));
        phase = "";
        await moving;
        const { result } = await tab.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, 5_000);
        return { within, got, now: result.value, heard, stopped: tab.stopped };
      };
      // The move to target: a round counts when the tab read its request after
      // the send and before the answer, and heard its refusal.
      const rounds = [];
      let done = false;
      for (let i = 1; i <= 5 && !done; i++) {
        const r = await round(`${origin}/?r=${i}`, `location.href = ${JSON.stringify(target)}; 1`, true);
        rounds.push(JSON.stringify(r.heard));
        if (r.heard.request === "answered") continue;
        assert.deepEqual(r.got, { url: r.within, status: 200 }, `round ${i}, heard ${JSON.stringify(r.heard)}`);
        assert.equal(r.now, r.within, `round ${i}: the page is not at the fragment asked for`);
        done = r.heard.request === "sent" && target in r.heard;
      }
      assert.ok(done, `in no round did the tab read the move's request between the try's send and its answer and hear its refusal: ${rounds.join(", ")}`);
      assert.equal(reached, 0, "the other server was asked");
      // The move to mailto: of a page with nothing drawn, asked for and not
      // waited on: a round counts when the tab heard its refusal after the send
      // and before the answer.
      rounds.length = 0;
      done = false;
      for (let i = 1; i <= 5 && !done; i++) {
        const r = await round(`${origin}/blank?r=${i}`, `location.href = ${JSON.stringify(mailto)}; 1`, false);
        rounds.push(JSON.stringify(r.heard));
        if (r.heard[mailto] !== "sent") continue;
        assert.deepEqual(r.got, { url: r.within, status: 200 }, `mailto: round ${i}, heard ${JSON.stringify(r.heard)}`);
        assert.equal(r.stopped, null, `mailto: round ${i}: the tab was marked stopped`);
        assert.equal(r.now, r.within, `mailto: round ${i}: the page with nothing drawn is not at the fragment asked for`);
        done = true;
      }
      // On GitHub's Windows the browser told of it in none of them before the answer.
      assert.ok(done || process.platform === "win32", `in no round did the tab hear the refusal of the move to mailto: between the try's send and its answer: ${rounds.join(", ")}`);
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    if (chrome) await chrome.close();
    server.close();
    other.server.close();
  }
});

// A try within the page on pages that move by themselves as it is asked
// for: /p calls history.replaceState of its own address every ms, which
// Chrome 155 told as words that the page had moved within itself
// (historyApi), between the try's send and its answer too; /f has a frame
// that sets its own location.hash every ms; /q has a Navigation API
// navigate listener that moves the page to another server, an address the
// run refuses, as it is asked for #go; /r has both /p's script and /q's;
// /i has a navigate listener that takes the move to #go itself
// (intercept()), which Chrome 155 told as other. The loops of /p, /r and
// /f's frame run only for 300 ms from just before the try (noise()), so a
// busy machine's pages burn no time outside it. A try that ended at the first
// such word gave the address before the fragment, before the browser had
// said the page moved there, and on /q it ended the run with where the move
// led while on /r it took the page. The try ends at its own word only: /p
// and /f give the fragment, and navigate() asks for the tab's history, as
// it does once the try has ended, only after the browser has said the page
// moved there; /i gives it without waiting out the try's limit. On /q and
// /r the move is the page's own and refused, the tab not marked stopped:
// Chrome 155 then said no word for #go, the page stayed where it was and
// the try ended at its limit with the page as it stands, or, on /r on a
// busy machine, it took #go first and the try ended at its own word. The
// other server gets nothing.
test("a try within the page ends at its own word that the page moved within itself, not at a history API move the page makes meanwhile, and a move the page makes as it is asked for the fragment is the page's own, with such moves or without", { skip: noBrowser, timeout: 120_000 }, async () => {
  setTimeLimit(120_000);
  let reached = 0;
  const other = await serve((req, res) => {
    reached++;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Other", "<h1>Other</h1>"));
  });
  const gone = `${other.origin}/go`;
  const mover = `<script>navigation.addEventListener("navigate", (e) => { if (e.hashChange && new URL(e.destination.url).hash === "#go") location.href = ${JSON.stringify(gone)}; });</script>`;
  const loop = (move) => `window.noise = (ms) => { const t = setInterval(() => { ${move} }, 1); setTimeout(() => clearInterval(t), ms); };`;
  const noise = `<script>${loop('history.replaceState(history.state, "", location.href);')}</script>`;
  const taker = `<script>navigation.addEventListener("navigate", (e) => { if (new URL(e.destination.url).hash === "#go" && e.canIntercept) e.intercept({ handler: async () => {} }); });</script>`;
  const bodies = { "/p": noise, "/q": mover, "/r": mover + noise, "/f": '<iframe src="/frame"></iframe><script>window.noise = (ms) => frames[0].noise(ms);</script>', "/i": taker };
  const { server, origin } = await serve((req, res) => {
    const at = new URL(req.url, "http://x").pathname;
    if (at === "/frame") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Frame", `<p>Frame</p><script>${loop('location.hash = location.hash === "#a" ? "#b" : "#a";')}</script>`));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", `<h1 id="go">Acme</h1>${bodies[at] || ""}`));
  });
  const guard = await guardFor(`${origin}/`);
  let chrome = null;
  try {
    chrome = await launch({ guard });
    const tab = await openTab(chrome, DEVICES.desktop);
    // own: the browser said the page moved within itself to the address
    // asked while navigate() ran, in the main frame and not by the history
    // API; early: navigate() asked for the tab's history, as it does once
    // the try has ended, before that; barred: the refusals heard.
    let target = "";
    let own = false;
    let early = false;
    const barred = [];
    tab.on("Page.navigatedWithinDocument", (p) => {
      if (target && p.frameId === tab.targetId && p.url === target && p.navigationType !== "historyApi") own = true;
    });
    tab.on(BARRED, (b) => barred.push(b));
    const send = tab.send;
    tab.send = (method, params, timeoutMs, options) => {
      if (method === "Page.getNavigationHistory" && target && !own) early = true;
      return send(method, params, timeoutMs, options);
    };
    try {
      for (const at of ["/p", "/q", "/r", "/f", "/i", "/p", "/r", "/f", "/p", "/i"]) {
        const base = `${origin}${at}`;
        assert.deepEqual(await navigate(tab, base), { url: base, status: 200 }, at);
        await sleep(300);
        barred.length = 0;
        await tab.send("Runtime.evaluate", { expression: "window.noise ? (noise(300), 1) : 0", returnByValue: true }, 5_000);
        target = `${base}#go`;
        own = false;
        early = false;
        const started = Date.now();
        const got = await navigate(tab, target).catch((err) => ({ error: err.message }));
        const took = Date.now() - started;
        target = "";
        if (at === "/q" || at === "/r") {
          if (got.url === base) assert.ok(took >= 1_900, `${at}: the try ended after ${took} ms, before its limit, with no word that the page moved to #go`);
          else {
            assert.deepEqual(got, { url: `${base}#go`, status: 200 }, at);
            assert.ok(!early, `${at}: the try ended before the browser said the page had moved to #go`);
          }
          assert.equal(got.status, 200, `${at}: ${JSON.stringify(got)}`);
          assert.equal(tab.stopped, null, `${at}: the tab was marked stopped`);
          for (let i = 0; i < 100 && !barred.some((b) => b.url === gone && b.main); i++) await sleep(50);
          assert.ok(barred.some((b) => b.url === gone && b.main), `${at}: the page's move was not refused (${JSON.stringify(barred)})`);
        } else {
          // A try that ends at its own word took 12 to 47 ms here (a load of about
          // 20), so its bound under the 2 s limit holds on a machine forty times
          // slower.
          if (at === "/i") assert.ok(took < 1_900, `${at}: the try ended at its limit, after ${took} ms, not at its own word`);
          else assert.ok(!early, `${at}: the try ended before the browser said the page had moved to #go (${JSON.stringify(got)})`);
          assert.deepEqual(got, { url: `${base}#go`, status: 200 }, at);
        }
        const { result } = await tab.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, 5_000);
        assert.equal(result.value, got.url, `${at}: the page is not where it was taken`);
      }
      assert.equal(reached, 0, "the other server was asked");
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    if (chrome) await chrome.close();
    server.close();
    other.server.close();
  }
});

// Chrome 155 asks for an address whose path has a | as %7C, gives it back
// so, and tells a try within that page's own word at that address, where
// new URL() keeps the |. Compared as written, such a try never met its own
// word and ended at its 2 s limit, which never ends early: it ends at that
// word, at the address the browser gave for the page and the fragment.
test("a try within the page at an address with a | in its path, which the browser writes as %7C, ends at its own word", { skip: noBrowser, timeout: 60_000 }, async () => {
  setTimeLimit(120_000);
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", '<h1 id="go">Acme</h1>')));
  const guard = await guardFor(`${origin}/`);
  let chrome = null;
  try {
    chrome = await launch({ guard });
    const tab = await openTab(chrome, DEVICES.desktop);
    try {
      for (const at of ["/a|b", "/c|d|e"]) {
        const base = await navigate(tab, `${origin}${at}`);
        assert.equal(base.status, 200, at);
        const started = Date.now();
        const got = await navigate(tab, `${origin}${at}#go`);
        const took = Date.now() - started;
        assert.deepEqual(got, { url: `${base.url}#go`, status: 200 }, at);
        // A try that ends at its own word took 14 to 19 ms here (a load of about
        // 20), so its bound under the 2 s limit holds on a machine a hundred times
        // slower.
        assert.ok(took < 1_900, `${at}: the try ended after ${took} ms, at its limit and not at its own word`);
        const { result } = await tab.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, 5_000);
        assert.equal(result.value, got.url, `${at}: the page is not where it was taken`);
      }
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    if (chrome) await chrome.close();
    server.close();
  }
});

// A run given such an address took the page, and its notes said it had
// opened the address and landed on the one the browser gave back, as if
// the page had sent it elsewhere.
test("a run given an address with a | in its path takes that page with no note that it landed on another", { skip: noBrowser, timeout: 150_000 }, async () => {
  const { server, origin } = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Pipe | Acme", '<h1>Pipe page</h1><div style="height:1600px;background:rgb(0,170,0)"></div>')));
  const root = tempDir();
  try {
    const { manifest } = await takeShots(`${origin}/a|b`, { dir: path.join(root, "shots"), pages: 1, sizes: "desktop", timeLimit: 120_000 });
    assert.equal(manifest.pages.length, 1);
    const [taken] = manifest.pages;
    assert.equal(taken.heading, "Pipe page");
    assert.ok(!taken.notes.some((note) => /landed on|moved on/.test(note)), taken.notes.join("; "));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A second failure, of any kind, is the run's, with the message and the
// fields a first failure of that kind has, and there is no third try. Any
// other first failure, a page of the kit's own, and a first try the run's
// guard or proxy refused or that led to an address they refuse, end as
// before, with one Page.navigate.
test("a second failure ends with the words of a first one, and any other failure, a page of the kit's own, a download and a refusal end at once with one Page.navigate", { timeout: 60_000 }, async () => {
  setTimeLimit(300_000);
  const address = "https://acme.example/";
  const words = (errorText) => ({ message: `Could not open ${address}: ${errorText}.`, reason: errorText });
  const ended = async (tab) => {
    const { error } = await tab.outcome;
    assert.ok(error, "navigate() did not fail");
    return { message: error.message, ...(error.reason ? { reason: error.reason } : {}), ...(error.refused ? { refused: error.refused } : {}) };
  };
  // Twice, with one of the five again, with another error, and with no
  // answer in its time.
  for (const [second, said] of [
    ["net::ERR_CONNECTION_CLOSED", words("net::ERR_CONNECTION_CLOSED")],
    ["net::ERR_NETWORK_CHANGED", words("net::ERR_NETWORK_CHANGED")],
    ["net::ERR_CONNECTION_REFUSED", words("net::ERR_CONNECTION_REFUSED")],
    ["net::ERR_NAME_NOT_RESOLVED", words("net::ERR_NAME_NOT_RESOLVED")],
    [null, { message: `Could not open ${address}: no answer in 60 s. The site may be down or slow, or the machine too busy: try again.`, reason: "no answer in 60 s" }],
  ]) {
    const tab = navigating(address);
    await turn();
    await tab.answer("net::ERR_SOCKET_NOT_CONNECTED");
    tab.errorPage();
    await turn();
    await tab.answer(second, { timedOut: second === null });
    assert.deepEqual(await ended(tab), said, String(second));
    assert.deepEqual(tab.sent, ["Page.navigate", "Page.navigate"], String(second));
  }
  // Any other first failure.
  for (const errorText of ["net::ERR_NAME_NOT_RESOLVED", "net::ERR_CONNECTION_REFUSED", ...(process.platform === "darwin" ? [] : [RESET]), "net::ERR_EMPTY_RESPONSE", "net::ERR_ABORTED", "net::ERR_TIMED_OUT", "net::ERR_CERT_AUTHORITY_INVALID", "net::ERR_TUNNEL_CONNECTION_FAILED", "net::ERR_SSL_PROTOCOL_ERROR", "net::ERR_CONNECTION_FAILED"]) {
    const tab = navigating(address, { tries: 1 });
    await turn();
    await tab.answer(errorText);
    assert.deepEqual(await ended(tab), words(errorText), errorText);
    assert.deepEqual(tab.sent, ["Page.navigate"], errorText);
  }
  const silent = navigating(address, { tries: 1 });
  await turn();
  await silent.answer(null, { timedOut: true });
  assert.deepEqual(await ended(silent), { message: `Could not open ${address}: no answer in 60 s. The site may be down or slow, or the machine too busy: try again.`, reason: "no answer in 60 s" });
  assert.deepEqual(silent.sent, ["Page.navigate"]);
  // A page of the kit's own, whose tab did not crash, keeps the browser's
  // words, and a download is a download, whatever the error.
  const own = navigating("file:///tmp/frames.html", { own: true, tries: 1 });
  await turn();
  await own.answer("net::ERR_CONNECTION_CLOSED");
  assert.deepEqual(await ended(own), { message: "Could not open file:///tmp/frames.html: net::ERR_CONNECTION_CLOSED.", reason: "net::ERR_CONNECTION_CLOSED" });
  assert.deepEqual(own.sent, ["Page.navigate"]);
  const download = navigating(address, { tries: 1 });
  await turn();
  await download.answer("net::ERR_CONNECTION_CLOSED", { isDownload: true });
  assert.deepEqual(await ended(download), { message: `Could not open ${address}: it answers with a file to download instead of a page.`, refused: "a file to download instead of a page" });
  assert.deepEqual(download.sent, ["Page.navigate"]);
  // A first try that the guard refused as the browser reached it, here or
  // where it led, as the browser's own connection was closed: the refusal
  // names the try's own loader, as the guard's does (see BARRED).
  for (const [url, why, said] of [
    [address, "not on the public internet", { message: `Could not open ${address}: it is not on the public internet.`, refused: "not on the public internet" }],
    ["https://elsewhere.example/", "not on the public internet", { message: `Could not open ${address}: it leads to https://elsewhere.example/, which is not on the public internet.`, refused: "it leads to https://elsewhere.example/, which is not on the public internet" }],
    ["mailto:hello@acme.example", "an address of another kind, not a web page", { message: `Could not open ${address}: it leads to mailto:hello@acme.example, which is an address of another kind, not a web page.`, refused: "it leads to mailto:hello@acme.example, which is an address of another kind, not a web page" }],
  ]) {
    const tab = navigating(address, { tries: 1 });
    await turn();
    tab.emit(BARRED, { url, why, main: true, window: false, loader: "L1", ...(url.startsWith("mailto:") ? { stays: true } : {}) });
    await tab.answer("net::ERR_CONNECTION_CLOSED");
    assert.deepEqual(await ended(tab), said, url);
    assert.deepEqual(tab.sent, ["Page.navigate"], url);
  }
  // The refusal names the address as the browser writes it, a | of the path
  // as %7C, and it is the address asked all the same.
  const piped = navigating("https://acme.example/a|b", { tries: 1 });
  await turn();
  piped.emit(BARRED, { url: "https://acme.example/a%7Cb", why: "not on the public internet", main: true, window: false, loader: "L1" });
  await piped.answer("net::ERR_CONNECTION_CLOSED");
  assert.deepEqual(await ended(piped), { message: "Could not open https://acme.example/a|b: it is not on the public internet.", refused: "not on the public internet" }, "a | of the path written as %7C");
  assert.deepEqual(piped.sent, ["Page.navigate"], "a | of the path written as %7C");
});

// Through the run's proxy the browser hears of an https address it could
// not reach only that its tunnel failed, and of a plain http one the proxy
// would not pass on that the answer was empty: those are the proxy's own
// answers, said in the words of its records, and never asked for again.
test("the proxy's own answers, an empty one and a tunnel that failed, as refused or not reached, are not asked for again", { timeout: 30_000 }, async () => {
  setTimeLimit(300_000);
  const address = "https://acme.example/";
  for (const [errorText, proxy, said] of [
    ["net::ERR_EMPTY_RESPONSE", { refusalOf: () => "", ...unreachedBy([]) }, { message: `Could not open ${address}: net::ERR_EMPTY_RESPONSE.`, reason: "net::ERR_EMPTY_RESPONSE" }],
    ["net::ERR_TUNNEL_CONNECTION_FAILED", { refusalOf: () => "not on the public internet", ...unreachedBy([]) }, { message: `Could not open ${address}: it is not on the public internet.`, refused: "not on the public internet" }],
    ["net::ERR_TUNNEL_CONNECTION_FAILED", { refusalOf: () => "", ...unreachedBy([["acme.example:443", "ECONNREFUSED"]]) }, { message: `Could not open ${address}: net::ERR_CONNECTION_REFUSED.`, reason: "net::ERR_CONNECTION_REFUSED" }],
  ]) {
    const tab = navigating(address, { proxy, tries: 1 });
    await turn();
    tab.asked();
    await tab.answer(errorText);
    const { error } = await tab.outcome;
    assert.deepEqual({ message: error.message, ...(error.reason ? { reason: error.reason } : {}), ...(error.refused ? { refused: error.refused } : {}) }, said, errorText);
    assert.deepEqual(tab.sent, ["Page.navigate"], errorText);
  }
  // The address asked, refused, as the browser writes it in its request: a
  // | of the path as %7C. It is the address asked all the same.
  const piped = navigating("https://acme.example/a|b", { proxy: { refusalOf: () => "not on the public internet", ...unreachedBy([]) }, tries: 1 });
  await turn();
  piped.asked("L1", "https://acme.example/a%7Cb");
  await piped.answer("net::ERR_TUNNEL_CONNECTION_FAILED");
  const { error } = await piped.outcome;
  assert.deepEqual({ message: error.message, refused: error.refused }, { message: "Could not open https://acme.example/a|b: it is not on the public internet.", refused: "not on the public internet" }, "a | of the path written as %7C");
  assert.deepEqual(piped.sent, ["Page.navigate"], "a | of the path written as %7C");
});

// The second try is a try of its own: its time to answer and its wait for
// the page come from what the run has left as it is sent, and the wait for
// the first try's error page is within it too. On the test's own clock
// (node:test's mock timers), which no time moves but the test's ticks, so
// the second try's time is exactly what the run had left, and its wait for
// the error page exactly the quarter second that was left.
test("the second try's time to answer is what the run has left then, and the wait for the first try's error page is within it", { timeout: 30_000 }, async (t) => {
  const timeBefore = timeLeft();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.after(() => {
    t.mock.timers.reset();
    setTimeLimit(timeBefore);
  });
  const address = "https://acme.example/";
  setTimeLimit(300_000);
  const tab = navigating(address);
  await turn();
  // The first try took most of the run.
  setTimeLimit(40_000);
  await tab.answer("net::ERR_CERT_VERIFIER_CHANGED");
  tab.errorPage();
  await turn();
  assert.equal(tab.given.length, 2);
  assert.equal(tab.given[0], 60_000, "the first try's time");
  assert.equal(tab.given[1], 40_000, `${tab.given[1]} ms for the second try`);
  await tab.answer(null, { timedOut: true });
  const { error } = await tab.outcome;
  assert.match(error.message, /^Could not open https:\/\/acme\.example\/: no answer in 40 s\. The site may be down or slow, or the machine too busy: try again, or give the run more time with --timeout\.$/);
  // With a quarter of a second left, the error page is not waited for
  // longer than that.
  setTimeLimit(300_000);
  const late = navigating(address);
  await turn();
  setTimeLimit(250);
  const at = Date.now();
  await late.answer("net::ERR_CONNECTION_CLOSED");
  for (let i = 0; late.sent.length < 2 && i < 200; i++) {
    await turn();
    if (late.sent.length < 2) t.mock.timers.tick(10);
  }
  assert.ok(Date.now() - at <= 250, `the second try was sent ${Date.now() - at} ms after the first failed`);
  assert.deepEqual(late.sent, ["Page.navigate", "Page.navigate"]);
  await late.answer("net::ERR_CONNECTION_CLOSED");
  assert.equal((await late.outcome).error.message, `Could not open ${address}: net::ERR_CONNECTION_CLOSED.`);
  setTimeLimit(120_000);
});

// A wait that ran out in a time the run's own made shorter than it asks for
// says so in its error, cut, as a call's does (see waitOf() and call() in
// chrome.js): a window the browser did not open, the order that holds its
// pages to the run's addresses that it did not take in time, and a page that
// gave no answer. A run tells a window or a page left out for its time by
// that (see takeShots() in shots.js): told by the time left as it failed, one
// that failed for a reason of its own late in the run read as left out for
// time. The stand-in browser takes neither the order nor a window, as one
// whose time ran out, and the stand-in tab gives the page no answer.
test("a window that did not open, an order the browser did not take and a page that gave no answer say whether the run's time cut their wait", { timeout: 30_000 }, async () => {
  const browserOf = (order) => ({
    on() {},
    off() {},
    async send(method) {
      if (method === (order ? "Fetch.enable" : "Target.createTarget")) throw Object.assign(new Error(`${method} timed out`), { timedOut: true });
      if (method === "Target.createTarget") return { targetId: "T1" };
      if (method === "Target.attachToTarget") return { sessionId: "S1" };
      return {};
    },
    session() {
      return { on() {}, off() {}, send: async () => ({}), close() {}, closed: () => false, fail() {}, over: new Promise(() => {}) };
    },
  });
  try {
    for (const [left, cut] of [
      [600_000, false],
      [8_000, true],
    ]) {
      for (const order of [true, false]) {
        setTimeLimit(left);
        const chrome = { browser: browserOf(order), guard: order ? { refuses: async () => "" } : null, owners: new Map(), guarding: null, watch: async () => null, stalled: () => false, userAgent: "" };
        const failed = await openTab(chrome, DEVICES.desktop).then(
          () => assert.fail("a window opened"),
          (err) => err,
        );
        const what = `${order ? "the order" : "a window"} with ${left} ms left`;
        assert.match(failed.message, order ? /^The browser did not take the order / : /^The browser did not open a window in /, what);
        assert.equal(failed.cut, cut, `${what}: ${failed.message}`);
        assert.ok(failed.message.endsWith(cut ? "try again, or give the run more time with --timeout." : "try again."), `${what}: ${failed.message}`);
      }
      setTimeLimit(left);
      const silent = navigating("https://acme.example/", { tries: 1 });
      await turn();
      await silent.answer(null, { timedOut: true });
      const { error } = await silent.outcome;
      assert.equal(error.reason, cut ? "no answer in 8 s" : "no answer in 60 s");
      assert.equal(error.cut, cut, `a page with ${left} ms left: ${error.message}`);
      assert.deepEqual(silent.sent, ["Page.navigate"]);
    }
  } finally {
    setTimeLimit(120_000);
  }
});

// A style sheet lost while a page is read leaves its pictures without its
// styles, and the browser says nothing of it on the page: a change of the
// machine's address that cut a page's first try and then its style sheet
// gave a picture of the page without its styles and no note, where a run
// that did not ask again had stopped. A script lost so leaves them without
// what it draws, a font with the page's text in another font, and the data
// its script asks for (fetch() and XMLHttpRequest) without what the script
// draws from it. The watch of a page's own files keeps the style sheets,
// scripts, fonts and data that did not load in the browser's words, each
// once, the least address first, for the document shown now or for the
// documents a demo names by their numbers, those its video shows, and
// tells which document was shown at the time a frame was drawn;
// one that came with an error status, one the browser canceled, one the
// run's proxy did not pass on (the notes name it already), a frame's and
// another kind, as the page's icon, are not lost files of the page. Its
// pictures are kept apart, and only those lost with one of the five errors
// of a connection closed under them.
test("a page's own style sheets, scripts, fonts and data that did not load are kept with the browser's words, each once and the least address first, and none that came with an error status, was canceled, was refused by the proxy, is a frame's or is another kind, and its pictures apart, only those lost with one of the five, for the document shown or the documents a demo's video shows", async () => {
  const listeners = new Map();
  const tab = {
    targetId: "main",
    proxy: { refusalOf: (url) => (url.includes("refused.example") ? "not on the public internet" : "") },
    on(method, listener) {
      listeners.set(method, [...(listeners.get(method) || []), listener]);
    },
  };
  const tell = (method, params) => (listeners.get(method) || []).forEach((listener) => listener(params));
  const files = watchFiles(tab);
  const commit = (url) => tell("Page.frameNavigated", { frame: { id: "main", url, loaderId: url } });
  const failed = (requestId, url, errorText, { frameId = "main", type = "Stylesheet", canceled = false } = {}) => {
    tell("Network.requestWillBeSent", { requestId, frameId, type, request: { url } });
    tell("Network.loadingFailed", { requestId, errorText, canceled });
  };
  commit("https://acme.example/");
  failed("1", "https://acme.example/z.css", "net::ERR_CONNECTION_CLOSED");
  failed("2", "https://acme.example/a.css", "net::ERR_EMPTY_RESPONSE");
  tell("Network.requestWillBeSent", { requestId: "3", frameId: "main", type: "Stylesheet", request: { url: "https://acme.example/missing.css" } });
  tell("Network.responseReceived", { requestId: "3", response: { status: 404 } });
  tell("Network.loadingFinished", { requestId: "3" });
  failed("4", "https://acme.example/gone.css", "net::ERR_ABORTED", { canceled: true });
  failed("5", "https://refused.example/x.css", "net::ERR_TUNNEL_CONNECTION_FAILED");
  failed("6", "https://acme.example/frame.css", "net::ERR_CONNECTION_CLOSED", { frameId: "inner" });
  failed("7", "https://acme.example/p.png", "net::ERR_CONNECTION_ABORTED", { type: "Image" });
  failed("8", "https://acme.example/z.css", "net::ERR_CONNECTION_REFUSED");
  failed("10", "https://acme.example/app.js", "net::ERR_CONNECTION_CLOSED", { type: "Script" });
  failed("11", "https://acme.example/m.woff2", "net::ERR_SOCKET_NOT_CONNECTED", { type: "Font" });
  failed("12", "https://acme.example/data.json", "net::ERR_CONNECTION_CLOSED", { type: "Fetch" });
  failed("13", "https://acme.example/inner.js", "net::ERR_CONNECTION_CLOSED", { type: "Script", frameId: "inner" });
  // Answered 404 from another origin, which the browser tells as a failure
  // with the status apart, before it or after it; and answered 200 and then
  // cut, which is lost.
  tell("Network.requestWillBeSent", { requestId: "14", frameId: "main", type: "Stylesheet", request: { url: "https://cdn.example/gone.css" } });
  tell("Network.responseReceivedExtraInfo", { requestId: "14", statusCode: 404 });
  tell("Network.loadingFailed", { requestId: "14", errorText: "net::ERR_BLOCKED_BY_ORB", canceled: false });
  failed("15", "https://cdn.example/gone.woff2", "net::ERR_FAILED", { type: "Font" });
  tell("Network.responseReceivedExtraInfo", { requestId: "15", statusCode: 404 });
  tell("Network.requestWillBeSent", { requestId: "16", frameId: "main", type: "Script", request: { url: "https://acme.example/missing.js" } });
  tell("Network.responseReceived", { requestId: "16", response: { status: 500 } });
  tell("Network.loadingFailed", { requestId: "16", errorText: "net::ERR_CONNECTION_CLOSED", canceled: false });
  tell("Network.requestWillBeSent", { requestId: "17", frameId: "main", type: "Script", request: { url: "https://acme.example/cut.js" } });
  tell("Network.responseReceivedExtraInfo", { requestId: "17", statusCode: 200 });
  tell("Network.loadingFailed", { requestId: "17", errorText: "net::ERR_CONNECTION_CLOSED", canceled: false });
  // The data its script asks for, by fetch() and by XMLHttpRequest, in any
  // words, and not a frame's, one answered 404 or one the browser canceled.
  failed("18", "https://acme.example/xhr.json", "net::ERR_EMPTY_RESPONSE", { type: "XHR" });
  failed("19", "https://acme.example/inner.json", "net::ERR_CONNECTION_CLOSED", { type: "Fetch", frameId: "inner" });
  tell("Network.requestWillBeSent", { requestId: "20", frameId: "main", type: "Fetch", request: { url: "https://acme.example/missing.json" } });
  tell("Network.responseReceived", { requestId: "20", response: { status: 404 } });
  tell("Network.loadingFailed", { requestId: "20", errorText: "net::ERR_FAILED", canceled: false });
  failed("21", "https://acme.example/aborted.json", "net::ERR_ABORTED", { type: "Fetch", canceled: true });
  // Its pictures: one lost with one of the five, also answered 200 and then
  // cut, but not one lost in other words, a frame's, one the browser
  // canceled, one the proxy refused, one answered 404 before or after its
  // failure, nor its icon.
  failed("22", "https://acme.example/q.png", "net::ERR_CONNECTION_REFUSED", { type: "Image" });
  failed("23", "https://acme.example/inner.png", "net::ERR_CONNECTION_CLOSED", { type: "Image", frameId: "inner" });
  failed("24", "https://acme.example/gone.png", "net::ERR_ABORTED", { type: "Image", canceled: true });
  failed("25", "https://refused.example/r.png", "net::ERR_CONNECTION_CLOSED", { type: "Image" });
  tell("Network.requestWillBeSent", { requestId: "26", frameId: "main", type: "Image", request: { url: "https://acme.example/cut.png" } });
  tell("Network.responseReceivedExtraInfo", { requestId: "26", statusCode: 200 });
  tell("Network.loadingFailed", { requestId: "26", errorText: "net::ERR_CERT_VERIFIER_CHANGED", canceled: false });
  tell("Network.requestWillBeSent", { requestId: "27", frameId: "main", type: "Image", request: { url: "https://acme.example/missing.png" } });
  tell("Network.responseReceivedExtraInfo", { requestId: "27", statusCode: 404 });
  tell("Network.loadingFailed", { requestId: "27", errorText: "net::ERR_CONNECTION_CLOSED", canceled: false });
  failed("28", "https://acme.example/favicon.ico", "net::ERR_CONNECTION_CLOSED", { type: "Other" });
  failed("30", "https://acme.example/late404.png", "net::ERR_CONNECTION_CLOSED", { type: "Image" });
  tell("Network.responseReceivedExtraInfo", { requestId: "30", statusCode: 404 });
  assert.deepEqual(files.lost(), [
    { url: "https://acme.example/a.css", kind: "style sheet", error: "net::ERR_EMPTY_RESPONSE", page: "https://acme.example/" },
    { url: "https://acme.example/app.js", kind: "script", error: "net::ERR_CONNECTION_CLOSED", page: "https://acme.example/" },
    { url: "https://acme.example/cut.js", kind: "script", error: "net::ERR_CONNECTION_CLOSED", page: "https://acme.example/" },
    { url: "https://acme.example/data.json", kind: "data", error: "net::ERR_CONNECTION_CLOSED", page: "https://acme.example/" },
    { url: "https://acme.example/m.woff2", kind: "font", error: "net::ERR_SOCKET_NOT_CONNECTED", page: "https://acme.example/" },
    { url: "https://acme.example/xhr.json", kind: "data", error: "net::ERR_EMPTY_RESPONSE", page: "https://acme.example/" },
    { url: "https://acme.example/z.css", kind: "style sheet", error: "net::ERR_CONNECTION_CLOSED", page: "https://acme.example/" },
  ]);
  assert.deepEqual(files.pictures(), [
    { url: "https://acme.example/cut.png", kind: "picture", error: "net::ERR_CERT_VERIFIER_CHANGED", page: "https://acme.example/" },
    { url: "https://acme.example/p.png", kind: "picture", error: "net::ERR_CONNECTION_ABORTED", page: "https://acme.example/" },
  ]);
  // The next document has its own. A demo asks for those of the documents
  // its video shows, by their numbers, from 1 as they came, and for the
  // number of the document shown when a frame was drawn: each from when the
  // tab heard it come, 0 before the first. Each document comes in a
  // millisecond after the time read in the one before: a timer of node can
  // end early by Date.now(), as it counts from the time its loop last read.
  const later = async (t) => {
    while (Date.now() <= t) await sleep(1);
  };
  const drawn = Date.now();
  await later(drawn);
  commit("https://acme.example/next");
  assert.deepEqual(files.lost(), []);
  assert.deepEqual(files.pictures(), []);
  failed("9", "https://acme.example/b.css", "net::ERR_NETWORK_CHANGED");
  failed("29", "https://acme.example/b.png", "net::ERR_NETWORK_CHANGED", { type: "Image" });
  assert.deepEqual(files.lost(), [{ url: "https://acme.example/b.css", kind: "style sheet", error: "net::ERR_NETWORK_CHANGED", page: "https://acme.example/next" }]);
  assert.deepEqual(files.pictures(), [{ url: "https://acme.example/b.png", kind: "picture", error: "net::ERR_NETWORK_CHANGED", page: "https://acme.example/next" }]);
  assert.deepEqual([files.docAt(0), files.docAt(drawn), files.docAt(Date.now())], [0, 1, 2]);
  assert.deepEqual(files.lost(new Set([1, 2])).map((one) => one.url), ["https://acme.example/a.css", "https://acme.example/app.js", "https://acme.example/b.css", "https://acme.example/cut.js", "https://acme.example/data.json", "https://acme.example/m.woff2", "https://acme.example/xhr.json", "https://acme.example/z.css"]);
  assert.deepEqual(files.pictures(new Set([1, 2])).map((one) => one.url), ["https://acme.example/b.png", "https://acme.example/cut.png", "https://acme.example/p.png"]);
  assert.deepEqual(files.lost(new Set([2])), files.lost());
  assert.deepEqual(files.pictures(new Set([1])).map((one) => one.url), ["https://acme.example/cut.png", "https://acme.example/p.png"]);
  assert.deepEqual([files.lost(new Set()), files.pictures(new Set([3]))], [[], []]);
  // Each of nine documents, by a time it was shown.
  const shownAt = [drawn, Date.now()];
  for (let n = 3; n <= 9; n++) {
    await later(shownAt[shownAt.length - 1]);
    commit(`https://acme.example/${n}`);
    shownAt.push(Date.now());
  }
  assert.deepEqual(shownAt.map((t) => files.docAt(t)), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(files.docAt(Infinity), 9);
  // The first document brought back by the back/forward cache, known by
  // its loader, is the first again, with the files it lost; a document that
  // shares a loader with one before it but was not brought back is a new
  // one.
  await later(shownAt[8]);
  tell("Page.frameNavigated", { type: "BackForwardCacheRestore", frame: { id: "main", url: "https://acme.example/", loaderId: "https://acme.example/" } });
  const back = Date.now();
  assert.deepEqual([files.docAt(shownAt[8]), files.docAt(back), files.lost().length], [9, 1, 7]);
  assert.deepEqual(files.lost(), files.lost(new Set([1])));
  await later(back);
  commit("https://acme.example/next");
  assert.deepEqual([files.docAt(back), files.docAt(Date.now()), files.lost()], [1, 10, []]);
});

// What the watch of a page's own files costs grows with the files a page
// loses, not with their square (ECOST-1, kit-lessons 5.2): each failure and
// each answer of 400 or more is one look in a map, a few in a list of at
// most KEPT_FILES and a few steps in a heap of the others. Round 44 looked
// through every file a page had lost at each failure, and through both its
// lists at each answer of 400 or more of any request of the tab: 40,000
// lost files and then 40,000 answers of 404 took 24.6 s, and a real page
// that lost 40,000 cost the kit 11.4 s of its thread where 0.1.4 took
// 3.0 s. Counted here as the thread's time for four times the files against
// once, the least of three tries each, and by what the watch gives: the
// least KEPT_FILES addresses, the rest counted. The looks in its lists are
// loops no count a test can read stands for, and a slower machine makes
// both times longer alike: 129 to 145 ms and 359 to 416 ms here, 2.7 to 2.9
// times as long (three runs at a load of about 20), where the square of the
// files gives 16.
test("what the watch of a page's own files costs grows with the files it loses, not with their square, and it gives the least of them and counts the rest", { timeout: 300_000 }, () => {
  const cost = (n) => {
    const { tab, tell } = filesTab();
    const files = watchFiles(tab);
    tell("Page.frameNavigated", { frame: { id: "main", url: "https://acme.example/", loaderId: "L" } });
    const started = process.cpuUsage();
    // Data the page asks for that fails at once, as Chrome fails what is
    // past its limit, each at an address of its own, from the greatest.
    for (let i = n - 1; i >= 0; i--) {
      tell("Network.requestWillBeSent", { requestId: `f${i}`, frameId: "main", type: "Fetch", request: { url: `https://acme.example/api?t=${String(i).padStart(6, "0")}` } });
      tell("Network.loadingFailed", { requestId: `f${i}`, errorText: "net::ERR_INSUFFICIENT_RESOURCES", canceled: false });
    }
    // Then as many answers of 404 to its pictures, and one late to every
    // other failed request, which takes that file out of its list.
    for (let i = 0; i < n; i++) {
      tell("Network.requestWillBeSent", { requestId: `s${i}`, frameId: "main", type: "Image", request: { url: `https://acme.example/${i}.png` } });
      tell("Network.responseReceivedExtraInfo", { requestId: `s${i}`, statusCode: 404 });
      tell("Network.responseReceived", { requestId: `s${i}`, response: { status: 404 } });
      if (i % 2) tell("Network.responseReceivedExtraInfo", { requestId: `f${i}`, statusCode: 404 });
    }
    const used = process.cpuUsage(started);
    const lost = files.lost();
    // Those with an odd number went with their late 404, the least ones and
    // those counted past the KEPT_FILES least alike (W45-2), each of the
    // least followed by the least of those counted (W46-2): the KEPT_FILES
    // least even ones are named, and the other even ones counted.
    assert.deepEqual(lost.map((one) => one.url), Array.from({ length: KEPT_FILES }, (_, k) => `https://acme.example/api?t=${String(2 * k).padStart(6, "0")}`));
    assert.equal(lost.more, n / 2 - KEPT_FILES);
    assert.equal(lost.over, false);
    assert.deepEqual(files.pictures(), []);
    return (used.user + used.system) / 1000;
  };
  const least = (n) => Math.min(cost(n), cost(n), cost(n));
  const once = least(10_000);
  const four = least(40_000);
  assert.ok(four / once < 8, `10,000 files took ${once.toFixed(0)} ms of the thread and 40,000 took ${four.toFixed(0)} ms, ${(four / once).toFixed(1)} times as long`);
});

// An answer of 400 or more, 400 itself among them, is what every visitor
// gets, so a file the site answered so is not lost, also where the browser
// told of its failure first and of its status after, in
// Network.responseReceivedExtraInfo (see watchFiles()): the status takes
// the file out of its list, one of the least KEPT_FILES that lost() or
// pictures() gives or one counted past them alike, as one counted from the
// start or one a lesser address pushed out of the least, and in each of a
// document's three lists. Round 45 took out the least alone: a page whose
// 25 scripts of another origin, answered 404 with a page, failed as
// net::ERR_BLOCKED_BY_ORB before their statuses came got "5 more of its
// style sheets, scripts, fonts and data did not load", with no file named
// before it, and 60 such scripts "40 more" (W45-2).
test("an answer of 400 or more that comes after a file failed takes it out of those the watch counts past the least it gives, as out of the least", () => {
  const watch = () => {
    const { tab, tell } = filesTab();
    const files = watchFiles(tab);
    tell("Page.frameNavigated", { frame: { id: "main", url: "http://127.0.0.1:4000/", loaderId: "L" } });
    const failed = (requestId, url, errorText = "net::ERR_BLOCKED_BY_ORB", type = "Script") => {
      tell("Network.requestWillBeSent", { requestId, frameId: "main", type, request: { url } });
      tell("Network.loadingFailed", { requestId, errorText, canceled: false });
    };
    const status = (requestId, statusCode = 404) => tell("Network.responseReceivedExtraInfo", { requestId, statusCode });
    return { tab, tell, files, failed, status };
  };
  const script = (name) => `http://localhost:4000/${name}.js`;
  const numbered = (i) => script(`s${String(i).padStart(2, "0")}`);
  for (const n of [25, 60]) {
    const { tab, files, failed, status } = watch();
    for (let i = 0; i < n; i++) failed(`r${i}`, numbered(i));
    assert.deepEqual([files.lost().length, files.lost().more], [KEPT_FILES, n - KEPT_FILES], `${n} scripts before their statuses`);
    for (let i = 0; i < n; i++) status(`r${i}`);
    const lost = lostFiles(tab, files.lost());
    assert.deepEqual([lost.length, lost.more, lost.over], [0, 0, false], `${n} scripts`);
    assert.deepEqual(fileNotes(lost), [], `${n} scripts`);
    assert.deepEqual(refusalNotes({ lost }), [], `${n} scripts in a demo`);
  }
  // One pushed out of the least by the lesser addresses that came after it,
  // and one counted from the start, as its address is greater than theirs.
  const { tab, tell, files, failed, status } = watch();
  failed("y", script("y"));
  for (let i = 0; i < KEPT_FILES; i++) failed(`r${i}`, numbered(i));
  failed("z", script("z"));
  assert.deepEqual([files.lost().length, files.lost().more], [KEPT_FILES, 2]);
  // A status under 400 takes nothing out.
  status("z", 304);
  assert.equal(files.lost().more, 2);
  status("z", 410);
  assert.equal(files.lost().more, 1);
  tell("Network.responseReceived", { requestId: "y", response: { status: 403 } });
  assert.deepEqual([files.lost().map((one) => one.url), files.lost().more], [Array.from({ length: KEPT_FILES }, (_, i) => numbered(i)), 0]);
  assert.equal(fileNotes(lostFiles(tab, files.lost())).at(-1), `${KEPT_FILES - 3} more of its style sheets, scripts, fonts and data did not load`);
  // A second status of it takes nothing more out, and the same file lost
  // again in that document counts again, as its digest went with it.
  status("z");
  assert.equal(files.lost().more, 0);
  failed("z2", script("z"));
  assert.equal(files.lost().more, 1);
  // A status of 400 after the failure takes the file out as one of 404
  // does: 400 is one of 400 or more.
  const edge = watch();
  edge.failed("e", script("e"));
  edge.status("e", 400);
  assert.deepEqual([edge.files.lost().length, edge.files.lost().more], [0, 0]);
  // The same in the list of a document's files lost with one of the five
  // errors, and in its pictures'.
  const cut = watch();
  for (let i = 0; i <= KEPT_FILES; i++) {
    cut.failed(`c${i}`, `https://acme.example/${String(i).padStart(2, "0")}.css`, "net::ERR_CONNECTION_CLOSED", "Stylesheet");
    cut.failed(`p${i}`, `https://acme.example/${String(i).padStart(2, "0")}.png`, "net::ERR_CONNECTION_CLOSED", "Image");
  }
  assert.deepEqual([cut.files.lost().more, cut.files.pictures().more], [1, 1]);
  cut.status(`c${KEPT_FILES}`, 500);
  cut.status(`p${KEPT_FILES}`);
  assert.deepEqual([cut.files.lost().length, cut.files.lost().more, cut.files.pictures().length, cut.files.pictures().more], [KEPT_FILES, 0, KEPT_FILES, 0]);
});

// Where an answer of 400 or more after a file's failure takes one of the
// least KEPT_FILES files of a list out (see watchFiles()), the least of
// those counted past them takes its place, as the watch keeps a record of
// each. Round 46 kept no record of those counted: a page that lost 21 style
// sheets with one of the five errors, the 20 least then told 404, held no
// file of the five, so the screenshots, a tour and a demo took it with the
// note "1 more of its style sheets, scripts, fonts and data did not load"
// (W46-1); a page whose 20 least scripts went so had none of its 5 other
// lost scripts named, and a file lost after such a status was named before
// lesser ones that were only counted (W46-2). Then a model of the lists,
// the least of the files still lost named and the others counted, against
// the watch through failures and answers in a mixed order.
test("an answer of 400 or more after a file failed lets the least of the files the watch counts take its place, so a page whose least files of the five went so is still stopped and the notes name the least files still lost", async () => {
  const watch = () => {
    const { tab, tell } = filesTab();
    tab.send = () => Promise.resolve({});
    const files = watchFiles(tab);
    tell("Page.frameNavigated", { frame: { id: "main", url: "https://acme.example/", loaderId: "L" } });
    const failed = (requestId, url, errorText, type) => {
      tell("Network.requestWillBeSent", { requestId, frameId: "main", type, request: { url } });
      tell("Network.loadingFailed", { requestId, errorText, canceled: false });
    };
    const late = (requestId, statusCode = 404) => tell("Network.responseReceivedExtraInfo", { requestId, statusCode });
    return { tab, tell, files, failed, late };
  };
  const numbered = (i, type) => `https://acme.example/${String(i).padStart(2, "0")}.${type}`;
  // 21 style sheets lost with one of the five errors, the 20 least told 404
  // after: the 21st is the file of the five that stops the page, in the
  // screenshots and a tour (visit() in shots.js, readWhole() in tour.js),
  // and in a demo (finish() in record.js); the same with 21 pictures, the
  // 21st named in the notes.
  const cut = watch();
  for (let i = 0; i <= KEPT_FILES; i++) {
    cut.failed(`c${i}`, numbered(i, "css"), "net::ERR_CONNECTION_CLOSED", "Stylesheet");
    cut.failed(`p${i}`, numbered(i, "png"), "net::ERR_CONNECTION_CLOSED", "Image");
  }
  for (let i = 0; i < KEPT_FILES; i++) {
    cut.late(`c${i}`);
    cut.late(`p${i}`);
  }
  const left = cut.files.lost();
  assert.deepEqual([left.map((one) => one.url), left.more], [[numbered(KEPT_FILES, "css")], 0]);
  assert.equal((left.find((one) => CLOSED_UNDER.has(one.error)) || {}).url, numbered(KEPT_FILES, "css"));
  const pictures = cut.files.pictures();
  assert.deepEqual(pictureNotes(pictures), [`it lost its picture ${numbered(KEPT_FILES, "png")} while it was taken (net::ERR_CONNECTION_CLOSED): its screenshots may show it missing; run again to have it`]);
  const root = tempDir();
  try {
    const recorder = new Recorder({}, { dir: root, base: "https://acme.example/" });
    recorder.tab = cut.tab;
    recorder.files = cut.files;
    recorder.keep({ data: "" }, 0);
    await assert.rejects(recorder.finish(), { message: `https://acme.example/ lost its style sheet ${numbered(KEPT_FILES, "css")} while it was recorded (net::ERR_CONNECTION_CLOSED), so no demo was recorded: recorded without it, the video would show the page without its styles. Try again, or check the page in a normal browser.` });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  // 20 scripts of another origin at the least addresses blocked as
  // net::ERR_BLOCKED_BY_ORB and each told 404 after, and 5 at greater ones
  // that failed with no status: the notes name three of the 5 and count 2,
  // a demo's notes name all 5.
  const script = (name) => `https://cdn.example/${name}.js`;
  const other = watch();
  for (let i = 0; i < KEPT_FILES; i++) other.failed(`o${i}`, script(`a${String(i).padStart(2, "0")}`), "net::ERR_BLOCKED_BY_ORB", "Script");
  for (let i = 0; i < 5; i++) other.failed(`z${i}`, script(`z${i}`), "net::ERR_FAILED", "Script");
  for (let i = 0; i < KEPT_FILES; i++) other.late(`o${i}`);
  const five = lostFiles(other.tab, other.files.lost());
  assert.deepEqual([five.map((one) => one.url), five.more], [[0, 1, 2, 3, 4].map((i) => script(`z${i}`)), 0]);
  assert.deepEqual(fileNotes(five), [
    ...[0, 1, 2].map((i) => `its script ${script(`z${i}`)} did not load (net::ERR_FAILED): its pictures may lack what that script does`),
    "2 more of its style sheets, scripts, fonts and data did not load",
  ]);
  assert.deepEqual(refusalNotes({ lost: five }).map((note) => note.split(" ")[2]), [0, 1, 2, 3, 4].map((i) => script(`z${i}`)));
  // 25 scripts, the 19 least blocked and told 404 after, then one more lost
  // at a greater address than all: the least of those still lost are named.
  const order = watch();
  for (let i = 0; i < 25; i++) order.failed(`a${i}`, script(`a${String(i).padStart(2, "0")}`), i < 19 ? "net::ERR_BLOCKED_BY_ORB" : "net::ERR_FAILED", "Script");
  for (let i = 0; i < 19; i++) order.late(`a${i}`);
  order.failed("b", script("b"), "net::ERR_FAILED", "Script");
  const seven = lostFiles(order.tab, order.files.lost());
  assert.deepEqual([seven.map((one) => one.url), seven.more], [[...[19, 20, 21, 22, 23, 24].map((i) => script(`a${i}`)), script("b")], 0]);
  assert.equal(fileNotes(seven).at(-1), "4 more of its style sheets, scripts, fonts and data did not load");
  // Those counted past the least are in a heap (see heapAdd() in page.js):
  // one taken out of its middle is followed there by a lesser one, which
  // must still come up before the others. Here the least 20, then 21, 30,
  // 22, 31, 32, 25 and 24 counted, 31 told 404 after, then the three least
  // told so: 21, 22 and 24 take their places.
  const heap = watch();
  const data = (i) => `https://acme.example/data/${String(i).padStart(2, "0")}`;
  for (const i of [...Array(KEPT_FILES).keys(), 21, 30, 22, 31, 32, 25, 24]) heap.failed(`d${i}`, data(i), "net::ERR_FAILED", "Fetch");
  for (const i of [31, 0, 1, 2]) heap.late(`d${i}`);
  assert.deepEqual([heap.files.lost().map((one) => one.url), heap.files.lost().more], [[...Array(KEPT_FILES).keys()].slice(3).concat([21, 22, 24]).map(data), 3]);
  // One that goes down the heap to a place whose only child is lesser must
  // still go below it. Here the least 20, then 21, 22 and 23 counted in that
  // order, then 00 and 01 told 404 after: as 21 takes 00's place, 23 comes
  // to the top of the heap with 22, which is less, as its only child, so 22
  // takes 01's place and 23 is counted. A heap that stopped at a record with
  // a left child alone left 23 above 22: 21 and 23 were named and 22 counted
  // (W47-1).
  const alone = watch();
  for (const i of [...Array(KEPT_FILES).keys(), 21, 22, 23]) alone.failed(`d${i}`, data(i), "net::ERR_FAILED", "Fetch");
  for (const i of [0, 1]) alone.late(`d${i}`);
  assert.deepEqual([alone.files.lost().map((one) => one.url), alone.files.lost().more], [[...Array(KEPT_FILES).keys()].slice(2).concat([21, 22]).map(data), 1]);
  // The model: files lost at random among 300 addresses in each of two
  // documents, in the three lists, a file lost twice in one document held
  // once, and answers of 404 and of 304 to random requests that failed; at
  // each check, of each list of the document shown, the KEPT_FILES least
  // addresses of the files still lost are named and the others counted.
  // Then every file still lost is told 404, the least address first, as a
  // site that answers the least so (W46-1): each takes the least counted of
  // its list up while there are any, through heaps of every size down to
  // none, and both documents are checked after each. With the steps alone,
  // a watch whose heap stops at a record with a left child alone gave what
  // the model gives, checked after each step and over 10,000 steps (W47-1).
  let seed = 46;
  const random = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  const model = watch();
  const live = new Map();
  const byId = new Map();
  const ids = [];
  let doc = 1;
  const expected = (names, docs) => {
    const named = [];
    let more = 0;
    for (const name of names) {
      for (const d of docs) {
        const mine = [...live.values()].filter((one) => one.list === name && one.doc === d).map((one) => one.url).sort();
        named.push(...mine.slice(0, KEPT_FILES));
        more += Math.max(0, mine.length - KEPT_FILES);
      }
    }
    return [named.sort(), more];
  };
  const check = (step) => {
    for (const [names, got] of [[["cut", "other"], model.files.lost()], [["pictures"], model.files.pictures()]]) {
      assert.deepEqual([got.map((one) => one.url), got.more], expected(names, new Set([doc])), `step ${step}, ${names.join(" and ")}`);
    }
  };
  for (let step = 0; step < 2_400; step++) {
    if (step === 1_200) {
      model.tell("Page.frameNavigated", { frame: { id: "main", url: "https://acme.example/next", loaderId: "N" } });
      doc = 2;
    }
    if (ids.length && random(100) < 40) {
      const requestId = ids[random(ids.length)];
      const status = random(100) < 80 ? 404 : 304;
      model.late(requestId, status);
      if (status >= 400 && byId.has(requestId)) {
        live.delete(byId.get(requestId));
        byId.delete(requestId);
      }
    } else {
      const requestId = `m${step}`;
      const picture = random(100) < 25;
      const closed = picture || random(100) < 30;
      const url = `https://acme.example/${picture ? "img" : "file"}/${String(random(300)).padStart(3, "0")}`;
      model.failed(requestId, url, closed ? (random(2) ? "net::ERR_CONNECTION_CLOSED" : "net::ERR_NETWORK_CHANGED") : "net::ERR_FAILED", picture ? "Image" : "Fetch");
      ids.push(requestId);
      const key = `${doc} ${picture ? "pictures" : "files"} ${url}`;
      if (!live.has(key)) {
        live.set(key, { doc, url, list: picture ? "pictures" : closed ? "cut" : "other" });
        byId.set(requestId, key);
      }
    }
    if (step % 25 === 24) check(step);
  }
  const both = new Set([1, 2]);
  assert.deepEqual([model.files.lost(both).map((one) => one.url), model.files.lost(both).more], expected(["cut", "other"], both));
  assert.deepEqual([model.files.pictures(both).map((one) => one.url), model.files.pictures(both).more], expected(["pictures"], both));
  assert.ok([...live.values()].filter((one) => one.doc === 2).length > 3 * KEPT_FILES, `the model's second document lost ${[...live.values()].filter((one) => one.doc === 2).length} files`);
  // The drain: byId holds the request of each file still lost.
  assert.equal(byId.size, live.size);
  const drain = [...byId].map(([requestId, key]) => [requestId, key, live.get(key).url]).sort((a, b) => (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0));
  drain.forEach(([requestId, key], n) => {
    model.late(requestId);
    live.delete(key);
    for (const [names, got] of [[["cut", "other"], model.files.lost(both)], [["pictures"], model.files.pictures(both)]]) {
      assert.deepEqual([got.map((one) => one.url), got.more], expected(names, both), `${n + 1} of ${drain.length} told 404, ${names.join(" and ")}`);
    }
  });
  assert.deepEqual([model.files.lost(both).length, model.files.lost(both).more, model.files.pictures(both).length, model.files.pictures(both).more], [0, 0, 0, 0]);
});

// What the watch keeps of a lost file is bounded (ECOST-2, kit-lessons 5.22):
// a record of each, up to SEEN_FILES a tab, with a copy of the first
// FILE_URL_KEPT characters of its address, as V8's part of a string keeps
// the whole string, and a digest to know it by; lost() and pictures() give
// the least KEPT_FILES of each list and count the others. Round 44 kept
// each lost file's whole address until the tab closed: 3,000 lost requests
// of 100,000 characters kept 294 MB until the run ended. Here 2,000 of them
// keep less than 20 MB once collected. What a note takes of the whole
// address is taken as the request is sent (see the test below): a host on
// which the kit opens nothing, and the host and port of a failed tunnel,
// which the first 200 characters of the address do not hold here. Past
// SEEN_FILES files a tab counts no more, and its notes say "at least"; a
// document's first file lost with one of the five errors is kept all the
// same, and stops the page. A file the site answers with a status of 400
// or more after its failure is no longer among the files the tab knows, so
// a tab that knew SEEN_FILES counts one lost after it. The notes name the
// least three, or five for a demo, and count the rest, those past the
// least that lost() gives included.
test("the watch keeps a bounded part of each lost file's address, takes what its note needs of a long address as the request is sent, and counts what it does not name", { timeout: 120_000 }, () => {
  const v8 = require("node:v8");
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc");
  assert.deepEqual([KEPT_FILES, FILE_URL_KEPT, SEEN_FILES], [20, 200, 100_000]);
  const { tab, tell } = filesTab();
  const failed = (requestId, url, errorText, type = "Fetch") => {
    tell("Network.requestWillBeSent", { requestId, frameId: "main", type, request: { url } });
    tell("Network.loadingFailed", { requestId, errorText, canceled: false });
  };
  gc();
  const before = process.memoryUsage().heapUsed;
  const files = watchFiles(tab);
  const page = `https://acme.example/?${"p".repeat(100_000)}`;
  tell("Page.frameNavigated", { frame: { id: "main", url: JSON.parse(JSON.stringify(page)), loaderId: "L" } });
  const pad = "a".repeat(100_000);
  // Each address a string of its own, as each message of the browser is.
  for (let i = 0; i < 2_000; i++) failed(`f${i}`, JSON.parse(JSON.stringify(`https://acme.example/${String(i).padStart(4, "0")}?${pad}`)), "net::ERR_EMPTY_RESPONSE");
  gc();
  const kept = (process.memoryUsage().heapUsed - before) / 1048576;
  const lost = files.lost();
  assert.ok(kept < 20, `the watch kept ${kept.toFixed(1)} MB`);
  assert.equal(lost.length, KEPT_FILES);
  assert.equal(lost.more, 2_000 - KEPT_FILES);
  assert.ok(lost.every((one, i) => one.url === `https://acme.example/${String(i).padStart(4, "0")}?${pad}`.slice(0, FILE_URL_KEPT) && one.page === page.slice(0, FILE_URL_KEPT)));
  // The notes: three named and 1,997 more; a demo's five and 1,995 more.
  assert.equal(fileNotes(lostFiles(tab, lost)).at(-1), "1997 more of its style sheets, scripts, fonts and data did not load");
  assert.equal(refusalNotes({ lost: lostFiles(tab, lost) }).at(-1), "1995 more of the pages' style sheets, scripts, fonts and data did not load.");
  // A file lost with one of the five errors after those 2,000 is in a list
  // of its own, among the least that lost() gives, and is the one that
  // stops the page.
  failed("cut", `https://acme.example/z.css?${pad}`, "net::ERR_CONNECTION_CLOSED", "Stylesheet");
  const cut = files.lost().find((one) => one.error === "net::ERR_CONNECTION_CLOSED");
  assert.equal(cut && cut.url, `https://acme.example/z.css?${pad}`.slice(0, FILE_URL_KEPT));
  // Each of the three lists of another document, the files it lost with one
  // of the five errors, its other files and its pictures, full of addresses
  // of 1,000,000 characters: a part cut from each address that kept the
  // whole one would hold 60 MB.
  tell("Page.frameNavigated", { frame: { id: "main", url: "https://acme.example/second", loaderId: "S" } });
  const big = "b".repeat(1_000_000);
  for (let i = 0; i < 40; i++) {
    for (const [name, errorText, type] of [["o", "net::ERR_EMPTY_RESPONSE", "Fetch"], ["c", "net::ERR_CONNECTION_CLOSED", "Stylesheet"], ["p", "net::ERR_CONNECTION_CLOSED", "Image"]]) {
      failed(`${name}${i}`, JSON.parse(JSON.stringify(`https://acme.example/${name}${String(i).padStart(2, "0")}?${big}`)), errorText, type);
    }
  }
  gc();
  const both = (process.memoryUsage().heapUsed - before) / 1048576;
  assert.ok(both < 20, `the watch kept ${both.toFixed(1)} MB with the second document`);
  assert.deepEqual([files.lost().length, files.lost().more, files.pictures().length, files.pictures().more], [2 * KEPT_FILES, 80 - 2 * KEPT_FILES, KEPT_FILES, 40 - KEPT_FILES]);
  assert.ok([...files.lost(), ...files.pictures()].every((one) => one.url.length === FILE_URL_KEPT));
  // What the note takes of the whole address, as it was sent: the host and
  // port of a tunnel that failed (the proxy's words for it), and the host
  // the kit opens nothing on, past the first 200 characters.
  const long = `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.example`;
  const proxied = filesTab({ refusalOf: () => "", ...unreachedBy([[`${long}:8443`, "ECONNREFUSED"]]) });
  const tunnels = watchFiles(proxied.tab);
  proxied.tell("Page.frameNavigated", { frame: { id: "main", url: "https://acme.example/", loaderId: "L" } });
  for (const [requestId, url, errorText] of [
    ["t", `https://${long}:8443/s.css`, "net::ERR_TUNNEL_CONNECTION_FAILED"],
    ["u", `https://update.googleapis.com/${"f".repeat(300)}.woff2`, "net::ERR_NAME_NOT_RESOLVED"],
  ]) {
    proxied.tell("Network.requestWillBeSent", { requestId, frameId: "main", type: "Stylesheet", request: { url } });
    proxied.tell("Network.loadingFailed", { requestId, errorText, canceled: false });
  }
  const told = lostFiles(proxied.tab, tunnels.lost());
  assert.deepEqual(told.map((one) => [one.url.length, one.error || one.why]), [
    [FILE_URL_KEPT, "net::ERR_CONNECTION_REFUSED"],
    [FILE_URL_KEPT, KEPT_OUT],
  ]);
  // Past SEEN_FILES files the tab counts no more: the notes say "at least",
  // and a document's first file lost with one of the five is kept.
  const many = filesTab();
  const counted = watchFiles(many.tab);
  many.tell("Page.frameNavigated", { frame: { id: "main", url: "https://acme.example/", loaderId: "M" } });
  for (let i = 0; i <= SEEN_FILES; i++) {
    many.tell("Network.requestWillBeSent", { requestId: `m${i}`, frameId: "main", type: "Fetch", request: { url: `https://acme.example/m?${i}` } });
    many.tell("Network.loadingFailed", { requestId: `m${i}`, errorText: "net::ERR_FAILED", canceled: false });
  }
  many.tell("Network.requestWillBeSent", { requestId: "c", frameId: "main", type: "Script", request: { url: "https://acme.example/app.js" } });
  many.tell("Network.loadingFailed", { requestId: "c", errorText: "net::ERR_CONNECTION_CLOSED", canceled: false });
  const over = counted.lost();
  assert.equal(over.over, true);
  assert.equal(over.more, SEEN_FILES - KEPT_FILES);
  assert.ok(over.some((one) => one.url === "https://acme.example/app.js" && one.error === "net::ERR_CONNECTION_CLOSED"));
  assert.equal(fileNotes(lostFiles(many.tab, over)).at(-1), `at least ${SEEN_FILES - 1} more of its style sheets, scripts, fonts and data did not load`);
  // A file the site answers 404 after its failure is no longer among those
  // the tab knows: a tab that lost SEEN_FILES files, one of them then told
  // 404, counts the next one it loses at a new address, and is not over.
  const again = filesTab();
  const recounted = watchFiles(again.tab);
  again.tell("Page.frameNavigated", { frame: { id: "main", url: "https://acme.example/", loaderId: "A" } });
  const lose = (requestId, url) => {
    again.tell("Network.requestWillBeSent", { requestId, frameId: "main", type: "Fetch", request: { url } });
    again.tell("Network.loadingFailed", { requestId, errorText: "net::ERR_FAILED", canceled: false });
  };
  for (let i = 0; i < SEEN_FILES; i++) lose(`a${i}`, `https://acme.example/a?${i}`);
  again.tell("Network.responseReceivedExtraInfo", { requestId: "a7", statusCode: 404 });
  lose("b", "https://acme.example/b");
  const recount = recounted.lost();
  assert.deepEqual([recount.length, recount.more, recount.over], [KEPT_FILES, SEEN_FILES - KEPT_FILES, false]);
  assert.equal(fileNotes(lostFiles(again.tab, recount)).at(-1), `${SEEN_FILES - 3} more of its style sheets, scripts, fonts and data did not load`);
  // It knows SEEN_FILES files again, so the next one is not counted.
  lose("c", "https://acme.example/c");
  assert.deepEqual([recounted.lost().more, recounted.lost().over], [SEEN_FILES - KEPT_FILES, true]);
  // Pictures are counted the same way, with their own words.
  const shown = Object.defineProperty([1, 2, 3].map((n) => ({ url: `https://acme.example/${n}.png`, kind: "picture", error: "net::ERR_CONNECTION_CLOSED", page })), "more", { value: 1 });
  assert.equal(pictureNotes(shown).at(-1), "it lost 1 more picture the same way: its screenshots may show it missing");
});

// What the watch keeps of a request of the page's own files and pictures
// while it is out is bounded too, from its send (see watchFiles() and
// whereOf() in page.js): for an address longer than FILE_URL_KEPT, a cut
// copy of it, a digest to know it by, and its scheme, host and port; a
// shorter one is kept as it is. It kept each such request's whole address
// until the request ended, so a page's requests with long addresses to a
// server that never answers stayed whole in the kit: here 2,000 of 100,000
// characters each, still out, kept 191 MB, and keep less than 20 MB once
// collected. Failed after that, they are known, named and counted as
// before, and what their notes read of the whole address is still right:
// the proxy's records of a host and port past the first 200 characters, the
// host and port of a tunnel that failed, and the host the kit opens nothing
// on behind a user part of 250 characters, and each of the three behind a
// user part of 400. Read only as far as 300 characters after the scheme,
// an address with such a user part gave no host: the file on
// update.googleapis.com was told in Chrome's words for a name not found, the
// request the proxy refused was a lost file too, and the tunnel lost the
// proxy's words. A host and port longer than 300 characters, which no name
// DNS can resolve, are known by the key the proxy keeps what it did not pass
// on of them by (see keyOf() in proxy.js): a request it refused so is no
// lost file, one it did not refuse keeps Chrome's words, the host the kit
// opens nothing on with 300 dots after it is still that host, and a tunnel
// that failed on localhost with 300 dots after it, which the run's rule
// reads as localhost and the proxy connects to, has the proxy's words for
// the connection it could not make there, kept by that key. Read only so
// far, such a host gave none either, and a request on it that the proxy
// refused was a lost file besides its refusal; with no key kept for the
// tunnel, the file on that localhost kept Chrome's words.
test("the watch keeps a bounded part of the address of each request it waits for, from the request's send", { timeout: 120_000 }, () => {
  const v8 = require("node:v8");
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc");
  const { tab, tell } = filesTab();
  gc();
  const before = process.memoryUsage().heapUsed;
  const files = watchFiles(tab);
  tell("Page.frameNavigated", { frame: { id: "main", url: "https://acme.example/", loaderId: "L" } });
  const pad = "a".repeat(100_000);
  const address = (i, tail = "") => `https://acme.example/${String(i).padStart(4, "0")}?${pad}${tail}`;
  // Each address a string of its own, as each message of the browser is.
  for (let i = 0; i < 2_000; i++) tell("Network.requestWillBeSent", { requestId: `w${i}`, frameId: "main", type: "Fetch", request: { url: JSON.parse(JSON.stringify(address(i))) } });
  gc();
  const kept = (process.memoryUsage().heapUsed - before) / 1048576;
  assert.ok(kept < 20, `the watch kept ${kept.toFixed(1)} MB for 2,000 requests still out`);
  for (let i = 0; i < 2_000; i++) tell("Network.loadingFailed", { requestId: `w${i}`, errorText: "net::ERR_EMPTY_RESPONSE", canceled: false });
  const lost = files.lost();
  assert.equal(lost.length, KEPT_FILES);
  assert.equal(lost.more, 2_000 - KEPT_FILES);
  assert.ok(lost.every((one, i) => one.url === address(i).slice(0, FILE_URL_KEPT)));
  // Known by the digest of the whole address: the same address lost again
  // is the same file, and one whose first 200 characters are the same and
  // whose end differs is another.
  for (const [requestId, url] of [
    ["same", address(0)],
    ["other", address(0, "b")],
  ]) {
    tell("Network.requestWillBeSent", { requestId, frameId: "main", type: "Fetch", request: { url } });
    tell("Network.loadingFailed", { requestId, errorText: "net::ERR_EMPTY_RESPONSE", canceled: false });
  }
  assert.equal(files.lost().more, 2_000 - KEPT_FILES + 1);
  // The proxy's records are read by the address's scheme, host and port: a
  // request it refused is no lost file.
  const long = `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.example`;
  const asked = [];
  const huge = `${"h".repeat(63)}.`.repeat(5) + "example";
  const keys = [];
  const proxied = filesTab({
    refusalOf: (url) => {
      asked.push(url);
      return url === `http://${long}:8080/` || url === "http://refused.example:8080/" ? "refused" : "";
    },
    refusalOfKey: (key) => {
      keys.push(key);
      return key === keyOf("http", `${huge}:8080`) ? "refused" : "";
    },
    ...unreachedBy([
      [`${long}:8443`, "ECONNREFUSED"],
      [`localhost${".".repeat(300)}:8443`, "ECONNREFUSED"],
    ]),
  });
  const tunnels = watchFiles(proxied.tab);
  proxied.tell("Page.frameNavigated", { frame: { id: "main", url: "https://acme.example/", loaderId: "L" } });
  for (const [requestId, url, errorText] of [
    ["r", `http://${long}:8080/r.css?${pad}`, "net::ERR_EMPTY_RESPONSE"],
    ["t", `https://${long}:8443/s.css?${pad}`, "net::ERR_TUNNEL_CONNECTION_FAILED"],
    ["u", `https://${"u".repeat(250)}@update.googleapis.com/${"f".repeat(300)}.woff2`, "net::ERR_NAME_NOT_RESOLVED"],
    // Short addresses, kept whole until they fail and read then.
    ["rs", "http://refused.example:8080/r.css", "net::ERR_EMPTY_RESPONSE"],
    ["us", "https://update.googleapis.com/f.woff2", "net::ERR_NAME_NOT_RESOLVED"],
    // User parts of 400 characters, a letter of their own each, without which
    // the address is kept (see signed.js).
    ["u4", `https://${"v".repeat(400)}@update.googleapis.com/${"f".repeat(300)}.woff2`, "net::ERR_NAME_NOT_RESOLVED"],
    ["r4", `http://${"x".repeat(400)}@${long}:8080/r4.css?${pad}`, "net::ERR_EMPTY_RESPONSE"],
    ["t4", `https://${"w".repeat(400)}:p@${long}:8443/t4.css?${pad}`, "net::ERR_TUNNEL_CONNECTION_FAILED"],
    // Hosts longer than 300 characters.
    ["hr", `http://${huge}:8080/hr.css?${pad}`, "net::ERR_EMPTY_RESPONSE"],
    ["ht", `https://${"y".repeat(400)}@${huge}/ht.css`, "net::ERR_TUNNEL_CONNECTION_FAILED"],
    ["hk", `https://update.googleapis.com${".".repeat(300)}/hk.css`, "net::ERR_NAME_NOT_RESOLVED"],
    // A host the rule reads without its dots, which the proxy connected to.
    ["hl", `https://localhost${".".repeat(300)}:8443/hl.css`, "net::ERR_TUNNEL_CONNECTION_FAILED"],
    // One no URL parser takes, its port past 65535: no host, and no throw.
    ["hz", `https://${"z".repeat(400)}:99999/hz.css`, "net::ERR_FAILED"],
  ]) {
    proxied.tell("Network.requestWillBeSent", { requestId, frameId: "main", type: "Stylesheet", request: { url } });
    proxied.tell("Network.loadingFailed", { requestId, errorText, canceled: false });
  }
  assert.deepEqual(asked, [`http://${long}:8080/`, `https://${long}:8443/`, "https://update.googleapis.com/", "http://refused.example:8080/", "https://update.googleapis.com/", "https://update.googleapis.com/", `http://${long}:8080/`, `https://${long}:8443/`, ""]);
  const localKey = keyOf("tunnel", `localhost${".".repeat(300)}:8443`);
  assert.deepEqual(keys, [keyOf("http", `${huge}:8080`), keyOf("tunnel", `${huge}:443`), keyOf("tunnel", `update.googleapis.com${".".repeat(300)}:443`), localKey]);
  const told = lostFiles(proxied.tab, tunnels.lost());
  // The tunnels' codes asked by key, in the order of the files told.
  assert.deepEqual(proxied.tab.proxy.keys, [keyOf("tunnel", `${long}:8443`), keyOf("tunnel", `${long}:8443`), keyOf("tunnel", `${huge}:443`), localKey]);
  assert.deepEqual(told.map((one) => [one.url.slice(8, 9), one.url.length, one.error || one.why]), [
    ["a", FILE_URL_KEPT, "net::ERR_CONNECTION_REFUSED"],
    ["a", FILE_URL_KEPT, "net::ERR_CONNECTION_REFUSED"],
    ["h", FILE_URL_KEPT, "net::ERR_TUNNEL_CONNECTION_FAILED"],
    ["l", FILE_URL_KEPT, "net::ERR_CONNECTION_REFUSED"],
    // The host with dots after it, then the address with none, by their 30th
    // character.
    ["u", FILE_URL_KEPT, KEPT_OUT],
    ["u", "https://update.googleapis.com/f.woff2".length, KEPT_OUT],
    ["u", FILE_URL_KEPT, KEPT_OUT],
    ["u", FILE_URL_KEPT, KEPT_OUT],
    ["z", FILE_URL_KEPT, "net::ERR_FAILED"],
  ]);
});

// A demo answers only for the pages its video shows (see finish() in
// record.js): the files lost by each document of which it keeps a frame,
// the frame counted for the document shown when it was drawn, also when it
// reached the recorder after the next document came, and none of a
// document that went before any frame of it was kept, as a page that sent
// itself on while it was made ready, also where the next document is at
// the same address, as a page that reloads itself. A frame with no time of
// its own counts for the document shown when it is kept. A document the
// back/forward cache brings back is the one it was, and a frame of it
// counts for that one. Here the first document loses its style sheet and a
// picture with one of the five errors of a connection closed under them,
// the second, at the same address, a style sheet in other words and a
// picture with one of the five, and the third, at another address, a style
// sheet in other words; then, if asked, the first comes back.
test("a demo answers for the files lost by the documents of which it keeps a frame, each frame counted for the document shown when it was drawn, and for none of a document that went before a frame of it was kept, one the back/forward cache brings back being the one it was", async () => {
  const root = tempDir();
  // Records the three documents, and with back the first brought back by
  // the back/forward cache, then keeps a frame for each number in kept,
  // drawn while that one was shown (0: a frame with no time; 4: the first
  // brought back), and ends the recording.
  const record = async (kept, back = false) => {
    const listeners = new Map();
    const tab = {
      targetId: "main",
      on(method, listener) {
        listeners.set(method, [...(listeners.get(method) || []), listener]);
      },
      send: () => Promise.resolve({}),
    };
    const tell = (method, params) => (listeners.get(method) || []).forEach((listener) => listener(params));
    const recorder = new Recorder({}, { dir: root, base: "https://acme.example/" });
    recorder.tab = tab;
    recorder.files = watchFiles(tab);
    const drawn = [];
    for (const [url, loaderId, lost] of [
      ["https://acme.example/", "L1", [["1", "a.css", "net::ERR_CONNECTION_CLOSED"], ["2", "a.png", "net::ERR_CONNECTION_CLOSED", "Image"]]],
      ["https://acme.example/", "L2", [["3", "b.css", "net::ERR_EMPTY_RESPONSE"], ["4", "b.png", "net::ERR_NETWORK_CHANGED", "Image"]]],
      ["https://acme.example/next", "L3", [["5", "c.css", "net::ERR_EMPTY_RESPONSE"]]],
    ]) {
      tell("Page.frameNavigated", { frame: { id: "main", url, loaderId } });
      for (const [requestId, file, errorText, type = "Stylesheet"] of lost) {
        tell("Network.requestWillBeSent", { requestId, frameId: "main", type, request: { url: `https://acme.example/${file}` } });
        tell("Network.loadingFailed", { requestId, errorText, canceled: false });
      }
      // The next document comes in a later millisecond (see the test
      // above).
      drawn.push(Date.now());
      while (Date.now() <= drawn[drawn.length - 1]) await sleep(1);
    }
    if (back) {
      tell("Page.frameNavigated", { type: "BackForwardCacheRestore", frame: { id: "main", url: "https://acme.example/", loaderId: "L1" } });
      drawn.push(Date.now());
    }
    kept.forEach((doc, i) => recorder.keep({ ts: doc ? drawn[doc - 1] : undefined, data: "" }, i / 30));
    return recorder.finish();
  };
  const sheet = (file, error, page) => ({ url: `https://acme.example/${file}`, kind: "style sheet", error, page });
  try {
    // The third document alone in the video: the two before it do not count.
    let take = await record([3, 3]);
    assert.deepEqual([take.lost, take.pictures], [[sheet("c.css", "net::ERR_EMPTY_RESPONSE", "https://acme.example/next")], []]);
    // The second and the third: the first does not count, though the
    // second is at its address.
    take = await record([2, 3]);
    assert.deepEqual(take.lost, [sheet("b.css", "net::ERR_EMPTY_RESPONSE", "https://acme.example/"), sheet("c.css", "net::ERR_EMPTY_RESPONSE", "https://acme.example/next")]);
    assert.deepEqual(take.pictures, [{ url: "https://acme.example/b.png", kind: "picture", error: "net::ERR_NETWORK_CHANGED", page: "https://acme.example/" }]);
    // A frame drawn in the first, kept once the third had come: the first
    // counts, and its style sheet stops the demo.
    await assert.rejects(record([3, 1]), { message: "https://acme.example/ lost its style sheet https://acme.example/a.css while it was recorded (net::ERR_CONNECTION_CLOSED), so no demo was recorded: recorded without it, the video would show the page without its styles. Try again, or check the page in a normal browser." });
    // A frame with no time, kept once the third had come, is the third's.
    take = await record([0]);
    assert.deepEqual([take.lost, take.pictures], [[sheet("c.css", "net::ERR_EMPTY_RESPONSE", "https://acme.example/next")], []]);
    // The first brought back by the back/forward cache, with a frame of it
    // alone: it counts, and its style sheet stops the demo.
    await assert.rejects(record([4], true), { message: "https://acme.example/ lost its style sheet https://acme.example/a.css while it was recorded (net::ERR_CONNECTION_CLOSED), so no demo was recorded: recorded without it, the video would show the page without its styles. Try again, or check the page in a normal browser." });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A document of a demo's tab that comes with nothing announced, as one the
// tab goes back to by history.back(), for which Chrome 155 tells no
// Page.frameRequestedNavigation, is taken as a page a click opened (see
// onDocument() and back() in record.js), whether the back/forward cache
// brings it back or it is loaded anew: the video stops where it came and
// the page before stays up a moment, no frame drawn since is kept and the
// recording does not go on until it is made ready, and then it comes in
// with a crossfade, in steps.json's pages from then, as the page the click
// opened. The recorder hears of it when its loop gets there, which a busy
// machine holds: no frame drawn since HOLD_MS before is kept, one it took
// in before it heard of it nor one that comes after, also once the page is
// made ready, nor one set aside off camera; so every frame is held back
// HOLD_MS before it is kept, the frames held back at the end are kept, and
// a glide's position that no frame showed takes the frame before it. A
// link's request keeps out what was drawn after it in the same way. Here,
// as when the start page sent itself on to /plain while it
// was made ready, the video shows /plain alone when a click brings the
// start page back. A visit's own document, one loaded anew while a request
// of the page's is awaited, which is the request's, and a frame's are no
// such page; one the cache brings back while a request that led nowhere is
// awaited is, and the wait for the request ends at it. One that comes as
// the recording is about to go on keeps it off, one that comes while a
// step waits for what it points at comes in before the wait goes on,
// typing stops at one, and one that comes before a step comes in before
// that step starts. A view a click showed whose document went meanwhile gets no title
// of the page that came. The tab's blank page, which a click going back
// from the first page brings, is not made ready, and a visit after it
// reads its address from the address the demo was given.
// On the test's own clock (see helpers.js onTestClock()), where the click's
// hold, the step's time and each wait of HOLD_MS take no time and hold at
// any speed.
test("a document a demo's tab gets with nothing announced, brought back by the back/forward cache or loaded anew, is taken as a page a click opened: the video stops where it came, nothing of it is kept or recorded until it is made ready, and it comes in with a crossfade", async (t) => {
  const timeBefore = timeLeft();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.after(() => {
    t.mock.timers.reset();
    setTimeLimit(timeBefore);
  });
  // A call's answer, on the test's own clock (see helpers.js onTestClock()).
  const clocked = async (call) => {
    const end = await onTestClock(t, call);
    if (end.err) throw end.err;
    return end.value;
  };
  const site = "https://acme.example/";
  const root = tempDir();
  // A recorder with a stand-in tab, showing /plain since the video's start
  // and recording for 1.3 s. Its ready() is a stand-in that does what the
  // recorder's own does with such a document, as the real test in
  // shots-recording.test.js shows: it makes the page the tab shows ready,
  // the start page here, and clears what came before it began; its fresh()
  // takes a frame of it.
  const recorders = [];
  const made = ({ history = { currentIndex: 0, entries: [{ url: site }] } } = {}) => {
    const recorder = new Recorder({ gone: () => false }, { dir: root, base: site });
    recorders.push(recorder);
    recorder.tab = { send: (method) => Promise.resolve(method === "Page.getNavigationHistory" ? history : {}) };
    recorder.take.urls.push({ t: 0, url: `${site}plain` });
    recorder.pages.push({ url: `${site}plain`, title: "Plain", t: 0 });
    recorder.url = `${site}plain`;
    recorder.live = { startReal: Date.now() - 1_300, endReal: Infinity, startV: 0, factor: 1 };
    recorder.windows.push(recorder.live);
    recorder.made = 0;
    recorder.ready = async () => {
      recorder.made++;
      recorder.unready = 0;
      recorder.url = site;
      const page = { url: site, title: "Home", t: recorder.v };
      recorder.pages.push(page);
      return page;
    };
    recorder.fresh = async () => {
      recorder.pending = { ts: Date.now(), y: 0, data: "" };
    };
    recorder.pace = async () => {};
    return recorder;
  };
  const restore = { type: "BackForwardCacheRestore", frame: { id: "main", url: site, loaderId: "L1" } };
  const anew = { type: "Navigation", frame: { id: "main", url: site, loaderId: "L3" } };
  for (const [name, told] of [["brought back by the back/forward cache", restore], ["loaded anew", anew]]) {
    const recorder = made();
    const window = recorder.live;
    let came = 0;
    const then = {};
    // A click on a button that runs history.back(): the start page comes
    // while the click holds the page shown. Then, before it is made ready,
    // a frame drawn since it came, a start of the recording and the rest
    // of the click's hold.
    recorder.click = async () => {
      came = Date.now();
      recorder.onDocument(told);
      Object.assign(then, { live: recorder.live, v: recorder.v, unready: recorder.unready });
      recorder.keep({ ts: Date.now() + 5, y: 0, data: "" }, recorder.v);
      await recorder.startLive();
      then.started = recorder.live;
      const held = Date.now();
      await recorder.hold(5);
      then.held = Date.now() - held;
      return {};
    };
    const record = await clocked(recorder.run({ action: "click", target: { css: "#back" } }));
    await Promise.all(recorder.writes);
    const end = (window.endReal - window.startReal) / 1000 + NAV_HOLD;
    assert.ok(then.unready >= came && window.endReal === then.unready, `${name}: the window ended ${window.endReal - then.unready} ms after the page came`);
    assert.deepEqual([then.live, then.v, then.unready >= came, then.started], [null, end, true, null], name);
    assert.ok(then.held < 2_500, `${name}: the click's hold went on ${then.held} ms after the page came`);
    // The one frame kept is the one taken of it made ready, as it comes in,
    // once it has been held back HOLD_MS.
    await clocked(sleep(HOLD_MS + 50));
    assert.deepEqual([recorder.frames.map((frame) => [frame.v, frame.cut]), recorder.drawnAt.length, recorder.made, recorder.unready], [[[end, true]], 1, 1, 0], name);
    assert.deepEqual([record.url, record.opened, record.end], [`${site}plain`, site, end], name);
    assert.deepEqual([recorder.take.urls[recorder.take.urls.length - 1], recorder.take.cuts], [{ t: end, url: site }, [{ t: end, fade: FADE }]], name);
    assert.ok(recorder.live && recorder.live.startV === end && recorder.windows.length === 2, name);
    const take = { ...recorder.take, pages: recorder.pages, duration: end + 2 };
    assert.deepEqual(pageEntries(take, { fps: 30 }).map((p) => [p.url, p.title]), [[`${site}plain`, "Plain"], [site, "Home"]], name);
    // A page the cache brings back has no load event for follow() to wait
    // for, and is no commit to it; one loaded anew is.
    assert.equal(recorder.committedAt > 0, told === anew, name);
  }
  // No such page: the address, take.urls, the window and the time stay as
  // they were.
  for (const [name, set, told] of [
    ["a visit's own document", (recorder) => (recorder.quiet = true), anew],
    ["one loaded anew while a request of the page's is awaited, the request's", (recorder) => (recorder.navAt = Date.now()), anew],
    ["a frame's document", () => {}, { type: "Navigation", frame: { id: "f1", parentId: "main", url: `${site}frame`, loaderId: "L9" } }],
  ]) {
    const recorder = made();
    const window = recorder.live;
    set(recorder);
    recorder.onDocument(told);
    assert.deepEqual([recorder.url, recorder.take.urls.length, recorder.unready, recorder.live === window, window.endReal, recorder.v], [`${site}plain`, 1, 0, true, Infinity, 0], name);
  }
  // A page the cache brings back while a request of the page's is awaited
  // that led nowhere, as a link answered 204, before the page went back: it
  // is no request's page, so the wait for the request ends at it, and it is
  // made ready and comes in where the video stopped for the request, which
  // is where the click's step ends.
  {
    const recorder = made();
    recorder.click = async () => {
      // The request, as Page.frameRequestedNavigation notes it.
      recorder.navAt = Date.now();
      recorder.navUrl = `${site}nocontent`;
      setTimeout(() => recorder.onDocument(restore), 200);
      await sleep(60);
      return {};
    };
    const started = Date.now();
    const record = await clocked(recorder.run({ action: "click", target: { css: "#go" } }));
    const took = Date.now() - started;
    assert.ok(took < 5_000, `the wait for the request went on: the step took ${took} ms`);
    const came = recorder.take.urls[recorder.take.urls.length - 1];
    assert.deepEqual([recorder.made, record.opened, came.url, record.end, recorder.navAt, recorder.unready], [1, site, site, came.t, 0, 0]);
  }
  // One that comes while the recording is about to go on: it does not.
  {
    const recorder = made();
    recorder.stopLive();
    recorder.pace = async () => {
      if (!recorder.unready) recorder.onDocument(restore);
    };
    await clocked(recorder.startLive({ fade: FADE }));
    assert.deepEqual([recorder.live, recorder.unready > 0, recorder.take.cuts, recorder.windows.length], [null, true, [], 1]);
  }
  // One that comes while the tab is asked whether it still shows the page
  // made ready (see docMark()): the recording does not go on either.
  {
    const recorder = made();
    recorder.stopLive();
    recorder.pending = { ts: Date.now() - 100, y: 0, data: "" };
    recorder.madeDoc = 7;
    recorder.docMark = async () => {
      recorder.onDocument(restore);
      return 7;
    };
    await clocked(recorder.startLive({ fade: FADE }));
    await clocked(sleep(HOLD_MS + 50));
    assert.deepEqual([recorder.live, recorder.unready > 0, recorder.take.cuts, recorder.windows.length, recorder.frames.length], [null, true, [], 1, 0]);
  }
  // A step that waits for what it points at, on the page that came: it is
  // made ready while the wait goes on, and what the step waits for is found
  // on it then.
  {
    const recorder = made();
    let looks = 0;
    recorder.place = async () => {
      if (++looks === 1) recorder.onDocument(restore);
      return recorder.made ? { x: 10, y: 10, width: 10, height: 10, top: 10, text: "Start" } : null;
    };
    const record = await clocked(recorder.run({ action: "wait", for: { css: "h1" }, timeout: 5 }));
    assert.deepEqual([recorder.made, record.text, recorder.unready, recorder.take.urls[recorder.take.urls.length - 1].url], [1, "Start", 0, site]);
  }
  // Typing stops at the page that came: the rest of the text would go to a
  // page not made ready.
  {
    const recorder = made();
    const keys = [];
    const send = recorder.tab.send;
    recorder.tab.send = (method, params) => {
      if (method === "Input.dispatchKeyEvent" && params.type === "keyDown" && keys.push(params.key) === 1) recorder.onDocument(anew);
      return send(method, params);
    };
    const record = await clocked(recorder.run({ action: "type", text: "hello" }));
    assert.deepEqual([keys, recorder.made, record.opened], [["h"], 1, site]);
  }
  // A view a click showed, whose document went while it was drawn: it is
  // opened, with no title of the page that came, and that page comes in
  // before the next step, a visit, starts.
  {
    const recorder = made();
    recorder.click = async () => {
      // The view's address, as Page.navigatedWithinDocument gives it.
      recorder.url = `${site}plain#/plants`;
      recorder.take.urls.push({ t: recorder.now(), url: recorder.url });
      return {};
    };
    recorder.redrawn = async () => {
      recorder.onDocument(anew);
      return false;
    };
    recorder.viewTitle = async () => "Home";
    const record = await clocked(recorder.run({ action: "click", target: { css: "#plants" } }));
    assert.deepEqual([record.opened, recorder.pages.map((p) => p.url), recorder.made], [`${site}plain#/plants`, [`${site}plain`], 0]);
    const visited = [];
    recorder.visit = async (url) => {
      visited.push([url, recorder.made]);
      return { title: "Pricing" };
    };
    await clocked(recorder.run({ action: "visit", url: "/pricing" }));
    assert.deepEqual([visited, recorder.pages.map((p) => [p.url, p.title])], [[[`${site}pricing`, 1]], [[`${site}plain`, "Plain"], [site, "Home"]]]);
  }
  // The tab's blank page: not made ready, it comes in as it is, and a visit
  // after it opens /pricing of the address given, where the blank page's
  // address would make it no address at all.
  {
    const recorder = made({ history: { currentIndex: 0, entries: [{ url: "about:blank" }] } });
    recorder.onDocument({ type: "Navigation", frame: { id: "main", url: "about:blank", loaderId: "L6" } });
    const visited = [];
    recorder.visit = async (url) => {
      visited.push(url);
      return { title: "Pricing" };
    };
    await clocked(recorder.run({ action: "visit", url: "/pricing" }));
    assert.deepEqual(
      [visited, recorder.made, recorder.url, recorder.take.urls.map((change) => change.url), recorder.pages.map((p) => [p.url, p.title])],
      [[`${site}pricing`], 0, "about:blank", [`${site}plain`, "about:blank"], [[`${site}plain`, "Plain"], ["about:blank", ""]]],
    );
  }
  // A document the recorder hears of late, as on a busy machine, the page
  // brought back while the click holds the page shown: a frame drawn since
  // it came that the recorder took in before it heard of it, and frames
  // drawn before it heard of it that come after. None drawn since HOLD_MS
  // before it heard of it is kept, through the window or a glide; one drawn
  // before that is, the page before, once it has been held back HOLD_MS.
  // Each is judged by when it was drawn against when the recorder heard of
  // the page, however long the test took between them on a busy machine.
  {
    const recorder = made();
    const screen = (ts) => ({ sessionId: 1, data: `drawn ${ts}`, metadata: { timestamp: ts / 1000, scrollOffsetY: 0 } });
    const t = Date.now();
    const sent = [t - 1_200, t - 30, t];
    for (const ts of sent) recorder.onFrame(screen(ts));
    // Held back: none is kept before HOLD_MS has passed since it was drawn.
    const now = Date.now();
    assert.ok(recorder.drawnAt.every((drawn) => drawn + HOLD_MS <= now) && recorder.drawnAt.length + recorder.held.length === 3, `kept before their time: ${recorder.drawnAt.map((drawn) => drawn - now).join(", ")} ms from now`);
    recorder.onDocument(restore);
    const heard = recorder.unready;
    for (const ts of [heard - 20, heard - 5]) {
      sent.push(ts);
      recorder.onFrame(screen(ts));
    }
    sent.push(heard - 500);
    recorder.keep({ ts: heard - 500, y: 0, data: "a glide" }, recorder.v);
    sent.push(heard - HOLD_MS - 100);
    recorder.onFrame(screen(heard - HOLD_MS - 100));
    await clocked(sleep(HOLD_MS + 50));
    const before = sent.filter((drawn) => drawn < heard - HOLD_MS);
    const why = () => `kept: ${recorder.drawnAt.map((drawn) => drawn - heard).join(", ")} ms from when the recorder heard of the page`;
    assert.deepEqual([recorder.drawnAt, recorder.held.length], [before, 0], why());
    assert.ok(before.length >= 2, why());
    // Made ready, the page comes in; a frame drawn before that, since it
    // came, that comes after it is not kept in the window before.
    await clocked(recorder.back());
    recorder.onFrame(screen(heard - 20));
    await clocked(sleep(HOLD_MS + 50));
    assert.deepEqual(recorder.drawnAt.filter((drawn) => drawn < heard), before, `once it was made ready, ${why()}`);
  }
  // Off camera, a frame drawn since such a page came is the one set aside
  // for the next start of the recording: it goes, so a fresh frame that does
  // not come leaves none of it to come in.
  {
    const recorder = made();
    recorder.stopLive();
    recorder.onFrame({ sessionId: 1, data: "as it came", metadata: { timestamp: (Date.now() + 5) / 1000, scrollOffsetY: 0 } });
    recorder.onDocument(restore);
    recorder.fresh = async () => {};
    await clocked(recorder.back());
    await clocked(sleep(HOLD_MS + 50));
    assert.deepEqual([recorder.made, recorder.frames.length], [1, 0]);
  }
  // The end: the frames still held back are kept, and none after.
  {
    const recorder = made();
    const screen = (ts, data) => ({ sessionId: 1, data, metadata: { timestamp: ts / 1000, scrollOffsetY: 0 } });
    recorder.onFrame(screen(Date.now(), "last"));
    const take = await clocked(recorder.finish());
    const taken = take.frames.length;
    recorder.keep({ ts: Date.now(), data: "after" }, recorder.v);
    await clocked(sleep(HOLD_MS + 50));
    assert.deepEqual([taken, recorder.frames.length, recorder.held.length], [1, 1, 0]);
  }
  // A position of a glide that no frame showed takes the frame before it,
  // held back or not.
  {
    const recorder = made();
    recorder.stopLive();
    recorder.keep({ ts: Date.now() - 5_000, data: "kept" }, 1);
    recorder.keep({ ts: Date.now(), data: "held" }, 2);
    recorder.again(3);
    await clocked(sleep(HOLD_MS + 50));
    assert.deepEqual(recorder.frames.map((frame) => [frame.v, path.basename(frame.file)]), [[1, "f000001.jpg"], [2, "f000002.jpg"], [3, "f000002.jpg"]]);
  }
  // A link's request: nothing drawn after the recorder heard of it is kept,
  // a frame it took in before the step got to follow() included; one drawn
  // before is, and the page the link opened comes in made ready.
  {
    const recorder = made();
    const screen = (ts) => ({ sessionId: 1, data: `drawn ${ts}`, metadata: { timestamp: ts / 1000, scrollOffsetY: 0 } });
    recorder.navAt = Date.now() - 50;
    recorder.navUrl = site;
    recorder.onFrame(screen(recorder.navAt - 700));
    recorder.onFrame(screen(recorder.navAt + 20));
    recorder.committedAt = Date.now();
    recorder.loadedAt = Date.now();
    const asked = recorder.navAt;
    const page = await clocked(recorder.follow());
    await clocked(sleep(HOLD_MS + 50));
    // Kept: the page before, drawn 700 ms before the request, and the one
    // fresh() took of the page made ready.
    const kept = recorder.drawnAt.map((drawn) => drawn - asked);
    assert.deepEqual([page && page.url, kept.length, kept[0], kept.includes(20)], [site, 2, -700, false], `kept: ${kept.join(", ")} ms from the request`);
  }
  // A request the page made during a glide, as a page that sets its #hash
  // as it scrolls, and that stayed in the page: the glide's frames are kept,
  // held back or not, drawn after the request as they are, as no window took
  // them in (see cutAfter() in record.js).
  {
    const recorder = made();
    recorder.stopLive();
    const t = Date.now();
    recorder.navAt = t - 10;
    recorder.navUrl = `${site}plain#b`;
    recorder.keep({ ts: t - 5, data: "glide 1" }, 1.41);
    recorder.keep({ ts: t, data: "glide 2" }, 1.42);
    recorder.v = 1.45;
    await clocked(recorder.startLive());
    // The page moved within itself, as Page.navigatedWithinDocument tells.
    recorder.sameAt = Date.now();
    recorder.sameUrl = `${site}plain#b`;
    assert.equal(await clocked(recorder.follow()), null);
    await clocked(sleep(HOLD_MS + 50));
    assert.deepEqual(recorder.frames.map((frame) => frame.v).filter((v) => v < 1.45), [1.41, 1.42], "a glide's frames went");
  }
  // A page brought in that the tab's history takes away a moment later, as
  // a key whose handler runs history.back() at once: the frame the
  // recording started with stays where the tab, asked after that frame
  // came, still gave the mark ready() read as it began, that frame and not
  // one that came while the tab was asked. Where the tab showed another, or
  // either gave no mark, or the frame was drawn before ready() read its
  // mark, the frame goes as any frame drawn since the page that came can
  // have come. marked: how long before the test ready() read its mark.
  for (const [name, madeDoc, mark, kept, marked] of [
    ["shown to be of the page made ready", 7, 7, true, 300],
    ["of another document", 7, 8, false, 300],
    ["with no answer", 7, null, false, 300],
    ["where the page made ready gave no mark", null, null, false, 300],
    ["drawn before ready() read the mark", 7, 7, false, 200],
  ]) {
    const recorder = made();
    recorder.stopLive();
    const t = Date.now();
    recorder.madeDoc = madeDoc;
    recorder.madeAt = t - marked;
    recorder.pending = { ts: t - 250, y: 0, data: "" };
    recorder.docMark = async () => {
      recorder.pending = { ts: t - 1, y: 0, data: "" };
      return mark;
    };
    const v = recorder.v;
    await clocked(recorder.startLive({ fade: FADE }));
    recorder.onDocument(restore);
    await clocked(sleep(HOLD_MS + 50));
    assert.deepEqual([recorder.frames.map((frame) => [frame.v, frame.cut]), recorder.drawnAt], kept ? [[[v, true]], [t - 250]] : [[], []], name);
  }
  // A link's request that the step went on past on camera for longer than
  // HOLD_MS, as the pointer's way to what a hover points at: the frames
  // drawn since the request that were kept already go too, with what
  // finish() reads of them and a glide's place that showed one again; one
  // drawn before the request stays.
  {
    const recorder = made();
    const screen = (ts) => ({ sessionId: 1, data: `drawn ${ts}`, metadata: { timestamp: ts / 1000, scrollOffsetY: 0 } });
    const asked = Date.now() - 1_000;
    recorder.navAt = asked;
    recorder.navUrl = site;
    for (const ts of [asked - 100, asked + 30, asked + 200]) recorder.onFrame(screen(ts));
    recorder.again(1.25);
    const before = recorder.frames.map((frame) => path.basename(frame.file));
    recorder.committedAt = Date.now();
    recorder.loadedAt = Date.now();
    const page = await clocked(recorder.follow());
    const after = recorder.frames.map((frame) => path.basename(frame.file));
    const last = path.basename(recorder.lastFile);
    await clocked(sleep(HOLD_MS + 50));
    const kept = recorder.drawnAt.map((drawn) => drawn - asked);
    assert.deepEqual(
      [page && page.url, before, after, last, kept.length, kept[0], kept[1] > 900],
      [site, ["f000001.jpg", "f000002.jpg", "f000003.jpg", "f000003.jpg"], ["f000001.jpg"], "f000001.jpg", 2, -100, true],
      `kept: ${kept.join(", ")} ms from the request`,
    );
  }
  // A window that started after the request, as the wait for a view a click
  // showed that came back on camera: the frame it started with goes, unless
  // the tab, asked after that frame came, still showed the page made ready,
  // and the frames it took in go; so does a frame drawn since the request
  // that the window before took in, live at the request and stopped since.
  for (const [name, mark, first] of [["of another document", 8, false], ["of the page made ready", 7, true]]) {
    const recorder = made();
    const screen = (ts) => ({ sessionId: 1, data: `drawn ${ts}`, metadata: { timestamp: ts / 1000, scrollOffsetY: 0 } });
    const asked = Date.now() - 300;
    recorder.navAt = asked;
    recorder.navUrl = site;
    recorder.onFrame(screen(asked + 20));
    recorder.stopLive();
    recorder.madeDoc = 7;
    recorder.docMark = async () => mark;
    recorder.pending = { ts: asked + 100, y: 0, data: "" };
    await clocked(recorder.startLive({ fade: FADE }));
    recorder.onFrame(screen(Date.now() + 5));
    recorder.committedAt = Date.now();
    recorder.loadedAt = Date.now();
    assert.equal((await clocked(recorder.follow())).url, site, name);
    await clocked(sleep(HOLD_MS + 50));
    // The two drawn 20 and 100 ms after the request; the window's own frame
    // and the one fresh() took after the request are later.
    const kept = recorder.drawnAt.map((drawn) => drawn - asked).filter((ms) => ms > 0 && ms < 250);
    assert.deepEqual(kept, first ? [100] : [], `${name}: kept ${kept.join(", ")} ms after the request`);
  }
  // The frames the recorders kept are written before the folder goes.
  for (const recorder of recorders) recorder.release(true);
  await Promise.all(recorders.flatMap((recorder) => recorder.writes));
  fs.rmSync(root, { recursive: true, force: true });
});

// What the notes say of a page's own files that did not load: the
// browser's words, but through the run's proxy, where the browser hears of
// an https address it could not reach only that its tunnel failed, the
// words of the proxy's records, as for a page; for a file on the host the
// kit opens nothing on, the kit's reason, where the browser's own words,
// net::ERR_NAME_NOT_RESOLVED, would say a name the DNS knows has none. The
// screenshots' notes name three of a page's files and count the rest, and a
// demo's name five and count the rest. Its pictures lost with one of the
// five errors are named the same way, three and five, with the advice to
// run again, as another run may well have them.
test("a page's own files that did not load are named in the notes in the words of the proxy's records or the kit's reason, three for a page and five for a demo, and the rest counted, and so are its pictures lost to a closed connection", () => {
  const page = "https://acme.example/";
  const tab = { proxy: unreachedBy([["cdn.example:443", "ECONNREFUSED"]]) };
  assert.deepEqual(lostFile(tab, { url: "https://cdn.example/s.css", kind: "style sheet", error: "net::ERR_TUNNEL_CONNECTION_FAILED", page }), { url: "https://cdn.example/s.css", kind: "style sheet", error: "net::ERR_CONNECTION_REFUSED", page });
  assert.deepEqual(lostFile(tab, { url: "https://acme.example/a.js", kind: "script", error: "net::ERR_EMPTY_RESPONSE", page }), { url: "https://acme.example/a.js", kind: "script", error: "net::ERR_EMPTY_RESPONSE", page });
  for (const url of ["https://update.googleapis.com/f.woff2", "https://UPDATE.googleapis.com.:8443/f.woff2"]) {
    assert.deepEqual(lostFile(tab, { url, kind: "font", error: "net::ERR_NAME_NOT_RESOLVED", page }), { url, kind: "font", why: KEPT_OUT, page }, url);
  }
  const lost = [
    { url: "https://cdn.example/s.css", kind: "style sheet", error: "net::ERR_CONNECTION_REFUSED", page },
    { url: "https://acme.example/a.js", kind: "script", error: "net::ERR_EMPTY_RESPONSE", page },
    { url: "https://update.googleapis.com/f.woff2", kind: "font", why: KEPT_OUT, page },
    ...[1, 2, 3, 4].map((n) => ({ url: `https://acme.example/${n}.css`, kind: "style sheet", error: "net::ERR_EMPTY_RESPONSE", page })),
  ];
  assert.deepEqual(fileNotes(lost.slice(0, 3)), [
    "its style sheet https://cdn.example/s.css did not load (net::ERR_CONNECTION_REFUSED): its pictures may lack styles it asks for",
    "its script https://acme.example/a.js did not load (net::ERR_EMPTY_RESPONSE): its pictures may lack what that script does",
    `its font https://update.googleapis.com/f.woff2 did not load: it is ${KEPT_OUT}, and its pictures may show the page's text in another font`,
  ]);
  assert.deepEqual(fileNotes(lost.slice(0, 4)).slice(3), ["1 more of its style sheets, scripts, fonts and data did not load"]);
  assert.deepEqual(fileNotes(lost).slice(3), ["4 more of its style sheets, scripts, fonts and data did not load"]);
  assert.deepEqual(refusalNotes({ lost }), [
    `The style sheet https://cdn.example/s.css of ${page} did not load (net::ERR_CONNECTION_REFUSED): the video may lack styles it asks for.`,
    `The script https://acme.example/a.js of ${page} did not load (net::ERR_EMPTY_RESPONSE): the video may lack what that script does.`,
    `The font https://update.googleapis.com/f.woff2 of ${page} did not load: it is ${KEPT_OUT}, and the video may show the page's text in another font.`,
    `The style sheet https://acme.example/1.css of ${page} did not load (net::ERR_EMPTY_RESPONSE): the video may lack styles it asks for.`,
    `The style sheet https://acme.example/2.css of ${page} did not load (net::ERR_EMPTY_RESPONSE): the video may lack styles it asks for.`,
    "2 more of the pages' style sheets, scripts, fonts and data did not load.",
  ]);
  assert.deepEqual(refusalNotes({ lost: lost.slice(0, 5) }).length, 5);
  // The data a script asks for, in the words a style sheet has.
  const data = { url: "https://acme.example/api/plants.json", kind: "data", error: "net::ERR_EMPTY_RESPONSE", page };
  assert.deepEqual(lostFile(tab, data), data);
  assert.deepEqual(fileNotes([data]), ["its data https://acme.example/api/plants.json did not load (net::ERR_EMPTY_RESPONSE): its pictures may lack what its script draws from that data"]);
  assert.deepEqual(refusalNotes({ lost: [data] }), [`The data https://acme.example/api/plants.json of ${page} did not load (net::ERR_EMPTY_RESPONSE): the video may lack what its script draws from that data.`]);
  // Pictures lost to a closed connection: three named for a page and five
  // for a demo, with the rest counted.
  const pictures = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ url: `https://acme.example/${n}.png`, kind: "picture", error: n === 2 ? "net::ERR_NETWORK_CHANGED" : "net::ERR_CONNECTION_CLOSED", page }));
  assert.deepEqual(pictureNotes(pictures.slice(0, 2)), [
    "it lost its picture https://acme.example/1.png while it was taken (net::ERR_CONNECTION_CLOSED): its screenshots may show it missing; run again to have it",
    "it lost its picture https://acme.example/2.png while it was taken (net::ERR_NETWORK_CHANGED): its screenshots may show it missing; run again to have it",
  ]);
  assert.deepEqual(pictureNotes(pictures.slice(0, 4)).slice(3), ["it lost 1 more picture the same way: its screenshots may show it missing"]);
  assert.deepEqual(pictureNotes(pictures).slice(3), ["it lost 4 more pictures the same way: its screenshots may show them missing"]);
  assert.deepEqual(pictureNotes(), []);
  assert.deepEqual(refusalNotes({ pictures }), [
    ...[1, 2, 3, 4, 5].map((n) => `${page} lost its picture https://acme.example/${n}.png while it was recorded (${n === 2 ? "net::ERR_NETWORK_CHANGED" : "net::ERR_CONNECTION_CLOSED"}): the video may show it missing. Run the demo again to have it.`),
    "The pages lost 2 more pictures the same way: the video may show them missing.",
  ]);
  assert.deepEqual(refusalNotes({ pictures: pictures.slice(0, 6) }).slice(5), ["The pages lost 1 more picture the same way: the video may show it missing."]);
  // Pages a demo's pages asked for that gave no answer in 15 s, which the
  // demo stopped (see watchDocs() in record.js): five named, the rest
  // counted, after what the pages tried to open that the run does not open.
  const stopped = [1, 2, 3, 4, 5, 6, 7].map((n) => `https://acme.example/slow-${n}`);
  assert.deepEqual(refusalNotes({ stopped }), [
    ...[1, 2, 3, 4, 5].map((n) => `A page asked for https://acme.example/slow-${n}, which gave no answer in 15 s: the demo stopped it, and the page stayed where it was.`),
    "The pages asked for 2 more addresses that gave no answer in 15 s: the demo stopped them.",
  ]);
  assert.deepEqual(refusalNotes({ stopped: stopped.slice(0, 6) }).slice(5), ["The pages asked for 1 more address that gave no answer in 15 s: the demo stopped it."]);
  const barred = [{ url: "http://127.0.0.1:9/page-move", why: "not on the public internet", kind: "page" }];
  assert.deepEqual(refusalNotes({ stopped: stopped.slice(0, 1), barred }), [
    "The page tried to open http://127.0.0.1:9/page-move, which is not on the public internet: it was not opened, and the page stayed where it was.",
    "A page asked for https://acme.example/slow-1, which gave no answer in 15 s: the demo stopped it, and the page stayed where it was.",
  ]);
});

// The start of a browser, with the run's time spent, as the demo's browser
// for its frames starts after a long recording. One that does not answer,
// or will not refuse downloads, is said so and left running nowhere, and so
// is one that answers all but the order to refuse downloads: a browser that
// has not taken it is never used, whatever the machine's load, so no site
// can save a file through it. One slow to answer is taken, and not marked
// as lost: each call of the start had a second, what the run had left,
// where the slow one took a second and a half.
test("a browser's start: one that does not answer says so and leaves nothing running, one slow to answer is taken", { skip: (process.platform === "win32" && "the stand-in browser is a shell script") || noTemp, timeout: 90_000 }, async () => {
  const root = tempDir();
  const failing = ["mute", "refuser", "mum"];
  const starting = ["slow"];
  const modes = [...failing, ...starting];
  const wrapper = standIns(root);
  const before = process.env.CHROME_PATH;
  let tries = [];
  try {
    setTimeLimit(500);
    tries = modes.map((mode) => {
      process.env.CHROME_PATH = wrapper(mode);
      const started = Date.now();
      // A stand-in taken for a browser is closed before the test goes on:
      // left open, it held the test's process after the test had failed.
      return launch().then(
        async (chrome) => {
          const seconds = (Date.now() - started) / 1000;
          const gone = chrome.gone();
          await sleep(1_000);
          const later = chrome.gone();
          await chrome.close();
          if (!starting.includes(mode)) assert.fail(`${mode}: the stand-in was taken for a browser`);
          return { seconds, gone: [gone, later] };
        },
        (err) => ({ err, seconds: (Date.now() - started) / 1000 }),
      );
    });
    // A start that never ends fails the test in a time of its own, and the
    // stand-ins are ended below, so nothing holds the process.
    let timer;
    const limit = new Promise((resolve, reject) => (timer = setTimeout(() => reject(new Error("a start of a stand-in did not end in 70 s")), 70_000)));
    const ended = await Promise.race([Promise.all(tries), limit]).finally(() => clearTimeout(timer));
    for (const [i, mode] of modes.entries()) {
      const { err, seconds, gone } = ended[i];
      if (mode === "refuser") {
        assert.equal(err.message, "refuser cannot be told to refuse the downloads a page starts (Not allowed here), so it was not used: a site could save files on this machine through it. Point CHROME_PATH at another browser.");
        // Refused in 0.7 s here (a load of about 20): 15 s holds on a machine
        // twenty times slower.
        assert.ok(seconds < 15, `${mode}: ${seconds} s`);
      } else if (starting.includes(mode)) {
        assert.equal(err, undefined, `${mode}: ${err && err.message}`);
        assert.deepEqual(gone, [false, false], `${mode}: taken for a browser that ended`);
        // The stand-in's 1.5 s for each call of the start: 13.9 s here (a load
        // of about 20), the calls' own time nearly all of it, and below the
        // kit's 20 s after which a start that is not answered fails.
        assert.ok(seconds < 19, `${mode}: ${seconds} s`);
      } else {
        assert.equal(err.message, `${mode} started but did not answer in 20 s. The machine may be too busy: try again, or give the run more time with --timeout.`);
        // The kit's own 20 s for a browser that does not answer: 20.6 to 21.3 s
        // here (a load of about 20), and 40 s leaves the rest to a slower machine.
        assert.ok(seconds >= 19 && seconds < 40, `${mode}: ${seconds} s`);
      }
      const { pid, profile } = JSON.parse(fs.readFileSync(path.join(root, `${mode}.json`), "utf8"));
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, `${mode} is still running`);
      assert.equal(fs.existsSync(profile), false, profile);
    }
  } finally {
    // Whatever failed, no stand-in goes on running, and the starts still
    // under way end with them, each removing its profile.
    endStandIns(root, modes);
    await Promise.race([Promise.allSettled(tries), sleep(5_000)]);
    setTimeLimit(120_000);
    if (before === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = before;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A window or a page that the browser cannot give in time is said so, of a
// browser that still answers: a stand-in that never opens a window here.
// One that answers nothing at all, stopped as a hung browser is, has
// stopped answering: its window fails with that, it is killed, and the run
// takes it for lost. A window it did not open was said to be too slow, and
// the run went on waiting out every window and page after it.
test("a browser too busy to open a window, a page with no answer, and a browser that stops answering, are said so in the time the run has left", { skip: noBrowser || (process.platform !== "linux" && "the browser's process is read from /proc"), timeout: 200_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/hang") return;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", "<h1>Acme</h1>"));
  });
  setTimeLimit(60_000);
  let chrome = await launch({ guard: await guardFor(`${origin}/`) });
  let stopped = 0;
  // A browser's main process, the one the run started, among this
  // process's children.
  const mainOf = (browser) => descendants(process.pid).find((p) => p.pid === browser.pid && !/--type=/.test(p.args));
  // Killed, and gone once this process has heard it ended.
  const ended = async (pid) => {
    for (let i = 0; i < 50; i++) {
      try {
        process.kill(pid, 0);
      } catch {
        return true;
      }
      await sleep(100);
    }
    return false;
  };
  try {
    // A page that does not answer, in a browser that does.
    const tab = await openTab(chrome, DEVICES.desktop);
    setTimeLimit(6_000);
    const silent = await navigate(tab, `${origin}/hang`).then(() => assert.fail("the page answered"), (err) => err);
    assert.equal(silent.message, `Could not open ${origin}/hang: no answer in 6 s. The site may be down or slow, or the machine too busy: try again, or give the run more time with --timeout.`);
    assert.equal(silent.reason, "no answer in 6 s");
    assert.deepEqual([chrome.gone(), chrome.stalled()], [false, false]);
    setTimeLimit(60_000);
    await closeTab(chrome, tab);
    // A browser that answers nothing, stopped as a hung one is, while a call
    // with a long time ahead of it waits: the call fails with that after
    // the 15 s it is let wait and the 10 s the browser has to say its
    // version, where it waited out its minute first.
    const waiting = await openTab(chrome, DEVICES.desktop);
    setTimeLimit(120_000);
    const asked = Date.now();
    const pending = navigate(waiting, `${origin}/hang`).then(() => assert.fail("the page answered"), (err) => err);
    await sleep(1_000);
    const first = mainOf(chrome);
    assert.ok(first, "the browser's process");
    stopped = first.pid;
    process.kill(stopped, "SIGSTOP");
    const long = await pending;
    assert.equal(long.message, "The browser stopped answering.");
    // The kit's own 15 s that a call waits and 10 s for the browser's version:
    // 25.0 s here (a load of about 20), the rest a few milliseconds, so the
    // bound leaves 5 s to a slower machine.
    assert.ok(Date.now() - asked < 30_000, `${Date.now() - asked} ms`);
    assert.deepEqual([chrome.gone(), chrome.stalled()], [true, true]);
    assert.ok(await ended(stopped), "the browser is still there");
    stopped = 0;
    await chrome.close();
    // And when a call's own time is shorter, once it has run out.
    setTimeLimit(60_000);
    chrome = await launch();
    const second = mainOf(chrome);
    assert.ok(second, "the browser's process");
    stopped = second.pid;
    process.kill(stopped, "SIGSTOP");
    setTimeLimit(8_000);
    const started = Date.now();
    const lost = await openTab(chrome, DEVICES.desktop).then(() => assert.fail("a window opened"), (err) => err);
    assert.equal(lost.message, "The browser stopped answering.");
    assert.deepEqual([chrome.gone(), chrome.stalled()], [true, true]);
    // The call's own 8 s and the 10 s for the version: 18.0 s here (a load of
    // about 20), the rest a few milliseconds.
    assert.ok(Date.now() - started < 30_000, `${Date.now() - started} ms`);
    assert.ok(await ended(stopped), "the browser is still there");
    stopped = 0;
  } finally {
    if (stopped) process.kill(stopped, "SIGCONT");
    setTimeLimit(60_000);
    await chrome.close();
    server.close();
    server.closeAllConnections();
  }
  // A browser that stops answering as it opens a window, which it never
  // hands over: found as any call's is, where the run waited out the
  // window's whole minute, 5 s more to close it, and then asked.
  const hushedRoot = tempDir();
  const hushedBefore = process.env.CHROME_PATH;
  try {
    process.env.CHROME_PATH = standIns(hushedRoot)("hushed");
    setTimeLimit(120_000);
    const standIn = await launch();
    try {
      const started = Date.now();
      const lost = await openTab(standIn, DEVICES.desktop).then(() => assert.fail("a window opened"), (err) => err);
      assert.equal(lost.message, "The browser stopped answering.");
      // The kit's own 15 s and 10 s again: 25.0 s here (a load of about 20), the
      // rest a few milliseconds, so the bound leaves 10 s to a slower machine.
      assert.ok(Date.now() - started < 35_000, `${Date.now() - started} ms`);
      assert.deepEqual([standIn.gone(), standIn.stalled()], [true, true]);
      const { pid } = JSON.parse(fs.readFileSync(path.join(hushedRoot, "hushed.json"), "utf8"));
      assert.ok(await ended(pid), "the stand-in is still there");
    } finally {
      setTimeLimit(60_000);
      await standIn.close();
    }
  } finally {
    endStandIns(hushedRoot, ["hushed"]);
    if (hushedBefore === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = hushedBefore;
    fs.rmSync(hushedRoot, { recursive: true, force: true });
  }
  // A browser that answers, and does not open a window.
  const stands = tempDir();
  const before = process.env.CHROME_PATH;
  try {
    process.env.CHROME_PATH = standIns(stands)("windowless");
    const standIn = await launch();
    try {
      setTimeLimit(3_000);
      const busy = await openTab(standIn, DEVICES.desktop).then(() => assert.fail("a window opened"), (err) => err);
      assert.equal(busy.message, "The browser did not open a window in 3 s. The machine may be too busy: try again, or give the run more time with --timeout.");
      assert.equal(busy.reason, "the browser did not open a window in 3 s");
      assert.deepEqual([standIn.gone(), standIn.stalled()], [false, false]);
    } finally {
      setTimeLimit(60_000);
      await standIn.close();
    }
  } finally {
    endStandIns(stands, ["windowless"]);
    if (before === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = before;
    fs.rmSync(stands, { recursive: true, force: true });
  }
  // The address given, when it does not answer: the run fails with that
  // sentence, where it printed Page.navigate timed out.
  const hang = await serve((req, res) => {
    if (req.url === "/") return;
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  try {
    await assert.rejects(takeShots(hang.origin, { dir: path.join(root, "shots"), pages: 1, sizes: "desktop", timeLimit: 25_000 }), new RegExp(`^Error: Could not open ${asPattern(hang.origin)}/: no answer in \\d+ s\\. The site may be down or slow, or the machine too busy: try again, or give the run more time with --timeout\\.$`));
    assert.equal(fs.existsSync(path.join(root, "shots")), false);
  } finally {
    hang.server.close();
    hang.server.closeAllConnections();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A sheet that cannot be drawn is no reason to lose the pages: only one that
// was drawn and could not be saved fails the run. Nor is a window after the
// first that the browser did not open in time. Each is named in the notes,
// by the short form of the reason when the error has one, as a browser too
// busy to open a window gives: its whole sentence tells what to do about a
// run that failed.
test("a sheet that cannot be drawn, for a reason that is not the disk, is named in the notes", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const preload = path.join(root, "no-sheet.js");
  fs.writeFileSync(
    preload,
    `require(${JSON.stringify(path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/sheet"))}).renderSheet = async () => {
  if (process.env.NO_SHEET === "busy") throw Object.assign(new Error("The browser did not open a window in 60 s. The machine may be too busy: try again."), { reason: "the browser did not open a window in 60 s" });
  throw new Error("the browser gave no picture of it");
};
`,
  );
  try {
    for (const [why, note] of [["plain", "the browser gave no picture of it"], ["busy", "the browser did not open a window in 60 s"]]) {
      const dir = path.join(root, why);
      const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--json", "--out", dir], { preload, env: { ...process.env, NO_SHEET: why } });
      assert.equal(run.status, 0, run.stderr);
      const manifest = JSON.parse(run.stdout);
      assert.equal(manifest.sheet, null);
      assert.deepEqual(manifest.notes, [`sheet.png could not be drawn: ${note}.`]);
      assert.deepEqual(fs.readdirSync(dir).sort(), ["01-home-desktop.png", "SCREENSHOTS.md", "manifest.json"]);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// On Windows the browser opens no file whose whole path has more than 259
// characters (see OPENED_MOST in pick.js), and the sheet shows the pictures by
// their paths in the run's part folder: it came with empty frames in their
// place, and from a folder a little deeper not at all, in the browser's words.
// Here the sheet is drawn as on Windows, first from such a folder and then from
// one as long as the note gives: 195 characters on Windows, and 22 fewer where
// a run builds its files in one more folder (WORK in outdir.js).
test("on Windows a sheet whose pictures lie past the length the browser opens is not drawn, and the note names a folder's length that gives one", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const preload = path.join(root, "windows-sheet.js");
  fs.writeFileSync(
    preload,
    `const sheet = require(${JSON.stringify(path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/sheet"))});
const { renderSheet } = sheet;
const system = Object.getOwnPropertyDescriptor(process, "platform");
sheet.renderSheet = async (...given) => {
  Object.defineProperty(process, "platform", { ...system, value: "win32" });
  try {
    return await renderSheet(...given);
  } finally {
    Object.defineProperty(process, "platform", system);
  }
};
`,
  );
  const shots = async (length) => {
    const dir = path.join(root, "d".repeat(length - root.length - 1));
    const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--json", "--out", dir], { preload });
    assert.equal(run.status, 0, run.stderr);
    return { ...JSON.parse(run.stdout), files: fs.readdirSync(dir).sort() };
  };
  const most = process.platform === "win32" ? 195 : 173;
  try {
    const deep = await shots(230);
    assert.match(deep.notes.join("\n"), new RegExp(`^sheet\\.png could not be drawn: the pictures it shows had whole paths of up to \\d+ characters while the run worked, past the 259 a path may have for the browser to open it on Windows: to have it, run again with a folder whose whole path takes ${most} characters at most\\.$`));
    assert.deepEqual([deep.sheet, deep.files], [null, ["01-home-desktop.png", "SCREENSHOTS.md", "manifest.json"]]);
    const fits = await shots(most);
    assert.deepEqual([fits.notes, fits.sheet.file, fits.files], [[], "sheet.png", ["01-home-desktop.png", "SCREENSHOTS.md", "manifest.json", "sheet.png"]]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The window here takes the phone's whole page alone, and its note names
// that size (see captureNote() in shots.js), where it named the window's
// device, "mobile", which the run did not ask for.
test("a window after the first that the browser did not open in time is named in its page's notes, and the run goes on", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "shots");
  const preload = path.join(root, "no-phone-window.js");
  fs.writeFileSync(
    preload,
    `const chrome = require(${JSON.stringify(path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/chrome"))});
const openTab = chrome.openTab;
chrome.openTab = async (browser, device, options) => {
  if (device.width === 360) throw Object.assign(new Error("The browser did not open a window in 60 s. The machine may be too busy: try again."), { reason: "the browser did not open a window in 60 s" });
  return openTab(browser, device, options);
};
`,
  );
  try {
    const run = await runCli([origin, "--pages", "1", "--sizes", "desktop,mobile-full", "--json", "--out", dir], { preload });
    assert.equal(run.status, 0, run.stderr);
    const [only] = JSON.parse(run.stdout).pages;
    assert.deepEqual(only.shots.map((shot) => shot.size), ["desktop"]);
    assert.deepEqual(only.notes, ["mobile-full could not be taken: the browser did not open a window in 60 s"]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A window after the first that the page answers with an error is left out,
// and its note names the sizes it takes and the page's answer (see
// captureNote() in shots.js), where it named the window's device, "mobile",
// for a window that takes the phone's whole page alone. The page answers
// the phone's browser with 503.
test("a window after the first that the page answers with an error is named by its sizes in its page's notes", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (/Android/.test(req.headers["user-agent"] || "")) return res.writeHead(503, { "Content-Type": "text/html; charset=utf-8" }).end(page("Busy", "<main><h1>Busy</h1></main>"));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", '<main><h1>Acme</h1><div style="height:1400px;background:rgb(0,120,200)"></div></main>'));
  });
  const root = tempDir();
  try {
    const dir = path.join(root, "shots");
    const { manifest } = await takeShots(`${origin}/`, { dir, pages: 1, sizes: "desktop,mobile-full", timeLimit: 100_000 });
    const [home] = manifest.pages;
    assert.deepEqual(home.shots.map((shot) => shot.size), ["desktop"], JSON.stringify(home.notes));
    assert.deepEqual(home.notes, ["mobile-full not taken: the page answered 503"]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A window after the first is named by the sizes it takes, " (dark)" after
// each in a dark window, in every note of it and in the line the run prints
// as it opens it, as a window left out is named (see captureNote() and
// others() in shots.js): the page it landed on, its waits and the files and
// pictures it lost were told under its device, "mobile" for a window that
// took the phone's whole page alone, a size the run had not asked for. The
// page sends the phone's browser to /m/ with a 302.
test("a window after the first is named by its sizes in every note of it and in the line printed as it opens", { skip: noBrowser, timeout: 120_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (req.url === "/" && /Android/.test(req.headers["user-agent"] || "")) return res.writeHead(302, { Location: "/m/" }).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", '<main><h1>Acme</h1><div style="height:1400px;background:rgb(0,120,200)"></div></main>'));
  });
  const root = tempDir();
  try {
    const lines = [];
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 1, sizes: "desktop,mobile-full", theme: "both", timeLimit: 100_000, log: (line) => lines.push(line) });
    const [home] = manifest.pages;
    assert.deepEqual(home.shots.map((shot) => shot.file), ["01-home-desktop.png", "01-home-mobile-full.png", "01-home-desktop-dark.png", "01-home-mobile-full-dark.png"], JSON.stringify(home.notes));
    // The two windows of the phone run side by side with the dark desktop's,
    // so their notes can come in either order.
    assert.deepEqual([...home.notes].sort(), [`mobile-full (dark): opened ${origin}/ and landed on ${origin}/m/`, `mobile-full: opened ${origin}/ and landed on ${origin}/m/`]);
    assert.deepEqual(lines.filter((line) => line.startsWith("01 home  ")).sort(), ["01 home  /", "01 home  desktop (dark)", "01 home  mobile-full", "01 home  mobile-full (dark)"]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A window after the first whose page did not answer before the run's time
// ran out is told as a window left out for time, with the words to give
// more, and the run's notes then say so too (see others() in shots.js), as
// a page the user named is: with a page that answered the phone after 58 s,
// a run given 60 s noted "mobile-full could not be taken: no answer in 57
// s", with no word of time, where a run given 150 s took it. The page here
// never answers the phone, and the run is loaded with a module that sets
// the time it has left to 8 s as the phone's window opens, so the page's
// wait ends with the run's time.
test("a window after the first that the run's time cut short says time ran out and to give more time", { skip: noBrowser, timeout: 120_000 }, async () => {
  const held = [];
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (/Android/.test(req.headers["user-agent"] || "")) return held.push(res);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", '<main><h1>Acme</h1><div style="height:1400px;background:rgb(0,120,200)"></div></main>'));
  });
  const root = tempDir();
  const preload = path.join(root, "late-phone.js");
  fs.writeFileSync(
    preload,
    `const { setTimeLimit } = require(${JSON.stringify(path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/time.js"))});
const chrome = require(${JSON.stringify(path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/chrome.js"))});
const open = chrome.openTab;
chrome.openTab = async (browser, device, options) => {
  if (device.width === 360 && !(options || {}).own) setTimeLimit(8_000);
  return open(browser, device, options);
};
`,
  );
  try {
    const out = path.join(root, "shots");
    const got = await preloadedRun(preload, [`${origin}/`, "--pages", "1", "--sizes", "desktop,mobile-full", "--timeout", "60", "--out", out]);
    assert.equal(got.status, 0, got.stderr.slice(-600));
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
    const [home] = manifest.pages;
    assert.deepEqual(home.shots.map((shot) => shot.file), ["01-home-desktop.png"], JSON.stringify(home.notes));
    // The phone's browser asked for the page, which never answered.
    assert.ok(held.length > 0, "the phone's request did not come");
    assert.deepEqual(home.notes, ["mobile-full not taken: time ran out; give more with --timeout"]);
    const more = "Time ran out before every size was taken whole; give more with --timeout.";
    assert.ok(manifest.notes.includes(more), JSON.stringify(manifest.notes));
    assert.ok(got.stdout.includes(`Note    ${more}`), got.stdout.slice(-600));
  } finally {
    for (const res of held) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A window after the first whose page gives no answer in the whole time a
// page has to answer, 60 s, is told so in its own words, and the run's notes
// say nothing of its time, however little of it is left by then (see
// others() in shots.js): told by the time left as it failed, a window that
// started with less than 60 s and a window's part of the run left, as this
// one, read "time ran out; give more with --timeout", which more time would
// not have mended. The page never answers the phone, and the run's time is
// set to 70 s as the phone's window opens, so the page's wait has its whole
// minute and ends with about 10 s of the run left, less than the 22.2 s a
// run given 100 s keeps for a window (see reserveOf() in shots.js).
test("a window after the first whose page gives no answer in the whole minute says so, not that time ran out", { skip: noBrowser, timeout: 200_000 }, async () => {
  const held = [];
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (/Android/.test(req.headers["user-agent"] || "")) return held.push(res);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", '<main><h1>Acme</h1><div style="height:1400px;background:rgb(0,120,200)"></div></main>'));
  });
  const root = tempDir();
  try {
    const opens = (line) => line === "01 home  mobile-full" && setTimeLimit(70_000);
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 1, sizes: "desktop,mobile-full", timeLimit: 100_000, log: opens });
    const [home] = manifest.pages;
    assert.deepEqual(home.shots.map((shot) => shot.file), ["01-home-desktop.png"], JSON.stringify(home.notes));
    // The phone's browser asked for the page, which never answered.
    assert.ok(held.length > 0, "the phone's request did not come");
    assert.deepEqual(home.notes, ["mobile-full could not be taken: no answer in 60 s"]);
    assert.deepEqual(manifest.notes, []);
  } finally {
    setTimeLimit(120_000);
    for (const res of held) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page the tour picked that could not be opened for a reason of its own
// late in the run is left out with that reason, as at any other time (see
// takeShots() in shots.js): told by the time left as it failed, one that
// failed in the run's last 30 s was not among the pages left out, and the
// run said only "Time ran out after 1 page; give more with --timeout.". The
// home page links to /pricing, which answers a second late with a file to
// download, and the run's time is set to a moment more than 30 s as the run
// opens /pricing, so it fails with less than 30 s left. No other page is
// left to open then, so the run says nothing of its time.
test("a page the tour picked that fails on its own late in the run is left out with its reason, not for time", { skip: noBrowser, timeout: 150_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (req.url === "/pricing") return void setTimeout(() => res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="x.bin"' }).end("x"), 1_000);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", '<main><h1>Acme</h1><p><a href="/pricing">Pricing</a></p><div style="height:1400px;background:rgb(0,120,200)"></div></main>'));
  });
  const root = tempDir();
  try {
    const opens = (line) => line === `Opening ${origin}/pricing` && setTimeLimit(30_300);
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 2, sizes: "desktop", timeLimit: 150_000, log: opens });
    assert.deepEqual(manifest.pages.map((p) => p.url), [`${origin}/`]);
    assert.deepEqual(manifest.skipped, [{ url: `${origin}/pricing`, reason: "a file to download instead of a page" }]);
    assert.deepEqual(manifest.notes, []);
  } finally {
    setTimeLimit(120_000);
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The home page's version in the language asked for, and a page the tour
// picked, whose answer the run's time ran out on are told as left out for
// time, by what their failure says (cut, see waitOf() in chrome.js), as a
// window and a --page are (see takeShots() in shots.js). Neither answers
// here, and the run's time is set to 8 s as the run opens it. The home page
// also links /about, which the tour would open after /pricing, so the tour
// still has a page to open as it stops: it says once that time ran out, and
// opens nothing more, where a tour that went on to its next page would say
// it twice.
test("the home page's version in the language asked for and a page the tour picked whose answer the run's time ran out on are told as left out for time", { skip: noBrowser, timeout: 150_000 }, async () => {
  const held = [];
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (req.url === "/tr/" || req.url === "/pricing" || req.url === "/about") return void held.push([req.url, res]);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", '<main><h1>Acme</h1><p><a href="/pricing">Pricing</a> <a href="/about">About</a></p><div style="height:1400px;background:rgb(0,120,200)"></div></main>', { head: '<link rel="alternate" hreflang="tr" href="/tr/">' }));
  });
  const root = tempDir();
  const ranOut = "Time ran out after 1 page; give more with --timeout.";
  try {
    const turkish = await takeShots(`${origin}/`, { dir: path.join(root, "tr"), pages: 2, lang: "tr", sizes: "desktop", timeLimit: 100_000, log: (line) => line === `Opening its tr version, ${origin}/tr/` && setTimeLimit(8_000) });
    assert.deepEqual(turkish.manifest.pages.map((p) => p.url), [`${origin}/`]);
    assert.deepEqual(turkish.manifest.notes, [`The home page names its tr version at ${origin}/tr/, which was left out (time ran out; give more with --timeout), and the home page was taken with tr as the browser's language.`, ranOut]);
    const picked = await takeShots(`${origin}/`, { dir: path.join(root, "picked"), pages: 2, sizes: "desktop", timeLimit: 100_000, log: (line) => line === `Opening ${origin}/pricing` && setTimeLimit(8_000) });
    assert.deepEqual(picked.manifest.pages.map((p) => p.url), [`${origin}/`]);
    assert.deepEqual(picked.manifest.skipped, []);
    assert.deepEqual(picked.manifest.notes, [ranOut]);
    // Each was asked for, and never answered; /about was not asked for.
    assert.deepEqual([...new Set(held.map(([url]) => url))].sort(), ["/pricing", "/tr/"]);
  } finally {
    setTimeLimit(120_000);
    for (const [, res] of held) res.destroy();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page opened after the one the run starts at that has no time left for
// its first capture takes no screenshot of its own, and is left out for time
// as one whose answer the run's time ran out on is (see firstLeftOut() in
// takeShots()): the home page's version in the language asked for, a --page
// and a page the tour picked. Each answers at once, and the run's time is set
// to 3 s as the run opens it, less than the 5 s a first capture needs. Kept
// with no screenshot, the version took the place of the home page, whose
// screenshot had been taken, and the run failed saying no page could be
// captured; the --page and the page the tour picked were saved with no files.
// The home page also links /about, which the tour would open after /pricing,
// so the tour still has a page to open as it stops: it says once that time
// ran out, and opens nothing more, where a tour that went on to its next
// page would say it twice.
test("a page opened after the one the run starts at with no time left for its first capture is left out for time: the home page's version in the language asked for, a --page and a page the tour picked", { skip: noBrowser, timeout: 150_000 }, async () => {
  const served = [];
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    const html = { "Content-Type": "text/html; charset=utf-8" };
    if (["/tr/", "/p2", "/pricing", "/about"].includes(req.url)) {
      served.push(req.url);
      return res.writeHead(200, html).end(page(`Acme ${req.url}`, `<main><h1>Acme ${req.url}</h1><div style="height:1400px;background:rgb(200,0,0)"></div></main>`));
    }
    res.writeHead(200, html).end(page("Acme", '<main><h1>Acme</h1><p><a href="/pricing">Pricing</a> <a href="/about">About</a></p><div style="height:1400px;background:rgb(0,120,200)"></div></main>', { head: '<link rel="alternate" hreflang="tr" href="/tr/">' }));
  });
  const root = tempDir();
  const ranOut = "Time ran out after 1 page; give more with --timeout.";
  const at = (opening) => (line) => line === opening && setTimeLimit(3_000);
  try {
    const turkish = await takeShots(`${origin}/`, { dir: path.join(root, "tr"), pages: 2, lang: "tr", sizes: "desktop", timeLimit: 100_000, log: at(`Opening its tr version, ${origin}/tr/`) });
    assert.deepEqual(turkish.manifest.pages.map((p) => [p.url, p.shots.map((shot) => shot.file)]), [[`${origin}/`, ["01-home-desktop.png"]]]);
    assert.deepEqual(turkish.manifest.notes, [`The home page names its tr version at ${origin}/tr/, which was left out (time ran out; give more with --timeout), and the home page was taken with tr as the browser's language.`, ranOut]);
    const asked = await takeShots(`${origin}/`, { dir: path.join(root, "page"), pages: 1, extra: ["/p2"], sizes: "desktop", timeLimit: 100_000, log: at(`Opening ${origin}/p2`) });
    assert.deepEqual(asked.manifest.pages.map((p) => p.url), [`${origin}/`]);
    assert.deepEqual(asked.manifest.notes, [`${origin}/p2 was asked for but not taken: time ran out; give more with --timeout.`]);
    assert.deepEqual(asked.manifest.skipped, []);
    const picked = await takeShots(`${origin}/`, { dir: path.join(root, "picked"), pages: 2, sizes: "desktop", timeLimit: 100_000, log: at(`Opening ${origin}/pricing`) });
    assert.deepEqual(picked.manifest.pages.map((p) => p.url), [`${origin}/`]);
    assert.deepEqual(picked.manifest.skipped, []);
    assert.deepEqual(picked.manifest.notes, [ranOut]);
    // Each was opened and answered: the run's time ran out on its first
    // capture, not on its answer. /about was not asked for.
    assert.deepEqual([...new Set(served)], ["/tr/", "/p2", "/pricing"]);
  } finally {
    setTimeLimit(120_000);
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A run whose address given is opened with no time left for its first
// capture fails, and leaves an earlier run as it was, as one with no time
// left to open it does (see firstLeftOut() in takeShots()): kept with no
// screenshot, the address given counted as a page the user named taken, so
// the run ended with 0 and put the home page alone in the place of the
// earlier run's screenshot of the address given. The run is loaded with a
// module that sets its time to 3 s as the address given is opened, once the
// wait for its answer is set (see navigate() in chrome.js), so the page
// answers in its time and its first capture has none left.
test("a run whose address given is opened with no time left for its first capture fails and leaves the earlier run as it was", { skip: noBrowser, timeout: 150_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const served = [];
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (req.url === "/pricing") served.push(req.url);
    const pricing = req.url === "/pricing";
    res.writeHead(200, html).end(page(pricing ? "Pricing | Acme" : "Acme", `<main><h1>${pricing ? "Pricing" : "Acme"}</h1><p><a href="/pricing">Pricing</a></p><div style="height:1400px;background:rgb(0,160,0)"></div></main>`));
  });
  const root = tempDir();
  const dir = path.join(root, "shots");
  const preload = path.join(root, "late-given.js");
  fs.writeFileSync(
    preload,
    `const { setTimeLimit } = require(${JSON.stringify(path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/time.js"))});
const chrome = require(${JSON.stringify(path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/chrome.js"))});
const open = chrome.openTab;
chrome.openTab = async (...args) => {
  const tab = await open(...args);
  const send = tab.send;
  tab.send = (method, params = {}, ...rest) => {
    if (method === "Page.navigate" && params.url === ${JSON.stringify(`${origin}/pricing`)}) setTimeLimit(3_000);
    return send.call(tab, method, params, ...rest);
  };
  return tab;
};
`,
  );
  try {
    const earlier = await runCli([`${origin}/pricing`, "--pages", "1", "--sizes", "desktop", "--out", dir]);
    assert.equal(earlier.status, 0, earlier.stderr);
    const before = snapshot(dir);
    assert.ok(before["01-pricing-desktop.png"], Object.keys(before).join(", "));
    const answered = served.length;
    const late = await runCli([`${origin}/pricing`, "--pages", "2", "--sizes", "desktop", "--out", dir], { preload });
    assert.equal(late.status, 1, late.stdout);
    assert.equal(late.stderr.trim().split("\n").pop(), `easyscreenshotkit: ${origin}/pricing was asked for but not taken: time ran out; give more with --timeout. No screenshots were saved.`);
    assert.deepEqual(snapshot(dir), before);
    // The address given was opened and answered in the second run too.
    assert.ok(served.length > answered, `${served.length} requests for /pricing`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page opened after the one the run starts at whose first screen the
// browser sends back no picture for takes no screenshot of its own, and is
// left out with those words, as a page that could not be opened is (see
// firstLeftOut() in takeShots()): a --page, the address given, which then
// fails the run, the home page's version in the language asked for and a
// page the tour picked. Kept with no screenshot, the --page and the address
// given counted as pages the user named taken, the version took the home
// page's place and the run failed saying no page could be captured, and the
// page the tour picked was saved with no files. The runs are loaded with a
// module that answers each screenshot of the whole screen of a tab opened at
// /p2 or /pricing with no picture, as the module of the test of a first
// screen with no picture in shots-pages.test.js does for every tab.
test("a page opened after the one the run starts at whose first screen the browser sends no picture for is left out with those words: a --page, the address given, the home page's version in the language asked for and a page the tour picked", { skip: noBrowser, timeout: 240_000 }, async () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    if (req.url === "/p2" || req.url === "/pricing") return res.writeHead(200, html).end(page(`Acme ${req.url}`, `<main><h1>Acme ${req.url}</h1><div style="height:1400px;background:rgb(200,0,0)"></div></main>`));
    res.writeHead(200, html).end(page("Acme", '<main><h1>Acme</h1><p><a href="/pricing">Pricing</a></p><div style="height:1400px;background:rgb(0,120,200)"></div></main>', { head: '<link rel="alternate" hreflang="tr" href="/p2">' }));
  });
  const root = tempDir();
  const preload = path.join(root, "blank-later.js");
  fs.writeFileSync(
    preload,
    `const chrome = require(${JSON.stringify(path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/chrome.js"))});
const open = chrome.openTab;
chrome.openTab = async (...args) => {
  const tab = await open(...args);
  if ((args[2] || {}).own) return tab;
  const send = tab.send;
  let blank = false;
  tab.send = async (method, params = {}, ...rest) => {
    if (method === "Page.navigate") blank = /\\/(p2|pricing)$/.test(params.url || "");
    if (blank && method === "Page.captureScreenshot" && !params.clip) return { data: "" };
    return send.call(tab, method, params, ...rest);
  };
  return tab;
};
`,
  );
  const words = "the browser sent back no picture";
  const manifestOf = (out) => JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
  const pagesOf = (out) => manifestOf(out).pages.map((p) => [p.url, p.shots.map((shot) => shot.file)]);
  try {
    const one = path.join(root, "page");
    const asked = await preloadedRun(preload, [`${origin}/`, "--pages", "1", "--page", "/p2", "--sizes", "desktop", "--timeout", "60", "--out", one]);
    assert.equal(asked.status, 0, asked.stderr.slice(-600));
    assert.deepEqual(pagesOf(one), [[`${origin}/`, ["01-home-desktop.png"]]]);
    assert.deepEqual(manifestOf(one).notes, [`${origin}/p2 was asked for but not taken: ${words}.`]);
    assert.deepEqual(manifestOf(one).skipped, [{ url: `${origin}/p2`, reason: words }]);
    const given = await preloadedRun(preload, [`${origin}/p2`, "--pages", "2", "--sizes", "desktop", "--timeout", "60", "--out", path.join(root, "given")]);
    assert.equal(given.status, 1, given.stdout.slice(-600));
    assert.equal(given.stderr.trim().split("\n").pop(), `easyscreenshotkit: ${origin}/p2 was asked for but not taken: ${words}. No screenshots were saved.`);
    // A tour has room for a page it picked only with a minute of the run
    // left (see takeShots()).
    const tour = path.join(root, "tour");
    const toured = await preloadedRun(preload, [`${origin}/`, "--pages", "2", "--lang", "tr", "--sizes", "desktop", "--timeout", "120", "--out", tour], { killMs: 150_000 });
    assert.equal(toured.status, 0, toured.stderr.slice(-600));
    assert.deepEqual(pagesOf(tour), [[`${origin}/`, ["01-home-desktop.png"]]]);
    assert.deepEqual(manifestOf(tour).notes, [`The home page names its tr version at ${origin}/p2, which was left out (${words}), and the home page was taken with tr as the browser's language.`]);
    assert.deepEqual(manifestOf(tour).skipped.filter((skip) => skip.url === `${origin}/pricing`), [{ url: `${origin}/pricing`, reason: words }]);
    // One whose whole page is taken, as a whole page's screens clip a part
    // of it, has a screenshot of its own: it is kept, with the note.
    const both = path.join(root, "both");
    const kept = await preloadedRun(preload, [`${origin}/`, "--pages", "1", "--page", "/p2", "--sizes", "desktop,full", "--timeout", "60", "--out", both]);
    assert.equal(kept.status, 0, kept.stderr.slice(-600));
    assert.deepEqual(pagesOf(both), [[`${origin}/`, ["01-home-desktop.png", "01-home-full.png"]], [`${origin}/p2`, ["02-p2-full.png"]]]);
    assert.deepEqual(manifestOf(both).pages[1].notes, [`desktop could not be taken: ${words}`]);
    assert.deepEqual(manifestOf(both).notes, []);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A --page whose first window takes only a capture for a web app manifest
// takes no screenshot of its own, and is left out for the words of its own
// size's capture, in a sentence that ends once (see firstLeftOut() and
// notTakenWords() in takeShots()). The run is loaded with a module that has
// a tab opened at /p2 lose the kit's world once it moves the pointer out of
// the way for its first capture, as the module of the test of a whole page
// whose scripts reach no world of the kit's in shots-pages.test.js does for
// every tab: with --sizes full --pwa its window takes the wide capture for
// the manifest, and its whole page fails. Kept so, the page was saved with
// no files and counted as a page the user named taken, and its note would
// have ended in two full stops, as the words for a world of the kit's not
// reached are a sentence.
test("a --page whose first window takes only a capture for a manifest is left out for its own size, in a sentence that ends once", { skip: noBrowser, timeout: 150_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(`Acme ${req.url}`, `<main><h1>Acme ${req.url}</h1><div style="height:1400px;background:rgb(0,120,200)"></div></main>`));
  });
  const root = tempDir();
  const preload = path.join(root, "split-p2.js");
  fs.writeFileSync(
    preload,
    `const chrome = require(${JSON.stringify(path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/chrome.js"))});
const open = chrome.openTab;
chrome.openTab = async (...args) => {
  const tab = await open(...args);
  if ((args[2] || {}).own) return tab;
  const send = tab.send;
  let p2 = false;
  let split = false;
  tab.send = async (method, params = {}, ...rest) => {
    if (method === "Page.navigate") p2 = /\\/p2$/.test(params.url || "");
    if (p2 && split && method === "Runtime.evaluate" && params.contextId) throw new Error("Cannot find context with specified id");
    if (p2 && method === "Input.dispatchMouseEvent" && params.type === "mouseMoved") split = true;
    return send.call(tab, method, params, ...rest);
  };
  return tab;
};
`,
  );
  const words = "The page moved to another document each time easyscreenshotkit asked it something.";
  try {
    const out = path.join(root, "shots");
    const run = await preloadedRun(preload, [`${origin}/`, "--pages", "1", "--page", "/p2", "--sizes", "full", "--pwa", "--timeout", "120", "--out", out], { killMs: 140_000 });
    assert.equal(run.status, 0, run.stderr.slice(-600));
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.pages.map((p) => [p.url, p.shots.map((shot) => shot.file)]), [[`${origin}/`, ["01-home-full.png"]]]);
    assert.ok(manifest.notes.includes(`${origin}/p2 was asked for but not taken: ${words}`), JSON.stringify(manifest.notes));
    assert.deepEqual(manifest.skipped, [{ url: `${origin}/p2`, reason: words }]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A page whose first window takes no screenshot of its own is told by the
// first capture the window left out for the run's time that holds one of
// its own sizes, else by the first that holds one (see leftForPage() in
// shots.js): a --page, the address given and the page the run starts at.
// With --sizes full --pwa a window takes the wide capture for the manifest
// and then the whole page. Every run is loaded with a module.
// In the first three it answers the first capture that clips a part of the
// page in a tab opened at the path it is given, the wide one at 1.2x (see
// takeOpen()), with no picture, and sets the run's time to 3 s as it does,
// less than the 5 s a first capture needs, so the whole page is left out for
// time. Told by the first capture left out, a --page was left out for "the
// browser sent back no picture" and listed among the pages left out, with no
// word of --timeout, the address given failed the run in those words, and
// the run that captured no page named pwa-wide in its last line. In the
// fourth run, with --sizes desktop,full, it answers the --page's first
// screen, which clips nothing, and its whole page is then left out for time:
// the size left out for time speaks for the page, which is told that a
// longer --timeout would take it, as calls 39 (1) and 40 (1) ask. Told by
// the first of its own sizes, the --page was left out for "the browser sent
// back no picture", with no word of --timeout. In the
// fifth to the seventh it blanks no capture and sets the run's time to 3 s as
// the tab opens the path, so the window has no time for its first capture
// and leaves every size it holds out together, in one entry for time (see
// takeOpen()), which holds a size of the page's own and so speaks for the
// page wherever that size stands in it: with --sizes full --pwa the whole
// page after the wide capture, for a --page and for the page the run starts
// at, and with --sizes desktop --pwa the first screen before it, for the page
// the run starts at. A copy of the kit in which an entry spoke for the page
// only where all its sizes were the page's own kept the --page among the
// pages taken, with no files, and ended the run that captured no page with
// "Cannot read properties of undefined (reading 'sizes')"; one that read
// only an entry's last size ended the seventh run so. In the last two, with
// --sizes mobile-full --pwa, the phone's window takes the narrow capture for
// the manifest and then the phone's whole page (see addPwaShots()), so a
// page's first window starts with the narrow capture. The module answers it,
// the phone's screen, which clips nothing, with no picture and sets the
// run's time to 3 s, so the whole page is left out for time: the narrow
// capture does not speak for the page either, for a --page and for the page
// the run starts at. A copy in which only the wide capture was kept from
// speaking for the page passed the first seven runs, left the --page out for
// "the browser sent back no picture" and named pwa-narrow in the last line
// of the run that captured no page.
test("a page whose first window takes no screenshot of its own is told by its own sizes, not by a capture for a manifest: a --page, the address given and the page the run starts at", { skip: noBrowser, timeout: 240_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt" || req.url === "/sitemap.xml") return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(`Acme ${req.url}`, `<main><h1>Acme ${req.url}</h1><div style="height:1400px;background:rgb(0,120,200)"></div></main>`));
  });
  const root = tempDir();
  const preload = path.join(root, "first-left.js");
  fs.writeFileSync(
    preload,
    `const { setTimeLimit } = require(${JSON.stringify(path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/time.js"))});
const chrome = require(${JSON.stringify(path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib/chrome.js"))});
const open = chrome.openTab;
const at = process.env.EASYSCREENSHOTKIT_TEST_AT;
const how = process.env.EASYSCREENSHOTKIT_TEST_HOW;
let done = false;
chrome.openTab = async (...args) => {
  const tab = await open(...args);
  if ((args[2] || {}).own) return tab;
  const send = tab.send;
  let here = false;
  tab.send = async (method, params = {}, ...rest) => {
    if (method === "Page.navigate") {
      here = new URL(params.url || "about:blank").pathname === at;
      if (here && !done && how === "open") {
        done = true;
        setTimeLimit(3_000);
      }
    }
    if (here && !done && method === "Page.captureScreenshot" && Boolean(params.clip) === (how === "clip")) {
      done = true;
      setTimeLimit(3_000);
      return { data: "" };
    }
    return send.call(tab, method, params, ...rest);
  };
  return tab;
};
`,
  );
  const timeWords = "time ran out; give more with --timeout";
  const words = "the browser sent back no picture";
  const manifestOf = (out) => JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
  const pagesOf = (out) => manifestOf(out).pages.map((p) => [p.url, p.shots.map((shot) => shot.file)]);
  // how: "clip" blanks the first capture that clips a part of the page,
  // "screen" the first that clips nothing, and "open" none, with the time
  // set as the tab opens the path.
  const run = (at, how, args) => preloadedRun(preload, [...args, "--timeout", "60"], { env: { ...process.env, EASYSCREENSHOTKIT_TEST_AT: at, EASYSCREENSHOTKIT_TEST_HOW: how } });
  try {
    const one = path.join(root, "page");
    const asked = await run("/p2", "clip", [`${origin}/`, "--pages", "1", "--page", "/p2", "--sizes", "full", "--pwa", "--out", one]);
    assert.equal(asked.status, 0, asked.stderr.slice(-600));
    assert.deepEqual(pagesOf(one), [[`${origin}/`, ["01-home-full.png"]]]);
    // The home page's window for the narrow capture can be under way as the
    // time is set, so the run may also say that time ran out before every
    // size was taken.
    assert.ok(manifestOf(one).notes.includes(`${origin}/p2 was asked for but not taken: ${timeWords}.`), JSON.stringify(manifestOf(one).notes));
    assert.deepEqual(manifestOf(one).skipped, []);
    const given = await run("/p2", "clip", [`${origin}/p2`, "--pages", "2", "--sizes", "full", "--pwa", "--out", path.join(root, "given")]);
    assert.equal(given.status, 1, given.stdout.slice(-600));
    assert.equal(given.stderr.trim().split("\n").pop(), `easyscreenshotkit: ${origin}/p2 was asked for but not taken: ${timeWords}. No screenshots were saved.`);
    const start = await run("/", "clip", [`${origin}/`, "--pages", "1", "--sizes", "full", "--pwa", "--out", path.join(root, "start")]);
    assert.equal(start.status, 1, start.stdout.slice(-600));
    assert.equal(start.stderr.trim().split("\n").pop(), `easyscreenshotkit: No page could be captured: full not taken on ${origin}/: ${timeWords}.`);
    const both = path.join(root, "both");
    const first = await run("/p2", "screen", [`${origin}/`, "--pages", "1", "--page", "/p2", "--sizes", "desktop,full", "--out", both]);
    assert.equal(first.status, 0, first.stderr.slice(-600));
    assert.deepEqual(pagesOf(both), [[`${origin}/`, ["01-home-desktop.png", "01-home-full.png"]]]);
    assert.ok(manifestOf(both).notes.includes(`${origin}/p2 was asked for but not taken: ${timeWords}.`), JSON.stringify(manifestOf(both).notes));
    assert.ok(!manifestOf(both).notes.some((note) => note.includes(words)), JSON.stringify(manifestOf(both).notes));
    assert.deepEqual(manifestOf(both).skipped, []);
    const late = path.join(root, "late");
    const lateAsked = await run("/p2", "open", [`${origin}/`, "--pages", "1", "--page", "/p2", "--sizes", "full", "--pwa", "--out", late]);
    assert.equal(lateAsked.status, 0, lateAsked.stderr.slice(-600));
    assert.deepEqual(pagesOf(late), [[`${origin}/`, ["01-home-full.png"]]]);
    assert.ok(manifestOf(late).notes.includes(`${origin}/p2 was asked for but not taken: ${timeWords}.`), JSON.stringify(manifestOf(late).notes));
    assert.deepEqual(manifestOf(late).skipped, []);
    const lateStart = await run("/", "open", [`${origin}/`, "--pages", "1", "--sizes", "full", "--pwa", "--out", path.join(root, "late-start")]);
    assert.equal(lateStart.status, 1, lateStart.stdout.slice(-600));
    assert.equal(lateStart.stderr.trim().split("\n").pop(), `easyscreenshotkit: No page could be captured: pwa-wide and full not taken on ${origin}/: ${timeWords}.`);
    const screenFirst = await run("/", "open", [`${origin}/`, "--pages", "1", "--sizes", "desktop", "--pwa", "--out", path.join(root, "screen-first")]);
    assert.equal(screenFirst.status, 1, screenFirst.stdout.slice(-600));
    assert.equal(screenFirst.stderr.trim().split("\n").pop(), `easyscreenshotkit: No page could be captured: desktop and pwa-wide not taken on ${origin}/: ${timeWords}.`);
    const narrow = path.join(root, "narrow");
    const narrowAsked = await run("/p2", "screen", [`${origin}/`, "--pages", "1", "--page", "/p2", "--sizes", "mobile-full", "--pwa", "--out", narrow]);
    assert.equal(narrowAsked.status, 0, narrowAsked.stderr.slice(-600));
    assert.deepEqual(pagesOf(narrow), [[`${origin}/`, ["01-home-mobile-full.png"]]]);
    assert.ok(manifestOf(narrow).notes.includes(`${origin}/p2 was asked for but not taken: ${timeWords}.`), JSON.stringify(manifestOf(narrow).notes));
    assert.deepEqual(manifestOf(narrow).skipped, []);
    const narrowStart = await run("/", "screen", [`${origin}/`, "--pages", "1", "--sizes", "mobile-full", "--pwa", "--out", path.join(root, "narrow-start")]);
    assert.equal(narrowStart.status, 1, narrowStart.stdout.slice(-600));
    assert.equal(narrowStart.stderr.trim().split("\n").pop(), `easyscreenshotkit: No page could be captured: mobile-full not taken on ${origin}/: ${timeWords}.`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A tab that crashes answers nothing more. On the first page opened the run
// has no page and fails at once, in a whole sentence; on a --page or a window
// after the first it costs that page or window, named in the notes. The
// server kills the tab's page when the tab asks it for what it holds back: a
// picture that holds up the load event, or the data a view waits for.
const HELD_BACK = "/held-back";

// A page that crashes as its tab opens can be gone before the tab's own
// session is told of crashes, and answers nothing after: the browser says so
// itself (Target.targetCrashed), of the kit's own pages and of a site's.
// Until 0.2.0 a run waited 60 s and said that the browser had opened no
// window, as on GitHub's Ubuntu 26.04 (2026-12-22, with a Chrome newer than
// 155). The browser sits behind a relay that holds the kit's own call to
// attach to the tab until it has crashed the tab's page, as the system can
// end one for its memory, and passes on neither what the tab's session says
// after that, its crash included, which Chrome 155 tells there too, nor an
// answer of its.
test("a tab whose page crashes as it opens is said to have crashed, at once", { skip: noBrowser || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 200_000 }, async () => {
  const root = tempDir();
  const script = path.join(root, "relay.js");
  fs.writeFileSync(
    script,
    `"use strict";
const fs = require("fs");
const { spawn } = require("child_process");
const child = spawn(${JSON.stringify(findChrome())}, process.argv.slice(2), { stdio: ["ignore", "inherit", "inherit", "pipe", "pipe"] });
const fromKit = fs.createReadStream(null, { fd: 3 });
const toKit = fs.createWriteStream(null, { fd: 4 });
for (const stream of [fromKit, toKit, child.stdio[3], child.stdio[4]]) stream.on("error", () => {});
const split = (stream, take) => {
  let held = Buffer.alloc(0);
  stream.on("data", (chunk) => {
    held = Buffer.concat([held, chunk]);
    for (let at; (at = held.indexOf(0)) >= 0; held = held.subarray(at + 1)) take(held.subarray(0, at).toString());
  });
};
const send = (msg) => child.stdio[3].write(JSON.stringify(msg) + "\\0");
const ID = 2000000000;
// The kit's call to attach, held until the page has crashed; the relay's own
// session there; and the ids of the kit's calls that attach it after that,
// with the sessions they gave it.
let waiting = "";
let session = "";
const late = new Set();
const dead = new Set();
split(fromKit, (text) => {
  const msg = JSON.parse(text);
  if (msg.method !== "Target.attachToTarget" || !fs.existsSync(${JSON.stringify(path.join(root, "crash"))})) return void child.stdio[3].write(text + "\\0");
  waiting = text;
  late.add(msg.id);
  send({ id: ID, method: "Target.attachToTarget", params: { targetId: msg.params.targetId, flatten: true } });
});
split(child.stdio[4], (text) => {
  const msg = JSON.parse(text);
  if (msg.id === ID) {
    session = msg.result.sessionId;
    send({ id: ID + 1, sessionId: session, method: "Inspector.enable" });
    return send({ id: ID + 2, sessionId: session, method: "Page.crash" });
  }
  if (msg.id > ID) return;
  if (msg.method === "Target.attachedToTarget" && waiting) return;
  if (msg.sessionId && msg.sessionId === session) {
    if (msg.method === "Inspector.targetCrashed" && waiting) child.stdio[3].write(waiting + "\\0");
    if (msg.method === "Inspector.targetCrashed") waiting = "";
    return;
  }
  if (late.has(msg.id) && msg.result) dead.add(msg.result.sessionId);
  if (dead.has(msg.sessionId)) return;
  toKit.write(text + "\\0");
});
fromKit.on("end", () => child.stdio[3].end());
child.on("exit", (code) => process.exit(code === null ? 1 : code));
`,
  );
  const wrapper = path.join(root, "chrome");
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${sh(process.execPath)} ${sh(script)} "$@"\n`, { mode: 0o755 });
  const before = process.env.CHROME_PATH;
  process.env.CHROME_PATH = wrapper;
  setTimeLimit(150_000);
  let chrome;
  try {
    chrome = await launch();
    // The browser's start has tabs of its own: each one from here on.
    fs.writeFileSync(path.join(root, "crash"), "");
    for (const own of [true, false]) {
      const asked = Date.now();
      await assert.rejects(openTab(chrome, DEVICES.desktop, { own }), { message: CRASHED });
      assert.ok(Date.now() - asked < 30_000, `said after ${Date.now() - asked} ms`);
      chrome.guard = await guardFor("https://acme.example/");
    }
  } finally {
    if (chrome) await chrome.close();
    if (before === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = before;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a tab that crashes fails the run on its first page and is named in the notes on a --page or a later window", { skip: noBrowser || (process.platform !== "linux" && "the browser's processes are read from /proc"), timeout: 200_000 }, async () => {
  let hold = null;
  let homeHeld = false;
  const { server, origin } = await serve((req, res) => {
    const html = (body) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
    if (req.url === "/") return html(page("Acme", `<h1>Acme</h1><p><a href="/about">About</a></p>${homeHeld ? `<img src="${HELD_BACK}" width="100" height="100">` : ""}`));
    if (req.url === "/deep") return html(page("Deep", '<h1>Deep</h1><p><a href="/about">About</a></p>'));
    if (req.url === "/picture") return html(page("Picture", `<h1>Picture</h1><img src="${HELD_BACK}" width="100" height="100">`));
    if (req.url === "/app/") return html(page("App", `<h1>App</h1><script>fetch("${HELD_BACK}");</script>`));
    if (req.url === HELD_BACK) {
      if (hold && hold(req)) return;
      return res.writeHead(204).end();
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const dir = path.join(root, "shots");
  // The CLI, its tab's page killed once it asks for what is held back and
  // when says so. seconds: from the kill to the end of the run. The kill
  // ends every renderer of the browser, those it started ahead for the
  // pages to come among them (five as it starts, here), so the run is held
  // still meanwhile, until the browser has seen each of them end: a tab the
  // run opened the moment it heard of the crash was given one of those
  // before the browser had seen it end, and crashed in its turn, which
  // failed the run where the case had the run go on.
  const run = (args, when = () => true) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, ...args]);
      let stdout = "";
      let stderr = "";
      let killedAt = 0;
      hold = (req) => {
        if (killedAt || !when(req)) return false;
        killedAt = Date.now();
        const killed = descendants(child.pid).filter(({ args: line }) => /--type=renderer/.test(line)).map(({ pid }) => pid);
        process.kill(child.pid, "SIGSTOP");
        for (const pid of killed) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {
            // Gone already.
          }
        }
        const until = Date.now() + 5_000;
        const resume = () => {
          if (killed.some((pid) => fs.existsSync(`/proc/${pid}`)) && Date.now() < until) return void setTimeout(resume, 20);
          setTimeout(() => process.kill(child.pid, "SIGCONT"), 300);
        };
        resume();
        return true;
      };
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => {
        hold = null;
        resolve({ status, stdout, stderr, killed: killedAt > 0, seconds: (Date.now() - killedAt) / 1000 });
      });
    });
  const manifestOf = (at) => JSON.parse(fs.readFileSync(path.join(at, "manifest.json"), "utf8"));
  try {
    await takeShots(origin, { dir, pages: 1, sizes: "desktop", timeLimit: 100_000 });
    const before = snapshot(dir);
    // The first page: a load event that will not come, and a view's data
    // that will not come. Neither its 20 s nor its 10 s are waited out.
    for (const [address, limit] of [[`${origin}/picture`, 15], [`${origin}/app/#/today`, 8]]) {
      const crashed = await run([address, "--pages", "1", "--sizes", "desktop", "--out", dir]);
      assert.ok(crashed.killed, crashed.stderr);
      assert.equal(crashed.status, 1, crashed.stdout + crashed.stderr);
      assert.match(crashed.stderr, /^easyscreenshotkit: The browser's tab crashed in the middle of the run, so no screenshots were saved\.$/m);
      // The run ended 0.7 to 0.9 s after the kill here (a load of about 20), so
      // 15 s and 8 s hold on a machine ten times slower, where a run that waited
      // out its window or its page took longer than each.
      assert.ok(crashed.seconds < limit, `${address}: ${crashed.seconds} s after the kill`);
      assert.deepEqual(snapshot(dir), before, address);
    }
    // A home page the run chose to open by itself: left out, as one that
    // cannot be opened, and the run starts at the address given.
    homeHeld = true;
    const deep = path.join(root, "deep");
    const home = await run([`${origin}/deep`, "--pages", "2", "--sizes", "desktop", "--out", deep]);
    homeHeld = false;
    assert.ok(home.killed, home.stderr);
    assert.equal(home.status, 0, home.stderr);
    assert.deepEqual(manifestOf(deep).pages.map((p) => p.slug), ["deep"]);
    assert.deepEqual(manifestOf(deep).skipped[0], { url: `${origin}/`, reason: "could not be opened: the browser's tab crashed" });
    // A --page: named in the notes and left out, and the run goes on.
    const asked = path.join(root, "asked");
    const named = await run([origin, "--pages", "1", "--page", "/app/#/today", "--sizes", "desktop", "--out", asked]);
    assert.ok(named.killed, named.stderr);
    assert.equal(named.status, 0, named.stderr);
    const reason = "could not be opened: the browser's tab crashed";
    assert.deepEqual(manifestOf(asked).pages.map((p) => p.slug), ["home"]);
    assert.deepEqual(manifestOf(asked).skipped, [{ url: `${origin}/app/#/today`, reason }]);
    assert.deepEqual(manifestOf(asked).notes, [`${origin}/app/#/today was asked for but not taken: ${reason}.`]);
    // A window after the first: that window is named, and the rest is saved.
    const later = path.join(root, "later");
    const windows = await run([`${origin}/picture`, "--pages", "1", "--sizes", "desktop,mobile", "--out", later], (req) => /Android/.test(req.headers["user-agent"]));
    assert.ok(windows.killed, windows.stderr);
    assert.equal(windows.status, 0, windows.stderr);
    const [only] = manifestOf(later).pages;
    assert.deepEqual(only.shots.map((shot) => shot.size), ["desktop"]);
    assert.deepEqual(only.notes, ["mobile could not be taken: the browser's tab crashed"]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A tab whose page crashes while its screenshot is under way, as the system
// can end a page's process for its memory, is a tab that crashed: Chrome 157
// answers such a screenshot "Unable to capture screenshot" a moment before
// it says the page crashed, and the run ended in those words, which say
// nothing of what happened, where Chrome 155 says the page crashed first.
// The browser here sits behind a relay that has it crash the tab's page as
// the run takes its first screenshot, and tells the run of it as Chrome 157
// does (see helpers.js crashingBrowser()). The run fails in its own words
// and leaves an earlier run as it was.
test("a run whose tab crashes as its screenshot is taken says the tab crashed, and leaves an earlier run as it was", { skip: noBrowser || (process.platform === "win32" && "the relay is started by a shell script"), timeout: 200_000 }, async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url !== "/") return res.writeHead(404).end("not found");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme | Tools for teams", '<h1>Acme</h1><div style="height:1400px;background:rgb(0,160,0)"></div>'));
  });
  const root = tempDir();
  const dir = path.join(root, "shots");
  const relay = crashingBrowser(root, findChrome());
  try {
    await takeShots(origin, { dir, pages: 1, sizes: "desktop", timeLimit: 100_000 });
    const before = snapshot(dir);
    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, origin, "--pages", "1", "--sizes", "desktop", "--out", dir], { env: { ...process.env, CHROME_PATH: relay.browser } });
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.deepEqual(relay.crashed(), ["Page.crash", "Inspector.targetCrashed"], run.stderr);
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /^easyscreenshotkit: The browser's tab crashed in the middle of the run, so no screenshots were saved\.$/m);
    assert.deepEqual(snapshot(dir), before);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The helpers of a browser that was killed go on for a moment, and could make
// its profile again after the run had removed it. A stand-in browser does so
// every time: the real one, and once it has ended and the run has removed
// its profile, a process it left that makes the profile again.
test("a profile that a killed browser's helpers make again after the run removed it is removed too", { skip: noBrowser || (process.platform !== "linux" && "the browser's process is read from /proc"), timeout: 120_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const browser = path.join(root, "browser");
  fs.writeFileSync(
    browser,
    [
      "#!/bin/sh",
      'for arg in "$@"; do case "$arg" in --user-data-dir=*) profile="${arg#--user-data-dir=}" ;; esac; done',
      '(while [ -d "$profile" ]; do sleep 0.02; done; sleep 0.2; mkdir -p "$profile/Default"; echo again > "$profile/Default/Preferences") &',
      `exec ${sh(findChrome())} "$@"`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  try {
    const killed = await stopCli([origin, "--pages", "2", "--sizes", "desktop", "--out", path.join(root, "shots")], { stopAt: (stderr) => /^01 home {2}\/$/m.test(stderr), browser: true, env: { ...process.env, CHROME_PATH: browser } });
    assert.ok(killed.sent, killed.stderr);
    assert.equal(killed.status, 1, killed.stderr);
    assert.match(killed.stderr, /The browser ended in the middle of the run/);
    assert.equal(killed.profiles.length, 1);
    await sleep(1_000);
    assert.equal(fs.existsSync(killed.profiles[0]), false, killed.profiles[0]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A process that ends on an uncaught exception, with a run open and a
// browser going: as it ends, the browser is killed and its profile and lock
// folder go, and the run's folder is as it was.
test("a process that ends on an error it did not catch leaves its run's folder as it was, and no browser behind", { skip: noBrowser, timeout: 60_000 }, async () => {
  const root = tempDir();
  const dir = path.join(root, "shots");
  const lib = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/lib");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ version: 1, tool: "easyscreenshotkit 0.1.1" }));
  fs.writeFileSync(path.join(dir, "01-home-desktop.png"), "earlier");
  const before = snapshot(dir);
  const script = `
    const { openShots } = require(${JSON.stringify(path.join(lib, "shots"))});
    const { launch } = require(${JSON.stringify(path.join(lib, "chrome"))});
    require(${JSON.stringify(path.join(lib, "time"))}).setTimeLimit(50000);
    (async () => {
      const run = openShots(${JSON.stringify(dir)});
      run.write("01-home-desktop.png", "half");
      await launch();
      process.stdout.write("launched\\n");
      process.stdin.once("data", () => setTimeout(() => { throw new Error("an error nobody caught"); }, 50));
    })();`;
  const child = spawn(process.execPath, ["-e", script], { stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  let profiles = [];
  let locks = [];
  child.stderr.on("data", (d) => (stderr += d));
  child.stdout.on("data", (d) => {
    if (!String(d).includes("launched")) return;
    profiles = profilesOf(child.pid);
    locks = profiles.map(lockOf).filter(Boolean);
    child.stdin.write("go\n");
  });
  const status = await new Promise((resolve) => child.on("close", resolve));
  try {
    assert.equal(status, 1, stderr);
    assert.match(stderr, /an error nobody caught/);
    assert.deepEqual(snapshot(dir), before);
    if (process.platform === "linux") assert.deepEqual([profiles.length, locks.length], [1, 1], stderr);
    for (const left of [...profiles, ...locks]) assert.equal(fs.existsSync(left), false, left);
    for (const profile of profiles) assert.deepEqual(runningWith(profile), [], `a browser of ${profile} still runs`);
  } finally {
    // What a failed check would leave running.
    for (const profile of profiles) for (const pid of runningWith(profile)) process.kill(Number(pid), "SIGKILL");
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A browser that is quitting, on its own or as it is asked to, removes the
// link in its profile to its lock folder before the folder: a stop that
// lands in between still finds the folder, read when the browser started.
test("a browser killed as its run stops leaves no lock folder, though it had removed its link to it", { skip: noBrowser || (process.platform !== "linux" && "the browser's processes are read from /proc"), timeout: 60_000 }, async () => {
  setTimeLimit(50_000);
  const chrome = await launch();
  const [profile] = profilesOf(process.pid);
  const lock = lockOf(profile);
  try {
    assert.ok(lock && fs.existsSync(lock), `a lock folder for ${profile}`);
    fs.unlinkSync(path.join(profile, "SingletonSocket"));
    const browsers = killBrowsers();
    await sleep(300);
    removeProfiles(browsers);
    assert.equal(fs.existsSync(profile), false, profile);
    assert.equal(fs.existsSync(lock), false, lock);
  } finally {
    await chrome.close();
    for (const pid of runningWith(profile)) process.kill(Number(pid), "SIGKILL");
    if (lock) fs.rmSync(lock, { recursive: true, force: true });
  }
});

// Chrome opens its lock's socket in the temp folder, and a socket's path
// has room for 107 bytes: under a temp folder with a longer path, it ends
// before it answers. On Linux the kit gives the browser a temp folder whose
// path leaves room (see tempFor() in chrome.js), so here the browser is
// started by a script that gives it the long one again, as a launcher that
// sets a temp folder of its own does.
function deepTemp(root) {
  const tmp = path.join(root, "a-temp-folder-whose-path-is-too-long-for-a-socket".padEnd(Math.max(10, 90 - root.length), "x"));
  fs.mkdirSync(tmp, { mode: 0o700 });
  const env = { TMPDIR: tmp, TMP: tmp };
  if (process.platform !== "linux") return { tmp, env };
  const script = path.join(root, "browser");
  fs.writeFileSync(script, `#!/bin/sh\nTMPDIR=${sh(tmp)} exec ${sh(findChrome())} "$@"\n`, { mode: 0o755 });
  return { tmp, env: { ...env, CHROME_PATH: script } };
}

test("a browser that cannot start says why and leaves nothing in the temp folder", { skip: noBrowser || (process.platform === "win32" && "Windows has no such socket"), timeout: 60_000 }, () => {
  const root = tempDir();
  const { tmp, env } = deepTemp(root);
  try {
    const run = spawnSync(process.execPath, [CLI, "http://127.0.0.1:9/", "--out", path.join(root, "shots")], { env: { ...process.env, ...env }, encoding: "utf8", timeout: 50_000 });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /did not start: the temp folder's path, .*, is too long for the socket it opens there\. Point TMPDIR at a folder with a shorter path\./);
    assert.deepEqual(fs.readdirSync(tmp), []);
    assert.equal(fs.existsSync(path.join(root, "shots")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// On Linux a temp folder of any path takes a run: the browser's lock, whose
// socket's path has room for 107 bytes, is made in its profile, named as the
// folder the browser starts in where the path is too long (see tempFor() in
// chrome.js). A TMPDIR that names a folder from the one the run starts in, as
// tmp, took a run of 0.1.5 from any start folder, as the browser started
// there too; once the browser started in its profile and was given that
// folder's whole path, a start folder of 63 bytes or more was enough for it
// not to start, and its lock folder was left behind.
test("a temp folder whose whole path is too long for the browser's socket, given whole or from a deep start folder, takes a run and nothing is left in it", { skip: noBrowser || (process.platform !== "linux" && "the browser's temp folder is the system's own there"), timeout: 180_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const deep = path.join(root, "a-start-folder-of-an-ordinary-project", "d".repeat(130));
  const start = path.join(deep, "start");
  fs.mkdirSync(path.join(start, "tmp"), { recursive: true });
  const far = path.join(deep, "t".repeat(200), "t".repeat(200), "tmp");
  fs.mkdirSync(far, { recursive: true });
  try {
    for (const [name, TMPDIR, tmp] of [["relative", "tmp", path.join(start, "tmp")], ["whole", far, far]]) {
      const out = path.join(root, name);
      const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", out], { cwd: start, env: { ...process.env, TMPDIR } });
      assert.equal(run.status, 0, `${name}: ${run.stderr}`);
      assert.ok(fs.existsSync(path.join(out, "manifest.json")), name);
      assert.deepEqual(fs.readdirSync(tmp), [], name);
    }
    assert.deepEqual(fs.readdirSync(start), ["tmp"]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The browser's command line, which the run reads back, holds the path of
// its profile, and Linux gives 4096 bytes of it (see switchesSaid() in
// chrome.js): a temp folder of more than 3042 bytes, given whole or from a
// start folder that deep, stopped a run of 0.2.0, as one of a program that
// takes the run's switches out, where 0.1.5 made it from such a start folder.
test("a temp folder of more than 3042 bytes, given whole or from a deep start folder, takes a run and nothing is left in it", { skip: noBrowser || (process.platform !== "linux" && "the browser's command line is read on Linux"), timeout: 180_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const start = exact(root, 3950, "d");
  const far = exact(root, 3500, "t");
  fs.mkdirSync(path.join(start, "tmp"), { recursive: true });
  fs.mkdirSync(far, { recursive: true });
  try {
    for (const [name, TMPDIR, tmp] of [["relative", "tmp", path.join(start, "tmp")], ["whole", far, far]]) {
      const out = path.join(root, name);
      const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", out], { cwd: start, env: { ...process.env, TMPDIR } });
      assert.equal(run.status, 0, `${name}: ${run.stderr}`);
      assert.ok(fs.existsSync(path.join(out, "manifest.json")), name);
      assert.deepEqual(fs.readdirSync(tmp), [], name);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Chrome makes the folder of its lock's socket with mode 0700 and ends where
// the disk gives it another, as one that gives every folder the same does:
// it gets a temp folder of the run's own in /tmp or /var/tmp there, which
// goes with its profile (see tempFor() in chrome.js). 0.2.0 said that the
// browser did not start and to try again. On an NTFS disk by ntfs-3g, where
// this machine has one to mount.
const OWN_TEMP = /^easyscreenshotkit-temp-/;
const ownTemps = () => ["/tmp", "/var/tmp"].flatMap((dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => OWN_TEMP.test(name)).map((name) => path.join(dir, name)) : []));
test("a temp folder on an NTFS disk, which gives every folder the same mode, takes a run and nothing is left in it or elsewhere", { skip: noBrowser || (["mkntfs", "ntfs-3g", "fusermount"].some((tool) => spawnSync("sh", ["-c", `command -v ${tool}`]).status !== 0) && "no ntfs-3g to mount an NTFS disk with"), timeout: 180_000 }, async (t) => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const image = path.join(root, "disk.img");
  const mount = path.join(root, "disk");
  try {
    fs.mkdirSync(mount);
    fs.closeSync(fs.openSync(image, "w"));
    fs.truncateSync(image, 400 * 1048576);
    const formatted = spawnSync("mkntfs", ["-F", "-f", "-Q", image], { encoding: "utf8" });
    assert.equal(formatted.status, 0, formatted.stderr);
    const mounted = spawnSync("ntfs-3g", ["-o", `uid=${process.getuid()},gid=${process.getgid()}`, image, mount], { encoding: "utf8" });
    if (mounted.status !== 0) return t.skip(`ntfs-3g could not mount the image here: ${mounted.stderr.trim()}`);
    try {
      const tmp = path.join(mount, "tmp");
      fs.mkdirSync(tmp, { mode: 0o700 });
      assert.equal(fs.statSync(tmp).mode & 0o777, 0o777);
      const before = new Set(ownTemps());
      const out = path.join(root, "shots");
      const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", out], { env: { ...process.env, TMPDIR: tmp } });
      assert.equal(run.status, 0, run.stderr);
      assert.ok(fs.existsSync(path.join(out, "manifest.json")));
      assert.deepEqual(fs.readdirSync(tmp), []);
      // One of another run going on at the same time goes with that run.
      const left = () => ownTemps().filter((at) => !before.has(at));
      for (let i = 0; i < 100 && left().length; i++) await sleep(100);
      assert.deepEqual(left(), []);
    } finally {
      spawnSync("fusermount", ["-u", "-z", mount]);
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same with no such disk: the profile has another mode than it was made
// with, and the browser, here a stand-in that ends once it has said what it
// was given, is told a temp folder that has mode 0700.
test("a browser whose profile did not keep its mode is given a temp folder of its own that did, which goes with the profile", { skip: (process.platform !== "linux" && "the browser is told its temp folder on Linux only") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(tmp, { mode: 0o700 });
  const log = path.join(root, "temp-folder.txt");
  const fake = path.join(root, "browser");
  fs.writeFileSync(fake, `#!/bin/sh\nprintf '%s\\n%s\\n' "$TMPDIR" "$(stat -c %a "$TMPDIR")" >> ${sh(log)}\nmkdir "$TMPDIR/com.google.Chrome.Ab12Cd"\nexit 1\n`, { mode: 0o755 });
  const saved = { CHROME_PATH: process.env.CHROME_PATH, TMPDIR: process.env.TMPDIR };
  const make = fs.mkdtempSync;
  Object.assign(process.env, { CHROME_PATH: fake, TMPDIR: tmp });
  fs.mkdtempSync = (prefix, ...rest) => {
    const made = make(prefix, ...rest);
    if (made.startsWith(tmp)) fs.chmodSync(made, 0o777);
    return made;
  };
  try {
    await assert.rejects(launch(), /^Error: browser did not start\. Try again, or point CHROME_PATH at another browser\.$/);
    const [temp, mode] = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.equal(mode, "700");
    assert.match(temp, /^\/(var\/)?tmp\/easyscreenshotkit-temp-/);
    assert.equal(fs.existsSync(temp), false);
    assert.deepEqual(fs.readdirSync(tmp), []);
  } finally {
    fs.mkdtempSync = make;
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The browser itself, on a disk that keeps every mode: it answers with a
// temp folder of its own, which goes with its profile as it is closed, and
// as a run that is stopped kills it.
test("a browser whose profile did not keep its mode answers, and its own temp folder goes as it is closed and as it is killed", { skip: noBrowser || (process.platform !== "linux" && "the browser is told its temp folder on Linux only"), timeout: 120_000 }, async () => {
  const root = tempDir();
  const saved = process.env.TMPDIR;
  const make = fs.mkdtempSync;
  const own = [];
  process.env.TMPDIR = root;
  fs.mkdtempSync = (prefix, ...rest) => {
    const made = make(prefix, ...rest);
    if (OWN_TEMP.test(path.basename(made))) own.push(made);
    else if (made.startsWith(root)) fs.chmodSync(made, 0o777);
    return made;
  };
  try {
    for (const end of [(chrome) => chrome.close(), () => removeProfiles(killBrowsers())]) {
      const chrome = await launch();
      const temp = own[own.length - 1];
      assert.ok(temp && fs.readdirSync(temp).length, `the browser made nothing in ${temp}`);
      await end(chrome);
      assert.equal(fs.existsSync(temp), false, temp);
      assert.deepEqual(fs.readdirSync(root), []);
    }
    assert.equal(own.length, 2);
  } finally {
    fs.mkdtempSync = make;
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// TMPDIR can name a folder of a team's, where others may write: any of them may
// give a browser's profile there another name at any moment, and another folder
// of this user's the one it had. Here a stand-in for the browser does so before
// it ends. Until 0.2.1 the run took that other folder away with all it held.
const TEAM = { skip: (process.platform === "win32" && "Windows keeps no modes") || noTemp, timeout: 60_000 };
const inTeam = async (body, { script = "", made = null } = {}) => {
  const root = tempDir();
  const team = path.join(root, "team");
  fs.mkdirSync(team);
  fs.chmodSync(team, 0o777);
  const log = path.join(root, "said.txt");
  const fake = path.join(root, "browser");
  fs.writeFileSync(fake, `#!/bin/sh\nfor arg; do case "$arg" in --user-data-dir=*) profile="\${arg#--user-data-dir=}";; esac; done\nprintf '%s\\n' "$profile" "$(ls -ld "$profile" | cut -c1-10)" "$TMPDIR" >> ${sh(log)}\n${script}\nexit 1\n`, { mode: 0o755 });
  const saved = { CHROME_PATH: process.env.CHROME_PATH, TMPDIR: process.env.TMPDIR };
  const make = fs.mkdtempSync;
  Object.assign(process.env, { CHROME_PATH: fake, TMPDIR: team });
  if (made) fs.mkdtempSync = (prefix, ...rest) => made(make(prefix, ...rest), team);
  try {
    await body({ root, team, start: async () => {
      fs.rmSync(log, { force: true });
      setTimeLimit(60_000);
      await assert.rejects(launch(), { message: "browser did not start. Try again, or point CHROME_PATH at another browser." });
      return fs.readFileSync(log, "utf8").split("\n");
    } });
  } finally {
    fs.mkdtempSync = make;
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
};

test("in a temp folder others may write to, a browser's profile is in a folder nobody else can look in, and another folder that comes at its name stays whole", TEAM, async () => {
  await inTeam(async ({ team, start }) => {
    const [profile, mode] = await start();
    assert.match(path.relative(team, profile), /^easyscreenshotkit-chrome-\w{6}\/[0-9a-f]{16}$/);
    assert.equal(mode, "drwx------");
    assert.deepEqual(fs.readdirSync(team), []);
  });
  // It comes at the name the temp folder shows, or at the whole path, which the
  // browser's command line shows once it runs: in a folder of somebody else's, or
  // in one where nobody may change another's names, as in /tmp, by a link to that.
  const swap = (then) => `cd "$(dirname "$0")" && for at in team/easyscreenshotkit-chrome-*; do mv "$at" away && ${then}; done`;
  const [theirs, sticky] = ['mkdir "$at" && chmod 777 "$at" && mv mine "$at/${profile##*/}"', 'mkdir -m 1777 open && ln -s "$PWD/open" "$at" && mv mine "open/${profile##*/}"'].map(swap);
  for (const [script, whole] of [[swap('mv mine "$at"'), false], [theirs, true], [sticky, true]]) {
    await inTeam(async ({ root, team, start }) => {
      const mine = path.join(root, "mine");
      fs.mkdirSync(path.join(mine, "letters"), { recursive: true });
      fs.writeFileSync(path.join(mine, "letters", "one.txt"), "mine");
      const [profile] = await start();
      const [name] = fs.readdirSync(team);
      assert.match(String(name), /^easyscreenshotkit-chrome-/);
      assert.deepEqual(snapshot(whole ? profile : path.join(team, name)), { "letters/": "", "letters/one.txt": Buffer.from("mine").toString("base64") });
    }, { script });
  }
});

// The browser itself there, as it is closed and as a run that is stopped kills
// it: the folder around its profile goes with it.
test("a browser started in a temp folder others may write to answers, and nothing of it is left there as it is closed and as it is killed", { ...TEAM, skip: noBrowser || TEAM.skip, timeout: 120_000 }, async () => {
  const team = tempDir();
  fs.chmodSync(team, 0o777);
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = team;
  try {
    for (const end of [(chrome) => chrome.close(), () => removeProfiles(killBrowsers())]) {
      const chrome = await launch();
      assert.match(path.relative(fs.realpathSync(team), fs.realpathSync(chrome.profile)), /^easyscreenshotkit-chrome-\w{6}\/[0-9a-f]{16}$/);
      await end(chrome);
      assert.deepEqual(fs.readdirSync(team), []);
    }
  } finally {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
    fs.rmSync(team, { recursive: true, force: true });
  }
});

// What a browser leaves in the temp folder beside its profile is known by its
// name alone, and there such a name can be of a folder of this user's.
test("in a temp folder others may write to, a browser is told its profile as its temp folder, and no folder there goes for its name", { ...TEAM, skip: (process.platform !== "linux" && "the browser is told its temp folder on Linux only") || TEAM.skip }, async (t) => {
  await inTeam(async ({ team, start }) => {
    if (!roomIn(team)) return t.skip(`${team} leaves no room for a browser's lock`);
    assert.ok(!roomIn(profileIn(team)), team);
    const [, , temp] = await start();
    assert.equal(temp, ".");
    const names = ["com.google.Chrome.Aaaaaa", "com.google.Chrome.chrome_chrome_url_fetcher_.Bbbbbb"];
    fs.mkdirSync(path.join(team, names[0]));
    fs.mkdirSync(path.join(team, names[1], "letters"), { recursive: true });
    assert.equal(removeStrayLocks(new Set(), { dir: team, max: 10 }), true);
    removeProfiles([{ profile: "", lock: path.join(team, names[0]), fetching: null }]);
    removeFetchFolders(new Set(), team);
    assert.deepEqual(fs.readdirSync(team).sort(), names);
    assert.deepEqual(fs.readdirSync(path.join(team, names[1])), ["letters"]);
  });
});

// Nothing is this user's alone on a disk that gives every folder mode 0777, as
// NTFS by ntfs-3g does.
test("a browser's profile is made in /tmp or /var/tmp where the temp folder is on a disk that gives every folder a mode others may write with", TEAM, async () => {
  const made = (at, team) => {
    if (at.startsWith(team)) fs.chmodSync(at, 0o777);
    return at;
  };
  await inTeam(async ({ team, start }) => {
    const [profile, mode] = await start();
    assert.match(profile, /^\/(var\/)?tmp\/easyscreenshotkit-temp-\w{6}(\/[0-9a-f]{16})?$/);
    assert.equal(mode, "drwx------");
    assert.equal(fs.existsSync(profile), false);
    assert.deepEqual(fs.readdirSync(team), []);
  }, { made });
});

// The browser starts in its profile, so a temp folder named from the folder
// the run started in is told to it by its whole path, whichever of the
// variables names it (see tempWhole() in chrome.js); a whole one stays.
test("a browser is told each temp folder that is named from the start folder by its whole path", { skip: (process.platform === "win32" && "the stand-in is a shell script") || noTemp, timeout: 60_000 }, async () => {
  const root = tempDir();
  const log = path.join(root, "temp-folders.txt");
  const fake = path.join(root, "browser");
  fs.writeFileSync(fake, `#!/bin/sh\nprintf '%s\\n%s\\n' "$TMP" "$TEMP" >> ${sh(log)}\nexit 1\n`, { mode: 0o755 });
  const saved = Object.fromEntries(["CHROME_PATH", "TMPDIR", "TMP", "TEMP"].map((name) => [name, process.env[name]]));
  Object.assign(process.env, { CHROME_PATH: fake, TMPDIR: path.resolve(os.tmpdir()), TMP: "tmp", TEMP: path.join(root, "whole") });
  try {
    await assert.rejects(launch(), /^Error: browser did not start\. /);
    assert.deepEqual(fs.readFileSync(log, "utf8").trim().split("\n"), [path.resolve("tmp"), path.join(root, "whole")]);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A folder that is taken away under a run, as another shell removes the one
// a terminal is in, is no folder a relative path can be read from, and a run
// whose paths are whole needs none: 0.1.5's demo was made there, and one of
// 0.2.0's builds ended in Node's "uv_cwd", with the --params-once file gone.
// A TMP that names a folder from there, beside a whole TMPDIR, is left as it
// is: 0.2.0 stopped at it, saying that the browser's own script could not be
// started.
test("a run started in a folder that is not there any more, with whole paths, is made as from any other", { skip: noBrowser || (process.platform === "win32" && "Windows keeps a folder a program runs in"), timeout: 180_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const gone = path.join(root, "gone");
  const steps = path.join(root, "steps.yaml");
  fs.writeFileSync(steps, `url: ${origin}/\nsteps:\n  - visit: /\n`);
  const from = (args) =>
    new Promise((resolve) => {
      fs.mkdirSync(gone);
      const child = spawn("sh", ["-c", 'cd "$1" && rmdir "$1" && shift && exec "$@"', "sh", gone, process.execPath, CLI, ...args], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, TMPDIR: path.resolve(os.tmpdir()), TMP: "tmp" } });
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.stdout.resume();
      child.on("close", (status) => resolve({ status, stderr }));
    });
  try {
    const shots = await from([origin, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "shots")]);
    assert.equal(shots.status, 0, shots.stderr);
    if (findFfmpeg()) {
      const job = path.join(root, "job.json");
      fs.writeFileSync(job, JSON.stringify({ command: "demo", url: `${origin}/`, steps, out: path.join(root, "demo"), "no-gif": true }));
      const demo = await from(["--params-once", job]);
      assert.equal(demo.status, 0, demo.stderr);
      assert.ok(fs.existsSync(path.join(root, "demo", "demo.mp4")));
    }
    // A relative path, the folder by default among them, is read from no
    // folder there: refused before any work, a --params-once file left.
    // A check of a manifest takes no --out, and is not told to give one.
    const words = (what) => `The folder easyscreenshotkit was started in is not there any more, or the system does not give its path: run it from another folder, or give ${what} as a whole path`;
    const said = words("--out and every other path");
    for (const [args, refusal] of [[[origin, "--out", "shots"], said], [[origin], said], [["--pwa-check", "./manifest.json"], words("the manifest file")]]) {
      const r = await from(args);
      assert.deepEqual([r.status, r.stderr], [1, `easyscreenshotkit: ${refusal}\n`], args.join(" "));
    }
    const kept = path.join(root, "kept.json");
    fs.writeFileSync(kept, JSON.stringify({ command: "demo", steps }));
    const demo = await from(["--params-once", kept]);
    assert.deepEqual([demo.status, demo.stderr, fs.existsSync(kept)], [1, `easyscreenshotkit demo: ${said}, and ${kept} was left as it was\n`, true]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// On Linux a browser kept its crash reports in the folder of the user's own
// browser of its kind, ~/.config/google-chrome/Crash Reports, whatever its
// profile: each start wrote there, and one that crashed, as one in a temp
// folder with too long a path does, left a report with its command line,
// which nothing removed. They go with its profile now.
test("a browser keeps its crash reports in its profile, not in the home", { skip: noBrowser || (process.platform !== "linux" && "the crash reports' folder is moved on Linux only"), timeout: 120_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const deep = deepTemp(root);
  const env = { ...process.env, HOME: home };
  delete env.XDG_CONFIG_HOME;
  delete env.CHROME_CONFIG_HOME;
  // Every folder under the home a browser keeps crash reports in.
  const reports = () => {
    const found = [];
    const walk = (at) => {
      for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (/^(Crash Reports|Crashpad)$/.test(entry.name)) found.push(path.relative(home, path.join(at, entry.name)));
        else walk(path.join(at, entry.name));
      }
    };
    walk(home);
    return found;
  };
  try {
    const crashed = spawnSync(process.execPath, [CLI, origin, "--out", path.join(root, "crashed")], { env: { ...env, ...deep.env }, encoding: "utf8", timeout: 50_000 });
    assert.equal(crashed.status, 1, crashed.stderr);
    assert.match(crashed.stderr, /is too long for the socket it opens there/);
    assert.deepEqual(reports(), []);
    const ran = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "shots")], { env });
    assert.equal(ran.status, 0, ran.stderr);
    assert.deepEqual(reports(), []);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// In its first seconds the browser makes a folder in its temp folder for
// what it downloads for itself (com.google.Chrome.chrome_chrome_url_fetcher_
// and the like), and leaves it there when it quits or is killed before the
// download has ended: a run that fails at once, and one stopped a second
// after it began, left one in the temp folder each time. With the profile
// as the browser's temp folder, nothing is left.
test("a run that ends in its first seconds leaves nothing in the temp folder", { skip: noBrowser || (process.platform !== "linux" && "the profile is the browser's temp folder on Linux only"), timeout: 120_000 }, async (t) => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const tmp = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "t-"));
  const env = { ...process.env, TMPDIR: tmp };
  try {
    if (!roomIn(profileIn(tmp))) return t.skip(`${tmp} leaves no room for the browser's lock in its profile`);
    const failed = await runCli([`${origin}/missing`, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "missing")], { env });
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.stderr, /answered 404/);
    assert.deepEqual(fs.readdirSync(tmp), []);
    let opened = 0;
    const stopped = await stopCli([origin, "--pages", "2", "--sizes", "desktop", "--out", path.join(root, "stopped")], {
      env,
      stopAt: (stderr) => {
        if (!opened && /^Opening /m.test(stderr)) opened = Date.now();
        return opened > 0 && Date.now() - opened >= 1_000;
      },
    });
    assert.ok(stopped.sent, stopped.stderr);
    assert.equal(stopped.signal, "SIGTERM", stopped.stderr);
    assert.deepEqual(fs.readdirSync(tmp), []);
    // And a moment later: a helper of the browser that outlived the run, as
    // its network service did, made part of the profile again then.
    await sleep(1_000);
    assert.deepEqual(fs.readdirSync(tmp), []);
    for (const profile of stopped.profiles) assert.deepEqual(naming(profile), [], profile);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Every process of a browser has ended before its profile goes, as a run
// ends and as it is stopped: those that descend from it, as a program its
// CHROME_PATH's wrapper left running, and those whose command line names
// its profile, as Chrome's helpers and its crash handler, which belong to
// no one once the browser has ended. The run killed the browser alone, and
// its network service, which writes into the profile as it ends, made part
// of the profile again in the temp folder after the run had removed it and
// ended, under load now and then. Here a wrapper starts a stand-in for each
// kind, which writes into the profile every 50 ms for as long as it runs:
// one that descends from the browser and whose command line does not name
// the profile, and one whose command line names it and whose parent ended
// at once. Each writes its pid into a file of the test's.
test("a run ends every process of its browser before its profile goes, as it ends and as it is stopped", { skip: noBrowser || (process.platform !== "linux" && "the browser's processes are read from /proc"), timeout: 200_000 }, async (t) => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const tmp = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "t-"));
  const pids = path.join(root, "pids");
  const wrapper = path.join(root, "chrome-with-helpers");
  fs.writeFileSync(
    wrapper,
    [
      "#!/bin/sh",
      'for arg in "$@"; do case "$arg" in --user-data-dir=*) profile="${arg#--user-data-dir=}" ;; esac; done',
      `P="$profile" Q=${sh(pids)} sh -c 'echo $$ >> "$Q"; while :; do mkdir -p "$P/Default/Cache" 2>/dev/null; sleep 0.05; done' </dev/null >/dev/null 2>&1 3>&- 4>&- &`,
      `(sh -c 'echo $$ >> "$2"; while :; do mkdir -p "\${1#--user-data-dir=}/Default/Network" 2>/dev/null; sleep 0.05; done' helper "--user-data-dir=$profile" ${sh(pids)} </dev/null >/dev/null 2>&1 3>&- 4>&- &)`,
      `exec ${sh(findChrome())} "$@"`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const env = { ...process.env, CHROME_PATH: wrapper, TMPDIR: tmp };
  const started = () => (fs.existsSync(pids) ? fs.readFileSync(pids, "utf8").split("\n").filter(Boolean).map(Number) : []);
  try {
    if (!roomIn(profileIn(tmp))) return t.skip(`${tmp} leaves no room for the browser's lock in its profile`);
    const ended = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "ended")], { env });
    assert.equal(ended.status, 0, ended.stderr);
    let opened = 0;
    const stopped = await stopCli([origin, "--pages", "2", "--sizes", "desktop", "--out", path.join(root, "stopped")], {
      env,
      stopAt: (stderr) => {
        if (!opened && /^Opening /m.test(stderr)) opened = Date.now();
        return opened > 0 && Date.now() - opened >= 1_000;
      },
    });
    assert.ok(stopped.sent, stopped.stderr);
    assert.equal(stopped.signal, "SIGTERM", stopped.stderr);
    assert.equal(started().length, 4, "the stand-ins of both runs");
    // A moment after each run, nothing has made its profile again, and no
    // stand-in runs.
    await sleep(1_000);
    assert.deepEqual(fs.readdirSync(tmp), []);
    assert.deepEqual(started().filter(running), []);
  } finally {
    for (const pid of started()) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Ended already.
      }
    }
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// A helper of a browser can start another process a moment before it is
// killed (kit lesson 1.44), so the processes that name a profile are looked
// for again until a look finds none and all have ended, and only then does
// the profile go. Here a stand-in that names the profile keeps starting
// processes that name it too, each of which writes into the profile 300 ms
// after it starts: with one look, those it started while the look read
// /proc were left running, and they made the profile again once it had
// gone.
test("a browser's profile goes once a look finds no process naming it, while a helper keeps starting others", { skip: process.platform !== "linux" && "the processes are read from /proc", timeout: 60_000 }, async () => {
  const root = tempDir();
  const profiles = [];
  const helpers = [];
  try {
    for (let round = 1; round <= 5; round++) {
      // A name of its own, as a browser's profile has: the processes that name
      // it are killed.
      const profile = makeTemp(root, "easyscreenshotkit-chrome-");
      profiles.push(profile);
      fs.mkdirSync(path.join(profile, "Default"));
      const helper = spawn("sh", ["-c", 'while :; do sh -c \'sleep 0.3; mkdir -p "$0/Default/Late"\' "$0" & sleep 0.005; done', profile], { stdio: "ignore", detached: true });
      helpers.push(helper);
      // Running, with the processes it has started for 300 ms.
      while (naming(profile).length < 20) await sleep(20);
      removeProfiles([{ profile, lock: "", fetching: null, processes: [] }]);
      assert.equal(fs.existsSync(profile), false, `round ${round}`);
      // Those that sleep still when the helper is gone make nothing there as they
      // end, however long a busy machine takes over it.
      for (let looks = 0; looks < 100 && (looks < 6 || naming(profile).length); looks++) await sleep(100);
      assert.deepEqual(naming(profile), [], `round ${round}`);
      assert.equal(fs.existsSync(profile), false, `round ${round}: a process the helper started made the profile again`);
    }
  } finally {
    // What a failed check leaves running.
    for (const helper of helpers) {
      try {
        process.kill(-helper.pid, "SIGKILL");
      } catch {
        // Ended already.
      }
    }
    for (const pid of profiles.flatMap(naming)) process.kill(Number(pid), "SIGKILL");
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A tracer, in Python: it starts a stand-in that names the profile in
// HELD_PROFILE, traced, and when the stand-in is killed holds it at its exit
// for the milliseconds given, as the kernel lets a tracer do, then writes
// into the report whether the profile was still there and lets it end. It
// prints "ready" once the stand-in runs. The profile is not on its own
// command line, so the run's looks do not kill it.
const HELD = `
import ctypes, os, signal, sys, time
hold, report = int(sys.argv[1]), sys.argv[2]
profile = os.environ["HELD_PROFILE"]
libc = ctypes.CDLL(None, use_errno=True)
libc.ptrace.argtypes = [ctypes.c_long, ctypes.c_long, ctypes.c_void_p, ctypes.c_void_p]
TRACEME, CONT, SETOPTIONS, TRACEEXIT, EVENT_EXIT = 0, 7, 0x4200, 0x40, 6
pid = os.fork()
if pid == 0:
    if libc.ptrace(TRACEME, 0, None, None) != 0:
        os._exit(3)
    os.kill(os.getpid(), signal.SIGSTOP)
    os.execvp("sh", ["sh", "-c", "sleep 60; :", "--user-data-dir=" + profile])
_, status = os.waitpid(pid, 0)
if not os.WIFSTOPPED(status):
    sys.exit(3)
libc.ptrace(SETOPTIONS, pid, None, ctypes.c_void_p(TRACEEXIT))
libc.ptrace(CONT, pid, None, None)
_, status = os.waitpid(pid, 0)
libc.ptrace(CONT, pid, None, None)
print("ready", flush=True)
_, status = os.waitpid(pid, 0)
if not (os.WIFSTOPPED(status) and status >> 16 == EVENT_EXIT):
    open(report, "w").write("not held")
    sys.exit(0)
time.sleep(hold / 1000)
open(report, "w").write("there" if os.path.exists(profile) else "gone")
libc.ptrace(CONT, pid, None, None)
os.waitpid(pid, 0)
`;

// The processes of a browser that are killed can take a moment to end, and
// one in the middle of writing into the profile goes on until it has: the
// profile goes only once every process killed has ended. Here a stand-in
// that names the profile is traced, and as it is killed its tracer holds it
// at its exit 300 ms, then looks whether the profile is still there: with
// the looks ended at the first that found no process naming the profile,
// the profile had gone while the process killed had not ended.
test("a browser's profile goes once the processes killed have ended, one held at its exit 300 ms too", { skip: process.platform !== "linux" && "the processes are read from /proc", timeout: 60_000 }, async (t) => {
  const root = tempDir();
  const profile = makeTemp(root, "easyscreenshotkit-chrome-");
  const script = path.join(root, "held.py");
  const report = path.join(root, "report");
  fs.writeFileSync(script, HELD);
  const tracer = spawn("python3", ["-I", script, "300", report], { env: { ...process.env, HELD_PROFILE: profile }, stdio: ["ignore", "pipe", "ignore"], detached: true });
  const ended = new Promise((resolve) => {
    tracer.on("exit", resolve);
    tracer.on("error", resolve);
  });
  try {
    const ready = await new Promise((resolve) => {
      let out = "";
      tracer.stdout.on("data", (d) => {
        out += d;
        if (out.includes("ready")) resolve(true);
      });
      ended.then(() => resolve(false));
    });
    if (!ready) return t.skip("no python3 here that can trace a process it starts");
    removeProfiles([{ profile, lock: "", fetching: null, processes: [] }]);
    assert.equal(fs.existsSync(profile), false, profile);
    await ended;
    const said = fs.readFileSync(report, "utf8");
    if (said === "not held") return t.skip("this system does not hold a process killed with SIGKILL at its exit for its tracer");
    assert.equal(said, "there", "the profile went while a process killed had not ended");
  } finally {
    // What a failed check leaves running: the tracer, the stand-in and its
    // sleep.
    try {
      process.kill(-tracer.pid, "SIGKILL");
    } catch {
      // Ended already.
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Chrome's helpers have a process open files for them, the broker, whose
// command line names its type alone. After Ctrl-\, which reaches it too, it
// went on for 5 s once the browser and its helpers were gone.
test("a broker, which names no profile, goes with its browser once its helper has ended, and one whose helper runs, or in another process group, stays", { skip: process.platform !== "linux" && "a browser's helpers can be told on Linux alone", timeout: 60_000 }, async (t) => {
  const parent = tempDir();
  const given = process.env.CHROME_PATH;
  const pids = {};
  const ended = (pid) => {
    try {
      return /^[ZX]/.test(fs.readFileSync(`/proc/${pid}/stat`, "latin1").split(") ").at(-1));
    } catch {
      return true;
    }
  };
  t.after(() => {
    for (const pid of Object.values(pids)) if (!ended(pid)) process.kill(pid, "SIGKILL");
    if (given === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = given;
    fs.rmSync(parent, { recursive: true, force: true });
  });
  const broker = ["-e", "setTimeout(() => {}, 30000)", "--", "--type=broker"];
  const kept = path.join(parent, "kept.pid");
  const helper = spawn(process.execPath, ["-e", `const { pid } = require("child_process").spawn(process.execPath, ${JSON.stringify(broker)}, { stdio: "ignore" }); require("fs").writeFileSync(${JSON.stringify(kept)}, String(pid)); setTimeout(() => {}, 30000)`, "--", "--type=gpu-process"], { stdio: "ignore" });
  pids["another browser's helper"] = helper.pid;
  pids["a broker of another process group"] = spawn(process.execPath, broker, { stdio: "ignore", detached: true }).pid;
  for (let waited = 0; waited < 10_000 && !(fs.existsSync(kept) && fs.readFileSync(kept, "utf8")); waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
  pids["the broker of a helper that runs"] = Number(fs.readFileSync(kept, "utf8"));
  // A browser that ends at once and leaves its broker, as one that Ctrl-\
  // ended does.
  const chrome = path.join(parent, "chrome");
  const left = path.join(parent, "left.pid");
  fs.writeFileSync(chrome, `#!/bin/sh\n${sh(process.execPath)} -e 'setTimeout(() => {}, 30000)' -- --type=broker &\necho $! > ${sh(left)}\nexit 0\n`, { mode: 0o755 });
  process.env.CHROME_PATH = chrome;
  await assert.rejects(launch(), /^Error: chrome did not start/);
  const its = Number(fs.readFileSync(left, "utf8"));
  pids["the browser's own broker"] = its;
  assert.ok(ended(its), "the broker of a browser that has ended");
  delete pids["the browser's own broker"];
  for (const [name, pid] of Object.entries(pids)) assert.equal(ended(pid), false, name);
});

// A supervisor that stops a run with SIGTERM, as makersmcp's does, kills it
// outright a second later, and a kill then leaves the browser's profile in
// the temp folder: a stop waits for the browser's processes until half a
// second after it began, by the clock. Here a stand-in beside the browser,
// which names no profile itself, keeps starting processes that name the
// browser's, so every look finds more: the stop waited 300 ms first and then
// looked fifty times, 20 ms apart, and took more than the second.
test("a stop ends within a second while a stand-in beside the browser keeps starting processes that name its profile", { skip: noBrowser || (process.platform !== "linux" && "the browser's processes are read from /proc"), timeout: 60_000 }, async () => {
  const root = tempDir();
  const pids = path.join(root, "pids");
  const wrapper = path.join(root, "chrome-with-a-starter");
  fs.writeFileSync(
    wrapper,
    [
      "#!/bin/sh",
      'for arg in "$@"; do case "$arg" in --user-data-dir=*) profile="${arg#--user-data-dir=}" ;; esac; done',
      `(P="$profile" Q=${sh(pids)} sh -c 'echo $$ >> "$Q"; while :; do sh -c "sleep 0.3" "--user-data-dir=$P" & sleep 0.01; done' </dev/null >/dev/null 2>&1 3>&- 4>&- &)`,
      `exec ${sh(findChrome())} "$@"`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = wrapper;
  setTimeLimit(50_000);
  let chrome = null;
  let profile = "";
  try {
    chrome = await launch();
    [profile] = profilesOf(process.pid);
    assert.ok(profile, "a profile");
    while (naming(profile).length < 5) await sleep(20);
    // The pauses the stop makes, as Atomics.wait() makes them: with no
    // ffmpeg to wait for, none but those between its looks. With 300 ms
    // first as well, a demo stopped on a busy machine ended 1025 ms after
    // its SIGTERM.
    const pauses = [];
    const wait = Atomics.wait;
    Atomics.wait = (...args) => {
      pauses.push(args[3]);
      return wait(...args);
    };
    const began = Date.now();
    try {
      stopAll();
    } finally {
      Atomics.wait = wait;
    }
    const took = Date.now() - began;
    assert.ok(took < 1_000, `the stop took ${took} ms`);
    // Each pause between its looks is 20 ms, and none of 300 ms comes first.
    // It looks again until half a second after it began (see stopAll() in
    // outdir.js and endAll() in chrome.js), so where its first look ended
    // before that it paused at least once; on half of one CPU the first look
    // alone ran past it, the stop took 795 ms and rightly made no pause.
    assert.ok(pauses.every((ms) => ms === 20), `the stop paused ${pauses.join(", ")} ms`);
    assert.ok(pauses.length || took >= 500, `the stop looked once and took ${took} ms`);
    assert.equal(fs.existsSync(profile), false, profile);
  } finally {
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    setTimeLimit(120_000);
    const starters = fs.existsSync(pids) ? fs.readFileSync(pids, "utf8").split("\n").filter(Boolean).map(Number) : [];
    for (const pid of starters) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Ended already.
      }
    }
    if (chrome) await chrome.close();
    if (profile) for (const pid of naming(profile)) process.kill(Number(pid), "SIGKILL");
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Where the browser's temp folder is the run's (macOS, Windows), the folder it
// makes for what it downloads for itself is there, and a run that ended in the
// browser's first seconds left it there: it goes too. On Linux it is in the
// profile, which the browser is told as "." where the path is longer.
test("a run that ends in its first seconds leaves nothing in a temp folder with a long path", { skip: noBrowser, timeout: 120_000 }, async (t) => {
  const { server, origin } = await fixture();
  const late = await serve((req, res) => setTimeout(() => res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="file.bin"' }).end("written by the site\n"), 1_000));
  const root = tempDir();
  const tmp = path.join(path.resolve(os.tmpdir()), `t-${"x".repeat(Math.max(1, 34 - path.resolve(os.tmpdir()).length))}`);
  fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
  try {
    if (process.platform === "linux" && roomIn(profileIn(tmp))) return t.skip(`${tmp} leaves room for the browser's lock in its profile`);
    for (let i = 0; i < 2; i++) {
      const failed = await runCli([`${origin}/missing`, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "missing")], { env });
      assert.equal(failed.status, 1, failed.stderr);
      assert.match(failed.stderr, /answered 404/);
      assert.deepEqual(fs.readdirSync(tmp), []);
    }
    // Refused about a second after the browser started: its folder for what
    // it downloads for itself then has a file in it.
    for (let i = 0; i < 2; i++) {
      const refused = await runCli([`${late.origin}/file.bin`, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "refused")], { env });
      assert.equal(refused.status, 1, refused.stderr);
      assert.match(refused.stderr, /a file to download instead of a page/);
      assert.deepEqual(fs.readdirSync(tmp), []);
    }
    // On Windows a signal ends the run at once, and its browser goes on.
    if (process.platform === "win32") return;
    let opened = 0;
    const stopped = await stopCli([origin, "--pages", "2", "--sizes", "desktop", "--out", path.join(root, "stopped")], {
      env,
      stopAt: (stderr) => {
        if (!opened && /^Opening /m.test(stderr)) opened = Date.now();
        return opened > 0 && Date.now() - opened >= 1_000;
      },
    });
    assert.ok(stopped.sent, stopped.stderr);
    assert.equal(stopped.signal, "SIGTERM", stopped.stderr);
    assert.deepEqual(fs.readdirSync(tmp), []);
  } finally {
    server.close();
    late.server.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// A browser that ended in its first seconds left a part of its download in
// such a folder. A folder that was there before this browser started stays.
test("the folders a browser left for its own downloads since it started go with what they hold, and no others", () => {
  const root = tempDir();
  try {
    const names = ["com.google.Chrome.chrome_chrome_url_fetcher_.Aaaaaa", "com.google.Chrome.chrome_chrome_url_fetcher_.Bbbbbb", "chrome_url_fetcher_12_34", "com.google.Chrome.chrome_chrome_Unpacker_BeginUnzipping.Cccccc", "com.google.Chrome.chrome_chrome_url_fetcher_.Dddddd", "unrelated"];
    for (const name of names) fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, names[4], "part.crx"), "being downloaded");
    const before = new Set([names[0]]);
    assert.deepEqual([...fetchFolders(root)].sort(), names.slice(0, 5).sort());
    removeFetchFolders(before, root);
    assert.deepEqual(fs.readdirSync(root).sort(), [names[0], "unrelated"].sort());
    // A browser with a temp folder of its own has left nothing here.
    fs.mkdirSync(path.join(root, names[1]));
    removeFetchFolders(null, root);
    assert.ok(fs.existsSync(path.join(root, names[1])));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A browser whose lock folder has a longer name than room was left for in
// its profile does not start there: it starts again, told its temp folder as
// ".", the folder it starts in, which is its new profile and leaves room for
// any name. Here a stand-in that makes such a lock folder in its temp folder
// and ends, as Chrome ends when its socket does not fit. All of both starts
// goes with their profiles.
test("a browser whose lock does not fit in its profile by its whole path starts again in a profile it is told as the folder it starts in", { skip: (process.platform !== "linux" && "the profile is the browser's temp folder on Linux only") || noTemp, timeout: 60_000 }, async (t) => {
  const tmp = os.tmpdir();
  if (!roomIn(profileIn(tmp))) return t.skip(`${tmp} leaves no room for the browser's lock in a profile`);
  const root = tempDir();
  // Too deep for a socket in a profile told by its whole path.
  const lock = `com.example.${"x".repeat(107 - Buffer.byteLength(profileIn(tmp)) - 19)}.Ab12Cd`;
  const log = path.join(root, "temp-folders.txt");
  const fake = path.join(root, "browser");
  fs.writeFileSync(fake, `#!/bin/sh\nT="\${TMPDIR:-/tmp}"\nprintf '%s\\n%s\\n' "$T" "$(pwd)" >> ${sh(log)}\nmkdir "$T/${lock}"\nexit 1\n`, { mode: 0o755 });
  const before = process.env.CHROME_PATH;
  process.env.CHROME_PATH = fake;
  try {
    await assert.rejects(launch(), /^Error: browser did not start\. Try again, or point CHROME_PATH at another browser\.$/);
    const tried = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.equal(tried.length, 4, tried.join("\n"));
    const [temp, folder, again, second] = tried;
    const PROFILE = /^easyscreenshotkit-chrome-\w{6}(\/[0-9a-f]{16})?$/;
    assert.match(path.relative(tmp, temp), PROFILE);
    assert.equal(folder, fs.realpathSync(path.dirname(temp)) + path.sep + path.basename(temp));
    assert.equal(again, ".");
    assert.match(path.relative(fs.realpathSync(tmp), second), PROFILE);
    assert.notEqual(second, folder);
    for (const gone of [temp, second, path.join(tmp, lock)]) assert.equal(fs.existsSync(gone), false, gone);
  } finally {
    if (before === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = before;
    fs.rmSync(path.join(tmp, lock), { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A temp folder of this user's alone whose path, of 40 bytes or a little
// more, leaves a socket room, and none in a browser's profile there.
function midTemp(t) {
  const base = path.resolve(os.tmpdir());
  const tmp = fs.mkdtempSync(path.join(base, "t".repeat(Math.max(1, 33 - Buffer.byteLength(base)))));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  return !roomIn(tmp) || roomIn(profileIn(tmp)) ? null : tmp;
}

// Chrome makes each piece of memory it shares as a hidden file in its temp
// folder, .com.google.Chrome. and six characters, and takes the name away a
// moment later: one killed in that moment leaves the file. Up to 0.2.2 a
// browser whose profile's path left its lock's socket no room, and the run's
// temp folder did, was told that one, where nothing looks for such a file. Here
// a stand-in for the browser makes one and ends.
test("a browser on Linux is never told the run's temp folder, so a hidden file it leaves in its own goes with its profile", { skip: (process.platform !== "linux" && "the browser is told its temp folder on Linux only") || noTemp, timeout: 60_000 }, async (t) => {
  const tmp = midTemp(t);
  if (!tmp) return t.skip(`no temp folder below ${os.tmpdir()} has room for a socket and none in a profile`);
  const root = tempDir();
  const log = path.join(root, "temp-folder.txt");
  const fake = path.join(root, "browser");
  fs.writeFileSync(fake, `#!/bin/sh\nprintf '%s' "$TMPDIR" > ${sh(log)}\n: > "$TMPDIR/.com.google.Chrome.Ab12Cd"\nexit 1\n`, { mode: 0o755 });
  const saved = { CHROME_PATH: process.env.CHROME_PATH, TMPDIR: process.env.TMPDIR };
  Object.assign(process.env, { CHROME_PATH: fake, TMPDIR: tmp });
  try {
    await assert.rejects(launch(), { message: "browser did not start. Try again, or point CHROME_PATH at another browser." });
    assert.deepEqual(fs.readdirSync(tmp), []);
    assert.equal(fs.readFileSync(log, "utf8"), ".");
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The browser itself there: while it runs, its profile is all there is of it
// in the temp folder, its lock's folder too.
test("while a browser runs on Linux the temp folder holds its profile alone, and nothing once it is closed or killed", { skip: noBrowser || (process.platform !== "linux" && "the browser is told its temp folder on Linux only"), timeout: 120_000 }, async (t) => {
  const tmp = midTemp(t);
  if (!tmp) return t.skip(`no temp folder below ${os.tmpdir()} has room for a socket and none in a profile`);
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  try {
    for (const end of [(chrome) => chrome.close(), () => removeProfiles(killBrowsers())]) {
      const chrome = await launch();
      const names = fs.readdirSync(tmp);
      await end(chrome);
      assert.deepEqual(names, [path.basename(chrome.profile)]);
      assert.deepEqual(fs.readdirSync(tmp), []);
    }
  } finally {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
  }
});

// Another browser that starts at the same moment makes its lock folder in
// the same temp folder, and it is empty for an instant: only a lock folder
// too deep for its socket, which no browser can use, is taken for the one
// a browser that did not start left.
test("a browser that did not start removes only the new lock folders too deep for a socket", () => {
  const root = tempDir();
  const deep = (name) => Buffer.byteLength(path.join(root, name, "SingletonSocket"));
  const max = deep("com.google.Chrome.Aaaaaa");
  try {
    for (const name of ["com.google.Chrome.Aaaaaa", "org.chromium.Chromium.Bbbbbb", "com.microsoft.Edge.Cccccc", "com.brave.Browser.Beta.Dddddd"]) fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, "com.brave.Browser.Beta.Dddddd", "notes.txt"), "someone's");
    // Edge's was there before the browser started.
    assert.equal(removeStrayLocks(new Set(["com.microsoft.Edge.Cccccc"]), { dir: root, max }), true);
    assert.deepEqual(fs.readdirSync(root).sort(), ["com.brave.Browser.Beta.Dddddd", "com.google.Chrome.Aaaaaa", "com.microsoft.Edge.Cccccc"]);
    assert.equal(removeStrayLocks(new Set(), { dir: root, max: max + 10 }), false);
    assert.deepEqual(fs.readdirSync(root).sort(), ["com.brave.Browser.Beta.Dddddd", "com.google.Chrome.Aaaaaa", "com.microsoft.Edge.Cccccc"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a bot check instead of the home page stops the run and leaves nothing behind", { skip: noBrowser, timeout: 60_000 }, async () => {
  const { server, origin } = await fixture();
  const root = tempDir();
  const dir = path.join(root, "shots");
  try {
    await assert.rejects(takeShots(`${origin}/docs`, { dir, pages: 1, timeLimit: 50_000 }), /bot check \("Just a moment\.\.\."\)/);
    assert.equal(fs.existsSync(dir), false);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The files under dir, as paths inside it, that test(name, bytes) picks.
function filesUnder(dir, test) {
  const found = [];
  const walk = (at) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const file = path.join(at, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && test(entry.name, fs.readFileSync(file))) found.push(path.relative(dir, file));
    }
  };
  walk(dir);
  return found;
}

// A page that sends the browser to a file served as an attachment, as a
// download link does, a moment after it loads. Chrome on Linux saves a
// download in the Downloads folder of the home it runs with; the run's
// browser saves nothing, there or anywhere else.
const DOWNLOAD = "written by the site\n";
const fromTheSite = (name, bytes) => /from-the-site|\.crdownload$/.test(name) || bytes.toString() === DOWNLOAD;

test("a site cannot make the browser save a file", { skip: noBrowser || (process.platform !== "linux" && "Chrome reads where it saves a download from HOME on Linux only"), timeout: 120_000 }, async () => {
  const seen = [];
  const { server, origin } = await serve((req, res) => {
    seen.push(req.url);
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Download", '<h1>Download</h1><div style="height:1400px"><a href="/file.bin">Get the file</a></div><script>setTimeout(() => { location.href = "/file.bin"; }, 300);</script>'));
    if (req.url === "/file.bin") return res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="from-the-site.txt"' }).end(DOWNLOAD);
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const env = { ...process.env, HOME: home };
  delete env.XDG_CONFIG_HOME;
  delete env.XDG_DOWNLOAD_DIR;
  try {
    const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "shots")], { env });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(seen.includes("/file.bin"), "the page sent the browser to the file");
    assert.deepEqual(filesUnder(root, fromTheSite), []);
    assert.deepEqual(fs.readdirSync(path.join(root, "shots")).sort(), ["01-home-desktop.png", "SCREENSHOTS.md", "manifest.json", "sheet.png"]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Chrome on Linux writes what a download it refuses sends to a hidden file
// in the Downloads folder of the user it runs as, .com.google.Chrome. and
// six characters, and removes it a moment later: a browser killed in that
// moment left the site's bytes there, and the suite's runs wrote there in
// the owner's home. The browser finds that folder by user-dirs.dirs in its
// config folder, which is in its profile now, so nothing comes into the
// home's Downloads at all, not even for a moment.
test("a download the browser refuses writes nothing in the Downloads folder of the user it runs as, not even for a moment", { skip: noBrowser || (process.platform !== "linux" && "Chrome reads where it saves a download from HOME on Linux only"), timeout: 120_000 }, async () => {
  const seen = [];
  const big = Buffer.alloc(3 * 1024 * 1024, 120);
  const { server, origin } = await serve((req, res) => {
    seen.push(req.url);
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Thanks", '<h1>Thanks for downloading</h1><div style="height:1400px"></div><script>setTimeout(() => { location.href = "/big.bin"; }, 300);</script>'));
    if (req.url === "/big.bin") {
      res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="from-the-site.bin"', "Content-Length": big.length });
      res.write(big.subarray(0, 1024 * 1024));
      return setTimeout(() => res.end(big.subarray(1024 * 1024)), 300);
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const home = path.join(root, "home");
  fs.mkdirSync(path.join(home, "Downloads"), { recursive: true });
  const env = { ...process.env, HOME: home };
  delete env.XDG_CONFIG_HOME;
  delete env.XDG_DOWNLOAD_DIR;
  const events = [];
  const watcher = fs.watch(path.join(home, "Downloads"), (type, name) => events.push(`${type} ${name}`));
  try {
    const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "shots")], { env });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(seen.includes("/big.bin"), "the page sent the browser to the file");
    await sleep(500);
    assert.deepEqual(events, []);
    assert.deepEqual(fs.readdirSync(path.join(home, "Downloads")), []);
  } finally {
    watcher.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The same with a temp folder whose path has a line feed in it, and with one
// so long that the line of user-dirs.dirs that names the profile's folder
// was cut at the 511 bytes the browser reads of one: until 0.2.0 the site's
// first bytes came into the folder that the part before the cut names.
test("a download the browser refuses writes nothing outside its profile where the temp folder's path has a line feed in it or is too long for a line of user-dirs.dirs", { skip: noBrowser || (process.platform !== "linux" && "Chrome reads where it saves a download from user-dirs.dirs on Linux only"), timeout: 240_000 }, async () => {
  const seen = [];
  const big = Buffer.alloc(3 * 1024 * 1024, 120);
  const { server, origin } = await serve((req, res) => {
    seen.push(req.url);
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Thanks", '<h1>Thanks for downloading</h1><div style="height:1400px"></div><script>setTimeout(() => { location.href = "/big.bin"; }, 300);</script>'));
    if (req.url === "/big.bin") {
      res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="from-the-site.bin"', "Content-Length": big.length });
      res.write(big.subarray(0, 1024 * 1024));
      return setTimeout(() => res.end(big.subarray(1024 * 1024)), 300);
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const home = path.join(root, "home");
  fs.mkdirSync(path.join(home, "Downloads"), { recursive: true });
  // Each folder the part before the cut names, and the temp folder beside it.
  const cut = path.join(root, "cut");
  const most = 511 - Buffer.byteLength('XDG_DOWNLOAD_DIR="');
  let long = root;
  while (Buffer.byteLength(long) < most - 201) long = path.join(long, "d".repeat(200));
  long = path.join(long, "e".repeat(most - Buffer.byteLength(long) - 1));
  assert.equal(Buffer.byteLength(long), most);
  try {
    for (const [name, outside, temp] of [["a line feed", cut, `${cut}\nb`], ["a long path", long, `${long}x`]]) {
      fs.mkdirSync(outside, { recursive: true });
      fs.mkdirSync(temp);
      const env = { ...process.env, HOME: home, TMPDIR: temp };
      delete env.XDG_CONFIG_HOME;
      delete env.XDG_DOWNLOAD_DIR;
      const events = [];
      const watchers = [outside, path.join(home, "Downloads")].map((folder) => fs.watch(folder, (type, file) => events.push(`${type} ${file}`)));
      seen.length = 0;
      try {
        const run = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "shots")], { env });
        assert.equal(run.status, 0, `${name}: ${run.stderr}`);
        assert.ok(seen.includes("/big.bin"), `${name}: the page sent the browser to the file`);
        await sleep(500);
        assert.deepEqual(events, [], name);
        assert.deepEqual(fs.readdirSync(temp), [], `${name}: the profile goes with the run`);
      } finally {
        for (const watcher of watchers) watcher.close();
      }
    }
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A program that CHROME_PATH names can go to another folder before it starts
// the browser. The browser is told by whole paths where it keeps things but
// in a temp folder with a line feed in its path or a long one, where it is
// told by the folder it runs in: such a program's browser is not used there.
test("a program that starts the browser in another folder has nothing of the run or of a site written there, and is not used where the browser finds its own folders by the one it runs in", { skip: noBrowser || (process.platform !== "linux" && "the browser is told its folders so on Linux only"), timeout: 180_000 }, async () => {
  const seen = [];
  const big = Buffer.alloc(3 * 1024 * 1024, 120);
  const { server, origin } = await serve((req, res) => {
    seen.push(req.url);
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Thanks", '<h1>Thanks for downloading</h1><div style="height:1400px"></div><script>setTimeout(() => { location.href = "/big.bin"; }, 300);</script>'));
    if (req.url === "/big.bin") {
      res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="from-the-site.bin"', "Content-Length": big.length });
      res.write(big.subarray(0, 1024 * 1024));
      return setTimeout(() => res.end(big.subarray(1024 * 1024)), 300);
    }
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const home = path.join(root, "home");
  fs.mkdirSync(path.join(home, "Downloads"), { recursive: true });
  const program = path.join(root, "browser");
  fs.writeFileSync(program, `#!/bin/sh\ncd "$HOME" && exec "${findChrome()}" "$@"\n`, { mode: 0o755 });
  const events = [];
  const watchers = [home, path.join(home, "Downloads")].map((folder) => fs.watch(folder, (type, name) => events.push(`${type} ${name}`)));
  const run = async (temp) => {
    fs.mkdirSync(temp, { recursive: true });
    seen.length = 0;
    events.length = 0;
    const env = { ...process.env, HOME: home, CHROME_PATH: program, TMPDIR: temp };
    delete env.XDG_CONFIG_HOME;
    delete env.XDG_DOWNLOAD_DIR;
    const done = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--out", path.join(root, "shots")], { env });
    await sleep(500);
    assert.deepEqual(fs.readdirSync(temp), [], temp);
    return done;
  };
  try {
    // A temp folder short enough for the browser's lock, as /tmp is.
    const near = fs.mkdtempSync("/tmp/esk-");
    try {
      const taken = await run(near);
      assert.equal(taken.status, 0, taken.stderr);
      assert.ok(seen.includes("/big.bin"), "the page sent the browser to the file");
      assert.deepEqual(events.filter((event) => !/ \.(pki|local|cache|config)$/.test(event)), []);
    } finally {
      fs.rmSync(near, { recursive: true, force: true });
    }
    for (const temp of [path.join(root, "a\nb"), path.join(root, "t".repeat(200))]) {
      const refused = await run(temp);
      assert.equal(refused.status, 1, refused.stderr);
      assert.match(refused.stderr, /browser runs in another folder than the one the run started it in, as a program that starts it can make it, so it was not used: /);
      assert.deepEqual(seen, []);
      assert.deepEqual(fs.readdirSync(home).filter((name) => /chrome|chromium/i.test(name)), []);
      assert.deepEqual(fs.readdirSync(path.join(home, "Downloads")), []);
    }
  } finally {
    for (const watcher of watchers) watcher.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// An address that answers with a file, at once or after a redirect, is no
// page to take. It is refused, the report says why, and the browser saves
// nothing: closing the tab right after the answer saved the file, as a
// browser told per tab not to download forgets it when that tab goes.
const REFUSED = "a file to download instead of a page";

test("an address that answers with a file is refused, the report says so, and nothing is saved", { skip: noBrowser || (process.platform !== "linux" && "Chrome reads where it saves a download from HOME on Linux only"), timeout: 240_000 }, async () => {
  const seen = [];
  const { server, origin } = await serve((req, res) => {
    seen.push(req.url);
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", '<header><nav><a href="/download">Download</a></nav></header><h1>Acme</h1><div style="height:1400px"></div>'));
    if (req.url === "/download") return res.writeHead(302, { Location: "/file.bin" }).end();
    if (req.url === "/file.bin") return res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="from-the-site.txt"' }).end(DOWNLOAD);
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const env = { ...process.env, HOME: home };
  delete env.XDG_CONFIG_HOME;
  delete env.XDG_DOWNLOAD_DIR;
  const manifestOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  try {
    // --page, to the file and to a redirect to it: both are left out, and
    // the page asked for first is taken.
    const asked = path.join(root, "asked");
    const named = await runCli([origin, "--pages", "1", "--sizes", "desktop", "--page", "/file.bin", "--page", "/download", "--out", asked], { env });
    assert.equal(named.status, 0, named.stderr);
    const manifest = manifestOf(asked);
    assert.deepEqual(manifest.pages.map((p) => p.slug), ["home"]);
    assert.deepEqual(manifest.skipped, [{ url: `${origin}/file.bin`, reason: REFUSED }, { url: `${origin}/download`, reason: REFUSED }]);
    for (const at of ["/file.bin", "/download"]) assert.ok(manifest.notes.includes(`${origin}${at} was asked for but not taken: ${REFUSED}.`), manifest.notes.join("\n"));
    assert.deepEqual(filesUnder(root, fromTheSite), []);

    // A tour whose menu links to the file through a redirect.
    const toured = path.join(root, "tour");
    const tour = await runCli([origin, "--pages", "2", "--sizes", "desktop", "--out", toured], { env });
    assert.equal(tour.status, 0, tour.stderr);
    assert.deepEqual(manifestOf(toured).skipped, [{ url: `${origin}/download`, reason: REFUSED }]);
    assert.match(tour.stdout, new RegExp(`/download \\(${REFUSED}\\)`));
    assert.deepEqual(filesUnder(root, fromTheSite), []);

    // The address given, as the only page to take: the run fails and says
    // why, and an earlier run stays as it was.
    const before = snapshot(asked);
    const given = await runCli([`${origin}/download`, "--pages", "1", "--sizes", "desktop", "--out", asked], { env });
    assert.equal(given.status, 1, given.stdout);
    assert.match(given.stderr, /^easyscreenshotkit: Could not open .*\/download: it answers with a file to download instead of a page\.$/m);
    assert.deepEqual(snapshot(asked), before);
    assert.deepEqual(filesUnder(root, fromTheSite), []);
    assert.equal(seen.filter((at) => at === "/file.bin").length >= 3, true, seen.join(" "));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The browser is driven over a pipe and opens no port. A port on 127.0.0.1
// is open to every program on the machine: on a service that runs the kit
// for many people, another job found it and read and drove the pages of
// this one's browser through it.
test("the browser opens no port: the run drives it over a pipe", { skip: noBrowser || (process.platform !== "linux" && "sockets are read from /proc"), timeout: 60_000 }, async () => {
  setTimeLimit(180_000);
  const chrome = await launch();
  try {
    const main = { pid: chrome.pid, args: fs.readFileSync(`/proc/${chrome.pid}/cmdline`, "utf8") };
    assert.match(main.args, /--remote-debugging-pipe/);
    assert.doesNotMatch(main.args, /--remote-debugging-port/);
    // Chrome writes its arguments as one line, joined by spaces: the
    // profile's path ends where the next switch starts.
    const profile = /--user-data-dir=(.+?)(?=\0| --|$)/.exec(main.args)[1];
    assert.ok(fs.existsSync(profile), profile);
    assert.equal(fs.existsSync(path.join(profile, "DevToolsActivePort")), false);
    const tab = await openTab(chrome, DEVICES.desktop);
    // Every socket that listens for TCP on this machine, and every socket
    // the browser's processes hold: none is both.
    const listening = new Set();
    for (const table of ["/proc/net/tcp", "/proc/net/tcp6"]) {
      let lines = [];
      try {
        lines = fs.readFileSync(table, "utf8").trim().split("\n").slice(1);
      } catch {
        // No IPv6 here.
      }
      for (const line of lines) {
        const fields = line.trim().split(/\s+/);
        if (fields[3] === "0A") listening.add(fields[9]);
      }
    }
    const held = [];
    for (const { pid } of [main, ...descendants(chrome.pid)]) {
      let fds = [];
      try {
        fds = fs.readdirSync(`/proc/${pid}/fd`);
      } catch {
        continue;
      }
      for (const fd of fds) {
        try {
          const socket = /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`));
          if (socket) held.push(socket[1]);
        } catch {
          // Closed meanwhile.
        }
      }
    }
    assert.ok(held.length > 0, "the browser's sockets");
    assert.deepEqual(held.filter((inode) => listening.has(inode)), []);
    await closeTab(chrome, tab);
  } finally {
    await chrome.close();
  }
});

// From a site on the public internet the browser opens no address on this
// machine or its network: not one given to it, not one a redirect leads to,
// and not one a page moves on to by itself, which stays where it was. Here
// the site's name resolves to a public address for the run's rule, as a
// site's name does, and the browser takes it to this machine, as a site's
// name leads it to the site's server; the other server is another program
// on this machine.
test("from a public site the browser opens no address on this machine: given, after a redirect, or when a page moves on by itself", { skip: noBrowser, timeout: 120_000 }, () => withNames({ "public.example": "93.184.215.14" }, async () => {
  const stand = reachAt({ "93.184.215.14": "127.0.0.1" });
  setTimeLimit(180_000);
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Inside", "<h1>Inside</h1>"));
  });
  const elsewhere = other.origin;
  const local = `http://localhost:${new URL(elsewhere).port}`;
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/away") return res.writeHead(302, { Location: `${elsewhere}/moved` }).end();
    if (req.url === "/hop") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Hop", `<h1>Hop</h1><script>setTimeout(() => { location.href = "${local}/hop"; }, 100);</script>`));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", "<h1>Acme</h1>"));
  });
  const site = `http://public.example:${new URL(origin).port}`;
  const secret = path.join(tempDir(), "secret.txt");
  let chrome = null;
  try {
    fs.writeFileSync(secret, "a file of this machine");
    chrome = await launch({ guard: await guardFor(`${site}/`) });
    assert.equal(chrome.guard.local, false);
    const tab = await openTab(chrome, DEVICES.desktop);
    try {
      assert.equal((await navigate(tab, `${site}/`)).status, 200);
      await assert.rejects(navigate(tab, `${elsewhere}/given`), { message: `Could not open ${elsewhere}/given: it is not on the public internet.`, refused: "not on the public internet" });
      await assert.rejects(navigate(tab, `${site}/away`), { message: `Could not open ${site}/away: it leads to ${elsewhere}/moved, which is not on the public internet.`, refused: `it leads to ${elsewhere}/moved, which is not on the public internet` });
      await assert.rejects(navigate(tab, `file://127.0.0.1${secret}`), { refused: "not a web address" });
      const barred = [];
      tab.on(BARRED, (b) => barred.push(b));
      await navigate(tab, `${site}/hop`);
      await sleep(1_500);
      assert.deepEqual(barred.map((b) => [b.url, b.why, b.main]), [[`${local}/hop`, "not on the public internet", true]]);
      assert.equal(await currentUrl(tab), `${site}/hop`);
      assert.deepEqual(seen, []);
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    if (chrome) await chrome.close();
    stand.restore();
    server.close();
    other.server.close();
    fs.rmSync(path.dirname(secret), { recursive: true, force: true });
  }
}));

// The same rule holds for a frame of another site, which runs in a process
// of its own, when the page moves it later, by a script or a redirect, and
// for a window a click opens: the tab's own requests were judged, and those
// went through and were drawn into the screenshot. The frames and the window
// are named to the tab.
test("from a public site a frame of another site that is moved later, and a window a click opens, open no address on this machine", { skip: noBrowser, timeout: 120_000 }, () => withNames({ "public.example": "93.184.215.14", "framed.example": "93.184.215.15" }, async () => {
  setTimeLimit(180_000);
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Inside", "<h1>Inside</h1>"));
  });
  const elsewhere = other.origin;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/frame") return res.writeHead(200, html).end(page("Frame", `<h2>Frame</h2><script>setTimeout(() => { location.href = "${elsewhere}/from-frame"; }, 300);</script>`));
    if (req.url === "/later") return res.writeHead(200, html).end(page("Later", `<h2>Later</h2><script>setTimeout(() => { location.href = "/hop"; }, 300);</script>`));
    if (req.url === "/hop") return res.writeHead(302, { Location: `${elsewhere}/from-redirect` }).end();
    res.writeHead(200, html).end(page("Acme", `<a id="away" target="_blank" href="${elsewhere}/window" style="display:block;width:300px;height:100px">Away</a><iframe src="${framed}/frame"></iframe><iframe src="${framed}/later"></iframe>`));
  });
  const port = new URL(origin).port;
  const site = `http://public.example:${port}`;
  // Another site, so its frames run in a process of their own, on port 80
  // as a site's frames are: the run's proxy takes that port to the server's.
  const framed = "http://framed.example";
  const stand = reachAt({ "93.184.215.14": "127.0.0.1", "93.184.215.15:80": `127.0.0.1:${port}` });
  const chrome = await launch({ guard: await guardFor(`${site}/`) });
  try {
    const tab = await openTab(chrome, DEVICES.desktop);
    const barred = [];
    tab.on(BARRED, (b) => barred.push(b));
    try {
      await navigate(tab, `${site}/`);
      await sleep(1_500);
      for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: 100, y: 50, button: "left", clickCount: 1 });
      const until = Date.now() + 5_000;
      while (barred.length < 3 && Date.now() < until) await sleep(100);
      const said = Object.fromEntries(barred.map((b) => [new URL(b.url).pathname, [b.why, b.main, b.window]]));
      assert.deepEqual(said, {
        "/from-frame": ["not on the public internet", false, false],
        "/from-redirect": ["not on the public internet", false, false],
        "/window": ["not on the public internet", false, true],
      });
      assert.deepEqual(seen, []);
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    await chrome.close();
    stand.restore();
    server.close();
    other.server.close();
  }
}));


// A site whose DNS server answers the run's lookup with a public address and
// a later one with this machine's: with the browser asking the DNS again for
// itself, it showed what answers there, the machine's own page on port 80,
// as the address given, after a redirect, as a frame, as a frame of another
// site the page moved later and as a window a page opens. The browser asks
// the DNS for nothing now: its requests go through the run's proxy, which
// connects to the address the run's lookup gave and asks no more while the
// run keeps that answer (the last RECORDS_MOST names, see addressesOf() in
// address.js). Here
// rebind.example answers 93.184.215.16 first and 127.0.0.1 from then on;
// the server standing at 93.184.215.16 is the site's, and the one the proxy
// would reach at 127.0.0.1 on port 80 is another program of this machine.
// The browser looks no name up itself, and one given switches of its own
// for its lookup after the run's is not used (see proxy.test.js).
test("a name whose DNS answer changes between two lookups is reached at its first answer alone while the run keeps it: given, after a redirect, as a frame, a frame moved later or a window", { skip: noBrowser, timeout: 200_000 }, () => withNames({ "rebind.example": ["93.184.215.16", "127.0.0.1"], "framed.example": "93.184.215.15", "public.example": "93.184.215.14" }, async () => {
  setTimeLimit(180_000);
  const seen = [];
  const inside = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Inside", '<h1>Inside</h1><div style="height:1400px;background:rgb(255,0,255)"></div>'));
  });
  const reached = [];
  const site = await serve((req, res) => {
    reached.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Rebind", `<h1>Rebind ${req.url}</h1>`));
  });
  const framed = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Framed", "<h2>Framed</h2>")));
  const published = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Public", "<h1>Public</h1>")));
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/hop") return res.writeHead(302, { Location: "http://rebind.example/from-redirect" }).end();
    if (req.url === "/framed") {
      const later = `<script>setTimeout(() => { document.getElementById("later").src = "http://rebind.example/moved-frame"; }, 500);</script>`;
      const windows = '<button id="open" onclick="window.open(\'http://rebind.example/window\')">Open</button><a id="blank" target="_blank" rel="noopener" href="http://rebind.example/blank">Blank</a><a id="away" target="_blank" href="http://public.example/away">Away</a>';
      return res.writeHead(200, html).end(page("Framed | Acme", `<h1>Framed</h1><iframe src="http://rebind.example/frame"></iframe><iframe id="later" src="http://framed.example/frame"></iframe>${windows}${later}`));
    }
    res.writeHead(200, html).end(page("Acme | Tools for teams", '<h1>Acme</h1><div style="height:1400px;background:rgb(0,160,0)"></div>'));
  });
  const port = (one) => new URL(one.origin).port;
  const stand = reachAt({ "93.184.215.16:80": `127.0.0.1:${port(site)}`, "127.0.0.1:80": `127.0.0.1:${port(inside)}`, "93.184.215.15:80": `127.0.0.1:${port(framed)}`, "93.184.215.14:80": `127.0.0.1:${port(published)}` });
  const chrome = await launch({ guard: await guardFor("http://rebind.example/") });
  try {
    // As the address given.
    let tab = await openTab(chrome, DEVICES.desktop);
    try {
      assert.equal((await navigate(tab, "http://rebind.example/")).status, 200);
      const { result } = await tab.send("Runtime.evaluate", { expression: "document.querySelector('h1').textContent", returnByValue: true });
      assert.equal(result.value, "Rebind /");
    } finally {
      await closeTab(chrome, tab);
    }
    // From a site on this machine, whose host and port are the run's own: a
    // redirect, frames and windows there.
    chrome.guard = await guardFor(`${origin}/`);
    tab = await openTab(chrome, DEVICES.desktop);
    const barred = [];
    tab.on(BARRED, (b) => barred.push(b));
    try {
      assert.equal((await navigate(tab, `${origin}/hop`)).url, "http://rebind.example/from-redirect");
      assert.equal((await navigate(tab, `${origin}/framed`)).status, 200);
      await sleep(1_500);
      for (const id of ["open", "blank", "away"]) await tab.send("Runtime.evaluate", { expression: `document.getElementById("${id}").click()`, userGesture: true });
      const until = Date.now() + 10_000;
      while (["/frame", "/moved-frame", "/window", "/blank"].some((one) => !reached.includes(one)) && Date.now() < until) await sleep(100);
      assert.deepEqual(reached.filter((one) => one !== "/favicon.ico").sort(), ["/", "/blank", "/frame", "/from-redirect", "/moved-frame", "/window"]);
      assert.deepEqual(barred, []);
    } finally {
      await closeTab(chrome, tab);
    }
    // The other program of this machine was reached by nothing, the DNS was
    // asked for the name once, and every connection for it went to its
    // first answer.
    assert.deepEqual(seen, []);
    assert.equal(asked("rebind.example"), 1);
    assert.ok(stand.made().includes("93.184.215.16:80"), stand.made().join(" "));
    assert.ok(!stand.made().includes("127.0.0.1:80"), stand.made().join(" "));
  } finally {
    await chrome.close();
    stand.restore();
    server.close();
    inside.server.close();
    site.server.close();
    framed.server.close();
    published.server.close();
  }
}));

// The same in a run: the address given on such a host, a --page of a site on
// this machine that redirects there and a frame there are each taken from
// the site's own server, and nothing of the other program's page is drawn.
// The browser's own lookup would lead it to the other program, as its
// CHROME_PATH starts it with --host-resolver-rules.
test("a run takes a name whose DNS answer changes between two lookups at its first answer alone while it keeps that answer: the address given, a --page after a redirect and a frame", { skip: noBrowser || (process.platform === "win32" && "the wrapper is a shell script"), timeout: 200_000 }, () => withNames({ "rebind-run.example": ["93.184.215.17", "127.0.0.1"] }, async () => {
  const seen = [];
  const inside = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Inside", '<h1>Inside</h1><div style="height:1400px;background:rgb(255,0,255)"></div>'));
  });
  const reached = [];
  const site = await serve((req, res) => {
    reached.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Rebind | Tools", `<h1>Rebind</h1><p>The page ${req.url} of the site.</p><div style="height:1400px;background:rgb(0,160,0)"></div>`));
  });
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/hop") return res.writeHead(302, { Location: "http://rebind-run.example/from-redirect" }).end();
    if (req.url === "/framed") return res.writeHead(200, html).end(page("Framed | Acme", '<h1>Framed</h1><iframe src="http://rebind-run.example/framed" style="width:800px;height:600px;border:0"></iframe><div style="height:1400px"></div>'));
    res.writeHead(200, html).end(page("Acme | Tools for teams", '<h1>Acme</h1><div style="height:1400px;background:rgb(0,160,0)"></div>'));
  });
  const stand = reachAt({ "93.184.215.17:80": `127.0.0.1:${new URL(site.origin).port}`, "127.0.0.1:80": `127.0.0.1:${new URL(inside.origin).port}` });
  const root = tempDir();
  const browser = path.join(root, "mapped-chrome");
  fs.writeFileSync(browser, `#!/bin/sh\nexec ${sh(findChrome())} --host-resolver-rules="MAP rebind-run.example 127.0.0.1:${new URL(inside.origin).port}" "$@"\n`, { mode: 0o755 });
  const saved = process.env.CHROME_PATH;
  process.env.CHROME_PATH = browser;
  try {
    const given = await takeShots("http://rebind-run.example/", { dir: path.join(root, "given"), pages: 1, sizes: "desktop", timeLimit: 60_000 });
    assert.deepEqual(given.manifest.pages.map((p) => p.url), ["http://rebind-run.example/"]);
    // The --page that redirects to the site is taken where it lands, from
    // the site's own server.
    const { manifest } = await takeShots(`${origin}/`, { dir: path.join(root, "shots"), pages: 1, extra: ["/hop", "/framed"], sizes: "desktop", timeLimit: 120_000 });
    assert.deepEqual(manifest.pages.map((p) => [p.slug, p.url]), [["home", `${origin}/`], ["from-redirect", "http://rebind-run.example/from-redirect"], ["framed", `${origin}/framed`]]);
    // The frame is the site's page, and nothing of the other program's
    // magenta page is in any screenshot.
    for (const p of manifest.pages) {
      const shot = readPng(path.join(root, "shots", p.shots.find((s) => s.size === "desktop").file));
      let magenta = 0;
      for (let y = 0; y < shot.height; y += 8) for (let x = 0; x < shot.width; x += 8) if (near(shot.pixel(x, y), MAGENTA, 20)) magenta++;
      assert.equal(magenta, 0, p.slug);
    }
    assert.deepEqual(seen, []);
    assert.deepEqual(reached.filter((one) => one !== "/favicon.ico").sort(), ["/", "/framed", "/from-redirect"]);
    assert.equal(asked("rebind-run.example"), 1);
  } finally {
    if (saved === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = saved;
    stand.restore();
    server.close();
    inside.server.close();
    site.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// A name the run cannot look up is not opened, whatever the browser's own
// lookup would answer: left to it, a DNS server that failed the kit's
// question, or answered it late, could send the browser's next one to this
// machine. The address given on such a host stops the run before any work,
// and a frame, a --page or a page of the tour that leads to one is named
// with the reason.
const UNRESOLVED = "on a host whose name could not be looked up";

test("a name the run cannot look up is not opened: not as the address given, a frame, a --page or a page of the tour", { skip: noBrowser, timeout: 200_000 }, () => withNames({ "nowhere.example": "ENOTFOUND", "failing.example": "EAI_AGAIN" }, async () => {
  let port = "";
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools", `<header><nav><a href="/features">Features</a></nav></header><h1>Acme</h1><iframe src="http://nowhere.example:${port}/frame"></iframe><div style="height:1400px"></div>`));
    if (req.url === "/features") return res.writeHead(302, { Location: `http://failing.example:${port}/features` }).end();
    if (req.url === "/away") return res.writeHead(302, { Location: `http://nowhere.example:${port}/away` }).end();
    res.writeHead(404).end("not found");
  });
  port = new URL(origin).port;
  const root = tempDir();
  try {
    const given = `http://nowhere.example:${port}/`;
    await assert.rejects(takeShots(given, { dir: path.join(root, "given"), pages: 1, sizes: "desktop", timeLimit: 60_000 }), { message: `Could not open ${given}: it is ${UNRESOLVED} (no such name).` });
    assert.equal(fs.existsSync(path.join(root, "given")), false);
    const { manifest } = await takeShots(origin, { dir: path.join(root, "shots"), pages: 3, extra: ["/away"], sizes: "desktop", timeLimit: 150_000 });
    assert.deepEqual(manifest.pages.map((p) => p.slug), ["home"]);
    assert.ok(manifest.pages[0].notes.includes(`a frame of it tried to open http://nowhere.example:${port}/frame, which is ${UNRESOLVED}: it was not opened`), manifest.pages[0].notes.join("\n"));
    const skipped = Object.fromEntries(manifest.skipped.map(({ url, reason }) => [url, reason]));
    assert.equal(skipped[`${origin}/away`], `it leads to http://nowhere.example:${port}/away, which is ${UNRESOLVED}`);
    assert.equal(skipped[`${origin}/features`], `it leads to http://failing.example:${port}/features, which is ${UNRESOLVED}`);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// A run given an address on this machine, as a developer gives the site
// they run there, opens that host and port and no other address of the
// machine: not a page of its tour or a --page there, not one a redirect
// leads to or one a page moves on to by itself, and no sitemap robots.txt
// names there. Each is named with the reason, and the other server sees no
// request.
test("a run opens no other address on this machine than the one given: not by its tour, a --page, a redirect, a page that moves on or a sitemap", { skip: noBrowser, timeout: 240_000 }, async () => {
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Inside", "<h1>Inside</h1>"));
  });
  const elsewhere = other.origin;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt") return res.writeHead(200, { "Content-Type": "text/plain" }).end(`User-agent: *\nSitemap: ${elsewhere}/sitemap.xml\n`);
    if (req.url === "/") return res.writeHead(200, html).end(page("Acme | Tools for teams", `<header><nav><a href="${elsewhere}/pricing">Pricing</a><a href="/features">Features</a></nav></header><h1>Acme</h1><div style="height:1400px"></div>`));
    if (req.url === "/features") return res.writeHead(302, { Location: `${elsewhere}/features` }).end();
    if (req.url === "/hop") return res.writeHead(200, html).end(page("Hop | Acme", `<h1>Hop</h1><div style="height:1400px"></div><script>setTimeout(() => { location.href = "${elsewhere}/hop"; }, 200);</script>`));
    res.writeHead(404).end("not found");
  });
  const root = tempDir();
  try {
    const out = path.join(root, "shots");
    const run = await runCli([origin, "--pages", "4", "--sizes", "desktop", "--page", "/hop", "--page", `${elsewhere}/asked`, "--out", out]);
    assert.equal(run.status, 0, run.stderr);
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.pages.map((p) => p.slug), ["home", "hop"]);
    assert.ok(manifest.pages[1].notes.includes(`it tried to open ${elsewhere}/hop, which is ${NOT_GIVEN}: it was not opened`), manifest.pages[1].notes.join("\n"));
    const skipped = Object.fromEntries(manifest.skipped.map(({ url, reason }) => [url, reason]));
    assert.equal(skipped[`${elsewhere}/asked`], NOT_GIVEN);
    assert.equal(skipped[`${elsewhere}/pricing`], NOT_GIVEN);
    assert.equal(skipped[`${origin}/features`], `it leads to ${elsewhere}/features, which is ${NOT_GIVEN}`);
    assert.ok(manifest.notes.includes(`${elsewhere}/asked was asked for but not taken: ${NOT_GIVEN}.`), manifest.notes.join("\n"));
    assert.ok(manifest.notes.includes(`The sitemap ${elsewhere}/sitemap.xml, which robots.txt names, was not read: it is ${NOT_GIVEN}.`), manifest.notes.join("\n"));
    assert.deepEqual(seen, []);
  } finally {
    server.close();
    other.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Away from the address given the browser opens port 80 and 443 only, and
// the scheme, host and port given on any port: another program of the
// site's host, or of another host on the public internet, given to it,
// after a redirect, as a page that moves on by itself, a frame or a window
// a click opens, is not loaded, and sees no request. 0.1.3 opened them and
// saved what answered. Here both names resolve to public addresses for the
// run's rule, and the run's proxy takes them to this machine, where the
// other program is a server of its own.
test("from a public site the browser opens no other port than 80 and 443 away from the address given: given, after a redirect, when a page moves on, as a frame or a window", { skip: noBrowser, timeout: 120_000 }, () => withNames({ "public.example": "93.184.215.14", "other.example": "93.184.215.15" }, async () => {
  setTimeLimit(180_000);
  const seen = [];
  const other = await serve((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Other", "<h1>Other</h1>"));
  });
  const otherPort = new URL(other.origin).port;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/away") return res.writeHead(302, { Location: `http://other.example:${otherPort}/moved` }).end();
    if (req.url === "/hop") return res.writeHead(200, html).end(page("Hop", `<h1>Hop</h1><script>setTimeout(() => { location.href = "http://public.example:${otherPort}/hop"; }, 100);</script>`));
    if (req.url === "/framed") return res.writeHead(200, html).end(page("Framed", `<a id="away" target="_blank" href="http://other.example:${otherPort}/window" style="display:block;width:300px;height:100px">Away</a><iframe src="http://other.example:${otherPort}/frame"></iframe>`));
    res.writeHead(200, html).end(page("Acme", "<h1>Acme</h1>"));
  });
  const site = `http://public.example:${new URL(origin).port}`;
  const stand = reachAt({ "93.184.215.14": "127.0.0.1", "93.184.215.15": "127.0.0.1" });
  const chrome = await launch({ guard: await guardFor(`${site}/`) });
  try {
    const tab = await openTab(chrome, DEVICES.desktop);
    try {
      // The site's own scheme, host and port, which is not 80 or 443.
      assert.equal((await navigate(tab, `${site}/`)).status, 200);
      for (const given of [`http://other.example:${otherPort}/given`, `http://public.example:${otherPort}/given`]) {
        await assert.rejects(navigate(tab, given), { message: `Could not open ${given}: it is ${OTHER_PORT(otherPort)}.`, refused: OTHER_PORT(otherPort) });
      }
      await assert.rejects(navigate(tab, `${site}/away`), { message: `Could not open ${site}/away: it leads to http://other.example:${otherPort}/moved, which is ${OTHER_PORT(otherPort)}.` });
      const barred = [];
      tab.on(BARRED, (b) => barred.push(b));
      await navigate(tab, `${site}/hop`);
      await sleep(1_500);
      assert.equal(await currentUrl(tab), `${site}/hop`);
      await navigate(tab, `${site}/framed`);
      await sleep(1_500);
      for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: 100, y: 50, button: "left", clickCount: 1 });
      const until = Date.now() + 5_000;
      while (barred.length < 3 && Date.now() < until) await sleep(100);
      const said = Object.fromEntries(barred.map((b) => [new URL(b.url).pathname, [b.why, b.main, b.window]]));
      assert.deepEqual(said, {
        "/hop": [OTHER_PORT(otherPort), true, false],
        "/frame": [OTHER_PORT(otherPort), false, false],
        "/window": [OTHER_PORT(otherPort), false, true],
      });
      assert.deepEqual(seen, []);
    } finally {
      await closeTab(chrome, tab);
    }
  } finally {
    await chrome.close();
    stand.restore();
    server.close();
    other.server.close();
  }
}));

// An http address given on another port than 80 and 443 is opened at https
// on that host and port too, the same program: the browser goes there itself
// for a host that asks for https, as every .dev name does in the ten weeks
// after it was built, and a server can redirect there on its own port. The run stopped on it as on another
// scheme. A move from https down to http on such a port is still refused.
// The test's server answers both on one port, and its certificate, made
// here, is taken by a browser told to take any.
test("an http address given on another port is taken at https on that host and port, where the browser or the site's server sends it, and https is not taken down to http there", { skip: noBrowser || noOpenssl, timeout: 120_000 }, (t) => withNames({ "myapp.dev": "93.184.215.14", "public.example": "93.184.215.14" }, async () => {
  setTimeLimit(180_000);
  const root = tempDir();
  const key = path.join(root, "key.pem");
  const cert = path.join(root, "cert.pem");
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=myapp.dev", "-addext", "subjectAltName=DNS:myapp.dev,DNS:public.example"], { encoding: "utf8" });
  if (made.status !== 0) fs.rmSync(root, { recursive: true, force: true });
  assert.equal(made.status, 0, made.stderr);
  const https = require("node:https");
  const http = require("node:http");
  const seen = [];
  const handler = (scheme) => (req, res) => {
    seen.push(`${scheme} ${req.headers.host}${req.url}`);
    if (scheme === "http" && req.url === "/up") return res.writeHead(301, { Location: `https://${req.headers.host}/` }).end();
    if (scheme === "https" && req.url === "/down") return res.writeHead(302, { Location: `http://${req.headers.host}/` }).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", `<h1>Acme over ${scheme}</h1>`));
  };
  const secure = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, handler("https"));
  const plain = http.createServer(handler("http"));
  await Promise.all([secure, plain].map((server) => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))));
  // One port for both, told apart by the first byte, 22 for a TLS hello,
  // each connection handed on to the server it is for.
  const both = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (first) => {
      const on = net.connect((first[0] === 22 ? secure : plain).address().port, "127.0.0.1", () => {
        on.write(first);
        socket.pipe(on).pipe(socket);
      });
      on.on("error", () => socket.destroy());
    });
  });
  await new Promise((resolve) => both.listen(0, "127.0.0.1", resolve));
  const port = both.address().port;
  const stand = reachAt({ "93.184.215.14": "127.0.0.1" });
  // Chrome goes by the list of the names that are https alone it was built
  // with for ten weeks. An older one opens the page over http, and nothing of
  // the kit is there to test. GitHub's is never that old.
  let pastItsList = false;
  let chrome = null;
  try {
    chrome = await launch({ args: ["--ignore-certificate-errors"] });
    for (const [given, opened, landed] of [
      // The browser goes to https itself: myapp.dev asks for it.
      [`http://myapp.dev:${port}/`, `http://myapp.dev:${port}/`, `https://myapp.dev:${port}/`],
      // The site's server sends it there.
      [`http://public.example:${port}/`, `http://public.example:${port}/up`, `https://public.example:${port}/`],
    ]) {
      chrome.guard = await guardFor(given);
      const tab = await openTab(chrome, DEVICES.desktop);
      try {
        const nav = await navigate(tab, opened);
        if (!process.env.CI && opened.startsWith("http://myapp.dev:") && nav.url === opened) pastItsList = true;
        else assert.deepEqual([nav.status, nav.url], [200, landed], opened);
      } finally {
        await closeTab(chrome, tab);
      }
    }
    chrome.guard = await guardFor(`https://public.example:${port}/`);
    const tab = await openTab(chrome, DEVICES.desktop);
    try {
      await assert.rejects(navigate(tab, `https://public.example:${port}/down`), { message: `Could not open https://public.example:${port}/down: it leads to http://public.example:${port}/, which is ${OTHER_PORT(port)}.` });
    } finally {
      await closeTab(chrome, tab);
    }
    assert.ok((pastItsList || seen.includes(`https myapp.dev:${port}/`)) && seen.includes(`https public.example:${port}/`), seen.join("\n"));
    assert.ok(!seen.includes(`http public.example:${port}/`), seen.join("\n"));
    if (pastItsList) t.skip("this browser was built more than ten weeks ago and no longer goes by its list of the names that are https alone; the site's own redirect to https was checked");
  } finally {
    if (chrome) await chrome.close();
    stand.restore();
    for (const server of [both, secure, plain]) {
      server.close();
      if (server.closeAllConnections) server.closeAllConnections();
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

// The same over https, where a page's speculation rules also prefetch and
// prerender another port of the site's own host and a port of another host
// on the public internet: with the browser's preloading on, each move there
// was served from that copy, past the rule's port, and saved as the page.
// Here each is refused, and the other server sees no request and no
// connection. Both names are public to the run's rule, and the run's proxy
// takes them to this machine; the certificate, made here, is taken by a
// browser told to take any.
test("over https, a page's speculation rules take the browser to no other port of its host or of another host", { skip: noBrowser || noOpenssl, timeout: 120_000 }, () => withNames({ "public.example": "93.184.215.14", "other.example": "93.184.215.15" }, async () => {
  setTimeLimit(180_000);
  const root = tempDir();
  const key = path.join(root, "key.pem");
  const cert = path.join(root, "cert.pem");
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=public.example", "-addext", "subjectAltName=DNS:public.example,DNS:other.example"], { encoding: "utf8" });
  if (made.status !== 0) fs.rmSync(root, { recursive: true, force: true });
  assert.equal(made.status, 0, made.stderr);
  const https = require("node:https");
  const tls = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  const seen = [];
  let connections = 0;
  const other = https.createServer(tls, (req, res) => {
    seen.push(`${req.headers.host}${req.url} ${req.headers["sec-purpose"] || ""}`.trim());
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Other", "<h1>Other</h1>"));
  });
  other.on("connection", () => connections++);
  const site = https.createServer(tls, (req, res) => {
    const { pathname, searchParams } = new URL(req.url, "https://site");
    const to = searchParams.get("to") || "";
    if (pathname === "/prefetch" || pathname === "/prerender") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Spec", `<h1>Spec</h1><script type="speculationrules">{"${pathname.slice(1)}":[{"source":"list","urls":[${JSON.stringify(to)}]}]}</script><script>setTimeout(() => { location.href = ${JSON.stringify(to)}; }, 2500);</script>`));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page("Acme", "<h1>Acme</h1>"));
  });
  await Promise.all([other, site].map((server) => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))));
  const port = other.address().port;
  const given = `https://public.example:${site.address().port}/`;
  const stand = reachAt({ "93.184.215.14": "127.0.0.1", "93.184.215.15": "127.0.0.1" });
  let chrome = null;
  try {
    chrome = await launch({ args: ["--ignore-certificate-errors"], guard: await guardFor(given) });
    for (const [at, to] of [
      ["/prefetch", `https://public.example:${port}/fetched`],
      ["/prerender", `https://public.example:${port}/rendered`],
      ["/prefetch", `https://other.example:${port}/fetched`],
      ["/prerender", `https://other.example:${port}/rendered`],
    ]) {
      const tab = await openTab(chrome, DEVICES.desktop);
      try {
        const barred = [];
        tab.on(BARRED, (b) => barred.push([b.url, b.why]));
        const opened = `${new URL(given).origin}${at}?to=${encodeURIComponent(to)}`;
        assert.equal((await navigate(tab, opened)).status, 200, opened);
        const until = Date.now() + 6_000;
        while (!barred.length && Date.now() < until) await sleep(100);
        await sleep(500);
        assert.deepEqual(barred, [[to, OTHER_PORT(port)]], `${at} to ${to}`);
        assert.equal(await currentUrl(tab), opened, `${at} to ${to}`);
      } finally {
        await closeTab(chrome, tab);
      }
    }
    assert.deepEqual(seen, []);
    assert.equal(connections, 0, "connections to the other server");
  } finally {
    if (chrome) await chrome.close();
    stand.restore();
    for (const server of [other, site]) {
      server.close();
      server.closeAllConnections();
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}));
