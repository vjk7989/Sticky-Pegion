// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import DriveMoveDialog from './drive_move_dialog';

import * as api from '../client';
import * as store from '../drive_store';
import type {DriveFile, DriveFolder, DriveListing} from '../types';

jest.mock('../client', () => ({getDrive: jest.fn()}));
jest.mock('../drive_store', () => ({moveItem: jest.fn(), useDrive: jest.fn(), openFolder: jest.fn(), createFolder: jest.fn(), uploadFiles: jest.fn(), renameItem: jest.fn(), deleteItem: jest.fn()}));
const getDrive = api.getDrive as jest.Mock;
const moveItem = store.moveItem as jest.Mock;

const folder = (id: string, name: string): DriveFolder => ({id, team_id: 't', parent_id: '', name, created_by: 'u1', create_at: 1, update_at: 1});
const file = (id: string, name: string): DriveFile => ({id, team_id: 't', folder_id: '', name, mime_type: 'text/plain', size: 1, created_by: 'u1', create_at: 1, update_at: 1});
const listing = (folders: DriveFolder[], files: DriveFile[] = [], path: DriveFolder[] = []): DriveListing => ({folder: path[path.length - 1] ?? null, path, folders, files});

type Deferred<T> = {promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void};
const deferred = <T, >(): Deferred<T> => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

// A tree: root holds A (a) and B (b) plus a file; A holds C (c); C is empty.
const A = folder('a', 'Alpha');
const B = folder('b', 'Beta');
const C = folder('c', 'Gamma');
const tree: Record<string, DriveListing> = {
    '': listing([A, B], [file('x1', 'Alpha.txt'), file('x2', 'notes.md')]),
    a: listing([C], [file('x3', 'inner.txt')], [A]),
    b: listing([], [], [B]),
    c: listing([], [file('x4', 'deep.txt')], [A, C]),
};

const onClose = jest.fn();
type Item = {kind: 'folder' | 'file'; id: string; name: string};
const open = (item: Item = {kind: 'file', id: 'x9', name: 'report.pdf'}) => render(
    <DriveMoveDialog
        teamId='t'
        item={item}
        onClose={onClose}
    />,
);

const rows = () => within(screen.getByRole('list'));
const findRow = (name: string) => waitFor(() => rows().getByRole('button', {name}));
const crumbs = () => within(screen.getByRole('navigation', {name: 'Destination path'}));
const crumbNames = () => crumbs().getAllByRole('button').map((b) => b.textContent?.trim());
const rowButtons = () => rows().queryAllByRole('button') as HTMLButtonElement[];
const calledIds = () => getDrive.mock.calls.map((c) => c[1]);
const moveHereButton = () => screen.getByRole('button', {name: 'Move here'}) as HTMLButtonElement;

beforeEach(() => {
    jest.resetAllMocks();
    getDrive.mockImplementation((_t: string, id: string) => Promise.resolve(tree[id]));
    moveItem.mockResolvedValue(undefined);
});

describe('DriveMoveDialog browsing', () => {
    it('shows only folders at root even when the listing has files', async () => {
        open();
        await findRow('Alpha');
        expect(rows().getAllByRole('listitem')).toHaveLength(2);
        expect(rowButtons().map((b) => b.textContent?.trim())).toEqual(['Alpha', 'Beta']);
        expect(screen.queryByText(/Alpha\.txt/)).toBeNull();
        expect(screen.queryByText(/notes\.md/)).toBeNull();
    });

    it('renders an empty list for a folder with no subfolders but files', async () => {
        getDrive.mockImplementation(() => Promise.resolve(listing([], [file('x1', 'only.txt')])));
        open();
        await waitFor(() => expect(screen.getByRole('list')).toBeTruthy());
        expect(rowButtons()).toHaveLength(0);
        expect(screen.queryByText(/only\.txt/)).toBeNull();
        expect(moveHereButton().disabled).toBe(false);
    });

    it('enters nested folders, then a breadcrumb segment and Root load the right ids', async () => {
        open();
        fireEvent.click(await findRow('Alpha'));
        fireEvent.click(await findRow('Gamma'));
        await waitFor(() => expect(crumbNames()).toEqual(['Root', 'Alpha', 'Gamma']));
        fireEvent.click(crumbs().getByRole('button', {name: 'Alpha'}));
        await findRow('Gamma');
        expect(crumbNames()).toEqual(['Root', 'Alpha']);
        fireEvent.click(crumbs().getByRole('button', {name: 'Root'}));
        await findRow('Beta');
        expect(crumbNames()).toEqual(['Root']);
        expect(calledIds()).toEqual(['', 'a', 'c', 'a', '']);
        expect(getDrive.mock.calls.every((c) => c[0] === 't')).toBe(true);
    });

    it('builds the breadcrumb from listing.path, not from the clicks taken', async () => {
        // The server reports a deeper path than the single click that got here.
        getDrive.mockImplementation((_t: string, id: string) => Promise.resolve(id === '' ? listing([C]) : listing([], [], [A, B, C])));
        open();
        expect(crumbNames()).toEqual(['Root']);
        fireEvent.click(await findRow('Gamma'));
        await waitFor(() => expect(crumbNames()).toEqual(['Root', 'Alpha', 'Beta', 'Gamma']));
        fireEvent.click(crumbs().getByRole('button', {name: 'Beta'}));
        await waitFor(() => expect(calledIds()).toEqual(['', 'c', 'b']));
    });
});

describe('DriveMoveDialog self-move guard', () => {
    it('disables the moving folder at every level and it cannot be opened by click or keyboard', async () => {
        // The moving folder 'a' appears at root and (as a listed child) inside 'b'.
        getDrive.mockImplementation((_t: string, id: string) => Promise.resolve(id === 'b' ? listing([A, C], [], [B]) : tree[id]));
        const user = userEvent.setup();
        open({kind: 'folder', id: 'a', name: 'Alpha'});
        const atRoot = await findRow('Alpha') as HTMLButtonElement;
        expect(atRoot.disabled).toBe(true);
        expect((rows().getByRole('button', {name: 'Beta'}) as HTMLButtonElement).disabled).toBe(false);

        await user.click(atRoot);
        fireEvent.click(atRoot);
        atRoot.focus();
        expect(document.activeElement).not.toBe(atRoot);
        await user.keyboard('{Enter}');
        fireEvent.keyDown(atRoot, {key: 'Enter'});
        fireEvent.keyDown(atRoot, {key: ' '});
        expect(calledIds()).not.toContain('a');

        fireEvent.click(rows().getByRole('button', {name: 'Beta'}));
        const nested = await findRow('Alpha') as HTMLButtonElement;
        expect(crumbNames()).toEqual(['Root', 'Beta']);
        expect(nested.disabled).toBe(true);
        expect((rows().getByRole('button', {name: 'Gamma'}) as HTMLButtonElement).disabled).toBe(false);
        await user.click(nested);
        expect(calledIds()).toEqual(['', 'b']);
    });

    it('skips the disabled folder when tabbing', async () => {
        const user = userEvent.setup();
        open({kind: 'folder', id: 'a', name: 'Alpha'});
        const alpha = await findRow('Alpha');
        for (let i = 0; i < 6; i++) {
            // eslint-disable-next-line no-await-in-loop
            await user.tab();
            expect(document.activeElement).not.toBe(alpha);
        }
    });

    it('disables no folder when moving a file, even one whose id matches a folder id', async () => {
        open({kind: 'file', id: 'a', name: 'a'});
        await findRow('Alpha');
        expect(rowButtons().every((b) => !b.disabled)).toBe(true);
        fireEvent.click(rows().getByRole('button', {name: 'Alpha'}));
        await findRow('Gamma');
        expect(rowButtons().every((b) => !b.disabled)).toBe(true);
    });
});

describe('DriveMoveDialog Move here', () => {
    it('moves to root with an empty folder id', async () => {
        open({kind: 'file', id: 'x9', name: 'report.pdf'});
        await findRow('Alpha');
        fireEvent.click(moveHereButton());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(moveItem).toHaveBeenCalledTimes(1);
        expect(moveItem).toHaveBeenCalledWith('file', 'x9', '');
    });

    it('moves into the nested folder being browsed', async () => {
        open({kind: 'folder', id: 'b', name: 'Beta'});
        fireEvent.click(await findRow('Alpha'));
        fireEvent.click(await findRow('Gamma'));
        await waitFor(() => expect(crumbNames()).toEqual(['Root', 'Alpha', 'Gamma']));
        fireEvent.click(moveHereButton());
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(moveItem).toHaveBeenCalledWith('folder', 'b', 'c');
    });

    it('calls onClose exactly once, only after moveItem resolves', async () => {
        const d = deferred<void>();
        moveItem.mockReturnValue(d.promise);
        open();
        await findRow('Alpha');
        fireEvent.click(moveHereButton());
        expect(moveItem).toHaveBeenCalledTimes(1);
        await act(async () => {
            await Promise.resolve();
        });
        expect(onClose).not.toHaveBeenCalled();
        await act(async () => {
            d.resolve();
            await d.promise;
        });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('disables Move here while pending so a double click moves once', async () => {
        const d = deferred<void>();
        moveItem.mockReturnValue(d.promise);
        const user = userEvent.setup();
        open();
        await findRow('Alpha');
        const btn = moveHereButton();
        await user.dblClick(btn);
        fireEvent.click(btn);
        expect(btn.disabled).toBe(true);
        expect(moveItem).toHaveBeenCalledTimes(1);
        await act(async () => {
            d.resolve();
            await d.promise;
        });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('disables Move here while the level is loading', async () => {
        const d = deferred<DriveListing>();
        getDrive.mockReturnValue(d.promise);
        open();
        expect(moveHereButton().disabled).toBe(true);
        fireEvent.click(moveHereButton());
        expect(moveItem).not.toHaveBeenCalled();
        await act(async () => {
            d.resolve(tree['']);
            await d.promise;
        });
        expect(moveHereButton().disabled).toBe(false);
    });

    it('shows a rejection inline, stays open, and a retry succeeds', async () => {
        moveItem.mockRejectedValueOnce(new Error('name taken')).mockResolvedValueOnce(undefined);
        open();
        await findRow('Alpha');
        fireEvent.click(moveHereButton());
        expect((await screen.findByRole('alert')).textContent).toBe('name taken');
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(onClose).not.toHaveBeenCalled();
        expect(moveHereButton().disabled).toBe(false);

        fireEvent.click(moveHereButton());
        expect(screen.queryByRole('alert')).toBeNull();
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(moveItem).toHaveBeenCalledTimes(2);
    });

    it('shows a fallback message for a non-Error rejection', async () => {
        moveItem.mockRejectedValue('nope');
        open();
        await findRow('Alpha');
        fireEvent.click(moveHereButton());
        expect((await screen.findByRole('alert')).textContent).toBe('Could not move the item.');
        expect(onClose).not.toHaveBeenCalled();
    });
});

describe('DriveMoveDialog loading', () => {
    it('ignores a slow level resolved after a faster later level (stale guard)', async () => {
        const slowA = deferred<DriveListing>();
        getDrive.mockImplementation((_t: string, id: string) => (id === 'a' ? slowA.promise : Promise.resolve(tree[id])));
        open();
        fireEvent.click(await findRow('Alpha'));
        fireEvent.click(crumbs().getByRole('button', {name: 'Root'}));
        await findRow('Beta');
        await act(async () => {
            slowA.resolve(tree.a);
            await slowA.promise;
        });
        expect(rows().queryByRole('button', {name: 'Gamma'})).toBeNull();
        expect(rowButtons().map((b) => b.textContent?.trim())).toEqual(['Alpha', 'Beta']);
        expect(crumbNames()).toEqual(['Root']);
        fireEvent.click(moveHereButton());
        await waitFor(() => expect(moveItem).toHaveBeenCalledWith('file', 'x9', ''));
    });

    it('ignores a stale level that rejects late', async () => {
        const slowA = deferred<DriveListing>();
        getDrive.mockImplementation((_t: string, id: string) => (id === 'a' ? slowA.promise : Promise.resolve(tree[id])));
        open();
        fireEvent.click(await findRow('Alpha'));
        fireEvent.click(crumbs().getByRole('button', {name: 'Root'}));
        await findRow('Beta');
        await act(async () => {
            slowA.reject(new Error('late boom'));
            await slowA.promise.catch(() => undefined);
        });
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByText('late boom')).toBeNull();
    });

    it('shows a getDrive error and can still be cancelled', async () => {
        getDrive.mockRejectedValue(new Error('forbidden'));
        open();
        expect((await screen.findByRole('alert')).textContent).toBe('forbidden');
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(moveItem).not.toHaveBeenCalled();
    });

    it('shows a fallback load message for a non-Error rejection and Esc still closes', async () => {
        getDrive.mockRejectedValue({status: 500});
        open();
        expect((await screen.findByRole('alert')).textContent).toBe('Could not load folders.');
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('clears a load error when navigating to a level that loads', async () => {
        getDrive.mockImplementation((_t: string, id: string) => (id === 'a' ? Promise.reject(new Error('gone')) : Promise.resolve(tree[id])));
        open();
        fireEvent.click(await findRow('Alpha'));
        expect((await screen.findByRole('alert')).textContent).toBe('gone');
        fireEvent.click(crumbs().getByRole('button', {name: 'Root'}));
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });
});

describe('DriveMoveDialog keys and focus', () => {
    it('closes on Esc with no move, and ignores other keys', async () => {
        open();
        await findRow('Alpha');
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Enter'});
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'a'});
        expect(onClose).not.toHaveBeenCalled();
        fireEvent.keyDown(rows().getByRole('button', {name: 'Alpha'}), {key: 'Escape'});
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(moveItem).not.toHaveBeenCalled();
    });

    it('puts initial focus on Cancel, before the listing loads', () => {
        getDrive.mockReturnValue(new Promise(() => {}));
        open();
        expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Cancel'}));
    });

    it('is a labelled modal dialog', async () => {
        open({kind: 'file', id: 'x9', name: 'report.pdf'});
        const dialog = screen.getByRole('dialog', {name: 'Move report.pdf'});
        expect(dialog.getAttribute('aria-modal')).toBe('true');
        await findRow('Alpha');
    });

    // No focus trap is implemented, so Tab containment is not tested.
});

describe('DriveMoveDialog side effects', () => {
    it('browses on its own and never touches the main store navigation or mutations', async () => {
        open();
        fireEvent.click(await findRow('Alpha'));
        await findRow('Gamma');
        fireEvent.click(crumbs().getByRole('button', {name: 'Root'}));
        await findRow('Beta');
        fireEvent.click(moveHereButton());
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(store.openFolder).not.toHaveBeenCalled();
        expect(store.useDrive).not.toHaveBeenCalled();
        expect(store.createFolder).not.toHaveBeenCalled();
        expect(store.renameItem).not.toHaveBeenCalled();
        expect(store.deleteItem).not.toHaveBeenCalled();
        expect(store.uploadFiles).not.toHaveBeenCalled();
    });
});

describe('DriveMoveDialog unicode', () => {
    it('renders unicode folder names in rows, breadcrumb and title', async () => {
        const cjk = folder('u1', '文档');
        const emoji = folder('u2', 'Ünïcødé 📁');
        const rtl = folder('u3', 'مستندات');
        getDrive.mockImplementation((_t: string, id: string) => Promise.resolve(id === '' ? listing([cjk, emoji, rtl]) : listing([], [], [emoji])));
        open({kind: 'file', id: 'x9', name: 'файл.txt'});
        expect(screen.getByRole('dialog', {name: 'Move файл.txt'})).toBeTruthy();
        expect(await findRow('文档')).toBeTruthy();
        expect(rows().getByRole('button', {name: 'مستندات'})).toBeTruthy();
        fireEvent.click(rows().getByRole('button', {name: 'Ünïcødé 📁'}));
        await waitFor(() => expect(crumbNames()).toEqual(['Root', 'Ünïcødé 📁']));
        expect(calledIds()).toEqual(['', 'u2']);
    });
});
