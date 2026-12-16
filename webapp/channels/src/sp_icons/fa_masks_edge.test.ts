// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for Font Awesome glyphs as Sticky Pigeon mask icons (3b.3.8a, ADR-046):
// live coverage of fa-<name> classes, the cascade against the real FA 4.7 CSS,
// jsdom rendering, the mask data, forced-colors/print, compass collisions and licence.

import {spawnSync} from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import postcss from 'postcss';
import type {Rule} from 'postcss';
import selectorParser from 'postcss-selector-parser';

const SP_ROOT = __dirname;
const CHANNELS = path.join(SP_ROOT, '..', '..');
const SRC = path.join(CHANNELS, 'src');
const SP_CSS = path.join(SP_ROOT, 'icons.css');
const FA_CSS = path.join(CHANNELS, '..', 'node_modules', 'font-awesome', 'css', 'font-awesome.css');
const SCRIPT = path.join(CHANNELS, 'scripts', 'build_sp_icons.mjs');
const ERRORS_TSX = path.join(SRC, 'components', 'admin_console', 'team_channel_settings', 'errors.tsx');

// Not glyphs: FA modifiers and the app's own wrapper class.
const MODIFIERS = new Set(['spin', 'pulse', '2x', '1x', 'fw', 'wrapper', 'lg', '3x', '4x', '5x', 'li', 'ul', 'border', 'inverse', 'stack', 'stack-1x', 'stack-2x', 'pull-left', 'pull-right', 'rotate-90', 'rotate-180', 'rotate-270', 'flip-horizontal', 'flip-vertical']);

type Specificity = [number, number, number];
const LEGACY_PSEUDO_ELEMENTS = new Set([':before', ':after', ':first-line', ':first-letter']);

function specificity(selector: string): Specificity {
    const spec: Specificity = [0, 0, 0];
    selectorParser((root) => {
        root.walk((node) => {
            if (node.type === 'id') {
                spec[0]++;
            } else if (node.type === 'class' || node.type === 'attribute') {
                spec[1]++;
            } else if (node.type === 'tag') {
                spec[2]++;
            } else if (node.type === 'pseudo') {
                if (node.value.startsWith('::') || LEGACY_PSEUDO_ELEMENTS.has(node.value)) {
                    spec[2]++;
                } else {
                    spec[1]++;
                }
            }
        });
    }).processSync(selector);
    return spec;
}

function compare(a: Specificity, b: Specificity) {
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i] - b[i];
        }
    }
    return 0;
}

const readJson = (file: string): Record<string, unknown> => JSON.parse(fs.readFileSync(file, 'utf8'));
const mapEntries = (file: string) => Object.entries(readJson(path.join(SP_ROOT, file))).filter(([k]) => k !== '_comment');

const FA_MAP = Object.fromEntries(mapEntries('map_fa.json')) as Record<string, string>;
const FA_NAMES = Object.keys(FA_MAP).sort();
const COMPASS_MAP = Object.fromEntries([...mapEntries('map_a_l.json'), ...mapEntries('map_m_z.json')]) as Record<string, string | {src: string; fill?: boolean}>;

const FA_GLYPH = /^\.fa\.fa-([a-z0-9-]+)::before$/;
const COMPASS_GLYPH = /^\.icon-([a-z0-9-]+)::before$/;

function glyphRules(css: string) {
    const root = postcss.parse(css);
    const fa = new Map<string, Rule>();
    const compass = new Map<string, Rule>();
    root.walkRules((rule) => {
        if (rule.parent?.type !== 'root' || rule.selectors.length !== 1) {
            return;
        }
        const f = FA_GLYPH.exec(rule.selector);
        const c = COMPASS_GLYPH.exec(rule.selector);
        if (f) {
            fa.set(f[1], rule);
        } else if (c) {
            compass.set(c[1], rule);
        }
    });
    return {root, fa, compass};
}

const decl = (rule: Rule, prop: string) => {
    let value: string | undefined;
    rule.walkDecls(prop, (d) => {
        value = d.value;
    });
    return value;
};

const SP_TEXT = fs.readFileSync(SP_CSS, 'utf8');
const ours = glyphRules(SP_TEXT);

function maskSvg(rule: Rule) {
    const uri = decl(rule, 'mask-image') ?? '';
    const m = (/^url\("data:image\/svg\+xml,(.*)"\)$/).exec(uri);
    if (!m) {
        throw new Error(`not an svg data uri: ${uri.slice(0, 60)}`);
    }
    return decodeURIComponent(m[1]);
}

// ---------------------------------------------------------------------------
// 1. Coverage, live scan
// ---------------------------------------------------------------------------

function scanSources() {
    const literal = new Map<string, string[]>();
    const templates: Array<{file: string; line: number; text: string}> = [];
    const walk = (dir: string) => {
        for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) {
                if (e.name !== 'sp_icons' && e.name !== 'node_modules') {
                    walk(p);
                }
                continue;
            }
            if (!(/\.(tsx|ts|js|scss|html)$/).test(e.name) || (/\.test\./).test(e.name)) {
                continue;
            }
            const lines = fs.readFileSync(p, 'utf8').split('\n');
            lines.forEach((text, i) => {
                for (const m of text.matchAll(/(?<![A-Za-z0-9_$-])fa-([a-z0-9][a-z0-9-]*)(\$\{)?/g)) {
                    if (m[2]) {
                        templates.push({file: p, line: i + 1, text});
                    } else if (!m[1].endsWith('-')) {
                        literal.set(m[1], [...(literal.get(m[1]) ?? []), path.relative(SRC, p)]);
                    }
                }
            });
        }
    };
    walk(SRC);
    return {literal, templates};
}

// `fa-<prefix>${cond ? 'a' : 'b'}` -> [prefix+a, prefix+b]; null when the shape is unknown.
function resolveTemplate(text: string): string[] | null {
    const m = (/fa-([a-z0-9-]*)\$\{[^}?]*\?\s*'([a-z0-9-]+)'\s*:\s*'([a-z0-9-]+)'\s*\}/).exec(text);
    return m ? [m[1] + m[2], m[1] + m[3]] : null;
}

describe('fa masks: coverage of fa-<name> classes used in src (AC 1)', () => {
    const {literal, templates} = scanSources();

    test('the scan finds the known call sites (scanner sanity)', () => {
        expect(literal.has('spinner')).toBe(true);
        expect(literal.has('spin')).toBe(true);
        expect(literal.size).toBeGreaterThan(30);
    });

    test('errors.tsx:40 template resolves to exclamation-circle and exclamation-triangle, both mapped', () => {
        const line40 = fs.readFileSync(ERRORS_TSX, 'utf8').split('\n')[39];
        const names = resolveTemplate(line40);
        expect(names).not.toBeNull();
        expect(names!.sort()).toEqual(['exclamation-circle', 'exclamation-triangle']);
        for (const n of names!) {
            expect(FA_MAP[n]).toBeDefined();
            expect(ours.fa.has(n)).toBe(true);
        }
    });

    test('every fa- template in src is resolvable (no unknown dynamic glyph source)', () => {
        const unresolved = templates.filter((t) => !resolveTemplate(t.text)).map((t) => `${path.relative(SRC, t.file)}:${t.line}`);
        expect(unresolved).toEqual([]);
    });

    test('every used non-modifier fa-<name> has a .fa.fa-<name>::before mask rule in icons.css', () => {
        const used = new Set([...literal.keys()].filter((n) => !MODIFIERS.has(n)));
        for (const t of templates) {
            for (const n of resolveTemplate(t.text) ?? []) {
                used.add(n);
            }
        }
        const missing = [...used].filter((n) => !ours.fa.has(n)).sort().map((n) => `${n} (${literal.get(n)?.[0] ?? 'template'})`);
        expect(missing).toEqual([]);
    });

    test('no modifier or fa-wrapper gets a glyph rule', () => {
        expect(FA_NAMES.filter((n) => MODIFIERS.has(n))).toEqual([]);
        expect([...ours.fa.keys()].filter((n) => MODIFIERS.has(n))).toEqual([]);
    });

    test('icons.css FA rules match map_fa.json exactly', () => {
        expect([...ours.fa.keys()].sort()).toEqual(FA_NAMES);
    });

    // Finding, not a failure: these appear only in *.test.* fixtures (plugin icons, analytics mocks), not in app code.
    // Pinned so a new unused entry, or a newly used one, is noticed.
    test('map_fa.json names never used in src (finding)', () => {
        const used = new Set(literal.keys());
        for (const t of templates) {
            for (const n of resolveTemplate(t.text) ?? []) {
                used.add(n);
            }
        }
        const unused = FA_NAMES.filter((n) => !used.has(n));
        expect(unused).toEqual(['anchor', 'book', 'cloud', 'list-alt', 'phone']);
    });
});

// ---------------------------------------------------------------------------
// 2. Cascade against the real FA CSS
// ---------------------------------------------------------------------------

describe('fa masks: cascade against font-awesome 4.7 (AC 3, 4, 5)', () => {
    const faRoot = postcss.parse(fs.readFileSync(FA_CSS, 'utf8'));
    const faContent = new Map<string, string>();
    faRoot.walkRules((rule) => {
        if (rule.parent?.type !== 'root') {
            return;
        }
        for (const s of rule.selectors) {
            const m = (/^\.fa-([a-z0-9-]+):before$/).exec(s);
            const content = decl(rule, 'content');
            if (m && content) {
                faContent.set(m[1], s);
            }
        }
    });

    test('styles.scss imports the plain FA 4.7 css (the file compared here)', () => {
        const styles = fs.readFileSync(path.join(SRC, 'sass', 'styles.scss'), 'utf8');
        expect(styles).toContain("@import '~font-awesome/css/font-awesome.css';");
        expect(readJson(path.join(CHANNELS, '..', 'node_modules', 'font-awesome', 'package.json')).version).toBe('4.7.0');
    });

    test.each(['android', 'spinner', 'angle-down', 'caret-down'])('%s: FA sets content at (0,1,1); ours blanks it at (0,2,1)', (name) => {
        const faSel = faContent.get(name);
        expect(faSel).toBe(`.fa-${name}:before`);
        expect(specificity(faSel!)).toEqual([0, 1, 1]);

        const sel = `.fa.fa-${name}::before`;
        expect(specificity(sel)).toEqual([0, 2, 1]);
        expect(compare(specificity(sel), specificity(faSel!))).toBeGreaterThan(0);

        const base = ours.root.nodes.find((n): n is Rule => n.type === 'rule' && n.selectors.includes(sel))!;
        expect(base).toBeDefined();
        expect(decl(base, 'content')).toBe("''");
        expect(ours.fa.get(name)).toBeDefined();
    });

    test('every mapped FA name is a real FA 4.7 glyph (rule targets something FA paints)', () => {
        expect(FA_NAMES.filter((n) => !faContent.has(n))).toEqual([]);
    });

    test('entry.tsx imports styles.scss before icons.css', () => {
        const entry = fs.readFileSync(path.join(SRC, 'entry.tsx'), 'utf8');
        const styles = entry.indexOf("import './sass/styles.scss';");
        const icons = entry.indexOf("import './sp_icons/icons.css';");
        expect(styles).toBeGreaterThanOrEqual(0);
        expect(icons).toBeGreaterThan(styles);
    });

    test('no !important on any rule carrying an FA selector', () => {
        const important: string[] = [];
        ours.root.walkRules((rule) => {
            if (rule.selectors.some((s) => s.startsWith('.fa'))) {
                rule.walkDecls((d) => {
                    if (d.important || d.value.includes('!important')) {
                        important.push(`${rule.selectors[0]} ${d.prop}`);
                    }
                });
            }
        });
        expect(important).toEqual([]);
    });

    test('no icons.css selector touches an FA modifier class', () => {
        const touches: string[] = [];
        ours.root.walkRules((rule) => {
            for (const s of rule.selectors) {
                for (const m of s.matchAll(/\.fa-([a-z0-9-]+)/g)) {
                    if (MODIFIERS.has(m[1])) {
                        touches.push(s);
                    }
                }
            }
        });
        expect(touches).toEqual([]);
    });

    test('icons.css never sets animation/transform/font-size (FA modifiers keep owning them)', () => {
        const props: string[] = [];
        ours.root.walkDecls((d) => {
            if ((/^(-webkit-)?(animation|transform)|^font-size$/).test(d.prop)) {
                props.push(d.prop);
            }
        });
        expect(props).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// 3. Real DOM (jsdom)
// ---------------------------------------------------------------------------

describe('fa masks: rendered in jsdom with FA css then icons.css (AC 3, 4, 6)', () => {
    beforeAll(() => {
        for (const file of [FA_CSS, SP_CSS]) {
            const style = document.createElement('style');
            style.textContent = fs.readFileSync(file, 'utf8');
            document.head.appendChild(style);
        }
        document.body.innerHTML = '<i id="spin" class="fa fa-spinner fa-spin"></i><i id="down" class="fa fa-angle-down fa-fw"></i><i id="apple" class="fa fa-apple"></i>';
    });

    afterAll(() => {
        document.head.innerHTML = '';
        document.body.innerHTML = '';
    });

    type Hit = {sheet: number; index: number; selector: string; rule: CSSStyleRule};

    // Top-level style rules whose ::before (or :before) selector matches el, in cascade order.
    function beforeRulesFor(el: Element, prop: string): Hit[] {
        const hits: Hit[] = [];
        Array.from(document.styleSheets).forEach((sheet, s) => {
            Array.from(sheet.cssRules).forEach((r, i) => {
                const rule = r as CSSStyleRule;
                if (!rule.selectorText || !rule.style.getPropertyValue(prop)) {
                    return;
                }
                for (const selector of rule.selectorText.split(',').map((x) => x.trim())) {
                    const host = selector.replace(/::?before$/, '');
                    if (host !== selector && el.matches(host)) {
                        hits.push({sheet: s, index: i, selector, rule});
                    }
                }
            });
        });
        return hits;
    }

    function winner(hits: Hit[]) {
        return [...hits].sort((a, b) => compare(specificity(a.selector), specificity(b.selector)) || a.sheet - b.sheet || a.index - b.index).pop();
    }

    test('jsdom does not compute ::before styles, so the cascade is resolved from the parsed rules (fallback)', () => {
        const el = document.getElementById('apple')!;
        const before = getComputedStyle(el, '::before');

        // If jsdom ever computes pseudo-elements, this documents it; the fallback below stays valid either way.
        expect(before.getPropertyValue('mask-image')).toBe('');
    });

    test.each([['spin', 'spinner'], ['down', 'angle-down'], ['apple', 'apple']])('#%s: winning ::before content is blank and comes from .fa.fa-%s', (id, name) => {
        const el = document.getElementById(id)!;
        const content = beforeRulesFor(el, 'content');
        expect(content.some((h) => h.selector === `.fa-${name}:before`)).toBe(true);
        const win = winner(content)!;
        expect(win.selector).toBe(`.fa.fa-${name}::before`);
        expect(win.rule.style.getPropertyValue('content')).toBe("''");
    });

    test.each([['spin', 'spinner'], ['down', 'angle-down'], ['apple', 'apple']])('#%s: a mask-image rule applies to ::before', (id, name) => {
        const el = document.getElementById(id)!;
        const masks = [...beforeRulesFor(el, 'mask-image'), ...beforeRulesFor(el, '-webkit-mask-image')];
        expect(masks.map((h) => h.selector)).toContain(`.fa.fa-${name}::before`);
        expect(winner(beforeRulesFor(el, 'mask-image'))!.rule.style.getPropertyValue('mask-image')).toMatch(/^url\("data:image\/svg\+xml,/);
    });

    test('FA .fa-spin animation rule still matches the spinner element, and nothing in icons.css overrides it', () => {
        const el = document.getElementById('spin')!;
        const animated = Array.from(document.styleSheets).flatMap((sheet, s) => Array.from(sheet.cssRules).
            filter((r) => (r as CSSStyleRule).selectorText && (r as CSSStyleRule).style.getPropertyValue('animation') && el.matches((r as CSSStyleRule).selectorText)).
            map((r) => ({s, sel: (r as CSSStyleRule).selectorText})));
        expect(animated).toEqual([{s: 0, sel: '.fa-spin'}]);
    });

    test('.fa-fw still matches the angle-down element', () => {
        expect(document.getElementById('down')!.matches('.fa-fw')).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// 4. Mask data
// ---------------------------------------------------------------------------

describe('fa masks: mask data (AC 3)', () => {
    test('each FA rule: identical -webkit-mask-image and mask-image, valid svg, viewBox 0 0 24 24, stroke-width 1.5', () => {
        const bad: string[] = [];
        for (const name of FA_NAMES) {
            const rule = ours.fa.get(name)!;
            if (decl(rule, '-webkit-mask-image') !== decl(rule, 'mask-image')) {
                bad.push(`${name}: prefixed/unprefixed differ`);
            }
            const svg = maskSvg(rule);
            const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
            const root = doc.documentElement;
            if (root.nodeName !== 'svg' || doc.getElementsByTagName('parsererror').length) {
                bad.push(`${name}: not valid svg`);
                continue;
            }
            if (root.getAttribute('viewBox') !== '0 0 24 24') {
                bad.push(`${name}: viewBox ${root.getAttribute('viewBox')}`);
            }

            // Lucide and Tabler are both outline sources; the generator strokes both at 1.5 (as for compass tabler entries).
            if (root.getAttribute('stroke-width') !== '1.5' || root.getAttribute('stroke') !== 'black' || root.getAttribute('fill') !== 'none') {
                bad.push(`${name}: paint ${root.getAttribute('stroke')}/${root.getAttribute('stroke-width')}/${root.getAttribute('fill')}`);
            }
            if (!root.children.length) {
                bad.push(`${name}: no shapes`);
            }
        }
        expect(bad).toEqual([]);
    });

    test('Tabler brand FA masks drop the invisible bounding path, like the compass tabler masks', () => {
        for (const name of ['android', 'linux', 'windows']) {
            expect(maskSvg(ours.fa.get(name)!)).not.toContain('M0 0h24v24H0z');
        }
        expect(maskSvg(ours.compass.get('brand-x')!)).not.toContain('M0 0h24v24H0z');
        expect(maskSvg(ours.compass.get('brand-x')!)).toContain("stroke-width='1.5'");
    });

    test('shared targets: FA mask is byte-identical to the compass mask for the same source', () => {
        const pairs: Array<[string, string]> = [];
        for (const name of FA_NAMES) {
            const twin = Object.entries(COMPASS_MAP).find(([, v]) => v === FA_MAP[name]);
            if (twin) {
                pairs.push([name, twin[0]]);
            }
        }
        expect(pairs.length).toBeGreaterThan(10);
        expect(pairs).toContainEqual(['angle-down', 'chevron-down']);
        const diff = pairs.filter(([fa, c]) => decl(ours.fa.get(fa)!, 'mask-image') !== decl(ours.compass.get(c)!, 'mask-image'));
        expect(diff).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// 5. Forced-colors and print
// ---------------------------------------------------------------------------

describe('fa masks: forced-colors and print (AC 3)', () => {
    const lists = (media: string) => {
        const sels: string[] = [];
        ours.root.walkAtRules('media', (at) => {
            if (at.params === media) {
                at.walkRules((rule) => {
                    sels.push(...rule.selectors);
                });
            }
        });
        return sels;
    };

    test.each(['(forced-colors: active)', 'print'])('every FA selector is in the @media %s list, alongside the compass ones', (media) => {
        const sels = lists(media);
        expect(sels).toContain('[class^="icon-"]::before');
        expect(FA_NAMES.filter((n) => !sels.includes(`.fa.fa-${n}::before`))).toEqual([]);
    });

    test('base rule and both media lists carry the same selector set', () => {
        const base = ours.root.nodes.find((n): n is Rule => n.type === 'rule')!;
        expect([...lists('(forced-colors: active)')].sort()).toEqual([...base.selectors].sort());
        expect([...lists('print')].sort()).toEqual([...base.selectors].sort());
    });

    test('base rule sizes in em (1em box) for FA and compass alike', () => {
        const base = ours.root.nodes.find((n): n is Rule => n.type === 'rule')!;
        expect(base.selectors).toContain('.fa.fa-spinner::before');
        expect(decl(base, 'width')).toBe('1em');
        expect(decl(base, 'height')).toBe('1em');
        expect(decl(base, 'display')).toBe('inline-block');
    });
});

// ---------------------------------------------------------------------------
// 6. Collisions with compass names
// ---------------------------------------------------------------------------

describe('fa masks: compass rules unaffected by colliding FA names (AC 8)', () => {
    const collisions = FA_NAMES.filter((n) => n in COMPASS_MAP);

    test('there are collisions to test (plus, lock, ...)', () => {
        expect(collisions).toEqual(expect.arrayContaining(['plus', 'lock', 'check']));
    });

    test('counts: 355 compass glyph rules, 48 FA rules, 3 base/media rules', () => {
        expect(ours.compass.size).toBe(355);
        expect(ours.fa.size).toBe(48);
        let n = 0;
        ours.root.walkRules(() => {
            n++;
        });
        expect(n).toBe(355 + 3 + 48);
    });

    test('compass rules equal a build with an empty FA map', () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-masks-edge-'));
        try {
            fs.cpSync(SP_ROOT, tmp, {recursive: true, filter: (src) => !(/[\\/](components|icons\.css)$/).test(src) && !(/\.test\.tsx?$/).test(src)});
            fs.writeFileSync(path.join(tmp, 'map_fa.json'), '{}');
            const res = spawnSync(process.execPath, [SCRIPT, '--root', tmp], {encoding: 'utf8'});
            expect(res.status).toBe(0);
            const bare = glyphRules(fs.readFileSync(path.join(tmp, 'icons.css'), 'utf8'));
            expect(bare.fa.size).toBe(0);
            expect([...bare.compass.keys()]).toEqual([...ours.compass.keys()]);
            const changed = [...bare.compass].filter(([name, rule]) => rule.toString() !== ours.compass.get(name)!.toString()).map(([name]) => name);
            expect(changed).toEqual([]);
        } finally {
            fs.rmSync(tmp, {recursive: true, force: true});
        }
    });

    test('the generator --check is clean against the committed output', () => {
        const res = spawnSync(process.execPath, [SCRIPT, '--check'], {encoding: 'utf8'});
        expect(res.stdout + res.stderr).toBe('');
        expect(res.status).toBe(0);
    });
});

// ---------------------------------------------------------------------------
// 7. Licence
// ---------------------------------------------------------------------------

describe('fa masks: new source svgs are upstream copies (licence)', () => {
    const rootAttrs = (file: string) => {
        const open = (/<svg\b([^>]*)>/).exec(fs.readFileSync(file, 'utf8'))![1];
        return Object.fromEntries([...open.matchAll(/([a-z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    };

    test.each(['anchor', 'loader-circle', 'signal'])('lucide/%s.svg keeps the lucide-static licence comment and root attributes', (name) => {
        const file = path.join(SP_ROOT, 'src', 'lucide', `${name}.svg`);
        expect(fs.readFileSync(file, 'utf8').startsWith('<!-- @license lucide-static v1.92.0 - ISC -->')).toBe(true);
        const {class: cls, ...rest} = rootAttrs(file);
        const {class: refCls, ...ref} = rootAttrs(path.join(SP_ROOT, 'src', 'lucide', 'chevron-down.svg'));
        expect(cls).toBe(`lucide lucide-${name}`);
        expect(refCls).toBe('lucide lucide-chevron-down');
        expect(rest).toEqual(ref);
        expect(rest['stroke-width']).toBe('2');
    });

    test.each(['brand-android', 'brand-linux', 'brand-windows'])('tabler/%s.svg keeps the tabler root attributes and bounding path', (name) => {
        const file = path.join(SP_ROOT, 'src', 'tabler', `${name}.svg`);
        const {class: cls, ...rest} = rootAttrs(file);
        const {class: refCls, ...ref} = rootAttrs(path.join(SP_ROOT, 'src', 'tabler', 'brand-x.svg'));
        expect(cls).toBe(`icon icon-tabler icons-tabler-outline icon-tabler-${name}`);
        expect(refCls).toBe('icon icon-tabler icons-tabler-outline icon-tabler-brand-x');
        expect(rest).toEqual(ref);
        expect(fs.readFileSync(file, 'utf8')).toContain('<path stroke="none" d="M0 0h24v24H0z" fill="none" />');
    });

    test('NOTICE names Lucide and Tabler', () => {
        const notice = fs.readFileSync(path.join(SP_ROOT, 'NOTICE'), 'utf8');
        expect(notice).toMatch(/Lucide/);
        expect(notice).toMatch(/Tabler Icons, @tabler\/icons/);
        expect(notice).toContain('(src/lucide/)');
        expect(notice).toContain('(src/tabler/)');
    });
});
