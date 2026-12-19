// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import CustomersTab from './customers_tab';

import * as contacts from '../contacts_store';
import * as crm from '../crm_store';
import * as people from '../people_store';

jest.mock('../contacts_store', () => ({useContacts: jest.fn(), addContact: jest.fn()}));
jest.mock('../crm_store', () => ({
    useCrm: jest.fn(),
    leadsForCustomer: jest.requireActual('../crm_store').leadsForCustomer,
}));
jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    displayName: jest.requireActual('../people_store').displayName,
}));

const org = (id: string, name: string, email = '') => ({id, kind: 'organization', name, email, phone: '555'});
const lead = (id: string, over = {}) => ({id, funnel_id: 'f', stage_id: 's1', customer_id: 'o1', title: id, owner_id: 'u1', status: 'open', ...over});

const show = (orgs: unknown[], leads: unknown[]) => {
    (contacts.useContacts as jest.Mock).mockReturnValue({contacts: [...orgs, {id: 'p', kind: 'person', name: 'Pat', email: ''}]});
    (crm.useCrm as jest.Mock).mockReturnValue({funnels: [{id: 'f', name: 'Sales', stages: [{id: 's1', name: 'New'}]}], leads});
    (people.usePeople as jest.Mock).mockReturnValue({users: [{id: 'u1', username: 'ann', first_name: 'Ann', last_name: 'Lee', nickname: ''}]});
    render(<CustomersTab teamId='t'/>);
};

test('empty state', () => {
    show([], []);
    expect(screen.getByText('No customers yet.')).toBeTruthy();
});

test('lists organizations only, searches, counts open leads', () => {
    show([org('o1', 'Acme', 'a@x.io'), org('o2', 'Zed')], [lead('L1'), lead('L2', {status: 'won'})]);
    expect(screen.queryByText('Pat')).toBeNull();
    expect(screen.getByText('1')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search customers'), {target: {value: 'A@X'}});
    expect(screen.queryByText('Zed')).toBeNull();
});

test('selecting a customer shows its leads', () => {
    show([org('o1', 'Acme')], [lead('L1')]);
    fireEvent.keyDown(screen.getByText('Acme').closest('tr') as Element, {key: 'Enter'});
    expect(screen.getByText('Sales')).toBeTruthy();
    expect(screen.getByText('New')).toBeTruthy();
    expect(screen.getByText('Ann Lee')).toBeTruthy();
});

test('no leads message', () => {
    show([org('o1', 'Acme')], []);
    fireEvent.click(screen.getByText('Acme'));
    expect(screen.getByText('No leads for this customer.')).toBeTruthy();
});
