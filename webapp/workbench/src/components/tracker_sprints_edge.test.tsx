// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge tests for sprints in the Tracker's lists, filter bar, bulk bar, side panel and inbox (H20.37).

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import InboxMain from './inbox_main';
import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {formatDueDate} from '../due_date';
import {resetInbox} from '../inbox_store';
import {pluginId} from '../manifest';
import {getState, resetState, wsHandlers} from '../store';
import type {InboxItem, Issue, ProjectDetail, ProjectSprints, Sprint, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    getIssue: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    listInbox: jest.fn(),
    patchIssue: jest.fn(),
    bulkPatchIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const DAY = 86400000;
const START = Date.UTC(2026, 2, 2); // first day of sprint 9
const project = {id: 'pa', team_id: 't', identifier: 'PA', name: 'Proj', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const statuses: Status[] = (['unstarted', 'completed', 'canceled'] as const).map((category, n) => ({id: category, project_id: 'pa', name: category, category, color: '#fff', sort_order: n}));
const mk = (n: number, title: string, extra: Partial<Issue> = {}): Issue => ({id: `i${n}`, project_id: 'pa', number: n, title: `${title} task`, description: '', status_id: 'unstarted', priority: 0, assignee_id: '', parent_id: '', sort_order: n, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const sprint = (n: number, closedAt = 0): Sprint => ({id: `s${n}`, project_id: 'pa', number: n, start_at: START + ((n - 9) * 14 * DAY), end_at: START + ((n - 8) * 14 * DAY), closed_at: closedAt});
const settings = {project_id: 'pa', length_weeks: 2, timezone: 'UTC', created_by: 'u', create_at: 1, update_at: 1};
const before: ProjectSprints = {settings, items: [sprint(10), sprint(9), sprint(8, 1)]};
const after: ProjectSprints = {settings, items: [sprint(11), sprint(10), sprint(9, 2), sprint(8, 1)]};
const never: ProjectSprints = {settings: null, items: []};

const issues = [
    mk(1, 'Loose'),
    mk(2, 'Ten', {sprint_id: 's10'}),
    mk(3, 'Nine', {sprint_id: 's9'}),
    mk(4, 'Finished', {sprint_id: 's9', status_id: 'completed'}),
    mk(5, 'Old', {sprint_id: 's8', status_id: 'canceled'}),
];
const rolled = issues.map((i) => (i.id === 'i3' ? {...i, sprint_id: 's10', update_at: 2} : i));

const detail = (sprints?: ProjectSprints): ProjectDetail => ({project, statuses, milestones: [], components: [], sprints});
function serve(sprints: ProjectSprints | undefined, list: Issue[] = issues) {
    mocked.getProject.mockResolvedValue(detail(sprints));
    mocked.listIssues.mockResolvedValue(list);
}

const titles = () => screen.queryAllByText(/ task$/).map((e) => e.textContent!.replace(' task', ''));
const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
const send = (name: string, data: unknown) => act(async () => {
    wsHandlers[`custom_${pluginId}_${name}`]({data});
});
const setClock = (ms: number) => jest.spyOn(Date, 'now').mockReturnValue(ms);
const ROLLOVER = START + (14 * DAY);
const rollover = (now = ROLLOVER) => {
    setClock(now);
    return send('sprints_changed', {project_id: 'pa'});
};
const optionsOf = (el: HTMLElement) => within(el).getAllByRole('option').map((o) => o.textContent);
const sprintFilter = () => screen.queryByLabelText<HTMLSelectElement>('Filter by sprint');
const bulkBar = () => screen.getByRole('group', {name: 'Bulk edit'});
const aside = () => screen.getByRole('complementary', {name: 'Issue details'});
const asideSprint = () => within(aside()).getByLabelText<HTMLSelectElement>('Sprint');
const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
const line = () => screen.queryByText(/^Sprint \d+ · /)?.textContent;

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<T>((a, b) => {
        resolve = a;
        reject = b;
    });
    return {promise, resolve, reject};
}

const setZone = (manualTimezone: string) => {
    const host = {entities: {teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}}, users: {currentUserId: 'me', profiles: {me: {timezone: {useAutomaticTimezone: false, manualTimezone}}}}}};
    setHostStore({getState: () => host, subscribe: () => () => {}});
};

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    resetInbox();
    localStorage.clear();
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    // Sprint 9 runs: Mar 2 to Mar 15.
    setClock(Date.UTC(2026, 2, 10));
    setZone('UTC');
    mocked.listProjects.mockResolvedValue([project]);
    mocked.listLabels.mockResolvedValue([]);
    serve(before);
});

afterEach(() => {
    setHostStore(null);
    window.history.pushState({}, '', '/');
    jest.restoreAllMocks();
});

async function start(search = '', view = 'list') {
    window.history.pushState({}, '', `/pigeon-loft/tracker${search}`);
    localStorage.setItem('wb.view.pa', view);
    const result = render(<TrackerMain/>);
    await waitFor(() => expect(getState().sprints.pa ?? getState().issues.length).toBeTruthy());
    return result;
}

async function selectAll() {
    click('Select issues');
    click('Select all shown');
}

const openIssue = (title: string) => act(async () => {
    fireEvent.click(screen.getByText(`${title} task`));
});

describe('the line under the filters', () => {
    const range = `${formatDueDate('2026-03-02')} – ${formatDueDate('2026-03-15')}`;

    test.each(['list', 'board', 'table'])('is there in the %s view, with the filter resolved', async (view) => {
        await start('?sprint=current', view);
        expect(titles().sort()).toEqual(['Finished', 'Nine']);
        expect(line()).toBe(`Sprint 9 · ${range} · 1 of 2 done`);
    });

    test.each([
        ['a sprint without issues', '?sprint=current', [mk(1, 'Loose')], '0 of 0 done'],
        ['a closed sprint', '?sprint=s8', issues, '1 of 1 done'],
        ['next', '?sprint=next', issues, '0 of 1 done'],
        ['an issue whose status is unknown', '?sprint=next', [mk(1, 'X', {sprint_id: 's10', status_id: 'gone'})], '0 of 1 done'],
    ])('%s', async (_, search, list, count) => {
        serve(before, list);
        await start(search);
        expect(line()).toMatch(new RegExp(` · ${count}$`));
    });

    test.each([['no filter', ''], ['none', '?sprint=none'], ['an unknown id', '?sprint=gone'], ['another filter', '?priority=0']])('is absent with %s', async (_, search) => {
        await start(search);
        expect(line()).toBeUndefined();
    });

    test('199 loaded issues are counted, 200 are not, also when the last one arrives later', async () => {
        const many = Array.from({length: 200}, (_, n) => mk(n + 1, `n${n + 1}`, {sprint_id: n < 3 ? 's9' : ''}));
        serve(before, many.slice(0, 199));
        await start('?sprint=current');
        expect(line()).toBe(`Sprint 9 · ${range} · 0 of 3 done`);
        await send('issue_created', {issue: many[199]});
        expect(line()).toBe(`Sprint 9 · ${range}`);
    });

    test('the count follows a finished issue', async () => {
        await start('?sprint=current');
        await send('issue_updated', {issue: {...issues[2], status_id: 'canceled', update_at: 2}});
        expect(line()).toMatch(/2 of 2 done$/);
    });

    test('dates are in the project zone, not the viewer\'s', async () => {
        setZone('America/New_York');
        await start('?sprint=current');
        expect(line()).toContain(range);
    });
});

describe('filtering', () => {
    test('the word stays in the address and the list while the sprint behind it moves on', async () => {
        await start('?x=a+b&sprint=next');
        expect(titles()).toEqual(['Ten']);
        serve(after, rolled);
        await rollover();
        expect(titles()).toEqual([]);
        expect(screen.getByText(/^No issues match these filters/)).toBeTruthy();
        expect(window.location.search).toBe('?x=a+b&sprint=next');
        fireEvent.change(sprintFilter()!, {target: {value: 'current'}});
        expect(titles()).toEqual(['Ten', 'Nine']);
        expect(window.location.search).toBe('?x=a+b&sprint=current');
        fireEvent.change(sprintFilter()!, {target: {value: ''}});
        expect(window.location.search).toBe('?x=a+b');
        expect(titles()).toHaveLength(5);
    });

    test('before the first day current shows nothing and next the first sprint', async () => {
        serve({settings, items: [sprint(11), sprint(10)]}, issues);
        await start('?sprint=current');
        expect(titles()).toEqual([]);
        expect(line()).toBeUndefined();
        fireEvent.change(sprintFilter()!, {target: {value: 'next'}});
        expect(titles()).toEqual(['Ten']);
    });

    test('a browser clock behind the server shows nothing until it reaches the first day, never everything', async () => {
        await start('?sprint=current');
        serve(after, rolled);
        await rollover(ROLLOVER - 1);
        expect([titles(), line()]).toEqual([[], undefined]);
        setClock(ROLLOVER);
        click('Board');
        await waitFor(() => expect(titles()).toEqual(['Ten', 'Nine']));
        click('List');
        await waitFor(() => expect(titles()).not.toEqual([]));
        expect(titles()).toEqual(['Ten', 'Nine']);
    });

    test('turned off, current matches nothing but stays visible, so it can be cleared', async () => {
        await start('?sprint=current');
        serve(never, issues.map((i) => ({...i, sprint_id: '', update_at: 2})));
        await rollover();
        expect(titles()).toEqual([]);
        expect([sprintFilter()!.value, line()]).toEqual(['current', undefined]);
        click('Clear');
        expect(titles()).toHaveLength(5);
        expect(sprintFilter()).toBeNull();
    });

    test('lists only closed sprints by number, and going back restores the filter', async () => {
        serve(after, rolled);
        await start('?sprint=s9');
        expect(optionsOf(sprintFilter()!)).toEqual(['Sprint: any', 'Current', 'Next', 'None', 'Sprint 9', 'Sprint 8']);
        expect(titles()).toEqual(['Finished']);
        window.history.pushState({}, '', '/pigeon-loft/tracker?sprint=none');
        act(() => {
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
        expect([sprintFilter()!.value, titles()]).toEqual(['none', ['Loose']]);
    });
});

describe('bulk edit', () => {
    const apply = () => act(async () => click('Apply'));
    const field = (name: string) => within(bulkBar()).getByLabelText<HTMLSelectElement>(name);
    const sent = () => mocked.bulkPatchIssues.mock.calls.map((c) => c[1]);

    test('No change sends no sprint, None sends an empty one, and the choice starts over', async () => {
        mocked.bulkPatchIssues.mockResolvedValue({issues: []});
        await start('?sprint=current');
        await selectAll();
        const ids = {issue_ids: ['i3', 'i4']};
        fireEvent.change(field('Sprint'), {target: {value: 's10'}});
        fireEvent.change(field('Sprint'), {target: {value: '*'}});
        expect(screen.getByRole<HTMLButtonElement>('button', {name: 'Apply'}).disabled).toBe(true);
        fireEvent.change(field('Priority'), {target: {value: '2'}});
        await apply();
        fireEvent.change(field('Sprint'), {target: {value: ''}});
        await apply();
        fireEvent.change(field('Sprint'), {target: {value: 's9'}});
        await apply();
        expect(sent()).toEqual([{...ids, priority: 2}, {...ids, sprint_id: ''}, {...ids, sprint_id: 's9'}]);
        expect(field('Sprint').value).toBe('*');
    });

    test('a refusal shows the reason, keeps the choice and the issues', async () => {
        mocked.bulkPatchIssues.mockRejectedValue(new client.ApiError('sprint is closed', 400));
        await start('?sprint=current');
        await selectAll();
        fireEvent.change(field('Sprint'), {target: {value: 's10'}});
        await apply();
        expect(within(bulkBar()).getByRole('alert').textContent).toBe('sprint is closed');
        expect(field('Sprint').value).toBe('s10');
        expect(titles()).toEqual(['Nine', 'Finished']);
        expect(screen.getByText('2 selected')).toBeTruthy();
    });

    test('issues moved out of the current sprint leave the list and the selection', async () => {
        mocked.bulkPatchIssues.mockResolvedValue({issues: [{...issues[2], sprint_id: 's10', update_at: 2}]});
        await start('?sprint=current');
        await selectAll();
        fireEvent.change(field('Sprint'), {target: {value: 's10'}});
        await apply();
        expect(titles()).toEqual(['Finished']);
        expect(screen.getByText('1 selected')).toBeTruthy();
    });

    test('a rollover drops what left the filter, for good, and does not select what came in', async () => {
        await start('?sprint=current', 'table');
        await selectAll();
        expect(screen.getByText('2 selected')).toBeTruthy();
        serve(after, rolled);
        await rollover();
        expect(titles()).toEqual(['Ten', 'Nine']);
        expect(screen.getAllByRole<HTMLInputElement>('checkbox').map((c) => c.checked)).toEqual([false, true]);
        expect(screen.getByText('1 selected')).toBeTruthy();
        expect(optionsOf(field('Sprint'))).toEqual(['No change', 'None', 'Sprint 10', 'Sprint 11']);
        await send('issue_updated', {issue: {...issues[3], sprint_id: 's10', update_at: 3}});
        expect(titles()).toEqual(['Ten', 'Nine', 'Finished']);
        expect(screen.getByText('1 selected')).toBeTruthy();
    });
});

describe('the side panel', () => {
    test('an own closed sprint is offered in place, and no longer after moving out of it', async () => {
        serve(after, rolled);
        mocked.patchIssue.mockResolvedValue({...issues[3], sprint_id: 's11', update_at: 3});
        await start();
        await openIssue('Finished');
        expect(optionsOf(asideSprint())).toEqual(['None', 'Sprint 9', 'Sprint 10', 'Sprint 11']);
        await act(async () => {
            fireEvent.change(asideSprint(), {target: {value: 's11'}});
        });
        expect([asideSprint().value, optionsOf(asideSprint())]).toEqual(['s11', ['None', 'Sprint 10', 'Sprint 11']]);
    });

    test('an issue without a sprint is offered the open ones; None sends an empty id', async () => {
        mocked.patchIssue.mockImplementation(async (id, patch) => ({...issues.find((i) => i.id === id)!, ...patch, update_at: 2} as Issue));
        await start();
        await openIssue('Loose');
        expect([asideSprint().value, optionsOf(asideSprint())]).toEqual(['', ['None', 'Sprint 9', 'Sprint 10']]);
        await openIssue('Ten');
        await act(async () => {
            fireEvent.change(asideSprint(), {target: {value: ''}});
        });
        expect(mocked.patchIssue.mock.calls).toEqual([['i2', {sprint_id: ''}]]);
        expect(asideSprint().value).toBe('');
    });

    test('a sprint that is not in the list reads Unavailable', async () => {
        serve(before, [mk(1, 'Lost', {sprint_id: 'gone'})]);
        await start();
        await openIssue('Lost');
        expect(optionsOf(asideSprint())).toEqual(['None', 'Unavailable', 'Sprint 9', 'Sprint 10']);
    });

    test('a refusal puts the sprint back and says why', async () => {
        const answer = deferred<Issue>();
        mocked.patchIssue.mockReturnValue(answer.promise);
        await start();
        await openIssue('Nine');
        fireEvent.change(asideSprint(), {target: {value: 's10'}});
        expect(asideSprint().value).toBe('s10');
        await act(async () => answer.reject(new client.ApiError('sprint is closed', 400)));
        expect(asideSprint().value).toBe('s9');
        expect(within(aside()).getByRole('alert').textContent).toContain('sprint is closed');
    });

    test('of two quick choices the last one stays, even when the first answer is late', async () => {
        const answers = [deferred<Issue>(), deferred<Issue>()];
        mocked.patchIssue.mockReturnValueOnce(answers[0].promise).mockReturnValueOnce(answers[1].promise);
        await start();
        await openIssue('Nine');
        fireEvent.change(asideSprint(), {target: {value: 's10'}});
        fireEvent.change(asideSprint(), {target: {value: ''}});
        await act(async () => answers[1].resolve({...issues[2], sprint_id: '', update_at: 3}));
        await act(async () => answers[0].resolve({...issues[2], sprint_id: 's10', update_at: 9}));
        expect(asideSprint().value).toBe('');
    });

    test('a refusal does not undo a rollover that came in between', async () => {
        const answer = deferred<Issue>();
        mocked.patchIssue.mockReturnValue(answer.promise);
        await start();
        await openIssue('Nine');
        fireEvent.change(asideSprint(), {target: {value: ''}});
        serve(after, rolled);
        await rollover();
        expect(asideSprint().value).toBe('s10');
        await act(async () => answer.reject(new Error('sprint is closed')));
        expect(asideSprint().value).toBe('s10');
    });
});

describe('the table', () => {
    test('sorts 9 before 10, a missing sprint after them, none last; descending is the reverse', async () => {
        serve(before, [...issues, mk(6, 'Lost', {sprint_id: 'gone'})]);
        await start('', 'table');
        expect(headers().slice(6, 8)).toEqual(['Component', 'Sprint']);
        click('Sprint');
        expect(titles()).toEqual(['Old', 'Nine', 'Finished', 'Ten', 'Lost', 'Loose']);
        click('Sprint');
        expect(titles()).toEqual(['Loose', 'Lost', 'Ten', 'Nine', 'Finished', 'Old']);
        const cells = screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[7].textContent);
        expect(cells).toEqual(['—', 'Unavailable', 'Sprint 10', 'Sprint 9', 'Sprint 9', 'Sprint 8']);
    });

    test('the column appears with the first issue in a sprint and leaves with the last', async () => {
        serve(before, [mk(1, 'Loose'), mk(2, 'Other', {sprint_id: ''})]);
        await start('', 'table');
        expect(headers()).not.toContain('Sprint');
        await send('issue_updated', {issue: mk(1, 'Loose', {sprint_id: 's9', update_at: 2})});
        expect(headers()).toContain('Sprint');
        expect(screen.getAllByRole('row').map((r) => r.children.length)).toEqual([10, 10, 10]);
        await send('issue_updated', {issue: mk(1, 'Loose', {update_at: 3})});
        expect(headers()).not.toContain('Sprint');
        expect(screen.getAllByRole('row').map((r) => r.children.length)).toEqual([9, 9, 9]);
    });

    test('the column stays when the filter hides every issue that has a sprint', async () => {
        await start('?sprint=none', 'table');
        expect(titles()).toEqual(['Loose']);
        expect(headers()).toContain('Sprint');
    });
});

test.each([['empty', never], ['missing', undefined]])('a project that never had sprints shows only the Sprints button (%s)', async (_, sprints) => {
    serve(sprints, [mk(1, 'Loose')]);
    await start();
    const words = () => screen.getAllByText(/sprint/i).map((e) => e.textContent);
    expect(words()).toEqual(['Sprints']);
    expect(within(screen.getByRole('group', {name: 'Filters'})).getAllByRole('combobox')).toHaveLength(6);
    await selectAll();
    expect(bulkBar().textContent).not.toMatch(/sprint/i);
    await openIssue('Loose');
    expect(aside().textContent).not.toMatch(/sprint/i);
    for (const view of ['Table', 'Board']) {
        click(view);
        await waitFor(() => expect(titles()).toEqual(['Loose', 'Loose'])); // eslint-disable-line no-await-in-loop
        expect(words()).toEqual(['Sprints']);
    }
});

// Changing the view reads the project again. That answer can be older than the one the event brought.
test('a slow view load does not put the sprints from before a rollover back', async () => {
    await start('?sprint=current');
    const slow = deferred<ProjectDetail>();
    mocked.getProject.mockReturnValueOnce(slow.promise);
    click('Table');
    serve(after, rolled);
    await rollover();
    expect(line()).toMatch(/^Sprint 10 /);
    await act(async () => slow.resolve(detail(before)));
    expect(line()).toMatch(/^Sprint 10 /);
    expect(titles()).toEqual(['Ten', 'Nine']);
});

test('the inbox names a sprint change among the others, also when the sprint was removed', async () => {
    const item = (id: string, changes: InboxItem['changes']): InboxItem => ({id, user_id: 'me', kind: 'issue', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'u1', snippet: '', create_at: 1, read_at: 0, issue_key: `PA-${id}`, issue_title: 'Fix', changes} as InboxItem);
    const items = [
        item('1', {priority: {from: 0, to: 1}, sprint_id: {from: 's1', to: 's2'}}),
        item('2', {sprint_id: {from: 's2', to: ''}}),
        item('3', {sprint: {from: 's2', to: ''}}),
    ];
    mocked.listInbox.mockResolvedValue({items, unread_count: 3});
    render(<InboxMain/>);
    await screen.findByRole('list', {name: 'Inbox items'});
    const text = screen.getAllByRole('link').map((a) => a.textContent);
    expect(text[0]).toContain('PA-1 Fix (priority changed, sprint changed)');
    expect(text[1]).toContain('PA-2 Fix (sprint changed)');
    expect(text[2]).not.toMatch(/sprint/i);
    expect(text.join()).not.toMatch(/s1|s2/);
});
