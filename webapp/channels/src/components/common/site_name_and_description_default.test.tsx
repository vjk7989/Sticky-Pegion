// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import SiteNameAndDescription from 'components/common/site_name_and_description';

import {renderWithContext, screen} from 'tests/react_testing_utils';

// WLIT-3 AC (2): SiteNameAndDescription defaults siteName to "Sticky Pigeon".
describe('/components/common/SiteNameAndDescription - default site name', () => {
    test('defaults to Sticky Pigeon when siteName is undefined', () => {
        renderWithContext(<SiteNameAndDescription siteName={undefined}/>);
        expect(screen.getByRole('heading', {level: 1})).toHaveTextContent(/^Sticky Pigeon$/);
    });

    test('defaults to Sticky Pigeon when siteName prop is omitted via spread', () => {
        const props = {} as {siteName: string | undefined};
        renderWithContext(<SiteNameAndDescription {...props}/>);
        expect(screen.getByRole('heading', {level: 1})).toHaveTextContent(/^Sticky Pigeon$/);
    });

    test('never renders Mattermost as the default', () => {
        const {container} = renderWithContext(<SiteNameAndDescription siteName={undefined}/>);
        expect(container).not.toHaveTextContent(/Mattermost/i);
    });

    // The server sends '' when SiteName is unset, so '' must fall back too.
    test('explicit empty string falls back to Sticky Pigeon', () => {
        renderWithContext(<SiteNameAndDescription siteName=''/>);
        expect(screen.getByRole('heading', {level: 1})).toHaveTextContent(/^Sticky Pigeon$/);
    });

    test('whitespace-only siteName is rendered as-is (default not applied)', () => {
        renderWithContext(<SiteNameAndDescription siteName='   '/>);
        const heading = screen.getByRole('heading', {level: 1});
        expect(heading.textContent).toBe('   ');
    });

    test('explicit site name wins over the default', () => {
        renderWithContext(<SiteNameAndDescription siteName='Acme Chat'/>);
        expect(screen.getByRole('heading', {level: 1})).toHaveTextContent(/^Acme Chat$/);
        expect(screen.queryByText('Sticky Pigeon')).not.toBeInTheDocument();
    });

    test('default site name still shows the default description', () => {
        renderWithContext(<SiteNameAndDescription siteName={undefined}/>);
        expect(screen.getByRole('heading', {level: 3})).toHaveTextContent('All team communication in one place, searchable and accessible anywhere');
    });

    test('default site name with custom description', () => {
        renderWithContext(
            <SiteNameAndDescription
                siteName={undefined}
                customDescriptionText='custom description'
            />,
        );
        expect(screen.getByRole('heading', {level: 1})).toHaveTextContent(/^Sticky Pigeon$/);
        expect(screen.getByRole('heading', {level: 3})).toHaveTextContent(/^custom description$/);
    });
});
