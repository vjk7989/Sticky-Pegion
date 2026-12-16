// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {render} from '@testing-library/react';
import postcss from 'postcss';
import type {AtRule, Node, Root, Rule} from 'postcss';
import React from 'react';

import Preferences from 'mattermost-redux/constants/preferences';

import {compileScss} from './sp_scss_test_utils';

// 3b.7.21 + 3b.7.35 edge cases (ADR-053): labels move to --sp-text-secondary; the browse-channels modal hides
// its empty footer and drops the inherited row border-top. The cascade tests load bootstrap.css, every sass
// module in styles.scss order and the component sheets the diff touched, mount the markup in jsdom and resolve
// the winning declaration by !important, specificity and source order. Contrast uses the WCAG 2.x formula
// with the surface stack composited from _sp_tokens.scss and Preferences.THEMES.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const browsePath = path.join(srcDir, 'components', 'browse_channels', 'browse_channels.scss');
const panelHeaderPath = path.join(srcDir, 'components', 'drafts', 'panel', 'panel_header.scss');
const panelPath = path.join(srcDir, 'components', 'drafts', 'panel', 'panel.scss');
const draftsPath = path.join(srcDir, 'components', 'drafts', 'drafts_and_schedule_posts.scss');
const marketplacePath = path.join(srcDir, 'components', 'plugin_marketplace', 'marketplace_modal.scss');

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

const bootstrapCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');
const MODULES = ['utils', 'base', 'routes', 'layout', 'components', 'responsive', 'widgets'];
const moduleCss = MODULES.map((m) => compileScss(path.join(sassDir, m, '_module.scss')));
const browseCss = compileScss(browsePath);
const componentCss = [browsePath, panelHeaderPath, panelPath, draftsPath, marketplacePath].map((f) => compileScss(f));
const SOURCE: Root = postcss.parse([bootstrapCss, ...moduleCss, ...componentCss].join('\n'));
const tokensRoot: Root = postcss.parse(compileScss(path.join(sassDir, 'base', '_sp_tokens.scss')));

// ---- colour maths ----------------------------------------------------------------------------------------

type RGB = [number, number, number];
type RGBA = {rgb: RGB; alpha: number};

const hex = (h: string): RGB => {
    const s = h.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)) as RGB;
};

const channel = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

const luminance = ([r, g, b]: RGB) => (0.2126 * channel(r)) + (0.7152 * channel(g)) + (0.0722 * channel(b));

const contrast = (a: RGB, b: RGB) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};

const over = ({rgb, alpha}: RGBA, bg: RGB): RGB => rgb.map((c, i) => (alpha * c) + ((1 - alpha) * bg[i])) as RGB;

// ---- tokens and themes -----------------------------------------------------------------------------------

// Raw value of a custom property in the first compiled _sp_tokens rule whose selector list includes `selector`.
function tokenRaw(selector: string, name: string): string {
    let out: string | undefined;
    tokensRoot.walkRules((rule) => {
        if (out !== undefined || !rule.selectors.map((s) => s.trim().replace(/["']/g, '')).includes(selector.replace(/["']/g, ''))) {
            return;
        }
        rule.each((d) => {
            if (d.type === 'decl' && d.prop === name && out === undefined) {
                out = d.value.trim();
            }
        });
    });
    if (out === undefined) {
        throw new Error(`${name} not declared for ${selector}`);
    }
    return out;
}

const THEMES = Preferences.THEMES as Record<string, Record<string, string>>;
const BUILT_IN = [
    ['light', THEMES.sticky_pigeon_light, 'html[data-sp-theme="light"]'],
    ['dark', THEMES.sticky_pigeon_dark, 'html[data-sp-theme="dark"]'],
] as const;

// Resolves var(--x) against the theme (applyTheme slots) and _sp_tokens (:root, then the theme block).
function resolveColour(value: string, theme: Record<string, string>, themeSel: string, depth = 0): RGBA {
    if (depth > 8) {
        throw new Error(`var loop in ${value}`);
    }
    const lookup = (name: string): string => {
        const slots: Record<string, string> = {
            '--center-channel-color-rgb': hex(theme.centerChannelColor).join(', '),
            '--center-channel-bg-rgb': hex(theme.centerChannelBg).join(', '),
            '--center-channel-color': theme.centerChannelColor,
            '--center-channel-bg': theme.centerChannelBg,
            '--online-indicator': theme.onlineIndicator,
        };
        if (name in slots) {
            return slots[name];
        }
        try {
            return tokenRaw(themeSel, name);
        } catch {
            return tokenRaw(':root', name);
        }
    };
    let v = value.trim();
    for (let i = 0; i < 8 && v.includes('var('); i++) {
        v = v.replace(/var\((--[\w-]+)\)/g, (_m, name: string) => lookup(name));
    }
    if (v.startsWith('#')) {
        return {rgb: hex(v), alpha: 1};
    }
    const m = (/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i).exec(v);
    if (!m) {
        throw new Error(`cannot parse colour "${value}" -> "${v}"`);
    }
    return {rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha: m[4] === undefined ? 1 : Number(m[4])};
}

// ---- specificity and cascade -----------------------------------------------------------------------------

type Spec = [number, number, number];

const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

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

function safeMatches(el: Element, sel: string): boolean {
    if ((/::?(before|after|placeholder|-webkit-|-moz-|selection)/).test(sel)) {
        return false;
    }
    try {
        return el.matches(sel.replace(/:(hover|focus|focus-visible|focus-within|active)(?![\w-])/g, '.is-$1'));
    } catch {
        return false;
    }
}

// Desktop screen, 1280px wide: print and narrow media queries are off.
function mediaOn(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if (p.type !== 'atrule') {
            continue;
        }
        const at = p as AtRule;
        if (at.name.endsWith('keyframes') || at.name === 'supports') {
            return false;
        }
        if (at.name !== 'media') {
            continue;
        }
        if ((/\bprint\b/).test(at.params) && !(/\bscreen\b/).test(at.params)) {
            return false;
        }
        const min = (/min-width:\s*(\d+)px/).exec(at.params);
        const max = (/max-width:\s*(\d+)px/).exec(at.params);
        if ((min && Number(min[1]) > 1280) || (max && Number(max[1]) < 1280)) {
            return false;
        }
    }
    return true;
}

type Hit = {prop: string; value: string; selector: string; spec: Spec; order: number; important: boolean};

function hits(el: Element, props: string[]): Hit[] {
    const out: Hit[] = [];
    let order = 0;
    SOURCE.walkRules((rule) => {
        order++;
        if (!mediaOn(rule)) {
            return;
        }
        const matching = rule.selectors.filter((s) => safeMatches(el, s));
        if (matching.length === 0) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        rule.each((d) => {
            if (d.type === 'decl' && props.includes(d.prop)) {
                out.push({prop: d.prop, value: d.value.trim(), selector: rule.selector, spec, order, important: Boolean(d.important)});
            }
        });
    });
    return out;
}

const cascadeSort = (a: Hit, b: Hit) => (Number(a.important) - Number(b.important)) || cmpSpec(a.spec, b.spec) || (a.order - b.order);

// The winning declaration among `props`; pass a shorthand with its longhands to see which one sets the value last.
function winner(el: Element, props: string[]): Hit | undefined {
    return hits(el, props).sort(cascadeSort).pop();
}

// Inherited colour: the nearest ancestor-or-self with a winning colour declaration.
function computedColour(el: Element): Hit {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const w = winner(e, ['color']);
        if (w && w.value !== 'inherit') {
            return w;
        }
    }
    throw new Error('no colour in the chain');
}

const TOP = ['border', 'border-top', 'border-top-style', 'border-top-width'];
const BOTTOM = ['border', 'border-bottom', 'border-bottom-style', 'border-bottom-width'];

// Width in px a winning border declaration paints, or 0 for none/0/hidden.
function borderPx(hit: Hit | undefined): number {
    if (!hit) {
        return 0;
    }
    const v = hit.value.replace(/!important/, '').trim();
    if ((/^(none|0|0px|hidden)$/).test(v) || (/\b(none|hidden)\b/).test(v)) {
        return 0;
    }
    const w = (/(\d+(?:\.\d+)?)px/).exec(v);
    return w ? Number(w[1]) : 1;
}

function byId(id: string): Element {
    const el = document.getElementById(id);
    if (!el) {
        throw new Error(`no #${id}`);
    }
    return el;
}

// ---- markup ----------------------------------------------------------------------------------------------

// GenericModal (react-bootstrap) + SearchableChannelList: #browseChannelsModal.modal > .modal-dialog >
// .modal-content > .modal-body > .filtered-user-list > .more-modal__list > #moreChannelsList > rows, and the
// .filter-controls footer as the list's sibling.
function mountBrowse(footer = '') {
    document.body.className = 'app__body';
    document.body.innerHTML = `
        <div id="browseChannelsModal" class="modal in" role="none"><div class="modal-dialog a11y__modal GenericModal GenericModal__compassDesign">
        <div class="modal-content"><div class="GenericModal__wrapper"><div class="modal-body"><div class="GenericModal__body">
        <div class="filtered-user-list">
          <div class="filter-row"></div>
          <div role="search" class="more-modal__list"><div id="moreChannelsList">
            <div id="row1" class="more-modal__row"><div class="more-modal__details"><div id="channelPurposeContainer">
              <div id="membershipIndicatorContainer"><svg id="joined-svg"></svg><span id="joined-text">Joined</span></div>
              <span class="dot"></span><span id="purpose" class="more-modal__description">Purpose</span>
            </div></div></div>
            <div id="row2" class="more-modal__row"></div>
            <div id="row3" class="more-modal__row"></div>
          </div></div>
          <div id="footer" class="filter-controls">${footer}</div>
        </div></div></div></div></div></div></div>`;
}

// Another modal built on the same list classes (searchable_user_list, multiselect_list, list_modal).
function mountOtherModal(id: string) {
    document.body.className = 'app__body';
    document.body.innerHTML = `
        <div id="${id}" class="modal in"><div class="modal-dialog"><div class="modal-content"><div class="modal-body">
        <div class="more-modal"><div class="more-modal__list"><div>
          <div id="o1" class="more-modal__row"></div><div id="o2" class="more-modal__row"></div>
        </div></div>
        <div id="other-footer" class="filter-controls"></div></div></div></div></div></div>`;
}

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
});

// ---- A1. labels resolve to secondary in the cascade -------------------------------------------------------

describe('3b.7.21 AC: labels resolve to --sp-text-secondary in the full cascade', () => {
    test('emoji picker category header', () => {
        document.body.className = 'app__body';
        document.body.innerHTML = `
            <div class="emoji-picker-popover popover"><div id="emojiPicker" class="emoji-picker"><div class="emoji-picker__items">
            <div class="emoji-picker__container"><div id="cat" class="emoji-picker__category-header"><span id="cat-text">Smileys</span></div>
            </div></div></div></div>`;
        expect(winner(byId('cat'), ['color'])?.value).toBe('var(--sp-text-secondary)');
        expect(computedColour(byId('cat-text')).value).toBe('var(--sp-text-secondary)');
    });

    test('browse channel purpose (.more-modal__description)', () => {
        mountBrowse();
        expect(winner(byId('purpose'), ['color'])?.value).toBe('var(--sp-text-secondary)');
    });

    test('"Joined" label span is secondary', () => {
        mountBrowse();
        expect(winner(byId('joined-text'), ['color'])?.value).toBe('var(--sp-text-secondary)');
    });

    test('"Joined" svg keeps var(--online-indicator), not secondary', () => {
        mountBrowse();
        const w = winner(byId('joined-svg'), ['color']);
        expect(w?.value).toBe('var(--online-indicator)');
        expect(w?.value).not.toContain('secondary');
    });

    test('"Joined" source: span and svg are separate rules (the old shared "span, svg" list is gone)', () => {
        const svgRules: string[] = [];
        postcss.parse(browseCss).walkRules((r) => {
            if (r.selectors.some((s) => (/#membershipIndicatorContainer svg$/).test(s))) {
                svgRules.push(r.selector);
            }
        });
        expect(svgRules.length).toBeGreaterThan(0);
        for (const s of svgRules) {
            expect(s).not.toMatch(/#membershipIndicatorContainer span/);
        }
    });

    test('drafts "In:" header text inherits secondary through nested spans; the timestamp stays tertiary', () => {
        document.body.className = 'app__body';
        document.body.innerHTML = `
            <div class="Drafts"><div class="Panel"><header id="ph" class="PanelHeader">
              <div class="PanelHeader__left"><span><span id="in-text">In: </span><span>town-square</span></span></div>
              <div class="PanelHeader__right"><div class="PanelHeader__info"><div id="ts" class="PanelHeader__timestamp"><span id="ts-text">Yesterday</span></div></div></div>
            </header></div></div>`;
        expect(winner(byId('ph'), ['color'])?.value).toBe('var(--sp-text-secondary)');
        expect(computedColour(byId('in-text')).value).toBe('var(--sp-text-secondary)');
        expect(computedColour(byId('ts-text')).value).toBe('var(--sp-text-tertiary)');
    });
});

// ---- A2. browse rows: exactly one 1px divider -------------------------------------------------------------

describe('3b.7.35 AC: browse rows carry one 1px divider (vs _modal.scss .more-modal__row border-top)', () => {
    test('precondition: the global row rule from _modal.scss still paints a 1px border-top', () => {
        const base: Hit[] = [];
        let order = 0;
        postcss.parse(moduleCss.join('\n')).walkRules((rule) => {
            order++;
            if (rule.selectors.some((s) => (/\.more-modal__list \.more-modal__row$/).test(s.trim()))) {
                rule.each((d) => {
                    if (d.type === 'decl' && d.prop === 'border-top') {
                        base.push({prop: d.prop, value: d.value, selector: rule.selector, spec: specificity('.more-modal__list .more-modal__row'), order, important: Boolean(d.important)});
                    }
                });
            }
        });
        expect(base.length).toBeGreaterThan(0);
        expect(base.some((h) => (/^1px solid/).test(h.value))).toBe(true);
    });

    test('the browse override outranks it by specificity, not by load order or !important', () => {
        expect(cmpSpec(specificity('#browseChannelsModal .modal-body .more-modal__row'), specificity('.more-modal__list .more-modal__row'))).toBeGreaterThan(0);
        mountBrowse();
        const top = hits(byId('row2'), TOP).sort(cascadeSort);
        const base = top.find((h) => (/\.more-modal__list \.more-modal__row/).test(h.selector));
        expect(base).toBeDefined();
        expect(base?.important).toBe(false);
    });

    test.each(['row1', 'row2'])('%s (not last): border-top none, border-bottom 1px var(--sp-divider)', (id) => {
        mountBrowse();
        const top = winner(byId(id), TOP);
        const bottom = winner(byId(id), BOTTOM);
        expect(top?.selector).toContain('#browseChannelsModal');
        expect(borderPx(top)).toBe(0);
        expect(bottom?.value).toBe('1px solid var(--sp-divider)');
        expect(borderPx(bottom)).toBe(1);
    });

    test('between two adjacent rows the total divider is exactly 1px (prev bottom + next top)', () => {
        mountBrowse();
        const seam = borderPx(winner(byId('row1'), BOTTOM)) + borderPx(winner(byId('row2'), TOP));
        expect(seam).toBe(1);
    });

    test('last row: no top and no bottom border (no stray line above the empty footer)', () => {
        mountBrowse();
        expect(borderPx(winner(byId('row3'), TOP))).toBe(0);
        expect(borderPx(winner(byId('row3'), BOTTOM))).toBe(0);
    });

    test('no later longhand (border-top-width/-style/-color with a width) revives the top border', () => {
        mountBrowse();
        const all = hits(byId('row2'), ['border-top-width', 'border-top-style']).sort(cascadeSort);
        const topWin = winner(byId('row2'), TOP) as Hit;
        const later = all.filter((h) => cascadeSort(h, topWin) > 0);
        expect(later).toEqual([]);
    });
});

describe('3b.7.35 edge: the row fix is scoped to #browseChannelsModal', () => {
    test.each(['moreDmModal', 'teamMembersModal', 'addUsersToTeamModal'])('a .more-modal__row in #%s keeps its 1px border-top', (id) => {
        mountOtherModal(id);
        const top = winner(byId('o2'), TOP);
        expect(top?.selector).not.toContain('#browseChannelsModal');
        expect(borderPx(top)).toBe(1);
    });

    test('every compiled border-top: none on .more-modal__row added by browse_channels.scss is under #browseChannelsModal', () => {
        postcss.parse(browseCss).walkRules((rule) => {
            const has = rule.nodes.some((d) => d.type === 'decl' && d.prop === 'border-top' && (/none/).test(d.value));
            if (has) {
                for (const s of rule.selectors) {
                    expect(s.trim().startsWith('#browseChannelsModal')).toBe(true);
                }
            }
        });
    });

    test('the empty .filter-controls of another modal is not hidden by the browse rule', () => {
        mountOtherModal('teamMembersModal');
        expect(winner(byId('other-footer'), ['display'])?.value ?? 'block').not.toBe('none');
    });
});

// ---- A3. empty footer ----------------------------------------------------------------------------------

describe('3b.7.35 AC: empty .filter-controls is hidden, so the last row is not clipped', () => {
    test('empty footer resolves to display: none', () => {
        mountBrowse();
        const w = winner(byId('footer'), ['display']);
        expect(w?.value).toBe('none');
        expect(w?.selector).toContain('#browseChannelsModal');
        expect(w?.selector).toContain(':empty');
    });

    test('the footer React renders with no page buttons ({null}{null}) is :empty', () => {
        const {container} = render(React.createElement('div', {className: 'filter-controls'}, null, null));
        expect((container.firstChild as Element).matches(':empty')).toBe(true);
    });

    test('footer with a Next button is still displayed', () => {
        mountBrowse('<button class="filter-control filter-control__next">Next</button>');
        expect(winner(byId('footer'), ['display'])?.value ?? 'block').not.toBe('none');
    });

    test('footer with only a Previous button is still displayed', () => {
        mountBrowse('<button class="filter-control filter-control__prev">Previous</button>');
        expect(winner(byId('footer'), ['display'])?.value ?? 'block').not.toBe('none');
    });

    test('boundary: a footer holding only whitespace is not :empty, so it is NOT hidden (documented limit)', () => {
        mountBrowse(' ');
        expect(byId('footer').matches(':empty')).toBe(false);
        expect(winner(byId('footer'), ['display'])?.value ?? 'block').not.toBe('none');
    });

    test('display: none is not undone by a later or stronger display rule on the empty footer', () => {
        mountBrowse();
        const all = hits(byId('footer'), ['display']).sort(cascadeSort);
        expect(all[all.length - 1].value).toBe('none');
    });
});

// ---- A4. contrast ----------------------------------------------------------------------------------------

describe('3b.7.21 edge: --sp-text-secondary reaches 4.5:1 on every surface it now sits on', () => {
    test('secondary is still rgba(text-base, 0.72) (the alpha this suite reasons about)', () => {
        expect(tokenRaw(':root', '--sp-text-secondary')).toBe('rgba(var(--sp-text-base-rgb), 0.72)');
    });

    test('the theme lookup reads each theme block, not the :root fallback', () => {
        expect(tokenRaw('html[data-sp-theme="light"]', '--sp-popup')).toBe('#FFFFFF');
        expect(tokenRaw('html[data-sp-theme="dark"]', '--sp-popup')).toBe('#1F2328');
    });

    describe.each(BUILT_IN)('%s theme', (_name, theme, sel) => {
        const c = (v: string) => resolveColour(v, theme, sel);
        const page = hex(theme.centerChannelBg);
        const popup = over(c('var(--sp-popup)'), page);
        const secondaryOn = (bg: RGB) => contrast(over(c('var(--sp-text-secondary)'), bg), bg);

        test('emoji picker popup (--sp-popup)', () => {
            expect(secondaryOn(popup)).toBeGreaterThanOrEqual(4.5);
        });

        test('browse modal content (--sp-popup)', () => {
            expect(secondaryOn(popup)).toBeGreaterThanOrEqual(4.5);
        });

        test('"Joined" pill (--sp-selected over --sp-popup)', () => {
            expect(secondaryOn(over(c('var(--sp-selected)'), popup))).toBeGreaterThanOrEqual(4.5);
        });

        test('drafts panel (centre bg + .Drafts 4% tint + --sp-card-bg)', () => {
            const drafts = over(c('rgba(var(--center-channel-color-rgb), 0.04)'), page);
            expect(secondaryOn(over(c('var(--sp-card-bg)'), drafts))).toBeGreaterThanOrEqual(4.5);
        });

        test('drafts panel on hover (--sp-hover replaces the card bg)', () => {
            const drafts = over(c('rgba(var(--center-channel-color-rgb), 0.04)'), page);
            expect(secondaryOn(over(c('var(--sp-hover)'), drafts))).toBeGreaterThanOrEqual(4.5);
        });

        test('boundary: the old tertiary failed 4.5:1 on the drafts panel or the popup in this theme, or secondary is strictly higher', () => {
            const drafts = over(c('var(--sp-card-bg)'), over(c('rgba(var(--center-channel-color-rgb), 0.04)'), page));
            const tertiary = contrast(over(c('var(--sp-text-tertiary)'), drafts), drafts);
            expect(secondaryOn(drafts)).toBeGreaterThan(tertiary);
        });
    });
});
