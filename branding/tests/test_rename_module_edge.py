"""Edge-case tests for branding/rename_module.py (P4.3.1; temp dirs, no git).

Spec: docs/plans/phase-4-stage3.md, "Rename script rules" and "Edge cases".
Run from the repo root:
    python -m unittest branding.tests.test_rename_module_edge -v
RENAME_MODULE_SCRIPT may point at another copy of the script (mutation runs).
"""
import contextlib
import importlib.util
import io
import os
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(os.environ.get('RENAME_MODULE_SCRIPT') or
              Path(__file__).resolve().parent.parent / 'rename_module.py')
_spec = importlib.util.spec_from_file_location('rename_module_edge_under_test', SCRIPT)
rm = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rm)

OLD = 'github.com/mattermost/mattermost/server/v8'
NEW = 'github.com/stickypigeon/sticky-pigeon/server'
OLDB = OLD.encode()
NEWB = NEW.encode()
TD = 'tools/mattermost-govet/rawSql/testdata/src/github.com/'
OLD_TD = TD + 'mattermost/mattermost/server/v8'
NEW_TD = TD + 'stickypigeon/sticky-pigeon/server'


class Base(unittest.TestCase):
    def setUp(self):
        self._td = tempfile.TemporaryDirectory()
        self.addCleanup(self._td.cleanup)
        self.root = Path(self._td.name)

    def put(self, rel, data, mtime=None):
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data if isinstance(data, bytes) else data.encode())
        if mtime is not None:
            os.utime(p, (mtime, mtime))
        return p

    def run_cli(self, *args, root=None):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = rm.main([*args, '--root', str(self.root) if root is None else root])
        return rc, out.getvalue()

    def snapshot(self):
        snap = {}
        for dp, _, files in os.walk(self.root):
            for f in files:
                p = Path(dp) / f
                st = p.stat()
                snap[p.relative_to(self.root).as_posix()] = (p.read_bytes(), st.st_mtime_ns)
        return snap

    def lines(self, out):
        return [ln for ln in out.splitlines() if ln.strip()]


class BytesTest(Base):
    def test_lf_file_exact(self):
        raw = b'package a\n\nimport "' + OLDB + b'/app"\n// tail\n'
        p = self.put('server/a/lf.go', raw)
        self.run_cli('--apply')
        self.assertEqual(p.read_bytes(), raw.replace(OLDB, NEWB))

    def test_crlf_file_exact(self):
        raw = b'package a\r\n\r\nimport "' + OLDB + b'/app"\r\n// tail\r\n'
        p = self.put('server/a/crlf.go', raw)
        self.run_cli('--apply')
        self.assertEqual(p.read_bytes(), raw.replace(OLDB, NEWB))

    def test_mixed_and_cr_only_endings_exact(self):
        raw = (b'a\r\nb\n"' + OLDB + b'"\rc\r\n\tgrep server/v8/cmd\n\r\n  \n')
        p = self.put('server/a/mixed.txt', raw)
        self.run_cli('--apply')
        exp = raw.replace(OLDB, NEWB).replace(b'grep server/v8/cmd', b'grep sticky-pigeon/server/cmd')
        self.assertEqual(p.read_bytes(), exp)

    def test_bom_directly_before_path(self):
        raw = b'\xef\xbb\xbf' + OLDB + b'/app\r\n'
        p = self.put('server/a/bom.txt', raw)
        self.run_cli('--apply')
        self.assertEqual(p.read_bytes(), b'\xef\xbb\xbf' + NEWB + b'/app\r\n')

    def test_bom_crlf_utf8_multibyte_kept(self):
        raw = '\ufeff// caf\u00e9 \u2014 \u65e5\u672c\r\nimport "%s"\r\n'.encode('utf-8') % OLDB
        p = self.put('server/a/u.go', raw)
        self.run_cli('--apply')
        self.assertEqual(p.read_bytes(), raw.replace(OLDB, NEWB))

    def test_no_trailing_newline_kept(self):
        raw = b'module ' + OLDB
        p = self.put('server/go.mod', raw)
        self.run_cli('--apply')
        self.assertEqual(p.read_bytes(), b'module ' + NEWB)


class IdempotenceTest(Base):
    def _tree(self):
        self.put('server/go.mod', 'module %s\n\ngo 1.22\n' % OLD)
        self.put('server/Makefile', "grep -vE 'server/v8/cmd/mmctl'\n")
        self.put('server/a.go', 'import "%s/channels/app"\n' % OLD)
        self.put(OLD_TD + '/p/f.go', 'package p\n')

    def test_second_apply_changes_nothing(self):
        self._tree()
        self.assertEqual(self.run_cli('--apply')[0], 0)
        before = self.snapshot()
        rc, out = self.run_cli('--apply')
        self.assertEqual(rc, 0)
        self.assertEqual(self.lines(out), ['0 changed'])
        self.assertEqual(self.snapshot(), before)
        rc, out = self.run_cli('--check')
        self.assertEqual(rc, 0)
        self.assertEqual(self.lines(out), ['0 pending'])

    def test_no_double_rewrite(self):
        self._tree()
        self.run_cli('--apply')
        self.run_cli('--apply')
        for rel, (data, _) in self.snapshot().items():
            self.assertNotIn(b'sticky-pigeon/sticky-pigeon', data, rel)
            self.assertNotIn(b'sticky-pigeon/server/sticky-pigeon', data, rel)
        mk = (self.root / 'server/Makefile').read_bytes()
        self.assertEqual(mk, b"grep -vE 'sticky-pigeon/server/cmd/mmctl'\n")

    def test_r2_does_not_touch_r1_result(self):
        p = self.put('server/a.go', '"%s/cmd/mmctl" server/v8/cmd\n' % OLD)
        self.run_cli('--apply')
        self.assertEqual(p.read_text(),
                         '"%s/cmd/mmctl" sticky-pigeon/server/cmd\n' % NEW)
        self.assertNotIn('sticky-pigeon/sticky-pigeon', p.read_text())

    def test_unchanged_file_not_written_on_apply(self):
        p = self.put('server/plain.go', 'package plain\n', mtime=1000)
        self.put('server/a.go', 'import "%s"\n' % OLD)
        self.run_cli('--apply')
        self.assertEqual(os.stat(p).st_mtime, 1000)


class CheckModeTest(Base):
    def test_check_pending_writes_nothing(self):
        self.put('server/a.go', 'import "%s"\n' % OLD, mtime=2000)
        self.put('server/Makefile', 'grep server/v8/cmd\n', mtime=2000)
        self.put('.cursor/scripts/s.sh', 'echo %s\n' % OLD, mtime=2000)
        self.put(OLD_TD + '/p/f.go', 'package p\n', mtime=2000)
        before = self.snapshot()
        rc, out = self.run_cli('--check')
        self.assertEqual(rc, 1)
        self.assertEqual(self.snapshot(), before)
        self.assertTrue((self.root / OLD_TD).is_dir())
        self.assertFalse((self.root / NEW_TD).exists())
        self.assertEqual(self.lines(out)[-1], '4 pending')

    def test_check_clean_tree_exit_0(self):
        self.put('server/a.go', 'import "%s"\n' % NEW)
        rc, out = self.run_cli('--check')
        self.assertEqual((rc, self.lines(out)), (0, ['0 pending']))

    def test_check_empty_root_exit_0(self):
        rc, out = self.run_cli('--check')
        self.assertEqual((rc, self.lines(out)), (0, ['0 pending']))


class UntouchedTest(Base):
    KEEP = '\n'.join([
        'import "github.com/mattermost/mattermost/server/public/model"',
        'https://github.com/mattermost/mattermost/server/v8/pull/1',
        'http://github.com/mattermost/mattermost/server/v8',
        'https://' + OLD,
        'github.com/mattermost/mattermost-server/server/v8/app',
        'mattermost-server/server/v8',
        'github.com/mattermost/mattermost-plugin-playbooks/server',
        'mattermost-plugin-playbooks/server/v8/x',
        'server/v80/x',
        'server/v8x/y',
        'grep server/v8x',
        OLD + '0/x',
        OLD + 'x',
        OLD + '.1',
        OLD + '-rc',
        'x.' + OLD,
        'a-' + OLD,
        'a_' + OLD,
        'github.com/mattermost/mattermost/tools/mattermost-govet',
        'github.com/mattermost/mattermost/api/v4',
        'github.com/mattermost/mattermost/docs/x',
        '"server/v8"',
        'cd ./server/v8/x',
        'pkg/server/v8/x',
        '',
    ])

    def test_never_touch_forms_inside_server(self):
        p = self.put('server/keep.go', self.KEEP)
        rc, out = self.run_cli('--apply')
        self.assertEqual(rc, 0)
        self.assertEqual(p.read_text(), self.KEEP)
        self.assertEqual(self.lines(out), ['0 changed'])

    def test_escaped_regex_form_not_claimed(self):
        # Spec R1/R2 match only the literal path; the escaped regex form is not
        # in "Rewritten" (P4.3.4 edits the .mjs regex by hand).
        txt = r"const re = /github\.com\/mattermost\/mattermost\/server\/v8/;" + '\n' + \
              r"grep 'github\.com/mattermost/mattermost/server/v8'" + '\n'
        p = self.put('.github/workflows/w.yml', txt)
        self.run_cli('--apply')
        self.assertEqual(p.read_text(), txt)

    def test_server_public_pruned(self):
        data = 'import "%s/app"\ngrep server/v8/cmd\n' % OLD
        a = self.put('server/public/model/a.go', data)
        b = self.put('server/public/go.mod', 'module %s\n' % OLD)
        rc, out = self.run_cli('--check')
        self.assertEqual(rc, 0)
        self.assertEqual(a.read_text(), data)
        self.assertEqual(b.read_text(), 'module %s\n' % OLD)

    def test_public_prune_boundaries(self):
        # only server/public is pruned; server/publicx and server/x/public are walked
        a = self.put('server/publicx/a.go', 'import "%s"\n' % OLD)
        b = self.put('server/channels/public/b.go', 'import "%s"\n' % OLD)
        self.run_cli('--apply')
        self.assertEqual(a.read_text(), 'import "%s"\n' % NEW)
        self.assertEqual(b.read_text(), 'import "%s"\n' % NEW)

    def test_outside_roots_untouched(self):
        data = 'import "%s"\ngrep server/v8/cmd\n' % OLD
        files = [self.put(rel, data) for rel in (
            'docs/a.md', 'NOTICE.txt', 'webapp/a.ts', 'node_modules/a.js',
            'tools/other/a.go', '.github/other.yml', 'verify/a.mjs',
            'e2e-tests/a.ts', 'go.mod')]
        rc, out = self.run_cli('--apply')
        self.assertEqual(rc, 0)
        for f in files:
            self.assertEqual(f.read_text(), data, f)
        self.assertEqual(self.lines(out), ['0 changed'])

    def test_pruned_dirs_under_server_untouched(self):
        data = 'import "%s"\n' % OLD
        files = [self.put(rel, data) for rel in (
            'server/node_modules/x/a.js', 'server/bin/a.sh', 'server/dist/a.txt',
            'server/data/a.txt', 'server/.git/config',
            'server/channels/node_modules/a.js')]
        self.run_cli('--apply')
        for f in files:
            self.assertEqual(f.read_text(), data, f)

    def test_binary_and_non_utf8_skipped(self):
        nul = b'\x00\x01' + OLDB + b'\n'
        bad = b'\xff\xfe' + OLDB + b'\n'          # invalid UTF-8, no NUL
        latin = b'caf\xe9 grep server/v8/cmd\n'   # latin-1, no NUL
        a = self.put('server/a.bin', nul)
        b = self.put('server/b.txt', bad)
        c = self.put('server/Makefile.latin', latin)
        rc, out = self.run_cli('--check')
        self.assertEqual((rc, self.lines(out)), (0, ['0 pending']))
        rc, out = self.run_cli('--apply')
        self.assertEqual(rc, 0)
        self.assertEqual(a.read_bytes(), nul)
        self.assertEqual(b.read_bytes(), bad)
        self.assertEqual(c.read_bytes(), latin)


class RewrittenTest(Base):
    def test_root_import(self):
        p = self.put('server/cmd/main.go', 'import (\n\t"%s"\n)\n' % OLD)
        self.run_cli('--apply')
        self.assertEqual(p.read_text(), 'import (\n\t"%s"\n)\n' % NEW)

    def test_go_mod_module_line(self):
        p = self.put('server/go.mod', 'module %s\n\ngo 1.22\n' % OLD)
        self.run_cli('--apply')
        self.assertEqual(p.read_text(), 'module %s\n\ngo 1.22\n' % NEW)

    def test_trailing_space_form(self):
        p = self.put('server/apperror_baseline.txt', "'%s '\n" % OLD)
        self.run_cli('--apply')
        self.assertEqual(p.read_text(), "'%s '\n" % NEW)

    def test_app_method_form(self):
        p = self.put('server/apperror_baseline.txt',
                     '%s/channels/app.(*App).X\n' % OLD)
        self.run_cli('--apply')
        self.assertEqual(p.read_text(), '%s/channels/app.(*App).X\n' % NEW)

    def test_bare_makefile_grep(self):
        p = self.put('server/Makefile', "\tgo list ./... | grep -vE 'server/v8/cmd/mmctl'\n")
        self.run_cli('--apply')
        self.assertEqual(p.read_text(),
                         "\tgo list ./... | grep -vE 'sticky-pigeon/server/cmd/mmctl'\n")

    def test_line_start_and_ldflags_forms(self):
        txt = ('%s/channels/app\n-X "%s/model.BuildNumber=1"\n(%s)\n' % (OLD, OLD, OLD))
        p = self.put('server/build/release.mk', txt)
        self.run_cli('--apply')
        self.assertEqual(p.read_text(), txt.replace(OLD, NEW))

    def test_every_root_walked(self):
        rels = ('server/a.go', 'tools/mattermost-govet/util.go',
                '.github/workflows/w.yml', '.cursor/scripts/s.sh',
                'verify/edits/e.json')
        files = [self.put(r, '"%s"\n' % OLD) for r in rels]
        rc, out = self.run_cli('--apply')
        self.assertEqual(rc, 0)
        for f in files:
            self.assertEqual(f.read_text(), '"%s"\n' % NEW, f)
        self.assertEqual(self.lines(out)[-1], '5 changed')


class TestdataMoveTest(Base):
    def test_move_byte_identical_and_parents_pruned(self):
        a = b'package p\r\n\xef\xbb\xbf// x\n'
        b = b'\x00\x01\x02bin'
        self.put(OLD_TD + '/p/f.go', a)
        self.put(OLD_TD + '/q/r/g.bin', b)
        self.assertEqual(self.run_cli('--apply')[0], 0)
        self.assertEqual((self.root / NEW_TD / 'p/f.go').read_bytes(), a)
        self.assertEqual((self.root / NEW_TD / 'q/r/g.bin').read_bytes(), b)
        self.assertFalse((self.root / TD / 'mattermost').exists())
        src = self.root / TD[:-len('github.com/')]
        self.assertTrue(src.is_dir())
        self.assertEqual(sorted(os.listdir(src / 'github.com')), ['stickypigeon'])

    def test_sibling_public_model_testdata_kept(self):
        self.put(OLD_TD + '/p/f.go', 'package p\n')
        sib = self.put(TD + 'mattermost/mattermost/server/public/model/m.go', 'package model\n')
        self.run_cli('--apply')
        self.assertEqual(sib.read_text(), 'package model\n')
        self.assertFalse((self.root / OLD_TD).exists())
        self.assertTrue((self.root / NEW_TD / 'p/f.go').is_file())
        self.assertEqual(self.run_cli('--check')[0], 0)

    def test_rerun_noop(self):
        self.put(OLD_TD + '/p/f.go', 'package p\n')
        self.run_cli('--apply')
        before = self.snapshot()
        rc, out = self.run_cli('--apply')
        self.assertEqual((rc, self.lines(out)), (0, ['0 changed']))
        self.assertEqual(self.snapshot(), before)

    def test_conflict_exit_2_changes_nothing(self):
        self.put(OLD_TD + '/p/f.go', 'package p\n')
        self.put(NEW_TD + '/p/f.go', 'package other\n')
        self.put('server/a.go', 'import "%s"\n' % OLD)
        self.put('server/Makefile', 'grep server/v8/cmd\n')
        before = self.snapshot()
        rc, out = self.run_cli('--apply')
        self.assertEqual(rc, 2)
        self.assertEqual(self.snapshot(), before)
        self.assertIn('conflict', out)
        self.assertNotIn('\\', out)

    def test_check_reports_leftover_dir(self):
        self.put(OLD_TD + '/p/f.go', 'package p\n')
        rc, out = self.run_cli('--check')
        self.assertEqual(rc, 1)
        self.assertIn(OLD_TD + '/ (move)', out)
        self.assertEqual(self.lines(out)[-1], '1 pending')

    def test_check_reports_empty_leftover_dir(self):
        (self.root / OLD_TD).mkdir(parents=True)
        rc, out = self.run_cli('--check')
        self.assertEqual(rc, 1)


class ArgsTest(Base):
    def test_backslash_root(self):
        p = self.put('server/a.go', 'import "%s"\n' % OLD)
        broot = str(self.root).replace('/', '\\')
        rc, out = self.run_cli('--apply', root=broot)
        self.assertEqual(rc, 0)
        self.assertEqual(p.read_text(), 'import "%s"\n' % NEW)
        self.assertIn('server/a.go', out)

    def test_backslash_root_trailing_sep(self):
        self.put('server/a.go', 'import "%s"\n' % OLD)
        broot = str(self.root).replace('/', '\\') + '\\'
        rc, out = self.run_cli('--check', root=broot)
        self.assertEqual(rc, 1)

    def _argerr(self, argv):
        with contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as cm:
                rm.main(argv)
        self.assertEqual(cm.exception.code, 2)

    def test_no_flag(self):
        self._argerr(['--root', str(self.root)])

    def test_both_flags(self):
        self._argerr(['--apply', '--check', '--root', str(self.root)])

    def test_missing_roots_no_crash(self):
        self.put('server/a.go', 'import "%s"\n' % OLD)
        rc, out = self.run_cli('--apply')   # no tools/, .github/, .cursor/, verify/
        self.assertEqual(rc, 0)
        self.assertEqual(self.lines(out)[-1], '1 changed')

    def test_root_is_file_not_dir_no_crash(self):
        # a walked root that is a file is not a directory and is skipped
        self.put('.cursor/scripts', 'echo %s\n' % OLD)
        rc, out = self.run_cli('--check')
        self.assertEqual((rc, self.lines(out)), (0, ['0 pending']))


class OutputTest(Base):
    def test_forward_slashes_sorted_and_count(self):
        self.put('server/z/deep/a.go', 'import "%s"\n' % OLD)
        self.put('server/b.go', 'import "%s"\n' % OLD)
        self.put('.github/workflows/w.yml', 'grep server/v8/cmd\n')
        rc, out = self.run_cli('--check')
        ls = self.lines(out)
        self.assertEqual(rc, 1)
        self.assertNotIn('\\', out)
        self.assertEqual(ls[:-1], ['.github/workflows/w.yml', 'server/b.go', 'server/z/deep/a.go'])
        self.assertEqual(ls[-1], '3 pending')
        rc, out = self.run_cli('--apply')
        self.assertEqual(self.lines(out)[-1], '3 changed')


if __name__ == '__main__':
    unittest.main()
