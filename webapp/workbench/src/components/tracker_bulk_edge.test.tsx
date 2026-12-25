// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge tests for selecting issues, saved views and failed loads in the Tracker (H20.25).

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {dispatch, getState, resetState} from '../store';
import type {Issue, Project, TrackerView} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    listTeamUsers: jest.fn(),
    getPeople: jest.fn(),
    listDepartments: jest.fn(),
    createIssue: jest.fn(),
    listIssueTemplates: jest.fn(),
    listTrackerViews: jest.fn(),
    createTrackerView: jest.fn(),
    bulkPatchIssues: jest.fn(),
}));
jest.mock('./issue_aside', () => ({
    __esModule: true,
    default: ({issueId}: {issueId: string}) => <div data-testid='aside'>{issueId}</div>,
}));
jest.mock('./time_report', () => ({__esModule: true, default: () => <div>{'Time screen'}</div>}));
jest.mock('./qa_view', () => ({QaView: () => <div>{'Tests screen'}</div>}));
const mocked = client as jest.Mocked<typeof client>;

const project = (id: string, team = 't'): Project => ({id, team_id: team, identifier: id.toUpperCase(), name: `Proj ${id}`, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const mk = (n: number, title: string, extra: Partial<Issue> = {}): Issue => ({id: `i${n}`, project_id: 'pa', number: n, title, description: '', status_id: 's1', priority: 1, assignee_id: '', parent_id: '', sort_order: n, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const saved = (query: string, extra: Partial<TrackerView> = {}): TrackerView => ({id: 'v1', project_id: 'pa', user_id: 'me', name: 'Saved', query, view: 'table', shared: false, create_at: 1, ...extra});

let issues: Issue[];
let team: string;
const hostListeners = new Set<() => void>();
const setTeam = (id: string) => act(async () => {
    team = id;
    hostListeners.forEach((l) => l());
});

const button = (name: string | RegExp) => screen.getByRole('button', {name}) as HTMLButtonElement;
const click = (name: string | RegExp) => act(async () => {
    fireEvent.click(button(name));
});
const box = (title: string) => screen.getByRole('checkbox', {name: new RegExp(`^Select .* ${title}$`)}) as HTMLInputElement;
const tick = (title: string) => fireEvent.click(box(title));
const boxes = () => screen.queryAllByRole('checkbox', {name: /^Select /});
const count = () => screen.queryByText(/^\d+ selected$/)?.textContent;
const pickIn = (name: string, value: string) => fireEvent.change(within(screen.getByRole('group', {name: 'Bulk edit'})).getByRole('combobox', {name}), {target: {value}});
const go = (search: string) => act(async () => {
    window.history.pushState({}, '', `/pigeon-loft/tracker${search}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
});

function answers() {
    const calls: Array<{resolve: (v: {issues: Issue[]}) => void; reject: (e: Error) => void}> = [];
    mocked.bulkPatchIssues.mockImplementation(() => new Promise((resolve, reject) => {
        calls.push({resolve, reject});
    }));
    return calls;
}

async function mount(search = '', layout = 'List') {
    window.history.replaceState({}, '', `/pigeon-loft/tracker${search}`);
    const result = render(<TrackerMain/>);
    await act(async () => {});
    if (layout !== 'List') {
        await click(layout);
    }
    return result;
}

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    localStorage.clear();
    team = 't';
    hostListeners.clear();
    let state: unknown;
    let of = '';
    setHostStore({
        getState: () => {
            if (of !== team) {
                of = team;
                state = {entities: {teams: {currentTeamId: team}, users: {currentUserId: 'me', profiles: {}}}};
            }
            return state;
        },
        subscribe: (l) => {
            hostListeners.add(l);
            return () => hostListeners.delete(l);
        },
    });
    issues = [mk(1, 'Alpha'), mk(2, 'Beta', {priority: 2}), mk(3, 'Gamma')];
    mocked.listProjects.mockImplementation(async (t) => (t === 't2' ? [project('pc', 't2')] : [project('pa', t), project('pb', t)]));
    mocked.getProject.mockImplementation(async (id) => ({
        project: project(id),
        statuses: [
            {id: 's1', project_id: id, name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 0},
            {id: 's2', project_id: id, name: 'Done', category: 'completed', color: '#fff', sort_order: 1},
        ],
    }));
    mocked.listIssues.mockImplementation(async (id) => (id === 'pa' ? issues : [mk(9, `In ${id}`, {project_id: id})]));
    mocked.listLabels.mockResolvedValue([]);
    mocked.listTeamUsers.mockResolvedValue([]);
    mocked.getPeople.mockImplementation(async (t) => ({profiles: [], can_admin: t === 'tadmin'}));
    mocked.listDepartments.mockResolvedValue([]);
    mocked.listIssueTemplates.mockResolvedValue([]);
    mocked.listTrackerViews.mockResolvedValue([]);
});
afterEach(() => {
    setHostStore(null);
    jest.restoreAllMocks();
});

describe.each(['List', 'Table'])('%s', (layout) => {
    test('off means no trace: same markup before and after', async () => {
        await mount('', layout);
        const issuesMarkup = () => (layout === 'Table' ? screen.getByRole('table') : screen.getByRole('region', {name: 'Todo'})).outerHTML;
        const before = issuesMarkup();
        expect(boxes()).toHaveLength(0);
        expect(before).not.toContain('checkbox');
        expect(screen.queryByRole('group', {name: 'Bulk edit'})).toBeNull();
        expect(button('Select issues').getAttribute('aria-pressed')).toBe('false');
        await click('Select issues');
        expect(boxes()).toHaveLength(3);
        expect(button('Select issues').getAttribute('aria-pressed')).toBe('true');
        if (layout === 'Table') {
            const [head, first] = screen.getAllByRole('row');
            expect(head.children).toHaveLength(first.children.length);
        }
        await click('Select issues');
        expect(issuesMarkup()).toBe(before);
    });

    test('ticking opens nothing, a click on the issue opens it and ticks nothing', async () => {
        await mount('', layout);
        await click('Select issues');
        tick('Alpha');
        fireEvent.click(box('Beta').parentElement!);
        expect(box('Alpha').closest('button')).toBeNull();
        expect(count()).toBe('1 selected');
        expect(screen.queryByTestId('aside')).toBeNull();
        tick('Alpha');
        expect(count()).toBe('0 selected');
        await click(/Gamma/);
        expect(screen.getByTestId('aside').textContent).toBe('i3');
        expect(count()).toBe('0 selected');
        tick('Beta');
        expect(screen.getByTestId('aside').textContent).toBe('i3');
    });

    test.each<[string, () => Promise<void>]>([
        ['a filter', async () => {
            fireEvent.change(screen.getByLabelText('Filter by priority'), {target: {value: '1'}});
        }],
        ['another layout', () => click(layout === 'List' ? 'Table' : 'List')],
        ['the board', () => click('Board')],
        ['Time', () => click('Time')],
        ['back or forward to other filters', () => go('?priority=1')],
        ['another project', () => click(/^PB ?Proj pb$/)],
        ['another team', () => setTeam('t2')],
    ])('%s ends selecting and forgets the ticks', async (_, change) => {
        await mount('', layout);
        await click('Select issues');
        tick('Alpha');
        await change();
        expect(boxes()).toHaveLength(0);
        expect(count()).toBeUndefined();
        if (team === 't') {
            await go('');
            await click(/^PA ?Proj pa$/);
            await click(layout);
            await click('Select issues');
            expect(count()).toBe('0 selected');
            expect(box('Alpha').checked).toBe(false);
        }
    });

    test('an address change that leaves the filters alone keeps the ticks', async () => {
        await mount('?priority=1', layout);
        await click('Select issues');
        tick('Alpha');
        await go('?priority=1&other=x');
        window.history.replaceState({}, '', '/pigeon-loft/tracker?priority=1&other=y'); // the host may also do it without an event
        tick('Gamma');
        expect(count()).toBe('2 selected');
    });

    test.each<[string, () => void]>([
        ['deleted', () => dispatch({type: 'issueDeleted', issueId: 'i1'})],
        ['moved to another project', () => dispatch({type: 'issueUpserted', issue: mk(1, 'Alpha', {project_id: 'pb', update_at: 2})})],
        ['changed so the filter hides it', () => dispatch({type: 'issueUpserted', issue: mk(1, 'Alpha', {priority: 4, update_at: 2})})],
    ])('an issue %s by someone else leaves the selection for good', async (how, event) => {
        await mount('?priority=1', layout);
        await click('Select issues');
        tick('Alpha');
        tick('Gamma');
        act(event);
        expect(count()).toBe('1 selected');
        expect(box('Gamma').checked).toBe(true);
        if (how !== 'deleted') {
            act(() => dispatch({type: 'issueUpserted', issue: mk(1, 'Alpha', {update_at: 3})}));
            expect(box('Alpha').checked).toBe(false);
        }
        mocked.bulkPatchIssues.mockResolvedValue({issues: []});
        pickIn('Status', 's2');
        await click('Apply');
        expect(mocked.bulkPatchIssues.mock.calls).toEqual([['pa', {issue_ids: ['i3'], status_id: 's2'}]]);
    });
});

test('an issue changed or added by someone else does not touch the ticks', async () => {
    await mount();
    await click('Select issues');
    tick('Alpha');
    act(() => {
        dispatch({type: 'issueUpserted', issue: mk(1, 'Alpha two', {status_id: 's2', update_at: 2})});
        dispatch({type: 'issueUpserted', issue: mk(4, 'Delta')});
    });
    expect(box('Alpha two').checked).toBe(true);
    expect(box('Delta').checked).toBe(false);
    expect(count()).toBe('1 selected');
});

test('an issue deleted while Apply runs leaves the selection; the rest stays for the next Apply', async () => {
    const calls = answers();
    await mount();
    await click('Select issues');
    await click('Select all shown');
    pickIn('Priority', '3');
    await click('Apply');
    act(() => dispatch({type: 'issueDeleted', issueId: 'i2'}));
    expect(count()).toBe('2 selected');
    await act(async () => calls[0].resolve({issues: issues.map((i) => ({...i, priority: 3, update_at: 2}))}));
    expect(screen.queryByText('Beta')).toBeNull();
    expect(count()).toBe('2 selected');
    pickIn('Status', 's2');
    await click('Apply');
    expect(mocked.bulkPatchIssues.mock.calls.map((c) => c[1])).toEqual([
        {issue_ids: ['i1', 'i2', 'i3'], priority: 3},
        {issue_ids: ['i1', 'i3'], status_id: 's2'},
    ]);
});

test('a refusal keeps the selection', async () => {
    mocked.bulkPatchIssues.mockRejectedValue(new client.ApiError('issue not found', 404));
    await mount();
    await click('Select issues');
    tick('Beta');
    pickIn('Status', 's2');
    await click('Apply');
    expect(screen.getByRole('alert').textContent).toContain('Nothing was changed.');
    expect(count()).toBe('1 selected');
    expect(getState().issues.find((i) => i.id === 'i2')?.status_id).toBe('s1');
});

test('a filter change while Apply runs: the late answer shows, selecting stays off', async () => {
    const calls = answers();
    await mount();
    await click('Select issues');
    tick('Beta');
    pickIn('Priority', '1');
    await click('Apply');
    fireEvent.change(screen.getByLabelText('Filter by priority'), {target: {value: '1'}});
    expect(screen.queryByText('Beta')).toBeNull();
    await act(async () => calls[0].resolve({issues: [mk(2, 'Beta', {priority: 1, update_at: 2})]}));
    expect(screen.getByText('Beta')).toBeTruthy();
    expect(boxes()).toHaveLength(0);
});

test('Select all shown takes the first 100 in store order, also in a sorted table; a 101st tick blocks Apply', async () => {
    issues = Array.from({length: 101}, (_, i) => mk(i + 1, `Issue ${String(i + 1).padStart(3, '0')}`));
    mocked.bulkPatchIssues.mockResolvedValue({issues: []});
    await mount('', 'Table');
    await click(/^Title/);
    await click(/^Title/);
    expect(within(screen.getAllByRole('row')[1]).getByText('Issue 101')).toBeTruthy();
    await click('Select issues');
    await click('Select all shown');
    expect(count()).toBe('100 selected');
    expect(box('Issue 101').checked).toBe(false);
    pickIn('Status', 's2');
    tick('Issue 101');
    expect(count()).toBe('101 selected');
    expect(button('Apply').disabled).toBe(true);
    tick('Issue 001');
    await click('Apply');
    expect(mocked.bulkPatchIssues.mock.calls[0][1].issue_ids).toEqual(issues.slice(1).map((i) => i.id));
    await click('Clear');
    expect(count()).toBe('0 selected');
    expect(boxes()).toHaveLength(101);
});

test('groups: a collapsed one and "No status" show their tick boxes while selecting', async () => {
    issues = [mk(1, 'Alpha'), mk(2, 'Lost', {status_id: 'gone'})];
    await mount();
    await click(/^Todo/);
    await click(/^No status/);
    await click('Select issues');
    expect(boxes()).toHaveLength(2);
    expect(button(/^Todo/).getAttribute('aria-expanded')).toBe('true');
    await click('Select issues');
    expect(screen.queryByText('Alpha')).toBeNull();
});

test('markup in a title is text in the tick box name', async () => {
    issues = [mk(1, '<script>alert(1)</script>')];
    await mount();
    await click('Select issues');
    expect(boxes()[0].getAttribute('aria-label')).toBe('Select PA-1 <script>alert(1)</script>');
    expect(document.querySelector('script')).toBeNull();
});

describe('saved views', () => {
    const applySaved = async () => {
        await click('Views');
        await click('Saved');
    };

    test.each([
        ['known and unknown parts', '?priority=1&sprint=current&bogus=1', '?priority=1&sprint=current'],
        ['a priority out of range', '?priority=9&status=s1', '?status=s1'],
        ['an issue key is not opened', '?issue=PA-1&priority=2', '?priority=2'],
        ['without the question mark', 'priority=1', '?priority=1'],
        ['broken escapes', '?status=%E0%A4%A&priority=1', `?status=${encodeURIComponent('\uFFFD%A')}&priority=1`],
        ['nothing at all', '', ''],
        ['only rubbish', '&&==?&%', ''],
    ])('%s', async (_, query, search) => {
        mocked.listTrackerViews.mockResolvedValue([saved(query)]);
        await mount();
        await applySaved();
        expect(window.location.search).toBe(search);
        expect(button('Table').getAttribute('aria-pressed')).toBe('true');
        expect(screen.queryByTestId('aside')).toBeNull();
    });

    test('replaces the filters of now, keeps other parts of the address, and remembers the layout', async () => {
        mocked.listTrackerViews.mockResolvedValue([saved('?priority=2')]);
        await mount('?keep=a%20b&status=s1&priority=1');
        await applySaved();
        expect(window.location.search).toBe('?keep=a%20b&priority=2');
        expect(screen.getByText('Beta')).toBeTruthy();
        expect(screen.queryByText('Alpha')).toBeNull();
        expect(localStorage.getItem('wb.view.pa')).toBe('table');
    });

    test.each([
        ['Time', 'Time screen'],
        ['Tests', 'Tests screen'],
    ])('from %s a view opens its layout; saving there is off', async (layout, text) => {
        mocked.listTrackerViews.mockResolvedValue([saved('?priority=1', {view: 'board'})]);
        await mount('', layout);
        expect(screen.getByText(text)).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Select issues'})).toBeNull();
        await click('Views');
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'x'}});
        expect(button('Save current view').disabled).toBe(true);
        await click('Saved');
        expect(screen.queryByText(text)).toBeNull();
        expect(button('Board').getAttribute('aria-pressed')).toBe('true');
        expect(window.location.search).toBe('?priority=1');
    });

    test('saving takes only the filters from the address, and the layout on screen', async () => {
        mocked.createTrackerView.mockResolvedValue(saved(''));
        await mount('?issue=nope&x=1&priority=1&assignee=none', 'Board');
        await click('Views');
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Mine'}});
        await click('Save current view');
        expect(mocked.createTrackerView.mock.calls).toEqual([['pa', {name: 'Mine', query: '?priority=1&assignee=none', view: 'board', shared: false}]]);
    });

    test('applying one ends selecting', async () => {
        mocked.listTrackerViews.mockResolvedValue([saved('?priority=1', {view: 'list'})]);
        await mount();
        await click('Select issues');
        tick('Beta');
        await applySaved();
        expect(count()).toBeUndefined();
    });

    test.each([
        ['tadmin', true],
        ['tmember', false],
    ])('someone else\'s shared view in %s: Delete is offered %s', async (id, offered) => {
        team = id;
        mocked.listTrackerViews.mockResolvedValue([saved('', {user_id: 'other', shared: true})]);
        await mount();
        await click('Views');
        expect(button('Saved')).toBeTruthy();
        expect(Boolean(screen.queryByRole('button', {name: 'Delete Saved'}))).toBe(offered);
    });
});

test('templates and views that fail to load leave the Tracker working', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mocked.listIssueTemplates.mockRejectedValue(new Error('templates down'));
    mocked.listTrackerViews.mockRejectedValue(new Error('views down'));
    mocked.createIssue.mockResolvedValue(mk(4, 'Delta'));
    mocked.bulkPatchIssues.mockResolvedValue({issues: [mk(4, 'Delta', {priority: 2, update_at: 2})]});
    await mount();
    await click('Views');
    expect(screen.getByText('views down')).toBeTruthy();
    await click('Views');
    await click('New issue in Todo');
    fireEvent.change(screen.getByLabelText('New issue title'), {target: {value: 'Delta'}});
    await act(async () => {
        fireEvent.keyDown(screen.getByLabelText('New issue title'), {key: 'Enter'});
    });
    expect(mocked.createIssue).toHaveBeenCalledWith('pa', {title: 'Delta', status_id: 's1'});
    await click('Select issues');
    tick('Delta');
    pickIn('Priority', '2');
    await click('Apply');
    expect(count()).toBe('1 selected');
    expect(getState().issues.find((i) => i.id === 'i4')?.priority).toBe(2);
    expect(screen.queryByRole('alert')).toBeNull();
});
