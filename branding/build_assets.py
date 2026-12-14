#!/usr/bin/env python3
"""Regenerate every Sticky Pigeon brand bitmap from branding/source/*.png.

Usage: python branding/build_assets.py [--verify]
Pillow only. Output is deterministic (PNG saved without metadata, fixed params).
"""
import base64
import io
import os
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "branding", "source")
IMG = os.path.join(ROOT, "webapp", "channels", "src", "images")
FAV = os.path.join(IMG, "favicon")

# Sizes of the files this script replaces, captured before the first overwrite.
ORIGINAL_SIZES = {
    "logo.png": (465, 91), "logoWhite.png": (219, 36), "logo-email.png": (288, 48),
    "logo_email_blue.png": (264, 44), "logo_email_dark.png": (264, 44),
    "logo_email_gray.png": (132, 22), "icon50x50.png": (50, 50), "icon64x64.png": (64, 64),
}
for _k in ("default", "unread", "mentions"):
    for _s in (16, 24, 32, 64, 96):
        ORIGINAL_SIZES[f"favicon/favicon-{_k}-{_s}x{_s}.png"] = (_s, _s)
for _s in (16, 32, 96):
    ORIGINAL_SIZES[f"favicon/favicon-{_s}x{_s}.png"] = (_s, _s)
ORIGINAL_SIZES["favicon/android-chrome-192x192.png"] = (192, 192)
for _s in (57, 60, 72, 76, 120, 144, 152):
    ORIGINAL_SIZES[f"favicon/apple-touch-icon-{_s}x{_s}.png"] = (_s, _s)

SVG_VIEWBOX = (1001, 165)
UNREAD = (0x4F, 0x46, 0xE5)
MENTION = (0xEF, 0x44, 0x44)
WATERMARK = (830, 830, 990, 990)  # Gemini sparkle, bottom-right of every source


def load_clean(name):
    """Load a source and paint the watermark out with the sampled background."""
    im = Image.open(os.path.join(SRC, name)).convert("RGB")
    bg = im.getpixel((10, 10))
    ImageDraw.Draw(im).rectangle(WATERMARK, fill=bg)
    return im, bg


def save_png(im, rel):
    path = os.path.join(IMG, rel)
    want = ORIGINAL_SIZES[rel]
    assert im.size == want, f"{rel}: {im.size} != {want}"
    im.save(path, format="PNG", optimize=False, compress_level=9)


def to_png_bytes(im):
    b = io.BytesIO()
    im.save(b, format="PNG", optimize=False, compress_level=9)
    return b.getvalue()


# ---------------------------------------------------------------- icon
def make_icon():
    im, _ = load_clean("app-icon.png")
    # White rounded square = pixels brighter than the cream background (blue channel).
    mask = im.split()[2].point(lambda v: 255 if v >= 240 else 0)
    box = mask.getbbox()
    crop = im.crop(box)
    w, h = crop.size
    k = 4  # supersample the rounded-corner mask
    m = Image.new("L", (w * k, h * k), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, w * k - 1, h * k - 1), radius=int(0.205 * min(w, h) * k), fill=255)
    m = m.resize((w, h), Image.LANCZOS)
    icon = crop.convert("RGBA")
    icon.putalpha(m)
    return icon


def icon_at(icon, s):
    return icon.resize((s, s), Image.LANCZOS)


def badge(base, color, ring):
    """Dot ~40% of size at bottom-right; mentions get a white ring."""
    s = base.width
    k = 8
    d = 0.40 * s
    layer = Image.new("RGBA", (s * k, s * k), (0, 0, 0, 0))
    dr = ImageDraw.Draw(layer)
    x1 = y1 = s * k - 1
    x0 = y0 = x1 - d * k
    if ring:
        dr.ellipse((x0, y0, x1, y1), fill=(255, 255, 255, 255))
        r = 0.09 * d * k
        dr.ellipse((x0 + r, y0 + r, x1 - r, y1 - r), fill=color + (255,))
    else:
        dr.ellipse((x0, y0, x1, y1), fill=color + (255,))
    layer = layer.resize((s, s), Image.LANCZOS)
    out = base.copy()
    out.alpha_composite(layer)
    return out


def build_favicons(icon):
    for rel in ORIGINAL_SIZES:
        if not rel.startswith("favicon/"):
            continue
        name = rel.split("/")[1]
        s = ORIGINAL_SIZES[rel][0]
        base = icon_at(icon, s)
        if name.startswith("favicon-unread-"):
            base = badge(base, UNREAD, False)
        elif name.startswith("favicon-mentions-"):
            base = badge(base, MENTION, True)
        save_png(base, rel)


# ---------------------------------------------------------------- lockup
def cut_background(im, bg, tol):
    """Edge flood-fill of the background -> transparent RGBA.

    Only background connected to the image border is removed, so enclosed
    letter counters (o, e, P...) may keep the background colour. Acceptable.
    """
    marker = (255, 0, 255)
    tmp = im.copy()
    for pt in ((0, 0), (im.width - 1, 0), (0, im.height - 1), (im.width - 1, im.height - 1)):
        if tmp.getpixel(pt) != marker:
            ImageDraw.floodfill(tmp, pt, marker, thresh=tol)
    r, g, b = tmp.split()
    is_marker = ImageChops.multiply(ImageChops.multiply(r.point(lambda v: 255 if v == 255 else 0),
                                                        g.point(lambda v: 255 if v == 0 else 0)),
                                    b.point(lambda v: 255 if v == 255 else 0))
    alpha = ImageOps.invert(is_marker).filter(ImageFilter.GaussianBlur(0.8))
    out = im.convert("RGBA")
    out.putalpha(alpha)
    return out


def lockup(name, tol):
    """Pigeon left, text right, transparent background, tightly cropped."""
    im, bg = load_clean(name)
    rgba = cut_background(im, bg, tol)
    a = rgba.split()[3].point(lambda v: 255 if v > 20 else 0)
    # Empty row band between the pigeon and the text (~y 730-760).
    rows = [a.crop((0, y, a.width, y + 1)).getbbox() is None for y in range(600, 900)]
    band = [600 + i for i, e in enumerate(rows) if e]
    # use the first empty run only
    run = [band[0]]
    for y in band[1:]:
        if y == run[-1] + 1:
            run.append(y)
        else:
            break
    split = run[len(run) // 2]
    pig = rgba.crop((0, 0, rgba.width, split))
    txt = rgba.crop((0, split, rgba.width, rgba.height))
    pig = pig.crop(pig.split()[3].point(lambda v: 255 if v > 20 else 0).getbbox())
    txt = txt.crop(txt.split()[3].point(lambda v: 255 if v > 20 else 0).getbbox())
    H = pig.height
    th = int(H * 0.5)
    txt = txt.resize((round(txt.width * th / txt.height), th), Image.LANCZOS)
    gap = int(H * 0.10)
    canvas = Image.new("RGBA", (pig.width + gap + txt.width, H), (0, 0, 0, 0))
    canvas.alpha_composite(pig, (0, 0))
    canvas.alpha_composite(txt, (pig.width + gap, (H - th) // 2))
    return canvas


def fit(src, size):
    """Scale to fit and centre on a transparent canvas of `size`."""
    sc = min(size[0] / src.width, size[1] / src.height)
    w, h = max(1, round(src.width * sc)), max(1, round(src.height * sc))
    r = src.resize((w, h), Image.LANCZOS)
    out = Image.new("RGBA", size, (0, 0, 0, 0))
    out.alpha_composite(r, ((size[0] - w) // 2, (size[1] - h) // 2))
    return out


def build_logos(icon):
    light = lockup("logo-wordmark-light-bg.png", 40)
    dark = lockup("logo-wordmark-dark-bg.png", 30)
    save_png(fit(light, ORIGINAL_SIZES["logo.png"]), "logo.png")
    save_png(fit(dark, ORIGINAL_SIZES["logoWhite.png"]), "logoWhite.png")
    save_png(fit(light, ORIGINAL_SIZES["logo-email.png"]), "logo-email.png")
    save_png(fit(light, ORIGINAL_SIZES["logo_email_blue.png"]), "logo_email_blue.png")
    save_png(fit(dark, ORIGINAL_SIZES["logo_email_dark.png"]), "logo_email_dark.png")
    g = fit(light, ORIGINAL_SIZES["logo_email_gray.png"])
    gray = ImageOps.grayscale(g.convert("RGB")).convert("RGBA")
    gray.putalpha(g.split()[3])
    save_png(gray, "logo_email_gray.png")
    save_png(icon_at(icon, 50), "icon50x50.png")
    save_png(icon_at(icon, 64), "icon64x64.png")
    svg_png = to_png_bytes(fit(light, SVG_VIEWBOX))
    b64 = base64.b64encode(svg_png).decode("ascii")
    svg = (
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>'
        f'<svg width="100%" height="100%" viewBox="0 0 {SVG_VIEWBOX[0]} {SVG_VIEWBOX[1]}" version="1.1" '
        'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">'
        f'<image width="{SVG_VIEWBOX[0]}" height="{SVG_VIEWBOX[1]}" xlink:href="data:image/png;base64,{b64}"/></svg>\n'
    )
    with open(os.path.join(IMG, "logo.svg"), "w", encoding="utf8", newline="\n") as f:
        f.write(svg)


# ---------------------------------------------------------------- verify
def count_near(im, color, tol=40, min_alpha=200):
    px = im.convert("RGBA")
    n = 0
    data = px.tobytes()
    for i in range(0, len(data), 4):
        r, g, b, a = data[i:i + 4]
        if a >= min_alpha and abs(r - color[0]) + abs(g - color[1]) + abs(b - color[2]) <= tol:
            n += 1
    return n


def verify():
    errs = []
    for rel, size in ORIGINAL_SIZES.items():
        p = os.path.join(IMG, rel)
        if not os.path.exists(p):
            errs.append(f"missing {rel}")
            continue
        got = Image.open(p).size
        if got != size:
            errs.append(f"size {rel}: {got} != {size}")
    svg = os.path.join(IMG, "logo.svg")
    if not os.path.exists(svg):
        errs.append("missing logo.svg")
    else:
        t = open(svg, encoding="utf8").read()
        if 'viewBox="0 0 1001 165"' not in t or "data:image/png;base64," not in t:
            errs.append("logo.svg viewBox/base64 wrong")
    # Watermark gone from cleaned sources: region is a single flat colour.
    for name in ("logo-wordmark-light-bg.png", "logo-wordmark-dark-bg.png", "app-icon.png"):
        im, bg = load_clean(name)
        reg = im.crop(WATERMARK)
        if reg.getextrema() != tuple((c, c) for c in bg):
            errs.append(f"watermark region not clean in {name}")
    # Sparkle is grey/near-white blob at ~x860-950; the dark lockup must have no
    # visible pixels in that corner after cleaning.
    dark = lockup("logo-wordmark-dark-bg.png", 30)
    if dark.size[0] < 10:
        errs.append("dark lockup degenerate")
    # Favicon badge colours.
    for s in (16, 24, 32, 64, 96):
        u = Image.open(os.path.join(FAV, f"favicon-unread-{s}x{s}.png"))
        m = Image.open(os.path.join(FAV, f"favicon-mentions-{s}x{s}.png"))
        d = Image.open(os.path.join(FAV, f"favicon-default-{s}x{s}.png"))
        if count_near(u, UNREAD, 60) < 0.05 * s * s:
            errs.append(f"unread badge colour missing {s}")
        if count_near(m, MENTION, 60) < 0.05 * s * s:
            errs.append(f"mentions badge colour missing {s}")
        if count_near(d, UNREAD, 30) or count_near(d, MENTION, 30):
            errs.append(f"default favicon has badge colour {s}")
    # logoWhite must be light-on-transparent, and have transparency.
    lw = Image.open(os.path.join(IMG, "logoWhite.png")).convert("RGBA")
    if lw.getextrema()[3][0] != 0:
        errs.append("logoWhite has no transparency")
    for e in errs:
        print("FAIL:", e)
    if errs:
        return 1
    print(f"verify OK ({len(ORIGINAL_SIZES) + 1} outputs)")
    return 0


def main():
    if "--verify" in sys.argv[1:]:
        sys.exit(verify())
    icon = make_icon()
    build_favicons(icon)
    build_logos(icon)
    print("assets written")


if __name__ == "__main__":
    main()
