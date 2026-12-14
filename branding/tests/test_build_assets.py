"""Edge-case tests for branding/build_assets.py (stdlib unittest + Pillow).

Run from the repo root:
    python -m unittest discover -s branding/tests -v

The script has no output-dir flag, so builds go to a temp dir by pointing the
imported module's IMG/FAV globals at it. Nothing under webapp/ is written.
"""
import base64
import contextlib
import hashlib
import importlib.util
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SCRIPT = os.path.join(ROOT, "branding", "build_assets.py")
IMG_REL = "webapp/channels/src/images"
IMG = os.path.join(ROOT, *IMG_REL.split("/"))

EXPECTED_LOGOS = {
    "logo.png", "logoWhite.png", "logo-email.png", "logo_email_blue.png",
    "logo_email_dark.png", "logo_email_gray.png", "icon50x50.png", "icon64x64.png",
}
BADGE_SIZES = (16, 24, 32, 64, 96)
CORNER_ALPHA_MAX = 8  # Lanczos resampling may leave alpha 1-4 at corners; invisible


def load_module():
    spec = importlib.util.spec_from_file_location("build_assets_under_test", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def git_bytes(rel):
    return subprocess.run(["git", "show", "HEAD:" + rel], cwd=ROOT, capture_output=True,
                          check=True).stdout


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, check=True,
                          text=True, encoding="utf-8").stdout


def sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def all_outputs(mod):
    return sorted(mod.ORIGINAL_SIZES) + ["logo.svg"]


def tree_hashes(base, rels):
    return {r: sha(os.path.join(base, *r.split("/"))) for r in rels}


def near(px, color, tol):
    return sum(abs(a - b) for a, b in zip(px[:3], color)) <= tol


class _Redirect:
    """Point the module's IMG/FAV at a temp dir for the duration of a block."""

    def __init__(self, mod, img):
        self.mod, self.img = mod, img

    def __enter__(self):
        self.saved = (self.mod.IMG, self.mod.FAV)
        self.mod.IMG = self.img
        self.mod.FAV = os.path.join(self.img, "favicon")
        return self

    def __exit__(self, *exc):
        self.mod.IMG, self.mod.FAV = self.saved
        return False


def build_into(mod, img):
    os.makedirs(os.path.join(img, "favicon"), exist_ok=True)
    with _Redirect(mod, img), contextlib.redirect_stdout(io.StringIO()):
        icon = mod.make_icon()
        mod.build_favicons(icon)
        mod.build_logos(icon)


def run_verify(mod, img):
    out = io.StringIO()
    with _Redirect(mod, img), contextlib.redirect_stdout(out):
        rc = mod.verify()
    return rc, out.getvalue()


class BuildAssetsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mod = load_module()
        cls.rels = all_outputs(cls.mod)
        cls.repo_before = tree_hashes(IMG, cls.rels)
        cls.status_before = git("status", "--porcelain", "--", IMG_REL)
        cls.tmp = tempfile.mkdtemp(prefix="ba_")
        cls.out_a = os.path.join(cls.tmp, "a")
        cls.out_b = os.path.join(cls.tmp, "b")
        build_into(cls.mod, cls.out_a)
        build_into(cls.mod, cls.out_b)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def fresh_copy(self):
        d = tempfile.mkdtemp(prefix="bv_", dir=self.tmp)
        shutil.rmtree(d)
        shutil.copytree(self.out_a, d)
        return d

    def open_out(self, rel, base=None):
        return Image.open(os.path.join(base or self.out_a, *rel.split("/")))

    # ------------------------------------------------------------ AC1 sizes / set
    def test_ac1_output_set_is_26_favicons_plus_logos(self):
        favs = [r for r in self.mod.ORIGINAL_SIZES if r.startswith("favicon/")]
        self.assertEqual(len(favs), 26)
        self.assertEqual(set(self.mod.ORIGINAL_SIZES) - set(favs), EXPECTED_LOGOS)

    def test_ac1_favicon_set_equals_head_favicon_dir(self):
        head = {os.path.basename(p) for p in
                git("ls-tree", "--name-only", "HEAD", IMG_REL + "/favicon/").split()}
        ours = {r.split("/")[1] for r in self.mod.ORIGINAL_SIZES if r.startswith("favicon/")}
        self.assertEqual(ours, head, "every HEAD favicon must be regenerated, no extras")

    def test_ac1_original_sizes_equal_head_sizes(self):
        for rel, size in self.mod.ORIGINAL_SIZES.items():
            with self.subTest(rel=rel):
                im = Image.open(io.BytesIO(git_bytes(IMG_REL + "/" + rel)))
                self.assertEqual(im.size, size)

    def test_ac1_built_outputs_have_original_sizes(self):
        for rel, size in self.mod.ORIGINAL_SIZES.items():
            with self.subTest(rel=rel):
                self.assertEqual(self.open_out(rel).size, size)

    def test_ac1_working_tree_outputs_have_original_sizes(self):
        for rel, size in self.mod.ORIGINAL_SIZES.items():
            with self.subTest(rel=rel):
                self.assertEqual(Image.open(os.path.join(IMG, *rel.split("/"))).size, size)

    def test_ac1_svg_viewbox_and_embedded_png(self):
        for base in (self.out_a, IMG):
            with self.subTest(base=base):
                t = open(os.path.join(base, "logo.svg"), encoding="utf-8").read()
                self.assertIn('viewBox="0 0 1001 165"', t)
                m = re.search(r'data:image/png;base64,([A-Za-z0-9+/=]+)"', t)
                self.assertIsNotNone(m, "no embedded PNG")
                png = Image.open(io.BytesIO(base64.b64decode(m.group(1), validate=True)))
                self.assertEqual(png.format, "PNG")
                self.assertEqual(png.size, (1001, 165))
                self.assertEqual(png.convert("RGBA").getextrema()[3][0], 0, "svg png has no transparency")
                self.assertNotIn("\r\n", t)

    def test_ac1_save_png_rejects_wrong_size(self):
        d = tempfile.mkdtemp(prefix="bs_", dir=self.tmp)
        with _Redirect(self.mod, d):
            with self.assertRaises(AssertionError):
                self.mod.save_png(Image.new("RGBA", (65, 64)), "icon64x64.png")
            with self.assertRaises(AssertionError):
                self.mod.save_png(Image.new("RGBA", (63, 64)), "icon64x64.png")
        self.assertFalse(os.path.exists(os.path.join(d, "icon64x64.png")))

    # ------------------------------------------------------------ AC2 determinism
    def test_ac2_second_run_is_byte_identical(self):
        self.assertEqual(tree_hashes(self.out_a, self.rels), tree_hashes(self.out_b, self.rels))

    def test_ac2_rebuild_matches_working_tree_bytes(self):
        """The regenerated files on disk are exactly what the script produces now."""
        self.assertEqual(tree_hashes(self.out_a, self.rels), tree_hashes(IMG, self.rels))

    def test_ac2_build_did_not_touch_repo(self):
        self.assertEqual(tree_hashes(IMG, self.rels), self.repo_before)
        self.assertEqual(git("status", "--porcelain", "--", IMG_REL), self.status_before)

    def test_ac2_png_has_no_time_or_text_chunks(self):
        for rel in self.mod.ORIGINAL_SIZES:
            with self.subTest(rel=rel):
                data = open(os.path.join(self.out_a, *rel.split("/")), "rb").read()
                for chunk in (b"tIME", b"tEXt", b"iTXt", b"zTXt"):
                    self.assertNotIn(chunk, data)

    # ------------------------------------------------------------ AC3 --verify
    def test_ac3_verify_cli_ok_on_repo(self):
        r = subprocess.run([sys.executable, SCRIPT, "--verify"], cwd=ROOT,
                           capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("verify OK", r.stdout)

    def test_ac3_verify_ok_on_temp_build(self):
        rc, out = run_verify(self.mod, self.out_a)
        self.assertEqual(rc, 0, out)

    def test_ac3_verify_fails_on_missing_png(self):
        d = self.fresh_copy()
        os.remove(os.path.join(d, "favicon", "favicon-16x16.png"))
        rc, out = run_verify(self.mod, d)
        self.assertNotEqual(rc, 0)
        self.assertIn("missing favicon/favicon-16x16.png", out)

    def test_ac3_verify_fails_on_missing_svg(self):
        d = self.fresh_copy()
        os.remove(os.path.join(d, "logo.svg"))
        rc, out = run_verify(self.mod, d)
        self.assertNotEqual(rc, 0)
        self.assertIn("missing logo.svg", out)

    def test_ac3_verify_fails_on_size_off_by_one_each_side(self):
        for delta in (-1, 1):
            with self.subTest(delta=delta):
                d = self.fresh_copy()
                p = os.path.join(d, "icon50x50.png")
                Image.open(p).resize((50 + delta, 50)).save(p)
                rc, out = run_verify(self.mod, d)
                self.assertNotEqual(rc, 0)
                self.assertIn("size icon50x50.png", out)

    def test_ac3_verify_fails_on_wrong_svg_viewbox(self):
        d = self.fresh_copy()
        p = os.path.join(d, "logo.svg")
        t = open(p, encoding="utf-8").read().replace('viewBox="0 0 1001 165"', 'viewBox="0 0 1000 165"')
        open(p, "w", encoding="utf-8", newline="\n").write(t)
        rc, out = run_verify(self.mod, d)
        self.assertNotEqual(rc, 0)
        self.assertIn("logo.svg", out)

    def test_ac3_verify_fails_when_default_favicon_has_badge(self):
        d = self.fresh_copy()
        shutil.copy(os.path.join(d, "favicon", "favicon-unread-32x32.png"),
                    os.path.join(d, "favicon", "favicon-default-32x32.png"))
        rc, out = run_verify(self.mod, d)
        self.assertNotEqual(rc, 0)
        self.assertIn("default favicon has badge colour 32", out)

    def test_ac3_verify_fails_when_unread_badge_missing(self):
        d = self.fresh_copy()
        shutil.copy(os.path.join(d, "favicon", "favicon-default-96x96.png"),
                    os.path.join(d, "favicon", "favicon-unread-96x96.png"))
        rc, out = run_verify(self.mod, d)
        self.assertNotEqual(rc, 0)
        self.assertIn("unread badge colour missing 96", out)

    def test_ac3_verify_fails_when_logowhite_opaque(self):
        d = self.fresh_copy()
        p = os.path.join(d, "logoWhite.png")
        im = Image.open(p).convert("RGBA")
        im.putalpha(255)
        im.save(p)
        rc, out = run_verify(self.mod, d)
        self.assertNotEqual(rc, 0)
        self.assertIn("logoWhite has no transparency", out)

    # ------------------------------------------------------------ AC4 watermark
    def test_ac4_watermark_present_in_raw_dark_source(self):
        """Guard: the sparkle really is in the source, so the clean test means something."""
        raw = Image.open(os.path.join(self.mod.SRC, "logo-wordmark-dark-bg.png")).convert("RGB")
        lo, hi = zip(*raw.crop((860, 860, 950, 950)).getextrema())
        self.assertGreater(max(hi) - min(lo), 40)

    def test_ac4_watermark_region_flat_after_clean(self):
        for name in ("app-icon.png", "logo-wordmark-light-bg.png", "logo-wordmark-dark-bg.png"):
            with self.subTest(name=name):
                im, bg = self.mod.load_clean(name)
                self.assertEqual(im.size, (1024, 1024))
                reg = im.crop((860, 860, 951, 951))
                self.assertEqual(reg.getextrema(), tuple((c, c) for c in bg))

    def test_ac4_watermark_patch_does_not_clip_icon_square(self):
        im, _ = self.mod.load_clean("app-icon.png")
        box = im.split()[2].point(lambda v: 255 if v >= 240 else 0).getbbox()
        x0, y0, x1, y1 = self.mod.WATERMARK
        self.assertTrue(box[2] <= x0 or box[3] <= y0, f"icon bbox {box} overlaps watermark patch")

    def test_ac4_dark_lockup_has_no_sparkle_column(self):
        """No visible pixels survive in the lockup's bottom-right corner."""
        dark = self.mod.lockup("logo-wordmark-dark-bg.png", 30)
        w, h = dark.size
        corner = dark.crop((w - max(2, w // 20), h - max(2, h // 5), w, h))
        self.assertLess(corner.split()[3].getextrema()[1], 200)

    # ------------------------------------------------------------ AC5 badges / corners
    def _dot_center(self, s):
        c = round(s - 1 - 0.2 * s)
        return c, c

    def test_ac5_unread_dot_colour_bottom_right(self):
        for s in BADGE_SIZES:
            with self.subTest(s=s):
                px = self.open_out(f"favicon/favicon-unread-{s}x{s}.png").convert("RGBA")
                p = px.getpixel(self._dot_center(s))
                self.assertGreaterEqual(p[3], 250)
                self.assertTrue(near(p, self.mod.UNREAD, 12), p)
                self.assertEqual(self.mod.UNREAD, (0x4F, 0x46, 0xE5))

    def test_ac5_mentions_dot_colour_and_white_ring(self):
        self.assertEqual(self.mod.MENTION, (0xEF, 0x44, 0x44))
        for s in BADGE_SIZES:
            with self.subTest(s=s):
                px = self.open_out(f"favicon/favicon-mentions-{s}x{s}.png").convert("RGBA")
                p = px.getpixel(self._dot_center(s))
                self.assertGreaterEqual(p[3], 250)
                self.assertTrue(near(p, self.mod.MENTION, 12), p)
        for s in (64, 96):  # ring is ~0.036*s wide, only resolvable at larger sizes
            with self.subTest(ring=s):
                px = self.open_out(f"favicon/favicon-mentions-{s}x{s}.png").convert("RGBA")
                self.assertGreaterEqual(self._ring_scan(px, s), 240)

    def _ring_scan(self, px, s):
        """Brightest min(r,g,b) on the dot's left edge, along the centre row."""
        x0 = int(s - 1 - 0.4 * s)
        cy = self._dot_center(s)[1]
        return max(min(px.getpixel((x, cy))[:3]) for x in range(x0 - 1, x0 + 4))

    def test_ac5_unread_has_no_ring(self):
        for s in (64, 96):
            with self.subTest(s=s):
                px = self.open_out(f"favicon/favicon-unread-{s}x{s}.png").convert("RGBA")
                self.assertLess(self._ring_scan(px, s), 200)

    def test_ac5_dot_only_bottom_right(self):
        for kind, col in (("unread", self.mod.UNREAD), ("mentions", self.mod.MENTION)):
            for s in BADGE_SIZES:
                with self.subTest(kind=kind, s=s):
                    im = self.open_out(f"favicon/favicon-{kind}-{s}x{s}.png").convert("RGBA")
                    for box in ((0, 0, s // 2, s // 2), (s // 2, 0, s, s // 2), (0, s // 2, s // 2, s)):
                        self.assertEqual(self.mod.count_near(im.crop(box), col, 30), 0, box)

    def test_ac5_plain_and_default_favicons_have_no_dot(self):
        plain = [r for r in self.mod.ORIGINAL_SIZES if r.startswith("favicon/")
                 and "unread" not in r and "mentions" not in r]
        self.assertEqual(len(plain), 16)
        for rel in plain:
            with self.subTest(rel=rel):
                im = self.open_out(rel).convert("RGBA")
                s = im.width
                p = im.getpixel(self._dot_center(s))
                self.assertFalse(near(p, self.mod.UNREAD, 60), p)
                self.assertFalse(near(p, self.mod.MENTION, 60), p)
                self.assertEqual(self.mod.count_near(im, self.mod.UNREAD, 30), 0)
                self.assertEqual(self.mod.count_near(im, self.mod.MENTION, 30), 0)

    def test_ac5_icon_corners_transparent(self):
        rels = [r for r in self.mod.ORIGINAL_SIZES if r.startswith("favicon/")] + \
               ["icon50x50.png", "icon64x64.png"]
        for rel in rels:
            with self.subTest(rel=rel):
                im = self.open_out(rel).convert("RGBA")
                self.assertEqual(im.mode, "RGBA")
                s = im.width
                for pt in ((0, 0), (s - 1, 0), (0, s - 1), (s - 1, s - 1)):
                    self.assertLessEqual(im.getpixel(pt)[3], CORNER_ALPHA_MAX, (pt, im.getpixel(pt)))
                # centre of the rounded square is opaque
                self.assertEqual(im.getpixel((s // 2, s // 4))[3], 255)

    def test_ac5_badge_on_smallest_size_boundary(self):
        """badge() on a 1x1 and 2x2 base must not crash and keep size."""
        for s in (1, 2):
            with self.subTest(s=s):
                out = self.mod.badge(Image.new("RGBA", (s, s), (0, 0, 0, 0)), self.mod.MENTION, True)
                self.assertEqual(out.size, (s, s))

    # ------------------------------------------------------------ AC6 gray / untouched
    def test_ac6_logo_email_gray_is_grayscale(self):
        im = self.open_out("logo_email_gray.png").convert("RGBA")
        bad = [p for p in im.getdata() if not (p[0] == p[1] == p[2])]
        self.assertEqual(bad, [])
        self.assertEqual(im.getextrema()[3][0], 0, "gray logo should keep transparency")
        self.assertGreater(im.getextrema()[3][1], 200, "gray logo is empty")

    def test_ac6_other_logos_are_not_grayscale(self):
        im = self.open_out("logo.png").convert("RGBA")
        self.assertTrue(any(p[3] > 200 and not (p[0] == p[1] == p[2]) for p in im.getdata()))

    def test_ac6_appicons_and_browser_icons_untouched(self):
        rels = [IMG_REL + "/appIcons.png"] + \
            git("ls-tree", "-r", "--name-only", "HEAD", IMG_REL + "/browser-icons/").split()
        self.assertGreater(len(rels), 1)
        for rel in rels:
            with self.subTest(rel=rel):
                # hash-object applies the same eol filters as `git add`, so CRLF
                # checkouts (core.autocrlf) compare equal to the LF blob in HEAD.
                self.assertEqual(git("hash-object", "--", rel).strip(),
                                 git("rev-parse", "HEAD:" + rel).strip())
        self.assertEqual(git("status", "--porcelain", "--", IMG_REL + "/appIcons.png",
                             IMG_REL + "/browser-icons"), "")

    def test_ac6_build_writes_nothing_outside_expected_set(self):
        written = set()
        for dp, _, fs in os.walk(self.out_a):
            for f in fs:
                written.add(os.path.relpath(os.path.join(dp, f), self.out_a).replace(os.sep, "/"))
        self.assertEqual(written, set(self.rels))


if __name__ == "__main__":
    unittest.main()
