# Troubleshooting

| Symptom | Inspect | Corrective action |
| --- | --- | --- |
| Host does not load extension | Manifest, installed files, plugin registration. | Reinstall the complete package and start a new OMP session. |
| Run will not resume | `/far status`, leases, worker or process state. | Reconcile actual state before reopening work. |
| Check is unavailable | Declared contract and capability diagnostics. | Keep it unresolved; do not convert it to a pass. |
| Release check fails | Command log and input or artifact hashes. | Fix the failure or record the blocker. |
| Documentation is stale | Documenter snapshot and source hash changes. | Re-review affected pages and claims. |

Do not delete state, reset history, or discard user changes as a generic fix.

Sources: `docs/TROUBLESHOOTING.md`, `docs/COMPATIBILITY.md`, `src/migrations.mjs`, `src/runner.mjs`, `src/gates.mjs`.
