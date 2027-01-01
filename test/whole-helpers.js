"use strict";

// What the tests of a whole page's picture share: a page of their own, its picture
// taken in a real browser and read, and blocks that each have a colour of their own.

const assert = require("node:assert/strict");
const { launch, openTab, closeTab, navigate } = require("../skills/easyscreenshotkit/scripts/lib/chrome");
const { guardFor } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { setTimeLimit, sleep } = require("../skills/easyscreenshotkit/scripts/lib/time");
const { capturePage } = require("../skills/easyscreenshotkit/scripts/lib/page");
const { readPng, serve } = require("./helpers");

const SCREEN = { width: 800, height: 600, scale: 1, mobile: false, touch: false, agent: "desktop" };

// The whole picture of a page of this body, read, with a way to ask the page after it.
// first: what is done to the tab, or waited for in the page, before it.
async function wholeOf(body, after = async () => {}, { first = async () => {}, screen = SCREEN, maxHeight } = {}) {
  setTimeLimit(110_000);
  const { server, origin } = await serve((req, res) => (req.url === "/" ? res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><title>A page</title><style>body { margin: 0; background: #fff } div, section { box-sizing: border-box }</style>${body}`) : res.writeHead(404).end()));
  const chrome = await launch({ guard: await guardFor(origin) });
  try {
    const tab = await openTab(chrome, screen);
    await navigate(tab, `${origin}/`);
    await sleep(700);
    const ask = async (expression) => (await tab.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;
    await first(tab, ask);
    const whole = await capturePage(tab, { maxHeight });
    await after(ask, whole);
    await closeTab(chrome, tab);
    return readPng(whole.png);
  } finally {
    await chrome.close();
    server.close();
  }
}

// Blocks of a page, one under the other, each of its own color, 100 px high.
const BLOCK = (i) => [40 + ((i * 53) % 160), 90 + ((i * 29) % 120), 60 + ((i * 71) % 130)];
const blocks = (count) => Array.from({ length: count }, (_, i) => `<div style="height:100px;background:rgb(${BLOCK(i)})"></div>`).join("");
const sameColor = (a, b, by = 2) => a.every((value, k) => Math.abs(value - b[k]) <= by);
// The colors a column of the picture has between two rows, each once.
function colorsOf(png, x, top, bottom) {
  const seen = [];
  for (let y = top; y < bottom; y++) {
    const color = png.pixel(x, y).slice(0, 3);
    if (!seen.some((one) => sameColor(one, color))) seen.push(color);
  }
  return seen;
}

const [BLUE, YELLOW, RED, GREEN, GREY] = [[0, 0, 250], [250, 200, 0], [250, 0, 0], [0, 200, 0], [240, 240, 240]];
const box = (color, height, more = "") => `<div style="height:${height}px;background:rgb(${color});${more}"></div>`;
// The rows of a picture that have a colour at x, as [first, last + 1, how many].
function span(png, color, x = 400) {
  const rows = Array.from({ length: png.height }, (_, y) => y).filter((y) => sameColor(png.pixel(x, y), color));
  return rows.length ? [rows[0], rows.at(-1) + 1, rows.length] : [];
}
// That blocks from the one numbered `from` on stand one under the other from a row on.
function blocksAt(png, what, top, count, { from = 0, x = 400, by = 2 } = {}) {
  for (let y = top + 5; y < top + count * 100; y += 10) {
    const number = from + Math.floor((y - top) / 100);
    assert.ok(sameColor(png.pixel(x, y).slice(0, 3), BLOCK(number), by), `${what}, row ${y}: ${png.pixel(x, y)}, not block ${number} ${BLOCK(number)}`);
  }
}

module.exports = { SCREEN, wholeOf, BLOCK, blocks, sameColor, colorsOf, BLUE, YELLOW, RED, GREEN, GREY, box, span, blocksAt };
