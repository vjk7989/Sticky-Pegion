// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetState, wsHandlers} from '../store';
import type {Issue, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    patchIssue: jest.fn(),
    deleteIssue: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const statuses: Status[] = [
    {id: 's1', project_id: 'p', name: 'Backlog', category: 'backlog', color: '#fff', sort_order: 0},
    {id: 's2', project_id: 'p', name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 1},
];
const issue: Issue = {id: 'i1', project_id: 'p', number: 2, title: 'Fix login', description: 'old', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const ev = (name: string) => `custom_com.stickypigeon.workbench_${name}`;

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    setHostStore({getState: () => ({entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me'}}}), subscribe: () => () => {}});
    mocked.listProjects.mockResolvedValue([project]);
    mocked.getProject.mockResolvedValue({project, statuses});
    mocked.listIssues.mockResolvedValue([issue]);
    mocked.patchIssue.mockImplementation(async (_id, p) => ({...issue, ...p, update_at: 5}));
});
afterEach(() => setHostStore(null));

async function open() {
    render(<TrackerMain/>);
    fireEvent.click(await screen.findByRole('button', {name: /Fix login/}));
    return screen.findByRole('complementary', {name: 'Issue details'});
}

const editTitle = (value: string, key = 'Enter') => {
    fireEvent.click(screen.getByText('Fix login', {selector: 'h3 button'}));
    const input = screen.getByLabelText('Title');
    fireEvent.change(input, {target: {value}});
    fireEvent.keyDown(input, {key});
};

test('opens on row click and marks the row selected', async () => {
    expect(screen.queryByRole('complementary')).toBeNull();
    await open();
    expect(within(screen.getByRole('complementary')).getByText('TSK-2')).toBeTruthy();
    expect(screen.getAllByRole('button', {name: /Fix login/})[0].getAttribute('aria-pressed')).toBe('true');
});

test('title edit saves on Enter', async () => {
    await open();
    editTitle('  New title ');
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {title: 'New title'}));
    expect(await screen.findByText('New title', {selector: 'h3 button'})).toBeTruthy();
});

test('title Escape reverts without saving', async () => {
    await open();
    editTitle('Other', 'Escape');
    expect(mocked.patchIssue).not.toHaveBeenCalled();
    expect(screen.getByText('Fix login', {selector: 'h3 button'})).toBeTruthy();
    expect(screen.getByRole('complementary')).toBeTruthy();
});

test('blank and over-long titles are rejected client-side', async () => {
    await open();
    editTitle('   ');
    expect((await screen.findByRole('alert')).textContent).toMatch(/blank/);
    editTitle('x'.repeat(257));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/too long/));
    expect(mocked.patchIssue).not.toHaveBeenCalled();
});

test('status and priority send only that field', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Status'), {target: {value: 's2'}});
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenLastCalledWith('i1', {status_id: 's2'}));
    fireEvent.change(screen.getByLabelText('Priority'), {target: {value: '2'}});
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenLastCalledWith('i1', {priority: 2}));
});

test('description saves on blur only when changed', async () => {
    await open();
    const box = screen.getByLabelText('Description');
    fireEvent.blur(box);
    expect(mocked.patchIssue).not.toHaveBeenCalled();
    fireEvent.change(box, {target: {value: 'new text'}});
    fireEvent.blur(box);
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {description: 'new text'}));
});

test('assign to me and unassign', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', {name: 'Assign to me'}));
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenLastCalledWith('i1', {assignee_id: 'me'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Unassign'}));
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenLastCalledWith('i1', {assignee_id: ''}));
});

test('delete needs a confirm step and closes the aside', async () => {
    mocked.deleteIssue.mockResolvedValue(undefined);
    await open();
    fireEvent.click(screen.getByRole('button', {name: 'Delete'}));
    expect(mocked.deleteIssue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Confirm delete'}));
    await waitFor(() => expect(mocked.deleteIssue).toHaveBeenCalledWith('i1'));
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    expect(screen.queryByText('Fix login')).toBeNull();
});

test('live update re-renders and live delete closes', async () => {
    await open();
    act(() => wsHandlers[ev('issue_updated')]({data: {issue: {...issue, title: 'Remote', update_at: 9}}}));
    expect(await screen.findByText('Remote', {selector: 'h3 button'})).toBeTruthy();
    act(() => wsHandlers[ev('issue_deleted')]({data: {issue_id: 'i1'}}));
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
});

test('Escape and the close button close the aside', async () => {
    await open();
    fireEvent.keyDown(document, {key: 'Escape'});
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    fireEvent.click(screen.getByRole('button', {name: /Fix login/}));
    fireEvent.click(await screen.findByRole('button', {name: 'Close'}));
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
});

test('a save error shows a message and keeps the old value', async () => {
    mocked.patchIssue.mockRejectedValue(new Error('boom'));
    await open();
    fireEvent.change(screen.getByLabelText('Priority'), {target: {value: '1'}});
    expect((await screen.findByRole('alert')).textContent).toBe('boom');
    expect((screen.getByLabelText('Priority') as HTMLSelectElement).value).toBe('0');
});
