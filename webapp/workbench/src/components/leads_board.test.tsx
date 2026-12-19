// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import LeadsBoard from './leads_board';
import {setHostStore} from './tracker_main';

import * as contacts from '../contacts_store';
import * as crm from '../crm_store';
import * as people from '../people_store';
import type {Funnel, Lead} from '../types';

jest.mock('../crm_store', () => ({
    useCrm: jest.fn(),
    moveLead: jest.fn(),
    addLead: jest.fn(),
    editLead: jest.fn(),
    removeLead: jest.fn(),
    leadColumns: jest.requireActual('../crm_store').leadColumns,
}));
jest.mock('../contacts_store', () => ({useContacts: jest.fn()}));
jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    displayName: jest.requireActual('../people_store').displayName,
}));
const mCrm = crm as jest.Mocked<typeof crm>;

const funnel: Funnel = {id: 'f', team_id: 't', name: 'Sales', created_by: 'u', create_at: 1, update_at: 1, stages: [{id: 's1', funnel_id: 'f', name: 'New', position: 0}, {id: 's2', funnel_id: 'f', name: 'Talk', position: 1}] as Funnel['stages']};
const lead = (id: string, over: Partial<Lead> = {}): Lead => ({id, team_id: 't', funnel_id: 'f', stage_id: 's1', customer_id: '', title: id, owner_id: 'u1', status: 'open', created_by: 'u', create_at: 1, update_at: 1, ...over});

const show = (funnels: Funnel[], leads: Lead[]) => {
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    });
    mCrm.useCrm.mockReturnValue({teamId: 't', funnels, leads, loading: false, error: ''});
    (contacts.useContacts as jest.Mock).mockReturnValue({contacts: [{id: 'o1', kind: 'organization', name: 'Acme'}], loading: false});
    (people.usePeople as jest.Mock).mockReturnValue({users: [{id: 'u1', username: 'ann', first_name: 'Ann', last_name: 'Lee', nickname: ''}]});
    render(<LeadsBoard teamId='t'/>);
};

beforeEach(() => {
    jest.clearAllMocks();
    mCrm.removeLead.mockResolvedValue(undefined as never);
});

test('empty state without funnels', () => {
    show([], []);
    expect(screen.getByText('No funnels yet. Create one in the Funnels tab.')).toBeTruthy();
});

test('renders columns with counts, customer, owner, and filters by status', () => {
    show([funnel], [lead('A', {customer_id: 'o1'}), lead('B', {status: 'won'})]);
    expect(screen.getByText('A')).toBeTruthy();
    expect(screen.getByText('Acme')).toBeTruthy();
    expect(screen.getByText('Ann Lee')).toBeTruthy();
    expect(screen.queryByText('B')).toBeNull();
    fireEvent.change(screen.getByLabelText('Status'), {target: {value: 'all'}});
    expect(screen.getByText('B')).toBeTruthy();
    expect(screen.getByText('No customer')).toBeTruthy();
});

test('drop on a column moves the lead', () => {
    show([funnel], [lead('A')]);
    const data: Record<string, string> = {};
    const dataTransfer = {setData: (k: string, v: string) => {
        data[k] = v;
    },
    getData: (k: string) => data[k],
    types: []};
    fireEvent.dragStart(screen.getByText('A'), {dataTransfer});
    fireEvent.drop(screen.getByLabelText('Talk'), {dataTransfer});
    expect(mCrm.moveLead).toHaveBeenCalledWith('A', 's2');
});

test('card opens edit dialog and delete asks to confirm', async () => {
    show([funnel], [lead('A')]);
    fireEvent.click(screen.getByText('A'));
    fireEvent.click(screen.getByLabelText('Delete A'));
    expect(mCrm.removeLead).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Confirm delete A'));
    await waitFor(() => expect(mCrm.removeLead).toHaveBeenCalledWith('A'));
    await waitFor(() => expect(screen.queryByLabelText('Delete A')).toBeNull());
});

test('edit dialog keeps an owner who is not in the team users list', async () => {
    show([funnel], [lead('A', {owner_id: 'gone'})]);
    mCrm.editLead.mockResolvedValue(undefined as never);
    fireEvent.click(screen.getByText('A'));
    expect((screen.getByLabelText('Owner') as HTMLSelectElement).value).toBe('gone');
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(mCrm.editLead).toHaveBeenCalledWith('A', expect.objectContaining({owner_id: 'gone'})));
});
