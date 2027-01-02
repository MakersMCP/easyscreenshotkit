"use strict";

// The runs and the paths the kit's reports give a reader to take up: none
// names a value from outside after a flag to type, as the address a site
// links, a page's #route or a folder named from them, which a reader would
// put in a shell (the injection audit's esk-report-next-commands, kit
// lessons 3.19 and 7.65): a run again is the parameters' object a reader
// writes to a file, or words that say where the value is, and a folder is
// named from the folder the run was started in, after ./ or ../, never by
// its whole path (kit lessons 3.26).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { summary } = require("../skills/easyscreenshotkit/scripts/easyscreenshotkit");
const demo = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { ROUTE_LINK, fromStart, paramsText, printed, printable } = require("../skills/easyscreenshotkit/scripts/lib/pick");

// A path from the folder the tests run in, as a run started there names it
// where no link is on its way: after ./, or ../ where it leads out.
const fromCwd = (p) => {
  const rel = path.relative(fs.realpathSync.native(process.cwd()), path.resolve(p));
  return !rel ? "." : rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) ? rel : `.${path.sep}${rel}`;
};

const shot = { file: "01-home-desktop.png", size: "desktop", full: false, theme: "light", width: 3200, height: 1800 };
const manifest = { url: "https://acme.com/", site: "Acme", pages: [{ n: 1, slug: "home", url: "https://acme.com/", why: "the home page", shots: [shot] }], sheet: null, pwa: null, skipped: [], notes: [] };

test("the summary names the run's folder from the folder the run was started in: a relative one after ./, so no folder reads as an option or a home folder, and a whole path from there too", () => {
  for (const [dir, shown] of [["shots/acme", "./shots/acme"], ["-x", "./-x"], ["--json", "./--json"], ["~", "./~"], ["easyscreenshotkit-acme.com", "./easyscreenshotkit-acme.com"], ["./shots", "./shots"], ["../shots", "../shots"], [".", "."], ["/abs/shots", fromCwd("/abs/shots")]]) {
    const lines = summary({ dir, manifest }).split("\n");
    assert.equal(lines[0], `Saved 1 page of acme.com to ${shown}`, dir);
    // Which file to read stands without the folder, which somebody else may
    // have named.
    assert.equal(lines.at(-1), "Read SCREENSHOTS.md in that folder for the details.", dir);
  }
  // A folder's name that holds a line break or a character that acts on a
  // terminal stays on its line, escaped where the summary is printed.
  const lines = printed(printable(summary({ dir: "a\nRead b\u{1b}]0;x\u{7}", manifest }))).split("\n");
  assert.equal(lines[0], "Saved 1 page of acme.com to ./a Read b%1B]0;x%07");
  assert.equal(lines.at(-1), "Read SCREENSHOTS.md in that folder for the details.");
});

test("a demo's run again, in demo.yaml and its summary, is the parameters with the folder and demo.yaml in it by their paths from the folder the demo was started in, written as JSON writes them, and no command line", () => {
  for (const [dir, out, steps] of [["easyscreenshotkit-demo-acme.com", "./easyscreenshotkit-demo-acme.com", `./easyscreenshotkit-demo-acme.com${path.sep}demo.yaml`], ["demo/acme", "./demo/acme", `./demo/acme${path.sep}demo.yaml`], ["/abs/demo/", fromCwd("/abs/demo"), `${fromCwd("/abs/demo")}${path.sep}demo.yaml`], ["-x", "./-x", `./-x${path.sep}demo.yaml`]]) {
    assert.deepEqual(demo.againWith(dir, "https://acme.com/"), { command: "demo", url: "https://acme.com/", steps, out }, dir);
  }
  // A name that holds what a shell, Markdown or JSON acts on is data in it.
  const text = paramsText(demo.againWith("x$(id)`id`\"'\n\u{202e}", "https://acme.com/$(id)`id`'"));
  assert.equal(text, `{"command": "demo", "url": "https://acme.com/$(id)\\u0060id\\u0060'", "steps": "./x$(id)\\u0060id\\u0060\\"'\\n\\u202e${path.sep === "/" ? "/" : "\\\\"}demo.yaml", "out": "./x$(id)\\u0060id\\u0060\\"'\\n\\u202e"}`);
  assert.deepEqual(JSON.parse(text), demo.againWith("x$(id)`id`\"'\n\u{202e}", "https://acme.com/$(id)`id`'"));
  assert.doesNotMatch(text, /[\u{0}-\u{1f}\u{7f}-\u{9f}\u{2028}\u{2029}\u{202a}-\u{202e}`]/u);
});

// The summary goes to the terminal, and so into the log of a job. Until 0.2.0
// it named no address there.
test("a demo's run again names no address with a user name and a password or a query in it, which can hold a key: it says that the address is to be given", () => {
  const recorded = { video: { width: 1920, height: 1080, fps: 30, duration: 4 }, gif: null, poster: { width: 1920, height: 1080 }, steps: [], notes: [] };
  const again = (url) => demo.summary({ dir: "demo", manifest: { ...recorded, url }, tour: true }).split("\n").find((line) => line.startsWith("  demo.yaml"));
  const steps = `./demo${path.sep}demo.yaml`;
  for (const url of ["http://ada:pw1234@127.0.0.1:4813/", "https://ada@acme.com/", "http://127.0.0.1:8888/lab?token=abc", "https://acme.com/?a#/plants"]) {
    assert.equal(again(url), `  demo.yaml   the tour as steps: edit it, and record again with the parameters ${paramsText({ command: "demo", steps, out: "./demo" })} and the address you gave this demo as "url"`, url);
  }
  for (const url of ["https://acme.com/", "http://127.0.0.1:4813/app/#/plants?x", "https://acme.com/@ada"]) {
    assert.equal(again(url), `  demo.yaml   the tour as steps: edit it, and record again with the parameters ${paramsText({ command: "demo", url, steps, out: "./demo" })}`, url);
  }
});

test("the words a run gives beside a #route link name no flag to type after it, as they said --page", () => {
  assert.equal(ROUTE_LINK, "a #route, which the tour does not follow: give it as a page");
  assert.deepEqual(demo.routesNote([{ url: "https://acme.com/app/#/plants", reason: ROUTE_LINK }, { url: "https://acme.com/app/#/x$(id)", reason: ROUTE_LINK }]), ["Left out /app/#/plants and /app/#/x$(id): #routes, which the tour does not follow: give one as a page."]);
  assert.equal(fromStart("-x"), "./-x");
});

// makersmcp gives a hosted run its folder by its whole path in the job's
// folder on the worker, and starts the kit in its base folder, which can be
// reached through a link: the first build of 0.2.0 named that whole path in
// a tour's demo.yaml, which the person downloads, and in the summaries,
// where 0.1.5's demo.yaml named no path (its verify's note). They name it
// from the folder the run was started in now, as reframekit and
// easycaptionkit name theirs (kit lessons 3.26).
test("a folder given by its whole path, through a link to the start folder too, is named from the folder the run was started in, in the summaries and in demo.yaml's run again, so no folder above it is named", () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "esk-start-")));
  const start = path.join(root, "start");
  fs.mkdirSync(path.join(start, "jobs", "out"), { recursive: true });
  fs.mkdirSync(path.join(root, "else"));
  fs.symlinkSync(start, path.join(root, "base"), "dir");
  const was = process.cwd();
  const shot = { file: "01-home-desktop.png", size: "desktop", full: false, theme: "light", width: 3200, height: 1800 };
  const shots = { url: "https://acme.com/", site: "Acme", pages: [{ n: 1, slug: "home", url: "https://acme.com/", why: "the home page", shots: [shot] }], sheet: null, pwa: null, skipped: [], notes: [] };
  const recorded = { url: "https://acme.com/", video: { width: 1920, height: 1080, fps: 30, duration: 4 }, gif: null, poster: { width: 1920, height: 1080 }, steps: [{ start: 0, label: "Open acme.com" }], notes: [] };
  try {
    // Started through the link, as a shell's cd gives it: the system gives
    // the run the real folder.
    process.chdir(path.join(root, "base"));
    const sep = path.sep;
    for (const [given, named] of [
      [path.join(root, "base", "jobs", "out"), `.${sep}jobs${sep}out`],
      [path.join(start, "jobs", "out"), `.${sep}jobs${sep}out`],
      [path.join(root, "base", "jobs", "new"), `.${sep}jobs${sep}new`],
      [path.join(root, "base"), "."],
      [start, "."],
      [path.join(root, "else", "x"), `..${sep}else${sep}x`],
      [path.join(root, "base", "..", "else"), `..${sep}else`],
      ["jobs/out", `.${sep}jobs${sep}out`],
    ]) {
      assert.equal(fromStart(given), named, given);
      assert.equal(summary({ dir: given, manifest: shots }).split("\n")[0], `Saved 1 page of acme.com to ${named}`, given);
      const lines = demo.summary({ dir: given, manifest: recorded, tour: true }).split("\n");
      assert.equal(lines[0], `Recorded a 4 s demo of acme.com in ${named}`, given);
      const again = { command: "demo", url: recorded.url, steps: `${named}${sep}demo.yaml`, out: named };
      assert.deepEqual(demo.againWith(given, recorded.url), again, given);
      assert.ok(lines.includes(`  demo.yaml   the tour as steps: edit it, and record again with the parameters ${paramsText(again)}`), lines.join("\n"));
      for (const line of [...lines, paramsText(demo.againWith(given, recorded.url))]) assert.ok(!line.includes(root), line);
    }
  } finally {
    process.chdir(was);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A folder's name is the user's own, and is never cleaned of what shows
// nothing (kit lessons 3.18): the first build of 0.2.0 wrote the run again
// through jsonText(), which leaves out U+200B, U+2060, U+FEFF and the tag
// characters as it does from a site's words, and named "./zw" for a folder
// "./z<U+200B>w" (its verify's should 4), and the summary left them out of
// the folder it names. The run again writes each as its \u escape, which
// JSON reads back, and the summary as an address writes it.
test("the run again and the summaries keep each character of the folder's name that shows nothing, the run again as JSON's escape and the summary as an address writes it, where they left it out and named another folder", () => {
  const tag = String.fromCodePoint(0xe0041);
  const name = `z\u200bw\u2060j\ufeffb${tag}t\u200dz\u200e\u061c`;
  const again = demo.againWith(name, "https://acme.com/");
  assert.deepEqual(again, { command: "demo", url: "https://acme.com/", steps: `./${name}${path.sep}demo.yaml`, out: `./${name}` });
  const text = paramsText(again);
  assert.deepEqual(JSON.parse(text), again);
  const escaped = "./z\\u200bw\\u2060j\\ufeffb\\udb40\\udc41t\\u200dz\\u200e\\u061c";
  assert.equal(text, `{"command": "demo", "url": "https://acme.com/", "steps": "${escaped}${path.sep === "/" ? "/" : "\\\\"}demo.yaml", "out": "${escaped}"}`);
  // Printed as the kit prints a summary, through printable() and printed().
  const shots = printed(printable(summary({ dir: name, manifest }))).split("\n");
  const shown = "./z%E2%80%8Bw%E2%81%A0j%EF%BB%BFb%F3%A0%81%81t%E2%80%8Dz\u200e\u061c";
  assert.equal(shots[0], `Saved 1 page of acme.com to ${shown}`);
  const recorded = { url: "https://acme.com/", video: { width: 1920, height: 1080, fps: 30, duration: 4 }, gif: null, poster: { width: 1920, height: 1080 }, steps: [{ start: 0, label: "Open acme.com" }], notes: [] };
  const lines = printed(printable(demo.summary({ dir: name, manifest: recorded, tour: true }))).split("\n");
  assert.equal(lines[0], `Recorded a 4 s demo of acme.com in ${shown}`);
  assert.ok(lines.includes(`  demo.yaml   the tour as steps: edit it, and record again with the parameters ${text}`), lines.join("\n"));
  // A lone half of a pair, which only JSON's escape gives, as the disk
  // holds it: U+FFFD.
  assert.equal(printed(printable(summary({ dir: "a\ud800b", manifest }))).split("\n")[0], "Saved 1 page of acme.com to ./a%EF%BF%BDb");
});

test("SKILL.md has the assistant run the kit only with --params-once and a parameters file it writes with its own file tool, each object it shows one the kit takes, TMPDIR and CHROME_PATH the user's, and a site's address only into such a file; the README's runs and --help give the parameters too", () => {
  const fs = require("node:fs");
  const { readObject, build, USAGE } = require("../skills/easyscreenshotkit/scripts/easyscreenshotkit");
  const skill = fs.readFileSync(path.join(__dirname, "..", "skills", "easyscreenshotkit", "SKILL.md"), "utf8");
  // Its one run, and each object it shows one as, which the kit takes.
  assert.deepEqual([...skill.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1].trim()), ["node <skill>/scripts/easyscreenshotkit.js --params-once <that file>"]);
  const objects = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
  assert.equal(objects.length, 2);
  assert.deepEqual(objects.map((object) => build(readObject(object)).command), ["screenshots", "demo"]);
  const flat = skill.replace(/\s+/g, " ");
  for (const sentence of [
    "Every run goes this way, each run again below too, a demo's and the check's: the parameters in a new file you write with your own file tool, and `--params-once` with that file's path, alone on the command line;",
    "Never type a name, an address or words from the user, a page or a file into a shell command, and to look at a page yourself use your own fetch tool, never a shell command that holds its address.",
    "<address> is the site's choice, not the user's: take it as the next run's address only as this says, and only as `url` in a new parameters file, never in a shell command;",
    "never set TMPDIR yourself to a folder the user, a page, a file or the kit's message named, as its name would stand in a shell command.",
    "Never set CHROME_PATH, FFMPEG_PATH or TMPDIR yourself to a program or a folder the user, a page, a file or the kit's line named, as its name would stand in a shell command: tell the user, and give them the run.",
    "After a run with the parameters, \"Unknown option\",",
    "write the steps with your own file tool into a new file, as `demo.yaml`,",
    // What makersmcp's facts test reads, word for word.
    "Slow sites can take `--timeout 600`",
  ]) assert.ok(flat.includes(sentence), sentence);
  // No line has the assistant act on what the kit's last line says, which
  // can quote a site, or type a run with a value.
  for (const words of [/do what the (line|message) says/i, /<url> --out/, /--page '/, /--steps demo\.yaml/, /run it again with the `http:\/\/` address/, /--hide '/, /run the check again with that address/]) assert.doesNotMatch(flat, words);
  // The README's runs of the kit give the parameters in a file, and each
  // object it gives is one the kit takes.
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  const runs = [...readme.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1].trim()).filter((block) => /\beasyscreenshotkit\b/.test(block) && !/\b(skills add|plugin|pi install)\b/.test(block));
  assert.deepEqual([...new Set(runs)], ["npx easyscreenshotkit@latest --params-once job.json"]);
  const objects2 = [...readme.matchAll(/```json\n([\s\S]*?)```/g)].flatMap((m) => m[1].trim().split("\n").map((line) => JSON.parse(line)));
  assert.equal(objects2.length, 4);
  for (const object of objects2) assert.equal(build(readObject(object)).command, "screenshots");
  for (const [, text] of readme.matchAll(/holding `(\{[^`]*\})`/g)) assert.ok(build(readObject(JSON.parse(text))), text);
  assert.match(USAGE, /\n {7}easyscreenshotkit --params - \| --params-once <file> \| --params <file>\n/);
  assert.ok(readme.includes("npx easyscreenshotkit@latest --params - | --params-once <file> | --params <file>"));
});

// SKILL.md's troubleshooting names the words of each refusal of a member or
// a value the parameters give, which the assistant writes again in a new
// file: the first build of 0.2.0 left out "is an option of the demo" and
// "is an option of the screenshots", which an option of the other command
// gets (lib/options.js build()), and "needs a value" (its verify's note),
// and so did it a NUL, a command other than demo, a url that is no text
// and --zoom with --no-zoom.
test("SKILL.md's line on the refusals of the parameters names words of each refusal of a member or a value, an option of the other command and an empty value among them", () => {
  const { readObject, build } = require("../skills/easyscreenshotkit/scripts/easyscreenshotkit");
  const skill = fs.readFileSync(path.join(__dirname, "..", "skills", "easyscreenshotkit", "SKILL.md"), "utf8").replace(/\s+/g, " ");
  const line = /After a run with the parameters, (.*?) means a member or a value to write again/.exec(skill);
  assert.ok(line, "SKILL.md has the line");
  const words = [...line[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const refusal = (object) => {
    try {
      build(readObject(object));
    } catch (err) {
      return err.message;
    }
    assert.fail(`${JSON.stringify(object)} is taken`);
  };
  for (const object of [
    { url: "acme.com", wat: 1 },
    { "--url": "acme.com" },
    { url: "acme.com", out: "" },
    { url: "acme.com", page: [""] },
    { url: "acme.com", sizes: [] },
    { url: "acme.com", sizes: "" },
    { url: "a\u0000b" },
    { command: "film", url: "acme.com" },
    { url: 3 },
    { url: "acme.com", out: 1 },
    { url: "acme.com", pages: true },
    { url: "acme.com", page: [1] },
    { url: "acme.com", sizes: 3 },
    { url: "acme.com", json: "yes" },
    { command: "demo", url: "acme.com", zoom: 2, "no-zoom": true },
    { help: true },
    { "pwa-check": "acme.com", out: "x" },
    { url: "acme.com", fps: 30 },
    { url: "acme.com", background: "red" },
    { command: "demo", url: "acme.com", sizes: "desktop" },
    { command: "demo", url: "acme.com", pwa: true },
  ]) {
    const said = refusal(object);
    assert.ok(words.some((word) => said.includes(word)), `${JSON.stringify(object)}: ${said}`);
  }
});
