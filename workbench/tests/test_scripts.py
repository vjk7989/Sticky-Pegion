"""Edge-case tests for workbench/build.sh, workbench/deploy.sh and workbench/.gitignore (H1.3).

Run from the repo root:  python -m unittest workbench/tests/test_scripts.py

The real build runs once per test run (module fixture) in a mirror tree under the system temp
dir, so the Go binaries and the tarball land there instead of in the repo. The mirror links
webapp/workbench and server/public back to the repo (junctions on Windows), so webpack still
writes its small main.js into webapp/workbench/dist. Set WORKBENCH_SKIP_BUILD=1 to skip it.
"""

import email.parser
import email.policy
import http.server
import json
import os
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
WB = REPO / "workbench"
PLUGIN_JSON = WB / "plugin.json"
MANIFEST = json.loads(PLUGIN_JSON.read_text(encoding="utf-8"))
PLUGIN_ID = MANIFEST["id"]
PLUGIN_VERSION = MANIFEST["version"]


def find_bash():
    """Git Bash on Windows (not WSL's System32 bash), plain bash elsewhere."""
    if os.name == "nt":
        git = shutil.which("git")
        if git:
            for parent in Path(git).resolve().parents:
                cand = parent / "bin" / "bash.exe"
                if cand.is_file():
                    return str(cand)
    return shutil.which("bash")


BASH = find_bash()


def base_env(**extra):
    env = dict(os.environ)
    for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY",
              "MM_URL", "MM_ADMIN_TOKEN", "MM_ADMIN_USER", "MM_ADMIN_PASSWORD"):
        env.pop(k, None)
    env["NO_PROXY"] = env["no_proxy"] = "127.0.0.1,localhost"
    env.update(extra)
    return env


def run_bash(script, env, timeout=60, cwd=None):
    return subprocess.run([BASH, str(script)], env=env, cwd=cwd, capture_output=True,
                          text=True, timeout=timeout)


def make_link(link, target):
    link.parent.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        import _winapi
        _winapi.CreateJunction(str(target), str(link))
    else:
        os.symlink(target, link, target_is_directory=True)


def remove_link(link):
    if not os.path.lexists(link):
        return
    if os.name == "nt":
        os.rmdir(link)  # removes the junction only, never the target's contents
    else:
        os.unlink(link)


def write_exe(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("#!/usr/bin/env bash\n" + body, encoding="utf-8", newline="\n")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


# ---------------------------------------------------------------------------------------------
# Module fixture: one real build
# ---------------------------------------------------------------------------------------------

BUILD = {}


def setUpModule():
    if BASH is None:
        raise unittest.SkipTest("bash not found")
    if os.environ.get("WORKBENCH_SKIP_BUILD") == "1":
        return
    root = Path(tempfile.mkdtemp(prefix="wb-build-"))
    BUILD["root"] = root
    mwb = root / "workbench"
    (mwb / "server").mkdir(parents=True)
    shutil.copy2(WB / "build.sh", mwb / "build.sh")
    shutil.copy2(PLUGIN_JSON, mwb / "plugin.json")
    shutil.copytree(WB / "server", mwb / "server",
                    ignore=shutil.ignore_patterns("dist"), dirs_exist_ok=True)
    BUILD["links"] = [root / "webapp" / "workbench", root / "server" / "public"]
    make_link(BUILD["links"][0], REPO / "webapp" / "workbench")
    make_link(BUILD["links"][1], REPO / "server" / "public")
    tmpdir = root / "tmp"
    tmpdir.mkdir()
    BUILD["tmpdir"] = tmpdir
    t0 = time.monotonic()
    BUILD["proc"] = run_bash(mwb / "build.sh", base_env(TMPDIR=str(tmpdir)), timeout=1500)
    BUILD["seconds"] = time.monotonic() - t0
    BUILD["tarball"] = mwb / "dist" / f"{PLUGIN_ID}-{PLUGIN_VERSION}.tar.gz"
    sys.stderr.write(f"\n[workbench build took {BUILD['seconds']:.1f}s, exit {BUILD['proc'].returncode}]\n")


def tearDownModule():
    root = BUILD.get("root")
    if not root:
        return
    for link in BUILD.get("links", []):
        remove_link(link)
    shutil.rmtree(root, ignore_errors=True)


class RealBuildTest(unittest.TestCase):
    """AC 1: the real build.sh output."""

    @classmethod
    def setUpClass(cls):
        if "proc" not in BUILD:
            raise unittest.SkipTest("real build skipped (WORKBENCH_SKIP_BUILD=1)")
        p = BUILD["proc"]
        if p.returncode != 0:
            raise AssertionError(f"build.sh failed ({p.returncode}):\n{p.stdout[-3000:]}\n{p.stderr[-3000:]}")
        cls.tar = tarfile.open(BUILD["tarball"], "r:gz")
        cls.members = {m.name.rstrip("/"): m for m in cls.tar.getmembers()}

    @classmethod
    def tearDownClass(cls):
        if hasattr(cls, "tar"):
            cls.tar.close()

    def read(self, rel):
        f = self.tar.extractfile(self.members[f"{PLUGIN_ID}/{rel}"])
        return f.read()

    def test_tarball_named_from_plugin_json(self):
        dist = BUILD["tarball"].parent
        self.assertEqual([p.name for p in dist.iterdir()], [f"{PLUGIN_ID}-{PLUGIN_VERSION}.tar.gz"])

    def test_single_top_level_dir_named_after_id(self):
        tops = {n.split("/")[0] for n in self.members}
        self.assertEqual(tops, {PLUGIN_ID})
        self.assertTrue(self.members[PLUGIN_ID].isdir())

    def test_required_files_present(self):
        for rel in ("plugin.json", "server/dist/plugin-linux-amd64",
                    "server/dist/plugin-windows-amd64.exe", "webapp/dist/main.js"):
            with self.subTest(rel=rel):
                self.assertIn(f"{PLUGIN_ID}/{rel}", self.members)
                self.assertTrue(self.members[f"{PLUGIN_ID}/{rel}"].isfile())

    def test_manifest_paths_resolve_in_tarball(self):
        for rel in list(MANIFEST["server"]["executables"].values()) + [MANIFEST["webapp"]["bundle_path"]]:
            with self.subTest(rel=rel):
                self.assertIn(f"{PLUGIN_ID}/{rel}", self.members)

    def test_plugin_json_identical(self):
        self.assertEqual(self.read("plugin.json"), PLUGIN_JSON.read_bytes())

    def test_linux_binary_is_elf(self):
        f = self.tar.extractfile(self.members[f"{PLUGIN_ID}/server/dist/plugin-linux-amd64"])
        self.assertEqual(f.read(4), b"\x7fELF")

    def test_windows_binary_is_pe(self):
        f = self.tar.extractfile(self.members[f"{PLUGIN_ID}/server/dist/plugin-windows-amd64.exe"])
        self.assertEqual(f.read(2), b"MZ")

    def test_main_js_small_and_contains_id(self):
        js = self.read("webapp/dist/main.js")
        self.assertGreater(len(js), 0)
        self.assertLess(len(js), 50 * 1024, "main.js too big: externals not applied?")
        self.assertIn(PLUGIN_ID.encode(), js)

    def test_staging_dir_cleaned_on_success(self):
        self.assertEqual(list(BUILD["tmpdir"].iterdir()), [])

    def test_prints_tarball_path(self):
        self.assertIn(f"{PLUGIN_ID}-{PLUGIN_VERSION}.tar.gz", BUILD["proc"].stdout)


# ---------------------------------------------------------------------------------------------
# build.sh with stubbed go/npx (cheap; no real compile)
# ---------------------------------------------------------------------------------------------

GO_OK = 'out=""; while [ $# -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done\n' \
        'mkdir -p "$(dirname "$out")"; printf "bin-$GOOS" > "$out"\n'
GO_FAIL = 'echo "stub go failing" >&2; exit 3\n'
NPX_OK = 'mkdir -p dist; printf "window.registerPlugin(\\"x\\")" > dist/main.js\n'
NPX_NOOP = 'exit 0\n'
NPX_FAIL = 'echo "stub npx failing" >&2; exit 4\n'


class StubbedBuildTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="wb-stub-"))
        self.wb = self.root / "workbench"
        (self.wb / "server").mkdir(parents=True)
        (self.root / "webapp" / "workbench").mkdir(parents=True)
        shutil.copy2(WB / "build.sh", self.wb / "build.sh")
        shutil.copy2(PLUGIN_JSON, self.wb / "plugin.json")
        self.bin = self.root / "bin"
        self.tmpdir = self.root / "tmp"
        self.tmpdir.mkdir()

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def build(self, go, npx):
        write_exe(self.bin / "go", go)
        write_exe(self.bin / "npx", npx)
        env = base_env(TMPDIR=str(self.tmpdir))
        env["PATH"] = str(self.bin) + os.pathsep + env["PATH"]
        return run_bash(self.wb / "build.sh", env)

    def test_id_and_version_read_from_plugin_json(self):
        m = dict(MANIFEST, id="org.example.other", version="9.8.7-rc1")
        (self.wb / "plugin.json").write_text(json.dumps(m, indent=4), encoding="utf-8")
        p = self.build(GO_OK, NPX_OK)
        self.assertEqual(p.returncode, 0, p.stderr)
        out = self.wb / "dist" / "org.example.other-9.8.7-rc1.tar.gz"
        self.assertTrue(out.is_file(), list((self.wb / "dist").iterdir()))
        with tarfile.open(out) as t:
            self.assertEqual({n.split("/")[0] for n in t.getnames()}, {"org.example.other"})

    def test_go_failure_exits_nonzero_without_tarball(self):
        p = self.build(GO_FAIL, NPX_OK)
        self.assertNotEqual(p.returncode, 0)
        self.assertFalse((self.wb / "dist").exists() and any((self.wb / "dist").iterdir()))
        self.assertEqual(list(self.tmpdir.iterdir()), [])

    def test_webpack_failure_exits_nonzero_without_tarball(self):
        p = self.build(GO_OK, NPX_FAIL)
        self.assertNotEqual(p.returncode, 0)
        self.assertFalse((self.wb / "dist").exists() and any((self.wb / "dist").iterdir()))
        self.assertEqual(list(self.tmpdir.iterdir()), [])

    def test_copy_failure_after_staging_cleans_stage(self):
        # webpack "succeeds" but emits no main.js: the cp after mktemp fails.
        p = self.build(GO_OK, NPX_NOOP)
        self.assertNotEqual(p.returncode, 0)
        self.assertEqual(list(self.tmpdir.iterdir()), [], "staging dir left behind")
        self.assertFalse((self.wb / "dist" / f"{PLUGIN_ID}-{PLUGIN_VERSION}.tar.gz").exists())

    def test_missing_plugin_json_fails(self):
        (self.wb / "plugin.json").unlink()
        p = self.build(GO_OK, NPX_OK)
        self.assertNotEqual(p.returncode, 0)


# ---------------------------------------------------------------------------------------------
# deploy.sh against a mock Mattermost server
# ---------------------------------------------------------------------------------------------

class MockMM:
    def __init__(self):
        self.requests = []
        self.responses = {}  # path -> (status, headers, body)
        mock = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                n = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(n) if n else b""
                mock.requests.append({"method": "POST", "path": self.path,
                                      "headers": dict(self.headers.items()), "body": body})
                status, hdrs, resp = mock.responses.get(self.path, (200, {}, b"{}"))
                self.send_response(status)
                for k, v in hdrs.items():
                    self.send_header(k, v)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

            def log_message(self, *a):
                pass

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def paths(self):
        return [r["path"] for r in self.requests]


LOGIN = "/api/v4/users/login"
UPLOAD = "/api/v4/plugins"
ENABLE = f"/api/v4/plugins/{PLUGIN_ID}/enable"
TARBALL_BYTES = b"\x1f\x8bdummy-tarball-bytes"


class DeployTest(unittest.TestCase):
    def setUp(self):
        self.mm = MockMM()
        self.root = Path(tempfile.mkdtemp(prefix="wb-deploy-"))
        self.wb = self.root / "workbench"
        (self.wb / "dist").mkdir(parents=True)
        shutil.copy2(WB / "deploy.sh", self.wb / "deploy.sh")
        shutil.copy2(PLUGIN_JSON, self.wb / "plugin.json")
        self.tarball = self.wb / "dist" / f"{PLUGIN_ID}-{PLUGIN_VERSION}.tar.gz"
        self.tarball.write_bytes(TARBALL_BYTES)

    def tearDown(self):
        self.mm.close()
        shutil.rmtree(self.root, ignore_errors=True)

    def deploy(self, **env):
        return run_bash(self.wb / "deploy.sh", base_env(MM_URL=self.mm.url, **env), timeout=30)

    def multipart(self, req):
        ctype = req["headers"]["Content-Type"]
        msg = email.parser.BytesParser(policy=email.policy.HTTP).parsebytes(
            b"Content-Type: " + ctype.encode() + b"\r\n\r\n" + req["body"])
        return {part.get_param("name", header="content-disposition"): part for part in msg.iter_parts()}

    def assert_upload_ok(self, req, token):
        self.assertEqual(req["headers"].get("Authorization"), f"Bearer {token}")
        self.assertTrue(req["headers"]["Content-Type"].startswith("multipart/form-data"))
        parts = self.multipart(req)
        self.assertIn("plugin", parts)
        self.assertEqual(parts["plugin"].get_content(), TARBALL_BYTES)
        self.assertEqual(parts["plugin"].get_filename(), self.tarball.name)
        self.assertIn("force", parts)
        self.assertEqual(parts["force"].get_content().strip(), "true")

    def test_token_uploads_then_enables(self):
        p = self.deploy(MM_ADMIN_TOKEN="tok-123")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(self.mm.paths(), [UPLOAD, ENABLE])
        self.assert_upload_ok(self.mm.requests[0], "tok-123")
        self.assertEqual(self.mm.requests[1]["headers"].get("Authorization"), "Bearer tok-123")

    def test_token_wins_over_user_password(self):
        p = self.deploy(MM_ADMIN_TOKEN="tok-123", MM_ADMIN_USER="admin", MM_ADMIN_PASSWORD="pw")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertNotIn(LOGIN, self.mm.paths())

    def test_user_password_logs_in_and_uses_token_header(self):
        self.mm.responses[LOGIN] = (200, {"Token": "sess-abc"}, b'{"id":"u1"}')
        p = self.deploy(MM_ADMIN_USER="admin", MM_ADMIN_PASSWORD="s3cret")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(self.mm.paths(), [LOGIN, UPLOAD, ENABLE])
        login = self.mm.requests[0]
        self.assertEqual(json.loads(login["body"]), {"login_id": "admin", "password": "s3cret"})
        self.assertTrue(login["headers"]["Content-Type"].startswith("application/json"))
        self.assert_upload_ok(self.mm.requests[1], "sess-abc")
        self.assertEqual(self.mm.requests[2]["headers"].get("Authorization"), "Bearer sess-abc")

    def test_lowercase_token_header_accepted(self):
        self.mm.responses[LOGIN] = (200, {"token": "sess-low"}, b"{}")
        p = self.deploy(MM_ADMIN_USER="admin", MM_ADMIN_PASSWORD="pw")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(self.mm.requests[1]["headers"].get("Authorization"), "Bearer sess-low")

    def test_password_with_json_special_chars_sent_as_valid_json(self):
        # Edge: realistic passwords contain quotes and backslashes.
        pw = 'p"a\\ss'
        self.mm.responses[LOGIN] = (200, {"Token": "t"}, b"{}")
        self.deploy(MM_ADMIN_USER="admin", MM_ADMIN_PASSWORD=pw)
        self.assertEqual(self.mm.paths()[:1], [LOGIN])
        self.assertEqual(json.loads(self.mm.requests[0]["body"]), {"login_id": "admin", "password": pw})

    def test_login_401_fails_without_upload(self):
        self.mm.responses[LOGIN] = (401, {}, b'{"message":"bad"}')
        p = self.deploy(MM_ADMIN_USER="admin", MM_ADMIN_PASSWORD="wrong")
        self.assertNotEqual(p.returncode, 0)
        self.assertEqual(self.mm.paths(), [LOGIN])
        self.assertIn("login failed", p.stderr)

    def test_login_200_without_token_fails_without_upload(self):
        self.mm.responses[LOGIN] = (200, {}, b"{}")
        p = self.deploy(MM_ADMIN_USER="admin", MM_ADMIN_PASSWORD="pw")
        self.assertNotEqual(p.returncode, 0)
        self.assertEqual(self.mm.paths(), [LOGIN])

    def test_upload_500_fails_without_enable(self):
        self.mm.responses[UPLOAD] = (500, {}, b'{"message":"boom"}')
        p = self.deploy(MM_ADMIN_TOKEN="tok")
        self.assertNotEqual(p.returncode, 0)
        self.assertEqual(self.mm.paths(), [UPLOAD])

    def test_enable_failure_exits_nonzero(self):
        self.mm.responses[ENABLE] = (403, {}, b'{"message":"no"}')
        p = self.deploy(MM_ADMIN_TOKEN="tok")
        self.assertNotEqual(p.returncode, 0)
        self.assertEqual(self.mm.paths(), [UPLOAD, ENABLE])
        self.assertNotIn("deployed and enabled", p.stdout)

    def test_missing_tarball_fails_with_clear_message(self):
        self.tarball.unlink()
        p = self.deploy(MM_ADMIN_TOKEN="tok")
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("missing", p.stderr)
        self.assertIn(self.tarball.name, p.stderr)
        self.assertIn("build.sh", p.stderr)
        self.assertEqual(self.mm.paths(), [])

    def test_no_credentials_fails_without_requests(self):
        p = self.deploy()
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("MM_ADMIN_TOKEN", p.stderr)
        self.assertEqual(self.mm.paths(), [])

    def test_empty_token_and_user_only_fails(self):
        p = self.deploy(MM_ADMIN_TOKEN="", MM_ADMIN_USER="admin")
        self.assertNotEqual(p.returncode, 0)
        self.assertEqual(self.mm.paths(), [])

    def test_password_only_fails(self):
        p = self.deploy(MM_ADMIN_PASSWORD="pw")
        self.assertNotEqual(p.returncode, 0)
        self.assertEqual(self.mm.paths(), [])

    def test_unreachable_server_fails(self):
        import socket
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        p = run_bash(self.wb / "deploy.sh",
                     base_env(MM_URL=f"http://127.0.0.1:{port}", MM_ADMIN_TOKEN="tok"), timeout=30)
        self.assertNotEqual(p.returncode, 0)
        self.assertNotIn("deployed and enabled", p.stdout)


# ---------------------------------------------------------------------------------------------
# .gitignore
# ---------------------------------------------------------------------------------------------

class GitignoreTest(unittest.TestCase):
    def ignored(self, rel):
        return subprocess.run(["git", "check-ignore", "-q", "--no-index", rel], cwd=REPO).returncode == 0

    def test_dist_dirs_ignored(self):
        for rel in (f"workbench/dist/{PLUGIN_ID}-{PLUGIN_VERSION}.tar.gz",
                    "workbench/server/dist/plugin-linux-amd64",
                    "workbench/server/dist/plugin-windows-amd64.exe"):
            with self.subTest(rel=rel):
                self.assertTrue(self.ignored(rel))

    def test_sources_not_ignored(self):
        for rel in ("workbench/build.sh", "workbench/deploy.sh", "workbench/plugin.json",
                    "workbench/README.md", "workbench/server/main.go", "workbench/tests/test_scripts.py"):
            with self.subTest(rel=rel):
                self.assertFalse(self.ignored(rel))


if __name__ == "__main__":
    unittest.main()
