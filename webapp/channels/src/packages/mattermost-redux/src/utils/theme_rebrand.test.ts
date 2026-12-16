// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {GlobalState} from '@mattermost/types/store';

import {Preferences} from 'mattermost-redux/constants';
import * as Selectors from 'mattermost-redux/selectors/entities/preferences';
import type {Theme, ThemeKey} from 'mattermost-redux/selectors/entities/preferences';
import {getContrastingSimpleColor, isDarkTheme, setThemeDefaults} from 'mattermost-redux/utils/theme_utils';

// Edge-case coverage for the Sticky Pigeon theme rebrand (plan phase-1 §2).

const LIGHT = Preferences.THEMES.sticky_pigeon_light;
const DARK = Preferences.THEMES.sticky_pigeon_dark;

const toKey = (type: string) => type.toLowerCase().replaceAll(' ', '_');

// Every property the pre-rebrand presets (denim, sapphire, quartz, indigo, onyx) carried.
const OLD_PRESET_KEYS = [
    'type',
    'sidebarBg',
    'sidebarText',
    'sidebarUnreadText',
    'sidebarTextHoverBg',
    'sidebarTextActiveBorder',
    'sidebarTextActiveColor',
    'sidebarHeaderBg',
    'sidebarHeaderTextColor',
    'sidebarTeamBarBg',
    'onlineIndicator',
    'awayIndicator',
    'dndIndicator',
    'mentionBg',
    'mentionBj',
    'mentionColor',
    'centerChannelBg',
    'centerChannelColor',
    'newMessageSeparator',
    'linkColor',
    'buttonBg',
    'buttonColor',
    'errorTextColor',
    'mentionHighlightBg',
    'mentionHighlightLink',
    'codeTheme',
];

const NON_COLOR_KEYS = ['type', 'codeTheme'];

const PLAN_COLORS: Record<ThemeKey, Record<string, string>> = {
    sticky_pigeon_light: {
        type: 'Sticky Pigeon Light',
        sidebarBg: '#fbfbfc',
        sidebarHeaderBg: '#fbfbfc',
        sidebarText: '#323232',
        sidebarUnreadText: '#000000',
        sidebarTextActiveColor: '#000000',
        sidebarHeaderTextColor: '#000000',
        sidebarTextHoverBg: '#f1f1f2',
        sidebarTextActiveBorder: '#205dc2',
        sidebarTeamBarBg: '#fbfbfc',
        onlineIndicator: '#05a05c',
        awayIndicator: '#9099a2',
        dndIndicator: '#cb4b42',
        errorTextColor: '#cb4b42',
        mentionBg: '#205dc2',
        mentionBj: '#205dc2',
        mentionColor: '#ffffff',
        centerChannelBg: '#ffffff',
        centerChannelColor: '#333333',
        newMessageSeparator: '#c43e26',
        linkColor: '#205dc2',
        buttonBg: '#205dc2',
        buttonColor: '#ffffff',
        mentionHighlightBg: '#f59e0b',
        mentionHighlightLink: '#000000',
        codeTheme: 'github',
    },
    sticky_pigeon_dark: {
        type: 'Sticky Pigeon Dark',
        sidebarBg: '#0e0f10',
        sidebarHeaderBg: '#0e0f10',
        sidebarText: '#cfcfcf',
        sidebarUnreadText: '#ffffff',
        sidebarTextActiveColor: '#ffffff',
        sidebarHeaderTextColor: '#ffffff',
        sidebarTextHoverBg: '#18191a',
        sidebarTextActiveBorder: '#5190ec',
        sidebarTeamBarBg: '#0e0f10',
        onlineIndicator: '#05a05c',
        awayIndicator: '#9099a2',
        dndIndicator: '#cb4b42',
        errorTextColor: '#cb4b42',
        mentionBg: '#5190ec',
        mentionBj: '#5190ec',
        mentionColor: '#ffffff',
        centerChannelBg: '#161719',
        centerChannelColor: '#d0d1d1',
        newMessageSeparator: '#f47758',
        linkColor: '#6aa0f0',
        buttonBg: '#205dc2',
        buttonColor: '#ffffff',
        mentionHighlightBg: '#333333',
        mentionHighlightLink: '#fcd34d',
        codeTheme: 'monokai',
    },
};

// WCAG 2.1 relative luminance and contrast ratio.
function luminance(hex: string): number {
    const c = hex.replace('#', '');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.substring(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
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

describe('Sticky Pigeon theme rebrand', () => {
    describe('AC1: Preferences.THEMES presets', () => {
        test('has exactly the two Sticky Pigeon keys', () => {
            expect(Object.keys(Preferences.THEMES).sort()).toEqual(['sticky_pigeon_dark', 'sticky_pigeon_light']);
        });

        test.each(['denim', 'sapphire', 'quartz', 'indigo', 'onyx'])('old key %s is gone', (key) => {
            expect(Object.hasOwn(Preferences.THEMES, key)).toBe(false);
        });

        test.each(Object.keys(PLAN_COLORS) as ThemeKey[])('%s matches the plan §2 colours exactly', (key) => {
            expect(Preferences.THEMES[key]).toEqual(PLAN_COLORS[key]);
        });

        test.each(Object.keys(Preferences.THEMES) as ThemeKey[])('%s has the same property set as the old presets', (key) => {
            expect(Object.keys(Preferences.THEMES[key]).sort()).toEqual([...OLD_PRESET_KEYS].sort());
        });

        test.each(Object.keys(Preferences.THEMES) as ThemeKey[])('%s has no empty property', (key) => {
            for (const [prop, value] of Object.entries(Preferences.THEMES[key])) {
                expect([prop, typeof value === 'string' && value.length > 0]).toEqual([prop, true]);
            }
        });

        test.each(Object.keys(Preferences.THEMES) as ThemeKey[])('%s colours are valid lowercase 6-digit hex', (key) => {
            for (const [prop, value] of Object.entries(Preferences.THEMES[key])) {
                if (NON_COLOR_KEYS.includes(prop)) {
                    continue;
                }
                expect([prop, value]).toEqual([prop, expect.stringMatching(/^#[0-9a-f]{6}$/)]);
            }
        });

        test('mentionBj (legacy name) equals mentionBg on both presets', () => {
            expect(LIGHT.mentionBj).toBe(LIGHT.mentionBg);
            expect(DARK.mentionBj).toBe(DARK.mentionBg);
        });
    });

    describe('AC1/AC2: key derivation', () => {
        test.each(Object.entries(Preferences.THEMES))('key %s equals derived key of its type', (key, theme) => {
            expect(toKey(theme.type!)).toBe(key);
        });

        test('types are exactly the plan names', () => {
            expect(LIGHT.type).toBe('Sticky Pigeon Light');
            expect(DARK.type).toBe('Sticky Pigeon Dark');
        });
    });

    describe('AC2: isThemeAllowed derives the key with replaceAll', () => {
        const all = Object.keys(Preferences.THEMES) as ThemeKey[];

        test('every preset is allowed under its own key and not under the other', () => {
            expect(Selectors.isThemeAllowed(LIGHT, ['sticky_pigeon_light'], false)).toBe(true);
            expect(Selectors.isThemeAllowed(LIGHT, ['sticky_pigeon_dark'], false)).toBe(false);
            expect(Selectors.isThemeAllowed(DARK, ['sticky_pigeon_dark'], false)).toBe(true);
            expect(Selectors.isThemeAllowed(DARK, ['sticky_pigeon_light'], false)).toBe(false);
        });

        test('a built-in type with different case is still recognised as built-in', () => {
            const theme = {...LIGHT, type: 'sticky pigeon LIGHT'} as unknown as Theme;
            expect(Selectors.isThemeAllowed(theme, ['sticky_pigeon_light'], false)).toBe(true);
            expect(Selectors.isThemeAllowed(theme, ['sticky_pigeon_dark'], true)).toBe(false);
        });

        test('a type with leading/trailing spaces is not built-in, so it follows AllowCustomThemes', () => {
            const theme = {...LIGHT, type: ' Sticky Pigeon Light '} as unknown as Theme;
            expect(Selectors.isThemeAllowed(theme, all, false)).toBe(false);
            expect(Selectors.isThemeAllowed(theme, all, true)).toBe(true);
        });

        test('legacy type names are not built-in keys any more (treated as custom)', () => {
            for (const type of ['Denim', 'Onyx', 'Mattermost Dark']) {
                const theme = {...LIGHT, type} as unknown as Theme;
                expect(Selectors.isThemeAllowed(theme, all, false)).toBe(false);
                expect(Selectors.isThemeAllowed(theme, all, true)).toBe(true);
            }
        });

        test('missing type and custom type follow AllowCustomThemes', () => {
            const {type, ...untyped} = LIGHT; // eslint-disable-line @typescript-eslint/no-unused-vars
            expect(Selectors.isThemeAllowed(untyped as Theme, all, false)).toBe(false);
            expect(Selectors.isThemeAllowed(untyped as Theme, all, true)).toBe(true);
            expect(Selectors.isThemeAllowed({...LIGHT, type: 'custom'}, all, false)).toBe(false);
            expect(Selectors.isThemeAllowed({...LIGHT, type: 'custom'}, all, true)).toBe(true);
        });

        test('empty allowed list rejects every preset', () => {
            expect(Selectors.isThemeAllowed(LIGHT, [], true)).toBe(false);
        });
    });

    describe('AC3: legacy types resolve at read time', () => {
        test.each(['Mattermost', 'Organization', 'Denim', 'Sapphire', 'Quartz'])('%s -> Sticky Pigeon Light', (type) => {
            expect(setThemeDefaults({type} as unknown as Partial<Theme>)).toBe(LIGHT);
        });

        test.each(['Mattermost Dark', 'Windows Dark', 'Indigo', 'Onyx'])('%s -> Sticky Pigeon Dark', (type) => {
            expect(setThemeDefaults({type} as unknown as Partial<Theme>)).toBe(DARK);
        });

        test.each(['Sticky Pigeon Light', 'Sticky Pigeon Dark'])('%s resolves to its own preset', (type) => {
            expect(setThemeDefaults({type} as Partial<Theme>).type).toBe(type);
        });

        test('legacy type with one customised colour resolves to the preset (stored colour is dropped)', () => {
            // Clients save edited themes as type "custom"; a preset type with extra colours is treated as the preset.
            const result = setThemeDefaults({type: 'Denim', sidebarBg: '#123456'} as unknown as Partial<Theme>);
            expect(result).toBe(LIGHT);
            expect(result.sidebarBg).toBe('#fbfbfc');
        });

        test('legacy dark type with full old palette resolves to the new dark preset', () => {
            const oldOnyx = {type: 'Onyx', sidebarBg: '#202932', centerChannelBg: '#191b1f', buttonBg: '#4a7ebb'};
            expect(setThemeDefaults(oldOnyx as unknown as Partial<Theme>)).toBe(DARK);
        });

        test('custom theme keeps its colours and fills missing keys from the light defaults', () => {
            const result = setThemeDefaults({type: 'custom', sidebarBg: '#123456', centerChannelBg: '#ABCDEF'});
            expect(result.type).toBe('custom');
            expect(result.sidebarBg).toBe('#123456');
            expect(result.centerChannelBg).toBe('#abcdef');
            expect(result.buttonBg).toBe(LIGHT.buttonBg);
            expect(result.codeTheme).toBe(LIGHT.codeTheme);
            for (const key of OLD_PRESET_KEYS) {
                if (key !== 'type') {
                    expect([key, result[key]]).toEqual([key, expect.any(String)]);
                }
            }
        });

        test('custom theme with a sidebarHeaderBg but no team bar colour derives the team bar colour', () => {
            const result = setThemeDefaults({type: 'custom', sidebarHeaderBg: '#ffffff'});
            expect(result.sidebarTeamBarBg).toBe('#cccccc');
        });

        test('custom theme with only legacy mentionBj gets it as mentionBg', () => {
            expect(setThemeDefaults({type: 'custom', mentionBj: '#abcdef'}).mentionBg).toBe('#abcdef');
        });

        test('custom theme keeps a codeTheme that is not in the code theme list', () => {
            expect(setThemeDefaults({type: 'custom', codeTheme: 'not-a-theme'}).codeTheme).toBe('not-a-theme');
        });

        test('theme with no type at all is treated as custom on light defaults', () => {
            const result = setThemeDefaults({centerChannelBg: '#000000'});
            expect(result.type).toBeUndefined();
            expect(result.centerChannelBg).toBe('#000000');
            expect(result.sidebarBg).toBe(LIGHT.sidebarBg);
        });

        test('empty object yields the light palette', () => {
            const result = setThemeDefaults({});
            for (const key of OLD_PRESET_KEYS) {
                if (key !== 'type') {
                    expect([key, result[key]]).toEqual([key, LIGHT[key]]);
                }
            }
        });

        test('setThemeDefaults does not mutate its input', () => {
            const input = {type: 'custom', sidebarBg: '#ABCDEF'} as Partial<Theme>;
            const copy = {...input};
            setThemeDefaults(input);
            expect(input).toEqual(copy);
        });

        // The type map is exact-match. These pin current behaviour for type strings with different case or padding.
        test('lower-case built-in type "sticky pigeon light" is treated as custom but renders the light colours', () => {
            const result = setThemeDefaults({type: 'sticky pigeon light'} as unknown as Partial<Theme>);
            expect(result).not.toBe(LIGHT);
            expect(result.type).toBe('sticky pigeon light');
            expect(result.centerChannelBg).toBe(LIGHT.centerChannelBg);
            expect(result.buttonBg).toBe(LIGHT.buttonBg);
        });

        test('padded legacy type " Onyx " is not mapped and falls back to light colours (not dark)', () => {
            const result = setThemeDefaults({type: ' Onyx '} as unknown as Partial<Theme>);
            expect(result).not.toBe(DARK);
            expect(result.centerChannelBg).toBe(LIGHT.centerChannelBg);
            expect(isDarkTheme(result)).toBe(false);
        });
    });

    describe('AC3/AC4: stored preference JSON through the selectors', () => {
        test.each([
            ['Denim', LIGHT],
            ['Quartz', LIGHT],
            ['Organization', LIGHT],
            ['Onyx', DARK],
            ['Windows Dark', DARK],
            ['Indigo', DARK],
        ])('global preference with legacy type %s resolves via getTheme', (type, expected) => {
            const state = stateWith(globalPref(JSON.stringify({type})));
            expect(Selectors.getTheme(state)).toBe(expected);
        });

        test.each([
            ['Sticky Pigeon Light', LIGHT],
            ['Sticky Pigeon Dark', DARK],
        ])('stored %s preference carrying old colours resolves to the refreshed preset (ADR-044)', (type, expected) => {
            const stored = {type, centerChannelColor: '#8a8f98', sidebarText: '#3c4149', mentionBg: '#6e79d6', sidebarTextActiveBorder: '#5e6ad2'};
            const state = stateWith(globalPref(JSON.stringify(stored)));
            expect(Selectors.getTheme(state)).toBe(expected);
            expect(setThemeDefaults(stored as unknown as Partial<Theme>)).toBe(expected);
        });

        test.each([
            ['empty string', ''],
            ['malformed JSON', '{"type":"Denim"'],
            ['JSON null', 'null'],
            ['JSON array', '[{"type":"Onyx"}]'],
            ['JSON string', '"Onyx"'],
            ['JSON number', '42'],
            ['JSON boolean', 'true'],
            ['non-string colour', '{"type":"custom","sidebarBg":12345}'],
            ['nested object colour', '{"type":"custom","sidebarBg":{"a":1}}'],
        ])('%s -> default light theme without throwing', (_, value) => {
            const state = stateWith(globalPref(value));
            expect(() => Selectors.getTheme(state)).not.toThrow();
            expect(Selectors.getTheme(state)).toBe(LIGHT);
        });

        test('malformed preference with a dark server default falls back to the dark default', () => {
            const state = stateWith(globalPref('not json'), {DefaultTheme: 'sticky_pigeon_dark'});
            expect(Selectors.getTheme(state)).toBe(DARK);
        });

        test('unknown type with no colours resolves to the light palette', () => {
            const state = stateWith(globalPref(JSON.stringify({type: 'Bubblegum'})));
            const theme = Selectors.getTheme(state);
            expect(theme.centerChannelBg).toBe(LIGHT.centerChannelBg);
            expect(theme.sidebarBg).toBe(LIGHT.sidebarBg);
        });

        test('null colour in a stored custom theme is sanitised, not thrown', () => {
            const state = stateWith(globalPref('{"type":"custom","sidebarBg":null,"codeTheme":null}'));
            const theme = Selectors.getTheme(state);
            expect(theme.sidebarBg).toBe('#ffffff');
            expect(theme.codeTheme).toBe('');
        });

        test('custom stored theme keeps its colours through getTheme', () => {
            const state = stateWith(globalPref(JSON.stringify({type: 'custom', sidebarBg: '#ABCDEF'})));
            expect(Selectors.getTheme(state).sidebarBg).toBe('#abcdef');
        });
    });

    describe('AC4: defaults and fallbacks', () => {
        test('no preferences and no config -> light', () => {
            expect(Selectors.getTheme(stateWith({}))).toBe(LIGHT);
        });

        test.each([
            ['old key denim', 'denim'],
            ['old key onyx', 'onyx'],
            ['upper-case key', 'STICKY_PIGEON_DARK'],
            ['type name instead of key', 'Sticky Pigeon Dark'],
            ['empty', ''],
            ['prototype key', 'toString'],
        ])('DefaultTheme %s -> light default', (_, defaultTheme) => {
            expect(Selectors.getTheme(stateWith({}, {DefaultTheme: defaultTheme}))).toBe(LIGHT);
        });

        test('DefaultTheme sticky_pigeon_dark -> dark default', () => {
            expect(Selectors.getTheme(stateWith({}, {DefaultTheme: 'sticky_pigeon_dark'}))).toBe(DARK);
        });

        test('nothing saved: light slot is light, dark slot is dark', () => {
            const state = stateWith({});
            expect(Selectors.getLightTheme(state)).toBe(LIGHT);
            expect(Selectors.getDarkTheme(state)).toBe(DARK);
        });

        test('dark server default: light slot still falls back to the light preset', () => {
            const state = stateWith({}, {DefaultTheme: 'sticky_pigeon_dark'});
            expect(Selectors.getLightTheme(state)).toBe(LIGHT);
            expect(Selectors.getDarkTheme(state)).toBe(DARK);
        });

        test('malformed light/dark slots fall back to their scheme presets', () => {
            const state = stateWith({
                'light_theme--': {value: '{broken'},
                'dark_theme--': {value: '[]'},
            });
            expect(Selectors.getLightTheme(state)).toBe(LIGHT);
            expect(Selectors.getDarkTheme(state)).toBe(DARK);
        });

        test('OS sync with dark mode and nothing saved -> dark preset', () => {
            const state = stateWith({
                'display_settings--sync_theme_with_os': {value: 'true'},
            }, {EnableThemeSelection: 'true'}, true);
            expect(Selectors.getIsSystemThemeEnabled(state)).toBe(true);
            expect(Selectors.getTheme(state)).toBe(DARK);
            expect(Selectors.getSyncedDarkTheme(state)).toBe(DARK);
            expect(Selectors.getSyncedLightTheme(state)).toBe(LIGHT);
        });
    });

    describe('AC5: AllowedThemes filtering', () => {
        const allowed = (AllowedThemes?: string, DefaultTheme?: string) => Selectors.getAllowedThemeKeys(stateWith({}, {AllowedThemes, DefaultTheme}));

        test.each([
            ['unset', undefined],
            ['empty', ''],
            ['only spaces', '   '],
            ['only commas and spaces', ' , ,, '],
        ])('%s -> all presets', (_, value) => {
            expect(allowed(value)).toEqual(['sticky_pigeon_light', 'sticky_pigeon_dark']);
        });

        test('case-insensitive and trimmed', () => {
            expect(allowed('  STICKY_PIGEON_DARK  ')).toEqual(['sticky_pigeon_dark']);
            expect(allowed('Sticky_Pigeon_Light,sticky_pigeon_DARK')).toEqual(['sticky_pigeon_light', 'sticky_pigeon_dark']);
        });

        test('unknown keys are ignored', () => {
            expect(allowed('bogus,sticky_pigeon_dark,another')).toEqual(['sticky_pigeon_dark']);
        });

        test('duplicates do not duplicate presets', () => {
            expect(allowed('sticky_pigeon_dark,STICKY_PIGEON_DARK')).toEqual(['sticky_pigeon_dark']);
        });

        test('old keys only (denim,onyx) -> falls back to the default key, never empty', () => {
            expect(allowed('denim,onyx')).toEqual(['sticky_pigeon_light']);
            expect(allowed('denim,onyx', 'sticky_pigeon_dark')).toEqual(['sticky_pigeon_dark']);
        });

        test('old keys only with an old DefaultTheme -> light', () => {
            expect(allowed('denim,onyx', 'onyx')).toEqual(['sticky_pigeon_light']);
        });

        test('type names with spaces instead of keys are not matched (fall back to default)', () => {
            expect(allowed('Sticky Pigeon Dark')).toEqual(['sticky_pigeon_light']);
        });

        test('old keys only: dark slot shows the only allowed preset instead of nothing', () => {
            const state = stateWith({'display_settings--sync_theme_with_os': {value: 'true'}}, {AllowedThemes: 'denim,onyx'}, true);
            expect(Selectors.getSyncedDarkTheme(state)).toBe(LIGHT);
            expect(Selectors.getTheme(state)).toBe(LIGHT);
            expect(Selectors.getSyncedLightTheme(state)).toBe(LIGHT);
        });

        test('only dark allowed: saved light preset is replaced by the dark preset', () => {
            const state = stateWith({'light_theme--': {value: JSON.stringify({type: 'Denim'})}}, {AllowedThemes: 'sticky_pigeon_dark'});
            expect(Selectors.getSyncedLightTheme(state)).toBe(DARK);
        });

        test('custom theme with AllowCustomThemes=false is replaced by the scheme fallback', () => {
            const state = stateWith({
                'light_theme--': {value: JSON.stringify({type: 'custom', sidebarBg: '#123456'})},
                'dark_theme--': {value: JSON.stringify({type: 'custom', centerChannelBg: '#000000'})},
            }, {AllowCustomThemes: 'false'});
            expect(Selectors.getSyncedLightTheme(state)).toBe(LIGHT);
            expect(Selectors.getSyncedDarkTheme(state)).toBe(DARK);
        });
    });

    describe('AC6: light/dark scheme split', () => {
        const all = Object.keys(Preferences.THEMES) as ThemeKey[];

        test('1 light + 1 dark', () => {
            expect(Selectors.filterThemeKeysForScheme(all, 'light')).toEqual(['sticky_pigeon_light']);
            expect(Selectors.filterThemeKeysForScheme(all, 'dark')).toEqual(['sticky_pigeon_dark']);
        });

        test('getThemeScheme / isDarkTheme agree with the preset names', () => {
            expect(Selectors.getThemeScheme(LIGHT)).toBe('light');
            expect(Selectors.getThemeScheme(DARK)).toBe('dark');
            expect(isDarkTheme(LIGHT)).toBe(false);
            expect(isDarkTheme(DARK)).toBe(true);
        });

        test('single-scheme allowed list is offered for the other scheme rather than nothing', () => {
            expect(Selectors.filterThemeKeysForScheme(['sticky_pigeon_light'], 'dark')).toEqual(['sticky_pigeon_light']);
            expect(Selectors.filterThemeKeysForScheme(['sticky_pigeon_dark'], 'light')).toEqual(['sticky_pigeon_dark']);
        });

        test('empty allowed list stays empty', () => {
            expect(Selectors.filterThemeKeysForScheme([], 'light')).toEqual([]);
        });
    });

    describe('contrast sanity (WCAG)', () => {
        const presets = Object.entries(Preferences.THEMES);

        test.each(presets)('%s buttonColor on buttonBg >= 4.5', (_, theme) => {
            expect(contrast(theme.buttonColor, theme.buttonBg)).toBeGreaterThanOrEqual(4.5);
        });

        test.each(presets)('%s centerChannelColor on centerChannelBg >= 4.5', (_, theme) => {
            expect(contrast(theme.centerChannelColor, theme.centerChannelBg)).toBeGreaterThanOrEqual(4.5);
        });

        test.each(presets)('%s mentionColor on mentionBg >= 3', (_, theme) => {
            expect(contrast(theme.mentionColor, theme.mentionBg)).toBeGreaterThanOrEqual(3);
        });

        test.each(presets)('%s sidebarText on sidebarBg >= 4.5', (_, theme) => {
            expect(contrast(theme.sidebarText, theme.sidebarBg)).toBeGreaterThanOrEqual(4.5);
        });

        // ADR-067: link and separator colours meet WCAG AA 4.5
        test.each(presets)('%s linkColor on centerChannelBg >= 4.5', (_, theme) => {
            expect(contrast(theme.linkColor, theme.centerChannelBg)).toBeGreaterThanOrEqual(4.5);
        });

        test('light link #205dc2 on white >= 6.0 and on #F1F1F4 >= 4.5', () => {
            expect(contrast('#205dc2', '#FFFFFF')).toBeGreaterThanOrEqual(6.0);
            expect(contrast('#205dc2', '#F1F1F4')).toBeGreaterThanOrEqual(4.5);
        });

        test.each(['#161719', '#1F2328', '#2C3139'])('dark link #6aa0f0 on %s >= 4.5', (bg) => {
            expect(contrast('#6aa0f0', bg)).toBeGreaterThanOrEqual(4.5);
        });

        test('light newMessageSeparator #c43e26 on white >= 4.5', () => {
            expect(contrast('#c43e26', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
        });

        test.each(presets)('%s mentionHighlightLink on mentionHighlightBg >= 4.5', (_, theme) => {
            expect(contrast(theme.mentionHighlightLink, theme.mentionHighlightBg)).toBeGreaterThanOrEqual(4.5);
        });

        // Dark: Huly palette, accepted below WCAG AA 4.5 (ADR-019)
        test.each(presets)('%s errorTextColor on centerChannelBg >= 4.5 (light) / 3.9 (dark)', (name, theme) => {
            const min = name.endsWith('_dark') ? 3.9 : 4.5;
            expect(contrast(theme.errorTextColor, theme.centerChannelBg)).toBeGreaterThanOrEqual(min);
        });

        test.each(presets)('%s buttonColor is the contrasting simple colour of buttonBg', (_, theme) => {
            expect(getContrastingSimpleColor(theme.buttonBg).toLowerCase()).toBe(theme.buttonColor);
        });
    });
});
