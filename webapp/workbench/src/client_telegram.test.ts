// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

function mockFetch(status: number, body?: unknown, statusText = '') {
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText,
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

test('H13a telegram calls use the contract method and URL', async () => {
    const fn = mockFetch(200, {});
    await client.getTelegramStatus();
    await client.linkTelegram();
    await client.unlinkTelegram();
    const calls = fn.mock.calls.map(([url, init]) => `${init.method} ${url} ${init.body ?? ''}`);
    expect(calls).toEqual([
        `GET ${BASE}/telegram `,
        `POST ${BASE}/telegram/link `,
        `DELETE ${BASE}/telegram `,
    ]);
});

test('H13a telegram calls send credentials and X-Requested-With', async () => {
    const fn = mockFetch(200, {});
    await client.getTelegramStatus();
    await client.linkTelegram();
    await client.unlinkTelegram();
    for (const [, init] of fn.mock.calls) {
        expect(init.credentials).toBe('include');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
    }
});

test('H13a CSRF header is sent on POST and DELETE, not GET', async () => {
    const fn = mockFetch(200, {});
    await client.getTelegramStatus();
    await client.linkTelegram();
    await client.unlinkTelegram();
    expect(fn.mock.calls[0][1].headers['X-CSRF-Token']).toBeUndefined();
    expect(fn.mock.calls[1][1].headers['X-CSRF-Token']).toBe('tok123');
    expect(fn.mock.calls[2][1].headers['X-CSRF-Token']).toBe('tok123');
});

test('H13a 204 resolves to undefined', async () => {
    mockFetch(204);
    await expect(client.unlinkTelegram()).resolves.toBeUndefined();
});

test('H13a non-2xx throws ApiError with status and message', async () => {
    mockFetch(503, {error: 'telegram disabled'}, 'Service Unavailable');
    await expect(client.linkTelegram()).rejects.toMatchObject({name: 'ApiError', status: 503, message: 'telegram disabled'});
});

test('H13a window.basename prefixes the URL', async () => {
    (window as unknown as {basename?: string}).basename = '/chat/';
    const fn = mockFetch(200, {enabled: true, connected: false});
    await expect(client.getTelegramStatus()).resolves.toEqual({enabled: true, connected: false});
    expect(fn.mock.calls[0][0]).toBe(`/chat${BASE}/telegram`);
});
