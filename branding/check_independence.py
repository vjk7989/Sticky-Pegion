"""Static independence check: shipped code must not depend on Mattermost services.

Usage: python branding/check_independence.py [--root PATH] [--allowlist PATH] [--dist PATH]
Exit codes: 0 clean, 1 hits or unused allowlist entries, 2 usage/config error.
"""
import argparse
import collections
import fnmatch
import os
import re
import sys
from pathlib import Path

Hit = collections.namedtuple('Hit', 'path line rule match')
Entry = collections.namedtuple('Entry', 'line scope glob rule reason')

_GIPHY_KEY = 's0glxvzVg9azvPip' + 'KxcPLpXV0q1x1fVP'

RULES = {
    'egress': re.compile(
        r'latest\.mattermost\.com|cgr\.dev/mattermost|releases\.mattermost\.com'
        r'|pr-builds\.mattermost\.com|push[a-z-]*\.mattermost\.com'
        r'|hpns[a-z-]*\.mattermost\.com|notices\.mattermost\.com'
        r'|securityupdatecheck\.mattermost\.com'
        r'|(api|marketplace)\.integrations\.mattermost\.com'
        r'|customers\.mattermost\.com|portal\.[a-z.-]*cloud\.mattermost\.com'
        r'|community\.mattermost\.com/api|api\.github\.com/repos/mattermost/'
        r'|raw\.githubusercontent\.com/mattermost/|mattermost-cloud-preview-assets'
        r'|calls\.mattermost\.com'
        r'|matterlytics', re.I),
    'npm-git-dep': re.compile(
        r'^\s*"(?!(?:url|repository|homepage|bugs)")[^"]+"\s*:\s*"'
        r'(?:github:|git\+ssh://git@github\.com[:/]|git\+https://github\.com/'
        r'|git://github\.com/|https://github\.com/)?mattermost/[^"]*"',
        re.I | re.M),
    'uses-mattermost': re.compile(
        r'^\s*(?:-\s+)?uses:\s*["\']?(?:docker://(?:docker\.io/)?)?mattermost/',
        re.I | re.M),
    'huly': re.compile(r'huly\.io|hcengineering', re.I),
    'giphy-key': re.compile(re.escape(_GIPHY_KEY), re.I),
}
SCOPES = ('src', 'dist')

_CODE = [
    'server/*.go', 'workbench/server/*.go',
    'server/Makefile', 'server/build/*.mk', 'server/build/Dockerfile*',
    'webapp/channels/src/*', 'webapp/platform/*/src/*', 'webapp/workbench/src/*',
    'src/*', 'app/*', 'assets/base/*',
]
_PACKAGES = [
    'package.json', 'package-lock.json',
    'webapp/*package.json', 'webapp/*package-lock.json',
    'workbench/*package.json', 'workbench/*package-lock.json',
]
_WORKFLOWS = [
    '.github/workflows/*.yml', '.github/workflows/*.yaml',
    '.github/actions/*action.yml', '.github/actions/*action.yaml',
]
_EXCLUDE = [
    '*_test.go', '*.test.*', '*.spec.*', '*.snap', '*/__snapshots__/*',
    '*/__mocks__/*', '*/__fixtures__/*', '*/testdata/*', '*/test/*', '*/tests/*',
    '*/i18n/*', '*.md',
]
_PRUNE = ('.git', 'node_modules')
_DIST_RULES = {'egress', 'huly', 'giphy-key'}


class AllowlistError(Exception):
    pass


def _match(rel, globs):
    return any(fnmatch.fnmatchcase(rel, g) for g in globs)


def rules_for(rel):
    """Rules that apply to a repo-relative POSIX path in src mode (empty set: not scanned)."""
    if _match(rel, _EXCLUDE):
        return set()
    if _match(rel, _PACKAGES):
        return {'npm-git-dep'}
    if _match(rel, _WORKFLOWS):
        return {'uses-mattermost', 'egress'}
    if _match(rel, _CODE):
        return {'egress', 'huly', 'giphy-key'}
    return set()


def load_allowlist(path):
    entries = []
    seen = set()
    with open(path, 'rb') as f:
        raw = f.read().decode('utf-8', errors='replace')
    for n, line in enumerate(raw.split('\n'), 1):
        line = line.rstrip('\r')
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        fields = line.split('\t')
        if len(fields) != 4:
            raise AllowlistError('%s:%d: expected 4 tab-separated fields, got %d'
                                 % (path, n, len(fields)))
        scope, glob, rule, reason = (x.strip() for x in fields)
        if scope not in SCOPES:
            raise AllowlistError('%s:%d: unknown scope %r' % (path, n, scope))
        if rule not in RULES:
            raise AllowlistError('%s:%d: unknown rule %r' % (path, n, rule))
        if not glob:
            raise AllowlistError('%s:%d: blank path glob' % (path, n))
        if not reason:
            raise AllowlistError('%s:%d: blank reason' % (path, n))
        key = (scope, glob, rule)
        if key in seen:
            raise AllowlistError('%s:%d: duplicate entry %r' % (path, n, key))
        seen.add(key)
        entries.append(Entry(n, scope, glob, rule, reason))
    return entries


def scan_text(rel, text, rules):
    hits = []
    for rule in sorted(rules):
        for m in RULES[rule].finditer(text):
            start = m.start() + (len(m.group(0)) - len(m.group(0).lstrip()))
            line = text.count('\n', 0, start) + 1
            ctx = text[max(0, start - 40):m.end() + 40]
            ctx = ctx.replace('\r', '').replace('\n', ' ')
            hits.append(Hit(rel, line, rule, ctx))
    return hits


def _read(p):
    data = Path(p).read_bytes()
    if b'\0' in data[:8192]:
        return None
    return data.decode('utf-8', errors='replace')


def _walk(base):
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = [d for d in dirnames if d not in _PRUNE]
        for name in filenames:
            full = os.path.join(dirpath, name)
            yield full, Path(os.path.relpath(full, base)).as_posix()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--root')
    ap.add_argument('--allowlist')
    ap.add_argument('--dist')
    try:
        args = ap.parse_args(argv)
    except SystemExit as e:
        return 2 if e.code else 0

    root = Path(args.root) if args.root else Path(__file__).resolve().parent.parent
    if not root.is_dir():
        print('check_independence: root is not a directory: %s' % root)
        return 2
    root = root.resolve()

    if args.allowlist:
        al_path = Path(args.allowlist)
    else:
        al_path = root / 'branding' / 'independence_allowlist.tsv'
    entries = []
    if al_path.is_file():
        try:
            entries = load_allowlist(al_path)
        except AllowlistError as e:
            print('check_independence: bad allowlist: %s' % e)
            return 2
    elif args.allowlist:
        print('check_independence: allowlist not found: %s' % al_path)
        return 2

    scope = 'dist' if args.dist else 'src'
    files = []  # (full path, rel, rules)
    if args.dist:
        dist = Path(args.dist)
        if not dist.is_absolute():
            dist = root / dist
        if not dist.is_dir():
            print('check_independence: dist dir not found: %s' % dist)
            return 2
        dist = dist.resolve()
        for full, rel in _walk(dist):
            if fnmatch.fnmatchcase(rel, '*.map'):
                continue
            try:
                rel = Path(full).relative_to(root).as_posix()
            except ValueError:
                pass
            files.append((full, rel, _DIST_RULES))
    else:
        for full, rel in _walk(root):
            rules = rules_for(rel)
            if rules:
                files.append((full, rel, rules))

    entries = [e for e in entries if e.scope == scope]
    used = set()
    hits = []
    scanned = 0
    for full, rel, rules in files:
        try:
            text = _read(full)
        except OSError:
            continue
        if text is None:
            continue
        scanned += 1
        for h in scan_text(rel, text, rules):
            allowed = [e for e in entries
                       if e.rule == h.rule and fnmatch.fnmatchcase(rel, e.glob)]
            if allowed:
                used.update(e.line for e in allowed)
            else:
                hits.append(h)
    if scanned == 0:
        print('check_independence: no files scanned (scope %s)' % scope)
        return 2

    unused = [e for e in entries if e.line not in used]
    for h in sorted(hits):
        print('%s:%d: [%s] %s' % (h.path, h.line, h.rule, h.match))
    for e in unused:
        print('unused allowlist entry line %d: %s %s' % (e.line, e.glob, e.rule))
    if hits or unused:
        print('check_independence: FAILED (%d hits, %d unused)' % (len(hits), len(unused)))
        return 1
    print('check_independence: OK')
    return 0


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.exit(main())
