// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {createMemoryHistory} from 'history';
import React from 'react';

import {renderWithContext} from 'tests/react_testing_utils';

import CreateTeam from './create_team';

describe('component/create_team site name fallback', () => {
    function renderCreateTeam(siteName: string | undefined) {
        const history = createMemoryHistory({initialEntries: ['/create_team/display_name']});
        const props = {
            currentChannel: {},
            currentTeam: {},
            customDescriptionText: '',
            match: {url: '/create_team'},
            siteName,
            history,
            location: history.location,
        } as any;

        return renderWithContext(<CreateTeam {...props}/>, {}, {history});
    }

    function getSiteNameHeading(container: HTMLElement) {
        return container.querySelector('#site_name');
    }

    beforeEach(() => {
        document.title = '';
    });

    test('should use Sticky Pigeon in the page title and heading when siteName is undefined', () => {
        const {container} = renderCreateTeam(undefined);

        expect(document.title).toBe('Create a team - Sticky Pigeon');
        expect(getSiteNameHeading(container)).toHaveTextContent(/^Sticky Pigeon$/);
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should use Sticky Pigeon in the page title when siteName is an empty string', () => {
        const {container} = renderCreateTeam('');

        expect(document.title).toBe('Create a team - Sticky Pigeon');
        expect(document.title).not.toContain('Mattermost');
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should show Sticky Pigeon in the site name heading when siteName is an empty string', () => {
        const {container} = renderCreateTeam('');

        // The page title falls back via `||`, the heading must match it.
        expect(getSiteNameHeading(container)).toHaveTextContent(/^Sticky Pigeon$/);
    });

    test('should keep a whitespace-only siteName as-is in the page title, with no fallback', () => {
        const {container} = renderCreateTeam('   ');

        // jsdom strips and collapses document.title whitespace, so the name disappears entirely.
        expect(document.title).toBe('Create a team -');
        expect(document.title).not.toContain('Mattermost');
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should show a long custom site name in full', () => {
        const longName = 'Acme Corporation Internal Engineering Collaboration Hub '.repeat(4).trim();
        const {container} = renderCreateTeam(longName);

        expect(document.title).toBe(`Create a team - ${longName}`);
        expect(getSiteNameHeading(container)!.textContent).toBe(longName);
    });

    test('should render HTML-like characters in the site name as text, not markup', () => {
        const {container} = renderCreateTeam('<b>Acme</b>');

        expect(document.title).toBe('Create a team - <b>Acme</b>');
        expect(getSiteNameHeading(container)!.textContent).toBe('<b>Acme</b>');
        expect(getSiteNameHeading(container)!.querySelector('b')).toBeNull();
    });

    test('should show an explicitly configured Mattermost site name as-is', () => {
        const {container} = renderCreateTeam('Mattermost');

        expect(document.title).toBe('Create a team - Mattermost');
        expect(getSiteNameHeading(container)).toHaveTextContent(/^Mattermost$/);
    });
});
