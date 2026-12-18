#!/bin/sh
# Edge-case tests for build/check_server_ci.sh (P4.4.2e) plus the Stage 4
# guards (P4.4.2f) and buildenv-tag.sh. Run from server/:
#   sh build/check_server_ci_test.sh
# Each guard case copies .github/workflows, .github/actions and server/build
# to a scratch tree, plants one change, runs the guard from the scratch
# server/ dir and checks the result. Never touches the real tree.
# Needs a python with pyyaml (set PYTHON to choose one). Exits 1 on any FAIL.

set -u

if [ ! -f Makefile ] || [ ! -f build/check_server_ci.sh ]; then
	echo "run from server/ (Makefile and build/check_server_ci.sh not found in $(pwd))" >&2
	exit 2
fi

SRV=$(pwd)
REPO=$(cd .. && pwd)
base=$(mktemp -d "${TMPDIR:-/tmp}/check_server_ci_test.XXXXXX") || exit 2
trap 'rm -rf "$base"' EXIT INT TERM

total=0
passed=0
n=0
d=""

pass() {
	total=$((total + 1))
	passed=$((passed + 1))
	echo "PASS $1"
}

failc() {
	total=$((total + 1))
	echo "FAIL $1" >&2
	shift
	[ $# -gt 0 ] && echo "  $*" >&2
}

# fresh: new scratch tree in $d.
fresh() {
	n=$((n + 1))
	d="$base/c$n"
	mkdir -p "$d/.github" "$d/server"
	cp -R "$REPO/.github/workflows" "$REPO/.github/actions" "$d/.github/"
	cp -R "$SRV/build" "$d/server/"
	: >"$d/server/Makefile"
}

# endnl FILE: make sure FILE ends with a newline before appending.
endnl() {
	if [ -s "$1" ] && [ -n "$(tail -c 1 "$1")" ]; then
		echo >>"$1"
	fi
}

# guard [VAR=value ...]: run the guard from $d/server; sets rc, output in $d/out.
guard() {
	(cd "$d/server" && env "$@" sh build/check_server_ci.sh) >"$d/out" 2>&1
	rc=$?
}

# expect NAME red|green|exit2 [SUBSTRING]: check rc (and output) of the last guard run.
expect() {
	name=$1
	want=$2
	sub=${3:-}
	case $want in
	green) [ "$rc" -eq 0 ] && ok=1 || ok=0 ;;
	red) [ "$rc" -eq 1 ] && ok=1 || ok=0 ;;
	exit2) [ "$rc" -eq 2 ] && ok=1 || ok=0 ;;
	esac
	if [ "$ok" -eq 1 ] && [ -n "$sub" ] && ! grep -q -F -- "$sub" "$d/out"; then
		ok=0
	fi
	if [ "$ok" -eq 1 ]; then
		pass "$name"
	else
		failc "$name" "want $want${sub:+ with \"$sub\"}, got exit $rc: $(grep -E 'FAIL|run from' "$d/out" | head -3 | tr '\n' ' ')"
	fi
}

# insert_after FILE EXACT_LINE TEXT: insert TEXT (may hold \n) after the first EXACT_LINE.
insert_after() {
	awk -v pat="$2" -v txt="$3" '{ print } !done && $0 == pat { print txt; done = 1 }' "$1" >"$1.new" &&
		mv "$1.new" "$1"
}

WFD=.github/workflows
ACTD=.github/actions
COVERED="$WFD/server-ci.yml $WFD/server-test-template.yml $WFD/server-test-merge-template.yml
$WFD/mmctl-test-template.yml $WFD/server-ci-report.yml $WFD/server-ci-cache-warm.yml
$WFD/server-ci-nightly-race.yml $WFD/server-ci-weekly.yml $WFD/i18n-ci-pr.yml $WFD/i18n-ci-template.yml
$ACTD/setup-buildenv/action.yml $ACTD/load-buildenv/action.yml $ACTD/run-in-buildenv/action.yml
$ACTD/restore-go-cache/action.yml"

# --- Baseline -------------------------------------------------------------
fresh
guard
expect "baseline: unmodified copy is green" green "check_server_ci: OK"

(sh build/check_server_ci.sh) >"$base/real.out" 2>&1
rc=$?
d=$base
cp "$base/real.out" "$base/out"
expect "baseline: real tree is green" green "check_server_ci: OK"

# --- Denylist: one plant per pattern, rotated over every covered file -----
i=0
for s in 'uses: mattermost/actions/x@v1' 'uses:mattermost/x@v1' 'mattermostdevelopment/foo' \
	'mattermost/mattermost-build-server:tag' 'https://releases.mattermost.com/x' \
	'secrets.DOCKERHUB_USERNAME' 'secrets.CODECOV_TOKEN' 'secrets.MM_E2E_ZEPHYR_API_KEY' \
	'secrets.WEBHOOK_URL' 'secrets.PR_BUILDS_BUCKET' 'secrets.WIZ_CLIENT_ID' \
	'secrets.MM_SERVER_SENTRY_DSN' 'CHAINCTL_IDENTITY' 'setup-chainctl' 'cgr.dev/mattermost/go' \
	'docker/login-action@v3' 'ubuntu-latest-8-cores' "repository_owner == 'mattermost'"; do
	i=$((i + 1))
	f=$(echo $COVERED | tr ' ' '\n' | sed -n "$(((i - 1) % 14 + 1))p")
	fresh
	endnl "$d/$f"
	printf 'x-plant: "%s"\n' "$s" >>"$d/$f"
	guard
	expect "denylist: '$s' in $f" red "a covered file matches"
done

fresh
f="$d/$WFD/server-ci.yml"
awk '{ printf "%s\r\n", $0 }' "$f" >"$f.new" && mv "$f.new" "$f"
guard
expect "denylist: CRLF file with no plant stays green" green

fresh
f="$d/$WFD/server-ci.yml"
awk '{ printf "%s\r\n", $0 }' "$f" >"$f.new" && mv "$f.new" "$f"
printf 'x-plant: "mattermostdevelopment"\r\n' >>"$f"
guard
expect "denylist: plant on a CRLF line" red "a covered file matches"

fresh
endnl "$d/$ACTD/run-in-buildenv/action.yml"
echo '# uses: mattermost/actions/x@v1' >>"$d/$ACTD/run-in-buildenv/action.yml"
guard
expect "denylist: plant inside a YAML comment" red "a covered file matches"

fresh
insert_after "$d/$WFD/server-ci.yml" "      shard-total: 4" "      # runs-on: ubuntu-latest-8-cores"
guard
expect "denylist: indented comment inside a job" red "a covered file matches"

# --- Contract violations --------------------------------------------------
fresh
insert_after "$d/$WFD/server-ci.yml" "      shard-total: 4" '    secrets:\n      CODECOV_TOKEN: x'
guard
expect "contract: server-ci passes undeclared secret CODECOV_TOKEN" red "passes undeclared secrets ['CODECOV_TOKEN']"

fresh
insert_after "$d/$WFD/server-ci.yml" "      shard-total: 4" "      bogus-input: x"
guard
expect "contract: server-ci passes undeclared with: key" red "passes undeclared with ['bogus-input']"

fresh
insert_after "$d/$WFD/i18n-ci-pr.yml" "    uses: ./.github/workflows/i18n-ci-template.yml" '    with:\n      foo: x'
guard
expect "contract: with: key passed to a bare workflow_call: callee" red "passes undeclared with ['foo']"

fresh
if grep -q -E '^  workflow_call: *$' "$d/$WFD/i18n-ci-template.yml" &&
	! grep -q -E '^    (with|secrets):' "$d/$WFD/i18n-ci-pr.yml"; then
	guard
	expect "contract: bare workflow_call: (null) callee, caller passes nothing, green" green
else
	failc "contract: bare workflow_call: (null) callee, caller passes nothing, green" \
		"fixture changed: i18n-ci-template no longer has a bare workflow_call: or i18n-ci-pr passes something"
fi

# --- Missing or re-added files --------------------------------------------
fresh
rm "$d/$WFD/server-test-merge-template.yml"
guard
expect "files: covered workflow deleted" red "server-test-merge-template.yml is missing"

fresh
rm -r "$d/$ACTD/restore-go-cache"
guard
expect "files: covered action deleted" red "restore-go-cache/action.yml is missing"

fresh
: >"$d/$WFD/server-ci-cache-warm.yml"
guard
expect "files: empty covered workflow" red "server-ci-cache-warm.yml: empty"

fresh
: >"$d/$ACTD/setup-buildenv/action.yml"
guard
expect "files: empty covered action" red "empty"

for p in sentry.yaml server-ci-artifacts.yml build-server-image.yml; do
	fresh
	printf 'name: x\non: push\njobs: {}\n' >"$d/$WFD/$p"
	guard
	expect "files: $WFD/$p re-added" red "$p still exists"
done

fresh
mkdir -p "$d/$ACTD/save-junit-report-tms"
printf 'name: x\nruns:\n  using: composite\n  steps: []\n' >"$d/$ACTD/save-junit-report-tms/action.yml"
guard
expect "files: $ACTD/save-junit-report-tms/ re-added" red "save-junit-report-tms still exists"

fresh
mkdir -p "$d/$ACTD/save-junit-report-tms"
guard
expect "files: empty $ACTD/save-junit-report-tms/ dir re-added" red "save-junit-report-tms still exists"

# --- Image and Dockerfile -------------------------------------------------
fresh
sed 's#localhost/sp-build-server#localhost/other-build#g' "$d/$ACTD/load-buildenv/action.yml" >"$d/x" &&
	mv "$d/x" "$d/$ACTD/load-buildenv/action.yml"
guard
expect "image: load-buildenv image renamed (localhost/other-build)" red "load-buildenv does not use localhost/sp-build-server"

fresh
sed 's#localhost/sp-build-server#localhost/sp-build-server-x#g' "$d/$ACTD/load-buildenv/action.yml" >"$d/x" &&
	mv "$d/x" "$d/$ACTD/load-buildenv/action.yml"
guard
expect "image: load-buildenv image renamed with a suffix (sp-build-server-x) differs from setup-buildenv" red

fresh
sed 's#^FROM golang:.*#FROM cgr.dev/x/y#' "$d/server/build/Dockerfile.buildenv" >"$d/x" &&
	mv "$d/x" "$d/server/build/Dockerfile.buildenv"
guard
expect "dockerfile: FROM golang replaced by FROM cgr.dev/x/y" red "does not start FROM golang:"

fresh
{ echo 'FROM cgr.dev/x/y AS base'; cat "$d/server/build/Dockerfile.buildenv"; } >"$d/x" &&
	mv "$d/x" "$d/server/build/Dockerfile.buildenv"
guard
expect "dockerfile: FROM cgr.dev/x/y added before FROM golang" red "does not start FROM golang:"

fresh
rm "$d/server/build/Dockerfile.buildenv"
guard
expect "dockerfile: Dockerfile.buildenv deleted" red "does not start FROM golang:"

fresh
grep -v 'docker build' "$d/$ACTD/load-buildenv/action.yml" >"$d/x" &&
	mv "$d/x" "$d/$ACTD/load-buildenv/action.yml"
guard
expect "image: load-buildenv docker build line removed" red "load-buildenv does not docker build"

fresh
sed 's#server/build/Dockerfile\.buildenv#server/build/Dockerfile.other#' "$d/$ACTD/load-buildenv/action.yml" >"$d/x" &&
	mv "$d/x" "$d/$ACTD/load-buildenv/action.yml"
guard
expect "image: load-buildenv docker build from another Dockerfile" red "load-buildenv does not docker build"

# --- Environment ----------------------------------------------------------
fresh
(cd "$d" && sh server/build/check_server_ci.sh) >"$d/out" 2>&1
rc=$?
expect "env: run from the scratch repo root exits 2" exit2 "run from server/"

# A python without pyyaml: a venv without pip, or a fake that fails import yaml.
nopy="$base/nopy"
mkdir -p "$nopy/bin"
realpy=""
for cand in "${PYTHON:-}" python3 python; do
	[ -n "$cand" ] || continue
	if "$cand" -c 'import yaml' >/dev/null 2>&1; then
		realpy=$cand
		break
	fi
done
fakepy=""
if [ -n "$realpy" ] && "$realpy" -m venv --without-pip "$nopy/venv" >/dev/null 2>&1; then
	for c in "$nopy/venv/Scripts/python.exe" "$nopy/venv/bin/python"; do
		if [ -x "$c" ] && ! "$c" -c 'import yaml' >/dev/null 2>&1; then
			fakepy=$c
			break
		fi
	done
fi
if [ -z "$fakepy" ]; then
	printf '#!/bin/sh\n# stand-in python with no pyyaml\nexit 1\n' >"$nopy/bin/fakepython"
	chmod +x "$nopy/bin/fakepython"
	fakepy="$nopy/bin/fakepython"
fi
printf '#!/bin/sh\nexec "%s" "$@"\n' "$fakepy" >"$nopy/bin/python"
cp "$nopy/bin/python" "$nopy/bin/python3"
chmod +x "$nopy/bin/python" "$nopy/bin/python3"

fresh
guard PYTHON="$fakepy"
expect "env: PYTHON without pyyaml gives red" red "no python with pyyaml"

fresh
guard PYTHON="$fakepy" PATH="$nopy/bin:$PATH"
expect "env: PYTHON and PATH pythons without pyyaml give red" red "no python with pyyaml"

fresh
guard PYTHON= PATH="$nopy/bin:$PATH"
expect "env: PYTHON unset, PATH pythons without pyyaml give red" red "no python with pyyaml"

# --- Guards 2f on the real tree -------------------------------------------
if sh build/check_dockerfile.sh >"$base/df.out" 2>&1; then
	pass "2f: check_dockerfile.sh green on the real tree"
else
	failc "2f: check_dockerfile.sh green on the real tree" "$(grep FAIL "$base/df.out" | head -3 | tr '\n' ' ')"
fi

if sh build/check_package_names.sh >"$base/pn.out" 2>&1; then
	pass "2f: check_package_names.sh green on the real tree"
else
	failc "2f: check_package_names.sh green on the real tree" "$(grep FAIL "$base/pn.out" | head -3 | tr '\n' ' ')"
fi

# --- Tag script -----------------------------------------------------------
tag=$(cd "$REPO" && bash server/build/buildenv-tag.sh 2>&1)
if [ "$tag" = "go1.27.4-node24.11.1" ]; then
	pass "tag: buildenv-tag.sh prints go1.27.4-node24.11.1"
else
	failc "tag: buildenv-tag.sh prints go1.27.4-node24.11.1" "got: $tag"
fi

echo "check_server_ci_test: $passed/$total"
[ "$passed" -eq "$total" ] || exit 1
