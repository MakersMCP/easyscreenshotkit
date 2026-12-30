"use strict";

// The GIF of a demo: its size, its colors, held to the page's own through the
// video too, and how the video is read for it, whatever becomes of the ffmpeg
// that reads it.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { makeGif, readFrames, startVideo, pickEncoder, gifIsWhole } = require("../skills/easyscreenshotkit/scripts/lib/ffmpeg");
const { gifNote } = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { missingOnCi, sh } = require("./helpers");
const { ffmpeg, tempDir } = require("./demo-helpers");

missingOnCi();
const noFfmpeg = { skip: !ffmpeg && "no ffmpeg installed", timeout: 120_000 };
const noScripts = { skip: process.platform === "win32" && "the stand-in for ffmpeg is a shell script", timeout: 60_000 };

// ffmpeg run to its end, which has to be a good one: what it wrote to stdout.
function made(args, input) {
  const r = spawnSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...args], { input, maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout;
}
// The first picture of a video or a GIF as red, green and blue, a video's read
// exactly by the colors it is written in.
const seen = (file, exact = "") => made(["-i", file, "-frames:v", "1", "-vf", `${exact}format=rgb24`, "-f", "rawvideo", "-"]);
const EXACT = "scale=flags=accurate_rnd+full_chroma_int:in_color_matrix=bt709:in_range=tv,";

test("the GIF is as wide and as smooth as its size takes, never under 480 pixels, and one that weighs more even so is made whole and says it", { ...noFfmpeg, timeout: 600_000 }, async () => {
  const root = tempDir();
  try {
    const page = path.join(root, "page.mp4");
    made(["-f", "lavfi", "-i", "testsrc=size=1920x1080:rate=30:duration=2", "-pix_fmt", "yuv420p", page]);
    const said = [];
    const quiet = await makeGif(ffmpeg, page, { dir: root, width: 1920, height: 1080, seconds: 2, log: (line) => said.push(line) });
    assert.deepEqual([quiet.width, quiet.height, quiet.fps, quiet.overBudget], [1700, 956, 25, false]);
    assert.ok(gifIsWhole(quiet.data) && quiet.bytes === quiet.data.length && quiet.bytes <= 5_000_000, String(quiet.bytes));
    assert.ok(said.includes("Drawing the GIF at 1700x956, 25 frames a second"), said.join("\n"));

    // Another picture in every frame, everywhere.
    const busy = path.join(root, "busy.mp4");
    made(["-f", "lavfi", "-i", "color=c=gray:size=960x540:rate=30:duration=0.8,noise=alls=90:allf=t:all_seed=7", "-pix_fmt", "yuv420p", busy]);
    const most = 400_000;
    const large = await makeGif(ffmpeg, busy, { dir: root, width: 960, height: 540, seconds: 0.8, most });
    assert.deepEqual([large.width, large.height, large.fps, large.overBudget], [480, 270, 8.3, true]);
    assert.ok(gifIsWhole(large.data) && large.bytes === large.data.length && large.bytes > most, String(large.bytes));
    // One that has more room is wider, and takes most of the five million bytes.
    const some = await makeGif(ffmpeg, busy, { dir: root, width: 960, height: 540, seconds: 0.8 });
    assert.ok(some.width > 480 && some.bytes > 4_000_000 && some.bytes <= 5_000_000 && !some.overBudget, `${some.width} ${some.bytes}`);

    // A video of one picture has none where the colors are looked for.
    const one = path.join(root, "one.mp4");
    made(["-i", page, "-frames:v", "1", "-pix_fmt", "yuv420p", one]);
    const short = await makeGif(ffmpeg, one, { dir: root, width: 1920, height: 1080, seconds: 1 / 30 });
    assert.ok(gifIsWhole(short.data) && short.width === 1700, String(short.width));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the note on a GIF larger than its size says how large it is and how wide", () => {
  assert.equal(gifNote({ overBudget: true, bytes: 7_260_000, width: 480 }), "demo.gif is 7.3 MB even at 480 px wide; a shorter demo makes a smaller GIF.");
  assert.equal(gifNote({ overBudget: false, bytes: 4_900_000, width: 1076 }), "");
});

// The frames come as JPEG, whose own colors are a level off at most. Without
// exact rounding a cream ground came out 3 and 4 levels dark in the video.
test("the colors of a page are its own in the video and in the GIF", noFfmpeg, async () => {
  const COLORS = [[250, 247, 243], [255, 255, 255], [0, 0, 0], [200, 50, 60], [20, 22, 33], [247, 239, 226], [30, 120, 220], [128, 128, 128], [33, 30, 23], [241, 241, 241]];
  const [W, H] = [96 * COLORS.length, 96];
  const flat = Buffer.alloc(3 * W * H);
  for (let p = 0; p < W * H; p++) flat.set(COLORS[Math.floor((p % W) / 96)], 3 * p);
  // The middle of each patch, against its color.
  const off = (px) => COLORS.map((color, k) => Math.max(...color.map((v, i) => Math.abs(px[3 * (48 * W + 96 * k + 48) + i] - v))));
  const root = tempDir();
  try {
    const jpeg = made(["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-i", "-", "-vf", "scale=flags=accurate_rnd+full_chroma_int+full_chroma_inp:out_color_matrix=bt601:out_range=full,format=yuvj420p", "-c:v", "mjpeg", "-q:v", "2", "-f", "image2pipe", "-"], flat);
    const video = path.join(root, "demo.mp4");
    const sink = startVideo(ffmpeg, video, { fps: 30, encoder: await pickEncoder(ffmpeg) });
    for (let n = 0; n < 10; n++) await sink.write(jpeg);
    await sink.end();
    const inVideo = off(seen(video, EXACT));
    assert.ok(Math.max(...inVideo) <= 2 && inVideo.reduce((a, b) => a + b) <= 10, `video: ${inVideo}`);
    const gif = path.join(root, "demo.gif");
    fs.writeFileSync(gif, (await makeGif(ffmpeg, video, { dir: root, width: W, height: H, seconds: 1 / 3 })).data);
    const inGif = off(seen(gif));
    assert.ok(Math.max(...inGif) <= 3 && inGif.reduce((a, b) => a + b) <= 12, `GIF: ${inGif}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A stand-in for ffmpeg, `script` in the shell, which has noted its own number.
// Its pictures are 2 by 2, twelve bytes each.
const SIZE = { width: 2, height: 2, delay: 4 };
function standIn(root, script) {
  const file = path.join(root, "ffmpeg");
  fs.writeFileSync(file, `#!/bin/sh\necho $$ > ${sh(path.join(root, "pid"))}\n${script}\n`, { mode: 0o755 });
  return file;
}
// Whether the stand-in is still running a moment later.
async function runsOn(root) {
  const pid = Number(fs.readFileSync(path.join(root, "pid"), "utf8"));
  for (let k = 0; k < 100; k++) {
    try {
      process.kill(pid, 0);
    } catch {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return true;
}

test("the video is read for the GIF as long as pictures are wanted, and the ffmpeg that reads it is stopped then, when it hands nothing over and when a picture cannot be taken", noScripts, async () => {
  const root = tempDir();
  const video = path.join(root, "in.mp4");
  const read = (file, each, more = {}) => readFrames(file, video, { ...SIZE, dir: root, ...more }, each);
  try {
    // Pictures without end, of which three are wanted: each in a buffer that
    // stays as it is until two more have come.
    const endless = standIn(root, "while :; do printf aaaaaaaaaaaabbbbbbbbbbbbcccccccccccc || exit 0; done");
    const got = [];
    await read(endless, (frame) => {
      got.push(frame);
      if (got.length === 3) assert.deepEqual(got.map(String), ["aaaaaaaaaaaa", "bbbbbbbbbbbb", "cccccccccccc"]);
      return got.length < 3;
    });
    assert.equal(got.length, 3);
    assert.equal(await runsOn(root), false, "stopped once no more was wanted");
    await assert.rejects(read(endless, () => { throw new Error("no room for it"); }), /^Error: no room for it$/);
    assert.equal(await runsOn(root), false, "stopped as a picture could not be taken");

    // One that says nothing.
    await assert.rejects(read(standIn(root, "printf aaaaaaaaaaaa; exec sleep 30"), () => true, { silent: 400 }), /^Error: ffmpeg could not read in\.mp4 for its GIF: it gave no picture in 0\.4 s$/);
    assert.equal(await runsOn(root), false, "stopped as it said nothing");
    // Slow is not silent: each picture is waited for anew.
    let n = 0;
    await read(standIn(root, "for i in 1 2 3 4 5 6 7 8; do printf aaaaaaaaaaaa; sleep 0.4; done"), () => Boolean(++n), { silent: 2_000 });
    assert.equal(n, 8);
    await assert.rejects(read(path.join(root, "no-such"), () => true), /^Error: ffmpeg could not read in\.mp4 for its GIF: spawn .*ENOENT/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a picture that takes its time to draw is waited for, though ffmpeg has long ended by then", noScripts, async () => {
  const root = tempDir();
  const video = path.join(root, "in.mp4");
  try {
    // Longer than an ffmpeg that hands nothing over is waited for, and one that has ended.
    const read = async (letters, most) => {
      const seen = [];
      let at = 0;
      await readFrames(standIn(root, `printf ${letters.replace(/./g, (c) => c.repeat(12))}`), video, { ...SIZE, dir: root, silent: 300 }, async (frame) => {
        assert.equal(at++, 0, "two at a time");
        await new Promise((resolve) => setTimeout(resolve, seen.length ? 20 : 1500));
        seen.push(String(frame));
        at--;
        return seen.length < most;
      });
      return seen;
    };
    const all = "abcdefghijkl";
    assert.deepEqual(await read(all, 99), Array.from(all, (c) => c.repeat(12)));
    assert.deepEqual(await read(all, 3), ["aaaaaaaaaaaa", "bbbbbbbbbbbb", "cccccccccccc"]);
    // Nor is that time taken for the silence of one that still runs.
    let n = 0;
    await readFrames(standIn(root, "printf aaaaaaaaaaaa; sleep 2.6; printf bbbbbbbbbbbb"), video, { ...SIZE, dir: root, silent: 2_000 }, async () => {
      if (!n++) await new Promise((resolve) => setTimeout(resolve, 2_500));
      return true;
    });
    assert.equal(n, 2);
    const own = new Error("its own");
    await assert.rejects(readFrames(standIn(root, "printf aaaaaaaaaaaa"), video, { ...SIZE, dir: root }, () => Promise.reject(own)), own);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a reading that ends well is one of whole pictures alone, and a program that ffmpeg's wrapper left running is not waited for", noScripts, async () => {
  const root = tempDir();
  const video = path.join(root, "in.mp4");
  const read = async (script) => {
    let n = 0;
    await readFrames(standIn(root, script), video, { ...SIZE, dir: root }, () => Boolean(++n));
    return n;
  };
  try {
    assert.equal(await read("printf aaaaaaaaaaaabbbbbbbbbbbb"), 2);
    await assert.rejects(read("printf aaaaaaaaaaaabbbb"), /: its last picture came cut short$/);
    await assert.rejects(read("printf aaaaaaaaaaaa; echo 'No space left on device' >&2; exit 1"), /^Error: ffmpeg could not read in\.mp4 for its GIF: No space left on device$/);
    await assert.rejects(makeGif(standIn(root, "exit 0"), video, { dir: root, width: 1920, height: 1080, seconds: 2 }), /^Error: ffmpeg could not read in\.mp4 for its GIF: it gave no picture$/);
    // Nor do its pipes, which it holds, keep the run from ending.
    const pipes = () => process.getActiveResourcesInfo().filter((one) => one === "PipeWrap").length;
    const before = pipes();
    const start = Date.now();
    assert.equal(await read("sleep 25 &\nprintf aaaaaaaaaaaabbbbbbbbbbbb"), 2);
    assert.ok(Date.now() - start < 15_000, `${Date.now() - start} ms`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(pipes(), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
