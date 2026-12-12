# CURRENT_SLICE.md

Rewritten 2026-11-18 (the earlier text described 2026-10-15). `docs/ROADMAP.md` holds the full rows.

## In the worktree

`payment-note-1` (2026-12-12): IMPLEMENTED: operator gates green, on staging, committed;
[private payment history](docs/slices/payment-note-1.md). The admin submits a separate internalNote;
each applied payment transition appends it to admin-only paymentHistory in the same conditional update.
Public order GET removes it; renderer DTOs, customer status history, legacy mail note and audit stay unchanged.
Not deployed. Backend public filtering and writer must ship together under the existing commerce write freeze;
keep the public filter on rollback if entries exist.

`blog-seo-1` (2026-12-08, approved at build 3, operator gates green, on staging, committed; `docs/slices/blog-seo-1.md`):
site-audit follow-ups of a live tenant blog. Built: every JSON-LD block is in the server HTML (`<script
type="application/ld+json">`, `<` escaped — content page, product page by slug and by id, `faq` block); a page whose
effective schema type is `Article` gets `og:type article` with its dates; the post-grid card date is `<time dateTime>`;
LIVE `robots.txt` disallows `/cdn-cgi/`; a link with an `http:`/`https:` scheme in any letter case is external at the two
link rewriters; no Open Graph `authors`, and the JSON-LD `Article` author is the tenant as `Organization` (build 3,
rulings after review 2). Operator gates and the staging fetch pending. Renderer and plugins only; live tenants are served by this code.

Track B: [cmrc-4](docs/slices/cmrc-4.md) IMPLEMENTED 2026-12-12, operator gates green, on staging, committed; awaits the production deploy. Five commerce
kinds move at deployment. Production starts empty (no real orders per human); staging copy authorized.
Payment note C: paid mail only, not stored. Explicit IAM review, freeze rehearsal and release still pending.

`cmrc-2b` is on staging since 2026-11-28 with an empty list (`docs/slices/cmrc-2b.md` § "Closeout") and waits for the
human's production deploy: `COMMERCE_WRITE_FREEZE_TENANTS` (a deploy-time list; `infra/deploy.sh` reads the
operator's variable of that name, empty when absent) makes the five commerce writers answer 503 `commerceFrozen`
for a listed tenant before their first I/O; readers are not frozen.
`cmrc-2a` is built since 2026-11-28 (`docs/slices/cmrc-2a.md` § "Closeout"; nothing to deploy): the tool
`scripts/migrate-commerce-private-table.ts` (+ `scripts/commerce-private-table/`) does the inventory, the copy with
conditional writes, the content verification with a manifest, the post-cutover verification, the purge of verified
copies and the discard under an authorization record. Its read-only modes ran on staging; its writing modes are
proven by unit tests only until the authorized staging rehearsal.
`cmrc-1l` (part L of `cmrc-1`) is on staging since 2026-11-28 (`docs/slices/cmrc-1l.md` § "Closeout") and waits for
the human's production deploy: the order confirmation and tracking pages read the order through
`POST /customer/order-lookup` (renderer key; 17 fields). No renderer code reads a commerce-private item any more
(`renderer/src/lib/dynamo-customer-reads.ts` is deleted): the cutover gate of `cmrc-1.md` § 6 is met in code. The
authority (order id + email from the page address) is a recorded exception to PD-002 by operator ruling, not yet
confirmed by the human.
`cmrc-1b` is on staging since 2026-11-28 (`docs/slices/cmrc-1b.md` § "Closeout") and waits for the human's production
deploy: the renderer's account routes read the order history and the profile through `POST /customer/order-history`
and `POST /customer/profile-read` (renderer key); `getCustomerOrders` and `getCustomerProfile` are gone from the
renderer; `AmodxCommerceTable` exists, empty, given to nobody. At that commit one renderer read of a commerce-private
item is left: `getOrderForCustomer` (`cmrc-1l`, above, removes it).
`cmrc-1a` is on staging since 2026-11-28 (`docs/slices/cmrc-1a.md` § "Closeout") and waits for the human's production
deploy: `backend/src/lib/commerce-db.ts` is the backend's only code that names the commerce-private key families
(`ORDER#`, `CUSTORDER#`, `CUSTOMER#`, `COUNTER#ORDER`) and their table; every command the fifteen sites send is
unchanged (the command trace). At that commit three renderer reads still name those keys (`cmrc-1b`, above, removes
two; `cmrc-1l` the third).
`theme-roles-1` is on staging since 2026-11-28 (`docs/slices/theme-roles-1.md` § "Closeout") and waits for the human's
production deploy: saving to the shared theme library needs `TENANT_ADMIN` or `GLOBAL_ADMIN`, deleting needs
`GLOBAL_ADMIN`; the Settings screen shows each role only the controls it may use.
`ci-lockfile-1` is done since 2026-11-28 (`docs/slices/ci-lockfile-1.md` § "Closeout"; nothing to deploy): the two
Playwright workflows install the recorded versions (`npm ci`) on Node 22 and the `ubuntu-24.04` image; the
reserved-word guard is loaded under `backend/vitest.config.ts` too; "Playwright Tests" is green on `77d82e9`.
`settings-findings-1` is on staging since 2026-11-28 (`docs/slices/settings-findings-1.md` § "Closeout") and waits
for the human's production deploy: the Settings screen lists the saved themes on open, the Interface card shows the
radius the site renders, the "Mode (TODO)" control and the repeated font fields are gone; what a first Save writes
is characterised (three empty secret fields; harmless).
`refactor-renderer-reads-1` is on staging since 2026-11-27 (`docs/slices/refactor-renderer-reads-1.md` § "Closeout")
and waits for the human's production deploy: at that commit the three reads of personal commerce data
(`getOrderForCustomer`, `getCustomerOrders`, `getCustomerProfile`) live in `renderer/src/lib/dynamo-customer-reads.ts`
(since `cmrc-1b` and `cmrc-1l` they ask the backend, and that file is deleted), the client in
`renderer/src/lib/dynamo-client.ts`; `dynamo.ts` re-exports them; moves only.
`refactor-mcp-1` is done since 2026-11-27 (`docs/slices/refactor-mcp-1.md` § "Closeout"; a local tool, nothing to
deploy): `tools/mcp-server/src/index.ts` keeps the server start (130 lines); the 80 tools live in 21 group files
under `tools/mcp-server/src/tools/`, moves only; an MCP client receives a byte-identical tool list.
`refactor-sitepage-1` is on staging since 2026-11-27 (`docs/slices/refactor-sitepage-1.md` § "Closeout") and waits
for the human's production deploy: `renderer/src/components/SitePage.tsx` keeps the page entry (479 lines); the
selectors, metadata, block preparation and views live in nine files under `renderer/src/components/site-page/`,
moves only; the serving captures did not move.
`refactor-settings-1` is on staging since 2026-11-27 (`docs/slices/refactor-settings-1.md` § "Closeout") and waits
for the human's production deploy: `admin/src/pages/Settings.tsx` is split into one file per section under
`admin/src/pages/settings/`, moves only; the markup and Save-body captures taken before the move are byte-identical
after it.
`projection-reserved-1` (hotfix) is on staging since 2026-11-27 (`docs/slices/projection-reserved-1.md` §
"Closeout") and waits for the human's production deploy: five DynamoDB projections that named a reserved word
bare are aliased (admin Orders list, review moderation list, Reports page, the download check, the account order
history); the unit-test doubles refuse a bare reserved word; a static lint (not a proof) checks the expression sites.
`refactor-shared-1` is on staging since 2026-11-27 (`docs/slices/refactor-shared-1.md` § "Closeout"): the
schemas of `packages/shared/src/index.ts` live in 24 domain files; `index.ts` re-exports only.
`lead-normalize-1` is on staging since 2026-11-27 (`docs/slices/lead-normalize-1.md` § "Closeout") and
waits for the human's production deploy.
`stay-1` part A is on staging since 2026-11-27 (`docs/slices/stay-1.md` § "Closeout (STAY-1A)") and waits
for the human's production deploy.
`redirect-1` is on staging since 2026-11-27 (`docs/slices/redirect-1.md` § "Closeout") and waits for the
human's production deploy.
`gallery-1` is on staging since 2026-11-27 (`docs/slices/gallery-1.md` § "Closeout") and waits for the human's
production deploy. The order of work is in `docs/ROADMAP.md`, "Order of work from 2026-11-27" (after `redirect-1`:
`stay-1` part A).
`next-patch-1` (Next.js 16.4.6) and `public-harden-1` are on staging since 2026-11-21.

## Waiting for the human's production deploy

`coupon-fix-1` and `pay-1` (staging 2026-11-21). The diff of `pay-1` shows one permission added:
`ses:SendEmail` for the order-update function. Everything before it is on production since the human's deploy of
2026-11-21 (Next.js 16.4.6, `public-harden-1`, and the slices from `admin-english-1` to `form-submit-2`).
Still to do on production by the human: set the locale on shops with comma prices; `/lista-mea` on the Romanian
site; one real order with a price change in the cart; one real custom-form submission.

## Not started, by track

- **B commerce-private** (`cmrc-1`…`6`): mandatory (human 2026-11-20; a client with real orders is named).
  Specification `docs/slices/cmrc-1.md`; `cmrc-1a`, `cmrc-1b`, `cmrc-1l` (part L), `cmrc-2a` (the tool) and `cmrc-2b`
  (the write freeze) are built (above); `cmrc-3` is staging-only, `cmrc-4` built, `cmrc-5` validation and anonymous route decision and `cmrc-6` removal remain. Backlog behind it: `cmrc-reviews-ask`,
  `cmrc-withdrawal`.
- **C customer sign-in** (`auth-1`…`7`): planned, no code; Google sign-in exists.
- **D scheduling**: draft `sched-1` — two shapes (a slot with a practitioner, a seat in a group), booking by
  emailed link; `sched-frame-1` offers it to sites that are not on AMODX. Four decisions open.
- **Languages**: `lang-1` mandatory (human 2026-11-20); next is the `<html lang>` spike.
- **Two client sites** (drafts; map in `docs/plan-courses-group-sessions.md` § 5): `gallery-1`, `redirect-1`,
  `landing-1`, `tags-1`, `newsletter-1`, `import-paths-1`, `booking-embed-1`, `pay-2`,
  `invoice-1`, `voucher-1`, `loyalty-1`, `contract-1`, `wp-export-1`.
- **Maintenance**: `dep-1`.
- **Plans waiting for rulings**: STATIC (`D-STATIC-1`…`5`), EMAIL (`D-EMAIL-1`, `D-EMAIL-6`), AI (provider).

## Known-open

`docs/TECH-DEBT.md`. Optimised images stay parked (OPENNEXT1-IMAGE = A).
