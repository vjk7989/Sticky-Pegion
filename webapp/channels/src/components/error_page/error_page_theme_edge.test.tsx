// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for 3b.8.12: signed out, the error page stays unthemed and follows the OS like login does; signed in,
// it applies the account theme. These render the real ThemeProvider (no mock of useUserTheme) and read the applied
// theme from css-vars-ponyfill and data-sp-theme, the way the theme_provider tests do.

import cssVars from 'css-vars-ponyfill';
import React from 'react';

import {UserTypes} from 'mattermost-redux/action_types';
import {Preferences} from 'mattermost-redux/constants';

import Login from 'components/login/login';
import ThemeProvider from 'components/theme_provider';

import {act, renderWithContext, screen} from 'tests/react_testing_utils';
import {ErrorPageTypes, WindowSizes} from 'utils/constants';
import {TestHelper} from 'utils/test_helper';

import ErrorPage from './error_page';

jest.mock('css-vars-ponyfill', () => jest.fn());

const {sticky_pigeon_dark: darkTheme, sticky_pigeon_light: lightTheme} = Preferences.THEMES;
const bg = (theme: typeof darkTheme) => ({variables: expect.objectContaining({'center-channel-bg': theme.centerChannelBg})});
const spTheme = () => document.documentElement.dataset.spTheme;
const lastVars = () => jest.mocked(cssVars).mock.calls.at(-1)?.[0];

const user = TestHelper.getUserMock({id: 'user1', roles: 'system_user'});

function state(currentUserId: string, defaultTheme: 'sticky_pigeon_dark' | 'sticky_pigeon_light') {
    return {
        entities: {
            general: {config: {DefaultTheme: defaultTheme, SiteName: 'Sticky Pigeon'}},
            users: {currentUserId, profiles: {user1: user}},
        },
    };
}

const errorRoute = (type?: string) => (
    <ThemeProvider>
        <ErrorPage location={{search: type ? `?type=${type}` : ''}}/>
    </ThemeProvider>
);

function mockSystemAppearance(matches: boolean) {
    const query = Object.assign(new EventTarget(), {matches});
    window.matchMedia = jest.fn().mockReturnValue(query);
    const change = (dark: boolean) => {
        query.matches = dark;
        query.dispatchEvent(Object.assign(new Event('change'), {matches: dark}));
    };
    return {change, query};
}

describe('3b.8.12 ErrorPage theme follows the OS when signed out (edge cases)', () => {
    const originalMatchMedia = window.matchMedia;

    beforeEach(() => {
        document.body.className = '';
    });

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
        delete document.documentElement.dataset.spTheme;
        document.body.className = '';
        jest.restoreAllMocks();
        jest.mocked(cssVars).mockClear();
    });

    describe('real ThemeProvider integration', () => {
        it('signed out + OS dark applies Sticky Pigeon Dark, ignoring a light account default', () => {
            mockSystemAppearance(true);
            renderWithContext(errorRoute(ErrorPageTypes.PAGE_NOT_FOUND), state('', 'sticky_pigeon_light'));

            expect(cssVars).toHaveBeenLastCalledWith(bg(darkTheme));
            expect(spTheme()).toBe('dark');
        });

        it('signed out + OS light applies Sticky Pigeon Light, ignoring a dark account default', () => {
            mockSystemAppearance(false);
            renderWithContext(errorRoute(ErrorPageTypes.PAGE_NOT_FOUND), state('', 'sticky_pigeon_dark'));

            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(spTheme()).toBe('light');
        });

        it('signed in with a dark account theme while the OS is light applies the account theme', () => {
            mockSystemAppearance(false);
            renderWithContext(errorRoute(ErrorPageTypes.PAGE_NOT_FOUND), state('user1', 'sticky_pigeon_dark'));

            expect(cssVars).toHaveBeenLastCalledWith(bg(darkTheme));
            expect(spTheme()).toBe('dark');
        });

        it('signed in with a light account theme while the OS is dark applies the account theme', () => {
            mockSystemAppearance(true);
            renderWithContext(errorRoute(ErrorPageTypes.PAGE_NOT_FOUND), state('user1', 'sticky_pigeon_light'));

            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(spTheme()).toBe('light');
        });

        it('signed out, a live OS change is followed', () => {
            const os = mockSystemAppearance(false);
            renderWithContext(errorRoute(), state('', 'sticky_pigeon_light'));
            expect(spTheme()).toBe('light');

            act(() => os.change(true));
            expect(cssVars).toHaveBeenLastCalledWith(bg(darkTheme));
            expect(spTheme()).toBe('dark');

            act(() => os.change(false));
            expect(spTheme()).toBe('light');
        });

        it('signed in, a live OS change does not override the account theme', () => {
            const os = mockSystemAppearance(false);
            renderWithContext(errorRoute(), state('user1', 'sticky_pigeon_dark'));
            expect(spTheme()).toBe('dark');

            jest.mocked(cssVars).mockClear();
            act(() => os.change(true));
            act(() => os.change(false));
            expect(cssVars).not.toHaveBeenCalled();
            expect(spTheme()).toBe('dark');
        });
    });

    describe('transitions while the error page is mounted', () => {
        it('signing in applies the account theme; signing out reverts to the OS theme', () => {
            mockSystemAppearance(false);
            const {store} = renderWithContext(errorRoute(ErrorPageTypes.PAGE_NOT_FOUND), state('', 'sticky_pigeon_dark'));
            expect(spTheme()).toBe('light');

            act(() => {
                store.dispatch({type: UserTypes.RECEIVED_ME, data: user});
            });
            expect(store.getState().entities.users.currentUserId).toBe('user1');
            expect(cssVars).toHaveBeenLastCalledWith(bg(darkTheme));
            expect(spTheme()).toBe('dark');

            act(() => {
                store.dispatch({type: UserTypes.LOGOUT_SUCCESS, data: {}});
            });
            expect(store.getState().entities.users.currentUserId).toBe('');
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(spTheme()).toBe('light');
        });

        it('with OS dark and a light account: sign in gives light, sign out gives dark again', () => {
            mockSystemAppearance(true);
            const {store} = renderWithContext(errorRoute(), state('', 'sticky_pigeon_light'));
            expect(spTheme()).toBe('dark');

            act(() => {
                store.dispatch({type: UserTypes.RECEIVED_ME, data: user});
            });
            expect(spTheme()).toBe('light');

            act(() => {
                store.dispatch({type: UserTypes.LOGOUT_SUCCESS, data: {}});
            });
            expect(lastVars()).toEqual(bg(darkTheme));
            expect(spTheme()).toBe('dark');
        });

        it('leaves no stale account theme after repeated sign-in/sign-out: the OS is followed again', () => {
            const os = mockSystemAppearance(false);
            const {store} = renderWithContext(errorRoute(), state('', 'sticky_pigeon_dark'));

            for (let i = 0; i < 3; i++) {
                act(() => {
                    store.dispatch({type: UserTypes.RECEIVED_ME, data: user});
                });
                act(() => {
                    store.dispatch({type: UserTypes.LOGOUT_SUCCESS, data: {}});
                });
            }

            // The user-theme counter must be back at zero: an OS change now drives the page theme.
            act(() => os.change(true));
            expect(cssVars).toHaveBeenLastCalledWith(bg(darkTheme));
            expect(spTheme()).toBe('dark');
            act(() => os.change(false));
            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(spTheme()).toBe('light');
        });

        it('leaves no stale OS theme after sign-in: later OS changes are ignored', () => {
            const os = mockSystemAppearance(false);
            const {store} = renderWithContext(errorRoute(), state('', 'sticky_pigeon_dark'));
            act(() => {
                store.dispatch({type: UserTypes.RECEIVED_ME, data: user});
            });

            jest.mocked(cssVars).mockClear();
            act(() => os.change(true));
            act(() => os.change(false));
            expect(cssVars).not.toHaveBeenCalled();
            expect(spTheme()).toBe('dark');
        });
    });

    describe('every handled error type uses signed-out theming', () => {
        const types: Array<[string, string | undefined]> = [
            ['generic (no type)', undefined],
            ['unknown type', 'not_a_real_type'],
            ['PAGE_NOT_FOUND', ErrorPageTypes.PAGE_NOT_FOUND],
            ['TEAM_NOT_FOUND', ErrorPageTypes.TEAM_NOT_FOUND],
            ['CHANNEL_NOT_FOUND', ErrorPageTypes.CHANNEL_NOT_FOUND],
            ['POST_NOT_FOUND', ErrorPageTypes.POST_NOT_FOUND],
            ['PERMALINK_NOT_FOUND', ErrorPageTypes.PERMALINK_NOT_FOUND],
            ['CLOUD_ARCHIVED', ErrorPageTypes.CLOUD_ARCHIVED],
            ['OAUTH_ACCESS_DENIED', ErrorPageTypes.OAUTH_ACCESS_DENIED],
            ['OAUTH_MISSING_CODE', ErrorPageTypes.OAUTH_MISSING_CODE],
            ['OAUTH_INVALID_PARAM', ErrorPageTypes.OAUTH_INVALID_PARAM],
            ['OAUTH_INVALID_REDIRECT_URL', ErrorPageTypes.OAUTH_INVALID_REDIRECT_URL],
        ];

        it.each(types)('%s: OS dark gives dark, with app__body on <body>', (_label, type) => {
            mockSystemAppearance(true);
            renderWithContext(errorRoute(type), state('', 'sticky_pigeon_light'));

            expect(screen.getByTestId('errorMessageTitle')).toBeInTheDocument();
            expect(cssVars).toHaveBeenLastCalledWith(bg(darkTheme));
            expect(spTheme()).toBe('dark');
            expect(document.body.classList.contains('app__body')).toBe(true);
        });

        it.each(types)('%s: OS light gives light', (_label, type) => {
            mockSystemAppearance(false);
            renderWithContext(errorRoute(type), state('', 'sticky_pigeon_dark'));

            expect(cssVars).toHaveBeenLastCalledWith(bg(lightTheme));
            expect(spTheme()).toBe('light');
        });
    });

    describe('app__body', () => {
        it('is on <body> signed out and is removed on unmount', () => {
            mockSystemAppearance(false);
            const {unmount} = renderWithContext(errorRoute(), state('', 'sticky_pigeon_light'));
            expect(document.body.classList.contains('app__body')).toBe(true);
            expect(document.body.classList.contains('error')).toBe(true);

            unmount();
            expect(document.body.classList.contains('app__body')).toBe(false);
            expect(document.body.classList.contains('error')).toBe(false);
        });

        it('is on <body> signed in and is removed on unmount', () => {
            mockSystemAppearance(false);
            const {unmount} = renderWithContext(errorRoute(), state('user1', 'sticky_pigeon_light'));
            expect(document.body.classList.contains('app__body')).toBe(true);

            unmount();
            expect(document.body.classList.contains('app__body')).toBe(false);
        });

        it('stays on <body> when signing out unmounts the account-theme child', () => {
            mockSystemAppearance(false);
            const {store} = renderWithContext(errorRoute(), state('user1', 'sticky_pigeon_light'));

            act(() => {
                store.dispatch({type: UserTypes.LOGOUT_SUCCESS, data: {}});
            });
            expect(document.body.classList.contains('app__body')).toBe(true);

            act(() => {
                store.dispatch({type: UserTypes.RECEIVED_ME, data: user});
            });
            expect(document.body.classList.contains('app__body')).toBe(true);
        });
    });

    describe('hooks rule', () => {
        it('toggling the signed-in state across re-renders logs no React error', () => {
            const consoleError = jest.spyOn(console, 'error');
            mockSystemAppearance(false);
            const {store} = renderWithContext(errorRoute(), state('', 'sticky_pigeon_dark'));

            expect(() => {
                for (let i = 0; i < 4; i++) {
                    act(() => {
                        store.dispatch({type: UserTypes.RECEIVED_ME, data: user});
                    });
                    act(() => {
                        store.dispatch({type: UserTypes.LOGOUT_SUCCESS, data: {}});
                    });
                }
            }).not.toThrow();

            const hookErrors = consoleError.mock.calls.filter((args) => args.some((arg) => (/hook|Rendered (more|fewer)/i).test(String(arg))));
            expect(hookErrors).toEqual([]);
        });
    });

    describe('parity with the signed-out login route', () => {
        const loginState = (defaultTheme: 'sticky_pigeon_dark' | 'sticky_pigeon_light') => ({
            entities: {
                general: {
                    config: {
                        DefaultTheme: defaultTheme,
                        SiteName: 'Sticky Pigeon',
                        EnableSignInWithEmail: 'false',
                        EnableSignInWithUsername: 'false',
                        EnableLdap: 'false',
                        EnableSaml: 'false',
                    },
                    license: {IsLicensed: 'false'},
                },
                users: {currentUserId: '', profiles: {}},
            },
            storage: {initialized: true},
            views: {browser: {windowSize: WindowSizes.DESKTOP_VIEW}},
        });

        function appliedTheme(element: React.ReactElement, os: boolean, defaultTheme: 'sticky_pigeon_dark' | 'sticky_pigeon_light') {
            mockSystemAppearance(os);
            jest.mocked(cssVars).mockClear();
            const {unmount} = renderWithContext(element, loginState(defaultTheme));
            const applied = {vars: lastVars(), mode: spTheme()};
            unmount();
            delete document.documentElement.dataset.spTheme;
            return applied;
        }

        it.each([
            ['dark', true, 'sticky_pigeon_light'],
            ['light', false, 'sticky_pigeon_dark'],
        ] as const)('OS %s: /error applies the same theme as /login', (mode, os, defaultTheme) => {
            const login = appliedTheme(<ThemeProvider><Login/></ThemeProvider>, os, defaultTheme);
            const error = appliedTheme(errorRoute(ErrorPageTypes.PAGE_NOT_FOUND), os, defaultTheme);

            expect(login.mode).toBe(mode);
            expect(error).toEqual(login);
        });
    });
});
