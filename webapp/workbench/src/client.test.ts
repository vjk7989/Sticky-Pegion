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
    document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

describe('client requests', () => {
    test('GET builds the URL and sends auth headers without CSRF', async () => {
        document.cookie = 'MMCSRF=tok123';
        const f = mockFetch(200, []);
        await client.listProjects('team1');
        const [url, init] = f.mock.calls[0];
        expect(url).toBe(`${BASE}/teams/team1/projects`);
        expect(init.method).toBe('GET');
        expect(init.credentials).toBe('include');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
        expect(init.headers['X-CSRF-Token']).toBeUndefined();
        expect(init.body).toBeUndefined();
    });

    test('uses window.basename as a prefix', async () => {
        (window as unknown as {basename?: string}).basename = '/chat';
        const f = mockFetch(200, {});
        await client.getProject('p1');
        expect(f.mock.calls[0][0]).toBe(`/chat${BASE}/projects/p1`);
    });

    test('POST sends JSON body and the CSRF token from the cookie', async () => {
        document.cookie = 'MMCSRF=tok123';
        const f = mockFetch(201, {id: 'x'});
        await client.createProject('team1', {identifier: 'AB', name: 'N'});
        const [url, init] = f.mock.calls[0];
        expect(url).toBe(`${BASE}/teams/team1/projects`);
        expect(init.method).toBe('POST');
        expect(init.headers['X-CSRF-Token']).toBe('tok123');
        expect(init.headers['Content-Type']).toBe('application/json');
        expect(JSON.parse(init.body)).toEqual({identifier: 'AB', name: 'N'});
    });

    test('listIssues encodes only the given filters', async () => {
        const f = mockFetch(200, []);
        await client.listIssues('p1', {status_id: 's 1', page: 0, per_page: 50});
        expect(f.mock.calls[0][0]).toBe(`${BASE}/projects/p1/issues?status_id=s%201&page=0&per_page=50`);
        await client.listIssues('p1');
        expect(f.mock.calls[1][0]).toBe(`${BASE}/projects/p1/issues`);
        await client.listIssues('p1', {parent_id: ''});
        expect(f.mock.calls[2][0]).toBe(`${BASE}/projects/p1/issues?parent_id=`);
    });

    test('issue routes use the right methods and paths', async () => {
        const f = mockFetch(200, {});
        await client.createIssue('p1', {title: 't', status_id: 's'});
        await client.getIssue('i1');
        await client.patchIssue('i1', {title: 'n', priority: 2});
        await client.getIssueByKey('team1', 'AB-12');
        const calls = f.mock.calls.map(([u, i]) => `${i.method} ${u}`);
        expect(calls).toEqual([
            `POST ${BASE}/projects/p1/issues`,
            `GET ${BASE}/issues/i1`,
            `PATCH ${BASE}/issues/i1`,
            `GET ${BASE}/teams/team1/issues/key/AB-12`,
        ]);
        expect(JSON.parse(f.mock.calls[2][1].body)).toEqual({title: 'n', priority: 2});
    });

    test('path segments are URL-encoded', async () => {
        const f = mockFetch(200, {});
        await client.getIssue('a/b?c');
        expect(f.mock.calls[0][0]).toBe(`${BASE}/issues/a%2Fb%3Fc`);
    });

    test('DELETE resolves undefined on 204', async () => {
        const f = mockFetch(204);
        await expect(client.deleteIssue('i1')).resolves.toBeUndefined();
        expect(f.mock.calls[0][1].method).toBe('DELETE');
    });
});

describe('client errors', () => {
    test('throws ApiError with the server error message and status', async () => {
        mockFetch(409, {error: 'conflict: identifier "AB" already used'});
        const err = await client.createProject('t', {identifier: 'AB', name: 'N'}).catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err.message).toBe('conflict: identifier "AB" already used');
        expect(err.status).toBe(409);
    });

    test('falls back to the status text when the body is not JSON', async () => {
        mockFetch(502, undefined, 'Bad Gateway');
        const err = await client.getIssue('i').catch((e) => e);
        expect(err.message).toBe('Bad Gateway');
        expect(err.status).toBe(502);
    });

    test('propagates network failures', async () => {
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(new Error('offline'));
        await expect(client.getIssue('i')).rejects.toThrow('offline');
    });
});
