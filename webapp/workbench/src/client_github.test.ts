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

test('H13b github calls use the contract method, URL and body', async () => {
    const fn = mockFetch(200, {});
    await client.getGithubStatus('p1');
    await client.connectGithub('p1', 'acme/repo', 'ghp_secret');
    await client.disconnectGithub('p1');
    const calls = fn.mock.calls.map(([url, init]) => `${init.method} ${url} ${init.body ?? ''}`);
    expect(calls).toEqual([
        `GET ${BASE}/projects/p1/github `,
        `PUT ${BASE}/projects/p1/github {"repo":"acme/repo","token":"ghp_secret"}`,
        `DELETE ${BASE}/projects/p1/github `,
    ]);
});

test('H13b token appears only in the PUT body, never in a URL', async () => {
    const fn = mockFetch(200, {});
    await client.getGithubStatus('p1');
    await client.connectGithub('p1', 'acme/repo', 'ghp_secret');
    await client.disconnectGithub('p1');
    for (const [url, init] of fn.mock.calls) {
        expect(url).not.toContain('ghp_secret');
        expect(Boolean(init.body?.includes('ghp_secret'))).toBe(init.method === 'PUT');
    }
});

test('H13b project id is encoded and invalid ids are rejected', async () => {
    const fn = mockFetch(200, {});
    await client.getGithubStatus('a/b');
    expect(fn.mock.calls[0][0]).toBe(`${BASE}/projects/a%2Fb/github`);
    await expect(client.disconnectGithub('..')).rejects.toMatchObject({name: 'ApiError', status: 400});
});

test('H13b 204 resolves to undefined', async () => {
    mockFetch(204);
    await expect(client.disconnectGithub('p1')).resolves.toBeUndefined();
});

test('H13b non-2xx throws ApiError with status and message', async () => {
    mockFetch(400, {error: 'bad token'}, 'Bad Request');
    await expect(client.connectGithub('p1', 'acme/repo', 'x')).rejects.toMatchObject({name: 'ApiError', status: 400, message: 'bad token'});
});

test('H13b getGithubStatus resolves the status body', async () => {
    const status = {connected: true, repo: 'acme/repo', can_manage: true, last_error: ''};
    mockFetch(200, status);
    await expect(client.getGithubStatus('p1')).resolves.toEqual(status);
});
