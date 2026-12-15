// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';
const WEIRD = 'a&b#c%d e/é';
const WEIRD_ENC = 'a%26b%23c%25d%20e%2F%C3%A9';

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

type Call = {name: string; run: () => Promise<unknown>; method: string; path: string; body?: unknown};

const calls: Call[] = [
    {name: 'listLabels', run: () => client.listLabels(WEIRD), method: 'GET', path: `/teams/${WEIRD_ENC}/labels`},
    {name: 'createLabel', run: () => client.createLabel(WEIRD, {name: 'n', color: '#fff'}), method: 'POST', path: `/teams/${WEIRD_ENC}/labels`, body: {name: 'n', color: '#fff'}},
    {name: 'patchLabel', run: () => client.patchLabel(WEIRD, {color: 'red'}), method: 'PATCH', path: `/labels/${WEIRD_ENC}`, body: {color: 'red'}},
    {name: 'deleteLabel', run: () => client.deleteLabel(WEIRD), method: 'DELETE', path: `/labels/${WEIRD_ENC}`},
    {name: 'createMilestone', run: () => client.createMilestone(WEIRD, {name: 'm', target_at: 5}), method: 'POST', path: `/projects/${WEIRD_ENC}/milestones`, body: {name: 'm', target_at: 5}},
    {name: 'patchMilestone', run: () => client.patchMilestone(WEIRD, {name: 'm2'}), method: 'PATCH', path: `/milestones/${WEIRD_ENC}`, body: {name: 'm2'}},
    {name: 'deleteMilestone', run: () => client.deleteMilestone(WEIRD), method: 'DELETE', path: `/milestones/${WEIRD_ENC}`},
    {name: 'createComponent', run: () => client.createComponent(WEIRD, {name: 'c'}), method: 'POST', path: `/projects/${WEIRD_ENC}/components`, body: {name: 'c'}},
    {name: 'patchComponent', run: () => client.patchComponent(WEIRD, {name: 'c2'}), method: 'PATCH', path: `/components/${WEIRD_ENC}`, body: {name: 'c2'}},
    {name: 'deleteComponent', run: () => client.deleteComponent(WEIRD), method: 'DELETE', path: `/components/${WEIRD_ENC}`},
    {name: 'searchIssues', run: () => client.searchIssues(WEIRD, 'x'), method: 'GET', path: `/teams/${WEIRD_ENC}/issues/search?q=x`},
];

describe.each(calls)('$name', (c) => {
    test('sends method, path, body, content type and CSRF correctly', async () => {
        const f = mockFetch(c.method === 'DELETE' ? 204 : 200, c.method === 'DELETE' ? undefined : {});
        await c.run();
        const [url, init] = f.mock.calls[0];
        expect(url).toBe(BASE + c.path);
        expect(init.method).toBe(c.method);
        expect(init.credentials).toBe('include');
        if (c.body === undefined) {
            expect(init.body).toBeUndefined();
            expect(init.headers['Content-Type']).toBeUndefined();
        } else {
            expect(JSON.parse(init.body)).toEqual(c.body);
            expect(init.headers['Content-Type']).toBe('application/json');
        }
        if (c.method === 'GET') {
            expect(init.headers['X-CSRF-Token']).toBeUndefined();
        } else {
            expect(init.headers['X-CSRF-Token']).toBe('tok123');
        }
    });

    test('applies the basename prefix', async () => {
        (window as unknown as {basename?: string}).basename = '/chat/';
        const f = mockFetch(c.method === 'DELETE' ? 204 : 200, c.method === 'DELETE' ? undefined : {});
        await c.run();
        expect(f.mock.calls[0][0]).toBe('/chat' + BASE + c.path);
    });

    test('maps an error response to ApiError with status and message', async () => {
        mockFetch(403, {error: 'nope'});
        await expect(c.run()).rejects.toMatchObject({name: 'ApiError', status: 403, message: 'nope'});
        mockFetch(500, undefined, 'Server Error');
        const err = await c.run().catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 500, message: 'Server Error'});
    });
});

test('delete calls resolve undefined on 204', async () => {
    mockFetch(204);
    await expect(client.deleteLabel('l')).resolves.toBeUndefined();
    await expect(client.deleteMilestone('m')).resolves.toBeUndefined();
    await expect(client.deleteComponent('c')).resolves.toBeUndefined();
});

test('searchIssues encodes q and sends page and per_page only when given', async () => {
    const f = mockFetch(200, []);
    await client.searchIssues('t', WEIRD, 2, 30);
    expect(f.mock.calls[0][0]).toBe(`${BASE}/teams/t/issues/search?q=${WEIRD_ENC}&page=2&per_page=30`);
    await client.searchIssues('t', 'a b', 0);
    expect(f.mock.calls[1][0]).toBe(`${BASE}/teams/t/issues/search?q=a%20b&page=0`);
    await client.searchIssues('t', 'x', undefined, 10);
    expect(f.mock.calls[2][0]).toBe(`${BASE}/teams/t/issues/search?q=x&per_page=10`);
});

test('returned data is passed through', async () => {
    const labels = [{id: 'l1', team_id: 't', name: 'bug', color: '#f00', created_by: 'u', create_at: 1, update_at: 1}];
    mockFetch(200, labels);
    await expect(client.listLabels('t')).resolves.toEqual(labels);
});
