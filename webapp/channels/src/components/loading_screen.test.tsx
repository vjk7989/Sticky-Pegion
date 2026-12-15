// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import LoadingScreen from './loading_screen';

describe('components/LoadingScreen', () => {
    test('renders the pigeon at size 48 with the message', () => {
        const {container} = renderWithContext(<LoadingScreen message='Please wait'/>);

        expect(screen.getByTestId('loading-screen')).toBeInTheDocument();
        expect(screen.getByTestId('loadingSpinner')).toBeInTheDocument();
        expect(screen.getByText('Please wait')).toBeVisible();
        expect(screen.getAllByRole('status')).toHaveLength(1);
        expect(container.querySelector('svg')).toHaveAttribute('width', '48');
    });
});
