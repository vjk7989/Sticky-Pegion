// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {getBrowserInfo} from './browser_info';

describe('utils/browser_info rebrand', () => {
    const originalNavigator = window.navigator;

    function setUserAgent(userAgent: string) {
        Object.defineProperty(window, 'navigator', {
            value: {userAgent, platform: ''},
            writable: true,
        });
    }

    afterEach(() => {
        Object.defineProperty(window, 'navigator', {
            value: originalNavigator,
            writable: true,
        });
    });

    describe('desktop app detection returns the Sticky Pigeon name', () => {
        test.each([
            {
                name: 'desktop UA with Chrome and Electron tokens',
                userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.6834.83 Electron/34.0.1 Safari/537.36 Mattermost/5.10.2',
                expectedVersion: '5.10.2',
            },
            {
                name: 'lowercase mattermost token',
                userAgent: 'Mozilla/5.0 Electron/34.0.1 mattermost/6.0.0',
                expectedVersion: '6.0.0',
            },
            {
                name: 'uppercase MATTERMOST token',
                userAgent: 'Mozilla/5.0 Chrome/132.0 MATTERMOST/1.2',
                expectedVersion: '1.2',
            },
            {
                name: 'desktop token takes precedence over Edge token',
                userAgent: 'Mozilla/5.0 Chrome/120.0 Edg/120.0 Mattermost/5.0.0',
                expectedVersion: '5.0.0',
            },
            {
                name: 'desktop token without a version',
                userAgent: 'Mozilla/5.0 Chrome/132.0 Mattermost',
                expectedVersion: 'Unknown',
            },
            {
                name: 'desktop token with a non-numeric version',
                userAgent: 'Mozilla/5.0 Mattermost/beta',
                expectedVersion: 'Unknown',
            },
            {
                name: 'single-segment version',
                userAgent: 'Mattermost/7',
                expectedVersion: '7',
            },
        ])('$name', ({userAgent, expectedVersion}) => {
            setUserAgent(userAgent);
            expect(getBrowserInfo()).toEqual({browser: 'Sticky Pigeon Desktop App', browserVersion: expectedVersion});
        });

        test('the old Mattermost Desktop App name is no longer returned', () => {
            setUserAgent('Mozilla/5.0 Chrome/132.0 Electron/34.0.1 Mattermost/34.0.1');
            expect(getBrowserInfo().browser).not.toBe('Mattermost Desktop App');
        });
    });

    describe('detection of other browsers is unchanged', () => {
        test.each([
            {
                name: 'Chrome',
                userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                expectedBrowser: 'Chrome',
                expectedVersion: '120',
            },
            {
                name: 'Firefox',
                userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
                expectedBrowser: 'Firefox',
                expectedVersion: '121',
            },
            {
                name: 'Safari',
                userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15',
                expectedBrowser: 'Safari',
                expectedVersion: '17',
            },
            {
                name: 'Edge Chromium',
                userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.2210.91',
                expectedBrowser: 'Edge Chromium',
                expectedVersion: '120',
            },
            {
                name: 'legacy Edge',
                userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.102 Safari/537.36 Edge/18.19582',
                expectedBrowser: 'Edge',
                expectedVersion: '18',
            },
            {
                name: 'Opera',
                userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 OPR/106.0.0.0',
                expectedBrowser: 'Opera',
                expectedVersion: '106',
            },
            {
                name: 'empty user agent',
                userAgent: '',
                expectedBrowser: 'Unknown',
                expectedVersion: 'Unknown',
            },
            {
                name: 'unrecognized user agent',
                userAgent: 'curl/8.4.0',
                expectedBrowser: 'Unknown',
                expectedVersion: 'Unknown',
            },
        ])('$name', ({userAgent, expectedBrowser, expectedVersion}) => {
            setUserAgent(userAgent);
            expect(getBrowserInfo()).toEqual({browser: expectedBrowser, browserVersion: expectedVersion});
        });

        test('a StickyPigeon token is not detected as the desktop app (detection is Mattermost-token based)', () => {
            setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.6834.83 Electron/34.0.1 Safari/537.36 StickyPigeon/1.0.0');
            expect(getBrowserInfo()).toEqual({browser: 'Chrome', browserVersion: '132'});
        });
    });
});
