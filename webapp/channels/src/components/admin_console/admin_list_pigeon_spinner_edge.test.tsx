// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {waitFor} from '@testing-library/react';
import React from 'react';

import {GroupSource} from '@mattermost/types/groups';
import type {GroupTeam} from '@mattermost/types/groups';

import GroupTeamsAndChannels from 'components/admin_console/group_settings/group_details/group_teams_and_channels';
import GroupUsers from 'components/admin_console/group_settings/group_details/group_users';
import GroupsList from 'components/admin_console/group_settings/groups_list/groups_list';
import TeamListAbstractList from 'components/admin_console/system_user_detail/team_list/abstract_list';
import TeamChannelAbstractList from 'components/admin_console/team_channel_settings/abstract_list';

import {renderWithContext} from 'tests/react_testing_utils';

// A promise that never settles keeps a component in its loading state without act() warnings.
const pending = () => new Promise<never>(() => {});

function expectPigeonIn(container: HTMLElement, wrapperSelector: string) {
    const wrappers = container.querySelectorAll(wrapperSelector);
    expect(wrappers).toHaveLength(1);
    const wrapper = wrappers[0] as HTMLElement;

    const spinners = wrapper.querySelectorAll('[data-testid="loadingSpinner"]');
    expect(spinners).toHaveLength(1);

    const pigeon = spinners[0].querySelector('.PigeonLoader');
    expect(pigeon).not.toBeNull();
    expect(pigeon).toHaveAttribute('role', 'status');
    expect(pigeon).toHaveAttribute('aria-label', 'Loading Icon');

    // size='32' reaches the pigeon, not the default 48 and not the Compass ring.
    const svg = pigeon!.querySelector('svg.sp-pigeon');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('width', '32');
    expect(svg).toHaveAttribute('height', '32');

    expect(container.querySelector('.fa-spinner')).toBeNull();
    expect(container.querySelector('.fa-pulse')).toBeNull();
}

function expectNoSpinner(container: HTMLElement) {
    expect(container.querySelector('[data-testid="loadingSpinner"]')).toBeNull();
    expect(container.querySelector('.PigeonLoader')).toBeNull();
    expect(container.querySelector('.fa-spinner')).toBeNull();
}

describe('admin console lists: pigeon spinner while loading', () => {
    describe('GroupUsers (spinner always mounted, shown by .active)', () => {
        const baseProps = {
            groupID: 'xxxxxxxxxxxxxxxxxxxxxxxxxx',
            members: [],
            total: 0,
            source: GroupSource.Ldap,
        };

        test('loading: pigeon inside an active .group-users-loading', () => {
            const {container} = renderWithContext(
                <GroupUsers
                    {...baseProps}
                    getMembers={jest.fn(pending)}
                />,
            );
            expectPigeonIn(container, '.group-users-loading');
            expect(container.querySelector('.group-users-loading')).toHaveClass('active');
        });

        test('loaded: wrapper is no longer active, still no fa-spinner', async () => {
            const {container} = renderWithContext(
                <GroupUsers
                    {...baseProps}
                    getMembers={jest.fn().mockResolvedValue({data: true})}
                />,
            );
            await waitFor(() => {
                expect(container.querySelector('.group-users-loading')).not.toHaveClass('active');
            });
            expect(container.querySelector('.fa-spinner')).toBeNull();
        });
    });

    describe('GroupTeamsAndChannels (loading prop)', () => {
        const baseProps = {
            id: 'xxxxxxxxxxxxxxxxxxxxxxxxxx',
            onChangeRoles: jest.fn(),
            onRemoveItem: jest.fn(),
        };

        test('loading with no teams or channels: pigeon inside .group-teams-and-channels-loading', () => {
            const {container} = renderWithContext(
                <GroupTeamsAndChannels
                    {...baseProps}
                    loading={true}
                />,
            );
            expectPigeonIn(container, '.group-teams-and-channels-loading');
            expect(container.querySelector('.group-teams-and-channels > .group-teams-and-channels-loading')).not.toBeNull();
        });

        test('loading with data still shows only the spinner', () => {
            const {container, queryByText} = renderWithContext(
                <GroupTeamsAndChannels
                    {...baseProps}
                    teams={[{team_id: '11111111111111111111111111', team_type: 'O', team_display_name: 'Team 1'} as GroupTeam]}
                    loading={true}
                />,
            );
            expectPigeonIn(container, '.group-teams-and-channels-loading');
            expect(queryByText('Team 1')).toBeNull();
        });

        test('not loading: no spinner and no loading wrapper', () => {
            const {container} = renderWithContext(
                <GroupTeamsAndChannels
                    {...baseProps}
                    loading={false}
                />,
            );
            expectNoSpinner(container);
            expect(container.querySelector('.group-teams-and-channels-loading')).toBeNull();
        });
    });

    describe('GroupsList (state.loading)', () => {
        const makeActions = (getLdapGroups: jest.Mock) => ({getLdapGroups, link: jest.fn(), unlink: jest.fn()});

        test('loading: pigeon inside .groups-list-loading', () => {
            const {container} = renderWithContext(
                <GroupsList
                    groups={[]}
                    total={0}
                    actions={makeActions(jest.fn(pending))}
                />,
            );
            expectPigeonIn(container, '.groups-list-loading');
        });

        test('loaded: spinner and wrapper are gone', async () => {
            const {container} = renderWithContext(
                <GroupsList
                    groups={[]}
                    total={0}
                    actions={makeActions(jest.fn().mockResolvedValue({data: true}))}
                />,
            );
            await waitFor(() => {
                expect(container.querySelector('.groups-list-loading')).toBeNull();
            });
            expectNoSpinner(container);
        });
    });

    describe('system_user_detail team_list AbstractList', () => {
        const baseProps = {
            userId: 'user1',
            headerLabels: [],
            data: [],
            total: 0,
            renderRow: jest.fn(() => <div/>),
            emptyList: {id: 'admin.team_settings.team_list.no_teams_found', defaultMessage: 'No teams found'},
        };

        test('loading: pigeon inside .AbstractList__loading', () => {
            const {container} = renderWithContext(
                <TeamListAbstractList
                    {...baseProps}
                    actions={{getTeamsData: jest.fn(pending)}}
                />,
            );
            expectPigeonIn(container, '.AbstractList__loading');
        });

        test('loaded: spinner and wrapper are gone', async () => {
            const {container} = renderWithContext(
                <TeamListAbstractList
                    {...baseProps}
                    actions={{getTeamsData: jest.fn().mockResolvedValue({data: []})}}
                />,
            );
            await waitFor(() => {
                expect(container.querySelector('.AbstractList__loading')).toBeNull();
            });
            expectNoSpinner(container);
        });
    });

    describe('team_channel_settings AbstractList', () => {
        const baseProps = {
            data: [],
            total: 0,
            header: <div/>,
            renderRow: jest.fn(() => <div/>),
            emptyListText: {id: 'test.empty', defaultMessage: 'Nothing here'},
        };

        test('loading: pigeon inside .groups-list-loading', () => {
            const {container} = renderWithContext(
                <TeamChannelAbstractList
                    {...baseProps}
                    actions={{getData: jest.fn(pending)}}
                />,
            );
            expectPigeonIn(container, '.groups-list-loading');
        });

        test('loaded: spinner and wrapper are gone, empty text shown', async () => {
            const {container, findByText} = renderWithContext(
                <TeamChannelAbstractList
                    {...baseProps}
                    actions={{getData: jest.fn().mockResolvedValue(undefined)}}
                />,
            );
            expect(await findByText('Nothing here')).toBeInTheDocument();
            expect(container.querySelector('.groups-list-loading')).toBeNull();
            expectNoSpinner(container);
        });
    });
});

describe('static: no Font Awesome 2x pulse spinner left in webapp/channels/src', () => {
    // Joined at runtime so this file does not match itself.
    const needle = ['fa-spinner', 'fa-pulse', 'fa-2x'].join(' ');
    const srcRoot = path.resolve(__dirname, '../..');
    const exts = new Set(['.ts', '.tsx', '.js', '.jsx']);

    function walk(dir: string, out: string[]) {
        for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
            if (entry.name === 'node_modules' || entry.name.startsWith('.')) {
                continue;
            }
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full, out);
            } else if (exts.has(path.extname(entry.name))) {
                out.push(full);
            }
        }
    }

    test('src root resolves to webapp/channels/src', () => {
        expect(path.basename(srcRoot)).toBe('src');
        expect(fs.existsSync(path.join(srcRoot, 'components', 'admin_console'))).toBe(true);
    });

    test('no source file contains the old spinner class string', () => {
        const files: string[] = [];
        walk(srcRoot, files);
        expect(files.length).toBeGreaterThan(100);

        const offenders = files.filter((f) => fs.readFileSync(f, 'utf8').includes(needle)).map((f) => path.relative(srcRoot, f));
        expect(offenders).toEqual([]);
    });
});
