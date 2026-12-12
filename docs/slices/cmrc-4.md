# CMRC-4 — commerce storage cutover

- Status: IMPLEMENTED (2026-12-12). Track: B. Maturity: PROTOTYPE until staging proof; target MATURE.
- Depends: cmrc-1a, cmrc-1b, cmrc-1l, cmrc-2a, cmrc-2b; CMRC-TABLE B, CMRC-MAIN-KEYS revised B,
  CMRC-ORDER-LOOKUP-AUTHORITY A (exception, not PD-002 conformance), CMRC-TEST-ONLY B.
- Source plan: [commerce-private table](../plan-commerce-private-table.md) phase 6, as revised by
  [cmrc-1](cmrc-1.md) §§ 5.5, 5.8, 6 and Appendix R.1 and the 2026-12-12 rulings.

## Purpose / risk retired

VISION guarantee 2: stop giving the public renderer IAM access to **new** commerce records via the main table.
Old copies remain readable until cmrc-6. Historical audit text and the guessable main-table mail hash remain
residuals. This is not a claim that the main table contains no customer-linked data.

## Scope

Move order, profile, email index, order counter and per-customer coupon use together. Bind only the backend
functions that need them. Hash the main-table mail key, minimize two audit events and verify tool and IAM coverage.
Keep HTTP answers for equivalent data, command order, freeze behavior and non-commerce routes.

## Non-scope

No deletion, production copy, anonymous order GET policy change, token links, leads/forms/consent migration,
two-table audit reader, renderer change or new persistence layer. F-CMRC1-PRESIGN-ENTITLEMENT stays: the
index rows lack the items the check looks for. F-CMRC2B-* stay (English refusal, silent profile failure,
MCP's generic 503, compiler setting). No change to one-page reads or existing error handling.

## Cutover gate and review 1

EXECUTED on clean bceca3a, build 1 and again before build 2 edits:

```sh
npm --prefix backend run test:unit -- cmrc-1-key-ownership.test.ts
for p in 'ORDER#' 'CUSTORDER#' 'CUSTOMER#' 'COUNTER#ORDER' 'COUPONUSE#' 'EMAILLIMIT#'; do git grep -n -F "$p" HEAD -- backend/src renderer/src tools scripts ':!*.md' || exit 1; done
```

T3 8/8, zero exceptions (TypeScript literal/template walk including packages). Four original literals only
in backend/src/lib/commerce-db.ts:55–58; other hits comments in customers/{get,public-update,update},
orders/create and resources/presign. Repoint orders/create.ts:314 (Get :318 and transaction Update :519)
and :548 (mail Get :553, Update :571). scripts/commerce-private-table/decisions.ts:25 is the old mail
selector, not a runtime access. No pickup writer found. Neither check proves absence of computed keys.

**Operator ruling F-CMRC2A-AUDIT and CMRC4-PAYMENT-NOTE = C, 2026-12-12.** Made under the human's standing
rule of 2026-11-27 (the operator applies its reviewed recommendation and records it; the human is told and
may overrule). Build 1 stopped because a payment note is not stored on the order. The rule for both events:
title = order number, no target id, transition only in details. Status notes stay in statusHistory (visible
on tracking). A payment note is used for the paid mail only and is not kept; a refund note is used for
nothing after validation. No new attribute. The actual payment route is PUT /orders/{id}, not a /payment
subroute. OrderDetail.tsx:141 sends no note; MCP orders-customers.ts updates status, not payment.
Do not put payment text into customer-visible history; public-get.ts also returns all but internalNotes, PK, SK.

OBSERVED: tracked text search for entityId, details.note, both action names, /audit, AUDIT#, publishAudit
and AUDIT_LOG plus source inspection (not a proof about external consumers). audit/worker.ts saves target.id
as entityId and details on main; audit/list.ts returns rows unchanged. shared/src/audit-log.ts makes id optional.
Admin AuditLog.tsx:81,97–99 uses title and serializes details; MCP system-audit-email.ts:66 uses title then
id then dash and serializes details. pay-1.test.ts and T1b pin payloads. No other commerce order/customer
audit found; SCHEDULING_CUSTOMER_ERASED already has a generic title and counts only. No historical rewrite.

## Architectural boundaries

Tenant partition and normalized inputs stay unchanged. No scans. Handlers still build commands from plain
located references. Fail on the first item or query reference without a nonblank COMMERCE_TABLE_NAME,
not when loading exports. No main fallback. The operational tool can import the prefix list without a binding.

EXECUTED: esbuild 0.27.7 buildSync over all 195 non-declaration .ts entries recursively under backend/src,
bundle, node22, platform node, minify, external @aws-sdk/*, write:false, metafile:true. Filter outputs whose
inputs include backend/src/lib/commerce-db.ts. Apart from itself: orders/{create,get,list,public-get,update,
update-status}, customers/{get,list,update,public-update,self-service}, reports/summary, resources/presign.
Compared CDK handler names with those exports: self-service has three readers; presign has two handlers
but only download reaches hasUserPurchasedProduct. No grant or variable for upload.

[TransactWriteItems limits](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_TransactWriteItems.html):
one region/account (same stack), at most 100 unique items, 400 KB per item, 4 MB aggregate. OBSERVED in
orders/create.ts: two Puts and one customer Update; optionally one main coupon Update and one private
coupon-use Update. Distinct prefixes; 3/4/5 actions, no action per product; retry is a separate transaction
of three. Even five maximum legal items total 2000 KB. Order counter, product and coupon-code reads and mail
are outside the transaction. This proves structural limits for legal items, not that arbitrary input fits
400 KB; DynamoDB still rejects oversized items atomically. No change to item size or stock behavior.

## Definition of Done / evidence required

T1b against the original capture with only authorized deltas, T2/T3, tool lifecycle, template access and
freeze assertions, all packet gates. Operator: review staging IAM diff before deployment, rehearse copy,
compare product reads and exercise allowed writes. Record the freeze and manifest separately.

## Exit criterion

After operator validation and approved deployment, new writes no longer target main for the five kinds.
Only then consider old-copy removal under separate authorization (cmrc-6).

## References

[PD-001 and PD-002](../platform-decisions.md), [VISION](../VISION.md), [cmrc-1a](cmrc-1a.md),
[cmrc-1b](cmrc-1b.md), [cmrc-1l](cmrc-1l.md), [cmrc-2a](cmrc-2a.md), [cmrc-2b](cmrc-2b.md).

## Migration / deployment notes

Production starts empty, no copy. Staging rehearses the copy under freeze. See runbook below.

## Build record

### Binding, tests and tool (2026-12-12)

- commerceTableName: shared by itemRef and prefixQuery; environment varies between download and upload;
  import-time validation would break the latter. This is adapter configuration, not a pure business rule.
- couponUseRef: checkout pre-read and transaction; per-customer coupon key and table vary independently
  from coupon definition. Reject duplicating a raw main-table key. The caller computes one SHA-256 digest.
- CUSTOMER_PREFIX and CUSTOMER_ORDER_PREFIX: customer keys, tool email parser and help; email-to-end vs
  email-before-last-hash. Export existing constants instead of constructing fake references or relying on list order.
- cutoverExpectation: T1b and freeze tests; differences from the stored pre-cutover trace. Reject two transforms
  that could drift or a new capture. Changes the expected object only, never the received effects.
- commerceAccess: 14 CommerceApi functions; fixed operations, growing functions. Inline grants and environment
  calls plus a separate freeze list are larger and can disagree. Download is the only parent user: wire directly.
- Template mention check: Lambda variables and IAM statements; parent references vs nested parameter aliases.
  Direct string search alone misses aliases. Reuse the scheduling IAM reader for actual resource resolution.

OBSERVED: inventory from the 83 scenarios in fixtures/cmrc-1-command-trace.baseline.json, grouped by
handler, command and SK (Key, Item or :sk), including attempted writes, cancellations and errors.
Only TableName changes for the following commands/actions:

| Handler | Moved command inventory |
|---|---|
| createOrder | order counter Update ×8; coupon use Get ×1; transaction order Put ×9, email index Put ×9, customer Update ×9, coupon use Update ×1 |
| getOrder / listOrders / publicGetOrder / reportsSummary | order Get ×3 / Query ×3 / Get ×4 / Query ×3 |
| updateOrder / updateOrderStatus | order Get ×8 and Update ×7 / Get ×6 and Update ×4 |
| getCustomer / listCustomers / updateCustomer | profile Get ×3 and index Query ×1 / profile Query ×2 / profile Update ×4 |
| publicUpdateCustomer / download | profile Get ×5 and Update ×3 / index Query ×4 |

Other deltas: SYSTEM mail counter Get ×6 and Update ×5 change SK only; status audit ×4 and payment
audit ×3 lose target.id and details.note. Keep the corresponding mail-limit scenario seeded at the new
key. No change to HTTP, mail, tenant, product, resource, delivery, coupon-code or coupon definition operations
(including four transaction coupon Updates). T4 covers the three newer renderer-key reads separately.
CI .github/workflows/ci.yml runs backend test:unit, including T3 (five prefixes and renderer variable ban).

Tool: use **this** version even before cutover. No Lambda binding needed. For allowlisted TENANT partitions,
plan inventories COUPONUSE#; migrate conditionally copies it; strict compares full content and includes its
hash in the manifest; post-cutover checks it as below. Purge-plan/purge/purge-verify cover verified copies
and source absence. Discard-plan/discard/discard-verify cover authorized keys with matching hashes, then
absence. A four-kind manifest is not a five-kind manifest. COUPON# and COUPONCODE# stay. The separate old-mail
predicate is exactly PK = SYSTEM and begins_with(SK, "EMAILLIMIT#"); never MAILRATE#. No removal this slice.

### IAM diff checklist

OBSERVED ids from local pre-cutover staging template resource keys (not a live query). INFERRED staging
diff for this change: parent CommerceApiNestedStackCommerceApiNestedStackResource5B6419ED (parameters
and template), parent download and nested functions/policies below. No new table, index, renderer access
or role expected. Upload ApiCreateResourceFuncA8C1C6B5 may rebuild from the shared file, code only.
Other build hashes may change; review the actual diff, including unrelated changes, before approval.

| Lambda logical id | Default policy logical id | Private | Main retained |
|---|---|---|---|
| ApiGetResourceFuncD28E7172 | ApiGetResourceFuncServiceRoleDefaultPolicy155AC336 | R | R resources/products |
| CreateOrderFuncA0DF9B92 | CreateOrderFuncServiceRoleDefaultPolicy4B931AD1 | RW | RW tenant, products, coupon, mail |
| ListOrdersFuncA36FE4F8 | ListOrdersFuncServiceRoleDefaultPolicy9C463F7E | R | — |
| GetOrderFunc54824AA9 | GetOrderFuncServiceRoleDefaultPolicy5F74C48C | R | — |
| UpdateOrderStatusFuncDC1F92CA | UpdateOrderStatusFuncServiceRoleDefaultPolicyBFDAA4AC | RW | RW tenant mail config |
| UpdateOrderFuncA70FAC41 | UpdateOrderFuncServiceRoleDefaultPolicyB59E689D | RW | RW tenant mail config |
| PublicGetOrderFunc450334CF | PublicGetOrderFuncServiceRoleDefaultPolicyBDB3308C | R | — |
| ListCustomersFunc7ACE7F78 | ListCustomersFuncServiceRoleDefaultPolicy040B2605 | R | — |
| GetCustomerFuncB80C7BE9 | GetCustomerFuncServiceRoleDefaultPolicyD2F853D8 | R | — |
| UpdateCustomerFunc71CAC701 | UpdateCustomerFuncServiceRoleDefaultPolicy0F1623D8 | RW | — |
| PublicUpdateCustomerFunc9E0CD650 | PublicUpdateCustomerFuncServiceRoleDefaultPolicyBCE3B145 | RW | — |
| CustomerOrderHistoryFunc49139D9B | CustomerOrderHistoryFuncServiceRoleDefaultPolicy6A1359DB | R | — |
| CustomerProfileReadFuncF03982BC | CustomerProfileReadFuncServiceRoleDefaultPolicy2E085DAA | R | — |
| CustomerOrderLookupFunc29F199D2 | CustomerOrderLookupFuncServiceRoleDefaultPolicyDF36752F | R | — |
| ReportsSummaryFunc3F3D8749 | ReportsSummaryFuncServiceRoleDefaultPolicy1E008FC8 | R | — |

Basis: inspected handler db.send sites, helpers and imports against the bundle inventory above. Dashes:
only located references, no main operation; remove grants. The two status/payment RW grants are broader
than the tenant reads require (debt). CDK grantReadData includes Scan permission; no application scan.
Exactly RW private holders also receive COMMERCE_WRITE_FREEZE_TENANTS. No variable or grant to renderer.

## Operator runbook (NOT RUN by builder)

**Production, human only.** Confirm the preceding release (including empty table, renderer routes and freeze)
is deployed first. Resolve the roadmap's outstanding F-SHARED-1 country-default prerequisite before live
cutover (orders-and-customers.ts still defaults to Romania; no schema change here). Confirm empty destination
and test-only ruling. Freeze all affected tenants on prior code, drain 60 s, deploy cutover with same list,
verify refusals and empty reads, release with empty list. Use the staging deploy forms below with prod in
place of staging, under separate human approval. **No production copy or discard.** Existing test orders
are no longer shown to visitors (tracking has no order, confirmation may still show generic thanks),
signed-in customers (history and stored profile absent), or admins (orders, customer lists, reports).
Numbering restarts at PPB-0001. Per-customer coupon use and mail budgets start fresh; global coupon usage
stays. No cache purge for storage: order views with query data use the no-store dynamic twin; reload
account/admin screens to discard client state. See cmrc-1l and caching-architecture.md. Smoke a non-shop too.

**Staging only.** Run in Bash from the built candidate root, one step at a time; save each result and check HTTP status and body before continuing. OLD is a separate built pre-cutover release
with cmrc-2b. Use only a staging GLOBAL_ADMIN bearer token, staging API and synthetic fixtures. Set T to a
listed shop, SHOPS to the full comma list of affected shops (including T), ORDER, EMAIL (simple synthetic
address), RESOURCE, API, CONFIRM (confirmation page URL without query), TRACK (tracking base URL),
OUT (new absolute private path outside repo), OLD and ADMIN_TOKEN. Repeat tenant probes per shop. Seed all five
main-table kinds before the freeze (including a coupon-use counter and a pending order with matching index
and profile); check destination empty. Use only approved mail sinks. Keep outputs private. Stop at any
unexpected HTTP response or nonzero tool result. Review each deploy diff before authorizing, especially IAM.

```bash
set -euo pipefail
umask 077
mkdir "$OUT"
cmrc() { npm run migrate-commerce-private-table -- --source-table AmodxTable-staging --destination-table AmodxCommerceTable-staging --tenants "$SHOPS" "$@"; }
admin() { curl -sS -w '\n%{http_code}\n' -H "Authorization: Bearer $ADMIN_TOKEN" -H "x-tenant-id: $T" -H 'Content-Type: application/json' "$@"; }
reads() {
  for path in orders "orders/$ORDER" customers "customers/$EMAIL" reports/summary; do admin "$API/$path"; done
  for path in order-history profile-read; do admin -d "{\"email\":\"$EMAIL\"}" "$API/customer/$path"; done
  admin -d "{\"email\":\"$EMAIL\",\"orderId\":\"$ORDER\"}" "$API/customer/order-lookup"
  curl -sS -H "x-tenant-id: $T" -G --data-urlencode "email=$EMAIL" "$API/public/orders/$ORDER"
  curl -sS -G --data-urlencode "id=$ORDER" --data-urlencode "email=$EMAIL" "$CONFIRM"
  curl -sS -G --data-urlencode "email=$EMAIL" "$TRACK/$ORDER"
}
reads > "$OUT/before"
(cd "$OLD/infra" && COMMERCE_WRITE_FREEZE_TENANTS="$SHOPS" ./deploy.sh staging)
sleep 60
cmrc --mode plan --inventory-out "$OUT/inventory.json"
cmrc --mode migrate --execute
cmrc --mode verify --strict --manifest-out "$OUT/copied.json"
(cd infra && COMMERCE_WRITE_FREEZE_TENANTS="$SHOPS" ./deploy.sh staging)
# P1: record the printed manifest SHA-256 and freeze times. P2: five 503 commerceFrozen refusals.
cmrc --mode verify --strict --manifest-out "$OUT/p1.json"
curl -sS -w '\n%{http_code}\n' -H "x-tenant-id: $T" -H 'Content-Type: application/json' -d '{}' "$API/public/orders"
admin -X PUT -d '{"status":"invalid"}' "$API/orders/$ORDER/status"
admin -X PUT -d '{"paymentStatus":"invalid"}' "$API/orders/$ORDER"
admin -X PUT -d 'not-json' "$API/customers/$EMAIL"
admin -d '{}' "$API/public/customers/profile"
cmrc --mode verify --strict --manifest-out "$OUT/after-p2.json"
node -e 'const [a,b,c]=process.argv.slice(1).map(p=>require(p).entries); const assert=require("node:assert/strict");assert.deepEqual(a,b);assert.deepEqual(b,c)' "$OUT/copied.json" "$OUT/p1.json" "$OUT/after-p2.json"
# P3: compare business fields, not page nonces, timestamps, signed URLs or headers.
reads > "$OUT/frozen"
```

Also compare account history/profile in a real test session, admin screens and the non-admin entitlement
before and at P3. With a suitable non-admin staging credential, use
`curl -sS -H "Authorization: Bearer $BUYER_TOKEN" -H "x-tenant-id: $T" "$API/resources/$RESOURCE/download"`.
Admin bypass is not proof; a missing test credential means NOT RUN. Preserve the known 403 for index
rows without items. Confirm P1 content equality, all P2 refusals and P3 parity before releasing.

```bash
(cd infra && COMMERCE_WRITE_FREEZE_TENANTS='' ./deploy.sh staging)
# Q1: interactive checkout with a limited coupon if available, then read the new order.
# Q2: API-only profile update with staging admin, not a browser-session proof.
admin -d "{\"email\":\"$EMAIL\",\"phone\":\"0000000000\"}" "$API/public/customers/profile"
admin -d "{\"email\":\"$EMAIL\"}" "$API/customer/profile-read"
# Q3-Q5 on the seed: check status and paid mail at the test sink, and read back each write.
admin -X PUT -d '{"status":"confirmed","note":"staging status"}' "$API/orders/$ORDER/status"
admin "$API/orders/$ORDER"
admin -X PUT -d '{"paymentStatus":"paid","note":"staging payment"}' "$API/orders/$ORDER"
admin "$API/orders/$ORDER"
admin -X PUT -d '{"notes":"staging check"}' "$API/customers/$EMAIL"
admin "$API/customers/$EMAIL"
reads > "$OUT/released"
# Q6: P1_SHA is the exact hash recorded at P1.
cmrc --mode verify --post-cutover --manifest "$OUT/p1.json" --manifest-sha256 "$P1_SHA"
```

A script cannot complete checkout (origin/reCAPTCHA) or the signed-in customer flow. Seeded reads and
admin/API updates exercise storage, **not** the real cross-table checkout or customer session. Record
unperformed browser steps separately; never bypass the guard. Q6 checks manifest keys present in private,
no extra main keys, matching hashes for remaining main items. It does not flag absent main copies or date
extra destination keys. The operator must also prove uninterrupted freeze through release and P2 refusals.

**Rollback boundary:** first accepted runtime write of any moved kind, even a counter increment on a failed
checkout. Before it (including a failed P check), keep the freeze and redeploy OLD with the same list, then
release on OLD; no accepted changes lost. Leave the private table intact. After it or on Q failure immediately
re-freeze the candidate, drain, and obtain a per-tenant human choice: fix forward, reverse-copy, or accept
explicit loss. Cover every created or changed item of every kind against P1; without a production manifest,
cover **every private item**. Use the tool with source/destination reversed, plan first. Its conditional
migrate never overwrites a different main item; a conflicting counter/profile/order needs approved
reconciliation before rollback, not a blind redeploy. Verify restored content before switching back.

### Builder verification (2026-12-12, not deployment approval)

EXECUTED: the backend compiled. With db.send replaced in a clean process, the compiled admin order GET
without a binding returned 500 Missing COMMERCE_TABLE_NAME with zero commands. With test-commerce it
returned 200 PPB-0001 after one Get of TENANT#t1 / ORDER#o1 on test-commerce. The in-memory command trace
and freeze comparisons passed without changing the stored capture (SHA-256
77b9823d335c0e58b00b47e6750eee0ee838f06fb9e26ed43018a8eab318068e).
The two renderer suites that invoke the backend in-process initially failed (55 cases). Give the synthetic
binding only to the backend invocation and restore it in finally. Both suites pass (115 cases); no production
renderer source, markup capture or fixture changed. The in-memory tool suite passes all 155 cases.

NOT RUN to completion: root and infra builds stopped at Next compilation; no synth or IAM proof.
Sandbox denied local listeners in the backend image suite, serving suites and MCP runner. Operator must
rerun all gates and approve the actual diff. No AWS calls, staging rehearsal or production changes by builder.

## Closeout (operator, 2026-12-12)

- **Pair:** builder Codex `gpt-6.3-astra` (effort high), reviewer `claude-opus-5-5` (the human, 2026-12-12). Build 1
  stopped at the pre-edit gate on CMRC4-PAYMENT-NOTE; operator ruling C; build 2 approved with no open finding. The
  reviewer ran every gate itself, including the ones the builder's sandbox could not run.
- **Operator gates on the approved tree (each exit 0):** build; typecheck; shared; plugins; renderer; serving;
  serving-bundle; admin unit; backend unit; infra; MCP; `git diff --check`; the new file checked for trailing
  whitespace and the end-of-file newline. No path under `renderer/src`, `admin/src`, `packages`, `tools` or a manifest
  changed.
- **Staging diff (read before the deploy, with the freeze list `cm1-commerce`):** no resource added or removed. IAM:
  the fifteen functions of the checklist above and no other — create, status and order update: read-write on the
  commerce table, main kept; customer update and public customer update: read-write on the commerce table, main
  removed; the nine readers: read on the commerce table, main removed; download: read on both. `COMMERCE_TABLE_NAME`
  added to those fifteen; `TABLE_NAME` removed from the three renderer-key routes; the freeze list on the five
  writers. The renderer functions show rebuilt code only.
- **Staging rehearsal (EXECUTED; synthetic records of `cm1-commerce`, address under `example.invalid`).**
  **Deviation from the runbook order, recorded:** the runbook freezes on the pre-cutover release, copies, then deploys
  the cutover; this run deployed the cutover WITH the freeze list first and copied under it (no second checkout of
  the old release). The freeze on pre-cutover code was proven on staging in `cmrc-2b`. Order of this run:
  1. Both tables hold 0 items of the five kinds for the shop. Five items seeded in `AmodxTable-staging` (order, index
     row, profile, order counter, coupon-use counter). Nine read routes captured on the pre-cutover code: all 200.
  2. Cutover deploy with the freeze list: `AmodxStack-staging` updated, 2026-12-12T14:26:51Z. Drain 60 s.
  3. `plan`: 5 in the source, 0 in the destination. `migrate --execute`: 5 copied, 0 refused. `verify --strict`:
     5 keys equal, every attribute; manifest SHA-256 `74116d247f75ba5ff0cf4642cf40319b9f95a38abfafdfc1eba855f4a11adc34`.
  4. P2: the five writers each answered 503 `commerceFrozen`. `verify --strict` again: the manifest entries are equal
     to those of step 3.
  5. P3: the nine read routes answer 200 from the commerce table with content equal to the capture of step 1 (two
     answers list their attributes in another order).
  6. Release diff read (the freeze list of the five writers becomes empty; no IAM change); release deploy,
     2026-12-12T14:35:13Z.
  7. Q2-Q5 with the staging admin token, each read back: profile update (phone); status `placed` → `confirmed` with a
     note (kept in `statusHistory`); payment `pending` → `paid` with a note (`paidAt` set; the order has no note
     attribute); admin customer note. The two audit entries hold the order number and the transition, `entityId`
     absent, no `note`.
  8. Q6 `verify --post-cutover` with the manifest of step 3: green; 0 destination keys outside the manifest.
  9. Admin read routes of the three test sites and eleven public pages: 200; the confirmation and tracking pages of
     the seeded order show its order number.
  10. The five seeds deleted from both staging tables; both hold 0 items of the five kinds for the shop. No
      `MAILRATE#` item existed for the seed address.
- **Not proven on staging:** a real checkout (Q1: the public order route refuses scripted requests), so the
  cross-table order transaction with a coupon ran only in unit tests; a signed-in customer session; the download
  entitlement with a buyer's own token; whether the status and paid mails were sent (the handlers log nothing on
  success; the mail service shows no bounce).
- **Production (the human deploys):** starts from the empty commerce table; no copy, no freeze needed (the human,
  2026-12-12: no real orders). After the deploy the old test orders are not shown and order numbers restart. The
  deploy tool asks to confirm the IAM changes listed above. F-SHARED-1 (the address schema defaults the country to
  "Romania") was a pre-condition because existing orders would carry the value through a copy; with no copy it no
  longer gates the cutover and stays a product defect of its own.
- **Follow-up ordered by the human (2026-12-12):** `payment-note-1`, a private, admin-facing payment note.
