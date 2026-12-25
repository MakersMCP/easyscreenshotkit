"use strict";

// How the kit reads an address it tells of (signed.js, signedin.js). It opens
// nothing and looks no name up.

// A web address as the URL parser reads it, or null for one it cannot read,
// or whose host, with its port, is longer than any the kit opens: the parser
// takes long over a host of many characters past ASCII (see plainHost() in
// address.js). A user name and a password before it can be of any length.
const HOST_MOST = 2_000;
function readUrl(raw) {
  const text = String(raw);
  if (text.length > HOST_MOST) {
    const [, site] = /^\s*[a-z][a-z0-9+.-]*:[/\\]*([^/\\?#]*)/i.exec(text) || [];
    if (site === undefined || site.length - (site.lastIndexOf("@") + 1) > HOST_MOST) return null;
  }
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

module.exports = { readUrl };
