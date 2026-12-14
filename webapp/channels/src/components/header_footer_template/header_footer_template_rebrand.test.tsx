// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {DeepPartial} from '@mattermost/types/utilities';

import {renderWithContext} from 'tests/react_testing_utils';

import type {GlobalState} from 'types/store';

import HeaderFooterNotLoggedIn from './header_footer_template';

describe('components/HeaderFooterTemplate rebrand', () => {
    function makeState(config: Record<string, string>): DeepPartial<GlobalState> {
        return {
            entities: {
                general: {config},
                users: {currentUserId: ''},
            },
        };
    }

    test('#company_name shows Sticky Pigeon', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        const companyName = container.querySelector('#company_name');
        expect(companyName).not.toBeNull();
        expect(companyName!.textContent).toBe('Sticky Pigeon');
    });

    test('#company_name ignores a custom SiteName', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({SiteName: 'Acme Chat'}));
        expect(container.querySelector('#company_name')!.textContent).toBe('Sticky Pigeon');
    });

    test('legal copyright line is unchanged and keeps Mattermost, Inc.', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        expect(container.querySelector('#copyright')!.textContent).toBe(`© 2015-${new Date().getFullYear()} Mattermost, Inc.`);
    });

    test('copyright line does not use the Sticky Pigeon name', () => {
        const {container} = renderWithContext(<HeaderFooterNotLoggedIn/>, makeState({}));
        expect(container.querySelector('#copyright')!.textContent).not.toContain('Sticky Pigeon');
    });

    test('company name and copyright both render alongside footer links', () => {
        const {container} = renderWithContext(
            <HeaderFooterNotLoggedIn/>,
            makeState({HelpLink: 'http://help', AboutLink: 'http://about'}),
        );
        expect(container.querySelector('#company_name')!.textContent).toBe('Sticky Pigeon');
        expect(container.querySelector('#copyright')!.textContent).toContain('Mattermost, Inc.');
        expect(container.querySelector('#help_link')).not.toBeNull();
        expect(container.querySelector('#about_link')).not.toBeNull();
    });
});
