// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import ProductSwitcherAboutMenuItem from './switch_product_about_menuitem';

describe('ProductSwitcherAboutMenuItem site name fallback', () => {
    test('should fall back to Sticky Pigeon when siteName is undefined', () => {
        const {container} = renderWithContext(<ProductSwitcherAboutMenuItem siteName={undefined}/>);

        expect(screen.getByText('About Sticky Pigeon')).toBeInTheDocument();
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should fall back to Sticky Pigeon when siteName is an empty string', () => {
        const {container} = renderWithContext(<ProductSwitcherAboutMenuItem siteName=''/>);

        expect(screen.getByText('About Sticky Pigeon')).toBeInTheDocument();
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should render a whitespace-only siteName as-is, with no fallback', () => {
        const {container} = renderWithContext(<ProductSwitcherAboutMenuItem siteName='   '/>);

        // `||` treats '   ' as truthy, so the label reads "About" followed by blanks.
        expect(container.textContent).toContain('About    ');
        expect(container.textContent).not.toContain('Sticky Pigeon');
        expect(container.textContent).not.toContain('Mattermost');
    });

    test('should show a long custom site name in full', () => {
        const longName = 'Acme Corporation Internal Engineering Collaboration Hub '.repeat(4).trim();
        renderWithContext(<ProductSwitcherAboutMenuItem siteName={longName}/>);

        expect(screen.getByText(`About ${longName}`)).toBeInTheDocument();
    });

    test('should render HTML-like characters in the site name as text, not markup', () => {
        const {container} = renderWithContext(<ProductSwitcherAboutMenuItem siteName='<b>Acme</b>'/>);

        expect(screen.getByText('About <b>Acme</b>')).toBeInTheDocument();
        expect(container.querySelector('b')).toBeNull();
    });

    test('should show an explicitly configured Mattermost site name as-is', () => {
        renderWithContext(<ProductSwitcherAboutMenuItem siteName='Mattermost'/>);

        expect(screen.getByText('About Mattermost')).toBeInTheDocument();
        expect(screen.queryByText('About Sticky Pigeon')).not.toBeInTheDocument();
    });
});
