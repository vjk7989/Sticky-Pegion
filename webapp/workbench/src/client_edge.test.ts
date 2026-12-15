// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

type FakeRes = {ok: boolean; status: number; statusText: string; json: () => Promise<unknown>};

function setFetch(fn: jest.Mock) {
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

// jsonImpl decides what res.json() does, so we can model empty and HTML bodies.
function respond(status: number, jsonImpl: () => Promise<unknown>, statusText = '') {
    const res: FakeRes = {ok: status >= 200 && status < 300, status, statusText, json: jsonImpl};
    return setFetch(jest.fn().mockResolvedValue(res));
}

const okJson = (body: unknown) => respond(200, async () => body);
const htmlBody = async () => JSON.parse('<html><body>502 Bad Gateway</body></html>');
const emptyBody = async () => JSON.parse('');

const COOKIES = ['MMCSRF', 'MMAUTHTOKEN', 'MMUSERID', 'XMMCSRF', 'MMCSRF2', 'other'];

function clearCookies() {
    for (const name of COOKIES) {
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
    }
}

const setBasename = (b: string | undefined) => {
    if (b === undefined) {
        delete (window as unknown as {basename?: string}).basename;
    } else {
        (window as unknown as {basename?: string}).basename = b;
    }
};

beforeEach(() => {
    setBasename(undefined);
    clearCookies();
});

afterAll(() => {
    setBasename(undefined);
    clearCookies();
});

describe('base URL', () => {
    test('no basename and empty basename both give a root-relative URL', async () => {
        const f = okJson([]);
        await client.listProjects('t');
        setBasename('');
        await client.listProjects('t');
        expect(f.mock.calls[0][0]).toBe(`${BASE}/teams/t/projects`);
        expect(f.mock.calls[1][0]).toBe(`${BASE}/teams/t/projects`);
    });

    test('subpath basename /chat is prefixed without a double slash', async () => {
        setBasename('/chat');
        const f = okJson([]);
        await client.listProjects('t');
        expect(f.mock.calls[0][0]).toBe(`/chat${BASE}/teams/t/projects`);
        expect(f.mock.calls[0][0]).not.toMatch(/\/\/plugins/);
    });

    test('basename with a trailing slash does not produce a double slash', async () => {
        setBasename('/chat/');
        const f = okJson([]);
        await client.listProjects('t');
        expect(f.mock.calls[0][0]).not.toMatch(/\/\//);
        expect(f.mock.calls[0][0]).toBe(`/chat${BASE}/teams/t/projects`);
    });

    test('basename is read per request, not cached at import', async () => {
        const f = okJson({});
        await client.getIssue('i');
        setBasename('/a');
        await client.getIssue('i');
        expect(f.mock.calls[0][0]).toBe(`${BASE}/issues/i`);
        expect(f.mock.calls[1][0]).toBe(`/a${BASE}/issues/i`);
    });
});

describe('headers and CSRF', () => {
    test('every method sends credentials include and X-Requested-With', async () => {
        const f = respond(200, async () => ({}));
        await client.listProjects('t');
        await client.createProject('t', {identifier: 'AB', name: 'n'});
        await client.patchIssue('i', {title: 'x'});
        await client.deleteIssue('i');
        for (const [, init] of f.mock.calls) {
            expect(init.credentials).toBe('include');
            expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
        }
    });

    test('missing MMCSRF cookie: non-GET request is still sent, without X-CSRF-Token', async () => {
        // Finding: the server rejects non-GET without the token; the client does not fail fast.
        document.cookie = 'MMAUTHTOKEN=abc';
        const f = okJson({});
        await client.createProject('t', {identifier: 'AB', name: 'n'});
        await client.patchIssue('i', {title: 'x'});
        await client.deleteIssue('i');
        expect(f).toHaveBeenCalledTimes(3);
        for (const [, init] of f.mock.calls) {
            expect('X-CSRF-Token' in init.headers).toBe(false);
        }
    });

    test('empty MMCSRF value omits the header', async () => {
        document.cookie = 'MMCSRF=';
        const f = okJson({});
        await client.createIssue('p', {title: 't', status_id: 's'});
        expect('X-CSRF-Token' in f.mock.calls[0][1].headers).toBe(false);
    });

    test('token is picked out from among other cookies, and = inside values is kept', async () => {
        document.cookie = 'MMAUTHTOKEN=a=b=c';
        document.cookie = 'XMMCSRF=wrong1';
        document.cookie = 'MMCSRF2=wrong2';
        document.cookie = 'MMCSRF=tok=en==';
        document.cookie = 'other=x';
        const f = okJson({});
        await client.patchIssue('i', {title: 'x'});
        expect(f.mock.calls[0][1].headers['X-CSRF-Token']).toBe('tok=en==');
    });

    test('CSRF header is sent on POST, PATCH and DELETE but never on GET', async () => {
        document.cookie = 'MMCSRF=tok';
        const f = respond(200, async () => ({}));
        await client.getProject('p');
        await client.listIssues('p');
        await client.getIssue('i');
        await client.getIssueByKey('t', 'AB-1');
        await client.listProjects('t');
        await client.createProject('t', {identifier: 'AB', name: 'n'});
        await client.createIssue('p', {title: 't', status_id: 's'});
        await client.patchIssue('i', {});
        await client.deleteIssue('i');
        const got = f.mock.calls.map(([, init]) => [init.method, init.headers['X-CSRF-Token']]);
        expect(got).toEqual([
            ['GET', undefined],
            ['GET', undefined],
            ['GET', undefined],
            ['GET', undefined],
            ['GET', undefined],
            ['POST', 'tok'],
            ['POST', 'tok'],
            ['PATCH', 'tok'],
            ['DELETE', 'tok'],
        ]);
    });

    test('DELETE and GET have no body and no Content-Type', async () => {
        const f = respond(204, async () => undefined);
        await client.deleteIssue('i');
        await client.getIssue('i');
        for (const [, init] of f.mock.calls) {
            expect(init.body).toBeUndefined();
            expect(init.headers['Content-Type']).toBeUndefined();
        }
    });

    test('empty patch object is still sent as a JSON body', async () => {
        const f = okJson({});
        await client.patchIssue('i', {});
        expect(f.mock.calls[0][1].body).toBe('{}');
        expect(f.mock.calls[0][1].headers['Content-Type']).toBe('application/json');
    });
});

describe('path encoding', () => {
    test.each(['', '.', '..'])('id %j rejects with ApiError 400 before any request', async (raw) => {
        const f = respond(200, async () => ({}));
        await expect(client.getIssue(raw)).rejects.toMatchObject({name: 'ApiError', status: 400, message: 'invalid id'});
        await expect(client.getProject(raw)).rejects.toMatchObject({status: 400});
        await expect(client.createProject(raw, {identifier: 'AB', name: 'n'})).rejects.toMatchObject({status: 400});
        await expect(client.getIssueByKey('t', raw)).rejects.toMatchObject({status: 400});
        expect(f).not.toHaveBeenCalled();
    });

    test.each([
        ['a/b', 'a%2Fb'],
        ['a#b', 'a%23b'],
        ['a?b', 'a%3Fb'],
        ['a b', 'a%20b'],
        ['a%2Fb', 'a%252Fb'],
        ['é', '%C3%A9'],
    ])('issue id %p is encoded as %p in every id route', async (raw, encoded) => {
        const f = respond(200, async () => ({}));
        await client.getIssue(raw);
        await client.patchIssue(raw, {});
        await client.deleteIssue(raw);
        await client.getProject(raw);
        await client.listIssues(raw);
        await client.createIssue(raw, {title: 't', status_id: 's'});
        await client.listProjects(raw);
        await client.createProject(raw, {identifier: 'AB', name: 'n'});
        const urls = f.mock.calls.map(([u]) => u);
        expect(urls).toEqual([
            `${BASE}/issues/${encoded}`,
            `${BASE}/issues/${encoded}`,
            `${BASE}/issues/${encoded}`,
            `${BASE}/projects/${encoded}`,
            `${BASE}/projects/${encoded}/issues`,
            `${BASE}/projects/${encoded}/issues`,
            `${BASE}/teams/${encoded}/projects`,
            `${BASE}/teams/${encoded}/projects`,
        ]);
    });

    test('getIssueByKey encodes both team id and key', async () => {
        const f = okJson({});
        await client.getIssueByKey('t/1', 'AB-1#x?y');
        expect(f.mock.calls[0][0]).toBe(`${BASE}/teams/t%2F1/issues/key/AB-1%23x%3Fy`);
    });
});

describe('listIssues query', () => {
    const qs = (url: string) => new URL(url, 'http://x').searchParams;

    test('parent_id empty string is sent as parent_id= (top-level filter)', async () => {
        const f = okJson([]);
        await client.listIssues('p', {parent_id: ''});
        const url = f.mock.calls[0][0] as string;
        expect(url).toBe(`${BASE}/projects/p/issues?parent_id=`);
        expect(qs(url).has('parent_id')).toBe(true);
        expect(qs(url).get('parent_id')).toBe('');
    });

    test('parent_id undefined (explicit key) is omitted', async () => {
        const f = okJson([]);
        await client.listIssues('p', {parent_id: undefined, status_id: undefined});
        expect(f.mock.calls[0][0]).toBe(`${BASE}/projects/p/issues`);
    });

    test('empty filter object gives no query string', async () => {
        const f = okJson([]);
        await client.listIssues('p', {});
        expect(f.mock.calls[0][0]).toBe(`${BASE}/projects/p/issues`);
    });

    test('parent_id null (type-forbidden) is sent as the literal "null"', async () => {
        // Finding: only undefined is filtered out; a null from untyped JS filters on parent "null".
        const f = okJson([]);
        await client.listIssues('p', {parent_id: null} as unknown as {parent_id: string});
        expect(qs(f.mock.calls[0][0]).get('parent_id')).toBe('null');
    });

    test('all filters are sent and values encoded', async () => {
        const f = okJson([]);
        await client.listIssues('p', {status_id: 'a&b=c', assignee_id: '', parent_id: 'x#y', page: 2, per_page: 200});
        const url = f.mock.calls[0][0] as string;
        expect(url).not.toContain('#');
        const q = qs(url);
        expect(q.get('status_id')).toBe('a&b=c');
        expect(q.has('assignee_id')).toBe(true);
        expect(q.get('assignee_id')).toBe('');
        expect(q.get('parent_id')).toBe('x#y');
        expect(q.get('page')).toBe('2');
        expect(q.get('per_page')).toBe('200');
        expect([...q.keys()]).toHaveLength(5);
    });

    test('page 0 and per_page 0 are sent, not dropped as falsy', async () => {
        const f = okJson([]);
        await client.listIssues('p', {page: 0, per_page: 0});
        expect(f.mock.calls[0][0]).toBe(`${BASE}/projects/p/issues?page=0&per_page=0`);
    });

    test('the caller filter object is not mutated', async () => {
        okJson([]);
        const filter = {parent_id: '', page: 1};
        await client.listIssues('p', filter);
        expect(filter).toEqual({parent_id: '', page: 1});
    });
});

describe('responses and errors', () => {
    test('204 resolves undefined without reading the body', async () => {
        const json = jest.fn(async () => {
            throw new Error('must not read');
        });
        respond(204, json);
        await expect(client.deleteIssue('i')).resolves.toBeUndefined();
        expect(json).not.toHaveBeenCalled();
    });

    test('ApiError is an Error with name, message and status', async () => {
        respond(404, async () => ({error: 'issue not found'}), 'Not Found');
        const err = await client.getIssue('i').catch((e) => e);
        expect(err).toBeInstanceOf(Error);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err.name).toBe('ApiError');
        expect(err.message).toBe('issue not found');
        expect(err.status).toBe(404);
    });

    test('an empty server message falls back to the status text', async () => {
        respond(400, async () => ({error: ''}), 'Bad Request');
        const err = await client.patchIssue('i', {}).catch((e) => e);
        expect(err.message).toBe('Bad Request');
        expect(err.status).toBe(400);
    });

    test('HTML error page (proxy) falls back to status text', async () => {
        respond(502, htmlBody, 'Bad Gateway');
        const err = await client.listProjects('t').catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err.message).toBe('Bad Gateway');
        expect(err.status).toBe(502);
    });

    test('empty error body falls back to status text', async () => {
        respond(500, emptyBody, 'Internal Server Error');
        const err = await client.getIssue('i').catch((e) => e);
        expect(err.message).toBe('Internal Server Error');
        expect(err.status).toBe(500);
    });

    test('empty status text (HTTP/2) and non-JSON body give a generic message with the status', async () => {
        respond(503, htmlBody, '');
        const err = await client.getIssue('i').catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err.message).toBe('request failed (503)');
        expect(err.status).toBe(503);
    });

    test.each([
        ['null body', null],
        ['error is a number', {error: 42}],
        ['error is an object', {error: {msg: 'x'}}],
        ['Mattermost-style message field', {message: 'nope', status_code: 403}],
        ['array body', ['x']],
    ])('JSON body without a string error (%s) falls back to status text', async (_label, body) => {
        respond(403, async () => body, 'Forbidden');
        const err = await client.getIssue('i').catch((e) => e);
        expect(err.message).toBe('Forbidden');
        expect(err.status).toBe(403);
    });

    test('a 3xx that fetch did not follow is treated as an error', async () => {
        respond(304, emptyBody, 'Not Modified');
        const err = await client.getIssue('i').catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err.status).toBe(304);
    });

    test('network failure: the original fetch rejection propagates unwrapped', async () => {
        const netErr = new TypeError('Failed to fetch');
        setFetch(jest.fn().mockRejectedValue(netErr));
        const err = await client.createProject('t', {identifier: 'AB', name: 'n'}).catch((e) => e);
        expect(err).toBe(netErr);
        expect(err).not.toBeInstanceOf(client.ApiError);
    });

    test('2xx with a non-JSON body rejects with ApiError "invalid response"', async () => {
        respond(200, htmlBody, 'OK');
        const err = await client.getIssue('i').catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err.message).toBe('invalid response');
        expect(err.status).toBe(200);
    });

    test('201 Created resolves the JSON body', async () => {
        respond(201, async () => ({id: 'new'}));
        await expect(client.createIssue('p', {title: 't', status_id: 's'})).resolves.toEqual({id: 'new'});
    });
});
