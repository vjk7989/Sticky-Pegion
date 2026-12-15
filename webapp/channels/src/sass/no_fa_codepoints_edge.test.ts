// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.3.8b edge cases: the masks that replace the Font Awesome glyphs are real
// sp_icons SVGs, each rule keeps its size and position, the post toggle states
// are not swapped, and nothing still depends on the FontAwesome font.

import fs from 'fs';
import path from 'path';

import postcss from 'postcss';
import type {Rule, Root} from 'postcss';
import * as sass from 'sass';

const SASS_ROOT = __dirname;
const SRC_ROOT = path.join(SASS_ROOT, '..');
const NODE_MODULES = path.join(SASS_ROOT, '../../node_modules');

function compile(rel: string): Root {
    const src = fs.readFileSync(path.join(SASS_ROOT, rel), 'utf8');
    const css = sass.compileString(src, {
        style: 'expanded',
        loadPaths: [SASS_ROOT, NODE_MODULES],
        importers: [{findFileUrl: (url) => (url.startsWith('~') ? new URL(path.join(NODE_MODULES, url.slice(1)), 'file://') : null)}],
        logger: sass.Logger.silent,
    }).css;
    return postcss.parse(css);
}

// Top-level (not inside @media) rules whose selector matches.
function topRules(root: Root, selector: RegExp): Rule[] {
    const hits: Rule[] = [];
    root.walkRules((r) => {
        if (r.parent?.type === 'atrule') {
            return;
        }
        if (r.selectors.some((s) => selector.test(s))) {
            hits.push(r);
        }
    });
    return hits;
}

// One logical rule: all top-level copies of the same selector merged in source order
// (Sass splits a rule when declarations follow a nested @media).
function findRule(root: Root, selector: RegExp): Rule {
    const hits = topRules(root, selector);
    expect(hits.length).toBeGreaterThan(0);
    expect(new Set(hits.map((r) => r.selector)).size).toBe(1);
    const merged = hits[0].clone();
    for (const r of hits.slice(1)) {
        r.each((n) => {
            merged.append(n.clone());
        });
    }
    return merged;
}

function decls(rule: Rule): Record<string, string> {
    const out: Record<string, string> = {};
    rule.each((n) => {
        if (n.type === 'decl') {
            out[n.prop] = n.value;
        }
    });
    return out;
}

// sp_icons class for each icon the AC names (map_a_l.json: alert-outline -> lucide:triangle-alert).
const ICON_CLASS = {
    'chevron-down': '.icon-chevron-down::before',
    'chevron-right': '.icon-chevron-right::before',
    'triangle-alert': '.icon-alert-outline::before',
} as const;
type Icon = keyof typeof ICON_CLASS;

const iconsCss = postcss.parse(fs.readFileSync(path.join(SRC_ROOT, 'sp_icons/icons.css'), 'utf8'));
function iconMask(icon: Icon): string {
    return decls(findRule(iconsCss, new RegExp(`^${ICON_CLASS[icon].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)))['mask-image'];
}

// Old values recorded in the diff (position/top/right/z-index of the glyph pseudo-element).
type Case = {
    name: string;
    file: string;
    selector: RegExp;
    icon: Icon;
    width: string;
    height: string;
    background: string;
    old: Record<string, string | undefined>;

    // Rule this one overrides on the same element; its declarations cascade in.
    base?: RegExp;
};

const CASES: Case[] = [
    {
        name: '_settings .group--code caret',
        file: 'routes/_settings.scss',
        selector: /\.group--code::before$/,
        icon: 'chevron-down',
        width: '14px',
        height: '14px',
        background: 'currentColor',
        old: {position: 'absolute', 'z-index': '5', top: '11px', right: '50px', display: 'inline-block'},
    },
    {
        name: '_post .post__embed-visibility collapsed',
        file: 'components/_post.scss',
        selector: /\.post__embed-visibility::before$/,
        icon: 'chevron-right',
        width: '14px',
        height: '14px',
        background: 'currentColor',
        old: {position: undefined, top: undefined, right: undefined},
    },
    {
        name: '_post .post__embed-visibility expanded',
        file: 'components/_post.scss',
        selector: /\.post__embed-visibility\[data-expanded="?true"?\]::before$/,
        icon: 'chevron-down',
        width: '14px',
        height: '14px',
        background: 'currentColor',
        old: {position: undefined, top: undefined, right: undefined},
        base: /\.post__embed-visibility::before$/,
    },
    {
        name: '_signup .has-error .control-label warning',
        file: 'routes/_signup.scss',
        selector: /\.has-error \.control-label::before$/,
        icon: 'triangle-alert',
        width: '1em',
        height: '1em',
        background: 'currentColor',
        old: {position: undefined, top: undefined, right: undefined, 'margin-right': '4px', color: '#aaa'},
    },
    {
        name: '_select .select-suggestion-container arrow',
        file: 'components/_select.scss',
        selector: /^\.select-suggestion-container::after$/,
        icon: 'chevron-down',
        width: '16px',
        height: '16px',
        background: 'currentColor',
        old: {position: 'absolute', top: '8px', right: '1rem', display: 'inline-block', opacity: '0.4'},
    },
];

const FILES = [...new Set(CASES.map((c) => c.file))];
const compiled: Record<string, Root> = {};
beforeAll(() => {
    for (const f of FILES) {
        compiled[f] = compile(f);
    }
});

// Declarations that apply to the element: the base rule (if any) overridden by the rule itself.
function eff(file: string, selector: RegExp): Record<string, string> {
    const c = CASES.find((x) => x.selector === selector);
    const base = c?.base ? decls(findRule(compiled[file], c.base)) : {};
    return {...base, ...decls(findRule(compiled[file], selector))};
}

function findMediaRule(root: Root, selector: RegExp, media: string): Rule[] {
    const hits: Rule[] = [];
    root.walkAtRules('media', (a) => {
        if (!a.params.includes(media)) {
            return;
        }
        a.walkRules((r) => {
            if (r.selectors.some((s) => selector.test(s))) {
                hits.push(r);
            }
        });
    });
    return hits;
}

function svgOf(maskValue: string): string {
    const m = (/^url\((["'])data:image\/svg\+xml,(.*)\1\)$/).exec(maskValue);
    expect(m).not.toBeNull();
    return decodeURIComponent(m![2]);
}

describe('3b.3.8b mask data is real sp_icons SVG', () => {
    test.each(Object.keys(ICON_CLASS) as Icon[])('icons.css has a mask for %s', (icon) => {
        expect(iconMask(icon)).toMatch(/^url\("data:image\/svg\+xml,/);
    });

    test.each(CASES)('$name: mask decodes to a valid SVG', ({file, selector}) => {
        const d = eff(file, selector);
        const doc = new DOMParser().parseFromString(svgOf(d['mask-image']), 'image/svg+xml');
        expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
        expect(doc.documentElement.localName).toBe('svg');
        expect(doc.documentElement.getAttribute('viewBox')).toBe('0 0 24 24');
        expect(doc.documentElement.children.length).toBeGreaterThan(0);
    });

    test.each(CASES)('$name: mask is byte-identical to sp_icons $icon', ({file, selector, icon}) => {
        const d = eff(file, selector);
        expect(d['mask-image']).toBe(iconMask(icon));
    });

    test.each(CASES)('$name: -webkit-mask-image equals mask-image', ({file, selector}) => {
        const d = eff(file, selector);
        expect(d['-webkit-mask-image']).toBeDefined();
        expect(d['-webkit-mask-image']).toBe(d['mask-image']);
    });
});

describe('3b.3.8b compiled properties per rule', () => {
    test.each(CASES)('$name: content, colour, mask layout, size', ({file, selector, width, height, background}) => {
        const d = eff(file, selector);
        expect(d.content).toBe('""');
        expect(d['background-color']).toBe(background);
        for (const p of ['', '-webkit-']) {
            expect(d[`${p}mask-size`]).toBe('contain');
            expect(d[`${p}mask-repeat`]).toBe('no-repeat');
            expect(d[`${p}mask-position`]).toBe('center');
        }
        expect(d.width).toBe(width);
        expect(d.height).toBe(height);
    });

    test.each(CASES)('$name: keeps the old position values', ({file, selector, old}) => {
        const d = eff(file, selector);
        for (const [prop, value] of Object.entries(old)) {
            expect([prop, d[prop]]).toEqual([prop, value]);
        }
    });

    // An empty-content ::before/::after is inline by default, so width/height
    // are ignored and the mask has no box to paint. Each pseudo-element needs a
    // non-inline display (itself, or via absolute positioning which blockifies it).
    test.each(CASES)('$name: pseudo-element gets a box (width/height apply)', ({file, selector}) => {
        const d = eff(file, selector);
        const blockified = d.position === 'absolute' || d.position === 'fixed' || (d.float !== undefined && d.float !== 'none');
        const display = d.display;
        expect({rule: selector.source, sized: blockified || (display !== undefined && display !== 'inline')}).toEqual({rule: selector.source, sized: true});
    });
});

describe('3b.3.8b post toggle state pair', () => {
    test('collapsed and expanded use different masks, right then down', () => {
        const root = compiled['components/_post.scss'];
        const collapsed = decls(findRule(root, /\.post__embed-visibility::before$/))['mask-image'];
        const expanded = decls(findRule(root, /\.post__embed-visibility\[data-expanded="?true"?\]::before$/))['mask-image'];
        expect(collapsed).not.toBe(expanded);
        expect(collapsed).toBe(iconMask('chevron-right'));
        expect(expanded).toBe(iconMask('chevron-down'));
        expect(collapsed).not.toBe(iconMask('chevron-down'));
        expect(expanded).not.toBe(iconMask('chevron-right'));
    });

    test('expanded rule comes after collapsed so it wins at equal source order', () => {
        const root = compiled['components/_post.scss'];
        const order: string[] = [];
        root.walkRules(/\.post__embed-visibility(\[data-expanded="?true"?\])?::before$/, (r) => {
            if (r.parent?.type === 'atrule') {
                return;
            }
            order.push(r.selector.includes('data-expanded') ? 'expanded' : 'collapsed');
        });
        expect(order).toEqual(['collapsed', 'expanded']);
    });
});

describe('3b.3.8b _signup warning', () => {
    test('keeps margin-right 4px and color #aaa, and is inline-block', () => {
        const d = decls(findRule(compiled['routes/_signup.scss'], /\.has-error \.control-label::before$/));
        expect(d['margin-right']).toBe('4px');
        expect(d.color).toBe('#aaa');
        expect(d.display).toBe('inline-block');
    });

    test('the warning colour reaches the mask (currentColor resolves to #aaa)', () => {
        const d = decls(findRule(compiled['routes/_signup.scss'], /\.has-error \.control-label::before$/));
        expect(d['background-color']).toBe('currentColor');
        expect(d.color).toBe('#aaa');
    });
});

function scss(dir: string): string[] {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
        if (e.name === 'node_modules' || e.name.startsWith('.')) {
            return [];
        }
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            return scss(p);
        }
        return p.endsWith('.scss') ? [p] : [];
    });
}

describe('3b.3.8b no leftover font dependency', () => {
    test.each(FILES)('%s: no compiled rule uses FontAwesome', (file) => {
        const hits: string[] = [];
        compiled[file].walkDecls(/^font(-family)?$/, (d) => {
            if ((/FontAwesome/i).test(d.value)) {
                hits.push(`${(d.parent as Rule).selector} { ${d.prop}: ${d.value} }`);
            }
        });
        expect(hits).toEqual([]);
    });

    test.each(CASES)('$name: no font-smoothing left', ({file, selector}) => {
        const d = eff(file, selector);
        expect(d['-webkit-font-smoothing']).toBeUndefined();
        expect(d['-moz-osx-font-smoothing']).toBeUndefined();
        expect(d.font).toBeUndefined();
    });

    test('_settings caret has no font-smoothing and no text-rendering', () => {
        const d = decls(findRule(compiled['routes/_settings.scss'], /\.group--code::before$/));
        expect(d['-webkit-font-smoothing']).toBeUndefined();
        expect(d['-moz-osx-font-smoothing']).toBeUndefined();
        expect(d['text-rendering']).toBeUndefined();
    });

    test('no SCSS outside src/sass extends or defines %font-awesome', () => {
        const roots = [SRC_ROOT, path.join(SRC_ROOT, '../../platform')].filter((r) => fs.existsSync(r));
        const hits: string[] = [];
        for (const r of roots) {
            for (const f of scss(r)) {
                if (fs.readFileSync(f, 'utf8').includes('%font-awesome')) {
                    hits.push(path.relative(SRC_ROOT, f));
                }
            }
        }
        expect(hits).toEqual([]);
    });

    test('utils/_functions.scss compiles without the placeholder', () => {
        expect(() => compile('utils/_functions.scss')).not.toThrow();
    });
});

describe('3b.3.8b forced-colors and print', () => {
    test('sp_icons icons.css handles forced-colors and print for its masked ::before', () => {
        const media: string[] = [];
        iconsCss.walkAtRules('media', (a) => {
            media.push(a.params);
        });
        expect(media).toEqual(expect.arrayContaining(['(forced-colors: active)', 'print']));
    });

    // Each masked pseudo-element (post: base ::before only) mirrors icons.css.
    const OWN = CASES.filter((c) => !c.base);

    // Declarations after a nested @media make Sass emit the rule twice (mixed-decls
    // deprecation; behaviour changes in a later Dart Sass). Keep @media blocks last.
    test.each(OWN)('$name: nested @media does not split the rule', ({file, selector}) => {
        expect(topRules(compiled[file], selector).map((r) => r.selector)).toHaveLength(1);
    });

    test.each(OWN)('$name: forced-colors paints the mask in CanvasText', ({file, selector}) => {
        const rules = findMediaRule(compiled[file], selector, 'forced-colors: active');
        expect(rules).toHaveLength(1);
        const d = decls(rules[0]);
        expect(d['forced-color-adjust']).toBe('none');
        expect(d['background-color']).toBe('CanvasText');
    });

    test.each(OWN)('$name: print keeps the mask colour', ({file, selector}) => {
        const rules = findMediaRule(compiled[file], selector, 'print');
        expect(rules).toHaveLength(1);
        const d = decls(rules[0]);
        expect(d['print-color-adjust']).toBe('exact');
        expect(d['-webkit-print-color-adjust']).toBe('exact');
    });

    // A higher-specificity background-color on the expanded rule would beat the
    // forced-colors CanvasText set on the base ::before.
    test('post expanded rule changes only the mask image (no background-color)', () => {
        const root = compiled['components/_post.scss'];
        const d = decls(findRule(root, /\.post__embed-visibility\[data-expanded="?true"?\]::before$/));
        expect(d['background-color']).toBeUndefined();
        expect(Object.keys(d).sort()).toEqual(['-webkit-mask-image', 'mask-image']);
        const media = findMediaRule(root, /\.post__embed-visibility\[data-expanded="?true"?\]::before$/, '');
        expect(media.filter((r) => decls(r)['background-color'] !== undefined)).toEqual([]);
    });
});
