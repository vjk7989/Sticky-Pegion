// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import {isDesktopApp} from '@mattermost/shared/utils/user_agent';

import {loginWithDesktopToken} from 'actions/views/login';

import {act, fireEvent, renderWithContext, screen} from 'tests/react_testing_utils';
import DesktopApp from 'utils/desktop_api';

import DesktopAuthToken from './desktop_auth_token';

jest.mock('@mattermost/shared/utils/user_agent', () => ({
    ...jest.requireActual('@mattermost/shared/utils/user_agent'),
    isDesktopApp: jest.fn(() => false),
}));

jest.mock('actions/global_actions', () => ({
    redirectUserToDefaultTeam: jest.fn(),
}));

jest.mock('actions/views/login', () => ({
    loginWithDesktopToken: jest.fn(() => async () => ({})),
}));

jest.mock('utils/desktop_api', () => ({
    __esModule: true,
    default: {isDev: jest.fn(() => false)},
}));

const DESKTOP_AUTH_PREFIX = 'desktop_auth_client_token';
const href = 'http://localhost:8065/oauth/gitlab/login?action=desktop&redirect_to=%2Fteam%2Fchannels%2Ftown-square';

// jsdom does not implement navigation and window.location is unforgeable, so capture what the component
// assigns to location.href by intercepting the jsdom Location implementation object behind the wrapper.
function getLocationImpl(): any {
    const sym = Object.getOwnPropertySymbols(window.location).find((s) => s.description === 'impl');
    if (!sym) {
        throw new Error('jsdom Location impl symbol not found');
    }
    return (window.location as any)[sym];
}

let navigations: string[];
function captureNavigations() {
    navigations = [];
    const impl = getLocationImpl();
    const proto = Object.getPrototypeOf(impl);
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'href')!;
    Object.defineProperty(impl, 'href', {
        configurable: true,
        get() {
            return descriptor.get!.call(impl);
        },
        set(v: string) {
            navigations.push(v);
        },
    });
}
function releaseNavigations() {
    delete getLocationImpl().href;
}

function renderAt(search: string) {
    window.history.replaceState(null, '', `/login/desktop${search}`);
    return renderWithContext(
        <DesktopAuthToken
            href={href}
            onLogin={jest.fn()}
        />,
    );
}

describe('components/DesktopAuthToken scheme rebrand (X1)', () => {
    let openSpy: jest.SpyInstance;

    beforeEach(() => {
        captureNavigations();
        openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
        jest.mocked(isDesktopApp).mockReturnValue(false);
        jest.mocked(DesktopApp.isDev).mockReturnValue(false);
        jest.mocked(loginWithDesktopToken).mockClear();
        sessionStorage.clear();
    });

    afterEach(() => {
        releaseNavigations();
        openSpy.mockRestore();
        sessionStorage.clear();
        window.history.replaceState(null, '', '/');
    });

    describe('AC1: browser hand-off to the desktop app', () => {
        test('release build forwards to stickypigeon:// with the full path and query', () => {
            renderAt('?server_token=abc123');

            expect(navigations).toEqual(['stickypigeon://localhost:8065/login/desktop?server_token=abc123']);
            expect(screen.getByText('You are now logged in')).toBeInTheDocument();
        });

        test('isDesktopDev=true forwards to stickypigeon-dev://', () => {
            renderAt('?server_token=abc123&isDesktopDev=true');

            expect(navigations).toEqual(['stickypigeon-dev://localhost:8065/login/desktop?server_token=abc123&isDesktopDev=true']);
        });

        test('isDesktopDev with any non-empty value (even "false") selects the dev scheme', () => {
            // Behaviour as written: the flag is a presence check on a non-empty string.
            renderAt('?server_token=abc123&isDesktopDev=false');

            expect(navigations).toHaveLength(1);
            expect(navigations[0]).toMatch(/^stickypigeon-dev:\/\//);
        });

        test('isDesktopDev present but empty selects the release scheme', () => {
            renderAt('?server_token=abc123&isDesktopDev=');

            expect(navigations).toHaveLength(1);
            expect(navigations[0]).toMatch(/^stickypigeon:\/\//);
        });

        test('encoded token and extra params are preserved byte-for-byte', () => {
            const search = '?server_token=a%2Bb%2Fc%3Dd&redirect_to=%2Fteam%2Fchannels%2Fx%3Fy%3D1&extra=hello%20world';
            renderAt(search);

            expect(navigations).toEqual([`stickypigeon://localhost:8065/login/desktop${search}`]);

            const forwarded = new URL(navigations[0].replace(/^stickypigeon:/, 'http:'));
            expect(forwarded.searchParams.get('server_token')).toBe('a+b/c=d');
            expect(forwarded.searchParams.get('redirect_to')).toBe('/team/channels/x?y=1');
            expect(forwarded.searchParams.get('extra')).toBe('hello world');
        });

        test('fragment is preserved', () => {
            renderAt('?server_token=abc#frag');

            expect(navigations).toEqual(['stickypigeon://localhost:8065/login/desktop?server_token=abc#frag']);
        });

        test('a path containing "http:" is only rewritten at the scheme', () => {
            window.history.replaceState(null, '', '/http:/login/desktop?server_token=abc');
            renderWithContext(
                <DesktopAuthToken
                    href={href}
                    onLogin={jest.fn()}
                />,
            );

            expect(navigations).toEqual(['stickypigeon://localhost:8065/http:/login/desktop?server_token=abc']);
        });

        test('clicking "launch the desktop app" in the logged-in state forwards again with the same scheme', () => {
            renderAt('?server_token=abc123&isDesktopDev=1');
            navigations.length = 0;

            fireEvent.click(screen.getByText('launch the desktop app'));

            expect(navigations).toEqual(['stickypigeon-dev://localhost:8065/login/desktop?server_token=abc123&isDesktopDev=1']);
        });

        test('nothing produces mattermost:// or mattermost-dev://', () => {
            renderAt('?server_token=abc123');
            fireEvent.click(screen.getByText('launch the desktop app'));
            renderAt('?server_token=abc123&isDesktopDev=true');

            expect(navigations.length).toBeGreaterThanOrEqual(3);
            for (const nav of navigations) {
                expect(nav).not.toMatch(/^mattermost(-dev)?:/);
            }
        });

        test('source no longer contains the mattermost protocol literals', () => {
            const source = fs.readFileSync(path.join(__dirname, 'desktop_auth_token.tsx'), 'utf8');

            expect(source).not.toMatch(/['"`]mattermost(-dev)?['"`]/);
            expect(source).not.toContain('mattermost://');
            expect(source).toContain("'stickypigeon'");
            expect(source).toContain("'stickypigeon-dev'");
        });
    });

    describe('states that must not forward', () => {
        test('inside the desktop app with a server token and no stored client token: no navigation', () => {
            jest.mocked(isDesktopApp).mockReturnValue(true);
            renderAt('?server_token=abc123');

            expect(navigations).toEqual([]);
            expect(screen.getByText('You are now logged in')).toBeInTheDocument();
        });

        test('stored client token matches: logs in with the server token, no navigation', async () => {
            sessionStorage.setItem(DESKTOP_AUTH_PREFIX, 'client-1');
            await act(async () => {
                renderAt('?server_token=srv-1&client_token=client-1');
            });

            expect(loginWithDesktopToken).toHaveBeenCalledWith('srv-1');
            expect(navigations).toEqual([]);
            expect(sessionStorage.getItem(DESKTOP_AUTH_PREFIX)).toBeNull();
        });

        test('stored client token mismatches: error state, no navigation, no login', async () => {
            sessionStorage.setItem(DESKTOP_AUTH_PREFIX, 'client-1');
            await act(async () => {
                renderAt('?server_token=srv-1&client_token=other');
            });

            expect(screen.getByText('Something went wrong')).toBeInTheDocument();
            expect(loginWithDesktopToken).not.toHaveBeenCalled();
            expect(navigations).toEqual([]);
        });

        test('missing client_token with a stored token: error state', async () => {
            sessionStorage.setItem(DESKTOP_AUTH_PREFIX, 'client-1');
            await act(async () => {
                renderAt('?server_token=srv-1');
            });

            expect(screen.getByText('Something went wrong')).toBeInTheDocument();
            expect(navigations).toEqual([]);
        });
    });

    describe('waiting-for-browser state (no server token)', () => {
        test('opens the external login URL with existing params preserved and a desktop_token added', () => {
            renderAt('');

            expect(navigations).toEqual([]);
            expect(openSpy).toHaveBeenCalledTimes(1);

            const opened = new URL(openSpy.mock.calls[0][0]);
            expect(opened.origin).toBe('http://localhost:8065');
            expect(opened.pathname).toBe('/oauth/gitlab/login');
            expect(opened.searchParams.get('action')).toBe('desktop');
            expect(opened.searchParams.get('redirect_to')).toBe('/team/channels/town-square');

            const token = opened.searchParams.get('desktop_token')!;
            expect(token).toMatch(/^[0-9a-f]{64}$/);
            expect(sessionStorage.getItem(DESKTOP_AUTH_PREFIX)).toBe(token);
            expect(screen.getByText('Redirecting to browser...')).toBeInTheDocument();
        });

        test('dev desktop build prefixes the token with dev- and keeps it at 64 chars', () => {
            jest.mocked(DesktopApp.isDev).mockReturnValue(true);
            renderAt('');

            const token = new URL(openSpy.mock.calls[0][0]).searchParams.get('desktop_token')!;
            expect(token).toMatch(/^dev-[0-9a-f]{60}$/);
        });

        test('the opened URL is the http(s) login URL, never a custom scheme', () => {
            renderAt('');

            expect(openSpy.mock.calls[0][0]).toMatch(/^http:\/\/localhost:8065\//);
        });
    });
});
