# Setup

Requires an existing OMP installation, Node.js 22 or newer, Bun 1.4.5 or newer, and Git. Provider configuration is needed for model calls.

From the directory containing the distributed installer:

```bash
node ./omp-freeze-audit-remediate-2.2.0-install.mjs \
  "$HOME/.local/share/omp-freeze-audit-remediate-2.2.0"

ome plugin link "$HOME/.local/share/omp-freeze-audit-remediate-2.2.0"
```

Start a new OMP session after linking. The installer verifies embedded files and refuses an existing destination.

The package declares local checks:

```bash
npm test
npm run check
```

This documentation run did not install dependencies, start OMP, deploy, or publish a release.

Sources: `package.json`, `scripts/installer-template.mjs`, `bin/far.mjs`, `docs/COMPATIBILITY.md`.
