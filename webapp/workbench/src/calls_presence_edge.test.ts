// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {callsEventNames, callsWsHandlers, fetchRoomOccupants, joinRoomCall, subscribeCallsChanged} from './calls_presence';

type Res = {ok: boolean; status: number; statusText: string; json: () => Promise<unknown>};

function res(status: number, body?: unknown): Res {
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: '',
        json: async () => {
            if (body === undefined) {
                throw new SyntaxError('Unexpected token < in JSON');
            }
            return body;
        },
    };
}

function mockFetch(status: number, body?: unknown) {
    const fn = jest.fn().mockResolvedValue(res(status, body));
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

const CALLS_URL = '/plugins/com.mattermost.calls/channels';

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
});

afterEach(() => {
    delete (window as unknown as {basename?: string}).basename;
});

describe('fetchRoomOccupants: request', () => {
    test('GETs the Calls channels list with credentials and the XHR header', async () => {
        const fn = mockFetch(200, []);
        await fetchRoomOccupants(['c1']);
        expect(fn).toHaveBeenCalledTimes(1);
        expect(fn.mock.calls[0][0]).toBe(CALLS_URL);
        const init = fn.mock.calls[0][1];
        expect(init.method ?? 'GET').toBe('GET');
        expect(init.credentials).toBe('include');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
        expect(init.body).toBeUndefined();
    });

    test('the URL is prefixed by window.basename, trailing slashes trimmed', async () => {
        (window as unknown as {basename?: string}).basename = '/mm//';
        const fn = mockFetch(200, []);
        await fetchRoomOccupants(['c1']);
        expect(fn.mock.calls[0][0]).toBe(`/mm${CALLS_URL}`);
    });

    test('a basename without a trailing slash is used as is', async () => {
        (window as unknown as {basename?: string}).basename = '/sub';
        const fn = mockFetch(200, []);
        await fetchRoomOccupants(['c1']);
        expect(fn.mock.calls[0][0]).toBe(`/sub${CALLS_URL}`);
    });
});

describe('fetchRoomOccupants: failures give {}', () => {
    test.each([
        ['404 (Calls not installed)', 404, [{channel_id: 'c1', call: {sessions: [{user_id: 'u1'}]}}]],
        ['500', 500, {error: 'x'}],
        ['403', 403, undefined],
        ['200 with a non-JSON body', 200, undefined],
        ['200 with an object body', 200, {channel_id: 'c1', call: {sessions: [{user_id: 'u1'}]}}],
        ['200 with a null body', 200, null],
        ['200 with a string body', 200, 'c1'],
    ] as Array<[string, number, unknown]>)('%s', async (_n, status, body) => {
        mockFetch(status, body);
        await expect(fetchRoomOccupants(['c1'])).resolves.toEqual({});
    });

    test('a network error gives {}', async () => {
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(fetchRoomOccupants(['c1'])).resolves.toEqual({});
    });
});

describe('fetchRoomOccupants: mapping', () => {
    test('only requested channel ids are returned', async () => {
        mockFetch(200, [
            {channel_id: 'c1', call: {sessions: [{user_id: 'u1'}]}},
            {channel_id: 'other', call: {sessions: [{user_id: 'u9'}]}},
            {channel_id: 'c2', call: {sessions: [{user_id: 'u2'}, {user_id: 'u3'}]}},
        ]);
        await expect(fetchRoomOccupants(['c1', 'c2'])).resolves.toEqual({c1: ['u1'], c2: ['u2', 'u3']});
    });

    test('no requested ids gives {} even when calls are active', async () => {
        mockFetch(200, [{channel_id: 'c1', call: {sessions: [{user_id: 'u1'}]}}]);
        await expect(fetchRoomOccupants([])).resolves.toEqual({});
    });

    test('a channel with a call but no sessions gets an empty array', async () => {
        mockFetch(200, [
            {channel_id: 'c1', call: {sessions: []}},
            {channel_id: 'c2', call: {}},
        ]);
        await expect(fetchRoomOccupants(['c1', 'c2'])).resolves.toEqual({c1: [], c2: []});
    });

    test('a channel without a call gets no key', async () => {
        mockFetch(200, [
            {channel_id: 'c1'},
            {channel_id: 'c2', call: null},
        ]);
        const out = await fetchRoomOccupants(['c1', 'c2']);
        expect(out).toEqual({});
        expect('c1' in out).toBe(false);
        expect('c2' in out).toBe(false);
    });

    test('null entries, missing channel ids and sessions without user_id are skipped', async () => {
        mockFetch(200, [
            null,
            {call: {sessions: [{user_id: 'u0'}]}},
            {channel_id: '', call: {sessions: [{user_id: 'u0'}]}},
            {channel_id: 'c1', call: {sessions: [{}, {user_id: ''}, {user_id: 'u1'}]}},
        ]);
        await expect(fetchRoomOccupants(['c1', ''])).resolves.toEqual({c1: ['u1']});
    });

    test('session order from Calls is kept', async () => {
        mockFetch(200, [{channel_id: 'c1', call: {sessions: [{user_id: 'z'}, {user_id: 'a'}, {user_id: 'm'}]}}]);
        await expect(fetchRoomOccupants(['c1'])).resolves.toEqual({c1: ['z', 'a', 'm']});
    });

    test('duplicate sessions for the same user are listed once, first-seen order kept', async () => {
        mockFetch(200, [{channel_id: 'c1', call: {sessions: [{user_id: 'u1'}, {user_id: 'u1'}, {user_id: 'u2'}]}}]);
        await expect(fetchRoomOccupants(['c1'])).resolves.toEqual({c1: ['u1', 'u2']});
    });

    test('dedupe keeps first-seen order when a user rejoins later', async () => {
        mockFetch(200, [{channel_id: 'c1', call: {sessions: [{user_id: 'u2'}, {user_id: 'u1'}, {user_id: 'u2'}]}}]);
        await expect(fetchRoomOccupants(['c1'])).resolves.toEqual({c1: ['u2', 'u1']});
    });

    test('dedupe is per channel: one user in two calls is listed in both', async () => {
        mockFetch(200, [
            {channel_id: 'c1', call: {sessions: [{user_id: 'u1'}]}},
            {channel_id: 'c2', call: {sessions: [{user_id: 'u1'}]}},
        ]);
        await expect(fetchRoomOccupants(['c1', 'c2'])).resolves.toEqual({c1: ['u1'], c2: ['u1']});
    });

    test('a null session entry is skipped without throwing', async () => {
        mockFetch(200, [{channel_id: 'c1', call: {sessions: [null, {user_id: 'u1'}, null]}}]);
        await expect(fetchRoomOccupants(['c1'])).resolves.toEqual({c1: ['u1']});
    });

    test('non-object session entries and a non-array sessions field are skipped without throwing', async () => {
        mockFetch(200, [
            {channel_id: 'c1', call: {sessions: ['u9', 7, true, {user_id: 'u1'}]}},
            {channel_id: 'c2', call: {sessions: {user_id: 'u2'}}},
        ]);
        await expect(fetchRoomOccupants(['c1', 'c2'])).resolves.toEqual({c1: ['u1'], c2: []});
    });

    test('duplicate requested channel ids are harmless', async () => {
        mockFetch(200, [{channel_id: 'c1', call: {sessions: [{user_id: 'u1'}]}}]);
        await expect(fetchRoomOccupants(['c1', 'c1'])).resolves.toEqual({c1: ['u1']});
    });
});

describe('joinRoomCall', () => {
    test('posts connectCall with the channel id to window.origin', () => {
        const spy = jest.spyOn(window, 'postMessage').mockImplementation(() => undefined);
        try {
            joinRoomCall('c-42');
            expect(spy).toHaveBeenCalledTimes(1);
            expect(spy).toHaveBeenCalledWith({type: 'connectCall', channelID: 'c-42'}, window.origin);
            expect(spy.mock.calls[0][1]).not.toBe('*');
        } finally {
            spy.mockRestore();
        }
    });
});

describe('Calls events', () => {
    const PREFIX = 'custom_com.mattermost.calls_';

    test('the four Calls events are named for the Calls plugin', () => {
        expect(callsEventNames).toEqual([`${PREFIX}user_joined`, `${PREFIX}user_left`, `${PREFIX}call_start`, `${PREFIX}call_end`]);
        expect(Object.keys(callsWsHandlers).sort()).toEqual([...callsEventNames].sort());
    });

    test.each(callsEventNames)('%s notifies every subscriber once', (name) => {
        const l1 = jest.fn();
        const l2 = jest.fn();
        const off1 = subscribeCallsChanged(l1);
        const off2 = subscribeCallsChanged(l2);
        try {
            callsWsHandlers[name]({data: {}});
            expect(l1).toHaveBeenCalledTimes(1);
            expect(l2).toHaveBeenCalledTimes(1);
        } finally {
            off1();
            off2();
        }
    });

    test('unsubscribe stops only that listener; calling it twice is harmless', () => {
        const l1 = jest.fn();
        const l2 = jest.fn();
        const off1 = subscribeCallsChanged(l1);
        const off2 = subscribeCallsChanged(l2);
        off1();
        off1();
        callsWsHandlers[callsEventNames[0]]({});
        expect(l1).not.toHaveBeenCalled();
        expect(l2).toHaveBeenCalledTimes(1);
        off2();
        callsWsHandlers[callsEventNames[0]]({});
        expect(l2).toHaveBeenCalledTimes(1);
    });

    test('an event with no subscribers does nothing', () => {
        expect(() => callsWsHandlers[callsEventNames[3]]({})).not.toThrow();
    });
});
