// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, render} from '@testing-library/react';
import {createElement} from 'react';

import * as client from './client';
import {getInbox, inboxItemReceived, initialInbox, loadInbox, loadMoreInbox, markAllRead, markRead, reloadInboxIfLoaded, resetInbox, subscribeInbox, useInbox} from './inbox_store';
import {resetState, wsHandlers} from './store';
import type {InboxItem, InboxPage} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    listInbox: jest.fn(),
    markInboxRead: jest.fn(),
    markAllInboxRead: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const mk = (id: string, readAt = 0, createAt = 1, extra: Partial<InboxItem> = {}): InboxItem => ({id, user_id: 'me', kind: 'mention', team_id: 't', channel_id: 'c', post_id: 'p', root_id: '', activity_id: 'a', actor_id: 'x', snippet: id, create_at: createAt, read_at: readAt, ...extra});
const ids = () => getInbox().items.map((i) => i.id);
const item = (id: string) => getInbox().items.find((i) => i.id === id);
const WS = 'custom_com.stickypigeon.workbench_inbox_item';
const flush = async () => {
    for (let i = 0; i < 10; i++) {
        await Promise.resolve(); // eslint-disable-line no-await-in-loop
    }
};

type Deferred<T> = {promise: Promise<T>; resolve: (v: T) => void; reject: (e: Error) => void};
function deferred<T>(): Deferred<T> {
    let resolve!: (v: T) => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

async function seed(items: InboxItem[], unreadCount: number) {
    mocked.listInbox.mockResolvedValueOnce({items, unread_count: unreadCount});
    await loadInbox(0);
}

beforeEach(() => {
    jest.resetAllMocks();
    jest.restoreAllMocks();
    resetInbox();
    resetState();
});

describe('concurrent loads', () => {
    test('two page-0 loads, the older resolving last, are dropped (newer wins)', async () => {
        const older = deferred<InboxPage>();
        const newer = deferred<InboxPage>();
        mocked.listInbox.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
        const p1 = loadInbox(0);
        const p2 = loadInbox(0);
        newer.resolve({items: [mk('new')], unread_count: 1});
        await p2;
        expect(ids()).toEqual(['new']);
        older.resolve({items: [mk('old')], unread_count: 9});
        await p1;

        expect(ids()).toEqual(['new']);
        expect(getInbox().unreadCount).toBe(1);
    });

    test('loading stays true until the last in-flight load settles', async () => {
        const a = deferred<InboxPage>();
        const b = deferred<InboxPage>();
        mocked.listInbox.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
        const p1 = loadInbox(0);
        const p2 = loadInbox(0);
        a.resolve({items: [], unread_count: 0});
        await p1;
        expect(getInbox().loading).toBe(true); // b is still pending
        b.resolve({items: [], unread_count: 0});
        await p2;
        expect(getInbox().loading).toBe(false);
    });

    test('a page-1 result whose base list was replaced by a page-0 reload is dropped', async () => {
        await seed([mk('a', 0, 10)], 1);
        const page1 = deferred<InboxPage>();
        const reload = deferred<InboxPage>();
        mocked.listInbox.mockReturnValueOnce(page1.promise).mockReturnValueOnce(reload.promise);
        const p1 = loadInbox(1);
        const p0 = loadInbox(0);
        reload.resolve({items: [mk('z', 0, 20)], unread_count: 1});
        await p0;
        expect(ids()).toEqual(['z']);
        page1.resolve({items: [mk('old1', 0, 5), mk('z', 0, 20)], unread_count: 4});
        await p1;

        expect(ids()).toEqual(['z']);
        expect(getInbox().unreadCount).toBe(1);
    });

    test('later pages dedupe against both the list and themselves', async () => {
        await seed([mk('a'), mk('b')], 2);
        mocked.listInbox.mockResolvedValueOnce({items: [mk('b'), mk('c'), mk('c'), mk('d')], unread_count: 3});
        await loadInbox(1);
        expect(ids()).toEqual(['a', 'b', 'c', 'd']);
        expect(getInbox().unreadCount).toBe(3);
    });

    test('page 0 with duplicate ids keeps one row per id', async () => {
        await seed([mk('a'), mk('b'), mk('a')], 2);
        expect(ids()).toEqual(['a', 'b']);
    });

    test('an empty page 0 empties the list and still marks it loaded', async () => {
        await seed([mk('a')], 1);
        await seed([], 0);
        expect(getInbox()).toMatchObject({items: [], unreadCount: 0, loaded: true, loading: false});
    });

    test('a failing later page keeps items and count and sets the error', async () => {
        await seed([mk('a')], 3);
        mocked.listInbox.mockRejectedValueOnce(new Error('p1 down'));
        await loadInbox(1);
        expect(getInbox()).toMatchObject({unreadCount: 3, error: 'p1 down', loading: false, loaded: true});
        expect(ids()).toEqual(['a']);
    });

    test('a non-Error rejection gets the generic message', async () => {
        mocked.listInbox.mockRejectedValueOnce('nope');
        await loadInbox(0);
        expect(getInbox().error).toBe('Could not load the inbox.');
        expect(getInbox().loaded).toBe(false);
    });

    test('a new load clears a previous error', async () => {
        mocked.listInbox.mockRejectedValueOnce(new Error('x'));
        await loadInbox(0);
        const d = deferred<InboxPage>();
        mocked.listInbox.mockReturnValueOnce(d.promise);
        const p = loadInbox(0);
        expect(getInbox()).toMatchObject({loading: true, error: undefined});
        d.resolve({items: [], unread_count: 0});
        await p;
    });
});

describe('live item vs reload', () => {
    test('a live item received during an in-flight reload is kept when the reload omits it', async () => {
        await seed([mk('a', 0, 10)], 1);
        const reload = deferred<InboxPage>();
        mocked.listInbox.mockReturnValueOnce(reload.promise);
        const p = loadInbox(0);
        inboxItemReceived(mk('live', 0, 30));
        expect(ids()).toEqual(['live', 'a']);
        expect(getInbox().unreadCount).toBe(2);
        reload.resolve({items: [mk('a', 0, 10)], unread_count: 1});
        await p;

        expect(ids()).toEqual(['live', 'a']);
        expect(getInbox().unreadCount).toBe(2);
    });
});

describe('markRead edges', () => {
    test('duplicate ids are counted and sent once', async () => {
        await seed([mk('a'), mk('b')], 5);
        mocked.markInboxRead.mockResolvedValue();
        await markRead(['a', 'a', 'a']);
        expect(getInbox().unreadCount).toBe(4);
        expect(mocked.markInboxRead).toHaveBeenCalledTimes(1);
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['a']);
    });

    test('unknown ids: no count change and no request', async () => {
        await seed([mk('a')], 3);
        await markRead(['ghost', 'phantom']);
        expect(getInbox().unreadCount).toBe(3);
        expect(mocked.markInboxRead).not.toHaveBeenCalled();
        expect(item('a')?.read_at).toBe(0);
    });

    test('mix of unknown, read and unread sends only the unread loaded ids', async () => {
        await seed([mk('a'), mk('b', 7), mk('c')], 2);
        mocked.markInboxRead.mockResolvedValue();
        await markRead(['ghost', 'b', 'c', 'a']);
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['a', 'c']); // list order
        expect(getInbox().unreadCount).toBe(0);
        expect(item('b')?.read_at).toBe(7);
    });

    test('an empty id list is a no-op with no request and no notification', async () => {
        await seed([mk('a')], 1);
        const l = jest.fn();
        const off = subscribeInbox(l);
        await markRead([]);
        off();
        expect(l).not.toHaveBeenCalled();
        expect(mocked.markInboxRead).not.toHaveBeenCalled();
    });

    test('the decrement is clamped at 0 when the server count was smaller than the loaded unread rows', async () => {
        await seed([mk('a'), mk('b')], 1);
        mocked.markInboxRead.mockResolvedValue();
        await markRead(['a', 'b']);
        expect(getInbox().unreadCount).toBe(0);
    });

    test('failure after a clamped decrement restores only what was removed', async () => {
        await seed([mk('a'), mk('b')], 1);
        mocked.markInboxRead.mockRejectedValue(new Error('x'));
        await markRead(['a', 'b']);

        // It removed 1 (clamped 1 -> 0) and restores 1.
        expect(getInbox().unreadCount).toBe(1);
    });

    test('rollback skips a row a live item re-stamped meanwhile', async () => {
        jest.spyOn(Date, 'now').mockReturnValue(1000);
        await seed([mk('a'), mk('b')], 2);
        const d = deferred<void>();
        mocked.markInboxRead.mockReturnValueOnce(d.promise);
        const p = markRead(['a', 'b']);
        inboxItemReceived(mk('a', 555)); // server says read at another time
        d.reject(new Error('x'));
        await p;
        expect(item('a')?.read_at).toBe(555);
        expect(item('b')?.read_at).toBe(0);
        expect(getInbox().unreadCount).toBe(1);
    });

    test('markRead then markAllRead in flight, the first fails: markAllRead stamps survive the rollback', async () => {
        jest.spyOn(Date, 'now').mockReturnValue(1000); // same stamp for both on purpose
        await seed([mk('a'), mk('b'), mk('c')], 3);
        const first = deferred<void>();
        mocked.markInboxRead.mockReturnValueOnce(first.promise);
        mocked.markAllInboxRead.mockResolvedValue();
        const p1 = markRead(['a']);
        const p2 = markAllRead();
        await p2;
        expect(getInbox().unreadCount).toBe(0);
        first.reject(new Error('boom'));
        await p1;

        // b and c were stamped by markAllRead and stay read.
        expect(item('b')?.read_at).toBe(1000);
        expect(item('c')?.read_at).toBe(1000);

        // A successful markAllRead cancels the earlier markRead's rollback: 'a' stays read and the count stays 0.
        expect(item('a')?.read_at).toBe(1000);
        expect(getInbox().unreadCount).toBe(0);
    });

    test('a non-Error failure gets the generic message', async () => {
        await seed([mk('a')], 1);
        mocked.markInboxRead.mockRejectedValue('nope');
        await markRead(['a']);
        expect(getInbox().error).toBe('Could not mark as read.');
    });
});

describe('markAllRead edges', () => {
    test('failure when the count included unloaded items restores it exactly', async () => {
        await seed([mk('a'), mk('b', 3)], 42);
        mocked.markAllInboxRead.mockRejectedValue(new Error('no'));
        await markAllRead();
        expect(getInbox().unreadCount).toBe(42);
        expect(item('a')?.read_at).toBe(0);
        expect(item('b')?.read_at).toBe(3);
    });

    test('success keeps the count at 0 even when the server count exceeded the loaded rows', async () => {
        await seed([mk('a')], 99);
        mocked.markAllInboxRead.mockResolvedValue();
        await markAllRead();
        expect(getInbox().unreadCount).toBe(0);
        expect(item('a')?.read_at).toBeGreaterThan(0);
        expect(getInbox().error).toBeUndefined();
    });

    test('count > 0 with no loaded rows still sends the request', async () => {
        await seed([], 5);
        mocked.markAllInboxRead.mockResolvedValue();
        await markAllRead();
        expect(mocked.markAllInboxRead).toHaveBeenCalledTimes(1);
        expect(getInbox().unreadCount).toBe(0);
    });

    test('nothing unread and count 0: no request', async () => {
        await seed([mk('a', 1)], 0);
        await markAllRead();
        expect(mocked.markAllInboxRead).not.toHaveBeenCalled();
    });

    test('a live unread item during the request survives the rollback and keeps its +1', async () => {
        await seed([mk('a')], 4);
        const d = deferred<void>();
        mocked.markAllInboxRead.mockReturnValueOnce(d.promise);
        const p = markAllRead();
        inboxItemReceived(mk('live', 0, 9));
        expect(getInbox().unreadCount).toBe(1);
        d.reject(new Error('x'));
        await p;
        expect(getInbox().unreadCount).toBe(5);
        expect(item('live')?.read_at).toBe(0);
    });

    test('a non-Error failure gets the generic message', async () => {
        await seed([mk('a')], 1);
        mocked.markAllInboxRead.mockRejectedValue(undefined);
        await markAllRead();
        expect(getInbox().error).toBe('Could not mark all as read.');
    });
});

describe('inboxItemReceived edges', () => {
    test('same id with a newer snippet and read_at back to 0 moves to the top, replaces fields and bumps the count', async () => {
        await seed([mk('a', 0, 3), mk('b', 0, 2), mk('m', 50, 1)], 2);
        inboxItemReceived(mk('m', 0, 100, {snippet: 'now a mention', kind: 'mention'})); // an upgrade carries a newer create_at
        expect(ids()).toEqual(['m', 'a', 'b']);
        expect(item('m')).toMatchObject({snippet: 'now a mention', read_at: 0});
        expect(getInbox().unreadCount).toBe(3);
    });

    test('unread to unread replaces fields without a bump', async () => {
        await seed([mk('a'), mk('b')], 2);
        inboxItemReceived(mk('b', 0, 1, {snippet: 'edited'}));
        expect(ids()).toEqual(['b', 'a']);
        expect(getInbox().unreadCount).toBe(2);
    });

    test('unread to read (read on another device) decrements the count, clamped at 0', async () => {
        await seed([mk('a')], 1);
        inboxItemReceived(mk('a', 9));
        expect(getInbox().unreadCount).toBe(0);
        inboxItemReceived(mk('a', 10));
        expect(getInbox().unreadCount).toBe(0);
    });

    test('a kind=issue item with changes is stored as is', () => {
        const changes = {status: {from: 'Todo', to: 'Done'}, assignee: ['u1', 'u2']};
        const issueItem = mk('i', 0, 5, {kind: 'issue', issue_key: 'TSK-1', issue_title: 'Fix it', changes});
        inboxItemReceived(issueItem);
        expect(item('i')).toEqual(issueItem);
        expect(item('i')?.changes).toBe(changes);
    });

    test('an item with an older create_at is inserted in newest-first position', async () => {
        await seed([mk('a', 0, 30), mk('b', 0, 20)], 2);
        inboxItemReceived(mk('old', 0, 5));
        expect(ids()).toEqual(['a', 'b', 'old']);
        const created = getInbox().items.map((i) => i.create_at);
        expect(created).toEqual([...created].sort((x, y) => y - x));
    });
});

describe('websocket payload edges', () => {
    const send = (data: unknown) => wsHandlers[WS]({data});

    test('a doubly encoded JSON string (string inside the string) is ignored', () => {
        send({item: JSON.stringify(JSON.stringify(mk('dbl')))});
        expect(ids()).toEqual([]);
        expect(getInbox().unreadCount).toBe(0);
    });

    test('a nested JSON string field inside the item is kept as a string, not decoded', () => {
        const changes = JSON.stringify({status: 'Done'});
        send({item: JSON.stringify(mk('n', 0, 1, {kind: 'issue', changes}))});
        expect(item('n')?.changes).toBe(changes);
    });

    test('data itself as a JSON string is ignored', () => {
        send(JSON.stringify({item: mk('s')}));
        expect(ids()).toEqual([]);
    });

    test('extra fields on the payload and the item pass through untouched', () => {
        send({item: {...mk('x'), extra_field: 'hi'}, other: 1, broadcast: {}});
        expect(ids()).toEqual(['x']);
        expect((item('x') as unknown as {extra_field: string}).extra_field).toBe('hi');
    });

    test('read_at of any non-number type is ignored; absent means unread', () => {
        send({item: {...mk('zeroStr'), read_at: '0'}});
        send({item: {...mk('emptyStr'), read_at: ''}});
        send({item: {...mk('nanRead'), read_at: null}});
        expect(ids()).toEqual([]);
        const noRead: Partial<InboxItem> = mk('absent');
        delete noRead.read_at;
        send({item: noRead});
        expect(ids()).toEqual(['absent']);
        expect(item('absent')?.read_at).toBe(0);
        expect(getInbox().unreadCount).toBe(1);
    });

    test('a huge payload (1 MB snippet, as object and JSON string) is accepted intact', () => {
        const big = 'x'.repeat(1024 * 1024);
        send({item: mk('big1', 0, 1, {snippet: big})});
        send({item: JSON.stringify(mk('big2', 0, 2, {snippet: big}))});
        expect(ids()).toEqual(['big2', 'big1']);
        expect(item('big2')?.snippet.length).toBe(1024 * 1024);
        expect(getInbox().unreadCount).toBe(2);
    });

    test('an item without a finite create_at is ignored', () => {
        const noCreate: Partial<InboxItem> = mk('nc');
        delete noCreate.create_at;
        send({item: noCreate});
        send({item: {...mk('nan'), create_at: 'x'}});
        send({item: {...mk('inf'), create_at: Infinity}});
        expect(ids()).toEqual([]);
        expect(getInbox().unreadCount).toBe(0);
    });

    test('non-string ids and arrays are ignored', () => {
        for (const bad of [{...mk('q'), id: 5}, [mk('arr')], {id: null}, true, JSON.stringify([mk('arr2')])]) {
            send({item: bad});
        }
        expect(ids()).toEqual([]);
    });
});

describe('reconnect edges', () => {
    test('before any load: no request and returns undefined', () => {
        expect(reloadInboxIfLoaded()).toBeUndefined();
        expect(mocked.listInbox).not.toHaveBeenCalled();
    });

    test('after a failed first load loaded stays false, so reconnect does not retry', async () => {
        mocked.listInbox.mockRejectedValueOnce(new Error('down'));
        await loadInbox(0);
        expect(getInbox().loaded).toBe(false);
        mocked.listInbox.mockClear();
        expect(reloadInboxIfLoaded()).toBeUndefined();
        expect(mocked.listInbox).not.toHaveBeenCalled();
    });

    test('live items alone do not mark it loaded, so reconnect does not reload', () => {
        inboxItemReceived(mk('a'));
        expect(reloadInboxIfLoaded()).toBeUndefined();
        expect(mocked.listInbox).not.toHaveBeenCalled();
    });

    test('after a load followed by a failed reload, reconnect still reloads page 0 only', async () => {
        await seed([mk('a')], 1);
        mocked.listInbox.mockRejectedValueOnce(new Error('down'));
        await loadInbox(0);
        expect(getInbox()).toMatchObject({loaded: true, error: 'down'});
        mocked.listInbox.mockClear();
        mocked.listInbox.mockResolvedValueOnce({items: [mk('b')], unread_count: 1});
        await reloadInboxIfLoaded();
        expect(mocked.listInbox).toHaveBeenCalledTimes(1);
        expect(mocked.listInbox).toHaveBeenCalledWith(0);
        expect(ids()).toEqual(['b']);
    });

    test('after resetInbox, reconnect does not reload', async () => {
        await seed([mk('a')], 1);
        resetInbox();
        mocked.listInbox.mockClear();
        expect(reloadInboxIfLoaded()).toBeUndefined();
        expect(mocked.listInbox).not.toHaveBeenCalled();
    });
});

describe('subscribers', () => {
    test('listeners get one call per state change and none after unsubscribe', async () => {
        const l = jest.fn();
        const off = subscribeInbox(l);
        inboxItemReceived(mk('a'));
        expect(l).toHaveBeenCalledTimes(1);
        mocked.listInbox.mockResolvedValueOnce({items: [mk('a')], unread_count: 1});
        await loadInbox(0);
        expect(l).toHaveBeenCalledTimes(3); // loading, then result
        off();
        inboxItemReceived(mk('b'));
        expect(l).toHaveBeenCalledTimes(3);
        off(); // double unsubscribe is harmless
    });

    test('several listeners each get called; unsubscribing one leaves the other', () => {
        const l1 = jest.fn();
        const l2 = jest.fn();
        const off1 = subscribeInbox(l1);
        const off2 = subscribeInbox(l2);
        inboxItemReceived(mk('a'));
        off1();
        inboxItemReceived(mk('b'));
        expect(l1).toHaveBeenCalledTimes(1);
        expect(l2).toHaveBeenCalledTimes(2);
        off2();
    });

    test('useInbox re-renders on change and not on a no-op', async () => {
        await seed([mk('a', 5)], 0);
        let renders = 0;
        let seen = getInbox();
        const Probe = () => {
            seen = useInbox();
            renders++;
            return null;
        };
        render(createElement(Probe));
        const base = renders;
        await act(async () => {
            await markRead(['a']); // already read: no-op
            await markRead(['ghost']);
            await markAllRead(); // nothing unread, count 0: no-op
        });
        expect(renders).toBe(base);
        act(() => inboxItemReceived(mk('b')));
        expect(renders).toBe(base + 1);
        expect(seen.items.map((i) => i.id)).toEqual(['b', 'a']);
    });
});

describe('resetInbox', () => {
    test('clears items, count, flags and error back to the initial state', async () => {
        await seed([mk('a')], 3);
        mocked.listInbox.mockRejectedValueOnce(new Error('e'));
        await loadInbox(0);
        expect(getInbox().error).toBe('e');
        resetInbox();
        expect(getInbox()).toEqual({items: [], unreadCount: 0, loaded: false, loading: false, nextPage: 1, hasMore: false});
        expect(getInbox()).toBe(initialInbox);
    });

    test('notifies subscribers', () => {
        const l = jest.fn();
        const off = subscribeInbox(l);
        resetInbox();
        expect(l).toHaveBeenCalledTimes(1);
        off();
    });
});

describe('fuzz: invariants under random op sequences', () => {
    // mulberry32: small seeded PRNG so failures reproduce.
    function rng(seed: number) {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6D2B79F5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    const check = (label: string) => {
        const s = getInbox();
        expect({label, ok: s.unreadCount >= 0 && Number.isInteger(s.unreadCount)}).toEqual({label, ok: true});
        const list = s.items.map((i) => i.id);
        expect({label, unique: new Set(list).size === list.length}).toEqual({label, unique: true});
        const created = s.items.map((i) => i.create_at);
        expect({label, sorted: created.every((c, i) => i === 0 || created[i - 1] >= c)}).toEqual({label, sorted: true});
    };

    test.each([1, 7, 42, 1337, 20261215])('seed %i: count >= 0, ids unique and newest-first after every step', async (seedValue) => {
        const r = rng(seedValue);
        const pick = <T>(arr: T[]) => arr[Math.floor(r() * arr.length)];
        const pool = Array.from({length: 12}, (_, i) => `id${i}`);
        const pending: Array<{settle: (ok: boolean) => void}> = [];
        let clock = 100;
        let olderClock = 50; // each later-page row is older than every row loaded before

        // The value is built when the request settles, so later pages are older than the pages settled before them.
        const pend = <T>(value: () => T) => {
            const d = deferred<T>();
            pending.push({settle: (ok) => (ok ? d.resolve(value()) : d.reject(new Error('fail')))});
            return d.promise;
        };
        mocked.listInbox.mockImplementation((page?: number) => {
            // Later pages are older than page 0, than any live item (create_at >= 100) and than earlier pages.
            return pend(() => {
                const items = pool.filter(() => r() < 0.5).map((id) => {
                    olderClock -= page ? 1 : 0;
                    return mk(id, r() < 0.5 ? 0 : 1, page ? olderClock : 1000 - pool.indexOf(id));
                });
                return {items, unread_count: Math.floor(r() * 15)};
            });
        });
        mocked.markInboxRead.mockImplementation(() => pend(() => undefined));
        mocked.markAllInboxRead.mockImplementation(() => pend(() => undefined));

        const running: Array<Promise<unknown>> = [];
        for (let step = 0; step < 400; step++) {
            const op = Math.floor(r() * 6);
            const label = `seed ${seedValue} step ${step} op ${op}`;
            switch (op) {
            case 0:
                running.push(loadInbox(r() < 0.7 ? 0 : 1));
                break;
            case 1:
                inboxItemReceived(mk(pick(pool), r() < 0.6 ? 0 : clock, clock++));
                break;
            case 2:
                running.push(markRead(Array.from({length: 1 + Math.floor(r() * 4)}, () => pick([...pool, 'ghost']))));
                break;
            case 3:
                running.push(markAllRead());
                break;
            default:
                if (pending.length) {
                    const idx = Math.floor(r() * pending.length);
                    const [p] = pending.splice(idx, 1);
                    p.settle(r() < 0.7);
                }
            }
            await flush(); // eslint-disable-line no-await-in-loop
            check(label);
        }
        while (pending.length) {
            pending.shift()!.settle(r() < 0.5);
            await flush(); // eslint-disable-line no-await-in-loop
            check(`seed ${seedValue} drain`);
        }
        await Promise.all(running);
        check(`seed ${seedValue} end`);
        expect(getInbox().loading).toBe(false);
    });
});

describe('paging state (nextPage / hasMore)', () => {
    const full = (prefix: string, start: number) => Array.from({length: 60}, (_, i) => mk(`${prefix}${i}`, 1, start - i));

    test('page 0 sets nextPage 1; a full page sets hasMore; a short page clears it', async () => {
        await seed(full('p', 1000), 0);
        expect(getInbox()).toMatchObject({nextPage: 1, hasMore: true});
        mocked.listInbox.mockResolvedValueOnce({items: [mk('x', 1, 5)], unread_count: 0});
        await loadMoreInbox();
        expect(mocked.listInbox).toHaveBeenLastCalledWith(1);
        expect(getInbox()).toMatchObject({nextPage: 2, hasMore: false});
        mocked.listInbox.mockClear();
        expect(loadMoreInbox()).toBeUndefined(); // nothing more
        expect(mocked.listInbox).not.toHaveBeenCalled();
    });

    test('a page-0 reload resets the paging state', async () => {
        await seed(full('p', 1000), 0);
        mocked.listInbox.mockResolvedValueOnce({items: full('q', 500), unread_count: 0});
        await loadMoreInbox();
        expect(getInbox().nextPage).toBe(2);
        mocked.listInbox.mockResolvedValueOnce({items: [mk('only', 1, 9)], unread_count: 0});
        await loadInbox(0);
        expect(getInbox()).toMatchObject({nextPage: 1, hasMore: false});
    });

    test('a stale page does not change nextPage or hasMore', async () => {
        await seed(full('p', 1000), 0);
        const stale = deferred<InboxPage>();
        mocked.listInbox.mockReturnValueOnce(stale.promise);
        const more = loadMoreInbox();
        mocked.listInbox.mockResolvedValueOnce({items: [mk('s', 1, 7)], unread_count: 0});
        await loadInbox(0);
        expect(getInbox()).toMatchObject({nextPage: 1, hasMore: false});
        stale.resolve({items: full('old', 400), unread_count: 0});
        await more;
        expect(getInbox()).toMatchObject({nextPage: 1, hasMore: false});
        expect(getInbox().items.map((i) => i.id)).toEqual(['s']);
    });

    test('a failed page keeps nextPage so Load more retries the same page; loadMore is ignored while loading', async () => {
        await seed(full('p', 1000), 0);
        mocked.listInbox.mockRejectedValueOnce(new Error('no'));
        await loadMoreInbox();
        expect(getInbox()).toMatchObject({nextPage: 1, hasMore: true, error: 'no'});
        const d = deferred<InboxPage>();
        mocked.listInbox.mockReturnValueOnce(d.promise);
        const first = loadMoreInbox();
        expect(loadMoreInbox()).toBeUndefined();
        d.resolve({items: [], unread_count: 0});
        await first;
        expect(mocked.listInbox).toHaveBeenCalledTimes(3);
    });
});
