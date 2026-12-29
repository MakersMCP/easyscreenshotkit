"use strict";

// The video, a frame at a time. Each frame is drawn as a page of its own in
// a second headless browser: the backdrop and the window around the site,
// the frame the site was recorded in (zoomed where the camera looks), the
// pointer, the ring a click leaves and the key just pressed. Each drawing
// is captured and handed to ffmpeg. Frames that would come out the same as
// the one before (a page at rest) are drawn once and sent again.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const { openTab, closeTab, navigate, screenshot } = require("./chrome");
const { ofFile, keepGiven, homeOf } = require("./given");
const { planCamera, cameraAt, cursorAt, ringsAt, keyAt, ease, clamp } = require("./motion");
const { toRgb } = require("./png");
const { routeOf, readable, TOO_LONG, OPENED_MOST, ADDRESS } = require("./pick");
const { cut: cutText } = require("./params");
const { hostShown } = require("./readurl");
const { standFor } = require("./stand");

const WIDTH = 1920;
const HEIGHT = 1080;
const BAR = 44;

// Where the page sits in the video. Framed: a 1600 px wide window with a
// title bar, centred on the backdrop. Unframed: the page fills the video.
function layoutOf({ frame = true, viewport }) {
  if (!frame) return { frame: false, width: WIDTH, height: HEIGHT, content: { x: 0, y: 0, width: WIDTH, height: HEIGHT }, scale: WIDTH / viewport.width };
  const width = 1600;
  const scale = width / viewport.width;
  const height = Math.round(viewport.height * scale);
  const x = (WIDTH - width) / 2;
  const y = Math.round((HEIGHT - height - BAR) / 2);
  return { frame: true, width: WIDTH, height: HEIGHT, window: { x, y, width, height: height + BAR }, content: { x, y: y + BAR, width, height }, scale };
}

// The backdrop and the title bar: dark behind a light site, light behind a
// dark one.
const LOOKS = {
  light: {
    backdrop: "radial-gradient(120% 130% at 16% 0%, #5c6088 0%, #2c2e47 46%, #15161f 100%)",
    shadow: "0 40px 100px rgba(0,0,0,.5), 0 12px 32px rgba(0,0,0,.28)",
    bar: "#f2f2f4", line: "#e2e2e7", pill: "#ffffff", pillLine: "#e1e1e6", text: "#55565d",
  },
  dark: {
    backdrop: "radial-gradient(120% 130% at 16% 0%, #ffffff 0%, #e4e6f2 48%, #c6cae0 100%)",
    shadow: "0 40px 90px rgba(24,28,64,.32), 0 10px 28px rgba(24,28,64,.18)",
    bar: "#1f2024", line: "#2d2e34", pill: "#2a2b31", pillLine: "#35363d", text: "#a7a9b2",
  },
};

const COLOR = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla)\([\d\s.,%/+-]+\)|[a-z]{3,30})$/i;
// Words CSS takes for any property, as it takes a colour, which a backdrop
// does not draw: inherit drew a plain white one.
const WIDE = /^(inherit|initial|unset|revert|revert-layer)$/i;

const PICTURE_FILE = /\.(png|jpe?g|webp|gif|avif|svg)$/i;
const noPicture = (file) => new Error(`--background: ${file} is no picture the browser can draw: PNG, JPEG, WebP, GIF, AVIF or SVG.`);
const cutShort = (file) => new Error(`--background: ${file} is cut short, so the browser would draw only part of it.`);

// Cut after 100 characters, as each refusal of an option's value cuts it
// (lib/params.js cut()): a --background of 4096 bytes was named whole.
const notAColour = (text) => new Error(`--background takes a colour, two colours for a gradient, or a picture file, not ${cutText(text)}`);

// The colours of a --background that is no picture file, at its commas
// outside brackets.
const colorsOf = (text) => text.split(/\s*,\s*(?![^()]*\))/);

// --background: a colour, two colours for a gradient, or a picture file.
// Only a regular file can be one: the browser opening a named pipe would
// wait for whatever writes to it. Whether it draws is checkBackdrop()'s.
function backdropOf(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (PICTURE_FILE.test(text)) {
    // A path the system refuses as too long is said so, where it was "no
    // such picture file" (see pathsOf() in options.js, which holds it
    // before any work).
    try {
      fs.statSync(text);
    } catch (err) {
      if (err.code === "ENAMETOOLONG" && !ADDRESS.test(text)) throw new Error(`--background: ${cutText(text)}: ${TOO_LONG}`);
    }
    if (!fs.existsSync(text)) throw new Error(`--background: no such picture file: ${text}`);
    if (!fs.statSync(text).isFile()) throw noPicture(text);
    return `url("${pathToFileURL(path.resolve(text)).href}") center / cover no-repeat, #222`;
  }
  const colors = colorsOf(text);
  if (!colors.length || colors.length > 3 || colors.some((c) => !COLOR.test(c) || WIDE.test(c))) throw notAColour(text);
  return colors.length === 1 ? colors[0] : `linear-gradient(135deg, ${colors.join(", ")})`;
}

// Asked before each time a --background picture is opened: by the page that
// judges it, by the run, which reads it to its end, by each page that draws the
// frames and by the poster's, minutes later. The run knows the file it was
// given from its first look at it on (see given.js). Until 0.2.1 one that was
// saved over meanwhile was drawn as each page found it, so the poster, or the
// frames of one page, showed another picture than the rest of the video did,
// with exit code 0. One that was moved away was drawn as the browser draws a
// picture it does not find, a plain backdrop, and nothing said so.
function samePicture(value) {
  const file = String(value || "").trim();
  if (!PICTURE_FILE.test(file)) return;
  const seen = homeOf(file) !== null;
  const why = keepGiven(file) || (seen && !fs.existsSync(file) ? "it was moved or removed while the run worked" : null);
  if (why) throw new Error(`Cannot read ${file}: ${why}.`);
}

// A --background is the browser's to judge, before anything is recorded. A
// colour is one it reads as a colour, and the backdrop it makes of it one
// it draws, as the frames' page sets it: any word passed the check above,
// and one CSS does not know, as charcoal, drew a plain white backdrop with
// no word of why. A file is one it draws: it draws nothing for a file that
// is no picture, and the backdrop came out plain grey. It is loaded as the
// video's page would load it, from a page in dir. The browser also draws
// the part that is there of a picture cut short, a strip over grey, and
// says it loaded: a picture is read to its end first (see pictureIsWhole).
async function checkBackdrop(chrome, value, dir) {
  const file = String(value || "").trim();
  if (!file) return;
  if (!PICTURE_FILE.test(file)) {
    const tab = await openTab(chrome, { width: 64, height: 64, scale: 1, mobile: false, touch: false, agent: "desktop" }, { own: true });
    try {
      const expression = `${JSON.stringify(colorsOf(file))}.every((color) => CSS.supports("color", color)) && CSS.supports("background", ${JSON.stringify(backdropOf(file))})`;
      const { result } = await tab.send("Runtime.evaluate", { expression, returnByValue: true }, 10_000);
      if (!(result && result.value === true)) throw notAColour(file);
    } finally {
      await closeTab(chrome, tab);
    }
    return;
  }
  const long = path.resolve(file).length;
  if (process.platform === "win32" && long > OPENED_MOST) throw new Error(`--background: the whole path of ${file} has ${long} characters, more than the ${OPENED_MOST} a path may have for the browser to open it on Windows. Move it to a shorter one.`);
  const page = path.join(dir, "picture.html");
  fs.writeFileSync(page, "<!doctype html><title>picture</title>");
  const tab = await openTab(chrome, { width: 64, height: 64, scale: 1, mobile: false, touch: false, agent: "desktop" }, { own: true });
  try {
    await navigate(tab, pathToFileURL(page).href);
    samePicture(file);
    const expression = `new Promise((done) => { const img = new Image(); img.onload = () => done(img.naturalWidth); img.onerror = () => done(0); img.src = ${JSON.stringify(pathToFileURL(path.resolve(file)).href)}; })`;
    const { result } = await tab.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, 30_000);
    if (!(result && result.value > 0)) throw noPicture(file);
  } finally {
    await closeTab(chrome, tab);
  }
  samePicture(file);
  const whole = ofFile(file, (fd) => pictureIsWhole(fs.readFileSync(fd)));
  if (whole === null) throw noPicture(file);
  if (!whole) throw cutShort(file);
}

// Whether a picture holds all of itself, by its own format, told from its
// first bytes, whatever its name: a PNG to its end chunk, a JPEG to its end
// marker past every segment and scan, a GIF to its trailer, or to the end
// of its last picture's data, past every block, a WebP or a BMP as long as
// its sizes say, an AVIF to the end of the box that holds its pictures'
// data. What a file holds after that is no part of the picture, as the
// browser does not read it. A format it does not know is taken as whole:
// the browser has said it is a picture, and an SVG cut short is none.
function pictureIsWhole(buf) {
  const starts = (bytes, at = 0) => buf.length >= at + bytes.length && bytes.every((byte, i) => buf[at + i] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return pngIsWhole(buf);
  if (starts([0xff, 0xd8, 0xff])) return jpegIsWhole(buf);
  if (starts([0x47, 0x49, 0x46, 0x38])) return gifIsWhole(buf);
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return buf.length >= 8 + buf.readUInt32LE(4);
  if (starts([0x66, 0x74, 0x79, 0x70], 4)) return boxesAreWhole(buf);
  if (starts([0x42, 0x4d]) && buf.length >= 6) return buf.length >= buf.readUInt32LE(2);
  return true;
}

function pngIsWhole(buf) {
  for (let at = 8; at + 12 <= buf.length; ) {
    const length = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    at += 12 + length;
    if (type === "IEND") return at <= buf.length;
  }
  return false;
}

// Segments by their length, each scan to the marker after it, to the end
// marker. A thumbnail in the file's metadata, with an end marker of its
// own, is inside a segment and skipped with it. Bytes between a segment and
// the next marker, as some writers pad with, are passed over, as a decoder
// passes over them.
function jpegIsWhole(buf) {
  let at = 2;
  while (at + 1 < buf.length) {
    if (buf[at] !== 0xff) {
      at++;
      continue;
    }
    const marker = buf[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) return true;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (at + 4 > buf.length) return false;
    at += 2 + buf.readUInt16BE(at + 2);
    if (marker !== 0xda) continue;
    // The scan's data: up to an 0xFF that is not 0x00 nor a restart marker.
    while (at + 1 < buf.length && !(buf[at] === 0xff && buf[at + 1] !== 0x00 && !(buf[at + 1] >= 0xd0 && buf[at + 1] <= 0xd7))) at++;
  }
  return false;
}

// Blocks after the screen's description and its colours: extensions and
// pictures, each with its data in sub-blocks, to the trailer. A file that
// ends right after a picture's data, its trailer left out, holds all of
// that picture, and the browser draws it: only data cut inside a block is
// cut short.
function gifIsWhole(buf) {
  if (buf.length < 13) return false;
  let at = 13 + (buf[10] & 0x80 ? 3 * (2 << (buf[10] & 7)) : 0);
  const subBlocks = () => {
    while (at < buf.length) {
      const size = buf[at++];
      if (size === 0) return true;
      at += size;
    }
    return false;
  };
  let drawn = false;
  while (at < buf.length) {
    const kind = buf[at++];
    if (kind === 0x3b) return true;
    drawn = false;
    if (kind === 0x21) {
      at++;
      if (!subBlocks()) return false;
    } else if (kind === 0x2c) {
      if (at + 9 > buf.length) return false;
      const flags = buf[at + 8];
      at += 9 + (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0) + 1;
      if (!subBlocks()) return false;
      drawn = true;
    } else return false;
  }
  return drawn;
}

// An AVIF's boxes, each as long as it says, to the end of the box that
// holds its pictures' data (mdat), or of the file. What follows, a few
// bytes too short to be a box among them, is no part of the picture.
function boxesAreWhole(buf) {
  let at = 0;
  while (buf.length - at >= 8) {
    let size = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    if (size === 0) return true;
    if (size === 1) {
      if (buf.length - at < 16) return false;
      size = Number(buf.readBigUInt64BE(at + 8));
    }
    if (size < 8 || at + size > buf.length) return false;
    at += size;
    if (type === "mdat") return true;
  }
  return at > 0;
}

// How light the site is, from a small capture of its first screen: 0 is
// black, 1 white.
async function lightnessOf(tab, viewport) {
  try {
    const shot = await tab.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: viewport.width, height: viewport.height, scale: 0.05 } }, 10_000);
    const png = Buffer.from(shot.data, "base64");
    const { width, height, rows } = toRgb(png);
    let sum = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = y * (1 + width * 3) + 1 + x * 3;
        sum += 0.2126 * rows[at] + 0.7152 * rows[at + 1] + 0.0722 * rows[at + 2];
      }
    }
    return sum / (width * height) / 255;
  } catch {
    return 1;
  }
}

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// The page every frame of the take is drawn in. draw(state) puts everything in
// place and resolves once the pictures are decoded; the frame is then captured.
// The fonts of the address and of the key caption are chosen once, for the words
// of the whole take, and those of the address for the language of its first page
// that says one: Japanese and Chinese draw one sign in different ways.
function composeHtml(layout, look, take) {
  const { viewport } = take;
  const lang = (take.pages || []).map((page) => page.lang).find(Boolean);
  const addresses = standFor(take.urls.map(({ url }) => addressOf(url)).join(" "), lang);
  const keys = standFor(take.keys.map(({ label }) => label).join(" "));
  const { content } = layout;
  const win = layout.frame ? layout.window : content;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
html,body{width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:${look.backdrop}}
#win{position:absolute;left:${win.x}px;top:${win.y}px;width:${win.width}px;height:${win.height}px;overflow:hidden;${layout.frame ? `border-radius:14px;box-shadow:${look.shadow};background:${look.bar}` : "background:#fff"}}
#bar{position:absolute;left:0;top:0;right:0;height:${BAR}px;background:${look.bar};border-bottom:1px solid ${look.line}}
#dots{position:absolute;left:18px;top:16px;display:flex;gap:8px}
#dots i{width:12px;height:12px;border-radius:50%;display:block}
#url{position:absolute;left:50%;top:8px;transform:translateX(-50%);height:28px;min-width:440px;max-width:900px;padding:0 18px;border-radius:8px;background:${look.pill};border:1px solid ${look.pillLine};display:flex;align-items:center;justify-content:center;gap:7px;font:500 14.5px/26px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,${addresses};color:${look.text};white-space:nowrap}
#url span{overflow:hidden;text-overflow:ellipsis;line-height:26px}
#view{position:absolute;left:0;top:${layout.frame ? BAR : 0}px;width:${content.width}px;height:${content.height}px;overflow:hidden;background:#fff}
#view img{position:absolute;left:0;top:0;width:${viewport.width}px;height:${viewport.height}px;transform-origin:0 0}
#cursor{position:absolute;left:0;top:0;width:32px;height:32px;transform-origin:0 0;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
.ring{position:absolute;border-radius:50%;border:3px solid rgba(255,255,255,.96);box-shadow:0 0 0 1.5px rgba(0,0,0,.2),inset 0 0 0 1.5px rgba(0,0,0,.14)}
#key{position:absolute;left:50%;bottom:40px;transform:translateX(-50%);padding:14px 24px;border-radius:14px;background:rgba(22,22,26,.84);color:#fff;font:600 30px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,${keys};letter-spacing:.03em;white-space:nowrap;box-shadow:0 12px 32px rgba(0,0,0,.3);opacity:0}
</style></head><body><div id="win">
${layout.frame ? `<div id="bar"><div id="dots"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i></div><div id="url"><svg id="lock" width="12" height="14" viewBox="0 0 12 14"><path d="M3 6V4.2a3 3 0 0 1 6 0V6" fill="none" stroke="${look.text}" stroke-width="1.6"/><rect x="1" y="6" width="10" height="7.5" rx="2" fill="${look.text}"/></svg><span id="addr"></span></div></div>` : ""}
<div id="view"><img id="prev"><img id="cur"><div id="rings"></div>
<svg id="cursor" viewBox="0 0 32 32"><path d="M7 3.5 L7 25.5 L12.6 20.2 L16.4 28.8 L20.2 27.2 L16.5 18.8 L24.4 18.8 Z" fill="#111" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>
<div id="key"></div></div></div>
<script>
const $ = (id) => document.getElementById(id);
const shown = {};
async function picture(img, src) {
  if (shown[img.id] === src) return;
  shown[img.id] = src;
  img.src = src;
  try { await img.decode(); } catch (e) {}
}
const place = (img, s) => { img.style.transform = "scale(" + s.k + ") translate(" + (-s.x) + "px," + (-s.y) + "px)"; };
window.draw = async (s) => {
  const cur = $("cur"), prev = $("prev");
  await picture(cur, s.cur.src);
  place(cur, s.cur);
  if (s.prev) {
    await picture(prev, s.prev.src);
    place(prev, s.prev);
    prev.style.opacity = 1;
    cur.style.opacity = s.alpha;
  } else {
    prev.style.opacity = 0;
    cur.style.opacity = 1;
  }
  const c = $("cursor");
  if (s.cursor) {
    c.style.opacity = s.cursor.o;
    c.style.transform = "translate(" + (s.cursor.x - 7 * s.cursor.s) + "px," + (s.cursor.y - 3.5 * s.cursor.s) + "px) scale(" + s.cursor.s + ")";
  } else c.style.opacity = 0;
  $("rings").innerHTML = s.rings.map((r) => '<div class="ring" style="left:' + (r.x - r.r) + "px;top:" + (r.y - r.r) + "px;width:" + 2 * r.r + "px;height:" + 2 * r.r + "px;opacity:" + r.o + '"></div>').join("");
  const key = $("key");
  if (s.key) { key.textContent = s.key.label; key.style.opacity = s.key.o; } else key.style.opacity = 0;
  if ($("addr")) {
    $("addr").textContent = s.url;
    $("lock").style.display = s.lock ? "" : "none";
  }
};
window.ready = true;
</script></body></html>`;
}

// The address as the title bar shows it: no scheme, no trailing slash, a
// single page app's #route after its path (acme.com/app/#/plants), and
// letters decoded, as a browser shows them. An anchor on the page is not
// shown.
function addressOf(url) {
  try {
    const u = new URL(url);
    const host = hostShown(u.host.replace(/^www\./, ""));
    const route = routeOf(url);
    if (route) return readable(`${host}${u.pathname}${route}`);
    return readable(`${host}${u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "")}`);
  } catch {
    return String(url || "");
  }
}

const round = (value) => Math.round(value * 100) / 100;

// The last frame at or before t, by binary search over frames sorted by v.
function frameAt(frames, t) {
  let lo = 0;
  let hi = frames.length - 1;
  let found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].v <= t + 1e-6) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

// Everything the frame at time t shows, in the video's own pixels.
function stateAt(take, regions, layout, t) {
  const { viewport } = take;
  const src = (frame) => pathToFileURL(frame.file).href;
  const cam = cameraAt(regions, t, viewport);
  const k = layout.scale * cam.z;
  const frame = take.frames[frameAt(take.frames, t)];
  const state = { cur: { src: src(frame), k: round(k), x: round(cam.x), y: round(cam.y) }, prev: null, alpha: 1, cursor: null, rings: [], key: null, url: "", lock: false };
  // The crossfade into a page: the last frame before the cut under the first
  // frames after it, going back out to its whole screen if it was zoomed in.
  // It starts at the first frame of the video that shows the cut's own frame
  // (see frameAt()). The two times are not summed alike: a frame's is a
  // count over the frame rate, and a cut's is summed from milliseconds in
  // record.js, so a frame's can come out a little below the cut's. With 57 /
  // 30 below 1.592 + 0.008 + 0.3, that frame showed the new page whole, and
  // the crossfade began from the page before one frame later.
  // Where a cut comes before the crossfade of the one before it has ended,
  // the crossfade that ends last is drawn, the later one where both end
  // together. For a page the tab's history takes away less than a crossfade
  // after it came in, that is the later cut's, from the page between the
  // two: the earlier one would draw the page after both over the page before
  // both, so the page between went away for a few frames and came back. For
  // the short crossfade after a request that led nowhere a moment after a
  // page came in (see follow() in record.js), that is the page's own, which
  // goes on as it began: the short one would draw that page over itself, and
  // the page before both came back once it ended. A cut whose own frame the
  // video does not keep has no crossfade.
  let cut = null;
  let first = -1;
  for (const c of take.cuts) {
    if (!(t + 1e-6 >= c.t && t < c.t + c.fade) || (cut && c.t + c.fade < cut.t + cut.fade - 1e-6)) continue;
    const own = take.frames.findIndex((f) => f.cut && Math.abs(f.v - c.t) < 1e-6);
    if (own > 0) [cut, first] = [c, own];
  }
  if (cut) {
    const a = ease((t - cut.t) / cut.fade);
    const before = cameraAt(regions, cut.t - 1e-3, viewport);
    const width = viewport.width / before.z + (viewport.width - viewport.width / before.z) * a;
    state.prev = { src: src(take.frames[first - 1]), k: round((layout.scale * viewport.width) / width), x: round(before.x * (1 - a)), y: round(before.y * (1 - a)) };
    state.alpha = round(a);
  }
  const pointer = cursorAt(take, t);
  if (pointer) state.cursor = { x: round((pointer.x - cam.x) * k), y: round((pointer.y - cam.y) * k), s: round(Math.max(0.9, k) * pointer.press), o: round(pointer.opacity) };
  state.rings = ringsAt(take, t).map((ring) => ({ x: round((ring.x - cam.x) * k), y: round((ring.y - cam.y) * k), r: round(ring.radius * k), o: round(ring.opacity) }));
  const key = keyAt(take, t);
  if (key) state.key = { label: key.label, o: round(key.opacity) };
  let url = "";
  for (const change of take.urls) if (change.t <= t + 1e-6) url = change.url;
  state.url = addressOf(url);
  state.lock = /^https:/i.test(url);
  return state;
}

// How many frames a video of so many seconds has, counted from the seconds
// steps.json writes, as a step's frames are (see frameAt() in demo.js), so that
// the video holds the frame its last step ends on. Counted from the length
// itself it was one frame short of that for 7 lengths in 1,000.
const framesOf = (seconds, fps) => Math.max(1, Math.round((Math.round(seconds * 1000) / 1000) * fps));

// Draws every frame of the take and writes it to sink (startVideo), in
// order. background: the picture file look.backdrop draws, or a colour. tabs:
// how many drawing pages work at once.
async function renderVideo(chrome, take, { layout, look, background = "", zoom, dir, sink, log = () => {}, tabs: count = 0 }) {
  const regions = planCamera(take, { zoom });
  const total = framesOf(take.duration, take.fps);
  const jobs = [];
  const jobOf = new Array(total);
  let last = "";
  for (let i = 0; i < total; i++) {
    const state = stateAt(take, regions, layout, i / take.fps);
    const key = JSON.stringify(state);
    if (key !== last) jobs.push(state);
    last = key;
    jobOf[i] = jobs.length - 1;
  }
  log(`Drawing ${total} frames (${jobs.length} different)`);
  const page = path.join(dir, "compose.html");
  fs.writeFileSync(page, composeHtml(layout, look, take));
  const n = count || clamp(Math.floor(os.cpus().length / 3), 2, 4);
  const opened = [];
  const results = jobs.map(() => {
    let resolve;
    const promise = new Promise((r) => (resolve = r));
    return { promise, resolve };
  });
  let next = 0;
  let written = -1;
  let failure = null;
  const CHUNK = 12;
  const AHEAD = 150;
  try {
    for (let i = 0; i < n; i++) {
      const tab = await openTab(chrome, { width: WIDTH, height: HEIGHT, scale: 1, mobile: false, touch: false, agent: "desktop" }, { own: true });
      opened.push(tab);
      samePicture(background);
      await navigate(tab, pathToFileURL(page).href);
    }
    // Each page takes the next few frames in a row (they share pictures),
    // and stays at most AHEAD frames ahead of what ffmpeg has taken.
    const worker = async (tab) => {
      while (next < jobs.length && !failure) {
        const start = next;
        const end = Math.min(jobs.length, start + CHUNK);
        next = end;
        for (let j = start; j < end && !failure; j++) {
          while (j - (written < 0 ? 0 : jobOf[written]) > AHEAD && !failure) await new Promise((r) => setTimeout(r, 20));
          results[j].resolve(await drawFrame(tab, jobs[j], "jpeg"));
        }
      }
    };
    const stop = (err) => {
      failure = failure || err;
      for (const result of results) if (result) result.resolve(null);
    };
    const writer = async () => {
      for (let i = 0; i < total && !failure; i++) {
        const buffer = await results[jobOf[i]].promise;
        if (!buffer) break;
        await sink.write(buffer);
        written = i;
        if (i + 1 < total && jobOf[i + 1] !== jobOf[i]) results[jobOf[i]] = null;
      }
    };
    await Promise.all([...opened.map((tab) => worker(tab).catch(stop)), writer().catch(stop)]);
    if (failure) throw failure;
  } finally {
    for (const tab of opened) await closeTab(chrome, tab);
  }
  return { frames: total, drawn: jobs.length, regions };
}

// A whole JPEG: ffmpeg finds the frames in its input by their start and end
// markers, so a cut-off one would cost the video a frame.
const whole = (jpeg) => jpeg.length > 4 && jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg[jpeg.length - 2] === 0xff && jpeg[jpeg.length - 1] === 0xd9;

async function drawFrame(tab, state, format) {
  const { exceptionDetails } = await tab.send("Runtime.evaluate", { expression: `draw(${JSON.stringify(state)})`, awaitPromise: true }, 30_000);
  if (exceptionDetails) throw new Error(`a frame could not be drawn: ${exceptionDetails.text}`);
  for (let tries = 0; ; tries++) {
    const shot = await screenshot(tab, format === "png" ? { format: "png" } : { format: "jpeg", quality: 92, optimizeForSpeed: true }, 30_000);
    const image = Buffer.from(shot.data || "", "base64");
    if (format === "png" || whole(image)) return image;
    if (tries === 2) throw new Error("a frame came back from the browser cut off");
  }
}

// One frame as a PNG: the poster.
async function renderStill(chrome, take, { layout, look, background = "", zoom, dir, t }) {
  const regions = planCamera(take, { zoom });
  const page = path.join(dir, "compose.html");
  if (!fs.existsSync(page)) fs.writeFileSync(page, composeHtml(layout, look, take));
  const tab = await openTab(chrome, { width: WIDTH, height: HEIGHT, scale: 1, mobile: false, touch: false, agent: "desktop" }, { own: true });
  try {
    samePicture(background);
    await navigate(tab, pathToFileURL(page).href);
    return await drawFrame(tab, stateAt(take, regions, layout, t), "png");
  } finally {
    await closeTab(chrome, tab);
  }
}

module.exports = { pictureIsWhole, layoutOf, LOOKS, backdropOf, PICTURE_FILE, samePicture, checkBackdrop, lightnessOf, composeHtml, addressOf, frameAt, framesOf, stateAt, renderVideo, renderStill, WIDTH, HEIGHT };
