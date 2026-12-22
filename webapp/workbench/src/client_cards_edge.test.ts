// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H18.8 edge cases for the custom card calls (plan docs/plans/phase-3-h18-cards.md §3.2-§3.4, §3.6).

import fs from 'fs';
import path from 'path';

import * as client from './client';
import type {CardTypeInput} from './types';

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

const input: CardTypeInput = {name: 'L', fields: [], stages: []};

// Each call with its route, given the id "ID" in place of the one path parameter.
const calls: Array<[string, (id: string) => Promise<unknown>, string, string, string | undefined]> = [
    ['listCardTypes', (id) => client.listCardTypes(id), 'GET', '/teams/ID/card-types', undefined],
    ['createCardType', (id) => client.createCardType(id, input), 'POST', '/teams/ID/card-types', '{"name":"L","fields":[],"stages":[]}'],
    ['putCardType', (id) => client.putCardType(id, {...input, version: 0}), 'PUT', '/card-types/ID', '{"name":"L","fields":[],"stages":[],"version":0}'],
    ['deleteCardType', (id) => client.deleteCardType(id), 'DELETE', '/card-types/ID', undefined],
    ['listCards', (id) => client.listCards(id), 'GET', '/card-types/ID/cards', undefined],
    ['getCard', (id) => client.getCard(id), 'GET', '/cards/ID', undefined],
    ['createCard', (id) => client.createCard(id, {title: 'A'}), 'POST', '/card-types/ID/cards', '{"title":"A"}'],
    ['patchCard', (id) => client.patchCard(id, {stage_id: 's2'}), 'PATCH', '/cards/ID', '{"stage_id":"s2"}'],
    ['deleteCard', (id) => client.deleteCard(id), 'DELETE', '/cards/ID', undefined],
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

test('every write carries the CSRF token, no GET does, and only calls with a body send JSON', async () => {
    const fn = mockFetch(200, {});
    await Promise.all(calls.map(([, call]) => call('x1')));
    expect(fn.mock.calls.map(([, init]) => [init.method, init.headers['X-CSRF-Token'], init.headers['Content-Type']])).toEqual([
        ['GET', undefined, undefined],
        ['POST', 'tok123', 'application/json'],
        ['PUT', 'tok123', 'application/json'],
        ['DELETE', 'tok123', undefined],
        ['GET', undefined, undefined],
        ['GET', undefined, undefined],
        ['POST', 'tok123', 'application/json'],
        ['PATCH', 'tok123', 'application/json'],
        ['DELETE', 'tok123', undefined],
    ]);
});

test('a card patch sends only the keys given, and an empty value is sent to clear it', async () => {
    const fn = mockFetch(200, {});
    await client.patchCard('c1', {title: 'New'});
    await client.patchCard('c1', {title: undefined, stage_id: undefined, values: {f1: '', f2: ' "a"\n<b>é</b> '}});
    await client.patchCard('c1', {});
    await client.createCard('ct1', {title: ' A ', stage_id: undefined, values: {}});
    expect(fn.mock.calls.map(([, init]) => init.body)).toEqual([
        '{"title":"New"}',
        '{"values":{"f1":"","f2":" \\"a\\"\\n<b>é</b> "}}',
        '{}',
        '{"title":" A ","values":{}}',
    ]);
});

describe('replies', () => {
    test.each(calls.filter(([name]) => name.startsWith('delete')).map(([name, call]) => [name, call] as const))('%s resolves on a 204 without a body', async (_name, call) => {
        mockFetch(204);
        await expect(call('x1')).resolves.toBeUndefined();
    });

    test.each(calls.filter(([name]) => !name.startsWith('delete')).map(([name, call]) => [name, call] as const))('%s returns the reply as sent, and a reply that is not JSON is an error', async (_name, call) => {
        const reply = [{id: 'x', values: {}}];
        mockFetch(200, reply);
        await expect(call('x1')).resolves.toBe(reply);
        mockFetch(200);
        await expect(call('x1')).rejects.toMatchObject({status: 200, message: 'invalid response'});
    });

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
        ['a null body', null, 'Bad Gateway', 'Bad Gateway'],
    ])('%s falls back to the status', async (_label, body, statusText, message) => {
        mockFetch(502, body, statusText);
        await expect(client.deleteCard('c1')).rejects.toMatchObject({status: 502, message});
    });

    test('a network failure reaches the caller', async () => {
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(client.listCards('ct1')).rejects.toThrow('Failed to fetch');
    });
});

const read = (...parts: string[]) => fs.readFileSync(path.join(__dirname, ...parts), 'utf8').replace(/\r\n/g, '\n');
const server = (...parts: string[]) => read('..', '..', '..', 'workbench', 'server', ...parts);

// Field names and TS types of a type in types.ts.
function tsFields(name: string): Record<string, string> {
    const body = new RegExp(`export type ${name} = \\{\\n([\\s\\S]*?)\\n\\};`).exec(read('types.ts'));
    return Object.fromEntries(body![1].split('\n').map((l) => (/^\s+(\w+)\??: (.+);$/).exec(l)).map((m) => [m![1], m![2]]));
}

const TS_OF_GO: Record<string, string> = {
    string: 'string',
    int: 'number',
    int64: 'number',
    bool: 'boolean',
    'map[string]string': 'Record<string, string>',
};

// JSON names of a Go struct with the TS type each Go type should have.
function goFields(src: string, name: string): Record<string, string> {
    const body = new RegExp(`type ${name} struct \\{\\n([^}]*)\\n\\}`).exec(src);
    return Object.fromEntries(body![1].split('\n').map((l) => (/^\s+\w+\s+(\S+)\s+`json:"(\w+)"`$/).exec(l)).filter(Boolean).
        map((m) => [m![2], TS_OF_GO[m![1]] ?? m![1].replace(/^\[\](?:store\.)?(\w+)$/, '$1[]')]));
}

describe('the TS types match the server', () => {
    test.each([
        ['CardOption', 'card_types.go'],
        ['CardStage', 'card_types.go'],
        ['CardType', 'card_types.go'],
        ['Card', 'cards.go'],
    ])('%s has the JSON fields of store/%s', (name, file) => {
        expect(tsFields(name)).toEqual(goFields(server('store', file), name));
    });

    test('CardField too, with exactly the kinds the server accepts', () => {
        expect(tsFields('CardField')).toEqual({...goFields(server('store', 'card_types.go'), 'CardField'), kind: 'CardFieldKind'});
        const quoted = (s: string) => (s.match(/["'](\w+)["']/g) ?? []).map((q) => q.slice(1, -1));
        const kinds = quoted((/export type CardFieldKind = (.*);/).exec(read('types.ts'))![1]);
        expect(kinds).toHaveLength(7);
        expect(kinds).toEqual(quoted((/cardFieldKinds = \[\]string\{(.*)\}/).exec(server('store', 'card_types.go'))![1]));
    });

    test('the create and save bodies have only keys the server reads, since it refuses others', () => {
        const api = server('api_cards.go');
        expect(Object.keys(tsFields('CardTypeInput')).sort()).toEqual(Object.keys(goFields(api, 'cardTypeBody')).sort());
        expect(Object.keys(goFields(api, 'cardTypePutBody'))).toEqual(['version']);
        for (const body of ['cardBody', 'cardPatchBody']) {
            expect(Object.keys(goFields(api, body))).toEqual(['title', 'stage_id', 'values']);
        }
    });
});
