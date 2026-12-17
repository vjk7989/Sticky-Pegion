#!/bin/sh
# Checks P4.1.2 (no prepackaged plugin downloads) and the Makefile half of
# P4.1.4 (no built-in Giphy key LDFLAG). Run from server/:
#   sh build/check_no_prepackaged_plugins.sh
# Exits non-zero on the first class of failure found (all checks still run).

set -u

fail=0
out=$(mktemp 2>/dev/null || echo "${TMPDIR:-/tmp}/check_no_prepackaged_plugins.$$")
trap 'rm -f "$out"' EXIT INT TERM

bad() {
	echo "FAIL: $*" >&2
	fail=1
}

if [ ! -f Makefile ] || [ ! -d build ]; then
	echo "run from server/ (Makefile and build/ not found in $(pwd))" >&2
	exit 2
fi

# 1. Sources: no plugin package list, download host, gpg step, removed
#    targets/variables, or Giphy key LDFLAG.
for pat in 'PLUGIN_PACKAGES' 'plugins\.releases\.mattermost\.com' 'PLUGIN_ARCH' \
	'fetch-prepackaged-plugins' 'package-plugins' 'prepackaged_plugins' \
	'tmpprepackaged' 'plugin-production-public-key' 'MM_GIPHY_SDK_KEY' \
	'MattermostGiphySdkKey'; do
	if grep -n -E "$pat" Makefile build/*.mk; then
		bad "source still matches /$pat/"
	fi
done
if grep -n -w 'gpg' Makefile build/*.mk; then
	bad "source still has a gpg step"
fi

# 2. The plugin signing key is gone.
if [ -e build/plugin-production-public-key.gpg ]; then
	bad "build/plugin-production-public-key.gpg still exists"
fi

# 3. Every package-* target still resolves in a dry run, with no removed
#    target, removed variable expanding empty, or download/gpg step.
targets=""
for t in package-linux-amd64 package-linux-arm64 package-osx-amd64 \
	package-osx-arm64 package-windows package-freebsd-amd64 \
	package-freebsd-arm64; do
	if grep -q "^$t:" build/*.mk Makefile; then
		targets="$targets $t"
	else
		echo "skip: $t not defined"
	fi
done

dry_run() {
	label=$1
	shift
	before=$fail
	fail=0
	if ! make -n --warn-undefined-variables "$@" BUILD_NUMBER=1 >"$out" 2>&1; then
		bad "$label: make -n failed"
		tail -n 20 "$out" >&2
		fail=1
		return
	fi
	if grep -n 'No rule to make target' "$out"; then
		bad "$label: references a missing target"
	fi
	if grep -n -E "undefined variable .(PLUGIN_PACKAGES|PLUGIN_ARCH|MM_GIPHY_SDK_KEY)" "$out"; then
		bad "$label: removed variable expands empty"
	fi
	if grep -n -E 'plugins\.releases\.mattermost\.com|prepackaged_plugins|tmpprepackaged|MattermostGiphySdkKey' "$out"; then
		bad "$label: dry run still downloads/packages plugins or injects a Giphy key"
	fi
	if grep -n -w 'gpg' "$out"; then
		bad "$label: dry run still runs gpg"
	fi
	if [ "$fail" -eq 0 ]; then
		echo "ok: $label"
	fi
	if [ "$before" -ne 0 ]; then
		fail=1
	fi
}

for t in $targets; do
	dry_run "$t" "$t"
done
# FIPS used its own plugin list; make sure that branch is gone too.
dry_run "package-linux-amd64 (FIPS_ENABLED=true)" package-linux-amd64 FIPS_ENABLED=true

if [ "$fail" -ne 0 ]; then
	echo "check_no_prepackaged_plugins: FAILED" >&2
	exit 1
fi
echo "check_no_prepackaged_plugins: OK"
