"use strict";

// The canary of I9 in the injection plan: every way the kit starts, each
// spelling of the parameters, as SKILL.md has an assistant run it and as
// makersmcp starts it, runs with a canary in every value from outside, the
// pages' texts included, while every process of the machine this user may
// read is looked at every 50 ms and each program the kit starts is noted.
// No process holds the canary on its command line or in its environment, the
// name of the run's own folder, given or taken from the host (I3), included:
// ffmpeg is started in that folder and given its files as the folder has
// them. Until 0.2.0 it was given them by whole paths, which a script that
// stands in for ffmpeg still is (D7 of the I2 design, its one exception). The
// outputs hold it only where the kit writes what it was given and what the
// pages hold, as data. The browser's stand-ins for the programs it hands an
// address of another kind to stop each start of one with ELOOP, so a page's
// mailto:, a scheme of its own and news: start no program (D6), as strace
// sees, where it is here.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { findChrome } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { findFfmpeg } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { kindOf } = require("../skills/easyscreenshotkit/scripts/lib/programs");
const { pngText } = require("../skills/easyscreenshotkit/scripts/lib/png");
const { tempProblem, missingOnCi } = require("./helpers");

// On CI a runner without the browser or ffmpeg fails the file here.
missingOnCi();

const CLI = path.resolve(__dirname, "../skills/easyscreenshotkit/scripts/easyscreenshotkit.js");
const SKILL = path.resolve(__dirname, "../skills/easyscreenshotkit");
const noTemp = tempProblem();
const missing = (process.platform !== "linux" && "reads /proc") || (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || (!findFfmpeg() && "no ffmpeg installed") || noTemp;

// Every 50 ms, each process this user may read: the canary in its command
// line or its environment, those with it as part of an absolute path given to
// ffmpeg counted apart (tolerated). A process that holds it is named by its
// pid, its program and the argument or the variable that holds it, never by
// their text, which would carry the machine's own variables into a test's
// log; seen counts the looks and the kit's own processes and the browsers it
// saw, so a watcher that never ran beside a kit fails the test.
function watcher(canary) {
  const held = [];
  const seen = { looks: 0, kits: 0, browsers: 0, ffmpegs: 0 };
  const kits = new Set();
  const browsers = new Set();
  const ffmpegs = new Set();
  const look = () => {
    seen.looks++;
    let pids = [];
    try {
      pids = fs.readdirSync("/proc").filter((n) => /^\d+$/.test(n));
    } catch {
      return;
    }
    for (const pid of pids) {
      let cmdline;
      let environ = "";
      try {
        cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
      } catch {
        continue;
      }
      try {
        environ = fs.readFileSync(`/proc/${pid}/environ`, "utf8");
      } catch {
        // Another user's.
      }
      const program = path.basename(cmdline[0] || "");
      if (cmdline.some((a) => a === CLI || a.endsWith("/scripts/easyscreenshotkit.js"))) kits.add(pid);
      if (cmdline.some((a) => a.includes("easyscreenshotkit-chrome-"))) browsers.add(pid);
      if (program === "ffmpeg" && cmdline.includes("-movflags")) ffmpegs.add(pid);
      for (const variable of environ.split("\0")) if (variable.includes(canary)) held.push(`${pid} ${program}: variable ${variable.split("=")[0]}`);
      if (!cmdline.some((a) => a.includes(canary))) continue;
      const tolerated = program === "ffmpeg" && cmdline.every((a) => !a.includes(canary) || path.isAbsolute(a));
      if (tolerated) seen.tolerated = (seen.tolerated || 0) + 1;
      else cmdline.forEach((a, i) => a.includes(canary) && held.push(`${pid} ${program}: argument ${i}`));
    }
  };
  look();
  const timer = setInterval(look, 50);
  return () => {
    clearInterval(timer);
    look();
    return { held, seen: { ...seen, kits: kits.size, browsers: browsers.size, ffmpegs: ffmpegs.size } };
  };
}

// Loaded in each node process of a run through NODE_OPTIONS, as the test
// writes it to a file: each program started, through any of child_process's
// ways, as a line in the file CANARY_SPAWNS names, with its name, whether
// its arguments, but for an absolute path given to ffmpeg, which is counted
// (absolute), or its environment hold the canary in the file CANARY_WORDS
// names, and whether the file CANARY_WATCH names, a --params-once file, is
// still there. It sees every program the kit starts, where /proc read every
// 50 ms can miss one that ends sooner.
function canarySpawns() {
  const fs = require("node:fs");
  const path = require("node:path");
  const cp = require("node:child_process");
  const canary = fs.readFileSync(process.env.CANARY_WORDS, "utf8");
  const watch = process.env.CANARY_WATCH || "";
  for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"]) {
    const original = cp[name];
    cp[name] = function (file, ...rest) {
      const args = Array.isArray(rest[0]) ? rest[0] : [];
      const options = (Array.isArray(rest[0]) ? rest[1] : rest[0]) || {};
      const program = path.basename(String(file));
      const held = [file, ...args].map(String).filter((a) => a.includes(canary));
      const argv = held.length > 0 && !(program === "ffmpeg" && held.every((a) => path.isAbsolute(a)));
      const env = Object.entries(options.env || process.env).some(([k, v]) => `${k}=${v}`.includes(canary));
      const there = watch ? fs.existsSync(watch) : false;
      fs.appendFileSync(process.env.CANARY_SPAWNS, `${JSON.stringify({ name, program, argv, env, there, absolute: held.length })}\n`);
      return original.call(this, file, ...rest);
    };
  }
}

// The kit run without waiting, so the watcher in this process looks at
// /proc while it works; `command` runs it under another program, as strace.
function runAsync(argv, { input, env, cwd, cli = CLI, command = null }) {
  return new Promise((resolve) => {
    const [program, ...args] = command ? [...command, process.execPath, cli, ...argv] : [process.execPath, cli, ...argv];
    const child = spawn(program, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status, signal) => resolve({ status, signal, stdout, stderr }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

// The programs Chrome on Linux starts by their names for an address that is
// not a web address (kit lessons 1.12), and those a test's own programs of
// those names on PATH stand for, which note that they ran.
const HANDLER_NAMES = ["xdg-open", "xdg-email", "xdg-settings", "xdg-mime", "x-www-browser", "www-browser", "sensible-browser", "gio"];

// An exec of a stand-in as strace -f writes it, which ended with ELOOP. Its
// pid is padded to five columns ("%-5d "), so one of four digits is followed
// by two spaces: read with one, it failed the canary test in 0.2.0's release
// suites with ffmpeg 9.0.2, once this machine's pids had wrapped to four
// digits, as a fresh CI runner's are, where pids of seven digits never did.
const STAND_IN_EXEC = /^\d+\s+execve\("[^"]*\/easyscreenshotkit-handlers\/(xdg-email|xdg-open|xdg-settings|xdg-mime|x-www-browser|www-browser|sensible-browser)", \[.*\)\s+= -1 ELOOP /;

// The execs a strace -f file holds, one line each. An exec that another
// traced process's exec came in the middle of is written in two lines, its
// start ending in "<unfinished ...>" and, later, one of the same pid that
// starts "<... execve resumed>" and ends with the result, put at column 40:
// the two are joined, so the exec is read whole with its result.
function execLines(text) {
  const execs = [];
  const started = new Map();
  for (const line of String(text).split("\n")) {
    const found = /^(\d+)(\s+)(.*)$/.exec(line);
    if (!found) continue;
    const [, pid, gap, rest] = found;
    const resumed = /^<\.\.\. execve(?:at)? resumed>(.*)$/.exec(rest);
    if (resumed) {
      if (started.has(pid)) execs[started.get(pid)] += resumed[1];
      started.delete(pid);
      continue;
    }
    if (!/^execve(?:at)?\(/.test(rest)) continue;
    const start = / <unfinished \.\.\.>$/.exec(rest);
    if (start) started.set(pid, execs.length);
    execs.push(`${pid}${gap}${start ? rest.slice(0, start.index) : rest}`);
  }
  return execs;
}

test("strace's execs are read whatever the width of their pid, and whole where another process's exec came in their middle", () => {
  const settings = '"/t/easyscreenshotkit-chrome-a/easyscreenshotkit-handlers/xdg-settings", ["xdg-settings", "check", "default-url-scheme-handler", "news", "google-chrome.desktop"], 0x7ffd5a3c1e40 /* 21 vars */';
  const email = '"/t/easyscreenshotkit-chrome-a/easyscreenshotkit-handlers/xdg-email", ["xdg-email", "mailto:a@example.com"], 0x7ffd5a3c1e40 /* 21 vars */';
  const refused = "= -1 ELOOP (Too many levels of symbolic links)";
  const text = [
    // A pid of fewer than five digits is padded to five ("%-5d "): two
    // spaces after 6712, one after 123456.
    `6712  execve(${settings}) ${refused}`,
    `123456 execve(${email}) ${refused}`,
    // One that another process's exec came in the middle of: its start,
    // then its end with the result, put at column 40.
    `6713  execve(${email} <unfinished ...>`,
    '123457 execve("/usr/bin/ffmpeg", ["ffmpeg", "-version"], 0x7ffd5a3c1e40 /* 21 vars */) = 0',
    `6713  <... execve resumed>)            ${refused}`,
    "",
  ].join("\n");
  const execs = execLines(text);
  const standIns = execs.filter((line) => line.includes("/easyscreenshotkit-handlers/"));
  for (const line of standIns) assert.match(line, STAND_IN_EXEC);
  assert.equal(standIns.length, 3, standIns.join("\n"));
  assert.equal(execs.length, 4, execs.join("\n"));
});

test("the canary of I9: the screenshots, a demo and the check, given through --params -, --params-once and --params, as SKILL.md runs one and as makersmcp starts one, with a canary in every value from outside and in the pages, put it on no command line and in no environment, the outputs hold it only as data, and the browser starts no program for a page's mailto:, scheme of its own or news:", { skip: missing, timeout: 900_000 }, async (t) => {
  // Lower case, as a scheme is lowercased once read, so a page's scheme of
  // the canary's is matched as the browser hands it on.
  const canary = `zq${Math.random().toString(36).slice(2, 8).padEnd(6, "0")}`;
  const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "esk-canary-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // The canary is never in TMPDIR or the programs the user sets.
  for (const name of ["TMPDIR", "CHROME_PATH", "FFMPEG_PATH"]) assert.ok(!String(process.env[name] || "").includes(canary), name);
  assert.ok(!dir.includes(canary));
  const write = (name, value) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
    return file;
  };
  // The browser's own starts, under strace where it is here: an exec it
  // tries for a page's address is made with that address on its command
  // line, which no 50 ms look at /proc is sure to see.
  const strace = spawnSync("strace", ["-V"], { encoding: "utf8" }).status === 0;
  if (!strace) t.diagnostic("no strace here: the browser's own starts are not traced");
  const traced = (name) => path.join(dir, `strace-${name}.txt`);
  const under = (name) => (strace ? ["strace", "-f", "-qq", "-s", "4096", "-e", "trace=execve,execveat", "-e", "signal=none", "-o", traced(name)] : null);
  // A site whose pages hold the canary in their titles, names, headings
  // and links, a page asked for by name and a view of its app, and three
  // pages whose only address of another kind is mailto:, a scheme of the
  // canary's and news:, each with the canary in it.
  const html = (title, body, head = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><meta property="og:site_name" content="Acme ${canary}">${head}<style>body{margin:0;font-family:sans-serif}</style></head><body>${body}</body></html>`;
  const tall = '<div style="height:1200px"></div>';
  const pages = {
    "/": html(`Acme ${canary} | Tools`, `<header><nav><a href="/pricing">Pricing ${canary}</a> <a href="/p-${canary}">Page ${canary}</a></nav></header><h1>Tools ${canary}</h1><p class="h-${canary}">Hidden ${canary}</p><input name="q-${canary}"><button>Go ${canary}</button>${tall}`, `<link rel="manifest" href="/m-${canary}.webmanifest">`),
    "/pricing": html(`Pricing ${canary} | Acme`, `<h1>Pricing ${canary}</h1>${tall}`),
    [`/p-${canary}`]: html(`Page ${canary} | Acme`, `<h1>Page ${canary}</h1>${tall}`),
    "/mail": html("Mail | Acme", `<h1>Mail</h1><iframe src="mailto:${canary}@acme.example?subject=${canary}" style="width:1px;height:1px;border:0"></iframe><img src="/hold-mail.png" width="1" height="1" alt="">${tall}`),
    "/scheme": html("Scheme | Acme", `<h1>Scheme</h1><iframe src="${canary}:x-${canary}" style="width:1px;height:1px;border:0"></iframe>${tall}`),
    "/news": html("News | Acme", `<h1>News</h1><iframe src="news:${canary}" style="width:1px;height:1px;border:0"></iframe>${tall}`),
    [`/m-${canary}.webmanifest`]: JSON.stringify({ name: `Acme ${canary}`, description: `Tools ${canary}`, start_url: "/", display: "standalone", icons: [], screenshots: [{ src: `/s-${canary}.png`, sizes: "1920x1080", type: "image/png", form_factor: "wide", label: `Home ${canary}` }] }),
  };
  // Chrome asks xdg-settings which program opens mailto: first, and hands
  // the address to xdg-email only once that answer has come and only while
  // the frame's tab is still open, so a run that had taken the page and
  // closed its tab first would leave no try of xdg-email to find. So the
  // mail page's load is held, by a picture this server answers once the
  // mail run's strace shows the stand-in xdg-email tried, looked for every
  // 50 ms, or after 30 s, when the test then fails in its own words (kit
  // lessons 8.18): the run waits for a page's load event up to 20 s
  // (navigate() in chrome.js), and strace writes each line to its file as
  // it comes. No run failed for want of it, none of 80; what failed 0.2.0's
  // release suites here was the width of strace's pid (see STAND_IN_EXEC).
  const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5f0000000049454e44ae426082", "hex");
  const emailed = () => {
    try {
      return fs.readFileSync(traced("mail"), "utf8").includes('/easyscreenshotkit-handlers/xdg-email"');
    } catch {
      return false;
    }
  };
  const server = http.createServer((req, res) => {
    const at = req.url.split("?")[0];
    if (at === "/hold-mail.png") {
      const began = Date.now();
      const timer = setInterval(() => {
        if (strace && !emailed() && Date.now() - began < 30_000) return;
        clearInterval(timer);
        res.writeHead(200, { "Content-Type": "image/png" }).end(PNG);
      }, 50);
      return;
    }
    if (!Object.hasOwn(pages, at)) return res.writeHead(404, { "Content-Type": "text/plain" }).end("not found");
    res.writeHead(200, { "Content-Type": at.endsWith(".webmanifest") ? "application/manifest+json" : "text/html; charset=utf-8" }).end(pages[at]);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const port = server.address().port;
  const site = `http://127.0.0.1:${port}`;
  // Every file in the test's folder, with its size and time, so each file
  // the runs wrote or changed there is read.
  const files = () => new Map(fs.readdirSync(dir, { recursive: true }).map((name) => [path.join(dir, name), fs.lstatSync(path.join(dir, name))]).filter(([, s]) => s.isFile()).map(([at, s]) => [at, `${s.size} ${s.mtimeMs}`]));
  // The test's own programs of the handlers' names, after the kit's
  // stand-ins on the browser's PATH: one that ran would note it.
  const handlers = path.join(dir, "handlers");
  const handled = path.join(dir, "handled.log");
  fs.mkdirSync(handlers);
  for (const name of HANDLER_NAMES) fs.writeFileSync(path.join(handlers, name), `#!/bin/sh\necho "${name}" >> '${handled}'\nexit 0\n`, { mode: 0o755 });
  const spawns = write("spawns.log", "");
  const preload = write("spawns.js", `"use strict";\n(${canarySpawns})();\n`);
  const words = write("words.txt", canary);
  const env = (watch = "") => {
    const e = { ...process.env, CANARY_WORDS: words, CANARY_SPAWNS: spawns, CANARY_WATCH: watch, NODE_OPTIONS: `--require ${preload}`, PATH: `${handlers}${path.delimiter}${process.env.PATH}` };
    delete e.MAKERSMCP_REFUSE_ADDRESSES;
    return e;
  };
  const outs = path.join(dir, "outs");
  fs.mkdirSync(outs);
  const out = (name) => path.join(outs, `${name}-${canary}`);
  // A steps file with the canary in its url, a visit, a typed text, the
  // field it goes into, a click's words, a label, a note and a selector to
  // hide, and a background picture named with it.
  const steps = write(`steps-${canary}.yaml`, [`url: "http://${canary}.localhost:${port}/?q=${canary}"`, `hide:`, `  - ".h-${canary}"`, "steps:", `  - visit: "/?v=${canary}"`, `    label: "Open ${canary}"`, `    note: "Note ${canary}"`, `  - type: "typed ${canary}"`, `    into: "input[name=q-${canary}]"`, `  - click: "text=Go ${canary}"`, `    label: "Click ${canary}"`, "  - wait: 0.5", ""].join("\n"));
  const background = path.join(dir, `bg-${canary}.svg`);
  fs.writeFileSync(background, '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="36"><rect width="64" height="36" fill="#246"/></svg>');
  const manifestFile = write(`manifest-${canary}.json`, { name: `Acme ${canary}`, description: `Tools ${canary}`, screenshots: [{ src: `s-${canary}.png`, sizes: "1920x1080", type: "image/png", form_factor: "wide", label: `Home ${canary}` }] });
  // As SKILL.md has an assistant run it: the parameters in a new file of
  // the assistant's, run from the user's project with --params-once.
  const project = path.join(dir, "project");
  fs.mkdirSync(project);
  const skillFile = path.join(project, "easyscreenshotkit-job.json");
  fs.writeFileSync(skillFile, JSON.stringify({ url: `${site}/?q=${canary}`, out: `screenshots/acme-${canary}`, pages: 2, page: [`/p-${canary}`], sizes: "desktop", hide: [`.h-${canary}`] }));
  // The language too, as a language code: it reached the browser's command
  // line as --lang= until 0.2.0.
  const once = write("once.json", { url: `${site}/?q=${canary}`, out: out("once"), pages: 1, sizes: "desktop,mobile", lang: `zz-${canary}`, theme: "dark", timeout: 240 });
  const kept = write("kept.json", { "pwa-check": manifestFile, json: true });
  const before = files();
  const stop = watcher(canary);
  let watched;
  const runs = {};
  try {
    // makersmcp 0.2.9's take_screenshots, on stdin, under strace, for each
    // of the three pages whose frame goes to mailto:, a scheme of the
    // canary's and news:, a browser for each, as a browser hands out the
    // first such address a page goes to by itself and none after it.
    for (const name of ["mail", "scheme", "news"]) runs[name] = await runAsync(["--params", "-"], { input: `${JSON.stringify({ url: `${site}/${name}?q=${canary}`, pages: 1, page: [`/p-${canary}`], sizes: "desktop", hide: [`.h-${canary}`], "no-clean": true, pwa: name === "mail", timeout: 300, out: out(name) })}\n`, env: env(), cwd: dir, command: under(name) });
    runs.once = await runAsync(["--params-once", once], { env: env(once), cwd: dir });
    runs.skill = await runAsync(["--params-once", skillFile], { env: env(skillFile), cwd: project, cli: path.join(SKILL, "scripts", "easyscreenshotkit.js") });
    runs.kept = await runAsync(["--params", kept], { env: env(), cwd: dir });
    // makersmcp 0.2.9's record_demo_video with a steps file beside the
    // address, which it always gives, and no folder, so the demo saves in
    // the folder named from the address's host.
    runs.demo = await runAsync(["--params", "-"], { input: `${JSON.stringify({ command: "demo", url: `http://${canary}.localhost:${port}/?q=${canary}`, steps, background, zoom: 1.5, fps: 24, "no-gif": false, timeout: 600 })}\n`, env: env(), cwd: dir });
  } finally {
    watched = stop();
  }
  for (const name of ["mail", "scheme", "news", "once", "skill", "demo"]) assert.equal(runs[name].status, 0, `${name}: ${runs[name].stderr}`);
  // The check of a manifest file whose screenshot is not there: what to fix.
  assert.equal(runs.kept.status, 1, runs.kept.stderr);
  assert.equal(JSON.parse(runs.kept.stdout).name, `Acme ${canary}`);
  assert.ok(!fs.existsSync(once) && !fs.existsSync(skillFile) && fs.existsSync(kept));
  // No process held it, ffmpeg neither, though the demo's folder is named
  // from the address's host: the watcher saw the kit's processes, the
  // browsers and the demo's ffmpeg. A script that stands in for ffmpeg is
  // given the folder by its whole path.
  const byPath = Boolean(kindOf(findFfmpeg()).script);
  assert.deepEqual(watched.held, []);
  assert.ok(watched.seen.looks > 20 && watched.seen.kits >= 5 && watched.seen.browsers >= 5 && watched.seen.ffmpegs >= 1 && Boolean(watched.seen.tolerated) === byPath, JSON.stringify(watched.seen));
  const demoDir = path.join(dir, `easyscreenshotkit-demo-${canary}.localhost`);
  assert.ok(fs.existsSync(path.join(demoDir, "demo.mp4")), "the demo saved in the folder named from the address's host");
  // No program a node process of the runs started held it, and each
  // started once its --params-once file was gone.
  const started = fs.readFileSync(spawns, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.ok(started.length >= 8, `${started.length} programs started`);
  assert.deepEqual(started.filter((p) => p.argv || p.env || p.there), []);
  assert.ok(started.some((p) => p.program === "ffmpeg"), "the demo started ffmpeg");
  assert.deepEqual(started.filter((p) => p.absolute && !(byPath && p.program === "ffmpeg")), []);
  // The pages' addresses of another kind reached the browser, which tried
  // to hand them on, and the kit's notes name them as not opened; no
  // program of those names ran, the test's own after the stand-ins neither.
  for (const [name, address] of [["mail", `mailto:${canary}@acme.example?subject=${canary}`], ["scheme", `${canary}:x-${canary}`], ["news", `news:${canary}`]]) {
    const notes = JSON.stringify(JSON.parse(fs.readFileSync(path.join(out(name), "manifest.json"), "utf8")));
    assert.ok(notes.includes(`tried to open ${address}, which is not a web address`), `${name}: ${notes.slice(0, 2000)}`);
  }
  assert.equal(fs.existsSync(handled), false, fs.existsSync(handled) ? fs.readFileSync(handled, "utf8") : "");
  if (strace) {
    for (const name of ["mail", "scheme", "news"]) {
      const lines = execLines(fs.readFileSync(traced(name), "utf8"));
      // Each exec of a stand-in failed as a link round a loop: no program
      // started, and none was tried past one, the test's own after it
      // neither.
      const standIns = lines.filter((line) => line.includes("/easyscreenshotkit-handlers/"));
      assert.ok(standIns.length >= 1, `${name}: the browser tried no stand-in`);
      for (const line of standIns) assert.match(line, STAND_IN_EXEC, `${name}: ${line.replaceAll(canary, "<canary>")}`);
      assert.ok(!lines.some((line) => line.includes(`${handlers}/`)), `${name}: a program after the stand-ins was tried`);
      // Each exec with the canary on its command line is a stand-in's.
      for (const line of lines.filter((l) => l.includes(canary))) assert.ok(line.includes("/easyscreenshotkit-handlers/"), `${name}: ${line.replaceAll(canary, "<canary>")}`);
      // mailto: goes to xdg-email with its address, a scheme's name to
      // xdg-settings, which news: asks too.
      if (name === "mail") assert.ok(standIns.some((line) => line.includes("/xdg-email\"") && line.includes(`mailto:${canary}`)), "the browser tried to hand mailto: on");
      if (name === "scheme") assert.ok(standIns.some((line) => line.includes("/xdg-settings\"") && line.includes(`"${canary}"`)), "the browser asked which program opens the canary's scheme");
      if (name === "news") assert.ok(standIns.some((line) => line.includes("/xdg-settings\"") && line.includes('"news"')), "the browser asked which program opens news:");
    }
  }
  // The outputs hold it only where the kit writes what it was given and
  // what the pages hold, as data: its reports, the text of its pictures and
  // the steps; never the video, the GIF or a picture's pixels.
  const reports = new Set(["manifest.json", "SCREENSHOTS.md", "steps.json", "demo.yaml", "manifest-screenshots.json"]);
  const ours = new Set([words, spawns, preload, ...["mail", "scheme", "news"].map(traced), kept, manifestFile, steps, background].map((f) => path.relative(dir, f)));
  const holders = [];
  for (const [at, stamp] of files()) {
    if (before.get(at) === stamp) continue;
    const rel = path.relative(dir, at);
    if (ours.has(rel)) continue;
    const bytes = fs.readFileSync(at);
    if (!bytes.includes(canary)) continue;
    if (reports.has(path.basename(at))) continue;
    // A PNG holds it in its text, the page's title and address, alone.
    if (at.endsWith(".png") && Object.values(pngText(bytes)).some((text) => text.includes(canary))) {
      const pixels = Buffer.from(bytes);
      for (const text of Object.values(pngText(bytes))) {
        const where = pixels.indexOf(Buffer.from(text));
        if (where >= 0) pixels.fill(0, where, where + Buffer.byteLength(text));
      }
      if (!pixels.includes(canary)) continue;
    }
    holders.push(rel);
  }
  assert.deepEqual(holders, []);
  for (const file of ["demo.mp4", "demo.gif"]) assert.ok(!fs.readFileSync(path.join(demoDir, file)).includes(canary), file);
});

// What the strace above sees, in the README's security notes: the browser
// still asks the system to start a stand-in with a page's mailto: address,
// or the name of a scheme of the page's, on its command line, and the
// system refuses at once. A tool that records the arguments of an exec that
// fails sees it there, as strace and execsnoop do, so a machine that runs
// the kit for others must not log a start's arguments for the users the kit
// runs as (D6 of the I2 design). Linux's audit does not see it: it writes
// the arguments only once an exec has worked, and of one that fails the
// program's path alone. Chrome's own stderr then says only "LaunchProcess:
// failed to execvp:" and the stand-in's name.
test("the README says a stand-in is still tried with the page's address on its command line, which a record of a failed exec's arguments would see", () => {
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8").replace(/\s+/g, " ");
  assert.ok(readme.includes("When a page's `mailto:` link, a scheme of its own or `news:` is clicked or framed, the browser still tries the stand-in with that address, or the scheme's name, on its command line; the start fails at once, so no program runs, no process holds it and no other user can see it, but a tool that records the arguments of a start that fails, as strace or an eBPF tracer such as execsnoop does, would see it, so a machine that runs the kit for others must not log a start's arguments for the users the kit runs as."), "README");
});
