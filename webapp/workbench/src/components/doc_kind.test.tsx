// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import Backlinks from './backlinks';
import InboxMain from './inbox_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetInbox} from '../inbox_store';
import type {Backlink, InboxItem} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listInbox: jest.fn(),
    markInboxRead: jest.fn(),
    markAllInboxRead: jest.fn(),
    getBacklinks: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const host = {
    entities: {
        teams: {currentTeamId: 't', teams: {t: {name: 'loft'}, u: {name: 'my team'}}},
        users: {profiles: {u1: {username: 'ann', nickname: 'Annie'}}},
    },
};

const mkDoc = (extra: Partial<InboxItem> = {}): InboxItem => ({id: 'n1', user_id: 'me', kind: 'doc', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'u1', snippet: 'mentioned you', create_at: Date.now() - 120000, read_at: 0, doc_id: 'd1', doc_title: 'Plan', ...extra});

const load = async (items: InboxItem[]) => {
    mocked.listInbox.mockResolvedValue({items, unread_count: items.filter((i) => !i.read_at).length});
    render(<InboxMain/>);
    await screen.findByRole('list', {name: 'Inbox items'});
};

beforeEach(() => {
    jest.resetAllMocks();
    resetInbox();
    setHostStore({getState: () => host, subscribe: () => () => {}});
    mocked.listInbox.mockResolvedValue({items: [], unread_count: 0});
    mocked.markInboxRead.mockResolvedValue(undefined as never);
});
afterEach(() => {
    setHostStore(null);
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
});

describe('doc inbox items', () => {
    test('label, text and link', async () => {
        await load([mkDoc()]);
        expect(screen.getByText('Document')).toBeTruthy();
        expect(screen.getByText('Annie: Plan — mentioned you')).toBeTruthy();
        expect(screen.getByRole('link').getAttribute('href')).toBe('/loft/docs?doc=d1');
    });

    test('uses the item team and encodes team and id', async () => {
        await load([mkDoc({team_id: 'u', doc_id: 'a/b c'})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe('/my%20team/docs?doc=a%2Fb%20c');
    });

    test('click marks read and navigates through host history', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils?: unknown}).WebappUtils = {browserHistory: {push}};
        await load([mkDoc()]);
        fireEvent.click(screen.getByRole('link'));
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['n1']);
        expect(push).toHaveBeenCalledWith('/loft/docs?doc=d1');
    });

    test('click on a read item navigates without marking read', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils?: unknown}).WebappUtils = {browserHistory: {push}};
        await load([mkDoc({read_at: 5})]);
        fireEvent.click(screen.getByRole('link'));
        expect(mocked.markInboxRead).not.toHaveBeenCalled();
        expect(push).toHaveBeenCalledWith('/loft/docs?doc=d1');
    });

    test('empty title falls back to Untitled', async () => {
        await load([mkDoc({doc_title: ''})]);
        expect(screen.getByText('Annie: Untitled — mentioned you')).toBeTruthy();
    });

    test('missing doc_title falls back to Untitled', async () => {
        await load([mkDoc({doc_title: undefined})]);
        expect(screen.getByText('Annie: Untitled — mentioned you')).toBeTruthy();
    });

    test('no doc_id renders text without a link', async () => {
        await load([mkDoc({doc_id: undefined})]);
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByText('Annie: Plan — mentioned you')).toBeTruthy();
    });

    test('HTML in the title renders as text', async () => {
        await load([mkDoc({doc_title: '<b>bold</b>'})]);
        expect(screen.getByText('Annie: <b>bold</b> — mentioned you')).toBeTruthy();
        expect(document.querySelector('b')).toBeNull();
    });
});

describe('doc backlinks', () => {
    const teams = {t: {name: 'loft'}};
    const doc = (extra: Partial<Extract<Backlink, {kind: 'doc'}>> = {}): Backlink => ({kind: 'doc', doc_id: 'd1', title: 'Plan', create_at: 1, ...extra});
    const show = async (links: Backlink[]) => {
        mocked.getBacklinks.mockResolvedValue(links);
        render(
            <Backlinks
                issueId='i1'
                currentTeamId='t'
                teams={teams}
            />,
        );
        await waitFor(() => expect(screen.getByRole('list', {name: 'Mentioned in'})).toBeTruthy());
    };

    test('renders title and links to the doc', async () => {
        await show([doc()]);
        const a = screen.getByRole('link');
        expect(a.textContent).toBe('Plan');
        expect(a.getAttribute('href')).toBe('/loft/docs?doc=d1');
    });

    test('encodes the doc id', async () => {
        await show([doc({doc_id: 'a/b?c'})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe('/loft/docs?doc=a%2Fb%3Fc');
    });

    test('empty title falls back to Untitled', async () => {
        await show([doc({title: ''})]);
        expect(screen.getByRole('link').textContent).toBe('Untitled');
    });

    test('HTML in the title renders as text', async () => {
        await show([doc({title: '<i>x</i>'})]);
        expect(screen.getByRole('link').textContent).toBe('<i>x</i>');
        expect(document.querySelector('i')).toBeNull();
    });
});
