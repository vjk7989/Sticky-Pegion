// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import ExternalContactsTab from './external_contacts_tab';
import {setHostStore} from './tracker_main';

import * as store from '../contacts_store';
import type {Contact} from '../types';

jest.mock('../contacts_store', () => ({
    useContacts: jest.fn(),
    loadContacts: jest.fn(),
    addContact: jest.fn(),
    editContact: jest.fn(),
    removeContact: jest.fn(),
}));
const mocked = store as jest.Mocked<typeof store>;

const contact = (id: string, over: Partial<Contact> = {}): Contact => ({id, team_id: 't', kind: 'person', name: id, organization_id: '', title: '', email: '', phone: '', location: '', notes: '', created_by: 'u', create_at: 1, update_at: 1, ...over});

const show = (contacts: Contact[]) => {
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    });
    mocked.useContacts.mockReturnValue({teamId: 't', contacts, loading: false, error: ''});
    render(<ExternalContactsTab/>);
};

const sample = () => [
    contact('Acme', {kind: 'organization'}),
    contact('Ann', {organization_id: 'Acme', title: 'CTO', email: 'ann@x.io', phone: '555'}),
    contact('Bob'),
];

beforeEach(() => {
    jest.resetAllMocks();
    mocked.addContact.mockResolvedValue(undefined as never);
    mocked.removeContact.mockResolvedValue(undefined as never);
});

test('loads the team and renders rows, icons, org name and mailto link', () => {
    show(sample());
    expect(mocked.loadContacts).toHaveBeenCalledWith('t');
    expect(screen.getByText('Ann')).toBeTruthy();
    expect(screen.getByText('CTO')).toBeTruthy();
    expect(document.querySelectorAll('.icon-office-building-outline')).toHaveLength(1);
    expect(document.querySelectorAll('.icon-account-outline')).toHaveLength(2);
    expect(screen.getByText('ann@x.io').getAttribute('href')).toBe('mailto:ann@x.io');
    expect(document.querySelectorAll('a')).toHaveLength(1);
});

test('empty state', () => {
    show([]);
    expect(screen.getByText('No contacts yet.')).toBeTruthy();
});

test('kind filter', () => {
    show(sample());
    fireEvent.change(screen.getByLabelText('Kind'), {target: {value: 'organization'}});
    expect(screen.queryByText('Ann')).toBeNull();
    expect(screen.getByText('Acme')).toBeTruthy();
});

test('search matches organization name and title case-insensitively', () => {
    show(sample());
    fireEvent.change(screen.getByLabelText('Search contacts'), {target: {value: 'ACME'}});
    expect(screen.getByText('Ann')).toBeTruthy();
    expect(screen.queryByText('Bob')).toBeNull();
    fireEvent.change(screen.getByLabelText('Search contacts'), {target: {value: 'cto'}});
    expect(screen.getByText('Ann')).toBeTruthy();
    expect(screen.queryByText('Bob')).toBeNull();
});

test('New calls addContact', async () => {
    show([]);
    fireEvent.click(screen.getByText('New'));
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Zed'}});
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(mocked.addContact).toHaveBeenCalledWith({kind: 'person', name: 'Zed', organization_id: '', title: '', email: '', phone: '', location: '', notes: ''}));
});

test('delete needs confirm then calls removeContact', async () => {
    show(sample());
    fireEvent.click(screen.getByLabelText('Delete Bob'));
    expect(mocked.removeContact).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Confirm delete Bob'));
    await waitFor(() => expect(mocked.removeContact).toHaveBeenCalledWith('Bob'));
});

test('failed delete shows the error', async () => {
    mocked.removeContact.mockRejectedValueOnce(new Error('nope'));
    show(sample());
    fireEvent.click(screen.getByLabelText('Delete Bob'));
    fireEvent.click(screen.getByLabelText('Confirm delete Bob'));
    expect((await screen.findByRole('alert')).textContent).toBe('nope');
});
