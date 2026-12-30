"use strict";

// The browser: a Chrome, Chromium, Edge or Brave already on this machine,
// started headless with a throwaway profile and driven over the DevTools
// protocol on a pipe, the two file descriptors it is started with, so it
// opens no port: no other program on the machine can reach it, and a page
// cannot either. Nothing is downloaded. Finding, starting and closing the
// browser come from easybrandkit 0.2.1; every page here opens in a window of
// its own, set up as the device it is captured on.

const fs = require("fs");
const os = require("os");
const path = require("path");
const dgram = require("dgram");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { timeLeft, sleep } = require("./time");
const { NOT_WEB, UPDATER_HOST, unescaped, shownAddress, digestOf } = require("./address");
const { startProxy, authorityOfUrl, keyOfUrl, siteOf, wordsFor, RECORDS_MOST, HEADERS_MAX } = require("./proxy");
const programs = require("./programs");
const { wholePath } = require("./program");
const { startedIn } = require("./pick");
const { othersRename, makeTemp, isOurs, forgetTemp } = require("./temp");
const { signIns } = require("./signin");

const MAC = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
];
const LINUX = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];
const WINDOWS = [
  ["PROGRAMFILES", "Google\\Chrome\\Application\\chrome.exe"],
  ["PROGRAMFILES(X86)", "Google\\Chrome\\Application\\chrome.exe"],
  ["LOCALAPPDATA", "Google\\Chrome\\Application\\chrome.exe"],
  ["PROGRAMFILES(X86)", "Microsoft\\Edge\\Application\\msedge.exe"],
  ["PROGRAMFILES", "Microsoft\\Edge\\Application\\msedge.exe"],
];

// What a run says when it finds no browser at all, and the first words of
// what it says of one it found that is no program this user may run.
const NO_BROWSER = "No Chrome, Chromium, Edge or Brave found";
const MISSING = `${NO_BROWSER}. Install one, or point CHROME_PATH at its binary.`;

// How to get a browser that runs, for one CHROME_PATH names and for one
// found on the machine.
const FIX = {
  CHROME_PATH: "Point CHROME_PATH at the program of a browser that runs, or unset it to use one installed on this machine.",
  found: "Install Chrome, Chromium, Edge or Brave, or point CHROME_PATH at one that runs.",
};

// Where this run's browser is: { name, file, variable, value, where, fix,
// problem } (see programs.js), or null where there is none. CHROME_PATH is
// a whole path, or a name looked up on PATH, and a relative path in it is
// refused. Else where macOS and Windows install a browser, and on Linux
// each of its names in PATH's absolute folders, never in the folder the
// run starts in (programs.js lookOnPath): the first program this user may
// run, or else the first thing by such a name, as a folder or a file that
// may not be run, to say what is wrong with it. A CHROME_PATH that names the
// browser the run finds with it unset, as one a tool sets to what it found
// does, is told to install another: unset, it gives the same one.
function browserPlace() {
  const named = programs.named("CHROME_PATH", { name: "browser", fix: FIX.CHROME_PATH });
  return named ? programs.orInstall(named, installed(), FIX.found) : installed();
}

// The browser the run finds with CHROME_PATH unset.
function installed() {
  const listed = (file) => programs.found(file, { name: path.basename(file), where: "installed on this machine", fix: FIX.found });
  if (process.platform === "darwin") {
    const file = MAC.find((at) => fs.existsSync(at));
    return file ? listed(file) : null;
  }
  if (process.platform === "win32") {
    for (const [root, rest] of WINDOWS) {
      const file = process.env[root] ? path.join(process.env[root], rest) : "";
      if (file && fs.existsSync(file)) return listed(file);
    }
    return null;
  }
  let other = null;
  for (const name of LINUX) {
    const seen = programs.lookOnPath(name);
    if (seen.file) return programs.found(seen.file, { name, where: "on PATH", fix: FIX.found });
    if (!other && seen.other) other = programs.found(seen.other, { name, where: "on PATH", fix: FIX.found });
  }
  return other;
}

// The browser to start, or "" where there is none this user may run.
function findChrome() {
  const place = browserPlace();
  return place && !place.problem ? place.file : "";
}

// Why there is no browser to start, as a run says it before any work, or
// "": none at all, or what CHROME_PATH or the browser found names, and what
// keeps that from being a program this user may run, as a folder, a link
// to nothing or a file without the permission to run it. Whether one that
// passes starts, only starting it shows (see launch()).
function browserProblem() {
  const place = browserPlace();
  if (!place) return MISSING;
  return place.problem ? `${NO_BROWSER}: ${programs.told(place, place.problem)}` : "";
}

const onPath = programs.onPath;

// What a call to a tab whose page crashed fails with.
const CRASHED = "the browser's tab crashed";

// A browser asked for its version answers at once while it runs, whatever
// its pages are doing. A call that has had no answer for SLOW_MS, or whose
// time ran out, has the browser asked (see start()), and one that gives no
// answer to that in PROBE_MS either has stopped answering.
const SLOW_MS = 15_000;
const PROBE_MS = 10_000;
// What a call fails with once the browser has stopped answering.
const STALLED = "The browser stopped answering.";
// What a call fails with once the browser was killed as its pages stored
// too much in it (see STORED_MOST).
const STORED = "The browser was stopped: its pages stored too much in it.";

// A tab's page that gave no answer to a call in its time while the browser
// went on answering, as a page whose own script keeps its main thread busy
// gives none: the words for it, where a run or a demo that could not go on
// without the page named the call alone, as "Page.getLayoutMetrics timed
// out", and a page left out was "too slow to answer (Page.getLayoutMetrics
// timed out)".
const PAGE_SILENT = "the page did not answer (its own script may keep it busy)";

// What a call fails with once the connection it went on has closed.
const CLOSED = "The browser connection closed.";
// What a tab's calls fail with once the tab crashed or closed, or the
// browser stopped answering, was stopped or ended: nothing more can be
// taken in that tab (see takeOpen() in shots.js).
const TAB_ENDED = new Set([CRASHED, CLOSED, STALLED, STORED]);

// The largest message the browser can send that is read: one past it fails
// the call it answers, as a string that long cannot be made of it.
const MESSAGE_MAX = 256 * 1024 * 1024;

// The DevTools protocol on the pipe a browser was started with: it reads
// each call from file descriptor 3 and writes each answer and event on 4,
// each one JSON ended by a NUL byte. The browser itself answers on this
// connection; a window's tab answers in a session of it (see session()), as
// it does on a connection of its own over a WebSocket.
//
// onClose: called once the pipe has closed, as it does when the browser
// ends. over: settled once no answer can come any more, as the pipe closed
// or fail() was called. A call that gets no answer in its time fails with
// timedOut set, and cut when the run's time made that time shorter than the
// call asked for, and one the browser answers with an error with answered
// set. A call to a site's tab that got no answer while the browser went on
// answering also has silent set, and the words for it as its reason
// (PAGE_SILENT); one to a page of the kit's own (own, see openTab()) does
// not, as no site's script runs there.
// A call's time is what it asks for within what the run has left, a second
// at least, or with fixed what it asks for whatever the run has left. watch:
// asks whether the browser still answers (see start()), once a call has had
// no answer for SLOW_MS, and again when a call's time runs out, and
// resolves to the error a call fails with when it does not, or to null; the
// call that asked fails with that error at once. A call sent with watched
// false is not watched. A call sent with until, a promise, is let go of
// once that settles before its answer came: it resolves to { unanswered:
// true }, and its answer, should it come later, finds no one waiting (see
// sendInput()). A call sent with onAnswer, a function, has it called with
// the answer, one that is no error, as the answer is read: before the
// events read with it after it reach their listeners, which they all do
// before the code that waited for the answer goes on (see keepOut() and
// openOnce()). A call sent with most, a number of bytes, reads no answer
// longer than that (see the parts below), as one that has no use for a
// longer one: it fails with tooLarge set.
function pipeTo(child, { onClose = () => {}, watch = null } = {}) {
  // A program that could not be started has no pipe: every call fails.
  const none = { on() {}, write() {}, end() {}, destroyed: true, writable: false };
  const input = (child.stdio && child.stdio[3]) || none;
  const output = (child.stdio && child.stdio[4]) || none;
  const pending = new Map();
  const listeners = new Map();
  // The sessions of the windows' tabs, by their id.
  const sessions = new Map();
  let nextId = 0;
  // Set by fail(): every call goes on failing with it.
  let failure = "";
  let shut = false;
  let ended;
  const over = new Promise((settle) => (ended = settle));

  const settle = (waiter) => {
    clearTimeout(waiter.timer);
    clearTimeout(waiter.slow);
  };
  // Ends a session: each of its calls under way fails with message.
  const endSession = (state, message) => {
    if (state.done) return;
    state.done = message;
    for (const [id, waiter] of pending) {
      if (waiter.session !== state) continue;
      pending.delete(id);
      settle(waiter);
      waiter.reject(new Error(message));
    }
    sessions.delete(state.id);
    state.ended();
  };
  const dispatch = (msg) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.method) {
      const state = msg.sessionId ? sessions.get(msg.sessionId) : null;
      if (msg.sessionId && !state) return;
      // An event a tab's filter keeps from its listeners (see hide()).
      if (state && state.hide && state.hide(msg.method, msg.params || {})) return;
      for (const listener of (state ? state.listeners : listeners).get(msg.method) || []) listener(msg.params || {});
      // A tab whose window closed, or that crashed and went, answers no
      // more: its calls fail at once, as on a connection that closed.
      if (!msg.sessionId && msg.method === "Target.detachedFromTarget") {
        const gone = sessions.get((msg.params || {}).sessionId);
        if (gone) endSession(gone, CLOSED);
      }
      return;
    }
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    pending.delete(msg.id);
    settle(waiter);
    if (msg.error) waiter.reject(Object.assign(new Error(msg.error.message || "DevTools protocol error"), { answered: true }));
    else {
      if (waiter.onAnswer) waiter.onAnswer(msg.result || {});
      waiter.resolve(msg.result || {});
    }
  };
  // A message comes in parts: they are kept until its NUL, and one longer
  // than MESSAGE_MAX, or than the most the call it answers reads, is let go
  // of as its parts come, failing that call, whose id is at its start: an
  // answer is read in one turn of the event loop, and one of 200 MB held
  // this process 519 ms.
  let parts = [];
  let size = 0;
  let head = "";
  let most = MESSAGE_MAX;
  const idOf = (text) => Number((/^\{"id":(\d+)/.exec(text) || [])[1]);
  // The first bytes of a message, and from them the most of it that is read.
  const begin = (piece) => {
    if (head.length >= 32) return;
    head += piece.subarray(0, 32 - head.length).toString("latin1");
    const waiter = pending.get(idOf(head));
    most = waiter && waiter.most ? Math.min(MESSAGE_MAX, waiter.most) : MESSAGE_MAX;
  };
  const take = () => {
    if (size > most) {
      const id = idOf(head);
      const waiter = pending.get(id);
      if (waiter) {
        pending.delete(id);
        settle(waiter);
        waiter.reject(Object.assign(new Error(`The browser's answer to ${waiter.method} is over ${most / 1024 / 1024} MB, too large to read.`), { tooLarge: true }));
      }
      return;
    }
    let msg = null;
    try {
      msg = JSON.parse(Buffer.concat(parts, size).toString("utf8"));
    } catch {
      return;
    }
    dispatch(msg);
  };
  output.on("data", (chunk) => {
    let from = 0;
    let at;
    while ((at = chunk.indexOf(0, from)) !== -1) {
      const piece = chunk.subarray(from, at);
      begin(piece);
      size += piece.length;
      if (size <= most) parts.push(piece);
      take();
      parts = [];
      size = 0;
      head = "";
      most = MESSAGE_MAX;
      from = at + 1;
    }
    if (from < chunk.length) {
      const piece = chunk.subarray(from);
      begin(piece);
      size += piece.length;
      if (size <= most) parts.push(piece);
      else parts = [];
    }
  });
  const closeAll = () => {
    if (shut) return;
    shut = true;
    for (const waiter of pending.values()) {
      settle(waiter);
      waiter.reject(new Error(CLOSED));
    }
    pending.clear();
    for (const state of [...sessions.values()]) endSession(state, CLOSED);
    ended();
    onClose();
  };
  output.on("end", closeAll);
  output.on("close", closeAll);
  output.on("error", closeAll);
  input.on("error", () => {});
  // A browser that ended answers no more, though a process it left can hold
  // the pipe open, as one a wrapper script starts beside it does: what it
  // sent before it ended is read first.
  child.once("exit", () => setImmediate(closeAll));
  if (output === none) closeAll();

  const call = (method, params, timeoutMs, { fixed = false, watched = true, until = null, onAnswer = null, most = 0 } = {}, state = null) => {
    // A call on a connection that is closed, or a session that ended, would
    // get no answer and wait out its whole time limit: it fails at once.
    if (failure) return Promise.reject(new Error(failure));
    if (state && state.done) return Promise.reject(new Error(state.done));
    if (shut || input.destroyed || !input.writable) return Promise.reject(new Error(CLOSED));
    const id = ++nextId;
    const ask = watched && watch;
    return new Promise((res, rej) => {
      const limit = fixed ? Math.max(1, timeoutMs) : Math.max(1_000, Math.min(timeoutMs, timeLeft()));
      // A browser that stopped answering is found while a long call waits,
      // not at the end of its wait, and the call fails with that at once.
      const slow =
        ask && limit > SLOW_MS
          ? setTimeout(async () => {
              const lost = await ask();
              if (!lost || !pending.has(id)) return;
              pending.delete(id);
              clearTimeout(timer);
              rej(lost);
            }, SLOW_MS)
          : null;
      const timer = setTimeout(async () => {
        pending.delete(id);
        clearTimeout(slow);
        const lost = ask ? await ask() : null;
        rej(lost || Object.assign(new Error(`${method} timed out`), { timedOut: true, cut: !fixed && limit < timeoutMs }, state && !state.own ? { silent: true, reason: PAGE_SILENT } : {}));
      }, limit);
      pending.set(id, { resolve: res, reject: rej, timer, slow, method, session: state, onAnswer, most });
      if (until) {
        until.then(() => {
          const waiter = pending.get(id);
          if (!waiter) return;
          pending.delete(id);
          settle(waiter);
          res({ unanswered: true });
        });
      }
      input.write(`${JSON.stringify({ id, method, params, ...(state ? { sessionId: state.id } : {}) })}\0`);
    });
  };
  const subscribe = (map) => ({
    on(method, listener) {
      map.set(method, [...(map.get(method) || []), listener]);
    },
    off(method, listener) {
      map.set(method, (map.get(method) || []).filter((known) => known !== listener));
    },
  });

  return {
    over,
    send: (method, params = {}, timeoutMs = 30_000, options = {}) => call(method, params, timeoutMs, options),
    ...subscribe(listeners),
    close() {
      input.end();
    },
    closed() {
      return Boolean(failure) || shut;
    },
    // Fails every call under way and every call to come with message, on
    // this connection and in each session of it.
    fail(message) {
      failure = message;
      for (const waiter of pending.values()) {
        settle(waiter);
        waiter.reject(new Error(message));
      }
      pending.clear();
      for (const state of [...sessions.values()]) endSession(state, message);
      ended();
    },
    // A tab's session, once the browser attached the connection to it
    // (Target.attachToTarget with flatten): its calls, its events, and an
    // end of its own, with the same calls a connection has. close() ends it
    // here; the tab is closed with Target.closeTarget.
    session(id) {
      const state = { id, listeners: new Map(), done: "", ended: null, hide: null, own: false };
      const ending = new Promise((done) => (state.ended = done));
      sessions.set(id, state);
      return {
        over: Promise.race([ending, over]),
        // Whether the tab shows a page of the kit's own (see openTab()),
        // whose calls are no site's page that did not answer (see call()).
        get own() {
          return state.own;
        },
        set own(value) {
          state.own = Boolean(value);
        },
        send: (method, params = {}, timeoutMs = 30_000, options = {}) => call(method, params, timeoutMs, options, state),
        ...subscribe(state.listeners),
        // An event of the kit's own for this tab (see openTab).
        emit(method, params) {
          for (const listener of state.listeners.get(method) || []) listener(params);
        },
        // filter(method, params): true for an event of the browser's that
        // none of the tab's listeners is to hear, until hide() is called
        // with none (see keepOut()). The kit's own events are not filtered.
        hide(filter) {
          state.hide = filter || null;
        },
        close() {
          endSession(state, CLOSED);
        },
        closed() {
          return Boolean(failure) || shut || Boolean(state.done);
        },
        fail(message) {
          endSession(state, message);
        },
      };
    },
  };
}

// The browsers this process has started and not closed yet, each with its
// profile, from the moment it is spawned.
const open = new Set();

// The codes of a process or a system that has as many files open as it may.
const FILES_SHORT = new Set(["EMFILE", "ENFILE"]);

// --use-mock-keychain and --password-store=basic keep Chrome on macOS from
// asking for the login keychain, which it does for a fresh profile. The
// profile is a temp folder, removed when the browser has ended. On Linux the
// browser's crash reports go in it too (see configIn), and it still uses the
// certificate database in the home (NSS), so a local certificate authority,
// such as mkcert's, still counts.
// Windows in the background keep drawing (the timer, window and renderer
// flags), so a page waiting its turn is not left half loaded, and colors are
// written in sRGB whatever the machine's display. args: more switches for
// this run (a demo draws its pages at a higher pixel density). guard: the
// run's rule for the addresses its pages may open (see address.js), or
// none for a browser that draws the kit's own pages; chrome.guard, which a
// run may set later, is the one the browser's proxy judges by (see
// proxy.js), and with none the proxy opens no address.
// The language a run asks for reaches each tab over DevTools (see
// openTab()), never the browser's command line: until 0.2.0 it went there
// as --lang=<code> too, which every user of the machine could read in
// /proc, and on Linux it changed nothing there. Chrome 155 started with
// --lang=tr gave its renderers --lang=en-US, the language of its
// environment, and its pages, their frames, workers and requests the same
// languages, Intl locales and Accept-Language with it as without it.
async function launch({ args = [], guard = null } = {}) {
  const problem = browserProblem();
  if (problem) throw new Error(problem);
  const place = programs.remember(browserPlace());
  const binary = place.file;
  const name = path.basename(binary);
  // The proxy that is the browser's one way to the network, started first
  // and asked once by this process: where a firewall keeps this user from
  // 127.0.0.1, the browser could not reach it either, and every page would
  // fail in the browser's bare words. Its sockets are the first files the
  // start opens, so a process with as many files open as it may, or a
  // system, runs out of them there: that is said as the start of a program
  // says it (see programs.SHORT), where it was said to be a firewall's
  // doing, or in Node.js's bare "listen EMFILE", by how many files were
  // left and what else of the process held one at that moment.
  let chrome = null;
  const short = (code) => (FILES_SHORT.has(code) ? new Error(`${name} did not start: ${programs.SHORT[code]}.`) : null);
  let proxy;
  try {
    proxy = await startProxy(() => (chrome ? chrome.guard : guard));
  } catch (err) {
    throw short(err && err.code) || err;
  }
  const blocked = await proxy.reachable();
  if (blocked) {
    proxy.close();
    throw short(blocked) || new Error(`${name} was not started: the proxy the run starts for it on 127.0.0.1, the browser's one way to the network, cannot be reached here (${blocked}), as a firewall that keeps this user from 127.0.0.1 can make it. Let this user connect to its own ports on 127.0.0.1.`);
  }
  // A browser whose lock has a longer name than room was left for (see
  // roomIn) does not start: it starts again with its profile as its temp
  // folder by a name that leaves room for any (see tempFor).
  const wait = startWait();
  let tried;
  // The profiles of the starts that gave no browser, removed again once the
  // proxy has closed (see below).
  const profiles = [];
  try {
    tried = await start(binary, { args, own: true, wait: wait.ms, proxy });
    if (tried.profile) profiles.push(tried.profile);
    if (tried.tooDeep && tried.shorter) {
      tried = await start(binary, { args, own: false, wait: wait.ms, proxy });
      if (tried.profile) profiles.push(tried.profile);
    }
  } catch (err) {
    proxy.close();
    throw err;
  }
  if (tried.chrome) {
    for (const profile of profiles) dropProfile(profile);
    chrome = tried.chrome;
    chrome.guard = guard;
    chrome.proxy = proxy;
    const closeBrowser = chrome.close;
    chrome.close = async () => {
      try {
        await closeBrowser();
      } finally {
        proxy.close();
      }
    };
    return chrome;
  }
  // The proxy's socket is closed before a profile that is still there is
  // removed again: where the system refused to start the browser for want of
  // file descriptors, it held one of the few left, and Node.js 24's removal
  // left the profile in the temp folder with one free, and said nothing.
  proxy.close();
  for (const profile of profiles) dropProfile(profile);
  // A program that could not be started, as one whose loader or a library
  // it needs is missing, or one for another system: what is wrong with it.
  if (tried.unstarted) throw new Error(`${name} did not start: ${tried.unstarted}`);
  if (tried.stateless) throw new Error(`${name} was not started: ${tried.stateless}`);
  if (tried.unguarded) throw new Error(`${name} was not started: it hands addresses such as mailto: to programs of this machine, and none could be put in their place, as ${tried.unguarded}.`);
  if (tried.refused) throw new Error(`${name} cannot be told to refuse the downloads a page starts (${tried.refused}), so it was not used: a site could save files on this machine through it. Point CHROME_PATH at another browser.`);
  if (tried.preloading) throw new Error(`${name} ${tried.preloading}`);
  if (tried.unproxied) throw new Error(`${name} ${tried.unproxied}`);
  // A browser too slow to finish the probes of its proxy in their time:
  // nothing is known of it but that. The time named is theirs, PROBE_WAIT_MS
  // or what the start had left, and more of --timeout helps only where the
  // start had less and the run's time made the start's own wait shorter.
  if (tried.late) throw new Error(`${name} started but did not finish the run's checks of its proxy in ${Math.max(1, Math.round(tried.late.ms / 1000))} s. ${busy(tried.late.cut && wait.cut)}`);
  if (tried.tooDeep) throw new Error(`${name} did not start: the temp folder's path, ${os.tmpdir()}, is too long for the socket it opens there. Point TMPDIR at a folder with a shorter path.`);
  const free = freeInTemp();
  if (free !== null && free < TEMP_NEEDED) throw new Error(`${name} did not start: the temp folder, ${os.tmpdir()}, has only ${Math.round(free / 1024)} KB free. Free some space there, or point ${tempSetting()} at another disk.`);
  if (tried.silent) throw new Error(`${name} started but did not answer in ${Math.round(wait.ms / 1000)} s. ${busy(wait.cut)}`);
  const said = saidWhy(tried.said);
  if (said) throw new Error(`${name} did not start: ${said}`);
  throw new Error(`${name} did not start. Try again, or point CHROME_PATH at another browser.`);
}

// What a browser that ended before it answered printed, in Chrome's own
// words, of why, when trying again or another browser would not help, with
// what to do: it was not handed the kit's pipe, as by a program that
// CHROME_PATH names and that starts the browser with its file descriptors 3
// and 4 closed, which 0.1.1 did not need as it read a port; its sandbox
// could not start, as in a container that does not let it, for a user who
// is not root; it could not make the lock of its profile, a symbolic link,
// as on a disk that takes none; it, or the system, had as many files open
// as they may; or the system started no more processes or threads for it.
// And what the loader or the shell printed of a program that a launcher
// script starts, as google-chrome on PATH is one on Linux, that needs a
// library the machine lacks or is made for another system: only a program
// started itself is looked at more closely (see notRun()). Of one whose
// loader the machine lacks, as one built for another libc, bash 5.2 and
// later say "cannot execute: required file not found"; an older bash, and
// dash, say only that the file is not there, which names no cause. Each was
// said to be a browser that did not start, with the advice to try again.
const SAID = [
  [/Remote debugging pipe file descriptors are not open/, "A program that starts the browser has to hand it easyscreenshotkit's pipe, its file descriptors 3 and 4: point CHROME_PATH at the browser's own program, or at one that hands those on."],
  [/No usable sandbox|SUID sandbox helper binary was found, but is not configured correctly|setuid sandbox: failed to move to new namespaces|Failed to move to new namespace/, "Its sandbox could not start: on Linux a browser's own package sets the sandbox up, and a container has to let it start, as Docker does with --security-opt seccomp=unconfined."],
  [/Failed to create .*SingletonLock|Failed to create a ProcessSingleton/, "The lock of the browser's profile, a symbolic link in the temp folder, could not be made: point TMPDIR at a folder on another disk, one that takes symbolic links."],
  [/Too many open files in system/, "The system had as many files open as it may: run fewer jobs at once."],
  [/Too many open files/, "The browser had as many files open as it may: raise that limit, as ulimit -n does, and run again."],
  [/Resource temporarily unavailable/, "The system started no more processes or threads for this user: run fewer jobs at once, or raise that limit (ulimit -u, or a container's pids limit)."],
  [/error while loading shared libraries|cannot execute binary file|Exec format error|cannot execute: required file not found/, "A library the browser needs is missing, or it is made for another system: reinstall it with its package manager, or point CHROME_PATH at one that runs."],
];

// The line of what the browser printed that holds words of SAID, quoted
// without the place in Chrome's code it starts with, cut to about 200
// characters and its control characters written out, and what to do: "" for
// one that printed none. That place can be cut short too, as what is kept of
// what the browser printed starts in the middle of a line when it printed
// much, as a browser short of threads does from each of its processes. A
// line over 200 characters keeps its first 200 when the words of SAID end in
// them, and its last 200 otherwise: the shell's line of a program that a
// launcher script in a deep folder starts names both their paths before
// its words, which the first 200 left out.
function saidWhy(output) {
  const lines = String(output || "").split("\n").map((line) => line.trim()).filter(Boolean);
  for (const [words, fix] of SAID) {
    const line = lines.find((one) => words.test(one));
    if (!line) continue;
    const bare = line.replace(/^\[?[^\]\s]*\]\s*/, "");
    const found = words.exec(bare);
    const end = found ? found.index + found[0].length : 0;
    const cut = bare.length <= 200 ? bare : end <= 200 ? `${bare.slice(0, 200)}...` : `...${bare.slice(-200)}`;
    return `it printed "${cut.replace(/[\u0000-\u001f\u007f-\u009f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`)}". ${fix}`;
  }
  return "";
}

// A browser that started has START_MS to answer, or up to START_MAX_MS when
// the run has the time, keeping AFTER_START_MS of it for its first page: on
// a busy machine a browser can take long to answer. cut: whether the run's
// time made the wait shorter than START_MAX_MS.
const START_MS = 20_000;
const START_MAX_MS = 60_000;
const AFTER_START_MS = 15_000;

function startWait() {
  const room = timeLeft() - AFTER_START_MS;
  return { ms: Math.max(START_MS, Math.min(START_MAX_MS, room)), cut: room < START_MAX_MS };
}

// A window has up to WINDOW_MS to open and a page up to ANSWER_MS to answer,
// within what the run has left. cut: whether the run's time made the wait
// shorter. The error of a wait that ran out carries it, as a call's does
// (see call()), so a run tells a window or a page left out for its time by
// the failure itself (see takeShots() in shots.js).
const WINDOW_MS = 60_000;
const ANSWER_MS = 60_000;

function waitOf(most) {
  const left = timeLeft();
  return { ms: Math.max(1_000, Math.min(most, left)), cut: left < most };
}

// What to do about a browser or a page that did not answer in time.
const busy = (cut) => `The machine may be too busy: try again${cut ? ", or give the run more time with --timeout" : ""}.`;

// With less than this free in the temp folder, which holds its profile, a
// browser that did not start is told so: with more, disk space is not why.
const TEMP_NEEDED = 5 * 1024 * 1024;

// The bytes free in the temp folder, or null where that cannot be told.
function freeInTemp() {
  try {
    const { bavail, bsize } = fs.statfsSync(os.tmpdir());
    return bavail * bsize;
  } catch {
    return null;
  }
}

// What the pages a browser opens may store in it, where only Chrome's own
// quota held them: a page wrote 768 MB to its origin's private file system
// in 6.4 s on Chrome 155 while navigator.storage.estimate() gave it a quota
// of 10 GiB more than it used, and the profile, in the temp folder, then
// held 808 MB; a run left with it could fill that disk. So each browser's
// profile is measured every STORED_EVERY_MS from the moment it is handed to
// the run, and once the pages have stored more than STORED_MOST bytes in it,
// or more than STORED_FILES files and folders, the browser is killed and the
// run stops (see start() and storedWords()). A pass reads STORED_FILES
// entries more than the profile held when it was handed over, at most: one
// that would read more counts as past the bound, so a page that makes many
// small files cannot make a pass longer than one over that many entries. It
// is not short there: over 50,000 files of one byte, in 500 folders, a pass
// took 239 to 281 ms here (Node.js 22.22, Ubuntu 26.04), on the kit's one
// thread, once a second, for as long as a page keeps just under the bound;
// over 10,000, 53 to 81 ms. On Chrome 155 a run of six pages with 60
// pictures each, at three sizes, left 659 entries and 14 MB in the profile,
// and a pass over it took 7 ms at most; a page that wrote 1.6 GB as above
// was stopped 6.8 s into its run, its profile at 1.3 GB at most.
const STORED_MOST = 1024 * 1024 * 1024;
const STORED_FILES = 50_000;
const STORED_EVERY_MS = 1_000;

// The bytes of the files in a folder and in every folder in it, and the
// entries met, read one entry at a time: a walk that would meet more than
// most stops there, with over set. A file or a folder that goes while it
// is read counts as gone. Links are not followed.
function folderSize(folder, most) {
  let bytes = 0;
  let entries = 0;
  const folders = [folder];
  while (folders.length) {
    const at = folders.pop();
    let dir;
    try {
      dir = fs.opendirSync(at, { bufferSize: 256 });
    } catch {
      continue;
    }
    try {
      for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
        if (++entries > most) return { bytes, entries, over: true };
        const file = path.join(at, entry.name);
        if (entry.isDirectory()) folders.push(file);
        else if (entry.isFile()) {
          try {
            bytes += fs.lstatSync(file).size;
          } catch {
            // Gone as it was read.
          }
        }
      }
    } catch {
      // A folder that went as it was read.
    } finally {
      try {
        dir.closeSync();
      } catch {
        // Closed already.
      }
    }
  }
  return { bytes, entries, over: false };
}

// What the run says of a browser that was stopped as its pages stored too
// much in it (chrome.stored()): which bound they passed. ran: "run" or
// "demo"; lost: what was not saved.
function storedWords(stored, ran, lost) {
  const what = stored === "files" ? `more than ${STORED_FILES.toLocaleString("en-US")} files and folders` : `more than ${STORED_MOST / 1024 ** 3} GiB`;
  return `The pages stored ${what} in the browser, so the ${ran} stopped before they could fill the disk, and ${lost} saved.`;
}

// Starts the browser once. On Linux its profile is its temp folder too, by
// its whole path or as the folder it starts in (see tempFor, which own is
// for): the browser makes its lock in its temp folder, and in its first
// seconds a folder for what it downloads for itself, which it leaves behind
// when it quits or is killed before the download has ended. Both go with the
// profile then.
// wait: how long it has to answer, its version, the order to refuse
// downloads, whether it preloads and whether it goes through its proxy all
// within it. proxy: the run's proxy, the browser's one way to the network
// (see proxy.js). Returns {chrome} once it answers, else {shorter, tooDeep,
// silent, refused, preloading, unproxied, late}: whether its temp folder has
// a shorter name to try, whether it ended because its lock's socket did not
// fit in that folder, whether it was still running, its pipe open, without an
// answer when the wait ran out, the error it answered the order to refuse
// downloads with, what it said of its preloading when that is not off (see
// preloadingSaid()), why it does not keep to its proxy (see switchesSaid()
// and proxySaid()), and the time its probes had when it did not finish
// them in it. A profile that cannot be made, as in a temp folder this
// user cannot write in, and a program the system will not start, as one
// another process has open for writing or with no memory left to start it,
// which Node throws where it does not say so in an error event, are said in
// unstarted, in place of Node's bare words, and the profile goes. So does
// one whose Local State cannot be written but for want of room, which is
// said in stateless, with the system's words (see below).
async function start(binary, { args, own, wait = START_MS, proxy }) {
  let profile;
  try {
    // A whole path, even from a temp folder named from the folder the run
    // started in, as the browser starts in its profile (see below) and
    // reads each path it is handed from there.
    profile = profileIn(path.resolve(os.tmpdir()));
  } catch (err) {
    return { unstarted: `${unwritten(err)}.` };
  }
  // No program of the machine opens what the browser hands out (see
  // standIns): a browser that could not be kept from it is not started.
  const apart = process.platform === "linux" ? standIns(profile) : {};
  if (apart.problem) {
    removeProfile(profile);
    return { unguarded: apart.problem, profile };
  }
  // The browser's own preloading is off (network_prediction_options 2,
  // never): with its default, a page's speculation rules had it prefetch or
  // prerender an address and then serve the page's move there from that
  // copy, which the guard never saw (see guardBrowser()), so a page of a
  // site took the run to another program of this machine or of the site's
  // host; and it connected ahead to the address of a page's move, a frame,
  // a window and a link under the pointer before the guard had judged it.
  // A page's own <link rel="prefetch"> is a request of the page's, as a
  // picture is, which goes through the run's proxy as every request does
  // but one for update.googleapis.com, which ends inside the browser (see
  // the bypass list below and proxy.js); a move to such an address is
  // refused all the same.
  // Whether the browser took the setting is asked of it once it answers
  // (see preloadingSaid()). Its downloads go in the profile too, behind the
  // order that refuses them (see below), with what the browser writes of a
  // download as it refuses it (see downloadsIn()).
  // What the browser asks for by itself once a main frame has failed is off
  // too (alternate_error_pages.enabled false). With its default, Chrome 155
  // on Ubuntu 26.04 made three requests no page had asked for. On its error
  // page for a name not found, which a main frame ends on at the one host
  // the browser sends past its proxy (see BYPASS) where no rule of a run
  // refused it first, it asked 8.8.8.8 and the machine's own resolver for
  // google.com over UDP, past the proxy, within half a second. After a
  // certificate it refused, it asked the proxy for
  // http://connectivitycheck.gstatic.com/generate_204. And it asked for
  // that address again when an https address took the connection and never
  // answered, as it gave the address up 30 s later. With the setting it
  // made none of the three. Its error page still asks for the failed
  // address again by itself: --disable-auto-reload is for that (see the
  // arguments below). A Chrome policy (AlternateErrorPagesEnabled) can turn
  // that help on again, and nothing the browser says tells it.
  // Its spellchecker has no dictionary (spellcheck.dictionary empty): with
  // its default, once a field of a page had the focus and keys, as a demo
  // types, Chrome 155 on Ubuntu 26.04 fetched one through the run's proxy by
  // itself, https://redirector.gvt1.com/edgedl/chrome/dict/en-us-10-2.bdic,
  // with --lang=fr too. With that setting it fetched none in seven runs, one
  // of them with --lang=fr; with spellcheck.dictionaries empty in its place
  // (two runs), or with browser.enable_spellchecking false (one), it still
  // did. A Chrome policy that names languages for it (SpellcheckLanguage)
  // had Chrome 155 fetch the dictionary through the run's proxy again (three
  // runs of three, and the test of it in test/proxy.test.js), and nothing
  // the browser says tells it; one that turns it on (SpellcheckEnabled) did
  // not (two runs).
  let downloads = {};
  try {
    fs.mkdirSync(path.join(profile, "Default"));
    fs.mkdirSync(path.join(profile, "Downloads"));
    fs.writeFileSync(path.join(profile, "Default", "Preferences"), JSON.stringify({ net: { network_prediction_options: 2 }, download: { default_directory: path.join(profile, "Downloads"), prompt_for_download: false }, alternate_error_pages: { enabled: false }, spellcheck: { dictionary: "" } }));
    downloads = downloadsIn(profile);
  } catch (err) {
    removeProfile(profile);
    return { unstarted: `${unwritten(err)}.`, profile };
  }
  // The browser asks no DNS over HTTPS server by itself (dns_over_https.mode
  // off, in its Local State, the file where Chrome keeps the settings of its
  // whole profile). With Chrome's default, where the machine's resolver is
  // one Chrome knows a DNS over HTTPS server for, as 8.8.8.8 or 1.1.1.1,
  // Chrome 155 on Ubuntu 26.04 asked that server
  // (https://dns.google/dns-query,
  // https://chrome.cloudflare-dns.com/dns-query) from five seconds after its
  // start, ten to twelve times in a run of 18 s, past the run's proxy, as
  // Chrome sends those requests past any proxy. Its own lookup ended each of
  // them inside it, as that lookup finds no name (see --host-resolver-rules
  // below), but a program that starts the browser with a rule of its own
  // after the run's takes that away, and on macOS and Windows nothing reads
  // the switches back (see switchesSaid()). With the setting it asked none,
  // with a --disable-features of a program's own that left
  // DnsOverHttpsUpgrade out too (see the arguments below). A Chrome policy
  // outranks the setting, and nothing the browser says tells it: with one
  // that turns DNS over HTTPS on with a server of its own (DnsOverHttpsMode
  // secure, with DnsOverHttpsTemplates naming https://1.1.1.1/dns-query),
  // Chrome 155 asked that server again, from five seconds after its start,
  // ten times in a run of 14 s, and the lookup ended each of those requests
  // inside it, as it finds nothing for an address either; with
  // DnsOverHttpsMode automatic it asked none, and with that policy and
  // DnsOverHttpsUpgrade taken out of the features below it asked
  // https://dns.google/dns-query and
  // https://chrome.cloudflare-dns.com/dns-query again, each request ending
  // inside it (see the test of it in test/proxy.test.js). No check of the
  // kit's tells the setting, so a browser whose Local State could not be
  // written is not started: where there was no room for it, that is said as
  // for the rest of the profile, and in any other way, in words that name it.
  try {
    fs.writeFileSync(path.join(profile, "Local State"), JSON.stringify({ dns_over_https: { mode: "off" } }));
  } catch (err) {
    removeProfile(profile);
    if (err.code === "ENOSPC" || err.errno === -122) return { unstarted: `${unwritten(err)}.`, profile };
    const why = FILES_SHORT.has(err.code) ? `: ${programs.SHORT[err.code]}.` : ` (${programs.worded(err)}). Point ${tempSetting()} at a folder this user can write to.`;
    return { stateless: `easyscreenshotkit could not write the browser's Local State, which turns its own DNS over HTTPS off, in the temp folder, ${os.tmpdir()}${why}`, profile };
  }
  const { temp, aside } = tempFor(profile, own);
  // The profile, where the browser finds one of its folders by the one it runs
  // in, "" where it is told each by its whole path.
  const seat = process.platform === "linux" && (temp === "." || downloadsLine(profile) === BY_ITS_FOLDER) ? profile : "";
  const itsOwn = temp === profile || temp === "." || Boolean(aside);
  const locksBefore = lockFolders();
  // In the temp folder, the folders the browser may leave there (see
  // removeFetchFolders); none, in a temp folder of its own.
  const fetching = itsOwn ? null : fetchFolders();
  // The protocol goes over a pipe, file descriptors 3 and 4, and not over a
  // port: a port on 127.0.0.1 is open to every program on the machine, and
  // through it to every job of a service that runs this kit for many
  // people, which could read and drive the pages of another job's browser.
  let child;
  try {
    child = spawn(
      binary,
      [
        "--headless=new",
        "--remote-debugging-pipe",
        `--user-data-dir=${profile}`,
        "--window-size=1600,900",
        "--hide-scrollbars",
        "--mute-audio",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--disable-sync",
        // The next four keep the browser from requests it makes by itself,
        // which no page asked for and which went to the run's proxy as a
        // page's do (the features below end more). No variations seed:
        // Chrome 158 on Ubuntu 22.04 and Chrome 155 on Ubuntu 26.04 asked
        // for https://clientservices.googleapis.com/chrome-variations/seed
        // in their first second, and on Chrome 158 the answer brought a
        // time from the network (see CertVerificationNetworkTime below).
        "--disable-background-networking",
        // No check for newer components of the browser on Chrome 158: with
        // it the updater of Chrome 158 on Ubuntu 22.04 made no check. Chrome
        // 155 on Ubuntu 26.04 makes that check as it starts with the switch
        // as without it: its request for update2/json 0.12 to 0.2 s after
        // the start is the check, whose address follows the url-source of
        // --component-updater, and it ends inside the browser at the bypass
        // entry below. Held 13 s, Chrome 155 asked for nothing more without
        // the switch.
        "--disable-component-update",
        // The accounts signed in to the browser, of which a new profile has
        // none: Chrome 155 on Ubuntu 26.04 asked
        // https://accounts.google.com/ListAccounts for them four times in
        // 13 s, the first time 80 ms after its start, and Chrome 158 on
        // Ubuntu 22.04 asked too. With this the browser asks port 9 of this
        // machine, a port Chrome refuses to send to whatever listens there
        // (net::ERR_UNSAFE_PORT), so each request ends inside the browser
        // and nothing is sent.
        "--gaia-url=http://127.0.0.1:9/",
        // Likewise the sign-up for Google's push messages. Chrome 155 on
        // Ubuntu 26.04 sent a check-in to
        // https://android.clients.google.com/checkin about 2.5 s after its
        // start, then a registration, and asked the proxy for
        // mtalk.google.com on ports 5228 and 443. Asked of port 9, the
        // check-in ends inside the browser and nothing follows it.
        "--gcm-checkin-url=http://127.0.0.1:9/",
        // Left on its own error page, the browser asks for the failed
        // address again by itself, about one second and about five seconds
        // later. On Chrome 155 on Ubuntu 26.04 a page that moved on, once it
        // had loaded, to an address whose connection ended with no answer
        // had its server asked for that address 2 times in a run of the
        // kit's own program and 3 times in a tab held there 9 s, the later
        // ones asked for by no page and no run. With this switch the server
        // was asked once in each.
        "--disable-auto-reload",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--force-color-profile=srgb",
        // Letters smoothed in shades of their own color alone: a desktop set
        // to subpixel smoothing gives them red and blue edges, which would
        // stand in every picture and demo.
        "--disable-lcd-text",
        "--use-mock-keychain",
        "--password-store=basic",
        // Chrome 157 turns HTTPS-First on by itself and then refuses a plain
        // http address of a site on the public internet that answers on no
        // https (net::ERR_BLOCKED_BY_CLIENT): the run opens the address it
        // is given. A site that has https is still taken over https. No
        // Media Router: a page's PresentationRequest asked whether a screen
        // to cast to was there, with no click and no permission, and the
        // browser looked for Cast and DIAL devices on every network of the
        // machine (SSDP and mDNS) and connected straight to each one that
        // answered, at the address and port it named, past the run's proxy.
        // And no names of WebRTC's for the machine's own addresses: with
        // them, any RTCPeerConnection, the start's probe of the proxy too
        // (see proxySaid()), had the browser join mDNS's group on every
        // network to answer for such names, though it gathers no address
        // of its own to name, its UDP held to the proxy (below).
        // The six after those are about what the browser does by itself.
        // Chrome 158 on Ubuntu 22.04 builds its certificate verifier anew
        // whenever a time from the network reaches it
        // (CertVerificationNetworkTime), and with each new verifier it
        // closes the connections of all three of its network contexts: 8
        // such sweeps in the net log of one run of this kit there. A
        // request whose connection is being made at that moment ends with
        // net::ERR_CONNECTION_CLOSED or net::ERR_SOCKET_NOT_CONNECTED, and
        // one already sent with net::ERR_CERT_VERIFIER_CHANGED (seen in the
        // runs of easyfontkit, whose browser made the same sweeps). With
        // the feature off, no time that arrived swept the three, and
        // certificates are judged by the machine's clock, as before Chrome
        // had the feature. The times came with the answers to two requests
        // the browser makes by itself in its first second, and neither is
        // made now: http://clients2.google.com/time/1/current
        // (NetworkTimeServiceQuerying) and the variations seed
        // (--disable-background-networking above). Chrome 155 on Ubuntu
        // 26.04 made the two requests as well, 79 and 82 ms after its
        // start. One sweep, of a single context, is left in every run on
        // Chrome 158, 387 to 460 ms before the page's request starts in 30
        // runs there, and no switch was found that ends it. The other four
        // are requests that reached the run's proxy with no page asking for
        // them: https://content-autofill.googleapis.com/v1/pages/... about
        // the forms of the page being read (AutofillServerCommunication),
        // https://www.google.com/async/folae (AimEnabled), Safe Browsing's
        // key at
        // https://www.gstatic.com/ohttp_gateway/hpke_public_keys/v1/sbc_prod
        // (SafeBrowsingHashPrefixRealTimeLookups) and, ten seconds after
        // the start, the optimization guide's models at
        // https://optimizationguide-pa.googleapis.com/v1:GetModels
        // (OptimizationHints). Chrome 155 on Ubuntu 26.04 made these four
        // requests as well. The last, DnsOverHttpsUpgrade, keeps the browser
        // from turning to a DNS over HTTPS server by itself where the
        // machine's resolver is one Chrome knows such a server for, as
        // 8.8.8.8 or 1.1.1.1: Chrome 155 on Ubuntu 26.04, with its profile's
        // Local State left as Chrome has it, asked
        // https://dns.google/dns-query from five seconds after its start
        // without this name and none with it. The Local State the run writes
        // holds that too (see start()). Chrome reads one value of this
        // switch, the last, so all ten go in it.
        "--disable-features=HttpsFirstBalancedModeAutoEnable,MediaRouter,WebRtcHideLocalIpsWithMdns,CertVerificationNetworkTime,NetworkTimeServiceQuerying,AutofillServerCommunication,AimEnabled,SafeBrowsingHashPrefixRealTimeLookups,OptimizationHints,DnsOverHttpsUpgrade",
        // The browser looks no name up itself: every name its own lookup is
        // asked for fails at once (^NOTFOUND), but 127.0.0.1, the proxy's
        // address. Its requests go through the proxy by name, so none needs
        // it; but a name a page gives WebRTC as another side's candidate was
        // looked up by the browser itself, a name ending in .local by asking
        // every network of the machine (mDNS) and any other by the DNS.
        // ^NOTFOUND is the word Chrome's rules fail a name with: ~NOTFOUND,
        // as it is often written, only changes the name, and with WebRTC's
        // mDNS names on such a name was still asked of the local network,
        // as "~NOTFOUND".
        "--host-resolver-rules=MAP * ^NOTFOUND, EXCLUDE 127.0.0.1",
        // No HTTP/3: with it, a site's Alt-Svc answer sends the browser's
        // next requests for an address of the site to another port, or to
        // another host, over UDP, past the address the run judged (see
        // address.js); over TCP each goes to the host and port it names.
        "--disable-quic",
        // Every request of the browser but those for the one host below goes
        // through the run's proxy (see proxy.js), those for this machine's
        // own addresses too, which the browser would otherwise send past any
        // proxy (<-loopback>), and WebRTC sends no UDP past it: with no
        // proxy that takes UDP, its connections go through the proxy too, a
        // TURN server's over TCP or TLS judged as any address a page asks
        // for is, and the names a page gives it for the other side are
        // looked up nowhere (see above). Chrome 155 and 157 take this policy
        // as --webrtc-ip-handling-policy; with
        // --force-webrtc-ip-handling-policy in its place a page's STUN
        // requests still reached a server on 127.0.0.1. The DNS over HTTPS
        // that Chrome 155 asked of a resolver it knows by itself, from about
        // five seconds after its start, goes past any proxy: the browser asks
        // none (see the Local State in start(), and DnsOverHttpsUpgrade
        // above), and where it did, as with Chrome's defaults, the lookup rule
        // above ended each request inside it, as it finds no name for that
        // server.
        // One host is sent past the proxy, so that nothing is sent to it at
        // all: the one Chrome's updater reports to (see UPDATER_HOST in
        // address.js). Past the proxy the browser has to look the name up
        // itself, and its own lookup finds no name (--host-resolver-rules
        // above), so every request for that host ends inside the browser
        // with net::ERR_NAME_NOT_RESOLVED, the browser's own and a page's,
        // on any port. Without the entry Chrome 155 on Ubuntu 26.04 asked
        // the proxy for https://update.googleapis.com/service/update2/json
        // 0.12 to 0.2 s after its start: in 16 runs of 0.1.4, whose browser
        // had no --disable-component-update, and at the same time with that
        // switch as without it; in easyfontkit's runs Chrome 155, once
        // that request was answered, fetched a component's file from
        // edgedl.me.gvt1.com. Chrome 158 on Ubuntu 22.04 sent its report as
        // it closed and five minutes after its start. No switch, feature or
        // preference was found that ends the report Chrome 158 sends as it
        // closes and five minutes after its start.
        `--proxy-server=http://127.0.0.1:${proxy.port}`,
        `--proxy-bypass-list=${BYPASS}`,
        "--webrtc-ip-handling-policy=disable_non_proxied_udp",
        ...args,
        // Chrome refuses to start as root without it (a container, a CI box).
        ...(process.getuid && process.getuid() === 0 ? ["--no-sandbox"] : []),
        "about:blank",
      ],
      // The browser starts in its profile, a folder of the run's own, and
      // never in the folder the run started in, which can hold files from
      // anywhere, as a folder of downloads does: what the browser, or a
      // program it starts, reads by a path from no folder in particular is
      // read from the folder it starts in. So each path it is handed is
      // whole: its profile, its temp folder and the folders of its PATH
      // (see standIns).
      { cwd: profile, stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], env: browserEnv(profile, { ...configIn(profile), ...downloads, ...tempWhole(), ...(temp ? { TMPDIR: temp } : {}), ...apart }) },
    );
  } catch (err) {
    removeProfile(profile);
    dropProfile(aside);
    return { unstarted: whyUnstarted(binary, err), profile };
  }
  let exited = false;
  // Whether the browser ended, or its connection closed, before close()
  // asked it to quit: it crashed, or something outside the run killed it,
  // and every page and window the run had still to take went with it. Or
  // it stopped answering (stalled): see watch.
  let lost = false;
  let stalled = false;
  let closing = false;
  // Which bound the pages passed as they stored data in the profile, "bytes"
  // or "files", once they did: the browser was killed then (see below).
  let stored = "";
  let meter = null;
  // What it said first and last, and the error a program that could not be
  // started at all gave: what is wrong with one that did not start. A
  // browser short of threads says so in its first lines and can then print
  // many more, of a service it starts again and again.
  let failed = null;
  let first = "";
  let said = "";
  let length = 0;
  const printed = () => (length <= 8_000 ? said : `${first}\n${said}`);
  child.on("exit", () => {
    exited = true;
    if (!closing) lost = true;
    clearInterval(meter);
  });
  child.on("error", (err) => {
    exited = true;
    failed = failed || err;
  });
  // Read on, so the browser is never held writing to it.
  if (child.stderr) {
    child.stderr.on("data", (d) => {
      length += d.length;
      if (first.length < 8_000) first = (first + d).slice(0, 8_000);
      said = (said + d).slice(-8_000);
    });
  }
  // lock: its lock folder, read once it answers (see lockFolderOf).
  const started = { child, profile, aside, lock: "", fetching };
  open.add(started);
  // Whether the start handed the browser over: only then does the pipe's
  // end, or a call with no answer, tell of a browser lost in the middle of
  // the run.
  let kept = false;
  // Whether it answered at all: one that never did is not asked to quit.
  let answered = false;
  const browser = pipeTo(child, {
    onClose: () => {
      if (kept && !closing) lost = true;
    },
    watch: () => (kept ? watch() : Promise.resolve(null)),
  });
  // Chrome is asked to quit first: killed outright, its helper processes go
  // on writing to the profile for a while and the folder cannot be removed.
  // Those still there once it has ended are killed, and the profile goes
  // once they have ended too. A profile that still cannot be removed is
  // left in the temp folder; the screenshots are not lost over it.
  const close = async () => {
    closing = true;
    clearInterval(meter);
    let killed = lost;
    // The browser's processes as they are now: those that descend from it
    // can be told only while it runs (see processesOf()).
    const processes = processesOf(child);
    // A browser that never answered is not asked.
    if (answered && !exited && !browser.closed()) {
      await browser.send("Browser.close", {}, 3_000, { fixed: true, watched: false }).catch(() => {});
      for (let i = 0; i < 50 && !exited; i++) await sleep(100);
    }
    browser.close();
    if (!exited) {
      killed = true;
      child.kill("SIGKILL");
    }
    for (let i = 0; i < 20 && !exited; i++) await sleep(100);
    // A program that a wrapper script left running beside the browser holds
    // the other ends of its pipes, and the run's process waited for that
    // program to end before it exited, the run over: they are let go of
    // once the browser has ended. One that could not be started for want of
    // file descriptors has none.
    const letGo = () => (child.stdio || []).forEach((stream) => stream && stream.destroy());
    if (exited) letGo();
    else child.once("exit", letGo);
    // Every process of the browser still there, as its network service,
    // which writes into the profile as it ends, killed and waited for, a
    // second at most (see endAll()).
    endAll(processes, profile);
    open.delete(started);
    const lock = started.lock || lockFolderOf(profile);
    const remove = (ms) => {
      removeProfile(profile, ms);
      removeProfile(aside, ms);
      removeLockFolder(lock);
      removeFetchFolders(fetching);
    };
    remove();
    // The helpers of a browser that was killed go on for a moment and make
    // its profile again: it is removed again once they have ended.
    for (let i = 0; i < 4 && killed; i++) {
      await sleep(200);
      if (fs.existsSync(profile) || (aside && fs.existsSync(aside))) remove(150);
    }
  };
  // The same of a browser the run was handed, whose folders are no longer
  // needed then. Those of a start that failed are removed once more (see
  // launch()).
  const end = async () => {
    await close();
    for (const folder of [profile, aside]) forgetTemp(folder);
  };
  // Whether the browser still answers, asked once a call to it or to one of
  // its tabs has had no answer for a while (see pipeTo()): asked for its
  // version, a running browser answers at once, whatever its pages do. One
  // that does not in PROBE_MS has stopped answering, as one that hung or
  // was stopped, or one on a machine too busy to run it: every window and
  // page the run has still to take would wait out its time for nothing. It
  // is killed, so each call under way or to come fails at once, and it
  // counts as lost. Resolves to the error a call fails with then, or null.
  let asking = null;
  const watch = () => {
    if (stalled) return Promise.resolve(Object.assign(new Error(STALLED), { stalled: true }));
    if (closing || lost || !browser) return Promise.resolve(null);
    asking =
      asking ||
      browser
        .send("Browser.getVersion", {}, PROBE_MS, { fixed: true, watched: false })
        .then(
          () => null,
          (err) => {
            if (!err.timedOut || closing || lost) return null;
            stalled = true;
            lost = true;
            child.kill("SIGKILL");
            // Every call to it fails at once from now on, closing a window
            // too, where each waited out its time.
            browser.fail(STALLED);
            return Object.assign(new Error(STALLED), { stalled: true });
          },
        )
        .finally(() => (asking = null));
    return asking;
  };
  // The browser reads its first call once it is up. It has the whole wait to
  // answer it, and the order to refuse downloads what is left of it,
  // whatever the run has left: the wait itself is what the run could give
  // it (see startWait).
  const until = Date.now() + wait;
  const left = () => Math.max(1, until - Date.now());
  let refused = "";
  let preloading = "";
  let unproxied = "";
  let late = null;
  try {
    // One that answers with an error has answered all the same.
    const version = await browser.send("Browser.getVersion", {}, left(), { fixed: true }).catch((err) => {
      if (err.answered) return {};
      throw err;
    });
    answered = true;
    // A page cannot make the browser save a file: a download it starts (a
    // link to an attachment, a redirect to one) is refused before anything
    // is written, in the Downloads folder or anywhere else. Said once, for
    // the whole browser, on the connection that lasts as long as it does:
    // Page.setDownloadBehavior on a tab lifts this for every tab as soon as
    // that tab's connection closes, and a tab closed right after a download
    // began saved it. A browser that does not take the order is not used.
    await browser.send("Browser.setDownloadBehavior", { behavior: "deny" }, left(), { fixed: true }).catch((err) => {
      if (err.answered) refused = err.message;
      throw err;
    });
    // Its own preloading is off, as its profile asks (see above), and its
    // requests go through its proxy, as it was started: one that says its
    // preloading is on, or cannot say, that runs without the run's switches
    // or with its own after them, or that sends its requests past the
    // proxy, is not used.
    ({ preloading, unproxied, late } = await startChecks(browser, left, profile, proxy, child.pid, seat));
    if (preloading || unproxied || late) throw new Error(preloading || unproxied || "late");
    // Read now: a browser that is quitting removes the link to it before
    // the folder, and a stop can land in between. In a profile that is the
    // browser's temp folder, it goes with the profile.
    started.lock = lockFolderOf(profile);
    kept = true;
    // What the pages store in the browser, measured from here on, the
    // profile as it is now set aside (see STORED_MOST).
    const before = folderSize(profile, Infinity);
    meter = setInterval(() => {
      if (closing || lost) return clearInterval(meter);
      const now = folderSize(profile, before.entries + STORED_FILES);
      if (!now.over && now.bytes - before.bytes <= STORED_MOST) return;
      stored = now.over ? "files" : "bytes";
      lost = true;
      clearInterval(meter);
      child.kill("SIGKILL");
      // Every call to it fails at once from now on.
      browser.fail(STORED);
    }, STORED_EVERY_MS);
    meter.unref();
    // gone(): whether the browser ended or stopped answering in the middle
    // of the run; stalled(): whether it stopped answering; stored(): which
    // bound its pages passed as they stored data in it, if they did;
    // profile: the folder they store it in (see STORED_MOST). guard: set by
    // the run, the rule for the addresses its pages may open (see address.js
    // and guardBrowser()). owners: by its id, the tab each tab, frame of a
    // tab and window a page opened belongs to. guarding, asking: see
    // guardBrowser().
    return { chrome: { pid: child.pid, browser, userAgent: String(version.userAgent || ""), close: end, watch, gone: () => lost, stalled: () => stalled, stored: () => stored, profile, guard: null, owners: new Map(), guarding: null, asking: 0 } };
  } catch {
    // No answer in the wait, an answer that refused, or a browser that
    // ended before it answered: its pipe closes a moment before it is
    // known to have ended.
    for (let i = 0; i < 20 && browser.closed() && !exited; i++) await sleep(100);
  }
  // What a browser that ended before it answered printed is read to its
  // end, five seconds at most, before it is judged: Google Chrome's
  // launcher on Linux passes it on through cat, which hands over the
  // loader's or the shell's line a few milliseconds after the browser
  // ended, and on a busy machine more than a second after it, and a
  // program a wrapper left running can hold the pipe open.
  if (exited && !answered && child.stderr && !child.stderr.destroyed) {
    await new Promise((done) => {
      const timer = setTimeout(done, 5_000);
      child.stderr.once("close", () => {
        clearTimeout(timer);
        done();
      });
    });
  }
  // Still running, with no answer and its pipe still open: on a busy
  // machine, or a browser that hangs. One that closed its pipe was not slow
  // to answer: Chrome short of threads closes it at once and can go on
  // running for seconds, and what it printed says why it did not start.
  const silent = !exited && !refused && !preloading && !unproxied && !late && !browser.closed();
  // A program the system could not start, or one that ended before it
  // answered as one the system cannot run does (see programs.js), and
  // what is wrong with it.
  const unstarted = failed ? whyUnstarted(binary, failed) : exited && !answered ? notRun(binary, printed()) : "";
  // A browser that ends before it answers, as Chrome does in a temp folder
  // whose path leaves no room for its lock's socket, leaves its lock folder
  // there, empty and with no link to it in the profile, and one of its
  // helpers can make the profile again a moment after it went. Both go once
  // the helpers have ended too.
  const deep = temp === profile && removeStrayLocks(new Set(), { dir: profile });
  await close();
  await sleep(300);
  removeProfile(profile);
  dropProfile(aside);
  return { shorter: temp !== null && temp !== ".", tooDeep: removeStrayLocks(locksBefore) || deep, silent, refused, preloading, unproxied, late, unstarted, said: exited && !answered ? printed() : "", profile };
}

// What the browser says of its preloading, and whether it sends its
// requests through the run's proxy, asked in its first tab, the one it
// starts with (about:blank), or in a tab of its own that is closed again
// when it has none yet, so no page is added beside the run's own: {
// preloading, unproxied, late }, the first two "" when it holds, else why
// the browser is not used, said after its name, unproxied for one that runs
// without the run's switches (see switchesSaid()) or sends its requests
// past the proxy, and late, the time its probes had and whether it was cut,
// when it did not finish the proxy's probes in their time (see
// proxySaid()), else null. left: the time the start has left; a call with
// no answer in it fails as start()'s others do. profile: the one the run
// made for it; proxy: the run's proxy; pid: the process the run started;
// seat: the folder the browser has to run in, "" for any (see start()).
async function startChecks(browser, left, profile, proxy, pid, seat) {
  const { targetInfos = [] } = await browser.send("Target.getTargets", {}, left(), { fixed: true });
  const first = targetInfos.find((info) => info.type === "page");
  const made = !first;
  const { targetId } = first || (await browser.send("Target.createTarget", { url: "about:blank" }, left(), { fixed: true }));
  let tab = null;
  let sessionId = "";
  try {
    ({ sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true }, left(), { fixed: true }));
    tab = browser.session(sessionId);
    const preloading = await preloadingSaid(tab, left, profile);
    const switches = preloading ? "" : await switchesSaid(browser, left, pid, proxy, seat);
    const said = preloading || switches ? { why: switches } : await proxySaid(tab, left, proxy);
    return { preloading, unproxied: said.why || "", late: said.late || null };
  } finally {
    // A tab made for it is gone before the run opens its own; the first tab
    // is let go of.
    if (tab) tab.close();
    if (made) await browser.send("Target.closeTarget", { targetId }, Math.min(5_000, left()), { fixed: true, watched: false }).catch(() => {});
    else if (sessionId) browser.send("Target.detachFromTarget", { sessionId }, 5_000, { fixed: true, watched: false }).catch(() => {});
  }
}

// What the browser says of its preloading, in the tab startChecks() gives
// it: "" when its own preloading is off, as its profile asks (see start()),
// else why it is not used. Preload.enable has it tell the state of its
// preloading first (Preload.preloadEnabledStateUpdated), where
// disabledByPreference is the profile's setting as the browser holds it: a
// Chrome policy (NetworkPredictionOptions) holds it in the profile's place,
// and a program that starts the browser with another profile of its own
// gives it that one's. A browser that answers Preload.enable with an error,
// or tells no state, cannot be told to preload nothing either. On Linux one
// that preloads is told apart from one that did not use that profile at
// all, as a browser installed as a snap or a Flatpak does, which sees a temp
// folder of its own where the profile's path names another folder, and as
// one does that a program starts with a profile of its own: told to lift a
// policy, the user of a snap had nothing to lift.
const AHEAD = "so it was not used: a page could have it open an address the run does not open, before the run had judged that address.";

async function preloadingSaid(tab, left, profile) {
  let state = null;
  tab.on("Preload.preloadEnabledStateUpdated", (p) => {
    if (!state) state = p;
  });
  try {
    await tab.send("Preload.enable", {}, left(), { fixed: true });
  } catch (err) {
    if (!err.answered) throw err;
    return `cannot say whether it preloads pages (${err.message}), ${AHEAD} Point CHROME_PATH at another browser.`;
  }
  // Told before the answer; a moment more for a browser that tells it
  // after.
  for (let i = 0; i < 10 && !state; i++) await sleep(50);
  if (!state) return `does not say whether it preloads pages, ${AHEAD} Point CHROME_PATH at another browser.`;
  if (state.disabledByPreference === true) return "";
  if (process.platform === "linux" && !usesProfile(profile)) return `did not use the profile the run made for it in the temp folder, ${os.tmpdir()}, and preloads pages, ${AHEAD} A browser installed as a snap or a Flatpak sees a temp folder of its own, and a program that starts the browser can give it a profile of its own: point CHROME_PATH at a browser from its own package, as Google Chrome's, or at the browser's own program, or point TMPDIR at a folder that browser can reach.`;
  return `preloads pages though its profile asks it not to, as a Chrome policy (NetworkPredictionOptions) or a program that starts it with a profile of its own can make it, ${AHEAD} Lift that policy, or point CHROME_PATH at the browser's own program.`;
}

// Whether the browser sends its requests through the run's proxy, as it is
// started (see start()), in the tab startChecks() gives it: { why: "" } once
// a plain http request and a tunnel for a name no lookup answers, and a
// request for an address of this machine, the proxy's probes (see
// proxy.js), have each reached the proxy through it, and WebRTC has sent no
// UDP to a STUN server of the run's own on 127.0.0.1 as it gathered its
// candidates, else { why }, why the browser is not used. A Chrome policy
// (ProxySettings) holds the browser's proxy in place of the switch, and a
// program that starts the browser can leave a switch out: such a browser
// asks the DNS itself and connects where it answers, sends its requests
// for this machine's own addresses past the proxy, or, with WebRTC's own
// policy (WebRtcIPHandling) or without its switch, sends UDP past it, each
// past the run's rule. { late }, for a browser that did not finish the
// three requests of the probes in their time and sent nothing the run saw
// past the proxy, of which nothing is known but that it was slow: judged by
// what the proxy had seen by then, a slow browser was said to be held by a
// policy. late is { ms, cut }: the time the probes had, and whether what
// the start had left made it shorter than PROBE_WAIT_MS. PROBE_WAIT_MS: how
// long the probes have to come, within the start's time. WebRTC is asked
// for GATHER_MS at most, and judged by the STUN packets that reached the
// run alone: a browser started as the run starts it sends none and is done
// gathering in a moment, one that sends them sends the first at once, and
// on a machine whose one network up is its loopback, as one offline or a
// container with no network, the browser does not say it is done for its
// first seconds, and waited for, that stopped each run there as one too
// slow for its checks, a site of the machine given as the address too.
// A round that ended with a probe the proxy did not see is run once more,
// whole, only when the browser's own words for each probe it did not see
// (the tab's Network.loadingFailed) are one of CLOSED_UNDER and nothing
// reached the run past the proxy, no request straight to its port and no
// UDP: the browser closed its own connection under the probe, as Chrome 158
// on the hosted service still did once in each of 30 runs as it built its
// certificate verifier anew, at the time of these checks (see navigate()).
// What the proxy saw in either round, and the UDP of both, is then judged as
// one round is. A probe that failed in other words, or went past the proxy,
// and a round that did not end in its time, are judged at once, as before.
// The second round's wait comes from what the start has left, as the
// first's does.
const PAST = "so it was not used: a page could have it reach an address the run does not open.";
const PROBE_WAIT_MS = 10_000;
const GATHER_MS = 1_500;

async function proxySaid(tab, left, proxy) {
  const stun = dgram.createSocket("udp4");
  let packets = 0;
  let result = {};
  let wait = 0;
  stun.on("message", () => packets++);
  stun.on("error", () => {});
  // The probes, by what the proxy calls each as it sees it (see proxy.js),
  // and the browser's own words for each that failed in a round, by its
  // address.
  const probes = { http: `http://${proxy.probe}/`, connect: `https://${proxy.probe}/`, loopback: proxy.loopback };
  const asked = new Map();
  const failed = new Map();
  tab.on("Network.requestWillBeSent", (p) => asked.set(p.requestId, String((p.request && p.request.url) || "")));
  tab.on("Network.loadingFailed", (p) => {
    if (asked.has(p.requestId)) failed.set(asked.get(p.requestId), String(p.errorText || ""));
  });
  try {
    await new Promise((resolve, reject) => {
      stun.once("error", reject);
      stun.bind(0, "127.0.0.1", resolve);
    });
    // A browser that will not say how its requests end is judged by one
    // round.
    await tab.send("Network.enable", { maxTotalBufferSize: 1, maxResourceBufferSize: 1 }, left(), { fixed: true }).catch((err) => {
      if (!err.answered) throw err;
    });
    for (let round = 1; ; round++) {
      asked.clear();
      failed.clear();
      wait = Math.max(1, Math.min(PROBE_WAIT_MS, left() - 1_000));
      const ask = (url) => `fetch(${JSON.stringify(url)}, { mode: "no-cors", cache: "no-store" }).then(() => 1, () => 0)`;
      // WebRTC gathers its candidates as the offer is set, and is done with
      // them once its state says complete, or GATHER_MS after the offer was
      // set: a STUN request comes as it starts.
      const gathered = `new Promise((done) => { try { const rtc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${stun.address().port}" }] }); const end = () => { rtc.close(); done(1); }; rtc.createDataChannel("probe"); rtc.onicegatheringstatechange = () => { if (rtc.iceGatheringState === "complete") end(); }; rtc.createOffer().then((offer) => rtc.setLocalDescription(offer)).then(() => setTimeout(end, ${GATHER_MS}), () => done(0)); } catch (e) { done(0); } })`;
      const expression = `Promise.race([Promise.all([${ask(probes.http)}, ${ask(probes.connect)}, ${ask(probes.loopback)}, ${gathered}]).then(() => "done"), new Promise((done) => setTimeout(() => done("late"), ${wait}))])`;
      ({ result = {} } = await tab.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, wait + 1_000, { fixed: true }).catch((err) => {
        if (!err.answered && !err.timedOut) throw err;
        return {};
      }));
      // A packet on its way from the browser's process to this one.
      await sleep(100);
      const unseen = Object.keys(probes).filter((kind) => !proxy.saw(kind));
      const dropped = result.value === "done" && unseen.length > 0 && !proxy.saw("direct") && !packets && unseen.every((kind) => CLOSED_UNDER.has(failed.get(probes[kind])));
      if (round > 1 || !dropped) break;
    }
  } finally {
    stun.close();
  }
  // What the proxy did not see tells only of a browser that finished the
  // probes; what reached the run past the proxy tells of any: a request
  // for this machine's own address straight to the proxy's port, and a
  // STUN request at the run's own socket, as a browser without the run's
  // WebRTC policy sends, which then waits for an answer longer than the
  // probes have.
  const done = result.value === "done";
  if (done && (!proxy.saw("http") || !proxy.saw("connect"))) return { why: `does not send its requests through the proxy the run starts for it, as a Chrome policy (ProxySettings) or a program that starts it without the run's switches can make it, ${PAST} Lift that policy, or point CHROME_PATH at the browser's own program.` };
  if (proxy.saw("direct") || (done && !proxy.saw("loopback"))) return { why: `sends its requests for this machine's own addresses past the proxy the run starts for it, as a program that starts it without the run's switches can make it, ${PAST} Point CHROME_PATH at the browser's own program.` };
  if (packets) return { why: `sends WebRTC's UDP past the proxy the run starts for it, as a Chrome policy (WebRtcIPHandling) or a program that starts it without the run's switches can make it, ${PAST} Lift that policy, or point CHROME_PATH at the browser's own program.` };
  if (!done) return { late: { ms: wait, cut: wait < PROBE_WAIT_MS } };
  return { why: "" };
}

// Whether the browser runs with the run's switches that hold it to its
// proxy, those no probe of the start's sees whole (see start()): its
// --proxy-server, --proxy-bypass-list and --webrtc-ip-handling-policy,
// MediaRouter and WebRtcHideLocalIpsWithMdns in its --disable-features, and
// its --host-resolver-rules. Chrome takes the last value of a switch it is
// given more than once, so a program that starts the browser with a switch
// of its own after the run's had it do what that switch says, past the
// proxy, while it passed every probe: with a --proxy-bypass-list of its own
// that kept <-loopback> and named one port of 127.0.0.1, a page's pictures
// and fetch() reached that port of this machine, so the list is taken only
// when it is the run's whole value (see BYPASS); with a --disable-features
// of its own, its Media Router searched every network of the machine for
// screens to cast to and connected to each that answered; and one that left
// the switches out looked up itself a name a page gave WebRTC. The probes
// see only the proxy's own port and a name no lookup answers, and WebRTC's
// UDP in the moment they wait. --no-proxy-server, --proxy-pac-url and
// --proxy-auto-detect, which Chrome takes in place of --proxy-server
// wherever they stand, are not taken either. On Linux the browser's
// command line is read in /proc, for the process the browser says is its
// own (SystemInfo.getProcessInfo) once that is the one the run started or
// one under it, so a browser a program starts apart from the run, as a
// launcher that detaches it does, is not used. Chrome keeps its command
// line there as its words joined by spaces, a switch after a space with --
// or - before its name, and can put switches of its own before the address
// it opens: the value of each switch of the run's is read from the last
// switch of its name to the next space, and is taken only when it is the
// run's and what follows is another switch, the address the run opens,
// about:blank, at the end, or the end. Of a line longer than LINE_GIVEN
// Linux gives that much and no zero byte at its end, and a switch of a
// program's own can stand past it, so there the browser says the line itself
// (SystemInfo.getInfo): until 0.2.0 such a switch was not seen.
// The other names in the run's --disable-features and the switches that
// keep the browser from requests of its own (see start()) are not read
// back: without them the browser asks for more by itself, each request
// through the run's proxy as a page's goes, or for the one host the bypass
// list names, where it ends inside the browser.
// A value of a program's own that reads there as the run's followed by
// more words is not told apart from the run's (see the README).
// And whether the browser runs in its profile, where it finds one of its
// folders by the one it runs in (seat, see start()): a program can go to
// another folder before it starts the browser, and its lock, or the first
// bytes of a download, would come into that one. "" when all of it holds, and
// on other systems, where nothing is read, else why the browser is not used,
// said after its name.
const LINE_GIVEN = 4_096;
const OWN_FEATURES = ["MediaRouter", "WebRtcHideLocalIpsWithMdns"];
const OWN_RULES = "MAP * ^NOTFOUND, EXCLUDE 127.0.0.1";
// What the browser is told to send past its proxy, one value for the launch
// arguments and for the read-back: nothing of this machine's own
// (<-loopback> takes away Chrome's own rule, which sends loopback addresses
// past any proxy), and the one host Chrome's updater reports to, whose
// requests so end inside the browser (see the launch arguments). It holds
// no space, so switchesSaid() reads it whole from the command line, and a
// browser with any other list, <-loopback> alone too, is not used, but for
// one written to read there as the run's followed by more words, which
// Chrome takes as more of the list (see above and the README).
const BYPASS = `<-loopback>;${UPDATER_HOST}`;
const OVERRIDES = ["no-proxy-server", "proxy-pac-url", "proxy-auto-detect"];
const UNSWITCHED = "as a program that starts it with switches of its own after the run's, or without the run's, can make it, so it was not used";

async function switchesSaid(browser, left, pid, proxy, seat) {
  if (process.platform !== "linux") return "";
  const cannot = (why) => `cannot say which switches it runs with (${why}), so it was not used: with switches of its own after the run's it could reach an address the run does not open, past the proxy the run starts for it. Point CHROME_PATH at the browser's own program.`;
  let processInfo = [];
  try {
    ({ processInfo = [] } = await browser.send("SystemInfo.getProcessInfo", {}, left(), { fixed: true }));
  } catch (err) {
    if (!err.answered) throw err;
    return cannot(err.message);
  }
  const own = (Array.isArray(processInfo) ? processInfo : []).find((one) => one && one.type === "browser");
  if (!own || !Number.isInteger(own.id) || own.id < 1) return cannot("it names no process of its own");
  if (!startedBy(own.id, pid)) return cannot(`its process, ${own.id}, is not one the run started`);
  if (seat && !sameFolder(`/proc/${own.id}/cwd`, seat)) return `runs in another folder than the one the run started it in, as a program that starts it can make it, so it was not used: with a temp folder as this one, ${os.tmpdir()}, it finds folders of its own by the one it runs in, and what it keeps there, the first bytes of a download too, would go elsewhere. Point CHROME_PATH at the browser's own program, or TMPDIR at a folder with a shorter path and no line break in it.`;
  let line = "";
  try {
    line = fs.readFileSync(`/proc/${own.id}/cmdline`, "latin1");
  } catch (err) {
    return cannot(`its command line could not be read, ${err.code || err.message}`);
  }
  if (line.length >= LINE_GIVEN && !line.endsWith("\0")) {
    try {
      line = (await browser.send("SystemInfo.getInfo", {}, left(), { fixed: true })).commandLine || "";
    } catch (err) {
      if (!err.answered) throw err;
      line = "";
    }
    if (!line) return cannot(`its command line is longer than the ${LINE_GIVEN} bytes Linux gives of it, and it does not say the rest`);
  }
  line = line.replace(/\0/g, " ").replace(/ +$/, "");
  // The value of the last switch of that name, to the next space, or null
  // for none; "" for one whose value does not end where a switch, the
  // run's about:blank at the end, or the line does, which no value of the
  // run's is: a browser that adds no switch of its own has the run's last
  // switch before that address.
  const last = (name) => {
    let at = -1;
    const pattern = new RegExp(`(?:^| )--?${name}=`, "g");
    for (let found = pattern.exec(line); found; found = pattern.exec(line)) at = found.index + found[0].length;
    if (at < 0) return null;
    const words = line.slice(at).split(" ");
    let value = words[0];
    // The run's rules hold spaces: they are read whole where they are there.
    if (name === "host-resolver-rules" && line.startsWith(OWN_RULES, at)) value = OWN_RULES;
    const after = line.slice(at + value.length);
    return after === "" || after === " about:blank" || after.startsWith(" -") ? value : "";
  };
  const has = (name) => new RegExp(`(?:^| )--?${name}(?:=| |$)`).test(line);
  const named = (last("disable-features") || "").split(",").map((one) => one.split("<")[0]);
  if (!OWN_FEATURES.every((one) => named.includes(one))) return `runs without ${OWN_FEATURES.join(" and ")} in its last --disable-features, ${UNSWITCHED}: a page could have it search this machine's networks for screens to cast to and connect to them, past the proxy the run starts for it. Point CHROME_PATH at the browser's own program.`;
  if (last("host-resolver-rules") !== OWN_RULES) return `runs without the run's --host-resolver-rules last, ${UNSWITCHED}: a page could have it look a name up itself and reach an address the run does not open, past the proxy the run starts for it. Point CHROME_PATH at the browser's own program.`;
  const override = OVERRIDES.find(has);
  if (override) return `runs with --${override}, which Chrome takes in place of the run's --proxy-server, as a program that starts it with switches of its own can make it, so it was not used: a page could have it reach an address the run does not open, past the proxy the run starts for it. Point CHROME_PATH at the browser's own program.`;
  for (const [name, value] of [["proxy-server", `http://127.0.0.1:${proxy.port}`], ["proxy-bypass-list", BYPASS], ["webrtc-ip-handling-policy", "disable_non_proxied_udp"]]) {
    if (last(name) !== value) return `runs without the run's --${name} last, ${UNSWITCHED}: a page could have it reach an address the run does not open, past the proxy the run starts for it. Point CHROME_PATH at the browser's own program.`;
  }
  return "";
}

// Whether two paths lead to one folder, by its numbers on its disk.
function sameFolder(a, b) {
  try {
    const [x, y] = [a, b].map((at) => fs.statSync(at, { bigint: true }));
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

// Whether the process pid is root, or one under it, by the parent each
// process has in /proc.
function startedBy(pid, root) {
  let at = pid;
  for (let i = 0; i < 64 && at > 1; i++) {
    if (at === root) return true;
    try {
      const stat = fs.readFileSync(`/proc/${at}/stat`, "latin1");
      at = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
    } catch {
      return false;
    }
  }
  return false;
}

// Whether a browser that answers uses the profile the run made for it: on
// Linux it holds its lock there from its start, a link named SingletonLock.
function usesProfile(profile) {
  try {
    return fs.lstatSync(path.join(profile, "SingletonLock")).isSymbolicLink();
  } catch {
    return false;
  }
}

// The setting that names the temp folder: on Windows Node reads TEMP, and TMPDIR
// nowhere.
const tempSetting = () => (process.platform === "win32" ? "TEMP" : "TMPDIR");

// Why the temp folder could not take the browser's profile or its stand-ins
// (see standIns), from the error the system gave, and what to do. A full
// disk quota has no name in Node: errno -122 on Linux. A temp folder whose
// path, or a name in it, is too long for the profile in it, as one of 4064
// bytes or more is, where a path takes 4095, was one this user could not
// write to, "(name too long)".
function unwritten(err) {
  if (err.code === "ENAMETOOLONG") return `the temp folder's path, ${os.tmpdir()}, or a name in it, is too long for the browser's profile in it. Point ${tempSetting()} at a folder with a shorter path`;
  const why = err.errno === -122 ? "your disk quota is full" : programs.worded(err);
  return `the temp folder, ${os.tmpdir()}, cannot be written (${why}). Point ${tempSetting()} at a folder this user can write to`;
}

// Removes a browser's profile, trying again while a helper of the browser
// still writes in it, and leaves what cannot be removed for the system's
// temp clean-up: a removal that fails is no reason to lose a run, nor to
// say why a browser did not start in other words. Whether it is gone is
// looked at after each try, and one still there is removed again a little
// later each time, for ms in all at most. Node.js 24 does none of that by
// itself: its removal does not wait between the tries maxRetries asks for,
// gives an error with no code for a folder in use, and with force can leave
// a folder and say nothing, as it did with one file descriptor free. The
// temp folder of the browser's own beside the profile goes the same way,
// where it has one (see tempFor()); "" for none.
// Where others may give a name in the temp folder to something else, only the
// folder the run made goes by its name, or one that a helper made again in the
// very folder the first was in, which is this user's alone (temp.js isOurs()).
function removeProfile(profile, ms = 2_000) {
  const until = Date.now() + ms;
  for (let wait = 20; profile && fs.existsSync(profile) && isOurs(profile); wait = Math.min(2 * wait, 200)) {
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch {
      // Something still writes in it, or no file descriptor is left to list
      // it with.
    }
    if (!fs.existsSync(profile) || Date.now() + wait > until) return;
    pause(wait);
  }
}

// The same for the last time: with the folder around it, where it has one.
function dropProfile(profile) {
  removeProfile(profile);
  forgetTemp(profile);
}

// The folder for a browser's profile in the temp folder `temp`, this user's
// alone. Where others may give it another name, as in a team's folder TMPDIR
// can point at, it is one with a random name in one they cannot look in (see
// temp.js), so none of them can have another folder ready at its path, and the
// run removes it only while it is the one it made (see removeProfile()). Until
// 0.2.1 whoever may write there could have the browser write its profile into
// another folder of this user's, and the run take that one away at its end. The
// name is no secret once the browser runs: its command line shows the path. A
// disk that gives every folder the same mode, as NTFS by ntfs-3g gives 0777,
// keeps no folder anyone's alone, so the profile goes to /tmp or /var/tmp from
// there.
function profileIn(temp) {
  if (!othersRename(temp)) return makeTemp(temp, PROFILE);
  const tried = fs.mkdtempSync(path.join(temp, PROFILE));
  const kept = ownAlone(tried);
  fs.rmdirSync(tried);
  const made = kept ? makeTemp(temp, PROFILE) : tempAside();
  if (!made) throw new Error("its disk gives every folder the same mode, so other users could change what the browser keeps there, and /tmp and /var/tmp take none");
  return made;
}
const PROFILE = "easyscreenshotkit-chrome-";

// What is wrong with a browser the system could not start, from the error
// it gave, as a sentence that ends with how to get one that runs.
function whyUnstarted(binary, err) {
  if (programs.SHORT[err.code]) return `${programs.SHORT[err.code]}.`;
  const place = programs.places.get(binary) || programs.found(binary, { name: path.basename(binary), where: "", fix: FIX.found });
  return programs.told(place, programs.explain(binary, { error: err }));
}

// What is wrong with a browser that ended before it answered, when the
// loader or the shell said so, or when its file is no program of this
// system, as an empty or a text file with no #! line that the shell ran to
// nothing, or one for another system: "" for any other, as a browser that
// crashed as it started.
function notRun(binary, stderr) {
  const what = programs.unrun(binary, { stderr }) || programs.whatItIs(programs.kindOf(binary));
  if (!what) return "";
  const place = programs.places.get(binary) || programs.found(binary, { name: path.basename(binary), where: "", fix: FIX.found });
  return programs.told(place, what);
}

// The variables that name a temp folder, each as a whole path where it names
// one from the folder the run started in, as the browser starts in another
// (see start()), and nothing to add for one that is whole or not set. Nor
// for any where that folder is not there any more, so that it has no path:
// 0.2.0 said there, with a TMP of that kind beside a whole TMPDIR, that the
// browser could not be started.
function tempWhole() {
  const from = startedIn();
  if (from === null) return {};
  const names = process.platform === "win32" ? ["TEMP", "TMP"] : ["TMPDIR", "TMP", "TEMP"];
  return Object.fromEntries(names.filter((name) => process.env[name] && !path.isAbsolute(process.env[name])).map((name) => [name, path.resolve(from, process.env[name])]));
}

// The temp folder a browser on Linux is handed, where it makes its lock's
// socket, whose path has room for 107 bytes (see roomIn): its profile, so that
// all it leaves there goes with the profile, by its whole path where the
// socket has room there, and else as ".", the folder the browser starts in,
// which leaves room however long the path is (see switchesSaid()). A temp
// folder of a longer path stopped a run until 0.2.0 but where TMPDIR named it
// from the folder the run started in, where the browser started too. It is
// never the run's temp folder, as it was up to 0.2.2 where the socket had room
// there and none in the profile: Chrome makes each piece of memory it shares
// as a hidden file in its temp folder (.com.google.Chrome. and six
// characters) and takes the name away a moment later, so one killed in that
// moment left the file where nothing of the run's looks for it. own: false for
// a browser whose lock did not fit after all, which takes ".". null elsewhere,
// where the system names the folder.
//
// The browser makes the folder of that socket with mode 0700, looks at the
// mode it has, and ends where it is another, as on a disk that gives every
// folder the same mode, NTFS by ntfs-3g: the profile, the temp folder and
// "." are all on the disk the profile was just made on with that mode, so
// where it has not kept it the browser gets a folder of its own in /tmp or
// /var/tmp (aside, "" for none), which goes with the profile. Until 0.2.0
// it "did not start" there.
function tempFor(profile, own) {
  if (process.platform !== "linux") return { temp: null, aside: "" };
  if (!ownAlone(profile)) {
    const aside = tempAside();
    if (aside) return { temp: aside, aside };
  }
  return { temp: own && roomIn(profile) ? profile : ".", aside: "" };
}

// Whether the disk kept the mode of a folder made for this user alone.
const ownAlone = (folder) => (fs.statSync(folder).mode & 0o777) === 0o700;

function tempAside() {
  for (const dir of ["/tmp", "/var/tmp"]) {
    try {
      const made = makeTemp(dir, "easyscreenshotkit-temp-");
      if (ownAlone(made)) return made;
      fs.rmdirSync(made);
      forgetTemp(made);
    } catch {
      // None to be had there.
    }
  }
  return "";
}

// The browser's environment: the run's, with more (see configIn and
// standIns), and PATH's absolute folders alone, after the stand-ins on
// Linux (program.js wholePath()), as every program the kit starts gets
// them. On Linux it has no display either, as it draws headless: the
// desktop's display, X11's or Wayland's, is a way to the desktop too, for
// the browser and for what it starts. DISPLAY is unset, and so is
// WAYLAND_SOCKET, a connection handed down open. WAYLAND_DISPLAY is a path
// in the browser's profile that is never made, which libwayland takes for
// the socket itself: unset, it looks for wayland-0 in XDG_RUNTIME_DIR,
// where a Wayland desktop's display is, and the browser sets it to that
// for the programs it starts.
function browserEnv(profile, more) {
  const env = { ...process.env, ...more };
  if (process.platform === "linux") {
    delete env.DISPLAY;
    delete env.WAYLAND_SOCKET;
    env.WAYLAND_DISPLAY = path.resolve(profile, "easyscreenshotkit-no-display");
  }
  return wholePath(env);
}

// On Linux the browser hands an address of a kind it does not open itself,
// mailto:, news: or snews:, to a program of the machine without asking. On
// a desktop it asks the desktop's portal (org.freedesktop.portal.OpenURI)
// over the session bus, and the portal starts the user's own mail program
// with what the site wrote in the address; with no portal to ask, it starts
// xdg-email or xdg-open by its name through PATH, which did the same, and
// on a service that runs the kit for many people started xdg-open there.
// Before either, it starts xdg-settings through PATH, twice, to ask which
// program opens such an address (tel: too), which runs xdg-mime.
// So the browser starts with a session bus where nothing listens, a socket
// in its profile that is never made (unset, a bus can be looked for in
// XDG_RUNTIME_DIR, where the desktop's is, as libdbus does), with no
// display (see browserEnv), and with stand-ins first on its PATH for the
// programs it hands an address to (HANDED_TO) and for those it asks
// (ASKED), in a folder of its profile: each a link to itself, which the
// system cannot follow. The browser starts such a program by its name
// through glibc's execvp, which ends its search of PATH at a name it
// cannot follow (ELOOP) and starts nothing, so no process is started at
// all, from a temp folder mounted noexec too, as the link is never
// followed to a file. Until 0.2.0 each was a link to true, or to false for
// those it asks, which started nothing more but was started with the
// page's address, or the name of a scheme of the page's, on its command
// line, which every user of the machine can read in /proc (the injection
// audit's EFK-P13 and P27, D6 of its I2 design). A shell looks on PATH by
// itself and goes past such a link to a program of that name later on
// PATH, so this holds for programs started as the browser starts them.
// After the stand-ins come PATH's absolute folders alone, in their order
// (program.js wholePath()): a folder of PATH named from the folder a
// program starts in, as "", "." and bin or ./bin are, was handed on, and
// google-chrome on PATH, the browser the kit finds there, is a script that
// starts readlink, dirname, mkdir and cat by their names before the
// browser, which started in the folder the run started in, so a program of
// such a name there, or in a folder named from there, ran where such a
// folder came first. The browser now starts in its profile (see start()),
// and no such folder is handed to it either. Returns the browser's PATH and
// bus, once its PATH starts with the folder of stand-ins and each of those
// names there is a link the system cannot follow, or { problem }: why not,
// as the temp folder is on a disk that takes no symbolic links, where the
// browser could not make the lock of its profile either, it cannot be
// written, as on a disk or a quota that is full, or the temp folder's path
// has in it the character that parts the folders of PATH, which led the
// browser to the real programs.
const HANDED_TO = ["xdg-open", "xdg-email", "x-www-browser", "www-browser", "sensible-browser"];
const ASKED = ["xdg-settings", "xdg-mime"];

// Whether a name is a link the system cannot follow, as a link to itself
// is: a start of it fails with ELOOP.
function loops(file) {
  try {
    if (!fs.lstatSync(file).isSymbolicLink()) return false;
    fs.statSync(file);
    return false;
  } catch (err) {
    return err.code === "ELOOP";
  }
}

function standIns(profile) {
  const dir = path.resolve(profile, "easyscreenshotkit-handlers");
  const { PATH } = wholePath(process.env, { first: [dir] });
  let failed = null;
  try {
    fs.mkdirSync(dir);
    // Each a link to its own name, in its own folder.
    for (const name of [...HANDED_TO, ...ASKED]) fs.symlinkSync(name, path.join(dir, name));
  } catch (err) {
    // Said below: the names do not lead to stand-ins.
    failed = err;
  }
  // execvp looks in the folders of PATH in their order, so the first is
  // the folder of stand-ins, where each name stops its search.
  if (PATH.split(path.delimiter)[0] === dir && [...HANDED_TO, ...ASKED].every((name) => loops(path.join(dir, name)))) {
    return { PATH, DBUS_SESSION_BUS_ADDRESS: `unix:path=${busPath(path.resolve(profile, "easyscreenshotkit-no-bus"))}` };
  }
  const tmp = os.tmpdir();
  // A disk that takes no links answers EPERM, EOPNOTSUPP or ENOSYS; Node
  // calls EOPNOTSUPP ENOTSUP, as on Linux the two are one number.
  if (failed && failed.syscall === "symlink" && ["EPERM", "ENOTSUP", "ENOSYS"].includes(failed.code)) return { problem: `the temp folder, ${tmp}, is on a disk that takes no symbolic links, which the browser's profile needs. Point TMPDIR at a folder on another disk` };
  if (dir.includes(path.delimiter)) return { problem: `the temp folder's path, ${tmp}, has a ${path.delimiter} in it, which parts the folders of PATH. Point TMPDIR at a folder whose path has none` };
  // Any other error, as a disk or a quota that filled after the profile was
  // made, is said in the system's words, as one that kept the profile from
  // being made is.
  if (failed) return { problem: unwritten(failed) };
  // Links the disk made but follows, as a file system that resolves a
  // link to its own name some other way would.
  return { problem: `the temp folder, ${tmp}, is on a disk where a link to itself does not stop a program's start, as the browser's stand-ins need. Point TMPDIR at a folder on another disk` };
}

// A path as a D-Bus address writes it: each byte but a letter, a digit and
// -_/.\* as %xx.
const busPath = (file) => Array.from(Buffer.from(file, "utf8"), (byte) => (/[-0-9A-Za-z_/.\\*]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `%${byte.toString(16).padStart(2, "0")}`)).join("");

// On Linux a browser keeps its crash reports in the folder of the user's own
// browser of its kind (~/.config/google-chrome/Crash Reports), whatever
// profile it is given: it rewrote a file there each time it started, and one
// that crashed left a report there with its command line, which nothing
// removed. CHROME_CONFIG_HOME puts that folder in its profile, so it goes
// with the profile. Elsewhere it is left as it is.
function configIn(profile) {
  return process.platform === "linux" ? { CHROME_CONFIG_HOME: profile } : {};
}

// The line of user-dirs.dirs that names the profile's Downloads folder (see
// downloadsIn()), in quotes, with a backslash before a quote, a backslash, a $
// or a backquote, as the file is read. The browser reads it by lines, 511
// bytes at most at a time: where a line feed in the profile's path, or its
// length, would cut the line, it names the folder by way of the one the
// browser runs in, which is its profile (see switchesSaid()). Until 0.2.0 it
// was cut, so that with such a temp folder the first bytes of a download went
// to the folder that the part before the cut names, outside the profile.
const BY_ITS_FOLDER = 'XDG_DOWNLOAD_DIR="/proc/self/cwd/Downloads"';
function downloadsLine(profile) {
  const line = `XDG_DOWNLOAD_DIR="${path.join(profile, "Downloads").replace(/["\\$`]/g, "\\$&")}"`;
  return line.includes("\n") || Buffer.byteLength(line) > 511 ? BY_ITS_FOLDER : line;
}

// On Linux the browser writes what a download it refuses sends to a
// hidden file in the user's Downloads folder (.com.google.Chrome. and six
// characters) and removes it a moment later: a browser killed in that
// moment left the site's bytes there, and the suite's runs wrote there in
// the user's own home. It finds that folder as xdg-user-dirs names it, in
// user-dirs.dirs of the config folder (XDG_CONFIG_HOME, ~/.config by
// default), so the browser gets a config folder in its profile whose
// user-dirs.dirs names the profile's Downloads folder, which goes with the
// profile (see downloadsLine()).
// That config folder links to every other entry of the user's own config
// folder, so the browser reads the user's fonts and other settings as
// before; the links go with the profile and what they lead to stays. On
// Linux that config folder is what moves the file: with the profile's
// Preferences naming the Downloads folder alone, Chrome still wrote it in
// the user's. The Preferences name that folder too (see start()), for the
// other systems, which no run has tried. Gives what to add to the
// browser's environment.
function downloadsIn(profile) {
  if (process.platform !== "linux") return {};
  const config = path.resolve(profile, "easyscreenshotkit-config");
  fs.mkdirSync(config);
  const given = process.env.XDG_CONFIG_HOME;
  const own = path.resolve(given && path.isAbsolute(given) ? given : path.join(process.env.HOME || os.homedir(), ".config"));
  let names = [];
  try {
    names = fs.readdirSync(own);
  } catch {
    // None, or none to read: there is nothing to keep.
  }
  for (const name of names) {
    if (name === "user-dirs.dirs") continue;
    try {
      fs.symlinkSync(path.join(own, name), path.join(config, name));
    } catch {
      // Left out.
    }
  }
  fs.writeFileSync(path.join(config, "user-dirs.dirs"), `${downloadsLine(profile)}\n`);
  return { XDG_CONFIG_HOME: config };
}

// The longest path a socket can have: 107 bytes on Linux, 103 on macOS.
const SOCKET_PATH_MAX = process.platform === "darwin" ? 103 : 107;

// Whether a browser's lock fits in a folder: the path of its socket there,
// in a lock folder with the longest name one of the browsers easyscreenshotkit
// finds gives it, Chromium's.
function roomIn(folder) {
  return Buffer.byteLength(path.join(folder, "org.chromium.Chromium.XXXXXX", "SingletonSocket")) <= SOCKET_PATH_MAX;
}

// After a browser that did not start: removes the lock folders that came
// into the temp folder since it started (before: the names there then) and
// are too deep for their socket. No browser can use one of those, so none
// is the lock of another browser starting at the same moment, empty for an
// instant too. Returns whether there was one.
function removeStrayLocks(before, { dir = os.tmpdir(), max = SOCKET_PATH_MAX } = {}) {
  let found = false;
  for (const name of lockFolders(dir)) {
    if (before.has(name) || Buffer.byteLength(path.join(dir, name, "SingletonSocket")) <= max) continue;
    found = true;
    removeLockFolder(path.join(dir, name));
  }
  return found;
}

// In its first seconds a browser makes a folder in its temp folder for what
// it downloads for itself (com.google.Chrome.chrome_chrome_url_fetcher_.XXXXXX
// and the like; chrome_url_fetcher_XXXX_XXXX on Windows) and another to unpack
// it in (chrome_Unpacker_BeginUnzipping), and leaves them there when it quits
// or is killed before that has ended.
function fetchFolders(dir = os.tmpdir()) {
  try {
    return new Set(fs.readdirSync(dir).filter((name) => /chrome_(url_fetcher|Unpacker)_/.test(name)));
  } catch {
    return new Set();
  }
}

// Once a browser has ended, removes such folders that came since it started
// (before: the names there then), with what they hold: a browser that ended
// in its first seconds left a part of its download in them. One that another
// browser made a moment ago costs that browser a download of its own, which
// it does again. before: null when the browser had a temp folder of its own.
// None goes where others may give a folder another name (see temp.js): one of
// this user's own, by such a name, would.
function removeFetchFolders(before, dir = os.tmpdir()) {
  if (!before || othersRename(dir)) return;
  for (const name of fetchFolders(dir)) {
    if (before.has(name)) continue;
    try {
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    } catch {
      // Held open by a browser still at it (Windows), or gone already.
    }
  }
}

// The devices a page is captured on. A phone is a phone to the site: its
// size, a touch screen, and the user agent (with the client hints Chrome
// sends) of that phone's browser, so a site that picks its mobile layout by
// the browser sends it too. A narrowed desktop window is not enough: tables
// came out wrapped word by word, and some sites kept their desktop layout.
const ANDROID_MODEL = "Pixel 8";
// Safari's version on the iPhone and the iPad. iPhone Duo's browser begins at
// 27.1. Since iOS 26 its user agent names 18.6 as the system on every device,
// and its own version beside it.
const SAFARI = "27.1";

function userAgentFor(device, chromeAgent) {
  const major = (/Chrome\/(\d+)/.exec(chromeAgent) || [])[1] || "141";
  // Chrome's own name in the client hints of a device the kit speaks for.
  const hints = {
    brands: [{ brand: "Chromium", version: major }, { brand: "Not?A_Brand", version: "24" }],
    fullVersionList: [{ brand: "Chromium", version: `${major}.0.0.0` }, { brand: "Not?A_Brand", version: "24.0.0.0" }],
  };
  if (device.agent === "android") {
    return {
      userAgent: `Mozilla/5.0 (Linux; Android 14; ${ANDROID_MODEL}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`,
      platform: "Linux aarch64",
      userAgentMetadata: { ...hints, platform: "Android", platformVersion: "14.0.0", architecture: "", model: ANDROID_MODEL, mobile: true },
    };
  }
  if (device.agent === "iphone") {
    return {
      userAgent: `Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${SAFARI} Mobile/15E148 Safari/604.1`,
      platform: "iPhone",
    };
  }
  // Safari on an iPad asks a site for its desktop version, as a Mac's does,
  // and a script tells it from one by its touch screen alone.
  if (device.agent === "ipad") {
    return {
      userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${SAFARI} Safari/605.1.15`,
      platform: "MacIntel",
    };
  }
  // A Mac app's picture shows the site as a Mac has it, wherever the run is:
  // one that names the visitor's keys or system showed Ctrl K and a download
  // for Linux in it.
  if (device.agent === "mac") {
    return {
      userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
      platform: "MacIntel",
      userAgentMetadata: { ...hints, platform: "macOS", platformVersion: "26.0.0", architecture: "arm", bitness: "64", model: "", mobile: false },
    };
  }
  // Headless Chrome says "HeadlessChrome" in its user agent, and some sites
  // answer that with a stripped page; the tab says "Chrome", as the same
  // browser with a window would.
  return { userAgent: chromeAgent.replace("HeadlessChrome", "Chrome") };
}

// Whether an address is of a kind the browser does not open as a page but
// hands to a program of the machine: anything with a scheme of its own that
// is no web address and none of the browser's own. The guard below judges by
// the same two tests, written into it from these.
const SCHEMED = /^[a-z][a-z0-9+.-]*:/i;
const BROWSERS_OWN = /^(https?|about|data|blob|javascript|file|filesystem|chrome|chrome-error|devtools):/i;
const outside = (url) => SCHEMED.test(String(url || "")) && !BROWSERS_OWN.test(String(url));

// Where the kit can put nothing in the way of the programs the browser hands
// such an address to, as it does on Linux (see standIns()): on macOS and
// Windows the browser asks the system, which opens the person's mail program
// with what the site wrote in a mailto: address. There each document of a
// tab for a site gets a guard before its own scripts run, in a world of the
// kit's own the page's scripts cannot reach, which cancels a move to such an
// address before the browser acts on it, as easyfontkit's does: one that a
// document makes of itself, by a script, a refresh, a form or a link, or
// that a page makes of a frame of its own site. The document goes on as if
// it had not made the move, one still loading too, and Chrome 155 told the
// tab nothing of it, so the guard keeps the address for the notes (see
// tellHeld()). The guard sees neither a frame's first address, nor a frame
// of another site, whose documents this session does not hold, nor one with
// no origin of its own, as a sandboxed one or one at a data: address, in
// which the browser fires no navigate event, nor one at about:blank as it is
// made, nor a window, whatever it opens at: those reach the browser as
// before. moves: whether the tabs get it, for the tests, which run on Linux.
const HOLDS = { moves: process.platform !== "linux" };
const HOLD_WORLD = "easyscreenshotkit-guard";
// What a document's guard keeps: the first HELD_MOST different addresses it
// cancelled, each as far as its first 300 characters, more than the notes
// name one by, and whether there were more.
const HELD_MOST = 50;
const HOLD_MOVES = `(() => {
  "use strict";
  if (typeof navigation === "undefined") return;
  const held = { urls: [], over: false };
  Object.defineProperty(globalThis, "easyscreenshotkitHeld", { value: held });
  const schemed = new RegExp(${JSON.stringify(SCHEMED.source)}, "i");
  const own = new RegExp(${JSON.stringify(BROWSERS_OWN.source)}, "i");
  navigation.addEventListener("navigate", (event) => {
    const to = String(event.destination.url);
    if (!event.cancelable || !schemed.test(to) || own.test(to)) return;
    event.preventDefault();
    // Without a user name and a password, before the cut (see signed.js).
    const url = to.replace(/^([a-z][a-z0-9+.-]*:\\/\\/)[^\\/?#]*@/i, "$1").slice(0, 300);
    if (held.urls.includes(url)) return;
    if (held.urls.length < ${HELD_MOST}) held.urls.push(url);
    else held.over = true;
  });
})();`;

// Tells a tab whose documents have the guard (see HOLDS) of each move it
// cancelled in the page the tab shows and in its frames, as BARRED, with
// held: the page is where it was, and nothing of it was stopped. Read from
// their worlds, 20 frames at most, in ms at most and ending at a call that is
// not answered, as a page whose own script keeps it busy answers none. A
// document the tab has moved on from took its own with it. Gives whether one
// cancelled more than it keeps.
async function tellHeld(cdp, ms = 1_000) {
  if (!cdp.holdsMoves || cdp.crashed) return false;
  const until = Date.now() + ms;
  const left = () => Math.max(1, until - Date.now());
  let over = false;
  try {
    const frames = [];
    const { frameTree } = await cdp.send("Page.getFrameTree", {}, left());
    for (const next = [frameTree]; next.length && frames.length < 20; ) {
      const node = next.shift();
      frames.push(node.frame.id);
      next.push(...(node.childFrames || []));
    }
    for (const frameId of frames) {
      if (Date.now() >= until) break;
      let held;
      try {
        const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId, worldName: HOLD_WORLD }, left());
        const { result } = await cdp.send("Runtime.evaluate", { expression: "globalThis.easyscreenshotkitHeld", contextId: executionContextId, returnByValue: true }, left());
        held = result && result.value;
      } catch (err) {
        if (err.timedOut || err.closed) break;
        // A frame between two documents, one that went, or one of another
        // site, which this session does not hold.
        continue;
      }
      if (!held || !Array.isArray(held.urls)) continue;
      over = over || Boolean(held.over);
      for (const url of held.urls.slice(0, HELD_MOST)) if (outside(url)) cdp.emit(BARRED, { url: String(url).slice(0, 300), why: NOT_WEB, main: frameId === cdp.targetId, window: false, stays: true, held: true });
    }
  } catch {
    // A tab that does not answer, or has closed.
  }
  return over;
}

// Where a document's answer, paused before the browser read it, redirects
// to: the address its Location names, read against the request's, or ""
// for an answer that is no redirect.
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

function redirectOf(p) {
  if (!REDIRECTS.has(p.responseStatusCode)) return "";
  const location = (p.responseHeaders || []).find((header) => String(header.name).toLowerCase() === "location");
  try {
    return location ? new URL(String(location.value), String((p.request && p.request.url) || "")).href : "";
  } catch {
    return "";
  }
}

// The event a tab gets when a document of its own was not loaded because
// the run's guard refuses its address (see guardBrowser()): {url, why,
// main, window, loader}, main when it was the page itself, window when it
// was a window the page opened, and neither for a frame in the page;
// loader: the loader of the request the guard held, as Fetch names it
// (networkId), which on Chrome 155 was the one the tab's Network events and
// the answer to Page.navigate name, for a page's own request, a redirect of
// it and a move the page made; none for a move to an address of another
// kind, which the tab is told of as the page asks for it (see openTab()).
const BARRED = "easyscreenshotkit.addressRefused";

// The event a tab gets when the run's proxy did not pass on a request of
// its page or of a frame in its process, as a picture, a script, the data
// it fetches or a WebSocket (see watchProxy()): {url, why, place}, url the
// scheme, host and port it was for, cut to what the notes print, why what
// that address is, as said after "it is", and place, a digest of that host
// and port, which each one is told once by. A document refused so is told
// as BARRED.
const UNREACHED = "easyscreenshotkit.requestRefused";

// The event a tab gets when the page a try of navigate() opened has come
// (see openOnce()): {loaderId}, the loader the try's answer named, once the
// main frame's commit by that loader is heard, an error page's aside. A
// request for another document the page makes after it is the page's own
// (see watchDocs() in record.js).
const CAME = "easyscreenshotkit.pageCame";

// The event a tab gets from its caller when that caller stopped a request
// of the page's for another document that had no answer (see watchDocs() in
// record.js): {url}. A try of navigate() whose page has come and that waits
// for that page's load event takes the page as it stands from then on (see
// openOnce()): Chrome 155 fired no load event after such a stop.
const HALTED = "easyscreenshotkit.loadStopped";

// The rule for the addresses a run's pages may open (chrome.guard, see
// address.js), held for every document the browser loads for them: the
// page, each frame in it, one that runs in a process of its own too, and
// each window a page opens, with every redirect and every move of any of
// them. The browser asks before it sends each such request, on its own
// connection, which sees the requests of every tab, frame and window; a
// request the guard refuses is not sent, and the tab it belongs to is told
// (BARRED), which gives the words a page left out or a move refused is
// named with. The kit's own tabs open files the kit made, and a page that
// is no tab's, nor a frame or a window of one, is Chrome's own and opens
// what is not a web address as Chrome lets it. A frame inside a frame of
// another site can belong to no tab the kit can tell: what it opens is
// judged all the same, and then no tab is told. What holds every request,
// whatever made it, is the browser's proxy (see proxy.js), which judges
// each by the same rule and connects only to an address the run's own
// lookup gave, but for the one host the bypass list names, whose requests
// never come to the proxy and end at the browser's own lookup, which finds
// no name (see BYPASS).
// The answer to each such request is held a moment too, before the browser
// reads it. One that failed as the proxy did not pass it on, as it refused
// the address or could not connect to it, is told by the proxy's records:
// a refusal to the tab as a document refused, and a plain http connection
// that could not be made in the words the browser gives one, as
// net::ERR_CONNECTION_REFUSED. And one that redirects to
// an address of another kind, as a 302 to mailto:, is not followed, on any
// system, and the tab is told of it as of a move there, one the browser was
// not asked to open (no asked, see openTab()). Followed, it had the browser
// hand the address to a program of the machine, and a page that redirected
// there was said to fail in the browser's bare words (net::ERR_ABORTED),
// or, for a frame or a page that moved there once it had loaded, went
// without a note.
// Turned on once for a browser, when its first tab opens with the guard
// set; timeoutMs: how long the browser has to take it. A turn-on that
// failed, as one that ran out of time on a busy machine, is not kept: the
// next window asks the browser again, where every window after it failed
// at once with the first one's error and the browser was never asked again.
// The listeners go on once for the browser, so a request is not continued
// or failed twice.
// A browser that holds the user name and the password of a site (see
// signin.js and signInFor()) is told to ask for them too, when the site
// asks: the guard is turned on once more for it, which on Chrome 155 takes
// the place of the first. With the documents it holds from then on all that
// is asked of that site, as a page can be open to all while its style sheets
// and data are not; what is no document goes on at once, for the proxy to
// judge as ever. chrome.asking: how much it was told to ask for. One that
// holds none is never told to ask.
const QUICK = { fixed: true, watched: false };

function guardBrowser(chrome, timeoutMs) {
  const signed = chrome.signIns ? chrome.signIns.patterns : [];
  if (chrome.guarding && chrome.asking >= signed.length) return chrome.guarding;
  const { browser, owners } = chrome;
  if (!chrome.guardHeard) {
    chrome.guardHeard = true;
    // A frame of a tab that runs in a process of its own, and a window a
    // page of it opens, belong to that tab.
    const adopt = ({ targetInfo: t = {} }) => {
      if (!t.targetId || owners.has(t.targetId)) return;
      const from = owners.get(t.type === "page" ? t.openerId || "" : t.parentFrameId || "");
      if (from) owners.set(t.targetId, { tab: from.tab, own: from.own, window: t.type === "page" || from.window });
    };
    // Such a frame is a target of its own, and what it commits never
    // reaches its tab's session, where sendInput() hears the tab's page
    // move on. An input event on its way to it, as a turn of the wheel
    // over another site's frame or a sandboxed one, as an ad is, went
    // unanswered at times as the frame moved on to another document, and
    // the run, or a demo's step, waited 30 s and failed in the words
    // "Input.dispatchMouseEvent timed out". So the tab's input events under
    // way are told when the browser says such a frame has changed, which
    // it does as the frame commits another document, the same address
    // again included, and when it goes or crashes.
    const frameMoved = (targetId) => {
      const known = owners.get(targetId);
      if (!known || known.window || !known.tab || known.tab.targetId === targetId || !known.tab.inputs) return;
      for (const moved of [...known.tab.inputs]) moved();
    };
    browser.on("Target.targetCreated", adopt);
    browser.on("Target.targetInfoChanged", (p) => {
      adopt(p);
      if (p.targetInfo && p.targetInfo.type === "iframe") frameMoved(p.targetInfo.targetId);
    });
    browser.on("Target.targetCrashed", ({ targetId }) => frameMoved(targetId));
    browser.on("Target.targetDestroyed", ({ targetId }) => {
      frameMoved(targetId);
      const known = owners.get(targetId);
      if (known && known.tab.targetId !== targetId) owners.delete(targetId);
    });
    browser.on("Fetch.requestPaused", async (p) => {
      const go = () => void browser.send("Fetch.continueRequest", { requestId: p.requestId }, 10_000, QUICK).catch(() => {});
      if (p.resourceType && p.resourceType !== "Document") return go();
      const url = String((p.request && p.request.url) || "");
      const owner = owners.get(p.frameId);
      if (p.responseStatusCode !== undefined || p.responseErrorReason !== undefined) {
        // A document that failed as the run's proxy closed its connection
        // with no answer, or its tunnel: the proxy's own records say why
        // (see refusalOf() and unreachedOf() in proxy.js). A refusal is told to
        // the tab as a document refused; a plain http one the proxy could
        // not connect to fails in the words the browser gives a connection
        // it makes itself, where the browser said only that the answer was
        // empty. Nothing the site sent is read for it: an answer of the
        // proxy's own that a page could read, and a mark in it, was one a
        // site could copy into its own answers.
        if (p.responseErrorReason !== undefined && chrome.proxy && !(owner && owner.own)) {
          const why = chrome.proxy.refusalOf(url);
          if (why) {
            const known = owners.get(p.frameId) || owner;
            if (known && known.tab) known.tab.emit(BARRED, { url, why, main: p.frameId === known.tab.targetId, window: Boolean(known.window), loader: p.networkId || "" });
            return void browser.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "Aborted" }, 10_000, QUICK).catch(() => {});
          }
          const code = /^http:/i.test(url) ? chrome.proxy.unreachedOf(url) : "";
          if (code) return void browser.send("Fetch.failRequest", { requestId: p.requestId, errorReason: wordsFor(code)[1] }, 10_000, QUICK).catch(() => {});
          return go();
        }
        const to = redirectOf(p);
        if (!to || !outside(to) || (owner && owner.own)) return go();
        if (owner && owner.tab) owner.tab.emit(BARRED, { url: to, why: NOT_WEB, main: p.frameId === owner.tab.targetId, window: Boolean(owner.window), stays: true, loader: p.networkId || "" });
        return void browser.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "Aborted" }, 10_000, QUICK).catch(() => {});
      }
      if ((owner && owner.own) || (!owner && !/^https?:/i.test(url))) return go();
      const why = chrome.guard ? await chrome.guard.refuses(url).catch(() => NOT_WEB) : "";
      if (!why) return go();
      // Asked again: a frame can be known by the time its address is judged.
      const known = owners.get(p.frameId) || owner;
      if (known && known.tab) known.tab.emit(BARRED, { url, why, main: p.frameId === known.tab.targetId, window: Boolean(known.window), loader: p.networkId || "" });
      browser.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "Aborted" }, 10_000, QUICK).catch(() => {});
    });
    browser.on("Fetch.authRequired", (p) => {
      browser.send("Fetch.continueWithAuth", { requestId: p.requestId, authChallengeResponse: chrome.signIns.answer(p) }, 10_000, QUICK).catch(() => {});
    });
  }
  const turning = (async () => {
    await browser.send("Target.setDiscoverTargets", { discover: true }, timeoutMs);
    const documents = (requestStage) => ({ urlPattern: "*", resourceType: "Document", requestStage });
    await browser.send("Fetch.enable", { patterns: [documents("Request"), documents("Response"), ...signed], ...(signed.length ? { handleAuthRequests: true } : {}) }, timeoutMs);
  })();
  chrome.guarding = turning;
  chrome.asking = signed.length;
  turning.catch(() => {
    if (chrome.guarding === turning) chrome.guarding = null;
  });
  return turning;
}

// Has the browser take that order in ms, or fails with a sentence that says
// so, by the time it had: it opened no page, and had not had the 60 s of a
// window. reason, its short form; cut, whether the run's time made that
// time shorter (see waitOf()).
async function holdBrowser(chrome, ms, cut) {
  try {
    await guardBrowser(chrome, ms);
  } catch (err) {
    if (!err.timedOut || (chrome.stalled && chrome.stalled())) throw err;
    const stopped = chrome.watch ? await chrome.watch() : null;
    if (stopped) throw stopped;
    const s = Math.max(1, Math.round(Math.max(1_000, Math.min(ms, timeLeft())) / 1000));
    const said = `the browser did not take the order that holds its pages to the addresses the run opens in ${s} s`;
    throw Object.assign(new Error(`${said.charAt(0).toUpperCase()}${said.slice(1)}. ${busy(cut)}`), { reason: said, cut });
  }
}

// The address the browser opens in place of url: without a user name and a
// password in it, which it is given as the site asks for them (see
// signin.js), and told to ask for before the first such page of a site opens.
// The tab's words about its page leave those two out as well (cdp.given, see
// openTab()), where the page's own address no longer shows them: a link of a
// page can hold others than the address the run was given.
async function signInFor(chrome, url) {
  const bare = chrome.signIns.openAs(url);
  if (bare !== url && !chrome.given.includes(url)) chrome.given.push(url);
  if (!chrome.signIns.any) return url;
  const wait = waitOf(WINDOW_MS);
  await holdBrowser(chrome, wait.ms, wait.cut);
  return bare;
}

// A listener for UNREACHED that keeps a page's list of what the run's proxy
// did not pass on, for its notes: each host and port once, by its place, as
// its address is cut to what the notes print, as { url, why }, and
// RECORDS_MOST of them at most: past that, over is set on the list, as the
// page asked for more than the notes then count. A page's requests to as
// many hosts as it likes, each refused at once, grew the list with each,
// and each was looked for in the whole list.
function keepUnreached(list) {
  const places = new Set();
  return (u) => {
    const place = u.place || u.url;
    if (places.has(place)) return;
    if (places.size >= RECORDS_MOST) return void (list.over = true);
    places.add(place);
    list.push({ url: u.url, why: u.why });
  };
}

// A keeper of a list of addresses a page tried to open that were not opened
// (a move, a frame or a window the run refused, a download the browser
// refused, a request for a document the demo stopped), for its notes: each
// address once, known by a digest of it whole (see digestOf() in
// address.js), kept as what the notes print of it (see shownAddress()
// there), and RECORDS_MOST of them at most: past that, over is set on the
// list, as the page tried more than the notes then count. keep(url, make)
// adds make(shown) to the list, the address as it is kept (make gives it
// as it is by default), for an address not kept yet, and says whether it
// did. Kept whole and looked for in the whole list, a demo whose page
// started a download of an address of 1,000,000 characters every 100 ms
// held 219.9 MB of them after 20 s, and 2,000 addresses of 100,000
// characters alike but for their end took 15.2 s of the thread to look
// through (Chrome 155).
function keptOnce(list) {
  const seen = new Set();
  return (url, make = (shown) => shown) => {
    const key = digestOf(url);
    if (seen.has(key)) return false;
    if (seen.size >= RECORDS_MOST) {
      list.over = true;
      return false;
    }
    seen.add(key);
    list.push(make(shownAddress(url)));
    return true;
  };
}

// The longest address of a request that watchProxy() keeps as it is while
// the request is out, as the watch of a page's own files keeps one (see
// FILE_URL_KEPT in page.js).
const URL_KEPT = 200;

// Tells a tab of what the proxy did not pass on of its page's requests and
// those of the frames in its process (UNREACHED), as the browser says each
// failed, in whatever words, where the proxy refused its host and port the
// way the browser asks for it (see refusalOf() in proxy.js): a tunnel, for
// https, wss and ws, and a plain http request, whose connection the proxy
// closes with no answer. A picture, a module script, a fetch() or an
// XMLHttpRequest, a script with crossorigin and a WebSocket alike, which
// once went without a note, so a site on the machine whose app is a module
// script on another port was said to show a loading screen and no more. A
// WebSocket is told so once it has closed with no answer to its handshake.
// A frame of another site runs in a process of its own, whose requests
// this session does not hear: the proxy holds them all the same, with no
// note. A document is left to guardBrowser(), which tells it as refused.
// Each host and port is told once, as its scheme, host and port cut to
// what the notes print (see siteOf() in proxy.js), with place, a digest
// of the host and port that the lists of a page's notes know it by. What
// is kept of a request while it is out is bounded from its send: an
// address of at most URL_KEPT characters as it is, and of a longer one
// what its note needs, taken as it is sent; and the hosts and ports told
// are known by that digest, RECORDS_MOST at most, the oldest let go first.
// Kept whole, a page's requests with long addresses to a server that never
// answers stayed whole in the kit until they ended, as in the watch of a
// page's own files (see watchFiles() in page.js), and each host and port
// refused, and the address told, stayed whole in the tab, so a page's
// requests to many hosts of 100,000 characters that the rule refused grew
// the kit's memory with each (Chrome 155).
function watchProxy(chrome, cdp) {
  const asked = new Map();
  const told = new Set();
  const keep = (requestId, url) => asked.set(requestId, url.length > URL_KEPT ? siteOf(url) : url);
  cdp.on("Network.requestWillBeSent", (p) => {
    if (p.requestId && p.type !== "Document") keep(p.requestId, String((p.request && p.request.url) || ""));
  });
  const failed = ({ requestId }) => {
    const kept = asked.get(requestId);
    asked.delete(requestId);
    if (!kept || !chrome.proxy) return;
    const site = typeof kept === "string" ? siteOf(kept) : kept;
    const why = site ? chrome.proxy.refusalOfKey(site.key) : "";
    if (!why || told.has(site.place)) return;
    told.add(site.place);
    if (told.size > RECORDS_MOST) told.delete(told.values().next().value);
    cdp.emit(UNREACHED, { url: site.shown, why, place: site.place });
  };
  cdp.on("Network.loadingFailed", failed);
  cdp.on("Network.loadingFinished", ({ requestId }) => asked.delete(requestId));
  cdp.on("Network.webSocketCreated", ({ requestId, url }) => requestId && keep(requestId, String(url || "")));
  cdp.on("Network.webSocketHandshakeResponseReceived", ({ requestId }) => asked.delete(requestId));
  cdp.on("Network.webSocketClosed", failed);
}

// A new window holding one tab, set up as the device: its screen, touch,
// user agent and language, light or dark, and reduced motion when asked.
// The browser has WINDOW_MS for all of it, or what the run has left: one
// that has not done it by then fails it with a sentence that says so,
// reason, its short form for a page or a window left out over it, and cut,
// whether the run's time made that time shorter (see waitOf()). One that
// has stopped answering altogether fails it with that (see start()). own:
// a tab for the kit's own pages (the sheet, the demo's frames), which opens
// files the kit made; any other opens web addresses only, and with the
// run's guard set (chrome.guard) every document it loads is judged by the
// guard first (see guardBrowser()): one it refuses is not loaded, and the
// page stays where it was, as for a download.
async function openTab(chrome, device, { lang = "", theme = "light", reducedMotion = false, own = false } = {}) {
  const wait = waitOf(WINDOW_MS);
  const until = Date.now() + wait.ms;
  const left = () => Math.max(1, until - Date.now());
  let cdp = null;
  let targetId = "";
  const owners = chrome.owners || (chrome.owners = new Map());
  // A page that crashes as its tab opens, as one killed for its memory can,
  // is gone before the tab's own session is told of crashes (see
  // Inspector.enable below), and its calls get no answer: the browser says
  // so itself, of any tab. Unheard, the run waited WINDOW_MS and said that
  // no window had opened.
  const crashes = new Set();
  const crashed = (p) => {
    crashes.add(p.targetId);
    if (!cdp || !crashes.has(targetId)) return;
    cdp.crashed = true;
    cdp.fail(CRASHED);
  };
  chrome.browser.on("Target.targetCrashed", crashed);
  try {
    if (chrome.guard) await holdBrowser(chrome, left(), wait.cut);
    else {
      // The guard has the browser tell of its tabs (see guardBrowser()); one
      // for the kit's own pages has none.
      await chrome.browser.send("Target.setDiscoverTargets", { discover: true }, left());
    }
    ({ targetId } = await chrome.browser.send("Target.createTarget", { url: "about:blank", newWindow: true }, left()));
    const { sessionId } = await chrome.browser.send("Target.attachToTarget", { targetId, flatten: true }, left());
    cdp = chrome.browser.session(sessionId);
    cdp.targetId = targetId;
    cdp.own = own;
    // The addresses the run was given, those opened with a user name and a
    // password (see signInFor()) and the one the page landed on, whose user
    // names and passwords what the page says is told without (see
    // signedin.js saidBy()).
    cdp.given = chrome.given || (chrome.given = []);
    chrome.signIns = chrome.signIns || signIns();
    if (!own) cdp.signInFor = (url) => signInFor(chrome, url);
    cdp.guard = own ? null : chrome.guard || null;
    if (crashes.has(targetId)) crashed({ targetId });
    const tab = cdp;
    owners.set(targetId, { tab, own });
    // The tab's frames, one that runs in a process of its own too, which
    // keeps its id as it moves there.
    cdp.on("Page.frameAttached", ({ frameId }) => owners.set(frameId, { tab, own }));
    cdp.on("Page.frameDetached", ({ frameId, reason }) => {
      if (reason !== "swap" && frameId !== targetId) owners.delete(frameId);
    });
    // The input events under way, each told when the tab's page commits
    // another document (see sendInput()), and so are the screenshots under
    // way (see screenshot()).
    cdp.inputs = new Set();
    cdp.captures = new Set();
    cdp.on("Page.frameNavigated", ({ frame }) => {
      if (!frame || frame.parentId) return;
      cdp.landed = String(frame.url || "");
      for (const moved of [...cdp.inputs, ...cdp.captures]) moved();
    });
    // A tab whose page crashed, as one killed for its memory does, answers
    // nothing more while the browser goes on: its calls fail at once, with
    // why, where each waited out its whole time limit and was called too
    // slow.
    cdp.on("Inspector.targetCrashed", () => {
      cdp.crashed = true;
      cdp.fail(CRASHED);
    });
    // A dialog a page opens (an alert while it loads, a question before it
    // is left) holds the tab until someone answers it, and nothing else does.
    cdp.on("Page.javascriptDialogOpening", () => cdp.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {}));
    // The page, a frame of it or a window it opens going to an address of
    // another kind, as mailto:, which the browser hands to a program of the
    // machine (see standIns), is named to the tab as a refused document is:
    // it is no page to open, and the page stays where it was. handed: on a
    // system where no program could be put in the way, it may have gone to
    // one. asked: the browser itself was asked to open it, as it is not for
    // a redirect to one, which the guard does not follow (see
    // guardBrowser()), nor for a move the documents' own guard cancelled
    // (see HOLDS). With that guard a move is heard as it starts: Chrome 155
    // told a form's as asked for though it was cancelled, and of none that
    // was cancelled that it started.
    if (!own) {
      cdp.holdsMoves = HOLDS.moves;
      const handed = cdp.holdsMoves;
      const asks = (p) => {
        if (outside(p.url) && (!p.disposition || p.disposition === "currentTab")) cdp.emit(BARRED, { url: p.url, why: NOT_WEB, main: p.frameId === targetId, window: false, stays: true, handed, asked: true });
      };
      cdp.on(cdp.holdsMoves ? "Page.frameStartedNavigating" : "Page.frameRequestedNavigation", asks);
      cdp.on("Page.windowOpen", (p) => {
        if (outside(p.url)) cdp.emit(BARRED, { url: p.url, why: NOT_WEB, main: false, window: true, stays: true, handed, asked: true });
      });
    }
    await cdp.send("Inspector.enable", {}, left()).catch(() => {});
    await cdp.send("Page.enable", {}, left());
    // The value every script of the kit's looks for first, written by Chrome
    // into the kit's world of each document the tab shows (see OWN_VALUE),
    // and the count of the times the back/forward cache took the document
    // in (see OWN_CACHED).
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: ownSource(cdp), worldName: OWN_WORLD, runImmediately: true }, left());
    if (cdp.holdsMoves) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: HOLD_MOVES, worldName: HOLD_WORLD }, left());
    // What the proxy does not pass on of the tab's requests is heard before
    // its first page opens (see watchProxy()), with no answer kept.
    if (cdp.guard) {
      cdp.proxy = chrome.proxy || null;
      watchProxy(chrome, cdp);
      await cdp.send("Network.enable", { maxTotalBufferSize: 1, maxResourceBufferSize: 1 }, left());
    }
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      {
        width: device.width,
        height: device.height,
        deviceScaleFactor: device.scale,
        mobile: device.mobile,
        screenWidth: device.width,
        screenHeight: device.height,
        ...(device.mobile ? { screenOrientation: { type: "portraitPrimary", angle: 0 } } : {}),
      },
      left(),
    );
    if (device.touch) await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, left());
    await cdp.send("Emulation.setUserAgentOverride", { ...userAgentFor(device, chrome.userAgent), ...(lang ? { acceptLanguage: lang } : {}) }, left());
    if (lang) await cdp.send("Emulation.setLocaleOverride", { locale: lang }, left()).catch(() => {});
    const features = [{ name: "prefers-color-scheme", value: theme === "dark" ? "dark" : "light" }];
    if (reducedMotion) features.push({ name: "prefers-reduced-motion", value: "reduce" });
    await cdp.send("Emulation.setEmulatedMedia", { features }, left());
    // Under a page that paints no background of its own, the browser's own
    // (white, or dark grey in the dark theme): otherwise those pixels come
    // out see-through, and one screen of a page is RGBA while the next is
    // RGB.
    const ground = theme === "dark" ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
    await cdp.send("Emulation.setDefaultBackgroundColorOverride", { color: ground }, left()).catch(() => {});
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, left()).catch(() => {});
  } catch (err) {
    // A browser that stopped answering has been ended: there is no window
    // of it to close, and asking it to cost the run 5 s more.
    if (chrome.stalled && chrome.stalled()) throw err;
    if (cdp) await closeTab(chrome, cdp);
    else if (targetId) await chrome.browser.send("Target.closeTarget", { targetId }, 5_000).catch(() => {});
    if (!err.timedOut) throw err;
    // A window that did not open in its time is said so only of a browser
    // that still answers: one that does not has stopped answering.
    const stopped = chrome.watch ? await chrome.watch() : null;
    if (stopped) throw stopped;
    const s = Math.round(wait.ms / 1000);
    throw Object.assign(new Error(`The browser did not open a window in ${s} s. ${busy(wait.cut)}`), { reason: `the browser did not open a window in ${s} s`, cut: wait.cut });
  } finally {
    chrome.browser.off("Target.targetCrashed", crashed);
  }
  return cdp;
}

async function closeTab(chrome, cdp) {
  cdp.close();
  await chrome.browser.send("Target.closeTarget", { targetId: cdp.targetId }, 5_000).catch(() => {});
  if (!chrome.owners) return;
  for (const [id, known] of chrome.owners) if (known.tab === cdp) chrome.owners.delete(id);
}

// An input event for a tab, a turn of the wheel, a move of the mouse, a
// press of its button or of a key (Input.dispatchMouseEvent and
// Input.dispatchKeyEvent), which the browser answers once the page has taken
// it. A page that moves on to another document while one is on its way can
// leave it with no answer at all: Chrome drops it with the page, at times,
// as when a wheel turns the moment a page leaves for another and its
// pagehide holds it a little. Such a call waited out its whole time, 30 s,
// and then failed the run, or the demo's step, in the words
// "Input.dispatchMouseEvent timed out". So once the tab's page has
// committed another document, or a frame of it that runs in a process of
// its own has (see guardBrowser()), a call still under way is waited for
// MOVED_MS more and then let go, resolving to { unanswered: true }: the
// document it was for is gone, and the run goes on with the one that
// came, as after any move. A tab that has not moved waits for the answer
// as long as before.
const MOVED_MS = 1_000;

function sendInput(tab, method, params, timeoutMs = 30_000) {
  if (!tab.inputs) return tab.send(method, params, timeoutMs);
  let moved;
  const until = new Promise((resolve) => {
    moved = () => {
      tab.inputs.delete(moved);
      setTimeout(resolve, MOVED_MS).unref();
    };
  });
  tab.inputs.add(moved);
  return tab.send(method, params, timeoutMs, { until }).finally(() => tab.inputs.delete(moved));
}

// Opens the address and waits for its load event, at most 20 s: a page that
// never finishes loading (a stuck tracking script) is read as it stands.
// Another #route of the page already open loads nothing (Chrome answers
// with no loader for it), so there is no load event to wait for: only for
// the page to move to it, which comes after the answer, 2 s at most.
// Returns the address the tab ended on, after any redirects, and the HTTP
// status the page came with. An address that answers with a file to
// download, at once or after a redirect, is refused: the browser saves
// nothing (see launch()), and there is no page to take. One with no answer
// in ANSWER_MS, or in what the run has left, is said so. In a tab for a
// site (see openTab), an address that is no web address is never opened,
// and neither is one the run's guard refuses, nor one a redirect leads to:
// refused says what it is, for a page left out over it.
//
// A page that moves on by itself before its load event, as a local app
// sends a visitor who has not signed in to its sign-in server, has left
// its own load: no load event comes. When the guard refuses where it moves
// to, it is refused as a redirect there is, at once: waited for, it held
// the run 20 s for a load that never came, and every capture after it
// failed. One that moves to a file the browser does not download, or to an
// address of another kind such as mailto:, stays where it was: one with
// something drawn by then, as a page that thanks for a download and sends
// the browser to the file from the end of its body, is taken as it is
// drawn, and only the notes say what it tried; one with nothing drawn, as
// one whose head sends the browser on, has stopped before its body, and is
// refused at once too. A move after the load event leaves the page as it
// was, drawn, and only the tab's BARRED says so.
//
// The tab's stopped says where a page taken as it is drawn went before its
// load event, { url, why }, or is null: the browser stops loading a page
// that leaves its load, so what is drawn of it is all there will be, and
// nothing is waited for to come (see waitForContent). A page that thanks for
// a download and sends the browser to the file from the middle of its body
// was waited for 20 s as a loading screen, and said to be one.
const NOT_A_PAGE = "a file to download instead of a page";

// easyscreenshotkit's own world in the page a tab shows. Every script the
// kit runs in a site's page, to read it or to act on it (to scroll it, to
// hide a box, to set the pace of its videos), runs in a world of the kit's
// own that Chrome makes in the tab's main frame (Page.createIsolatedWorld),
// and never in the page's own. The two worlds share the page's document, so
// a script there sees the elements, the words and the styles it saw in the
// page's, but the page's scripts reach their own world alone: what runs in
// the kit's has JavaScript's own String, Array and JSON and the browser's
// own getters, which a page can replace in its own world, and its globals
// are the kit's alone. A page whose script replaced String.prototype.slice
// before it set a title of 100,000,000 characters kept the whole title past
// the cut the kit made in the page's world: a run given --timeout 30 ended
// after 44 s, a stop sent 28 s in was heard at 41 s, and the title went
// whole into three files of 100 MB. What each read hands back is cut to a
// bound of its own in the kit's world (see READ_INFO in shots.js). The
// world's id is asked for once a document and kept for its scripts (see
// ownWorld()): a page that moved on to another document has another, and
// Chrome counts the ids in each of its processes, so an old one can name
// another world of the tab once the page is in another process (the kit's
// world on Chrome's error page, in a process of its own, got the id the
// kit's world on the tab's blank page had had in another).
//
// So an id does not say which world a script reaches. A page that went back
// and forth many times a second between two documents of two sites, both
// kept in the browser's back/forward cache, had 203 of 9,448 of the kit's
// scripts run in its own world or in a frame's, with the page's built-ins,
// and a run on such a page wrote a heading of 20,000,013 characters into
// manifest.json. Each script therefore first looks for a value of the tab's
// own in the world it reached (OWN_VALUE), and where that is not there it
// reads nothing, does nothing and hands back the tab's mark for elsewhere.
// The kit then asks for its world again and sends the script once more, as
// it does when the id names no world at all (see OWN_SPAN_MS and
// evaluateOwn()); a call made on an element the kit resolved in its world
// is given up instead (see callOwn()).
const OWN_WORLD = "easyscreenshotkit";

// The name of the value a script of the kit's looks for first, a key of 32
// random hex digits each tab has (ownKey()). Chrome itself writes it into
// the kit's world in the main frame of every document the tab shows, by a
// script it runs in that world alone as it makes the document
// (Page.addScriptToEvaluateOnNewDocument with a worldName, in openTab()), so
// no page can have it written where the page's own scripts read; a frame's
// world of that name gets none. In a page served with a policy
// (Content-Security-Policy) of sandbox without allow-scripts, where none of
// the page's scripts runs, Chrome runs none of those either, and the first
// script finds no value there: the kit then has Chrome run the same script
// there at once (runImmediately, see markOwnWorld()), which it did on
// Chrome 155.
const OWN_VALUE = "__easyscreenshotkitWorld";

// The name of a count the same script keeps in the kit's world of each
// document: how many times the browser's back/forward cache took that
// document in (a pagehide event of the browser's own, with persisted true).
// The cache gives a document back as it was left, its clock
// (performance.timeOrigin) and the kit's world with what that holds
// included, so the clock alone does not tell the document from the same one
// brought back after the tab showed another in between; the count does (see
// docMark() in record.js). The script listens first, before any of the
// page's own scripts, so no page's listener can keep the event from it.
// On Chrome 155 the kit's world of a page was the same world after each of
// 20 times the cache brought the page back, the count had gone up by one
// each time, and no answer of that world gave the page's clock with a count
// not yet raised.
const OWN_CACHED = "__easyscreenshotkitCached";

function ownKey(cdp) {
  if (!cdp.ownKey) cdp.ownKey = crypto.randomBytes(16).toString("hex");
  return cdp.ownKey;
}

function ownSource(cdp) {
  return `"use strict"; if (window === window.top) try { Object.defineProperty(globalThis, ${JSON.stringify(OWN_VALUE)}, { value: ${JSON.stringify(ownKey(cdp))} }); let cached = 0; Object.defineProperty(globalThis, ${JSON.stringify(OWN_CACHED)}, { get: () => cached }); addEventListener("pagehide", (event) => { if (event.isTrusted && event.persisted) cached++; }, true); } catch (e) {}`;
}

// The check each script makes first: true in the kit's world of the main
// frame alone. All a page's script can reach of it is the lookup of the
// value's name, by a getter or a proxy it puts in its way in its own world;
// what that gives or throws counts as false. The check runs in strict mode,
// so such a getter gets neither the check nor the script around it: V8 hands
// a stack trace's reader no strict function, nor any function that called
// one.
function ownCheck(cdp) {
  return `(() => { "use strict"; try { return globalThis[${JSON.stringify(OWN_VALUE)}] === ${JSON.stringify(ownKey(cdp))}; } catch (e) { return false; } })()`;
}

// What a script hands back where it reached no world of the kit's.
function elsewhereMark(cdp) {
  return `${ownKey(cdp)} elsewhere`;
}

// An expression, and a function declaration, that do what they say in the
// kit's world alone and give the mark anywhere else.
function inOwnWorld(cdp, expression) {
  return `${ownCheck(cdp)} ? (${expression}\n) : ${JSON.stringify(elsewhereMark(cdp))}`;
}

function ownFunction(cdp, declaration) {
  return `function () { return ${ownCheck(cdp)} ? (${declaration}\n).apply(this, arguments) : ${JSON.stringify(elsewhereMark(cdp))}; }`;
}

function cameElsewhere(cdp, answer) {
  const result = answer && answer.result;
  return Boolean(result && result.type === "string" && result.value === elsewhereMark(cdp));
}

// The id of the kit's world in the document the tab shows, asked for once
// a document and kept for that document's scripts: each ask waits for the
// page's main thread, and a page whose drawing keeps that thread busy made
// each script wait twice (a canvas of 16 screens redrawn with noise: 155 ms
// for the ask, and as much again for the script). The id kept goes when the
// tab's main frame commits another document (Page.frameNavigated), one the
// back/forward cache brings back too, and when a script finds no world by it
// or another world (see forgetWorld()), and is then asked for anew; one
// asked for as the frame committed another is not kept. On Chrome 155 an id
// kept from a page the back/forward cache took in named no world on the next
// page, "Cannot find context", and named the page's world again when the
// cache brought it back. A session that cannot tell of the frame's commits
// keeps none, and asks before each script as the kit did before.
async function ownWorld(cdp, timeoutMs = 30_000) {
  if (cdp.ownWorldId) return cdp.ownWorldId;
  const kept = watchWorld(cdp);
  const asked = cdp.ownWorldAsk || 0;
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: cdp.targetId, worldName: OWN_WORLD }, timeoutMs);
  if (!executionContextId) throw new Error("The page gave no world of easyscreenshotkit's own to run a script in.");
  if (kept && (cdp.ownWorldAsk || 0) === asked) cdp.ownWorldId = executionContextId;
  return executionContextId;
}

// Has the tab forget the id of the kit's world it keeps (see ownWorld()),
// whenever err is none or an error of a world that went or that the id does
// not name (WORLD_GONE); every ask under way then keeps nothing either.
function forgetWorld(cdp, err = null) {
  if (err && !WORLD_GONE.test(String(err.message))) return;
  cdp.ownWorldId = 0;
  cdp.ownWorldAsk = (cdp.ownWorldAsk || 0) + 1;
}

// Listens, once a tab, for its main frame's commits, at which the id of the
// kit's world goes. False for a session that cannot tell of them.
function watchWorld(cdp) {
  if (cdp.ownWorldWatched) return true;
  if (typeof cdp.on !== "function") return false;
  cdp.ownWorldWatched = true;
  cdp.on("Page.frameNavigated", ({ frame }) => {
    if (frame && !frame.parentId) forgetWorld(cdp);
  });
  return true;
}

// DOM.resolveNode of params in the kit's world (see ownWorld()); a world that
// went or that the id does not name has the tab forget it, and fails.
async function resolveOwn(cdp, params, timeoutMs = 30_000) {
  try {
    return await cdp.send("DOM.resolveNode", { ...params, executionContextId: await ownWorld(cdp, timeoutMs) }, timeoutMs);
  } catch (err) {
    forgetWorld(cdp, err);
    throw err;
  }
}

// Has Chrome write the tab's value into the kit's world of the page the tab
// shows now, by the script openTab() gave it, run at once and then let go of
// (see OWN_VALUE).
async function markOwnWorld(cdp, timeoutMs) {
  const { identifier } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: ownSource(cdp), worldName: OWN_WORLD, runImmediately: true }, timeoutMs);
  if (identifier) await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }, timeoutMs);
}

// What Chrome says when the world a call names went with its document, or
// the id names none in the process the tab shows now, which a call can
// learn before the tab's event about the move comes (as easybrandkit reads
// it). A page that went back and forth between two sites ended 4 of 26 runs
// in those words, "Cannot find context with specified id", while the kit
// sent no script again, as the script of its whole page's first screen met
// them.
const WORLD_GONE = /Cannot find context|does not belong to the document|navigated or closed/;
// A script that missed the kit's world is sent again at once, and then
// every OWN_PAUSE_MS for OWN_SPAN_MS at most, within its time and the run's:
// on a page that went back and forth every few milliseconds, 1.5% of the
// tries missed, but in runs, in which every try missed for 0.2 to 2.4 s at a
// time, and more than 3 s as a run's first screen was cleaned up; a run of
// the kit that gave up after three tries ended in the kit's words for it.
// With two tabs of such a page at once, Chrome split each tab's session in
// two: Page.getFrameTree gave the frames of the document the tab had left,
// Page.createIsolatedWorld made its world there, and every try missed for
// the rest of the run. A script that runs out marks its tab lost (ownLost),
// and on a lost tab a script that misses is sent once more at once and then
// fails, until one reaches the kit's world again: scripts on such a tab
// that each waited their whole time held a run given --timeout 60 past
// 120 s.
const OWN_PAUSE_MS = 50;
const OWN_SPAN_MS = 6_000;
// The most of a script's answer that is read, in bytes, but where a read
// names its own (READ_INFO and READ_LINKS in shots.js, HIDE_SELECTORS in
// clean.js): the others hand back numbers, a few words, a box, or lists of
// at most a few hundred short ones, which come to tens of kilobytes. An
// answer past it fails the call (see pipeTo()), and is never read whole.
const OWN_MOST = 1_000_000;
const NOT_REACHED = "The page moved to another document each time easyscreenshotkit asked it something.";

// Runtime.evaluate of params in easyscreenshotkit's own world in the page
// the tab shows (see OWN_WORLD and OWN_VALUE), its answer read up to most
// bytes, every try within timeoutMs. A script that reached no world of the
// kit's, or whose world had gone, is sent again to the world asked for anew
// (see OWN_PAUSE_MS); one that found no value first has Chrome write it
// (markOwnWorld()). One that has not reached it in time fails with
// worldGone set.
async function evaluateOwn(cdp, params, timeoutMs = 30_000, most = OWN_MOST) {
  const until = Date.now() + timeoutMs;
  const left = () => Math.max(1, until - Date.now());
  const expression = inOwnWorld(cdp, params.expression);
  let giveUp = until;
  for (let tries = 1; ; tries++) {
    let elsewhere = false;
    try {
      const contextId = await ownWorld(cdp, left());
      const answer = await cdp.send("Runtime.evaluate", { ...params, expression, contextId }, left(), { most });
      if (!cameElsewhere(cdp, answer)) {
        cdp.ownLost = false;
        return answer;
      }
      elsewhere = true;
      forgetWorld(cdp);
    } catch (err) {
      if (!WORLD_GONE.test(err.message)) throw err;
      forgetWorld(cdp);
    }
    if (tries === 1) giveUp = Math.min(until, Date.now() + (cdp.ownLost ? 0 : Math.min(OWN_SPAN_MS, Math.max(0, timeLeft()))));
    else if (Date.now() + OWN_PAUSE_MS >= giveUp) {
      cdp.ownLost = true;
      throw Object.assign(new Error(NOT_REACHED), { worldGone: true });
    }
    if (elsewhere) await markOwnWorld(cdp, left()).catch(() => {});
    if (tries > 1) await sleep(OWN_PAUSE_MS);
  }
}

// Runtime.callFunctionOn of params on an object the kit resolved in its own
// world (see ownWorld()), with the check evaluateOwn() makes first: on an
// object of another world, as an old id of the kit's world can resolve one,
// it does nothing and the call fails with worldGone set.
async function callOwn(cdp, params, timeoutMs = 30_000, most = OWN_MOST) {
  const answer = await cdp.send("Runtime.callFunctionOn", { ...params, functionDeclaration: ownFunction(cdp, params.functionDeclaration) }, timeoutMs, { most });
  if (cameElsewhere(cdp, answer)) {
    forgetWorld(cdp);
    throw Object.assign(new Error(NOT_REACHED), { worldGone: true });
  }
  return answer;
}

// Whether a page that stopped where it was has something drawn: words or a
// picture, a field or a frame in its body. Asked a few times over a moment.
const DRAWN_SO_FAR = `(() => {
  const body = document.body;
  if (!body) return false;
  if (body.innerText.trim()) return true;
  return [...body.querySelectorAll("img, svg, video, canvas, picture, input, button, select, textarea, iframe")].some((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
})()`;

async function drawnSoFar(cdp) {
  for (let i = 0; i < 5; i++) {
    const { result } = await evaluateOwn(cdp, { expression: DRAWN_SO_FAR, returnByValue: true }, 5_000).catch(() => ({ result: {} }));
    if (result && result.value === true) return true;
    if (cdp.closed && cdp.closed()) return false;
    await sleep(200);
  }
  return false;
}

// A screenshot of a tab (Page.captureScreenshot): its answer, or a tab that
// crashed where the tab's page crashed while the screenshot was under way.
// Chrome 157 answers such a screenshot "Unable to capture screenshot" and
// says a moment after that the page crashed (Inspector.targetCrashed),
// where Chrome 155 says that first: a run whose tab crashed as it took a
// screenshot, or as a demo's frame was taken, ended in the browser's words,
// which say nothing of what happened, as "easyscreenshotkit demo: Unable to
// capture screenshot". One that failed with no crash keeps those words; the
// crash is waited for a second at most.
//
// A screenshot asked just before the tab's page moves on to another
// document, as a page that reloads itself by script or by a meta refresh
// does, got no answer at all on Chrome 155 once the new document had
// committed, where one asked once the move had begun was answered: the run
// waited out the screenshot's 60 s, and then failed, or left a page out as
// too slow, while the page went on loading. So a screenshot is sent as an
// input event is (see sendInput()): once the tab's page has committed
// another document, one still under way is waited for MOVED_MS more and
// then let go, and it fails with moved set, which a run takes as the page
// moving on (see visit() in shots.js). Only the tab's own page counts: a
// frame of another site in it that moves on, as an ad does, leaves the
// screenshot to its answer.
async function screenshot(cdp, params, timeoutMs) {
  let answer;
  try {
    if (!cdp.captures) return await cdp.send("Page.captureScreenshot", params, timeoutMs);
    let moved;
    const until = new Promise((resolve) => {
      moved = () => {
        cdp.captures.delete(moved);
        setTimeout(resolve, MOVED_MS).unref();
      };
    });
    cdp.captures.add(moved);
    answer = await cdp.send("Page.captureScreenshot", params, timeoutMs, { until }).finally(() => cdp.captures.delete(moved));
  } catch (err) {
    if (!err.answered) throw err;
    for (let i = 0; i < 10 && !cdp.crashed; i++) await sleep(100);
    throw cdp.crashed ? new Error(CRASHED) : err;
  }
  if (answer && answer.unanswered) throw Object.assign(new Error(CAPTURE_MOVED), { moved: true });
  return answer;
}

// The words of a screenshot let go as its page moved on (see screenshot()).
const CAPTURE_MOVED = "The page moved on to another document as it was captured.";

// The answers of Page.navigate after which navigate() asks for the address
// once more. With each, the connection the page was asked for over was
// closed before the page came, and the browser can be the one that closed
// it. Chrome closes its connections as it builds its certificate verifier
// anew, which Chrome 158 still did once in each of 30 runs on the hosted
// service with the switches of start(), a few hundred ms before the run's
// first page was asked for, and as an address of this machine changes, as
// one does when a container starts beside the run. A connection being made
// then ends with net::ERR_CONNECTION_CLOSED or
// net::ERR_SOCKET_NOT_CONNECTED, one whose request was sent with
// net::ERR_CERT_VERIFIER_CHANGED, and one being made as an address changes
// with net::ERR_NETWORK_CHANGED (Chrome 155, an address added while the
// page's TLS handshake was under way). A site's own server that closes the
// connection during the handshake is told the same way: Chrome 155 made
// such a connection once more by itself and then gave
// net::ERR_CONNECTION_CLOSED, so such a site gets more connections. On
// Windows and macOS the end of the proxy's connection can reach the
// browser as a reset, and it then says net::ERR_CONNECTION_ABORTED of such
// a site there and net::ERR_CONNECTION_RESET here, a word that stays the
// site's own on Linux.
const CLOSED_UNDER = new Set(["net::ERR_CONNECTION_CLOSED", "net::ERR_CONNECTION_ABORTED", "net::ERR_SOCKET_NOT_CONNECTED", "net::ERR_CERT_VERIFIER_CHANGED", "net::ERR_NETWORK_CHANGED", ...(process.platform === "darwin" ? ["net::ERR_CONNECTION_RESET"] : [])]);
// The browser's words for a request the run's proxy answered 400 as its head
// passed what the proxy takes, a page's and a tunnel's (see openOnce()).
const LONG_HEAD = new Set(["net::ERR_HTTP_RESPONSE_CODE_FAILURE", "net::ERR_TUNNEL_CONNECTION_FAILED"]);

// How long navigate() waits for the first try's error page before the
// second try: Chrome 155 committed it 8 to 12 ms after its answer and had
// it loaded 39 to 44 ms after.
const ERROR_PAGE_MS = 1_000;

// Opens the address in the tab and waits for its page (see openOnce()):
// { url, status }, the address the tab ended on, after any redirects, or
// the one asked when the tab has moved on to one that is not a web address,
// like about:blank, and the HTTP status its page came with.
//
// A first try the browser answers with one of CLOSED_UNDER is followed by a
// second, a whole try of its own, with its waits taken from what the run has
// left, sent once the browser's error page of the first try is in the tab:
// asked for the same address over that page, Chrome 155 put the page in its
// place in the tab's history, so the page saw the history.length,
// document.referrer and kind of navigation of a page opened at once, and
// only the Navigation API's activation said it replaced an entry; sent
// before that page came, it kept both, and history.length was one more.
// That error page is kept from every listener of the tab (see keepOut()):
// its commit and its load event are no page's. Heard, its load event ends
// the second try's wait for the page when it comes after that try was sent,
// and a visit takes the document of the first load event it hears for the
// page's (see visit() in shots.js). A page of the kit's own, a first try
// the run's guard or proxy refused, or that led to an address they refuse,
// and one that failed after a redirect had sent the browser on, is not
// asked for again: on Chrome 155 the error page of such a try stood in the
// tab's history at the address the redirect named, the second ask, of
// another address, came after it, and a cookie the redirect set went with
// it. A second failure of any kind ends as a first one does, in the same
// words, and nothing is said of the first try.
//
// A user name and a password in the address are given to the browser as the
// site asks for them, on either try, and the address it opens, and so its
// events and { url } here, have neither (see signInFor()).
async function navigate(cdp, asked) {
  const url = cdp.signInFor ? await cdp.signInFor(asked) : asked;
  const errorPage = cdp.own ? null : keepOut(cdp, url);
  try {
    for (let first = true; ; first = false) {
      const dropped = await openOnce(cdp, url, cdp.own ? asked : shownAddress(asked), first, first && errorPage ? errorPage.answered : null);
      if (!dropped) break;
      await errorPage.wait();
    }
  } finally {
    if (errorPage) errorPage.stop();
  }
  const finalUrl = await currentUrl(cdp, url);
  const { result } = await evaluateOwn(cdp, { expression: "(performance.getEntriesByType('navigation')[0] || {}).responseStatus || 0", returnByValue: true }, 5_000).catch(() => ({ result: {} }));
  return { url: finalUrl, status: Number(result && result.value) || 0 };
}

// The first try's error page, kept from every listener of the tab from
// before that try is sent until navigate() is done: a commit of the main
// frame that shows the browser's error page (it names the address it could
// not open, unreachableUrl) by the first try's loader, as Chrome commits
// its error page there; then the requests of that loader, the first try's
// own and the error page's icon; and while that page is the main frame's
// document, its DOMContentLoaded and its load event. That loader is the one
// the first try's answer names, from the moment the answer is read:
// navigate() has the pipe hand the answer to answered() before the events
// read with it reach the listeners (see onAnswer in pipeTo()), and every
// event of one read reaches them before the code that waited for the answer
// goes on. A commit told before the answer is matched by the loader of the
// last document request of the main frame for the address (on the browser's
// terms, see sameAddress()) heard until then, the try's own as it is sent:
// one the page before made as it moved on to the same address while the
// run checked it comes before that. A try that worked commits no error
// page, and a page's own move, as one before its load to an address the
// browser cannot open, the one asked included, and the second try are of
// other loaders: the tab's listeners hear them, and a first try that
// failed in other words ends navigate(), which no caller goes on from in
// the same tab. wait(): once the first try was answered with one of
// CLOSED_UNDER, settles as its error page has loaded, after ERROR_PAGE_MS
// within what the run has left, or as the tab goes. stop(): the tab's
// listeners hear every event again.
function keepOut(cdp, url) {
  const address = withoutFragment(url);
  // tried: the loader of the last document request of the main frame for
  // the address; named: the one the first try's answer named, which wins.
  let tried = "";
  let named = "";
  let showing = false;
  let loaded = false;
  let done = () => {};
  let timer;
  const requests = new Set();
  const loader = () => named || tried;
  cdp.hide((method, p) => {
    if (method === "Page.frameNavigated") {
      if (!p.frame) return false;
      showing = Boolean(p.frame.unreachableUrl) && p.frame.loaderId === loader();
      if (showing) requests.add(loader());
      return showing;
    }
    if (method === "Page.loadEventFired" || method === "Page.domContentEventFired") {
      if (showing && method === "Page.loadEventFired") {
        loaded = true;
        done();
      }
      return showing;
    }
    if (!method.startsWith("Network.")) return false;
    if (method === "Network.requestWillBeSent") {
      if (p.type === "Document" && p.frameId === cdp.targetId && p.request && sameAddress(withoutFragment(p.request.url), address)) tried = p.loaderId || "";
      else if (requests.size && p.loaderId === loader()) requests.add(p.requestId);
    }
    return requests.has(p.requestId);
  });
  return {
    answered({ loaderId, errorText }) {
      named = loaderId || "";
      if (CLOSED_UNDER.has(errorText)) requests.add(named);
    },
    wait() {
      return new Promise((resolve) => {
        done = resolve;
        if (loaded) return resolve();
        timer = setTimeout(resolve, Math.max(0, Math.min(ERROR_PAGE_MS, timeLeft())));
        cdp.over.then(resolve, resolve);
      });
    },
    stop() {
      clearTimeout(timer);
      cdp.hide(null);
    },
  };
}

// One try of navigate(): opens the address and waits for its load event,
// as one try did before. Resolves to false once the page is open, and to
// true for a first try the browser answered with one of CLOSED_UNDER at the
// address asked, no redirect having sent it on; fails as the run fails for
// the page, a page that gave no answer in its time with reason and cut
// (see waitOf()). onAnswer: handed the browser's answer as it is read (see
// keepOut()). The tab is told when the try's page has come (CAME), and a
// stop the tab's caller tells of after that (HALTED) ends the wait for that
// page's load event.
//
// The words name the address asked by its first 200 characters (shownUrl,
// the address navigate() was given, see shownAddress() in address.js), as
// they name one the site led to: a tour's visit opens a page where a
// redirect landed it, and a run's later window the address its first
// window landed on, so the address is often one a site gave. Named whole,
// a tour's page that a redirect sent to a path of 12,000 characters,
// answered with a download when the demo visited it, made the demo's last
// line 12,135 characters long, and a page a redirect sent to a query of
// 10,000 characters, answered with a download in a later window, gave
// that window a note of 10,127 (Chrome 155). The whole address is kept
// where it is compared, and in the words for a page of the kit's own, a
// file of its run's folder, which no site gave.
async function openOnce(cdp, url, shownUrl, first, onAnswer) {
  const began = Date.now();
  cdp.stopped = null;
  if (!cdp.own) {
    const why = cdp.guard ? await cdp.guard.refuses(url) : /^https?:$/i.test(protocolOf(url)) ? "" : NOT_WEB;
    if (why) throw Object.assign(new Error(`Could not open ${shownUrl}: it is ${why}.`), { refused: why });
  }
  let timer;
  const off = [];
  const listen = (method, listener) => {
    cdp.on(method, listener);
    off.push(() => cdp.off(method, listener));
  };
  // barred: the first refusal of a document of the page itself; stayed:
  // the first of a move that leaves the page where it was, as one to an
  // address of another kind, which is why an address that redirects there
  // fails. left: where the page went, before its load event, that it may
  // not go; stays, when that left the page where it was (a file, an address
  // of another kind).
  let barred = null;
  let stayed = null;
  let left = null;
  let loadedYet = false;
  let asked = false;
  let leave;
  const leaving = new Promise((resolve) => (leave = resolve));
  const loaded = new Promise((resolve) =>
    listen("Page.loadEventFired", () => {
      loadedYet = true;
      resolve();
    }),
  );
  // A try within the page, whose answer names no loader (answered, below,
  // is ""), opens no document: its page is the page before. It ends at its
  // own word that the page has moved within itself (see the race below):
  // the main frame's, at the address asked (on the browser's terms, see
  // sameAddress()), and not a history API move, which no Page.navigate is.
  // Chrome 155 told that word as fragment, and as other when the page's own
  // navigate listener took the move with intercept(). Any other such word
  // is the page's own and ends nothing: a history API move of its own
  // (historyApi), a move within itself to another address, as a page that
  // sets location.hash every few ms makes, and one of a frame. Ended at
  // the first word, a try on a page that called history.replaceState every
  // ms ended at that page's word, told between the send and the answer, and
  // gave the address before the fragment, and one on a page whose frame
  // moved within itself ended at the frame's.
  const moved = new Promise((resolve) =>
    listen("Page.navigatedWithinDocument", (p) => {
      if (p.frameId === cdp.targetId && p.navigationType !== "historyApi" && sameAddress(p.url, url)) resolve();
    }),
  );
  const goes = (where) => {
    if (loadedYet || left) return;
    left = where;
    leave();
  };
  // The refusals of the page's documents that are this try's: one of the
  // try's own request, a redirect of it included, whose loader the
  // browser's answer names; one of a move the try's page made, whose request
  // came after the try's own; and one of a move the try's page asked for,
  // which names no loader (see BARRED), heard after the answer once that
  // page is in the tab (Chrome 155 told the answer, then the page's commit,
  // then its moves). A refusal of the page before's own move is none of
  // them, though the run's check of it can end after this try was sent:
  // taken for the try's, it said a page that came led to where the page
  // before was going, and kept a try the browser had dropped from being
  // asked again. A try within the page takes none, nor a download: it opens
  // no document, its page is the page before, and a move of that page to
  // another document, the refusal of one and a download it starts are the
  // page's own, in whatever order and in whatever read the browser tells
  // them, as they are once a page has loaded. The tab's other listeners hear
  // them, as a demo's recorder does, which names them in its notes, and the
  // try ends at its own word (see moved) with the page as it stands. Taken
  // for the try's, such a refusal ended the run saying the address asked led
  // to where the page was going, though the page stayed where it was: Chrome
  // 155 told a move the page began before the try before the answer, and one
  // its navigate listener made as it was asked for the fragment after it,
  // and each rule that took some of them met an order in which it took one
  // the page made by itself. answered: the loader the answer named ("" for
  // a try within the page), set as the answer is read (see onAnswer in
  // pipeTo()), so a refusal read with the answer, after it, is heard after
  // it; null until then, and a refusal heard before waits for it in early.
  // documents and commits: the loaders of the main frame's document
  // requests and commits heard while the try listens, as they came.
  let answered = null;
  const early = [];
  const documents = [];
  const commits = [];
  const ours = (b, waited) => {
    if (!answered) return false;
    if (!b.loader) return !waited && commits.includes(answered);
    return b.loader === answered || documents.indexOf(b.loader) > documents.indexOf(answered);
  };
  const refused = (b) => {
    if (!b.stays) barred = barred || b;
    else stayed = stayed || b;
    goes(b);
  };
  listen(BARRED, (b) => {
    if (!b.main) return;
    if (answered === null) early.push(b);
    else if (ours(b, false)) refused(b);
  });
  // came: the try's page has come, the main frame's commit by the loader the
  // answer named being heard, before the answer or after it, and the tab is
  // told so (CAME); shown: the loaders of the main frame's commits heard that
  // show a page, an error page's aside.
  let came = false;
  const shown = [];
  const arrived = () => {
    if (came || !answered || !shown.includes(answered)) return;
    came = true;
    cdp.emit(CAME, { loaderId: answered });
  };
  listen("Page.frameNavigated", (p) => {
    if (!p.frame || p.frame.parentId) return;
    commits.push(p.frame.loaderId);
    if (p.frame.unreachableUrl) return;
    shown.push(p.frame.loaderId);
    arrived();
  });
  // The tab's caller stopped a request for another document that the try's
  // page made once it had come (see HALTED): no load event comes after that.
  let halt;
  const halted = new Promise((resolve) => (halt = resolve));
  listen(HALTED, () => {
    if (came) halt();
  });
  // A download the page itself went to as it loaded: one it asked for once
  // the try's page was in the tab, as a refusal with no loader is taken
  // (see ours()), and not one the page before asked for. One a link with a
  // download attribute starts leaves the page to load on, and is no move. A
  // form's move to an address of another kind that the page's own guard
  // cancelled (see HOLDS) is told so too, by no other word, and a page still
  // being read as it sent the form is read no further: Chrome 155 fired no
  // load event for it, and the try waited out its 20 s. It ends as it does
  // where the browser itself is asked to open such an address.
  listen("Page.frameRequestedNavigation", (p) => {
    if (p.frameId !== cdp.targetId || (p.disposition && p.disposition !== "currentTab") || answered === null || !ours({}, false)) return;
    asked = true;
    if (cdp.holdsMoves && outside(p.url)) goes({ url: p.url, why: NOT_WEB, stays: true });
  });
  listen("Page.downloadWillBegin", (p) => {
    if (p.frameId === cdp.targetId && asked) goes({ url: p.url, why: NOT_A_PAGE, stays: true });
  });
  // The address the page's own document was last asked at, a redirect's
  // included: the one whose tunnel failed when the browser says so; and the
  // loaders a redirect sent on, as a redirect of the page before's own move,
  // told after this try was sent, is that move's and not the try's: on
  // Chrome 155 the answer to a try whose connection was closed after a
  // redirect named the loader that redirect was told with. sent: how many
  // requests for the page's own document this try sent to the run's proxy
  // at each address, by its digest (see digestOf() in address.js), for the
  // long head below: each one sent, less each one a service worker of the
  // site or the browser's cache answered, which never reached the proxy,
  // and less each one the browser answered itself with a redirect, which
  // carries a Non-Authoritative-Reason header or no address it came from:
  // on its first visit of an http address on port 80 of a public host (see
  // triedOverHttps() in address.js), Chrome 155 named the address, then the
  // same at https with such a redirect, then the address again with
  // another, and only that last request reached the proxy as one for it. A
  // request so answered that did reach the proxy, as the one at https did
  // as a tunnel, is left out too, which can only take the long head's words
  // away. hops, the digest of the address each request was last sent to.
  let asking = url;
  const redirects = new Set();
  const sent = new Map();
  const hops = new Map();
  const ownRedirect = (response) => !response.remoteIPAddress || Object.keys(response.headers || {}).some((name) => name.toLowerCase() === "non-authoritative-reason");
  const served = (requestId, response, redirect) => {
    const at = hops.get(requestId);
    if (at && (response.fromServiceWorker || response.fromDiskCache || response.fromPrefetchCache || (redirect && ownRedirect(response)))) sent.set(at, sent.get(at) - 1);
  };
  listen("Network.requestWillBeSent", (p) => {
    if (p.type !== "Document" || p.frameId !== cdp.targetId || !p.request || !p.request.url) return;
    if (p.redirectResponse) served(p.requestId, p.redirectResponse, true);
    asking = p.request.url;
    documents.push(p.loaderId);
    if (p.redirectResponse) redirects.add(p.loaderId);
    const at = digestOf(asking);
    hops.set(p.requestId, at);
    sent.set(at, (sent.get(at) || 0) + 1);
  });
  listen("Network.responseReceived", (p) => {
    if (p.type === "Document" && p.frameId === cdp.targetId && p.response) served(p.requestId, p.response);
  });
  try {
    const wait = waitOf(ANSWER_MS);
    // As the answer is read, before the events read with it, after it, reach
    // the listeners (see pipeTo()): answered, then keepOut()'s.
    const answering = (answer) => {
      answered = answer.loaderId || "";
      if (onAnswer) onAnswer(answer);
      if (!answer.errorText && !answer.isDownload) arrived();
    };
    const { errorText, loaderId, isDownload } = await cdp.send("Page.navigate", { url }, wait.ms, { onAnswer: answering }).catch((err) => {
      if (!err.timedOut) throw err;
      const s = Math.round(wait.ms / 1000);
      throw Object.assign(new Error(`Could not open ${shownUrl}: no answer in ${s} s. The site may be down or slow, or the machine too busy: try again${wait.cut ? ", or give the run more time with --timeout" : ""}.`), { reason: `no answer in ${s} s`, cut: wait.cut });
    });
    for (const b of early) if (ours(b, true)) refused(b);
    // A page of the kit's own, as the demo's frames page, whose tab's process
    // ended as it loaded, as one killed for its memory does, is a tab that
    // crashed: the browser says so a moment after the navigation's own
    // words, net::ERR_ABORTED for a file of the kit's, which said nothing
    // anyone could act on. One that failed with no crash keeps those words.
    if (errorText && cdp.own) {
      for (let i = 0; i < 10 && !cdp.crashed; i++) await sleep(100);
      if (cdp.crashed) throw new Error(CRASHED);
    }
    if (isDownload) throw Object.assign(new Error(`Could not open ${shownUrl}: it answers with ${NOT_A_PAGE}.`), { refused: NOT_A_PAGE });
    const refusal = barred || stayed;
    // The address itself (on the browser's terms, see sameAddress()),
    // refused once the browser had reached it (see guardBrowser()), is said
    // to be what it is, as one refused before. Where the words name an
    // address the site led to, they name it by its first 200 characters (see
    // shownAddress() in address.js), as they name the address asked.
    if (errorText && refusal && sameAddress(refusal.url, withoutFragment(url))) throw Object.assign(new Error(`Could not open ${shownUrl}: it is ${refusal.why}.`), { refused: refusal.why });
    if (errorText && refusal) {
      const why = `it leads to ${shownAddress(refusal.url)}, which is ${refusal.why}`;
      throw Object.assign(new Error(`Could not open ${shownUrl}: ${why}.`), { refused: why });
    }
    // The browser's own connection was closed under the page (see
    // CLOSED_UNDER): navigate() asks for it once more, unless a redirect had
    // sent this try on (see navigate()).
    if (first && !cdp.own && CLOSED_UNDER.has(errorText) && !redirects.has(loaderId)) return true;
    // Through the run's proxy the browser hears of an https address it could
    // not connect to only that its tunnel failed: the proxy's records say
    // why, a refusal in the run's words and a connection that could not be
    // made in those the browser gives one it makes itself. A refusal of the
    // address asked itself (on the browser's terms, see sameAddress()) is
    // said to be what it is, and one of where a redirect led names it.
    const tunnel = errorText === "net::ERR_TUNNEL_CONNECTION_FAILED" && cdp.proxy ? authorityOfUrl(asking) : "";
    const refusedThere = tunnel ? cdp.proxy.refusalOf(asking) : "";
    if (refusedThere) {
      const direct = sameAddress(withoutFragment(asking), withoutFragment(url));
      const why = direct ? refusedThere : `it leads to ${shownAddress(withoutFragment(asking))}, which is ${refusedThere}`;
      throw Object.assign(new Error(`Could not open ${shownUrl}: ${direct ? `it is ${why}` : why}.`), { refused: why });
    }
    // The browser's request for the address the page was last asked at,
    // whose head passed what the run's proxy takes (see headOverOf() in
    // proxy.js): one for an http address of more than about 128,000
    // characters, a tunnel asked for a host as long, or one with a site's
    // cookies past it. Told in the browser's words alone,
    // net::ERR_HTTP_RESPONSE_CODE_FAILURE or
    // net::ERR_TUNNEL_CONNECTION_FAILED, a visit of a demo to a name under
    // localhost of 140,000 letters named no cause, with 0.1.4 too (Chrome
    // 155). The proxy tells a request by its address alone, and a page, the
    // one before in this tab, one in another tab or the site's service
    // worker, can send a long request for the very address this try asks
    // for, as a fetch with a header of 300,000 bytes. So the words come only
    // where the proxy took fewer requests for that address since the try
    // began than the try sent for it (see sent and takenOf() in proxy.js):
    // each of the try's own whose head it took is not the one it refused,
    // and one it refused ends the try. A site that leads the page back to
    // the same address while its cookies grow past the bound still has the
    // last request told as too long; an empty 500 that a service worker or
    // the browser's cache gave in place of the site, while a page sent such
    // fetches, was said to be too long, and so was the site's own empty 500
    // for an http address on port 80 of a public host on its first visit,
    // which the browser asked for over https first and then over http
    // again, while a frame of that host sent such fetches of it (Chrome 155).
    if (LONG_HEAD.has(errorText) && cdp.proxy && cdp.proxy.headOverOf(asking, began) && cdp.proxy.takenOf(asking, began) < (sent.get(digestOf(asking)) || 0)) {
      const direct = sameAddress(withoutFragment(asking), withoutFragment(url));
      const longer = `longer than the ${HEADERS_MAX / 1024} KB that easyscreenshotkit's proxy takes`;
      const why = direct ? `the browser's request for it is ${longer}` : `it leads to ${shownAddress(withoutFragment(asking))}, and the browser's request for that is ${longer}`;
      throw Object.assign(new Error(`Could not open ${shownUrl}: ${why}.`), { reason: why });
    }
    const failed = failedWords(cdp, asking, errorText);
    // reason: the browser's own words, for a page left out over it. The
    // words end with a full stop, as the kit's other failure words do.
    if (failed) throw Object.assign(new Error(`Could not open ${shownUrl}: ${failed}.`), { reason: failed });
    // The wait is cleared once the page has loaded: left running, it kept
    // the process alive that long after the last page.
    const limit = loaderId ? Math.max(1_000, Math.min(20_000, timeLeft() - 60_000)) : 2_000;
    // A tab that crashed, or a browser that ended, fires no such event: the
    // calls that come next say which. A try within the page ends at its own
    // word that the page has moved within itself (see moved), or at its
    // limit when none comes, as when the page's navigate listener sends it
    // elsewhere as it is asked for the fragment and the browser never takes
    // the address asked: the page is then taken as it stands. So is a page
    // that came and sent itself on to an address that gave no answer before
    // its load event, once the tab's caller stopped that request (see
    // halted): Chrome 155 held that page's load event while the request was
    // out, as for a script at the end of its body that sets location, and
    // fired none after the stop, so the wait ran out its limit, 20 s, 5 s
    // after the stop.
    await Promise.race([loaderId ? loaded : moved, leaving, halted, cdp.over, new Promise((resolve) => (timer = setTimeout(resolve, limit)))]);
    if (left && !loadedYet) {
      if (!(left.stays && (await drawnSoFar(cdp)))) {
        const why = `it leads to ${shownAddress(left.url)}, which is ${left.why}`;
        throw Object.assign(new Error(`Could not open ${shownUrl}: ${why}.`), { refused: why });
      }
      cdp.stopped = { url: left.url, why: left.why };
    }
  } finally {
    clearTimeout(timer);
    for (const stop of off) stop();
  }
  return false;
}

// The browser's words for a document of a tab at url that it could not
// open, errorText, or "" for none: through the run's proxy it hears of an
// https address it could not connect to only that its tunnel failed, and
// the proxy's records give those it gives a connection it makes itself.
// key: the key the proxy keeps them by for url's host and port (see keyOf()
// in proxy.js), where the caller took it as the request was sent, as for a
// host longer than DNS allows, whose whole address is not kept.
function failedWords(cdp, url, errorText, key) {
  if (errorText !== "net::ERR_TUNNEL_CONNECTION_FAILED" || !cdp.proxy) return errorText;
  const code = cdp.proxy.unreachedOfKey(key === undefined ? keyOfUrl(url) : key);
  return code ? wordsFor(code)[0] : errorText;
}

function protocolOf(url) {
  try {
    return new URL(url).protocol;
  } catch {
    return "";
  }
}

// An address as new URL() writes it, its fragment kept.
function fullUrl(url) {
  try {
    return new URL(url).href;
  } catch {
    return String(url);
  }
}

// Whether an address the browser gives, given, is the address asked, on
// the browser's terms: both as new URL() writes them, with their escapes
// read back (see unescaped() in address.js). Chrome 155 writes a | of a
// path as %7C, in the request it makes for a document and in its word that
// a page moved within itself, where new URL() keeps the |. Compared as
// written, a try within the page at such an address never met its own word
// and waited out its limit, and the first try's error page, told before
// the answer, reached the tab's listeners.
function sameAddress(given, asked) {
  return unescaped(fullUrl(given)) === unescaped(fullUrl(asked));
}

// An address as the browser asks for it, with no fragment.
function withoutFragment(url) {
  try {
    const at = new URL(url);
    at.hash = "";
    return at.href;
  } catch {
    return String(url);
  }
}

// The address the tab shows now: an app can move to another #route of its
// own after the page has loaded (a sign-in check that answers late).
async function currentUrl(cdp, fallback = "") {
  try {
    const { currentIndex, entries } = await cdp.send("Page.getNavigationHistory", {}, 5_000);
    return (entries[currentIndex] || {}).url || fallback;
  } catch {
    return fallback;
  }
}

// When a process started, on Linux, from /proc/<pid>/stat, so that a pid
// that has come round again on another process is not taken for it: null
// once it has ended (a zombie has ended too).
function startOf(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "latin1");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return fields[0] === "Z" || fields[0] === "X" ? null : fields[19];
  } catch {
    return null;
  }
}

// The process Chrome has open files for a helper in its sandbox, by its
// command line, which names its type alone and no profile.
const BROKER = /[\0 ]--type=broker[\0 ]*$/;

// The process group in what /proc/<pid>/stat says.
const groupIn = (stat) => stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2];

// The processes that run on Linux, but this one: the parent of each, and,
// given a tag, those whose command line holds it. Among these are the
// brokers of helpers that have ended, in this process's own group, which a
// browser joins: such a one serves nobody. It ends by itself then, but not
// after Ctrl-\, which reaches it too: it waits 5 s for the answer of the
// crash handler, which has been killed. One whose helper runs, as another
// browser's, is left alone.
function scan(tag = "") {
  const parentOf = new Map();
  const named = [];
  const brokers = [];
  const helpers = new Set();
  let names = [];
  let own = "";
  try {
    names = fs.readdirSync("/proc");
    if (tag) own = groupIn(fs.readFileSync("/proc/self/stat", "latin1"));
  } catch {
    return { parentOf, named };
  }
  for (const name of names) {
    const pid = Number(name);
    if (!/^\d+$/.test(name) || pid === process.pid) continue;
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "latin1");
      const [state, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (state === "Z" || state === "X") continue;
      parentOf.set(pid, Number(ppid));
      if (!tag) continue;
      const line = fs.readFileSync(`/proc/${pid}/cmdline`, "latin1");
      if (line.includes(tag)) named.push(pid);
      else if (BROKER.test(line) && groupIn(stat) === own) brokers.push(pid);
      if (line.includes("--type=")) helpers.add(pid);
    } catch {
      // Gone already.
    }
  }
  named.push(...brokers.filter((pid) => !helpers.has(parentOf.get(pid))));
  return { parentOf, named };
}

// A browser's processes on Linux, each with when it started: the browser
// and those that descend from it, as its helpers and a program its
// CHROME_PATH's wrapper left running. Other systems give none, and so does
// a browser that has ended, whose pid can be another process's by now: its
// helpers are found by the profile they name (see endAll()).
function processesOf(child) {
  if (process.platform !== "linux" || !child.pid || child.exitCode !== null || child.signalCode !== null) return [];
  const { parentOf } = scan();
  const found = new Set([child.pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, ppid] of parentOf) {
      if (!found.has(pid) && found.has(ppid)) {
        found.add(pid);
        grew = true;
      }
    }
  }
  return [...found].map((pid) => ({ pid, start: startOf(pid) })).filter(({ start }) => start !== null);
}

// Each of them that still runs, killed.
function killAll(processes) {
  for (const { pid, start } of processes) {
    if (startOf(pid) !== start) continue;
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Gone already.
    }
  }
}
const allGone = (processes) => processes.every(({ pid, start }) => startOf(pid) !== start);

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Each of a browser's processes that still runs, killed, and then each
// process whose command line names its profile, as Chrome's helpers do and
// its crash handler, whose reports go into the profile (see configIn()):
// they are found that way also once the browser has ended and they belong
// to no one, and one of them can start another a moment before it is
// killed. With them go the brokers whose helper has ended (see scan()).
// Looked for again until a look finds none and all have ended, or
// until the time `until` by the clock, a second from now unless it is
// given, and only then may the profile go: Chrome's network service writes
// into the profile as it ends, and with the browser alone killed it made
// part of the profile again in the temp folder after the run had removed
// it and ended. The time counts each look over the processes as well as
// the pauses between them: with only the pauses counted, a process naming
// the profile that did not end, or that kept starting others, had the loop
// look fifty times whatever each look took, and one took 117 ms on a busy
// machine. Gives back every process it killed.
function endAll(processes, profile, until = Date.now() + 1_000) {
  const ended = [...processes];
  killAll(ended);
  if (process.platform !== "linux") return ended;
  const tag = path.basename(profile);
  for (;;) {
    const late = scan(tag)
      .named.map((pid) => ({ pid, start: startOf(pid) }))
      .filter(({ pid, start }) => start !== null && !ended.some((known) => known.pid === pid && known.start === start));
    if (!late.length && allGone(ended)) break;
    killAll(late);
    ended.push(...late);
    if (Date.now() >= until) break;
    pause(20);
  }
  return ended;
}

// For a process that is being stopped and has no time to ask its browsers
// to quit: each one is killed at once, with every process of it (see
// processesOf()). Returns their profiles with their lock folders and those
// processes, for removeProfiles(), which removes each profile once those
// processes and its helpers have ended (see endAll()): removed sooner, a
// profile fills up again.
function killBrowsers() {
  const browsers = [];
  for (const { child, profile, aside, lock, fetching } of open) {
    const processes = processesOf(child);
    try {
      child.kill("SIGKILL");
    } catch {
      // Gone already.
    }
    killAll(processes);
    browsers.push({ profile, aside, lock: lock || lockFolderOf(profile), fetching, processes });
  }
  open.clear();
  return browsers;
}

// The folder a browser keeps its single-instance lock in (on Linux and
// macOS, com.google.Chrome.XXXXXX and the like, in the temp folder): the
// browser removes it as it quits, but one killed outright cannot. Read from
// the link its profile holds to the lock's socket, and only when that leads
// to a folder right in the temp folder; "" otherwise.
function lockFolderOf(profile) {
  try {
    const socket = fs.readlinkSync(path.join(profile, "SingletonSocket"));
    if (path.basename(socket) !== "SingletonSocket") return "";
    const folder = path.dirname(socket);
    return path.dirname(fs.realpathSync.native(folder)) === fs.realpathSync.native(os.tmpdir()) ? folder : "";
  } catch {
    return "";
  }
}

// The names in the temp folder that such a folder can have.
const LOCK_FOLDER = /^[a-z]+(\.[A-Za-z]+)+\.[A-Za-z0-9]{6}$/;

function lockFolders(dir = os.tmpdir()) {
  try {
    return new Set(fs.readdirSync(dir).filter((name) => LOCK_FOLDER.test(name)));
  } catch {
    return new Set();
  }
}

// Removes such a folder, when all it holds is the lock, and where nobody else
// can have given it its name (see temp.js).
function removeLockFolder(folder) {
  if (!folder || othersRename(path.dirname(folder))) return;
  try {
    if (fs.readdirSync(folder).every((name) => /^Singleton(Socket|Cookie|Lock)$/.test(name))) fs.rmSync(folder, { recursive: true, force: true });
  } catch {
    // Gone already.
  }
}

// Synchronous, with no retries that wait long: a stopped process may have a
// second left before it is killed outright. Each profile goes once the
// browser's processes and its helpers have ended, waited for until the
// time `until` by the clock at most (see endAll()), and its lock folder
// too. What is still written to is tried again until then as well, or for
// 150 ms where that time is nearly over or past (see removeProfile()).
function removeProfiles(browsers, until = Date.now() + 1_000) {
  for (const { profile, aside = "", lock, fetching, processes = [] } of browsers) {
    endAll(processes, profile, until);
    for (const folder of [profile, aside]) {
      removeProfile(folder, Math.max(150, until - Date.now()));
      forgetTemp(folder);
    }
    removeLockFolder(lock);
    removeFetchFolders(fetching);
  }
}

module.exports = { HOLDS, tellHeld, CLOSED_UNDER, PAGE_SILENT, URL_KEPT, watchProxy, keepUnreached, keptOnce, pipeTo, findChrome, browserProblem, onPath, launch, startWait, folderSize, storedWords, STORED_MOST, STORED_FILES, STORED_EVERY_MS, openTab, closeTab, sendInput, guardBrowser, navigate, screenshot, failedWords, drawnSoFar, currentUrl, evaluateOwn, callOwn, ownWorld, forgetWorld, resolveOwn, markOwnWorld, OWN_WORLD, OWN_VALUE, OWN_CACHED, OWN_MOST, killBrowsers, unwritten, removeProfiles, removeStrayLocks, removeFetchFolders, fetchFolders, roomIn, lockFolderOf, userAgentFor, proxySaid, busy, CRASHED, TAB_ENDED, BARRED, UNREACHED, CAME, HALTED, NOT_A_PAGE, outside };
