// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {LicenseSkus} from 'utils/constants';
import {TestHelper} from 'utils/test_helper';

import Header from './header';

jest.mock('images/logo.png', () => 'logo.png');

describe('components/header_footer_route/Header', () => {
    const makeState = (siteName?: string, license: Record<string, string> = {IsLicensed: 'true', SkuShortName: 'professional'}) => ({
        entities: {
            general: {
                config: siteName === undefined ? {} : {SiteName: siteName},
                license: TestHelper.getLicenseMock(license),
            },
        },
    });

    test('falls back to the Sticky Pigeon aria-label when SiteName is unset', () => {
        renderWithContext(<Header/>, makeState(undefined, {IsLicensed: 'false'}));

        expect(screen.getByLabelText('Sticky Pigeon')).toBeInTheDocument();
        expect(screen.getByAltText('Sticky Pigeon')).toBeInTheDocument();
    });

    test('shows the logo when SiteName is Sticky Pigeon', () => {
        renderWithContext(<Header/>, makeState('Sticky Pigeon'));

        expect(screen.getByAltText('Sticky Pigeon')).toBeInTheDocument();
    });

    test('shows the logo when SiteName is the legacy default Mattermost', () => {
        renderWithContext(<Header/>, makeState('Mattermost'));

        expect(screen.getByAltText('Sticky Pigeon')).toBeInTheDocument();
        expect(screen.queryByText('Mattermost')).not.toBeInTheDocument();
    });

    test('shows custom SiteName as text without the logo', () => {
        renderWithContext(<Header/>, makeState('Acme'));

        expect(screen.getByText('Acme')).toBeInTheDocument();
        expect(screen.queryByAltText('Sticky Pigeon')).not.toBeInTheDocument();
    });

    test('shows the team edition banner with a single logo when unlicensed', () => {
        renderWithContext(<Header/>, makeState('Sticky Pigeon', {IsLicensed: 'false'}));

        expect(screen.getByText('TEAM EDITION')).toBeInTheDocument();
        expect(screen.getAllByAltText('Sticky Pigeon')).toHaveLength(1);
    });

    test('shows the entry edition banner for the Entry SKU', () => {
        renderWithContext(<Header/>, makeState('Sticky Pigeon', {IsLicensed: 'true', SkuShortName: LicenseSkus.Entry}));

        expect(screen.getByText('ENTRY EDITION')).toBeInTheDocument();
        expect(screen.getAllByAltText('Sticky Pigeon')).toHaveLength(1);
    });
});
