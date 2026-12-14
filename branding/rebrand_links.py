#!/usr/bin/env python3
"""Rewrite mattermost.com links to the Sticky Pigeon placeholder base URL.

Usage: rebrand_links.py MODE [--base URL] [--dry-run] [paths...]
       rebrand_links.py --selftest
MODE is one of: go | ts | catalogs | templates. Python 3 stdlib only.
"""
import argparse
import difflib
import json
import posixpath
import re
import sys
from collections import Counter
from pathlib import Path
from urllib.parse import urlparse

DEFAULT_BASE = 'https://stickypigeon.example'
ROOT = Path(__file__).resolve().parent.parent
MODES = ('go', 'ts', 'catalogs', 'templates')

SUBS = {'docs', 'support', 'developers', 'api', 'forum', 'community',
        'community-daily', 'academy', 'forms', 'customers', 'integrations',
        'handbook'}

COMBINED = re.compile(
    r'(?:(?<![A-Za-z0-9._%+-])(?P<local>[A-Za-z0-9._%+-]+)@mattermost\.com(?![A-Za-z0-9_-]|\.[A-Za-z0-9_-])'
    r'|https?://(?P<host>[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)(?P<port>:\d+)?'
    r'(?P<rest>(?:[/?#][^\s\'"`<>\\)}]*)?))')
TRAIL = '.,;:!?*'

GO_MODEL_IMPORT = 'github.com/mattermost/mattermost/server/public/model'


class Ctx:
    def __init__(self, base=DEFAULT_BASE):
        self.base = base.rstrip('/')
        self.domain = urlparse(self.base).hostname or 'stickypigeon.example'
        self.skipped = Counter()


class Match:
    __slots__ = ('start', 'end', 'kind', 'val')

    def __init__(self, start, end, kind, val):
        self.start, self.end, self.kind, self.val = start, end, kind, val


def classify(host):
    """Return ('map', prefix) | ('skip', label) | ('unlisted', host) | None (not ours)."""
    h = host.lower()
    if h.endswith('mattermost.cloud'):
        return ('skip', 'mattermost.cloud')
    if h.endswith('mymattermost.com'):
        return ('skip', 'mymattermost.com')
    if h != 'mattermost.com' and not h.endswith('.mattermost.com'):
        return None
    if 'push' in h or h.startswith('hpns-'):
        return ('skip', 'push/hpns')
    if 'api.integrations' in h or 'marketplace.integrations' in h:
        return ('skip', 'api/marketplace.integrations')
    if h.startswith('portal.') and 'cloud' in h:
        return ('skip', 'portal cloud')
    if h.startswith('notices.'):
        return ('skip', 'notices')
    if 'securityupdatecheck' in h:
        return ('skip', 'securityupdatecheck')
    if 'testchips.cloud' in h:
        return ('skip', 'testchips.cloud')
    if h == 'test.mattermost.com' or h.endswith('.test.mattermost.com'):
        return ('skip', 'test.mattermost.com')
    if h in ('mattermost.com', 'www.mattermost.com'):
        return ('map', '')
    sub = h[:-len('.mattermost.com')]
    if sub in SUBS:
        return ('map', '/' + sub)
    return ('unlisted', h)


def find_matches(text, ctx):
    out = []
    for m in COMBINED.finditer(text):
        if m.group('local'):
            out.append(Match(m.start(), m.end(), 'email', m.group('local') + '@' + ctx.domain))
            continue
        c = classify(m.group('host'))
        if c is None:
            continue
        if c[0] == 'skip':
            ctx.skipped[c[1]] += 1
            continue
        if c[0] == 'unlisted':
            ctx.skipped['unlisted:' + c[1]] += 1
            continue
        if m.group('port'):
            ctx.skipped['unlisted:port'] += 1
            continue
        rest = m.group('rest') or ''
        stripped = rest.rstrip(TRAIL)
        end = m.end() - (len(rest) - len(stripped))
        out.append(Match(m.start(), end, 'url', c[1] + stripped))
    return out


def substitute(content, ms, repl):
    parts, pos = [], 0
    for m in ms:
        parts.append(content[pos:m.start])
        parts.append(repl(m))
        pos = m.end
    parts.append(content[pos:])
    return ''.join(parts)


def literal_repl(ctx):
    return lambda m: m.val if m.kind == 'email' else ctx.base + m.val


# ---------------------------------------------------------------- scanning

QUOTE_KW = {'return', 'case', 'throw', 'typeof', 'in', 'of', 'else', 'yield', 'await',
            'default', 'void', 'delete', 'from', 'import', 'extends'}


def scan(text, lang):
    """Yield string-literal tokens (kind, content_start, content_end, open_pos).

    kinds: dq, sq, bt (Go raw string), tt (TS template text segment).
    Comments are skipped.
    """
    n = len(text)
    toks = []

    def quote_ok(i):
        # A quote opens a string only after a punctuator/keyword that can precede an expression.
        j = i - 1
        while j >= 0 and text[j].isspace():
            j -= 1
        if j < 0:
            return True
        c = text[j]
        if c == '>':
            return text[j - 1:j] == '='
        if c.isalnum() or c in '_$':
            k = j
            while k >= 0 and (text[k].isalnum() or text[k] in '_$'):
                k -= 1
            return text[k + 1:j + 1] in QUOTE_KW
        return c in '=([{,:;?!&|+-*%~^'

    def code(i, in_brace):
        depth = 0
        while i < n:
            c = text[i]
            if c == '/' and i + 1 < n:
                d = text[i + 1]
                if d == '/' and text[i - 1:i] not in ('\\', ':'):
                    j = text.find('\n', i)
                    toks.append(('cm', i, n if j < 0 else j, i))
                    i = n if j < 0 else j
                    continue
                if d == '*':
                    j = text.find('*/', i + 2)
                    toks.append(('cm', i, n if j < 0 else j + 2, i))
                    i = n if j < 0 else j + 2
                    continue
            if c == '"' or c == "'":
                if lang == 'ts' and not quote_ok(i):
                    i += 1  # quote char in JSX text etc.
                    continue
                j = i + 1
                found = False
                while j < n:
                    ch = text[j]
                    if ch == '\\':
                        j += 2
                    elif ch == c:
                        found = True
                        break
                    elif ch == '\n':
                        break
                    else:
                        j += 1
                if found:
                    if not (lang == 'go' and c == "'"):
                        toks.append(('dq' if c == '"' else 'sq', i + 1, j, i))
                    i = j + 1
                else:
                    i += 1
                continue
            if c == '`':
                if lang == 'go':
                    j = text.find('`', i + 1)
                    if j < 0:
                        return n
                    toks.append(('bt', i + 1, j, i))
                    i = j + 1
                    continue
                j = i + 1
                seg = j
                while j < n:
                    ch = text[j]
                    if ch == '\\':
                        j += 2
                        continue
                    if ch == '`':
                        if j > seg:
                            toks.append(('tt', seg, j, i))
                        j += 1
                        break
                    if ch == '$' and text[j + 1:j + 2] == '{':
                        if j > seg:
                            toks.append(('tt', seg, j, i))
                        j = code(j + 2, True)
                        seg = j
                        continue
                    j += 1
                i = j
                continue
            if in_brace:
                if c == '{':
                    depth += 1
                elif c == '}':
                    if depth == 0:
                        return i + 1
                    depth -= 1
            i += 1
        return n

    code(0, False)
    return toks


def apply_edits(text, edits):
    edits.sort(key=lambda e: e[0])
    out, pos = [], 0
    for s, e, r in edits:
        assert s >= pos, 'overlapping edits'
        out.append(text[pos:s])
        out.append(r)
        pos = e
    out.append(text[pos:])
    return ''.join(out)


def lineno(text, pos):
    return text.count('\n', 0, pos) + 1


class Result:
    def __init__(self, text):
        self.text = text
        self.repl = 0
        self.manual = []        # line numbers
        self.needs_import = False


# ---------------------------------------------------------------- go

def go_dq(content, ms, in_model):
    if not any(m.kind == 'url' for m in ms):
        return '"' + substitute(content, ms, lambda m: m.val) + '"'
    ref = 'ProductLinkBase' if in_model else 'model.ProductLinkBase'
    parts, buf, pos = [], '', 0
    for m in ms:
        buf += content[pos:m.start]
        pos = m.end
        if m.kind == 'email':
            buf += m.val
            continue
        if buf:
            parts.append('"' + buf + '"')
        parts.append(ref)
        buf = m.val
    buf += content[pos:]
    if buf:
        parts.append('"' + buf + '"')
    return ' + '.join(parts)


def process_go(text, ctx):
    res = Result(text)
    pkg = re.search(r'^package\s+(\w+)', text, re.M)
    in_model = bool(pkg and pkg.group(1) == 'model')
    edits = []
    for kind, s, e, o in scan(text, 'go'):
        if kind == 'cm':
            continue
        content = text[s:e]
        ms = find_matches(content, ctx)
        if not ms:
            continue
        if kind == 'bt':
            for m in ms:
                if m.kind == 'url':
                    res.manual.append(lineno(text, s + m.start))
            ems = [m for m in ms if m.kind == 'email']
            if ems:
                edits.append((s, e, substitute(content, ems, lambda m: m.val)))
                res.repl += len(ems)
            continue
        edits.append((o, e + 1, go_dq(content, ms, in_model)))
        res.repl += len(ms)
    res.manual = sorted(set(res.manual))
    res.text = apply_edits(text, edits)
    if not in_model and 'model.ProductLinkBase' in res.text and res.repl:
        m = re.search(r'^[ \t]*(?:import\s+)?(?:(\w+)\s+)?"' + re.escape(GO_MODEL_IMPORT) + '"',
                      res.text, re.M)
        if not m or (m.group(1) and m.group(1) != 'model'):
            res.needs_import = True
    return res


# ---------------------------------------------------------------- ts

DM_RE = re.compile(r'defaultMessage[\'"]?\s*[:=]\s*\{?\s*$')
ATTR_RE = re.compile(r'[\w-]=$')
PLB = '${PRODUCT_LINK_BASE}'


def to_template(piece, quote):
    def f(m):
        s = m.group(0)
        if s == '`':
            return '\\`'
        if s == '$':
            return '\\$'
        if s == '\\' + quote:
            return quote
        return s
    return re.sub(r'\\.|`|\$(?=\{)', f, piece, flags=re.S)


def _gap_urls(text, a, b, res):
    # URLs in code outside any string/comment (e.g. JSX text) are reported, not rewritten.
    for m in find_matches(text[a:b], Ctx()):
        if m.kind == 'url':
            res.manual.append(lineno(text, a + m.start))


def process_ts(text, ctx):
    res = Result(text)
    edits = []
    lit = literal_repl(ctx)
    toks = scan(text, 'ts')
    covered = []
    for kind, s, e, o in toks:
        covered.append((o, e + 1 if kind in ('dq', 'sq') else e))
    pos = 0
    for a, b in sorted(covered):
        if a > pos:
            _gap_urls(text, pos, a, res)
        pos = max(pos, b)
    _gap_urls(text, pos, len(text), res)
    for kind, s, e, o in toks:
        if kind == 'cm':
            continue
        content = text[s:e]
        ms = find_matches(content, ctx)
        if not ms:
            continue
        ctxt = text[max(0, o - 80):o]
        is_dm = bool(DM_RE.search(ctxt))
        has_url = any(m.kind == 'url' for m in ms)
        res.repl += len(ms)
        if kind in ('dq', 'sq') and has_url and re.match(r'\s*:', text[e + 1:e + 40]) \
                and re.search(r'[{,]\s*$', ctxt):
            is_dm = True  # object key must stay a plain string
        if is_dm or not has_url:
            edits.append((s, e, substitute(content, ms, lit)))
            continue
        if kind == 'tt':
            edits.append((s, e, substitute(
                content, ms, lambda m: m.val if m.kind == 'email' else PLB + m.val)))
            continue
        if kind == 'bt':
            continue
        quote = '"' if kind == 'dq' else "'"
        pieces, pos = [], 0
        for m in ms:
            pieces.append(to_template(content[pos:m.start], quote))
            pieces.append(m.val if m.kind == 'email' else PLB + m.val)
            pos = m.end
        pieces.append(to_template(content[pos:], quote))
        tpl = '`' + ''.join(pieces) + '`'
        if ATTR_RE.search(ctxt):
            tpl = '{' + tpl + '}'
        edits.append((o, e + 1, tpl))
    res.manual = sorted(set(res.manual))
    res.text = apply_edits(text, edits)
    if 'PRODUCT_LINK_BASE' in res.text and res.repl and not _has_plb(res.text):
        res.needs_import = True
    return res


def _has_plb(t):
    return bool(re.search(r'\{[^}]*\bPRODUCT_LINK_BASE\b[^}]*\}\s*from', t) or
                re.search(r'import\s+PRODUCT_LINK_BASE\b', t) or
                re.search(r'(?:const|let|var)\s+PRODUCT_LINK_BASE\b', t))


# ---- ts import insertion

IMPORT_RE = re.compile(r"""^import\s(?:[^;'"]*?\sfrom\s+)?(['"])([^'"\n]+)\1;?[ \t]*(?=(?://[^\n]*|/\*[^\n]*?\*/)?[ \t]*\r?$)""", re.M)
PLB_IMPORT = "import {PRODUCT_LINK_BASE} from 'utils/constants';"
EXTERNAL_PREFIXES = ('@mattermost/', 'mattermost-redux/', 'components/', 'actions', 'selectors', 'stores',
                     'store', 'reducers')


def _import_rank(mod):
    """Group order from import/order config: external < @mattermost < redux < selectors.. < components < internal < sibling < parent."""
    if mod.startswith('..'):
        return 6
    if mod.startswith('.'):
        return 5
    if mod.startswith('@mattermost/'):
        return 1
    if mod.startswith('mattermost-redux/'):
        return 2
    if re.match(r'(selectors|actions|stores|store|reducers)(/|$)', mod):
        return 3
    if mod.startswith('components/'):
        return 3.5
    if re.match(r'types(/|$)', mod):
        return 4.5
    if mod.startswith(('react', 'lodash', 'classnames', 'redux', 'styled', 'moment', 'luxon')) or '/' not in mod and not mod.startswith(('utils', 'types')):
        return 0
    return 4


def _is_utils_constants(mod, rel):
    if mod == 'utils/constants':
        return True
    return mod.startswith('.') and posixpath.normpath(
        posixpath.join(posixpath.dirname(rel), mod)) == 'webapp/channels/src/utils/constants'


def ensure_import(text, rel, base=DEFAULT_BASE):
    """Make PRODUCT_LINK_BASE available: import from utils/constants in channels/src, else a local const."""
    if _has_plb(text) or 'PRODUCT_LINK_BASE' not in text:
        return text
    nl = '\r\n' if '\r\n' in text else '\n'
    ms = list(IMPORT_RE.finditer(text))
    local = not rel.startswith('webapp/channels/src/') or '/packages/mattermost-redux/' in rel
    if local:
        const = "const PRODUCT_LINK_BASE = '%s';" % base
        if ms:
            at = ms[-1].end()
            return text[:at] + nl + nl + const + text[at:]
        return const + nl + nl + text
    # merge into an existing value import from utils/constants
    for m in ms:
        if not _is_utils_constants(m.group(2), rel) or re.match(r'import\s+(type\b|\*)', m.group(0)):
            continue
        stmt = m.group(0)
        if '{' in stmt:
            if '\n' in stmt:
                # multi-line: add a trailing-comma entry on its own line
                inner = re.search(r'\{(.*?)\}', stmt, re.S)
                body = inner.group(1).rstrip()
                indent = re.search(r'\n([ \t]*)\S', inner.group(1)).group(1)
                body = body if body.endswith(',') else body + ','
                new = stmt[:inner.start()] + '{' + body + nl + indent + 'PRODUCT_LINK_BASE,' + nl + '}' + stmt[inner.end():]
            else:
                inner = re.search(r'\{\s*(.*?)\s*\}', stmt)
                names = inner.group(1)
                new = stmt[:inner.start()] + '{' + (names + ', ' if names else '') + 'PRODUCT_LINK_BASE}' + stmt[inner.end():]
        else:
            new = re.sub(r'^import\s+(\w+)', r'import \1, {PRODUCT_LINK_BASE}', stmt, count=1)
        return text[:m.start()] + new + text[m.end():]
    # new statement: after the last import in the 'internal' group, alphabetised, else a new group
    ranked = [(m, _import_rank(m.group(2))) for m in ms]
    same = [m for m, r in ranked if r == 4]
    stmt = PLB_IMPORT
    if same:
        after = [m for m in same if m.group(2).lower() < 'utils/constants']
        if after:
            at = after[-1].end()
            return text[:at] + nl + stmt + text[at:]
        at = same[0].start()
        return text[:at] + stmt + nl + text[at:]
    higher = [m for m, r in ranked if r > 4]  # types/ first, then siblings; a new group goes before them
    if higher:
        at = higher[0].start()
        return text[:at] + stmt + nl + nl + text[at:]
    if ms:
        at = ms[-1].end()
        return text[:at] + nl + nl + stmt + text[at:]
    m = re.search(r'^(?://[^\n]*\r?\n|\s)*', text)
    return text[:m.end()] + stmt + nl + nl + text[m.end():]


# ---------------------------------------------------------------- raw modes

def process_raw(text, ctx, check_json=False):
    res = Result(text)
    ms = find_matches(text, ctx)
    res.repl = len(ms)
    res.text = substitute(text, ms, literal_repl(ctx))
    if check_json and ms:
        json.loads(text)
        json.loads(res.text)
    return res


# ---------------------------------------------------------------- files

def skip_file(rel):
    rel = rel.replace('\\', '/')
    name = rel.rsplit('/', 1)[-1]
    if name.endswith('_test.go') or re.search(r'\.test\.[^/]+$', name):
        return True
    if '/tests/' in '/' + rel:
        return True
    if any(k in rel for k in ('testdata', 'storetest', 'searchtest')):
        return True
    if name == 'test_suite.go':
        return True
    if rel.endswith('webapp/channels/src/i18n/en.json'):
        return True
    for tail in ('cmd/mmctl/commands/sampledata_util.go', 'server/public/model/config.go',
                 'server/public/model/push_notification.go'):
        if rel == tail or rel.endswith('/' + tail):
            return True
    return False


def process(mode, text, ctx):
    if mode == 'go':
        return process_go(text, ctx)
    if mode == 'ts':
        return process_ts(text, ctx)
    return process_raw(text, ctx, check_json=(mode == 'catalogs'))


EXTS = {'go': ('.go',), 'ts': ('.ts', '.tsx', '.js', '.jsx'),
        'catalogs': ('.json',), 'templates': ('.html', '.mjml')}
DEFAULT_GLOBS = {
    'go': ['server/**/*.go'],
    'ts': ['webapp/channels/src/**/*.' + x for x in ('ts', 'tsx', 'js', 'jsx')] +
          ['webapp/platform/%s/src/**/*.%s' % (p, x)
           for p in ('shared', 'components') for x in ('ts', 'tsx')],
    'catalogs': ['webapp/channels/src/i18n/*.json', 'server/i18n/*.json'],  # webapp en.json is generated: skipped
    'templates': ['server/templates/*.html', 'server/templates/*.mjml'],
}
IGNORE_DIRS = {'node_modules', 'vendor', '.git'}


def collect(mode, paths):
    files = []
    if paths:
        for p in paths:
            pp = Path(p)
            if pp.is_dir():
                for x in sorted(pp.rglob('*')):
                    if x.suffix in EXTS[mode] and x.is_file():
                        files.append(x)
            else:
                files.append(pp)
    else:
        for g in DEFAULT_GLOBS[mode]:
            files.extend(sorted(ROOT.glob(g)))
    out, seen = [], set()
    for f in files:
        if IGNORE_DIRS & set(f.parts) or f in seen or not f.is_file():
            continue
        seen.add(f)
        out.append(f)
    return out


def relpath(f):
    try:
        return f.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return f.as_posix()


def run(mode, base, dry, paths):
    ctx = Ctx(base)
    scanned = changed = repl = unreadable = 0
    manual, needs = [], []
    for f in collect(mode, paths):
        rel = relpath(f)
        if skip_file(rel):
            continue
        try:
            with open(f, encoding='utf-8', newline='') as fh:
                text = fh.read()
        except (UnicodeDecodeError, OSError):
            unreadable += 1
            continue
        scanned += 1
        if 'mattermost.com' not in text:
            continue
        try:
            res = process(mode, text, ctx)
        except ValueError as ex:
            print('ERROR %s: %s' % (rel, ex), file=sys.stderr)
            continue
        manual.extend('%s:%d' % (rel, ln) for ln in res.manual)
        if res.needs_import and mode == 'ts' and res.text != text:
            res.text = ensure_import(res.text, rel, ctx.base)
            res.needs_import = False
        if res.needs_import:
            needs.append(rel)
        if res.text == text:
            continue
        changed += 1
        repl += res.repl
        if dry:
            for line in difflib.unified_diff(text.split('\n'), res.text.split('\n'),
                                             'a/' + rel, 'b/' + rel, lineterm=''):
                print(line)
        else:
            with open(f, 'w', encoding='utf-8', newline='') as fh:
                fh.write(res.text)
    for m in manual:
        print('MANUAL ' + m)
    for n in needs:
        print('NEEDS_IMPORT ' + n)
    print('== SUMMARY mode=%s%s base=%s ==' % (mode, ' (dry-run)' if dry else '', ctx.base))
    print('files scanned: %d, changed: %d, replacements: %d, MANUAL: %d, NEEDS_IMPORT: %d, unreadable: %d'
          % (scanned, changed, repl, len(manual), len(needs), unreadable))
    print('skipped/untouched hosts: ' + (', '.join(
        '%s=%d' % kv for kv in sorted(ctx.skipped.items())) or 'none'))
    return 0


# ---------------------------------------------------------------- selftest

def selftest():
    B = DEFAULT_BASE
    fails, count = [], 0

    def check(name, got, want):
        nonlocal count
        count += 1
        if got != want:
            fails.append('%s\n  got:  %r\n  want: %r' % (name, got, want))

    def case(name, mode, inp, out, repl=None, manual=None, needs=None):
        ctx = Ctx(B)
        r = process(mode, inp, ctx)
        check(name + ' [output]', r.text, out)
        if repl is not None:
            check(name + ' [repl]', r.repl, repl)
        if manual is not None:
            check(name + ' [manual]', r.manual, manual)
        if needs is not None:
            check(name + ' [needs_import]', r.needs_import, needs)
        r2 = process(mode, out, Ctx(B))
        check(name + ' [idempotent]', (r2.text, r2.repl), (out, 0))

    GP = 'package app\n\nimport "github.com/mattermost/mattermost/server/public/model"\n\n'
    GP_NOIMP = 'package app\n\n'

    # --- go mapping
    case('go whole docs', 'go', GP + 'x := "https://docs.mattermost.com/x"\n',
         GP + 'x := model.ProductLinkBase + "/docs/x"\n', 1, [], False)
    case('go bare', 'go', GP + 'x := "https://mattermost.com"\n',
         GP + 'x := model.ProductLinkBase\n', 1)
    case('go www+http', 'go', GP + 'x := "http://www.mattermost.com/a/b"\n',
         GP + 'x := model.ProductLinkBase + "/a/b"\n')
    case('go mid-string', 'go', GP + 'x := "see https://mattermost.com/a for"\n',
         GP + 'x := "see " + model.ProductLinkBase + "/a for"\n')
    case('go two urls', 'go', GP + 'x := "a https://mattermost.com/a b https://docs.mattermost.com/c d"\n',
         GP + 'x := "a " + model.ProductLinkBase + "/a b " + model.ProductLinkBase + "/docs/c d"\n', 2)
    case('go trailing dot', 'go', GP + 'x := "go to https://mattermost.com/a."\n',
         GP + 'x := "go to " + model.ProductLinkBase + "/a."\n')
    case('go trailing paren', 'go', GP + 'x := "(https://mattermost.com/a)"\n',
         GP + 'x := "(" + model.ProductLinkBase + "/a)"\n')
    case('go query fragment', 'go', GP + 'x := "https://support.mattermost.com/hc/a?b=1&c=2#frag"\n',
         GP + 'x := model.ProductLinkBase + "/support/hc/a?b=1&c=2#frag"\n')
    case('go sprintf', 'go', GP + 'x := fmt.Sprintf("https://api.mattermost.com/%s", id)\n',
         GP + 'x := fmt.Sprintf(model.ProductLinkBase + "/api/%s", id)\n')
    case('go escaped quote stops url', 'go', GP + 'x := "<a href=\\"https://mattermost.com/a\\">"\n',
         GP + 'x := "<a href=\\"" + model.ProductLinkBase + "/a\\">"\n')
    case('go email', 'go', GP + 'x := "help@mattermost.com"\n',
         GP + 'x := "help@stickypigeon.example"\n', 1)
    case('go email+url', 'go', GP + 'x := "mail a@mattermost.com or https://mattermost.com/z"\n',
         GP + 'x := "mail a@stickypigeon.example or " + model.ProductLinkBase + "/z"\n', 2)
    case('go in package model', 'go', 'package model\n\nconst X = "https://forum.mattermost.com/t"\n',
         'package model\n\nconst X = ProductLinkBase + "/forum/t"\n', 1, [], False)
    for sub in sorted(SUBS):
        case('go sub ' + sub, 'go', GP + 'x := "https://%s.mattermost.com/p"\n' % sub,
             GP + 'x := model.ProductLinkBase + "/%s/p"\n' % sub)
    case('go needs import', 'go', GP_NOIMP + 'x := "https://mattermost.com/a"\n',
         GP_NOIMP + 'x := model.ProductLinkBase + "/a"\n', 1, [], True)
    case('go aliased import', 'go',
         'package app\n\nimport mm "github.com/mattermost/mattermost/server/public/model"\n\nx := "https://mattermost.com/a"\n',
         'package app\n\nimport mm "github.com/mattermost/mattermost/server/public/model"\n\nx := model.ProductLinkBase + "/a"\n',
         1, [], True)
    case('go backtick manual', 'go', GP + 'x := `a\nhttps://mattermost.com/a`\n',
         GP + 'x := `a\nhttps://mattermost.com/a`\n', 0, [6], False)
    case('go backtick email only', 'go', GP + 'x := `mail a@mattermost.com`\n',
         GP + 'x := `mail a@stickypigeon.example`\n', 1, [])
    case('go rune literal ok', 'go', GP + "c := '\"'\nx := \"https://mattermost.com/a\"\n",
         GP + "c := '\"'\nx := model.ProductLinkBase + \"/a\"\n")
    # --- go comments
    case('go line comment', 'go', GP + '// see https://mattermost.com/a\n', GP + '// see https://mattermost.com/a\n', 0)
    case('go trailing comment', 'go', GP + 'x := 1 // https://mattermost.com/a\n', GP + 'x := 1 // https://mattermost.com/a\n', 0)
    case('go block comment', 'go', GP + '/*\n * https://mattermost.com/a\n * more\n */\nx := 1\n',
         GP + '/*\n * https://mattermost.com/a\n * more\n */\nx := 1\n', 0)
    case('go string with // in url', 'go', GP + 'x := "https://mattermost.com/a" // c\n',
         GP + 'x := model.ProductLinkBase + "/a" // c\n')

    # --- skip hosts
    skip_hosts = ['push.mattermost.com', 'push-test.mattermost.com', 'us.push.mattermost.com',
                  'global.push.mattermost.com', 'hpns-de.mattermost.com', 'api.integrations.mattermost.com',
                  'marketplace.integrations.mattermost.com', 'portal.test.cloud.mattermost.com',
                  'portal.internal.prod.cloud.mattermost.com', 'notices.mattermost.com',
                  'securityupdatecheck.mattermost.com', 'qa-release.test.mattermost.cloud',
                  'abc.cloud.mattermost.cloud', 'mymattermost.com', 'test.mattermost.com',
                  'testchips.cloud.mattermost.com', 'chat.mattermost.com',
                  'api.internal.test.cloud.mattermost.com', 'mattermost.example']
    for h in skip_hosts:
        s = GP + 'x := "https://%s/x"\n' % h
        case('skip host ' + h, 'go', s, s, 0)
    s = 'const a = "https://push.mattermost.com/x";\n'
    case('ts skip host', 'ts', s, s, 0)
    s = '{"a": "https://notices.mattermost.com/x"}\n'
    case('catalog skip host', 'catalogs', s, s, 0)

    # --- skip files
    for p in ['server/channels/app/a_test.go', 'webapp/channels/src/a.test.tsx', 'webapp/channels/src/a.test.ts',
              'webapp/channels/src/tests/helper.ts', 'server/channels/store/storetest/x.go',
              'server/channels/store/searchtest/x.go', 'server/channels/testdata/x.go',
              'server/channels/app/testdata/a.json', 'server/channels/api4/test_suite.go',
              'server/cmd/mmctl/commands/sampledata_util.go', 'server/public/model/config.go',
              'server/public/model/push_notification.go']:
        check('skip file ' + p, skip_file(p), True)
    for p in ['server/channels/app/a.go', 'server/public/model/config_other.go', 'webapp/channels/src/a.tsx',
              'server/public/model/user.go', 'webapp/channels/src/contest.tsx']:
        check('keep file ' + p, skip_file(p), False)

    # --- ts
    TI = "import {PRODUCT_LINK_BASE} from 'utils/constants';\n"
    case('ts whole sq', 'ts', "const a = 'https://mattermost.com/x';\n",
         'const a = `${PRODUCT_LINK_BASE}/x`;\n', 1, None, True)
    case('ts whole dq sub', 'ts', 'const a = "https://docs.mattermost.com/a?b=1#c";\n',
         'const a = `${PRODUCT_LINK_BASE}/docs/a?b=1#c`;\n')
    case('ts import present', 'ts', TI + "const a = 'https://mattermost.com/x';\n",
         TI + 'const a = `${PRODUCT_LINK_BASE}/x`;\n', 1, None, False)
    case('ts multiline import present', 'ts',
         "import {\n    A,\n    PRODUCT_LINK_BASE,\n} from 'utils/constants';\nconst a = 'https://mattermost.com/x';\n",
         "import {\n    A,\n    PRODUCT_LINK_BASE,\n} from 'utils/constants';\nconst a = `${PRODUCT_LINK_BASE}/x`;\n",
         1, None, False)
    case('ts partial', 'ts', "const a = 'Visit https://mattermost.com/a. Thanks';\n",
         'const a = `Visit ${PRODUCT_LINK_BASE}/a. Thanks`;\n')
    case('ts partial quote unescape', 'ts', "const a = 'it\\'s https://mattermost.com/a';\n",
         "const a = `it's ${PRODUCT_LINK_BASE}/a`;\n")
    case('ts partial escapes backtick', 'ts', 'const a = "use ` https://mattermost.com/a ${x}";\n',
         'const a = `use \\` ${PRODUCT_LINK_BASE}/a \\${x}`;\n')
    case('ts trailing paren', 'ts', "const a = '(https://mattermost.com/a)';\n",
         'const a = `(${PRODUCT_LINK_BASE}/a)`;\n')
    case('ts template', 'ts', 'const a = `https://docs.mattermost.com/${id}/x`;\n',
         'const a = `${PRODUCT_LINK_BASE}/docs/${id}/x`;\n', 1, None, True)
    case('ts template nested', 'ts', 'const a = `x ${f(`https://mattermost.com/n`)} y https://mattermost.com/m`;\n',
         'const a = `x ${f(`${PRODUCT_LINK_BASE}/n`)} y ${PRODUCT_LINK_BASE}/m`;\n', 2)
    case('ts jsx href sq', 'ts', "<a href='https://mattermost.com/x'>t</a>\n",
         '<a href={`${PRODUCT_LINK_BASE}/x`}>t</a>\n', 1, None, True)
    case('ts jsx href dq', 'ts', '<a href="https://support.mattermost.com/x">t</a>\n',
         '<a href={`${PRODUCT_LINK_BASE}/support/x`}>t</a>\n')
    case('ts jsx href partial', 'ts', '<a href="https://mattermost.com/x" title="a https://mattermost.com/y b">t</a>\n',
         '<a href={`${PRODUCT_LINK_BASE}/x`} title={`a ${PRODUCT_LINK_BASE}/y b`}>t</a>\n')
    case('ts defaultMessage', 'ts', "const m = {id: 'a', defaultMessage: 'See https://docs.mattermost.com/x.'};\n",
         "const m = {id: 'a', defaultMessage: 'See https://stickypigeon.example/docs/x.'};\n", 1, None, False)
    case('ts formatMessage', 'ts', "formatMessage({id: 'a', defaultMessage:\"Go (https://mattermost.com/p)\"})\n",
         "formatMessage({id: 'a', defaultMessage:\"Go (https://stickypigeon.example/p)\"})\n")
    case('ts defaultMessage newline', 'ts', "defaultMessage:\n    'https://mattermost.com/p',\n",
         "defaultMessage:\n    'https://stickypigeon.example/p',\n")
    case('ts defaultMessage jsx attr', 'ts', '<FormattedMessage defaultMessage="a https://mattermost.com/p"/>\n',
         '<FormattedMessage defaultMessage="a https://stickypigeon.example/p"/>\n')
    case('ts defaultMessage template', 'ts', 'defaultMessage: `a https://mattermost.com/p`,\n',
         'defaultMessage: `a https://stickypigeon.example/p`,\n')
    case('ts email', 'ts', "const e = 'support@mattermost.com';\n",
         "const e = 'support@stickypigeon.example';\n", 1, None, False)
    case('ts line comment', 'ts', "// 'https://mattermost.com/x'\nconst a = 1;\n",
         "// 'https://mattermost.com/x'\nconst a = 1;\n", 0)
    case('ts block comment', 'ts', "/**\n * https://mattermost.com/x\n */\nconst a = 1;\n",
         "/**\n * https://mattermost.com/x\n */\nconst a = 1;\n", 0)
    case('ts jsx comment', 'ts', "{/* 'https://mattermost.com/x' */}\n", "{/* 'https://mattermost.com/x' */}\n", 0)
    case('ts apostrophe in jsx text', 'ts', "<p>Don't use 'a' https://mattermost.com/x</p>\n",
         "<p>Don't use 'a' https://mattermost.com/x</p>\n", 0)
    case('ts string with // in url then comment', 'ts', "const a = 'https://mattermost.com/x'; // c\n",
         'const a = `${PRODUCT_LINK_BASE}/x`; // c\n')
    case('email before CJK', 'templates', 'a support@mattermost.com\uc5d0 b\n', 'a support@stickypigeon.example\uc5d0 b\n', 1)
    case('ts www', 'ts', "const a = 'https://www.mattermost.com/x';\n",
         'const a = `${PRODUCT_LINK_BASE}/x`;\n')

    # --- catalogs
    cat_in = ('{\n  "a.b": "See https://docs.mattermost.com/x.\\n Visit h\u00e9llo \u2192 '
              'https://mattermost.com/y?z=1#f, ok \u4e2d\u6587 \\"https://mattermost.com/q\\"",\n'
              '  "c": "{count, plural, one {see https://mattermost.com/one} other {https://support.mattermost.com/two}}",\n'
              '  "d": {"one": "[doc](https://docs.mattermost.com/d) mail a@mattermost.com", "other": "x"},\n'
              '  "e": "https://push.mattermost.com/keep"\n}\n')
    cat_out = ('{\n  "a.b": "See %s/docs/x.\\n Visit h\u00e9llo \u2192 '
               '%s/y?z=1#f, ok \u4e2d\u6587 \\"%s/q\\"",\n'
               '  "c": "{count, plural, one {see %s/one} other {%s/support/two}}",\n'
               '  "d": {"one": "[doc](%s/docs/d) mail a@stickypigeon.example", "other": "x"},\n'
               '  "e": "https://push.mattermost.com/keep"\n}\n') % ((B,) * 3 + (B, B, B))
    case('catalog', 'catalogs', cat_in, cat_out, 7, None, False)
    check('catalog json ok', list(json.loads(cat_out).keys()), list(json.loads(cat_in).keys()))
    check('catalog trailing newline', cat_out.endswith('}\n'), True)
    check('catalog unicode raw', '\u4e2d\u6587' in cat_out and '\\u' not in cat_out, True)
    r = process('catalogs', cat_in, Ctx(B))
    check('catalog structure', json.loads(r.text)['d'].keys(), json.loads(cat_in)['d'].keys())

    # --- templates
    case('templates', 'templates',
         '<a href="https://mattermost.com/x?a=1&amp;b=2">https://docs.mattermost.com</a> <b>help@mattermost.com</b>\n'
         '<a href="https://push.mattermost.com">p</a>\n',
         '<a href="%s/x?a=1&amp;b=2">%s/docs</a> <b>help@stickypigeon.example</b>\n'
         '<a href="https://push.mattermost.com">p</a>\n' % (B, B), 3)

    # --- custom base
    r = process('templates', 'https://docs.mattermost.com/a x@mattermost.com\n', Ctx('https://foo.test/'))
    check('custom base', r.text, 'https://foo.test/docs/a x@foo.test\n')
    r = process('go', GP + 'x := "https://mattermost.com/a"\n', Ctx('https://foo.test/'))
    check('custom base go', r.text, GP + 'x := model.ProductLinkBase + "/a"\n')

    # --- skip counters
    c = Ctx(B)
    process('go', GP + 'a := "https://push.mattermost.com/x"\nb := "https://chat.mattermost.com"\n', c)
    check('skip counters', (c.skipped['push/hpns'], c.skipped['unlisted:chat.mattermost.com']), (1, 1))

    # --- scanner robustness
    case('ts regex with quote', 'ts', "const r = /['\"]/;\nconst a = 'https://mattermost.com/x';\n",
         "const r = /['\"]/;\nconst a = `${PRODUCT_LINK_BASE}/x`;\n")

    # --- ts import insertion
    CH = 'webapp/channels/src/components/x/y.tsx'
    use = 'const a = `${PRODUCT_LINK_BASE}/x`;\n'
    imp = [
        ('import new group', "import React from 'react';\n\nimport {A} from './a';\n\n" + use,
         "import React from 'react';\n\nimport {PRODUCT_LINK_BASE} from 'utils/constants';\n\nimport {A} from './a';\n\n" + use, CH),
        ('import merge single', "import {A} from 'utils/constants';\n" + use,
         "import {A, PRODUCT_LINK_BASE} from 'utils/constants';\n" + use, CH),
        ('import merge multi', "import {\n    A,\n    B,\n} from 'utils/constants';\n" + use,
         "import {\n    A,\n    B,\n    PRODUCT_LINK_BASE,\n} from 'utils/constants';\n" + use, CH),
        ('import merge default', "import Constants from 'utils/constants';\n" + use,
         "import Constants, {PRODUCT_LINK_BASE} from 'utils/constants';\n" + use, CH),
        ('import sorted into utils group', "import {A} from 'utils/a';\nimport {Z} from 'utils/z';\n" + use,
         "import {A} from 'utils/a';\nimport {PRODUCT_LINK_BASE} from 'utils/constants';\nimport {Z} from 'utils/z';\n" + use, CH),
        ('import after last when none higher', "import React from 'react';\n" + use,
         "import React from 'react';\n\nimport {PRODUCT_LINK_BASE} from 'utils/constants';\n" + use, CH),
        ('import already present', "import {PRODUCT_LINK_BASE} from 'utils/constants';\n" + use,
         "import {PRODUCT_LINK_BASE} from 'utils/constants';\n" + use, CH),
        ('import crlf', "import {A} from 'utils/constants';\r\n" + use.replace('\n', '\r\n'),
         "import {A, PRODUCT_LINK_BASE} from 'utils/constants';\r\n" + use.replace('\n', '\r\n'), CH),
        ('import types group after utils', "import {A} from 'utils/a';\n\nimport type {S} from 'types/store';\n" + use,
         "import {A} from 'utils/a';\nimport {PRODUCT_LINK_BASE} from 'utils/constants';\n\nimport type {S} from 'types/store';\n" + use, CH),
        ('import types only -> new group before', "import type {S} from 'types/store';\n" + use,
         "import {PRODUCT_LINK_BASE} from 'utils/constants';\n\nimport type {S} from 'types/store';\n" + use, CH),
        ('import merge relative ./constants', "import {LicenseLinks} from './constants';\n" + use,
         "import {LicenseLinks, PRODUCT_LINK_BASE} from './constants';\n" + use, 'webapp/channels/src/utils/z.ts'),
        ('import namespace gets named import', "import * as C from 'utils/constants';\n" + use,
         "import {PRODUCT_LINK_BASE} from 'utils/constants';\nimport * as C from 'utils/constants';\n" + use, CH),
        ('import merge with trailing comment', "import {A} from 'utils/constants'; // eslint-disable-line\n" + use,
         "import {A, PRODUCT_LINK_BASE} from 'utils/constants'; // eslint-disable-line\n" + use, CH),
        ('import merge with block comment', "import {A} from 'utils/constants'; /* c */\n" + use,
         "import {A, PRODUCT_LINK_BASE} from 'utils/constants'; /* c */\n" + use, CH),
        ('redux local const', "import {A} from 'x/y';\n" + use,
         "import {A} from 'x/y';\n\nconst PRODUCT_LINK_BASE = '%s';\n" % B + use,
         'webapp/channels/src/packages/mattermost-redux/src/a.ts'),
    ]
    for name, inp, want, rel in imp:
        check(name, ensure_import(inp, rel, B), want)

    for f in fails:
        print('FAIL ' + f)
    print('selftest: %d checks, %d failed' % (count, len(fails)))
    return 1 if fails else 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('mode', nargs='?', choices=MODES)
    ap.add_argument('paths', nargs='*')
    ap.add_argument('--base', default=DEFAULT_BASE)
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--selftest', action='store_true')
    a = ap.parse_args(argv)
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding='utf-8', errors='replace')
        except AttributeError:
            pass
    if a.selftest:
        return selftest()
    if not a.mode:
        ap.error('MODE required')
    return run(a.mode, a.base, a.dry_run, a.paths)


if __name__ == '__main__':
    sys.exit(main())
