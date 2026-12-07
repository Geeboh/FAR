# Overview

OMP Freeze Audit Remediate is an Oh My Pi extension for repository audits, remediation, verification, and release qualification. It provides a discoverable skill, specialist agents, schema-described tools, a slash command, a persistent local ledger, a scheduler, and a command/evidence runner.

`package.json` declares the extension entry point, standalone binary, runtime engines, and local scripts. Runtime responsibilities are split across registration, state, scheduling, execution, gates, policy, migrations, and workflow parsing.

The repository does not prove live behavior in every OMP host, provider, Bun version, operating system, or production deployment.

Sources: `package.json`, `src/index.js`, `src/engine.mjs`, `src/scheduler.mjs`, `src/runner.mjs`, `src/gates.mjs`, `README.md`.
