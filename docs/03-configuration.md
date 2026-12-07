# Configuration

`package.json` declares Node `>=22`, Bun `>=1.4.5`, extension entry `./src/index.js`, test command `node --test tests/*.test.mjs`, package check `node scripts/check-package.mjs`, artifact check, and release build.

The workflow surface accepts modes `audit`, `plan`, `remediate`, `verify`, and `full`, plus launcher controls for parallelism, model routing, profile, escalation, scope, and resume behavior. See [modes](MODES.md) for exact command syntax.

`configs/parallel-safe.yml` is an optional per-session host overlay. Host permissions, budgets, provider limits, and native goal state remain external inputs.

Sources: `package.json`, `configs/parallel-safe.yml`, `src/workflow.mjs`, `src/policy.mjs`, `docs/MODES.md`.
