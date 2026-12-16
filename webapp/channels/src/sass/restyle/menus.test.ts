// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.4.14: menus and autocomplete (docs/plans/phase-3b-restyle.md §2 row 3b.4.14, §1, §8).
// The five scss files are compiled and checked as compiled CSS. The state tests build a DOM in jsdom,
// pick every compiled rule whose selector matches (element.matches) and resolve the cascade by
// !important, specificity and source order. jsdom has no real :hover/:focus/:active, so those
// pseudo-classes are rewritten to .is-hover/.is-focus/.is-active classes (same specificity).

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');

const FILES = {
    muiMenu: path.join(srcDir, 'components', 'menu', 'menu.scss'),
    widgetMenu: path.join(srcDir, 'components', 'widgets', 'menu', 'menu.scss'),
    menuItem: path.join(srcDir, 'components', 'widgets', 'menu', 'menu_items', 'menu_item.scss'),
    dropdown: path.join(srcDir, 'sass', 'components', '_dropdown.scss'),
    suggestion: path.join(srcDir, 'sass', 'components', '_suggestion-list.scss'),
    menuHeader: path.join(srcDir, 'components', 'widgets', 'menu', 'menu_header.scss'),
    menuGroup: path.join(srcDir, 'components', 'widgets', 'menu', 'menu_group.scss'),
};
type FileKey = keyof typeof FILES;

const css = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, compileScss(f)])) as Record<FileKey, string>;

const PAPER = '.MuiPopover-root.MuiModal-root.menu_menuStyled .MuiPaper-root';
const SUBMENU_PAPER = '.MuiPopover-root.MuiModal-root.menu_menuStyled.AsSubMenu .MuiPaper-root';
const COMPASS_PAPER = '.MuiPopover-root.MuiModal-root.menu_menuStyled.menu_menuStyled--compass .MuiPaper-root';
const DANGER_ACTIVE = '.MenuItem__dangerous:is(:hover, :active, :focus):not(.disabled)';
const ITEM_TAGS = ['div', 'button', 'a'];
const item = (suffix = '') => ITEM_TAGS.map((t) => `.Menu .MenuItem > ${t}${suffix}`);

// Last value per property across every rule whose selector list contains `selector` (outside at-rules).
function resolved(file: FileKey, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css[file], selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

const CONTAINER = {
    padding: 'var(--sp-space-4)',
    'border-radius': 'var(--sp-radius-8)',
    'box-shadow': 'var(--sp-shadow-popup)',
};
const BORDER = '1px solid var(--sp-divider)';

const ITEM = {
    'min-height': 'var(--sp-control-height-32)',
    padding: '0 var(--sp-space-8)',
    'border-radius': 'var(--sp-radius-4)',
    color: 'var(--sp-text-caption)',
    transition: 'background-color var(--sp-duration) var(--sp-ease)',
};

describe('3b.4.14 compiled values per selector', () => {
    test('MUI paper: popup bg, 1px divider border, radius 8, popup shadow, padding 4', () => {
        expect(resolved('muiMenu', PAPER)).toMatchObject({...CONTAINER, border: BORDER, 'background-color': 'var(--sp-popup)'});
    });

    test('MUI submenu paper keeps the popup shadow (no elevation-5 / inset ring)', () => {
        expect(resolved('muiMenu', SUBMENU_PAPER)['box-shadow']).toBe('var(--sp-shadow-popup)');
    });

    test('.Menu .dropdown-menu: same container values', () => {
        const r = resolved('widgetMenu', '.Menu .dropdown-menu');
        expect(r).toMatchObject({...CONTAINER, 'background-color': 'var(--sp-popup)'});

        // Written "solid 1px"; order does not matter in the border shorthand.
        expect(r.border.split(/\s+/).sort()).toEqual(BORDER.split(/\s+/).sort());
    });

    test('global .dropdown-menu: same container values, caption text', () => {
        expect(resolved('dropdown', '.dropdown-menu')).toMatchObject({
            ...CONTAINER,
            border: BORDER,
            background: 'var(--sp-popup)',
            color: 'var(--sp-text-caption)',
        });
    });

    test.each(item())('menu item %s: height 32, padding 0 8, radius 4, caption, transition', (sel) => {
        const r = resolved('menuItem', sel);
        expect(r).toMatchObject(ITEM);
        expect(r['line-height']).toBe('var(--sp-control-height-32)');
    });

    test('menu item text size is 14 (set on .Menu .MenuItem)', () => {
        expect(resolved('menuItem', '.Menu .MenuItem')['font-size']).toBe('var(--sp-font-size-14)');
    });

    test.each(item(':hover:not(.disabled)'))('menu item hover %s uses --sp-popup-hover', (sel) => {
        expect(resolved('menuItem', sel)['background-color']).toBe('var(--sp-popup-hover)');
    });

    test('separators: .MenuItem__divider and #ChannelMenu-moveToDivider are 1px --sp-divider', () => {
        expect(resolved('menuItem', '.MenuItem__divider')['border-top']).toBe(BORDER);
        expect(resolved('widgetMenu', '.Menu #ChannelMenu-moveToDivider')).toMatchObject({height: '1px', background: 'var(--sp-divider)'});
    });

    test('.suggestion-list__content: same container values as the menu', () => {
        expect(resolved('suggestion', '.suggestion-list__content')).toMatchObject({
            ...CONTAINER,
            border: BORDER,
            'background-color': 'var(--sp-popup)',
        });
    });

    test('.suggestion-list__content: no padding longhand left to override the 4px shorthand', () => {
        const props = declsFor(css.suggestion, '.suggestion-list__content').map((d) => d.prop);
        expect(props.filter((p) => (/^padding-/).test(p))).toEqual([]);
    });

    test('.suggestion-list__item: same item values as the menu, 14 text', () => {
        expect(resolved('suggestion', '.suggestion-list__item')).toMatchObject({...ITEM, 'font-size': 'var(--sp-font-size-14)'});
    });

    test('.suggestion-list__item:hover uses --sp-popup-hover', () => {
        expect(resolved('suggestion', '.suggestion-list__item:hover')['background-color']).toBe('var(--sp-popup-hover)');
    });

    test('no .modal override re-pads the autocomplete item', () => {
        const hits: string[] = [];
        postcss.parse(css.suggestion).walkRules((rule) => {
            if (rule.selectors.some((s) => (/\.modal\b.*\.suggestion-list__item$/).test(s))) {
                rule.walkDecls((d) => {
                    if (d.prop.startsWith('padding')) {
                        hits.push(`${rule.selector} { ${d.prop}: ${d.value} }`);
                    }
                });
            }
        });
        expect(hits).toEqual([]);
    });

    test('.suggestion-list__divider (group header): 12/600 tertiary, padding 0 0 0 8', () => {
        expect(resolved('suggestion', '.suggestion-list__divider')).toMatchObject({
            'font-size': 'var(--sp-font-size-12)',
            'font-weight': '600',
            color: 'var(--sp-text-tertiary)',
            padding: '0 0 0 var(--sp-space-8)',
        });
    });

    test('.suggestion-list__divider::before separator line is 1px --sp-divider', () => {
        expect(resolved('suggestion', '.suggestion-list__divider::before')).toMatchObject({height: '1px', background: 'var(--sp-divider)'});
    });

    test('.suggestion--selected: background and status-badge bg both --sp-popup-hover', () => {
        expect(resolved('suggestion', '.app__body .suggestion--selected')).toMatchObject({
            '--status-badge-bg': 'var(--sp-popup-hover)',
            'background-color': 'var(--sp-popup-hover)',
        });
    });

    test('autocomplete container and item equal the menu values prop for prop', () => {
        const paper = resolved('muiMenu', PAPER);
        const content = resolved('suggestion', '.suggestion-list__content');
        for (const p of ['padding', 'border', 'border-radius', 'background-color', 'box-shadow']) {
            expect([p, content[p]]).toEqual([p, paper[p]]);
        }

        const menuItem: Record<string, string> = {...resolved('menuItem', '.Menu .MenuItem > button'), 'font-size': resolved('menuItem', '.Menu .MenuItem')['font-size']};
        const sugItem = resolved('suggestion', '.suggestion-list__item');
        for (const p of ['min-height', 'padding', 'border-radius', 'color', 'font-size', 'transition']) {
            expect([p, sugItem[p]]).toEqual([p, menuItem[p]]);
        }
        expect(resolved('suggestion', '.suggestion-list__item:hover')['background-color']).toBe(resolved('menuItem', '.Menu .MenuItem > button:hover:not(.disabled)')['background-color']);
    });
});

// ---- cascade in jsdom ---------------------------------------------------------------------------

type Spec = [number, number, number];

function skipIdent(s: string, i: number): number {
    let j = i;
    while (j < s.length && (/[\w-]/).test(s[j])) {
        j++;
    }
    return j;
}

function matchParen(s: string, open: number): number {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
    }
    return s.length - 1;
}

function splitTop(s: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
        } else if (s[i] === ',' && depth === 0) {
            out.push(s.slice(start, i));
            start = i + 1;
        }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim());
}

const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];
    let i = 0;
    while (i < sel.length) {
        const ch = sel[i];
        if (ch === '#') {
            sp[0]++;
            i = skipIdent(sel, i + 1);
        } else if (ch === '.') {
            sp[1]++;
            i = skipIdent(sel, i + 1);
        } else if (ch === '[') {
            sp[1]++;
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':') {
            if (sel[i + 1] === ':') {
                sp[2]++;
                i = skipIdent(sel, i + 2);
                continue;
            }
            const end = skipIdent(sel, i + 1);
            const name = sel.slice(i + 1, end);
            if (sel[end] === '(') {
                const close = matchParen(sel, end);
                if (name === 'is' || name === 'not' || name === 'has') {
                    const best = splitTop(sel.slice(end + 1, close)).map(specificity).sort(cmpSpec).pop() ?? [0, 0, 0];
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
        } else if ((/[a-zA-Z]/).test(ch)) {
            sp[2]++;
            i = skipIdent(sel, i);
        } else {
            i++;
        }
    }
    return sp;
}

const toStateClasses = (sel: string) => sel.
    replace(/:hover(?![\w-])/g, '.is-hover').
    replace(/:focus(?![\w-])/g, '.is-focus').
    replace(/:active(?![\w-])/g, '.is-active');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

function insideAtRule(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return true;
        }
    }
    return false;
}

type Hit = {selector: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

// Every declaration of `props` from rules that match `el`, in cascade order (winner last).
function cascade(source: string, el: Element, props: string[]): Hit[] {
    const hits: Hit[] = [];
    let order = 0;
    postcss.parse(source).walkRules((rule) => {
        if (insideAtRule(rule)) {
            return;
        }
        const matching = rule.selectors.map(toStateClasses).filter((s) => safeMatches(el, s));
        if (!matching.length) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        rule.walkDecls((d) => {
            if (d.parent === rule && props.includes(d.prop)) {
                hits.push({selector: rule.selector, prop: d.prop, value: d.value, important: Boolean(d.important), spec, order: order++});
            }
        });
    });
    return hits.sort((x, y) => (Number(x.important) - Number(y.important)) || cmpSpec(x.spec, y.spec) || (x.order - y.order));
}

const winner = (source: string, el: Element, props: string[]) => cascade(source, el, props).pop();

function mount(html: string, pick: string): Element {
    document.body.innerHTML = html;
    const el = document.querySelector(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

const menuItemHtml = (tag: string, cls: string) =>
    `<div class="Menu"><ul class="dropdown-menu"><li class="MenuItem"><${tag} id="it" class="${cls}"><i class="icon icon-trash"></i><span>Delete</span></${tag}></li></ul></div>`;

const BG = ['background', 'background-color'];

describe('3b.4.14 no double inset', () => {
    test('inner ul of .Menu .dropdown-menu has padding 0', () => {
        expect(resolved('widgetMenu', '.Menu .dropdown-menu ul').padding).toBe('0');
        const ul = mount('<div class="Menu"><div class="dropdown-menu"><ul id="u"></ul></div></div>', '#u');
        expect(winner(css.widgetMenu, ul, ['padding'])?.value).toBe('0');
    });

    test('compass paper resets padding and border; the plain paper keeps them', () => {
        const html = (extra: string) => `<div class="MuiPopover-root MuiModal-root menu_menuStyled ${extra}"><div id="p" class="MuiPaper-root"></div></div>`;

        const compass = mount(html('menu_menuStyled--compass'), '#p');
        expect(winner(css.muiMenu, compass, ['padding'])?.value).toBe('0');
        expect(winner(css.muiMenu, compass, ['border'])?.value).toBe('none');
        expect(winner(css.muiMenu, compass, ['background-color'])?.value).toBe('transparent');
        expect(winner(css.muiMenu, compass, ['box-shadow'])?.value).toBe('none');

        const plain = mount(html(''), '#p');
        expect(winner(css.muiMenu, plain, ['padding'])?.value).toBe('var(--sp-space-4)');
        expect(winner(css.muiMenu, plain, ['border'])?.value).toBe(BORDER);

        // A compass submenu still gets no paper padding/border/shadow.
        const compassSub = mount(html('menu_menuStyled--compass AsSubMenu'), '#p');
        expect(winner(css.muiMenu, compassSub, ['padding'])?.value).toBe('0');
        expect(winner(css.muiMenu, compassSub, ['border'])?.value).toBe('none');
        expect(winner(css.muiMenu, compassSub, ['box-shadow'])?.value).toBe('none');
    });

    test('compass reset declarations are in the compass rule itself', () => {
        expect(resolved('muiMenu', COMPASS_PAPER)).toMatchObject({padding: '0', border: 'none'});
    });
});

describe('3b.4.14 dangerous item', () => {
    const states = ['', 'is-hover', 'is-focus', 'is-active'];

    test.each(ITEM_TAGS.flatMap((t) => states.map((s) => [t, s])))('<%s> state "%s": text and icon stay --error-text', (tag, state) => {
        const el = mount(menuItemHtml(tag, `MenuItem__dangerous ${state}`), '#it');
        expect(winner(css.menuItem, el, ['color'])?.value).toBe('var(--error-text)');
        const icon = el.querySelector('i') as Element;
        const iconColor = winner(css.menuItem, icon, ['color']);
        expect(iconColor?.value).toBe('var(--error-text)');
        expect(iconColor?.important).toBe(true);
    });

    test.each(ITEM_TAGS.flatMap((t) => ['is-hover', 'is-focus', 'is-active'].map((s) => [t, s])))('<%s> state "%s": bg is --sp-popup-hover, not a solid fill', (tag, state) => {
        const el = mount(menuItemHtml(tag, `MenuItem__dangerous ${state}`), '#it');
        const bg = winner(css.menuItem, el, BG);
        expect(bg?.value).toBe('var(--sp-popup-hover)');

        // The dangerous :is() rule must be the one that wins, not the plain hover rule.
        expect(bg?.selector).toContain('MenuItem__dangerous:is(');
        expect(bg?.important).toBe(true);
        const color = winner(css.menuItem, el, ['color']);
        expect(color?.selector).toContain('MenuItem__dangerous:is(');
    });

    test.each(ITEM_TAGS)('<%s> disabled dangerous item with keyboard focus gets no --sp-popup-hover', (tag) => {
        for (const state of ['is-focus', 'is-hover', 'is-active']) {
            const el = mount(menuItemHtml(tag, `MenuItem__dangerous disabled ${state}`), '#it');
            expect(item(DANGER_ACTIVE).map(toStateClasses).some((s) => el.matches(s))).toBe(false);
            const hits = cascade(css.menuItem, el, BG);
            expect(hits.filter((h) => h.value === 'var(--sp-popup-hover)')).toEqual([]);
        }
    });

    test.each(ITEM_TAGS)('<%s> non-disabled dangerous item with keyboard focus still gets --sp-popup-hover from the :not(.disabled) rule', (tag) => {
        const el = mount(menuItemHtml(tag, 'MenuItem__dangerous is-focus'), '#it');
        const bg = winner(css.menuItem, el, BG);
        expect(bg?.value).toBe('var(--sp-popup-hover)');
        expect(bg?.selector).toContain(':not(.disabled)');
        expect(bg?.important).toBe(true);
    });

    test('a disabled dangerous item keeps --error-text text and icon in every state', () => {
        for (const state of ['', 'is-focus', 'is-hover']) {
            const el = mount(menuItemHtml('button', `MenuItem__dangerous disabled ${state}`), '#it');
            expect(winner(css.menuItem, el, ['color'])?.value).toBe('var(--error-text)');
            expect(winner(css.menuItem, el.querySelector('i') as Element, ['color'])?.value).toBe('var(--error-text)');
        }
    });

    test('at rest the dangerous item has no background fill', () => {
        const el = mount(menuItemHtml('button', 'MenuItem__dangerous'), '#it');
        expect(winner(css.menuItem, el, BG)).toBeUndefined();
    });

    test('no dangerous rule mentions --dnd-indicator or --button-color', () => {
        const bad: string[] = [];
        postcss.parse(css.menuItem).walkRules((rule) => {
            if (rule.selector.includes('MenuItem__dangerous')) {
                rule.walkDecls((d) => {
                    if ((/--dnd-indicator|--button-color/).test(d.value)) {
                        bad.push(`${rule.selector} { ${d.prop}: ${d.value} }`);
                    }
                });
            }
        });
        expect(bad).toEqual([]);
    });
});

describe('3b.4.14 hover and disabled', () => {
    test('a hovered plain item gets exactly one background rule: :hover:not(.disabled)', () => {
        for (const tag of ITEM_TAGS) {
            const el = mount(menuItemHtml(tag, 'is-hover'), '#it');
            const hits = cascade(css.menuItem, el, BG);
            expect(hits.map((h) => h.selector.includes(':hover:not(.disabled)'))).toEqual([true]);
            expect(hits[0].value).toBe('var(--sp-popup-hover)');
        }
    });

    test('an item at rest has no background rule', () => {
        const el = mount(menuItemHtml('button', ''), '#it');
        expect(cascade(css.menuItem, el, BG)).toEqual([]);
    });

    test.each([['disabled'], ['MenuItem__with-sibling disabled']])('a hovered "%s" item does not match the hover background rule', (cls) => {
        const el = mount(menuItemHtml('button', `${cls} is-hover`), '#it');
        const hoverSelectors = item(':hover:not(.disabled)').map(toStateClasses);
        expect(hoverSelectors.some((s) => el.matches(s))).toBe(false);

        const bg = winner(css.menuItem, el, BG);
        expect(bg?.value).not.toBe('var(--sp-popup-hover)');
        expect(bg?.value).toBe('none');
    });

    test('in the item block, :hover:not(.disabled) is the only hover rule setting background-color', () => {
        const hoverBg: string[] = [];
        postcss.parse(css.menuItem).walkRules((rule) => {
            const itemHover = rule.selectors.filter((s) => (/^\.Menu \.MenuItem > (div|button|a)[^ ]*:hover/).test(s) && !s.includes('MenuItem__dangerous'));
            if (!itemHover.length) {
                return;
            }
            rule.walkDecls('background-color', (d) => {
                if (d.parent === rule) {
                    hoverBg.push(...itemHover);
                }
            });
        });
        expect(hoverBg.sort()).toEqual(item(':hover:not(.disabled)').sort());
    });
});

// Every declaration on a line the 3b.4.14 diff added (hardcoded from the diff; no git at runtime).
const ADDED: Array<[FileKey, string, string[]]> = [
    ['muiMenu', PAPER, ['padding', 'border', 'border-radius', 'background-color', 'box-shadow']],
    ['muiMenu', SUBMENU_PAPER, ['box-shadow']],
    ['muiMenu', COMPASS_PAPER, ['padding', 'border']],
    ['widgetMenu', '.Menu .dropdown-menu', ['padding', 'border', 'border-radius', 'background-color', 'box-shadow']],
    ['widgetMenu', '.Menu .dropdown-menu ul', ['padding']],
    ['widgetMenu', '.Menu #ChannelMenu-moveToDivider', ['background']],
    ['menuItem', '.Menu .MenuItem', ['font-size']],
    ...item().map((s): [FileKey, string, string[]] => ['menuItem', s, ['min-height', 'padding', 'border-radius', 'color', 'line-height', 'transition']]),
    ...item(':hover:not(.disabled)').map((s): [FileKey, string, string[]] => ['menuItem', s, ['background-color']]),
    ...item('.MenuItem__dangerous').map((s): [FileKey, string, string[]] => ['menuItem', s, ['color']]),
    ...item('.MenuItem__dangerous i').map((s): [FileKey, string, string[]] => ['menuItem', s, ['color']]),
    ...item(DANGER_ACTIVE).map((s): [FileKey, string, string[]] => ['menuItem', s, ['background-color', 'color']]),
    ...item(`${DANGER_ACTIVE} i`).map((s): [FileKey, string, string[]] => ['menuItem', s, ['color']]),
    ['menuItem', '.MenuItem__divider', ['border-top']],
    ['dropdown', '.dropdown-menu', ['padding', 'border', 'border-radius', 'background', 'box-shadow', 'color']],
    ['suggestion', '.app__body .suggestion--selected', ['--status-badge-bg', 'background-color']],
    ['suggestion', '.suggestion-list__content', ['padding', 'border', 'border-radius', 'background-color', 'box-shadow']],
    ['suggestion', '.suggestion-list__divider', ['padding', 'color', 'font-size']],
    ['suggestion', '.suggestion-list__divider::before', ['background']],
    ['suggestion', '.suggestion-list__item', ['min-height', 'padding', 'border-radius', 'color', 'font-size', 'transition']],
    ['suggestion', '.suggestion-list__item:hover', ['background-color']],

    // 3b.4.14b
    ['menuHeader', '.Menu .MenuHeader', ['padding', 'color', 'font-size', 'font-weight']],
    ['menuGroup', '.MenuGroup.menu-divider', ['background']],
];

describe('3b.4.14 token rule (ADR-053) on added declarations', () => {
    test.each(ADDED.flatMap(([file, sel, props]) => props.map((p) => [file, sel, p])))('%s %s { %s }', (file, sel, prop) => {
        const decls = declsFor(css[file as FileKey], sel).filter((d) => d.prop === prop);
        expect(decls.length).toBeGreaterThan(0);
        expect(tokenViolations(decls)).toEqual([]);
        for (const d of decls) {
            expect(d.value).toMatch(/var\(--(sp-|error-text)|^(0|none|1px|600)$/);
        }
    });
});

describe('3b.4.14 menu_item.scss without utils/variables', () => {
    const source = fs.readFileSync(FILES.menuItem, 'utf8');

    test('the @use is gone and no variables.* reference is left', () => {
        expect(source).not.toMatch(/@use\s+['"]utils\/variables['"]/);
        expect(source).not.toMatch(/\bvariables\./);
    });

    test('compiles with no load paths at all', () => {
        const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
        const entry = candidates.find((c) => fs.existsSync(c)) as string;
        const sass = require(entry);
        const out = sass.compileString(source, {loadPaths: [], logger: sass.Logger.silent}).css as string;
        expect(out).toContain('.MenuItem__divider');
        expect(out).not.toMatch(/\$[a-z_-]/i);
    });

    test('.MenuItem__divider no longer compiles to a hex border', () => {
        expect(declsFor(css.menuItem, '.MenuItem__divider').map((d) => d.value).join(' ')).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    });
});

describe('3b.4.14b menu group header and group divider', () => {
    test('.Menu .MenuHeader: padding 0 8, 12/600 tertiary', () => {
        expect(resolved('menuHeader', '.Menu .MenuHeader')).toMatchObject({
            padding: '0 var(--sp-space-8)',
            color: 'var(--sp-text-tertiary)',
            'font-size': 'var(--sp-font-size-12)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('.MenuHeader resolves to these values on a rendered header (no later override in the file)', () => {
        const el = mount('<div class="Menu"><ul><li id="h" class="MenuHeader">Group</li></ul></div>', '#h');
        expect(winner(css.menuHeader, el, ['color'])?.value).toBe('var(--sp-text-tertiary)');
        expect(winner(css.menuHeader, el, ['font-size'])?.value).toBe('var(--sp-font-size-12)');
        expect(winner(css.menuHeader, el, ['font-weight'])?.value).toBe('var(--sp-font-weight-600)');
    });

    test('.MenuGroup.menu-divider: 1px --sp-divider; a plain .MenuGroup gets no divider fill', () => {
        expect(resolved('menuGroup', '.MenuGroup.menu-divider')).toMatchObject({height: '1px', background: 'var(--sp-divider)'});
        const plain = mount('<ul><li id="g" class="MenuGroup"></li></ul>', '#g');
        expect(winner(css.menuGroup, plain, BG)).toBeUndefined();
    });

    test('no banned value is left anywhere in menu_header.scss or menu_group.scss', () => {
        for (const file of ['menuHeader', 'menuGroup'] as FileKey[]) {
            const all: Array<{prop: string; value: string}> = [];
            postcss.parse(css[file]).walkDecls((d) => {
                all.push({prop: d.prop, value: d.value});
            });
            expect([file, tokenViolations(all)]).toEqual([file, []]);
        }
    });

    describe('menu_header.scss without utils/variables', () => {
        const source = fs.readFileSync(FILES.menuHeader, 'utf8');

        test('the @use is gone and no variables.* reference is left', () => {
            expect(source).not.toMatch(/@use\s+['"]utils\/variables['"]/);
            expect(source).not.toMatch(/\bvariables\./);
        });

        test('compiles with no load paths at all', () => {
            const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
            const entry = candidates.find((c) => fs.existsSync(c)) as string;
            const sass = require(entry);
            const out = sass.compileString(source, {loadPaths: [], logger: sass.Logger.silent}).css as string;
            expect(out).toContain('.Menu .MenuHeader');
            expect(out).not.toMatch(/\$[a-z_-]/i);
        });
    });
});
