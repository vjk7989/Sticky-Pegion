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

const summarize = (fn: jest.Mock) => fn.mock.calls.map(([url, init]) => `${init.method} ${url} ${init.body ?? ''}`);

test('H15 time calls use the contract method, URL and body', async () => {
    const fn = mockFetch(200, {});
    await client.getIssueTime('i1');
    await client.setIssueEstimate('i1', 90);
    await client.addTimeReport('i1', {work_date: '2026-12-21', minutes: 30, note: 'n'});
    await client.patchTimeReport('r1', {minutes: 45});
    await client.deleteTimeReport('r1');
    await client.getProjectTime('p1', '2026-12-01', '2026-12-31');
    expect(summarize(fn)).toEqual([
        `GET ${BASE}/issues/i1/time `,
        `PUT ${BASE}/issues/i1/estimate {"minutes":90}`,
        `POST ${BASE}/issues/i1/time {"work_date":"2026-12-21","minutes":30,"note":"n"}`,
        `PATCH ${BASE}/time/r1 {"minutes":45}`,
        `DELETE ${BASE}/time/r1 `,
        `GET ${BASE}/projects/p1/time?from=2026-12-01&to=2026-12-31 `,
    ]);
});

test('addTimeReport sends user_id only when given', async () => {
    const fn = mockFetch(201, {});
    await client.addTimeReport('i1', {work_date: '2026-12-21', minutes: 5, note: ''});
    await client.addTimeReport('i1', {user_id: 'u2', work_date: '2026-12-21', minutes: 5, note: ''});
    const bodies = fn.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect('user_id' in bodies[0]).toBe(false);
    expect(bodies[1].user_id).toBe('u2');
});

test('time ids and query values are encoded', async () => {
    const fn = mockFetch(200, {});
    await client.getIssueTime('a/b');
    await client.deleteTimeReport('x y');
    await client.getProjectTime('p/1', '2026-01-01&x=1', '2026-01-31');
    expect(summarize(fn)).toEqual([
        `GET ${BASE}/issues/a%2Fb/time `,
        `DELETE ${BASE}/time/x%20y `,
        `GET ${BASE}/projects/p%2F1/time?from=2026-01-01%26x%3D1&to=2026-01-31 `,
    ]);
});

test('mutating time calls carry the CSRF token', async () => {
    const fn = mockFetch(204);
    await client.deleteTimeReport('r1');
    expect(fn.mock.calls[0][1].headers['X-CSRF-Token']).toBe('tok123');
});
