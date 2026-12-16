// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';

// These tests compile sass/base/_structure.scss and check the #root shell grid. They build a DOM in jsdom,
// find every compiled rule whose selector matches #root (element.matches) and resolve the cascade by media
// query, specificity and source order, so they test what the browser would apply, not the scss text.
//
// :has() is supported in Chromium 105+, Safari 15.4+ and Firefox 121+. In an older browser the rail rule is
// dropped and the default grid applies.

const channelsRoot = path.resolve(__dirname, '../../..');
const sassDir = path.join(channelsRoot, 'src', 'sass');
const structurePath = path.join(sassDir, 'base', '_structure.scss');

// The repo's first commit: the no-rail grid must match this version, not HEAD.

function loadSass() {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass.node.js not found');
    }
    return require(entry);
}

function compile(source: string): string {
    const sass = loadSass();
    return sass.compileString(source, {
        loadPaths: [sassDir],
        url: new URL(`file:///${structurePath.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
}

const currentCss = compile(fs.readFileSync(structurePath, 'utf8'));
const rootCommitCss = compile(fs.readFileSync(path.join(__dirname, '__fixtures__', 'structure_root.scss.txt'), 'utf8'));

// ---- specificity -----------------------------------------------------------------------------------------

type Specificity = [number, number, number];

function splitTopLevel(s: string, sep: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let quote = '';
    let cur = '';
    for (const ch of s) {
        if (quote) {
            cur += ch;
            if (ch === quote) {
                quote = '';
            }
            continue;
        }
        if (ch === '"' || ch === '\'') {
            quote = ch;
        } else if (ch === '(') {
            depth++;
        } else if (ch === ')') {
            depth--;
        } else if (depth === 0 && (sep === ' ' ? (/\s/).test(ch) : ch === sep)) {
            if (cur.trim()) {
                out.push(cur.trim());
            }
            cur = '';
            continue;
        }
        cur += ch;
    }
    if (cur.trim()) {
        out.push(cur.trim());
    }
    return out;
}

function addSpec(a: Specificity, b: Specificity): Specificity {
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function compareSpec(a: Specificity, b: Specificity): number {
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i] - b[i];
        }
    }
    return 0;
}

function readParen(sel: string, start: number): [string, number] {
    let depth = 0;
    for (let i = start; i < sel.length; i++) {
        if (sel[i] === '(') {
            depth++;
        } else if (sel[i] === ')') {
            depth--;
            if (depth === 0) {
                return [sel.slice(start + 1, i), i + 1];
            }
        }
    }
    throw new Error(`unbalanced selector: ${sel}`);
}

function specificity(sel: string): Specificity {
    let spec: Specificity = [0, 0, 0];
    let i = 0;
    const ident = /^-?[_a-zA-Z][-_a-zA-Z0-9]*/;
    while (i < sel.length) {
        const ch = sel[i];
        if (ch === '#') {
            const m = ident.exec(sel.slice(i + 1))!;
            spec = addSpec(spec, [1, 0, 0]);
            i += 1 + m[0].length;
        } else if (ch === '.') {
            const m = ident.exec(sel.slice(i + 1))!;
            spec = addSpec(spec, [0, 1, 0]);
            i += 1 + m[0].length;
        } else if (ch === '[') {
            spec = addSpec(spec, [0, 1, 0]);
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':' && sel[i + 1] === ':') {
            const m = ident.exec(sel.slice(i + 2))!;
            spec = addSpec(spec, [0, 0, 1]);
            i += 2 + m[0].length;
        } else if (ch === ':') {
            const m = ident.exec(sel.slice(i + 1))!;
            const name = m[0].toLowerCase();
            i += 1 + m[0].length;
            let arg: string | undefined;
            if (sel[i] === '(') {
                [arg, i] = readParen(sel, i);
            }
            if (name === 'where') {
                continue;
            }
            if ((name === 'not' || name === 'is' || name === 'has') && arg !== undefined) {
                const parts = splitTopLevel(arg, ',').map((p) => specificity(p.replace(/^[>+~]\s*/, '')));
                spec = addSpec(spec, parts.reduce((max, p) => (compareSpec(p, max) > 0 ? p : max), [0, 0, 0] as Specificity));
            } else {
                spec = addSpec(spec, [0, 1, 0]);
            }
        } else if ((/[a-zA-Z]/).test(ch)) {
            const m = ident.exec(sel.slice(i))!;
            spec = addSpec(spec, [0, 0, 1]);
            i += m[0].length;
        } else {
            i++;
        }
    }
    return spec;
}

// ---- cascade --------------------------------------------------------------------------------------------

function mediaMatches(params: string, width: number): boolean {
    return params.split(',').some((query) => {
        const conds = query.match(/\((min|max)-width:\s*(\d+)px\)/g) || [];
        return conds.every((c) => {
            const [, kind, px] = (/\((min|max)-width:\s*(\d+)px\)/).exec(c)!;
            return kind === 'min' ? width >= Number(px) : width <= Number(px);
        });
    });
}

function enclosingMedia(rule: Rule): string[] {
    const media: string[] = [];
    let node: Container | undefined = rule.parent as Container | undefined;
    while (node && node.type !== 'root') {
        if (node.type === 'atrule' && (node as AtRule).name === 'media') {
            media.push((node as AtRule).params);
        }
        node = node.parent as Container | undefined;
    }
    return media;
}

type Winner = {value: string; selector: string; spec: Specificity; order: number};

type Resolved = {
    areas: string[][] | null;
    columns: string;
    winners: Record<string, Winner>;
};

function parseGridTemplate(value: string): {areas: string[][] | null; columns: string} {
    const strings = value.match(/"[^"]*"/g);
    const slash = splitTopLevel(value, '/');
    const columns = slash.length > 1 ? slash[slash.length - 1].trim() : 'none';
    return {
        areas: strings ? strings.map((s) => s.slice(1, -1).trim().split(/\s+/)) : null,
        columns,
    };
}

function resolveRoot(css: string, width: number): Resolved {
    const target = document.getElementById('root')!;
    const winners: Record<string, Winner> = {};
    let order = 0;

    const offer = (prop: string, value: string, selector: string, spec: Specificity, at: number) => {
        const cur = winners[prop];
        if (!cur || compareSpec(spec, cur.spec) > 0 || (compareSpec(spec, cur.spec) === 0 && at >= cur.order)) {
            winners[prop] = {value, selector, spec, order: at};
        }
    };

    postcss.parse(css).walkRules((rule) => {
        if (rule.parent && rule.parent.type === 'atrule' && (rule.parent as AtRule).name === 'keyframes') {
            return;
        }
        if (!enclosingMedia(rule).every((m) => mediaMatches(m, width))) {
            return;
        }
        const matching = rule.selectors.filter((s) => {
            try {
                return target.matches(s);
            } catch {
                return false;
            }
        });
        if (!matching.length) {
            return;
        }
        const spec = matching.map(specificity).reduce((max, s) => (compareSpec(s, max) > 0 ? s : max));
        const selector = matching.join(', ');
        rule.each((node) => {
            if (node.type !== 'decl') {
                return;
            }
            order++;
            const value = node.value.replace(/\s+/g, ' ').trim();
            if (node.prop === 'grid-template') {
                const parsed = parseGridTemplate(value);
                offer('grid-template-areas', JSON.stringify(parsed.areas), selector, spec, order);
                offer('grid-template-columns', parsed.columns, selector, spec, order);
            } else if (node.prop === 'grid-template-areas' || node.prop === 'grid-template-columns' || node.prop === '--columns') {
                offer(node.prop, node.prop === 'grid-template-areas' ? JSON.stringify(parseGridTemplate(value).areas) : value, selector, spec, order);
            }
        });
    });

    const areas = winners['grid-template-areas'] ? JSON.parse(winners['grid-template-areas'].value) : null;
    let columns = winners['grid-template-columns']?.value ?? 'none';
    if (columns.includes('var(--columns)') && winners['--columns']) {
        columns = columns.replace('var(--columns)', winners['--columns'].value);
    }
    return {areas, columns, winners};
}

function trackCount(columns: string): number {
    return splitTopLevel(columns, ' ').length;
}

function nonRectangularAreas(areas: string[][]): string[] {
    const bad: string[] = [];
    const names = new Set(areas.flat().filter((n) => n !== '.'));
    for (const name of names) {
        let top = Infinity;
        let bottom = -1;
        let left = Infinity;
        let right = -1;
        areas.forEach((row, r) => row.forEach((cell, c) => {
            if (cell === name) {
                top = Math.min(top, r);
                bottom = Math.max(bottom, r);
                left = Math.min(left, c);
                right = Math.max(right, c);
            }
        }));
        for (let r = top; r <= bottom; r++) {
            for (let c = left; c <= right; c++) {
                if (areas[r][c] !== name) {
                    bad.push(name);
                    r = bottom + 1;
                    break;
                }
            }
        }
    }
    return bad;
}

// ---- DOM fixtures ---------------------------------------------------------------------------------------

type Shell = {bodyClass?: string; rootClass?: string; rail?: 'child' | 'grandchild' | 'none'};

function mountShell({bodyClass = 'app__body', rootClass = 'channel-view', rail = 'child'}: Shell) {
    document.body.className = bodyClass;
    const railHtml = rail === 'child' ? '<div class="ProductRail"></div>' : '';
    const nested = rail === 'grandchild' ? '<div class="wrapper"><div class="ProductRail"></div></div>' : '';
    document.body.innerHTML = `<div id="root" class="${rootClass}">` +
        '<header id="global-header"></header>' +
        '<div class="team-sidebar"></div>' +
        railHtml +
        nested +
        '<div class="main-wrapper"></div>' +
        '<div class="app-bar"></div>' +
        '</div>';
}

const DESKTOP = 1440;
const TABLET = 1000;
const MOBILE = 600;

const RAIL_HEADER_ROW = ['team-sidebar', 'product-rail', 'header', 'header'];
const RAIL_MAIN_ROW = ['team-sidebar', 'product-rail', 'main', 'app-sidebar'];
const DEFAULT_HEADER_ROW = ['header', 'header', 'header', 'header'];
const CONSOLE_AREAS = [
    ['classification-banner', 'classification-banner'],
    ['announcement', 'announcement'],
    ['admin-announcement', 'admin-announcement'],
    ['header', 'header'],
    ['lhs', 'center'],
    ['classification-banner-bottom', 'classification-banner-bottom'],
    ['footer', 'footer'],
];

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
});

describe('_structure.scss shell grid with the product rail', () => {
    test('compiled rail rule is nested under #root and targets a direct .ProductRail child', () => {
        const selectors: string[] = [];
        postcss.parse(currentCss).walkRules((rule) => {
            rule.selectors.filter((s) => s.includes('> .ProductRail') && !s.includes(':not(.console__root)')).forEach((s) => selectors.push(s));
        });
        expect(selectors.sort()).toEqual(['#root:has(> .ProductRail)', 'body.app__body #root:has(> .ProductRail)'].sort());

        // No global :has (a bare ":has(" or one after a combinator would match any element).
        postcss.parse(currentCss).walkRules((rule) => {
            for (const s of rule.selectors) {
                expect(s).not.toMatch(/(^|[\s>+~]):has\(/);
            }
        });
    });

    test('rail template main row is sized minmax(0, 1fr) so the rail does not stretch the header row', () => {
        const mainRows: string[] = [];
        postcss.parse(currentCss).walkRules((rule) => {
            if (rule.selectors.includes('#root:has(> .ProductRail)')) {
                rule.walkDecls('grid-template', (d) => {
                    mainRows.push(...d.value.split(/\r?\n/).filter((l) => l.includes('product-rail main app-sidebar')).map((l) => l.trim()));
                });
            }
        });
        expect(mainRows.length).toBeGreaterThan(0);
        mainRows.forEach((l) => expect(l).toMatch(/"team-sidebar product-rail main app-sidebar" minmax\(0, 1fr\)/));
    });

    test.each([
        ['body.app__body', 'app__body'],
        ['body without app__body', ''],
    ])('rail child gives full-height team sidebar and rail, header over main + app-sidebar only (%s)', (_label, bodyClass) => {
        mountShell({bodyClass, rail: 'child'});
        const {areas, winners} = resolveRoot(currentCss, DESKTOP);
        expect(winners['grid-template-areas'].selector).toContain(':has(> .ProductRail)');
        expect(areas).not.toBeNull();
        expect(areas![3]).toEqual(RAIL_HEADER_ROW);
        expect(areas![4]).toEqual(RAIL_MAIN_ROW);

        // Header covers exactly columns 3-4 of one row; team-sidebar and product-rail cover rows 4-5.
        const cells = (name: string) => areas!.flatMap((row, r) => row.map((c, col) => (c === name ? `${r},${col}` : ''))).filter(Boolean);
        expect(cells('header')).toEqual(['3,2', '3,3']);
        expect(cells('team-sidebar')).toEqual(['3,0', '4,0']);
        expect(cells('product-rail')).toEqual(['3,1', '4,1']);
        expect(cells('main')).toEqual(['4,2']);
        expect(cells('app-sidebar')).toEqual(['4,3']);
    });

    test('rail grid keeps the banner, announcement and footer rows full width', () => {
        mountShell({rail: 'child'});
        const {areas} = resolveRoot(currentCss, DESKTOP);
        const fullRows = [0, 1, 2, 5, 6];
        for (const r of fullRows) {
            expect(new Set(areas![r]).size).toBe(1);
        }
        expect(areas!.map((row) => row[0])).toEqual([
            'classification-banner', 'announcement', 'admin-announcement', 'team-sidebar', 'team-sidebar', 'classification-banner-bottom', 'footer',
        ]);
    });

    test.each([
        ['desktop', DESKTOP, 'channel-view'],
        ['rhs-open-expanded tablet', TABLET, 'channel-view rhs-open-expanded'],
    ])('rail grid has 4 area columns in every row matching 4 column tracks and rectangular areas (%s)', (_label, width, rootClass) => {
        mountShell({rootClass, rail: 'child'});
        const {areas, columns} = resolveRoot(currentCss, width);
        expect(areas!.length).toBe(7);
        for (const row of areas!) {
            expect(row).toHaveLength(4);
        }
        expect(columns).not.toContain('var(');
        expect(trackCount(columns)).toBe(4);
        expect(nonRectangularAreas(areas!)).toEqual([]);
    });

    test('rail rule does not apply when .ProductRail is a grandchild of #root', () => {
        mountShell({rail: 'grandchild'});
        const {areas, winners} = resolveRoot(currentCss, DESKTOP);
        expect(winners['grid-template-areas'].selector).not.toContain('ProductRail');
        expect(areas![3]).toEqual(DEFAULT_HEADER_ROW);
        expect(areas![4]).toEqual(RAIL_MAIN_ROW);
    });

    test('rail rule does not apply when there is no .ProductRail', () => {
        mountShell({rail: 'none'});
        const {areas} = resolveRoot(currentCss, DESKTOP);
        expect(areas![3]).toEqual(DEFAULT_HEADER_ROW);
    });

    test.each([
        ['none', DESKTOP, 'channel-view'],
        ['none', TABLET, 'channel-view'],
        ['none', TABLET, 'channel-view rhs-open-expanded'],
        ['none', MOBILE, 'channel-view'],
        ['grandchild', DESKTOP, 'channel-view'],
        ['none', DESKTOP, 'channel-view console__root'],
        ['none', MOBILE, 'channel-view console__root'],
    ] as const)('no-rail grid is unchanged vs root commit %s (rail=%s, width=%i, class=%s)', (rail, width, rootClass) => {
        mountShell({rail, rootClass});
        const now = resolveRoot(currentCss, width);
        const before = resolveRoot(rootCommitCss, width);
        expect(now.areas).toEqual(before.areas);
        expect(now.columns).toEqual(before.columns);
    });

    test('default #root rule declarations are identical to the root commit', () => {
        const baseDecls = (css: string) => {
            let found: string[] | null = null;
            postcss.parse(css).walkRules((rule) => {
                if (rule.parent?.type === 'root' && rule.selectors.join(',') === '#root,body.app__body #root') {
                    found = [];
                    rule.each((n) => {
                        if (n.type === 'decl') {
                            found!.push(`${n.prop}:${n.value.replace(/\s+/g, ' ').trim()}`);
                        }
                    });
                }
            });
            return found;
        };
        expect(baseDecls(currentCss)).not.toBeNull();
        expect(baseDecls(currentCss)).toEqual(baseDecls(rootCommitCss));
    });

    test('admin console grid is unchanged vs the root commit', () => {
        const consoleDecls = (css: string) => {
            const out: string[] = [];
            postcss.parse(css).walkRules((rule) => {
                if (rule.selectors.includes('#root.console__root')) {
                    rule.each((n) => {
                        if (n.type === 'decl') {
                            out.push(`${n.prop}:${n.value.replace(/\s+/g, ' ').trim()}`);
                        }
                    });
                }
            });
            return out;
        };
        expect(consoleDecls(currentCss).length).toBeGreaterThan(0);
        expect(consoleDecls(currentCss)).toEqual(consoleDecls(rootCommitCss));
    });

    test.each([
        ['body.app__body', 'app__body'],
        ['body without app__body', ''],
    ])('#root.console__root with a direct .ProductRail child gets the console grid (%s)', (_label, bodyClass) => {
        mountShell({bodyClass, rootClass: 'channel-view console__root', rail: 'child'});
        const {areas, columns, winners} = resolveRoot(currentCss, DESKTOP);
        expect(winners['grid-template-areas'].selector).toContain('console__root');
        expect(areas).toEqual(CONSOLE_AREAS);
        expect(columns).toBe('auto 1fr');
        expect(nonRectangularAreas(areas!)).toEqual([]);
    });

    test('console rule wins over the rail rule by source order at equal specificity', () => {
        const order: string[] = [];
        postcss.parse(currentCss).walkRules((rule) => {
            if (rule.parent?.type !== 'root') {
                return;
            }
            for (const s of rule.selectors) {
                if (s === '#root:has(> .ProductRail)' || s === '#root.console__root' ||
                    s === 'body.app__body #root:has(> .ProductRail)' || s === 'body.app__body #root.console__root') {
                    order.push(s);
                }
            }
        });
        expect(specificity('#root:has(> .ProductRail)')).toEqual(specificity('#root.console__root'));
        expect(specificity('body.app__body #root:has(> .ProductRail)')).toEqual(specificity('body.app__body #root.console__root'));
        expect(order.indexOf('#root.console__root')).toBeGreaterThan(order.indexOf('#root:has(> .ProductRail)'));
        expect(order.indexOf('body.app__body #root.console__root')).toBeGreaterThan(order.indexOf('body.app__body #root:has(> .ProductRail)'));
    });

    test('mobile media query still overrides the rail grid (single column, header row full width)', () => {
        mountShell({rail: 'child'});
        const {areas, columns, winners} = resolveRoot(currentCss, MOBILE);
        expect(winners['grid-template-areas'].selector).toContain(':not(.console__root)');
        expect(areas).toEqual([
            ['classification-banner'], ['announcement'], ['admin-announcement'], ['header'], ['main'], ['classification-banner-bottom'], ['footer'],
        ]);
        expect(columns).toBe('auto');
    });

    test('rail grid applies at the 769px edge and mobile grid at the 768px edge', () => {
        mountShell({rail: 'child'});
        expect(resolveRoot(currentCss, 769).areas![3]).toEqual(RAIL_HEADER_ROW);
        expect(resolveRoot(currentCss, 768).areas![3]).toEqual(['header']);
    });

    test('mobile console with a rail child keeps the console grid', () => {
        mountShell({rootClass: 'channel-view console__root', rail: 'child'});
        const {areas} = resolveRoot(currentCss, MOBILE);
        expect(areas).toEqual(CONSOLE_AREAS);
    });

    test('specificity helper sanity', () => {
        expect(specificity('#root')).toEqual([1, 0, 0]);
        expect(specificity('body.app__body #root:not(.console__root)')).toEqual([1, 2, 1]);
        expect(specificity('#root:has(> .ProductRail)')).toEqual([1, 1, 0]);
        expect(specificity('#root:where(.a)')).toEqual([1, 0, 0]);
    });
});
