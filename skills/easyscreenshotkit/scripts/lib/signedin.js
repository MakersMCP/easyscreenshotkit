"use strict";

// What this kit alone does with an address that has a user name and a
// password in it (see signed.js): it opens the site's other pages with those
// of the address given (signin.js says how the browser gets them), tells a
// page's words without them, and names an address a steps file or --page wrote.

const { readUrl } = require("./readurl");
const { told, unsigned, mistyped } = require("./signed");

// What a page said of itself, as its title, told without the two: with the
// address the run was given and the one the page landed on, as the tab that
// read it holds them (see openTab() in chrome.js).
const saidBy = (cdp, value) => told(value, ...((cdp && cdp.given) || []), (cdp && cdp.landed) || "");

// An http address at https, its user name and its password kept, or "" for any
// other: the browser goes there by itself from an http address, for a host that
// asks for https and, on port 80, for one on the public internet it can reach
// there, and takes the two along. The same host on the same port, but 443 for 80.
function overHttps(raw) {
  const url = readUrl(raw);
  if (!url || url.protocol !== "http:") return "";
  url.protocol = "https:";
  return url.href;
}

// An address (a URL) with no user name and no password, with those of the
// first of `others` that has them and is on its scheme, host and port, or that
// the browser went there from (see overHttps()): a steps file's visit is
// written without the two, a tour's demo.yaml among them, and opens its page
// with those of the address the demo is given, and a page tells its own
// address, and so that of its manifest, without them (see signin.js).
function withUserOf(url, ...others) {
  if (url.username || url.password) return url;
  const at = (one) => one && one.origin === url.origin && /^https?:$/.test(one.protocol);
  const own = others.map((other) => readUrl(other)).find((other) => other && (other.username || other.password) && (at(other) || at(readUrl(overHttps(other.href)))));
  if (own) {
    url.username = own.username;
    url.password = own.password;
  }
  return url;
}

// Whether an address of a visit or of --page that was typed with a slash or
// its colon short (http:/ann:pw@acme.com/x) was read, from the page it was
// read from, as a path of that page's site, with the user name and the
// password in it: no page is meant by that, and the two would stand in every
// word that names it. A path such as http/2 stays one, and so does what was
// read as the address it means. url: what it was read as, or null.
function readAsPath(text, url) {
  if (!mistyped(text)) return false;
  const [, colon, slashes, rest] = /^\s*https?(:?)([/\\]+)(.*)$/is.exec(text);
  // The user's part of a path's address is the one of the page it was read from.
  const meant = colon && url ? readUrl(text) : null;
  if (meant && ["username", "password", "pathname"].every((part) => meant[part] === url[part])) return false;
  return colon || slashes.length > 1 ? /^[^/\\?#@]+@|^[^@]*:[^@]*@/.test(rest) : /^[^/\\@]+:[^@]*@/.test(rest);
}

// An address of a visit or of --page for the words that name it: as it was
// written, where it is a path or a web address that can be read, and else, or
// where it can be read as a path (see readAsPath()), as a refusal quotes it
// (see unsigned() in signed.js), as nothing finds the user's part in it.
function asNamed(raw) {
  const text = String(raw).trim();
  if (readAsPath(text, null)) return unsigned(text);
  const whole = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : /^[/\\]{2}/.test(text) ? `https:${text}` : "";
  if (!whole) return text;
  const url = readUrl(whole);
  return url && /^https?:$/.test(url.protocol) ? text : unsigned(text);
}

module.exports = { saidBy, withUserOf, readAsPath, asNamed };
