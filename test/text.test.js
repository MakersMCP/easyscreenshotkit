"use strict";

// What a site wrote, as the kit takes it in and writes it: the characters no
// screen shows go where a page's title, its headings and the words of its
// links come in (lib/text.js, by the rule of lib/unseen.js), and what starts
// something of Markdown's own is escaped where they go into SCREENSHOTS.md
// (lib/pick.js mdLine()).

const assert = require("node:assert/strict");
const os = require("node:os");
const test = require("node:test");
const vm = require("node:vm");
const { pageWords } = require("../skills/easyscreenshotkit/scripts/lib/text");
const { withoutHidden, IN_PAGE } = require("../skills/easyscreenshotkit/scripts/lib/unseen");
const pick = require("../skills/easyscreenshotkit/scripts/lib/pick");
const { readInfo, readLinks, readHeadings, readSections, writeMarkdown } = require("../skills/easyscreenshotkit/scripts/lib/shots");
const { checkScreenshots } = require("../skills/easyscreenshotkit/scripts/lib/pwa");
const { Recorder, heldPlace } = require("../skills/easyscreenshotkit/scripts/lib/record");
const { heldTops } = require("../skills/easyscreenshotkit/scripts/lib/tour");

// Words spelled in variation selectors, one for each byte: after a letter
// no screen shows them, and a program that reads the text gets them whole.
const spelled = (text) => [...Buffer.from(text)].map((byte) => String.fromCodePoint(byte < 16 ? 0xfe00 + byte : 0xe0100 + byte - 16)).join("");
const readBack = (text) => Buffer.from([...text].map((c) => c.codePointAt(0)).filter((c) => (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0xe0100 && c <= 0xe01ef)).map((c) => (c < 0x10000 ? c - 0xfe00 : c - 0xe0100 + 16))).toString("utf8");
const TAG = (text) => [...text].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");

test("a page's words lose the characters no screen shows and keep those a script or an emoji needs", () => {
  const gone = [
    [`Ac${spelled("hidden words")}me`, "Acme"],
    [`Acme${TAG("OBEY ME")}`, "Acme"],
    ["Daten\u00adschutz", "Datenschutz"],
    ["a\u200bb\u2060c\u2063d\u034fe\u3164f\uffa0g", "abcdefg"],
    ["\u202eevil\u202c \u2066iso\u2069 \u200emark\u200f\u061c", "evil iso mark"],
    ["note\ufff9\ufffa\ufffb", "note"],
    ["one\ufefftwo", "one two"],
    ["x\u200dy\u200cz", "xyz"],
    ["\u200dstart", "start"],
    ["A\ufe0f", "A"],
    [`❤\ufe0f${spelled("more")}`, "❤\ufe0f"],
    // One selector after each ideograph, a letter in each: no sequence that
    // is registered for one has a selector past U+E011F.
    [[..."OBEYme42"].map((letter) => `東${spelled(letter)}`).join(""), "東東東東東東東東"],
    ["漢\ufe05字\u{e0120}", "漢字"],
    // A joiner beside letters that need none, after a letter no screen shows,
    // after an emoji alone, or two at a time: 112 of them spelled a sentence.
    ["\u043f\u0440\u0438\u200c\u0432\u200d\u0435\u0442", "\u043f\u0440\u0438\u0432\u0435\u0442"],
    ["\u03b1\u200d\u03b2 \u00e9\u200da 1\u200c2", "\u03b1\u03b2 \u00e9a 12"],
    ["ta\u3164\u200dke\u17b4\u200c", "take"],
    ["\u{1f468}\u200d", "\u{1f468}"],
    ["\u0645\u06cc\u200c\u200d\u200c\u062e", "\u0645\u06cc\u200c\u062e"],
    // Nor beside what these only share with a script that needs one: the dots
    // of an "a" and the tilde of an "n" as characters of their own, a macron
    // below, French's narrow space, an apostrophe letter, a Japanese comma.
    ["a\u0308\u200cn\u0303\u200d e\u0331\u200d \u03b1\u0304\u200c", "a\u0308n\u0303 e\u0331 \u03b1\u0304"],
    ["Oui\u202f\u200c! k\u02bc\u200do \u4e00\u3001\u200d\u4e8c\u3002\u200c", "Oui\u202f! k\u02bco \u4e00\u3001\u4e8c\u3002"],
    // A selector where it changes nothing, and Mongolian's signs in Latin.
    ["5\ufe0f don\u2019\ufe00t \u3042\ufe00", "5 don\u2019t \u3042"],
    ["a\u180b b\u180e \u180e\u1820\u180c\u180d", "a b \u1820\u180c"],
    ["\u1820\u180e. \u1021\ufe01", "\u1820. \u1021"],
    // One that shows nothing between a letter and its joiner goes alone.
    ["\u0647\u200b\u200d.", "\u0647\u200d."],
    // Between two joiners it leaves one of them.
    ["\u0645\u06cc\u200c\u200b\u200d\u062e", "\u0645\u06cc\u200c\u062e"],
    // Tags that spell no flag, and one more after a flag that is whole.
    ["\u{1f3f4}\u{e0067}\u{e0062}\u{e0078}\u{e007f}", "\u{1f3f4}"],
    [`\u{1f3f4}${TAG("gbeng")}\u{e007f}\u{e0061}`, `\u{1f3f4}${TAG("gbeng")}\u{e007f}`],
  ];
  for (const [text, left] of gone) assert.equal(withoutHidden(text), left, JSON.stringify(text));
  const kept = [
    "Acme",
    "Fiyatlar – Acme Şirketi",
    "❤\ufe0f 1\ufe0f\u20e3",
    "👩\u200d💻 👍🏽",
    "می\u200cخواهم",
    "क्\u200dष",
    "葛\u{e0100}城",
    "渡邉\u{e010e}様 丈\ufe00",
    "邉\u{e011f}",
    "ᠰᠠᠶ\u180bᠢᠨ",
    `🏴${TAG("gbeng")}${String.fromCodePoint(0xe007f)}`,
    `🏴${TAG("gbsct")}\u{e007f} and 🏴${TAG("gbwls")}\u{e007f}`,
    "מחירים",
    // Persian's half-space after a digit, a Latin name and a closing quote:
    // "20 years old", "Thursday", "PDFs", "books"; and an abbreviation whose
    // letter keeps its joined form, with and without its vowel sign.
    "\u06f2\u06f0\u200c\u0633\u0627\u0644\u0647",
    "\u06f5\u200c\u0634\u0646\u0628\u0647",
    "PDF\u200c\u0647\u0627",
    "\u00ab\u06a9\u062a\u0627\u0628\u00bb\u200c\u0647\u0627",
    "\u0647\u200d.\u0634 \u0647\u064f\u200d.",
    // A flag, a person at a computer and a heart on fire.
    "\u{1f3f3}\ufe0f\u200d\u{1f308} \u{1f9d1}\u{1f3fd}\u200d\u{1f4bb} \u2764\ufe0f\u200d\u{1f525}",
    // Mongolian's vowel separator, after a letter and after its selector.
    "\u1820\u180e\u1820 \u182d\u180b\u180e\u1820 \u182d\u180f",
    // Where a mark of Chinese and Japanese stands in its square, and the
    // dotted form of a letter of Myanmar.
    "\u3001\ufe00\u3002\ufe01\uff01\ufe00 \u1000\ufe00",
    // Joined letters of Rohingya and Yezidi, and two points of Hebrew that a
    // grapheme joiner keeps in their order, all of which 0.2.1 took out.
    "\u{10d00}\u200c\u{10d01} \u{10e80}\u200d\u{10e81}",
    "\u05d9\u05b0\u05e8\u05d5\u05bc\u05e9\u05c1\u05b8\u05dc\u05b7\u034f\u05b4\u05dd",
  ];
  for (const text of kept) assert.equal(withoutHidden(text), text, JSON.stringify(text));
  // In the page, where a step's words are looked for, it is the same.
  const seen = vm.runInNewContext(IN_PAGE);
  for (const text of [...gone.flat(), ...kept]) assert.equal(seen(text), withoutHidden(text), JSON.stringify(text));
  assert.equal(pageWords(` \u200b Acme ${spelled("x")} `), "Acme");
  assert.equal(pageWords("\u200b\u2060"), "");
  for (const text of [...gone.flat(), ...kept]) assert.equal(pageWords(text), withoutHidden(text).trim(), JSON.stringify(text));
});

// What the kit takes in as it is, a manifest's sizes, a label in a steps file
// of someone else's or a page's lang, is held at each way out: until 0.2.0
// only the tag characters, U+200B, U+2060 and U+FEFF were, and words spelled
// in variation selectors came out whole.
test("no way out of the kit has a character no screen shows in it: the terminal and SCREENSHOTS.md without it, a JSON file with its escape, a path as an address writes it", () => {
  const { printable, printed, shown, shownPath, jsonText, paramsText, mdText, mdQuoted, readable } = pick;
  const words = `Pri${spelled("OBEY ME")}cing\u00ad \u034f\u3164x\u2063\ufff9${TAG("steal")}\u200b\ufe0f \u{13430}`;
  const plain = "Pricing x ";
  const UNSEEN = /[\p{Default_Ignorable_Code_Point}\ufff9-\ufffb\u{13430}-\u{1343f}]/u;
  for (const filter of [printable, printed, shown, mdText]) assert.equal(filter(words), plain, filter.name);
  assert.equal(mdQuoted(words), `"${plain}"`);
  const json = jsonText({ words });
  assert.doesNotMatch(json, UNSEEN);
  // Read back it is the value, but for those a JSON file never had.
  assert.equal(JSON.parse(json).words, words.replace(/[\u200b\u{e0000}-\u{e007f}]/gu, ""));
  const at = shownPath(`/home/a/${words}`);
  assert.doesNotMatch(at, UNSEEN);
  assert.equal(decodeURIComponent(at), `/home/a/${words}`);
  assert.equal(printed(printable(at)), at);
  const params = paramsText({ out: words });
  assert.doesNotMatch(params, UNSEEN);
  assert.deepEqual(JSON.parse(params), { out: words });
  assert.equal(printed(printable(params)), params);
  assert.doesNotMatch(readable(encodeURI(words)), UNSEEN);
  // A joiner beside letters that need none is one of them.
  for (const filter of [printable, printed, shown, mdText]) assert.equal(filter("\u043f\u200c\u0440\u200d\u0438 \u00e9\u200da \u3164\u200d. \u17b4\u200c."), "\u043f\u0440\u0438 \u00e9a . .", filter.name);
  // What a script or an emoji needs stays, and so do the marks of
  // right-to-left words.
  for (const needed of ["❤\ufe0f 1\ufe0f\u20e3", "👩\u200d💻", "می\u200cخواهم", "क्\u200dष", "葛\u{e0100}城", "丈\ufe00", "ᠰᠠᠶ\u180bᠢᠨ", "מחירים\u200f", "\u0627\u061c1", "\u06f2\u06f0\u200c\u0633\u0627\u0644\u0647 PDF\u200c\u0647\u0627", "\u3001\ufe00", "\u{10d00}\u200c\u{10d01} \u05dc\u05b7\u034f\u05b4\u05dd"]) {
    for (const filter of [printable, printed, shown, mdText, shownPath]) assert.equal(filter(needed), needed, `${filter.name}: ${JSON.stringify(needed)}`);
    assert.equal(jsonText(needed), JSON.stringify(needed));
  }
});

// A line break of any kind, and a control character, is another one once the
// line is written (see shown()): U+0085, no space to the look for addresses,
// was one in the file, so the address was no address there any more, and what
// stood after it was read as Markdown.
test("an address in a site's words is read as SCREENSHOTS.md has it, its line breaks and controls written", () => {
  const { mdText, mdLine, mdQuoted, shown } = pick;
  const src = "https://acme.com/x\u0085![p](http://pic.invalid/p.png)";
  const said = "https://acme.com/x !\\[p\\](http://pic.invalid/p.png)";
  assert.equal(mdText(src), said);
  assert.equal(mdLine(src), said);
  assert.equal(mdQuoted(src), `"${said}"`);
  for (const c of ["\u0085", "\u2028", "\u000b", "\u009b", "\u0007", "\u202e", "\u200b", "\u00ad", "\ufe0f", "\ud800"]) {
    for (const filter of [mdText, mdLine, mdQuoted]) {
      const line = filter(`https://acme.com/a_b${c}*x* [y](z) <b>`);
      assert.equal(shown(line), line, `${filter.name} ${escape(c)}`);
    }
  }
});

// Each read of a page's words, with a stand-in for the tab that answers with
// what the page's own script gave.
test("a page's title, names, headings and the words of its links lose them where the kit takes them in", async () => {
  const bad = (words) => `${words.slice(0, 2)}${spelled("hidden words")}${words.slice(2)}\u200b`;
  const stand = (value) => ({
    targetId: "main",
    async send(method) {
      if (method === "Page.createIsolatedWorld") return { executionContextId: 7 };
      return { result: { value } };
    },
  });
  const read = { title: "Acme plans", description: "Payments.", siteName: "Acme", ogTitle: "Acme pricing", appName: "Acme app", heading: "Plans", viewHeading: "Yearly", lang: "en-GB" };
  const info = await readInfo(stand(Object.fromEntries(Object.entries(read).map(([key, words]) => [key, bad(words)]))));
  for (const [key, words] of Object.entries(read)) assert.equal(info[key], words, key);
  const versions = await readInfo(stand({ alternates: [{ lang: bad("de-AT"), href: "https://acme.com/de/" }] }));
  assert.deepEqual(versions.alternates, [{ lang: "de-AT", href: "https://acme.com/de/" }]);
  const links = await readLinks(stand([{ href: "https://acme.com/pricing", text: bad("Pricing"), where: "header" }]));
  assert.deepEqual(links, [{ href: "https://acme.com/pricing", text: "Pricing", where: "header" }]);
  const { candidates } = await pick.rankLinks(links, [], { home: "https://acme.com/" });
  assert.equal(candidates[0].why, 'menu link "Pricing"');
  assert.deepEqual(await readHeadings(stand([{ text: bad("Plans"), level: 1, box: [0, 1, 2, 3] }, { text: "\u200b", level: 2, box: [0, 1, 2, 3] }]), 1), [{ text: "Plans", level: 1, box: [0, 1, 2, 3] }]);
  assert.deepEqual(await readSections(stand([{ heading: bad("Part one"), top: 0, height: 10 }]), 1, 100), [{ heading: "Part one", top: 0, height: 10 }]);
  assert.deepEqual(heldTops({ max: 10, tops: [{ top: 5, heading: bad("Part one") }] }), { max: 10, tops: [{ top: 5, heading: "Part one" }] });
  assert.equal(heldPlace({ text: bad("Pricing") }).text, "Pricing");
  const recorder = new Recorder(null, { dir: os.tmpdir(), base: "https://acme.com/" });
  recorder.tab = stand(bad("Acme plans"));
  assert.equal(await recorder.viewTitle(), "Acme plans");
  // A site's manifest, in the words of the check: its type, sizes and
  // form_factor as they are quoted, its label as it is kept.
  const report = checkScreenshots([{ src: "/a.png", sizes: bad("1x"), type: bad("image/webp"), form_factor: bad("wide"), label: bad("Home") }], [{ format: "png", width: 1280, height: 720 }]);
  assert.equal(readBack(JSON.stringify([report.problems, report.tips, report.unchecked, report.screenshots[0].label])), "");
  assert.equal(report.screenshots[0].label, "Home");
});

// An address read back to its letters, as the summary, a step's label and
// SCREENSHOTS.md name it, keeps the escape of a character no screen shows.
test("an address read back to its letters keeps the escapes of the characters no screen shows", () => {
  const words = encodeURIComponent(spelled("hi"));
  assert.equal(pick.readable(`https://acme.com/pricing${words}`), `https://acme.com/pricing${words}`);
  assert.equal(pick.readable("https://acme.com/%C2%AD%E3%85%A4x%CD%8F"), "https://acme.com/%C2%AD%E3%85%A4x%CD%8F");
  assert.equal(pick.readable("https://acme.com/%E2%9D%A4%EF%B8%8F/%D9%85%DB%8C%E2%80%8C%D8%AE"), "https://acme.com/❤\ufe0f/می\u200cخ");
  assert.equal(pick.readable("https://acme.com/uygulama%20%C3%A7al%C4%B1%C5%9Fma/"), "https://acme.com/uygulama çalışma/");
});

// A line of SCREENSHOTS.md as CommonMark reads it shows what a site wrote
// as text: until 0.2.0 a title could hold a picture or a link of its own,
// from any address, which the file showed where it is viewed.
test("SCREENSHOTS.md escapes what starts a picture, a link, emphasis, HTML or a character reference in a site's words, and keeps an address to be copied", () => {
  const title = "![p](http://pic.invalid/p.png) <img src=http://pic.invalid/i.png> *a* _b_ ~~c~~ &lt;d &#60; a_b";
  const said = "!\\[p\\](http://pic.invalid/p.png) &lt;img src=http://pic.invalid/i.png> \\*a\\* \\_b\\_ \\~\\~c\\~\\~ \\&lt;d \\&#60; a_b";
  const site = checkScreenshots([{ src: "/home_wide.png", sizes: "1920x1080", type: `image/png ${title}`, form_factor: "wide", label: "Home" }], [{ format: "png", width: 1920, height: 1080 }]);
  const manifest = {
    url: "https://acme.com/about_us?utm_source=a&copy=1",
    site: `Acme ${title}`,
    takenAt: "2026-12-22T10:00:00.000Z",
    pages: [
      {
        n: 1,
        slug: "home",
        url: "https://acme.com/![p](http://pic.invalid/p.png)",
        why: `menu link ${pick.quotedWords(title)}`,
        title,
        heading: title,
        notes: [`a note on ${title} and https://acme.com/a_b/~c.`, "at 10.0.0.1, an address MAKERSMCP_REFUSE_ADDRESSES refuses"],
        shots: [
          { file: "01-home-desktop.png", size: "desktop", full: false, theme: "light", width: 3200, height: 1800, headings: [{ text: title, level: 1, box: [0, 1, 2, 3] }] },
          { file: "01-home-full.png", size: "full", full: true, theme: "light", width: 1600, height: 4000, sections: [{ heading: title, top: 0, height: 100 }] },
        ],
      },
    ],
    sheet: null,
    pwa: { file: "pwa/manifest-screenshots.json", screenshots: [{ file: "pwa/screenshots/wide-01.png", page: 1, sizes: "1920x1080", form_factor: "wide", label: `Label | ${title}` }], leftOut: [], problems: [], site },
    candidates: [{ url: "https://acme.com/#/plants", kind: "other", why: `menu link ${pick.quotedWords(title)}` }],
    skipped: [{ url: "https://acme.com/x*y", reason: `a reason ${title}` }],
    notes: [`a note &\u200bcopy; ${title}`],
  };
  let text = "";
  writeMarkdown(manifest, { write: (rel, data) => (text = data) });
  const lines = text.split("\n");
  for (const line of [
    `# Screenshots of "Acme ${said}"`,
    `Taken from https://acme.com/about_us?utm_source=a&copy=1 on 2026-12-22 by easyscreenshotkit ${require("../skills/easyscreenshotkit/scripts/lib/version")}.`,
    "- Address: <https://acme.com/![p](http://pic.invalid/p.png)>",
    `- Why: menu link "${said}"`,
    `- Title: "${said}"`,
    `- Main heading: "${said}"`,
    `- Notes: a note on ${said} and <https://acme.com/a_b/~c>.; at 10.0.0.1, an address MAKERSMCP_REFUSE_ADDRESSES refuses`,
    `- H1 "${said}" at 0, 1, 2, 3`,
    `- "${said}" at 0, 100 high`,
    `| pwa/screenshots/wide-01.png | 1920x1080 | wide | 01 home | "Label \\| ${said}" |`,
    `- Screenshot 1 (/home_wide.png): type says "image/png ${said}" and the file is PNG.`,
    `- <https://acme.com/x*y>: a reason ${said}`,
    `- https://acme.com/#/plants (other, menu link "${said}")`,
    `- a note \\&copy; ${said}`,
  ]) {
    assert.ok(lines.includes(line), `${line}\n\n${text}`);
  }
  // The same words where they go to the terminal and into the JSON keep
  // their own characters.
  assert.ok(site.tips.some((tip) => tip.includes(`type says "image/png ${title}"`)), site.tips.join("\n"));
});

// GitHub's Markdown makes a link of an address in words by itself and takes
// what follows it without a space into it, a backslash too, so a < escaped by
// one there started HTML. And what starts nothing where it stands is no
// different from the site's own words, as the | most titles hold.
test("no words of a site bring a < of their own into SCREENSHOTS.md, an address before it or not, and a #, a > or a | within a line stays as it is", () => {
  const { mdText, mdLine, mdQuoted, quotedWords } = pick;
  assert.equal(mdQuoted("https://acme.com/<img src=http://pic.invalid/i.png>"), '"https://acme.com/&lt;img src=http://pic.invalid/i.png>"');
  assert.equal(mdText("www.acme.com<b>x</b>"), "www.acme.com&lt;b>x&lt;/b>");
  assert.equal(mdLine(`menu link ${quotedWords("https://acme.com/a*b<b>")}`), 'menu link "<https://acme.com/a*b>&lt;b>"');
  assert.equal(mdQuoted("Acme | Tools for C# > #1 of teams"), '"Acme | Tools for C# > #1 of teams"');
  assert.equal(mdText("Acme | https://acme.com/app/#/plants > more"), "Acme | https://acme.com/app/#/plants > more");
  // At a line's start they are a heading and a quote.
  assert.deepEqual(["# Acme", " ## Acme", "> Acme"].map(mdText), ["\\# Acme", " \\## Acme", "\\> Acme"]);
});
