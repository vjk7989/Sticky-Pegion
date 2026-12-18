// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import {createFolder, getDriveState, openFolder} from './drive_store';
import type {DriveListing} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    getDrive: jest.fn(),
    createDriveFolder: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const listing = (name: string): DriveListing => ({folder: null, path: [], folders: [{id: name, name} as never], files: []});

test('open fetches the listing', async () => {
    mocked.getDrive.mockResolvedValue(listing('a'));
    await openFolder('t1', '');
    expect(mocked.getDrive).toHaveBeenCalledWith('t1', '');
    expect(getDriveState()).toMatchObject({teamId: 't1', folderId: '', loading: false, error: '', listing: listing('a')});
});

test('create reloads the listing', async () => {
    mocked.getDrive.mockResolvedValue(listing('a'));
    await openFolder('t1', 'f1');
    mocked.createDriveFolder.mockResolvedValue({} as never);
    mocked.getDrive.mockResolvedValue(listing('b'));
    await createFolder('new');
    expect(mocked.createDriveFolder).toHaveBeenCalledWith('t1', 'new', 'f1');
    expect(getDriveState().listing).toEqual(listing('b'));
});

test('a failure sets error and rejects', async () => {
    mocked.getDrive.mockResolvedValue(listing('a'));
    await openFolder('t1', '');
    const err = new client.ApiError('name taken', 409);
    mocked.createDriveFolder.mockRejectedValue(err);
    await expect(createFolder('x')).rejects.toBe(err);
    expect(getDriveState().error).toBe('name taken');
});

test('a stale response is dropped', async () => {
    let resolveOld!: (l: DriveListing) => void;
    mocked.getDrive.mockReturnValueOnce(new Promise((r) => {
        resolveOld = r;
    }));
    const first = openFolder('t1', 'old');
    mocked.getDrive.mockResolvedValueOnce(listing('new'));
    await openFolder('t1', 'new');
    resolveOld(listing('old'));
    await first;
    expect(getDriveState().folderId).toBe('new');
    expect(getDriveState().listing).toEqual(listing('new'));
});
