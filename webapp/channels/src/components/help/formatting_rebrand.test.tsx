// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {MemoryRouter} from 'react-router-dom';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import HelpFormatting from './formatting';

// WLIT-3 AC (4): Formatting help page link and image examples are rebranded.
describe('components/help/formatting - rebrand', () => {
    const renderPage = () => renderWithContext(
        <MemoryRouter>
            <HelpFormatting/>
        </MemoryRouter>,
        {entities: {general: {config: {}}}},
    );

    test('raw link example uses Sticky Pigeon and keeps the example link on the product link base', () => {
        renderPage();
        expect(screen.getByText('[Check out Sticky Pigeon!](https://stickypigeon.example/)')).toBeInTheDocument();
    });

    test('rendered link preview uses Sticky Pigeon label and the example link on the product link base', () => {
        renderPage();
        const link = screen.getByRole('link', {name: 'Check out Sticky Pigeon!'});
        expect(link).toHaveAttribute('href', 'https://stickypigeon.example/');
    });

    test('raw image example uses Sticky Pigeon label and keeps the original image path', () => {
        renderPage();
        expect(screen.getByText('![Sticky Pigeon Logo](/static/images/logo_email_dark.png)')).toBeInTheDocument();
    });

    test('rendered image preview has Sticky Pigeon alt and the unchanged src', () => {
        renderPage();
        const img = screen.getByAltText('Sticky Pigeon Logo');
        expect(img).toHaveAttribute('src', '/static/images/logo_email_dark.png');
    });

    test('raw link example and rendered link stay consistent (label and URL)', () => {
        renderPage();
        const raw = screen.getByText(/^\[Check out .*\]\(.*\)$/).textContent!;
        const [, label, url] = raw.match(/^\[(.*)\]\((.*)\)$/)!;
        const link = screen.getByRole('link', {name: label});
        expect(link).toHaveAttribute('href', url);
    });

    test('raw image example and rendered image stay consistent (alt and src)', () => {
        renderPage();
        const raw = screen.getByText(/^!\[.* Logo\]\(.*\)$/).textContent!;
        const [, alt, src] = raw.match(/^!\[(.*)\]\((.*)\)$/)!;
        const img = screen.getByAltText(alt);
        expect(img).toHaveAttribute('src', src);
    });

    test('no visible Mattermost text and no Mattermost alt text', () => {
        const {container} = renderPage();
        const textWithoutUrls = (container.textContent ?? '').replace(/https?:\/\/\S+?(?=[)\s]|$)/g, '');
        expect(textWithoutUrls).not.toMatch(/Mattermost/i);

        container.querySelectorAll('img').forEach((img) => {
            expect(img.getAttribute('alt') ?? '').not.toMatch(/Mattermost/i);
        });
    });

    test('old Mattermost labels are gone', () => {
        renderPage();
        expect(screen.queryByText(/Check out Mattermost!/)).not.toBeInTheDocument();
        expect(screen.queryByAltText('Mattermost Logo')).not.toBeInTheDocument();
    });
});
