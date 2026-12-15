// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import type {Issue, Label, NewIssue, Project, ProjectDetail, Status} from './types';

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

function lastUrl(f: jest.Mock): string {
    return f.mock.calls[f.mock.calls.length - 1][0];
}

function lastBody(f: jest.Mock): unknown {
    return JSON.parse(f.mock.calls[f.mock.calls.length - 1][1].body);
}

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

describe('searchIssues query building', () => {
    test.each([
        ['ampersand', 'a&b', 'a%26b'],
        ['equals', 'a=b', 'a%3Db'],
        ['plus', 'a+b', 'a%2Bb'],
        ['hash', '#1', '%231'],
        ['percent', '100%', '100%25'],
        ['newline', 'a\nb', 'a%0Ab'],
        ['emoji', 'bug 🐛', 'bug%20%F0%9F%90%9B'],
        ['leading and trailing space', '  fix  ', '%20%20fix%20%20'],
        ['injection of extra params', 'x&page=9&per_page=1', 'x%26page%3D9%26per_page%3D1'],
    ])('%s is encoded exactly and not trimmed', async (_n, q, encoded) => {
        const f = mockFetch(200, []);
        await client.searchIssues('t', q);
        const url = lastUrl(f);
        expect(url).toBe(`${BASE}/teams/t/issues/search?q=${encoded}`);

        // Round trip: the server sees the original string, untouched.
        const parsed = new URL(url, 'http://h');
        expect(parsed.searchParams.get('q')).toBe(q);
        expect(parsed.searchParams.get('page')).toBeNull();
        expect(parsed.searchParams.get('per_page')).toBeNull();
    });

    test('empty q is still sent as q= (server is expected to 400)', async () => {
        const f = mockFetch(200, []);
        await client.searchIssues('t', '');
        expect(f).toHaveBeenCalledTimes(1);
        expect(lastUrl(f)).toBe(`${BASE}/teams/t/issues/search?q=`);
    });

    test('empty q server 400 surfaces as ApiError', async () => {
        mockFetch(400, {error: 'q is required'});
        await expect(client.searchIssues('t', '')).rejects.toMatchObject({name: 'ApiError', status: 400, message: 'q is required'});
    });

    test('page 0 and perPage 0 are kept (falsy boundary)', async () => {
        const f = mockFetch(200, []);
        await client.searchIssues('t', 'x', 0, 0);
        expect(lastUrl(f)).toBe(`${BASE}/teams/t/issues/search?q=x&page=0&per_page=0`);
    });

    test('perPage 0 kept when page is omitted', async () => {
        const f = mockFetch(200, []);
        await client.searchIssues('t', 'x', undefined, 0);
        expect(lastUrl(f)).toBe(`${BASE}/teams/t/issues/search?q=x&per_page=0`);
    });

    test('explicit undefined page and perPage are omitted', async () => {
        const f = mockFetch(200, []);
        await client.searchIssues('t', 'x', undefined, undefined);
        expect(lastUrl(f)).toBe(`${BASE}/teams/t/issues/search?q=x`);
    });

    test('negative page is passed through as is (client does not clamp)', async () => {
        const f = mockFetch(200, []);
        await client.searchIssues('t', 'x', -1, 201);
        expect(lastUrl(f)).toBe(`${BASE}/teams/t/issues/search?q=x&page=-1&per_page=201`);
    });

    test('team id with special characters is encoded in the path', async () => {
        const f = mockFetch(200, []);
        await client.searchIssues('a/b?c', 'x');
        expect(lastUrl(f)).toBe(`${BASE}/teams/a%2Fb%3Fc/issues/search?q=x`);
    });

    test('search is a GET without body and without CSRF', async () => {
        const f = mockFetch(200, []);
        await client.searchIssues('t', 'x');
        const init = f.mock.calls[0][1];
        expect(init.method).toBe('GET');
        expect(init.body).toBeUndefined();
        expect(init.headers['X-CSRF-Token']).toBeUndefined();
    });

    test('response array is returned without mutation', async () => {
        const issues: Issue[] = [{
            id: 'i1',
            project_id: 'p',
            number: 1,
            title: 'T',
            description: '',
            status_id: 's',
            priority: 0,
            assignee_id: '',
            parent_id: '',
            sort_order: 0,
            label_ids: ['l1'],
            created_by: 'u',
            create_at: 1,
            update_at: 1,
            delete_at: 0,
        }];
        const snapshot = JSON.parse(JSON.stringify(issues));
        mockFetch(200, issues);
        const got = await client.searchIssues('t', 'x');
        expect(got).toBe(issues);
        expect(issues).toEqual(snapshot);
    });

    test('empty result array resolves as []', async () => {
        mockFetch(200, []);
        await expect(client.searchIssues('t', 'nothing')).resolves.toEqual([]);
    });
});

describe('patch and create bodies', () => {
    test('patchMilestone start_at 0 is sent, not dropped', async () => {
        const f = mockFetch(200, {});
        await client.patchMilestone('m', {start_at: 0});
        const raw = f.mock.calls[0][1].body;
        expect(raw).toBe('{"start_at":0}');
        expect(lastBody(f)).toEqual({start_at: 0});
    });

    test('patchMilestone target_at 0 and start_at 0 together are both sent', async () => {
        const f = mockFetch(200, {});
        await client.patchMilestone('m', {start_at: 0, target_at: 0});
        expect(lastBody(f)).toEqual({start_at: 0, target_at: 0});
    });

    test('createMilestone with zero dates sends them', async () => {
        const f = mockFetch(200, {});
        await client.createMilestone('p', {name: 'm', start_at: 0, target_at: 0});
        expect(lastBody(f)).toEqual({name: 'm', start_at: 0, target_at: 0});
    });

    test('createMilestone with only a name sends no date keys', async () => {
        const f = mockFetch(200, {});
        await client.createMilestone('p', {name: 'm'});
        expect(f.mock.calls[0][1].body).toBe('{"name":"m"}');
    });

    test('patchLabel with empty patch sends {} with JSON content type', async () => {
        const f = mockFetch(200, {});
        await client.patchLabel('l', {});
        const init = f.mock.calls[0][1];
        expect(init.body).toBe('{}');
        expect(init.headers['Content-Type']).toBe('application/json');
        expect(init.headers['X-CSRF-Token']).toBe('tok123');
    });

    test('patchMilestone with empty patch sends {}', async () => {
        const f = mockFetch(200, {});
        await client.patchMilestone('m', {});
        expect(f.mock.calls[0][1].body).toBe('{}');
    });

    test('patchLabel with empty-string name is sent (not dropped)', async () => {
        const f = mockFetch(200, {});
        await client.patchLabel('l', {name: ''});
        expect(f.mock.calls[0][1].body).toBe('{"name":""}');
    });

    test('createLabel uppercase colour is sent as is', async () => {
        const f = mockFetch(200, {});
        await client.createLabel('t', {name: 'Bug', color: '#ABCDEF'});
        expect(lastBody(f)).toEqual({name: 'Bug', color: '#ABCDEF'});
    });

    test('createLabel name with unicode and whitespace is not trimmed', async () => {
        const f = mockFetch(200, {});
        await client.createLabel('t', {name: '  Ünï 🐛 ', color: '#fff'});
        expect(lastBody(f)).toEqual({name: '  Ünï 🐛 ', color: '#fff'});
    });

    test('createComponent and patchComponent send name exactly', async () => {
        const f = mockFetch(200, {});
        await client.createComponent('p', {name: ' api '});
        expect(f.mock.calls[0][1].body).toBe('{"name":" api "}');
        await client.patchComponent('c', {name: ''});
        expect(f.mock.calls[1][1].body).toBe('{"name":""}');
    });

    test('request bodies are not mutated by the client', async () => {
        mockFetch(200, {});
        const m = {name: 'm', start_at: 0};
        await client.patchMilestone('m', m);
        expect(m).toEqual({name: 'm', start_at: 0});
    });
});

describe('ids in paths', () => {
    test('deleteLabel with empty id rejects with ApiError 400 and sends nothing', async () => {
        const f = mockFetch(204);
        await expect(client.deleteLabel('')).rejects.toMatchObject({name: 'ApiError', status: 400, message: 'invalid id'});
        expect(f).not.toHaveBeenCalled();
    });

    test('other empty ids also reject before any request', async () => {
        const f = mockFetch(200, {});
        await expect(client.patchMilestone('', {})).rejects.toMatchObject({status: 400, message: 'invalid id'});
        await expect(client.createComponent('', {name: 'c'})).rejects.toMatchObject({status: 400, message: 'invalid id'});
        await expect(client.listLabels('')).rejects.toMatchObject({status: 400, message: 'invalid id'});
        expect(f).not.toHaveBeenCalled();
    });

    test.each([
        ['deleteLabel', () => client.deleteLabel('../../teams/x'), '/labels/..%2F..%2Fteams%2Fx'],
        ['deleteMilestone', () => client.deleteMilestone('a/b'), '/milestones/a%2Fb'],
        ['deleteComponent', () => client.deleteComponent('..%2F'), '/components/..%252F'],
        ['patchLabel', () => client.patchLabel('x?y#z', {}), '/labels/x%3Fy%23z'],
        ['createMilestone', () => client.createMilestone('../p', {name: 'm'}), '/projects/..%2Fp/milestones'],
        ['createComponent', () => client.createComponent('p/../q', {name: 'c'}), '/projects/p%2F..%2Fq/components'],
        ['listLabels', () => client.listLabels('t/../../x'), '/teams/t%2F..%2F..%2Fx/labels'],
    ])('%s encodes slashes so the path depth is fixed', async (_n, run, path) => {
        const f = mockFetch(204);
        await run();
        const url = lastUrl(f);
        expect(url).toBe(BASE + path);

        // After URL normalisation the request still targets the intended resource.
        const resolved = new URL(url, 'http://h').pathname;
        expect(resolved).toBe(BASE + path);
    });

    test.each(['.', '..'])('dot id %j rejects with ApiError 400 and sends nothing', async (id) => {
        const f = mockFetch(204);
        await expect(client.deleteLabel(id)).rejects.toMatchObject({name: 'ApiError', status: 400, message: 'invalid id'});
        await expect(client.patchMilestone(id, {name: 'x'})).rejects.toMatchObject({status: 400});
        await expect(client.getIssue(id)).rejects.toMatchObject({status: 400});
        expect(f).not.toHaveBeenCalled();
    });
});

describe('responses', () => {
    test('delete with 200 and empty body rejects with ApiError "invalid response"', async () => {
        mockFetch(200);
        const err = await client.deleteLabel('l').catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 200, message: 'invalid response'});
    });

    test('delete with 200 and a JSON body resolves to that body', async () => {
        mockFetch(200, {status: 'OK'});
        await expect(client.deleteMilestone('m')).resolves.toEqual({status: 'OK'});
    });

    test('delete with 204 resolves undefined without reading the body', async () => {
        const json = jest.fn();
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockResolvedValue({ok: true, status: 204, statusText: '', json});
        await expect(client.deleteComponent('c')).resolves.toBeUndefined();
        expect(json).not.toHaveBeenCalled();
    });

    test('createLabel 409 conflict maps to ApiError with status and server message', async () => {
        mockFetch(409, {error: 'a label with this name already exists'}, 'Conflict');
        const err = await client.createLabel('t', {name: 'bug', color: '#f00'}).catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toBeInstanceOf(Error);
        expect(err).toMatchObject({name: 'ApiError', status: 409, message: 'a label with this name already exists'});
    });

    test('409 with blank error falls back to status text', async () => {
        mockFetch(409, {error: '   '}, 'Conflict');
        await expect(client.createLabel('t', {name: 'bug', color: '#f00'})).rejects.toMatchObject({status: 409, message: 'Conflict'});
    });

    test('409 with no body and no status text uses the generic message', async () => {
        mockFetch(409);
        await expect(client.createLabel('t', {name: 'bug', color: '#f00'})).rejects.toMatchObject({status: 409, message: 'request failed (409)'});
    });

    test.each([
        ['createLabel', () => client.createLabel('t', {name: 'n', color: '#fff'})],
        ['deleteLabel', () => client.deleteLabel('l')],
        ['searchIssues', () => client.searchIssues('t', 'x')],
        ['patchMilestone', () => client.patchMilestone('m', {start_at: 0})],
    ])('%s passes a network error through unwrapped', async (_n, run) => {
        const netErr = new TypeError('Failed to fetch');
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(netErr);
        const err = await run().catch((e) => e);
        expect(err).toBe(netErr);
        expect(err).not.toBeInstanceOf(client.ApiError);
    });

    test('getProject returns a ProjectDetail with milestones and components passed through', async () => {
        const detail = {
            project: {id: 'p'},
            statuses: [],
            milestones: [{id: 'm', project_id: 'p', name: 'M1', start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: 1}],
            components: [{id: 'c', project_id: 'p', name: 'api', created_by: 'u', create_at: 1, update_at: 1}],
        };
        const f = mockFetch(200, detail);
        const got = await client.getProject('p');
        expect(lastUrl(f)).toBe(`${BASE}/projects/p`);
        expect(got).toEqual(detail);
    });

    test('getProject from an older server without milestones/components leaves them undefined', async () => {
        mockFetch(200, {project: {id: 'p'}, statuses: []});
        const got = await client.getProject('p');
        expect(got.milestones).toBeUndefined();
        expect(got.components).toBeUndefined();
    });
});

describe('types (compile time, checked by tsc)', () => {
    const project = {id: 'p', team_id: 't', identifier: 'P', name: 'P', description: '', seq: 0, created_by: 'u', create_at: 0, update_at: 0, delete_at: 0} as Project;

    test('Label requires color', () => {
        // @ts-expect-error color is required on Label
        const l: Label = {id: 'l', team_id: 't', name: 'n', created_by: 'u', create_at: 0, update_at: 0};
        expect(l).toBeDefined();
    });

    test('label_ids must be an array, not a string', () => {
        // @ts-expect-error label_ids is string[]
        const i: NewIssue = {title: 't', status_id: 's', label_ids: 'l1'};
        expect(i).toBeDefined();
    });

    test('NewIssue milestone_id must be a string', () => {
        // @ts-expect-error milestone_id is string
        const i: NewIssue = {title: 't', status_id: 's', milestone_id: 1};
        expect(i).toBeDefined();
    });

    test('Issue label_ids, milestone_id and component_id are optional', () => {
        const i: Issue = {id: 'i', project_id: 'p', number: 1, title: 't', description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 0, update_at: 0, delete_at: 0};
        expect(i.label_ids).toBeUndefined();
        expect(i.milestone_id).toBeUndefined();
        expect(i.component_id).toBeUndefined();
    });

    test('ProjectDetail accepts a {project, statuses}-only object', () => {
        const statuses: Status[] = [];
        const d: ProjectDetail = {project, statuses};
        expect(d.milestones).toBeUndefined();
    });

    test('createLabel requires color and patchComponent requires name', () => {
        mockFetch(200, {});

        // @ts-expect-error color is required when creating a label
        client.createLabel('t', {name: 'n'});

        // @ts-expect-error name is required on a component patch
        client.patchComponent('c', {});

        // @ts-expect-error searchIssues needs a query string
        client.searchIssues('t');
        expect(true).toBe(true);
    });
});
