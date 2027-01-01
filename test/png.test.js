"use strict";

// Joining screens into one image and the text written into it, without a
// browser.

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { joinScreens, sharedRows, joinRow, stillRows, gapIn, oneColor, edgesIn, changedIn, tagPng, pngText, pngSize, pngFileIsWhole } = require("../skills/easyscreenshotkit/scripts/lib/png");
const { capturePage } = require("../skills/easyscreenshotkit/scripts/lib/page");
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
// Where a whole page's call scrolls the page to (see SCROLL_TO in page.js).
const SCROLLED = /\}\)\((\d+), (?:true|false)\)/;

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
        const scroll = method === "Runtime.evaluate" && SCROLLED.exec(params.expression);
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
        if ((SCROLLED.exec(params.expression) || [])[1] === "0" && gone > 0 && gone--) throw new Error("Cannot find context with specified id");
        if (/placeOf/.test(params.expression) && elsewhere > 0 && elsewhere--) return { result: { type: "string", value: `${stand.ownKey} elsewhere` } };
        const scroll = SCROLLED.exec(params.expression);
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

// A tab that shows a page of a height on a screen of 40x200: what it draws at a
// column and a row of the page, as the nth screenshot is taken.
const ROW_COLOR = (x, y) => [(y * 7) % 256, (x * 13 + y) % 256, (y * 3) % 256];
// turn: how far past its last picture it can be scrolled.
function pageOf(height, draw, { turn = Infinity } = {}) {
  let y = 0;
  const tops = [];
  return {
    tops,
    closed: () => false,
    async send(method, params = {}) {
      if (method === "Page.getLayoutMetrics") return { cssLayoutViewport: { clientWidth: 40, clientHeight: 200 }, cssVisualViewport: { pageY: y, clientWidth: 40, clientHeight: 200 }, cssContentSize: { height } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 7 };
      if (method === "Page.captureScreenshot") {
        const n = tops.push(y);
        return { data: pngOf(40, Math.min(200, height - y), (x, row) => draw(x, y + row, n)).toString("base64") };
      }
      const scroll = method === "Runtime.evaluate" && SCROLLED.exec(params.expression);
      if (scroll) y = Math.min(Number(scroll[1]), (tops.at(-1) || 0) + turn);
      return { result: { value: 0 } };
    },
  };
}

test("a whole page is taken from screens that overlap, the last one at the page's end, and is the page row for row", { timeout: 30_000 }, async () => {
  for (const [height, tops] of [[200, [0]], [230, [0, 30]], [800, [0, 193, 343, 493, 600]]]) {
    const tab = pageOf(height, ROW_COLOR);
    const whole = await capturePage(tab);
    assert.deepEqual([tab.tops, whole.height], [tops, height]);
    const png = readPng(whole.png);
    for (let y = 0; y < height; y++) assert.deepEqual(png.pixel(7, y), ROW_COLOR(7, y), `row ${y} of ${height}`);
  }
});

// Where a demo, a video or a canvas lay across the row two screens were joined
// at, its upper part was of one moment and its lower part of another.
test("what moves between two screens is whole in the page, from one of them, wherever it lies", { timeout: 60_000 }, async () => {
  for (const [what, top, bottom] of [["across the first screen's end", 150, 260], ["across a later join", 300, 420], ["across the last one", 560, 640]]) {
    const moves = (x, y) => x >= 5 && x < 30 && y >= top && y < bottom;
    const tab = pageOf(800, (x, y, n) => (moves(x, y) ? [n * 20, 200, n * 9] : ROW_COLOR(x, y)));
    const whole = await capturePage(tab);
    const png = readPng(whole.png);
    assert.equal(png.height, 800);
    const seen = new Set();
    for (let y = 0; y < 800; y++) {
      if (moves(10, y)) seen.add(png.pixel(10, y).join());
      else assert.deepEqual(png.pixel(10, y), ROW_COLOR(10, y), `${what}, row ${y}`);
      assert.deepEqual(png.pixel(35, y), ROW_COLOR(35, y), `${what}, row ${y} beside it`);
    }
    assert.equal(seen.size, 1, `${what}: ${[...seen].join(" and ")}, from ${tab.tops}`);
  }
  // One too tall for a screen is joined as any page is, and no page is asked
  // for more screens without end.
  const tall = pageOf(1400, (x, y, n) => (y >= 100 && y < 1300 ? [n * 20, 200, n * 9] : ROW_COLOR(x, y)));
  assert.equal(readPng((await capturePage(tall)).png).height, 1400);
  assert.ok(tall.tops.length <= 16, `${tall.tops}`);
});

test("a page that goes on by little at each turn is cut, and says so, and one with no time for a look higher up is joined as it comes", { timeout: 90_000 }, async () => {
  for (const [turn, words, most] of [[20, "the page scrolls no further", 2], [31, "the page scrolls only a little at a time", 24]]) {
    const tab = pageOf(1000, ROW_COLOR, { turn });
    const whole = await capturePage(tab);
    assert.deepEqual([whole.cut, tab.tops.length], [{ why: "failed", words }, most], `${turn}`);
    const png = readPng(whole.png);
    for (let y = 0; y < png.height; y++) assert.deepEqual(png.pixel(7, y), ROW_COLOR(7, y), `${turn}: row ${y}`);
  }
  setTimeLimit(32_000);
  const tab = pageOf(800, (x, y, n) => (x >= 5 && x < 30 && y >= 150 && y < 260 ? [n * 20, 200, n * 9] : ROW_COLOR(x, y)));
  assert.deepEqual([(await capturePage(tab)).cut, tab.tops], [null, [0, 193, 343, 493, 600]]);
  setTimeLimit(300_000);
});

// A row as a letter: . the same in both screens, _ the same and one color, x moved.
test("the row two screens are joined at is the nearest one nothing that moved lies across", () => {
  const rows = (text) => ({ differs: Uint8Array.from(text, (c) => Number(c === "x")), blank: Uint8Array.from(text, (c) => Number(c === "_")) });
  for (const [text, want, more, at] of [
    ["..........", 5, {}, 5],
    ["....xxxxxx", 7, {}, 4],
    ["xxxxxx....", 2, {}, 6],
    ["xxx....xxx", 5, {}, -1],
    ["xxx____xxx", 8, {}, 5],
    ["xx.xx...xx", 6, {}, -1],
    ["..xxxx....", 3, {}, 2],
    [".xxxxxx...", 1, { least: 2 }, 7],
    ["__xxxxxxx_", 1, { least: 1, drawn: 1 }, 9],
    ["__.xxxxxxx", 6, { least: 1, drawn: 1 }, 3],
    ["xxxxxxxxxx", 5, {}, -1],
    // A frame pinned round the screen: its upper side in one, its lower in the other.
    ["xx......xx", 5, { edge: 2 }, 5],
    ["xx......xx", 9, { edge: 2 }, 8],
    ["xxx.....xx", 5, { edge: 2 }, -1],
    ["xx.....xxx", 5, { edge: 2 }, -1],
    ["xx..x...xx", 5, { edge: 2 }, -1],
  ]) {
    assert.equal(joinRow(rows(text), want, { least: 1, ...more }), at, `${text}, ${want} wanted`);
  }
});

test("where a ground's own change alone tells two screens apart they go over into one another above or below what moved, never across it", () => {
  for (const [text, want, found] of [
    ["........", 3, { from: 3, over: 4 }],
    ["........", 7, { from: 4, over: 4 }],
    ["..xx....", 1, { from: 0, over: 2 }],
    ["..xx....", 6, { from: 4, over: 4 }],
    ["..x..x...", 4, { from: 6, over: 3 }],
    [".x....x.", 3, null],
    ["xxxx", 1, null],
  ]) {
    assert.deepEqual(stillRows(Uint8Array.from(text, (c) => Number(c === "x")), want, { least: 2, most: 4 }), found, `${text}, ${want} wanted`);
  }
});

test("the rows two screens both have are compared pixel by pixel, a few of them and small steps let go", async () => {
  const at = (top, draw) => ({ top, png: pngOf(600, 20, (x, y) => draw(x, top + y)) });
  const plain = (x, y) => (y === 14 ? [90, 90, 90] : [(x * 7) % 256, y, 0]);
  const above = at(0, plain);
  const below = at(10, (x, y) => (y === 12 && x < 300 ? [255, 255, 255] : y === 16 && x === 5 ? [255, 0, 255] : y === 17 ? plain(x, y).map((c) => Math.min(255, c + 9)) : plain(x, y)));
  const { ratio, differs, blank } = await sharedRows(above, below, 600, 12);
  assert.deepEqual([ratio, [...differs].join(""), [...blank].join("")], [1, "0010000000", "0000100000"]);
  assert.equal([...(await sharedRows(above, below, 600, 2)).differs].join(""), "0010000100");
  // The same at 2x: tops are CSS px.
  const twice = await sharedRows({ ...above, plain: null }, { ...below, top: 5, plain: null }, 300, 12);
  assert.deepEqual([twice.ratio, [...twice.differs].join("")], [2, "0010000000"]);
});

test("the sides of a frame round the screen are not taken for rows of the page, however thick it is", async () => {
  const framed = (top, side, color = [250, 0, 0]) => ({ top, png: pngOf(60, 40, (x, y) => (y < side || y >= 40 - side || x < 2 ? color : [(x * 7) % 250, (top + y) * 3, 0])) });
  const same = async (above, below) => [...(await sharedRows(above, below, 60, 12)).differs].join("");
  // 15 rows in both: of a frame of 4 the page between its sides, of one of 9 none.
  assert.equal(await same(framed(0, 4), framed(25, 4)), "111100000001111");
  assert.equal(await same(framed(0, 9), framed(25, 9)), "111111111111111");
  // White above and below a thing that moved is the page's own.
  const moved = (top, at) => ({ top, png: pngOf(60, 40, (x, y) => (top + y >= at && top + y < at + 3 ? [x * 4, 90, 0] : [255, 255, 255])) });
  const rows = await sharedRows(moved(0, 30), moved(25, 34), 60, 12);
  assert.deepEqual([[...rows.differs].join(""), [...rows.blank].join("")], ["000001110111000", "111110001000111"]);
});

test("a screen can begin lower than its top, and go over from the one before it little by little", async () => {
  const shots = [{ top: 0, png: pngOf(6, 40, () => [0, 0, 0], (y) => y % 5) }, { top: 20, png: pngOf(6, 40, () => [250, 250, 250], (y) => (y + 2) % 5), row: 28, over: 4 }];
  const { png, height } = await joinScreens(shots, 6, 60);
  const joined = readPng(png);
  assert.deepEqual([height, joined.height], [60, 60]);
  assert.deepEqual(Array.from({ length: 60 }, (_, y) => joined.pixel(3, y)[0]), [...Array(28).fill(0), 50, 100, 150, 200, ...Array(28).fill(250)]);
});

test("a screen that is joined above the row the one before it began at gives no row twice", async () => {
  const at = (top, more = {}) => ({ top, png: pngOf(6, 40, (x, y) => [top + y, top + y, 0], (y) => y % 5), ...more });
  for (const scale of [1, 2]) {
    const shots = [[0], [20, { row: 38 }], [30, { row: 32, over: 3 }]].map(([top, more]) => ({ ...at(top, more), top: top / scale }));
    const { png, height } = await joinScreens(shots, 6 / scale, 70 / scale);
    const joined = readPng(png);
    assert.deepEqual([height, Array.from({ length: joined.height }, (_, y) => joined.pixel(3, y)[0])], [70 / scale, Array.from({ length: 70 }, (_, y) => y)], `at ${scale}x`);
  }
});

// Cut at the limit, a long page ended in the middle of a line of its text.
test("a page that goes on is cut in the widest gap of its last screen, one across the page before one beside a frame", async () => {
  const text = (x, y) => (y % 10 < 6 ? [(x * 31 + y * 7) % 200, 0, 0] : [255, 255, 255]);
  const draw = (x, y) => (y >= 100 && y < 130 ? [255, 255, 255] : y >= 150 && y < 190 ? (x < 3 ? [0, 0, 0] : [255, 255, 255]) : text(x, y));
  const shot = { top: 400, png: pngOf(40, 200, draw) };
  assert.ok(Math.abs((await gapIn({ ...shot }, 40, { to: 600, least: 16 })) - 513) <= 3);
  assert.equal(await gapIn({ ...shot }, 40, { to: 522, least: 16 }), 522, "the limit lies in the gap");
  assert.equal(await gapIn({ top: 400, png: pngOf(40, 200, () => [0, 120, 200]) }, 40, { to: 560, least: 16 }), 560, "a screen of one color");
  assert.ok(Math.abs((await gapIn({ ...shot, row: 540 }, 40, { to: 600, least: 16 })) - 570) <= 3, "below the row it is joined at");
  assert.equal(await gapIn({ top: 0, png: pngOf(40, 200, text) }, 40, { to: 200, least: 16 }), null);
  const tab = pageOf(900, (x, y) => (y >= 660 && y < 700 ? [255, 255, 255] : text(x, y)));
  const cut = await capturePage(tab, { maxHeight: 750 });
  assert.deepEqual([cut.cut, cut.truncated, readPng(cut.png).height === cut.height, Math.abs(cut.height - 678) <= 4], [{ why: "limit" }, true, true, true], `${cut.height}`);
});

test("how much of a picture is one color", async () => {
  assert.equal(await oneColor(pngOf(10, 10, () => [20, 20, 20])), 1);
  assert.equal(await oneColor(pngOf(10, 10, (x, y) => (y < 3 ? [x * 25, 0, 0] : [20, 20, 20]))), 0.7);
  // Five points on each of two lines: those of the lower one alone, all of them,
  // and too few to go by.
  const half = pngOf(10, 10, (x, y) => (y < 5 ? [x * 25, 0, 0] : [20, 20, 20]));
  assert.equal(await oneColor(half, "0000011111", 5), 1);
  assert.equal(await oneColor(half, "1111111111", 5), 0.5);
  assert.equal(await oneColor(half, "0000000000", 5), 0.5);
});

test("a ground that goes softly from one color to another has no edge in it, and a thing between two of the points looked at is one, unless a panel lies over them", async () => {
  const all = "1".repeat(24 * 14);
  const sky = (x, y) => [20 + Math.round(y * 2.2), 40 + y, 90 + Math.round(x / 4)];
  assert.equal(await edgesIn(pngOf(160, 90, sky), all, 24), 0);
  // One line between the third and the fourth of 14 rows, as thin as a pixel.
  assert.equal(await edgesIn(pngOf(160, 90, (x, y) => (y === 20 ? [255, 255, 255] : sky(x, y))), all, 24), 24 / (23 * 14 + 24 * 13));
  // A panel over the left half, and the points under it left out.
  const panel = (x, y) => (x < 80 ? [255, (x * 40) % 256, 0] : sky(x, y));
  const open = Array.from({ length: 24 * 14 }, (_, i) => (i % 24 < 12 ? "0" : "1")).join("");
  assert.equal(await edgesIn(pngOf(160, 90, panel), open, 24), 0);
  assert.ok((await edgesIn(pngOf(160, 90, panel), all, 24)) > 0.2);
  // Fewer than a tenth of the points open are none.
  assert.ok((await edgesIn(pngOf(160, 90, panel), `1${"0".repeat(24 * 14 - 1)}`, 24)) > 0.2);
});

test("how much of a picture is another than before: of the fields that count, those with a pixel that differs by more than two levels", async () => {
  const all = "1".repeat(24 * 14);
  const sky = (by, from = 0) => pngOf(160, 90, (x, y) => [20 + Math.round(y * 2.2) + (x >= from ? by : 0), 40 + y, 90 + Math.round(x / 4)]);
  assert.equal(await changedIn(sky(0), sky(0), all, 24), 0);
  assert.equal(await changedIn(sky(2), sky(0), all, 24), 0);
  assert.equal(await changedIn(sky(3), sky(0), all, 24), 1);
  assert.equal(await changedIn(sky(3, 80), sky(0), all, 24), 0.5);
  const left = Array.from({ length: 24 * 14 }, (_, i) => (i % 24 < 12 ? "1" : "0")).join("");
  assert.equal(await changedIn(sky(3, 80), sky(0), left, 24), 0);
  assert.equal(await changedIn(sky(0), pngOf(80, 90, () => [0, 0, 0]), all, 24), null);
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
