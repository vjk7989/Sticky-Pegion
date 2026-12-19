// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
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

const contact = (id: string, over: Partial<Contact> = {}): Contact => ({id, team_id: 't', kind: 'person', name: id, organization_id: '', title: '', email: '', phone: '', location: '', notes: '', created_by: 'someone-else', create_at: 1, update_at: 1, ...over});

const ACME = contact('org1', {kind: 'organization', name: 'Acme Corp', email: 'hello@acme.io'});
const GLOBEX = contact('org2', {kind: 'organization', name: 'Globex'});
const ANN = contact('p1', {name: 'Ann Lee', organization_id: 'org1', title: 'CTO', email: 'ann@x.io', phone: '555-1234', location: 'Oslo', notes: 'likes tea'});
const BOB = contact('p2', {name: 'Bob Ray', organization_id: 'missing-org', title: 'Buyer'});
const sample = () => [ACME, GLOBEX, ANN, BOB];

let team = 't';
let listeners: Array<() => void> = [];

function show(contacts: Contact[], loading = false) {
    team = 't';
    listeners = [];
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: team, teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: (l: () => void) => {
            listeners.push(l);
            return () => {
                listeners = listeners.filter((x) => x !== l);
            };
        },
    });
    mocked.useContacts.mockReturnValue({teamId: 't', contacts, loading, error: ''});
    return render(<ExternalContactsTab/>);
}

const names = () => Array.from(document.querySelectorAll('tbody tr')).map((tr) => tr.querySelectorAll('td')[1].textContent);
const rowCells = (name: string) => {
    const tr = Array.from(document.querySelectorAll('tbody tr')).find((r) => r.querySelectorAll('td')[1].textContent === name);
    if (!tr) {
        throw new Error(`row ${name} not found`);
    }
    return tr.querySelectorAll('td');
};
const search = (v: string) => fireEvent.change(screen.getByLabelText('Search contacts'), {target: {value: v}});
const kind = (v: string) => fireEvent.change(screen.getByRole('combobox', {name: 'Kind'}), {target: {value: v}});
const dialog = () => within(screen.getByRole('dialog'));

beforeEach(() => {
    jest.resetAllMocks();
    mocked.addContact.mockResolvedValue(undefined as never);
    mocked.editContact.mockResolvedValue(undefined as never);
    mocked.removeContact.mockResolvedValue(undefined as never);
});

describe('loading per team', () => {
    test('loads once for the team and again only when the team changes', () => {
        const r = show(sample());
        expect(mocked.loadContacts.mock.calls).toEqual([['t']]);
        r.rerender(<ExternalContactsTab/>);
        expect(mocked.loadContacts).toHaveBeenCalledTimes(1);
        act(() => {
            team = 't2';
            listeners.forEach((l) => l());
        });
        expect(mocked.loadContacts.mock.calls).toEqual([['t'], ['t2']]);
    });

    test('no team id loads nothing', () => {
        setHostStore({getState: () => ({entities: {teams: {currentTeamId: '', teams: {}}}}), subscribe: () => () => {}});
        mocked.useContacts.mockReturnValue({teamId: '', contacts: [], loading: false, error: ''});
        render(<ExternalContactsTab/>);
        expect(mocked.loadContacts).not.toHaveBeenCalled();
    });
});

describe('kind filter', () => {
    test('All, People and Organizations', () => {
        show(sample());
        expect(names()).toEqual(['Acme Corp', 'Globex', 'Ann Lee', 'Bob Ray']);
        kind('person');
        expect(names()).toEqual(['Ann Lee', 'Bob Ray']);
        kind('organization');
        expect(names()).toEqual(['Acme Corp', 'Globex']);
        kind('all');
        expect(names()).toHaveLength(4);
    });

    test('filter and search combine; no match says "No contacts found."', () => {
        show(sample());
        kind('organization');
        search('ann');
        expect(names()).toEqual([]);
        expect(screen.getByText('No contacts found.')).toBeTruthy();
        expect(screen.queryByText('No contacts yet.')).toBeNull();
    });
});

describe('search', () => {
    test('matches name case-insensitively', () => {
        show(sample());
        search('BOB RAY');
        expect(names()).toEqual(['Bob Ray']);
    });

    test('matches organization name of a person and the organization itself', () => {
        show(sample());
        search('acme');
        expect(names()).toEqual(['Acme Corp', 'Ann Lee']);
    });

    test('matches title', () => {
        show(sample());
        search('bUyEr');
        expect(names()).toEqual(['Bob Ray']);
    });

    test('matches email', () => {
        show(sample());
        search('ANN@X');
        expect(names()).toEqual(['Ann Lee']);
    });

    test('does not match phone, location, notes or an unknown organization id', () => {
        show(sample());
        for (const term of ['555-1234', 'oslo', 'tea', 'missing-org', 'org1']) {
            search(term);
            expect(names()).toEqual([]);
        }
    });

    test('surrounding whitespace is ignored and a blank term shows all', () => {
        show(sample());
        search('  globex  ');
        expect(names()).toEqual(['Globex']);
        search('   ');
        expect(names()).toHaveLength(4);
    });
});

describe('row cells', () => {
    test('icon by kind', () => {
        show(sample());
        expect(rowCells('Acme Corp')[0].querySelector('.icon-office-building-outline')).not.toBeNull();
        expect(rowCells('Acme Corp')[0].querySelector('.icon-account-outline')).toBeNull();
        expect(rowCells('Ann Lee')[0].querySelector('.icon-account-outline')).not.toBeNull();
        expect(rowCells('Ann Lee')[0].querySelector('.icon-office-building-outline')).toBeNull();
    });

    test('organization name by id, empty when unknown or unset', () => {
        show(sample());
        expect(rowCells('Ann Lee')[2].textContent).toBe('Acme Corp');
        expect(rowCells('Bob Ray')[2].textContent).toBe('');
        expect(rowCells('Globex')[2].textContent).toBe('');
    });

    test('a person id used as organization_id does not resolve', () => {
        show([ANN, contact('p3', {name: 'Cy', organization_id: 'p1'})]);
        expect(rowCells('Cy')[2].textContent).toBe('');
    });

    test('mailto only when an email exists', () => {
        show(sample());
        expect(rowCells('Ann Lee')[4].querySelector('a')?.getAttribute('href')).toBe('mailto:ann@x.io');
        expect(rowCells('Acme Corp')[4].querySelector('a')?.getAttribute('href')).toBe('mailto:hello@acme.io');
        expect(rowCells('Bob Ray')[4].querySelector('a')).toBeNull();
        expect(rowCells('Bob Ray')[4].textContent).toBe('');
        expect(rowCells('Globex')[4].querySelector('a')).toBeNull();
    });
});

describe('New dialog', () => {
    test('kind is a required select and organization options are only organizations', () => {
        show(sample());
        fireEvent.click(screen.getByText('New'));
        const k = dialog().getByLabelText('Kind') as HTMLSelectElement;
        expect(k.tagName).toBe('SELECT');
        expect(k.required).toBe(true);
        expect(Array.from(k.options).map((o) => o.value)).toEqual(['person', 'organization']);
        const org = dialog().getByLabelText('Organization') as HTMLSelectElement;
        expect(Array.from(org.options).map((o) => `${o.value}:${o.textContent}`)).toEqual([':None', 'org1:Acme Corp', 'org2:Globex']);
    });

    test('person submit sends every field', async () => {
        show(sample());
        fireEvent.click(screen.getByText('New'));
        const d = dialog();
        fireEvent.change(d.getByLabelText('Name'), {target: {value: 'Zed'}});
        fireEvent.change(d.getByLabelText('Organization'), {target: {value: 'org2'}});
        fireEvent.change(d.getByLabelText('Title'), {target: {value: 'T'}});
        fireEvent.change(d.getByLabelText('Email'), {target: {value: 'z@z.z'}});
        fireEvent.change(d.getByLabelText('Phone'), {target: {value: '1'}});
        fireEvent.change(d.getByLabelText('Location'), {target: {value: 'L'}});
        fireEvent.change(d.getByLabelText('Notes'), {target: {value: 'N'}});
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(mocked.addContact).toHaveBeenCalledTimes(1));
        expect(mocked.addContact).toHaveBeenCalledWith({kind: 'person', name: 'Zed', organization_id: 'org2', title: 'T', email: 'z@z.z', phone: '1', location: 'L', notes: 'N'});
    });

    test('organization submit never carries an organization_id', async () => {
        show(sample());
        fireEvent.click(screen.getByText('New'));
        const d = dialog();
        fireEvent.change(d.getByLabelText('Organization'), {target: {value: 'org1'}});
        fireEvent.change(d.getByLabelText('Kind'), {target: {value: 'organization'}});
        fireEvent.change(d.getByLabelText('Name'), {target: {value: 'Initech'}});
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(mocked.addContact).toHaveBeenCalledTimes(1));
        expect(mocked.addContact.mock.calls[0][0]).toMatchObject({kind: 'organization', name: 'Initech', organization_id: ''});
    });

    test('a blank name blocks submit', () => {
        show(sample());
        fireEvent.click(screen.getByText('New'));
        fireEvent.change(dialog().getByLabelText('Name'), {target: {value: '   '}});
        fireEvent.click(dialog().getByText('Create'));
        expect(mocked.addContact).not.toHaveBeenCalled();
    });
});

describe('Edit dialog', () => {
    test('person: no kind field, organization field present, submit sends editContact(id, patch)', async () => {
        show(sample());
        fireEvent.click(screen.getByLabelText('Edit Ann Lee'));
        const d = dialog();
        expect(d.queryByLabelText('Kind')).toBeNull();
        expect((d.getByLabelText('Organization') as HTMLSelectElement).value).toBe('org1');
        fireEvent.change(d.getByLabelText('Organization'), {target: {value: ''}});
        fireEvent.change(d.getByLabelText('Phone'), {target: {value: '999'}});
        fireEvent.click(d.getByText('Save'));
        await waitFor(() => expect(mocked.editContact).toHaveBeenCalledTimes(1));
        expect(mocked.editContact).toHaveBeenCalledWith('p1', {name: 'Ann Lee', organization_id: '', title: 'CTO', email: 'ann@x.io', phone: '999', location: 'Oslo', notes: 'likes tea'});
    });

    test('organization: no kind and no organization field, patch has no organization_id', async () => {
        show(sample());
        fireEvent.click(screen.getByLabelText('Edit Acme Corp'));
        const d = dialog();
        expect(d.queryByLabelText('Kind')).toBeNull();
        expect(d.queryByLabelText('Organization')).toBeNull();
        fireEvent.change(d.getByLabelText('Name'), {target: {value: 'Acme Inc'}});
        fireEvent.click(d.getByText('Save'));
        await waitFor(() => expect(mocked.editContact).toHaveBeenCalledTimes(1));
        const [id, patch] = mocked.editContact.mock.calls[0];
        expect(id).toBe('org1');
        expect(patch).not.toHaveProperty('organization_id');
        expect(patch).not.toHaveProperty('kind');
        expect(patch).toEqual({name: 'Acme Inc', title: '', email: 'hello@acme.io', phone: '', location: '', notes: ''});
    });

    test('edit organization options exclude persons', () => {
        show(sample());
        fireEvent.click(screen.getByLabelText('Edit Bob Ray'));
        const opts = Array.from((dialog().getByLabelText('Organization') as HTMLSelectElement).options).map((o) => o.value);
        expect(opts).toEqual(['', 'org1', 'org2']);
    });
});

describe('delete', () => {
    test('cancel restores the Delete button and calls nothing', () => {
        show(sample());
        fireEvent.click(screen.getByLabelText('Delete Bob Ray'));
        expect(screen.getByText('Delete "Bob Ray"?')).toBeTruthy();
        fireEvent.click(screen.getByLabelText('Cancel delete'));
        expect(mocked.removeContact).not.toHaveBeenCalled();
        expect(screen.queryByLabelText('Confirm delete Bob Ray')).toBeNull();
        expect(screen.getByLabelText('Delete Bob Ray')).toBeTruthy();
    });

    test('confirm calls removeContact with the id and closes the confirm', async () => {
        show(sample());
        fireEvent.click(screen.getByLabelText('Delete Acme Corp'));
        fireEvent.click(screen.getByLabelText('Confirm delete Acme Corp'));
        await waitFor(() => expect(mocked.removeContact).toHaveBeenCalledWith('org1'));
        await waitFor(() => expect(screen.queryByLabelText('Confirm delete Acme Corp')).toBeNull());
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('only one row is in confirm mode at a time', () => {
        show(sample());
        fireEvent.click(screen.getByLabelText('Delete Bob Ray'));
        fireEvent.click(screen.getByLabelText('Delete Ann Lee'));
        expect(screen.queryByLabelText('Confirm delete Bob Ray')).toBeNull();
        expect(screen.getByLabelText('Confirm delete Ann Lee')).toBeTruthy();
    });

    test('a non-Error reject shows a generic ErrorBanner', async () => {
        mocked.removeContact.mockRejectedValueOnce('x');
        show(sample());
        fireEvent.click(screen.getByLabelText('Delete Bob Ray'));
        fireEvent.click(screen.getByLabelText('Confirm delete Bob Ray'));
        expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong');
    });

    test('a later successful delete clears the previous error', async () => {
        mocked.removeContact.mockRejectedValueOnce(new Error('nope'));
        show(sample());
        fireEvent.click(screen.getByLabelText('Delete Bob Ray'));
        fireEvent.click(screen.getByLabelText('Confirm delete Bob Ray'));
        await screen.findByRole('alert');
        fireEvent.click(screen.getByLabelText('Delete Bob Ray'));
        fireEvent.click(screen.getByLabelText('Confirm delete Bob Ray'));
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });
});

describe('empty, loading and permissions', () => {
    test('no contacts says "No contacts yet." even with a search term', () => {
        show([]);
        search('anything');
        expect(screen.getByText('No contacts yet.')).toBeTruthy();
        expect(screen.queryByText('No contacts found.')).toBeNull();
    });

    test('loading with no contacts shows Loading and no empty text', () => {
        show([], true);
        expect(screen.getByText('Loading…')).toBeTruthy();
        expect(screen.queryByText('No contacts yet.')).toBeNull();
    });

    test('loading with contacts still shows the table', () => {
        show(sample(), true);
        expect(screen.queryByText('Loading…')).toBeNull();
        expect(names()).toHaveLength(4);
    });

    test('any member sees New, Edit and Delete on rows created by others', () => {
        show(sample());
        expect(screen.getByText('New')).toBeTruthy();
        for (const c of sample()) {
            expect(screen.getByLabelText(`Edit ${c.name}`)).toBeTruthy();
            expect(screen.getByLabelText(`Delete ${c.name}`)).toBeTruthy();
        }
    });
});

describe('static rules', () => {
    const src = fs.readFileSync(path.join(__dirname, 'external_contacts_tab.tsx'), 'utf8');

    test('no sp.errorText', () => {
        expect(src.includes('sp.errorText')).toBe(false);
    });

    test('no toLocale*String', () => {
        expect((/toLocale\w*String/).test(src)).toBe(false);
    });
});
