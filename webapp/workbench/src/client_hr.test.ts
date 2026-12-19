// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

function mockFetch(status: number, body?: unknown) {
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText: '',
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

const users = (n: number) => Array.from({length: n}, (_, i) => ({id: `u${i}`}));

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

test('H8 read and patch calls use the contract paths and methods', async () => {
    const fn = mockFetch(200, {});
    await client.getPeople('t1');
    await client.listDepartments('t1');
    await client.listContacts('t1');
    await client.listTimeOff('t1', '2026-01-01', '2026-01-31');
    await client.patchDepartment('d1', {name: 'x'});
    await client.patchContact('c1', {title: 'x'});
    await client.patchTimeOff('o1', {note: 'x'});
    const calls = fn.mock.calls.map(([url, init]) => `${init.method} ${url}`);
    expect(calls).toEqual([
        `GET ${BASE}/teams/t1/people`,
        `GET ${BASE}/teams/t1/departments`,
        `GET ${BASE}/teams/t1/contacts`,
        `GET ${BASE}/teams/t1/time-off?from=2026-01-01&to=2026-01-31`,
        `PATCH ${BASE}/departments/d1`,
        `PATCH ${BASE}/contacts/c1`,
        `PATCH ${BASE}/time-off/o1`,
    ]);
});

test('H8 create, put and delete calls use the contract paths and methods', async () => {
    const fn = mockFetch(204);
    await client.putProfile('t1', 'u1', {title: '', department_id: '', manager_id: '', phone: '', location: '', start_date: ''});
    await client.createDepartment('t1', {name: 'd', parent_id: '', head_user_id: ''});
    await client.createContact('t1', {kind: 'person', name: 'n', organization_id: '', title: '', email: '', phone: '', location: '', notes: ''});
    await client.createTimeOff('t1', {kind: 'sick', start_date: '2026-01-01', end_date: '2026-01-02', note: ''});
    await client.deleteDepartment('d1');
    await client.deleteContact('c1');
    await client.deleteTimeOff('o1');
    const calls = fn.mock.calls.map(([url, init]) => `${init.method} ${url}`);
    expect(calls).toEqual([
        `PUT ${BASE}/teams/t1/people/u1`,
        `POST ${BASE}/teams/t1/departments`,
        `POST ${BASE}/teams/t1/contacts`,
        `POST ${BASE}/teams/t1/time-off`,
        `DELETE ${BASE}/departments/d1`,
        `DELETE ${BASE}/contacts/c1`,
        `DELETE ${BASE}/time-off/o1`,
    ]);
});

test('writes send CSRF and X-Requested-With headers', async () => {
    const fn = mockFetch(201, {id: 'c1'});
    await client.createContact('t1', {kind: 'organization', name: 'Acme', organization_id: '', title: '', email: '', phone: '', location: '', notes: ''});
    const init = fn.mock.calls[0][1];
    expect(init.credentials).toBe('include');
    expect(init.headers).toEqual({
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'tok123',
    });
});

test('ids are encoded and empty or dot ids are rejected before any request', async () => {
    const fn = mockFetch(200, {});
    await client.getPeople('a/b');
    expect(fn.mock.calls[0][0]).toBe(`${BASE}/teams/a%2Fb/people`);
    await expect(client.getPeople('')).rejects.toMatchObject({status: 400});
    await expect(client.deleteContact('..')).rejects.toMatchObject({status: 400});
    await expect(client.listTeamUsers('')).rejects.toMatchObject({status: 400});
    expect(() => client.userImageUrl('')).toThrow();
    expect(fn).toHaveBeenCalledTimes(1);
});

test('listTeamUsers pages until a short page', async () => {
    const fn = jest.fn().
        mockResolvedValueOnce({ok: true, status: 200, json: async () => users(200)}).
        mockResolvedValueOnce({ok: true, status: 200, json: async () => users(200)}).
        mockResolvedValueOnce({ok: true, status: 200, json: async () => users(3)});
    (global as unknown as {fetch: unknown}).fetch = fn;
    const all = await client.listTeamUsers('t1');
    expect(all).toHaveLength(403);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(fn.mock.calls[0][0]).toBe('/api/v4/users?in_team=t1&active=true&page=0&per_page=200');
    expect(fn.mock.calls[2][0]).toContain('page=2');
    expect(fn.mock.calls[0][1].headers['X-CSRF-Token']).toBeUndefined();
});

test('listTeamUsers stops at 25 pages', async () => {
    const fn = jest.fn().mockImplementation(async () => ({ok: true, status: 200, json: async () => users(200)}));
    (global as unknown as {fetch: unknown}).fetch = fn;
    const all = await client.listTeamUsers('t1');
    expect(fn).toHaveBeenCalledTimes(25);
    expect(all).toHaveLength(5000);
});

test('listTeamUsers rejects a non-array response', async () => {
    mockFetch(200, {error: 'x'});
    await expect(client.listTeamUsers('t1')).rejects.toThrow('invalid response');
});

test('userImageUrl uses the host base', () => {
    (window as unknown as {basename?: string}).basename = '/mm/';
    expect(client.userImageUrl('u 1')).toBe('/mm/api/v4/users/u%201/image');
});
