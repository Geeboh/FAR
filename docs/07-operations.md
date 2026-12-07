# Operations

Use `/far status`, `/far report`, and `/far doctor` to inspect workflow state, reports, and optional capabilities.

Pause and cancel are explicit controls. Resume reopens the active ledger. Inspect leases and worker state before reopening work after a crash. A crashed or inaccessible process is not presumed dead.

The package declares `npm test`, `npm run check`, `npm run check:artifact`, and `npm run release:build`. Artifact and release commands need their declared inputs or output directories.

`.far/state.json` is authoritative. `.far/evidence` stores bounded redacted logs. `.far/reports` is derived. Atomic writes and an exclusive lock protect state transactions.

The repository does not establish production deployment, remote services, database migration, or hardware operation.

Sources: `docs/SAFETY.md`, `src/io.mjs`, `src/migrations.mjs`, `tests/recovery.test.mjs`, `tests/migration.test.mjs`, `scripts/build-release.py`, `scripts/validate-release.mjs`.
