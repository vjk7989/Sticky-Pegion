// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import RecruitingMain from './recruiting_main';
import {setHostStore} from './tracker_main';

import * as contactsStore from '../contacts_store';
import * as peopleStore from '../people_store';
import * as recruitingStore from '../recruiting_store';

jest.mock('./pipeline_board', () => ({teamId}: {teamId: string}) => <div>{`PIPELINE PANEL ${teamId}`}</div>);
jest.mock('./vacancies_tab', () => () => <div>{'VACANCIES PANEL'}</div>);
jest.mock('./candidates_tab', () => () => <div>{'CANDIDATES PANEL'}</div>);
jest.mock('../recruiting_store', () => ({useRecruiting: jest.fn(), loadRecruiting: jest.fn()}));
jest.mock('../contacts_store', () => ({useContacts: jest.fn(), loadContacts: jest.fn()}));
jest.mock('../people_store', () => ({usePeople: jest.fn(), loadPeople: jest.fn()}));
const recruiting = recruitingStore as jest.Mocked<typeof recruitingStore>;
const contacts = contactsStore as jest.Mocked<typeof contactsStore>;
const people = peopleStore as jest.Mocked<typeof peopleStore>;

const show = (errors: [string, string, string] = ['', '', '']) => {
    recruiting.useRecruiting.mockReturnValue({error: errors[0]} as never);
    contacts.useContacts.mockReturnValue({error: errors[1]} as never);
    people.usePeople.mockReturnValue({error: errors[2]} as never);
    render(<RecruitingMain/>);
};

beforeEach(() => {
    jest.resetAllMocks();
    recruiting.loadRecruiting.mockResolvedValue(undefined as never);
    contacts.loadContacts.mockResolvedValue(undefined as never);
    people.loadPeople.mockResolvedValue(undefined as never);
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    });
});

test('loads all three stores for the team and defaults to Pipeline', () => {
    show();
    expect(recruiting.loadRecruiting).toHaveBeenCalledWith('t');
    expect(contacts.loadContacts).toHaveBeenCalledWith('t');
    expect(people.loadPeople).toHaveBeenCalledWith('t');
    expect(screen.getByRole('heading', {name: 'Recruiting'})).toBeTruthy();
    expect(screen.getAllByRole('tab').map((b) => b.textContent)).toEqual(['Pipeline', 'Vacancies', 'Candidates']);
    expect(screen.getByText('PIPELINE PANEL t')).toBeTruthy();
});

test('switching tabs renders each panel', () => {
    show();
    for (const [tab, panel] of [['Vacancies', 'VACANCIES PANEL'], ['Candidates', 'CANDIDATES PANEL']]) {
        fireEvent.click(screen.getByRole('tab', {name: tab}));
        expect(screen.getByText(panel)).toBeTruthy();
        expect(screen.getByRole('tab', {name: tab}).getAttribute('aria-selected')).toBe('true');
    }
});

test('one banner with the first non-empty error', () => {
    show(['', 'contacts down', 'people down']);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe('contacts down');
});

test('no banner without an error', () => {
    show();
    expect(screen.queryByRole('alert')).toBeNull();
});
