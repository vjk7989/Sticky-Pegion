// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {getState, resetState} from '../store';
import type {Issue, Label, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    getIssueByKey: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const proj = (id: string): Project => ({id, team_id: 't', identifier: id.toUpperCase(), name: `Proj ${id}`, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const mk = (id: string, title: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'pa', number: Number(id.slice(1)), title, description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: Number(id.slice(1)), created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const label: Label = {id: 'l1', team_id: 't', name: 'bug', color: '#f00', created_by: 'u', create_at: 1, update_at: 1};
const issues = [mk('i1', 'Alpha task', {priority: 1, label_ids: ['l1']}), mk('i2', 'Beta task', {priority: 2})];

const setSearch = (search: string) => window.history.pushState({}, '', `/pigeon-loft/tracker${search}`);
const titles = () => screen.queryAllByText(/ task$/).map((e) => e.textContent);

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    setSearch('');
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.clear();
    const hostState = {entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me', profiles: {}}}};
    setHostStore({getState: () => hostState, subscribe: () => () => {}});
    mocked.listProjects.mockResolvedValue([proj('pa')]);
    mocked.getProject.mockResolvedValue({project: proj('pa'), statuses: [{id: 's1', project_id: 'pa', name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 0}], milestones: [], components: []});
    mocked.listIssues.mockResolvedValue(issues);
    mocked.listLabels.mockResolvedValue([label]);
});
afterEach(() => {
    setHostStore(null);
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
    setSearch('');
});

test('the URL drives the filters on mount and the list is filtered', async () => {
    setSearch('?label=l1');
    render(<TrackerMain/>);
    await screen.findByText('Alpha task');
    expect(titles()).toEqual(['Alpha task']);
    expect((screen.getByLabelText('Filter by label') as HTMLSelectElement).value).toBe('l1');
});

test('changing a filter writes the URL with replaceState and keeps ?issue=', async () => {
    setSearch('?issue=zz&keep=1');
    const replace = jest.spyOn(window.history, 'replaceState');
    const push = jest.spyOn(window.history, 'pushState');
    render(<TrackerMain/>);
    await screen.findByText('Beta task');
    fireEvent.change(screen.getByLabelText('Filter by priority'), {target: {value: '2'}});
    expect(replace).toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?issue=zz&keep=1&priority=2');
    expect(titles()).toEqual(['Beta task']);
    fireEvent.click(screen.getByRole('button', {name: 'Clear'}));
    expect(window.location.search).toBe('?issue=zz&keep=1');
    expect(titles()).toEqual(['Alpha task', 'Beta task']);
    replace.mockRestore();
    push.mockRestore();
});

test('the host browserHistory.replace is used when present', async () => {
    const replace = jest.fn();
    (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {listen: () => () => {}, replace}};
    render(<TrackerMain/>);
    await screen.findByText('Beta task');
    fireEvent.change(screen.getByLabelText('Filter by priority'), {target: {value: '1'}});
    expect(replace).toHaveBeenCalledWith('/pigeon-loft/tracker?priority=1');
    expect(titles()).toEqual(['Alpha task']);
});

test('back/forward restores the filters', async () => {
    render(<TrackerMain/>);
    await screen.findByText('Beta task');
    act(() => {
        setSearch('?priority=2');
        window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(titles()).toEqual(['Beta task']));
    act(() => {
        setSearch('');
        window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(titles()).toEqual(['Alpha task', 'Beta task']));
});

test('the board view filters too', async () => {
    localStorage.setItem('wb.view.pa', 'board');
    setSearch('?priority=1');
    render(<TrackerMain/>);
    await screen.findByText('Alpha task');
    expect(titles()).toEqual(['Alpha task']);
});

test('a filter that matches nothing shows the message and Clear filters resets it', async () => {
    setSearch('?label=deleted');
    render(<TrackerMain/>);
    expect(await screen.findByText(/No issues match these filters/)).toBeTruthy();
    expect(titles()).toEqual([]);
    fireEvent.click(screen.getByRole('button', {name: 'Clear filters'}));
    expect(screen.queryByText(/No issues match these filters/)).toBeNull();
    expect(window.location.search).toBe('');
    expect(titles()).toEqual(['Alpha task', 'Beta task']);
});

test('invalid priority in the URL is ignored', async () => {
    setSearch('?priority=9');
    render(<TrackerMain/>);
    await screen.findByText('Beta task');
    expect(titles()).toEqual(['Alpha task', 'Beta task']);
});

test('labels load once per team and project meta arrives with the project load', async () => {
    mocked.getProject.mockResolvedValue({project: proj('pa'), statuses: [{id: 's1', project_id: 'pa', name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 0}], milestones: [{id: 'm1', project_id: 'pa', name: 'v1', start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: 1}], components: []});
    render(<TrackerMain/>);
    await screen.findByText('Beta task');
    fireEvent.change(screen.getByLabelText('Filter by priority'), {target: {value: '2'}});
    expect(mocked.listLabels).toHaveBeenCalledTimes(1);
    expect(mocked.listLabels).toHaveBeenCalledWith('t');
    await waitFor(() => expect(Object.keys(getState().milestones.pa)).toEqual(['m1']));
    expect(getState().labels.t.l1.name).toBe('bug');
    expect(screen.getByLabelText('Filter by milestone').textContent).toContain('v1');
});

test('a labels load failure is logged and the UI keeps working', async () => {
    mocked.listLabels.mockRejectedValue(new Error('down'));
    render(<TrackerMain/>);
    await screen.findByText('Beta task');
    await waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(titles()).toEqual(['Alpha task', 'Beta task']);
});
