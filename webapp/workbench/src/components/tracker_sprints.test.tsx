// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment jsdom
 */

import '@testing-library/jest-dom';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {formatDueDate} from '../due_date';
import {pluginId} from '../manifest';
import {resetState, wsHandlers} from '../store';
import type {Issue, ProjectSprints, Sprint, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    getIssue: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    patchIssue: jest.fn(),
    bulkPatchIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const DAY = 86400000;
const START = Date.UTC(2026, 2, 2);
const project = {id: 'pa', team_id: 't', identifier: 'PA', name: 'Proj', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const statuses: Status[] = (['unstarted', 'completed', 'canceled'] as const).map((category, n) => ({id: category, project_id: 'pa', name: category, category, color: '#fff', sort_order: n}));
const mk = (n: number, title: string, extra: Partial<Issue> = {}): Issue => ({id: `i${n}`, project_id: 'pa', number: n, title: `${title} task`, description: '', status_id: 'unstarted', priority: 0, assignee_id: '', parent_id: '', sort_order: n, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const sprint = (n: number, closedAt = 0): Sprint => ({id: `s${n}`, project_id: 'pa', number: n, start_at: START + ((n - 2) * 14 * DAY), end_at: START + ((n - 1) * 14 * DAY), closed_at: closedAt});
const settings = {project_id: 'pa', length_weeks: 2, timezone: 'UTC', created_by: 'u', create_at: 1, update_at: 1};
const before: ProjectSprints = {settings, items: [sprint(1, 1), sprint(2), sprint(3)]};
const after: ProjectSprints = {settings, items: [sprint(1, 1), sprint(2, 2), sprint(3), sprint(4)]};

const issues = [
    mk(1, 'Alpha', {sprint_id: 's2'}),
    mk(2, 'Beta', {sprint_id: 's2', status_id: 'completed'}),
    mk(3, 'Gamma', {sprint_id: 's3'}),
    mk(4, 'Delta', {sprint_id: 's2', status_id: 'canceled'}),
    mk(5, 'Loose'),
];

function serve(sprints: ProjectSprints | undefined, list: Issue[]) {
    mocked.getProject.mockResolvedValue({project, statuses, milestones: [], components: [], sprints});
    mocked.listIssues.mockResolvedValue(list);
}

const titles = () => screen.queryAllByText(/ task$/).map((e) => e.textContent);

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    localStorage.clear();
    window.history.pushState({}, '', '/pigeon-loft/tracker');
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    // Sprint 2 is running: it ends on Mar 16.
    jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 2, 20));
    const hostState = {entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me', profiles: {}}}};
    setHostStore({getState: () => hostState, subscribe: () => () => {}});
    mocked.listProjects.mockResolvedValue([project]);
    mocked.listLabels.mockResolvedValue([]);
    serve(before, issues);
});

afterEach(() => {
    setHostStore(null);
    jest.restoreAllMocks();
});

async function start(search = '', view = 'list') {
    window.history.pushState({}, '', `/pigeon-loft/tracker${search}`);
    localStorage.setItem('wb.view.pa', view);
    render(<TrackerMain/>);
    await waitFor(() => expect(titles()).not.toEqual([]));
}

const rollover = () => act(async () => {
    wsHandlers[`custom_${pluginId}_sprints_changed`]({data: {project_id: 'pa'}});
});

test('current shows its sprint with dates and progress, and follows a rollover', async () => {
    await start('?sprint=current');
    expect(titles()).toEqual(['Alpha task', 'Beta task', 'Delta task']);
    expect(screen.getByText(`Sprint 2 · ${formatDueDate('2026-03-02')} – ${formatDueDate('2026-03-15')} · 2 of 3 done`)).toBeInTheDocument();

    serve(after, issues.map((i) => (i.id === 'i1' ? {...i, sprint_id: 's3', update_at: 2} : i)));
    await rollover();
    expect(titles()).toEqual(['Alpha task', 'Gamma task']);
    expect(screen.getByText(/^Sprint 3 · .* · 0 of 2 done$/)).toBeInTheDocument();
    expect(window.location.search).toBe('?sprint=current');
    expect(screen.getByLabelText('Filter by sprint')).toHaveValue('current');
});

test('the count covers the whole sprint whatever else is filtered', async () => {
    await start('?sprint=current&status=unstarted');
    expect(titles()).toEqual(['Alpha task']);
    expect(screen.getByText(/· 2 of 3 done$/)).toBeInTheDocument();
});

test('the count is hidden with 200 issues loaded', async () => {
    serve(before, Array.from({length: 200}, (_, n) => mk(n + 1, `n${n}`, {sprint_id: 's2'})));
    await start('?sprint=current');
    expect(screen.getByText(/^Sprint 2 · /)).not.toHaveTextContent('done');
});

test('a rollover drops issues no longer current from the bulk selection', async () => {
    await start('?sprint=current');
    fireEvent.click(screen.getByRole('button', {name: 'Select issues'}));
    fireEvent.click(screen.getByRole('button', {name: 'Select all shown'}));
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    serve(after, issues.map((i) => (i.id === 'i1' ? {...i, sprint_id: 's3', update_at: 2} : i)));
    await rollover();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
});

test('bulk edit offers No change, None and the open sprints', async () => {
    mocked.bulkPatchIssues.mockResolvedValue({issues: []});
    await start();
    fireEvent.click(screen.getByRole('button', {name: 'Select issues'}));
    fireEvent.click(screen.getByRole('button', {name: 'Select all shown'}));
    const select = within(screen.getByRole('group', {name: 'Bulk edit'})).getByLabelText('Sprint');
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['No change', 'None', 'Sprint 2', 'Sprint 3']);
    fireEvent.change(select, {target: {value: 's3'}});
    await act(async () => {
        fireEvent.click(screen.getByRole('button', {name: 'Apply'}));
    });
    expect(mocked.bulkPatchIssues).toHaveBeenCalledWith('pa', {issue_ids: ['i1', 'i2', 'i3', 'i4', 'i5'], sprint_id: 's3'});
});

test('the aside offers the open sprints plus its own closed one, and saves the choice', async () => {
    serve(after, issues.map((i) => (i.id === 'i1' ? {...i, sprint_id: 's2'} : i)));
    mocked.patchIssue.mockResolvedValue({...issues[0], sprint_id: 's4', update_at: 2});
    await start();
    await act(async () => {
        fireEvent.click(screen.getByText('Alpha task'));
    });
    const select = screen.getByLabelText<HTMLSelectElement>('Sprint');
    expect(select).toHaveValue('s2');
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['None', 'Sprint 2', 'Sprint 3', 'Sprint 4']);
    await act(async () => {
        fireEvent.change(select, {target: {value: 's4'}});
    });
    expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {sprint_id: 's4'});
});

test('the table has a Sprint column that sorts by number, issues without one last', async () => {
    await start('', 'table');
    fireEvent.click(screen.getByRole('button', {name: 'Sprint'}));
    expect(titles()).toEqual(['Alpha task', 'Beta task', 'Delta task', 'Gamma task', 'Loose task']);
    expect(screen.getAllByRole('cell', {name: 'Sprint 3'})).toHaveLength(1);
});

test('without sprints there is no sprint field, filter or column', async () => {
    serve({settings: null, items: []}, issues);
    await start('', 'table');
    expect(screen.queryByRole('button', {name: 'Sprint'})).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Filter by sprint')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Select issues'}));
    expect(screen.queryByLabelText('Sprint')).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Sprints'})).toBeInTheDocument();
});
