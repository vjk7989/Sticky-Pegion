// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {FloatingArrow} from '@floating-ui/react';
import {render} from '@testing-library/react';
import postcss from 'postcss';
import type {Rule} from 'postcss';
import React from 'react';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.15: popovers and tooltips (docs/plans/phase-3b-restyle.md §2 row 3b.4.15, §1, §8). The scss files are
// compiled and checked as compiled CSS. The two plain .css files under platform/shared use CSS nesting, so they
// are parsed with postcss and their nested selectors flattened here.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sharedDir = path.resolve(channelsRoot, '..', 'platform', 'shared', 'src', 'components');

const FILES = {
    popover: path.join(srcDir, 'sass', 'components', '_popover.scss'),
    tooltip: path.join(srcDir, 'sass', 'components', '_tooltip.scss'),
    pluginLink: path.join(srcDir, 'components', 'plugin_link_tooltip', 'plugin_link_tooltip.scss'),
    withTooltip: path.join(sharedDir, 'tooltip', 'with_tooltip.css'),
    shortcutKey: path.join(sharedDir, 'shortcut_key', 'shortcut_key.css'),
    withTooltipTsx: path.join(sharedDir, 'tooltip', 'with_tooltip.tsx'),
};

const popoverCss = compileScss(FILES.popover);
const tooltipCss = compileScss(FILES.tooltip);
const pluginCss = compileScss(FILES.pluginLink);

// Flatten nested plain CSS: `&` is replaced by the parent selector, otherwise the child is a descendant.
function flattenNested(source: string): Map<string, Decl[]> {
    const out = new Map<string, Decl[]>();
    const fullSelectors = (rule: Rule): string[] => {
        const parent = rule.parent as Rule | undefined;
        if (!parent || parent.type !== 'rule') {
            return rule.selectors;
        }
        const parents = fullSelectors(parent);
        return parents.flatMap((p) => rule.selectors.map((s) => (s.includes('&') ? s.replace(/&/g, p) : `${p} ${s}`)));
    };
    postcss.parse(source).walkRules((rule) => {
        const decls: Decl[] = [];
        rule.each((n) => {
            if (n.type === 'decl') {
                decls.push({prop: n.prop, value: n.value});
            }
        });
        for (const sel of fullSelectors(rule)) {
            out.set(sel, [...(out.get(sel) ?? []), ...decls]);
        }
    });
    return out;
}

const withTooltip = flattenNested(fs.readFileSync(FILES.withTooltip, 'utf8'));
const shortcutKey = flattenNested(fs.readFileSync(FILES.shortcutKey, 'utf8'));

function last(decls: Decl[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of decls) {
        out[d.prop] = d.value;
    }
    return out;
}
const resolved = (css: string, selector: string) => last(declsFor(css, selector));
const nested = (map: Map<string, Decl[]>, selector: string) => {
    const decls = map.get(selector);
    if (!decls) {
        throw new Error(`selector not found: ${selector}`);
    }
    return last(decls);
};

const POPOVER = '.popover';
const POPOVER_APP = '.app__body .popover';
const POPOVER_TITLE = '.popover .popover-title';
const SIDES = ['top', 'bottom', 'left', 'right'] as const;
const popoverArrow = (side: string) => `.popover.${side} > .arrow::after`;
const tooltipArrow = (side: string) => `.tooltip.${side} .tooltip-arrow`;
const TOOLTIP_INNER = '.tooltip .tooltip-inner';
const CONTAINER = '.tooltipContainer';
const CONTAINER_SVG = '.tooltipContainer > svg';
const CONTENT_TITLE = '.tooltipContainer > .tooltipContent > .tooltipContentTitleContainer > .tooltipContentTitle';
const CHIP = '.shortcut-key.shortcut-key--tooltip';
const PLUGIN = '.plugin-link-tooltip-container';
const PLUGIN_ARROW = '.plugin-link-tooltip-container .plugin-link-tooltip-arrow';

// The token a background declaration resolves to (background or background-color, last one wins).
function bgToken(r: Record<string, string>): string | undefined {
    return r['background-color'] ?? r.background;
}

// ---- 1. exact compiled tokens per AC selector -------------------------------------------------

describe('3b.4.15 popover', () => {
    test('base: --sp-popup, radius 8, --sp-shadow-popover', () => {
        const r = resolved(popoverCss, POPOVER);
        expect(r.background).toBe('var(--sp-popup)');
        expect(r['border-radius']).toBe('var(--sp-radius-8)');
        expect(r['box-shadow']).toBe('var(--sp-shadow-popover)');
    });

    test('.app__body & keeps the same --sp-shadow-popover (no literal shadow left)', () => {
        const r = resolved(popoverCss, POPOVER_APP);
        expect(r['box-shadow']).toBe('var(--sp-shadow-popover)');
        expect(r.background).toBeUndefined();
    });

    test('header: background and border --sp-popup-header', () => {
        const r = resolved(popoverCss, POPOVER_TITLE);
        expect(r.background).toBe('var(--sp-popup-header)');
        expect(r['border-color']).toBe('var(--sp-popup-header)');
    });

    test.each(SIDES)('arrow %s takes --sp-popup', (side) => {
        expect(resolved(popoverCss, popoverArrow(side))[`border-${side}-color`]).toBe('var(--sp-popup)');
    });
});

describe('3b.4.15 legacy tooltip (.tooltip)', () => {
    test('inner: colours, radius 4, 12/500, padding 4x8, --sp-shadow-popup', () => {
        const r = resolved(tooltipCss, TOOLTIP_INNER);
        expect(r.background).toBe('var(--sp-tooltip-bg)');
        expect(r.color).toBe('var(--sp-tooltip-text)');
        expect(r['border-radius']).toBe('var(--sp-radius-4)');
        expect(r['font-size']).toBe('var(--sp-font-size-12)');
        expect(r['font-weight']).toBe('var(--sp-font-weight-500)');
        expect(r.padding).toBe('var(--sp-space-4) var(--sp-space-8)');
        expect(r['box-shadow']).toBe('var(--sp-shadow-popup)');
    });

    test.each(SIDES)('arrow %s takes --sp-tooltip-bg', (side) => {
        expect(resolved(tooltipCss, tooltipArrow(side))[`border-${side}-color`]).toBe('var(--sp-tooltip-bg)');
    });

    test.each(['top', 'bottom'])('arrow %s shadow is --sp-shadow-popup', (side) => {
        expect(resolved(tooltipCss, tooltipArrow(side))['box-shadow']).toBe('var(--sp-shadow-popup)');
    });

    test('font weight: 500 is the only weight in .tooltip-inner (no leftover 600)', () => {
        const weights = declsFor(tooltipCss, TOOLTIP_INNER).filter((d) => d.prop === 'font-weight').map((d) => d.value);
        expect(weights).toEqual(['var(--sp-font-weight-500)']);
    });

    test('font weight: legacy .tooltip-title is 500 only (no leftover 600)', () => {
        const weights = declsFor(tooltipCss, '.tooltip .tooltip-title').filter((d) => d.prop === 'font-weight').map((d) => d.value);
        expect(weights).toEqual(['var(--sp-font-weight-500)']);
    });
});

describe('3b.4.15 floating tooltip (with_tooltip.css)', () => {
    test('container: colours, radius 4, padding 4x8, --sp-shadow-popup', () => {
        const r = nested(withTooltip, CONTAINER);
        expect(r.background).toBe('var(--sp-tooltip-bg)');
        expect(r.color).toBe('var(--sp-tooltip-text)');
        expect(r['border-radius']).toBe('var(--sp-radius-4)');
        expect(r.padding).toBe('var(--sp-space-4) var(--sp-space-8)');
        expect(r['box-shadow']).toBe('var(--sp-shadow-popup)');
    });

    test('title: 12/500 in --sp-tooltip-text, no leftover 600 or #fff in the rule', () => {
        const decls = withTooltip.get(CONTENT_TITLE)!;
        const r = last(decls);
        expect(r.color).toBe('var(--sp-tooltip-text)');
        expect(r['font-size']).toBe('var(--sp-font-size-12)');
        expect(decls.filter((d) => d.prop === 'font-weight').map((d) => d.value)).toEqual(['var(--sp-font-weight-500)']);
        expect(decls.filter((d) => d.prop === 'color')).toHaveLength(1);
    });

    test('FloatingArrow svg: fill --sp-tooltip-bg', () => {
        expect(nested(withTooltip, CONTAINER_SVG).fill).toBe('var(--sp-tooltip-bg)');
    });
});

describe('3b.4.15 shortcut chip in tooltips', () => {
    test('background --sp-tooltip-chip, colour --sp-tooltip-text', () => {
        const r = nested(shortcutKey, CHIP);
        expect(r['background-color']).toBe('var(--sp-tooltip-chip)');
        expect(r.color).toBe('var(--sp-tooltip-text)');
    });

    test('other chip variants are untouched (no tooltip tokens leak out)', () => {
        for (const [sel, decls] of shortcutKey) {
            if (sel !== CHIP) {
                expect(decls.map((d) => d.value).join(';')).not.toMatch(/--sp-tooltip-/);
            }
        }
    });
});

// ---- 2. arrow consistency: arrow colour equals the container's background token ----------------

describe('3b.4.15 arrow colour matches its container', () => {
    test.each(SIDES)('popover arrow %s == popover background', (side) => {
        expect(resolved(popoverCss, popoverArrow(side))[`border-${side}-color`]).toBe(bgToken(resolved(popoverCss, POPOVER)));
    });

    test.each(SIDES)('tooltip arrow %s == .tooltip-inner background', (side) => {
        expect(resolved(tooltipCss, tooltipArrow(side))[`border-${side}-color`]).toBe(bgToken(resolved(tooltipCss, TOOLTIP_INNER)));
    });

    test('floating tooltip svg fill == container background', () => {
        expect(nested(withTooltip, CONTAINER_SVG).fill).toBe(bgToken(nested(withTooltip, CONTAINER)));
    });

    test('plugin link arrow fill == card background', () => {
        expect(resolved(pluginCss, PLUGIN_ARROW).fill).toBe(bgToken(resolved(pluginCss, PLUGIN)));
    });

    test('no popover arrow uses a tooltip token, and no tooltip arrow uses a popup token', () => {
        for (const side of SIDES) {
            expect(JSON.stringify(declsFor(popoverCss, popoverArrow(side)))).not.toMatch(/--sp-tooltip-/);
            expect(JSON.stringify(declsFor(tooltipCss, tooltipArrow(side)))).not.toMatch(/--sp-popup/);
        }
    });
});

// ---- 3. FloatingArrow: the CSS fill is not beaten by an attribute or inline style ---------------

describe('3b.4.15 FloatingArrow fill', () => {
    test('with_tooltip.tsx passes no fill or style prop to FloatingArrow', () => {
        const src = fs.readFileSync(FILES.withTooltipTsx, 'utf8');
        const m = src.match(/<FloatingArrow\b([\s\S]*?)\/>/);
        expect(m).not.toBeNull();
        expect(m![1]).not.toMatch(/\bfill\b/);
        expect(m![1]).not.toMatch(/\bstyle\b/);
    });

    test('rendered with the props with_tooltip.tsx uses, the svg and path carry no fill attribute or inline fill', () => {
        const floating = document.createElement('div');
        document.body.appendChild(floating);
        const context = {
            placement: 'top',
            elements: {floating},
            middlewareData: {arrow: {x: 4}},
        } as unknown as React.ComponentProps<typeof FloatingArrow>['context'];
        const ref = React.createRef<SVGSVGElement>();
        const {container} = render(React.createElement(FloatingArrow, {ref, context, width: 10, height: 5}));
        const svg = container.querySelector('svg')!;
        expect(svg).not.toBeNull();
        expect(svg.hasAttribute('fill')).toBe(false);
        expect(svg.style.getPropertyValue('fill')).toBe('');
        for (const p of Array.from(svg.querySelectorAll('path'))) {
            expect(p.hasAttribute('fill')).toBe(false);
            expect(p.style.getPropertyValue('fill')).toBe('');
        }
        floating.remove();
    });
});

// ---- 4. plugin link tooltip stays a light popup card ----------------------------------------------

describe('3b.4.15 plugin link tooltip card', () => {
    test('card: --sp-popup, radius 8, --sp-shadow-popup, --sp-border border', () => {
        const r = resolved(pluginCss, PLUGIN);
        expect(r.background).toBe('var(--sp-popup)');
        expect(r['border-radius']).toBe('var(--sp-radius-8)');
        expect(r['box-shadow']).toBe('var(--sp-shadow-popup)');
        expect(r.border).toBe('1px solid var(--sp-border)');
        expect(resolved(pluginCss, PLUGIN_ARROW).fill).toBe('var(--sp-popup)');
    });

    test('no --sp-tooltip-* token anywhere in the file (source and compiled)', () => {
        expect(fs.readFileSync(FILES.pluginLink, 'utf8')).not.toMatch(/--sp-tooltip-/);
        expect(pluginCss).not.toMatch(/--sp-tooltip-/);
    });

    test('no color declaration on the container: text colour is inherited', () => {
        expect(declsFor(pluginCss, PLUGIN).map((d) => d.prop)).not.toContain('color');
    });
});

// ---- ADR-053 on every added line ------------------------------------------------------------------

// Added lines carry an ADR-053 marker; each marked declaration is checked. The expected counts catch a
// changed line that lost its marker (it would otherwise escape the check).
const MARKED = [
    {file: FILES.popover, count: 10},
    {file: FILES.tooltip, count: 14},
    {file: FILES.pluginLink, count: 5},
    {file: FILES.withTooltip, count: 9},
    {file: FILES.shortcutKey, count: 2},
];

function markedDecls(file: string): Decl[] {
    const out: Decl[] = [];
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([\w-]+)\s*:\s*(.+?);\s*(?:\/\/|\/\*)\s*ADR-053/);
        if (m) {
            out.push({prop: m[1], value: m[2]});
        }
    }
    return out;
}

describe('3b.4.15 ADR-053 token use on added lines', () => {
    test.each(MARKED.map((m) => [path.basename(m.file), m.file, m.count] as const))('%s: marked lines are token-clean', (_name, file, count) => {
        const decls = markedDecls(file);
        expect(decls).toHaveLength(count);
        expect(tokenViolations(decls)).toEqual([]);
        for (const d of decls) {
            expect(d.value).toMatch(/var\(--sp-/);
        }
    });

    test('compiled AC selectors in scss files are token-clean on their changed properties', () => {
        const pick = (r: Record<string, string>, props: string[]) => props.map((p) => ({prop: p, value: r[p]}));
        expect(tokenViolations([
            ...pick(resolved(popoverCss, POPOVER), ['background', 'border-radius', 'box-shadow']),
            ...pick(resolved(tooltipCss, TOOLTIP_INNER), ['background', 'color', 'padding', 'border-radius', 'box-shadow', 'font-size', 'font-weight']),
            ...declsFor(pluginCss, PLUGIN),
            ...declsFor(pluginCss, PLUGIN_ARROW),
        ])).toEqual([]);
    });
});

// ---- 6. other .tooltip-inner overrides are unchanged (pinned so a clash is visible in review) -----

describe('3b.4.15 other .tooltip-inner overrides unchanged', () => {
    const billing = compileScss(path.join(srcDir, 'components', 'admin_console', 'billing', 'billing_subscriptions', 'billing_subscriptions.scss'));
    const marketplace = compileScss(path.join(srcDir, 'components', 'plugin_marketplace', 'marketplace_modal.scss'));

    test('billing tooltip keeps its own light card', () => {
        const r = resolved(billing, '.BillingSubscriptions__tooltip.tooltip .tooltip-inner');
        expect(r['background-color']).toBe('var(--sys-center-channel-bg)');
        expect(r.color).toBe('var(--sys-center-channel-color)');
    });

    test('marketplace description tooltip only changes alignment', () => {
        expect(declsFor(marketplace, '.more-modal__description-tooltip .tooltip-inner')).toEqual([{prop: 'text-align', value: 'left'}]);
    });

    test('permissions, admin console and signup overrides set no colour', () => {
        const files = ['components/_permissions.scss', 'routes/_admin-console.scss', 'routes/_signup.scss'];
        for (const f of files) {
            const css = compileScss(path.join(srcDir, 'sass', f));
            postcss.parse(css).walkRules((rule) => {
                if (rule.selector.includes('.tooltip-inner')) {
                    rule.walkDecls((d) => expect(d.prop).not.toMatch(/^(color|background)/));
                }
            });
        }
    });
});
