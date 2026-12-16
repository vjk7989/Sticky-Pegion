// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Declaration, Node, Rule} from 'postcss';

import {compileScss} from '../restyle/sp_scss_test_utils';

// 3b.V1.1 edge cases: the ProductRail grid-template of #root sizes its main row minmax(0, 1fr) and every other
// row min-content, so the rail and team sidebar spanning the main row cannot inflate the header row. Checked on
// the compiled CSS of _structure.scss; the desktop/mobile/console winners are resolved in jsdom by media query,
// specificity and source order.

const structurePath = path.resolve(__dirname, '_structure.scss');
const css = compileScss(structurePath);
const ROOT = postcss.parse(css);

type Row = {areas: string[]; size: string};
type Template = {rows: Row[]; columns: string};

function parseTemplate(value: string): Template {
    const slash = value.lastIndexOf('/');
    const hasColumns = slash > value.lastIndexOf('"');
    const body = hasColumns ? value.slice(0, slash) : value;
    const rows = [...body.matchAll(/"([^"]*)"\s*([^"]*)/g)].map((m) => ({areas: m[1].trim().split(/\s+/), size: m[2].trim()}));
    return {rows, columns: hasColumns ? value.slice(slash + 1).trim() : ''};
}

function enclosingMedia(node: Node): string[] {
    const out: string[] = [];
    for (let p = node.parent; p; p = p.parent) {
        if (p.type === 'atrule' && (p as AtRule).name === 'media') {
            out.push((p as AtRule).params);
        }
    }
    return out;
}

type TemplateDecl = {selector: string; media: string[]; value: string; decl: Declaration};

const templates: TemplateDecl[] = [];
ROOT.walkDecls('grid-template', (d) => {
    templates.push({selector: (d.parent as Rule).selector.replace(/\s+/g, ' '), media: enclosingMedia(d), value: d.value, decl: d});
});

const railDecls = templates.filter((t) => t.selector.includes(':has(> .ProductRail)') && !t.selector.includes(':not(.console__root)'));
const rail = parseTemplate(railDecls[0]?.value ?? '');
const isFr = (size: string) => (/\d*\.?\d+fr\b/).test(size);

// ---- template shape ----------------------------------------------------------------------------------------

describe('ProductRail grid-template rows', () => {
    test('exactly one top-level (no @media) rail template, on both #root and body.app__body #root', () => {
        expect(railDecls).toHaveLength(1);
        expect(railDecls[0].media).toEqual([]);
        expect(railDecls[0].selector).toContain('body.app__body #root:has(> .ProductRail)');
    });

    test('has 7 rows of 4 areas and keeps the var(--columns) column track', () => {
        expect(rail.rows).toHaveLength(7);
        for (const r of rail.rows) {
            expect(r.areas).toHaveLength(4);
        }
        expect(rail.columns).toBe('var(--columns)');
    });

    test('exactly one row is fractional, and it is the one containing main', () => {
        const fr = rail.rows.filter((r) => isFr(r.size));
        expect(fr).toHaveLength(1);
        expect(fr[0].areas).toContain('main');
        expect(fr[0].areas.join(' ')).toBe('team-sidebar product-rail main app-sidebar');
    });

    test('the main row is minmax(0, 1fr) (min 0, so content cannot grow it past the viewport)', () => {
        const main = rail.rows.find((r) => r.areas.includes('main'));
        expect(main?.size.replace(/\s+/g, ' ')).toBe('minmax(0, 1fr)');
    });

    test('the header row team-sidebar product-rail header header is min-content', () => {
        const header = rail.rows.filter((r) => r.areas.includes('header'));
        expect(header).toHaveLength(1);
        expect(header[0].areas.join(' ')).toBe('team-sidebar product-rail header header');
        expect(header[0].size).toBe('min-content');
    });

    test('every row other than main is exactly min-content (none unsized, none auto)', () => {
        const others = rail.rows.filter((r) => !r.areas.includes('main'));
        expect(others).toHaveLength(6);
        for (const r of others) {
            expect([r.areas.join(' '), r.size]).toEqual([r.areas.join(' '), 'min-content']);
        }
    });

    test('rail and team sidebar span exactly the header and main rows (contiguous, so the span stays a rectangle)', () => {
        const idx = rail.rows.map((r, i) => (r.areas[0] === 'team-sidebar' && r.areas[1] === 'product-rail' ? i : -1)).filter((i) => i >= 0);
        expect(idx).toHaveLength(2);
        expect(idx[1] - idx[0]).toBe(1);
    });
});

// ---- @media overrides ----------------------------------------------------------------------------------------

describe('no @media override of the rail template', () => {
    test('no grid-template inside @media targets a ProductRail selector', () => {
        const inMedia = templates.filter((t) => t.media.length && t.selector.includes('ProductRail'));
        expect(inMedia.map((t) => t.selector)).toEqual([]);
    });

    test('every grid-template on #root that has a main row either sizes it or is the mobile single-column template', () => {
        for (const t of templates.filter((x) => (/#root(?![\w-])/).test(x.selector) && !(/\s\.main-wrapper|\s\./).test(x.selector.split(',').pop() ?? ''))) {
            const parsed = parseTemplate(t.value);
            const main = parsed.rows.find((r) => r.areas.includes('main'));
            if (!main || main.size) {
                continue;
            }

            // Only the default no-rail template (unchanged by this task) may leave main unsized.
            expect([t.selector, t.media]).toEqual(['#root, body.app__body #root', []]);
        }
    });
});

// ---- cascade: which template wins ----------------------------------------------------------------------------

function mediaMatches(params: string, width: number): boolean {
    return params.split(',').some((q) => {
        if ((/\bprint\b/).test(q)) {
            return false;
        }
        const mins = [...q.matchAll(/min-width:\s*(\d+)px/g)].map((m) => Number(m[1]));
        const maxs = [...q.matchAll(/max-width:\s*(\d+)px/g)].map((m) => Number(m[1]));
        return mins.every((m) => width >= m) && maxs.every((m) => width <= m);
    });
}

type Spec = [number, number, number];
const cmp = (a: Spec, b: Spec) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);

function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];

    // Strip :has()/:not() arguments into their own count (max of the list; here always one compound).
    const inner = sel.replace(/:(?:has|not|is)\(([^()]*)\)/g, (_m, arg: string) => {
        const s = specificity(arg.replace(/^>\s*/, ''));
        sp[0] += s[0];
        sp[1] += s[1];
        sp[2] += s[2];
        return '';
    });
    sp[0] += (inner.match(/#[\w-]+/g) ?? []).length;
    sp[1] += (inner.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length;
    sp[2] += (inner.match(/(?:^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length + (inner.match(/::[\w-]+/g) ?? []).length;
    return sp;
}

function winningTemplate(root: Element, width: number): Template | undefined {
    let best: {spec: Spec; order: number; value: string} | undefined;
    templates.forEach((t, order) => {
        if (!t.media.every((m) => mediaMatches(m, width))) {
            return;
        }
        const matching = (t.decl.parent as Rule).selectors.filter((s) => {
            try {
                return root.matches(s);
            } catch {
                return false;
            }
        });
        if (!matching.length) {
            return;
        }
        const spec = matching.map(specificity).sort(cmp).pop() as Spec;
        if (!best || cmp(spec, best.spec) > 0 || (cmp(spec, best.spec) === 0 && order > best.order)) {
            best = {spec, order, value: t.value};
        }
    });
    return best && parseTemplate(best.value);
}

function mountRoot(rootClass: string, withRail: boolean): Element {
    document.body.className = 'app__body';
    document.body.innerHTML = `<div id="root" class="${rootClass}">${withRail ? '<div class="ProductRail"></div>' : ''}<div class="main-wrapper"></div></div>`;
    return document.getElementById('root') as Element;
}

const sizeOf = (t: Template | undefined, area: string) => t?.rows.find((r) => r.areas.includes(area))?.size;

describe('resolved #root grid-template', () => {
    test.each([769, 1024, 1200, 1201, 1920])('rail root at %ipx: main row minmax(0, 1fr), header min-content', (w) => {
        const t = winningTemplate(mountRoot('channel-view', true), w);
        expect(sizeOf(t, 'main')).toBe('minmax(0, 1fr)');
        expect(sizeOf(t, 'header')).toBe('min-content');
        expect(t?.rows.filter((r) => isFr(r.size))).toHaveLength(1);
    });

    test.each([768, 375])('rail root at %ipx: mobile template wins and is unchanged', (w) => {
        const t = winningTemplate(mountRoot('channel-view', true), w);
        expect(t?.rows.map((r) => `${r.areas.join(' ')}:${r.size}`)).toEqual([
            'classification-banner:min-content',
            'announcement:min-content',
            'admin-announcement:min-content',
            'header:min-content',
            'main:auto',
            'classification-banner-bottom:min-content',
            'footer:min-content',
        ]);
        expect(t?.columns).toBe('auto');
    });

    test('a nested (non-child) .ProductRail does not select the rail template', () => {
        document.body.className = 'app__body';
        document.body.innerHTML = '<div id="root"><div><div class="ProductRail"></div></div></div>';
        const t = winningTemplate(document.getElementById('root') as Element, 1280);
        expect(t?.rows.find((r) => r.areas.includes('header'))?.areas.join(' ')).toBe('header header header header');
    });

    test('without body.app__body the bare #root:has(> .ProductRail) selector still gives the sized rail template', () => {
        document.body.className = '';
        document.body.innerHTML = '<div id="root"><div class="ProductRail"></div></div>';
        const t = winningTemplate(document.getElementById('root') as Element, 1280);
        expect(sizeOf(t, 'main')).toBe('minmax(0, 1fr)');
    });
});

// ---- console template unchanged ------------------------------------------------------------------------------

describe('console__root template', () => {
    const consoleDecls = templates.filter((t) => t.selector.includes('.console__root') && !t.selector.includes(':not('));

    test('one top-level console template, unchanged, lhs/center row minmax(0, 1fr)', () => {
        expect(consoleDecls).toHaveLength(1);
        expect(consoleDecls[0].media).toEqual([]);
        const t = parseTemplate(consoleDecls[0].value);
        expect(t.rows.map((r) => `${r.areas.join(' ')}:${r.size.replace(/\s+/g, ' ')}`)).toEqual([
            'classification-banner classification-banner:min-content',
            'announcement announcement:min-content',
            'admin-announcement admin-announcement:min-content',
            'header header:min-content',
            'lhs center:minmax(0, 1fr)',
            'classification-banner-bottom classification-banner-bottom:min-content',
            'footer footer:min-content',
        ]);
    });

    test.each([1280, 768])('console root with a ProductRail child at %ipx still resolves to the console template', (w) => {
        const t = winningTemplate(mountRoot('console__root', true), w);
        expect(sizeOf(t, 'center')).toBe('minmax(0, 1fr)');
        expect(t?.rows.some((r) => r.areas.includes('product-rail'))).toBe(false);
    });
});
