// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, renderHook} from '@testing-library/react';
import * as React from 'react';

import type {DriveListing} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    getDrive: jest.fn(),
    createDriveFolder: jest.fn(),
    uploadDriveFile: jest.fn(),
    patchDriveFolder: jest.fn(),
    patchDriveFile: jest.fn(),
    deleteDriveFolder: jest.fn(),
    deleteDriveFile: jest.fn(),
}));

type ClientModule = typeof import('./client');
type StoreModule = typeof import('./drive_store');

// The store keeps module-level state; load a fresh copy (and a fresh mocked client) per test.
let client: jest.Mocked<ClientModule>;
let store: StoreModule;

beforeEach(() => {
    jest.resetModules();
    jest.doMock('react', () => React); // keep the single React copy that the renderer uses
    client = require('./client') as jest.Mocked<ClientModule>;
    store = require('./drive_store') as StoreModule;
});

const listing = (name: string): DriveListing => ({folder: null, path: [], folders: [{id: name, name} as never], files: []});

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const file = (name: string) => new File(['x'], name);

async function openAt(teamId: string, folderId: string) {
    client.getDrive.mockResolvedValueOnce(listing(`${teamId}/${folderId}`));
    await store.openFolder(teamId, folderId);
}

describe('stale responses', () => {
    test('folder A slow, folder B fast: the final listing is B', async () => {
        const slowA = deferred<DriveListing>();
        client.getDrive.mockReturnValueOnce(slowA.promise);
        const a = store.openFolder('t1', 'A');
        client.getDrive.mockResolvedValueOnce(listing('B'));
        await store.openFolder('t1', 'B');
        slowA.resolve(listing('A'));
        await a;
        expect(store.getDriveState()).toMatchObject({teamId: 't1', folderId: 'B', listing: listing('B'), loading: false, error: ''});
    });

    test('same ordering across a team switch: the new team listing wins', async () => {
        const slow = deferred<DriveListing>();
        client.getDrive.mockReturnValueOnce(slow.promise);
        const first = store.openFolder('t1', 'f');
        client.getDrive.mockResolvedValueOnce(listing('t2'));
        await store.openFolder('t2', 'f');
        slow.resolve(listing('t1'));
        await first;
        expect(client.getDrive).toHaveBeenNthCalledWith(1, 't1', 'f');
        expect(client.getDrive).toHaveBeenNthCalledWith(2, 't2', 'f');
        expect(store.getDriveState()).toMatchObject({teamId: 't2', listing: listing('t2')});
    });

    test('a stale error from an old request does not set error for the new folder', async () => {
        const slow = deferred<DriveListing>();
        client.getDrive.mockReturnValueOnce(slow.promise);
        const first = store.openFolder('t1', 'A');
        client.getDrive.mockResolvedValueOnce(listing('B'));
        await store.openFolder('t1', 'B');
        slow.reject(new client.ApiError('gone', 404));
        await first;
        expect(store.getDriveState()).toMatchObject({folderId: 'B', error: '', listing: listing('B'), loading: false});
    });

    test('loading ends false after the newest request, even when an older one resolves later', async () => {
        const slowA = deferred<DriveListing>();
        const slowB = deferred<DriveListing>();
        client.getDrive.mockReturnValueOnce(slowA.promise).mockReturnValueOnce(slowB.promise);
        const a = store.openFolder('t1', 'A');
        const b = store.openFolder('t1', 'B');
        expect(store.getDriveState().loading).toBe(true);
        slowB.resolve(listing('B'));
        await b;
        expect(store.getDriveState().loading).toBe(false);
        slowA.resolve(listing('A'));
        await a;
        expect(store.getDriveState()).toMatchObject({loading: false, listing: listing('B')});
    });

    test('an older response arriving first does not end loading or show its listing', async () => {
        const slowA = deferred<DriveListing>();
        const slowB = deferred<DriveListing>();
        client.getDrive.mockReturnValueOnce(slowA.promise).mockReturnValueOnce(slowB.promise);
        const a = store.openFolder('t1', 'A');
        const b = store.openFolder('t1', 'B');
        slowA.resolve(listing('A'));
        await a;
        expect(store.getDriveState()).toMatchObject({loading: true, listing: null, folderId: 'B'});
        slowB.resolve(listing('B'));
        await b;
        expect(store.getDriveState()).toMatchObject({loading: false, listing: listing('B')});
    });

    test('a failing fetch for the newest folder sets error and ends loading', async () => {
        client.getDrive.mockRejectedValueOnce(new client.ApiError('forbidden', 403));
        await store.openFolder('t1', 'x');
        expect(store.getDriveState()).toMatchObject({loading: false, error: 'forbidden'});
    });
});

describe('openFolder', () => {
    test('clears a previous error immediately and after the fetch', async () => {
        await openAt('t1', '');
        client.createDriveFolder.mockRejectedValueOnce(new client.ApiError('name taken', 409));
        await expect(store.createFolder('x')).rejects.toBeInstanceOf(client.ApiError);
        expect(store.getDriveState().error).toBe('name taken');

        const pending = deferred<DriveListing>();
        client.getDrive.mockReturnValueOnce(pending.promise);
        const p = store.openFolder('t1', 'f2');
        expect(store.getDriveState()).toMatchObject({error: '', loading: true});
        pending.resolve(listing('f2'));
        await p;
        expect(store.getDriveState().error).toBe('');
    });
});

describe('uploadFiles', () => {
    test('an empty array makes no upload call and sets no error', async () => {
        await openAt('t1', 'f1');
        client.getDrive.mockResolvedValue(listing('f1'));
        await store.uploadFiles([]);
        expect(client.uploadDriveFile).not.toHaveBeenCalled();
        expect(store.getDriveState().error).toBe('');
    });

    test('3 files, second fails: 2 calls in order, third never tried, reload, error set, rejects with the ApiError', async () => {
        await openAt('t1', 'f1');
        const err = new client.ApiError('too large', 413);
        client.uploadDriveFile.mockResolvedValueOnce({} as never).mockRejectedValueOnce(err).mockResolvedValueOnce({} as never);
        client.getDrive.mockResolvedValueOnce(listing('after'));
        const files = [file('a.txt'), file('b.txt'), file('c.txt')];
        const getCallsBefore = client.getDrive.mock.calls.length;

        await expect(store.uploadFiles(files)).rejects.toBe(err);

        expect(client.uploadDriveFile).toHaveBeenCalledTimes(2);
        expect(client.uploadDriveFile.mock.calls[0][2]).toBe(files[0]);
        expect(client.uploadDriveFile.mock.calls[1][2]).toBe(files[1]);
        expect(client.getDrive.mock.calls.length).toBe(getCallsBefore + 1);
        expect(store.getDriveState()).toMatchObject({error: 'too large', listing: listing('after')});
    });

    test('uploads run one at a time (sequential, not parallel)', async () => {
        await openAt('t1', 'f1');
        const first = deferred<never>();
        client.uploadDriveFile.mockReturnValueOnce(first.promise).mockResolvedValueOnce({} as never);
        client.getDrive.mockResolvedValue(listing('f1'));
        const p = store.uploadFiles([file('a'), file('b')]);
        await Promise.resolve();
        await Promise.resolve();
        expect(client.uploadDriveFile).toHaveBeenCalledTimes(1);
        first.resolve({} as never);
        await p;
        expect(client.uploadDriveFile).toHaveBeenCalledTimes(2);
    });

    test('every upload goes to the current team and folder, then reloads', async () => {
        await openAt('t9', 'fold');
        client.uploadDriveFile.mockResolvedValue({} as never);
        client.getDrive.mockResolvedValueOnce(listing('reloaded'));
        await store.uploadFiles([file('a'), file('b'), file('c')]);
        expect(client.uploadDriveFile).toHaveBeenCalledTimes(3);
        for (const call of client.uploadDriveFile.mock.calls) {
            expect(call.slice(0, 2)).toEqual(['t9', 'fold']);
        }
        expect(client.getDrive).toHaveBeenLastCalledWith('t9', 'fold');
        expect(store.getDriveState().listing).toEqual(listing('reloaded'));
    });
});

describe('moveItem', () => {
    test('a folder sends {parent_id} through patchDriveFolder', async () => {
        await openAt('t1', '');
        client.patchDriveFolder.mockResolvedValueOnce({} as never);
        client.getDrive.mockResolvedValueOnce(listing('x'));
        await store.moveItem('folder', 'fo1', 'target');
        expect(client.patchDriveFolder).toHaveBeenCalledWith('fo1', {parent_id: 'target'});
        expect(client.patchDriveFile).not.toHaveBeenCalled();
    });

    test('a file sends {folder_id} through patchDriveFile', async () => {
        await openAt('t1', '');
        client.patchDriveFile.mockResolvedValueOnce({} as never);
        client.getDrive.mockResolvedValueOnce(listing('x'));
        await store.moveItem('file', 'fi1', 'target');
        expect(client.patchDriveFile).toHaveBeenCalledWith('fi1', {folder_id: 'target'});
        expect(client.patchDriveFolder).not.toHaveBeenCalled();
    });

    test('moving to the root sends an empty string, for folders and files', async () => {
        await openAt('t1', 'sub');
        client.patchDriveFolder.mockResolvedValue({} as never);
        client.patchDriveFile.mockResolvedValue({} as never);
        client.getDrive.mockResolvedValue(listing('x'));
        await store.moveItem('folder', 'fo1', '');
        await store.moveItem('file', 'fi1', '');
        expect(client.patchDriveFolder).toHaveBeenCalledWith('fo1', {parent_id: ''});
        expect(client.patchDriveFile).toHaveBeenCalledWith('fi1', {folder_id: ''});
    });
});

describe('renameItem and deleteItem dispatch by kind', () => {
    beforeEach(async () => {
        await openAt('t1', '');
        client.getDrive.mockResolvedValue(listing('x'));
        client.patchDriveFolder.mockResolvedValue({} as never);
        client.patchDriveFile.mockResolvedValue({} as never);
        client.deleteDriveFolder.mockResolvedValue(undefined);
        client.deleteDriveFile.mockResolvedValue(undefined);
    });

    test('rename folder uses patchDriveFolder with {name} only', async () => {
        await store.renameItem('folder', 'fo1', 'New');
        expect(client.patchDriveFolder).toHaveBeenCalledWith('fo1', {name: 'New'});
        expect(client.patchDriveFile).not.toHaveBeenCalled();
    });

    test('rename file uses patchDriveFile with {name} only', async () => {
        await store.renameItem('file', 'fi1', 'new.txt');
        expect(client.patchDriveFile).toHaveBeenCalledWith('fi1', {name: 'new.txt'});
        expect(client.patchDriveFolder).not.toHaveBeenCalled();
    });

    test('delete folder uses deleteDriveFolder', async () => {
        await store.deleteItem('folder', 'fo1');
        expect(client.deleteDriveFolder).toHaveBeenCalledWith('fo1');
        expect(client.deleteDriveFile).not.toHaveBeenCalled();
    });

    test('delete file uses deleteDriveFile', async () => {
        await store.deleteItem('file', 'fi1');
        expect(client.deleteDriveFile).toHaveBeenCalledWith('fi1');
        expect(client.deleteDriveFolder).not.toHaveBeenCalled();
    });

    test('a successful mutation reloads the current folder', async () => {
        const before = client.getDrive.mock.calls.length;
        await store.deleteItem('file', 'fi1');
        expect(client.getDrive.mock.calls.length).toBe(before + 1);
        expect(client.getDrive).toHaveBeenLastCalledWith('t1', '');
    });
});

describe('mutation failure', () => {
    test.each([
        ['createFolder', (s: StoreModule) => s.createFolder('n'), 'createDriveFolder'],
        ['renameItem folder', (s: StoreModule) => s.renameItem('folder', 'a', 'n'), 'patchDriveFolder'],
        ['renameItem file', (s: StoreModule) => s.renameItem('file', 'a', 'n'), 'patchDriveFile'],
        ['moveItem folder', (s: StoreModule) => s.moveItem('folder', 'a', 'b'), 'patchDriveFolder'],
        ['moveItem file', (s: StoreModule) => s.moveItem('file', 'a', 'b'), 'patchDriveFile'],
        ['deleteItem folder', (s: StoreModule) => s.deleteItem('folder', 'a'), 'deleteDriveFolder'],
        ['deleteItem file', (s: StoreModule) => s.deleteItem('file', 'a'), 'deleteDriveFile'],
    ] as const)('%s: sets error, rejects with the same object, does not reload', async (_n, run, fnName) => {
        await openAt('t1', 'f1');
        const err = new client.ApiError('nope', 409);
        (client[fnName] as jest.Mock).mockRejectedValueOnce(err);
        const before = client.getDrive.mock.calls.length;
        const prevListing = store.getDriveState().listing;
        await expect(run(store)).rejects.toBe(err);
        expect(store.getDriveState().error).toBe('nope');
        expect(store.getDriveState().listing).toBe(prevListing);
        expect(client.getDrive.mock.calls.length).toBe(before);
    });

    test('a non-Error rejection still sets a generic error and rejects with the same value', async () => {
        await openAt('t1', '');
        client.deleteDriveFile.mockRejectedValueOnce('boom');
        await expect(store.deleteItem('file', 'x')).rejects.toBe('boom');
        expect(store.getDriveState().error).toBe('Request failed');
    });
});

describe('mutation before any openFolder', () => {
    test('settles without crashing and leaves a sane state', async () => {
        client.createDriveFolder.mockRejectedValueOnce(new client.ApiError('bad team', 400));
        await expect(store.createFolder('x')).rejects.toBeInstanceOf(client.ApiError);
        expect(store.getDriveState()).toMatchObject({teamId: '', listing: null, loading: false, error: 'bad team'});
    });

    test('uploadFiles with no files before openFolder does not throw synchronously', async () => {
        client.getDrive.mockRejectedValueOnce(new client.ApiError('bad team', 400));
        await expect(store.uploadFiles([])).resolves.toBeUndefined();
        expect(client.uploadDriveFile).not.toHaveBeenCalled();
    });
});

describe('useDrive', () => {
    test('re-renders subscribers on state change', async () => {
        const {result, unmount} = renderHook(() => store.useDrive());
        expect(result.current).toMatchObject({teamId: '', folderId: '', listing: null, loading: false, error: ''});

        const pending = deferred<DriveListing>();
        client.getDrive.mockReturnValueOnce(pending.promise);
        let p!: Promise<void>;
        act(() => {
            p = store.openFolder('t1', 'f1');
        });
        expect(result.current).toMatchObject({teamId: 't1', folderId: 'f1', loading: true});

        await act(async () => {
            pending.resolve(listing('f1'));
            await p;
        });
        expect(result.current).toMatchObject({loading: false, listing: listing('f1')});
        expect(result.current).toBe(store.getDriveState());
        unmount();
    });

    test('an unmounted subscriber is not notified', async () => {
        let renders = 0;
        const {unmount} = renderHook(() => {
            renders += 1;
            return store.useDrive();
        });
        unmount();
        const after = renders;
        client.getDrive.mockResolvedValueOnce(listing('z'));
        await store.openFolder('t1', 'z');
        expect(renders).toBe(after);
    });
});
