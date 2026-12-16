// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import cssVars from 'css-vars-ponyfill';
import React from 'react';

import {Preferences} from 'mattermost-redux/constants';
import type {Theme} from 'mattermost-redux/selectors/entities/preferences';

import ThemeProvider from 'components/theme_provider';

import {renderWithContext} from 'tests/react_testing_utils';

import {applyThemeStyles} from './utils';

jest.mock('css-vars-ponyfill', () => jest.fn());

const spTheme = () => document.documentElement.dataset.spTheme;
const {sticky_pigeon_light: lightPreset, sticky_pigeon_dark: darkPreset} = Preferences.THEMES;

// Independent of isDarkTheme: relative luminance of a #rrggbb colour below one half.
function hexIsDark(hex: string) {
    const c = hex.replace('#', '');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.substring(i, i + 2), 16));
    return ((0.299 * r) + (0.587 * g) + (0.114 * b)) / 255 < 0.5;
}

describe('data-sp-theme edge cases', () => {
    beforeEach(() => {
        delete document.documentElement.dataset.spTheme;
    });

    afterEach(() => {
        jest.mocked(cssVars).mockClear();
    });

    describe('every preset', () => {
        test.each(Object.keys(Preferences.THEMES))('%s resolves to a built-in value that matches its centre background', (key) => {
            const preset = Preferences.THEMES[key as keyof typeof Preferences.THEMES];
            applyThemeStyles(preset);
            expect(spTheme()).toBe(hexIsDark(preset.centerChannelBg) ? 'dark' : 'light');
        });

        test.each(Object.keys(Preferences.THEMES))('%s copied into a new object is still built-in', (key) => {
            const preset = Preferences.THEMES[key as keyof typeof Preferences.THEMES];
            applyThemeStyles({...preset});
            expect(spTheme()).toMatch(/^(dark|light)$/);
        });
    });

    describe('altered preset (preset type, changed colours, e.g. from an import)', () => {
        // setThemeDefaults returns the preset object for any known non-custom type, ignoring the colours,
        // so the theme counts as built-in. Dark/light still comes from the theme's own centre background.
        test('light type with a dark centre background gives built-in "dark"', () => {
            applyThemeStyles({...lightPreset, centerChannelBg: '#000000'});
            expect(spTheme()).toBe('dark');
        });

        test('dark type with a light centre background gives built-in "light"', () => {
            applyThemeStyles({...darkPreset, centerChannelBg: '#ffffff'});
            expect(spTheme()).toBe('light');
        });

        test('light type with only the sidebar changed stays "light"', () => {
            applyThemeStyles({...lightPreset, sidebarBg: '#ff0000'});
            expect(spTheme()).toBe('light');
        });

        test('the same altered colours with type custom give a custom value', () => {
            applyThemeStyles({...lightPreset, type: 'custom', centerChannelBg: '#000000'});
            expect(spTheme()).toBe('custom-dark');
        });
    });

    describe('missing or odd type', () => {
        test('type missing on preset colours is custom', () => {
            const {type, ...rest} = lightPreset; // eslint-disable-line @typescript-eslint/no-unused-vars
            applyThemeStyles(rest as Theme);
            expect(spTheme()).toBe('custom-light');
        });

        test('empty type on dark preset colours is custom-dark', () => {
            applyThemeStyles({...darkPreset, type: '' as unknown as Theme['type']});
            expect(spTheme()).toBe('custom-dark');
        });

        test('exact display name "Sticky Pigeon Dark" is built-in', () => {
            applyThemeStyles({...darkPreset, type: 'Sticky Pigeon Dark' as Theme['type']});
            expect(spTheme()).toBe('dark');
        });

        test.each([
            'sticky pigeon dark',
            'STICKY PIGEON DARK',
            ' Sticky Pigeon Dark',
            'Sticky Pigeon Dark ',
            'sticky_pigeon_dark',
        ])('type %p (case, spaces or key form) is not matched and is custom-dark', (type) => {
            applyThemeStyles({...darkPreset, type: type as Theme['type']});
            expect(spTheme()).toBe('custom-dark');
        });

        test.each(['Mattermost', 'Organization', 'Denim', 'Sapphire', 'Quartz'])('legacy light name %p is built-in light', (type) => {
            applyThemeStyles({...lightPreset, type: type as Theme['type']});
            expect(spTheme()).toBe('light');
        });

        test.each(['Mattermost Dark', 'Windows Dark', 'Indigo', 'Onyx'])('legacy dark name %p is built-in dark', (type) => {
            applyThemeStyles({...darkPreset, type: type as Theme['type']});
            expect(spTheme()).toBe('dark');
        });

        test.each(['Solarized', 'Slack', 'Github', 'onyx'])('unknown legacy name %p is custom', (type) => {
            applyThemeStyles({...darkPreset, type: type as Theme['type']});
            expect(spTheme()).toBe('custom-dark');
        });
    });

    describe('invalid colours', () => {
        test.each(['not-a-colour', '#zzz', '', '#12', 'rgb(1,2)'])('malformed centerChannelBg %p does not throw and sets a value', (centerChannelBg) => {
            expect(() => applyThemeStyles({...lightPreset, type: 'custom', centerChannelBg})).not.toThrow();
            expect(spTheme()).toMatch(/^custom-(dark|light)$/);
        });

        // pre-existing on HEAD; app path defaults it via setThemeDefaults (3b.2.2 decision)
        test('missing centerChannelBg throws a TypeError', () => {
            const {centerChannelBg, ...rest} = lightPreset; // eslint-disable-line @typescript-eslint/no-unused-vars
            expect(() => applyThemeStyles({...rest, type: 'custom'} as Theme)).toThrow(TypeError);
        });

        // pre-existing on HEAD; app path defaults it via setThemeDefaults (3b.2.2 decision)
        test('missing centerChannelBg on a built-in type throws a TypeError', () => {
            const {centerChannelBg, ...rest} = darkPreset; // eslint-disable-line @typescript-eslint/no-unused-vars
            expect(() => applyThemeStyles(rest as Theme)).toThrow(TypeError);
        });
    });

    describe('every selector covered', () => {
        const scss = fs.readFileSync(path.resolve(__dirname, '../sass/base/_sp_tokens.scss'), 'utf8');
        const selectors = new Set(Array.from(scss.matchAll(/html\[data-sp-theme="([^"]+)"\]\s*[,{]/g), (m) => m[1]));

        test.each(['light', 'dark', 'custom-light', 'custom-dark'])('"%s" has a selector block', (value) => {
            expect(selectors.has(value)).toBe(true);
        });

        test('every value produced by the code has a selector', () => {
            const produced = new Set<string>();
            const inputs: Theme[] = [
                ...Object.values(Preferences.THEMES),
                {...lightPreset, type: 'custom'},
                {...darkPreset, type: 'custom'},
                {...lightPreset, type: 'custom', centerChannelBg: 'garbage'},
            ];
            for (const theme of inputs) {
                applyThemeStyles(theme);
                produced.add(spTheme()!);
            }
            expect(produced).toEqual(new Set(['light', 'dark', 'custom-light', 'custom-dark']));
            for (const value of produced) {
                expect(selectors.has(value)).toBe(true);
            }
        });
    });

    describe('repeated calls', () => {
        test('same theme twice keeps the value', () => {
            applyThemeStyles(darkPreset);
            expect(() => applyThemeStyles(darkPreset)).not.toThrow();
            expect(spTheme()).toBe('dark');
        });

        test('dark -> custom-light -> light ends at light', () => {
            applyThemeStyles(darkPreset);
            expect(spTheme()).toBe('dark');
            applyThemeStyles({...lightPreset, type: 'custom'});
            expect(spTheme()).toBe('custom-light');
            applyThemeStyles(lightPreset);
            expect(spTheme()).toBe('light');
        });
    });

    describe('ThemeProvider', () => {
        const originalMatchMedia = window.matchMedia;

        afterEach(() => {
            window.matchMedia = originalMatchMedia;
        });

        test('an unthemed page gets "light" (sticky_pigeon_light default)', () => {
            window.matchMedia = jest.fn().mockReturnValue(Object.assign(new EventTarget(), {matches: false}));
            document.documentElement.dataset.spTheme = 'custom-dark';
            renderWithContext(<ThemeProvider>{null}</ThemeProvider>);
            expect(spTheme()).toBe('light');
        });

        test('an unthemed page gets "dark" when the OS is dark', () => {
            window.matchMedia = jest.fn().mockReturnValue(Object.assign(new EventTarget(), {matches: true}));
            renderWithContext(<ThemeProvider>{null}</ThemeProvider>);
            expect(spTheme()).toBe('dark');
        });
    });
});
