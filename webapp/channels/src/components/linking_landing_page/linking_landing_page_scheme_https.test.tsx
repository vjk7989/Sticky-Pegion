/* eslint-disable headers/header-format -- jest reads only a leading block comment, so this pragma must precede the header
 * @jest-environment-options {"url": "https://chat.example.com:8443/"}
 */
// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import * as UserAgent from '@mattermost/shared/utils/user_agent';

import BrowserStore from 'stores/browser_store';

import {fireEvent, renderWithContext, screen} from 'tests/react_testing_utils';
import {navigateTo} from 'utils/browser_utils';

import LinkingLandingPage from './linking_landing_page';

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

const siteUrl = 'https://chat.example.com:8443';

function setPlatform(platform: 'desktop' | 'ios') {
    jest.mocked(UserAgent.isMobile).mockReturnValue(platform !== 'desktop');
    jest.mocked(UserAgent.isIos).mockReturnValue(platform === 'ios');
    jest.mocked(UserAgent.isAndroid).mockReturnValue(false);
}

function preventNavigation(e: Event) {
    e.preventDefault();
}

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

describe('components/LinkingLandingPage native scheme (SV2, https origin)', () => {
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
    });

    test('the test runs on an https origin with a non-default port', () => {
        expect(window.location.origin).toBe('https://chat.example.com:8443');
    });

    test('https -> stickypigeon:// (not stickypigeons:// or stickypigeon://s)', () => {
        const href = desktopHrefFor('/landing#/team/channels/town-square');

        expect(href).toBe('stickypigeon://chat.example.com:8443/team/channels/town-square');
        expect(href).not.toMatch(/^stickypigeons/);
        expect(href).not.toMatch(/^stickypigeon:\/\/s/);
    });

    test('subpath, query and fragment are preserved', () => {
        expect(desktopHrefFor('/mm/landing#/mm/team/pl/abc?x=1&y=two#reply')).
            toBe('stickypigeon://chat.example.com:8443/mm/team/pl/abc?x=1&y=two#reply');
    });

    test('a path segment starting with "https" is not mangled', () => {
        expect(desktopHrefFor('/landing#/https-docs')).toBe('stickypigeon://chat.example.com:8443/https-docs');
    });

    test('the browser link keeps https', () => {
        window.history.replaceState(null, '', '/landing#/team/channels/x');
        const {container} = renderWithContext(<LinkingLandingPage {...baseProps}/>);

        const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
        expect(hrefs).toContain('https://chat.example.com:8443/team/channels/x');
    });

    test('stored app preference navigates to the https-derived native URL', () => {
        window.history.replaceState(null, '', '/landing#/team/channels/x');
        BrowserStore.setLandingPreferenceToMattermostApp(siteUrl);

        renderWithContext(<LinkingLandingPage {...baseProps}/>);

        expect(navigateTo).toHaveBeenCalledWith('stickypigeon://chat.example.com:8443/team/channels/x');
    });

    test('mobile click replaces location with the https-derived native URL', () => {
        setPlatform('ios');
        window.history.replaceState(null, '', '/landing#/team/pl/abc');
        renderWithContext(<LinkingLandingPage {...baseProps}/>);

        fireEvent.click(screen.getByRole('link', {name: 'View in App'}));

        expect(replaceSpy).toHaveBeenCalledWith('stickypigeon://chat.example.com:8443/team/pl/abc');
    });
});
