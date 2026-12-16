// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {LicenseSkus} from 'utils/constants';
import {TestHelper} from 'utils/test_helper';

import Header from './header';

jest.mock('images/logo.png', () => 'logo.png');
jest.mock('images/logoWhite.png', () => 'logoWhite.png');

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

    test.each([
        ['unlicensed', {IsLicensed: 'false'}],
        ['Entry SKU', {IsLicensed: 'true', SkuShortName: LicenseSkus.Entry}],
        ['professional', {IsLicensed: 'true', SkuShortName: 'professional'}],
    ])('renders no EDITION text when %s', (_label, license) => {
        renderWithContext(<Header/>, makeState('Sticky Pigeon', license));

        expect(screen.queryByText(/EDITION/i)).not.toBeInTheDocument();
    });

    test('renders both logo images and exposes only one to assistive tech', () => {
        const {container} = renderWithContext(<Header/>, makeState('Sticky Pigeon'));

        const images = container.querySelectorAll('img');
        expect(images).toHaveLength(2);
        expect(container.querySelector('img.header-logo-dark')).toHaveAttribute('alt', 'Sticky Pigeon');
        expect(container.querySelector('img.header-logo-light')).toHaveAttribute('alt', '');
        expect(container.querySelector('img.header-logo-light')).toHaveAttribute('aria-hidden', 'true');
        expect(screen.getAllByRole('img')).toHaveLength(1);
    });
});
