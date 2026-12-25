// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import IssueFiles from './issue_files';

import * as client from '../client';
import type {IssueFile} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listIssueFiles: jest.fn(),
    uploadIssueFile: jest.fn(),
    deleteIssueFile: jest.fn(),
    listTeamUsers: jest.fn(),
    getPeople: jest.fn(),
    listDepartments: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const file = (over: Partial<IssueFile> = {}): IssueFile => ({id: 'f1', issue_id: 'i1', name: 'mine.txt', mime_type: 'text/plain', size: 2048, created_by: 'me', create_at: 1, ...over});

beforeEach(() => {
    jest.clearAllMocks();
    mocked.listIssueFiles.mockResolvedValue([file(), file({id: 'f2', name: 'theirs.txt', created_by: 'bob'})]);
    mocked.listTeamUsers.mockResolvedValue([]);
    mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
    mocked.listDepartments.mockResolvedValue([]);
});

const open = async () => {
    render(
        <IssueFiles
            issueId='i1'
            teamId='t1'
            currentUserId='me'
        />,
    );
    await screen.findByRole('list', {name: 'Files'});
};

test('lists files with a download link, and Delete only on your own', async () => {
    await open();
    const link = await screen.findByRole('link', {name: 'mine.txt'});
    expect(link.getAttribute('href')).toBe('/plugins/com.stickypigeon.workbench/api/v1/issue_files/f1/download');
    expect(link.hasAttribute('download')).toBe(true);
    expect(screen.getAllByText('2 KB')).toHaveLength(2);
    expect(screen.getByRole('button', {name: 'Delete mine.txt'})).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Delete theirs.txt'})).toBeNull();
});

test('uploads the chosen file and reloads; a failure shows the server message', async () => {
    mocked.uploadIssueFile.mockResolvedValueOnce(file()).mockRejectedValueOnce(new Error('file too large'));
    await open();
    const input = screen.getByLabelText('Attach file to issue');
    const picked = new File(['x'], 'a.txt');
    await act(async () => fireEvent.change(input, {target: {files: [picked]}}));
    expect(mocked.uploadIssueFile).toHaveBeenCalledWith('i1', picked);
    expect(mocked.listIssueFiles).toHaveBeenCalledTimes(2);

    await act(async () => fireEvent.change(input, {target: {files: [picked]}}));
    expect(screen.getByRole('alert').textContent).toBe('file too large');
});

test('delete asks first', async () => {
    mocked.deleteIssueFile.mockResolvedValue(undefined);
    window.confirm = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);
    await open();
    const button = await screen.findByRole('button', {name: 'Delete mine.txt'});
    await act(async () => fireEvent.click(button));
    expect(mocked.deleteIssueFile).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(button));
    expect(mocked.deleteIssueFile).toHaveBeenCalledWith('f1');
});

test('a failed first load shows plain text with Retry', async () => {
    mocked.listIssueFiles.mockRejectedValueOnce(new Error('boom'));
    await open();
    const retry = await screen.findByRole('button', {name: 'Retry files'});
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => fireEvent.click(retry));
    expect(screen.getByRole('link', {name: 'mine.txt'})).toBeTruthy();
});
