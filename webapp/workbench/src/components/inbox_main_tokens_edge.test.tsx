// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.5: inbox rows use the divider token, the unread dot is primary, the error is errorText.

import {render, screen, within} from '@testing-library/react';
import React from 'react';

import InboxMain from './inbox_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetInbox} from '../inbox_store';
import {sp} from '../style_tokens';
import type {InboxItem} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listInbox: jest.fn(),
    markInboxRead: jest.fn(),
    markAllInboxRead: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const mk = (id: string, extra: Partial<InboxItem> = {}): InboxItem => ({id, user_id: 'me', kind: 'mention', team_id: 't', channel_id: 'c', post_id: `post-${id}`, root_id: '', activity_id: 'a', actor_id: 'u1', snippet: `snippet ${id}`, create_at: Date.now() - 120000, read_at: 0, ...extra});
const host = {
    entities: {
        teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}},
        users: {profiles: {u1: {username: 'ann'}}},
    },
};

beforeEach(() => {
    jest.resetAllMocks();
    resetInbox();
    setHostStore({getState: () => host, subscribe: () => () => {}});
    mocked.listInbox.mockResolvedValue({items: [], unread_count: 0});
});
afterEach(() => {
    setHostStore(null);
});

const load = async (items: InboxItem[]) => {
    mocked.listInbox.mockResolvedValue({items, unread_count: items.filter((i) => !i.read_at).length});
    render(<InboxMain/>);
    return screen.findByRole('list', {name: 'Inbox items'});
};

describe('root and header', () => {
    test('root: panelBg, text, padding space24', async () => {
        const list = await load([]);
        const root = list.parentElement as HTMLElement;
        expect(root.style.background).toBe(sp.panelBg);
        expect(root.style.color).toBe(sp.text);
        expect(root.style.padding).toBe(sp.space24);
    });

    test('Mark all as read: 1px sp.border, radius4, padding space4 space12', async () => {
        await load([]);
        const b = screen.getByRole('button', {name: 'Mark all as read'});
        expect(b.style.border).toBe(`1px solid ${sp.border}`);
        expect(b.style.borderRadius).toBe(sp.radius4);
        expect(b.style.padding).toBe(`${sp.space4} ${sp.space12}`);
    });
});

describe('rows', () => {
    test('a linked row has a 1px sp.divider bottom border (not sp.border) and space8 space4 padding', async () => {
        const list = await load([mk('a')]);
        const row = within(list).getByRole('link');
        expect(row.style.borderBottom).toBe(`1px solid ${sp.divider}`);
        expect(row.style.borderBottom).not.toContain(sp.border);
        expect(row.style.padding).toBe(`${sp.space8} ${sp.space4}`);
    });

    test('a row without a link target (no post id) is a div with the same divider', async () => {
        const list = await load([mk('b', {post_id: ''})]);
        expect(within(list).queryAllByRole('link')).toHaveLength(0);
        const row = within(list).getByText(/snippet b/).parentElement as HTMLElement;
        expect(row.tagName).toBe('DIV');
        expect(row.style.borderBottom).toBe(`1px solid ${sp.divider}`);
    });

    test('unread dot background is sp.primary', async () => {
        const list = await load([mk('a')]);
        const dot = within(list).getByTestId('unread-dot');
        expect(dot.style.background).toBe(sp.primary);
    });

    test('a read row has no dot and no primary fill', async () => {
        const list = await load([mk('a', {read_at: 5})]);
        expect(within(list).queryByTestId('unread-dot')).toBeNull();
    });

    test('kind and time labels use fontSize12', async () => {
        const list = await load([mk('a')]);
        expect(within(list).getByText('Mention').style.fontSize).toBe(sp.fontSize12);
    });
});

describe('error', () => {
    test('error line is errorText with space8 0 margin; Retry has marginLeft space8 and sp.border', async () => {
        mocked.listInbox.mockRejectedValueOnce(new Error('down'));
        render(<InboxMain/>);
        const alert = await screen.findByRole('alert');
        expect(alert.style.color).toBe(sp.errorText);
        expect(alert.style.margin).toBe(`${sp.space8} 0`);
        const retry = within(alert).getByRole('button', {name: 'Retry'});
        expect(retry.style.marginLeft).toBe(sp.space8);
        expect(retry.style.border).toBe(`1px solid ${sp.border}`);
    });
});

describe('Load more', () => {
    test('a full page (60) shows Load more with marginTop space12 and the shared button border', async () => {
        await load(Array.from({length: 60}, (_, i) => mk(`m${i}`, {create_at: 100000 - i, read_at: 1})));
        const more = screen.getByRole('button', {name: 'Load more'});
        expect(more.style.marginTop).toBe(sp.space12);
        expect(more.style.border).toBe(`1px solid ${sp.border}`);
    });

    test('a short page (59) shows no Load more', async () => {
        await load(Array.from({length: 59}, (_, i) => mk(`n${i}`, {create_at: 100000 - i, read_at: 1})));
        expect(screen.queryByRole('button', {name: 'Load more'})).toBeNull();
    });
});
