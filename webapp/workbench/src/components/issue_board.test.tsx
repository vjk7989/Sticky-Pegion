// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import IssueBoard from './issue_board';
import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {getState, resetState, wsHandlers} from '../store';
import type {Issue, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    patchIssue: jest.fn(),
    createIssue: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};

// Out of order on purpose: columns must follow sort_order.
const statuses: Status[] = [
    {id: 's2', project_id: 'p', name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 1},
    {id: 's1', project_id: 'p', name: 'Backlog', category: 'backlog', color: '#fff', sort_order: 0},
    {id: 's3', project_id: 'p', name: 'Done', category: 'completed', color: '#fff', sort_order: 2},
];
const mk = (id: string, number: number, status: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'p', number, title: `Issue ${id}`, description: '', status_id: status, priority: 0, assignee_id: '', parent_id: '', sort_order: number, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const ev = (name: string) => `custom_com.stickypigeon.workbench_${name}`;
const col = (name: string) => screen.getByRole('region', {name});

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    localStorage.clear();
    mocked.getProject.mockResolvedValue({project, statuses});
    mocked.listIssues.mockResolvedValue([mk('a', 1, 's1'), mk('b', 2, 's1'), mk('c', 3, 's2')]);
    mocked.patchIssue.mockImplementation(async (id, p) => ({...mk(id, 1, 's1'), ...p, update_at: 5}));
    mocked.listProjects.mockResolvedValue([project]);
    setHostStore({getState: () => ({entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me'}}}), subscribe: () => () => {}});
});
afterEach(() => setHostStore(null));

const drag = (card: HTMLElement, target: HTMLElement) => {
    fireEvent.dragStart(card);
    fireEvent.dragOver(target);
    fireEvent.drop(target);
};

test('columns follow sort_order with counts', async () => {
    render(<IssueBoard project={project}/>);
    await screen.findByRole('region', {name: 'Backlog'});
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Backlog', 'Todo', 'Done']);
    expect(within(col('Backlog')).getByText('2')).toBeTruthy();
    expect(within(col('Todo')).getByText('1')).toBeTruthy();
    expect(within(col('Done')).getByText('0')).toBeTruthy();
});

test('card click selects the issue', async () => {
    const onSelect = jest.fn();
    const props = {project, onSelectIssue: onSelect};
    render(<IssueBoard {...props}/>);
    fireEvent.click(await screen.findByRole('button', {name: /Issue c/}));
    expect(onSelect).toHaveBeenCalledWith('c');
});

test('dropping onto another column patches only status_id and moves the card', async () => {
    render(<IssueBoard project={project}/>);
    const card = await screen.findByRole('button', {name: /Issue a/});
    drag(card, col('Done'));
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('a', {status_id: 's3'}));
    expect(within(col('Done')).getByRole('button', {name: /Issue a/})).toBeTruthy();
    expect(getState().issues.find((i) => i.id === 'a')?.status_id).toBe('s3');
});

test('dropping onto the same column does nothing', async () => {
    render(<IssueBoard project={project}/>);
    drag(await screen.findByRole('button', {name: /Issue a/}), col('Backlog'));
    expect(mocked.patchIssue).not.toHaveBeenCalled();
});

test('a failed move reverts and shows the error', async () => {
    mocked.patchIssue.mockRejectedValue(new Error('nope'));
    render(<IssueBoard project={project}/>);
    drag(await screen.findByRole('button', {name: /Issue a/}), col('Done'));
    expect((await screen.findByRole('alert')).textContent).toBe('nope');
    expect(within(col('Backlog')).getByRole('button', {name: /Issue a/})).toBeTruthy();
    expect(within(col('Done')).queryByRole('button', {name: /Issue a/})).toBeNull();
});

test('a live issue_updated moves the card', async () => {
    render(<IssueBoard project={project}/>);
    await screen.findByRole('button', {name: /Issue c/});
    act(() => wsHandlers[ev('issue_updated')]({data: {issue: mk('c', 3, 's3', {update_at: 9})}}));
    expect(within(col('Done')).getByRole('button', {name: /Issue c/})).toBeTruthy();
});

test('an unknown status gets a trailing No status column', async () => {
    mocked.listIssues.mockResolvedValue([mk('x', 1, 'gone')]);
    render(<IssueBoard project={project}/>);
    await screen.findByRole('region', {name: 'No status'});
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Backlog', 'Todo', 'Done', 'No status']);
});

test('column + creates an issue in that column', async () => {
    mocked.createIssue.mockResolvedValue(mk('n', 4, 's3', {title: 'Brand new'}));
    render(<IssueBoard project={project}/>);
    fireEvent.click(await screen.findByRole('button', {name: 'New issue in Done'}));
    const input = screen.getByLabelText('New issue title');
    fireEvent.change(input, {target: {value: 'Brand new'}});
    fireEvent.keyDown(input, {key: 'Enter'});
    await waitFor(() => expect(mocked.createIssue).toHaveBeenCalledWith('p', {title: 'Brand new', status_id: 's3'}));
    expect(await within(col('Done')).findByRole('button', {name: /Brand new/})).toBeTruthy();
});

test('the List/Board toggle persists per project in localStorage', async () => {
    const {unmount} = render(<TrackerMain/>);
    const board = await screen.findByRole('button', {name: 'Board'});
    expect(screen.getByRole('button', {name: 'List'}).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(board);
    expect(localStorage.getItem('wb.view.p')).toBe('board');
    expect(await screen.findByRole('region', {name: 'Backlog'})).toBeTruthy();
    unmount();
    resetState();
    render(<TrackerMain/>);
    expect((await screen.findByRole('button', {name: 'Board'})).getAttribute('aria-pressed')).toBe('true');
});

test('exactly 200 issues shows the first-page note', async () => {
    mocked.listIssues.mockResolvedValue(Array.from({length: 200}, (_, n) => mk(`i${n}`, n + 1, 's1')));
    render(<IssueBoard project={project}/>);
    expect(await screen.findByText('Showing the first 200 issues')).toBeTruthy();
});

test('a drop carrying only plain text from outside the page is ignored', async () => {
    render(<IssueBoard project={project}/>);
    await screen.findByRole('button', {name: /Issue a/});
    const data: Record<string, string> = {'text/plain': 'a'};
    fireEvent.drop(col('Done'), {dataTransfer: {getData: (t: string) => data[t] ?? ''}});
    expect(mocked.patchIssue).not.toHaveBeenCalled();
});
