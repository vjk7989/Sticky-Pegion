// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import * as api from './client';
import type {DriveListing} from './types';

export type DriveState = {
    teamId: string;
    folderId: string;
    listing: DriveListing | null;
    loading: boolean;
    error: string;
};

let state: DriveState = {teamId: '', folderId: '', listing: null, loading: false, error: ''};
const listeners = new Set<() => void>();
let generation = 0; // bumped by every fetch; results of older fetches are dropped

function set(patch: Partial<DriveState>) {
    state = {...state, ...patch};
    listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getDriveState = () => state;

export const useDrive = () => useSyncExternalStore(subscribe, getDriveState);

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Request failed');

async function fetchListing() {
    generation += 1;
    const mine = generation;
    const {teamId, folderId} = state;
    try {
        const listing = await api.getDrive(teamId, folderId);
        if (mine === generation) {
            set({listing, loading: false});
        }
    } catch (err) {
        if (mine === generation) {
            set({loading: false, error: errorText(err)});
        }
    }
}

export async function openFolder(teamId: string, folderId: string) {
    set({teamId, folderId, loading: true, error: ''});
    await fetchListing();
}

async function mutate(fn: (teamId: string, folderId: string) => Promise<unknown>) {
    const {teamId, folderId} = state;
    try {
        await fn(teamId, folderId);
    } catch (err) {
        set({error: errorText(err)});
        throw err;
    }
    await fetchListing();
}

export const createFolder = (name: string) => mutate((t, f) => api.createDriveFolder(t, name, f));

export async function uploadFiles(files: File[]) {
    const {teamId, folderId} = state;
    try {
        await files.reduce((prev, file) => prev.then(() => api.uploadDriveFile(teamId, folderId, file)), Promise.resolve<unknown>(undefined));
    } catch (err) {
        set({error: errorText(err)});
        await fetchListing();
        throw err;
    }
    await fetchListing();
}

export const renameItem = (kind: 'folder' | 'file', id: string, name: string) => mutate(() => (kind === 'folder' ? api.patchDriveFolder(id, {name}) : api.patchDriveFile(id, {name})));

export const moveItem = (kind: 'folder' | 'file', id: string, targetFolderId: string) => mutate(() => (kind === 'folder' ? api.patchDriveFolder(id, {parent_id: targetFolderId}) : api.patchDriveFile(id, {folder_id: targetFolderId})));

export const deleteItem = (kind: 'folder' | 'file', id: string) => mutate(() => (kind === 'folder' ? api.deleteDriveFolder(id) : api.deleteDriveFile(id)));
