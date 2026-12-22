// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {render, screen} from '@testing-library/react';
import React from 'react';

import InboxMain from './inbox_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetInbox} from '../inbox_store';
import type {InboxItem} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listInbox: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const card = (id: string, extra: Partial<InboxItem> = {}): InboxItem => ({id, user_id: 'me', kind: 'card', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'u1', snippet: 'Moved to Checked', create_at: Date.now(), read_at: 0, card_id: `c-${id}`, card_title: 'Lease', ...extra});

const host = {entities: {teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}}, users: {profiles: {u1: {username: 'ann'}}}}};

beforeEach(() => {
    resetInbox();
    setHostStore({getState: () => host, subscribe: () => () => {}});
});
afterEach(() => setHostStore(null));

test('a card item shows the title and text and links to the card; a deleted card has no link', async () => {
    mocked.listInbox.mockResolvedValue({items: [card('1'), card('2', {card_title: ''})], unread_count: 2});
    render(<InboxMain/>);
    await screen.findByRole('list', {name: 'Inbox items'});
    expect(screen.getAllByText('Card')).toHaveLength(2);
    expect(screen.getByText('ann: Lease — Moved to Checked')).toBeTruthy();
    expect(screen.getByText('ann: Deleted card — Moved to Checked')).toBeTruthy();
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/loft/cards?card=c-1']);
});
