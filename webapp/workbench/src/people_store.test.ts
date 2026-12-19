// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {departmentTree, displayName, getPeopleState, loadPeople, saveProfile} from './people_store';
import type {Department, TeamUser} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const user = (o: Partial<TeamUser>): TeamUser => ({id: 'u', username: 'un', first_name: '', last_name: '', nickname: '', position: '', ...o});
const dept = (id: string, name: string, parentId = ''): Department => ({id, team_id: 't', parent_id: parentId, name, head_user_id: '', create_at: 0, update_at: 0});

function stub(team: string) {
    mocked.listTeamUsers.mockResolvedValue([user({id: `u-${team}`})]);
    mocked.getPeople.mockResolvedValue({profiles: [{team_id: team, user_id: `u-${team}`, title: 'x', department_id: '', manager_id: '', phone: '', location: '', start_date: '', update_at: 1}], can_admin: true});
    mocked.listDepartments.mockResolvedValue([dept('d1', 'A')]);
}

test('loadPeople fills state keyed by user id', async () => {
    stub('t1');
    await loadPeople('t1');
    const s = getPeopleState();
    expect(s.teamId).toBe('t1');
    expect(s.profiles['u-t1'].title).toBe('x');
    expect(s.canAdmin).toBe(true);
    expect(s.loading).toBe(false);
});

test('stale team response is ignored', async () => {
    let release: (v: TeamUser[]) => void = () => undefined;
    mocked.listTeamUsers.mockReturnValueOnce(new Promise((r) => {
        release = r;
    }));
    mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
    mocked.listDepartments.mockResolvedValue([]);
    const first = loadPeople('slow');
    stub('fast');
    await loadPeople('fast');
    release([user({id: 'stale'})]);
    await first;
    expect(getPeopleState().teamId).toBe('fast');
    expect(getPeopleState().users[0].id).toBe('u-fast');
});

test('error is kept and last data stays', async () => {
    stub('t2');
    await loadPeople('t2');
    mocked.getPeople.mockRejectedValueOnce(new Error('boom'));
    await loadPeople('t2');
    expect(getPeopleState().error).toBe('boom');
    expect(getPeopleState().users).toHaveLength(1);
});

test('rejected mutation rethrows and keeps data', async () => {
    stub('t3');
    await loadPeople('t3');
    mocked.putProfile.mockRejectedValueOnce(new Error('no'));
    await expect(saveProfile('u-t3', {title: '', department_id: '', manager_id: '', phone: '', location: '', start_date: ''})).rejects.toThrow('no');
    expect(getPeopleState().users).toHaveLength(1);
    expect(getPeopleState().error).toBe('no');
});

test('displayName fallbacks', () => {
    expect(displayName(user({first_name: 'Ann', last_name: 'Lee', nickname: 'n'}))).toBe('Ann Lee');
    expect(displayName(user({first_name: 'Ann'}))).toBe('Ann');
    expect(displayName(user({nickname: 'nick'}))).toBe('nick');
    expect(displayName(user({}))).toBe('un');
});

test('departmentTree is pre-order sorted by name then id', () => {
    const t = departmentTree([dept('3', 'b'), dept('1', 'B', 'x'), dept('2', 'A'), dept('4', 'z', '2'), dept('5', 'a', '2')]);
    expect(t.map((r) => `${r.dept.id}:${r.depth}`)).toEqual(['2:0', '5:1', '4:1', '1:0', '3:0']);
});

test('orphan becomes a root and cycles appear once', () => {
    expect(departmentTree([dept('1', 'a', 'gone')])).toEqual([{dept: dept('1', 'a', 'gone'), depth: 0}]);
    const c = departmentTree([dept('1', 'a', '2'), dept('2', 'b', '1')]);
    expect(c.map((r) => r.dept.id)).toEqual(['1', '2']);
});
