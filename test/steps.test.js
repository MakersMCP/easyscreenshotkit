"use strict";

// The steps file of a demo: the YAML it is written in, the steps it holds,
// and a tour written back as a file that reads the same.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { parseYaml } = require("../skills/easyscreenshotkit/scripts/lib/yaml");
const { normalizeSteps, readSteps, loadSteps, toYaml, keyOf, targetOf } = require("../skills/easyscreenshotkit/scripts/lib/steps");
const version = require("../skills/easyscreenshotkit/scripts/lib/version");
const { paramsText } = require("../skills/easyscreenshotkit/scripts/lib/pick");
const { againWith } = require("../skills/easyscreenshotkit/scripts/lib/demo");

test("YAML: mappings, lists, inline collections, quotes, numbers and comments", () => {
  const doc = parseYaml(`# a demo
url: https://acme.com   # the site
hide:
- .promo
- "#chat"
steps:
  - visit: /
  - wait: 1.5
  - scroll: { to: "#features", duration: 2 }
  - click: "text=Get started"
    zoom: false
  - type: ada@example.com
    into: 'input[name=email]'
  - key: Enter
  - wait: { for: text=Thanks, timeout: 10 }
  - list: [1, 2,
      3]
  - - nested
    - two
  - "esc\\n\\u00e9"
  - 'it''s'
  - ~
`);
  assert.deepEqual(doc, {
    url: "https://acme.com",
    hide: [".promo", "#chat"],
    steps: [
      { visit: "/" },
      { wait: 1.5 },
      { scroll: { to: "#features", duration: 2 } },
      { click: "text=Get started", zoom: false },
      { type: "ada@example.com", into: "input[name=email]" },
      { key: "Enter" },
      { wait: { for: "text=Thanks", timeout: 10 } },
      { list: [1, 2, 3] },
      ["nested", "two"],
      "esc\né",
      "it's",
      null,
    ],
  });
  assert.equal(parseYaml(""), null);
  assert.deepEqual(parseYaml("---\n- a\n"), ["a"]);
});

test("YAML: errors name the line, and a # selector left unquoted is explained", () => {
  const error = (text) => {
    try {
      parseYaml(text);
    } catch (err) {
      return err.message;
    }
    return "no error";
  };
  assert.equal(error("steps:\n  - click: #cta\n"), 'line 2: #cta is read as a comment; put a selector that starts with # in quotes: click: "#cta"');
  assert.equal(error("hide:\n  - #chat\n"), 'line 2: #chat is read as a comment; put a selector that starts with # in quotes: - "#chat"');
  assert.match(error("a: 1\n  b: 2"), /^line 2: unexpected indent/);
  assert.match(error("a: x\na: y"), /^line 2: a is given twice/);
  assert.match(error('a: "open'), /^line 1: a double-quoted string is not closed/);
  assert.match(error("a: *ref"), /^line 1: anchors, aliases and tags are not supported/);
  assert.match(error("a: |\n  text"), /^line 1: multi-line strings are not supported/);
  assert.match(error("a:\n\t- x"), /^line 2: indent with spaces, not tabs/);
  assert.match(error("a: [1, 2"), /^line 1: a \[ or \{ is not closed/);
  assert.match(error("a: {x: input[name=a]}"), /put values that hold \[ \] \{ \} or commas in quotes/);
  assert.match(error("a: x\n---\nb: y"), /one document/);
  // A comment with a space after # stays a comment; one right after a
  // selector would cut it short, which is said instead.
  assert.deepEqual(parseYaml("steps: # the flow\n  - wait: 1 # seconds"), { steps: [{ wait: 1 }] });
  assert.equal(error("- click: .hero #signup"), 'line 1: #signup is read as a comment; put the whole value in quotes: click: ".hero #signup"');
  assert.equal(error("- '#a' #x"), "line 1: #x is read as a comment; a comment needs a space after the #");
});

test("YAML: a number that does not read back the same stays text, so it is typed as written", () => {
  assert.deepEqual(parseYaml("- 1\n- -2.5\n- 0.5\n- +15551234567\n- 02134\n- 1.50\n- 1e3\n- .5"), [1, -2.5, 0.5, "+15551234567", "02134", "1.50", "1e3", ".5"]);
  const { steps } = normalizeSteps(parseYaml("steps:\n  - type: +15551234567\n  - wait: 1.50\n  - scroll: { by: 2.0, duration: 1e0 }\n  - click: '#a'\n    zoom: 2.0\n    pause: .5"));
  assert.deepEqual(steps, [
    { action: "type", text: "+15551234567" },
    { action: "wait", seconds: 1.5 },
    { action: "scroll", by: 2, duration: 1 },
    { action: "click", target: { css: "#a" }, zoom: 2, pause: 0.5 },
  ]);
});

test("steps: every action in its short and long forms", () => {
  const { url, hide, steps } = normalizeSteps({
    url: "acme.com",
    hide: ".promo",
    steps: [
      { visit: "/pricing", label: "Prices" },
      { scroll: 800 },
      { scroll: -300, duration: 1 },
      { scroll: "bottom" },
      { scroll: { to: "#faq", duration: 2 } },
      { scroll: { to: 1200 } },
      { click: "text= Start free ", zoom: 2 },
      { click: { css: "#buy" }, zoom: false, pause: 0.2 },
      { hover: "nav a" },
      { type: "ada@example.com", into: "#email" },
      { type: { text: 42 } },
      { key: "cmd+k" },
      { key: "Shift+Tab" },
      { wait: 2 },
      { wait: "text=Thanks", note: "the form went through" },
      { wait: { for: ".done", timeout: 30 } },
    ],
  });
  assert.equal(url, "acme.com");
  assert.deepEqual(hide, [".promo"]);
  assert.deepEqual(steps, [
    { action: "visit", url: "/pricing", label: "Prices" },
    { action: "scroll", by: 800 },
    { action: "scroll", by: -300, duration: 1 },
    { action: "scroll", to: "bottom" },
    { action: "scroll", to: { css: "#faq" }, duration: 2 },
    { action: "scroll", to: 1200 },
    { action: "click", target: { text: "Start free" }, zoom: 2 },
    { action: "click", target: { css: "#buy" }, zoom: 1, pause: 0.2 },
    { action: "hover", target: { css: "nav a" } },
    { action: "type", text: "ada@example.com", into: { css: "#email" } },
    { action: "type", text: "42" },
    { action: "key", key: "Meta+k" },
    { action: "key", key: "Shift+Tab" },
    { action: "wait", seconds: 2 },
    { action: "wait", for: { text: "Thanks" }, timeout: 15, note: "the form went through" },
    { action: "wait", for: { css: ".done" }, timeout: 30 },
  ]);
  // A plain list is a steps file too.
  assert.deepEqual(normalizeSteps([{ wait: 1 }]).steps, [{ action: "wait", seconds: 1 }]);
});

test("steps: mistakes are caught with the step's number", () => {
  const error = (doc) => {
    try {
      normalizeSteps(doc);
    } catch (err) {
      return err.message;
    }
    return "no error";
  };
  assert.equal(error({ steps: [{ visit: "/" }, { clik: "#a" }] }), "step 2: no action; use one of visit, scroll, click, type, wait, hover, key");
  assert.equal(error({ steps: [{ click: "#a", type: "x" }] }), "step 1: one action per step, got click and type");
  assert.equal(error({ steps: [{ click: "#a", timeout: 3 }] }), "step 1 (click): unknown key timeout; click takes zoom, label, note, pause");
  assert.equal(error({ steps: [{ wait: 600 }] }), "step 1 (wait): wait takes 0 to 60 seconds");
  assert.equal(error({ steps: [{ scroll: { by: 10, to: "top" } }] }), "step 1 (scroll): give by or to, not both");
  assert.equal(error({ steps: [{ click: "" }] }), "step 1 (click): the target is empty");
  assert.equal(error({ steps: [{ click: "text=" }] }), "step 1 (click): text= needs the words to look for");
  assert.equal(error({ steps: [{ key: "Hyper+K" }] }), "step 1 (key): Hyper is not a modifier; use Control, Alt, Shift or Meta");
  assert.match(error({ steps: [{ key: "Launch" }] }), /^step 1 \(key\): unknown key Launch/);
  assert.equal(error({ steps: [{ click: "#a", zoom: 9 }] }), "step 1 (click): zoom takes false or a number from 1 to 3");
  assert.equal(error({ steps: [] }), "steps: needs at least one step");
  assert.equal(error({ url: "x", steps: [{ wait: 1 }], pages: 3 }), "unknown key pages at the top; a steps file takes url, steps, hide");
  assert.equal(error({ steps: ["click #a"] }), 'step 1: expected an action such as "- click: <target>", got "click #a"');
  assert.equal(keyOf("ctrl+shift+p", "x"), "Control+Shift+p");
  assert.equal(keyOf("Space", "x"), "Space");
  assert.equal(keyOf("Control++", "x"), "Control++");
  assert.deepEqual(targetOf("text='Sign in'", "x"), { text: "Sign in" });
});

// A steps file's url:, the address a demo opens where it is given none (see
// makeDemo() in demo.js), is held to the bounds of a visit's address, as
// the file is read and before the URL parser reads it (see normalizeSteps()
// in steps.js): with no bound, a demo given no address and url:
// http://<100,000 CJK ideographs>.example/ read it 5 times, 6.8 s, and then
// failed as a name that could not be looked up (Node.js 22.22). A url: the
// parser reads in a moment is kept, as a visit to it is.
test("a steps file's url: whose host the URL parser would read slowly is refused as the file is read, before the parser reads it", async () => {
  let wide = "";
  for (let i = 0; i < 100_000; i++) wide += String.fromCodePoint(0x4e00 + (i % 20_000));
  const refused = [`http://${wide}.example/`, `https://a[/${"b".repeat(100)}]/`, `http://${"a".repeat(3_037)}.ü.localhost/`, `http://${wide.slice(0, 700)}.${wide.slice(700, 1_400)}.${wide.slice(1_400, 2_100)}.localhost:3000/`];
  const kept = ["https://acme.com/pricing", `http://${"a".repeat(70)}.localhost:3000/`, `http://${wide.slice(0, 1_000)}.localhost:3000/`, `http://${wide.slice(0, 20)}.example/`];
  const words = "url: its host is longer than any name DNS can resolve, 253 characters or a label of 63";
  const Parser = globalThis.URL;
  const handed = [];
  globalThis.URL = class extends Parser {
    constructor(input, base) {
      handed.push(String(input).length);
      super(input, base);
    }
  };
  const error = (url) => {
    try {
      normalizeSteps({ url, steps: [{ wait: 1 }] });
    } catch (err) {
      return err.message;
    }
    return null;
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "easyscreenshotkit-steps-url-"));
  try {
    for (const url of refused) assert.equal(error(url), words, url.slice(0, 80));
    const file = path.join(root, "demo.yaml");
    fs.writeFileSync(file, `url: ${refused[0]}\nsteps:\n  - wait: 1\n`);
    await assert.rejects(loadSteps(file), { message: `demo.yaml: ${words}` });
    assert.deepEqual(handed, []);
    for (const url of kept) assert.equal(error(url), null, url.slice(0, 80));
  } finally {
    globalThis.URL = Parser;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A visit whose host fits in no name DNS can resolve, longer than 253
// characters or with a label longer than 63 (see hostFits() in address.js),
// is refused as the file is read, before the URL parser reads it, where the
// parser would read it slowly (see plainHost() in address.js): where the
// host holds a [, which the parser reads on past a / it holds, even where
// what comes before the [ is in ASCII, or where a label past ASCII or written
// xn-- in any case or with its letters escaped, its escapes read, is longer
// than 1,000 characters, such labels hold more than 2,000 together, or the
// host that holds one is written in more than 3,048 characters. The parser
// takes time that grows with a label past ASCII times the different
// characters in it: read as it came, a host of one label of 100,000 Chinese
// characters held the demo 6.9 s in four reads, and with 4,000 letters
// between the [ and 30,000 such characters it took 1.1 s a read; it read the
// xn-- form of 100,000 ideographs of 20 different ones back in 142 ms. Any
// other host is read in a few ms at most and kept, whatever its length: the
// kit's browser opened a name under localhost with a label of 70 letters,
// which DNS is never asked for (Chrome 155), and the demo.yaml of a tour of
// one visits it as new URL() writes it, a label past ASCII in its xn-- form,
// as for <70 letters>.ü.localhost and <64 ü>.localhost. A path of any
// length, a name of DNS's longest with or without a dot at its end, a name
// past ASCII that fits, and a file: address with a third slash, which has
// no host (see writtenHost() in address.js), are kept as written.
test("a steps file's visit whose host is longer than any name DNS can resolve is refused as the file is read where the URL parser would read it slowly, held by a [, with a label past ASCII longer than 1,000 characters or written xn-- for more than 1,000, 2,000 together, or in a host of more than 3,048, or 33,240 for xn--, and kept otherwise, as a name under localhost the kit opens and a tour's demo.yaml writes", () => {
  // The xn-- forms new URL() writes, made before the parser is counted.
  let few = "";
  for (let i = 0; i < 100_000; i++) few += String.fromCodePoint(0x4e00 + (i % 20));
  // Node 24.23's new URL() refuses the label of 100,000 (Invalid URL), where
  // Node 22 wrote its xn-- form, so the xn-- form is of the first 2,000.
  const fewXn = new URL(`http://${few.slice(0, 2_000)}.localhost/`).hostname.split(".")[0];
  assert.equal(fewXn.length, 2_006);
  const xn64 = new URL(`http://${"ü".repeat(64)}.localhost:3000/`).hostname.split(".")[0];
  assert.equal(xn64, `xn--tda${"a".repeat(63)}`);
  assert.equal(new URL(`http://${"a".repeat(70)}.ü.localhost:3000/`).hostname, `${"a".repeat(70)}.xn--tda.localhost`);
  // Different ideographs out of order, as a tour's name can be: new URL()
  // writes each in about three characters as xn--, 340 of them in 1,012.
  const spread = (n, from = 0) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x4e00 + (((i + from) * 7919) % 20_000))).join("");
  const xnOf = (host) => new URL(`http://${host}.localhost:3000/`).hostname.replace(/\.localhost$/, "");
  const xn340 = xnOf(spread(340));
  assert.equal(xn340.length, 1_012);
  const xn1000 = xnOf(spread(1_000));
  const xn1001 = xnOf(spread(1_001));
  const xnThree = xnOf(`${spread(250)}.${spread(250, 250)}.${spread(250, 500)}`);
  const xnTwo = xnOf(`${spread(1_000)}.${spread(1_000, 1_000)}`);
  const xnTwoMore = `${xnTwo}.${xnOf(spread(1))}`;
  const xnLetters = xnOf(`${"a".repeat(3_036)}.ü`);
  assert.equal(`${xnLetters}.localhost`.length, 3_054);
  // A host of exactly 33,240 characters, and of 33,241, with one label
  // written xn--.
  const atMost = `${"a".repeat(33_240 - ".xn--tda.localhost".length)}.xn--tda.localhost`;
  assert.equal(atMost.length, 33_240);
  const Parser = globalThis.URL;
  const handed = [];
  globalThis.URL = class extends Parser {
    constructor(input, base) {
      handed.push(String(input).length);
      super(input, base);
    }
  };
  const error = (visit) => {
    try {
      normalizeSteps({ steps: [{ visit }] });
    } catch (err) {
      return err.message;
    }
    return null;
  };
  try {
    const label = "a".repeat(63);
    let wide = "";
    for (let i = 0; i < 100_000; i++) wide += String.fromCodePoint(0x4e00 + (i % 20_000));
    const refused = [
      // One label past ASCII longer than 1,000 characters: 100,000
      // ideographs, 100,000 of 20 different ones and the xn-- form of 2,000
      // of them, 1,001 different ones with spaces around, and 1,001 once an
      // escape is read.
      `http://${wide}.example/`,
      `http://${few}.localhost/`,
      `http://${fewXn}.localhost/`,
      `  http://${wide.slice(0, 1_001)}.example/  `,
      `http://${"a".repeat(1_000)}%C3%BC.localhost:3000/`,
      // A label written xn-- for 1,001 characters, in any case, with its
      // letters and the dot before it escaped: each a stands for one, and so
      // does each ideograph of the xn-- form new URL() writes.
      `http://xn--${"a".repeat(1_001)}.localhost:3000/`,
      `http://www.XN--${"A".repeat(1_001)}.localhost/`,
      `http://%78n--${"a".repeat(1_001)}.localhost/`,
      `http://www%2E%58%4E%2D%2D${"a".repeat(1_001)}.localhost/`,
      `http://${xn1001}.localhost:3000/`,
      // Three labels of 700 ideographs, 2,100 together, in a host of 2,112;
      // labels written xn-- for 2,001 together.
      `http://${wide.slice(0, 700)}.${wide.slice(700, 1_400)}.${wide.slice(1_400, 2_100)}.localhost:3000/`,
      `http://${xnTwoMore}.localhost:3000/`,
      // One short label past ASCII in a host written in more than 3,048
      // characters, and one written xn-- in a host of more than 33,240.
      `http://${"a".repeat(3_037)}.ü.localhost/`,
      `http://${"a".repeat(3_037)}.%C3%BC.localhost/`,
      `http://a${atMost}/`,
      `http://${"a".repeat(33_300)}%2E%78n--tda.localhost/`,
      // A [ the parser follows past a /, in a short host too.
      `https://a[/${"b".repeat(100)}]/`,
      `https://a[/${wide}]/`,
      `https://a[/${"b".repeat(4_000)}${wide}]/`,
      `https://${"a".repeat(5_000)}[/${wide}]/`,
      `file://${wide.slice(0, 1_001)}/x`,
    ];
    for (const visit of refused) {
      assert.equal(error(visit), "step 1 (visit): its host is longer than any name DNS can resolve, 253 characters or a label of 63", visit.slice(0, 80));
      assert.equal(error({ url: visit }), "step 1 (visit): its host is longer than any name DNS can resolve, 253 characters or a label of 63", visit.slice(0, 80));
    }
    assert.deepEqual(handed, []);
    const kept = [
      "/pricing",
      `/${"p".repeat(100_000)}`,
      `http://${label}.example/`,
      `https://${[label, label, label, "a".repeat(61)].join(".")}/`,
      `https://${[label, label, label, "a".repeat(61)].join(".")}./`,
      `http://${wide.slice(0, 20)}.example/`,
      `http://${label}.localhost:3000/app/#/plants`,
      `https://acme.com/docs/[/${wide.slice(0, 2_000)}]`,
      `http://${"a".repeat(70)}.localhost:3000/`,
      `http://${"a".repeat(64)}.example/`,
      `https://${[label, label, label, "a".repeat(62)].join(".")}/`,
      `//${"a".repeat(64)}.example/pricing`,
      `http://user@${"a".repeat(64)}.example:8080/`,
      `http://${"%61".repeat(70)}.localhost:3000/`,
      `http://a${"xn--".repeat(20)}.localhost:3000/`,
      `http://${"a".repeat(1_000_000)}.localhost:3000/`,
      `file:///${wide.slice(0, 64)}/x`,
      // The demo.yaml of a tour of <70 letters>.ü.localhost and of <64
      // ü>.localhost, and what was given for them, written or escaped.
      `http://${"a".repeat(70)}.xn--tda.localhost:3000/`,
      `http://${"a".repeat(70)}.ü.localhost:3000/`,
      `http://${"a".repeat(70)}.%C3%BC.localhost:3000/`,
      `http://${xn64}.localhost:3000/`,
      `http://${"ü".repeat(64)}.localhost:3000/`,
      // Labels past ASCII up to the bounds: 1,000 characters, once escapes
      // are read (200 ideographs written in 1,800), 2,000 together, and one
      // in a host of 3,048.
      `http://${encodeURIComponent(wide.slice(0, 200))}.localhost:3000/`,
      `http://${wide.slice(0, 1_000)}.localhost:3000/`,
      `http://${"a".repeat(999)}%C3%BC.localhost:3000/`,
      `http://${wide.slice(0, 1_000)}.${wide.slice(1_000, 2_000)}.localhost:3000/`,
      `http://${"a".repeat(3_036)}.ü.localhost/`,
      // Labels written xn-- for up to 1,000 characters, in any case and
      // escaped, however long they are written: the xn-- forms new URL()
      // writes of 340 and of 1,000 different ideographs, of three labels of
      // 250, of two of 1,000, and of 3,036 letters and ü, the demo.yaml of
      // a tour of each.
      `http://xn--${"a".repeat(1_000)}.localhost:3000/`,
      `http://www.XN--${"A".repeat(1_000)}.localhost/`,
      `http://%78n--${"a".repeat(1_000)}.localhost/`,
      `http://www%2E%58%4E%2D%2D${"a".repeat(1_000)}.localhost/`,
      `http://${xn340}.localhost:3000/`,
      `http://${xn1000}.localhost:3000/`,
      `http://${xnThree}.localhost:3000/`,
      `http://${xnTwo}.localhost:3000/`,
      `http://${xnLetters}.localhost/`,
      // A host of 33,240 characters with a label written xn--, its port
      // apart; one written in more than 33,240 with xn-- inside a label
      // alone, or an escape read once: %2578 is no x.
      `http://${atMost}/`,
      `http://${atMost}:3000/`,
      `http://${"a".repeat(33_300)}.axn--b.localhost/`,
      `http://${"a".repeat(33_300)}.%2578n--tda.localhost/`,
      // An IPv6 host holds a [ and fits.
      "http://[::1]:3000/pricing",
    ];
    for (const visit of kept) assert.deepEqual(normalizeSteps({ steps: [{ visit: ` ${visit} ` }] }).steps, [{ action: "visit", url: visit }], visit.slice(0, 80));
    assert.deepEqual(handed, []);
  } finally {
    globalThis.URL = Parser;
  }
});

// The demo.yaml a tour writes visits the address given whole, as new URL()
// writes it (see tourSteps() in tour.js), so a label past ASCII is in its
// xn-- form, and its first lines and the demo's summary say to edit it and
// record again with the parameters that name it as the steps (see
// againWith() in demo.js). For a tour of a name under localhost with a
// label longer than 63, which the kit opens without asking DNS, the file
// reads back as it was written, by the reader a demo uses and by
// readSteps(), with the name in ASCII alone, with a label of 70 letters
// beside one written xn-- (given as <70 letters>.ü.localhost), with one
// label written xn-- of 70 characters (given as 64 ü), and with one written
// xn-- in 1,012 characters for 340 (given as 340 different CJK ideographs
// out of order): refused for its host's length, or for the length of its
// label written xn--, the kit's own file stopped demo --steps demo.yaml at
// once, where 0.1.4 recorded it.
test("the demo.yaml of a tour of a name under localhost with a label longer than 63, in ASCII or past it, reads back as it was written", async () => {
  const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-long-local-"));
  const ideographs = Array.from({ length: 340 }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20_000))).join("");
  try {
    for (const given of [`http://${"a".repeat(70)}.localhost:3000/`, `http://${"a".repeat(70)}.ü.localhost:3000/`, `http://${"ü".repeat(64)}.localhost:3000/`, `http://${ideographs}.localhost:3000/`]) {
      const asked = new URL(given).href;
      const host = new URL(asked).hostname;
      const tour = {
        url: asked,
        hide: [],
        steps: [
          { action: "visit", url: asked, label: `Open ${host}` },
          { action: "wait", seconds: 1.6 },
          { action: "scroll", to: 900, duration: 2.2, label: 'Scroll to "Pricing"' },
          { action: "click", target: { css: 'a[href$="/pricing"]' }, label: 'Click "Pricing"' },
          { action: "wait", seconds: 1.1 },
        ],
      };
      const yaml = path.join(dir, "demo.yaml");
      fs.writeFileSync(yaml, toYaml(tour, [`The tour easyscreenshotkit ${version} took of ${host}.`, `Edit it, and record again from the folder this demo was started in with the parameters ${paramsText(againWith(dir, asked))}.`]));
      assert.ok(fs.readFileSync(yaml, "utf8").includes(`\nurl: "${asked}"\nsteps:\n  - visit: "${asked}"\n`), asked);
      assert.deepEqual(await loadSteps(yaml), tour, asked);
      assert.deepEqual(readSteps(yaml), tour, asked);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Each selector of hide becomes a rule of its own in the page, so one that
// could reach past its rule is refused as the file is read, with what in it
// would: two items, one opening a comment and the next closing it in a
// quote, made the text between them rules of their own, which had the page
// ask another program of this machine for a picture of every element. The
// selectors a page could need stay, quotes, escapes and lists included.
test("a steps file's hide takes CSS selectors that end where they end, and refuses one that opens a comment, a quote or a bracket it does not close or holds a brace, a semicolon or an @", () => {
  const error = (hide) => {
    try {
      normalizeSteps({ hide, steps: [{ wait: 1 }] });
    } catch (err) {
      return err.message;
    }
    return null;
  };
  const pair = ["x-none /*", '[a="*/x-none{} *{background-image:url(http://127.0.0.1:9/x.png)} [b="]'];
  assert.equal(error(pair), 'hide takes CSS selectors, and "x-none /*" is not one: it holds a comment');
  assert.equal(error([pair[1], pair[0]]), 'hide takes CSS selectors, and "x-none /*" is not one: it holds a comment');
  const refused = [
    ["#chat {", '"#chat {"', "it holds { outside quotes, where no selector has one"],
    ["x}", '"x}"', "it holds } outside quotes, where no selector has one"],
    ["a;b", '"a;b"', "it holds ; outside quotes, where no selector has one"],
    ["@media print", '"@media print"', "it holds @ outside quotes, where no selector has one"],
    ['[title="Close', '"[title="Close"', "it opens a quote and does not close it"],
    ["div[data-x", '"div[data-x"', "it opens a [ and does not close it"],
    [":not(.a", '":not(.a"', "it opens a ( and does not close it"],
    ["a)", '"a)"', "it holds a ) that nothing before it opens"],
    ["[a)]", '"[a)]"', "it holds a ) that nothing before it opens"],
    [".promo\\", '".promo\\"', "it ends in a backslash"],
    [".a\nb", '".a%0Ab"', "it holds a line break or another control character"],
  ];
  for (const [selector, shown, why] of refused) assert.equal(error([selector]), `hide takes CSS selectors, and ${shown} is not one: ${why}`, selector);
  // A long one is shown cut, and a character that would act on the
  // terminal is written out.
  assert.equal(error([`.${"a".repeat(80)}{`]), `hide takes CSS selectors, and ".${"a".repeat(56)}..." is not one: it holds { outside quotes, where no selector has one`);
  assert.equal(error(["a\u202e{"]), 'hide takes CSS selectors, and "a%E2%80%AE{" is not one: it holds { outside quotes, where no selector has one');
  for (const selector of [".cookie-banner", "#chat, .promo", '[data-x="{;}@/*"]', "[title='Close (x)']", ".a\\{b", "div:not(.x) > p:nth-child(2n+1)", "*", '[a="x\\"y"]', "iframe[title='chat widget']"]) {
    assert.equal(error([selector]), null, selector);
  }
});

test("a steps file is read from YAML or JSON, and a tour written back reads the same", async () => {
  const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-steps-"));
  try {
    const yaml = path.join(dir, "demo.yaml");
    fs.writeFileSync(yaml, "url: https://acme.com\nsteps:\n  - visit: /\n  - click: '#go'\n");
    assert.deepEqual(readSteps(yaml).steps, [{ action: "visit", url: "/" }, { action: "click", target: { css: "#go" } }]);
    const json = path.join(dir, "demo.json");
    fs.writeFileSync(json, JSON.stringify({ steps: [{ wait: 1 }] }));
    assert.deepEqual(readSteps(json).steps, [{ action: "wait", seconds: 1 }]);
    fs.writeFileSync(yaml, "steps:\n  - click: #go\n");
    assert.throws(() => readSteps(yaml), /^Error: demo\.yaml: line 2: #go is read as a comment/);
    assert.throws(() => readSteps(path.join(dir, "none.yaml")), /could not read .*none\.yaml: no such file/);
    // The same for a command that handles signals while it reads.
    await assert.rejects(loadSteps(yaml), /^Error: demo\.yaml: line 2: #go is read as a comment/);
    await assert.rejects(loadSteps(path.join(dir, "none.yaml")), /could not read .*none\.yaml: no such file/);
    assert.deepEqual((await loadSteps(json)).steps, [{ action: "wait", seconds: 1 }]);

    const tour = {
      url: "https://acme.com/",
      hide: ["#promo"],
      steps: [
        { action: "visit", url: "https://acme.com/", label: "Open acme.com" },
        { action: "wait", seconds: 1.6 },
        { action: "scroll", to: 1350, label: 'Scroll to "Features \\ more"' },
        { action: "scroll", by: -200, duration: 1 },
        { action: "scroll", to: { text: "FAQ" } },
        { action: "click", target: { text: "Pricing" }, label: 'Click "Pricing"' },
        { action: "type", text: 'say "hi"\nbye', into: { css: "input[name=q]" }, zoom: 2 },
        { action: "key", key: "Meta+k", note: "opens the menu" },
        { action: "wait", for: { css: ".done" }, timeout: 15 },
        { action: "hover", target: { css: "nav a" }, zoom: 1, pause: 0.5 },
      ],
    };
    fs.writeFileSync(yaml, toYaml(tour, ["Made by a test", "Edit me"]));
    const text = fs.readFileSync(yaml, "utf8");
    assert.match(text, /^# Made by a test\n# Edit me\nurl: "https:\/\/acme.com\/"\n/);
    assert.deepEqual(readSteps(yaml), tour);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// demo.yaml, the tour as steps: each value is written as a JSON string is in
// the kit's JSON files (ESAFETY-2), so a link's words or a heading from a
// site keep no C1 control, separator or direction control raw, written as u
// escapes, and no tag character, U+200B, U+2060 or U+FEFF; and it reads back
// as it was, but for those. 0.1.4 wrote them raw, and the tags too.
test("demo.yaml writes a site's words with u escapes and no tag character, and reads them back so", () => {
  const TAG = (text) => [...text].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");
  const bad = `\u001b]0;owned\u0007\u009b31m\u202eevil${TAG("OBEY")}\u200b\u2060\ufeff\u2028ls\u2029ps\u0085nel\u2066iso x`;
  const dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "easyscreenshotkit-yaml-words-"));
  try {
    const yaml = path.join(dir, "demo.yaml");
    const tour = {
      url: "https://acme.com/",
      hide: [],
      steps: [
        { action: "visit", url: "https://acme.com/", label: "Open acme.com" },
        { action: "scroll", to: 300, label: `Scroll to "${bad}"` },
        { action: "click", target: { text: `Pricing${bad}` }, label: `Click "Pricing${bad}"` },
      ],
    };
    fs.writeFileSync(yaml, toYaml(tour, ["Made by a test"]));
    const text = fs.readFileSync(yaml, "utf8");
    assert.doesNotMatch(text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\u200b\u2060\ufeff]|\udb40[\udc00-\udc7f]/);
    assert.ok(text.includes('label: "Click \\"Pricing\\u001b]0;owned\\u0007\\u009b31m\\u202eevil\\u2028ls\\u2029ps\\u0085nel\\u2066iso x\\""'), text);
    const without = (words) => words.replace(/[\u200b\u2060\ufeff]|\udb40[\udc00-\udc7f]/g, "");
    const back = readSteps(yaml);
    assert.deepEqual(back.steps.map((step) => step.label), tour.steps.map((step) => without(step.label)));
    assert.deepEqual(back.steps[2].target, { text: without(`Pricing${bad}`) });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
