"""Edge-case tests for branding/check_independence.py (temp dirs, no git).

Run from the repo root:
    python -m unittest branding.tests.test_check_independence_edge -v
Set CHECK_INDEPENDENCE_SCRIPT to point at another copy of the scanner.
"""
import contextlib
import importlib.util
import io
import os
import re
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
SCRIPT = Path(os.environ.get('CHECK_INDEPENDENCE_SCRIPT')
              or REPO / 'branding' / 'check_independence.py')
spec = importlib.util.spec_from_file_location('check_independence_edge_under_test', SCRIPT)
ci = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci)

GIPHY = 's0glxvzVg9azvPip' + 'KxcPLpXV0q1x1fVP'
S1_FILE = REPO / 'verify' / 's1_egress.check.mjs'

# One realistic URL per alternative of the S1 HOSTS regex (verify/s1_egress.check.mjs line 5).
S1_SAMPLES = [
    'https://releases.mattermost.com/10.0.0/mattermost.tar.gz',
    'https://community.mattermost.com/api/v4/users',
    'https://api.github.com/repos/mattermost/mattermost/releases',
    'https://raw.githubusercontent.com/mattermost/mattermost/master/x.json',
    'https://push.mattermost.com',
    'https://push-test.mattermost.com',
    'https://hpns-global.mattermost.com',
    'https://hpns.mattermost.com/api',
    'https://s3.amazonaws.com/mattermost-cloud-preview-assets/a.png',
    'https://latest.mattermost.com/x',
]


class EdgeBase(unittest.TestCase):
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

    def run_cli(self, *args, root=None):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = ci.main([*args, '--root', str(root if root is not None else self.root)])
        return rc, out.getvalue()

    def clean(self):
        self.put('server/clean.go', 'package server\n')

    def assertHit(self, rc, out, prefix):
        self.assertEqual(rc, 1, out)
        self.assertIn(prefix, out)

    def assertClean(self, rc, out):
        self.assertEqual(rc, 0, out)
        self.assertIn('check_independence: OK', out)


class EgressTest(EdgeBase):
    def test_samples_match_s1_regex(self):
        # Guards the sample list itself: every sample must be an S1 hit.
        src = S1_FILE.read_text(encoding='utf-8').splitlines()[4]
        m = re.search(r'\(/(.*)/i\)', src)
        self.assertIsNotNone(m, src)
        s1 = re.compile(m.group(1).replace('\\/', '/'), re.I)
        alts = m.group(1).split('|')
        self.assertEqual(len(alts), 8, alts)
        for s in S1_SAMPLES:
            self.assertTrue(s1.search(s), s)

    def test_every_s1_host_caught(self):
        for s in S1_SAMPLES:
            with self.subTest(sample=s):
                self.assertTrue(ci.RULES['egress'].search(s), s)
                self.put('server/a.go', 'u := "%s"\n' % s)
                rc, out = self.run_cli()
                self.assertHit(rc, out, 'server/a.go:1: [egress]')

    def test_upper_case_host_caught(self):
        self.put('server/a.go', 'u := "https://PUSH.MATTERMOST.COM"\n')
        rc, out = self.run_cli()
        self.assertHit(rc, out, 'server/a.go:1: [egress]')

    def test_docs_and_example_cloud_not_caught(self):
        self.put('server/a.go', 'a := "https://docs.mattermost.com/x"\n'
                                'b := "https://example.cloud.mattermost.com"\n')
        self.assertClean(*self.run_cli())

    def test_egress_in_workflow_caught(self):
        self.put('.github/workflows/w.yml', 'run: curl https://latest.mattermost.com\n')
        rc, out = self.run_cli()
        self.assertHit(rc, out, '.github/workflows/w.yml:1: [egress]')


class NpmTest(EdgeBase):
    def pkg(self, value, key='x', rel='package.json'):
        self.put(rel, '{\n  "dependencies": {\n    "%s": "%s"\n  }\n}\n' % (key, value))
        return self.run_cli()

    def test_caught_forms(self):
        for v in ('github:mattermost/a#abc123',
                  'git+ssh://git@github.com:mattermost/marked.git#abc',
                  'mattermost/a#abc123'):
            with self.subTest(value=v):
                rc, out = self.pkg(v)
                self.assertHit(rc, out, 'package.json:3: [npm-git-dep]')

    def test_lockfile_resolved_caught(self):
        self.put('webapp/channels/package-lock.json',
                 '{\n  "packages": {\n    "node_modules/marked": {\n'
                 '      "resolved": "git+ssh://git@github.com/mattermost/marked.git#abc",\n'
                 '      "version": "1.0.0"\n    }\n  }\n}\n')
        rc, out = self.run_cli()
        self.assertHit(rc, out, 'webapp/channels/package-lock.json:4: [npm-git-dep]')

    def test_not_caught_forms(self):
        cases = [('url', 'https://github.com/mattermost/mattermost'),
                 ('@mattermost/types', '10.0.0'),
                 ('@mattermost/types', 'workspace:*'),
                 ('marked', 'github:stickypigeon/marked#abc')]
        for key, v in cases:
            with self.subTest(key=key, value=v):
                self.assertClean(*self.pkg(v, key=key))

    def test_npm_rule_not_applied_to_code(self):
        self.put('webapp/channels/src/a.ts', '  "marked": "github:mattermost/marked#abc"\n')
        self.assertClean(*self.run_cli())

    def test_true_line_after_blank_lines(self):
        self.put('package.json', '\n\n\n{\n\n  "dependencies": {\n\n'
                                 '    "marked": "github:mattermost/marked#abc"\n  }\n}\n')
        rc, out = self.run_cli()
        self.assertHit(rc, out, 'package.json:8: [npm-git-dep]')
        self.assertNotIn('package.json:7:', out)


class UsesTest(EdgeBase):
    WF = '.github/workflows/w.yml'

    def wf(self, line, rel=WF):
        self.put(rel, 'jobs:\n  a:\n    steps:\n%s\n' % line)
        return self.run_cli()

    def test_caught_forms(self):
        for line in ('      - uses: mattermost/x@0123abcd',
                     '      - uses: "mattermost/x@0123abcd"',
                     "        uses: 'mattermost/x@v1'",
                     '      - uses: docker://mattermost/img:1'):
            with self.subTest(line=line):
                rc, out = self.wf(line)
                self.assertHit(rc, out, self.WF + ':4: [uses-mattermost]')

    def test_action_file_caught(self):
        rc, out = self.wf('      - uses: mattermost/x@v1', rel='.github/actions/foo/action.yml')
        self.assertHit(rc, out, '.github/actions/foo/action.yml:4: [uses-mattermost]')

    def test_not_caught_forms(self):
        for line in ('      # - uses: mattermost/x@v1',
                     '      - uses: actions/checkout@v4'):
            with self.subTest(line=line):
                self.assertClean(*self.wf(line))

    def test_uses_outside_workflow_not_caught(self):
        self.clean()
        self.put('webapp/channels/src/ci.yml', '- uses: mattermost/x@v1\n')
        self.put('.github/scripts/ci.yml', '- uses: mattermost/x@v1\n')
        self.assertClean(*self.run_cli())


class HulyGiphyTest(EdgeBase):
    def test_huly_case_insensitive(self):
        for s in ('HULY.IO', 'Huly.Io', 'HcEngineering', 'HCENGINEERING'):
            with self.subTest(s=s):
                self.put('server/a.go', 'x := "%s"\n' % s)
                rc, out = self.run_cli()
                self.assertHit(rc, out, 'server/a.go:1: [huly]')

    def test_huly_near_miss(self):
        self.put('server/a.go', 'x := "huly_io hc-engineering"\n')
        self.assertClean(*self.run_cli())

    def test_giphy_key_in_ts(self):
        key = 's0glxvzVg9azvPip' + 'KxcPLpXV0q1x1fVP'
        self.put('webapp/channels/src/g.ts', 'const k = "%s";\n' % key)
        rc, out = self.run_cli()
        self.assertHit(rc, out, 'webapp/channels/src/g.ts:1: [giphy-key]')

    def test_giphy_key_in_dist(self):
        self.put('dist/main.js', 'var k="%s";' % GIPHY)
        rc, out = self.run_cli('--dist', 'dist')
        self.assertHit(rc, out, 'dist/main.js:1: [giphy-key]')

    def test_giphy_halves_not_caught(self):
        self.put('webapp/channels/src/g.ts',
                 "const a = 's0glxvzVg9azvPip';\nconst b = 'KxcPLpXV0q1x1fVP';\n")
        self.assertClean(*self.run_cli())


class CrlfTest(EdgeBase):
    def test_crlf_line_number_no_cr(self):
        self.put('server/a.go', b'package a\r\n\r\nvar u = "https://push.mattermost.com"\r\nvar z = 1\r\n')
        rc, out = self.run_cli()
        self.assertHit(rc, out, 'server/a.go:3: [egress]')
        self.assertNotIn('\r', out)

    def test_crlf_scan_text_api(self):
        hits = ci.scan_text('server/a.go', 'a\r\nb\r\nhuly.io\r\nc\r\n', {'huly'})
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0].line, 3)
        self.assertNotIn('\r', hits[0].match)

    def test_crlf_allowlist_parses(self):
        self.put('server/a.go', 'u := "https://push.mattermost.com"\n')
        al = self.allow('# header\r\nsrc\tserver/a.go\tegress\tADR-086 reason\r\n')
        self.assertClean(*self.run_cli('--allowlist', al))
        entries = ci.load_allowlist(al)
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0].reason, 'ADR-086 reason')


class AllowlistTest(EdgeBase):
    def test_unused_entry_exit_1_with_line(self):
        self.clean()
        al = self.allow('# header\n\nsrc\tserver/a.go\tegress\tsome reason\n')
        rc, out = self.run_cli('--allowlist', al)
        self.assertEqual(rc, 1, out)
        self.assertIn('unused allowlist entry line 3: server/a.go egress', out)
        self.assertIn('FAILED (0 hits, 1 unused)', out)

    def test_dist_entry_not_unused_in_src_run(self):
        self.clean()
        al = self.allow('dist\twebapp/channels/dist/i18n/*.json\tegress\texample text\n')
        rc, out = self.run_cli('--allowlist', al)
        self.assertClean(rc, out)
        self.assertNotIn('unused', out)

    def test_src_entry_not_unused_in_dist_run(self):
        self.put('dist/a.js', 'var x=1;')
        al = self.allow('src\tserver/a.go\tegress\treason\n')
        self.assertClean(*self.run_cli('--allowlist', al, '--dist', 'dist'))

    def test_malformed_exit_2_with_line(self):
        good = 'src\tserver/a.go\tegress\tok reason\n'
        cases = {
            'blank reason': 'src\tserver/b.go\tegress\t\n',
            'whitespace reason': 'src\tserver/b.go\tegress\t   \n',
            'three fields': 'src\tserver/b.go\tegress\n',
            'five fields': 'src\tserver/b.go\tegress\treason\textra\n',
            'unknown rule': 'src\tserver/b.go\tegres\treason\n',
            'unknown scope': 'source\tserver/b.go\tegress\treason\n',
            'duplicate': 'src\tserver/a.go\tegress\tother reason\n',
        }
        self.put('server/a.go', 'u := "https://push.mattermost.com"\n')
        for name, bad in cases.items():
            with self.subTest(case=name):
                al = self.allow('# header\n' + good + bad)
                rc, out = self.run_cli('--allowlist', al)
                self.assertEqual(rc, 2, out)
                self.assertIn(':3:', out)
                with self.assertRaises(ci.AllowlistError):
                    ci.load_allowlist(al)

    def test_glob_star_crosses_slash(self):
        self.put('server/x/y/z.go', 'u := "https://push.mattermost.com"\n')
        al = self.allow('src\tserver/*.go\tegress\tdeep match\n')
        self.assertClean(*self.run_cli('--allowlist', al))


class ScopeTest(EdgeBase):
    def test_not_scanned_paths(self):
        self.clean()
        host = 'u = "https://push.mattermost.com"\n'
        for rel in ('server/a_test.go', 'webapp/channels/src/a.test.ts',
                    'webapp/channels/src/a.spec.tsx', 'webapp/channels/src/tests/a.ts',
                    'webapp/channels/src/test/a.ts', 'server/x/testdata/a.go',
                    'webapp/channels/src/i18n/en.json', 'webapp/channels/src/README.md',
                    'server/README.md', 'webapp/channels/src/node_modules/x/a.js',
                    'docs/a.go', 'e2e-tests/x/a.ts', 'branding/a.go', 'verify/a.go'):
            self.put(rel, host)
        self.put('webapp/node_modules/foo/package.json',
                 '{\n "dependencies": {\n  "a": "github:mattermost/a#1"\n }\n}\n')
        self.assertClean(*self.run_cli())

    def test_rules_for_excluded(self):
        for rel in ('server/a_test.go', 'server/x/testdata/a.go',
                    'webapp/channels/src/i18n/en.json', 'webapp/channels/src/a.md'):
            with self.subTest(rel=rel):
                self.assertEqual(ci.rules_for(rel), set())

    def test_dockerfile_variant_scanned(self):
        self.put('server/build/Dockerfile.x', 'FROM cgr.dev/mattermost/base\n')
        rc, out = self.run_cli()
        self.assertHit(rc, out, 'server/build/Dockerfile.x:1: [egress]')

    def test_map_skipped_in_dist(self):
        self.put('dist/a.js', 'var x=1;')
        self.put('dist/a.js.map', '{"u":"https://push.mattermost.com"}')
        self.assertClean(*self.run_cli('--dist', 'dist'))

    def test_dist_only_map_is_zero_files(self):
        self.put('dist/a.js.map', '{}')
        rc, out = self.run_cli('--dist', 'dist')
        self.assertEqual(rc, 2, out)

    def test_zero_files_exit_2(self):
        rc, out = self.run_cli()
        self.assertEqual(rc, 2, out)
        self.put('docs/a.md', 'x\n')
        rc, out = self.run_cli()
        self.assertEqual(rc, 2, out)

    def test_missing_dist_exit_2(self):
        self.clean()
        rc, out = self.run_cli('--dist', 'nope')
        self.assertEqual(rc, 2, out)

    def test_missing_explicit_allowlist_exit_2(self):
        self.clean()
        rc, out = self.run_cli('--allowlist', str(self.root / 'missing.tsv'))
        self.assertEqual(rc, 2, out)

    def test_root_not_dir_exit_2(self):
        rc, out = self.run_cli(root=self.root / 'nope')
        self.assertEqual(rc, 2, out)


class RootTest(EdgeBase):
    def test_paths_posix_relative(self):
        self.put('server/x/y/z.go', 'u := "https://push.mattermost.com"\n')
        rc, out = self.run_cli()
        self.assertHit(rc, out, '\nserver/x/y/z.go:1: [egress]'.lstrip())
        first = out.splitlines()[0]
        self.assertTrue(first.startswith('server/x/y/z.go:1:'), first)
        self.assertNotIn('\\', first)
        self.assertIsNone(re.match(r'[A-Za-z]:', first))
        self.assertNotIn(str(self.root), out)

    def test_dist_paths_relative_to_root(self):
        self.put('webapp/channels/dist/i18n/de.json', '{"a":"push-test.mattermost.com"}')
        rc, out = self.run_cli('--dist', 'webapp/channels/dist')
        self.assertHit(rc, out, 'webapp/channels/dist/i18n/de.json:1: [egress]')

    def test_default_allowlist_used_when_present(self):
        self.put('server/a.go', 'u := "https://push.mattermost.com"\n')
        self.assertEqual(self.run_cli()[0], 1)
        self.put('branding/independence_allowlist.tsv', 'src\tserver/a.go\tegress\treason\n')
        self.assertClean(*self.run_cli())

    def test_default_allowlist_malformed_exit_2(self):
        self.clean()
        self.put('branding/independence_allowlist.tsv', 'src\tserver/a.go\tegress\n')
        rc, out = self.run_cli()
        self.assertEqual(rc, 2, out)
        self.assertIn(':1:', out)

    @unittest.skipUnless(os.name == 'nt', 'backslash roots are a Windows path form')
    def test_backslash_root(self):
        self.put('server/x/a.go', 'u := "https://push.mattermost.com"\n')
        win = str(self.root.resolve()).replace('/', '\\')
        rc, out = self.run_cli(root=win)
        self.assertHit(rc, out, 'server/x/a.go:1: [egress]')
        self.assertNotIn('\\', out.splitlines()[0])


class BinaryEncodingTest(EdgeBase):
    HOST = b'u := "https://push.mattermost.com"\n'

    def test_nul_in_first_8k_skipped(self):
        self.clean()
        self.put('server/bin.go', b'\0' + self.HOST)
        self.assertClean(*self.run_cli())

    def test_nul_at_last_byte_of_window_skipped(self):
        self.clean()
        self.put('server/bin.go', self.HOST + b'a' * (8191 - len(self.HOST)) + b'\0')
        self.assertClean(*self.run_cli())

    def test_nul_after_8k_scanned(self):
        self.put('server/bin.go', self.HOST + b'a' * (8192 - len(self.HOST)) + b'\0')
        rc, out = self.run_cli()
        self.assertHit(rc, out, 'server/bin.go:1: [egress]')

    def test_only_binary_is_zero_files(self):
        self.put('server/bin.go', b'\0\0')
        self.assertEqual(self.run_cli()[0], 2)

    def test_latin1_caught(self):
        self.put('server/l.go', b'// caf\xe9 \xff\n' + self.HOST)
        rc, out = self.run_cli()
        self.assertHit(rc, out, 'server/l.go:2: [egress]')


if __name__ == '__main__':
    unittest.main()
