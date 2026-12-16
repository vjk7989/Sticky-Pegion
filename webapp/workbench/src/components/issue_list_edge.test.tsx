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

const mkProject = (id: string, identifier: string): Project => ({id, team_id: 't', identifier, name: identifier, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const project = mkProject('p', 'TSK');
const other = mkProject('q', 'OTH');

const mkStatus = (id: string, name: string, category: Status['category'], sort: number, projectId = 'p'): Status => ({id, project_id: projectId, name, category, color: '#fff', sort_order: sort});

const statuses: Status[] = [
    mkStatus('s1', 'Backlog', 'backlog', 0),
    mkStatus('s2', 'Todo', 'unstarted', 1),
    mkStatus('s3', 'In Progress', 'started', 2),
    mkStatus('s4', 'Done', 'completed', 3),
];
const otherStatuses: Status[] = [mkStatus('q1', 'Open', 'unstarted', 0, 'q')];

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

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const ev = (name: string) => `custom_com.stickypigeon.workbench_${name}`;
const group = (name: string) => screen.getByRole('region', {name});
const toggleOf = (name: string) => within(group(name)).getByRole('button', {name: new RegExp(`^${name}`)});
const countOf = (name: string) => toggleOf(name).lastElementChild?.textContent;
const live = (name: string, data: unknown) => act(() => wsHandlers[ev(name)]({data}));

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    mocked.getProject.mockImplementation(async (id: string) => (id === 'q' ? {project: other, statuses: otherStatuses} : {project, statuses}));
    mocked.listIssues.mockResolvedValue([]);
});

describe('project switch race', () => {
    test('a late response for the old project neither shows its issues nor wipes the new project list', async () => {
        const oldProject = deferred<{project: Project; statuses: Status[]}>();
        const oldIssues = deferred<Issue[]>();
        mocked.getProject.mockImplementation((id: string) => (id === 'p' ? oldProject.promise : Promise.resolve({project: other, statuses: otherStatuses})));
        mocked.listIssues.mockImplementation((id: string) => (id === 'p' ? oldIssues.promise : Promise.resolve([mkIssue('n1', 1, 'q1', {project_id: 'q'})])));

        const {rerender} = render(<IssueList project={project}/>);
        rerender(<IssueList project={other}/>);
        await screen.findByText('Issue n1');

        await act(async () => {
            oldProject.resolve({project, statuses});
            oldIssues.resolve([mkIssue('o1', 1, 's2')]);
        });

        expect(screen.getByText('Issue n1')).toBeTruthy();
        expect(screen.queryByText('Issue o1')).toBeNull();
        expect(screen.queryByRole('region', {name: 'Todo'})).toBeNull();
        expect(screen.getByRole('region', {name: 'Open'})).toBeTruthy();

        // The late old response is not dispatched at all.
        expect(getState().issues.map((i) => i.id)).toEqual(['n1']);
    });

    test('a late failure for the old project does not show an error on the new one', async () => {
        const oldIssues = deferred<Issue[]>();
        mocked.listIssues.mockImplementation((id: string) => (id === 'p' ? oldIssues.promise : Promise.resolve([])));

        const {rerender} = render(<IssueList project={project}/>);
        rerender(<IssueList project={other}/>);
        await screen.findByText('No issues yet');

        await act(async () => oldIssues.reject(new Error('old boom')));

        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('switching resets collapse and the open input', async () => {
        const {rerender} = render(<IssueList project={project}/>);
        await screen.findByText('No issues yet');
        fireEvent.click(screen.getByRole('button', {name: 'New issue in Todo'}));
        expect(screen.getByLabelText('New issue title')).toBeTruthy();

        rerender(<IssueList project={other}/>);
        await screen.findByRole('region', {name: 'Open'});
        expect(screen.queryByLabelText('New issue title')).toBeNull();
    });
});

describe('live updates', () => {
    test('issue_updated with a new status_id moves the row and updates both counts', async () => {
        mocked.listIssues.mockResolvedValue([mkIssue('a', 1, 's2'), mkIssue('b', 2, 's2')]);
        render(<IssueList project={project}/>);
        await screen.findByText('Issue a');
        expect(countOf('Todo')).toBe('2');
        expect(countOf('Done')).toBe('0');

        live('issue_updated', {issue: mkIssue('a', 1, 's4', {update_at: 2})});

        await within(group('Done')).findByText('Issue a');
        expect(within(group('Todo')).queryByText('Issue a')).toBeNull();
        expect(countOf('Todo')).toBe('1');
        expect(countOf('Done')).toBe('1');
    });

    test('updated/deleted events for another project do not touch this list', async () => {
        mocked.listIssues.mockResolvedValue([mkIssue('a', 1, 's2')]);
        render(<IssueList project={project}/>);
        await screen.findByText('Issue a');

        live('issue_updated', {issue: mkIssue('x', 1, 's2', {project_id: 'q', update_at: 5})});
        live('issue_created', {issue: mkIssue('y', 2, 's2', {project_id: 'q'})});

        expect(screen.queryByText('Issue x')).toBeNull();
        expect(screen.queryByText('Issue y')).toBeNull();
        expect(countOf('Todo')).toBe('1');
    });

    test('collapse state survives a live update', async () => {
        mocked.listIssues.mockResolvedValue([mkIssue('a', 1, 's2')]);
        render(<IssueList project={project}/>);
        await screen.findByText('Issue a');

        fireEvent.click(toggleOf('Todo'));
        expect(toggleOf('Todo').getAttribute('aria-expanded')).toBe('false');

        live('issue_created', {issue: mkIssue('b', 2, 's2')});

        expect(toggleOf('Todo').getAttribute('aria-expanded')).toBe('false');
        expect(countOf('Todo')).toBe('2');
        expect(screen.queryByText('Issue a')).toBeNull();
        expect(screen.queryByText('Issue b')).toBeNull();
    });

    test('deleting the last issue brings back the empty state', async () => {
        mocked.listIssues.mockResolvedValue([mkIssue('a', 1, 's2')]);
        render(<IssueList project={project}/>);
        await screen.findByText('Issue a');

        live('issue_deleted', {issue_id: 'a', project_id: 'p'});

        await screen.findByText('No issues yet');
    });
});

// An issue whose status_id is not in the statuses list (deleted status, or a status created after
// the load) is shown in a trailing "No status" group instead of vanishing.
test('an issue with an unknown status_id is shown in a trailing "No status" group', async () => {
    mocked.listIssues.mockResolvedValue([mkIssue('orphan', 1, 'gone')]);
    render(<IssueList project={project}/>);
    await screen.findByRole('region', {name: 'Todo'});

    const other = await screen.findByRole('region', {name: 'No status'});
    expect(within(other).getByText('Issue orphan')).toBeTruthy();
    expect(countOf('No status')).toBe('1');
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label')).pop()).toBe('No status');
    expect(screen.queryByText('No issues yet')).toBeNull();
    for (const s of statuses) {
        expect(countOf(s.name)).toBe('0');
    }
});

// Only page 0 with per_page 200 is requested; a full page shows a truncation note.
test('a project with a full 200-issue page shows the first 200 and a truncation note', async () => {
    const page = Array.from({length: 200}, (_, i) => mkIssue(`i${i}`, i + 1, 's1'));
    mocked.listIssues.mockResolvedValue(page);
    render(<IssueList project={project}/>);
    await screen.findByText('Issue i199');

    expect(mocked.listIssues).toHaveBeenCalledTimes(1);
    expect(mocked.listIssues).toHaveBeenCalledWith('p', {page: 0, per_page: 200});
    expect(countOf('Backlog')).toBe('200');
    expect(screen.getByText('Showing the first 200 issues')).toBeTruthy();
});

describe('inline create', () => {
    const openTodo = async () => {
        render(<IssueList project={project}/>);
        await screen.findByText('No issues yet');
        fireEvent.click(screen.getByRole('button', {name: 'New issue in Todo'}));
        return screen.getByLabelText('New issue title') as HTMLInputElement;
    };

    test('Enter twice quickly creates once (busy guard)', async () => {
        const pending = deferred<Issue>();
        mocked.createIssue.mockReturnValue(pending.promise);
        const input = await openTodo();
        fireEvent.change(input, {target: {value: 'Once'}});

        fireEvent.keyDown(input, {key: 'Enter'});
        fireEvent.keyDown(input, {key: 'Enter'});

        expect(mocked.createIssue).toHaveBeenCalledTimes(1);
        expect(input.disabled).toBe(true);
        await act(async () => pending.resolve(mkIssue('new', 1, 's2', {title: 'Once'})));
        await screen.findByText('Once');
    });

    test('a spaces-only title does nothing and keeps the input', async () => {
        const input = await openTodo();
        fireEvent.change(input, {target: {value: '   \t  '}});
        fireEvent.keyDown(input, {key: 'Enter'});

        expect(mocked.createIssue).not.toHaveBeenCalled();
        expect(screen.getByLabelText('New issue title')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('surrounding spaces are trimmed before create', async () => {
        mocked.createIssue.mockResolvedValue(mkIssue('n', 1, 's2', {title: 'Padded'}));
        const input = await openTodo();
        fireEvent.change(input, {target: {value: '  Padded  '}});
        fireEvent.keyDown(input, {key: 'Enter'});
        await waitFor(() => expect(mocked.createIssue).toHaveBeenCalledWith('p', {title: 'Padded', status_id: 's2'}));
    });

    test('256 runes (multi-byte) are sent unchanged', async () => {
        const title = '\u{1F600}'.repeat(256); // 256 runes, 512 UTF-16 units
        mocked.createIssue.mockResolvedValue(mkIssue('n', 1, 's2', {title}));
        const input = await openTodo();
        expect(input.getAttribute('maxlength')).toBeNull();
        fireEvent.change(input, {target: {value: title}});
        fireEvent.keyDown(input, {key: 'Enter'});
        await waitFor(() => expect(mocked.createIssue).toHaveBeenCalledWith('p', {title, status_id: 's2'}));
    });

    test('257 runes are rejected client-side with an inline error and no request', async () => {
        const input = await openTodo();
        const title = 'a'.repeat(257);
        fireEvent.change(input, {target: {value: title}});
        fireEvent.keyDown(input, {key: 'Enter'});

        expect((await screen.findByRole('alert')).textContent).toBe('Title is too long (max 256 characters)');
        expect(mocked.createIssue).not.toHaveBeenCalled();
        const after = screen.getByLabelText('New issue title') as HTMLInputElement;
        expect(after.value).toBe(title);
        expect(after.disabled).toBe(false);
    });

    test('a non-Error rejection shows the generic message', async () => {
        mocked.createIssue.mockRejectedValue('nope');
        const input = await openTodo();
        fireEvent.change(input, {target: {value: 'x'}});
        fireEvent.keyDown(input, {key: 'Enter'});
        expect((await screen.findByRole('alert')).textContent).toBe('Could not create the issue.');
    });

    test('Escape cancels and a reopened input starts empty', async () => {
        const input = await openTodo();
        fireEvent.change(input, {target: {value: 'draft'}});
        fireEvent.keyDown(input, {key: 'Escape'});
        expect(screen.queryByLabelText('New issue title')).toBeNull();
        expect(mocked.createIssue).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', {name: 'New issue in Todo'}));
        expect((screen.getByLabelText('New issue title') as HTMLInputElement).value).toBe('');
    });

    test('"+" on a collapsed group expands it and puts the input above the rows', async () => {
        mocked.listIssues.mockResolvedValue([mkIssue('a', 1, 's3')]);
        render(<IssueList project={project}/>);
        await screen.findByText('Issue a');
        fireEvent.click(toggleOf('In Progress'));
        expect(screen.queryByText('Issue a')).toBeNull();

        fireEvent.click(screen.getByRole('button', {name: 'New issue in In Progress'}));

        expect(toggleOf('In Progress').getAttribute('aria-expanded')).toBe('true');
        const input = within(group('In Progress')).getByLabelText('New issue title');
        const row = within(group('In Progress')).getByText('Issue a');
        expect(input.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    test('only one inline input is open at a time', async () => {
        await openTodo();
        fireEvent.click(screen.getByRole('button', {name: 'New issue in Done'}));
        expect(screen.getAllByLabelText('New issue title')).toHaveLength(1);
        expect(within(group('Done')).getByLabelText('New issue title')).toBeTruthy();
    });
});

// NOTE: the brief names the label "Add issue to Todo"; the code uses "New issue in Todo".
test('"+" buttons are real, focusable buttons labelled per group', async () => {
    render(<IssueList project={project}/>);
    await screen.findByText('No issues yet');

    const plus = screen.getAllByRole('button', {name: /^New issue in /});
    expect(plus.map((b) => b.getAttribute('aria-label'))).toEqual(statuses.map((s) => `New issue in ${s.name}`));
    for (const b of plus) {
        expect(b.tagName).toBe('BUTTON');
        expect(b.getAttribute('tabindex')).not.toBe('-1');
        expect((b as HTMLButtonElement).disabled).toBe(false);
    }
    plus[1].focus();
    expect(document.activeElement).toBe(plus[1]);
});

describe('rows', () => {
    test('priority glyph labels for 0-4 and no crash for out-of-range values', async () => {
        mocked.listIssues.mockResolvedValue([
            mkIssue('p0', 1, 's1', {priority: 0}),
            mkIssue('p1', 2, 's1', {priority: 1}),
            mkIssue('p2', 3, 's1', {priority: 2}),
            mkIssue('p3', 4, 's1', {priority: 3}),
            mkIssue('p4', 5, 's1', {priority: 4}),
            mkIssue('p5', 6, 's1', {priority: 5}),
            mkIssue('pm', 7, 's1', {priority: -1}),
            mkIssue('pf', 8, 's1', {priority: 1.5}),
            mkIssue('pn', 9, 's1', {priority: null as unknown as number}),
        ]);
        render(<IssueList project={project}/>);
        await screen.findByText('Issue pn');

        const label = (id: string) => screen.getByText(`Issue ${id}`).parentElement?.querySelector('[aria-label^="Priority"]')?.getAttribute('aria-label');
        expect(label('p0')).toBe('Priority: No priority');
        expect(label('p1')).toBe('Priority: Urgent');
        expect(label('p2')).toBe('Priority: High');
        expect(label('p3')).toBe('Priority: Medium');
        expect(label('p4')).toBe('Priority: Low');
        for (const id of ['p5', 'pm', 'pf', 'pn']) {
            expect(label(id)).toBe('Priority: No priority');
        }
    });

    test('row shows IDENT-n, the title, a 36px height, and the assignee badge only when assigned', async () => {
        mocked.listIssues.mockResolvedValue([
            mkIssue('a', 42, 's2', {assignee_id: 'zebra1'}),
            mkIssue('b', 43, 's2'),
        ]);
        render(<IssueList project={project}/>);
        await screen.findByText('Issue a');

        const rowA = screen.getByText('Issue a').parentElement as HTMLElement;
        const rowB = screen.getByText('Issue b').parentElement as HTMLElement;
        expect(within(rowA).getByText('TSK-42')).toBeTruthy();
        expect(within(rowB).getByText('TSK-43')).toBeTruthy();
        expect(rowA.style.minHeight).toBe('var(--sp-control-height-40)');
        expect(within(rowA).getByTitle('zebra1').textContent).toBe('ZE');
        expect(rowB.querySelector('[title="zebra1"]')).toBeNull();
        expect(rowB.children).toHaveLength(3);
    });

    test('HTML in a title is rendered as text', async () => {
        const title = '<img src=x onerror="window.__xss=1"><b>bold</b>';
        mocked.listIssues.mockResolvedValue([mkIssue('h', 1, 's2', {title})]);
        const {container} = render(<IssueList project={project}/>);

        expect((await screen.findByText(title)).textContent).toBe(title);
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('b')).toBeNull();
    });

    test('a very long title is styled to truncate on one line', async () => {
        const title = 'W'.repeat(2000);
        mocked.listIssues.mockResolvedValue([mkIssue('l', 1, 's2', {title})]);
        render(<IssueList project={project}/>);

        const span = await screen.findByText(title);
        expect(span.style.overflow).toBe('hidden');
        expect(span.style.textOverflow).toBe('ellipsis');
        expect(span.style.whiteSpace).toBe('nowrap');
        expect(span.style.flex).toMatch(/^1/);
        expect((span.parentElement as HTMLElement).style.minHeight).toBe('var(--sp-control-height-40)');
    });
});

describe('empty state', () => {
    test('"New issue" opens in the unstarted status even when it is not named Todo', async () => {
        mocked.getProject.mockResolvedValue({
            project,
            statuses: [
                mkStatus('c1', 'Icebox', 'backlog', 0),
                mkStatus('c2', 'Ready', 'unstarted', 1),
                mkStatus('c3', 'Shipped', 'completed', 2),
            ]});
        mocked.createIssue.mockResolvedValue(mkIssue('n', 1, 'c2', {title: 'x'}));
        render(<IssueList project={project}/>);
        fireEvent.click(await screen.findByRole('button', {name: 'New issue'}));

        const input = within(group('Ready')).getByLabelText('New issue title');
        fireEvent.change(input, {target: {value: 'x'}});
        fireEvent.keyDown(input, {key: 'Enter'});
        await waitFor(() => expect(mocked.createIssue).toHaveBeenCalledWith('p', {title: 'x', status_id: 'c2'}));
    });

    test('with no unstarted status it falls back to the first status by sort_order', async () => {
        mocked.getProject.mockResolvedValue({
            project,
            statuses: [
                mkStatus('c3', 'Shipped', 'completed', 5),
                mkStatus('c1', 'Inbox', 'backlog', 1),
            ]});
        render(<IssueList project={project}/>);
        fireEvent.click(await screen.findByRole('button', {name: 'New issue'}));

        expect(within(group('Inbox')).getByLabelText('New issue title')).toBeTruthy();
    });

    test('with two unstarted statuses it picks the first by sort_order', async () => {
        mocked.getProject.mockResolvedValue({
            project,
            statuses: [
                mkStatus('u2', 'Later', 'unstarted', 3),
                mkStatus('u1', 'Next', 'unstarted', 2),
            ]});
        render(<IssueList project={project}/>);
        fireEvent.click(await screen.findByRole('button', {name: 'New issue'}));
        expect(within(group('Next')).getByLabelText('New issue title')).toBeTruthy();
    });

    test('a project with no statuses renders no groups and no empty-state button', async () => {
        mocked.getProject.mockResolvedValue({project, statuses: []});
        const {container} = render(<IssueList project={project}/>);
        await waitFor(() => expect(mocked.listIssues).toHaveBeenCalled());
        await act(async () => undefined);

        expect(screen.queryByRole('region')).toBeNull();
        expect(screen.queryByText('No issues yet')).toBeNull();
        expect(container.querySelector('button')).toBeNull();
    });

    test('a getProject failure shows the error and no groups', async () => {
        mocked.getProject.mockRejectedValue(new client.ApiError('forbidden', 403));
        render(<IssueList project={project}/>);
        expect((await screen.findByRole('alert')).textContent).toBe('forbidden');
        expect(screen.queryByRole('region')).toBeNull();
        expect(screen.queryByText('No issues yet')).toBeNull();
    });
});
