# COUNTRY-DEFAULT-1 — no country name is a schema default

- Status: IMPLEMENTED (2026-12-12) — code complete; backend gate failed; MCP runner blocked. Operator validation pending.
- Track: foundation prerequisite for Track B; F-SHARED-1.
- Depends: operator packet COUNTRY-DEFAULT-1; REFACTOR-SHARED-1 domain-file layout.
- Source plan: no separate plan; operator packet dated 2026-12-12.
- Slice maturity: PROTOTYPE. No production or module-maturity promotion is claimed.

## Purpose and defect

AMODX serves independent tenants in any country (`../VISION.md`). A schema must not assign a country to an address
when none was supplied. `ShippingAddressSchema.country` and `DeliveryConfigSchema.defaultCountry` both defaulted
to `"Romania"`. This is the defect class in F-SHARED-1 (`../TECH-DEBT.md`, test-3 residuals).

The rule for both fields is now: an omitted country becomes the empty string; a supplied country stays unchanged.
An empty string means no country is set. This uses the existing delivery-handler contract. It does not make the
output field optional, add a country validator, or choose a tenant country inside the schema.

## Scope and boundaries

- Change only the two defaults and their comments in the existing shared domain files.
- Test direct parses, supplied values, and the nested order-input default. Replace the old defect assertion.
- Review-1 follow-up: test the actual public order handler with mocked I/O, using its existing test harness.
- Inspect field consumers; change one only if the empty string breaks its behavior. None required a change.
- Append closing notes to TECH-DEBT and ROADMAP. Preserve their existing entries.
- No migration, infrastructure, manifest, lockfile, renderer, admin, plugin, MCP implementation or stored capture edit.
- No new abstraction, dependency, module boundary, data shape or route. Shared schemas stay pure; tenant isolation,
  PD-001/002/003, plugin entry points and DynamoDB query rules are unchanged.

Decision: use the existing empty-string contract, not optional fields or a new country type. The source change is
two default literals. No runtime fallback mechanism was added.

## Verification of the operator hypothesis (before edits)

**OBSERVED: the no-runtime-parse hypothesis is false for shipping country.**

`backend/src/orders/create.ts:59` calls `OrderInputSchema.safeParse(rawBody)`. That schema embeds
`ShippingAddressSchema` at `packages/shared/src/orders-and-customers.ts:225`. Thus an address present without its
country currently reaches the handler as `country: "Romania"`; after this change it reaches it as `country: ""`.

- At `backend/src/orders/create.ts:235-248`, a non-empty allowed-country list that does not contain the empty string
  refuses this address with HTTP 400. Before the fix a list containing Romania could admit it.
- Without that restriction, the order's address at `:423` and a customer's first default address at `:488` carry
  `""` instead of Romania. Existing default addresses are kept by `if_not_exists` at `:465`.
- Raw order and profile answers can later return that empty country. **No served-byte-equivalence claim is made.**
- No direct runtime parse of `DeliveryConfigSchema`, `OrderSchema` or `CustomerSchema` was found outside shared.
  The delivery handlers already return `""` on no config (`get.ts:34`) and write `""` on an omitted field
  (`update.ts:38`). Checkout already sends an explicit country from tenant settings (`CheckoutPageView.tsx:208,320`).

This finding and its write/read effects were recorded before code edits in
`.agent-manager/slices/COUNTRY-DEFAULT-1/build-progress.md`, as the packet requires.

### Search basis and limits

**EXECUTED:** deterministic tracked-source search, then inspection of the matches and the whole-address forwarding
paths. These commands do not execute the product or read environment files:

```bash
git grep -n -E 'ShippingAddressSchema|DeliveryConfigSchema|OrderInputSchema|OrderSchema|CustomerSchema' -- '*.ts' '*.tsx' ':!infra/*' ':!package-lock.json'
git grep -n -E '(defaultCountry|\.country|\[.country.\]|country:)' -- backend/src renderer/src admin/src packages/plugins/src tools/mcp-server/src ':!*.test.ts'
git grep -n -E '(shippingAddress|defaultAddress|defaultCountry)' -- backend/src renderer/src admin/src packages/plugins/src tools/mcp-server/src ':!*test*'
git grep -n -i 'romania' -- '*test.ts' '*test.tsx' '*test.mjs' '*spec.ts'
```

Before edits, the only found test assertion of Romania **from a changed schema default** was
`packages/shared/test/schemas.test.ts:355`. Its name and comment described the old defect. Both now describe the
neutral behavior. Other matches are explicit fixture values, country examples or language tests; they were kept.
Admin delivery placeholders and `packages/shared/src/country-packs/ro.ts` are unchanged.

The read-site inventory below covers the inspected repository source. It is not a compiler proof of all dynamic
callers, external clients or deployed code. Searches include whole-address uses to avoid missing aliases such as
`shipping` or a DTO forwarded without reading its country separately. Label keys named `shippingAddress` and
`defaultAddress` are text labels, not address values.

## Read-site inventory

**OBSERVED:** code at each location below was inspected. **INFERRED:** compatibility with `""` follows from these
operations; no live AWS or browser proof was run. The handler outcomes now also have headless execution evidence
in the revision-2 section below. No consumer implementation was changed.

| Consumer and file:line | Operation with an empty country |
|---|---|
| Shared `packages/shared/src/orders-and-customers.ts:83,118,225` | Order address, optional customer default address and optional checkout address embed the same schema. A present address without country gets `""`; an absent optional address remains absent. |
| Backend `backend/src/orders/create.ts:59,72` | Parses and extracts the address through OrderInputSchema. The nested default applies here. |
| Backend `backend/src/orders/create.ts:229,235-248` | With restrictions on and a non-empty allowed-country list, trims and lowercases the country. Refuses `""` if it is not listed. An empty list imposes no country check. No Romania is assumed. |
| Backend `backend/src/orders/create.ts:423,465,488` | Passes the address into the order and the first customer default address. An object holding `country: ""` is truthy; its country is kept. An existing customer address is not replaced. |
| Backend `backend/src/orders/create.ts:601-602,621,657` | Builds mail address text from street, city, county and optional postal code; reads notes separately. Does not read country. |
| Backend `backend/src/orders/update.ts:222-223,242` and `backend/src/orders/update-status.ts:122-123,142` | Mail text uses street, city and county only. Empty country has no effect. |
| Backend `backend/src/delivery/get.ts:23-39` | Returns stored config unchanged, or the existing empty-country fallback. No schema parse. |
| Backend `backend/src/delivery/update.ts:38` | Reads `body.defaultCountry ?? ""`; an explicit empty string stays empty in the stored config and answer. |
| Backend `backend/src/customers/public-update.ts:52,102-104` | Accepts a whole default-address object and stores it. Empty country inside that object is not changed to null; only a falsy whole address is. |
| Backend `backend/src/orders/get.ts:26-30` and `backend/src/orders/public-get.ts:28-34` | Forward stored address values. Public filtering removes internal fields, not country. Empty string survives JSON. |
| Backend `backend/src/customers/get.ts:30-43` | Returns the stored customer record, including any default address, without country conversion. |
| Backend `backend/src/customers/self-service.ts:187-196,229-233` | Profile passes the projected default address through. Order lookup picks the shared list of fields, including shippingAddress, with no country default. |
| Backend `backend/src/orders/list.ts:54` and `backend/src/customers/list.ts:20` | Projections exclude the addresses; these lists do not read either country field. |
| Renderer `renderer/src/lib/dynamo.ts:534-542` | Fetches delivery config as stored; no parse or country fallback. |
| Renderer `renderer/src/components/SitePage.tsx:247` | Passes `deliveryConfig?.defaultCountry || ""` to checkout. Empty country stays empty. The cart path at `:212-227` reads cost fields, not country. |
| Renderer `renderer/src/components/CheckoutPageView.tsx:179,208,228` | Initializes shipping and separate billing country from defaultCountry; already defaults the prop to `""`. |
| Renderer `renderer/src/components/CheckoutPageView.tsx:320,337` | Sends the explicit shipping country and the chosen shipping/separate billing country, including `""`. No schema default is used by this form. |
| Renderer `renderer/src/components/CheckoutPageView.tsx:181,486-493,566-571` | Shows country controls only with multiple available countries. Shipping has a required blank choice, so blank requires selection there. Separate billing is optional. With zero or one available country the controls are hidden and state is sent as configured; no country is invented. This behavior predates the fix. |
| Renderer `renderer/src/lib/customer-api.ts:80,97` and `renderer/src/app/api/profile/route.ts:151` | Forward stored profile/order DTOs over HTTP, without parsing an address schema or changing an inner country. |
| Renderer `renderer/src/components/site-page/order-views.tsx:97-102` | Shows shipping street, city, county and postal code; does not display country. |
| Renderer `renderer/src/components/AccountPageView.tsx:307-312` | Shows default-address street, city, county and optional postal code; does not display country. |
| Admin `admin/src/pages/DeliverySettings.tsx:72,107,154,422-425` | Starts empty, loads with `|| ""`, binds the string input and sends it unchanged on Save. Romania is a placeholder, not a value. |
| Admin `admin/src/pages/OrderDetail.tsx:183,349-360` | Aliases shippingAddress as shipping. Displays street, city, county, postal code and delivery notes; does not read country. |
| Admin `admin/src/pages/CustomerDetail.tsx:44,116-121` | Holds the customer record but reads legacy `customer.address` street/city/county, not defaultAddress.country. No country operation. |
| MCP `tools/mcp-server/src/tools/delivery.ts:14-15,29-30` | Getter serializes the whole answer; updater forwards parsed JSON, including `""`. Existing wrong `/delivery` routes remain in the route oracle's knownBroken list; this slice does not repair or claim successful live delivery-tool use. |
| MCP `tools/mcp-server/src/tools/orders-customers.ts:36-37,91-92` | Serializes whole order/customer answers without country conversion. List summaries at `:17-22,73-77` do not read addresses. |
| Plugins `packages/plugins/src/` | No field or whole-address consumer found by the searches above. No change needed. |

## Tests and gates

The existing shared schema test file is the smallest test surface for these pure defaults, as required by
`../testing-strategy.md`. It imports shared source, not stale dist output. Direct ShippingAddressSchema parses
check omission and supplied countries, including an explicit empty string. DeliveryConfigSchema checks omission
and supplied countries. Both reject null and numeric countries. The existing nested OrderSchema test now checks
`""`; a new OrderInputSchema test covers the actual handler's schema composition.

### Iteration-1 gates (retained evidence)

Gates were recorded before execution in build-progress.md. Logs below are relative to
`.agent-manager/slices/COUNTRY-DEFAULT-1/`. Commands were run in order, not piped; their exit status was observed.

| Gate / exact command | Expected | Actual and evidence |
|---|---|---|
| Supplement: `npm --prefix packages/shared run build` | Exit 0 | EXECUTED: exit 0; `shared-build.log`. Fresh shared output for consumers. |
| 1. `npm run typecheck` | Exit 0 | EXECUTED: exit 0; all eight workspaces and commerce-private-table tool; `typecheck.log`. |
| 2. `cd packages/shared && npm test` | Exit 0 | EXECUTED: exit 0; 36 files, 721 tests passed; `shared-test.log`. Neutral default and supplied-country tests passed. |
| 3. `npm --prefix backend run test:unit` | Exit 0 | EXECUTED: exit 1; 109 files passed, 2 failed, 3 skipped; 3045 tests passed, 1 failed, 61 skipped; 1 error; `backend-test-unit.log`. Details below. |
| 4. `cd admin && npm run test:unit` | Exit 0 | EXECUTED: exit 0; 34 files, 516 tests passed; `admin-test-unit.log`. |
| 5. `git diff --check` | Exit 0 | EXECUTED: exit 0; `diff-check.log` (no output). New-file newline/whitespace check also passed; see below. |
| Supplement: `cd tools/mcp-server && npm test` | Exit 0 | EXECUTED / execution-failed: exit 1 before assertions; tsx IPC listen EPERM; `mcp-test.log`. Static route coverage and pure tool-shape tests did not run. |

Backend failures (not hidden or treated as passes):

- `image-destination-policy.test.ts:115`: the local HTTP fixture could not listen on `127.0.0.1` (`EPERM`), then its
  setup hook timed out. An outside-sandbox retry of the same command was **NOT RUN / execution-failed**: process
  creation was rejected with `approval request failed`. No code was changed to bypass the fixture.
- `glam-import-handler.test.ts:922`: the code-removal assertion expected no hits but received
  `$[885].variants[0].id` containing `10041896`. OBSERVED: `glam-pricelist.ts:669` generates that variant ID with
  `randomUUID()`; `glam-code-hits.ts:7` uses substring matching on every string except image fields. INFERRED: this
  is a random-ID substring collision, not a country-field regression. The later pass below does not prove that
  inference. The test and its assertion remain unchanged; the iteration-1 gate remains failed.

MCP runner: tsx could not open its temporary IPC socket (`listen EPERM`). An outside-sandbox retry of the identical
command was **NOT RUN / execution-failed**: process creation was rejected with `approval request failed`. No route
or tool-shape result is claimed. No backend route changed, so no routes.json refresh was required.

Additional final check (new slice document; no proof state created):

```bash
node --input-type=module -e 'import { readFileSync } from "node:fs"; import assert from "node:assert/strict"; const s = readFileSync("docs/slices/country-default-1.md", "utf8"); assert(s.endsWith("\n") && !s.endsWith("\n\n")); assert(!/[\t ]+$/m.test(s)); console.log("PASS: new slice document has one final newline and no trailing whitespace");'
```

### Revision-2 review response (2026-12-12)

Review-1 requirement 2 is addressed in `backend/test/unit/order-confirm-1.test.ts:75-127`. The test uses the
existing `mockDb`, event, command recorder and SES/origin/reCAPTCHA mocks. The real order handler, shared parser
and zone rule run; no AWS call, browser, local server or new test module is needed.

Defect class: schema-only coverage does not prove consumer decisions or effects. The rule is to check each changed
country outcome at the handler response and outgoing transaction boundary. Four cases now prove:

1. A shipping address without country, with a Romania-only restriction, returns the exact HTTP 400
   `Delivery not available` answer. Only reads occur; no transaction or mail is sent.
2. With restrictions off, that same address returns HTTP 201 and both the order Put and customer Update carry
   `country: ""`.
3. With restrictions on but an empty allowed-country list, the same empty country is kept in both payloads.
4. Supplied `" rOmAnIa "` passes the existing trimmed/case-insensitive check and is kept byte-for-byte in both
   payloads. The customer update still uses `if_not_exists` for the default address.

These are headless handler proofs, not evidence that DynamoDB applied a transaction. The successful cases are
positive controls for the same transaction detector used by the refusal case. No production code was changed
in revision 2. This supports VISION's pure, off-target verification of tenant-specific policy without adding a seam.

All checks were recorded before execution. Logs below are in `.agent-manager/slices/COUNTRY-DEFAULT-1/`.
Expected exit status for every executed command is 0.

| Exact command | Revision-2 result and evidence |
|---|---|
| `npm --prefix packages/shared run build` | EXECUTED: exit 0; `revision-2-shared-build.log`. |
| `npm run typecheck` | EXECUTED: exit 0; `revision-2-typecheck.log`. |
| `cd packages/shared && npm test` | EXECUTED: exit 0; 36 files, 721 tests passed; `revision-2-shared-test.log`. |
| `npm --prefix backend run test:unit` | EXECUTED: sandbox exit 1; 110 files passed, 1 failed, 3 skipped; 3050 tests passed, 61 skipped; 1 setup error. `revision-2-backend-test-unit-sandbox.log`. |
| `cd admin && npm run test:unit` | EXECUTED: exit 0; 34 files, 516 tests passed; `revision-2-admin-test-unit.log`. |
| `git diff --check` | EXECUTED: exit 0; `revision-2-diff-check.log`. Repeated after the final documentation edit. |
| `cd tools/mcp-server && npm test` | EXECUTED / execution-failed: exit 1 before assertions, tsx IPC listen EPERM; `revision-2-mcp-test.log`. |
| `npm --prefix backend run test:unit -- test/unit/order-confirm-1.test.ts -t COUNTRY-DEFAULT-1 --reporter verbose` | EXECUTED: exit 0; all four named handler cases passed. The 20 unrelated tests were filtered out, not claimed as executed by this focused run. `revision-2-handler-proof.log`. |
| Node whitespace command above | EXECUTED: exit 0; `revision-2-new-file-whitespace.log`. |

Review-1 requirement 1 remains **blocked**: a request to execute the backend gate in an environment that permits
its local fixture was rejected before process creation (`approval request failed`). The sandbox rerun's only
failed suite was `image-destination-policy.test.ts`: localhost listen EPERM, then setup timeout. No assertion failed;
the BOEN assertion did not recur. Its earlier cause is still not proven, and no disposition is invented.

The MCP outside-sandbox retry was also rejected before launch. No MCP test result or full backend pass is claimed.
The supervisor must arrange the permitted-localhost backend run to close review requirement 1. No test was weakened,
timeout raised, assertion removed or unrelated import code changed to force a pass.

## Migration, deployment and rollback

Human fact supplied in the packet: production has no real orders; the commerce table started empty on 2026-12-12.
No row needs a rewrite. No migration was written or run. Stored values are not rewritten by a schema default.

The operator owns the full build, serving suites and deployment outside the sandbox. The builder rebuilt only
shared and ran the allocated gates. After a rebuild, deploy through the existing pipeline. Rollback restores the
two old defaults and would again assign Romania to an omitted country; it does not rewrite existing addresses.

## Not proven and exit criterion

- NOT RUN by builder: full builds, serving suites, browser/AWS proofs and deployment; assigned to the operator.
- No end-to-end equivalence or production result is claimed. Unit parses prove the library contract. The headless
  handler tests prove responses and outgoing transaction payloads, not an applied table write. This slice does not
  need a new cloud/browser test layer; the operator's assigned serving/build checks remain unchanged.
- INFERRED: existing stored serving captures need no change because renderer reads do not invoke either default.
  No stored serving capture was changed or re-recorded. Serving equality remains an operator check.
- Existing exclusions stay: shared tests are executed by Vitest but not included in the shared tsconfig typecheck
  (documented test-3 debt). No dependency or test-configuration expansion was added.
- Definition of done: neutral defaults and supplied values covered; consumers inspected; append-only notes made;
  every required gate reported. Release readiness still needs the operator checks, a working MCP runner and
  disposition of the failed backend gate. No production closure is asserted.

## References

`../VISION.md`; `../ROADMAP.md`; `../TECH-DEBT.md` F-SHARED-1; `../platform-decisions.md`;
`../testing-strategy.md`; `../commerce.md` Checkout Flow; `../../packages/shared/ARCHITECTURE.md`;
operator selection packet COUNTRY-DEFAULT-1.

## Operator closeout (2026-12-12)

- Builder Codex `gpt-6.1-sol`, reviewer Codex `gpt-6.1-terra`; two builds. Review 2 escalated on one point only:
  the backend unit gate could not run in the sandbox (a test fixture listens on `127.0.0.1`). No code finding was
  open. The operator ran the gate; no further build cycle.
- Operator gates on the candidate, in the worktree `amodx-fixes`, outside the sandbox: build, typecheck, shared,
  plugins, renderer unit, serving contract, serving bundle, admin unit, backend unit, infra, MCP, whitespace: all
  exit 0. The backend unit suite passed whole; the one assertion that failed in build 1
  (`backend/test/unit/glam-import-handler.test.ts:922`) did not recur. Its cause is not established: finding
  **F-GLAM-IMPORT-TEST-FLAKE** (a test that passed in every other run; not of this slice).
- The packet's first reading ("no handler parses with these schemas") was wrong for the order path:
  `backend/src/orders/create.ts:59` parses `OrderInputSchema`. Effect of this slice on a served route: a public
  order request WITHOUT the field `country` is now stored with `country: ""` (before: `"Romania"`), and a shop that
  restricts delivery to named countries refuses it. The site checkout always sends the field, so a checkout from
  the site is unchanged.
- Recorded here because the same commit closes it: ROADMAP row `cmrc-6` is NOT DONE by the human's decision
  (2026-12-12): the old main-table commerce items on production are test data and stay.
