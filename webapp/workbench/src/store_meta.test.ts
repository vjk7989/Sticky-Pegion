// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import {dispatch, getState, initialState, loadLabels, loadProjectMeta, reducer, resetState, resync, wsHandlers} from './store';
import type {Component, Issue, Label, Milestone, Project} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    listProjects: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    getProject: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const ev = (n: string) => `custom_com.stickypigeon.workbench_${n}`;
const label = (id: string, updateAt = 1, teamId = 't'): Label => ({id, team_id: teamId, name: id, color: '#fff', created_by: 'u', create_at: 1, update_at: updateAt});
const ms = (id: string, updateAt = 1, projectId = 'p'): Milestone => ({id, project_id: projectId, name: id, start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: updateAt});
const comp = (id: string, updateAt = 1, projectId = 'p'): Component => ({id, project_id: projectId, name: id, created_by: 'u', create_at: 1, update_at: updateAt});
const proj = (id: string): Project => ({id, team_id: 't', identifier: id.toUpperCase(), name: id, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const issue = (id: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'p', number: 1, title: id, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 5, delete_at: 0, ...extra});

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('reducer', () => {
    test('labelsLoaded replaces only that team set', () => {
        let s = reducer(initialState, {type: 'labelsLoaded', teamId: 't', labels: [label('a'), label('b')]});
        s = reducer(s, {type: 'labelsLoaded', teamId: 'u', labels: [label('z', 1, 'u')]});
        s = reducer(s, {type: 'labelsLoaded', teamId: 't', labels: [label('c')]});
        expect(Object.keys(s.labels.t)).toEqual(['c']);
        expect(Object.keys(s.labels.u)).toEqual(['z']);
    });

    test('projectMetaLoaded replaces both sets of that project', () => {
        let s = reducer(initialState, {type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m1')], components: [comp('c1')]});
        s = reducer(s, {type: 'projectMetaLoaded', projectId: 'q', milestones: [ms('m9', 1, 'q')], components: []});
        s = reducer(s, {type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m2')], components: []});
        expect(Object.keys(s.milestones.p)).toEqual(['m2']);
        expect(s.components.p).toEqual({});
        expect(Object.keys(s.milestones.q)).toEqual(['m9']);
    });

    test('upserts insert, replace on equal or newer update_at, ignore older', () => {
        let s = reducer(initialState, {type: 'labelUpserted', label: label('a', 5)});
        const same = reducer(s, {type: 'labelUpserted', label: {...label('a', 3), name: 'old'}});
        expect(same).toBe(s);
        s = reducer(s, {type: 'labelUpserted', label: {...label('a', 5), name: 'eq'}});
        expect(s.labels.t.a.name).toBe('eq');
        s = reducer(s, {type: 'labelUpserted', label: {...label('a', 6), name: 'new'}});
        expect(s.labels.t.a.name).toBe('new');

        s = reducer(s, {type: 'milestoneUpserted', milestone: ms('m', 5)});
        expect(reducer(s, {type: 'milestoneUpserted', milestone: {...ms('m', 4), name: 'old'}})).toBe(s);
        s = reducer(s, {type: 'milestoneUpserted', milestone: {...ms('m', 7), name: 'n'}});
        expect(s.milestones.p.m.name).toBe('n');

        s = reducer(s, {type: 'componentUpserted', component: comp('c', 5)});
        expect(reducer(s, {type: 'componentUpserted', component: {...comp('c', 4), name: 'old'}})).toBe(s);
        s = reducer(s, {type: 'componentUpserted', component: {...comp('c', 7), name: 'n'}});
        expect(s.components.p.c.name).toBe('n');
    });

    test('deleting a label removes it and drops the id from issues without touching update_at', () => {
        let s = reducer(initialState, {type: 'labelsLoaded', teamId: 't', labels: [label('a'), label('b')]});
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('i1', {label_ids: ['a', 'b']}), issue('i2', {label_ids: ['b']}), issue('i3')]});
        s = reducer(s, {type: 'labelDeleted', teamId: 't', id: 'a'});
        expect(Object.keys(s.labels.t)).toEqual(['b']);
        const byId = Object.fromEntries(s.issues.map((i) => [i.id, i]));
        expect(byId.i1.label_ids).toEqual(['b']);
        expect(byId.i2.label_ids).toEqual(['b']);
        expect(byId.i3.label_ids).toBeUndefined();
        expect(byId.i1.update_at).toBe(5);
    });

    test('deleting a milestone or component clears it on issues of that project only', () => {
        let s = reducer(initialState, {type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m')], components: [comp('c')]});
        const issues = [
            issue('i1', {milestone_id: 'm', component_id: 'c'}),
            issue('i2', {milestone_id: 'other', component_id: 'c'}),
            issue('i3', {project_id: 'q', milestone_id: 'm'}),
        ];
        s = reducer(s, {type: 'issuesLoaded', issues});
        s = reducer(s, {type: 'milestoneDeleted', projectId: 'p', id: 'm'});
        s = reducer(s, {type: 'componentDeleted', projectId: 'p', id: 'c'});
        const byId = Object.fromEntries(s.issues.map((i) => [i.id, i]));
        expect(byId.i1).toMatchObject({milestone_id: '', component_id: '', update_at: 5});
        expect(byId.i2).toMatchObject({milestone_id: 'other', component_id: ''});
        expect(byId.i3.milestone_id).toBe('m');
        expect(s.milestones.p).toEqual({});
        expect(s.components.p).toEqual({});
    });

    test('deleting an unknown id or from an unloaded scope does not crash or change issues', () => {
        const s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('i1')]});
        const next = reducer(s, {type: 'labelDeleted', teamId: 'nope', id: 'x'});
        expect(next.issues).toBe(s.issues);
        expect(() => reducer(s, {type: 'milestoneDeleted', projectId: 'nope', id: 'x'})).not.toThrow();
        expect(() => reducer(s, {type: 'componentDeleted', projectId: 'nope', id: 'x'})).not.toThrow();
    });
});

describe('loaders', () => {
    test('loadLabels dispatches the fetched labels', async () => {
        mocked.listLabels.mockResolvedValue([label('a')]);
        await loadLabels('t');
        expect(mocked.listLabels).toHaveBeenCalledWith('t');
        expect(Object.keys(getState().labels.t)).toEqual(['a']);
    });

    test('loadProjectMeta takes milestones and components, defaulting to empty', async () => {
        mocked.getProject.mockResolvedValue({project: proj('p'), statuses: [], milestones: [ms('m')], components: [comp('c')]});
        await loadProjectMeta('p');
        expect(Object.keys(getState().milestones.p)).toEqual(['m']);
        expect(Object.keys(getState().components.p)).toEqual(['c']);
        mocked.getProject.mockResolvedValue({project: proj('p'), statuses: []});
        await loadProjectMeta('p');
        expect(getState().milestones.p).toEqual({});
        expect(getState().components.p).toEqual({});
    });

    test('loader errors propagate and leave state unchanged', async () => {
        mocked.listLabels.mockRejectedValue(new Error('boom'));
        await expect(loadLabels('t')).rejects.toThrow('boom');
        expect(getState().labels).toEqual({});
    });
});

describe('websocket', () => {
    test('string and object payloads upsert', () => {
        wsHandlers[ev('label_created')]({data: {label: label('a')}});
        wsHandlers[ev('label_updated')]({data: {label: JSON.stringify({...label('a', 2), name: 'x'})}});
        wsHandlers[ev('milestone_created')]({data: {milestone: JSON.stringify(ms('m'))}});
        wsHandlers[ev('milestone_updated')]({data: {milestone: {...ms('m', 2), name: 'y'}}});
        wsHandlers[ev('component_created')]({data: {component: comp('c')}});
        wsHandlers[ev('component_updated')]({data: {component: JSON.stringify({...comp('c', 2), name: 'z'})}});
        expect(getState().labels.t.a.name).toBe('x');
        expect(getState().milestones.p.m.name).toBe('y');
        expect(getState().components.p.c.name).toBe('z');
    });

    test('deleted events remove and cascade', () => {
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [label('a')]});
        dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m')], components: [comp('c')]});
        dispatch({type: 'issuesLoaded', issues: [issue('i', {label_ids: ['a'], milestone_id: 'm', component_id: 'c'})]});
        wsHandlers[ev('label_deleted')]({data: {label_id: 'a', team_id: 't'}});
        wsHandlers[ev('milestone_deleted')]({data: {milestone_id: 'm', project_id: 'p'}});
        wsHandlers[ev('component_deleted')]({data: {component_id: 'c', project_id: 'p'}});
        expect(getState().labels.t).toEqual({});
        expect(getState().milestones.p).toEqual({});
        expect(getState().components.p).toEqual({});
        expect(getState().issues[0]).toMatchObject({label_ids: [], milestone_id: '', component_id: ''});
    });

    test('ids that look like JSON are not decoded', () => {
        dispatch({type: 'labelsLoaded', teamId: '123', labels: [label('456', 1, '123')]});
        wsHandlers[ev('label_deleted')]({data: {label_id: '456', team_id: '123'}});
        expect(getState().labels['123']).toEqual({});
    });

    test('malformed payloads are ignored', () => {
        const before = getState();
        for (const n of ['label', 'milestone', 'component']) {
            for (const v of ['created', 'updated', 'deleted']) {
                const h = wsHandlers[ev(`${n}_${v}`)];
                h({});
                h({data: 'nope'});
                h({data: {}});
                h({data: {[n]: null}});
                h({data: {[n]: '{not json'}});
                h({data: {[n]: {}}});
                h({data: {[`${n}_id`]: 'x'}});
                h({data: {[`${n}_id`]: 5, project_id: 'p', team_id: 't'}});
                h({data: {project_id: 'p', team_id: 't'}});
            }
        }
        expect(getState()).toBe(before);
    });
});

describe('resync', () => {
    const cur = () => 't';

    test('reloads labels and the meta of loaded projects', async () => {
        dispatch({type: 'issuesLoaded', issues: [issue('i', {project_id: 'a'})]});
        dispatch({type: 'projectMetaLoaded', projectId: 'b', milestones: [ms('old', 1, 'b')], components: []});
        mocked.listProjects.mockResolvedValue([proj('a'), proj('b'), proj('c')]);
        mocked.listIssues.mockResolvedValue([]);
        mocked.listLabels.mockResolvedValue([label('l')]);
        mocked.getProject.mockImplementation(async (id: string) => ({project: proj(id), statuses: [], milestones: [ms(`m-${id}`, 1, id)], components: [comp(`c-${id}`, 1, id)]}));
        await resync('t', cur);
        expect(Object.keys(getState().labels.t)).toEqual(['l']);
        expect(Object.keys(getState().milestones.a)).toEqual(['m-a']);
        expect(Object.keys(getState().milestones.b)).toEqual(['m-b']);
        expect(getState().milestones.c).toBeUndefined();
        expect(mocked.getProject).not.toHaveBeenCalledWith('c');
    });

    test('results are dropped when the team changed or a newer resync started', async () => {
        dispatch({type: 'issuesLoaded', issues: [issue('i', {project_id: 'a'})]});
        let team = 't';
        let release: (l: Label[]) => void = () => {};
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockResolvedValue([]);
        mocked.listLabels.mockReturnValue(new Promise<Label[]>((r) => {
            release = r;
        }));
        let releaseProject: () => void = () => {};
        mocked.getProject.mockReturnValue(new Promise((r) => {
            releaseProject = () => r({project: proj('a'), statuses: [], milestones: [ms('m')], components: []});
        }));
        const p = resync('t', () => team);
        await new Promise((r) => setTimeout(r, 0));
        team = 'other';
        release([label('late')]);
        releaseProject();
        await p;
        expect(getState().labels.t).toBeUndefined();
        expect(getState().milestones.a).toBeUndefined();
    });

    test('a failing labels or meta fetch does not break the rest', async () => {
        dispatch({type: 'issuesLoaded', issues: [issue('i', {project_id: 'a'})]});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockResolvedValue([issue('i', {project_id: 'a', title: 'fresh', update_at: 9})]);
        mocked.listLabels.mockRejectedValue(new Error('x'));
        mocked.getProject.mockRejectedValue(new Error('y'));
        await resync('t', cur);
        expect(getState().issues[0].title).toBe('fresh');
        expect(getState().labels.t).toBeUndefined();
    });
});

describe('delete by id', () => {
    test('milestone and component deletes without a project_id find the owning project', () => {
        dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m')], components: [comp('c')]});
        dispatch({type: 'issuesLoaded', issues: [issue('i', {milestone_id: 'm', component_id: 'c'})]});
        wsHandlers[ev('milestone_deleted')]({data: {milestone_id: 'm'}});
        wsHandlers[ev('component_deleted')]({data: {component_id: 'c'}});
        expect(getState().milestones.p).toEqual({});
        expect(getState().components.p).toEqual({});
        expect(getState().issues[0]).toMatchObject({milestone_id: '', component_id: ''});
    });
});
