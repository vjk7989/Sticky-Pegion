// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {createDept, deleteDept, departmentTree, displayName, getPeopleState, loadPeople, patchDept, saveProfile} from './people_store';
import type {Department, HRProfile, PeopleListing, TeamUser} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const user = (o: Partial<TeamUser>): TeamUser => ({id: 'u', username: 'un', first_name: '', last_name: '', nickname: '', position: '', ...o});
const dept = (id: string, name: string, parentId = ''): Department => ({id, team_id: 't', parent_id: parentId, name, head_user_id: '', create_at: 0, update_at: 0});
const profile = (userId: string, title = ''): HRProfile => ({team_id: 't', user_id: userId, title, department_id: '', manager_id: '', phone: '', location: '', start_date: '', update_at: 1});
const EMPTY_PROFILE = {title: '', department_id: '', manager_id: '', phone: '', location: '', start_date: ''};

function deferred<T>() {
    let resolve: (v: T) => void = () => undefined;
    let reject: (e: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

// Every client call resolves with data tagged by the team id it was called with.
function stubTagged() {
    mocked.listTeamUsers.mockImplementation(async (t) => [user({id: `u-${t}`})]);
    mocked.getPeople.mockImplementation(async (t) => ({profiles: [profile(`u-${t}`, `title-${t}`)], can_admin: t.startsWith('admin')}));
    mocked.listDepartments.mockImplementation(async (t) => [dept(`d-${t}`, t)]);
}

const ids = (rows: Array<{dept: Department; depth: number}>) => rows.map((r) => `${r.dept.id}:${r.depth}`);

beforeEach(() => {
    jest.resetAllMocks();
});

describe('loadPeople', () => {
    test('fills the full state shape and keys profiles by user_id', async () => {
        mocked.listTeamUsers.mockResolvedValue([user({id: 'a'}), user({id: 'b'})]);
        mocked.getPeople.mockResolvedValue({profiles: [profile('b', 'B'), profile('a', 'A')], can_admin: true});
        mocked.listDepartments.mockResolvedValue([dept('d1', 'Eng')]);
        await loadPeople('shape');
        const s = getPeopleState();
        expect(Object.keys(s).sort()).toEqual(['canAdmin', 'departments', 'error', 'loading', 'profiles', 'teamId', 'users']);
        expect(s.teamId).toBe('shape');
        expect(s.users.map((u) => u.id)).toEqual(['a', 'b']);
        expect(Object.keys(s.profiles).sort()).toEqual(['a', 'b']);
        expect(s.profiles.a.title).toBe('A');
        expect(s.profiles.b.title).toBe('B');
        expect(s.departments).toEqual([dept('d1', 'Eng')]);
        expect(s.canAdmin).toBe(true);
        expect(s.loading).toBe(false);
        expect(s.error).toBe('');
    });

    test('calls all three client reads with the team id, in parallel', async () => {
        const u = deferred<TeamUser[]>();
        mocked.listTeamUsers.mockReturnValue(u.promise);
        mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
        mocked.listDepartments.mockResolvedValue([]);
        const p = loadPeople('par');

        // listTeamUsers has not resolved yet, but the other two have already been called.
        expect(mocked.listTeamUsers).toHaveBeenCalledWith('par');
        expect(mocked.getPeople).toHaveBeenCalledWith('par');
        expect(mocked.listDepartments).toHaveBeenCalledWith('par');
        expect(getPeopleState().loading).toBe(true);
        u.resolve([]);
        await p;
        expect(getPeopleState().loading).toBe(false);
    });

    test('an empty profiles list gives an empty profiles map', async () => {
        mocked.listTeamUsers.mockResolvedValue([]);
        mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
        mocked.listDepartments.mockResolvedValue([]);
        await loadPeople('empty');
        expect(getPeopleState().profiles).toEqual({});
        expect(getPeopleState().users).toEqual([]);
    });

    test('switching team clears the old data synchronously', async () => {
        stubTagged();
        await loadPeople('admin-old');
        expect(getPeopleState().canAdmin).toBe(true);
        const pending = deferred<TeamUser[]>();
        mocked.listTeamUsers.mockReturnValueOnce(pending.promise);
        const p = loadPeople('new');
        const s = getPeopleState();
        expect(s.teamId).toBe('new');
        expect(s.users).toEqual([]);
        expect(s.profiles).toEqual({});
        expect(s.departments).toEqual([]);
        expect(s.canAdmin).toBe(false);
        expect(s.loading).toBe(true);
        pending.resolve([user({id: 'u-new'})]);
        await p;
        expect(getPeopleState().users[0].id).toBe('u-new');
    });

    test('switching team after an error clears the error', async () => {
        stubTagged();
        await loadPeople('errA');
        mocked.listDepartments.mockRejectedValueOnce(new Error('bad'));
        await loadPeople('errA');
        expect(getPeopleState().error).toBe('bad');
        await loadPeople('errB');
        expect(getPeopleState().error).toBe('');
        expect(getPeopleState().teamId).toBe('errB');
    });

    test('reloading the same team keeps the data while loading', async () => {
        stubTagged();
        await loadPeople('same');
        const pending = deferred<TeamUser[]>();
        mocked.listTeamUsers.mockReturnValueOnce(pending.promise);
        const p = loadPeople('same');
        expect(getPeopleState().loading).toBe(true);
        expect(getPeopleState().users.map((u) => u.id)).toEqual(['u-same']);
        expect(getPeopleState().profiles['u-same'].title).toBe('title-same');
        pending.resolve([user({id: 'u-same'})]);
        await p;
    });

    test('an error on the same team keeps the data and sets error, loading false', async () => {
        stubTagged();
        await loadPeople('admin-keep');
        mocked.listTeamUsers.mockRejectedValueOnce(new Error('down'));
        await loadPeople('admin-keep');
        const s = getPeopleState();
        expect(s.error).toBe('down');
        expect(s.loading).toBe(false);
        expect(s.users.map((u) => u.id)).toEqual(['u-admin-keep']);
        expect(s.profiles['u-admin-keep']).toBeDefined();
        expect(s.departments.map((d) => d.id)).toEqual(['d-admin-keep']);
        expect(s.canAdmin).toBe(true);
    });

    test('a non-Error rejection gives a generic error text', async () => {
        stubTagged();
        mocked.getPeople.mockRejectedValueOnce('nope');
        await loadPeople('generic');
        expect(getPeopleState().error).toBe('Request failed');
    });

    test('a successful reload clears a previous error', async () => {
        stubTagged();
        await loadPeople('clear');
        mocked.getPeople.mockRejectedValueOnce(new Error('x'));
        await loadPeople('clear');
        expect(getPeopleState().error).toBe('x');
        await loadPeople('clear');
        expect(getPeopleState().error).toBe('');
    });

    test('two loads racing, first finishes last: the stale first is dropped', async () => {
        stubTagged();
        const slowUsers = deferred<TeamUser[]>();
        mocked.listTeamUsers.mockReturnValueOnce(slowUsers.promise);
        const first = loadPeople('raceA1');
        const second = loadPeople('raceB1');
        await second;
        slowUsers.resolve([user({id: 'stale'})]);
        await first;
        const s = getPeopleState();
        expect(s.teamId).toBe('raceB1');
        expect(s.users.map((u) => u.id)).toEqual(['u-raceB1']);
        expect(Object.keys(s.profiles)).toEqual(['u-raceB1']);
        expect(s.departments.map((d) => d.id)).toEqual(['d-raceB1']);
        expect(s.loading).toBe(false);
    });

    test('two loads racing, first finishes first: the second still wins', async () => {
        stubTagged();
        const slowUsers = deferred<TeamUser[]>();
        mocked.listTeamUsers.
            mockImplementationOnce(async (t) => [user({id: `u-${t}`})]).
            mockReturnValueOnce(slowUsers.promise);
        const first = loadPeople('raceA2');
        const second = loadPeople('raceB2');
        await first;
        expect(getPeopleState().users).toEqual([]);
        expect(getPeopleState().loading).toBe(true);
        slowUsers.resolve([user({id: 'u-raceB2'})]);
        await second;
        expect(getPeopleState().users.map((u) => u.id)).toEqual(['u-raceB2']);
        expect(getPeopleState().teamId).toBe('raceB2');
    });

    test('a stale load that rejects does not set an error on the new team', async () => {
        stubTagged();
        const slow = deferred<PeopleListing>();
        mocked.getPeople.mockReturnValueOnce(slow.promise);
        const first = loadPeople('rejA');
        await loadPeople('rejB');
        slow.reject(new Error('stale failure'));
        await first;
        expect(getPeopleState().error).toBe('');
        expect(getPeopleState().users.map((u) => u.id)).toEqual(['u-rejB']);
    });

    test('two loads of the same team out of order keep the newer result', async () => {
        const slow = deferred<TeamUser[]>();
        mocked.listTeamUsers.
            mockReturnValueOnce(slow.promise).
            mockResolvedValueOnce([user({id: 'new'})]);
        mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
        mocked.listDepartments.mockResolvedValue([]);
        const first = loadPeople('dup');
        await loadPeople('dup');
        slow.resolve([user({id: 'old'})]);
        await first;
        expect(getPeopleState().users.map((u) => u.id)).toEqual(['new']);
    });
});

describe('mutations', () => {
    type M = [string, () => Promise<void>, () => jest.Mock, unknown[]];
    const CASES: M[] = [
        ['saveProfile', () => saveProfile('u1', EMPTY_PROFILE), () => mocked.putProfile as unknown as jest.Mock, ['MUT', 'u1', EMPTY_PROFILE]],
        ['createDept', () => createDept({name: 'n', parent_id: '', head_user_id: ''}), () => mocked.createDepartment as unknown as jest.Mock, ['MUT', {name: 'n', parent_id: '', head_user_id: ''}]],
        ['patchDept', () => patchDept('d9', {name: 'm'}), () => mocked.patchDepartment as unknown as jest.Mock, ['d9', {name: 'm'}]],
        ['deleteDept', () => deleteDept('d9'), () => mocked.deleteDepartment as unknown as jest.Mock, ['d9']],
    ];

    test.each(CASES)('%s calls the client with the current team then reloads it', async (_n, run, client, args) => {
        stubTagged();
        await loadPeople('MUT');
        jest.clearAllMocks();
        client().mockResolvedValue(undefined);
        await run();
        expect(client()).toHaveBeenCalledTimes(1);
        expect(client()).toHaveBeenCalledWith(...args);
        expect(mocked.listTeamUsers).toHaveBeenCalledWith('MUT');
        expect(mocked.getPeople).toHaveBeenCalledWith('MUT');
        expect(mocked.listDepartments).toHaveBeenCalledWith('MUT');

        // The reload starts only after the write has resolved.
        expect(client().mock.invocationCallOrder[0]).toBeLessThan(mocked.getPeople.mock.invocationCallOrder[0]);
    });

    test.each(CASES)('%s rejecting rethrows, does not reload and leaves the data unchanged', async (_n, run, client) => {
        stubTagged();
        await loadPeople('admin-MUTX');
        const before = getPeopleState();
        jest.clearAllMocks();
        const err = new Error('denied');
        client().mockRejectedValue(err);
        await expect(run()).rejects.toBe(err);
        const after = getPeopleState();
        expect(after.users).toBe(before.users);
        expect(after.profiles).toBe(before.profiles);
        expect(after.departments).toBe(before.departments);
        expect(after.canAdmin).toBe(true);
        expect(after.teamId).toBe('admin-MUTX');
        expect(mocked.getPeople).not.toHaveBeenCalled();
    });

    test('the reload after a write shows the new data', async () => {
        stubTagged();
        await loadPeople('fresh');
        mocked.putProfile.mockResolvedValue(profile('u-fresh', 'new'));
        mocked.getPeople.mockResolvedValue({profiles: [profile('u-fresh', 'new')], can_admin: false});
        await saveProfile('u-fresh', EMPTY_PROFILE);
        expect(getPeopleState().profiles['u-fresh'].title).toBe('new');
    });
});

describe('displayName', () => {
    test('trims first+last', () => {
        expect(displayName(user({first_name: '  Ann ', last_name: ' Lee  '}))).toBe('Ann   Lee');
        expect(displayName(user({first_name: '', last_name: 'Lee'}))).toBe('Lee');
        expect(displayName(user({first_name: ' Ann ', last_name: ''}))).toBe('Ann');
    });

    test('whitespace-only first and last fall back to nickname', () => {
        expect(displayName(user({first_name: '   ', last_name: '\t', nickname: 'nick'}))).toBe('nick');
    });

    test('whitespace-only names and empty nickname fall back to username', () => {
        expect(displayName(user({first_name: ' ', last_name: ' ', nickname: '', username: 'ann'}))).toBe('ann');
    });

    test('nickname is preferred over username', () => {
        expect(displayName(user({nickname: 'n', username: 'u'}))).toBe('n');
    });
});

describe('departmentTree', () => {
    test('empty input gives an empty tree', () => {
        expect(departmentTree([])).toEqual([]);
    });

    test('pre-order with nested depths', () => {
        const t = departmentTree([dept('c', 'C', 'b'), dept('b', 'B', 'a'), dept('a', 'A'), dept('x', 'X'), dept('b2', 'Bz', 'a')]);
        expect(ids(t)).toEqual(['a:0', 'b:1', 'c:2', 'b2:1', 'x:0']);
    });

    test('sorts siblings by lowercased name, not by case', () => {
        const t = departmentTree([dept('1', 'banana'), dept('2', 'Apple'), dept('3', 'cherry'), dept('4', 'Banana2')]);
        expect(t.map((r) => r.dept.name)).toEqual(['Apple', 'banana', 'Banana2', 'cherry']);
    });

    test('duplicate names (case-insensitive) tie-break on id', () => {
        const t = departmentTree([dept('z', 'Ops'), dept('a', 'ops'), dept('m', 'OPS')]);
        expect(t.map((r) => r.dept.id)).toEqual(['a', 'm', 'z']);
        const kids = departmentTree([dept('p', 'P'), dept('k2', 'same', 'p'), dept('k1', 'Same', 'p')]);
        expect(ids(kids)).toEqual(['p:0', 'k1:1', 'k2:1']);
    });

    test('an orphan becomes a root sorted among the real roots', () => {
        const t = departmentTree([dept('b', 'B'), dept('o', 'A orphan', 'missing'), dept('ch', 'child', 'o')]);
        expect(ids(t)).toEqual(['o:0', 'ch:1', 'b:0']);
    });

    test('a self-parented department is a root and appears once', () => {
        const t = departmentTree([dept('s', 'S', 's'), dept('k', 'K', 's')]);
        expect(ids(t)).toEqual(['s:0', 'k:1']);
    });

    test('a pure two-node cycle appears once per node', () => {
        const t = departmentTree([dept('1', 'a', '2'), dept('2', 'b', '1')]);
        expect(t).toHaveLength(2);
        expect(new Set(t.map((r) => r.dept.id)).size).toBe(2);
    });

    test('a pure three-node cycle beside a real root: real root first, each node once', () => {
        const t = departmentTree([dept('r', 'zz root'), dept('1', 'a', '3'), dept('2', 'b', '1'), dept('3', 'c', '2')]);
        expect(t).toHaveLength(4);
        expect(t[0]).toEqual({dept: dept('r', 'zz root'), depth: 0});
        expect(t.map((r) => r.dept.id).sort()).toEqual(['1', '2', '3', 'r']);
    });

    test('a deep chain of 10 has depths 0..9 in order', () => {
        const chain = Array.from({length: 10}, (_, i) => dept(`n${i}`, `N${i}`, i === 0 ? '' : `n${i - 1}`));
        const t = departmentTree([...chain].reverse());
        expect(t.map((r) => r.dept.id)).toEqual(chain.map((d) => d.id));
        expect(t.map((r) => r.depth)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    });

    test('every input department appears exactly once', () => {
        const input = [dept('a', 'A'), dept('b', 'B', 'a'), dept('c', 'C', 'gone'), dept('d', 'D', 'e'), dept('e', 'E', 'd'), dept('f', 'F', 'f')];
        const t = departmentTree(input);
        expect(t.map((r) => r.dept.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    });

    test('does not mutate the input order', () => {
        const input = [dept('b', 'B'), dept('a', 'A')];
        departmentTree(input);
        expect(input.map((d) => d.id)).toEqual(['b', 'a']);
    });
});
