// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {render} from '@testing-library/react';
import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';
import {IntlProvider} from 'react-intl';

import LoadingSpinner from 'components/widgets/loading/loading_spinner';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.4.30: loader (docs/plans/phase-3b-restyle.md §2, §1, §8). _loading-spinner.scss, _loading.scss and the
// .view-image__loading block of _files.scss are checked as compiled CSS. The cascade tests render the real
// LoadingSpinner, inside and outside .view-image__loading, and resolve !important, specificity and source order.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const sassDir = path.join(channelsRoot, 'src', 'sass');

const spinnerCss = compileScss(path.join(sassDir, 'widgets', 'loading', '_loading-spinner.scss'));
const loadingCss = compileScss(path.join(sassDir, 'routes', '_loading.scss'));
const filesCss = compileScss(path.join(sassDir, 'components', '_files.scss'));
const postCss = compileScss(path.join(sassDir, 'components', '_post.scss'));

const RING = '.LoadingSpinner .spinner:not(.fa):not(.PigeonLoader)';
const PREVIEW_RING = '.view-image__loading .LoadingSpinner .spinner:not(.fa):not(.PigeonLoader)';
const SCREEN_SPINNER = '.loading-screen .loading__content .LoadingSpinner';

const RING_BG = 'conic-gradient(transparent, var(--sp-loader-accent, var(--sp-primary))), var(--sp-divider)';
const PREVIEW_BG = 'conic-gradient(rgba(255, 255, 255, 0), rgba(255, 255, 255, 0.64)), rgba(255, 255, 255, 0.1)';

// The white preview arc carries over the Compass ring values that _files.scss .view-image__loading forced
// through --center-channel-color-rgb: 255, 255, 255 (it sits on a black backdrop).
const PREVIEW_ALLOWED = ['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.64)', 'rgba(255, 255, 255, 0.1)'];

function resolved(css: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

// ---- 1. compiled values ---------------------------------------------------------------------------

describe('3b.4.30 compiled values', () => {
    test('loading screen spinner: --sp-text-secondary, 14 / 500 kept', () => {
        expect(resolved(loadingCss, SCREEN_SPINNER)).toEqual({
            color: 'var(--sp-text-secondary)',
            'font-size': '14px',
            'font-weight': '500',
        });
    });

    test('Compass ring: arc --sp-loader-accent falling back to --sp-primary over a --sp-divider track', () => {
        expect(resolved(spinnerCss, RING)).toEqual({background: RING_BG, 'vertical-align': 'middle'});
    });

    test('Compass ring: no hex fallback and no theme var in the arc', () => {
        const bg = resolved(spinnerCss, RING).background;
        expect(bg).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        expect(bg).not.toMatch(/--button-bg|--center-channel/);
        expect(tokenViolations([{prop: 'background', value: bg}])).toEqual([]);
    });

    test('preview ring: white arc over a faint white track', () => {
        expect(resolved(spinnerCss, PREVIEW_RING)).toEqual({background: PREVIEW_BG});
    });

    test('preview ring: the only token-rule hits are the allow-listed white literals', () => {
        const hits = tokenViolations([{prop: 'background', value: PREVIEW_BG}]);
        expect(hits).toHaveLength(1); // one rgb-literal message for the whole value
        let rest = PREVIEW_BG;
        for (const lit of PREVIEW_ALLOWED) {
            rest = rest.split(lit).join('');
        }
        expect(rest).not.toMatch(/rgba?\(|#[0-9a-f]{3,8}\b/i);
    });

    test('the _files.scss source of the white arc is still there (black backdrop, white Compass ring)', () => {
        expect(resolved(filesCss, '.view-image__loading').background).toBe('rgb(0, 0, 0)');
        expect(resolved(filesCss, '.view-image__loading .spinner')['--center-channel-color-rgb']).toBe('255, 255, 255');
    });

    test('the loader tokens are declared', () => {
        const tokens = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));
        const declared = new Set<string>();
        postcss.parse(tokens).walkDecls((d) => {
            declared.add(d.prop);
        });
        for (const t of ['--sp-primary', '--sp-divider', '--sp-text-secondary']) {
            expect(declared.has(t)).toBe(true);
        }
    });
});

// ---- 2. shimmer unchanged ---------------------------------------------------------------------------

describe('3b.4.30 post-message shimmer unchanged', () => {
    test('.post-message__shimmer keeps its old gradient stops, radius and animation', () => {
        expect(resolved(postCss, '.post-message__shimmer')).toEqual({
            position: 'absolute',
            'z-index': '999',
            top: '0',
            right: '0',
            bottom: '0',
            left: '0',
            'border-radius': '4px',
            animation: 'post-message-shimmer 3.5s linear infinite',
            background: 'linear-gradient(110deg, rgba(var(--center-channel-bg-rgb), 0.4) 0%, rgba(var(--center-channel-bg-rgb), 0.4) 40%, var(--center-channel-bg) 50%, rgba(var(--center-channel-bg-rgb), 0.4) 60%, rgba(var(--center-channel-bg-rgb), 0.4) 100%)',
            'background-size': '300% 100%',
            'pointer-events': 'none',
        });
    });
});

// ---- 3. cascade ------------------------------------------------------------------------------------------

type Spec = [number, number, number];

function specificity(sel: string): Spec {
    const s = sel.replace(/::[\w-]+/g, ' x');
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!not\b|is\b|where\b)[\w-]+/g) ?? []).length;
    const types = (s.replace(/\[[^\]]+\]|\([^)]*\)/g, '').match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
    return [ids, classes, types];
}

const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

function inAtRule(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return true;
        }
    }
    return false;
}

type CRule = {selectors: string[]; decls: Array<{prop: string; value: string; important: boolean}>; order: number};

const RULES: CRule[] = [];
for (const css of [spinnerCss, filesCss, loadingCss]) {
    postcss.parse(css).walkRules((rule) => {
        if (inAtRule(rule)) {
            return;
        }
        const decls: CRule['decls'] = [];
        rule.walkDecls((d) => {
            if (d.parent === rule) {
                decls.push({prop: d.prop, value: d.value, important: Boolean(d.important)});
            }
        });
        RULES.push({selectors: rule.selectors, decls, order: RULES.length});
    });
}

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

type Hit = {imp: boolean; spec: Spec; order: number; value: string; selector: string};

function winner(el: Element, prop: string): Hit | undefined {
    let best: Hit | undefined;
    for (const r of RULES) {
        const matching = r.selectors.filter((s) => safeMatches(el, s));
        if (!matching.length) {
            continue;
        }
        const sorted = [...matching].sort((a, b) => cmpSpec(specificity(a), specificity(b)));
        const selector = sorted[sorted.length - 1];
        const spec = specificity(selector);
        for (const d of r.decls) {
            if (d.prop !== prop) {
                continue;
            }
            const hit = {imp: d.important, spec, order: r.order, value: d.value, selector};
            const c = best ? cmpSpec(spec, best.spec) : 1;
            if (!best || (hit.imp && !best.imp) || (hit.imp === best.imp && (c > 0 || (c === 0 && r.order >= best.order)))) {
                best = hit;
            }
        }
    }
    return best;
}

function computedColor(el: Element): string | undefined {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const w = winner(e, 'color');
        if (w && w.value !== 'inherit') {
            return w.value;
        }
    }
    return undefined;
}

function renderIn(wrapperClasses: string[], props: React.ComponentProps<typeof LoadingSpinner> = {}): Element {
    let tree: React.ReactElement = React.createElement(LoadingSpinner, props);
    for (const cls of [...wrapperClasses].reverse()) {
        tree = React.createElement('div', {className: cls}, tree);
    }
    const {container} = render(React.createElement(IntlProvider, {locale: 'en', messages: {}}, tree));
    const el = container.querySelector('.LoadingSpinner');
    if (!el) {
        throw new Error('no .LoadingSpinner');
    }
    return el;
}

function ring(root: Element): Element {
    const el = root.querySelector('.spinner');
    if (!el) {
        throw new Error('no .spinner');
    }
    return el;
}

describe('3b.4.30 cascade on a rendered LoadingSpinner', () => {
    test('default (16, Compass ring) outside the preview: accent arc over divider track', () => {
        const el = ring(renderIn([]));
        expect(el.classList.contains('fa')).toBe(false);
        expect(winner(el, 'background')?.value).toBe(RING_BG);
    });

    test('inside .view-image__loading: the white preview arc wins by specificity, not source order', () => {
        const el = ring(renderIn(['view-image__loading']));
        const w = winner(el, 'background')!;
        expect(w.value).toBe(PREVIEW_BG);
        expect(w.selector).toBe(PREVIEW_RING);
        expect(cmpSpec(specificity(PREVIEW_RING), specificity(RING))).toBeGreaterThan(0);
    });

    test('inside .view-image__loading: the Compass white var is still set on the ring', () => {
        const el = ring(renderIn(['view-image__loading']));
        expect(winner(el, '--center-channel-color-rgb')?.value).toBe('255, 255, 255');
    });

    test('legacy Font Awesome spinner (.fa) gets no ring background, inside or outside the preview', () => {
        expect(winner(ring(renderIn([], {legacy: true})), 'background')).toBeUndefined();
        expect(winner(ring(renderIn(['view-image__loading'], {legacy: true})), 'background')).toBeUndefined();
    });

    test('loading screen: the spinner text is --sp-text-secondary', () => {
        const el = renderIn(['loading-screen', 'loading__content'], {text: 'Loading'});
        expect(el.classList.contains('with-text')).toBe(true);
        expect(computedColor(el)).toBe('var(--sp-text-secondary)');
    });

    test('outside the loading screen the spinner sets no colour of its own', () => {
        expect(winner(renderIn([]), 'color')).toBeUndefined();
    });

    // The ring background only reads as a ring through the Compass Spinner's radial mask. The pigeon
    // (size >= 24) is rendered with className 'spinner' too, and has no mask.
    // Fix round 2 excludes it with :not(.PigeonLoader).
    test.each([
        ['24', []],
        ['24', ['view-image__loading']],
        ['48', []],
        ['48', ['view-image__loading']],
    ] as Array<['24' | '48', string[]]>)('pigeon loader size %s in [%s] gets no conic ring background (it has no ring mask)', (size, wrappers) => {
        const el = ring(renderIn(wrappers, {size}));
        expect(el.classList.contains('PigeonLoader')).toBe(true);
        expect(el.classList.contains('spinner')).toBe(true);
        expect(winner(el, 'background')).toBeUndefined();
    });

    test('size 20 (just under the pigeon threshold) is still the Compass ring and gets the arc', () => {
        const el = ring(renderIn([], {size: '20'}));
        expect(el.classList.contains('PigeonLoader')).toBe(false);
        expect(winner(el, 'background')?.value).toBe(RING_BG);
    });

    test('specificity: base ring (0,4,0), preview override (0,5,0)', () => {
        expect(specificity(RING)).toEqual([0, 4, 0]);
        expect(specificity(PREVIEW_RING)).toEqual([0, 5, 0]);
    });

    test('the compiled file has exactly these two background rules, both excluding .PigeonLoader', () => {
        const bgSelectors: string[] = [];
        postcss.parse(spinnerCss).walkDecls('background', (d) => {
            bgSelectors.push(...(d.parent as Rule).selectors);
        });
        expect(bgSelectors).toEqual([RING, PREVIEW_RING]);
    });

    // Accepted as-is (fix round 2): the base ring (0,4,0) also beats Compass's ._spinner--inverted (0,1,0), so an
    // inverted Compass spinner inside .LoadingSpinner would lose its inverted colours. LoadingSpinner never passes
    // `inverted` today.

    test('our ring rule out-specifies the Compass Spinner background, so the token arc is what shows', () => {
        const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', '@mattermost', 'compass-ui', 'dist', 'components', 'spinner', 'Spinner.css')).find((f) => fs.existsSync(f));
        expect(file).toBeDefined();
        const compass: string[] = [];
        postcss.parse(fs.readFileSync(file!, 'utf8')).walkDecls('background', (d) => {
            compass.push(...(d.parent as Rule).selectors);
        });
        expect(compass.length).toBeGreaterThan(0);
        for (const sel of compass) {
            expect(cmpSpec(specificity(RING), specificity(sel))).toBeGreaterThan(0);
        }
    });
});
