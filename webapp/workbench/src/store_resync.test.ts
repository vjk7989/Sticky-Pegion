// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import {dispatch, getState, resetState, resync, wsHandlers} from './store';
import type {Issue, Project} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    listProjects: jest.fn(),
    listIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const proj = (id: string, team = 't'): Project => ({id, team_id: team, identifier: id.toUpperCase(), name: id, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const mk = (id: string, projectId: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: projectId, number: 1, title: id, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const cur = (t: string) => () => t;

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
});

test('reloads projects and page 0 of projects with loaded issues, replacing them', async () => {
    dispatch({type: 'issuesLoaded', issues: [mk('old', 'a'), mk('gone', 'a')]});
    mocked.listProjects.mockResolvedValue([proj('a'), proj('b')]);
    mocked.listIssues.mockResolvedValue([mk('old', 'a', {title: 'fresh', update_at: 2})]);
    await resync('t', cur('t'));
    expect(mocked.listProjects).toHaveBeenCalledWith('t');
    expect(mocked.listIssues).toHaveBeenCalledTimes(1);
    expect(mocked.listIssues).toHaveBeenCalledWith('a', {page: 0, per_page: 200});
    expect(getState().projects.map((p) => p.id)).toEqual(['a', 'b']);
    expect(getState().issues.map((i) => i.id)).toEqual(['old']);
    expect(getState().issues[0].title).toBe('fresh');
});

test('errors are swallowed and a later ws event still applies', async () => {
    dispatch({type: 'issuesLoaded', issues: [mk('x', 'a')]});
    mocked.listProjects.mockResolvedValue([proj('a')]);
    mocked.listIssues.mockRejectedValue(new Error('boom'));
    await expect(resync('t', cur('t'))).resolves.toBeUndefined();
    mocked.listProjects.mockRejectedValue(new Error('down'));
    await expect(resync('t', cur('t'))).resolves.toBeUndefined();
    wsHandlers['custom_com.stickypigeon.workbench_issue_created']({data: {issue: mk('y', 'a')}});
    expect(getState().issues.map((i) => i.id).sort()).toEqual(['x', 'y']);
});

test('no team, or a team that is not current, is a no-op', async () => {
    await resync('', cur(''));
    await resync('t', cur('other'));
    expect(mocked.listProjects).not.toHaveBeenCalled();
});

test('a team switch during the fetch drops the result', async () => {
    let team = 't';
    mocked.listProjects.mockImplementation(async () => {
        team = 'other';
        return [proj('a')];
    });
    await resync('t', () => team);
    expect(getState().projects).toEqual([]);
});

test('the plugin registers a reconnect handler that resyncs the current team', async () => {
    mocked.listProjects.mockResolvedValue([proj('a')]);
    let handler: (() => void) | undefined;
    const registerReconnectHandler = jest.fn((h: () => void) => {
        handler = h;
    });
    const registry = {registerProduct: jest.fn(), registerWebSocketEventHandler: jest.fn(), registerReconnectHandler};
    const host = {getState: () => ({entities: {teams: {currentTeamId: 't'}}}), subscribe: () => () => {}};
    (window as unknown as {registerPlugin: unknown}).registerPlugin = (_id: string, plugin: {initialize(r: unknown, s: unknown): void}) => plugin.initialize(registry, host);
    jest.isolateModules(() => {
        require('./index');
    });
    expect(registerReconnectHandler).toHaveBeenCalledTimes(1);
    handler?.();
    await new Promise((r) => setTimeout(r));
    expect(mocked.listProjects).toHaveBeenCalledWith('t');
});
