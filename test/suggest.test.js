"use strict";

// The runs and the paths the kit's reports give a reader to take up: none
// names a value from outside after a flag to type, as the address a site
// links, a page's #route or a folder named from them, which a reader would
// put in a shell (the injection audit's esk-report-next-commands, kit
// lessons 3.19 and 7.65): a run again is the parameters' object a reader
// writes to a file, or words that say where the value is, and a folder is
// named from the folder the run was started in, after ./.

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { summary } = require("../skills/easyscreenshotkit/scripts/easyscreenshotkit");
const demo = require("../skills/easyscreenshotkit/scripts/lib/demo");
const { ROUTE_LINK, fromHere, paramsText, printed, printable } = require("../skills/easyscreenshotkit/scripts/lib/pick");

const shot = { file: "01-home-desktop.png", size: "desktop", full: false, theme: "light", width: 3200, height: 1800 };
const manifest = { url: "https://acme.com/", site: "Acme", pages: [{ n: 1, slug: "home", url: "https://acme.com/", why: "the home page", shots: [shot] }], sheet: null, pwa: null, skipped: [], notes: [] };

test("the summary names the run's folder from the folder the run was started in: a relative one after ./, so no folder reads as an option or a home folder, and a whole path as it is", () => {
  for (const [dir, shown] of [["shots/acme", "./shots/acme"], ["-x", "./-x"], ["--json", "./--json"], ["~", "./~"], ["easyscreenshotkit-acme.com", "./easyscreenshotkit-acme.com"], ["./shots", "./shots"], ["../shots", "../shots"], [".", "."], ["/abs/shots", "/abs/shots"]]) {
    const lines = summary({ dir, manifest }).split("\n");
    assert.equal(lines[0], `Saved 1 page of acme.com to ${shown}`, dir);
    assert.equal(lines.at(-1), `Read ${shown}/SCREENSHOTS.md for the details.`, dir);
  }
  // A folder's name that holds a line break or a character that acts on a
  // terminal stays on its line, escaped where the summary is printed.
  const lines = printed(printable(summary({ dir: "a\nRead b\u{1b}]0;x\u{7}", manifest }))).split("\n");
  assert.equal(lines[0], "Saved 1 page of acme.com to ./a Read b%1B]0;x%07");
  assert.equal(lines.at(-1), "Read ./a Read b%1B]0;x%07/SCREENSHOTS.md for the details.");
});

test("a demo's run again, in demo.yaml and its summary, is the parameters with the folder and demo.yaml in it by their paths from the folder the demo was started in, written as JSON writes them, and no command line", () => {
  for (const [dir, out, steps] of [["easyscreenshotkit-demo-acme.com", "./easyscreenshotkit-demo-acme.com", `./easyscreenshotkit-demo-acme.com${path.sep}demo.yaml`], ["demo/acme", "./demo/acme", `./demo/acme${path.sep}demo.yaml`], ["/abs/demo/", "/abs/demo/", `/abs/demo${path.sep}demo.yaml`], ["-x", "./-x", `./-x${path.sep}demo.yaml`]]) {
    assert.deepEqual(demo.againWith(dir), { command: "demo", steps, out }, dir);
  }
  // A name that holds what a shell, Markdown or JSON acts on is data in it.
  const text = paramsText(demo.againWith("x$(id)`id`\"'\n\u{202e}"));
  assert.equal(text, `{"command": "demo", "steps": "./x$(id)\\u0060id\\u0060\\"'\\n\\u202e${path.sep === "/" ? "/" : "\\\\"}demo.yaml", "out": "./x$(id)\\u0060id\\u0060\\"'\\n\\u202e"}`);
  assert.deepEqual(JSON.parse(text), demo.againWith("x$(id)`id`\"'\n\u{202e}"));
  assert.doesNotMatch(text, /[\u{0}-\u{1f}\u{7f}-\u{9f}\u{2028}\u{2029}\u{202a}-\u{202e}`]/u);
});

test("the words a run gives beside a #route link name no flag to type after it, as they said --page", () => {
  assert.equal(ROUTE_LINK, "a #route, which the tour does not follow: give it as a page");
  assert.deepEqual(demo.routesNote([{ url: "https://acme.com/app/#/plants", reason: ROUTE_LINK }, { url: "https://acme.com/app/#/x$(id)", reason: ROUTE_LINK }]), ["Left out /app/#/plants and /app/#/x$(id): #routes, which the tour does not follow: give one as a page."]);
  assert.equal(fromHere("-x"), "./-x");
});
