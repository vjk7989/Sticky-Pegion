// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import ContactsMain from './contacts_main';
import {setHostStore} from './tracker_main';

import * as store from '../people_store';

jest.mock('./people_tab', () => () => <div>{'PEOPLE PANEL'}</div>);
jest.mock('./external_contacts_tab', () => () => <div>{'CONTACTS PANEL'}</div>);
jest.mock('./departments_tab', () => () => <div>{'DEPARTMENTS PANEL'}</div>);
jest.mock('./org_chart', () => () => <div>{'ORG PANEL'}</div>);
jest.mock('./time_off_tab', () => () => <div>{'TIMEOFF PANEL'}</div>);
jest.mock('../people_store', () => ({usePeople: jest.fn(), loadPeople: jest.fn()}));
const mocked = store as jest.Mocked<typeof store>;

const show = (error = '') => {
    mocked.usePeople.mockReturnValue({teamId: 't', users: [], profiles: {}, departments: [], canAdmin: false, loading: false, error});
    render(<ContactsMain/>);
};

beforeEach(() => {
    jest.resetAllMocks();
    mocked.loadPeople.mockResolvedValue(undefined as never);
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    });
});

test('loads people for the current team and defaults to People', () => {
    show();
    expect(mocked.loadPeople).toHaveBeenCalledWith('t');
    expect(screen.getByRole('heading', {name: 'Contacts'})).toBeTruthy();
    expect(screen.getByText('PEOPLE PANEL')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((b) => b.textContent)).toEqual(['People', 'Contacts', 'Departments', 'Org chart', 'Time off']);
    expect(screen.getByRole('tab', {name: 'People'}).getAttribute('aria-selected')).toBe('true');
});

test('switching tabs renders each panel', () => {
    show();
    const cases: Array<[string, string]> = [['Contacts', 'CONTACTS PANEL'], ['Departments', 'DEPARTMENTS PANEL'], ['Org chart', 'ORG PANEL'], ['Time off', 'TIMEOFF PANEL'], ['People', 'PEOPLE PANEL']];
    for (const [tab, panel] of cases) {
        fireEvent.click(screen.getByRole('tab', {name: tab}));
        expect(screen.getByText(panel)).toBeTruthy();
        expect(screen.getByRole('tab', {name: tab}).getAttribute('aria-selected')).toBe('true');
        expect(screen.getAllByText(/PANEL$/)).toHaveLength(1);
    }
});

test('shows the store error in one banner', () => {
    show('boom');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe('boom');
});

test('no banner without an error', () => {
    show();
    expect(screen.queryByRole('alert')).toBeNull();
});
