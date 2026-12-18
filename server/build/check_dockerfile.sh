#!/bin/sh
# Checks P4.1.1a (build/Dockerfile installs the sticky-pigeon package from
# public base images). Run from server/:
#   sh build/check_dockerfile.sh
# Exits non-zero if any check fails (all checks still run).
# Needs make, awk and a python with pyyaml (set PYTHON to choose one).
# STRICT_HOME=1 turns the passwd home-dir warning into a failure.

set -u

fail=0
out=$(mktemp 2>/dev/null || echo "${TMPDIR:-/tmp}/check_dockerfile.$$")
df=$(mktemp 2>/dev/null || echo "${TMPDIR:-/tmp}/check_dockerfile_j.$$")
trap 'rm -f "$out" "$df"' EXIT INT TERM

bad() {
	echo "FAIL: $*" >&2
	fail=1
}

ok() {
	echo "ok: $*"
}

warn() {
	if [ "${STRICT_HOME:-0}" = 1 ]; then
		bad "$*"
	else
		echo "WARN: $*" >&2
	fi
}

if [ ! -f Makefile ] || [ ! -d build ]; then
	echo "run from server/ (Makefile and build/ not found in $(pwd))" >&2
	exit 2
fi

DF=build/Dockerfile
WF=../.github/workflows/server-ci-artifacts.yml
ROOT=/sticky-pigeon

if [ ! -f "$DF" ]; then
	echo "FAIL: $DF not found" >&2
	exit 1
fi

# One instruction per line: CRs dropped, backslash continuations joined.
awk '{
	sub(/\r$/, "")
	if (buf != "") { sub(/^[ \t]+/, " "); buf = buf $0 } else { buf = $0 }
	if (buf ~ /\\$/) { sub(/[ \t]*\\$/, "", buf); next }
	print buf
	buf = ""
}
END { if (buf != "") print buf }' "$DF" >"$df"

# Line number (in the joined file) of the first instruction matching ERE $1.
lineno() {
	grep -n -E "$1" "$df" | head -n 1 | cut -d: -f1
}

# --- AC1: public Chainguard bases, no Mattermost registry or package. ---
if grep -q -x -F 'ARG BASE_IMAGE=cgr.dev/chainguard/static:latest-glibc' "$df" &&
	grep -q -x -F 'ARG BUILDER_IMAGE=cgr.dev/chainguard/go:latest-dev' "$df"; then
	ok "BASE_IMAGE/BUILDER_IMAGE default to public cgr.dev/chainguard images"
else
	bad "BASE_IMAGE/BUILDER_IMAGE defaults are not cgr.dev/chainguard/static:latest-glibc and cgr.dev/chainguard/go:latest-dev"
fi
if [ "$(grep -c -E '^ARG (BASE|BUILDER)_IMAGE(=|$)' "$df")" -eq 2 ]; then
	ok "each base image ARG declared once"
else
	bad "BASE_IMAGE/BUILDER_IMAGE declared more than once (or missing)"
fi
l_from_base=$(lineno '^FROM \$\{BASE_IMAGE\} AS base$')
l_from_builder=$(lineno '^FROM \$\{BUILDER_IMAGE\} AS builder$')
if [ -n "$l_from_base" ] && [ -n "$l_from_builder" ]; then
	ok "stages built FROM \${BASE_IMAGE} and \${BUILDER_IMAGE}"
else
	bad "FROM \${BASE_IMAGE} AS base / FROM \${BUILDER_IMAGE} AS builder missing"
fi
if grep -n -i -E 'cgr\.dev/mattermost|mattermost\.com|MM_PACKAGE' "$DF" >&2; then
	bad "$DF still names cgr.dev/mattermost, mattermost.com or MM_PACKAGE"
else
	ok "no cgr.dev/mattermost, mattermost.com or MM_PACKAGE in $DF"
fi

# --- AC2: ARG PACKAGE has no default; test -n guard before the curl. ---
n_arg=$(grep -c -E '^ARG[ \t]+PACKAGE([ \t]*=|[ \t]*$)' "$df")
l_arg=$(lineno '^ARG[ \t]+PACKAGE[ \t]*$')
if [ "$n_arg" -eq 1 ] && [ -n "$l_arg" ]; then
	ok "ARG PACKAGE declared once, no default"
else
	bad "ARG PACKAGE must be declared exactly once with no default (found $n_arg declaration(s))"
	grep -n -E '^ARG[ \t]+PACKAGE' "$df" >&2
fi
l_guard=$(lineno '^RUN test -n "\$(PACKAGE|\{PACKAGE\})" \|\| ')
l_curl=$(lineno 'curl [^|]*"?\$(PACKAGE|\{PACKAGE\})"?')
l_next_from=""
if [ -n "$l_from_builder" ]; then
	l_next_from=$(awk -v s="$l_from_builder" 'NR > s && /^FROM / { print NR; exit }' "$df")
fi
if [ -z "$l_guard" ]; then
	bad "no 'RUN test -n \"\$PACKAGE\" || ...' guard"
elif [ -z "$l_curl" ]; then
	bad "no curl of \$PACKAGE found"
elif [ -z "$l_arg" ] || [ -z "$l_from_builder" ] || [ -z "$l_next_from" ]; then
	bad "cannot check guard order: needs a default-free ARG PACKAGE and a builder stage followed by another FROM"
elif [ "$l_from_builder" -lt "$l_arg" ] && [ "$l_arg" -lt "$l_guard" ] &&
	[ "$l_guard" -lt "$l_curl" ] && [ "$l_curl" -lt "$l_next_from" ]; then
	ok "order FROM builder < ARG PACKAGE < guard < curl, same stage"
else
	bad "order FROM builder($l_from_builder) < ARG PACKAGE($l_arg) < guard($l_guard) < curl($l_curl) < next FROM($l_next_from) broken"
fi
# Run the guard itself: empty and unset PACKAGE fail with a message, set passes.
if [ -n "$l_guard" ]; then
	guard=$(sed -n "${l_guard}p" "$df" | sed 's/^RUN //')
	if PACKAGE= sh -c "$guard" >/dev/null 2>"$out"; then
		bad "guard passes with PACKAGE empty"
	elif ! grep -q 'PACKAGE' "$out"; then
		bad "guard fails with PACKAGE empty but its stderr does not name PACKAGE"
	else
		ok "guard fails on empty PACKAGE: $(head -n 1 "$out")"
	fi
	if (unset PACKAGE; sh -c "$guard") >/dev/null 2>&1; then
		bad "guard passes with PACKAGE unset"
	else
		ok "guard fails on unset PACKAGE"
	fi
	if PACKAGE=https://example.invalid/x.tar.gz sh -c "$guard" >/dev/null 2>&1; then
		ok "guard passes with PACKAGE set"
	else
		bad "guard fails even with PACKAGE set"
	fi
fi

# --- AC3: install root /sticky-pigeon everywhere, never /mattermost. ---
if grep -n -E '/mattermost([/" ,:]|$)' "$DF" >&2; then
	bad "$DF still uses a /mattermost path"
else
	ok "no /mattermost path in $DF"
fi
roots=$(grep -o -E '(^|[ "=[])/sticky[^ "/,:]*' "$DF" | sed -E 's|^[ "=[]||' | sort -u | tr '\n' ' ')
if [ "$roots" = "$ROOT " ]; then
	ok "every /sticky* path is under $ROOT"
else
	bad "unexpected install roots: $roots(want $ROOT only)"
fi
expect() { # LABEL ERE
	if grep -q -E "$2" "$df"; then
		ok "$1"
	else
		bad "$1: no instruction matches /$2/"
	fi
}
expect "mkdir data, plugins, client/plugins under $ROOT" \
	"^RUN mkdir -p $ROOT/data $ROOT/plugins $ROOT/client/plugins "
expect "chown -R 2000:2000 $ROOT after the untar" \
	"tar -xvz && chown -R 2000:2000 $ROOT $ROOT/data $ROOT/plugins $ROOT/client/plugins\$"
expect "$ROOT/.postgresql created with mode 700" \
	"^RUN mkdir -p $ROOT/\\.postgresql && chmod 700 $ROOT/\\.postgresql\$"
expect "PATH starts with $ROOT/bin" "^ENV PATH=\"$ROOT/bin:"
expect "COPY $ROOT from builder with 2000:2000" \
	"^COPY --from=builder --chown=2000:2000 $ROOT $ROOT\$"
expect "WORKDIR $ROOT" "^WORKDIR $ROOT\$"
expect "HEALTHCHECK runs $ROOT/bin/mmctl" \
	"^HEALTHCHECK .*CMD \\[\"$ROOT/bin/mmctl\", \"system\", \"status\", \"--local\"\\]\$"
cmd=$(grep -E '^CMD ' "$df" | tail -n 1)
if [ "$cmd" = "CMD [\"$ROOT/bin/sticky-pigeon\"]" ]; then
	ok "CMD runs $ROOT/bin/sticky-pigeon"
else
	bad "CMD is '$cmd', want CMD [\"$ROOT/bin/sticky-pigeon\"]"
fi
n_vol=0
for v in $(grep -E '^VOLUME ' "$df" | sed 's/^VOLUME //' | tr -d '[]",'); do
	n_vol=$((n_vol + 1))
	case "$v" in
	"$ROOT"/*) ;;
	*) bad "VOLUME $v is not under $ROOT" ;;
	esac
done
vols=$(grep -E '^VOLUME ' "$df" | sed 's/^VOLUME //' | tr -d '[]",' | tr ' ' '\n' | sed '/^$/d' | sort | tr '\n' ' ')
want_vols="$ROOT/client/plugins $ROOT/config $ROOT/data $ROOT/logs $ROOT/plugins "
if [ "$vols" = "$want_vols" ]; then
	ok "VOLUMEs are data, logs, config, plugins, client/plugins under $ROOT"
else
	bad "VOLUMEs '$vols' != '$want_vols'"
fi
# The tarball is untarred where its top-level dir becomes the install root:
# no WORKDIR in the builder stage before the curl, no -C, no strip.
if [ -n "$l_from_builder" ] && [ -n "$l_curl" ] &&
	awk -v s="$l_from_builder" -v e="$l_curl" 'NR > s && NR < e && /^WORKDIR /' "$df" | grep -q .; then
	bad "a WORKDIR in the builder stage moves the untar away from /"
elif sed -n "${l_curl:-0}p" "$df" | grep -q -E 'tar [^&]*(-C |--directory|--strip-components)'; then
	bad "untar uses -C/--directory/--strip-components; top-level dir no longer equals $ROOT"
else
	ok "package untarred at / (tar top-level dir becomes the install root)"
fi

# Cross-check against packaging: CMD basename == the binary the package ships;
# install root == the tar top-level dir; mmctl ships under its own name.
if ! nice -n 19 make -n package-linux-amd64 BUILD_NUMBER=1 BUILD_ENTERPRISE=false >"$out" 2>&1; then
	bad "make -n package-linux-amd64 failed"
	tail -n 20 "$out" >&2
else
	mv_dst=$(grep -E '^mv [^ ]*/bin/[^ ]+ [^ ]*/bin/[^ ]+' "$out" | head -n 1 | awk '{print $3}')
	tar_top=$(grep -E -- '-czf ' "$out" | head -n 1 | sed -E 's/.*-czf [^ ]+ ([^ ]+).*/\1/')
	stage_top=$(printf '%s' "$mv_dst" | sed -E 's|.*/([^/]+)/bin/[^/]+$|\1|')
	cmd_bin=$(printf '%s' "$cmd" | sed -E 's|^CMD \["([^"]*)"\].*|\1|')
	if [ -z "$mv_dst" ] || [ -z "$tar_top" ]; then
		bad "could not find the mv / tar lines in make -n package-linux-amd64"
	else
		if [ "$(basename "$cmd_bin")" = "$(basename "$mv_dst")" ]; then
			ok "CMD binary $(basename "$cmd_bin") == packaged binary"
		else
			bad "CMD binary $(basename "$cmd_bin") != packaged binary $(basename "$mv_dst")"
		fi
		if [ "/$tar_top" = "$ROOT" ] && [ "$stage_top" = "$tar_top" ] &&
			[ "$(dirname "$(dirname "$cmd_bin")")" = "/$tar_top" ]; then
			ok "install root $ROOT == tar top-level dir $tar_top/"
		else
			bad "install root $ROOT / CMD dir $(dirname "$(dirname "$cmd_bin")") != tar top-level dir '$tar_top/' (stage '$stage_top')"
		fi
		if grep -q -E "^cp .*/mmctl [^ ]*/$tar_top/bin( |\$)" "$out"; then
			ok "package ships bin/mmctl (HEALTHCHECK target)"
		else
			bad "package does not ship $tar_top/bin/mmctl"
		fi
	fi
fi

# --- AC4: uid/gid 2000, USER mattermost, apk chroot and poppler unchanged. ---
if grep -q -E '^mattermost:x:2000:2000:' build/passwd; then
	ok "build/passwd defines mattermost as 2000:2000"
else
	bad "build/passwd has no mattermost:x:2000:2000 entry"
fi
l_scratch=$(lineno '^FROM scratch$')
l_user=$(lineno '^USER mattermost$')
if [ "$(grep -c -E '^USER ' "$df")" -eq 1 ] && [ -n "$l_user" ] &&
	[ -n "$l_scratch" ] && [ "$l_user" -gt "$l_scratch" ]; then
	ok "USER mattermost in the final stage"
else
	bad "want exactly one USER, 'USER mattermost', after FROM scratch"
fi
expect "passwd copied to /etc/passwd" '^COPY +passwd /etc/passwd$'
if grep -o -E -- '(--chown=|chown( -R)? )[^ ]+' "$df" | grep -v -E '2000:2000$' >&2; then
	bad "a chown uses an owner other than 2000:2000"
else
	ok "every chown uses 2000:2000"
fi
expect "base copied into /base-chroot" '^COPY --from=base / /base-chroot$'
expect "apk chroot package list unchanged" \
	'^RUN apk add --no-cache --no-scripts --root /base-chroot glibc ld-linux glibc-iconv mailcap poppler-utils tidy-html5 tzdata unrtf wv && ldconfig -r /base-chroot$'
expect "poppler-data version pinned" '^ARG POPPLER_DATA_VERSION=0\.4\.12$'
expect "poppler-data checksum pinned" \
	'^ARG POPPLER_DATA_SHA256=c835b640a40ce357e1b83666aabd95edffa24ddddd49b8daff63adb851cdab74$'
expect "poppler-data checksum verified" \
	'"\$\{POPPLER_DATA_SHA256\}  /tmp/poppler-data\.tar\.gz" \| sha256sum -c - && tar -xzf /tmp/poppler-data\.tar\.gz'
expect "cert/tmp permissions unchanged" \
	'^RUN chown -R 2000:2000 /base-chroot/etc/ssl/certs && chmod 1777 /base-chroot/var/tmp$'
# lib/pq reads ~/.postgresql, and HOME comes from passwd.
home=$(grep -E '^mattermost:' build/passwd | cut -d: -f6)
case "$home" in
"$ROOT" | "$ROOT"/*) ok "passwd home $home is inside $ROOT" ;;
*) warn "passwd home for mattermost is '$home', but .postgresql is created in $ROOT (lib/pq looks in \$HOME/.postgresql)" ;;
esac

# --- AC5: FIPS and preview images gone; workflow passes PACKAGE. ---
for p in build/Dockerfile.fips build/docker-preview; do
	if [ -e "$p" ]; then
		bad "$p still exists"
	else
		ok "$p is gone"
	fi
done
if grep -n -E 'Dockerfile\.fips|build/docker-preview' Makefile build/*.mk ../.github/workflows/*.yml >&2; then
	bad "Makefile, build/*.mk or a workflow still refers to Dockerfile.fips or build/docker-preview"
else
	ok "nothing in Makefile, build/*.mk or workflows refers to the removed files"
fi
if [ ! -f "$WF" ]; then
	bad "$WF not found"
else
	if grep -n -E -- '--build-arg +MM_PACKAGE=' "$WF" >&2; then
		bad "$WF still passes --build-arg MM_PACKAGE="
	else
		ok "no --build-arg MM_PACKAGE= in $WF"
	fi
	py=""
	for cand in "${PYTHON:-}" python3 python; do
		[ -n "$cand" ] || continue
		if "$cand" -c 'import yaml' >/dev/null 2>&1; then
			py=$cand
			break
		fi
	done
	args=$(grep -E '^ARG ' "$df" | sed -E 's/^ARG +([A-Za-z_][A-Za-z0-9_]*).*/\1/' | tr '\n' ' ')
	if [ -z "$py" ]; then
		bad "no python with pyyaml found (set PYTHON)"
	elif "$py" - "$WF" "$args" >"$out" 2>&1 <<'EOF'
import re
import sys
import yaml

path, declared = sys.argv[1], set(sys.argv[2].split())
try:
    with open(path, encoding="utf-8") as f:
        doc = yaml.safe_load(f)
except yaml.YAMLError as e:
    print("invalid YAML: %s" % e)
    sys.exit(1)

builds = []
for job, body in ((doc or {}).get("jobs") or {}).items():
    for step in (body or {}).get("steps") or []:
        run = str((step or {}).get("run") or "")
        if re.search(r"docker (buildx )?build", run):
            builds.append((job, step.get("name"), run, (step or {}).get("env") or {}))
if not builds:
    print("no docker build step")
    sys.exit(1)
errors = 0
for job, name, run, env in builds:
    keys = re.findall(r"--build-arg[ =]+([A-Za-z_][A-Za-z0-9_]*)=", run)
    if "PACKAGE" not in keys:
        print("%s / %s: no --build-arg PACKAGE=" % (job, name))
        errors += 1
    for k in keys:
        if k not in declared:
            print("%s / %s: --build-arg %s is not an ARG in build/Dockerfile" % (job, name, k))
            errors += 1
    m = re.search(r"--build-arg[ =]+PACKAGE=\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?", run)
    if m and not str(env.get(m.group(1)) or ""):
        print("%s / %s: PACKAGE=${%s} but the step env does not set it" % (job, name, m.group(1)))
        errors += 1
sys.exit(1 if errors else 0)
EOF
	then
		ok "server-ci-artifacts.yml parses; docker build passes --build-arg PACKAGE= from step env"
	else
		cat "$out" >&2
		bad "server-ci-artifacts.yml YAML/build-arg check failed"
	fi
fi

if [ "$fail" -ne 0 ]; then
	echo "check_dockerfile: FAILED" >&2
	exit 1
fi
echo "check_dockerfile: OK"
