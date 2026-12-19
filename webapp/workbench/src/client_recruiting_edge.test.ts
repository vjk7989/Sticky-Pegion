// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import type {ApplicationInput, VacancyInput} from './types';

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

const VACANCY_IN: VacancyInput = {
    title: 'Backend engineer',
    department_id: 'd1',
    hiring_manager_id: 'u1',
    status: 'open',
    stages: [{name: 'Applied'}, {name: 'Screening'}, {name: 'Interview'}, {name: 'Offer'}],
};
const APP_IN: ApplicationInput = {vacancy_id: 'v1', candidate_id: 'c1', stage_id: 's1', status: 'active'};

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

afterEach(() => {
    delete (window as unknown as {basename?: string}).basename;
});

// One entry per id-bearing H10 call: [name, invoke with id, method, path for id].
type Case = [string, (id: string) => Promise<unknown>, string, (seg: string) => string];
const ID_CASES: Case[] = [
    ['listVacancies', (id) => client.listVacancies(id), 'GET', (s) => `/teams/${s}/vacancies`],
    ['createVacancy', (id) => client.createVacancy(id, VACANCY_IN), 'POST', (s) => `/teams/${s}/vacancies`],
    ['putVacancy', (id) => client.putVacancy(id, VACANCY_IN), 'PUT', (s) => `/vacancies/${s}`],
    ['deleteVacancy', (id) => client.deleteVacancy(id), 'DELETE', (s) => `/vacancies/${s}`],
    ['listApplications', (id) => client.listApplications(id), 'GET', (s) => `/teams/${s}/applications`],
    ['createApplication', (id) => client.createApplication(id, APP_IN), 'POST', (s) => `/teams/${s}/applications`],
    ['patchApplication', (id) => client.patchApplication(id, {stage_id: 's2'}), 'PATCH', (s) => `/applications/${s}`],
    ['deleteApplication', (id) => client.deleteApplication(id), 'DELETE', (s) => `/applications/${s}`],
];

describe('pathSeg on every H10 id', () => {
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

    test.each(ID_CASES)('%s: encodes "/", "?", "#", "%%" and a Windows backslash in the id', async (_n, invoke, _m, path) => {
        const fn = mockFetch(200, {});
        await invoke('a/b?c#d');
        await invoke('..\\x');
        await invoke('../t2');
        await invoke('50%');
        expect(url(fn, 0)).toBe(BASE + path('a%2Fb%3Fc%23d'));
        expect(url(fn, 1)).toBe(BASE + path('..%5Cx'));
        expect(url(fn, 2)).toBe(BASE + path('..%2Ft2'));
        expect(url(fn, 3)).toBe(BASE + path('50%25'));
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

    test('a window basename prefixes recruiting routes', async () => {
        (window as unknown as {basename?: string}).basename = '/mm/';
        const fn = mockFetch(204);
        await client.deleteApplication('a1');
        await client.deleteVacancy('v1');
        expect(url(fn, 0)).toBe(`/mm${BASE}/applications/a1`);
        expect(url(fn, 1)).toBe(`/mm${BASE}/vacancies/v1`);
    });

    test('vacancy and application routes are not swapped', async () => {
        const fn = mockFetch(200, []);
        await client.listVacancies('t1');
        await client.listApplications('t1');
        expect(url(fn, 0)).toBe(`${BASE}/teams/t1/vacancies`);
        expect(url(fn, 1)).toBe(`${BASE}/teams/t1/applications`);
    });
});

describe('headers and bodies', () => {
    const GETS: Array<[string, () => Promise<unknown>]> = [
        ['listVacancies', () => client.listVacancies('t1')],
        ['listApplications', () => client.listApplications('t1')],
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
        ['createVacancy', () => client.createVacancy('t1', VACANCY_IN), VACANCY_IN],
        ['putVacancy', () => client.putVacancy('v1', VACANCY_IN), VACANCY_IN],
        ['createApplication', () => client.createApplication('t1', APP_IN), APP_IN],
        ['patchApplication', () => client.patchApplication('a1', {stage_id: 's2', status: 'hired'}), {stage_id: 's2', status: 'hired'}],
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

    test('createVacancy body keys are exactly the snake_case VacancyInput keys', async () => {
        const fn = mockFetch(201, {});
        await client.createVacancy('t1', VACANCY_IN);
        expect(Object.keys(JSON.parse(init(fn).body as string)).sort()).toEqual(
            ['department_id', 'hiring_manager_id', 'stages', 'status', 'title'],
        );
    });

    test('createApplication body keys are exactly the snake_case ApplicationInput keys', async () => {
        const fn = mockFetch(201, {});
        await client.createApplication('t1', APP_IN);
        expect(Object.keys(JSON.parse(init(fn).body as string)).sort()).toEqual(
            ['candidate_id', 'stage_id', 'status', 'vacancy_id'],
        );
    });

    test('createVacancy with empty department and manager keeps the "" values', async () => {
        const fn = mockFetch(201, {});
        await client.createVacancy('t1', {...VACANCY_IN, department_id: '', hiring_manager_id: '', status: 'closed'});
        const body = JSON.parse(init(fn).body as string);
        expect(body).toMatchObject({department_id: '', hiring_manager_id: '', status: 'closed'});
    });

    test('putVacancy keeps stage ids and order; a new stage has no id key', async () => {
        const fn = mockFetch(200, {});
        await client.putVacancy('v1', {...VACANCY_IN, stages: [{name: 'Offer'}, {id: 's1', name: 'Applied'}]});
        const body = JSON.parse(init(fn).body as string);
        expect(body.stages.map((s: {name: string}) => s.name)).toEqual(['Offer', 'Applied']);
        expect(body.stages[0]).not.toHaveProperty('id');
        expect(body.stages[1]).toEqual({id: 's1', name: 'Applied'});
    });

    test('putVacancy passes an empty-string stage id through untouched', async () => {
        const fn = mockFetch(200, {});
        await client.putVacancy('v1', {...VACANCY_IN, stages: [{id: '', name: 'New'}]});
        expect(JSON.parse(init(fn).body as string).stages).toEqual([{id: '', name: 'New'}]);
    });

    test('putVacancy with zero stages still sends an empty stages array', async () => {
        const fn = mockFetch(200, {});
        await client.putVacancy('v1', {title: '', department_id: '', hiring_manager_id: '', status: 'open', stages: []});
        expect(JSON.parse(init(fn).body as string)).toEqual({title: '', department_id: '', hiring_manager_id: '', status: 'open', stages: []});
    });

    test('patchApplication sends only the given fields; an empty patch is {}', async () => {
        const fn = mockFetch(200, {});
        await client.patchApplication('a1', {status: 'rejected'});
        await client.patchApplication('a1', {stage_id: 's3'});
        await client.patchApplication('a1', {});
        expect(JSON.parse(init(fn, 0).body as string)).toEqual({status: 'rejected'});
        expect(JSON.parse(init(fn, 1).body as string)).toEqual({stage_id: 's3'});
        expect(JSON.parse(init(fn, 2).body as string)).toEqual({});
        expect(init(fn, 2).headers['Content-Type']).toBe('application/json');
    });

    test('writes do not mutate the caller input', async () => {
        mockFetch(200, {});
        const input: VacancyInput = {...VACANCY_IN, stages: VACANCY_IN.stages.map((s) => ({...s}))};
        const snapshot = JSON.parse(JSON.stringify(input));
        await client.putVacancy('v1', input);
        expect(input).toEqual(snapshot);
    });

    const DELETES: Array<[string, () => Promise<unknown>]> = [
        ['deleteVacancy', () => client.deleteVacancy('v1')],
        ['deleteApplication', () => client.deleteApplication('a1')],
    ];

    test.each(DELETES)('%s: CSRF header, no body, resolves undefined on 204', async (_n, invoke) => {
        const fn = mockFetch(204);
        await expect(invoke()).resolves.toBeUndefined();
        const i = init(fn);
        expect(i.method).toBe('DELETE');
        expect(i.body).toBeUndefined();
        expect(i.headers).toEqual({'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-Token': 'tok123'});
    });

    test('without a CSRF cookie a recruiting write omits the CSRF header', async () => {
        clearCsrf();
        const fn = mockFetch(200, {});
        await client.patchApplication('a1', {status: 'hired'});
        await client.createVacancy('t1', VACANCY_IN);
        for (const i of [0, 1]) {
            expect(init(fn, i).headers['X-CSRF-Token']).toBeUndefined();
            expect(init(fn, i).headers['X-Requested-With']).toBe('XMLHttpRequest');
        }
    });
});

describe('responses', () => {
    test('listVacancies returns the server array as is, stages included', async () => {
        const vacancies = [{
            id: 'v1',
            team_id: 't1',
            title: 'BE',
            department_id: '',
            hiring_manager_id: '',
            status: 'open',
            stages: [{id: 's1', vacancy_id: 'v1', name: 'Applied', position: 0}],
            created_by: 'u1',
            create_at: 1,
            update_at: 2,
        }];
        mockFetch(200, vacancies);
        await expect(client.listVacancies('t1')).resolves.toEqual(vacancies);
    });

    test('listApplications with an empty team resolves []', async () => {
        mockFetch(200, []);
        await expect(client.listApplications('t1')).resolves.toEqual([]);
    });

    test('createApplication resolves the created application on 201', async () => {
        const app = {id: 'a1', ...APP_IN, team_id: 't1', created_by: 'u1', create_at: 1, update_at: 1};
        mockFetch(201, app);
        await expect(client.createApplication('t1', APP_IN)).resolves.toEqual(app);
    });

    test('patchApplication resolves the updated application', async () => {
        const app = {id: 'a1', ...APP_IN, stage_id: 's2', team_id: 't1', created_by: 'u1', create_at: 1, update_at: 2};
        mockFetch(200, app);
        await expect(client.patchApplication('a1', {stage_id: 's2'})).resolves.toEqual(app);
    });
});

describe('server errors map to ApiError', () => {
    test('403 JSON error on listVacancies keeps status and server message', async () => {
        mockFetch(403, {error: 'no access'});
        const err = await client.listVacancies('t1').then(() => null, (e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 403, message: 'no access'});
    });

    test('409 on createApplication keeps the duplicate message', async () => {
        mockFetch(409, {error: 'candidate already applied to this vacancy'});
        await expect(client.createApplication('t1', APP_IN)).rejects.toMatchObject({status: 409, message: 'candidate already applied to this vacancy'});
    });

    test('409 on deleteVacancy keeps the message', async () => {
        mockFetch(409, {error: 'vacancy has applications'});
        await expect(client.deleteVacancy('v1')).rejects.toMatchObject({status: 409, message: 'vacancy has applications'});
    });

    test('409 on putVacancy (removed stage has applications) keeps the message', async () => {
        mockFetch(409, {error: 'stage has applications'});
        await expect(client.putVacancy('v1', VACANCY_IN)).rejects.toMatchObject({status: 409, message: 'stage has applications'});
    });

    test('400 on patchApplication keeps the message', async () => {
        mockFetch(400, {error: 'stage does not belong to vacancy'});
        await expect(client.patchApplication('a1', {stage_id: 'x'})).rejects.toMatchObject({status: 400, message: 'stage does not belong to vacancy'});
    });

    test('404 with a non-JSON body falls back to status text', async () => {
        mockFetch(404, undefined, 'Not Found');
        await expect(client.deleteApplication('a1')).rejects.toMatchObject({status: 404, message: 'Not Found'});
    });

    test('blank error and no status text give "request failed (status)"', async () => {
        mockFetch(400, {error: '   '});
        await expect(client.createVacancy('t1', VACANCY_IN)).rejects.toMatchObject({status: 400, message: 'request failed (400)'});
    });

    test('200 with an unparseable body is "invalid response"', async () => {
        mockFetch(200);
        await expect(client.listApplications('t1')).rejects.toMatchObject({status: 200, message: 'invalid response'});
    });

    test('a network failure propagates the fetch rejection unchanged', async () => {
        const boom = new TypeError('Failed to fetch');
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(boom);
        await expect(client.patchApplication('a1', {status: 'hired'})).rejects.toBe(boom);
    });
});
