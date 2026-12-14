# todo

## Phase 0: setup
- Index codebase in code graph (project `G-saas-run-mattermost`) [x]
- Write codebase map `docs/codebase-map/` (README, server, webapp, tooling) [x]
- Write deterministic work rules in `CLAUDE.md` [x]
- Create todo / ADR / hand-off docs [x]
- Wipe git history, init fresh repo, single initial commit [x]
- Create public GitHub repo `vjk7989/Sticky-Pegion` and push `master` [x]

## Phase 1: surface rebrand to "Sticky Pigeon"
- Record brand/theme/links/i18n decisions (ADR-004..007) [x]
- Copy logo source art into `branding/source/` [x]
- Install toolchain: Go 1.27.5, make 4.4.1, Node 24.11.1 + npm 11.6.2 (nvm path) [x]
- Containers: Podman 6.2.1 machine instead of Docker Desktop (Kiri distro present but stopped) [x]
- T0 webapp `npm ci` (deps + postinstall green on Windows) [x]
  - T0.1 Fix Windows path bug in `platform/shared/build/parcel-namer-shared.ts` [x]
  - T0.2 Edge-case tests for the namer: 23 cases, mutation-checked [x]
  - T0.3 Run tests + full postinstall (test runner): green [x]
- Plan Phase 1 tasks/sub-tasks (lean-planner) [.] planner running
