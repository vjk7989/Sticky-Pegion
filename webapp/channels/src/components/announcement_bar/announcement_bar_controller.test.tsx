// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {Subscription} from '@mattermost/types/cloud';
import type {ClientLicense} from '@mattermost/types/config';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import AnnouncementBarController from './announcement_bar_controller';

// P4.1.6: the cloud-preview announcement bar is gone. Child bars are stubbed so the
// test sees exactly what the controller mounts.
jest.mock('./cloud_trial_announcement_bar', () => () => <div data-testid='stub-cloud-trial'/>);
jest.mock('./configuration_bar', () => () => <div data-testid='stub-configuration'/>);
jest.mock('./default_announcement_bar', () => (props: {message: string}) => <div data-testid='stub-error-bar'>{props.message}</div>);
jest.mock('./non_production_license_bar', () => () => <div data-testid='stub-non-production'/>);
jest.mock('./notification_permission_bar', () => () => <div data-testid='stub-notification-permission'/>);
jest.mock('./overage_users_banner', () => () => <div data-testid='stub-overage'/>);
jest.mock('./post_history_limit_banner', () => () => <div data-testid='stub-post-history'/>);
jest.mock('./show_start_trial_modal/show_start_trial_modal', () => () => <div data-testid='stub-auto-start-trial'/>);
jest.mock('./show_tree_days_left_trial_modal/show_three_days_left_trial_modal', () => () => <div data-testid='stub-three-days-left'/>);
jest.mock('./single_channel_guest_limit_banner', () => () => <div data-testid='stub-single-channel-guest'/>);
jest.mock('./text_dismissable_bar', () => (props: {text: string}) => <div data-testid='stub-admin-banner'>{props.text}</div>);
jest.mock('./users_limits_announcement_bar', () => () => <div data-testid='stub-users-limits'/>);
jest.mock('./version_bar', () => () => <div data-testid='stub-version'/>);

const ALWAYS = [
    'stub-non-production',
    'stub-notification-permission',
    'stub-users-limits',
    'stub-single-channel-guest',
    'stub-post-history',
    'stub-three-days-left',
    'stub-version',
    'stub-configuration',
];

const previewSubscription = {
    id: 'sub1',
    customer_id: 'cus1',
    product_id: 'prod1',
    is_cloud_preview: true,
} as unknown as Subscription;

describe('components/announcement_bar/AnnouncementBarController without the cloud preview bar', () => {
    const baseProps = {
        canViewSystemErrors: false,
        userIsAdmin: false,
        isCloud: false,
        config: {},
        actions: {
            dismissError: jest.fn(),
            getCloudSubscription: jest.fn(),
        },
    };

    const renderedIds = (container: HTMLElement) =>
        Array.from(container.querySelectorAll('[data-testid]')).map((el) => el.getAttribute('data-testid'));

    const expectNoCloudPreviewUi = (container: HTMLElement) => {
        expect(screen.queryByText(/preview environment/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/time left/i)).not.toBeInTheDocument();
        expect(container.querySelector('[class*="cloud-preview"], [data-testid*="cloud-preview"]')).toBeNull();
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('cloud license with is_cloud_preview subscription renders without crashing and without preview UI', () => {
        const {container} = renderWithContext(
            <AnnouncementBarController
                {...baseProps}
                isCloud={true}
                license={{Cloud: 'true', IsLicensed: 'true'} as ClientLicense}
                subscription={previewSubscription}
            />,
        );

        expect(renderedIds(container).sort()).toEqual([...ALWAYS, 'stub-cloud-trial'].sort());
        expectNoCloudPreviewUi(container);
    });

    test('cloud admin with is_cloud_preview subscription mounts the trial modal and nothing preview related', () => {
        const {container} = renderWithContext(
            <AnnouncementBarController
                {...baseProps}
                userIsAdmin={true}
                isCloud={true}
                license={{Cloud: 'true', IsLicensed: 'true'} as ClientLicense}
                subscription={previewSubscription}
            />,
        );

        expect(renderedIds(container).sort()).toEqual([...ALWAYS, 'stub-cloud-trial', 'stub-auto-start-trial'].sort());
        expectNoCloudPreviewUi(container);

        // Subscription is present, so the HOC does not refetch it.
        expect(baseProps.actions.getCloudSubscription).not.toHaveBeenCalled();
    });

    test('cloud admin with no subscription yet still fetches it and shows no preview UI', () => {
        const {container} = renderWithContext(
            <AnnouncementBarController
                {...baseProps}
                userIsAdmin={true}
                isCloud={true}
                license={{Cloud: 'true'} as ClientLicense}
                subscription={undefined}
            />,
        );

        expect(baseProps.actions.getCloudSubscription).toHaveBeenCalledTimes(1);
        expectNoCloudPreviewUi(container);
    });

    test('license Cloud "false" (boundary) with is_cloud_preview subscription renders the self-hosted set', () => {
        const {container} = renderWithContext(
            <AnnouncementBarController
                {...baseProps}
                license={{Cloud: 'false'} as ClientLicense}
                subscription={previewSubscription}
            />,
        );

        expect(renderedIds(container).sort()).toEqual([...ALWAYS, 'stub-overage'].sort());
        expectNoCloudPreviewUi(container);
    });

    test('missing license and config (null input) renders without crashing', () => {
        const {container} = renderWithContext(
            <AnnouncementBarController
                {...baseProps}
                license={undefined}
                config={undefined}
            />,
        );

        expect(renderedIds(container).sort()).toEqual([...ALWAYS, 'stub-overage'].sort());
        expectNoCloudPreviewUi(container);
    });

    test('error and admin banner still render alongside the cloud set', () => {
        const {container} = renderWithContext(
            <AnnouncementBarController
                {...baseProps}
                isCloud={true}
                license={{Cloud: 'true'} as ClientLicense}
                subscription={previewSubscription}
                config={{EnableBanner: 'true', BannerText: 'Admin says hi'}}
                latestError={{error: {type: 'critical', message: 'Something broke'}}}
            />,
        );

        expect(screen.getByText('Admin says hi')).toBeInTheDocument();
        expect(screen.getByText('Something broke')).toBeInTheDocument();
        expect(renderedIds(container)).toContain('stub-cloud-trial');
        expectNoCloudPreviewUi(container);
    });
});
