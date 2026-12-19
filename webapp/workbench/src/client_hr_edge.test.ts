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

function mockPages(...pages: Res[]) {
    const fn = jest.fn();
    for (const p of pages) {
        fn.mockResolvedValueOnce(p);
    }
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

function init(fn: jest.Mock, i = 0): FetchInit {
    return fn.mock.calls[i][1] as FetchInit;
}

function url(fn: jest.Mock, i = 0): string {
    return fn.mock.calls[i][0] as string;
}

function params(u: string): URLSearchParams {
    return new URL(u, 'http://localhost').searchParams;
}

function clearCsrf() {
    document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
}

const users = (n: number, prefix = 'u') => Array.from({length: n}, (_, i) => ({id: `${prefix}${i}`}));

const PROFILE_IN = {title: 'Eng', department_id: 'd1', manager_id: 'm1', phone: '1', location: 'X', start_date: '2026-01-01'};
const DEPT_IN = {name: 'Ops', parent_id: '', head_user_id: ''};
const CONTACT_IN = {kind: 'person' as const, name: 'Ann', organization_id: '', title: '', email: 'a@b.c', phone: '', location: '', notes: ''};
const TIMEOFF_IN = {kind: 'vacation' as const, start_date: '2026-01-01', end_date: '2026-01-02', note: ''};

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

afterEach(() => {
    delete (window as unknown as {basename?: string}).basename;
});

// One entry per id-bearing H8 call: [name, invoke with id, method, path for id].
type Case = [string, (id: string) => Promise<unknown>, string, (seg: string) => string];
const ID_CASES: Case[] = [
    ['getPeople', (id) => client.getPeople(id), 'GET', (s) => `/teams/${s}/people`],
    ['putProfile team', (id) => client.putProfile(id, 'u1', PROFILE_IN), 'PUT', (s) => `/teams/${s}/people/u1`],
    ['putProfile user', (id) => client.putProfile('t1', id, PROFILE_IN), 'PUT', (s) => `/teams/t1/people/${s}`],
    ['listDepartments', (id) => client.listDepartments(id), 'GET', (s) => `/teams/${s}/departments`],
    ['createDepartment', (id) => client.createDepartment(id, DEPT_IN), 'POST', (s) => `/teams/${s}/departments`],
    ['patchDepartment', (id) => client.patchDepartment(id, {name: 'n'}), 'PATCH', (s) => `/departments/${s}`],
    ['deleteDepartment', (id) => client.deleteDepartment(id), 'DELETE', (s) => `/departments/${s}`],
    ['listContacts', (id) => client.listContacts(id), 'GET', (s) => `/teams/${s}/contacts`],
    ['createContact', (id) => client.createContact(id, CONTACT_IN), 'POST', (s) => `/teams/${s}/contacts`],
    ['patchContact', (id) => client.patchContact(id, {notes: 'n'}), 'PATCH', (s) => `/contacts/${s}`],
    ['deleteContact', (id) => client.deleteContact(id), 'DELETE', (s) => `/contacts/${s}`],
    ['listTimeOff', (id) => client.listTimeOff(id, '2026-01-01', '2026-01-31'), 'GET', (s) => `/teams/${s}/time-off?from=2026-01-01&to=2026-01-31`],
    ['createTimeOff', (id) => client.createTimeOff(id, TIMEOFF_IN), 'POST', (s) => `/teams/${s}/time-off`],
    ['patchTimeOff', (id) => client.patchTimeOff(id, {note: 'n'}), 'PATCH', (s) => `/time-off/${s}`],
    ['deleteTimeOff', (id) => client.deleteTimeOff(id), 'DELETE', (s) => `/time-off/${s}`],
];

describe('pathSeg on every H8 id', () => {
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

    test.each(ID_CASES)('%s: encodes "/", "?" and "#" in the id', async (_n, invoke, _m, path) => {
        const fn = mockFetch(200, {});
        await invoke('a/b?c#d');
        expect(url(fn)).toBe(BASE + path('a%2Fb%3Fc%23d'));
    });

    test.each(ID_CASES)('%s: dot-like ids that are not exactly "." or ".." are sent', async (_n, invoke, _m, path) => {
        const fn = mockFetch(200, {});
        await invoke('...');
        await invoke('.a');
        expect(url(fn, 0)).toBe(BASE + path('...'));
        expect(url(fn, 1)).toBe(BASE + path('.a'));
    });

    test('a window basename prefixes every plugin route', async () => {
        (window as unknown as {basename?: string}).basename = '/mm/';
        const fn = mockFetch(200, {});
        await client.deleteTimeOff('o1');
        expect(url(fn)).toBe(`/mm${BASE}/time-off/o1`);
    });
});

describe('listTimeOff query', () => {
    test('from and to are encoded in the query', async () => {
        const fn = mockFetch(200, []);
        await client.listTimeOff('t1', '2026-01-01&x=1', '2026/02#3');
        const u = url(fn);
        expect(u.startsWith(`${BASE}/teams/t1/time-off?`)).toBe(true);
        expect(params(u).get('from')).toBe('2026-01-01&x=1');
        expect(params(u).get('to')).toBe('2026/02#3');
        expect(params(u).get('x')).toBeNull();
    });

    test('empty from and to are still sent', async () => {
        const fn = mockFetch(200, []);
        await client.listTimeOff('t1', '', '');
        expect(url(fn)).toBe(`${BASE}/teams/t1/time-off?from=&to=`);
    });
});

describe('headers and bodies', () => {
    const GETS: Array<[string, () => Promise<unknown>]> = [
        ['getPeople', () => client.getPeople('t1')],
        ['listDepartments', () => client.listDepartments('t1')],
        ['listContacts', () => client.listContacts('t1')],
        ['listTimeOff', () => client.listTimeOff('t1', 'a', 'b')],
        ['listTeamUsers', () => client.listTeamUsers('t1')],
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
        ['putProfile', () => client.putProfile('t1', 'u1', PROFILE_IN), PROFILE_IN],
        ['createDepartment', () => client.createDepartment('t1', DEPT_IN), DEPT_IN],
        ['patchDepartment', () => client.patchDepartment('d1', {parent_id: ''}), {parent_id: ''}],
        ['createContact', () => client.createContact('t1', CONTACT_IN), CONTACT_IN],
        ['patchContact', () => client.patchContact('c1', {email: ''}), {email: ''}],
        ['createTimeOff', () => client.createTimeOff('t1', TIMEOFF_IN), TIMEOFF_IN],
        ['patchTimeOff', () => client.patchTimeOff('o1', {kind: 'sick'}), {kind: 'sick'}],
    ];

    test.each(BODY_WRITES)('%s: JSON body plus CSRF, Content-Type and X-Requested-With', async (_n, invoke, body) => {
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

    const DELETES: Array<[string, () => Promise<unknown>]> = [
        ['deleteDepartment', () => client.deleteDepartment('d1')],
        ['deleteContact', () => client.deleteContact('c1')],
        ['deleteTimeOff', () => client.deleteTimeOff('o1')],
    ];

    test.each(DELETES)('%s: CSRF header, no body, resolves undefined on 204', async (_n, invoke) => {
        const fn = mockFetch(204);
        await expect(invoke()).resolves.toBeUndefined();
        const i = init(fn);
        expect(i.body).toBeUndefined();
        expect(i.headers).toEqual({'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-Token': 'tok123'});
    });

    test('without a CSRF cookie a write omits the CSRF header', async () => {
        clearCsrf();
        const fn = mockFetch(200, {});
        await client.patchContact('c1', {name: 'n'});
        expect(init(fn).headers['X-CSRF-Token']).toBeUndefined();
        expect(init(fn).headers['X-Requested-With']).toBe('XMLHttpRequest');
    });

    test('createTimeOff omits user_id when not given and keeps an explicit empty user_id', async () => {
        const fn = mockFetch(201, {});
        await client.createTimeOff('t1', TIMEOFF_IN);
        await client.createTimeOff('t1', {...TIMEOFF_IN, user_id: ''});
        expect(JSON.parse(init(fn, 0).body as string)).not.toHaveProperty('user_id');
        expect(JSON.parse(init(fn, 1).body as string)).toHaveProperty('user_id', '');
    });

    test('putProfile sends the full replace body even when every field is empty', async () => {
        const empty = {title: '', department_id: '', manager_id: '', phone: '', location: '', start_date: ''};
        const fn = mockFetch(200, {});
        await client.putProfile('t1', 'u1', empty);
        expect(JSON.parse(init(fn).body as string)).toEqual(empty);
    });
});

describe('server errors map to ApiError', () => {
    test('403 JSON error keeps status and server message', async () => {
        mockFetch(403, {error: 'only a team admin can change department, manager or start date'});
        const err = await client.putProfile('t1', 'u1', PROFILE_IN).then(() => null, (e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 403, message: 'only a team admin can change department, manager or start date'});
    });

    test('409 on delete department keeps the message', async () => {
        mockFetch(409, {error: 'department has sub-departments'});
        await expect(client.deleteDepartment('d1')).rejects.toMatchObject({status: 409, message: 'department has sub-departments'});
    });

    test('404 with a non-JSON body falls back to status text', async () => {
        mockFetch(404, undefined, 'Not Found');
        await expect(client.patchTimeOff('o1', {note: 'x'})).rejects.toMatchObject({status: 404, message: 'Not Found'});
    });

    test('blank error and no status text give "request failed (status)"', async () => {
        mockFetch(400, {error: '   '});
        await expect(client.createContact('t1', CONTACT_IN)).rejects.toMatchObject({status: 400, message: 'request failed (400)'});
    });

    test('200 with an unparseable body is "invalid response"', async () => {
        mockFetch(200);
        await expect(client.getPeople('t1')).rejects.toMatchObject({status: 200, message: 'invalid response'});
    });

    test('success returns the parsed body', async () => {
        const listing = {profiles: [], can_admin: true};
        mockFetch(200, listing);
        await expect(client.getPeople('t1')).resolves.toEqual(listing);
    });
});

describe('listTeamUsers', () => {
    test('exactly 200 then an empty page makes 2 calls', async () => {
        const fn = mockPages(res(200, users(200)), res(200, []));
        await expect(client.listTeamUsers('t1')).resolves.toHaveLength(200);
        expect(fn).toHaveBeenCalledTimes(2);
        expect(params(url(fn, 1)).get('page')).toBe('1');
    });

    test('a first page of 199 makes 1 call', async () => {
        const fn = mockPages(res(200, users(199)));
        await expect(client.listTeamUsers('t1')).resolves.toHaveLength(199);
        expect(fn).toHaveBeenCalledTimes(1);
    });

    test('an empty first page makes 1 call and returns []', async () => {
        const fn = mockPages(res(200, []));
        await expect(client.listTeamUsers('t1')).resolves.toEqual([]);
        expect(fn).toHaveBeenCalledTimes(1);
    });

    test('24 full pages then a short page makes 25 calls with pages 0..24', async () => {
        const pages = [...Array.from({length: 24}, () => res(200, users(200))), res(200, users(1))];
        const fn = mockPages(...pages);
        await expect(client.listTeamUsers('t1')).resolves.toHaveLength((24 * 200) + 1);
        expect(fn).toHaveBeenCalledTimes(25);
        expect(fn.mock.calls.map(([u]) => params(u as string).get('page'))).toEqual(Array.from({length: 25}, (_, i) => String(i)));
    });

    test('the 25-page cap never requests page 25', async () => {
        const fn = jest.fn().mockImplementation(async () => res(200, users(200)));
        (global as unknown as {fetch: unknown}).fetch = fn;
        await client.listTeamUsers('t1');
        expect(fn).toHaveBeenCalledTimes(25);
        expect(params(url(fn, 24)).get('page')).toBe('24');
    });

    test('every page hits core /api/v4/users with in_team, active=true, per_page=200', async () => {
        const fn = mockPages(res(200, users(200)), res(200, users(5)));
        await client.listTeamUsers('t1');
        for (let i = 0; i < 2; i++) {
            const u = url(fn, i);
            expect(u.startsWith('/api/v4/users?')).toBe(true);
            expect(u).not.toContain('/plugins/');
            const p = params(u);
            expect(p.get('in_team')).toBe('t1');
            expect(p.get('active')).toBe('true');
            expect(p.get('per_page')).toBe('200');
            expect(p.get('page')).toBe(String(i));
            expect(init(fn, i).method).toBe('GET');
        }
    });

    test('results keep page order', async () => {
        mockPages(res(200, users(200, 'a')), res(200, users(2, 'b')));
        const all = await client.listTeamUsers('t1');
        expect(all[0].id).toBe('a0');
        expect(all[199].id).toBe('a199');
        expect(all.slice(200).map((u) => u.id)).toEqual(['b0', 'b1']);
    });

    test('the team id is encoded in the query', async () => {
        const fn = mockPages(res(200, []));
        await client.listTeamUsers('a/b?c#d&e=f');
        expect(params(url(fn)).get('in_team')).toBe('a/b?c#d&e=f');
        expect(params(url(fn)).get('e')).toBeNull();
    });

    test('a window basename prefixes the core route', async () => {
        (window as unknown as {basename?: string}).basename = '/mm/';
        const fn = mockPages(res(200, []));
        await client.listTeamUsers('t1');
        expect(url(fn).startsWith('/mm/api/v4/users?')).toBe(true);
    });

    test.each(['', '.', '..'])('bad team id %p rejects with 400 and sends nothing', async (bad) => {
        const fn = mockPages(res(200, []));
        const err = await client.listTeamUsers(bad).then(() => null, (e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 400});
        expect(fn).not.toHaveBeenCalled();
    });

    test.each([
        ['object', {users: []}],
        ['null', null],
        ['string', 'nope'],
    ])('a %s body throws ApiError("invalid response")', async (_n, body) => {
        mockPages(res(200, body));
        const err = await client.listTeamUsers('t1').then(() => null, (e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({message: 'invalid response'});
    });

    test('a non-array second page throws after the first call and stops', async () => {
        const fn = mockPages(res(200, users(200)), res(200, {}), res(200, []));
        await expect(client.listTeamUsers('t1')).rejects.toThrow('invalid response');
        expect(fn).toHaveBeenCalledTimes(2);
    });

    test('a server error mid-paging maps to ApiError and stops', async () => {
        const fn = mockPages(res(200, users(200)), res(403, {error: 'no access'}), res(200, []));
        await expect(client.listTeamUsers('t1')).rejects.toMatchObject({status: 403, message: 'no access'});
        expect(fn).toHaveBeenCalledTimes(2);
    });
});

describe('userImageUrl', () => {
    test('no basename gives a root-relative path', () => {
        expect(client.userImageUrl('u1')).toBe('/api/v4/users/u1/image');
    });

    test('encodes "/", "?" and "#"', () => {
        expect(client.userImageUrl('a/b?c#d')).toBe('/api/v4/users/a%2Fb%3Fc%23d/image');
    });

    test.each(['', '.', '..'])('rejects %p with ApiError 400', (bad) => {
        let err: unknown;
        try {
            client.userImageUrl(bad);
        } catch (e) {
            err = e;
        }
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 400});
    });
});
