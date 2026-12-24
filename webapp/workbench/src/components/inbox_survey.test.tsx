// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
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

const survey = (id: string, extra: Partial<InboxItem> = {}): InboxItem => ({id, user_id: 'me', kind: 'survey', team_id: 'other', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'u1', snippet: '', create_at: Date.now(), read_at: 0, survey_id: `s-${id}`, survey_title: 'Lunch', ...extra});

const host = {entities: {teams: {currentTeamId: 't', teams: {t: {name: 'loft'}, other: {name: 'annex'}}}, users: {profiles: {u1: {username: 'ann'}}}}};

beforeEach(() => {
    resetInbox();
    setHostStore({getState: () => host, subscribe: () => () => {}});
});
afterEach(() => setHostStore(null));

test('a survey item links by its own team and is marked read on open; a deleted survey has no link', async () => {
    mocked.listInbox.mockResolvedValue({items: [survey('1'), survey('2', {survey_title: undefined})], unread_count: 2});
    mocked.markInboxRead.mockResolvedValue(undefined);
    render(<InboxMain/>);
    await screen.findByRole('list', {name: 'Inbox items'});
    expect(screen.getAllByText('Survey')).toHaveLength(2);
    expect(screen.getByText('ann: Lunch')).toBeTruthy();
    expect(screen.getByText('ann: Deleted survey')).toBeTruthy();
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/annex/surveys?survey=s-1']);
    fireEvent.click(links[0]);
    expect(mocked.markInboxRead).toHaveBeenCalled();
});
