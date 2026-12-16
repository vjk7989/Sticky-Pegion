// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import {SystemUsersExport} from './index';

describe('SystemUsersExport', () => {
    test('renders nothing when the server is unlicensed', () => {
        const state = {entities: {general: {license: TestHelper.getLicenseMock({IsLicensed: 'false'})}}};
        const {container} = renderWithContext(
            <SystemUsersExport
                currentUserId='user1'
                usersLenght={3}
            />,
            state,
        );

        expect(screen.queryByText('Export')).not.toBeInTheDocument();
        expect(container.querySelector('button')).not.toBeInTheDocument();
        expect(container.querySelector('.icon-key-variant')).not.toBeInTheDocument();
    });

    test('renders the Export button on a Professional license', () => {
        const state = {entities: {general: {license: TestHelper.getLicenseMock({IsLicensed: 'true', SkuShortName: 'professional'})}}};
        renderWithContext(
            <SystemUsersExport
                currentUserId='user1'
                usersLenght={3}
            />,
            state,
        );

        expect(screen.getByText('Export')).toBeInTheDocument();
    });
});
