# Validation record — 2.2.0

Validation date: **25 November 2026**. Environment: Linux x86_64, Node.js **24.23.0**, Git **2.43.0**.

## Results

| Validation surface | Result | Evidence and limits |
|---|---|---|
| Behavioral suite | **PASS** | `npm test`; 147 passed, 0 failed, 0 skipped |
| Development package checks | **PASS** | `npm run check`; package discovery and syntax checks reported zero problems |
| Pack integrity | **PASS** | The committed stable documentation pack remains covered by its existing verification record |
| Pinned source reproductions | **COLLECTED** | Existing gate reproductions remain covered by `tests/gates-regression.test.mjs` |
| M7/M8 local increment | **PASS** | Disabled-by-default local learning and measured M8 decisions remain in the stable base |
| Ledger measurements | **PASS** | Paired 100, 1,000 and 10,000-record runs retained selective evidence validation and no-op writes under the documented decision rule |
| Optional capability discovery | **PASS** | Mock-host tests cover Tree-sitter/CodeGraph candidates, unknown registries, malformed entries and Ponytail alias/hidden-skill routing |
| CodeGraph smoke | **PASS** | Bounded `validatedEvidence` exploration returned the current source location and callers; index freshness remains unproven |
| Tree-sitter execution | **NOT RUN** | No executable parser provider ran successfully; FAR falls back to current-source reading and LSP |
| Release artifact build and installer validation | **PASS** | Generated `2.2.0` ZIP and installer; `scripts/validate-release.mjs` passed 15 checks and verified 66 manifest files |
| Live OMP extension/provider smoke | **PARTIAL / INHERITED** | Local tests and mock host checks do not prove a live host or provider session |
| Bun and non-Linux behavior | **NOT RUN** | Bun and non-Linux qualification remain outside this run |

The suite covers legacy evidence without runtime identity, current-log tampering and deletion, schema-v1 running-task migration, budget cost and concurrency limits, concurrent ledger writes, optional capability discovery, Ponytail routing, installer safety and the complete existing FAR behavior set.

## Waivers

| Requirement | Status | Owner | Scope and rationale | Follow-up |
|---|---|---|---|---|
| Historical TADA run | **WAIVED** | User-authorized release decision | No historical TADA ledger or authorized environment is available, so no historical TADA result is claimed. | Run a bounded staging pilot when the required artifacts and environment exist. |

## Important checks exercised

The suite covers legacy evidence without runtime identity, current-log tampering and deletion, schema-v1 running-task migration, budget cost and concurrency limits, concurrent ledger writes, optional capability discovery, Ponytail routing, installer safety, and the complete existing FAR behavior set.

The benchmark stores raw samples and derived metrics in `local://far-ledger-benchmark-results.json`. The retention decisions are in `local://far-ledger-optimization-decision.md`. These artifacts are measurement records, not product ledger evidence.

## Reproduction

```bash
npm test
npm run check
node scripts/benchmark-ledger.mjs --records 100 --concurrency 1 --samples 5
```

The release builder additionally uses Python 3's standard library:

```bash
python3 scripts/build-release.py /tmp/far-release-output
node scripts/validate-release.mjs /tmp/far-release-output/omp-freeze-audit-remediate-2.2.0-install.mjs
```

These are package-maintainer automated checks, not a mandatory end-user testing gate. Live host prerequisites remain documented in [Compatibility](COMPATIBILITY.md).
