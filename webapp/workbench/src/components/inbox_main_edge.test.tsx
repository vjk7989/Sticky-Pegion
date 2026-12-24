// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import InboxMain from './inbox_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {getInbox, inboxItemReceived, loadInbox, reloadInboxIfLoaded, resetInbox} from '../inbox_store';
import type {InboxItem, InboxPage} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listInbox: jest.fn(),
    markInboxRead: jest.fn(),
    markAllInboxRead: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);

const mk = (id: string, extra: Partial<InboxItem> = {}): InboxItem => ({id, user_id: 'me', kind: 'mention', team_id: 't', channel_id: 'c', post_id: `post-${id}`, root_id: '', activity_id: 'a', actor_id: 'u1', snippet: `snippet ${id}`, create_at: NOW - 120000, read_at: 0, ...extra});
const page = (prefix: string, n: number, start: number, extra: Partial<InboxItem> = {}) => Array.from({length: n}, (_, i) => mk(`${prefix}${i}`, {create_at: start - i, read_at: 1, ...extra}));

type Host = {entities: {teams: {currentTeamId?: string; teams: Record<string, {name?: string}>}; users: {profiles: Record<string, {username?: string; nickname?: string}>}}};
const baseHost = (): Host => ({
    entities: {
        teams: {currentTeamId: 't', teams: {t: {name: 'loft'}, u: {name: 'my team'}}},
        users: {profiles: {u1: {username: 'ann', nickname: 'Annie'}, u2: {username: 'bob'}, u3: {username: 'cy', nickname: ''}, u4: {}}},
    },
});

let hostState: Host;
const hostListeners = new Set<() => void>();
const setHost = (next: Host) => {
    hostState = next;
    act(() => hostListeners.forEach((l) => l()));
};

const deferred = () => {
    let resolve!: (v: InboxPage) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<InboxPage>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const flush = () => act(async () => {});

let nowSpy: jest.SpyInstance;
let push: jest.Mock;

beforeEach(() => {
    jest.resetAllMocks();
    nowSpy = jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetInbox();
    hostState = baseHost();
    hostListeners.clear();
    setHostStore({
        getState: () => hostState,
        subscribe: (l) => {
            hostListeners.add(l);
            return () => hostListeners.delete(l);
        },
    });
    mocked.listInbox.mockResolvedValue({items: [], unread_count: 0});
    mocked.markInboxRead.mockResolvedValue(undefined);
    mocked.markAllInboxRead.mockResolvedValue(undefined);
    push = jest.fn();
    (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
});
afterEach(() => {
    nowSpy.mockRestore();
    setHostStore(null);
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
});

const load = async (items: InboxItem[], unread = items.filter((i) => !i.read_at).length) => {
    mocked.listInbox.mockResolvedValueOnce({items, unread_count: unread});
    const utils = render(<InboxMain/>);
    await flush();
    return utils;
};

const rows = () => within(screen.getByRole('list', {name: 'Inbox items'})).queryAllByRole('listitem');
const markAllBtn = () => screen.getByRole('button', {name: 'Mark all as read'}) as HTMLButtonElement;
const loadMoreBtn = () => screen.queryByRole('button', {name: 'Load more'});
const timeOf = (row: HTMLElement) => (row.firstElementChild as HTMLElement).lastElementChild!.textContent;

describe('mount and Load more', () => {
    test('mount while a load is already in flight sends no second request', async () => {
        const d = deferred();
        mocked.listInbox.mockReturnValueOnce(d.promise);
        act(() => {
            loadInbox(0);
        });
        render(<InboxMain/>);
        expect(mocked.listInbox).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Loading…')).toBeTruthy();
        await act(async () => d.resolve({items: [mk('a')], unread_count: 1}));
        expect(rows()).toHaveLength(1);
        expect(mocked.listInbox).toHaveBeenCalledTimes(1);
    });

    test('unmount and remount after loading does not load again', async () => {
        const {unmount} = await load([mk('a')]);
        unmount();
        render(<InboxMain/>);
        await flush();
        expect(mocked.listInbox).toHaveBeenCalledTimes(1);
        expect(rows()).toHaveLength(1);
    });

    test('exactly 60 items then an empty page: Load more shown once, then hidden', async () => {
        await load(page('p', 60, NOW - 1000), 0);
        expect(loadMoreBtn()).not.toBeNull();
        mocked.listInbox.mockResolvedValueOnce({items: [], unread_count: 0});
        fireEvent.click(loadMoreBtn()!);
        await flush();
        expect(mocked.listInbox).toHaveBeenLastCalledWith(1);
        expect(mocked.listInbox).toHaveBeenCalledTimes(2);
        expect(loadMoreBtn()).toBeNull();
        expect(rows()).toHaveLength(60);
    });

    test('59 items: no Load more (just below the page boundary)', async () => {
        await load(page('p', 59, NOW - 1000), 0);
        expect(loadMoreBtn()).toBeNull();
    });

    test('Load more is hidden while the next page is loading', async () => {
        await load(page('p', 60, NOW - 1000), 0);
        const d = deferred();
        mocked.listInbox.mockReturnValueOnce(d.promise);
        fireEvent.click(loadMoreBtn()!);
        expect(loadMoreBtn()).toBeNull();
        await act(async () => d.resolve({items: page('q', 60, NOW - 5000), unread_count: 0}));
        expect(loadMoreBtn()).not.toBeNull();
        mocked.listInbox.mockResolvedValueOnce({items: [], unread_count: 0});
        fireEvent.click(loadMoreBtn()!);
        await flush();
        expect(mocked.listInbox).toHaveBeenLastCalledWith(2);
    });

    test('Retry after a failed Load more asks for the same page', async () => {
        await load(page('p', 60, NOW - 1000), 0);
        mocked.listInbox.mockRejectedValueOnce(new Error('down'));
        fireEvent.click(loadMoreBtn()!);
        await flush();
        expect(screen.getByRole('alert').textContent).toContain('down');
        mocked.listInbox.mockResolvedValueOnce({items: [], unread_count: 0});
        fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
        await flush();
        expect(mocked.listInbox).toHaveBeenLastCalledWith(1);
    });

    // Paging lives in the store, so a remount with two pages loaded keeps asking for the next page.
    test('remount with two pages loaded: Load more asks for page 2', async () => {
        const {unmount} = await load(page('p', 60, NOW - 1000), 0);
        mocked.listInbox.mockResolvedValueOnce({items: page('q', 60, NOW - 5000), unread_count: 0});
        fireEvent.click(loadMoreBtn()!);
        await flush();
        expect(rows()).toHaveLength(120);
        unmount();
        render(<InboxMain/>);
        await flush();
        mocked.listInbox.mockResolvedValueOnce({items: [], unread_count: 0});
        fireEvent.click(loadMoreBtn()!);
        await flush();
        expect(mocked.listInbox).toHaveBeenLastCalledWith(2);
    });

    test('after a page-0 reload paging restarts: a full first page shows Load more for page 1', async () => {
        await load(page('p', 60, NOW - 1000), 0);
        mocked.listInbox.mockResolvedValueOnce({items: page('q', 60, NOW - 5000), unread_count: 0});
        fireEvent.click(loadMoreBtn()!);
        await flush();
        mocked.listInbox.mockResolvedValueOnce({items: page('p', 60, NOW - 1000), unread_count: 0});
        await act(async () => {
            await reloadInboxIfLoaded();
        });
        expect(mocked.listInbox).toHaveBeenLastCalledWith(0);
        expect(rows()).toHaveLength(60);
        expect(loadMoreBtn()).not.toBeNull();
        mocked.listInbox.mockResolvedValueOnce({items: [], unread_count: 0});
        fireEvent.click(loadMoreBtn()!);
        await flush();
        expect(mocked.listInbox).toHaveBeenLastCalledWith(1);
    });
});

describe('clicks', () => {
    test('click on an already-read item does not call markRead', async () => {
        await load([mk('a', {read_at: 5})]);
        fireEvent.click(screen.getByRole('link'));
        await flush();
        expect(mocked.markInboxRead).not.toHaveBeenCalled();
        expect(push).toHaveBeenCalledWith('/loft/pl/post-a');
    });

    test('fast double click marks read once', async () => {
        await load([mk('a')]);
        const link = screen.getByRole('link');
        fireEvent.click(link);
        fireEvent.click(link);
        await flush();
        expect(mocked.markInboxRead).toHaveBeenCalledTimes(1);
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['a']);
        expect(push).toHaveBeenCalledTimes(2);
        expect(getInbox().unreadCount).toBe(0);
    });

    test('click while markRead fails still navigates, then shows the error and restores unread', async () => {
        mocked.markInboxRead.mockRejectedValueOnce(new Error('nope'));
        await load([mk('a')]);
        fireEvent.click(screen.getByRole('link'));
        expect(push).toHaveBeenCalledWith('/loft/pl/post-a');
        await flush();
        expect(screen.getByRole('alert').textContent).toContain('nope');
        expect(screen.getAllByTestId('unread-dot')).toHaveLength(1);
        expect(markAllBtn().disabled).toBe(false);
    });

    // Product decision (pinned): a real middle-click fires auxclick, not click, so the item stays unread
    // even though it opens in a new tab. A modifier click (ctrl/cmd) does fire click and marks it read.
    test('middle-click (auxclick) does not mark read; ctrl-click marks read but does not push', async () => {
        await load([mk('a'), mk('b', {create_at: NOW - 200000})]);
        const [a, b] = screen.getAllByRole('link');
        fireEvent(a, new MouseEvent('auxclick', {bubbles: true, cancelable: true, button: 1}));
        await flush();
        expect(mocked.markInboxRead).not.toHaveBeenCalled();

        const stop = (e: Event) => e.preventDefault();
        document.addEventListener('click', stop);
        fireEvent.click(b, {ctrlKey: true});
        document.removeEventListener('click', stop);
        await flush();
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['b']);
        expect(push).not.toHaveBeenCalled();
    });

    test('click with button 1 delivered as click (jsdom) marks read and falls through', async () => {
        await load([mk('a')]);
        let prevented: boolean | undefined;
        const spy = (e: Event) => {
            prevented = e.defaultPrevented;
            e.preventDefault();
        };
        document.addEventListener('click', spy);
        fireEvent.click(screen.getByRole('link'), {button: 1});
        document.removeEventListener('click', spy);
        await flush();
        expect(prevented).toBe(false);
        expect(push).not.toHaveBeenCalled();
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['a']);
    });

    test('without host browserHistory the click is not prevented but still marks read', async () => {
        delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
        await load([mk('a')]);
        let prevented: boolean | undefined;
        const spy = (e: Event) => {
            prevented = e.defaultPrevented;
            e.preventDefault();
        };
        document.addEventListener('click', spy);
        fireEvent.click(screen.getByRole('link'));
        document.removeEventListener('click', spy);
        await flush();
        expect(prevented).toBe(false);
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['a']);
    });
});

describe('rendering edge values', () => {
    test('issue item without issue_key (deleted issue) is not a link and never shows "undefined"', async () => {
        await load([mk('c', {kind: 'issue', issue_title: 'Gone', post_id: ''})]);
        expect(screen.queryByRole('link')).toBeNull();
        const row = rows()[0];
        expect(row.textContent).toContain('Annie: Gone');
        expect(row.textContent).not.toContain('undefined');
        expect(row.textContent).toContain('Issue');
    });

    test('issue item with neither key nor title shows no "undefined"', async () => {
        await load([mk('c', {kind: 'issue', post_id: ''})]);
        expect(rows()[0].textContent).not.toMatch(/undefined|null/);
        expect(rows()[0].textContent).toContain('Annie:');
    });

    test('issue key is URL-encoded in the tracker href', async () => {
        await load([mk('c', {kind: 'issue', issue_key: 'A&B 1', issue_title: 't'})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe('/loft/tracker?issue=A%26B%201');
    });

    test('issue item with empty changes {} has no summary and no "()"', async () => {
        await load([mk('c', {kind: 'issue', issue_key: 'K-1', issue_title: 'T', changes: {}})]);
        const text = screen.getByRole('link').textContent!;
        expect(text).toContain('Annie: K-1 T');
        expect(text).not.toContain('(');
    });

    test.each([
        ['null', null],
        ['an array', ['title']],
        ['a string', '{"title":1}'],
        ['a number', 7],
    ])('changes as %s gives no summary', async (_name, changes) => {
        await load([mk('c', {kind: 'issue', issue_key: 'K-1', issue_title: 'T', changes})]);
        const text = screen.getByRole('link').textContent!;
        expect(text).not.toContain('(');
        expect(text).not.toContain('{');
        expect(text).not.toContain('[');
    });

    test('title change reads "renamed" and nested values never leak as JSON', async () => {
        await load([mk('c', {kind: 'issue', issue_key: 'K-1', issue_title: 'T', changes: {title: {from: 'a', to: 'b'}, priority: {from: 1, to: 2}}})]);
        const text = screen.getByRole('link').textContent!;
        expect(text).toContain('(renamed, priority changed)');
        expect(text).not.toMatch(/\{|\}|object Object|"from"/);
    });

    test('unknown changes keys are ignored', async () => {
        await load([mk('c', {kind: 'issue', issue_key: 'K-1', issue_title: 'T', changes: {foo: 1, due_date: {from: 0, to: 1}}})]);
        const text = screen.getByRole('link').textContent!;
        expect(text).not.toContain('(');
        expect(text).not.toContain('foo');
        expect(text).not.toContain('due');
    });

    test('changes on a post item are ignored', async () => {
        await load([mk('a', {changes: {title: 1}})]);
        expect(screen.getByRole('link').textContent).not.toContain('(');
    });

    test('post item with no team_id and no current team renders as a non-link row', async () => {
        hostState.entities.teams.currentTeamId = undefined;
        await load([mk('a', {team_id: ''})]);
        expect(screen.queryByRole('link')).toBeNull();
        expect(rows()).toHaveLength(1);
        expect(rows()[0].querySelector('a')).toBeNull();
        expect(rows()[0].textContent).toContain('Annie: snippet a');
    });

    test('post item whose team has no name falls back to the current team', async () => {
        hostState.entities.teams.teams.x = {};
        await load([mk('a', {team_id: 'x'})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe('/loft/pl/post-a');
    });

    test('post item with empty post_id is not a link', async () => {
        await load([mk('a', {post_id: ''})]);
        expect(screen.queryByRole('link')).toBeNull();
    });

    test('kind labels: Mention, Reply, Issue', async () => {
        await load([
            mk('a', {kind: 'mention', create_at: NOW - 1000}),
            mk('b', {kind: 'reply', create_at: NOW - 2000}),
            mk('c', {kind: 'issue', issue_key: 'K-1', create_at: NOW - 3000}),
        ]);
        const r = rows();
        expect(r[0].textContent).toContain('Mention');
        expect(r[1].textContent).toContain('Reply');
        expect(r[2].textContent).toContain('Issue');
    });

    test.each([
        ['empty nickname falls back to username', 'u3', 'cy:'],
        ['profile with neither name is Someone', 'u4', 'Someone:'],
        ['absent actor id is Someone', '', 'Someone:'],
        ['unknown actor is Someone', 'zz', 'Someone:'],
    ])('actor: %s', async (_name, actor, want) => {
        await load([mk('a', {actor_id: actor})]);
        expect(screen.getByRole('link').textContent).toContain(want);
    });

    test('snippet with a newline, markup, or great length is plain text', async () => {
        const long = 'x'.repeat(5000);
        await load([
            mk('a', {snippet: 'line1\nline2', create_at: NOW - 1000}),
            mk('b', {snippet: '<b>bold</b>', create_at: NOW - 2000}),
            mk('c', {snippet: long, create_at: NOW - 3000}),
        ]);
        const r = rows();
        expect(r[0].textContent).toContain('line1\nline2');
        expect(r[1].querySelector('b')).toBeNull();
        expect(r[1].textContent).toContain('<b>bold</b>');
        expect(r[2].textContent).toContain(long);
    });

    test.each([
        ['now', NOW, 'now'],
        ['59 s ago', NOW - 59000, 'now'],
        ['60 s ago', NOW - 60000, '1 minute ago'],
        ['2 hours ago', NOW - (2 * 3600 * 1000), '2 hours ago'],
        ['one day ago', NOW - (86400 * 1000), 'yesterday'],
        ['future 2 hours (clock skew)', NOW + (2 * 3600 * 1000), 'in 2 hours'],
        ['future 30 s', NOW + 30000, 'now'],
    ])('relative time: %s', async (_name, createAt, want) => {
        await load([mk('a', {create_at: createAt})]);
        expect(timeOf(rows()[0])).toBe(want);
    });

    test.each([
        ['create_at 0', 0],
        ['very old', Date.UTC(1990, 0, 1)],
    ])('relative time: %s is in years', async (_name, createAt) => {
        await load([mk('a', {create_at: createAt})]);
        expect(timeOf(rows()[0])).toMatch(/^\d+ years ago$/);
    });
});

describe('accessibility', () => {
    test('rows live in a named list, one listitem per item', async () => {
        await load([mk('a', {create_at: NOW - 1000}), mk('b', {create_at: NOW - 2000})]);
        expect(screen.getByRole('list', {name: 'Inbox items'})).toBeTruthy();
        expect(rows()).toHaveLength(2);
    });

    test('unread state is exposed to assistive tech, not only as a visual dot', async () => {
        await load([mk('a', {create_at: NOW - 1000}), mk('b', {create_at: NOW - 2000, read_at: 3})]);
        const [unread, read] = screen.getAllByRole('link');
        expect(within(unread).getByRole('img', {name: 'Unread'})).toBeTruthy();
        expect(screen.getByRole('link', {name: /Unread/})).toBe(unread);
        expect(within(read).queryByRole('img', {name: 'Unread'})).toBeNull();
        expect((within(unread).getByText(/snippet a/) as HTMLElement).style.fontWeight).toBe('700');
        expect((within(read).getByText(/snippet b/) as HTMLElement).style.fontWeight).toBe('400');
    });

    test('Mark all as read is a real disabled button at unread 0', async () => {
        await load([mk('a', {read_at: 1})], 0);
        const btn = markAllBtn();
        expect(btn.tagName).toBe('BUTTON');
        expect(btn.disabled).toBe(true);
        fireEvent.click(btn);
        await flush();
        expect(mocked.markAllInboxRead).not.toHaveBeenCalled();
    });

    test('the error is an alert containing Retry; Retry before any load asks for page 0', async () => {
        mocked.listInbox.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({items: [], unread_count: 0});
        render(<InboxMain/>);
        await flush();
        const alert = screen.getByRole('alert');
        expect(alert.textContent).toContain('down');
        expect(screen.queryByText('You\'re all caught up')).toBeNull();
        fireEvent.click(within(alert).getByRole('button', {name: 'Retry'}));
        await flush();
        expect(mocked.listInbox).toHaveBeenLastCalledWith(0);
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByText('You\'re all caught up')).toBeTruthy();
    });
});

describe('live updates and state changes', () => {
    test('a live inbox_item appears at its sorted position and enables Mark all', async () => {
        await load([mk('a', {create_at: NOW - 1000, read_at: 1}), mk('c', {create_at: NOW - 3000, read_at: 1})], 0);
        expect(markAllBtn().disabled).toBe(true);
        act(() => inboxItemReceived(mk('b', {create_at: NOW - 2000})));
        const texts = rows().map((r) => r.textContent);
        expect(texts[1]).toContain('snippet b');
        expect(texts).toHaveLength(3);
        expect(markAllBtn().disabled).toBe(false);
        expect(screen.getAllByTestId('unread-dot')).toHaveLength(1);
    });

    test('a live item into an empty inbox replaces "You\'re all caught up"', async () => {
        await load([]);
        expect(screen.getByText('You\'re all caught up')).toBeTruthy();
        act(() => inboxItemReceived(mk('a')));
        expect(screen.queryByText('You\'re all caught up')).toBeNull();
        expect(rows()).toHaveLength(1);
    });

    test('markAllRead failing shows the error and restores the rows', async () => {
        mocked.markAllInboxRead.mockRejectedValueOnce(new Error('fail all'));
        await load([mk('a', {create_at: NOW - 1000}), mk('b', {create_at: NOW - 2000})]);
        fireEvent.click(markAllBtn());
        await flush();
        expect(screen.getByRole('alert').textContent).toContain('fail all');
        expect(screen.getAllByTestId('unread-dot')).toHaveLength(2);
        expect(markAllBtn().disabled).toBe(false);
        expect(getInbox().unreadCount).toBe(2);
    });

    test('host profile and team changes update names and hrefs without refetching', async () => {
        await load([mk('a')]);
        expect(screen.getByRole('link').textContent).toContain('Annie:');
        const next = baseHost();
        next.entities.users.profiles.u1 = {username: 'ann', nickname: 'Ann B'};
        next.entities.teams.teams.t = {name: 'loft2'};
        setHost(next);
        expect(screen.getByRole('link').textContent).toContain('Ann B:');
        expect(screen.getByRole('link').getAttribute('href')).toBe('/loft2/pl/post-a');
        expect(mocked.listInbox).toHaveBeenCalledTimes(1);
    });

    test('a profile arriving later replaces Someone', async () => {
        await load([mk('a', {actor_id: 'late'})]);
        expect(screen.getByRole('link').textContent).toContain('Someone:');
        const next = baseHost();
        next.entities.users.profiles.late = {username: 'latecomer'};
        setHost(next);
        expect(screen.getByRole('link').textContent).toContain('latecomer:');
    });

    test('host state without entities renders rows with Someone and no links', async () => {
        setHostStore({getState: () => undefined, subscribe: () => () => {}});
        await load([mk('a')]);
        expect(screen.queryByRole('link')).toBeNull();
        expect(rows()[0].textContent).toContain('Someone: snippet a');
    });
});

describe('registration', () => {
    type Reg = {registerProduct: jest.Mock};
    const loadIndex = () => {
        let mod: {Plugin: new () => {initialize(r: unknown, s?: unknown): void}} | undefined;
        let inboxMain: unknown;
        (window as unknown as {registerPlugin: unknown}).registerPlugin = jest.fn();
        jest.isolateModules(() => {
            mod = require('../index');
            inboxMain = require('./inbox_main').default;
        });
        return {Plugin: mod!.Plugin, inboxMain};
    };

    test('registers the thirteen products; Inbox sixth at /inbox with the email icon and InboxMain', () => {
        const {Plugin, inboxMain} = loadIndex();
        const reg: Reg = {registerProduct: jest.fn()};
        new Plugin().initialize(reg);
        const calls = reg.registerProduct.mock.calls;
        expect(calls).toHaveLength(13);
        expect(calls.map((c) => c[2])).toEqual(['Tracker', 'Documents', 'Drive', 'Calendar', 'Planner', 'Inbox', 'Contacts', 'CRM', 'Recruiting', 'Inventory', 'Office', 'Cards', 'Surveys']);
        const inbox = calls[5];
        expect(inbox[0]).toBe('/inbox');
        expect(inbox[3]).toBe('/inbox');
        expect(inbox[4]).toBe(inboxMain);
        expect(inbox[11]).toBe(true);
        const {container} = render(<>{inbox[1]}</>);
        expect(container.querySelector('i.icon.icon-email-outline')).not.toBeNull();
    });

    test('a registry without registerProduct initializes without throwing', () => {
        const {Plugin} = loadIndex();
        expect(() => new Plugin().initialize({})).not.toThrow();
    });
});
