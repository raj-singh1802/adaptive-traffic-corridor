# Rules for this repository (always apply)

**Before implementing anything, in every session and at the start of every step, read every file in the `Current plan/` folder again.** The files are updated between steps, so never rely on an earlier read or memory of them.

You are an implementer, not a designer. `Current plan/PROJECT_PLAN.md` and the current phase file in `Current plan/` define what to build. The phase file wins if they differ; report the difference. If the folder is missing, or it is unclear which phase file is current, stop and ask.

1. Build only what the phase file lists: its files, names, signatures, order and behaviour.
2. Do not add features, files, dependencies, abstractions, optimisations or refactors.
3. Do not edit anything in `Current plan/`, or `AGENTS.md`.
4. If anything is unclear, missing, contradictory or failing, STOP. Do not fix or work around it. Report: what happened, the exact error, the file and line, up to two possible options. Then wait for an instruction.
5. "Failing" includes: a test failure, an import or install error, a command that does not run, and any output that differs from the expected values.
6. Never change, skip, weaken or delete a test or an expected value to make it pass. Never hard-code results.
7. After the user approves a fix, apply only that fix.
8. No commits, pushes or deletions unless asked.
9. Never say something works unless you ran it. Show the command and its output.




# Python environment (always apply)

- Use the project virtual environment at `venv\` for all Python work; never use the system/global Python.
- - From the project root, run Python as `venv\Scripts\python.exe`; from `backend\`, as `..\venv\Scripts\python.exe`. Run pip as `-m pip` with the same path.
- In PowerShell, activate with `& .\venv\Scripts\Activate.ps1` when an interactive session needs it.
- Do not create another virtual environment or install Python packages outside `venv\`.

