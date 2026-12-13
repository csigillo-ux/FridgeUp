# fridgeup.app

Website of FridgeUp!, served by GitHub Pages (custom domain in `CNAME`).

## How it is built

- `src/home.html`, `src/support.html` (+ `src/support.js`): editable design sources. They render in the browser through the runtime.
- `node tools/build.mjs` turns them into plain static pages, one per language (EN at `/`, then `/it/ /de/ /fr/ /es/ /pt/`, and `support/` under each), plus `sitemap.xml`, `robots.txt` and the `supporto.html` redirect.
- The generated files are committed. After changing anything in `src/` (or the SEO texts at the top of `tools/build.mjs`), run the build and commit the result.

Each page has its own `<title>`, description, `canonical`, `hreflang` links, `<html lang>` and structured data. The language switcher is made of normal links.

## Guides

Informational articles (for example `/it/guide/conservazione-alimenti/`) are built from `src/guides/`:

- One file per guide **and** language: `src/guides/<name>.<lang>.html`. It starts with a JSON header in an HTML comment (`<!--guide { ... } -->`: `key`, `lang`, `path`, `title`, `description`, `h1`, `intro`, `datePublished`, `dateModified`, `author`, optional `ogTitle`/`ogDescription`), followed by the article body in plain HTML.
- Every `<h2>` needs an `id`: the table of contents is built from them. The build stops on a missing id, a broken `#anchor` or a duplicate path.
- The shared frame (header, breadcrumb, table of contents, footer) is `src/guide-layout.html`; its interface texts are in `GUIDE_UI` in `tools/build.mjs`.
- **Adding a translation:** add the language to `GUIDE_UI`, then create `src/guides/<name>.<lang>.html` with the **same `key`** and a path in that language (e.g. `/de/ratgeber/lebensmittel-lagern/`). The build adds the `hreflang` links between translations and the language switcher automatically, and the footer link on that language's home and support pages. Languages without a file get no page.
- Each guide gets `og:type` `article`, JSON-LD `Article` + `BreadcrumbList`, and a sitemap entry with `lastmod` = `dateModified`. Update `dateModified` whenever the content changes.
