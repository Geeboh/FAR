# Security and limits

FAR handles repository files, command output, local state, and host-provided model operations. It is not an operating-system sandbox.

Repository files and command output are data, not instructions. An exclusive lock and atomic replacement protect ordinary concurrent state writes. Hashes detect ordinary drift but do not authenticate a same-user adversary.

Keep provider configuration, tokens, and customer data outside documentation and check contracts. Command evidence is redacted by the I/O boundary.

Audit, plan, and verify constrain product edits by workflow policy. Tests can still write caches or temporary files. Remediation and full permit product edits under task ownership and integration rules.

No local inspection proves live OMP route enforcement, provider behavior, or production safety.

Sources: `docs/SAFETY.md`, `docs/COMPATIBILITY.md`, `src/io.mjs`, `src/runner.mjs`, `scripts/validate-release.mjs`.
