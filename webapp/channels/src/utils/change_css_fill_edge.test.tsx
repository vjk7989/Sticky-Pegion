// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {render} from '@testing-library/react';
import React from 'react';

import {Preferences} from 'mattermost-redux/constants';
import {changeOpacity} from 'mattermost-redux/utils/theme_utils';

import {
    AcknowledgementIcon,
    ImportantIcon,
    PersistentNotificationsIcon,
    StandardIcon,
    StyledCheckIcon,
    UrgentIcon,
} from 'components/post_priority/post_priority_picker_item';

import {applyTheme, applyThemeStyles} from './utils';

// 3b.3.7 TSX group: runtime `changeCss` rules in applyThemeStyles follow the same rule as the scss sweep. Icon
// targets use `color`, mixed targets keep `fill` only behind `svg:not([fill="none"])` (double quotes, the form
// browsers serialise), so generated stroke icons (fill="none") are never flooded. changeCss stores each rule in its own <style data-class="<selector>"> element.

const LINK = '#123456';
const CENTER = '#abcdef';
const theme = {...Preferences.THEMES.sticky_pigeon_light, type: 'custom' as const, linkColor: LINK, centerChannelColor: CENTER};

// Whitespace and case are normalised; quotes are not, so the attribute-quote style is checked exactly.
const squash = (v: string) => v.replace(/\s+/g, '').toLowerCase();

type Found = {selectorText: string; style: CSSStyleDeclaration};

function changeCssRules(): Found[] {
    return Array.from(document.querySelectorAll<HTMLStyleElement>('style[data-class]')).flatMap((el) =>
        Array.from(el.sheet?.cssRules || []).map((r) => r as CSSStyleRule).filter((r) => typeof r.selectorText === 'string').map((r) => ({selectorText: r.selectorText, style: r.style})));
}

function ruleFor(selector: string): Found | undefined {
    const want = squash(selector);
    return changeCssRules().find((r) => squash(r.selectorText) === want);
}

const parts = (sel: string) => sel.split(',').map((s) => s.trim());

const CARD_ICON = '.app__body .post .card-icon__container.active svg';
const POST_REPLY = '.app__body .post .post__reply';

const GUARDED: Array<[string, () => string]> = [
    ['.app__body .channel-header .pinned-posts-button svg:not([fill="none"])', () => changeOpacity(CENTER, 0.75)],
    ['.app__body .channel-header .channel-header_plugin-dropdown svg:not([fill="none"])', () => changeOpacity(CENTER, 0.75)],
    [
        '.app__body .post.post--compact .post-image__column .post-image__details svg:not([fill="none"]), .app__body .modal .about-modal .about-modal__logo svg:not([fill="none"]), .app__body .edit-post__actions .icon svg:not([fill="none"])',
        () => CENTER,
    ],
    ['.app__body .channel-header .pinned-posts-button:hover svg:not([fill="none"])', () => changeOpacity(LINK, 0.6)],
    ['.app__body .channel-header .channel-header_plugin-dropdown a:hover svg:not([fill="none"])', () => LINK],
];

// Bare-svg fill rules in applyThemeStyles that are not part of this diff.
const UNTOUCHED_BARE_SVG_FILLS = ['.emoji-picker__container .icon--emoji.active svg'];

const clearInjected = () => document.querySelectorAll('style[data-class]').forEach((el) => el.remove());

describe('3b.3.7 applyThemeStyles changeCss icon rules', () => {
    beforeEach(() => {
        clearInjected();
        applyThemeStyles(theme);
    });

    afterAll(clearInjected);

    test('.card-icon__container.active svg gets color: linkColor and no fill', () => {
        const r = ruleFor(CARD_ICON);
        expect(r).toBeDefined();
        expect(squash(r!.style.getPropertyValue('color'))).toBe(squash(LINK));
        expect(r!.style.getPropertyValue('fill')).toBe('');
    });

    test('no changeCss rule touching .card-icon__container sets fill', () => {
        const withFill = changeCssRules().filter((r) => r.selectorText.includes('card-icon__container') && r.style.getPropertyValue('fill'));
        expect(withFill.map((r) => r.selectorText)).toEqual([]);
    });

    test('.post .post__reply still gets fill: linkColor, on its own (not grouped with the card icon)', () => {
        const r = ruleFor(POST_REPLY);
        expect(r).toBeDefined();
        expect(squash(r!.style.getPropertyValue('fill'))).toBe(squash(LINK));
        const grouped = changeCssRules().filter((x) => x.selectorText.includes('post__reply') && parts(x.selectorText).length > 1);
        expect(grouped).toEqual([]);
    });

    test.each(GUARDED)('guarded rule %s: every selector part has :not([fill="none"]) and the fill value is kept', (selector, value) => {
        const r = ruleFor(selector);
        expect(r).toBeDefined();
        for (const p of parts(r!.selectorText)) {
            expect(squash(p)).toMatch(/svg:not\(\[fill="none"\]\)$/);
        }
        expect(squash(r!.style.getPropertyValue('fill'))).toBe(squash(value()));
    });

    test('the old unguarded selectors are gone', () => {
        for (const [selector] of GUARDED) {
            for (const p of parts(selector)) {
                expect(ruleFor(p.replace(':not([fill="none"])', ''))).toBeUndefined();
            }
        }
    });

    test('no fill rule ends in a bare "svg" except the untouched emoji-picker rule', () => {
        const bare = changeCssRules().
            filter((r) => r.style.getPropertyValue('fill')).
            flatMap((r) => parts(r.selectorText)).
            filter((p) => (/svg$/).test(p.trim()));
        expect(bare.map(squash).sort()).toEqual(UNTOUCHED_BARE_SVG_FILLS.map(squash).sort());
    });

    test('re-applying a different theme updates in place: one rule per style element, new values, still no fill', () => {
        const other = {...theme, linkColor: '#fedcba', centerChannelColor: '#010203'};
        applyThemeStyles(other);
        for (const el of Array.from(document.querySelectorAll<HTMLStyleElement>('style[data-class]')).filter((s) => !s.dataset.class!.includes('@media'))) { // @media rules are never matched by selectorText; out of scope
            expect(el.sheet!.cssRules.length).toBeLessThanOrEqual(1);
        }
        const card = ruleFor(CARD_ICON)!;
        expect(squash(card.style.getPropertyValue('color'))).toBe(squash('#fedcba'));
        expect(card.style.getPropertyValue('fill')).toBe('');
        expect(squash(ruleFor(GUARDED[4][0])!.style.getPropertyValue('fill'))).toBe(squash('#fedcba'));
        expect(squash(ruleFor(GUARDED[0][0])!.style.getPropertyValue('fill'))).toBe(squash(changeOpacity('#010203', 0.75)));
    });

    // Browsers serialise attribute values with double quotes; changeCss updates a rule only when
    // `selectorText === className` (utils.tsx changeCss), so a single-quoted guard would add a rule per theme change
    // in a real browser. jsdom keeps the quotes as written, so the selector changeCss receives (stored verbatim in
    // data-class) is pinned byte-for-byte to the browser-serialised form.
    const browserSerialised = (sel: string) => sel.replace(/\[fill='none'\]/g, '[fill="none"]');

    test.each(GUARDED)('pin: selector passed to changeCss is byte-equal to the browser-serialised form: %s', (selector) => {
        const passed = Array.from(document.querySelectorAll<HTMLStyleElement>('style[data-class]')).
            map((el) => el.getAttribute('data-class')!).
            filter((cls) => cls.includes(':not([fill=')).
            filter((cls) => squash(cls).replace(/'/g, '"') === squash(selector));
        expect(passed).toEqual([selector]);
        expect(passed[0]).toBe(browserSerialised(passed[0]));
        expect(passed[0]).not.toContain('\'');
    });

    test('pin: theme A then theme B leaves exactly one rule per guarded selector, holding B\'s value', () => {
        clearInjected();
        const themeA = {...theme, linkColor: '#111111', centerChannelColor: '#222222'};
        const themeB = {...theme, linkColor: '#333333', centerChannelColor: '#444444'};
        const valueB: Record<string, string> = {
            [GUARDED[0][0]]: changeOpacity('#444444', 0.75),
            [GUARDED[1][0]]: changeOpacity('#444444', 0.75),
            [GUARDED[2][0]]: '#444444',
            [GUARDED[3][0]]: changeOpacity('#333333', 0.6),
            [GUARDED[4][0]]: '#333333',
        };
        applyThemeStyles(themeA);
        applyThemeStyles(themeB);
        for (const [selector] of GUARDED) {
            const els = Array.from(document.querySelectorAll<HTMLStyleElement>('style[data-class]')).
                filter((el) => squash(el.getAttribute('data-class')!).replace(/'/g, '"') === squash(selector));
            expect({selector, elements: els.length}).toEqual({selector, elements: 1});
            const rules = Array.from(els[0].sheet!.cssRules) as CSSStyleRule[];
            expect({selector, rules: rules.length}).toEqual({selector, rules: 1});
            expect(rules[0].selectorText).toBe(selector);
            expect(squash(rules[0].style.getPropertyValue('fill'))).toBe(squash(valueB[selector]));
        }
    });

    // changeCss is not exported, so its lookup is driven through applyThemeStyles. It finds its element with
    // querySelector('style[data-class="<selector>"]'); a raw `"` in the selector must be escaped or that throws.
    const stylesFor = (selector: string) => Array.from(document.querySelectorAll<HTMLStyleElement>('style[data-class]')).
        filter((el) => el.getAttribute('data-class') === selector);

    test('double-quoted selectors: applying a theme twice does not throw', () => {
        clearInjected();
        expect(() => {
            applyThemeStyles(theme);
            applyThemeStyles({...theme, linkColor: '#0a0b0c'});
        }).not.toThrow();
    });

    test.each(GUARDED)('double-quoted selector reuses its <style data-class> element on the second call: %s', (selector, value) => {
        clearInjected();
        applyThemeStyles({...theme, linkColor: '#0a0b0c', centerChannelColor: '#0d0e0f'});
        const first = stylesFor(selector);
        expect(first).toHaveLength(1);

        applyThemeStyles(theme);
        const second = stylesFor(selector);
        expect(second).toHaveLength(1);
        expect(second[0]).toBe(first[0]); // same node, updated in place
        expect(second[0].sheet!.cssRules).toHaveLength(1);
        expect(squash((second[0].sheet!.cssRules[0] as CSSStyleRule).style.getPropertyValue('fill'))).toBe(squash(value()));
    });

    test.each([
        [CARD_ICON, 'color'],
        [POST_REPLY, 'fill'],
    ])('selector without quotes still reuses its element and updates in place: %s', (selector, prop) => {
        clearInjected();
        applyThemeStyles({...theme, linkColor: '#0a0b0c'});
        const first = stylesFor(selector);
        expect(first).toHaveLength(1);

        applyThemeStyles(theme);
        const second = stylesFor(selector);
        expect(second).toHaveLength(1);
        expect(second[0]).toBe(first[0]);
        expect(second[0].sheet!.cssRules).toHaveLength(1);
        expect(squash((second[0].sheet!.cssRules[0] as CSSStyleRule).style.getPropertyValue(prop))).toBe(squash(LINK));
    });

    test('applyTheme (the full entry point) produces the same card-icon rule', () => {
        clearInjected();
        applyTheme(theme);
        expect(squash(ruleFor(CARD_ICON)!.style.getPropertyValue('color'))).toBe(squash(LINK));
    });

    test('empty linkColor: the link-colour rules are skipped, not written with an empty value', () => {
        clearInjected();
        applyThemeStyles({...theme, linkColor: ''});
        expect(ruleFor(CARD_ICON)).toBeUndefined();
        expect(ruleFor(POST_REPLY)).toBeUndefined();
        expect(ruleFor(GUARDED[0][0])).toBeDefined(); // centerChannelColor rules still written
    });

    test('empty centerChannelColor: the guarded centre-colour rules are skipped', () => {
        clearInjected();
        applyThemeStyles({...theme, centerChannelColor: ''});
        expect(ruleFor(GUARDED[0][0])).toBeUndefined();
        expect(ruleFor(CARD_ICON)).toBeDefined();
    });
});

describe('3b.3.7 changeCss guard in a real DOM', () => {
    beforeAll(() => {
        clearInjected();
        applyThemeStyles(theme);
    });

    afterAll(clearInjected);

    const fillRulesMatching = (el: Element) => changeCssRules().
        filter((r) => r.style.getPropertyValue('fill')).
        filter((r) => {
            try {
                return el.matches(r.selectorText);
            } catch {
                return false;
            }
        });

    function renderIn(kind: 'pinned' | 'card') {
        const tree = kind === 'pinned' ? (
            <div className='app__body'>
                <div className='channel-header'>
                    <button className='pinned-posts-button'>
                        <svg
                            data-testid='stroke'
                            fill='none'
                            stroke='currentColor'
                        />
                        <svg data-testid='solid'><path d='M0 0h1v1H0z'/></svg>
                    </button>
                </div>
            </div>
        ) : (
            <div className='app__body'>
                <div className='post'>
                    <button className='card-icon__container active'>
                        <svg
                            data-testid='stroke'
                            fill='none'
                            stroke='currentColor'
                        />
                    </button>
                </div>
            </div>
        );
        return render(tree);
    }

    test('pinned-posts-button: stroke svg matches no fill rule, solid svg does', () => {
        const {getByTestId} = renderIn('pinned');
        expect(fillRulesMatching(getByTestId('stroke'))).toEqual([]);
        expect(fillRulesMatching(getByTestId('solid')).length).toBeGreaterThan(0);
    });

    test('active card icon: stroke svg matches the color rule and no fill rule', () => {
        const {getByTestId} = renderIn('card');
        const svg = getByTestId('stroke');
        expect(fillRulesMatching(svg)).toEqual([]);
        expect(svg.matches(ruleFor(CARD_ICON)!.selectorText)).toBe(true);
    });
});

describe('3b.3.7 post_priority_picker_item styled icons use color', () => {
    const icons: Array<[string, React.ComponentType<any>, string]> = [
        ['StyledCheckIcon', StyledCheckIcon, 'var(--button-bg)'],
        ['UrgentIcon', UrgentIcon, 'rgb(var(--semantic-color-danger))'],
        ['ImportantIcon', ImportantIcon, 'rgb(var(--semantic-color-info))'],
        ['StandardIcon', StandardIcon, 'rgba(var(--center-channel-color-rgb), 0.75)'],
        ['AcknowledgementIcon', AcknowledgementIcon, 'rgba(var(--center-channel-color-rgb), 0.75)'],
        ['PersistentNotificationsIcon', PersistentNotificationsIcon, 'rgba(var(--center-channel-color-rgb), 0.75)'],
    ];

    // styled-components injects its CSS into <style data-styled> in the test env.
    function styledDeclsFor(el: Element): Array<[string, string]> {
        const out: Array<[string, string]> = [];
        for (const sheet of Array.from(document.styleSheets)) {
            const owner = sheet.ownerNode as Element | null;
            if (owner?.hasAttribute?.('data-class')) { // jsdom leaves ownerNode unset for styled-components sheets
                continue;
            }
            for (const rule of Array.from(sheet.cssRules) as CSSStyleRule[]) {
                let matches = false;
                try {
                    matches = Boolean(rule.selectorText) && el.matches(rule.selectorText);
                } catch {
                    matches = false;
                }
                if (matches) {
                    for (let i = 0; i < rule.style.length; i++) {
                        const p = rule.style[i];
                        out.push([p, rule.style.getPropertyValue(p)]);
                    }
                }
            }
        }
        return out;
    }

    test.each(icons)('%s renders a stroke svg with its colour as color and no fill style', (_name, Icon, color) => {
        const {container} = render(<Icon size={18}/>);
        const svg = container.querySelector('svg')!;
        expect(svg).not.toBeNull();
        expect(svg.getAttribute('fill')).toBe('none');
        expect(svg.getAttribute('stroke')).toBe('currentColor');

        const decls = styledDeclsFor(svg);
        expect(decls.length).toBeGreaterThan(0);
        expect(decls.filter(([p]) => p === 'color').map(([, v]) => squash(v))).toContain(squash(color));
        expect(decls.filter(([p]) => p === 'fill')).toEqual([]);
        expect(svg.style.fill).toBe('none');
    });

    test('StyledCheckIcon keeps its layout declarations (display flex, margin-left 24px)', () => {
        const {container} = render(<StyledCheckIcon/>);
        const decls = new Map(styledDeclsFor(container.querySelector('svg')!));
        expect(decls.get('display')).toBe('flex');
        expect(decls.get('margin-left')).toBe('24px');
    });
});
