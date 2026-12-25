// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import {pluginId} from './manifest';
import {dispatch, getState, loadProjectMeta, resetState, resync, wsHandlers} from './store';
import type {Issue, Project, ProjectDetail, ProjectSprints} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    listProjects: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const proj = (id: string): Project => ({id, team_id: 't', identifier: id.toUpperCase(), name: id, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const mk = (id: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'a', number: 1, title: id, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const sprints = (...ids: string[]): ProjectSprints => ({settings: null, items: ids.map((id, n) => ({id, project_id: 'a', number: n + 1, start_at: 1, end_at: 2, closed_at: 0}))});
const detail = (s?: ProjectSprints): ProjectDetail => ({project: proj('a'), statuses: [], sprints: s});
const changed = (data: unknown = {project_id: 'a'}) => wsHandlers[`custom_${pluginId}_sprints_changed`]({data});
const flush = () => new Promise((r) => setTimeout(r));

function deferred<T>() {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => {
        resolve = r;
    });
    return {promise, resolve};
}

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mocked.listLabels.mockResolvedValue([]);
});

async function load() {
    mocked.getProject.mockResolvedValue(detail(sprints('s1')));
    await loadProjectMeta('a');
    mocked.getProject.mockClear();
}

test('a project detail load stores its sprints, and one without sprints keeps them', async () => {
    await load();
    expect(getState().sprints.a).toEqual(sprints('s1'));
    dispatch({type: 'projectMetaLoaded', projectId: 'a', milestones: [], components: []});
    expect(getState().sprints.a).toEqual(sprints('s1'));
});

test('sprints_changed refetches the project and issues of a loaded project', async () => {
    await load();
    mocked.getProject.mockResolvedValue(detail(sprints('s2')));
    mocked.listIssues.mockResolvedValue([mk('i', {sprint_id: 's2'})]);
    changed();
    await flush();
    expect(mocked.listIssues).toHaveBeenCalledWith('a', {page: 0, per_page: 200});
    expect(getState().sprints.a).toEqual(sprints('s2'));
    expect(getState().issues.map((i) => i.sprint_id)).toEqual(['s2']);
});

test('sprints_changed does nothing for a project that is not loaded, or without an id', async () => {
    changed();
    await load();
    changed({});
    changed({project_id: 'b'});
    expect(mocked.getProject).not.toHaveBeenCalled();
    expect(mocked.listIssues).not.toHaveBeenCalled();
});

test('only the newest of two overlapping refetches counts', async () => {
    await load();
    const slow = deferred<ProjectDetail>();
    mocked.getProject.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(detail(sprints('new')));
    mocked.listIssues.mockResolvedValueOnce([mk('old')]).mockResolvedValueOnce([mk('new')]);
    changed();
    changed();
    await flush();
    slow.resolve(detail(sprints('old')));
    await flush();
    expect(getState().sprints.a).toEqual(sprints('new'));
    expect(getState().issues.map((i) => i.id)).toEqual(['new']);
});

test('a reconnect reloads sprints, but not over a newer refetch', async () => {
    await load();
    mocked.listProjects.mockResolvedValue([proj('a')]);
    mocked.getProject.mockResolvedValue(detail(sprints('s2')));
    await resync('t', () => 't');
    expect(getState().sprints.a).toEqual(sprints('s2'));

    const slow = deferred<ProjectDetail>();
    mocked.getProject.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(detail(sprints('newest')));
    mocked.listIssues.mockResolvedValue([]);
    const done = resync('t', () => 't');
    await flush();
    changed();
    await flush();
    slow.resolve(detail(sprints('stale')));
    await done;
    expect(getState().sprints.a).toEqual(sprints('newest'));
});

test('a project removed from the team loses its sprints', async () => {
    await load();
    dispatch({type: 'projectCreated', project: proj('a')});
    dispatch({type: 'projectsLoaded', projects: [], replaceTeam: 't'});
    expect(getState().sprints).toEqual({});
});
