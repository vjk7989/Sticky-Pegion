// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {render, screen, within} from '@testing-library/react';
import React from 'react';

import * as client from './client';
import Backlinks from './components/backlinks';
import InboxMain from './components/inbox_main';
import {setHostStore} from './components/tracker_main';
import {resetInbox} from './inbox_store';
import type {Backlink, DocMeta, InboxItem} from './types';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

function mockFetch(status: number, body?: unknown, statusText = '') {
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText,
        json: async () => {
            if (body === undefined) {
                throw new SyntaxError('Unexpected end of JSON input');
            }
            return body;
        },
    });
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

const sentBody = (f: jest.Mock, i = 0): string => f.mock.calls[i][1].body;
const sentUrl = (f: jest.Mock, i = 0): string => f.mock.calls[i][0];

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

describe('patchDoc body', () => {
    test('base_version 0 is sent as 0, not dropped as falsy', async () => {
        const f = mockFetch(200, {});
        await client.patchDoc('d', {base_version: 0, title: 't'});
        expect(sentBody(f)).toBe('{"base_version":0,"title":"t"}');
    });

    test('undefined fields are omitted from the JSON while null is kept', async () => {
        const f = mockFetch(200, {});
        const patch = {base_version: 2, title: undefined, parent_id: null as unknown as string, content: undefined};
        await client.patchDoc('d', patch);
        expect(sentBody(f)).toBe('{"base_version":2,"parent_id":null}');
        const parsed = JSON.parse(sentBody(f));
        expect('title' in parsed).toBe(false);
        expect('content' in parsed).toBe(false);
        expect(parsed.parent_id).toBeNull();
    });

    test('an all-undefined patch still sends an empty JSON object with a content type', async () => {
        const f = mockFetch(200, {});
        await client.patchDoc('d', {title: undefined});
        expect(sentBody(f)).toBe('{}');
        expect(f.mock.calls[0][1].headers['Content-Type']).toBe('application/json');
    });

    test('nested-array content is sent byte-exact in insertion order', async () => {
        const f = mockFetch(200, {});
        const content = {
            type: 'doc',
            content: [
                {type: 'table', content: [[{type: 'cell', attrs: {z: 1, a: 2}}], [], [[['deep']]]]},
                {type: 'paragraph', content: [{type: 'text', text: 'é "q" \\ \u2028', marks: [{type: 'bold'}]}]},
            ],
        };
        await client.patchDoc('d', {base_version: 1, content});
        const expected = '{"base_version":1,"content":{"type":"doc","content":[{"type":"table","content":[[{"type":"cell","attrs":{"z":1,"a":2}}],[],[[["deep"]]]]},' +
            '{"type":"paragraph","content":[{"type":"text","text":"é \\"q\\" \\\\ \u2028","marks":[{"type":"bold"}]}]}]}}';
        expect(sentBody(f)).toBe(expected);
        expect(JSON.parse(sentBody(f)).content).toEqual(content);
    });

    test('sort_order 1.5 is sent as 1.5', async () => {
        const f = mockFetch(200, {});
        await client.patchDoc('d', {sort_order: 1.5});
        expect(sentBody(f)).toBe('{"sort_order":1.5}');
    });

    test('sort_order NaN and Infinity are silently sent as null (no client validation)', async () => {
        const f = mockFetch(200, {});
        await client.patchDoc('d', {sort_order: NaN});
        expect(sentBody(f)).toBe('{"sort_order":null}');
        await client.patchDoc('d', {sort_order: Infinity});
        expect(sentBody(f, 1)).toBe('{"sort_order":null}');
    });

    test('sort_order 0 and negative values are kept', async () => {
        const f = mockFetch(200, {});
        await client.patchDoc('d', {sort_order: 0});
        await client.patchDoc('d', {sort_order: -2.25});
        expect(sentBody(f)).toBe('{"sort_order":0}');
        expect(sentBody(f, 1)).toBe('{"sort_order":-2.25}');
    });
});

describe('paths and ids', () => {
    test.each(['', '.', '..'])('getDocVersion with a valid doc id and version id %j returns a rejected promise and never fetches', async (v) => {
        const f = mockFetch(200, {});
        const p = client.getDocVersion('d1', v);
        expect(p).toBeInstanceOf(Promise);
        const err = await p.catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 400, message: 'invalid id'});
        expect(f).not.toHaveBeenCalled();
    });

    test.each([
        ['uppercase', 'AbCdEfGhIjKlMnOpQrStUvWxYz'.slice(0, 26), 'AbCdEfGhIjKlMnOpQrStUvWxYz'.slice(0, 26)],
        ['25 chars', 'a'.repeat(25), 'a'.repeat(25)],
        ['27 chars', 'b'.repeat(27), 'b'.repeat(27)],
        ['emoji', 'doc📄', 'doc%F0%9F%93%84'],
        ['dot-prefixed', '.hidden', '.hidden'],
        ['triple dot', '...', '...'],
        ['query chars', 'a?b=c', 'a%3Fb%3Dc'],
    ])('%s id is encoded and sent, not rejected client-side', async (_label, id, encoded) => {
        const f = mockFetch(200, {});
        await client.getDoc(id);
        await client.getDocVersion(id, id);
        await client.patchDocComment(id, 'm');
        expect(sentUrl(f, 0)).toBe(`${BASE}/docs/${encoded}`);
        expect(sentUrl(f, 1)).toBe(`${BASE}/docs/${encoded}/versions/${encoded}`);
        expect(sentUrl(f, 2)).toBe(`${BASE}/doc_comments/${encoded}`);
    });

    test('an id with a lone surrogate rejects with a URIError (not ApiError) and never fetches', async () => {
        const f = mockFetch(200, {});
        const err = await client.getDoc('a\uD800b').catch((e) => e);
        expect(err).toBeInstanceOf(URIError);
        expect(err).not.toBeInstanceOf(client.ApiError);
        expect(f).not.toHaveBeenCalled();
    });

    test('a whitespace-only id is encoded and sent (only "", "." and ".." are rejected)', async () => {
        const f = mockFetch(204);
        await client.starDoc(' ');
        expect(sentUrl(f)).toBe(`${BASE}/docs/%20/star`);
    });
});

describe('searchDocs query', () => {
    test('q with &, =, #, + and a space is percent-encoded', async () => {
        const f = mockFetch(200, []);
        await client.searchDocs('t', 'a&b=c#d+e f');
        expect(sentUrl(f)).toBe(`${BASE}/teams/t/docs/search?q=a%26b%3Dc%23d%2Be%20f`);
    });

    test('empty q is still sent as q=', async () => {
        const f = mockFetch(200, []);
        await client.searchDocs('t', '');
        expect(sentUrl(f)).toBe(`${BASE}/teams/t/docs/search?q=`);
    });

    test('page and per_page both undefined are omitted', async () => {
        const f = mockFetch(200, []);
        await client.searchDocs('t', 'x', undefined, undefined);
        expect(sentUrl(f)).toBe(`${BASE}/teams/t/docs/search?q=x`);
    });

    test('page 0 and per_page 0 are both sent', async () => {
        const f = mockFetch(200, []);
        await client.searchDocs('t', 'x', 0, 0);
        expect(sentUrl(f)).toBe(`${BASE}/teams/t/docs/search?q=x&page=0&per_page=0`);
    });

    test('searchDocs is a GET without body or CSRF header', async () => {
        const f = mockFetch(200, []);
        await client.searchDocs('t', 'x');
        const init = f.mock.calls[0][1];
        expect(init.method).toBe('GET');
        expect(init.body).toBeUndefined();
        expect(init.headers['X-CSRF-Token']).toBeUndefined();
    });
});

describe('errors', () => {
    test('409 with a non-JSON body gives ApiError 409 with a generic message', async () => {
        mockFetch(409);
        const err = await client.patchDoc('d', {base_version: 1}).catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({name: 'ApiError', status: 409, message: 'request failed (409)'});
    });

    test('409 with a non-JSON body keeps the status text when present', async () => {
        mockFetch(409, undefined, 'Conflict');
        await expect(client.patchDoc('d', {base_version: 1})).rejects.toMatchObject({status: 409, message: 'Conflict'});
    });

    test('409 with a blank error field falls back to the generic message', async () => {
        mockFetch(409, {error: '   '});
        await expect(client.patchDoc('d', {base_version: 1})).rejects.toMatchObject({status: 409, message: 'request failed (409)'});
    });

    test('413 gives ApiError 413', async () => {
        mockFetch(413, undefined, 'Payload Too Large');
        const err = await client.patchDoc('d', {content: {type: 'doc'}}).catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 413, message: 'Payload Too Large'});
    });

    test('413 on createDoc with a JSON error uses the server message', async () => {
        mockFetch(413, {error: 'document too large'});
        await expect(client.createDoc('ts', {content: {}})).rejects.toMatchObject({status: 413, message: 'document too large'});
    });

    test('a network failure (fetch rejects) is propagated as is, not wrapped', async () => {
        const netErr = new TypeError('Failed to fetch');
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(netErr);
        const err = await client.patchDoc('d', {base_version: 1}).catch((e) => e);
        expect(err).toBe(netErr);
        expect(err).not.toBeInstanceOf(client.ApiError);
    });

    test('starDoc 204 resolves undefined without reading the body', async () => {
        const json = jest.fn();
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockResolvedValue({ok: true, status: 204, statusText: '', json});
        await expect(client.starDoc('d')).resolves.toBeUndefined();
        expect(json).not.toHaveBeenCalled();
    });

    test('unstarDoc 204 resolves undefined', async () => {
        mockFetch(204);
        await expect(client.unstarDoc('d')).resolves.toBeUndefined();
    });

    test('deleteDoc 200 with an empty body rejects as ApiError "invalid response" with status 200', async () => {
        mockFetch(200);
        const err = await client.deleteDoc('d').catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 200, message: 'invalid response'});
    });

    test('deleteDoc 204 resolves undefined (not {deleted_ids})', async () => {
        mockFetch(204);
        await expect(client.deleteDoc('d')).resolves.toBeUndefined();
    });
});

describe('createDocComment', () => {
    test('an empty message is sent as is, with no client validation', async () => {
        const f = mockFetch(200, {});
        await client.createDocComment('d', '');
        expect(sentBody(f)).toBe('{"message":""}');
    });

    test('a whitespace and markup message is sent verbatim', async () => {
        const f = mockFetch(200, {});
        await client.patchDocComment('c', '  <b>x</b>\n');
        expect(JSON.parse(sentBody(f))).toEqual({message: '  <b>x</b>\n'});
    });
});

describe('types (compile-time)', () => {
    test('DocMeta has no content, doc backlinks need doc_id, inbox kind doc is assignable', () => {
        const meta: DocMeta = {id: 'd', teamspace_id: 's', team_id: 't', parent_id: '', title: 'T', is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1};

        // @ts-expect-error DocMeta carries no content
        const withContent: DocMeta = {...meta, content: {}};

        // @ts-expect-error a doc backlink requires doc_id
        const noDocId: Backlink = {kind: 'doc', title: 'T', create_at: 1};

        const docLink: Backlink = {kind: 'doc', doc_id: 'd', title: 'T', create_at: 1};

        const item: InboxItem = {id: 'i', user_id: 'me', kind: 'doc', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'u', snippet: 's', create_at: 1, read_at: 0, doc_id: 'd', doc_title: 'T'};

        // @ts-expect-error an unknown inbox kind is rejected
        const badKind: InboxItem = {...item, kind: 'docs'};

        expect(meta).not.toHaveProperty('content');
        expect([withContent, noDocId, docLink, item, badKind]).toHaveLength(5);
    });
});

describe('Backlinks doc rendering', () => {
    afterEach(() => {
        delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
    });

    test('a doc backlink links to /<team>/docs?doc=<id> with both parts encoded and an HTML title as text', async () => {
        const link: Backlink = {kind: 'doc', doc_id: 'd/1 é&x', title: '<img src=x onerror=alert(1)><b>Plan</b>', create_at: 1};
        mockFetch(200, [link]);
        const {container} = render(React.createElement(Backlinks, {issueId: 'i1', currentTeamId: 't', teams: {t: {name: 'my team'}}}));
        const list = await screen.findByRole('list', {name: 'Mentioned in'});
        const a = within(list).getByRole('link');
        expect(a.getAttribute('href')).toBe('/my%20team/docs?doc=d%2F1%20%C3%A9%26x');
        expect(a.textContent).toBe('<img src=x onerror=alert(1)><b>Plan</b>');
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('b')).toBeNull();
    });

    test('a doc backlink with no resolvable team renders the title without a link', async () => {
        mockFetch(200, [{kind: 'doc', doc_id: 'd1', title: 'Spec', create_at: 1}]);
        render(React.createElement(Backlinks, {issueId: 'i1', currentTeamId: 'missing', teams: {}}));
        const list = await screen.findByRole('list', {name: 'Mentioned in'});
        expect(within(list).queryByRole('link')).toBeNull();
        expect(within(list).getByText('Spec')).toBeTruthy();
    });
});

describe('InboxMain doc label', () => {
    const host = {entities: {teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}}, users: {profiles: {u1: {username: 'ann'}}}}};

    beforeEach(() => {
        resetInbox();
        setHostStore({getState: () => host, subscribe: () => () => {}});
    });
    afterEach(() => {
        setHostStore(null);
        resetInbox();
    });

    test('an inbox item of kind doc is labelled "Doc"', async () => {
        const item: InboxItem = {id: 'i1', user_id: 'me', kind: 'doc', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'u1', snippet: 'mentioned you in Plan', create_at: Date.now(), read_at: 0, doc_id: 'd1', doc_title: 'Plan'};
        mockFetch(200, {items: [item], unread_count: 1});
        render(React.createElement(InboxMain));
        const list = await screen.findByRole('list', {name: 'Inbox items'});
        expect(within(list).getByText('Document')).toBeTruthy();
        expect(within(list).getByText(/mentioned you in Plan/)).toBeTruthy();
    });
});
