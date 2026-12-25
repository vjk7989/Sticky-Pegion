// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import InboxMain from './inbox_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {getInbox, inboxItemReceived, resetInbox} from '../inbox_store';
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
        teams: {currentTeamId: 't', teams: {t: {name: 'loft'}, u: {name: 'my team'}}},
        users: {profiles: {u1: {username: 'ann', nickname: 'Annie'}, u2: {username: 'bob'}}},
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
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
});

const load = async (items: InboxItem[], unread = items.filter((i) => !i.read_at).length) => {
    mocked.listInbox.mockResolvedValue({items, unread_count: unread});
    render(<InboxMain/>);
    await screen.findByRole('list', {name: 'Inbox items'});
};

test('loads page 0 on mount and shows Loading… meanwhile', async () => {
    let done!: (v: {items: InboxItem[]; unread_count: number}) => void;
    mocked.listInbox.mockReturnValue(new Promise((r) => {
        done = r;
    }));
    render(<InboxMain/>);
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(mocked.listInbox).toHaveBeenCalledWith(0);
    await act(async () => done({items: [], unread_count: 0}));
    expect(screen.queryByText('Loading…')).toBeNull();
});

test('does not reload when already loaded', async () => {
    await load([mk('a')]);
    mocked.listInbox.mockClear();
    render(<InboxMain/>);
    expect(mocked.listInbox).not.toHaveBeenCalled();
});

test('empty state', async () => {
    render(<InboxMain/>);
    expect(await screen.findByText('You\'re all caught up')).toBeTruthy();
});

test('error state with Retry', async () => {
    mocked.listInbox.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({items: [mk('a')], unread_count: 1});
    render(<InboxMain/>);
    expect((await screen.findByRole('alert')).textContent).toContain('down');
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await screen.findByText(/snippet a/);
    expect(screen.queryByRole('alert')).toBeNull();
});

test('renders items per kind: label, actor, snippet as text, relative time, unread dot and weight', async () => {
    await load([
        mk('a', {snippet: '<b>hi</b>'}),
        mk('b', {kind: 'reply', actor_id: 'u2', read_at: 5}),
        mk('c', {kind: 'issue', issue_key: 'TSK-2', issue_title: 'Fix it', actor_id: 'nobody', changes: {status_id: {from: 'x', to: 'y'}, assignee_id: {from: '', to: 'u1'}, description: true}}),
    ]);
    const rows = screen.getAllByRole('link');
    expect(rows[0].textContent).toContain('Mention');
    expect(rows[0].textContent).toContain('Annie: <b>hi</b>'); // nickname wins; HTML is text
    expect(rows[0].querySelector('b')).toBeNull();
    expect(rows[0].textContent).toContain('2 minutes ago');
    expect(within(rows[0]).getByTestId('unread-dot')).toBeTruthy();
    expect(rows[1].textContent).toContain('Reply');
    expect(rows[1].textContent).toContain('bob: snippet b'); // username when no nickname
    expect(within(rows[1]).queryByTestId('unread-dot')).toBeNull();
    expect(rows[2].textContent).toContain('Issue');
    expect(rows[2].textContent).toContain('Someone: TSK-2 Fix it (status changed, assignee changed, description edited)');
    expect(rows[2].textContent).not.toMatch(/[{}"]/);
    expect(rows[0].querySelector('span:nth-of-type(3)')?.getAttribute('style')).toContain('font-weight: 700');
});

test('a sprint change reads as a phrase', async () => {
    await load([mk('c', {kind: 'issue', issue_key: 'TSK-2', issue_title: 'Fix it', changes: {sprint_id: {from: '', to: 's1'}}})]);
    expect(screen.getByRole('link').textContent).toContain('TSK-2 Fix it (sprint changed)');
});

test('an issue item without changes shows no summary', async () => {
    await load([mk('c', {kind: 'issue', issue_key: 'TSK-2', issue_title: 'Fix it'})]);
    expect(screen.getByRole('link').textContent).toContain('Annie: TSK-2 Fix it');
    expect(screen.getByRole('link').textContent).not.toContain('(');
});

test('click marks an unread post item read and navigates through browserHistory.push', async () => {
    const push = jest.fn();
    (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
    mocked.markInboxRead.mockResolvedValue(undefined);
    await load([mk('a', {team_id: 'u'})]);
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/my%20team/pl/post-a');
    expect(fireEvent.click(link)).toBe(false);
    expect(push).toHaveBeenCalledWith('/my%20team/pl/post-a');
    await waitFor(() => expect(mocked.markInboxRead).toHaveBeenCalledWith(['a']));
    expect(getInbox().unreadCount).toBe(0);
});

test('issue items link to the tracker deep link of the current team when the item team is unknown', async () => {
    const push = jest.fn();
    (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
    await load([mk('c', {kind: 'issue', issue_key: 'TSK-2', issue_title: 't', team_id: 'gone', read_at: 3})]);
    fireEvent.click(screen.getByRole('link'));
    expect(push).toHaveBeenCalledWith('/loft/tracker?issue=TSK-2');
    expect(mocked.markInboxRead).not.toHaveBeenCalled(); // already read
});

test('a modifier click does not prevent the default (opens via href)', async () => {
    const push = jest.fn();
    (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
    await load([mk('a')]);
    let prevented: boolean | undefined;
    const spy = (e: Event) => {
        prevented = e.defaultPrevented;
        e.preventDefault(); // keep jsdom from navigating
    };
    document.addEventListener('click', spy);
    fireEvent.click(screen.getByRole('link'), {ctrlKey: true});
    document.removeEventListener('click', spy);
    expect(prevented).toBe(false);
    expect(push).not.toHaveBeenCalled();
});

test('Mark all as read is disabled at 0 and otherwise marks everything', async () => {
    mocked.markAllInboxRead.mockResolvedValue(undefined);
    await load([mk('a'), mk('b')]);
    const btn = screen.getByRole('button', {name: 'Mark all as read'}) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await waitFor(() => expect(mocked.markAllInboxRead).toHaveBeenCalled());
    expect(btn.disabled).toBe(true);
    expect(screen.queryAllByTestId('unread-dot')).toHaveLength(0);
});

test('Load more appears for a full page and loads the next page', async () => {
    const first = Array.from({length: 60}, (_, i) => mk(`p${i}`, {create_at: 100000 - i, read_at: 1}));
    await load(first, 0);
    mocked.listInbox.mockResolvedValue({items: [mk('later', {create_at: 5, read_at: 1})], unread_count: 0});
    fireEvent.click(screen.getByRole('button', {name: 'Load more'}));
    await screen.findByText(/snippet later/);
    expect(mocked.listInbox).toHaveBeenLastCalledWith(1);
    expect(screen.queryByRole('button', {name: 'Load more'})).toBeNull(); // the last page was not full
});

test('no Load more for a short first page', async () => {
    await load([mk('a')]);
    expect(screen.queryByRole('button', {name: 'Load more'})).toBeNull();
});

describe('product registration', () => {
    test('registers /inbox like Tracker', () => {
        const registerProduct = jest.fn();
        (window as unknown as {registerPlugin: unknown}).registerPlugin = (_id: string, plugin: {initialize(r: unknown, s: unknown): void}) => plugin.initialize({registerProduct}, undefined);
        jest.isolateModules(() => {
            require('../index');
        });
        const calls = registerProduct.mock.calls;
        expect(calls.map((c) => c[0])).toEqual(['/tracker', '/docs', '/drive', '/calendar', '/planner', '/inbox', '/contacts', '/crm', '/recruiting', '/inventory', '/office', '/cards', '/surveys']);
        const inbox = calls[5];
        expect(inbox[2]).toBe('Inbox');
        expect(inbox[3]).toBe('/inbox');
        expect(typeof inbox[4]).toBe('function');
        expect(inbox.slice(5)).toEqual(calls[0].slice(5));
    });
});

describe('activity_kind summary', () => {
    test.each([
        ['created', undefined, '(created)'],
        ['deleted', {}, '(deleted)'],
    ] as const)('%s with empty changes shows %s', async (kind, changes, expected) => {
        await load([mk('c', {kind: 'issue', issue_key: 'TSK-2', issue_title: 'Fix it', activity_kind: kind, changes})]);
        expect(screen.getByRole('link').textContent).toContain(expected);
    });

    test('updated keeps the per-field summary and ignores the kind word', async () => {
        await load([mk('c', {kind: 'issue', issue_key: 'TSK-2', issue_title: 'Fix it', activity_kind: 'updated', changes: {priority: {from: 1, to: 2}}})]);
        const text = screen.getByRole('link').textContent!;
        expect(text).toContain('(priority changed)');
        expect(text).not.toContain('updated');
    });

    test('updated with no known changes shows no summary; a live item carries the kind too', async () => {
        await load([mk('u', {kind: 'issue', issue_key: 'TSK-3', issue_title: 'x', activity_kind: 'updated'})]);
        expect(screen.getByRole('link').textContent).not.toContain('(');
        act(() => inboxItemReceived(mk('live', {kind: 'issue', issue_key: 'TSK-4', issue_title: 'y', activity_kind: 'created', create_at: Date.now()})));
        expect(await screen.findByText(/TSK-4 y \(created\)/)).toBeTruthy();
    });
});

describe('event items', () => {
    const START = Date.UTC(2027, 1, 10, 14, 0); // 2027-02-10 14:00Z
    const whenIn = (tz: string) => new Intl.DateTimeFormat(undefined, {timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23'}).format(START);
    const hostIn = (tz: string) => ({
        entities: {
            teams: host.entities.teams,
            users: {currentUserId: 'me', profiles: {...host.entities.users.profiles, me: {timezone: {useAutomaticTimezone: false, manualTimezone: tz}}}},
        },
    });
    const useZone = (tz: string) => {
        const state = hostIn(tz); // the same object on every getState, as a redux store would give
        setHostStore({getState: () => state, subscribe: () => () => {}});
    };
    const eventItem = (id: string, extra: Partial<InboxItem> = {}) => mk(id, {kind: 'event', post_id: '', event_id: `ev-${id}`, event_title: 'Standup', event_start_at: START, activity_kind: 'invited', ...extra});

    test('shows the title, the start in the user timezone and the activity label', async () => {
        useZone('America/New_York');
        await load([eventItem('a')]);
        const text = screen.getByRole('link').textContent!;
        expect(text).toContain('Event');
        expect(text).toContain(`Annie: Standup, ${whenIn('America/New_York')} (invited you)`);
    });

    test('the same instant reads differently in another timezone', async () => {
        useZone('Pacific/Kiritimati');
        await load([eventItem('a')]);
        expect(screen.getByRole('link').textContent).toContain(whenIn('Pacific/Kiritimati'));
        expect(whenIn('Pacific/Kiritimati')).not.toBe(whenIn('America/New_York'));
    });

    test.each([
        ['invited', 'invited you'],
        ['updated', 'updated'],
        ['cancelled', 'cancelled'],
        ['created', 'Event'],
        ['deleted', 'Event'],
        [undefined, 'Event'],
    ] as const)('activity %s is labelled %s', async (kind, label) => {
        useZone('UTC');
        await load([eventItem('a', {activity_kind: kind})]);
        expect(screen.getByRole('link').textContent).toContain(`(${label})`);
    });

    test('links to the calendar with the event and its start, marks it read and navigates in the app', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
        mocked.markInboxRead.mockResolvedValue(undefined as never);
        await load([eventItem('a')]);
        const link = screen.getByRole('link');
        expect(link.getAttribute('href')).toBe(`/loft/calendar?event=ev-a&at=${START}`);
        fireEvent.click(link);
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['a']);
        expect(push).toHaveBeenCalledWith(`/loft/calendar?event=ev-a&at=${START}`);
    });

    test('an event id is URL-encoded, and a missing start omits at', async () => {
        await load([eventItem('a', {event_id: 'a&b c', event_start_at: undefined})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe('/loft/calendar?event=a%26b%20c');
    });

    test('an item without an event id is text with no link', async () => {
        await load([eventItem('a', {event_id: undefined}), eventItem('b', {event_id: ''})]);
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getAllByText(/Standup/)).toHaveLength(2);
    });

    test('a missing title, start or blank title still renders sensibly, and HTML stays text', async () => {
        useZone('UTC');
        const html = '<img src=x onerror=alert(1)>';
        await load([eventItem('a', {event_title: '  ', event_start_at: undefined}), eventItem('b', {event_title: html})]);
        const links = screen.getAllByRole('link');
        expect(links[0].textContent).toContain('Annie: (no title) (invited you)');
        expect(links[1].textContent).toContain(html);
        expect(document.querySelector('img')).toBeNull();
    });

    test('an invalid host timezone falls back and does not crash', async () => {
        useZone('Not/AZone');
        await load([eventItem('a')]);
        expect(screen.getByRole('link').textContent).toContain('Standup');
    });
});

test('a bulk notice shows its "more issues" words after the changes, as text', async () => {
    await load([mk('c', {kind: 'issue', issue_key: 'TSK-2', issue_title: 'Fix it', activity_kind: 'updated', changes: {status_id: true}, snippet: 'and 49 more issues'})]);
    expect(screen.getByRole('link').textContent).toContain('Annie: TSK-2 Fix it (status changed) and 49 more issues');
});
