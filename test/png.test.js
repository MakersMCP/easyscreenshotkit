"use strict";

// Joining screens into one image and the text written into it, without a
// browser.

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { joinScreens, tagPng, pngText, pngSize, pngFileIsWhole } = require("../skills/easyscreenshotkit/scripts/lib/png");
const { screenTops, capturePage } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { CRASHED } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { setTimeLimit } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { readPng, pngOf } = require("./helpers");

// A page 100 px tall whose every row has its own color, captured as
// overlapping screens written with a different filter on every row; each
// screen's first row uses another of the five filters.
const PAGE_COLOR = (x, y) => [(y * 7) % 256, (x * 13 + y) % 256, (1000 - y * 3) % 256];

test("screens join row for row, whatever filter each row was written with", async () => {
  const width = 24;
  const tops = [0, 20, 40, 55, 70];
  const shots = tops.map((top, i) => ({ top, png: pngOf(width, 30, (x, y) => PAGE_COLOR(x, top + y), (y) => (y + i) % 5) }));
  const joined = await joinScreens(shots, width, 100);
  assert.equal(joined.height, 100);
  const png = readPng(joined.png);
  assert.equal(png.width, width);
  assert.equal(png.height, 100);
  for (let y = 0; y < 100; y++) {
    for (const x of [0, 5, 23]) assert.deepEqual(png.pixel(x, y), PAGE_COLOR(x, y), `row ${y}, column ${x}`);
  }
});

test("screens at 2x join at the right rows", async () => {
  const shots = [0, 30].map((top) => ({ top, png: pngOf(20, 60, (x, y) => PAGE_COLOR(x, top * 2 + y), () => 4) }));
  const joined = await joinScreens(shots, 10, 60);
  const png = readPng(joined.png);
  assert.equal(png.height, 120);
  assert.equal(joined.height, 60);
  for (let y = 0; y < 120; y++) assert.deepEqual(png.pixel(3, y), PAGE_COLOR(3, y));
});

test("a screen that came back as RGBA joins the RGB ones, its see-through pixels on white", async () => {
  const rgb = (top) => pngOf(10, 20, (x, y) => PAGE_COLOR(x, top + y), (y) => y % 5);
  // The first screen as RGBA: the top-left pixel half see-through black.
  const rgba = (() => {
    const png = pngOf(10, 20, (x, y) => PAGE_COLOR(x, y), () => 0);
    const { width, height } = { width: 10, height: 20 };
    const raw = Buffer.alloc(height * (1 + width * 4));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [r, g, b] = x === 0 && y === 0 ? [0, 0, 0] : PAGE_COLOR(x, y);
        raw.set([r, g, b, x === 0 && y === 0 ? 128 : 255], y * (1 + width * 4) + 1 + x * 4);
      }
    }
    const zlib = require("node:zlib");
    const { pngChunk } = require("../skills/easyscreenshotkit/scripts/lib/png");
    const header = Buffer.from(png.subarray(16, 29));
    header[9] = 6;
    return Buffer.concat([png.subarray(0, 8), pngChunk("IHDR", header), pngChunk("IDAT", zlib.deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
  })();
  const joined = await joinScreens([{ top: 0, png: rgba }, { top: 20, png: rgb(20) }], 10, 40);
  const png = readPng(joined.png);
  assert.equal(png.height, 40);
  assert.deepEqual(png.pixel(0, 0), [127, 127, 127]);
  for (let y = 1; y < 40; y++) assert.deepEqual(png.pixel(4, y), PAGE_COLOR(4, y), `row ${y}`);
});

// A long page took seconds to join in one go, in which a stop was not handled.
test("joining screens leaves the event loop free for a stop that comes meanwhile", async () => {
  const noise = (x, y) => [(x * x + y * 31) % 256, (y * y + x * 17) % 256, (x * y) % 256];
  const shots = [0, 200, 400, 600].map((top) => ({ top, png: pngOf(400, 200, (x, y) => noise(x, top + y), (y) => (y + top) % 5) }));
  let turns = 0;
  const timer = setInterval(() => turns++, 0);
  const joined = await joinScreens(shots, 400, 800);
  clearInterval(timer);
  assert.equal(readPng(joined.png).height, 800);
  assert.ok(turns >= 3, `${turns} turns of the event loop`);
});

// A tab that stops answering partway down a whole page: one too busy keeps
// the screens taken so far and says it was cut, one that crashed is no page
// cut short, as it would be saved as one. So is one whose page crashed as
// a screenshot was under way, as Chrome 157 tells it: the screenshot
// answered "Unable to capture screenshot", and the page's crash said a
// moment after (Inspector.targetCrashed, which openTab() hears and fails
// the tab with), where Chrome 155 says that first; the page was kept as
// one cut short. A screenshot that fails so with no crash is the browser's
// own failure, named in its words, and a page is cut there. The tab makes
// the kit's own world, 7, for the page's scripts (see OWN_WORLD in
// chrome.js), and fails a script sent to the page's own.
test("a whole page whose tab crashed partway is lost, and one too busy to answer is cut", { timeout: 30_000 }, async () => {
  // unable: the screenshot answered "Unable to capture screenshot", by its
  // number, or none.
  const tab = (dead, unable = 0) => {
    let shots = 0;
    const stand = {
      crashed: false,
      closed: () => (unable ? stand.crashed : dead && shots >= 1),
      async send(method, params = {}) {
        if (method === "Page.getLayoutMetrics") return { cssLayoutViewport: { clientWidth: 10, clientHeight: 20 }, cssVisualViewport: { pageY: 0, clientWidth: 10, clientHeight: 20 }, cssContentSize: { height: 50 } };
        if (method === "Page.createIsolatedWorld") return { executionContextId: 7 };
        if (method === "Runtime.evaluate" && params.contextId !== 7) throw new Error(`a script sent to the page's own world: ${String(params.expression).slice(0, 60)}`);
        if (method === "Page.captureScreenshot") {
          if (++shots === unable) {
            if (dead) setTimeout(() => (stand.crashed = true), 150);
            throw Object.assign(new Error("Unable to capture screenshot"), { answered: true });
          }
          if (shots > 1 && !unable) throw new Error("Page.captureScreenshot timed out");
          return { data: pngOf(10, 20, (x, y) => PAGE_COLOR(x, y)).toString("base64") };
        }
        return { result: { value: 0 } };
      },
    };
    return stand;
  };
  const busy = await capturePage(tab(false));
  assert.equal(busy.truncated, true);
  assert.equal(readPng(busy.png).height, 20);
  assert.deepEqual(busy.cut, { why: "failed", words: "Page.captureScreenshot timed out" });
  await assert.rejects(capturePage(tab(true)), /timed out/);
  await assert.rejects(capturePage(tab(true, 2)), { message: CRASHED });
  const failed = await capturePage(tab(false, 2));
  assert.equal(failed.truncated, true);
  assert.equal(readPng(failed.png).height, 20);
  assert.deepEqual(failed.cut, { why: "failed", words: "Unable to capture screenshot" });
  await assert.rejects(capturePage(tab(false, 1)), { message: "Unable to capture screenshot" });
});

// A whole page that was cut says why it stops where it does, for its note
// (see captureNote() in shots.js): a later screen that failed, in that
// failure's words (above); the run's time, which leaves no room for its
// later screens once less than 25 s are left; or the limit, past which the
// page goes on. One taken whole says nothing of it. A whole page cut for
// time or at the limit was told only as cut, and a run's notes could not
// say that a longer --timeout would have taken it whole.
test("a whole page that was cut says why: the run's time or the limit", { timeout: 30_000 }, async () => {
  const tab = (height) => {
    let y = 0;
    return {
      closed: () => false,
      async send(method, params = {}) {
        if (method === "Page.getLayoutMetrics") return { cssLayoutViewport: { clientWidth: 10, clientHeight: 20 }, cssVisualViewport: { pageY: y, clientWidth: 10, clientHeight: 20 }, cssContentSize: { height } };
        if (method === "Page.createIsolatedWorld") return { executionContextId: 7 };
        if (method === "Runtime.evaluate" && params.contextId !== 7) throw new Error(`a script sent to the page's own world: ${String(params.expression).slice(0, 60)}`);
        if (method === "Page.captureScreenshot") return { data: pngOf(10, 20, (x, row) => PAGE_COLOR(x, y + row)).toString("base64") };
        const scroll = method === "Runtime.evaluate" && /window\.scrollTo\(\{ top: (\d+)/.exec(params.expression);
        if (scroll) y = Number(scroll[1]);
        return { result: { value: 0 } };
      },
    };
  };
  const whole = await capturePage(tab(50));
  assert.deepEqual([whole.truncated, whole.cut, readPng(whole.png).height], [false, null, 50]);
  const limit = await capturePage(tab(50), { maxHeight: 30 });
  assert.deepEqual([limit.truncated, limit.cut, readPng(limit.png).height], [true, { why: "limit" }, 30]);
  setTimeLimit(20_000);
  try {
    const time = await capturePage(tab(50));
    assert.deepEqual([time.truncated, time.cut, readPng(time.png).height], [true, { why: "time" }, 20]);
    // Cut for time where the page also goes on past the limit: time is why
    // it stops where it does.
    const both = await capturePage(tab(50), { maxHeight: 30 });
    assert.deepEqual([both.truncated, both.cut, readPng(both.png).height], [true, { why: "time" }, 20]);
  } finally {
    setTimeLimit(120_000);
  }
  // A later screen whose call got no answer in its time, as call() in
  // chrome.js fails one: timedOut, and cut where the run's time made that
  // time shorter than the call asked for. Cut so, the run's time is why the
  // page stops there, which was told as the browser's failure, in its words,
  // with no word of time. A call that had its whole time is the browser's.
  const late = (cut) => {
    const stand = tab(50);
    const send = stand.send;
    let shots = 0;
    stand.send = async (method, params = {}) => {
      if (method === "Page.captureScreenshot" && ++shots === 2) throw Object.assign(new Error("Page.captureScreenshot timed out"), { timedOut: true, cut });
      return send.call(stand, method, params);
    };
    return stand;
  };
  const cutCall = await capturePage(late(true));
  assert.deepEqual([cutCall.truncated, cutCall.cut, readPng(cutCall.png).height], [true, { why: "time" }, 20]);
  const slowCall = await capturePage(late(false));
  assert.deepEqual([slowCall.truncated, slowCall.cut, readPng(slowCall.png).height], [true, { why: "failed", words: "Page.captureScreenshot timed out" }, 20]);
});

// A whole page whose first screen's scripts met a world of the kit's that
// had gone with its document ("Cannot find context with specified id"), or
// reached another world, is taken whole: the kit asks for its world anew and
// sends the script again (see evaluateOwn() in chrome.js). A page that went
// back and forth between two sites ended 4 of 26 runs with those words, as
// its first screen's scroll or setting aside met them. The tab answers the
// first screen's scroll so twice, and its first setting aside from another
// world (the tab's mark for elsewhere) once.
test("a whole page whose first screen's scripts met a world that had gone, or another world, is taken whole", { timeout: 30_000 }, async () => {
  let gone = 2;
  let elsewhere = 1;
  let y = 0;
  const sent = [];
  const stand = {
    closed: () => false,
    async send(method, params = {}) {
      sent.push(method);
      if (method === "Page.getLayoutMetrics") return { cssLayoutViewport: { clientWidth: 10, clientHeight: 20 }, cssVisualViewport: { pageY: y, clientWidth: 10, clientHeight: 20 }, cssContentSize: { height: 50 } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 7 };
      if (method === "Page.addScriptToEvaluateOnNewDocument") return { identifier: "2" };
      if (method === "Page.removeScriptToEvaluateOnNewDocument") return {};
      if (method === "Page.captureScreenshot") return { data: pngOf(10, 20, (x, y) => PAGE_COLOR(x, y)).toString("base64") };
      if (method === "Runtime.evaluate") {
        if (/window\.scrollTo\(\{ top: 0, left: 0/.test(params.expression) && gone > 0 && gone--) throw new Error("Cannot find context with specified id");
        if (/fixedToo/.test(params.expression) && elsewhere > 0 && elsewhere--) return { result: { type: "string", value: `${stand.ownKey} elsewhere` } };
        const scroll = /window\.scrollTo\(\{ top: (\d+)/.exec(params.expression);
        if (scroll) y = Number(scroll[1]);
      }
      return { result: { value: 0 } };
    },
  };
  const whole = await capturePage(stand);
  assert.equal(whole.truncated, false);
  assert.equal(readPng(whole.png).height, 50);
  assert.deepEqual([gone, elsewhere], [0, 0]);
  assert.equal(sent.filter((method) => method === "Page.addScriptToEvaluateOnNewDocument").length, 1);
});

test("a PNG file is whole only when it starts and ends as a PNG does", () => {
  const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-png-"));
  try {
    const file = path.join(dir, "a.png");
    const png = pngOf(10, 10, (x, y) => PAGE_COLOR(x, y));
    fs.writeFileSync(file, png);
    assert.equal(pngFileIsWhole(file), true);
    fs.writeFileSync(file, tagPng(png, { Title: "A page" }));
    assert.equal(pngFileIsWhole(file), true);
    for (const data of [Buffer.alloc(0), png.subarray(0, 20), png.subarray(0, png.length - 1), png.subarray(1), Buffer.concat([png, Buffer.from([0])])]) {
      fs.writeFileSync(file, data);
      assert.equal(pngFileIsWhole(file), false, `${data.length} bytes`);
    }
    assert.equal(pngFileIsWhole(path.join(dir, "no-such.png")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("screen tops: the first screen whole, then three quarters of each, the last one at the page's end", () => {
  assert.deepEqual(screenTops(900, 900), [0]);
  assert.deepEqual(screenTops(2000, 900), [0, 900, 1100]);
  assert.deepEqual(screenTops(4000, 900), [0, 900, 1575, 2250, 2925, 3100]);
  for (const [height, viewport] of [[5000, 640], [1234, 900], [30, 40]]) {
    const tops = screenTops(height, viewport);
    assert.equal(tops[0], 0);
    assert.ok(tops.at(-1) + viewport >= height, "reaches the end");
    for (let i = 1; i < tops.length; i++) assert.ok(tops[i] <= tops[i - 1] + viewport, "no gap");
  }
});

test("the source, the time and the tool go into the PNG as UTF-8 text, and the image stays readable", () => {
  const png = pngOf(8, 8, () => [10, 20, 30]);
  const tagged = tagPng(png, { Title: "Fiyatlar – Acme Şirketi", Source: "https://acme.com/fiyatlar", Empty: "" });
  assert.deepEqual(pngText(tagged), { Title: "Fiyatlar – Acme Şirketi", Source: "https://acme.com/fiyatlar" });
  assert.deepEqual(pngSize(tagged), { width: 8, height: 8 });
  assert.deepEqual(readPng(tagged).pixel(4, 4), [10, 20, 30]);
  assert.equal(pngSize(Buffer.from("not a png")), null);
  assert.equal(tagPng(Buffer.from("not a png"), { A: "b" }).toString(), "not a png");
});
