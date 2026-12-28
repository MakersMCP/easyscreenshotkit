"use strict";

// A site behind Basic authentication, opened by an address with the user name
// and the password in it: the browser gets the address without the two, and
// the two as the site asks for them (see signin.js and signInFor() in
// chrome.js). What a run gives of such a site, what its pages see, and which
// request holds the two, in a real headless browser (skipped when none is
// installed). What the files and lines of a run say of the two is in
// told.test.js.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { takeShots, checkSite, DEVICES } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { makeDemo } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { findChrome, launch, openTab, closeTab, navigate } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { readSiteIndex, signedFor } = require("../skills/easyscreenshotkit/scripts/lib/pick");
const { withUserOf, saidBy } = require("../skills/easyscreenshotkit/scripts/lib/signedin");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { ffmpeg } = require("./demo-helpers");
const { serve, tempProblem, missingOnCi, reachAt } = require("./helpers");
const { tempDir, withNames, noOpenssl } = require("./shots-helpers");

// On CI a browser or an ffmpeg this machine lacks fails the file here.
missingOnCi();
const noBrowser = (!findChrome() && "no Chrome, Chromium, Edge or Brave installed") || tempProblem();
const noDemo = noBrowser || (!ffmpeg && "no ffmpeg installed");
test.beforeEach(() => setTimeLimit(300_000));

// The user name and the password, as a person types them and as an address
// writes them.
const NAME = "ann";
const PASSWORD = "Zq7kVx'h%b@r";
const USER = "ann:Zq7kVx'h%25b%40r";
const signedAs = (name, password) => `Basic ${Buffer.from(`${name}:${password}`).toString("base64")}`;
const SIGNED = signedAs(NAME, PASSWORD);
const withUser = (address, user = USER) => address.replace("//", `//${user}@`);

const WORDS = "Notes that light the way";
const LOST = "Something went wrong";

// A page of a web app that is empty until its words come: by a relative
// fetch of its own, or by a worker's. It sends its own address back to the
// site as its scripts read it, and says it in its title.
const appPage = (byWorker = false) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Acme</title></head>
  <body style="margin:0"><nav><a href="/team">Team</a></nav><h1></h1><p>What Acme says ${byWorker ? "by a worker" : "of itself"}</p><script>
    const show = (words) => { document.querySelector("h1").textContent = words; };
    document.title = "Acme at " + document.URL + " from " + document.baseURI;
    navigator.sendBeacon("/seen", document.URL + " " + document.baseURI);
    ${byWorker ? `const worker = new Worker("/words.js"); worker.onmessage = (e) => show(e.data); worker.onerror = () => show("${LOST}");` : `fetch("/api/words").then((r) => r.json()).then((d) => show(d.heading), () => show("${LOST}"));`}
  </script></body></html>`;

// That site: its server, its address, and what it was asked for, each as
// { path, signed, bare, agent }, with what its pages sent back in seen.
// answers: answers of its own by path, each (req, res) => {}.
async function appSite(answers = {}) {
  const asked = [];
  const seen = [];
  const { server, origin } = await serve((req, res) => {
    const at = req.url.split("?")[0];
    const { authorization } = req.headers;
    asked.push({ path: at, signed: authorization === SIGNED, bare: !authorization, agent: String(req.headers["user-agent"]) });
    if (at === "/seen") {
      let body = "";
      req.on("data", (data) => (body += data)).on("end", () => {
        seen.push(body);
        res.writeHead(204).end();
      });
      return;
    }
    if (authorization !== SIGNED) return res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Acme"' }).end("Sign in");
    if (answers[at]) return answers[at](req, res);
    const html = (body) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
    if (at === "/") return html(appPage());
    if (at === "/worker") return html(appPage(true));
    if (at === "/words.js") return res.writeHead(200, { "Content-Type": "text/javascript" }).end(`fetch("/api/words").then((r) => r.json()).then((d) => postMessage(d.heading), () => postMessage("${LOST}"));`);
    if (at === "/api/words") return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ heading: WORDS }));
    if (at === "/team") return html('<!doctype html><html lang="en"><title>Team</title><h1>The people of Acme</h1><p>Ann and Bob</p></html>');
    res.writeHead(404).end("not found");
  });
  return { server, origin, asked, seen };
}

function closing(t, dir, ...servers) {
  t.after(() => {
    for (const server of servers) {
      server.close();
      server.closeAllConnections();
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test("a page behind a sign-in whose words come by a relative fetch, its own or a worker's, is taken with them, in every window of the run", { skip: noBrowser, timeout: 240_000 }, async (t) => {
  const site = await appSite();
  const dir = tempDir();
  closing(t, dir, site.server);
  const { manifest } = await takeShots(`${withUser(site.origin)}/`, { dir: path.join(dir, "shots"), pages: 1, extra: ["/worker"], sizes: "desktop,mobile", theme: "both" });
  assert.deepEqual(manifest.pages.map((page) => [page.url, page.heading]), [[`${site.origin}/`, WORDS], [`${site.origin}/worker`, WORDS]]);
  for (const page of manifest.pages) {
    assert.equal(page.title, `Acme at ${page.url} from ${page.url}`);
    // Two sizes in two themes, each in a window of its own.
    assert.equal(page.shots.length, 4, JSON.stringify(page));
    assert.deepEqual(page.notes, []);
  }
  // What the pages' scripts read of their address, in each window.
  assert.ok(site.seen.length >= 8, String(site.seen.length));
  for (const said of site.seen) assert.ok([`${site.origin}/ ${site.origin}/`, `${site.origin}/worker ${site.origin}/worker`].includes(said), said);
  // The browser asked for the first page with neither, and for all the rest,
  // the phone's among it, with both.
  assert.deepEqual(site.asked.filter((one) => one.bare).map((one) => one.path), ["/"]);
  assert.ok(site.asked.every((one) => one.bare || one.signed), JSON.stringify(site.asked));
  assert.ok(site.asked.some((one) => one.path === "/api/words" && one.signed && /Mobile/.test(one.agent)), "the phone's window");
});

// The browser asks the kit about all that is asked of the site (see signin.js).
// Told of its documents alone it waited for the files of an open page that ask
// for a sign-in without end, as nobody answered it.
test("a page open to all whose style sheet, picture and words are behind the sign-in is taken with them", { skip: noBrowser, timeout: 240_000 }, async (t) => {
  const asked = [];
  const behind = {
    "/s.css": ["text/css", "body { margin: 0; background: rgb(20, 90, 200); }"],
    "/i.svg": ["image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="rgb(200,30,40)"/></svg>'],
    "/words.js": ["text/javascript", `fetch("/api/words").then((r) => r.text()).then((words) => { document.querySelector("h1").textContent = words; });`],
    "/api/words": ["text/plain", WORDS],
  };
  const site = await serve((req, res) => {
    asked.push([req.url, req.headers.authorization || ""]);
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end('<!doctype html><html lang="en"><title>Acme</title><link rel="stylesheet" href="/s.css"><h1></h1><img src="/i.svg" width="320" height="200" alt=""><p>What Acme says</p><script src="/words.js"></script></html>');
    if (!behind[req.url]) return res.writeHead(404).end("not found");
    if (req.headers.authorization !== SIGNED) return res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Acme"' }).end("Sign in");
    res.writeHead(200, { "Content-Type": behind[req.url][0] }).end(behind[req.url][1]);
  });
  const dir = tempDir();
  closing(t, dir, site.server);
  const { manifest } = await takeShots(`${withUser(site.origin)}/`, { dir: path.join(dir, "shots"), pages: 1, sizes: "desktop", theme: "light" });
  assert.deepEqual(manifest.pages.map((page) => [page.url, page.heading, page.notes]), [[`${site.origin}/`, WORDS, []]]);
  for (const at of Object.keys(behind)) assert.ok(asked.some(([url, authorization]) => url === at && authorization === SIGNED), at);
});

test("a demo behind a sign-in waits for the words a page fetches, and goes on to the site's other pages with both", { skip: noDemo, timeout: 240_000 }, async (t) => {
  const site = await appSite();
  const dir = tempDir();
  closing(t, dir, site.server);
  const steps = path.join(dir, "steps.yaml");
  fs.writeFileSync(steps, `steps:\n  - visit: /\n  - wait: { for: { text: ${JSON.stringify(WORDS)} }, timeout: 8 }\n  - click: { text: Team }\n  - visit: /worker\n  - wait: { for: { text: ${JSON.stringify(WORDS)} }, timeout: 8 }\n`);
  const { manifest } = await makeDemo(`${withUser(site.origin)}/`, { dir: path.join(dir, "demo"), steps, gif: false });
  assert.deepEqual(manifest.pages.map((page) => page.title), [`Acme at ${site.origin}/ from ${site.origin}/`, "Team", `Acme at ${site.origin}/worker from ${site.origin}/worker`]);
  assert.deepEqual(manifest.notes, []);
  assert.ok(site.asked.every((one) => one.bare || one.signed), JSON.stringify(site.asked));
});

// Another site, on the public internet to the run's rule, that asks for a
// sign-in in the very words of the first: a frame and a picture of a page
// go there, and a page of the first leads there.
test("no other site that asks for a sign-in gets the user name and the password, by a frame, a picture or a redirect, and the run says what it said of such a page", { skip: noBrowser, timeout: 240_000 }, () => withNames({ "staging.example": "93.184.215.14", "other.example": "93.184.215.15" }, async () => {
  const toOther = [];
  const other = await serve((req, res) => {
    toOther.push([req.url, req.headers.authorization]);
    res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Acme"' }).end("Sign in");
  });
  const site = await appSite({
    "/holds": (req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end('<!doctype html><html lang="en"><title>Holds</title><h1>Holds the other</h1><p>Words</p><iframe src="http://other.example/frame"></iframe><img src="http://other.example/picture.png" width="40" height="40" alt=""></html>'),
    "/away": (req, res) => res.writeHead(302, { Location: "http://other.example/page" }).end(),
  });
  const dir = tempDir();
  const stand = reachAt({ "93.184.215.14:80": site.origin.slice(7), "93.184.215.15:80": other.origin.slice(7) });
  try {
    const { manifest } = await takeShots(withUser("http://staging.example/holds"), { dir: path.join(dir, "shots"), pages: 1, extra: ["/away"], sizes: "desktop" });
    assert.deepEqual(manifest.pages.map((page) => page.heading), ["Holds the other"]);
    assert.ok(manifest.notes.includes("http://staging.example/away was asked for but not taken: could not be opened: net::ERR_INVALID_AUTH_CREDENTIALS."), JSON.stringify(manifest.notes));
    assert.deepEqual([...new Set(toOther.map(([at]) => at))].filter((at) => at !== "/favicon.ico").sort(), ["/frame", "/page", "/picture.png"]);
    for (const [at, authorization] of toOther) assert.equal(authorization, undefined, at);
  } finally {
    stand.restore();
    for (const { server } of [site, other]) {
      server.close();
      server.closeAllConnections();
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}));

test("a wrong password ends the run in the browser's words for it, after one request with it", { skip: noBrowser, timeout: 120_000 }, async (t) => {
  const site = await appSite();
  const dir = tempDir();
  closing(t, dir, site.server);
  await assert.rejects(takeShots(`${withUser(site.origin, "ann:wrong")}/`, { dir: path.join(dir, "shots"), pages: 1, sizes: "desktop" }), { message: `Could not open ${site.origin}/: net::ERR_INVALID_AUTH_CREDENTIALS.` });
  assert.deepEqual(site.asked.filter((one) => one.path === "/").map((one) => one.bare), [true, false]);
});

// Each password in a place of the site that asks for a sign-in of its own, so
// the browser sends none it was given before.
test("a user name and a password reach the site as they are meant, whatever letters they have and however an address writes them, and what a page says of them is told without the two", { skip: noBrowser, timeout: 120_000 }, async (t) => {
  const tried = [
    ["ann:100%25", "ann", "100%"],
    ["ann:p%40ss%3Aw%2Fd", "ann", "p@ss:w/d"],
    ["ann:it's%22it%22", "ann", "it's\"it\""],
    ["an%C3%AFs:caf\u00e9%E2%82%AC", "an\u00efs", "caf\u00e9\u20ac"],
    ["ann:%2540", "ann", "%40"],
    ["ann:two%20words", "ann", "two words"],
  ];
  const got = [];
  const { server, origin } = await serve((req, res) => {
    const place = Number(req.url.split("/")[1]);
    const { authorization } = req.headers;
    if (!(place >= 0)) return res.writeHead(404).end();
    if (!authorization) return res.writeHead(401, { "WWW-Authenticate": `Basic realm="Place ${place}", charset="UTF-8"` }).end("Sign in");
    got[place] = Buffer.from(authorization.slice("Basic ".length), "base64").toString("utf8");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><title>Copy ${tried[place][0].replace(/"/g, "&quot;")}@acme.example</title><h1>In</h1>`);
  });
  const dir = tempDir();
  closing(t, dir, server);
  const chrome = await launch({ guard: await guardFor(origin) });
  try {
    for (const [place, [written, name, password]] of tried.entries()) {
      const tab = await openTab(chrome, DEVICES.desktop);
      try {
        assert.deepEqual(await navigate(tab, `${withUser(origin, written)}/${place}/`), { url: `${origin}/${place}/`, status: 200 });
        assert.equal(got[place], `${name}:${password}`, written);
        const { result } = await tab.send("Runtime.evaluate", { expression: "document.title", returnByValue: true });
        assert.equal(result.value, `Copy ${written}@acme.example`);
        assert.equal(saidBy(tab, result.value), "Copy acme.example", written);
      } finally {
        await closeTab(chrome, tab);
      }
    }
  } finally {
    await chrome.close();
  }
});

// Every file under a folder that holds one of the texts, as UTF-8 or UTF-16.
// It follows no link: the browser's profile holds links to the settings of the
// person who runs the tests, their own browser's among them.
function holding(dir, texts) {
  const bytes = texts.flatMap((text) => [Buffer.from(text), Buffer.from(text, "utf16le")]);
  const found = [];
  const look = (folder) => {
    let entries = [];
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      // The browser took the folder away as it was read.
    }
    for (const entry of entries) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) look(file);
      if (!entry.isFile()) continue;
      try {
        const has = fs.readFileSync(file);
        if (bytes.some((one) => has.includes(one))) found.push(path.relative(dir, file));
      } catch {
        // The browser took the file away as it was read.
      }
    }
  };
  look(dir);
  return found;
}

// The browser writes the addresses its tabs opened into its history, in its
// profile in the temp folder, a while after they came (10 s on Chrome 155). So
// the site holds the second page's answer until the first page's address is in
// a file there, and looks then, for the letters the password starts with, which
// no way of writing it escapes, and for what the site gets.
test("while a run goes, no file in the temp folder holds the password, as it is written, escaped or as the site gets it", { skip: noBrowser || (process.platform === "win32" && "a program that runs keeps its files to itself there"), timeout: 240_000 }, async (t) => {
  const dir = tempDir();
  const temp = path.join(dir, "temp");
  fs.mkdirSync(temp);
  let kept = [];
  let told = null;
  const site = await appSite({
    "/marked": (req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end('<!doctype html><html lang="en"><title>Marked</title><h1>Marked</h1><p>Words</p></html>'),
    "/held": async (req, res) => {
      const until = Date.now() + 45_000;
      while (!told && Date.now() < until) {
        await new Promise((done) => setTimeout(done, 250));
        kept = holding(temp, ["/marked"]);
        if (kept.length) told = holding(temp, [PASSWORD.slice(0, 6), SIGNED.slice("Basic ".length)]);
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end('<!doctype html><html lang="en"><title>Held</title><h1>Held</h1><p>Other words</p></html>');
    },
  });
  closing(t, dir, site.server);
  const before = process.env.TMPDIR;
  process.env.TMPDIR = temp;
  try {
    assert.equal(os.tmpdir(), temp);
    await takeShots(`${withUser(site.origin)}/marked`, { dir: path.join(dir, "shots"), pages: 1, extra: ["/held"], sizes: "desktop" });
  } finally {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
  }
  assert.ok(kept.length, "no file of the browser's holds the address of the page it opened");
  assert.deepEqual(told, []);
});

// Every order a visit gives the browser about requests, and the address it is
// told to open.
async function ordersOf(chrome, address) {
  const orders = [];
  const heard = (target) => {
    const send = target.send;
    target.send = function (method, params, ...rest) {
      if (/^Fetch\.(?!continueRequest|failRequest)|^Page\.navigate$/.test(method)) orders.push([method, params]);
      return send.call(this, method, params, ...rest);
    };
    return () => (target.send = send);
  };
  const back = heard(chrome.browser);
  const tab = await openTab(chrome, DEVICES.desktop);
  heard(tab);
  try {
    assert.equal((await navigate(tab, address)).status, 200);
  } finally {
    await closeTab(chrome, tab);
    back();
  }
  return orders;
}

test("a browser is told to ask for a sign-in only once it holds one, for its pages' documents and all that is asked of its site, and then once", { skip: noBrowser, timeout: 120_000 }, async (t) => {
  const site = await appSite();
  const open = await serve((req, res) => res.writeHead(200, { "Content-Type": "text/html" }).end("<title>Open</title><h1>Open to all</h1>"));
  const dir = tempDir();
  closing(t, dir, site.server, open.server);
  const patterns = ["Request", "Response"].map((requestStage) => ({ urlPattern: "*", resourceType: "Document", requestStage }));
  const chrome = await launch({ guard: await guardFor(open.origin) });
  try {
    assert.deepEqual(await ordersOf(chrome, `${open.origin}/`), [["Fetch.enable", { patterns }], ["Page.navigate", { url: `${open.origin}/` }]]);
    assert.deepEqual(await ordersOf(chrome, `${open.origin}/x`), [["Page.navigate", { url: `${open.origin}/x` }]]);
    chrome.guard = await guardFor(site.origin);
    const [asks, opened, answer, ...more] = await ordersOf(chrome, `${withUser(site.origin)}/team`);
    const all = ["http", "https"].map((scheme) => ({ urlPattern: `${site.origin.replace("http", scheme)}/*`, requestStage: "Request" }));
    assert.deepEqual([asks, opened], [["Fetch.enable", { patterns: [...patterns, ...all], handleAuthRequests: true }], ["Page.navigate", { url: `${site.origin}/team` }]]);
    assert.deepEqual([answer[0], answer[1].authChallengeResponse], ["Fetch.continueWithAuth", { response: "ProvideCredentials", username: NAME, password: PASSWORD }]);
    assert.deepEqual(more, []);
    assert.deepEqual(await ordersOf(chrome, `${site.origin}/worker`), [["Page.navigate", { url: `${site.origin}/worker` }]]);
  } finally {
    await chrome.close();
  }
});

// A certificate of the test's own, which a browser told to take any takes.
function certificate(dir, name) {
  const [key, cert] = [path.join(dir, "key.pem"), path.join(dir, "cert.pem")];
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=staging.example", "-addext", `subjectAltName=${name}`], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

const listening = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`127.0.0.1:${server.address().port}`)));

// The browser asks for an http address on port 80 of a public host over https
// first, by itself, and takes a user name and a password in it along. The site
// at https asks for them there, as another site to the browser.
test("an http address the browser itself takes to https, or the site's server does, is opened there with both", { skip: noBrowser || noOpenssl, timeout: 120_000 }, () => withNames({ "staging.example": "93.184.215.14" }, async () => {
  const dir = tempDir();
  const asked = [];
  const handler = (scheme) => (req, res) => {
    asked.push([scheme, req.url, req.headers.authorization === SIGNED]);
    if (req.url === "/up") return res.writeHead(301, { Location: "https://staging.example/" }).end();
    if (req.headers.authorization !== SIGNED) return res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Acme"' }).end("Sign in");
    res.writeHead(200, { "Content-Type": "text/html" }).end("<title>In</title><h1>In</h1>");
  };
  const secure = https.createServer(certificate(dir, "IP:93.184.215.14,DNS:staging.example"), handler("https"));
  const plain = http.createServer(handler("http"));
  const stand = reachAt({ "93.184.215.14:443": await listening(secure), "93.184.215.14:80": await listening(plain) });
  try {
    for (const [given, landed] of [["http://93.184.215.14/", "https://93.184.215.14/"], ["http://staging.example/up", "https://staging.example/"]]) {
      const chrome = await launch({ args: ["--ignore-certificate-errors"], guard: await guardFor(given) });
      try {
        const tab = await openTab(chrome, DEVICES.desktop);
        assert.deepEqual(await navigate(tab, withUser(given)), { url: landed, status: 200 });
        await closeTab(chrome, tab);
      } finally {
        await chrome.close();
      }
    }
    assert.ok(asked.every(([scheme, at, signed]) => scheme === "https" || (at === "/up" && !signed)), JSON.stringify(asked));
  } finally {
    stand.restore();
    for (const server of [secure, plain]) {
      server.close();
      server.closeAllConnections();
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}));

// Every connection is ended in its handshake until the kit asks for the page
// a second time.
test("a page asked for once more, as its connection was closed under it, is signed in to as well", { skip: noBrowser || noOpenssl, timeout: 120_000 }, async (t) => {
  const dir = tempDir();
  const site = await appSite();
  const secure = https.createServer(certificate(dir, "IP:127.0.0.1"), (req, res) => site.server.emit("request", req, res));
  const to = await listening(secure);
  let opened = 0;
  let ended = 0;
  const front = net.createServer((socket) => {
    socket.on("error", () => {});
    if (opened < 2) {
      ended++;
      return void socket.end();
    }
    const on = net.connect(Number(to.split(":")[1]), "127.0.0.1", () => socket.pipe(on).pipe(socket));
    on.on("error", () => socket.destroy());
    socket.on("close", () => on.destroy());
  });
  const origin = `https://${await listening(front)}`;
  t.after(() => front.close());
  closing(t, dir, site.server, secure);
  const chrome = await launch({ args: ["--ignore-certificate-errors"], guard: await guardFor(origin) });
  try {
    const tab = await openTab(chrome, DEVICES.desktop);
    const send = tab.send;
    tab.send = function (method, ...rest) {
      if (method === "Page.navigate") opened++;
      return send.call(this, method, ...rest);
    };
    assert.deepEqual(await navigate(tab, `${withUser(origin)}/team`), { url: `${origin}/team`, status: 200 });
    assert.equal(opened, 2);
    assert.ok(ended, "no connection was closed");
    await closeTab(chrome, tab);
  } finally {
    await chrome.close();
  }
});

// The kit reads a site's own manifest itself, at the address its page tells,
// which has neither.
test("the manifest a page behind a sign-in links is read with both, at https too where the browser went there from the address given, and named without them", async (t) => {
  const site = await appSite({ "/site.webmanifest": (req, res) => res.writeHead(200, { "Content-Type": "application/manifest+json" }).end('{"name":"Acme"}') });
  const dir = tempDir();
  closing(t, dir, site.server);
  const manifest = `${site.origin}/site.webmanifest`;
  const read = await checkSite(manifest, `${site.origin}/`, 0, await guardFor(site.origin), [`${withUser(site.origin)}/`]);
  assert.equal(read.site.manifest, manifest);
  assert.equal(read.note, `The site's manifest, ${manifest}, lists no screenshots yet.`);
  for (const [url, others, opened] of [
    ["https://acme.example/b", ["http://ann:pw@acme.example/"], "https://ann:pw@acme.example/b"],
    ["https://acme.example:8080/b", ["http://ann:pw@acme.example:8080/"], "https://ann:pw@acme.example:8080/b"],
    ["http://acme.example/b", ["https://ann:pw@acme.example/"], "http://acme.example/b"],
    ["https://acme.example:8443/b", ["http://ann:pw@acme.example/"], "https://acme.example:8443/b"],
    // A page shown that tells neither does not hide those of the address given.
    ["https://acme.example/b", ["https://acme.example/a", "https://ann:pw@acme.example/"], "https://ann:pw@acme.example/b"],
  ]) assert.equal(withUserOf(new URL(url), ...others).href, opened, url);
});

// robots.txt and the sitemaps are read by the kit itself (see readSiteIndex()
// in pick.js). Read without the two, both answered 401 on a site that is
// wholly behind the sign-in: a page robots.txt disallows was taken, and one
// that only the sitemap names was never found.
const map = (...urls) => (req, res) => res.writeHead(200, { "Content-Type": "application/xml" }).end(`<urlset>${urls.map((url) => `<url><loc>${url(req)}</loc></url>`).join("")}</urlset>`);
const here = (at) => (req) => `http://${req.headers.host}${at}`;
const hello = (name, links = '<a href="/">Home</a>') => (req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><title>${name}</title><h1>${name}</h1><p>What ${name} says</p>${links}</html>`);

test("robots.txt and the sitemaps of a site behind a sign-in are read with both, where the answer stays on its scheme, host and port, and no other origin gets them, by a redirect or by a sitemap named there", async (t) => {
  const got = [];
  const other = await serve((req, res) => {
    got.push([req.url, req.headers.authorization]);
    res.writeHead(200, { "Content-Type": "application/xml" }).end("<urlset></urlset>");
  });
  const elsewhere = (at) => `${other.origin}${at}`;
  const site = await appSite({
    "/robots.txt": (req, res) => res.writeHead(301, { Location: here("/robots/all.txt")(req) }).end(),
    "/robots/all.txt": (req, res) => res.end(`User-agent: *\nDisallow: /secret\nSitemap: ${here("/index.xml")(req)}\nSitemap: ${elsewhere("/named.xml")}\n`),
    "/index.xml": (req, res) => res.end(`<sitemapindex><sitemap><loc>${here("/page-map.xml")(req)}</loc></sitemap><sitemap><loc>${here("/away.xml")(req)}</loc></sitemap><sitemap><loc>${elsewhere("/listed.xml")}</loc></sitemap></sitemapindex>`),
    "/page-map.xml": map(here("/pricing"), here("/secret")),
    "/away.xml": (req, res) => res.writeHead(302, { Location: elsewhere("/led.xml") }).end(),
  });
  const dir = tempDir();
  closing(t, dir, site.server, other.server);
  // The run's rule opens both servers here, as it opens any two sites of the
  // public internet.
  const guard = { refuses: async () => "", lookupFor: () => undefined };
  const read = (given) => readSiteIndex(site.origin, { guard, given, sitemapFiles: 6 });
  const index = await read(`${withUser(site.origin)}/`);
  assert.deepEqual(index.robots.rules.map((rule) => rule.path), ["/secret"]);
  assert.deepEqual(index.urls, [`${site.origin}/pricing`, `${site.origin}/secret`]);
  assert.deepEqual(got.map(([at]) => at).sort(), ["/led.xml", "/listed.xml", "/named.xml"]);
  for (const [at, authorization] of got) assert.equal(authorization, undefined, at);
  assert.ok(site.asked.every((one) => one.signed), JSON.stringify(site.asked));
  // With none given, or those of another scheme, host or port, none go.
  for (const given of ["", `${site.origin}/`, `${withUser(other.origin)}/`, `${withUser(site.origin.replace("http:", "https:"))}/`]) {
    site.asked.length = 0;
    assert.deepEqual((await read(given)).urls, [], given);
    assert.ok(site.asked.length && site.asked.every((one) => one.bare), given);
  }
});

// An http address can end at https on the same host, and the browser takes the
// two along there (see openAs() in signin.js).
test("the two of an http address go to that host at https as well, on the port it names or on 443, and those of an https one to no http address", () => {
  const sent = (given, ...urls) => urls.map((url) => signedFor(given)(new URL(url)).authorization);
  const two = `Basic ${Buffer.from("ann:p@ss").toString("base64")}`;
  assert.deepEqual(sent("http://ann:p%40ss@acme.example/", "http://acme.example/robots.txt", "https://acme.example/robots.txt", "https://acme.example:8443/", "http://acme.example:8080/", "https://www.acme.example/"), [two, two, undefined, undefined, undefined]);
  assert.deepEqual(sent("http://ann:p%40ss@acme.example:8080/", "http://acme.example:8080/", "https://acme.example:8080/", "https://acme.example/"), [two, two, undefined]);
  assert.deepEqual(sent("https://ann:p%40ss@acme.example/", "https://acme.example/", "http://acme.example/"), [two, undefined]);
  assert.deepEqual(sent("https://acme.example/", "https://acme.example/"), [undefined]);
});

test("a site behind a sign-in has the pages of its sitemap taken, and a page robots.txt disallows left out, by a run and by a demo's tour", { skip: noDemo, timeout: 280_000 }, async (t) => {
  const site = await appSite({
    "/": hello("Home", '<a href="/secret">Secret</a>'),
    "/secret": hello("Secret"),
    "/pricing": hello("Pricing"),
    "/robots.txt": (req, res) => res.end("User-agent: *\nDisallow: /secret\n"),
    "/sitemap.xml": map(here("/pricing"), here("/secret")),
  });
  const dir = tempDir();
  closing(t, dir, site.server);
  const { manifest } = await takeShots(`${withUser(site.origin)}/`, { dir: path.join(dir, "shots"), pages: 3, sizes: "desktop" });
  assert.deepEqual(manifest.pages.map((page) => page.title), ["Home", "Pricing"]);
  assert.deepEqual(manifest.skipped.map((skip) => skip.url), [`${site.origin}/secret`]);
  const demo = await makeDemo(`${withUser(site.origin)}/`, { dir: path.join(dir, "demo"), pages: 3, gif: false });
  assert.deepEqual(demo.manifest.pages.map((page) => page.title), ["Home", "Pricing"]);
  assert.ok(!site.asked.some((one) => one.path === "/secret"), "asked for a page robots.txt disallows");
});
