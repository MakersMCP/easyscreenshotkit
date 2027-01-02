"use strict";

// Page selection without a browser: kinds, reasons to leave a page out,
// ranking, robots.txt and sitemaps.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const zlib = require("node:zlib");
const test = require("node:test");
const pick = require("../skills/easyscreenshotkit/scripts/lib/pick");
const { unescaped } = require("../skills/easyscreenshotkit/scripts/lib/address");
const { serve, withRebinding, mostParsed, urlsRead, turnsByUnits } = require("./helpers");
const { setTimeLimit, timeLeft, pacer, SLICE_MS } = require("../skills/easyscreenshotkit/scripts/lib/time");

// Runs lines in a process of their own, which has the path to pick.js as
// process.argv[1] and args after it, cpu() for the main thread's CPU time
// in milliseconds, and is ended after 30 s: what it wrote, read as JSON. A
// call that never ends then fails the test with words that say which,
// where in the test's own process it would hold the test file past its
// time limit.
function inChild(lines, args, what) {
  const prelude = [
    "const pick = require(process.argv[1]);",
    "const cpu = () => { const used = process.threadCpuUsage ? process.threadCpuUsage() : process.cpuUsage(); return (used.user + used.system) / 1000; };",
  ];
  const child = spawnSync(process.execPath, ["-e", [...prelude, ...lines].join("\n"), require.resolve("../skills/easyscreenshotkit/scripts/lib/pick"), ...args], { encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
  assert.equal(child.signal, null, `${what} gave no answer within 30 s`);
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

const HOME = "https://acme.com/";
const page = (path) => new URL(path, HOME);
const kind = (path, text = "") => (pick.kindOf(page(path), text) || {}).kind || "";
const reason = (path, text = "", homeLocale = "") => pick.excludedBecause(page(path), text, { homeLocale });

test("kinds come from the address first, then from the link's words, in six languages", () => {
  assert.equal(kind("/pricing"), "pricing");
  assert.equal(kind("/plans-and-pricing"), "pricing");
  assert.equal(kind("/fiyatlar"), "pricing");
  assert.equal(kind("/preise"), "pricing");
  assert.equal(kind("/features"), "product");
  assert.equal(kind("/ozellikler"), "product");
  assert.equal(kind("/how-it-works"), "tour");
  assert.equal(kind("/integrations"), "integrations");
  assert.equal(kind("/changelog"), "changelog");
  assert.equal(kind("/hakkimizda"), "about");
  assert.equal(kind("/customers"), "customers");
  assert.equal(kind("/blog"), "blog");
  for (const at of ["/journal", "/writing", "/essays", "/posts"]) assert.equal(kind(at), "blog", at);
  // An address that says nothing: the link's words decide.
  assert.equal(kind("/x", "Product"), "product");
  assert.equal(kind("/start", "How it works"), "tour");
  assert.equal(kind("/x", "Hakkımızda"), "about");
  assert.equal(kind("/x", "Something else"), "");
  assert.equal(kind("/x", "Plans and pricing"), "pricing");
  assert.equal(kind("/changes/en", "Product updates"), "changelog");
  // A teaser's words are not a menu label.
  assert.equal(kind("/isim-icin/kampanyalar", "DHL eCommerce Avantajlı Fiyatlar!"), "");
  // Only the first part of the path names the kind.
  assert.equal(kind("/now/why-is-quality-so-rare"), "");
  assert.equal(kind("/features/sso"), "product");
  // The address wins over the words.
  assert.equal(kind("/pricing", "Sign up free"), "pricing");
});

test("writing, a journal, essays and posts are a blog as a page's whole name, and not in a product's", () => {
  const kind = (path, text = "") => (pick.kindOf(new URL(path, "https://acme.com"), text) || {}).kind;
  for (const [path, text] of [["/writing", ""], ["/journal/", ""], ["/essays.html", ""], ["/our-journal", ""], ["/all-posts", ""], ["/blog-posts", ""], ["/x1", "Journal"], ["/x2", "Our writing"]]) assert.equal(kind(path, text), "blog", `${path} ${text}`);
  for (const [path, text] of [["/writing-assistant", "Writing assistant"], ["/trading-journal", "Trading journal"], ["/journal-app.html", "Journal app"], ["/social-posts", "Social posts"], ["/ai-writing", "AI writing"]]) assert.notEqual(kind(path, text), "blog", `${path} ${text}`);
});

test("sign-in, legal and other pages are left out with a reason", () => {
  assert.equal(reason("/login", "Log in"), "sign-in or sign-up page");
  assert.equal(reason("/start", "Sign up"), "sign-in or sign-up page");
  assert.equal(reason("/giris"), "sign-in or sign-up page");
  // An app of the site's own, or an account page, is no sign-in page,
  // though it often needs one: it was said to be one, of an app with none.
  for (const at of ["/app/", "/dashboard", "/account/settings", "/my-account"]) assert.equal(reason(at), "the app itself or an account page, which often needs a sign-in", at);
  assert.equal(reason("/account/login"), "sign-in or sign-up page");
  // The same in the languages the sign-in words are read in, where an
  // account page was still said to be a sign-in page and a page of one's
  // own account was taken.
  for (const at of ["/konto", "/mein-konto/bestellungen", "/compte", "/mon-compte", "/cuenta", "/mi-cuenta", "/conta", "/minha-conta", "/hesap", "/hesabim/siparislerim"]) assert.equal(reason(at), "the app itself or an account page, which often needs a sign-in", at);
  for (const at of ["/konto/anmelden", "/compte/connexion", "/cuenta/iniciar-sesion", "/conta/entrar", "/hesap/giris"]) assert.equal(reason(at), "sign-in or sign-up page", at);
  assert.equal(reason("/privacy-policy"), "legal page");
  assert.equal(reason("/kvkk"), "legal page");
  assert.equal(reason("/impressum"), "legal page");
  assert.equal(reason("/company/careers"), "not a product page");
  assert.equal(reason("/contact-sales", "Contact sales"), "not a product page");
  // Nobody shows a page that asks for money or for an address.
  for (const at of ["/advertise", "/sponsors", "/donate", "/subscribe", "/waitlist/", "/join-waitlist", "/join-the-waitlist", "/become-a-sponsor", "/donate-now", "/company/advertise-with-us.html"]) assert.equal(reason(at), "not a product page", at);
  assert.equal(reason("/features/subscribe-buttons"), "");
  assert.equal(reason("/x", "Advertise"), "not a product page");
  // A page kept in a file is the page its name says.
  for (const [at, why] of [["/advertise.html", "not a product page"], ["/company/contact.htm", "not a product page"], ["/login.php", "sign-in or sign-up page"], ["/privacy.html", "legal page"], ["/games.html", ""], ["/pricing.html", ""]]) assert.equal(reason(at), why, at);
  for (const at of ["/journal/one", "/writing/one", "/essays/one"]) assert.equal(reason(at), "a single post", at);
  assert.equal(reason("/blog/first-post"), "a single post");
  assert.equal(reason("/customers/openai"), "a single post");
  assert.equal(reason("/changelog/2026-09-14-loops"), "a single post");
  assert.equal(reason("/2024/05/hello"), "a single post");
  assert.equal(reason("/this-is-a-very-long-post-title-slug"), "a single post");
  assert.equal(reason("/de/pricing"), "another language");
  assert.equal(reason("/tr/fiyatlar", "", "tr"), "");
  // A page under a product section is a product page, whatever its name.
  assert.equal(reason("/features/sso"), "");
  assert.equal(reason("/features/account-sync"), "");
  // A button whose words say "Sign up" but that leads to the pricing page.
  assert.equal(reason("/pricing", "Sign up free"), "");
  assert.equal(reason("/blog"), "");
});

test("home pages: the site's root, or its language root", () => {
  assert.equal(pick.homeOf("https://acme.com/pricing"), "https://acme.com/");
  assert.equal(pick.homeOf("https://acme.com/tr/fiyatlar"), "https://acme.com/tr/");
  assert.equal(pick.homeOf("https://www.acme.com"), "https://www.acme.com/");
  // Its query stays where the address is the home page, and no fragment does.
  assert.equal(pick.homeOf("https://acme.com/?plan=team#pricing"), "https://acme.com/?plan=team");
  assert.equal(pick.homeOf("https://acme.com/TR?plan=team"), "https://acme.com/TR/?plan=team");
  assert.equal(pick.homeOf("https://acme.com/pricing?plan=team"), "https://acme.com/");
  // The root's own file is that page, and stays as given: a host of files can have
  // nothing at its root. A folder's is a page of its own.
  assert.equal(pick.homeOf("https://acme.com/index.html#pricing"), "https://acme.com/index.html");
  assert.equal(pick.homeOf("https://acme.com/tr/Default.aspx?x=1"), "https://acme.com/tr/Default.aspx?x=1");
  assert.equal(pick.homeOf("https://acme.com/shop/index.html"), "https://acme.com/");
  assert.deepEqual(pick.homeKeysOf("https://acme.com/index.html"), ["acme.com/index.html", "acme.com/"]);
  assert.deepEqual(new Set(pick.homeKeysOf("https://acme.com/tr/")), new Set(["acme.com/tr"]));
  assert.equal(pick.pageKey("https://www.acme.com/Pricing/?a=1#x"), "acme.com/pricing");
  assert.equal(pick.pageKey("https://acme.com"), "acme.com/");
});

// The address the browser gives back can differ from the one asked in
// writing alone: Chrome 155 writes a | of a path as %7C, where new URL()
// keeps it, and a run given such an address said the page had landed on
// another. A page's key reads the escapes of its path back as the
// characters they stand for; an escape of a character that parts an
// address, of % itself, or of no character stays as it is.
test("a page's key reads the escapes of its path back as the characters they stand for, and keeps those of a character that parts an address, of % and of no character", () => {
  assert.equal(pick.pageKey("https://acme.com/a%7Cb"), pick.pageKey("https://acme.com/a|b"));
  assert.equal(pick.pageKey("https://acme.com/A%7cB/"), "acme.com/a|b");
  assert.equal(pick.viewKey("https://acme.com/a%7Cb/#/plants"), pick.viewKey("https://acme.com/a|b/#/plants"));
  assert.equal(pick.pageKey("https://acme.com/caf%C3%A9"), pick.pageKey("https://acme.com/café"));
  assert.notEqual(pick.pageKey("https://acme.com/a%2Fb"), pick.pageKey("https://acme.com/a/b"));
  assert.notEqual(pick.pageKey("https://acme.com/a%3Fb"), pick.pageKey("https://acme.com/a?b"));
  assert.notEqual(pick.pageKey("https://acme.com/a%25zz"), pick.pageKey("https://acme.com/a%zz"));
  assert.equal(unescaped("https://acme.com/a%7Cb%7e%41?q=%7C#%7C"), "https://acme.com/a|b~A?q=|#|");
  assert.equal(unescaped("https://acme.com/%E2%82%AC%2F%3F%23%26%25%zz%FF%C3%C0%80%ED%A0%80%F5%80%80%80"), "https://acme.com/€%2F%3F%23%26%25%zz%FF%C3%C0%80%ED%A0%80%F5%80%80%80");
  assert.equal(unescaped("https://acme.com/%C3%A9%FF%7C"), "https://acme.com/é%FF|");
});

// A page's key and a view's take the slashes off the end of a path and of
// a #route by a loop (see address.js noEnd()): /\/+$/ starts over at each
// slash of a run, so a path of 16,000 slashes before a letter held the
// run's only thread 195 ms, the time growing with the square of the run,
// and a link, a sitemap's address or the address a page moves on to can
// hold any run. Judged by the CPU time of the calls in a process of their
// own: no count of steps can stand for it, as a pattern's steps are V8's
// own. The two calls took 6 to 10 ms here (5 runs at a load of about 20),
// so the bound of 200 ms holds on a machine twenty times slower, and the
// pattern, which took 195 ms for 16,000 slashes, fails it on any.
test("a page's key and a view's key take the slashes off the end in a moment, however long a run of slashes before it", { timeout: 60_000 }, () => {
  assert.equal(pick.pageKey("https://acme.com/a//b///"), "acme.com/a//b");
  assert.equal(pick.pageKey("https://acme.com///"), "acme.com/");
  assert.equal(pick.viewKey("https://acme.com/app/#/x//y///"), "acme.com/app#/x//y");
  const run = 300_000;
  const told = inChild(
    [
      `const run = "/".repeat(${run});`,
      "const before = cpu();",
      'const keys = [pick.pageKey("https://acme.com/a" + run + "x"), pick.viewKey("https://acme.com/app/#" + run + "x")];',
      "const ms = cpu() - before;",
      "process.stdout.write(JSON.stringify({ lengths: keys.map((key) => key.length), ms }));",
    ],
    [],
    `pageKey() and viewKey() for a run of ${run} slashes`,
  );
  assert.deepEqual(told.lengths, ["acme.com/a".length + run + 1, "acme.com/app#".length + run + 1]);
  assert.ok(told.ms < 200, `pageKey() and viewKey() took ${told.ms} ms of CPU time`);
});

// A link's words in why stand in quotes as SCREENSHOTS.md writes a site's
// words (see quotedWords()), each backslash, backtick and quote in them
// escaped, so they cannot end their quotes or start a code span (W43-5).
test("a link's words in why stand in quotes, with their backslashes, backticks and quotes escaped", async () => {
  const { candidates } = await pick.rankLinks([{ href: "/pricing", text: 'Say "hi" `now` \\ ok', where: "header" }], [], { home: HOME });
  assert.equal(candidates[0].why, 'menu link "Say \\"hi\\" \\`now\\` \\\\ ok"');
  assert.equal(pick.mdText("a`b\\c\"d"), "a\\`b\\\\c\"d");
  assert.equal(pick.quotedWords("a`b\\c\"d"), '"a\\`b\\\\c\\"d"');
});

test("ranking: menu links first, a sitemap only as a fallback, reasons kept for the links left out", async () => {
  const links = [
    { href: "/pricing", text: "Pricing", where: "header" },
    { href: "/features", text: "Features", where: "header" },
    { href: "/login", text: "Log in", where: "header" },
    { href: "/start", text: "How it works", where: "hero" },
    { href: "/about", text: "About", where: "footer" },
    { href: "/careers", text: "Careers", where: "footer" },
    { href: "https://other.com/x", text: "Partner", where: "header" },
    { href: "/pricing", text: "Sign up", where: "hero" },
    { href: "/terms.pdf", text: "Terms", where: "footer" },
    { href: "mailto:hi@acme.com", text: "Mail", where: "footer" },
  ];
  const robots = pick.parseRobots("User-agent: *\nDisallow: /about\n");
  const { candidates, skipped } = await pick.rankLinks(links, ["https://acme.com/changelog", "https://acme.com/blog/post-1"], { home: HOME, robots });
  assert.deepEqual(
    candidates.map((c) => [new URL(c.url).pathname, c.kind, c.score, c.where]),
    [
      ["/pricing", "pricing", 110, "header"],
      ["/features", "product", 100, "header"],
      ["/start", "tour", 75, "hero"],
      ["/changelog", "changelog", 35, "sitemap"],
    ],
  );
  assert.equal(candidates[0].why, 'menu link "Pricing"');
  assert.deepEqual(
    skipped.map((s) => [new URL(s.url).pathname, s.reason]),
    [
      ["/login", "sign-in or sign-up page"],
      ["/about", "robots.txt asks crawlers to stay out"],
      ["/careers", "not a product page"],
    ],
  );
});

// The list of a maker's posts was taken before the list of what they make, as its
// address says what it is and that one's does not.
test("ranking: a page of the menu that fits no kind goes before the blog, and a page of a kind before both", async () => {
  const links = ["/games", "/blog", "/community", "/team-up", "/about", "/subscribe/"].map((href) => ({ href, text: href.replace(/\//g, ""), where: "header" }));
  const { candidates, skipped } = await pick.rankLinks(links, [], { home: HOME, robots: pick.parseRobots("") });
  assert.deepEqual(pick.visitOrder(candidates).map((c) => new URL(c.url).pathname), ["/about", "/games", "/community", "/blog", "/team-up"]);
  assert.deepEqual(skipped.map((s) => new URL(s.url).pathname), ["/subscribe/"]);
  // One of them too that stands a folder down.
  const deeper = await pick.rankLinks(["/blog", "/games/alpha", "/about"].map((href) => ({ href, text: href.slice(1), where: "header" })), [], { home: HOME, robots: pick.parseRobots("") });
  assert.deepEqual(pick.visitOrder(deeper.candidates).map((c) => new URL(c.url).pathname), ["/about", "/games/alpha", "/blog"]);
});

// The page's key has no port: a menu's link to a page on another port of
// the site, which the run does not open, outranked the footer's link to the
// same page on 443, and the page was lost though the run could open it. The
// link the run opens is kept; one on another port alone stays, for the
// run's rule to refuse with its reason. A site given on another port keeps
// its own links there, and https of an http one.
test("of two links to one page, the one the run opens by its port is kept", async () => {
  const links = [
    { href: "https://dup.example:8443/pricing", text: "Pricing", where: "header" },
    { href: "https://dup.example:8443/features", text: "Features", where: "header" },
    { href: "https://dup.example:8443/customers", text: "Customers", where: "header" },
    { href: "/pricing", text: "Pricing", where: "footer" },
    { href: "https://www.dup.example/features", text: "Features", where: "footer" },
  ];
  const { candidates } = await pick.rankLinks(links, ["https://dup.example:9443/integrations", "https://dup.example/integrations"], { home: "https://dup.example/" });
  assert.deepEqual(candidates.map((c) => c.url).sort(), ["https://dup.example/integrations", "https://dup.example/pricing", "https://dup.example:8443/customers", "https://www.dup.example/features"]);
  // Given on 8443: that port is the site's own, and another one is not.
  const onPort = await pick.rankLinks([{ href: "/pricing", text: "Pricing", where: "header" }, { href: "https://dup.example:9443/pricing", text: "Pricing", where: "header" }, { href: "https://dup.example/pricing", text: "Pricing", where: "footer" }], [], { home: "https://dup.example:8443/" });
  assert.deepEqual(onPort.candidates.map((c) => c.url), ["https://dup.example:8443/pricing"]);
  const upgraded = await pick.rankLinks([{ href: "http://dup.example:9443/pricing", text: "Pricing", where: "header" }, { href: "https://dup.example:8080/pricing", text: "Pricing", where: "footer" }], [], { home: "http://dup.example:8080/" });
  assert.deepEqual(upgraded.candidates.map((c) => c.url), ["https://dup.example:8080/pricing"]);
});

// Of two links to one page on port 80 or 443, both of which the run opens by
// their port, the one at the home page's host is kept, the run having
// opened that host already, and the page is ranked by the better of the
// two: the menu's link at the site's www name, first in the menu, was kept,
// and where the run's rule refuses that name, as a host of its own for a
// site given on this machine or its network, or one that does not answer,
// the page was left out though the menu linked it at the host given too.
// Another form of the name is kept where the site gives no link at the
// host given, and with the home page on another port, the link there.
test("of two links to one page that the run opens by their port, the one at the home page's host is kept, ranked by the better", async () => {
  const www = (host, scheme) => [
    { href: `${scheme}://www.${host}/features`, text: "Features", where: "header" },
    { href: `${scheme}://www.${host}/pricing`, text: "Pricing", where: "header" },
    { href: "/features", text: "Features", where: "footer" },
    { href: "/pricing", text: "Pricing", where: "footer" },
  ];
  for (const [home, scheme] of [["http://site80.test/", "http"], ["https://site443.test/", "https"]]) {
    const { candidates } = await pick.rankLinks(www(new URL(home).hostname, scheme), [], { home });
    assert.deepEqual(candidates.map((c) => [c.url, c.where, c.why]), [[`${home}pricing`, "header", 'menu link "Pricing"'], [`${home}features`, "header", 'menu link "Features"']], home);
  }
  // At the home page's www name, the www links are its own.
  const atWww = await pick.rankLinks([{ href: "https://site443.test/pricing", text: "Pricing", where: "header" }, { href: "/pricing", text: "Pricing", where: "footer" }], [], { home: "https://www.site443.test/" });
  assert.deepEqual(atWww.candidates.map((c) => c.url), ["https://www.site443.test/pricing"]);
  // The host given with the one dot that can end a name is the host without
  // it, as the run's rule reads it.
  const dotted = await pick.rankLinks([{ href: "https://www.site443.test/pricing", text: "Pricing", where: "header" }, { href: "https://site443.test/pricing", text: "Pricing", where: "footer" }], [], { home: "https://site443.test./" });
  assert.deepEqual(dotted.candidates.map((c) => c.url), ["https://site443.test/pricing"]);
  // No link at the host given: the www name's.
  const only = await pick.rankLinks([{ href: "https://www.site443.test/pricing", text: "Pricing", where: "header" }], [], { home: "https://site443.test/" });
  assert.deepEqual(only.candidates.map((c) => c.url), ["https://www.site443.test/pricing"]);
  // The home page on port 8443: its own link there, over the www name's on
  // 443, which the run opens too.
  const onPort = await pick.rankLinks([{ href: "https://www.site443.test/pricing", text: "Pricing", where: "header" }, { href: "/pricing", text: "Pricing", where: "footer" }], [], { home: "https://site443.test:8443/" });
  assert.deepEqual(onPort.candidates.map((c) => [c.url, c.where]), [["https://site443.test:8443/pricing", "header"]]);
});

// The host given is the site's with or without the one dot that can end a
// name, as the rule for the addresses a run opens reads it: given
// https://dup.example.:8443/, the links and the sitemap's entries at
// https://dup.example:8443/ are the site's and on its port, where the tour
// dropped them as another site's and kept the pages at the dotted host
// alone; and the other way round.
test("the host given is the site's with or without the one dot that can end a name, in links and in the sitemap", async () => {
  const links = [
    { href: "/pricing", text: "Pricing", where: "header" },
    { href: "https://dup.example:8443/features", text: "Features", where: "header" },
  ];
  const { candidates } = await pick.rankLinks(links, ["https://dup.example:8443/customers"], { home: "https://dup.example.:8443/" });
  assert.deepEqual(candidates.map((c) => c.url).sort(), ["https://dup.example.:8443/pricing", "https://dup.example:8443/customers", "https://dup.example:8443/features"]);
  const plain = await pick.rankLinks([{ href: "https://dup.example.:8443/features", text: "Features", where: "header" }], [], { home: "https://dup.example:8443/" });
  assert.deepEqual(plain.candidates.map((c) => c.url), ["https://dup.example.:8443/features"]);
  // Of a menu's link to another port and the footer's on the port given,
  // the footer's, which the run opens.
  const two = await pick.rankLinks([{ href: "https://dup.example:9443/pricing", text: "Pricing", where: "header" }, { href: "https://dup.example:8443/pricing", text: "Pricing", where: "footer" }], [], { home: "https://dup.example.:8443/" });
  assert.deepEqual(two.candidates.map((c) => c.url), ["https://dup.example:8443/pricing"]);
  assert.equal(pick.siteOf("https://www.dup.example.:8443/"), "dup.example");
  assert.equal(pick.pageKey("https://dup.example.:8443/features"), pick.pageKey("https://dup.example:8443/features"));
});

// On the home page's port, another of this machine's own names that
// reaches an address of the home page's host is the host given to the run's
// rule (see address.js guardFor()), so a link of the site there is a page
// of the site, taken at the home page's host: Jekyll writes a site's links
// and its sitemap's addresses with its url, http://localhost:4000, and
// `jekyll serve` names http://127.0.0.1:4000/, and the tour took that
// site's home page alone, with no candidate, no page left out and no note.
// A name that reaches no address of the home page's host, as [::1] from
// 127.0.0.1, or another port, is another site's, as before.
test("a link of the site at another of this machine's own names on the home page's port is a page of the site, at the home page's host", async () => {
  const links = [
    { href: "http://localhost:4000/pricing", text: "Pricing", where: "header" },
    { href: "http://localhost:4000/features", text: "Features", where: "header" },
    { href: "/pricing", text: "Pricing", where: "footer" },
    { href: "http://localhost:4000/login", text: "Log in", where: "header" },
    { href: "http://[::1]:4000/customers", text: "Customers", where: "header" },
    { href: "http://localhost:5000/integrations", text: "Integrations", where: "header" },
  ];
  const sitemap = ["http://localhost:4000/how-it-works", "http://localhost:4000/features"];
  const ranked = await pick.rankLinks(links, sitemap, { home: "http://127.0.0.1:4000/" });
  assert.deepEqual(ranked.candidates.map((c) => c.url).sort(), ["http://127.0.0.1:4000/features", "http://127.0.0.1:4000/how-it-works", "http://127.0.0.1:4000/pricing"]);
  assert.deepEqual(ranked.skipped, [{ url: "http://127.0.0.1:4000/login", reason: "sign-in or sign-up page" }]);
  // A page taken already is not offered again from a link at that name.
  const taken = await pick.rankLinks(links, [], { home: "http://127.0.0.1:4000/", exclude: ["http://127.0.0.1:4000/pricing"] });
  assert.deepEqual(taken.candidates.map((c) => c.url), ["http://127.0.0.1:4000/features"]);
  // From [::1] and from localhost the same, each at its own host.
  assert.deepEqual((await pick.rankLinks([{ href: "http://localhost:4000/pricing", text: "Pricing", where: "header" }, { href: "http://127.0.0.1:4000/features", text: "Features", where: "header" }], [], { home: "http://[::1]:4000/" })).candidates.map((c) => c.url), ["http://[::1]:4000/pricing"]);
  assert.deepEqual((await pick.rankLinks([{ href: "http://127.0.0.1:4000/pricing", text: "Pricing", where: "header" }, { href: "http://[::1]:4000/features", text: "Features", where: "header" }], [], { home: "http://localhost:4000/" })).candidates.map((c) => c.url).sort(), ["http://localhost:4000/features", "http://localhost:4000/pricing"]);
  // Over https on that port too, and not a name under localhost.
  assert.deepEqual((await pick.rankLinks([{ href: "https://localhost:4443/pricing", text: "Pricing", where: "header" }, { href: "https://app.localhost:4443/features", text: "Features", where: "header" }], [], { home: "https://127.0.0.1:4443/" })).candidates.map((c) => c.url), ["https://127.0.0.1:4443/pricing"]);
  // A #route there is listed at the home page's host, and a page's version
  // in another language there is taken at it.
  assert.deepEqual((await pick.routeLinks([{ href: "http://localhost:4000/app/#/plants" }, { href: "http://[::1]:4000/app/#/light" }], { home: "http://127.0.0.1:4000/" })).map((r) => r.url), ["http://127.0.0.1:4000/app/#/plants"]);
  assert.equal(pick.atHomeHost("http://localhost:4000/tr/", "http://127.0.0.1:4000/"), "http://127.0.0.1:4000/tr/");
  // The home page's version in another language there, at a path that does
  // not read as a language, is left out as one, as from its own host.
  const languages = [{ href: "http://localhost:4000/pricing", text: "Pricing", where: "header" }, { href: "http://localhost:4000/deutsch", text: "Deutsch", where: "header" }, { href: "http://localhost:4000/features", text: "Features", where: "header" }];
  for (const home of ["http://127.0.0.1:4000/", "http://localhost:4000/"]) {
    const other = await pick.rankLinks(languages, [], { home, alternates: ["http://localhost:4000/deutsch"] });
    assert.deepEqual(other.candidates.map((c) => new URL(c.url).pathname).sort(), ["/features", "/pricing"], home);
    assert.deepEqual(other.skipped, [{ url: `${home}deutsch`, reason: "another language" }], home);
  }
  assert.equal(pick.atHomeHost("http://localhost:4001/tr/", "http://127.0.0.1:4000/"), "http://localhost:4001/tr/");
  assert.equal(pick.atHomeHost("https://acme.com/tr/", "https://acme.com/"), "https://acme.com/tr/");
  // A page of the tour that lands at another of those names stays a page
  // of the site; the rule judges its port.
  assert.deepEqual(pick.sitesOf("http://127.0.0.1:4000/"), ["127.0.0.1", "localhost"]);
  assert.deepEqual(pick.sitesOf("http://[::1]:4000/about"), ["[::1]", "localhost"]);
  assert.deepEqual(pick.sitesOf("http://localhost:4000/"), ["localhost", "127.0.0.1", "[::1]"]);
  assert.deepEqual(pick.sitesOf("https://www.acme.com/"), ["acme.com"]);
  assert.deepEqual(pick.sitesOf("http://app.localhost:3000/"), ["app.localhost"]);
});

test("a #route is a view of its own; #/, #! and an anchor are not", () => {
  assert.equal(pick.routeOf("https://acme.com/app/#/plants"), "#/plants");
  assert.equal(pick.routeOf("https://acme.com/#/plant/Fern"), "#/plant/Fern");
  assert.equal(pick.routeOf("https://acme.com/mail/#!/inbox"), "#!/inbox");
  assert.equal(pick.routeOf("https://acme.com/#!inbox"), "#!inbox");
  for (const anchor of ["https://acme.com/pricing#faq", "https://acme.com/#/", "https://acme.com/#!", "https://acme.com/#!/", "https://acme.com/#", "https://acme.com/", "not an address"]) assert.equal(pick.routeOf(anchor), "", anchor);
  // A view's key is its page's and its route: the route keeps its case,
  // loses a trailing slash; an anchor leaves the page what it is.
  assert.equal(pick.viewKey("https://www.acme.com/App/#/plant/Fern/"), "acme.com/app#/plant/Fern");
  assert.equal(pick.viewKey("https://acme.com/pricing?x=1#faq"), "acme.com/pricing");
  assert.equal(pick.viewOf("https://acme.com/app/?tab=2#/plants"), "https://acme.com/app/?tab=2#/plants");
  assert.equal(pick.viewOf("https://acme.com/app/?tab=2#faq"), "https://acme.com/app/?tab=2");
  assert.equal(pick.pathOf("https://acme.com/app/?tab=2#/plants"), "/app/?tab=2#/plants");
  // A page asked for by name keeps its #route and the query in front of
  // it, which an app can read; with no #route its query goes, and any other
  // fragment, which anchorOf() names.
  assert.equal(pick.pageUrl("/app/?x=1#/plants", HOME).href, "https://acme.com/app/?x=1#/plants");
  assert.equal(pick.pageUrl("#/plants", "https://acme.com/app/").href, "https://acme.com/app/#/plants");
  assert.equal(pick.pageUrl("#/plants", "https://acme.com/app/?mode=a#/today").href, "https://acme.com/app/?mode=a#/plants");
  assert.equal(pick.pageUrl("/pricing?plan=pro", HOME).href, "https://acme.com/pricing");
  assert.equal(pick.pageUrl("/pricing?plan=pro#faq", HOME).href, "https://acme.com/pricing");
  assert.equal(pick.pageUrl("mailto:hi@acme.com", HOME), null);
  const anchor = (raw) => pick.anchorOf(new URL(raw));
  assert.deepEqual(
    ["https://acme.com/pricing#faq", "https://acme.com/#inbox", "https://acme.com/cb#access_token=x&y=z"].map(anchor),
    ["#faq", "#inbox", "#access_token=x&y=z"],
  );
  for (const none of ["https://acme.com/app/#/plants", "https://acme.com/#!inbox", "https://acme.com/#/", "https://acme.com/#!", "https://acme.com/#!/", "https://acme.com/#//", "https://acme.com/#", "https://acme.com/"]) assert.equal(anchor(none), "", none);
});

test("ranking: a link to a #route offers its page to the tour; routeLinks lists each view once, unless it is taken", async () => {
  const links = [
    { href: "#/plants", text: "Plants", where: "header" },
    { href: "/#features", text: "Features", where: "header" },
    { href: "/app/#/light", text: "Light", where: "body" },
    { href: "#/", text: "Home", where: "header" },
    { href: "#!", text: "Menu", where: "header" },
    { href: "/login", text: "Log in", where: "header" },
    { href: "/app/#/today", text: "Today", where: "footer" },
    { href: "/pricing", text: "Pricing", where: "header" },
    { href: "/app/#/light/", text: "Light again", where: "footer" },
    { href: "https://other.com/#/x", text: "Partner", where: "footer" },
    { href: "/docs/#/install", text: "Docs", where: "header" },
  ];
  // Each link counts as one to its page, as it did before routes were
  // kept: /docs/ for the docs, /app/ for the app's views, which is left
  // out as an app's own page, and the home page for #/plants.
  const { candidates, skipped } = await pick.rankLinks(links, ["https://acme.com/#/from-the-sitemap"], { home: HOME, keys: ["acme.com/app#/today"] });
  assert.deepEqual(candidates.map((c) => [new URL(c.url).pathname, c.kind, c.why]), [["/pricing", "pricing", 'menu link "Pricing"'], ["/docs/", "docs", 'menu link "Docs"']]);
  assert.deepEqual(skipped.map((s) => [s.url, s.reason]), [["https://acme.com/app/", "the app itself or an account page, which often needs a sign-in"], ["https://acme.com/login", "sign-in or sign-up page"]]);
  assert.deepEqual(
    (await pick.routeLinks(links, { home: HOME, keys: ["acme.com/app#/today"] })).map((s) => [s.url, s.reason]),
    [
      ["https://acme.com/#/plants", "a #route, which the tour does not follow: give it as a page"],
      ["https://acme.com/app/#/light", "a #route, which the tour does not follow: give it as a page"],
      ["https://acme.com/docs/#/install", "a #route, which the tour does not follow: give it as a page"],
    ],
  );
  // The route the home page opened on is the home page.
  const app = await pick.routeLinks([{ href: "#/dashboard" }, { href: "#/plants" }], { home: "https://acme.com/#/dashboard" });
  assert.deepEqual(app.map((s) => s.url), ["https://acme.com/#/plants"]);
  // Links read on another page of the site come as the browser wrote them.
  assert.deepEqual((await pick.routeLinks([{ href: "https://acme.com/app/#/settings" }], { home: HOME })).map((s) => s.url), ["https://acme.com/app/#/settings"]);
  // A page with a route taken leaves its path to the tour.
  const docs = await pick.rankLinks([{ href: "/docs/", text: "Docs", where: "header" }], [], { home: HOME, exclude: ["https://acme.com/docs/#/intro"] });
  assert.deepEqual(docs.candidates.map((c) => new URL(c.url).pathname), ["/docs/"]);
});

// A #route link is listed with the words to give it as a page only on the
// site given, which --page takes, its www name too: of a site given at an
// alias whose pages all move on to another site, the views of that site are
// listed without them, as --page refuses their address as not a page of the
// site given, where an agent that read those words gave it.
test("routeLinks says to give a #route link with --page only on the site given", async () => {
  const ROUTE = "a #route, which the tour does not follow: give it as a page";
  const ELSEWHERE = "a #route, which the tour does not follow";
  const links = [{ href: "/garden/#/light" }, { href: "https://www.main.example/garden/#/water" }];
  const listed = async (given) => (await pick.routeLinks(links, { home: "https://main.example/", given })).map((s) => [s.url, s.reason]);
  assert.deepEqual(await listed("https://alias.example/"), [
    ["https://main.example/garden/#/light", ELSEWHERE],
    ["https://www.main.example/garden/#/water", ELSEWHERE],
  ]);
  for (const given of ["https://main.example/", "https://www.main.example/garden/", undefined]) {
    assert.deepEqual(await listed(given), [
      ["https://main.example/garden/#/light", ROUTE],
      ["https://www.main.example/garden/#/water", ROUTE],
    ], given);
  }
  // A site given at one of this machine's own names whose home page moves
  // on to another of them that reaches an address of it, on the same port,
  // as a local server with a fixed origin moves it, is the site given:
  // --page takes its views there. They were listed without the words.
  const reasons = async (given, home) => (await pick.routeLinks([{ href: "/app/#/inbox" }], { home, given })).map((s) => s.reason);
  for (const [given, home] of [["http://localhost:4000/", "http://127.0.0.1:4000/"], ["http://127.0.0.1:4000/", "http://localhost:4000/"], ["http://[::1]:4000/", "http://localhost:4000/"]]) {
    assert.deepEqual(await reasons(given, home), [ROUTE], `${given} at ${home}`);
  }
  // 127.0.0.1 and ::1 share no address, as two programs can each have one
  // on a port, and another name is another site.
  for (const [given, home] of [["http://127.0.0.1:4000/", "http://[::1]:4000/"], ["https://example.com/", "https://m.example.com/"], ["https://www.example.com/", "https://www2.example.com/"]]) {
    assert.deepEqual(await reasons(given, home), [ELSEWHERE], `${given} at ${home}`);
  }
});

// The #route links listed for --page are ones the run's rule opens: of the
// links to one view, the one it opens, the one at the home page's host
// where it opens two, and where it opens none, the first, with the reason
// the rule gives. A view on another port of the site's host was listed
// with the words to give it as a page, and given so, the run refused it.
test("routeLinks lists a #route link the run's rule refuses with the rule's reason, and of the links to one view the one it opens", async () => {
  const ROUTE = "a #route, which the tour does not follow: give it as a page";
  const PORT = "on port 8443, not 80 or 443, and not on the scheme, host and port given";
  const judged = [];
  const refuses = async (url) => {
    judged.push(url);
    return new URL(url).port === "8443" ? PORT : "";
  };
  const links = [
    { href: "https://acme.com:8443/app/#/plants" },
    { href: "/app/#/light" },
    { href: "https://acme.com:8443/app/#/beds" },
    { href: "https://www.acme.com/app/#/beds" },
    { href: "/app/#/beds" },
    { href: "https://www.acme.com/app/#/deck" },
    { href: "https://acme.com:8443/app/#/plants/" },
    { href: "https://acme.com:8443/app/#/light" },
  ];
  assert.deepEqual(
    (await pick.routeLinks(links, { home: HOME, refuses })).map((s) => [s.url, s.reason]),
    [
      ["https://acme.com:8443/app/#/plants", PORT],
      ["https://acme.com/app/#/light", ROUTE],
      ["https://acme.com/app/#/beds", ROUTE],
      ["https://www.acme.com/app/#/deck", ROUTE],
    ],
  );
  // Each scheme, host and port once, and none of a view taken.
  assert.deepEqual(judged, ["https://acme.com:8443/app/#/plants", "https://acme.com/app/#/light", "https://www.acme.com/app/#/beds"]);
  assert.deepEqual(await pick.routeLinks(links, { home: HOME, keys: ["acme.com/app#/plants", "acme.com/app#/light", "acme.com/app#/beds", "acme.com/app#/deck"], refuses }), []);
});

// How much of the main thread's CPU time has gone since `from`: judged so, as
// a busy machine makes the clock longer, or the process's where Node.js has
// no count of a thread's.
const cpuSince = (from) => (process.threadCpuUsage ? process.threadCpuUsage(from) : process.cpuUsage(from));

// The links to one view are kept as a set, and the rule is asked once for
// each scheme, host and port, all it reads of an address: kept in a list,
// looked through and copied for each link, 40,000 links to one view, each
// with a query of its own, held the run's only thread 20 s, where no signal
// to stop it was heard, and 100,000 two minutes. Judged by the thread's CPU
// time, as the copies a list makes have no count a test can read: the
// 100,000 links took 1.1 to 1.2 s here (5 runs at a load of about 20), so
// the bound of 10 s holds on a machine eight times slower.
test("routeLinks takes time in step with the links it reads, however many of them name one view, and asks the rule once for each scheme, host and port", async () => {
  const PORT = "on port 8443, not 80 or 443, and not on the scheme, host and port given";
  const judged = [];
  const refuses = async (url) => {
    judged.push(url);
    return new URL(url).port === "8443" ? PORT : "";
  };
  const links = Array.from({ length: 100_000 }, (_, i) => ({ href: i % 2 ? `/app?k=${i}#/orders` : `https://acme.com:8443/app?k=${i}#/orders` }));
  const before = cpuSince();
  const routes = await pick.routeLinks(links, { home: HOME, refuses });
  const spent = cpuSince(before);
  const ms = Math.round((spent.user + spent.system) / 1000);
  // The counts first: told apart from the two expected, a list of 100,000
  // took the assertion's diff more memory than the machine had.
  assert.equal(routes.length, 1);
  assert.deepEqual(routes, [{ url: "https://acme.com/app?k=1#/orders", reason: "a #route, which the tour does not follow: give it as a page" }]);
  assert.equal(judged.length, 2, `the rule was asked ${judged.length} times`);
  assert.deepEqual(judged, ["https://acme.com:8443/app?k=0#/orders", "https://acme.com/app?k=1#/orders"]);
  assert.ok(ms < 10_000, `routeLinks took ${ms} ms of the main thread for 100,000 links`);
});

// A pass over a page's links gives the event loop a turn every 1,000 links,
// so a signal to stop the run is heard in the middle of it: in one pass with
// no turn, rankLinks() held the run's only thread more than 5 s over a
// menu's 200,000 links to another port of the host given, and routeLinks()
// about 2 s over 200,000 #route links, where a stop was heard only after
// them, and makersmcp's supervisor, which kills a run a second after it asks
// it to stop, left the browser's profile in the temp folder; with each
// candidate's depth read from an address made again for each comparison of
// rankLinks()'s sort, as it was, the sort alone held it 808 ms. Judged by
// the addresses parsed between two turns (see helpers.js mostParsed()): a
// few for each link, so a few thousand, where a pass with no turn parses a
// few for each of the 200,000 links, and that sort millions.
test("rankLinks and routeLinks give the event loop a turn every 1,000 links, however many links a page has", async () => {
  const links = Array.from({ length: 200_000 }, (_, i) => ({ href: `http://127.0.0.1:5000/features/item-${i}`, text: `Item ${i}`, where: "header" }));
  const ranked = await mostParsed(() => pick.rankLinks(links, [], { home: "http://127.0.0.1:4000/" }));
  assert.equal(ranked.result.candidates.length, 200_000);
  assert.ok(ranked.most < 20_000, `rankLinks parsed ${ranked.most} addresses with no turn of the event loop`);
  const views = Array.from({ length: 200_000 }, (_, i) => ({ href: `http://127.0.0.1:4000/app/#/view-${i}` }));
  const routes = await mostParsed(() => pick.routeLinks(views, { home: "http://127.0.0.1:4000/" }));
  assert.equal(routes.result.length, 200_000);
  assert.ok(routes.most < 20_000, `routeLinks parsed ${routes.most} addresses with no turn of the event loop`);
});

// routeLinks() passes over a link longer than 8,192 characters, as
// rankLinks() does, and gives the event loop a turn once it has held it
// 20 ms as well as every 1,000 links (see routeLinks() in pick.js). A
// page's links come as the browser gives them, the sitemap's addresses as
// the site writes them: 1,000 #route links of 100,000 characters held the
// run's only thread 351 ms with no turn, and links of 8,192 characters
// whose path is the euro sign again and again, which new URL() writes as
// escapes of 73,000 characters, cost routeLinks() 0.4 ms each, so 700 of
// them, short of the 1,000 that bring a turn, held it 288 ms with no turn
// where its turn by time was taken out. Judged by counts: no link longer
// than 8,192 characters is read by new URL() (see helpers.js urlsRead()),
// and on a clock of the test's own that each address read moves by 1 ms
// (see helpers.js turnsByUnits()), the most addresses read between two
// turns is the slice and one link's few past it, where with the turn by
// time taken out the 700 links were all read with no turn.
test("routeLinks passes over a link longer than 8,192 characters, and gives the event loop a turn every few tens of milliseconds", { timeout: 120_000 }, async () => {
  const at = (length) => `https://acme.com/app/#/${"b".repeat(length - "https://acme.com/app/#/".length)}`;
  assert.equal(at(8_192).length, 8_192);
  const long = Array.from({ length: 1_000 }, (_, i) => ({ href: `https://acme.com/app/#/v${i}-${"a".repeat(100_000)}` }));
  const routes = await urlsRead(() => pick.routeLinks([...long, { href: at(8_192) }, { href: at(8_193) }], { home: HOME }), (input) => input.length > pick.LONG_LINK);
  assert.deepEqual(routes.result.map((route) => route.url.length), [8_192]);
  assert.deepEqual(routes.read, [], "new URL() read links longer than 8,192 characters");
  const euros = (i) => `https://acme.com/v${i}/`.padEnd(8_192, "\u20ac");
  assert.equal(euros(699).length, 8_192);
  const wide = Array.from({ length: 700 }, (_, i) => ({ href: euros(i) }));
  const slow = await turnsByUnits(() => pick.routeLinks(wide, { home: HOME }), { parses: true });
  assert.deepEqual(slow.result, []);
  assert.ok(slow.units >= 700, `${slow.units} addresses were read for 700 links`);
  assert.ok(slow.most <= SLICE_MS + 10, `routeLinks read ${slow.most} addresses with no turn of the event loop, over links slow to read`);
});

// A link whose host fits in no name DNS can resolve is passed over before
// new URL() reads it (see hostFits() in address.js, rankLinks() and
// routeLinks() in pick.js), as a link the browser hands over and as an
// address of the sitemap: Chrome 155 hands a link at a host of one label of
// 8,000 CJK ideographs over as it is written, which new URL() takes 105 ms
// to read, so 20 such links held rankLinks() and routeLinks() 2.1 s each,
// 113 ms with no turn, and 1,500 of them on a home page kept a demo given
// --timeout 150 reading them past its time, which then failed with nothing
// recorded. A sitemap's address written after a space past ASCII, as
// <loc>&#160;https://...</loc> gives once its character references are read,
// is passed over too: the kit trims it before new URL() reads it (see
// linkUrl() and pageUrl()), and with the space counted in front no host was
// found to hold to the bound, so 20 such addresses took 2.1 s of each call,
// 115 ms with no turn. Judged by the addresses at such hosts new URL() is
// asked to read in each whole call (see helpers.js urlsRead()): none.
test("rankLinks and routeLinks pass over a link whose host fits in no name DNS can resolve, before new URL() reads it", { timeout: 120_000 }, async () => {
  const label = (k) => Array.from({ length: 8_000 }, (_, i) => String.fromCodePoint(0x4e00 + (((i + k * 13) * 7919) % 20992))).join("");
  const far = Array.from({ length: 20 }, (_, k) => `https://${label(k)}.com/p${k}`);
  assert.ok(far.every((href) => href.length <= pick.LONG_LINK));
  const atFar = (input, base) => input.length > 8_000 || base.length > 8_000;
  const links = [...far.map((href, k) => ({ href, text: `Far ${k}`, where: "header" })), { href: "https://acme.com/pricing", text: "Pricing", where: "header" }];
  const ranked = await urlsRead(() => pick.rankLinks(links, far, { home: HOME }), atFar);
  assert.deepEqual(ranked.result.candidates.map((c) => c.url), ["https://acme.com/pricing"]);
  assert.deepEqual(ranked.result.skipped, []);
  assert.deepEqual(ranked.read, [], "rankLinks had new URL() read links and sitemap addresses at such hosts");
  const views = [...far.map((href) => ({ href: href.replace(/\/p(\d+)$/, "/app/#/p$1") })), { href: "https://acme.com/app/#/plants" }];
  const routes = await urlsRead(() => pick.routeLinks(views, { home: HOME }), atFar);
  assert.deepEqual(routes.result, [{ url: "https://acme.com/app/#/plants", reason: pick.ROUTE_LINK }]);
  assert.deepEqual(routes.read, [], "routeLinks had new URL() read links at such hosts");
  const spaced = (href, k) => `${["\u00a0", "\ufeff", "\u3000", "\u2028"][k % 4]}${href}`;
  const sitemap = [...far.map(spaced), spaced("https://acme.com/fiyatlar", 0)];
  const rankedSpaced = await urlsRead(() => pick.rankLinks([], sitemap, { home: HOME }), atFar);
  assert.deepEqual(rankedSpaced.result.candidates.map((c) => c.url), ["https://acme.com/fiyatlar"]);
  assert.deepEqual(rankedSpaced.read, [], "rankLinks had new URL() read sitemap addresses at such hosts written after a space past ASCII");
  const routesSpaced = await urlsRead(() => pick.routeLinks(views.map(({ href }, k) => ({ href: spaced(href, k) })), { home: HOME }), atFar);
  assert.deepEqual(routesSpaced.result, [{ url: "https://acme.com/app/#/plants", reason: pick.ROUTE_LINK }]);
  assert.deepEqual(routesSpaced.read, [], "routeLinks had new URL() read addresses at such hosts written after a space past ASCII");
});

// routeLinks() stops where the run's time runs out, or down to the time its
// caller keeps, as rankLinks() does, and lists the views it read by then (see
// routeLinks() in pick.js): it read every link, and 1,500 links at hosts that
// new URL() took 105 ms each to read kept a demo given --timeout 150 reading
// them for over two minutes, after its tour had stopped. Links of the euro
// sign again and again cost it 0.4 ms each, so 6,000 of them take seconds.
// Judged on a clock of the test's own, Date's with it, that each address
// read moves by 1 ms (see helpers.js turnsByUnits()): the views read by then
// are listed, and past its time it reads two slices of that clock at most,
// to its next turn, where it hears that the time is up, and then to the
// turn after, as it judges the views it read.
test("routeLinks stops where the run's time runs out, or down to the time its caller keeps, and lists the views it read", { timeout: 120_000 }, async (t) => {
  const links = Array.from({ length: 6_000 }, (_, i) => ({ href: `https://acme.com/app/#/v${i}/`.padEnd(8_192, "\u20ac") }));
  const left = timeLeft();
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  try {
    for (const [limit, until] of [[300, undefined], [240_300, 240_000]]) {
      setTimeLimit(limit);
      let past = 0;
      const moved = () => {
        t.mock.timers.tick(1);
        if (timeLeft() <= (until || 0)) past++;
      };
      const { result: routes } = await turnsByUnits(() => pick.routeLinks(links, { home: HOME, until }), { parses: true, onUnit: moved });
      assert.ok(routes.length > 0 && routes.length < 6_000, `${routes.length} views were listed, until ${until}`);
      assert.ok(routes.every((route) => route.reason === pick.ROUTE_LINK && /^https:\/\/acme\.com\/app\/#\/v\d+\/%E2%82%AC/.test(route.url)), `until ${until}`);
      assert.ok(past > 0 && past <= 2 * SLICE_MS + 10, `routeLinks read ${past} addresses past a time limit of ${limit} ms, until ${until}`);
    }
  } finally {
    t.mock.timers.reset();
    setTimeLimit(left);
  }
});

test("visit order: the best of each kind first, two product pages, then the rest", () => {
  const c = (path, kind, score) => ({ url: `https://acme.com${path}`, kind, score });
  const order = pick.visitOrder([c("/pricing", "pricing", 110), c("/plans", "pricing", 105), c("/features", "product", 100), c("/platform", "product", 100), c("/solutions", "product", 99), c("/about", "about", 30)]);
  assert.deepEqual(order.map((x) => new URL(x.url).pathname), ["/pricing", "/features", "/platform", "/about", "/plans", "/solutions"]);
});

test("robots.txt: the longest rule wins, Allow on a tie, wildcards and $", () => {
  const robots = pick.parseRobots(
    ["User-agent: Googlebot", "Disallow: /", "", "User-agent: *", "Disallow: /admin", "Allow: /admin/public", "Disallow: /*.pdf$", "Disallow:", "Sitemap: https://acme.com/sitemap.xml"].join("\n"),
  );
  assert.deepEqual(robots.sitemaps, ["https://acme.com/sitemap.xml"]);
  assert.equal(pick.robotsAllows("/pricing", robots.rules), true);
  assert.equal(pick.robotsAllows("/admin/users", robots.rules), false);
  assert.equal(pick.robotsAllows("/admin/public/page", robots.rules), true);
  assert.equal(pick.robotsAllows("/files/a.pdf", robots.rules), false);
  assert.equal(pick.robotsAllows("/files/a.pdfx", robots.rules), true);
  const ours = pick.parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: easyscreenshotkit\nAllow: /\n");
  assert.equal(pick.robotsAllows("/pricing", ours.rules), true);
});

// The rules are those of every group that names easyscreenshotkit, or,
// where none does, of every group for *, taken together in the order the
// file gives them, as RFC 9309 2.2.1 asks (see parseRobots() in pick.js).
// A file can hold two groups for *, as where a plugin or the host adds
// one: with the first group's rules alone, a page the second asked
// crawlers to stay out of was taken.
test("robots.txt: the rules of every group for easyscreenshotkit, or else of every group for *, are taken together", () => {
  const read = (text) => {
    const { rules } = pick.parseRobots(text);
    return { rules: rules.map((rule) => `${rule.allow ? "Allow" : "Disallow"}: ${rule.path}`), allows: (path) => pick.robotsAllows(path, rules) };
  };
  // Two groups for *.
  const two = read("User-agent: *\nDisallow: /gizli/\n\nUser-agent: *\nDisallow: /fiyatlar\n");
  assert.deepEqual(two.rules, ["Disallow: /gizli/", "Disallow: /fiyatlar"]);
  assert.equal(two.allows("/fiyatlar"), false);
  assert.equal(two.allows("/gizli/x"), false);
  assert.equal(two.allows("/hakkimizda"), true);
  // A group for *, one for another crawler, then one for *: the other
  // crawler's rules are not taken, its Allow: /b among them.
  const between = read("User-agent: *\nDisallow: /a\n\nUser-agent: Googlebot\nDisallow: /g\nAllow: /b\n\nUser-agent: *\nDisallow: /b\n");
  assert.deepEqual(between.rules, ["Disallow: /a", "Disallow: /b"]);
  assert.equal(between.allows("/b/x"), false);
  assert.equal(between.allows("/g"), true);
  // Two groups that name easyscreenshotkit, one of them beside another
  // crawler, and a group for * between them: the two groups' rules, and
  // not those of the group for *.
  const named = read("User-agent: easyscreenshotkit\nDisallow: /e1\n\nUser-agent: *\nDisallow: /s\n\nUser-agent: Googlebot\nUser-agent: EasyScreenshotKit/0.1\nDisallow: /e2\n");
  assert.deepEqual(named.rules, ["Disallow: /e1", "Disallow: /e2"]);
  assert.equal(named.allows("/e2"), false);
  assert.equal(named.allows("/s"), true);
  // A group for no crawler of ours and no group for *: no rule.
  assert.deepEqual(read("User-agent: Googlebot\nDisallow: /\n").rules, []);
});

// RFC 9309 2.2 ends a line at a CR, an LF or the two, and lets an Allow or
// a Disallow have no path, which allows every page. As easybrandkit reads
// the file, a line of any other field than User-agent ends the User-agent
// lines of a group, an empty Allow or Disallow and a Sitemap line among
// them, where a blank line or a comment does not, and a
// group names easyscreenshotkit by its User-agent value up to a / (see
// parseRobots() in pick.js). Parted at LF alone, a file whose lines end in
// CR gave no rule; and read as no line, an empty Disallow under User-agent:
// * made one group of it and a group that keeps one crawler out, so every
// page the tour found by itself was left out.
test("robots.txt: a line ends at a CR, an LF or both, and a line of any other field, an empty Disallow too, ends a group's User-agent lines", () => {
  const read = (text) => {
    const { rules, sitemaps } = pick.parseRobots(text);
    return { rules: rules.map((rule) => `${rule.allow ? "Allow" : "Disallow"}: ${rule.path}`), sitemaps, allows: (path) => pick.robotsAllows(path, rules) };
  };
  // Every crawler but one, or two, with or without a blank line between.
  for (const empty of ["Disallow:", "Allow:", "Disallow:   # every page", "disallow :"]) {
    for (const text of [`User-agent: *\n${empty}\n\nUser-agent: AhrefsBot\nDisallow: /\n`, `User-agent: *\n${empty}\nUser-agent: AhrefsBot\nUser-agent: SemrushBot\nDisallow: /\n`]) {
      const file = read(text);
      assert.deepEqual(file.rules, [], JSON.stringify(text));
      assert.equal(file.allows("/pricing"), true, JSON.stringify(text));
    }
  }
  // The group that names easyscreenshotkit, with an empty Disallow, before
  // a group for *: no rule.
  const named = read("User-agent: easyscreenshotkit\nDisallow:\nUser-agent: *\nDisallow: /\n");
  assert.deepEqual(named.rules, []);
  assert.equal(named.allows("/pricing"), true);
  // A Sitemap line ends the User-agent lines too.
  const mapped = read("User-agent: easyscreenshotkit\nSitemap: https://acme.com/s.xml\nUser-agent: *\nDisallow: /\n");
  assert.deepEqual(mapped.rules, []);
  assert.deepEqual(mapped.sitemaps, ["https://acme.com/s.xml"]);
  // A blank line or a comment between two User-agent lines keeps them one
  // group.
  assert.deepEqual(read("User-agent: easyscreenshotkit\n\n# Googlebot too\nUser-agent: Googlebot\nDisallow: /x\n").rules, ["Disallow: /x"]);
  // A User-agent value names easyscreenshotkit up to its /, in any case,
  // and as a whole word.
  assert.deepEqual(read("User-agent: EasyScreenshotKit/0.1.5\nDisallow: /e\n\nUser-agent: *\nDisallow: /s\n").rules, ["Disallow: /e"]);
  assert.deepEqual(read("User-agent: easyscreenshotkit-preview\nDisallow: /e\n\nUser-agent: *\nDisallow: /s\n").rules, ["Disallow: /s"]);
  // Line ends.
  for (const [label, end] of [["CR", "\r"], ["LF", "\n"], ["CR LF", "\r\n"]]) {
    const file = read(["User-agent: *", "Disallow: /a", "Allow: /a/b", "Sitemap: https://acme.com/s.xml", ""].join(end));
    assert.deepEqual(file.rules, ["Disallow: /a", "Allow: /a/b"], label);
    assert.deepEqual(file.sitemaps, ["https://acme.com/s.xml"], label);
    assert.equal(file.allows("/a/x"), false, label);
    assert.equal(file.allows("/a/b/x"), true, label);
  }
  assert.deepEqual(read("User-agent: *\rDisallow: /a\nDisallow: /b\r\nDisallow: /c\r").rules, ["Disallow: /a", "Disallow: /b", "Disallow: /c"]);
  // The field is the text before the first colon, the value all of the
  // text after it, up to a #.
  assert.deepEqual(read("User-agent : *\nDisallow : /a:b # note\n").rules, ["Disallow: /a:b"]);
});

// A site writes a rule as text, where the browser gives a link's path with
// each character past ASCII as escapes of its UTF-8 bytes, as new URL()
// gives a sitemap's address too, and Chrome 155 writes a | of a path as
// %7C, where new URL() keeps it. Compared as written, Disallow: /ürünler/
// kept no page out. The rule and the path are compared in one form, as RFC
// 9309 2.2.2 asks: characters past ASCII and those a web address does not
// take as they are written as escapes, the hex digits of every escape in
// capitals, and the escape of a letter, a digit, - . _ ~, * or $ read back
// (see robotsForm() in pick.js). The paths below are each as the browser
// or new URL() gives it.
test("robots.txt: a rule and a path are compared in one form, whichever way each writes a character", () => {
  const allows = (lines, link) => pick.robotsAllows(new URL(link).pathname, pick.parseRobots(`User-agent: *\n${lines}`).rules);
  for (const [lines, link, allowed] of [
    // A rule written as UTF-8 text, against the path escaped.
    ["Disallow: /ürünler/", "https://acme.com.tr/%C3%BCr%C3%BCnler/kahve", false],
    ["Disallow: /ürünler/", "https://acme.com.tr/ürünler/kahve", false],
    ["Disallow: /%C3%BCr%C3%BCnler/", "https://acme.com.tr/ürünler/kahve", false],
    // Escapes with small hex digits.
    ["Disallow: /caf%c3%a9", "https://acme.com/caf%C3%A9", false],
    // A | as text, against the browser's %7C and new URL()'s |.
    ["Disallow: /a|b", "https://acme.com/a%7Cb", false],
    ["Disallow: /a|b", "https://acme.com/a|b", false],
    // A letter written as an escape, in the path and in the rule.
    ["Disallow: /private", "https://acme.com/%70rivate", false],
    ["Disallow: /%70rivate", "https://acme.com/private", false],
    // An escaped * or $ in a rule is the character itself, not any
    // characters or the end of the path; one written as it is still is.
    ["Disallow: /file-%2A.html", "https://acme.com/file-*.html", false],
    ["Disallow: /file-%2A.html", "https://acme.com/file-x.html", true],
    ["Disallow: /file-*.html", "https://acme.com/file-x.html", false],
    ["Disallow: /price-%24", "https://acme.com/price-$", false],
    ["Disallow: /price-%24", "https://acme.com/price-", true],
    ["Disallow: /price$", "https://acme.com/price", false],
    ["Disallow: /price$", "https://acme.com/prices", true],
    // The escape of a / inside a part of the path is not the / that parts it.
    ["Disallow: /a%2Fb", "https://acme.com/a/b", true],
    ["Disallow: /a%2fb", "https://acme.com/a%2Fb", false],
    // One rule written two ways is as long as itself, so Allow wins.
    ["Allow: /ürünler/\nDisallow: /%C3%BCr%C3%BCnler/", "https://acme.com.tr/%C3%BCr%C3%BCnler/kahve", true],
    ["Disallow: /ürünler/kahve\nAllow: /%C3%BCr%C3%BCnler/", "https://acme.com.tr/%C3%BCr%C3%BCnler/kahve", false],
  ]) assert.equal(allows(lines, link), allowed, `${JSON.stringify(lines)} for ${new URL(link).pathname}`);
});

// A rule is matched against a path by placing its pieces, cut at its own *
// and at a $ at its end, each where it first fits (see covers() in
// pick.js), in time linear in the two. A regular expression of the pieces
// joined by .*, as a rule was matched before, tries every way to place them
// before it says no: the rule below held the run's only thread 2.9 s on a
// path of a / and thirty a, and longer paths far longer, past the run's
// time limit, where no stop was heard. The rows: what a rule covers where
// its pieces fit in more than one place; what a regular expression of the
// pieces says, on 20,000 short rules and paths of a, b and /, which the
// form leaves as they are; and the rule against a path of a / and 3,000 a,
// which holds its pieces but not its end, and against the same path with
// its end, judged by the CPU time of the two calls in a process of its own
// that is ended after 30 s, so that a matcher that backtracks fails the
// test rather than holding it. No count of steps can stand for the bound,
// as a pattern's steps are V8's own: the two calls took 2 to 3 ms here (5
// runs at a load of about 20), so 100 ms holds on a machine thirty times
// slower.
test("robots.txt: a rule of many * is matched against a path of thousands of characters in a moment, each piece where it first fits", { timeout: 60_000 }, () => {
  const MANY = `/${"*a".repeat(12)}*b`;
  const covers = (rule, path) => !pick.robotsAllows(path, [{ allow: false, path: rule }]);
  for (const [rule, path, covered] of [
    [MANY, `/${"a".repeat(12)}b`, true],
    [MANY, `/${"a".repeat(11)}b`, false],
    [MANY, `/${"a".repeat(20)}`, false],
    ["/*ab*b$", "/abb", true],
    ["/*ab*b$", "/ab", false],
    ["/*ab*b$", "/abbx", false],
    ["/x*y*z", "/xzyz", true],
    ["/x*y*z", "/xzzy", false],
    ["/*aba*aba", "/ababa", false],
    ["/*aba*aba", "/abaaba", true],
    ["/a*$", "/a", true],
    ["/a$", "/ab", false],
    ["*", "/anything", true],
  ]) assert.equal(covers(rule, path), covered, `Disallow: ${rule} for ${path}`);
  let state = 2463534242;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const text = (most) => Array.from({ length: Math.floor(random() * (most + 1)) }, () => "ab/"[Math.floor(random() * 3)]).join("");
  for (let i = 0; i < 20_000; i++) {
    const pieces = Array.from({ length: 1 + Math.floor(random() * 4) }, () => text(3));
    const anchored = random() < 0.5;
    const rule = `/${pieces.join("*")}${anchored ? "$" : ""}`;
    const path = `/${text(8)}`;
    assert.equal(covers(rule, path), new RegExp(`^/${pieces.join(".*")}${anchored ? "$" : ""}`).test(path), `Disallow: ${rule} for ${path}`);
  }
  const timed = [
    "const pick = require(process.argv[1]);",
    "const rules = [{ allow: false, path: process.argv[2] }];",
    "const cpu = (from) => (process.threadCpuUsage ? process.threadCpuUsage(from) : process.cpuUsage(from));",
    "const before = cpu();",
    'const said = [pick.robotsAllows("/" + "a".repeat(3000), rules), pick.robotsAllows("/" + "a".repeat(3000) + "b", rules)];',
    "const spent = cpu(before);",
    "process.stdout.write(JSON.stringify({ said, ms: (spent.user + spent.system) / 1000 }));",
  ].join("\n");
  const child = spawnSync(process.execPath, ["-e", timed, require.resolve("../skills/easyscreenshotkit/scripts/lib/pick"), MANY], { encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
  assert.equal(child.signal, null, `robotsAllows() gave no answer within 30 s for Disallow: ${MANY} and a path of a / and 3,000 a`);
  assert.equal(child.status, 0, child.stderr);
  const told = JSON.parse(child.stdout);
  assert.deepEqual(told.said, [true, false], "the rule covers the path with its end, and not the path without it");
  assert.ok(told.ms < 100, `robotsAllows() took ${told.ms} ms of CPU time for the two paths`);
});

// A line's field and value are found with indexOf (see parseRobots() in
// pick.js). Read with /^([a-z-]+)\s*:\s*(.*)$/i, whose \s* and .* can take
// the same spaces, a line of spaces before a lone CR or a U+2028, which .
// does not take, took time growing with the square of its length: 1.2 s
// for 40,000 spaces, and about 195 s for 499,000, past a run's --timeout
// and past a stop. Judged by the CPU time of the calls in a process of
// their own: a line of 499,000 spaces, a letter and U+2028, passed over for
// its length, and files of 976 lines of 2,047 characters each, kept, which
// the pattern took a few milliseconds each to read; the rule after them
// still holds. No count of steps can stand for the bound, as a pattern's
// steps are V8's own: the three files took 17 to 20 ms here (5 runs at a
// load of about 20), so 200 ms holds on a machine ten times slower.
test("robots.txt: lines of spaces before a CR or a U+2028 are read in a moment, and the rule after them holds", { timeout: 60_000 }, () => {
  const told = inChild(
    [
      "const before = cpu();",
      'const long = pick.parseRobots("User-agent: *\\nDisallow:" + " ".repeat(499000) + "y\\u2028z\\nDisallow: /secret\\n");',
      'const lines = (end) => pick.parseRobots("User-agent: *\\n" + ("disallow:" + " ".repeat(2035) + "y" + end + "z\\n").repeat(976) + "Disallow: /secret\\n");',
      'const read = [long, lines("\\u2028"), lines("\\r")];',
      "const ms = cpu() - before;",
      'process.stdout.write(JSON.stringify({ said: read.map((r) => [pick.robotsAllows("/secret/x", r.rules), pick.robotsAllows("/pricing", r.rules), r.rules.length]), ms }));',
    ],
    [],
    "parseRobots() for lines of spaces before a U+2028 or a CR",
  );
  assert.deepEqual(told.said, [[false, true, 1], [false, true, 977], [false, true, 977]]);
  assert.ok(told.ms < 200, `parseRobots() took ${told.ms} ms of CPU time for the three files`);
});

// What a file can cost is bounded as easybrandkit bounds it (see
// parseRobots() in pick.js): a line longer than 2,048 characters is passed
// over, and the rules past 10,000 are not taken, so a link is judged by
// 10,000 rules at most. A robots.txt served as a gzip body held 142,141.
test("robots.txt: a line over 2,048 characters is passed over, and the rules past 10,000 are not taken", () => {
  const rule = (length) => `Disallow: /${"a".repeat(length - 11)}`;
  assert.deepEqual(pick.parseRobots(`User-agent: *\n${rule(2048)}\n${rule(2049)}b\n`).rules.map((r) => r.path), [rule(2048).slice(10)]);
  const many = pick.parseRobots(`User-agent: *\n${"Disallow: /*~\n".repeat(140_000)}Disallow: /last\n`);
  assert.equal(many.rules.length, 10_000);
  assert.equal(pick.robotsAllows("/last", many.rules), true);
  assert.equal(pick.robotsAllows("/a~", many.rules), false);
});

// A line longer than 2,048 characters gives no rule, but its comment does
// not count in its length, and its field is still read, so it parts the
// groups as its field does (see parseRobots() in pick.js). Passed over
// whole, a Disallow of 2,098 characters under User-agent: * before a group
// that keeps one crawler out made one group of the two, with Disallow: /,
// and a rule or a User-agent line with a long comment after it was lost.
test("robots.txt: a line over 2,048 characters but its comment gives no rule, and still ends a group's User-agent lines", () => {
  const read = (text) => {
    const { rules, sitemaps } = pick.parseRobots(text);
    return { rules: rules.map((rule) => `${rule.allow ? "Allow" : "Disallow"}: ${rule.path}`), sitemaps, allows: (path) => pick.robotsAllows(path, rules) };
  };
  const long = `/search?${"q=x&".repeat(520)}`;
  assert.equal(`Disallow: ${long}`.length, 2_098);
  // A long Allow or Disallow under User-agent: * before a group that keeps
  // one crawler out, with and without a blank line between.
  for (const field of ["Disallow", "Allow"]) {
    for (const gap of ["\n", ""]) {
      const file = read(`User-agent: *\n${field}: ${long}\n${gap}User-agent: AhrefsBot\nDisallow: /\n`);
      assert.deepEqual(file.rules, [], `${field} ${JSON.stringify(gap)}`);
      assert.equal(file.allows("/pricing"), true, `${field} ${JSON.stringify(gap)}`);
      assert.equal(file.allows("/about"), true, `${field} ${JSON.stringify(gap)}`);
    }
  }
  // A long line of a field the kit does not read ends the User-agent lines
  // too.
  const note = read(`User-agent: easyscreenshotkit\nX-Note: ${"y".repeat(3_000)}\nUser-agent: *\nDisallow: /\n`);
  assert.deepEqual(note.rules, []);
  assert.equal(note.allows("/pricing"), true);
  // A comment of 3,000 characters after a rule, or after User-agent: *,
  // keeps the rule and the group.
  const comment = ` # ${"This part of the site is private. ".repeat(90)}`;
  assert.ok(comment.length > 3_000);
  const rule = read(`User-agent: *\nDisallow: /private/${comment}\n`);
  assert.deepEqual(rule.rules, ["Disallow: /private/"]);
  assert.equal(rule.allows("/private/x"), false);
  const group = read(`User-agent: Googlebot\nDisallow: /nogoogle\n\nUser-agent: *${comment}\nDisallow: /private/\n`);
  assert.deepEqual(group.rules, ["Disallow: /private/"]);
  assert.equal(group.allows("/nogoogle"), true);
  // A long User-agent line names no crawler, and starts a group of its own
  // after any other line, so the rules after it are not taken for *; after
  // User-agent: * it leaves that group the group for *.
  const own = read(`User-agent: *\nDisallow: /a\nUser-agent: ${"x".repeat(3_000)}\nDisallow: /\n`);
  assert.deepEqual(own.rules, ["Disallow: /a"]);
  assert.equal(own.allows("/pricing"), true);
  assert.deepEqual(read(`User-agent: *\nUser-agent: ${"x".repeat(3_000)}\nDisallow: /x\n`).rules, ["Disallow: /x"]);
  // A long Sitemap line gives no sitemap, as before.
  assert.deepEqual(read(`Sitemap: https://acme.com/${"s".repeat(3_000)}.xml\nSitemap: https://acme.com/s.xml\n`).sitemaps, ["https://acme.com/s.xml"]);
});

// A Sitemap line of robots.txt whose address names a host that fits in no
// name DNS can resolve is passed over (see parseRobots() in pick.js and
// hostFits() in address.js), as each sitemap's address is read by new URL():
// 82 such lines of 2,047 characters held the run's only thread 573 ms. One
// past ASCII that fits is kept.
test("robots.txt: a Sitemap line whose host fits in no name DNS can resolve is passed over", () => {
  const ideographs = (n) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20992))).join("");
  const far = `Sitemap: https://${ideographs(2_000)}.com/s.xml`;
  assert.ok(far.length <= 2_048);
  const robots = pick.parseRobots(`User-agent: *\nDisallow: /secret\n${far}\nSitemap: https://${ideographs(20)}.jp/s.xml\nSitemap: https://${ideographs(64)}.jp/s.xml\nSitemap: https://acme.com/sitemap.xml\n`);
  assert.deepEqual(robots.sitemaps, [`https://${ideographs(20)}.jp/s.xml`, "https://acme.com/sitemap.xml"]);
  assert.deepEqual(robots.rules, [{ allow: false, path: "/secret" }]);
});

// rankLinks() gives the event loop a turn once it has held it 20 ms, in the
// middle of a link's rules too (see time.js pacer() and verdictOf() in
// pick.js). With a turn every 1,000 links alone, 1,000 links judged by
// 35,641 rules held it 3.6 s, and 142,141 rules and 3,000 links kept a run
// given --timeout 30 going for 51.6 s, where a stop sent 15 s in was heard
// at 26.8 s. Judged on a clock of the test's own that the work moves, 1 ms
// a unit (see helpers.js turnsByUnits()), where the main thread's CPU time
// between two turns grew with a busy machine's load: the units are the
// addresses read, about five a link, and the rules read by their path, as
// each is put into the form a path is compared in. The most units between
// two turns is the slice and what one link or one rule reads past it, where
// with the turns by time taken out each case read its links and rules with
// no turn.
test("rankLinks gives the event loop a turn every few tens of milliseconds among 10,000 rules and 3,000 links, and judges each link", { timeout: 120_000 }, async () => {
  // The most units between two turns while rankLinks() ranks links by
  // robots, robots.txt's rules each counted where its path is read, and
  // what it resolves to.
  const ranks = async (links, robots) => {
    const left = timeLeft();
    setTimeLimit(600_000);
    const counted = (count) => ({ ...robots, rules: robots.rules.map((rule) => ({ get path() { count(); return rule.path; }, allow: rule.allow })) });
    try {
      const { result: ranked, most } = await turnsByUnits((count) => pick.rankLinks(links, [], { home: "https://acme.com/", robots: counted(count) }), { parses: true });
      return { ranked, most };
    } finally {
      setTimeLimit(left);
    }
  };
  const many = await ranks(
    Array.from({ length: 3_000 }, (_, i) => ({ href: `https://acme.com/p${i}-${"a".repeat(180)}${i % 10 ? "" : "~"}`, text: `Page ${i}`, where: "header" })),
    pick.parseRobots(`User-agent: *\n${"Disallow: /*~\n".repeat(140_000)}`),
  );
  assert.equal(many.ranked.cut, false);
  assert.equal(many.ranked.candidates.length, 2_700);
  assert.equal(many.ranked.skipped.length, 300);
  assert.ok(many.ranked.skipped.every((skip) => skip.reason === "robots.txt asks crawlers to stay out"), JSON.stringify(many.ranked.skipped[0]));
  assert.ok(many.most <= SLICE_MS + 10, `rankLinks read ${many.most} addresses and rules with no turn of the event loop`);
  // One link of 8,000 characters, which 10,000 rules that each scan it take
  // more than half a second to judge: the turns come between its rules.
  const one = await ranks([{ href: `https://acme.com/${"a".repeat(8_000)}`, text: "Long", where: "header" }], pick.parseRobots(`User-agent: *\n${"Disallow: /*ab\n".repeat(10_000)}`));
  assert.equal(one.ranked.candidates.length, 1);
  assert.ok(one.most <= SLICE_MS + 10, `rankLinks read ${one.most} addresses and rules with no turn of the event loop, judging one link`);
  // Rules past ASCII that fill the 512,000 bytes of robots.txt the kit
  // reads, each put into the form a path is compared in the first time it
  // is tried, at about 850 ns a character of ü: the turns come between
  // them. Counted by their length in that form alone, with a stop every 2^20
  // characters, rules that filled 500,000 bytes held the thread 186 ms
  // before the first turn, and 244 ASCII rules of 2,037 characters 94 ms.
  for (const char of ["ü", "€", "a"]) {
    const line = `Disallow: /${char.repeat(2_037)}\n`;
    let text = "User-agent: *\n";
    while (Buffer.byteLength(text + line) <= 512_000) text += line;
    const wide = await ranks([{ href: "https://acme.com/pricing", text: "Pricing", where: "header" }], pick.parseRobots(text));
    assert.equal(wide.ranked.candidates.length, 1, char);
    assert.ok(wide.most <= SLICE_MS + 10, `rankLinks read ${wide.most} addresses and rules with no turn of the event loop, judging one link by rules of ${char}`);
  }
});

// rankLinks() works out robots.txt's verdict on a path once: a page that
// links one path again and again, as a list whose every card links its
// page, each link with a query of its own, costs one verdict, where each
// link was judged by every rule again.
test("rankLinks works out robots.txt's verdict on each path once, however many links name it", async () => {
  let read = 0;
  const rule = {
    path: "/p",
    get allow() {
      read++;
      return false;
    },
  };
  const links = Array.from({ length: 3_000 }, (_, i) => ({ href: `https://acme.com/p?i=${i}`, text: `Page ${i}`, where: "header" }));
  links.push({ href: "https://acme.com/q", text: "Q", where: "header" });
  const ranked = await pick.rankLinks(links, [], { home: "https://acme.com/", robots: { rules: [rule], sitemaps: [] } });
  assert.deepEqual(ranked.skipped, [{ url: "https://acme.com/p", reason: "robots.txt asks crawlers to stay out" }]);
  assert.deepEqual(ranked.candidates.map((c) => c.url), ["https://acme.com/q"]);
  assert.equal(read, 1, `the rule was read ${read} times for one path`);
});

// rankLinks() stops where the run's time runs out, with what it has read,
// and says so (cut): judged to the end with no cut, 50,000 links and
// 10,000 rules took it 55 s here. It stops as well where the run's time runs
// down to until, the time its caller keeps (see tour.js LOOK_MS): a tour
// opens no page of its own with four minutes of its run left or less, and
// read to the run's end, the links and robots.txt of a demo given
// --timeout 150 left it no time to record. Judged on a clock of the test's
// own, Date's with it, that each address read moves by 1 ms (see
// helpers.js turnsByUnits()): past its time it reads to its next turn, a
// slice of that clock and one link at most, where it hears that the time is
// up, and then the depth of each page it took, one address each, to rank
// them.
test("rankLinks stops where the run's time runs out, or down to the time its caller keeps, and says so", { timeout: 120_000 }, async (t) => {
  const robots = pick.parseRobots(`User-agent: *\n${"Disallow: /*~\n".repeat(10_000)}`);
  const links = Array.from({ length: 50_000 }, (_, i) => ({ href: `https://acme.com/p${i}-${"a".repeat(180)}`, text: `Page ${i}`, where: "header" }));
  const left = timeLeft();
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  try {
    for (const [limit, until] of [[300, undefined], [240_300, 240_000]]) {
      setTimeLimit(limit);
      let past = 0;
      const moved = () => {
        t.mock.timers.tick(1);
        if (timeLeft() <= (until || 0)) past++;
      };
      const { result: ranked } = await turnsByUnits(() => pick.rankLinks(links, [], { home: "https://acme.com/", robots, until }), { parses: true, onUnit: moved });
      assert.equal(ranked.cut, true, `until ${until}`);
      assert.ok(ranked.candidates.length > 0 && ranked.candidates.length < 50_000, `${ranked.candidates.length} links were judged, until ${until}`);
      assert.ok(past > 0 && past <= SLICE_MS + 10 + ranked.candidates.length, `rankLinks read ${past} addresses past a time limit of ${limit} ms, until ${until}, for ${ranked.candidates.length} pages`);
    }
  } finally {
    t.mock.timers.reset();
    setTimeLimit(left);
  }
});

// rankLinks() sorts its candidates in runs of 2,048, merged two by two, with
// a turn of the event loop where one is due (see sortInTurns() in pick.js).
// Sorted in one call, the 180,058 candidates of a page of 200,000 links in
// drawn kinds, places and depths held the run's only thread 141 ms. Reading
// that many links takes rankLinks() some seconds before its sort, so the
// sort's turns and its order are judged on sortInTurns() with 800,000 items
// (in one stretch they took 230 ms here), and rankLinks() by the longest
// array it hands to Array.prototype.sort, and by the order it gives. The
// turns are counted on a clock of the test's own that each comparison moves
// by 1 ms (see helpers.js turnsByUnits()): the most comparisons between two
// turns is about one run's, sorted by Array.prototype.sort, 19,911 of the
// 14.9 million the whole sort makes, where with no turn within the merges
// they made 7.1 million in one stretch.
test("rankLinks sorts its candidates in runs with turns of the event loop between, in the order of a single sort", { timeout: 120_000 }, async () => {
  let state = 2463534242;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const items = Array.from({ length: 800_000 }, (_, order) => ({ score: Math.floor(random() * 10), where: Math.floor(random() * 4), depth: Math.floor(random() * 4), order }));
  const compare = (a, b) => b.score - a.score || a.where - b.where || a.depth - b.depth || a.order - b.order;
  const expected = [...items].sort(compare);
  const sorted = await turnsByUnits((count) =>
    pick.sortInTurns(
      items,
      (a, b) => {
        count();
        return compare(a, b);
      },
      pacer(),
    ),
  );
  assert.equal(sorted.result.length, items.length);
  assert.ok(sorted.result.every((item, i) => item === expected[i]), "sortInTurns gave another order than a single sort");
  assert.ok(sorted.most < 25_000, `sortInTurns made ${sorted.most} comparisons with no turn of the event loop`);
  // Items that compare equal keep the order they came in, as with a
  // single sort.
  const byScore = (a, b) => b.score - a.score;
  const kept = await pick.sortInTurns(items.slice(0, 50_000), byScore, pacer());
  const once = items.slice(0, 50_000).sort(byScore);
  assert.ok(kept.every((item, i) => item === once[i]), "sortInTurns did not keep the order of items that compare equal");
  assert.deepEqual(await pick.sortInTurns([], compare, pacer()), []);
  // rankLinks() hands Array.prototype.sort 2,048 candidates at most, and
  // ranks them by score, then by where the link sits, then by the depth of
  // its path, then in the page's order.
  const firsts = ["pricing", "features", "how-it-works", "integrations", "templates", "solutions"];
  const wheres = ["header", "hero", "body", "footer"];
  const links = Array.from({ length: 6_000 }, (_, i) => ({ href: `https://acme.com/${firsts[Math.floor(random() * firsts.length)]}/${"x/".repeat(Math.floor(random() * 3))}p${i}`, text: "", where: wheres[Math.floor(random() * 4)] }));
  const sort = Array.prototype.sort;
  let longest = 0;
  let ranked;
  Array.prototype.sort = function (...args) {
    longest = Math.max(longest, this.length);
    return sort.apply(this, args);
  };
  try {
    ranked = await pick.rankLinks(links, [], { home: "https://acme.com/" });
  } finally {
    Array.prototype.sort = sort;
  }
  assert.equal(ranked.candidates.length, 6_000, JSON.stringify(ranked.skipped.slice(0, 3)));
  assert.ok(longest <= 2_048, `rankLinks sorted ${longest} candidates in one call`);
  const place = ["given", "asked", "header", "hero", "body", "footer", "sitemap"];
  const depth = (url) => new URL(url).pathname.split("/").filter(Boolean).length;
  const order = (url) => Number(/p(\d+)$/.exec(url)[1]);
  for (let i = 1; i < ranked.candidates.length; i++) {
    const [a, b] = [ranked.candidates[i - 1], ranked.candidates[i]];
    const said = b.score - a.score || place.indexOf(a.where) - place.indexOf(b.where) || depth(a.url) - depth(b.url) || order(a.url) - order(b.url);
    assert.ok(said < 0, `${a.url} (${a.score}, ${a.where}) came before ${b.url} (${b.score}, ${b.where})`);
  }
});

// A link whose address is longer than 8,192 characters is passed over (see
// rankLinks() in pick.js): one of 2,000,000 characters held the run's only
// thread 122 ms before any rule, and each rule tried on its path could
// take 15 ms.
test("rankLinks passes over a link whose address is longer than 8,192 characters", async () => {
  const at = (length, char) => `https://acme.com/${char.repeat(length - "https://acme.com/".length)}`;
  assert.equal(at(8_192, "a").length, 8_192);
  const ranked = await pick.rankLinks(
    [
      { href: at(8_192, "a"), text: "Kept", where: "header" },
      { href: at(8_193, "b"), text: "Passed over", where: "header" },
    ],
    [],
    { home: "https://acme.com/", robots: { rules: [{ allow: false, path: "/admin" }], sitemaps: [] } },
  );
  assert.deepEqual(ranked.candidates.map((c) => c.url), [at(8_192, "a")]);
  assert.deepEqual(ranked.skipped, []);
});

// rankLinks() reads the home page's versions in other languages as it reads
// its links (see rankLinks() in pick.js): the first 500, each of 8,192
// characters at most whose host fits in a name DNS can resolve, with a turn
// of the event loop once it has held it 20 ms, and the link to each is still
// left out as another language. Read all at once before its first turn, 20
// at hosts of one label of 8,000 CJK ideographs held the run's only thread
// 2.1 s, 200,000 short ones 0.5 s, and a page can name any number. Each of
// 500 whose path is the euro sign again and again takes 1.2 ms, 600 ms in
// all, which a turn by the time breaks up. Judged by counts: no address at
// such a host is read by new URL() (see helpers.js urlsRead()), and on a
// clock of the test's own that each address read moves by 1 ms (see
// helpers.js turnsByUnits()), the most addresses read between two turns is
// the slice and one version's few past it.
test("rankLinks reads the first 500 of the page's versions in other languages, each as it reads a link, with turns of the event loop", { timeout: 120_000 }, async () => {
  const label = (k) => Array.from({ length: 8_000 }, (_, i) => String.fromCodePoint(0x4e00 + (((i + k * 13) * 7919) % 20992))).join("");
  const links = [
    { href: "https://acme.com/pricing", text: "Pricing", where: "header" },
    { href: "https://acme.com/almanca/", text: "Almanca", where: "header" },
    { href: "https://acme.com/l0/", text: "L0", where: "header" },
    { href: "https://acme.com/l600/", text: "L600", where: "header" },
  ];
  const left = (ranked) => Object.fromEntries(ranked.skipped.map((skip) => [new URL(skip.url).pathname, skip.reason]));
  const far = [...Array.from({ length: 20 }, (_, k) => `https://${label(k)}.com/almanca/`), "https://acme.com/almanca/"];
  const first = await urlsRead(() => pick.rankLinks(links, [], { home: HOME, alternates: far }), (input, base) => input.length > 8_000 || base.length > 8_000);
  assert.deepEqual(left(first.result), { "/almanca/": "another language" });
  assert.deepEqual(first.read, [], "rankLinks had new URL() read alternates at such hosts");
  const many = Array.from({ length: 200_000 }, (_, k) => `https://acme.com/l${k}/`);
  const second = await turnsByUnits(() => pick.rankLinks(links, [], { home: HOME, alternates: many }), { parses: true });
  assert.deepEqual(left(second.result), { "/l0/": "another language" });
  assert.deepEqual(second.result.candidates.map((c) => new URL(c.url).pathname).sort(), ["/almanca/", "/l600/", "/pricing"]);
  assert.ok(second.most <= SLICE_MS + 10, `rankLinks read ${second.most} addresses with no turn, over 200,000 alternates`);
  const euros = Array.from({ length: 500 }, (_, k) => `https://acme.com/l${k}/`.padEnd(8_192, "\u20ac"));
  const third = await turnsByUnits(() => pick.rankLinks(links, [], { home: HOME, alternates: euros }), { parses: true });
  assert.equal(third.result.candidates.length, 4);
  assert.ok(third.most <= SLICE_MS + 10, `rankLinks read ${third.most} addresses with no turn, over 500 alternates slow to read`);
});

test("sitemaps: url sets, indexes, CDATA and entities; the pages' own sitemap first", () => {
  assert.deepEqual(pick.parseSitemap("<urlset><url><loc>https://a.com/x?a=1&amp;b=2</loc></url><url><loc><![CDATA[https://a.com/y]]></loc></url></urlset>"), {
    urls: ["https://a.com/x?a=1&b=2", "https://a.com/y"],
    sitemaps: [],
  });
  assert.deepEqual(pick.parseSitemap("<sitemapindex><sitemap><loc>https://a.com/s1.xml</loc></sitemap></sitemapindex>"), { urls: [], sitemaps: ["https://a.com/s1.xml"] });
  assert.deepEqual(pick.sitemapOrder(["https://a.com/post-sitemap.xml", "https://a.com/page-sitemap.xml", "https://a.com/sitemap-0.xml", "https://a.com/product-sitemap.xml"]), [
    "https://a.com/page-sitemap.xml",
    "https://a.com/sitemap-0.xml",
    "https://a.com/post-sitemap.xml",
    "https://a.com/product-sitemap.xml",
  ]);
});

// A sitemap's addresses are found with indexOf, each <loc> up to the
// </loc> that closes it (see parseSitemap() in pick.js), as the pattern
// read them before: tags in any case, a CDATA wrapper and spaces taken off,
// the inner <loc> of two, an address that holds a < or a ] passed over. An
// address of spaces alone, which the pattern gave, is passed over too.
test("sitemaps: each <loc> up to the </loc> that closes it, in any case, with no CDATA wrapper or spaces, the inner of two, 50,000 at most", () => {
  const urls = (xml) => pick.parseSitemap(xml).urls;
  assert.deepEqual(urls("<urlset><url><LOC> https://a.com/1 </Loc></url><url><loc>\n<![cdata[ https://a.com/2 ]]>\n</loc></url></urlset>"), ["https://a.com/1", "https://a.com/2"]);
  assert.deepEqual(urls("<loc>https://a.com/x<loc>https://a.com/3</loc>"), ["https://a.com/3"]);
  assert.deepEqual(urls("<loc>https://a.com/<b></loc><loc>https://a.com/]</loc><loc> </loc><loc><![CDATA[]]></loc><loc>https://a.com/4</loc>"), ["https://a.com/4"]);
  // The scan ends at the first <loc> that does not close.
  assert.deepEqual(urls("<loc>https://a.com/5</loc><loc>https://a.com/6</loc"), ["https://a.com/5"]);
  // Entities; and U+0130, the one character whose lower case is two, does
  // not move the scan off the file.
  assert.deepEqual(urls("\u0130<loc>https://a.com/x?a=1&amp;b=&#105;</loc>"), ["https://a.com/x?a=1&b=i"]);
  assert.equal(urls(`<urlset>${"<url><loc>https://a.com/p</loc></url>".repeat(50_001)}</urlset>`).length, 50_000);
  // An address with a character reference past U+10FFFF, the last
  // character there is, is passed over, and the addresses around it are
  // read: String.fromCodePoint() threw on it, and the site index dropped
  // every address of the file.
  const past = "<urlset><url><loc>https://a.com/pricing</loc></url><url><loc>https://a.com/a&#1114112;b</loc></url><url><loc>https://a.com/c&#x110000;</loc></url><url><loc>https://a.com/d&#X1F600;&#1114111;</loc></url></urlset>";
  assert.deepEqual(urls(past), ["https://a.com/pricing", "https://a.com/d\u{1F600}\u{10FFFF}"]);
});

// Read with /<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi,
// whose five repeats can each take the same spaces, a <loc> that did not
// close had V8 try every way to share its spaces among them: 1.07 s for
// 100 spaces, 32.8 s for 200, and a sitemap of 249 bytes kept a run given
// --timeout 30 going for 69.5 s, where a stop sent 15 s in was heard at
// 65.1 s. Judged by the CPU time of the calls in a process of their own: no
// count of steps can stand for it, as a pattern's steps are V8's own. The
// two calls took 7 to 10 ms here (5 runs at a load of about 20), so the
// bound of 200 ms holds on a machine twenty times slower.
test("sitemaps: a <loc> that does not close ends the scan in a moment, whatever follows it", { timeout: 60_000 }, () => {
  const told = inChild(
    [
      "const before = cpu();",
      'const spaces = pick.parseSitemap("<urlset><url><loc>https://a.com/1</loc></url><url><loc>" + " ".repeat(100000) + "x");',
      'const many = pick.parseSitemap("<urlset>" + ("<url><loc>" + " ".repeat(20)).repeat(100000) + "x");',
      "const ms = cpu() - before;",
      "process.stdout.write(JSON.stringify({ said: [spaces.urls, many.urls], ms }));",
    ],
    [],
    "parseSitemap() for a <loc> that does not close",
  );
  assert.deepEqual(told.said, [["https://a.com/1"], []]);
  assert.ok(told.ms < 200, `parseSitemap() took ${told.ms} ms of CPU time`);
});

// An address of a sitemap or a sitemap index whose host fits in no name DNS
// can resolve is passed over, and the addresses around it are read (see
// parseSitemap() in pick.js and hostFits() in address.js): each address of
// an index is read by new URL() in sitemapOrder() and by the run's rule,
// and new URL() took about 30 s to read one at a host of one label of
// 900,000 CJK ideographs, so an index of 2.7 MB naming one kept a run given
// --timeout 30 going 93 s, where a stop sent 15 s in was heard only then.
// A name past ASCII that fits is read, as it is written and with the
// escapes encodeURI() writes. An address written after a character
// reference for a space past ASCII, as <loc>&#160;https://...</loc>, is held
// to the bound as the kit reads it, trimmed (see linkUrl() and pageUrl()):
// with the space counted in front, no host was found, and such an address
// at a host of 8,000 ideographs was handed on and read by new URL() in
// rankLinks() and routeLinks(), 105 ms each time. Judged in a process of its
// own, as the index is 2.7 MB, by the addresses at that host new URL() is
// asked to read there: none.
test("sitemaps: an address whose host fits in no name DNS can resolve is passed over, and the ones around it are read", { timeout: 60_000 }, () => {
  const twenty = Array.from({ length: 20 }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20992))).join("");
  const near = `https://${twenty}.jp/fiyatlar`;
  const urlset = `<urlset><url><loc>https://${twenty.repeat(4)}.jp/a</loc></url><url><loc>${near}</loc></url><url><loc>${encodeURI(near)}</loc></url><url><loc>https://acme.com/b</loc></url></urlset>`;
  assert.deepEqual(pick.parseSitemap(urlset).urls, [near, encodeURI(near), "https://acme.com/b"]);
  const spaced = ["&#160;", "&#xFEFF;", "&#x3000;", "&#8232;", " &#xa0; "].map((lead, k) => `<url><loc>${lead}https://${twenty.repeat(4)}.jp/s${k}</loc></url>`).join("");
  assert.deepEqual(pick.parseSitemap(`<urlset>${spaced}<url><loc>&#160;https://acme.com/c</loc></url><url><loc>&#xFEFF;${near}</loc></url></urlset>`).urls, ["\u00a0https://acme.com/c", `\ufeff${near}`]);
  const told = inChild(
    [
      "const label = Array.from({ length: 900000 }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20992))).join('');",
      "const xml = '<sitemapindex><sitemap><loc>https://' + label + '.com/sitemap-0.xml</loc></sitemap><sitemap><loc>https://acme.com/page-sitemap.xml</loc></sitemap></sitemapindex>';",
      "const Url = URL;",
      "let read = 0;",
      "globalThis.URL = class extends Url { constructor(input, base) { if (String(input).length > label.length || String(base || '').length > label.length) read++; super(input, base); } };",
      "const parsed = pick.parseSitemap(xml);",
      "const order = pick.sitemapOrder(parsed.sitemaps);",
      "process.stdout.write(JSON.stringify({ parsed, order, read }));",
    ],
    [],
    "parseSitemap() and sitemapOrder() for an index with an address at a host of 900,000 ideographs",
  );
  assert.deepEqual(told.parsed, { urls: [], sitemaps: ["https://acme.com/page-sitemap.xml"] });
  assert.deepEqual(told.order, ["https://acme.com/page-sitemap.xml"]);
  assert.equal(told.read, 0, `new URL() was asked to read ${told.read} addresses at that host`);
});

// sitemapOrder() works out each address's place once, where its sort worked
// it out again for each comparison, with an address made each time: an
// index of 50,000 sitemaps held the run's only thread 718 ms, and one of
// 400,000 5.4 s. Judged by the addresses made (see helpers.js mostParsed()).
test("sitemapOrder works out each sitemap's place once, and keeps the site's order within a place", async () => {
  let state = 2463534242;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const names = ["page", "post", "misc", "123"];
  const urls = Array.from({ length: 2_000 }, (_, i) => `https://a.com/${names[Math.floor(random() * 4)]}-sitemap-${i}.xml`);
  const { result, most } = await mostParsed(async () => pick.sitemapOrder(urls));
  assert.ok(most <= 2_000, `sitemapOrder made ${most} addresses for 2,000 sitemaps`);
  const place = (url) => names.indexOf(/\/(\w+)-sitemap/.exec(url)[1]);
  const ranks = { page: 0, 123: 1, misc: 2, post: 3 };
  const expected = [...urls].map((url, i) => ({ url, i, rank: ranks[names[place(url)]] })).sort((a, b) => a.rank - b.rank || a.i - b.i).map((x) => x.url);
  assert.deepEqual(result, expected);
});

test("the site index reads robots.txt and a gzipped sitemap index, and stops at its limits", async () => {
  let origin = "";
  const { server, origin: base } = await serve((req, res) => {
    if (req.url === "/robots.txt") return res.end(`User-agent: *\nDisallow: /secret\nSitemap: ${origin}/sitemap_index.xml\n`);
    if (req.url === "/sitemap_index.xml") return res.end(`<sitemapindex><sitemap><loc>${origin}/post-sitemap.xml.gz</loc></sitemap><sitemap><loc>${origin}/page-sitemap.xml.gz</loc></sitemap></sitemapindex>`);
    if (req.url === "/page-sitemap.xml.gz") return res.end(zlib.gzipSync(`<urlset><url><loc>${origin}/pricing</loc></url><url><loc>${origin}/features</loc></url></urlset>`));
    if (req.url === "/post-sitemap.xml.gz") return res.end(zlib.gzipSync(`<urlset>${Array.from({ length: 900 }, (_, i) => `<url><loc>${origin}/blog/post-${i}</loc></url>`).join("")}</urlset>`));
    res.statusCode = 404;
    res.end();
  });
  origin = base;
  try {
    const index = await pick.readSiteIndex(origin);
    assert.equal(index.robots.rules[0].path, "/secret");
    assert.deepEqual(index.urls.slice(0, 2), [`${origin}/pricing`, `${origin}/features`]);
    assert.equal(index.urls.length, 500);
  } finally {
    server.close();
  }
});

// robots.txt is read as far as its first 512,000 bytes, the 500 KiB RFC 9309
// 2.5 asks a crawler to read at least, once it is unzipped too, where its body
// is a gzip file with no Content-Encoding, however long it is once unzipped
// (see ROBOTS_BYTES, fetchText() and gunzipStart() in pick.js): a rule whose
// line ends at the file's 512,000th byte is taken, and the rule on the next
// line is not. So a read of a byte less takes /mi in place of /mid, and one of
// 12 bytes more takes the start of the next rule, "Disallow: /". With /mid
// ending at byte 500,545 and /late starting at byte 512,558, as before round
// 53, a read of 501,000 bytes passed too. Cut before it was unzipped alone,
// 500,000 bytes read gave up to 2,000,000 bytes of text, and 142,141 rules; and
// unzipped whole with a maxOutputLength of 2,000,000 bytes, a file of 2,100,000
// gave no rule. A sitemap is read the same way as far as 5,000,000 bytes: one
// of 21,600,000 gave no address.
test("the site index reads robots.txt as far as its first 512,000 bytes, of a gzip body once it is unzipped, however long", async () => {
  const head = "User-agent: *\nDisallow: /early\n";
  const filler = `# ${"x".repeat(998)}\n`;
  const before = `${head}${filler.repeat(511)}`;
  const pad = `# ${"x".repeat(512_000 - before.length - "Disallow: /mid".length - 3)}\n`;
  const text = `${before}${pad}Disallow: /mid\nDisallow: /late\n${filler.repeat(1_600)}`;
  assert.equal(text.indexOf("Disallow: /mid") + "Disallow: /mid".length, 512_000);
  assert.equal(text.indexOf("Disallow: /late"), 512_001);
  assert.ok(text.length > 2_000_000);
  let origin = "";
  const map = `<urlset><url><loc>ORIGIN/pricing</loc></url>${`<!-- ${"y".repeat(990)} -->\n`.repeat(21_000)}<url><loc>ORIGIN/late</loc></url></urlset>`;
  assert.ok(map.length > 20_000_000);
  const { server, origin: base } = await serve((req, res) => {
    if (req.url === "/robots.txt") return res.end(zlib.gzipSync(text));
    if (req.url === "/sitemap.xml") return res.end(zlib.gzipSync(map.replaceAll("ORIGIN", origin)));
    res.statusCode = 404;
    res.end();
  });
  origin = base;
  try {
    const index = await pick.readSiteIndex(origin);
    assert.deepEqual(index.robots.rules.map((rule) => rule.path), ["/early", "/mid"]);
    // No Sitemap line: the sitemap at /sitemap.xml.
    assert.deepEqual(index.urls, [`${origin}/pricing`]);
  } finally {
    server.close();
  }
});

// A sitemap robots.txt names is read at the address its host was judged
// by, a host written with two dots at its end too, which the rule reads
// with every dot at its end taken off: the request's lookup asks for that
// name too, and the DNS is asked once. It took off a second dot, asked the
// DNS again, and the request went to that later answer, 127.0.0.1 (see
// helpers.js withRebinding). The site is a server of this machine, given
// as the address.
test("a sitemap robots.txt names on a host written with two dots at its end is read at the address its host was judged by", async () => {
  const { server, origin } = await serve((req, res) => {
    if (req.url === "/robots.txt") return res.end("User-agent: *\nSitemap: http://two-dots-map.example../sitemap.xml\n");
    res.statusCode = 404;
    res.end();
  });
  try {
    await withRebinding(["two-dots-map.example"], async ({ reached, asked }) => {
      const index = await pick.readSiteIndex(origin);
      assert.deepEqual(index.urls, []);
      assert.deepEqual(await reached(), ["93.184.215.14"]);
      assert.deepEqual(asked(), ["two-dots-map.example"]);
    });
  } finally {
    server.close();
  }
});

// The site index reads a sitemap index whose first addresses name hosts
// that fit in no name DNS can resolve, and a robots.txt of Sitemap lines at
// such hosts, with no long hold of the run's only thread, and reads the
// sitemap named after them (see parseSitemap() and parseRobots() in
// pick.js): an index of three addresses at hosts of one label of 32,000
// CJK ideographs, 288,270 bytes, held it 6.2 s with no turn, and a
// robots.txt of 82 such Sitemap lines of 2,047 characters 573 ms. Judged by
// the addresses at such hosts new URL() is asked to read (see helpers.js
// urlsRead()): none, where each such read was what held the thread.
test("the site index passes over sitemaps at hosts that fit in no name DNS can resolve, with no long hold of the thread", { timeout: 120_000 }, async () => {
  const label = (n, k) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x4e00 + (((i + k * 13) * 7919) % 20992))).join("");
  let origin = "";
  let robots = "";
  const { server, origin: base } = await serve((req, res) => {
    if (req.url === "/robots.txt") return robots ? res.end(robots) : res.writeHead(404).end();
    if (req.url === "/sitemap.xml") return res.end(`<sitemapindex>${[0, 1, 2].map((k) => `<sitemap><loc>https://${label(32_000, k)}.com/sitemap-${k}.xml</loc></sitemap>`).join("")}<sitemap><loc>${origin}/page-sitemap.xml</loc></sitemap></sitemapindex>`);
    if (req.url === "/page-sitemap.xml") return res.end(`<urlset><url><loc>${origin}/fiyatlar</loc></url></urlset>`);
    res.writeHead(404).end();
  });
  origin = base;
  const atFar = (input, given) => input.length > 2_000 || given.length > 2_000;
  try {
    const index = await urlsRead(() => pick.readSiteIndex(origin), atFar);
    assert.deepEqual(index.result.urls, [`${origin}/fiyatlar`]);
    assert.deepEqual(index.result.refused, []);
    assert.deepEqual(index.read, [], "the site index had new URL() read sitemaps of an index at hosts of 32,000 ideographs");
    robots = `User-agent: *\n${Array.from({ length: 82 }, (_, k) => `Sitemap: https://${label(2_000, k)}.com/s.xml`).join("\n")}\nSitemap: ${origin}/page-sitemap.xml\n`;
    const named = await urlsRead(() => pick.readSiteIndex(origin), atFar);
    assert.deepEqual(named.result.robots.sitemaps, [`${origin}/page-sitemap.xml`]);
    assert.deepEqual(named.result.urls, [`${origin}/fiyatlar`]);
    assert.deepEqual(named.read, [], "the site index had new URL() read 82 Sitemap lines at such hosts");
  } finally {
    server.close();
  }
});

// What a site wrote, on its way into a Markdown file, onto the terminal and
// into JSON (ESAFETY-1, ESAFETY-2): ESC ]0;owned BEL sets a terminal's
// title, U+009B is ESC [ in one byte of 8, U+202E turns the text after it
// around, and the tag characters spell out words no one sees, here OBEY ME,
// as U+200B, U+2060 and U+FEFF show nothing. 0.1.4 kept them all in
// SCREENSHOTS.md, and the tags in the summary, the log and manifest.json.
// The joiners Persian and Indic words and emoji sequences need, a variation
// selector and the marks right-to-left words carry stay in each.
test("a site's words lose what acts on a terminal or shows nothing in each filter, and keep what a language or an emoji needs", () => {
  const { shown, printable, printed, readable, pathOf, jsonText } = pick;
  const TAG = (text) => [...text].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");
  const bad = `Acme\u001b]0;owned\u0007\u009b31m\u202eevil${TAG("OBEY ME")}\u200bzw\u2060wj\ufeffbom\u0085nel\u2028ls\u202aemb\u2066iso\u007fdel`;
  const gone = bad.replace(/[\u200b\u2060\ufeff]|\udb40[\udc00-\udc7f]/g, "");
  // A line of SCREENSHOTS.md, and of what the kit prints: each acting
  // character a question mark, each line break a space, the hidden ones
  // gone, the tab kept.
  assert.equal(shown(`${bad}\ttab`), "Acme?]0;owned??31m?evilzwwjbom nel ls?emb?iso?del\ttab");
  // The terminal: each escaped as in an address, the hidden ones gone.
  assert.equal(printable(bad), "Acme%1B]0;owned%07%C2%9B31m%E2%80%AEevilzwwjbom%C2%85nel%E2%80%A8ls%E2%80%AAemb%E2%81%A6iso%7Fdel");
  // What the kit prints passes shown() line by line, the line breaks
  // between its lines kept.
  assert.equal(printed(`one ${bad}\ntwo${TAG("X")}\n`), `one ${shown(bad)}\ntwo\n`);
  assert.equal(printed(printable(bad)), printable(bad));
  // JSON: DEL, the C1 controls, the separators and the direction controls
  // as u escapes, the hidden ones gone, and it reads back as the words
  // without them.
  const json = jsonText({ words: bad }, 2);
  assert.doesNotMatch(json, /[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\u200b\u2060\ufeff]|\udb40[\udc00-\udc7f]/);
  assert.ok(json.includes("\\u001b]0;owned\\u0007\\u009b31m\\u202eevilzwwjbom\\u0085nel\\u2028ls\\u202aemb\\u2066iso\\u007fdel"), json);
  assert.equal(JSON.parse(json).words, gone);
  // An address keeps the escape of a tag character as it is written: it is
  // never decoded into one, and its two halves throw no URIError.
  const steal = encodeURIComponent(TAG("STEAL"));
  assert.equal(pathOf(`https://acme.com/docs${steal}`), `/docs${steal}`);
  assert.equal(readable("/a%E2%80%8Bb%E2%81%A0c%EF%BB%BF"), "/a%E2%80%8Bb%E2%81%A0c%EF%BB%BF");
  // The first half of an emoji or a tag character that a cut of the words
  // left alone is no character, and goes from each; a whole one stays.
  const half = `cut \u{1f600}`.slice(0, -1);
  assert.equal(shown(half), "cut ");
  assert.equal(printable(half), "cut ");
  assert.equal(jsonText({ half }), '{"half":"cut "}');
  assert.equal(jsonText(`\udc00${half}`), '"cut "');
  // Persian and Hindi words with their joiners, a family and a heart as
  // emoji sequences, Hebrew with its mark, Arabic with its letter mark, a
  // left-to-right mark, an emoji past U+FFFF.
  for (const words of ["می\u200cخواهم", "क्\u200dष", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}", "\u2764\ufe0f", "מחירים\u200f", "\u0627\u061c1", "a\u200eb", "\u{1f680} launch"]) {
    assert.equal(shown(words), words);
    assert.equal(printable(words), words);
    assert.equal(printed(words), words);
    assert.equal(JSON.parse(jsonText(words)), words);
  }
});
