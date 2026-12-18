// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import DriveMain from './drive_main';
import {setHostStore} from './tracker_main';

import * as store from '../drive_store';
import type {DriveFile, DriveFolder, DriveListing} from '../types';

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

const folder = (id: string, name: string): DriveFolder => ({id, team_id: 't', parent_id: '', name, created_by: 'u1', create_at: 1, update_at: 1});
const file = (id: string, name: string, size = 2048): DriveFile => ({id, team_id: 't', folder_id: '', name, mime_type: 'text/plain', size, created_by: 'u1', create_at: 1, update_at: 1});
const listing = (folders: DriveFolder[], files: DriveFile[], path: DriveFolder[] = []): DriveListing => ({folder: null, path, folders, files});

const show = (l: DriveListing | null, over: Partial<ReturnType<typeof store.useDrive>> = {}) => {
    mocked.useDrive.mockReturnValue({teamId: 't', folderId: '', listing: l, loading: false, error: '', ...over});
    render(<DriveMain/>);
};

beforeEach(() => {
    jest.resetAllMocks();
    mocked.openFolder.mockResolvedValue(undefined as never);
    mocked.uploadFiles.mockResolvedValue(undefined as never);
    mocked.deleteItem.mockResolvedValue(undefined as never);
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    });
});

describe('DriveMain', () => {
    it('opens the root folder on mount', () => {
        show(null, {loading: true});
        expect(mocked.openFolder).toHaveBeenCalledWith('t', '');
    });

    it('shows the empty state', () => {
        show(listing([], []));
        expect(screen.getByText('This folder is empty')).toBeTruthy();
    });

    it('renders folder and file rows', () => {
        show(listing([folder('f1', 'Docs')], [file('x1', 'a.txt')]));
        expect(screen.getByText('Docs')).toBeTruthy();
        expect(screen.getByText('a.txt')).toBeTruthy();
        expect(screen.getByText('2.0 KB')).toBeTruthy();
        expect(screen.getByText('—')).toBeTruthy();
    });

    it('opens a folder when its row is clicked', () => {
        show(listing([folder('f1', 'Docs')], []));
        fireEvent.click(screen.getByText('Docs'));
        expect(mocked.openFolder).toHaveBeenCalledWith('t', 'f1');
    });

    it('uploads chosen files', () => {
        show(listing([], []));
        const f = new File(['x'], 'x.txt');
        fireEvent.change(screen.getByTestId('drive-upload-input'), {target: {files: [f]}});
        expect(mocked.uploadFiles).toHaveBeenCalledWith([f]);
    });

    it('deletes after confirm', async () => {
        show(listing([], [file('x1', 'a.txt')]));
        fireEvent.click(screen.getByLabelText('Actions for a.txt'));
        await act(async () => {
            fireEvent.click(screen.getByLabelText('Delete a.txt'));
        });
        await act(async () => {
            fireEvent.click(screen.getByLabelText('Confirm delete a.txt'));
        });
        expect(mocked.deleteItem).toHaveBeenCalledWith('file', 'x1');
    });

    it('does not delete when the confirm is cancelled', () => {
        show(listing([], [file('x1', 'a.txt')]));
        fireEvent.click(screen.getByLabelText('Actions for a.txt'));
        fireEvent.click(screen.getByLabelText('Delete a.txt'));
        fireEvent.click(screen.getByLabelText('Cancel delete'));
        expect(mocked.deleteItem).not.toHaveBeenCalled();
    });

    it('shows the error banner', () => {
        show(listing([], []), {error: 'boom'});
        expect(screen.getByRole('alert').textContent).toBe('boom');
    });
});
