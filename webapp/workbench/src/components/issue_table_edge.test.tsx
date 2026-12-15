// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import IssueTable from './issue_table';
import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {dispatch, resetState, wsHandlers} from '../store';
import type {Component, Issue, Label, Milestone, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    getIssueByKey: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const ev = (name: string) => `custom_com.stickypigeon.workbench_${name}`;

const project: Project = {id: 'pa', team_id: 't', identifier: 'TSK', name: 'Alpha', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const other: Project = {...project, id: 'pb', identifier: 'OTH', name: 'Other'};

// Workflow order (sort_order) differs from name order on purpose: Backlog, Todo, Done.
const statuses: Status[] = [
    {id: 's3', project_id: 'pa', name: 'Done', category: 'completed', color: '#fff', sort_order: 2},
    {id: 's1', project_id: 'pa', name: 'Backlog', category: 'backlog', color: '#fff', sort_order: 0},
    {id: 's2', project_id: 'pa', name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 1},
];
const labels: Label[] = [
    {id: 'l1', team_id: 't', name: 'bug', color: '#f00', created_by: 'u', create_at: 1, update_at: 1},
    {id: 'l2', team_id: 't', name: 'api', color: '#0f0', created_by: 'u', create_at: 1, update_at: 1},
    {id: 'l3', team_id: 't', name: 'Zeta', color: '#00f', created_by: 'u', create_at: 1, update_at: 1},
];
const milestones: Milestone[] = [{id: 'm1', project_id: 'pa', name: 'v1', start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: 1}];
const components: Component[] = [{id: 'c1', project_id: 'pa', name: 'api', created_by: 'u', create_at: 1, update_at: 1}];

const mk = (n: number, title: string, extra: Partial<Issue> = {}): Issue => ({id: `i${n}`, project_id: 'pa', number: n, title, description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: n, created_by: 'u', create_at: 1, update_at: 1000 * n, delete_at: 0, ...extra});

beforeEach(() => {
    jest.resetAllMocks();
    jest.restoreAllMocks();
    resetState();
    localStorage.clear();
    window.history.pushState({}, '', '/pigeon-loft/tracker');
    mocked.getProject.mockImplementation(async (id: string) => (id === 'pb' ? {project: other, statuses: statuses.map((s) => ({...s, project_id: 'pb'})), milestones: [], components: []} : {project, statuses, milestones, components}));
    mocked.listIssues.mockImplementation(async (id: string) => (id === 'pb' ? [mk(50, 'other issue', {id: 'o50', project_id: 'pb'})] : [mk(1, 'one'), mk(2, 'two'), mk(3, 'three')]));
    mocked.listLabels.mockResolvedValue(labels);
    jest.spyOn(console, 'warn').mockImplementation(() => {});
});

async function renderTable(issues: Issue[], props: Partial<React.ComponentProps<typeof IssueTable>> = {}) {
    mocked.listIssues.mockResolvedValue(issues);
    dispatch({type: 'labelsLoaded', teamId: 't', labels});
    dispatch({type: 'projectMetaLoaded', projectId: 'pa', milestones, components});
    const r = render(
        <IssueTable
            project={project}
            {...props}
        />,
    );
    await waitFor(() => expect(mocked.getProject).toHaveBeenCalled());
    if (issues.length > 0) {
        await screen.findByText(`TSK-${issues[0].number}`);
    }

    // Statuses arrive with getProject; wait until the status column is populated.
    await waitFor(() => expect(screen.queryAllByRole('row').length).toBe(issues.length + 1));
    return r;
}

const col = (name: string) => screen.getByRole('button', {name});
const th = (name: string) => col(name).closest('th') as HTMLElement;
const order = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent);
const cellsOf = (rowKey: string) => within(screen.getByText(rowKey).closest('tr') as HTMLElement).getAllByRole('cell').map((c) => c.textContent);
const COL_INDEX = {Key: 0, Title: 1, Status: 2, Priority: 3, Assignee: 4, Milestone: 5, Component: 6, Labels: 7, Updated: 8};

describe('sorting edges', () => {
    test('priority: "No priority" (0) sorts LAST ascending and FIRST descending', async () => {
        await renderTable([
            mk(1, 'a', {priority: 4}),
            mk(2, 'b', {priority: 0}),
            mk(3, 'c', {priority: 1}),
            mk(4, 'd', {priority: 3}),
            mk(5, 'e', {priority: 2}),
        ]);
        fireEvent.click(col('Priority'));
        expect(order()).toEqual(['TSK-3', 'TSK-5', 'TSK-4', 'TSK-1', 'TSK-2']);
        expect(cellsOf('TSK-2')[COL_INDEX.Priority]).toBe('No priority');
        fireEvent.click(col('Priority'));
        expect(order()).toEqual(['TSK-2', 'TSK-1', 'TSK-4', 'TSK-5', 'TSK-3']);
    });

    test('status sorts by workflow position (sort_order), not by name', async () => {
        await renderTable([
            mk(1, 'a', {status_id: 's2'}), // status Todo, workflow 1
            mk(2, 'b', {status_id: 's3'}), // Done (workflow 2)
            mk(3, 'c', {status_id: 's1'}), // Backlog (workflow 0)
        ]);
        await waitFor(() => expect(cellsOf('TSK-1')[COL_INDEX.Status]).toBe('Todo'));
        fireEvent.click(col('Status'));

        // Workflow order: Backlog, Todo, Done (name order would be Backlog, Done, Todo).
        expect(order()).toEqual(['TSK-3', 'TSK-1', 'TSK-2']);
    });

    test('status with an unknown id shows Unavailable and sorts last', async () => {
        await renderTable([
            mk(1, 'a', {status_id: 'gone'}),
            mk(2, 'b', {status_id: 's2'}),
            mk(3, 'c', {status_id: 's1'}),
        ]);
        await waitFor(() => expect(cellsOf('TSK-1')[COL_INDEX.Status]).toBe('Unavailable'));
        fireEvent.click(col('Status'));
        expect(order()).toEqual(['TSK-3', 'TSK-2', 'TSK-1']); // backlog, todo, unavailable
    });

    test('labels sort by the issue\'s label names, sorted within the issue and joined, lowercase', async () => {
        await renderTable([
            mk(1, 'a', {label_ids: ['l3']}), // "zeta"
            mk(2, 'b', {label_ids: ['l1', 'l2']}), // "bug, api"
            mk(3, 'c', {label_ids: ['l2', 'l3']}), // "api, zeta"
            mk(4, 'd', {label_ids: ['l2']}), // "api"
            mk(5, 'e', {label_ids: ['l1', 'zz']}), // "bug, unavailable"
        ]);
        expect(cellsOf('TSK-5')[COL_INDEX.Labels]).toBe('bugUnavailable');
        fireEvent.click(col('Labels'));

        // Keys: "zeta", "api, bug", "api, zeta", "api", "bug, unavailable".
        expect(order()).toEqual(['TSK-4', 'TSK-2', 'TSK-3', 'TSK-5', 'TSK-1']);
    });

    test('labels: an issue with no labels sorts last ascending, and its cell shows the em dash', async () => {
        await renderTable([
            mk(1, 'a', {label_ids: ['l1']}),
            mk(2, 'b'),
            mk(3, 'c', {label_ids: []}),
        ]);
        expect(cellsOf('TSK-2')[COL_INDEX.Labels]).toBe('—');
        expect(cellsOf('TSK-3')[COL_INDEX.Labels]).toBe('—');
        fireEvent.click(col('Labels'));
        expect(order()).toEqual(['TSK-1', 'TSK-2', 'TSK-3']);
    });

    test('milestone: real names, then Unavailable, then the em dash; descending is the exact reverse', async () => {
        await renderTable([
            mk(1, 'a'), // —
            mk(2, 'b', {milestone_id: 'm1'}), // v1
            mk(3, 'c', {milestone_id: 'gone'}), // Unavailable
            mk(4, 'd', {milestone_id: 'm2'}), // Alpha
        ]);
        act(() => dispatch({type: 'milestoneUpserted', milestone: {...milestones[0], id: 'm2', name: 'Alpha'}}));
        expect(cellsOf('TSK-1')[COL_INDEX.Milestone]).toBe('—');
        expect(cellsOf('TSK-3')[COL_INDEX.Milestone]).toBe('Unavailable');
        fireEvent.click(col('Milestone'));
        expect(order()).toEqual(['TSK-4', 'TSK-2', 'TSK-3', 'TSK-1']);
        fireEvent.click(col('Milestone'));
        expect(order()).toEqual(['TSK-1', 'TSK-3', 'TSK-2', 'TSK-4']);
    });

    test('component sorts the same way as milestone', async () => {
        await renderTable([
            mk(1, 'a'),
            mk(2, 'b', {component_id: 'gone'}),
            mk(3, 'c', {component_id: 'c1'}),
        ]);
        fireEvent.click(col('Component'));
        expect(order()).toEqual(['TSK-3', 'TSK-2', 'TSK-1']); // api, unavailable, —
    });

    test('assignee falls back to the raw id when the name is missing and sorts on it case-insensitively', async () => {
        await renderTable([
            mk(1, 'a', {assignee_id: 'Zed-id'}),
            mk(2, 'b', {assignee_id: 'u1'}),
            mk(3, 'c'),
            mk(4, 'd', {assignee_id: 'abc-id'}),
        ], {names: {u1: 'mallory'}});
        expect(cellsOf('TSK-1')[COL_INDEX.Assignee]).toBe('Zed-id');
        expect(cellsOf('TSK-3')[COL_INDEX.Assignee]).toBe('—');
        fireEvent.click(col('Assignee'));
        expect(order()).toEqual(['TSK-4', 'TSK-2', 'TSK-1', 'TSK-3']);
    });

    test('ties keep list order in BOTH directions (not reversed under descending)', async () => {
        await renderTable([
            mk(1, 'a', {priority: 2}),
            mk(2, 'b', {priority: 1}),
            mk(3, 'c', {priority: 2}),
            mk(4, 'd', {priority: 1}),
            mk(5, 'e', {priority: 2}),
        ]);
        fireEvent.click(col('Priority'));
        expect(order()).toEqual(['TSK-2', 'TSK-4', 'TSK-1', 'TSK-3', 'TSK-5']);
        fireEvent.click(col('Priority'));
        expect(order()).toEqual(['TSK-1', 'TSK-3', 'TSK-5', 'TSK-2', 'TSK-4']);
    });

    test('equal text keys (differing only in case) keep list order in both directions', async () => {
        await renderTable([mk(1, 'Same'), mk(2, 'same'), mk(3, 'SAME')]);
        fireEvent.click(col('Title'));
        expect(order()).toEqual(['TSK-1', 'TSK-2', 'TSK-3']);
        fireEvent.click(col('Title'));
        expect(order()).toEqual(['TSK-1', 'TSK-2', 'TSK-3']);
    });

    test('the third click on the same column goes back to ascending (no unsorted state)', async () => {
        await renderTable([mk(1, 'b'), mk(2, 'a')]);
        fireEvent.click(col('Title'));
        fireEvent.click(col('Title'));
        fireEvent.click(col('Title'));
        expect(th('Title').getAttribute('aria-sort')).toBe('ascending');
        expect(order()).toEqual(['TSK-2', 'TSK-1']);
    });

    test('switching to a different column starts ascending even if the previous was descending', async () => {
        await renderTable([mk(1, 'b', {priority: 1}), mk(2, 'a', {priority: 2})]);
        fireEvent.click(col('Title'));
        fireEvent.click(col('Title'));
        fireEvent.click(col('Priority'));
        expect(th('Priority').getAttribute('aria-sort')).toBe('ascending');
        expect(order()).toEqual(['TSK-1', 'TSK-2']);
    });
});

describe('live updates while sorted', () => {
    test('a ws update changing the sorted column re-sorts the row live', async () => {
        await renderTable([mk(1, 'a', {priority: 1}), mk(2, 'b', {priority: 2}), mk(3, 'c', {priority: 3})]);
        fireEvent.click(col('Priority'));
        expect(order()).toEqual(['TSK-1', 'TSK-2', 'TSK-3']);
        act(() => wsHandlers[ev('issue_updated')]({data: {issue: mk(1, 'a', {priority: 4, update_at: 99999})}}));
        expect(order()).toEqual(['TSK-2', 'TSK-3', 'TSK-1']);
        expect(cellsOf('TSK-1')[COL_INDEX.Priority]).toBe('Low');
        expect(th('Priority').getAttribute('aria-sort')).toBe('ascending');
    });

    test('a new issue via ws is inserted at its sorted position', async () => {
        await renderTable([mk(1, 'apple'), mk(2, 'cherry'), mk(3, 'elder')]);
        fireEvent.click(col('Title'));
        act(() => wsHandlers[ev('issue_created')]({data: {issue: mk(4, 'banana')}}));
        expect(order()).toEqual(['TSK-1', 'TSK-4', 'TSK-2', 'TSK-3']);
        fireEvent.click(col('Title'));
        expect(order()).toEqual(['TSK-3', 'TSK-2', 'TSK-4', 'TSK-1']);
    });

    test('a ws issue for another project does not appear', async () => {
        await renderTable([mk(1, 'apple')]);
        act(() => wsHandlers[ev('issue_created')]({data: {issue: mk(9, 'foreign', {project_id: 'pb'})}}));
        expect(order()).toEqual(['TSK-1']);
    });

    test('a ws delete removes the row, sorted or not', async () => {
        await renderTable([mk(1, 'c'), mk(2, 'a'), mk(3, 'b')]);
        fireEvent.click(col('Title'));
        act(() => wsHandlers[ev('issue_deleted')]({data: {issue_id: 'i3'}}));
        expect(order()).toEqual(['TSK-2', 'TSK-1']);
        expect(screen.queryByText('TSK-3')).toBeNull();
    });

    test('deleting the last issue shows the empty text', async () => {
        await renderTable([mk(1, 'only')]);
        act(() => wsHandlers[ev('issue_deleted')]({data: {issue_id: 'i1'}}));
        expect(order()).toEqual([]);
        expect(screen.getByText('No issues yet')).toBeTruthy();
    });

    test('a label renamed via ws re-sorts the Labels column', async () => {
        await renderTable([mk(1, 'a', {label_ids: ['l1']}), mk(2, 'b', {label_ids: ['l2']})]);
        fireEvent.click(col('Labels'));
        expect(order()).toEqual(['TSK-2', 'TSK-1']); // api, bug
        act(() => dispatch({type: 'labelUpserted', label: {...labels[1], name: 'zzz'}}));
        expect(order()).toEqual(['TSK-1', 'TSK-2']);
        expect(cellsOf('TSK-2')[COL_INDEX.Labels]).toBe('zzz');
    });
});

describe('filters and selection', () => {
    test('a filter change keeps the active sort', async () => {
        const issues = [mk(1, 'c', {priority: 1}), mk(2, 'a', {priority: 2}), mk(3, 'b', {priority: 1}), mk(4, 'd', {priority: 1})];
        const r = await renderTable(issues);
        fireEvent.click(col('Title'));
        fireEvent.click(col('Title'));
        expect(order()).toEqual(['TSK-4', 'TSK-1', 'TSK-3', 'TSK-2']);
        r.rerender(
            <IssueTable
                project={project}
                filters={{priority: '1'}}
            />,
        );
        expect(order()).toEqual(['TSK-4', 'TSK-1', 'TSK-3']);
        expect(th('Title').getAttribute('aria-sort')).toBe('descending');
        r.rerender(<IssueTable project={project}/>);
        expect(order()).toEqual(['TSK-4', 'TSK-1', 'TSK-3', 'TSK-2']);
    });

    test('only the selected row has aria-selected=true and a highlight style', async () => {
        await renderTable([mk(1, 'a'), mk(2, 'b')], {selectedIssueId: 'i2'});
        const rowOf = (k: string) => screen.getByText(k).closest('tr') as HTMLElement;
        expect(rowOf('TSK-2').getAttribute('aria-selected')).toBe('true');
        expect(rowOf('TSK-1').getAttribute('aria-selected')).toBe('false');
        expect(rowOf('TSK-2').style.background).not.toBe('');
        expect(rowOf('TSK-1').style.background).toBe('');
    });

    test('a selectedIssueId that is not loaded marks no row', async () => {
        await renderTable([mk(1, 'a')], {selectedIssueId: 'nope'});
        expect(screen.getAllByRole('row').slice(1).every((r) => r.getAttribute('aria-selected') === 'false')).toBe(true);
    });

    test('clicking a header button does not select a row', async () => {
        const onSelectIssue = jest.fn();
        await renderTable([mk(1, 'a')], {onSelectIssue});
        fireEvent.click(col('Title'));
        expect(onSelectIssue).not.toHaveBeenCalled();
    });

    test('row click without onSelectIssue does not crash', async () => {
        await renderTable([mk(1, 'a')]);
        expect(() => fireEvent.click(screen.getByText('TSK-1').closest('tr') as HTMLElement)).not.toThrow();
    });
});

describe('keyboard', () => {
    test('the title is a native button that takes focus and activates the row selection', async () => {
        const onSelectIssue = jest.fn();
        await renderTable([mk(1, 'first'), mk(2, 'second')], {onSelectIssue});
        const btn = screen.getByRole('button', {name: 'second'});
        expect(btn.tagName).toBe('BUTTON');
        expect(btn.getAttribute('type')).toBe('button');
        btn.focus();
        expect(document.activeElement).toBe(btn);

        // Native buttons turn Enter/Space into a click; the click bubbles to the row handler.
        fireEvent.click(btn);
        expect(onSelectIssue).toHaveBeenCalledTimes(1);
        expect(onSelectIssue).toHaveBeenCalledWith('i2');
    });

    test('header sort buttons are focusable native buttons', async () => {
        await renderTable([mk(1, 'a')]);
        const btn = col('Updated');
        btn.focus();
        expect(document.activeElement).toBe(btn);
        expect(btn.getAttribute('type')).toBe('button');
    });
});

describe('text rendering', () => {
    test('a very long title renders in full in the title button', async () => {
        const long = 'x'.repeat(2000);
        await renderTable([mk(1, long)]);
        const btn = screen.getByRole('button', {name: long});
        expect(btn.textContent).toHaveLength(2000);

        // The cell truncates visually and keeps the full text in a title attribute.
        expect(btn.style.textOverflow).toBe('ellipsis');
        expect(btn.style.whiteSpace).toBe('nowrap');
        expect(btn.style.overflow).toBe('hidden');
        expect(btn.getAttribute('title')).toBe(long);
    });

    test('HTML in a title or label name renders as text, not markup', async () => {
        await renderTable([mk(1, '<img src=x onerror="window.__pwned=1">', {label_ids: ['lx']})]);
        act(() => dispatch({type: 'labelUpserted', label: {...labels[0], id: 'lx', name: '<b>bold</b>'}}));
        expect(screen.getByRole('button', {name: '<img src=x onerror="window.__pwned=1">'})).toBeTruthy();
        expect(screen.getByText('<b>bold</b>')).toBeTruthy();
        expect(document.querySelector('table img')).toBeNull();
        expect(document.querySelector('table b')).toBeNull();
    });
});

describe('updated column', () => {
    test('update_at 0 shows the em dash, not a 1970 date', async () => {
        await renderTable([mk(1, 'zero', {update_at: 0})]);
        const cell = cellsOf('TSK-1')[COL_INDEX.Updated];
        expect(cell).not.toMatch(/19(69|70)/);
        expect(cell).toBe('—');
    });

    test('missing update_at shows the em dash, not "Invalid Date"', async () => {
        const issue = mk(1, 'missing');
        delete (issue as Partial<Issue>).update_at;
        await renderTable([issue]);
        const cell = cellsOf('TSK-1')[COL_INDEX.Updated];
        expect(cell).not.toBe('Invalid Date');
        expect(cell).toBe('—');
    });

    test('a valid update_at renders as a locale date', async () => {
        const at = Date.UTC(2026, 5, 15, 12);
        await renderTable([mk(1, 'dated', {update_at: at})]);
        expect(cellsOf('TSK-1')[COL_INDEX.Updated]).toBe(new Date(at).toLocaleDateString());
    });
});

describe('accessibility', () => {
    test('the table has a caption naming it', async () => {
        await renderTable([mk(1, 'a')]);
        const table = screen.getByRole('table', {name: 'Issues'});
        expect(table.querySelector('caption')?.textContent).toBe('Issues');
    });

    test('every header is a th scope=col wrapping a named button', async () => {
        await renderTable([mk(1, 'a')]);
        const headers = screen.getAllByRole('columnheader');
        expect(headers).toHaveLength(9);
        for (const h of headers) {
            expect(h.tagName).toBe('TH');
            expect(h.getAttribute('scope')).toBe('col');
            const btn = within(h).getByRole('button');
            expect(btn.textContent?.trim()).not.toBe('');
        }
    });

    test('aria-sort: active column ascending/descending, every other column "none"', async () => {
        await renderTable([mk(1, 'a')]);
        const sorts = () => screen.getAllByRole('columnheader').map((h) => h.getAttribute('aria-sort'));
        expect(sorts().every((s) => s === 'none')).toBe(true);
        fireEvent.click(col('Milestone'));
        expect(sorts()).toEqual(['none', 'none', 'none', 'none', 'none', 'ascending', 'none', 'none', 'none']);
        fireEvent.click(col('Milestone'));
        expect(sorts()).toEqual(['none', 'none', 'none', 'none', 'none', 'descending', 'none', 'none', 'none']);
    });

    test('label colour swatches are hidden from assistive tech', async () => {
        await renderTable([mk(1, 'a', {label_ids: ['l1']})]);
        const labelCell = within(screen.getByText('TSK-1').closest('tr') as HTMLElement).getAllByRole('cell')[COL_INDEX.Labels];
        const swatch = labelCell.querySelector('span[aria-hidden="true"]');
        expect(swatch).not.toBeNull();
    });
});

describe('empty state', () => {
    test('zero issues and no filters shows "No issues yet" once', async () => {
        await renderTable([]);
        expect(await screen.findByText('No issues yet')).toBeTruthy();
        expect(screen.getAllByText('No issues yet')).toHaveLength(1);
        expect(screen.getByRole('table')).toBeTruthy();
    });

    test('zero issues with filters set shows "No issues yet"', async () => {
        await renderTable([], {filters: {priority: '3'}});
        expect(screen.getByText('No issues yet')).toBeTruthy();
    });

    test('"No issues yet" waits for the project detail (no flash before load)', async () => {
        mocked.listIssues.mockResolvedValue([]);
        let resolve: (v: Awaited<ReturnType<typeof client.getProject>>) => void = () => {};
        mocked.getProject.mockReturnValue(new Promise((r) => {
            resolve = r;
        }));
        render(<IssueTable project={project}/>);
        expect(screen.queryByText('No issues yet')).toBeNull();
        await act(async () => resolve({project, statuses, milestones, components}));
        expect(await screen.findByText('No issues yet')).toBeTruthy();
    });
});

describe('performance smoke', () => {
    test('200 issues render, sort on every column, and show the truncation note', async () => {
        const many = Array.from({length: 200}, (_, k) => mk(k + 1, `title ${(k * 37) % 200}`, {priority: k % 5, status_id: ['s1', 's2', 's3'][k % 3], label_ids: k % 2 ? ['l1'] : ['l2', 'l3'], assignee_id: k % 4 ? `u${k % 7}` : ''}));
        await renderTable(many);
        expect(screen.getAllByRole('row')).toHaveLength(201);
        expect(screen.getByText('Showing the first 200 issues')).toBeTruthy();
        for (const name of Object.keys(COL_INDEX)) {
            fireEvent.click(col(name));
            fireEvent.click(col(name));
        }
        fireEvent.click(col('Key'));
        const keys = order();
        expect(keys).toHaveLength(200);
        expect(keys[0]).toBe('TSK-1');
        expect(keys[199]).toBe('TSK-200');
    });

    test('199 issues do not show the truncation note', async () => {
        await renderTable(Array.from({length: 199}, (_, k) => mk(k + 1, `t${k}`)));
        expect(screen.queryByText(/Showing the first/)).toBeNull();
    });
});

describe('in the tracker', () => {
    const viewGroup = () => screen.getByRole('group', {name: 'View'});
    const pressed = (name: 'List' | 'Board' | 'Table') => within(viewGroup()).getByRole('button', {name}).getAttribute('aria-pressed');

    beforeEach(() => {
        const hostState = {entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me', profiles: {}}}};
        setHostStore({getState: () => hostState, subscribe: () => () => {}});
        mocked.listProjects.mockResolvedValue([project, other]);
    });
    afterEach(() => setHostStore(null));

    test('switching project restores each project\'s saved view', async () => {
        localStorage.setItem('wb.view.pa', 'table');
        localStorage.setItem('wb.view.pb', 'board');
        render(<TrackerMain/>);
        await screen.findByRole('group', {name: 'View'});
        await waitFor(() => expect(pressed('Table')).toBe('true'));
        expect(await screen.findByRole('table')).toBeTruthy();

        const nav = screen.getByRole('navigation', {name: 'Projects'});
        fireEvent.click(within(nav).getByRole('button', {name: /^OTH/}));
        await waitFor(() => expect(pressed('Board')).toBe('true'));
        expect(screen.queryByRole('table')).toBeNull();

        fireEvent.click(within(nav).getByRole('button', {name: /^TSK/}));
        await waitFor(() => expect(pressed('Table')).toBe('true'));
        expect(await screen.findByRole('table')).toBeTruthy();
    });

    test('a project with no stored view opens as list even after another project chose table', async () => {
        render(<TrackerMain/>);
        await screen.findByRole('group', {name: 'View'});
        fireEvent.click(within(viewGroup()).getByRole('button', {name: 'Table'}));
        expect(localStorage.getItem('wb.view.pa')).toBe('table');
        const nav = screen.getByRole('navigation', {name: 'Projects'});
        fireEvent.click(within(nav).getByRole('button', {name: /^OTH/}));
        await waitFor(() => expect(pressed('List')).toBe('true'));
        expect(screen.queryByRole('table')).toBeNull();
        expect(localStorage.getItem('wb.view.pb')).toBeNull();
    });

    test('localStorage throwing: no crash, defaults to list, Table still toggles for the session', async () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('denied');
        });
        render(<TrackerMain/>);
        await screen.findByRole('group', {name: 'View'});
        expect(pressed('List')).toBe('true');
        expect(screen.queryByRole('table')).toBeNull();
        fireEvent.click(within(viewGroup()).getByRole('button', {name: 'Table'}));
        expect(pressed('Table')).toBe('true');
        expect(await screen.findByRole('table')).toBeTruthy();
    });

    test.each(['grid', 'TABLE', 'Table', ' table', ''])('unknown stored view %j defaults to list', async (stored) => {
        localStorage.setItem('wb.view.pa', stored);
        render(<TrackerMain/>);
        await screen.findByRole('group', {name: 'View'});
        expect(pressed('List')).toBe('true');
        expect(pressed('Table')).toBe('false');
        expect(screen.queryByRole('table')).toBeNull();
    });

    test('only one view renders at a time (table excludes list and board)', async () => {
        localStorage.setItem('wb.view.pa', 'table');
        render(<TrackerMain/>);
        await screen.findByText('TSK-1');
        expect(screen.getAllByRole('table')).toHaveLength(1);

        // The list renders each issue as a pressed-state button; none should exist in table view.
        expect(document.querySelector('button[aria-pressed][draggable]')).toBeNull();
        expect(screen.getAllByText('one')).toHaveLength(1);
    });

    test('filters that match nothing show the tracker message once and no table empty text', async () => {
        localStorage.setItem('wb.view.pa', 'table');
        window.history.pushState({}, '', '/pigeon-loft/tracker?priority=4');
        render(<TrackerMain/>);
        expect(await screen.findByText(/No issues match these filters/)).toBeTruthy();
        expect(screen.getAllByText(/No issues match these filters/)).toHaveLength(1);
        expect(screen.queryByText('No issues yet')).toBeNull();
        expect(order()).toEqual([]);
    });

    test('a project with zero issues and filters set shows "No issues yet" only', async () => {
        mocked.listIssues.mockResolvedValue([]);
        localStorage.setItem('wb.view.pa', 'table');
        window.history.pushState({}, '', '/pigeon-loft/tracker?priority=4');
        render(<TrackerMain/>);
        await screen.findByRole('table');
        await waitFor(() => expect(mocked.getProject).toHaveBeenCalled());
        expect(screen.queryByText(/No issues match these filters/)).toBeNull();
        expect(await screen.findByText('No issues yet')).toBeTruthy();
    });

    test('switching project resets the sort', async () => {
        localStorage.setItem('wb.view.pa', 'table');
        localStorage.setItem('wb.view.pb', 'table');
        render(<TrackerMain/>);
        await screen.findByText('TSK-3');
        fireEvent.click(col('Title'));
        expect(order()).toEqual(['TSK-1', 'TSK-3', 'TSK-2']); // one, three, two
        const nav = screen.getByRole('navigation', {name: 'Projects'});
        fireEvent.click(within(nav).getByRole('button', {name: /^OTH/}));
        await screen.findByText('OTH-50');
        expect(th('Title').getAttribute('aria-sort')).toBe('none');
    });
});
