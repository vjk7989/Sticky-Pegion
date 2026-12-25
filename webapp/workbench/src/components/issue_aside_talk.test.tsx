// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import IssueAside from './issue_aside';

import * as client from '../client';
import {dispatch, resetState} from '../store';
import {sp} from '../style_tokens';
import type {Issue, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getProject: jest.fn(),
    patchIssue: jest.fn(),
    listIssueComments: jest.fn(),
    listIssueFiles: jest.fn(),
    getIssueBlocks: jest.fn(),
    getBacklinks: jest.fn(),
    getIssueTime: jest.fn(),
    listTeamUsers: jest.fn(),
    getPeople: jest.fn(),
    listDepartments: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project = {id: 'p1', team_id: 't1', identifier: 'ABC'} as Project;
const statuses = [{id: 's1', project_id: 'p1', name: 'Todo', category: 'unstarted', color: '', sort_order: 1}, {id: 's2', project_id: 'p1', name: 'Done', category: 'completed', color: '', sort_order: 2}] as Status[];
const base: Issue = {id: 'i1', project_id: 'p1', number: 1, title: 'Fix login', description: '', status_id: 's1', priority: 0, assignee_id: 'u2', parent_id: '', sort_order: 1, created_by: 'me', create_at: 1, update_at: 1, delete_at: 0};

beforeEach(() => {
    jest.clearAllMocks();
    resetState();
    mocked.getProject.mockResolvedValue({project, statuses});
    mocked.patchIssue.mockImplementation(async (_, patch) => ({...base, ...patch}));
    mocked.listIssueComments.mockResolvedValue([]);
    mocked.listIssueFiles.mockResolvedValue([]);
    mocked.getIssueBlocks.mockResolvedValue({blocked_by: [], blocking: []});
    mocked.getBacklinks.mockResolvedValue([]);
    mocked.getIssueTime.mockRejectedValue(new Error('off'));
    mocked.listTeamUsers.mockResolvedValue([{id: 'u2', username: 'amy', first_name: 'Amy', last_name: 'Lee', nickname: '', position: ''}]);
    mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
    mocked.listDepartments.mockResolvedValue([]);
});

const open = async (over: Partial<Issue> = {}, onClose = jest.fn()) => {
    dispatch({type: 'issueUpserted', issue: {...base, ...over}});
    const view = render(
        <IssueAside
            project={project}
            issueId='i1'
            currentUserId='me'
            currentTeamId='t1'
            teams={{}}
            onClose={onClose}
        />,
    );
    await act(async () => {});
    return view;
};

const due = () => screen.getByLabelText('Due date') as HTMLInputElement;

test('the panel has files, dependencies and comments, comments last', async () => {
    await open();
    const headings = screen.getAllByRole('heading', {level: 3}).map((h) => h.textContent);
    expect(headings.filter((h) => ['Files', 'Dependencies', 'Comments'].includes(h!))).toEqual(['Files', 'Dependencies', 'Comments']);
    expect(headings[headings.length - 1]).toBe('Comments');
});

test('a colleague is shown by name, and can be changed or unassigned', async () => {
    await open();
    const select = screen.getByRole('combobox', {name: 'Assignee'}) as HTMLSelectElement;
    expect(within(select).getByRole('option', {selected: true}).textContent).toBe('Amy Lee');
    expect(screen.queryByText('u2')).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', {name: 'Unassign'})));
    expect(mocked.patchIssue).toHaveBeenLastCalledWith('i1', {assignee_id: ''});
    await act(async () => fireEvent.click(screen.getByRole('button', {name: 'Assign to me'})));
    expect(mocked.patchIssue).toHaveBeenLastCalledWith('i1', {assignee_id: 'me'});
});

const type = (...values: string[]) => values.forEach((value) => fireEvent.change(due(), {target: {value}}));
const commit = () => act(async () => fireEvent.blur(due()));

test('a past due date says Overdue, and setting or clearing it saves', async () => {
    await open({due_date: '2000-01-02'});
    expect(screen.getByText('Overdue').style.color).toBe(sp.warning);
    type('2099-01-01');
    await commit();
    expect(mocked.patchIssue.mock.calls).toEqual([['i1', {due_date: '2099-01-01'}]]);
    expect(screen.queryByText('Overdue')).toBeNull();
    type('');
    await commit();
    expect(mocked.patchIssue.mock.calls.slice(1)).toEqual([['i1', {due_date: ''}]]);
    expect(due().value).toBe('');
});

test('several complete dates while typing save once, on blur', async () => {
    await open();
    type('2026-01-05', '2026-12-05', '2026-12-15');
    expect(mocked.patchIssue).not.toHaveBeenCalled();
    await commit();
    await commit();
    expect(mocked.patchIssue.mock.calls).toEqual([['i1', {due_date: '2026-12-15'}]]);
});

test('Enter saves, and the blur after it does not save again', async () => {
    await open();
    type('2026-03-04');
    await act(async () => fireEvent.keyDown(due(), {key: 'Enter'}));
    await commit();
    expect(mocked.patchIssue.mock.calls).toEqual([['i1', {due_date: '2026-03-04'}]]);
});

test('a half-typed date is dropped, not saved as cleared', async () => {
    await open({due_date: '2026-03-04'});
    type('');
    Object.defineProperty(due(), 'validity', {configurable: true, value: {badInput: true}});
    await commit();
    expect(mocked.patchIssue).not.toHaveBeenCalled();
    expect(due().value).toBe('2026-03-04');
});

test('a year outside the range is dropped', async () => {
    await open();
    type('0202-03-04');
    expect(due().value).toBe('0202-03-04');
    await commit();
    expect(mocked.patchIssue).not.toHaveBeenCalled();
    expect(due().value).toBe('');
});

test('Escape drops a draft and keeps the panel; without one it closes as before', async () => {
    const onClose = jest.fn();
    await open({due_date: '2026-03-04'}, onClose);
    type('2026-03-09');
    fireEvent.keyDown(due(), {key: 'Escape'});
    expect(due().value).toBe('2026-03-04');
    expect(onClose).not.toHaveBeenCalled();
    await commit();
    expect(mocked.patchIssue).not.toHaveBeenCalled();
    fireEvent.keyDown(due(), {key: 'Escape'});
    expect(onClose).toHaveBeenCalledTimes(1);
});

test('a date changed elsewhere is shown', async () => {
    await open({due_date: '2026-03-04'});
    act(() => dispatch({type: 'issueUpserted', issue: {...base, due_date: '2026-04-01', update_at: 2}}));
    expect(due().value).toBe('2026-04-01');
});

test('a finished issue is not overdue', async () => {
    await open({due_date: '2000-01-02', status_id: 's2'});
    expect(screen.queryByText('Overdue')).toBeNull();
});
