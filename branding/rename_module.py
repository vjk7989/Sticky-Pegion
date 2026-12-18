#!/usr/bin/env python3
"""Rename the Go module path server/v8 to sticky-pigeon/server.

Usage: rename_module.py (--apply | --check) [--root PATH]
Walks the filesystem (no git). Python 3 stdlib only.
Exit: 0 clean/applied, 1 --check found pending changes, 2 move conflict.
"""
import argparse
import os
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OLD = 'github.com/mattermost/mattermost/server/v8'
NEW = 'github.com/stickypigeon/sticky-pigeon/server'
ROOTS = ('server', 'tools/mattermost-govet', '.github/workflows',
         '.cursor/scripts', 'verify/edits')
PRUNE_UNDER_SERVER = {'public'}
PRUNE_ANY = {'node_modules', 'bin', 'dist', 'data', '.git'}

R1 = re.compile(rb'(?<![\w.:/-])(?<!://)github\.com/mattermost/mattermost/server/v8(?![\w.-])')
R2 = re.compile(rb'(?<![\w./-])server/v8(?=/)')


def rewrite(data):
    out = R1.sub(NEW.encode(), data)
    return R2.sub(b'sticky-pigeon/server', out)


def walk(root):
    for top in ROOTS:
        base = root / top
        if not base.is_dir():
            continue
        for dirpath, dirs, files in os.walk(base):
            dp = Path(dirpath)
            dirs[:] = [d for d in dirs if d not in PRUNE_ANY
                       and not (top == 'server' and dp == base and d in PRUNE_UNDER_SERVER)]
            for f in files:
                yield dp / f


def r3_dirs(root):
    found = []
    for top in ROOTS:
        base = root / top
        if not base.is_dir():
            continue
        for dirpath, dirs, _ in os.walk(base):
            dirs[:] = [d for d in dirs if d not in PRUNE_ANY]
            p = Path(dirpath).as_posix()
            if p.endswith('/testdata/src/' + OLD):
                found.append(Path(dirpath))
                dirs[:] = []
    return found


def r3_target(src):
    # src = <srcdir>/github.com/mattermost/mattermost/server/v8
    return src.parents[3] / 'stickypigeon' / 'sticky-pigeon' / 'server'


def move(src):
    srcdir = src.parents[4]  # .../testdata/src
    dst = r3_target(src)
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(src), str(dst))
    p = src.parent
    while p != srcdir and p.is_dir() and not any(p.iterdir()):
        p.rmdir()
        p = p.parent


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument('--apply', action='store_true')
    g.add_argument('--check', action='store_true')
    ap.add_argument('--root', default=str(ROOT))
    args = ap.parse_args(argv)
    root = Path(args.root.replace('\\', '/'))

    moves = r3_dirs(root)
    conflicts = [m for m in moves if r3_target(m).exists()]
    if conflicts and args.apply:
        for m in conflicts:
            print('conflict: %s exists' % r3_target(m).relative_to(root).as_posix())
        return 2

    changed = []
    for path in walk(root):
        try:
            data = path.read_bytes()
        except OSError:
            continue
        if b'\x00' in data:
            continue
        try:
            data.decode('utf-8')
        except UnicodeDecodeError:
            continue
        new = rewrite(data)
        if new != data:
            changed.append(path.relative_to(root).as_posix())
            if args.apply:
                path.write_bytes(new)
    for m in moves:
        changed.append(m.relative_to(root).as_posix() + '/ (move)')
        if args.apply:
            move(m)
    for c in sorted(changed):
        print(c)
    print('%d %s' % (len(changed), 'changed' if args.apply else 'pending'))
    return 1 if (args.check and changed) else 0


if __name__ == '__main__':
    sys.exit(main())
