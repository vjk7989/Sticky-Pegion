"""LTS AC6: rebrand_links.py ts-mode PRODUCT_LINK_BASE import insertion (stdlib unittest).

Run from the repo root:
    python -m unittest branding.tests.test_rebrand_links_imports -v

ensure_import() is driven directly with repo-relative paths; run() is driven on
temp files with relpath() pointed at a fake repo-relative path, so the
channels/src vs mattermost-redux branches are reachable without touching the repo.
"""
import contextlib
import importlib.util
import io
import os
import shutil
import tempfile
import unittest
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SCRIPT = os.path.join(ROOT, "branding", "rebrand_links.py")


def load_module():
    spec = importlib.util.spec_from_file_location("rebrand_links_imports_under_test", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


RL = load_module()
B = "https://stickypigeon.example"
CH = "webapp/channels/src/components/x/y.tsx"
UT = "webapp/channels/src/utils/z.ts"
RX = "webapp/channels/src/packages/mattermost-redux/src/selectors/entities/a.ts"
PF = "webapp/platform/components/src/a/b.tsx"
USE = "const a = `${PRODUCT_LINK_BASE}/x`;\n"
PLB_IMPORT = "import {PRODUCT_LINK_BASE} from 'utils/constants';"
LOCAL = "const PRODUCT_LINK_BASE = '%s';" % B


def ei(text, rel=CH):
    return RL.ensure_import(text, rel, B)


class EnsureImportMerge(unittest.TestCase):
    def check(self, src, want, rel=CH):
        got = ei(src, rel)
        self.assertEqual(got, want)
        self.assertEqual(ei(got, rel), got, "not idempotent")

    def test_merge_single_line(self):
        self.check("import {A} from 'utils/constants';\n" + USE,
                   "import {A, PRODUCT_LINK_BASE} from 'utils/constants';\n" + USE)

    def test_merge_single_line_spaced_braces(self):
        self.check("import { A, B } from 'utils/constants';\n" + USE,
                   "import {A, B, PRODUCT_LINK_BASE} from 'utils/constants';\n" + USE)

    def test_merge_empty_braces(self):
        self.check("import {} from 'utils/constants';\n" + USE,
                   "import {PRODUCT_LINK_BASE} from 'utils/constants';\n" + USE)

    def test_merge_multi_line_trailing_comma(self):
        self.check("import {\n    A,\n    B,\n} from 'utils/constants';\n" + USE,
                   "import {\n    A,\n    B,\n    PRODUCT_LINK_BASE,\n} from 'utils/constants';\n" + USE)

    def test_merge_multi_line_without_trailing_comma(self):
        self.check("import {\n    A,\n    B\n} from 'utils/constants';\n" + USE,
                   "import {\n    A,\n    B,\n    PRODUCT_LINK_BASE,\n} from 'utils/constants';\n" + USE)

    def test_merge_default_import(self):
        self.check("import Constants from 'utils/constants';\n" + USE,
                   "import Constants, {PRODUCT_LINK_BASE} from 'utils/constants';\n" + USE)

    def test_merge_default_plus_named(self):
        self.check("import Constants, {A} from 'utils/constants';\n" + USE,
                   "import Constants, {A, PRODUCT_LINK_BASE} from 'utils/constants';\n" + USE)

    def test_merge_relative_dot_constants_inside_utils(self):
        self.check("import {LicenseLinks} from './constants';\n" + USE,
                   "import {LicenseLinks, PRODUCT_LINK_BASE} from './constants';\n" + USE, UT)

    def test_merge_relative_parent_constants_from_utils_subdir(self):
        self.check("import {A} from '../constants';\n" + USE,
                   "import {A, PRODUCT_LINK_BASE} from '../constants';\n" + USE,
                   "webapp/channels/src/utils/sub/z.ts")

    def test_dot_constants_outside_utils_is_not_merged(self):
        # './constants' in components/x is a different module: add a real utils import.
        got = ei("import {A} from './constants';\n" + USE)
        self.assertIn("import {A} from './constants';", got)
        self.assertIn(PLB_IMPORT, got)
        self.assertLess(got.index(PLB_IMPORT), got.index("import {A} from './constants';"))

    def test_type_only_import_is_not_merged(self):
        got = ei("import type {T} from 'utils/constants';\n" + USE)
        self.assertIn("import type {T} from 'utils/constants';", got)
        self.assertIn(PLB_IMPORT, got)

    def test_crlf_single_line_merge(self):
        src = ("import {A} from 'utils/constants';\n" + USE).replace("\n", "\r\n")
        self.check(src, ("import {A, PRODUCT_LINK_BASE} from 'utils/constants';\n" + USE).replace("\n", "\r\n"))

    def test_crlf_multi_line_merge(self):
        src = ("import {\n    A,\n    B,\n} from 'utils/constants';\n" + USE).replace("\n", "\r\n")
        want = ("import {\n    A,\n    B,\n    PRODUCT_LINK_BASE,\n} from 'utils/constants';\n" + USE).replace("\n", "\r\n")
        self.check(src, want)
        self.assertNotIn("\n", ei(src).replace("\r\n", ""))

    def test_namespace_import_still_gets_access(self):
        # `import * as C` has no default name to extend: the result must still expose the name.
        src = "import * as C from 'utils/constants';\n" + USE
        got = ei(src)
        self.assertTrue(RL._has_plb(got), "no PRODUCT_LINK_BASE import added:\n" + got)

    def test_import_line_with_trailing_comment_is_merged_not_duplicated(self):
        src = "import {A} from 'utils/constants'; // eslint-disable-line\n" + USE
        got = ei(src)
        self.assertEqual(got.count("from 'utils/constants'"), 1, got)
        self.assertTrue(RL._has_plb(got))


class EnsureImportNewStatement(unittest.TestCase):
    def check(self, src, want, rel=CH):
        got = ei(src, rel)
        self.assertEqual(got, want)
        self.assertEqual(ei(got, rel), got, "not idempotent")

    def test_new_group_before_relative_imports(self):
        self.check("import React from 'react';\n\nimport {A} from './a';\n\n" + USE,
                   "import React from 'react';\n\n" + PLB_IMPORT + "\n\nimport {A} from './a';\n\n" + USE)

    def test_new_group_before_parent_relative_imports(self):
        self.check("import React from 'react';\n\nimport {A} from '../a';\n\n" + USE,
                   "import React from 'react';\n\n" + PLB_IMPORT + "\n\nimport {A} from '../a';\n\n" + USE)

    def test_sorted_into_existing_utils_group(self):
        self.check("import {A} from 'utils/a';\nimport {Z} from 'utils/z';\n" + USE,
                   "import {A} from 'utils/a';\n" + PLB_IMPORT + "\nimport {Z} from 'utils/z';\n" + USE)

    def test_first_in_utils_group_when_alphabetically_first(self):
        self.check("import {Z} from 'utils/z';\n" + USE,
                   PLB_IMPORT + "\nimport {Z} from 'utils/z';\n" + USE)

    def test_before_types_group(self):
        self.check("import {A} from 'utils/a';\n\nimport type {S} from 'types/store';\n" + USE,
                   "import {A} from 'utils/a';\n" + PLB_IMPORT + "\n\nimport type {S} from 'types/store';\n" + USE)

    def test_types_only_gets_new_group_before(self):
        self.check("import type {S} from 'types/store';\n" + USE,
                   PLB_IMPORT + "\n\nimport type {S} from 'types/store';\n" + USE)

    def test_after_components_group(self):
        self.check("import React from 'react';\n\nimport Foo from 'components/foo';\n\nimport {A} from './a';\n" + USE,
                   "import React from 'react';\n\nimport Foo from 'components/foo';\n\n" + PLB_IMPORT +
                   "\n\nimport {A} from './a';\n" + USE)

    def test_after_last_import_when_nothing_ranks_higher(self):
        self.check("import React from 'react';\n" + USE,
                   "import React from 'react';\n\n" + PLB_IMPORT + "\n" + USE)

    def test_no_imports_goes_after_license_header(self):
        hdr = "// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.\n// See LICENSE.txt for license information.\n\n"
        self.check(hdr + USE, hdr + PLB_IMPORT + "\n\n" + USE)

    def test_crlf_new_group(self):
        src = ("import React from 'react';\n\nimport {A} from './a';\n\n" + USE).replace("\n", "\r\n")
        got = ei(src)
        self.assertEqual(got, ("import React from 'react';\n\n" + PLB_IMPORT + "\n\nimport {A} from './a';\n\n" + USE).replace("\n", "\r\n"))
        self.assertNotIn("\n", got.replace("\r\n", ""))


class EnsureImportNoOp(unittest.TestCase):
    def test_already_imported(self):
        src = PLB_IMPORT + "\n" + USE
        self.assertEqual(ei(src), src)

    def test_already_imported_multi_line(self):
        src = "import {\n    A,\n    PRODUCT_LINK_BASE,\n} from 'utils/constants';\n" + USE
        self.assertEqual(ei(src), src)

    def test_local_const_present_gets_no_import(self):
        src = "import React from 'react';\n\n" + LOCAL + "\n" + USE
        self.assertEqual(ei(src), src)

    def test_exported_local_const_gets_no_import(self):
        src = "export " + LOCAL + "\n" + USE
        self.assertEqual(ei(src, "webapp/channels/src/utils/constants.tsx"), src)

    def test_no_use_no_change(self):
        src = "import React from 'react';\nconst a = 'https://stickypigeon.example/x';\n"
        self.assertEqual(ei(src), src)


class EnsureImportLocalConst(unittest.TestCase):
    def test_redux_gets_local_const_not_utils_import(self):
        src = "import {A} from 'mattermost-redux/x';\n\n" + USE
        got = ei(src, RX)
        self.assertNotIn("utils/", got)
        self.assertEqual(got, "import {A} from 'mattermost-redux/x';\n\n" + LOCAL + "\n\n" + USE)
        self.assertEqual(ei(got, RX), got)

    def test_redux_ignores_existing_utils_constants_import(self):
        # Reported behaviour: even if a redux file imports utils/constants, a local const is added.
        src = "import {A} from 'utils/constants';\n" + USE
        got = ei(src, RX)
        self.assertIn(LOCAL, got)
        self.assertNotIn("{A, PRODUCT_LINK_BASE}", got)

    def test_redux_without_imports_const_at_top(self):
        self.assertEqual(ei(USE, RX), LOCAL + "\n\n" + USE)

    def test_platform_gets_local_const(self):
        src = "import React from 'react';\n" + USE
        self.assertEqual(ei(src, PF), "import React from 'react';\n\n" + LOCAL + "\n" + USE)

    def test_local_const_uses_custom_base(self):
        got = RL.ensure_import(USE, RX, "https://other.example")
        self.assertTrue(got.startswith("const PRODUCT_LINK_BASE = 'https://other.example';"))

    def test_local_const_crlf(self):
        src = ("import {A} from 'x/y';\n" + USE).replace("\n", "\r\n")
        got = ei(src, RX)
        self.assertNotIn("\n", got.replace("\r\n", ""))


class RunOnTempFiles(unittest.TestCase):
    """Drive run() end to end; relpath() maps the temp file to a fake repo path."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="rl_imports_")
        self.orig_relpath = RL.relpath

    def tearDown(self):
        RL.relpath = self.orig_relpath
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_on(self, name, text, fake_rel, dry=False):
        p = Path(self.tmp) / name
        with open(p, "w", encoding="utf-8", newline="") as fh:
            fh.write(text)
        RL.relpath = lambda f: fake_rel
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(io.StringIO()):
            RL.run("ts", B, dry, [str(p)])
        with open(p, encoding="utf-8", newline="") as fh:
            return fh.read(), buf.getvalue()

    def test_channels_file_gets_import_and_rewrite(self):
        out, log = self.run_on("a.tsx", "import {A} from 'utils/constants';\n\nconst u = 'https://mattermost.com/pl/x';\n", CH)
        self.assertEqual(out, "import {A, PRODUCT_LINK_BASE} from 'utils/constants';\n\nconst u = `${PRODUCT_LINK_BASE}/pl/x`;\n")
        self.assertIn("NEEDS_IMPORT: 0", log)

    def test_second_run_is_noop(self):
        src = "import React from 'react';\n\nconst u = 'https://docs.mattermost.com/a.html#b';\n"
        out1, _ = self.run_on("b.tsx", src, CH)
        out2, log = self.run_on("b.tsx", out1, CH)
        self.assertEqual(out1, out2)
        self.assertEqual(out1.count("PRODUCT_LINK_BASE}"), 2)
        self.assertIn("`${PRODUCT_LINK_BASE}/docs/a.html#b`", out1)

    def test_crlf_file_preserved(self):
        src = "import {A} from 'utils/a';\r\n\r\nconst u = 'https://mattermost.com/x';\r\n"
        out, _ = self.run_on("c.ts", src, CH)
        self.assertNotIn("\n", out.replace("\r\n", ""))
        self.assertIn(PLB_IMPORT + "\r\n", out)

    def test_redux_file_gets_local_const(self):
        out, _ = self.run_on("d.ts", "import {A} from './b';\n\nconst u = 'https://mattermost.com/x';\n", RX)
        self.assertNotIn("utils/", out)
        self.assertIn(LOCAL, out)
        self.assertIn("`${PRODUCT_LINK_BASE}/x`", out)

    def test_mailto_only_rewrite_adds_no_import(self):
        src = "import React from 'react';\n\nconst m = 'mailto:support@mattermost.com';\n"
        out, log = self.run_on("e.tsx", src, CH)
        self.assertEqual(out, "import React from 'react';\n\nconst m = 'mailto:support@stickypigeon.example';\n")
        self.assertNotIn("PRODUCT_LINK_BASE", out)

    def test_push_only_file_unchanged(self):
        src = "const p = 'https://push.mattermost.com';\n"
        out, _ = self.run_on("f.ts", src, CH)
        self.assertEqual(out, src)

    def test_dry_run_does_not_write(self):
        src = "const u = 'https://mattermost.com/x';\n"
        out, log = self.run_on("g.ts", src, CH, dry=True)
        self.assertEqual(out, src)
        self.assertIn("+import {PRODUCT_LINK_BASE} from 'utils/constants';", log)

    def test_test_files_are_skipped(self):
        src = "const u = 'https://mattermost.com/x';\n"
        out, _ = self.run_on("h.test.ts", src, "webapp/channels/src/components/x/h.test.ts")
        self.assertEqual(out, src)


if __name__ == "__main__":
    unittest.main()
