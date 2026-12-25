// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {dispatch, resetState} from '../store';
import type {Issue, IssueTemplate, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    listTeamUsers: jest.fn(),
    createIssue: jest.fn(),
    listIssueTemplates: jest.fn(),
    listTrackerViews: jest.fn(),
    bulkPatchIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const proj: Project = {id: 'pa', team_id: 't', identifier: 'PA', name: 'Proj', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const mk = (id: string, title: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'pa', number: Number(id.slice(1)), title, description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const issues = [mk('i1', 'Alpha', {priority: 1}), mk('i2', 'Beta', {priority: 2})];
const template = (id: string, name: string, title: string): IssueTemplate => ({id, project_id: 'pa', name, title, description: `${name} steps`, priority: 3, label_ids: ['l1'], created_by: 'u', create_at: 1, update_at: 1});

const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
const box = (name: string) => screen.getByRole('checkbox', {name}) as HTMLInputElement;

async function mount() {
    render(<TrackerMain/>);
    await screen.findByText('Alpha');
}

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    window.history.pushState({}, '', '/pigeon-loft/tracker');
    localStorage.clear();
    const hostState = {entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me', profiles: {}}}};
    setHostStore({getState: () => hostState, subscribe: () => () => {}});
    mocked.listProjects.mockResolvedValue([proj]);
    mocked.getProject.mockResolvedValue({project: proj, statuses: [{id: 's1', project_id: 'pa', name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 0}]});
    mocked.listIssues.mockResolvedValue(issues);
    mocked.listLabels.mockResolvedValue([]);
    mocked.listTeamUsers.mockResolvedValue({users: [], can_admin: false} as never);
    mocked.listIssueTemplates.mockResolvedValue([template('a', 'Bug', 'Bug: '), template('b', 'Task', 'Task: ')]);
});
afterEach(() => setHostStore(null));

test('a template fills an untouched title, keeps an edited one, and is sent with the new issue', async () => {
    mocked.createIssue.mockResolvedValue(mk('i3', 'Mine'));
    await mount();
    click('New issue in Todo');
    const input = screen.getByLabelText('New issue title') as HTMLInputElement;
    const pick = (value: string) => fireEvent.change(screen.getByLabelText('Template'), {target: {value}});
    await screen.findByLabelText('Template');
    pick('a');
    expect(input.value).toBe('Bug: ');
    pick('b');
    expect(input.value).toBe('Task: ');
    click('Drop template');
    expect(input.value).toBe('');
    fireEvent.change(input, {target: {value: 'Mine'}});
    pick('a');
    expect(input.value).toBe('Mine');
    expect(screen.getByText(/Using template: Bug/)).toBeTruthy();
    await act(async () => {
        fireEvent.keyDown(input, {key: 'Enter'});
    });
    expect(mocked.createIssue).toHaveBeenCalledWith('pa', {title: 'Mine', status_id: 's1', description: 'Bug steps', priority: 3, label_ids: ['l1']});
});

test('closing the Templates dialog loads the list in the New issue row again', async () => {
    await mount();
    click('New issue in Todo');
    await screen.findByRole('option', {name: 'Bug'});
    mocked.listIssueTemplates.mockResolvedValue([template('c', 'Chore', '')]);
    await act(async () => click('Templates'));
    await act(async () => click('Close'));
    expect(await screen.findByRole('option', {name: 'Chore'})).toBeTruthy();
    expect(screen.queryByRole('option', {name: 'Bug'})).toBeNull();
});

test('applying a saved view sets the filters and the layout', async () => {
    mocked.listTrackerViews.mockResolvedValue([{id: 'v1', project_id: 'pa', user_id: 'me', name: 'Urgent table', query: '?priority=1', view: 'table', shared: false, create_at: 1}]);
    await mount();
    await act(async () => click('Views'));
    await act(async () => click('Urgent table'));
    expect(window.location.search).toBe('?priority=1');
    expect(screen.getByRole('table', {name: 'Issues'})).toBeTruthy();
    expect(screen.queryByText('Beta')).toBeNull();
});

test.each(['List', 'Table'])('%s: tick boxes only while selecting, ticking opens nothing, a filter change ends it', async (layout) => {
    await mount();
    click(layout);
    await screen.findByText('Alpha');
    expect(screen.queryByRole('checkbox')).toBeNull();
    click('Select issues');
    fireEvent.click(box('Select PA-1 Alpha'));
    expect(box('Select PA-1 Alpha').checked).toBe(true);
    expect(screen.queryByRole('button', {name: 'Close'})).toBeNull();
    expect(screen.getByText('1 selected')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Filter by priority'), {target: {value: '1'}});
    expect(screen.queryByRole('checkbox', {name: /^Select PA/})).toBeNull();
    expect(screen.queryByText('1 selected')).toBeNull();
});

test('Select all shown follows the filters; after Apply the selection keeps the issues still shown', async () => {
    mocked.listIssues.mockResolvedValue([...issues, mk('i3', 'Gamma', {priority: 1})]);
    window.history.pushState({}, '', '/pigeon-loft/tracker?priority=1');
    await mount();
    click('Select issues');
    click('Select all shown');
    expect(screen.getByText('2 selected')).toBeTruthy();
    mocked.bulkPatchIssues.mockResolvedValue({issues: [mk('i1', 'Alpha', {priority: 2, update_at: 2}), mk('i3', 'Gamma', {priority: 1, update_at: 2})]});
    fireEvent.change(screen.getAllByLabelText('Priority')[0], {target: {value: '2'}});
    await act(async () => click('Apply'));
    expect(mocked.bulkPatchIssues).toHaveBeenCalledWith('pa', {issue_ids: ['i1', 'i3'], priority: 2});
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(box('Select PA-3 Gamma').checked).toBe(true);
});

test('an issue removed by someone else leaves the selection; the board offers none', async () => {
    await mount();
    click('Select issues');
    click('Select all shown');
    act(() => dispatch({type: 'issuesLoaded', issues: [issues[1]], replace: {projectId: 'pa'}}));
    expect(screen.getByText('1 selected')).toBeTruthy();
    act(() => dispatch({type: 'issuesLoaded', issues, replace: {projectId: 'pa'}}));
    await waitFor(() => expect(box('Select PA-1 Alpha').checked).toBe(false));
    click('Board');
    expect(screen.queryByRole('button', {name: 'Select issues'})).toBeNull();
    expect(screen.queryByRole('group', {name: 'Bulk edit'})).toBeNull();
});

test('selecting opens every group, and collapsed ones close again afterwards', async () => {
    await mount();
    const toggle = screen.getByRole('button', {name: /^Todo/}) as HTMLButtonElement;
    fireEvent.click(toggle);
    expect(screen.queryByText('Alpha')).toBeNull();
    click('Select issues');
    expect(box('Select PA-1 Alpha')).toBeTruthy();
    expect(toggle.disabled).toBe(true);
    click('Select issues');
    expect(screen.queryByText('Alpha')).toBeNull();
    expect(toggle.disabled).toBe(false);
});
