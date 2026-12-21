// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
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

const proj = (id: string, identifier: string, name: string): Project => ({id, team_id: 't1', identifier, name, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const project = proj('p1', 'ABC', 'Alpha');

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
    row({id: 'a', user_id: 'u1', minutes: 60}),
    row({id: 'b', user_id: 'u2', minutes: 90}),
    row({id: 'c', user_id: 'u2', minutes: 30, issue_id: 'i2', issue_number: 2, issue_title: 'Second', issue_estimate_minutes: 0}),
];

function deferred<T>() {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return {promise, resolve};
}

const flush = () => act(async () => {
    await new Promise((r) => setTimeout(r, 0));
});

const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const setDate = (label: string, value: string) => fireEvent.change(input(label), {target: {value}});
const totalText = () => screen.getByText(/Total:/).parentElement?.textContent;

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    localStorage.clear();
    mocked.getProjectTime.mockResolvedValue({reports: ROWS, truncated: false});
});

afterEach(() => setHostStore(null));

describe('summarize edges', () => {
    test('equal minutes and equal names fall back to user id order', () => {
        const rows = [
            row({id: '1', user_id: 'zz', minutes: 10}),
            row({id: '2', user_id: 'aa', minutes: 10}),
            row({id: '3', user_id: 'mm', minutes: 10}),
        ];
        const s = summarize(rows, undefined, {zz: 'sam', aa: 'sam', mm: 'sam'});
        expect(s.people.map((p) => p.userId)).toEqual(['aa', 'mm', 'zz']);
    });

    test('order is independent of row order', () => {
        const rows = [
            row({id: '1', user_id: 'b', minutes: 10, issue_id: 'i5', issue_number: 5}),
            row({id: '2', user_id: 'a', minutes: 10, issue_id: 'i2', issue_number: 2}),
            row({id: '3', user_id: 'c', minutes: 10, issue_id: 'i9', issue_number: 9}),
        ];
        const forward = summarize(rows);
        const backward = summarize([...rows].reverse());
        expect(backward.people).toEqual(forward.people);
        expect(backward.issues).toEqual(forward.issues);
        expect(forward.issues.map((i) => i.number)).toEqual([2, 5, 9]);
    });

    test('names fall back to the user id', () => {
        const s = summarize([row({user_id: 'ghost'})], undefined, {});
        expect(s.people[0].name).toBe('ghost');
    });

    test('a user with no rows gives zero totals but keeps every user id', () => {
        const s = summarize(ROWS, 'nobody');
        expect(s.total).toBe(0);
        expect(s.people).toEqual([]);
        expect(s.issues).toEqual([]);
        expect(s.userIds).toEqual(['u1', 'u2']);
    });

    test('estimate is counted once even with many rows on one issue', () => {
        const rows = [1, 2, 3, 4].map((n) => row({id: `r${n}`, minutes: 15, issue_estimate_minutes: 500}));
        const s = summarize(rows);
        expect(s.issues).toHaveLength(1);
        expect(s.issues[0].estimate).toBe(500);
        expect(s.issues[0].reported).toBe(60);
    });

    test('does not mutate the input rows', () => {
        const rows = ROWS.map((r) => ({...r}));
        summarize(rows, 'u2');
        expect(rows).toEqual(ROWS);
    });
});

describe('TimeReport range edges', () => {
    test('From equal to To is allowed and fetched', async () => {
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        setDate('From', '2026-12-05');
        setDate('To', '2026-12-05');
        await waitFor(() => expect(mocked.getProjectTime).toHaveBeenLastCalledWith('p1', '2026-12-05', '2026-12-05'));
        expect(screen.queryByText(/must not be after/)).toBeNull();
    });

    test('From after To hides old results, does not fetch, uses no alert; fixing it refetches', async () => {
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        const to = input('To').value;
        setDate('From', '2999-01-01');
        expect(screen.getByText(/must not be after/)).toBeTruthy();
        expect(screen.queryByText('By person')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
        await flush();
        expect(mocked.getProjectTime).toHaveBeenCalledTimes(1);
        setDate('From', to);
        await waitFor(() => expect(mocked.getProjectTime).toHaveBeenCalledTimes(2));
        expect(mocked.getProjectTime).toHaveBeenLastCalledWith('p1', to, to);
        expect(screen.queryByText(/must not be after/)).toBeNull();
    });

    test('From one day after To is rejected', async () => {
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        setDate('From', '2026-12-06');
        setDate('To', '2026-12-05');
        expect(screen.getByText(/must not be after/)).toBeTruthy();
    });

    test('a cleared date does not fetch and shows no message', async () => {
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        setDate('From', '');
        await flush();
        expect(mocked.getProjectTime).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(/must not be after/)).toBeNull();
        expect(screen.queryByText('By person')).toBeNull();
    });

    test('an older response arriving late does not overwrite the newer range', async () => {
        const slow = deferred<{reports: ProjectTimeRow[]; truncated: boolean}>();
        mocked.getProjectTime.mockImplementation((_p, from) => {
            if (from === '2026-11-01') {
                return slow.promise;
            }
            if (from === '2026-10-01') {
                return Promise.resolve({reports: [row({issue_title: 'Newer'})], truncated: false});
            }
            return Promise.resolve({reports: ROWS, truncated: false});
        });
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        setDate('From', '2026-11-01');
        setDate('From', '2026-10-01');
        await screen.findByText('Newer');
        await act(async () => {
            slow.resolve({reports: [row({issue_title: 'Older'})], truncated: true});
        });
        await flush();
        expect(screen.getByText('Newer')).toBeTruthy();
        expect(screen.queryByText('Older')).toBeNull();
        expect(screen.queryByText('Showing the first 5000 entries')).toBeNull();
    });

    test('a load error clears when the next range loads', async () => {
        mocked.getProjectTime.mockRejectedValueOnce(new Error('nope'));
        render(<TimeReport project={project}/>);
        await screen.findByRole('alert');
        expect(screen.queryByRole('table')).toBeNull();
        setDate('From', '2026-11-01');
        await screen.findByText('By person');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a non-Error rejection uses the generic message', async () => {
        mocked.getProjectTime.mockRejectedValue('weird');
        render(<TimeReport project={project}/>);
        expect((await screen.findByRole('alert')).textContent).toBe('Could not load time reports.');
    });
});

describe('TimeReport user filter edges', () => {
    test('the chosen user resets to All when they are missing from new rows', async () => {
        mocked.getProjectTime.mockImplementation(async (_p, from) => (from === '2026-11-01' ? {reports: [row({user_id: 'u2', minutes: 45})], truncated: false} : {reports: ROWS, truncated: false}));
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        fireEvent.change(screen.getByLabelText('User'), {target: {value: 'u1'}});
        expect(totalText()).toContain('1h');
        setDate('From', '2026-11-01');
        await waitFor(() => expect(totalText()).toContain('45m'));
        expect((screen.getByLabelText('User') as HTMLSelectElement).value).toBe('');
        expect(within(screen.getAllByRole('table')[0]).getByText('u2')).toBeTruthy();
    });

    test('options are All plus one per user, sorted by host username', async () => {
        const state = {entities: {users: {profiles: {u1: {username: 'zoe'}, u2: {username: 'adam'}}}}};
        setHostStore({getState: () => state, subscribe: () => () => {}});
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        const options = Array.from((screen.getByLabelText('User') as HTMLSelectElement).options).map((o) => [o.value, o.textContent]);
        expect(options).toEqual([['', 'All'], ['u2', 'adam'], ['u1', 'zoe']]);
        expect(within(screen.getAllByRole('table')[0]).getByText('adam')).toBeTruthy();
    });

    test('filtering keeps the issue estimate and shows the filtered total', async () => {
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        fireEvent.change(screen.getByLabelText('User'), {target: {value: 'u2'}});
        expect(totalText()).toContain('2h');
        const issues = within(screen.getAllByRole('table')[1]).getAllByRole('row').slice(1).map((r) => r.textContent);
        expect(issues).toEqual(['ABC-1First2h1h 30m', 'ABC-2Second0h30m']);
    });
});

describe('TimeReport rendering edges', () => {
    test('issue keys use the project identifier and number', async () => {
        render(<TimeReport project={proj('p1', 'ZETA', 'Zeta')}/>);
        await screen.findByText('ZETA-1');
        expect(screen.getByText('ZETA-2')).toBeTruthy();
        expect(screen.queryByText('ABC-1')).toBeNull();
    });

    test('truncated with no rows shows the empty state', async () => {
        mocked.getProjectTime.mockResolvedValue({reports: [], truncated: true});
        render(<TimeReport project={project}/>);
        await screen.findByText('No time reported in this period.');
        expect(screen.queryByText(/Total:/)).toBeNull();
    });

    test('date inputs are labelled and the region is named', async () => {
        render(<TimeReport project={project}/>);
        await screen.findByText('By person');
        expect(input('From').type).toBe('date');
        expect(input('To').type).toBe('date');
        expect(screen.getByRole('region', {name: 'Time report'})).toBeTruthy();
    });
});

describe('TrackerMain time view edges', () => {
    const host = {getState: () => ({entities: {teams: {currentTeamId: 't1'}}}), subscribe: () => () => {}};
    const beta = proj('p2', 'BBB', 'Beta');

    beforeEach(() => {
        setHostStore(host);
        mocked.listProjects.mockResolvedValue([project, beta]);
        mocked.getProject.mockImplementation(async (id) => ({project: id === 'p2' ? beta : project, statuses: []}));
        mocked.listIssues.mockResolvedValue([]);
    });

    const pressed = (name: string) => screen.getByRole('button', {name}).getAttribute('aria-pressed');

    test.each(['gantt', 'TIME', 'Time', ''])('readView ignores stored view %p', async (stored) => {
        localStorage.setItem('wb.view.p1', stored);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /Alpha/});
        expect(pressed('List')).toBe('true');
        expect(pressed('Time')).toBe('false');
        await flush();
        expect(mocked.getProjectTime).not.toHaveBeenCalled();
    });

    test.each(['list', 'board', 'table'])('FilterBar shows in the %s view', async (v) => {
        localStorage.setItem('wb.view.p1', v);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /Alpha/});
        expect(screen.getByLabelText('Filters')).toBeTruthy();
        expect(screen.queryByLabelText('Time report')).toBeNull();
    });

    test('FilterBar is hidden in the Time view', async () => {
        localStorage.setItem('wb.view.p1', 'time');
        render(<TrackerMain/>);
        await screen.findByText('By person');
        expect(screen.queryByLabelText('Filters')).toBeNull();
        expect(pressed('Time')).toBe('true');
    });

    test('switching project in the Time view refetches for the new project', async () => {
        localStorage.setItem('wb.view.p1', 'time');
        localStorage.setItem('wb.view.p2', 'time');
        mocked.getProjectTime.mockImplementation(async (id) => ({reports: [row({project_id: id, issue_title: `title ${id}`})], truncated: false}));
        render(<TrackerMain/>);
        await screen.findByText('ABC-1');
        fireEvent.click(screen.getByRole('button', {name: /^(?!Manage).*Beta/}));
        await screen.findByText('title p2');
        expect(mocked.getProjectTime).toHaveBeenLastCalledWith('p2', expect.any(String), expect.any(String));
        expect(screen.getByText('BBB-1')).toBeTruthy();
        expect(screen.queryByText('title p1')).toBeNull();
    });

    test('switching project in the Time view never shows the old project rows under the new key', async () => {
        localStorage.setItem('wb.view.p1', 'time');
        localStorage.setItem('wb.view.p2', 'time');
        const slow = deferred<{reports: ProjectTimeRow[]; truncated: boolean}>();
        mocked.getProjectTime.mockImplementation((id) => (id === 'p2' ? slow.promise : Promise.resolve({reports: [row({issue_title: 'title p1'})], truncated: false})));
        render(<TrackerMain/>);
        await screen.findByText('title p1');
        fireEvent.click(screen.getByRole('button', {name: /^(?!Manage).*Beta/}));
        await screen.findByRole('heading', {name: /Beta/});
        expect(screen.queryByText('title p1')).toBeNull();
        await act(async () => {
            slow.resolve({reports: [row({project_id: 'p2', issue_title: 'title p2'})], truncated: false});
        });
        await screen.findByText('title p2');
    });

    test('switching project with a list stored for it leaves the Time view', async () => {
        localStorage.setItem('wb.view.p1', 'time');
        render(<TrackerMain/>);
        await screen.findByText('By person');
        fireEvent.click(screen.getByRole('button', {name: /^(?!Manage).*Beta/}));
        await screen.findByRole('heading', {name: /Beta/});
        expect(pressed('List')).toBe('true');
        expect(screen.queryByLabelText('Time report')).toBeNull();
        expect(screen.getByLabelText('Filters')).toBeTruthy();
    });
});
