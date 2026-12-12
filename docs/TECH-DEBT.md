# Technical Debt Tracker

Items tracked here are known issues that don't block production but should be addressed.

---

## Dependency Audit Remediation

`npm audit` status and the remaining **pinned** items. Tracked as ROADMAP slice `dep-1`.

**2026-08-30 re-triage — in-range bumps + accepted-findings CI gate.** Advisory DB had moved again
(root prod deps: 11 findings, 9 high). Full chain + reachability triage:
- **Bumped in-range (lockfile-only, root + backend + renderer):** `fast-uri`, `hono`, `ip-address`,
  `undici`, `nanoid`, `react-router(-dom)`, `sanitize-html`, `postcss` (hoisted copy), `esbuild`,
  `js-yaml`. Root prod audit 11 → 3; backend 0 high. Reachability notes: the hono/fast-uri/
  ip-address/undici highs all entered via `tools/mcp-server` (local tool, never deployed);
  `sanitize-html` GHSA-vccv-cmxp-4j9h was unreachable with our allowlist (none of
  action/formaction/data/poster/background are allowed attributes) but bumped anyway;
  `react-router` CSRF advisory is RSC-mode-only (admin is a Vite SPA).
- **Accepted (the 3 residual highs), enforced by `scripts/audit-gate.mjs`:** `postcss <=8.5.22`
  (4 GHSAs) nested inside `next 16.2.12` — build-time processing of our own CSS; the runtime copy
  (used by sanitize-html in the renderer Lambda) is hoisted 8.5.23, already fixed. `sharp <0.35.0`
  (GHSA-f88m-g3jw-g9cj, libvips CVEs) — next pins `^0.34.5`, and the DEPLOYED image-optimizer
  Lambda actually runs open-next's own hardcoded `sharp 0.32.6` (`open-next dist/build.js`
  `SHARP_VERSION ?? "0.32.6"`). **Risk accepted by human 2026-08-30**: optimizer inputs are
  tenant-admin uploads + operator-run review imports, not anonymous-user-supplied; blast radius is
  one IAM-scoped Lambda with no table access. Fix path if ever revisited: `SHARP_VERSION=0.35.x`
  at open-next build + artifact check for `@img/sharp-linux-x64` + staging image probe (sharp
  ≥0.33 changed binary packaging; open-next's old-style install flags may not cross-install).
  **Revisit triggers:** opennext-1 unparks (next upgrade clears all of these), or image sources
  become externally supplied (e.g. tenant-visitor uploads).
  *2026-10-15 note (opennext-1b):* the `SHARP_VERSION` / `npm_config_*` prefix of `build:open` is
  gone; `renderer/open-next.config.ts` `imageOptimization.install` pins `sharp@0.35.5` for
  linux / glibc / `--cpu=arm64` (the 4.x default would be 0.35.4), and bundle row B-SHARP asserts
  the artefact (`sharp` 0.35.5 + `@img/sharp-linux-arm64`, EXECUTED). The optimizer itself stays
  parked (OPENNEXT1-IMAGE = A).
- **CI gate repaired:** `security-audit.yml` root + renderer jobs now run `scripts/audit-gate.mjs`
  (fails on any unaccepted high/critical, prints suppressed hits loudly); backend job gained the
  `--omit=dev` the root job always had. The workflow had been red since 2026-07-27 on accepted or
  dev-only findings, which buries new real ones.

**2026-11-21 (`next-patch-1`, built, not on staging):** `next ~16.4.3 → ~16.4.6` (lockfile: `next`, `@next/env`, `@next/swc-*` only; `@opennextjs/aws` 4.1.9 + patch unchanged) for GHSA-mfr8-8qww-v76h and the six other 16.4.5 advisories; the agent build guard no longer stops. The 10 `test:serving` rows of cycle 1 pass since cycle 2 (126/126: CM1-A3 bootstrap-chunk mask with the resource row `np1-bootstrap-chunks`, the build-named root-layout script, the route-handler `Vary` allowance) — `docs/slices/next-patch-1.md` § Build record.

**2026-10-26 re-triage — weekly audit red on advisories published 2026-10-22.** No code change
caused it (the same commit `cae563e` passed on 2026-10-19). Human ruling 2026-10-26 (option 1 of the
operator's report): fix everything at the cause, accept nothing new.
- **Bumped in-range (lockfile-only):** `body-parser` 2.3.0 → 2.4.0, `follow-redirects` 1.16.0 →
  1.16.2, `undici` 7.30.0 → 7.30.1 (all three via `tools/mcp-server`, a local tool, never deployed),
  `markdown-it` 14.2.0 → 14.3.3 (admin editor in the browser, via tiptap → prosemirror-markdown).
- **Bumped pin:** `zod` 4.1.13 → 4.6.7 in `backend`, `packages/shared`, `packages/plugins`
  (GHSA-mrhx-c7xc-m3w5, memory exhaustion; reachable in the backend Lambdas, bounded by the API
  Gateway body limit). Behaviour change measured by the reviewer: zod 4.6 `.url()` removes embedded
  TAB/CR/LF from the value (`http://exa\nmple.com` → `http://example.com`); no validation path found
  that depends on the old behaviour.
- **`next ~16.3.8 → ~16.4.3`** (`renderer`, `packages/plugins`; `@opennextjs/aws` stays 4.1.9 with
  its patch) for GHSA-2464-fhr4-w9xw (critical, SVG image-optimizer RCE), GHSA-673q-mjm6-r5xr
  (critical, `use cache` RCE) and GHSA-p3m5-59mp-jv5r (high, Server Actions DoS); first fix 16.4.1,
  no 16.3.x fix exists. Root causes read from the packages: the SVG one is `sharp` — next 16.4.1's
  whole change for it is `optionalDependencies.sharp ^0.35.4 → ^0.35.5`, and the deployed optimizer
  has run sharp 0.35.5 since 2026-10-13 (`renderer/open-next.config.ts`, bundle row B-SHARP); the two
  others are in the vendored React Flight reply decoder (`dist/compiled/react-server-dom-*`,
  `dist/compiled/next-server/app-page*.runtime`), reached from Server Action requests and from
  `use cache` entry generation (`dist/server/use-cache/use-cache-wrapper.js`) — the renderer
  registers no Server Action (`server-reference-manifest.json`: 0 entries), has no `"use server"` /
  `"use cache"`, and Cache Components are off. Upgraded anyway: Vercel says so for `use cache`.
  **Why the 16.3 pin cost nothing to lift:** `dist/server/lib/route-cache-key.js` and
  `shared-cache-controls.external.js` are byte-identical 16.3.8 ↔ 16.4.3, the patch's seed key
  semantics are unchanged (`incremental-cache/index.js` handler key / `cacheControls.set`), and the
  one new 16.4.3 branch there (prefer a handler-returned `cacheControl`) is inert because the open-next
  adapter returns `{lastModified, value}` only. Trial in an isolated worktree before the tree was
  touched: bundle harness 58/58, patch verifier PASS, vitest 79/79, `next start` contract 38/39 — the
  one row, `e1`, restated: next 16.4 answers the failed-read 500 with an explicit
  `private, no-cache, no-store, …` where 16.3 sent no header; the `next` target now applies the
  bundle target's rule (absent or `no-store`). React layout unchanged (root 19.2.3 / renderer-nested
  19.2.0, pre-existing).
- **Gate defect fixed (pre-existing, found by the review):** an `npm audit --json` error reply
  (registry unreachable) or a malformed report parsed as "no vulnerabilities" and passed; the gate
  now exits 2 on either.
- **Staging verification (operator, 2026-10-26, `cdk deploy` exit 0, build `uxgIuf1vwL9T0hITnh0zL`,
  diff: Lambda code + bucket deployments only, no resource added/removed/replaced):** E12 two
  tenants / shared slug — distinct bodies, two ISR keys each carrying its host, `s-maxage=31536000`,
  edge Miss→Hit→Hit; E14 `x-isr` attack — four 200s, no `Location`, victims get their page; E15
  `If-None-Match` → 304 no body; E16 missing slug → cacheable 307 `?nf=1` then 404 `no-store`;
  client navigation through the app router on a tenant host (page → `/` and `/` → page) — every
  `_rsc` request with the client's `Next-Url` answered 200, no hash 307 (the only 307s were the
  tenant's `/contact` nav link, which does not exist there: `Location: …?nf=1`, the E16 path; the
  same sequence on prod 16.3.8 as control: all 200); renderer Lambda 25 invocations, 0 errors over
  the window. Probe pages archived, edge paths invalidated.
- **Prod (human-run deploy from `444abfa`, 19:04Z 2026-10-26; carries IMPORT-POLICY-1 too):** build
  `RC2toYYx759TKqir7Zo6C` (was `vUWp2UXmaZZNGfjxumlLe`); deploy invalidation Completed 19:14:52Z.
  E12-PROD PASS — `amodx.net` "AMODX Serverless CMS | AmodX", `bijup.com` "Home | Bijup.com", Miss then
  Hit, `s-maxage=31536000`, no cross-marker, keys `…/APP_PAGE/<sha>/$/amodx.net.cache` and
  `…/$/bijup.com.cache` under the new build. E14-PROD-CONFIG PASS — policy headers
  x-revalidation-token, x-automation-key, Accept, x-tenant-id, X-Forwarded-Host, Accept-Language,
  Next-Url, x-origin-verify, Content-Type (no `x-isr`, no `x-prerender-revalidate`). Client
  navigation on `blog.bijup.com` (`/blogroll` → `/`) and `bijup.com` (`/` → `/contact`): every `_rsc`
  200, landed. Renderer 19:03Z → 19:25Z: 160 invocations, 0 errors, 0 throttles, p99 993 ms. The old
  build prefix stays as orphans until the nightly flush / 30-day rule (same as every deploy).
- **Not done, recorded:** `@opennextjs/aws` 4.1.10–4.1.12 (middleware header filtering by
  `x-middleware-override-headers`, fetch-cache `waitUntil` patch rewrite, `fallback: false` retry,
  sharp default 0.35.5). Nothing in the security fix needs them; 4.1.11+ requires next ≥ 16.4.1, which
  this bump now satisfies. Its own slice when there is a named gain.

**Cleared — no longer debt:**
- **Backend criticals** (2026-06-01): `vitest 4.0.16 → 4.1.8`, removed the direct `@vitest/ui` devDep —
  both **GHSA-5xrq-8626-4rwp** (Vitest UI server file read/exec; dev-only, never in the Lambda runtime).
  Backend: **0 vulnerabilities; 47/47 tests pass**.
- **Non-breaking `npm audit fix`** (2026-06-29): cleared 4 HIGH + the non-breaking moderates —
  `linkify-it` (renderer, Tiptap editor chain), `form-data` (mcp-server → axios), `undici`
  (backend Lambda runtime + mcp-server), `vite` (admin + backend build), plus `markdown-it`,
  `@babel/core`, `js-yaml` (eslint path). Full rebuild green: exit 0, 8/8 workspaces.
- **`next-auth` → `uuid`** — was item 4 below; cleared by `sec-1`'s `next-auth 4.24.13 → 4.24.15`.
  `OBSERVED` 2026-07-28: `next-auth`'s manifest now declares `uuid: ^11.1.1` and the tree resolves
  `uuid@11.1.1`, so the vulnerable bundled v3/v5/v6 copy no longer exists. `uuid` does not appear
  in `npm audit` at all.
- **`jest` / `ts-jest` → `js-yaml`** — was item 5 below (~19 of the then-27 moderates); cleared
  upstream, not by us. `OBSERVED` 2026-07-28: `@istanbuljs/load-nyc-config` resolves
  `js-yaml@3.15.0`, a **patched 3.x**, and neither `js-yaml` nor `@istanbuljs/load-nyc-config`
  appears in `npm audit`. The jest tree is still in the audit, but now for `brace-expansion`
  (item 1 below) — a different advisory with a different owner. Do not read "jest is still listed"
  as "this item came back."

**Remaining — 46 findings: 43 high, 3 moderate (whole repo).** `EXECUTED` 2026-07-28 at the repo root
(`npm audit`; roots and owners enumerated from `npm audit --json`). A root-level audit covers all 8
workspaces through the hoisted `node_modules`, so "whole repo" is literal.

> **Why this is not the previous `2 high + 27 moderate`.** That line was accurate when written; the
> advisory database moved under it, in both directions. Two items cleared (`uuid`, `js-yaml` — see
> *Cleared* above, −21ish moderates), and three moved the other way: `brace-expansion` was re-rated
> **moderate → high** and gained three new advisories, which alone accounts for **36 of the 46**
> nodes; `sharp` and `react-router` are new HIGH advisories against packages that were already
> installed. Net: fewer moderates, far more highs. **A count in this file is only true as of its
> measurement date — re-run `npm audit` before acting on it, do not trust the number.**

Every remaining item needs a `--force` breaking downgrade or a deliberate version-pin bump.
**`EXECUTED` 2026-07-28: a non-breaking `npm audit fix` clears nothing** — `npm audit fix --dry-run`
reports 118 added / 45 changed / 1 removed and a post-fix count of **still 46 (43 high, 3 moderate)**.
This matters because `npm audit --json` marks items 4 and 5 below `"fixAvailable": true`; the dry-run
shows that flag is not borne out for either. **Do NOT run `npm audit fix --force`.**

Grouped by the parent that owns the fix, largest blast radius first:

1. **`brace-expansion` (HIGH) — 36 of the 46 nodes, dev/build tooling only.** Installed `1.1.16`;
   the advisories cover **`<=5.0.7`, i.e. every published version**, which is why nothing dedupes it
   away. Four advisories, all denial-of-service: zero-step sequence process hang / memory exhaustion,
   a large numeric range that defeats the documented `max` protection, and ReDoS.
   - **Owners (four independent trees, one shared leaf):** the `eslint` / `@typescript-eslint` stack
     (admin `eslint ^9.39.1`, renderer `eslint ^9`, `eslint-config-next`), the infra `jest` /
     `ts-jest` stack (`@jest/*`, `babel-jest`, `jest-*`, `ts-jest`), `open-next` (renderer build),
     and `@node-minify/core`. Reached via `glob` → `minimatch` → `brace-expansion` in most paths.
   - **`npm audit` proposes `eslint@10.8.0` (semver-major) and that clears only the eslint subtree** —
     the jest, open-next and node-minify paths keep their own copies. There is no one-bump fix.
   - **Runtime exposure: none.** Every owner is lint or test or build tooling; `brace-expansion` is
     not present in any Lambda bundle or the renderer runtime, and none of these tools expands a
     brace pattern that a tenant or end user controls — the patterns come from our own config files.
   - **Fix:** move each owner forward as its ecosystem ships a patched `minimatch`/`brace-expansion`.
     Low urgency, high node count; do **not** let the count drive priority ahead of items 2–3.
2. **`next` 16.2.x → `postcss` + `sharp` (renderer).** Two HIGH advisory roots behind one parent.
   - `postcss` (HIGH, 3 advisories): XSS via unescaped `</style>` in CSS stringify output, **and**
     arbitrary file read / information disclosure via an attacker-controlled `sourceMappingURL`.
     Build-time; the renderer does not stringify tenant content through PostCSS.
   - `sharp` **0.34.5** (HIGH): inherited libvips CVE-2026-33327 / -33328 / -35590 / -35591. Fixed in
     `sharp >= 0.35.0`. Pulled in as `next`'s optional image-optimization dependency.
     - **rev-2a/2b scope note (2026-08-08, updated by rev-2b revise cycle 2):** the ONLY `sharp`
       node in the tree is now this `next` 0.34.5 copy. `rev-2a` briefly added a direct `backend/`
       `sharp` **^0.35.0** for the review-media byte-screen, but **D-REV-4 was SUPERSEDED (human,
       2026-08-08): the byte-screen is dropped and `sharp` was removed from `backend/package.json`
       entirely** (the `review-media-screen.ts`/`review-media-ingest.ts` modules deleted). So there
       is no backend image decoder any more — imported review bytes are gated by declared type+size
       and the HUMAN moderation gate, not a decode. `dep-1` still owns closing the `next` 0.34.5
       advisory; nothing in the backend depends on `sharp`.
   - **Exposure — assess before `dep-1` closes, do not assume build-time.** `INFERRED`, not verified:
     unlike `postcss`, `sharp` runs at **request time** in Next's image optimizer, so if the deployed
     OpenNext bundle includes the image-optimization function, a malicious image reaching that path
     is live attack surface. Whoever runs `dep-1` must first establish (a) whether the deployed
     bundle ships `sharp`, and (b) whether any un-trusted image can reach it, or whether every
     optimized image originates from an authenticated tenant-admin upload. Record the answer here.
     **Partial input from `cache-6`, not an answer:** § *cache-6 residuals* → *`sharp` request-time
     exposure* confirms the function is deployed, and warns that CloudFront's current query-string
     stripping does **not** bound exposure, because the same Lambda has an unauthenticated Function
     URL. (b) must therefore be answered across every path to the function, not just the edge one.
   - **`npm audit` proposes `next@9.3.3`** — an absurd six-major downgrade; ignore it.
     **Fix:** Next.js >= 16.3 stable (16.3 was canary when first written — re-check), which carries
     both a patched `postcss` and `sharp >= 0.35.0`.
3. **`aws-cdk-lib` 2.241.0 — exact pin in `infra/package.json` (deploy-time).** `aws-cdk-lib` itself
   (HIGH, 3 advisories — OS command injection in NodejsFunction bundling, the same in Docker
   bundling, CodeBuild S3 log encryption), plus two dependencies **bundled inside the cdk tarball**:
   `fast-uri` **3.1.0** (HIGH, 4 advisories — path traversal via percent-encoded dot segments, host
   confusion via percent-encoded authority delimiters) and `yaml` 1.x (moderate — stack overflow on
   deeply nested collections).
   - Note the hoisted root `fast-uri` is already the patched `3.1.4`; the vulnerable copy is only the
     nested `node_modules/aws-cdk-lib/node_modules/fast-uri`. `npm audit` marks it
     `"fixAvailable": true`, but it is bundled, and the dry-run above confirms plain `audit fix`
     does not remove it.
   - **Fix:** bump the pin `2.241.0 → 2.262.1` (the version `npm audit` now names; it was 2.260.0
     when this entry was first written) — semver-*minor*, not major, and it shows as `--force` only
     because the version is exact-pinned. Clears all three at once.
   - **Runtime exposure:** none. CDK is build/deploy tooling, never bundled into a Lambda or the
     renderer, and never parses untrusted URLs or YAML.
   - ~~**Gated on** the CDK infra test suite~~ — **GATE SATISFIED 2026-07-28 by `test-4`.**
     `infra/test/amodx-stack.test.ts` runs a real `Template.fromStack` on every push (CI job
     `infra-synth`). Note what this gate does and does not give you: the 18 assertions — the
     original 15 plus `cache-6`'s two transport pins and `STATIC-EP`'s `(i)` edge-guard — are
     **named**, not a snapshot, so a `2.241.0 → 2.262.1` bump that changes the cache key, the
     invalidation blast radius or a flush schedule fails with the property's name — but a bump
     that changes anything *not* asserted passes silently. Before bumping, also run a manual
     `cdk synth` of both stages and diff the templates by hand; there is no baseline artifact.
4. **`react-router` / `react-router-dom` 7.18.1 (HIGH) — admin SPA.** New advisory: RSC-mode CSRF
   bypass allowing action execution before the 400 response. Vulnerable range `7.12.0 - 8.2.0`, so
   the fix is `>= 8.2.1` — **outside** admin's declared `react-router-dom: ^7.10.1`, i.e. a
   **semver-major** upgrade despite `npm audit` reporting `"fixAvailable": true` (the dry-run above
   shows that flag clears nothing).
   - **Exposure:** the admin is a Vite **client-side** SPA — it does not run React Router in RSC
     mode, which is the mode the advisory requires. `INFERRED` from admin's build setup; confirm
     before deciding, then either upgrade to 8.x during a dedicated admin slice or record a reasoned
     acceptance here. Do not fold a router major into an unrelated slice.
5. **`open-next` 3.1.3 / `esbuild` (renderer build, build-time; the 2 remaining moderates).** The
   advisories are the `esbuild --serve` dev-server CORS hole and an arbitrary file read in the same
   dev server; open-next uses esbuild as a one-shot bundler, never as a server. `--force` →
   `open-next@0.0.1` (absurd downgrade). **Fix:** move open-next forward to a release carrying
   patched esbuild.

6. **`patch-package` 8.0.1 → `yaml` 2.9.0 (root devDependency, install-time; 1 moderate).** Added by
   cache-8 for the pinned open-next SWR patch. `yaml@2.9.0` carries a moderate "stack overflow via
   deeply nested YAML collections" advisory. Exposure is **install-time only**: `patch-package` runs
   in root `postinstall`, parsing yarn lockfiles/config — it is a root devDependency, never bundled
   into any Lambda, and never parses request-time input. No production runtime path. **Fix:** upgrade
   `patch-package` when it ships a release depending on a patched `yaml`.

**Order when `dep-1` runs:** (1) ~~activate CDK infra tests + CI `cdk synth` baseline~~ **DONE
(`test-4`, 2026-07-28)** → (2) **answer the `sharp` runtime-exposure question in item 2** — it is the
only remaining item with a plausible request-time path, so it sets the urgency of everything else →
(3) bump `aws-cdk-lib → 2.262.1` (clears 1 HIGH root + bundled `fast-uri` + `yaml`) → (4) Next.js
16.3 stable for `postcss` + `sharp` → (5) move `open-next` forward for `esbuild` → (6) decide
`react-router` 8.x in an admin-owned slice → (7) let the `brace-expansion` owners age forward.

**Re-measure before acting.** `npm audit` at the repo root; `npm audit --json` for the roots/owners.
Do not carry the numbers above into a slice report without re-running them.

---

## High Priority (Missing Features)

### F-CMRC1-PRESIGN-ENTITLEMENT: a paid digital product has no delivery path
**Found:** `cmrc-1` (named there); restated by `digital-file-guard-1` (2026-11-26). **Scope:** product decision for
the human; ROADMAP slice `presign-entitlement-1`.

- `hasUserPurchasedProduct` (`backend/src/resources/presign.ts:21-58`) reads `CUSTORDER#<email>#` with projection
  `items`; those items hold only `orderNumber, total, status, createdAt, Type` (`backend/src/orders/create.ts:439-448`).
  So every non-admin caller of `GET /resources/{id}/download` is refused ("Purchase required").
  *Correction 2026-11-27 (PROJECTION-RESERVED-1):* until that slice the read itself was refused by DynamoDB (`items` is
  a reserved word, the projection named it bare), so the route answered 500, not 403. With the `#items` alias it
  answers the 403 described here (unit row in `backend/test/unit/projection-reserved-1.test.ts`).
- No site screen calls that route; only the MCP tool `resource_download_url` does (`tools/mcp-server/src/tools/assets-resources.ts`).
- The Paddle webhook fulfils nothing (`paddle-hook-1`, unverified route).
- Since `digital-file-guard-1`, the lead form also signs no link for a product's file (that was the leak, not a
  delivery path).

Result: a customer who pays for a digital product cannot get the file through the system. Fix needs a decision:
which event proves payment (`pay-1` "paid" transition, `pay-2` verified webhook), and where the customer downloads
(account page, emailed link).

### `UPLOADS_CDN_URL` is not wired to the renderer server Lambda (review photos degrade to absent)
**Found:** `rev-4` build. **Scope:** ONE env var on `infra/lib/renderer-hosting.ts` (composition
root) — deliberately deferred because `rev-4`'s writable surface bans infra edits.

`rev-4` renders approved review photos by deriving `${UPLOADS_CDN_URL}/${assetKey}` at render
(`renderer/src/lib/review-images.ts` `reviewAssetCdnBase`; the ratified rev-2a §4 pattern). The
renderer server Lambda's `environment` block (`infra/lib/renderer-hosting.ts`, the `RendererServer`
function) sets `TABLE_NAME`, `API_URL`, cache/auth vars — but **not** `UPLOADS_CDN_URL`. Backend
handlers get it from `infra/lib/api-commerce.ts`; the renderer construct is never passed it.

**Behaviour until wired:** `reviewAssetCdnBase()` returns `""` and `toPublicReviewPhotos` yields
`[]` — reviews render text/stars/author correctly, photos are omitted, serving suite stays green.
This is graceful degradation, NOT a crash. But note the caching consequence (dynamo.ts file
header): a deployed renderer missing the var would render photo-less reviews and ISR could pin them
for a year — so wiring the var is a **pre-deploy gate for rev-4**, and after wiring, existing
photo-less cached pages need a purge.

**Fix shape:** thread `uploadsCdnUrl` into `RendererHostingProps` (parent already computes
`https://${uploads.distribution.distributionDomainName}` in `amodx-stack.ts`) and add
`UPLOADS_CDN_URL: props.uploadsCdnUrl` to the `RendererServer` environment. One line + one prop.

### Chunked NextAuth session cookies are not reassembled (gated content denied)
**Found:** `cache-3` revision 4 review. **Scope:** deferred — the fix is in the dynamic twin
routes, which `cache-3` is explicitly barred from touching.

NextAuth chunks the session JWT into `next-auth.session-token.0`, `.1`, … when it exceeds the
4096-byte cookie limit (`next-auth/core/lib/cookie.js:144-160`). The dynamic twin's
`readSessionToken()`
(`renderer/src/app/[siteId]/%5Fdyn/[[...slug]]/page.tsx:33-38`) reads two exact, unchunked
names and returns `null` for anything else — it neither collects nor concatenates chunks. So
a visitor whose JWT was chunked reaches `SitePage` with `sessionToken: null` and the ACCESS
GATEKEEPER (`renderer/src/components/SitePage.tsx`) denies gated content.

What `cache-3` **did** fix is *routing*, on both layers: such a request now keys as
`x-has-session: 1` at the edge and is rewritten to the `no-store` twin at the origin, so it
can neither hit nor populate an anonymous cache entry. Do not read the `cache-3` probes
(`probe-cache3.sh` §F3/§F3b, `probe-cache3-cffunc.mjs`) as evidence that chunked
authentication works — they measure routing only.

**Fix shape:** replicate NextAuth's `SessionStore` reassembly in `readSessionToken()` —
collect every cookie whose name is `<base>` or `<base>.<i>`, sort by numeric suffix,
concatenate the values, then `decode()`. Same twin file also carries a stale comment ("Both
the plain and `__Secure-` names are in use"); under the repo's explicit `cookies` config only
the plain name is emitted (`next-auth/core/init.js:59-61` — top-level spread replaces the
default entry).

**Blast radius today:** only tenants with large Google profile claims or many custom session
fields reach 4096 bytes. Unmeasured in production; no probe exists for it.

### Tenant domain aliases are not representable
A tenant has exactly one `domain` (`TenantConfigSchema.domain`, mirrored to the `GSI_Domain`
partition key), and `renderer/src/lib/tenant-directory.ts` admits a host only on an exact
match. So `example.com` and `www.example.com` cannot both serve one tenant, and a domain
migration has no overlap window. Noted by `cache-2` (finding F2) because it is what makes the
ISR purge single-valued; if aliases are added, the fan-out point is `TenantRouting.domain` in
`backend/src/lib/revalidate-paths.ts`, plus the middleware host gate and the CloudFront alias
list. Not a defect today — no tenant is configured to need it.

### Netopia Payments (future)
Some clients need card payments via Netopia. Architecture is ready:
- Add "netopia" to paymentMethod enum and enabledPaymentMethods
- Add Netopia credentials to IntegrationsSchema
- Checkout: redirect to Netopia hosted page after order creation (status=placed, paymentStatus=pending)
- Webhook handler: on payment success → update paymentStatus to "paid"
- Return page: show confirmation
- Estimated effort: Medium (1-2 days)

### Google Reviews sync
ReviewSchema supports `source: "google"` and `googleReviewId` but there's no import/sync handler for Google Places API reviews. Need a backend handler that pulls reviews from Google My Business / Places API and writes them as ReviewSchema items.

### Reports / Analytics page
No admin page for viewing order reports, revenue charts, or product performance metrics. "Nice to have" per original spec.

### Form email notifications not implemented
`backend/src/forms/public-submit.ts` saves submissions but doesn't send notification emails to `FormDefinition.notifyEmail`. Needs SES integration similar to existing contact form handler.

### WordPress page import is text-only
`backend/src/import/wordpress.ts` converts WordPress pages to Tiptap blocks, but the conversion is shallow:
- **Images**: Converted to `[Image: url]` text placeholders instead of actual image blocks. Should check MEDIAMAP# for imported media URLs and create proper image nodes.
- **Forms**: Contact Form 7 / WPForms are converted to plain text (field labels only). Could potentially map to FormDefinition or at least create a form embed placeholder.
- **Buttons/CTAs**: Converted to plain text. Should detect `<a class="button">` patterns and create CTA blocks.
- **Layout blocks**: Gutenberg columns, hero sections, galleries are flattened to text. Complex to reverse-engineer but could detect common patterns.
- **Current state**: Acceptable for content migration (text + paragraphs work), but requires manual cleanup for rich layouts.
- **Estimated effort**: High (3-5 days for meaningful improvement)

### F-IP1-BUILTIN-ADDRESS-LOST: an old address the renderer answers first cannot be kept or redirected (2026-11-27)
Found by `import-paths-1` (`docs/slices/import-paths-1.md` "Build record"; operator ruling IP1-BUILTIN-REDIRECTS = A,
which amends the slice's scope 3).
- **What:** the serving path answers some addresses before the renderer looks up content and redirects (`ROUTE#`):
  CloudFront (`infra/lib/renderer-hosting.ts:631-652`: `/assets/*`, `/_next/static/*`, `/favicon.ico` from file
  storage; `/api/*` to the server function), Next.js (a path with `//` or `\` answers 308 to its normalised form,
  `next/dist/server/base-server.js:577-581` — for an OLD address that 308 leads on, so the importer keeps the page at the
  normalised address), the renderer's middleware
  branches (`renderer/middleware.ts` matcher `:510-515`, `/_next…`/`/api…`/`/static…` `:265-268`, `/_dyn` `:279`/`:301`,
  booking `:313`, `/tenant/`/`/_site/` `:362`/`:384`), its route handlers (`/robots.txt`, `/sitemap.xml`, `/llms.txt`,
  `/openai-feed`), the product page by id (`/products/<id>`), the home page `/`, and the site's built-in pages (the
  tenant's product, category, cart, checkout, shop, account and search prefixes; the interest list on a catalog —
  `renderer/src/components/site-page/addresses.ts` `matchCommercePrefix`). A WordPress address there (typically `/product/<x>` of a WooCommerce site
  whose product slug changed, or `/category/<x>`) cannot be kept and a redirect there is never read. The importer
  writes none; the dry run lists each one as "cannot be kept or redirected" with the reason and the page's new
  address, and the admin shows the count before the import (`backend/src/import/wp-addresses.ts` `servedBefore`).
- **Proper solution:** the renderer consults the redirect items before its built-in pages: one `GetItem` of
  `ROUTE#<path>` for a path that a built-in page would answer, a 308 when it is a redirect, else the built-in page as
  today. A change of what the renderer serves (serving contract, cache keys, one more read on those requests) — its
  own slice (`redirect-1` or after), with the serving-contract suite moved with it.
- **When:** at the first site move whose dry run lists such an address.
- **Drift risk meanwhile:** `rendererRoute` / `servedBefore` is a COPY of the serving path (CloudFront, Next.js, renderer) (pinned by IP1-F4-SERVED-BEFORE in
  `backend/test/unit/import-paths-1.test.ts`, not against the renderer itself). A new middleware branch or route
  handler must be added there too.

### IMPORT-PATHS-1 residuals (2026-11-27)
- **Non-ASCII letters**: `normalizeSlug` drops them (`/școala` → `/coala`, no transliteration), so two old addresses
  can meet (the second is refused). The redirect key of a non-ASCII old address is its path with every escape decoded
  once — the renderer's measured page-body rule (`renderer/src/lib/site-segment.ts:96-110`, serving contract
  `:4436-4443`); the measured cases are ASCII escapes, so the multibyte case is INFERRED, not run against a deployed
  renderer.
- **Option off, pre-existing (unchanged by ruling 3)**: a percent-encoded post name is stored raw (`/%c8%99coala`);
  the renderer looks up the decoded path (`/școala`), so such a page is not found (INFERRED, same evidence).
- **Pre-existing, parser**: `wxr-parser.ts` `slug.includes('__trashed')` throws when `wp:post_name` is all digits
  (fast-xml-parser reads it as a number); that post is lost with the whole parse (500). Not changed.
- **Pre-existing, content create/update**: `reservedAddressRefusal` does not refuse the addresses of
  F-IP1-BUILTIN-ADDRESS-LOST that are not built-in pages (`/api…`, `/static…`, `/tenant/…`, `/products/<id>`), so a
  page made in the admin there is stored and never served. The importer checks them (`servedBefore`); the content
  handlers do not — not changed (outside the slice's paths).

### REDIRECT-1 residuals (2026-11-27)
Record: `docs/slices/redirect-1.md` § "Build record".
- **F-REDIRECT1-REVERSE-CHAIN**: `POST /redirects` refuses a target that is a redirect, not a `from` that is the target
  of another redirect. The chain `A → B → C` forms when `A → B` commits before `B → C`, also when the two requests
  overlap (pinned: `backend/test/unit/redirect-1.test.ts`, "documented limitation"); a slug rename makes the same chain
  today. In the other order the second add is refused (`B → C` first, then `A → B` → 400 `target-is-redirect`; pinned
  by "the order that is refused"). Search engines follow a chain. A check needs one paginated read of the tenant's routes per add. Not in scope
  of REDIRECT-1 (review-1).
- **F-REDIRECT1-NON-ASCII-FROM** (REDIRECT1-NORMAL-FORM = A, ratified 2026-11-27): an old address with upper case,
  non-ASCII letters, a dot (`/camere.html`) or `%`-escapes cannot be entered by hand — refused with 400 `not-normal`,
  because `normalizeSlug` would store another address than visitors ask for, and a redirect stored elsewhere never
  answers. The WordPress importer has its own rule for such addresses (`import/wp-addresses.ts`: the decoded path).
  Follow-up only when a real old address needs it.
- **Stored `IsRedirect` values no writer produces** (operator freeze after review-3): the contract is absent → page,
  `false` → page, `true` → redirect, any other value → `POST`/`DELETE /redirects` refuse with 409 `unclassified-route`
  (the text names the value's type only) and write nothing. Such an item is inert for these handlers, not repaired; the
  renderer still serves a truthy one as a redirect. No repository writer stores one; live data not checked. A further
  finding about such values is a residual here, not a blocker of REDIRECT-1.
- **Target mark is route presence only** (operator ruling after review-0): a redirect to a built-in page (`/cart`,
  `/shop`, `/product/<slug>`) has no route and shows "target not found (no page at this address yet)" even when that
  page answers. The list cannot know whether a product exists or commerce is on.
- **`RouteSchema` name mismatch** (`packages/shared/src/content.ts`, `RouteSchema`): camelCase `isRedirect` / `redirectTo` /
  `targetNodeId`; the stored item is `IsRedirect` / `RedirectTo` / `TargetNode`. No reader uses the schema. Align or
  remove in a shared-schema change.

### Email/Password Customer Accounts via Public Cognito Pool
The public Cognito pool (`AmodxPublicPool`) is provisioned in CDK but dormant. Currently customer auth is Google-only via NextAuth. This task activates the public pool so tenants can offer email/password registration alongside Google OAuth.

**See full implementation plan:** `docs/plan-public-pool-customer-auth.md`

**Summary:** Wire the existing public Cognito pool as a NextAuth `CredentialsProvider` for sign-up/sign-in, add registration + login UI, link Cognito identities to existing `CUSTOMER#email` DynamoDB records, add password reset flow. Google OAuth continues working alongside it. Estimated effort: 3-5 days.

---

### Upload size limit is advisory, not enforced at the storage boundary
The asset upload flow (`backend/src/assets/create.ts`) uses presigned PUT URLs. Size validation occurs in two places: client-side pre-check (`admin/src/lib/upload.ts` via `validateUpload()`) and backend presign-request validation (same `validateUpload()` before generating the URL). Both check the client-declared `size` field against the limits (10MB images, 50MB videos).

**This is not hard enforcement.** Presigned PUT URLs do not support signed size conditions. A caller that reports `size: 1` in the presign request and then uploads a larger object to S3 will succeed. The client pre-check and backend validation catch all non-adversarial uploads but do not constitute a trust boundary.

**Fix:** Migrate from presigned PUT to presigned POST with a signed `content-length-range` policy condition. This is the AWS-recommended mechanism for browser uploads that require server-enforced size limits. The change touches: `backend/src/assets/create.ts` (switch from `PutObjectCommand` + `getSignedUrl` to `createPresignedPost`), `admin/src/lib/upload.ts` (switch from raw PUT to `FormData` POST with signed fields), and any other upload callers. Requires focused test coverage before merge.

**Current risk level:** Low. The gap is only exploitable by deliberately forging the size field in the authenticated API call. All honest upload paths (admin UI, MCP server) use the real `File.size`. The MIME allowlist IS enforced because `ContentType` is signed into the presigned URL.

**Same gap, second route (MIGRATION-UPLOAD-1, `docs/slices/migration-upload-1.md`):** `POST /import/upload-url` signs a presigned PUT for a migration file in the PRIVATE bucket (`migration/<tenantId>/…`, limit 40 MB). The importers that read it refuse an object over the limit before reading it (413, `backend/src/import/migration-upload.ts`), so the input size is bounded — not the parse cost, which depends on the XML structure (measured up to 49 × the file; record § Size limit); storing an oversized object until the importer deletes it or the one-day lifecycle rule `ExpireMigrationUploads` removes it is not prevented. The presigned-POST fix above would cover this route too.

**Unused public-bucket rights of the two WordPress importers (F-MU1-PUBLIC-GRANT-WIDE, MIGRATION-UPLOAD-1):** `ImportFunc` and `MediaImportFunc` keep `uploadsBucket.grantReadWrite` (`infra/lib/api-catalog.ts`). Since that slice they read their export from the private bucket and only PUT images to the public one (`lib/image-upload.ts`), so the read, list and delete rights there are unused. Narrowing to the put actions is proposed, not applied (blast radius: the featured-image and media copies).

### BACKEND-TENANT-SCOPE-1 candidate: import handlers and user list read across tenants
**Found:** `mcp-sync-1` review-0 (2026-10-15), verified on the code by the operator. **Scope:** backend only;
the MCP tools `list_users`, `import_wordpress`, `import_media` are deferred until this is fixed
(`docs/slices/mcp-sync-1.md`).

- `backend/src/import/media.ts:111-113` and `backend/src/import/wordpress.ts:89-91` call `GetObject` on
  `UPLOADS_BUCKET` with the caller-supplied `s3Key` and no tenant-prefix check, so a caller can import another
  tenant's uploaded file into its own tenant. **Fix:** refuse an `s3Key` outside the tenant's own upload prefix
  (`<tenantId>/`).
- `backend/src/users/list.ts:26-51` lists the whole Cognito pool (first page only — no `PaginationToken`) and filters
  only for non-global callers, so a global key receives every tenant's users regardless of `x-tenant-id`.
  **Fix:** scope server-side to the requested tenant and paginate.

The exception path — ratifying cross-tenant reads for a global key — is a human decision, not a slice's.

### Tiptap version skew: plugins 2.x / admin 3.x
`packages/plugins` depends on `@tiptap/core@^2` and `@tiptap/react@^2`. `admin` depends on `@tiptap/*@^3`. Both are installed separately (not deduped). The `InlineRichTextField` support component creates a standalone Tiptap 2.x ProseMirror instance that coexists with the admin's 3.x outer editor. This works because the two editors are fully isolated (no shared state, schema, or extensions), but it means:
- Duplicate editor runtime in the admin bundle
- Future contributors may assume editor helpers can be shared across both worlds
- If Tiptap 2.x stops receiving security patches, plugins must be upgraded

**Fix:** Dedicated PR to upgrade `packages/plugins` from Tiptap 2.x to 3.x. Key changes per the official migration guide: import reshuffling (`@tiptap/extensions`), `shouldRerenderOnTransaction` default change, `getPos()` can return undefined. Current plugin surface (Node.create, ReactNodeViewRenderer, NodeViewWrapper, storage injection) is low-risk but requires regression testing all 19 plugin NodeViews inside the admin editor.

## Medium Priority (Code Quality)

### PROJECTION-RESERVED-1 residuals (2026-11-27)
**Found:** `projection-reserved-1` (`docs/slices/projection-reserved-1.md`). The guard against a bare DynamoDB reserved
word has these known limits:

- **Twelve run-time sites are proven by hand, not by the scan** (content `plan.selfCondition` ×3, `glam-images` `set`
  ×1, `scheduling-db` `Expr` ×8; audit in the slice doc). `AUDITED_RUNTIME_SITES` pins them by `file kind` count, so a
  NEW site fails the test, but a change inside an existing one does not. All twelve are in modules that guarded unit
  tests import (`lang-1a-content`, `glam-images-handler`, `scheduling-db`, `scheduling-visitor-d8`,
  `scheduling-reminders`, `scheduling-feed`) — INFERRED, not traced per site.
- **Not under the run-time guard:** the renderer unit tests and the renderer serving stubs (renderer expressions are
  covered by the static scan only), and the staging integration suites
  (`backend/test/*.ts`, real DynamoDB). Every backend unit test is under it: the four files that replace
  `@aws-sdk/lib-dynamodb` themselves return it through `guardCommandClasses`, a rule a test row enforces (review
  finding PR1-GUARD-BYPASS). A replacement that bypasses `vi.mock` (a deep import of the SDK's `dist-*` files) is not
  caught by that row.
- **Reserved words only.** The guard does not check the other DynamoDB expression rules: an unused alias or value
  (refused), a syntax error, or a name with characters that need an alias (`-`, a literal `.`).
- **The scan is a lint, not a proof** (operator ruling PR1-STATIC-SCOPE). It is syntactic and per file and models the
  construction forms the repository uses today: literals, templates, `+`, `?:`, constants, `let` slots (`=` and a
  separator-led `+=`), `const` arrays changed only by dot `push` / `unshift`, read-only dot calls with an arrow
  callback of at most two parameters, object-literal properties, same-file returns and same-file call arguments. A use
  it recognizes as outside that list makes the read unresolved, where it can tell; **a change through a form it does
  not model can pass as clean** — see F-RESERVED-SCAN-LIMITS below. Also not seen: a site whose key comes from a
  value the scan cannot resolve (`{ [k]: … }` with `k` from data), and, for an object the scan reaches as the argument
  of a same-file call (a parameter), a write made to it under yet another name. The "at least 290 sites" row catches a
  scan that breaks, not one that misses a new pattern.
- **The word list is a copy** (2026-11-27). Refresh: the `curl` of the header URL; the test pins 573.

### CMRC-1B residuals (2026-11-28)
**Found / left by:** `cmrc-1b` (`docs/slices/cmrc-1b.md`). None is fixed there.

- **The renderer's role still reads the whole main table** (`infra/lib/renderer-hosting.ts`, `grantReadData`), where
  every order and customer item still is. `cmrc-1b` removed two of the three places where renderer CODE reads them;
  the property "customer data out of the renderer's reach" (`docs/VISION.md`, guarantee 2) is true only after
  `cmrc-4` (storage) and `cmrc-6` (removal of the old items). Deferred debt D1 of `docs/slices/cmrc-1.md` § 10.2.
- **One renderer read of a commerce-private item is left:** `getOrderForCustomer`
  (`renderer/src/lib/dynamo-customer-reads.ts`), the order confirmation and tracking pages. It waits for decision
  CMRC-ORDER-LOOKUP-AUTHORITY and blocks `cmrc-4` (cutover gate). D5. **Closed by `cmrc-1l` (built 2026-11-28):** the
  read goes through `POST /customer/order-lookup` and the file is deleted (§ *CMRC-1L residuals* below).
- **`authOptions` is built three times** in `account/orders/route.ts` and `profile/route.ts`. D4; not touched.
- **F-CMRC1B-ACCOUNT-PAGE-HIDES-FAILURE** — `AccountPageView.tsx:101-102` reads a failed answer of
  `/api/account/orders` as `{ orders: [] }` and of `/api/profile` as `null`. A signed-in customer then sees an empty
  order list and an empty profile, with no error. True before `cmrc-1b` for a DynamoDB failure; since `cmrc-1b` also
  for a failed backend call (and during a deploy window in which the renderer's new code runs before the two routes
  exist). Fix: an error state on the page (a visible change; the human's decision).
- **F-CMRC1B-NO-TIMEOUT / latency** — `callBackend` (`renderer/src/lib/api-client.ts`) has no timeout of its own
  (unchanged from the booking proxy). Each account read is now one API-gateway call with the authorizer function and
  one read function, instead of one DynamoDB call from the renderer: slower, and a cold start is possible. NOT
  measured; the operator's staging run of the account page shows it.
- **F-CMRC1B-EVENTBUS-LOOP** — the commerce, catalog, engagement and main API stacks grant `events:PutEvents` to
  EVERY function by a loop (`infra/lib/api-commerce.ts`, `api-catalog.ts`, `api-engagement.ts`, `api.ts`), also to
  functions that only read. `cmrc-1b` excludes its two new read functions from the commerce loop; the existing
  read-only functions keep the grant. A per-function switch (the scheduling stack's `wiring.audit`) would close it;
  that changes existing roles and needs a named gain.
- **F-CMRC1B-PARENT-HEADROOM** — the parent CloudFormation template is at about 479 of 500 resources with the new
  table (`infra/test/amodx-stack.test.ts`, row `(sched1b-4)`): 21 left. A stateful resource cannot move to a nested
  stack without replacement, so the next parent resources need a plan.
- **F-CMRC1B-RENDERER-KEY-SCOPE-COMMENT** — the comment above `getRendererKey` lists the routes the renderer key
  reaches; `cmrc-1b` added its two, but the list still omits the scheduling visitor routes and the three public form
  proxies. `docs/authentication-architecture.md` § "routes that accept RENDERER role" is the fuller list.
- **F-CMRC1B-SCANCOMMAND-IMPORT** — `renderer/src/lib/dynamo.ts:47` imports `ScanCommand` and no line uses it
  (EXECUTED: `grep -n ScanCommand renderer/src/lib/dynamo.ts` → the import only). An unused import of the command that
  Critical Rule 2 forbids; remove it in a slice that owns `dynamo.ts`.
- **F-CMRC1B-APICLIENT-COMMENT** — the header comment of `renderer/src/lib/dynamo.ts` (lines 42-45) says that the
  callers of `lib/api-client.ts` "forward the empty key" and that the key is reached "only from `/api/*` handlers".
  `callBackend` (in that file since `cmrc-1b`; `forward` of the booking proxy since `sched-1g`) forwards no empty
  key — it makes no call — and the booking routes are not under `/api/`. The outcome the comment protects (no 200
  with empty data) holds. The two documents that state the same rule are corrected
  (`renderer/ARCHITECTURE.md` § read layer, `docs/caching-architecture.md`); the source comment is not: `cmrc-1b`
  may change one line of `dynamo.ts` (the re-export). Proposed text: "…its callers forward the empty key, or — the
  `callBackend` users — make no call; either way the route answers a non-2xx". **Corrected by `cmrc-1l`** with a dated
  addition under the old text (the old sentences stay as the record of the 2026-07 grep): `callBackend` forwards no
  empty key, and since `cmrc-1l` it is reached from one render path (`SitePage`, the order pages).
- **F-CMRC1B-MAP-STALE** — `renderer/src/lib/dynamo_ts_MAP.md` still lists `getOrderForCustomer`,
  `getCustomerOrders`, `getCustomerProfile` at line numbers of `dynamo.ts` before `refactor-renderer-reads-1`. A
  generated map; not regenerated by `cmrc-1b`.
- **After a rollback of `cmrc-1b` the empty table stays** (`RETAIN`). The next deploy that declares it fails on the
  existing name until the operator deletes the empty table (item count 0 checked first) or imports it.

### CMRC-1L residuals (2026-11-28)
**Found / left by:** `cmrc-1l` (`docs/slices/cmrc-1l.md`). None is fixed there.

- **The order-page read is an EXCEPTION to PD-002, by an operator ruling that the human has not yet confirmed**
  (`docs/platform-decisions.md`, PD-002 amendment 2026-11-28; decision CMRC-ORDER-LOOKUP-AUTHORITY = A,
  `docs/slices/cmrc-1.md` § 8). Whoever holds a confirmation or tracking link sees the buyer's name, phone, address
  and items. The human may overrule it: option C (token links) retires the exception and needs its own slice.
- **F-CMRC1-EMAIL-IN-PAGE-URL stays open** (D3 of `docs/slices/cmrc-1.md` § 10.2): the email is in the address of the
  confirmation and tracking pages (`CheckoutPageView.tsx`, `AccountPageView.tsx`), so in the browser history and
  possibly in logs. `cmrc-1l` moves the email into a POST body on the renderer → backend hop only.
- **The renderer's role still reads the whole main table**, where every order and customer item still is.
  `cmrc-1l` removed the last place where renderer CODE reads one. `docs/VISION.md` guarantee 2 is true only after
  `cmrc-4` and `cmrc-6`. Deferred debt D1.
- **F-CMRC1-PUBLIC-ORDER-GET stays open** — the anonymous `GET /public/orders/{id}?email=` uses the same proof with
  no renderer key, answers more than the 17 fields, and normalizes both sides of the email comparison
  (`backend/src/orders/public-get.ts`). Not covered by the PD-002 exception. `cmrc-5`.
- **F-CMRC1L-DEPLOY-WINDOW** — the route and the renderer's new code ship in one stack deploy. If the renderer's
  new code runs before the route exists, the API gateway answers its own 404; the renderer treats that as a failed
  dependency (not as "not found"), so the confirmation and tracking pages WITH an order id and an email answer HTTP
  500 for those minutes. Nothing is written; a reload after the deploy shows the order. A buyer who finishes a
  checkout in that window sees an error page instead of the confirmation (the order exists and its mail is sent).
  Avoided by the two-step deploy (`docs/slices/cmrc-1l.md` § *Migration / deployment notes*).
- **F-CMRC1B-NO-TIMEOUT now also covers the order pages** — `callBackend` has no timeout of its own. A backend call
  that never answers ends at the renderer function's 15 s limit (`infra/lib/renderer-hosting.ts`), as a DynamoDB call
  that never answers did. NOT measured. Each order-page read is now an API-gateway call with the authorizer function
  and one read function: slower than the direct GetItem, and a cold start is possible on the page a buyer sees right
  after paying.
- **F-CMRC1L-BUNDLE-COVERAGE** — no row of `npm run test:serving-bundle` requests an order page with an order (the
  backend stub's journal is empty on that target). The order read through `fetch` inside the OpenNext bundle is
  proven on the `next start` target only (rows `loc1-*`, `cm1-*`, `cdl2-*`) and by the operator's staging check. A
  bundle row for one confirmation and one tracking page would close it (a new row; not added: the packet froze the
  row counts).
- **F-CMRC1L-CONFIRM-NOT-FOUND-LOOK** — the confirmation page shows "Thank you for your order!" for an order id that
  does not exist and for an email that is not equal, exactly as when no order was requested (pre-existing;
  preserved). The tracking page says "Order Not Found" for the same inputs.
- **F-CMRC1L-SITEPAGE-COMMENT** — the header of `renderer/src/components/SitePage.tsx` says "Customer-private data
  is fetched via session-validating API routes, not SSR". Not true for the order pages (before and after this slice:
  they are server-rendered and check no session). Not edited: the slice changes one import of that file.
- **The serving harness holds a second statement of the lookup rule** (`renderer/test/serving-contract/backend-stub.mjs`):
  a change of the backend rule must be made there too, or rows that request an order page fail. The field list and
  `normalizeEmail` are imported from `@amodx/shared`, so only the comparison itself is written twice.
- **A local `next dev` renderer now needs `API_URL` and a renderer key for the order pages** (before: the table and
  AWS credentials). Without them a confirmation or tracking address with an order id and an email fails to render.
- **F-CMRC1B-MAP-STALE grows** — `renderer/src/lib/dynamo_ts_MAP.md` still lists `getOrderForCustomer`; the maps of
  `renderer/test/serving-contract/` do not know `backend-stub.mjs`. Generated maps; not regenerated.
- **F-CMRC1-CONFIRM-DISCOUNT, F-CMRC1-CUSTORDER-STATUS, F-CMRC1-REQUIREROLE-NAME** of the specification stay open and
  are preserved (`discount` is one of the 17 fields and no runtime writer stores it).

### CMRC-2A residuals (2026-11-28)
**Found / left by:** `cmrc-2a` (`docs/slices/cmrc-2a.md`). None is fixed there.

- **The tool is not yet proven against DynamoDB.** `scripts/migrate-commerce-private-table.ts` is proven against an
  in-memory double that accepts exactly its four command forms. Its file rules (`scripts/commerce-private-table/files.ts`)
  are proven against a file-system double and against `node:fs` in a temporary directory on the builder's machine
  (macOS); the entry file itself (the wiring of the real client and `node:fs`) is run by no test. Open until the operator's staging run: `ConsistentRead`
  on the Queries, the error name `ConditionalCheckFailedException` of a refused conditional Put, the number texts
  DynamoDB returns, a real partition size. Closes `docs/slices/cmrc-1.md` § 10.2 D2 for the tests and the missing modes.
- **No restore tool for the NDJSON export** of `purge` and `discard`. The line format is defined (the item in
  canonical, lossless form with its SHA-256); a restore is written when one is needed. Until then a restore is the
  DynamoDB backup named by `--backup-ref`.
- **F-CMRC2A-AUDIT — decision closed 2026-12-12 (CMRC-4):** new order events omit UUID and note;
  see [operator ruling C](slices/cmrc-4.md). Historical `AUDIT#` rows still contain test-order references
  and possibly free text. Discard does not remove them. Do not treat restarted numbers as unique across cutover.
- **F-CMRC4-PAYMENT-NOTE-UNSTORED — implementation closed 2026-12-12, operator gates pending:**
  [payment-note-1](slices/payment-note-1.md) adds `internalNote`, atomically stored per applied transition in
  admin-only `paymentHistory`, filtered from public GET. Legacy `note` intentionally stays mail-only; no backfill.
- **F-PAYMENT-NOTE1-PUBLIC-DENY-LIST:** public-get explicitly removes paymentHistory, internalNotes and keys,
  but still passes other attributes through. Any later private attribute must audit this path before writing it.
  A full public allow-list contract (which changes legacy response-field evolution) is proposed for cmrc-5 (not allocated here).
- **F-PAYMENT-NOTE1-STATUS-DESCRIPTION:** MCP update_order_status describes its `note` as internal, but the
  status handler stores it in public statusHistory and mails it. Correct the description in a status/MCP slice;
  no status behavior change here. Payment internalNote does not use this tool or history.
- **F-PAYMENT-NOTE1-LIVE-PROOF:** no deployed payment-note/browser/SES or real DynamoDB proof by builder.
  Operator must verify private readback, public filtering and the stack update/rollback freeze before release.
  No editing/deletion/search or backfill is provided, per non-scope. Full rollback to the old public reader is
  unsafe after history exists; keep the filter or fix forward (slice deployment notes).
- **CMRC-4 residuals:** main SYSTEM mail hashes are guessable and the new key starts a fresh hourly budget.
  Create retains main read/write for catalog, coupon and mail; download reads main metadata/products.
  Status and payment still have main read/write although today only tenant reads are needed. Narrow separately.
  Reverse migration refuses differing existing items; rollback needs conflict resolution or accepted loss.
- **F-CMRC2A-STALE-COMMENT** and **F-CMRC2A-CLAUDE-MD** (rule 10) corrected in CMRC-4. The Commands
  comment about typecheck omits the additional tool step.
- **F-CMRC2A-COUNTER-PREFIX:** the order counter is selected by `begins_with(SK, <its whole key>)`, as § 6 states the
  predicate. A later key that starts with the same text would be copied, verified and purged with it. None exists today.
- **`verify --post-cutover` cannot say when a commerce-table key outside the manifest was created** (operator ruling
  CMRC2A-Q6-RELEASE-EVIDENCE = B; slice record D4; `docs/slices/cmrc-1.md` § 6, note of 2026-11-28). It lists those
  keys and counts them. Q6 is passed only with the operator's freeze record (freeze on from before P1 until the
  release deploy; P2 showed every writer refusing). That check is manual and blocking in `cmrc-4`.
- **"The detail file" of that ruling is read as the tool's report** (slice record D17): the keys are report lines, the
  operator keeps the report with the shell function `keep` of the runbook, which also keeps the exit status (a plain
  pipe to `tee` returns 0 for a refused run). A separate key file would be one more output; not built.
- **`verify --post-cutover` does not check that every manifest key still has its main-table item** (slice record D5;
  review-1 F06): the ruling ratifies three statements and this is none of them. The last line of the report gives the
  count of manifest keys and of main-table items; a smaller second count before `cmrc-6` needs a look by the operator.
- **The capture function `keep` is runbook text, not a tested program:** verified by hand in bash and zsh on the
  builder's machine (macOS). If the operator's shell is another one, verify `keep` there first with `cmrc --help`
  (status 0) and with a refused request (status 1).
- **The root `typecheck` script calls `tsc` for `scripts/commerce-private-table/tsconfig.json`**, and the root
  `package.json` does not list `typescript`: the binary is there because every workspace depends on it.
- **Generated maps** `scripts/MAP.md` and `scripts/migrate-commerce-private-table_ts_MAP.md` describe the old file
  until `rmap` is refreshed.

### CMRC-2B residuals (2026-11-28)
**Found / left by:** `cmrc-2b` (`docs/slices/cmrc-2b.md`). None is fixed there.

- **Not yet proven on AWS:** that `./deploy.sh` brings the list to the five functions, that Lambda takes the empty
  value, and that the five probes answer as stated. Open until the operator's staging procedure.
- **F-CMRC2B-CHECKOUT-TEXT:** the checkout shows the freeze text as the server sends it, in English on every shop (as
  for the route's other refusals). A localized text needs a code → locale-key mapping in `CheckoutPageView.tsx` and
  approved RO/DE/FR texts. Minutes of exposure per copy.
- **F-CMRC2B-PROFILE-SILENT:** the account page's profile form shows nothing on any non-OK save answer (the freeze
  included); the form stays open. Pre-existing for every failure.
- **F-CMRC2B-MCP-REASON:** MCP `update_order_status` returns `isError` with axios's message only ("Request failed with
  status code 503"); the helper `apiError` of `tools/mcp-server/src/tool-helpers.ts` would show the server's reason.
- **A well-formed but wrong tenant id freezes nothing** for the intended shop; only the operator's probe P2 finds it.
- **F-CMRC2B-NO-IMPLICIT-RETURNS:** `backend/tsconfig.json` does not set `noImplicitReturns`, so a `switch` over a
  closed sum in a function that may return `undefined` compiles clean when a variant has no case (review-0 of
  `cmrc-2b`, R1). `lib/commerce-freeze.ts` closes it locally with a `never` check. Setting the option for the whole
  backend is a package-wide change; its fallout is not measured.

### F-RESERVED-SCAN-LIMITS: known false-clean forms of the reserved-word lint (2026-11-27)
**Found:** `projection-reserved-1` review 2; scope frozen by the operator ruling PR1-STATIC-SCOPE
(`docs/slices/projection-reserved-1.md`). The static lint (`scanExpressionSites`,
`backend/test/unit/dynamo-expression-guard.ts`) is a lint for the forms the repository uses today, not a proof. The
reviewer executed each construction below and the lint resolved it as clean (zero reserved words, zero unresolved
parts) although the executed expression holds `total`:

| Construction (verbatim from review 2) | Executed projection | Lint's text |
|---|---|---|
| Rest-parameter callback: `p.forEach((...a)=>{a[2][0]="total"})`, starting with `p=["id"]` | `total` | `id` |
| Parenthesised call: `(p.push)("total")`, starting with `p=["id"]` | `id, total` | `id` |
| Parenthesised bracket call: `(p["splice"])(0,1,"total")`, starting with `p=["id"]` | `total` | `id` |
| Cast-wrapped call: `(p.push as any)("total")` | (passed silently) | — |
| Inline `.filter` callback that writes: `["id","x"].filter((v,i,a)=>{a[1]="total";return true}).join(", ")` | `id, total` | `id, x` |
| Function-valued property supplied through an identifier: `function change(){this.expression="total"}; const p={expression:"id",join:change}; p.join();` | `total` | `id` |
| `unshift` then `join("")` joining name fragments: `p.unshift("tot"); p.join("")`, starting with `p=["al"]` | `total` | `altot` |
| An object imported from a module that exports it with `export { p }` | (resolved clean) | — |

The protection against a bare reserved word is, in order: (a) the run-time guard in the command constructors, for
every backend unit test that reaches an expression; (b) this lint, for code no test reaches and for the renderer;
(c) the operator's staging smoke of the list routes. The lint's audit of today's repository reports 301 sites, 0 bare
reserved words and 12 hand-audited run-time sites; a site built through one of the forms above would look clean in
that audit, so the audit does not prove that none of them occurs (not searched separately).

Also open here: two `describe` names in `backend/test/unit/projection-reserved-1.test.ts` read stronger than the
contract (`"the scan fails closed (sources scanned from text)"`, `"the static scan of every DynamoDB expression in the
repository"`); the tests were frozen in that cycle. Rename them with the proper solution.

**Proper solution:** give the renderer the run-time guard too, then delete the resolver beyond literals.
**When:** if a reserved-word defect reaches staging again.

### Review `source` enum defects — write path bypasses Zod, forcing a compat widening (F-REV1-x / D1); the two review systems' enums diverge (D2)
Surfaced by the `plan-reviews-import.md` audit (§ 2.5); recorded here with the `rev-1` slice,
which touches `ReviewSchema` but does **not** change handler behavior (packet: types-only, no
behavior change). Both are for `rev-2` to reconcile when it opens the System-A write path.

- **F-REV1-x / D1 — `create.ts` writes values the shared schema never accepted; the write path
  bypasses Zod (shared-first rule violated historically).** `backend/src/reviews/create.ts`
  persists two shapes the pre-`rev-1` `ReviewSchema` rejected, and has done so since inception:
  `source: source || "manual"` (create.ts:57) and `googleReviewId: googleReviewId || null`
  (create.ts:61). `"manual"` was **not** a member of the original `source` enum
  (`google | internal | imported`), and `googleReviewId` was `z.string().optional()`, which
  rejects `null`. The reviewer PROVED this against the working tree (`safeParse` on the exact
  persisted row returned `false`), so the "every existing row parses" backward-compat requirement
  was in direct conflict with the strict schema.
  **Resolution taken in `rev-1` (revise cycle, 2026-08-08 — evidence wins):** the SCHEMA was
  widened to describe **persisted reality** — `source` now includes `"manual"` (annotated legacy
  member; the default stays `"internal"`), and `googleReviewId` is `z.string().nullable().optional()`.
  This is a compat widening, **not** a fix of the underlying defect.
  **The underlying defect remains:** `create.ts` (and `update.ts`) write records **without ever
  parsing them through `ReviewSchema`** — a source-tree grep finds no runtime
  `ReviewSchema.parse()`/`safeParse()` in any handler; `rev-1` added only compile-time `type`
  annotations. So the write path can still drift from the contract silently, and `"manual"` — a
  value that should never be the source of a *new* review — is still what the handler writes when
  the caller omits `source`. The renderer only special-cases `"google"`, so the value renders
  identically today and hides the drift.
  **Fix (separate future slice, NOT `rev-1`):** introduce validate-on-write — parse the POST body
  with `ReviewSchema` on the create/update path and default `source` to `"internal"` (stop writing
  `"manual"`). Changing the write path is a behavior change out of scope for the types-only
  `rev-1`; it needs its own slice.
- **D2 — the two review systems' `source` enums diverge.** System A (DB), after the F-REV1-x compat
  widening: `google | internal | imported | manual`. System B (`reviews-carousel` block,
  `packages/plugins/src/reviews-carousel/schema.ts`): `google | facebook | manual`. `"facebook"`
  exists only in the block, `"imported"` only in the DB, and `"manual"`/`"internal"` are two names
  for the same idea now present (post-widening) in different combinations across the two systems.
  Any cross-system feature (e.g. rendering an imported FB review through System A) trips over this.
  Unifying them is a schema-migration decision (`rev-6` adds `"facebook"` to System A per the plan
  § 4.6; the validate-on-write fix should also retire `"manual"` in favor of `"internal"` on the
  DB side), not a cosmetic rename.

### Split Settings page into sections
The Settings page (`admin/src/pages/Settings.tsx`) is ~1300 lines covering site identity, theme, analytics, identity providers, payments, GDPR, commerce bar, URL prefixes, company details, legal links, and more. Split into tabbed sections.

Update 2026-11-27 (REFACTOR-SETTINGS-1, `docs/slices/refactor-settings-1.md`): the FILE split is done — the page
(2,666 lines then) composes one file per section under `admin/src/pages/settings/` (the largest 376 lines). The screen
is unchanged: still one long page, no tabs. Tabbed sections are an owner-visible change and need their own slice.
Left by the move (moves only): the theme card takes 11 props, because the theme-tab state (`activeTab`, the custom
themes, the Save Theme dialog) stays in the page, which unmounts its sections while `loading` (a state moved into the
card would reset after a logo upload). The findings recorded by that slice (§ *Findings, not fixed*): CLOSED by
SETTINGS-FINDINGS-1 (`docs/slices/settings-findings-1.md`, 2026-11-27) — F-RS1-THEMES-NOT-LOADED,
F-RS1-INTERFACE-READS-LIGHT, F-RS1-MODE-TODO, F-RS1-DUP-FONT-FIELDS, F-RS1-SETLINKLANGUAGE-NAME, F-RS1-STALE-MARKER,
and the first-Save observation of its closeout (characterised: harmless, not changed). Still open: F-RS1-RENDERER-COMMENT
(a comment in `renderer/test/unit/cat-variant-gallery-1-header-clearance.test.ts:151`; `renderer/` was out of scope)
and the stale git-ignored `Settings_tsx_MAP.md`. New findings: § *settings-findings-1 residuals* below.

### Extract commerce views from catch-all page
`renderer/src/app/[siteId]/[[...slug]]/page.tsx` is ~900 lines containing ProductPageView, CategoryPageView, CartPageView, CheckoutPageView, ConfirmationPageView, OrderTrackingView, and ShopPageView all inline. Extract each to its own file under `renderer/src/components/commerce/`.

---

### Mobile device orientation for button effects
Button overlay effects use time-based sweeping highlight on mobile. Desktop uses pointer tracking. Mobile could use `DeviceOrientationEvent` API for tilt-reactive specular highlights (beta → Y, gamma → X). Requires iOS `requestPermission()` from user gesture + HTTPS. Deferred because the time-based fallback is visually acceptable.

### Glow shader multi-color + speed support
The "glow" (HDR Caustics) pipeline currently uses `colors[0]` only and ignores the `speed` parameter. Since the unified effect system now allows any effect type on any context (background or button), the glow shader should be enhanced to sample from the full color array and respect the speed uniform. Low impact — current behavior is functional, just limited.

### Existing tenants with page effect intensity > 0.15
The PageEffectConfigSchema intensity cap was lowered from 0.5 to 0.15. Existing tenants with higher values stored in DynamoDB will render fine (renderer reads raw JSON, no validation). But when they open Admin > Settings, the intensity slider now caps at 0.15. Their stored value will display clamped. On save, the old higher value is replaced. No data loss but a subtle visual change they didn't request.

### ~~CDK infra test suite is a placeholder~~ — CLOSED by `test-4` (2026-07-28)
**Was:** `infra/test/infra.test.ts` was entirely commented out (CDK scaffold boilerplate) yet
reported PASS 1/1. No resource assertions, no CI synthesis step — CDK upgrades, construct
changes and dependency bumps had zero automated verification.

**Now:** the stub is deleted. `infra/test/amodx-stack.test.ts` runs a real
`Template.fromStack(new AmodxStack(...))`; at `test-4` closure it made 15 **named** assertions —
cache-key header and query allowlists, `CookieBehavior: none`, TTLs, the viewer-request
CloudFront Function on both keyed behaviors, `api/*` = CACHING_DISABLED, the S3 static behaviors,
the `cloudfront:CreateInvalidation` blast radius, and both flush schedules — each carrying the
slice or decision that ratified it. (Since grown to **18**: `cache-6` +2 transport pins,
`STATIC-EP` +1 edge-guard `(i)` — current inventory in `infra/ARCHITECTURE.md`.)
CI job `infra-synth`. Mutation-checked in five rounds.
`docs/shipped/slices/test-4-infra-truth.md` § *Build run*.

Deliberately **not** a `toMatchSnapshot()`: a snapshot over 410 resources fails on every
unrelated change and is re-blessed rather than read.

### Two `no-dotenv.cjs` copies (`renderer/` and `infra/`)
**Found:** `test-4` (2026-07-28). **Priority:** low.

`renderer/test/serving-contract/no-dotenv.cjs` (`test-2`) and `infra/test/no-dotenv.cjs`
(`test-4`) implement the same `fs`-layer `.env*` blindfold. They differ in scope — the renderer
copy is hard-scoped to `renderer/`; the infra copy must also cover `admin/`, because the synth
runs the admin vite build too — and `test-4`'s writable surface excluded `renderer/**`, so the
copy was the available move.

**Trigger for consolidating:** a third caller, or any workspace gaining a `packages/test-utils`
for another reason. Do not create such a package *for this*: it would add a build-order edge to
the monorepo to save ~40 lines. If they are ever merged, the merged file must keep both the
audit journal and the `throwIfNoEntry` handling — those are load-bearing for the `(iso*)`
assertions, not decoration.

### Stale compiled `*.js` / `*.d.ts` in `infra/lib` and `infra/bin` shadow the TypeScript sources
**Found:** `test-4` (2026-07-28). **Priority:** medium — it produced a false green once already.

`infra/lib/` and `infra/bin/` carry untracked, gitignored compiled artifacts (`amodx-stack.js`,
`renderer-hosting.js`, …) dated 2026-01-27, left over from before `infra/tsconfig.json` gained
`noEmit: true`. They predate the entire CACHE track:

    grep -c 'RendererCachePolicy\|x-has-session' infra/lib/renderer-hosting.js   -> 0
    grep -c 'DebounceFlushFunc'                  infra/lib/amodx-stack.js        -> 0

Any tool whose module resolution prefers `.js` over `.ts` silently loads that seven-month-old
stack. `infra/cdk.json` has always guarded the deploy path (`ts-node --prefer-ts-exts`);
`test-4`'s first run was NOT guarded and synthesized the stale snapshot — 10 assertions failed
for a reason that had nothing to do with the current source.

**Mitigated, not fixed:** `infra/jest.config.js` now pins
`moduleFileExtensions: ['ts','tsx','js','json','node']`, and assertion `(src1)` fails if that
ordering is removed. The files themselves were left in place on purpose: they are the
operator's working-tree detritus, and deleting them would hide the hazard from the next tool
that has no guard.

**Fix when convenient:** `rm infra/lib/*.js infra/lib/*.d.ts infra/bin/*.js infra/bin/*.d.ts`
locally, and consider whether anything still needs `npm run build -w infra` (today it is
`tsc` against a `noEmit: true` config, i.e. a typecheck wearing the name `build`).

### CDK constructs run application builds inside their constructors
**Found:** `test-4` (2026-07-28). **Priority:** medium. **Blocked on:** the standing
"no `infra/lib` changes" directive.

`RendererHosting` and `AdminHosting` shell out to real builds from their constructors —
`execSync('npm run build:open')` at `infra/lib/renderer-hosting.ts:62` and
`execSync('npm run build')` at `infra/lib/admin-hosting.ts:31` — both with an inherited
`{...process.env}`. So `cdk synth` (and therefore any synth-based test) is neither cheap nor a
pure function of the CDK source. Three consequences:

1. `cd infra && npm test` takes ≈58 s and **rebuilds `renderer/.open-next` and `admin/dist`**
   as a side effect. Both are gitignored and every deploy regenerates them, so nothing durable
   is lost — but a test that rebuilds two applications is surprising and it makes the CI job a
   multi-minute one.
2. The suite cannot be credential-free by omission. `next build` loads `renderer/.env.local`
   (a real `AMODX_API_KEY`, `TABLE_NAME`, `AWS_REGION` on this checkout) and `vite build` loads
   `admin/.env.local`. `test-4` had to add `infra/test/no-dotenv.cjs` +
   `installProcessTreeIsolation()` to close that; the leak is *in the construct*, and the test
   can only work around it from outside.
3. A future test that wants to assert a construct in isolation cannot instantiate it without
   triggering a build. `test-4` rejected stubbing `execSync` because the resulting graph
   differs from the deployed one.
4. **Consecutive runs are not independent.** `OBSERVED` 2026-07-28: a `renderer/.next/standalone`
   tree left behind by a previous run made `next build` die with
   `ENOTEMPTY: directory not empty, rmdir …/.next/standalone/node_modules/next`, which threw in
   `beforeAll` and turned **all 15** assertions red for a reason with nothing to do with infra.
   `rm -rf renderer/.next` clears it. CI is unaffected (clean checkout); a developer re-running
   locally, especially after interrupting a run, is not.

**Fix:** move build orchestration to a deploy script / `npm run` step and have the constructs
consume an already-built directory (failing loudly if it is absent). Then a synth is pure,
the test drops to seconds, and the isolation apparatus above becomes unnecessary.

### ~~`docs/caching-architecture.md` says CloudFront invalidation reaches 3 roles; the template has 4~~ — CLOSED 2026-07-28
**Found:** `test-4` (2026-07-28). **Closed:** same slice, revise cycle, by operator decision
`test4-invalidation-role-contract`.

**Was:** § *Key Architectural Decision: No CloudFront IAM on Mutation Lambdas* said
`cloudfront:CreateInvalidation` is "limited to 3 specialized Lambdas". The synthesized template
grants it to **4** roles: `DebounceFlushFunc`, `InvalidationFlushFunc`, `NightlyCacheFlushFunc`
— and `CustomCDKBucketDeployment…ServiceRole`, CDK's own asset-upload custom resource, which
gets the permission because `renderer-hosting.ts:539` passes `distribution: this.distribution`
to `s3deploy.BucketDeployment`.

**Resolution:** the template is the evidence and it wins — the contract was corrected, not the
infra. That section now states the four roles and the split that matters: 3 **request-path**
Lambdas (the least-privilege claim) + 1 **deploy-time** role that holds the action only during
`cdk deploy`. Assertion `(d)` pins both categories by name and fails on a fifth grant.

### Lockfile Linux entries are fragile (`playwright.yml` no longer deletes the lockfile)
Recorded by slice `test-1` (2026-07-27), **updated after the lockfile was repaired** in the same
slice's revise cycle. Residual 1 closed by `ci-lockfile-1` (2026-11-28): every workflow now installs
with `npm ci`.

**Was:** the committed lockfile carried `@rollup/rollup-darwin-arm64`, `lightningcss-darwin-arm64`,
`@tailwindcss/oxide-darwin-arm64`, `@unrs/resolver-binding-darwin-arm64` and `@img/sharp-darwin-arm64`
with no linux siblings. Confirmed `EXECUTED` in `node:22` on `linux/amd64`: `npm ci` from that
lockfile *succeeded* (the entries are `optional`, so npm skips them silently) and `npm run build`
then died in admin's `vite build` with
`Cannot find module @rollup/rollup-linux-x64-gnu ... (npm/cli#4828)`.

**Now:** the missing entries were **added to the lockfile by hand**, at the exact versions their
parents already pinned. 63 entries added (the linux and win32 siblings of `rollup`,
`@tailwindcss/oxide`, `unrs-resolver`, `lightningcss` and `sharp`); **0 existing entries modified,
0 removed**. Linux entries went 22 → 71. `ci.yml` uses `npm ci`, and `npm ci && npm run build`
is green in `linux/amd64 node:22`.

**Why by hand and not by regenerating.** npm resolves optional platform binaries **against the
host, seeded from the reified `node_modules`**, and will **not** backfill missing optional platform
variants into an existing lockfile. Four in-place repair attempts were run and all four were exact
no-ops: `npm install`; `npm install --package-lock-only`; the same with
`--os=linux --cpu=x64 --libc=glibc`; and `--force`. Hand-deleting the darwin child entries did not
force re-resolution either — npm left them deleted.

A clean-room regeneration (scratch dir with only the `package.json` files, no `node_modules`, no
lockfile) *does* produce the Linux entries, but it re-resolves **every** semver range at the same
time: measured at 344 version changes, 418 entries removed, 212 added. That is a fleet-wide
dependency upgrade — `@tiptap/* 3.13 → 3.29`, `tailwindcss 4.1 → 4.3`, `next 16.2.9 → 16.2.12`,
`@aws-sdk/* 3.1004 → 3.1095` — and it was **rejected** for riding along inside an unrelated CI
slice with no runtime verification behind it. The direct edit changes nothing but the platform
coverage, which is exactly the defect. If those upgrades are wanted, they are their own slice with
their own e2e evidence.

**Rules for anyone touching this in future** (recipe in `TESTING.md` § CI/CD Integration):

- Never "fix" a missing-native error by deleting the lockfile or regenerating it wholesale.
- After any lockfile edit, prove it surgical by parsing old vs new and asserting 0 modified /
  0 removed entries. `git diff`'s default myers algorithm mis-anchors large JSON insertions and
  renders unchanged blocks as delete+add; use `--diff-algorithm=histogram` to read it.

**Residual debt:**

1. **CLOSED 2026-11-28 by `ci-lockfile-1`.** Was: `playwright.yml` (and `staging-e2e.yml`) ran
   `rm -f package-lock.json && npm install`, so they installed a floating dependency set, not the
   one in the lockfile. All four workflows (`ci.yml`, `playwright.yml`, `staging-e2e.yml`,
   `security-audit.yml`) now run `npm ci` and pin Node `'22'`
   (`docs/slices/ci-lockfile-1.md`).
2. **The lockfile's Linux entries are fragile.** They are hand-maintained: any future `npm install`
   that re-resolves one of these five families can prune its foreign-platform siblings back to
   darwin-only, silently reverting CI to red — and the failure appears in `npm run build`, not in
   `npm ci`, so it reads as a build bug rather than an install bug. There is no guard. A cheap one
   would be a CI step asserting `@rollup/rollup-linux-x64-gnu` is present in `package-lock.json`;
   not implemented (`playwright.yml` is migrated since `ci-lockfile-1`; the guard is still open).
3. **Coverage is linux + win32 + the pre-existing darwin only.** The `wasm32-wasi` siblings of
   `@tailwindcss/oxide`, `unrs-resolver` and `sharp` were deliberately left out: they depend on
   `@emnapi/*`, `@napi-rs/wasm-runtime` and `@tybys/wasm-util`, none of which are in this lockfile,
   so adding them would stop being a pure platform-entry addition. android/freebsd/openbsd siblings
   were likewise not added. None are reachable from any runner this repo uses.
4. `actions/setup-node`'s `cache: npm` is now usable (it needs a valid lockfile) but was left off
   to keep the slice minimal.

`security-audit.yml` is unaffected: it already used `npm ci` and only installs, never builds.

### The Playwright workflows are pinned to `ubuntu-24.04`; raise the image together with a Playwright upgrade
**Found:** `ci-lockfile-1` revision 2 (CL1-RUNNER-OS, 2026-11-28). **Priority:** low (a pin, working as intended).

`playwright.yml` and `staging-e2e.yml` run on `ubuntu-24.04`, not `ubuntu-latest`: the recorded Playwright 1.57.0
supports Ubuntu up to 24.04 (`node_modules/playwright-core/lib/server/utils/hostPlatform.js:78-80`), and
`ubuntu-latest` rolled to 26.04, where `npx playwright install --with-deps` fails (GitHub run 46076252585). Raise the
image only together with a Playwright upgrade that supports the new image, in its own tested slice (lockfile and
manifest change; the staging scripts and the e2e suite use the recorded version). The pin ends when GitHub retires the
`ubuntu-24.04` image; INFERRED (not checked): the workflows then no longer get a runner, which is the signal to do that
upgrade.

### Orphan and archived `TRANSLATION#` membership items are never removed
**Found:** `lang-1` specification § 6.1, § 15 (carried by the operator from `lang-1a`); entered by `lang-1c`, the first
reader (2026-11-22). **Priority:** low (inert data; a read cost, not a wrong output).

A membership item `PK = TENANT#<id>, SK = TRANSLATION#<key>#<nodeId>` (`docs/database-patterns.md` § Translation Sets)
can outlive its truth: the page was archived (there is no `DELETE /content`; archiving is a `PUT` with
`status: "Archived"`, which writes no membership item), the page item is gone, or the page now holds another key or
none (for example a whole-item write by the WordPress importer that lost a race against a link, § 6.3). Nothing
removes such an item.

**What the reader does when it meets one** (the rule is in `renderer/src/lib/dynamo.ts`, the membership rule of § 6.2:
an item counts only when `CONTENT#<nodeId>#LATEST` is `Published`, its `slug` is a string, and it holds `<key>` now):
it skips the item — no alternate in the head, none in the sitemap, no write. Bound tests: rows
`lang1c-hreflang-member-invalid` (an Archived and a Draft member, an item whose page is missing, an SK without a node
id) and `lang1c-member-not-owner` (an item whose page holds another key, or none) in
`renderer/test/serving-contract/contract.test.mjs`; unit cases of the same names in
`renderer/test/unit/lang-1c-membership.test.ts`. The admin editor applies the same rule (`hasTranslationItem`,
`lang-1a`); the backend's C3 check counts Draft and Archived members on purpose (they can be published again).

**Cost of leaving it:** each stale item of a set costs one `GetItem` on every head render of that set's pages (the
render reads the set's items, then each member's LATEST). In the sitemap, stale items increase membership-query volume
but cause no per-item GetItem; the join runs in memory. Stored pages are re-rendered only after a purge, so the cost
is per origin render, not per visitor.

**Trigger for a cleanup:** a set whose stale items outnumber its members on a live site, or a measured render cost.
A cleanup would be a writer that deletes `TRANSLATION#<key>#<nodeId>` when it archives the page or removes its key —
a new write in the content handlers, with its own condition on the key, to be specified first.

## Low Priority

### RecaptchaConfigSchema.enabled field is deprecated
The `enabled` boolean in `RecaptchaConfigSchema` (`packages/shared/src/tenant-config-parts.ts`) is no longer used by the resolver. Deployment-level keys make reCAPTCHA mandatory. The field is retained for backward compatibility with existing DynamoDB records. Can be removed in a future schema migration if all tenants are re-saved (the field would simply be ignored on read).

### WGSL shader build-time validation
The `@amodx/effects` package contains WGSL shaders as TypeScript string constants. These are only validated at runtime when `device.createShaderModule()` is called in the user's browser. A reserved keyword (`ptr`) shipped to production and caused silent render failure — no console output, no visual indication, just a blank canvas.

**Required:** Add build-time WGSL validation so shader errors fail the build, not the user session.

**Recommended approach:** Naga CLI (Rust WGSL validator used by Firefox/wgpu) as a pre-build step + `wgsl_reflect` npm package for fast local checks. Either one alone would have caught the `ptr` reserved keyword issue.

**Files affected:** `packages/effects/src/shaders/*.ts` (aurora, plasma, caustics, glow, confetti)

**Current mitigation:** Runtime diagnostic logging added to `createFullscreenPipeline()` — calls `module.getCompilationInfo()` and throws with line-number diagnostics on error. This surfaces errors in the browser console but does NOT prevent bad shaders from reaching production.

### Replace `any` types in admin pages
Several admin pages (Orders, Customers, Products, etc.) use `any` types for API responses. Create proper TypeScript interfaces using the shared schemas.

### Serving-contract suite — coverage the origin cannot reach (slice `test-2`)

`renderer/test/serving-contract/` pins the origin half of `docs/caching-architecture.md`
§ *Serving contract*. Three gaps are deliberate, documented here so they stay known
positions rather than assumed coverage:

1. **The CloudFront half is untested by anything runnable.** The cache-key header allowlist,
   the query-string allowlist, and the `x-has-session` viewer-request Function
   (`infra/lib/renderer-hosting.ts`) are inline ES5 in a CDK template literal — invisible to
   `tsc`, to lint and to the `infra` suite. `cache-3` exercised them with
   `probe-cache3-cffunc.mjs`, which is **not committed** (it lives with that slice's relay
   working state). Hazards H1 and H3 both live in that layer. Owner: slice `test-4`
   (`cdk synth` assertions), which should adopt that probe rather than re-derive it.
2. **The OpenNext Lambda bundle is not driven by any committed harness.** `cache-1`
   re-measured every row through the built bundle by hand; the driver is likewise
   uncommitted. Slice-doc § Non-scope calls this out as a separate slice if wanted.
3. **Two measured rows were left unasserted** because they sit outside the ratified
   assertion list: `/_dyn/<path>` from the wire (measured `404` + `private, no-store` — a
   cache-*bypass* surface, so worth pinning) and `RSC: 1` flipping the body to
   `text/x-component` (the origin premise the H1 fix rests on). Both measured green on
   2026-07-28; see the slice doc § *Not built*.

---

## Completed

- ~~Coupon not wired through checkout~~ — DONE (server-side validation, atomic usage increment)
- ~~Delivery date picker missing from checkout~~ — DONE (mini calendar, yearly holidays, lead-day skip)
- ~~Split CDK api.ts~~ — DONE (parent + 3 NestedStacks: CatalogApi, CommerceApi, EngagementApi)
- ~~Navbar shrink-on-scroll~~ — DONE (h-16→h-12, logo shrinks, CSS transitions)
- ~~Commerce bar above navbar~~ — DONE (phone, social icons, cart total, CTA button)
- ~~availableFrom/availableUntil not enforced~~ — DONE (filtered in all public endpoints + renderer SSR)
- ~~Order workflow / status enum~~ — DONE (placed/confirmed/prepared/shipped/delivered/cancelled/annulled)
- ~~Configurable email templates~~ — DONE (per-status templates with {{variables}}, configurable recipients)
- ~~WooCommerce import: SKU + variations~~ — DONE (two-pass parsing, variable→variants mapping)
- ~~Payment methods config~~ — DONE (enabledPaymentMethods, bank transfer details in admin)
- ~~Footer enhancement~~ — DONE (company details, footer links, legal links, multi-column layout)
- ~~Product variants admin tab~~ — DONE (VariantsTab in ProductEditor with groups + options)
- ~~Customer accounts (Phase 5E)~~ — DONE (NextAuth Google OAuth, account page, order history, checkout pre-fill)

## test-3 residuals (2026-07-28, from ratification packet TEST3-SLICEDOC-STATUS)

- **F-SHARED-1 (PRODUCT BUG, migration-sensitive):** `ShippingAddressSchema.country`
  defaults to literal `"Romania"`, violating the universal-default rule; persisted
  orders carry the value. Fix needs a schema default change + decision on existing
  rows. Address: before Track B storage cutover (cmrc-4) at the latest.
  Closing note, 2026-12-12: closed in code by [COUNTRY-DEFAULT-1](slices/country-default-1.md).
  Both shipping-country and delivery-country schema defaults are now `""`; supplied countries stay unchanged.
  The order handler DOES parse the address through `OrderInputSchema`; an omitted country can change a zone
  refusal or a newly stored address. The human confirms no real production orders and no row rewrite is needed.
  Builder verification is recorded in the slice; the backend unit gate failed. Full build, serving checks and
  deployment remain with the operator. This note does not claim production closure.
  Review follow-up, 2026-12-12: four headless handler cases now cover zone refusal and order/customer address
  payloads. The backend rerun had no assertion failure; the full gate remains blocked by local-fixture permission.
  Operator closeout, 2026-12-12: the full gates (build, typecheck, all unit suites, serving, infra, MCP) passed
  outside the builder's sandbox; see the slice record. F-SHARED-1 is closed.
- **F-BACKEND-2 (PRODUCT BUG):** `isProductAvailable` compares availableFrom/Until
  against the UTC day, not tenant-local time — products flip availability at the
  wrong hour for non-UTC tenants. Address: with commerce work or sooner.
- **F-BACKEND-1:** `invalidate-cdn.ts` has no pure seam; unit coverage skipped per
  slice instruction (no src changes). Address: opportunistically when the file next
  changes (cache-4 touches it).
- **F-RENDERER-1:** `tenant-directory.ts` lacks an injectable clock/lookup; tests use
  a module-registry substitute. Acceptable; a seam only if the module grows.
- **Test files outside typecheck:** `packages/shared` and `backend` test dirs are not
  in `tsconfig.include`, so `typecheck` doesn't cover them. Address: test-4 or a
  one-line tsconfig ride-along in the next slice touching those workspaces.
  *(2026-07-28, `vid-1`: `packages/plugins/test/` joins the list — same cause, and here a
  one-line `include` widening is the WRONG fix, because that tsconfig also drives
  `npm run build` and would emit the test file into `dist/`. The correct fix for all three
  is a `tsconfig.test.json` per workspace plus a second `tsc --noEmit` invocation, which is
  three files of structure for a gap that has caught nothing yet — deferred deliberately.)*

## vid-1 residuals (2026-07-28)

Parser-module gaps in `packages/plugins/src/common/videoSource.ts`. All four are **chosen
positions**, each pinned by a test that asserts the current behaviour, so none can regress
silently into a wrong answer.

- **`youtube.com/live/{id}` and legacy `youtube.com/v/{id}` classify as `unknown`.** The
  plan enumerates four YouTube forms and these are not among them. A tenant pasting a
  livestream URL gets the graceful-degradation path (nothing rendered), not a broken embed.
  Address: one line each in `youtubeId()` when a tenant asks.
- **`youtube-nocookie.com` classifies as `unknown`.** Privacy mode is explicit non-scope in
  the slice; the plan parks it as a future tenant-level setting. Note the asymmetry this
  creates: a tenant who has *already* pasted a nocookie URL gets no embed. Address: with the
  privacy-mode setting, not before.
- **Vimeo unlisted-video privacy hashes (`vimeo.com/{id}/{hash}`) classify as `unknown`.**
  Playing those needs `?h={hash}` on the player URL, which `ParsedVideoSource` does not
  model. Emitting `player.vimeo.com/video/{id}` without it would 404 at the player — a
  broken embed is worse than no embed. Address: needs a field on `ParsedVideoSource`, so it
  is a schema-shaped change, not a regex tweak.
- **`isDirectMediaUrl`'s scheme guard is defence in depth, not output encoding.** RATIFIED
  2026-07-28 as an amendment to the plan's `direct` rule (`VID1-DIRECT-SCHEME-CONTRACT` =
  RETAIN) — so the guard itself is *not* debt, and `docs/plan-youtube-vimeo-embed.md` rule 3
  was edited to match. The debt is what it does **not** cover: it stops
  `javascript:`/`data:`/`vbscript:`/`file:` reaching `kind: "direct"`, but `vid-2` and `vid-3`
  still own not putting an arbitrary tenant string into an attribute unencoded — and
  `ParsedVideoSource.rawUrl` still carries the raw input for editor echo-back even when
  `kind` is `unknown`. Address: as part of those slices' render paths.
  *(Sharpened at revision 2, 2026-07-28: for `kind: "direct"` the plan's contract is that
  `embedUrl` **is** the raw URL — `embedUrl === rawUrl`, byte for byte, no normalization of
  any kind. So the only thing standing between a tenant-pasted string and `<video src>` on
  that path is the scheme guard plus whatever `vid-2` does. Contrast the provider path, where
  `embedUrl` is rebuilt from a validated id and none of the caller's string survives. `vid-2`
  must not read "the parser returns an embedUrl" as "the parser returns a safe embedUrl" —
  that is true for `youtube`/`vimeo` and false for `direct`.)*
  *(**Discharged for the `video` block, 2026-07-28, `vid-2`.** `video/VideoRender.tsx` never
  renders `rawUrl`; provider kinds get a URL rebuilt by `buildEmbedUrl` from the validated id;
  `direct` gets `embedUrl` inside a JSX attribute, which React escapes, and the scheme guard
  bounds it to http(s)/relative; the file uses no `dangerouslySetInnerHTML`. Pinned by
  `test/videoPlugin.test.ts` § *hostile input renders nothing*, which asserts the END-TO-END
  result — `javascript:`/`vbscript:`/`data:`/`file:` media-lookalikes and a markup-injection
  attempt all produce the empty string. **Still open for `video-hero`**, which does not use
  the parser until `vid-3`.)*
  *(**Discharged for `video-hero` too, 2026-07-28, `vid-3` — this residual is now CLOSED.**
  `video-hero/VideoHeroRender.tsx` never renders `rawUrl`; the provider kinds get a URL
  rebuilt by `buildBackgroundEmbedUrl` from the validated id; `direct` gets `embedUrl` inside
  a JSX attribute, which React escapes, bounded by the scheme guard; there is no
  `dangerouslySetInnerHTML`. This was a REAL exposure, not a formality: before `vid-3` the
  block dropped `videoSrc` into `<source src>` with no scheme check whatsoever, so
  `javascript:…/clip.mp4` reached the attribute. Pinned by
  `test/videoHeroPlugin.test.ts` § *hostile input degrades to the poster*. Note the one thing
  it does NOT cover — `posterSrc` — which is carried forward below.)*

## vid-2 residuals (2026-07-28)

Both items are **admin-side styling**, both are recorded rather than fixed because fixing
either is a design-system change with callers well outside slice `vid-2`'s writable surface.

- **No semantic `warning` token in the admin design system.** `admin/src/index.css`
  `@theme inline` defines `muted`, `accent`, `destructive`, `border`, `primary`, `secondary`,
  `card`, `popover`, `chart-1..5` and `sidebar-*` — and no warning/caution family.
  `docs/plan-youtube-vimeo-embed.md` § *Editor UX* asks for an "amber warning" on an
  unrecognized video URL; `bg-amber-50` would be a hardcoded colour (CLAUDE.md Critical
  Rule 6) and `destructive` is the wrong semantic — nothing failed, and the validation is
  deliberately warning-only and non-blocking. So `VideoEditor.tsx`'s callout uses the neutral
  fallback the slice doc prescribes: `border-border` + `bg-muted` + `text-muted-foreground`,
  with the `TriangleAlert` icon SHAPE carrying the severity. Consequence: a warning and an
  informational note are visually identical in the admin today. Address: add
  `--warning` / `--warning-foreground` to `admin/src/index.css` (light + dark) and the
  `@theme inline` map, then switch this callout and any others; it is a design-system slice,
  not a plugin slice.
- **`video/VideoEditor.tsx` retains pre-existing hardcoded chrome colours.** `vid-2` removed
  the one that was actively wrong — the fixed YouTube-red badge (`bg-red-50 text-red-600`) on
  a block that now also serves Vimeo and uploaded media — and replaced it with the detected
  provider in theme tokens. It did **not** touch `border-gray-200`, `bg-white`,
  `bg-gray-50/50`, `text-gray-700`, or the local `Input`'s `focus:border-red-500`: those are
  the shared visual language of every plugin editor in the package (see
  `html/HtmlEditor.tsx`, `reviews-carousel/ReviewsCarouselEditor.tsx`, which are wholesale
  amber), so changing them in one file would make it the odd one out rather than fix
  anything. `test/videoPlugin.test.ts` asserts vid-2 did not ADD to the set. Address: a
  package-wide editor-chrome tokenization pass, once the warning family above exists.

## vid-3 residuals (2026-07-28)

Track A is complete with `vid-3`; these are what it deliberately did not do. The first two
are the slice doc's own § Non-scope, restated here so they are findable from the debt
register rather than only from a closed slice.

- **`youtube-nocookie.com` privacy mode.** Not a parser gap that can be patched in isolation:
  a nocookie URL classifies `unknown` today (`vid-1` residuals above), and the plan parks the
  fix as a TENANT-LEVEL setting — the tenant chooses privacy mode and every embed on the site
  switches origin. That means a `TenantConfig` field, a Settings control, and a way to get
  that setting into a pure plugin render component that today receives only `{ attrs,
  tenantId? }`. Address: as a small slice of its own, not as a regex change. A future CSP must
  then allow `frame-src https://www.youtube-nocookie.com` as well.
- **oEmbed provider metadata (title, duration, channel, Vimeo thumbnails).** `vid-3`'s editor
  shows a real thumbnail for YouTube only, because YouTube has a static id-derivable URL
  (`img.youtube.com/vi/{id}/hqdefault.jpg`) and Vimeo does not — its thumbnail needs an oEmbed
  round trip. That means a network call from a plugin editor, which nothing in this package
  does today, plus caching and a failure mode. Consequence meanwhile: the Vimeo preview is an
  id-labelled placeholder, not a picture. Address: with the schema Option B work below, which
  is where fetched metadata would be stored.
- **Schema Option B — a normalized `VideoSourceSchema`.** Both blocks keep a dumb string
  (`url` / `videoSrc`) and re-parse it on every render, which is Option A of
  `docs/plan-youtube-vimeo-embed.md` § *Architecture Decisions 1* and is correct while the
  parse is a pure nanosecond regex with no metadata to keep. It stops being correct the moment
  anything needs to be STORED alongside the id — oEmbed metadata, a per-block privacy-mode
  override, a Vimeo unlisted-video hash. Address: migration of two blocks' persisted attrs, so
  it needs a real data-migration slice; do not do it incidentally.
- **The `video-hero` cover sizer is viewport-relative, not container-relative.** The ratified
  sizer (plan § Phase 3) uses `177.7778vh` / `100vh` / `56.25vw`, while the hero section is
  `min-h-[70vh]` — a *minimum*. If an author's headline, subheadline and CTA push the section
  TALLER than the viewport, the box can stop covering the bottom of it and the overlay colour
  shows through. Not reachable at default content lengths, and over-covering (the normal case)
  is harmless because the section is `overflow-hidden`. A container-relative version needs
  `container-type: size` on the section plus `cqw`/`cqh` units — well supported now, but it
  changes the ratified geometry, so it is a decision, not a tidy-up. Address: only if the
  operator's landscape/portrait checks find a real case.
- **`posterSrc` is not validated anywhere.** `vid-3` put `videoSrc` behind the parser's scheme
  guard and thereby closed the `vid-1` residual for this block — but `posterSrc` is an IMAGE
  URL, outside `parseVideoSource`'s domain, and still reaches `<img src>` / `<video poster>`
  exactly as it did before. Unchanged pre-existing surface, and the same is true of every
  image-bearing plugin in the package (`image`, `hero`, `carousel`, `testimonials`), so this
  is a package-wide gap rather than a `video-hero` one. Bounded by the fact that the value
  comes from an authenticated tenant admin and lands in a React-escaped attribute; a
  `javascript:` URL in `src` is inert in every current browser (unlike `href`). Address: a
  shared image-URL guard applied across the package, if it is judged worth the surface.

## fnd-1 residuals (2026-07-28)

`fnd-1` added `normalizeEmail()` to `@amodx/shared` and **deliberately changed zero call
sites** (its § Non-scope). The estate therefore still normalizes email identity inline and
inconsistently — that is not a regression the slice introduced, it is the pre-existing state
the slice exists to make fixable. Everything below is `fnd-2`'s work; the full table with
`file:line` is `docs/shipped/slices/fnd-1-normalize-email.md` § *Call-site inventory*.

- **Three email-keyed reads apply NO normalization at all — the highest-priority item.**
  `backend/src/customers/get.ts:24` and `:35` and `backend/src/customers/update.ts:31` build
  `CUSTOMER#<email>` / `CUSTORDER#<email>#` straight from a raw path parameter, while
  checkout (`backend/src/orders/create.ts:337`) writes the key lowercased. An admin opening
  `Customer@x.com` therefore misses the record checkout wrote as `customer@x.com` and sees
  "not found" rather than an error. Pre-existing; unchanged by `fnd-1`.
- **Eleven inline `.toLowerCase()` sites lowercase but never `trim()` or NFKC** (5 files).
  Two are not merely key reads: `backend/src/orders/public-get.ts:23` is the **authorization**
  compare for anonymous order lookup, and `backend/src/resources/presign.ts:35` gates signed
  asset URLs by order history. A migration that changes normalization changes what those two
  admit — `fnd-2` must treat them as security-relevant, not as mechanical replacements.
- **`EMAILLIMIT#<email>` is bypassable by encoding.** `backend/src/orders/create.ts:393` keys
  the order-confirmation email rate limit on a lowercased-only address, so `a@x.com` and a
  fullwidth or decomposed-accent variant get independent hourly budgets. Low severity (the
  limit is anti-bombing, not authorization) but it is a real hole in a control that exists.
- **Validation runs before normalization, i.e. the wrong way round.**
  `backend/src/orders/create.ts:30` parses the raw body with `OrderInputSchema` and lowercases
  at `:293`, so the value actually persisted was never validated in the form it was persisted
  in. The verdicts differ in practice — a fullwidth `＠` address fails `z.string().email()`
  raw and passes after NFKC. `fnd-1` pins the *rule* by test; `fnd-2` fixes the *call sites*.
- **`fnd-2` is a key migration, not a refactor.** Any persisted `CUSTOMER#<email>` whose stored
  form differs from `normalizeEmail(email)` becomes unreachable the moment its readers switch.
  It needs expand-before-contract: dual-read old+new keys, backfill, then contract. Do not
  schedule it as a mechanical find-and-replace.
- **Accepted, not debt (recorded so it is not "fixed" by mistake):** the Unicode default
  lowercase of `İ` (U+0130) is `i` + COMBINING DOT ABOVE, so `İSMAIL@x.com` and `ismail@x.com`
  are different identities. The alternative, `toLocaleLowerCase("tr")`, makes the identity key
  depend on ambient locale. Determinism wins; if a tenant ever hits it, the fix is a support
  merge, not a change to the function.

## cache-6 residuals (2026-07-28)

### `_next/image*` webp/avif negotiation does not happen at the edge
**Found:** `cache-6`. **Priority:** medium (bandwidth, not correctness). **Pre-existing** —
`cache-6` did not introduce it and did not widen it.

The OpenNext image adapter emits `Vary: Accept` and Next's optimizer selects the output format
from the request's `Accept` header. CloudFront does not honour origin `Vary`, and `Accept` is
in neither `ImageCachePolicy`'s key nor any origin request policy on that behavior, so the
optimizer always sees no `Accept` and falls back to the source format. Identical under the
managed `CACHING_OPTIMIZED` policy this replaced: `cache-6` changed which *query parameters*
are keyed, not which *headers* are.

**Do not fix by adding `Accept` to the cache key.** Raw `Accept` strings are high-cardinality
and would fragment every image across browser versions — the same fragmentation `cache-3`
removed from the default behavior's query allowlist. The shape that works is a normalized
one-bit-per-format header derived in a viewer-request CloudFront Function, exactly as
`x-has-session` is derived. Not scoped.

**Trigger for doing it:** image bandwidth showing up in the CloudFront bill, or a Lighthouse
"serve images in next-gen formats" finding on a real tenant.

### Nothing derives the CloudFront allowlists from the code that depends on them
**Found:** `cache-6`. **Priority:** medium.

Both `cache-6` defects are the same shape: *an input the application requires was absent from a
CDK allowlist, and CloudFront deleted it*. Assertions `(g)` and `(h)` in
`infra/test/amodx-stack.test.ts` now pin both lists exactly, which stops a regression — but
nothing detects the **next** omission, because nothing extracts the required set from the
consumers (`renderer/src/app/api/revalidate/route.ts`'s `headers.get('x-revalidation-token')`,
the optimizer's `const { url, w, q } = query`).

**The next omission arrived (`cache-7`, 2026-08-05), exactly as predicted.** A third header
pair required by a consumer — `x-prerender-revalidate` + `x-isr`, sent by open-next's
RevalidationFunction (`node_modules/open-next/dist/adapters/revalidate.js:25-26`) — was absent
from the same `(h)` allowlist, so background ISR regeneration was a no-op for every page in
prod. It was caught by an operator reading CloudWatch, not by any guard; assertion `(h)` was
updated to ten headers *after* the fact. The consumer this time is a `headers: {...}` literal
inside open-next's *own bundled source*, i.e. the harder-to-extract side this item already
flagged.

**A third instance surfaced (`STATIC-EP`, 2026-08-08) — and this time the ORP could not absorb the
fix, which is its own lesson.** `renderer/src/lib/origin-guard.ts` (`isFirstPartyWrite`) needs the
browser `Origin` header to reject cross-site/opaque-origin writes to the anonymous
`/api/consent|contact|leads` proxies, but `Origin` was absent from the `(h)` allowlist, so
CloudFront stripped it and the guard was inert in production. The CYCLE-1 fix added `Origin` as an
eleventh ORP header — and it **failed deploy on CloudFront's hard 10-header origin-request-policy
cap** (staging caught it, rolled back; prod untouched). So `Origin` cannot ride the ORP at all: the
list is full. Resolution (D-STATIC-EP-ORIGIN, human-ratified 2026-08-09): the origin barrier moved
into the viewer-request CloudFront Function (`STATIC_EP_EDGE_ORIGIN_GUARD`), which sees `Origin`
regardless of the cap and 403s the hostile POST at the edge; the renderer guard stays as inert-safe
belt-and-suspenders. Two standing lessons: (1) the ORP is a **capacity-bounded** resource — the next
required header has nowhere to go, so a header dependency must now consider the edge function as the
alternative transport; (2) the extract-both-sides trigger below still applies, but the consumer here
is now the edge function itself, pinned instead by assertion `(i)` (which drives the deployed guard
source over its decision table — the divergence guard this item asks for, achieved for this case).

`cache-3`'s `probe-cache3-cffunc.mjs` §C is the pattern that would close it — extract both
sides, fail on divergence. Deliberately not applied here: one of the two consumer sides is a
destructure inside Next's own bundled source, so the extraction would be far more fragile than
the cookie-name comparison it would be modelled on, and a flaky guard on a deploy-gating suite
is worse than a documented gap.

### `sharp` request-time exposure — `cache-6` enables one path; `dep-1` still owns the answer
**Found:** `cache-6`, as a ripple of D2. **Priority:** informational; owner is `dep-1`.

The dependency tracker's item 2 asks whoever runs `dep-1` to establish "(a) whether the
deployed bundle ships `sharp`, and (b) whether any un-trusted image can reach it". `cache-6`
supplies half of (a): the image-optimization Lambda **is** deployed and
`renderer/.open-next/image-optimization-function/` **is** built into the stack (`OBSERVED`).

**Correction, 2026-07-28 (review iteration 0).** The first version of this entry claimed live
request-time exposure is "zero today", on the grounds that CloudFront strips the query string
so every request 500s before an image is fetched or decoded. **That does not follow, and the
claim is withdrawn.** CloudFront is not the only path to the function. The same Lambda carries
its own Function URL with `AuthType: NONE` and a `lambda:InvokeFunctionUrl` permission for
`Principal: "*"` — `OBSERVED` in `infra/cdk.out/AmodxStack.template.json`
(`RendererHostingImageOptFunctionFunctionUrl279D4F6A`,
`RendererHostingImageOptFunctioninvokefunctionurl3C0532AE`), source
`infra/lib/renderer-hosting.ts:152-154`. A request sent straight to that URL never traverses
the distribution, so nothing strips its query string and it reaches the optimizer **today**.
Edge behaviour bounds one path; it establishes nothing about exposure.

The accurate statement is therefore: **`cache-6` enables the CloudFront path to the optimizer.
It neither creates nor removes the Function-URL path, and it neither raises nor lowers the
exposure `dep-1` has to characterise.** What `dep-1` must still determine is unchanged in
substance and now explicitly two-part: the **reachable input set** — which `url` values the
optimizer will actually fetch and decode, across *every* path that reaches it, not just the
CloudFront one — and the `sharp` version that is actually shipped in the bundle.

One lead, offered as a lead and not an answer: the built bundle contains the literal string
`remotePatterns:[]` (`OBSERVED` in `renderer/.open-next/image-optimization-function/index.mjs`;
`renderer/next.config.*` sets no `images` config, so this is Next's default). *If* that is the
config the request path actually consults, it would reject absolute remote URLs and leave only
same-origin `url` values. Whether it is, is `INFERRED` and unverified — it is exactly the kind
of thing `dep-1` must confirm from the request path rather than assume from a string match.

None of this is a reason to hold the fix — a broken image pipeline is the larger harm — but
`dep-1`'s `sharp >= 0.35.0` bump is on the critical path either way.

## Image optimization: second, deeper defect (2026-07-28, staging probes post-cache-6)

- **What:** with cache-6's transport fix deployed (query params now reach the image
  Lambda), the optimizer fails at its upstream fetch: `TypeError: a is not a function`
  (CloudWatch, ImageOptFunction) — the open-next@3.1.3 image handler is
  runtime-incompatible with next@16. Layer 1 of the defect (CloudFront stripping
  url/w/q) is FIXED; layer 2 makes optimized images still 500 until resolved.
- **Prod impact:** unchanged from before (images were already 500 via layer 1); no
  regression from any Track CACHE deploy.
- **Proper solution:** the open-next upgrade slice (option C lineage from CACHE-1-D2):
  upgrade open-next to a Next-16-supporting major, re-run the FULL serving-contract
  suite (test-2) + live probe suite — the upgrade swaps the entire serving adapter, so
  it is its own production-sensitive slice, not a ride-along.
- **When:** before any tenant work that depends on next/image; otherwise next in the
  CACHE track after the combined deploy ships.
- **Status:** OPEN

## MCP server runtime floor (2026-08-01, resolved incident)

- **What happened:** SEC-1's @modelcontextprotocol/sdk bump requires Node >= 20 (uses
  the `File` global). Claude Desktop resolved an older node -> server crashed
  ~7s after initialize with `ReferenceError: File is not defined` ("Server
  disconnected"). Fixed by pinning `/opt/homebrew/bin/node` in
  claude_desktop_config.json (backup: .bak-2026-08-01) and declaring
  `engines.node >= 20` in tools/mcp-server/package.json.
- **Residual:** engines is advisory at runtime; a version check at server startup
  (fail-fast with a clear message, matching the existing e2366e9 fail-fast pattern)
  would make this loud. Add with the next mcp-server slice.
- **Status:** incident RESOLVED; startup version check OPEN

## EMAIL-HOTFIX-1 residuals (2026-08-01)

`EMAIL-HOTFIX-1` implemented the ratified ship-now half of D-EMAIL-6 (option D): the `From`
header now carries the tenant `siteName` as an RFC 5322 display name at all six SES send
sites, via `backend/src/lib/email-from.ts` (`formatFromHeader`). When a send site has no
tenant name in scope, the display name falls back to the platform brand label
(`DEFAULT_FROM_NAME`, "AMODX") — a bare address is never emitted. The sender ADDRESS is
unchanged. Deliberately NOT in scope (each is ratified-deferred, not an oversight):

- **The full per-tenant sender identity is unshipped — this is only the brand-*label*, not a
  per-tenant sending domain.** Mail still leaves from the one shared platform address, so
  F-EMAIL-1's DKIM/SPF/deliverability half is untouched. That is `email-2a` (ratified
  D-EMAIL-6 option B / D-EMAIL-1). Do not read the display-name fix as closing F-EMAIL-1.
- **`Reply-To` was NOT added** (ratified D-EMAIL-6.4 defers it until an explicit
  reply-address contract exists; see F-EMAIL-2 / F-EMAIL-2b). Customer replies to order mail
  still reach the platform inbox, not the merchant, for every tenant.
- **`backend/src/webhooks/paddle.ts` carries the platform brand label, not a tenant name.**
  The Paddle digital-delivery path loads no tenant config, and the hotfix forbids adding a
  DDB read to a send path, so its `From` reads `"AMODX" <…>` rather than the buyer's tenant
  name. Cost to personalise: one `GetItem` (`SYSTEM` / `TENANT#<id>`) per webhook to fetch
  `name`. Fold into `email-2a` where tenant config is loaded anyway.
- **Status:** display-name change IMPLEMENTED (uncommitted, pending review/deploy); per-tenant
  identity + Reply-To + paddle tenant-name personalisation OPEN (→ `email-2a`)

## Google OAuth client inactivity clocks (operational note, 2026-08-06)

- Google deletes OAuth clients after 5 months without a sign-in/token exchange
  (incident: amodx-481815 deletion warning; resolved by human logging in periodically).
- Applies PER CLIENT: the live tenant-configured client (blog comments/account
  sign-in) and the test client each have their own clock; per-tenant Google clients
  (Critical Rule 8 pattern) will each carry one.
- Track C input: once customer auth ships, real traffic keeps live clients warm; the
  auth settings card should surface "Google sign-in last used" per tenant (same
  health-card pattern as the EMAIL plan's DNS checker) so dormant clients are visible
  before Google's mail arrives.
- Until then: human logs in via blog comments every ~4 months.

## opennext-1 PARKED (human 2026-08-08)

- Decision: skip the OpenNext 3.1.3 -> Next-16-supporting upgrade for now.
- Consequence: `_next/image` optimization stays 500 (pre-existing, no regression;
  raw/direct image URLs work; renderer galleries use raw asset URLs, not next/image).
  cache-4b (tag revalidation) stays WITHDRAWN - it was the other thing this unblocked.
- Revisit trigger: a real need for on-the-fly image resizing (e.g. tenant-uploaded
  hero images at multiple breakpoints hurting load), OR a Next/OpenNext security
  advisory forcing the bump. Until then, not worth the full serving-adapter swap risk.
- Standing: rev-4 gallery + any new image UI must use raw asset URLs, never next/image,
  until this lands.
- **Un-parking dependency (cache-8):** the OpenNext bump must re-evaluate
  `patches/open-next+3.1.3.patch` — the cache-8 mitigation (c) patch that rewrites
  `fixISRHeaders()`'s edge SWR window `2592000 → 300`. An upgrade replaces the patched
  `dist/core/routing/util.js`, so the patch will fail to apply. This trips BOTH guard layers:
  LAYER 1 = serving row `(c2)` goes red (installed-source check, in CI); LAYER 2 =
  `scripts/verify-opennext-patch.mjs` fails the pre-deploy gate (built-bundle check). Re-cut the
  patch against the new `fixISRHeaders`, or drop it if the upstream default changed — and re-run
  both guards.
- Status: PARKED (not OPEN debt - a deliberate deferral with a named revisit trigger)
- **2026-10-15 closing note (`opennext-1b`, BUILT; staging run and prod deploy are operator steps,
  pending).** The parking was lifted by the ratified spec `docs/slices/opennext-1-upgrade.md`
  (trigger: maintained adapter for Next security patches + routing-bypass fixes #810/#1199). The
  adapter is now `@opennextjs/aws` 4.1.9 (exact pin). The un-parking dependency above is DONE: the
  cache-8 patch was re-cut as `patches/@opennextjs+aws+4.1.9.patch` (`util.js:346, :355`), plus a
  third hunk (the #1250 seed, PR #1302 read side); `(c2)` re-pointed; the guard script asserts both.
  cache-4b stays WITHDRAWN (its block reason — no tag rows for `APP_PAGE` — is gone; reopening it is
  a new decision). **Still parked (ruling OPENNEXT1-IMAGE = A):** `_next/image` optimization. Two
  defects recorded for the image slice, neither fixed by the upgrade: (1) the image function's
  `BUCKET_KEY_PREFIX` is `_assets` (`infra/lib/renderer-hosting.ts`, image function env) while the
  assets are uploaded to the bucket ROOT, so the 4.x S3 loader (`overrides/imageLoader/s3.js`,
  reads `${BUCKET_KEY_PREFIX}/${key}`) looks in the wrong place; (2) `renderer/next.config.ts` has
  no `images.remotePatterns`. The standing rule (raw asset URLs, never next/image) holds.
  Details: `docs/slices/opennext-1b.md`.

## Review-image EXIF/privacy residual (2026-08-08, D-REV-4 superseded)

- sharp byte-screening dropped (human 2026-08-08); moderation is the content gate.
- Residual: imported customer review photos MAY carry EXIF/GPS metadata. Mitigated for
  the PRIMARY path — Google/FB strip EXIF server-side on their own ingestion, so
  exported review photos arrive clean. The exposure is only direct device-origin
  uploads (rev-2a direct-upload path, not bulk import).
- Fix if it becomes real: a pure-JS EXIF stripper (e.g. strip APP1 marker) on
  promotion — zero native dependency, no Docker. Not built now.
- Status: TRACKED residual, deliberately deferred.

## Bulk-import media-ZIP expansion residual (2026-08-08, rev-2b review-0 #3)

- `backend/src/import/reviews.ts` bounds ZIP expansion via fflate's `filter` callback
  BEFORE inflation: per-entry declared uncompressed size (`originalSize`) ≤ the 10 MB
  per-image cap, aggregate ≤ 256 MB, ≤ 10 000 entries. This runs before the first DDB
  write, so a corrupt or bomb-like archive is a clean 400 with no orphan attestation
  batch (fixture-tested).
- Residual: `originalSize` is read from the ZIP directory — attacker-declared. A
  malformed header could under-state size. Second line of defence: the per-entry
  ACTUAL-bytes 10 MB guard in `stageReviewImage` (on `bytes.length`, after inflation of
  that single entry). A bomb of many under-declared small entries is still bounded by
  the entry-count and aggregate ceilings.
- Fix if it becomes real: a fully streaming bounded inflate that aborts mid-entry when
  actual output crosses the cap. fflate's `unzipSync` has no bounded-output mode, so
  this would need the streaming `Unzip` API. Not built now — the layered guards above
  hold within the ≤10 MB API-Gateway request-body limit.
- Status: TRACKED residual, deliberately deferred.

## OpenNext tag-cache GSI missing — non-fatal log noise (2026-08-09, batch-A prod deploy)

- **Symptom:** renderer logs `Failed to get tags by path ValidationException: The table
  does not have the specified index: revalidate` after the batch-A deploy. Pages serve
  200 — NO user impact. Not present in the pre-deploy log window.
- **Cause (INFERRED, not fully traced):** OpenNext's ISR revalidation (functional since
  cache-7 forwarded x-prerender-revalidate) attempts a tag→path reverse lookup on the
  tag-cache DynamoDB table, which lacks the GSI OpenNext expects. Same tag-infra gap
  that got cache-4b WITHDRAWN; now exercised because revalidation actually runs.
- **Impact:** cosmetic (log noise) + tag-based revalidation stays non-functional (we
  don't use it — path-based cache-4a + SWR cover freshness). NOT a regression in
  user-facing behavior; NOT a rollback trigger.
- **Fix options (small follow-up slice, non-urgent):** (a) add the missing GSI to the
  tag-cache table so the lookup succeeds (CDK), or (b) suppress/skip the tag path in
  the OpenNext config. Decide when convenient; verify root cause first.
- **Status:** OPEN, non-urgent. Flagged to human 2026-08-09.

## CloudFormation 500-resource ceiling hit (2026-08-10) — stack-split required

- **BLOCKER:** AmodxStack reached CFN's hard 500-resource-per-stack limit (email-2 diff
  hit 501). Blocks ALL backend deploys that add resources (~7 per new Lambda feature).
  Prod is fine at rest; only NEW deploys are blocked. Found on the batch-B (email-2)
  prod diff.
- **DECISION (human 2026-08-10): option A — nested-stack split.** Proven pattern (two
  nested stacks already exist: CommerceApi, EngagementApi).
- **DESIGN CONSTRAINT (human, cross-cutting with Track B):** the future commerce-private
  table split (Track B: cmrc-*) adds a table + cross-table transactions + /customer/*
  endpoints, and customers+orders ALREADY live in CommerceApi — so Track B EXTENDS
  CommerceApi. Therefore this split must **NOT touch CommerceApi**; relieve the MAIN
  stack instead by moving the catalog/content group (products 8, content 6, import 7 —
  ~150+ resources) into a NEW nested stack. Boundary stays stable for Track B.
- **RISK:** moving existing Lambdas into a nested stack can trigger CFN to RECREATE them
  (functions + roles + routes). Safe for stateless Lambdas but API routes must not 404
  mid-deploy — REHEARSE ON STAGING, verify every moved route still resolves, before prod.
- **Slice:** `infra-split-1` (below). Gates the EMAIL track's remaining slices and any
  future backend feature.
- **v2 REVISION (human-ratified 2026-08-10, after v1 staging failure):** v1 moved
  functions+routes+integrations into the new stack and FAILED staging — moving a live
  ApiGatewayV2 route changes its logical id, so CFN created the new route before deleting the
  old → duplicate route key on the shared HttpApi → nested `CREATE_FAILED` → rollback (the RISK
  above, realized). v2 moves **only the catalog FUNCTIONS** (content 6, products admin 5, import
  3 = 14 handlers) into `CatalogApi`; **routes stay in the parent** with unchanged keys, integrations
  re-pointed cross-stack. Zero route recreation.
- **Status:** IMPLEMENTED (v2, 2026-08-10) — code complete; credential-free synth green
  (parent 433 with `domains:{}`; ~446 on real staging config, both < 500) and infra jest 45/45.
  **Deploy gate still OPEN:** staging rehearsal + prod deploy are the human gate
  (`docs/runbooks/deploy-infra-split-1.md`). Backend deploys remain blocked until staging
  deploys green.

## perf-1 residual: lucide icons ship eager (2026-08-10)

- After perf-1, lucide icons remain EAGER at ~313KB — the single largest always-shipped
  JS chunk (swiper/highlight.js/marked were successfully split to on-demand).
- Fix candidate: per-icon named imports / tree-shaking so only used icons ship, or
  lazy-load icon-heavy surfaces. Measurable against the Lighthouse baseline.
- Status: OPEN, non-urgent (perf-1 still ~halved eager JS).

## Two publish-flow bugs (2026-08-16, human-reported, diagnosed live)

### 1. SEO auto-extraction is blind to markdown blocks (admin) — RESOLVED (seo-extract-md)
- `extractText()`/`findImage()` (admin ContentEditor) walked only rich-text nodes; a
  markdown block keeps its text in attrs → a page authored as one markdown block got
  EMPTY seoDescription/featuredImage → no meta description, no post-grid excerpt (the
  grid excerpt IS seoDescription — confirmed PostGridRender).
- Fixed: helpers moved to `admin/src/lib/seoExtract.ts` (test seam; sole consumer
  ContentEditor — NOT promoted to packages/shared, only 1 consumer). Markdown-block
  content now contributes stripped prose in document order (first ~160 chars) and
  markdown image refs (`![alt](src)`) are found in document order. Pinned by
  `admin/src/lib/seoExtract.test.ts` (bug case: one big markdown block →
  non-empty description + image). Admin-side only; no backend/renderer change.

### 2. SWR refresh pipeline drowned by scanner junk → grids frozen stale (cache-8)
- RevalidationFunction: 1,104 failures/12h, dominated by bot-scanner URLs
  (/wk/index.php etc). Junk 404-class paths enter the revalidation queue, fail en
  masse; legitimate SWR pages (post grids, s-maxage=2+swr) never successfully
  refresh → new articles/excerpt edits invisible until the nightly wipe. ALSO:
  CloudFront itself honors swr (observed age=194 on s-maxage=2) and re-caches stale
  origin copies, extending the staleness to the edge.
- Root-cause questions for the slice: why do nf-handoff/404 URLs enter revalidation
  at all; should the middleware/nf design mark them non-revalidating; make junk
  failures unable to starve legitimate refreshes; consider dropping swr=30d to a
  bounded value so edge staleness self-limits.
- Interim mitigations used (manual): direct S3 ISR-object delete + CloudFront
  invalidation forces a synchronous fresh render (works regardless of the queue).
- Slice: cache-8. Status: **IMPLEMENTED (code complete; production/operator gate NOT RUN).
  INVESTIGATION COMPLETE; MITIGATION (c) IMPLEMENTED (pinned open-next patch,
  REVISE 2); (a),(b),(d) DEFERRED. The FLOOD ITSELF is still UNMITIGATED — (c) only bounds the
  edge-staleness symptom to 5 min.** The root-cause trace is source-cited and stands
  (`docs/caching-architecture.md` § "The SWR revalidation queue and the scanner-junk flood
  (cache-8)"); the interim lever for the flood stays the manual S3-delete + CloudFront `/*`. The
  remaining candidate fixes require an out-of-scope change (open-next fork or CDK); the durable fix
  is `opennext-1` and/or a ratified queue-config change.
  - **Mitigation d (middleware scanner shield) WITHDRAWN (review-1).** A `.php` door-level shield
    was implemented, then removed: the claim that `.php` is "provably never a tenant page" is FALSE.
    Counterexample (code-confirmed): `content/update.ts` persists an unsanitised slug (`/index.php` →
    `ROUTE#/index.php`), so `GET /index.php` on tenant `wk`'s own host is `wk`'s legitimate page — a
    200 that the shield would 404. The unsanitised slug is the remaining shield counterexample: while
    a slug can be any persisted route, NO path shape at the middleware layer is disjoint from
    content — so no conservative shield exists. Pinned by serving-contract row `(h1)` (a tenant's
    dotted slug renders on its own host) + `(h2)` (a scanner path with no route still takes the
    ordinary cacheable 307 — flood unmitigated). A shield may not be re-added until the
    counterexample is defeated (e.g. by sanitising update slugs — a boundary change out of this
    slice's writable scope).
    - History: review-0 first narrowed an extension-less denylist (`wp-admin`, `wp-json`, `xmlrpc`,
      …) to `.php`-only (those roots are creatable content slugs); review-1 then showed `.php` itself
      is not disjoint, forcing the full deferral above.
  - CORRECTED finding (stands): junk records do NOT retry/park the FIFO group — the SQS event source
    has no `reportBatchItemFailures`, so failed records are dropped, not re-queued.
  - **Q3 finding (PROD-VERIFIED 2026-08-16, read-only CloudWatch + DynamoDB):** the operator's
    "junk is noise" read is CONFIRMED. Over a 6h window, all 4,921 "Failed to revalidate" records are
    **no-route paths** — scanner probes (`/.env`, `/admin.php`, credential files), WP/asset probes,
    and phantom slugs with no `ROUTE#` (e.g. `/blog.bijup.com/cloudflare-emdash-validates-amodx`, a
    renamed draft; the *published* article `/cloudflare-just-validated-amodx-too` has **0** failures).
    **No genuinely-published page failed in that window.** Each no-route path renders the cacheable
    `307 ?nf=1` handoff → never `x-nextjs-cache: REVALIDATED` → fails every attempt → re-enqueues
    forever. In that window real pages returned 200 (STALE or fresh) and revalidated fine. The
    human-visible "frozen stale" symptom was the CloudFront 30-day SWR re-pin of real pages, NOT
    queue starvation of them. (Also, in that pre-SITEID-BINDING-1 state: the "double-rewrite breaks
    legit revalidation" hypothesis was TESTED and REFUTED — the host-prefixed `_nextRewroteUrl`
    carried a `.`, so the middleware passed it through and `[siteId]=<host>` resolved.
    SITEID-BINDING-1 removed that pass-through; see its residuals below.)
    Full trace: `docs/caching-architecture.md` § cache-8 → "Root-cause Q3 (prod-log VERIFIED)".
  - **(c) IMPLEMENTED — drop the swr=2592000 edge window to 300 via a pinned open-next patch (REVISE 2,
    human-ratified option B, NOT a fork).** `patches/open-next+3.1.3.patch` (root `postinstall:
    patch-package`) rewrites `fixISRHeaders()`'s two constants (`util.js:386` HIT-recompute, `:396`
    STALE-serve) from `stale-while-revalidate=2592000` to `=300`, self-limiting edge/ISR staleness to
    5 min when a background refresh fails. Trade-off: more origin renders after 300 s. **Guarded by
    TWO layers (REVISE 3):** LAYER 1 = serving row `(c2)`, runs in CI with `npm run test:serving`,
    asserts the patched `300` in the INSTALLED source `dist/core/routing/util.js` (catches a skipped
    `postinstall` in ~ms, no build); LAYER 2 = `scripts/verify-opennext-patch.mjs`, a pre-deploy gate
    (`docs/runbooks/deploy-track-cache.md` § Preconditions, NOT CI — `open-next build` is
    multi-minute) that asserts the patched `s-maxage=2, stale-while-revalidate=300` survives
    `open-next build` into the shipped SERVER bundle (`.open-next/server-functions/default/`, the
    asset CDK uploads). Only `fixISRHeaders` is patched; `fixSWRCacheHeader` (`util.js:264`) and
    `cacheInterceptor.js:56` are left as-is (the renderer emits no bare SWR; the interceptor is
    disabled) — the built bundle therefore retains exactly ONE `2592000`, the fixSWRCacheHeader
    replace-target `,"stale-while-revalidate=2592000"` (VERIFIED via the LAYER-2 script,
    2026-08-16), which the script accounts for as an expected no-op rather than failing on. **`expireTime` (next.config) was tried
    first per the operator's earlier REVISE and is a VERIFIED NO-OP** (why the patch was needed):
    Next only emits `stale-while-revalidate` when `revalidate` is a number < expire
    (`cache-control.js:13`), and the renderer's ISR pages are all `revalidate=false` → no SWR
    directive emitted, header byte-identical with/without `expireTime` (MEASURED, serving harness;
    pinned by serving row `(c1)`).
  - Deferred, gated: (a) control the enqueue disposition = open-next fork (enqueue reads
    incremental-cache STALE state, not a render header). (b) DLQ / `reportBatchItemFailures` / larger
    MAX_REVALIDATE_CONCURRENCY = CDK queue change (slice STOP on CDK). Junk records re-enqueue on
    every scanner hit and fail each attempt; making that structurally harmless is (b), still parked.
    Operator gate (NOT RUN, belongs to the follow-up flood fix): post-deploy error-rate collapse + a
    grid refresh completing without a manual purge.
  - **2026-10-15 (`opennext-1b`):** mitigation (c) re-cut for `@opennextjs/aws` 4.1.9 as
    `patches/@opennextjs+aws+4.1.9.patch` (`dist/core/routing/util.js:346` HIT recompute, `:355` STALE
    branch; `fixSWRCacheHeader` `:260` left as the known residual). New in the guard: `renderer/src`
    may hold no bare `stale-while-revalidate` (ruling OPENNEXT1-SWR-PATCH). The flood's FEED is closed
    differently on 4.x: the #1250 seed hunk (same patch file) stops a stored `revalidate = false`
    entry from turning STALE on a cold container, so the enqueue condition `x-nextjs-cache: STALE` is no
    longer met by those reads (bundle row B-STALE: cold `HIT`, 0 SQS messages, EXECUTED). Without the
    hunk the 4.x cold STALE carries NO `Cache-Control` and still enqueues (negative control, EXECUTED) —
    the reason the hunk ships. Confirmation on staging/prod (E1/E17, § 8.4) is the operator's run.

## DebounceFlush sleep-loop cost incident (2026-09-02, human-reported via AWS bill)

**What happened:** cache-4a review-3 made the flush Lambda run its full 5×10s sleep loop every
EventBridge minute even when idle, on prod AND staging. The review priced the extra GetItems
(negligible) but not the Lambda wall-clock — `await sleep()` bills like work. Measured: duration
jumped 23ms → 50.1s per invocation at the cache-4a deploy (staging Aug 7-8, prod Aug 9); the two
functions consumed ~820K of August's 877K GB-s (93% of the account's Lambda usage), blowing the
400K free tier — the first-ever Lambda bill ($7.92; steady state would be ~1.1M GB-s ≈ $12/mo).
Attribution: Cost Explorer by usage type + CloudWatch Duration/Invocations across all 296
functions. glamCRM was ruled out (not on the board).

**Fix (human-ratified 2026-09-02, revising review-3):** idle-exit restored in
`backend/src/scheduled/debounce-flush.ts` — the loop exits on the first pass with no fast-lane
work; while paths exist (incl. retained-after-failure) the ~10s cadence holds. Revised contract:
an edit enqueued while idle waits ≤1 EventBridge tick (~60s) for its FIRST drain, then ~10s
resolution. Bulk lane re-checks at tick resolution (tolerates ~1-min latency by design).

**Event-driven fast lane — IMPLEMENTED as CACHE-9 (2026-09-02, uncommitted; awaiting staging
probe + review).** `lib/invalidate-cdn.ts#enqueueEdgeInvalidation()` now async-invokes the
DebounceFlush function (`InvocationType: "Event"`) right after the fast-lane marker write, so an
idle-flusher edit drains in ~1s instead of ≤1 tick. The scheduled minute tick remains the
sweeper/safety-net; the bulk lane is deliberately untouched. Invoke failure is swallowed (marker
durable → sweeper backstops), so the edit-save path never fails on it. Infra: the six ordinary
content-mutating handlers (content create/update, products update/delete, categories
update/delete — in the CatalogApi/CommerceApi nested stacks) get `lambda:InvokeFunction` on the
flusher + its name as an env var, wired against the flusher's **explicit physical name** (not a
construct token) to avoid a nested→parent CloudFormation cycle. NOT CloudFront IAM — the
CreateInvalidation blast radius is unchanged. Coverage: `backend/test/unit/invalidate-cdn.test.ts`
(enqueue triggers one Event invoke; failure swallowed; env-unset skips) + `infra/test/
amodx-stack.test.ts` `(cache9-*)` (name-match, least-privilege, exact caller set). Named infra
gain: keeps the idle-exit permanent (~$12/mo + the whole Lambda free tier) while beating original
cache-4a latency (~1s vs ~10s). **Remaining before "done": operator staging deploy + the
edit→CreateInvalidation probe (target ≤5s), then prod.** **Process lesson for reviews:** always-on
Lambda wall-clock is a cost dimension reviewers must price — "free tier" claims need the GB-s
arithmetic, not just request counts.

**2026-09-16 re-triage — next criticals; the pinned-acceptance era ends.** Sep-14 advisories:
TWO CRITICALS in next (>=16.0.0 <16.3.3): unauthenticated RCE in the Image Optimization API via
AVIF (our `/_next/image` is publicly routable; the image Lambda runs next's optimizer; its libvips
decodes AVIF — NOT coverable by the semi-trusted-inputs argument) + unauthenticated RCE on
Windows hosts (unreachable, Linux Lambda). The fix 16.3.3 was IN-RANGE (`^16.2.6`) — the exact
revisit trigger recorded 2026-08-30. Human-ratified 2026-09-16: **next 16.2.12 → 16.3.5** +
**deployed image-optimizer sharp 0.32.6 → 0.35.4** (also clears GHSA-rgj7-g3m4-5g8c, libheif).
- Verified: serving-contract suite 30/30 on 16.3.5 through open-next 3.1.3 (pinned+patched,
  unchanged); verify-opennext-patch PASS (swr=300 survives); artifact check caught the predicted
  sharp cross-install failure — open-next 3.1.3 passes old-style `--arch/--platform` flags, npm
  installed HOST (darwin) binaries; fix: `npm_config_os/cpu/libc` env in `renderer` `build:open`
  (child npm inherits them; verified `@img/sharp-linux-x64` present in the built function).
- Audit-gate ACCEPTED list RESET: the five next-pinned entries retired (regression to old next
  must go red); one new entry — @tiptap/core GHSA-j95f-988m-3j2f is a version-range false
  positive (installed 2.27.1; affected >=3.7.0).
- Deferred, sub-gate: tiptap 2.x moderate (mergeAttributes `__proto__`, admin's own editor;
  proper fix = tiptap 3 migration, its own decision), `qs` moderate ×2.

**Image optimization: PARKED BY HUMAN RULING (2026-09-16).** The `/_next/image` optimizer endpoint
is deployed but (a) referenced by ZERO markup (all tenant images ship as raw `<img>` from the
assets CDN — deliberate, see renderer/src/lib/review-images.ts) and (b) broken at the
upstream-fetch stage on BOTH old and new builds ("TypeError: x is not a function", pre-existing,
not a 16.3.5 regression). Human 2026-09-16: "I did not want the image optimization yet, since
nobody asked for it and we have fast sites right now" — do NOT fix it, do NOT build on it. The
security exposure it carried is closed regardless (next 16.3.5 + sharp 0.35.4 now run in it).
Revisit trigger: a tenant actually asks for optimized/responsive images — then the decision is
fix-the-fetch-path vs remove-the-endpoint (dead surface is where this month's RCE lived).

**2026-10-13 re-triage — 18 new highs/criticals since Sep 28 (Oct-5 and Oct-12 scheduled runs red).**
All fixed in-range except the already-accepted tiptap entry. By reach:
- **Deployed runtime (renderer):** next — GHSA-cjq9-62q9-8jv4 SSRF in Image Optimization (the
  parked-but-deployed, publicly routable `/_next/image`; fixed in 16.3.8 only) + GHSA-vcvr-r3jv-pc5j
  critical RCE in `next/og` ImageResponse (unused — zero imports — but cleared). sharp
  GHSA-wq5f-xc86-pv6w (librsvg → SVG decode in the image optimizer): 0.35.5, `SHARP_VERSION` in
  `renderer` `build:open` bumped 0.35.4 → 0.35.5 (artifact verified linux-x64).
- **Admin editor:** prosemirror-view XSS on paste (tiptap/pm chain) → 1.42.6.
- **Local tool only (`tools/mcp-server`, never deployed):** proxy-addr critical (via MCP SDK's
  express), MCP SDK OAuth credential leak, axios ×7, fast-uri ×2, undici ×2 → all bumped.
- **Dev/build:** source-map-js (next/postcss, vitest) → 1.2.2.

**next pinned to the 16.3 patch line (`~16.3.8`, renderer + plugins):** a plain `npm update` took
next to 16.4.0 — a minor the fix does not need, through a pinned open-next 3.1.3 on the
live-tenant renderer. Minors become a deliberate decision; patches keep flowing. Process lesson:
the first attempt (`npm update` + `dedupe`) churned 1,300+ lockfile lines and SPLIT React
(react 19.3.0 vs react-dom 19.2.0 — a renderer unit test caught it); redone from the committed
lockfile with targeted updates only: React layout byte-identical to HEAD, single next 16.3.8.

**next 16.3.8 changed the ISR storage-key layout** (`server/lib/route-cache-key.js`): page keys
are now scoped by owning route — `/route-cache/<kind>/<sha256(sourceRoute)>/$<path>` — and that is
the key every storage handler receives, open-next's S3 handler included. Consequences checked:
(1) the serving-contract detector read only the legacy `.next/server/app/` root and found nothing
— updated to walk both layouts (33/33); (2) the backend never builds S3 keys itself (it calls the
renderer's `/api/revalidate` → `revalidatePath`, tag-based) and the nightly flush deletes the whole
`_cache/` prefix — both key-shape independent; (3) the first deploy leaves the old-shape S3 objects
orphaned: one cold render per page (same as a nightly flush), the orphans are swept by the next
nightly prefix delete. Staging verified end-to-end before prod (see commit).

**2026-10-13 — revalidatePath has NEVER refreshed cached pages (supersedes the 2026-08-09
"tag-cache GSI missing — non-fatal log noise" entry, whose "we don't use tag revalidation"
premise was wrong: revalidatePath IS tag-based).** Found by an edit-goes-live probe on staging
(checks the edited text in the served page, not the CloudFront purge). Two stacked causes:
(a) CDK named the tag-cache GSI `by-path`; open-next 3.1.3 hard-codes `IndexName: "revalidate"`
→ every tag query failed (~113k errors/day on prod), tag table at 0 items. FIXED in this commit
(GSI `revalidate` added; `by-path` removed next deploy — one GSI change per CFN update).
(b) open-next 3.1.3 `adapters/cache.js` `set()` derives tags only for kind `PAGE` (Pages Router);
every App Router page (`APP_PAGE`) gets none, so revalidateTag/revalidatePath find nothing to
mark stale, index or not. Reproduced identically on next 16.3.5 (current prod) and 16.3.8.
Effect: brand-new pages appear immediately (never cached); edits to existing pages and listing
pages appear only after the nightly flush. CACHE-9's "1.77s / 0.87s" measured the CloudFront
purge, not content visibility. Human 2026-10-13: short-term fix = backend deletes the edited
page's exact S3 cache object on save (+ existing CF purge), with the edit-goes-live probe added
to the staging suite; long-term = opennext-1 analysis (in progress).
**CACHE-10 (built 2026-10-13, ratified design supersedes the line above):** the purge lives in
the RENDERER route `/api/revalidate` (it already has the cache-bucket env + IAM; the key layout
is a function of the renderer's Next version), and it deletes the WHOLE tenant's S3 ISR objects
(both key layouts, every buildId and route-owner hash), returning `purged: <n>`; any S3 failure
returns 500. The backend now purges S3 BEFORE enqueuing the CloudFront fast lane (fetch bounded
at 10s). Listings (human ruling 2026-10-13, decision CACHE10-LISTING-EDGE: ~15 min): the same
call then writes `CDN_PENDING`, so ONE debounced `/*` refreshes listing EDGE copies (bursts
coalesce); side effect: the "GO LIVE NOW" banner now shows after ordinary edits.
Resolved in CACHE-10 (decision CACHE10-DEBOUNCE-MAXWAIT): the global trailing debounce got a
max wait — `CDN_PENDING.firstPendingAt` (`if_not_exists`), `/*` due at the earlier of 15 min quiet
and 15 min after it (env `DEBOUNCE_MAX_WAIT_MS`, default = window) — so listings and bulk changes
are ≤ ~16 min behind even under continuous edits; normally at most one `/*` per 15 min while edits continue; exceptions, each adding one extra `/*`: a mutation that lands between a flush's marker read and its conditional delete (the retained marker fires again at the next invocation, ≤ ~1 min), and concurrent flusher invocations that both read the marker past its due time.
Still open: (i) `/*` hits every tenant on the shared distribution (their S3 stays warm — refill is
an S3 read, not a render). Tags (opennext-1) can scope only the ISR/S3 layer; a cached viewer URI
of a host-mapped tenant carries no host or tenant id, so no CloudFront invalidation can target one
tenant on the shared distribution — that needs a per-tenant distribution (Workstream 3); (ii) an SSR
that read DynamoDB before the save and writes S3 after the purge can re-store a stale entry
(narrow window, nightly backstop); (iii) a rename calls the route twice, so the tenant is purged
twice (harmless, second call deletes only re-rendered objects). Remove the S3 purge when
opennext-1 makes `revalidatePath` effective for `APP_PAGE`.
Side finding (open): CI "Backend Integration Tests" writes `TENANT#test-*` items into the PROD
table (295 content items, timestamps match CI runs).
Process: push only after staging is settled — the e2e workflow tests live staging, and pushing
before deploying staging raced it twice (2026-09-16, 2026-10-13: 404 spec red mid-deploy,
green on settled staging).
**2026-10-15 note (`opennext-1b`):** on `@opennextjs/aws` 4.1.9 `revalidatePath` DOES write tag
rows for `APP_PAGE` (key `<OPEN_NEXT_BUILD_ID>/<tag>`) and the edited page's next read is a MISS
with the new content, with the CACHE-10 purge neutralized (bundle row B-TAG, EXECUTED). The removal
condition stated above ("remove the S3 purge when opennext-1 makes `revalidatePath` effective for
`APP_PAGE`") is met for the PAGE only: listings are still not refreshed by `revalidatePath` (bundle
row B-LISTING variant 2, EXECUTED), so the purge STAYS (ruling OPENNEXT1-CACHE10-PURGE = A). Risk
line (ruling OPENNEXT1-TAGMODE): 4.1.9 logs tag-write failures and does not throw
(`overrides/tagCache/dynamodb.js:189-212`), so a 200 from `/api/revalidate` never proves freshness —
the edit-goes-live probe (served token) does.

## SITEID-BINDING-1 residuals (2026-10-15)

Slice `docs/slices/siteid-binding-1.md` closed the `[siteId]`-from-the-wire hole (dotted-path
pass-through) and gated `/tenant/` test mode like `/_site/`. Left open, by ruling or as findings:

- **Doubled `Location` on a MISS-rendered `307` handoff (ruling SITEID-D3 = A: record, do not fix
  here).** Live on staging: a fresh not-found handoff answers `location: /x?nf=1,/x?nf=1`; curl
  follows the literal comma URL and still lands on the `404` (`nf` present). A STALE copy on prod
  carries a single `location`. Effect: the first viewer of a missing path gets an ugly URL, then
  the correct `404`. Origin-side, probably in OpenNext's response conversion (INFERRED); the
  serving-contract suite cannot see it (`next start`, no OpenNext). Owner: a characterize row in
  the `opennext-1a` bundle harness, then the upgrade.
  Harness result (OPENNEXT-1A-2 row `D3-LOCATION`, EXECUTED 2026-10-15, open-next 3.1.3): the
  handler's own result already holds ONE `location` string with the value twice, comma-joined; one
  `Location` line on the wire; the HIT holds it once — so the doubling is inside the adapter/Next
  response path, NOT in the Function URL or CloudFront layer.
  *2026-10-15 (`opennext-1b`, EXECUTED on the built `@opennextjs/aws` 4.1.9 bundle):* row
  D3-LOCATION shows ONE `Location` value at the handler and on the wire; rows `d1 h1b h1c h2` pass
  with a single location. The doubling is gone on 4.1.9 in the harness; staging confirmation is the
  operator's E16/E22 run.
- **Staging has 417 leftover `e2e-render-*` tenants** (operator finding, 2026-10-15). Separate
  cleanup item; not created by this slice.
- **Preview link that leaves `/_site/`.** `preview-probe`'s home renders the hero button as
  `/_site/preview-probe/contact` but also one un-prefixed `href="/contact"`. For the preview-link
  audit (slice Correction 1).
- **`isPreviewHost` is a substring match** (`localhost` / `cloudfront.net` / `staging` anywhere
  in `Host`), unchanged from the original `/_site/` gate. A tenant custom domain that contains one
  of these strings (e.g. `staging-shop.example`) can address any tenant by id (read from the
  predicate's code, not probed). Not changed by this slice (the ruling was to reuse the existing
  predicate).
- **The `/_site/` / `/tenant/` `403` carries no `Cache-Control`** — CloudFront's error-caching
  minimum TTL (10 s) applies. Harmless; note only.
- **open-next 3.1.3 background revalidation HEAD and the doubled path** (slice C4, accepted): the
  HEAD URL `https://<host>/<host>/<path>` is now an ordinary path on `<host>`'s tenant. In the
  expected case — no route `/<host>/<path>` exists; usual, not an invariant, because
  `content/update.ts` can persist such a slug — it answers the `307` not-found handoff instead of
  re-rendering the stale page.
  - MEASURED under `next start` (SITEID-BINDING-1 build, fresh key, HEAD first, no GET before it):
    `HEAD /<host>/d4-page` on its own host → `307 → /<host>/d4-page?nf=1`, `s-maxage=31536000`,
    `MISS`; the first HEAD stored the ISR entry `<host>/<host>/d4-page` (0 → 1 on disk; second
    HEAD `HIT`).
  - INFERRED, pending the `opennext-1a` harness (B-REFLECT) or a staging probe: that the deployed
    bundle stores the same entry in the S3 ISR cache; that it sits under the tenant's `<host>/`
    prefix, so the CACHE-10 purge deletes it; and that published pages therefore appear in the
    "Failed to revalidate" log. `revalidate.js:35-37` establishes only that a `307` response is
    classified failed, not that every background request receives one.
  - *2026-10-15 (`opennext-1b`, EXECUTED, bundle row B-REVAL on 4.1.9):* the revalidation function's
    HEAD still targets `https://<host>/<host>/<path>`; the edge forwards neither revalidation header
    (OPENNEXT1-XISR = A), so the host answers `307 MISS` (not `REVALIDATED`) and the record fails under
    the 4.x rule (status in {200, 307, 308, 404} AND `REVALIDATED`). With the #1250 seed shipped, such
    messages should no longer be produced by cold reads (B-STALE: 0 messages).

## opennext-1c/1d (2026-10-15)

Slice `docs/slices/opennext-1c-1d.md` removed the renderer warmer and added a 30-day lifecycle rule on
the `_cache/` prefix of the `RendererAssets` bucket. Consequences carried forward:

- **30-day re-render.** The rule expires any `_cache/` object 30 days after its last write. A live page
  that has not revalidated for 30 days loses its ISR entry and cold-renders once on the next request
  (the cache adapter returns `null` on `NoSuchKey`, Next renders fresh; no error line). So each live page
  cold-renders at most once per 30 days of no revalidation. Pages that revalidate are rewritten and keep
  their entry. The number is pinned by infra test `(o1)`; change it there and here together.
- **Warmer revisit trigger.** The warmer was removed, not repaired (`OPENNEXT1-WARMER = B`). Revisit only on
  a **measured** cold-start latency problem (`Init Duration` in RendererServer REPORT lines). A repaired
  warmer would set `WARM_PARAMS` (open-next 3.1.3 contract; spec § 3.H row H1).
- **Lifecycle action is asynchronous.** S3 applies expiry within about 48 h of an object becoming eligible.
  The staging/prod object count under `_cache/` is not an immediate gate after deploy;
  `aws s3api get-bucket-lifecycle-configuration` is.
- **Prefix held in three places.** `_cache` appears in the lifecycle rule, the RendererServer env and the
  nightly-flush Lambda env (`infra/lib/amodx-stack.ts`). Test `(o2)` ties the rule to the RendererServer
  env only; the nightly-flush copy is not tied by a test.
- **`(split1-5)` history is a recorded number, not a gate.** The pre-split parent count (501) is now a
  comment, not an assertion (ruling OPENNEXT1CD-SPLIT1-5 = B; slice doc § 5.1). The test still gates both
  templates `< 500`. Its count comments (377 + 50 + 13 = 440) go stale with every parent-resource change;
  they are documentation, not assertions.

## opennext-1b (2026-10-15)

Slice `docs/slices/opennext-1b.md` (BUILT; staging and prod are operator steps) upgraded the
renderer adapter to `@opennextjs/aws` 4.1.9. Findings and residuals carried forward:

- **Mixed-case host → outbound proxy call survives the 4.1.9 upgrade (the spec's § 8.1 B-CASE expectation of no call was wrong; § 7.1 N17 predicted the call).** Ruling OPENNEXT1B-CASE-N17 (operator, 2026-10-15): accepted for this slice; the operator owns
  the risk; the human may override at the checkpoint report. Reach condition: a Host that passes the
  preview-host gate and reaches the middleware with upper-case letters. Live gate: E20 (staging, spec
  § 8.2). If E20 shows a second invocation, the fix is a lowercase of the host at the viewer-request
  CloudFront Function or in `middleware.ts` — a separate slice. Evidence (bundle row B-CASE, EXECUTED):
  one outbound `https.request` to the lower-cased host, and no answer within the row's 3 s bound — both
  pinned. Mechanism: 4.1.9 `isExternal` compares `new URL(url).host` (lower-cased) with the raw
  `x-forwarded-host` (`core/routing/util.js:16-33`); the proxy (`overrides/proxyExternalRequest/node.js`)
  has no request `error` listener, so a failed call never answers.
- **A routing exception answers a plain-text 500, not Next's `/500` page (bundle row B-ROUTEERR,
  EXECUTED; accepted by ruling OPENNEXT1B-ROUTEERR-500 — the 4.x contract is "neither means writes an ISR entry; means (2) answers `no-store`; means (1) answers 502 with no `Cache-Control` — its edge handling (CloudFront error caching, default TTL 10 s) is NOT modelled by this harness and stays an explicit staging/edge uncertainty", the `/500` body was the spec's inferred presentation).** Means (2) (a header value `Headers.append` rejects): 500, `text/plain` "Internal Server
  Error", `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`, nothing stored —
  safe (the 3.1.3 B2 defect, an unrewritten render stored under a non-host key, is gone). Means (1)
  (an invalid host): the handler throws → 502. Neither is reachable through CloudFront (INFERRED: the
  edge sends a valid host and cannot carry a line feed in a header value).
- **New dev-only audit HIGH:** `glob` GHSA-5j98-mcp5-4vw2 (glob CLI `-c/--cmd` command injection) via
  `@opennextjs/aws → @node-minify/core@9.0.2 → glob@10.3.3` (npm counts 3 HIGH nodes). Build-time only:
  none of these packages is in any `.open-next` Lambda artefact (checked), and the build never runs the
  glob CLI. `scripts/audit-gate.mjs` (prod deps) stays green. Revisit: an `@opennextjs/aws` release
  that moves `@node-minify/core` off glob 10.3.3.
- **B-NO30D record and the seed:** the seed branch has no STALE response; no 4.1.9 STALE emission of the 300-second window was observed (the `4-noseed` negative control's STALE response carries no `Cache-Control` at all, so it cannot prove the window); what is proven: `(c2)` checks the installed source and the guard checks the bundle literals. B-NO30D's STALE-path positive control applies
  only on the `4-noseed` branch.

## sched-groups-remove-1 residuals (2026-11-25)

The group shape of scheduling was removed from `main` (code on branch `archive/group-scheduling-2026-11`,
`docs/slices/sched-1.md` § 25 `sched-groups-remove-1`). Deliberately deferred:
- **Stored group items stay in the scheduling table.** `COURSE#`, `RUN#` (with seat entries), `RUNSPAN#`, `UNPLACED#`
  and `BOOKING#` items of seats or unplaced bookings written before the removal are not migrated or deleted (out of
  the slice's scope). No code reads `COURSE#`/`RUN#`/`RUNSPAN#`/`UNPLACED#`; a group `BOOKING#` reads as absent, and
  the erasure and the daily cleanup remove its item set. A `RUN#` seat entry or `UNPLACED#` pointer keeps only a random
  booking id. Fix path, if wanted: an operator-run, per-tenant Query by key prefix and delete (no scan).
- **Shapes kept for stored data:** `StoredBooking` (`scheduling-db.ts`), `RETIRED_TEMPLATE_KEYS` with
  `withoutRetiredTemplateKeys` (read in `storedOverrides`, write-back in PUT /settings) and `RETIRED_VARIABLES` (booking
  mails only) (`scheduling-email.ts`). Remove them only after a read of every tenant shows no group
  `BOOKING#`, no stored `unplaced` mail override and no override naming `{{courseName}}` or `{{groupLink}}`.

## newsletter-1 residuals (2026-11-27)

`docs/slices/newsletter-1.md` § *Build record* → *Findings and deferred debt*. Deliberately deferred:
- **No sync back from MailerLite.** An unsubscribe made in MailerLite is not seen by AMODX; deleting a lead in AMODX
  does not remove the MailerLite subscriber. AMODX never re-subscribes (no `resubscribe`; "Send again" is refused for a
  `Sent` subscription). Follow-up named in the specification's Non-scope.
- **The checkout "send me news" box** (scope item 4) → `newsletter-2` (it touches the order path).
- **`GET /leads` reads one page of leads** (1 MB; older limit). Since revision 1 it has a projection and reads EVERY
  subscription page, so each returned lead has its subscription; leads beyond the first page are not returned.
- **Popup editor name mismatch:** `admin/src/pages/PopupEditor.tsx` edits `imageUrl`, `PopupSchema` names it
  `imageLink`: a popup image is never saved. Rename proposed, not applied (outside the slice).
- **`form` block texts use the tenant's default language** (`formForBlock(…, resolveLocaleStrings(config)…)` in
  `SitePage.tsx`), not the page's language as the other block texts (LANG-1B).
- **The Leads CSV export has no consent columns.**
- **Lead identity is split (NL1-R8; F-FND2-1).** The newsletter writes `LEAD#<normalized email>`; the lead magnet
  (`leads/create.ts:84`), the contact form (`contact/send.ts:39,99`, trim only) and comments (`comments/create.ts:68`)
  write the address as typed. A person reaching both in another spelling has two lead rows (the subscription on the
  normalized one) until those writers normalize and F-FND2-1 merges stored items. Decision NL1-LEAD-WRITERS (build-2).
  - *2026-11-27, `lead-normalize-1` (built, operator gates pending):* the three writers now write
    `LEAD#<normalizeEmail(email)>` through `createOrFillLead` (`backend/src/lib/lead-write.ts`), which never changes a
    stored lead value. New submissions no longer split. Still open (F-FND2-1): rows stored before it under a typed
    spelling stay separate rows until a data slice merges them. New residuals LN1-F1 (a later contact message is not
    kept on an existing lead's `data`; it reaches the owner by email) and LN1-F2 (the contact form has no address check
    of its own; SES decides) — `docs/slices/lead-normalize-1.md` § "Build record".

## gallery-1 residuals (2026-11-27)

`docs/slices/gallery-1.md` § *Build record* → *Findings and deferred debt*. Deliberately deferred:
- **Tiles without `thumb` load the large files (GALLERY1-TILE-FILES = A; follow-up `gallery-thumbs-1`).** A tile without
  `thumb` shows `src`, the large file, deferred only by native lazy loading. Measured on serving fixture GL1 (30 tiles,
  headless Chromium on the real build): 30 of 30 tile files requested on load at the default connection, 28 of 30 under
  4G emulation (grid 342-2333 px, viewport 390 × 844). The editor writes no `thumb` (ruling 6) and media assets have no
  smaller file, so a gallery built in the editor loads ~28 large photos on a phone; no page-load guarantee is claimed for
  it. Follow-up: small files made at upload and written as `thumb` (`gallery-thumbs-1`, ROADMAP).
- **The viewer's template rule is a test-bound copy (GALLERY1-TEMPLATE-IMPORT = C, stop condition met).**
  `fillLocaleTemplate` (`packages/plugins/src/gallery/GalleryViewer.tsx`) copies `fillTemplate` of `@amodx/shared`. A
  runtime import of it from the lazy render chunk moved the stylesheet link and a script of every page — the same 11
  serving rows — both from the barrel (iteration 0) and from an import-free module `@amodx/shared/dist/template.js`
  (iteration 1, with the shared extraction kept the copy passes 176/176: the import is the cause). Why ANY runtime
  `@amodx/shared` module in a lazy render chunk moves the shell is not understood (Turbopack chunk placement, INFERRED).
  `test/galleryBlock.test.ts` binds the copy to the original; `test/renderLoaders.test.ts` keeps render modules on
  `import type`, barrel and deep paths.
- **A gallery nested inside another block gets no texts** (`prepareBlocks` reads top-level blocks only, as for
  `newsletter`) and therefore draws nothing.
- **The page behind the open viewer can still scroll** (wheel, keyboard outside the dialog is inert); no scroll lock.
- **Romanian, German and French viewer texts are proposed by the builder**, not yet approved by a reader of each language.
- **No measured photo size from the editor:** media assets hold no width/height, so a photo added in the editor has no
  sizes (the 4:3 tile keeps its space; the viewer's photo gets its shape when it loads). Tools may write the sizes.

## stay-1 part A residuals (2026-11-27)

`docs/slices/stay-1.md` § "Build record (STAY-1A)" → *Findings and deferred debt*:
- **F-STAY1A-ZONE-SOURCE.** "Today" of a `min: "today"` date field uses `scheduling.timezone`, the only stored zone; a
  tenant without it gets the UTC date − 1 day (a visitor may choose yesterday). No site-level zone setting exists.
- **F-STAY1A-ERROR-LANGUAGE (pre-existing pattern).** Form submit refusals are English texts and `DynamicForm` shows them
  as sent, on every site language. Fix = refusal codes in the answer + texts in the locale table (own slice).
- **Date field "Placeholder" input** is still shown in the admin form editor; a date input ignores it.
- **Stale entry above (line 334):** `public-submit.ts` does send the notification mail; that entry was not edited.
- **F-STAY1A-EDITOR-NEW-KEEPS (pre-existing, INFERRED).** The mounted form editor moved to `/forms/new` (history
  navigation) keeps the previous form's name, slug and fields; a save creates a copy. The pair-rule state is reset.
- **`zoned-time.ts` `isLocalDate` refuses years 0000-0099** (`Date.UTC` reads 0-99 as 19xx); scheduling only, no known
  effect. Forms use `isFormDate` (no such limit).

## refactor-shared-1 residuals (2026-11-27)

`docs/slices/refactor-shared-1.md` § *Findings, not fixed*:
- **F-RS1-TYPE-CYCLES (accepted by ruling RS1-DAG-SCOPE = A).** No file of `packages/shared/src` imports the barrel any
  more, and the run-time import graph is a DAG, but 14 type-only cycles remain in the source graph: `form-date.ts` ⇄
  `forms-and-interest-list.ts` (type `FormField` one way, value import the other), `locale-strings.ts` ⇄
  `locale-table.ts`, and 12 longer cycles through `locale-table.ts` and `language-packs/` (`types.ts` reads the
  locale-table types; `locale-table.ts` reads `BOOKING_TEXT_KEYS` of `locale-strings.ts` and `BookingStrings` of
  `language-packs/`). TypeScript erases the type edges, so they decide no evaluation order. Fix = move a type (e.g.
  `FormField` next to the date rule, or the resolved locale types out of `locale-table.ts`): not a move-only change.
  The trail script `graph.mjs` lists the 14 and fails on any other.
- **F-RS1-USERROLE-DOC.** `packages/shared/ARCHITECTURE.md` § *Enums* lists `CLIENT_ADMIN`; the code has `TENANT_ADMIN`.
- **F-RS1-ENUM-KEY-ORDER.** After the split, the emitted `.d.ts` writes the key objects of four `z.enum([...])` types
  in a different order (e.g. `ZodEnum<{ never: "never"; always: "always" }>` was `{ always; never }`). Same types
  (bidirectional assignability, 0 failures); the bounded oracle of this slice counts the 8 affected lines as defects.
  DECISION_REQUIRED `RS1-ENUM-KEY-ORDER` in the spec.

## settings-findings-1 residuals (2026-11-27)

`docs/slices/settings-findings-1.md` § *Build record* → *Findings*:
- **F-SF1-DARK-THEME-UNREAD.** The renderer reads no `darkTheme` (no hit in `renderer/src`; `ThemeInjector` gets
  `config.theme`). Every control of the Settings dark tab ("Dark Mode Overrides", "Applied when user system preference
  is Dark.") stores values nothing renders. The description is false. Options: implement a dark theme in the renderer
  (a feature), or remove the tab; an owner decision.
- ~~**F-SF1-THEME-WRITE-ROLES.**~~ **CLOSED 2026-11-28 by `theme-roles-1`** (ruling SF1-THEME-WRITE-ROLES = B,
  `docs/slices/theme-roles-1.md`): the library stays shared; `POST /themes` admits `GLOBAL_ADMIN` and `TENANT_ADMIN`,
  `DELETE /themes/{id}` `GLOBAL_ADMIN` only (403 otherwise, nothing written); the Settings screen shows Save and
  Delete only to those roles. Was: `POST` / `DELETE /themes` checked no role.
- **F-SF1-FIRST-SAVE-EMPTY-SECRETS (harmless, not changed).** The first Save through the screen stores `""` for
  `recaptcha.secretKey`, `integrations.braveApiKey` and (in `integrations.google`) `clientSecret` when they are absent,
  and the redacted read then answers `integrations.google: {}`. Every reader treats `""` and `{}` as absent. Pinned by
  `backend/test/unit/settings-findings-1.test.ts`.
- **F-SF1-PAGE-MODE (pre-existing).** The page editor (`admin/src/pages/ContentEditor.tsx:630-647`) has its own "Mode"
  select for `themeOverride.mode` with the help text "Applies CSS class `.dark` if selected." Nothing reads it (the
  renderer merges `themeOverride` into the theme for `ThemeInjector`, which reads no `mode`). Not the Settings screen.
- **F-SF1-DARK-SAVE-THEME (pre-existing, INFERRED).** "Save Theme" on the dark tab of a site without `darkTheme` posts
  `{ name }` without `theme` (`saveCurrentTheme`), which `POST /themes` refuses (400) → an alert.
- ~~**F-SF1-DELETE-THEME-UNCAUGHT.**~~ **CLOSED 2026-11-28 by `theme-roles-1`:** `deleteTheme` catches a refused or
  failed delete, shows it (`alert`, as `saveCurrentTheme`) and reloads the list (admin row TR1-A-DELETE-REFUSED).

## theme-roles-1 residuals (2026-11-28)

`docs/slices/theme-roles-1.md` § *Findings*:
- **F-TR1-ADMIN-403-SIGNOUT (pre-existing).** `admin/src/lib/api.ts` (`apiRequest`) treats every 401 AND 403 as an
  expired session: it removes the stored tenant, signs the user out, redirects to `/login` and throws "Session
  expired. Please login again." A role refusal (every handler answers it with 403) seen from any screen therefore
  ends the session. The Settings theme controls are hidden for the roles the backend refuses, so the screen does not
  meet it there; a role changed while signed in (the token keeps the old role until refresh) still can. Fix option:
  sign out on 401 only and throw an `ApiError` for 403. It changes every screen's refusal handling: its own slice.
