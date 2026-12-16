// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';

// Edge cases for the Huly panel rules (#root:has(.ProductRail) inside the 769px media query of
// sass/base/_structure.scss). Unlike structure_panels.test.ts, these tests resolve the APPLIED value of each
// property on a realistic DOM: every rule of the whole app stylesheet (sass/styles.scss) plus the component
// stylesheets that style the same elements, matched with jsdom and ranked by !important, specificity and
// source order, at 1440, 1000, 769 and 768px.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const structurePath = path.join(sassDir, 'base', '_structure.scss');

// The repo's first commit: the no-rail and mobile results must match this version, not HEAD.

// Component stylesheets (imported by their components, not by styles.scss) that style the same elements.
const COMPONENT_SCSS = [
    'components/product_rail/product_rail.scss',
    'components/app_bar/app_bar.scss',
    'components/drafts/drafts_link/drafts_link.scss',
    'components/recaps_link/recaps_link.scss',
    'components/threading/global_threads_link/global_threads_link.scss',
    'components/threading/global_threads/global_threads.scss',
    'components/sidebar/sidebar_channel/channel_pencil_icon/channel_pencil_icon.scss',
];

function loadSass() {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass.node.js not found');
    }
    return require(entry);
}

function compile(source: string, file: string): string {
    const sass = loadSass();
    return sass.compileString(source, {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${file.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
}

function compileFile(file: string): string {
    return compile(fs.readFileSync(file, 'utf8'), file);
}

// The whole app stylesheet, without the two `~` vendor imports (bootstrap, font-awesome) that sass cannot
// resolve; neither styles the shell elements under test with an id.
const stylesPath = path.join(sassDir, 'styles.scss');
const bundleCss = compile(fs.readFileSync(stylesPath, 'utf8').replace(/@import '~[^']+';/g, ''), stylesPath) + '\n' +
    COMPONENT_SCSS.map((f) => compileFile(path.join(srcDir, f))).join('\n');
const structureCss = compileFile(structurePath);
const rootStructureCss = compile(fs.readFileSync(path.join(__dirname, '__fixtures__', 'structure_root.scss.txt'), 'utf8'), structurePath);

// ---- specificity (same algorithm as structure_shell.test.ts) ------------------------------------------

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
    const ident = /^-?[_a-zA-Z\\][-_a-zA-Z0-9\\]*/;
    while (i < sel.length) {
        const ch = sel[i];
        if (ch === '#') {
            const m = ident.exec(sel.slice(i + 1));
            spec = addSpec(spec, [1, 0, 0]);
            i += 1 + (m ? m[0].length : 0);
        } else if (ch === '.') {
            const m = ident.exec(sel.slice(i + 1));
            spec = addSpec(spec, [0, 1, 0]);
            i += 1 + (m ? m[0].length : 0);
        } else if (ch === '[') {
            spec = addSpec(spec, [0, 1, 0]);
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':' && sel[i + 1] === ':') {
            const m = ident.exec(sel.slice(i + 2));
            spec = addSpec(spec, [0, 0, 1]);
            i += 2 + (m ? m[0].length : 0);
            if (sel[i] === '(') {
                i = readParen(sel, i)[1];
            }
        } else if (ch === ':') {
            const m = ident.exec(sel.slice(i + 1));
            const name = m ? m[0].toLowerCase() : '';
            i += 1 + name.length;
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
            const m = ident.exec(sel.slice(i));
            spec = addSpec(spec, [0, 0, 1]);
            i += m ? m[0].length : 1;
        } else {
            i++;
        }
    }
    return spec;
}

// ---- stylesheet model ------------------------------------------------------------------------------------

type Decl = {prop: string; value: string; important: boolean; order: number};
type Selector = {text: string; spec: Specificity; ids: string[]; classes: string[]};
type Entry = {selectors: Selector[]; media: string[]; decls: Decl[]; panel: boolean};

// The ids and classes the rightmost compound of a selector requires, outside any parentheses: a cheap
// necessary condition, so most rules are skipped before jsdom matches them.
function rightmostRequirements(sel: string): {ids: string[]; classes: string[]} {
    const parts = splitTopLevel(sel.replace(/([>+~])/g, ' $1 '), ' ').filter((p) => !['>', '+', '~'].includes(p));
    let last = parts[parts.length - 1] || '';
    last = last.replace(/\([^()]*(\([^()]*\))*[^()]*\)/g, '').replace(/::?[-a-zA-Z]+/g, '');
    return {
        ids: [...last.matchAll(/#(-?[_a-zA-Z][-_a-zA-Z0-9]*)/g)].map((m) => m[1]),
        classes: [...last.matchAll(/\.(-?[_a-zA-Z][-_a-zA-Z0-9]*)/g)].map((m) => m[1]),
    };
}

function enclosing(rule: Rule): {media: string[]; skip: boolean} {
    const media: string[] = [];
    let skip = false;
    let node: Container | undefined = rule.parent as Container | undefined;
    while (node && node.type !== 'root') {
        if (node.type === 'atrule') {
            const at = node as AtRule;
            if (at.name === 'media') {
                media.push(at.params);
            } else if (at.name.endsWith('keyframes')) {
                skip = true;
            }
        }
        node = node.parent as Container | undefined;
    }
    return {media, skip};
}

// A rule is one of the H0.5 panel rules when it names the rail with a descendant :has (not H0.4's
// child :has(> .ProductRail)) and sits in the desktop media query.
const isPanelSelector = (s: string) => s.includes(':has(> .ProductRail):not(.console__root)');

function parseSheet(css: string): Entry[] {
    const out: Entry[] = [];
    let order = 0;
    postcss.parse(css).walkRules((rule) => {
        const {media, skip} = enclosing(rule);
        if (skip) {
            return;
        }
        const decls: Decl[] = [];
        rule.each((node) => {
            if (node.type === 'decl') {
                decls.push({prop: node.prop.toLowerCase(), value: node.value.replace(/\s+/g, ' ').trim(), important: Boolean(node.important), order: ++order});
            }
        });
        if (!decls.length) {
            return;
        }
        const selectors = rule.selectors.map((text) => {
            const t = text.replace(/\s+/g, ' ').trim();
            return {text: t, spec: specificity(t), ...rightmostRequirements(t)};
        });
        const panel = media.some((m) => m.includes('(min-width: 769px)')) && selectors.some((s) => isPanelSelector(s.text));
        out.push({selectors, media, decls, panel});
    });
    return out;
}

function mediaMatches(params: string, width: number): boolean {
    return params.split(',').some((query) => {
        const q = query.trim().toLowerCase();
        if ((/\bprint\b|\bnot\b/).test(q)) {
            return false;
        }
        const features = q.match(/\([^)]*\)/g) || [];
        return features.every((f) => {
            const m = (/^\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)$/).exec(f);
            if (!m) {
                // Height, orientation, pointer, reduced motion, ...: not part of a plain desktop window.
                return false;
            }
            return m[1] === 'min' ? width >= Number(m[2]) : width <= Number(m[2]);
        });
    });
}

// ---- cascade ---------------------------------------------------------------------------------------------

type Winner = {value: string; selector: string; spec: Specificity; order: number; important: boolean; panel: boolean};
type Applied = Record<string, Winner>;

const SIDES = ['top', 'right', 'bottom', 'left'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
const BORDER_STYLES = new Set(['none', 'hidden', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset']);

function fourValues(value: string): string[] {
    const v = splitTopLevel(value, ' ');
    if (v.length === 1) {
        return [v[0], v[0], v[0], v[0]];
    }
    if (v.length === 2) {
        return [v[0], v[1], v[0], v[1]];
    }
    if (v.length === 3) {
        return [v[0], v[1], v[2], v[1]];
    }
    return v.slice(0, 4);
}

function borderParts(value: string): {width: string; style: string; color: string} {
    const parts = {width: 'medium', style: 'none', color: 'currentcolor'};
    if (value === 'none' || value === '0') {
        return value === '0' ? {...parts, width: '0'} : parts;
    }
    for (const tok of splitTopLevel(value, ' ')) {
        if (BORDER_STYLES.has(tok)) {
            parts.style = tok;
        } else if ((/^(\d|\.\d|thin$|medium$|thick$)/).test(tok)) {
            parts.width = tok;
        } else {
            parts.color = tok;
        }
    }
    return parts;
}

// Shorthands are expanded to the longhands the tests read. A `var()` that stands for a whole shorthand
// (e.g. `border: var(--border-light)`) is kept as the value of every longhand, prefixed with `var:`.
function longhands(prop: string, value: string): Array<[string, string]> {
    if (prop === 'margin' || prop === 'padding') {
        return fourValues(value).map((v, i) => [`${prop}-${SIDES[i]}`, v]);
    }
    if (prop === 'overflow') {
        const v = splitTopLevel(value, ' ');
        return [['overflow-x', v[0]], ['overflow-y', v[1] ?? v[0]]];
    }
    if (prop === 'border-radius') {
        return fourValues(splitTopLevel(value, '/')[0]).map((v, i) => [`border-${CORNERS[i]}-radius`, v]);
    }
    const borderSide = (/^border(?:-(top|right|bottom|left))?$/).exec(prop);
    if (borderSide) {
        const sides = borderSide[1] ? [borderSide[1]] : SIDES;
        if (value.startsWith('var(')) {
            return sides.flatMap((s) => ['width', 'style', 'color'].map((k) => [`border-${s}-${k}`, `var:${value}`] as [string, string]));
        }
        const p = borderParts(value);
        return sides.flatMap((s) => [[`border-${s}-width`, p.width], [`border-${s}-style`, p.style], [`border-${s}-color`, p.color]] as Array<[string, string]>);
    }
    const borderKind = (/^border-(width|style|color)$/).exec(prop);
    if (borderKind) {
        return fourValues(value).map((v, i) => [`border-${SIDES[i]}-${borderKind[1]}`, v]);
    }
    if (prop === 'background') {
        const toks = splitTopLevel(value, ' ').filter((t) => !t.startsWith('url(') && !(/gradient\(/).test(t));
        const color = toks.find((t) => (/^(var\(|rgba?\(|hsla?\(|#)/).test(t) || ['transparent', 'inherit', 'white', 'black', 'currentcolor'].includes(t.toLowerCase()));
        return [['background-color', color ?? 'transparent']];
    }
    return [[prop, value]];
}

function applied(entries: Entry[], el: Element, width: number): Applied {
    const winners: Applied = {};
    const classes = new Set(Array.from(el.classList));
    for (const entry of entries) {
        if (!entry.media.every((m) => mediaMatches(m, width))) {
            continue;
        }
        let best: Selector | undefined;
        for (const sel of entry.selectors) {
            if (sel.ids.some((id) => id !== el.id) || sel.classes.some((c) => !classes.has(c))) {
                continue;
            }
            let ok = false;
            try {
                ok = el.matches(sel.text);
            } catch {
                ok = false;
            }
            if (ok && (!best || compareSpec(sel.spec, best.spec) > 0)) {
                best = sel;
            }
        }
        if (!best) {
            continue;
        }
        for (const d of entry.decls) {
            for (const [prop, value] of longhands(d.prop, d.value)) {
                const cur = winners[prop];
                const beats = !cur ||
                    (d.important && !cur.important) ||
                    (d.important === cur.important && (compareSpec(best.spec, cur.spec) > 0 || (compareSpec(best.spec, cur.spec) === 0 && d.order >= cur.order)));
                if (beats) {
                    winners[prop] = {value, selector: best.text, spec: best.spec, order: d.order, important: d.important, panel: entry.panel};
                }
            }
        }
    }
    return winners;
}

const bundle = parseSheet(bundleCss);
const structure = parseSheet(structureCss);
const rootStructure = parseSheet(rootStructureCss);

// ---- realistic DOM ---------------------------------------------------------------------------------------

type Page = {
    rail?: 'shell' | 'none' | 'in-channel-view' | 'in-modal';
    rootClass?: string;
    rhs?: 'closed' | 'open' | 'expanded';
    appBar?: boolean;
    teamSidebar?: boolean;
    product?: boolean;
};

function mountPage({rail = 'shell', rootClass = 'channel-view', rhs = 'closed', appBar = false, teamSidebar = true, product = false}: Page = {}) {
    const rootClasses = [rootClass];
    if (rhs !== 'closed') {
        rootClasses.push('rhs-open');
    }
    if (rhs === 'expanded') {
        rootClasses.push('rhs-open-expanded');
    }
    const railIn = (where: string) => (rail === where ? '<div class="ProductRail"></div>' : '');
    const center = product ? '<div class="product-wrapper"></div>' : (
        '<div id="channel_view" class="channel-view" data-k="channel_view">' +
            railIn('in-channel-view') +
            '<div class="container-fluid channel-view-inner"></div>' +
        '</div>'
    );
    document.body.className = 'app__body';
    document.body.innerHTML =
        `<div id="root" class="${rootClasses.join(' ')}">` +
            '<header id="global-header"></header>' +
            (teamSidebar ? '<div class="team-sidebar"></div>' : '') +
            railIn('shell') +
            '<div class="main-wrapper" data-k="main-wrapper">' +
                '<div id="SidebarContainer" data-k="SidebarContainer">' +
                    '<div id="lhsNavigator" class="a11y__region">' +
                        '<div id="sidebar-left" class="SidebarNavContainer a11y__region">' +
                            '<div class="SidebarChannelGroup a11y__section">' +
                                '<div class="SidebarChannelGroupHeader" data-k="header">' +
                                    '<button class="SidebarChannelGroupHeader_groupButton" data-k="groupButton">' +
                                        '<i class="icon icon-chevron-down"></i>' +
                                        '<div class="SidebarChannelGroupHeader_text" data-k="headerText">Channels</div>' +
                                    '</button>' +
                                '</div>' +
                                '<div class="SidebarChannelGroup_content">' +
                                    '<ul class="NavGroupContent">' +
                                        '<li class="SidebarChannel expanded" data-k="row">' +
                                            '<a class="SidebarLink" id="sidebarItem_town-square" data-k="link">' +
                                                '<i class="icon icon-globe"></i>' +
                                                '<div class="SidebarChannelLinkLabel_wrapper">' +
                                                    '<span class="SidebarChannelLinkLabel" data-k="label">Town Square</span>' +
                                                '</div>' +
                                            '</a>' +
                                        '</li>' +
                                    '</ul>' +
                                '</div>' +
                            '</div>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
                center +
                '<div class="sidebar--right sidebar--right--width-holder" data-k="holder"></div>' +
                `<div id="sidebar-right" class="sidebar--right${rhs === 'expanded' ? ' sidebar--right--expanded' : ''}" data-k="sidebar-right">` +
                    '<div class="sidebar-right-container"></div>' +
                '</div>' +
            '</div>' +
            (appBar ? '<div class="app-bar"></div>' : '') +
            (rail === 'in-modal' ? '<div class="modal"><div class="modal-body"><div class="ProductRail"></div></div></div>' : '') +
        '</div>';
}

const el = (k: string) => document.querySelector(`[data-k="${k}"]`) ?? document.querySelector(`.${k}`)!;
const value = (a: Applied, prop: string) => a[prop]?.value;

const card = (a: Applied) => ({
    overflow: [value(a, 'overflow-x'), value(a, 'overflow-y')],
    border: SIDES.map((s) => [value(a, `border-${s}-width`), value(a, `border-${s}-style`), value(a, `border-${s}-color`)].join(' ')),
    radius: CORNERS.map((c) => value(a, `border-${c}-radius`)),
});

const CARD = {
    overflow: ['hidden', 'hidden'],
    border: SIDES.map(() => '1px solid var(--sp-divider)'),
    radius: CORNERS.map(() => 'var(--sp-radius-8)'),
};

const DESKTOP_WIDTHS = [1440, 1000, 769];
const ALL_WIDTHS = [1440, 1000, 769, 768];
const PANELS = ['SidebarContainer', 'channel_view', 'product-wrapper', 'sidebar-right'];

function panelEl(k: string) {
    return k === 'product-wrapper' ? document.querySelector('.product-wrapper')! : el(k);
}

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
});

// ---- tests -----------------------------------------------------------------------------------------------

describe('structure panels (applied values on a realistic page)', () => {
    test('the stylesheets compile and the panel rules are present in the bundle', () => {
        expect(bundle.length).toBeGreaterThan(1000);
        expect(bundle.some((e) => e.panel)).toBe(true);
    });

    test('--sp-radius-8 resolves to 8px and --sp-space-4 to 4px', () => {
        const tokens = fs.readFileSync(path.join(sassDir, 'base', '_sp_tokens.scss'), 'utf8');

        expect(tokens).toMatch(/--sp-radius-8:\s*8px;/);
        expect(tokens).toMatch(/--sp-space-4:\s*4px;/);
    });

    describe.each(DESKTOP_WIDTHS)('rail shown, %ipx', (width) => {
        test('.main-wrapper is transparent, borderless, square, inset 0 8px 8px 0 (no app bar)', () => {
            mountPage();
            const a = applied(bundle, el('main-wrapper'), width);

            expect(value(a, 'background-color')).toBe('transparent');
            expect(card(a).border.every((b) => b.split(' ')[1] === 'none')).toBe(true);
            expect(card(a).radius).toEqual(['0', '0', '0', '0']);
            expect(SIDES.map((s) => value(a, `margin-${s}`))).toEqual(['0', '8px', '8px', '0']);
        });

        // Finding candidate: `#root:has(.app-bar) .main-wrapper {margin-right: 0}` has the same specificity as
        // the panel rule and comes later, so with the app bar shown the right inset is 0, not 8px.
        test('.main-wrapper keeps the 8px right inset when the app bar is shown', () => {
            mountPage({appBar: true});
            const a = applied(bundle, el('main-wrapper'), width);

            expect(SIDES.map((s) => value(a, `margin-${s}`))).toEqual(['0', '8px', '8px', '0']);
        });

        // #SidebarContainer stays visible (the resize divider is not clipped) and .product-wrapper keeps upstream's auto.
        const PANEL_OVERFLOW: Record<string, Array<string | undefined>> = {SidebarContainer: ['visible', undefined], 'product-wrapper': ['auto', 'auto']};

        test.each(PANELS)('%s is an 8px card: 1px translucent border, no overflow change', (k) => {
            mountPage({product: k === 'product-wrapper', rhs: k === 'sidebar-right' ? 'open' : 'closed'});
            const a = applied(bundle, panelEl(k), width);
            const overflow = PANEL_OVERFLOW[k] ?? ['hidden', 'hidden'];

            expect(card(a)).toEqual({...CARD, overflow});
        });

        test('#SidebarContainer has a --sp-space-4 right margin', () => {
            mountPage();

            expect(value(applied(bundle, el('SidebarContainer'), width), 'margin-right')).toBe('var(--sp-space-4)');
        });

        test('the width holder gets a --sp-space-4 left margin only while the RHS is open', () => {
            mountPage({rhs: 'open'});
            expect(value(applied(bundle, el('holder'), width), 'margin-left')).toBe('var(--sp-space-4)');

            mountPage({rhs: 'closed'});
            const closed = applied(bundle, el('holder'), width);
            expect(closed['margin-left']?.panel ?? false).toBe(false);
        });

        test.each(['channel_view', 'product-wrapper', 'sidebar-right'])('%s uses the panel surface', (k) => {
            mountPage({product: k === 'product-wrapper', rhs: k === 'sidebar-right' ? 'open' : 'closed'});

            expect(value(applied(bundle, panelEl(k), width), 'background-color')).toBe('var(--sp-panel-bg)');
        });

        test('#SidebarContainer uses the nav surface', () => {
            mountPage();

            expect(value(applied(bundle, el('SidebarContainer'), width), 'background-color')).toBe('var(--sp-nav-bg)');
        });

        test('channel links are 28px with 13px text, beating `#SidebarContainer .SidebarChannel .SidebarLink` (32px/14px)', () => {
            mountPage();
            const a = applied(bundle, el('link'), width);

            expect(value(a, 'height')).toBe('28px');
            expect(value(a, 'font-size')).toBe('13px');
            expect(a.height.panel).toBe(true);

            // The label inherits the link's size: no rule sets its own font-size.
            expect(applied(bundle, el('label'), width)['font-size']).toBeUndefined();
        });

        // Finding candidate: the <li class="SidebarChannel"> row keeps `height: 32px` from
        // `#SidebarContainer .SidebarChannel`, so the row pitch stays 32px with a 28px link inside it.
        test('the channel row itself (li.SidebarChannel) is 28px high', () => {
            mountPage();

            expect(value(applied(bundle, el('row'), width), 'height')).toBe('28px');
        });

        test('section headers and their buttons are 28px with 11px uppercase text', () => {
            mountPage();
            const header = applied(bundle, el('header'), width);
            const button = applied(bundle, el('groupButton'), width);

            expect(value(header, 'height')).toBe('28px');
            expect(value(header, 'font-size')).toBe('11px');
            expect(value(header, 'text-transform')).toBe('uppercase');
            expect(value(button, 'height')).toBe('28px');
            expect(value(button, 'font-size')).toBe('11px');
            expect(value(button, 'text-transform')).toBe('uppercase');

            // The header text inherits from the button: nothing sets a font-size on it.
            expect(applied(bundle, el('headerText'), width)['font-size']).toBeUndefined();
        });
    });

    describe('RHS expanded', () => {
        test.each([1440, 1000, 769])('#sidebar-right keeps its border and overflow at %ipx', (width) => {
            mountPage({rhs: 'expanded'});
            const c = card(applied(bundle, el('sidebar-right'), width));

            expect(c.border).toEqual(CARD.border);
            expect(c.overflow).toEqual(CARD.overflow);
        });

        // Finding candidate: in 768-1200px `#root.rhs-open-expanded #sidebar-right {border-radius: var(--radius-l)}`
        // ties on specificity with the panel rule and comes later, so the expanded RHS is 12px-round, not 8px.
        test.each([1440, 1000, 769])('#sidebar-right keeps the 8px radius at %ipx', (width) => {
            mountPage({rhs: 'expanded'});

            expect(card(applied(bundle, el('sidebar-right'), width)).radius).toEqual(CARD.radius);
        });
    });

    describe('a .ProductRail that is not a #root child', () => {
        // The panel rules use the same direct-child :has as H0.4's grid, so both stay off.
        test.each(['in-channel-view', 'in-modal'] as const)('a .ProductRail %s (not a #root child) leaves the panel look off', (rail) => {
            mountPage({rail});

            expect(card(applied(bundle, el('channel_view'), 1440)).border).not.toEqual(CARD.border);
            expect(value(applied(bundle, el('main-wrapper'), 1440), 'background-color')).not.toBe('transparent');
            expect(document.getElementById('root')!.matches('#root:has(> .ProductRail)')).toBe(false);
        });
    });

    describe('mobile and no rail match the root commit', () => {
        const PROPS = [
            'overflow-x', 'overflow-y', 'background-color', 'height', 'font-size',
            ...SIDES.flatMap((s) => [`margin-${s}`, `border-${s}-width`, `border-${s}-style`, `border-${s}-color`]),
            ...CORNERS.map((c) => `border-${c}-radius`),
        ];
        const TARGETS = ['main-wrapper', 'SidebarContainer', 'channel_view', 'holder', 'sidebar-right', 'link', 'row', 'header', 'groupButton'];
        const snapshot = (entries: Entry[], width: number) => Object.fromEntries(TARGETS.map((k) => {
            const a = applied(entries, el(k), width);
            return [k, Object.fromEntries(PROPS.map((p) => [p, value(a, p) ?? null]))];
        }));

        // 3b.4.5 (plan §8.8) restyles the global `#channel_view.channel-view` card for every layout: radius 8 and the
        // panel surface. Every other value must still match the root commit. At 768px the mobile rule keeps radius 0.
        const withChannelViewCard = (snap: ReturnType<typeof snapshot>, width: number) => {
            const cv: Record<string, string | null> = {...snap.channel_view, 'background-color': 'var(--sp-panel-bg)'};
            if (width > 768) {
                for (const c of CORNERS) {
                    cv[`border-${c}-radius`] = 'var(--sp-radius-8)';
                }
            }
            return {...snap, channel_view: cv};
        };

        test.each(ALL_WIDTHS.flatMap((w) => (['closed', 'open', 'expanded'] as const).map((rhs) => [w, rhs] as const)))('no rail at %ipx, RHS %s: _structure.scss gives the root-commit values, plus the 3b.4.5 #channel_view card', (width, rhs) => {
            mountPage({rail: 'none', rhs});

            expect(snapshot(structure, width)).toEqual(withChannelViewCard(snapshot(rootStructure, width), width));
        });

        test.each(['closed', 'open', 'expanded'] as const)('rail at 768px, RHS %s: no panel declaration wins anywhere', (rhs) => {
            mountPage({rhs});
            for (const k of TARGETS) {
                const a = applied(bundle, el(k), 768);
                const panelWins = Object.entries(a).filter(([, w]) => w.panel).map(([p, w]) => `${k} ${p} <- ${w.selector}`);

                expect(panelWins).toEqual([]);
            }
        });

        test('rail at 768px: the panel props get the values they had without the H0.5 block', () => {
            mountPage();

            // Same page, whole bundle, minus the panel rules: the 768px result must not change.
            expect(snapshot(bundle, 768)).toEqual(snapshot(bundle.filter((e) => !e.panel), 768));
        });

        test('rail at 769px: the panel rules do take over (lower boundary)', () => {
            mountPage();

            expect(snapshot(bundle, 769)).not.toEqual(snapshot(bundle.filter((e) => !e.panel), 769));
        });
    });

    describe('admin console', () => {
        const mountConsole = () => {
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
        };

        // With the rail rendered on the console page, any panel declaration that wins there is a leak.
        test.each(ALL_WIDTHS)('no panel declaration wins on the console page with a rail at %ipx', (width) => {
            mountConsole();
            const leaks = ['main-wrapper', 'admin-sidebar', 'admin-wrapper', 'admin-console'].flatMap((k) =>
                Object.entries(applied(bundle, el(k), width)).filter(([, w]) => w.panel).map(([p, w]) => `${k} ${p}=${w.value} <- ${w.selector}`));

            expect(leaks).toEqual([]);
        });
    });

    describe('no overflow change', () => {
        // The panel rules leave overflow as it is, except on #sidebar-right.
        test('#channel_view was already overflow: hidden before the panel rule', () => {
            mountPage();
            const before = applied(bundle.filter((e) => !e.panel), el('channel_view'), 1440);

            expect([value(before, 'overflow-x'), value(before, 'overflow-y')]).toEqual(['hidden', 'hidden']);
        });

        // ResizableLhs renders its drag divider inside #SidebarContainer at `right: -12px`
        // (components/resizable_sidebar/resizable_divider.tsx); it must not be clipped.
        test('#SidebarContainer stays overflow-x: visible (the LHS resize divider is not clipped)', () => {
            mountPage();
            const before = applied(bundle.filter((e) => !e.panel), el('SidebarContainer'), 1440);
            const after = applied(bundle, el('SidebarContainer'), 1440);

            expect(value(before, 'overflow-x')).toBe('visible');
            expect(value(after, 'overflow-x')).toBe('visible');
        });

        test('.product-wrapper keeps overflow: auto (products relying on it still scroll)', () => {
            mountPage({product: true});
            const pw = document.querySelector('.product-wrapper')!;
            const before = applied(bundle.filter((e) => !e.panel), pw, 1440);
            const after = applied(bundle, pw, 1440);

            expect(value(before, 'overflow-y')).toBe('auto');
            expect(value(after, 'overflow-y')).toBe('auto');
        });
    });
});
