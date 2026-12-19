// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {render, screen} from '@testing-library/react';
import React from 'react';

import OrgChart, {buildOrgTree} from './org_chart';
import type {OrgNode} from './org_chart';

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
const prof = (userId: string, dep: string, title = ''): HRProfile => ({team_id: 't', user_id: userId, title, department_id: dep, manager_id: '', phone: '', location: '', start_date: '', update_at: 1});

const flatten = (nodes: OrgNode[]): OrgNode[] => nodes.flatMap((n) => [n, ...flatten(n.children)]);
const node = (roots: OrgNode[], id: string) => flatten(roots).find((n) => n.dept.id === id)!;
const userIds = (us: TeamUser[]) => us.map((u) => u.id);

describe('H8.21 edge: buildOrgTree shape and order', () => {
    test('empty input gives no roots and no unassigned', () => {
        expect(buildOrgTree([], {}, [])).toEqual({roots: [], unassigned: []});
    });

    test('every node has dept, members and children; head is undefined without a head id', () => {
        const {roots} = buildOrgTree([dept('a', 'Alpha')], {}, []);
        expect(roots[0].dept.id).toBe('a');
        expect(roots[0].head).toBeUndefined();
        expect(roots[0].members).toEqual([]);
        expect(roots[0].children).toEqual([]);
    });

    test('roots sort by lowercased name, then id on a name tie', () => {
        const {roots} = buildOrgTree([dept('z', 'beta'), dept('y', 'Alpha'), dept('x2', 'ALPHA'), dept('x1', 'alpha')], {}, []);
        expect(roots.map((r) => r.dept.id)).toEqual(['x1', 'x2', 'y', 'z']);
    });

    test('children sort the same way under their parent', () => {
        const {roots} = buildOrgTree([dept('p', 'Parent'), dept('c3', 'b', 'p'), dept('c2', 'A', 'p'), dept('c1', 'a', 'p')], {}, []);
        expect(roots.map((r) => r.dept.id)).toEqual(['p']);
        expect(roots[0].children.map((c) => c.dept.id)).toEqual(['c1', 'c2', 'c3']);
    });

    test('a department whose parent is unknown becomes a root', () => {
        const {roots} = buildOrgTree([dept('a', 'Alpha', 'missing')], {}, []);
        expect(roots.map((r) => r.dept.id)).toEqual(['a']);
    });

    test('siblings at depth 2 attach to their own parent, not a cousin', () => {
        const depts = [dept('a', 'A'), dept('b', 'B'), dept('a1', 'A1', 'a'), dept('b1', 'B1', 'b'), dept('a1x', 'A1x', 'a1'), dept('b1x', 'B1x', 'b1')];
        const {roots} = buildOrgTree(depts, {}, []);
        expect(node(roots, 'a1').children.map((c) => c.dept.id)).toEqual(['a1x']);
        expect(node(roots, 'b1').children.map((c) => c.dept.id)).toEqual(['b1x']);
        expect(node(roots, 'b').children.map((c) => c.dept.id)).toEqual(['b1']);
    });

    test('10-deep nesting builds a single chain', () => {
        const depts = Array.from({length: 10}, (_, i) => dept(`d${i}`, `D${i}`, i ? `d${i - 1}` : ''));
        const {roots} = buildOrgTree([...depts].reverse(), {}, []);
        expect(roots.length).toBe(1);
        let n = roots[0];
        for (let i = 0; i < 9; i++) {
            expect(n.dept.id).toBe(`d${i}`);
            expect(n.children.length).toBe(1);
            n = n.children[0];
        }
        expect(n.dept.id).toBe('d9');
        expect(n.children).toEqual([]);
    });

    test('cycles: every department appears exactly once, including children hanging off a cycle', () => {
        const depts = [dept('a', 'A', 'b'), dept('b', 'B', 'a'), dept('c', 'C', 'a'), dept('s', 'S', 's'), dept('r', 'Root'), dept('r1', 'R1', 'r')];
        const {roots} = buildOrgTree(depts, {}, []);
        const all = flatten(roots).map((n) => n.dept.id).sort();
        expect(all).toEqual(['a', 'b', 'c', 'r', 'r1', 's']);
    });
});

describe('H8.21 edge: members, heads, unassigned', () => {
    test('members sort by lowercased displayName then id, using nickname/username fallbacks', () => {
        const users = [
            user('u4', '', {nickname: 'bea'}),
            user('u3', 'Bea'),
            user('u2', '', {username: 'alpha'}),
            user('u1', 'carl'),
        ];
        const profiles = {u1: prof('u1', 'a'), u2: prof('u2', 'a'), u3: prof('u3', 'a'), u4: prof('u4', 'a')};
        const {roots} = buildOrgTree([dept('a', 'A')], profiles, users);
        expect(userIds(roots[0].members)).toEqual(['u2', 'u3', 'u4', 'u1']);
    });

    test('the head is excluded from members of the department it heads', () => {
        const users = [user('h', 'Head'), user('m', 'Mem')];
        const {roots} = buildOrgTree([dept('a', 'A', '', 'h')], {h: prof('h', 'a'), m: prof('m', 'a')}, users);
        expect(roots[0].head?.id).toBe('h');
        expect(userIds(roots[0].members)).toEqual(['m']);
    });

    test('a user heading one department and belonging to another is head there and member here', () => {
        const users = [user('h', 'Hana'), user('m', 'Mo')];
        const depts = [dept('a', 'A', '', 'h'), dept('b', 'B')];
        const {roots, unassigned} = buildOrgTree(depts, {h: prof('h', 'b'), m: prof('m', 'a')}, users);
        expect(node(roots, 'a').head?.id).toBe('h');
        expect(userIds(node(roots, 'a').members)).toEqual(['m']);
        expect(node(roots, 'b').head).toBeUndefined();
        expect(userIds(node(roots, 'b').members)).toEqual(['h']);
        expect(unassigned).toEqual([]);
    });

    test('a head id not in the users list gives head undefined, even when the profile exists', () => {
        const {roots} = buildOrgTree([dept('a', 'A', '', 'ghost')], {ghost: prof('ghost', 'a')}, []);
        expect(roots[0].head).toBeUndefined();
        expect(roots[0].members).toEqual([]);
    });

    test('unassigned: no profile, empty department_id, unknown department; sorted', () => {
        const users = [user('u1', 'Zed'), user('u2', 'amy'), user('u3', 'Bo'), user('u4', 'In')];
        const profiles = {u2: prof('u2', ''), u3: prof('u3', 'deleted'), u4: prof('u4', 'a')};
        const {roots, unassigned} = buildOrgTree([dept('a', 'A')], profiles, users);
        expect(userIds(unassigned)).toEqual(['u2', 'u3', 'u1']);
        expect(userIds(roots[0].members)).toEqual(['u4']);
    });

    test('a profile for a user not in the users list adds no one', () => {
        const {roots, unassigned} = buildOrgTree([dept('a', 'A')], {ghost: prof('ghost', 'a')}, []);
        expect(roots[0].members).toEqual([]);
        expect(unassigned).toEqual([]);
    });

    test('each user is placed once across members and unassigned', () => {
        const users = Array.from({length: 6}, (_, i) => user(`u${i}`, `N${i}`));
        const profiles = {u0: prof('u0', 'a'), u1: prof('u1', 'b'), u2: prof('u2', 'x'), u3: prof('u3', 'a')};
        const {roots, unassigned} = buildOrgTree([dept('a', 'A'), dept('b', 'B', 'a')], profiles, users);
        const placed = [...flatten(roots).flatMap((n) => userIds(n.members)), ...userIds(unassigned)].sort();
        expect(placed).toEqual(['u0', 'u1', 'u2', 'u3', 'u4', 'u5']);
    });
});

const people = (over: Partial<ReturnType<typeof store.usePeople>>) => {
    mocked.usePeople.mockReturnValue({teamId: 't', users: [], profiles: {}, departments: [], canAdmin: false, loading: false, error: '', ...over});
    return render(<OrgChart/>);
};

describe('H8.21 edge: OrgChart component', () => {
    test('Loading while loading with no users, and nothing else', () => {
        people({loading: true});
        expect(screen.getByText('Loading…')).toBeTruthy();
        expect(screen.queryByText('No departments yet.')).toBeNull();
    });

    test('loading with users already present renders the chart, not Loading', () => {
        people({loading: true, users: [user('u1', 'Ann')], departments: [dept('a', 'Alpha')], profiles: {u1: prof('u1', 'a')}});
        expect(screen.queryByText('Loading…')).toBeNull();
        expect(screen.getByText('Alpha')).toBeTruthy();
        expect(screen.getByText('Ann')).toBeTruthy();
    });

    test('not loading with no users or departments: empty state, no Loading', () => {
        people({});
        expect(screen.queryByText('Loading…')).toBeNull();
        expect(screen.getByText('No departments yet.')).toBeTruthy();
    });

    test('no departments but users: empty state plus the No department card with everyone', () => {
        people({users: [user('u2', 'Bob'), user('u1', 'Ann')]});
        expect(screen.getByText('No departments yet.')).toBeTruthy();
        expect(screen.getByText('No department')).toBeTruthy();
        expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Ann', 'Bob']);
    });

    test('departments with everyone assigned: no empty state and no No department card', () => {
        people({users: [user('u1', 'Ann')], departments: [dept('a', 'Alpha')], profiles: {u1: prof('u1', 'a')}});
        expect(screen.queryByText('No departments yet.')).toBeNull();
        expect(screen.queryByText('No department')).toBeNull();
    });

    test('head title falls back to position when profile title is empty', () => {
        people({users: [user('h', 'Hana', {position: 'CTO'})], departments: [dept('a', 'Alpha', '', 'h')], profiles: {h: prof('h', 'a', '')}});
        expect(screen.getByText('Head: Hana, CTO')).toBeTruthy();
    });

    test('head title falls back to position when the head has no profile', () => {
        people({users: [user('h', 'Hana', {position: 'CTO'})], departments: [dept('a', 'Alpha', '', 'h')]});
        expect(screen.getByText('Head: Hana, CTO')).toBeTruthy();
    });

    test('profile title wins over position', () => {
        people({users: [user('h', 'Hana', {position: 'CTO'})], departments: [dept('a', 'Alpha', '', 'h')], profiles: {h: prof('h', 'a', 'Lead')}});
        expect(screen.getByText('Head: Hana, Lead')).toBeTruthy();
    });

    test('no title and no position: "Head: Name" with no trailing comma', () => {
        people({users: [user('h', 'Hana')], departments: [dept('a', 'Alpha', '', 'h')], profiles: {h: prof('h', 'a')}});
        expect(screen.getByText('Head: Hana')).toBeTruthy();
        expect(screen.queryByText(/Head: Hana,/)).toBeNull();
    });

    test('a department without a resolvable head shows no Head line', () => {
        people({departments: [dept('a', 'Alpha', '', 'ghost')], users: [user('u1', 'Ann')], profiles: {u1: prof('u1', 'a')}});
        expect(screen.queryByText(/^Head:/)).toBeNull();
    });

    test('nested departments render every level', () => {
        people({departments: [dept('a', 'Alpha'), dept('b', 'Beta', 'a'), dept('c', 'Gamma', 'b')]});
        for (const n of ['Alpha', 'Beta', 'Gamma']) {
            expect(screen.getByRole('heading', {name: n})).toBeTruthy();
        }
    });
});

describe('H8.21 edge: static guard', () => {
    const src = fs.readFileSync(path.join(__dirname, 'org_chart.tsx'), 'utf8');

    test('no sp.errorText', () => {
        expect(src).not.toMatch(/\bsp\.errorText\b/);
    });

    test('no toLocale*String', () => {
        expect(src).not.toMatch(/toLocale\w*String/);
    });
});
