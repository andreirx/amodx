# BLOG-SEO-1 — structured data and post marks in the served HTML; two crawler-visible link defects

- **Status:** IMPLEMENTED 2026-12-08 (build 3, after reviews 1 and 2 and the operator rulings) — R1, R2 (as ruled),
  R3, R4 built, uncommitted; operator gates pending. Open Graph `authors` omitted (ruling BLOG-SEO-1-AUTHOR = A); the
  JSON-LD `Article` author is the tenant as `Organization` (ruling after review 2, F-BSEO1-AUTHOR-ID).
- **Track:** site-audit follow-ups (human, 2026-12-08: "Fix what you can fix with the builder"). No plan document.
- **Depends:** none. Baseline `1b03362` (HEAD at the start; working tree clean).
- **Source plan:** none — the operator crawl of 33 pages of a live tenant blog, 2026-12-08 (observations O1–O4 below).
- **Maturity:** PRODUCTION code path (live tenants are served by it); the change is PROTOTYPE until the operator's
  staging fetch (§ 9) passes.

Evidence labels: **OBSERVED** — read in a file at `1b03362` or in a stored capture; **EXECUTED** — a command run in this
slice (command given); **INFERRED** — reasoned, not seen; **NOT RUN** — needs AWS, a deployment or the operator. No AWS
call was made in this slice.

## 1. Purpose / risk retired

A crawler that runs no JavaScript sees no structured data on any page, blog posts look like plain pages, and two link
defects make the crawler report broken links. After this slice: every JSON-LD block is in the server HTML (R1); a page
marked `Article` is an article in its Open Graph data and every post-grid date carries a machine date (R2); `/cdn-cgi/`
is not crawled (R3); a link typed with a capital scheme is external at the two link rewriters (R4).

## 2. Verification of the observations (before any edit, `1b03362`)

| Obs. | Cause in the code | Evidence |
|---|---|---|
| **O1** | `renderer/src/components/SitePage.tsx:425-429` (content page), `renderer/src/components/site-page/product-page.tsx:204` (product page by slug) and `renderer/src/components/ProductByIdPage.tsx:97-101` (product page by id) emit the JSON-LD through `next/script` `<Script>` with the default strategy. On the server that component writes NO element: the RSC payload carries a client element (`$L…` with `id`, `type`, `dangerouslySetInnerHTML`) and the browser inserts the tag after hydration. | OBSERVED: `renderer/test/serving-contract/cm1-byte-identity/baseline/content/about.body` holds `["$","$L1f",null,{"id":"json-ld-schema","type":"application/ld+json",…` in the payload and 0 occurrences of `<script id="json-ld-schema"` in the HTML (`grep -c`, all content and commerce bodies: 0). |
| O1, 4th site | `packages/plugins/src/faq/FaqRender.tsx:23-26` (the `faq` block) already writes a plain `<script type="application/ld+json">` (it imports `Script` but does not use it for the schema), so its tag IS in the server HTML. Its JSON is not escaped: an FAQ answer holding `</script>` closes the element. | OBSERVED (code). |
| **O2** | `renderer/src/components/site-page/metadata.ts:85-95`: `openGraph.type: 'website'` for every content page. `SitePage.tsx:328`: JSON-LD `@type` = `content.schemaType`, else the tenant type on `/`, else `WebPage`; the `Article` branch (`:346-354`) is reached only when the page sets `schemaType: "Article"`. No content page renders a date: `SitePage.tsx` uses `createdAt` only in the JSON-LD; the only visible content dates are the cards of the `postGrid` block (`packages/plugins/src/post-grid/PostGridRender.tsx:152` list layout, `:175` card layout, `toLocaleDateString`) and the comments. | OBSERVED (code). |
| **O3** | `renderer/src/components/SocialShare.tsx:54`: `href={`mailto:?subject=…`}`. Cloudflare's e-mail obfuscation rewrites a `mailto:` link on a proxied domain to `/cdn-cgi/l/email-protection#…`. `renderer/src/app/[siteId]/robots.txt/route.ts:16-18`: a LIVE tenant gets `User-agent: *` / `Allow: /` / blank / `Sitemap: …`; any other status `User-agent: *` / `Disallow: /`; an unknown host `Disallow: /` with 404. | OBSERVED (code); the Cloudflare rewrite is the operator's crawl (not reproducible here). |
| **O4** | Two sites decide internal vs external with `slug.startsWith("http")` (case-sensitive): `renderer/src/lib/routing.ts:38` (`useTenantUrl().getUrl` — paragraph link marks, navbar, commerce-bar account and CTA, cart, account…) and `renderer/src/components/RenderBlocks.tsx:102` (the `basePath` variant given to blocks as `ctaLink`, `buttonLink`, `plans[].buttonLink` and `_getUrl`). `Https://x` fails both tests and gets `/` (and the preview prefix) in front. | OBSERVED (code). |

**Search basis (O1).** `grep -rn -e "ld+json" -e "jsonLd" -e "JsonLd" -e "next/script" -e "application/ld" renderer/src
packages/plugins/src` and `grep -rln -e "ld+json" -e "schema.org" packages/*/src renderer/src admin/src` (tests and
`_MAP.md` excluded), EXECUTED: exactly the four sites above emit JSON-LD. The other `next/script` users
(`FBPixelLoader`, `RecaptchaProvider`, `PaddleLoader`, `Analytics`) load third-party scripts; they are not JSON-LD and
are not changed. A text search, not a compiler query.

**Search basis (O4).** `grep -rn` over `renderer/src` and `packages/plugins/src` for `startsWith("http`, `startsWith('http`,
`^https?:`, `isExternal`, `external`, `"http`, `'http`, `mailto`, `startsWith("/")`, `startsWith("#")`, `target="_blank"`,
`href={`, `_getUrl`, `getUrl`, `useTenantUrl` (EXECUTED). Result: the two sites above are the only code that DECIDES
internal vs external for an authored link (the two "rewriting sites"). Every other emitter either calls the `_getUrl` it
is given (RenderBlocks' function: `hero`, `postGrid` aside, `categoryGrid`, `categoryShowcase`) or passes the authored
text through unchanged — the pass-through emitters of § 4 (R4 boundary). `Navbar.tsx:126` parses an `hreflang`
alternate that `metadata.ts` builds itself (always `https://<domain>`); it is not an authored-link decision. This is a
text search, not a compiler query: a site that builds the test some other way (e.g. `new URL`) would not be found; none
was seen while reading the listed files.

## 3. R2 — how a blog post differs from a page; the rulings

### 3.1 Finding (build 1, OBSERVED at `1b03362`)

1. **No content kind.** `ContentItemSchema` (`packages/shared/src/content.ts:81-131`) has no type or kind field. Every
   stored content item is written with `Type: "Page"` — by the content API (`backend/src/content/create.ts:108`) and by
   the WordPress import for both WordPress pages and posts (`backend/src/import/wordpress.ts:369`; the parser's
   `postType` is used only for the dry-run address report, `:559`, `:670`).
2. **`schemaType`** (optional, nullable enum `Organization | Corporation | LocalBusiness | SoftwareApplication | Person |
   Article | WebPage`) is set by hand in the content editor's "Schema Override" select, where `Article` is labelled
   "Article (Blog Post)" (`admin/src/pages/ContentEditor.tsx:752-765`). The WordPress import does not set it.
3. **`tags`** are free text ("e.g. Blog, Case Study", "Used for filtering Post Grids", `ContentEditor.tsx:582-590`). A
   `postGrid` lists every Published page of the tenant, filtered by one tag when the block names one
   (`renderer/src/lib/dynamo.ts:630-680`, `getPosts`). So "is listed by a post grid" is a property of a grid, not of a
   page, and an untagged grid lists every page. The WordPress import does not set tags.
4. **No post block** and **no visible date on the page.** `SitePage.tsx` shows the title, the share bar, the blocks and
   the comments; `createdAt` reaches only the JSON-LD `Article` branch. The dates a visitor sees are on the `postGrid`
   cards of the LISTING page (and on comments).

Build 1 stopped R2 with `DECISION_REQUIRED BLOG-SEO-1-POST-RULE` (options A schemaType, B tag, C grid, D content kind).

### 3.2 Operator rulings after review 1 (2026-12-08)

Made under the human's standing rule of 2026-11-27 (the operator applies its reviewed recommendation and records it; the
human is told and may overrule). Recorded with the operator's wording:

- **BLOG-SEO-1-POST-RULE = "post = `schemaType` is `Article`" (the builder's option A), plus the grid date.** R2 is
  amended to exactly this:
  - A content page whose effective schema type is `Article` gets `openGraph.type = 'article'` with `publishedTime`
    (`createdAt`), `modifiedTime` (`updatedAt`, else `createdAt`) and `authors` when `content.author` is set. Its
    JSON-LD is the existing `Article` branch, unchanged.
  - Every other page keeps today's metadata and JSON-LD byte for byte. The clause "Article when the page sets no
    `schemaType`" is WITHDRAWN. No visible date is added to a post page (that is a design change, not this slice).
  - The post-grid card date (the only visible post date) becomes `<time dateTime="ISO">` with the same visible text and
    the same classes; find the emitter, state its file:line.
  - Date taxonomy, one test each, for the metadata and for the grid card: absent → the date marks are omitted; valid →
    emitted as ISO 8601; malformed → omitted, never "Invalid Date" (if today's card prints "Invalid Date" for a
    malformed value, omit the `<time>` wrapper's `dateTime` and keep today's visible text; say what you chose).
  - Why not the other options: a tag rule or a grid rule guesses; a content kind crosses shared/backend/admin and is a
    later slice if the human wants it (add ROADMAP row `content-kind-1`, `PROPOSED`, one line).
- **Finding 1 (R4 pass-through links) — R4 is amended, not extended.** The defect observed is that a mixed-case
  `http(s)` link was turned into an internal path. The guarantee is: at the two rewriting sites such a link is external
  and its scheme is written in lower case. Emitters that pass an authored `href` through unchanged (carousel, gallery,
  footer, commerce bar, popup) already produce a working external link; they are out of scope. State this boundary in
  the slice record and list those emitters as "pass-through, unchanged".
- **Finding 2 (captures) — the derivation method is the acceptance boundary.** Stored historical sets stay immutable;
  `blog-seo-1-expected.mjs` derives the expected bytes; no mask is widened. Add to § 11 of the slice record an exact
  per-set inventory: every moved response (set, URL), and for each KIND of moved line one full before/after pair. The
  new grid `<time>` lines join the same derivation and the same inventory.
- **Finding 3 — rename** `externalHref` to `hrefWithoutTenantPrefix` (or a name that states its real contract);
  behaviour and tests unchanged.
- **Finding 4 — deploy and rollback text.** Name the mechanism (`./deploy.sh <env>` of the one stack; rollback = deploy
  of the previous commit), distinguish CloudFront-retained responses from build-id-scoped ISR data (cite
  `infra/lib/renderer-hosting.ts` and the cache runbook you found), and state the cache action and the served-response
  checks (view-source of a page shows the `ld+json` element; `robots.txt` line) that end a deploy and a rollback.

### 3.2b Operator rulings after review 2 (2026-12-08)

Same authority wording as the rulings after review 1. Recorded with the operator's wording:

- **BLOG-SEO-1-AUTHOR = A: Open Graph `authors` is omitted.** The clause "and `authors` when `content.author` is set" of
  the earlier ruling is WITHDRAWN: no demonstrated writer stores a public name in `content.author`.
- **F-BSEO1-AUTHOR-ID is fixed in this slice (authorized here).** The human will set "Article" on the live posts as the
  next step, so the existing JSON-LD `Article` branch must not print an internal identifier as the author's name.
  Change exactly that one value: `"author": { "@type": "Organization", "name": config.name }` (the tenant's public
  name; the tenant is the publisher of its own pages). `content.author` is no longer read for public output. Nothing
  else in the JSON-LD changes. Tests: an Article page whose `content.author` is an id-like value never shows that value
  anywhere in the served HTML or metadata (assert over the HTML string, including the flight payload if the content
  item is serialized there — if it IS serialized there, report it as a finding with file:line and do not widen the
  slice to remove it without saying so); the author name equals the tenant name. Captures: an Article fixture page, if
  one exists, joins the derivation and the inventory. ROADMAP: one PROPOSED row `author-name-1` (a public author display
  name per page; then `article:author` and a `Person` author).
- **F-BSEO1-AUTHOR-EVIDENCE — correct the slice record** exactly as the reviewer asked: the demonstrated current writers
  of `content.author` (the Cognito subject from the content API; the importer marker) apart from unknown legacy data;
  no claim that a service key id can be stored unless you show a route that permits it; omission of `authors` is
  described as "avoids one more public copy", and the JSON-LD change above is described separately.

### 3.3 What builds 2 and 3 did with the rulings; the author evidence

- **Post rule.** One function `effectiveSchemaType(page, tenant, slugPath)` (`site-page/metadata.ts`) gives the JSON-LD
  `@type` (SitePage) and decides "post" for the metadata, so the two cannot disagree. On `/` the tenant's type counts
  (default `Organization`), so a tenant whose type is `Article` has an article home; an explicit page type wins.
- **Dates.** `isoDateOf` (`metadata.ts`) and `postDate` (`PostGridRender.tsx`): a value is a date when it is a string
  and `Date.parse` gives a finite number; it is written as `new Date(v).toISOString()`. `modifiedTime` = a valid
  `updatedAt`, else a valid `createdAt`, else omitted.
- **Grid card, my choice for absent and malformed:** the `<time>` element is NOT written at all (not a `<time>` without
  `dateTime`): the card keeps today's markup byte for byte — the card layout's `<span>Invalid Date</span>`, the list
  layout's bare text — because a `<time>` without `dateTime` would mark "Invalid Date" as a time. Valid: the card
  layout's `<span>` becomes the `<time dateTime>` (the span has no classes); the list layout keeps its
  `<div class="mt-1 text-xs text-muted-foreground">` and holds the `<time>` inside it (a `<div>` → `<time>` swap would
  make the block an inline element and drop its top margin).
- **What `content.author` holds (corrected by F-BSEO1-AUTHOR-EVIDENCE; OBSERVED in code unless labelled).**
  Demonstrated current writers:
  1. the content API, `POST /content`: `author: auth.sub` (`backend/src/content/create.ts:20,106`) — for a signed-in
     admin user the Cognito subject (a UUID). The same handler is also reachable with the master API key: the
     authorizer gives `sub: "system-robot"`, `role: "GLOBAL_ADMIN"` (`backend/src/auth/authorizer.ts:134-139`), and
     `requireRole` admits `GLOBAL_ADMIN` for every handler (`backend/src/auth/policy.ts:39`), so such a page stores
     `system-robot`. (Who calls with the master key — e.g. the MCP server's `x-api-key`, `tools/mcp-server/src/index.ts:51`
     — is deployment configuration: INFERRED, not checked.) `PUT /content/{id}` does not change `author`.
  2. the WordPress import: `author: "wordpress-importer"` (`backend/src/import/wordpress.ts:369,496`).

  A service key cannot reach this writer: `POST /content` is not in the service-key route table
  (`backend/src/auth/policy.ts:15-20`); the authorizer denies a route absent from it and `requireRole` denies a SERVICE
  caller without a scope. Build 2's claim that `service:<keyId>` can be stored was wrong and is withdrawn. Apart from
  these writers, items written by older code (unknown legacy data) may hold anything; nothing here shows what.
  No demonstrated writer stores a public name.
- **Open Graph `authors` — omitted (ruling BLOG-SEO-1-AUTHOR = A).** Omission avoids one more public copy of that value;
  on its own it did not stop the value from being published, because the JSON-LD `Article` branch printed it
  (next item). Build 2 held this sub-clause on `DECISION_REQUIRED BLOG-SEO-1-AUTHOR`; review 2 and the operator closed it.
- **JSON-LD `Article` author — the tenant (ruling after review 2, F-BSEO1-AUTHOR-ID).** Before: `"author": { "@type":
  "Person", "name": content.author || config.name }` — a published user id or importer marker on every `Article` page.
  After: `"author": { "@type": "Organization", "name": config.name }` (`SitePage.tsx`, Article branch). Nothing else in
  the JSON-LD changes. `content.author` is no longer read for public output: the renderer's only other reader is the
  comment in `metadata.ts` (search basis: `grep -rn -e "\.author\b" -e "author:" renderer/src packages/plugins/src`,
  tests and `_MAP.md` excluded; the `testimonials` hits are a block field `item.author`, not the content item).
  **Is the content item serialized into the flight payload?** No (OBSERVED in code, and EXECUTED in a test):
  `SitePage` passes to client components only `content.title`, the canonical URL, `content.nodeId`,
  `content.commentsMode`, `content.blocks`, the theme override and fixed strings — never the content item itself or
  `author`. The test `an id-like content.author is in no public output` serializes the whole React element tree that
  `SitePage` returns (every prop that the flight payload carries for this page), the server HTML and the metadata, for
  a UUID, `system-robot` and `wordpress-importer`: none contains the value. A mutation run with the old line put back
  made it fail (EXECUTED, § 11.5). No fixture page sets `schemaType`, so no capture line moves (§ 8).

## 4. Scope (as built)

- **R1.** The three `next/script` JSON-LD emitters write a plain `<script type="application/ld+json">` element (ids kept:
  `json-ld-schema`, `product-schema`), so the element is in the server HTML. The JSON object is unchanged (except the
  ruled `Article` author, R2 below). In all four
  emitters (also `FaqRender`) the serialized text is `JSON.stringify(x).replace(/</g, "\\u003c")`: `<` becomes the JSON
  escape `\u003c`, which parses back to `<`, so content text cannot close the element.
- **R2 (as ruled, § 3.2-3.3).** `metadata.ts`: a page whose effective schema type is `Article` → `og:type article`,
  `article:published_time`, `article:modified_time` (each only when the date is valid); no `authors` (§ 3.3). The JSON-LD
  `Article` author is the tenant as `Organization` (§ 3.3). Every
  other page: today's object. JSON-LD unchanged. `PostGridRender.tsx` (list layout `:163`, card layout `:186` after the
  edit; `:152`, `:175` before): a valid `createdAt` → `<time dateTime="<ISO>">` around today's text.
- **R3.** `robots.txt` of a LIVE tenant: `Disallow: /cdn-cgi/` is added to the `User-agent: *` group, after `Allow: /`.
  Every other line is kept. The non-LIVE answer (`Disallow: /`) and the unknown-host answer already exclude `/cdn-cgi/`
  and are not changed (local decision, § 7).
- **R4 (as amended).** Guarantee: at the two rewriting sites (`useTenantUrl().getUrl`, `routing.ts`; RenderBlocks'
  `basePath` function) a link whose scheme is `http:` or `https:` in any letter case is external and is written with the
  scheme in lower case. One pure function `hrefWithoutTenantPrefix` (`renderer/src/lib/routing.ts`) is that rule for
  both: it returns the href to emit without the tenant prefix (an http(s) link with the scheme lower-cased; a text that
  starts with `http` but has no such scheme, e.g. `http-guide`, unchanged as before), or `null`, and then the site's
  internal path rule runs unchanged.
  **Boundary — pass-through, unchanged** (they write the authored `href` as stored; a browser reads `Https://x` as an
  absolute address, so the link works; its scheme keeps the author's letter case):
  `packages/plugins/src/carousel/CarouselRender.tsx:113-114` and `:146` (both card presentations);
  `packages/plugins/src/gallery/GalleryRender.tsx:115`; `renderer/src/app/[siteId]/layout.tsx:287` (footer links),
  `:296`, `:299`, `:302`, `:305` (legal links), `:459` (footer columns); `renderer/src/components/CommerceBar.tsx:155`
  (social links); `renderer/src/components/PopupManager.tsx:188` (popup CTA);
  `packages/plugins/src/lead-magnet/LeadMagnetRender.tsx:93` (download link).

## 5. Non-scope (binding, from the packet)

No infra/CDK change; no backend change; no new content field or admin control; no change to titles or descriptions;
no change to the sitemap; no edit of tenant content; no change to `SocialShare.tsx`; no visible date on a post page; no
change to the pass-through emitters (§ 4). Pre-existing link quirks pinned, not fixed (§ 7, F-BSEO1-MAILTO).

## 6. Architectural boundaries

- Plugin split entry: `FaqRender.tsx` and `PostGridRender.tsx` change inside their own render files; no new import across
  plugins/renderer.
- Serving contract: `SitePage.tsx` and `metadata.ts` stay free of dynamic APIs (pure functions of stored data). The new
  elements are server-rendered static markup; no client component is added (one is removed from the three pages:
  `next/script`).
- No DynamoDB access change, no tenant data path, no shared-schema change.

## 7. Deviations, local decisions and findings

- **`authors` omitted** (ruling BLOG-SEO-1-AUTHOR = A, § 3.2b); the build-2 decision is closed.
- **No JSON-LD helper** (packet item 7). Inline `JSON.stringify(x).replace(/</g, "\\u003c")` at four sites. A shared
  helper would need an export from `packages/shared` (the fourth caller is a plugin, which may not import the renderer)
  for one line; inline is smaller and the four HTML tests cover each site.
- **Abstraction record:**
  - `hrefWithoutTenantPrefix(slug)` (`routing.ts`, renamed from `externalHref` by finding 3) — pure function; users:
    `useTenantUrl().getUrl` and RenderBlocks' `basePath` function; axis: none — it removes a rule duplicated at two
    sites that R4 requires to agree; rejected: editing both `startsWith("http")` lines in place.
  - `effectiveSchemaType(page, tenant, slugPath)` (`site-page/metadata.ts`) — pure function; users: `SitePage` (JSON-LD
    `@type`) and `buildSitePageMetadata` (the post rule); axis: none — one rule that the ruling ties to both outputs;
    rejected: a second copy of the three-way expression in `metadata.ts`.
  - The date validity test is written twice, locally (`isoDateOf` in `metadata.ts`, `postDate` in `PostGridRender.tsx`):
    one line each, in two packages; a shared export for it was rejected (a new `packages/shared` surface for one line).
- **robots non-LIVE:** `Disallow: /` already covers `/cdn-cgi/` (a robots path rule is a prefix match), so the non-LIVE
  and unknown-host answers are not changed; adding the line there would move bytes for no effect.
- **Test names changed with their contract** (the role rule "do not keep a name that no longer says what the test
  proves"): `landing-1.test.ts` A1 rows ("only exact root classes and the BLOG-SEO-1 JSON-LD element differ…"),
  `locale-1c-blocks-client.test.ts` (the describe and the `posts-dates` row name the BLOG-SEO-1 `<time>` mark; one
  assertion `<span>date</span>` → `<time datetime>date</time>`). The historical record `docs/slices/landing-1.md` row A1
  is not edited (it describes that slice).
- **F-BSEO1-MAILTO (finding, pre-existing, not fixed):** both `getUrl` functions turn `mailto:a@b`, `tel:+1` and `#top`
  into `/mailto:a@b`, `/tel:+1`, `/#top` (and add the preview prefix). R4 says these keep today's output; tests pin it.
- **F-BSEO1-HTTP-PREFIX (finding, pre-existing, kept):** a relative link text that starts with `http` and has no scheme
  (`http-guide`) is returned unchanged (no leading `/`) — today's `startsWith("http")` result; pinned.
- **F-BSEO1-AUTHOR-ID (finding, pre-existing) — FIXED in build 3 by ruling (§ 3.2b, § 3.3):** the JSON-LD `Article`
  branch printed `content.author` (a user id or importer marker) as the Person name; it now names the tenant as
  `Organization`.
- **F-BSEO1-CATALOG-ORDER (test note):** the build-1 control "element cut out" compared all three CM1 tenants; in build 2
  it failed once on `catalog /category/floors`, the known payload-row variation of that page between builds
  (F-CATALOG-RSC-ORDER, `cm1-byte-identity/README.md`; the catalog tenant is not an identity subject). The live control
  now runs on the two identity subjects; the per-URL live checks still cover the catalog tenant.

## 8. Serving captures (packet item 5)

Listed BEFORE the first edit of build 1 (INFERRED from the fixtures and the stored captures, `1b03362`), and for the
ruled R2 before its edit in build 2:

1. **R1 — every content page answered 200 with its content** (not the restricted shell) and **every product page by slug
   and by id**: the HTML gains one `<script id="json-ld-schema|product-schema" type="application/ld+json">…</script>`
   element at the start of its parent (`<main>`, or the by-id page's `<div>`); in the payload the `next/script` client
   element becomes a `"script"` element with the same props. No fixture text holds `<`, so the JSON text is unchanged
   (EXECUTED: row `bseo1-derivation` compares each served JSON text with the stored one).
2. **R2 — the server-rendered post-grid dates** (the `iso-a` home in the locale before-sets; 3 cards) → `<time
   dateTime>`; HTML only. No fixture page sets `schemaType` (EXECUTED in build 3: `git grep` for `schemaType: "Article"`
   and a `"@type":"Person"` text over `renderer/test`, `packages/plugins/test`, `tools/mcp-server`: no stored page), so
   neither the post metadata nor the build-3 JSON-LD `Article` author moves a capture line; the inventory of § 11.3 is
   unchanged by build 3.
3. **R3 — `robots.txt` of every LIVE fixture tenant**: one line `Disallow: /cdn-cgi/` after `Allow: /`.
4. **R4** — none (no fixture link has an upper-case scheme; `grep -n "Https" fixtures.mjs`: 0).
5. **FAQ escape** — none (no fixture holds a `faq` block).
6. Unit-test frozen captures of the same kinds: `landing-1-before.json` (R1) and `locale-1c-blocks-client-before.json`
   `posts-dates` (R2).

Outcome (EXECUTED): exactly these kinds moved (§ 11.3 inventory). Mechanism: forward derivation of the expected data,
the acceptance boundary set by the operator (finding 2, § 3.2).

## 9. Migration / deployment notes

No data migration, no infra change. **Mechanism:** the one stack per stage, `cd infra && ./deploy.sh staging` (then
`./deploy.sh prod` after the staging checks); `./deploy.sh <stage> diff` shows the diff first. **Order:** staging,
checks, production. **Rollback:** check out the previous commit (or `git revert` the slice commit) and run
`./deploy.sh <stage>` again.

**Two cache layers, and what a deploy does to each** (OBSERVED in code; the CloudFront effect INFERRED from the CDK
default, not run here):

- **ISR data (OpenNext, S3) is build-id scoped.** The renderer writes its ISR cache under `_cache/<buildId>/`; every
  deploy builds a new build id and the old prefix is never read again (`infra/lib/renderer-hosting.ts:123-136`, rule
  OPENNEXT1-ORPHANS = C). `renderer/next.config.ts` sets no `generateBuildId`, so a rollback rebuild of the old commit
  also gets a NEW build id: no stale ISR page of either version is served after a deploy or a rollback; the first
  request of each page renders it fresh with the deployed code.
- **CloudFront retains responses** (the default behaviour's `RendererCachePolicy`, `renderer-hosting.ts:495-499`:
  `defaultTtl` 0, the origin's `s-maxage` governs; the content and product routes are `revalidate = false`, so their
  HTML is stored until invalidated). The asset upload `DeployRendererAssets` (`renderer-hosting.ts:725-730`) names the
  distribution and no `distributionPaths`; the CDK default then invalidates every path (`aws-s3-deployment`
  `distributionPaths` "@default - All files under the destination bucket key prefix") — INFERRED: each deploy with a
  new build invalidates `/*`. `robots.txt` sends no `Cache-Control` (`renderer/ARCHITECTURE.md` § SEO routes) and the
  default `defaultTtl` is 0, so the edge does not store it.
- **Cache action that ends a deploy and a rollback:** if a served page still shows the old HTML after the deploy
  finished, flush the edge: admin "Go live now" (`POST /system/invalidation`, `backend/src/system/invalidation.ts:101-112`,
  CloudFront `/*`) — the flush the cache runbook names (`docs/runbooks/deploy-track-cache.md` § Rollback: "CloudFront
  `/*` invalidation + S3 `_cache/` purge"; the S3 purge is not needed for correctness here, because the new build id
  already leaves the old prefix unread).
- **Served-response checks** (on the stage's test shops, after the invalidation completed):
  1. `curl -s https://<host>/<content page>` holds `<script id="json-ld-schema" type="application/ld+json">` before
     any `self.__next_f` script (view-source shows it); its JSON parses.
  2. A product page by slug and `/products/<id>`: `<script id="product-schema" type="application/ld+json">`.
  3. A page set to `Article`: `<meta property="og:type" content="article"/>`, `article:published_time`,
     `article:modified_time`, no `article:author`; its JSON-LD `author` is `{"@type":"Organization","name":"<tenant
     name>"}`; a page not set to `Article`: `og:type` `website` and no `article:` tags.
  4. A page with a post grid: each card date is `<time dateTime="…Z">`.
  5. `curl -s https://<host>/robots.txt` (a LIVE tenant): the line `Disallow: /cdn-cgi/`, and the `Sitemap:` line.
  6. A content link typed `Https://…` renders `href="https://…"`.
  After a rollback the same checks must show the OLD answers (no `ld+json` element in the HTML before the payload, no
  `Disallow: /cdn-cgi/`), which proves the edge holds no response of the rolled-back build.

**Partial states** (between the deploy and the edge invalidation, or during a staged deploy):

| What is live | A visitor sees | A crawler sees |
|---|---|---|
| Nothing new | today's pages | no JSON-LD in content/product HTML; `og:type website` on posts; `/cdn-cgi/` crawled; `/Https://…` links |
| New renderer, CloudFront still holds old responses | the same visible pages (old responses) | old HTML until `/*` is invalidated: no JSON-LD element, old grid markup; `robots.txt` already new (not stored at the edge) |
| New renderer, edge invalidated | the same visible pages; a capital-scheme link at a rewriting site now opens the external site | JSON-LD in the HTML; post marks on `Article` pages; `<time>` on grid dates; `Disallow: /cdn-cgi/` |

## 10. Definition of Done / Evidence required / Exit criterion

- DoD: R1–R4 built as ruled with the tests of § 11; the author rulings applied (§ 3.2b); captures moved only for the listed
  kinds, with the inventory and pairs of § 11.3; the gates of § 11 green; docs updated (this file,
  `renderer/ARCHITECTURE.md`, ROADMAP incl. `content-kind-1` and `author-name-1`, CURRENT_SLICE, the two serving-contract
  READMEs).
- Evidence required before close: the operator's gates; the staging fetch of § 9 (NOT RUN here).
- Exit criterion: crawlers that run no JavaScript read every page's structured data; pages marked `Article` are articles
  to them; post dates are machine-readable on the listing.

## 11. Build record

### 11.1 Build 1 (iteration 1, 2026-12-08)

Builder `claude-opus-5-5`; no earlier review file; the tree was clean at `1b03362`.

- **Baseline gates on the untouched tree (EXECUTED):** `npm run build` → 0; `cd renderer && npm run test:serving` → 0,
  176/176; `npm run test:serving-bundle` → 0, 61/61.
- **Pins on the untouched code (EXECUTED):** `renderer/test/unit/blog-seo-1.test.ts` on the `1b03362` code: 22 pass, 7 fail
  (the R1 and R4 changes).
- **R1, R3, R4 built;** R2 stopped (`BLOG-SEO-1-POST-RULE`). Serving: 9 rows failed on historical sets after the change,
  all on R1/R3 URLs; the forward derivation `blog-seo-1-expected.mjs` and row `bseo1-derivation` were added; then 177/177.
- Review 1 (`gpt-6.1-sol`, verdict escalate): four findings and the R2 decision → the operator rulings of § 3.2.

### 11.2 Build 2 (iteration 2, after review 1 and the operator rulings)

Read first: `review-1.json`, the rulings, `build-progress.md`, `git status` (17 paths of build 1, kept and re-verified).

| Finding / ruling | What changed | Class closed and rule |
|---|---|---|
| POST-RULE (R2) | `site-page/metadata.ts`: `effectiveSchemaType`, `isoDateOf`, the post's Open Graph fields; `SitePage.tsx` uses `effectiveSchemaType`; `PostGridRender.tsx`: `postDate` | Class "two outputs decide the same page fact separately": one function decides the schema type for both the JSON-LD and the metadata |
| Finding 1 (R4 pass-through) | no code; boundary and list in § 4 (ruled: amended, not extended) | — |
| Finding 2 (captures) | `blog-seo-1-expected.mjs` gains the R2 kind; § 11.3 holds the exact inventory and one pair per kind; the unit-test frozen captures of the same kinds are derived the same way (`locale-1c-blocks-client.test.ts`, `packages/plugins/test/sectionBlocks.test.ts`) | Class "a stored capture rewritten to fit": rule — every stored capture stays byte-identical; each test declares the slice's moved lines as a frozen, fail-closed derivation of the expected side, never a mask on the candidate |
| Finding 3 (name) | `externalHref` → `hrefWithoutTenantPrefix` (both callers, docs); behaviour and tests unchanged | Class "a name that claims more than the contract": the name states the effect on the caller (no tenant prefix), the doc comment lists every branch |
| Finding 4 (deploy) | § 9 rewritten: mechanism, the two cache layers, the cache action, the served-response checks | — |
| (new) `authors` | not emitted; decision `BLOG-SEO-1-AUTHOR` (§ 3.3), ruled A after review 2 | — |

**Pins on the untouched code (EXECUTED, build 2):** the final `renderer/test/unit/blog-seo-1.test.ts` (45 tests) was run
against the `1b03362` sources in a temporary worktree (`git worktree add --detach /tmp/BLOG-SEO-1-head HEAD`, the
working tree's `node_modules` linked, removed afterwards): `16 failed | 29 passed`. The 16 failures are exactly the
changed behaviours (R2 post metadata 6, grid valid 2, R1 2, R4 5, R3 LIVE 1); every pin passes on the old code: the
non-post Open Graph objects (no `schemaType`, `WebPage`, `SoftwareApplication`, `null`), the grid's absent and malformed
dates, the JSON-LD texts, the JSON-LD `@type` of the effective-type cases, the link kinds, the restricted shell.

**Changed paths (build 1 + build 2) and what each serves:**

| Path | Why | Serves |
|---|---|---|
| `renderer/src/components/SitePage.tsx` | `<Script>` → `<script>`, `<`-escaped; `effectiveSchemaType` | R1, R2 |
| `renderer/src/components/site-page/product-page.tsx` | `<Script>` → `<script>`, `<`-escaped | R1 |
| `renderer/src/components/ProductByIdPage.tsx` | the same | R1 |
| `packages/plugins/src/faq/FaqRender.tsx` | `<`-escaped (already a plain element; its unused `Script` import is pre-existing and left) | R1 |
| `renderer/src/components/site-page/metadata.ts` | `effectiveSchemaType`, `isoDateOf`, `og:type article` + dates | R2 |
| `packages/plugins/src/post-grid/PostGridRender.tsx` | `postDate`: `<time dateTime>` | R2 |
| `renderer/src/app/[siteId]/robots.txt/route.ts` | `Disallow: /cdn-cgi/` in the LIVE group | R3 |
| `renderer/src/lib/routing.ts`, `renderer/src/components/RenderBlocks.tsx` | `hrefWithoutTenantPrefix` and its two uses | R4 |
| `renderer/test/unit/blog-seo-1.test.ts` (new) | 45 tests: pins, R1–R4, the date taxonomy | proofs |
| `renderer/test/serving-contract/blog-seo-1-expected.mjs` (new), `contract.test.mjs` | the derivation; row `bseo1-derivation` | item 5 |
| `renderer/test/unit/landing-1.test.ts`, `renderer/test/unit/locale-1c-blocks-client.test.ts`, `packages/plugins/test/sectionBlocks.test.ts` | declared R1/R2 differences of their frozen captures; names updated | item 5 |
| this file, `renderer/ARCHITECTURE.md`, `docs/ROADMAP.md`, `CURRENT_SLICE.md`, `renderer/test/serving-contract/README.md`, `renderer/test/serving-contract/cm1-byte-identity/README.md` | record | item 8 |

**Serving evidence of build 2 (EXECUTED).** After the R2 edit the suite failed exactly `loc1-diff-cdl-2` on `iso-a /` ("the
HTML outside the flight payload differs beyond the listed differences") and the build-1 control of `bseo1-derivation`
on `catalog /category/floors` (F-BSEO1-CATALOG-ORDER, § 7); after the R2 kind joined the derivation and the control was
limited to the identity subjects: 177/177. The row now also requests the iso-a home from the running build and reads
three `<time dateTime="2026-02-01T00:00:00.000Z">`, `…2026-01-01…`, `…2026-01-01…` card dates, each with the runtime
text of its date. Renderer unit suite after the R2 edit: 2 failures, both `locale-1c-blocks-client.test.ts`
`posts-dates` (the frozen post-grid markup) → declared difference `BSEO1_POST_DATE`; plugins suite: 9 failures, all
`sectionBlocks.test.ts` postGrid baseline comparisons → declared derivation `withPostDates`.

### 11.3 Captures — exact inventory (finding 2)

Kinds: `r1:json-ld-schema` / `r1:product-schema` (R1 element, HTML + payload), `r2:post-dates=<n>` (R2, n card dates,
HTML only), `r3:robots` (R3). Generated by running `deriveBlogSeo1Expected` over every stored set that a row reads
(EXECUTED; the script was a temporary file, deleted). A set not listed is read by no row. Every other response of each
set is unchanged; the passing comparisons check that the build matches the derivation on every response.


**`cm1-byte-identity/baseline/`** — 51 responses, 24 moved.
- commerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- content: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- catalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)

**`cm1-byte-identity/control-de4ad52/`** — 51 responses, 24 moved.
- commerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- content: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- catalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)

**`locale-1/cdl-2/before/`** — 151 responses, 76 moved.
- fixture-tenant: `/` (r1:json-ld-schema); `/published` (r1:json-ld-schema); `/d4-page` (r1:json-ld-schema)
- wk: `/index.php` (r1:json-ld-schema)
- iso-a: `/` (r1:json-ld-schema, r2:post-dates=3); `/about` (r1:json-ld-schema); `/listed-post` (r1:json-ld-schema)
- iso-b: `/about` (r1:json-ld-schema)
- commerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- content: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- catalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)
- cip1b-catalog: `/product/stejar-mixt` (r1:product-schema); `/product/frasin-mixt` (r1:product-schema); `/product/nuc-fara-fisa` (r1:product-schema); `/product/covor-arc` (r1:product-schema); `/product/covor-shell` (r1:product-schema); `/product/placa-nod` (r1:product-schema); `/product/placa-nod-doi` (r1:product-schema); `/product/lemn-x-unu` (r1:product-schema); `/product/lemn-x-doi` (r1:product-schema); `/product/lemn-x-trei` (r1:product-schema)
- roContent: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- roCommerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- roCatalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)
- roEmail: `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema)
- roNone: `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema)
- shopFallback: `/` (r1:json-ld-schema)
- shopOwn: `/` (r1:json-ld-schema)
- editorial: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema)
- footerOnly: `/` (r1:json-ld-schema)

**`locale-1/quote-1/before/`** — 145 responses, 72 moved.
- fixture-tenant: `/` (r1:json-ld-schema); `/published` (r1:json-ld-schema); `/d4-page` (r1:json-ld-schema)
- wk: `/index.php` (r1:json-ld-schema)
- iso-a: `/` (r1:json-ld-schema, r2:post-dates=3); `/about` (r1:json-ld-schema); `/listed-post` (r1:json-ld-schema)
- iso-b: `/about` (r1:json-ld-schema)
- commerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- content: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- catalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)
- cip1b-catalog: `/product/stejar-mixt` (r1:product-schema); `/product/frasin-mixt` (r1:product-schema); `/product/nuc-fara-fisa` (r1:product-schema); `/product/covor-arc` (r1:product-schema); `/product/covor-shell` (r1:product-schema); `/product/placa-nod` (r1:product-schema); `/product/placa-nod-doi` (r1:product-schema); `/product/lemn-x-unu` (r1:product-schema); `/product/lemn-x-doi` (r1:product-schema); `/product/lemn-x-trei` (r1:product-schema)
- roContent: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- roCommerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- roCatalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)
- roEmail: `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema)
- roNone: `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema)
- shopFallback: `/` (r1:json-ld-schema)
- shopOwn: `/` (r1:json-ld-schema)

**`locale-1/theme-1/before/`** — 151 responses, 76 moved.
- fixture-tenant: `/` (r1:json-ld-schema); `/published` (r1:json-ld-schema); `/d4-page` (r1:json-ld-schema)
- wk: `/index.php` (r1:json-ld-schema)
- iso-a: `/` (r1:json-ld-schema, r2:post-dates=3); `/about` (r1:json-ld-schema); `/listed-post` (r1:json-ld-schema)
- iso-b: `/about` (r1:json-ld-schema)
- commerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- content: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- catalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)
- cip1b-catalog: `/product/stejar-mixt` (r1:product-schema); `/product/frasin-mixt` (r1:product-schema); `/product/nuc-fara-fisa` (r1:product-schema); `/product/covor-arc` (r1:product-schema); `/product/covor-shell` (r1:product-schema); `/product/placa-nod` (r1:product-schema); `/product/placa-nod-doi` (r1:product-schema); `/product/lemn-x-unu` (r1:product-schema); `/product/lemn-x-doi` (r1:product-schema); `/product/lemn-x-trei` (r1:product-schema)
- roContent: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- roCommerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- roCatalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)
- roEmail: `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema)
- roNone: `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema)
- shopFallback: `/` (r1:json-ld-schema)
- shopOwn: `/` (r1:json-ld-schema)
- editorial: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema)
- footerOnly: `/` (r1:json-ld-schema)

**`locale-1/variant-gallery-1/before/`** — 151 responses, 76 moved.
- fixture-tenant: `/` (r1:json-ld-schema); `/published` (r1:json-ld-schema); `/d4-page` (r1:json-ld-schema)
- wk: `/index.php` (r1:json-ld-schema)
- iso-a: `/` (r1:json-ld-schema, r2:post-dates=3); `/about` (r1:json-ld-schema); `/listed-post` (r1:json-ld-schema)
- iso-b: `/about` (r1:json-ld-schema)
- commerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- content: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- catalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)
- cip1b-catalog: `/product/stejar-mixt` (r1:product-schema); `/product/frasin-mixt` (r1:product-schema); `/product/nuc-fara-fisa` (r1:product-schema); `/product/covor-arc` (r1:product-schema); `/product/covor-shell` (r1:product-schema); `/product/placa-nod` (r1:product-schema); `/product/placa-nod-doi` (r1:product-schema); `/product/lemn-x-unu` (r1:product-schema); `/product/lemn-x-doi` (r1:product-schema); `/product/lemn-x-trei` (r1:product-schema)
- roContent: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- roCommerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- roCatalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)
- roEmail: `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema)
- roNone: `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema)
- shopFallback: `/` (r1:json-ld-schema)
- shopOwn: `/` (r1:json-ld-schema)
- editorial: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema)
- footerOnly: `/` (r1:json-ld-schema)

**`locale-1/1e/before/`** — 139 responses, 66 moved.
- fixture-tenant: `/` (r1:json-ld-schema); `/published` (r1:json-ld-schema); `/d4-page` (r1:json-ld-schema)
- wk: `/index.php` (r1:json-ld-schema)
- iso-a: `/` (r1:json-ld-schema, r2:post-dates=3); `/about` (r1:json-ld-schema); `/listed-post` (r1:json-ld-schema)
- iso-b: `/about` (r1:json-ld-schema)
- commerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- content: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- catalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)
- cip1b-catalog: `/product/stejar-mixt` (r1:product-schema); `/product/frasin-mixt` (r1:product-schema); `/product/nuc-fara-fisa` (r1:product-schema); `/product/covor-arc` (r1:product-schema); `/product/covor-shell` (r1:product-schema); `/product/placa-nod` (r1:product-schema); `/product/placa-nod-doi` (r1:product-schema); `/product/lemn-x-unu` (r1:product-schema); `/product/lemn-x-doi` (r1:product-schema); `/product/lemn-x-trei` (r1:product-schema)
- roContent: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/product/plain-rug` (r1:product-schema); `/products/d0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- roCommerce: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/sale-rug` (r1:product-schema); `/product/variant-rug` (r1:product-schema); `/product/sold-out-rug` (r1:product-schema); `/product/rug-care-guide` (r1:product-schema); `/products/c0000000-0000-4000-8000-000000000001` (r1:product-schema); `/robots.txt` (r3:robots)
- roCatalog: `/` (r1:json-ld-schema); `/about` (r1:json-ld-schema); `/stale-showcase` (r1:json-ld-schema); `/product/oak-plank` (r1:product-schema); `/product/ash-plank` (r1:product-schema); `/product/legacy-plank` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000001` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000002` (r1:product-schema); `/products/e0000000-0000-4000-8000-000000000003` (r1:product-schema); `/robots.txt` (r3:robots)

**`locale-1/1e/before-404/`** — 5 responses, 0 moved.


**Unit-test frozen captures (stored files unchanged; differences declared in the test):**

- `renderer/test/unit/landing-1-before.json` — 3 of 3 (`content`, `commerce`, `editorial` `/about`): R1 element after
  `<main …>` (`landing-1.test.ts` `BLOG_SEO_1_JSON_LD`).
- `renderer/test/unit/locale-1c-blocks-client-before.json` — state `posts-dates`, 2 of 2 steps (list, grid): R2
  `<time datetime>` (`BSEO1_POST_DATE`). No other state.
- `packages/plugins/test/sectionBlocks.baseline.json` — `postGrid.html` and `postGrid.ssr`, 8 of 10 keys each (every key
  with posts: `tiptap-defaults-list`, `grid-3`, `grid-2`, `list-no-images`, `grid-no-images`, `no-headline`,
  `no-domain`, `ro`; 2 dates each): R2 (`withPostDates`). `no-posts`, `no-server-data` and every `showcase` key:
  unchanged.

**One full before/after pair per kind** (EXECUTED: stored body → derived body; the build serves the derived body, rows
`cm1-identity-*`, `loc1-diff-cdl-2`, `bseo1-derivation`):


##### R1 — content page (`json-ld-schema`): `cm1-byte-identity/baseline/` content `/about`
HTML before:
```
<main class="py-12 relative"><div class="max-w-4xl mx-auto px-6"><h1 class="tex
```
HTML after:
```
<main class="py-12 relative"><script id="json-ld-schema" type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage","name":"cm1-content about","description":"CM1 Content (CM1-BYTE-IDENTITY fixture).","url":"https://cm1-content.serving-contract.test/about"}</script><div class="max-w-4xl mx-auto px-6"><h1 class="tex
```
payload element before:
```
["$","$L1f",null,{"id":"json-ld-schema","type":"application/ld+json","dangerouslySetInnerHTML":{"__html":"{\"@context\":\"https://schema.org\",\"@type\":\"WebPage\",\"name\":\"cm1-content about\",\"description\":\"CM1 Content (CM1-BYTE-IDENTITY fixture).\",\"url\":\"https://cm1-content.serving-contract.test/about\"}"}}]
```
payload element after:
```
["$","script",null,{"id":"json-ld-schema","type":"application/ld+json","dangerouslySetInnerHTML":{"__html":"{\"@context\":\"https://schema.org\",\"@type\":\"WebPage\",\"name\":\"cm1-content about\",\"description\":\"CM1 Content (CM1-BYTE-IDENTITY fixture).\",\"url\":\"https://cm1-content.serving-contract.test/about\"}"}}]
```

##### R1 — product page by slug (`product-schema`): `cm1-byte-identity/baseline/` content `/product/plain-rug`
HTML before:
```
<main class="max-w-6xl mx-auto py-12 px-6"><nav class="text-sm text-muted-foreground mb-8"><a
```
HTML after:
```
<main class="max-w-6xl mx-auto py-12 px-6"><script id="product-schema" type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Plain Rug","description":"Plain Rug description.","image":"https://img.serving-contract.test/plain.jpg","offers":{"@type":"Offer","price":"10.00","priceCurrency":"USD","availability":"https://schema.org/InStock"}}</script><nav class="text-sm text-muted-foreground mb-8"><a
```
payload element before:
```
["$","$L20",null,{"id":"product-schema","type":"application/ld+json","dangerouslySetInnerHTML":{"__html":"{\"@context\":\"https://schema.org\",\"@type\":\"Product\",\"name\":\"Plain Rug\",\"description\":\"Plain Rug description.\",\"image\":\"https://img.serving-contract.test/plain.jpg\",\"offers\":{\"@type\":\"Offer\",\"price\":\"10.00\",\"priceCurrency\":\"USD\",\"availability\":\"https://schema.org/InStock\"}}"}}]
```
payload element after:
```
["$","script",null,{"id":"product-schema","type":"application/ld+json","dangerouslySetInnerHTML":{"__html":"{\"@context\":\"https://schema.org\",\"@type\":\"Product\",\"name\":\"Plain Rug\",\"description\":\"Plain Rug description.\",\"image\":\"https://img.serving-contract.test/plain.jpg\",\"offers\":{\"@type\":\"Offer\",\"price\":\"10.00\",\"priceCurrency\":\"USD\",\"availability\":\"https://schema.org/InStock\"}}"}}]
```

##### R1 — product page by id (`product-schema`): `cm1-byte-identity/baseline/` content `/products/d0000000-0000-4000-8000-000000000001`
HTML before:
```
<div class="max-w-4xl mx-auto py-12 px-6"><div class="grid md:grid-cols-2 gap-12"><div class
```
HTML after:
```
<div class="max-w-4xl mx-auto py-12 px-6"><script id="product-schema" type="application/ld+json">{"@context":"https://schema.org/","@type":"Product","name":"Plain Rug","image":["https://img.serving-contract.test/plain.jpg"],"description":"Plain Rug description.","sku":"d0000000-0000-4000-8000-000000000001","brand":{"@type":"Brand","name":"CM1 Content"},"offers":{"@type":"Offer","url":"https://cm1-content.serving-contract.test/products/d0000000-0000-4000-8000-000000000001","priceCurrency":"USD","price":"10.00","availability":"https://schema.org/InStock","itemCondition":"https://schema.org/NewCondition"}}</script><div class="grid md:grid-cols-2 gap-12"><div class
```
payload element before:
```
["$","$L1e",null,{"id":"product-schema","type":"application/ld+json","dangerouslySetInnerHTML":{"__html":"{\"@context\":\"https://schema.org/\",\"@type\":\"Product\",\"name\":\"Plain Rug\",\"image\":[\"https://img.serving-contract.test/plain.jpg\"],\"description\":\"Plain Rug description.\",\"sku\":\"d0000000-0000-4000-8000-000000000001\",\"brand\":{\"@type\":\"Brand\",\"name\":\"CM1 Content\"},\"offers\":{\"@type\":\"Offer\",\"url\":\"https://cm1-content.serving-contract.test/products/d0000000-0000-4000-8000-000000000001\",\"priceCurrency\":\"USD\",\"price\":\"10.00\",\"availability\":\"https://schema.org/InStock\",\"itemCondition\":\"https://schema.org/NewCondition\"}}"}}]
```
payload element after:
```
["$","script",null,{"id":"product-schema","type":"application/ld+json","dangerouslySetInnerHTML":{"__html":"{\"@context\":\"https://schema.org/\",\"@type\":\"Product\",\"name\":\"Plain Rug\",\"image\":[\"https://img.serving-contract.test/plain.jpg\"],\"description\":\"Plain Rug description.\",\"sku\":\"d0000000-0000-4000-8000-000000000001\",\"brand\":{\"@type\":\"Brand\",\"name\":\"CM1 Content\"},\"offers\":{\"@type\":\"Offer\",\"url\":\"https://cm1-content.serving-contract.test/products/d0000000-0000-4000-8000-000000000001\",\"priceCurrency\":\"USD\",\"price\":\"10.00\",\"availability\":\"https://schema.org/InStock\",\"itemCondition\":\"https://schema.org/NewCondition\"}}"}}]
```

##### R2 — post-grid card dates: `locale-1/cdl-2/before/` iso-a `/` (card layout; HTML only, the payload holds the posts' props: its post rows are unchanged)
HTML before:
```
<div class="mt-4 pt-4 border-t border-border/50 flex items-center gap-2 text-xs text-muted-foreground"><span>2/1/2026</span>
<div class="mt-4 pt-4 border-t border-border/50 flex items-center gap-2 text-xs text-muted-foreground"><span>1/1/2026</span>
<div class="mt-4 pt-4 border-t border-border/50 flex items-center gap-2 text-xs text-muted-foreground"><span>1/1/2026</span>
```
HTML after:
```
<div class="mt-4 pt-4 border-t border-border/50 flex items-center gap-2 text-xs text-muted-foreground"><time dateTime="2026-02-01T00:00:00.000Z">2/1/2026</time>
<div class="mt-4 pt-4 border-t border-border/50 flex items-center gap-2 text-xs text-muted-foreground"><time dateTime="2026-01-01T00:00:00.000Z">1/1/2026</time>
<div class="mt-4 pt-4 border-t border-border/50 flex items-center gap-2 text-xs text-muted-foreground"><time dateTime="2026-01-01T00:00:00.000Z">1/1/2026</time>
```

##### R3 — robots.txt: `cm1-byte-identity/baseline/` content `/robots.txt` (whole body)
before:
```
User-agent: *
Allow: /

Sitemap: https://cm1-content.serving-contract.test/sitemap.xml
```
after:
```
User-agent: *
Allow: /
Disallow: /cdn-cgi/

Sitemap: https://cm1-content.serving-contract.test/sitemap.xml
```

The build-1 excerpt from a candidate capture (`CM1_CAPTURE_DIR=… npm run test:serving`) showed the same R1 and R3 lines
on the running build. The build's client-module list (`client-modules.json`, used only to resolve references) no
longer holds `next/dist/client/script.js`: no server component references `next/script` any more. It also holds
`BookFlow.tsx`, `ManageView.tsx`, `FBPixelLoader.tsx`, which the stored list (captured at `cdl-2`) lacks; those files
exist at `1b03362` and this diff does not touch them (INFERRED: added by later slices; the list is read from the whole
build).

### 11.4 Gates on the final tree (build 2, EXECUTED; exit status bare)

| Command | Exit | Result |
|---|---|---|
| `npm run build` | 0 | |
| `npm run typecheck` | 0 | |
| `cd packages/shared && npm test` | 0 | 706 passed |
| `cd renderer && npm test` | 0 | 1195 passed |
| `cd renderer && npm run test:serving` | 0 | 177 passed, 0 failed |
| `cd renderer && npm run test:serving-bundle` | 0 | 61 passed, 0 failed (the run builds the OpenNext artefact fresh) |
| `npm --prefix backend run test:unit` | 0 | 3073 passed, 3 skipped |
| `git diff --check` | 0 | |
| `git diff --no-index --check /dev/null <file>` for the 3 new files | 1 each, no output | exit 1 = the files differ, no whitespace problem (calibrated in build 1: trailing whitespace gives exit 3 and a warning line) |
| extra, not in the packet list: `cd packages/plugins && npm test` | 0 | 388 passed (two plugin files changed) |

**NOT RUN:** `cd backend && npm test` (writes to the staging database — forbidden); `cd tools/mcp-server && npm test`
(no backend route changed); a browser (no hydration check of the plain `<script>` or the `<time>` after a client
navigation — INFERRED harmless: static data, the same ISO string on server and client); the operator's staging
fetch and the deploy (§ 9).

**Self-review.** Added structure: `hrefWithoutTenantPrefix` and `effectiveSchemaType` (each: two callers that must
agree), the derivation module (the ruled acceptance boundary), one serving row. Not added: a JSON-LD helper, a shared
date helper (§ 7). The smallest version that passes the same tests is this one: the `<time>` is written only for a
valid date, the list layout keeps its `<div>`, no new package export.

**Left open after build 2:** decision `BLOG-SEO-1-AUTHOR` (§ 3.3) — ruled after review 2 (§ 3.2b), applied in build 3
(§ 11.5).

### 11.5 Build 3 (iteration 3, after review 2 and the operator rulings of § 3.2b)

Read first: `review-2.json` (verdict escalate: the four review-1 findings closed; `authors` and F-BSEO1-AUTHOR-EVIDENCE
open), the rulings, `build-progress.md`, `git status` (21 paths of builds 1-2, kept).

| Ruling / finding | What changed | Class and rule |
|---|---|---|
| BLOG-SEO-1-AUTHOR = A | no code (already omitted); `metadata.ts` comment and the test name cite the ruling | — |
| F-BSEO1-AUTHOR-ID | `SitePage.tsx` Article branch: `author` = `{ "@type": "Organization", "name": config.name }` | Class "an internal identifier rendered as public text": rule — public output reads only fields whose demonstrated writers store public values; `content.author` is read by no public output (search basis in § 3.3) |
| F-BSEO1-AUTHOR-EVIDENCE | § 3.3 rewritten: the demonstrated writers with their routes, the withdrawn service-key claim, legacy data apart, omission = "one more public copy" avoided, the JSON-LD change described separately; § 7, § 9, § 10 aligned | Class "a claim from a value's existence, not from a route that writes it": rule — a writer is listed only with the route that reaches it |
| ROADMAP | row `author-name-1` PROPOSED | — |

**Tests (EXECUTED).** `renderer/test/unit/blog-seo-1.test.ts`, 46 tests: the `Article` JSON-LD pin now expects
`"author":{"@type":"Organization","name":"Atelier"}` (the ruled change); new test: for `content.author` = a UUID,
`system-robot` and `wordpress-importer`, on `/about` and `/`, the value occurs in none of: the server HTML, the
serialized React element tree `SitePage` returns (every prop the flight payload carries; the test first asserts that
this text contains the JSON-LD element and the page title, so the scanner reaches props), the metadata object; the
JSON-LD author equals the tenant name. **Mutation run (EXECUTED):** with the old line
`"author": { "@type": "Person", "name": content.author || config.name }` put back for one run (a copy in
`/tmp/BLOG-SEO-1-SitePage.tsx`, restored by a `trap`, then checked): `2 failed | 44 passed` — exactly the pin and the
new test. The flight payload does not carry the content item (§ 3.3): no finding to report.

**Captures.** No stored page is an `Article` page (§ 8), so no capture line moves; § 11.3 is unchanged by build 3.

**Gates on the final tree (build 3, EXECUTED; exit status bare):** `npm run build` 0; `npm run typecheck` 0;
`cd packages/shared && npm test` 0 (706 passed); `cd renderer && npm test` 0 (1196 passed); `cd renderer && npm run
test:serving` 0 (177 passed, 0 failed); `cd renderer && npm run test:serving-bundle` 0 (61 passed, 0 failed);
`npm --prefix backend run test:unit` 0 (3073 passed, 3 skipped); `cd packages/plugins && npm test` 0 (388 passed);
`git diff --check` 0; `git diff --no-index --check /dev/null <file>` for the 3 new files: 1 each, no output (no
whitespace problem).

**NOT RUN:** as in § 11.4 (backend `npm test` forbidden; MCP tests: no route change; a browser; the operator's staging
fetch and deploy).

**Left open:** the operator's gates and the staging fetch of § 9; then the human sets "Article" on the live posts.

## References

The selection packet with the operator rulings (`.agent-manager/slices/BLOG-SEO-1/selection.md`); review 1
(`.agent-manager/slices/BLOG-SEO-1/review-1.json`); `docs/caching-architecture.md` § *Serving contract*;
`renderer/test/serving-contract/cm1-byte-identity/README.md`; `docs/runbooks/deploy-track-cache.md`;
`infra/lib/renderer-hosting.ts`; `docs/testing-strategy.md`.

## Closeout (operator, 2026-12-08)

- **Review:** build 3 approved by the reviewer (`gpt-6.1-sol`), no open finding. Builder `claude-opus-5-5`.
- **Operator gates on the approved tree (each exit 0):** build; typecheck; shared; plugins; renderer; serving;
  serving-bundle; admin unit; backend unit; infra; MCP; `git diff --check`; untracked files checked for trailing
  whitespace and the end-of-file newline. No path under `backend`, `infra`, `admin`, `packages/shared`, `tools` or a
  manifest changed.
- **Staging diff (read before the deploy):** no resource added or removed, no IAM change; the three renderer
  functions, the renderer and admin asset deployments, the admin runtime config and the four nested-stack
  descriptions are rebuilt.
- **Staging deploy:** `AmodxStack-staging` updated.
- **Served HTML on staging (EXECUTED):**
  - `cm1-content` `/`, `/about`; `cm1-commerce` `/`, `/product/sale-rug`; `cm1-catalog` `/`: each holds exactly one
    `<script type="application/ld+json">` element in the HTML (`Organization`, `WebPage`, `Product` + `Offer`);
    `og:type` of the content pages is `website`, as before.
  - `robots.txt` of the three sites: `User-agent: *`, `Allow: /`, `Disallow: /cdn-cgi/`, the Sitemap line.
  - Article proof: a temporary page with `schemaType` `Article` and the title `BSEO1 proof </script> article` was
    created in `cm1-content` through `POST /content` and fetched: `og:type` `article`; `article:published_time`
    and `article:modified_time` in ISO 8601; no `article:author`; JSON-LD `Article` with `datePublished` and the
    author `{"@type":"Organization","name":"CM1 Content"}`; the title read back equal from the JSON; no raw
    `</script` inside the element; the stored `author` value (an id) is nowhere in the HTML.
  - The temporary page was removed: the content API has no delete route, so its two items (`CONTENT#…#LATEST` and
    `ROUTE#/bseo1-proof-…`) were deleted from `AmodxTable-staging`; both queries then returned 0 and the sitemap
    does not list it.
- **Not proven on staging:** the post-grid `<time>` element (no staging page holds a post grid; the serving suite
  proves it on the real build) and the link-scheme fix (unit tests and the serving suite).
- **For the tenant after the production deploy:** an existing post gets the article marks only when its page
  setting "Schema type" is "Article (Blog Post)".
