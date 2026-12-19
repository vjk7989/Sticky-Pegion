// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {addContact, editContact, getContactsState, loadContacts, removeContact} from './contacts_store';
import type {Contact} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const contact = (id: string): Contact => ({id, team_id: 't', kind: 'person', name: id, organization_id: '', title: '', email: '', phone: '', location: '', notes: '', created_by: 'u', create_at: 0, update_at: 0});

test('loadContacts fills state', async () => {
    mocked.listContacts.mockResolvedValue([contact('a')]);
    await loadContacts('t1');
    expect(getContactsState().teamId).toBe('t1');
    expect(getContactsState().contacts.map((c) => c.id)).toEqual(['a']);
    expect(getContactsState().loading).toBe(false);
});

test('stale team response is ignored and team switch clears data', async () => {
    let release: (v: Contact[]) => void = () => undefined;
    mocked.listContacts.mockReturnValueOnce(new Promise((r) => {
        release = r;
    }));
    const first = loadContacts('slow');
    expect(getContactsState().contacts).toEqual([]);
    mocked.listContacts.mockResolvedValue([contact('fast')]);
    await loadContacts('fast');
    release([contact('stale')]);
    await first;
    expect(getContactsState().teamId).toBe('fast');
    expect(getContactsState().contacts.map((c) => c.id)).toEqual(['fast']);
});

test('mutations call the client then reload', async () => {
    mocked.listContacts.mockResolvedValue([contact('a')]);
    await loadContacts('t2');
    mocked.createContact.mockResolvedValue(contact('b'));
    mocked.patchContact.mockResolvedValue(contact('a'));
    mocked.deleteContact.mockResolvedValue(undefined);
    mocked.listContacts.mockClear();
    await addContact({kind: 'person', name: 'b'} as never);
    expect(mocked.createContact).toHaveBeenCalledWith('t2', expect.objectContaining({name: 'b'}));
    await editContact('a', {title: 'x'});
    expect(mocked.patchContact).toHaveBeenCalledWith('a', {title: 'x'});
    await removeContact('a');
    expect(mocked.deleteContact).toHaveBeenCalledWith('a');
    expect(mocked.listContacts).toHaveBeenCalledTimes(3);
});

test('rejected mutation sets error, rethrows, keeps contacts', async () => {
    mocked.listContacts.mockResolvedValue([contact('a')]);
    await loadContacts('t3');
    mocked.deleteContact.mockRejectedValueOnce(new Error('nope'));
    await expect(removeContact('a')).rejects.toThrow('nope');
    expect(getContactsState().error).toBe('nope');
    expect(getContactsState().contacts.map((c) => c.id)).toEqual(['a']);
});

test('load error keeps data', async () => {
    mocked.listContacts.mockResolvedValue([contact('a')]);
    await loadContacts('t4');
    mocked.listContacts.mockRejectedValueOnce(new Error('boom'));
    await loadContacts('t4');
    expect(getContactsState().error).toBe('boom');
    expect(getContactsState().contacts).toHaveLength(1);
});
