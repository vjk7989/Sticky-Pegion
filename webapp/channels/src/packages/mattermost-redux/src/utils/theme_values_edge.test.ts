// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import type {GlobalState} from '@mattermost/types/store';

import {Preferences} from 'mattermost-redux/constants';
import * as Selectors from 'mattermost-redux/selectors/entities/preferences';
import type {Theme} from 'mattermost-redux/selectors/entities/preferences';
import {isDarkTheme, setThemeDefaults} from 'mattermost-redux/utils/theme_utils';

// Edge cases for the Huly theme values (plan 3b.2.3, ADR-044, decisions D1 and D3).

const LIGHT = Preferences.THEMES.sticky_pigeon_light;
const DARK = Preferences.THEMES.sticky_pigeon_dark;

// Preset keys at HEAD before ADR-044 (from `git show HEAD:.../constants/preferences.ts`).
const HEAD_PRESET_KEYS = [
    'type', 'sidebarBg', 'sidebarText', 'sidebarUnreadText', 'sidebarTextHoverBg', 'sidebarTextActiveBorder',
    'sidebarTextActiveColor', 'sidebarHeaderBg', 'sidebarHeaderTextColor', 'sidebarTeamBarBg', 'onlineIndicator',
    'awayIndicator', 'dndIndicator', 'mentionBg', 'mentionBj', 'mentionColor', 'centerChannelBg', 'centerChannelColor',
    'newMessageSeparator', 'linkColor', 'buttonBg', 'buttonColor', 'errorTextColor', 'mentionHighlightBg',
    'mentionHighlightLink', 'codeTheme',
];

// Colours the presets carried before ADR-044.
const OLD_LIGHT_COLORS = {
    sidebarText: '#3c4149',
    sidebarTextHoverBg: '#e0e0e0',
    sidebarTextActiveBorder: '#6e79d6',
    sidebarTeamBarBg: '#d9d9dd',
    awayIndicator: '#f59e0b',
    mentionBg: '#6e79d6',
    mentionBj: '#6e79d6',
    centerChannelColor: '#3c4149',
    newMessageSeparator: '#6e79d6',
};
const OLD_DARK_COLORS = {
    sidebarText: '#8a8f98',
    sidebarTextHoverBg: '#22262b',
    sidebarTextActiveBorder: '#5e6ad2',
    awayIndicator: '#fcd34d',
    mentionBg: '#5e6ad2',
    mentionBj: '#5e6ad2',
    centerChannelColor: '#8a8f98',
    newMessageSeparator: '#5e6ad2',
};

const NON_COLOR_KEYS = ['type', 'codeTheme'];
const HEX = /^#[0-9a-f]{6}$/;

function luminance(hex: string): number {
    const c = hex.replace('#', '');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.substring(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

// Composites fg at the given alpha over an opaque bg and returns the opaque hex.
function composite(bg: string, fg: string, alpha: number): string {
    const channel = (hex: string, i: number) => parseInt(hex.replace('#', '').substring(i, i + 2), 16);
    return '#' + [0, 2, 4].map((i) => Math.round(((1 - alpha) * channel(bg, i)) + (alpha * channel(fg, i))).toString(16).padStart(2, '0')).join('');
}

function stateWith(preferences: Record<string, {value: string}>, config: Record<string, string | undefined> = {}, systemDarkMode = false) {
    return {
        entities: {
            general: {config, systemDarkMode},
            teams: {currentTeamId: ''},
            preferences: {myPreferences: preferences},
        },
    } as unknown as GlobalState;
}

const globalPref = (value: string) => ({'theme--': {value}});

describe('Sticky Pigeon theme values (ADR-044)', () => {
    describe('AC: text is Huly .8 alpha made opaque', () => {
        test('centerChannelColor dark #d0d1d1 / light #333333', () => {
            expect(DARK.centerChannelColor).toBe('#d0d1d1');
            expect(LIGHT.centerChannelColor).toBe('#333333');
        });

        test('sidebarText dark #cfcfcf / light #323232', () => {
            expect(DARK.sidebarText).toBe('#cfcfcf');
            expect(LIGHT.sidebarText).toBe('#323232');
        });
    });

    describe('AC: accent, buttons, link', () => {
        test('accent #5190ec on dark for active border and mention badge (and the old name mentionBj)', () => {
            expect(DARK.sidebarTextActiveBorder).toBe('#5190ec');
            expect(DARK.mentionBg).toBe('#5190ec');
            expect(DARK.mentionBj).toBe('#5190ec');
        });

        test('accent #205dc2 on light for active border and mention badge (and the old name mentionBj)', () => {
            expect(LIGHT.sidebarTextActiveBorder).toBe('#205dc2');
            expect(LIGHT.mentionBg).toBe('#205dc2');
            expect(LIGHT.mentionBj).toBe('#205dc2');
        });

        test.each([['light', LIGHT, '#205dc2'], ['dark', DARK, '#6aa0f0']])('%s buttons stay #205dc2 and link is %s', (_, theme, link) => {
            expect(theme.buttonBg).toBe('#205dc2');
            expect(theme.linkColor).toBe(link);
        });

        test('dark accent differs from dark button colour (accent is per theme, buttons are not)', () => {
            expect(DARK.sidebarTextActiveBorder).not.toBe(DARK.buttonBg);
        });
    });

    describe('AC: away, separator, team bar, centre', () => {
        test.each([['light', LIGHT, '#c43e26'], ['dark', DARK, '#f47758']])('%s away #9099a2 and new-message separator %s', (_, theme, sep) => {
            expect(theme.awayIndicator).toBe('#9099a2');
            expect(theme.newMessageSeparator).toBe(sep);
        });

        test('light team bar #fbfbfc and light centre stays #ffffff', () => {
            expect(LIGHT.sidebarTeamBarBg).toBe('#fbfbfc');
            expect(LIGHT.centerChannelBg).toBe('#ffffff');
        });

        test('dark centre and team bar are not changed by this task', () => {
            expect(DARK.centerChannelBg).toBe('#161719');
            expect(DARK.sidebarTeamBarBg).toBe('#0e0f10');
        });
    });

    describe('AC: keys and type names unchanged; format', () => {
        test.each([['sticky_pigeon_light', LIGHT], ['sticky_pigeon_dark', DARK]])('%s has exactly the HEAD key set', (_, theme) => {
            expect(Object.keys(theme).sort()).toEqual([...HEAD_PRESET_KEYS].sort());
        });

        test('both presets have identical key sets', () => {
            expect(Object.keys(LIGHT).sort()).toEqual(Object.keys(DARK).sort());
        });

        test('type names unchanged', () => {
            expect(LIGHT.type).toBe('Sticky Pigeon Light');
            expect(DARK.type).toBe('Sticky Pigeon Dark');
        });

        test('preset keys unchanged', () => {
            expect(Object.keys(Preferences.THEMES).sort()).toEqual(['sticky_pigeon_dark', 'sticky_pigeon_light']);
        });

        test.each([['light', LIGHT], ['dark', DARK]])('%s: every colour value is a lowercase 6-digit hex', (_, theme) => {
            const bad = Object.entries(theme).filter(([key, value]) => !NON_COLOR_KEYS.includes(key) && !HEX.test(value as string));
            expect(bad).toEqual([]);
        });

        test.each([['light', LIGHT], ['dark', DARK]])('%s: no value is empty', (_, theme) => {
            for (const [key, value] of Object.entries(theme)) {
                expect([key, typeof value === 'string' && value.length > 0]).toEqual([key, true]);
            }
        });
    });

    describe('isDarkTheme after the change', () => {
        test('dark preset is dark', () => {
            expect(isDarkTheme(DARK)).toBe(true);
        });

        test('light preset is light', () => {
            expect(isDarkTheme(LIGHT)).toBe(false);
        });
    });

    describe('contrast (WCAG)', () => {
        const presets = [['sticky_pigeon_light', LIGHT], ['sticky_pigeon_dark', DARK]] as const;

        test.each(presets)('%s centerChannelColor on centerChannelBg >= 4.5', (_, theme) => {
            expect(contrast(theme.centerChannelColor, theme.centerChannelBg)).toBeGreaterThanOrEqual(4.5);
        });

        test.each(presets)('%s sidebarText on sidebarBg >= 4.5', (_, theme) => {
            expect(contrast(theme.sidebarText, theme.sidebarBg)).toBeGreaterThanOrEqual(4.5);
        });

        test.each(presets)('%s buttonColor on buttonBg >= 4.5', (_, theme) => {
            expect(contrast(theme.buttonColor, theme.buttonBg)).toBeGreaterThanOrEqual(4.5);
        });

        // Secondary text is primary text at .64 alpha. Measured: light centre 4.17, light sidebar 4.15,
        // dark centre 5.47, dark sidebar 5.56. Light falls below AA 4.5 but stays above 3 (reported as a finding).
        test.each(presets)('%s secondary text (.64 alpha) on centerChannelBg >= 3', (_, theme) => {
            const secondary = composite(theme.centerChannelBg, theme.centerChannelColor, 0.64);
            expect(contrast(secondary, theme.centerChannelBg)).toBeGreaterThanOrEqual(3);
        });

        test.each(presets)('%s secondary sidebar text (.64 alpha) on sidebarBg >= 3', (_, theme) => {
            const secondary = composite(theme.sidebarBg, theme.sidebarText, 0.64);
            expect(contrast(secondary, theme.sidebarBg)).toBeGreaterThanOrEqual(3);
        });

        test('light mention badge text on mentionBg >= 4.5', () => {
            expect(contrast(LIGHT.mentionColor, LIGHT.mentionBg)).toBeGreaterThanOrEqual(4.5);
        });

        // Measured 3.21: #ffffff on the D1 accent #5190ec is below AA 4.5 for normal text (reported as a finding).
        test('dark mention badge text on mentionBg >= 3 (below 4.5, see finding)', () => {
            const ratio = contrast(DARK.mentionColor, DARK.mentionBg);
            expect(ratio).toBeGreaterThanOrEqual(3);
            expect(ratio).toBeLessThan(4.5);
        });
    });

    describe('AC: --sidebar-teambar-bg default', () => {
        const scss = fs.readFileSync(path.resolve(__dirname, '../../../../sass/base/_css_variables.scss'), 'utf8');

        test('hex is #fbfbfc and appears once', () => {
            const matches = [...scss.matchAll(/--sidebar-teambar-bg:\s*([^;]+);/g)].map((m) => m[1].trim());
            expect(matches).toEqual(['#fbfbfc']);
        });

        test('rgb triple is 251, 251, 252 and appears once', () => {
            const matches = [...scss.matchAll(/--sidebar-teambar-bg-rgb:\s*([^;]+);/g)].map((m) => m[1].trim());
            expect(matches).toEqual(['251, 251, 252']);
        });

        test('hex and rgb triple describe the same colour', () => {
            const hex = scss.match(/--sidebar-teambar-bg:\s*#([0-9a-fA-F]{6});/)![1];
            const rgb = scss.match(/--sidebar-teambar-bg-rgb:\s*(\d+),\s*(\d+),\s*(\d+);/)!.slice(1).map(Number);
            expect([0, 2, 4].map((i) => parseInt(hex.substring(i, i + 2), 16))).toEqual(rgb);
        });

        test('matches the light preset team bar', () => {
            expect(scss).toContain(`--sidebar-teambar-bg: ${LIGHT.sidebarTeamBarBg};`);
        });
    });

    describe('AC: stored preset preference with old colours resolves to the new preset', () => {
        test.each([
            ['Sticky Pigeon Light', OLD_LIGHT_COLORS, LIGHT],
            ['Sticky Pigeon Dark', OLD_DARK_COLORS, DARK],
        ])('global %s with every old colour resolves to the refreshed preset', (type, old, expected) => {
            const theme = Selectors.getTheme(stateWith(globalPref(JSON.stringify({...expected, ...old, type}))));
            expect(theme).toBe(expected);
            expect(theme.centerChannelColor).not.toBe(old.centerChannelColor);
        });

        test('team-scoped stored preset with old colours resolves to the refreshed preset', () => {
            const state = stateWith({'theme--team1': {value: JSON.stringify({...DARK, ...OLD_DARK_COLORS})}});
            (state.entities.teams as {currentTeamId: string}).currentTeamId = 'team1';
            expect(Selectors.getTheme(state)).toBe(DARK);
        });

        test('saved light_theme / dark_theme slots with old colours resolve to the refreshed presets under OS sync', () => {
            const prefs = {
                'display_settings--sync_theme_with_os': {value: 'true'},
                'light_theme--': {value: JSON.stringify({...LIGHT, ...OLD_LIGHT_COLORS})},
                'dark_theme--': {value: JSON.stringify({...DARK, ...OLD_DARK_COLORS})},
            };
            expect(Selectors.getTheme(stateWith(prefs, {}, false))).toBe(LIGHT);
            expect(Selectors.getTheme(stateWith(prefs, {}, true))).toBe(DARK);
        });

        test.each([
            ['Denim', OLD_LIGHT_COLORS, LIGHT],
            ['Sapphire', OLD_LIGHT_COLORS, LIGHT],
            ['Quartz', OLD_LIGHT_COLORS, LIGHT],
            ['Mattermost', OLD_LIGHT_COLORS, LIGHT],
            ['Organization', OLD_LIGHT_COLORS, LIGHT],
            ['Indigo', OLD_DARK_COLORS, DARK],
            ['Onyx', OLD_DARK_COLORS, DARK],
            ['Mattermost Dark', OLD_DARK_COLORS, DARK],
            ['Windows Dark', OLD_DARK_COLORS, DARK],
        ])('old type name %s with old colours refreshes to the mapped preset', (type, old, expected) => {
            expect(setThemeDefaults({...old, type} as unknown as Partial<Theme>)).toBe(expected);
            expect(Selectors.getTheme(stateWith(globalPref(JSON.stringify({...old, type}))))).toBe(expected);
        });
    });

    describe('edited copy (type custom) keeps its colours', () => {
        test.each([
            ['light', LIGHT, OLD_LIGHT_COLORS],
            ['dark', DARK, OLD_DARK_COLORS],
        ])('custom copy of the old %s preset is not refreshed', (_, preset, old) => {
            const stored = {...preset, ...old, type: 'custom'};
            const theme = Selectors.getTheme(stateWith(globalPref(JSON.stringify(stored))));
            expect(theme).not.toBe(preset);
            expect(theme.type).toBe('custom');
            for (const [key, value] of Object.entries(old)) {
                expect([key, theme[key as keyof Theme]]).toEqual([key, value]);
            }
        });

        test('custom theme missing a key falls back to the new light value, not the old one', () => {
            const theme = setThemeDefaults({type: 'custom', sidebarBg: '#123456'});
            expect(theme.centerChannelColor).toBe('#333333');
            expect(theme.newMessageSeparator).toBe('#c43e26');
            expect(theme.awayIndicator).toBe('#9099a2');
        });

        test('custom theme with sidebarHeaderBg derives its team bar, not the preset #fbfbfc', () => {
            const theme = setThemeDefaults({type: 'custom', sidebarHeaderBg: '#ffffff'});
            expect(theme.sidebarTeamBarBg).toBe('#cccccc');
        });
    });

    describe('default preset carries the new values', () => {
        test('no preference resolves to sticky_pigeon_light with the new values', () => {
            const theme = Selectors.getTheme(stateWith({}));
            expect(theme).toBe(LIGHT);
            expect(theme.centerChannelColor).toBe('#333333');
            expect(theme.sidebarTeamBarBg).toBe('#fbfbfc');
        });

        test.each([[undefined], [''], ['denim'], ['Sticky Pigeon Light']])('unknown DefaultTheme %p falls back to sticky_pigeon_light', (DefaultTheme) => {
            expect(Selectors.getTheme(stateWith({}, {DefaultTheme}))).toBe(LIGHT);
        });

        test('malformed preference falls back to sticky_pigeon_light', () => {
            expect(Selectors.getTheme(stateWith(globalPref('not json')))).toBe(LIGHT);
        });

        test('empty theme object fills every key from the new light preset', () => {
            const theme = setThemeDefaults({});
            for (const key of HEAD_PRESET_KEYS.filter((k) => k !== 'type')) {
                expect([key, theme[key as keyof Theme]]).toEqual([key, LIGHT[key as keyof Theme]]);
            }
        });

        test('OS-sync light slot with a dark default uses sticky_pigeon_light', () => {
            const prefs = {'display_settings--sync_theme_with_os': {value: 'true'}};
            expect(Selectors.getTheme(stateWith(prefs, {DefaultTheme: 'sticky_pigeon_dark'}, false))).toBe(LIGHT);
        });

        test('OS-sync dark slot without a saved dark theme uses sticky_pigeon_dark', () => {
            const prefs = {'display_settings--sync_theme_with_os': {value: 'true'}};
            expect(Selectors.getTheme(stateWith(prefs, {}, true))).toBe(DARK);
        });
    });
});
