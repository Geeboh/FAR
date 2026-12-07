# Workflows

Use `/far` in OMP or `bin/far.mjs` from a terminal.

```bash
node "$HOME/.local/share/omp-freeze-audit-remediate-2.2.1/bin/far.mjs" \
  launch full --root /path/to/project --parallel 4 --models auto
```

Interactive commands include `/far audit`, `/far plan`, `/far remediate`, `/far verify`, and `/far full`. Controls include `/far help`, `/far status`, `/far doctor`, `/far report`, `/far pause`, `/far cancel`, `/far migrate`, and `/far resume`.

Audit and plan have finite audit or planning deliverables and leave release readiness not assessed. Remediation, verification, and full use declared gates. Unavailable mandatory checks remain visible.

Sources: `bin/far.mjs`, `src/workflow.mjs`, `src/actions.mjs`, `src/gates.mjs`, `docs/MODES.md`.
