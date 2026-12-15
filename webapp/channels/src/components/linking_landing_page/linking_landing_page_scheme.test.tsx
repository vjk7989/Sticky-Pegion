// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import * as UserAgent from '@mattermost/shared/utils/user_agent';

import BrowserStore from 'stores/browser_store';

import {fireEvent, renderWithContext, screen} from 'tests/react_testing_utils';
import {navigateTo} from 'utils/browser_utils';

import LinkingLandingPage from './linking_landing_page';

// The https branch lives in linking_landing_page_scheme_https.test.tsx (jsdom origin is set per file).

jest.mock('utils/browser_utils', () => ({
    ...jest.requireActual('utils/browser_utils'),
    navigateTo: jest.fn(),
}));

jest.mock('@mattermost/shared/utils/user_agent', () => ({
    ...jest.requireActual('@mattermost/shared/utils/user_agent'),
    isMobile: jest.fn(() => false),
    isIos: jest.fn(() => false),
    isAndroid: jest.fn(() => false),
}));

const siteUrl = 'http://localhost:8065';

type Platform = 'desktop' | 'ios' | 'android';

function setPlatform(platform: Platform) {
    jest.mocked(UserAgent.isMobile).mockReturnValue(platform !== 'desktop');
    jest.mocked(UserAgent.isIos).mockReturnValue(platform === 'ios');
    jest.mocked(UserAgent.isAndroid).mockReturnValue(platform === 'android');
}

function preventNavigation(e: Event) {
    e.preventDefault();
}

// window.location is unforgeable in jsdom; spy on the Location implementation object to observe replace().
function getLocationImpl(): any {
    const sym = Object.getOwnPropertySymbols(window.location).find((s) => s.description === 'impl');
    if (!sym) {
        throw new Error('jsdom Location impl symbol not found');
    }
    return (window.location as any)[sym];
}

const baseProps = {
    desktopAppLink: 'https://example.com/download/',
    iosAppLink: 'https://example.com/ios',
    androidAppLink: 'https://example.com/android',
    siteUrl,
    enableCustomBrand: false,
    enableDesktopLandingPage: true,
};

function desktopHrefFor(landingPath: string) {
    window.history.replaceState(null, '', landingPath);
    renderWithContext(<LinkingLandingPage {...baseProps}/>);
    return screen.getByRole('link', {name: 'View in Desktop App'}).getAttribute('href');
}

describe('components/LinkingLandingPage native scheme (SV2, http origin)', () => {
    let replaceSpy: jest.SpyInstance;

    beforeEach(() => {
        setPlatform('desktop');
        document.addEventListener('click', preventNavigation);
        replaceSpy = jest.spyOn(getLocationImpl(), 'replace').mockImplementation(() => undefined);
    });

    afterEach(() => {
        replaceSpy.mockRestore();
        document.removeEventListener('click', preventNavigation);
        window.history.replaceState(null, '', '/');
        localStorage.clear();
        jest.mocked(navigateTo).mockClear();
        jest.useRealTimers();
    });

    describe('AC2: http -> stickypigeon://', () => {
        test('basic team/channel path', () => {
            expect(desktopHrefFor('/landing#/team/channels/town-square')).toBe('stickypigeon://localhost:8065/team/channels/town-square');
        });

        test('port is preserved', () => {
            expect(desktopHrefFor('/landing#/t/c')).toBe('stickypigeon://localhost:8065/t/c');
        });

        test('subpath install is preserved when the hash carries it', () => {
            expect(desktopHrefFor('/company/mattermost/landing#/company/mattermost/team/pl/abc')).
                toBe('stickypigeon://localhost:8065/company/mattermost/team/pl/abc');
        });

        test('subpath with no hash target falls back to the subpath root', () => {
            expect(desktopHrefFor('/company/landing')).toBe('stickypigeon://localhost:8065/company');
        });

        test('no hash at all gives the site root', () => {
            expect(desktopHrefFor('/landing')).toBe('stickypigeon://localhost:8065/');
        });

        test('query inside the hash target is preserved', () => {
            expect(desktopHrefFor('/landing#/team/channels/x?view=1&q=a%20b')).
                toBe('stickypigeon://localhost:8065/team/channels/x?view=1&q=a%20b');
        });

        test('fragment inside the hash target is preserved', () => {
            expect(desktopHrefFor('/landing#/team/pl/abc#reply')).toBe('stickypigeon://localhost:8065/team/pl/abc#reply');
        });

        test('"http"/"https" later in the path is not mangled', () => {
            expect(desktopHrefFor('/landing#/https-docs/http/page')).toBe('stickypigeon://localhost:8065/https-docs/http/page');
        });

        test('an http URL in the query is not mangled', () => {
            expect(desktopHrefFor('/landing#/team/x?next=https%3A%2F%2Fexample.com&raw=http://a')).
                toBe('stickypigeon://localhost:8065/team/x?next=https%3A%2F%2Fexample.com&raw=http://a');
        });

        test('cross-origin hash target is rejected and the native URL stays on this origin', () => {
            expect(desktopHrefFor('/landing#https://evil.example.com/x')).toBe('stickypigeon://localhost:8065/');
        });

        test('protocol-relative hash target is rejected', () => {
            expect(desktopHrefFor('/landing#//evil.example.com/x')).toBe('stickypigeon://localhost:8065/');
        });

        test('the browser link keeps the http URL (only the native URL is rewritten)', () => {
            window.history.replaceState(null, '', '/landing#/team/channels/x');
            const {container} = renderWithContext(<LinkingLandingPage {...baseProps}/>);

            const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
            expect(hrefs).toContain('http://localhost:8065/team/channels/x');
            expect(hrefs).toContain('stickypigeon://localhost:8065/team/channels/x');
            expect(hrefs.some((h) => h?.startsWith('mattermost:'))).toBe(false);
        });
    });

    describe('AC2: desktop vs mobile branches', () => {
        test('desktop: stored app preference navigates to the native URL', () => {
            window.history.replaceState(null, '', '/landing#/team/channels/x?y=1');
            BrowserStore.setLandingPreferenceToMattermostApp(siteUrl);

            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(navigateTo).toHaveBeenCalledWith('stickypigeon://localhost:8065/team/channels/x?y=1');
        });

        test('desktop: landing page disabled ignores a stored app preference (no native navigation)', () => {
            window.history.replaceState(null, '', '/landing#/team/channels/x');
            BrowserStore.setLandingPreferenceToMattermostApp(siteUrl);

            renderWithContext(
                <LinkingLandingPage
                    {...baseProps}
                    enableDesktopLandingPage={false}
                />,
            );

            const calls = jest.mocked(navigateTo).mock.calls.map((c) => c[0]);
            expect(calls.some((h) => String(h).startsWith('stickypigeon:'))).toBe(false);
        });

        test('desktop: clicking open-in-app does not call location.replace', () => {
            window.history.replaceState(null, '', '/landing#/team/channels/x');
            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            fireEvent.click(screen.getByRole('link', {name: 'View in Desktop App'}));

            expect(replaceSpy).not.toHaveBeenCalled();
        });

        test('ios: href is "#" and click replaces location with the native URL', () => {
            setPlatform('ios');
            window.history.replaceState(null, '', '/landing#/team/pl/abc?x=1');
            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            const link = screen.getByRole('link', {name: 'View in App'});
            expect(link).toHaveAttribute('href', '#');

            fireEvent.click(link);

            expect(replaceSpy).toHaveBeenCalledTimes(1);
            expect(replaceSpy).toHaveBeenCalledWith('stickypigeon://localhost:8065/team/pl/abc?x=1');
        });

        test('android: click replaces with the native URL, then falls back to the store link after 2s', () => {
            jest.useFakeTimers();
            setPlatform('android');
            window.history.replaceState(null, '', '/landing#/team/pl/abc');
            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            fireEvent.click(screen.getByRole('link', {name: 'View in App'}));

            expect(replaceSpy).toHaveBeenNthCalledWith(1, 'stickypigeon://localhost:8065/team/pl/abc');

            jest.advanceTimersByTime(2000);

            expect(replaceSpy).toHaveBeenNthCalledWith(2, 'https://example.com/android');
        });
    });

    test('source: native URL is built by replacing only a leading http(s) with stickypigeon', () => {
        const source = fs.readFileSync(path.join(__dirname, 'linking_landing_page.tsx'), 'utf8');

        expect(source).toContain(".replace(/^(https|http)/, 'stickypigeon')");
        expect(source).not.toMatch(/['"`]mattermost['"`]\)/);
        expect(source).not.toContain('mattermost://');
    });
});
