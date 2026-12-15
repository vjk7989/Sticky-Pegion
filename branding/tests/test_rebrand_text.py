"""Independent edge-case tests for branding/rebrand_text.py `catalogs` mode (stdlib unittest).

Run from the repo root:
    python -m unittest branding.tests.test_rebrand_text -v
or
    python -m unittest discover -s branding/tests -p "test_rebrand_text.py" -v

These do not reuse the script's --selftest. They import the module and drive
sub_text()/rebrand_catalog()/add_glossary_term()/process(), run the CLI on tiny
temp files under G:/saas-run/.tmp-tw2 (created and removed here), and make
read-only assertions about the already-rebranded real repo, compared against
the pre-rebrand base (the repo's root commit), so they hold whether or not the
rebrand is committed.
"""
import importlib.util
import json
import os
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
TMP_BASE = os.environ.get("REBRAND_TEXT_TMP", "G:/saas-run/.tmp-tw2")
OLD, NEW = "Mattermost", "Sticky Pigeon"


def load_module():
    spec = importlib.util.spec_from_file_location("rebrand_text_under_test", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


RT = load_module()


def sub(s):
    return RT.sub_text(s)[0]


def run_cli(*args):
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    return subprocess.run([sys.executable, SCRIPT, *args], capture_output=True, text=True,
                          encoding="utf-8", env=env, cwd=ROOT)


def git(*args):
    r = subprocess.run(["git", "-c", "core.quotepath=off", *args], capture_output=True, cwd=ROOT)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf-8", "replace"))
    return r.stdout.decode("utf-8")


class TmpMixin:
    @classmethod
    def setUpClass(cls):
        os.makedirs(TMP_BASE, exist_ok=True)
        cls.tmp = tempfile.mkdtemp(prefix="rt-", dir=TMP_BASE)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)
        try:
            os.rmdir(TMP_BASE)  # only if empty (other runs may share it)
        except OSError:
            pass

    def write(self, rel, data):
        p = os.path.join(self.tmp, self.id().rsplit(".", 1)[-1], rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "wb") as f:
            f.write(data.encode("utf-8") if isinstance(data, str) else data)
        return p

    @staticmethod
    def bytes_of(p):
        with open(p, "rb") as f:
            return f.read()


# --------------------------------------------------------------------------
# AC1: substitution rules in a single string
# --------------------------------------------------------------------------
class SubTextRules(unittest.TestCase):
    def rw(self, src, want):
        got, n = RT.sub_text(src)
        self.assertEqual(got, want)
        self.assertEqual(RT.sub_text(got), (got, 0), "not idempotent")
        self.assertEqual(n, src.count(OLD) - got.count(OLD))

    def keep(self, src):
        self.assertEqual(RT.sub_text(src), (src, 0))

    # plain + inflections
    def test_plain(self):
        self.rw("Welcome to Mattermost", "Welcome to Sticky Pigeon")

    def test_inflection_suffix(self):
        self.rw("Mattermostin asetukset", "Sticky Pigeonin asetukset")

    def test_possessive(self):
        self.rw("Mattermost's servers", "Sticky Pigeon's servers")
        self.rw("Mattermost\u2019s servers", "Sticky Pigeon\u2019s servers")

    def test_hyphen_compound_locale_style(self):
        self.rw("Mattermost-Server", "Sticky Pigeon-Server")
        self.rw("die Mattermost-App", "die Sticky Pigeon-App")

    def test_multiple_occurrences(self):
        self.rw("Mattermost Mattermost", "Sticky Pigeon Sticky Pigeon")

    def test_empty_and_no_match(self):
        self.keep("")
        self.keep("nothing here")

    def test_already_rebranded_not_doubled(self):
        self.keep("Welcome to Sticky Pigeon")
        self.keep("Sticky Pigeonin")

    def test_lowercase_never_touched(self):
        self.keep("mattermost")
        self.keep("run mattermost server")
        self.keep("/opt/mattermost/config")

    # legal-inc
    def test_inc_variants(self):
        for s in ("Mattermost, Inc.", "Mattermost, Inc", "Mattermost Inc.", "Mattermost Inc",
                  "(c) Mattermost, Inc.", "Copyright Mattermost, Inc.,"):
            with self.subTest(s=s):
                self.keep(s)

    def test_inc_and_plain_mixed(self):
        self.rw("Mattermost by Mattermost, Inc.", "Sticky Pigeon by Mattermost, Inc.")

    # licenses
    def test_license_names(self):
        for s in ("Mattermost MIT Compiled License", "Mattermost Enterprise Edition (EE) License",
                  "Mattermost Software Evaluation Agreement", "Mattermost Software Evaluation License"):
            with self.subTest(s=s):
                self.keep(s)
                self.keep("see the " + s + ".")

    def test_enterprise_edition_without_license_is_rebranded(self):
        self.rw("Mattermost Enterprise Edition", "Sticky Pigeon Enterprise Edition")

    # push service
    def test_push_service_variants(self):
        for s in ("Mattermost Push Notification Service", "Mattermost Hosted Push Notification Service",
                  "Mattermost Test Push Notification Service", "Mattermost HPNS", "Mattermost TPNS"):
            with self.subTest(s=s):
                self.keep(s)
                self.keep("(" + s + ")")

    def test_push_lowercase_is_rebranded(self):
        self.rw("Mattermost push notifications", "Sticky Pigeon push notifications")
        self.rw("Mattermost Push Notifications", "Sticky Pigeon Push Notifications")

    def test_hpns_needs_word_boundary(self):
        self.rw("Mattermost HPNSX", "Sticky Pigeon HPNSX")

    # operated services
    def test_operated_services(self):
        for w in ("Marketplace", "Customer Portal", "Support", "Academy", "Community", "Forum", "Security"):
            with self.subTest(w=w):
                self.keep("Mattermost " + w)

    def test_customer_without_portal_rebranded(self):
        self.rw("Mattermost Customer", "Sticky Pigeon Customer")

    # plugins
    def test_plugin_names(self):
        for w in ("Agents", "Playbooks", "Calls", "Boards", "Copilot", "AI"):
            with self.subTest(w=w):
                self.keep("Mattermost " + w)

    def test_apps_is_rebranded(self):
        # "Mattermost Apps" means the desktop/mobile apps, not a plugin.
        self.rw("Download Mattermost Apps", "Download Sticky Pigeon Apps")

    def test_calls_singular_is_rebranded(self):
        # "Mattermost Call" (singular) is not on the denylist -> product name is rebranded.
        self.rw("Mattermost Call", "Sticky Pigeon Call")
        self.rw("a Mattermost Call started", "a Sticky Pigeon Call started")

    def test_denylisted_at_start_end_and_punctuation(self):
        for s in ("Mattermost Calls is on", "Use Mattermost Calls", "Use Mattermost Calls.",
                  "(Mattermost Calls)", "\"Mattermost Calls\"", "Mattermost Calls, Boards",
                  "Mattermost Calls!", "Mattermost Calls:"):
            with self.subTest(s=s):
                self.keep(s)

    def test_denylisted_adjacent_to_plain(self):
        self.rw("Mattermost and Mattermost Calls", "Sticky Pigeon and Mattermost Calls")
        self.rw("Mattermost Calls in Mattermost.", "Mattermost Calls in Sticky Pigeon.")

    def test_plugin_name_with_unicode_suffix(self):
        # Locale inflection right after a protected plugin name stays protected.
        self.keep("Mattermost Callsの設定")

    # headers, identifiers, urls, npm
    def test_x_header(self):
        self.keep("X-Mattermost-Token")
        self.keep("the X-Mattermost-Plugin-ID header")

    def test_session_header(self):
        self.keep("Mattermost-Session-Id")
        self.keep("Mattermost-Request-Id")

    def test_identifier(self):
        self.keep("MattermostCloud")
        self.keep("MattermostBot")
        self.rw("MattermostBot and Mattermost", "MattermostBot and Sticky Pigeon")

    def test_url_hosts(self):
        for s in ("https://mattermost.com", "https://docs.mattermost.com/a?b=1#c", "www.mattermost.org",
                  "corp.mattermost.com", "mattermost.com"):
            with self.subTest(s=s):
                self.keep(s)

    def test_sentence_end_dot_is_not_url(self):
        self.rw("Welcome to Mattermost.", "Welcome to Sticky Pigeon.")

    def test_npm_scope_and_redux(self):
        self.keep("@mattermost/types")
        self.keep("mattermost-redux")

    # surroundings
    def test_icu_placeholders(self):
        self.rw("{siteName} uses Mattermost", "{siteName} uses Sticky Pigeon")
        self.rw("Mattermost{count}", "Sticky Pigeon{count}")
        self.rw("{count, plural, one {Mattermost} other {# Mattermosts}}",
                "{count, plural, one {Sticky Pigeon} other {# Sticky Pigeons}}")

    def test_html_tags(self):
        self.rw("<b>Mattermost</b>", "<b>Sticky Pigeon</b>")
        self.keep("<b>Mattermost Calls</b>")
        self.rw("<link>Mattermost</link>", "<link>Sticky Pigeon</link>")

    def test_escaped_quotes_raw(self):
        self.rw('\\"Mattermost\\"', '\\"Sticky Pigeon\\"')

    def test_unicode_neighbours(self):
        self.rw("Mattermostの設定", "Sticky Pigeonの設定")
        self.rw("「Mattermost」", "「Sticky Pigeon」")
        self.rw("مرحبا بك في Mattermost", "مرحبا بك في Sticky Pigeon")
        self.rw("\u200fMattermost\u200f", "\u200fSticky Pigeon\u200f")

    # --- probes for prefix over-matching (denylist entries lack a trailing \b) ---
    def test_inc_prefix_does_not_overmatch(self):
        # FINDING if fails: r"Mattermost,? Inc\.?" also matches "Mattermost Incoming ...".
        self.rw("Mattermost Incoming Webhooks", "Sticky Pigeon Incoming Webhooks")

    def test_operated_service_prefix_does_not_overmatch(self):
        # FINDING if fails: "Mattermost Support" matches the start of "Mattermost Supported".
        self.rw("Mattermost Supported Versions", "Sticky Pigeon Supported Versions")

    def test_capitalized_domain_is_kept(self):
        # FINDING if fails: url-host is case-sensitive, so a capitalised domain example
        # like "Mattermost.org" (real hu.json string) becomes "Sticky Pigeon.org".
        self.keep('(pl. \\"Mattermost.org\\")')


# --------------------------------------------------------------------------
# AC2/AC3: catalog structure (in-memory)
# --------------------------------------------------------------------------
class CatalogStructure(unittest.TestCase):
    def test_flat_keys_untouched_values_changed(self):
        raw = '{\n  "Mattermost.key": "Mattermost",\n  "b": "x Mattermost y"\n}\n'
        new, n = RT.rebrand_catalog(raw)
        self.assertEqual(new, '{\n  "Mattermost.key": "Sticky Pigeon",\n  "b": "x Sticky Pigeon y"\n}\n')
        self.assertEqual(n, 2)

    def test_flat_duplicate_keys(self):
        raw = '{"a": "Mattermost", "a": "Mattermost 2", "Mattermost": "Mattermost"}'
        new, n = RT.rebrand_catalog(raw)
        self.assertEqual(new, '{"a": "Sticky Pigeon", "a": "Sticky Pigeon 2", "Mattermost": "Sticky Pigeon"}')
        self.assertEqual(n, 3)

    def test_empty_containers(self):
        for raw in ("[]", "[]\n", "{}", "{}\r\n", "[\n]\n"):
            with self.subTest(raw=raw):
                self.assertEqual(RT.rebrand_catalog(raw), (raw, 0))

    def test_server_id_and_description_untouched(self):
        raw = ('[\n  {\n    "id": "Mattermost",\n    "translation": "Mattermost",\n'
               '    "description": "Mattermost is shown"\n  },\n'
               '  {\n    "description": "Mattermost first",\n    "id": "Mattermost.x",\n'
               '    "translation": "Use Mattermost"\n  }\n]\n')
        new, n = RT.rebrand_catalog(raw)
        a = json.loads(new)
        self.assertEqual([x["id"] for x in a], ["Mattermost", "Mattermost.x"])
        self.assertEqual([x["description"] for x in a], ["Mattermost is shown", "Mattermost first"])
        self.assertEqual([x["translation"] for x in a], ["Sticky Pigeon", "Use Sticky Pigeon"])
        self.assertEqual([list(x) for x in a], [list(x) for x in json.loads(raw)])
        self.assertEqual(n, 2)

    def test_server_plural_dict(self):
        raw = ('[{"id": "p", "translation": {"one": "{{.Count}} Mattermost", "few": "Mattermost few",'
               ' "other": "Mattermost Calls"}, "description": "Mattermost"}]')
        new, n = RT.rebrand_catalog(raw)
        a = json.loads(new)[0]
        self.assertEqual(a["translation"], {"one": "{{.Count}} Sticky Pigeon", "few": "Sticky Pigeon few",
                                            "other": "Mattermost Calls"})
        self.assertEqual(list(a["translation"]), ["one", "few", "other"])
        self.assertEqual(a["description"], "Mattermost")
        self.assertEqual(n, 2)

    def test_server_plural_dict_keys_untouched(self):
        raw = '[{"id": "p", "translation": {"Mattermost": "Mattermost"}}]'
        new, _ = RT.rebrand_catalog(raw)
        self.assertEqual(json.loads(new), [{"id": "p", "translation": {"Mattermost": "Sticky Pigeon"}}])

    def test_server_other_nested_object_untouched(self):
        raw = '[{"id": "p", "translation": "Mattermost", "extra": {"k": "Mattermost"}}]'
        new, _ = RT.rebrand_catalog(raw)
        self.assertEqual(json.loads(new), [{"id": "p", "translation": "Sticky Pigeon", "extra": {"k": "Mattermost"}}])

    def test_existing_escapes_kept_no_new_escapes(self):
        raw = '{"a": "Mattermost \\u00e9 \\" \\\\ \\n é 日本 Mattermost"}\n'
        new, _ = RT.rebrand_catalog(raw)
        self.assertEqual(new, '{"a": "Sticky Pigeon \\u00e9 \\" \\\\ \\n é 日本 Sticky Pigeon"}\n')

    def test_crlf_tabs_preserved_in_memory(self):
        raw = '[\r\n\t{\r\n\t\t"id": "a",\r\n\t\t"translation": "Mattermost"\r\n\t}\r\n]'
        new, _ = RT.rebrand_catalog(raw)
        self.assertEqual(new, raw.replace('"Mattermost"', '"Sticky Pigeon"'))

    def test_minified_and_odd_whitespace(self):
        raw = '[{"id":"a","translation":"Mattermost"} , {"id" : "b" ,"translation" :"Mattermost"}]'
        new, n = RT.rebrand_catalog(raw)
        self.assertEqual(new, raw.replace('"Mattermost"', '"Sticky Pigeon"'))
        self.assertEqual(n, 2)


# --------------------------------------------------------------------------
# AC5: glossary (in-memory)
# --------------------------------------------------------------------------
class GlossaryUnit(unittest.TestCase):
    G = '{\n  "Agent": {\n    "target": "Agent"\n  },\n  "Mattermost": {\n    "target": "Mattermost"\n  },\n  "Zed": {\n    "target": "Z"\n  }\n}\n'

    def test_locale_term(self):
        g, c = RT.add_glossary_term(self.G, "de")
        d = json.loads(g)
        self.assertEqual(c, 1)
        self.assertEqual(list(d), ["Agent", "Mattermost", NEW, "Zed"])
        self.assertEqual(d[NEW], {"target": NEW})
        self.assertEqual(d["Mattermost"], {"target": "Mattermost"})
        self.assertTrue(g.endswith("}\n"))
        self.assertIn('\n  "Sticky Pigeon": {\n    "target": "Sticky Pigeon"\n  },\n  "Zed"', g)
        self.assertEqual(RT.add_glossary_term(g, "de"), (g, 0))

    def test_en_term(self):
        g, c = RT.add_glossary_term(self.G, "en")
        d = json.loads(g)
        self.assertEqual(d[NEW]["partOfSpeech"], "noun")
        self.assertIs(d[NEW]["doNotTranslate"], True)
        self.assertTrue(d[NEW]["definition"])
        self.assertNotIn("target", d[NEW])

    def test_mattermost_last_key(self):
        raw = '{\n  "A": {\n    "target": "a"\n  },\n  "Mattermost": {\n    "target": "Mattermost"\n  }\n}\n'
        g, _ = RT.add_glossary_term(raw, "fr")
        self.assertEqual(list(json.loads(g)), ["A", "Mattermost", NEW])

    def test_four_space_indent_and_crlf(self):
        raw = '{\r\n    "Mattermost": {\r\n        "target": "Mattermost"\r\n    }\r\n}\r\n'
        g, _ = RT.add_glossary_term(raw, "fr")
        self.assertNotIn("\n", g.replace("\r\n", ""), "bare LF introduced")
        self.assertIn('\r\n    "Sticky Pigeon": {\r\n        "target": "Sticky Pigeon"\r\n    }\r\n}', g)

    def test_unicode_in_glossary_kept_raw(self):
        raw = '{\n  "Mattermost": {\n    "target": "Mattermost",\n    "note": "日本"\n  }\n}\n'
        g, _ = RT.add_glossary_term(raw, "ja")
        self.assertIn("日本", g)
        self.assertNotIn("\\u", g)

    def test_glossary_without_mattermost_term(self):
        # FINDING if fails: add_glossary_term does re.search(...).end() unguarded -> AttributeError.
        raw = '{\n  "A": {\n    "target": "a"\n  }\n}\n'
        g, _ = RT.add_glossary_term(raw, "de")
        json.loads(g)

    def test_mattermost_term_with_nested_object(self):
        # FINDING if fails: the insertion regex "Mattermost":\s*\{[^{}]*\} cannot span nested braces.
        raw = '{\n  "Mattermost": {\n    "target": "Mattermost",\n    "meta": {"x": 1}\n  },\n  "Z": {\n    "target": "z"\n  }\n}\n'
        g, _ = RT.add_glossary_term(raw, "de")
        d = json.loads(g)
        self.assertEqual(list(d), ["Mattermost", NEW, "Z"])
        self.assertEqual(d["Mattermost"]["meta"], {"x": 1})


# --------------------------------------------------------------------------
# AC3/AC4/AC5/AC6: CLI on temp files
# --------------------------------------------------------------------------
class CliOnTempFiles(TmpMixin, unittest.TestCase):
    SRV = ('[\r\n  {\r\n    "id": "Mattermost.welcome",\r\n    "translation": "Mattermostへようこそ \\"Mattermost\\"",\r\n'
           '    "description": "Mattermost welcome"\r\n  },\r\n'
           '  {\r\n    "id": "n",\r\n    "translation": {\r\n      "one": "Mattermost Calls",\r\n      "other": "Mattermost"\r\n    }\r\n  }\r\n]')
    FLAT = '{\n\t"a": "Mattermost \\u00e9 é",\n\t"Mattermost": "x"\n}\n'

    def test_write_preserves_bytes_except_substitution(self):
        p = self.write("srv/de.json", self.SRV)
        f = self.write("web/fr.json", self.FLAT)
        r = run_cli("catalogs", p, f)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.bytes_of(p).decode("utf-8"),
                         self.SRV.replace('"Mattermostへ', '"Sticky Pigeonへ').replace('\\"Mattermost\\"', '\\"Sticky Pigeon\\"')
                         .replace('"other": "Mattermost"', '"other": "Sticky Pigeon"'))
        self.assertFalse(self.bytes_of(p).endswith(b"\n"), "trailing newline added")
        self.assertEqual(self.bytes_of(f).decode("utf-8"), '{\n\t"a": "Sticky Pigeon \\u00e9 é",\n\t"Mattermost": "x"\n}\n')
        self.assertNotIn(b"\r\n", self.bytes_of(f))

    def test_footer_override_only_for_its_id(self):
        old = "\u00a9 2015 - {{ .CurrentYear }} Mattermost, Inc. 2100 Geng Road"
        srv = ('[{"id": "api.templates.email_footer_v2", "translation": "%s"}, '
               '{"id": "other.legal", "translation": "%s"}]') % (old, old)
        p = self.write("srv/de.json", srv)
        for _ in range(2):  # second run: idempotent
            self.assertEqual(run_cli("catalogs", p).returncode, 0)
        got = json.loads(self.bytes_of(p).decode("utf-8"))
        self.assertEqual(got[0]["translation"], "\u00a9 {{ .CurrentYear }} Sticky Pigeon")
        self.assertEqual(got[1]["translation"], old)

    def test_idempotent(self):
        p = self.write("srv/de.json", self.SRV)
        run_cli("catalogs", p)
        once = self.bytes_of(p)
        r = run_cli("catalogs", p)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.bytes_of(p), once)
        self.assertEqual(once.count(NEW.encode()), 3)

    def test_dry_run_writes_nothing(self):
        p = self.write("srv/de.json", self.SRV)
        before, mtime = self.bytes_of(p), os.stat(p).st_mtime_ns
        r = run_cli("catalogs", "--dry-run", p)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.bytes_of(p), before)
        self.assertEqual(os.stat(p).st_mtime_ns, mtime)
        self.assertIn("+", r.stdout)
        self.assertIn(NEW, r.stdout)

    def test_directory_arg(self):
        a = self.write("dir/a.json", '{"k": "Mattermost"}')
        b = self.write("dir/b.json", '[{"id": "Mattermost", "translation": "Mattermost"}]')
        t = self.write("dir/notes.txt", "Mattermost")
        r = run_cli("catalogs", os.path.dirname(a))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(self.bytes_of(a)), {"k": NEW})
        self.assertEqual(json.loads(self.bytes_of(b)), [{"id": "Mattermost", "translation": NEW}])
        self.assertEqual(self.bytes_of(t), b"Mattermost")

    def test_windows_backslash_path(self):
        p = self.write("win/a.json", '{"k": "Mattermost"}')
        r = run_cli("catalogs", p.replace("/", "\\"))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(self.bytes_of(p)), {"k": NEW})

    def test_empty_array_file(self):
        p = self.write("e/a.json", "[]\n")
        r = run_cli("catalogs", p)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.bytes_of(p), b"[]\n")

    def test_empty_file_is_rejected_and_untouched(self):
        p = self.write("e/empty.json", "")
        r = run_cli("catalogs", p)
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(self.bytes_of(p), b"")

    def test_glossary_cli(self):
        en = self.write("glossary/en.json", '{\n  "Mattermost": {\n    "definition": "Product",\n    "doNotTranslate": true\n  }\n}\n')
        de = self.write("glossary/de.json", '{\n  "Mattermost": {\n    "target": "Mattermost"\n  },\n  "Post": {\n    "target": "Beitrag"\n  }\n}\n')
        au = self.write("glossary/en-AU.json", '{\n  "Mattermost": {\n    "target": "Mattermost"\n  }\n}\n')
        r = run_cli("catalogs", os.path.dirname(en))
        self.assertEqual(r.returncode, 0, r.stderr)
        e, d, a = (json.loads(self.bytes_of(x)) for x in (en, de, au))
        self.assertEqual(e[NEW]["partOfSpeech"], "noun")
        self.assertIs(e[NEW]["doNotTranslate"], True)
        self.assertIn("definition", e[NEW])
        self.assertEqual(e["Mattermost"], {"definition": "Product", "doNotTranslate": True})
        self.assertEqual(d[NEW], {"target": NEW})
        self.assertEqual(d["Mattermost"], {"target": "Mattermost"})
        self.assertEqual(a[NEW], {"target": NEW})
        snap = [self.bytes_of(x) for x in (en, de, au)]
        run_cli("catalogs", en, de, au)
        self.assertEqual([self.bytes_of(x) for x in (en, de, au)], snap)
        for s in snap:
            self.assertEqual(s.count(b'"Sticky Pigeon":'), 1)

    def test_check_flags_leftover_then_ok(self):
        p = self.write("chk/a.json", '{"a": "Mattermost Calls", "b": "Welcome to Mattermost", "c": "mattermost"}')
        r = run_cli("--check", "catalogs", p)
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn("NOT DENYLISTED: 1", r.stdout)
        self.assertIn("plugin-name: 1", r.stdout)
        self.assertIn("lowercase: 1", r.stdout)
        run_cli("catalogs", p)
        r = run_cli("--check", "catalogs", p)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertNotIn("NOT DENYLISTED", r.stdout)

    def test_check_does_not_scan_ids_or_descriptions(self):
        p = self.write("chk/s.json", '[{"id": "Mattermost", "translation": "x", "description": "Mattermost"}]')
        r = run_cli("--check", "catalogs", p)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_unknown_mode_rejected(self):
        r = run_cli("fonts", "x.json")
        self.assertEqual(r.returncode, 2)
        r = run_cli()
        self.assertEqual(r.returncode, 2)


# --------------------------------------------------------------------------
# Real repo (read-only): AC1/AC2/AC4/AC5/AC6 after the I1 run, vs the pre-rebrand base
# --------------------------------------------------------------------------
BASE = git("rev-list", "--max-parents=0", "HEAD").split()[0]


def base_json(rel):
    return json.loads(git("show", f"{BASE}:{rel}"))


# THadm (f2670698) deliberately replaced the five upstream default-theme options with the two
# Sticky Pigeon themes in webapp en.json and every webapp locale catalog. Only these key
# changes vs BASE are allowed; any other added/removed key still fails.
_THEME = "admin.customization.defaultTheme.options."
# Server catalog ids whose translation/description intentionally differ from BASE (ADR-049,
# 3b.1.2a/b: email footer is now the Sticky Pigeon copyright line).
SERVER_INTENTIONAL_IDS = {"api.templates.email_footer_v2"}
INTENTIONAL_KEY_CHANGES = {
    "removed": {_THEME + k for k in ("denim", "sapphire", "quartz", "indigo", "onyx")},
    "added": {_THEME + k for k in ("sticky_pigeon_light", "sticky_pigeon_dark")} | {"product_rail.itemLabelWithMentions", "product_rail.itemLabelWithUrgentMentions"},  # H0.3 (e2680659)
    # THadm also rewrote this entry's translator description to name the new theme ids.
    "description_changed": {"admin.customization.allowedThemesDesc", "product_rail.more"},  # product_rail.more: H0.3
}


def unexpected_key_changes(now, base):
    """Keys removed/added vs base that the allowlist does not cover (empty lists = ok)."""
    removed = sorted(set(base) - set(now) - INTENTIONAL_KEY_CHANGES["removed"])
    added = sorted(set(now) - set(base) - INTENTIONAL_KEY_CHANGES["added"])
    return removed, added


def common_keys(seq, other):
    """Keys of seq (in seq's order) that also exist in other."""
    return [k for k in seq if k in other]

class RealRepo(unittest.TestCase):
    CAT_DIRS = ["webapp/channels/src/i18n", "server/i18n"]

    # Commit-independent: later tasks legitimately edit these catalogs (links, theme keys,
    # wording), so no diff-vs-base line invariant. Guard the contract instead: every entry
    # whose BASE text had a rebrandable "Mattermost" has none now, whatever else changed.
    @staticmethod
    def rebrandable(text):
        return isinstance(text, str) and RT.sub_text(text)[1] > 0

    @staticmethod
    def entries(rel, data):
        """{key: [strings]} of translatable values for one catalog file."""
        out = {}
        if isinstance(data, list):  # server: [{id, translation}]
            for x in data:
                t = x.get("translation")
                out[x["id"]] = list(t.values()) if isinstance(t, dict) else [t]
        elif rel.endswith("webapp/channels/src/i18n/en.json"):  # {id: {defaultMessage, description}}
            for k, v in data.items():
                out[k] = [v.get("defaultMessage")] if isinstance(v, dict) else [v]
        else:  # flat {id: string}
            for k, v in data.items():
                out[k] = list(v.values()) if isinstance(v, dict) else [v]
        return out

    def test_base_rebrandable_entries_are_rebranded(self):
        bad, n = [], 0
        for d in self.CAT_DIRS:
            for p in sorted(Path(ROOT, d).glob("*.json")):
                rel = f"{d}/{p.name}"
                try:
                    base = self.entries(rel, base_json(rel))
                except RuntimeError:
                    continue  # file did not exist at base
                now = self.entries(rel, json.loads(p.read_text(encoding="utf-8")))
                for k, vals in base.items():
                    if not any(self.rebrandable(v) for v in vals) or k not in now:
                        continue
                    n += 1
                    left = [v for v in now[k] if self.rebrandable(v)]
                    if left:
                        bad.append((rel, k, left[0][:120]))
        self.assertGreater(n, 0, "no base entries with a rebrandable Mattermost found")
        self.assertEqual(bad[:10], [], f"{len(bad)} entries still rebrandable")

    def test_webapp_en_json_structure_equal_base(self):
        # en.json is regenerated by i18n-extract: same keys, same order, same inner shape and
        # descriptions as base (its defaultMessages are covered by the test above).
        rel = "webapp/channels/src/i18n/en.json"
        base = base_json(rel)
        with open(os.path.join(ROOT, rel), encoding="utf-8") as fh:
            now = json.load(fh)
        self.assertEqual(unexpected_key_changes(now, base), ([], []))
        self.assertEqual(common_keys(now, base), common_keys(base, now))
        bad = [k for k, b in base.items() if isinstance(b, dict) and k in now
               and (list(now[k]) != list(b) or (now[k].get("description") != b.get("description")
                                                and k not in INTENTIONAL_KEY_CHANGES["description_changed"]))]
        self.assertEqual(bad[:10], [], f"{len(bad)} entries changed shape/description")

    def test_server_en_ids_and_descriptions_equal_base(self):
        head = base_json("server/i18n/en.json")
        with open(os.path.join(ROOT, "server/i18n/en.json"), encoding="utf-8") as fh:
            now = json.load(fh)
        self.assertEqual([x["id"] for x in now], [x["id"] for x in head])
        self.assertEqual([x.get("description") for x in now if x["id"] not in SERVER_INTENTIONAL_IDS],
                         [x.get("description") for x in head if x["id"] not in SERVER_INTENTIONAL_IDS])
        self.assertEqual([list(x) for x in now], [list(x) for x in head])
        self.assertEqual([type(x.get("translation")) for x in now], [type(x.get("translation")) for x in head])

    def test_server_locales_ids_and_descriptions_equal_base(self):
        bad = []
        for p in sorted(Path(ROOT, "server/i18n").glob("*.json")):
            head = base_json(f"server/i18n/{p.name}")
            now = json.loads(p.read_text(encoding="utf-8"))
            if [(x.get("id"), x.get("description")) for x in now if x["id"] not in SERVER_INTENTIONAL_IDS] != [(x.get("id"), x.get("description")) for x in head if x["id"] not in SERVER_INTENTIONAL_IDS]:
                bad.append(p.name)
        self.assertEqual(bad, [])

    def test_webapp_keys_and_order_equal_base(self):
        bad = []
        for p in sorted(Path(ROOT, "webapp/channels/src/i18n").glob("*.json")):
            head = base_json(f"webapp/channels/src/i18n/{p.name}")
            now = json.loads(p.read_text(encoding="utf-8"))
            if unexpected_key_changes(now, head) != ([], []) or common_keys(now, head) != common_keys(head, now):
                bad.append((p.name, unexpected_key_changes(now, head)))
        self.assertEqual(bad, [])

    def test_line_endings_and_trailing_newline_equal_base(self):
        bad = []
        for d in self.CAT_DIRS + ["i18n/glossary"]:
            for p in sorted(Path(ROOT, d).glob("*.json")):
                if d == "webapp/channels/src/i18n" and p.name == "en.json":
                    # written by i18n-extract (I2), not by this script; extract writes LF and
                    # core.autocrlf normalises it on commit. Content is checked elsewhere.
                    continue
                # --filters applies the checkout conversion (core.autocrlf / .gitattributes eol),
                # so the baseline is what a fresh checkout of BASE would put on disk.
                head = subprocess.run(["git", "cat-file", "--filters", f"{BASE}:{d}/{p.name}"],
                                      capture_output=True, cwd=ROOT).stdout
                now = p.read_bytes()
                if (b"\r\n" in head) != (b"\r\n" in now) or head.endswith(b"\n") != now.endswith(b"\n"):
                    bad.append(f"{d}/{p.name}")
                if now.count(b"\\u") != head.count(b"\\u"):
                    bad.append(f"{d}/{p.name}: \\u escape count changed")
        self.assertEqual(bad, [])

    def test_glossaries(self):
        bad = []
        for p in sorted(Path(ROOT, "i18n/glossary").glob("*.json")):
            head = base_json(f"i18n/glossary/{p.name}")
            raw = p.read_text(encoding="utf-8")
            now = json.loads(raw)
            if raw.count('"Sticky Pigeon":') != 1:
                bad.append((p.name, "term count"))
            if now.get("Mattermost") != head.get("Mattermost"):
                bad.append((p.name, "Mattermost term changed"))
            want = ({"definition": now.get(NEW, {}).get("definition"), "partOfSpeech": "noun", "doNotTranslate": True}
                    if p.stem == "en" else {"target": NEW})
            if now.get(NEW) != want or not (p.stem != "en" or want["definition"]):
                bad.append((p.name, now.get(NEW)))
            if {k: v for k, v in now.items() if k != NEW} != head:
                bad.append((p.name, "other terms changed"))
        self.assertEqual(bad, [])

    def test_rerun_dry_run_is_noop(self):
        r = run_cli("catalogs", "--dry-run")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotRegex(r.stdout, r"(?m)^(---|\+\+\+) ", r.stdout[:2000])
        totals = re.search(r"replacements/additions: (\{.*\})", r.stdout)
        self.assertIsNotNone(totals, r.stdout[-500:])
        self.assertTrue(all(v == "0" for v in re.findall(r": (\d+)", totals.group(1))), totals.group(1))

    def test_check_real_repo_ok(self):
        r = run_cli("--check", "catalogs")
        self.assertEqual(r.returncode, 0, r.stdout[-3000:])
        self.assertNotIn("NOT DENYLISTED", r.stdout)
        self.assertIn("check: ok", r.stdout)


if __name__ == "__main__":
    unittest.main()
