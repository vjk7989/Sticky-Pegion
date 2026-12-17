// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge tests for 3b.9.3: recap processing pigeon loader, the pigeon `:mattermost:` emoji
// image, and the "Sticky Pigeon" site-name fallback.

import fs from 'fs';
import path from 'path';

import React from 'react';

import type {ChannelType} from '@mattermost/types/channels';
import type {SystemEmoji} from '@mattermost/types/emojis';
import type {Recap} from '@mattermost/types/recaps';
import {RecapStatus} from '@mattermost/types/recaps';
import type {TeamType} from '@mattermost/types/teams';

import {getEmojiImageUrl} from 'mattermost-redux/utils/emoji_utils';

import {MobileSidebarRightItems} from 'components/mobile_sidebar_right/mobile_sidebar_right_items/mobile_sidebar_right_items';
import type {Props as MobileProps} from 'components/mobile_sidebar_right/mobile_sidebar_right_items/mobile_sidebar_right_items';
import PostEmoji from 'components/post_emoji';
import UnreadsStatusHandler from 'components/unreads_status_handler/unreads_status_handler';

import type {MockIntl} from 'tests/helpers/intl-test-helper';
import {renderWithContext, screen} from 'tests/react_testing_utils';
import {Constants} from 'utils/constants';
import {Emojis, EmojiIndicesByAlias} from 'utils/emoji';
import {TestHelper} from 'utils/test_helper';

import RecapProcessing from './recap_processing';

jest.mock('@mattermost/shared/utils/user_agent', () => {
    const original = jest.requireActual('@mattermost/shared/utils/user_agent');
    return {
        ...original,
        isFirefox: jest.fn().mockReturnValue(true),
        isChrome: jest.fn().mockReturnValue(false),
        isDesktopApp: jest.fn(() => false),
    };
});

const SRC = path.resolve(__dirname, '..', '..');
const CHANNELS_ROOT = path.resolve(SRC, '..');

// Built at runtime so this file never matches its own scan.
const SPINNER_LARGE = ['spinner', 'large'].join('-');

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== 'node_modules') {
                walk(full, out);
            }
        } else if ((/\.(scss|css|tsx?|jsx?)$/).test(entry.name)) {
            out.push(full);
        }
    }
    return out;
}

describe('3b.9.3 A: recap processing shows the pigeon loader', () => {
    const recap: Recap = {
        id: 'recap1',
        title: 'Daily Standup Recap',
        user_id: 'user1',
        bot_id: 'bot1',
        status: RecapStatus.PROCESSING,
        create_at: 1000,
        update_at: 1000,
        delete_at: 0,
        read_at: 0,
        viewed_at: 0,
        channels: [],
        total_message_count: 0,
    };

    test('renders PigeonLoader at 48px inside .recap-processing-spinner', () => {
        const {container} = renderWithContext(<RecapProcessing recap={recap}/>);

        const wrapper = container.querySelector('.recap-processing-spinner')!;
        expect(wrapper).toBeInTheDocument();

        const loader = wrapper.querySelector('[data-testid="loadingSpinner"] .PigeonLoader');
        expect(loader).toBeInTheDocument();
        expect(loader).toHaveAttribute('role', 'status');
        expect(loader).toHaveAttribute('aria-label', 'Loading Icon');

        const svg = loader!.querySelector('svg.sp-pigeon')!;
        expect(svg).toHaveAttribute('width', '48');
        expect(svg).toHaveAttribute('height', '48');
    });

    test('renders exactly one loader and no Compass ring or Font Awesome spinner', () => {
        const {container} = renderWithContext(<RecapProcessing recap={recap}/>);

        expect(container.querySelectorAll('.PigeonLoader')).toHaveLength(1);
        expect(container.querySelector('.fa-spinner')).not.toBeInTheDocument();
        expect(screen.getAllByRole('status')).toHaveLength(1);
    });

    test('renders no large-spinner class anywhere in the screen', () => {
        const {container} = renderWithContext(<RecapProcessing recap={recap}/>);

        expect(container.querySelector(`.${SPINNER_LARGE}`)).not.toBeInTheDocument();
    });

    test('recaps.scss no longer defines the large-spinner rule', () => {
        const scss = fs.readFileSync(path.join(__dirname, 'recaps.scss'), 'utf8');

        expect(scss).not.toContain(SPINNER_LARGE);
        expect(scss).toContain('.recap-processing-spinner');
    });

    test('no large-spinner rule or usage remains anywhere in webapp/channels/src', () => {
        const offenders = walk(SRC).filter((file) => fs.readFileSync(file, 'utf8').includes(SPINNER_LARGE));

        expect(offenders.map((f) => path.relative(SRC, f))).toEqual([]);
    });
});

describe('3b.9.3 B: the :mattermost: emoji is the pigeon', () => {
    const emojiPng = path.join(SRC, 'images', 'emoji', 'mattermost.png');
    const iconPng = path.join(SRC, 'images', 'icon64x64.png');

    test('emoji image is byte-identical to images/icon64x64.png', () => {
        const emoji = fs.readFileSync(emojiPng);
        const icon = fs.readFileSync(iconPng);

        expect(emoji.length).toBeGreaterThan(0);
        expect(emoji.length).toBe(icon.length);
        expect(emoji.equals(icon)).toBe(true);
    });

    test('emoji image is a valid 64x64 PNG (signature + IHDR)', () => {
        const buf = fs.readFileSync(emojiPng);

        expect(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
        expect(buf.readUInt32BE(8)).toBe(13);
        expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
        expect(buf.readUInt32BE(16)).toBe(64);
        expect(buf.readUInt32BE(20)).toBe(64);
    });

    test('emoji.json still has exactly one mattermost custom entry', () => {
        const entries = (Emojis as Array<Record<string, unknown>>).filter((e) => e.short_name === 'mattermost');

        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({id: 'mattermost', name: 'mattermost', category: 'custom', short_names: ['mattermost']});
    });

    test('the mattermost alias resolves to that entry', () => {
        const index = EmojiIndicesByAlias.get('mattermost');

        expect(index).toBeDefined();
        expect((Emojis[index!] as {id: string}).id).toBe('mattermost');
    });

    test('getEmojiImageUrl points the entry at static/emoji/mattermost.png', () => {
        const entry = Emojis[EmojiIndicesByAlias.get('mattermost')!] as unknown as SystemEmoji;

        expect(getEmojiImageUrl(entry)).toMatch(/\/static\/emoji\/mattermost\.png$/);
    });

    test('webpack still copies src/images/emoji to the served emoji folder', () => {
        const config = fs.readFileSync(path.join(CHANNELS_ROOT, 'webpack.config.js'), 'utf8');

        expect(config).toMatch(/\{\s*from:\s*'src\/images\/emoji',\s*to:\s*'emoji'\s*\}/);
    });

    test('an old post with :mattermost: renders that image through PostEmoji', () => {
        const shortcode = ':mattermost:';
        renderWithContext(<PostEmoji name='mattermost'>{shortcode}</PostEmoji>);

        const el = screen.getByTestId('postEmoji.:mattermost:');
        expect(el).toHaveTextContent(':mattermost:');
        expect(el.style.backgroundImage).toMatch(/static\/emoji\/mattermost\.png/);
    });

    test('an unknown emoji name falls back to text (rejection path)', () => {
        const shortcode = ':not_a_real_emoji_xyz:';
        renderWithContext(<PostEmoji name='not_a_real_emoji_xyz'>{shortcode}</PostEmoji>);

        expect(screen.queryByTestId('postEmoji.:not_a_real_emoji_xyz:')).not.toBeInTheDocument();
        expect(screen.getByText(':not_a_real_emoji_xyz:')).toBeInTheDocument();
    });
});

describe('3b.9.3 C: site-name fallback is Sticky Pigeon', () => {
    describe('UnreadsStatusHandler document title', () => {
        const team = TestHelper.getTeamMock({id: 'team_id', display_name: 'Team X', type: 'team-type' as TeamType});
        const channel = TestHelper.getChannelMock({id: 'c1', display_name: 'Town', type: Constants.OPEN_CHANNEL as ChannelType});

        const base = {
            unreadStatus: false,
            currentChannel: undefined,
            currentTeam: undefined,
            currentTeammate: null,
            inGlobalThreads: false,
            inDrafts: false,
            inScheduledPosts: false,
        };

        // componentDidUpdate sets the title, so mount with a different prop and rerender.
        function titleFor(props: Record<string, unknown>) {
            document.title = '';
            const {rerender} = renderWithContext(
                <UnreadsStatusHandler
                    {...base}
                    {...props}
                    unreadStatus={true}
                />,
            );
            rerender(
                <UnreadsStatusHandler
                    {...base}
                    {...props}
                />,
            );
            return document.title;
        }

        test.each([
            ['undefined', undefined],
            ['empty string', ''],
        ])('site name %s on the team picker gives "Sticky Pigeon - Join a team"', (_label, siteName) => {
            expect(titleFor({siteName})).toBe('Sticky Pigeon - Join a team');
        });

        test('prop omitted entirely gives the Sticky Pigeon fallback', () => {
            expect(titleFor({})).toBe('Sticky Pigeon - Join a team');
        });

        test('a set site name wins on the team picker', () => {
            expect(titleFor({siteName: 'Acme Chat'})).toBe('Acme Chat - Join a team');
        });

        test('a one-character site name still wins (boundary just above empty)', () => {
            expect(titleFor({siteName: 'A'})).toBe('A - Join a team');
        });

        test('a site name of "Mattermost" set by the admin is respected, not replaced', () => {
            expect(titleFor({siteName: 'Mattermost'})).toBe('Mattermost - Join a team');
        });

        test.each([
            ['channel view', {currentChannel: channel, currentTeam: team}],
            ['threads view', {currentTeam: team, inGlobalThreads: true}],
            ['drafts view', {currentTeam: team, inDrafts: true}],
            ['scheduled view', {currentTeam: team, inScheduledPosts: true}],
            ['team picker', {}],
        ])('no site name: %s title never says Mattermost', (_label, props) => {
            const title = titleFor({siteName: '', ...props});

            expect(title).not.toBe('');
            expect(title).not.toMatch(/mattermost/i);
        });
    });

    describe('MobileSidebarRightItems About item', () => {
        const formatMessage = ({defaultMessage}: {defaultMessage?: string}, values?: Record<string, unknown>) =>
            (defaultMessage ?? '').replace(/\{(\w+)\}/g, (_m, key) => String(values?.[key] ?? ''));

        const props: MobileProps = {
            teamId: 'team-id',
            teamName: 'team_name',
            appDownloadLink: undefined,
            experimentalPrimaryTeam: undefined,
            helpLink: undefined,
            reportAProblemLink: '',
            moreTeamsToJoin: false,
            pluginMenuItems: [],
            isMentionSearch: false,
            siteName: undefined,
            isLicensedForLDAPGroups: false,
            guestAccessEnabled: true,
            actions: {
                showMentions: jest.fn(),
                showFlaggedPosts: jest.fn(),
                closeRightHandSide: jest.fn(),
                closeRhsMenu: jest.fn(),
                openModal: jest.fn(),
            },
            teamIsGroupConstrained: false,
            userId: 'test-user-id',
            profilePicture: 'http://localhost/api/v4/users/test-user-id/image',
            autoResetPref: '',
            status: 'online',
            customStatus: undefined,
            isCustomStatusExpired: false,
            isCustomStatusEnabled: false,
            timezone: '',
            intl: {formatMessage} as unknown as MockIntl,
        };

        const state = {
            entities: {
                channels: {myMembers: {}},
                general: {config: {}, license: {Cloud: 'false'}},
                teams: {
                    currentTeamId: 'team-id',
                    myMembers: {'team-id': {team_id: 'team-id', user_id: 'test-user-id', roles: 'team_user', scheme_user: true}},
                },
                users: {
                    currentUserId: 'test-user-id',
                    profiles: {'test-user-id': {id: 'test-user-id', roles: 'system_user'}},
                },
            },
        };

        test.each([
            ['undefined', undefined],
            ['empty string', ''],
        ])('site name %s shows "About Sticky Pigeon"', (_label, siteName) => {
            renderWithContext(
                <MobileSidebarRightItems
                    {...props}
                    siteName={siteName}
                />,
                state,
            );

            expect(screen.getByText('About Sticky Pigeon')).toBeInTheDocument();
            expect(screen.queryByText(/About Mattermost/)).not.toBeInTheDocument();
        });

        test('a set site name wins', () => {
            renderWithContext(
                <MobileSidebarRightItems
                    {...props}
                    siteName='Acme Chat'
                />,
                state,
            );

            expect(screen.getByText('About Acme Chat')).toBeInTheDocument();
            expect(screen.queryByText('About Sticky Pigeon')).not.toBeInTheDocument();
        });
    });
});
