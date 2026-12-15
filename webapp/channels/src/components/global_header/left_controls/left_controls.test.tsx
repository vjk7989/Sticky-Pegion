// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {createMemoryHistory} from 'history';
import React from 'react';

import type {DeepPartial} from '@mattermost/types/utilities';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import type {GlobalState} from 'types/store';

import LeftControls from './left_controls';

jest.mock('./product_branding', () => ({
    ProductHeading: () => <div data-testid='product-heading'/>,
}));
jest.mock('./switch_product_menu', () => () => <div data-testid='product-switcher'/>);
jest.mock('./history_buttons', () => () => null);

describe('LeftControls', () => {
    const team = TestHelper.getTeamMock({id: 'team_id', name: 'team-one'});
    const user = TestHelper.getUserMock({id: 'user_id'});

    const getState = (railFlag: 'true' | 'false'): DeepPartial<GlobalState> => ({
        entities: {
            general: {config: {FeatureFlagProductRail: railFlag}},
            teams: {
                currentTeamId: team.id,
                teams: {[team.id]: team},
                myMembers: {[team.id]: TestHelper.getTeamMembershipMock({team_id: team.id, user_id: user.id})},
            },
            users: {currentUserId: user.id, profiles: {[user.id]: user}},
        },
    });

    const renderAt = (pathname: string, railFlag: 'true' | 'false') => renderWithContext(
        <LeftControls productId={null}/>,
        getState(railFlag),
        {history: createMemoryHistory({initialEntries: [pathname]})},
    );

    test('should keep the branding and leave the product switcher to the rail while it shows', () => {
        renderAt('/team-one/channels/town-square', 'true');

        expect(screen.getByTestId('product-heading')).toBeInTheDocument();
        expect(screen.queryByTestId('product-switcher')).not.toBeInTheDocument();
    });

    test('should show the product switcher when the rail flag is off', () => {
        renderAt('/team-one/channels/town-square', 'false');

        expect(screen.getByTestId('product-heading')).toBeInTheDocument();
        expect(screen.getByTestId('product-switcher')).toBeInTheDocument();
    });

    test('should show the product switcher on backstage pages, where the rail is hidden', () => {
        renderAt('/team-one/integrations', 'true');

        expect(screen.getByTestId('product-switcher')).toBeInTheDocument();
    });
});
