"""Core tests for branding/rename_module.py (temp dirs, no git).

Run from the repo root: python -m unittest branding.tests.test_rename_module -v
"""
import contextlib
import importlib.util
import io
import os
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / 'rename_module.py'
spec = importlib.util.spec_from_file_location('rename_module_under_test', SCRIPT)
rm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rm)

OLD = 'github.com/mattermost/mattermost/server/v8'
NEW = 'github.com/stickypigeon/sticky-pigeon/server'


class RenameTest(unittest.TestCase):
    def setUp(self):
        self._td = tempfile.TemporaryDirectory()
        self.addCleanup(self._td.cleanup)
        self.root = Path(self._td.name)

    def put(self, rel, data):
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data if isinstance(data, bytes) else data.encode())
        return p

    def run_cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = rm.main([*args, '--root', str(self.root)])
        return rc, out.getvalue()

    def test_r1_forms(self):
        src = ('module %s\nimport "%s/app"\n"%s/app" \n'
               '%s/app.(*App).Foo\n') % (OLD, OLD, OLD, OLD)
        p = self.put('server/a.go', src)
        self.assertEqual(self.run_cli('--apply')[0], 0)
        self.assertEqual(p.read_text(), src.replace(OLD, NEW))

    def test_r2_makefile_grep(self):
        p = self.put('server/Makefile', 'go list ./... | grep server/v8/cmd\n')
        self.run_cli('--apply')
        self.assertEqual(p.read_text(), 'go list ./... | grep sticky-pigeon/server/cmd\n')

    def test_untouched(self):
        keep = ('import "%s/public/model"\nhttps://%s\nmattermost-server/server/v8/x\n'
                'server/v80/x\nserver/v8x\n') % (OLD, OLD)
        a = self.put('server/b.go', keep)
        b = self.put('server/public/c.go', 'import "%s"\n' % OLD)
        c = self.put('server/node_modules/d.go', 'import "%s"\n' % OLD)
        self.run_cli('--apply')
        # only the model import is under public path suffix: R1 stops at /server/v8 + "/public"
        self.assertEqual(b.read_text(), 'import "%s"\n' % OLD)
        self.assertEqual(c.read_text(), 'import "%s"\n' % OLD)
        self.assertIn('mattermost-server/server/v8/x', a.read_text())
        self.assertIn('https://' + OLD, a.read_text())
        self.assertIn('server/v80/x', a.read_text())

    def test_idempotent(self):
        self.put('server/a.go', 'import "%s"\n' % OLD)
        self.run_cli('--apply')
        rc, out = self.run_cli('--apply')
        self.assertEqual(rc, 0)
        self.assertEqual(out.strip(), '0 changed')

    def test_crlf_bom_binary(self):
        raw = b'\xef\xbb\xbfa\r\nimport "' + OLD.encode() + b'"\nb\r\n'
        p = self.put('server/e.go', raw)
        bad = self.put('server/f.bin', b'\xff\x00' + OLD.encode())
        self.run_cli('--apply')
        self.assertEqual(p.read_bytes(), raw.replace(OLD.encode(), NEW.encode()))
        self.assertEqual(bad.read_bytes(), b'\xff\x00' + OLD.encode())

    def test_r3_move_and_conflict(self):
        base = 'server/x/testdata/src/github.com/'
        self.put(base + 'mattermost/mattermost/server/v8/p/f.go', 'x')
        self.put(base + 'other/keep.go', 'y')
        rc, out = self.run_cli('--check')
        self.assertEqual(rc, 1)
        self.assertIn('testdata/src/' + OLD + '/ (move)', out)
        self.assertEqual(self.run_cli('--apply')[0], 0)
        t = self.root / base / 'stickypigeon/sticky-pigeon/server/p/f.go'
        self.assertEqual(t.read_text(), 'x')
        self.assertFalse((self.root / base / 'mattermost').exists())
        self.assertTrue((self.root / base / 'other/keep.go').exists())
        self.assertEqual(self.run_cli('--check')[0], 0)
        # conflict
        self.put(base + 'mattermost/mattermost/server/v8/q.go', 'z')
        self.assertEqual(self.run_cli('--apply')[0], 2)
        self.assertTrue((self.root / base / 'mattermost/mattermost/server/v8/q.go').exists())

    def test_check_exit_codes_and_mtime(self):
        p = self.put('.github/workflows/w.yml', 'run: grep server/v8/x\n')
        os.utime(p, (1000, 1000))
        rc, out = self.run_cli('--check')
        self.assertEqual(rc, 1)
        self.assertIn('.github/workflows/w.yml', out)
        self.assertEqual(os.stat(p).st_mtime, 1000)
        self.assertEqual(p.read_text(), 'run: grep server/v8/x\n')
        self.run_cli('--apply')
        self.assertEqual(self.run_cli('--check')[0], 0)

    def test_args(self):
        with contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                rm.main([])
            with self.assertRaises(SystemExit):
                rm.main(['--apply', '--check'])


if __name__ == '__main__':
    unittest.main()
