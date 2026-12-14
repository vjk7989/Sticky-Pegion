"""LTS AC5: locale catalogs after the link sweep (stdlib unittest).

Run from the repo root:
    python -m unittest branding.tests.test_links_catalogs -v
"""
import glob
import importlib.util
import json
import os
import re
import unittest
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SCRIPT = os.path.join(ROOT, "branding", "rebrand_links.py")
WEB_I18N = os.path.join(ROOT, "webapp", "channels", "src", "i18n")
SRV_I18N = os.path.join(ROOT, "server", "i18n")
WEB_EN = os.path.join(WEB_I18N, "en.json")
BASE = "https://stickypigeon.example"


def load_module():
    spec = importlib.util.spec_from_file_location("rebrand_links_catalogs_under_test", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


RL = load_module()

# ASCII-only boundaries: a CJK character right after an address must not hide it.
URL_RE = re.compile(r"https?://((?:[A-Za-z0-9-]+\.)*mattermost\.com)(?![A-Za-z0-9-])[^\s\"'`)<]*", re.I)
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)*mattermost\.com(?![A-Za-z0-9-])", re.I)

# Stale translations of a string whose en source no longer has the link.
STALE_ABOUT = Counter({
    ("webapp", "fi.json"): 1,
    ("webapp", "vi.json"): 1,
    ("server", "cs.json"): 2,
    ("server", "vi.json"): 3,
})


def catalogs():
    out = [("webapp", f) for f in sorted(glob.glob(os.path.join(WEB_I18N, "*.json")))
           if os.path.basename(f) != "en.json"]
    out += [("server", f) for f in sorted(glob.glob(os.path.join(SRV_I18N, "*.json")))]
    return out


def read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def is_push(host):
    h = host.lower()
    return "push" in h or h.startswith("hpns-")


class CatalogLinks(unittest.TestCase):
    def test_catalog_set_is_not_empty(self):
        cats = catalogs()
        self.assertGreater(len([c for c in cats if c[0] == "webapp"]), 10)
        self.assertGreater(len([c for c in cats if c[0] == "server"]), 10)

    def test_all_catalogs_parse(self):
        for side, f in catalogs() + [("webapp", WEB_EN)]:
            with self.subTest(file=f):
                json.loads(read(f))

    def test_only_push_and_stale_about_links_remain(self):
        about = Counter()
        bad = []
        for side, f in catalogs():
            for m in URL_RE.finditer(read(f)):
                host = m.group(1).lower()
                if is_push(host):
                    continue
                if host == "about.mattermost.com":
                    about[(side, os.path.basename(f))] += 1
                    continue
                bad.append("%s/%s: %s" % (side, os.path.basename(f), m.group(0)))
        self.assertEqual(bad, [])
        self.assertEqual(about, STALE_ABOUT)

    def test_stale_about_links_are_the_known_paths(self):
        paths = set()
        for side, f in catalogs():
            for m in URL_RE.finditer(read(f)):
                if m.group(1).lower() == "about.mattermost.com":
                    paths.add(m.group(0))
        self.assertEqual(paths, {
            "https://about.mattermost.com/default-websocket-port-help",
            "https://about.mattermost.com/default-channel-handle-documentation",
        })

    def test_no_mattermost_com_email_addresses(self):
        bad = []
        for side, f in catalogs():
            for m in EMAIL_RE.finditer(read(f)):
                bad.append("%s/%s: %s" % (side, os.path.basename(f), m.group(0)))
        self.assertEqual(bad, [])


class CatalogsModeEmailBoundary(unittest.TestCase):
    """Root cause probe for addresses directly followed by non-ASCII text (ko, zh-CN)."""

    def rewrite(self, text):
        return RL.process("catalogs", text, RL.Ctx(BASE)).text

    def test_email_followed_by_korean_particle_is_rewritten(self):
        src = '{"a": "support@mattermost.com에 문의"}'
        self.assertEqual(self.rewrite(src), '{"a": "support@stickypigeon.example에 문의"}')

    def test_email_followed_by_chinese_text_is_rewritten(self):
        src = '{"a": "联系legal@mattermost.com了解"}'
        self.assertEqual(self.rewrite(src), '{"a": "联系legal@stickypigeon.example了解"}')

    def test_email_followed_by_ascii_word_char_is_left_alone(self):
        src = '{"a": "x@mattermost.comx"}'
        self.assertEqual(self.rewrite(src), src)


class WebappEnCatalog(unittest.TestCase):
    def test_catalogs_mode_skips_webapp_en(self):
        self.assertTrue(RL.skip_file("webapp/channels/src/i18n/en.json"))
        self.assertTrue(RL.skip_file("webapp\\channels\\src\\i18n\\en.json"))
        self.assertFalse(RL.skip_file("server/i18n/en.json"))
        self.assertFalse(RL.skip_file("webapp/channels/src/i18n/fi.json"))

    def test_catalogs_mode_run_leaves_webapp_en_byte_identical(self):
        before = open(WEB_EN, "rb").read()
        import contextlib
        import io
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            RL.run("catalogs", BASE, True, [WEB_EN])
        self.assertEqual(open(WEB_EN, "rb").read(), before)
        self.assertIn("files scanned: 0, changed: 0", buf.getvalue())

    def test_every_default_message_url_uses_the_placeholder_base(self):
        data = json.loads(read(WEB_EN))
        msgs = data.values() if isinstance(data, dict) else []
        bad = []
        for v in msgs:
            text = v if isinstance(v, str) else (v.get("defaultMessage", "") if isinstance(v, dict) else "")
            for m in URL_RE.finditer(text):
                if not is_push(m.group(1)):
                    bad.append(m.group(0))
            for m in EMAIL_RE.finditer(text):
                bad.append(m.group(0))
        self.assertEqual(bad, [])
        self.assertIn("%s/pl/report_a_problem_unlicensed" % BASE, read(WEB_EN))
        self.assertIn("%s/docs/install/troubleshooting.html#please-check-connection" % BASE, read(WEB_EN))

    def test_placeholder_urls_in_en_also_exist_in_source(self):
        # Sample check that en.json matches what extract would produce from the sources.
        data = json.loads(read(WEB_EN))
        urls = set()
        for v in data.values():
            text = v.get("defaultMessage", "") if isinstance(v, dict) else v
            urls.update(re.findall(r"https://stickypigeon\.example[^\s\"'`)<]*", text))
        self.assertGreater(len(urls), 0)
        src = []
        for dirpath, dirnames, files in os.walk(os.path.join(ROOT, "webapp", "channels", "src")):
            dirnames[:] = [d for d in dirnames if d not in ("node_modules", "i18n")]
            for name in files:
                if name.endswith((".ts", ".tsx", ".js", ".jsx")) and ".test." not in name:
                    src.append(read(os.path.join(dirpath, name)))
        blob = "\n".join(src)
        missing = sorted(u for u in urls if u not in blob)
        self.assertEqual(missing, [])


if __name__ == "__main__":
    unittest.main()
