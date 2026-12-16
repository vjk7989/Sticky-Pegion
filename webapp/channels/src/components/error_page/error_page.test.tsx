// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {GlobalState} from '@mattermost/types/store';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {ErrorPageTypes} from 'utils/constants';
import {TestHelper} from 'utils/test_helper';

import ErrorPage from './error_page';

const mockUseUserTheme = jest.fn();
jest.mock('components/theme_provider', () => ({
    ...jest.requireActual('components/theme_provider'),
    useUserTheme: () => mockUseUserTheme(),
}));

describe('ErrorPage', () => {
    beforeEach(() => {
        mockUseUserTheme.mockClear();
    });

    it('does not apply the account theme when signed out', () => {
        renderWithContext(
            <ErrorPage
                location={{
                    search: `?type=${ErrorPageTypes.POST_NOT_FOUND}`,
                }}
            />,
            {entities: {users: {currentUserId: ''}}} as unknown as GlobalState,
        );

        expect(mockUseUserTheme).not.toHaveBeenCalled();
        expect(document.body.classList.contains('app__body')).toBe(true);
    });

    it('applies the account theme when signed in', () => {
        renderWithContext(
            <ErrorPage
                location={{
                    search: `?type=${ErrorPageTypes.POST_NOT_FOUND}`,
                }}
            />,
            {entities: {users: {currentUserId: 'user1'}}} as unknown as GlobalState,
        );

        expect(mockUseUserTheme).toHaveBeenCalled();
    });

    it('displays cloud archived page correctly', () => {
        renderWithContext(
            (
                <ErrorPage
                    location={{
                        search: `?type=${ErrorPageTypes.CLOUD_ARCHIVED}`,
                    }}
                />
            ),
            {
                entities: {
                    cloud: {
                        subscription: TestHelper.getSubscriptionMock({
                            product_id: 'prod_a',

                        }),
                        products: {
                            prod_a: TestHelper.getProductMock({
                                id: 'prod_a',
                                name: 'cloud plan',
                            }),
                        },
                    },
                },
            } as unknown as GlobalState,
        );

        screen.getByText('Message Archived');
        screen.getByText('archived because of cloud plan limits', {exact: false});
    });

    it('keeps the app body class so the post not found screen can use the user theme', () => {
        const {unmount} = renderWithContext(
            <ErrorPage
                location={{
                    search: `?type=${ErrorPageTypes.POST_NOT_FOUND}`,
                }}
            />,
        );

        expect(document.body.classList.contains('error')).toBe(true);
        expect(document.body.classList.contains('sticky')).toBe(true);
        expect(document.body.classList.contains('app__body')).toBe(true);

        unmount();

        expect(document.body.classList.contains('error')).toBe(false);
        expect(document.body.classList.contains('sticky')).toBe(false);
        expect(document.body.classList.contains('app__body')).toBe(false);
    });

    it('oauth missing code lists GitLab and Entra ID without Google+ or forum copy', () => {
        renderWithContext(
            <ErrorPage
                location={{
                    search: `?type=${ErrorPageTypes.OAUTH_MISSING_CODE}&service=GitLab`,
                }}
            />,
        );

        expect(screen.getByText('GitLab')).toBeInTheDocument();
        expect(screen.getByText('Entra ID')).toBeInTheDocument();
        expect(screen.queryByText(/Google/)).not.toBeInTheDocument();
        expect(screen.queryByText(/forum/i)).not.toBeInTheDocument();
    });
});
