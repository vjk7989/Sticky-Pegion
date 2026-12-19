// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import DepartmentsTab from './departments_tab';

import * as store from '../people_store';
import type {Department, HRProfile, TeamUser} from '../types';

jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    createDept: jest.fn(),
    patchDept: jest.fn(),
    deleteDept: jest.fn(),
    displayName: jest.requireActual('../people_store').displayName,
    departmentTree: jest.requireActual('../people_store').departmentTree,
}));
const mocked = store as jest.Mocked<typeof store>;

const user = (id: string, first: string, over: Partial<TeamUser> = {}): TeamUser => ({id, username: `${id}name`, first_name: first, last_name: '', nickname: '', position: '', ...over});
const dept = (id: string, name: string, parent = '', head = ''): Department => ({id, team_id: 't', parent_id: parent, name, head_user_id: head, create_at: 1, update_at: 1});
const prof = (userId: string, dep: string): HRProfile => ({team_id: 't', user_id: userId, title: '', department_id: dep, manager_id: '', phone: '', location: '', start_date: '', update_at: 1});

type Deferred<T> = {promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void};
const deferred = <T, >(): Deferred<T> => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const USERS = [user('u1', 'Ann'), user('u2', 'Bob'), user('u3', '', {nickname: 'Nick'})];

// A 4-level chain Top > Mid > Low > Leaf, plus an unrelated root Other with its own child.
const CHAIN = [
    dept('leaf', 'Leaf', 'low'),
    dept('mid', 'Mid', 'top', 'u2'),
    dept('top', 'Top', '', 'u1'),
    dept('low', 'Low', 'mid'),
    dept('oth', 'Other'),
    dept('othc', 'OtherChild', 'oth'),
];

const show = ({canAdmin = true, departments = CHAIN, profiles = {} as Record<string, HRProfile>, users = USERS} = {}) => {
    mocked.usePeople.mockReturnValue({teamId: 't', users, profiles, departments, canAdmin, loading: false, error: ''});
    return render(<DepartmentsTab/>);
};

const rowOf = (name: string) => screen.getByText(name, {selector: 'span'}).parentElement!.parentElement as HTMLElement;
const optionsOf = (label: string) => Array.from((screen.getByLabelText(label) as HTMLSelectElement).options).map((o) => [o.value, o.textContent]);

beforeEach(() => {
    jest.resetAllMocks();
});

describe('H8.13 edge: tree rendering', () => {
    test('rows follow departmentTree pre-order, case-insensitive siblings', () => {
        show({departments: [dept('b', 'beta'), dept('a2', 'Alpha'), dept('a1', 'alpha'), dept('k', 'Kid', 'b')], canAdmin: false});
        const names = Array.from(document.querySelectorAll('span')).map((s) => s.textContent).filter((t) => (/^(alpha|Alpha|beta|Kid)$/).test(t ?? ''));
        expect(names).toEqual(['alpha', 'Alpha', 'beta', 'Kid']);
    });

    test('padding grows with depth: 0, 1, 2, 3 levels', () => {
        show();
        const pad = (n: string) => rowOf(n).style.paddingLeft;
        expect(pad('Top')).toMatch(/\+ 0 \*/);
        expect(pad('Mid')).toMatch(/\+ 1 \*/);
        expect(pad('Low')).toMatch(/\+ 2 \*/);
        expect(pad('Leaf')).toMatch(/\+ 3 \*/);
        expect(pad('Other')).toBe(pad('Top'));
    });

    test('head line: displayName (with fallbacks), raw id when unknown, nothing when unset', () => {
        show({departments: [dept('a', 'A', '', 'u3'), dept('b', 'B', '', 'ghost-id'), dept('c', 'C')]});
        expect(rowOf('A').textContent).toContain('Head: Nick');
        expect(rowOf('B').textContent).toContain('Head: ghost-id');
        expect(rowOf('C').textContent).not.toContain('Head:');
    });

    test('member count counts profiles by department_id, including users not in the user list', () => {
        show({
            departments: [dept('a', 'A'), dept('b', 'B')],
            profiles: {u1: prof('u1', 'a'), u2: prof('u2', 'a'), gone: prof('gone', 'a'), u3: prof('u3', 'zzz')},
        });
        expect(rowOf('A').textContent).toContain('3 members');
        expect(rowOf('B').textContent).toContain('0 members');
    });

    test('a parent count does not include its children\'s members', () => {
        show({profiles: {u1: prof('u1', 'leaf')}});
        expect(rowOf('Top').textContent).toContain('0 members');
        expect(rowOf('Leaf').textContent).toContain('1 members');
    });

    test('empty state only with no departments', () => {
        show({departments: []});
        expect(screen.getByText('No departments yet.')).toBeTruthy();
        expect(screen.getByText(/New department/)).toBeTruthy();
    });

    test('no empty state when departments exist', () => {
        show();
        expect(screen.queryByText('No departments yet.')).toBeNull();
    });
});

describe('H8.13 edge: admin gating', () => {
    test('non-admin sees no New, Edit, Delete on any row, even in the empty state', () => {
        const {unmount} = show({canAdmin: false});
        expect(screen.queryAllByRole('button')).toEqual([]);
        unmount();
        show({canAdmin: false, departments: []});
        expect(screen.queryAllByRole('button')).toEqual([]);
    });

    test('admin sees Edit and Delete on every row', () => {
        show();
        for (const d of CHAIN) {
            expect(screen.getByLabelText(`Edit ${d.name}`)).toBeTruthy();
            expect(screen.getByLabelText(`Delete ${d.name}`)).toBeTruthy();
        }
    });
});

describe('H8.13 edge: New department', () => {
    test('name is required and limited to 128', () => {
        show();
        fireEvent.click(screen.getByText(/New department/));
        const name = screen.getByLabelText('Name') as HTMLInputElement;
        expect(name.maxLength).toBe(128);
        const create = screen.getByRole('button', {name: 'Create'}) as HTMLButtonElement;
        expect(create.disabled).toBe(true);
        fireEvent.change(name, {target: {value: '   '}});
        expect(create.disabled).toBe(true);
        fireEvent.change(name, {target: {value: 'x'}});
        expect(create.disabled).toBe(false);
    });

    test('parent options list every department; head options list every user by displayName', () => {
        show();
        fireEvent.click(screen.getByText(/New department/));
        expect(optionsOf('Parent').map((o) => o[0])).toEqual(['', ...CHAIN.map((d) => d.id)]);
        expect(optionsOf('Head')).toEqual([['', 'None'], ['u1', 'Ann'], ['u2', 'Bob'], ['u3', 'Nick']]);
    });

    test('create sends name, chosen parent and chosen head, then closes', async () => {
        mocked.createDept.mockResolvedValue(undefined as never);
        show();
        fireEvent.click(screen.getByText(/New department/));
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Sub'}});
        fireEvent.change(screen.getByLabelText('Parent'), {target: {value: 'mid'}});
        fireEvent.change(screen.getByLabelText('Head'), {target: {value: 'u2'}});
        fireEvent.click(screen.getByRole('button', {name: 'Create'}));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mocked.createDept).toHaveBeenCalledTimes(1);
        expect(mocked.createDept).toHaveBeenCalledWith({name: 'Sub', parent_id: 'mid', head_user_id: 'u2'});
    });

    test('a create reject stays open with the message', async () => {
        mocked.createDept.mockRejectedValue(new Error('name taken'));
        show();
        fireEvent.click(screen.getByText(/New department/));
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Top'}});
        fireEvent.click(screen.getByRole('button', {name: 'Create'}));
        expect((await screen.findByRole('alert')).textContent).toBe('name taken');
        expect(screen.getByRole('dialog')).toBeTruthy();
    });
});

describe('H8.13 edge: Edit department', () => {
    test('editing the top of a 4-level chain excludes self and all three descendants', () => {
        show();
        fireEvent.click(screen.getByLabelText('Edit Top'));
        expect(optionsOf('Parent').map((o) => o[0])).toEqual(['', 'oth', 'othc']);
    });

    test('editing a middle level excludes self and everything below, keeps ancestors and other branches', () => {
        show();
        fireEvent.click(screen.getByLabelText('Edit Mid'));
        expect(optionsOf('Parent').map((o) => o[0]).sort()).toEqual(['', 'oth', 'othc', 'top']);
    });

    test('editing a leaf excludes only itself', () => {
        show();
        fireEvent.click(screen.getByLabelText('Edit Leaf'));
        expect(optionsOf('Parent').map((o) => o[0]).sort()).toEqual(['', 'low', 'mid', 'oth', 'othc', 'top']);
    });

    test('initial values are the department\'s name, parent and head', () => {
        show();
        fireEvent.click(screen.getByLabelText('Edit Mid'));
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Mid');
        expect((screen.getByLabelText('Parent') as HTMLSelectElement).value).toBe('top');
        expect((screen.getByLabelText('Head') as HTMLSelectElement).value).toBe('u2');
    });

    test('no change: Save sends nothing and closes', async () => {
        show();
        fireEvent.click(screen.getByLabelText('Edit Mid'));
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mocked.patchDept).not.toHaveBeenCalled();
    });

    test('changing parent and clearing head sends exactly those two fields', async () => {
        mocked.patchDept.mockResolvedValue(undefined as never);
        show();
        fireEvent.click(screen.getByLabelText('Edit Mid'));
        fireEvent.change(screen.getByLabelText('Parent'), {target: {value: ''}});
        fireEvent.change(screen.getByLabelText('Head'), {target: {value: ''}});
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await waitFor(() => expect(mocked.patchDept).toHaveBeenCalledTimes(1));
        expect(mocked.patchDept).toHaveBeenCalledWith('mid', {parent_id: '', head_user_id: ''});
    });

    test('a name change on a department with an unknown head does not touch the head', async () => {
        mocked.patchDept.mockResolvedValue(undefined as never);
        show({departments: [dept('b', 'B', '', 'ghost')]});
        fireEvent.click(screen.getByLabelText('Edit B'));
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'B2'}});
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await waitFor(() => expect(mocked.patchDept).toHaveBeenCalledTimes(1));
        expect(mocked.patchDept).toHaveBeenCalledWith('b', {name: 'B2'});
    });

    test('changing a field and changing it back sends nothing', async () => {
        show();
        fireEvent.click(screen.getByLabelText('Edit Top'));
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'X'}});
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Top'}});
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mocked.patchDept).not.toHaveBeenCalled();
    });
});

describe('H8.13 edge: delete', () => {
    test('trash only asks; Cancel delete calls nothing and restores the trash button', () => {
        show();
        fireEvent.click(screen.getByLabelText('Delete Low'));
        expect(screen.getByText('Delete "Low"?')).toBeTruthy();
        expect(mocked.deleteDept).not.toHaveBeenCalled();
        fireEvent.click(screen.getByLabelText('Cancel delete'));
        expect(mocked.deleteDept).not.toHaveBeenCalled();
        expect(screen.queryByText('Delete "Low"?')).toBeNull();
        expect(screen.getByLabelText('Delete Low')).toBeTruthy();
    });

    test('only one row is in confirm mode at a time', () => {
        show();
        fireEvent.click(screen.getByLabelText('Delete Low'));
        fireEvent.click(screen.getByLabelText('Delete Other'));
        expect(screen.queryByLabelText('Confirm delete Low')).toBeNull();
        expect(screen.getByLabelText('Confirm delete Other')).toBeTruthy();
    });

    test('confirm deletes by id; success shows no alert and leaves confirm mode', async () => {
        mocked.deleteDept.mockResolvedValue(undefined as never);
        show();
        fireEvent.click(screen.getByLabelText('Delete Leaf'));
        await act(async () => {
            fireEvent.click(screen.getByLabelText('Confirm delete Leaf'));
        });
        expect(mocked.deleteDept).toHaveBeenCalledWith('leaf');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByLabelText('Confirm delete Leaf')).toBeNull();
    });

    test('a 409 reject shows its message; a later successful delete clears it', async () => {
        const conflict = Object.assign(new Error('department has sub-departments'), {status_code: 409});
        mocked.deleteDept.mockRejectedValueOnce(conflict).mockResolvedValueOnce(undefined as never);
        show();
        fireEvent.click(screen.getByLabelText('Delete Top'));
        fireEvent.click(screen.getByLabelText('Confirm delete Top'));
        expect((await screen.findByRole('alert')).textContent).toBe('department has sub-departments');
        expect(screen.getByLabelText('Delete Top')).toBeTruthy();
        fireEvent.click(screen.getByLabelText('Delete Leaf'));
        await act(async () => {
            fireEvent.click(screen.getByLabelText('Confirm delete Leaf'));
        });
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a non-Error reject shows a generic message', async () => {
        mocked.deleteDept.mockRejectedValue('raw');
        show();
        fireEvent.click(screen.getByLabelText('Delete Top'));
        fireEvent.click(screen.getByLabelText('Confirm delete Top'));
        expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong');
    });

    test('the error is cleared as soon as a new delete starts', async () => {
        const d = deferred<void>();
        mocked.deleteDept.mockRejectedValueOnce(new Error('first')).mockReturnValueOnce(d.promise as never);
        show();
        fireEvent.click(screen.getByLabelText('Delete Top'));
        fireEvent.click(screen.getByLabelText('Confirm delete Top'));
        await screen.findByRole('alert');
        fireEvent.click(screen.getByLabelText('Delete Leaf'));
        fireEvent.click(screen.getByLabelText('Confirm delete Leaf'));
        expect(screen.queryByRole('alert')).toBeNull();
        await act(async () => d.resolve());
    });
});

describe('H8.13 edge: static guard', () => {
    const src = fs.readFileSync(path.join(__dirname, 'departments_tab.tsx'), 'utf8');

    test('no sp.errorText and no toLocale*String', () => {
        expect(src).not.toMatch(/\bsp\.errorText\b/);
        expect(src).not.toMatch(/toLocale\w*String/);
    });
});
