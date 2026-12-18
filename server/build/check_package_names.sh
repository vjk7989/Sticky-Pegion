#!/bin/sh
# Checks P4.1.14a (ADR-085 Q2: release packages are named sticky-pigeon).
# Also checks P4.1.13b (ADR-085 Q1: LICENSE.txt and NOTICE.txt ship in the
# dist root, no MIT-COMPILED-LICENSE.md; enterprise-ready branch unchanged).
# Run from server/:
#   sh build/check_package_names.sh
# Exits non-zero if any check fails (all checks still run).
# Needs make and a python with pyyaml (set PYTHON to choose one).
# STRICT_CONSUMERS=1 turns the package-consumer warnings (section 4) into
# failures.

set -u

fail=0
out=$(mktemp 2>/dev/null || echo "${TMPDIR:-/tmp}/check_package_names.$$")
trap 'rm -f "$out"' EXIT INT TERM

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

WF=../.github/workflows/server-ci-artifacts.yml
LIN_AMD64_TAR=sticky-pigeon-team-linux-amd64.tar.gz

# Escape a literal for grep -E.
re() {
	printf '%s' "$1" | sed 's/[.[\*^$/]/\\&/g'
}

# Line number of the first line matching ERE $1 in $out (empty if none).
lineno() {
	grep -n -E "$1" "$out" | head -n 1 | cut -d: -f1
}

# --- AC1-3: every package target, dry run. ---
#
# check_target LABEL TARGET DIR CARCH OSARCH EXT KIND TYPE [MAKE VARS...]
#   DIR    dist/<DIR>/sticky-pigeon is the per-arch staging dir
#   CARCH  CURRENT_PACKAGE_ARCH (cross-compiled GOBIN subdir)
#   OSARCH archive suffix, e.g. linux-amd64
#   EXT    "" or .exe
#   KIND   tar or zip
#   TYPE   BUILD_TYPE_NAME, e.g. team or team-fips
check_target() {
	label=$1 target=$2 dir=$3 carch=$4 osarch=$5 ext=$6 kind=$7 type=$8
	shift 8
	before=$fail
	fail=0
	if ! grep -q "^$target:" build/*.mk Makefile; then
		bad "$label: target $target is not defined"
		[ "$before" -ne 0 ] && fail=1
		return
	fi
	if ! nice -n 19 make -n "$target" BUILD_NUMBER=1 BUILD_ENTERPRISE=false "$@" >"$out" 2>&1; then
		bad "$label: make -n failed"
		tail -n 20 "$out" >&2
		fail=1
		return
	fi
	stage="dist/$dir/sticky-pigeon"
	rstage=$(re "$stage")
	rext=$(re "$ext")

	# AC1: per-arch dist dir is sticky-pigeon.
	l_mkdir=$(lineno "^mkdir -p $rstage/bin\$")
	[ -n "$l_mkdir" ] || bad "$label: no 'mkdir -p $stage/bin'"

	# AC2: both binaries come from GOBIN under their build names
	# (bin/mattermost, bin/mmctl; native or cross-compiled subdir).
	l_cp=$(lineno "^cp [^ ]*/bin/($carch/)?mattermost$rext [^ ]*/bin/($carch/)?mmctl$rext $rstage/bin( |\$)")
	[ -n "$l_cp" ] || bad "$label: no 'cp <GOBIN>/mattermost$ext <GOBIN>/mmctl$ext $stage/bin'"

	# AC2: server binary renamed to bin/sticky-pigeon[.exe], exact suffix.
	l_mv=$(lineno "^mv $rstage/bin/mattermost$rext $rstage/bin/sticky-pigeon$rext( |\$)")
	[ -n "$l_mv" ] || bad "$label: no 'mv $stage/bin/mattermost$ext $stage/bin/sticky-pigeon$ext'"
	n_mv=$(grep -c -E "^mv .*/bin/" "$out")
	[ "$n_mv" -eq 1 ] || bad "$label: expected exactly 1 mv into bin/, got $n_mv"

	# AC2: mmctl keeps its name; nothing renames or moves it.
	if grep -n -E "^(mv|cp) [^#]*mmctl[^ ]* [^ #]*/bin/[^ #]+" "$out" | grep -v -E "/bin/($carch/)?mmctl$rext $rstage/bin( |\$)"; then
		bad "$label: mmctl is renamed or moved"
	fi
	if grep -n -E "sticky-pigeon/bin/(sticky-pigeon-)?mmctl" "$out" | grep -v -E "/bin/mmctl$rext( |\$)"; then
		bad "$label: mmctl packaged under another name"
	fi

	# AC1: archive name and its top-level dirs.
	tarball="sticky-pigeon-$type-$osarch"
	if [ "$kind" = tar ]; then
		want="tar -C $stage/.. -czf dist/$tarball.tar.gz sticky-pigeon ../sticky-pigeon"
		l_arc=$(grep -n -x -F "$want" "$out" | head -n 1 | cut -d: -f1)
		n_arc=$(grep -c -E -- "-czf " "$out")
	else
		want="cd $stage/.. && zip -9 -r -q -l ../$tarball.zip sticky-pigeon ../sticky-pigeon && cd ../.."
		l_arc=$(grep -n -x -F "$want" "$out" | head -n 1 | cut -d: -f1)
		n_arc=$(grep -c -E "(^| )zip " "$out")
	fi
	[ -n "$l_arc" ] || bad "$label: no archive line '$want'"
	[ "$n_arc" -eq 1 ] || bad "$label: expected exactly 1 archive command, got $n_arc"

	# Order: stage dir, copy, rename, then archive (rename must not be lost).
	if [ -n "$l_mkdir" ] && [ -n "$l_cp" ] && [ -n "$l_mv" ] && [ -n "$l_arc" ]; then
		if [ "$l_mkdir" -lt "$l_cp" ] && [ "$l_cp" -lt "$l_mv" ] && [ "$l_mv" -lt "$l_arc" ]; then
			:
		else
			bad "$label: order mkdir($l_mkdir) < cp($l_cp) < mv($l_mv) < archive($l_arc) broken"
		fi
	fi

	# No mattermost name left in what ships.
	if grep -n -E -- "-czf [^ ]*mattermost|zip .*mattermost-" "$out"; then
		bad "$label: archive still named mattermost"
	fi
	if grep -n -E "dist/([a-z0-9_]+/)?mattermost( |/|\$)" "$out"; then
		bad "$label: a dist dir is still named mattermost"
	fi
	if grep -n -E "(-czf|zip) .* mattermost \.\./mattermost" "$out"; then
		bad "$label: archive top-level dir still mattermost"
	fi
	# The packaged bin/mattermost[.exe] appears only as the mv source.
	n_left=$(grep -c -E "$rstage/bin/mattermost" "$out")
	[ "$n_left" -eq 1 ] || bad "$label: packaged bin/mattermost$ext referenced $n_left times (want 1: the mv source)"
	if [ -n "$ext" ]; then
		if grep -n -E "$rstage/bin/sticky-pigeon( |\$)" "$out"; then
			bad "$label: Windows server binary lacks .exe"
		fi
	elif grep -n -F "bin/sticky-pigeon.exe" "$out"; then
		bad "$label: non-Windows server binary has .exe"
	fi

	if [ "$fail" -eq 0 ]; then
		ok "$label"
	fi
	if [ "$before" -ne 0 ]; then
		fail=1
	fi
}

check_target package-linux-amd64 package-linux-amd64 linux_amd64 linux_amd64 linux-amd64 "" tar team
check_target package-linux-arm64 package-linux-arm64 linux_arm64 linux_arm64 linux-arm64 "" tar team
check_target package-osx-amd64 package-osx-amd64 darwin_amd64 darwin_amd64 darwin-amd64 "" tar team
check_target package-osx-arm64 package-osx-arm64 darwin_arm64 darwin_arm64 darwin-arm64 "" tar team
check_target package-freebsd-amd64 package-freebsd-amd64 freebsd_amd64 freebsd_amd64 freebsd-amd64 "" tar team
check_target package-freebsd-arm64 package-freebsd-arm64 freebsd_arm64 freebsd_arm64 freebsd-arm64 "" tar team
check_target package-windows package-windows windows windows_amd64 windows-amd64 .exe zip team
# Both cp branches of package-general: native linux build, cross-built windows.
check_target "package-linux-amd64 (native GOBIN)" package-linux-amd64 linux_amd64 linux_amd64 linux-amd64 "" tar team 'BUILDER_GOOS_GOARCH="linux_amd64"'
check_target "package-windows (cross GOBIN)" package-windows windows windows_amd64 windows-amd64 .exe zip team 'BUILDER_GOOS_GOARCH="linux_amd64"'
# FIPS has no own target: it is package-linux-amd64 with FIPS_ENABLED=true.
check_target "package-linux-amd64 (FIPS)" package-linux-amd64 linux_amd64 linux_amd64 linux-amd64 "" tar team-fips FIPS_ENABLED=true

# FIPS skips linux arm64 entirely: no archive, no mattermost name.
if nice -n 19 make -n package-linux-arm64 BUILD_NUMBER=1 BUILD_ENTERPRISE=false FIPS_ENABLED=true >"$out" 2>&1; then
	if grep -q "Skipping package linux arm64 for FIPS" "$out" &&
		! grep -q -E -- "-czf |dist/([a-z0-9_]+/)?mattermost( |/|\$)" "$out"; then
		ok "package-linux-arm64 (FIPS) skips packaging"
	else
		bad "package-linux-arm64 (FIPS) packages something or keeps a mattermost path"
	fi
else
	bad "package-linux-arm64 (FIPS): make -n failed"
	tail -n 20 "$out" >&2
fi

# Default 'package' builds both linux tarballs and removes dist/sticky-pigeon.
if nice -n 19 make -n package BUILD_NUMBER=1 BUILD_ENTERPRISE=false >"$out" 2>&1; then
	if grep -q -F "dist/sticky-pigeon-team-linux-amd64.tar.gz sticky-pigeon ../sticky-pigeon" "$out" &&
		grep -q -F "dist/sticky-pigeon-team-linux-arm64.tar.gz sticky-pigeon ../sticky-pigeon" "$out" &&
		grep -q -x -F "rm -rf dist/sticky-pigeon" "$out" &&
		! grep -q -E "dist/([a-z0-9_]+/)?mattermost( |/|\$)" "$out"; then
		ok "package (default) makes both linux sticky-pigeon tarballs"
	else
		bad "package (default): linux tarballs, cleanup or dist names wrong"
	fi
else
	bad "package (default): make -n failed"
	tail -n 20 "$out" >&2
fi

# --- P4.1.13b (ADR-085 Q1): licence files shipped in the dist root. ---
# Team package: LICENSE.txt and NOTICE.txt copied into dist/sticky-pigeon,
# no MIT-COMPILED-LICENSE.md anywhere.
lic_dist=dist/sticky-pigeon
if nice -n 19 make -n package-linux-amd64 BUILD_NUMBER=1 BUILD_ENTERPRISE=false >"$out" 2>&1; then
	lic_before=$fail
	fail=0
	n_lic=$(grep -c -x -F "cp ../LICENSE.txt $lic_dist" "$out")
	[ "$n_lic" -eq 1 ] || bad "licence (team): 'cp ../LICENSE.txt $lic_dist' appears $n_lic times (want 1)"
	n_notice=$(grep -c -x -F "cp ../NOTICE.txt $lic_dist" "$out")
	[ "$n_notice" -eq 1 ] || bad "licence (team): 'cp ../NOTICE.txt $lic_dist' appears $n_notice times (want 1)"
	if grep -n -i "MIT-COMPILED" "$out"; then
		bad "licence (team): MIT-COMPILED-LICENSE still packaged"
	fi
	if grep -n -F "ENTERPRISE-EDITION-LICENSE" "$out"; then
		bad "licence (team): team package ships the enterprise licence"
	fi
	[ "$fail" -eq 0 ] && ok "licence (team): LICENSE.txt and NOTICE.txt in $lic_dist, no MIT-COMPILED"
	[ "$lic_before" -ne 0 ] && fail=1
else
	bad "licence (team): make -n failed"
	tail -n 20 "$out" >&2
fi

# Enterprise-ready branch is unchanged: enterprise licence and cloud defaults,
# then NOTICE.txt; LICENSE.txt is not copied in place of the enterprise licence.
# BUILD_ENTERPRISE_READY on the command line overrides the Makefile, so this
# dry-runs without an enterprise checkout (the dir name is a placeholder).
ent_dir=no-such-enterprise-dir
if nice -n 19 make -n package-linux-amd64 BUILD_NUMBER=1 BUILD_ENTERPRISE_READY=true BUILD_ENTERPRISE_DIR=$ent_dir >"$out" 2>&1; then
	lic_before=$fail
	fail=0
	l_ent=$(grep -n -x -F "cp $ent_dir/ENTERPRISE-EDITION-LICENSE.txt $lic_dist" "$out" | head -n 1 | cut -d: -f1)
	l_cloud=$(grep -n -x -F "cp -L $ent_dir/cloud/config/cloud_defaults.json $lic_dist/config" "$out" | head -n 1 | cut -d: -f1)
	l_notice=$(grep -n -x -F "cp ../NOTICE.txt $lic_dist" "$out" | head -n 1 | cut -d: -f1)
	if [ -z "$l_ent" ] || [ -z "$l_cloud" ] || [ -z "$l_notice" ]; then
		bad "licence (enterprise-ready): missing enterprise licence ($l_ent), cloud defaults ($l_cloud) or NOTICE ($l_notice) copy"
	elif [ "$l_ent" -ge "$l_cloud" ] || [ "$l_cloud" -ge "$l_notice" ]; then
		bad "licence (enterprise-ready): order enterprise($l_ent) < cloud($l_cloud) < NOTICE($l_notice) broken"
	fi
	if grep -n -F "cp ../LICENSE.txt" "$out"; then
		bad "licence (enterprise-ready): LICENSE.txt copied in the enterprise branch"
	fi
	if grep -n -i "MIT-COMPILED" "$out"; then
		bad "licence (enterprise-ready): MIT-COMPILED-LICENSE packaged"
	fi
	[ "$fail" -eq 0 ] && ok "licence (enterprise-ready): enterprise licence, cloud defaults, NOTICE.txt; no LICENSE.txt"
	[ "$lic_before" -ne 0 ] && fail=1
else
	bad "licence (enterprise-ready): make -n failed"
	tail -n 20 "$out" >&2
fi

# AC2: the MIT compiled licence file is gone and nothing in the build names it.
if [ -e build/MIT-COMPILED-LICENSE.md ]; then
	bad "build/MIT-COMPILED-LICENSE.md still exists"
else
	ok "build/MIT-COMPILED-LICENSE.md removed"
fi
if grep -n -i "MIT-COMPILED" Makefile build/*.mk; then
	bad "Makefile or build/*.mk still names MIT-COMPILED"
fi

# --- P4.1.13c: licence pointers in the root LICENSE.txt and NOTICE.txt. ---
# They name the files that ship (LICENSE.txt and NOTICE.txt), not the deleted
# MIT-COMPILED-LICENSE.md, and every file a pointer names exists at the root.
ptr_before=$fail
fail=0
ptr_new='See LICENSE\.txt and NOTICE\.txt included in compiled versions'
for f in LICENSE.txt:1 NOTICE.txt:3; do
	name=${f%%:*}
	want=${f##*:}
	if [ ! -f "../$name" ]; then
		bad "licence pointer: ../$name missing"
		continue
	fi
	if grep -n -i "MIT-COMPILED" "../$name"; then
		bad "licence pointer: $name still names MIT-COMPILED"
	fi
	n=$(grep -c -E "$ptr_new" "../$name")
	[ "$n" -eq "$want" ] || bad "licence pointer: $name has $n 'LICENSE.txt and NOTICE.txt' pointers (want $want)"
	# Each pointer line names files; every one of them must exist at the root.
	for ref in $(grep -E 'included in compiled versions' "../$name" |
		grep -o -E '[A-Za-z0-9_.-]+\.(txt|md)' | sort -u); do
		[ -f "../$ref" ] || bad "licence pointer: $name names $ref, not found at repo root"
	done
done
[ "$fail" -eq 0 ] && ok "licence pointers: LICENSE.txt (1) and NOTICE.txt (3) name LICENSE.txt and NOTICE.txt, no MIT-COMPILED, targets exist"
[ "$ptr_before" -ne 0 ] && fail=1

# AC2: the build output in GOBIN keeps its name (no -o renaming the build).
if grep -n -E -- "-o [^ ]*sticky-pigeon" Makefile build/*.mk; then
	bad "a go build -o writes sticky-pigeon into GOBIN; only packaging may rename"
else
	ok "go build output names unchanged"
fi

# --- AC4: the workflow pulls the sticky-pigeon tarball and parses. ---
if [ ! -f "$WF" ]; then
	bad "$WF not found"
else
	if grep -n -E "^ *MM_PACKAGE: .*/$(re "$LIN_AMD64_TAR")\$" "$WF" >/dev/null; then
		ok "MM_PACKAGE line names $LIN_AMD64_TAR"
	else
		bad "MM_PACKAGE in $WF does not end in /$LIN_AMD64_TAR"
	fi
	if grep -n -E "mattermost-(team|enterprise)(-fips)?-(linux|windows|darwin|freebsd)-" ../.github/workflows/*.yml; then
		bad "a workflow still names a mattermost-* release package"
	else
		ok "no workflow names a mattermost-* release package"
	fi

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
	elif "$py" - "$WF" "$LIN_AMD64_TAR" >"$out" 2>&1 <<'EOF'
import sys
import yaml

path, want = sys.argv[1], sys.argv[2]
try:
    with open(path, encoding="utf-8") as f:
        doc = yaml.safe_load(f)
except yaml.YAMLError as e:
    print("invalid YAML: %s" % e)
    sys.exit(1)

found = []
for job, body in ((doc or {}).get("jobs") or {}).items():
    for step in (body or {}).get("steps") or []:
        env = (step or {}).get("env") or {}
        if "MM_PACKAGE" in env:
            found.append((job, step.get("name"), str(env["MM_PACKAGE"])))
if not found:
    print("no step sets env MM_PACKAGE")
    sys.exit(1)
errors = 0
for job, name, val in found:
    if val.rsplit("/", 1)[-1] != want:
        print("%s / %s: MM_PACKAGE=%s, want .../%s" % (job, name, val, want))
        errors += 1
sys.exit(1 if errors else 0)
EOF
	then
		ok "server-ci-artifacts.yml parses; every MM_PACKAGE is $LIN_AMD64_TAR"
	else
		cat "$out" >&2
		bad "server-ci-artifacts.yml YAML/MM_PACKAGE check failed"
	fi
fi

# --- 4. Consumers of the tarball (outside the AC; warn by default). ---
# server-ci-artifacts.yml feeds MM_PACKAGE to build/Dockerfile, which untars
# at / and runs /mattermost/bin/mattermost.
warn() {
	if [ "${STRICT_CONSUMERS:-0}" = 1 ]; then
		bad "$*"
	else
		echo "WARN: $*" >&2
	fi
}
if [ -f build/Dockerfile ]; then
	if grep -q -E 'tar -x[a-z]*' build/Dockerfile &&
		! grep -q -E 'strip-components|sticky-pigeon' build/Dockerfile; then
		warn "build/Dockerfile untars MM_PACKAGE at / without --strip-components: files land in /sticky-pigeon, not /mattermost"
	fi
	if grep -q -F '"/mattermost/bin/mattermost"' build/Dockerfile; then
		warn "build/Dockerfile CMD runs /mattermost/bin/mattermost; packages now ship bin/sticky-pigeon"
	fi
fi

if [ "$fail" -ne 0 ]; then
	echo "check_package_names: FAILED" >&2
	exit 1
fi
echo "check_package_names: OK"
