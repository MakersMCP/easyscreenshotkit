"use strict";

// An address with a user name and a password in it, as a site not open to
// everybody is given: https://ann:pw@staging.acme.com. The page is read with
// both, as the browser needs them, and what the kit writes and prints is told
// without them: a kit is handed on, and a line lands in a log. The browser
// also puts both into every address of the page's own site it resolves, its
// links' and its manifest's among them, and into the one a script reads as the
// page's, which a page can make its title or hand on in another address,
// percent coded: /icon.png?of=https%3A%2F%2Fann%3Apw%40staging.acme.com.

// A web address as the URL parser reads it, or null for one it cannot read,
// or whose part before its path is longer than any the kit opens: the parser
// takes long over a host of many characters past ASCII (see plainHost() in
// address.js).
const HOST_MOST = 2_000;
function readUrl(raw) {
  const text = String(raw);
  if (text.length > HOST_MOST && !/^\s*[a-z][a-z0-9+.-]*:[/\\]*[^/\\?#]{0,2000}[/\\?#]/i.test(text)) return null;
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

// The start of an address of any kind in a text, as a page can try to open an
// ftp: one that a note then names: as it is or percent coded up to four times
// over, as one put into another that is put into a third is, all of it or its
// colon alone, as some programs leave the slashes.
const START = /(?::\/\/|%(?<over>(?:25){0,3})3a(?:\/\/|%\k<over>2f%\k<over>2f))/gi;
// What stands from there up to its host, by how often it is coded: the last @
// before a slash, a question mark, a hash or white space ends the user's part.
const USERS = [
  /([^\s/?#]*)@/y,
  ...["", "25", "2525", "252525"].map((over) => new RegExp(`((?:(?!%${over}(?:2f|3f|23|26))[\\w.!~*'()+:@%-])*)(?:@|%${over}40)`, "iy")),
];
const HAS_AT = /@|%(?:25)*40/;

// A text without the user's part of each address in it that `taken` says
// yes to.
function withoutUsers(text, taken) {
  if (!HAS_AT.test(text)) return text;
  let out = "";
  let done = 0;
  START.lastIndex = 0;
  for (let start; (start = START.exec(text)); ) {
    const at = START.lastIndex;
    const { over } = start.groups;
    const user = USERS[over === undefined ? 0 : over.length / 2 + 1];
    user.lastIndex = at;
    const own = user.exec(text);
    if (!own || !taken(own[1])) continue;
    out += text.slice(done, at);
    done = user.lastIndex;
    START.lastIndex = done;
  }
  return out + text.slice(done);
}

// A text as it is and percent decoded as often as it can be coded.
function decodings(text) {
  const all = [text];
  for (let k = 0; k <= USERS.length; k++) {
    try {
      const next = decodeURIComponent(all[k]);
      if (next === all[k]) break;
      all.push(next);
    } catch {
      break;
    }
  }
  return all;
}

// A line of the kit's own, as a note or an error, with each address in it
// told so. One a refusal has cut already (see unsigned) stays marked as cut.
const line = (text) => withoutUsers(String(text), (own) => own !== "...");

// An address without its user name and password, and without those of an
// address in it. One that has none stays as it is written, and so does what is
// no address.
function withoutUser(raw) {
  const text = String(raw === undefined || raw === null ? "" : raw);
  const url = text.includes("@") ? readUrl(text) : null;
  if (!url || !(url.username || url.password)) return line(text);
  url.username = "";
  url.password = "";
  return line(url.href);
}

// A value refused as it was written, for the refusal to quote: it was not read
// as an address, so all of it up to its last @ can be the two, but for the
// kinds of address where that is whom it writes to or calls.
const PERSONS = /^\s*(mailto|sips?|xmpp|skype|callto|facetime(-audio)?|im|sms(to)?):/i;
const unsigned = (text) => (PERSONS.test(text) ? String(text) : line(String(text).replace(/^(\s*[a-z][a-z0-9+.-]*:[/\\]+)?.*@/is, "$1...@")));
// The same for a value that is no address at all, as an option the kit does
// not have, and can hold one.
const unsignedIn = (value) => {
  const text = String(value);
  const start = /:[/\\]+/.exec(text);
  const [from, to] = [start ? start.index + start[0].length : 0, text.lastIndexOf("@")];
  return line(start && to >= from ? `${text.slice(0, from)}...${text.slice(to)}` : text);
};

const literal = (text) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");

// The user name and the password of the addresses given, where a page's own
// words hold them: `known`, each way they can be written, and `alone`, what
// finds them with no https: before them, as in //ann:pw@acme.com, or null. A
// name with no password counts there only behind the two slashes, as else it
// can be somebody's mail address.
function ofGiven(given) {
  const known = new Set();
  const alone = [];
  const starts = new Set();
  for (const raw of given) {
    const url = readUrl(raw);
    if (!url || !(url.username || url.password)) continue;
    const user = `${url.username}${url.password && `:${url.password}`}`;
    const before = url.username && url.password ? "(?:(?<![\\w.%-])|(?<=2f))" : "(?:(?<=\\/\\/)|(?<=2f))";
    for (const way of decodings(user)) {
      known.add(way);
      for (let [text, times] = [`${way}@`, 0]; times < USERS.length; text = encodeURIComponent(text), times++) {
        alone.push(before + literal(text));
        starts.add(text.slice(0, text.length - (times ? 2 * times + 1 : 1)));
      }
    }
  }
  return { known, starts, alone: alone.length ? new RegExp([...new Set(alone)].join("|"), "gi") : null };
}

// The end of a text that breaks off where the user's part of an address starts.
const AT_USER = /(?::\/\/|%(?:25)*3a(?:\/\/|%(?:25)*2f%(?:25)*2f))$/i;
// Words a page's reader cut to a length, with no part of a user name and a
// password at their end: cut ahead of its @, an address shows the start of the
// two (starts, in each way they can be written) right behind its slashes.
function notCutIn(text, starts) {
  for (const start of starts) {
    for (let length = Math.min(start.length, text.length); length > 0; length--) {
      if (text.endsWith(start.slice(0, length)) && AT_USER.test(text.slice(0, text.length - length))) return text.slice(0, text.length - length);
    }
  }
  return text;
}

// What the kit read of a site, with each address in it told so, and in the
// page's own words the user name and the password of the addresses given
// alone, the one the kit was asked for and the one that led to: words that
// show how an address with one is written are the page's to say.
function told(value, ...given) {
  const { known, starts, alone } = ofGiven(given);
  const ours = (own) => decodings(own.replace(/\+/g, " ")).some((way) => known.has(way)) || known.has(own);
  const words = (text) => (alone ? withoutUsers(text, ours).replace(alone, "") : text);
  const clean = (text) => notCutIn(!HAS_AT.test(text) ? text : words(/^(https?|wss?):\/\/\S+$/i.test(text) ? withoutUser(text) : text), starts);
  // Its copy, made with no call inside a call: a page's tree can be deeper
  // than those go.
  const whole = { value };
  const left = [[whole, "value"]];
  while (left.length) {
    const [holder, name] = left.pop();
    const one = holder[name];
    if (typeof one === "string") holder[name] = clean(one);
    else if (one && typeof one === "object") {
      const copy = Array.isArray(one) ? [...one] : { ...one };
      holder[name] = copy;
      for (const key of Object.keys(copy)) left.push([copy, key]);
    }
  }
  return whole.value;
}

// What a page said of itself, as its title, told so: with the address the run
// was given and the one the page landed on, as the tab that read it holds them
// (see openTab() in chrome.js).
const saidBy = (cdp, value) => told(value, ...((cdp && cdp.given) || []), (cdp && cdp.landed) || "");

// A kit's error, its message and its stack told so.
function unsignedError(err) {
  if (err instanceof Error) for (const part of ["message", "stack", "reason"]) if (typeof err[part] === "string") err[part] = line(err[part]);
  return err;
}

// An address (a URL) with no user name and no password, with those of the
// first of `others` that is on its scheme, host and port: a steps file's
// visit is written without the two, a tour's demo.yaml among them, and opens
// its page with those of the address the demo is given.
function withUserOf(url, ...others) {
  if (url.username || url.password) return url;
  const own = others.map((other) => readUrl(other)).find((other) => other && other.origin === url.origin && /^https?:$/.test(other.protocol));
  if (own) {
    url.username = own.username;
    url.password = own.password;
  }
  return url;
}

module.exports = { withoutUser, line, unsigned, unsignedIn, told, saidBy, unsignedError, withUserOf };
