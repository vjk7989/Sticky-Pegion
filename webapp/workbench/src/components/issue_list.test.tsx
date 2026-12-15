// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import IssueList from './issue_list';

import * as client from '../client';
import {getState, resetState, wsHandlers} from '../store';
import type {Issue, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    createIssue: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};

const mkStatus = (id: string, name: string, category: Status['category'], sort: number): Status => ({id, project_id: 'p', name, category, color: '#fff', sort_order: sort});

// Deliberately out of order: the list must follow sort_order.
const statuses: Status[] = [
    mkStatus('s3', 'In Progress', 'started', 2),
    mkStatus('s1', 'Backlog', 'backlog', 0),
    mkStatus('s5', 'Canceled', 'canceled', 4),
    mkStatus('s2', 'Todo', 'unstarted', 1),
    mkStatus('s4', 'Done', 'completed', 3),
];

const mkIssue = (id: string, number: number, status: string, extra: Partial<Issue> = {}): Issue => ({
    id,
    project_id: 'p',
    number,
    title: `Issue ${id}`,
    description: '',
    status_id: status,
    priority: 0,
    assignee_id: '',
    parent_id: '',
    sort_order: 0,
    created_by: 'u',
    create_at: 1,
    update_at: 1,
    delete_at: 0,
    ...extra,
});

const ev = (name: string) => `custom_com.stickypigeon.workbench_${name}`;
const group = (name: string) => screen.getByRole('region', {name});

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    mocked.getProject.mockResolvedValue({project, statuses});
    mocked.listIssues.mockResolvedValue([]);
});

test('loads statuses and the first page, replacing the project issues', async () => {
    mocked.listIssues.mockResolvedValue([mkIssue('a', 1, 's2')]);
    resetState();
    render(<IssueList project={project}/>);

    await screen.findByText('Issue a');
    expect(mocked.getProject).toHaveBeenCalledWith('p');
    expect(mocked.listIssues).toHaveBeenCalledWith('p', {page: 0, per_page: 200});
});

test('a reload drops issues the server no longer returns (replace)', async () => {
    act(() => wsHandlers[ev('issue_created')]({data: {issue: mkIssue('stale', 9, 's1')}}));
    mocked.listIssues.mockResolvedValue([mkIssue('a', 1, 's2')]);

    render(<IssueList project={project}/>);

    await screen.findByText('Issue a');
    expect(screen.queryByText('Issue stale')).toBeNull();
});

test('groups follow the status sort_order and show counts', async () => {
    mocked.listIssues.mockResolvedValue([mkIssue('a', 1, 's2'), mkIssue('b', 2, 's2'), mkIssue('c', 3, 's4', {priority: 1})]);

    render(<IssueList project={project}/>);

    await screen.findByText('Issue a');
    const names = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(names).toEqual(['Backlog', 'Todo', 'In Progress', 'Done', 'Canceled']);
    expect(within(group('Todo')).getByRole('button', {name: /^Todo/}).textContent).toContain('2');
    expect(within(group('Done')).getByRole('button', {name: /^Done/}).textContent).toContain('1');
    expect(within(group('Backlog')).getByRole('button', {name: /^Backlog/}).textContent).toContain('0');
});

test('rows show the key, title, priority and assignee initials', async () => {
    mocked.listIssues.mockResolvedValue([mkIssue('a', 12, 's2', {priority: 1, assignee_id: 'ab123'})]);

    render(<IssueList project={project}/>);

    await screen.findByText('Issue a');
    const todo = group('Todo');
    expect(within(todo).getByText('TSK-12')).toBeTruthy();
    expect(within(todo).getByLabelText('Priority: Urgent')).toBeTruthy();
    expect(within(todo).getByText('AB')).toBeTruthy();
});

test('issues within a group are ordered by sort_order then number', async () => {
    mocked.listIssues.mockResolvedValue([mkIssue('a', 1, 's2', {sort_order: 5}), mkIssue('b', 2, 's2'), mkIssue('c', 3, 's2')]);

    render(<IssueList project={project}/>);

    await screen.findByText('Issue a');
    const titles = within(group('Todo')).getAllByText(/^Issue /).map((e) => e.textContent);
    expect(titles).toEqual(['Issue b', 'Issue c', 'Issue a']);
});

test('a group collapses and expands', async () => {
    mocked.listIssues.mockResolvedValue([mkIssue('a', 1, 's2')]);
    render(<IssueList project={project}/>);
    await screen.findByText('Issue a');

    const toggle = within(group('Todo')).getByRole('button', {name: /^Todo/});
    fireEvent.click(toggle);
    expect(screen.queryByText('Issue a')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain('1');

    fireEvent.click(toggle);
    expect(screen.getByText('Issue a')).toBeTruthy();
});

test('empty project shows the empty state and New issue opens the input in Todo', async () => {
    render(<IssueList project={project}/>);

    await screen.findByText('No issues yet');
    fireEvent.click(screen.getByRole('button', {name: 'New issue'}));

    expect(within(group('Todo')).getByLabelText('New issue title')).toBeTruthy();
});

test('Enter creates the issue in that group and shows the row', async () => {
    mocked.createIssue.mockResolvedValue(mkIssue('n', 1, 's3', {title: 'Fresh'}));
    render(<IssueList project={project}/>);
    await screen.findByText('No issues yet');

    fireEvent.click(screen.getByRole('button', {name: 'New issue in In Progress'}));
    const input = within(group('In Progress')).getByLabelText('New issue title');
    fireEvent.change(input, {target: {value: '  Fresh  '}});
    fireEvent.keyDown(input, {key: 'Enter'});

    await within(group('In Progress')).findByText('Fresh');
    expect(mocked.createIssue).toHaveBeenCalledWith('p', {title: 'Fresh', status_id: 's3'});
    expect(within(group('In Progress')).queryByLabelText('New issue title')).toBeNull();
});

test('Enter with a blank title does nothing; Escape cancels', async () => {
    render(<IssueList project={project}/>);
    await screen.findByText('No issues yet');

    fireEvent.click(screen.getByRole('button', {name: 'New issue in Todo'}));
    const input = within(group('Todo')).getByLabelText('New issue title');
    fireEvent.change(input, {target: {value: '   '}});
    fireEvent.keyDown(input, {key: 'Enter'});
    expect(mocked.createIssue).not.toHaveBeenCalled();

    fireEvent.keyDown(input, {key: 'Escape'});
    expect(within(group('Todo')).queryByLabelText('New issue title')).toBeNull();
});

test('a create error is shown inline and keeps the input', async () => {
    mocked.createIssue.mockRejectedValue(new client.ApiError('title: must be 1-256 characters', 400));
    render(<IssueList project={project}/>);
    await screen.findByText('No issues yet');

    fireEvent.click(screen.getByRole('button', {name: 'New issue in Todo'}));
    const input = within(group('Todo')).getByLabelText('New issue title');
    fireEvent.change(input, {target: {value: 'x'}});
    fireEvent.keyDown(input, {key: 'Enter'});

    expect((await screen.findByRole('alert')).textContent).toContain('must be 1-256');
    expect(within(group('Todo')).getByLabelText('New issue title')).toBeTruthy();
});

test('a live issue_created for this project appears in the right group; another project does not', async () => {
    render(<IssueList project={project}/>);
    await screen.findByText('No issues yet');

    act(() => wsHandlers[ev('issue_created')]({data: {issue: JSON.stringify(mkIssue('live', 1, 's4', {title: 'Live one'}))}}));
    act(() => wsHandlers[ev('issue_created')]({data: {issue: mkIssue('other', 1, 's4', {project_id: 'zzz', title: 'Elsewhere'})}}));

    await within(group('Done')).findByText('Live one');
    expect(screen.queryByText('Elsewhere')).toBeNull();
    expect(getState().issues).toHaveLength(2);

    act(() => wsHandlers[ev('issue_deleted')]({data: {issue_id: 'live', project_id: 'p'}}));
    await waitFor(() => expect(screen.queryByText('Live one')).toBeNull());
});

test('a load error is shown', async () => {
    mocked.listIssues.mockRejectedValue(new Error('boom'));

    render(<IssueList project={project}/>);

    expect((await screen.findByRole('alert')).textContent).toBe('boom');
});

test('switching project reloads for the new project', async () => {
    const other: Project = {...project, id: 'q', identifier: 'OTH', name: 'Other'};
    const {rerender} = render(<IssueList project={project}/>);
    await screen.findByText('No issues yet');

    rerender(<IssueList project={other}/>);

    await waitFor(() => expect(mocked.getProject).toHaveBeenLastCalledWith('q'));
    expect(mocked.listIssues).toHaveBeenLastCalledWith('q', {page: 0, per_page: 200});
});
