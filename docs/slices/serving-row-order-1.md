# SERVING-ROW-ORDER-1 — the header-colour rows compare the payload without row labels

- Status: IMPLEMENTED (2026-12-12) — built, builder gates green; operator review pending. Test-only change.
- Track: test infrastructure (serving contract). Maturity: the serving suite stays MATURE.
- Closes: F-SERVING-ROW-ORDER (recorded in [payment-note-1](payment-note-1.md), closeout).
- Depends: [header-colours-1](header-colours-1.md) (rows `hc1-*`), the resolved-tree comparison of
  [locale-1b](locale-1b.md) (`resolveFlight`, operator ruling LOCALE1B-ROW-CUT = A).

## Purpose / risk retired

A serving-contract row must fail only when the served page changes. The row `hc1-header-colours` failed once on CI
for a page that did not change. A false red trains the operator to re-run a red job, and a real red can then pass
without a look. This serves the VISION guarantee that a green serving suite means "the served bytes keep their
contract".

## Defect

On GitHub, commit `2615b6f`, job "serving contract (renderer)", row `(hc1-header-colours)` failed with
"payload equal to the twin but for colorStyle". The next commit passed with no change to the renderer or the suite.
The two compared payloads held the same rows with other row labels:

```
actual                                                    expected
20:I[144101,["$15","$16","$18","$19"],"SocialShare"]      20:I[27201,["$2"],"IconMark"]
21:I[991533,[...],"RenderBlocks"]                         21:I[144101,[...],"SocialShare"]
22:I[761631,[...],"CommentsSection"]                      22:I[991533,[...],"RenderBlocks"]
23:I[27201,["$2"],"IconMark"]                             23:I[761631,[...],"CommentsSection"]
```

The rows that refer to them differed the same way (`$L23` against `$L20`).

## Cause

React gives a payload row its label in the order in which the async work reaches it. The metadata stream and the
page stream both reach the client-component imports, and their order can differ between two requests of the same
build. The row comparison `rowsOf` (`flight.split("\n").sort()`) sorted the rows but kept the labels. Thus a change of
labels only was a difference. This is a defect of the test, not of the renderer: a page whose rows carry other labels
is the same page.

## Change

In `renderer/test/serving-contract/contract.test.mjs`, and one opt-in option in `locale-1/proof.mjs`:

1. `resolvedTree(flight, options)` (the former `sl1aResolved`, moved above the `hc1-*` rows and renamed because the
   `hc1-*` rows now use it too). It is the payload as a resolved tree through `resolveFlight`
   (`locale-1/proof.mjs`): row labels and row cuts are ignored, every value is compared. Its only change: it passes
   an optional `options` argument to `resolveFlight`. All its former callers (rows `sl1a-*`, `sl1b-*`, `sl1c-*`,
   `sl1d-*`, `sl1e-*`) call it by the new name and with no options, so their comparison is unchanged.
2. `hc1Resolved(flight)` = `resolvedTree(flight, { importRows: true })`, on the decoded payload text of `hc1Page`.
   The rule (review-1 R1): **this comparison removes the row labels and nothing else.** It applies no CM1-A1 mask.
   The two twins are renders of one build at one time, so the asset paths, the build id, the footer year and the
   root-segment list are compared as they are. Build 1 used `maskBody` here; review 1 showed that its masks and
   allowances made a changed asset path, footer year, root-segment list or import chunk list compare equal.
3. `resolveFlight(lines, { importRows: true })` (`locale-1/proof.mjs`). By default a client-reference row
   `<id>:I[<module id>,[<chunks>],<export>]` is an unsupported kind and the resolver throws, because its other callers
   compare CM1-A1 bodies, in which `maskBody` has removed every such row. With the option, the resolver parses an
   `I[` row as a JSON array, resolves its values like a model row (the chunk list and an outlined export name are
   references to string rows) and makes a generated `#import(…)` node. Thus the module id, every chunk path and the
   export name are compared; only the labels are dropped. A reference to the row stays typed
   (`"$L<id>"` → `#ref:L(#import(…))`). A generated node cannot be equal to raw payload data. The default is
   unchanged, so no other caller changes.
3. `hc1-header-colours`: the payload comparison is `hc1Resolved(page payload with the colorStyle prop text removed)`
   against `hc1Resolved(twin payload)`. The two assertions before it stay (the prop occurs once; the twin holds no
   `colorStyle`). The failure message gives the first difference of the resolved form (`firstDiff`).
4. `hc1-header-invalid`: the payload comparison is `hc1Resolved(page)` against `hc1Resolved(twin)`.
5. `rowsOf` is removed. The control row keeps the old form as a local `sortedRows`, only to prove the recorded
   failure shape.
6. New row `(hc1-payload-controls)`, on the real payload of the twin page `/` (read from the running server):
   - positive: the first two import rows exchange their labels — the row label and every reference to it (`"$<id>"`,
     `"$L<id>"`, any typed form, with or without a path). The text changes (asserted), the exchange is consistent
     (applied twice it gives the payload back), and both rows are in use. The result compares EQUAL under
     `hc1Resolved` and UNEQUAL under the old sorted-row form (the recorded failure);
   - negative: a changed text value (`"label":"Rooms"` → `"Roomz"`), a removed model row that another row
     references, and the colours twin's payload with its `colorStyle` prop left in — each compares UNEQUAL;
   - negative, one per former CM1-A1 mask or allowance (review-1 R1): an asset path, the build id, the footer year,
     the root-segment list `["%5Fbook","api"]`, and the module id, the chunk list and the export name of a used
     import row — each changed on the real payload, each compares UNEQUAL.
7. The titles of `hc1-header-colours` and the log line of `hc1-header-invalid` now say "HTML byte-equal, payload
   equal resolved" — the old text "every other byte" is no longer true for the payload.

Abstraction record (one line each):

- `resolvedTree` — existing helper moved and renamed; users: rows `hc1-*` (3) and `sl1a-*` to `sl1e-*`;
  axis: none new (one resolver for every twin comparison of this file); rejected: a second copy for `hc1`
  (the packet forbids a second resolver) and the old name (it would say "SL1A only").
- `hc1Resolved` — `resolvedTree` with `importRows`, named once for the hc1 rows; users: `hc1-header-colours`,
  `hc1-header-invalid`, `hc1-payload-controls`; axis: none (direct implementation); rejected: `maskBody` + resolve
  (build 1; it hides real differences, review-1 R1).
- `resolveFlight` option `importRows` — one opt-in parse rule in the existing resolver; user: `hc1Resolved` (one
  caller); axis: none — it is needed because the hc1 comparison has no mask and the raw payload holds `I[` rows;
  rejected: a second resolver (the packet forbids it), a text rewrite of `I[` rows into model rows in the test (raw
  JSON could then impersonate an import row), and accepting `I[` rows by default (it would change the fail-closed
  behaviour of every other caller).

## Other payload comparisons in the suite (item 3)

Basis of completeness: the deterministic text search below, over every `.mjs`, `.js`, `.cjs` and `.ts` file under
`renderer/test/` (node_modules excluded), followed by a read of every hit and a search for the callers of every helper
that a hit defines (`cc1Resolved`, `resolvedTree`, `checkExpected`; build 2 found `:4936` this way, which build 1 did
not list). It is a text search, not a compiler query:
a comparison written without any of these names would not be found.

```
grep -rnE '\.sort\(' renderer/test --include='*.mjs' --include='*.js' --include='*.cjs' --include='*.ts'
grep -rnE 'maskBody\(|compareTenant\(|resolveFlight\(|\.flight\b.*(deepEqual|equal|notEqual|===)|(deepEqual|equal|notEqual|notDeepEqual)\([^;]*\.flight|\.masked\b.*(equal|===|!==)|(equal|notEqual)\([^;]*\.masked' renderer/test --include='*.mjs' --include='*.js' --include='*.ts'
```

The first search found exactly two places that sort payload rows: `rowsOf` (now removed) and `maskBody` step 2
(`cm1-byte-identity.mjs:383`). Every other `.sort(` hit sorts keys, paths or SK values, not payload rows.

Lines are those of the changed tree.

| Place | What it compares | Class |
|-------|------------------|-------|
| `contract.test.mjs:2972` `hc1-header-colours` | page vs twin, same build | fixed here: `hc1Resolved` (labels removed, no mask) |
| `contract.test.mjs:3001` `hc1-header-invalid` | page vs twin, same build | fixed here: `hc1Resolved` (labels removed, no mask) |
| `contract.test.mjs:3176`, `:3182` `cc1-category-no-content`; `:4936` `lang1b-langs-malformed` (`cc1Resolved`, `:3104`) | page vs twin | label-independent already: `maskBody` then `resolveFlight` |
| `contract.test.mjs:3268`, `:3270`, `:3289`, `:3367`, `:3453`, `:3559`, `:3584`, `:3593`, `:3650`, `:3681` rows `sl1a-*`, `sl1b-*`, `sl1c-*`, `sl1d-*`, `sl1e-*` (`resolvedTree`) | page vs twin | label-independent already: `resolveFlight` on the masked payload |
| `locale-1/proof.mjs:708` `checkExpected` — rows `loc1-diff-*`, `cvg1-*`, `cdl2-*`, `cq1-*`, `ct1-*`, `loc1e-*`, `np1-bootstrap-mask-controls`, `sched1g-root-sibling-controls` (`contract.test.mjs:2185`…`:2858`, `:3994`, `:4002`, `:4034`, `:4054`, `:4196`) | stored capture vs live build | label-independent already: the payload part is `resolveFlight` (`proof.mjs:736-737`); the HTML part holds no row labels |
| `contract.test.mjs:4004` (`loc1e-404-document`) | one tree, read for content | label-independent already: `resolveFlight` |
| `proof.mjs:631`, `:650` (`liveSiteIdReference`, the category-4 move) | resources found in a tree | label-independent already: `resolveFlight` |
| `contract.test.mjs:1302`, `:1313` `cm1-rewire`; `:4033`, `:4053` `np1-bootstrap-mask-controls` (`masked`); `unit/landing-1-expectations.test.ts:58`, `:65`, `:66`; `unit/hydration-1-expectations.test.ts:61`, `:71`, `:72`, `:83` | one body vs a mutation of the same body | labels are stable there: both sides are one response text, so they hold the same labels by construction |
| `contract.test.mjs:1272` `bseo1-derivation` (`compareTenant(baseline, raw)`) | stored capture vs stored capture | labels are stable there: both sides are files, no render takes place |
| `contract.test.mjs:1217` `cm1-identity-commerce` / `-content`; `:1282` `bseo1-derivation` (cut controls); `:4153` `sched1g-preserve`; `:4194` `sched1g-root-sibling-controls` (`cm1` verdict) — all `compareTenant` / `maskBody` equality (CM1-A1) | stored capture vs live build | same defect, narrower — left (follow-up). CM1-A1 removes the `I[` rows and writes their uses as module identity, so the recorded shape (import rows only) cannot reach these rows. But it keeps the labels of all other rows. EXECUTED probe (read-only, stored capture `cm1-byte-identity/baseline` commerce `/` and `/about`): import rows 3 ⇄ 4 exchanged → CM1-A1 equal; model rows 9 ⇄ 8 exchanged → CM1-A1 UNEQUAL. The variation is known on the catalog tenant (F-CATALOG-RSC-ORDER, `locale-1a.md`), which is for that reason not an identity subject. Not the one-line replacement: CM1-A1 is the ratified comparator of these rows (`cm1-byte-identity/README.md`: the rows "keep the CM1-A1 canonicalisations exactly"); a change needs a ruling |
| `contract.test.mjs:1321` `cm1-control` | stored capture vs live build | same comparator as the row above, but it asserts only that two named paths differ (`includes`); a label variation can add a difference, never remove one, so the row cannot fail from it |

## Gates (builder, this worktree)

| Gate | Result | Evidence |
|------|--------|----------|
| `npm run build` (repo root) | exit 0 | EXECUTED |
| `cd renderer && npm run test:serving` | exit 0; 178 tests, 178 pass, 0 fail; `hc1-header-colours` ok 105, `hc1-header-invalid` ok 106, `hc1-payload-controls` ok 107 (17 import rows; 3 ⇄ 4 exchanged → equal resolved, unequal as sorted rows; changed label, removed row 1, colorStyle left → unequal; asset path, build id, footer year, root-segment list, import row 3 module id, chunk list and export name changed → unequal) | EXECUTED |
| `cd renderer && npm test` | exit 0; 70 files, 1196 tests passed | EXECUTED |
| `git diff --check` | exit 0 | EXECUTED |

## Not proven

- The flake itself cannot be forced: the row order depends on the timing of two streams inside one request. The
  control row stands for it: it builds the recorded shape (import rows labelled in another order) from a real payload
  and proves that the new comparison accepts it and the old one refused it.
- The control exchanges two import rows, not model rows. That the resolved comparison also ignores model-row labels
  is proven by `resolveFlight`'s own rows (`locale-1b`), not here.
- The CM1-A1 rows of the table above stay label-sensitive for model rows (follow-up, needs a ruling).
- Follow-up, not changed here (review 1: "leave existing consumers' comparison contracts unchanged"): the same-build
  twin comparisons `cc1Resolved` (`cc1-category-no-content`, `lang1b-langs-malformed`) and `sl1aPage` + `resolvedTree`
  (rows `sl1a-*` to `sl1e-*`) also apply the CM1-A1 masks of `maskBody`. Their twins are of one build, so the masks
  are not needed, and they hide the values that review 1 named for the hc1 rows (asset paths, build id, footer year,
  root-segment list, import-row content). Each could use `resolveFlight` with `importRows` on the unmasked payload.

## Names retired

`rowsOf` (removed) and `sl1aResolved` (now `resolvedTree`). The closed slice documents
[header-colours-1](header-colours-1.md) § files and [shop-look-1a](shop-look-1a.md) § files still name them as
history; they are not changed.

## Operator closeout (2026-12-12)

- Builder `claude-opus-5-5`, reviewer `gpt-6.1-sol`; two builds; review 2 approved. Review 1 found that the first
  comparator also applied the CM1-A1 masks and so hid real differences; build 2 removed them (section above).
- Operator gates on the approved candidate, in the worktree `amodx-fixes`: build, typecheck, shared, plugins,
  renderer unit, serving contract, serving bundle, admin unit, backend unit, infra, MCP, whitespace: all exit 0.
- No deploy: the slice changes test code and documents only.
- Open follow-ups, not started: the twin rows `cc1-*`, `lang1b-langs-malformed` and `sl1a-*` to `sl1e-*` apply the
  CM1-A1 masks to two renders of one build (same blind spot as review-1 R1); the CM1-A1 capture rows keep model-row
  labels (needs a ruling).
