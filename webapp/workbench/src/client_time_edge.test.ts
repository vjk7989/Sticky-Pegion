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

const urls = (fn: jest.Mock) => fn.mock.calls.map(([url]) => url);

describe('dot and empty ids are rejected before any request', () => {
    const calls: Array<[string, (id: string) => Promise<unknown>]> = [
        ['getIssueTime', (id) => client.getIssueTime(id)],
        ['setIssueEstimate', (id) => client.setIssueEstimate(id, 5)],
        ['addTimeReport', (id) => client.addTimeReport(id, {work_date: '2026-12-21', minutes: 5, note: ''})],
        ['patchTimeReport', (id) => client.patchTimeReport(id, {minutes: 5})],
        ['deleteTimeReport', (id) => client.deleteTimeReport(id)],
        ['getProjectTime', (id) => client.getProjectTime(id, '2026-12-01', '2026-12-31')],
    ];
    test.each(calls.flatMap(([name, call]) => ['', '.', '..'].map((id) => [name, id, call] as const)))('%s(%j)', async (_name, id, call) => {
        const fn = mockFetch(200, {});
        await expect(call(id)).rejects.toMatchObject({status: 400});
        expect(fn).not.toHaveBeenCalled();
    });
});

test('ids with reserved and non-ASCII characters stay one path segment', async () => {
    const fn = mockFetch(200, {});
    await client.getIssueTime('a?b#c');
    await client.setIssueEstimate('100%', 1);
    await client.patchTimeReport('../x', {note: ''});
    await client.deleteTimeReport('日本');
    await client.addTimeReport('a+b&c=d', {work_date: '2026-12-21', minutes: 1, note: ''});
    expect(urls(fn)).toEqual([
        `${BASE}/issues/a%3Fb%23c/time`,
        `${BASE}/issues/100%25/estimate`,
        `${BASE}/time/..%2Fx`,
        `${BASE}/time/%E6%97%A5%E6%9C%AC`,
        `${BASE}/issues/a%2Bb%26c%3Dd/time`,
    ]);
});

test('getProjectTime sends empty dates as empty values (server decides)', async () => {
    const fn = mockFetch(200, {reports: [], truncated: false});
    await client.getProjectTime('p1', '', '');
    expect(urls(fn)).toEqual([`${BASE}/projects/p1/time?from=&to=`]);
});

test('zero and empty values survive serialization', async () => {
    const fn = mockFetch(200, {});
    await client.setIssueEstimate('i1', 0);
    await client.patchTimeReport('r1', {note: ''});
    await client.patchTimeReport('r1', {});
    const bodies = fn.mock.calls.map(([, init]) => init.body);
    expect(bodies).toEqual(['{"minutes":0}', '{"note":""}', '{}']);
});

test('GET time calls send no body, no Content-Type and no CSRF token', async () => {
    const fn = mockFetch(200, {});
    await client.getIssueTime('i1');
    await client.getProjectTime('p1', '2026-12-01', '2026-12-31');
    for (const [, init] of fn.mock.calls) {
        expect(init.method).toBe('GET');
        expect(init.body).toBeUndefined();
        expect(init.headers['Content-Type']).toBeUndefined();
        expect(init.headers['X-CSRF-Token']).toBeUndefined();
    }
});

test('write time calls send JSON with the CSRF token', async () => {
    const fn = mockFetch(200, {});
    await client.setIssueEstimate('i1', 1);
    await client.addTimeReport('i1', {work_date: '2026-12-21', minutes: 1, note: ''});
    await client.patchTimeReport('r1', {minutes: 1});
    for (const [, init] of fn.mock.calls) {
        expect(init.headers['Content-Type']).toBe('application/json');
        expect(init.headers['X-CSRF-Token']).toBe('tok123');
    }
});

test('deleteTimeReport resolves undefined on 204', async () => {
    mockFetch(204);
    await expect(client.deleteTimeReport('r1')).resolves.toBeUndefined();
});

test('server error text and status reach the caller', async () => {
    mockFetch(403, {error: 'only the owner or a team admin'});
    await expect(client.patchTimeReport('r1', {minutes: 5})).rejects.toMatchObject({status: 403, message: 'only the owner or a team admin'});
    mockFetch(400, {error: '   '}, 'Bad Request');
    await expect(client.getProjectTime('p1', 'x', 'y')).rejects.toMatchObject({status: 400, message: 'Bad Request'});
    mockFetch(404, undefined);
    await expect(client.getIssueTime('i1')).rejects.toMatchObject({status: 404, message: 'request failed (404)'});
});

test('a 200 with a non-JSON body is an invalid response', async () => {
    mockFetch(200, undefined);
    await expect(client.getIssueTime('i1')).rejects.toMatchObject({message: 'invalid response'});
});

test('getProjectTime returns the server payload as is', async () => {
    const payload = {reports: [{id: 'r', issue_number: 3, issue_title: 't', issue_estimate_minutes: 0}], truncated: true};
    mockFetch(200, payload);
    await expect(client.getProjectTime('p1', '2026-12-01', '2026-12-31')).resolves.toEqual(payload);
});
