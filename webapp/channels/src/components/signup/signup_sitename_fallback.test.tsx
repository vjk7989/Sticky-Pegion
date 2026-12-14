// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {ClientConfig} from '@mattermost/types/config';

import {RequestStatus} from 'mattermost-redux/constants';

import Signup from 'components/signup/signup';

import {renderWithContext} from 'tests/react_testing_utils';
import {WindowSizes} from 'utils/constants';

import type {GlobalState} from 'types/store';

let mockState: GlobalState;
let mockLocation = {pathname: '', search: '', hash: ''};
const mockHistoryPush = jest.fn();
let mockLicense = {IsLicensed: 'true', Cloud: 'false'};
let mockConfig: Partial<ClientConfig>;
const mockDispatch = jest.fn();

jest.mock('react-redux', () => ({
    ...jest.requireActual('react-redux') as typeof import('react-redux'),
    useSelector: (selector: (state: typeof mockState) => unknown) => selector(mockState),
    useDispatch: () => mockDispatch,
}));

jest.mock('react-router-dom', () => ({
    ...jest.requireActual('react-router-dom') as typeof import('react-router-dom'),
    useLocation: () => mockLocation,
    useHistory: () => ({
        push: mockHistoryPush,
    }),
}));

jest.mock('mattermost-redux/selectors/entities/general', () => ({
    ...jest.requireActual('mattermost-redux/selectors/entities/general') as typeof import('mattermost-redux/selectors/entities/general'),
    getLicense: () => mockLicense,
    getConfig: () => mockConfig,
}));

jest.mock('mattermost-redux/selectors/entities/users', () => ({
    ...jest.requireActual('mattermost-redux/selectors/entities/users') as typeof import('mattermost-redux/selectors/entities/users'),
    getCurrentUserId: () => '',
}));

jest.mock('actions/storage');

describe('components/signup/Signup site name fallback', () => {
    const longName = 'Acme Corporation Internal Engineering Collaboration Hub '.repeat(4).trim();

    beforeEach(() => {
        document.title = '';
        mockLocation = {pathname: '', search: '', hash: ''};
        mockHistoryPush.mockClear();
        mockDispatch.mockClear();
        mockLicense = {IsLicensed: 'true', Cloud: 'false'};

        mockState = {
            entities: {
                general: {
                    config: {},
                    license: {},
                },
                users: {
                    currentUserId: '',
                    profiles: {},
                },
                teams: {
                    currentTeamId: '',
                    teams: {},
                    myMembers: {},
                },
            },
            requests: {
                users: {
                    logout: {
                        status: RequestStatus.NOT_STARTED,
                    },
                },
            },
            storage: {
                initialized: true,
            },
            views: {
                browser: {
                    windowSize: WindowSizes.DESKTOP_VIEW,
                },
            },
        } as unknown as GlobalState;

        mockConfig = {
            EnableSignUpWithEmail: 'true',
            EnableOpenServer: 'true',
            EnableUserCreation: 'true',
            EnableCustomBrand: 'false',
            CustomBrandText: '',
            CustomDescriptionText: '',
        };
    });

    function setSiteName(siteName: string | undefined) {
        if (siteName === undefined) {
            delete mockConfig.SiteName;
        } else {
            mockConfig.SiteName = siteName;
        }
    }

    function presetInvitedEmail() {
        mockLocation.search = 'd=' + encodeURIComponent(JSON.stringify({email: 'dave.roberts@example.com'}));
    }

    describe('page title', () => {
        test('should use Sticky Pigeon when SiteName is missing', () => {
            setSiteName(undefined);
            const {container} = renderWithContext(<Signup/>);

            expect(document.title).toBe('Create Account | Sticky Pigeon');
            expect(container.textContent).not.toContain('Mattermost');
        });

        test('should use Sticky Pigeon when SiteName is an empty string', () => {
            setSiteName('');
            const {container} = renderWithContext(<Signup/>);

            expect(document.title).toBe('Create Account | Sticky Pigeon');
            expect(container.textContent).not.toContain('Mattermost');
        });

        test('should keep a whitespace-only SiteName as-is, with no fallback', () => {
            setSiteName('   ');
            renderWithContext(<Signup/>);

            // jsdom strips and collapses document.title whitespace, so the name disappears entirely.
            expect(document.title).toBe('Create Account |');
        });

        test('should show a long custom site name in full', () => {
            setSiteName(longName);
            renderWithContext(<Signup/>);

            expect(document.title).toBe(`Create Account | ${longName}`);
        });

        test('should keep HTML-like characters in the site name as plain text', () => {
            setSiteName('<b>Acme</b>');
            const {container} = renderWithContext(<Signup/>);

            expect(document.title).toBe('Create Account | <b>Acme</b>');
            expect(container.querySelector('b')).toBeNull();
        });

        test('should show an explicitly configured Mattermost site name as-is', () => {
            setSiteName('Mattermost');
            renderWithContext(<Signup/>);

            expect(document.title).toBe('Create Account | Mattermost');
        });
    });

    describe('invited email hint', () => {
        test('should not mention Mattermost when SiteName is missing', () => {
            setSiteName(undefined);
            presetInvitedEmail();
            const {container} = renderWithContext(<Signup/>);

            expect(container.textContent).toContain("You'll use this address to sign in to");
            expect(container.textContent).not.toContain('Mattermost');
        });

        test('should name Sticky Pigeon when SiteName is missing', () => {
            setSiteName(undefined);
            presetInvitedEmail();
            const {container} = renderWithContext(<Signup/>);

            expect(container.textContent).toContain("You'll use this address to sign in to Sticky Pigeon.");
        });

        test('should name Sticky Pigeon when SiteName is an empty string', () => {
            setSiteName('');
            presetInvitedEmail();
            const {container} = renderWithContext(<Signup/>);

            expect(container.textContent).toContain("You'll use this address to sign in to Sticky Pigeon.");
        });

        test('should show a configured site name as-is', () => {
            setSiteName('<b>Acme</b>');
            presetInvitedEmail();
            const {container} = renderWithContext(<Signup/>);

            expect(container.textContent).toContain("You'll use this address to sign in to <b>Acme</b>.");
            expect(container.querySelector('b')).toBeNull();
        });
    });
});
