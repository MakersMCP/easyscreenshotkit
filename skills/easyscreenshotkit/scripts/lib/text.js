"use strict";

// A site's words without the characters no screen shows: a page's title, its
// headings and the words of its links, as the kit takes them in (see
// heldInfo() and heldLinks() in shots.js). They can spell words that a
// person who reads the kit's files does not see and an agent that reads them
// does (kit lessons 3.18): until 0.2.0 a title whose letters each had a run
// of variation selectors after them brought such words into SCREENSHOTS.md,
// manifest.json and what --json prints. The user's own paths and names are
// never cleaned so, as a folder's name without its joiner is another path.
// What comes in without it, as a manifest's sizes or a label in a steps file
// of someone else's, is held at every way out (see NOTHING in pick.js).

// All that Unicode has for characters no screen shows, as part of a
// pattern's class: its default ignorable ones (the zero width characters,
// the marks, embeddings, overrides and isolates of bidi text, the soft
// hyphen, the Hangul fillers, the byte order mark, the variation selectors
// and the tags among them), the interlinear annotation characters and the
// format controls of Egyptian hieroglyphs.
const UNSHOWN = String.raw`\ufff9-\ufffb\u{13430}-\u{1343f}\p{Default_Ignorable_Code_Point}`;

// What a language or an emoji needs of them, each where it is needed, as the
// lookarounds of a pattern. Anywhere else one can carry bits no screen shows:
// a sentence of them in one title.
//  - The text and the emoji presentation selector after an emoji, and the
//    emoji one after the digit, # or * of a keycap.
//  - After an ideograph the selectors that Unicode's registered sequences
//    have, U+FE00 to U+FE02 and U+E0100 to U+E011F (its database of
//    2026-08-03), as Japanese names need one. Any other of the 256 would
//    carry a letter after each ideograph.
//  - The two of the punctuation of Chinese and Japanese, which set it in its
//    square, and Myanmar's. The two of the curly quotes, which few fonts
//    know, go, as English has such a quote in every "don't".
//  - Mongolian's free variation selectors after one of its letters, and its
//    vowel separator between two.
//  - The zero width joiner and non-joiner beside a letter, a mark or a digit
//    of a script that needs them: Persian parts a word with one, after a
//    digit or a Latin name too. By the script a character is of (Script), not
//    by those it is used in as well (Script_Extensions), as Syriac shares the
//    dots of an "a" that has them as a character of their own. After Latin,
//    Greek or Cyrillic letters, or two at a time, they show nothing.
//  - The joiner between the parts of an emoji.
//  - The tags of the flags of England, Scotland and Wales. All others spell
//    ASCII that no screen shows.
// A text is cleaned as a whole: one that starts with a selector loses it, as
// a text node of a page does whose letter ends the node before it.
const JOINING = ["Arabic", "Hebrew", "Syriac", "Thaana", "Nko", "Adlam", "Mandaic", "Mongolian", "Phags_Pa", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam", "Sinhala", "Tibetan", "Myanmar", "Khmer", "Balinese", "Javanese", "Chakma", "Meetei_Mayek", "Newa", "Tirhuta"].map((script) => `\\p{Script=${script}}`).join("");
const NEEDS_JOINER = `(?![${UNSHOWN}])[${JOINING}]`;
const MONGOLIAN = String.raw`(?=\p{L})\p{Script=Mongolian}`;
const FLAG = String.raw`\u{1f3f4}\u{e0067}\u{e0062}(?:\u{e0065}\u{e006e}\u{e0067}|\u{e0073}\u{e0063}\u{e0074}|\u{e0077}\u{e006c}\u{e0073})\u{e007f}`;
const MADE_FOR = [
  String.raw`(?<=\p{Extended_Pictographic})[\ufe0e\ufe0f]`,
  String.raw`(?<=[#*0-9])\ufe0f(?=\u20e3)`,
  String.raw`(?<=\p{Ideographic})[\ufe00-\ufe02\u{e0100}-\u{e011f}]`,
  String.raw`(?<=[\u3001\u3002\uff01\uff0c\uff0e\uff1a\uff1b\uff1f])[\ufe00\ufe01]`,
  String.raw`(?<=(?=\p{L})\p{Script=Myanmar})\ufe00`,
  String.raw`(?<=${MONGOLIAN})[\u180b-\u180d\u180f]`,
  String.raw`(?<=${MONGOLIAN}[\u180b-\u180d\u180f]?)\u180e(?=${MONGOLIAN})`,
  // After the vowel signs and other marks its letter carries too.
  String.raw`(?<=${NEEDS_JOINER}\p{M}{0,4})[\u200c\u200d]`,
  String.raw`(?<![\u200c\u200d])[\u200c\u200d](?=${NEEDS_JOINER})`,
  String.raw`(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}]\ufe0f?)\u200d(?=\p{Extended_Pictographic})`,
  String.raw`(?<=(?=${FLAG})\u{1f3f4}[\u{e0061}-\u{e007a}]{0,5})[\u{e0061}-\u{e007f}]`,
].join("|");

// Each of those characters that is not where it is needed: what an address
// read back to its letters keeps as its escape, and what no way out of the
// kit lets through (see readable() and NOTHING in pick.js).
const UNSEEN = new RegExp(`(?=[${UNSHOWN}])(?!${MADE_FOR})[${UNSHOWN}]`, "gu");

// Those that nothing needs anywhere. They go first, as one between a letter
// and its joiner would part the two.
const NEVER = new RegExp(String.raw`(?![\u180b-\u180f\u200c\u200d\ufe00-\ufe0f\u{e0061}-\u{e007f}\u{e0100}-\u{e01ef}])[${UNSHOWN}]`, "gu");

// Text a site wrote without them. A byte order mark is a space, as between
// two words.
function withoutHidden(text) {
  return String(text).replace(/\ufeff/g, " ").replace(NEVER, "").replace(UNSEEN, "");
}

// The same as an expression for a page, where the search for a step's words
// runs it in a JavaScript world of the kit's own (see LOCATE in record.js).
const IN_PAGE = `((NEVER, UNSEEN) => ${withoutHidden})(${NEVER}, ${UNSEEN})`;

// A page's words as the kit takes them in, held to their length already:
// without those characters, and without a space that a cut, or a character
// left out, leaves at either end. Words in ASCII alone have none of them.
const pageWords = (text) => (/[^\u0000-\u007f]/.test(text) ? withoutHidden(text) : text).trim();

module.exports = { withoutHidden, pageWords, UNSEEN, IN_PAGE };
