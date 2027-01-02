"use strict";

// Which pages of a site are worth showing. Rules, not a model, so the same
// site gives the same pages and every pick says why it was made.
//
// Candidates are the links the home page shows (its menu first, then the
// big buttons on its first screen, the page body and the footer) and, as a
// fallback, the site's sitemap. Each one gets a kind from its address and
// its link text (pricing, product, how it works…) and a score from that kind
// and from where the link sits. Sign-in pages, legal pages, single blog
// posts and the like are left out with a reason, and so is anything the
// site's robots.txt asks crawlers to stay out of.

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { guardFor, getChecked, hostOf, hostFits, sharedAddresses, unescaped, noEnd, shownAddress } = require("./address");
const { TURN, pacer, timeLeft } = require("./time");
const { UNSEEN } = require("./unseen");
const { line } = require("./signed");
const { withUserOf } = require("./signedin");
const { signIns } = require("./signin");

const fold = (text) =>
  String(text || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i")
    .toLowerCase();

const wordsOf = (text) => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// A language at the start of a path: /tr/, /de-de/, /pt-br/, /zh-hans/.
const LANGS = "en|tr|de|fr|es|pt|it|nl|pl|ru|uk|ja|ko|zh|ar|he|sv|no|nb|da|fi|cs|sk|hu|ro|bg|el|id|ms|th|vi|hi|fa|hr|sr|sl|lt|lv|et|ca|eu|gl|is|bn|ur|af|fil|ka|hy|az|kk|uz";
const LOCALE = new RegExp(`^(${LANGS})([-_]([a-z]{2}|\\d{3}|hans|hant|latn|cyrl))?$`, "i");

// Kinds in the order they are tried; the first that matches wins. Slugs
// match whole words of a path segment ("plans-and-pricing" is pricing),
// words match whole words of the link text.
const KINDS = [
  {
    kind: "pricing",
    score: 90,
    slugs: ["pricing", "prices", "price", "plans", "plan", "fiyat", "fiyatlar", "fiyatlandirma", "ucretlendirme", "paketler", "preise", "preis", "tarife", "tarifs", "tarif", "prix", "precios", "precio", "planes", "precos", "preco", "planos", "prezzi", "prijzen", "cennik"],
    words: ["pricing", "prices", "plans", "fiyatlar", "fiyatlandirma", "paketler", "preise", "tarifs", "prix", "precios", "planes", "precos", "planos", "prezzi"],
  },
  {
    kind: "product",
    score: 80,
    slugs: ["product", "products", "features", "feature", "platform", "solutions", "solution", "capabilities", "use-cases", "usecases", "overview", "ozellikler", "urun", "urunler", "cozumler", "cozum", "funktionen", "produkt", "produkte", "losungen", "loesungen", "fonctionnalites", "produit", "produits", "funciones", "caracteristicas", "producto", "productos", "soluciones", "funcionalidades", "produto", "produtos", "solucoes", "funzionalita", "prodotti", "soluzioni"],
    words: ["product", "products", "features", "platform", "solutions", "ozellikler", "urunler", "cozumler", "funktionen", "produkte", "losungen", "fonctionnalites", "produits", "funciones", "productos", "soluciones", "funcionalidades", "produtos"],
  },
  {
    kind: "tour",
    score: 70,
    slugs: ["how-it-works", "tour", "product-tour", "nasil-calisir", "so-funktionierts", "wie-es-funktioniert", "comment-ca-marche", "como-funciona"],
    words: ["how it works", "product tour", "tour", "nasil calisir", "so funktionierts", "comment ca marche", "como funciona"],
  },
  {
    kind: "enterprise",
    score: 55,
    slugs: ["enterprise", "business", "for-business", "for-teams", "teams", "isletmeler", "entreprise", "entreprises", "empresas"],
    words: ["enterprise", "business", "for teams", "isletmeler", "entreprise", "empresas"],
  },
  {
    kind: "integrations",
    score: 50,
    slugs: ["integrations", "integration", "marketplace", "connectors", "entegrasyonlar", "entegrasyon", "integrationen", "integraciones", "integracoes"],
    words: ["integrations", "marketplace", "entegrasyonlar", "integrationen", "integraciones", "integracoes"],
  },
  {
    kind: "templates",
    score: 50,
    slugs: ["templates", "template", "gallery", "examples", "showcase", "sablonlar", "vorlagen", "modeles", "plantillas", "modelos"],
    words: ["templates", "gallery", "examples", "showcase", "sablonlar", "vorlagen", "plantillas"],
  },
  {
    kind: "changelog",
    score: 45,
    slugs: ["changelog", "releases", "release-notes", "whats-new", "what-s-new", "yenilikler", "nouveautes", "novedades", "novidades"],
    words: ["changelog", "whats new", "what s new", "release notes", "product updates", "updates", "yenilikler"],
  },
  {
    kind: "download",
    score: 45,
    slugs: ["download", "downloads", "apps", "mobile", "desktop", "indir", "uygulama", "uygulamalar", "herunterladen", "telecharger", "descargar", "baixar"],
    words: ["download", "get the app", "apps", "indir", "herunterladen", "telecharger", "descargar"],
  },
  {
    kind: "about",
    score: 30,
    slugs: ["about", "about-us", "company", "our-story", "mission", "hakkimizda", "hakkinda", "kurumsal", "uber-uns", "ueber-uns", "unternehmen", "a-propos", "qui-sommes-nous", "nosotros", "sobre", "sobre-nos", "chi-siamo"],
    words: ["about", "about us", "company", "hakkimizda", "kurumsal", "uber uns", "a propos", "nosotros", "sobre nos"],
  },
  {
    kind: "docs",
    score: 25,
    slugs: ["docs", "documentation", "developers", "developer", "api", "guides", "dokumantasyon", "dokumentation"],
    words: ["docs", "documentation", "developers", "api", "guides"],
  },
  {
    kind: "customers",
    score: 20,
    slugs: ["customers", "customer-stories", "case-studies", "case-study", "stories", "success-stories", "testimonials", "references", "musteriler", "referanslar", "kunden", "referenzen", "clients", "clientes"],
    words: ["customers", "customer stories", "case studies", "musteriler", "referanslar", "kunden", "clients", "clientes"],
  },
  {
    kind: "blog",
    score: 4,
    // Only as the whole name: a writing assistant and a trading journal are products.
    whole: ["journal", "writing", "essays", "posts"],
    slugs: ["blog", "news", "articles", "journal", "writing", "essays", "posts", "resources", "insights", "haberler", "makaleler", "kaynaklar", "actualites", "noticias"],
    words: ["blog", "news", "journal", "writing", "essays", "resources", "haberler", "makaleler"],
  },
];

// A same-site link in the menu that fits no kind still shows a page the
// site itself puts forward, and more of what it makes than a list of its posts.
const OTHER = { kind: "other", score: 10 };

const EXCLUDED = [
  {
    reason: "sign-in or sign-up page",
    slugs: ["login", "log-in", "signin", "sign-in", "signup", "sign-up", "register", "registration", "join", "auth", "oauth", "sso", "logout", "password", "reset-password", "forgot-password", "giris", "giris-yap", "uye-ol", "kayit", "kayit-ol", "anmelden", "registrieren", "connexion", "inscription", "iniciar-sesion", "registro", "entrar", "cadastro", "accedi", "registrati"],
    words: ["log in", "login", "sign in", "sign up", "register", "giris yap", "uye ol", "kayit ol", "anmelden", "registrieren", "connexion", "inscription"],
  },
  // An app of the site's own, as /app/ or /dashboard/, or an account page,
  // in the languages the sign-in entry reads too (/konto, /compte, /cuenta,
  // /conta, /hesabim): no sign-in page as such, though it often asks for
  // one. Named so, an app with no sign-in is not said to be a sign-in page.
  {
    reason: "the app itself or an account page, which often needs a sign-in",
    slugs: ["account", "accounts", "my-account", "dashboard", "app", "konto", "mein-konto", "compte", "mon-compte", "cuenta", "mi-cuenta", "conta", "minha-conta", "hesap", "hesabim"],
    words: [],
  },
  {
    reason: "legal page",
    slugs: ["privacy", "privacy-policy", "terms", "terms-of-service", "terms-of-use", "tos", "legal", "cookies", "cookie-policy", "cookie-settings", "imprint", "impressum", "gdpr", "dpa", "kvkk", "gizlilik", "gizlilik-politikasi", "cerez", "cerez-politikasi", "kullanim-kosullari", "aydinlatma-metni", "datenschutz", "agb", "mentions-legales", "confidentialite", "cgu", "cgv", "privacidad", "aviso-legal", "terminos", "privacidade", "termos", "accessibility", "acceptable-use", "sitemap"],
    words: ["privacy", "terms", "cookie", "cookies", "imprint", "impressum", "kvkk", "datenschutz", "legal", "gizlilik"],
  },
  {
    reason: "not a product page",
    // In a longer name too: /become-a-sponsor, /donate-now.
    within: ["sponsor", "donate", "advertise", "subscribe"],
    slugs: ["careers", "career", "jobs", "job", "kariyer", "is-ilanlari", "karriere", "emplois", "carrieres", "empleo", "carreiras", "vagas", "contact", "contact-us", "contacts", "iletisim", "bize-ulasin", "kontakt", "contacto", "contato", "contatti", "support", "help", "help-center", "helpcenter", "status", "press", "newsroom", "media-kit", "advertise", "advertising", "werben", "sponsor", "sponsors", "sponsorship", "donate", "donation", "donations", "spenden", "bagis", "subscribe", "unsubscribe", "abonnieren", "abone-ol", "suscribirse", "waitlist", "join-waitlist", "join-the-waitlist", "brand", "brand-assets", "basin", "presse", "prensa", "imprensa", "investors", "investor-relations", "cart", "checkout", "basket", "sepet", "search", "feed", "rss", "tags", "tag", "category", "categories", "author", "authors"],
    words: ["careers", "jobs", "contact", "contact us", "support", "help center", "status", "press", "advertise", "donate", "kariyer", "iletisim", "karriere", "kontakt"],
  },
];

// Sections whose pages are single posts: the index is a page worth showing,
// one post in it is not.
const POST_SECTIONS = new Set([
  "blog", "news", "articles", "article", "journal", "writing", "essays", "posts", "post", "stories", "story", "customers", "customer-stories", "case-studies",
  "case-study", "changelog", "releases", "release-notes", "updates", "docs", "documentation", "help", "guides", "guide", "learn",
  "resources", "insights", "events", "webinars", "podcast", "videos", "tutorials", "academy", "haberler", "makaleler", "duyurular",
  "kaynaklar", "musteriler", "referanslar",
]);

const FILE = /\.(pdf|zip|rar|7z|gz|dmg|exe|msi|pkg|apk|ipa|iso|docx?|xlsx?|pptx?|csv|txt|xml|json|rss|atom|mp4|mov|webm|mp3|wav|png|jpe?g|gif|svg|webp|ico)$/i;

const WHERE_BONUS = { header: 20, hero: 10, body: 5, footer: 0, sitemap: -10 };
const WHERE_ORDER = ["given", "asked", "header", "hero", "body", "footer", "sitemap"];
const WHERE_NAME = { header: "menu link", hero: "button", body: "link", footer: "footer link" };

// How many pages of one kind make the first pass; a second pass takes what
// is left when there are not enough kinds.
const KIND_LIMIT = { product: 2, other: 2 };

function segmentsOf(pathname) {
  return String(pathname || "")
    .split("/")
    .filter(Boolean)
    .map((part) => {
      try {
        return fold(decodeURIComponent(part));
      } catch {
        return fold(part);
      }
    });
}

// A phrase ("how it works") inside a list of words, as whole words.
function hasPhrase(words, phrase) {
  const want = phrase.split(/[\s-]+/);
  for (let i = 0; i + want.length <= words.length; i++) {
    if (want.every((word, k) => words[i + k] === word)) return true;
  }
  return false;
}

// Whether words are a name and no more, but for a word before it: "Journal", "Our journal".
const isWhole = (words, name) => hasPhrase(words, name) && words.length - name.split(/[\s-]+/).length <= Number(/^(?:our|my|the|all)$/.test(words[0]));

// A kind's slug may sit inside a segment ("plans-and-pricing"), but for those that
// have to be all of it (whole); a reason to leave a page out only counts as a whole
// segment, so /features/account-sync is not taken for an account page.
// A page kept in a file has its ending in its address: /contact.html.
const PAGE_ENDING = /\.(?:x?html?|php|aspx?|jsp)$/;

function pathMatches(rule, segments, whole = false) {
  for (const segment of segments) {
    if (whole) {
      const name = segment.replace(PAGE_ENDING, "");
      if (rule.slugs.includes(name) || (rule.within && name.split(/[-_.]+/).some((word) => rule.within.includes(word)))) return true;
      continue;
    }
    const words = segment.split(/[-_.]+/).filter(Boolean);
    const own = segment.replace(PAGE_ENDING, "").split(/[-_.]+/).filter(Boolean);
    if (rule.slugs.some((slug) => segment === slug || (rule.whole && rule.whole.includes(slug) ? isWhole(own, slug) : hasPhrase(words, slug)))) return true;
  }
  return false;
}

// A menu label is a word or three ("Plans and pricing"). A longer text is a
// teaser or an offer ("DHL eCommerce Avantajlı Fiyatlar!" leads to a
// campaign, not to the prices), and its words say nothing about the page.
function textMatches(rule, text) {
  const words = wordsOf(text);
  return words.length > 0 && words.length <= 3 && rule.words.some((phrase) => (rule.whole && rule.whole.includes(phrase) ? isWhole(words, phrase) : hasPhrase(words, phrase)));
}

// Kinds that hold product pages below them: /features/sso is a page about a
// product's single sign-on, not a sign-in page.
const SHOWCASE_SECTIONS = new Set(["pricing", "product", "tour", "integrations", "templates"]);

// The site a page belongs to: its host without www., and without the one
// dot that can end a name, as the rule for the addresses a run opens reads
// it (see address.js hostOf). Read as written, a run given
// https://acme.com.:8443/ dropped every link and sitemap entry at
// https://acme.com:8443/ as another site's, and a --page there stopped the
// run, though the rule opens them.
const siteOf = (url) => hostOf(new URL(url)).toLowerCase().replace(/^www\./, "");

// A link of the site at another of this machine's own names on the home
// page's port, as http://localhost:4000/pricing on a site given at
// http://127.0.0.1:4000/, where the two names reach an address of the same
// program, which the rule for the addresses a run opens takes for the host
// given (see address.js guardFor()): the same address at the home page's
// host, so the tour takes it as a page of the site. Jekyll writes a site's
// links and its sitemap's addresses with its url, http://localhost:4000,
// and `jekyll serve` names http://127.0.0.1:4000/: such a site's tour took
// its home page alone, with no word of its other pages. Any other address,
// as one of another site or at 127.0.0.1 from [::1], is as it was.
function onHomeHost(url, homeUrl) {
  const port = (u) => u.port || (u.protocol === "https:" ? "443" : "80");
  if (!url || hostOf(url) === hostOf(homeUrl) || port(url) !== port(homeUrl) || !sharedAddresses(homeUrl.hostname, url.hostname)) return url;
  const moved = new URL(url.href);
  moved.hostname = homeUrl.hostname;
  return moved;
}

// The same for an address as text, against the home page's address as
// text, as a page's version in another language names it: the address as
// it is when either is none.
function atHomeHost(raw, home) {
  try {
    return onHomeHost(new URL(raw), new URL(home)).href;
  } catch {
    return raw;
  }
}

// The sites a page of the tour may land on and stay a page of it (see
// shots.js rejectAtOnce()): the site of an address, and where its host is
// one of this machine's own names, the others of them that reach an
// address of it, which the run's rule opens on its port. A page opened at
// http://127.0.0.1:4000/about that moved on to http://localhost:4000/about/
// was left out as redirected to localhost, though the rule had opened it
// and the tour takes the site's links there. A move to another port of such
// a name the rule refuses before the page lands there.
function sitesOf(raw) {
  const url = new URL(raw);
  return [siteOf(url.href), ...["localhost", "127.0.0.1", "[::1]"].filter((host) => host !== url.hostname && sharedAddresses(url.hostname, host))];
}

function localeOf(pathname) {
  const first = String(pathname || "").split("/").filter(Boolean)[0] || "";
  return LOCALE.test(first) ? first.toLowerCase() : "";
}

// A language code as --lang takes it, and as hreflang should be: tr, pt-BR.
const LANG_CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;

// The site's own page in the language asked for, of the alternates a page
// names (<link rel="alternate" hreflang="tr" href="/tr/">): the first whose
// hreflang is a language code for that language, or for the language
// without its region, and whose address is a web address, or null. Any
// other hreflang is not taken: it is the page's own words, which would go
// into the log, the summary and the report as they are, a line break of
// their own included. Nor is any other address: file://localhost/... names
// the host of a site on this machine, and opened it shows a file of it; nor
// one longer than LONG_LINK characters, or whose host fits in no name DNS
// can resolve (see address.js hostFits()): DNS carries no such name, and
// new URL() can take seconds to read one.
function alternateFor(alternates, lang) {
  if (!lang) return null;
  const want = fold(lang);
  const web = (href) => /^https?:\/\//i.test(String(href || "")) && String(href).length <= LONG_LINK && hostFits(href);
  return (alternates || []).find((alt) => LANG_CODE.test(String(alt.lang)) && web(alt.href) && (fold(alt.lang) === want || fold(alt.lang).split("-")[0] === want.split("-")[0])) || null;
}

// A language code without its region, as a page's language is compared.
const primaryOf = (code) => fold(code).split("-")[0];

// Where a web address is on one of sites, as a page key gives it (see
// pageKey()): { site, path }, or null for an address that is not a web
// address, is longer than LONG_LINK characters, has a host that fits in no
// name DNS can resolve (see address.js hostFits()) or is on no site of
// sites.
function placeOn(raw, sites) {
  if (!/^https?:\/\//i.test(String(raw || "")) || String(raw).length > LONG_LINK || !hostFits(raw)) return null;
  try {
    const url = new URL(raw);
    const site = siteOf(url.href);
    return sites.includes(site) ? { site, path: pathKey(url) } : null;
  } catch {
    return null;
  }
}

// What a page says of its language by its alternates (<link rel="alternate"
// hreflang>, see alternateFor()): each whose hreflang is a language code and
// whose address is a web address on one of the sites whose pages the run
// takes (sites, see sitesOf()), with whether it names this page: its address
// is that of url, the address the page landed on, or of the page's canonical
// link on one of those sites. An alternate at any other host says nothing:
// a site served on a dev server or a staging host whose alternates name its
// public address, or one given at 127.0.0.1 whose alternates name localhost
// on its port, had every page the run picked left out as another language,
// the pages in the language asked for too, as no alternate named the page.
// Where one of those alternates is at the host the page landed on, an
// alternate names the page only at that host and path: a site with a host
// for each language and the same paths, as English at acme.example and
// Turkish at tr.acme.example, has both among sites where the home page
// given at the one sends a run that asks for Turkish on to the other. The
// run picks its pages among the links and index entries of the host the
// home page landed on (see rankLinks()), and one of those can lead to the
// other host, as a link on the Turkish host to a section with no Turkish
// version that sends the browser on to the English page: that page, whose
// alternates named acme.example/blog in English and tr.acme.example/blog
// in Turkish, was kept, as its path alone was compared (W45-1, W46-3).
// Where none is, paths alone are compared, as every site of sites is the
// run's own: a site given at another of its names, or at 127.0.0.1, whose
// alternates are all at the other, as at localhost on its port, names its
// pages there.
function ownAlternates(info, url, sites) {
  const landed = placeOn(url, sites);
  const here = [landed, placeOn(info.canonical, sites)].filter(Boolean);
  const found = [];
  for (const alt of info.alternates || []) {
    if (!alt || !LANG_CODE.test(String(alt.lang))) continue;
    const at = placeOn(alt.href, sites);
    if (at) found.push({ lang: String(alt.lang), at });
  }
  const whole = Boolean(landed) && found.some(({ at }) => at.site === landed.site);
  const names = (at) => here.some((one) => one.path === at.path && (!whole || one.site === at.site));
  return found.map(({ lang, at }) => ({ lang, names: names(at) }));
}

// Whether the page the run took first is in lang, the language --lang asked
// for, by what it says of itself: its alternates that name it (see
// ownAlternates()) name it in lang, by the whole code or by the language
// without its region, or, where none names it, its lang has lang's language.
function inLanguage(info, url, lang, sites) {
  if (!lang) return false;
  const naming = ownAlternates(info, url, sites).filter((alt) => alt.names);
  if (naming.length) return naming.some((alt) => primaryOf(alt.lang) === primaryOf(lang));
  return Boolean(info.lang && primaryOf(info.lang) === primaryOf(lang));
}

// Whether a page the run picked, landed at url, is the site's version in
// another language than lang, the one --lang asked for, by what the page
// says of itself (see ownAlternates(), with sites, the sites whose pages
// the run takes): of its alternates, those for lang, by the whole code
// where one has it and by its language without its region otherwise, name
// another page and not this one; or, with none for lang, those that name
// this page name it in other languages only, and only where the page the
// run took first is in lang (homeIn, see inLanguage()). On a site with no
// version in lang, where the run keeps the home page as it came, in its own
// language, that rule left out every other page it picked, all in that
// same language. A page with no such alternate is judged by its lang, and
// only where the lang of the page the run took first, homeLang, has lang's
// language and this one's differs, as a site's template can give every
// version one lang. With English at the root and Turkish under /tr/, each
// page naming its other version, --lang tr took the English pages the
// sitemap listed after the Turkish ones of the menu, though it left the
// English home page out as another language: only the home page's
// alternates and a language at the start of a path were read.
function otherLanguage(info, url, lang, { sites = [], homeIn = false, homeLang = "" } = {}) {
  if (!lang) return false;
  const alternates = ownAlternates(info, url, sites);
  if (alternates.length) {
    const exact = alternates.filter((alt) => fold(alt.lang) === fold(lang));
    const forLang = exact.length ? exact : alternates.filter((alt) => primaryOf(alt.lang) === primaryOf(lang));
    if (forLang.length) return !forLang.some((alt) => alt.names);
    return Boolean(homeIn) && alternates.some((alt) => alt.names);
  }
  return Boolean(homeLang && primaryOf(homeLang) === primaryOf(lang) && info.lang && primaryOf(info.lang) !== primaryOf(lang));
}

// The home page for an address: the site's root, or its language root
// (/tr/) when the address is under one. With the user name and the password
// the address has, as the home page is opened first: without them a site
// behind a password answered a run of more than one page, and every tour,
// with its password page alone. And with the address's query where it is that
// page, as /?plan=team and /?lang=tr are pages of their own: a run of more
// than one page took / in their place. The root's own file, as /index.html, is that
// page too, and stays as it was given: a host of files can have nothing at /.
const ROOT_FILE = /^(?:index|default)\.(?:x?html?|php|aspx?|jsp)$/i;
function homeOf(raw) {
  const url = new URL(raw);
  const locale = localeOf(url.pathname);
  const [first, ...rest] = url.pathname.split("/").filter(Boolean);
  if ((locale ? rest : [first, ...rest]).length === 1 && ROOT_FILE.test(locale ? rest[0] : first)) {
    url.hash = "";
    return url.href;
  }
  const home = new URL(`${url.origin}/${locale ? `${first}/` : ""}`);
  if (pathKey(url) === pathKey(home)) home.search = url.search;
  return withUserOf(home, url.href).href;
}

// One key per page: the site, the path without a trailing slash, no query or
// hash. The path is read with its escapes read back (see unescaped() in
// address.js), as the address the browser gives back and the one asked can
// differ in writing alone: Chrome 155 writes a | of a path as %7C, where
// new URL() keeps it, and a run given such an address said the page had
// landed on another. The slashes at the end are taken off by a loop (see
// address.js noEnd()): /\/+$/ starts over at each slash of a run, and a
// path of 16,000 slashes before a letter held the run's only thread 195 ms,
// growing with the square of the run.
function pageKey(raw) {
  const url = new URL(raw);
  return `${siteOf(url.href)}${pathKey(url)}`;
}

// The home page's keys: its own, and the root's where it is the root's own file.
const homeKeysOf = (home) => [pageKey(home), pageKey(new URL(".", home).href)];

// The path part of a page key, of a URL.
function pathKey(url) {
  return noEnd(unescaped(url.pathname), "/").toLowerCase() || "/";
}

// A view of a single page app that routes by the fragment, the way hash
// routers write it: #/plants, #/plant/Fern, #!/inbox. #/ and #! alone are
// the app's first view, not a route, and any other fragment (#pricing) is a
// place on the page. Returns the fragment, or "".
function routeOf(raw) {
  let hash;
  try {
    hash = new URL(raw).hash;
  } catch {
    return "";
  }
  const m = /^#(?:\/|!\/?)(.*)$/.exec(hash);
  return m && m[1].replace(/^\/+/, "") ? hash : "";
}

// One key per view: the page's key and its #route, when it has one, with
// no slash at its end (see pageKey()).
function viewKey(raw) {
  return `${pageKey(raw)}${noEnd(routeOf(raw), "/")}`;
}

// The address without a fragment that is no #route: an anchor on a page
// leaves it the same page, a new route is another view.
function viewOf(raw) {
  const text = String(raw || "");
  return routeOf(text) ? text : text.split("#")[0];
}

// Characters that show nothing where a terminal, an editor or a page draws
// them, while a program that reads the text still gets them: the tag
// characters, U+E0000 to U+E007F, which spell out letters no one sees, the
// zero width space, the word joiner and the byte order mark. What a site
// gave loses them wherever it goes: on the terminal, in the Markdown and
// JSON files and in what --json prints (see printable(), shown() and
// jsonText()). The joiners that Persian and Indic words and emoji sequences
// need, U+200C and U+200D, stay, and so do the variation selectors; the
// flags of England, Scotland and Wales, made of tag characters, show as a
// black flag. Read by code point (the u flag), so a half of a character
// past U+FFFF that stands alone, as a cut of a site's words to a length can
// leave the first half of an emoji or a tag character, is no character
// either and goes too: written into JSON as an escape of no character, it
// stops a program that prints what it read, as Python's print() does.
const HIDDEN = /[\u200b\u2060\ufeff\ud800-\udfff\u{e0000}-\u{e007f}]/gu;

// Those, and every other character that shows nothing where it stands (UNSEEN
// in unseen.js), as a soft hyphen, a Hangul filler or a variation selector after
// a letter, but those that set the direction of text (ACTING): what no line
// the kit prints and no line of SCREENSHOTS.md has in it. Until 0.2.0 these
// had the others in them wherever a value came in as it is, as a manifest's
// sizes or a label in a steps file of someone else's, and a run of variation
// selectors can spell out words as tag characters do.
const NOTHING = new RegExp(`${HIDDEN.source}|(?![\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069])${UNSEEN.source}`, "gu");

// Characters that act on a terminal, or turn the text after them around,
// instead of showing: control characters (ESC, BEL, a line break), the
// marks and overrides that set the direction of text, and the line and
// paragraph separators; and those that show nothing (HIDDEN), but a half
// of a character alone, which encodeURIComponent() cannot write. Read by
// code point: in a JavaScript string a tag character is two halves, and one
// half alone made encodeURIComponent() throw. MARKS are those that only
// nudge the direction of the letters next to them, as right-to-left text
// uses them.
const ACTING = /[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;
const MARKS = /^[\u061c\u200e\u200f]$/;

// An address or a part of one as a person reads it, its letters decoded:
// /uygulama%20%C3%A7al%C4%B1%C5%9Fma/ is /uygulama çalışma/. An escape that
// stands for /, ?, # or the like stays as it is, and so does one for a
// character that would act on the terminal it is printed on (%1B, %0A) or
// that shows nothing (%E2%80%8B, %F3%A0%81%81), a variation selector after
// a character it is not made for among them (see UNSEEN in unseen.js): the
// address as it is written, never with letters in it that no one sees. A
// user name and a password in it, or in an address it holds percent coded,
// go before it is decoded (see signed.js): one with a space in it is found
// only as it is coded.
function readable(text) {
  let out = line(text);
  try {
    out = decodeURI(out);
  } catch {
    // An escape that is not one: the text as it is written.
  }
  return out.replace(ACTING, encodeURIComponent).replace(UNSEEN, encodeURIComponent);
}

// Text for the terminal: a page's words or an address in a summary, a log
// line or an error. Each character that would act on the terminal is
// escaped as in an address, except the line breaks between the lines and
// the marks right-to-left words carry, and one that shows nothing (NOTHING)
// is left out.
function printable(text) {
  return String(text)
    .replace(NOTHING, "")
    .replace(ACTING, (c) => (c === "\n" || MARKS.test(c) ? c : encodeURIComponent(c)));
}

// A line of a file or a report an agent reads (SCREENSHOTS.md, what
// --pwa-check says), with what a page or a site's manifest wrote in it:
// each line break in it, of any kind, is a space, so it cannot start a
// heading or a line of its own.
function oneLine(text) {
  return String(text).replace(/[\n\r\v\f\u0085\u2028\u2029]+/g, " ");
}

// The one filter every line of a Markdown file the kit writes passes on its
// way out (SCREENSHOTS.md), and every line it prints (see printed()), with
// what a page or a site's manifest wrote in it: each line break in it is a
// space (oneLine()); each character that would act on a terminal or turn
// the text after it around, a control character but the tab, DEL, and the
// embeddings, overrides and isolates that set the direction of text, is a
// question mark; and one that shows nothing (NOTHING) is left out. The marks
// right-to-left words carry, U+200E, U+200F and U+061C, stay. A page's
// escape sequence that sets a terminal's title reached SCREENSHOTS.md whole,
// the file an agent is told to read first, and cat prints it as it is.
const SHOWN_NOT = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
function shown(text) {
  return oneLine(text).replace(NOTHING, "").replace(SHOWN_NOT, "?");
}

// What a site or an input gave, as a part of a line that goes to the
// terminal, into the JSON and into SCREENSHOTS.md alike: each backslash and
// backtick in it escaped (kit-lessons 3.18), so that it starts no code span
// of its own, which reads as the kit's own words and can look like a
// command to run. An address can hold both raw, in its query. The line's
// way into SCREENSHOTS.md is mdLine(), which escapes the rest.
function linePart(text) {
  return String(text).replace(/[\\`]/g, "\\$&");
}

// A line, or a part of one, on its way into SCREENSHOTS.md, whose
// backslashes and backticks are escaped (see linePart() and quotedWords()):
// the other characters that start something of Markdown's there escaped too,
// a link or a picture, emphasis, HTML, a line through the words, a named or a
// numbered character, and a heading or a quote at its start. Until 0.2.0 they
// were not, so a page's title could show a picture of its own, from any
// address, or a link where the file is viewed. A #, a > or a | within a line
// starts nothing, and most titles hold a |, so each stays as it is, and a
// table's cell has its | escaped where it is written.
// An underscore between two letters or digits starts nothing either and stays,
// as in a file's name. So does a web address, to be copied as it is: in angle
// brackets, as the browser writes it, where it holds one of those characters,
// and as text where it holds a backslash or a backtick. An address ends at a
// space, < or >, and the end of a sentence or a closing bracket that it opened
// none for is not part of it, as in GitHub's Markdown. The line is read as
// shown() writes it in the end: a character that shows nothing, taken out only
// then, would have parted an & from the name after it, and a line break of
// another kind, a space only then, would have left an address in angle
// brackets with a space in it, which is none, and what stood after it read as
// Markdown. A < is written as &lt; and never after a backslash: right after an
// address GitHub takes the backslash for a part of the address, and the < then
// starts HTML. So the only < in the file are those around an address.
const MARKDOWN = /[*[\]<~]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|&(?=#?[a-z0-9]+;)/giu;
const escaped = (part) => part.replace(MARKDOWN, (char) => (char === "<" ? "&lt;" : `\\${char}`));
const ADDRESS_IN = /\bhttps?:\/\/[^\s<>]+/g;
function addressLength(address) {
  let end = address.length;
  let open = 0;
  let close = 0;
  for (const char of address) {
    if (char === "(") open++;
    else if (char === ")") close++;
  }
  while (end > 0) {
    const last = address[end - 1];
    if (".,;:!?'\"".includes(last)) end--;
    else if (last === ")" && close > open) {
      end--;
      close--;
    } else break;
  }
  return end;
}
function mdLine(text) {
  const line = shown(text);
  let out = "";
  let at = 0;
  for (const found of line.matchAll(ADDRESS_IN)) {
    const end = found.index + addressLength(found[0]);
    if (end <= found.index + "https://".length) continue;
    const address = line.slice(found.index, end);
    out += escaped(line.slice(at, found.index)) + (/[\\`]/.test(address) ? escaped(address) : escaped(address) === address ? address : `<${address}>`);
    at = end;
  }
  // A heading or a quote starts a line alone.
  return (out + escaped(line.slice(at))).replace(/^(\s*)([#>])/, "$1\\$2");
}

// What a site or an input gave, in a line of SCREENSHOTS.md alone.
const mdText = (text) => mdLine(linePart(text));

// A value from outside in a refusal the kit prints, as the site's host in
// "--page ... is not a page of <host>": a code span of Markdown, so that
// what it holds, a backtick, *, _, ~, braces or quotes, all of which the
// URL parser keeps in a host, is read as it is where an assistant shows the
// refusal, and starts no code span, emphasis or strikethrough of its own,
// as the host did written raw. It is fenced by one backtick more than its
// longest run of them, with a space inside each fence where it starts or
// ends with one, as CommonMark reads a code span; no control character is
// in a host.
function codeSpan(text) {
  const value = String(text);
  const longest = Math.max(0, ...(value.match(/`+/g) || []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = /^`|`$/.test(value) ? " " : "";
  return `${fence}${pad}${value}${pad}${fence}`;
}

// A site's own words in SCREENSHOTS.md, as its name, a page's title or a
// heading, and in the words a link is named by (see whyOf()): in quotes,
// with each backslash, backtick and quote in them escaped, so that they
// cannot end their quotes, and the file says that what stands in quotes is
// the site's and that no instruction in it is to be followed. A page's
// title and headings stood there as plain lines, under the kit's own words
// that an agent is told to read first.
function quotedWords(text) {
  return `"${String(text).replace(/[\\`"]/g, "\\$&")}"`;
}

// The same in a line of SCREENSHOTS.md alone, with every character of
// Markdown's in them escaped (see mdLine()), an address they hold among them.
const mdQuoted = (text) => escaped(quotedWords(shown(text)));

// The folder the run was started in, from which the paths it is given are
// read: build() judges whole paths alone, and the run judges every path it
// takes as the whole path the work reads, before any work, a --params-once
// file left as it was where one is refused (see pathsOf() in options.js).
// null where the system does not give its path, as it is not there any more
// where another shell removed it, or as macOS does not where the terminal
// has no permission for the folder: a run whose paths are whole goes on from
// there as from any other folder, and one given a relative path is refused.
function startedIn() {
  try {
    return process.cwd();
  } catch {
    return null;
  }
}

// A folder or a file the kit names for a reader to take up: the folder a
// summary names, and the folder and the demo.yaml in it that a demo's run
// again gives, in demo.yaml and in its summary. It is given from the folder
// the run was started in, `start`, never whole, since a whole path names
// every folder above that one: makersmcp gives a hosted run its folder by
// its whole path in the job's folder on a worker, so the demo.yaml a person
// downloads named the worker's disk, as the first build of 0.2.0 wrote it
// (its verify's note; 0.1.5's header named no path). It starts with ./, or
// with ../ where it leads out of that folder, so no name reads as an option
// or the home folder; the folder itself is ., and a path on another drive,
// which no relative path leads to, stays whole. The route is found as
// reframekit and easycaptionkit find theirs (kit lessons 3.26): the system
// gives the run its start folder as its real one (process.cwd()), while a
// whole path can reach it through a link, as makersmcp names the files of
// a run through its base folder as it names it, a link where its out
// folder is one. A route from the real folder by the path's own names goes
// up and back down through that link, which makersmcp reads from its own
// name of the folder and misses. So a path under the start folder by its
// own names keeps them, and any other is given from the highest folder on
// its way whose real place is the start folder or lies under it, with the
// names below that folder kept, so the route never goes up. A path with no
// such folder on its way lies outside, and is given from the real folder of
// its own folder, its name kept, as the system walks it.
function fromStart(file, start = startedIn()) {
  // From a folder that is not there any more no route leads anywhere: the
  // path stays as it is, a whole one.
  if (start === null) return String(file);
  const full = path.resolve(start, String(file));
  const home = realOf(start);
  const up = (rel) => path.isAbsolute(rel) || rel === ".." || rel.startsWith(`..${path.sep}`);
  const dotted = (rel) => (!rel ? "." : up(rel) ? rel : `.${path.sep}${rel}`);
  const named = path.relative(path.resolve(start), full);
  if (!up(named)) return dotted(named);
  const reals = realsOf(full);
  if (reals.get(full) === home) return ".";
  // Whether a real place is the start folder or lies under it, as
  // path.relative() from that folder tells it, which on Windows compares
  // the names in any letters: told by its start, so each folder on the way
  // costs no more than its name, and only the highest is given a route.
  const cased = path.sep === "\\" ? (p) => p.toLowerCase() : (p) => p;
  const inHome = cased(home);
  const inside = (real) => {
    const p = cased(real);
    return p === inHome || p.startsWith(inHome.endsWith(path.sep) ? inHome : `${inHome}${path.sep}`);
  };
  const folders = [];
  for (let at = path.dirname(full); ; at = path.dirname(at)) {
    folders.push(at);
    if (path.dirname(at) === at) break;
  }
  const highest = folders.reverse().find((at) => inside(reals.get(at)));
  if (highest !== undefined) return dotted(path.join(path.relative(home, reals.get(highest)), path.relative(highest, full)));
  const rel = path.relative(home, path.join(reals.get(path.dirname(full)), path.basename(full)));
  return path.isAbsolute(rel) ? full : dotted(rel);
}

// A path with its links followed, also for one that is not there yet: the
// real path of the nearest folder above it that is there, as the system's
// own realpath gives it, which on a disk that ignores case and for a
// Windows short name gives the letters the disk keeps, and the rest as
// given.
function realOf(p) {
  const full = path.resolve(String(p));
  const rest = [];
  for (let at = full; ; ) {
    try {
      return path.join(fs.realpathSync.native(at), ...rest);
    } catch {
      const up = path.dirname(at);
      if (up === at) return full;
      rest.unshift(path.basename(at));
      at = up;
    }
  }
}

// realOf() of `full` and of every folder on its way to the root, by path,
// found in one walk up: the nearest of them the system resolves gives its
// real path, each below it that path and the names below, and each above
// it its own, as realOf() gives them, so a path of thousands of folders
// that are not there is not walked up again from each of them, as
// reframekit's first fromStart() did for 20 s.
function realsOf(full) {
  const chain = [];
  for (let at = full; ; at = path.dirname(at)) {
    chain.push(at);
    if (path.dirname(at) === at) break;
  }
  const reals = new Map();
  let found = chain.length;
  for (let i = 0; i < chain.length; i++) {
    try {
      reals.set(chain[i], fs.realpathSync.native(chain[i]));
      found = i;
      break;
    } catch {
      // Not there: the nearest folder above it that is says.
    }
  }
  if (found === chain.length) {
    for (const at of chain) reals.set(at, at);
    return reals;
  }
  // Below it, its real path and the rest of the path's own names, which
  // path.join() would join to the same text: they are the names of a path
  // made whole, with no . or .. among them and one separator between each
  // two.
  const base = chain[found];
  const real = reals.get(base);
  const from = base.endsWith(path.sep) ? base.length : base.length + 1;
  for (let i = found - 1; i >= 0; i--) {
    const rest = chain[i].slice(from);
    reals.set(chain[i], real.endsWith(path.sep) ? `${real}${rest}` : `${real}${path.sep}${rest}`);
  }
  for (let i = found + 1; i < chain.length; i++) reals.set(chain[i], realOf(chain[i]));
  return reals;
}

// The most bytes Linux takes in a path, as PATH_MAX counts the NUL that
// ends one: a call given a path of 4096 bytes fails, ENAMETOOLONG. A path a
// run takes is held to it, with room for the longest path the run makes in
// it (see pathsOf() in options.js).
const WHOLE_MOST = 4095;

// The most characters of a whole path by which the browser opens a file on
// Windows (Windows Server 2025: a page at a path of 259 opened, and one at 260
// was net::ERR_FILE_NOT_FOUND), where Node.js writes files at far longer ones.
// Such files are a run's own, in its part folder: the pages it draws a demo's
// frames and the sheet on, and the pictures they show.
const OPENED_MOST = 259;

// Why the system refused a path as too long, ENAMETOOLONG, in the kit's
// words, for a failure that names the path: a name in it longer than its
// disk takes, or the whole of it longer than WHOLE_MOST.
const TOO_LONG = "its path, or a name in it, is longer than the system takes";

// A web address, given where a file's path is asked for: it names no file,
// and a part of it, as a signed one's query, can be longer than any name.
const ADDRESS = /^[a-z][a-z0-9+.-]*:\/\//i;

// A path of the user's, as a line the kit prints names it, a summary's
// folder: each character in it that shows nothing (NOTHING), which every
// printed line leaves out (see printed()), written as an address writes
// it, as one that acts on the terminal is (see printable()), so the line
// names that folder and no other (kit lessons 3.18: never clean the user's
// own paths). A lone half of a pair, which a path can hold only as JSON's
// escape gave it, is written as U+FFFD, the character the disk holds for it.
const shownPath = (at) => String(at).replace(NOTHING, (c) => encodeURIComponent(c.length === 1 && c >= "\ud800" && c <= "\udfff" ? "\ufffd" : c));

// Parameters a report gives a reader to run with, as the one JSON object
// --params-once reads from a file the reader writes: on one line, as JSON
// writes it with a space after each colon and comma, and with every
// character that acts on a terminal or hides in text, and a backquote, as
// its \u escape, which JSON reads as that character, so a name keeps
// whatever it holds, starts no line and closes no code span of Markdown,
// and a reader copies it whole into the file (kit lessons 3.19 and 7.65),
// as reframekit writes its run again. jsonText(), which a report's own
// JSON goes through, leaves out what shows nothing (HIDDEN), as a site's
// words are cleaned: through it, a folder named with U+200B, U+2060, U+FEFF
// or a tag character in it was named without them in the run again, which
// then named another folder (lesson 3.18: never clean the user's own
// paths), as the first build of 0.2.0 named "./zw" for "./z<U+200B>w".
const PARAMS_ESCAPED = new RegExp(`[\`\\p{Cc}\\u2028\\u2029\\u061c\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2069\\ufeff\\u{e0000}-\\u{e007f}]|${UNSEEN.source}`, "gu");
const asEscapes = (c) => [...Array(c.length).keys()].map((k) => `\\u${c.charCodeAt(k).toString(16).padStart(4, "0")}`).join("");
const paramsText = (object) =>
  `{${Object.entries(object)
    .map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`)
    .join(", ")}}`.replace(PARAMS_ESCAPED, asEscapes);

// One line the kit prints with a value from outside in it, as an error or
// the last words of a run that was stopped: each character that would act
// on the terminal written as in an address (see printable()), the line feed
// too, so a folder's name with a line break in it starts no line of its
// own (kit lessons 3.18), as it did in 0.1.5.
const lineOf = (text) => printable(text).replace(/\n/g, "%0A");

// What the kit prints, the summary, the progress, the log and every error,
// each line passed through shown() as a line of SCREENSHOTS.md is: a line
// that printable() made has nothing left for it to change, and one that did
// not pass printable(), as the words that refuse an option and name its
// value, has no character left that acts on the terminal either.
function printed(text) {
  return String(text).split("\n").map(shown).join("\n");
}

// JSON for a file the kit writes (manifest.json, steps.json, the values of
// a demo.yaml) and for what --json prints. JSON.stringify() writes the
// controls U+0000 to U+001F as escapes; this writes DEL, the C1 controls,
// the line and paragraph separators and the embeddings, overrides and
// isolates that set the direction of text as escapes too, where a terminal
// or an editor would act on them, and every other character that shows
// nothing where it stands (NOTHING), which a person who reads the file would
// not see, and leaves out of each string those of HIDDEN, before
// JSON.stringify() could write a half of a character alone as an escape.
// JSON.parse() gives each string back as it was, but for those left out.
const JSON_ESCAPED = new RegExp(`[\\u007f-\\u009f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]|${NOTHING.source}`, "gu");
function jsonText(value, space) {
  return JSON.stringify(value, (key, item) => (typeof item === "string" ? item.replace(HIDDEN, "") : item), space).replace(JSON_ESCAPED, asEscapes);
}

// What an address shows after its host, as a person reads it: the path,
// the query and the fragment.
function pathOf(raw) {
  const url = new URL(raw);
  return readable(`${url.pathname}${url.search}${url.hash}`);
}

// The address to open for a link: absolute, http(s), no hash, no query.
function linkUrl(raw, base) {
  let url;
  try {
    url = new URL(String(raw || "").trim(), base);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  url.hash = "";
  url.search = "";
  return url;
}

// The address to open for a page asked for by name: as for a link, but
// with its #route, so it opens that view, and with the query in front of
// the route, which an app can read as a part of the view. Without a #route
// the query goes, and any other fragment, as for a link: an anchor is a
// place on the page.
function pageUrl(raw, base) {
  let url;
  try {
    url = new URL(String(raw || "").trim(), base);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (!routeOf(url.href)) {
    url.search = "";
    url.hash = "";
  }
  return url;
}

// The fragment of an address (a URL) that is left out because it is no
// #route: an anchor such as #pricing, a view's name such as #inbox, or
// what a sign-in leaves there. #/ and #! alone, the first view of an app,
// are not counted. "" when there is none.
function anchorOf(url) {
  const hash = url.hash;
  return hash.length > 1 && !routeOf(url.href) && !/^#(?:\/|!)\/*$/.test(hash) ? hash : "";
}

// Why a link to a view of a single page app is not in the tour. The same,
// without the words to give it as a page, for a view on another site than
// the one given, as a site given at an alias whose pages all move on to
// another site has its views there: --page refuses its address as not a
// page of the site given, where an agent that read those words gave it.
// The words name no flag to type, as the link a site gave stands beside
// them: until 0.2.0 they said "give it with --page", and a reader typed
// the link after --page in a shell (the injection audit's
// esk-report-next-commands).
const ROUTE_LINK = "a #route, which the tour does not follow: give it as a page";
const ROUTE_ELSEWHERE = "a #route, which the tour does not follow";

function innerSegments(url) {
  const segments = segmentsOf(url.pathname);
  return localeOf(url.pathname) ? segments.slice(1) : segments;
}

// Why a same-site page is not taken, or "" when it may be. The words on the
// link only count when the address itself says nothing: a "Sign up free"
// button that leads to /pricing still leads to the pricing page.
function excludedBecause(url, text, { homeLocale = "" } = {}) {
  const locale = localeOf(url.pathname);
  if (locale && locale !== homeLocale) return "another language";
  const inner = innerSegments(url);
  const section = KINDS.find((rule) => pathMatches(rule, inner.slice(0, 1)));
  if (!(section && SHOWCASE_SECTIONS.has(section.kind))) {
    for (const rule of EXCLUDED) if (pathMatches(rule, inner, true)) return rule.reason;
  }
  if (inner.length >= 2 && (POST_SECTIONS.has(inner[0]) || inner.some((part) => /^(19|20)\d\d$/.test(part)))) return "a single post";
  const last = inner[inner.length - 1] || "";
  if (last.split(/[-_]+/).length >= 6) return "a single post";
  if (!KINDS.some((rule) => pathMatches(rule, inner.slice(0, 1)))) {
    for (const rule of EXCLUDED) if (textMatches(rule, text)) return rule.reason;
  }
  return "";
}

// The kind a link's words name: the longest phrase wins, so "Product
// updates" is the changelog, not a product page.
function textKind(text) {
  let best = null;
  let length = 0;
  for (const rule of KINDS) {
    for (const phrase of rule.words) {
      const size = phrase.split(/\s+/).length;
      if (size > length && textMatches({ words: [phrase], whole: rule.whole }, text)) {
        best = rule;
        length = size;
      }
    }
  }
  return best;
}

// A page's kind comes from the first part of its path (/features/sso is a
// product page, /now/why-teams-win is not) and, when the path says nothing,
// from the link's words. byText tells which.
function kindOf(url, text) {
  const first = innerSegments(url).slice(0, 1);
  const byPath = KINDS.find((rule) => pathMatches(rule, first));
  if (byPath) return byPath;
  const byText = textKind(text);
  return byText ? { ...byText, byText: true } : null;
}

// A section's own page shows more of the product than one page in it:
// /solutions before /solutions/gaming.
const depthOf = (url) => segmentsOf(url.pathname).length - (localeOf(url.pathname) ? 1 : 0);

// A kind read from the address is surer than one read from the link's
// words: /enterprise goes before a "Small business" link to /small-business.
function scoreOf(kind, where, url) {
  const depth = depthOf(url);
  return kind.score + (WHERE_BONUS[where] || 0) - (depth >= 3 ? 15 : depth === 2 ? 5 : 0) - (kind.byText ? 5 : 0);
}

// Why a link's page was picked, as the run's files and its summary say it:
// where the link was, and its words in quotes as SCREENSHOTS.md writes a
// site's words (see quotedWords()), or its path, by its first 200
// characters (see shownAddress() in address.js), as words name an address
// a site gave: the why goes into SCREENSHOTS.md, manifest.json, the
// summary, the progress lines and steps.json, and a link is read up to
// LONG_LINK.
function whyOf(where, text, url) {
  if (where === "sitemap") return "listed in the sitemap";
  const label = String(text || "").replace(/\s+/g, " ").trim().slice(0, 40);
  return label ? `${WHERE_NAME[where]} ${quotedWords(label)}` : `${WHERE_NAME[where]} to ${shownAddress(url.pathname)}`;
}

// Whether the run opens an address of the site on its port: on port 80 or
// 443, or on the host and port of the home page, over its scheme or, from
// http, over https (see address.js guardFor). Of two links to one page, one
// on another port and one the run opens, the one it opens is kept: the
// page's key has no port, and a menu's link to another port of the site
// outranked its footer's link to the same page on 443, so the run refused
// the one it kept and never tried the other. Of two that it opens by their
// port, the address kept is the one at the home page's host as written,
// with or without the one dot that can end a name, and the page is ranked by
// the better of the two links: the run has opened that host already, while
// another form of its name, as its www name, can be one the rule refuses,
// as a host of its own for a site given on this machine or its network, or
// one that does not answer. The menu's link at the www name, first in the
// menu, was kept, and the run left the page out, though the menu linked it
// at the host given too.
function opensPort(url, homeUrl) {
  const port = (u) => u.port || (u.protocol === "https:" ? "443" : "80");
  if (port(url) === "80" || port(url) === "443") return true;
  return hostOf(url) === hostOf(homeUrl) && port(url) === port(homeUrl) && (url.protocol === homeUrl.protocol || (homeUrl.protocol === "http:" && url.protocol === "https:"));
}

// Ranks the home page's links and the sitemap's addresses. links:
// [{href, text, where}] with where header, hero, body or footer. exclude:
// the addresses of pages taken already; keys: their keys (pageKey or
// viewKey), when known; until: the time left of the run, in ms, at which
// the reading stops, 0 by default, as a tour opens no page of its own with
// LOOK_MS or less left (see tour.js). Returns {candidates, skipped, cut}:
// candidates best first, skipped with reasons (links only: a sitemap holds
// every post the site has), and cut true where the reading stopped for
// time before every link was read. The tour follows paths only, so a link
// to a #route of the site
// counts as a link to its page, /docs/ for /docs/#/install, and
// routeLinks() lists the route itself. Each candidate's depth is read once
// before the sort, where the sort read it from an address made again for
// each comparison: a page of 200,000 links held the run's only thread more
// than 5 s in one pass, where a stop was not heard. The event loop gets a
// turn every TURN links, and once the pass has held it SLICE_MS, in the
// middle of a link's rules too (see time.js pacer() and verdictOf()), and
// in the sort (see sortInTurns()); the verdict of robots.txt on each path
// is worked out once, so a link to a path linked before costs no rule; and
// the pass stops where the run's time runs down to until, with what it has
// read. A robots.txt of 142,141 rules, each of which scanned the whole
// path, and a home page of 3,000 links, all judged with no turn but every
// 1,000 links, kept a run given --timeout 30 going for 51.6 s, and a stop
// sent 15 s in was heard at 26.8 s. A link whose address is longer than
// LONG_LINK characters is passed over: one of 2,000,000 characters held
// the thread 122 ms before any rule and 360 ms with one, and each rule
// tried on its path could take 15 ms. Nor is one whose host fits in no
// name DNS can resolve (see address.js hostFits()), before new URL() reads
// it: Chrome hands a link at a host of one long label past ASCII over as it
// is written, which new URL() took 105 ms to read for a label of 8,000 CJK
// ideographs, so 20 such links held the thread 113 ms at a time with no
// turn, 2.2 s in all, and a sitemap writes its addresses as the site does. Of the home page's
// versions in other languages, which a page names with
// <link rel="alternate" hreflang> and whose links are left out as another
// language, the first MANY_ALTERNATES are read, with the same turns, and one
// whose host fits in no such name is passed over (shots.js READ_INFO hands
// over none longer than LONG_LINK): read all at once with no turn, 20 at
// such hosts held the thread 2.1 s, and 200,000 short ones 0.5 s. Resolves
// to the lists.
const LONG_LINK = 8_192;
const MANY_ALTERNATES = 500;

// Sorts items by compare, as Array.prototype.sort does, in runs of
// SORT_RUN sorted apart and then merged two by two, an item of the later
// run going first only where compare puts it strictly before, and takes a
// turn of the event loop wherever pace (see time.js pacer()) says one is
// due between two runs or within a merge. Sorted in one call, the 180,058
// candidates of a page of 200,000 links in drawn kinds, places and depths
// held the run's only thread 141 ms.
const SORT_RUN = 2_048;

async function sortInTurns(items, compare, pace) {
  let runs = [];
  for (let at = 0; at < items.length; at += SORT_RUN) {
    runs.push(items.slice(at, at + SORT_RUN).sort(compare));
    if (pace.due()) await pace.rest();
  }
  while (runs.length > 1) {
    const merged = [];
    for (let i = 0; i < runs.length; i += 2) {
      const a = runs[i];
      const b = runs[i + 1];
      if (!b) {
        merged.push(a);
        break;
      }
      const out = new Array(a.length + b.length);
      let x = 0;
      let y = 0;
      let k = 0;
      while (x < a.length && y < b.length) {
        out[k++] = compare(b[y], a[x]) < 0 ? b[y++] : a[x++];
        if (k % SORT_RUN === 0 && pace.due()) await pace.rest();
      }
      while (x < a.length) out[k++] = a[x++];
      while (y < b.length) out[k++] = b[y++];
      merged.push(out);
    }
    runs = merged;
  }
  return runs[0] || [];
}

async function rankLinks(links, sitemap, { home, robots = null, alternates = [], exclude = [], keys = [], until = 0 }) {
  const homeUrl = new URL(home);
  const homeLocale = localeOf(homeUrl.pathname);
  const site = siteOf(home);
  // The home page is its path whatever route it opened on.
  const taken = new Set([pageKey(home), viewKey(home), ...exclude.map(viewKey), ...keys]);
  const byKey = new Map();
  const skipped = new Map();
  const rules = robots && robots.rules && robots.rules.length ? robots.rules : null;
  const verdicts = new Map();
  const pace = pacer();
  let cut = false;
  const rest = async () => {
    await pace.rest();
    if (timeLeft() <= until) cut = true;
  };
  // The home page's versions in other languages, moved to its host as the
  // links are (see onHomeHost()): keyed by their own host, one at
  // http://localhost:4000/deutsch on a site given at http://127.0.0.1:4000/
  // missed the link moved there and was taken as a page of the tour. The
  // first MANY_ALTERNATES, with turns, and the reading stops where the run's
  // time runs down to until, as for the links.
  const otherLanguages = new Set();
  for (const alt of alternates.slice(0, MANY_ALTERNATES)) {
    if (pace.due()) await rest();
    if (cut) break;
    const href = String(alt);
    if (!hostFits(href)) continue;
    try {
      otherLanguages.add(pageKey(atHomeHost(href, home)));
    } catch {
      // An address that does not parse names no page.
    }
  }
  // What robots.txt says of a path, or null where the run's time ran down
  // to until first.
  const allows = async (pathname) => {
    if (verdicts.has(pathname)) return verdicts.get(pathname);
    const steps = verdictOf(pathname, rules);
    let step = steps.next();
    while (!step.done) {
      if (pace.due()) {
        await rest();
        if (cut) return null;
      }
      step = steps.next();
    }
    verdicts.set(pathname, step.value);
    return step.value;
  };
  let order = 0;
  const consider = async (raw, text, where) => {
    if (String(raw).length > LONG_LINK || !hostFits(raw)) return;
    const url = onHomeHost(linkUrl(raw, home), homeUrl);
    if (!url || siteOf(url.href) !== site || FILE.test(url.pathname)) return;
    const key = pageKey(url.href);
    if (taken.has(key)) return;
    order++;
    let reason = otherLanguages.has(key) ? "another language" : excludedBecause(url, text, { homeLocale });
    if (!reason && rules) {
      const allowed = await allows(url.pathname);
      if (allowed === null) return;
      if (!allowed) reason = "robots.txt asks crawlers to stay out";
    }
    if (reason) {
      if (where !== "sitemap" && !skipped.has(key)) skipped.set(key, { url: url.href, reason });
      return;
    }
    const kind = kindOf(url, text) || (where === "header" || where === "hero" ? OTHER : null);
    if (!kind) return;
    const candidate = { url: url.href, kind: kind.kind, score: scoreOf(kind, where, url), where, why: whyOf(where, text, url), order };
    const known = byKey.get(key);
    const opens = opensPort(url, homeUrl);
    const knownOpens = Boolean(known) && opensPort(new URL(known.url), homeUrl);
    const better = !known || (opens && !knownOpens) || (opens === knownOpens && (candidate.score > known.score || (candidate.score === known.score && WHERE_ORDER.indexOf(where) < WHERE_ORDER.indexOf(known.where))));
    const kept = better ? (known ? { ...candidate, order: known.order } : candidate) : known;
    const own = (u) => hostOf(u) === hostOf(homeUrl);
    if (known && opens && knownOpens && own(url) !== own(new URL(known.url))) kept.url = own(url) ? url.href : known.url;
    byKey.set(key, kept);
  };
  let read = 0;
  const pass = async (items, step) => {
    for (const item of items) {
      if (cut) return;
      await step(item);
      if (!cut && (++read % TURN === 0 || pace.due())) await rest();
    }
  };
  await pass(links, (link) => consider(link.href, link.text, link.where));
  await pass(sitemap, (raw) => consider(raw, "", "sitemap"));
  // A page left out for one link's words but taken from another link.
  for (const key of byKey.keys()) skipped.delete(key);
  const depths = new Map();
  for (const candidate of byKey.values()) {
    depths.set(candidate, depthOf(new URL(candidate.url)));
    if (++read % TURN === 0 || pace.due()) await pace.rest();
  }
  // On a tie the site's own order decides: the first link of a menu is
  // usually the one it puts forward.
  const candidates = await sortInTurns(
    [...byKey.values()],
    (a, b) =>
      b.score - a.score ||
      WHERE_ORDER.indexOf(a.where) - WHERE_ORDER.indexOf(b.where) ||
      depths.get(a) - depths.get(b) ||
      a.order - b.order,
    pace,
  );
  return { candidates, skipped: [...skipped.values()], cut };
}

// The links to views of a single page app (#routes) of the site among
// links, the ones the tour does not follow, to be listed with the pages
// left out: one for each view, none for a view taken already (keys: the
// keys of the pages taken) or for the home page's own. Each is judged by
// the run's rule first, refuses(url) resolving to "" for an address the
// run opens and else to why it does not (see address.js guardFor()). Of
// the links to one view, the one the rule opens is listed, with the words
// to give it with --page, the one at the home page's host as written where
// two are opened, as rankLinks() keeps one; where the rule opens none, the
// first is listed with the reason the rule gives, as "on port 8443, not 80
// or 443, and not on the scheme, host and port given". Listed with those
// words, a view of an app on another port of the site's host, as a home
// page links a dashboard of its own on :8443, had an agent run again with
// it as --page, which the run then refused. Each view's addresses are kept
// in a set, and the rule, which reads an address's scheme, host and port
// alone, is asked once for each of them: with each view's addresses in a
// list, looked through and copied for each link, and the rule asked for
// each address, a page that linked one view by 40,000 addresses, each with
// a query of its own, held the run's only thread 20 s, where no signal to
// stop it was heard; the event loop gets a turn every TURN links (see
// time.js TURN), where 200,000 links held it 0.9 s in one pass, and once
// the pass has held it SLICE_MS (see time.js pacer()), where 700 links of
// about 5,000 characters, each at a host of letters past ASCII that
// new URL() takes 0.3 ms to read, held it 1 s; a link longer than
// LONG_LINK characters is passed over, as rankLinks() passes it over, where
// 1,000 links of 200,000 characters held it 1.6 s, and so is one whose host
// fits in no name DNS can resolve (see address.js hostFits()), where links
// at a host of one label of 8,000 CJK ideographs, which new URL() takes
// 105 ms to read, held it 109 ms at a time with no turn, and 1,500 of them
// on a home page kept a demo given --timeout 150 reading them past its time; and
// the passes stop where the run's time runs down to until, 0 by default,
// as rankLinks() stops, with the views they have read (the tour gives
// LOOK_MS, see tour.js). given:
// the address given, as --page reads a page against it (see shots.js
// pagesAsked()), where home is the home page as the tour opened it. The
// site given is the site of that address and, where its host is one of
// this machine's own names, the others of them that reach an address of it
// (see sitesOf()), which --page takes on the port given (see onHomeHost()):
// a site given at http://localhost:4000/ whose home page moved on to
// http://127.0.0.1:4000/ had its views listed without the words to give
// them with --page.
// Resolves to [{url, reason}].
async function routeLinks(links, { home, given = home, keys = [], refuses = async () => "", until = 0 }) {
  const site = siteOf(home);
  const homeUrl = new URL(home);
  const taken = new Set([viewKey(home), ...keys]);
  const views = new Map();
  const pace = pacer();
  let cut = false;
  // A turn where one is due, after which the passes stop where the run's
  // time has run down to until.
  const rest = async () => {
    await pace.rest();
    if (timeLeft() <= until) cut = true;
  };
  let read = 0;
  for (const link of links) {
    if (++read % TURN === 0 || pace.due()) await rest();
    if (cut) break;
    const href = String(link.href);
    if (href.length > LONG_LINK || !hostFits(href)) continue;
    const url = onHomeHost(pageUrl(href, home), homeUrl);
    if (!url || siteOf(url.href) !== site || !routeOf(url.href)) continue;
    const key = viewKey(url.href);
    if (taken.has(key)) continue;
    if (!views.has(key)) views.set(key, new Set());
    views.get(key).add(url.href);
  }
  const own = (url) => hostOf(new URL(url)) === hostOf(homeUrl);
  const reason = sitesOf(given).includes(site) ? ROUTE_LINK : ROUTE_ELSEWHERE;
  const judged = new Map();
  const judge = (url) => {
    const origin = new URL(url).origin;
    if (!judged.has(origin)) judged.set(origin, refuses(url));
    return judged.get(origin);
  };
  // The views read are judged up to the next turn after the time ran out.
  const routes = [];
  let stop = false;
  read = 0;
  for (const urls of views.values()) {
    let opened = "";
    let refused = null;
    for (const url of urls) {
      if (++read % TURN === 0 || pace.due()) {
        await rest();
        if ((stop = cut)) break;
      }
      const why = await judge(url);
      if (why) refused = refused || { url, reason: why };
      else if (!opened || (own(url) && !own(opened))) opened = url;
    }
    if (opened || refused) routes.push(opened ? { url: opened, reason } : refused);
    if (stop) break;
  }
  return routes;
}

// The order to visit candidates in: the best of each kind first (two for
// product pages, and two of the menu's that fit no kind, as those are two
// different ones), then whatever is left.
function visitOrder(candidates) {
  const counts = {};
  const first = [];
  const rest = [];
  for (const candidate of candidates) {
    const limit = KIND_LIMIT[candidate.kind] || 1;
    counts[candidate.kind] = (counts[candidate.kind] || 0) + 1;
    (counts[candidate.kind] <= limit ? first : rest).push(candidate);
  }
  return [...first, ...rest];
}

// ─── robots.txt ────────────────────────────────────────────────────────────
// Only the pages easyscreenshotkit finds by itself are held to it: a page the
// user names is always taken, as a browser would open it. Its lines, fields
// and groups are read as RFC 9309 reads them, and as easybrandkit reads
// them but for a line longer than LONG_RULE, within the bounds below
// (ROBOTS_BYTES, LONG_RULE, MANY_RULES). A line ends at a CR,
// an LF or the two, as 2.2 allows: with the file parted at LF alone, a file
// whose lines end in CR was one line, gave no rule, and the tour took the
// pages it asked crawlers to stay out of. A line's field is the text before
// its first colon and its value the text after it, each without the spaces
// around it, found with indexOf: read with /^([a-z-]+)\s*:\s*(.*)$/i, whose
// \s* and .* can take the same spaces, a line took time growing with the
// square of its length where a lone CR or a U+2028 came after its spaces,
// and one line of 250,000 spaces held the run's only thread past its
// --timeout and past a stop. A group is User-agent lines that come one after
// another and the lines after them; a line of any other field ends a
// group's User-agent lines, where a blank line or a comment does not, an
// Allow or a Disallow with no path too, which allows every page.
// Read as no line at all, an empty Disallow under User-agent: * and then a
// group that keeps one crawler out made one group of the two, and every
// page the tour found by itself was left out. The rules are those of every
// group whose User-agent names easyscreenshotkit (its value up to a /, in
// any case), or, where none does, of every group for *, taken together in
// the order the file gives them, as 2.2.1 asks. A file can hold two groups
// for *, as where a plugin or the host adds one: with the first group's
// rules alone, a page the second asked crawlers to stay out of was taken.
// A line longer than LONG_RULE once its comment is cut off gives no rule,
// no crawler's name and no sitemap, and the rules past MANY_RULES are not
// taken, as easybrandkit bounds them, so a link is judged by 10,000 rules
// of 2,048 characters at most, whatever else a file holds. Such a line's
// field is still read, as any line's is (indexOf), so it parts the groups
// as its field does: passed over whole, as easybrandkit passes it, a
// Disallow of 2,098 characters under User-agent: * before a group that
// keeps one crawler out made one group of the two, and every page the tour
// found by itself was left out, and a rule or a User-agent line with a long
// comment after it was lost. A Sitemap line whose address names a host
// that fits in no name DNS can resolve is passed over (see address.js
// hostFits()), as each sitemap's address is read by new URL(): a file of
// 82 such lines of 2,047 characters held the run's only thread 573 ms.
// The file is read as far as its first ROBOTS_BYTES, counted once it is
// unzipped where it comes as a gzip file (see fetchText()): 500 KiB, the
// least RFC 9309 2.5 asks a crawler to read. Read as far as 500,000 bytes,
// a rule in the 12,000 bytes after them was not taken.
const AGENT = "easyscreenshotkit";
const LONG_RULE = 2_048;
const MANY_RULES = 10_000;
const ROBOTS_BYTES = 512_000;

function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let group = null;
  let agentLine = false;
  for (const raw of String(text || "").split(/\r\n|\r|\n/)) {
    const comment = raw.indexOf("#");
    const line = comment === -1 ? raw : raw.slice(0, comment);
    const colon = line.indexOf(":");
    const key = line.slice(0, colon === -1 ? 0 : colon).trim().toLowerCase();
    if (!/^[a-z-]+$/.test(key)) continue;
    const long = line.length > LONG_RULE;
    const value = long ? "" : line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!agentLine) groups.push((group = { agents: [], rules: [] }));
      if (!long) group.agents.push(value.toLowerCase().split("/")[0].trim());
      agentLine = true;
      continue;
    }
    agentLine = false;
    if (key === "sitemap") {
      if (value && hostFits(value)) sitemaps.push(value);
    } else if ((key === "allow" || key === "disallow") && group && value) {
      group.rules.push({ allow: key === "allow", path: value });
    }
  }
  const named = groups.filter((g) => g.agents.includes(AGENT));
  const ours = named.length ? named : groups.filter((g) => g.agents.includes("*"));
  return { sitemaps, rules: ours.flatMap((g) => g.rules).slice(0, MANY_RULES) };
}

// A rule and a path are compared in one form, as RFC 9309 2.2.2 asks, as
// the two can be written in different ways: a site writes a rule as text,
// Disallow: /ürünler/, where the browser gives a link's path with each
// character past ASCII written as escapes of its UTF-8 bytes,
// /%C3%BCr%C3%BCnler/, as new URL() gives a sitemap's address too; Chrome
// 155 writes a | of a path as %7C, where new URL() keeps the | as it is;
// the hex digits of an escape can be in either case; and a letter can be
// written as an escape, as /%70rivate for /private. Compared as written,
// Disallow: /ürünler/ kept no page of the site out of the tour, and the
// three others did not match either. In that form a character past ASCII,
// and one a web address does not take as it is (a space, " < > \ ^ ` { | }
// and the control characters), is written as escapes of its UTF-8 bytes,
// every escape has capital hex digits, and the escape of a letter, a digit
// or - . _ ~ is read back as that character. So is the escape of * or of $:
// written as they are in a rule, * stands for any characters and a $ at
// its end for the end of the path, and written as escapes, %2A and %24,
// they stand for the characters themselves, as in the RFC's own examples.
// Any other escape stays as it is, as %2F, a / inside a part of the path,
// is not the / that parts it.
const UNRESERVED = /^[A-Za-z0-9._~-]$/;
const AS_WRITTEN = ":/?#[]@!$&'()*+,;=%";
const escapeOf = (byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
function robotsForm(text) {
  const written = String(text);
  let form = "";
  for (let at = 0; at < written.length; ) {
    if (written[at] === "%" && /^[0-9a-f]{2}$/i.test(written.slice(at + 1, at + 3))) {
      const byte = parseInt(written.slice(at + 1, at + 3), 16);
      const char = String.fromCharCode(byte);
      form += byte < 0x80 && (UNRESERVED.test(char) || char === "*" || char === "$") ? char : escapeOf(byte);
      at += 3;
      continue;
    }
    const char = String.fromCodePoint(written.codePointAt(at));
    at += char.length;
    if (UNRESERVED.test(char) || AS_WRITTEN.includes(char)) form += char;
    else form += [...Buffer.from(char, "utf8")].map(escapeOf).join("");
  }
  return form;
}

// A rule as its pieces in that form, cut at its own * and at a $ at its
// end, and its length in octets in it, which is what the RFC measures a
// rule by. Each rule is read once.
const compiled = new WeakMap();
function ruleOf(rule) {
  let known = compiled.get(rule);
  if (known) return known;
  const anchored = rule.path.endsWith("$");
  const pieces = (anchored ? rule.path.slice(0, -1) : rule.path).split("*").map(robotsForm);
  known = { pieces, anchored, length: pieces.join("*").length + (anchored ? 1 : 0) };
  compiled.set(rule, known);
  return known;
}

// Whether a rule covers a path in that form: the rule's first piece at the
// path's start, each next one where it is first found after the one before,
// and, where the rule ends in $, its last piece at the path's end, after the
// others. Placing each piece where it first fits is exact for pieces of
// plain characters parted by *, and takes time linear in the path and the
// rule. A regular expression of the pieces joined by .*, as a rule was
// matched before, tries every way to place them before it says no: the rule
// /*a*a*a*a*a*a*a*a*a*a*a*a*b, of thirteen *, held the run's only thread
// 2.9 s on a path of a / and thirty a, the time grows fast with the length
// of the path and the number of *, and that rule and one link of 37
// characters on the home page kept a run given --timeout 30 going for 50 s,
// where a stop sent 15 s in was heard only at its end.
function covers({ pieces, anchored }, path) {
  const last = pieces.length - 1;
  if (!path.startsWith(pieces[0])) return false;
  if (last === 0) return !anchored || path.length === pieces[0].length;
  let at = pieces[0].length;
  for (let i = 1; i < last; i++) {
    const found = path.indexOf(pieces[i], at);
    if (found < 0) return false;
    at = found + pieces[i].length;
  }
  return anchored ? path.length - pieces[last].length >= at && path.endsWith(pieces[last]) : path.indexOf(pieces[last], at) >= 0;
}

// The longest rule that matches decides; on a tie, Allow wins. A rule and
// the path are compared in one form (see robotsForm()), and so are their
// lengths: Allow: /ürünler/ and Disallow: /%C3%BCr%C3%BCnler/ are one rule
// written two ways, and Allow wins. The rules are tried in a generator that
// stops after each STEP_WORK characters of work or so, counted as the
// path's length and the rule's for each rule tried, and after each rule it
// puts into that form for the first time, so that rankLinks() can give the
// event loop a turn in the middle of a long path among many rules;
// robotsAllows() runs it through. Trying a rule in that form costs at most
// 7 ns a character here (/*ab on a path of 8,000 a), so STEP_WORK is 7 ms
// or less; putting a rule into that form costs 174 ns a character of ASCII
// and up to 1,080 ns one past it (€), so 2.2 ms for one of 2,048
// characters, the longest taken. Counted in the work by its length in that
// form alone, rules past ASCII that filled 500,000 bytes of robots.txt held
// the thread 186 ms before the first stop, and 244 ASCII rules of 2,037
// characters, which never reached STEP_WORK, 94 ms.
const STEP_WORK = 1 << 20;

function* verdictOf(pathname, rules) {
  const path = robotsForm(pathname);
  let best = null;
  let work = path.length;
  for (const rule of rules) {
    const fresh = !compiled.has(rule);
    const known = ruleOf(rule);
    work += path.length + known.length;
    if (fresh || work >= STEP_WORK) {
      yield;
      work = 0;
    }
    if (!covers(known, path)) continue;
    const { length } = known;
    if (!best || length > best.length || (length === best.length && rule.allow)) best = { allow: rule.allow, length };
  }
  return !best || best.allow;
}

function robotsAllows(pathname, rules) {
  const steps = verdictOf(pathname, rules || []);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

// ─── sitemaps ──────────────────────────────────────────────────────────────
// An address with its entities read, or "" for one that holds a character
// reference past U+10FFFF, the last character there is, which XML does not
// allow: String.fromCodePoint() throws on it, and readSiteIndex() took that
// for a sitemap it could not read, so every address of the file was lost.
const decodeXml = (text) => {
  let bad = false;
  const read = text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (whole, code) => {
    const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[code.toLowerCase()];
    if (named) return named;
    const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    if (point > 0x10ffff) {
      bad = true;
      return whole;
    }
    return String.fromCodePoint(point);
  });
  return bad ? "" : read;
};

// The addresses a sitemap lists: the text of each <loc> up to the </loc>
// that closes it, found with indexOf in a copy of the file in lower case,
// as tags are read in any case; of a <loc> that holds another before its
// </loc>, the inner one. A CDATA wrapper and the spaces around an address
// are taken off, and one that holds a < or a ], or a character reference
// past U+10FFFF (see decodeXml()), is passed over, as is one whose host
// fits in no name DNS can resolve (see address.js hostFits()): each address
// of an index is read by new URL(), which took about 30 s to read one at a
// host of one label of 900,000 CJK ideographs, and an index of 2.7 MB naming
// one kept a run given --timeout 30 going 93 s, where a stop sent 15 s in
// was heard only at its end. The host is found after any space a character
// reference puts in front of the address, as &#160; does, since a page's
// address is trimmed before new URL() reads it (see linkUrl()): with the
// no-break space counted in front, no host was found, and new URL() read a
// host of 8,000 ideographs after it in 105 ms, in rankLinks() and again in
// routeLinks(). The scan
// ends at the first <loc> that does not close, and after MANY_LOCS
// addresses, the most one sitemap holds. Read with
// /<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi, whose
// five repeats can each take the same spaces, a <loc> that did not close
// had V8 try every way to share its spaces among them: a sitemap of 249
// bytes kept a run given --timeout 30 going for 69.5 s, and a stop sent 15 s
// in was heard at 65.1 s.
const MANY_LOCS = 50_000;

function parseSitemap(xml) {
  const text = String(xml || "");
  const index = /<sitemapindex[\s>]/i.test(text);
  // U+0130 is the one character whose lower case is longer than itself.
  const lower = text.replaceAll("\u0130", "i").toLowerCase();
  const locs = [];
  for (let at = 0; locs.length < MANY_LOCS; ) {
    const open = lower.indexOf("<loc>", at);
    if (open === -1) break;
    const close = lower.indexOf("</loc>", open + 5);
    if (close === -1) break;
    at = close + 6;
    let value = text.slice(lower.lastIndexOf("<loc>", close - 5) + 5, close).trim();
    if (value.slice(0, 9).toUpperCase() === "<![CDATA[") value = value.slice(9).trim();
    if (value.endsWith("]]>")) value = value.slice(0, -3).trim();
    const url = value && !value.includes("<") && !value.includes("]") ? decodeXml(value) : "";
    if (url && hostFits(url)) locs.push(url);
  }
  return index ? { urls: [], sitemaps: locs } : { urls: locs, sitemaps: [] };
}

// Of a sitemap index, the parts most likely to hold the site's own pages.
// Each address's score is worked out once before the sort, where the sort
// worked it out again for each comparison: an index of 50,000 sitemaps
// held the run's only thread 718 ms.
const PAGES_SITEMAP = /page|main|static|site|core|marketing|default|general/i;
const POSTS_SITEMAP = /post|blog|news|article|product|image|video|tag|categor|author|doc|help|changelog|customer|stor(y|ies)|event|job|career|location/i;

function sitemapOrder(urls) {
  const nameOf = (url) => {
    try {
      return new URL(url).pathname.split("/").pop().replace(/sitemap|\.xml|\.gz/gi, "");
    } catch {
      return String(url);
    }
  };
  const score = (url) => {
    const name = nameOf(url);
    if (PAGES_SITEMAP.test(name)) return 0;
    if (!name.replace(/[-_.\d]/g, "")) return 1;
    return POSTS_SITEMAP.test(name) ? 3 : 2;
  };
  const scores = new Map();
  for (const url of urls) if (!scores.has(url)) scores.set(url, score(url));
  return [...urls].sort((a, b) => scores.get(a) - scores.get(b));
}

const FETCH_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

// A file of the site, read as text, "" when it does not answer with one:
// its first limit bytes, counted after it is unzipped where its body is a
// gzip file with no Content-Encoding. Cut only before it was unzipped, a
// robots.txt read as 500,000 bytes gave 2,000,000 bytes of text and 142,141
// rules.
// guard: the run's rule for the addresses it reads (see address.js), which
// each redirect is held to as well. headersFor: see signedFor().
async function fetchText(url, { limit = 5_000_000, timeout = 8_000, guard, headersFor } = {}) {
  const res = await getChecked(url, { guard, headers: { "user-agent": FETCH_AGENT, accept: "*/*" }, headersFor, timeoutMs: timeout, maxBytes: limit });
  if (!res.ok) return "";
  let body = res.body;
  if (body[0] === 0x1f && body[1] === 0x8b) body = await gunzipStart(body, limit);
  return body.subarray(0, limit).toString("utf8");
}

// The start of a gzip file, unzipped as a stream that is ended once limit
// bytes have come, as address.js bodyOf() unzips a body by its
// Content-Encoding, so a file is read as far as its first limit bytes
// whatever its whole size; what came before an error, as of a file cut
// short, is kept. Unzipped whole with gunzipSync() and a maxOutputLength of
// four times the limit, which throws where the text is longer, a robots.txt
// of 2,100,000 bytes gave no rule, and a sitemap of 21,600,000 bytes no
// address, where the protocol allows 50 MB.
function gunzipStart(body, limit) {
  return new Promise((resolve) => {
    const gunzip = zlib.createGunzip();
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      gunzip.destroy();
      resolve(Buffer.concat(chunks));
    };
    gunzip.on("data", (chunk) => {
      if (done) return;
      chunks.push(chunk);
      size += chunk.length;
      if (size >= limit) finish();
    });
    gunzip.on("end", finish);
    gunzip.on("error", finish);
    gunzip.end(body);
  });
}

// The user name and the password of the address given for the files the kit
// reads of that site itself, by the rule the browser gets them by (see
// signin.js): a header for an address on its scheme, host and port, or on that
// host at https where it is an http one, and none for any other, as one a
// redirect leads to or a sitemap at another origin. In no address, so that no
// word that names one can tell them. Read without them, robots.txt and the
// sitemaps of a site that is wholly behind a sign-in both answered 401: a page
// robots.txt disallows was taken, and one that only the sitemap names was not
// found.
function signedFor(given) {
  const signs = signIns();
  signs.openAs(given);
  let asked = 0;
  return ({ origin }) => {
    const { username, password } = signs.answer({ requestId: asked++, authChallenge: { source: "Server", origin } });
    return username === undefined ? {} : { authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}` };
  };
}

// robots.txt and up to 500 addresses from the sitemaps, read with a time
// limit; a site without them gives empty lists. guard: the run's rule for
// the addresses it reads, the site's own by default: a sitemap robots.txt
// names elsewhere is read only where the run may go. refused: the files it
// did not read for that, each with where it was named and why, for the
// run's notes (see indexNotes()). given: the address whose user name and
// password go along to its own site (see signedFor()).
async function readSiteIndex(origin, { max = 500, sitemapFiles = 4, guard = null, given = "" } = {}) {
  guard = guard || (await guardFor(origin));
  const headersFor = signedFor(given);
  const refused = [];
  let robots = { sitemaps: [], rules: [] };
  try {
    robots = parseRobots(await fetchText(`${origin}/robots.txt`, { limit: ROBOTS_BYTES, timeout: 6_000, guard, headersFor }));
  } catch (err) {
    // No robots.txt: nothing is off limits.
    if (err.refused) refused.push({ url: `${origin}/robots.txt`, from: "", reason: err.refused });
  }
  const queue = sitemapOrder(robots.sitemaps.length ? robots.sitemaps : [`${origin}/sitemap.xml`]);
  // Where each sitemap was named: robots.txt, or the sitemap that lists it.
  const from = new Map(robots.sitemaps.map((url) => [url, "robots.txt"]));
  const urls = [];
  const seen = new Set();
  let read = 0;
  while (queue.length && read < sitemapFiles && urls.length < max) {
    const next = queue.shift();
    if (seen.has(next)) continue;
    seen.add(next);
    read++;
    let parsed;
    try {
      parsed = parseSitemap(await fetchText(next, { timeout: 8_000, guard, headersFor }));
    } catch (err) {
      if (err.refused) refused.push({ url: next, from: from.get(next) || "", reason: err.refused });
      continue;
    }
    const inner = sitemapOrder(parsed.sitemaps).slice(0, 3);
    for (const url of inner) if (!from.has(url)) from.set(url, `the sitemap ${shownAddress(next)}`);
    queue.unshift(...inner);
    for (const url of parsed.urls) {
      if (urls.length >= max) break;
      urls.push(url);
    }
  }
  return { robots, urls, refused };
}

// The notes on robots.txt and the sitemaps a run did not read, as they are
// at an address it does not open, or lead to one: the first three, each by
// the first 200 characters of its address (see shownAddress() in
// address.js), as a site's robots.txt or sitemap index can name a sitemap
// as long as it likes, and the sitemap that named it so too (see
// readSiteIndex()).
function indexNotes(refused = []) {
  return refused.slice(0, 3).map(({ url, from, reason }) => {
    if (/\/robots\.txt$/.test(url) && !from) return `${shownAddress(url)} was not read: ${reason}.`;
    return `The sitemap ${shownAddress(url)}${from ? `, which ${from} names,` : ""} was not read: ${reason}.`;
  });
}

module.exports = {
  WHOLE_MOST,
  OPENED_MOST,
  TOO_LONG,
  ADDRESS,
  lineOf,
  startedIn,
  fromStart,
  realOf,
  shownPath,
  paramsText,
  fold,
  wordsOf,
  KINDS,
  alternateFor,
  otherLanguage,
  inLanguage,
  homeOf,
  homeKeysOf,
  pageKey,
  routeOf,
  viewKey,
  viewOf,
  readable,
  printable,
  oneLine,
  HIDDEN,
  shown,
  linePart,
  mdText,
  mdLine,
  mdQuoted,
  quotedWords,
  codeSpan,
  printed,
  jsonText,
  pathOf,
  linkUrl,
  pageUrl,
  anchorOf,
  ROUTE_LINK,
  ROUTE_ELSEWHERE,
  localeOf,
  siteOf,
  onHomeHost,
  atHomeHost,
  sitesOf,
  excludedBecause,
  kindOf,
  rankLinks,
  sortInTurns,
  LONG_LINK,
  MANY_ALTERNATES,
  routeLinks,
  visitOrder,
  parseRobots,
  robotsAllows,
  parseSitemap,
  sitemapOrder,
  readSiteIndex, signedFor,
  indexNotes,
};
