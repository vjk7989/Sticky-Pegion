// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H20.T3 edge tests for due dates (list, board, table, panel, inbox) and the panel's assignee.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import * as client from './client';
import InboxMain from './components/inbox_main';
import IssueAside from './components/issue_aside';
import IssueBoard from './components/issue_board';
import IssueList from './components/issue_list';
import IssueTable from './components/issue_table';
import {setHostStore} from './components/tracker_main';
import {formatDueDate, isOverdue} from './due_date';
import {loadInbox, resetInbox} from './inbox_store';
import {loadPeople} from './people_store';
import {dispatch, getState, resetState} from './store';
import {sp} from './style_tokens';
import type {InboxItem, Issue, Project, Status, StatusCategory, TeamUser} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    patchIssue: jest.fn(),
    listIssueComments: jest.fn(),
    listIssueFiles: jest.fn(),
    getIssueBlocks: jest.fn(),
    getBacklinks: jest.fn(),
    getIssueTime: jest.fn(),
    listTeamUsers: jest.fn(),
    getPeople: jest.fn(),
    listDepartments: jest.fn(),
    listInbox: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const CATEGORIES: StatusCategory[] = ['backlog', 'unstarted', 'started', 'completed', 'canceled'];
const statuses = CATEGORIES.map((category, i) => ({id: category, project_id: 'p1', name: category, category, color: '', sort_order: i})) as Status[];
const NOW = Date.UTC(2026, 2, 5, 23, 30); // the 6th in Tokyo, the 5th in UTC and New York

const mk = (n: number, over: Partial<Issue> = {}): Issue => ({id: `i${n}`, project_id: 'p1', number: n, title: `Issue ${n}`, description: '', status_id: 'started', priority: 0, assignee_id: '', parent_id: '', sort_order: n, created_by: 'me', create_at: 1, update_at: 1, delete_at: 0, ...over});
const person = (id: string, first: string): TeamUser => ({id, username: id, first_name: first, last_name: '', nickname: '', position: ''});

const flush = () => act(async () => {});
let now: jest.SpyInstance;
let host: object; // one stable object per zone, as in the host's store
const setZone = (manualTimezone: string) => {
    host = {entities: {users: {currentUserId: 'me', profiles: {me: {timezone: {useAutomaticTimezone: false, manualTimezone}}}}}};
};
const hostListeners = new Set<() => void>();

let teams = 0;
let project: Project; // a fresh team per test: the people store is shared and remembers the last one

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    teams += 1;
    project = {id: 'p1', team_id: `team${teams}`, identifier: 'ABC', name: 'P'} as Project;
    now = jest.spyOn(Date, 'now').mockReturnValue(NOW);
    setZone('UTC');
    setHostStore({
        getState: () => host,
        subscribe: (l: () => void) => {
            hostListeners.add(l);
            return () => hostListeners.delete(l);
        },
    } as unknown as Parameters<typeof setHostStore>[0]);
    mocked.getProject.mockResolvedValue({project, statuses} as Awaited<ReturnType<typeof client.getProject>>);
    mocked.listIssueComments.mockResolvedValue([]);
    mocked.listIssueFiles.mockResolvedValue([]);
    mocked.getIssueBlocks.mockResolvedValue({blocked_by: [], blocking: []});
    mocked.getBacklinks.mockResolvedValue([]);
    mocked.getIssueTime.mockRejectedValue(new Error('off'));
    mocked.listTeamUsers.mockResolvedValue([person('me', 'Mia'), person('u2', 'Amy')]);
    mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
    mocked.listDepartments.mockResolvedValue([]);
});

afterEach(() => {
    now.mockRestore();
    setHostStore(null);
});

// The first moment of the day after the due date. Until then the issue is not late, from then on it is.
describe('isOverdue flips at the viewer\'s midnight', () => {
    test.each([
        ['UTC', '2026-03-05', '2026-03-06T00:00Z'],
        ['Asia/Tokyo', '2026-03-05', '2026-03-05T15:00Z'],
        ['Asia/Kolkata', '2026-03-05', '2026-03-05T18:30Z'],
        ['Pacific/Kiritimati', '2026-03-05', '2026-03-05T10:00Z'], // +14
        ['Pacific/Pago_Pago', '2026-03-05', '2026-03-06T11:00Z'], // -11
        ['America/New_York', '2026-03-05', '2026-03-06T05:00Z'],
        ['America/New_York', '2026-03-07', '2026-03-08T05:00Z'], // the clocks go forward on the 8th
        ['America/New_York', '2026-03-08', '2026-03-09T04:00Z'], // a 23-hour day
        ['America/New_York', '2026-11-01', '2026-11-02T05:00Z'], // a 25-hour day
        ['Europe/Berlin', '2026-10-25', '2026-10-25T23:00Z'],
        ['Africa/Cairo', '2026-04-23', '2026-04-23T22:00Z'], // the 24th starts at 01:00, midnight is skipped
        ['UTC', '2026-12-31', '2027-01-01T00:00Z'],
        ['UTC', '2026-09-30', '2026-10-01T00:00Z'],
        ['UTC', '2028-02-29', '2028-03-01T00:00Z'],
    ])('%s: due %s, late from %s', (tz, due, instant) => {
        const midnight = Date.parse(instant);
        expect(isOverdue(due, 'started', tz, midnight - 1)).toBe(false);
        expect(isOverdue(due, 'started', tz, midnight)).toBe(true);
    });

    test.each<[StatusCategory, boolean]>([['backlog', true], ['unstarted', true], ['started', true], ['completed', false], ['canceled', false]])('an old date on %s work: %s', (category, late) => {
        expect(isOverdue('2000-01-01', category, 'UTC')).toBe(late);
    });
});

test.each([['2000-01-01', ['Jan', '1', '2000']], ['2028-02-29', ['Feb', '29', '2028']], ['2099-12-31', ['Dec', '31', '2099']]])('%s is shown as that very day', (due, parts) => {
    const shown = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', year: 'numeric'}).format(new Date(`${due}T12:00Z`));
    expect(shown.match(/\w+/g)).toEqual(parts);
    expect(formatDueDate(due)).toBe(new Intl.DateTimeFormat(undefined, {month: 'short', day: 'numeric', year: 'numeric'}).format(new Date(`${due}T12:00Z`)));
});

const VIEWS = {list: IssueList, board: IssueBoard, table: IssueTable};
type View = keyof typeof VIEWS;
const show = async (view: View, issues: Issue[], props: {filters?: {priority: string}} = {}) => {
    mocked.listIssues.mockResolvedValue(issues);
    const Component = VIEWS[view];
    const element = () => (
        <Component
            project={project}
            {...props}
        />
    );
    const {rerender} = render(element());
    await flush();
    return () => rerender(element());
};
const rowOf = (n: number) => screen.getByText(`ABC-${n}`).closest('tr') ?? screen.getByText(`ABC-${n}`).closest('button')!;

describe.each<View>(['list', 'board', 'table'])('the %s', (view) => {
    test('late only before today in the viewer\'s zone, and it follows a zone change', async () => {
        await show(view, [mk(1, {due_date: '2026-03-04'}), mk(2, {due_date: '2026-03-05'}), mk(3, {due_date: '2026-03-06'})]);
        const late = () => [1, 2, 3].filter((n) => within(rowOf(n) as HTMLElement).queryByText('Overdue'));
        expect(late()).toEqual([1]);
        setZone('Asia/Tokyo');
        act(() => hostListeners.forEach((l) => l()));
        expect(late()).toEqual([1, 2]);
        const word = within(rowOf(1) as HTMLElement).getByText('Overdue');
        expect(word.style.color).toBe(sp.warning);
        expect(word.parentElement!.textContent).toBe(`${formatDueDate('2026-03-04')} Overdue`);
    });

    test('finished work and an unknown status are never late, but keep their date', async () => {
        const all = [...CATEGORIES, 'deleted-status'];
        await show(view, all.map((status, i) => mk(i + 1, {status_id: status, due_date: '2020-01-02'})));
        expect(screen.getAllByTitle('Due date')).toHaveLength(6);
        const late = all.filter((_, i) => within(rowOf(i + 1) as HTMLElement).queryByText('Overdue'));
        expect(late).toEqual(['backlog', 'unstarted', 'started']);
        act(() => dispatch({type: 'issueUpserted', issue: mk(3, {status_id: 'completed', due_date: '2020-01-02', update_at: 2})}));
        expect(screen.getAllByText('Overdue')).toHaveLength(2);
    });

    test('without a date there is no extra element, for a missing and for an empty date', async () => {
        await show(view, [mk(1), mk(2, {due_date: ''})]);
        const count = () => rowOf(1).querySelectorAll('*').length;
        const before = count();
        expect(rowOf(2).querySelectorAll('*')).toHaveLength(before);
        expect(screen.queryByTitle('Due date')).toBeNull();
        expect(rowOf(1).textContent).not.toMatch(/^0|undefined|Invalid/);
        act(() => dispatch({type: 'issueUpserted', issue: mk(1, {due_date: '2026-03-09', update_at: 2})}));
        expect(within(rowOf(1) as HTMLElement).getByTitle('Due date').textContent).toBe(formatDueDate('2026-03-09'));
        act(() => dispatch({type: 'issueUpserted', issue: mk(1, {due_date: '', update_at: 3})}));
        expect(count()).toBe(before);
    });
});

describe('the Due column', () => {
    const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
    const NINE = ['Key', 'Title', 'Status', 'Priority', 'Assignee', 'Milestone', 'Component', 'Labels', 'Updated'];
    const TEN = [...NINE.slice(0, 8), 'Due', 'Updated'];
    const cells = (n: number) => within(rowOf(n) as HTMLElement).getAllByRole('cell').map((c) => c.textContent);
    const order = () => screen.getAllByRole('row').slice(1).map((r) => r.children[0].textContent);
    const sortByDue = () => fireEvent.click(screen.getByRole('button', {name: 'Due'}));

    test('it comes with the first date and goes with the last, in headers and rows alike', async () => {
        await show('table', [mk(1), mk(2)]);
        expect(headers()).toEqual(NINE);
        expect(cells(1)).toHaveLength(9);
        act(() => dispatch({type: 'issueUpserted', issue: mk(2, {due_date: '2026-04-01', update_at: 2})}));
        expect(headers()).toEqual(TEN);
        expect(cells(1)[8]).toBe('—');
        expect(cells(2)[8]).toBe(formatDueDate('2026-04-01'));
        expect(cells(1)).toHaveLength(10);
        act(() => dispatch({type: 'issueUpserted', issue: mk(2, {update_at: 3})}));
        expect(headers()).toEqual(NINE);
        expect(cells(2)).toHaveLength(9);
    });

    test('a date on a filtered-out issue keeps the column; a date in another project does not bring it', async () => {
        dispatch({type: 'issueUpserted', issue: mk(9, {project_id: 'p2', due_date: '2026-04-01'})});
        await show('table', [mk(1, {priority: 1}), mk(2)], {filters: {priority: '1'}});
        expect(headers()).toEqual(NINE);
        act(() => dispatch({type: 'issueUpserted', issue: mk(2, {due_date: '2026-04-01', update_at: 2})}));
        expect(order()).toEqual(['ABC-1']);
        expect(headers()).toEqual(TEN);
    });

    test('it sorts by day with undated issues last, then exactly reversed; ties keep the list order', async () => {
        const dates = ['2026-10-01', undefined, '2026-09-30', '2025-12-31', '', '2026-09-30'];
        await show('table', dates.map((date, i) => mk(i + 1, {due_date: date})));
        sortByDue();
        expect(order()).toEqual(['ABC-4', 'ABC-3', 'ABC-6', 'ABC-1', 'ABC-2', 'ABC-5']);
        sortByDue();
        expect(order()).toEqual(['ABC-2', 'ABC-5', 'ABC-1', 'ABC-3', 'ABC-6', 'ABC-4']);
    });

    test('losing the column while it is sorted returns to the list order', async () => {
        await show('table', [mk(1), mk(2, {due_date: '2026-04-01'})]);
        sortByDue();
        expect(order()).toEqual(['ABC-2', 'ABC-1']);
        act(() => dispatch({type: 'issueUpserted', issue: mk(2, {update_at: 2})}));
        expect(order()).toEqual(['ABC-1', 'ABC-2']);
    });
});

const openPanel = async (over: Partial<Issue> = {}, onClose = jest.fn()) => {
    dispatch({type: 'issueUpserted', issue: mk(1, over)});
    mocked.patchIssue.mockImplementation(async (_, patch) => ({...getState().issues[0], ...patch}));
    render(
        <IssueAside
            project={project}
            issueId='i1'
            currentUserId='me'
            currentTeamId='current'
            teams={{}}
            onClose={onClose}
        />,
    );
    await flush();
    return onClose;
};

describe('the due date in the panel', () => {
    const due = () => screen.getByLabelText('Due date') as HTMLInputElement;
    const type = (value: string) => fireEvent.change(due(), {target: {value}});
    const blur = () => act(async () => fireEvent.blur(due()));
    const key = (name: string) => act(async () => fireEvent.keyDown(due(), {key: name}));

    test.each([
        ['1999-12-31', false],
        ['2000-01-01', true],
        ['2099-12-31', true],
        ['2100-01-01', false],
    ])('%s is saved: %s', async (value, ok) => {
        await openPanel({due_date: '2026-03-04'});
        type(value);
        await blur();
        expect(mocked.patchIssue.mock.calls).toEqual(ok ? [['i1', {due_date: value}]] : []);
        expect(due().value).toBe(ok ? value : '2026-03-04');
    });

    test('leaving the field, pressing Enter untouched, or typing the same day again saves nothing', async () => {
        await openPanel({due_date: '2026-03-04'});
        await blur();
        await key('Enter');
        type('2026-03-09');
        type('2026-03-04');
        await blur();
        expect(mocked.patchIssue).not.toHaveBeenCalled();
    });

    test('a half-typed date is dropped on Enter too, and the next full date still saves', async () => {
        await openPanel({due_date: '2026-03-04'});
        const validity = (badInput: boolean) => Object.defineProperty(due(), 'validity', {configurable: true, value: {badInput}});
        type('');
        validity(true);
        await key('Enter');
        expect(mocked.patchIssue).not.toHaveBeenCalled();
        expect(due().value).toBe('2026-03-04');
        validity(false);
        type('2026-03-09');
        await key('Enter');
        expect(mocked.patchIssue.mock.calls).toEqual([['i1', {due_date: '2026-03-09'}]]);
    });

    test('Escape after clearing keeps the date and the panel; other keys save nothing', async () => {
        const onClose = await openPanel({due_date: '2026-03-04'});
        type('');
        await key('Tab');
        await key('Escape');
        await blur();
        expect(due().value).toBe('2026-03-04');
        expect(onClose).not.toHaveBeenCalled();
        expect(mocked.patchIssue).not.toHaveBeenCalled();
    });

    test('a refused save puts the old date back and says why', async () => {
        await openPanel({due_date: '2026-03-04'});
        mocked.patchIssue.mockRejectedValue(new client.ApiError('invalid due_date', 400));
        type('2026-03-09');
        await blur();
        expect(due().value).toBe('2026-03-04');
        expect(screen.getByRole('alert').textContent).toBe('invalid due_date');
    });

    test('a failed first date goes back to none', async () => {
        await openPanel();
        mocked.patchIssue.mockRejectedValue(new Error('offline'));
        type('2026-03-09');
        await blur();
        expect(due().value).toBe('');
    });

    test('a slow older answer does not replace a newer date', async () => {
        await openPanel();
        let answer!: (i: Issue) => void;
        mocked.patchIssue.mockReturnValueOnce(new Promise((r) => {
            answer = r;
        }));
        type('2026-03-09');
        await blur();
        type('2026-03-10');
        await blur();
        await act(async () => answer(mk(1, {due_date: '2026-03-09', update_at: 2})));
        expect(due().value).toBe('2026-03-10');
    });

    test('a change from elsewhere does not disturb a date being typed', async () => {
        await openPanel({due_date: '2026-03-04'});
        type('2026-03-09');
        act(() => dispatch({type: 'issueUpserted', issue: mk(1, {due_date: '2026-05-05', update_at: 2})}));
        expect(due().value).toBe('2026-03-09');
        await key('Escape');
        expect(due().value).toBe('2026-05-05');
    });

    test('Overdue follows the saved date and the viewer\'s zone, not the draft', async () => {
        await openPanel({due_date: '2026-03-05'});
        expect(screen.queryByText('Overdue')).toBeNull();
        type('2020-01-01');
        expect(screen.queryByText('Overdue')).toBeNull();
        await key('Escape');
        setZone('Asia/Tokyo');
        act(() => hostListeners.forEach((l) => l()));
        expect(screen.getByText('Overdue')).toBeTruthy();
    });

    test.each<[StatusCategory, boolean]>([['started', true], ['completed', false], ['canceled', false]])('an old date on %s work is late: %s', async (status, late) => {
        await openPanel({due_date: '2020-01-02', status_id: status});
        expect(Boolean(screen.queryByText('Overdue'))).toBe(late);
    });
});

describe('the assignee in the panel', () => {
    const picker = () => screen.queryByRole('combobox', {name: 'Assignee'}) as HTMLSelectElement | null;
    const chosen = () => picker()!.selectedOptions[0].textContent;
    const click = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', {name})));

    test('picking a colleague saves; the ids are never shown', async () => {
        await openPanel();
        expect(chosen()).toBe('Unassigned');
        await act(async () => fireEvent.change(picker()!, {target: {value: 'u2'}}));
        expect(mocked.patchIssue.mock.calls).toEqual([['i1', {assignee_id: 'u2'}]]);
        expect(chosen()).toBe('Amy');
        expect(screen.queryByText('u2')).toBeNull();
        await act(async () => fireEvent.change(picker()!, {target: {value: ''}}));
        expect(mocked.patchIssue).toHaveBeenLastCalledWith('i1', {assignee_id: ''});
    });

    test('someone who left is a Former member and can be unassigned', async () => {
        await openPanel({assignee_id: 'gone-id'});
        expect(chosen()).toBe('Former member');
        expect(screen.queryByText('gone-id')).toBeNull();
        await click('Unassign');
        expect(mocked.patchIssue.mock.calls).toEqual([['i1', {assignee_id: ''}]]);
        expect(screen.queryByRole('option', {name: 'Former member'})).toBeNull();
    });

    test.each([['me', 'You'], ['u2', 'u2'], ['', 'Unassigned']])('people cannot load, assignee "%s": no picker, "%s" as text, and the buttons still work', async (assignee, text) => {
        mocked.listTeamUsers.mockRejectedValue(new Error('down'));
        await openPanel({assignee_id: assignee});
        expect(picker()).toBeNull();
        expect(screen.getByText(text)).toBeTruthy();
        await click(assignee ? 'Unassign' : 'Assign to me');
        expect(mocked.patchIssue.mock.calls).toEqual([['i1', {assignee_id: assignee ? '' : 'me'}]]);
    });

    test('the project\'s team is offered, not the current team or the one in the shared store', async () => {
        mocked.listTeamUsers.mockResolvedValueOnce([person('x1', 'Stranger')]);
        await loadPeople('elsewhere');
        await openPanel({assignee_id: 'u2'});
        expect(mocked.listTeamUsers.mock.calls).toEqual([['elsewhere'], [project.team_id]]); // the three sections share one load
        expect(screen.queryByRole('option', {name: 'Stranger'})).toBeNull();
        expect(chosen()).toBe('Amy');
    });
});

test.each([
    [{due_date: {from: '', to: '2026-03-05'}}, 'due date changed'],
    [{status_id: {}, due_date: {}}, 'status changed, due date changed'],
])('the inbox names a due date change, without the raw change: %j', async (changes, phrase) => {
    resetInbox();
    mocked.listInbox.mockResolvedValue({items: [{id: 'n1', kind: 'issue', team_id: 't', actor_id: 'x', snippet: '', create_at: NOW, read_at: 0, activity_kind: 'updated', issue_key: 'ABC-1', issue_title: 'Pour', changes} as unknown as InboxItem], unread_count: 1});
    render(<InboxMain/>);
    await act(async () => loadInbox());
    expect(screen.getByText(`Someone: ABC-1 Pour (${phrase})`)).toBeTruthy();
});
