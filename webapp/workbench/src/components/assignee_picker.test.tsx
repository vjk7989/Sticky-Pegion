// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import AssigneePicker from './assignee_picker';

import * as client from '../client';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTeamUsers: jest.fn(),
    getPeople: jest.fn(),
    listDepartments: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const user = (id: string, first: string) => ({id, username: id, first_name: first, last_name: '', nickname: '', position: ''});

beforeEach(() => {
    jest.clearAllMocks();
    mocked.listTeamUsers.mockResolvedValue([user('u2', 'Zed'), user('u1', 'Amy')]);
    mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
    mocked.listDepartments.mockResolvedValue([]);
});

const show = (teamId: string, value: string, onChange = jest.fn()) => render(
    <AssigneePicker
        teamId={teamId}
        value={value}
        onChange={onChange}
    />,
);

const names = () => screen.getAllByRole('option').map((o) => o.textContent);

test('names the team in order and reports the choice', async () => {
    const onChange = jest.fn();
    show('t1', 'u2', onChange);
    const select = await screen.findByRole('combobox', {name: 'Assignee'}) as HTMLSelectElement;
    expect(names()).toEqual(['Unassigned', 'Amy', 'Zed']);
    expect(select.value).toBe('u2');
    fireEvent.change(select, {target: {value: 'u1'}});
    fireEvent.change(select, {target: {value: ''}});
    expect(onChange.mock.calls).toEqual([['u1'], ['']]);
});

test('an assignee who is not in the list shows as Former member', async () => {
    show('t2', 'gone');
    await screen.findByRole('combobox');
    expect(names()).toEqual(['Unassigned', 'Former member', 'Amy', 'Zed']);
});

test('hidden when people cannot load', async () => {
    mocked.listTeamUsers.mockRejectedValue(new Error('boom'));
    const view = show('t3', 'u1');
    await act(async () => {});
    expect(view.container.innerHTML).toBe('');
});
