"use strict";

// ffmpeg, the one already on the machine, for the two encodings a demo
// needs: the drawn frames into an H.264 MP4, and the MP4 into a GIF small
// enough for a README. Nothing is downloaded.

const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const programs = require("./programs");
const { findProgram, wholePath } = require("./program");
const { timeLeft } = require("./time");
const { chunksOf } = require("./chunks");
const { fitGif, gifFile, rateText } = require("./gifsize");

// Where package managers put it, for an agent or app whose PATH is short.
const PLACES = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg", "/snap/bin/ffmpeg"];

const INSTALL = "brew install ffmpeg, sudo apt install ffmpeg, winget install ffmpeg";
const NEEDED = "The demo needs ffmpeg";
// Written out whole: a tool that runs the kit holds what it says it refuses
// with to the words of its code, as makersmcp does.
const MISSING = "The demo needs ffmpeg, and none was found. Install it (brew install ffmpeg, sudo apt install ffmpeg, winget install ffmpeg) or point FFMPEG_PATH at it.";

// How to get an ffmpeg that runs, for one FFMPEG_PATH names and for one
// found on the machine.
const FIX = {
  FFMPEG_PATH: "Point FFMPEG_PATH at an ffmpeg that runs, or unset it to use the one on PATH.",
  found: `Install ffmpeg (${INSTALL}), or point FFMPEG_PATH at one that runs.`,
};

// Where this run's ffmpeg is: { name, file, variable, value, where, fix,
// problem } (see programs.js), or null where there is none. FFMPEG_PATH is
// a whole path, or a name looked up on PATH, and a relative path in it is
// refused. Else the first ffmpeg in PATH's absolute folders this user may
// run, or the first thing by that name there, to say what is wrong with it,
// and only where PATH has nothing by that name, the one where a package
// manager puts it: never one in the folder the run starts in, which a
// relative entry of PATH stands for (programs.js lookOnPath). An
// FFMPEG_PATH that names the ffmpeg the run finds with it unset, as one a
// tool sets to what it found does, is told to install another: unset, it
// gives the same one.
function ffmpegPlace() {
  const named = programs.named("FFMPEG_PATH", { name: "ffmpeg", fix: FIX.FFMPEG_PATH });
  return named ? programs.orInstall(named, onMachine(), FIX.found) : onMachine();
}

// The ffmpeg the run finds with FFMPEG_PATH unset.
function onMachine() {
  const seen = programs.lookOnPath(programs.exe("ffmpeg"));
  const where = { name: "ffmpeg", where: "on PATH", fix: FIX.found };
  if (seen.file || seen.other) return programs.found(seen.file || seen.other, where);
  if (process.platform === "win32") return null;
  const file = PLACES.find((at) => programs.runnable(at));
  return file ? programs.found(file, { ...where, where: `in ${path.dirname(file)}` }) : null;
}

function findFfmpeg() {
  const place = ffmpegPlace();
  return place && !place.problem ? place.file : "";
}

// The ffmpeg a demo encodes with, before any work: one that is there and
// that this user may run, asked its version, so that one that cannot be
// started, or is no ffmpeg, stops the demo with what is wrong with it, where
// it ended in the system's words, as spawn /opt/ffmpeg EACCES, or said that
// it had no H.264 encoder. It has VERSION_MS to answer, two minutes, as the
// other kits give it, and as long again to list its encoders (see
// pickEncoder()): on a machine too busy or short of memory even one that
// works can take long, and one that gives no answer in that time is said to
// have given none, with the advice to run again. It had a minute to say its
// version and was then said to have been stopped as it started (SIGKILL),
// and 20 s to list its encoders and was then said to have no H.264 encoder,
// each with the advice to get another. Each wait ends with the run's own
// time (--timeout) too, and one that it cuts short says that time ran out,
// and to give more: a demo given a minute waited out the two minutes past
// it, then failed in words about the recording. limit: for a test.
const VERSION_MS = 120_000;

// How long ffmpeg is waited for: `limit`, or what is left of the run's time
// when that is less (cut).
function waitFor(limit) {
  const left = Math.floor(timeLeft());
  return left < limit ? { ms: Math.max(1, left), cut: true } : { ms: limit, cut: false };
}

// The error for an ffmpeg, found at `place`, that gave no answer when asked
// `what` in the wait it had: `limit` ms, or what was left of the run's time.
function late(place, what, limit, wait) {
  if (wait.cut) return new Error(`time ran out while ffmpeg was asked ${what}; give more with --timeout`);
  const time = limit === VERSION_MS ? "two minutes" : `${limit / 1000} s`;
  return new Error(`${NEEDED}, and ${programs.told(place, `a program that gave no answer in ${time} when asked ${what}, as even one that works can on a machine too busy or short of memory`, { fix: false })} Run the demo again.`);
}

async function ffmpegReady(limit = VERSION_MS) {
  const place = ffmpegPlace();
  if (!place) throw new Error(MISSING);
  if (place.problem) throw new Error(`${NEEDED}, and ${programs.told(place, place.problem)}`);
  programs.remember(place);
  const wait = waitFor(limit);
  let result;
  try {
    result = await run(place.file, ["-hide_banner", "-version"], { timeout: wait.ms });
  } catch (err) {
    if (programs.SHORT[err.code]) throw new Error(`${NEEDED}, and ${place.file} could not be started: ${programs.SHORT[err.code]}.`);
    throw new Error(`${NEEDED}, and ${programs.told(place, programs.explain(place.file, { error: err }))}`);
  }
  if (result.late) throw late(place, "its version", limit, wait);
  if (!result.signal && result.code === 0 && /^ffmpeg version \S/m.test(result.stdout)) return place.file;
  // A file that is no program of this system, as a text file with no #!
  // line the shell ran to its end, is said to be what it is.
  const what = programs.whatItIs(programs.kindOf(place.file)) || programs.explain(place.file, result, { none: 'a program that printed no "ffmpeg version" line when asked its version, so it is not ffmpeg' });
  throw new Error(`${NEEDED}, and ${programs.told(place, what)}`);
}

// The ffmpeg processes this process has going, for a stop to kill.
const children = new Set();

function track(child) {
  children.add(child);
  const done = () => children.delete(child);
  child.on("close", done);
  child.on("error", done);
  return child;
}

// Kills an ffmpeg, and on Windows all it started with it: the ffmpeg.exe that
// Chocolatey puts on PATH starts the real one, which went on writing the video
// without it. One that has ended is left, as its number can be another's by
// then.
function killChild(child) {
  try {
    const taskkill = process.platform === "win32" && child.exitCode === null && child.signalCode === null && child.pid && findProgram("taskkill");
    if (!taskkill || spawnSync(taskkill, ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 5_000, env: wholePath(process.env) }).status !== 0) child.kill("SIGKILL");
  } catch {
    // Gone already.
  }
}

// Kills every ffmpeg still going, at once. Returns how many there were.
function killChildren() {
  const count = children.size;
  for (const child of children) killChild(child);
  children.clear();
  return count;
}

// Runs ffmpeg to its end, in the folder `cwd` when given: { code, signal,
// stdout, stderr }, and late when it was still running after `timeout` ms
// and was killed. A program that a wrapper script started and left running
// can hold the output open after the script itself has ended: what was
// read is taken EXIT_GRACE_MS after the end, or once `timeout` ms are up if
// that comes first, and the leftover is not waited on. It was, whenever the
// script ended before the limit, and a script that had answered at once
// was then said to have given no answer in that time, or held the demo for
// as long as its leftover ran. The output is let go of then, so the
// leftover does not hold the run's own process either.
const EXIT_GRACE_MS = 1_000;

// The environment ffmpeg starts with: PATH's absolute folders alone, as every
// program the kit starts gets them (program.js wholePath()), so a wrapper
// script that starts a program by its name finds none in the folder it starts
// in; and no colour in what it says, whatever the machine's own asks for: with
// AV_LOG_FORCE_COLOR set, the last line of an ffmpeg that failed was the code
// that ends a colour, and 0.2.1 gave that in place of its reason.
const itsEnv = () => ({ ...wholePath(process.env), NO_COLOR: "1", AV_LOG_FORCE_NOCOLOR: "1" });

function run(binary, args, { timeout = 600_000, cwd = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const child = track(spawn(binary, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: itsEnv() }));
    let stdout = "";
    let stderr = "";
    let late = false;
    // { code, signal } once the program itself has ended.
    let ended = null;
    let grace = null;
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      // The result taken, the pipes go: a leftover holding them kept the
      // run's process from exiting until it ended, the run over.
      for (const stream of [child.stdout, child.stderr]) if (stream) stream.destroy();
      resolve(result);
    };
    // With no file descriptor left for them Node makes no pipes, and the
    // error that says why comes a moment later.
    if (child.stdout) child.stdout.on("data", (d) => (stdout += d));
    if (child.stderr) child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-20_000)));
    const timer = setTimeout(() => {
      if (ended) return done({ ...ended, stdout, stderr });
      late = true;
      killChild(child);
    }, timeout);
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      reject(err);
    });
    child.on("exit", (code, signal) => {
      ended = { code, signal };
      if (late) return done({ code, signal, stdout, stderr, late });
      grace = setTimeout(() => done({ code, signal, stdout, stderr }), EXIT_GRACE_MS);
    });
    child.on("close", (code, signal) => done({ ...(ended || { code, signal }), stdout, stderr, ...(late ? { late } : {}) }));
  });
}

// What ffmpeg said last. ffmpeg 4 can end on a line with no reason in it
// ("Error initializing output stream 0:0 --"), the reason being on the line
// before.
function lastLine(text) {
  const lines = String(text).trim().split("\n").filter(Boolean);
  const last = lines[lines.length - 1];
  return (/--$/.test(last || "") && lines[lines.length - 2]) || last || "no message";
}

// ffmpeg 4 only logs a file it could not finish, on a full disk as it
// writes the end of the file, and exits with 0: -xerror makes it fail, and
// the file itself is read before a run counts it as made.
const CUT_SHORT = "the file came out cut short (the disk, or your disk quota, may be full)";

// Whether data is a whole GIF, block by block: its blocks lead up to the
// trailer that ends the file. A GIF cut anywhere has none there.
function gifIsWhole(data) {
  if (data.length < 13 || !/^GIF8[79]a$/.test(data.toString("latin1", 0, 6))) return false;
  let at = 13;
  if (data[10] & 0x80) at += 3 << ((data[10] & 7) + 1);
  const subBlocks = () => {
    for (;;) {
      if (at >= data.length) return false;
      const size = data[at++];
      if (!size) return true;
      at += size;
    }
  };
  for (;;) {
    if (at >= data.length) return false;
    const kind = data[at++];
    if (kind === 0x3b) return at === data.length;
    if (kind === 0x21) {
      at++;
      if (!subBlocks()) return false;
    } else if (kind === 0x2c) {
      if (at + 9 > data.length) return false;
      const flags = data[at + 8];
      at += 9;
      if (flags & 0x80) at += 3 << ((flags & 7) + 1);
      at++;
      if (!subBlocks()) return false;
    } else return false;
  }
}

// The contents of the first box of that type among the boxes in data, or
// null.
function boxIn(data, type) {
  for (let at = 0; at + 8 <= data.length; ) {
    const length = data.readUInt32BE(at);
    if (length < 8 || at + length > data.length) return null;
    if (data.toString("latin1", at + 4, at + 8) === type) return data.subarray(at + 8, at + length);
    at += length;
  }
  return null;
}

// The frames an MP4's index says it holds, the first track's, or 0 for a
// file that is cut short or has no index: its boxes run exactly to its end,
// and one of them is the index, which ffmpeg writes last.
function mp4Frames(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const { size } = fs.fstatSync(fd);
    const read = (at, length) => {
      const buffer = Buffer.alloc(length);
      return buffer.subarray(0, fs.readSync(fd, buffer, 0, length, at));
    };
    let moov = null;
    for (let at = 0; at < size; ) {
      const head = read(at, 16);
      if (head.length < 8) return 0;
      let length = head.readUInt32BE(0);
      let skip = 8;
      if (length === 1) {
        if (head.length < 16) return 0;
        length = Number(head.readBigUInt64BE(8));
        skip = 16;
      } else if (length === 0) length = size - at;
      if (length < skip || at + length > size) return 0;
      if (head.toString("latin1", 4, 8) === "moov") moov = read(at + skip, length - skip);
      at += length;
    }
    let inside = moov;
    for (const type of ["trak", "mdia", "minf", "stbl", "stsz"]) inside = inside && boxIn(inside, type);
    return inside && inside.length >= 12 ? inside.readUInt32BE(8) : 0;
  } catch {
    return 0;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// The H.264 encoder this ffmpeg has, best first: x264 where it is built in
// (Homebrew, most Linux packages), the Mac's own, then Cisco's and
// Windows' own. No B-frames: with them the file starts two frames late
// behind an edit list, and a tool that reads frames without it would be
// two frames off steps.json. Without them the file is about 6% bigger.
// x264 gets ENCODE_THREADS threads: given none, it takes a number of its
// own by the cores it sees, and its memory grows with them. With ffmpeg
// 8.0.1 on 24 cores the kit's encode of 10 s of 1920x1080 frames of noise,
// the hardest a page can give, took 1,211 MB at most in 9 s, and with 4
// threads 554 MB in 33 s.
const ENCODE_THREADS = 4;

async function pickEncoder(binary, limit = VERSION_MS) {
  const wait = waitFor(limit);
  const { stdout, late: slow } = await run(binary, ["-hide_banner", "-encoders"], { timeout: wait.ms });
  if (slow) throw late(programs.places.get(binary) || { name: "ffmpeg", file: binary, where: "", fix: "" }, "its encoders", limit, wait);
  const has = (name) => new RegExp(`^\\s*V\\S*\\s+${name}\\s`, "m").test(stdout);
  if (has("libx264")) return { name: "libx264", args: ["-c:v", "libx264", "-threads", String(ENCODE_THREADS), "-preset", "medium", "-crf", "18", "-profile:v", "high", "-bf", "0"] };
  if (has("h264_videotoolbox")) return { name: "h264_videotoolbox", args: ["-c:v", "h264_videotoolbox", "-b:v", "14M", "-profile:v", "high", "-bf", "0"] };
  if (has("libopenh264")) return { name: "libopenh264", args: ["-c:v", "libopenh264", "-b:v", "14M"] };
  if (has("h264_mf")) return { name: "h264_mf", args: ["-c:v", "h264_mf", "-b:v", "14M"] };
  return null;
}

// A run's file as ffmpeg's command line names it, for an ffmpeg started in
// the folder dir: as that folder has it. Every user of the machine can read
// a command line, and the whole path holds the name of the folder the run
// builds its files in, which is for this user alone to know (WORK in
// outdir.js). A script that stands in for ffmpeg may go to another folder
// before it starts the program, so it is given the whole path, as every
// ffmpeg was until 0.2.0, and so is one on Windows, where a program starts in
// no folder of a path past 258 characters. ffmpeg writes no video and no GIF
// over a file that is there (-n), whatever such a path leads to.
const byWhole = (binary) => process.platform === "win32" || Boolean(programs.kindOf(binary).script);
const nameFor = (binary, file, dir) => (byWhole(binary) ? file : path.relative(dir, file));

// An MP4 written from JPEG frames piped in one after the other. The frames
// are sRGB; the video is tagged BT.709, which players expect of HD. The flags
// have ffmpeg turn one into the other exactly: without them a cream ground of
// 250, 247, 243 was 247, 246, 239 in the video, and white 253, 255, 255. It has
// no title: until 0.2.0 the site's name was its title, given to ffmpeg as
// -metadata title=<name> demo, where every user of the machine could read
// what the site wrote in its og:site_name or its title in /proc (the
// injection audit's esk-ffmpeg-title, D8 of the I2 design), and an
// ffmetadata file would be an input the hosted service's ffmpeg does not
// take. Its comment is the kit's own words; steps.json's site and
// poster.png's text name the site. Returns {write(buffer), end()}; both
// wait for ffmpeg.
function startVideo(binary, file, { fps, encoder }) {
  const dir = path.dirname(file);
  const child = track(spawn(
    binary,
    [
      "-hide_banner", "-loglevel", "error", "-xerror", "-n",
      "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
      "-vf", "scale=in_range=full:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709:flags=bicubic+accurate_rnd+full_chroma_int+full_chroma_inp,format=yuv420p",
      ...encoder.args,
      "-r", String(fps),
      "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
      "-movflags", "+faststart",
      "-metadata", "comment=Recorded with easyscreenshotkit",
      nameFor(binary, file, dir),
    ],
    { stdio: ["pipe", "ignore", "pipe"], env: itsEnv(), ...(byWhole(binary) ? {} : { cwd: dir }) },
  ));
  let stderr = "";
  let failed = null;
  let written = 0;
  child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-20_000)));
  const closed = new Promise((resolve) => {
    child.on("error", (err) => {
      failed = err;
      resolve(-1);
    });
    child.on("close", resolve);
  });
  child.stdin.on("error", () => {});
  return {
    async write(buffer) {
      if (failed || child.exitCode !== null || child.signalCode !== null) throw new Error(`ffmpeg stopped: ${failed ? failed.message : lastLine(stderr)}`);
      written++;
      // An ffmpeg that stops while its input is full never drains it.
      if (!child.stdin.write(buffer)) await Promise.race([new Promise((resolve) => child.stdin.once("drain", resolve)), closed]);
    },
    async end() {
      child.stdin.end();
      const code = await closed;
      if (code !== 0) throw new Error(`ffmpeg could not write ${path.basename(file)}: ${failed ? failed.message : lastLine(stderr)}`);
      if (mp4Frames(file) !== written) throw new Error(`ffmpeg could not write ${path.basename(file)}: ${CUT_SHORT}`);
    },
    kill() {
      killChild(child);
    },
  };
}

// The GIF, for a README: as wide and as smooth as GIF_MOST bytes take (see
// gifsize.js), drawn from the finished MP4. At 8.3 frames a second (GIF_SLOWEST,
// in hundredths of a second) it is 480 pixels wide at least, where the words of a
// page can still be read: a long or busy demo's that weighs more even so is made
// all the same, and the run says how large it is.
const GIF_MOST = 5_000_000;
const GIF_SLOWEST = 12;

async function makeGif(binary, video, { dir, width, height, seconds, most = GIF_MOST, log }) {
  // The first reading looks for the colors, in a picture every fifth of a second at
  // most: a video of one picture can have none there. Any later one has some.
  let readings = 0;
  const frames = async (size, each) => {
    let some = readings++ === 0;
    await readFrames(binary, video, { ...size, dir }, (frame) => {
      some = true;
      return each(frame);
    });
    if (!some) throw new Error(`ffmpeg could not read ${path.basename(video)} for its GIF: it gave no picture`);
  };
  const made = await fitGif({ width, height, seconds, most, slowest: GIF_SLOWEST, whole: true, frames, log });
  const data = gifFile(made);
  return { data, width: made.width, height: made.height, fps: Number(rateText(made.delay)), bytes: data.length, overBudget: made.over };
}

// Reads `video` for its GIF: each(frame) gets a picture for every `delay`
// hundredths of a second, `width` by `height`, red, green and blue in a buffer
// that stays as it is until two more have come, and answers false once it needs
// no more. What it answers is waited for, and ffmpeg waits with it, so that a
// picture that takes long to draw is drawn in pieces, between which a signal is
// heard. The colors are read as startVideo() writes them, whatever the file
// says of them. The video is decoded with GIF_THREADS threads: given none,
// ffmpeg takes one more than the cores it counts, each with frames of its own.
// An ffmpeg that hands nothing over for `silent` ms is stopped, and one that has
// ended while a program it left running holds its output is not waited for, as in
// run().
const GIF_THREADS = 2;

function readFrames(binary, video, { width, height, delay, dir, silent = VERSION_MS }, each) {
  const what = `ffmpeg could not read ${path.basename(video)} for its GIF`;
  const filter = `fps=100/${delay},scale=${width}:${height}:flags=lanczos+accurate_rnd+full_chroma_int:in_color_matrix=bt709:in_range=tv,format=rgb24`;
  const args = ["-hide_banner", "-loglevel", "error", "-xerror", "-threads", String(GIF_THREADS), "-i", nameFor(binary, video, dir), "-vf", filter, "-f", "rawvideo", "pipe:1"];
  return new Promise((resolve, reject) => {
    const child = track(spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"], env: itsEnv(), ...(byWhole(binary) ? {} : { cwd: dir }) }));
    const size = 3 * width * height;
    const ring = [0, 1, 2].map(() => Buffer.allocUnsafe(size));
    let at = 0;
    let have = 0;
    let stderr = "";
    // { code } once the program itself has ended.
    let ended = null;
    let timer = null;
    // While a picture is with `each`, when nothing is waited for.
    let busy = false;
    let settled = false;
    const settle = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!ended) killChild(child);
      for (const stream of [child.stdout, child.stderr]) if (stream) stream.destroy();
      if (err) reject(err);
      else resolve();
    };
    const over = () => settle(ended.code !== 0 ? new Error(`${what}: ${lastLine(stderr)}`) : have ? new Error(`${what}: its last picture came cut short`) : null);
    const wait = () => {
      clearTimeout(timer);
      if (!settled && !busy) timer = setTimeout(() => (ended ? over() : settle(new Error(`${what}: it gave no picture in ${silent / 1000} s`))), ended ? EXIT_GRACE_MS : silent);
    };
    const take = async () => {
      for await (const chunk of chunksOf(child.stdout)) {
        busy = true;
        clearTimeout(timer);
        for (let from = 0; from < chunk.length && !settled; ) {
          const some = Math.min(size - have, chunk.length - from);
          chunk.copy(ring[at], have, from, from + some);
          have += some;
          from += some;
          if (have < size) break;
          have = 0;
          if ((await each(ring[at])) === false) return settle();
          at = (at + 1) % ring.length;
        }
        busy = false;
        wait();
      }
    };
    const taken = (child.stdout ? take() : Promise.resolve()).catch(settle);
    if (child.stderr) child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-20_000)));
    child.on("error", (err) => settle(new Error(`${what}: ${err.message}`)));
    child.on("exit", (code) => {
      ended = { code };
      wait();
    });
    child.on("close", (code) => {
      ended = ended || { code };
      // The last pictures can still be with `each`.
      taken.then(over);
    });
    wait();
  });
}

module.exports = { findFfmpeg, ffmpegReady, pickEncoder, startVideo, makeGif, readFrames, gifIsWhole, mp4Frames, run, killChildren, MISSING, VERSION_MS, ENCODE_THREADS, GIF_THREADS };
