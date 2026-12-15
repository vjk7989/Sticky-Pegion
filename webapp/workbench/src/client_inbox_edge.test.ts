// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import type {Backlink, InboxItem, InboxPage} from './types';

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

const emptyPage: InboxPage = {items: [], unread_count: 0};

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

describe('listInbox query string', () => {
    test('page=0 is sent (falsy but defined) while no args sends no query', async () => {
        const f = mockFetch(200, emptyPage);
        await client.listInbox(0);
        await client.listInbox();
        await client.listInbox(0, 0);
        expect(f.mock.calls[0][0]).toBe(`${BASE}/inbox?page=0`);
        expect(f.mock.calls[1][0]).toBe(`${BASE}/inbox`);
        expect(f.mock.calls[2][0]).toBe(`${BASE}/inbox?page=0&per_page=0`);
    });

    test('per_page alone is sent without page', async () => {
        const f = mockFetch(200, emptyPage);
        await client.listInbox(undefined, 200);
        expect(f.mock.calls[0][0]).toBe(`${BASE}/inbox?per_page=200`);
    });

    // Finding: the client does not validate paging; invalid numbers reach the server verbatim.
    test('negative, NaN and float page values are passed through unvalidated', async () => {
        const f = mockFetch(200, emptyPage);
        await client.listInbox(-1);
        await client.listInbox(NaN);
        await client.listInbox(1.5, 201);
        expect(f.mock.calls[0][0]).toBe(`${BASE}/inbox?page=-1`);
        expect(f.mock.calls[1][0]).toBe(`${BASE}/inbox?page=NaN`);
        expect(f.mock.calls[2][0]).toBe(`${BASE}/inbox?page=1.5&per_page=201`);
    });

    // Finding: null (from untyped callers) is not filtered like undefined.
    test('null page leaks as the literal string "null"', async () => {
        const f = mockFetch(200, emptyPage);
        await client.listInbox(null as unknown as number);
        expect(f.mock.calls[0][0]).toBe(`${BASE}/inbox?page=null`);
    });

    test('resolves the page shape with items and unread_count', async () => {
        const item: InboxItem = {
            id: 'n1',
            user_id: 'u',
            kind: 'issue',
            team_id: 't',
            channel_id: '',
            post_id: '',
            root_id: '',
            activity_id: 'a1',
            actor_id: 'u2',
            snippet: 's',
            create_at: 1,
            read_at: 0,
            issue_key: 'TSK-1',
            issue_title: 'T',
            changes: {status: ['a', 'b']},
        };
        mockFetch(200, {items: [item], unread_count: 1});
        await expect(client.listInbox()).resolves.toEqual({items: [item], unread_count: 1});
    });
});

describe('markInboxRead', () => {
    test('empty ids resolves without a request', async () => {
        const f = mockFetch(204);
        await expect(client.markInboxRead([])).resolves.toBeUndefined();
        expect(f).not.toHaveBeenCalled();
    });

    test('exactly 200 ids are sent in one request', async () => {
        const f = mockFetch(204);
        const ids = Array.from({length: 200}, (_, i) => `id${i}`);
        await client.markInboxRead(ids);
        expect(JSON.parse(f.mock.calls[0][1].body).ids).toHaveLength(200);
    });

    test('201 ids are not capped client-side; server 400 surfaces as ApiError with its message', async () => {
        const f = mockFetch(400, {error: 'too many ids (max 200)'});
        const ids = Array.from({length: 201}, (_, i) => `id${i}`);
        const err = await client.markInboxRead(ids).catch((e) => e);
        expect(JSON.parse(f.mock.calls[0][1].body).ids).toHaveLength(201);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 400, message: 'too many ids (max 200)'});
    });

    test('ids with quotes, backslashes, unicode and slashes round-trip through JSON', async () => {
        const f = mockFetch(204);
        const ids = ['a"b', 'c\\d', 'e/f?g#h', '\u00fc\u2028', '<script>'];
        await client.markInboxRead(ids);
        const body = f.mock.calls[0][1].body as string;
        expect(JSON.parse(body)).toEqual({ids});
        expect(f.mock.calls[0][0]).toBe(`${BASE}/inbox/read`);
    });

    test('400 with a blank error string falls back to statusText', async () => {
        mockFetch(400, {error: '   '}, 'Bad Request');
        await expect(client.markInboxRead(['x'])).rejects.toMatchObject({status: 400, message: 'Bad Request'});
    });

    test('error without body or statusText uses the generic status message', async () => {
        mockFetch(400);
        await expect(client.markInboxRead(['x'])).rejects.toMatchObject({status: 400, message: 'request failed (400)'});
    });
});

describe('markAllInboxRead', () => {
    test('sends no body and no Content-Type, only CSRF and X-Requested-With', async () => {
        const f = mockFetch(204);
        await client.markAllInboxRead();
        const init = f.mock.calls[0][1];
        expect(init.body).toBeUndefined();
        expect(init.headers).toEqual({'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-Token': 'tok123'});
    });
});

describe('read endpoints with a non-204 success', () => {
    // Documented risk: if the server answers 200 with an empty body instead of 204, the call rejects.
    test('200 with empty body rejects as "invalid response" for both read endpoints', async () => {
        mockFetch(200);
        await expect(client.markInboxRead(['a'])).rejects.toMatchObject({name: 'ApiError', status: 200, message: 'invalid response'});
        mockFetch(200);
        await expect(client.markAllInboxRead()).rejects.toMatchObject({name: 'ApiError', status: 200, message: 'invalid response'});
    });

    test('200 with a JSON body resolves for both read endpoints', async () => {
        mockFetch(200, {status: 'OK'});
        await expect(client.markInboxRead(['a'])).resolves.toEqual({status: 'OK'});
        mockFetch(200, {status: 'OK'});
        await expect(client.markAllInboxRead()).resolves.toEqual({status: 'OK'});
    });
});

describe('getBacklinks', () => {
    test.each(['', '.', '..'])('id %j rejects with ApiError 400 before any request', async (id) => {
        const f = mockFetch(200, []);
        await expect(client.getBacklinks(id)).rejects.toMatchObject({name: 'ApiError', status: 400, message: 'invalid id'});
        expect(f).not.toHaveBeenCalled();
    });

    test.each([
        ['a/b', 'a%2Fb'],
        ['a?b=1', 'a%3Fb%3D1'],
        ['a#b', 'a%23b'],
    ])('encodes issue id %j as %s', async (id, encoded) => {
        const f = mockFetch(200, []);
        await expect(client.getBacklinks(id)).resolves.toEqual([]);
        expect(f.mock.calls[0][0]).toBe(`${BASE}/issues/${encoded}/backlinks`);
    });

    test('returns a mixed post/issue list unchanged', async () => {
        const links: Backlink[] = [
            {kind: 'post', post_id: 'p', channel_id: 'c', team_id: 't', snippet: 'see TSK-1', create_at: 2},
            {kind: 'issue', issue_id: 'i', key: 'TSK-2', title: 'x', create_at: 1},
        ];
        mockFetch(200, links);
        await expect(client.getBacklinks('i1')).resolves.toEqual(links);
    });
});

describe('basename subpath', () => {
    test('all four calls are prefixed with the basename, trailing slashes trimmed', async () => {
        (window as unknown as {basename?: string}).basename = '/mm/';
        const f = mockFetch(204);
        await client.markInboxRead(['a']);
        await client.markAllInboxRead();
        mockFetch(200, emptyPage);
        const g = global.fetch as jest.Mock;
        await client.listInbox(1);
        await client.getBacklinks('i');
        expect(f.mock.calls[0][0]).toBe(`/mm${BASE}/inbox/read`);
        expect(f.mock.calls[1][0]).toBe(`/mm${BASE}/inbox/read_all`);
        expect(g.mock.calls[0][0]).toBe(`/mm${BASE}/inbox?page=1`);
        expect(g.mock.calls[1][0]).toBe(`/mm${BASE}/issues/i/backlinks`);
    });
});

describe('CSRF header', () => {
    test('present on both POSTs, absent on both GETs', async () => {
        const f = mockFetch(204);
        await client.markInboxRead(['a']);
        await client.markAllInboxRead();
        expect(f.mock.calls[0][1].headers['X-CSRF-Token']).toBe('tok123');
        expect(f.mock.calls[1][1].headers['X-CSRF-Token']).toBe('tok123');

        const g = mockFetch(200, emptyPage);
        await client.listInbox();
        await client.getBacklinks('i');
        expect(g.mock.calls[0][1].headers).not.toHaveProperty('X-CSRF-Token');
        expect(g.mock.calls[1][1].headers).not.toHaveProperty('X-CSRF-Token');
    });

    test('omitted on POSTs when the MMCSRF cookie is absent', async () => {
        document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
        const f = mockFetch(204);
        await client.markAllInboxRead();
        expect(f.mock.calls[0][1].headers).not.toHaveProperty('X-CSRF-Token');
    });
});

describe('network errors', () => {
    test.each([
        ['listInbox', () => client.listInbox()],
        ['markInboxRead', () => client.markInboxRead(['a'])],
        ['markAllInboxRead', () => client.markAllInboxRead()],
        ['getBacklinks', () => client.getBacklinks('i')],
    ])('%s propagates a fetch rejection unchanged (not wrapped in ApiError)', async (_name, call) => {
        const boom = new TypeError('Failed to fetch');
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(boom);
        const err = await (call as () => Promise<unknown>)().catch((e) => e);
        expect(err).toBe(boom);
        expect(err).not.toBeInstanceOf(client.ApiError);
    });
});

describe('Backlink discriminated union (compile-time)', () => {
    function describeLink(b: Backlink): string {
        switch (b.kind) {
        case 'post':
            return `post:${b.post_id}:${b.channel_id}`;
        case 'issue':
            return `issue:${b.key}:${b.title}`;
        case 'doc':
            return `doc:${b.doc_id}`;
        default: {
            const never: never = b;
            return never;
        }
        }
    }

    test('narrows on kind', () => {
        expect(describeLink({kind: 'post', post_id: 'p', channel_id: 'c', team_id: 't', snippet: '', create_at: 0})).toBe('post:p:c');
        expect(describeLink({kind: 'issue', issue_id: 'i', key: 'K-1', title: 'T', create_at: 0})).toBe('issue:K-1:T');

        // @ts-expect-error issue-only field is not on the post variant
        const bad: Backlink = {kind: 'post', post_id: 'p', channel_id: 'c', team_id: 't', snippet: '', create_at: 0, key: 'K'};
        expect(bad.kind).toBe('post');

        // @ts-expect-error unknown kind is rejected
        const bad2: InboxItem['kind'] = 'reaction';
        expect(bad2).toBe('reaction');
    });
});
