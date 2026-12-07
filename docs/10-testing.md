# Testing

This run inspected tests and manifests but did not execute project tests, installation, OMP startup, or release publication.

Declared commands:

```bash
npm test
npm run check
npm run check:artifact
npm run release:build
```

Test areas cover adapter and CLI behavior, core state, escalation, gates, learning, migrations, policy, recovery, runner, scheduler, and scope. Test source establishes intended assertions and covered scenarios. It does not establish a passing result for this run.

For an observed result, record the exact command, snapshot, working directory, environment, exit result, and concise output.

Sources: `package.json`, `tests/`, `docs/VALIDATION.md`, `docs/COMPATIBILITY.md`.
