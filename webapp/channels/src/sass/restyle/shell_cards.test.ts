// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.5 shell surfaces and cards (docs/plans/phase-3b-restyle.md §2 row 3b.4.5, §1, §8.2, §8.8).
// Part 1 reads the compiled rules of sass/base/_structure.scss and sass/layout/_content.scss. Part 2 resolves the
// APPLIED value on a realistic DOM: the whole app stylesheet (sass/styles.scss) plus product_rail.scss, matched with
// jsdom and ranked by !important, specificity and source order at a given window width.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const structurePath = path.join(sassDir, 'base', '_structure.scss');
const contentPath = path.join(sassDir, 'layout', '_content.scss');

const RAIL = 'body.app__body #root:has(> .ProductRail):not(.console__root)';
const RAIL_SHORT = '#root:has(> .ProductRail):not(.console__root)';

const structureCss = compileScss(structurePath);
const contentCss = compileScss(contentPath);
const tokensScss = fs.readFileSync(path.join(sassDir, 'base', '_sp_tokens.scss'), 'utf8');

// Declarations of `selector` (both the short and the body.app__body form must agree) inside the given media query.
function inMedia(css: string, selector: string, media: string): Record<string, string> {
    const out: Record<string, string> = {};
    postcss.parse(css).walkRules((rule) => {
        const parent = rule.parent as AtRule | undefined;
        if (parent?.type !== 'atrule' || parent.params.replace(/\s+/g, ' ') !== media || !rule.selectors.includes(selector)) {
            return;
        }
        rule.each((d) => {
            if (d.type === 'decl') {
                out[d.prop] = d.value;
            }
        });
    });
    return out;
}

const DESKTOP = 'screen and (min-width: 769px)';
const MID = 'screen and (min-width: 769px) and (max-width: 1200px)';
const railIn = (target: string, media = DESKTOP) => inMedia(structureCss, `${RAIL} ${target}`, media);
const topLevel = (css: string, selector: string) => Object.fromEntries(declsFor(css, selector).map((d) => [d.prop, d.value]));

// ---- part 1: compiled rules ------------------------------------------------------------------------------

describe('3b.4.5 shell cards: exact token values per selector', () => {
    test('the rail #root gets the --sp-app-bg backdrop, at every width (outside the media queries)', () => {
        expect(topLevel(structureCss, RAIL)).toEqual({'background-color': 'var(--sp-app-bg)'});
        expect(topLevel(structureCss, RAIL_SHORT)).toEqual({'background-color': 'var(--sp-app-bg)'});
    });

    test.each(['#SidebarContainer', '#channel_view', '.product-wrapper', '#sidebar-right'])('%s: radius --sp-radius-8, 1px --sp-divider border', (target) => {
        const decls = railIn(target);

        expect(decls['border-radius']).toBe('var(--sp-radius-8)');
        expect(decls.border).toBe('1px solid var(--sp-divider)');
    });

    test.each([
        ['#channel_view', 'var(--sp-panel-bg)'],
        ['.product-wrapper', 'var(--sp-panel-bg)'],
        ['#sidebar-right', 'var(--sp-panel-bg)'],
        ['#SidebarContainer', 'var(--sp-nav-bg)'],
    ])('%s background is %s', (target, bg) => {
        expect(railIn(target)['background-color']).toBe(bg);
    });

    test('gaps: sidebar margin-right and open-RHS holder margin-left are --sp-space-4', () => {
        expect(railIn('#SidebarContainer')['margin-right']).toBe('var(--sp-space-4)');
        expect(inMedia(structureCss, `${RAIL}.rhs-open .sidebar--right--width-holder`, DESKTOP)['margin-left']).toBe('var(--sp-space-4)');
    });

    test('the .main-wrapper edge inset stays 0 8px 8px 0, transparent and borderless', () => {
        expect(railIn('.main-wrapper')).toEqual({border: 'none', margin: '0 8px 8px 0', 'background-color': 'transparent', 'border-radius': '0'});
    });

    test('769-1200px: the expanded RHS keeps radius --sp-radius-8', () => {
        expect(inMedia(structureCss, `${RAIL}.rhs-open-expanded #sidebar-right`, MID)).toEqual({'border-radius': 'var(--sp-radius-8)'});
    });

    test('#channel_view.channel-view: radius --sp-radius-8 on the panel surface, overflow and elevation kept', () => {
        expect(topLevel(structureCss, '#channel_view.channel-view')).toEqual({
            overflow: 'hidden',
            'border-radius': 'var(--sp-radius-8)',
            background: 'var(--sp-panel-bg)',
            'box-shadow': 'var(--elevation-1)',
        });
    });

    test('.app__content: radius --sp-radius-8 on the panel surface, layout and text colour kept', () => {
        expect(topLevel(contentCss, '.app__content')).toEqual({
            position: 'relative',
            display: 'flex',
            height: '100%',
            'flex-direction': 'column',
            'padding-top': '50px',
            'border-radius': 'var(--sp-radius-8)',
            background: 'var(--sp-panel-bg)',
            color: 'var(--center-channel-text)',
        });
    });

    test('the body background stays --sidebar-header-bg', () => {
        expect(topLevel(structureCss, 'body.app__body')).toEqual({'background-color': 'var(--sidebar-header-bg)'});
    });

    test('the tokens resolve: --sp-radius-8 is 8px, --sp-space-4 is 4px, the others are defined', () => {
        expect(tokensScss).toMatch(/--sp-radius-8:\s*8px;/);
        expect(tokensScss).toMatch(/--sp-space-4:\s*4px;/);
        for (const t of ['--sp-app-bg', '--sp-divider', '--sp-panel-bg', '--sp-nav-bg']) {
            expect(tokensScss).toMatch(new RegExp(`${t}:\\s*[^;]+;`));
        }
    });

    test('28px sidebar rows: link, row and section headers stay 28px', () => {
        expect(railIn('#SidebarContainer .SidebarChannel')).toEqual({height: '28px'});
        expect(railIn('#SidebarContainer .SidebarChannel .SidebarLink')).toMatchObject({height: '28px', 'font-size': '13px'});
        expect(railIn('#SidebarContainer .SidebarChannelGroup .SidebarChannelGroupHeader')).toMatchObject({height: '28px', 'font-size': '11px'});
        expect(railIn('#SidebarContainer .SidebarChannelGroupHeader_groupButton')).toMatchObject({height: '28px', 'font-size': '11px'});
    });
});

describe('3b.4.5 shell cards: token rule (ADR-053) on the added lines', () => {
    // The declarations 3b.4.5 added or changed, read from the compiled CSS.
    const added: Decl[] = [
        ...declsFor(structureCss, RAIL).filter((d) => d.prop === 'background-color'),
        ...['#SidebarContainer', '#channel_view', '.product-wrapper', '#sidebar-right'].flatMap((t) => Object.entries(railIn(t)).
            filter(([p]) => ['border', 'border-radius', 'background-color', 'margin-right'].includes(p)).map(([prop, value]) => ({prop, value}))),
        {prop: 'margin-left', value: inMedia(structureCss, `${RAIL}.rhs-open .sidebar--right--width-holder`, DESKTOP)['margin-left']},
        {prop: 'border-radius', value: inMedia(structureCss, `${RAIL}.rhs-open-expanded #sidebar-right`, MID)['border-radius']},
        ...declsFor(structureCss, '#channel_view.channel-view').filter((d) => ['border-radius', 'background'].includes(d.prop)),
        ...declsFor(contentCss, '.app__content').filter((d) => ['border-radius', 'background'].includes(d.prop)),
    ];

    test('the added-line set is complete (1 backdrop + 13 card + 1 holder gap + 1 mid-width radius + 4 global)', () => {
        expect(added).toHaveLength(1 + 13 + 1 + 1 + 4);
        expect(added.every((d) => typeof d.value === 'string' && d.value.length > 0)).toBe(true);
    });

    test('no hex, rgb literal, banned theme var, --radius-*/--elevation-* or sass variable', () => {
        expect(tokenViolations(added)).toEqual([]);
    });

    test('every added colour, radius and gap is a --sp-* token, not a px literal', () => {
        for (const {prop, value} of added) {
            expect(`${prop}: ${value}`).toMatch(/var\(--sp-[\w-]+\)/);
            expect(`${prop}: ${value}`).not.toMatch(/\b\d+px\b(?!\s+solid)/);
        }
    });

    test('the source has no leftover pre-restyle card values in the rail block or the global cards', () => {
        const scss = fs.readFileSync(structurePath, 'utf8');
        const railBlock = scss.slice(scss.indexOf('&:has(> .ProductRail):not(.console__root) {'), scss.indexOf('/* stylelint-enable -- grid-template indentation */'));

        expect(railBlock.length).toBeGreaterThan(100);
        expect(railBlock).not.toMatch(/--radius-m|--center-channel-bg|rgba\(var\(--center-channel-color-rgb\), 0\.08\)/);
        expect(railBlock).not.toMatch(/margin-(left|right):\s*8px/);
    });
});

// ---- part 2: applied values on a realistic page ----------------------------------------------------------

function compileBundle(): string {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const sass = require(path.join(fs.existsSync(path.join(channelsRoot, 'node_modules', 'sass')) ? channelsRoot : path.dirname(channelsRoot), 'node_modules', 'sass', 'sass.node.js'));
    const stylesPath = path.join(sassDir, 'styles.scss');
    return sass.compileString(fs.readFileSync(stylesPath, 'utf8').replace(/@import '~[^']+';/g, ''), {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${stylesPath.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css + '\n' + compileScss(path.join(srcDir, 'components', 'product_rail', 'product_rail.scss'));
}

type Spec = [number, number, number];
const cmpSpec = (a: Spec, b: Spec) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);

function splitTop(s: string, sep: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
        } else if (s[i] === sep && depth === 0) {
            out.push(s.slice(start, i));
            start = i + 1;
        }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim()).filter(Boolean);
}

function closeParen(s: string, open: number): number {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')' && --depth === 0) {
            return i;
        }
    }
    return s.length - 1;
}

function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];
    const ident = /^-?[_a-zA-Z\\][-_a-zA-Z0-9\\]*/;
    let i = 0;
    while (i < sel.length) {
        const ch = sel[i];
        const rest = (from: number) => (ident.exec(sel.slice(from))?.[0].length ?? 0);
        if (ch === '#') {
            sp[0]++;
            i += 1 + rest(i + 1);
        } else if (ch === '.') {
            sp[1]++;
            i += 1 + rest(i + 1);
        } else if (ch === '[') {
            sp[1]++;
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':' && sel[i + 1] === ':') {
            sp[2]++;
            i += 2 + rest(i + 2);
        } else if (ch === ':') {
            const name = ident.exec(sel.slice(i + 1))?.[0] ?? '';
            const end = i + 1 + name.length;
            if (sel[end] === '(') {
                const close = closeParen(sel, end);
                if (['is', 'not', 'has'].includes(name)) {
                    const best = splitTop(sel.slice(end + 1, close), ',').map(specificity).sort(cmpSpec).pop() ?? [0, 0, 0];
                    sp[0] += best[0];
                    sp[1] += best[1];
                    sp[2] += best[2];
                } else if (name !== 'where') {
                    sp[1]++;
                }
                i = close + 1;
            } else {
                sp[1]++;
                i = end;
            }
        } else if ((/[a-zA-Z*]/).test(ch)) {
            if (ch !== '*') {
                sp[2]++;
            }
            i += Math.max(1, rest(i));
        } else {
            i++;
        }
    }
    return sp;
}

function mediaMatches(params: string, width: number): boolean {
    return params.split(',').some((query) => {
        const q = query.trim().toLowerCase();
        if ((/\bprint\b|\bnot\b/).test(q)) {
            return false;
        }
        return (q.match(/\([^)]*\)/g) || []).every((f) => {
            const m = (/^\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)$/).exec(f);
            if (!m) {
                return false;
            }
            return m[1] === 'min' ? width >= Number(m[2]) : width <= Number(m[2]);
        });
    });
}

type Entry = {selectors: Array<{text: string; spec: Spec}>; media: string[]; decls: Array<{prop: string; value: string; important: boolean; order: number}>};

function parseSheet(css: string): Entry[] {
    const out: Entry[] = [];
    let order = 0;
    postcss.parse(css).walkRules((rule: Rule) => {
        const media: string[] = [];
        for (let n = rule.parent as Container | undefined; n && n.type !== 'root'; n = n.parent as Container | undefined) {
            if (n.type === 'atrule') {
                const at = n as AtRule;
                if (at.name.endsWith('keyframes') || at.name === 'supports') {
                    return;
                }
                if (at.name === 'media') {
                    media.push(at.params);
                }
            }
        }
        const decls: Entry['decls'] = [];
        rule.each((d) => {
            if (d.type === 'decl') {
                decls.push({prop: d.prop.toLowerCase(), value: d.value.replace(/\s+/g, ' ').trim(), important: Boolean(d.important), order: ++order});
            }
        });
        if (decls.length) {
            out.push({selectors: rule.selectors.map((s) => s.replace(/\s+/g, ' ').trim()).map((text) => ({text, spec: specificity(text)})), media, decls});
        }
    });
    return out;
}

const SIDES = ['top', 'right', 'bottom', 'left'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
const BORDER_STYLES = new Set(['none', 'hidden', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset']);

function four(value: string): string[] {
    const v = splitTop(value, ' ');
    return [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
}

function longhands(prop: string, value: string): Array<[string, string]> {
    if (prop === 'margin') {
        return four(value).map((v, i) => [`margin-${SIDES[i]}`, v]);
    }
    if (prop === 'border-radius') {
        return four(splitTop(value, '/')[0]).map((v, i) => [`border-${CORNERS[i]}-radius`, v]);
    }
    const side = (/^border(?:-(top|right|bottom|left))?$/).exec(prop);
    if (side) {
        const sides = side[1] ? [side[1]] : SIDES;
        if (value.startsWith('var(')) {
            return sides.map((s) => [`border-${s}`, `var:${value}`]);
        }
        let style = 'none';
        let width = 'medium';
        let color = 'currentcolor';
        if (value === '0') {
            width = '0';
        } else if (value !== 'none') {
            for (const tok of splitTop(value, ' ')) {
                if (BORDER_STYLES.has(tok)) {
                    style = tok;
                } else if ((/^(\d|\.\d|thin$|medium$|thick$)/).test(tok)) {
                    width = tok;
                } else {
                    color = tok;
                }
            }
        }
        return sides.map((s) => [`border-${s}`, `${width} ${style} ${color}`]);
    }
    const kind = (/^border-(width|style|color)$/).exec(prop);
    if (kind) {
        return four(value).map((v, i) => [`border-${SIDES[i]}`, `?${kind[1]}:${v}`]);
    }
    if (prop === 'background') {
        const color = splitTop(value, ' ').find((t) => (/^(var\(|rgba?\(|hsla?\(|#)/).test(t) || ['transparent', 'inherit', 'white', 'black', 'currentcolor', 'none'].includes(t.toLowerCase()));
        return [['background-color', color === 'none' || !color ? 'transparent' : color]];
    }
    return [[prop, value]];
}

// `rail` marks a winner from the 3b.4.5 / H0.5 rail block (not H0.4's descendant `:has(.ProductRail)` grid rules).
type Winner = {value: string; selector: string; rail: boolean};

const bundle = parseSheet(compileBundle());

function applied(el: Element, width: number): Record<string, Winner> {
    const won: Record<string, Winner & {spec: Spec; order: number; important: boolean}> = {};
    for (const entry of bundle) {
        if (!entry.media.every((m) => mediaMatches(m, width))) {
            continue;
        }
        let best: {text: string; spec: Spec} | undefined;
        for (const sel of entry.selectors) {
            let ok = false;
            try {
                ok = el.matches(sel.text);
            } catch {
                ok = false;
            }
            if (ok && (!best || cmpSpec(sel.spec, best.spec) > 0)) {
                best = sel;
            }
        }
        if (!best) {
            continue;
        }
        for (const d of entry.decls) {
            for (const [prop, value] of longhands(d.prop, d.value)) {
                const cur = won[prop];
                const beats = !cur || (d.important && !cur.important) ||
                    (d.important === cur.important && (cmpSpec(best.spec, cur.spec) > 0 || (cmpSpec(best.spec, cur.spec) === 0 && d.order >= cur.order)));
                if (beats) {
                    won[prop] = {value, selector: best.text, rail: best.text.includes(':has(> .ProductRail):not(.console__root)'), spec: best.spec, order: d.order, important: d.important};
                }
            }
        }
    }
    return won;
}

type Page = {rail?: 'shell' | 'none' | 'in-modal'; rhs?: 'closed' | 'open' | 'expanded'; product?: boolean; rootClass?: string};

function mountPage({rail = 'shell', rhs = 'closed', product = false, rootClass = 'channel-view'}: Page = {}) {
    const rootClasses = [rootClass, ...(rhs === 'closed' ? [] : ['rhs-open']), ...(rhs === 'expanded' ? ['rhs-open-expanded'] : [])];
    const center = product ? '<div class="product-wrapper" data-k="product-wrapper"></div>' : (
        '<div id="channel_view" class="channel-view" data-k="channel_view">' +
            '<div class="container-fluid channel-view-inner"><div class="app__content" data-k="app__content"></div></div>' +
        '</div>'
    );
    document.body.className = 'app__body';
    document.body.innerHTML =
        `<div id="root" class="${rootClasses.join(' ')}">` +
            '<header id="global-header"></header>' +
            '<div class="team-sidebar"></div>' +
            (rail === 'shell' ? '<div class="ProductRail"></div>' : '') +
            '<div class="main-wrapper" data-k="main-wrapper">' +
                '<div id="SidebarContainer" data-k="SidebarContainer">' +
                    '<div class="SidebarChannelGroup"><div class="SidebarChannelGroupHeader" data-k="header">' +
                        '<button class="SidebarChannelGroupHeader_groupButton" data-k="groupButton"></button></div>' +
                        '<ul class="NavGroupContent"><li class="SidebarChannel" data-k="row"><a class="SidebarLink" data-k="link"></a></li></ul>' +
                    '</div>' +
                '</div>' +
                center +
                '<div class="sidebar--right sidebar--right--width-holder" data-k="holder"></div>' +
                `<div id="sidebar-right" class="sidebar--right${rhs === 'expanded' ? ' sidebar--right--expanded' : ''}" data-k="sidebar-right"></div>` +
            '</div>' +
            (rail === 'in-modal' ? '<div class="modal"><div class="modal-body"><div class="ProductRail"></div></div></div>' : '') +
        '</div>';
}

function mountConsole() {
    document.body.className = 'app__body';
    document.body.innerHTML =
        '<div id="root" class="channel-view console__root">' +
            '<header id="global-header"></header>' +
            '<div class="ProductRail"></div>' +
            '<div class="main-wrapper" data-k="main-wrapper">' +
                '<div class="admin-sidebar" data-k="admin-sidebar"></div>' +
                '<div class="admin-console__wrapper" data-k="admin-wrapper"><div class="admin-console" data-k="admin-console"></div></div>' +
            '</div>' +
        '</div>';
}

const el = (k: string) => {
    const found = document.querySelector(`[data-k="${k}"]`) ?? document.getElementById(k);
    if (!found) {
        throw new Error(`${k} not mounted`);
    }
    return found;
};
const val = (k: string, prop: string, width: number) => applied(el(k), width)[prop]?.value;
const rootBg = (width: number) => applied(document.getElementById('root')!, width)['background-color']?.value;
const bodyBg = (width: number) => applied(document.body, width)['background-color']?.value;
const radius = (k: string, width: number) => CORNERS.map((c) => val(k, `border-${c}-radius`, width));
const border = (k: string, width: number) => SIDES.map((s) => val(k, `border-${s}`, width));

const R8 = CORNERS.map(() => 'var(--sp-radius-8)');
const CARD_BORDER = SIDES.map(() => '1px solid var(--sp-divider)');
const DESKTOP_WIDTHS = [1440, 1201, 1200, 1000, 769];

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
});

describe('3b.4.5 shell cards: applied values with the rail', () => {
    test('the bundle compiled and the jsdom engine supports :has(> ...)', () => {
        expect(bundle.length).toBeGreaterThan(1000);
        mountPage();
        expect(document.getElementById('root')!.matches('#root:has(> .ProductRail)')).toBe(true);
    });

    describe.each(DESKTOP_WIDTHS)('%ipx', (width) => {
        test('#root backdrop is --sp-app-bg; the body keeps --sidebar-header-bg', () => {
            mountPage();

            expect(rootBg(width)).toBe('var(--sp-app-bg)');
            expect(bodyBg(width)).toBe('var(--sidebar-header-bg)');
        });

        test.each([
            ['SidebarContainer', 'var(--sp-nav-bg)', false],
            ['channel_view', 'var(--sp-panel-bg)', false],
            ['product-wrapper', 'var(--sp-panel-bg)', true],
        ] as const)('%s is a card: radius 8, 1px divider border, %s', (k, bg, product) => {
            mountPage({product});

            expect(radius(k, width)).toEqual(R8);
            expect(border(k, width)).toEqual(CARD_BORDER);
            expect(val(k, 'background-color', width)).toBe(bg);
        });

        test.each(['open', 'expanded'] as const)('#sidebar-right (RHS %s) is a panel card', (rhs) => {
            mountPage({rhs});

            expect(radius('sidebar-right', width)).toEqual(R8);
            expect(border('sidebar-right', width)).toEqual(CARD_BORDER);
            expect(val('sidebar-right', 'background-color', width)).toBe('var(--sp-panel-bg)');
        });

        test('.app__content inside the centre card: radius 8 on the panel surface', () => {
            mountPage();

            expect(radius('app__content', width)).toEqual(R8);
            expect(val('app__content', 'background-color', width)).toBe('var(--sp-panel-bg)');
        });

        test('gaps: sidebar-to-centre and (RHS open) centre-to-RHS are --sp-space-4; closed RHS gets no rail gap', () => {
            mountPage({rhs: 'open'});
            expect(val('SidebarContainer', 'margin-right', width)).toBe('var(--sp-space-4)');
            expect(val('holder', 'margin-left', width)).toBe('var(--sp-space-4)');

            mountPage();
            const closed = applied(el('holder'), width)['margin-left'];
            expect(closed?.rail ?? false).toBe(false);
        });

        test('.main-wrapper edge inset is unchanged: 0 8px 8px 0', () => {
            mountPage();

            expect(SIDES.map((s) => val('main-wrapper', `margin-${s}`, width))).toEqual(['0', '8px', '8px', '0']);
        });

        test.each(['row', 'link', 'header', 'groupButton'])('%s stays 28px high', (k) => {
            mountPage();

            expect(val(k, 'height', width)).toBe('28px');
        });
    });
});

describe('3b.4.5 shell cards: rail vs no-rail cascade', () => {
    test.each([1440, 769, 768, 400])('no rail at %ipx: #root has no --sp-app-bg, the body keeps --sidebar-header-bg', (width) => {
        mountPage({rail: 'none'});

        expect(rootBg(width)).not.toBe('var(--sp-app-bg)');
        expect(bodyBg(width)).toBe('var(--sidebar-header-bg)');
    });

    test.each([1440, 1000, 769])('no rail at %ipx: no sidebar/RHS card, but the global #channel_view and .app__content cards apply', (width) => {
        mountPage({rail: 'none', rhs: 'open'});

        expect(val('SidebarContainer', 'background-color', width)).not.toBe('var(--sp-nav-bg)');
        expect(border('SidebarContainer', width)).not.toEqual(CARD_BORDER);
        expect(val('SidebarContainer', 'margin-right', width)).not.toBe('var(--sp-space-4)');
        expect(val('holder', 'margin-left', width)).not.toBe('var(--sp-space-4)');

        // The RHS's own surface (layout/_sidebar-right.scss, 3b.4.10) may be the panel token; the rail card must not win.
        expect(applied(el('sidebar-right'), width)['background-color']?.rail ?? false).toBe(false);
        expect(border('sidebar-right', width)).not.toEqual(CARD_BORDER);

        // Global (non-rail) rules: §8.8 puts the #channel_view card in range for every layout.
        expect(radius('channel_view', width)).toEqual(R8);
        expect(val('channel_view', 'background-color', width)).toBe('var(--sp-panel-bg)');
        expect(applied(el('channel_view'), width)['background-color'].selector).toBe('#channel_view.channel-view');
        expect(radius('app__content', width)).toEqual(R8);
        expect(val('app__content', 'background-color', width)).toBe('var(--sp-panel-bg)');
    });

    test('no rail at 768px: the mobile rule keeps the centre square; the surface is the panel token', () => {
        mountPage({rail: 'none'});

        expect(radius('channel_view', 768)).toEqual(['0', '0', '0', '0']);
        expect(val('channel_view', 'background-color', 768)).toBe('var(--sp-panel-bg)');
    });

    test.each([768, 400])('rail at %ipx (mobile): the backdrop applies but no card rule wins', (width) => {
        mountPage({rhs: 'open'});

        expect(rootBg(width)).toBe('var(--sp-app-bg)');
        const cardWins = ['SidebarContainer', 'channel_view', 'holder', 'sidebar-right'].flatMap((k) =>
            Object.entries(applied(el(k), width)).filter(([, w]) => w.rail).map(([p, w]) => `${k} ${p} <- ${w.selector}`));
        expect(cardWins).toEqual([]);
    });

    test('a .ProductRail that is not a #root child (in a modal) turns neither the backdrop nor the cards on', () => {
        mountPage({rail: 'in-modal'});

        expect(rootBg(1440)).not.toBe('var(--sp-app-bg)');
        expect(val('SidebarContainer', 'background-color', 1440)).not.toBe('var(--sp-nav-bg)');
    });

    test.each([1440, 1000, 769, 768])('System Console with a rail at %ipx: no backdrop, no card, body bg kept', (width) => {
        mountConsole();

        expect(rootBg(width)).not.toBe('var(--sp-app-bg)');
        expect(bodyBg(width)).toBe('var(--sidebar-header-bg)');
        const leaks = ['main-wrapper', 'admin-sidebar', 'admin-wrapper', 'admin-console'].flatMap((k) =>
            Object.entries(applied(el(k), width)).filter(([, w]) => w.rail).map(([p, w]) => `${k} ${p}=${w.value} <- ${w.selector}`));
        expect(leaks).toEqual([]);
    });

    test('only the bare body rule in _structure.scss gives body the --sp-app-bg backdrop (3b.7.4, bare routes)', () => {
        const bodyRules = bundle.filter((e) => e.selectors.some((s) => (/^body\b[^ ]*$/).test(s.text)) && e.decls.some((d) => d.value.includes('--sp-app-bg')));

        expect(bodyRules.map((e) => e.selectors.map((s) => s.text))).toEqual([['body']]);
    });
});
