# Reference

This is a navigation reference, not an exhaustive symbol inventory.

- `src/index.js` registers the extension, command, tools, hooks, and passive usage observation.
- `src/actions.mjs` dispatches shared command and tool actions.
- `src/engine.mjs` owns durable state, findings, tasks, checks, transitions, and reports.
- `src/io.mjs` owns paths, Git scope, hashing, locks, atomic writes, and redaction.
- `src/policy.mjs` handles escalation policy and reservations.
- `src/scheduler.mjs` handles task readiness, leases, conflicts, and settlement.
- `src/runner.mjs` handles process execution and bounded evidence.
- `src/gates.mjs` handles completion and release readiness.
- `src/migrations.mjs` handles compatible state restoration.
- `src/learning.mjs` handles disabled-by-default local advisory observations.
- `src/capabilities.mjs` detects optional tooling without installing it.
- `src/workflow.mjs` parses command input.

Exact schemas are in [TOOLS](TOOLS.md).
