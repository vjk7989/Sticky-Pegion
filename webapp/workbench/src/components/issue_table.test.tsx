// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import IssueTable from './issue_table';
import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {dispatch, resetState, wsHandlers} from '../store';
import type {Issue, Label, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    getIssueByKey: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'pa', team_id: 't', identifier: 'TSK', name: 'Proj', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const statuses: Status[] = [
    {id: 's1', project_id: 'pa', name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 0},
    {id: 's2', project_id: 'pa', name: 'Done', category: 'completed', color: '#fff', sort_order: 1},
];
const label: Label = {id: 'l1', team_id: 't', name: 'bug', color: '#f00', created_by: 'u', create_at: 1, update_at: 1};
const mk = (n: number, title: string, extra: Partial<Issue> = {}): Issue => ({id: `i${n}`, project_id: 'pa', number: n, title, description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: n, created_by: 'u', create_at: 1, update_at: 1000 * n, delete_at: 0, ...extra});
const base = [
    mk(1, 'banana', {priority: 3, status_id: 's2', assignee_id: 'u2', label_ids: ['l1']}),
    mk(2, 'Apple', {priority: 1, milestone_id: 'm1', component_id: 'c1'}),
    mk(10, 'cherry', {priority: 3, assignee_id: 'u1', milestone_id: 'gone', label_ids: ['zz']}),
];

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    localStorage.clear();
    window.history.pushState({}, '', '/pigeon-loft/tracker');
    mocked.getProject.mockResolvedValue({project, statuses, milestones: [{id: 'm1', project_id: 'pa', name: 'v1', start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: 1}], components: [{id: 'c1', project_id: 'pa', name: 'api', created_by: 'u', create_at: 1, update_at: 1}]});
    mocked.listIssues.mockResolvedValue(base);
    mocked.listLabels.mockResolvedValue([label]);
    jest.spyOn(console, 'warn').mockImplementation(() => {});
});

async function renderTable(props: Partial<React.ComponentProps<typeof IssueTable>> = {}) {
    dispatch({type: 'labelsLoaded', teamId: 't', labels: [label]});
    dispatch({type: 'projectMetaLoaded', projectId: 'pa', milestones: [{id: 'm1', project_id: 'pa', name: 'v1', start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: 1}], components: [{id: 'c1', project_id: 'pa', name: 'api', created_by: 'u', create_at: 1, update_at: 1}]});
    const r = render(
        <IssueTable
            project={project}
            {...props}
        />,
    );
    await screen.findByText('banana');
    return r;
}

const col = (name: string) => screen.getByRole('button', {name});
const order = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent);
const cells = (rowKey: string) => within(screen.getByText(rowKey).closest('tr') as HTMLElement).getAllByRole('cell').map((c) => c.textContent);

test('renders a captioned table with column headers and one row per issue', async () => {
    await renderTable();
    expect(screen.getByRole('table', {name: 'Issues'})).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Key', 'Title', 'Status', 'Priority', 'Assignee', 'Milestone', 'Component', 'Labels', 'Updated']);
    expect(screen.getAllByRole('columnheader').every((h) => h.getAttribute('scope') === 'col')).toBe(true);
    expect(order()).toEqual(['TSK-1', 'TSK-2', 'TSK-10']);
});

test('cells show names, labels, and fall back to the em dash or Unavailable', async () => {
    await renderTable({names: {u1: 'alice'}});
    expect(cells('TSK-1').slice(0, 8)).toEqual(['TSK-1', 'banana', 'Done', 'Medium', 'u2', '—', '—', 'bug']);
    expect(cells('TSK-2').slice(0, 8)).toEqual(['TSK-2', 'Apple', 'Todo', 'Urgent', '—', 'v1', 'api', '—']);
    expect(cells('TSK-10').slice(0, 8)).toEqual(['TSK-10', 'cherry', 'Todo', 'Medium', 'alice', 'Unavailable', '—', 'Unavailable']);
});

test('headers start unsorted and aria-sort follows the clicks', async () => {
    await renderTable();
    const th = (n: string) => col(n).closest('th') as HTMLElement;
    expect(th('Title').getAttribute('aria-sort')).toBe('none');
    fireEvent.click(col('Title'));
    expect(th('Title').getAttribute('aria-sort')).toBe('ascending');
    expect(th('Key').getAttribute('aria-sort')).toBe('none');
    fireEvent.click(col('Title'));
    expect(th('Title').getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(col('Key'));
    expect(th('Title').getAttribute('aria-sort')).toBe('none');
    expect(th('Key').getAttribute('aria-sort')).toBe('ascending');
});

test('text sorts case-insensitively, toggling direction', async () => {
    await renderTable();
    fireEvent.click(col('Title'));
    expect(order()).toEqual(['TSK-2', 'TSK-1', 'TSK-10']);
    fireEvent.click(col('Title'));
    expect(order()).toEqual(['TSK-10', 'TSK-1', 'TSK-2']);
});

test('Key sorts by number, not text', async () => {
    await renderTable();
    fireEvent.click(col('Key'));
    expect(order()).toEqual(['TSK-1', 'TSK-2', 'TSK-10']);
    fireEvent.click(col('Key'));
    expect(order()).toEqual(['TSK-10', 'TSK-2', 'TSK-1']);
});

test('Priority sorts numerically and ties keep the list order in both directions', async () => {
    await renderTable();
    fireEvent.click(col('Priority'));
    expect(order()).toEqual(['TSK-2', 'TSK-1', 'TSK-10']);
    fireEvent.click(col('Priority'));
    expect(order()).toEqual(['TSK-1', 'TSK-10', 'TSK-2']);
});

test('Status, Assignee, Milestone and Updated sort', async () => {
    await renderTable({names: {u1: 'alice'}});
    fireEvent.click(col('Status'));
    expect(order()).toEqual(['TSK-2', 'TSK-10', 'TSK-1']); // workflow order: Todo, Todo, Done
    fireEvent.click(col('Assignee'));
    expect(order()).toEqual(['TSK-10', 'TSK-1', 'TSK-2']); // alice, u2, em dash (sorts after letters? no: em dash > 'u')
});

test('Updated sorts numerically', async () => {
    await renderTable();
    fireEvent.click(col('Updated'));
    fireEvent.click(col('Updated'));
    expect(order()).toEqual(['TSK-10', 'TSK-2', 'TSK-1']);
});

test('filters are applied', async () => {
    await renderTable({filters: {priority: '3'}});
    expect(order()).toEqual(['TSK-1', 'TSK-10']);
});

test('clicking a row, or the title button, selects the issue', async () => {
    const onSelectIssue = jest.fn();
    await renderTable({onSelectIssue});
    fireEvent.click(screen.getByText('Apple').closest('tr') as HTMLElement);
    expect(onSelectIssue).toHaveBeenLastCalledWith('i2');
    fireEvent.click(screen.getByRole('button', {name: 'cherry'}));
    expect(onSelectIssue).toHaveBeenCalledTimes(2);
    expect(onSelectIssue).toHaveBeenLastCalledWith('i10');
});

test('the selected row is marked', async () => {
    await renderTable({selectedIssueId: 'i2'});
    expect((screen.getByText('Apple').closest('tr') as HTMLElement).getAttribute('aria-selected')).toBe('true');
});

test('onDetail receives the project detail', async () => {
    const onDetail = jest.fn();
    await renderTable({onDetail});
    expect(onDetail).toHaveBeenCalledWith(expect.objectContaining({statuses}));
});

test('websocket updates re-render rows, including when sorted', async () => {
    await renderTable();
    fireEvent.click(col('Title'));
    act(() => {
        wsHandlers['custom_com.stickypigeon.workbench_issue_updated']({data: {issue: {...mk(10, 'aardvark'), update_at: 99999}}});
        wsHandlers['custom_com.stickypigeon.workbench_issue_created']({data: {issue: mk(11, 'zebra')}});
    });
    expect(order()).toEqual(['TSK-10', 'TSK-2', 'TSK-1', 'TSK-11']);
});

test('a load error shows an alert', async () => {
    mocked.listIssues.mockRejectedValue(new Error('down'));
    render(<IssueTable project={project}/>);
    expect((await screen.findByRole('alert')).textContent).toBe('down');
});

describe('in the tracker', () => {
    beforeEach(() => {
        const hostState = {entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me', profiles: {u1: {username: 'alice'}}}}};
        setHostStore({getState: () => hostState, subscribe: () => () => {}});
        mocked.listProjects.mockResolvedValue([project]);
    });
    afterEach(() => setHostStore(null));

    test('the Table view toggle shows the table and persists for the project', async () => {
        const first = render(<TrackerMain/>);
        await screen.findByRole('heading', {level: 2});
        fireEvent.click(screen.getByRole('button', {name: 'Table'}));
        expect(await screen.findByRole('table')).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Table'}).getAttribute('aria-pressed')).toBe('true');
        expect(localStorage.getItem('wb.view.pa')).toBe('table');
        first.unmount();
        render(<TrackerMain/>);
        expect(await screen.findByRole('table')).toBeTruthy();
    });

    test('filters apply in the table, survive a view change, and an empty match shows the tracker message', async () => {
        localStorage.setItem('wb.view.pa', 'table');
        window.history.pushState({}, '', '/pigeon-loft/tracker?priority=3&keep=1');
        render(<TrackerMain/>);
        await screen.findByText('cherry');
        expect(order()).toEqual(['TSK-1', 'TSK-10']);
        expect(cells('TSK-10')[4]).toBe('alice');
        fireEvent.click(screen.getByRole('button', {name: 'List'}));
        expect(screen.queryByRole('table')).toBeNull();
        expect(window.location.search).toBe('?priority=3&keep=1');
        fireEvent.click(screen.getByRole('button', {name: 'Table'}));
        await screen.findByRole('option', {name: 'v1'});
        fireEvent.change(screen.getByLabelText('Filter by milestone'), {target: {value: 'm1'}});
        expect(await screen.findByText(/No issues match these filters/)).toBeTruthy();
        expect(order()).toEqual([]);
        fireEvent.click(screen.getByRole('button', {name: 'Clear filters'}));
        await waitFor(() => expect(order()).toEqual(['TSK-1', 'TSK-2', 'TSK-10']));
    });

    test('clicking a row opens the aside', async () => {
        localStorage.setItem('wb.view.pa', 'table');
        mocked.getIssueByKey.mockResolvedValue(base[1]);
        render(<TrackerMain/>);
        fireEvent.click((await screen.findByText('Apple')).closest('tr') as HTMLElement);
        expect(await screen.findByRole('complementary', {name: 'Issue details'})).toBeTruthy();
    });
});
