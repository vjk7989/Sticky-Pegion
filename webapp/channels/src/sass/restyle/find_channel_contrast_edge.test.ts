// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import Preferences from 'mattermost-redux/constants/preferences';

import {compileScss, declsFor} from './sp_scss_test_utils';

// 3b.8.18 edge cases (ADR-072). The shared navigator-button rule in _sidebar-left.scss (line 211) moves the
// rest colour from sidebar-text 0.64 to 0.72, so "Find channel" reaches 4.5:1 on its 0.08 button tint in light.
// The cascade is resolved in jsdom like sidebar_contrast_edge.test.ts: every compiled rule that matches the mounted
// element, ordered by specificity and source order, with :hover rewritten to .is-hover. Files are read from disk
// only (no git HEAD).

const srcDir = path.resolve(__dirname, '../..');
const SIDEBAR_FILE = path.join(srcDir, 'sass', 'layout', '_sidebar-left.scss');
const TOKENS_FILE = path.join(srcDir, 'sass', 'base', '_sp_tokens.scss');
const css = compileScss(SIDEBAR_FILE);
const lines = fs.readFileSync(SIDEBAR_FILE, 'utf8').split('\n');

const LINE = 211;
const SIDEBAR_72 = 'rgba(var(--sidebar-text-rgb), 0.72)';
const SIDEBAR_64 = 'rgba(var(--sidebar-text-rgb), 0.64)';
const FLOOR = 4.5;
const DARK_FLOOR = 5.16;

// The five selectors of the rule, as written in the source (lines 203-207).
const RULE_CLASSES = [
    'SidebarChannelNavigator_inviteUsers',
    'SidebarChannelNavigator_jumpToButton',
    'SidebarFilters_filterButtontton',
    'SidebarChannelNavigator_backButton',
    'SidebarChannelNavigator_forwardButton',
];
const compiledSel = (cls: string) => `#SidebarContainer .SidebarChannelNavigator .${cls}`;

// ---- cascade --------------------------------------------------------------------------------------

type Spec = [number, number, number];
const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

// Enough for the selectors in this file: ids, classes / attributes / pseudo-classes (:not() counts its argument),
// and type selectors.
function specificity(sel: string): Spec {
    const s = sel.replace(/:not\(([^)]*)\)/g, ' $1');
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length;
    const types = (s.replace(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|::?[\w-]+/g, ' ').match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length;
    return [ids, classes, types];
}

function insideAtRule(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return true;
        }
    }
    return false;
}

const toStateClasses = (sel: string) => sel.replace(/:hover/g, '.is-hover');

function safeMatches(el: Element, sel: string): boolean {
    if (sel.includes('::')) {
        return false;
    }
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

type Hit = {selector: string; prop: string; value: string; spec: Spec; order: number};
const parsed = postcss.parse(css);

function winner(el: Element, props: string[]): Hit | undefined {
    const hits: Hit[] = [];
    let order = 0;
    parsed.walkRules((rule) => {
        order++;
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
                hits.push({selector: matching[0], prop: d.prop, value: d.value, spec, order});
            }
        });
    });
    return hits.sort((x, y) => cmpSpec(x.spec, y.spec) || (x.order - y.order)).pop();
}

function paintedColor(el: Element): {hit: Hit; on: Element} {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const hit = winner(e, ['color']);
        if (hit) {
            return {hit, on: e};
        }
    }
    throw new Error('no colour in the cascade');
}

const bgOf = (el: Element) => winner(el, ['background', 'background-color'])?.value;

function mount(html: string, pick: string): Element {
    document.body.innerHTML = html;
    const el = document.querySelector(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

// sidebar_channel_navigator.tsx: Find channel button (icon + label + shortcut) inside the navigator.
const navHtml = (mode: 'webapp' | 'desktop', btnCls = '') => '<div class="channel-view"><div id="SidebarContainer">' +
    `<div class="SidebarChannelNavigator ${mode}">` +
    `<button id="find" class="SidebarChannelNavigator_jumpToButton ${btnCls}"><i id="icon" class="icon icon-magnify"></i>` +
    '<span id="label">Find channel</span><div id="shortcut" class="SidebarChannelNavigator_shortcutText">Ctrl+K</div></button>' +
    `<button id="invite" class="SidebarChannelNavigator_inviteUsers ${btnCls}"><i class="icon icon-plus"></i></button>` +
    `<button id="back" class="SidebarChannelNavigator_backButton ${btnCls}"><i class="icon icon-arrow-left"></i></button>` +
    `<button id="forward" class="SidebarChannelNavigator_forwardButton ${btnCls}"><i class="icon icon-arrow-right"></i></button>` +
    `<button id="filtertt" class="SidebarFilters_filterButtontton ${btnCls}"><i class="icon icon-filter"></i></button>` +
    '</div></div></div>';

// ---- colour maths ---------------------------------------------------------------------------------

type RGB = number[];
type Theme = Record<string, string>;
const builtIn = Object.entries(Preferences.THEMES).filter(([k]) => k.startsWith('sticky_pigeon')) as Array<[string, Theme]>;
const theme = (key: string) => (Preferences.THEMES as Record<string, Theme>)[key];

const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.substring(i, i + 2), 16));

function luminance(c: RGB): number {
    const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: RGB, b: RGB): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

const over = (fg: RGB, alpha: number, bg: RGB): RGB => fg.map((v, i) => (alpha * v) + ((1 - alpha) * bg[i]));

// Resolve a colour/background value from this rule set against a theme, composited over `under`.
function resolve(value: string, t: Theme, under: RGB): RGB {
    const v = value.replace(/\s+/g, ' ').trim();
    if (v === 'transparent') {
        return under;
    }
    if (v === 'var(--sidebar-text)') {
        return hex(t.sidebarText);
    }
    const sideRgba = v.match(/^rgba\(var\(--sidebar-text-rgb\), ([\d.]+)\)$/);
    if (sideRgba) {
        return over(hex(t.sidebarText), parseFloat(sideRgba[1]), under);
    }
    const lit = v.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/);
    if (lit) {
        return over([1, 2, 3].map((i) => Number(lit[i])), parseFloat(lit[4]), under);
    }
    throw new Error(`unresolved colour ${value}`);
}

// Painted text colour over the element's own background (which is itself composited over the sidebar bg).
function paintedRatio(el: Element, t: Theme): number {
    const sidebar = hex(t.sidebarBg);
    const bgValue = bgOf(el);
    const bg = bgValue ? resolve(bgValue, t, sidebar) : sidebar;
    return contrast(resolve(paintedColor(el).hit.value, t, bg), bg);
}

// The AC formula, independent of the cascade: rgba(text, a) over rgba(text, 0.08) over sidebar bg.
function findChannelRatio(t: Theme, alpha: number, tint = 0.08): number {
    const bg = over(hex(t.sidebarText), tint, hex(t.sidebarBg));
    return contrast(over(hex(t.sidebarText), alpha, bg), bg);
}

// ---- AC 3: source position, marker, tokens --------------------------------------------------------

describe('3b.8.18 AC3: source line, marker, tokens', () => {
    test(`_sidebar-left.scss:${LINE} is \`color: ${SIDEBAR_72}; // ADR-072\` (ADR-054 line pin)`, () => {
        expect(lines[LINE - 1].trim()).toBe(`color: ${SIDEBAR_72}; // ADR-072`);
    });

    test('the rule header above the line is still the five navigator selectors (lines 203-207)', () => {
        expect(lines.slice(202, 207).map((l) => l.trim().replace(/[,{]\s*$/, '').trim())).toEqual(RULE_CLASSES.map((c) => `.${c}`));
        expect(lines[206].trim().endsWith('{')).toBe(true);
    });

    test('line 211 carries exactly one ADR-072 marker, no ADR-053 marker, no literal colour and no 0.64', () => {
        expect(lines[LINE - 1].match(/\/\/ ADR-072/g)).toHaveLength(1);
        expect(lines[LINE - 1]).not.toMatch(/ADR-053/);
        expect(lines[LINE - 1]).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(\s*\d/i);
        expect(lines[LINE - 1]).not.toMatch(/0\.64/);
    });

    test('ADR-072 marks only this one line in _sidebar-left.scss (the diff is a single same-line edit)', () => {
        const marked = lines.map((l, i) => [l, i + 1] as const).filter(([l]) => l.includes('ADR-072')).map(([, n]) => n);
        expect(marked).toEqual([LINE]);
    });

    test('the Find channel button background is still rgba(sidebar-text, 0.08) (the AC contrast baseline)', () => {
        const jump = declsFor(css, compiledSel('SidebarChannelNavigator_jumpToButton'));
        expect(jump.filter((d) => d.prop === 'background').map((d) => d.value)).toEqual(['rgba(var(--sidebar-text-rgb), 0.08)']);
        expect(declsFor(css, '#SidebarContainer .SidebarChannelNavigator.webapp .SidebarChannelNavigator_jumpToButton').
            find((d) => d.prop === 'background')?.value).toBe('rgba(var(--sidebar-text-rgb), 0.08)');
    });

    test('_sp_tokens.scss carries no ADR-072 marker and does not redefine --sidebar-text-rgb', () => {
        const tokens = fs.readFileSync(TOKENS_FILE, 'utf8');
        expect(tokens).not.toMatch(/ADR-072/);
        expect(tokens).not.toMatch(/--sidebar-text-rgb\s*:/);
        expect(tokens).toMatch(/--sp-nav-text-rgb:\s*var\(--sidebar-text-rgb\);/);
    });
});

// ---- all selectors get the alpha ------------------------------------------------------------------

describe('3b.8.18: every selector of the rule gets the 0.72 alpha', () => {
    test.each(RULE_CLASSES)('compiled `#SidebarContainer .SidebarChannelNavigator .%s` has color 0.72 and no 0.64', (cls) => {
        const colours = declsFor(css, compiledSel(cls)).filter((d) => d.prop === 'color').map((d) => d.value);
        expect(colours).toContain(SIDEBAR_72);
        expect(colours).not.toContain(SIDEBAR_64);
    });

    test.each([['webapp' as const], ['desktop' as const]])('%s navigator: each button paints sidebar-text 0.72 at rest (cascade winner)', (mode) => {
        for (const id of ['find', 'invite', 'back', 'forward', 'filtertt']) {
            const {hit, on} = paintedColor(mount(navHtml(mode), `#${id}`));
            expect([id, on.id, hit.value]).toEqual([id, id, SIDEBAR_72]);
        }
    });

    test('the Find channel icon, label and shortcut text inherit the button colour (no own colour rule)', () => {
        for (const pick of ['#icon', '#label', '#shortcut']) {
            const {hit, on} = paintedColor(mount(navHtml('webapp'), pick));
            expect([pick, on.id, hit.value]).toEqual([pick, 'find', SIDEBAR_72]);
        }
    });

    test('the lower-specificity `#SidebarContainer .SidebarChannelNavigator_inviteUsers` 0.8 does not override the rule', () => {
        expect(declsFor(css, '#SidebarContainer .SidebarChannelNavigator_inviteUsers').find((d) => d.prop === 'color')?.value).toBe('rgba(var(--sidebar-text-rgb), 0.8)');
        expect(paintedColor(mount(navHtml('webapp'), '#invite')).hit.value).toBe(SIDEBAR_72);
    });

    test('no rest-state colour rule anywhere in the compiled file gives these selectors 0.64', () => {
        const offenders: string[] = [];
        const targets = RULE_CLASSES.map((c) => new RegExp(`\\.${c}(?![\\w-])`));
        parsed.walkRules((rule) => {
            rule.selectors.filter((s) => targets.some((re) => re.test(s)) && !s.includes(':hover')).forEach((s) => {
                rule.walkDecls('color', (d) => {
                    if (d.parent === rule && d.value.replace(/\s+/g, ' ') === SIDEBAR_64) {
                        offenders.push(s);
                    }
                });
            });
        });
        expect(offenders).toEqual([]);
    });

    test('jumpToButton is styled only in _sidebar-left.scss (no other scss can reintroduce 0.64)', () => {
        const hits: string[] = [];
        const walk = (dir: string) => {
            for (const ent of fs.readdirSync(dir, {withFileTypes: true})) {
                const p = path.join(dir, ent.name);
                if (ent.isDirectory()) {
                    if (ent.name !== 'node_modules') {
                        walk(p);
                    }
                } else if (ent.name.endsWith('.scss') && fs.readFileSync(p, 'utf8').includes('SidebarChannelNavigator_jumpToButton')) {
                    hits.push(path.relative(srcDir, p).split(path.sep).join('/'));
                }
            }
        };
        walk(srcDir);
        expect(hits).toEqual(['sass/layout/_sidebar-left.scss']);
    });
});

// ---- AC 2: hover unchanged ------------------------------------------------------------------------

describe('3b.8.18 AC2: hover is unchanged', () => {
    test('source: jumpToButton :hover still sets color var(--sidebar-text) and background 0.16', () => {
        const hover = declsFor(css, '#SidebarContainer .SidebarChannelNavigator .SidebarChannelNavigator_jumpToButton:hover');
        expect(hover.find((d) => d.prop === 'color')?.value).toBe('var(--sidebar-text)');
        expect(hover.find((d) => d.prop === 'background')?.value).toBe('rgba(var(--sidebar-text-rgb), 0.16)');
    });

    test('source: webapp and desktop :hover:not(.active) still set color var(--sidebar-text)', () => {
        for (const [mode, cls, bg] of [
            ['webapp', 'SidebarChannelNavigator_jumpToButton', 'rgba(var(--sidebar-text-rgb), 0.16)'],
            ['webapp', 'SidebarChannelNavigator_inviteUsers', 'rgba(var(--sidebar-text-rgb), 0.16)'],
            ['desktop', 'SidebarChannelNavigator_backButton', 'rgba(var(--sidebar-text-rgb), 0.08)'],
            ['desktop', 'SidebarChannelNavigator_forwardButton', 'rgba(var(--sidebar-text-rgb), 0.08)'],
            ['desktop', 'SidebarChannelNavigator_inviteUsers', 'rgba(var(--sidebar-text-rgb), 0.08)'],
        ]) {
            const decls = declsFor(css, `#SidebarContainer .SidebarChannelNavigator.${mode} .${cls}:hover:not(.active)`);
            expect([mode, cls, decls.find((d) => d.prop === 'color')?.value, decls.find((d) => d.prop === 'background')?.value]).toEqual([mode, cls, 'var(--sidebar-text)', bg]);
        }
    });

    test.each([['webapp' as const], ['desktop' as const]])('%s: hovered Find channel paints var(--sidebar-text), not the 0.72 rest colour', (mode) => {
        const {hit, on} = paintedColor(mount(navHtml(mode, 'is-hover'), '#label'));
        expect(on.id).toBe('find');
        expect(hit.value).toBe('var(--sidebar-text)');
    });

    test('desktop: hovered invite / back / forward paint var(--sidebar-text)', () => {
        for (const id of ['invite', 'back', 'forward']) {
            expect([id, paintedColor(mount(navHtml('desktop', 'is-hover'), `#${id}`)).hit.value]).toEqual([id, 'var(--sidebar-text)']);
        }
    });

    test('an .active button is not given the :hover:not(.active) colour (falls back to the rest rule or the plain :hover)', () => {
        const {hit} = paintedColor(mount(navHtml('desktop', 'is-hover active'), '#back'));
        expect(hit.selector).not.toMatch(/:not\(\.active\)/);
    });
});

// ---- AC 1: contrast -------------------------------------------------------------------------------

describe('3b.8.18 AC1: Find channel contrast against its own tinted background', () => {
    test('the built-in Sticky Pigeon themes are present (light and dark)', () => {
        expect(builtIn.map(([k]) => k).sort()).toEqual(expect.arrayContaining(['sticky_pigeon_dark', 'sticky_pigeon_light']));
    });

    test('light: rgba(#323232, 0.72) over rgba(#323232, 0.08) over #fbfbfc reaches >= 4.5:1', () => {
        const t = theme('sticky_pigeon_light');
        expect([t.sidebarText.toLowerCase(), t.sidebarBg.toLowerCase()]).toEqual(['#323232', '#fbfbfc']);
        const r = findChannelRatio(t, 0.72);
        expect(r).toBeGreaterThanOrEqual(FLOOR);
    });

    test('light boundary: the old 0.64 failed 4.5:1 (the edit is what makes it pass)', () => {
        const r = findChannelRatio(theme('sticky_pigeon_light'), 0.64);
        expect(r).toBeLessThan(FLOOR);
    });

    test('dark: >= 5.16:1 and no worse than the old 0.64', () => {
        const t = theme('sticky_pigeon_dark');
        const r = findChannelRatio(t, 0.72);
        const old = findChannelRatio(t, 0.64);
        expect(r).toBeGreaterThanOrEqual(DARK_FLOOR);
        expect(r).toBeGreaterThanOrEqual(old);
    });

    test.each(builtIn)('%s: the cascade-resolved Find channel label (webapp) reaches 4.5:1 on its painted background', (key, t) => {
        const label = mount(navHtml('webapp'), '#find');
        expect(bgOf(label)).toBe('rgba(var(--sidebar-text-rgb), 0.08)');
        const r = paintedRatio(label, t);
        expect(r).toBeCloseTo(findChannelRatio(t, 0.72), 6);
        expect(r).toBeGreaterThanOrEqual(FLOOR);
    });

    test.each(builtIn)('%s: every navigator button at rest reaches 4.5:1 in webapp and desktop', (key, t) => {
        for (const mode of ['webapp', 'desktop'] as const) {
            for (const id of ['find', 'invite', 'back', 'forward']) {
                const r = paintedRatio(mount(navHtml(mode), `#${id}`), t);
                expect([key, mode, id, r >= FLOOR]).toEqual([key, mode, id, true]);
            }
        }
    });

    test.each(builtIn)('%s: the .disabled tint (rgba(255,255,255,0.08)) keeps the 0.72 text at >= 4.5:1', (key, t) => {
        const btn = mount(navHtml('webapp', 'disabled'), '#back');
        expect(bgOf(btn)).toBe('rgba(255, 255, 255, 0.08)');
        const r = paintedRatio(btn, t);
        expect(r).toBeGreaterThanOrEqual(FLOOR);
    });

    test.each(builtIn)('%s: hovered Find channel (full sidebar-text over the 0.16 tint) reaches 4.5:1', (key, t) => {
        const r = paintedRatio(mount(navHtml('webapp', 'is-hover'), '#find'), t);
        expect(r).toBeGreaterThanOrEqual(FLOOR);
    });

    test('custom theme: the colour is a var(), so a different sidebarText flows through (no literal pinned)', () => {
        const custom: Theme = {sidebarText: '#000000', sidebarBg: '#ffffff'};
        expect(findChannelRatio(custom, 0.72)).toBeGreaterThan(findChannelRatio(custom, 0.64));
        expect(paintedRatio(mount(navHtml('webapp'), '#find'), custom)).toBeCloseTo(findChannelRatio(custom, 0.72), 6);
    });

    test('empty input: a theme with no sidebar colours does not silently pass (hex parse yields NaN)', () => {
        expect(Number.isNaN(findChannelRatio({sidebarText: '', sidebarBg: ''}, 0.72))).toBe(true);
    });
});
