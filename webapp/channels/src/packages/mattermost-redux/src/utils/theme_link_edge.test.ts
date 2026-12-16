// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import cssVars from 'css-vars-ponyfill';

import type {GlobalState} from '@mattermost/types/store';

import {Preferences} from 'mattermost-redux/constants';
import * as Selectors from 'mattermost-redux/selectors/entities/preferences';
import type {Theme} from 'mattermost-redux/selectors/entities/preferences';
import {setThemeDefaults} from 'mattermost-redux/utils/theme_utils';

import {applyThemeStyles} from 'utils/utils';

jest.mock('css-vars-ponyfill', () => jest.fn());

// Edge cases for 3b.7.9 (ADR-067): built-in link and new-message separator colours meet WCAG AA 4.5.

const LIGHT = Preferences.THEMES.sticky_pigeon_light;
const DARK = Preferences.THEMES.sticky_pigeon_dark;
const OLD_LINK = '#377ae6';

const tokensPath = path.resolve(__dirname, '../../../../sass/base/_sp_tokens.scss');
const tokens = fs.readFileSync(tokensPath, 'utf8').replace(/^\s*\/\/.*$/gm, '');

type RGB = [number, number, number];

function hex(color: string): RGB {
    const c = color.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16)) as RGB;
}

function luminance([r, g, b]: RGB): number {
    const lin = (v: number) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return (0.2126 * lin(r)) + (0.7152 * lin(g)) + (0.0722 * lin(b));
}

function contrast(fg: RGB, bg: RGB): number {
    const a = luminance(fg);
    const b = luminance(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// An rgba overlay of `fg` at `alpha` on an opaque `bg`.
function over(bg: RGB, fg: RGB, alpha: number): RGB {
    return bg.map((v, i) => Math.round((v * (1 - alpha)) + (fg[i] * alpha))) as RGB;
}

// Declarations of the first :root / html[data-sp-theme] block whose selector list contains `selector`.
function tokenBlock(selector: string): Record<string, string> {
    const re = /([^{}]+)\{([^}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(tokens)) !== null) {
        const selectors = m[1].split(',').map((s) => s.trim());
        if (selectors.includes(selector)) {
            const decls: Record<string, string> = {};
            for (const d of m[2].split(';')) {
                const i = d.indexOf(':');
                if (i > 0) {
                    decls[d.slice(0, i).trim()] = d.slice(i + 1).trim();
                }
            }
            return decls;
        }
    }
    throw new Error(`no token block for ${selector}`);
}

const rootTokens = tokenBlock(':root');
const lightTokens = tokenBlock('html[data-sp-theme="light"]');
const darkTokens = tokenBlock('html[data-sp-theme="dark"]');

// Alpha of a `rgba(var(--sp-text-base-rgb), a)` overlay token.
function overlayAlpha(name: string): number {
    const m = rootTokens[name]?.match(/^rgba\(var\(--sp-text-base-rgb\),\s*([\d.]+)\)$/);
    if (!m) {
        throw new Error(`${name} is not a text-base overlay: ${rootTokens[name]}`);
    }
    return parseFloat(m[1]);
}

function opaque(block: Record<string, string>, name: string): RGB {
    const v = block[name];
    expect(v).toMatch(/^#[0-9a-fA-F]{6}$/);
    return hex(v);
}

// Surfaces where post text and links render, per built-in theme.
function surfaces(theme: Theme, block: Record<string, string>): Array<[string, RGB]> {
    const bg = hex(theme.centerChannelBg);
    const text = hex(theme.centerChannelColor);
    return [
        ['centerChannelBg', bg],
        ['RHS (--sp-panel-bg = centre bg)', bg],
        ['--sp-app-bg', opaque(block, '--sp-app-bg')],
        ['--sp-popup', opaque(block, '--sp-popup')],
        ['--sp-popup-hover', opaque(block, '--sp-popup-hover')],
        ['--sp-list-row', opaque(block, '--sp-list-row')],
        ['--sp-hover over centre bg', over(bg, text, overlayAlpha('--sp-hover'))],
        ['--sp-selected over centre bg (post--highlight)', over(bg, text, overlayAlpha('--sp-selected'))],
        ['pinned/flagged rgba(button-bg, .08) over centre bg', over(bg, hex(theme.buttonBg), 0.08)],
    ];
}

const HEAD_LIGHT_UNCHANGED = {
    type: 'Sticky Pigeon Light',
    sidebarBg: '#fbfbfc',
    sidebarText: '#323232',
    sidebarUnreadText: '#000000',
    sidebarTextHoverBg: '#f1f1f2',
    sidebarTextActiveBorder: '#205dc2',
    sidebarTextActiveColor: '#000000',
    sidebarHeaderBg: '#fbfbfc',
    sidebarHeaderTextColor: '#000000',
    sidebarTeamBarBg: '#fbfbfc',
    onlineIndicator: '#05a05c',
    awayIndicator: '#9099a2',
    dndIndicator: '#cb4b42',
    mentionBg: '#205dc2',
    mentionBj: '#205dc2',
    mentionColor: '#ffffff',
    centerChannelBg: '#ffffff',
    centerChannelColor: '#333333',
    buttonBg: '#205dc2',
    buttonColor: '#ffffff',
    errorTextColor: '#cb4b42',
    mentionHighlightBg: '#f59e0b',
    mentionHighlightLink: '#000000',
    codeTheme: 'github',
};

const HEAD_DARK_UNCHANGED = {
    type: 'Sticky Pigeon Dark',
    sidebarBg: '#0e0f10',
    sidebarText: '#cfcfcf',
    sidebarUnreadText: '#ffffff',
    sidebarTextHoverBg: '#18191a',
    sidebarTextActiveBorder: '#5190ec',
    sidebarTextActiveColor: '#ffffff',
    sidebarHeaderBg: '#0e0f10',
    sidebarHeaderTextColor: '#ffffff',
    sidebarTeamBarBg: '#0e0f10',
    onlineIndicator: '#05a05c',
    awayIndicator: '#9099a2',
    dndIndicator: '#cb4b42',
    mentionBg: '#5190ec',
    mentionBj: '#5190ec',
    mentionColor: '#ffffff',
    centerChannelBg: '#161719',
    centerChannelColor: '#d0d1d1',
    newMessageSeparator: '#f47758',
    buttonBg: '#205dc2',
    buttonColor: '#ffffff',
    errorTextColor: '#cb4b42',
    mentionHighlightBg: '#333333',
    mentionHighlightLink: '#fcd34d',
    codeTheme: 'monokai',
};

function stateWith(preferences: Record<string, {value: string}>) {
    return {
        entities: {
            general: {config: {}, systemDarkMode: false},
            teams: {currentTeamId: ''},
            preferences: {myPreferences: preferences},
        },
    } as unknown as GlobalState;
}

function without<T extends object>(obj: T, ...keys: string[]): Partial<T> {
    return Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k))) as Partial<T>;
}

const lastCssVars = (): Record<string, string> => {
    const calls = jest.mocked(cssVars).mock.calls;
    return (calls[calls.length - 1][0] as {variables: Record<string, string>}).variables;
};

describe('3b.7.9 built-in link and separator colours (ADR-067)', () => {
    describe('AC values', () => {
        test('light: linkColor #205dc2, newMessageSeparator #c43e26', () => {
            expect(LIGHT.linkColor).toBe('#205dc2');
            expect(LIGHT.newMessageSeparator).toBe('#c43e26');
        });

        test('dark: linkColor #6aa0f0, newMessageSeparator stays #f47758', () => {
            expect(DARK.linkColor).toBe('#6aa0f0');
            expect(DARK.newMessageSeparator).toBe('#f47758');
        });

        test('the old shared link #377ae6 failed 4.5 on both centre backgrounds (why the change was needed)', () => {
            expect(contrast(hex(OLD_LINK), hex(LIGHT.centerChannelBg))).toBeLessThan(4.5);
            expect(contrast(hex(OLD_LINK), hex(DARK.centerChannelBg))).toBeLessThan(4.5);
        });
    });

    describe('link >= 4.5 on every built-in surface where links appear', () => {
        test.each(surfaces(LIGHT, lightTokens))('light link on %s', (_, bg) => {
            expect(contrast(hex(LIGHT.linkColor), bg)).toBeGreaterThanOrEqual(4.5);
        });

        test.each(surfaces(DARK, darkTokens))('dark link on %s', (_, bg) => {
            expect(contrast(hex(DARK.linkColor), bg)).toBeGreaterThanOrEqual(4.5);
        });

        test('the surface tokens used above are the ones the brief names', () => {
            expect(lightTokens['--sp-app-bg'].toLowerCase()).toBe('#f1f1f4');
            expect(darkTokens['--sp-popup'].toLowerCase()).toBe('#1f2328');
            expect(darkTokens['--sp-popup-hover'].toLowerCase()).toBe('#2c3139');
            expect(rootTokens['--sp-panel-bg']).toBe('var(--center-channel-bg)');
        });

        // Inside a mention highlight the link colour is replaced by mentionHighlightLink (_mentions.scss),
        // so linkColor itself never sits on mentionHighlightBg.
        test.each([['light', LIGHT], ['dark', DARK]] as const)('%s mentionHighlightLink on mentionHighlightBg >= 4.5', (_, theme) => {
            expect(contrast(hex(theme.mentionHighlightLink), hex(theme.mentionHighlightBg))).toBeGreaterThanOrEqual(4.5);
        });
    });

    describe('new-message separator', () => {
        test('light separator >= 4.5 on the light centre bg', () => {
            expect(contrast(hex(LIGHT.newMessageSeparator), hex(LIGHT.centerChannelBg))).toBeGreaterThanOrEqual(4.5);
        });

        test('dark separator >= 4.5 on the dark centre bg', () => {
            const ratio = contrast(hex(DARK.newMessageSeparator), hex(DARK.centerChannelBg));
            expect(ratio).toBeGreaterThanOrEqual(4.5);

            // The plan quoted "about 6.9:1"; the WCAG formula gives ~6.5:1. Still well above 4.5.
            expect(ratio).toBeGreaterThan(6.4);
            expect(ratio).toBeLessThan(6.6);
        });

        test('the separator boundary: the old light separator #f47758 failed 4.5 on white', () => {
            expect(contrast(hex('#f47758'), hex('#ffffff'))).toBeLessThan(4.5);
        });
    });

    describe('no other built-in value changed', () => {
        test('light: every key except linkColor / newMessageSeparator equals HEAD', () => {
            const rest = without(LIGHT, 'linkColor', 'newMessageSeparator');
            expect(rest).toEqual(HEAD_LIGHT_UNCHANGED);
        });

        test('dark: every key except linkColor equals HEAD', () => {
            const rest = without(DARK, 'linkColor');
            expect(rest).toEqual(HEAD_DARK_UNCHANGED);
        });

        test('no built-in theme was added or removed', () => {
            expect(Object.keys(Preferences.THEMES).sort()).toEqual(['sticky_pigeon_dark', 'sticky_pigeon_light']);
        });
    });

    describe('stored built-in theme with the old saved linkColor', () => {
        const staleLight = {...LIGHT, linkColor: OLD_LINK, newMessageSeparator: '#f47758'};
        const staleDark = {...DARK, linkColor: OLD_LINK};

        test('setThemeDefaults: the built-in type wins and returns the preset object itself', () => {
            expect(setThemeDefaults(staleLight)).toBe(LIGHT);
            expect(setThemeDefaults(staleLight).linkColor).toBe('#205dc2');
            expect(setThemeDefaults(staleLight).newMessageSeparator).toBe('#c43e26');
            expect(setThemeDefaults(staleDark)).toBe(DARK);
            expect(setThemeDefaults(staleDark).linkColor).toBe('#6aa0f0');
        });

        test('setThemeDefaults: a type-only built-in preference also resolves to the new colours', () => {
            expect(setThemeDefaults({type: 'Sticky Pigeon Light'}).linkColor).toBe('#205dc2');
        });

        test('getTheme selector: a saved stale built-in preference resolves to the new preset', () => {
            const theme = Selectors.getTheme(stateWith({'theme--': {value: JSON.stringify(staleLight)}}));
            expect(theme).toBe(LIGHT);
            expect(theme.linkColor).toBe('#205dc2');
        });

        // Documented behaviour, not changed here: applyThemeStyles classifies the theme as built-in through
        // setThemeDefaults, but writes --link-color from the object it was given. Callers pass the
        // selector output (already normalised), so a raw stale object only reaches it if a caller skips it.
        test('applyThemeStyles with a raw stale object: data-sp-theme is built-in, but --link-color keeps the saved value', () => {
            applyThemeStyles(staleLight as Theme);
            expect(document.documentElement.dataset.spTheme).toBe('light');
            expect(lastCssVars()['link-color']).toBe(OLD_LINK);
        });

        test('applyThemeStyles with the normalised theme writes the new link and separator', () => {
            applyThemeStyles(setThemeDefaults(staleLight));
            expect(lastCssVars()['link-color']).toBe('#205dc2');
            expect(lastCssVars()['new-message-separator']).toBe('#c43e26');
        });

        test('a type that only differs in case is not built-in: the saved value wins', () => {
            const theme = setThemeDefaults({...staleLight, type: 'sticky pigeon light'} as unknown as Partial<Theme>);
            expect(theme).not.toBe(LIGHT);
            expect(theme.linkColor).toBe(OLD_LINK);
        });
    });

    describe('custom themes are unchanged', () => {
        test('a custom theme keeps its own linkColor and separator', () => {
            const theme = setThemeDefaults({...LIGHT, type: 'custom', linkColor: OLD_LINK, newMessageSeparator: '#f47758'});
            expect(theme.linkColor).toBe(OLD_LINK);
            expect(theme.newMessageSeparator).toBe('#f47758');
        });

        test('a custom theme based on dark keeps its own linkColor', () => {
            expect(setThemeDefaults({...DARK, type: 'custom', linkColor: OLD_LINK}).linkColor).toBe(OLD_LINK);
        });

        test('an upper-case custom linkColor is only lower-cased', () => {
            expect(setThemeDefaults({...LIGHT, type: 'custom', linkColor: '#377AE6'}).linkColor).toBe(OLD_LINK);
        });

        // Not a value change to custom themes: a custom theme that never stored these keys has always
        // filled them from the light preset, which now carries the new colours.
        test('a custom theme missing linkColor / newMessageSeparator inherits the new light defaults', () => {
            const partial = without({...LIGHT, type: 'custom' as const}, 'linkColor', 'newMessageSeparator');
            const theme = setThemeDefaults(partial);
            expect(theme.linkColor).toBe('#205dc2');
            expect(theme.newMessageSeparator).toBe('#c43e26');
        });

        test('applyThemeStyles writes a custom linkColor through unchanged', () => {
            const custom = setThemeDefaults({...LIGHT, type: 'custom', linkColor: OLD_LINK});
            applyThemeStyles(custom);
            expect(document.documentElement.dataset.spTheme).toBe('custom-light');
            expect(lastCssVars()['link-color']).toBe(OLD_LINK);
        });
    });
});
