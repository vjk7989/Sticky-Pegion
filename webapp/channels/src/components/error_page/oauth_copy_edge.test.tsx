// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for 3b.7.18: the OAUTH_MISSING_CODE page drops the Google+ line and the forum link, keeps the
// GitLab and Entra ID (O365) guidance unchanged, other error types still render their own messages, an
// unknown type falls back, and no error type links to forum.mattermost. The four removed ids are gone.

import fs from 'fs';
import path from 'path';

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {ErrorPageTypes} from 'utils/constants';

import ErrorMessage from './error_message';
import ErrorPage from './error_page';

const SRC = path.resolve(__dirname, '../..');
const EN = JSON.parse(fs.readFileSync(path.join(SRC, 'i18n', 'en.json'), 'utf8')) as Record<string, {defaultMessage: string; description: string}>;

const REMOVED_IDS = [
    'error.oauth_missing_code.forum',
    'error.oauth_missing_code.forum.link',
    'error.oauth_missing_code.google',
    'error.oauth_missing_code.google.link',
];

function expectNoForumOrGoogle(root: HTMLElement) {
    expect(root.textContent).not.toMatch(/Google/i);
    expect(root.textContent).not.toMatch(/forum/i);
    expect(root.textContent).not.toMatch(/Troubleshooting/i);
    expect(root.querySelector('a[href*="forum"]')).toBeNull();
    expect(root.querySelector('a[href*="mattermost.com"]')).toBeNull();
    expect(root.querySelector('a[href*="sso-google"]')).toBeNull();
}

describe('3b.7.18 AC: OAUTH_MISSING_CODE copy', () => {
    test.each(['GitLab', 'Office365', 'Google', ''])('ErrorMessage with service=%p has no Google+ or forum copy', (service) => {
        const {container} = renderWithContext(
            <ErrorMessage
                type={ErrorPageTypes.OAUTH_MISSING_CODE}
                service={service}
            />,
        );

        // The service name itself is user data; strip it before checking for leftover Google+ copy.
        const text = (container.textContent || '').replace(service, '');
        expect(text).not.toMatch(/Google/i);
        expect(text).not.toMatch(/forum/i);
        expect(container.querySelector('a[href*="forum"]')).toBeNull();
        expect(container.querySelector('a[href*="google"]')).toBeNull();
    });

    test('exactly three paragraphs: provider line, Entra ID line, GitLab line', () => {
        const {container} = renderWithContext(
            <ErrorMessage
                type={ErrorPageTypes.OAUTH_MISSING_CODE}
                service='GitLab'
            />,
        );
        const paragraphs = Array.from(container.querySelectorAll('p')).map((p) => p.textContent);
        expect(paragraphs).toEqual([
            'The service provider GitLab did not provide an authorization code in the redirect URL.',
            'For Entra ID make sure the administrator of your Microsoft organization has enabled the Sticky Pigeon app.',
            'For GitLab please make sure you followed the setup instructions.',
        ]);
    });

    test('Entra ID and GitLab links point to their SSO docs and are the only links', () => {
        const {container} = renderWithContext(<ErrorMessage type={ErrorPageTypes.OAUTH_MISSING_CODE}/>);
        const links = Array.from(container.querySelectorAll('a'));
        expect(links.map((a) => a.textContent)).toEqual(['Entra ID', 'GitLab']);
        expect(links[0].getAttribute('href')).toMatch(/\/docs\/deployment\/sso-office\.html/);
        expect(links[1].getAttribute('href')).toMatch(/\/docs\/deployment\/sso-gitlab\.html/);
    });

    test('full ErrorPage for OAUTH_MISSING_CODE: no Google+, no forum link, both providers present', () => {
        const {container} = renderWithContext(
            <ErrorPage location={{search: `?type=${ErrorPageTypes.OAUTH_MISSING_CODE}&service=GitLab`}}/>,
        );
        expect(screen.getByText('Entra ID')).toBeInTheDocument();
        expect(screen.getByText('GitLab')).toBeInTheDocument();
        expectNoForumOrGoogle(container);
    });
});

describe('3b.7.18 AC: the remaining guidance keeps its meaning (en.json)', () => {
    test('office365 and gitlab strings and link texts are present with their descriptions', () => {
        expect(EN['error.oauth_missing_code.office365'].defaultMessage).toBe('For {link} make sure the administrator of your Microsoft organization has enabled the Sticky Pigeon app.');
        expect(EN['error.oauth_missing_code.office365.link'].defaultMessage).toBe('Entra ID');
        expect(EN['error.oauth_missing_code.gitlab'].defaultMessage).toBe('For {link} please make sure you followed the setup instructions.');
        expect(EN['error.oauth_missing_code.gitlab.link'].defaultMessage).toBe('GitLab');
        for (const id of ['error.oauth_missing_code', 'error.oauth_missing_code.title', 'error.oauth_missing_code.office365', 'error.oauth_missing_code.office365.link', 'error.oauth_missing_code.gitlab', 'error.oauth_missing_code.gitlab.link']) {
            expect(EN[id].description.trim().length).toBeGreaterThan(0);
        }
    });

    test.each(REMOVED_IDS)('%s is absent from en.json and from error_page sources', (id) => {
        expect(EN).not.toHaveProperty([id]);
        for (const f of ['error_message.tsx', 'error_page.tsx', 'error_title.tsx', 'error_link.tsx']) {
            expect(fs.readFileSync(path.join(__dirname, f), 'utf8')).not.toContain(`'${id}'`);
        }
    });
});

describe('3b.7.18 edge: other error types still render their own message', () => {
    const cases: Array<[string, string, string]> = [
        ['LOCAL_STORAGE', ErrorPageTypes.LOCAL_STORAGE, 'Enable cookies'],
        ['PERMALINK_NOT_FOUND', ErrorPageTypes.PERMALINK_NOT_FOUND, 'Permalink belongs to a deleted message or to a channel to which you do not have access.'],
        ['POST_NOT_FOUND', ErrorPageTypes.POST_NOT_FOUND, "The post you're requesting is private or does not exist."],
        ['TEAM_NOT_FOUND', ErrorPageTypes.TEAM_NOT_FOUND, "The team you're requesting is private or does not exist. Please contact your Administrator for an invitation."],
        ['OAUTH_ACCESS_DENIED', ErrorPageTypes.OAUTH_ACCESS_DENIED, 'You must authorize Sticky Pigeon to log in with GitLab.'],
        ['MAGIC_LINK_ALREADY_LOGGED_IN', ErrorPageTypes.MAGIC_LINK_ALREADY_LOGGED_IN, 'You are already logged in. Log out and try again.'],
        ['PAGE_NOT_FOUND', ErrorPageTypes.PAGE_NOT_FOUND, 'The page you were trying to reach does not exist'],
    ];

    test.each(cases)('%s', (_label, type, text) => {
        const {container} = renderWithContext(
            <ErrorMessage
                type={type}
                service='GitLab'
            />,
        );
        expect(screen.getByText(text, {exact: false})).toBeInTheDocument();

        // None of them borrows the OAuth missing-code guidance.
        expect(container.textContent).not.toMatch(/Entra ID|authorization code/);
    });

    test('OAUTH_INVALID_PARAM shows the passed message verbatim', () => {
        renderWithContext(
            <ErrorMessage
                type={ErrorPageTypes.OAUTH_INVALID_PARAM}
                message='bad state param'
            />,
        );
        expect(screen.getByText('bad state param')).toBeInTheDocument();
    });

    test('CHANNEL_NOT_FOUND differs for guests', () => {
        const {unmount} = renderWithContext(<ErrorMessage type={ErrorPageTypes.CHANNEL_NOT_FOUND}/>);
        expect(screen.getByText(/Please contact an Administrator to be added to the channel/)).toBeInTheDocument();
        unmount();
        renderWithContext(
            <ErrorMessage
                type={ErrorPageTypes.CHANNEL_NOT_FOUND}
                isGuest={true}
            />,
        );
        expect(screen.queryByText(/Please contact an Administrator to be added to the channel/)).not.toBeInTheDocument();
    });
});

describe('3b.7.18 edge: fallbacks', () => {
    test('unknown type falls back to the not-found message', () => {
        renderWithContext(<ErrorMessage type='definitely_not_a_type'/>);
        expect(screen.getByText('The page you were trying to reach does not exist')).toBeInTheDocument();
    });

    test('missing type with a message shows the message', () => {
        renderWithContext(<ErrorMessage message='custom failure'/>);
        expect(screen.getByText('custom failure')).toBeInTheDocument();
    });

    test('null type and no message shows the generic message', () => {
        renderWithContext(<ErrorMessage type={null}/>);
        expect(screen.getByText('An error has occurred.')).toBeInTheDocument();
    });

    test('ErrorPage with an unknown type renders the not-found message and no forum link', () => {
        const {container} = renderWithContext(<ErrorPage location={{search: '?type=bogus'}}/>);
        expect(screen.getByText('The page you were trying to reach does not exist')).toBeInTheDocument();
        expectNoForumOrGoogle(container);
    });

    test('ErrorPage with an empty query renders the generic message', () => {
        renderWithContext(<ErrorPage location={{search: ''}}/>);
        expect(screen.getByText('An error has occurred.')).toBeInTheDocument();
    });
});

describe('3b.7.18 edge: no forum.mattermost link on any error type', () => {
    const types = Object.values(ErrorPageTypes).filter((t) => t !== ErrorPageTypes.CLOUD_ARCHIVED);

    test.each(types)('ErrorMessage %s', (type) => {
        const {container} = renderWithContext(
            <ErrorMessage
                type={type}
                service='GitLab'
                message='m'
            />,
        );
        expect(container.querySelector('a[href*="forum"]')).toBeNull();
        expect(container.innerHTML).not.toMatch(/forum\.mattermost/i);
    });

    test('no error_page source file mentions forum.mattermost or Google+', () => {
        for (const f of fs.readdirSync(__dirname).filter((n) => (/\.tsx?$/).test(n) && !n.endsWith('.test.tsx'))) {
            const text = fs.readFileSync(path.join(__dirname, f), 'utf8');
            expect(text).not.toMatch(/forum\.mattermost/i);
            expect(text).not.toMatch(/Google\+/);
        }
    });
});
