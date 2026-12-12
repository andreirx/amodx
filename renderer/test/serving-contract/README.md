# Serving-contract characterization suite

Slice `test-2`. The **executable form** of `docs/caching-architecture.md` § *Serving
contract*. It pins the behaviour that slices `cache-1`/`cache-2`/`cache-3` measured with
one-off probes, so a later renderer change that regresses it fails a build instead of
shipping.

```bash
cd renderer && npm run test:serving
```

Requires only a built `packages/shared`, `packages/effects` and `packages/plugins` (the
renderer imports their `dist/`). It builds the renderer itself.

**Two serving targets (slice `opennext-1a`).** `SERVING_TARGET=next` (the default, `npm run
test:serving`, PR CI) serves with `next start`. `SERVING_TARGET=bundle` (`npm run
test:serving-bundle`, deploy gate) runs the same rows against the built OpenNext Lambda
artefact behind an emulated CloudFront edge, with S3 / SQS / DynamoDB stubs — see
`../serving-bundle/README.md`. The helpers keep their names on both targets (`startStubs`,
`buildRenderer`, `startRenderer`, `request`); `storedIsrEntries()` reads the filesystem on
`next` and the S3 stub on `bundle`. Under `bundle` every row first resolves a version-explicit
expectation (`BUNDLE_EXPECTATIONS`, keyed by open-next major) and a few rows are restated for
the bundle (`d1`/`h1b`/`h1c`/`h2` doubled MISS `Location` on open-next 3.1.3 only — `SAME` on
`@opennextjs/aws` 4.1.9, which emits one `Location` (`opennext-1b`); `d3` S3 journal; `e1` header
absent-or-`no-store`, `g4` pinned to the renderer's own status because `Origin` is stripped
at the edge — the bundle suite proves the renderer behind the edge; the edge security rule is
proven by infra (i)); one extra row, `(journals)`, runs there. On `next`: 39 rows, plus the `next`-only rows of
later slices (`cm1-*`, `cf1-*`, `cip1b-*`, `loc1-*`, …); the run recorded in `docs/slices/locale-1d.md` counted 91 tests; `docs/slices/cat-quote-1-impl.md`, 99; `docs/slices/cat-theme-1-impl.md`, 101 (round 1) and 102 (round 2); `docs/slices/cat-variant-gallery-1.md`, 107; `docs/slices/cdl-2.md`, 109; `docs/slices/category-content-1.md`, 113; `docs/slices/blog-seo-1.md`, 177 (176 at its start, `1b03362`).

## What it asserts

Each test is named `(row)` after the contract row it pins and cites the document section in
a comment. Failing test = **contract change**, not a flaky test.

| Test | Pins |
|---|---|
| `a1` `a2` `a3` | published page: `s-maxage=31536000`, MISS → HIT, **zero** DynamoDB reads on HIT, no `Set-Cookie` on cacheable HTML |
| `b1` `b2` `b3` | query string **or** any ratified session-cookie shape → the `force-dynamic` twin (`no-store`); non-session cookies stay on the cacheable route (prefix match, not substring) |
| `c` | unknown host → middleware `404` + `private, no-store`, **no render**; a dotted path (`/x.php`) gets the same gate |
| `d1` `d2` `d3` | missing page → cacheable `307` → `?nf=1` → non-cacheable `404`; the `?nf=1` request never loops; the stored artefact is the 307 and **no 404 is ever stored** |
| `c1` `c2` `h1` `h2` | **cache-8**: an ISR page emits `s-maxage` but **no** `stale-while-revalidate` (`expireTime` is inert — `c1`); the adapter's `fixISRHeaders()` edge SWR window is the patched `300`, not `2592000`, in the INSTALLED source the build bundles (`c2`; since `opennext-1b` it resolves `@opennextjs/aws/core/routing/util.js`, patch `patches/@opennextjs+aws+4.1.9.patch` — the bundled artefact itself is checked by `scripts/verify-opennext-patch.mjs`); a tenant's dotted slug renders on its own host (`GET /index.php` on `wk`'s host → `200`), so no path-shape scanner shield is admissible (`h1`); an unshielded scanner path still takes the ordinary cacheable `307` handoff (`h2`) |
| `p1` `p2` `t1` `t2` | **siteid-binding-1**, by-id addressing: `/_site/<id>` on a preview host → `200`, `no-store`, `amodx_preview_base` cookie, nothing stored (`p1`); on a tenant host → `403` (`p2`); `/tenant/<id>` on a tenant host → `403` (`t1`); on a preview host → `200` + `no-store` (`t2`) |
| `h1b` `h1c` | **siteid-binding-1**, `[siteId]` is bound only by the middleware: another tenant's id (`/wk/index.php`, `h1b`) or host (`/<wk's host>/index.php`, `h1c`) in the path does not select that tenant — the request host's `307` handoff instead — and nothing is stored under the other tenant's ISR key (`h1c`, which must run before `h1`) |
| `e1` `e2` | read failing *after* tenant resolution → `500` with **no** `Cache-Control` and no ISR entry; the same path caches normally once reads recover (human decision `CACHE-1-D4`) |
| `f` | `?preview=true` → renders, `no-store` |
| `g1` `g2` `g3` | `/api/*` never advertises a storable lifetime; `/api/posts` answers `400`/`500` rather than an empty `200`; the referral `Set-Cookie` lives on an uncacheable `/api` response |
| `cm1-identity-commerce` `cm1-identity-content` `cm1-rewire` `cm1-control` | **cat-mode-1, CM1-BYTE-IDENTITY Layer 1** (`docs/slices/catalog-mode-1.md` § 3.6, comparison contract § 8.19 "CM1-A1"): a tenant without `catalogMode` (commerce; content-only) answers every § 3.6 URL with the status, Content-Type and canonical body of the committed `cm1-byte-identity/baseline/` (first `de4ad52`; advanced by `locale-1a`, `locale-1b`, `cmrc-counties-1`, `locale-1d`, `locale-1c`, `locale-reviews-date-1` and `locale-1e`, each with its reviewed `expected-diff.json` entries — history in `cm1-byte-identity/README.md`; `cm1-control` keeps the `de4ad52` set, `control-de4ad52/`) — capture sets committed in `cm1-byte-identity/` (how they were made, the canonicalisations, what is NOT compared, what to do on failure: `cm1-byte-identity/README.md`); counts printed per URL. `cm1-rewire` is the bound mutation (an element rewired to another client component, or a client row to another module, MUST change the canonical body); `cm1-control` is the detector's positive control (the catalog tenant's product page and feed MUST differ) |
| `loc1-subjects` `loc1-text-<subject>` `loc1-text-mutation` `cvg1-text-removal-unlisted` `cvg1-text-removal-missing` `cvg1-text-removal-wrong-text` `loc1-diff-cdl-2` `loc1-facet-hrefs` `loc1-flight-controls` `loc1-ro-content` `loc1-ro-commerce` `loc1-ro-catalog` `loc1-order-pages` | **locale-1a / 1b / 1d / 1c, locale-reviews-date-1, locale-1e, cat-quote-1, cat-theme-1 and cat-variant-gallery-1, the tenant locale table** (`docs/slices/locale-1.md` § 8.5, rulings § 16.2 items 4-6; helpers `locale-1/proof.mjs` and `locale-1/extract.mjs`; run LAST in the `next`-only block; the rows read the CURRENT slice's inputs, `locale-1/cdl-2/` (cdl-2, start `7bd3d51`, `docs/slices/cdl-2.md` § 8: every HTML page of a catalog-mode subject lists row `CDL2-INTEREST-PATH` — the interest list's default address `/lista-mea` → `/my-list` in the payload and in the header link —, the commerce checkout row `CDL2-CONFIRMATION` (`confirmPrefix`) and its three order-confirmation pages the same row (Next's route-segment text); those three requests moved to `/checkout/confirmation` and `before/` holds the `7bd3d51` answer at `/checkout/confirmare`, recorded as `requestedPath` — `proof.mjs` `preCdl2Address`, the one address move, also used by `loc1e-cache-headers`, controls in `cdl2-moved-address`; no ledger text, no removal; the `cvg1-text-removal-*` rows and the `cq1RoNone` list of `cq1-quote-channels` read `variant-gallery-1/` explicitly). From cat-variant-gallery-1 until cdl-2 the set was `locale-1/variant-gallery-1/` (cat-variant-gallery-1, start `27fa7ca`: only the catalog product pages list entries, row `CVG1-GALLERY`; the text rows accept exactly its listed removals — `textChanges` `removed`, operator ruling CVG1-TEXT-REMOVAL = A — and the three `cvg1-text-removal-*` rows prove the refusals: an unlisted removal, a listed removal that did not happen, a listed removal with another text, kind or position) — the `1a/`, `1b/`, `1c/`, `1d/` and `reviews-date-1/` files are those slices' records, `1e/` is read only by the `loc1e-*` rows, `quote-1/` only by the `cq1-*` rows and `theme-1/` only by the `ct1-*` rows; since 1c the `cm1-content` home holds the block-chrome blocks, `fixtures.mjs` `blockChromeBlocks`): the en-US subjects are, by rule, every `fixtures.mjs` tenant without `locale` (`EN_US_REQUESTS`: today 8 tenants, 81 URLs — since 1d the commerce subject's order pages too, `orderRequests`: `/account`, the order confirmation with and without an order, the tracking page, "Order Not Found"); for each, the visible-text extraction of every captured URL equals the immutable `7bd3d51` capture `locale-1/cdl-2/before/` (which also holds the RO copies, the `CQ1` and the `CT1` tenants), except exactly the `text` of the listed category-3 (ledger) entries and the items its category-3 entries list as `textRemoved` — `cdl-2` lists none; `variant-gallery-1` listed no ledger text and one removal, the gallery counter `1 / 3` on catalog `/product/oak-plank` (a category-3 entry without `text` is markup only; from `cat-theme-1` until this slice the set was `theme-1/`, `0865ac6`, which lists none) (`loc1-text-mutation` proves each comparison can fail); every byte difference is one listed in `locale-1/cdl-2/expected-diff.json` (in `cdl-2`: the two rows above; `loc1-diff-cdl-2` keeps every control of its predecessor and adds the CDL2 ones — the old interest address left in the payload, another address in the header link, the checkout without its listed prop or with another `confirmPrefix`, a moved confirmation page without a listed segment text, with a changed text, or replaced by a tracking page; historical, in `cat-variant-gallery-1`: only the 13 catalog product pages, row CVG1-GALLERY — the gallery props `pinnedTop` / `optionGroupName` / `options`, the gallery subtree and the image preloads; `loc1-subjects` requires that every other URL lists nothing, and `loc1-diff-variant-gallery-1` (now `loc1-diff-cdl-2`) kept the five editorial-leak controls and adds one per listed oak-plank entry left out; historical, in `cat-theme-1` (`theme-1/`, row `loc1-diff-theme-1`): NONE on any URL — every list is `[]`, `loc1-subjects` requires it, and `loc1-diff-theme-1` adds five controls that each editorial class or marker leaking to a tenant without the field is reported; in `cat-quote-1`: row CQ1-INTEREST-LINK on the 13 catalog product pages — the interest toggle's `variant` "page" → "link" and two class attributes; every shop and content URL lists nothing; in `locale-1e`: one category-4 entry, row LOC1E-ROOT-LAYOUT, on every page with a payload — the root-layout move, with raw `src`/`href` checks and the error-shell preload rule; before that slice, `locale-reviews-date-1`'s one category-3 entry L-ALL-2; each listed one must occur; CM1-A1 plus the ruled resolved-tree payload comparison `resolveFlight` (LOCALE1B-ROW-CUT = A): every outlined row — a plain `$<id>`, or a lazy `$L<id>` to an element tuple, the encoder's element outline — is resolved into its place on both sides; every parsed row is compared once; other typed references stay typed; text rows are cut at their length; an unknown form fails closed; no URL is excluded; `loc1-flight-controls` proves that changed values, rewired references, dropped and added rows, typed-reference changes, the second review's controls, the real-payload productId mutation and HTML bytes fail; a disconnected cycle fails closed, and that a renaming or a different cut does not); `loc1-facet-hrefs`: every filter href of the catalog pages equals the start capture (the facet ids are URL contract); on the RO copies `loc1-ro-*` (fixtures `LOC1`) each URL shows exactly the text changes of `locale-1/cdl-2/ro-expected.json` against THE SAME COPY in `before/` (none in `locale-1e`, `cat-quote-1`, `cat-theme-1`, `cat-variant-gallery-1` and `cdl-2`), each the EN pack value of its key → the RO pack value, plus, in `cat-quote-1`, its `added` texts (row CQ1-QUOTE: the "Cere ofertă" button and dialog on the RO catalog copy's product pages, each the RO pack value of its key; `cat-theme-1` lists none), plus, in `cat-variant-gallery-1`, its `removed` items (row CVG1-GALLERY: the gallery counter `1 / 3` on the RO catalog copy's `/product/oak-plank`, exact kind, text and position); `loc1-order-pages` is the positive control that the en-US order pages reach their states. Key coverage: `locale-1/<slice>/coverage.json`, checked by `test/unit/locale-coverage.test.ts` (each plural category of each count key, per language, since 1b) |
| `cmrc-counties-1` | **cmrc-counties-1, checkout region list** (`docs/slices/cmrc-counties-1.md`): on `/checkout` the RO commerce copy (`countryCode: "RO"`) receives the 42 counties of the RO country pack as `CheckoutPageView.defaultRegions`, the en-US commerce tenant (`countryCode: "EN"`) none (its client-rendered form shows the free-text county field — markup proven in `test/unit/cmrc-counties-1-checkout.test.ts`); since `locale-1d` each receives the checkout `strings` of its LANGUAGE's table (RO / EN), never of its country. Row `cmrc-counties-diff` (the `959f288` capture `cmrc-counties-1/before/` with one listed difference) was retired by `locale-1d`, which changes every commerce page; its successor is `loc1-diff-1d` (the `92adbba` capture already holds the counties change) — the retired row compared under CM1-A1 exactly; `loc1-diff-1d` compares under CM1-A1 plus the ruled resolved-tree payload comparison of locale-1b (LOCALE1B-ROW-CUT = A: payload row labels and row cuts are not compared); the CM1-A1-exact comparison of those 32 URLs continues in rows `cm1-identity-*` against the baseline this slice re-captured; the capture set stays as that slice's record; since `locale-1c` the locale byte row was `loc1-diff-1c` (the `0c0dbc8` capture, same comparison), since `locale-reviews-date-1` it was `loc1-diff-reviews-date-1` (the `eba5e18` capture, same comparison), since `locale-1e` it is `loc1-diff-1e` (the `d9999d2` capture, same comparison plus category 4) |
| `bseo1-derivation` | **blog-seo-1, JSON-LD in the server HTML, post-grid `<time>` and the robots line** (`docs/slices/blog-seo-1.md`; the derivation is the acceptance boundary, operator ruling of 2026-12-08): every historical before/baseline set is read through `blog-seo-1-expected.mjs` (after LANDING-1); the row pins the moved list of `cm1-byte-identity/baseline/` (R1: the content pages with content and the product pages by slug and by id of the commerce, content and catalog tenants; R3: their `robots.txt`), checks on the running build that each moved page holds exactly one `<script id="json-ld-schema|product-schema" type="application/ld+json">` in the server HTML whose JSON text equals the stored capture's (`<` written `\u003c`), that each `robots.txt` is the stored one plus `Disallow: /cdn-cgi/`, and that the iso-a home's three post-grid card dates are `<time dateTime="<ISO>">` with the same text (R2); controls: the stored pre-slice bodies compare different on exactly the moved URLs (all three tenants), and the build's bodies with the element cut out on exactly the R1 URLs (the identity subjects commerce and content; the catalog tenant's `/category/floors` payload rows vary between builds) |
| `cm1-catalog-product` `cm1-catalog-listings` `cm1-catalog-showcase-stale` `cm1-catalog-showcase-dom` `cm1-catalog-cart` `cm1-catalog-sitemap` `cm1-catalog-feed` | **cat-mode-1, the catalog surface rows** (spec § 3.2, § 3.3): on a `catalogMode` tenant no price, currency, availability or Buy text and no `offers` on the product page, shop, category, search, legacy pages and `categoryShowcase` — also for a product that still holds legacy price, tier and Paddle data; the variant presenter renders the 3-option fixture group and the attributes (none under commerce); a showcase whose lookup misses and whose authored prefetch is stale emits no price or overlay and its payload carries display fields only (commerce = positive control); the imageless product's legacy by-ID page has no main `<img>`, JSON-LD `image` or `og:image`; the showcase's browser fallback, rendered into jsdom in a child process (`cm1-showcase-dom.mjs`, a committed test; `jsdom` is a declared renderer devDependency), emits none under `_catalogMode` and both without it; `/cart` and `/checkout` take the not-found handoff to `404`; the sitemap lists the catalog products and category; the OpenAI feed is `404` |
| `cq1-quote-ro` `cq1-quote-channels` `cq1-bars-fallback` `cq1-bars-own` | **cat-quote-1, "Cere ofertă" and the contact channels** (`docs/slices/cat-quote-1-impl.md`; fixtures `LOC1.roCatalog` with all three channels and `CQ1`, requests `CQ1_REQUESTS`, before side `locale-1/quote-1/before/`): on the RO catalog copy's product pages the button above the presenter, the native `<dialog>` (closed in the server HTML) with its Romanian texts and the three hrefs (`tel:` without spaces, `wa.me/<digits>?text=`, `mailto:` with subject = title and body = the message), the low-key interest link after the presenter, the RO texts and the title + absolute URL in the payload; e-mail only → one `mailto` action; an empty `contactChannels` → no button and the page byte-equal to `29a2282` but for CQ1-INTEREST-LINK, the CVG1-GALLERY gallery change (listed in `locale-1/variant-gallery-1/expected-diff.json` `cq1RoNone`) and the CDL2-INTEREST-PATH change (listed in `locale-1/cdl-2/expected-diff.json` `cq1RoNone`; control: without it the page is reported) (positive control: the copy with channels differs); a shop whose Top Bar / Commerce Bar / Quick contact own values are empty shows the channels (server HTML; `29a2282` did not), a shop whose own values are set is byte-equal to `29a2282` (positive control: the fallback shop differs) |
| `ct1-editorial` `ct1-no-shadows` `ct1-footer-width` | **cat-theme-1, the theme details** (`docs/slices/cat-theme-1-impl.md`; fixtures `CT1` — each with a `locale`, so not an en-US subject — requests `CT1_REQUESTS`, before side `locale-1/theme-1/before/` from `0865ac6`, which ignores every new field): `ct1-editorial` — a catalog copy with EVERY new theme field set renders each, and each asserted string is absent from its `0865ac6` capture: the font request (`400;700` ∪ the listed weights, ascending, on all three families incl. the nav font), `:root` (`--font-nav`, muted text, border and input hairline colours, `--section-gap`), the heading-weight, no-shadow and arrow rules, the header's 3 px primary top border, the nav-font class, the arrow marker on exactly the two nav links and the contact button, the footer on the surface colour at 1440 px, the section gap on the content-page and listing wrappers, landscape cards with the first category's name on every card, the 50 % spec table with hairlines, and the page's stylesheet holding every new class (Tailwind compiles only names written in the scanned files); the header's 1920 class name was already emitted at `0865ac6` (a pass-through string) — what is new is its compiled rule. `ct1-no-shadows` (round 2) — on a `/hero` page with a cover hero (not in `before/`), every class whose compiled rule sets and paints a shadow variable (`box-shadow` / `filter`) must have it forced by the editorial block (`--tw-shadow`, `--tw-drop-shadow`); the same evaluator reports the round-1 rule and the default-shape control tenant; rings are untouched. `ct1-footer-width` — a site with ONLY `footer.contentMaxWidth` (1600 px): footer at 1600, header at its default `max-w-7xl`, and the page byte-equal to `0865ac6` (CM1-A1 + the resolved payload) but for the footer width (one listed category-3 entry, HTML and payload), with a positive control |
| `bpf1-footer-colours` `bpf1-footer-background-only` | **bulk-purge-footer-1, the footer colours** (`docs/slices/bulk-purge-footer-1.md`; fixtures `BPF1` — each with a `locale`, so not an en-US subject, and in no `before/` capture; the running build only): `bpf1-footer-colours` — a default-shape site with `footer.backgroundColor` and `footer.textColor`: the `<footer>` opening tag carries exactly `background-color` and the two re-declared text variables (`--color-foreground`, `--color-muted-foreground`), every footer text kind is inside it and every text-colour class there is one of `text-foreground`, `text-muted-foreground`, `hover:text-foreground`, whose compiled rules read those variables (so the colour reaches every text, hover included); the payload carries the same `style`. `bpf1-footer-background-only` — an editorial site with only `footer.backgroundColor`: the opening tag carries only the background, no text variable (HTML and payload), today's text classes, and the footer's content markup is identical to the both-colours tenant's. "Absent → today's bytes" is proven by the `loc1-*`, `cq1-*` and `ct1-footer-width` rows |
| `hc1-header-colours` `hc1-header-invalid` `hc1-payload-controls` | **header-colours-1, the header colours** (`docs/slices/header-colours-1.md`; fixtures `HC1` — three copies of the CM1 commerce tenant; the running build only; twins differ by key fields and `header` colours). `hc1-header-colours` — both colours set: the `<nav>` opening tag carries `--color-background` and the two text variables, the compiled utilities read them, the HTML equals the twin's byte for byte but for the `<nav>` tag, and the payload with its one `colorStyle` prop removed equals the twin's resolved. `hc1-header-invalid` — invalid stored colours are ignored: HTML byte-equal, payload equal resolved. The payload comparison (`hc1Resolved`: `resolveFlight` with `importRows`, no CM1-A1 mask) removes the row labels, which React gives in async order, and nothing else; each import row is compared by its module id, chunk list and export name (**serving-row-order-1**, `docs/slices/serving-row-order-1.md`; F-SERVING-ROW-ORDER). `hc1-payload-controls` proves it on the twin's real payload: two import rows with their labels exchanged compare equal (and unequal as sorted rows); a changed text, a removed referenced row, a `colorStyle` prop left in, and a changed asset path, build id, footer year, root-segment list, import-row module id, chunk list or export name each compare unequal |
| `cc1-category-content` `cc1-category-no-content` | **category-content-1, a category's own blocks** (`docs/slices/category-content-1.md`; fixtures `CC1` — copies of the CM1 catalog and commerce tenants, each with a `locale`, so not an en-US subject, and in no `before/` capture; the running build only; twins differ by key fields and the category's `blocks`): `cc1-category-content` — on the catalog category `cf1-many` (page 1, `?page=2`, the twin's first filter link) and the commerce category `rugs` (page 1, `?page=2`) the page's `<main>` equals its twin's but for ONE `<div class="mb-8" data-category-content="true">` right after the title block; it holds the paragraph and the server-prepared block (catalog: a `categoryShowcase` of `floors` with its products, no price/currency/stock text, `_catalogMode` in the payload; commerce: a `postGrid` with the tenant's posts); page 1 and page 2 list 24 and the other 6 products with the same section. `cc1-category-no-content` — `blocks: []` (catalog) and a non-array (commerce) on page 1 and 2: page 1 HTML byte-equal to the twin, page 2 (a dynamic render: Next streams its metadata tags into or after `<head>` by timing, EXECUTED) `<main>` byte-equal, payload equal under `maskBody` + `resolveFlight` (Next numbers rows in async order: equal twins carried different row ids, EXECUTED), with a positive control (a category with blocks differs). "Absent → today's bytes" is proven by the `cm1-*` and `loc1-*` rows (no fixture category of theirs has `blocks`) |
| `cdl2-moved-address` `cdl2-partial-prefixes` | **cdl-2, the path settings** (`docs/slices/cdl-2.md`; design `docs/slices/catalog-data-labels-1.md` § 7, § 14). `cdl2-moved-address`: `preCdl2Address` maps exactly `/checkout/confirmation` (± query) to `/checkout/confirmare` (nine other paths unchanged — the negative controls); the six `before/` captures that record a `requestedPath` are `7bd3d51` confirmation pages, not tracking pages; on the running build the old address answers as an order tracking page ("Order Not Found" for the order id `confirmare`; the accepted effect). `cdl2-partial-prefixes`: the fixture `CDL2.partial` (a catalog copy with a `locale`, so not an en-US subject, storing only `{ interest: "/lista-mea" }` — the object Settings saves on a tenant that stored none) routes `/product/oak-plank`, `/shop` and `/category/floors` (200; on `7bd3d51` each was the not-found handoff, EXECUTED in the record), serves the interest list at `/lista-mea` and links its header widget there (desktop and mobile, HTML and payload), and `/my-list` is not its list page (307); control: the en-US catalog subject (no stored interest) serves its list at `/my-list` and `/lista-mea` is a 307 |
| `loc1e-html-lang` `loc1e-404-document` `loc1e-category-controls` `loc1e-cache-headers` | **locale-1e, `<html lang>` per tenant** (`docs/slices/locale-1e.md`; `app/[siteId]/layout.tsx` is the root layout, `app/not-found.tsx` the root 404 boundary): every 200 HTML page of the RO copies `loc1-ro-*` opens `<html lang="ro">`, every en-US subject page and the `LOC1E` en-GB and malformed-locale (`"123"`) homes `<html lang="en">` (literals, not the helper). `loc1e-404-document`: the 404 landings of a known tenant, the RO copy and a missing tenant (`LOC1E_404_REQUESTS`) each equal one of the d9999d2 `__next_error__` shell variants in `locale-1/1e/before-404/` (minus the category's stylesheet preload) with a payload moved by category 4, whose root 404 boundary is exactly `<html lang="en"><body class>` + Next's 404 UI. CI infers the rendered 404 document from the payload; the browser evidence (headless Chromium) is recorded in `docs/slices/locale-1e.md` § 5, not automated. `loc1e-category-controls`: the refusals of category 4 on real pages (23 since `cat-quote-1`, whose F-CQ-3 correction made a consistent stylesheet rename — what a new client build does — a positive control; texts, `lang`, links and scripts added or removed; CHANGED URLs that CM1-A1 masks — the `[siteId]` script `src`, the payload and head stylesheet `href`, the root-layout script in the head — caught by the category's raw half; a style preload removed on a 200 page; a shell missing another href or two preloads). The error shell is identified by its raw `__next_error__` response, never by a URL list. `loc1e-cache-headers`: status, `cache-control`, `content-type` and `vary` of every request of `EN_US_REQUESTS`, `LOC1_REQUESTS` and `LOC1E_PROBE_REQUESTS` equal `locale-1/1e/before-headers.json` (from `d9999d2`, each URL requested twice there); bound mutation: one changed field is reported. Since `next-patch-1` (operator rulings R-NP1-F1 rule 3 and R-NP1-F2, `docs/slices/next-patch-1.md`): the root-layout script that category 4 requires in the AFTER head is named by the current build — `cm1-byte-identity.mjs` `readRootNotFoundScript`, the root 404 boundary's JS entry in the client-reference manifests, carried on the after set as `rootNotFoundScript` — never the stored name (that pinned the content hash of a chunk of Next's own client code), fail closed (three controls in `loc1e-category-controls`); the before head is checked with the before payload's name. `loc1e-cache-headers` has one named, version-explicit allowance, `ROUTE_HANDLER_VARY_16_4_6`: on the four `[siteId]` route handlers only (checked against the build's `app-path-routes-manifest.json`) and only on next ≥ 16.4.6, `vary` may gain exactly `, Accept-Encoding` (Next 16.4.6 compresses route-handler responses under `next start`; 24 responses on six hosts); controls: another added token, and the token on a page, are reported. Runs last in the `next`-only block |
| `np1-bootstrap-mask-controls` `np1-bootstrap-chunks` | **next-patch-1, framework chunk names** (`docs/slices/next-patch-1.md`; operator ruling R-NP1-F1 = A; amendment CM1-A3, `docs/slices/catalog-mode-1.md` § 8.21): Turbopack's `<script id="_R_">` bootstrap names the framework chunks by content hash without the `/_next/` prefix, so CM1-A3 masks each `static/chunks/<name>.js` token inside that element only (`maskBody`, count `bootstrapChunks`). `np1-bootstrap-mask-controls`: every token renamed compares equal (positive), and one token more or fewer, a non-token byte inside the element, and a renamed token outside it are each reported by both comparators (`maskBody`, `checkExpected`). `np1-bootstrap-chunks` (resource identity, current build; the LAST `next`-target row): for every document the suite serves — every response of the run, from the journal of `harness.mjs` `request`, the suite's only HTTP client (`servedResponses`), read AFTER the row's controls and again until it stops growing (`bootstrapChunkProblemsOfJournal`: the check's own probes add responses; fail closed after 10 passes) — every listed chunk is in `.next/static` and answers 200 at `/_next/static/chunks/<name>.js`; a plain GET without the element where its stored baseline (`locale-1/cdl-2/before/`, `1e/before-404/`) has one fails; controls: a chunk removed from a COPY of the static output, a chunk the build does not have (file and non-200 answer) in a served document of each of HC1, CC1, SL1A and BPF1, a missing element, a document added after the first read, a journal that keeps growing |
| `sched1g-preserve` `sched1g-root-sibling-controls` `sched1g-g1` `sched1g-g2` `sched1g-g3` `sched1g-selectors` `sched1g-g4` `sched1g-g5` `sched1g-not-found` `sched1g-g6` `sched1g-g7-server` `sched1g-g8` `sched1g-proxy-inputs` | **sched-1g2, the hosted booking pages** (`docs/slices/sched-1.md` § 10.1, § 17.3 rows G1-G8; `docs/caching-architecture.md` § *Booking pages*; fixtures `SCHED1G`, each tenant with a `locale`, in no `before/` capture): existing pages keep the committed baseline — with the ONE listed difference SCHED-1G2-ROOT-SIBLING (`cm1-byte-identity.mjs` `rootSiblingAllowance`: the root `[siteId]` descriptor's static-sibling list may be `["%5Fbook","api"]` where the baseline has `["api"]`; ten mutations — another sibling, `api` removed, another order, the list in another segment, the text outside the payload, one other byte — each compare different in both comparator families) — and near-miss paths keep their old code path; `?service` reaches the flow (absent, valid, repeated, empty, malformed) and `?course` is not read (SCHED-GROUPS-REMOVE-1); `/_booking…` (tenant host) and `/_site/<id>/_booking…` (preview host) are served by `app/%5Fbook/[siteId]/`, never stored, no twin, no preview cookie; `?frame=1`/`?lang=` reach the page (absent, malformed, repeated fall back); the session cookie changes nothing (compared by meaning: status, cache headers, visible text, scripts, components — the bytes vary with streaming even without a cookie); `/_book…` in every spelling → the middleware 404; a path no booking page serves → a force-dynamic 404; no tenant script (reCAPTCHA only on the book page, none on manage, `Referrer-Policy: no-referrer` there); the manage page answers the same by meaning on two GETs (the g4 oracle, ruling SCHED-1G3-G7-ORACLE = A; byte equality is invalid for a streamed page) and GET is refused on the write ops; the reCAPTCHA key pair; every proxy input absent / valid / malformed. The suite has no booking backend: a valid proxy request answers `503 unavailable` at the forward step; forwarding itself is `test/unit/sched-1g-proxy.test.ts` |
| `sched1g3-switch` `sched1g3-noindex` | **sched-1g3, closing the booking pages** (`docs/slices/sched-1.md` § 25; `docs/caching-architecture.md` § *Booking pages*; fixtures `SCHED1G.off` (`schedulingEnabled: false`) and `SCHED1G.unset` (no attribute), each with a home page so its host is wired; `studio` and `oneKey` store the switch on): `sched1g3-switch` — scheduling off (both fixtures) or no tenant record → the book page and the manage page answer the tree's HTML 404 without a booking component, the feed its one `404 linkNotValid`, all never stored, on the domain host and on the preview form (`/_site/<id>/_booking…`); an unknown domain host is the middleware's 404; the API op of an off tenant still reaches the forward step (the backend owns its `403 notAvailable`); on → book and manage 200 with their component, the feed reaches the forward step. `sched1g3-noindex` — the book and manage pages, on the domain and the preview form, answer `X-Robots-Tag: noindex, nofollow` (set by `middleware.ts` `bookingRewrite`) and carry `<meta name="robots" content="noindex, nofollow"/>` once; an API op and the feed have no such header; preservation control: existing tenants' non-booking responses (home, `/about`, a preview page, the near-miss `/_bookingx`, `sitemap.xml`) carry neither the header nor a `noindex` meta; `sitemap.xml` lists the home page and no `_booking` / `_book` / `%5Fbook` address. Negative control EXECUTED in the build record: with the switch check removed and the book page's robots meta removed, exactly these two rows fail |
| `lang1b-segment` `lang1b-html-lang` `lang1b-texts` `lang1b-segment-unlisted` `lang1b-tilde-host` `lang1b-dyn-leak` `lang1b-gate-unknown` `lang1b-purge` `lang1b-one-language-identity` `lang1b-langs-malformed` | **lang-1b, the language segment** (`docs/slices/lang-1.md` § 7, § 8.1, § 8.2, § 9.2, § 11; `docs/caching-architecture.md` § *Language segment*; fixtures `LANG1B`, each tenant with a `locale`, in no `before/` capture): an address under a listed prefix is rewritten to `<host>~<l>` and stored under that key (MISS → HIT), a default or unlisted prefix keeps `<host>`, a percent-encoded first segment decides as the page body receives it (an encoded slash stays encoded: `/ro%2Fdespre` renders the page stored at `/ro%2Fdespre`, default language, with no `~ro` — revision 1); content pages ending with a handler name (`/ro/openai-feed`, `/ro/sitemap.xml`, `/ro/robots.txt`, `/ro/llms.txt`) follow the language rules on all branches; `<html lang>` and the texts (layout: footer and cookie texts; `SitePage`: the share bar) follow the page language, the tenant's default-language overrides only on default pages; by-id paths get `<id>~<first>` without a tenant read and the layout keeps it only when listed; a host, `x-forwarded-host` or by-id id carrying `~` (literal, `%7E`, `%257E`, five and six rounds of `%25`, mixed with a malformed escape) → `404` no-store before any gate read or render, `/_booking` on such a host is A3's (gate → 404); a leaked `/<id>~ro/_dyn/…` → `308` to `/_site/<id>/…`; a failed gate read (`failHostGate`) sends a language-shaped path to the twin (no-store, nothing stored) and keeps `/about` on the fail-open ISR route; `POST /api/revalidate` (with the constructed `REVALIDATION_SECRET`) makes a `~ro` entry a MISS and refuses a `~` domain; a one-language tenant gets no `~` segment or key; a `languages` stored as a string gives the one-language twin's bytes (HTML; payload by `resolveFlight`). Row `(c)` keeps its meaning; the stub identifies the gate by its projected query (`SK, languages`) |
| `lang1c-hreflang` `lang1c-hreflang-home` `lang1c-hreflang-member-invalid` `lang1c-same-language-pair` `lang1c-set-missing-item` `lang1c-member-not-owner` `lang1c-no-set` `lang1c-key-malformed` `lang1c-pagination` `lang1c-default-subtag-listed` `lang1c-language-removed` `lang1c-language-readded` `lang1c-sitemap` `lang1c-sitemap-identity` `lang1c-menu` `lang1c-menu-fallback` `lang1c-menu-malformed-entries` `lang1c-switch` `lang1c-switch-identity` | **lang-1c, alternates, sitemap, menus, switch** (`docs/slices/lang-1.md` § 6.2, § 8.3–§ 8.6, § 11; `docs/caching-architecture.md` § *Alternates, sitemap and switch*; fixtures `LANG1C`, each tenant with a `locale`, in no `before/` capture): a content page's head lists one `hreflang` per listed member of its set + `x-default` (public URLs on the tenant's domain; `/` for the default-language home member); Draft, Archived, missing-page, stale and malformed-SK items are skipped, a same-language pair and a listed default subtag leave that value out, a key `""` or a number is no key, a page in no set has none, all members are read over many query pages (`pageQueries`); a language-list edit of the tenant record (`putItem`) moves `/ro/…` pages to the default language and back with no other write; the sitemap carries `<xhtml:link>` alternates for listed members only and every fixture tenant's sitemap equals the `d940fc1` capture (`lang-1c-sitemap-before.json`); an extra-language page shows its own menu and footer lists, else the default lists, and the read rule's malformed entries are dropped; the switch is in the server HTML of a language tenant (two copies, own-language names, homes, `aria-current`, the preview form of the menu links) and absent from one-language tenants |
| `lang1d-extra-de` `lang1d-extra-fr` | **lang-1d, the German and French packs** (`docs/slices/lang-1.md` § 8.2, § 11, § 12; ruling LANG1-PACK-NOOP = B; fixture `LANG1C.multi`, unchanged): the `de` page `/de/uber` and the `fr` page `/fr/page` show the registered pack's texts — layout: footer copyright and cookie headline; `SitePage`: the share label — and no English text of those keys, with `<html lang="de">` / `"fr"`. Precondition in each row: the resolver selects that pack (a missing registration resolves English and fails the row) |
| `iso1`…`iso4` | **not contract rows** — the suite's own isolation, which every row above depends on for its meaning. See *Credential-free* below |

Every *absence* assertion (`no 404 stored`, `no entry for the failed render`) is paired with
a **positive control** using the same detector, so a silently-broken detector fails the suite
instead of passing it. Same reason the `ddb-stub` reports `unhandled` reads and the suite
asserts that list is empty: a stub that invented absence would be the very defect
`CACHE-1-D4` removed from `lib/dynamo.ts`.

## How it runs

`next build` → `next start` on an ephemeral port → sequential HTTP requests, with
`AWS_ENDPOINT_URL_DYNAMODB` pointed at an in-process stub. This is the recipe documented in
`docs/caching-architecture.md` § *Measured serving behaviour*, committed.

- **`fixtures.mjs`** — the DynamoDB items, in the shapes `lib/dynamo.ts` reads back. Hosts
  use the `.test` TLD (RFC 6761 §6.2: permanently non-resolvable). Two isolation tenants
  (`a.serving-contract.test`, `b.serving-contract.test`) serve only the bundle B-rows
  (`opennext-1a` increment 2); no `next`-target row requests them.
- **`ddb-stub.mjs`** — DynamoDB JSON-1.0 responder. Not an emulator: it implements exactly
  the read shapes the renderer emits and answers anything else with a loud error. Control is
  by plain methods on the returned handle — `stats()`, `reset()`, `failContentReads(bool)`,
  `putItem(item)` (an admin edit on that stub's own copy of the fixtures; bundle B-rows),
  `failHostGate(bool)` (the host-gate read fails; row `lang1b-gate-unknown`) and
  `staleTenantRecord(item | null)` (every non-gate read sees `item` for its key — the index-lag model of
  `docs/slices/lang-1.md` § 9.4; bundle row `B-LANG-LIMIT-LIVE-KEY`) and `pageQueries(skPrefix | null, size)`
  (queries whose SK prefix starts with `skPrefix` answer `size` items per response with `LastEvaluatedKey`, the
  paging the fixtures are too small to reach; `stats().pagedResponses` counts them; row `lang1c-pagination`) —
  because the stub and the assertions share one process. (The `cache-1` probe harness used an
  HTTP `/__ctl/…` plane only because its probes were separate shell scripts.) On the
  `bundle` target it also serves the OpenNext tag-cache table (`startDdbStub({ tagTable })`),
  counted in `tagCache`, never in `render`; fault injection stays on the renderer's table.
- **`backend-stub.mjs`** (slice `cmrc-1l`) — a stand-in for the BACKEND API, for ONE route:
  `POST /customer/order-lookup`, answered from the `ORDER#` fixture items with the backend's rule
  (the constructed key, the tenant header, `stored customerEmail === normalizeEmail(email)`, the 17
  `ORDER_VIEW_FIELDS`, else 404 `notFound`). Since `cmrc-1l` the order confirmation and tracking pages
  read their order from the backend, so the rows that request them with an order need it. **Every
  other request is dropped** (the socket is destroyed): for the renderer that is the same as having
  no backend, so the rows that depend on that keep their meaning (`sched1g-*`: 503 at the forward
  step). `journal()` holds route and outcome only; the suite prints its counts at the end
  ("backend stub (…): …"). It is a second, hand-written statement of the lookup rule: it proves the
  renderer side only (the backend's rule: `backend/test/unit/cmrc-1-order-lookup.test.ts`).
- **`harness.mjs`** — build/serve/HTTP helpers, the constructed child environment, the
  `SERVING_TARGET` switch, and `operationInventory` (bundle target). `request()` takes an
  optional `body` and `timeoutMs` and returns `rawHeaders` too.
- **`no-dotenv.cjs`** — the preload that hides `renderer/.env*` from the children, plus the
  journal the isolation assertions read back.
- **`contract.test.mjs`** — the assertions.

`.next` is deleted before the build. `next start` persists on-demand ISR entries under
`.next/server/app/<host>/<path>.{html,meta,rsc}`, and a leftover entry would answer the
suite's first request `HIT` — silently voiding the MISS→HIT row.

### Credential-free

The child processes get a **constructed** environment, not an inherited one. `rendererEnv()`
in `harness.mjs` is the complete list of what `next build` / `next start` can see.

1. **No `...process.env`.** Exactly four OS variables cross over — `PATH`, `HOME`, `TMPDIR`,
   `CI`. An ambient `AWS_PROFILE`, `AMODX_API_KEY` or CI secret cannot reach the renderer, so
   the suite cannot exercise a credentialed path and pass for the wrong reason. Assertion
   `iso1` fails if an unlisted name appears — i.e. if the spread ever comes back.
   Since `cmrc-1l` the SERVING renderer (not the build) has two more constructed variables:
   `API_URL` = the loopback backend stub, and `AMODX_API_KEY` = a fixed test value
   (`RENDERER_TEST_KEY`), which `lib/api-client.ts` takes before it would ask Secrets Manager.
   `iso1` lists both and asserts their values, so an inherited key still fails the row.
2. **`renderer/.env*` is invisible to the children**, two independent ways:
   - `no-dotenv.cjs` makes those paths throw `ENOENT` from `fs.statSync`/`readFileSync`.
     `@next/env`'s loader then takes the branch it already takes on a checkout without the
     file — the only branch CI ever sees. Nothing on disk is touched. The predicate is
     narrow: direct children of `renderer/` whose basename starts with `.env`, nothing else.
   - `__NEXT_PROCESSED_ENV=true` makes `@next/env`'s own `processEnv()` return before its
     merge loop, independently of how the file was read. On its own this is **not** enough
     for the slice's constraint: `loadEnvConfig`'s `statSync`/`readFileSync` loop runs
     *before* `processEnv()`, so the guard stops the merge but not the read.
3. `AWS_ENDPOINT_URL_DYNAMODB` addresses `127.0.0.1`, so no SDK call can leave the host.
   `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` are fixed literals: the SDK needs *some*
   credentials to sign, and the stub ignores signatures.
4. `NEXT_TELEMETRY_DISABLED=1` — the build makes no outbound request either.
5. `next` is run as `node <resolved next bin>`, not through `npx`: a plain Node child is what
   makes a four-entry environment sufficient, and `npx` would reach the network on a cache
   miss.

#### How the hook reaches the whole process tree

`next build` is not one process. It forks build/export workers, and those workers call
`loadEnvConfig` themselves (`next/dist/export/index.js`, `next/dist/server/config.js`). So the
hook has to be delivered by a channel every one of them inherits.

It is delivered in **`NODE_OPTIONS`**, not as an argv `--require`. `fork()` inherits the
parent's `process.execArgv` only when the caller does not supply its own — and jest-worker
always does (`next/dist/lib/worker.js:98-107`), so argv flags are dropped at that hop while
the environment is always inherited. MEASURED outside Next:

| delivery | `fork(child, {execArgv: []})` | `new Worker(child, {execArgv: []})` |
|---|---|---|
| `node --require pre.cjs parent.js` | **not** preloaded | — |
| `NODE_OPTIONS='--require "pre.cjs"'` | preloaded | preloaded |

`iso3` turns that from an argument into a measurement. `no-dotenv.cjs` appends one record per
process it loads into, and one per `.env*` access it refuses, to a journal in `$TMPDIR`;
`iso3` reads the journal back after the real build and boot and asserts the build process,
**at least one process the build spawned**, and the live server are all in it. MEASURED
2026-07-28 on this repo: **14 processes covered, 12 accesses blocked.**

`iso3` also asserts something that does not depend on our journal or our hook at all: `next
build` reports the env files it loaded, itself, as `- Environments: <files>` — printed only
when the list is non-empty (`next/dist/server/lib/app-info-log.js:104`, fed by
`next/dist/build/index.js`). Its absence is the build's own first-party statement.

Both signals are demonstrably live. Re-running the same real build with the hook removed
entirely (2026-07-28, throwaway script, not committed):

| delivery | processes covered | accesses blocked | build printed `- Environments:` |
|---|---|---|---|
| `NODE_OPTIONS` — *what the suite runs* | 13 | 8 | no |
| argv `--require` (revision 1) | 13 | 8 | no |
| no hook | **0** | **0** | **yes** |

The middle row is worth stating plainly rather than quietly dropping: on `next@16.2.12`
revision 1's argv delivery *did* in fact reach the workers, because Next rebuilds each
worker's `NODE_OPTIONS` from `[...process.execArgv, ...NODE_OPTIONS]`
(`server/lib/utils.js#getParsedNodeOptions`). It was correct by accident, through an
undocumented internal of a dependency that `sec-1` has already bumped once. Revision 2 does
not rely on it, and `iso3`/`iso4` fail if the property stops holding.

`iso4` pins the transitive half directly: `@next/env#loadEnvConfig` run one hop deeper, in a
process launched with its own argument vector, must still load nothing. Its **positive
control** points the identical probe at a throwaway directory holding a decoy `.env.local`
and requires `loadedEnvFiles` to fill — otherwise an empty result could just mean the field
stopped being populated. (The decoy's keys still do not reach `process.env`: that is
`__NEXT_PROCESSED_ENV` doing its half, observed live.)

`iso2` remains the narrow version of the same check — `loadEnvConfig` under the suite's exact
environment, one hop. **MEASURED 2026-07-28**, each mechanism removed in turn against the
operator's real `.env.local`:

| `fs` hook | guard | `loadedEnvFiles` | keys injected |
|---|---|---|---|
| ✅ | ✅ | `[]` | 0 — *what the suite runs* |
| ❌ | ✅ | `[".env.local"]` | 0 |
| ✅ | ❌ | `[]` | 0 |
| ❌ | ❌ | `[".env.local"]` | 5, incl. `AMODX_API_KEY` |

Both are load-bearing and they fail differently: the hook stops the *read*, the guard stops
the *merge*. The last row is what this suite did before revision 1.

The suite is additionally self-evidencing: a renderer talking to a real table would find no
fixture tenant and every assertion would go red.

## Why `node:test`

No test framework is installed for this suite, and none is needed: it makes HTTP requests
and reads response headers. There is no module to mock, no DOM, and no TypeScript to
transform (the files are `.mjs`, so `npm run typecheck` and `next build` ignore them).

The reason it is not vitest is the repo's own history. `test-1` had to hand-repair
`package-lock.json` because npm records only the platform variants of native binaries that
resolved on the authoring host, and CI's `npm ci` then failed on Linux
(`docs/TECH-DEBT.md`). Vitest pulls in exactly that family (rollup, esbuild). A suite whose
job is to be green from a bare checkout should not add that risk for a feature it does not
use. `test-3` may still add vitest to `renderer` for pure unit tests — that is orthogonal;
the two can coexist, and porting this file if it ever becomes worthwhile is mechanical.

**Update, `test-3` (2026-07-28): it did.** `renderer/test/unit/` is a vitest suite and
`npm test -w renderer` runs it; this file still runs only under `npm run test:serving`. The
lockfile risk above did not materialise — vitest 4.1.8 was ALREADY in the tree for
`backend`, so the change added a `devDependencies` line to two workspace manifests and
resolved zero new packages (verified: `npm ci --dry-run` against the hand-edited lockfile
in an isolated copy, 1571 packages, exit 0 — the same count as before).

The two suites are kept apart by `renderer/vitest.config.ts`, whose `include` is narrowed
to `test/unit/**/*.test.ts`. Do not widen it: vitest's default glob matches
`contract.test.mjs`, and running this file under vitest would bypass `harness.mjs` — which
is the thing that CONSTRUCTS the child environment. The credential-free claim would then be
asserted rather than measured, which is precisely the failure mode `(iso1)`–`(iso4)` exist
to prevent.

## Deliberate limits

- **Origin only.** No CloudFront, no warm-edge probes — slice non-scope. The cache-key half
  of `H1` (`RSC` header) and `H3` (`x-has-session`) lives in
  `infra/lib/renderer-hosting.ts` and belongs to `cdk synth` assertions (slice `test-4`) and
  to the operator's post-deploy runbook.
- **`next start`, not the OpenNext Lambda bundle** — on the `next` target. `cache-1`
  re-measured every row through the built bundle and found them identical; the committed
  OpenNext harness is the `bundle` target (slice `opennext-1a`, `../serving-bundle/`), run at
  the deploy gate rather than in PR CI.
- **`ProjectionExpression` is ignored by the stub.** Returning extra attributes cannot change
  an assertion here, and honouring it would add a parser with no caller.
- **POSIX only.** `OS_PASSTHROUGH` carries no `SystemRoot`/`ComSpec`, so a Windows host would
  need one line added. macOS (operator) and `ubuntu-latest` (CI) are the demonstrated hosts;
  the entry was not added speculatively.
- **The journal sees a process only if the hook loaded in it.** A Node process that inherited
  neither our environment nor our flags would be invisible to `iso3`(b) — which is why
  `iso3`(a), the `- Environments:` reading, is asserted alongside it: that one comes from the
  build itself and needs no cooperation from us. Closing the gap completely would take an OS
  syscall trace (`dtrace`/`strace`), which needs privileges CI does not have and would make
  the gate non-portable. Not built.
- One build, one server, sequential requests. Measured wall time ≈ 9–10 s.
