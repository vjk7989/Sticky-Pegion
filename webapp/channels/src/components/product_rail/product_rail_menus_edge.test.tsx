// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {createMemoryHistory} from 'history';
import React from 'react';

import {CollapsedThreads} from '@mattermost/types/config';
import type {DeepPartial} from '@mattermost/types/utilities';

import {Permissions} from 'mattermost-redux/constants';

import type {ChannelKindRegistration} from 'selectors/views/product_rail';

import LeftControls from 'components/global_header/left_controls/left_controls';
import RightControls from 'components/global_header/right_controls/right_controls';
import {openMenu} from 'components/menu';

import {act, renderWithContext, screen, userEvent, waitFor} from 'tests/react_testing_utils';
import {WindowSizes} from 'utils/constants';
import {TestHelper} from 'utils/test_helper';

import type {GlobalState} from 'types/store';
import type {ProductComponent} from 'types/store/plugins';

import ProductRail from './product_rail';

// H0.6 edge cases: the product switcher and user menu at the bottom of the rail, and urgent
// mentions in the rail items' accessible names.

// Records the props each menu is given, by menu id, so the placement passed down can be checked:
// jsdom lays nothing out, so MUI's computed position says nothing.
const mockContainerProps: Record<string, any> = {};
const mockSubMenuProps: Record<string, any> = {};
jest.mock('components/menu', () => {
    const actual = jest.requireActual('components/menu');
    const ReactActual = jest.requireActual('react');
    return {
        ...actual,
        Container: (props: any) => {
            mockContainerProps[props.menu.id] = props;
            return ReactActual.createElement(actual.Container, props);
        },
        SubMenu: (props: any) => {
            mockSubMenuProps[props.menuId] = props;
            return ReactActual.createElement(actual.SubMenu, props);
        },
    };
});

jest.mock('mattermost-redux/actions/threads', () => ({
    ...jest.requireActual('mattermost-redux/actions/threads'),
    getThreadCounts: () => ({type: 'MOCK_GET_THREAD_COUNTS'}),
}));
jest.mock('components/global_header/left_controls/product_branding', () => ({
    __esModule: true,
    ProductHeading: () => null,
    default: () => null,
}));
jest.mock('components/global_header/right_controls/at_mentions_button/at_mentions_button', () => () => null);
jest.mock('components/global_header/right_controls/saved_posts_button/saved_posts_button', () => () => null);
jest.mock('components/global_header/right_controls/settings_button', () => () => <button data-testid='settings-button'>{'Settings'}</button>);
jest.mock('components/global_header/right_controls/plan_upgrade_button', () => () => null);
jest.mock('components/tours/onboarding_tour', () => ({
    CustomizeYourExperienceTour: () => null,
    useShowOnboardingTutorialStep: () => false,
}));

const team = TestHelper.getTeamMock({id: 'team_id', name: 'team-one'});
const admin = TestHelper.getUserMock({id: 'user_id', roles: 'system_admin system_user'});
const regular = TestHelper.getUserMock({id: 'user_id', roles: 'system_user'});
const townSquare = TestHelper.getChannelMock({id: 'town', name: 'town-square', display_name: 'Town Square', team_id: team.id});
const roadmap = TestHelper.getChannelMock({id: 'roadmap', name: 'roadmap', display_name: 'Roadmap', team_id: team.id});
const playbooks: ProductComponent = {...TestHelper.makeProduct('Playbooks'), pluginId: 'playbooks', baseURL: '/playbooks', switcherLinkURL: '/playbooks'};

const boardKind: ChannelKindRegistration = {
    id: 'board-kind',
    pluginId: 'boards',
    kind: 'board',
    matcher: (_state, channel) => channel.id === roadmap.id,
};

type Unreads = {mentions?: number; urgent?: number};

type StateOptions = {
    railFlag?: 'true' | 'false';
    user?: typeof admin;
    channels?: Unreads;
    boards?: Unreads;
    hidden?: string[];
    status?: string;
    currentTeamId?: string;
    mobile?: boolean;
};

function getState({
    railFlag = 'true',
    user = admin,
    channels = {},
    boards = {},
    hidden = [],
    status = 'online',
    currentTeamId = team.id,
    mobile = false,
}: StateOptions = {}): DeepPartial<GlobalState> {
    const member = (channelId: string, {mentions = 0, urgent = 0}: Unreads) => TestHelper.getChannelMembershipMock({
        channel_id: channelId,
        user_id: user.id,
        mention_count: mentions,
        mention_count_root: mentions,
        urgent_mention_count: urgent,
        msg_count: 5,
        msg_count_root: 5,
    });

    return {
        entities: {
            general: {config: {
                FeatureFlagProductRail: railFlag,
                CollapsedThreads: CollapsedThreads.DISABLED,
                AppDownloadLink: 'https://mattermost.com/download',
            }},
            teams: {
                currentTeamId,
                teams: {[team.id]: team},
                myMembers: {[team.id]: TestHelper.getTeamMembershipMock({team_id: team.id, user_id: user.id})},
            },
            users: {currentUserId: user.id, profiles: {[user.id]: user}, statuses: {[user.id]: status}},
            roles: {
                roles: {
                    system_admin: TestHelper.getRoleMock({id: 'system_admin', name: 'system_admin', permissions: [Permissions.SYSCONSOLE_READ_ABOUT_EDITION_AND_LICENSE]}),
                    system_user: TestHelper.getRoleMock({id: 'system_user', name: 'system_user', permissions: []}),
                },
            },
            channels: {
                currentChannelId: townSquare.id,
                channels: {[townSquare.id]: townSquare, [roadmap.id]: roadmap},
                channelsInTeam: {[team.id]: new Set([townSquare.id, roadmap.id])},
                myMembers: {
                    [townSquare.id]: member(townSquare.id, channels),
                    [roadmap.id]: member(roadmap.id, boards),
                },
                messageCounts: {[townSquare.id]: {total: 5, root: 5}, [roadmap.id]: {total: 5, root: 5}},
            },
            threads: {countsIncludingDirect: {}, counts: {}},
            preferences: {
                myPreferences: {
                    'sidebar_settings--product_rail_hidden_items': {category: 'sidebar_settings', name: 'product_rail_hidden_items', user_id: user.id, value: JSON.stringify(hidden)},
                },
            },
        },
        plugins: {components: {Product: [playbooks], ChannelKind: [boardKind]} as unknown as GlobalState['plugins']['components']},
        views: {
            productRail: {section: 'channels', lastPathByTeam: {}, lastPathsLoaded: false},
            ...(mobile ? {browser: {windowSize: WindowSizes.MOBILE_VIEW}} : {}),
        },
    };
}

function renderApp(pathname: string, state: DeepPartial<GlobalState>) {
    const history = createMemoryHistory({initialEntries: [pathname]});
    const result = renderWithContext(
        <>
            <LeftControls productId={null}/>
            <RightControls productId={null}/>
            <ProductRail/>
        </>,
        state,
        {history},
    );
    return {...result, history};
}

const switcherButtons = () => document.querySelectorAll('#switchProductMenuButton');
const userMenuButtons = () => document.querySelectorAll('#userAccountMenuButton');
const inRail = (id: string) => document.querySelector(`.ProductRail .ProductRail__bottom #${id}`);
const inLeftHeader = (id: string) => document.querySelector(`.globalHeader-leftControls #${id}`);
const inRightHeader = (id: string) => document.querySelector(`.globalHeader-rightControls #${id}`);

function expectMenusInRail() {
    expect(switcherButtons()).toHaveLength(1);
    expect(userMenuButtons()).toHaveLength(1);
    expect(inRail('switchProductMenuButton')).toBeInTheDocument();
    expect(inRail('userAccountMenuButton')).toBeInTheDocument();
    expect(inLeftHeader('switchProductMenuButton')).not.toBeInTheDocument();
    expect(inRightHeader('userAccountMenuButton')).not.toBeInTheDocument();
}

function expectMenusInHeader() {
    expect(switcherButtons()).toHaveLength(1);
    expect(userMenuButtons()).toHaveLength(1);
    expect(inLeftHeader('switchProductMenuButton')).toBeInTheDocument();
    expect(inRightHeader('userAccountMenuButton')).toBeInTheDocument();
    expect(document.querySelector('.ProductRail #switchProductMenuButton')).not.toBeInTheDocument();
    expect(document.querySelector('.ProductRail #userAccountMenuButton')).not.toBeInTheDocument();
}

describe('ProductRail menus: edge cases', () => {
    beforeEach(() => {
        localStorage.clear();
        for (const key of Object.keys(mockContainerProps)) {
            delete mockContainerProps[key];
        }
        for (const key of Object.keys(mockSubMenuProps)) {
            delete mockSubMenuProps[key];
        }
    });

    describe('where the menus sit', () => {
        test('should put them in the header in mobile view, where the rail never shows', () => {
            renderApp('/team-one/channels/town-square', getState({mobile: true}));

            // The rail stays in the page at mobile widths, only hidden by CSS, so it must not hold the menus too.
            expectMenusInHeader();
        });

        test('should put them in the header with no current team', () => {
            renderApp('/team-one/channels/town-square', getState({currentTeamId: ''}));

            expectMenusInHeader();
        });

        test('should move them to the header, without duplicating, on navigating to a backstage page and back', async () => {
            const {history} = renderApp('/team-one/channels/town-square', getState());
            expectMenusInRail();

            await act(async () => {
                history.push('/team-one/integrations');
            });
            expectMenusInHeader();

            await act(async () => {
                history.push('/team-one/channels/town-square');
            });
            expectMenusInRail();
        });

        test('should move them to the header, without duplicating, when the window becomes mobile width and back', () => {
            const {updateStoreState} = renderApp('/team-one/channels/town-square', getState());
            expectMenusInRail();

            updateStoreState({views: {browser: {windowSize: WindowSizes.MOBILE_VIEW}}} as DeepPartial<GlobalState>);
            expectMenusInHeader();

            updateStoreState({views: {browser: {windowSize: WindowSizes.DESKTOP_VIEW}}} as DeepPartial<GlobalState>);
            expectMenusInRail();
        });

        test('should keep the element ids of both menus and their buttons unchanged in the rail', async () => {
            renderApp('/team-one/channels/town-square', getState());

            await userEvent.click(screen.getByRole('button', {name: 'Open product menu'}));
            expect(await screen.findByRole('menu', {name: 'Product menu'})).toHaveAttribute('id', 'switchProductMenu');
            await userEvent.keyboard('{Escape}');
            await waitFor(() => expect(document.getElementById('switchProductMenu')).not.toBeInTheDocument());

            await userEvent.click(screen.getByRole('button', {name: 'User\'s account menu'}));
            await waitFor(() => expect(document.getElementById('userAccountMenu')).toBeInTheDocument());
        });

        test('should keep the #CustomizeYourExperienceTour wrapper and the settings button in the header while the rail shows', () => {
            renderApp('/team-one/channels/town-square', getState());

            const wrapper = document.querySelector('.globalHeader-rightControls #CustomizeYourExperienceTour');
            expect(wrapper).toBeInTheDocument();
            expect(wrapper!.querySelector('[data-testid="settings-button"]')).toBeInTheDocument();
            expect(wrapper!.querySelector('#userAccountMenuButton')).not.toBeInTheDocument();
        });

        test('should let the onboarding tasks open the user menu by its button id while it sits in the rail', async () => {
            renderApp('/team-one/channels/town-square', getState());
            expect(userMenuButtons()).toHaveLength(1);

            act(() => openMenu('userAccountMenuButton'));

            await waitFor(() => expect(document.getElementById('userAccountMenu')).toBeInTheDocument());
        });
    });

    describe('placement', () => {
        test('should anchor both rail menus bottom/right and open them bottom/left, to the right of the rail', () => {
            renderApp('/team-one/channels/town-square', getState());

            for (const id of ['switchProductMenu', 'userAccountMenu']) {
                expect(mockContainerProps[id].anchorOrigin).toEqual({vertical: 'bottom', horizontal: 'right'});
                expect(mockContainerProps[id].transformOrigin).toEqual({vertical: 'bottom', horizontal: 'left'});
            }
            expect(mockContainerProps.switchProductMenu.menuButtonTooltip.isVertical).toBe(false);
        });

        test('should keep the header placements as before with the rail off', () => {
            renderApp('/team-one/channels/town-square', getState({railFlag: 'false'}));

            expect(mockContainerProps.switchProductMenu.anchorOrigin).toBeUndefined();
            expect(mockContainerProps.switchProductMenu.transformOrigin).toBeUndefined();
            expect(mockContainerProps.switchProductMenu.menuButtonTooltip.isVertical).toBe(true);
            expect(mockContainerProps.userAccountMenu.anchorOrigin).toEqual({vertical: 'bottom', horizontal: 'right'});
            expect(mockContainerProps.userAccountMenu.transformOrigin).toEqual({vertical: 'top', horizontal: 'right'});
        });

        test('should not force the Do not disturb submenu to open on the left from the rail', async () => {
            renderApp('/team-one/channels/town-square', getState());

            await userEvent.click(screen.getByRole('button', {name: 'User\'s account menu'}));
            await waitFor(() => expect(mockSubMenuProps['userAccountMenu.dndSubMenu']).toBeDefined());

            // The submenu picks its side from the space around it, and the rail sits at the left edge,
            // so nothing has to be passed down from inRail; it must just not be forced left.
            expect(mockSubMenuProps['userAccountMenu.dndSubMenu'].forceOpenOnLeft).toBeFalsy();
        });

        test('should give the rail menu buttons 40x40 targets', () => {
            const scss = fs.readFileSync(path.join(__dirname, 'product_rail.scss'), 'utf8');
            const block = scss.match(/&__menuButton,\s*\.userAccountMenu_menuButton\s*\{([^}]*)/);

            expect(block).not.toBeNull();
            expect(block![1]).toMatch(/\bwidth:\s*40px;/);
            expect(block![1]).toMatch(/\bheight:\s*40px;/);
        });

        test('should give the rail switcher an icon-only button with the rail class, and the header one its old class', () => {
            const {unmount} = renderApp('/team-one/channels/town-square', getState());
            expect(inRail('switchProductMenuButton')).toHaveClass('ProductRail__menuButton');
            expect(inRail('switchProductMenuButton')).not.toHaveClass('HeaderIconButton');
            unmount();

            renderApp('/team-one/channels/town-square', getState({railFlag: 'false'}));
            expect(inLeftHeader('switchProductMenuButton')).toHaveClass('HeaderIconButton', 'globalHeader-leftControls-productMenuButton');
        });
    });

    describe('switcher contents', () => {
        test('should offer a regular user Download Apps and About from the rail switcher, but no System Console', async () => {
            renderApp('/team-one/channels/town-square', getState({user: regular}));

            await userEvent.click(screen.getByRole('button', {name: 'Open product menu'}));

            expect(await screen.findByRole('menuitem', {name: /Download Apps/})).toBeInTheDocument();
            expect(screen.getByRole('menuitem', {name: /^About/})).toBeInTheDocument();
            expect(screen.queryByRole('menuitem', {name: /System Console/})).not.toBeInTheDocument();
        });
    });

    describe('user menu in the rail', () => {
        test.each([
            ['online', 'online', 'Online'],
            ['away', 'away', 'Away'],
            ['dnd', 'do-not-disturb', 'Do not disturb'],
        ])('should show the %s status on the rail user menu button', (status, badge, label) => {
            renderApp('/team-one/channels/town-square', getState({status}));

            const button = inRail('userAccountMenuButton') as HTMLElement;
            expect(button.querySelector(`.userAccountMenu_statusBadge--${badge}`)).toBeInTheDocument();
            expect(button).toHaveTextContent(`Status is "${label}".`);
        });

        test('should offer status, profile and log out from the rail user menu', async () => {
            renderApp('/team-one/channels/town-square', getState());

            await userEvent.click(screen.getByRole('button', {name: 'User\'s account menu'}));

            expect(await screen.findByRole('menuitem', {name: /Away/})).toBeInTheDocument();
            expect(screen.getByRole('menuitem', {name: /Profile/})).toBeInTheDocument();
            expect(screen.getByRole('menuitem', {name: /Log out/})).toBeInTheDocument();
        });
    });

    describe('keyboard', () => {
        test('should end the rail\'s tab order with the switcher, then the user menu', async () => {
            renderApp('/team-one/channels/town-square', getState());

            const rail = document.querySelector('.ProductRail')!;
            const focusables = [...rail.querySelectorAll<HTMLElement>('a[href], button, [tabindex]:not([tabindex="-1"])')];
            const switcher = document.getElementById('switchProductMenuButton')!;
            const userButton = document.getElementById('userAccountMenuButton')!;

            expect(focusables.slice(-2)).toEqual([switcher, userButton]);
            expect(focusables.indexOf(screen.getByRole('link', {name: 'Channels'}))).toBeLessThan(focusables.indexOf(switcher));

            switcher.focus();
            await userEvent.tab();
            expect(userButton).toHaveFocus();
        });

        test.each([
            ['switchProductMenuButton', 'switchProductMenu'],
            ['userAccountMenuButton', 'userAccountMenu'],
        ])('should close the rail menu on Escape and return focus to #%s', async (buttonId, menuId) => {
            renderApp('/team-one/channels/town-square', getState());

            const button = document.getElementById(buttonId)!;
            await userEvent.click(button);
            await waitFor(() => expect(document.getElementById(menuId)).toBeInTheDocument());

            await userEvent.keyboard('{Escape}');

            await waitFor(() => expect(document.getElementById(menuId)).not.toBeInTheDocument());
            await waitFor(() => expect(button).toHaveFocus());
        });
    });

    describe('urgent mentions in accessible names', () => {
        test('should say "1 urgent mention" for a single urgent mention', () => {
            renderApp('/playbooks', getState({channels: {mentions: 1, urgent: 1}}));

            expect(screen.getByRole('link', {name: 'Channels, 1 urgent mention'})).toBeInTheDocument();
        });

        test('should count every mention as urgent once any is', () => {
            renderApp('/playbooks', getState({channels: {mentions: 3, urgent: 1}}));

            expect(screen.getByRole('link', {name: 'Channels, 3 urgent mentions'})).toBeInTheDocument();
        });

        test('should say the plain singular with one ordinary mention', () => {
            renderApp('/playbooks', getState({channels: {mentions: 1}}));

            expect(screen.getByRole('link', {name: 'Channels, 1 mention'})).toBeInTheDocument();
        });

        test('should give the active item its plain name, even with urgent mentions', () => {
            renderApp('/team-one/channels/town-square', getState({channels: {mentions: 2, urgent: 2}}));

            // Seen from a channel, Channels is the active item: no count, urgent or not.
            expect(screen.getByRole('link', {name: 'Channels'})).toBeInTheDocument();
            expect(screen.queryByRole('link', {name: /^Channels, /})).toBeNull();
        });

        test('should give the More products button a mention count, but not say urgent, for urgent mentions in it', () => {
            renderApp('/playbooks', getState({boards: {mentions: 2, urgent: 2}, hidden: ['boards']}));

            // Unlike the rail items, More products does not say urgent (its badge is styled urgent).
            const more = screen.getByRole('button', {name: 'More products, 2 mentions'});
            expect(more.querySelector('.ProductRail__badge')).toHaveClass('ProductRail__badge--urgent');
        });
    });

    describe('source checks', () => {
        test('should keep the new message in en.json matching its defineMessages source', () => {
            const en = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../i18n/en.json'), 'utf8'));
            const source = fs.readFileSync(path.join(__dirname, 'product_rail.tsx'), 'utf8');

            expect(en['product_rail.itemLabelWithUrgentMentions'].defaultMessage).toBe('{label}, {count, plural, one {# urgent mention} other {# urgent mentions}}');
            expect(source).toContain(`defaultMessage: '${en['product_rail.itemLabelWithUrgentMentions'].defaultMessage}'`);
            expect(source).toContain(`description: '${en['product_rail.itemLabelWithUrgentMentions'].description}'`);
        });
    });
});
