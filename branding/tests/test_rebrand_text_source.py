"""Independent edge-case tests for branding/rebrand_text.py `source` mode (I2), stdlib unittest.

Run from the repo root:
    python -m unittest branding.tests.test_rebrand_text_source -v

Drives rebrand_source()/source_files() in memory, the CLI on temp files under
G:/saas-run/.tmp-tw3 (created and removed here), and read-only assertions about
the real repo compared against the pre-rebrand base (the repo's root commit),
so they hold whether or not I2 is committed.
"""
import importlib.util
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SCRIPT = os.path.join(ROOT, "branding", "rebrand_text.py")
TMP_BASE = os.environ.get("REBRAND_TEXT_SOURCE_TMP", "G:/saas-run/.tmp-tw3")
OLD, NEW = "Mattermost", "Sticky Pigeon"


def load_module():
    spec = importlib.util.spec_from_file_location("rebrand_text_source_under_test", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


RT = load_module()


def src(s):
    return RT.rebrand_source(s)


def run_cli(*args):
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    return subprocess.run([sys.executable, SCRIPT, *args], capture_output=True, text=True,
                          encoding="utf-8", env=env, cwd=ROOT)


def git(*args, raw=False):
    r = subprocess.run(["git", "-c", "core.quotepath=off", *args], capture_output=True, cwd=ROOT)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf-8", "replace"))
    return r.stdout if raw else r.stdout.decode("utf-8")


# --------------------------------------------------------------------------
# rebrand_source() in memory
# --------------------------------------------------------------------------
class SourceRewrite(unittest.TestCase):
    def rw(self, s, want, count=None):
        got, n = src(s)
        self.assertEqual(got, want)
        if count is not None:
            self.assertEqual(n, count)
        self.assertEqual(src(got), (got, 0), "not idempotent")

    def keep(self, s):
        self.assertEqual(src(s), (s, 0))

    # literal forms (AC: '…', "…", ={'…'}, JSX attr, template w/o ${}, next line)
    def test_object_single_quote(self):
        self.rw("defaultMessage: 'Welcome to Mattermost',", "defaultMessage: 'Welcome to Sticky Pigeon',", 1)

    def test_object_double_quote(self):
        self.rw('defaultMessage: "Welcome to Mattermost",', 'defaultMessage: "Welcome to Sticky Pigeon",', 1)

    def test_jsx_attr_quotes(self):
        self.rw("<FormattedMessage id='a' defaultMessage='Mattermost'/>", "<FormattedMessage id='a' defaultMessage='Sticky Pigeon'/>")
        self.rw('<FormattedMessage id="a" defaultMessage="Mattermost"/>', '<FormattedMessage id="a" defaultMessage="Sticky Pigeon"/>')

    def test_jsx_braced_literal(self):
        self.rw("defaultMessage={'Hi Mattermost'}", "defaultMessage={'Hi Sticky Pigeon'}")
        self.rw('defaultMessage={"Hi Mattermost"}', 'defaultMessage={"Hi Sticky Pigeon"}')
        self.rw("defaultMessage={ 'Hi Mattermost' }", "defaultMessage={ 'Hi Sticky Pigeon' }")

    def test_template_without_interpolation(self):
        self.rw("defaultMessage: `About Mattermost`", "defaultMessage: `About Sticky Pigeon`")
        self.rw("defaultMessage: `Line Mattermost\nnext Mattermost`", "defaultMessage: `Line Sticky Pigeon\nnext Sticky Pigeon`", 2)
        self.rw("defaultMessage: `$5 Mattermost`", "defaultMessage: `$5 Sticky Pigeon`")

    def test_template_with_interpolation_untouched(self):
        self.keep("defaultMessage: `Hi ${name} Mattermost`")
        self.keep("defaultMessage: `Mattermost ${name}`")

    def test_value_on_next_line(self):
        self.rw("defaultMessage:\n        'Multi Mattermost',", "defaultMessage:\n        'Multi Sticky Pigeon',")
        self.rw("defaultMessage:\r\n        'Multi Mattermost',\r\n", "defaultMessage:\r\n        'Multi Sticky Pigeon',\r\n")

    def test_spaces_around_assignment(self):
        self.rw("defaultMessage = 'Mattermost'", "defaultMessage = 'Sticky Pigeon'")

    def test_escaped_quotes_in_literal(self):
        self.rw("defaultMessage: 'Mattermost\\'s apps'", "defaultMessage: 'Sticky Pigeon\\'s apps'")
        self.rw('defaultMessage: "say \\"Mattermost\\" now"', 'defaultMessage: "say \\"Sticky Pigeon\\" now"')
        self.rw("defaultMessage: 'a\\\\' + x + 'Mattermost'", "defaultMessage: 'a\\\\' + x + 'Mattermost'")

    def test_empty_literal_and_no_match(self):
        self.keep("defaultMessage: ''")
        self.keep("defaultMessage: 'nothing here'")
        self.keep("")

    # never id / description / other strings / identifiers
    def test_id_and_description_same_line(self):
        self.rw("{id: 'Mattermost.x', defaultMessage: 'Mattermost', description: 'Mattermost desc'}",
                "{id: 'Mattermost.x', defaultMessage: 'Sticky Pigeon', description: 'Mattermost desc'}")
        self.rw("{description: 'Mattermost first', defaultMessage: 'Mattermost'}",
                "{description: 'Mattermost first', defaultMessage: 'Sticky Pigeon'}")

    def test_other_strings_and_identifiers(self):
        self.keep("const title = 'Mattermost';")
        self.keep("const Mattermost = MattermostIcon;")
        self.keep("aria-label='Mattermost'")
        self.keep("defaultMessages: 'Mattermost'")
        self.keep("my_defaultMessage: 'Mattermost'")
        self.keep("customDefaultMessage: 'Mattermost'")

    def test_comparison_not_rewritten(self):
        self.keep("if (msg.defaultMessage === 'Mattermost') {}")
        self.keep("if (msg.defaultMessage == 'Mattermost') {}")

    def test_two_messages_on_one_line(self):
        self.rw("a({defaultMessage: 'Mattermost'}), b({defaultMessage: \"Mattermost\"})",
                "a({defaultMessage: 'Sticky Pigeon'}), b({defaultMessage: \"Sticky Pigeon\"})", 2)

    def test_non_literal_value_untouched(self):
        self.keep("defaultMessage: t('Mattermost')")
        self.keep("defaultMessage: cond ? 'Mattermost a' : 'Mattermost b'")
        self.keep("defaultMessage,")

    def test_non_intl_object_key_is_rewritten(self):
        # Textual rule: any `defaultMessage:` key counts, intl or not (documented behaviour).
        self.rw("const cfg = {defaultMessage: 'Mattermost'};", "const cfg = {defaultMessage: 'Sticky Pigeon'};")

    def test_concatenation_every_literal_rewritten(self):
        # Every literal in a `+` chain after `defaultMessage:` is rewritten (I2 fix round 1).
        self.rw("defaultMessage: 'Use Mattermost ' + 'and Mattermost'",
                "defaultMessage: 'Use Sticky Pigeon ' + 'and Sticky Pigeon'", 2)

    def test_concatenation_leftover_visible_to_check(self):
        # FINDING if fails: --check source scans the same regex, so the second half of a
        # concatenated defaultMessage is a leftover that --check cannot see.
        self.assertTrue(any(OLD in m.group(0) and "'and Mattermost'" in m.group(0)
                            for m in RT.DEFMSG_RE.finditer("defaultMessage: 'a' + 'and Mattermost'")))

    def test_quoted_key(self):
        # FINDING if fails: a quoted key ('defaultMessage': '…') is never matched.
        self.rw("{'defaultMessage': 'Mattermost'}", "{'defaultMessage': 'Sticky Pigeon'}")

    def test_comments_untouched(self):
        # FINDING if fails: AC says comments never change, but the regex has no comment awareness.
        self.keep("// defaultMessage: 'Mattermost'\n")
        self.keep("/* defaultMessage: 'Mattermost' */")
        self.keep("// defaultMessage comment Mattermost\nconst a = 'Mattermost';")

    # denylist parity with catalogs
    def test_denylist(self):
        for s in ("Mattermost Agents", "Mattermost Playbooks", "Mattermost Calls", "Mattermost Boards",
                  "Mattermost Copilot", "Mattermost AI", "Mattermost, Inc.", "Mattermost Push Notification Service",
                  "https://docs.mattermost.com", "X-Mattermost-Token", "MattermostCloud", "mattermost"):
            with self.subTest(s=s):
                self.keep(f"defaultMessage: '{s}'")

    def test_apps_rebranded(self):
        self.rw("defaultMessage: 'Download Mattermost Apps'", "defaultMessage: 'Download Sticky Pigeon Apps'")
        self.rw("defaultMessage: 'Mattermost Apps'", "defaultMessage: 'Sticky Pigeon Apps'")

    def test_ai_word_boundary(self):
        self.rw("defaultMessage: 'Mattermost AIR'", "defaultMessage: 'Sticky Pigeon AIR'")

    def test_icu_and_markup_inside(self):
        self.rw("defaultMessage: '{siteName} on Mattermost <b>Mattermost</b>'",
                "defaultMessage: '{siteName} on Sticky Pigeon <b>Sticky Pigeon</b>'", 2)

    def test_unicode_neighbours(self):
        self.rw("defaultMessage: 'Mattermostの設定 «Mattermost»'", "defaultMessage: 'Sticky Pigeonの設定 «Sticky Pigeon»'")

    def test_already_rebranded(self):
        self.keep("defaultMessage: 'Sticky Pigeon'")


# --------------------------------------------------------------------------
# Temp-file helpers
# --------------------------------------------------------------------------
class TmpMixin:
    @classmethod
    def setUpClass(cls):
        os.makedirs(TMP_BASE, exist_ok=True)
        cls.tmp = tempfile.mkdtemp(prefix="rts-", dir=TMP_BASE)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)
        try:
            os.rmdir(TMP_BASE)
        except OSError:
            pass

    def root(self):
        return os.path.join(self.tmp, self.id().rsplit(".", 1)[-1])

    def write(self, rel, data):
        p = os.path.join(self.root(), rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "wb") as f:
            f.write(data.encode("utf-8") if isinstance(data, str) else data)
        return p

    @staticmethod
    def bytes_of(p):
        with open(p, "rb") as f:
            return f.read()


MSG = "export const m = {id: 'Mattermost.a', defaultMessage: 'Hi Mattermost', description: 'Mattermost'};\n"


class Scope(TmpMixin, unittest.TestCase):
    def test_source_files_scope(self):
        inc = ["webapp/channels/src/a.tsx", "webapp/channels/src/sub/b.ts", "webapp/channels/src/c.js",
               "webapp/channels/src/d.jsx", "webapp/channels/src/e.stories.tsx",
               "webapp/platform/shared/src/k.ts", "webapp/platform/components/src/l.tsx",
               "webapp/channels/src/test_helper/t.tsx"]
        exc = ["webapp/channels/src/a.test.tsx", "webapp/channels/src/a.test.js", "webapp/channels/src/x.d.ts",
               "webapp/channels/src/__tests__/b.tsx", "webapp/channels/src/tests/c.ts",
               "webapp/channels/src/deep/tests/c.ts", "webapp/channels/src/i18n/d.js",
               "webapp/channels/src/node_modules/e.js", "webapp/channels/src/f.css", "webapp/channels/src/g.json",
               "webapp/platform/other/src/m.ts", "webapp/platform/shared/lib/n.ts", "webapp/other/o.ts"]
        for r in inc + exc:
            self.write(r, MSG)
        os.makedirs(os.path.join(self.root(), "webapp/channels/src/dir.ts"), exist_ok=True)  # dir with source suffix
        got = sorted(p.relative_to(self.root()).as_posix() for p in RT.source_files(Path(self.root())))
        self.assertEqual(got, sorted(inc))

    def test_explicit_file_args(self):
        a = self.write("x/a.tsx", MSG)
        b = self.write("x/b.ts", "defaultMessage: \"Mattermost\"\n")
        r = run_cli("source", a, b.replace("/", "\\"))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn(b"defaultMessage: 'Hi Sticky Pigeon'", self.bytes_of(a))
        self.assertIn(b"id: 'Mattermost.a'", self.bytes_of(a))
        self.assertIn(b"description: 'Mattermost'", self.bytes_of(a))
        self.assertEqual(self.bytes_of(b), b'defaultMessage: "Sticky Pigeon"\n')
        self.assertIn("replacements: 2 in 2 files", r.stdout)

    def test_explicit_dir_arg_respects_exclusions(self):
        # FINDING if fails: source_paths() rglobs an explicit dir without the test/d.ts/node_modules
        # exclusions that the default scan applies.
        a = self.write("d/a.tsx", MSG)
        t = self.write("d/a.test.tsx", MSG)
        dts = self.write("d/types.d.ts", MSG)
        nm = self.write("d/node_modules/p/i.js", MSG)
        r = run_cli("source", os.path.dirname(a))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn(NEW.encode(), self.bytes_of(a))
        for p in (t, dts, nm):
            with self.subTest(p=p):
                self.assertEqual(self.bytes_of(p), MSG.encode())


class Cli(TmpMixin, unittest.TestCase):
    CRLF = ("const m = defineMessages({\r\n    a: {\r\n        id: 'x.a',\r\n        defaultMessage:\r\n"
            "            'Mattermost\\'s «home»',\r\n        description: 'Mattermost',\r\n    },\r\n});")

    def test_crlf_no_trailing_newline_utf8(self):
        p = self.write("c/a.ts", self.CRLF)
        r = run_cli("source", p)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.bytes_of(p).decode("utf-8"), self.CRLF.replace("'Mattermost\\'s", "'Sticky Pigeon\\'s"))

    def test_idempotent(self):
        p = self.write("c/a.ts", self.CRLF)
        run_cli("source", p)
        once = self.bytes_of(p)
        r = run_cli("source", p)
        self.assertEqual(self.bytes_of(p), once)
        self.assertIn("replacements: 0 in 0 files", r.stdout)

    def test_dry_run_writes_nothing(self):
        p = self.write("c/a.ts", self.CRLF)
        mtime = os.stat(p).st_mtime_ns
        r = run_cli("source", "--dry-run", p)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.bytes_of(p).decode("utf-8"), self.CRLF)
        self.assertEqual(os.stat(p).st_mtime_ns, mtime)
        self.assertIn("+            'Sticky Pigeon\\'s", r.stdout)

    def test_unchanged_file_not_rewritten(self):
        p = self.write("c/n.ts", "const a = 'Mattermost';\n")
        mtime = os.stat(p).st_mtime_ns
        run_cli("source", p)
        self.assertEqual(os.stat(p).st_mtime_ns, mtime)

    def test_check_source(self):
        p = self.write("k/a.tsx", "x({defaultMessage: 'Welcome to Mattermost'}); y({defaultMessage: 'Mattermost Calls mattermost'})\n")
        r = run_cli("--check", "source", p)
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn("NOT DENYLISTED: 1", r.stdout)
        self.assertIn("plugin-name: 1", r.stdout)
        self.assertIn("lowercase: 1", r.stdout)
        self.assertIn("check: FAIL", r.stdout)
        run_cli("source", p)
        r = run_cli("--check", "source", p)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertNotIn("NOT DENYLISTED", r.stdout)

    def test_check_ignores_id_description_comments_of_other_strings(self):
        p = self.write("k/b.tsx", "const t = 'Mattermost'; x({id: 'Mattermost', description: 'Mattermost'});\n")
        r = run_cli("--check", "source", p)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)


# --------------------------------------------------------------------------
# Real repo (read-only), vs the pre-rebrand base
# --------------------------------------------------------------------------
BASE = git("rev-list", "--max-parents=0", "HEAD").split()[0]
HUNK_RE = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")
ROOTP = Path(ROOT)
# Theme names added by TH1/TH2 (hand-written theme code, not produced by `source` mode).
OTHER_TASK_RE = re.compile(r"Sticky Pigeon (?:Light|Dark)")


def subst_regex(removed):
    return re.compile("(?:Mattermost|Sticky Pigeon)".join(re.escape(x) for x in removed.split(OLD)))


def js_unescape(lit):
    body = lit[1:-1]
    return re.sub(r"\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|.)", lambda m: (
        chr(int(m.group(1)[2:-1], 16)) if m.group(1).startswith("u{") else
        chr(int(m.group(1)[1:], 16)) if m.group(1).startswith("u") and len(m.group(1)) == 5 else
        {"n": "\n", "t": "\t", "r": "\r"}.get(m.group(1), m.group(1))), body, flags=re.S)


class RealRepo(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = RT.source_files(ROOTP)
        cls.rel = {p.relative_to(ROOTP).as_posix() for p in cls.files}

    def changed_in_scope(self):
        names = git("diff", "--name-only", BASE, "--", *RT.SRC_DIRS).split()
        return [n for n in names if n in self.rel]

    def test_changed_lines_are_defaultmessage_substitutions(self):
        """Every pure Mattermost->Sticky Pigeon line change vs base in scope is exactly what
        rebrand_source(base) produces on that line; no Sticky Pigeon appears elsewhere."""
        bad, checked = [], 0
        for f in self.changed_in_scope():
            base = git("show", f"{BASE}:{f}").replace("\r\n", "\n")
            exp_lines = RT.rebrand_source(base)[0].split("\n")
            exp_set = set(exp_lines)
            diff = git("diff", "-U0", "--no-color", "--no-ext-diff", BASE, "--", f)
            hunks, cur = [], None
            for line in diff.split("\n"):
                m = HUNK_RE.match(line)
                if m:
                    cur = [int(m.group(1)), [], []]
                    hunks.append(cur)
                elif cur and line.startswith("-") and not line.startswith("---"):
                    cur[1].append(line[1:])
                elif cur and line.startswith("+") and not line.startswith("+++"):
                    cur[2].append(line[1:])
            for start, minus, plus in hunks:
                if len(minus) == len(plus):
                    for i, (a, b) in enumerate(zip(minus, plus)):
                        if a != b and NEW in b and subst_regex(a).fullmatch(b):
                            checked += 1
                            if exp_lines[start - 1 + i] != b:
                                bad.append((f, start + i, a[:140], b[:140]))
                else:
                    for b in plus:
                        if (NEW in OTHER_TASK_RE.sub("", b) and NEW not in base and b not in exp_set):
                            bad.append((f, "unpaired", b[:140]))
        self.assertGreater(checked, 0, "no rebranded source lines found vs base")
        self.assertEqual(bad[:10], [], f"{len(bad)} bad lines")

    def test_sticky_pigeon_only_inside_defaultmessage(self):
        bad = []
        for p in self.files:
            raw = p.read_text(encoding="utf-8")
            if NEW not in raw:
                continue
            spans = [m.span(2) for m in RT.DEFMSG_RE.finditer(raw)]
            base = git("show", f"{BASE}:{p.relative_to(ROOTP).as_posix()}") if NEW in raw else ""
            if NEW in base:
                continue  # pre-existing use, not from the rewrite
            for m in re.finditer(NEW, raw):
                if OTHER_TASK_RE.match(raw, m.start()):
                    continue
                if not any(s <= m.start() < e for s, e in spans):
                    bad.append((p.relative_to(ROOTP).as_posix(), raw[max(0, m.start() - 40): m.end() + 20]))
        self.assertEqual(bad[:10], [], f"{len(bad)} occurrences outside defaultMessage")

    def test_rerun_dry_run_is_noop(self):
        r = run_cli("source", "--dry-run")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotRegex(r.stdout, r"(?m)^(---|\+\+\+) ", r.stdout[:2000])
        self.assertIn("replacements: 0 in 0 files", r.stdout)

    def test_check_source_real_repo_ok(self):
        r = run_cli("--check", "source")
        self.assertEqual(r.returncode, 0, r.stdout[-3000:])
        self.assertNotIn("NOT DENYLISTED", r.stdout)
        self.assertIn("check: ok", r.stdout)

    def test_en_json_ids_descriptions_order_equal_base(self):
        rel = "webapp/channels/src/i18n/en.json"
        base = json.loads(git("show", f"{BASE}:{rel}"))
        now = json.loads((ROOTP / rel).read_text(encoding="utf-8"))
        self.assertEqual(list(now), list(base))
        self.assertEqual([list(v) for v in now.values()], [list(v) for v in base.values()])
        self.assertEqual([v.get("description") for v in now.values()], [v.get("description") for v in base.values()])

    def test_en_json_matches_source_for_sample(self):
        rel = "webapp/channels/src/i18n/en.json"
        base = json.loads(git("show", f"{BASE}:{rel}"))
        now = json.loads((ROOTP / rel).read_text(encoding="utf-8"))
        changed = sorted(k for k in now if now[k].get("defaultMessage") != base[k].get("defaultMessage"))
        self.assertGreater(len(changed), 0)
        sample = random.Random(0).sample(changed, min(50, len(changed)))
        texts = {p: p.read_text(encoding="utf-8") for p in self.files}
        found, bad = 0, []
        for k in sample:
            want = now[k]["defaultMessage"]
            self.assertEqual(want, RT.sub_text(base[k]["defaultMessage"])[0], k)
            key_re = re.compile(r"""\bid\s*[:=]\s*\{?\s*(['"`])""" + re.escape(k) + r"\1")
            cands = []
            for p, t in texts.items():
                for km in key_re.finditer(t):
                    ms = [m for m in RT.DEFMSG_RE.finditer(t, max(0, km.start() - 600), km.end() + 600)]
                    if ms:
                        m = min(ms, key=lambda m: abs(m.start() - km.start()))
                        cands.append((p, js_unescape(m.group(2))))
            if not cands:
                continue
            found += 1
            if not any(c == want for _, c in cands):
                bad.append((k, want[:100], [c[:100] for _, c in cands][:2]))
        self.assertGreaterEqual(found, len(sample) // 2, f"only {found}/{len(sample)} keys located in source")
        self.assertEqual(bad, [])


if __name__ == "__main__":
    unittest.main()
