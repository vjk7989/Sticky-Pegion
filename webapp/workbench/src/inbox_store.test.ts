// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import {getInbox, inboxItemReceived, loadInbox, markAllRead, markRead, reloadInboxIfLoaded, resetInbox, selectInbox, selectUnreadCount} from './inbox_store';
import {resetState, wsHandlers} from './store';
import type {InboxItem} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    listInbox: jest.fn(),
    markInboxRead: jest.fn(),
    markAllInboxRead: jest.fn(),
    listProjects: jest.fn(),
    listIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const mk = (id: string, readAt = 0): InboxItem => ({id, user_id: 'me', kind: 'mention', team_id: 't', channel_id: 'c', post_id: 'p', root_id: '', activity_id: 'a', actor_id: 'x', snippet: id, create_at: 1, read_at: readAt});
const ids = () => getInbox().items.map((i) => i.id);
const WS = 'custom_com.stickypigeon.workbench_inbox_item';

beforeEach(() => {
    jest.resetAllMocks();
    resetInbox();
    resetState();
});

describe('loadInbox', () => {
    test('page 0 replaces and takes unread_count from the server', async () => {
        mocked.listInbox.mockResolvedValue({items: [mk('a'), mk('b', 5)], unread_count: 7});
        await loadInbox();
        expect(mocked.listInbox).toHaveBeenCalledWith(0);
        expect(ids()).toEqual(['a', 'b']);
        expect(selectUnreadCount(getInbox())).toBe(7);
        expect(selectInbox(getInbox()).loaded).toBe(true);
        mocked.listInbox.mockResolvedValue({items: [mk('z')], unread_count: 1});
        await loadInbox(0);
        expect(ids()).toEqual(['z']);
    });

    test('later pages append and dedupe across pages and within a page', async () => {
        mocked.listInbox.mockResolvedValueOnce({items: [mk('a'), mk('b')], unread_count: 2}).mockResolvedValueOnce({items: [mk('b'), mk('c'), mk('c')], unread_count: 3});
        await loadInbox(0);
        await loadInbox(1);
        expect(ids()).toEqual(['a', 'b', 'c']);
        expect(getInbox().unreadCount).toBe(3);
    });

    test('failure sets the error and keeps items; loading is cleared', async () => {
        mocked.listInbox.mockResolvedValueOnce({items: [mk('a')], unread_count: 1}).mockRejectedValueOnce(new Error('down'));
        await loadInbox();
        await loadInbox();
        expect(getInbox()).toMatchObject({error: 'down', loading: false, loaded: true});
        expect(ids()).toEqual(['a']);
    });
});

describe('markRead', () => {
    beforeEach(async () => {
        mocked.listInbox.mockResolvedValue({items: [mk('a'), mk('b'), mk('c', 9)], unread_count: 2});
        await loadInbox();
    });

    test('optimistically marks only unread rows and decrements by the number changed', async () => {
        mocked.markInboxRead.mockResolvedValue(undefined);
        await markRead(['a', 'c', 'nope']);
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['a']);
        expect(getInbox().items.find((i) => i.id === 'a')?.read_at).toBeGreaterThan(0);
        expect(getInbox().items.find((i) => i.id === 'c')?.read_at).toBe(9);
        expect(getInbox().unreadCount).toBe(1);
    });

    test('an already-read item marked again sends nothing and does not decrement', async () => {
        await markRead(['c']);
        expect(mocked.markInboxRead).not.toHaveBeenCalled();
        expect(getInbox().unreadCount).toBe(2);
        await markRead([]);
        expect(mocked.markInboxRead).not.toHaveBeenCalled();
    });

    test('is visible optimistically before the request settles', async () => {
        let done!: () => void;
        mocked.markInboxRead.mockReturnValue(new Promise<void>((r) => {
            done = r;
        }));
        const p = markRead(['a']);
        expect(getInbox().unreadCount).toBe(1);
        done();
        await p;
        expect(getInbox().unreadCount).toBe(1);
    });

    test('failure rolls back exactly those rows and the count, and sets the error', async () => {
        mocked.markInboxRead.mockRejectedValue(new Error('boom'));
        await markRead(['a', 'b', 'c']);
        expect(getInbox().items.map((i) => i.read_at)).toEqual([0, 0, 9]);
        expect(getInbox().unreadCount).toBe(2);
        expect(getInbox().error).toBe('boom');
    });

    test('rollback does not double-count a row that became unread again meanwhile', async () => {
        let fail!: (e: Error) => void;
        mocked.markInboxRead.mockReturnValue(new Promise<void>((_res, rej) => {
            fail = rej;
        }));
        const p = markRead(['a']);
        inboxItemReceived(mk('a')); // upgrade: unread again, count +1
        expect(getInbox().unreadCount).toBe(2);
        fail(new Error('x'));
        await p;
        expect(getInbox().unreadCount).toBe(2);
        expect(getInbox().items.find((i) => i.id === 'a')?.read_at).toBe(0);
    });
});

describe('markAllRead', () => {
    beforeEach(async () => {
        mocked.listInbox.mockResolvedValue({items: [mk('a'), mk('b'), mk('c', 9)], unread_count: 5});
        await loadInbox();
    });

    test('optimistic: all rows read, count 0', async () => {
        mocked.markAllInboxRead.mockResolvedValue(undefined);
        await markAllRead();
        expect(getInbox().items.every((i) => i.read_at > 0)).toBe(true);
        expect(getInbox().items.find((i) => i.id === 'c')?.read_at).toBe(9);
        expect(getInbox().unreadCount).toBe(0);
    });

    test('failure restores rows and the previous count (including unloaded unread)', async () => {
        mocked.markAllInboxRead.mockRejectedValue(new Error('no'));
        await markAllRead();
        expect(getInbox().items.map((i) => i.read_at)).toEqual([0, 0, 9]);
        expect(getInbox().unreadCount).toBe(5);
        expect(getInbox().error).toBe('no');
    });

    test('nothing unread: no request', async () => {
        mocked.listInbox.mockResolvedValue({items: [mk('c', 9)], unread_count: 0});
        await loadInbox();
        await markAllRead();
        expect(mocked.markAllInboxRead).not.toHaveBeenCalled();
    });
});

describe('inboxItemReceived', () => {
    beforeEach(async () => {
        mocked.listInbox.mockResolvedValue({items: [mk('a'), mk('b', 9)], unread_count: 1});
        await loadInbox();
    });

    test('a new unread item goes to the top and counts', () => {
        inboxItemReceived(mk('n'));
        expect(ids()).toEqual(['n', 'a', 'b']);
        expect(getInbox().unreadCount).toBe(2);
    });

    test('a new already-read item does not count', () => {
        inboxItemReceived(mk('n', 5));
        expect(ids()[0]).toBe('n');
        expect(getInbox().unreadCount).toBe(1);
    });

    test('an already-unread item keeps its sorted position without changing the count', () => {
        inboxItemReceived({...mk('a'), snippet: 'edited', create_at: 5});
        expect(ids()).toEqual(['a', 'b']);
        expect(getInbox().items[0].snippet).toBe('edited');
        expect(getInbox().unreadCount).toBe(1);
    });

    test('a read item upgraded to unread counts once and moves to the top', () => {
        inboxItemReceived(mk('b'));
        expect(ids()).toEqual(['b', 'a']);
        expect(getInbox().items[0].read_at).toBe(0);
        expect(getInbox().unreadCount).toBe(2);
        inboxItemReceived(mk('b'));
        expect(getInbox().unreadCount).toBe(2);
    });

    test('works before any load', () => {
        resetInbox();
        inboxItemReceived(mk('n'));
        expect(getInbox()).toMatchObject({unreadCount: 1, loaded: false});
    });
});

describe('websocket handler', () => {
    test('accepts the item as an object or as a JSON string', () => {
        wsHandlers[WS]({data: {item: mk('o')}});
        wsHandlers[WS]({data: {item: JSON.stringify(mk('s'))}});
        expect(ids()).toEqual(['s', 'o']);
        expect(getInbox().unreadCount).toBe(2);
    });

    test('malformed payloads are ignored without throwing', () => {
        for (const msg of [undefined, null, {}, {data: null}, {data: {}}, {data: {item: 'not json'}}, {data: {item: '{"x":1}'}}, {data: {item: 5}}, {data: {item: {id: ''}}}, {data: {item: null}}]) {
            expect(() => wsHandlers[WS](msg as never)).not.toThrow();
        }
        expect(ids()).toEqual([]);
        expect(getInbox().unreadCount).toBe(0);
    });
});

describe('reconnect reload', () => {
    test('reloads page 0 only when the inbox was loaded', async () => {
        mocked.listInbox.mockResolvedValue({items: [mk('a')], unread_count: 1});
        expect(reloadInboxIfLoaded()).toBeUndefined();
        expect(mocked.listInbox).not.toHaveBeenCalled();
        await loadInbox();
        mocked.listInbox.mockResolvedValue({items: [mk('a'), mk('b')], unread_count: 2});
        await reloadInboxIfLoaded();
        expect(mocked.listInbox).toHaveBeenLastCalledWith(0);
        expect(ids()).toEqual(['a', 'b']);
    });

    test('the plugin reconnect handler triggers it', async () => {
        mocked.listInbox.mockResolvedValue({items: [mk('a')], unread_count: 1});
        mocked.listProjects.mockResolvedValue([]);
        let handler: (() => void) | undefined;
        const registerReconnectHandler = jest.fn((h: () => void) => {
            handler = h;
        });
        const registry = {registerProduct: jest.fn(), registerReconnectHandler};
        (window as unknown as {registerPlugin: unknown}).registerPlugin = (_id: string, plugin: {initialize(r: unknown, s: unknown): void}) => plugin.initialize(registry, {getState: () => ({entities: {teams: {currentTeamId: 't'}}}), subscribe: () => () => {}});
        let inbox: typeof import('./inbox_store') | undefined;
        jest.isolateModules(() => {
            require('./index');
            inbox = require('./inbox_store');
        });
        handler?.();
        await new Promise((r) => setTimeout(r));
        expect(mocked.listInbox).not.toHaveBeenCalled(); // not loaded in that module registry
        mocked.listInbox.mockResolvedValue({items: [mk('a')], unread_count: 1});
        await inbox?.loadInbox();
        mocked.listInbox.mockClear();
        handler?.();
        await new Promise((r) => setTimeout(r));
        expect(mocked.listInbox).toHaveBeenCalledWith(0);
    });
});
