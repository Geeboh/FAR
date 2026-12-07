# Testing

This run inspected tests and manifests but did not execute project tests, installation, OMP startup, or release publication.

Declared local checks:

```bash
npm test
npm run check
```

Build and validate release artifacts with an output directory:

```bash
npm run release:build -- /absolute/output/directory
node scripts/validate-release.mjs /absolute/output/directory/omp-freeze-audit-remediate-2.2.1-install.mjs
```

Run `npm run check:artifact` from an extracted package with a current generated `MANIFEST.sha256`. The committed source manifest is not a current development prerequisite.

Test areas cover adapter and CLI behavior, core state, escalation, gates, learning, migrations, policy, recovery, runner, scheduler, and scope. Test source establishes intended assertions and covered scenarios. It does not establish a passing result for this run.

For an observed result, record the exact command, snapshot, working directory, environment, exit result, and concise output.

Sources: `package.json`, `tests/`, `docs/VALIDATION.md`, `docs/COMPATIBILITY.md`.
