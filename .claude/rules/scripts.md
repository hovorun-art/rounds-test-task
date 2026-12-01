---
paths:
  - ".claude/hooks/**"
  - "scripts/**"
---

# Hooks and scripts

Small, single-purpose pieces that are reused, never one long file that does everything.

## Split

- One job per file and per function. A function that needs "and" to be described is two functions.
  A file past about 250 lines is split by job.
- Shell is glue only: a script of about 60 lines that starts programs and waits (`scripts/one-at-a-time.sh`).
  Logic of any size is Python. No Python inside a shell string, no regular expressions or JSON in shell.
- A hook is one module in `.claude/hooks/checks/` with `check(event, project, *args)`, which returns a
  `flowlib.answer.Result` and does nothing else. It is started only through `run.py <name>`. A guard is listed
  in `FAIL_CLOSED` in `run.py`, so it answers a deny or an ask, not nothing, when its check breaks or its module
  cannot be loaded.
- The hooks need Python 3.12 and are tested on it only. `run.py` is the one file that must also start under an
  older `python3` (macOS ships 3.9): it re-launches itself under `python3.12`, or refuses like a guard that cannot
  run. Everything else may use 3.12 syntax.

## Reuse

- Look in `.claude/hooks/flowlib/` before writing anything: `git` (questions to git), `shell` (reading a Bash
  command), `change` (the files of an OpenSpec change), `agents` (subagent worktrees and branches), `finished`
  (when the main branch takes a branch in), `conf` (flow.conf), `files`, `answer`. The same logic is never written
  twice: when two hooks need it, it moves into `flowlib` and both use it.
- A new shared piece gets a name for what it knows (`agents.py`, not `utils.py`), and is imported by name.

## Refusals

- A refusal says what to do instead: the exact command, step or skill, and, for a chained command, which part is
  the problem and that the rest runs as a call of its own. "Not allowed" alone is not a refusal.

## Tests

- Every module has tests in `.claude/hooks/tests/`, written first. They call `check()` in the process (never a
  subprocess per case) with a temporary project from `tests/support.py`; only `test_run.py` starts the real entry
  point. A new refusal gets a test that also checks its hint.
- One test file per area, so the files run in parallel: `npm run test:hooks`. A slow file is split.
- A change to a hook changes its docstring (which says what it decides) and its tests in the same commit.
