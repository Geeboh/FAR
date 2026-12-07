# Unknowns

| ID | Unknown | Impact | Resolution |
| --- | --- | --- | --- |
| U-ENV-001 | Whether the extension loads and executes in the target OMP, Bun, and provider environment. | Live workflow claims remain source-derived. | Run an authorized isolated OMP session and record host and command evidence. |
| U-ENV-002 | Whether launcher behavior is identical on every supported operating system. | Platform-specific setup remains bounded. | Execute in each target environment or narrow the support statement. |
| U-REL-001 | Whether current release artifacts are reproducible from this worktree. | Release readiness is not established. | Run artifact and release checks with inputs and hashes recorded. |
| U-COV-001 | Whether every symbol in the 53 eligible files has been enumerated. | Reference coverage is not exhaustive. | Use a language-appropriate parser or complete manual inventory. |
| U-RUNTIME-001 | Whether `src/runner.mjs` can execute checks and gates on the current snapshot. | Static review found references to `os`, `path`, and `fs` without corresponding imports; runtime check behavior is unresolved. | Inspect the current source, add or verify imports in an implementation task, then run focused runner and gate tests. |
| U-SCOPE-001 | Whether `since`, `includeWorkingTree`, dependency mode, and profile options enforce their documented semantics. | Static review found several options stored or displayed without distinct snapshot or gate behavior. | Trace each option to an executable effect and add focused tests or qualify the documentation. |
| U-BUDGET-001 | Whether settled usage is rejected when it exceeds reserved policy limits. | Static review found settlement paths add caller-supplied usage without a matching limit check. | Trace native and task settlement, then add a bounded overuse test or qualify the policy documentation. |

These remain open because local inspection did not establish them. The runtime findings are documentation gaps, not code changes in this run.
