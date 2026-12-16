// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import cssVars from 'css-vars-ponyfill';
import React from 'react';

import {PreferenceTypes} from 'mattermost-redux/action_types';
import {Preferences} from 'mattermost-redux/constants';
import {getSystemDarkMode} from 'mattermost-redux/selectors/entities/general';
import {getTheme} from 'mattermost-redux/selectors/entities/preferences';
import {getPreferenceKey} from 'mattermost-redux/utils/preference_utils';

import configureStore from 'store';

import {act, renderWithContext} from 'tests/react_testing_utils';
import Constants from 'utils/constants';
import DesktopApp from 'utils/desktop_api';
import {applyThemeStyles} from 'utils/utils';

import ThemeProvider, {WithUserTheme} from './index';

jest.mock('css-vars-ponyfill', () => jest.fn());

const syncPreference = (enabled: boolean) => ({
    user_id: 'user',
    category: Preferences.CATEGORY_DISPLAY_SETTINGS,
    name: Preferences.SYNC_THEME_WITH_OS,
    value: String(enabled),
});

const syncEnabled = {
    entities: {
        users: {currentUserId: 'user'},
        preferences: {
            myPreferences: {
                [getPreferenceKey(Preferences.CATEGORY_DISPLAY_SETTINGS, Preferences.SYNC_THEME_WITH_OS)]: syncPreference(true),
            },
        },
    },
};

function mockSystemAppearance(matches: boolean) {
    const query = Object.assign(new EventTarget(), {matches});
    window.matchMedia = jest.fn().mockReturnValue(query);
    return (dark: boolean) => {
        query.matches = dark;
        query.dispatchEvent(Object.assign(new Event('change'), {matches: dark}));
    };
}

describe('ThemeProvider', () => {
    const originalMatchMedia = window.matchMedia;
    const app = <ThemeProvider><WithUserTheme>{null}</WithUserTheme></ThemeProvider>;

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
        jest.restoreAllMocks();
        jest.mocked(cssVars).mockClear();
    });

    it('uses the device snapshot before any theme consumers mount', () => {
        mockSystemAppearance(true);
        const store = configureStore(syncEnabled);
        expect(window.matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
        expect(getTheme(store.getState())).toBe(Preferences.THEMES.sticky_pigeon_dark);
    });

    it('updates all theme consumers, CSS and Desktop without reloading', () => {
        const changeAppearance = mockSystemAppearance(true);

        // The OS switched after store creation, before the themed route registered.
        jest.mocked(window.matchMedia).mockReturnValueOnce({matches: false} as MediaQueryList);
        const desktop = jest.spyOn(DesktopApp, 'updateTheme');
        const {store, unmount} = renderWithContext(app, syncEnabled);
        const {sticky_pigeon_dark: darkTheme, sticky_pigeon_light: lightTheme} = Preferences.THEMES;
        expect(desktop.mock.calls).toEqual([[{...darkTheme, isUsingSystemTheme: true}]]);
        expect(cssVars).toHaveBeenCalledTimes(1);
        expect(cssVars).toHaveBeenLastCalledWith({variables: expect.objectContaining({'center-channel-bg': darkTheme.centerChannelBg})});

        act(() => changeAppearance(false));
        expect(getTheme(store.getState())).toBe(lightTheme);
        expect(desktop).toHaveBeenLastCalledWith({...lightTheme, isUsingSystemTheme: true});
        expect(cssVars).toHaveBeenLastCalledWith({variables: expect.objectContaining({'center-channel-bg': lightTheme.centerChannelBg})});

        // The visual theme stays Sticky Pigeon Light. Electron still needs the changed native-theme mode.
        jest.mocked(cssVars).mockClear();
        act(() => {
            store.dispatch({type: PreferenceTypes.RECEIVED_PREFERENCES, data: [syncPreference(false)]});
        });
        expect(desktop).toHaveBeenLastCalledWith({...lightTheme, isUsingSystemTheme: false});
        expect(cssVars).not.toHaveBeenCalled();

        desktop.mockClear();
        act(() => changeAppearance(true));
        expect(getSystemDarkMode(store.getState())).toBe(true);
        expect(getTheme(store.getState())).toBe(lightTheme);
        expect(desktop).not.toHaveBeenCalled();

        act(() => {
            store.dispatch({type: PreferenceTypes.RECEIVED_PREFERENCES, data: [syncPreference(true)]});
        });
        expect(getTheme(store.getState())).toBe(darkTheme);
        expect(desktop).toHaveBeenLastCalledWith({...darkTheme, isUsingSystemTheme: true});

        unmount();
        changeAppearance(false);
        expect(getSystemDarkMode(store.getState())).toBe(true);
    });

    describe('unthemed pages', () => {
        const unthemed = <ThemeProvider>{null}</ThemeProvider>;
        const {sticky_pigeon_dark: darkTheme, sticky_pigeon_light: lightTheme} = Preferences.THEMES;
        const bg = (theme: typeof darkTheme) => ({variables: expect.objectContaining({'center-channel-bg': theme.centerChannelBg})});

        afterEach(() => {
            delete document.documentElement.dataset.spTheme;
        });

        it('follows OS dark while Desktop follows the synced account palette', () => {
            const changeAppearance = mockSystemAppearance(true);
            const desktop = jest.spyOn(DesktopApp, 'updateTheme');
            renderWithContext(unthemed, syncEnabled);
            expect(desktop.mock.calls).toEqual([[{...darkTheme, isUsingSystemTheme: true}]]);
            expect(cssVars).toHaveBeenLastCalledWith(bg(darkTheme));
            expect(document.documentElement.dataset.spTheme).toBe('dark');
            act(() => changeAppearance(false));
            expect(desktop).toHaveBeenLastCalledWith({...lightTheme, isUsingSystemTheme: true});
            expect(cssVars).toHaveBeenCalledTimes(2);
        });

        it('follows OS light', () => {
            mockSystemAppearance(false);
            renderWithContext(unthemed);
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(document.documentElement.dataset.spTheme).toBe('light');
        });

        it('switches live from light to dark', () => {
            const changeAppearance = mockSystemAppearance(false);
            renderWithContext(unthemed);
            expect(document.documentElement.dataset.spTheme).toBe('light');
            act(() => changeAppearance(true));
            expect(cssVars).toHaveBeenLastCalledWith(bg(darkTheme));
            expect(document.documentElement.dataset.spTheme).toBe('dark');
        });

        it('removes the media query listener on unmount', () => {
            mockSystemAppearance(true);
            const query = window.matchMedia('(prefers-color-scheme: dark)');
            const remove = jest.spyOn(query, 'removeEventListener');
            const {unmount} = renderWithContext(unthemed);
            unmount();
            expect(remove).toHaveBeenCalledWith('change', expect.any(Function));
        });

        it('ignores the OS on themed pages', () => {
            const changeAppearance = mockSystemAppearance(true);
            renderWithContext(app, {entities: {general: {config: {DefaultTheme: 'sticky_pigeon_light'}}}});
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(document.documentElement.dataset.spTheme).toBe('light');
            act(() => changeAppearance(false));
            act(() => changeAppearance(true));
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(document.documentElement.dataset.spTheme).toBe('light');
        });

        it('falls back to light when matchMedia is undefined', () => {
            Object.defineProperty(window, 'matchMedia', {configurable: true, writable: true, value: undefined});
            expect(() => renderWithContext(unthemed)).not.toThrow();
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(document.documentElement.dataset.spTheme).toBe('light');
        });
    });

    it('does not publish an intermediate Sticky Pigeon Light on a themed manual-mode mount', () => {
        const desktop = jest.spyOn(DesktopApp, 'updateTheme');
        renderWithContext(app, {entities: {general: {config: {DefaultTheme: 'sticky_pigeon_dark'}}}});
        expect(desktop.mock.calls).toEqual([[{...Preferences.THEMES.sticky_pigeon_dark, isUsingSystemTheme: false}]]);
        expect(cssVars).toHaveBeenCalledTimes(1);
    });

    it('can enable sync without reapplying a light custom palette that the light slot inherits', () => {
        mockSystemAppearance(false);
        const desktop = jest.spyOn(DesktopApp, 'updateTheme');
        const preference = {
            user_id: 'user',
            category: Preferences.CATEGORY_THEME,
            name: '',
            value: JSON.stringify({...Preferences.THEMES.sticky_pigeon_light, type: 'custom'}),
        };
        const {store} = renderWithContext(app, {entities: {
            general: {config: {AllowCustomThemes: 'true'}},
            preferences: {myPreferences: {
                [getPreferenceKey(preference.category, preference.name)]: preference,
            }},
        }});
        jest.mocked(cssVars).mockClear();
        desktop.mockClear();
        act(() => {
            store.dispatch({type: PreferenceTypes.RECEIVED_PREFERENCES, data: [syncPreference(true)]});
        });
        expect(desktop.mock.calls).toEqual([[{...getTheme(store.getState()), isUsingSystemTheme: true}]]);
        expect(cssVars).not.toHaveBeenCalled();
    });

    it('falls back to the light slot without matchMedia, ignoring a stale snapshot', () => {
        Object.defineProperty(window, 'matchMedia', {configurable: true, writable: true, value: undefined});
        const {store} = renderWithContext(app, {
            entities: {...syncEnabled.entities, general: {systemDarkMode: true}},
        });
        expect(getSystemDarkMode(store.getState())).toBe(false);
        expect(getTheme(store.getState())).toBe(Preferences.THEMES.sticky_pigeon_light);
    });
});

describe('code theme stylesheet', () => {
    const requests: XMLHttpRequest[] = [];
    const link = () => document.querySelector<HTMLLinkElement>('link.code_theme')!;

    function codeVisibility() {
        const code = document.createElement('code');
        code.className = 'hljs';
        document.body.appendChild(code);
        const visibility = getComputedStyle(code).visibility;
        code.remove();
        return visibility;
    }

    function finishRequest(index: number, status: number) {
        Object.defineProperty(requests[index], 'status', {value: status});
        requests[index].dispatchEvent(new Event('load'));
    }

    beforeEach(() => {
        for (const theme of Constants.THEME_ELEMENTS.find((element) => element.id === 'codeTheme')!.themes!) {
            jest.replaceProperty(theme, 'cssURL', `/${theme.id}.css`);
        }
        jest.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(function(this: XMLHttpRequest) {
            requests.push(this);
        });
        const placeholder = document.createElement('link');
        placeholder.className = 'code_theme';
        document.head.appendChild(placeholder);
    });

    afterEach(() => {
        link().remove();
        requests.length = 0;
        jest.restoreAllMocks();
    });

    it('recovers and retries the same theme after either an HTTP failure or a stylesheet error', () => {
        const theme = Preferences.THEMES.sticky_pigeon_dark;
        applyThemeStyles(theme);
        expect(codeVisibility()).toBe('hidden');
        finishRequest(0, 503);
        expect(link()).not.toHaveAttribute('href');
        expect(codeVisibility()).toBe('visible');

        applyThemeStyles(theme);
        finishRequest(1, 200);
        expect(codeVisibility()).toBe('hidden');
        link().dispatchEvent(new Event('error'));
        expect(codeVisibility()).toBe('visible');

        applyThemeStyles(theme);
        finishRequest(2, 200);
        expect(link()).toHaveAttribute('href', `/${theme.codeTheme}.css`);
        link().dispatchEvent(new Event('load'));
        expect(codeVisibility()).toBe('visible');
        applyThemeStyles(theme);
        expect(requests).toHaveLength(3);
    });

    it('ignores stale requests and link events even when returning to the same palette', () => {
        const {sticky_pigeon_light: lightTheme, sticky_pigeon_dark: darkTheme} = Preferences.THEMES;
        applyThemeStyles(lightTheme);
        applyThemeStyles(darkTheme);
        applyThemeStyles(lightTheme);
        finishRequest(2, 200);
        const firstLight = link();
        finishRequest(0, 200);
        requests[1].dispatchEvent(new Event('error'));
        expect(link()).toBe(firstLight);

        applyThemeStyles(darkTheme);
        applyThemeStyles(lightTheme);
        finishRequest(4, 200);
        finishRequest(3, 200);
        expect(link()).toHaveAttribute('href', `/${lightTheme.codeTheme}.css`);
        expect(link()).not.toBe(firstLight);

        firstLight.dispatchEvent(new Event('load'));
        firstLight.dispatchEvent(new Event('error'));
        expect(codeVisibility()).toBe('hidden');
        link().dispatchEvent(new Event('load'));
        expect(codeVisibility()).toBe('visible');
        applyThemeStyles(lightTheme);
        expect(requests).toHaveLength(5);
    });
});
