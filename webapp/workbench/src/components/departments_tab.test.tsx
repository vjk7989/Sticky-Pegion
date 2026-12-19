// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import DepartmentsTab from './departments_tab';

import * as store from '../people_store';
import type {Department, TeamUser} from '../types';

jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    createDept: jest.fn(),
    patchDept: jest.fn(),
    deleteDept: jest.fn(),
    displayName: jest.requireActual('../people_store').displayName,
    departmentTree: jest.requireActual('../people_store').departmentTree,
}));
const mocked = store as jest.Mocked<typeof store>;

const user = (id: string, first: string): TeamUser => ({id, username: `${id}name`, first_name: first, last_name: '', nickname: '', position: ''});
const dept = (id: string, name: string, parent = '', head = ''): Department => ({id, team_id: 't', parent_id: parent, name, head_user_id: head, create_at: 1, update_at: 1});
const prof = (userId: string, dept: string) => ({team_id: 't', user_id: userId, title: '', department_id: dept, manager_id: '', phone: '', location: '', start_date: '', update_at: 1});

const show = (canAdmin: boolean) => {
    mocked.usePeople.mockReturnValue({
        teamId: 't',
        users: [user('u1', 'Ann'), user('u2', 'Bob')],
        profiles: {u1: prof('u1', 'a'), u2: prof('u2', 'a')},
        departments: [dept('c', 'Child', 'a'), dept('a', 'Alpha', '', 'u1'), dept('b', 'Beta', '', 'ghost'), dept('g', 'Grand', 'c')],
        canAdmin,
        loading: false,
        error: '',
    });
    render(<DepartmentsTab/>);
};

beforeEach(() => jest.clearAllMocks());

it('renders the tree in order with indentation, heads and member counts', () => {
    show(true);
    const names = screen.getAllByText(/^(Alpha|Child|Grand|Beta)$/).map((e) => e.textContent);
    expect(names).toEqual(['Alpha', 'Child', 'Grand', 'Beta']);
    const pad = (n: string) => (screen.getByText(n).closest('div')!.parentElement as HTMLElement).style.paddingLeft;
    expect(pad('Alpha')).not.toBe(pad('Child'));
    expect(pad('Child')).not.toBe(pad('Grand'));
    expect(screen.getByText('Head: Ann')).toBeTruthy();
    expect(screen.getByText('Head: ghost')).toBeTruthy();
    expect(screen.getByText('2 members')).toBeTruthy();
    expect(screen.getAllByText('0 members')).toHaveLength(3);
});

it('hides admin buttons for a non-admin', () => {
    show(false);
    expect(screen.queryByText(/New department/)).toBeNull();
    expect(screen.queryByLabelText('Edit Alpha')).toBeNull();
    expect(screen.queryByLabelText('Delete Alpha')).toBeNull();
});

it('shows the empty state', () => {
    mocked.usePeople.mockReturnValue({teamId: 't', users: [], profiles: {}, departments: [], canAdmin: true, loading: false, error: ''});
    render(<DepartmentsTab/>);
    expect(screen.getByText('No departments yet.')).toBeTruthy();
});

it('parent select excludes the department itself and its descendants', () => {
    show(true);
    fireEvent.click(screen.getByLabelText('Edit Child'));
    const options = Array.from(screen.getByLabelText('Parent').querySelectorAll('option')).map((o) => o.textContent);
    expect(options).toEqual(['None', 'Alpha', 'Beta']);
});

it('edit sends only changed fields', async () => {
    mocked.patchDept.mockResolvedValue(undefined as never);
    show(true);
    fireEvent.click(screen.getByLabelText('Edit Alpha'));
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Alpha2'}});
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(mocked.patchDept).toHaveBeenCalledWith('a', {name: 'Alpha2'}));
});

it('create sends the form values', async () => {
    mocked.createDept.mockResolvedValue(undefined as never);
    show(true);
    fireEvent.click(screen.getByText(/New department/));
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Ops'}});
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(mocked.createDept).toHaveBeenCalledWith({name: 'Ops', parent_id: '', head_user_id: ''}));
});

it('a delete rejection shows the message', async () => {
    mocked.deleteDept.mockRejectedValue(new Error('department has sub-departments'));
    show(true);
    fireEvent.click(screen.getByLabelText('Delete Alpha'));
    fireEvent.click(screen.getByLabelText('Confirm delete Alpha'));
    expect((await screen.findByRole('alert')).textContent).toBe('department has sub-departments');
    expect(mocked.deleteDept).toHaveBeenCalledWith('a');
});
