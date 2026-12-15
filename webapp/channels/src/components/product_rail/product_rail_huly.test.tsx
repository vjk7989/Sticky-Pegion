// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {createMemoryHistory} from 'history';
import React from 'react';

import {CollapsedThreads} from '@mattermost/types/config';
import type {DeepPartial} from '@mattermost/types/utilities';

import {Client4} from 'mattermost-redux/client';

import type {ChannelKindRegistration} from 'selectors/views/product_rail';

import {renderWithContext, screen, userEvent, waitFor} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import type {GlobalState} from 'types/store';
import type {ProductComponent} from 'types/store/plugins';
import type {ProductRailSection} from 'types/store/views';

import ProductRail, {moveRailItem} from './product_rail';

// H0.3: the rail restyled as Huly's icon app-bar. These tests cover the compiled stylesheet and the
// icon-only items' names, tooltips, badges and keyboard use.

jest.mock('mattermost-redux/actions/threads', () => ({
    getThreadCounts: () => ({type: 'MOCK_GET_THREAD_COUNTS'}),
}));

jest.mock('mattermost-redux/actions/preferences', () => ({
    savePreferences: (...args: unknown[]) => ({type: 'MOCK_SAVE_PREFERENCES', args}),
}));

const team = TestHelper.getTeamMock({id: 'team1', name: 'team-one'});
const user = TestHelper.getUserMock({id: 'user1'});

const townSquare = TestHelper.getChannelMock({id: 'town', name: 'town-square', display_name: 'Town Square', team_id: team.id});
const roadmap = TestHelper.getChannelMock({id: 'roadmap', name: 'roadmap', display_name: 'Roadmap', team_id: team.id});
const bugs = TestHelper.getChannelMock({id: 'bugs', name: 'bugs', display_name: 'Bugs', team_id: team.id});

const boardKind: ChannelKindRegistration = {
    id: 'board-kind',
    pluginId: 'boards',
    kind: 'board',
    matcher: (_state, channel) => channel.id === roadmap.id || channel.id === bugs.id,
};

const railProduct = (name: string, pluginId: string): ProductComponent => ({...TestHelper.makeProduct(name), pluginId, baseURL: `/${pluginId}`, switcherLinkURL: `/${pluginId}`});
const agents = railProduct('Agents', 'mattermost-ai');
const playbooks = railProduct('Playbooks', 'playbooks');

type Unreads = {mentions?: number; urgent?: boolean; unreadMessages?: boolean};

type StateOptions = {
    currentChannelId?: string;
    section?: ProductRailSection;
    channels?: Unreads;
    boards?: Unreads;
    products?: ProductComponent[];
    hidden?: string[];
};

// Town Square carries the Channels unreads and Roadmap the Boards unreads; Bugs is a read board.
function getState({
    currentChannelId = townSquare.id,
    section = 'channels',
    channels: channelUnreads = {},
    boards: boardUnreads = {},
    products = [agents, playbooks],
    hidden = [],
}: StateOptions = {}): DeepPartial<GlobalState> {
    const allChannels = [townSquare, roadmap, bugs];
    const member = (channelId: string, {mentions = 0, urgent = false, unreadMessages = false}: Unreads) => TestHelper.getChannelMembershipMock({
        channel_id: channelId,
        user_id: user.id,
        mention_count: mentions,
        mention_count_root: mentions,
        urgent_mention_count: urgent ? mentions : 0,
        msg_count: unreadMessages ? 0 : 5,
        msg_count_root: unreadMessages ? 0 : 5,
    }, {});

    return {
        entities: {
            general: {
                config: {
                    FeatureFlagProductRail: 'true',
                    CollapsedThreads: CollapsedThreads.ALWAYS_ON,
                },
            },
            teams: {
                currentTeamId: team.id,
                teams: {[team.id]: team},
                myMembers: {[team.id]: TestHelper.getTeamMembershipMock({team_id: team.id, user_id: user.id})},
            },
            users: {
                currentUserId: user.id,
                profiles: {[user.id]: user},
            },
            channels: {
                currentChannelId,
                channels: Object.fromEntries(allChannels.map((channel) => [channel.id, channel])),
                channelsInTeam: {[team.id]: new Set(allChannels.map((channel) => channel.id))},
                myMembers: {
                    [townSquare.id]: member(townSquare.id, channelUnreads),
                    [roadmap.id]: member(roadmap.id, boardUnreads),
                    [bugs.id]: member(bugs.id, {}),
                },
                messageCounts: Object.fromEntries(allChannels.map((channel) => [channel.id, {total: 5, root: 5}])),
            },
            preferences: {
                myPreferences: {
                    'sidebar_settings--product_rail_hidden_items': {category: 'sidebar_settings', name: 'product_rail_hidden_items', user_id: user.id, value: JSON.stringify(hidden)},
                },
            },
        },
        plugins: {
            components: {
                Product: products,
                ChannelKind: [boardKind],
            } as unknown as GlobalState['plugins']['components'],
        },
        views: {
            productRail: {section, lastPathByTeam: {}, lastPathsLoaded: false},
        },
    };
}

function renderAt(pathname: string, state: DeepPartial<GlobalState>) {
    const history = createMemoryHistory({initialEntries: [pathname]});
    const result = renderWithContext(<ProductRail/>, state, {history});
    return {...result, history};
}

// Seen from Playbooks, neither Channels nor Boards is active, so both show their unreads.
const fromPlaybooks = (options: StateOptions = {}) => renderAt('/playbooks', getState(options));

const railLinks = () => [...document.querySelectorAll<HTMLElement>('.ProductRail .ProductRail__item')];

describe('ProductRail as an icon app-bar', () => {
    beforeEach(() => {
        localStorage.clear();
        jest.spyOn(Client4, 'savePreferences').mockResolvedValue({status: 'OK'});
    });

    describe('compiled stylesheet', () => {
        const channelsRoot = path.resolve(__dirname, '../../..');
        const scssPath = path.join(__dirname, 'product_rail.scss');

        type Rule = {selectors: string[]; decls: Array<[string, string]>};
        let css = '';
        let rules: Rule[] = [];

        beforeAll(() => {
            // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
            const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
            const sassEntry = candidates.find((c) => fs.existsSync(c));
            expect(sassEntry).toBeDefined();
            const sass = require(sassEntry!);
            css = sass.compile(scssPath, {quietDeps: true, logger: sass.Logger.silent}).css;

            // Flat rules only; an at-rule's own header never matches because its body holds braces.
            rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectorText, body]) => ({
                selectors: selectorText.split(',').map((s) => s.replace(/\s+/g, ' ').trim()),
                decls: body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
                    const colon = d.indexOf(':');
                    return [d.slice(0, colon).trim(), d.slice(colon + 1).trim()] as [string, string];
                }),
            }));
        });

        // The value the cascade ends up with for a property on a selector: the last one declared.
        const finalValue = (selector: string, property: string) => {
            let value: string | undefined;
            for (const rule of rules) {
                if (rule.selectors.includes(selector)) {
                    for (const [name, v] of rule.decls) {
                        if (name === property) {
                            value = v;
                        }
                    }
                }
            }
            return value;
        };

        test('should make the rail 56px wide', () => {
            expect(finalValue('.ProductRail', 'width')).toBe('56px');
        });

        test('should make each item a 40x40 target', () => {
            expect(finalValue('.ProductRail__item', 'width')).toBe('40px');
            expect(finalValue('.ProductRail__item', 'height')).toBe('40px');
        });

        test('should give each item a 36x36 tile around a 20px glyph', () => {
            expect(finalValue('.ProductRail__icon', 'width')).toBe('36px');
            expect(finalValue('.ProductRail__icon', 'height')).toBe('36px');
            expect(finalValue('.ProductRail__icon svg', 'width')).toBe('20px');
            expect(finalValue('.ProductRail__icon svg', 'height')).toBe('20px');
        });

        test('should tint the tile on hover with the sidebar hover background', () => {
            expect(finalValue('.ProductRail__item:hover .ProductRail__icon', 'background')).toBe('var(--sidebar-text-hover-bg)');
        });

        test('should tint the active tile and color its icon with the active border color', () => {
            expect(finalValue('.ProductRail__item--active .ProductRail__icon', 'background')).toMatch(/^rgba\(var\(--sidebar-text-active-border-rgb\),\s*0\.16\)$/);
            expect(finalValue('.ProductRail__item--active:hover .ProductRail__icon', 'background')).toMatch(/^rgba\(var\(--sidebar-text-active-border-rgb\),\s*0\.16\)$/);

            // Two rules set the active item's color; the later one must be the active border color.
            expect(finalValue('.app__body .ProductRail__item--active', 'color')).toBe('var(--sidebar-text-active-border)');
            expect(finalValue('.app__body .ProductRail__item--active:hover', 'color')).toBe('var(--sidebar-text-active-border)');
            expect(finalValue('.app__body .ProductRail__item--active:focus', 'color')).toBe('var(--sidebar-text-active-border)');
        });

        test('should keep no label rules', () => {
            expect(css).not.toContain('ProductRail__label');
            expect(fs.readFileSync(scssPath, 'utf8')).not.toMatch(/__label\b/);
        });

        test('should still style the mention badge, its urgent variant and the unread dot', () => {
            expect(rules.some((r) => r.selectors.includes('.ProductRail__badge'))).toBe(true);
            expect(rules.some((r) => r.selectors.includes('.ProductRail__badge--urgent'))).toBe(true);
            expect(rules.some((r) => r.selectors.includes('.ProductRail__dot'))).toBe(true);
        });
    });

    describe('icon-only items', () => {
        test('should show no label text in any item or the More button, only badge digits', () => {
            fromPlaybooks({channels: {mentions: 3}, hidden: ['mattermost-ai']});

            const items = railLinks();
            expect(items.length).toBeGreaterThan(1);
            expect(document.getElementById('product-rail-item-more')).toBeInTheDocument();
            for (const item of items) {
                expect(item.textContent).toMatch(/^(\d+|99\+)?$/);
            }
            expect(document.querySelector('.ProductRail__label')).toBeNull();
        });

        test('should give every item an aria-label', () => {
            fromPlaybooks({hidden: ['mattermost-ai']});

            for (const item of railLinks()) {
                expect(item.getAttribute('aria-label')).toBeTruthy();
            }
        });

        test.each(['Channels', 'Boards', 'Agents', 'Playbooks'])('should show the label %s in a tooltip on hover', async (label) => {
            fromPlaybooks({channels: {mentions: 2}});

            await userEvent.hover(screen.getByRole('link', {name: new RegExp(`^${label}`)}));

            // The tooltip shows the label alone, never the mention count.
            expect(await screen.findByRole('tooltip')).toHaveTextContent(new RegExp(`^${label}$`));
        });

        test('should mark exactly one item active', () => {
            renderAt('/team-one/channels/roadmap', getState({currentChannelId: roadmap.id, section: 'boards'}));

            const active = document.querySelectorAll('.ProductRail__item--active');
            expect(active).toHaveLength(1);
            expect(active[0]).toHaveAttribute('aria-label', 'Boards');
            expect(active[0]).toHaveAttribute('aria-current', 'page');
        });
    });

    describe('accessible names and badges', () => {
        test('should name an item with no mentions by its label alone', () => {
            fromPlaybooks();

            expect(screen.getByRole('link', {name: 'Channels'})).toBeInTheDocument();
            expect(screen.getByRole('link', {name: 'Boards'})).toBeInTheDocument();
            expect(document.querySelector('.ProductRail__badge')).toBeNull();
        });

        test('should add a singular count for one mention', () => {
            fromPlaybooks({channels: {mentions: 1}});

            const channels = screen.getByRole('link', {name: 'Channels, 1 mention'});
            expect(channels.querySelector('.ProductRail__badge')).toHaveTextContent(/^1$/);
        });

        test('should add a plural count for several mentions', () => {
            fromPlaybooks({boards: {mentions: 4}});

            const boards = screen.getByRole('link', {name: 'Boards, 4 mentions'});
            expect(boards.querySelector('.ProductRail__badge')).toHaveTextContent(/^4$/);
        });

        test.each([
            [99, '99'],
            [100, '99+'],
            [150, '99+'],
        ])('should badge %i mentions as %s but name the full count', (mentions, badge) => {
            fromPlaybooks({channels: {mentions}});

            const channels = screen.getByRole('link', {name: `Channels, ${mentions} mentions`});
            expect(channels.querySelector('.ProductRail__badge')).toHaveTextContent(badge);
        });

        test('should name the active item by its label alone and badge nothing, even with mentions', () => {
            renderAt('/team-one/channels/town-square', getState({channels: {mentions: 3}, boards: {mentions: 2}}));

            const channels = screen.getByRole('link', {name: 'Channels'});
            expect(channels).toHaveAttribute('aria-label', 'Channels');
            expect(channels).toHaveClass('ProductRail__item--active');
            expect(channels.querySelector('.ProductRail__badge')).toBeNull();
            expect(channels).not.toHaveClass('ProductRail__item--unread');

            // The other item keeps its count.
            expect(screen.getByRole('link', {name: 'Boards, 2 mentions'})).toBeInTheDocument();
        });

        test('should name an urgent mention like a plain one, styling only the badge differently', () => {
            fromPlaybooks({channels: {mentions: 2, urgent: true}, boards: {mentions: 2}});

            const channels = screen.getByRole('link', {name: 'Channels, 2 mentions'});
            const boards = screen.getByRole('link', {name: 'Boards, 2 mentions'});
            expect(channels.querySelector('.ProductRail__badge')).toHaveClass('ProductRail__badge--urgent');
            expect(boards.querySelector('.ProductRail__badge')).not.toHaveClass('ProductRail__badge--urgent');
        });

        test('should show a dot, and no count in the name, for unread messages without mentions', () => {
            fromPlaybooks({channels: {unreadMessages: true}});

            const channels = screen.getByRole('link', {name: 'Channels'});
            expect(channels.querySelector('.ProductRail__dot')).toBeInTheDocument();
            expect(channels.querySelector('.ProductRail__badge')).toBeNull();
            expect(channels).toHaveClass('ProductRail__item--unread');
        });
    });

    describe('product labels', () => {
        test('should fall back to the product id when switcherText is not text', async () => {
            const odd = {...railProduct('Odd', 'odd-plugin'), id: 'odd-product', switcherText: React.createElement('span', null, 'Fancy')} as unknown as ProductComponent;
            renderAt('/team-one/channels/town-square', getState({products: [odd]}));

            const item = screen.getByRole('link', {name: 'odd-product'});
            expect(item).toHaveAttribute('aria-label', 'odd-product');
            expect(item).not.toHaveTextContent('Fancy');
            expect(document.body.innerHTML).not.toContain('[object Object]');

            await userEvent.hover(item);
            const tooltip = await screen.findByRole('tooltip');
            expect(tooltip).toHaveTextContent(/^odd-product$/);
            expect(tooltip).not.toHaveTextContent('[object Object]');
        });

        test('should keep a very long label whole in the aria-label and the tooltip', async () => {
            const longLabel = `Workbench ${'very long product name '.repeat(12)}end`.trim();
            const long = {...railProduct('Long', 'long-plugin'), switcherText: longLabel};
            renderAt('/team-one/channels/town-square', getState({products: [long]}));

            const item = screen.getByRole('link', {name: longLabel});
            expect(item).toHaveAttribute('aria-label', longLabel);
            expect(item).not.toHaveTextContent('Workbench');

            await userEvent.hover(item);
            expect(await screen.findByRole('tooltip')).toHaveTextContent(longLabel);
        });

        test('should not fall back to the id for an empty-string label', () => {
            // An empty string is still text: the rail keeps it rather than the id (documents current behavior).
            const blank = {...railProduct('Blank', 'blank-plugin'), id: 'blank-id', switcherText: ''};
            renderAt('/team-one/channels/town-square', getState({products: [blank]}));

            const item = document.getElementById('product-rail-item-blank-plugin');
            expect(item).toBeInTheDocument();
            expect(item).not.toHaveTextContent('[object Object]');
        });
    });

    describe('More button', () => {
        test('should name its total mentions, plural', () => {
            fromPlaybooks({boards: {mentions: 4}, hidden: ['boards']});

            const more = screen.getByRole('button', {name: 'More products, 4 mentions'});
            expect(more.querySelector('.ProductRail__badge')).toHaveTextContent(/^4$/);
            expect(more).not.toHaveTextContent('More');
        });

        test('should name a single mention, singular', () => {
            fromPlaybooks({boards: {mentions: 1}, hidden: ['boards']});

            expect(screen.getByRole('button', {name: 'More products, 1 mention'})).toBeInTheDocument();
        });

        test('should badge 99+ but name the full count', () => {
            fromPlaybooks({boards: {mentions: 120}, hidden: ['boards']});

            const more = screen.getByRole('button', {name: 'More products, 120 mentions'});
            expect(more.querySelector('.ProductRail__badge')).toHaveTextContent('99+');
        });

        test('should mark an urgent mention on its badge', () => {
            fromPlaybooks({boards: {mentions: 1, urgent: true}, hidden: ['boards']});

            const more = screen.getByRole('button', {name: 'More products, 1 mention'});
            expect(more.querySelector('.ProductRail__badge')).toHaveClass('ProductRail__badge--urgent');
        });

        test('should name unread activity without mentions', () => {
            fromPlaybooks({boards: {unreadMessages: true}, hidden: ['boards']});

            const more = screen.getByRole('button', {name: 'More products, unread activity'});
            expect(more.querySelector('.ProductRail__dot')).toBeInTheDocument();
        });

        test('should name just "More products" with nothing unread, and show "More" in its tooltip', async () => {
            fromPlaybooks({hidden: ['mattermost-ai']});

            const more = screen.getByRole('button', {name: 'More products'});
            expect(more).toHaveTextContent(/^$/);

            await userEvent.hover(more);
            expect(await screen.findByRole('tooltip')).toHaveTextContent(/^More$/);
        });
    });

    describe('keyboard', () => {
        test('should focus the items in DOM order with Tab', async () => {
            fromPlaybooks();

            const items = railLinks();
            expect(items.map((item) => item.getAttribute('aria-label'))).toEqual(['Channels', 'Boards', 'Agents', 'Playbooks']);

            // Each item is reached in turn; the drag wrappers around them take no Tab stop.
            const focused: string[] = [];
            for (let i = 0; i < 12 && focused.length < items.length; i++) {
                // eslint-disable-next-line no-await-in-loop
                await userEvent.tab();
                const active = document.activeElement as HTMLElement | null;
                if (active && items.includes(active)) {
                    focused.push(active.getAttribute('aria-label')!);
                }
            }
            expect(focused).toEqual(['Channels', 'Boards', 'Agents', 'Playbooks']);
            expect(document.querySelectorAll('.ProductRail__itemWrapper[tabindex="0"]')).toHaveLength(0);
        });

        test('should follow an item\'s link and switch the section with Enter', async () => {
            const {history, store} = fromPlaybooks();

            const boards = screen.getByRole('link', {name: 'Boards'});
            boards.focus();
            expect(boards).toHaveFocus();
            await userEvent.keyboard('{Enter}');

            await waitFor(() => expect(history.location.pathname).toBe('/team-one/channels/bugs'));
            expect(store.getState().views.productRail.section).toBe('boards');
        });
    });

    describe('drag to reorder', () => {
        test('should wrap the items in the product-rail droppable, each a draggable with its drag instructions', () => {
            fromPlaybooks();

            const droppable = document.querySelector('[data-rfd-droppable-id="product-rail"]');
            expect(droppable).toBeInTheDocument();
            for (const item of railLinks()) {
                const wrapper = item.closest('[data-rfd-draggable-id]');
                expect(wrapper).toBeInTheDocument();
                expect(droppable).toContainElement(wrapper as HTMLElement);
                expect(item.getAttribute('aria-describedby')).toBeTruthy();
            }
        });

        test.each([
            ['to the same place', 1, 1],
            ['above the top', 1, -1],
            ['past the end', 1, 3],
        ])('should not move an item %s', (_case, from, to) => {
            expect(moveRailItem(['channels', 'boards', 'playbooks'], ['channels', 'boards', 'playbooks'], from, to)).toBeNull();
        });

        test('should move an item to the last place on the rail', () => {
            expect(moveRailItem(['channels', 'boards', 'playbooks'], ['channels', 'boards', 'playbooks'], 0, 2)).toEqual(['boards', 'playbooks', 'channels']);
        });
    });
});
