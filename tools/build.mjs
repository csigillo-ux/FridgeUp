#!/usr/bin/env node
// Static site generator for fridgeup.app
//
// Reads the editable design sources in src/ (src/home.html, src/support.html),
// which render client-side through src/support.js, and writes plain static
// HTML pages, one per language, so that search engines see real text, titles,
// canonical and hreflang tags without running JavaScript.
//
//   node tools/build.mjs
//
// Output (committed to the repo, served by GitHub Pages):
//   /index.html            + /support/index.html            (English)
//   /it/ /de/ /fr/ /es/ /pt/  + the same under each language
//   /sitemap.xml  /robots.txt  /supporto.html (redirect stub)
//   guide pages from src/guides/*.html, e.g. /it/guide/conservazione-alimenti/
//
// No dependencies. Needs Node 18+.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://fridgeup.app";
const LANGS = ["en", "it", "de", "fr", "es", "pt"];
const APPLE_APP_ID = "6779924343";
const OG_LOCALE = { en: "en_GB", it: "it_IT", de: "de_DE", fr: "fr_FR", es: "es_ES", pt: "pt_PT" };

// ---------- per-language SEO text (home page) ----------
// Titles and descriptions lead with the search terms people use for this kind
// of app (food expiry tracker, scadenze alimentari, Ablaufdaten, dates de
// péremption, fechas de caducidad, datas de validade). og:title / og:description
// fall back to title / description when not set. Non-English texts were written
// for each language, not translated word for word: please have a native speaker read them.
const HOME_SEO = {
  en: {
    title: "FridgeUp! — Food expiry tracker with expiry date reminders",
    description: "Food expiry tracker for your fridge, freezer and pantry: scan a barcode, photograph the expiry date, get reminders and cut food waste. Free on iOS and Android.",
    ogTitle: "FridgeUp! — Track food expiry dates. Waste less food.",
    ogDescription: "FridgeUp! is a food expiry tracker for your fridge, freezer and pantry. Scan a barcode, photograph the expiry date and get reminders before food goes bad."
  },
  it: {
    title: "FridgeUp! — App per le scadenze alimentari, con promemoria",
    description: "Controlla le scadenze alimentari di frigo, freezer e dispensa: scansiona il codice a barre, fotografa la data e ricevi un promemoria. Meno spreco, gratis su iOS e Android.",
    ogTitle: "FridgeUp! — Controlla le scadenze alimentari. Spreca meno cibo."
  },
  de: {
    title: "FridgeUp! — Lebensmittel-Ablaufdaten im Blick, mit Erinnerung",
    description: "Ablaufdaten von Lebensmitteln in Kühlschrank, Gefrierfach und Vorrat im Blick: Barcode scannen, Datum fotografieren, rechtzeitig erinnert werden. Gratis für iOS und Android.",
    ogTitle: "FridgeUp! — Ablaufdaten im Blick behalten. Weniger Lebensmittel wegwerfen."
  },
  fr: {
    title: "FridgeUp! — Suivi des dates de péremption, avec rappels",
    description: "Suis les dates de péremption du frigo, du congélateur et du garde-manger : scanne le code-barres, photographie la date, reçois un rappel. Gratuit sur iOS et Android.",
    ogTitle: "FridgeUp! — Suis les dates de péremption. Gaspille moins de nourriture."
  },
  es: {
    title: "FridgeUp! — Controla las fechas de caducidad con avisos",
    description: "Controla las fechas de caducidad de nevera, congelador y despensa: escanea el código de barras, fotografía la fecha y recibe un aviso. Gratis en iOS y Android.",
    ogTitle: "FridgeUp! — Controla las fechas de caducidad. Desperdicia menos comida."
  },
  pt: {
    title: "FridgeUp! — Controla as datas de validade, com lembretes",
    description: "Controla as datas de validade do frigorífico, congelador e despensa: lê o código de barras, fotografa a data e recebe um lembrete. Grátis no iOS e Android.",
    ogTitle: "FridgeUp! — Controla as datas de validade. Desperdiça menos comida."
  }
};

// ---------- helpers ----------
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const homePath = (l) => (l === "en" ? "/" : `/${l}/`);
const supportPath = (l) => (l === "en" ? "/support/" : `/${l}/support/`);

function loadSource(file) {
  const html = fs.readFileSync(path.join(ROOT, "src", file), "utf8");
  const tplStart = html.indexOf("</helmet>") + "</helmet>".length;
  const tplEnd = html.indexOf("</x-dc>");
  if (tplStart < 20 || tplEnd < 0) throw new Error(`${file}: <helmet>/<x-dc> not found`);
  let template = html.slice(tplStart, tplEnd);

  const helmet = html.slice(html.indexOf("<helmet>") + 8, html.indexOf("</helmet>"));
  const css = (helmet.match(/<style>([\s\S]*?)<\/style>/) || [, ""])[1];

  const scriptStart = html.indexOf(">", html.indexOf("data-dc-script")) + 1;
  const scriptEnd = html.indexOf("</script>", scriptStart);
  let code = html.slice(scriptStart, scriptEnd);
  code = code.slice(0, code.indexOf("class Component"));
  const data = vm.runInNewContext(
    code + "\n;({ S, REVIEWS: typeof REVIEWS !== 'undefined' ? REVIEWS : [], TRANS_NOTE: typeof TRANS_NOTE !== 'undefined' ? TRANS_NOTE : {} })"
  );
  return { template, css, ...data };
}

function resolve(scope, expr) {
  return expr.split(".").reduce((o, k) => (o == null ? undefined : o[k]), scope);
}

function interpolate(text, scope) {
  return text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, expr) => {
    const v = resolve(scope, expr);
    if (v === undefined) throw new Error(`Unknown template value: ${expr}`);
    return esc(v);
  });
}

// Renders <sc-for> and <sc-if> blocks (possibly nested) and {{ }} values.
function render(tpl, scope) {
  let out = "";
  let i = 0;
  const re = /<(sc-for|sc-if)\b([^>]*)>/g;
  while (i < tpl.length) {
    re.lastIndex = i;
    const m = re.exec(tpl);
    if (!m) { out += interpolate(tpl.slice(i), scope); break; }
    out += interpolate(tpl.slice(i, m.index), scope);
    // find matching close tag
    const tag = m[1];
    const open = new RegExp(`<${tag}\\b`, "g");
    const close = `</${tag}>`;
    let depth = 1, pos = m.index + m[0].length;
    while (depth > 0) {
      const nextClose = tpl.indexOf(close, pos);
      if (nextClose < 0) throw new Error(`Unclosed <${tag}>`);
      open.lastIndex = pos;
      const nextOpen = open.exec(tpl);
      if (nextOpen && nextOpen.index < nextClose) { depth++; pos = nextOpen.index + 1; }
      else { depth--; pos = nextClose + close.length; if (depth === 0) var innerEnd = nextClose; }
    }
    const inner = tpl.slice(m.index + m[0].length, innerEnd);
    const attrs = m[2];
    if (tag === "sc-for") {
      const list = resolve(scope, attrs.match(/list="\{\{\s*([^}]+?)\s*\}\}"/)[1]);
      const as = attrs.match(/\bas="([^"]+)"/)[1];
      for (const item of list) out += render(inner, { ...scope, [as]: item });
    } else {
      const expr = attrs.match(/value="\{\{\s*([^}]+?)\s*\}\}"/)[1];
      if (expr === "isWide") out += `<div class="wide-only">${render(inner, scope)}</div>`;
      else if (resolve(scope, expr)) out += render(inner, scope);
    }
    i = pos;
  }
  return out;
}

// ---------- layout CSS replacing the runtime's JS-driven styles ----------
const EXTRA_CSS = `
.pill{display:inline-block;padding:6px 12px;border-radius:999px;border:none;background:transparent;color:#6a6f96;font-size:13px;font-weight:500;font-family:inherit;cursor:pointer;text-decoration:none}
.pill.on{background:rgba(255,255,255,.78);color:#1e2140;font-weight:600}
.pill.on.support{background:#eceaf6}
.hero-main{width:34%;max-width:400px;overflow:hidden;border-radius:18px;aspect-ratio:1290/2180;filter:drop-shadow(0 30px 60px rgba(30,33,64,.2))}
.hero-cta{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:24px 36px}
.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:clamp(16px,2.5vw,30px)}
.tile{margin:0}
.step-2{margin-left:clamp(16px,5vw,72px)}
.step-3{margin-left:clamp(32px,10vw,144px)}
.wide-only{display:contents}
.hv-op:hover{opacity:.85}
.hv-btn:hover{background:#2b2f5c!important;color:#fff!important}
@media (min-width:1100px){
.gallery{display:flex;flex-wrap:wrap;justify-content:center}
.tile{flex:0 0 calc((100% - 3*clamp(16px,2.5vw,30px))/4);min-width:0}
}
@media (max-width:699px){
.hero-main{width:100%;max-width:380px;border-radius:16px;filter:drop-shadow(0 24px 50px rgba(30,33,64,.16))}
.hero-cta{flex-direction:column;flex-wrap:nowrap;gap:20px}
.gallery{display:flex;gap:16px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:8px;margin:0 calc(-1*clamp(20px,5vw,48px));padding-left:clamp(20px,5vw,48px);padding-right:clamp(20px,5vw,48px)}
.tile{flex:0 0 62%;scroll-snap-align:start}
.step-2,.step-3{margin-left:0}
.wide-only{display:none}
}
`;

function prepareTemplate(tpl, kind, lang) {
  let t = tpl;
  // style values that the runtime computed in JS -> classes
  t = t.replace('style="{{ heroCtaStyle }}"', 'class="hero-cta"');
  t = t.replace('style="{{ heroMainStyle }}"', 'class="hero-main"');
  t = t.replace('style="{{ galleryStyle }}"', 'class="gallery"');
  t = t.replace(/style="\{\{ tileStyle \}\}"/g, 'class="tile"');
  t = t.replace(
    /style="(display: flex; align-items: flex-start; gap: clamp\(16px, 2vw, 26px\);) margin-left: \{\{ s\.indent \}\};"/,
    'class="step step-{{ s.n }}" style="$1"'
  );
  // language buttons -> real links
  t = t.replace(
    /<button type="button" onClick="\{\{ set(\w+) \}\}" style="\{\{ pill\w+ \}\}">(\w+)<\/button>/g,
    (_, code, label) => {
      const l = code.toLowerCase();
      const href = kind === "home" ? homePath(l) : supportPath(l);
      const on = l === lang ? " on" : "";
      const sup = kind === "support" ? " support" : "";
      return `<a class="pill${on}${sup}" href="${href}" hreflang="${l}" lang="${l}"${l === lang ? ' aria-current="true"' : ""}>${label}</a>`;
    }
  );
  // hover styles
  t = t.replace(/<a ([^>]*?)\s*style-hover="([^"]*)"([^>]*)>/g, (_, a, hv, b) => {
    const cls = /opacity/.test(hv) ? "hv-op" : "hv-btn";
    return `<a class="${cls}" ${a}${b}>`;
  });
  // placeholder hints (design-tool only)
  t = t.replace(/\s+hint-placeholder-[a-z]+="[^"]*"/g, "");
  // paths: pages live in subfolders, so use absolute paths
  t = t.replace(/(src|href)="assets\//g, '$1="/assets/');
  t = t.replace(/href="supporto\.html"/g, `href="${supportPath(lang)}"`);
  t = t.replace(/href="index\.html"/g, `href="${homePath(lang)}"`);
  // hero screenshots had English-only alt text: use the translated captions
  t = t.replace('alt="Scan barcodes and dates"', 'alt="{{ cap2 }}"');
  t = t.replace('alt="Never miss an expiry date"', 'alt="{{ cap1 }}"');
  t = t.replace('alt="Smart notifications"', 'alt="{{ cap5 }}"');
  return t;
}

function alternates(pathFn) {
  const links = LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE}${pathFn(l)}" />`);
  links.push(`<link rel="alternate" hreflang="x-default" href="${SITE}${pathFn("en")}" />`);
  return links.join("\n");
}

function jsonLd(lang, description) {
  return JSON.stringify(
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "FridgeUp!",
      applicationCategory: "LifestyleApplication",
      operatingSystem: "iOS, Android",
      description,
      inLanguage: lang,
      url: SITE + homePath(lang),
      image: `${SITE}/assets/icon.jpg`,
      installUrl: [
        `https://apps.apple.com/app/id${APPLE_APP_ID}`,
        "https://play.google.com/store/apps/details?id=com.csigillo.fridgeup"
      ],
      author: { "@type": "Person", name: "Carmelo Sigilló" },
      offers: { "@type": "Offer", price: "0", priceCurrency: "CHF" }
    },
    null,
    2
  );
}

function page({ lang, kind, title, description, ogTitle, ogDescription, canonicalPath, altFn, altLinks, css, extraCss = EXTRA_CSS, body, ld, ogType = "website", extraMeta = "" }) {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${SITE}${canonicalPath}" />
${altLinks !== undefined ? altLinks : altFn ? alternates(altFn) : ""}
<link rel="icon" href="/assets/icon.jpg" />
<link rel="apple-touch-icon" href="/assets/icon.jpg" />
<meta property="og:type" content="${ogType}" />
<meta property="og:site_name" content="FridgeUp!" />
<meta property="og:title" content="${esc(ogTitle)}" />
<meta property="og:description" content="${esc(ogDescription)}" />
<meta property="og:image" content="${SITE}/assets/og-image.jpg" />
<meta property="og:url" content="${SITE}${canonicalPath}" />
<meta property="og:locale" content="${OG_LOCALE[lang]}" />
<meta name="twitter:card" content="summary_large_image" />${extraMeta ? "\n" + extraMeta : ""}
${kind === "home" ? `<meta name="apple-itunes-app" content="app-id=${APPLE_APP_ID}" />` : ""}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="">
<link href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;600;700&amp;display=swap" rel="stylesheet">
<style>
${css.trim()}
${extraCss.trim()}
</style>${ld ? `\n<script type="application/ld+json">\n${ld}\n</script>` : ""}
</head>
<body>
${body.trim()}
</body>
</html>
`;
}

function write(rel, content) {
  const file = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  console.log("wrote", rel);
}

// ---------- guides (informational articles) ----------
// Each guide is one file per language in src/guides/, named <name>.<lang>.html.
// The file starts with a JSON header in an HTML comment (<!--guide {...} -->)
// followed by the article body in plain HTML (h2/h3/p/ul/table...).
// Translations of the same guide share the same "key": the build links them
// with hreflang automatically. A language is only published when its file
// exists: no empty pages, no machine translations.
// Interface texts of the guide layout, per language. Add a language here
// before adding the first guide written in it.
const GUIDE_UI = {
  it: {
    home: "FridgeUp!",
    breadcrumbLabel: "Percorso",
    toc: "In questa guida",
    published: "Pubblicata il",
    updated: "Ultimo aggiornamento",
    by: "Di",
    authorNote: "sviluppatore di FridgeUp!",
    support: "Supporto",
    privacy: "Privacy policy",
    footTag: "Tieni d'occhio le scadenze, butta via meno.",
    langLabel: "Lingua",
    footGuide: "Guida: conservare gli alimenti",
    // box in the support page, in languages that have a guide
    supportGuideTitle: "Come conservare gli alimenti",
    supportGuideBody: "Frigorifero, freezer, dispensa e la differenza tra «da consumarsi entro» e «da consumarsi preferibilmente entro», con le fonti ufficiali.",
    supportGuideCta: "Leggi la guida",
    months: ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"]
  }
};

const GUIDE_REQUIRED = ["key", "lang", "path", "title", "description", "h1", "intro", "datePublished", "dateModified", "author"];

function loadGuides() {
  const dir = path.join(ROOT, "src", "guides");
  if (!fs.existsSync(dir)) return [];
  const guides = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith(".html")) continue;
    const raw = fs.readFileSync(path.join(dir, name), "utf8");
    const m = raw.match(/^\s*<!--guide\s*([\s\S]*?)-->\s*([\s\S]*)$/);
    if (!m) throw new Error(`src/guides/${name}: missing <!--guide {...} --> header`);
    const meta = JSON.parse(m[1]);
    for (const k of GUIDE_REQUIRED) if (!meta[k]) throw new Error(`src/guides/${name}: "${k}" missing in header`);
    if (!GUIDE_UI[meta.lang]) throw new Error(`src/guides/${name}: no GUIDE_UI texts for "${meta.lang}"`);
    if (!/^\/[a-z]{2}\/[a-z0-9-]+\/[a-z0-9-]+\/$/.test(meta.path)) throw new Error(`src/guides/${name}: bad path ${meta.path}`);
    if (!meta.path.startsWith(`/${meta.lang}/`)) throw new Error(`src/guides/${name}: path must start with /${meta.lang}/`);
    for (const d of ["datePublished", "dateModified"]) if (!/^\d{4}-\d{2}-\d{2}$/.test(meta[d])) throw new Error(`src/guides/${name}: ${d} must be YYYY-MM-DD`);
    const body = m[2].trim();
    // every h2 needs an id: it becomes an entry of the table of contents
    const toc = [];
    for (const h of body.matchAll(/<h2([^>]*)>([\s\S]*?)<\/h2>/g)) {
      const id = (h[1].match(/\bid="([^"]+)"/) || [])[1];
      if (!id) throw new Error(`src/guides/${name}: <h2> without id: ${h[2]}`);
      toc.push({ id, text: h[2].replace(/<[^>]+>/g, "").trim() });
    }
    // in-page anchors must exist
    const ids = new Set([...body.matchAll(/\bid="([^"]+)"/g)].map((x) => x[1]));
    for (const a of body.matchAll(/href="#([^"]+)"/g)) if (!ids.has(a[1])) throw new Error(`src/guides/${name}: broken anchor #${a[1]}`);
    if (/<h1[\s>]/.test(body)) throw new Error(`src/guides/${name}: the body must not contain <h1> (the layout adds it)`);
    guides.push({ ...meta, file: name, body, toc });
  }
  const seen = new Set();
  for (const g of guides) {
    if (seen.has(g.path)) throw new Error(`duplicate guide path ${g.path}`);
    seen.add(g.path);
    if (guides.some((o) => o !== g && o.key === g.key && o.lang === g.lang)) throw new Error(`two "${g.lang}" files for guide "${g.key}"`);
  }
  return guides;
}

const guideTranslations = (g) => GUIDES.filter((o) => o.key === g.key).sort((a, b) => LANGS.indexOf(a.lang) - LANGS.indexOf(b.lang));

function guideAlternates(g) {
  const tr = guideTranslations(g);
  if (tr.length < 2) return ""; // a single language: no hreflang alternates
  const links = tr.map((o) => `<link rel="alternate" hreflang="${o.lang}" href="${SITE}${o.path}" />`);
  const en = tr.find((o) => o.lang === "en");
  if (en) links.push(`<link rel="alternate" hreflang="x-default" href="${SITE}${en.path}" />`);
  return links.join("\n");
}

function formatDate(iso, lang) {
  const [y, mo, d] = iso.split("-").map(Number);
  return `${d} ${GUIDE_UI[lang].months[mo - 1]} ${y}`;
}

function guideLd(g) {
  const url = SITE + g.path;
  const author = { "@type": "Person", name: g.author, url: SITE + homePath(g.lang) + "#story" };
  return JSON.stringify(
    {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Article",
          "@id": url + "#article",
          headline: g.h1,
          description: g.description,
          inLanguage: g.lang,
          url,
          mainEntityOfPage: url,
          datePublished: g.datePublished,
          dateModified: g.dateModified,
          author,
          publisher: author,
          image: `${SITE}/assets/og-image.jpg`
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: GUIDE_UI[g.lang].home, item: SITE + homePath(g.lang) },
            { "@type": "ListItem", position: 2, name: g.h1, item: url }
          ]
        }
      ]
    },
    null,
    2
  );
}

// Fills {{ key }} (escaped) and {{{ key }}} (raw HTML) in the guide layout.
function fillLayout(tpl, vals) {
  return tpl
    .replace(/\{\{\{\s*(\w+)\s*\}\}\}/g, (_, k) => {
      if (!(k in vals)) throw new Error(`guide-layout: unknown {{{ ${k} }}}`);
      return vals[k];
    })
    .replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => {
      const v = resolve(vals, k);
      if (v === undefined) throw new Error(`guide-layout: unknown {{ ${k} }}`);
      return esc(v);
    });
}

function loadGuideLayout() {
  const html = fs.readFileSync(path.join(ROOT, "src", "guide-layout.html"), "utf8");
  const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [, ""])[1];
  const body = html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<!--[\s\S]*?-->/g, "").trim();
  return { css, body };
}

const GUIDES = loadGuides();
// Footer link on home and support pages: only in languages that have a guide.
const guideLinkFor = (lang) => {
  const g = GUIDES.find((o) => o.lang === lang);
  const ui = GUIDE_UI[lang];
  return g ? { href: g.path, label: ui.footGuide, title: ui.supportGuideTitle, body: ui.supportGuideBody, cta: ui.supportGuideCta } : false;
};

// ---------- build ----------
const home = loadSource("home.html");
const support = loadSource("support.html");

for (const lang of LANGS) {
  // home
  {
    const t = home.S[lang];
    const seo = HOME_SEO[lang];
    const reviews = home.REVIEWS.map((r) => {
      const copy = r[lang] || r.en || r[r.lang];
      const translated = r.lang !== lang;
      return {
        by: r.by,
        stars: "★".repeat(r.stars) + "☆".repeat(5 - r.stars),
        title: copy.title,
        body: copy.body,
        translated,
        note: translated ? (home.TRANS_NOTE[lang] || home.TRANS_NOTE.en)[r.lang] || "" : ""
      };
    });
    const scope = {
      lang, t, reviews, trust: t.trust, features: t.features, guideLink: guideLinkFor(lang),
      steps: t.steps, proItems: t.proItems, sharedSteps: t.sharedSteps,
      cap1: t.screens[0].caption, cap2: t.screens[1].caption, cap3: t.screens[2].caption,
      cap4: t.screens[3].caption, cap5: t.screens[4].caption, cap6: t.screens[5].caption,
      badgeApple: `/assets/appstore-${lang}.svg`,
      badgeGoogle: `/assets/googleplay-${lang}.svg`
    };
    const body = render(prepareTemplate(home.template, "home", lang), scope);
    const html = page({
      lang, kind: "home",
      title: seo.title, description: seo.description,
      ogTitle: seo.ogTitle || seo.title, ogDescription: seo.ogDescription || seo.description,
      canonicalPath: homePath(lang), altFn: homePath,
      css: home.css, body, ld: jsonLd(lang, seo.description)
    });
    write(lang === "en" ? "index.html" : `${lang}/index.html`, html);
  }
  // support
  {
    const t = support.S[lang];
    const scope = { lang, t, faq: t.faq, guideLink: guideLinkFor(lang) };
    const body = render(prepareTemplate(support.template, "support", lang), scope);
    const title = `FridgeUp! — ${t.title}`;
    const description = lang === "en"
      ? "Help and frequently asked questions about FridgeUp!, the app that tracks expiry dates on iOS and Android."
      : t.intro;
    const html = page({
      lang, kind: "support", title, description, ogTitle: title, ogDescription: description,
      canonicalPath: supportPath(lang), altFn: supportPath, css: support.css, body
    });
    write(lang === "en" ? "support/index.html" : `${lang}/support/index.html`, html);
  }
}

// guide pages
if (GUIDES.length) {
  const layout = loadGuideLayout();
  for (const g of GUIDES) {
    const ui = GUIDE_UI[g.lang];
    const tr = guideTranslations(g);
    const langNav = tr.length < 2 ? "" :
      `<nav class="g-langs" aria-label="${esc(ui.langLabel)}">` +
      tr.map((o) => `<a class="pill${o.lang === g.lang ? " on" : ""}" href="${o.path}" hreflang="${o.lang}" lang="${o.lang}"${o.lang === g.lang ? ' aria-current="true"' : ""}>${o.lang.toUpperCase()}</a>`).join("") +
      `</nav>`;
    const toc = g.toc.map((h) => `<li><a href="#${h.id}">${esc(h.text)}</a></li>`).join("\n");
    const body = fillLayout(layout.body, {
      ui, g, langNav, toc, content: g.body,
      homeHref: homePath(g.lang), supportHref: supportPath(g.lang),
      published: formatDate(g.datePublished, g.lang), updated: formatDate(g.dateModified, g.lang),
      badgeApple: `/assets/appstore-${g.lang}.svg`, badgeGoogle: `/assets/googleplay-${g.lang}.svg`
    });
    const extraMeta = [
      `<meta property="article:published_time" content="${g.datePublished}" />`,
      `<meta property="article:modified_time" content="${g.dateModified}" />`,
      `<meta name="author" content="${esc(g.author)}" />`
    ].join("\n");
    const html = page({
      lang: g.lang, kind: "guide", title: g.title, description: g.description,
      ogTitle: g.ogTitle || g.title, ogDescription: g.ogDescription || g.description,
      canonicalPath: g.path, altLinks: guideAlternates(g),
      css: layout.css, extraCss: "", body, ld: guideLd(g), ogType: "article", extraMeta
    });
    write(g.path.slice(1) + "index.html", html);
  }
}

// Old support URL (may be linked from the stores): keep it working.
write("supporto.html", `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>FridgeUp! — Support</title>
<link rel="canonical" href="${SITE}/support/" />
<meta http-equiv="refresh" content="0; url=/support/" />
<meta name="robots" content="noindex" />
</head>
<body>
<p><a href="/support/">FridgeUp! — Support</a></p>
</body>
</html>
`);

// sitemap with hreflang alternates
const urls = [];
for (const fn of [homePath, supportPath]) {
  for (const l of LANGS) {
    const alts = LANGS.map((a) => `    <xhtml:link rel="alternate" hreflang="${a}" href="${SITE}${fn(a)}"/>`);
    alts.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}${fn("en")}"/>`);
    urls.push(`  <url>\n    <loc>${SITE}${fn(l)}</loc>\n${alts.join("\n")}\n  </url>`);
  }
}
for (const g of GUIDES) {
  const tr = guideTranslations(g);
  const alts = tr.length < 2 ? [] : tr.map((o) => `    <xhtml:link rel="alternate" hreflang="${o.lang}" href="${SITE}${o.path}"/>`);
  const en = tr.find((o) => o.lang === "en");
  if (tr.length > 1 && en) alts.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}${en.path}"/>`);
  urls.push(`  <url>\n    <loc>${SITE}${g.path}</loc>\n    <lastmod>${g.dateModified}</lastmod>${alts.length ? "\n" + alts.join("\n") : ""}\n  </url>`);
}
write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join("\n")}
</urlset>
`);

write("robots.txt", `User-agent: *
Allow: /
Disallow: /get/

Sitemap: ${SITE}/sitemap.xml
`);
