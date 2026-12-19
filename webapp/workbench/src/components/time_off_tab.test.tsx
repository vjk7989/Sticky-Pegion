// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import TimeOffTab from './time_off_tab';
import {setHostStore} from './tracker_main';

import * as people from '../people_store';
import * as store from '../time_off_store';
import type {TimeOff} from '../types';

jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    displayName: jest.requireActual('../people_store').displayName,
}));
jest.mock('../time_off_store', () => ({
    useTimeOff: jest.fn(),
    loadTimeOff: jest.fn(),
    addTimeOff: jest.fn(),
    editTimeOff: jest.fn(),
    removeTimeOff: jest.fn(),
    monthRange: jest.requireActual('../time_off_store').monthRange,
    inclusiveDays: jest.requireActual('../time_off_store').inclusiveDays,
}));
const mp = people as jest.Mocked<typeof people>;
const ms = store as jest.Mocked<typeof store>;

const entry = (id: string, userId: string, over: Partial<TimeOff> = {}): TimeOff => ({id, team_id: 't', user_id: userId, kind: 'vacation', start_date: '2025-03-10', end_date: '2025-03-12', note: 'n', created_by: userId, create_at: 1, update_at: 1, ...over});

const show = (canAdmin: boolean, entries: TimeOff[]) => {
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    });
    mp.usePeople.mockReturnValue({
        teamId: 't',
        users: [{id: 'me', username: 'me', first_name: 'Ann', last_name: 'Doe', nickname: '', position: ''}],
        profiles: {},
        departments: [],
        canAdmin,
        loading: false,
        error: '',
    });
    ms.useTimeOff.mockReturnValue({teamId: 't', from: '', to: '', entries, loading: false, error: ''});
    render(<TimeOffTab/>);
};

beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers().setSystemTime(new Date(2025, 2, 15));
    ms.removeTimeOff.mockResolvedValue(undefined as never);
});

afterEach(() => {
    jest.useRealTimers();
});

test('loads the current month and renders rows with days', () => {
    show(false, [entry('e1', 'me')]);
    expect(screen.getByText('March 2025')).toBeTruthy();
    expect(ms.loadTimeOff).toHaveBeenCalledWith('t', '2025-03-01', '2025-03-31');
    expect(screen.getByText('Ann Doe')).toBeTruthy();
    expect(screen.getByText('Vacation')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
});

test('month navigation reloads with the new range, across a year end', () => {
    show(false, []);
    expect(screen.getByText('No time off this month.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Next month'));
    expect(ms.loadTimeOff).toHaveBeenLastCalledWith('t', '2025-04-01', '2025-04-30');
    fireEvent.click(screen.getByLabelText('Previous month'));
    fireEvent.click(screen.getByLabelText('Previous month'));
    fireEvent.click(screen.getByLabelText('Previous month'));
    fireEvent.click(screen.getByLabelText('Previous month'));
    expect(screen.getByText('December 2024')).toBeTruthy();
    expect(ms.loadTimeOff).toHaveBeenLastCalledWith('t', '2024-12-01', '2024-12-31');
});

test('an entry spanning a month end shows with all its days', () => {
    show(false, [entry('e1', 'me', {start_date: '2025-03-30', end_date: '2025-04-02'})]);
    expect(screen.getByText('2025-04-02')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
});

test('Add hides the person select for non-admins', () => {
    show(false, []);
    fireEvent.click(screen.getByText('Add'));
    expect(screen.queryByLabelText('Person')).toBeNull();
    expect(screen.getByLabelText('Type')).toBeTruthy();
});

test('Add shows the person select for admins', () => {
    show(true, []);
    fireEvent.click(screen.getByText('Add'));
    expect(screen.getByLabelText('Person')).toBeTruthy();
});

test('Edit and Delete only for owner or admin', () => {
    show(false, [entry('mine', 'me'), entry('theirs', 'other')]);
    expect(screen.getByLabelText('Edit time off mine')).toBeTruthy();
    expect(screen.queryByLabelText('Edit time off theirs')).toBeNull();
    expect(screen.queryByLabelText('Delete time off theirs')).toBeNull();
    expect(screen.getByText('other')).toBeTruthy();
});

test('admin sees actions for others; delete needs confirm; error shown', async () => {
    ms.removeTimeOff.mockRejectedValueOnce(new Error('nope'));
    show(true, [entry('theirs', 'other')]);
    fireEvent.click(screen.getByLabelText('Delete time off theirs'));
    expect(ms.removeTimeOff).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Confirm delete time off theirs'));
    await waitFor(() => expect(ms.removeTimeOff).toHaveBeenCalledWith('theirs'));
    expect((await screen.findByRole('alert')).textContent).toBe('nope');
});
