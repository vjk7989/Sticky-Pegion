#!/usr/bin/env python3
"""Rewrite the "Mattermost" product name to "Sticky Pigeon" in text surfaces.

Usage: rebrand_text.py MODE [--dry-run] [paths...]
       rebrand_text.py --check MODE [paths...]
       rebrand_text.py --selftest
MODE is one of: catalogs | source | literals | fonts. `catalogs` and `source`
are implemented. Python 3 stdlib only.

catalogs: webapp/channels/src/i18n/*.json (not en.json), server/i18n/*.json,
i18n/glossary/*.json. Flat {id: string} catalogs (also the mobile repo's) and
server lists of {id, translation[, description]} are both handled; only string
values of `translation` (or flat values) are touched, never ids or descriptions.
Glossaries only get the new "Sticky Pigeon" term.
"""
import argparse
import difflib
import io
import json
import re
import sys
from pathlib import Path

OLD, NEW = "Mattermost", "Sticky Pigeon"

# One list: phrases/tokens (plan section 4) that must keep the word "Mattermost".
# Each entry is (rule name, regex); a match protects every "Mattermost" inside it.
DENYLIST = [
    ("legal-inc", r"Mattermost,? Inc(?![A-Za-z0-9_])\.?"),
    ("license-name", r"Mattermost (?:MIT Compiled|Enterprise Edition \(EE\)) License(?![A-Za-z0-9_])"),
    ("eval-agreement", r"Mattermost Software Evaluation (?:Agreement|License)(?![A-Za-z0-9_])"),
    ("push-service", r"Mattermost (?:Hosted |Test )?Push Notification Service(?![A-Za-z0-9_])"),
    ("hpns-tpns", r"Mattermost (?:HPNS|TPNS)(?![A-Za-z0-9_])"),
    ("operated-service", r"Mattermost (?:Marketplace|Customer Portal|Support|Academy|Community|Forum|Security)(?![A-Za-z0-9_])"),
    ("plugin-name", r"Mattermost (?:(?:Agents|Playbooks|Calls|Boards|Copilot)|AI(?![A-Za-z0-9_]))"),
    ("x-header", r"X-Mattermost-[\w-]+"),
    ("session-header", r"Mattermost-(?:Session|Request)[\w-]*"),
    ("identifier", r"Mattermost[A-Z]\w*"),
    ("url-host", r"(?:https?://|www\.)?[\w.-]*(?:mattermost\.|Mattermost\.(?=[a-z]))[\w./?=&%#-]*"),
    ("npm-scope", r"@mattermost/[\w.-]*"),
    ("mattermost-redux", r"mattermost-redux"),
]
DENY_RE = [(n, re.compile(p)) for n, p in DENYLIST]

# Exact-id overrides for server lists of {id, translation}: the whole translation is replaced.
OVERRIDES = {"api.templates.email_footer_v2": "\u00a9 {{ .CurrentYear }} Sticky Pigeon"}

TOKEN_RE = re.compile(r'"(?:[^"\\]|\\.)*"|[{}\[\],:]|[^\s"{}\[\],:]+')
OLD_RE = re.compile(r"mattermost", re.I)


def protected_spans(text):
    spans = []
    for name, rx in DENY_RE:
        for m in rx.finditer(text):
            if m.end() > m.start():
                spans.append((m.start(), m.end(), name))
    return spans


def rule_for(text, pos, spans):
    for s, e, name in spans:
        if s <= pos < e:
            return name
    return None


def sub_text(text):
    """Replace unprotected 'Mattermost' in one string; return (new, count)."""
    spans = protected_spans(text)
    out, last, n = [], 0, 0
    for m in re.finditer(OLD, text):
        if rule_for(text, m.start(), spans):
            continue
        out.append(text[last:m.start()])
        out.append(NEW)
        last = m.end()
        n += 1
    out.append(text[last:])
    return "".join(out), n


def translatable_strings(raw):
    """Yield (start, end) of raw string tokens (quotes included) that are translations."""
    stack = []  # [kind, last_key, expect_key]
    for m in TOKEN_RE.finditer(raw):
        t = m.group()
        if t in "{[" and len(t) == 1:
            stack.append(["o" if t == "{" else "a", None, t == "{"])
        elif t in "}]" and len(t) == 1:
            stack.pop()
        elif t == ",":
            if stack and stack[-1][0] == "o":
                stack[-1][2] = True
        elif t == ":":
            if stack:
                stack[-1][2] = False
        elif t.startswith('"'):
            top = stack[-1] if stack else None
            if top and top[0] == "o" and top[2]:
                top[1] = json.loads(t)
            elif top:
                flat = len(stack) == 1 and top[0] == "o"
                if flat or any(s[1] == "translation" for s in stack if s[0] == "o"):
                    yield m.start(), m.end()


def rebrand_catalog(raw):
    """Return (new_raw, count)."""
    for oid, tr in OVERRIDES.items():
        rx = re.compile(r'("id":\s*"' + re.escape(oid) + r'",\s*"translation":\s*)"(?:[^"\\]|\\.)*"')
        raw = rx.sub(lambda m: m.group(1) + json.dumps(tr, ensure_ascii=False), raw)
    out, last, n = [], 0, 0
    for s, e in translatable_strings(raw):
        new, c = sub_text(raw[s:e])
        if c:
            out.append(raw[last:s])
            out.append(new)
            last = e
            n += c
    out.append(raw[last:])
    return "".join(out), n


def add_glossary_term(raw, name):
    """Add the Sticky Pigeon term after the Mattermost term, copying its shape."""
    data = json.loads(raw)
    if NEW in data:
        return raw, 0
    nl = "\r\n" if "\r\n" in raw else "\n"
    km = re.search(r'^([ \t]*)"Mattermost"[ \t]*:\s*', raw, re.M)
    if km:
        indent = km.group(1)
        ins = km.end() + json.JSONDecoder().raw_decode(raw, km.end())[1] - km.end()
        prefix, suffix, lead = raw[:ins] + ",", raw[ins:], nl
    else:
        om = re.match(r'\s*\{[ \t]*\r?\n?', raw)
        km = re.match(r'[ \t]*', raw[om.end():]) if om else None
        indent = km.group(0) if km else "  "
        prefix, suffix, lead = raw[:om.end()] if om else "{", raw[om.end():] if om else raw, ""
    if name == "en":
        body = {"definition": "Product name of this application.", "partOfSpeech": "noun", "doNotTranslate": True}
    else:
        body = {"target": NEW}
    block = nl.join(json.dumps({NEW: body}, indent=len(indent) or 2, ensure_ascii=False).split("\n")[1:-1])
    if km is not None and raw[:0] == "" and lead == "":
        return prefix + block + ("," if json.loads(raw) else "") + nl + suffix, 1
    return prefix + lead + block + suffix, 1


# source mode: only the text of defaultMessage string literals (ts/tsx/js/jsx).
SRC_DIRS = ["webapp/channels/src", "webapp/platform/shared/src", "webapp/platform/components/src"]
SRC_EXT = {".ts", ".tsx", ".js", ".jsx"}
SRC_SKIP_PARTS = {"__tests__", "tests", "i18n", "node_modules"}
STR = r"""'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\$]|\\.|\$(?!\{))*`"""
# group 1: key + separator, group 2: the string literal(s) joined by `+`
DEFMSG_RE = re.compile(
    r"""((?<![\w$.])(?:defaultMessage|'defaultMessage'|"defaultMessage")\s*[:=]\s*\{?\s*)"""
    r"((?:" + STR + r")(?:\s*\+\s*(?:" + STR + r"))*)"
)
STR_RE = re.compile(STR)


def comment_spans(raw):
    """(start, end) of // and /* */ comments; string-aware ('', "", `` )."""
    spans, i, n = [], 0, len(raw)
    while i < n:
        c = raw[i]
        if c in "'\"`":
            j = i + 1
            while j < n and raw[j] != c and (c == "`" or raw[j] != "\n"):
                j += 2 if raw[j] == "\\" else 1
            i = j + 1
        elif raw.startswith("//", i):
            j = raw.find("\n", i)
            j = n if j < 0 else j
            spans.append((i, j))
            i = j
        elif raw.startswith("/*", i):
            j = raw.find("*/", i + 2)
            j = n if j < 0 else j + 2
            spans.append((i, j))
            i = j
        else:
            i += 1
    return spans


def defmsg_matches(raw):
    spans = comment_spans(raw)
    return [m for m in DEFMSG_RE.finditer(raw) if not any(s <= m.start() < e for s, e in spans)]


def source_files(root):
    out = []
    for d in SRC_DIRS:
        out += walk_source(root / d)
    return out


def walk_source(base):
    out = []
    for p in sorted(base.rglob("*")):
        if p.suffix not in SRC_EXT or not p.is_file() or ".test." in p.name or p.name.endswith(".d.ts"):
            continue
        if SRC_SKIP_PARTS & set(p.relative_to(base).parts[:-1]):
            continue
        out.append(p)
    return out


def rebrand_source(raw):
    """Return (new_raw, count) rewriting only defaultMessage literal text."""
    n, out, last = 0, [], 0

    def lit(m):
        nonlocal n
        new, c = sub_text(m.group())
        n += c
        return new

    for m in defmsg_matches(raw):
        out.append(raw[last:m.start(2)])
        out.append(STR_RE.sub(lit, m.group(2)))
        last = m.end(2)
    out.append(raw[last:])
    return "".join(out), n


def source_paths(paths, root):
    if not paths:
        return source_files(root)
    out = []
    for p in map(Path, paths):
        out += walk_source(p) if p.is_dir() else [p]
    return out


def run_source(paths, dry, root):
    total, files = 0, 0
    for p in source_paths(paths, root):
        raw = read(p)
        new, n = rebrand_source(raw)
        if new == raw:
            continue
        total += n
        files += 1
        if dry:
            sys.stdout.writelines(difflib.unified_diff(raw.splitlines(True), new.splitlines(True), str(p), str(p), n=0))
        else:
            with open(p, "w", encoding="utf-8", newline="") as f:
                f.write(new)
    print(f"replacements: {total} in {files} files")


def run_check_source(paths, root):
    rules, bad = {}, 0
    for p in source_paths(paths, root):
        for m in defmsg_matches(read(p)):
            text = m.group(2)
            spans = protected_spans(text)
            for mm in OLD_RE.finditer(text):
                rule = "lowercase" if mm.group() == "mattermost" else (rule_for(text, mm.start(), spans) or "NOT DENYLISTED")
                rules.setdefault(rule, []).append((p, text[max(0, mm.start() - 20): mm.end() + 30]))
    for rule, items in sorted(rules.items()):
        print(f"{rule}: {len(items)}")
        if rule == "NOT DENYLISTED":
            bad = 1
            for p, ctx in items:
                print(f"  {p}: {ctx}")
    print("check:", "FAIL" if bad else "ok")
    return bad


def default_files(root):
    files = [p for p in sorted((root / "webapp/channels/src/i18n").glob("*.json")) if p.name != "en.json"]
    files += sorted((root / "server/i18n").glob("*.json"))
    files += sorted((root / "i18n/glossary").glob("*.json"))
    return files


def expand(paths, root):
    if not paths:
        return default_files(root)
    out = []
    for p in map(Path, paths):
        out += sorted(p.glob("*.json")) if p.is_dir() else [p]
    return out


def is_glossary(p):
    return p.parent.name == "glossary"


def read(p):
    with open(p, encoding="utf-8", newline="") as f:
        return f.read()


def process(p):
    raw = read(p)
    before = json.loads(raw)
    if is_glossary(p):
        new, n = add_glossary_term(raw, p.stem)
    else:
        new, n = rebrand_catalog(raw)
    after = json.loads(new)
    if is_glossary(p):
        assert list(after)[: len(before)] == list(before) or NEW in after
    else:
        assert json.dumps(before, ensure_ascii=False).count(OLD) >= json.dumps(after, ensure_ascii=False).count(OLD)
        if isinstance(before, list):
            assert [x["id"] for x in before] == [x["id"] for x in after]
        else:
            assert list(before) == list(after)
    return raw, new, n


def run_catalogs(paths, dry, root):
    total = {}
    for p in expand(paths, root):
        raw, new, n = process(p)
        area = "glossary" if is_glossary(p) else ("server" if "server" in p.parts and "i18n" in p.parts and "channels" not in p.parts else "webapp/other")
        total[area] = total.get(area, 0) + n
        if new == raw:
            continue
        if dry:
            sys.stdout.writelines(difflib.unified_diff(raw.splitlines(True), new.splitlines(True), str(p), str(p), n=0))
        else:
            with open(p, "w", encoding="utf-8", newline="") as f:
                f.write(new)
    print("replacements/additions:", total)


def run_check(paths, root):
    rules = {}
    for p in expand(paths, root):
        raw = read(p)
        data = json.loads(raw)
        if is_glossary(p):
            continue
        for s, e in translatable_strings(raw):
            text = raw[s:e]
            spans = protected_spans(text)
            for m in OLD_RE.finditer(text):
                if m.group() == "mattermost":
                    rule = "lowercase"
                else:
                    rule = rule_for(text, m.start(), spans) or "NOT DENYLISTED"
                rules.setdefault(rule, []).append((p, text[max(0, m.start() - 20): m.end() + 30]))
    bad = rules.get("NOT DENYLISTED", [])
    for rule, items in sorted(rules.items()):
        print(f"{rule}: {len(items)}")
        if rule == "NOT DENYLISTED":
            for p, ctx in items:
                print(f"  {p}: {ctx}")
    print("check:", "FAIL" if bad else "ok")
    return 1 if bad else 0


def selftest():
    cases = [
        ("Welcome to Mattermost", "Welcome to Sticky Pigeon"),
        ("Mattermostin asetukset", "Sticky Pigeonin asetukset"),
        ("(c) Mattermost, Inc. and Mattermost Inc", "(c) Mattermost, Inc. and Mattermost Inc"),
        ("Mattermost MIT Compiled License", "Mattermost MIT Compiled License"),
        ("Mattermost Enterprise Edition (EE) License", "Mattermost Enterprise Edition (EE) License"),
        ("Mattermost Software Evaluation Agreement", "Mattermost Software Evaluation Agreement"),
        ("Mattermost Hosted Push Notification Service\b", "Mattermost Hosted Push Notification Service\b"),
        ("Mattermost Test Push Notification Service\b", "Mattermost Test Push Notification Service\b"),
        ("Mattermost Push Notification Service\b", "Mattermost Push Notification Service\b"),
        ("Mattermost Marketplace and Mattermost Customer Portal", "Mattermost Marketplace and Mattermost Customer Portal"),
        ("Mattermost Support, Academy, Community, Forum, Security", "Mattermost Support, Academy, Community, Forum, Security"),
        ("Mattermost Playbooks and Mattermost Calls", "Mattermost Playbooks and Mattermost Calls"),
        ("Mattermost Agents Boards Copilot AI", "Mattermost Agents Boards Copilot AI"),
        ("Download Mattermost Apps", "Download Sticky Pigeon Apps"),
        ("X-Mattermost-Token header", "X-Mattermost-Token header"),
        ("Mattermost-Session-Id", "Mattermost-Session-Id"),
        ("MattermostBot and Mattermost", "MattermostBot and Sticky Pigeon"),
        ("see https://docs.mattermost.com/a?b=1 or Mattermost.", "see https://docs.mattermost.com/a?b=1 or Sticky Pigeon."),
        ("@mattermost/types and mattermost-redux", "@mattermost/types and mattermost-redux"),
        ("lowercase mattermost stays", "lowercase mattermost stays"),
        ("Mattermost Cloud", "Sticky Pigeon Cloud"),
    ]
    for src, exp in cases:
        got, _ = sub_text(src)
        assert got == exp, (src, got, exp)
        assert sub_text(got)[0] == got, ("not idempotent", src)
    flat = '{\n    "Mattermost": "Hi Mattermost \\u00e9 \\"q\\"",\n    "b": "x"\n}\n'
    new, n = rebrand_catalog(flat)
    assert new == '{\n    "Mattermost": "Hi Sticky Pigeon \\u00e9 \\"q\\"",\n    "b": "x"\n}\n' and n == 1, new
    srv = ('[\n\t{\n\t\t"id": "Mattermost.id",\n\t\t"translation": {\n\t\t\t"one": "Mattermost one",\n'
           '\t\t\t"other": "Mattermost many"\n\t\t},\n\t\t"description": "Mattermost desc"\n\t},\n'
           '\t{\n\t\t"id": "b",\n\t\t"translation": "Mattermost"\n\t}\n]\n')
    new, n = rebrand_catalog(srv)
    exp = srv.replace('one": "Mattermost', 'one": "Sticky Pigeon').replace('other": "Mattermost', 'other": "Sticky Pigeon').replace('"translation": "Mattermost"', '"translation": "Sticky Pigeon"')
    assert new == exp and n == 3, new
    assert rebrand_catalog(new) == (new, 0)
    json.loads(new)
    g, c = add_glossary_term('{\n  "Mattermost": {\n    "target": "Mattermost"\n  },\n  "X": {\n    "target": "X"\n  }\n}\n', "de")
    assert c == 1 and list(json.loads(g)) == ["Mattermost", NEW, "X"], g
    assert add_glossary_term(g, "de") == (g, 0)
    src_cases = [
        ("defaultMessage: 'Welcome to Mattermost',", "defaultMessage: 'Welcome to Sticky Pigeon',"),
        ('defaultMessage="Mattermost, Inc. and Mattermost"', 'defaultMessage="Mattermost, Inc. and Sticky Pigeon"'),
        ("defaultMessage={'Hi Mattermost'}", "defaultMessage={'Hi Sticky Pigeon'}"),
        ("defaultMessage: `About Mattermost`", "defaultMessage: `About Sticky Pigeon`"),
        ("defaultMessage:\n        'Multi Mattermost',", "defaultMessage:\n        'Multi Sticky Pigeon',"),
        ("defaultMessage: 'It\\'s Mattermost'", "defaultMessage: 'It\\'s Sticky Pigeon'"),
        ("defaultMessage: `Hi ${x} Mattermost`", "defaultMessage: `Hi ${x} Mattermost`"),
        ("id: 'Mattermost.id', description: 'Mattermost d', x: 'Mattermost'", "id: 'Mattermost.id', description: 'Mattermost d', x: 'Mattermost'"),
        ("// defaultMessage comment Mattermost\nconst a = 'Mattermost';", "// defaultMessage comment Mattermost\nconst a = 'Mattermost';"),
        ("defaultMessage: 'Mattermost Playbooks'", "defaultMessage: 'Mattermost Playbooks'"),
    ]
    for src, exp in src_cases:
        got, _ = rebrand_source(src)
        assert got == exp, (src, got, exp)
        assert rebrand_source(got)[0] == got
    print("selftest ok")


def main(argv=None):
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mode", nargs="?")
    ap.add_argument("paths", nargs="*")
    ap.add_argument("--check", metavar="MODE", choices=["catalogs", "source"])
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args(argv)
    root = Path(__file__).resolve().parent.parent
    if a.selftest:
        return selftest()
    if a.check:
        paths = ([a.mode] if a.mode else []) + a.paths
        return run_check_source(paths, root) if a.check == "source" else run_check(paths, root)
    if a.mode == "catalogs":
        return run_catalogs(a.paths, a.dry_run, root)
    if a.mode == "source":
        return run_source(a.paths, a.dry_run, root)
    if a.mode:
        ap.error(f"mode {a.mode} is not implemented (known: catalogs; planned: source, literals, fonts)")
    ap.error("mode required")


if __name__ == "__main__":
    sys.exit(main())
