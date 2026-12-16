// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for 3b.7.12 (ADR-070): "fill": "knockout" icons. The first shape is filled and every later
// shape is cut out through a mask; the css data URI uses <mask id='ko'>, the React components use a
// per-instance id from React.useId(). Every other icon is unchanged from HEAD.
// Runs in jsdom (DOMParser and React rendering); the generator itself runs as a child process.

const {execFileSync, spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {render, cleanup} = require('@testing-library/react');
const React = require('react');

const SCRIPT = path.join(__dirname, 'build_sp_icons.mjs');
const CHANNELS = path.join(__dirname, '..');
const REPO_ROOT = path.join(CHANNELS, 'src', 'sp_icons');
const ICONS_CSS = path.join(REPO_ROOT, 'icons.css');

const KNOCKOUT = ['check-circle', 'checkbox-marked', 'clock', 'close-circle', 'message-check', 'shield-check'];
const SVG_NS = 'http://www.w3.org/2000/svg';

const css = fs.readFileSync(ICONS_CSS, 'utf8');
const BASE = '81d1982dd410ca54f9e12bb6541da3d543be7c22';

// Shallow CI clone lacks the baseline commit; the tests that read it run locally.
const hasBaseline = (() => {
    try {
        execFileSync('git', ['cat-file', '-e', BASE + '^{commit}'], {cwd: CHANNELS, stdio: 'ignore'});
        return true;
    } catch {
        return false;
    }
})();
const testIfBase = hasBaseline ? test : () => {};
const describeIfBase = hasBaseline ? describe : () => {};
const git = (...args) => execFileSync('git', args, {cwd: CHANNELS, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});
const headFile = (rel) => git('show', `${BASE}:webapp/channels/${rel}`);

const readMaps = (read) => Object.assign({}, ...['map_a_l.json', 'map_m_z.json'].map((f) => JSON.parse(read(f))));
const maps = readMaps((f) => fs.readFileSync(path.join(REPO_ROOT, f), 'utf8'));
const headMaps = hasBaseline ? readMaps((f) => headFile(`src/sp_icons/${f}`)) : {};

// selector -> rule body, for the `.icon-x::before {...}` / `.fa.fa-x::before {...}` rules.
function ruleMap(text) {
    const out = new Map();
    for (const m of text.matchAll(/^(\.[^\n{]+?) \{\n([\s\S]*?)\n\}$/gm)) {
        out.set(m[1], m[2]);
    }
    return out;
}

function dataUriSvg(name) {
    const body = ruleMap(css).get(`.icon-${name}::before`);
    const m = (/ mask-image: url\("data:image\/svg\+xml,([^"]*)"\);/).exec(body);
    return decodeURIComponent(m[1]);
}

function parseXml(text) {
    return new DOMParser().parseFromString(text, 'image/svg+xml');
}

const shapes = (parent) => Array.from(parent.children);
const attrsOf = (el) => Object.fromEntries(Array.from(el.attributes).map((a) => [a.name, a.value]));

// The source shapes the generator reads (it drops Tabler's invisible bounding path).
function sourceShapes(name) {
    const [, kind, file] = (/^(lucide|tabler):(.+)$/).exec(maps[name].src);
    const doc = parseXml(fs.readFileSync(path.join(REPO_ROOT, 'src', kind, `${file}.svg`), 'utf8'));
    return shapes(doc.documentElement).filter((el) => !(el.getAttribute('stroke') === 'none' && el.getAttribute('fill') === 'none'));
}

function run(args) {
    const res = spawnSync(process.execPath, [SCRIPT, ...args], {encoding: 'utf8', cwd: CHANNELS});
    return {code: res.status, out: res.stdout + res.stderr};
}

const tmpDirs = [];
function copyRoot() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-icons-knockout-'));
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

// Adds a lucide-kind source svg and a knockout map entry to a temp copy of the sp_icons root.
function addKnockoutGlyph(root, name, inner, viewBox = '0 0 24 24') {
    fs.writeFileSync(path.join(root, 'src', 'lucide', `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">\n${inner}\n</svg>\n`);
    const mapFile = path.join(root, 'map_m_z.json');
    const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
    map[name] = {src: `lucide:${name}`, fill: 'knockout'};
    fs.writeFileSync(mapFile, JSON.stringify(map, null, 2) + '\n');
}

describe('3b.7.12 AC: the six icons are knockout in the map', () => {
    test('exactly the six listed icons use "fill": "knockout"', () => {
        const ko = Object.entries(maps).filter(([, v]) => typeof v === 'object' && v.fill === 'knockout').map(([k]) => k).sort();
        expect(ko).toEqual([...KNOCKOUT].sort());
    });

    testIfBase('each of the six was a "fill": true entry at HEAD with the same source', () => {
        for (const name of KNOCKOUT) {
            expect(headMaps[name]).toEqual({src: maps[name].src, fill: true});
        }
    });

    testIfBase('no other map entry changed from HEAD', () => {
        const strip = (m) => Object.fromEntries(Object.entries(m).filter(([k]) => !KNOCKOUT.includes(k)));
        expect(strip(maps)).toEqual(strip(headMaps));
    });
});

describe('3b.7.12 AC + edge 2/5: knockout data URIs', () => {
    for (const name of KNOCKOUT) {
        describe(name, () => {
            const doc = parseXml(dataUriSvg(name));
            const svg = doc.documentElement;

            test('parses as XML with no parsererror', () => {
                expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
                expect(svg.localName).toBe('svg');
                expect(svg.namespaceURI).toBe(SVG_NS);
            });

            test('-webkit-mask-image and mask-image carry the same URI', () => {
                const body = ruleMap(css).get(`.icon-${name}::before`);
                const uris = Array.from(body.matchAll(/url\("data:[^"]*"\)/g)).map((m) => m[0]);
                expect(uris).toHaveLength(2);
                expect(uris[0]).toBe(uris[1]);
            });

            test('every url(#id) points to a mask in the same SVG', () => {
                const refs = Array.from(svg.querySelectorAll('[mask]')).map((el) => el.getAttribute('mask'));
                expect(refs.length).toBeGreaterThan(0);
                for (const ref of refs) {
                    const id = (/^url\(#([^)]+)\)$/).exec(ref)?.[1];
                    expect(id).toBe('ko');
                    const target = Array.from(svg.getElementsByTagName('mask')).filter((m) => m.getAttribute('id') === id);
                    expect(target).toHaveLength(1);
                }
            });

            test('the first source shape is the only filled shape; the later ones are stroked black in the mask', () => {
                const src = sourceShapes(name);
                expect(src.length).toBeGreaterThanOrEqual(2);

                const g = svg.querySelector('g[mask]');
                expect(g.getAttribute('fill')).toBe('black');
                const base = shapes(g);
                expect(base).toHaveLength(1);
                expect(base[0].localName).toBe(src[0].localName);
                expect(attrsOf(base[0])).toEqual(attrsOf(src[0]));

                const mask = svg.querySelector('mask');
                const [rect, cutGroup, ...extra] = shapes(mask);
                expect(extra).toEqual([]);
                expect(rect.localName).toBe('rect');
                expect(rect.getAttribute('fill')).toBe('white');
                expect(cutGroup.localName).toBe('g');
                expect(cutGroup.getAttribute('fill')).toBe('none');
                expect(cutGroup.getAttribute('stroke')).toBe('black');
                const cuts = shapes(cutGroup);
                expect(cuts.map((c) => c.localName)).toEqual(src.slice(1).map((c) => c.localName));
                expect(cuts.map(attrsOf)).toEqual(src.slice(1).map(attrsOf));
            });

            test('the mask and its white rect cover the full viewBox', () => {
                const [minX, minY, w, h] = svg.getAttribute('viewBox').split(/\s+/).map(Number);
                const mask = svg.querySelector('mask');
                const rect = mask.querySelector('rect');
                for (const el of [mask, rect]) {
                    expect(Number(el.getAttribute('x'))).toBeLessThanOrEqual(minX);
                    expect(Number(el.getAttribute('y'))).toBeLessThanOrEqual(minY);
                    expect(Number(el.getAttribute('x')) + Number(el.getAttribute('width'))).toBeGreaterThanOrEqual(minX + w);
                    expect(Number(el.getAttribute('y')) + Number(el.getAttribute('height'))).toBeGreaterThanOrEqual(minY + h);
                }
                expect(mask.getAttribute('maskUnits')).toBe('userSpaceOnUse');
            });
        });
    }
});

describeIfBase('3b.7.12 AC + edge 4: every other icon is byte-identical to HEAD', () => {
    const headCss = hasBaseline ? headFile('src/sp_icons/icons.css') : '';
    const now = ruleMap(css);
    const before = ruleMap(headCss);

    test('the same set of icon rules exists before and after', () => {
        expect([...now.keys()].sort()).toEqual([...before.keys()].sort());
    });

    test('every non-knockout rule equals its HEAD rule', () => {
        const changed = [...now.keys()].filter((sel) => now.get(sel) !== before.get(sel));
        expect(changed.sort()).toEqual(KNOCKOUT.map((n) => `.icon-${n}::before`).sort());
    });

    test('everything before the first icon rule (header + base rule) is unchanged', () => {
        const head = (t) => t.slice(0, t.indexOf('\n.icon-'));
        expect(head(css)).toBe(head(headCss));
    });

    test('the only changed or new files under src/sp_icons are the six components, icons.css and the two maps', () => {
        const changed = git('diff', '--name-only', BASE, '--', 'src/sp_icons').
            split('\n').filter(Boolean).map((l) => l.trim().replace(/^.*src\/sp_icons\//, '')).
            filter((f) => !(/\.test\.[jt]sx?$/).test(f)); // test files from other sub-tasks are not generator output
        expect(changed.sort()).toEqual([
            ...KNOCKOUT.map((n) => `components/${n}.js`),
            'icons.css',
            'map_a_l.json',
            'map_m_z.json',
        ].sort());
    });
});

describe('3b.7.12 AC: --check passes', () => {
    test('--check against the committed sp_icons exits 0', () => {
        const res = run(['--check']);
        expect({code: res.code, out: res.code === 0 ? '' : res.out}).toEqual({code: 0, out: ''});
    });
});

describe('3b.7.12 edge 1: knockout shape-count boundary in the generator', () => {
    test('1 shape: generator throws IconError (exit 1, named message) and writes nothing', () => {
        const root = copyRoot();
        addKnockoutGlyph(root, 'zz-one', '<circle cx="12" cy="12" r="10"/>');
        const cssBefore = fs.readFileSync(path.join(root, 'icons.css'), 'utf8');

        const res = run(['--root', root]);
        expect(res.code).toBe(1);
        expect(res.out).toContain('build_sp_icons: zz-one: knockout needs more than one shape');
        expect(res.out).not.toMatch(/\n\s+at /); // an IconError, not an uncaught stack trace
        expect(fs.existsSync(path.join(root, 'components', 'zz-one.js'))).toBe(false);
        expect(fs.readFileSync(path.join(root, 'icons.css'), 'utf8')).toBe(cssBefore);
    });

    test('1 shape plus Tabler\'s invisible bounding path still counts as 1 shape and throws', () => {
        const root = copyRoot();
        addKnockoutGlyph(root, 'zz-bound', '<path stroke="none" d="M0 0h24v24H0z" fill="none"/>\n<circle cx="12" cy="12" r="10"/>');

        const res = run(['--root', root]);
        expect(res.code).toBe(1);
        expect(res.out).toContain('zz-bound: knockout needs more than one shape');
    });

    test('1 shape under --check also reports the IconError, not a drift message', () => {
        const root = copyRoot();
        addKnockoutGlyph(root, 'zz-one', '<circle cx="12" cy="12" r="10"/>');

        const res = run(['--check', '--root', root]);
        expect(res.code).toBe(1);
        expect(res.out).toContain('knockout needs more than one shape');
        expect(res.out).not.toContain('out of date');
    });

    test('0 shapes: rejected before the knockout step', () => {
        const root = copyRoot();
        addKnockoutGlyph(root, 'zz-none', '<!-- nothing -->');

        const res = run(['--root', root]);
        expect(res.code).toBe(1);
        expect(res.out).toContain('zz-none: svg has no shapes');
    });

    test('2 shapes (lower bound that passes): generates a masked rule and a useId component; --check is then clean', () => {
        const root = copyRoot();
        addKnockoutGlyph(root, 'zz-two', '<circle cx="12" cy="12" r="10"/>\n<path d="m8 12 3 3 5-6"/>');

        expect(run(['--root', root]).code).toBe(0);

        const rule = ruleMap(fs.readFileSync(path.join(root, 'icons.css'), 'utf8')).get('.icon-zz-two::before');
        const uri = decodeURIComponent((/ mask-image: url\("data:image\/svg\+xml,([^"]*)"\);/).exec(rule)[1]);
        const doc = parseXml(uri);
        expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
        expect(shapes(doc.documentElement.querySelector('g[mask]')).map((e) => e.localName)).toEqual(['circle']);
        expect(shapes(doc.documentElement.querySelector('mask g')).map((e) => e.localName)).toEqual(['path']);

        const component = fs.readFileSync(path.join(root, 'components', 'zz-two.js'), 'utf8');
        expect(component).toContain("React.useId().replace(/:/g, '')");
        expect(component).toContain("mask: 'url(#' + id + ')'");

        expect(run(['--check', '--root', root]).code).toBe(0);
    });

    // FINDING (latent): knockoutParts/maskSvg and renderKnockoutComponent place the mask and its rect at
    // x=0 y=0 with the viewBox width/height (scripts/build_sp_icons.mjs:123,131 and :87-88). A source
    // whose viewBox has a non-zero origin (e.g. "-2 -2 28 28") would have its left/top strip masked out.
    // All six current sources are "0 0 24 24", so nothing ships broken today.
    test.todo('a knockout source with a non-zero viewBox origin gets a mask rect covering the whole viewBox');
});

describe('3b.7.12 AC + edge 3: React components use a per-instance mask id', () => {
    afterEach(cleanup);

    const components = Object.fromEntries(KNOCKOUT.map((n) => [n, require(`../src/sp_icons/components/${n}.js`).default]));

    test('each component source uses React.useId() with colons stripped', () => {
        for (const n of KNOCKOUT) {
            const text = fs.readFileSync(path.join(REPO_ROOT, 'components', `${n}.js`), 'utf8');
            expect(text).toContain("const id = 'sp-ko-' + React.useId().replace(/:/g, '');");
        }
    });

    function checkSvg(svgEl) {
        const masks = svgEl.querySelectorAll('mask');
        expect(masks).toHaveLength(1);
        const id = masks[0].getAttribute('id');
        expect(id).not.toContain(':');
        expect(id).toMatch(/^sp-ko-[A-Za-z0-9_-]+$/); // valid inside url(#...) without escaping
        const g = svgEl.querySelector('g[mask]');
        expect(g.getAttribute('mask')).toBe(`url(#${id})`);
        return id;
    }

    for (const n of KNOCKOUT) {
        test(`${n}: two instances in one tree get different ids, each <g mask> points to its own mask`, () => {
            const C = components[n];
            const {container} = render(React.createElement(React.Fragment, null, React.createElement(C), React.createElement(C)));
            const svgs = container.querySelectorAll('svg');
            expect(svgs).toHaveLength(2);
            const ids = Array.from(svgs).map(checkSvg);
            expect(new Set(ids).size).toBe(2);

            // Each id resolves to exactly one element in the whole document.
            for (const id of ids) {
                expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
            }
        });

        test(`${n}: instances in two separate roots in one document still get different ids`, () => {
            const C = components[n];
            const a = render(React.createElement(C));
            const b = render(React.createElement(C));
            const ids = [a.container, b.container].map((c) => checkSvg(c.querySelector('svg')));
            expect(ids[0]).not.toBe(ids[1]);
        });

        test(`${n}: mask rect covers the viewBox; base shape takes color; the cut group is black`, () => {
            const C = components[n];
            const {container} = render(React.createElement(C, {color: 'red', size: 32}));
            const svgEl = container.querySelector('svg');
            expect(svgEl.getAttribute('width')).toBe('32');
            const [minX, minY, w, h] = svgEl.getAttribute('viewBox').split(/\s+/).map(Number);
            const rect = svgEl.querySelector('mask > rect');
            expect(Number(rect.getAttribute('x'))).toBeLessThanOrEqual(minX);
            expect(Number(rect.getAttribute('y'))).toBeLessThanOrEqual(minY);
            expect(Number(rect.getAttribute('width'))).toBeGreaterThanOrEqual(w);
            expect(Number(rect.getAttribute('height'))).toBeGreaterThanOrEqual(h);
            expect(rect.getAttribute('fill')).toBe('white');

            const g = svgEl.querySelector('g[mask]');
            expect(g.getAttribute('fill')).toBe('red');
            expect(g.children).toHaveLength(1);
            expect(svgEl.querySelector('mask > g').getAttribute('stroke')).toBe('black');
        });

        test(`${n}: with no props the base shape follows currentColor`, () => {
            const C = components[n];
            const {container} = render(React.createElement(C));
            expect(container.querySelector('g[mask]').getAttribute('fill')).toBe('currentColor');
            expect(container.querySelector('svg').getAttribute('width')).toBe('1em');
        });
    }
});
