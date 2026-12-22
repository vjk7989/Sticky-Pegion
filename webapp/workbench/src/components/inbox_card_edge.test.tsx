// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import InboxMain from './inbox_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetInbox} from '../inbox_store';
import type {InboxItem} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listInbox: jest.fn(),
    markInboxRead: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const item = (over: Partial<InboxItem>): InboxItem => ({id: 'i1', user_id: 'me', kind: 'card', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: '', actor_id: 'u1', snippet: '', create_at: Date.now(), read_at: 0, ...over});
const card = (over: Partial<InboxItem> = {}) => item({snippet: 'Moved to Checked', card_id: 'c1', card_title: 'Lease', ...over});

let teams: Record<string, {name: string}>;

async function show(...items: InboxItem[]) {
    mocked.listInbox.mockResolvedValue({items, unread_count: items.length});
    await act(async () => {
        render(<InboxMain/>);
    });
    return screen.getAllByRole('listitem').map((li) => ({
        text: li.textContent ?? '',
        href: li.querySelector('a')?.getAttribute('href') ?? null,
    }));
}

beforeEach(() => {
    jest.resetAllMocks();
    resetInbox();
    teams = {t: {name: 'loft'}, u: {name: 'other'}};
    const profiles = {u1: {username: 'ann'}};
    setHostStore({getState: () => ({entities: {teams: {currentTeamId: 't', teams}, users: {profiles}}}), subscribe: () => () => {}});
});
afterEach(() => setHostStore(null));

test('the row is label, actor, title and stage; the link uses the card\'s own team', async () => {
    const [row] = await show(card({team_id: 'u', card_id: 'c7', snippet: 'Created in New'}));
    expect(row.text).toMatch(/^Cardann: Lease — Created in New/);
    expect(row.href).toBe('/other/cards?card=c7');
});

test.each<[string, Partial<InboxItem>, string]>([
    ['empty title', {card_title: ''}, 'ann: Deleted card — Moved to Checked'],
    ['no title at all', {card_title: undefined}, 'ann: Deleted card — Moved to Checked'],
    ['blank title', {card_title: ' \t'}, 'ann: Deleted card — Moved to Checked'],
    ['no title and no text', {card_title: '', snippet: ''}, 'ann: Deleted card'],
    ['a title but no id', {card_id: undefined}, 'ann: Lease — Moved to Checked'],
    ['a title but an empty id', {card_id: ''}, 'ann: Lease — Moved to Checked'],
])('%s: the text and no link', async (_, over, text) => {
    const [row] = await show(card(over));
    expect(row.href).toBeNull();
    expect(screen.getByText(text)).toBeTruthy();
});

test.each(['', '   '])('text %p leaves no loose dash and keeps the link', async (snippet) => {
    const [row] = await show(card({snippet}));
    expect(screen.getByText('ann: Lease')).toBeTruthy();
    expect(row.href).toBe('/loft/cards?card=c1');
});

test('an unknown actor still gives a readable row', async () => {
    const [row] = await show(card({actor_id: 'gone'}));
    expect(row.text).toContain('Someone: Lease — Moved to Checked');
});

test('a card with a post id never links to the post', async () => {
    const [deleted] = await show(card({post_id: 'p1', card_title: ''}));
    expect(deleted.href).toBeNull();
});

test('script-like title and stage are text; id and team are escaped in the link', async () => {
    teams.t.name = 'a b';
    const title = '<img src=x onerror=alert(1)>';
    const [row] = await show(card({card_title: title, snippet: 'Moved to <b>X</b>', card_id: 'c/1?x=2&card=z#h'}));
    expect(row.text).toContain(`${title} — Moved to <b>X</b>`);
    expect(document.querySelector('li img, li b, li script')).toBeNull();
    expect(row.href).toBe('/a%20b/cards?card=c%2F1%3Fx%3D2%26card%3Dz%23h');
});

test('no team name is known: no broken link', async () => {
    teams = {};
    const [row] = await show(card());
    expect(row.href).toBeNull();
    expect(row.text).toContain('Lease');
});

test('a click marks an unread card notice as read', async () => {
    mocked.markInboxRead.mockResolvedValue(undefined as never);
    await show(card());
    await act(async () => {
        fireEvent.click(screen.getByRole('link'));
    });
    expect(mocked.markInboxRead).toHaveBeenCalledTimes(1);
    expect(mocked.markInboxRead.mock.calls[0][0]).toEqual(['i1']);
});

test('the other five kinds keep their label, text and link, even when card fields are present', async () => {
    const stray = {card_id: 'c1', card_title: 'STRAY'};
    const rows = await show(
        item({id: '1', kind: 'mention', post_id: 'p1', snippet: 'hi @me', ...stray}),
        item({id: '2', kind: 'reply', post_id: 'p2', snippet: 'sure', ...stray}),
        item({id: '3', kind: 'issue', issue_key: 'WEB-1', issue_title: 'Fix', ...stray}),
        item({id: '4', kind: 'doc', doc_id: 'd1', doc_title: 'Plan', snippet: 'see', ...stray}),
        item({id: '5', kind: 'event', event_id: 'e1', event_title: 'Standup', event_start_at: 0, ...stray}),
        card({id: '6'}),
    );
    expect(rows.map((r) => r.href)).toEqual([
        '/loft/pl/p1',
        '/loft/pl/p2',
        '/loft/tracker?issue=WEB-1',
        '/loft/docs?doc=d1',
        '/loft/calendar?event=e1',
        '/loft/cards?card=c1',
    ]);
    const starts = ['Mentionann: hi @me', 'Replyann: sure', 'Issueann: WEB-1 Fix', 'Documentann: Plan — see', 'Eventann: Standup (Event)', 'Cardann: Lease — Moved to Checked'];
    expect(rows.map((r, i) => r.text.slice(0, starts[i].length))).toEqual(starts);
    expect(rows.some((r) => r.text.includes('STRAY'))).toBe(false);
});
