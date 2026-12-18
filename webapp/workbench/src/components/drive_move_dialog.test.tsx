// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import DriveMain from './drive_main';
import DriveMoveDialog from './drive_move_dialog';
import {setHostStore} from './tracker_main';

import * as api from '../client';
import * as store from '../drive_store';
import type {DriveFile, DriveFolder, DriveListing} from '../types';

jest.mock('../client', () => ({getDrive: jest.fn(), driveDownloadUrl: (id: string) => `/d/${id}`}));
jest.mock('../drive_store', () => ({moveItem: jest.fn(), useDrive: jest.fn(), openFolder: jest.fn(), createFolder: jest.fn(), uploadFiles: jest.fn(), renameItem: jest.fn(), deleteItem: jest.fn()}));
const getDrive = api.getDrive as jest.Mock;
const moveItem = store.moveItem as jest.Mock;

const folder = (id: string, name: string): DriveFolder => ({id, team_id: 't', parent_id: '', name, created_by: 'u1', create_at: 1, update_at: 1});
const file = (id: string, name: string): DriveFile => ({id, team_id: 't', folder_id: '', name, mime_type: 'text/plain', size: 1, created_by: 'u1', create_at: 1, update_at: 1});
const listing = (folders: DriveFolder[], files: DriveFile[] = [], path: DriveFolder[] = []): DriveListing => ({folder: null, path, folders, files});

const onClose = jest.fn();
const open = (item: {kind: 'folder' | 'file'; id: string; name: string} = {kind: 'folder', id: 'f1', name: 'Docs'}) => render(
    <DriveMoveDialog
        teamId='t'
        item={item}
        onClose={onClose}
    />,
);

beforeEach(() => {
    jest.resetAllMocks();
    getDrive.mockImplementation((_t: string, id: string) => Promise.resolve(id === 'f2' ? listing([], [], [folder('f2', 'Work')]) : listing([folder('f1', 'Docs'), folder('f2', 'Work')], [file('x', 'a.txt')])));
    moveItem.mockResolvedValue(undefined);
});

test('root lists folders only', async () => {
    open();
    await screen.findByText(/Work/);
    expect(getDrive).toHaveBeenCalledWith('t', '');
    expect(screen.queryByText(/a\.txt/)).toBeNull();
});

test('entering a folder loads it and shows the breadcrumb', async () => {
    open();
    fireEvent.click(await screen.findByText(/Work/));
    await waitFor(() => expect(getDrive).toHaveBeenCalledWith('t', 'f2'));
    expect(await screen.findByRole('button', {name: 'Work'})).toBeTruthy();
});

test('the moving folder is disabled', async () => {
    open();
    const row = (await screen.findByText(/Docs/, {selector: 'button'}));
    expect((row as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByText(/Work/, {selector: 'button'}) as HTMLButtonElement).disabled).toBe(false);
});

test('a moving file may enter any folder', async () => {
    open({kind: 'file', id: 'f1', name: 'a.txt'});
    const row = await screen.findByText(/Docs/, {selector: 'button'});
    expect((row as HTMLButtonElement).disabled).toBe(false);
});

test('Move here moves into the browse folder then closes', async () => {
    open();
    fireEvent.click(await screen.findByText(/Work/));
    await screen.findByRole('button', {name: 'Work'});
    fireEvent.click(screen.getByRole('button', {name: 'Move here'}));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(moveItem).toHaveBeenCalledWith('folder', 'f1', 'f2');
});

test('a rejection shows the error and stays open', async () => {
    moveItem.mockRejectedValue(new Error('depth exceeded'));
    open();
    await screen.findByText(/Work/);
    fireEvent.click(screen.getByRole('button', {name: 'Move here'}));
    expect(await screen.findByText('depth exceeded')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
});

test('a load error is shown', async () => {
    getDrive.mockRejectedValue(new Error('boom'));
    open();
    expect(await screen.findByText('boom')).toBeTruthy();
});

test('Cancel and Esc close without moving', async () => {
    open();
    await screen.findByText(/Work/);
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(moveItem).not.toHaveBeenCalled();
});

test('Move in the drive menu opens the dialog for that item', async () => {
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    } as never);
    (store.useDrive as jest.Mock).mockReturnValue({teamId: 't', folderId: '', listing: listing([folder('f1', 'Docs')], [file('x', 'a.txt')]), loading: false, error: ''});
    (store.openFolder as jest.Mock).mockResolvedValue(undefined);
    render(<DriveMain/>);
    fireEvent.click(screen.getByRole('button', {name: 'Actions for a.txt'}));
    fireEvent.click(screen.getByRole('button', {name: 'Move a.txt'}));
    expect(await screen.findByRole('dialog', {name: 'Move a.txt'})).toBeTruthy();
});
