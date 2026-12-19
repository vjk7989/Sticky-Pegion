// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

type FetchInit = {method: string; headers: Record<string, string>; credentials: string; body: unknown};
type Res = {ok: boolean; status: number; statusText: string; json: () => Promise<unknown>};

function res(status: number, body?: unknown, statusText = ''): Res {
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText,
        json: async () => {
            if (body === undefined) {
                throw new SyntaxError('Unexpected token < in JSON');
            }
            return body;
        },
    };
}

function mockFetch(status: number, body?: unknown, statusText = '') {
    const fn = jest.fn().mockResolvedValue(res(status, body, statusText));
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

function init(fn: jest.Mock, i = 0): FetchInit {
    return fn.mock.calls[i][1] as FetchInit;
}

function url(fn: jest.Mock, i = 0): string {
    return fn.mock.calls[i][0] as string;
}

function clearCsrf() {
    document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
}

const FUNNEL_IN = {name: 'Sales', stages: [{id: 's1', name: 'New'}, {name: 'Won'}]};
const LEAD_IN = {title: 'Big deal', funnel_id: 'f1', stage_id: 's1', customer_id: 'c1', owner_id: 'u1', status: 'open' as const};

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

afterEach(() => {
    delete (window as unknown as {basename?: string}).basename;
});

// One entry per id-bearing H9 call: [name, invoke with id, method, path for id].
type Case = [string, (id: string) => Promise<unknown>, string, (seg: string) => string];
const ID_CASES: Case[] = [
    ['listFunnels', (id) => client.listFunnels(id), 'GET', (s) => `/teams/${s}/funnels`],
    ['createFunnel', (id) => client.createFunnel(id, FUNNEL_IN), 'POST', (s) => `/teams/${s}/funnels`],
    ['putFunnel', (id) => client.putFunnel(id, FUNNEL_IN), 'PUT', (s) => `/funnels/${s}`],
    ['deleteFunnel', (id) => client.deleteFunnel(id), 'DELETE', (s) => `/funnels/${s}`],
    ['listLeads', (id) => client.listLeads(id), 'GET', (s) => `/teams/${s}/leads`],
    ['createLead', (id) => client.createLead(id, LEAD_IN), 'POST', (s) => `/teams/${s}/leads`],
    ['patchLead', (id) => client.patchLead(id, {title: 't'}), 'PATCH', (s) => `/leads/${s}`],
    ['deleteLead', (id) => client.deleteLead(id), 'DELETE', (s) => `/leads/${s}`],
];

describe('pathSeg on every H9 id', () => {
    test.each(ID_CASES)('%s: exact method and path for a plain id', async (_n, invoke, method, path) => {
        const fn = mockFetch(200, {});
        await invoke('id1');
        expect(fn).toHaveBeenCalledTimes(1);
        expect(init(fn).method).toBe(method);
        expect(url(fn)).toBe(BASE + path('id1'));
    });

    test.each(ID_CASES)('%s: rejects "", "." and ".." with ApiError 400 and sends nothing', async (_n, invoke) => {
        const fn = mockFetch(200, {});
        for (const bad of ['', '.', '..']) {
            // eslint-disable-next-line no-await-in-loop
            const err = await invoke(bad).then(() => null, (e) => e);
            expect(err).toBeInstanceOf(client.ApiError);
            expect(err).toMatchObject({status: 400, message: 'invalid id'});
        }
        expect(fn).not.toHaveBeenCalled();
    });

    test.each(ID_CASES)('%s: encodes "/", "?", "#" and a Windows backslash in the id', async (_n, invoke, _m, path) => {
        const fn = mockFetch(200, {});
        await invoke('a/b?c#d');
        await invoke('..\\x');
        expect(url(fn, 0)).toBe(BASE + path('a%2Fb%3Fc%23d'));
        expect(url(fn, 1)).toBe(BASE + path('..%5Cx'));
    });

    test.each(ID_CASES)('%s: dot-like ids that are not exactly "." or ".." are sent', async (_n, invoke, _m, path) => {
        const fn = mockFetch(200, {});
        await invoke('...');
        await invoke('.a');
        await invoke(' ');
        expect(url(fn, 0)).toBe(BASE + path('...'));
        expect(url(fn, 1)).toBe(BASE + path('.a'));
        expect(url(fn, 2)).toBe(BASE + path('%20'));
    });

    test('a window basename prefixes CRM routes', async () => {
        (window as unknown as {basename?: string}).basename = '/mm/';
        const fn = mockFetch(204);
        await client.deleteLead('l1');
        expect(url(fn)).toBe(`/mm${BASE}/leads/l1`);
    });
});

describe('headers and bodies', () => {
    const GETS: Array<[string, () => Promise<unknown>]> = [
        ['listFunnels', () => client.listFunnels('t1')],
        ['listLeads', () => client.listLeads('t1')],
    ];

    test.each(GETS)('%s: GET carries no body, no Content-Type, no CSRF', async (_n, invoke) => {
        const fn = mockFetch(200, []);
        await invoke();
        const i = init(fn);
        expect(i.method).toBe('GET');
        expect(i.body).toBeUndefined();
        expect(i.credentials).toBe('include');
        expect(i.headers).toEqual({'X-Requested-With': 'XMLHttpRequest'});
    });

    const BODY_WRITES: Array<[string, () => Promise<unknown>, unknown]> = [
        ['createFunnel', () => client.createFunnel('t1', FUNNEL_IN), FUNNEL_IN],
        ['putFunnel', () => client.putFunnel('f1', FUNNEL_IN), FUNNEL_IN],
        ['createLead', () => client.createLead('t1', LEAD_IN), LEAD_IN],
        ['patchLead', () => client.patchLead('l1', {stage_id: 's2', status: 'won'}), {stage_id: 's2', status: 'won'}],
    ];

    test.each(BODY_WRITES)('%s: snake_case JSON body plus CSRF, Content-Type and X-Requested-With', async (_n, invoke, body) => {
        const fn = mockFetch(200, {});
        await invoke();
        const i = init(fn);
        expect(i.credentials).toBe('include');
        expect(i.headers).toEqual({
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/json',
            'X-CSRF-Token': 'tok123',
        });
        expect(JSON.parse(i.body as string)).toEqual(body);
    });

    test('createLead body keys are exactly the snake_case LeadInput keys', async () => {
        const fn = mockFetch(201, {});
        await client.createLead('t1', LEAD_IN);
        expect(Object.keys(JSON.parse(init(fn).body as string)).sort()).toEqual(
            ['customer_id', 'funnel_id', 'owner_id', 'stage_id', 'status', 'title'],
        );
    });

    test('putFunnel keeps stage ids and order; a new stage has no id key', async () => {
        const fn = mockFetch(200, {});
        await client.putFunnel('f1', {name: 'S', stages: [{name: 'B'}, {id: 's1', name: 'A'}]});
        const body = JSON.parse(init(fn).body as string);
        expect(body.stages.map((s: {name: string}) => s.name)).toEqual(['B', 'A']);
        expect(body.stages[0]).not.toHaveProperty('id');
        expect(body.stages[1]).toEqual({id: 's1', name: 'A'});
    });

    test('putFunnel with zero stages still sends an empty stages array', async () => {
        const fn = mockFetch(200, {});
        await client.putFunnel('f1', {name: '', stages: []});
        expect(JSON.parse(init(fn).body as string)).toEqual({name: '', stages: []});
    });

    test('patchLead sends only the given fields; an empty patch is {}', async () => {
        const fn = mockFetch(200, {});
        await client.patchLead('l1', {customer_id: ''});
        await client.patchLead('l1', {});
        expect(JSON.parse(init(fn, 0).body as string)).toEqual({customer_id: ''});
        expect(JSON.parse(init(fn, 1).body as string)).toEqual({});
        expect(init(fn, 1).headers['Content-Type']).toBe('application/json');
    });

    const DELETES: Array<[string, () => Promise<unknown>]> = [
        ['deleteFunnel', () => client.deleteFunnel('f1')],
        ['deleteLead', () => client.deleteLead('l1')],
    ];

    test.each(DELETES)('%s: CSRF header, no body, resolves undefined on 204', async (_n, invoke) => {
        const fn = mockFetch(204);
        await expect(invoke()).resolves.toBeUndefined();
        const i = init(fn);
        expect(i.method).toBe('DELETE');
        expect(i.body).toBeUndefined();
        expect(i.headers).toEqual({'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-Token': 'tok123'});
    });

    test('without a CSRF cookie a CRM write omits the CSRF header', async () => {
        clearCsrf();
        const fn = mockFetch(200, {});
        await client.patchLead('l1', {title: 'n'});
        expect(init(fn).headers['X-CSRF-Token']).toBeUndefined();
        expect(init(fn).headers['X-Requested-With']).toBe('XMLHttpRequest');
    });
});

describe('responses', () => {
    test('listFunnels returns the server array as is, stages included', async () => {
        const funnels = [{id: 'f1', team_id: 't1', name: 'S', stages: [{id: 's1', funnel_id: 'f1', name: 'New', position: 0}], created_by: 'u1', create_at: 1, update_at: 2}];
        mockFetch(200, funnels);
        await expect(client.listFunnels('t1')).resolves.toEqual(funnels);
    });

    test('listLeads with an empty team resolves []', async () => {
        mockFetch(200, []);
        await expect(client.listLeads('t1')).resolves.toEqual([]);
    });

    test('createLead resolves the created lead on 201', async () => {
        const lead = {id: 'l1', ...LEAD_IN, team_id: 't1', created_by: 'u1', create_at: 1, update_at: 1};
        mockFetch(201, lead);
        await expect(client.createLead('t1', LEAD_IN)).resolves.toEqual(lead);
    });
});

describe('server errors map to ApiError', () => {
    test('403 JSON error on createFunnel keeps status and server message', async () => {
        mockFetch(403, {error: 'no access'});
        const err = await client.createFunnel('t1', FUNNEL_IN).then(() => null, (e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 403, message: 'no access'});
    });

    test('409 on deleteFunnel keeps the message', async () => {
        mockFetch(409, {error: 'funnel has leads'});
        await expect(client.deleteFunnel('f1')).rejects.toMatchObject({status: 409, message: 'funnel has leads'});
    });

    test('400 on putFunnel keeps the message', async () => {
        mockFetch(400, {error: 'stage has leads'});
        await expect(client.putFunnel('f1', FUNNEL_IN)).rejects.toMatchObject({status: 400, message: 'stage has leads'});
    });

    test('404 with a non-JSON body falls back to status text', async () => {
        mockFetch(404, undefined, 'Not Found');
        await expect(client.patchLead('l1', {title: 'x'})).rejects.toMatchObject({status: 404, message: 'Not Found'});
    });

    test('blank error and no status text give "request failed (status)"', async () => {
        mockFetch(400, {error: '   '});
        await expect(client.createLead('t1', LEAD_IN)).rejects.toMatchObject({status: 400, message: 'request failed (400)'});
    });

    test('200 with an unparseable body is "invalid response"', async () => {
        mockFetch(200);
        await expect(client.listLeads('t1')).rejects.toMatchObject({status: 200, message: 'invalid response'});
    });

    test('a network failure propagates the fetch rejection unchanged', async () => {
        const boom = new TypeError('Failed to fetch');
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(boom);
        await expect(client.deleteLead('l1')).rejects.toBe(boom);
    });
});
