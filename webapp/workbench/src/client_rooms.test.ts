// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

function mockFetch(status: number, body?: unknown) {
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText: '',
        json: async () => {
            if (body === undefined) {
                throw new Error('no body');
            }
            return body;
        },
    });
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

test('H12 room calls use the contract method, URL and body', async () => {
    const fn = mockFetch(200, {});
    const move = {x: 1, y: 2, w: 3, h: 4};
    await client.listRooms('t1');
    await client.createRoom('t1', {name: 'Lounge', ...move});
    await client.moveRoom('r1', move);
    await client.deleteRoom('r1');
    const calls = fn.mock.calls.map(([url, init]) => `${init.method} ${url} ${init.body ?? ''}`);
    expect(calls).toEqual([
        `GET ${BASE}/teams/t1/rooms `,
        `POST ${BASE}/teams/t1/rooms ${JSON.stringify({name: 'Lounge', ...move})}`,
        `PATCH ${BASE}/rooms/r1 ${JSON.stringify(move)}`,
        `DELETE ${BASE}/rooms/r1 `,
    ]);
});

test('H12 write calls send the CSRF header', async () => {
    const fn = mockFetch(200, {});
    await client.createRoom('t1', {name: 'x', x: 0, y: 0, w: 1, h: 1});
    expect(fn.mock.calls[0][1].headers['X-CSRF-Token']).toBe('tok123');
});

test('H12 ids are path-checked', async () => {
    mockFetch(200, {});
    await expect(client.deleteRoom('..')).rejects.toBeDefined();
    await expect(client.moveRoom('', {x: 0, y: 0, w: 1, h: 1})).rejects.toBeDefined();
});
