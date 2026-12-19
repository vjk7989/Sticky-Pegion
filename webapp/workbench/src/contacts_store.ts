// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import * as api from './client';
import type {Contact, ContactInput, ContactPatch} from './types';

export type ContactsState = {
    teamId: string;
    contacts: Contact[];
    loading: boolean;
    error: string;
};

let state: ContactsState = {teamId: '', contacts: [], loading: false, error: ''};
const listeners = new Set<() => void>();
let generation = 0; // bumped by every load; results of older loads are dropped

function set(patch: Partial<ContactsState>) {
    state = {...state, ...patch};
    listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getContactsState = () => state;

export const useContacts = () => useSyncExternalStore(subscribe, getContactsState);

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Request failed');

async function fetchAll() {
    generation += 1;
    const mine = generation;
    try {
        const contacts = await api.listContacts(state.teamId);
        if (mine === generation) {
            set({contacts, loading: false, error: ''});
        }
    } catch (err) {
        if (mine === generation) {
            set({loading: false, error: errorText(err)});
        }
    }
}

export async function loadContacts(teamId: string) {
    if (teamId === state.teamId) {
        set({loading: true, error: ''});
    } else {
        set({teamId, contacts: [], loading: true, error: ''});
    }
    await fetchAll();
}

async function mutate(fn: (teamId: string) => Promise<unknown>) {
    try {
        await fn(state.teamId);
    } catch (err) {
        set({error: errorText(err)});
        throw err;
    }
    await fetchAll();
}

export const addContact = (input: ContactInput) => mutate((t) => api.createContact(t, input));

export const editContact = (id: string, patch: ContactPatch) => mutate(() => api.patchContact(id, patch));

export const removeContact = (id: string) => mutate(() => api.deleteContact(id));
