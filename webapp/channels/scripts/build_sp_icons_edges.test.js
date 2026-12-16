// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment node
 */

// Edge cases for build_sp_icons.mjs (3b.3.3, ADR-046): map completeness, css
// validity, determinism, check mode, repo-only reads, line endings, licensing.

const {spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const postcss = require('postcss');

const SCRIPT = path.join(__dirname, 'build_sp_icons.mjs');
const REPO_ROOT = path.join(__dirname, '../src/sp_icons');
const COMPASS_DIR = path.dirname(require.resolve('@mattermost/compass-icons/package.json'));

const tmpDirs = [];
function tmpDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-icons-edge-'));
    tmpDirs.push(dir);
    return dir;
}
afterAll(() => {
    for (const dir of tmpDirs) {
        fs.rmSync(dir, {recursive: true, force: true});
    }
});

function run(args, opts = {}) {
    const res = spawnSync(process.execPath, [...(opts.nodeArgs || []), SCRIPT, ...args], {encoding: 'utf8', cwd: opts.cwd, env: opts.env});
    return {code: res.status, out: res.stdout + res.stderr, stdout: res.stdout, stderr: res.stderr};
}

// Full copy of sp_icons (inputs and generated output).
function copyRoot() {
    const dir = path.join(tmpDir(), 'sp_icons');
    fs.cpSync(REPO_ROOT, dir, {recursive: true});
    return dir;
}

// Every file under dir as {relPath: Buffer}.
function snapshot(dir) {
    const out = {};
    const walk = (d) => {
        for (const e of fs.readdirSync(d, {withFileTypes: true})) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) {
                walk(p);
            } else {
                out[path.relative(dir, p).split(path.sep).join('/')] = fs.readFileSync(p);
            }
        }
    };
    walk(dir);
    return out;
}

function readMaps(root = REPO_ROOT) {
    return ['map_a_l.json', 'map_m_z.json'].map((f) => {
        const map = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
        delete map['_comment']; // eslint-disable-line dot-notation
        return map;
    });
}

function targetFile(name, value) {
    const src = typeof value === 'string' ? value : value.src;
    if (src === 'compass') {
        return path.join(REPO_ROOT, 'src/compass', name + '.svg');
    }
    if (src === 'pigeon') {
        return path.join(REPO_ROOT, 'src/pigeon.svg');
    }
    const m = (/^(lucide|tabler):([a-z0-9-]+)$/).exec(src);
    return m ? path.join(REPO_ROOT, 'src', m[1], m[2] + '.svg') : null;
}

const compassGlyphs = require(path.join(COMPASS_DIR, 'IconGlyphs.js')).default.slice().sort();
const compassComponents = require('@mattermost/compass-icons/components');
const compassExportNames = Object.keys(compassComponents).filter((k) => k !== 'default' && k !== '__esModule').sort();
const compassSubpaths = fs.readdirSync(path.join(COMPASS_DIR, 'components')).filter((f) => f.endsWith('.js')).sort();
const compassCss = fs.readFileSync(path.join(COMPASS_DIR, 'css/compass-icons.css'), 'utf8');

const css = fs.readFileSync(path.join(REPO_ROOT, 'icons.css'), 'utf8');
const index = fs.readFileSync(path.join(REPO_ROOT, 'components/index.js'), 'utf8');

describe('build_sp_icons edges: maps', () => {
    const [al, mz] = readMaps();

    test('union of both maps covers exactly the compass glyph list', () => {
        expect(compassGlyphs).toHaveLength(355);
        expect([...Object.keys(al), ...Object.keys(mz)].sort()).toEqual(compassGlyphs);
    });

    test('no key appears in both maps', () => {
        expect(Object.keys(al).filter((k) => k in mz)).toEqual([]);
    });

    test('no key is duplicated inside a single map file (JSON.parse would hide it)', () => {
        for (const f of ['map_a_l.json', 'map_m_z.json']) {
            const keys = [...fs.readFileSync(path.join(REPO_ROOT, f), 'utf8').matchAll(/^ {2}"([^"]+)":/gm)].map((m) => m[1]);
            expect(keys.length).toBe(new Set(keys).size);
        }
    });

    test('maps are split a-l / m-z', () => {
        expect(Object.keys(al).every((k) => k[0] <= 'l')).toBe(true);
        expect(Object.keys(mz).every((k) => k[0] >= 'm')).toBe(true);
    });

    test('every mapped target has its source svg on disk', () => {
        const missing = [];
        for (const map of [al, mz]) {
            for (const [name, value] of Object.entries(map)) {
                const file = targetFile(name, value);
                if (!file || !fs.existsSync(file)) {
                    missing.push(`${name} -> ${JSON.stringify(value)}`);
                }
            }
        }
        expect(missing).toEqual([]);
    });

    test('mattermost maps to the pigeon', () => {
        expect(mz.mattermost).toBe('pigeon');
    });

    test('only brand-one-login and element-of keep compass paths', () => {
        const kept = [...Object.entries(al), ...Object.entries(mz)].filter(([, v]) => (typeof v === 'string' ? v : v.src) === 'compass').map(([k]) => k).sort();
        expect(kept).toEqual(['brand-one-login', 'element-of']);
    });
});

describe('build_sp_icons edges: components', () => {
    test('index exports every compass export name', () => {
        const exported = [...index.matchAll(/^ {4}([A-Za-z0-9]+),$/gm)].map((m) => m[1]).sort();
        expect(exported).toEqual(compassExportNames);
    });

    test('a subpath file exists for every compass subpath', () => {
        const ours = fs.readdirSync(path.join(REPO_ROOT, 'components')).sort();
        expect(compassSubpaths).toHaveLength(357);
        expect(ours).toEqual(compassSubpaths);
    });

    test('each subpath default-exports the component index names for its glyph', () => {
        for (const g of compassGlyphs) {
            const text = fs.readFileSync(path.join(REPO_ROOT, 'components', g + '.js'), 'utf8');
            const name = (/^export default ([A-Za-z0-9]+);$/m).exec(text)[1];
            expect(index).toContain(`    ${JSON.stringify(g)}: ${name},`);
            expect(index).toContain(`import ${name} from './${g}.js';`);
        }
    });

    test('glyphMap is the default export of the index', () => {
        expect(index).toMatch(/\nexport default glyphMap;\n$/);
    });
});

describe('build_sp_icons edges: css', () => {
    const rules = new Map([...css.matchAll(/^\.icon-([a-z0-9-]+)::before \{\n {4}-webkit-mask-image: (url\("[^"]*"\));\n {4}mask-image: (url\("[^"]*"\));\n\}$/gm)].map((m) => [m[1], m]));

    test('base ::before rule keeps icons from shrinking in flex parents', () => {
        const base = (/\[class\^="icon-"\]::before,[^{]*\{([^}]*)\}/).exec(css);
        expect(base).not.toBeNull();
        expect(base[1]).toMatch(/^ {4}flex-shrink: 0;$/m);
    });

    test('every icon-* class in compass css has a mask rule', () => {
        const compassClasses = [...new Set([...compassCss.matchAll(/\.icon-([a-z0-9-]+):before/g)].map((m) => m[1]))].sort();
        expect(compassClasses).toHaveLength(355);
        expect(compassClasses.filter((c) => !rules.has(c))).toEqual([]);
    });

    test('webkit and standard mask urls are identical per rule', () => {
        for (const [, m] of rules) {
            expect(m[2]).toBe(m[3]);
        }
    });

    test('every mask url is a data:image/svg+xml uri that decodes to an svg', () => {
        for (const [name, m] of rules) {
            const payload = (/^url\("data:image\/svg\+xml,(.*)"\)$/).exec(m[2]);
            expect(payload).not.toBeNull();
            expect(payload[1]).not.toMatch(/["#<>\n]/);
            const svg = decodeURIComponent(payload[1]);
            expect(svg.startsWith('<svg xmlns=\'http://www.w3.org/2000/svg\'')).toBe(true);
            expect(svg.endsWith('</svg>')).toBe(true);
            if (!svg.includes('<')) {
                throw new Error(name);
            }
        }
    });

    test('decoded samples carry the expected paint', () => {
        const decode = (n) => decodeURIComponent((/,(.*)"\)$/).exec(rules.get(n)[2])[1]);

        const lucide = decode('account-outline');
        expect(lucide).toContain('stroke-width=\'1.5\'');
        expect(lucide).toContain('fill=\'none\'');

        expect(decode('brand-facebook')).toContain('stroke-width=\'1.5\'');

        // The pigeon: same path data as src/pigeon.svg, filled.
        const pigeon = decode('mattermost');
        const pigeonSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/pigeon.svg'), 'utf8');
        const firstD = (/ d="([^"]+)"/).exec(pigeonSrc)[1];
        expect(pigeon).toContain(`d='${firstD}'`);
        expect(pigeon).toContain('viewBox=\'0 0 48 48\'');
        expect(pigeon).toContain('fill=\'black\'');
    });

    test('every stroke-painted mask uses stroke-width 1.5 and no other width', () => {
        const widths = new Set([...css.matchAll(/stroke-width='([^']+)'/g)].map((m) => m[1]));
        expect([...widths]).toEqual(['1.5']);
    });

    test('base rule paints with currentColor through a mask', () => {
        const root = postcss.parse(css);
        let base = null;
        root.walkRules((r) => {
            if (r.parent.type === 'root' && r.selector.includes('[class^="icon-"]::before')) {
                base = r;
            }
        });
        expect(base).not.toBeNull();
        const decl = (p) => base.nodes.find((n) => n.prop === p)?.value;
        expect(decl('background-color')).toBe('currentColor');
        expect(decl('mask-size')).toBe('contain');
        expect(decl('content')).toBe('\'\'');
    });

    test('forced-colors: active and print at-rules exist and target the icon selector', () => {
        const root = postcss.parse(css);
        const media = {};
        root.walkAtRules('media', (a) => {
            media[a.params] = a;
        });
        expect(Object.keys(media).sort()).toEqual(['(forced-colors: active)', 'print']);
        for (const a of Object.values(media)) {
            expect(a.first.selector).toContain('[class*=" icon-"]::before');
        }
    });

    test('parses with postcss without errors', () => {
        expect(() => postcss.parse(css, {from: 'icons.css'})).not.toThrow();
        let n = 0;
        postcss.parse(css).walkRules(() => {
            n++;
        });
        expect(n).toBe(355 + 3 + 48);
    });

    test('uses no compass font-family or icon-font content', () => {
        expect(css).not.toMatch(/font-family/i);
        expect(css).not.toMatch(/compass-icons/i);
        expect(css).not.toMatch(/content:\s*'\\e/);
        expect(css).not.toMatch(/@font-face/);
    });
});

describe('build_sp_icons edges: determinism and check mode', () => {
    test('two runs into a copied root give identical bytes, matching the committed output', () => {
        const root = copyRoot();
        expect(run(['--root', root]).code).toBe(0);
        const first = snapshot(root);
        expect(run(['--root', root]).code).toBe(0);
        const second = snapshot(root);
        expect(Object.keys(second).sort()).toEqual(Object.keys(first).sort());
        for (const k of Object.keys(first)) {
            expect(second[k].equals(first[k])).toBe(true);
        }
        const committed = snapshot(REPO_ROOT);
        for (const k of Object.keys(first)) {
            expect(committed[k] && committed[k].equals(first[k])).toBe(true);
        }
    });

    test('--check on a fresh copy exits 0 and writes nothing', () => {
        const root = copyRoot();
        const before = snapshot(root);
        const res = run(['--check', '--root', root]);
        expect(res.code).toBe(0);
        expect(res.out).toBe('');
        expect(snapshot(root)).toEqual(before);
    });

    test('--check after a map mutation exits 1, names the drift, writes nothing', () => {
        const root = copyRoot();
        const mapFile = path.join(root, 'map_a_l.json');
        const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
        map.bluetooth = 'tabler:gif';
        fs.writeFileSync(mapFile, JSON.stringify(map, null, 2) + '\n');
        const before = snapshot(root);
        const res = run(['--check', '--root', root]);
        expect(res.code).toBe(1);
        expect(res.stderr).toMatch(/out of date \(2 files, e\.g\. (icons\.css|components\/bluetooth\.js)\)/);
        expect(snapshot(root)).toEqual(before);
    });

    test('--check after deleting a generated file exits 1, names it, does not recreate it', () => {
        const root = copyRoot();
        fs.rmSync(path.join(root, 'components/webhook-outgoing.js'));
        const before = snapshot(root);
        const res = run(['--check', '--root', root]);
        expect(res.code).toBe(1);
        expect(res.stderr).toContain('components/webhook-outgoing.js');
        expect(fs.existsSync(path.join(root, 'components/webhook-outgoing.js'))).toBe(false);
        expect(snapshot(root)).toEqual(before);
    });

    test('--check flags a stale extra component and leaves it; a write run removes it', () => {
        const root = copyRoot();
        const stale = path.join(root, 'components/not-a-glyph.js');
        fs.writeFileSync(stale, 'export default 1;\n');
        const res = run(['--check', '--root', root]);
        expect(res.code).toBe(1);
        expect(res.stderr).toContain('components/not-a-glyph.js');
        expect(fs.existsSync(stale)).toBe(true);
        expect(run(['--root', root]).code).toBe(0);
        expect(fs.existsSync(stale)).toBe(false);
    });

    test('--check with icons.css edited by one byte exits 1', () => {
        const root = copyRoot();
        const file = path.join(root, 'icons.css');
        fs.appendFileSync(file, ' ');
        const res = run(['--check', '--root', root]);
        expect(res.code).toBe(1);
        expect(res.stderr).toContain('icons.css');
    });

    test('--check with the components dir missing exits 1 and does not create it', () => {
        const root = copyRoot();
        fs.rmSync(path.join(root, 'components'), {recursive: true});
        expect(run(['--check', '--root', root]).code).toBe(1);
        expect(fs.existsSync(path.join(root, 'components'))).toBe(false);
    });

    test('--check with CRLF line endings in a generated file counts as drift', () => {
        const root = copyRoot();
        const file = path.join(root, 'components/close.js');
        fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
        expect(run(['--check', '--root', root]).code).toBe(1);
    });

    test('a map entry pointing at a missing svg fails clearly and writes nothing', () => {
        const root = copyRoot();
        const mapFile = path.join(root, 'map_m_z.json');
        const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
        map['webhook-outgoing'] = 'lucide:no-such-icon';
        fs.writeFileSync(mapFile, JSON.stringify(map));
        const before = snapshot(root);
        const res = run(['--root', root]);
        expect(res.code).toBe(1);
        expect(res.stderr).toContain('webhook-outgoing: missing source');
        expect(res.stderr).toMatch(/src[\\/]lucide[\\/]no-such-icon\.svg/);
        expect(res.stderr).not.toMatch(/\n\s+at /); // no stack trace
        expect(snapshot(root)).toEqual(before);
    });

    test('a compass-kept glyph whose svg is deleted fails clearly', () => {
        const root = copyRoot();
        fs.rmSync(path.join(root, 'src/compass/element-of.svg'));
        const res = run(['--root', root]);
        expect(res.code).toBe(1);
        expect(res.stderr).toContain('element-of: missing source');
    });

    test('a missing pigeon fails clearly', () => {
        const root = copyRoot();
        fs.rmSync(path.join(root, 'src/pigeon.svg'));
        const res = run(['--check', '--root', root]);
        expect(res.code).toBe(1);
        expect(res.stderr).toContain('mattermost: missing source');
    });

    test('a glyph mapped in both maps fails', () => {
        const root = copyRoot();
        const mapFile = path.join(root, 'map_m_z.json');
        const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
        map.bluetooth = 'lucide:bluetooth';
        fs.writeFileSync(mapFile, JSON.stringify(map));
        const res = run(['--root', root]);
        expect(res.code).toBe(1);
        expect(res.stderr).toContain('glyph bluetooth is mapped twice');
    });

    test('a source file that is not an svg fails', () => {
        const root = copyRoot();
        fs.writeFileSync(path.join(root, 'src/compass/element-of.svg'), 'not svg');
        const res = run(['--root', root]);
        expect(res.code).toBe(1);
        expect(res.stderr).toContain('element-of: not an svg');
    });

    test('an svg with no shapes fails', () => {
        const root = copyRoot();
        fs.writeFileSync(path.join(root, 'src/compass/element-of.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"></svg>');
        const res = run(['--root', root]);
        expect(res.code).toBe(1);
        expect(res.stderr).toContain('element-of: svg has no shapes');
    });

    test('a root without maps fails with non-zero exit', () => {
        const res = run(['--root', tmpDir()]);
        expect(res.code).not.toBe(0);
    });

    test('--root without a value and unknown flags are rejected', () => {
        expect(run(['--root']).stderr).toContain('--root needs a value');
        expect(run(['--root']).code).toBe(1);
        const bad = run(['--chek']);
        expect(bad.code).toBe(1);
        expect(bad.stderr).toContain('unknown argument --chek');
    });
});

describe('build_sp_icons edges: repo-only reads', () => {
    const source = fs.readFileSync(SCRIPT, 'utf8');

    test('script source references no node_modules, tmpdir, AppData or scratchpad', () => {
        expect(source).not.toMatch(/node_modules/);
        expect(source).not.toMatch(/tmpdir|os\.tmp|TEMP|TMP/);
        expect(source).not.toMatch(/AppData|scratchpad/i);
        expect(source).not.toMatch(/require\(|import\(/);
        const head = source.slice(0, source.indexOf('\nconst '));
        expect([...head.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1])).toEqual(['node:fs', 'node:path', 'node:url']);
        expect(source).not.toMatch(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
    });

    test('every fs read during a --check run stays under --root', () => {
        const root = copyRoot();
        const work = tmpDir();
        const log = path.join(work, 'reads.log');
        const hook = path.join(work, 'hook.cjs');
        fs.writeFileSync(hook, `
const fs = require('fs');
const out = ${JSON.stringify(log)};
const seen = [];
for (const fn of ['readFileSync', 'existsSync', 'readdirSync', 'statSync', 'openSync']) {
    const orig = fs[fn];
    fs[fn] = function (p, ...rest) {
        if (typeof p === 'string' && p !== out) { seen.push(fn + ' ' + p); }
        return orig.call(this, p, ...rest);
    };
}
process.on('exit', () => fs.appendFileSync(out, seen.join('\\n')));
`);
        // eslint-disable-next-line no-process-env
        const env = {...process.env, NODE_PATH: '', HOME: work, USERPROFILE: work, APPDATA: work, LOCALAPPDATA: work, TEMP: work, TMP: work, HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9'};
        const res = run(['--check', '--root', root], {cwd: work, env, nodeArgs: ['--require', hook]});
        expect(res.code).toBe(0);
        const reads = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
        expect(reads.length).toBeGreaterThan(355);
        const resolvedRoot = path.resolve(root);
        const outside = reads.filter((r) => !path.resolve(r.slice(r.indexOf(' ') + 1)).startsWith(resolvedRoot));
        expect(outside).toEqual([]);
    });
});

describe('build_sp_icons edges: line endings and licensing', () => {
    test('generated files and sources contain no CRLF', () => {
        const all = snapshot(REPO_ROOT);
        const crlf = Object.entries(all).filter(([, buf]) => buf.includes('\r')).map(([k]) => k);
        expect(crlf).toEqual([]);
    });

    test('.gitattributes sets LF for src/sp_icons/**', () => {
        const attrs = fs.readFileSync(path.join(__dirname, '../../../.gitattributes'), 'utf8');
        expect(attrs).toMatch(/^webapp\/channels\/src\/sp_icons\/\*\* .*eol=lf/m);
    });

    test('NOTICE carries the Lucide ISC and Tabler MIT attributions', () => {
        const notice = fs.readFileSync(path.join(REPO_ROOT, 'NOTICE'), 'utf8');
        expect(notice).toMatch(/Lucide.*ISC License/);
        expect(notice).toMatch(/Permission to use, copy, modify, and\/or distribute this software/);
        expect(notice).toMatch(/Tabler Icons.*MIT License/);
        expect(notice).toMatch(/Copyright \(c\) 2020-present Pawe/);
        expect(notice).toMatch(/Permission is hereby granted, free of charge/);
    });

    test('nothing references huly or hcengineering (except the NOTICE disclaimer)', () => {
        const all = snapshot(REPO_ROOT);
        const hits = [];
        for (const [k, buf] of Object.entries(all)) {
            const text = buf.toString('utf8');
            if ((/hcengineering/i).test(text)) {
                hits.push(k + ': hcengineering');
            }
            const huly = text.split('\n').filter((l) => (/huly/i).test(l));
            if (huly.length && !(k === 'NOTICE' && huly.every((l) => l.trim() === 'No Huly icons are used.'))) {
                hits.push(k + ': ' + huly.join(' | '));
            }
        }
        const scriptText = fs.readFileSync(SCRIPT, 'utf8');
        if ((/huly|hcengineering/i).test(scriptText)) {
            hits.push('build_sp_icons.mjs');
        }
        expect(hits).toEqual([]);
    });
});

// 3b.7.12 (V6-1, ADR-070): "fill": "knockout" cuts the later shapes out of the first.
const STAR_URI = 'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\' fill=\'black\' stroke=\'black\' stroke-width=\'1.5\' stroke-linecap=\'round\' stroke-linejoin=\'round\'%3E%3Cpath d=\'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z\'/%3E%3C/svg%3E")';
describe('knockout icons', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'icons.css'), 'utf8');
    const uriOf = (n) => (new RegExp(`\\.icon-${n}::before \\{\\n    -webkit-mask-image: (url\\("[^\\n]*"\\));`)).exec(css)[1];
    const decode = (n) => decodeURIComponent((/,(.*)"\)$/).exec(uriOf(n))[1]);
    const KNOCKOUT = ['close-circle', 'check-circle', 'checkbox-marked', 'clock', 'message-check', 'shield-check'];

    test.each(KNOCKOUT)('%s: filled base, later shapes cut out through a mask', (n) => {
        const svg = decode(n);
        expect(svg).toContain('<mask id=\'ko\'');
        expect(svg).toContain('<rect x=\'0\' y=\'0\' width=\'24\' height=\'24\' fill=\'white\'/>');
        const mask = (/<mask[^>]*>(.*)<\/mask>/).exec(svg)[1];
        expect(mask).toContain('<g fill=\'none\' stroke=\'black\'');
        const base = (/<\/defs>(.*)<\/svg>/).exec(svg)[1];
        expect(base).toContain('<g mask=\'url(#ko)\' fill=\'black\' stroke=\'black\'');
        expect(base.match(/<(circle|path|rect)\b/g)).toHaveLength(1);
    });

    test('a non-knockout fill:true icon (star) is unchanged', () => {
        expect(uriOf('star')).toBe(STAR_URI);
    });
});
