// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import type {Room, RoomInput, RoomMove} from './types';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

type FetchInit = {method: string; headers: Record<string, string>; credentials: string; body: unknown};
type Res = {ok: boolean; status: number; statusText: string; json: () => Promise<unknown>};

function res(status: number, body?: unknown, statusText = ''): Res {
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText,
        json: async () => {
            if (body === undefined) {
                throw new SyntaxError('Unexpected token < in JSON');
            }
            return body;
        },
    };
}

function mockFetch(status: number, body?: unknown, statusText = '') {
    const fn = jest.fn().mockResolvedValue(res(status, body, statusText));
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

function init(fn: jest.Mock, i = 0): FetchInit {
    return fn.mock.calls[i][1] as FetchInit;
}

function url(fn: jest.Mock, i = 0): string {
    return fn.mock.calls[i][0] as string;
}

function clearCsrf() {
    document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
}

const INPUT: RoomInput = {name: 'Lounge', x: 0, y: 23, w: 6, h: 1};
const MOVE: RoomMove = {x: 11, y: 0, w: 1, h: 6};

const ROOM: Room = {id: 'r1', team_id: 't1', channel_id: 'c1', name: 'Lounge', channel_name: 'lounge-abc', x: 0, y: 0, w: 2, h: 2, create_at: 1, update_at: 2};

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

afterEach(() => {
    delete (window as unknown as {basename?: string}).basename;
});

// One entry per H12 room call: [name, invoke with id, method, path for id, expected JSON body or undefined].
type Case = [string, (id: string) => Promise<unknown>, string, (seg: string) => string, unknown];
const ID_CASES: Case[] = [
    ['listRooms', (id) => client.listRooms(id), 'GET', (s) => `/teams/${s}/rooms`, undefined],
    ['createRoom', (id) => client.createRoom(id, INPUT), 'POST', (s) => `/teams/${s}/rooms`, INPUT],
    ['moveRoom', (id) => client.moveRoom(id, MOVE), 'PATCH', (s) => `/rooms/${s}`, MOVE],
    ['deleteRoom', (id) => client.deleteRoom(id), 'DELETE', (s) => `/rooms/${s}`, undefined],
];

describe('room calls: method, URL and body', () => {
    test.each(ID_CASES)('%s: exact method, path and body', async (_n, invoke, method, path, body) => {
        const fn = mockFetch(200, {});
        await invoke('id1');
        expect(fn).toHaveBeenCalledTimes(1);
        expect(init(fn).method).toBe(method);
        expect(url(fn)).toBe(BASE + path('id1'));
        if (body === undefined) {
            expect(init(fn).body).toBeUndefined();
            expect(init(fn).headers['Content-Type']).toBeUndefined();
        } else {
            expect(JSON.parse(init(fn).body as string)).toEqual(body);
            expect(init(fn).headers['Content-Type']).toBe('application/json');
        }
        expect(init(fn).credentials).toBe('include');
        expect(init(fn).headers['X-Requested-With']).toBe('XMLHttpRequest');
    });

    test('createRoom sends exactly name, x, y, w, h; moveRoom sends no name', async () => {
        const fn = mockFetch(200, ROOM);
        await client.createRoom('t1', INPUT);
        await client.moveRoom('r1', MOVE);
        expect(Object.keys(JSON.parse(init(fn, 0).body as string)).sort()).toEqual(['h', 'name', 'w', 'x', 'y']);
        expect(Object.keys(JSON.parse(init(fn, 1).body as string)).sort()).toEqual(['h', 'w', 'x', 'y']);
    });

    test('zero coordinates are sent, not dropped', async () => {
        const fn = mockFetch(200, ROOM);
        await client.moveRoom('r1', {x: 0, y: 0, w: 1, h: 1});
        expect(init(fn).body).toBe(JSON.stringify({x: 0, y: 0, w: 1, h: 1}));
    });

    test('a window basename prefixes room routes', async () => {
        (window as unknown as {basename?: string}).basename = '/mm/';
        const fn = mockFetch(204);
        await client.deleteRoom('r1');
        mockFetch(200, []);
        const fn2 = (global as unknown as {fetch: jest.Mock}).fetch;
        await client.listRooms('t1');
        expect(url(fn)).toBe(`/mm${BASE}/rooms/r1`);
        expect(url(fn2)).toBe(`/mm${BASE}/teams/t1/rooms`);
    });
});

describe('CSRF', () => {
    test.each(ID_CASES.filter((c) => c[2] !== 'GET'))('%s sends the CSRF header', async (_n, invoke) => {
        const fn = mockFetch(200, {});
        await invoke('id1');
        expect(init(fn).headers['X-CSRF-Token']).toBe('tok123');
    });

    test('listRooms (GET) sends no CSRF header', async () => {
        const fn = mockFetch(200, []);
        await client.listRooms('t1');
        expect(init(fn).headers['X-CSRF-Token']).toBeUndefined();
    });

    test('no cookie means no CSRF header, and the write is still sent', async () => {
        clearCsrf();
        const fn = mockFetch(204);
        await client.deleteRoom('r1');
        expect(fn).toHaveBeenCalledTimes(1);
        expect('X-CSRF-Token' in init(fn).headers).toBe(false);
    });

    test('the token is read from among other cookies', async () => {
        document.cookie = 'other=1';
        document.cookie = 'MMCSRF=abc=def';
        const fn = mockFetch(200, ROOM);
        await client.moveRoom('r1', MOVE);
        expect(init(fn).headers['X-CSRF-Token']).toBe('abc=def');
    });
});

describe('pathSeg on every room id', () => {
    test.each(ID_CASES)('%s: rejects "", "." and ".." with ApiError 400 and sends nothing', async (_n, invoke) => {
        const fn = mockFetch(200, {});
        for (const bad of ['', '.', '..']) {
            // eslint-disable-next-line no-await-in-loop
            const err = await invoke(bad).then(() => null, (e) => e);
            expect(err).toBeInstanceOf(client.ApiError);
            expect(err).toMatchObject({status: 400, message: 'invalid id'});
        }
        expect(fn).not.toHaveBeenCalled();
    });

    test.each(ID_CASES)('%s: rejects asynchronously (returns a promise, never throws at call time)', (_n, invoke) => {
        mockFetch(200, {});
        let p: Promise<unknown> | undefined;
        expect(() => {
            p = invoke('..');
        }).not.toThrow();
        return expect(p).rejects.toBeInstanceOf(client.ApiError);
    });

    test.each(ID_CASES)('%s: encodes "/", "?", "#", "%%" and a Windows backslash', async (_n, invoke, _m, path) => {
        const fn = mockFetch(200, {});
        await invoke('a/b?c#d');
        await invoke('..\\x');
        await invoke('../t2');
        await invoke('50%');
        expect(url(fn, 0)).toBe(BASE + path('a%2Fb%3Fc%23d'));
        expect(url(fn, 1)).toBe(BASE + path('..%5Cx'));
        expect(url(fn, 2)).toBe(BASE + path('..%2Ft2'));
        expect(url(fn, 3)).toBe(BASE + path('50%25'));
    });

    test.each(ID_CASES)('%s: dot-like ids that are not exactly "." or ".." are sent', async (_n, invoke, _m, path) => {
        const fn = mockFetch(200, {});
        await invoke('...');
        await invoke('.a');
        await invoke(' ');
        expect(url(fn, 0)).toBe(BASE + path('...'));
        expect(url(fn, 1)).toBe(BASE + path('.a'));
        expect(url(fn, 2)).toBe(BASE + path('%20'));
    });
});

describe('responses', () => {
    test('listRooms returns rooms with name and channel_name from the server', async () => {
        mockFetch(200, [ROOM]);
        const rooms = await client.listRooms('t1');
        expect(rooms).toEqual([ROOM]);
        expect(rooms[0].name).toBe('Lounge');
        expect(rooms[0].channel_name).toBe('lounge-abc');
    });

    test('deleteRoom resolves undefined on 204', async () => {
        mockFetch(204);
        await expect(client.deleteRoom('r1')).resolves.toBeUndefined();
    });

    test('409 overlap surfaces the server message and status', async () => {
        mockFetch(409, {error: 'room overlaps'}, 'Conflict');
        const err = await client.moveRoom('r1', MOVE).then(() => null, (e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 409, message: 'room overlaps'});
    });

    test('400 with a non-JSON body keeps the status text', async () => {
        mockFetch(400, undefined, 'Bad Request');
        await expect(client.createRoom('t1', INPUT)).rejects.toMatchObject({status: 400, message: 'Bad Request'});
    });

    test('an error body with a blank error falls back to the status text', async () => {
        mockFetch(409, {error: '   '}, 'Conflict');
        await expect(client.createRoom('t1', INPUT)).rejects.toMatchObject({status: 409, message: 'Conflict'});
    });

    test('a 200 with an unparsable body rejects as invalid response', async () => {
        mockFetch(200);
        await expect(client.listRooms('t1')).rejects.toMatchObject({message: 'invalid response'});
    });
});
