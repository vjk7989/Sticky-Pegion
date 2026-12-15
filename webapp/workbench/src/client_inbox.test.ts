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

test('listInbox GETs /inbox without query params when none are given', async () => {
    const page = {items: [], unread_count: 0};
    const f = mockFetch(200, page);
    await expect(client.listInbox()).resolves.toEqual(page);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(`${BASE}/inbox`);
    expect(init.method).toBe('GET');
    expect(init.headers['X-CSRF-Token']).toBeUndefined();
    expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
    expect(init.credentials).toBe('include');
    expect(init.body).toBeUndefined();
});

test('listInbox sends page and per_page only when given', async () => {
    const f = mockFetch(200, {items: [], unread_count: 0});
    await client.listInbox(2, 30);
    expect(f.mock.calls[0][0]).toBe(`${BASE}/inbox?page=2&per_page=30`);
    await client.listInbox(0);
    expect(f.mock.calls[1][0]).toBe(`${BASE}/inbox?page=0`);
    await client.listInbox(undefined, 10);
    expect(f.mock.calls[2][0]).toBe(`${BASE}/inbox?per_page=10`);
});

test('markInboxRead POSTs the ids with CSRF and a JSON body; 204 resolves undefined', async () => {
    const f = mockFetch(204);
    await expect(client.markInboxRead(['a', 'b'])).resolves.toBeUndefined();
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(`${BASE}/inbox/read`);
    expect(init.method).toBe('POST');
    expect(init.headers['X-CSRF-Token']).toBe('tok123');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ids: ['a', 'b']});
});

test('markAllInboxRead POSTs /inbox/read_all with CSRF and no body', async () => {
    const f = mockFetch(204);
    await expect(client.markAllInboxRead()).resolves.toBeUndefined();
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(`${BASE}/inbox/read_all`);
    expect(init.method).toBe('POST');
    expect(init.headers['X-CSRF-Token']).toBe('tok123');
    expect(init.headers['Content-Type']).toBeUndefined();
    expect(init.body).toBeUndefined();
});

test('getBacklinks GETs the encoded issue path', async () => {
    const links = [{kind: 'issue', issue_id: 'i2', key: 'TSK-2', title: 'x', create_at: 1}];
    const f = mockFetch(200, links);
    await expect(client.getBacklinks('a/b c')).resolves.toEqual(links);
    expect(f.mock.calls[0][0]).toBe(`${BASE}/issues/a%2Fb%20c/backlinks`);
    expect(f.mock.calls[0][1].method).toBe('GET');
});

test('errors map to ApiError with the server message, falling back to statusText', async () => {
    mockFetch(403, {error: 'not yours'});
    await expect(client.listInbox()).rejects.toMatchObject({name: 'ApiError', status: 403, message: 'not yours'});
    mockFetch(500, undefined, 'Server Error');
    await expect(client.markAllInboxRead()).rejects.toMatchObject({status: 500, message: 'Server Error'});
    mockFetch(404, {error: 'issue not found'});
    await expect(client.getBacklinks('x')).rejects.toBeInstanceOf(client.ApiError);
});

test('a 200 with an unparsable body is an invalid response', async () => {
    mockFetch(200);
    await expect(client.listInbox()).rejects.toMatchObject({message: 'invalid response'});
});
