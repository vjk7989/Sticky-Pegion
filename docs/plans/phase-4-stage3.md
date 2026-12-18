# Phase 4 Stage 3: rename the Go module path (plan, 2026-12-18)

Source: `phase-4-independence.md` Stage 3, overridden by §10.6, §11 and ADR-058. Written by lean-planner and re-checked at bee579d7.

## Facts
- **Old path:** `github.com/mattermost/mattermost/server/v8` (`server/go.mod:1`). **New path:** `github.com/stickypigeon/sticky-pigeon/server`.
  - `/v8` is dropped because nothing fetches the main module. No other `go.mod` or `go.sum` names it, and workbench and `tools/sharedchannel-test` import only `server/public`.
  - `server/path.go` is `package server`, so callers keep the package name.
- **Scope:** 1,206 tracked files:
  - 1,182 `.go`
  - 9 `.mockery.yaml`
  - 2 layer-generator `.tmpl`
  - `go.mod`, `apperror_baseline.txt`, `server/Makefile` (52, 152-153, 415)
  - `server-test-template.yml:207-211`
  - `shard-split.js`, its test and its testdata
  - `.cursor/scripts/super-env.sh:214`
  - `server/build/check_no_enterprise.sh:27,53,57`
  - `verify/edits/s1-no-enterprise.json`
- **Out of scope:** `docs/**` (historical or upstream text) and URLs.
- **Build-info ldflags are safe.** They use `server/public/model.Build*`. `MMCTL_LDFLAGS` uses `MMCTL_PKG` (Makefile:52), which the script rewrites.
- **Silent-break spots:**
  - `Makefile:152-153` has a bare `server/v8/cmd/mmctl` grep. If missed, the mmctl test split comes out empty.
  - `check_no_enterprise.sh:53,57` uses the same bare form.
  - `verify/s1_no_enterprise.check.mjs:11` has an escaped regex. If missed, it passes on every run without checking anything.
- **Strings that depend on the path:**
  - `healthcheck/link_sweep_rebrand_test.go:131` and `healthcheck/imports_test.go:20`
  - govet `util.go:14` (`ServerModulePath`), `appErrorReturn.go:45` and `rawSql_test.go:15`
  - mmctl mock headers
- **govet testdata:** `rawSql/testdata/src/github.com/mattermost/mattermost/server/v8/...` moves to `.../src/github.com/stickypigeon/sticky-pigeon/server/...`. The analysistest tool runs in GOPATH mode, so a package's path is its directory. The `server/public/model` testdata stays where it is.
- **gofmt:** imports re-sort inside their groups, so run `gofmt -w` on the changed `.go` files.
- **`GOWORK=off`:** `server/go.mod` has no `replace` for `server/public`, and every build goes through `go.work`. P4.3.0 probes this.
- **fork-verify** runs on a push to a `ci/**` branch. It runs `go test` over config, web, app, api4, telemetry and public/model against a master baseline. It does not run build, vet, mmctl or govet, so those run locally.

## Sub-tasks
| ID | Task / files | AC | Verify (failing form) | Size | Deps | Dev |
|---|---|---|---|---|---|---|
| P4.3.0 | Probe `GOWORK=off` at baseline (no edits) | Result in hand-off | `cd server && GOWORK=off go list ./... >/dev/null; echo $?` | S | — | Haiku |
| P4.3.1 | `branding/rename_module.py` + `branding/tests/test_rename_module.py` | Rules R1-R4; exactly one of `--apply`/`--check`; `--root`; idempotent; byte-exact (CRLF, BOM); filesystem walk, no git; `--check` exits 1 and writes nothing | `python -m unittest branding.tests.test_rename_module -v` | M | — | Dev 1 |
| P4.3.2 | Run `--apply` (~1,206 files + 1 dir move), then `gofmt -w` the changed `.go`. One commit (ADR-089) | `--check` 0; residual grep empty; `gofmt -l` empty; Checks 1-5 green; fork-verify failures ⊆ baseline | see Checks | L | 4.3.1 | Dev 1 |
| P4.3.4 | `verify/s1_no_enterprise.check.mjs` regex and message use the new path (the edits json is handled by the script); `verify/*.tsv` and `verify/red/` untouched | Check green on the renamed tree; mutation turns it red | `node verify/s1_no_enterprise.check.mjs && ! grep -q 'mattermost.*server.*v8' verify/s1_no_enterprise.check.mjs` | S | 4.3.2 | Dev 2 |
| P4.3.3 | `server/AGENTS.md` §Modules, `docs/codebase-map/server.md` | Name the new path | `grep -q 'stickypigeon/sticky-pigeon/server' server/AGENTS.md docs/codebase-map/server.md` | S | 4.3.2 | orchestrator |
| P4.3.R | Local checks, then fork-verify on `ci/p4-stage3`, then master (Tools CI green) | All green or ⊆ baseline | `gh run list -w fork-verify.yml -b ci/p4-stage3 -L1 --json conclusion -q '.[0].conclusion'` = success | — | 4.3.2-4.3.4 | Haiku |
| P4.3.V100 | 100x invariant `s3-module-path`: no old path in scope; govet `ServerModulePath` = go.mod; mmctl split non-empty | all hold | 100x skill | — | R | 1 agent |

**Freeze:** no Go branch is opened from the start of 4.3.2 until master is green. Any other branch can be rebased by re-running `--apply`, which is idempotent.

## Rename script rules
- **Roots walked:** `server/` (pruning `server/public`, `node_modules`, `bin`, `dist`, `data`, `.git`), `tools/mattermost-govet/`, `.github/workflows/`, `.cursor/scripts/`, `verify/edits/`. Nothing else.
- **Byte handling:** files are read as bytes. Files with a NUL byte or invalid UTF-8 are skipped. A file is written only when it changes, and only the matched substring is replaced.
- **R1:** `(?<![\w.:/-])(?<!://)github\.com/mattermost/mattermost/server/v8(?![\w.-])` becomes `github.com/stickypigeon/sticky-pigeon/server`.
- **R2:** after R1, a bare `(?<![\w./-])server/v8(?=/)` becomes `sticky-pigeon/server`.
- **R3:** the `*/testdata/src/github.com/mattermost/mattermost/server/v8` directory moves to `.../src/github.com/stickypigeon/sticky-pigeon/server`, and emptied parents are pruned up to `src`. If the target exists, exit 2.
- **R4:** `--check` also fails while an R3 directory is left over.
- **Never touch:** `.../server/public...`, `mattermost/mattermost/{tools,api,docs}`, `mattermost-server/server/v8`, `mattermost-plugin-*`, any `http(s)://` URL, `server/v80`, `server/v8x`.
- **Exit codes:** 0 when clean or applied, 1 when `--check` finds pending changes, 2 on a move conflict. Output uses forward-slash paths plus a count.

## Edge cases (test writer; temp dirs, no git)
- **Bytes:** CRLF, LF, mixed and BOM files stay byte-exact outside the match.
- **Idempotence:** a second `--apply` changes nothing. `--check` with changes pending leaves bytes and mtime unchanged.
- **Left alone:** files under `server/public`, `server/public/model` imports, URLs, `mattermost-server`, `mattermost-plugin-*`, `v80`, `v8x`, and `docs/`, `NOTICE.txt` and `node_modules/`.
- **Rewritten:** the root import, the `module` line, the trailing-space form, `.(*App)` lines, and the bare Makefile grep.
- **Testdata move:** byte-identical, old parents pruned, siblings kept, re-run is a no-op, conflict exits 2.
- **Skipped without a crash:** binary and non-UTF-8 files.
- **Arguments:** a backslash `--root` works. No flag, or both flags, is an argparse error.

## Checks (one heavy job at a time)
1. **Light:**
   - the unittest;
   - `rename_module.py --check`;
   - the residual grep: `git grep -n 'mattermost/mattermost/server/v8' -- . ':!docs' ':!server/public' ':!*.md' ':!verify/*.tsv' ':!verify/red' | grep -v '://'` must be empty;
   - `gofmt -l` on the changed files;
   - `node --test server/scripts/shard-split.test.js`;
   - `node verify/s1_no_enterprise.check.mjs`.
2. **Medium:** `cd tools/mattermost-govet && go test ./...`
3. **Heavy:** `cd server && GOFLAGS=-p=2 go build ./...`
4. **Heavy:** `cd server && GOFLAGS=-p=2 make vet`
5. **Medium:**
   - `cd server && make store-layers && git diff --exit-code -- channels/store`
   - `go test ./platform/shared/healthcheck/...`
   - `test "$(go list ./... | grep -c 'sticky-pigeon/server/cmd/mmctl')" -gt 0`
6. **Remote:** fork-verify on `ci/p4-stage3`, then master (Tools CI). yamllint `server-test-template.yml` locally.

## Risks and rollback
- **Empty mmctl split:** R2 handles it, check 5 proves it, and V100 guards it.
- **Invariants that check nothing:** 4.3.4 and V100.
- **Merge conflicts:** hold the freeze, then re-run `--apply`.
- **Low RAM:** `-p=2`, and heavy steps never run together.
- **Rollback:** before the push, reset the branch. After the merge, `git revert` the single 4.3.2 commit. No data or schema impact.

## Decisions
- Q1 (default): don't add the `server/public` `replace` from ADR-058. `go.work` covers every build, and a replace without `go mod tidy` risks changing resolved versions. Revisit if P4.3.0 shows `GOWORK=off` works today.
- ADR-095: new module path, `/v8` dropped, no replace (amends ADR-058).
- ADR-096: scripted bulk edits are exempt from the 5-file limit when the script has its own tests and `--check` (extends ADR-089).
- ADR-097: what stays named `server/v8`: docs, URLs and verify records, all allowlisted.
