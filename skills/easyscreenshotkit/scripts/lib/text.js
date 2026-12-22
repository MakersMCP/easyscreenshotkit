"use strict";

// A site's words without the characters no screen shows: a page's title, its
// headings and the words of its links, as the kit takes them in (see
// heldInfo() and heldLinks() in shots.js). They can spell words that a
// person who reads the kit's files does not see and an agent that reads them
// does (kit lessons 3.18): until 0.2.0 a title whose letters each had a run
// of variation selectors after them brought such words into SCREENSHOTS.md,
// manifest.json and what --json prints. Which characters those are, and where
// a language or an emoji needs one, is in unseen.js, the same file in every
// kit. The user's own paths and names are never cleaned so, as a folder's
// name without its joiner is another path.
// What comes in without it, as a manifest's sizes or a label in a steps file
// of someone else's, is held at every way out (see NOTHING in pick.js).

const { withoutHidden } = require("./unseen");

// A page's words as the kit takes them in, held to their length already:
// without those characters, and without a space that a cut, or a character
// left out, leaves at either end. Words in ASCII alone have none of them.
const pageWords = (text) => (/[^\u0000-\u007f]/.test(text) ? withoutHidden(text) : text).trim();

module.exports = { pageWords };
