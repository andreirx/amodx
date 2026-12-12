# PAYMENT-NOTE-1 — private payment transition history

- Status: IMPLEMENTED (2026-12-12) — built, operator gates pending; not deployed.
- Track: B, commerce follow-up. Maturity: PROTOTYPE; target MATURE after operator gates.
- Depends: cmrc-4; human order of 2026-12-12, CMRC4-PAYMENT-NOTE follow-up.
- Source plan: [commerce-private table](../plan-commerce-private-table.md), via [cmrc-4](cmrc-4.md).

## Purpose / risk retired

An admin can record a private payment explanation without putting it into customer mail or customer-visible
status history. This serves VISION guarantee 2: public/private trust boundaries are product guarantees.
Closes F-CMRC4-PAYMENT-NOTE-UNSTORED for the new internal input; the legacy mail-only `note` stays unchanged.

## HEAD verification before implementation

OBSERVED on HEAD `2615b6f160e8d86deff0c8758dc07de57d24d876`. References in this section are HEAD lines, not candidate lines.
Search basis: deterministic `git grep` over tracked backend source for every call of `orderRef`, `ordersQuery`,
`customerOrdersQuery`, plus `order`/`Order`, `internalNotes`, `renderTemplate` and SES send sites; read the matched
handlers, commerce-db references, API route registrations, renderer consumers and MCP tools. This is a source
inventory, not a compiler proof of all dynamic behavior. The key-ownership test independently guards literal keys.

| Route / output | HEAD source | Would a new top-level order attribute appear? |
|---|---|---|
| Admin GET /orders/{id} | backend/src/orders/get.ts:26-30 | Yes: full item. Authorized admin read; intended. |
| Admin GET /orders | backend/src/orders/list.ts:49-55,73 | No: fixed projection. |
| Public GET /public/orders/{id} | backend/src/orders/public-get.ts:17-34 | YES: deny list removes only internalNotes, PK, SK. Finding closed here by removing paymentHistory as well; existing response fields preserved. |
| POST /customer/order-history | backend/src/customers/self-service.ts:156-180 | No: projected index rows and five named response fields. Prove with seeded private data. |
| POST /customer/profile-read | backend/src/customers/self-service.ts:187-195 | No: five-field projection on a customer, not an order. Prove with a private-data sentinel on that item and a projection-honoring double. |
| POST /customer/order-lookup | backend/src/customers/self-service.ts:203-234; packages/shared/src/orders-and-customers.ts:183-186 | No: 17 fields, picked again after projection. Prove with full-item and projection-honoring doubles. |
| Admin GET /customers/{email} | backend/src/customers/get.ts:29-43 | No new ORDER attribute: returns customer and full CUSTORDER index items, separately written from named fields (orders/create.ts:442-455). No payment history copy. |
| Admin GET /reports/summary | backend/src/reports/summary.ts:24-28,111-130 | No: fixed projection, then aggregate fields. |
| GET /resources/{id}/download | backend/src/resources/presign.ts:41-57,161 | No: projected index items used only for entitlement boolean; answer is a signed resource URL. |
| POST /public/orders | backend/src/orders/create.ts:407-455,558-560,675-677 | No: fixed new item, answer orderId/orderNumber/couponDiscount only. |
| PUT /orders/{id} | backend/src/orders/update.ts:92,141-142,183 | No order data spread into response: fixed message/paymentStatus. |
| PUT /orders/{id}/status | backend/src/orders/update-status.ts:183 | No: fixed message/status. |
| Placed mail (customer/admin/processing) | backend/src/orders/create.ts:600-624,631-669 | No: explicit variables and named internal-detail lines, no order spread. |
| Status mails: confirmed/prepared/shipped/delivered/cancelled/annulled | backend/src/orders/update-status.ts:123-145,152-175 | No: explicit variables; note comes from status input, not a new order attribute. |
| Paid mail (customer/admin/processing) | backend/src/orders/update.ts:215-234,242-250 | No: explicit variables; note comes only from legacy note input. Test both note fields together. No refund mail is sent (line 181). |
| Renderer account JSON, confirmation/tracking markup | renderer/src/lib/customer-api.ts; renderer/src/components/site-page/order-views.tsx | Only the three renderer-key DTOs above; no private-table access. statusHistory is public: never append payment notes there. |
| MCP get_order | tools/mcp-server/src/tools/orders-customers.ts:29-38 | Yes: whole admin order serialized. Allowed: MCP caller is admin. No new tool. |
| MCP list_orders / get_customer | tools/mcp-server/src/tools/orders-customers.ts:10-22,92-101 | Summary / customer and index rows, not full order data. |

`internalNotes` is NOT a history: `OrderSchema` defines one string with default empty
(packages/shared/src/orders-and-customers.ts:92). The generic field patch overwrites it
(backend/src/orders/update.ts:57-76), with no type validation there. Deterministic `git grep -n internalNotes`
found no production writer beyond that patch and no dedicated admin editor/reader. Full admin order GET and
MCP get_order return it; public-get removes it; renderer order-lookup does not select it. Creation does not set it.
Do not repurpose this field or append payment entries to it.

Existing naming mismatch, not changed: MCP update_order_status calls its input an “Internal note” (orders-customers.ts:50),
but update-status.ts:60,142 stores it in public statusHistory and mails it. Proposed correction: describe it as a
customer-visible status note in a separate MCP/status slice. No status-note behavior or identifier renamed here.

## Scope

1. `internalNote`: optional string, raw length at most 500 (same limit/error shape as legacy note), stored trimmed;
   only with paymentStatus. Blank after trim becomes null, as does absence. Legacy note is neither trimmed nor stored.
2. `paymentHistory`: append `{ status, timestamp, note }` for every applied pending→paid or paid→refunded transition,
   including transitions without notes. No entry for creation, no-op or refusal. Name states that it records transitions,
   not only text. Legacy orders have no history until their next applied transition; do not invent older entries.
3. Use list_append(if_not_exists(paymentHistory, :emptyHistory), :paymentEntry) in the existing conditional UpdateItem.
   The condition, key, table and audit payload stay unchanged. No second write.
4. Existing Payment card: optional labeled internal note textarea and payment history, including timestamp and status.
   Submit internalNote, never note. Clear on successful change; retain on failure/cancel. No new dependency.
5. Public route removes paymentHistory; renderer-key allow lists and all mail variables stay unchanged.

## Non-scope

Infra/CDK; status notes; editing/deleting payment entries; customer display; refund mail; search by note;
historical backfill; a new MCP tool; changing legacy note behavior or existing internalNotes semantics.

## Architectural boundaries

Tenant-bound admin policy and commerce freeze remain. Use only orderRef from commerce-db for located references;
no new key/table literals. No scan. No renderer access to private storage. No audit note or order id.
Shared PaymentHistoryEntry schema/type is earned by two consumers: backend writer and admin reader; fixed entry
shape across the existing HTTP boundary, rejected alternative: independent local types that can disagree.
No new module, port, registry or dependency. Existing ORDER_VIEW_FIELDS and PD-002 exception stay unchanged.

## Migration / deployment notes

No data migration. Missing paymentHistory reads as empty. Admin and backend ship in ONE stack deployment,
but resources do not switch atomically: an already-loaded admin bundle can remain old.
Deploy backend update and public-get filtering before exposing the new admin bundle; test the whole stack on staging.
New admin → old backend: requests include internalNote and are refused 400 by the old payment field allow list;
no payment or note stored. Show the failure; do not retry without the note. Old admin → new backend: payment changes
succeed and append null-note entries. Critical: new writer → OLD public-get would expose paymentHistory.
Before the candidate deploy, deploy the previous release with affected tenants in COMMERCE_WRITE_FREEZE_TENANTS,
verify writer refusals and drain 60 seconds (the cmrc-4 convention). Deploy this candidate with the same list.
Until both backend handlers are updated, keep affected tenant writes frozen. Do not release the freeze until
public filtering is verified with a synthetic stored entry. No infra edit is needed.

Rollback: freeze writes and drain before reverting. If any history exists, DO NOT roll public-get back to its old
deny list. Keep the candidate's filter (or fix forward), even if the admin/writer is reverted. Existing entries stay
stored; old writer updates named fields and does not erase them, but future changes on it have no history. A full
pre-slice rollback is unsafe while those entries exist. No destructive data cleanup is authorized by this slice.

## Definition of Done

Customer output tests first; backend validation/atomic append/race and legacy preservation; admin rendered markup
and real event→PUT checks; derived trace inventory, stored capture unchanged; shared schema tests; MCP coverage;
all ordered packet gates with exact exit results; fresh-build isolated runtime proof; docs reconciled.

## Evidence required

EXECUTED: packet gates, headless input→handler→stored transition and customer-output proofs with synthetic data.
OBSERVED: file/line inventory above and actual trace deltas. NOT RUN: deployed AWS/IAM/SES/browser proof (operator).
Builder progress, exact commands and logs: `.agent-manager/slices/PAYMENT-NOTE-1/build-progress.md`.
No prior review JSON was present for revision iteration 1; no review or acceptance record is authored here.

## Exit criterion

After operator review/gates and deployment, an admin can record and read a private payment explanation without
changing customer mail or customer-facing history. IMPLEMENTED does not assert deployment or acceptance.

## References

[VISION](../VISION.md), [platform decisions](../platform-decisions.md), [documentation](../documentation.md),
[commerce](../commerce.md), [testing strategy](../testing-strategy.md), [cmrc-4](cmrc-4.md), [pay-1](pay-1.md).

## Builder record (2026-12-12; not approval)

### Preservation inventory

EXECUTED: the full trace and freeze preservation comparisons passed within the backend unit run.
Only four attempted payment UpdateCommands changed against the CMRC-4-derived expectation:

| Trace scenario | Delta |
|---|---|
| pending → paid with legacy note | UpdateExpression suffix and two new values |
| no stored payment state → paid | Same delta; absent-state condition unchanged |
| paid → refunded | Same delta; refundedAt retained |
| state changed between read/write → 409 | Same attempted command delta; no stored effect |

The suffix is `paymentHistory = list_append(if_not_exists(paymentHistory, :emptyHistory), :paymentEntry)`.
Values added: `:emptyHistory = []`, `:paymentEntry = [{ status: next, timestamp: now, note: null }]` (the
original trace sends no internalNote). No ExpressionAttributeNames, key, table, condition, command count/order,
HTTP answer, mail or audit delta. Stored capture SHA-256 remains
`77b9823d335c0e58b00b47e6750eee0ee838f06fb9e26ed43018a8eab318068e`.

`paymentHistoryExpectation`: current users trace comparison and freeze regression; fixed authorized payment
delta over the existing cutover expectation; rejected duplicate transforms or capture rewrite. No new module.

### Gate results

Build/test commands below expected exit 0. Logs are under `.agent-manager/slices/PAYMENT-NOTE-1/`.

| Command | Actual / evidence |
|---|---|
| `npm run build` | Revision 1: ETIMEDOUT at 180 s (`gate-build.log`). Revision 2: EXECUTED, **1**, signal null, no timeout, 277143 ms with a 600-second bound. Renderer failed with `TurbopackInternalError: Error no longer available` during middleware entry-module output; no specific sandbox cause established. Shared/effects/plugins/backend/admin completed. **Failed gate; no full-build pass.** `revision2-build-corrected.log` |
| `npm run typecheck` | EXECUTED, 0, all workspaces plus commerce tool. `gate-typecheck.log` |
| `cd packages/shared && npm test` | EXECUTED, 0, 709 tests. `gate-shared.log` |
| `npm --prefix backend run test:unit` | EXECUTED, 1: 3046 passed, 61 skipped, image-destination-policy suite blocked by `listen EPERM: operation not permitted 127.0.0.1`. Complete gate NOT RUN (sandbox); operator reruns. `gate-backend.log` |
| `cd admin && npm run test:unit` | EXECUTED, 0, 516 tests, including the rendered payment page. `gate-admin.log` |
| `cd renderer && npm test` | EXECUTED, initial 1 from build-only dotenv hook interfering with newsletter file inventory; rerun under documented unit isolation without that build hook: 0, 1196 tests. No source/assertion changed. `gate-renderer.log`, `retry-renderer.log` |
| `cd tools/mcp-server && npm test` | EXECUTED, 1: tsx IPC `listen EPERM: operation not permitted …/tsx-501/9128.pipe`. Complete gate NOT RUN (sandbox); no route-coverage pass claimed. `gate-mcp.log` |
| `git diff --check` | EXECUTED, 0, no diagnostics. `gate-diff.log` |
| `git diff --no-index --check /dev/null admin/src/pages/OrderDetail.markup.test.ts` | EXECUTED, 1, no diagnostics (new-file difference). `gate-diff.log` |
| `git diff --no-index --check /dev/null backend/test/unit/payment-note-1-privacy.test.ts` | EXECUTED, 1, no diagnostics (new-file difference). `gate-diff.log` |
| `git diff --no-index --check /dev/null backend/test/unit/payment-note-1.test.ts` | EXECUTED, 1, no diagnostics (new-file difference). `gate-diff.log` |
| `git diff --no-index --check /dev/null docs/slices/payment-note-1.md` | EXECUTED, 1, no diagnostics (new-file difference). `gate-diff.log` |
| `git diff --no-index --check /dev/null packages/shared/test/payment-note-1.test.ts` | EXECUTED, 1, no diagnostics (new-file difference). `gate-diff.log` |

EXECUTED: independent git exit controls: a clean new file returns 1 with no diagnostics; a deliberately
trailing-space new file returns 3 with a whitespace diagnostic. Both raw control results are in gate-diff.log;
the first control attempt's expected status of 2 was incorrect and is not reported as a pass. Controls were removed.
Do not report the candidate new-file checks as exit 0. No capture or assertion was weakened.

OBSERVED: sandbox-gate retry escalation was rejected before execution: `Rejected("approval request failed")`.
No package installed, no live database test, no deployment, no commit or stash. Gate environment was constructed,
not inherited; the existing build preload hid admin/renderer dotenv files from the build process tree. The renderer
unit config does not load dotenv; its static inventory can read file bytes without printing values.

### Running software outcome and coverage limits

EXECUTED: fresh compiled `backend/dist` handlers with DB/SES/EventBridge replaced in a clean Node process:
paid 200 → admin read 200 with trimmed private note → public/history/profile/lookup all 200 without paymentHistory
or the private sentinels → forced write conflict 409 with identical stored order and no audit/mail → refund 200
with the second history entry and no refund mail. Paid mail kept the untrimmed legacy note. Audit retained only
previous/next details and order-number title. Evidence: `fresh-runtime.log`; exact reproducer and built artifact
hashes retained in `build-progress.md`. The temporary proof directory is removed at cleanup.

EXECUTED: real admin page mounted in jsdom, real input/click/effect handlers with HTTP/auth replacements: both
actions send internalNote, readback displays escaped note text/status/time newest first, blank note is allowed,
cancel/refusal retains the draft. Customer status-history text remains visible in privacy tests.

NOT RUN: an AWS-backed payment change, real SES delivery, or deployed browser round trip. A post-deploy operator
smoke is warranted (private readback, public filtering, both payment actions, mail sink); this slice adds no new
browser runner or live-data test. No real DynamoDB atomicity claim is made from the test double.

### Self-review

OBSERVED: no new dependency, module, port, registry, route, key owner or renderer source change. The two earned
shared structures are the entry schema/type (backend/admin) and expected-side trace derivation (trace/freeze).
Input validation, conditional append and UI remain in the current files. No feature removed. Deferred risks and
the existing misleading MCP status-note description are recorded in TECH-DEBT; no cross-boundary rename applied.

## Revision 2 — review-1 full-build evidence (2026-12-12)

Required correction: complete the full-build gate or establish a specific sandbox error, rather than infer one
from a timeout. Defect class: incomplete validation evidence. Rule: report the actual process exit or a concrete
blocking error; a timeout alone is neither a result nor proof of a sandbox cause.

EXECUTED: exact `npm run build` under the same dotenv-protected, credential-free build convention, with a
600-second bound. The corrected run exited **1** after **277143 ms**, signal null, before the bound expired.
It reached the renderer's Next.js 16.4.6 build and reported:

```text
Error [TurbopackInternalError]: Error no longer available
```

The diagnostic names `get_all_written_entrypoints_with_issues_operation`, `EntrypointsOperation::new`,
`all_entrypoints_write_to_disk_operation`, `output_assets_operation`, and the middleware endpoint's
output/assets/edge_chunk_group/entry_module operations. No OS permission error is present. This is a **failed**
build gate, not `NOT RUN (sandbox)`. The cause is not established; the earlier timeout is not retroactively
classified. Full output: `.agent-manager/slices/PAYMENT-NOTE-1/revision2-build-corrected.log`.

The first revision-2 attempt exited 1 after 22615 ms due to a test-environment error: its synthetic HOME was
inside the checkout. Next's installed `dist/lib/find-root.js` rejects a workspace root that includes HOME;
this selected the renderer directory and hid the root-level Next package. The corrected run put isolated HOME
under `/private/tmp/PAYMENT-NOTE-1-*`, outside the checkout. No Next configuration, dependency or source was
changed. Rule for this defect class: isolated HOME must not change workspace-root discovery. Both temporary
HOME directories were removed. The existing preload's process-tree audit is
`revision2-build-corrected-dotenv-audit.jsonl`; it records dotenv blocks, not values.

STOP: the packet requires stopping on a failed check. No change to payment code, tests, bundler, dependency,
capture or acceptance criterion is made to obtain a pass. Review-1's request for a completed gate result is
addressed, but the result is failure; this is not acceptance. Backend/MCP complete gates remain operator work
under that review and were not rerun. Other test/runtime results above are revision-1 evidence, not newly
reproduced passes. No deployed/AWS/browser proof was run in this revision.

Next supervising action: obtain the same full-build result outside this sandbox, or authorize a bounded
build-tool diagnostic task; otherwise keep the candidate blocked. Changing the bundler or its configuration
is not authorized by this payment-note slice. No release or promotion is implied.

## Closeout (operator, 2026-12-12)

- **Pair:** builder Codex `gpt-6.1-sol`, reviewer Codex `gpt-6.1-terra`. Review 1 found the implementation correct
  and asked for one thing, a result for the full build; in the builder's sandbox the build ended with
  `TurbopackInternalError`, so review 2 escalated on that gate alone. The gate is the operator's duty: it was run
  outside the sandbox (below) and passes. No builder cycle followed; no code changed after review 1.
- **Operator gates on the candidate (each exit 0):** build (the full build, renderer included); typecheck; shared;
  plugins; renderer; serving; serving-bundle; admin unit; backend unit; infra; MCP; `git diff --check`; the five new
  files checked for trailing whitespace and the end-of-file newline. No path under `renderer/src`, `infra`, `tools`
  or a manifest changed.
- **Staging diff (read before the deploy):** function code and the admin and renderer assets rebuilt (the shared
  order schema is bundled into many functions); no resource added or removed, no IAM change, no variable change.
- **Staging deploy:** `AmodxStack-staging` updated.
- **Staging proof (EXECUTED; one synthetic order of `cm1-commerce` seeded in `AmodxCommerceTable-staging`, buyer
  address = the mail service's success simulator; staging admin token):**
  - `internalNote` without `paymentStatus` → 400; a note of 501 characters → 400;
  - mark paid with a mail `note` and an `internalNote` with spaces around it → 200; mark refunded with an
    `internalNote` → 200; refunded → paid → 409;
  - the stored order holds `paymentHistory` with two entries (paid, refunded), notes trimmed; the mail note is not
    on the order;
  - the admin order answer holds both notes;
  - `GET /public/orders/{id}`, the three renderer-key routes, the confirmation page and the tracking page answer
    200 and contain neither note nor the word `paymentHistory`;
  - the two audit entries hold no note and no order id;
  - the three seeded items were deleted.
- **Not proven on staging:** the admin page in a browser (its markup test covers the input and the history list);
  the content of the paid mail (unit test).
- **Finding recorded here, not of this slice — F-SERVING-ROW-ORDER:** on GitHub the serving contract job failed once
  on commit `2615b6f` (four rows of one page's flight data in another order, same content) and passed on the next
  commit with no change to the renderer or the suite. The byte comparison depends on a row order that can differ
  between builds.
- **Fixed in passing, commit `53b1118`:** `backend/vitest.config.ts` (the config of the Playwright workflow's backend
  step) did not set `COMMERCE_TABLE_NAME`, which `cmrc-4` made required; only `vitest.unit.config.ts` did.
