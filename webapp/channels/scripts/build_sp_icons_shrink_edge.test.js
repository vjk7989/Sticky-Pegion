// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment node
 */

// Edge cases for 3b.7.11: the generated base icon ::before rule has flex-shrink: 0, icons.css matches the
// generator, and no later rule (icons.css or any compiled scss under src) lets an icon ::before shrink or grow.

const {spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const postcss = require('postcss');

const SCRIPT = path.join(__dirname, 'build_sp_icons.mjs');
const CHANNELS = path.join(__dirname, '..');
const SRC = path.join(CHANNELS, 'src');
const REPO_ROOT = path.join(SRC, 'sp_icons');
const ICONS_CSS = path.join(REPO_ROOT, 'icons.css');

const css = fs.readFileSync(ICONS_CSS, 'utf8');

const tmpDirs = [];
function copyRoot() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-icons-shrink-'));
    tmpDirs.push(dir);
    const root = path.join(dir, 'sp_icons');
    fs.cpSync(REPO_ROOT, root, {recursive: true});
    return root;
}
afterAll(() => {
    for (const dir of tmpDirs) {
        fs.rmSync(dir, {recursive: true, force: true});
    }
});

function run(args) {
    const res = spawnSync(process.execPath, [SCRIPT, ...args], {encoding: 'utf8', cwd: CHANNELS});
    return {code: res.status, out: res.stdout + res.stderr};
}

function loadSass() {
    const candidates = [CHANNELS, path.dirname(CHANNELS)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass.node.js not found');
    }
    return require(entry);
}

// The top-level (not @media) rule whose selector list starts with the compass attribute selectors.
function baseRule(text) {
    let found = null;
    postcss.parse(text).walkRules((rule) => {
        if (!found && rule.parent.type === 'root' && rule.selectors[0] === '[class^="icon-"]::before') {
            found = rule;
        }
    });
    return found;
}

function declMap(rule) {
    const out = {};
    rule.walkDecls((d) => {
        if (d.parent === rule) {
            out[d.prop] = d.value;
        }
    });
    return out;
}

// True when a flex / flex-shrink value lets the item shrink below its 1em box (shrink > 0) or grow (flex: 1, auto).
function letsIconResize(prop, value) {
    const v = value.replace(/\s*!important\s*$/, '').trim().toLowerCase();
    if (prop === 'flex-shrink') {
        if (v === 'initial' || v === 'unset') {
            return true; // initial value is 1
        }
        return (/^\d*\.?\d+$/).test(v) && Number(v) > 0;
    }
    if (v === 'none') {
        return false;
    }
    if (v === 'auto' || v === 'initial') {
        return true; // auto = 1 1 auto, initial = 0 1 auto
    }
    const parts = v.split(/\s+/);
    const isNum = (s) => (/^-?\d*\.?\d+$/).test(s);
    const grow = isNum(parts[0]) ? Number(parts[0]) : 1;
    const shrink = parts.length > 1 && isNum(parts[1]) ? Number(parts[1]) : 1;
    return grow > 0 || shrink > 0;
}

describe('3b.7.11 helper: letsIconResize', () => {
    test.each([
        ['flex-shrink', '0', false],
        ['flex-shrink', '0.0', false],
        ['flex-shrink', '1', true],
        ['flex-shrink', '0.5', true],
        ['flex-shrink', 'initial', true],
        ['flex', 'none', false],
        ['flex', '0 0 auto', false],
        ['flex', '0 0 1em', false],
        ['flex', '1', true],
        ['flex', 'auto', true],
        ['flex', 'initial', true],
        ['flex', '0 1 auto', true],
        ['flex', '1 0 auto', true],
        ['flex', '0 0 auto !important', false],
    ])('%s: %s -> %s', (prop, value, expected) => {
        expect(letsIconResize(prop, value)).toBe(expected);
    });
});

describe('3b.7.11 AC: base ::before rule has flex-shrink: 0', () => {
    const rule = baseRule(css);
    const decls = rule ? declMap(rule) : {};

    test('icons.css has one top-level base rule', () => {
        expect(rule).not.toBeNull();
    });

    test('flex-shrink is exactly 0, with no !important and no duplicate', () => {
        expect(decls['flex-shrink']).toBe('0');
        let count = 0;
        rule.walkDecls('flex-shrink', () => {
            count++;
        });
        expect(count).toBe(1);
    });

    test('no flex / flex-grow in the base rule overrides the shrink', () => {
        expect(decls.flex).toBeUndefined();
        expect(decls['flex-grow']).toBeUndefined();
        expect(decls['flex-basis']).toBeUndefined();
    });

    test('keeps width: 1em and height: 1em (the size the shrink protects)', () => {
        expect(decls.width).toBe('1em');
        expect(decls.height).toBe('1em');
        expect(decls.display).toBe('inline-block');
    });

    test('selector list still covers both compass attribute selectors', () => {
        expect(rule.selectors[0]).toBe('[class^="icon-"]::before');
        expect(rule.selectors[1]).toBe('[class*=" icon-"]::before');
    });

    test('selector list covers .fa.fa-<name>::before for every map_fa.json glyph', () => {
        const fa = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'map_fa.json'), 'utf8'));
        delete fa['_comment']; // eslint-disable-line dot-notation
        const names = Object.keys(fa);
        expect(names.length).toBeGreaterThan(0);
        const expected = names.map((n) => `.fa.fa-${n}::before`);
        expect(rule.selectors.slice(2).sort()).toEqual(expected.sort());
    });

    test('the generator source carries the same declaration (icons.css is not hand-edited)', () => {
        const script = fs.readFileSync(SCRIPT, 'utf8');
        expect(script).toMatch(/\r?\n {4}height: 1em;\r?\n {4}flex-shrink: 0;\r?\n/);
    });
});

describe('3b.7.11 AC: icons.css matches the generator', () => {
    test('--check against the committed sp_icons exits 0', () => {
        const res = run(['--check']);
        expect({code: res.code, out: res.code === 0 ? '' : res.out}).toEqual({code: 0, out: ''});
    });

    test('--check detects drift when the flex-shrink line is removed from a copy', () => {
        const root = copyRoot();
        const file = path.join(root, 'icons.css');
        const text = fs.readFileSync(file, 'utf8');
        const stripped = text.replace('    flex-shrink: 0;\n', '');
        expect(stripped).not.toBe(text);
        fs.writeFileSync(file, stripped);
        expect(run(['--check', '--root', root]).code).toBe(1);
        expect(fs.readFileSync(file, 'utf8')).toBe(stripped); // --check writes nothing
    });

    test('regenerating a stripped copy restores flex-shrink: 0', () => {
        const root = copyRoot();
        const file = path.join(root, 'icons.css');
        fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('    flex-shrink: 0;\n', ''));
        expect(run(['--root', root]).code).toBe(0);
        expect(fs.readFileSync(file, 'utf8')).toBe(css);
    });

    test('idempotent: two runs give byte-identical icons.css equal to the committed file', () => {
        const root = copyRoot();
        const file = path.join(root, 'icons.css');
        expect(run(['--root', root]).code).toBe(0);
        const first = fs.readFileSync(file);
        expect(run(['--root', root]).code).toBe(0);
        const second = fs.readFileSync(file);
        expect(second.equals(first)).toBe(true);
        expect(first.equals(fs.readFileSync(ICONS_CSS))).toBe(true);
        expect(run(['--check', '--root', root]).code).toBe(0);
    });
});

describe('3b.7.11 edge: nothing later lets an icon ::before shrink or grow', () => {
    // Subject compound right before ::before / :before: anything that can land on an icon element.
    // Matched against the last compound before the pseudo-element: '', '*', an `i` element, `[class...]`, or any
    // class/attribute naming icon or fa.
    const ICONISH = /^$|^\*|^i(?![\w-])|\[class|icon|\.fa(?![\w])|\.fa-/;
    const iconBeforeSelectors = (rule) => rule.selectors.filter((s) => {
        const m = (/^(.*?)::?before\b/).exec(s.trim());
        return m !== null && ICONISH.test(m[1].split(/[\s>+~]+/).pop());
    });

    function offenders(text, label) {
        const out = [];
        postcss.parse(text).walkRules((rule) => {
            const sels = iconBeforeSelectors(rule);
            if (!sels.length) {
                return;
            }
            rule.walkDecls((d) => {
                if (d.parent === rule && (d.prop === 'flex' || d.prop === 'flex-shrink' || d.prop === 'flex-grow') &&
                    (d.prop === 'flex-grow' ? Number(d.value) > 0 : letsIconResize(d.prop, d.value))) {
                    out.push(`${label} | ${sels.join(', ')} | ${d.prop}: ${d.value}`);
                }
            });
        });
        return out;
    }

    test('the scan flags a synthetic offender and ignores non-icon ::before and flex-shrink: 0', () => {
        const sample = [
            '.btn .icon-x::before { flex: 1; }',
            '.menu i::before { flex-shrink: 1; }',
            '.post-code__line::before { flex: auto; }',
            '.icon::before { flex-shrink: 0; }',
            '.icon { flex: 1; }',
        ].join('\n');
        expect(offenders(sample, 's')).toEqual([
            's | .btn .icon-x::before | flex: 1',
            's | .menu i::before | flex-shrink: 1',
        ]);
    });

    test('icons.css: the only flex declaration on any ::before is the base flex-shrink: 0', () => {
        const flexDecls = [];
        postcss.parse(css).walkDecls(/^flex/, (d) => {
            flexDecls.push(`${d.parent.selectors[0]} ${d.prop}: ${d.value}`);
        });
        expect(flexDecls).toEqual(['[class^="icon-"]::before flex-shrink: 0']);
        expect(offenders(css, 'icons.css')).toEqual([]);
    });

    test('every scss file under src that has ::before and flex compiles, and none resizes an icon ::before', () => {
        const sass = loadSass();
        const files = [];
        const walk = (d) => {
            for (const e of fs.readdirSync(d, {withFileTypes: true})) {
                const p = path.join(d, e.name);
                if (e.isDirectory()) {
                    if (e.name !== 'node_modules') {
                        walk(p);
                    }
                } else if (p.endsWith('.scss')) {
                    files.push(p);
                }
            }
        };
        walk(SRC);
        const candidates = files.filter((f) => {
            const t = fs.readFileSync(f, 'utf8');
            return (/before/).test(t) && (/\bflex(-shrink|-grow)?\s*:/).test(t);
        });
        expect(candidates.length).toBeGreaterThan(0);

        const failed = [];
        const found = [];
        for (const f of candidates) {
            let out;
            try {
                out = sass.compile(f, {loadPaths: [path.join(SRC, 'sass'), SRC], quietDeps: true, logger: sass.Logger.silent}).css;
            } catch {
                failed.push(path.relative(CHANNELS, f));
                continue;
            }
            found.push(...offenders(out, path.relative(CHANNELS, f).split(path.sep).join('/')));
        }
        expect(failed).toEqual([]);
        expect(found).toEqual([]);
    }, 120000);
});
