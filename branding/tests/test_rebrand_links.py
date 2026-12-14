"""Independent edge-case tests for branding/rebrand_links.py (stdlib unittest).

Run from the repo root:
    python -m unittest discover -s branding/tests -v

These do not reuse the script's --selftest; they import the module and drive
process()/skip_file()/main, plus the CLI on tiny temp files.
"""
import contextlib
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SCRIPT = os.path.join(ROOT, "branding", "rebrand_links.py")


def load_module():
    spec = importlib.util.spec_from_file_location("rebrand_links_under_test", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


RL = load_module()
B = "https://stickypigeon.example"
PLB = "${PRODUCT_LINK_BASE}"
GO_HDR = 'package app\n\nimport "github.com/mattermost/mattermost/server/public/model"\n\n'
TS_HDR = "import {PRODUCT_LINK_BASE} from 'utils/constants';\n\n"


def proc(mode, text):
    return RL.process(mode, text, RL.Ctx(RL.DEFAULT_BASE))


class Base(unittest.TestCase):
    def rw(self, mode, src, want, repl=None):
        """Assert process() output and that a second pass is a no-op."""
        r = proc(mode, src)
        self.assertEqual(r.text, want)
        if repl is not None:
            self.assertEqual(r.repl, repl)
        r2 = proc(mode, r.text)
        self.assertEqual((r2.text, r2.repl), (r.text, 0), "not idempotent")
        return r

    def same(self, mode, src):
        r = proc(mode, src)
        self.assertEqual(r.text, src)
        self.assertEqual(r.repl, 0)
        return r


# ===================================================================== mapping
class UrlMappingTest(Base):
    """Host/path mapping, exercised through the raw (templates) mode."""

    def t(self, src, want):
        return self.rw("templates", src, want)

    def test_sentence_end_dot(self):
        self.t("See https://docs.mattermost.com/a.", "See %s/docs/a." % B)

    def test_sentence_end_comma(self):
        self.t("At https://docs.mattermost.com/a, then", "At %s/docs/a, then" % B)

    def test_sentence_end_paren(self):
        self.t("(see https://docs.mattermost.com/a)", "(see %s/docs/a)" % B)

    def test_sentence_end_paren_dot(self):
        self.t("(see https://docs.mattermost.com/a).", "(see %s/docs/a)." % B)

    def test_multiple_trailing_punct(self):
        self.t("go https://mattermost.com/a?!", "go %s/a?!" % B)

    def test_markdown_link(self):
        self.t("[x](https://docs.mattermost.com/a)", "[x](%s/docs/a)" % B)

    def test_markdown_link_bare_host(self):
        self.t("[x](https://mattermost.com)", "[x](%s)" % B)

    def test_port_untouched(self):
        r = self.same("templates", "https://docs.mattermost.com:8065/a")
        self.assertEqual(r.manual, [])

    def test_uppercase_host(self):
        self.t("https://Docs.MatterMost.COM/a", "%s/docs/a" % B)

    def test_uppercase_www(self):
        self.t("https://WWW.mattermost.com/a", "%s/a" % B)

    def test_bare_root(self):
        self.t("https://mattermost.com", B)

    def test_bare_root_trailing_slash(self):
        self.t("https://mattermost.com/", B + "/")

    def test_www_root(self):
        self.t("https://www.mattermost.com", B)

    def test_subdomain_root_no_path(self):
        self.t("https://docs.mattermost.com", B + "/docs")

    def test_http_scheme(self):
        self.t("http://docs.mattermost.com/a", B + "/docs/a")

    def test_query_and_fragment_only(self):
        self.t("https://mattermost.com?x=1#y", B + "?x=1#y")

    def test_unlisted_subdomain_untouched(self):
        ctx = RL.Ctx()
        r = RL.process("templates", "https://about.mattermost.com/a", ctx)
        self.assertEqual(r.text, "https://about.mattermost.com/a")
        self.assertEqual(ctx.skipped["unlisted:about.mattermost.com"], 1)

    def test_lookalike_hosts_untouched(self):
        for src in ("https://notmattermost.com/a", "https://mattermost.com.evil.example/a",
                    "https://mattermost.community/a", "https://mattermost.co/a"):
            with self.subTest(src=src):
                self.same("templates", src)

    def test_skip_hosts_untouched(self):
        for host in ("push.mattermost.com", "push-test.mattermost.com", "hpns-global.mattermost.com",
                     "api.integrations.mattermost.com", "marketplace.integrations.mattermost.com",
                     "portal.cloud.mattermost.com", "portal.internal.prod.cloud.mattermost.com",
                     "notices.mattermost.com", "securityupdatecheck.mattermost.com",
                     "foo.mattermost.cloud", "mymattermost.com", "x.mymattermost.com",
                     "test.mattermost.com", "a.test.mattermost.com"):
            with self.subTest(host=host):
                self.same("templates", "https://%s/p" % host)

    def test_all_listed_subdomains_map(self):
        for sub in sorted(RL.SUBS):
            with self.subTest(sub=sub):
                self.t("https://%s.mattermost.com/p" % sub, "%s/%s/p" % (B, sub))

    def test_custom_base_trailing_slash(self):
        r = RL.process("templates", "https://docs.mattermost.com/a x@mattermost.com",
                       RL.Ctx("https://brand.test/"))
        self.assertEqual(r.text, "https://brand.test/docs/a x@brand.test")

    # ---- email
    def test_email_plain(self):
        self.t("x@mattermost.com", "x@stickypigeon.example")

    def test_email_angle_brackets(self):
        self.t("<x.y+z@mattermost.com>", "<x.y+z@stickypigeon.example>")

    def test_email_mailto(self):
        self.t("mailto:feedback@mattermost.com", "mailto:feedback@stickypigeon.example")

    def test_email_sentence_end(self):
        self.t("Mail x@mattermost.com.", "Mail x@stickypigeon.example.")

    def test_email_subdomain_untouched(self):
        self.same("templates", "x@docs.mattermost.com")

    def test_email_longer_domain_untouched(self):
        """x@mattermost.com.au is a different domain and must not be rewritten."""
        self.same("templates", "x@mattermost.com.au")

    def test_email_longer_tld_untouched(self):
        self.same("templates", "x@mattermost.community")

    # ---- ICU
    def test_icu_placeholder_adjacent(self):
        self.t("Read {link}https://docs.mattermost.com/a{br}",
               "Read {link}%s/docs/a{br}" % B)

    def test_icu_plural_braces(self):
        self.t("{n, plural, one {https://docs.mattermost.com/a} other {https://mattermost.com/b}}",
               "{n, plural, one {%s/docs/a} other {%s/b}}" % (B, B))

    def test_icu_rich_tag(self):
        self.t("<link>https://docs.mattermost.com/a</link>", "<link>%s/docs/a</link>" % B)


# ===================================================================== go
class GoTest(Base):
    def g(self, body, want, repl=None, hdr=GO_HDR):
        return self.rw("go", hdr + body, hdr + want, repl)

    def test_const_block(self):
        r = self.g('const (\n\tA = "https://docs.mattermost.com/a"\n\tB = 1\n)\n',
                   'const (\n\tA = model.ProductLinkBase + "/docs/a"\n\tB = 1\n)\n', 1)
        self.assertFalse(r.needs_import)

    def test_sprintf_with_verbs(self):
        self.g('x := fmt.Sprintf("see %s at https://docs.mattermost.com/%s/x", a, b)\n',
               'x := fmt.Sprintf("see %s at " + model.ProductLinkBase + "/docs/%s/x", a, b)\n')

    def test_url_with_percent_escape(self):
        self.g('x := "https://docs.mattermost.com/a%20b"\n',
               'x := model.ProductLinkBase + "/docs/a%20b"\n')

    def test_struct_tag_is_manual_and_untouched(self):
        src = GO_HDR + 'type T struct {\n\tX string `json:"x" help:"https://docs.mattermost.com/a"`\n}\n'
        r = proc("go", src)
        self.assertEqual(r.text, src)
        self.assertEqual(r.manual, [src.count("\n", 0, src.index("help:")) + 1])

    def test_raw_string_multiline_manual_line(self):
        src = GO_HDR + 'x := `line1\nline2 https://docs.mattermost.com/a\n`\n'
        r = proc("go", src)
        self.assertEqual(r.text, src)
        self.assertEqual(r.manual, [GO_HDR.count("\n") + 2])

    def test_raw_string_email_rewritten_url_manual(self):
        src = GO_HDR + 'x := `a@mattermost.com https://mattermost.com/a`\n'
        r = proc("go", src)
        self.assertEqual(r.text, GO_HDR + 'x := `a@stickypigeon.example https://mattermost.com/a`\n')
        self.assertEqual(len(r.manual), 1)

    def test_package_model_plain_ref(self):
        src = '// Copyright header\n\npackage model\n\nvar X = "https://docs.mattermost.com/a"\n'
        r = self.rw("go", src, src.replace('"https://docs.mattermost.com/a"', 'ProductLinkBase + "/docs/a"'))
        self.assertFalse(r.needs_import)

    def test_package_modelx_is_not_model(self):
        src = 'package modelx\n\nvar X = "https://docs.mattermost.com/a"\n'
        r = proc("go", src)
        self.assertIn("model.ProductLinkBase", r.text)
        self.assertTrue(r.needs_import)

    def test_other_package_without_import_needs_import(self):
        r = self.g('var X = "https://docs.mattermost.com/a"\n',
                   'var X = model.ProductLinkBase + "/docs/a"\n', hdr="package app\n\n")
        self.assertTrue(r.needs_import)

    def test_grouped_import_detected(self):
        hdr = 'package app\n\nimport (\n\t"fmt"\n\n\t"github.com/mattermost/mattermost/server/public/model"\n)\n\n'
        r = self.g('var X = "https://mattermost.com/a"\n', 'var X = model.ProductLinkBase + "/a"\n', hdr=hdr)
        self.assertFalse(r.needs_import)

    def test_email_only_needs_no_import(self):
        r = self.g('var X = "a@mattermost.com"\n', 'var X = "a@stickypigeon.example"\n',
                   hdr="package app\n\n")
        self.assertFalse(r.needs_import)

    def test_double_slash_inside_string_is_not_comment(self):
        self.g('x := "https://docs.mattermost.com/a" + "https://mattermost.com/b"\n',
               'x := model.ProductLinkBase + "/docs/a" + model.ProductLinkBase + "/b"\n', 2)

    def test_trailing_line_comment_untouched(self):
        self.g('x := "https://docs.mattermost.com/a" // https://docs.mattermost.com/c\n',
               'x := model.ProductLinkBase + "/docs/a" // https://docs.mattermost.com/c\n', 1)

    def test_comments_untouched(self):
        src = GO_HDR + '// see "https://docs.mattermost.com/a"\n/* x@mattermost.com\n"https://mattermost.com" */\n'
        self.same("go", src)

    def test_rune_literal_quote_does_not_open_string(self):
        self.g("c := '\"'\nx := \"https://mattermost.com/a\"\n",
               "c := '\"'\nx := model.ProductLinkBase + \"/a\"\n")

    def test_escaped_rune_quote(self):
        self.g("c := '\\''\nx := \"https://mattermost.com/a\"\n",
               "c := '\\''\nx := model.ProductLinkBase + \"/a\"\n")

    def test_apostrophe_in_string(self):
        self.g('x := "don\'t miss https://docs.mattermost.com/a"\n',
               'x := "don\'t miss " + model.ProductLinkBase + "/docs/a"\n')

    def test_url_then_concat(self):
        self.g('x := "https://docs.mattermost.com/" + p\n',
               'x := model.ProductLinkBase + "/docs/" + p\n')

    def test_skip_host_in_go_untouched(self):
        self.same("go", GO_HDR + 'x := "https://push.mattermost.com"\n')

    def test_sentence_end_in_go(self):
        self.g('x := "Visit https://mattermost.com."\n',
               'x := "Visit " + model.ProductLinkBase + "."\n')

    def test_empty_and_no_match(self):
        self.same("go", "")
        self.same("go", GO_HDR + 'x := ""\n')


# ===================================================================== ts
class TsTest(Base):
    def t(self, body, want, repl=None, hdr=TS_HDR):
        return self.rw("ts", hdr + body, hdr + want, repl)

    def test_regex_literal_untouched(self):
        self.same("ts", TS_HDR + "const re = /https:\\/\\/docs\\.mattermost\\.com\\/a/;\n")

    def test_regex_literal_ending_in_slash_then_string(self):
        """`\\//` closing a regex is not a line comment; a URL string after it must still be rewritten."""
        self.t("const re = /^https?:\\/\\//; const u = 'https://docs.mattermost.com/a';\n",
               "const re = /^https?:\\/\\//; const u = `%s/docs/a`;\n" % PLB)

    def test_jsx_text_url_not_silently_dropped(self):
        """A URL in JSX text is not a string token: it must be rewritten or reported MANUAL."""
        src = TS_HDR + "const C = () => <p>See https://docs.mattermost.com/a for help</p>;\n"
        r = proc("ts", src)
        self.assertTrue(r.text != src or r.manual, "JSX-text URL neither rewritten nor reported")

    def test_jsx_text_url_before_href_same_line(self):
        """`//` of a JSX-text URL must not hide a later href on the same line."""
        self.t('const C = () => <p>http://x.example <a href="https://docs.mattermost.com/a">d</a></p>;\n',
               'const C = () => <p>http://x.example <a href={`%s/docs/a`}>d</a></p>;\n' % PLB)

    def test_object_key_stays_valid(self):
        """A template literal is not a valid object key; must be computed `[...]` or left/MANUAL."""
        src = TS_HDR + "const m = {'https://docs.mattermost.com/a': 1};\n"
        r = proc("ts", src)
        self.assertNotRegex(r.text, r"[{,]\s*`[^`]*`\s*:", "template literal used as object key")

    def test_apostrophe_in_jsx_text_before_href(self):
        self.t('const C = () => <p>Don\'t miss <a href="https://docs.mattermost.com/a">docs</a></p>;\n',
               'const C = () => <p>Don\'t miss <a href={`%s/docs/a`}>docs</a></p>;\n' % PLB)

    def test_apostrophe_line_before_single_quoted_href(self):
        self.t("const C = () => <p>It's here</p>;\nconst D = <a href='https://docs.mattermost.com/a'/>;\n",
               "const C = () => <p>It's here</p>;\nconst D = <a href={`%s/docs/a`}/>;\n" % PLB)

    def test_leading_apostrophe_pair_in_jsx_text_spanning_href(self):
        """'Tis ... isn't — a non-alnum-preceded apostrophe must not swallow JSX into a string."""
        self.t("const C = () => <p>'Tis <a href=\"https://docs.mattermost.com/a\">x</a> isn't</p>;\n",
               "const C = () => <p>'Tis <a href={`%s/docs/a`}>x</a> isn't</p>;\n" % PLB)

    def test_href_braced_single_quote(self):
        self.t("const a = <a href={'https://docs.mattermost.com/a'}>x</a>;\n",
               "const a = <a href={`%s/docs/a`}>x</a>;\n" % PLB)

    def test_href_double_quote(self):
        self.t('const a = <a href="https://mattermost.com/a">x</a>;\n',
               'const a = <a href={`%s/a`}>x</a>;\n' % PLB)

    def test_data_attribute_with_dash(self):
        self.t('const a = <a data-href="https://mattermost.com/a">x</a>;\n',
               'const a = <a data-href={`%s/a`}>x</a>;\n' % PLB)

    def test_default_message_colon_literal(self):
        r = self.t("const m = {id: 'x', defaultMessage: 'See https://docs.mattermost.com/a.'};\n",
                   "const m = {id: 'x', defaultMessage: 'See %s/docs/a.'};\n" % B)
        self.assertFalse(r.needs_import)

    def test_default_message_jsx_attr_literal(self):
        self.t('const a = <F id="x" defaultMessage="Read {link}https://docs.mattermost.com/a"/>;\n',
               'const a = <F id="x" defaultMessage="Read {link}%s/docs/a"/>;\n' % B)

    def test_default_message_multiline_literal(self):
        self.t("defineMessage({\n    id: 'x',\n    defaultMessage:\n        'https://docs.mattermost.com/a',\n});\n",
               "defineMessage({\n    id: 'x',\n    defaultMessage:\n        '%s/docs/a',\n});\n" % B)

    def test_default_message_braced_jsx_attr_literal(self):
        """defaultMessage={'...'} is still a message literal (formatjs needs a plain string)."""
        self.t("const a = <F id='x' defaultMessage={'https://docs.mattermost.com/a'}/>;\n",
               "const a = <F id='x' defaultMessage={'%s/docs/a'}/>;\n" % B)

    def test_values_link_next_to_default_message(self):
        self.t("<F defaultMessage='See {link}' values={{link: 'https://docs.mattermost.com/a'}}/>;\n",
               "<F defaultMessage='See {link}' values={{link: `%s/docs/a`}}/>;\n" % PLB)

    def test_template_literal_with_expression(self):
        self.t("const u = `https://docs.mattermost.com/${p}?x=1`;\n",
               "const u = `%s/docs/${p}?x=1`;\n" % PLB)

    def test_template_literal_nested_braces_in_expr(self):
        self.t("const u = `${f({a: 1})} https://mattermost.com/a`;\n",
               "const u = `${f({a: 1})} %s/a`;\n" % PLB)

    def test_sq_string_with_dollar_brace_is_escaped(self):
        self.t("const s = 'cost ${a} at https://mattermost.com/a';\n",
               "const s = `cost \\${a} at %s/a`;\n" % PLB)

    def test_dq_string_with_backtick_escaped(self):
        self.t('const s = "run `x` at https://mattermost.com/a";\n',
               "const s = `run \\`x\\` at %s/a`;\n" % PLB)

    def test_escaped_quote_unescaped_in_template(self):
        self.t("const s = 'it\\'s https://docs.mattermost.com/a';\n",
               "const s = `it's %s/docs/a`;\n" % PLB)

    def test_email_only_stays_plain_string(self):
        r = self.t("const s = 'mail x@mattermost.com';\n", "const s = 'mail x@stickypigeon.example';\n",
                   hdr="")
        self.assertFalse(r.needs_import)

    def test_needs_import_without_import(self):
        r = self.t("const s = 'https://mattermost.com/a';\n", "const s = `%s/a`;\n" % PLB, hdr="")
        self.assertTrue(r.needs_import)

    def test_comments_untouched(self):
        self.same("ts", TS_HDR + "// https://docs.mattermost.com/a\n/** @see https://mattermost.com/b */\n"
                  "const C = () => <div>{/* https://mattermost.com/c */}</div>;\n")

    def test_string_then_line_comment(self):
        self.t("const u = 'https://docs.mattermost.com/a'; // https://mattermost.com/b\n",
               "const u = `%s/docs/a`; // https://mattermost.com/b\n" % PLB, 1)

    def test_skip_host_untouched(self):
        self.same("ts", TS_HDR + "const u = 'https://hpns-global.mattermost.com/x';\n")


# ===================================================================== catalogs
class CatalogTest(Base):
    def test_plural_dict_values(self):
        src = json.dumps([{"id": "a", "translation": {"one": "See https://docs.mattermost.com/a.",
                                                       "other": "See https://mattermost.com/b"}}], indent=2)
        r = self.rw("catalogs", src, src.replace("https://docs.mattermost.com", B + "/docs")
                    .replace("https://mattermost.com", B))
        data = json.loads(r.text)
        self.assertEqual(list(data[0]["translation"]), ["one", "other"])
        self.assertEqual(data[0]["translation"]["one"], "See %s/docs/a." % B)

    def test_escaped_quotes(self):
        src = '{\n  "k": "<a href=\\"https://docs.mattermost.com/a\\">d</a> x@mattermost.com"\n}\n'
        r = self.rw("catalogs", src, src.replace("https://docs.mattermost.com", B + "/docs")
                    .replace("@mattermost.com", "@stickypigeon.example"), 2)
        self.assertEqual(json.loads(r.text)["k"], '<a href="%s/docs/a">d</a> x@stickypigeon.example' % B)

    def test_newline_escape_after_url(self):
        src = '{"k": "https://docs.mattermost.com/a\\nnext"}'
        r = self.rw("catalogs", src, '{"k": "%s/docs/a\\nnext"}' % B)
        self.assertEqual(json.loads(r.text)["k"], "%s/docs/a\nnext" % B)

    def test_non_ascii_neighbours(self):
        src = '{"de": "Siehe https://docs.mattermost.com/a für Hilfe", "zh": "请访问https://mattermost.com/b。", "e": "\\u00e9"}'
        r = self.rw("catalogs", src, src.replace("https://docs.mattermost.com", B + "/docs")
                    .replace("https://mattermost.com", B))
        d = json.loads(r.text)
        self.assertEqual(list(d), ["de", "zh", "e"])
        self.assertEqual(d["de"], "Siehe %s/docs/a für Hilfe" % B)
        self.assertIn("\\u00e9", r.text)  # existing escapes untouched

    def test_key_order_preserved_large(self):
        src = json.dumps({"k%03d" % i: "https://mattermost.com/%d" % i for i in range(50, 0, -1)},
                         indent=2, ensure_ascii=False)
        r = proc("catalogs", src)
        self.assertEqual(list(json.loads(r.text)), list(json.loads(src)))

    def test_invalid_json_raises_value_error(self):
        with self.assertRaises(ValueError):
            proc("catalogs", '{"k": "https://mattermost.com/a",}')

    def test_no_match_invalid_json_not_checked(self):
        self.same("catalogs", '{"k": "nothing",}')


# ===================================================================== templates
class TemplatesTest(Base):
    def test_mjml_href(self):
        self.rw("templates", '<mj-button href="https://mattermost.com/pl/x">Go</mj-button>\n',
                '<mj-button href="%s/pl/x">Go</mj-button>\n' % B)

    def test_mjml_image_and_go_template(self):
        self.rw("templates",
                '<mj-image src="https://docs.mattermost.com/i.png" /><a href="https://docs.mattermost.com/{{.Props.P}}">',
                '<mj-image src="%s/docs/i.png" /><a href="%s/docs/{{.Props.P}}">' % (B, B))

    def test_html_mailto(self):
        self.rw("templates", '<a href="mailto:x@mattermost.com">x@mattermost.com</a>',
                '<a href="mailto:x@stickypigeon.example">x@stickypigeon.example</a>', 2)


# ===================================================================== file skipping
class SkipFileTest(unittest.TestCase):
    def test_skipped(self):
        for rel in ("server/channels/app/foo_test.go", "webapp/channels/src/a.test.tsx",
                    "webapp/channels/src/a.test.js", "e2e-tests/tests/a.ts", "tests/a.go",
                    "server/tests/x.go", "server/channels/testdata/x.json",
                    "server/channels/store/storetest/x.go", "server/platform/searchtest/x.go",
                    "server/channels/app/test_suite.go",
                    "server/cmd/mmctl/commands/sampledata_util.go",
                    "server/public/model/config.go", "server/public/model/push_notification.go",
                    "server\\public\\model\\config.go", "server\\channels\\app\\foo_test.go"):
            with self.subTest(rel=rel):
                self.assertTrue(RL.skip_file(rel))

    def test_not_skipped(self):
        for rel in ("server/channels/app/latest.go", "server/channels/app/contest.go",
                    "server/public/model/config_x.go", "server/public/model/myconfig.go",
                    "server/public/model/push_notification_x.go", "server/channels/app/test.go",
                    "webapp/channels/src/test_utils.ts", "server/channels/app/testing.go",
                    "server/x/sampledata_util.go"):
            with self.subTest(rel=rel):
                self.assertFalse(RL.skip_file(rel))


# ===================================================================== CLI
SCRATCH_FILES = {
    "go": ("a.go", GO_HDR + 'var X = "https://docs.mattermost.com/a"\n'),
    "ts": ("a.tsx", TS_HDR + "const a = <a href='https://docs.mattermost.com/a'/>;\n"),
    "catalogs": ("en.json", '{\n  "k": "Siehe https://docs.mattermost.com/a für"\n}\n'),
    "templates": ("t.mjml", '<mj-button href="https://mattermost.com/a">x</mj-button>\r\n'),
}


class CliTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="rl_")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def cli(self, *args):
        return subprocess.run([sys.executable, SCRIPT, *args], capture_output=True,
                              cwd=ROOT, encoding="utf-8", errors="replace")

    def write(self, name, text):
        p = os.path.join(self.tmp, name)
        with open(p, "wb") as f:
            f.write(text.encode("utf-8"))
        return p

    def test_dry_run_writes_nothing_every_mode(self):
        for mode, (name, text) in SCRATCH_FILES.items():
            with self.subTest(mode=mode):
                p = self.write(name, text)
                before = open(p, "rb").read()
                r = self.cli(mode, "--dry-run", p)
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertEqual(open(p, "rb").read(), before)
                self.assertIn("+++ b/", r.stdout)
                self.assertIn("changed: 1", r.stdout)

    def test_write_mode_then_idempotent_and_bytes_preserved(self):
        for mode, (name, text) in SCRATCH_FILES.items():
            with self.subTest(mode=mode):
                p = self.write(name, text)
                self.assertEqual(self.cli(mode, p).returncode, 0)
                once = open(p, "rb").read()
                self.assertNotEqual(once, text.encode("utf-8"))
                self.assertNotIn(b"docs.mattermost.com", once)
                if mode == "catalogs":
                    self.assertIn("für".encode("utf-8"), once)  # UTF-8 kept, not \u-escaped
                    json.loads(once.decode("utf-8"))
                if mode == "templates":
                    self.assertTrue(once.endswith(b"\r\n"))  # CRLF preserved
                r = self.cli(mode, p)
                self.assertIn("changed: 0", r.stdout)
                self.assertEqual(open(p, "rb").read(), once)

    def test_dir_arg_filters_by_mode_extension(self):
        self.write("a.go", SCRATCH_FILES["go"][1])
        self.write("b.ts", "const u = 'https://mattermost.com/a';\n")
        r = self.cli("go", "--dry-run", self.tmp)
        self.assertIn("files scanned: 1,", r.stdout)

    def test_invalid_catalog_reported_and_untouched(self):
        p = self.write("bad.json", '{"k": "https://mattermost.com/a",}')
        r = self.cli("catalogs", p)
        self.assertEqual(open(p, "rb").read(), b'{"k": "https://mattermost.com/a",}')
        self.assertIn("ERROR", r.stderr)

    def test_test_file_skipped_by_cli(self):
        p = self.write("x_test.go", SCRATCH_FILES["go"][1])
        r = self.cli("go", p)
        self.assertIn("files scanned: 0,", r.stdout)
        self.assertEqual(open(p, encoding="utf-8").read(), SCRATCH_FILES["go"][1])

    def test_unknown_mode_rejected(self):
        r = self.cli("python", "--dry-run")
        self.assertNotEqual(r.returncode, 0)

    def test_mode_required(self):
        r = self.cli("--dry-run")
        self.assertNotEqual(r.returncode, 0)


class RealRepoDryRunTest(unittest.TestCase):
    """Dry-run against the real tree: nothing written, no skipped file/host touched."""

    def dry(self, mode):
        r = subprocess.run([sys.executable, SCRIPT, mode, "--dry-run"], cwd=ROOT, capture_output=True,
                           encoding="utf-8", errors="replace")
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assert_not_written(r.stdout)
        return r.stdout

    def assert_not_written(self, out):
        """Every '-' line of the dry-run diff is still in its file (git status is not used:
        other work may be editing the tree concurrently)."""
        cur, removed = None, {}
        for line in out.splitlines():
            if line.startswith("+++ b/"):
                cur = line[6:]
                removed[cur] = []
            elif cur and line.startswith("-") and not line.startswith("---"):
                removed[cur].append(line[1:])
        for rel, lines in removed.items():
            with open(os.path.join(ROOT, *rel.split("/")), encoding="utf-8", newline="") as f:
                text = f.read()
            for l in lines:
                self.assertIn(l, text, "%s was rewritten by --dry-run" % rel)

    def listed_files(self, out):
        files = set(re.findall(r"^\+\+\+ b/(\S+)", out, re.M))
        files |= {m.rsplit(":", 1)[0] for m in re.findall(r"^(?:MANUAL|NEEDS_IMPORT) (\S+)", out, re.M)}
        return files

    def assert_push_lines_unchanged(self, out):
        push = re.compile(r"(?:push[\w.-]*|hpns-[\w.-]*)\.mattermost\.com")
        minus = [len(push.findall(l)) for l in out.splitlines() if l.startswith("-") and not l.startswith("---")]
        plus = [len(push.findall(l)) for l in out.splitlines() if l.startswith("+") and not l.startswith("+++")]
        self.assertEqual(sum(minus), sum(plus), "a push/hpns host was rewritten")

    def assert_swept(self, mode):
        """A mode whose sweep has landed: the dry-run finds nothing left to do."""
        out = self.dry(mode)
        self.assertIn("== SUMMARY mode=%s (dry-run)" % mode, out)
        self.assertRegex(out, r"files scanned: [1-9]\d*, changed: 0, replacements: 0, MANUAL: 0, NEEDS_IMPORT: 0,")
        self.assertEqual(self.listed_files(out), set())
        return out

    def test_go_dry_run(self):
        # LGO has not run yet; must hold before and after it lands (an empty diff passes).
        out = self.dry("go")
        files = self.listed_files(out)
        self.assertEqual([f for f in files if f.endswith("_test.go")], [])
        self.assertEqual([f for f in files if RL.skip_file(f)], [])
        self.assertNotRegex(out, r"(?m)^\+.*\b(?:push|hpns-)[\w.-]*\.mattermost\.com.*ProductLinkBase")
        self.assert_push_lines_unchanged(out)
        self.assertIn("(dry-run)", out)

    def test_ts_dry_run(self):
        # LTS landed: the webapp sources are fully swept.
        self.assert_swept("ts")

    def test_catalogs_dry_run(self):
        # LTS landed: webapp locales and server/i18n are fully swept.
        self.assert_swept("catalogs")

    def test_templates_dry_run(self):
        # S3 landed: server templates are fully swept.
        self.assert_swept("templates")


if __name__ == "__main__":
    unittest.main()
