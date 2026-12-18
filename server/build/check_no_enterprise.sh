#!/bin/sh
# Checks P4.1.10 (in-tree server/enterprise removed). Run from server/:
#   sh build/check_no_enterprise.sh
# Exits non-zero if any check fails (all checks still run).
# Needs go, make and a python with pyyaml (set PYTHON to choose one).

set -u

fail=0
out=$(mktemp 2>/dev/null || echo "${TMPDIR:-/tmp}/check_no_enterprise.$$")
trap 'rm -f "$out"' EXIT INT TERM

bad() {
	echo "FAIL: $*" >&2
	fail=1
}

ok() {
	echo "ok: $*"
}

if [ ! -f Makefile ] || [ ! -d build ] || [ ! -f go.mod ]; then
	echo "run from server/ (Makefile, build/ and go.mod not found in $(pwd))" >&2
	exit 2
fi

ENT_PKG='github.com/stickypigeon/sticky-pigeon/server/enterprise'

# --- AC1: the in-tree enterprise code and its licence are gone. ---

# 1. Directory and licence file.
if [ -e enterprise ]; then
	bad "server/enterprise still exists"
else
	ok "server/enterprise is gone"
fi
if [ -e ../LICENSE.enterprise ]; then
	bad "LICENSE.enterprise still exists"
else
	ok "LICENSE.enterprise is gone"
fi

# 2. No Go source (any build tag, tests included) imports the package.
#    Catches files that no tag set below selects, e.g. //go:build ignore.
if grep -rn --include='*.go' "\"$ENT_PKG[\"/]" . >"$out" 2>/dev/null; then
	cat "$out" >&2
	bad "a .go file still imports $ENT_PKG"
else
	ok "no .go file imports $ENT_PKG"
fi

# 3. go list over the whole module, tests included, per tag set: the
#    package graph has no sticky-pigeon/server/enterprise package and resolves.
for tags in "" "sourceavailable" "sourceavailable production" "enterprise"; do
	label="go list -deps -test -tags '$tags' ./..."
	if ! go list -deps -test -tags "$tags" ./... >"$out" 2>&1; then
		grep -n -E "sticky-pigeon/server/enterprise|cannot find|no required module|error" "$out" | head -n 20 >&2
		bad "$label failed"
		continue
	fi
	if grep -n -E "^$ENT_PKG(/|\$| )" "$out" >&2; then
		bad "$label: graph still contains $ENT_PKG"
	else
		ok "$label"
	fi
done

# --- AC2: dev builds no longer add sourceavailable; the private-repo
#     (../../enterprise) targets stay. ---

# 4. Makefile and build/*.mk never add the tag.
if grep -n -w 'sourceavailable' Makefile build/*.mk >&2; then
	bad "Makefile or build/*.mk still mentions sourceavailable"
else
	ok "no sourceavailable in Makefile or build/*.mk"
fi

# 5. Dry runs of the build targets carry no sourceavailable tag, for the
#    dev build number and a numbered one.
for bn in dev 1; do
	label="make -n build-linux BUILD_NUMBER=$bn"
	if ! make -n build-linux BUILD_NUMBER=$bn >"$out" 2>&1; then
		tail -n 20 "$out" >&2
		bad "$label failed"
		continue
	fi
	if ! grep -q -- '-tags' "$out"; then
		bad "$label: no go build -tags line found"
	elif grep -n -w 'sourceavailable' "$out" >&2; then
		bad "$label: build still tagged sourceavailable"
	else
		ok "$label has no sourceavailable"
	fi
done

# 6. The private enterprise repo wiring is still there.
if grep -q -E '^BUILD_ENTERPRISE_DIR[[:space:]]*\?=[[:space:]]*\.\./\.\./enterprise[[:space:]]*$' Makefile; then
	ok "BUILD_ENTERPRISE_DIR ?= ../../enterprise kept"
else
	bad "BUILD_ENTERPRISE_DIR ?= ../../enterprise is missing"
fi
if grep -q -E '^test-server-ee:' Makefile && grep -q -E '^EE_PACKAGES=.*\$\(BUILD_ENTERPRISE_DIR\)' Makefile; then
	ok "test-server-ee and EE_PACKAGES over BUILD_ENTERPRISE_DIR kept"
else
	bad "test-server-ee target or its EE_PACKAGES over BUILD_ENTERPRISE_DIR is missing"
fi

# 7. No recipe touches the deleted in-tree dir (server/enterprise/...);
#    paths through $(BUILD_ENTERPRISE_DIR) or ../../enterprise are fine.
if grep -n -E '(^|[[:space:]"'"'"'=(])(\./)?enterprise/' Makefile build/*.mk >&2; then
	bad "Makefile or build/*.mk still refers to the deleted in-tree enterprise/ dir"
else
	ok "no Makefile reference to the in-tree enterprise/ dir"
fi

# --- AC3: the removed ES/OpenSearch test targets are gone everywhere. ---

# 8. No target, recipe or workflow names them.
if grep -rn -E 'test-server-(elasticsearch|opensearch)|ES_PACKAGES|OS_PACKAGES' \
	Makefile build/*.mk ../.github >&2; then
	bad "test-server-elasticsearch/opensearch (or their package lists) still referenced"
else
	ok "no test-server-elasticsearch/opensearch reference"
fi

# 9. Every workflow parses; in server-ci.yml every needs: entry and every
#    needs.<job> expression names a job that exists, and each needs.<job>
#    expression is listed in that job's needs.
py=""
for cand in "${PYTHON:-}" python3 python; do
	[ -n "$cand" ] || continue
	if "$cand" -c 'import yaml' >/dev/null 2>&1; then
		py=$cand
		break
	fi
done
if [ -z "$py" ]; then
	bad "no python with pyyaml found (set PYTHON)"
else
	if "$py" - ../.github/workflows server-ci.yml >"$out" 2>&1 <<'EOF'
import os, re, sys
import yaml

wf_dir, strict = sys.argv[1], sys.argv[2]
errors = []

def strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for k, v in node.items():
            yield from strings(k)
            yield from strings(v)
    elif isinstance(node, list):
        for v in node:
            yield from strings(v)

for name in sorted(os.listdir(wf_dir)):
    if not name.endswith((".yml", ".yaml")):
        continue
    path = os.path.join(wf_dir, name)
    try:
        with open(path, encoding="utf-8") as f:
            doc = yaml.safe_load(f)
    except yaml.YAMLError as e:
        errors.append("%s: invalid YAML: %s" % (name, e))
        continue
    if name != strict:
        continue
    jobs = (doc or {}).get("jobs")
    if not isinstance(jobs, dict) or not jobs:
        errors.append("%s: no jobs" % name)
        continue
    for job, body in jobs.items():
        body = body or {}
        needs = body.get("needs", [])
        if isinstance(needs, str):
            needs = [needs]
        for n in needs:
            if n not in jobs:
                errors.append("%s: job %s needs missing job %s" % (name, job, n))
        for s in strings(body):
            for ref in re.findall(r"needs\.([A-Za-z0-9_-]+)", s):
                if ref not in jobs:
                    errors.append("%s: job %s uses needs.%s, no such job" % (name, job, ref))
                elif ref not in needs:
                    errors.append("%s: job %s uses needs.%s but does not need it" % (name, job, ref))

for e in errors:
    print(e)
sys.exit(1 if errors else 0)
EOF
	then
		ok "workflows parse; server-ci.yml needs are consistent"
	else
		cat "$out" >&2
		bad "workflow YAML or server-ci.yml needs check failed"
	fi
fi

if [ "$fail" -ne 0 ]; then
	echo "check_no_enterprise: FAILED" >&2
	exit 1
fi
echo "check_no_enterprise: OK"
