// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.8.10: the console must not route to unlicensed upsell (discovery) pages.

import {createMemoryHistory} from 'history';
import React from 'react';
import {Route} from 'react-router-dom';
import type {RouteComponentProps} from 'react-router-dom';

import AdminConsole from 'components/admin_console/admin_console';
import type {Props} from 'components/admin_console/admin_console';
import type {AdminDefinitionSubSection} from 'components/admin_console/types';

import {renderWithContext, screen} from 'tests/react_testing_utils';

jest.mock('components/admin_console/admin_sidebar', () => () => null);
jest.mock('components/admin_console/search_keyword_marking', () => ({children}: {children: React.ReactNode}) => <>{children}</>);
jest.mock('components/announcement_bar', () => () => null);
jest.mock('components/backstage/components/backstage_navbar', () => () => null);
jest.mock('components/common/hooks/useAdminConfigSync', () => () => undefined);
jest.mock('components/discard_changes_modal', () => () => null);
jest.mock('components/global_classification_banner', () => () => null);
jest.mock('components/modal_controller', () => () => null);
jest.mock('components/system_notice', () => () => null);
jest.mock('components/admin_console/schema_admin_settings', () => ({schema}: {schema: {id: string}}) => (
    <div data-testid='schema'>{schema.id}</div>
));

const roleNames = ['channel_user', 'team_user', 'system_user', 'channel_admin', 'team_admin', 'system_admin', 'system_user_manager', 'system_custom_group_admin', 'system_read_only_admin', 'system_manager', 'system_shared_channel_manager'];
const roles = Object.fromEntries(roleNames.map((name) => [name, {name}]));

const item = (url: string, id: string, extra: Partial<AdminDefinitionSubSection> = {}): AdminDefinitionSubSection => ({
    url,
    title: {id, defaultMessage: id},
    schema: {id, component: () => null},
    ...extra,
} as AdminDefinitionSubSection);

const indicator = (blocked: boolean) => ({value: () => <span/>, shouldDisplay: () => blocked});

function renderConsole(roleItems: AdminDefinitionSubSection[], path: string) {
    const adminDefinition = {
        section: {
            url: 'section',
            title: {id: 'section', defaultMessage: 'section'},
            isHidden: false,
            subsections: {
                normal: item('normal/page', 'NormalPage'),
                ...Object.fromEntries(roleItems.map((i, n) => [`roles${n}`, i])),
            },
        },
    };
    const history = createMemoryHistory({initialEntries: [path]});
    const actions = {
        getConfig: jest.fn(),
        getEnvironmentConfig: jest.fn(),
        loadRolesIfNeeded: jest.fn(),
        selectLhsItem: jest.fn(),
        selectTeam: jest.fn(),
        setAdminConsoleUsersManagementTableProperties: jest.fn(),
        setNavigationBlocked: jest.fn(),
        cancelNavigation: jest.fn(),
        confirmNavigation: jest.fn(),
        editRole: jest.fn(),
        patchConfig: jest.fn(),
    };
    const props = {
        adminDefinition,
        config: {a: 1},
        environmentConfig: {},
        license: {},
        roles,
        actions,
        buildEnterpriseReady: false,
        consoleAccess: {read: {}, write: {}},
        cloud: {},
        currentUserHasAnAdminRole: true,
        unauthorizedRoute: '/unauthorized',
        showNavigationPrompt: false,
        isCurrentUserSystemAdmin: true,
        team: undefined,
    } as unknown as Props;

    renderWithContext(
        <Route
            path='/admin_console'
            render={(routeProps: RouteComponentProps) => (
                <AdminConsole
                    {...props}
                    {...routeProps}
                />
            )}
        />,
        {}, {history},
    );
    return history;
}

describe('AdminConsole routes', () => {
    const discovery = () => item('roles/page', 'RolesDiscovery', {restrictedIndicator: indicator(true)});
    const real = () => item('roles/page', 'RolesReal', {restrictedIndicator: indicator(false)});

    test('unlicensed: discovery URL is not routed and redirects to the default', () => {
        const history = renderConsole([discovery()], '/admin_console/roles/page');

        expect(screen.queryByText('RolesDiscovery')).not.toBeInTheDocument();
        expect(screen.getByText('NormalPage')).toBeInTheDocument();
        expect(history.location.pathname).toBe('/admin_console/normal/page');
    });

    test('licensed: the real roles page routes', () => {
        const history = renderConsole([real()], '/admin_console/roles/page');

        expect(screen.getByText('RolesReal')).toBeInTheDocument();
        expect(history.location.pathname).toBe('/admin_console/roles/page');
    });

    test('a skipped item is never picked as the default redirect', () => {
        const history = renderConsole([discovery()], '/admin_console/nowhere');

        expect(history.location.pathname).toBe('/admin_console/normal/page');
    });

    test('an item without a restrictedIndicator routes', () => {
        renderConsole([discovery()], '/admin_console/normal/page');

        expect(screen.getByText('NormalPage')).toBeInTheDocument();
    });
});
