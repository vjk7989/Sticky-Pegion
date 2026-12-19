// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {render, screen} from '@testing-library/react';
import React from 'react';

import OrgChart, {buildOrgTree} from './org_chart';

import * as store from '../people_store';
import type {Department, HRProfile, TeamUser} from '../types';

jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    displayName: jest.requireActual('../people_store').displayName,
    departmentTree: jest.requireActual('../people_store').departmentTree,
}));
const mocked = store as jest.Mocked<typeof store>;

const user = (id: string, first: string, over: Partial<TeamUser> = {}): TeamUser => ({id, username: `${id}name`, first_name: first, last_name: '', nickname: '', position: '', ...over});
const dept = (id: string, name: string, parent = '', head = ''): Department => ({id, team_id: 't', parent_id: parent, name, head_user_id: head, create_at: 1, update_at: 1});
const prof = (userId: string, dept: string, title = ''): HRProfile => ({team_id: 't', user_id: userId, title, department_id: dept, manager_id: '', phone: '', location: '', start_date: '', update_at: 1});

describe('buildOrgTree', () => {
    it('nests children under parents in departmentTree order', () => {
        const {roots} = buildOrgTree([dept('c', 'Core', 'a'), dept('a', 'Alpha'), dept('b', 'Beta')], {}, []);
        expect(roots.map((r) => r.dept.id)).toEqual(['a', 'b']);
        expect(roots[0].children.map((c) => c.dept.id)).toEqual(['c']);
    });

    it('lists members sorted without the head', () => {
        const users = [user('u3', 'cara'), user('u1', 'Bob'), user('u2', 'Ann')];
        const profiles = {u1: prof('u1', 'a'), u2: prof('u2', 'a'), u3: prof('u3', 'a')};
        const {roots} = buildOrgTree([dept('a', 'Alpha', '', 'u1')], profiles, users);
        expect(roots[0].head?.id).toBe('u1');
        expect(roots[0].members.map((u) => u.id)).toEqual(['u2', 'u3']);
    });

    it('treats a head outside the user list as undefined', () => {
        const {roots} = buildOrgTree([dept('a', 'Alpha', '', 'gone')], {}, [user('u1', 'Ann')]);
        expect(roots[0].head).toBeUndefined();
    });

    it('puts users without or with an unknown department in unassigned', () => {
        const users = [user('u1', 'Ann'), user('u2', 'Bob'), user('u3', 'Cy')];
        const {unassigned} = buildOrgTree([dept('a', 'Alpha')], {u2: prof('u2', 'nope'), u3: prof('u3', 'a')}, users);
        expect(unassigned.map((u) => u.id)).toEqual(['u1', 'u2']);
    });

    it('survives parent cycles and self parents', () => {
        const {roots} = buildOrgTree([dept('a', 'A', 'b'), dept('b', 'B', 'a'), dept('s', 'S', 's')], {}, []);
        const count = (n: Array<{children: any[]}>): number => n.reduce((x, c) => x + 1 + count(c.children), 0);
        expect(count(roots)).toBe(3);
    });
});

describe('OrgChart', () => {
    it('renders departments, head with title, members and No department', () => {
        mocked.usePeople.mockReturnValue({
            teamId: 't',
            users: [user('u1', 'Ann', {position: 'Pos'}), user('u2', 'Bob'), user('u3', 'Cy')],
            profiles: {u1: prof('u1', 'a', 'Lead'), u2: prof('u2', 'a')},
            departments: [dept('a', 'Alpha', '', 'u1')],
            canAdmin: false,
            loading: false,
            error: '',
        });
        render(<OrgChart/>);
        expect(screen.getByText('Alpha')).toBeTruthy();
        expect(screen.getByText('Head: Ann, Lead')).toBeTruthy();
        expect(screen.getByText('Bob')).toBeTruthy();
        expect(screen.getByText('No department')).toBeTruthy();
        expect(screen.getByText('Cy')).toBeTruthy();
    });

    it('shows the empty state and no No department card', () => {
        mocked.usePeople.mockReturnValue({teamId: 't', users: [], profiles: {}, departments: [], canAdmin: false, loading: false, error: ''});
        render(<OrgChart/>);
        expect(screen.getByText('No departments yet.')).toBeTruthy();
        expect(screen.queryByText('No department')).toBeNull();
    });
});
