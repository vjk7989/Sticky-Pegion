// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H17.5 edge cases for the document control calls (plan docs/plans/phase-3-h17-qms.md §3.3, §3.4).

import fs from 'fs';
import path from 'path';

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

function mockFetch(status: number, body?: unknown, statusText = '') {
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText,
        json: async () => {
            if (body === undefined) {
                throw new SyntaxError('no body');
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

const input = {version: 1, change_note: '', approver_ids: ['u1']};

// Each call with its route, given the id "ID" in place of the one path parameter.
const calls: Array<[string, (id: string) => Promise<unknown>, string, string, string | undefined]> = [
    ['listDocReleases', (id) => client.listDocReleases(id), 'GET', '/docs/ID/releases', undefined],
    ['submitDocRelease', (id) => client.submitDocRelease(id, input), 'POST', '/docs/ID/releases', '{"version":1,"change_note":"","approver_ids":["u1"]}'],
    ['getDocRelease', (id) => client.getDocRelease(id), 'GET', '/doc-releases/ID', undefined],
    ['getDocReaders', (id) => client.getDocReaders(id), 'GET', '/doc-releases/ID/readers', undefined],
    ['signDocRelease', (id) => client.signDocRelease(id, 'read'), 'POST', '/doc-releases/ID/sign', '{"decision":"read"}'],
    ['closeDocRelease', (id) => client.closeDocRelease(id), 'POST', '/doc-releases/ID/close', undefined],
];

describe('empty and dot ids are rejected before any request', () => {
    test.each(calls.flatMap(([name, call]) => ['', '.', '..'].map((id) => [name, id, call] as const)))('%s(%j)', async (_name, id, call) => {
        const fn = mockFetch(200, {});
        await expect(call(id)).rejects.toMatchObject({status: 400, message: 'invalid id'});
        expect(fn).not.toHaveBeenCalled();
    });
});

describe('ids with slashes, dots and reserved characters stay one encoded path segment', () => {
    const ids: Array<[string, string]> = [
        ['../x', '..%2Fx'],
        ['a/b', 'a%2Fb'],
        ['a?b#c', 'a%3Fb%23c'],
        ['100%', '100%25'],
        ['日本', '%E6%97%A5%E6%9C%AC'],
    ];
    test.each(calls.flatMap(([name, call, method, route, body]) => ids.map(([id, enc]) => [name, id, call, method, route.replace('ID', enc), body] as const)))(
        '%s(%j)', async (_name, id, call, method, route, body) => {
            const fn = mockFetch(200, {});
            await call(id);
            expect(fn).toHaveBeenCalledTimes(1);
            const [url, init] = fn.mock.calls[0];
            expect(url).toBe(`${BASE}${route}`);
            expect(init.method).toBe(method);
            expect(init.body).toBe(body);
        },
    );
});

test('every POST carries the CSRF token, no GET does, and only calls with a body send JSON', async () => {
    const fn = mockFetch(200, {});
    await Promise.all(calls.map(([, call]) => call('x1')));
    expect(fn.mock.calls.map(([, init]) => [init.method, init.headers['X-CSRF-Token'], init.headers['Content-Type']])).toEqual([
        ['GET', undefined, undefined],
        ['POST', 'tok123', 'application/json'],
        ['GET', undefined, undefined],
        ['GET', undefined, undefined],
        ['POST', 'tok123', 'application/json'],
        ['POST', 'tok123', undefined],
    ]);
});

test('a note that is left out is not sent, an empty one is, and text is sent as typed', async () => {
    const fn = mockFetch(200, {});
    await client.signDocRelease('r1', 'reject');
    await client.signDocRelease('r1', 'reject', undefined);
    await client.signDocRelease('r1', 'reject', '');
    await client.signDocRelease('r1', 'reject', ' "a"\n<b>é</b> ');
    await client.submitDocRelease('d1', {version: 0, change_note: ' x ', approver_ids: []});
    expect(fn.mock.calls.map(([, init]) => init.body)).toEqual([
        '{"decision":"reject"}',
        '{"decision":"reject"}',
        '{"decision":"reject","note":""}',
        '{"decision":"reject","note":" \\"a\\"\\n<b>é</b> "}',
        '{"version":0,"change_note":" x ","approver_ids":[]}',
    ]);
});

describe('error responses', () => {
    test.each(calls.flatMap(([name, call]) => [400, 403, 404, 409, 500, 503].map((status) => [name, status, call] as const)))(
        '%s passes on the server message of a %d', async (_name, status, call) => {
            mockFetch(status, {error: `server says ${status}`});
            const err = await call('x1').catch((e) => e);
            expect(err).toBeInstanceOf(client.ApiError);
            expect(err).toMatchObject({status, message: `server says ${status}`});
        },
    );

    test.each([
        ['a body that is not JSON', undefined, 'Bad Gateway', 'Bad Gateway'],
        ['a blank message', {error: '  '}, '', 'request failed (502)'],
        ['a message that is not text', {error: {a: 1}}, '', 'request failed (502)'],
        ['a null body', null, 'Bad Gateway', 'Bad Gateway'],
    ])('%s falls back to the status', async (_label, body, statusText, message) => {
        mockFetch(502, body, statusText);
        await expect(client.signDocRelease('r1', 'approve')).rejects.toMatchObject({status: 502, message});
    });

    test('a 200 that is not JSON is an error, not an empty release', async () => {
        mockFetch(200);
        await expect(client.getDocRelease('r1')).rejects.toMatchObject({status: 200, message: 'invalid response'});
    });

    test('a network failure reaches the caller', async () => {
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(client.listDocReleases('d1')).rejects.toThrow('Failed to fetch');
    });
});

// Field names and TS kinds of a type in types.ts.
function tsFields(name: string): Record<string, string> {
    const src = fs.readFileSync(path.join(__dirname, 'types.ts'), 'utf8').replace(/\r\n/g, '\n');
    const body = new RegExp(`export type ${name} = \\{\\n([^}]*)\\n\\};`).exec(src);
    return Object.fromEntries(body![1].split('\n').map((l) => (/^\s+(\w+\??): (.+);$/).exec(l)).map((m) => [m![1], m![2]]));
}

// JSON names and TS kinds of a Go struct.
function goFields(name: string): Record<string, string> {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'workbench', 'server', 'store', 'doc_control.go'), 'utf8').replace(/\r\n/g, '\n');
    const body = new RegExp(`type ${name} struct \\{\\n([^}]*)\\n\\}`).exec(src);
    return Object.fromEntries(body![1].split('\n').map((l) => (/^\s+\w+\s+(\S+)\s+`json:"(\w+)"`$/).exec(l)).map((m) => [m![2], m![1] === 'string' ? 'string' : 'number']));
}

test('TS types have the JSON fields of store/doc_control.go', () => {
    const plain = (fields: Record<string, string>) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v === 'number' ? 'number' : 'string']));
    expect(plain(tsFields('DocRelease'))).toEqual(goFields('DocRelease'));
    expect(plain(tsFields('DocSignoff'))).toEqual(goFields('DocSignoff'));
    expect(Object.keys(tsFields('DocReleaseDetail')).sort()).toEqual([...Object.keys(goFields('DocReleaseDetail')), 'usernames'].sort());
});
