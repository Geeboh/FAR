# Contributing

Inspect the owning module, callers, and tests before changing behavior. Keep shared state changes inside the engine and I/O boundaries. Update user and release material when commands or behavior change. Run the narrowest declared checks that cover the change.

The package uses ESM, `.mjs` runtime modules, Node's test runner, and Python release helpers. Schedulers use path and resource ownership. Workers return evidence or patches for coordinator integration.

Do not edit shared state concurrently outside the transaction and lock path. Keep secrets out of examples, logs, and evidence records.

Sources: `docs/PARALLEL.md`, `docs/REVIEW.md`, `docs/VALIDATION.md`, `package.json`.
