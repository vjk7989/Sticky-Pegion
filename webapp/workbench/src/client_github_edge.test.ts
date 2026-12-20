// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';
const TOKEN = 'github_pat_11AB"\\/?#&=%secret';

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

const calls = (pid: string) => [
    () => client.getGithubStatus(pid),
    () => client.connectGithub(pid, 'acme/repo', TOKEN),
    () => client.disconnectGithub(pid),
];

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

test('H13b edge: invalid project ids reject with 400 before any fetch', async () => {
    const fn = mockFetch(200, {});
    await Promise.all(['', '.', '..'].flatMap((pid) => calls(pid).map((call) => expect(call()).rejects.toMatchObject({name: 'ApiError', status: 400}))));
    expect(fn).not.toHaveBeenCalled();
});

test('H13b edge: odd project ids are encoded as one path segment', async () => {
    const fn = mockFetch(200, {});
    const cases: Array<[string, string]> = [
        ['a?b', 'a%3Fb'],
        ['a#b', 'a%23b'],
        ['a%2Fb', 'a%252Fb'],
        ['a b', 'a%20b'],
        ['...', '...'],
        ['ü', '%C3%BC'],
        ['../x', '..%2Fx'],
    ];
    await Promise.all(cases.flatMap(([pid]) => calls(pid).map((call) => call())));
    cases.forEach(([, want], i) => {
        const urls = fn.mock.calls.slice(i * 3, (i * 3) + 3).map(([url]) => url);
        expect(urls).toEqual(Array(3).fill(`${BASE}/projects/${want}/github`));
    });
});

test('H13b edge: token stays out of URL and headers on every call and is JSON-escaped in the PUT body', async () => {
    const fn = mockFetch(200, {});
    await Promise.all(calls('p1').map((call) => call()));
    for (const [url, init] of fn.mock.calls) {
        expect(url).not.toContain('secret');
        expect(JSON.stringify(init.headers)).not.toContain('secret');
    }
    const put = fn.mock.calls.find(([, init]) => init.method === 'PUT');
    expect(JSON.parse(put[1].body)).toEqual({repo: 'acme/repo', token: TOKEN});
});

test('H13b edge: headers per method (CSRF on writes, JSON content type only with a body)', async () => {
    const fn = mockFetch(200, {});
    await Promise.all(calls('p1').map((call) => call()));
    const [get, put, del] = fn.mock.calls.map(([, init]) => init);
    expect(get.headers['X-CSRF-Token']).toBeUndefined();
    expect(get.headers['Content-Type']).toBeUndefined();
    expect(get.body).toBeUndefined();
    expect(put.headers['X-CSRF-Token']).toBe('tok123');
    expect(put.headers['Content-Type']).toBe('application/json');
    expect(del.headers['X-CSRF-Token']).toBe('tok123');
    expect(del.headers['Content-Type']).toBeUndefined();
    expect(del.body).toBeUndefined();
    for (const init of [get, put, del]) {
        expect(init.credentials).toBe('include');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
    }
});

test('H13b edge: empty repo and token are still sent (server validates)', async () => {
    const fn = mockFetch(200, {});
    await client.connectGithub('p1', '', '');
    expect(fn.mock.calls[0][1].body).toBe('{"repo":"","token":""}');
});

test('H13b edge: basename prefix applies, with trailing slashes trimmed', async () => {
    (window as unknown as {basename?: string}).basename = '/sub//';
    const fn = mockFetch(200, {});
    await client.getGithubStatus('p1');
    expect(fn.mock.calls[0][0]).toBe(`/sub${BASE}/projects/p1/github`);
});

test('H13b edge: error paths', async () => {
    mockFetch(409, {error: 'repository is connected to another project'}, 'Conflict');
    await expect(client.connectGithub('p1', 'a/b', TOKEN)).rejects.toMatchObject({status: 409, message: 'repository is connected to another project'});

    mockFetch(502, undefined, 'Bad Gateway');
    await expect(client.connectGithub('p1', 'a/b', TOKEN)).rejects.toMatchObject({status: 502, message: 'Bad Gateway'});

    mockFetch(503, {error: '   '}, '');
    await expect(client.getGithubStatus('p1')).rejects.toMatchObject({status: 503, message: 'request failed (503)'});

    mockFetch(403, {error: 'forbidden'});
    await expect(client.disconnectGithub('p1')).rejects.toMatchObject({name: 'ApiError', status: 403});

    mockFetch(200);
    await expect(client.getGithubStatus('p1')).rejects.toMatchObject({status: 200, message: 'invalid response'});
});

test.each([[400, undefined], [500, {}], [200, undefined]] as Array<[number, unknown]>)('H13b edge: ApiError message from the client never carries the token (status %i)', async (status, body) => {
    mockFetch(status, body, '');
    const err = await client.connectGithub('p1', 'a/b', TOKEN).catch((e) => e);
    expect(err).toBeInstanceOf(client.ApiError);
    expect(String(err.message)).not.toContain('secret');
});

test('H13b edge: network failure propagates and makes exactly one request', async () => {
    const fn = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    (global as unknown as {fetch: unknown}).fetch = fn;
    await expect(client.connectGithub('p1', 'a/b', TOKEN)).rejects.toThrow('Failed to fetch');
    expect(fn).toHaveBeenCalledTimes(1);
});
