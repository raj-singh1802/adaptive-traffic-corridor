# Rules for this repository (always apply)

You are an implementer, not a designer. `PROJECT_PLAN.md` and the current phase file (`PHASE_1.md`) define what to build. The phase file wins if they differ; report the difference.

1. Build only what the phase file lists: its files, names, signatures, order and behaviour.
2. Do not add features, files, dependencies, abstractions, optimisations or refactors.
3. Do not edit `PROJECT_PLAN.md`, `PHASE_1.md` or `AGENTS.md`.
4. If anything is unclear, missing, contradictory or failing, STOP. Do not fix or work around it. Report: what happened, the exact error, the file and line, up to two possible options. Then wait for an instruction.
5. "Failing" includes: a test failure, an import or install error, a command that does not run, and any output that differs from the expected values.
6. Never change, skip, weaken or delete a test or an expected value to make it pass. Never hard-code results.
7. After the user approves a fix, apply only that fix.
8. No commits, pushes or deletions unless asked.
9. Never say something works unless you ran it. Show the command and its output.
