// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, render} from '@testing-library/react';
import React from 'react';

import * as api from './client';
import {addContact, editContact, getContactsState, loadContacts, removeContact, useContacts} from './contacts_store';
import type {Contact, ContactInput} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

type Deferred<T> = {promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void};
const deferred = <T>(): Deferred<T> => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const contact = (id: string, team = 't'): Contact => ({id, team_id: team, kind: 'person', name: id, organization_id: '', title: '', email: '', phone: '', location: '', notes: '', created_by: 'u', create_at: 0, update_at: 0});
const input: ContactInput = {kind: 'organization', name: 'Acme', organization_id: '', title: '', email: 'a@acme.test', phone: '', location: '', notes: ''};
const ids = () => getContactsState().contacts.map((c) => c.id);

// The store is a module singleton: each test uses its own team id and starts from a loaded team.
let seq = 0;
const freshTeam = async (contacts: Contact[] = [contact('a')]) => {
    seq += 1;
    const team = `team${seq}`;
    mocked.listContacts.mockResolvedValueOnce(contacts);
    await loadContacts(team);
    return team;
};

beforeEach(() => {
    jest.resetAllMocks();
});

describe('H8.11 edge: state shape', () => {
    test('state has exactly teamId, contacts, loading and error', async () => {
        await freshTeam();
        expect(Object.keys(getContactsState()).sort()).toEqual(['contacts', 'error', 'loading', 'teamId']);
    });

    test('loading is true while the list is in flight and false after', async () => {
        const team = await freshTeam();
        const d = deferred<Contact[]>();
        mocked.listContacts.mockReturnValueOnce(d.promise);
        const p = loadContacts(team);
        expect(getContactsState().loading).toBe(true);
        d.resolve([contact('b')]);
        await p;
        expect(getContactsState().loading).toBe(false);
        expect(ids()).toEqual(['b']);
    });

    test('an empty list replaces existing contacts', async () => {
        const team = await freshTeam([contact('a'), contact('b')]);
        mocked.listContacts.mockResolvedValueOnce([]);
        await loadContacts(team);
        expect(getContactsState().contacts).toEqual([]);
    });
});

describe('H8.11 edge: loadContacts races', () => {
    test('same team, out of order: the older response landing last is ignored', async () => {
        const team = await freshTeam();
        const older = deferred<Contact[]>();
        const newer = deferred<Contact[]>();
        mocked.listContacts.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
        const p1 = loadContacts(team);
        const p2 = loadContacts(team);
        newer.resolve([contact('new')]);
        await p2;
        older.resolve([contact('old')]);
        await p1;
        expect(ids()).toEqual(['new']);
        expect(getContactsState().loading).toBe(false);
    });

    test('A, B, A: only the last request for A wins, middle B is dropped', async () => {
        await freshTeam();
        const a1 = deferred<Contact[]>();
        const b = deferred<Contact[]>();
        const a2 = deferred<Contact[]>();
        mocked.listContacts.mockReturnValueOnce(a1.promise).mockReturnValueOnce(b.promise).mockReturnValueOnce(a2.promise);
        const p1 = loadContacts('raceA');
        const p2 = loadContacts('raceB');
        const p3 = loadContacts('raceA');
        expect(getContactsState().teamId).toBe('raceA');
        a2.resolve([contact('a2')]);
        b.resolve([contact('b')]);
        a1.resolve([contact('a1')]);
        await Promise.all([p1, p2, p3]);
        expect(getContactsState().teamId).toBe('raceA');
        expect(ids()).toEqual(['a2']);
    });

    test('a stale error from the previous team does not set error on the new team', async () => {
        await freshTeam();
        const slow = deferred<Contact[]>();
        mocked.listContacts.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([contact('x')]);
        const p1 = loadContacts('errOld');
        await loadContacts('errNew');
        slow.reject(new Error('old team failed'));
        await p1;
        expect(getContactsState().error).toBe('');
        expect(ids()).toEqual(['x']);
    });

    test('the request goes to the team being loaded', async () => {
        await freshTeam();
        mocked.listContacts.mockResolvedValueOnce([]);
        await loadContacts('targetTeam');
        expect(mocked.listContacts).toHaveBeenLastCalledWith('targetTeam');
    });

    test('switching team clears contacts synchronously, before the response', async () => {
        await freshTeam([contact('a'), contact('b')]);
        const d = deferred<Contact[]>();
        mocked.listContacts.mockReturnValueOnce(d.promise);
        const p = loadContacts('otherTeam');
        expect(getContactsState().teamId).toBe('otherTeam');
        expect(getContactsState().contacts).toEqual([]);
        d.resolve([]);
        await p;
    });

    test('reloading the same team keeps contacts visible while loading', async () => {
        const team = await freshTeam([contact('a')]);
        const d = deferred<Contact[]>();
        mocked.listContacts.mockReturnValueOnce(d.promise);
        const p = loadContacts(team);
        expect(ids()).toEqual(['a']);
        d.resolve([contact('a')]);
        await p;
    });

    test('a load error keeps contacts and clears loading; the next good load clears the error', async () => {
        const team = await freshTeam([contact('a')]);
        mocked.listContacts.mockRejectedValueOnce(new Error('down'));
        await loadContacts(team);
        expect(getContactsState()).toEqual({teamId: team, contacts: [contact('a')], loading: false, error: 'down'});
        mocked.listContacts.mockResolvedValueOnce([contact('b')]);
        await loadContacts(team);
        expect(getContactsState().error).toBe('');
        expect(ids()).toEqual(['b']);
    });

    test('a non-Error rejection gives a generic message', async () => {
        const team = await freshTeam();
        mocked.listContacts.mockRejectedValueOnce('nope');
        await loadContacts(team);
        expect(getContactsState().error).toBe('Request failed');
    });

    test('loading the empty team id after a real team clears the contacts', async () => {
        await freshTeam([contact('a')]);
        mocked.listContacts.mockResolvedValueOnce([]);
        await loadContacts('');
        expect(getContactsState().teamId).toBe('');
        expect(getContactsState().contacts).toEqual([]);
    });
});

describe('H8.11 edge: mutations', () => {
    test('addContact posts the full input to the current team, then reloads that team', async () => {
        const team = await freshTeam();
        mocked.createContact.mockResolvedValueOnce(contact('n'));
        mocked.listContacts.mockResolvedValueOnce([contact('a'), contact('n')]);
        await addContact(input);
        expect(mocked.createContact).toHaveBeenCalledTimes(1);
        expect(mocked.createContact).toHaveBeenCalledWith(team, input);
        expect(mocked.listContacts).toHaveBeenLastCalledWith(team);
        expect(ids()).toEqual(['a', 'n']);
    });

    test('editContact patches by id with the exact patch, then reloads', async () => {
        const team = await freshTeam();
        mocked.patchContact.mockResolvedValueOnce(contact('a'));
        mocked.listContacts.mockResolvedValueOnce([contact('a2')]);
        await editContact('a', {name: 'Renamed', notes: ''});
        expect(mocked.patchContact).toHaveBeenCalledWith('a', {name: 'Renamed', notes: ''});
        expect(mocked.listContacts).toHaveBeenLastCalledWith(team);
        expect(ids()).toEqual(['a2']);
    });

    test('removeContact deletes by id, then reloads', async () => {
        const team = await freshTeam([contact('a'), contact('b')]);
        mocked.deleteContact.mockResolvedValueOnce(undefined);
        mocked.listContacts.mockResolvedValueOnce([contact('b')]);
        await removeContact('a');
        expect(mocked.deleteContact).toHaveBeenCalledWith('a');
        expect(mocked.listContacts).toHaveBeenLastCalledWith(team);
        expect(ids()).toEqual(['b']);
    });

    test('the reload starts only after the client call resolves', async () => {
        await freshTeam();
        const d = deferred<Contact>();
        mocked.createContact.mockReturnValueOnce(d.promise);
        mocked.listContacts.mockResolvedValueOnce([]);
        mocked.listContacts.mockClear();
        const p = addContact(input);
        await Promise.resolve();
        expect(mocked.listContacts).not.toHaveBeenCalled();
        d.resolve(contact('n'));
        await p;
        expect(mocked.listContacts).toHaveBeenCalledTimes(1);
    });

    test.each([
        ['addContact', () => addContact(input), () => mocked.createContact],
        ['editContact', () => editContact('a', {title: 'x'}), () => mocked.patchContact],
        ['removeContact', () => removeContact('a'), () => mocked.deleteContact],
    ] as Array<[string, () => Promise<void>, () => jest.Mock]>)('%s reject: sets error, rethrows the same error, keeps contacts, no reload', async (_n, call, client) => {
        await freshTeam([contact('a'), contact('b')]);
        const err = new Error('forbidden');
        client().mockRejectedValueOnce(err);
        mocked.listContacts.mockClear();
        await expect(call()).rejects.toBe(err);
        expect(getContactsState().error).toBe('forbidden');
        expect(ids()).toEqual(['a', 'b']);
        expect(mocked.listContacts).not.toHaveBeenCalled();
    });

    test('a non-Error rejection is rethrown as-is and gives the generic error', async () => {
        await freshTeam();
        mocked.deleteContact.mockRejectedValueOnce('raw');
        await expect(removeContact('a')).rejects.toBe('raw');
        expect(getContactsState().error).toBe('Request failed');
    });

    // A successful save after a failed one must not leave the old error banner up.
    test('a successful mutation after a failed one clears the error', async () => {
        await freshTeam();
        mocked.patchContact.mockRejectedValueOnce(new Error('first try failed'));
        await expect(editContact('a', {title: 'x'})).rejects.toThrow('first try failed');
        mocked.patchContact.mockResolvedValueOnce(contact('a'));
        mocked.listContacts.mockResolvedValueOnce([contact('a')]);
        await editContact('a', {title: 'x'});
        expect(getContactsState().error).toBe('');
    });

    test('a mutation reload supersedes an in-flight load of the same team', async () => {
        const team = await freshTeam();
        const slow = deferred<Contact[]>();
        mocked.listContacts.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([contact('after-add')]);
        mocked.createContact.mockResolvedValueOnce(contact('n'));
        const load = loadContacts(team);
        await addContact(input);
        slow.resolve([contact('before-add')]);
        await load;
        expect(ids()).toEqual(['after-add']);
    });
});

describe('H8.11 edge: useContacts', () => {
    test('re-renders subscribers on every state change and stops after unmount', async () => {
        const team = await freshTeam([contact('a')]);
        const seen: string[] = [];
        const Probe = () => {
            const s = useContacts();
            seen.push(`${s.loading}:${s.contacts.map((c) => c.id).join(',')}`);
            return null;
        };
        const {unmount} = render(React.createElement(Probe));
        expect(seen[seen.length - 1]).toBe('false:a');
        const d = deferred<Contact[]>();
        mocked.listContacts.mockReturnValueOnce(d.promise);
        let p!: Promise<void>;
        act(() => {
            p = loadContacts(team);
        });
        expect(seen[seen.length - 1]).toBe('true:a');
        await act(async () => {
            d.resolve([contact('a'), contact('b')]);
            await p;
        });
        expect(seen[seen.length - 1]).toBe('false:a,b');
        unmount();
        const count = seen.length;
        mocked.listContacts.mockResolvedValueOnce([]);
        await loadContacts(team);
        expect(seen.length).toBe(count);
    });

    test('two subscribers both see the update', async () => {
        const team = await freshTeam([contact('a')]);
        const last: Record<string, string> = {};
        const Probe = ({name}: {name: string}) => {
            last[name] = useContacts().contacts.map((c) => c.id).join(',');
            return null;
        };
        render(React.createElement(React.Fragment, null, React.createElement(Probe, {name: 'x'}), React.createElement(Probe, {name: 'y'})));
        mocked.listContacts.mockResolvedValueOnce([contact('z')]);
        await act(async () => {
            await loadContacts(team);
        });
        expect(last).toEqual({x: 'z', y: 'z'});
    });
});
