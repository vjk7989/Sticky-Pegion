// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import CrmMain from './crm_main';
import {setHostStore} from './tracker_main';

import * as contactsStore from '../contacts_store';
import * as crmStore from '../crm_store';
import * as peopleStore from '../people_store';

jest.mock('./leads_board', () => ({teamId}: {teamId: string}) => <div>{`LEADS PANEL ${teamId}`}</div>);
jest.mock('./customers_tab', () => () => <div>{'CUSTOMERS PANEL'}</div>);
jest.mock('./funnels_tab', () => () => <div>{'FUNNELS PANEL'}</div>);
jest.mock('../crm_store', () => ({useCrm: jest.fn(), loadCrm: jest.fn()}));
jest.mock('../contacts_store', () => ({useContacts: jest.fn(), loadContacts: jest.fn()}));
jest.mock('../people_store', () => ({usePeople: jest.fn(), loadPeople: jest.fn()}));
const crm = crmStore as jest.Mocked<typeof crmStore>;
const contacts = contactsStore as jest.Mocked<typeof contactsStore>;
const people = peopleStore as jest.Mocked<typeof peopleStore>;

const show = (errors: [string, string, string] = ['', '', '']) => {
    crm.useCrm.mockReturnValue({error: errors[0]} as never);
    contacts.useContacts.mockReturnValue({error: errors[1]} as never);
    people.usePeople.mockReturnValue({error: errors[2]} as never);
    render(<CrmMain/>);
};

beforeEach(() => {
    jest.resetAllMocks();
    crm.loadCrm.mockResolvedValue(undefined as never);
    contacts.loadContacts.mockResolvedValue(undefined as never);
    people.loadPeople.mockResolvedValue(undefined as never);
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    });
});

test('loads all three stores for the team and defaults to Leads', () => {
    show();
    expect(crm.loadCrm).toHaveBeenCalledWith('t');
    expect(contacts.loadContacts).toHaveBeenCalledWith('t');
    expect(people.loadPeople).toHaveBeenCalledWith('t');
    expect(screen.getByRole('heading', {name: 'CRM'})).toBeTruthy();
    expect(screen.getAllByRole('tab').map((b) => b.textContent)).toEqual(['Leads', 'Customers', 'Funnels']);
    expect(screen.getByText('LEADS PANEL t')).toBeTruthy();
});

test('switching tabs renders each panel', () => {
    show();
    for (const [tab, panel] of [['Customers', 'CUSTOMERS PANEL'], ['Funnels', 'FUNNELS PANEL']]) {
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
