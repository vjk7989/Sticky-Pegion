"""Core tests for branding/check_independence.py (temp dirs, no git).

Run from the repo root: python -m unittest branding.tests.test_check_independence -v
"""
import contextlib
import importlib.util
import io
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / 'check_independence.py'
spec = importlib.util.spec_from_file_location('check_independence_under_test', SCRIPT)
ci = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci)

GIPHY = 's0glxvzVg9azvPip' + 'KxcPLpXV0q1x1fVP'


class IndependenceTest(unittest.TestCase):
    def setUp(self):
        self._td = tempfile.TemporaryDirectory()
        self.addCleanup(self._td.cleanup)
        self.root = Path(self._td.name)

    def put(self, rel, data):
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data if isinstance(data, bytes) else data.encode())
        return p

    def allow(self, text):
        return str(self.put('al.tsv', text))

    def run_cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = ci.main([*args, '--root', str(self.root)])
        return rc, out.getvalue()

    def test_plant_egress(self):
        self.put('server/a.go', 'x := "https://push.mattermost.com"\n')
        rc, out = self.run_cli()
        self.assertEqual(rc, 1)
        self.assertIn('server/a.go:1: [egress]', out)
        self.assertIn('FAILED (1 hits, 0 unused)', out)

    def test_calls_stun_host_flagged_unrelated_host_not(self):
        self.put('server/a.go', 'x := "stun:stun.global.calls.mattermost.com:3478"\n')
        rc, out = self.run_cli()
        self.assertEqual(rc, 1)
        self.assertIn('server/a.go:1: [egress]', out)
        self.put('server/a.go', 'x := "stun:stun.example.org:3478"\n')
        rc, out = self.run_cli()
        self.assertEqual(rc, 0, out)

    def test_plant_npm_git_dep(self):
        self.put('package.json', '{\n "dependencies": {\n  "marked": "github:mattermost/marked#abc"\n }\n}\n')
        rc, out = self.run_cli()
        self.assertEqual(rc, 1)
        self.assertIn('package.json:3: [npm-git-dep]', out)

    def test_plant_uses_mattermost(self):
        self.put('.github/workflows/w.yml', 'jobs:\n  a:\n    steps:\n      - uses: mattermost/x@v1\n')
        rc, out = self.run_cli()
        self.assertEqual(rc, 1)
        self.assertIn('.github/workflows/w.yml:4: [uses-mattermost]', out)

    def test_plant_huly(self):
        self.put('webapp/channels/src/a.ts', "const u = 'https://huly.io/x';\n")
        rc, out = self.run_cli()
        self.assertEqual(rc, 1)
        self.assertIn('[huly]', out)

    def test_plant_giphy_key(self):
        self.put('webapp/channels/src/a.ts', "const k = '%s';\n" % GIPHY)
        rc, out = self.run_cli()
        self.assertEqual(rc, 1)
        self.assertIn('[giphy-key]', out)

    def test_clean_tree(self):
        self.put('server/a.go', 'package main\n')
        self.put('docs/x.md', 'push.mattermost.com\n')
        self.put('server/a_test.go', 'push.mattermost.com\n')
        rc, out = self.run_cli()
        self.assertEqual(rc, 0)
        self.assertTrue(out.strip().endswith('check_independence: OK'))

    def test_allowlist_suppression(self):
        self.put('server/a.go', 'push.mattermost.com\n')
        al = self.allow('# header\nsrc\tserver/*.go\tegress\tADR-086 reason\n')
        rc, out = self.run_cli('--allowlist', al)
        self.assertEqual(rc, 0, out)

    def test_unused_entry(self):
        self.put('server/a.go', 'package main\n')
        al = self.allow('src\tserver/*.go\tegress\tstale\n')
        rc, out = self.run_cli('--allowlist', al)
        self.assertEqual(rc, 1)
        self.assertIn('unused allowlist entry line 1: server/*.go egress', out)

    def test_blank_reason(self):
        self.put('server/a.go', 'package main\n')
        al = self.allow('# c\nsrc\tserver/*.go\tegress\t \n')
        rc, out = self.run_cli('--allowlist', al)
        self.assertEqual(rc, 2)
        self.assertIn(':2:', out)

    def test_dist_scope(self):
        self.put('dist/main.js', 'fetch("https://latest.mattermost.com/x")\n')
        self.put('dist/main.js.map', 'latest.mattermost.com\n')
        self.put('server/a.go', 'push.mattermost.com\n')  # src is skipped in dist mode
        rc, out = self.run_cli('--dist', 'dist')
        self.assertEqual(rc, 1)
        self.assertIn('dist/main.js:1: [egress]', out)
        self.assertNotIn('.map', out)
        self.assertNotIn('server/a.go', out)
        al = self.allow('dist\tdist/*.js\tegress\tplaceholder\nsrc\tserver/*.go\tegress\tunused in dist\n')
        rc, out = self.run_cli('--dist', 'dist', '--allowlist', al)
        self.assertEqual(rc, 0, out)

    def test_dist_missing(self):
        self.assertEqual(self.run_cli('--dist', 'nope')[0], 2)


if __name__ == '__main__':
    unittest.main()
