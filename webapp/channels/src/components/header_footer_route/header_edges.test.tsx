// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {LicenseSkus} from 'utils/constants';
import {TestHelper} from 'utils/test_helper';

import Header from './header';

jest.mock('images/logo.png', () => 'logo.png');

const LICENSED = {IsLicensed: 'true', SkuShortName: 'professional'};
const UNLICENSED = {IsLicensed: 'false'};
const ENTRY = {IsLicensed: 'true', SkuShortName: LicenseSkus.Entry};

const makeState = (siteName: string | undefined, license: Record<string, string>) => ({
    entities: {
        general: {
            config: siteName === undefined ? {} : {SiteName: siteName},
            license: TestHelper.getLicenseMock(license),
        },
    },
});

const logoLinks = () => screen.queryAllByTestId('header-logo-link');

describe('components/header_footer_route/Header edge cases', () => {
    describe('SiteName unset on a licensed server (AC2: logo shown when SiteName is unset)', () => {
        test.each([
            ['undefined', undefined],
            ['empty string', ''],
        ])('SiteName %s shows the logo with the Sticky Pigeon aria-label', (_label, siteName) => {
            renderWithContext(<Header/>, makeState(siteName, LICENSED));

            expect(screen.getByAltText('Sticky Pigeon')).toBeInTheDocument();
            expect(screen.getByLabelText('Sticky Pigeon')).toBeInTheDocument();
        });
    });

    test('empty SiteName on an unlicensed server falls back to the Sticky Pigeon aria-label', () => {
        renderWithContext(<Header/>, makeState('', UNLICENSED));

        expect(logoLinks()).toHaveLength(1);
        expect(logoLinks()[0]).toHaveAttribute('aria-label', 'Sticky Pigeon');
        expect(screen.getByText('TEAM EDITION')).toBeInTheDocument();
    });

    test('SiteName Sticky Pigeon on a licensed server shows the logo, not text, and no badge', () => {
        renderWithContext(<Header/>, makeState('Sticky Pigeon', LICENSED));

        expect(logoLinks()).toHaveLength(1);
        expect(logoLinks()[0]).toHaveAttribute('aria-label', 'Sticky Pigeon');
        expect(logoLinks()[0]).toHaveAttribute('href', '/');
        expect(screen.getByAltText('Sticky Pigeon')).toBeInTheDocument();
        expect(screen.queryByText('Sticky Pigeon')).not.toBeInTheDocument();
        expect(screen.queryByText('TEAM EDITION')).not.toBeInTheDocument();
        expect(screen.queryByText('ENTRY EDITION')).not.toBeInTheDocument();
    });

    test('legacy SiteName Mattermost on an unlicensed server shows one logo, the badge and no Mattermost text', () => {
        renderWithContext(<Header/>, makeState('Mattermost', UNLICENSED));

        expect(screen.getAllByAltText('Sticky Pigeon')).toHaveLength(1);
        expect(screen.getByText('TEAM EDITION')).toBeInTheDocument();
        expect(screen.queryByText('Mattermost')).not.toBeInTheDocument();
    });

    test('legacy SiteName Mattermost is not announced as Mattermost to screen readers', () => {
        renderWithContext(<Header/>, makeState('Mattermost', LICENSED));

        expect(logoLinks()).toHaveLength(1);
        expect(logoLinks()[0]).not.toHaveAttribute('aria-label', 'Mattermost');
    });

    test('custom SiteName on a licensed server shows text only', () => {
        renderWithContext(<Header/>, makeState('Acme', LICENSED));

        expect(logoLinks()).toHaveLength(1);
        expect(logoLinks()[0]).toHaveTextContent(/^Acme$/);
        expect(logoLinks()[0]).toHaveAttribute('aria-label', 'Acme');
        expect(screen.queryByRole('img')).not.toBeInTheDocument();
        expect(screen.getByTestId('hfroute-header')).toHaveClass('has-custom-site-name');
        expect(screen.getByTestId('hfroute-header')).not.toHaveClass('has-free-banner');
    });

    test('custom SiteName on an unlicensed server shows the TEAM EDITION banner and the custom text', () => {
        renderWithContext(<Header/>, makeState('Acme', UNLICENSED));

        const links = logoLinks();
        expect(links).toHaveLength(2);
        expect(links[0]).toHaveTextContent('TEAM EDITION');
        expect(links[0].querySelector('img')).not.toBeNull();
        expect(links[1]).toHaveTextContent(/^Acme$/);
        expect(links[1].querySelector('img')).toBeNull();
        expect(screen.getByTestId('hfroute-header')).toHaveClass('has-free-banner');
        expect(screen.getByTestId('hfroute-header')).toHaveClass('has-custom-site-name');
    });

    test('custom SiteName on the Entry SKU shows the ENTRY EDITION banner and the custom text', () => {
        renderWithContext(<Header/>, makeState('Acme', ENTRY));

        expect(screen.getByText('ENTRY EDITION')).toBeInTheDocument();
        expect(screen.queryByText('TEAM EDITION')).not.toBeInTheDocument();
        expect(screen.getByText('Acme')).toBeInTheDocument();
        expect(screen.getAllByAltText('Sticky Pigeon')).toHaveLength(1);
    });

    test('unset SiteName on the Entry SKU shows only the ENTRY EDITION banner logo', () => {
        renderWithContext(<Header/>, makeState(undefined, ENTRY));

        expect(logoLinks()).toHaveLength(1);
        expect(logoLinks()[0]).toHaveAttribute('aria-label', 'Sticky Pigeon');
        expect(screen.getByText('ENTRY EDITION')).toBeInTheDocument();
        expect(screen.getAllByAltText('Sticky Pigeon')).toHaveLength(1);
    });

    test('a different casing of the product name is treated as a custom SiteName', () => {
        renderWithContext(<Header/>, makeState('sticky pigeon', LICENSED));

        expect(screen.getByText('sticky pigeon')).toBeInTheDocument();
        expect(screen.queryByRole('img')).not.toBeInTheDocument();
    });
});
