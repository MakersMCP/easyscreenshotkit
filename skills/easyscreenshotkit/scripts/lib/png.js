"use strict";

// PNG work without a dependency: joining the screens of a page into one
// image, and writing where an image came from into the image itself.
//
// Chrome writes 8-bit, non-interlaced PNGs whose rows are each filtered
// against the row above. The joined image takes each screen's rows from the
// row it is joined at down to where the next one is, and the last screen's
// down to the page's end, so only the first row of each part needs to be made
// plain again; every other row is copied as it is.

const fs = require("fs");
const zlib = require("zlib");
const { promisify } = require("util");

const inflate = promisify(zlib.inflate);
const deflate = promisify(zlib.deflate);
// A turn of the event loop, between two long steps.
const breathe = () => new Promise((resolve) => setImmediate(resolve));

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

// Whether the file at a path is a whole PNG: every PNG starts with its
// signature and ends in the same twelve bytes, its IEND chunk.
function pngFileIsWhole(file) {
  const end = pngChunk("IEND", Buffer.alloc(0));
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const { size } = fs.fstatSync(fd);
    if (size < SIGNATURE.length + end.length) return false;
    const head = Buffer.alloc(SIGNATURE.length);
    const tail = Buffer.alloc(end.length);
    fs.readSync(fd, head, 0, head.length, 0);
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    return head.equals(SIGNATURE) && tail.equals(end);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Width and height from the header, or null for anything that is not a PNG.
function pngSize(png) {
  if (!Buffer.isBuffer(png) || png.length < 24 || !png.subarray(0, 8).equals(SIGNATURE)) return null;
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

// A PNG's parts, its pixels still compressed.
function pngParts(png) {
  let header = null;
  const extra = [];
  const data = [];
  for (let at = 8; at + 12 <= png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    if (type === "IHDR") header = png.subarray(at + 8, at + 8 + length);
    else if (type === "IDAT") data.push(png.subarray(at + 8, at + 8 + length));
    else if (type === "IEND") break;
    // Ancillary chunks before the pixels (colour profile, gamma, density).
    else if (!data.length) extra.push(png.subarray(at, at + 12 + length));
    at += 12 + length;
  }
  const channels = header && CHANNELS[header[9]];
  if (!header || header[8] !== 8 || !channels || header[12] !== 0) {
    throw new Error("a screen came back in a picture format that cannot be joined");
  }
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  return { header, extra, width, height, bpp: channels, compressed: Buffer.concat(data) };
}

function pngRows(png) {
  const { compressed, ...parts } = pngParts(png);
  return { ...parts, rows: zlib.inflateSync(compressed) };
}

// A screen as plain RGB rows (each with filter byte 0), see-through pixels
// laid on white: for joining screens that came back in different formats.
function toRgb(png) {
  return plainRgb(pngRows(png));
}

// The first rows of a screen as the plain bytes of their pixels, all of them
// unless told how many.
function unfiltered({ width, height, bpp, rows }, count = height) {
  const stride = width * bpp;
  const plain = Buffer.allocUnsafe(count * stride);
  for (let y = 0; y < count; y++) {
    const from = y * (stride + 1) + 1;
    const filter = rows[from - 1];
    const at = y * stride;
    const up = at - stride;
    if (filter === 0 || (filter === 2 && !y)) rows.copy(plain, at, from, from + stride);
    else if (filter === 2) for (let x = 0; x < stride; x++) plain[at + x] = rows[from + x] + plain[up + x];
    else {
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? plain[at + x - bpp] : 0;
        let p = a;
        if (filter !== 1) {
          const b = y ? plain[up + x] : 0;
          if (filter === 3) p = (a + b) >> 1;
          else {
            const c = y && x >= bpp ? plain[up + x - bpp] : 0;
            const pa = Math.abs(b - c);
            const pb = Math.abs(a - c);
            const pc = Math.abs(a + b - 2 * c);
            p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          }
        }
        plain[at + x] = rows[from + x] + p;
      }
    }
  }
  return plain;
}

function plainRgb(screen) {
  const { width, height, bpp } = screen;
  const stride = width * bpp;
  const plain = unfiltered(screen);
  const out = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * stride + x * bpp;
      const color = bpp >= 3 ? [plain[at], plain[at + 1], plain[at + 2]] : [plain[at], plain[at], plain[at]];
      const alpha = bpp === 4 ? plain[at + 3] : bpp === 2 ? plain[at + 1] : 255;
      for (let k = 0; k < 3; k++) out[y * (1 + width * 3) + 1 + x * 3 + k] = Math.round((color[k] * alpha + 255 * (255 - alpha)) / 255);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return { header, extra: [], width, height, bpp: 3, rows: out };
}

// A screen's pixels, unpacked once and kept on it.
async function plainOf(shot) {
  if (!shot.plain) {
    const { compressed, ...parts } = pngParts(shot.png);
    const screen = { ...parts, rows: await inflate(compressed) };
    const rgb = screen.bpp === 3 ? screen : plainRgb(screen);
    shot.plain = { width: rgb.width, height: rgb.height, pixels: unfiltered(rgb) };
    await breathe();
  }
  return shot.plain;
}

// How much of a picture, from 0 to 1, is the color most of it has. open: a row of
// points, across of them on each line over the whole picture, "1" for each that is
// to count. They alone are looked at where they are a tenth of all or more.
async function oneColor(png, open = "", across = 1) {
  const { width, height, pixels } = await plainOf({ png });
  const down = open.length / across;
  const points = [...open].flatMap((one, i) => (one === "1" ? [Math.floor((((i % across) + 0.5) * width) / across) + width * Math.floor(((Math.floor(i / across) + 0.5) * height) / down)] : []));
  const looked = open && points.length >= open.length / 10 ? points : Array.from({ length: width * height }, (_, i) => i);
  const counts = new Map();
  for (const i of looked) {
    const color = ((pixels[i * 3] >> 3) << 10) | ((pixels[i * 3 + 1] >> 3) << 5) | (pixels[i * 3 + 2] >> 3);
    counts.set(color, (counts.get(color) || 0) + 1);
  }
  return Math.max(0, ...counts.values()) / looked.length;
}

// How much of a picture, from 0 to 1, has an edge in it: of each two points beside or below
// each other on a grid over it, those with a pixel between them that is another than the
// next by more than it is on a ground that goes softly from one color to another. open:
// as above, and not empty. With fewer than a tenth of them, all count.
const EDGE = 8;
async function edgesIn(png, open, across) {
  const { width, height, pixels } = await plainOf({ png });
  const down = open.length / across;
  const all = open.split("1").length - 1 < open.length / 10;
  const counts = (i) => i < open.length && (all || open[i] === "1");
  const placeOf = (i) => [Math.floor((((i % across) + 0.5) * width) / across), Math.floor(((Math.floor(i / across) + 0.5) * height) / down)];
  const far = (x, y, x2, y2) => [0, 1, 2].some((k) => Math.abs(pixels[(y * width + x) * 3 + k] - pixels[(y2 * width + x2) * 3 + k]) > EDGE);
  const edge = ([x, y], [x2, y2]) => {
    for (const on = x === x2 ? [0, 1] : [1, 0]; x < x2 || y < y2; x += on[0], y += on[1]) if (far(x, y, x + on[0], y + on[1])) return true;
    return false;
  };
  let [pairs, found] = [0, 0];
  for (let i = 0; i < open.length; i++) {
    for (const other of (i + 1) % across ? [i + 1, i + across] : [i + across]) {
      if (!counts(i) || !counts(other)) continue;
      pairs++;
      if (edge(placeOf(i), placeOf(other))) found++;
    }
  }
  return pairs ? found / pairs : 0;
}

// How much of a picture, from 0 to 1, is another than it was on one before it: of the
// fields of a grid over both, those with a pixel that differs by more than a still one
// does. open: as above. Null where the two are not of one size.
const STILL = 2;
async function changedIn(png, before, open, across) {
  const [{ width, height, pixels }, was] = [await plainOf({ png }), await plainOf({ png: before })];
  if (width !== was.width || height !== was.height) return null;
  const down = open.length / across;
  const all = open.split("1").length - 1 < open.length / 10;
  const counted = [...open].flatMap((one, i) => (all || one === "1" ? [i] : []));
  const far = (x, y) => [0, 1, 2].some((k) => Math.abs(pixels[(y * width + x) * 3 + k] - was.pixels[(y * width + x) * 3 + k]) > STILL);
  const others = new Set();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (far(x, y)) others.add(Math.floor((x * across) / width) + across * Math.floor((y * down) / height));
  return counted.filter((i) => others.has(i)).length / counted.length;
}

// Whether a row of pixels is one color all across.
function isBlank(row) {
  for (let x = 3; x < row.length; x++) if (Math.abs(row[x] - row[x % 3]) > 2) return false;
  return true;
}

// Where a page that goes on is best cut: the middle of the widest gap between two
// things on its last screen, in CSS px of the page, or the limit itself where that
// lies in the widest one, or null where no gap is as high as least. A gap is rows
// that are each as the one above them; one all across the page counts twice one
// that a frame or a side bar stands beside. Cut wherever a limit fell, a long page
// ended in the middle of a line.
async function gapIn(shot, cssWidth, { to, least }) {
  const { width, height, pixels } = await plainOf(shot);
  const ratio = width / cssWidth;
  const start = Math.round(shot.top * ratio);
  const row = (y) => pixels.subarray(y * width * 3, (y + 1) * width * 3);
  const last = Math.min(height, Math.round(to * ratio) - start);
  let best = null;
  let from = Math.max(0, (shot.row || start) - start);
  let blank = 0;
  for (let y = from; y <= last; y++) {
    const alike = y < last && y > from && row(y).every((value, x) => Math.abs(value - pixels[(y - 1) * width * 3 + x]) <= 4);
    if (!alike) {
      const high = y - from;
      const worth = high + blank;
      if (high >= least * ratio && (!best || worth >= best.worth)) best = { worth, at: shot.top + (y === last ? last : from + high / 2) / ratio };
      from = y;
      blank = 0;
    }
    if (y < last && isBlank(row(y))) blank++;
  }
  return best && Math.round(best.at);
}

// The rows two screens both have, the first screen taken higher up the page:
// for each, from the second one's first row on, whether it differs in the two
// by more than slack in more than a few pixels, as a blinking caret does, and
// whether it is the same in both and one color all across. ratio: device
// pixels per CSS pixel. Where the second one begins and the first one ends with
// rows of one color that the other does not have there, as the upper and the
// lower side of a frame pinned round the screen, the rows of that color are such
// a frame's too: one thicker than half of what the screens share has some of both
// its sides in the same rows, and joined there a line of it stood across the page.
async function sharedRows(above, below, cssWidth, slack) {
  const a = await plainOf(above);
  const b = await plainOf(below);
  if (a.width !== b.width) throw new Error("the screens came back in different widths");
  const ratio = a.width / cssWidth;
  const skip = Math.round(below.top * ratio) - Math.round(above.top * ratio);
  const count = Math.max(0, Math.min(a.height - skip, b.height));
  const stride = a.width * 3;
  const few = a.width / 600;
  const differs = new Uint8Array(count);
  const blank = new Uint8Array(count);
  for (let y = 0; y < count; y++) {
    const at = (skip + y) * stride;
    const to = y * stride;
    const row = b.pixels.subarray(to, to + stride);
    if (!row.equals(a.pixels.subarray(at, at + stride))) {
      let others = 0;
      for (let x = 0; x < stride && others <= few; x += 3) {
        if (Math.abs(a.pixels[at + x] - row[x]) > slack || Math.abs(a.pixels[at + x + 1] - row[x + 1]) > slack || Math.abs(a.pixels[at + x + 2] - row[x + 2]) > slack) others++;
      }
      if (others > few) {
        differs[y] = 1;
        continue;
      }
    }
    if (isBlank(row)) blank[y] = 1;
  }
  const head = b.pixels.subarray(0, stride);
  const foot = a.pixels.subarray((skip + count - 1) * stride, (skip + count) * stride);
  const alike = (row) => row.length > 0 && [0, 1, 2].every((k) => Math.abs(row[k] - head[k]) <= slack);
  if (differs[0] && differs[count - 1] && isBlank(head) && isBlank(foot) && alike(foot)) {
    for (let y = 0; y < count; y++) {
      if (blank[y] && alike(b.pixels.subarray(y * stride, (y + 1) * stride))) [differs[y], blank[y]] = [1, 0];
    }
  }
  return { ratio, differs, blank };
}

// The row two screens are joined at, of those both have (see sharedRows()):
// the nearest to the one wanted that nothing which moved between the two lies
// across, or -1. What moved is whole in one of the two screens where all
// above the row is the same in both, where all below it is, or where the row
// and those next to it are one color all across. least: how many rows have to
// be the same for the first two. drawn: how many of the rows above have to
// show something for the first, where a page that fades as it scrolls would
// be taken for one thing that moves (see capturePage() in page.js). edge: how
// high a frame pinned round the screen can be. Its upper side in the later
// screen and its lower one in the earlier are the first and the last rows both
// have, and all between them is the same.
function joinRow({ differs, blank }, want, { least, drawn = 0, edge = 0 }) {
  const count = differs.length;
  let first = 0;
  while (first < count && !differs[first]) first++;
  let last = count;
  while (last > 0 && !differs[last - 1]) last--;
  let shown = 0;
  for (let y = 0; y < first && shown < drawn; y++) if (!blank[y]) shown++;
  let [top, end] = [0, count];
  while (top < count && differs[top]) top++;
  while (end > top && differs[end - 1]) end--;
  const framed = top > 0 && end < count && top <= edge && count - end <= edge && end - top >= least && differs.indexOf(1, top) === end;
  const sound = (y) =>
    (y >= least && y <= first && (shown >= drawn || first === count)) ||
    (y >= last && count - y >= least) ||
    (y >= 2 && y + 2 <= count && blank[y - 2] && blank[y - 1] && blank[y] && blank[y + 1]) ||
    (framed && y >= top && y <= end);
  for (let off = 0; off <= count; off++) {
    for (const y of [want + off, want - off]) if (y >= 0 && y <= count && sound(y)) return y;
  }
  return -1;
}

// The rows in which one screen goes over into the next little by little, where a
// ground's own change alone tells them apart, as {from, over}: at most of them, the
// nearest to the row wanted above all that moved, or below it, or null where neither
// has least of them.
function stillRows(differs, want, { least, most }) {
  const count = differs.length;
  const first = differs.indexOf(1);
  const runs = first < 0 ? [[0, count]] : [[0, first], [differs.lastIndexOf(1) + 1, count]];
  const found = runs.filter(([from, to]) => to - from >= least).map(([from, to]) => {
    const over = Math.min(most, to - from);
    return { from: Math.max(from, Math.min(want, to - over)), over };
  });
  return found.sort((a, b) => Math.abs(a.from - want) - Math.abs(b.from - want))[0] || null;
}

// shots: [{top, png, row, over}] in page order, tops in CSS px; height: the
// page's end in CSS px. row: the row of the joined image, in its own pixels,
// a screen's part begins at, its top unless told, and none above that of the
// screen before; over: how many rows from
// there on go over from the screen before to this one little by little.
// Resolves to the joined PNG and the CSS height it shows. A long
// page takes seconds to unpack and pack again: that is done off the main
// thread and in steps, so a stop that comes meanwhile is handled at once.
// Done in one go, a supervisor's kill a second after its stop came first,
// and the run's part folder and the browser's profile stayed behind.
async function joinScreens(shots, cssWidth, height) {
  const screens = shots.map(({ top, row, over = 0, png }) => ({ top, row, over, ...pngParts(png) }));
  if (screens.some((screen) => screen.width !== screens[0].width)) throw new Error("the screens came back in different widths");
  // A screen with see-through pixels comes back as RGBA and the next one as
  // RGB: then every screen is made plain RGB first. Each is unpacked in its turn,
  // as all of them at once take some GB on a wide and long page.
  const mixed = screens.some((screen) => screen.bpp !== screens[0].bpp);
  const unpack = async (screen) => {
    screen.rows = await inflate(screen.compressed);
    if (mixed) Object.assign(screen, plainRgb(screen));
    await breathe();
  };
  await unpack(screens[0]);
  const first = screens[0];
  // Device pixels per CSS pixel: 1 for a page taken at 1x, 2 at 2x.
  const ratio = first.width / cssWidth;
  const stride = 1 + first.width * first.bpp;
  const parts = [];
  let rows = 0;
  for (const [i, screen] of screens.entries()) {
    screen.start = Math.round(screen.top * ratio);
    screen.from = Math.max(screen.start, screen.row === undefined ? screen.start : screen.row, i ? screens[i - 1].from : 0);
  }
  for (const [i, screen] of screens.entries()) {
    const end = i + 1 < screens.length ? screens[i + 1].from : Math.round(height * ratio);
    const skip = screen.from - screen.start;
    const keep = Math.max(0, Math.min(screen.height - skip, end - screen.from));
    const before = screens[i - 1];
    if (i) await unpack(screen);
    if (i > 1) screens[i - 2].rows = null;
    if (!keep) continue;
    const part = Buffer.from(screen.rows.subarray(skip * stride, (skip + keep) * stride));
    // The rows that go over from the screen before, and the first one that is
    // this screen's alone, whose filter took the row above it for another.
    const over = i && before.width === screen.width ? Math.min(screen.over, keep - 1, before.start + before.height - screen.from) : 0;
    const pixels = unfiltered(screen, skip + Math.max(0, over) + 1);
    const earlier = over > 0 && unfiltered(before, screen.from - before.start + over);
    for (let y = 0; y <= Math.max(0, over); y++) {
      const mine = (skip + y) * (stride - 1);
      const theirs = (screen.from - before?.start + y) * (stride - 1);
      const share = (y + 1) / (over + 1);
      part[y * stride] = 0;
      for (let x = 0; x < stride - 1; x++) part[y * stride + 1 + x] = y < over ? Math.round(earlier[theirs + x] + (pixels[mine + x] - earlier[theirs + x]) * share) : pixels[mine + x];
    }
    parts.push(part);
    rows += keep;
    await breathe();
  }
  const header = Buffer.from(first.header);
  header.writeUInt32BE(rows, 4);
  const pixels = await deflate(Buffer.concat(parts));
  const idat = [];
  for (let at = 0; at < pixels.length; at += 1 << 20) {
    idat.push(pngChunk("IDAT", pixels.subarray(at, at + (1 << 20))));
    await breathe();
  }
  const png = Buffer.concat([SIGNATURE, pngChunk("IHDR", header), ...first.extra, ...idat, pngChunk("IEND", Buffer.alloc(0))]);
  return { png, height: Math.round(rows / ratio) };
}

// Text chunks right after the header: where the picture came from, when, and
// what took it, readable with any image tool (exiftool, identify -verbose).
// iTXt, so a page title in any script survives: keyword, no compression, no
// language, then the text as UTF-8.
function tagPng(png, entries) {
  if (!pngSize(png) || png.toString("latin1", 12, 16) !== "IHDR") return png;
  const chunks = Object.entries(entries)
    .filter(([, text]) => text)
    .map(([keyword, text]) => pngChunk("iTXt", Buffer.concat([Buffer.from(`${keyword}\0\0\0\0\0`, "latin1"), Buffer.from(String(text), "utf8")])));
  return Buffer.concat([png.subarray(0, 33), ...chunks, png.subarray(33)]);
}

// The tEXt and iTXt chunks of a PNG, as {keyword: text}.
function pngText(png) {
  const out = {};
  for (let at = 8; at + 12 <= png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    const cut = body.indexOf(0);
    if (type === "tEXt" && cut > 0) out[body.toString("latin1", 0, cut)] = body.toString("latin1", cut + 1);
    if (type === "iTXt" && cut > 0 && body[cut + 1] === 0) {
      // After the keyword: compression flag and method, then a language tag
      // and a translated keyword, each ending in a zero byte.
      const language = body.indexOf(0, cut + 3);
      const translated = language >= 0 ? body.indexOf(0, language + 1) : -1;
      if (translated >= 0) out[body.toString("latin1", 0, cut)] = body.toString("utf8", translated + 1);
    }
    if (type === "IDAT" || type === "IEND") break;
    at += 12 + length;
  }
  return out;
}

module.exports = { crc32, pngChunk, pngFileIsWhole, pngSize, pngRows, toRgb, sharedRows, joinRow, stillRows, gapIn, oneColor, edgesIn, changedIn, joinScreens, tagPng, pngText };
