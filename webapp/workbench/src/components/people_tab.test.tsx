// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import PeopleTab from './people_tab';
import {setHostStore} from './tracker_main';

import * as store from '../people_store';
import type {TeamUser} from '../types';

jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    saveProfile: jest.fn(),
    displayName: jest.requireActual('../people_store').displayName,
}));
const mocked = store as jest.Mocked<typeof store>;

const user = (id: string, first: string, over: Partial<TeamUser> = {}): TeamUser => ({id, username: `${id}name`, first_name: first, last_name: 'Doe', nickname: '', position: '', ...over});
const profile = (userId: string, over = {}) => ({team_id: 't', user_id: userId, title: '', department_id: '', manager_id: '', phone: '', location: '', start_date: '', update_at: 1, ...over});

const show = (canAdmin: boolean, me = 'me') => {
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: me}}}),
        subscribe: () => () => {},
    });
    mocked.usePeople.mockReturnValue({
        teamId: 't',
        users: [user('me', 'Ann'), user('u2', 'Bob', {position: 'Core pos'})],
        profiles: {me: profile('me', {title: 'CEO', department_id: 'd1', manager_id: 'u2', start_date: '2024-01-02'}), u2: profile('u2')},
        departments: [{id: 'd1', team_id: 't', parent_id: '', name: 'Eng', head_user_id: '', create_at: 1, update_at: 1}],
        canAdmin,
        loading: false,
        error: '',
    });
    render(<PeopleTab/>);
};

beforeEach(() => {
    jest.resetAllMocks();
    mocked.saveProfile.mockResolvedValue(undefined as never);
});

test('renders rows with department, manager, start date and position fallback', () => {
    show(false);
    expect(screen.getByText('Ann Doe')).toBeTruthy();
    expect(screen.getByText('@mename')).toBeTruthy();
    expect(screen.getByText('CEO')).toBeTruthy();
    expect(screen.getByText('Eng')).toBeTruthy();
    expect(screen.getByText('2024-01-02')).toBeTruthy();
    expect(screen.getByText('Core pos')).toBeTruthy();
    expect(screen.getAllByText('Bob Doe').length).toBeGreaterThan(0);
});

test('search filters by department name case-insensitively', () => {
    show(false);
    fireEvent.change(screen.getByLabelText('Search people'), {target: {value: 'ENG'}});
    expect(screen.queryByText('@u2name')).toBeNull();
    expect(screen.getByText('@mename')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search people'), {target: {value: 'zzz'}});
    expect(screen.getByText('No people found.')).toBeTruthy();
});

test('Edit shows only for self when not admin', () => {
    show(false);
    expect(screen.getByLabelText('Edit Ann Doe')).toBeTruthy();
    expect(screen.queryByLabelText('Edit Bob Doe')).toBeNull();
});

test('Edit shows for everyone when admin', () => {
    show(true);
    expect(screen.getByLabelText('Edit Ann Doe')).toBeTruthy();
    expect(screen.getByLabelText('Edit Bob Doe')).toBeTruthy();
});

test('admin-only fields are disabled for a non-admin', () => {
    show(false);
    fireEvent.click(screen.getByLabelText('Edit Ann Doe'));
    expect((screen.getByLabelText('Department') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByLabelText('Manager') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByLabelText('Start date') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('Phone') as HTMLInputElement).disabled).toBe(false);
});

test('submit calls saveProfile with the edited values', async () => {
    show(true);
    fireEvent.click(screen.getByLabelText('Edit Ann Doe'));
    fireEvent.change(screen.getByLabelText('Phone'), {target: {value: '555'}});
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(mocked.saveProfile).toHaveBeenCalledWith('me', {title: 'CEO', department_id: 'd1', manager_id: 'u2', phone: '555', location: '', start_date: '2024-01-02'}));
});
