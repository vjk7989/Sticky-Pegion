// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {createMemoryHistory} from 'history';
import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import LoggedInRoute from './index';

// P4.1.6: LoggedInRoute no longer mounts the cloud preview modal controller.
jest.mock('components/logged_in', () => ({children}: {children: React.ReactNode}) => <div data-testid='stub-logged-in'>{children}</div>);
jest.mock('components/onboarding_tasklist', () => () => <div data-testid='stub-onboarding-tasklist'/>);

const PageComponent = () => <div data-testid='stub-page'/>;

const previewState = {
    entities: {
        general: {
            license: {IsLicensed: 'true', Cloud: 'true'},
            config: {},
        },
        cloud: {
            subscription: {id: 'sub1', is_cloud_preview: true},
        },
    },
};

const fabTestId = ['cloud-preview', '-fab'].join('');

describe('components/logged_in_route without the cloud preview controller', () => {
    const renderRoute = (state: Record<string, unknown>, initialPath = '/team') => {
        const history = createMemoryHistory({initialEntries: [initialPath]});
        return renderWithContext(
            <LoggedInRoute
                path='/team'
                component={PageComponent}
            />,
            state,
            {history},
        );
    };

    const expectNoCloudPreviewUi = (container: HTMLElement) => {
        expect(screen.queryByTestId(fabTestId)).not.toBeInTheDocument();
        expect(container.querySelector('[class*="cloud-preview"]')).toBeNull();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    };

    test('renders the page and the onboarding task list inside LoggedIn when subscription is_cloud_preview is true', async () => {
        const {container} = renderRoute(previewState);

        expect(screen.getByTestId('stub-logged-in')).toBeInTheDocument();
        expect(screen.getByTestId('stub-page')).toBeInTheDocument();
        expect(await screen.findByTestId('stub-onboarding-tasklist')).toBeInTheDocument();
        expectNoCloudPreviewUi(container);
    });

    test('LoggedIn wraps exactly the task list and the page, nothing else', async () => {
        renderRoute(previewState);

        await screen.findByTestId('stub-onboarding-tasklist');
        const children = Array.from(screen.getByTestId('stub-logged-in').querySelectorAll('[data-testid]')).
            map((el) => el.getAttribute('data-testid'));
        expect(children).toEqual(['stub-onboarding-tasklist', 'stub-page']);
    });

    test('renders with an empty store (no license, no subscription) without crashing', async () => {
        const {container} = renderRoute({});

        expect(screen.getByTestId('stub-page')).toBeInTheDocument();
        await screen.findByTestId('stub-onboarding-tasklist');
        expectNoCloudPreviewUi(container);
    });

    test('renders nothing when the path does not match', () => {
        const {container} = renderRoute(previewState, '/other');

        expect(screen.queryByTestId('stub-logged-in')).not.toBeInTheDocument();
        expect(screen.queryByTestId('stub-page')).not.toBeInTheDocument();
        expectNoCloudPreviewUi(container);
    });
});
