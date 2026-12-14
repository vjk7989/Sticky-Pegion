// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {createMemoryHistory} from 'history';
import React from 'react';

import type {ClientConfig} from '@mattermost/types/config';
import type {DeepPartial} from '@mattermost/types/utilities';

import {WithTestMenuContext} from 'components/menu/menu_context_test';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import type {GlobalState} from 'types/store';

import AdminNavbarDropdown from './admin_navbar_dropdown';

jest.mock('actions/views/modals', () => ({
    openModal: jest.fn(() => ({type: 'MOCK_OPEN_MODAL'})),
}));

jest.mock('actions/global_actions', () => ({
    emitUserLoggedOutEvent: jest.fn(),
}));

jest.mock('actions/admin_actions', () => ({
    deferNavigation: jest.fn((callback) => ({type: 'MOCK_DEFER_NAVIGATION', callback})),
}));

describe('components/admin_console/admin_navbar_dropdown site name fallback', () => {
    const team1 = TestHelper.getTeamMock({
        id: 'team-1',
        name: 'team-one',
        display_name: 'Team One',
    });

    function renderDropdown(config: Partial<ClientConfig>) {
        const initialState: DeepPartial<GlobalState> = {
            entities: {
                general: {
                    config,
                    license: {
                        IsLicensed: 'true',
                        Cloud: 'false',
                    },
                },
                teams: {
                    teams: {[team1.id]: team1},
                    myMembers: {[team1.id]: {roles: 'team_user'}},
                },
                users: {
                    currentUserId: 'current-user-id',
                    profiles: {
                        'current-user-id': TestHelper.getUserMock({id: 'current-user-id'}),
                    },
                },
            },
            views: {
                admin: {
                    navigationBlock: {
                        blocked: false,
                    },
                },
            },
        };

        return renderWithContext(
            <WithTestMenuContext>
                <AdminNavbarDropdown/>
            </WithTestMenuContext>,
            initialState,
            {history: createMemoryHistory({initialEntries: ['/admin_console']})},
        );
    }

    test('should label the About item with Sticky Pigeon when SiteName is missing', () => {
        const {container} = renderDropdown({});

        expect(screen.getByRole('menuitem', {name: 'About Sticky Pigeon'})).toBeInTheDocument();
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should label the About item with Sticky Pigeon when SiteName is an empty string', () => {
        const {container} = renderDropdown({SiteName: ''});

        expect(screen.getByRole('menuitem', {name: 'About Sticky Pigeon'})).toBeInTheDocument();
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should render a whitespace-only SiteName as-is, with no fallback', () => {
        const {container} = renderDropdown({SiteName: '   '});

        // `||` treats '   ' as truthy, so the item reads "About" followed by blanks.
        expect(container.textContent).toContain('About    ');
        expect(container.textContent).not.toContain('Sticky Pigeon');
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should show a long custom site name in full', () => {
        const longName = 'Acme Corporation Internal Engineering Collaboration Hub '.repeat(4).trim();
        renderDropdown({SiteName: longName});

        expect(screen.getByRole('menuitem', {name: `About ${longName}`})).toBeInTheDocument();
    });

    test('should render HTML-like characters in the site name as text, not markup', () => {
        const {container} = renderDropdown({SiteName: '<b>Acme</b>'});

        expect(screen.getByRole('menuitem', {name: 'About <b>Acme</b>'})).toBeInTheDocument();
        expect(container.querySelector('b')).toBeNull();
    });

    test('should show an explicitly configured Mattermost site name as-is', () => {
        renderDropdown({SiteName: 'Mattermost'});

        expect(screen.getByRole('menuitem', {name: 'About Mattermost'})).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', {name: 'About Sticky Pigeon'})).not.toBeInTheDocument();
    });
});
