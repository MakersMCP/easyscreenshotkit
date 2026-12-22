"use strict";

// A site's words without the characters no screen shows: a page's title, its
// headings and the words of its links, as the kit takes them in (see
// heldInfo() and heldLinks() in shots.js). They can spell words that a
// person who reads the kit's files does not see and an agent that reads them
// does (kit lessons 3.18): until 0.2.0 a title whose letters each had a run
// of variation selectors after them brought such words into SCREENSHOTS.md,
// manifest.json and what --json prints. The user's own paths and names are
// never cleaned so, as a folder's name without its joiner is another path.
// withoutHidden() is easybrandkit's and easyfontkit's (their lib/text.js), but
// for what an ideograph keeps. What comes in without it, as a manifest's sizes
// or a label in a steps file of someone else's, is held at every way out (see
// UNSEEN and pick.js).

// Text a site wrote without the characters that do not show, which can hide
// words from a person who reads the kit while an agent reads them, or turn
// the words around. A byte order mark is a space, as between two words.
// Unicode tags spell ASCII no screen shows, so they go, but for the tag
// sequences of the flags of England, Scotland and Wales. Every other default
// ignorable character goes too (as the soft hyphen, the Hangul fillers, the
// zero width space, the marks, embeddings, overrides and isolates of bidi
// text, the word joiner and the code points kept for more of them), and so do
// the interlinear annotation characters and the format controls of Egyptian
// hieroglyphs. A variation selector stays only right after a character it is
// made for: the text and emoji presentation selectors after an emoji or a
// keycap's digit, # or *, the ones that Unicode's registered sequences have
// (U+FE00 to U+FE02, and U+E0100 to U+E011F, as its database of 2026-08-03 has
// them) after an ideograph, which keeps one, as Japanese names need it,
// Mongolian's free variation selectors after a Mongolian letter, and its vowel
// separator between two. One after any other character, or a run of them,
// which can carry bytes no screen shows, goes, and so does any other of the
// 256 after an ideograph, which would carry a letter each.
// The zero width joiner and non joiner stay, one at a time, after a letter
// outside ASCII, a mark such as a virama, an emoji or an emoji's skin tone,
// as Persian, the scripts of India and emoji need them. Each text is cleaned
// as a whole, so one that starts with a joiner or a selector loses it, as a
// text node of a page does whose letter ends the node before it. Its patterns
// are all in it, as the search for a step's words runs this very function in
// the page, in a JavaScript world of the kit's own (see LOCATE in record.js).
function withoutHidden(text) {
  return String(text)
    .replace(/\ufeff/g, " ")
    .replace(/(\u{1f3f4}\u{e0067}\u{e0062}(?:\u{e0065}\u{e006e}\u{e0067}|\u{e0073}\u{e0063}\u{e0074}|\u{e0077}\u{e006c}\u{e0073})\u{e007f})|[\u{e0000}-\u{e007f}]/gu, (all, flag) => flag || "")
    .replace(/(?![\u180b-\u180f\u200c\u200d\ufe00-\ufe0f\u{e0020}-\u{e007f}\u{e0100}-\u{e01ef}])[\p{Default_Ignorable_Code_Point}\ufff9-\ufffb\u{13430}-\u{1343f}]/gu, "")
    .replace(/(\p{Extended_Pictographic}|[#*0-9])([\ufe0e\ufe0f])|(\p{Ideographic})([\ufe00-\ufe02\u{e0100}-\u{e011f}])|[\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu, (all, emoji, presentation, ideograph, variant) => (emoji ? emoji + presentation : ideograph ? ideograph + variant : ""))
    .replace(/((?=\p{L})\p{Script=Mongolian})([\u180b-\u180d\u180f])|((?=\p{L})\p{Script=Mongolian})\u180e(?=(?=\p{L})\p{Script=Mongolian})|[\u180b-\u180f]/gu, (all, letter, variant, before) => (letter ? letter + variant : before ? `${before}\u180e` : ""))
    .replace(/([\u200c\u200d])[\u200c\u200d]+/gu, "$1")
    .replace(/(?<=[\u0000-\u007f])[\u200c\u200d]|(?<![\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}])[\u200c\u200d]/gu, "");
}

// A page's words as the kit takes them in, held to their length already:
// without those characters, and without a space that a cut, or a character
// left out, leaves at either end. Words in ASCII alone have none of them.
const pageWords = (text) => (/[^\u0000-\u007f]/.test(text) ? withoutHidden(text) : text).trim();

// Every such character, and those that act on a terminal, but a variation
// selector or a joiner right after a character it is made for, as
// withoutHidden() keeps it: what an address read back to its letters keeps
// as its escape, and what no way out of the kit lets through (see readable()
// and NOTHING in pick.js).
const MADE_FOR = [
  String.raw`(?<=[\p{Extended_Pictographic}#*0-9])[\ufe0e\ufe0f]`,
  String.raw`(?<=\p{Ideographic})[\ufe00-\ufe02\u{e0100}-\u{e011f}]`,
  String.raw`(?<=(?=\p{L})\p{Script=Mongolian})(?:[\u180b-\u180d\u180f]|\u180e(?=(?=\p{L})\p{Script=Mongolian}))`,
  String.raw`(?<=(?![\0-\x7f])[\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}])[\u200c\u200d]`,
].join("|");
const UNSEEN = new RegExp(`(?!${MADE_FOR})[\\ufff9-\\ufffb\\u{13430}-\\u{1343f}\\p{Default_Ignorable_Code_Point}]`, "gu");

module.exports = { withoutHidden, pageWords, UNSEEN };
