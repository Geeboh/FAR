# Architecture

The parent OMP model owns workflow execution. FAR supplies registration, local state, scheduling, command execution, and gates.

```text
manifest + skill + agents -> native goal coordinator
                                  |
                           FAR local tools -> .far/state.json
                                  |
                         scheduler -> native workers
                                  |
                     runner -> hashed command evidence
                                  |
                       gates -> completion or blockers
```

| Component | Responsibility |
| --- | --- |
| `src/index.js` | OMP registration, commands, tools, hooks. |
| `src/engine.mjs` | State transactions, findings, tasks, checks, reports. |
| `src/io.mjs` | Git scope, hashes, locks, atomic writes, redaction. |
| `src/scheduler.mjs` | Dependencies, leases, conflicts, escalation. |
| `src/runner.mjs` | Processes, deadlines, cancellation, output caps, evidence. |
| `src/gates.mjs` | Mode criteria, freshness, release qualification. |
| `src/workflow.mjs` | Command parsing and active context. |

Sources: `docs/ARCHITECTURE.md`, `src/engine.mjs`, `src/io.mjs`, `src/scheduler.mjs`, `src/runner.mjs`.
