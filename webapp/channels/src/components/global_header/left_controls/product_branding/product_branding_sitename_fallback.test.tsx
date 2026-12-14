// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {ClientConfig} from '@mattermost/types/config';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import {ProductBranding} from './product_branding';

describe('ProductBranding site name fallback', () => {
    // A licensed, non-Entry server with the product rail on renders the site name in the header.
    function renderWithSiteName(config: Partial<ClientConfig>) {
        const state = {
            entities: {
                general: {
                    license: TestHelper.getLicenseMock({
                        IsLicensed: 'true',
                        SkuShortName: 'professional',
                    }),
                    config: {FeatureFlagProductRail: 'true', ...config},
                },
                teams: {currentTeamId: 'team1'},
            },
        };

        return renderWithContext(<ProductBranding/>, state);
    }

    function getHeading(container: HTMLElement) {
        return container.querySelector('.globalHeader-leftControls-productBranding-licensedEdition-heading');
    }

    test('should fall back to Sticky Pigeon when SiteName is missing from config', () => {
        const {container} = renderWithSiteName({});

        expect(getHeading(container)).toHaveTextContent(/^Sticky Pigeon$/);
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should fall back to Sticky Pigeon when SiteName is an empty string', () => {
        const {container} = renderWithSiteName({SiteName: ''});

        expect(getHeading(container)).toHaveTextContent(/^Sticky Pigeon$/);
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should render a whitespace-only SiteName as-is, with no fallback', () => {
        const {container} = renderWithSiteName({SiteName: '   '});

        // `||` treats '   ' as truthy, so the heading is visually blank.
        expect(getHeading(container)!.textContent).toBe('   ');
        expect(container.textContent).not.toContain('Sticky Pigeon');
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should show a long custom site name in full', () => {
        const longName = 'Acme Corporation Internal Engineering Collaboration Hub '.repeat(4).trim();
        const {container} = renderWithSiteName({SiteName: longName});

        expect(getHeading(container)!.textContent).toBe(longName);
    });

    test('should render HTML-like characters in the site name as text, not markup', () => {
        const {container} = renderWithSiteName({SiteName: '<b>Acme</b>'});

        expect(screen.getByText('<b>Acme</b>')).toBeInTheDocument();
        expect(container.querySelector('b')).toBeNull();
    });

    test('should show an explicitly configured Mattermost site name as-is', () => {
        const {container} = renderWithSiteName({SiteName: 'Mattermost'});

        expect(getHeading(container)).toHaveTextContent(/^Mattermost$/);
        expect(screen.queryByText('Sticky Pigeon')).not.toBeInTheDocument();
    });
});
