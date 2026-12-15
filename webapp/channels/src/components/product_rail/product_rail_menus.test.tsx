// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {createMemoryHistory} from 'history';
import React from 'react';

import {CollapsedThreads} from '@mattermost/types/config';
import type {DeepPartial} from '@mattermost/types/utilities';

import {Permissions} from 'mattermost-redux/constants';

import LeftControls from 'components/global_header/left_controls/left_controls';
import RightControls from 'components/global_header/right_controls/right_controls';

import {renderWithContext, screen, userEvent} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import type {GlobalState} from 'types/store';
import type {ProductComponent} from 'types/store/plugins';

import ProductRail from './product_rail';

jest.mock('mattermost-redux/actions/threads', () => ({
    ...jest.requireActual('mattermost-redux/actions/threads'),
    getThreadCounts: () => ({type: 'MOCK_GET_THREAD_COUNTS'}),
}));
jest.mock('components/global_header/left_controls/product_branding', () => ({
    __esModule: true,
    ProductHeading: () => null,
    default: () => null,
}));
jest.mock('components/global_header/right_controls/at_mentions_button/at_mentions_button', () => () => null);
jest.mock('components/global_header/right_controls/saved_posts_button/saved_posts_button', () => () => null);
jest.mock('components/global_header/right_controls/settings_button', () => () => null);
jest.mock('components/global_header/right_controls/plan_upgrade_button', () => () => null);
jest.mock('components/tours/onboarding_tour', () => ({
    CustomizeYourExperienceTour: () => null,
    useShowOnboardingTutorialStep: () => false,
}));

const team = TestHelper.getTeamMock({id: 'team_id', name: 'team-one'});
const user = TestHelper.getUserMock({id: 'user_id', roles: 'system_admin system_user'});
const townSquare = TestHelper.getChannelMock({id: 'town', name: 'town-square', display_name: 'Town Square', team_id: team.id});
const playbooks: ProductComponent = {...TestHelper.makeProduct('Playbooks'), pluginId: 'playbooks', baseURL: '/playbooks', switcherLinkURL: '/playbooks'};

function getState(railFlag: 'true' | 'false', urgentMentions = 0): DeepPartial<GlobalState> {
    return {
        entities: {
            general: {config: {FeatureFlagProductRail: railFlag, CollapsedThreads: CollapsedThreads.DISABLED}},
            teams: {
                currentTeamId: team.id,
                teams: {[team.id]: team},
                myMembers: {[team.id]: TestHelper.getTeamMembershipMock({team_id: team.id, user_id: user.id})},
            },
            users: {currentUserId: user.id, profiles: {[user.id]: user}},
            roles: {
                roles: {
                    system_admin: TestHelper.getRoleMock({id: 'system_admin', name: 'system_admin', permissions: [Permissions.SYSCONSOLE_READ_ABOUT_EDITION_AND_LICENSE]}),
                    system_user: TestHelper.getRoleMock({id: 'system_user', name: 'system_user', permissions: []}),
                },
            },
            channels: {
                currentChannelId: townSquare.id,
                channels: {[townSquare.id]: townSquare},
                channelsInTeam: {[team.id]: new Set([townSquare.id])},
                myMembers: {
                    [townSquare.id]: TestHelper.getChannelMembershipMock({
                        channel_id: townSquare.id,
                        user_id: user.id,
                        mention_count: urgentMentions,
                        mention_count_root: urgentMentions,
                        urgent_mention_count: urgentMentions,
                    }),
                },
                messageCounts: {[townSquare.id]: {total: 5, root: 5}},
            },
            threads: {countsIncludingDirect: {}, counts: {}},
        },
        plugins: {components: {Product: [playbooks]} as unknown as GlobalState['plugins']['components']},
        views: {productRail: {section: 'channels', lastPathByTeam: {}, lastPathsLoaded: false}},
    };
}

function renderApp(pathname: string, state: DeepPartial<GlobalState>) {
    return renderWithContext(
        <>
            <LeftControls productId={null}/>
            <RightControls productId={null}/>
            <ProductRail/>
        </>,
        state,
        {history: createMemoryHistory({initialEntries: [pathname]})},
    );
}

const switcherButtons = () => screen.queryAllByRole('button', {name: 'Open product menu'});
const userMenuButtons = () => screen.queryAllByRole('button', {name: 'User\'s account menu'});

describe('ProductRail menus', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    test('should hold the product switcher and the user menu in the rail, not in the header, while the rail shows', () => {
        const {container} = renderApp('/team-one/channels/town-square', getState('true'));

        expect(switcherButtons()).toHaveLength(1);
        expect(userMenuButtons()).toHaveLength(1);
        expect(container.querySelector('.ProductRail #switchProductMenuButton')).toBeInTheDocument();
        expect(container.querySelector('.ProductRail #userAccountMenuButton')).toBeInTheDocument();
        expect(container.querySelector('.globalHeader-leftControls #switchProductMenuButton')).not.toBeInTheDocument();
        expect(container.querySelector('.globalHeader-rightControls #userAccountMenuButton')).not.toBeInTheDocument();
    });

    test('should keep both menus in the header, exactly once, when the rail flag is off', () => {
        const {container} = renderApp('/team-one/channels/town-square', getState('false'));

        expect(switcherButtons()).toHaveLength(1);
        expect(userMenuButtons()).toHaveLength(1);
        expect(container.querySelector('.globalHeader-leftControls #switchProductMenuButton')).toBeInTheDocument();
        expect(container.querySelector('.globalHeader-rightControls #userAccountMenuButton')).toBeInTheDocument();
    });

    test('should keep both menus in the header on backstage pages, where the rail is hidden', () => {
        const {container} = renderApp('/team-one/integrations', getState('true'));

        expect(switcherButtons()).toHaveLength(1);
        expect(userMenuButtons()).toHaveLength(1);
        expect(container.querySelector('.globalHeader-leftControls #switchProductMenuButton')).toBeInTheDocument();
        expect(container.querySelector('.ProductRail')).not.toBeInTheDocument();
    });

    test('should open System Console from the rail menu for an admin', async () => {
        renderApp('/team-one/channels/town-square', getState('true'));

        await userEvent.click(screen.getByRole('button', {name: 'Open product menu'}));

        expect(await screen.findByRole('menuitem', {name: 'System Console'})).toBeInTheDocument();
    });

    test('should open the user menu from the rail', async () => {
        renderApp('/team-one/channels/town-square', getState('true'));

        await userEvent.click(screen.getByRole('button', {name: 'User\'s account menu'}));

        expect(await screen.findByRole('menuitem', {name: /Log out/})).toBeInTheDocument();
    });

    test('should name urgent mentions on an item, and plain ones without "urgent"', () => {
        renderApp('/playbooks', getState('true', 2));
        expect(screen.getByRole('link', {name: 'Channels, 2 urgent mentions'})).toBeInTheDocument();
    });

    test('should not say urgent for ordinary mentions', () => {
        const state = getState('true', 2);
        state.entities!.channels!.myMembers![townSquare.id] = {...state.entities!.channels!.myMembers![townSquare.id]!, urgent_mention_count: 0};
        renderApp('/playbooks', state);

        expect(screen.getByRole('link', {name: 'Channels, 2 mentions'})).toBeInTheDocument();
    });
});
