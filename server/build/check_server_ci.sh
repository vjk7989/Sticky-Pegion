#!/bin/sh
# Checks P4.4.2: the Server CI workflows and build-env actions are self-contained
# (no upstream registry, secrets, or runners). Run from server/:
#   sh build/check_server_ci.sh
# Needs a python with pyyaml (set PYTHON to choose one). All checks still run
# after a failure; exits 1 if any failed.

set -u

fail=0

bad() {
	echo "FAIL: $*" >&2
	fail=1
}

ok() {
	echo "ok: $*"
}

if [ ! -f Makefile ] || [ ! -d build ]; then
	echo "run from server/ (Makefile and build/ not found in $(pwd))" >&2
	exit 2
fi

WF=../.github/workflows
ACT=../.github/actions

C=""
for f in server-ci server-test-template server-test-merge-template \
	mmctl-test-template server-ci-report server-ci-cache-warm \
	server-ci-nightly-race server-ci-weekly i18n-ci-pr i18n-ci-template; do
	C="$C $WF/$f.yml"
done
for a in setup-buildenv load-buildenv run-in-buildenv restore-go-cache; do
	C="$C $ACT/$a/action.yml"
done

# 1. Every covered file exists.
present=""
for f in $C; do
	if [ -f "$f" ]; then
		present="$present $f"
	else
		bad "$f is missing"
	fi
done
[ -n "$present" ] && [ "$present" = "$C" ] && ok "all covered files exist"

# 2. Removed files stay removed.
gone=1
for p in $WF/server-ci-artifacts.yml $WF/sentry.yaml $WF/build-server-image.yml \
	$ACT/save-junit-report-tms; do
	if [ -e "$p" ]; then
		bad "$p still exists"
		gone=0
	fi
done
[ "$gone" -eq 1 ] && ok "removed workflows and actions are absent"

# 3. Denylist over the covered files.
deny=0
for pat in 'uses: *mattermost/' 'mattermostdevelopment' \
	'mattermost/mattermost-build-server' 'mattermost\.com' \
	'secrets\.(DOCKERHUB_|CODECOV_TOKEN|MM_E2E_ZEPHYR|WEBHOOK_|PR_BUILDS_|WIZ_|MM_SERVER_SENTRY_)' \
	'CHAINCTL|setup-chainctl|cgr\.dev/mattermost' 'docker/login-action' \
	'ubuntu-latest-8-cores' "repository_owner == 'mattermost'"; do
	if [ -n "$present" ] && grep -n -E "$pat" $present; then
		bad "a covered file matches /$pat/"
		deny=1
	fi
done
[ "$deny" -eq 0 ] && ok "no denylisted pattern in covered files"

# 4. The build-env image is local and built from Dockerfile.buildenv.
img=1
for a in setup-buildenv load-buildenv; do
	names=$(grep -o -E 'localhost/sp-build-server[A-Za-z0-9._-]*' "$ACT/$a/action.yml" 2>/dev/null | sort -u)
	if [ -z "$names" ]; then
		bad "$a does not use localhost/sp-build-server"
		img=0
	elif [ "$names" != "localhost/sp-build-server" ]; then
		bad "$a uses an image other than localhost/sp-build-server: $names"
		img=0
	fi
done
if ! grep -E 'docker build' "$ACT/load-buildenv/action.yml" 2>/dev/null | grep -q 'server/build/Dockerfile\.buildenv'; then
	bad "load-buildenv does not docker build from server/build/Dockerfile.buildenv"
	img=0
fi
[ "$img" -eq 1 ] && ok "build-env actions use localhost/sp-build-server and Dockerfile.buildenv"

# 5. The build image starts from the Docker Hub golang image.
if grep -i -E '^[[:space:]]*FROM ' build/Dockerfile.buildenv 2>/dev/null | head -n 1 | grep -q -E '^[[:space:]]*FROM golang:'; then
	ok "Dockerfile.buildenv builds FROM golang:"
else
	bad "Dockerfile.buildenv does not start FROM golang:"
fi

# 6. Every file parses, and callers only pass what the callee declares.
py=""
if [ -n "${PYTHON:-}" ]; then
	if "$PYTHON" -c 'import yaml' >/dev/null 2>&1; then
		py=$PYTHON
	else
		bad "no python with pyyaml found: $PYTHON has no pyyaml"
		py=none
	fi
else
	for cand in python3 python; do
		if "$cand" -c 'import yaml' >/dev/null 2>&1; then
			py=$cand
			break
		fi
	done
	[ -n "$py" ] || { bad "no python with pyyaml found (set PYTHON)"; py=none; }
fi
if [ "$py" = none ]; then
	:
elif [ -n "$present" ]; then
	# shellcheck disable=SC2086
	if "$py" - $present <<'PYEOF'
import os
import sys

import yaml

errs = []
docs = {}
for path in sys.argv[1:]:
    try:
        with open(path, encoding="utf-8") as f:
            doc = yaml.safe_load(f)
    except Exception as e:  # noqa: BLE001
        errs.append("%s: does not parse: %s" % (path, e))
        continue
    if not doc:
        errs.append("%s: empty" % path)
        continue
    docs[path] = doc


def declared(path, key):
    try:
        with open(path, encoding="utf-8") as f:
            doc = yaml.safe_load(f)
    except Exception:  # noqa: BLE001
        return None
    # PyYAML reads the bare key `on` as True.
    on = doc.get("on", doc.get(True)) if isinstance(doc, dict) else None
    call = on.get("workflow_call") if isinstance(on, dict) else None
    sect = call.get(key) if isinstance(call, dict) else None
    return set(sect or {})


for path, doc in docs.items():
    jobs = doc.get("jobs") if isinstance(doc, dict) else None
    if not isinstance(jobs, dict):
        continue
    for name, job in jobs.items():
        uses = job.get("uses") if isinstance(job, dict) else None
        if not isinstance(uses, str) or not uses.startswith("./.github/workflows/"):
            continue
        callee = os.path.join(os.path.dirname(path), os.path.basename(uses))
        if not os.path.isfile(callee):
            errs.append("%s: job %s calls missing %s" % (path, name, uses))
            continue
        for key, field in (("secrets", "secrets"), ("inputs", "with")):
            passed = job.get(field)
            passed = set(passed) if isinstance(passed, dict) else set()
            extra = passed - (declared(callee, key) or set())
            if extra:
                errs.append("%s: job %s passes undeclared %s %s to %s"
                            % (path, name, field, sorted(extra), uses))

for e in errs:
    print("FAIL: " + e, file=sys.stderr)
sys.exit(1 if errs else 0)
PYEOF
	then
		ok "covered files parse and callers match their callees' secrets and inputs"
	else
		bad "yaml parse or caller/callee check failed"
	fi
fi

if [ "$fail" -ne 0 ]; then
	echo "check_server_ci: FAILED" >&2
	exit 1
fi
echo "check_server_ci: OK"
