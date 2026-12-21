// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import TimeReport, {summarize} from './time_report';
import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetState} from '../store';
import type {Project, ProjectTimeRow} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getProjectTime: jest.fn(),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project = {id: 'p1', team_id: 't1', identifier: 'ABC', name: 'Alpha', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0} as Project;

const row = (over: Partial<ProjectTimeRow>): ProjectTimeRow => ({
    id: 'r',
    issue_id: 'i1',
    project_id: 'p1',
    user_id: 'u1',
    work_date: '2026-12-01',
    minutes: 60,
    note: '',
    created_by: 'u1',
    create_at: 1,
    update_at: 1,
    issue_number: 1,
    issue_title: 'First',
    issue_estimate_minutes: 120,
    ...over,
});

const ROWS = [
    row({id: 'a', user_id: 'u1', minutes: 60, issue_id: 'i1', issue_number: 1, issue_title: 'First', issue_estimate_minutes: 120}),
    row({id: 'b', user_id: 'u2', minutes: 90, issue_id: 'i1', issue_number: 1, issue_title: 'First', issue_estimate_minutes: 120}),
    row({id: 'c', user_id: 'u2', minutes: 30, issue_id: 'i2', issue_number: 2, issue_title: 'Second', issue_estimate_minutes: 0}),
];

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    localStorage.clear();
    mocked.getProjectTime.mockResolvedValue({reports: ROWS, truncated: false});
});

afterEach(() => setHostStore(null));

describe('summarize', () => {
    test('groups by person and issue and totals', () => {
        const s = summarize(ROWS);
        expect(s.total).toBe(180);
        expect(s.people.map((p) => [p.userId, p.minutes])).toEqual([['u2', 120], ['u1', 60]]);
        expect(s.issues.map((i) => [i.number, i.reported, i.estimate])).toEqual([[1, 150, 120], [2, 30, 0]]);
        expect(s.userIds).toEqual(['u1', 'u2']);
    });

    test('counts the estimate once per issue', () => {
        expect(summarize(ROWS).issues[0].estimate).toBe(120);
    });

    test('filters by user', () => {
        const s = summarize(ROWS, 'u1');
        expect(s.total).toBe(60);
        expect(s.people).toHaveLength(1);
        expect(s.issues.map((i) => i.number)).toEqual([1]);
        expect(s.issues[0].estimate).toBe(120);
    });

    test('breaks ties by name then number', () => {
        const rows = [
            row({id: '1', user_id: 'x', minutes: 10, issue_id: 'i9', issue_number: 9}),
            row({id: '2', user_id: 'y', minutes: 10, issue_id: 'i3', issue_number: 3}),
        ];
        const s = summarize(rows, undefined, {x: 'zed', y: 'amy'});
        expect(s.people.map((p) => p.name)).toEqual(['amy', 'zed']);
        expect(s.issues.map((i) => i.number)).toEqual([3, 9]);
    });

    test('empty input', () => {
        expect(summarize([])).toEqual({total: 0, people: [], issues: [], userIds: []});
    });
});

describe('TimeReport', () => {
    test('renders totals and both tables with the project identifier', async () => {
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        expect(screen.getByText(/Total:/).parentElement?.textContent).toContain('3h');
        expect(screen.getByText('ABC-1')).toBeTruthy();
        expect(screen.getByText('ABC-2')).toBeTruthy();
        expect(screen.getByText('Second')).toBeTruthy();
        expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Person', 'Time', 'Issue', 'Title', 'Estimate', 'Reported']);
        const [from, to] = [screen.getByLabelText('From') as HTMLInputElement, screen.getByLabelText('To') as HTMLInputElement];
        expect(mocked.getProjectTime).toHaveBeenCalledWith('p1', from.value, to.value);
        expect(from.value).toMatch(/^\d{4}-\d{2}-01$/);
    });

    test('user filter narrows the totals without refetching', async () => {
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        fireEvent.change(screen.getByLabelText('User'), {target: {value: 'u1'}});
        const tables = screen.getAllByRole('table');
        expect(within(tables[0]).queryByText('u2')).toBeNull();
        expect(within(tables[0]).getByText('u1')).toBeTruthy();
        expect(mocked.getProjectTime).toHaveBeenCalledTimes(1);
    });

    test('changing a date refetches', async () => {
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        fireEvent.change(screen.getByLabelText('From'), {target: {value: '2026-11-15'}});
        await waitFor(() => expect(mocked.getProjectTime).toHaveBeenCalledTimes(2));
        expect(mocked.getProjectTime.mock.calls[1][1]).toBe('2026-11-15');
    });

    test('from after to shows a message and does not fetch', async () => {
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        fireEvent.change(screen.getByLabelText('To'), {target: {value: '2000-01-01'}});
        expect(screen.getByText(/must not be after/)).toBeTruthy();
        expect(mocked.getProjectTime).toHaveBeenCalledTimes(1);
    });

    test('shows the truncated note', async () => {
        mocked.getProjectTime.mockResolvedValue({reports: ROWS, truncated: true});
        render(<TimeReport project={project}/>);
        await screen.findByText('Showing the first 5000 entries');
    });

    test('no truncated note otherwise', async () => {
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        expect(screen.queryByText('Showing the first 5000 entries')).toBeNull();
    });

    test('empty state', async () => {
        mocked.getProjectTime.mockResolvedValue({reports: [], truncated: false});
        render(<TimeReport project={project}/>);
        await screen.findByText('No time reported in this period.');
        expect(screen.queryByRole('table')).toBeNull();
    });

    test('load error uses an alert', async () => {
        mocked.getProjectTime.mockRejectedValue(new Error('nope'));
        render(<TimeReport project={project}/>);
        expect((await screen.findByRole('alert')).textContent).toBe('nope');
    });
});

describe('TrackerMain time view', () => {
    const host = {getState: () => ({entities: {teams: {currentTeamId: 't1'}}}), subscribe: () => () => {}};

    beforeEach(() => {
        setHostStore(host);
        mocked.listProjects.mockResolvedValue([project]);
        mocked.getProject.mockResolvedValue({project, statuses: []});
        mocked.listIssues.mockResolvedValue([]);
    });

    test('switches to the time view and back', async () => {
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /Alpha/});
        expect(screen.getByRole('button', {name: 'Time'}).getAttribute('aria-pressed')).toBe('false');
        fireEvent.click(screen.getByRole('button', {name: 'Time'}));
        await screen.findByText('By person');
        expect(screen.queryByText('Filters')).toBeNull();
        expect(localStorage.getItem('wb.view.p1')).toBe('time');
        fireEvent.click(screen.getByRole('button', {name: 'List'}));
        expect(screen.queryByText('By person')).toBeNull();
        expect(screen.queryByLabelText('From')).toBeNull();
    });

    test('readView accepts a stored time view', async () => {
        localStorage.setItem('wb.view.p1', 'time');
        render(<TrackerMain/>);
        await screen.findByText('By person');
        expect(screen.getByRole('button', {name: 'Time'}).getAttribute('aria-pressed')).toBe('true');
    });
});
