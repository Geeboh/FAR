# Coverage

The initial Documenter scan covered the repository and found 125 eligible files, four acknowledged ignored `.codegraph` files, no nested repository boundaries, and no source inspection gaps. The destination-scoped Documenter inventory then treated 53 non-document files as eligible and 62 Markdown pages as documentation. These are separate denominators and must not be added. The release branch contains 84 tracked files and 28 Markdown pages under `docs/`. The inventory includes runtime source, tests, manifests, scripts, configuration, agent definitions, examples, existing documentation, and overhaul-pack material.

Inventory, review, documentation, and evidence freshness remain separate. A discovered path is not a reviewed path. A page is not a supported claim. A current hash is not semantic proof.

The ignored CodeGraph database, shared-memory, write-ahead-log, and lock files are excluded generated state. Strict checking must report remaining unreviewed or unmapped files without lowering the denominator. Declared symbol counts are not exhaustive unless separately established by a parser or complete manual enumeration.
