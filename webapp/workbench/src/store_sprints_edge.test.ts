// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge tests for sprints in the store and the client: events, races and reconnects (H20.34).

import * as client from './client';
import {applyFilters, parseFilters} from './filters';
import {pluginId} from './manifest';
import {resolveSprintFilter} from './sprints';
import {dispatch, getState, loadProjectMeta, resetState, resync, wsHandlers} from './store';
import type {Issue, Project, ProjectDetail, ProjectSprints, Sprint} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    listProjects: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const NOW = 1000;
const proj = (id: string, team = 't'): Project => ({id, team_id: team, identifier: id.toUpperCase(), name: id, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const mk = (id: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'a', number: 1, title: id, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const sprint = (number: number, closedAt = 0): Sprint => ({id: `s${number}`, project_id: 'a', number, start_at: 1, end_at: 2, closed_at: closedAt});
const sprints = (...numbers: number[]): ProjectSprints => ({settings: null, items: numbers.map((n) => sprint(n))});
const detail = (id: string, s?: ProjectSprints): ProjectDetail => ({project: proj(id), statuses: [], sprints: s});
const event = (data?: unknown) => wsHandlers[`custom_${pluginId}_sprints_changed`]({data});
const changed = (id = 'a') => event({project_id: id});
const flush = () => new Promise((r) => setTimeout(r));
const stored = (id = 'a') => getState().sprints[id]?.items.map((s) => s.number);
const sprintIds = () => Object.fromEntries(getState().issues.map((i) => [i.id, i.sprint_id ?? '']));

type Answer<T> = {id: string; resolve: (v: T) => void; reject: (e: Error) => void};

// Holds every request until the test answers it.
function hold<T>(fn: jest.MockedFunction<(id: string) => Promise<T>>) {
    const calls: Array<Answer<T>> = [];
    fn.mockImplementation((id) => new Promise<T>((resolve, reject) => {
        calls.push({id, resolve, reject});
    }));
    return calls;
}
const holdProjects = () => hold(mocked.getProject);
const holdIssues = () => hold(mocked.listIssues as unknown as jest.MockedFunction<(id: string) => Promise<Issue[]>>);

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    mocked.listLabels.mockResolvedValue([]);
});
afterEach(() => jest.restoreAllMocks());

function loaded(id = 'a', s = sprints(1, 2), issues: Issue[] = []) {
    dispatch({type: 'projectMetaLoaded', projectId: id, milestones: [], components: [], sprints: s});
    dispatch({type: 'issuesLoaded', issues});
}

describe('which events refetch', () => {
    test.each([[undefined], [null], ['a'], [{}], [{project_id: ''}], [{project_id: null}], [{project_id: 7}], [{project: 'a'}]])('%j is ignored', async (data) => {
        loaded();
        event(data);
        expect(() => wsHandlers[`custom_${pluginId}_sprints_changed`](undefined as never)).not.toThrow();
        await flush();
        expect(mocked.getProject).not.toHaveBeenCalled();
        expect(mocked.listIssues).not.toHaveBeenCalled();
    });

    test('a numeric-looking id stays text', async () => {
        loaded('123');
        mocked.getProject.mockResolvedValue(detail('123', sprints(3)));
        mocked.listIssues.mockResolvedValue([]);
        changed('123');
        await flush();
        expect(mocked.getProject.mock.calls).toEqual([['123']]);
        expect(stored('123')).toEqual([3]);
    });

    test('issues without details count as loaded; an unrelated project does not', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('i')]});
        dispatch({type: 'projectsLoaded', projects: [proj('a'), proj('b')]});
        const answers = holdProjects();
        holdIssues();
        changed('b');
        changed('a');
        expect(answers.map((c) => c.id)).toEqual(['a']);
    });

    test('a loaded project of another team is refetched without touching the one on screen', async () => {
        loaded('a', sprints(1, 2), [mk('i', {sprint_id: 's1'})]);
        loaded('z', sprints(7), [mk('j', {project_id: 'z', sprint_id: 's7'})]);
        mocked.getProject.mockResolvedValue(detail('z', sprints(8)));
        mocked.listIssues.mockResolvedValue([mk('j', {project_id: 'z', sprint_id: 's8', update_at: 2})]);
        changed('z');
        await flush();
        expect([stored('a'), stored('z')]).toEqual([[1, 2], [8]]);
        expect(sprintIds()).toEqual({i: 's1', j: 's8'});
    });

    test('a project deleted before a reconnect is forgotten and not refetched', async () => {
        dispatch({type: 'projectsLoaded', projects: [proj('a'), proj('b'), proj('z', 'other')]});
        loaded('a', sprints(1), [mk('i')]);
        loaded('b', sprints(2));
        loaded('z', sprints(3));
        mocked.listProjects.mockResolvedValue([proj('b')]);
        mocked.getProject.mockResolvedValue(detail('b', sprints(4)));
        await resync('t', () => 't');
        expect(getState().sprints).toEqual({b: sprints(4), z: sprints(3)});
        mocked.getProject.mockClear();
        changed('a');
        expect(mocked.getProject).not.toHaveBeenCalled();
    });

    test('an event during the very first load does not start a second one; the load still applies', async () => {
        const answers = holdProjects();
        const load = loadProjectMeta('a');
        changed();
        expect(answers).toHaveLength(1);
        answers[0].resolve(detail('a', sprints(1, 2)));
        await load;
        expect(stored()).toEqual([1, 2]);
    });
});

describe('what a refetch changes', () => {
    test('a saved view on current follows the rollover', async () => {
        const shown = () => applyFilters(getState().issues, resolveSprintFilter(parseFilters('?sprint=current'), getState().sprints.a, NOW)).map((i) => i.id);
        loaded('a', sprints(1, 2), [mk('open', {sprint_id: 's1'}), mk('finished', {sprint_id: 's1'}), mk('planned', {sprint_id: 's2'})]);
        expect(shown().sort()).toEqual(['finished', 'open']);
        mocked.getProject.mockResolvedValue(detail('a', {settings: null, items: [sprint(3), sprint(2), sprint(1, 500)]}));
        mocked.listIssues.mockResolvedValue([mk('open', {sprint_id: 's2', update_at: 2}), mk('finished', {sprint_id: 's1'}), mk('planned', {sprint_id: 's2'})]);
        changed();
        await flush();
        expect(shown().sort()).toEqual(['open', 'planned']);
    });

    test('turning off empties the settings, and milestones and components come along', async () => {
        const settings = {project_id: 'a', length_weeks: 2, timezone: 'UTC', created_by: 'u', create_at: 1, update_at: 1};
        loaded('a', {settings, items: [sprint(1)]});
        const milestone = {id: 'm', project_id: 'a', name: 'M', update_at: 1};
        const component = {id: 'c', project_id: 'a', name: 'C', update_at: 1};
        mocked.getProject.mockResolvedValue({...detail('a', {settings: null, items: []}), milestones: [milestone], components: [component]} as unknown as ProjectDetail);
        mocked.listIssues.mockResolvedValue([]);
        changed();
        await flush();
        expect(getState().sprints.a).toEqual({settings: null, items: []});
        expect(getState().milestones.a).toEqual({m: milestone});
        expect(getState().components.a).toEqual({c: component});
    });

    test('edits, new issues and deletions made meanwhile win; older copies do not', async () => {
        loaded('a', sprints(1), [mk('edited'), mk('moved', {sprint_id: 's1'}), mk('deleted'), mk('gone')]);
        const issues = holdIssues();
        mocked.getProject.mockResolvedValue(detail('a', sprints(1, 2)));
        changed();
        dispatch({type: 'issueUpserted', issue: mk('edited', {title: 'mine', sprint_id: 's2', update_at: NOW + 5})});
        dispatch({type: 'issueUpserted', issue: mk('created', {create_at: NOW, update_at: NOW})});
        dispatch({type: 'issueDeleted', issueId: 'deleted', at: NOW});
        issues[0].resolve([mk('edited', {update_at: NOW}), mk('moved', {sprint_id: 's2', update_at: 3}), mk('deleted')]);
        await flush();
        expect(sprintIds()).toEqual({edited: 's2', moved: 's2', created: ''});
        expect(getState().issues.find((i) => i.id === 'edited')?.title).toBe('mine');
    });

    test('an answer with a failed half changes nothing, and the next event recovers', async () => {
        loaded('a', sprints(1), [mk('i', {sprint_id: 's1'})]);
        const before = getState();
        mocked.getProject.mockResolvedValue(detail('a', sprints(2)));
        mocked.listIssues.mockRejectedValueOnce(new Error('down')).mockResolvedValue([mk('i', {sprint_id: 's2', update_at: 2})]);
        changed();
        await flush();
        expect(getState()).toBe(before);
        expect(console.warn).toHaveBeenCalled();
        mocked.getProject.mockRejectedValueOnce(new Error('down'));
        changed();
        await flush();
        expect(getState()).toBe(before);
        changed();
        await flush();
        expect([stored(), sprintIds()]).toEqual([[2], {i: 's2'}]);
    });
});

describe('races', () => {
    test('in a burst only the last answer counts, whatever order they come in', async () => {
        loaded();
        const projects = holdProjects();
        const issues = holdIssues();
        for (let n = 0; n < 4; n++) {
            changed();
        }
        for (const n of [2, 0, 3, 1]) {
            issues[n].resolve([mk(`i${n}`)]);
            projects[n].resolve(detail('a', sprints(10 + n)));
            await flush(); // eslint-disable-line no-await-in-loop
            expect(stored()).toEqual(n === 3 || n === 1 ? [13] : [1, 2]);
        }
        expect(getState().issues.map((i) => i.id)).toEqual(['i3']);
    });

    test('a late failure of an overtaken refetch does not undo the newer one', async () => {
        loaded();
        const projects = holdProjects();
        mocked.listIssues.mockResolvedValue([]);
        changed();
        changed();
        projects[1].resolve(detail('a', sprints(5)));
        await flush();
        projects[0].reject(new Error('late'));
        await flush();
        expect(stored()).toEqual([5]);
    });

    test('refetches of two projects do not cancel each other', async () => {
        loaded('a');
        loaded('b');
        const projects = holdProjects();
        mocked.listIssues.mockResolvedValue([]);
        changed('a');
        changed('b');
        projects[1].resolve(detail('b', sprints(6)));
        projects[0].resolve(detail('a', sprints(5)));
        await flush();
        expect([stored('a'), stored('b')]).toEqual([[5], [6]]);
    });

    // The dialog rereads the project after a write; the answer may be older than one an event brought.
    test('a slow project load does not put older sprints over an event refetch', async () => {
        loaded();
        const projects = holdProjects();
        mocked.listIssues.mockResolvedValue([]);
        const load = loadProjectMeta('a');
        changed();
        projects[1].resolve(detail('a', sprints(2, 3)));
        await flush();
        projects[0].resolve(detail('a', sprints(1, 2)));
        await load;
        expect(stored()).toEqual([2, 3]);
    });
});

describe('reconnect', () => {
    beforeEach(() => {
        dispatch({type: 'projectsLoaded', projects: [proj('a'), proj('b')]});
        mocked.listProjects.mockResolvedValue([proj('a'), proj('b')]);
    });

    test('an event refetch from before it does not overwrite what the reconnect read', async () => {
        loaded('a', sprints(1), [mk('i', {sprint_id: 's1'})]);
        const projects = holdProjects();
        const issues = holdIssues();
        changed();
        const done = resync('t', () => 't');
        await flush();
        issues[1].resolve([mk('i', {sprint_id: 's3', update_at: 3})]);
        projects[1].resolve(detail('a', sprints(3)));
        await done;
        issues[0].resolve([mk('i', {sprint_id: 's2', update_at: 2})]);
        projects[0].resolve(detail('a', sprints(2)));
        await flush();
        expect([stored(), sprintIds()]).toEqual([[3], {i: 's3'}]);
    });

    test('an event during it wins for sprints, while milestones still come from it', async () => {
        loaded('a', sprints(1));
        const projects = holdProjects();
        mocked.listIssues.mockResolvedValue([]);
        const done = resync('t', () => 't');
        await flush();
        changed();
        projects[1].resolve(detail('a', sprints(3)));
        await flush();
        projects[0].resolve({...detail('a', sprints(2)), milestones: [{id: 'm', project_id: 'a', name: 'M', update_at: 1}]} as unknown as ProjectDetail);
        await done;
        expect(stored()).toEqual([3]);
        expect(Object.keys(getState().milestones.a)).toEqual(['m']);
    });

    test('one project failing keeps its sprints and does not stop the other', async () => {
        loaded('a', sprints(1));
        loaded('b', sprints(2));
        mocked.getProject.mockImplementation((id) => (id === 'a' ? Promise.reject(new Error('down')) : Promise.resolve(detail('b', sprints(9)))));
        await resync('t', () => 't');
        expect([stored('a'), stored('b')]).toEqual([[1], [9]]);
    });

    test('its answer is dropped after a team switch', async () => {
        loaded('a', sprints(1));
        const projects = holdProjects();
        let team = 't';
        const done = resync('t', () => team);
        await flush();
        team = 'other';
        projects[0].resolve(detail('a', sprints(9)));
        await done;
        expect(stored()).toEqual([1]);
    });
});

describe('client', () => {
    const fetched = jest.fn();
    const realFetch = global.fetch;
    beforeEach(() => {
        fetched.mockResolvedValue({ok: true, status: 204, statusText: '', headers: new Map(), text: async () => '', json: async () => ({})});
        global.fetch = fetched as unknown as typeof fetch;
    });
    afterEach(() => {
        global.fetch = realFetch;
    });

    test('exact methods, addresses and bodies', async () => {
        const body = {length_weeks: 1, first_day: '2026-03-02', timezone: 'Asia/Kolkata'};
        await client.turnOnSprints('p1', body);
        await client.changeSprintLength('p1', {length_weeks: 4});
        await client.turnOffSprints('p1');
        const calls = fetched.mock.calls.map(([url, init]) => [init.method, String(url).replace(/^.*\/projects/, '/projects'), init.body && JSON.parse(init.body)]);
        expect(calls).toEqual([
            ['POST', '/projects/p1/sprints', body],
            ['PATCH', '/projects/p1/sprints', {length_weeks: 4}],
            ['DELETE', '/projects/p1/sprints', undefined],
        ]);
    });

    test.each(['', '..', '.'])('the bad project id %j fails before any request', async (id) => {
        await expect(client.turnOnSprints(id, {length_weeks: 1, first_day: '2026-03-02', timezone: 'UTC'})).rejects.toThrow();
        await expect(client.changeSprintLength(id, {length_weeks: 1})).rejects.toThrow();
        await expect(client.turnOffSprints(id)).rejects.toThrow();
        expect(fetched).not.toHaveBeenCalled();
    });
});
