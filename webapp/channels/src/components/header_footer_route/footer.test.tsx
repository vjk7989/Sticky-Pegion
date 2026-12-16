// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import Footer from './footer';

describe('components/header_footer_route/Footer', () => {
    test('shows the Sticky Pigeon copyright without Mattermost', () => {
        renderWithContext(<Footer/>, {entities: {general: {config: {}}}});

        const copyright = screen.getByTestId('footer-copyright');
        expect(copyright).toHaveTextContent(`© ${new Date().getFullYear()} Sticky Pigeon`);
        expect(copyright).not.toHaveTextContent(/mattermost/i);
    });
});
