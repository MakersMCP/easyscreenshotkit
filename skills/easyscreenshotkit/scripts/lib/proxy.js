"use strict";

// The run's own proxy, the browser's one way to the network. The browser is
// started with --proxy-server naming it, on 127.0.0.1, and with a
// --proxy-bypass-list that begins with <-loopback>, so its requests for this
// machine's own addresses come here too. The one host that list names, the
// one Chrome's updater reports to, does not come here: its requests go to
// the browser's own lookup, which finds no name, and end there, so nothing
// is sent to it (see start() in chrome.js). It takes two kinds of
// request: a plain http one, its address written whole (GET http://host/x),
// and a CONNECT tunnel to a host and port, which carries https, wss and ws.
// Each is judged by the run's rule (see guardFor() in address.js): the
// address is opened only when the rule opens it, the host is looked up by
// the run's own lookup, which keeps the answers of the last RECORDS_MOST
// names it was asked (see addressesOf() in address.js), and the connection
// goes to an address that lookup gave and the rule judged, never to an
// answer of the DNS the rule did not judge. Anything
// else is not passed on, and recorded with the address and the reason: a
// tunnel is answered 403, and a plain http request, or one whose site could
// not be reached, gets no answer at all, its connection closed, as the
// browser's own connection to a site that is down fails. What the proxy did
// not pass on is told by those records (see refusalOf() and unreachedOf()),
// never by what it sends: an answer of its own to a plain http request is
// one a page can read, headers and all, so a mark in it that told the run
// the proxy wrote it, a secret one included, was a mark a site could learn
// and then send with its own answers, which the run then took for the
// proxy's refusal, in the site's own words.
//
// The rules the browser is held to over the DevTools protocol judge the
// documents it loads before their requests go (see guardBrowser()), which
// gives the words a page left out or a move refused is named with; this is
// what holds whatever made a request. Without it the browser asked the DNS
// for a name itself, so a site whose DNS server answered the run with a
// public address and the browser with 127.0.0.1 had the browser show the
// machine's own page; and the browser made requests no rule of the run saw: a
// speculation rule's prefetch, the fetch of a certificate's issuer, the
// well-known file WebAuthn asks a site for, a service worker's fetches, a
// WebSocket, and a page's pictures, styles, scripts and data at any address.
//
// It listens on 127.0.0.1 alone, on a port the system gives, for as long as
// its browser runs. Another program of this machine can use it too, and
// gets what the browser gets: the addresses the run's rule opens.

const net = require("net");
const http = require("http");
const crypto = require("crypto");
const { NOT_WEB, RECORDS_MOST, ADDRESS_SHOWN, shownAddress } = require("./address");

// How a connection to an address is made: to `host`, an IP address the
// rule judged, on `port`. A test stands a server of its own on 127.0.0.1
// in for a site on the public internet by putting another function here.
const dialer = { connect: (options) => net.connect(options) };

// What a request with no rule to judge it by is: the proxy of a browser
// that draws the kit's own pages, which opens no address of the web.
const NO_RULE = "not an address this browser opens";

// A connection to a host that has not been made in this time is given up
// on, whichever of its addresses were tried; and an address that has not
// connected in STAGGER_MS has the next one tried beside it, and once each
// was, another connection to them (see dial()).
const CONNECT_MS = 30_000;
const STAGGER_MS = 250;

// The most a request's headers may hold, as a browser takes them: Node.js's
// own limit, 16 KB, refused a request with a site's cookies past it. The
// most an answer may hold up to the end of the status line of the request's
// own answer, its informational answers before it included, for the proxy
// to put two lines in after that line (see closing()).
const HEADERS_MAX = 256 * 1024;

// The headers that are of one connection and not passed on (RFC 9110).
const HOP = new Set(["connection", "proxy-connection", "keep-alive", "proxy-authorization", "proxy-authenticate", "te", "trailer", "transfer-encoding", "upgrade"]);


// Marks a connection of the browser's that carried a site's answer, which
// the browser was told to close (see closing()).
const CARRIED = Symbol("carried");
// Marks a connection of the browser's with the key of what its first line
// asks for (see askedBy() and headOverOf()).
const ASKED = Symbol("asked");

// The words Chrome gives a document whose connection failed, by the code
// the system gave the proxy, and the reason Fetch.failRequest gives it so
// (see guardBrowser()). Through the proxy the browser hears only that the
// tunnel or the answer failed.
const CHROME_WORDS = {
  ECONNREFUSED: ["net::ERR_CONNECTION_REFUSED", "ConnectionRefused"],
  ETIMEDOUT: ["net::ERR_CONNECTION_TIMED_OUT", "TimedOut"],
  EHOSTUNREACH: ["net::ERR_ADDRESS_UNREACHABLE", "AddressUnreachable"],
  ENETUNREACH: ["net::ERR_ADDRESS_UNREACHABLE", "AddressUnreachable"],
  ECONNRESET: ["net::ERR_CONNECTION_RESET", "ConnectionReset"],
};
const wordsFor = (code) => CHROME_WORDS[code] || ["net::ERR_CONNECTION_FAILED", "ConnectionFailed"];

// A host and port as the proxy keys them: the URL parser's host, lowercased
// and with an IPv6 address in brackets, and its port, the scheme's own when
// none is written.
function authorityOf(url) {
  const port = url.port || (url.protocol === "https:" || url.protocol === "wss:" ? "443" : "80");
  return `${url.hostname}:${port}`;
}

// The way the browser asks the proxy for an address: a plain http request
// ("http") for an http one, and a tunnel ("tunnel") for any other, as
// https, wss and ws go.
const kindOf = (url) => (/^http:/i.test(String(url)) ? "http" : "tunnel");

// What the proxy keeps of a host and port it did not pass on is kept by
// keyOf(), a digest of the way the browser asked for them and of them, 44
// characters however long they are, and never by the host itself: a host
// can be as long as a request's head allows (see HEADERS_MAX), and the
// proxy kept each host it refused whole, twice, for the whole run, and the
// run's lookup once more (see addressesOf() in address.js), so 800 requests
// to hosts of 120,000 characters that the rule refused left 276 MB in the
// run's heap, where they now leave 0.8 MB (Node.js 22.22).
const keyOf = (kind, authority) => crypto.createHash("sha256").update(`${kind} ${authority}`).digest("base64");

// A host and port longer than AUTHORITY_MOST characters is more than a name
// DNS can resolve and a port take, but not always one the run's rule
// refuses: the rule reads a name without the dots that can end it (see
// lookupKey() in address.js), so localhost with 300 dots after it is
// judged, and connected to, as localhost. The watch of a page's own files
// keeps only the key of such a host and port while a request for it is out
// (see whereOf() in page.js), and the proxy's views of its records for a
// reader leave such a host out (see refused and unreached in startProxy()).
const AUTHORITY_MOST = 300;

// The most records of what it did not pass on that the proxy keeps (see
// startProxy()), and the most hosts and ports each of its views for a
// reader holds, is RECORDS_MOST of address.js: past it the oldest goes, and
// the proxy counts it.

// The most of the scheme, host and port of an address that the notes show
// (see siteOf()): what they print of it, as the kit's words name an address
// (see shownAddress() in address.js).
const SHOWN_MOST = ADDRESS_SHOWN;

// The path and query of a plain http request as the browser wrote them,
// after the host of its address (raw) whose URL is url: the URL parser's
// own form of them drops a ? with nothing after it, so a page's
// fetch("/ask?") reached the site as /ask. A fragment, which no browser
// sends, is left out, as the URL parser leaves it out, and a target written
// as no browser writes one, with no path or with a \ in it, goes in the URL
// parser's form.
function targetOf(raw, url) {
  const rest = String(raw).slice(String(raw).indexOf("//") + 2);
  const at = rest.search(/[/?#\\]/);
  const tail = at < 0 ? "" : rest.slice(at).split("#")[0];
  return tail.startsWith("/") && !tail.includes("\\") ? tail : `${url.pathname}${url.search}`;
}

// The authority of an address as the browser asks for it, or "".
function authorityOfUrl(raw) {
  try {
    return authorityOf(new URL(String(raw)));
  } catch {
    return "";
  }
}

// The key the proxy keeps what it did not pass on of the host and port of
// an address by, the way the browser asks for that address (see keyOf()),
// or "" for what no URL parser takes.
function keyOfUrl(raw) {
  const at = authorityOfUrl(raw);
  return at ? keyOf(kindOf(raw), at) : "";
}

// What the proxy reads of a request's target, the address on its first
// line, to tell which request a head it refused for its length was (see
// headOverOf()): its first TARGET_READ characters. The browser writes there
// the whole address of a plain http request, without its user part and its
// fragment, and the host and port of a tunnel, and either can make the head
// pass HEADERS_MAX by itself. They are kept by the digest of the way and of
// those characters (see keyOf()), never as they are. FIRST_READ: the bytes read
// of a connection's first line for it, the method before the target
// included.
const TARGET_READ = 4_096;
const FIRST_READ = TARGET_READ + 32;
const targetKey = (kind, target) => keyOf(kind, String(target).slice(0, TARGET_READ));

// The key of the target the browser writes on the first line of its request
// to the proxy for an address (raw) (see TARGET_READ): the address without
// its user part and its fragment for an http one, and its host and port for
// a tunnel; "" for one no URL parser takes. Asked for
// http://user:pw@127.0.0.1:<port>/, Chrome 155 wrote http://127.0.0.1:<port>/
// there, while its own events name the address with the user part: with
// the user part left in, a page asked for so whose site's cookies passed
// HEADERS_MAX was not told as too long. The address is the browser's own
// form (see openOnce() in chrome.js), whose user part ends at an @ before
// any / ? or #.
function targetKeyOfUrl(raw) {
  const text = String(raw);
  if (kindOf(text) === "http") {
    const hash = text.indexOf("#");
    return targetKey("http", (hash < 0 ? text : text.slice(0, hash)).replace(/^(http:\/\/)[^/?#]*@/i, "$1"));
  }
  const authority = authorityOfUrl(text);
  return authority ? targetKey("tunnel", authority) : "";
}

// The key of the target on the first line in the first bytes of a
// connection (see TARGET_READ): the host and port of a CONNECT, the way a
// tunnel is asked for, or the address of any other request; "" for bytes
// with no target in them.
function askedBy(bytes) {
  const text = bytes.toString("latin1");
  const space = text.indexOf(" ");
  if (space < 1) return "";
  const rest = text.slice(space + 1);
  const end = rest.search(/[ \r\n]/);
  return targetKey(text.slice(0, space) === "CONNECT" ? "tunnel" : "http", end < 0 ? rest : rest.slice(0, end));
}

// The most times the proxy keeps, for one target (see TARGET_READ), of the
// requests of the browser's that it took, their heads within HEADERS_MAX
// (see takenOf()): more than the requests one navigation sends for one
// address, as Chrome 155 ended a page that led back to itself at every
// answer with net::ERR_TOO_MANY_REDIRECTS after its 20th request.
const TAKEN_MOST = 32;

// What a note of a request the proxy did not pass on takes of its address
// (see watchProxy() in chrome.js), or null for what no URL parser takes:
// key, by which the proxy keeps its record of the host and port (see
// keyOf()); place, a digest of the host and port alone, whichever way the
// browser asked for them, as a page is told of a host and port once; and
// shown, the scheme, host and port as an address of their own, cut to
// SHOWN_MOST characters by shownAddress() of address.js, a copy of its own,
// as a part cut from a string keeps the whole string in V8. Only the part
// up to the path is read, found by one scan, so a long path or query costs
// nothing more: read whole, 2,000
// addresses of 100,000 characters took 248 to 288 ms of the thread. null
// too for an address with no host, as data: and blob: are written, which
// the proxy is never asked for.
function siteOf(raw) {
  const text = String(raw);
  const colon = text.indexOf(":");
  if (colon < 1 || colon > 30 || !text.startsWith("//", colon + 1)) return null;
  let end = colon + 3;
  for (; end < text.length; end++) {
    const code = text.charCodeAt(end);
    if (code === 0x2f || code === 0x3f || code === 0x23 || code === 0x5c) break;
  }
  let url;
  try {
    url = new URL(end < text.length ? `${text.slice(0, end)}/` : text);
  } catch {
    return null;
  }
  const at = authorityOf(url);
  const shown = `${url.protocol}//${url.host}`;
  return { key: keyOf(kindOf(raw), at), place: keyOf("", at), shown: shownAddress(shown) };
}

// The addresses a lookup that the rule gave hands back for a host: those it
// judged (see lookupFor() in address.js). Fails with why set, what the
// address is, when that lookup refuses one.
function addressesBy(lookup, hostname) {
  return new Promise((resolve, reject) => {
    lookup(hostname, { all: true }, (err, list) => (err ? reject(err) : resolve(list)));
  });
}

// A connection to one of `list`, the addresses of a host the rule judged,
// in their order: the next is tried beside the ones under way once none has
// connected in STAGGER_MS, or at once when one fails, as a browser tries a
// host's addresses, and the first to connect is taken and the others ended.
// An address the list holds twice, as a resolver can give each answer more
// than once, is tried once in that order. Once each address is under way,
// another connection to them, in turn, is started beside those each
// STAGGER_MS that none has connected, EXTRA in all, as the browser starts a
// second connection to a host that has not answered in a quarter of a
// second: with one connection to each address, one the network lost, on a
// lossy path, behind a NAT or a load balancer with a backend that does not
// answer, cost a page CONNECT_MS and then the page, where the browser's
// second connection got through. One that fails has the next connection
// started at once; an address whose connection failed in a way that says
// it would fail again (see DEAD) is not tried again, and once every address
// under way has failed so, the dial fails then: a host that refuses fails
// at once. Counted as one to try again, the IPv6 address of a host on a
// machine with no IPv6, which fails at once with ENETUNREACH, had one of
// the two more connections go there, and beside an IPv4 connection the
// network lost, one more started, at half a second, where two were to
// start from a quarter of a second. All of it is given up CONNECT_MS after
// it began. Each dial is kept in `dials`
// while it goes, so that the proxy's close() ends it: its connections under
// way are ended, its timers cleared, and no other address is tried. Tried
// one after another with 30 s each, a picture on a host whose four
// addresses did not answer kept the run's process alive two minutes after
// it had saved, and longer where the resolver gave each address five
// times. Fails with the last error.
const EXTRA = 2;

// The codes of a connection that failed before it was made that say the
// address would fail again at once: it refused, or this machine has no way
// to it or no address to send from.
const DEAD = new Set(["ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "EADDRNOTAVAIL"]);

function dial(list, port, dials) {
  const seen = new Set();
  const addresses = list.filter(({ address }) => !seen.has(address) && seen.add(address));
  return new Promise((resolve, reject) => {
    // The connections under way, each with its address, and the addresses
    // that are not tried again.
    const tries = new Map();
    const refusing = new Set();
    // The next address not tried yet, and the connections started beside
    // them once each was.
    let next = 0;
    let extra = 0;
    let last = null;
    let over = false;
    let stagger = null;
    let limit = null;
    const end = (err, socket) => {
      if (over) return;
      over = true;
      clearTimeout(stagger);
      clearTimeout(limit);
      dials.delete(entry);
      for (const one of tries.keys()) if (one !== socket) one.destroy();
      tries.clear();
      if (err) reject(err);
      else resolve(socket);
    };
    const entry = { stop: () => end(Object.assign(new Error("the proxy has closed"), { code: "ECONNABORTED" })) };
    const failed = () => end(last || Object.assign(new Error("no address"), { code: "ENOTFOUND" }));
    // A connection to one address: whether it was started. Nagle's
    // algorithm is off on it, as the browser has it off on the connections
    // it makes itself: with it on, the browser's request in a tunnel, which
    // it writes after its last part of the TLS handshake, waited until the
    // site had acknowledged that part, which a site can hold back 40 ms or
    // more, so each tunnel a page opened, one for each host of its pictures
    // too, waited that long for its first answer.
    const start = ({ address, family }) => {
      let socket;
      try {
        socket = dialer.connect({ host: address, port: Number(port), noDelay: true, ...(family ? { family } : {}) });
      } catch (err) {
        // A port or an address the system will not connect to at all.
        last = err;
        refusing.add(address);
        return false;
      }
      tries.set(socket, address);
      socket.once("connect", () => end(null, socket));
      // Kept for the socket's life: an error with no listener is thrown at
      // the process.
      socket.on("error", (err) => {
        socket.destroy();
        if (over || !tries.delete(socket)) return;
        last = err;
        if (err && DEAD.has(err.code)) refusing.add(address);
        another();
      });
      return true;
    };
    // The next connection: to the next address not tried yet, or, while
    // one is still under way, another to them in turn, past those that are
    // not tried again.
    const another = () => {
      clearTimeout(stagger);
      if (over) return;
      let started = false;
      while (!started && next < addresses.length) started = start(addresses[next++]);
      const open = addresses.filter((one) => !refusing.has(one.address));
      if (!started && tries.size && open.length && extra < EXTRA) start(open[extra++ % open.length]);
      if ([...tries.values()].every((one) => refusing.has(one))) return failed();
      if (next < addresses.length || extra < EXTRA) stagger = setTimeout(another, STAGGER_MS);
    };
    dials.add(entry);
    limit = setTimeout(() => end(Object.assign(new Error(`no connection in ${CONNECT_MS / 1000} s`), { code: "ETIMEDOUT" })), CONNECT_MS);
    another();
  });
}

// An answer to a plain http request goes to the browser as the site sent
// it, for the browser's own parser to read, as it reads one it gets itself:
// Node.js's parser refused answers the browser reads, as one whose lines
// end in a bare line feed, one with both Content-Length and
// Transfer-Encoding, a header folded onto a second line, a control
// character in a value, a space before a header's colon or in its name and
// a chunk's size followed by a space, so such a page failed where 0.1.3
// took it, and a status under 100 crashed the run. Two lines are put in,
// Connection: close and Proxy-Connection: close, after the status line of
// the answer the request gets, past the informational answers (1xx) before
// it, so the browser does not send another request on that connection; one
// it sends there all the same is ended (see CARRIED), and the browser sends
// it again on a new one. The heads are read as the browser reads them
// (Chrome's HttpUtil and HttpResponseHeaders): a head's status line starts
// with HTTP, in any case, at one of its first five bytes, and ends at its
// first line feed; its code is the digits after the spaces that follow its
// first space, and with no space or no digits there it is 200; one from 100
// to 199 is informational, and its head ends where a line feed follows a
// line feed, a carriage return between them or not. So a status line with
// a line break or other bytes before HTTP, with no version, with no space
// before its code or with no code, as the browser reads them, gets the two
// lines too, where the browser sent its next request on such a connection.
// An answer with no status line at its start, or one whose status line of
// the request's own answer does not end within its first HEADERS_MAX bytes,
// goes as it came, whatever parts it comes in, where that was decided by how
// much of it had come when the reader looked: an answer whose informational
// heads ran past HEADERS_MAX got the two lines when the part that held their
// end held that line too, and went as it came when it did not, so the
// suite's test of such an answer failed now and then. closing() gives a
// reader for one answer: read(bytes) takes what came next, and gives the
// bytes to pass on once that line is found or the answer is not one to put
// it in, else null while more is needed; held() gives what it holds, for an
// answer that ended before. Each byte is read once: where the reading
// started again at the answer's first byte for each part that came, and
// made text of all that came after each informational head, a site that
// answered with a megabyte of "HTTP/1.1 100 Continue" heads held the run's
// main thread two minutes, past its --timeout and its signals.
const HTTP = Buffer.from("http");

function closing() {
  let held = Buffer.allocUnsafe(16 * 1024);
  let size = 0;
  // Where the head being read starts, where its status line starts (-1 until
  // it is found), and how far it has been read.
  let head = 0;
  let status = -1;
  let at = 0;
  // In an informational head, read to its end: whether the last byte read
  // was a line feed, or a carriage return right after one.
  let skipping = false;
  let lf = false;
  const keep = (data) => {
    if (size + data.length > held.length) {
      const bigger = Buffer.allocUnsafe(Math.max(held.length * 2, size + data.length));
      held.copy(bigger, 0, 0, size);
      held = bigger;
    }
    data.copy(held, size);
    size += data.length;
  };
  // The bytes to pass on, with the two lines put in after the line feed at
  // `after`, or as they came for -1.
  const done = (after) => {
    const bytes = held.subarray(0, size);
    if (after < 0) return bytes;
    const end = held[after - 1] === 13 ? "\r\n" : "\n";
    return Buffer.concat([bytes.subarray(0, after + 1), Buffer.from(`Connection: close${end}Proxy-Connection: close${end}`), bytes.subarray(after + 1)]);
  };
  // Where HTTP starts in the head at `head`: an offset, -1 while more bytes
  // could still show it, or -2 when it is not there.
  const start = () => {
    for (let i = 0; i <= 4 && head + i + 4 <= size; i++) {
      let same = true;
      for (let j = 0; j < 4 && same; j++) same = (held[head + i + j] | 0x20) === HTTP[j];
      if (same) return head + i;
    }
    return size - head >= 8 ? -2 : -1;
  };
  // The code of the status line from `from` to its line feed at `to`, read
  // to its first carriage return as the browser reads it.
  const codeOf = (from, to) => {
    let end = from;
    while (end < to && held[end] !== 13) end++;
    let p = from;
    while (p < end && held[p] !== 32) p++;
    if (p === end) return 200;
    while (p < end && held[p] === 32) p++;
    const digits = p;
    while (p < end && held[p] >= 48 && held[p] <= 57) p++;
    if (p === digits) return 200;
    return p - digits > 9 ? Infinity : Number(held.toString("latin1", digits, p));
  };
  const read = (data) => {
    keep(data);
    for (;;) {
      if (skipping) {
        for (; at < size; at++) {
          const byte = held[at];
          if (byte === 10 && lf) break;
          if (byte === 10) lf = true;
          else if (byte !== 13 || held[at - 1] !== 10) lf = false;
        }
        if (at >= size) return size >= HEADERS_MAX ? done(-1) : null;
        skipping = false;
        head = at + 1;
        status = -1;
      }
      if (status < 0) {
        status = start();
        if (status === -2) return done(-1);
        if (status === -1) return size >= HEADERS_MAX ? done(-1) : null;
        at = status;
      }
      const line = held.subarray(0, size).indexOf(10, at);
      if (line < 0) {
        at = size;
        return size >= HEADERS_MAX ? done(-1) : null;
      }
      const code = codeOf(status, line);
      if (code < 100 || code > 199) return done(line < HEADERS_MAX ? line : -1);
      skipping = true;
      lf = true;
      at = line + 1;
    }
  };
  return { read, held: () => held.subarray(0, size) };
}

// Starts the proxy. ruleOf(): the run's rule at the moment a request comes
// (see guardFor()), or null for a browser that opens no address of the web.
// Resolves to { port, refused, unreached, probe, saw(kind), refusalOf(),
// refusalOfKey(), unreachedOf(), unreachedOfKey(), kept(), headOverOf(),
// takenOf(), reachable(), close() }: refusalOf(url), why the proxy refused
// the host and port of url the last time it was asked for them the way the
// browser asks for url, as said after "it is", and refusalOfKey(key) the
// same by the key of that way and of them (see keyOf()); unreachedOf(url)
// and unreachedOfKey(key), the code of the last connection to them, asked
// for so, that could not be made, or that was lost before the site
// answered; "" for none. A host and
// port the proxy connects to is taken out of both, as a run can give its
// browser another rule (see launch() in chrome.js). refused and unreached,
// views of the same for a reader of the proxy, as the tests: by host and
// port, whichever way they were asked for, for those of at most
// AUTHORITY_MOST characters. kept(): how many records the proxy holds, and
// how many it let go past RECORDS_MOST. probe: a host no lookup
// answers, and loopback, an address of this machine, the proxy's own with
// a path of its own, which the proxy answers itself, with saw(kind) saying
// whether a plain http request ("http") and a tunnel ("connect") for the
// host came, and for loopback a request sent through the proxy ("loopback")
// or one sent past it, straight to its port ("direct") (see proxySaid() in
// chrome.js). reachable(): resolves to "" once a connection of this process
// to the proxy is taken, else to the system's code for why not.
// headOverOf(url, since): whether the proxy refused the browser's request
// for url since since, in ms of the real time, as its head passed
// HEADERS_MAX, as an http address of more than about 128,000 characters
// makes it, its host written twice in it, a tunnel asked for so long a
// host, or a site's cookies past it: the proxy answers such a request 400
// with nothing in it, which Chrome 155 tells as
// net::ERR_HTTP_RESPONSE_CODE_FAILURE for a page and as
// net::ERR_TUNNEL_CONNECTION_FAILED for the tunnel (see openOnce() in
// chrome.js). The request is told by the first TARGET_READ characters of
// what its first line asks for (see targetKeyOfUrl()), so one for another
// address, as a page's script sends, is not url's: told by the time alone,
// a site's own empty 500 and a tunnel the proxy could not make were said to
// be too long while a page in the same browser kept sending fetches of
// 300,000 characters (Chrome 155). takenOf(url, since): how many requests
// of the browser's for url, told the same way, the proxy took since since,
// their heads within HEADERS_MAX; Infinity for TAKEN_MOST or more, and
// where it let go a target that had a request taken since since, as that
// request may have been url's, which comes only once more than
// RECORDS_MOST targets were taken since since. A try that sent more
// requests for url than the proxy took sent the one it refused; where it
// took as many, the one refused was another's (see openOnce() in
// chrome.js): a page's script that kept sending fetches of the address the
// kit opened next, with a header of 300,000 bytes, had that address's own
// empty 500 said to be too long (Chrome 155).
async function startProxy(ruleOf) {
  // What the proxy did not pass on the last time a host and port was asked
  // for in a way, by the key of that way and of them (see keyOf()): { why }
  // for one the rule refused, and { code } for one it could not connect to,
  // or whose connection was lost before the site answered. RECORDS_MOST at
  // most, the oldest let go first, and counted (dropped); one asked for
  // again counts as new.
  const records = new Map();
  let dropped = 0;
  // Its views for a reader (refused and unreached, see above): by host and
  // port, for those of AUTHORITY_MOST characters at most, RECORDS_MOST of
  // each at most, the oldest let go first.
  const refused = new Map();
  const unreached = new Map();
  const remember = (map, key, value) => {
    map.delete(key);
    map.set(key, value);
    if (map.size <= RECORDS_MOST) return;
    map.delete(map.keys().next().value);
    if (map === records) dropped++;
  };
  const recorded = (key) => (key && records.get(key)) || {};
  const seen = new Set();
  const probe = `${crypto.randomBytes(12).toString("hex")}.easyscreenshotkit.invalid`;
  const looped = `/${crypto.randomBytes(12).toString("hex")}`;
  const sockets = new Set();
  // The connections under way (see dial()), and whether the proxy has
  // closed, after which it dials nothing more.
  const dials = new Set();
  let closed = false;
  // The requests of the browser's that the proxy refused as their heads
  // passed HEADERS_MAX (see headOverOf()): when each was last refused, by
  // the key of its target (see TARGET_READ), RECORDS_MOST at most, the
  // oldest let go first.
  const headOvers = new Map();
  // The requests of the browser's that the proxy took, their heads within
  // HEADERS_MAX (see takenOf()): when it took each of the last TAKEN_MOST
  // for a target, by the key of the target, RECORDS_MOST targets at most,
  // the one taken longest ago let go first; and the latest of the times it
  // let go (takenGone), as a target whose times all came before a time
  // counts none since it, whatever target it was. With the time it let a
  // target go kept instead, once the proxy kept RECORDS_MOST targets, one
  // new target taken during a try was enough for a head the proxy refused
  // to lose its words.
  const taken = new Map();
  let takenGone = -Infinity;
  const took = (socket) => {
    const key = socket[ASKED];
    if (!key) return;
    const times = taken.get(key) || [];
    times.push(Date.now());
    if (times.length > TAKEN_MOST) times.shift();
    taken.delete(key);
    taken.set(key, times);
    if (taken.size <= RECORDS_MOST) return;
    const [gone, goneTimes] = taken.entries().next().value;
    taken.delete(gone);
    takenGone = Math.max(takenGone, goneTimes[goneTimes.length - 1]);
  };
  const keep = (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    // A socket with no error listener throws its error at the process.
    socket.on("error", () => socket.destroy());
    return socket;
  };
  const refuse = (authority, why, kind) => {
    remember(records, keyOf(kind, authority), { why });
    if (authority.length > AUTHORITY_MOST) return;
    remember(refused, authority, why);
    unreached.delete(authority);
  };
  const unreach = (authority, code, kind) => {
    remember(records, keyOf(kind, authority), { code });
    if (authority.length > AUTHORITY_MOST) return;
    remember(unreached, authority, code);
    refused.delete(authority);
  };
  const reached = (authority, kind) => {
    records.delete(keyOf(kind, authority));
    refused.delete(authority);
    unreached.delete(authority);
  };
  // What the rule says of an address: { why } for one it refuses, else {
  // list }, the addresses to connect to, which it judged.
  const judge = async (url) => {
    const rule = ruleOf();
    if (!rule) return { why: NO_RULE };
    const why = await rule.refuses(url.href).catch(() => NOT_WEB);
    if (why) return { why };
    try {
      return { list: await addressesBy(rule.lookupFor(url.href), url.hostname) };
    } catch (err) {
      if (err.why) return { why: err.why };
      return { error: err };
    }
  };

  // The browser's requests are read as leniently as a site's server reads
  // them (insecureHTTPParser): Node.js's own strict reading answered 400 to
  // a request whose header holds a control character or DEL, which a page's
  // fetch() may send and the site got from 0.1.3's browser. A header that
  // holds a NUL byte, which no browser sends and the lenient reading takes,
  // is refused (see below).
  const server = http.createServer({ requestTimeout: 0, maxHeaderSize: HEADERS_MAX, insecureHTTPParser: true }, (req, res) => {
    // A request on a connection that carried a site's answer, which the
    // browser was told to close (see closing()): it is ended, and the
    // browser sends the request again on a new connection.
    if (req.socket[CARRIED]) return void req.socket.destroy();
    took(req.socket);
    // The loopback probe sent past the proxy: straight to its port, with the
    // address's path alone.
    if (req.url === looped) {
      seen.add("direct");
      req.resume();
      res.writeHead(204, { "access-control-allow-origin": "*", connection: "close" });
      return res.end();
    }
    let url = null;
    try {
      url = new URL(req.url);
    } catch {
      url = null;
    }
    // An answer of the proxy's own, unless the browser has gone meanwhile,
    // after which the browser sends no other request on that connection.
    const answer = (status, headers, text) => {
      if (res.destroyed || res.headersSent) return;
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", connection: "close", ...headers });
      res.end(text);
    };
    // No answer at all, for a request the proxy does not pass on: the
    // browser's request fails as one to a site that closed its connection,
    // and the proxy's records say why (see refusalOf() and unreachedOf()). A
    // connection of the browser's to the proxy carries one request (see
    // answer() and closing()), so the browser sends none of them again on
    // another.
    const drop = () => {
      req.resume();
      req.socket.destroy();
    };
    // A request with its address written whole, over http: the browser asks
    // so for an http address and a tunnel for anything else.
    if (!url || url.protocol !== "http:") {
      req.resume();
      return answer(403, {}, "easyscreenshotkit's proxy takes plain http requests and CONNECT tunnels only.\n");
    }
    if (req.rawHeaders.some((part) => part.includes("\0"))) {
      req.resume();
      return answer(400, {}, "easyscreenshotkit's proxy takes no header with a NUL byte in it.\n");
    }
    if (url.hostname === probe || (url.hostname === "127.0.0.1" && url.port === String(server.address().port) && url.pathname === looped)) {
      seen.add(url.hostname === probe ? "http" : "loopback");
      req.resume();
      return answer(204, { "access-control-allow-origin": "*" }, "");
    }
    const authority = authorityOf(url);
    judge(url).then(
      async ({ why, list, error }) => {
        if (why) {
          refuse(authority, why, "http");
          return drop();
        }
        let socket;
        try {
          if (error) throw error;
          if (closed) throw new Error("the proxy has closed");
          socket = keep(await dial(list, url.port || "80", dials));
        } catch (err) {
          if (closed) return void res.destroy();
          unreach(authority, (err && err.code) || "ECONNREFUSED", "http");
          return drop();
        }
        reached(authority, "http");
        const client = req.socket;
        if (res.destroyed || client.destroyed || closed) return void socket.destroy();
        // The request goes on as the browser wrote it, byte for byte, its
        // path and query too (see targetOf()), with the headers that are of
        // the browser's connection to the proxy left out, the host its
        // address names, and Connection: close, so the site's connection
        // carries it alone. Node.js hands each header over as a string of
        // one character to a byte (latin1), which goes out so again: written
        // as UTF-8, every byte past ASCII went as two, so a cookie a page set
        // to "José" reached the site as "JosÃ©". A body the browser sent in
        // chunks is sent in chunks again, with no Content-Length beside it.
        const named = new Set(String(req.headers.connection || "").toLowerCase().split(",").map((one) => one.trim()).filter(Boolean));
        const chunked = /(^|,)\s*chunked\s*$/i.test(String(req.headers["transfer-encoding"] || ""));
        const lines = [`${req.method} ${targetOf(req.url, url)} HTTP/1.1`];
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
          const name = req.rawHeaders[i].toLowerCase();
          if (HOP.has(name) || named.has(name) || name === "host" || (chunked && name === "content-length")) continue;
          lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
        }
        lines.push(`Host: ${url.host}`, ...(chunked ? ["Transfer-Encoding: chunked"] : []), "Connection: close");
        socket.write(Buffer.from(`${lines.join("\r\n")}\r\n\r\n`, "latin1"));
        req.on("data", (data) => {
          if (!socket.write(chunked ? Buffer.concat([Buffer.from(`${data.length.toString(16)}\r\n`), data, Buffer.from("\r\n")]) : data)) {
            req.pause();
            socket.once("drain", () => req.resume());
          }
        });
        req.on("end", () => chunked && socket.write("0\r\n\r\n"));
        // The site's answer goes to the browser as it came (see closing()),
        // and the browser's connection ends with the site's, as the end of
        // an answer that says nothing of its length, or the end of one that
        // never came, which the browser names as it names one it gets
        // itself. A connection that fails before the site has sent anything
        // is kept as one that could not be made, with the system's code,
        // and the browser's is closed with no answer (see drop()).
        const reader = closing();
        let passing = false;
        const pass = (bytes) => {
          passing = true;
          client[CARRIED] = true;
          if (!client.write(bytes)) {
            socket.pause();
            client.once("drain", () => socket.resume());
          }
        };
        socket.on("data", (data) => {
          if (passing) return pass(data);
          const marked = reader.read(data);
          if (marked) pass(marked);
        });
        socket.on("end", () => {
          if (!passing) pass(reader.held());
          client.end();
        });
        socket.on("error", (err) => {
          if (!passing) unreach(authority, (err && err.code) || "ECONNRESET", "http");
          client.destroy();
        });
        client.on("close", () => socket.destroy());
      },
      () => drop(),
    );
  });
  // A tunnel, to a host and port written as CONNECT asks for them.
  server.on("connect", (req, client, head) => {
    took(client);
    const end = (status, text) => client.end(`HTTP/1.1 ${status}\r\nContent-Length: 0\r\nConnection: close\r\n${text ? `${text}\r\n` : ""}\r\n`);
    const parts = /^(\[[0-9A-Fa-f:.]+\]|[^\s:/?#@[\]\\]+):(\d{1,5})$/.exec(String(req.url || ""));
    let url = null;
    try {
      url = parts ? new URL(`https://${parts[1]}:${parts[2]}/`) : null;
    } catch {
      url = null;
    }
    if (!url) return end("403 Forbidden", "");
    if (url.hostname === probe) {
      seen.add("connect");
      return end("403 Forbidden", "");
    }
    const port = url.port || "443";
    const authority = `${url.hostname}:${port}`;
    judge(url).then(
      async ({ why, list, error }) => {
        if (why) {
          refuse(authority, why, "tunnel");
          return end("403 Forbidden", "");
        }
        let socket;
        try {
          if (error) throw error;
          if (closed) throw new Error("the proxy has closed");
          socket = keep(await dial(list, port, dials));
        } catch (err) {
          if (closed) return void client.destroy();
          unreach(authority, (err && err.code) || "ECONNREFUSED", "tunnel");
          return end("502 Bad Gateway", "");
        }
        reached(authority, "tunnel");
        if (client.destroyed || closed) return void socket.destroy();
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head && head.length) socket.write(head);
        socket.pipe(client);
        client.pipe(socket);
        // Each end goes once what is still to be written to it has gone, as
        // easyfontkit's do. Destroyed as the other closed, the browser's
        // lost the end of a body that it had not read yet, where a site
        // closed its connection as it had sent its answer.
        const endAfter = (one) => one.destroyed || one.end(() => one.destroy());
        socket.on("close", () => endAfter(client));
        client.on("close", () => endAfter(socket));
      },
      () => end("502 Bad Gateway", ""),
    );
  });
  // A request that asks to switch the connection to another protocol over
  // plain http: the browser opens a WebSocket through a tunnel instead.
  server.on("upgrade", (req, socket) => {
    socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
  });
  // A head past HEADERS_MAX is kept by the target the connection's first
  // line names (see the listener below), unless the connection carried a
  // site's answer: the browser sends a request it sent on such a connection
  // again on a new one, where that line is its own.
  server.on("clientError", (err, socket) => {
    if (err && err.code === "HPE_HEADER_OVERFLOW" && socket[ASKED] && !socket[CARRIED]) remember(headOvers, socket[ASKED], Date.now());
    if (socket.writable && !socket[CARRIED]) socket.end("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    else socket.destroy();
  });
  // Each connection of the browser's, a tunnel's too, is kept till it ends.
  server.on("connection", keep);
  // The first line of each connection of the browser's, as far as its
  // target matters (see FIRST_READ), read before the server's own parser
  // reads it and kept on the connection as the key of what it asks for (see
  // askedBy()): a head the proxy refuses for its length reaches none of its
  // handlers, and Node.js gives the error only the part of the head that
  // came last (err.rawPacket: 9 to 39 KB from the middle of the target or of
  // a header, in a probe on Node.js 22.22). The browser sends one request on
  // a connection to the proxy (see answer(), drop() and CARRIED), so that
  // line is the request's own.
  server.on("connection", (socket) => {
    let held = Buffer.alloc(0);
    const take = (chunk) => {
      held = Buffer.concat([held, chunk.subarray(0, FIRST_READ - held.length)]);
      const end = held.indexOf(10);
      if (end < 0 && held.length < FIRST_READ) return;
      socket.removeListener("data", take);
      socket[ASKED] = askedBy(end < 0 ? held : held.subarray(0, end));
      held = null;
    };
    socket.prependListener("data", take);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  server.on("error", () => {});
  // The run's process does not wait for it: what holds the run is its
  // browser, and the proxy goes when the browser does (see close()).
  server.unref();
  const { port } = server.address();
  return {
    port,
    refused,
    unreached,
    probe,
    loopback: `http://127.0.0.1:${port}${looped}`,
    saw: (kind) => seen.has(kind),
    refusalOf: (url) => recorded(keyOfUrl(url)).why || "",
    refusalOfKey: (key) => recorded(key).why || "",
    unreachedOf: (url) => recorded(keyOfUrl(url)).code || "",
    unreachedOfKey: (key) => recorded(key).code || "",
    kept: () => ({ records: records.size, dropped }),
    headOverOf: (url, since) => (headOvers.get(targetKeyOfUrl(url)) || 0) >= since,
    takenOf(url, since) {
      if (takenGone >= since) return Infinity;
      const count = (taken.get(targetKeyOfUrl(url)) || []).filter((at) => at >= since).length;
      return count < TAKEN_MOST ? count : Infinity;
    },
    reachable() {
      return new Promise((resolve) => {
        const socket = dialer.connect({ host: "127.0.0.1", port });
        const timer = setTimeout(() => {
          socket.destroy();
          resolve("ETIMEDOUT");
        }, 5_000);
        socket.once("connect", () => {
          clearTimeout(timer);
          socket.destroy();
          resolve("");
        });
        socket.once("error", (err) => {
          clearTimeout(timer);
          socket.destroy();
          resolve(err.code || "ECONNREFUSED");
        });
      });
    },
    // Ends the proxy and every connection of it, those under way to a
    // site's address included, which kept the run's process alive past its
    // end for as long as they took (see dial()).
    close() {
      closed = true;
      server.close();
      for (const one of [...dials]) one.stop();
      for (const socket of sockets) socket.destroy();
      sockets.clear();
    },
  };
}

module.exports = { startProxy, dialer, closing, authorityOf, authorityOfUrl, kindOf, keyOf, keyOfUrl, siteOf, AUTHORITY_MOST, RECORDS_MOST, SHOWN_MOST, HEADERS_MAX, TAKEN_MOST, wordsFor, NO_RULE };
