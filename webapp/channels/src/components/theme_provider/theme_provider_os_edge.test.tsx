// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import cssVars from 'css-vars-ponyfill';
import React from 'react';

import {Preferences} from 'mattermost-redux/constants';
import {getSystemDarkMode} from 'mattermost-redux/selectors/entities/general';

import configureStore from 'store';

import {act, renderWithContext} from 'tests/react_testing_utils';
import DesktopApp from 'utils/desktop_api';

import ThemeProvider, {WithUserTheme} from './index';

jest.mock('css-vars-ponyfill', () => jest.fn());

const {sticky_pigeon_dark: darkTheme, sticky_pigeon_light: lightTheme} = Preferences.THEMES;
const bg = (theme: typeof darkTheme) => ({variables: expect.objectContaining({'center-channel-bg': theme.centerChannelBg})});
const spTheme = () => document.documentElement.dataset.spTheme;

// A light account theme with sync off, so the themed page must not follow the OS.
const lightAccount = {entities: {general: {config: {DefaultTheme: 'sticky_pigeon_light'}}}};
const darkAccount = {entities: {general: {config: {DefaultTheme: 'sticky_pigeon_dark'}}}};

const page = (themed: boolean) => <ThemeProvider>{themed ? <WithUserTheme>{null}</WithUserTheme> : null}</ThemeProvider>;

function mockSystemAppearance(matches: boolean) {
    const query = Object.assign(new EventTarget(), {matches});
    const add = jest.spyOn(query, 'addEventListener');
    const remove = jest.spyOn(query, 'removeEventListener');
    window.matchMedia = jest.fn().mockReturnValue(query);
    const change = (dark: boolean) => {
        query.matches = dark;
        query.dispatchEvent(Object.assign(new Event('change'), {matches: dark}));
    };
    return {change, add, remove, query};
}

// Records every value data-sp-theme takes, in order.
function watchSpTheme() {
    const observer = new MutationObserver(() => {});
    observer.observe(document.documentElement, {attributes: true, attributeFilter: ['data-sp-theme'], attributeOldValue: true});
    return () => {
        const records = observer.takeRecords();
        observer.disconnect();
        const values = records.slice(1).map((record) => record.oldValue);
        return records.length ? [...values, spTheme()] : [];
    };
}

describe('ThemeProvider: unthemed pages follow the OS (edge cases)', () => {
    const originalMatchMedia = window.matchMedia;

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
        delete document.documentElement.dataset.spTheme;
        jest.restoreAllMocks();
        jest.mocked(cssVars).mockClear();
    });

    describe('unthemed to themed (login)', () => {
        it('dark OS on login, then a light account theme wins immediately and ignores later OS changes', () => {
            const os = mockSystemAppearance(true);
            const {rerender} = renderWithContext(page(false), lightAccount);
            expect(cssVars).toHaveBeenLastCalledWith(bg(darkTheme));
            expect(spTheme()).toBe('dark');

            rerender(page(true));
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(spTheme()).toBe('light');

            jest.mocked(cssVars).mockClear();
            act(() => os.change(false));
            act(() => os.change(true));
            act(() => os.change(true));
            expect(cssVars).not.toHaveBeenCalled();
            expect(spTheme()).toBe('light');
        });

        it('an OS change in the same batch as the login does not override the account theme', () => {
            const os = mockSystemAppearance(false);
            const {rerender} = renderWithContext(page(false), lightAccount);
            expect(spTheme()).toBe('light');

            act(() => {
                os.change(true);
                rerender(page(true));
            });
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(spTheme()).toBe('light');
        });

        it('login then an OS change in the same batch still keeps the account theme', () => {
            const os = mockSystemAppearance(true);
            const {rerender} = renderWithContext(page(false), lightAccount);
            act(() => {
                rerender(page(true));
                os.change(false);
                os.change(true);
            });
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(spTheme()).toBe('light');
        });

        it('a dark account theme is kept on a light OS', () => {
            const os = mockSystemAppearance(false);
            const {rerender} = renderWithContext(page(false), darkAccount);
            expect(spTheme()).toBe('light');
            rerender(page(true));
            expect(spTheme()).toBe('dark');
            act(() => os.change(false));
            expect(spTheme()).toBe('dark');
        });
    });

    describe('themed to unthemed (logout)', () => {
        it('picks up the current OS value, not the value seen at mount', () => {
            const os = mockSystemAppearance(true);
            const {rerender} = renderWithContext(page(true), darkAccount);
            expect(spTheme()).toBe('dark');

            // The OS flips while the user is signed in; the themed page ignores it.
            act(() => os.change(false));
            expect(spTheme()).toBe('dark');

            rerender(page(false));
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(spTheme()).toBe('light');
        });

        it('picks up a dark OS that changed while themed', () => {
            const os = mockSystemAppearance(false);
            const {rerender} = renderWithContext(page(true), lightAccount);
            act(() => os.change(true));
            expect(spTheme()).toBe('light');

            rerender(page(false));
            expect(cssVars).toHaveBeenLastCalledWith(bg(darkTheme));
            expect(spTheme()).toBe('dark');

            // Still live after logout.
            act(() => os.change(false));
            expect(spTheme()).toBe('light');
        });
    });

    describe('many changes', () => {
        it('rapid toggles in one batch end on the last value', () => {
            const os = mockSystemAppearance(false);
            const {store} = renderWithContext(page(false));
            act(() => {
                os.change(true);
                os.change(false);
                os.change(true);
            });
            expect(getSystemDarkMode(store.getState())).toBe(true);
            expect(cssVars).toHaveBeenLastCalledWith(bg(darkTheme));
            expect(spTheme()).toBe('dark');
        });

        it('rapid toggles in separate updates end on the last value', () => {
            const os = mockSystemAppearance(true);
            renderWithContext(page(false));
            for (const dark of [false, true, false, true, false]) {
                act(() => os.change(dark));
            }
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(spTheme()).toBe('light');
        });

        it('registers one listener across re-renders and removes the same one on unmount', () => {
            const os = mockSystemAppearance(false);
            const {rerender, unmount} = renderWithContext(page(false), lightAccount);
            rerender(page(true));
            rerender(page(false));
            rerender(page(true));
            rerender(page(false));
            act(() => os.change(true));
            expect(os.add).toHaveBeenCalledTimes(1);
            expect(os.remove).not.toHaveBeenCalled();

            unmount();
            expect(os.remove).toHaveBeenCalledTimes(1);
            expect(os.remove.mock.calls[0][1]).toBe(os.add.mock.calls[0][1]);
        });

        it('does not reapply CSS for an OS event that repeats the current value', () => {
            const os = mockSystemAppearance(true);
            renderWithContext(page(false));
            jest.mocked(cssVars).mockClear();
            act(() => os.change(true));
            expect(cssVars).not.toHaveBeenCalled();
        });
    });

    describe('store seeding (no flash of light)', () => {
        it('seeds systemDarkMode from the OS at store creation', () => {
            mockSystemAppearance(true);
            const store = configureStore({});
            expect(getSystemDarkMode(store.getState())).toBe(true);
        });

        it('a dark OS overrides a preloaded false snapshot at store creation', () => {
            mockSystemAppearance(true);
            const store = configureStore({entities: {general: {systemDarkMode: false}}});
            expect(getSystemDarkMode(store.getState())).toBe(true);
        });

        it('applies dark first and only once when the OS is dark at mount', () => {
            mockSystemAppearance(true);
            const desktop = jest.spyOn(DesktopApp, 'updateTheme');
            const values = watchSpTheme();
            renderWithContext(page(false));
            expect(values()).toEqual(['dark']);
            expect(cssVars).toHaveBeenCalledTimes(1);
            expect(cssVars).toHaveBeenCalledWith(bg(darkTheme));
            expect(desktop.mock.calls).toEqual([[{...darkTheme, isUsingSystemTheme: false}]]);
        });

        it('applies dark first even when the OS turned dark after store creation', () => {
            const os = mockSystemAppearance(false);
            const store = configureStore({});
            expect(getSystemDarkMode(store.getState())).toBe(false);
            os.query.matches = true;
            const values = watchSpTheme();
            renderWithContext(page(false));
            expect(values()).toEqual(['dark']);
            expect(cssVars).toHaveBeenCalledTimes(1);
        });
    });

    describe('legacy MediaQueryList API', () => {
        it('subscribes through addEventListener only, never the deprecated addListener', () => {
            const os = mockSystemAppearance(false);
            const legacy = Object.assign(os.query, {addListener: jest.fn(), removeListener: jest.fn()});
            const {unmount} = renderWithContext(page(false));
            act(() => os.change(true));
            expect(spTheme()).toBe('dark');
            unmount();
            expect(legacy.addListener).not.toHaveBeenCalled();
            expect(legacy.removeListener).not.toHaveBeenCalled();
        });
    });

    describe('missing matchMedia', () => {
        it('uses light and ignores a stale dark snapshot in the preloaded state', () => {
            Object.defineProperty(window, 'matchMedia', {configurable: true, writable: true, value: undefined});
            let result: ReturnType<typeof renderWithContext> | undefined;
            expect(() => {
                result = renderWithContext(page(false), {entities: {general: {systemDarkMode: true}}});
            }).not.toThrow();
            expect(getSystemDarkMode(result!.store.getState())).toBe(false);
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(spTheme()).toBe('light');
            expect(() => result!.unmount()).not.toThrow();
        });

        it('uses light when matchMedia returns no query object', () => {
            window.matchMedia = jest.fn().mockReturnValue(undefined);
            expect(() => renderWithContext(page(false)).unmount()).not.toThrow();
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
        });
    });

    describe('data-sp-theme values', () => {
        it.each([
            [true, 'dark'],
            [false, 'light'],
        ])('OS dark=%s gives exactly "%s"', (dark, expected) => {
            mockSystemAppearance(dark);
            renderWithContext(page(false));
            expect(spTheme()).toBe(expected);
        });

        it('never writes a custom-* value across live switches', () => {
            const os = mockSystemAppearance(false);
            const values = watchSpTheme();
            renderWithContext(page(false));
            act(() => os.change(true));
            act(() => os.change(false));
            act(() => os.change(true));
            expect(values()).toEqual(['light', 'dark', 'light', 'dark']);
        });
    });
});
