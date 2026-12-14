// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {ClientConfig, ClientLicense} from '@mattermost/types/config';
import type {Post} from '@mattermost/types/posts';

import {Client4} from 'mattermost-redux/client';

import AboutBuildModal from 'components/about_build_modal/about_build_modal';
import AboutBuildModalCloud from 'components/about_build_modal/about_build_modal_cloud/about_build_modal_cloud';
import PreviewModalContent from 'components/cloud_preview_modal/preview_modal_content';
import PostProfilePicture from 'components/post_profile_picture/post_profile_picture';
import PreviewPostAvatar from 'components/post_view/post_message_preview/avatar/avatar';
import SystemNotice from 'components/system_notice/system_notice';
import type {Notice} from 'components/system_notice/types';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

// AC4: each of the six callers still renders the logo, now as <img role="img"> inside the wrapper class that the
// A2-a stylesheet rules size (AC3). The negative cases pin the branch boundaries so the logo shows only where it did.

const LOGO_NAME = 'Sticky Pigeon Logo';

function getLogo() {
    const img = screen.getByRole('img', {name: LOGO_NAME});
    expect(img.tagName).toBe('IMG');
    expect(img.closest('span')).not.toBeNull();
    expect(img.closest('span')!.querySelector('svg')).toBeNull();
    return img;
}

describe('MattermostLogo callers (A2-a AC4)', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('about build modals', () => {
        const config: Partial<ClientConfig> = {
            BuildEnterpriseReady: 'false',
            Version: '3.6.0',
            SchemaVersion: '77',
            BuildNumber: '123456',
            SQLDriverName: 'Postgres',
            BuildHash: 'abcdef1234567890',
            BuildHashEnterprise: '',
            BuildDate: '21 January 2017',
        };
        const license = {IsLicensed: 'false', Company: 'Acme Corp'} as ClientLicense;

        beforeEach(() => {
            jest.spyOn(Client4, 'getLicenseLoadMetric').mockResolvedValue({load: 0});
        });

        test('self-hosted about modal renders the logo inside .about-modal__logo', () => {
            renderWithContext(
                <AboutBuildModal
                    config={config}
                    license={license}
                    socketStatus={{connected: true, serverHostname: 'mock.localhost'}}
                    onExited={jest.fn()}
                />,
                {entities: {general: {config, license}, users: {currentUserId: ''}}},
            );

            const img = getLogo();
            expect(img.closest('.about-modal__logo')).not.toBeNull();
            expect(screen.getAllByRole('img', {name: LOGO_NAME})).toHaveLength(1);
        });

        test('cloud about modal renders the logo inside .about-modal.cloud .about-modal__logo', () => {
            renderWithContext(
                <AboutBuildModalCloud
                    config={config}
                    license={license}
                    show={true}
                    onExited={jest.fn()}
                    doHide={jest.fn()}
                />,
                {entities: {general: {config, license}, users: {currentUserId: ''}, cloud: {}}} as any,
            );

            const img = getLogo();
            expect(img.closest('.about-modal__logo')).not.toBeNull();
            expect(img.closest('.about-modal.cloud')).not.toBeNull();
        });
    });

    describe('post avatars', () => {
        const user = TestHelper.getUserMock({id: 'user1'});
        const systemPost = TestHelper.getPostMock({user_id: 'user1', type: 'system_join_channel' as Post['type']});

        // getPostMock defaults to type 'system_add_remove'; a user post has an empty type.
        const regularPost = TestHelper.getPostMock({user_id: 'user1', type: '' as Post['type']});

        const baseProps = {
            availabilityStatusOnPosts: 'true',
            enablePostIconOverride: true,
            compactDisplay: false,
            hasImageProxy: false,
            user,
            isBot: false,
        };

        test('post_profile_picture: system message (non-compact, non-webhook, non-bot) renders the logo with class icon', () => {
            renderWithContext(
                <PostProfilePicture
                    {...baseProps}
                    post={systemPost}
                />,
            );
            const img = getLogo();
            expect(img.closest('span.icon')).not.toBeNull();
        });

        test('post_profile_picture: regular post does not render the logo', () => {
            renderWithContext(
                <PostProfilePicture
                    {...baseProps}
                    post={regularPost}
                />,
            );
            expect(screen.queryByRole('img', {name: LOGO_NAME})).not.toBeInTheDocument();
        });

        test('post_profile_picture: system message in compact display does not render the logo', () => {
            renderWithContext(
                <PostProfilePicture
                    {...baseProps}
                    compactDisplay={true}
                    post={systemPost}
                />,
            );
            expect(screen.queryByRole('img', {name: LOGO_NAME})).not.toBeInTheDocument();
        });

        test('post_profile_picture: system message from a bot does not render the logo', () => {
            renderWithContext(
                <PostProfilePicture
                    {...baseProps}
                    isBot={true}
                    post={systemPost}
                />,
            );
            expect(screen.queryByRole('img', {name: LOGO_NAME})).not.toBeInTheDocument();
        });

        test('post_message_preview avatar: system message renders the logo with class icon', () => {
            renderWithContext(
                <PreviewPostAvatar
                    post={systemPost}
                    user={user}
                />,
            );
            const img = getLogo();
            expect(img.closest('span.icon')).not.toBeNull();
        });

        test('post_message_preview avatar: system message from webhook does not render the logo', () => {
            const webhookPost = TestHelper.getPostMock({user_id: 'user1', type: 'system_join_channel' as Post['type'], props: {from_webhook: 'true'}});
            renderWithContext(
                <PreviewPostAvatar
                    post={webhookPost}
                    user={user}
                />,
            );
            expect(screen.queryByRole('img', {name: LOGO_NAME})).not.toBeInTheDocument();
        });

        test('post_message_preview avatar: regular post does not render the logo', () => {
            renderWithContext(
                <PreviewPostAvatar
                    post={regularPost}
                    user={user}
                />,
            );
            expect(screen.queryByRole('img', {name: LOGO_NAME})).not.toBeInTheDocument();
        });
    });

    describe('system notice', () => {
        const baseNotice: Notice = {
            name: 'a2a_notice',
            title: 'A notice',
            body: 'Body text',
            allowForget: false,
            show: () => true,
        };

        function renderNotice(notice: Notice) {
            return renderWithContext(
                <SystemNotice
                    currentUserId='user1'
                    notices={[notice]}
                    preferences={{}}
                    dismissedNotices={{}}
                    isSystemAdmin={false}
                    serverVersion='10.0.0'
                    config={{}}
                    license={{} as ClientLicense}
                    actions={{
                        savePreferences: jest.fn(),
                        dismissNotice: jest.fn(),
                        getStandardAnalytics: jest.fn(),
                    }}
                />,
            );
        }

        test('notice without an icon renders the logo inside .system-notice__logo', () => {
            renderNotice(baseNotice);
            const img = getLogo();
            expect(img.closest('.system-notice__logo')).not.toBeNull();
        });

        test('notice with its own icon does not render the logo', () => {
            renderNotice({...baseNotice, icon: <i data-testid='custom-icon'/>});
            expect(screen.getByTestId('custom-icon')).toBeInTheDocument();
            expect(screen.queryByRole('img', {name: LOGO_NAME})).not.toBeInTheDocument();
        });
    });

    describe('cloud preview modal', () => {
        const content = {
            title: {id: 'test.title', defaultMessage: 'Test Title'},
            subtitle: {id: 'test.subtitle', defaultMessage: 'Test subtitle'},
            skuLabel: {id: 'test.sku_label', defaultMessage: 'ENTERPRISE'},
            videoUrl: 'https://example.com/test-video.mp4',
            useCase: 'missionops',
        };

        test('sku label renders the logo with class preview-modal-content__sku-label-logo', () => {
            renderWithContext(<PreviewModalContent content={content}/>);
            const img = getLogo();
            expect(img.closest('span.preview-modal-content__sku-label-logo')).not.toBeNull();
        });

        test('sku label with empty defaultMessage renders no logo', () => {
            renderWithContext(<PreviewModalContent content={{...content, skuLabel: {id: 'test.sku_label', defaultMessage: ''}}}/>);
            expect(screen.queryByRole('img', {name: LOGO_NAME})).not.toBeInTheDocument();
        });
    });
});
