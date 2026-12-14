# CLAUDE.md

@AGENTS.md

## Start here: codebase map (read before exploring)

Read `docs/codebase-map/README.md` first. It links to the per-area maps
(`server.md`, `webapp.md`, `tooling.md`). Use the code graph
(codebase-memory-mcp, project `G-saas-run-mattermost`) for symbols and call
chains before reading whole files. Keep the map current: a change that moves,
adds or removes a layer, directory or recipe step updates the matching map file
in the same commit.

## Work rules (deterministic; every build/change/fix task)

1. **YAGNI.** Build only what the task's acceptance criteria require. No
   speculative options, abstractions, config flags, helpers "for later", or
   refactors outside the task. Smallest diff that passes.
2. **Opus orchestrates.** The main session (Opus) writes a detailed plan, splits
   it into tasks and sub-tasks (each ≤5 files, one acceptance-criteria set, one
   exact verify command), and gives each worker a complete brief.
3. **Sonnet develops.** Code changes go to `lean-developer` (Sonnet) agents,
   several in parallel when sub-tasks are independent. Exploration goes to
   `lean-explorer` (Sonnet).
4. **Separate Opus writes the tests.** `lean-test-writer` (Opus) writes test
   cases with edge cases for every task and sub-task, from the diff and the
   acceptance criteria only.
5. **Haiku runs the tests.** `lean-test-runner` (Haiku) runs them and returns a
   summarized report to Opus.
6. **Fix before moving on.** On any failure, Opus writes a fix plan, the Sonnet
   developer who wrote the code applies it, Haiku re-runs. No new task or
   sub-task starts until it is green. Two failed fix rounds on one problem: ask
   the user.
7. **Docs Opus keeps current** (repo root):
   - `todo.md`: every task/sub-task, marker at the end of the line:
     `[ ]` pending · `[.]` ongoing (with a short note) · `[x]` done.
   - `architecture-record-document.md`: append-only ADRs.
   - `hand-off.md`: state, in flight, next step, gotchas, commands. Rewritten
     at each phase end, session end and before context runs out.
   At session start read `hand-off.md` → `todo.md` → ADRs before anything else.

## Repository

- Remote: `https://github.com/vjk7989/Sticky-Pegion` (public), branch `master`.
- History starts at a single fresh initial commit; there is no upstream remote.
