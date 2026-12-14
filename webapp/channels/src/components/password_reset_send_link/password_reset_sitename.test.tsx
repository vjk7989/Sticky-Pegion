// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {MemoryRouter} from 'react-router-dom';

import ConnectedPasswordResetForm from 'components/password_reset_form';
import PasswordResetForm from 'components/password_reset_form/password_reset_form';
import ConnectedPasswordResetSendLink from 'components/password_reset_send_link';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import PasswordResetSendLink from './password_reset_send_link';

// WLIT-3 AC (1): the password reset screens show "Sticky Pigeon" where the
// site name goes when SiteName is unset; a custom name wins.
describe('password reset screens - site name fallback', () => {
    const sendLinkActions = {sendPasswordResetEmail: jest.fn().mockResolvedValue({data: true})};
    const formActions = {resetUserPassword: jest.fn().mockResolvedValue({data: true})};
    const location = {search: '?token=TOKEN'};

    const stateWithSiteName = (siteName?: string) => ({
        entities: {
            general: {
                config: siteName === undefined ? {} : {SiteName: siteName},
            },
        },
    });

    beforeEach(() => {
        document.title = '';
    });

    describe('PasswordResetSendLink', () => {
        const renderSendLink = (siteName?: string) => renderWithContext(
            <MemoryRouter>
                <PasswordResetSendLink
                    actions={sendLinkActions}
                    siteName={siteName}
                />
            </MemoryRouter>,
        );

        test('title falls back to Sticky Pigeon when siteName is undefined', () => {
            renderSendLink(undefined);
            expect(document.title).toBe('Password Reset | Sticky Pigeon');
        });

        test('title falls back to Sticky Pigeon when siteName is empty string', () => {
            renderSendLink('');
            expect(document.title).toBe('Password Reset | Sticky Pigeon');
        });

        test('whitespace-only siteName is truthy, skips the fallback, and leaves the title without a name', () => {
            renderSendLink('   ');
            expect(document.title).toBe('Password Reset |'); // jsdom strips title whitespace
        });

        test('custom site name wins', () => {
            renderSendLink('Acme Chat');
            expect(document.title).toBe('Password Reset | Acme Chat');
        });

        test('title never mentions Mattermost when unset', () => {
            renderSendLink(undefined);
            expect(document.title).not.toMatch(/Mattermost/i);
        });

        test('connected: store without SiteName falls back to Sticky Pigeon', () => {
            renderWithContext(
                <MemoryRouter>
                    <ConnectedPasswordResetSendLink/>
                </MemoryRouter>,
                stateWithSiteName(undefined),
            );
            expect(document.title).toBe('Password Reset | Sticky Pigeon');
        });

        test('connected: store with SiteName uses it', () => {
            renderWithContext(
                <MemoryRouter>
                    <ConnectedPasswordResetSendLink/>
                </MemoryRouter>,
                stateWithSiteName('Acme Chat'),
            );
            expect(document.title).toBe('Password Reset | Acme Chat');
        });
    });

    describe('PasswordResetForm', () => {
        const renderForm = (siteName?: string) => renderWithContext(
            <PasswordResetForm
                location={location}
                actions={formActions}
                siteName={siteName}
            />,
        );

        test('title falls back to Sticky Pigeon when siteName is undefined', () => {
            renderForm(undefined);
            expect(document.title).toBe('Password Reset | Sticky Pigeon');
        });

        test('title falls back to Sticky Pigeon when siteName is empty string', () => {
            renderForm('');
            expect(document.title).toBe('Password Reset | Sticky Pigeon');
        });

        test('whitespace-only siteName is truthy, skips the fallback, and leaves the title without a name', () => {
            renderForm('   ');
            expect(document.title).toBe('Password Reset |'); // jsdom strips title whitespace
        });

        test('custom site name wins in the title', () => {
            renderForm('Acme Chat');
            expect(document.title).toBe('Password Reset | Acme Chat');
        });

        test('custom site name wins in the instruction text', () => {
            renderForm('Acme Chat');
            expect(screen.getByText('Enter a new password for your Acme Chat account.')).toBeInTheDocument();
        });

        test('title updates when siteName changes after mount', () => {
            const {rerender} = renderForm(undefined);
            expect(document.title).toBe('Password Reset | Sticky Pigeon');
            rerender(
                <PasswordResetForm
                    location={location}
                    actions={formActions}
                    siteName='Acme Chat'
                />,
            );
            expect(document.title).toBe('Password Reset | Acme Chat');
        });

        // The instruction text is also a "where the site name goes" slot.
        test('instruction text shows Sticky Pigeon when siteName is undefined', () => {
            renderForm(undefined);
            expect(screen.getByText('Enter a new password for your Sticky Pigeon account.')).toBeInTheDocument();
        });

        test('instruction text shows Sticky Pigeon when siteName is empty string', () => {
            renderForm('');
            expect(screen.getByText('Enter a new password for your Sticky Pigeon account.')).toBeInTheDocument();
        });

        test('connected: store without SiteName falls back to Sticky Pigeon', () => {
            renderWithContext(
                <ConnectedPasswordResetForm location={location}/>,
                stateWithSiteName(undefined),
            );
            expect(document.title).toBe('Password Reset | Sticky Pigeon');
        });

        test('connected: store with SiteName uses it', () => {
            renderWithContext(
                <ConnectedPasswordResetForm location={location}/>,
                stateWithSiteName('Acme Chat'),
            );
            expect(document.title).toBe('Password Reset | Acme Chat');
        });
    });
});
