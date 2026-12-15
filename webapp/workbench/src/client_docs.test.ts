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

const content = {type: 'doc', content: [{type: 'paragraph'}]};

type Call = {name: string; run: () => Promise<unknown>; method: string; path: string; body?: unknown; status?: number};

const calls: Call[] = [
    {name: 'listTeamDocs', run: () => client.listTeamDocs(WEIRD), method: 'GET', path: `/teams/${WEIRD_ENC}/docs`},
    {name: 'createTeamspace', run: () => client.createTeamspace(WEIRD, {name: 'n', description: 'd'}), method: 'POST', path: `/teams/${WEIRD_ENC}/teamspaces`, body: {name: 'n', description: 'd'}},
    {name: 'patchTeamspace', run: () => client.patchTeamspace(WEIRD, {name: 'n2'}), method: 'PATCH', path: `/teamspaces/${WEIRD_ENC}`, body: {name: 'n2'}},
    {name: 'deleteTeamspace', run: () => client.deleteTeamspace(WEIRD), method: 'DELETE', path: `/teamspaces/${WEIRD_ENC}`, status: 204},
    {name: 'createDoc', run: () => client.createDoc(WEIRD, {title: 't', parent_id: 'p', content, is_template: true}), method: 'POST', path: `/teamspaces/${WEIRD_ENC}/docs`, body: {title: 't', parent_id: 'p', content, is_template: true}},
    {name: 'getDoc', run: () => client.getDoc(WEIRD), method: 'GET', path: `/docs/${WEIRD_ENC}`},
    {name: 'patchDoc', run: () => client.patchDoc(WEIRD, {base_version: 3, title: 'x', content, sort_order: 2}), method: 'PATCH', path: `/docs/${WEIRD_ENC}`, body: {base_version: 3, title: 'x', content, sort_order: 2}},
    {name: 'deleteDoc', run: () => client.deleteDoc(WEIRD), method: 'DELETE', path: `/docs/${WEIRD_ENC}`},
    {name: 'listDocVersions', run: () => client.listDocVersions(WEIRD), method: 'GET', path: `/docs/${WEIRD_ENC}/versions`},
    {name: 'getDocVersion', run: () => client.getDocVersion(WEIRD, WEIRD), method: 'GET', path: `/docs/${WEIRD_ENC}/versions/${WEIRD_ENC}`},
    {name: 'listDocComments', run: () => client.listDocComments(WEIRD), method: 'GET', path: `/docs/${WEIRD_ENC}/comments`},
    {name: 'createDocComment', run: () => client.createDocComment(WEIRD, 'hi @bob'), method: 'POST', path: `/docs/${WEIRD_ENC}/comments`, body: {message: 'hi @bob'}},
    {name: 'patchDocComment', run: () => client.patchDocComment(WEIRD, 'edited'), method: 'PATCH', path: `/doc_comments/${WEIRD_ENC}`, body: {message: 'edited'}},
    {name: 'deleteDocComment', run: () => client.deleteDocComment(WEIRD), method: 'DELETE', path: `/doc_comments/${WEIRD_ENC}`, status: 204},
    {name: 'starDoc', run: () => client.starDoc(WEIRD), method: 'POST', path: `/docs/${WEIRD_ENC}/star`, status: 204},
    {name: 'unstarDoc', run: () => client.unstarDoc(WEIRD), method: 'DELETE', path: `/docs/${WEIRD_ENC}/star`, status: 204},
    {name: 'getDocBacklinks', run: () => client.getDocBacklinks(WEIRD), method: 'GET', path: `/docs/${WEIRD_ENC}/backlinks`},
    {name: 'searchDocs', run: () => client.searchDocs(WEIRD, 'x'), method: 'GET', path: `/teams/${WEIRD_ENC}/docs/search?q=x`},
];

describe.each(calls)('$name', (c) => {
    const ok = c.status ?? 200;
    const body = ok === 204 ? undefined : {};

    test('sends method, path, body, content type and CSRF correctly', async () => {
        const f = mockFetch(ok, body);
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
        expect(init.headers['X-CSRF-Token']).toBe(c.method === 'GET' ? undefined : 'tok123');
    });

    test('applies the basename prefix', async () => {
        (window as unknown as {basename?: string}).basename = '/chat/';
        const f = mockFetch(ok, body);
        await c.run();
        expect(f.mock.calls[0][0]).toBe('/chat' + BASE + c.path);
    });

    test('maps an error response to ApiError with status and message', async () => {
        mockFetch(403, {error: 'nope'});
        await expect(c.run()).rejects.toMatchObject({name: 'ApiError', status: 403, message: 'nope'});
    });
});

describe('ids in paths', () => {
    test.each(['', '.', '..'])('id %j rejects with ApiError 400 and sends nothing', async (id) => {
        const f = mockFetch(200, {});
        const runs = [
            () => client.listTeamDocs(id),
            () => client.createTeamspace(id, {name: 'n'}),
            () => client.patchTeamspace(id, {}),
            () => client.deleteTeamspace(id),
            () => client.createDoc(id, {}),
            () => client.getDoc(id),
            () => client.patchDoc(id, {}),
            () => client.deleteDoc(id),
            () => client.listDocVersions(id),
            () => client.getDocVersion('d', id),
            () => client.getDocVersion(id, 'v'),
            () => client.listDocComments(id),
            () => client.createDocComment(id, 'm'),
            () => client.patchDocComment(id, 'm'),
            () => client.deleteDocComment(id),
            () => client.starDoc(id),
            () => client.unstarDoc(id),
            () => client.getDocBacklinks(id),
            () => client.searchDocs(id, 'q'),
        ];
        for (const run of runs) {
            // eslint-disable-next-line no-await-in-loop
            await expect(run()).rejects.toMatchObject({name: 'ApiError', status: 400, message: 'invalid id'});
        }
        expect(f).not.toHaveBeenCalled();
    });
});

describe('specifics', () => {
    test('patchDoc 409 rejects with an ApiError carrying the status and message', async () => {
        mockFetch(409, {error: 'version conflict'});
        const err = await client.patchDoc('d', {base_version: 1, title: 'x'}).catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 409, message: 'version conflict'});
    });

    test('searchDocs encodes q and sends page and per_page only when given', async () => {
        const f = mockFetch(200, []);
        await client.searchDocs('t', WEIRD, 2, 30);
        expect(f.mock.calls[0][0]).toBe(`${BASE}/teams/t/docs/search?q=${WEIRD_ENC}&page=2&per_page=30`);
        await client.searchDocs('t', 'a b', 0);
        expect(f.mock.calls[1][0]).toBe(`${BASE}/teams/t/docs/search?q=a%20b&page=0`);
        await client.searchDocs('t', 'x', undefined, 10);
        expect(f.mock.calls[2][0]).toBe(`${BASE}/teams/t/docs/search?q=x&per_page=10`);
    });

    test('deleteDoc returns the deleted ids', async () => {
        mockFetch(200, {deleted_ids: ['a', 'b']});
        await expect(client.deleteDoc('a')).resolves.toEqual({deleted_ids: ['a', 'b']});
    });

    test('204 responses resolve undefined', async () => {
        mockFetch(204);
        await expect(client.deleteTeamspace('t')).resolves.toBeUndefined();
        await expect(client.starDoc('d')).resolves.toBeUndefined();
        await expect(client.deleteDocComment('c')).resolves.toBeUndefined();
    });

    test('patchDoc passes the content object through unchanged', async () => {
        const f = mockFetch(200, {});
        await client.patchDoc('d', {content});
        expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({content});
    });
});
