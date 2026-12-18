// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import DriveMain from './drive_main';
import {setHostStore} from './tracker_main';

import {driveDownloadUrl, getDrive} from '../client';
import * as store from '../drive_store';
import type {DriveFile, DriveFolder, DriveListing} from '../types';

jest.mock('../client', () => ({...jest.requireActual('../client'), getDrive: jest.fn()}));
jest.mock('../drive_store', () => ({
    useDrive: jest.fn(),
    openFolder: jest.fn(),
    createFolder: jest.fn(),
    uploadFiles: jest.fn(),
    renameItem: jest.fn(),
    moveItem: jest.fn(),
    deleteItem: jest.fn(),
}));
const mocked = store as jest.Mocked<typeof store>;

const folder = (id: string, name: string, updateAt = 1): DriveFolder => ({id, team_id: 't', parent_id: '', name, created_by: 'u1', create_at: 1, update_at: updateAt});
const file = (id: string, name: string, size = 2048, updateAt = 1): DriveFile => ({id, team_id: 't', folder_id: '', name, mime_type: 'text/plain', size, created_by: 'u1', create_at: 1, update_at: updateAt});
const listing = (folders: DriveFolder[], files: DriveFile[], path: DriveFolder[] = []): DriveListing => ({folder: path[path.length - 1] ?? null, path, folders, files});

type DriveState = ReturnType<typeof store.useDrive>;
const state = (l: DriveListing | null, over: Partial<DriveState> = {}): DriveState => ({teamId: 't', folderId: '', listing: l, loading: false, error: '', ...over});

const show = (l: DriveListing | null, over: Partial<DriveState> = {}) => {
    mocked.useDrive.mockReturnValue(state(l, over));
    return render(<DriveMain/>);
};

// A host store whose current team can be changed and whose listeners can be fired.
let teamId = 't';
let listeners: Array<() => void> = [];
const notifyHost = () => act(() => listeners.forEach((l) => l()));

const openMenu = (name: string) => fireEvent.click(screen.getByLabelText(`Actions for ${name}`));
const startRename = (name: string) => {
    openMenu(name);
    fireEvent.click(screen.getByRole('button', {name: `Rename ${name}`}));
    return screen.getByRole('textbox', {name: `Rename ${name}`}) as HTMLInputElement;
};

beforeEach(() => {
    jest.resetAllMocks();
    mocked.openFolder.mockResolvedValue(undefined as never);
    mocked.createFolder.mockResolvedValue(undefined as never);
    mocked.uploadFiles.mockResolvedValue(undefined as never);
    mocked.renameItem.mockResolvedValue(undefined as never);
    mocked.deleteItem.mockResolvedValue(undefined as never);
    teamId = 't';
    listeners = [];
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: teamId, teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: (l: () => void) => {
            listeners.push(l);
            return () => {
                listeners = listeners.filter((x) => x !== l);
            };
        },
    });
});

describe('DriveMain mount', () => {
    it('opens the root folder exactly once on mount', () => {
        show(null, {loading: true});
        expect(mocked.openFolder).toHaveBeenCalledTimes(1);
        expect(mocked.openFolder).toHaveBeenCalledWith('t', '');
    });

    it('reopens the root when the current team changes', () => {
        show(listing([], []));
        teamId = 't2';
        notifyHost();
        expect(mocked.openFolder).toHaveBeenCalledTimes(2);
        expect(mocked.openFolder).toHaveBeenLastCalledWith('t2', '');
    });

    it('does not reopen on a host update that keeps the team, or on a rerender with new store state', () => {
        const {rerender} = show(listing([], []));
        notifyHost();
        mocked.useDrive.mockReturnValue(state(listing([folder('f1', 'A')], [])));
        rerender(<DriveMain/>);
        expect(screen.getByText('A')).toBeTruthy();
        expect(mocked.openFolder).toHaveBeenCalledTimes(1);
    });

    it('does not open anything while there is no current team', () => {
        teamId = '';
        show(null);
        expect(mocked.openFolder).not.toHaveBeenCalled();
    });

    it('swallows a rejected openFolder on mount', async () => {
        mocked.openFolder.mockRejectedValue(new Error('nope'));
        await act(async () => {
            show(null);
        });
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('DriveMain breadcrumb', () => {
    const path = [folder('p1', 'One'), folder('p2', 'Two'), folder('p3', 'Three')];
    const crumbNames = () => within(screen.getByRole('navigation', {name: 'Folder path'})).getAllByRole('button').map((b) => b.textContent);

    it('shows Root then each path segment in order, with chevrons between', () => {
        show(listing([], [], path));
        expect(crumbNames()).toEqual(['Root', 'One', 'Two', 'Three']);
        expect(screen.getByRole('navigation', {name: 'Folder path'}).querySelectorAll('.icon-chevron-right')).toHaveLength(3);
    });

    it('shows only Root at the top level', () => {
        show(listing([], []));
        expect(crumbNames()).toEqual(['Root']);
    });

    it('shows Root when the listing is null', () => {
        show(null, {loading: true});
        expect(crumbNames()).toEqual(['Root']);
    });

    it('opens a middle segment by id', () => {
        show(listing([], [], path));
        mocked.openFolder.mockClear();
        fireEvent.click(screen.getByRole('button', {name: 'Two'}));
        expect(mocked.openFolder).toHaveBeenCalledWith('t', 'p2');
    });

    it('opens the root with an empty id', () => {
        show(listing([], [], path));
        mocked.openFolder.mockClear();
        fireEvent.click(screen.getByRole('button', {name: 'Root'}));
        expect(mocked.openFolder).toHaveBeenCalledWith('t', '');
    });

    it('clicking the current segment is harmless (at most reloads it)', () => {
        show(listing([], [], path));
        mocked.openFolder.mockClear();
        fireEvent.click(screen.getByRole('button', {name: 'Three'}));
        for (const call of mocked.openFolder.mock.calls) {
            expect(call).toEqual(['t', 'p3']);
        }
        expect(crumbNames()).toEqual(['Root', 'One', 'Two', 'Three']);
    });

    it('swallows a rejected openFolder from a crumb', async () => {
        show(listing([], [], path));
        mocked.openFolder.mockRejectedValue(new Error('gone'));
        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'One'}));
        });
        expect(crumbNames()).toEqual(['Root', 'One', 'Two', 'Three']);
    });
});

describe('DriveMain rows', () => {
    const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLTableRowElement;
    const sizeCell = (name: string) => rowOf(name).querySelectorAll('td')[1].textContent;

    it('lists folders before files with the right icons and a dash for folder size', () => {
        show(listing([folder('f1', 'Docs')], [file('x1', 'a.txt')]));
        const body = screen.getAllByRole('row').slice(1);
        expect(body).toHaveLength(2);
        expect(body[0].querySelector('.icon-folder-outline')).toBeTruthy();
        expect(body[0].querySelector('.icon-file-generic-outline')).toBeNull();
        expect(body[1].querySelector('.icon-file-generic-outline')).toBeTruthy();
        expect(body[1].querySelector('.icon-folder-outline')).toBeNull();
        expect(sizeCell('Docs')).toBe('—');
    });

    it.each([
        [0, '0 B'],
        [1, '1 B'],
        [1023, '1023 B'],
        [1024, '1.0 KB'],
        [1536, '1.5 KB'],
        [10 * 1024, '10 KB'],
        [(1024 * 1024) - 1, '1024 KB'],
        [1024 * 1024, '1.0 MB'],
        [1.5 * 1024 * 1024, '1.5 MB'],
        [1024 ** 3, '1.0 GB'],
        [1024 ** 4, '1.0 TB'],
        [1024 ** 5, '1024 TB'],
    ])('formats %d bytes as %s', (bytes, text) => {
        show(listing([], [file('x1', 'f.bin', bytes)]));
        expect(sizeCell('f.bin')).toBe(text);
    });

    it('renders modified from update_at', () => {
        const at = Date.UTC(2024, 0, 15, 10, 30);
        show(listing([], [file('x1', 'a.txt', 1, at)]));
        const cell = rowOf('a.txt').querySelectorAll('td')[2].textContent;
        expect(cell).toBe(new Date(at).toLocaleDateString());
        expect(cell).toContain('2024');
    });

    it('renders the creator', () => {
        show(listing([], [file('x1', 'a.txt')]));
        expect(rowOf('a.txt').querySelectorAll('td')[3].textContent).toBe('u1');
    });

    it('renders a unicode name exactly', () => {
        const name = 'résumé 文件 🚀.pdf';
        show(listing([folder('f1', 'Ордер 📁')], [file('x1', name)]));
        expect(screen.getByText(name).closest('td')?.textContent?.trim()).toBe(name);
        expect(screen.getByRole('button', {name: 'Ордер 📁'})).toBeTruthy();
    });

    it('renders an HTML-looking name as text, not markup', () => {
        const name = '<img src=x onerror=alert(1)>';
        const {container} = show(listing([folder('f1', `<b>${name}</b>`)], [file('x1', name)]));
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('b')).toBeNull();
        expect(screen.getByText(name)).toBeTruthy();
        expect(screen.getByText(`<b>${name}</b>`)).toBeTruthy();
    });

    it('opens a folder from its name, but a file name is not a button', () => {
        show(listing([folder('f1', 'Docs')], [file('x1', 'a.txt')]));
        mocked.openFolder.mockClear();
        expect(screen.queryByRole('button', {name: 'a.txt'})).toBeNull();
        fireEvent.click(screen.getByText('a.txt'));
        expect(mocked.openFolder).not.toHaveBeenCalled();
    });
});

describe('DriveMain download', () => {
    it('gives a file a download link to driveDownloadUrl with the download attribute', () => {
        show(listing([], [file('x1', 'a.txt')]));
        openMenu('a.txt');
        const link = screen.getByRole('link', {name: 'Download a.txt'});
        expect(link.getAttribute('href')).toBe(driveDownloadUrl('x1'));
        expect(link.hasAttribute('download')).toBe(true);
    });

    it('gives a folder no download link', () => {
        show(listing([folder('f1', 'Docs')], []));
        openMenu('Docs');
        expect(screen.getByRole('button', {name: 'Delete Docs'})).toBeTruthy();
        expect(screen.queryByLabelText('Download Docs')).toBeNull();
        expect(screen.queryAllByRole('link')).toHaveLength(0);
    });

    it('shows no download link while the menu is closed', () => {
        show(listing([], [file('x1', 'a.txt')]));
        expect(screen.queryByRole('link')).toBeNull();
    });

    it.each([
        ['folder', 'Docs'],
        ['file', 'a.txt'],
    ])('renders a Move item after Delete for a %s that opens the move dialog', async (_kind, name) => {
        mocked.useDrive.mockReturnValue(state(listing([folder('f1', 'Docs')], [file('x1', 'a.txt')])));
        (getDrive as jest.Mock).mockResolvedValue(listing([folder('f9', 'Elsewhere')], []));
        render(<DriveMain/>);
        openMenu(name);
        const move = screen.getByRole('button', {name: `Move ${name}`});
        const del = screen.getByRole('button', {name: `Delete ${name}`});
        expect(del.compareDocumentPosition(move) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(screen.queryByRole('dialog')).toBeNull();
        fireEvent.click(move);
        expect(screen.getByRole('dialog', {name: `Move ${name}`})).toBeTruthy();
        expect(screen.queryByRole('button', {name: `Move ${name}`})).toBeNull();
        await screen.findByText(/Elsewhere/);
        expect(getDrive).toHaveBeenCalledWith('t', '');
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mocked.moveItem).not.toHaveBeenCalled();
    });
});

describe('DriveMain rename', () => {
    it('saves with Enter via renameItem(kind, id, trimmed name)', async () => {
        show(listing([folder('f1', 'Docs')], [file('x1', 'a.txt')]));
        const input = startRename('a.txt');
        expect(input.value).toBe('a.txt');
        fireEvent.change(input, {target: {value: '  b.txt  '}});
        await act(async () => {
            fireEvent.keyDown(input, {key: 'Enter'});
        });
        expect(mocked.renameItem).toHaveBeenCalledTimes(1);
        expect(mocked.renameItem).toHaveBeenCalledWith('file', 'x1', 'b.txt');
        expect(screen.queryByRole('textbox', {name: 'Rename a.txt'})).toBeNull();
    });

    it('renames a folder with kind folder', async () => {
        show(listing([folder('f1', 'Docs')], []));
        const input = startRename('Docs');
        fireEvent.change(input, {target: {value: 'Papers'}});
        await act(async () => {
            fireEvent.keyDown(input, {key: 'Enter'});
        });
        expect(mocked.renameItem).toHaveBeenCalledWith('folder', 'f1', 'Papers');
    });

    it('cancels with Escape and makes no call', () => {
        show(listing([], [file('x1', 'a.txt')]));
        const input = startRename('a.txt');
        fireEvent.change(input, {target: {value: 'b.txt'}});
        fireEvent.keyDown(input, {key: 'Escape'});
        expect(mocked.renameItem).not.toHaveBeenCalled();
        expect(screen.queryByRole('textbox')).toBeNull();
        expect(screen.getByText('a.txt')).toBeTruthy();
    });

    it('cancels on blur and makes no call', () => {
        show(listing([], [file('x1', 'a.txt')]));
        const input = startRename('a.txt');
        fireEvent.change(input, {target: {value: 'b.txt'}});
        fireEvent.blur(input);
        expect(mocked.renameItem).not.toHaveBeenCalled();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it.each([
        ['blank', ''],
        ['whitespace', '   '],
        ['unchanged', 'a.txt'],
        ['unchanged after trim', '  a.txt '],
    ])('makes no call for a %s name', (_label, value) => {
        show(listing([], [file('x1', 'a.txt')]));
        const input = startRename('a.txt');
        fireEvent.change(input, {target: {value}});
        fireEvent.keyDown(input, {key: 'Enter'});
        expect(mocked.renameItem).not.toHaveBeenCalled();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('other keys do not save', () => {
        show(listing([], [file('x1', 'a.txt')]));
        const input = startRename('a.txt');
        fireEvent.change(input, {target: {value: 'b.txt'}});
        fireEvent.keyDown(input, {key: 'Tab'});
        fireEvent.keyDown(input, {key: 'a'});
        expect(mocked.renameItem).not.toHaveBeenCalled();
    });

    it('shows the store error when renameItem rejects and keeps the list', async () => {
        mocked.renameItem.mockRejectedValue(new Error('A file named "b.txt" already exists'));
        show(listing([], [file('x1', 'a.txt')]));
        const input = startRename('a.txt');
        fireEvent.change(input, {target: {value: 'b.txt'}});
        await act(async () => {
            fireEvent.keyDown(input, {key: 'Enter'});
        });
        expect(screen.getByRole('alert').textContent).toBe('A file named "b.txt" already exists');
        expect(screen.getByText('a.txt')).toBeTruthy();
    });

    it('clears a previous action error when the next action succeeds', async () => {
        mocked.renameItem.mockRejectedValueOnce(new Error('conflict'));
        show(listing([], [file('x1', 'a.txt')]));
        let input = startRename('a.txt');
        fireEvent.change(input, {target: {value: 'b.txt'}});
        await act(async () => {
            fireEvent.keyDown(input, {key: 'Enter'});
        });
        expect(screen.getByRole('alert').textContent).toBe('conflict');
        input = startRename('a.txt');
        fireEvent.change(input, {target: {value: 'c.txt'}});
        await act(async () => {
            fireEvent.keyDown(input, {key: 'Enter'});
        });
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('DriveMain delete', () => {
    const askDelete = (name: string) => {
        openMenu(name);
        fireEvent.click(screen.getByRole('button', {name: `Delete ${name}`}));
    };

    it('Delete only opens an inline prompt and makes no call', () => {
        show(listing([folder('f1', 'Docs')], []));
        askDelete('Docs');
        expect(screen.getByText('Delete "Docs"?')).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Confirm delete Docs'})).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Cancel delete'})).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Delete Docs'})).toBeNull();
        expect(mocked.deleteItem).not.toHaveBeenCalled();
    });

    it('Cancel makes no call and closes the prompt', () => {
        show(listing([folder('f1', 'Docs')], []));
        askDelete('Docs');
        fireEvent.click(screen.getByRole('button', {name: 'Cancel delete'}));
        expect(mocked.deleteItem).not.toHaveBeenCalled();
        expect(screen.queryByText('Delete "Docs"?')).toBeNull();
        expect(screen.queryByRole('button', {name: 'Confirm delete Docs'})).toBeNull();
        expect(screen.getByText('Docs')).toBeTruthy();
    });

    it('Confirm deletes a folder with kind folder, once, and closes the prompt', async () => {
        show(listing([folder('f1', 'Docs')], [file('x1', 'a.txt')]));
        askDelete('Docs');
        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Confirm delete Docs'}));
        });
        expect(mocked.deleteItem).toHaveBeenCalledTimes(1);
        expect(mocked.deleteItem).toHaveBeenCalledWith('folder', 'f1');
        expect(screen.queryByText('Delete "Docs"?')).toBeNull();
    });

    it('Confirm deletes a file with kind file', async () => {
        show(listing([folder('f1', 'Docs')], [file('x1', 'a.txt')]));
        askDelete('a.txt');
        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Confirm delete a.txt'}));
        });
        expect(mocked.deleteItem).toHaveBeenCalledWith('file', 'x1');
    });

    it('the prompt belongs to one row only', () => {
        show(listing([folder('f1', 'Docs')], [file('x1', 'a.txt')]));
        askDelete('Docs');
        openMenu('a.txt');
        expect(screen.queryByRole('button', {name: 'Confirm delete a.txt'})).toBeNull();
        expect(screen.getByRole('button', {name: 'Delete a.txt'})).toBeTruthy();
    });

    it('never calls window.confirm', async () => {
        const confirm = jest.fn(() => true);
        window.confirm = confirm;
        show(listing([folder('f1', 'Docs')], []));
        askDelete('Docs');
        fireEvent.click(screen.getByRole('button', {name: 'Cancel delete'}));
        fireEvent.click(screen.getByRole('button', {name: 'Delete Docs'}));
        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Confirm delete Docs'}));
        });
        expect(confirm).not.toHaveBeenCalled();
    });

    it('shows the store error when a non-empty folder delete is rejected', async () => {
        mocked.deleteItem.mockRejectedValue(new Error('folder is not empty'));
        show(listing([folder('f1', 'Docs')], []));
        askDelete('Docs');
        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Confirm delete Docs'}));
        });
        expect(screen.getByRole('alert').textContent).toBe('folder is not empty');
        expect(screen.getByText('Docs')).toBeTruthy();
    });
});

describe('DriveMain upload', () => {
    const input = () => screen.getByTestId('drive-upload-input') as HTMLInputElement;

    it('is a hidden multiple file input opened by the Upload button', () => {
        show(listing([], []));
        expect(input().type).toBe('file');
        expect(input().multiple).toBe(true);
        expect(input().hidden).toBe(true);
        const click = jest.spyOn(input(), 'click').mockImplementation(() => {});
        fireEvent.click(screen.getByRole('button', {name: 'Upload'}));
        expect(click).toHaveBeenCalledTimes(1);
    });

    it('passes every picked file as an array, in order', () => {
        show(listing([], []));
        const a = new File(['a'], 'a.txt');
        const b = new File(['b'], 'b.txt');
        fireEvent.change(input(), {target: {files: [a, b]}});
        expect(mocked.uploadFiles).toHaveBeenCalledTimes(1);
        const arg = mocked.uploadFiles.mock.calls[0][0];
        expect(Array.isArray(arg)).toBe(true);
        expect(arg).toEqual([a, b]);
    });

    it('resets the input so the same file can be picked again', () => {
        show(listing([], []));
        const el = input();
        const f = new File(['a'], 'a.txt');
        let value = 'C:\\fakepath\\a.txt';
        Object.defineProperty(el, 'value', {
            configurable: true,
            get: () => value,
            set: (v: string) => {
                value = v;
            },
        });
        fireEvent.change(el, {target: {files: [f]}});
        expect(value).toBe('');
        fireEvent.change(el, {target: {files: [f]}});
        expect(mocked.uploadFiles).toHaveBeenCalledTimes(2);
    });

    it('makes no call when the picker returns no files', () => {
        show(listing([], []));
        fireEvent.change(input(), {target: {files: []}});
        expect(mocked.uploadFiles).not.toHaveBeenCalled();
    });

    it('uploads dropped files and prevents the default', () => {
        const {container} = show(listing([], [file('x1', 'a.txt')]));
        const f = new File(['d'], 'd.txt');
        const dropped = fireEvent.drop(container.firstChild as Element, {dataTransfer: {files: [f]}});
        expect(dropped).toBe(false);
        expect(mocked.uploadFiles).toHaveBeenCalledWith([f]);
    });

    it('accepts a drop on the table itself', () => {
        show(listing([], [file('x1', 'a.txt')]));
        const f = new File(['d'], 'd.txt');
        fireEvent.drop(screen.getByRole('table'), {dataTransfer: {files: [f]}});
        expect(mocked.uploadFiles).toHaveBeenCalledWith([f]);
    });

    it('calls preventDefault on dragover so the drop is allowed', () => {
        const {container} = show(listing([], []));
        expect(fireEvent.dragOver(container.firstChild as Element)).toBe(false);
    });

    it.each([
        ['empty files', {dataTransfer: {files: []}}],
        ['no dataTransfer', {}],
    ])('makes no call for a drop with %s', (_label, init) => {
        const {container} = show(listing([], []));
        fireEvent.drop(container.firstChild as Element, init);
        expect(mocked.uploadFiles).not.toHaveBeenCalled();
    });

    it('shows the banner on an upload error and leaves the list unchanged', async () => {
        mocked.uploadFiles.mockRejectedValue(new Error('file too large'));
        show(listing([folder('f1', 'Docs')], [file('x1', 'a.txt')]));
        await act(async () => {
            fireEvent.change(input(), {target: {files: [new File(['x'], 'big.bin')]}});
        });
        expect(screen.getByRole('alert').textContent).toBe('file too large');
        expect(screen.getByText('Docs')).toBeTruthy();
        expect(screen.getByText('a.txt')).toBeTruthy();
    });
});

describe('DriveMain states', () => {
    it('loading with no listing shows Loading and no table', () => {
        show(null, {loading: true});
        expect(screen.getByText('Loading…')).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
        expect(screen.queryByText('This folder is empty')).toBeNull();
    });

    it('an empty listing shows the empty state and no table', () => {
        show(listing([], []));
        expect(screen.getByText('This folder is empty')).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
        expect(screen.queryByText('Loading…')).toBeNull();
    });

    it('one folder alone is not empty', () => {
        show(listing([folder('f1', 'Docs')], []));
        expect(screen.queryByText('This folder is empty')).toBeNull();
        expect(screen.getByRole('table')).toBeTruthy();
    });

    it('a store error shows the banner while the list stays visible', () => {
        show(listing([], [file('x1', 'a.txt')]), {error: 'reload failed'});
        expect(screen.getByRole('alert').textContent).toBe('reload failed');
        expect(screen.getByRole('table')).toBeTruthy();
        expect(screen.getByText('a.txt')).toBeTruthy();
    });

    it('no banner when there is no error', () => {
        show(listing([], []));
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('a null listing that is not loading does not crash', () => {
        show(null);
        expect(screen.getByRole('button', {name: 'Root'})).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
        expect(screen.queryByText('This folder is empty')).toBeNull();
    });

    it('a null listing with an error shows only the banner', () => {
        show(null, {error: 'forbidden'});
        expect(screen.getByRole('alert').textContent).toBe('forbidden');
        expect(screen.queryByRole('table')).toBeNull();
    });
});

describe('DriveMain new folder', () => {
    const openNameInput = () => {
        fireEvent.click(screen.getByRole('button', {name: 'New folder'}));
        return screen.getByRole('textbox', {name: 'Folder name'});
    };

    it('creates a folder with the trimmed name on Enter', async () => {
        show(listing([], []));
        const input = openNameInput();
        fireEvent.change(input, {target: {value: '  Reports  '}});
        await act(async () => {
            fireEvent.keyDown(input, {key: 'Enter'});
        });
        expect(mocked.createFolder).toHaveBeenCalledTimes(1);
        expect(mocked.createFolder).toHaveBeenCalledWith('Reports');
        expect(screen.getByRole('button', {name: 'New folder'})).toBeTruthy();
    });

    it.each([['empty', ''], ['whitespace', '   ']])('makes no call for an %s name', (_label, value) => {
        show(listing([], []));
        const input = openNameInput();
        fireEvent.change(input, {target: {value}});
        fireEvent.keyDown(input, {key: 'Enter'});
        expect(mocked.createFolder).not.toHaveBeenCalled();
        expect(screen.getByRole('button', {name: 'New folder'})).toBeTruthy();
    });

    it('Escape and blur cancel without a call', () => {
        show(listing([], []));
        let input = openNameInput();
        fireEvent.change(input, {target: {value: 'X'}});
        fireEvent.keyDown(input, {key: 'Escape'});
        input = openNameInput();
        expect((input as HTMLInputElement).value).toBe('');
        fireEvent.change(input, {target: {value: 'Y'}});
        fireEvent.blur(input);
        expect(mocked.createFolder).not.toHaveBeenCalled();
    });

    it('shows the store error when createFolder rejects', async () => {
        mocked.createFolder.mockRejectedValue(new Error('A folder with that name already exists'));
        show(listing([], []));
        const input = openNameInput();
        fireEvent.change(input, {target: {value: 'Dup'}});
        await act(async () => {
            fireEvent.keyDown(input, {key: 'Enter'});
        });
        expect(screen.getByRole('alert').textContent).toBe('A folder with that name already exists');
    });
});

describe('DriveMain accessibility', () => {
    it('labels the header and row buttons', () => {
        show(listing([folder('f1', 'Docs')], [file('x1', 'a.txt')]));
        expect(screen.getByRole('button', {name: 'New folder'})).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Upload'})).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Actions for Docs'})).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Actions for a.txt'})).toBeTruthy();
        for (const b of screen.getAllByRole('button')) {
            expect(b.getAttribute('aria-label') || b.textContent?.trim()).toBeTruthy();
        }
    });

    it('has column headers for every column', () => {
        show(listing([], [file('x1', 'a.txt')]));
        const headers = screen.getAllByRole('columnheader');
        expect(headers.map((h) => h.textContent)).toEqual(['Name', 'Size', 'Modified', 'Creator', 'Actions']);
        for (const h of headers) {
            expect(h.tagName).toBe('TH');
            expect(h.getAttribute('scope')).toBe('col');
        }
        expect(screen.getAllByRole('row')[1].querySelectorAll('td')).toHaveLength(headers.length);
    });

    it('the row menu toggles aria-expanded', () => {
        show(listing([], [file('x1', 'a.txt')]));
        const toggle = screen.getByRole('button', {name: 'Actions for a.txt'});
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        fireEvent.click(toggle);
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        fireEvent.click(toggle);
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByRole('button', {name: 'Delete a.txt'})).toBeNull();
    });

    it('opening one row menu closes another', () => {
        show(listing([folder('f1', 'Docs')], [file('x1', 'a.txt')]));
        openMenu('Docs');
        openMenu('a.txt');
        expect(screen.queryByRole('button', {name: 'Delete Docs'})).toBeNull();
        expect(screen.getByRole('button', {name: 'Delete a.txt'})).toBeTruthy();
    });

    it('opens the row menu and deletes from the keyboard', async () => {
        const user = userEvent.setup();
        show(listing([], [file('x1', 'a.txt')]));
        const toggle = screen.getByRole('button', {name: 'Actions for a.txt'});
        toggle.focus();
        await user.keyboard('{Enter}');
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        await user.tab();
        expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Rename a.txt'}));
        await user.tab();
        expect(document.activeElement).toBe(screen.getByRole('link', {name: 'Download a.txt'}));
        await user.tab();
        expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Delete a.txt'}));
        await user.keyboard('{Enter}');
        expect(mocked.deleteItem).not.toHaveBeenCalled();
        const confirmButton = screen.getByRole('button', {name: 'Confirm delete a.txt'});
        confirmButton.focus();
        await user.keyboard('{Enter}');
        expect(mocked.deleteItem).toHaveBeenCalledWith('file', 'x1');
    });

    it('starts and saves a rename from the keyboard with focus in the input', async () => {
        const user = userEvent.setup();
        show(listing([], [file('x1', 'a.txt')]));
        screen.getByRole('button', {name: 'Actions for a.txt'}).focus();
        await user.keyboard('{Enter}');
        await user.tab();
        await user.keyboard('{Enter}');
        const input = screen.getByRole('textbox', {name: 'Rename a.txt'});
        expect(document.activeElement).toBe(input);
        await user.clear(input);
        await user.type(input, 'z.txt{Enter}');
        expect(mocked.renameItem).toHaveBeenCalledWith('file', 'x1', 'z.txt');
    });
});

describe('Drive product registration', () => {
    it('registers Drive after Documents with an icon-folder-outline switcher icon and DriveMain', () => {
        (window as unknown as {registerPlugin: jest.Mock}).registerPlugin = jest.fn();

        const {Plugin} = require('../index') as typeof import('../index');
        const registerProduct = jest.fn();
        new Plugin().initialize({registerProduct} as never);
        const urls = registerProduct.mock.calls.map((c) => c[0]);
        expect(urls.indexOf('/drive')).toBe(urls.indexOf('/docs') + 1);
        const drive = registerProduct.mock.calls[urls.indexOf('/drive')];
        const {container} = render(drive[1]);
        expect(container.querySelector('i.icon.icon-folder-outline')).toBeTruthy();
        expect(drive[4]).toBe(DriveMain);
        expect(drive[7]).toBe(true);
        expect(drive[8]).toBe(false);
        expect(drive[9]).toBe(true);
    });
});
