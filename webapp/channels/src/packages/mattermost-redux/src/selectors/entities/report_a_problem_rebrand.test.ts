// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {GlobalState} from '@mattermost/types/store';

import {getDefaultReportAProblemMailtoLink, getReportAProblemLink, getSystemInfoMailtoLink} from './report_a_problem';

jest.mock('mattermost-redux/utils/browser_info', () => ({
    getBrowserInfo: jest.fn().mockReturnValue({browser: 'Sticky Pigeon Desktop App', browserVersion: '5.10.2'}),
    getPlatformInfo: jest.fn().mockReturnValue('Windows'),
    isDesktopApp: jest.fn().mockReturnValue(false),
    getDesktopVersion: jest.fn().mockReturnValue(''),
}));

type Overrides = {
    config?: Record<string, string | undefined>;
    license?: Record<string, string>;
};

// Each call builds a fresh state object so memoized selectors recompute.
function makeState({config = {}, license = {IsLicensed: 'true', SkuShortName: 'professional'}}: Overrides = {}): GlobalState {
    return {
        entities: {
            users: {currentUserId: 'user1'},
            teams: {currentTeamId: 'team1'},
            general: {
                config: {
                    Version: '10.0.0',
                    BuildNumber: '99999',
                    ...config,
                },
                license,
            },
        },
    } as unknown as GlobalState;
}

function getSubject(link: string): string {
    const match = link.match(/[?&]subject=([^&]*)/);
    return match ? decodeURIComponent(match[1]) : '';
}

function getBody(link: string): string {
    const match = link.match(/[?&]body=([^&]*)/);
    return match ? decodeURIComponent(match[1]) : '';
}

describe('report_a_problem rebrand', () => {
    describe('getDefaultReportAProblemMailtoLink', () => {
        test('subject is "Problem with Sticky Pigeon app"', () => {
            const link = getDefaultReportAProblemMailtoLink(makeState());
            expect(getSubject(link)).toBe('Problem with Sticky Pigeon app');
            expect(link).not.toContain(encodeURIComponent('Problem with Mattermost app'));
        });

        test('subject ignores a custom SiteName (default subject is fixed)', () => {
            const link = getDefaultReportAProblemMailtoLink(makeState({config: {SiteName: 'Acme Chat'}}));
            expect(getSubject(link)).toBe('Problem with Sticky Pigeon app');
        });

        test('still addressed to the upstream report address', () => {
            const link = getDefaultReportAProblemMailtoLink(makeState());
            expect(link.startsWith('mailto:reportaproblem@stickypigeon.example?subject=')).toBe(true);
        });

        test('subject spaces are percent-encoded, not raw or "+"', () => {
            const link = getDefaultReportAProblemMailtoLink(makeState());
            expect(link).toContain('subject=Problem%20with%20Sticky%20Pigeon%20app&body=');
            expect(link).not.toContain('Sticky Pigeon');
            expect(link).not.toContain('Sticky+Pigeon');
        });

        test('body carries the rebranded browser name from browser_info', () => {
            const link = getDefaultReportAProblemMailtoLink(makeState());
            expect(getBody(link)).toContain('- Browser: Sticky Pigeon Desktop App 5.10.2');
        });
    });

    describe('getSystemInfoMailtoLink', () => {
        test.each([
            {name: 'SiteName undefined', siteName: undefined, expected: 'Problem with Sticky Pigeon app'},
            {name: 'SiteName empty string', siteName: '', expected: 'Problem with Sticky Pigeon app'},
            {name: 'SiteName custom', siteName: 'Acme Chat', expected: 'Problem with Acme Chat app'},
            {name: 'SiteName Mattermost is kept as configured', siteName: 'Mattermost', expected: 'Problem with Mattermost app'},
            {name: 'SiteName with special characters', siteName: 'R&D / Ops?', expected: 'Problem with R&D / Ops? app'},
        ])('$name', ({siteName, expected}) => {
            const link = getSystemInfoMailtoLink(makeState({config: {SiteName: siteName}}), 'support@example.com');
            expect(link.startsWith('mailto:support@example.com?subject=')).toBe(true);
            expect(getSubject(link)).toBe(expected);
        });

        test('special characters in SiteName do not break the query string', () => {
            const link = getSystemInfoMailtoLink(makeState({config: {SiteName: 'R&D'}}), 'support@example.com');
            expect(link).toContain(`subject=${encodeURIComponent('Problem with R&D app')}&body=`);
            expect(link.split('&body=')).toHaveLength(2);
        });

        test('missing support email gives an empty mailto recipient', () => {
            const link = getSystemInfoMailtoLink(makeState(), undefined);
            expect(link.startsWith('mailto:?subject=')).toBe(true);
            expect(getSubject(link)).toBe('Problem with Sticky Pigeon app');
        });

        test('body carries the rebranded browser name', () => {
            const link = getSystemInfoMailtoLink(makeState(), 'support@example.com');
            expect(getBody(link)).toContain('- Browser: Sticky Pigeon Desktop App 5.10.2');
        });
    });

    describe('getReportAProblemLink branches', () => {
        test('email type with no SiteName falls back to Sticky Pigeon', () => {
            const link = getReportAProblemLink(makeState({config: {ReportAProblemType: 'email', ReportAProblemMail: 'help@example.com'}}));
            expect(link.startsWith('mailto:help@example.com?')).toBe(true);
            expect(getSubject(link)).toBe('Problem with Sticky Pigeon app');
        });

        test('email type with SiteName uses SiteName', () => {
            const link = getReportAProblemLink(makeState({config: {ReportAProblemType: 'email', ReportAProblemMail: 'help@example.com', SiteName: 'Acme'}}));
            expect(getSubject(link)).toBe('Problem with Acme app');
        });

        test('default type, licensed: rebranded default mailto', () => {
            const link = getReportAProblemLink(makeState({config: {ReportAProblemType: 'default'}}));
            expect(getSubject(link)).toBe('Problem with Sticky Pigeon app');
        });

        test('default type, unlicensed: unlicensed URL, no mailto', () => {
            const link = getReportAProblemLink(makeState({config: {ReportAProblemType: 'default'}, license: {IsLicensed: 'false'}}));
            expect(link).toBe('https://stickypigeon.example/pl/report_a_problem_unlicensed');
        });

        test('link type with a custom link returns it unchanged', () => {
            const link = getReportAProblemLink(makeState({config: {ReportAProblemType: 'link', ReportAProblemLink: 'https://example.com/r'}}));
            expect(link).toBe('https://example.com/r');
        });

        test('link type with empty link falls through to the rebranded default mailto', () => {
            const link = getReportAProblemLink(makeState({config: {ReportAProblemType: 'link', ReportAProblemLink: ''}}));
            expect(getSubject(link)).toBe('Problem with Sticky Pigeon app');
        });

        test('link type with empty link and entry SKU falls through to the unlicensed URL', () => {
            const link = getReportAProblemLink(makeState({config: {ReportAProblemType: 'link', ReportAProblemLink: ''}, license: {IsLicensed: 'true', SkuShortName: 'entry'}}));
            expect(link).toBe('https://stickypigeon.example/pl/report_a_problem_unlicensed');
        });

        test.each([
            {name: 'hidden', type: 'hidden'},
            {name: 'undefined', type: undefined},
            {name: 'empty string', type: ''},
        ])('type $name returns empty string', ({type}) => {
            expect(getReportAProblemLink(makeState({config: {ReportAProblemType: type}}))).toBe('');
        });
    });
});
