// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import {dispatch, getState, initialState, loadLabels, loadProjectMeta, reducer, resetState, resync, subscribe, wsHandlers} from './store';
import type {TrackerState} from './store';
import type {Component, Issue, Label, Milestone, Project, ProjectDetail} from './types';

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
const proj = (id: string, teamId = 't'): Project => ({id, team_id: teamId, identifier: id.toUpperCase(), name: id, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const issue = (id: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'p', number: 1, title: id, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 5, delete_at: 0, ...extra});
const detail = (id: string, extra: Partial<ProjectDetail> = {}): ProjectDetail => ({project: proj(id), statuses: [], milestones: [ms(`m-${id}`, 1, id)], components: [comp(`c-${id}`, 1, id)], ...extra});
const tick = () => new Promise((r) => setTimeout(r, 0));
const byIssueId = (s: TrackerState) => Object.fromEntries(s.issues.map((i) => [i.id, i]));

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('upsert edges', () => {
    test('an upsert for an unloaded team or project creates the scope', () => {
        let s = reducer(initialState, {type: 'labelUpserted', label: label('a', 1, 'new-team')});
        s = reducer(s, {type: 'milestoneUpserted', milestone: ms('m', 1, 'new-p')});
        s = reducer(s, {type: 'componentUpserted', component: comp('c', 1, 'new-p')});
        expect(Object.keys(s.labels['new-team'])).toEqual(['a']);
        expect(Object.keys(s.milestones['new-p'])).toEqual(['m']);
        expect(Object.keys(s.components['new-p'])).toEqual(['c']);
    });

    test('label_updated that moves a label to another team_id: the old copy is removed from the old team', () => {
        let s = reducer(initialState, {type: 'labelsLoaded', teamId: 't', labels: [label('a', 1, 't')]});
        s = reducer(s, {type: 'labelUpserted', label: label('a', 2, 'u')});
        expect(s.labels.u.a.team_id).toBe('u');
        expect(s.labels.t).toEqual({});
    });

    test('an upsert with update_at missing replaces the stored item', () => {
        let s = reducer(initialState, {type: 'labelUpserted', label: label('a', 5)});
        const noTs: Partial<Label> = {...label('a'), name: 'no-ts'};
        delete noTs.update_at;
        s = reducer(s, {type: 'labelUpserted', label: noTs as Label});
        expect(s.labels.t.a.name).toBe('no-ts');
    });

    test('an upsert with update_at NaN replaces the stored item, and a NaN stored item is replaced by any update', () => {
        let s = reducer(initialState, {type: 'milestoneUpserted', milestone: ms('m', 5)});
        s = reducer(s, {type: 'milestoneUpserted', milestone: {...ms('m', NaN), name: 'nan'}});
        expect(s.milestones.p.m.name).toBe('nan');
        s = reducer(s, {type: 'milestoneUpserted', milestone: {...ms('m', 0), name: 'zero'}});
        expect(s.milestones.p.m.name).toBe('zero');
    });

    test('upsert boundary: update_at one lower is ignored, equal replaces, one higher replaces', () => {
        let s = reducer(initialState, {type: 'componentUpserted', component: comp('c', 10)});
        expect(reducer(s, {type: 'componentUpserted', component: {...comp('c', 9), name: 'lo'}})).toBe(s);
        s = reducer(s, {type: 'componentUpserted', component: {...comp('c', 10), name: 'eq'}});
        expect(s.components.p.c.name).toBe('eq');
        s = reducer(s, {type: 'componentUpserted', component: {...comp('c', 11), name: 'hi'}});
        expect(s.components.p.c.name).toBe('hi');
    });

    test('an upsert does not touch other scopes or issues', () => {
        let s = reducer(initialState, {type: 'projectMetaLoaded', projectId: 'q', milestones: [ms('x', 1, 'q')], components: []});
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('i', {milestone_id: 'x'})]});
        const next = reducer(s, {type: 'milestoneUpserted', milestone: ms('m', 1, 'p')});
        expect(next.milestones.q).toBe(s.milestones.q);
        expect(next.issues).toBe(s.issues);
        expect(next.labels).toBe(s.labels);
    });
});

describe('delete edges', () => {
    test('a delete for an unknown id leaves the state reference unchanged', () => {
        let s = reducer(initialState, {type: 'labelsLoaded', teamId: 't', labels: [label('a')]});
        s = reducer(s, {type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m')], components: [comp('c')]});
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('i', {label_ids: ['a'], milestone_id: 'm', component_id: 'c'})]});
        expect(reducer(s, {type: 'labelDeleted', teamId: 't', id: 'zzz'})).toBe(s);
        expect(reducer(s, {type: 'milestoneDeleted', projectId: 'p', id: 'zzz'})).toBe(s);
        expect(reducer(s, {type: 'componentDeleted', projectId: 'p', id: 'zzz'})).toBe(s);
    });

    test('a delete from an unloaded scope leaves the state reference unchanged', () => {
        const s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('i')]});
        expect(reducer(s, {type: 'labelDeleted', teamId: 'nope', id: 'x'})).toBe(s);
        expect(reducer(s, {type: 'milestoneDeleted', projectId: 'nope', id: 'x'})).toBe(s);
        expect(reducer(s, {type: 'componentDeleted', projectId: 'nope', id: 'x'})).toBe(s);
    });

    test('two milestone deletes in a row: the second does not crash and keeps maps and issues', () => {
        let s = reducer(initialState, {type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m'), ms('n')], components: []});
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('i', {milestone_id: 'm'})]});
        s = reducer(s, {type: 'milestoneDeleted', projectId: 'p', id: 'm'});
        const second = reducer(s, {type: 'milestoneDeleted', projectId: 'p', id: 'm'});
        expect(Object.keys(second.milestones.p)).toEqual(['n']);
        expect(second.milestones).toBe(s.milestones);
        expect(second.issues).toBe(s.issues);
        expect(second.issues[0].milestone_id).toBe('');
    });

    test('deleting a label that appears twice in label_ids removes both', () => {
        let s = reducer(initialState, {type: 'labelsLoaded', teamId: 't', labels: [label('a'), label('b')]});
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('i', {label_ids: ['a', 'b', 'a']})]});
        s = reducer(s, {type: 'labelDeleted', teamId: 't', id: 'a'});
        expect(s.issues[0].label_ids).toEqual(['b']);
        expect(s.issues[0].update_at).toBe(5);
    });

    test('deleting the only label leaves an empty label_ids array', () => {
        let s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('i', {label_ids: ['a']})]});
        s = reducer(s, {type: 'labelDeleted', teamId: 't', id: 'a'});
        expect(s.issues[0].label_ids).toEqual([]);
    });

    test('deleting a milestone leaves issues of another project with the same milestone_id string untouched', () => {
        let s = reducer(initialState, {type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m')], components: [comp('c')]});
        const other = issue('o', {project_id: 'q', milestone_id: 'm', component_id: 'c'});
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('i', {milestone_id: 'm', component_id: 'c'}), other]});
        s = reducer(s, {type: 'milestoneDeleted', projectId: 'p', id: 'm'});
        s = reducer(s, {type: 'componentDeleted', projectId: 'p', id: 'c'});
        const by = byIssueId(s);
        expect(by.o).toBe(other);
        expect(by.i).toMatchObject({milestone_id: '', component_id: ''});
    });

    test('issues without the field are returned as the same objects after a cascade', () => {
        let s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('i1', {milestone_id: 'm'}), issue('i2')]});
        const i2 = byIssueId(s).i2;
        s = reducer(s, {type: 'milestoneDeleted', projectId: 'p', id: 'm'});
        expect(byIssueId(s).i2).toBe(i2);
    });

    test('a milestone delete with a project_id that does not match deletes from the project that stores it', () => {
        let s = reducer(initialState, {type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m')], components: [comp('c')]});
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('i', {milestone_id: 'm', component_id: 'c'})]});
        s = reducer(s, {type: 'milestoneDeleted', projectId: 'q', id: 'm'});
        s = reducer(s, {type: 'componentDeleted', projectId: 'q', id: 'c'});

        // The item is removed from 'p' (where it is stored) and the issues of 'p' are cleared.
        expect(s.milestones.p).toEqual({});
        expect(s.components.p).toEqual({});
        expect(s.issues[0]).toMatchObject({milestone_id: '', component_id: ''});
    });

    test('a label delete with a mismatched team_id deletes the stored label and strips the id from every issue', () => {
        let s = reducer(initialState, {type: 'labelsLoaded', teamId: 't', labels: [label('a')]});
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('i', {label_ids: ['a']})]});
        s = reducer(s, {type: 'labelDeleted', teamId: 'u', id: 'a'});
        expect(s.labels.t).toEqual({});
        expect(s.issues[0].label_ids).toEqual([]);
    });
});

describe('load edges', () => {
    test('labelsLoaded with duplicate ids: the last one wins', () => {
        const s = reducer(initialState, {type: 'labelsLoaded', teamId: 't', labels: [{...label('a'), name: 'first'}, label('b'), {...label('a'), name: 'last'}]});
        expect(Object.keys(s.labels.t).sort()).toEqual(['a', 'b']);
        expect(s.labels.t.a.name).toBe('last');
    });

    test('projectMetaLoaded with duplicate ids: the last one wins', () => {
        const s = reducer(initialState, {type: 'projectMetaLoaded', projectId: 'p', milestones: [{...ms('m'), name: '1'}, {...ms('m'), name: '2'}], components: [{...comp('c'), name: '1'}, {...comp('c'), name: '2'}]});
        expect(s.milestones.p.m.name).toBe('2');
        expect(s.components.p.c.name).toBe('2');
    });

    test('labelsLoaded with an empty list clears the team set', () => {
        let s = reducer(initialState, {type: 'labelsLoaded', teamId: 't', labels: [label('a')]});
        s = reducer(s, {type: 'labelsLoaded', teamId: 't', labels: []});
        expect(s.labels.t).toEqual({});
    });

    test('labelsLoaded replaces even items with a newer update_at (a load is authoritative)', () => {
        let s = reducer(initialState, {type: 'labelUpserted', label: {...label('a', 99), name: 'newer'}});
        s = reducer(s, {type: 'labelsLoaded', teamId: 't', labels: [{...label('a', 1), name: 'loaded'}]});
        expect(s.labels.t.a.name).toBe('loaded');
    });

    test('projectMetaLoaded with undefined arrays (old server) does not crash', () => {
        let s: TrackerState = initialState;
        expect(() => {
            s = reducer(initialState, {type: 'projectMetaLoaded', projectId: 'p', milestones: undefined as unknown as Milestone[], components: undefined as unknown as Component[]});
        }).not.toThrow();
        expect(s.milestones.p).toBeDefined();
        expect(s.components.p).toBeDefined();
    });

    test('loadProjectMeta with null milestones/components defaults to empty', async () => {
        mocked.getProject.mockResolvedValue(detail('p', {milestones: null as unknown as Milestone[], components: null as unknown as Component[]}));
        await loadProjectMeta('p');
        expect(getState().milestones.p).toEqual({});
        expect(getState().components.p).toEqual({});
    });

    test('loadProjectMeta error propagates and leaves state unchanged', async () => {
        const before = getState();
        mocked.getProject.mockRejectedValue(new Error('gone'));
        await expect(loadProjectMeta('p')).rejects.toThrow('gone');
        expect(getState()).toBe(before);
    });

    test('loadLabels with an empty team id still calls the client and stores under that key', async () => {
        mocked.listLabels.mockResolvedValue([]);
        await loadLabels('');
        expect(mocked.listLabels).toHaveBeenCalledWith('');
        expect(getState().labels['']).toEqual({});
    });
});

describe('websocket edges', () => {
    test('there is one handler for each of the 9 metadata events', () => {
        for (const n of ['label', 'milestone', 'component']) {
            for (const v of ['created', 'updated', 'deleted']) {
                expect(typeof wsHandlers[ev(`${n}_${v}`)]).toBe('function');
            }
        }
    });

    test('a JSON-string payload whose label_id is "123" keeps the string id', () => {
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [label('123'), label('b')]});
        dispatch({type: 'issuesLoaded', issues: [issue('i', {label_ids: ['123', 'b']})]});
        wsHandlers[ev('label_deleted')]({data: JSON.parse(JSON.stringify({label_id: '123', team_id: 't'}))});
        expect(Object.keys(getState().labels.t)).toEqual(['b']);
        expect(getState().issues[0].label_ids).toEqual(['b']);
    });

    test('an upsert JSON string with a numeric-looking string id keeps it a string', () => {
        wsHandlers[ev('label_created')]({data: {label: JSON.stringify(label('123'))}});
        expect(getState().labels.t['123'].id).toBe('123');
    });

    test('an upsert whose JSON decodes to a numeric id is ignored', () => {
        const before = getState();
        wsHandlers[ev('label_created')]({data: {label: JSON.stringify({...label('x'), id: 123})}});
        wsHandlers[ev('milestone_created')]({data: {milestone: '123'}});
        expect(getState()).toBe(before);
    });

    test('a JSON-looking id in a delete is not decoded', () => {
        dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('"m"'), ms('m')], components: []});
        wsHandlers[ev('milestone_deleted')]({data: {milestone_id: '"m"', project_id: 'p'}});
        expect(Object.keys(getState().milestones.p)).toEqual(['m']);
    });

    test('a nested object as the id is ignored', () => {
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [label('a')]});
        dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m')], components: [comp('c')]});
        const before = getState();
        wsHandlers[ev('label_deleted')]({data: {label_id: {id: 'a'}, team_id: 't'}});
        wsHandlers[ev('milestone_deleted')]({data: {milestone_id: {id: 'm'}, project_id: 'p'}});
        wsHandlers[ev('label_created')]({data: {label: {...label('x'), id: {id: 'x'}}}});
        wsHandlers[ev('milestone_updated')]({data: {milestone: JSON.stringify({...ms('y'), id: {id: 'y'}})}});
        wsHandlers[ev('component_created')]({data: {component: {...comp('z'), id: ['z']}}});
        expect(getState()).toBe(before);
    });

    test('an empty-string id is ignored for upsert and delete', () => {
        const before = getState();
        wsHandlers[ev('label_created')]({data: {label: label('')}});
        wsHandlers[ev('label_deleted')]({data: {label_id: '', team_id: 't'}});
        wsHandlers[ev('milestone_deleted')]({data: {milestone_id: 'm', project_id: ''}});
        expect(getState()).toBe(before);
    });

    test('a huge payload is handled', () => {
        const big = 'x'.repeat(1_000_000);
        wsHandlers[ev('label_created')]({data: {label: JSON.stringify({...label('a'), name: big}), noise: big}});
        expect(getState().labels.t.a.name).toHaveLength(1_000_000);
        const many = Array.from({length: 5000}, (_, i) => `l${i}`);
        dispatch({type: 'issuesLoaded', issues: [issue('i', {label_ids: many})]});
        wsHandlers[ev('label_deleted')]({data: {label_id: 'l4999', team_id: 't'}});
        expect(getState().issues[0].label_ids).toHaveLength(4999);
    });

    test('a label_deleted payload missing team_id deletes by id, including the issue cascade', () => {
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [label('a')]});
        dispatch({type: 'issuesLoaded', issues: [issue('i', {label_ids: ['a']})]});
        wsHandlers[ev('label_deleted')]({data: {label_id: 'a'}});
        expect(getState().labels.t).toEqual({});
        expect(getState().issues[0].label_ids).toEqual([]);
    });

    test('a delete payload sent as JSON text in data is ignored (data must be an object)', () => {
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [label('a')]});
        const before = getState();
        wsHandlers[ev('label_deleted')]({data: JSON.stringify({label_id: 'a', team_id: 't'})});
        expect(getState()).toBe(before);
    });

    test('an older websocket update does not overwrite and does not notify', () => {
        dispatch({type: 'labelUpserted', label: label('a', 5)});
        const fn = jest.fn();
        const unsub = subscribe(fn);
        wsHandlers[ev('label_updated')]({data: {label: {...label('a', 4), name: 'old'}}});
        unsub();
        expect(fn).not.toHaveBeenCalled();
        expect(getState().labels.t.a.name).toBe('a');
    });

    test('handlers tolerate a missing message', () => {
        for (const n of ['label', 'milestone', 'component']) {
            for (const v of ['created', 'updated', 'deleted']) {
                expect(() => wsHandlers[ev(`${n}_${v}`)](undefined as unknown as {data?: unknown})).not.toThrow();
            }
        }
    });
});

describe('resync edges', () => {
    const cur = () => 't';

    test('a team switch mid-resync drops the label results but other teams are not affected', async () => {
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [label('keep')]});
        let team = 't';
        let release: (l: Label[]) => void = () => {};
        mocked.listProjects.mockResolvedValue([]);
        mocked.listLabels.mockReturnValue(new Promise<Label[]>((r) => {
            release = r;
        }));
        const p = resync('t', () => team);
        await tick();
        expect(mocked.listLabels).toHaveBeenCalledWith('t');
        team = 'u';
        release([label('late')]);
        await p;
        expect(Object.keys(getState().labels.t)).toEqual(['keep']);
    });

    test('two overlapping resyncs: only the newest labels and meta are applied', async () => {
        dispatch({type: 'issuesLoaded', issues: [issue('i', {project_id: 'a'})]});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockResolvedValue([issue('i', {project_id: 'a'})]);
        const labelReleases: Array<(l: Label[]) => void> = [];
        mocked.listLabels.mockImplementation(() => new Promise<Label[]>((r) => {
            labelReleases.push(r);
        }));
        const projReleases: Array<(d: ProjectDetail) => void> = [];
        mocked.getProject.mockImplementation(() => new Promise<ProjectDetail>((r) => {
            projReleases.push(r);
        }));

        const first = resync('t', cur);
        await tick();
        const second = resync('t', cur);
        await tick();
        expect(labelReleases).toHaveLength(2);
        expect(projReleases).toHaveLength(2);

        // Newest answers first, then the stale one arrives late.
        labelReleases[1]([label('new')]);
        projReleases[1](detail('a', {milestones: [ms('new', 1, 'a')]}));
        await second;
        labelReleases[0]([label('old')]);
        projReleases[0](detail('a', {milestones: [ms('old', 1, 'a')]}));
        await first;

        expect(Object.keys(getState().labels.t)).toEqual(['new']);
        expect(Object.keys(getState().milestones.a)).toEqual(['new']);
    });

    test('a getProject rejection for one project does not block the others, and warns once', async () => {
        dispatch({type: 'issuesLoaded', issues: [issue('ia', {project_id: 'a'}), issue('ib', {project_id: 'b'}), issue('ic', {project_id: 'c'})]});
        mocked.listProjects.mockResolvedValue([proj('a'), proj('b'), proj('c')]);
        mocked.listIssues.mockResolvedValue([]);
        mocked.listLabels.mockResolvedValue([label('l')]);
        mocked.getProject.mockImplementation(async (id: string) => {
            if (id === 'b') {
                throw new Error('nope');
            }
            return detail(id);
        });
        await resync('t', cur);
        expect(Object.keys(getState().milestones.a)).toEqual(['m-a']);
        expect(Object.keys(getState().milestones.c)).toEqual(['m-c']);
        expect(getState().milestones.b).toBeUndefined();
        expect(Object.keys(getState().labels.t)).toEqual(['l']);
        const warn = console.warn as jest.Mock;
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toBe('workbench: resync of project meta failed');
    });

    test('a labels fetch failure is one console.warn and leaves loaded labels alone', async () => {
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [label('keep')]});
        mocked.listProjects.mockResolvedValue([]);
        mocked.listLabels.mockRejectedValue(new Error('x'));
        await resync('t', cur);
        expect(Object.keys(getState().labels.t)).toEqual(['keep']);
        const warn = console.warn as jest.Mock;
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toBe('workbench: resync of labels failed');
    });

    test('a project deleted between loads has its meta dropped', async () => {
        dispatch({type: 'projectsLoaded', projects: [proj('a'), proj('gone')]});
        dispatch({type: 'issuesLoaded', issues: [issue('ig', {project_id: 'gone'})]});
        dispatch({type: 'projectMetaLoaded', projectId: 'gone', milestones: [ms('m', 1, 'gone')], components: [comp('c', 1, 'gone')]});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockResolvedValue([]);
        mocked.listLabels.mockResolvedValue([]);
        mocked.getProject.mockImplementation(async (id: string) => detail(id));
        await resync('t', cur);
        expect(getState().projects.map((p) => p.id)).toEqual(['a']);
        expect(getState().issues).toEqual([]);
        expect(mocked.getProject).not.toHaveBeenCalledWith('gone');

        expect(getState().milestones.gone).toBeUndefined();
        expect(getState().components.gone).toBeUndefined();
    });

    test('resync does not call getProject for projects of another team', async () => {
        dispatch({type: 'projectsLoaded', projects: [proj('x', 'u')]});
        dispatch({type: 'issuesLoaded', issues: [issue('ix', {project_id: 'x'}), issue('ia', {project_id: 'a'})]});
        dispatch({type: 'projectMetaLoaded', projectId: 'x', milestones: [ms('mx', 1, 'x')], components: []});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockResolvedValue([issue('ia', {project_id: 'a'})]);
        mocked.listLabels.mockResolvedValue([]);
        mocked.getProject.mockImplementation(async (id: string) => detail(id));
        await resync('t', cur);
        expect(mocked.getProject.mock.calls.map((c) => c[0])).toEqual(['a']);
        expect(mocked.listLabels.mock.calls).toEqual([['t']]);
        expect(Object.keys(getState().milestones.x)).toEqual(['mx']);
    });

    test('the number of getProject calls equals the number of loaded projects (no duplicates)', async () => {
        // a: issues and meta; b: several issues only; c: components only; d: neither.
        dispatch({type: 'issuesLoaded', issues: [issue('a1', {project_id: 'a'}), issue('b1', {project_id: 'b'}), issue('b2', {project_id: 'b', number: 2})]});
        dispatch({type: 'projectMetaLoaded', projectId: 'a', milestones: [ms('m', 1, 'a')], components: [comp('k', 1, 'a')]});
        dispatch({type: 'componentUpserted', component: comp('cc', 1, 'c')});
        mocked.listProjects.mockResolvedValue([proj('a'), proj('b'), proj('c'), proj('d')]);
        mocked.listIssues.mockResolvedValue([]);
        mocked.listLabels.mockResolvedValue([]);
        mocked.getProject.mockImplementation(async (id: string) => detail(id));
        await resync('t', cur);
        expect(mocked.getProject.mock.calls.map((c) => c[0]).sort()).toEqual(['a', 'b', 'c']);
        expect(mocked.listLabels).toHaveBeenCalledTimes(1);
    });

    test('resync for a team that is not current does not fetch labels or meta', async () => {
        await resync('t', () => 'u');
        await resync('', () => '');
        expect(mocked.listLabels).not.toHaveBeenCalled();
        expect(mocked.getProject).not.toHaveBeenCalled();
    });

    test('a listProjects failure skips labels and meta and warns once', async () => {
        dispatch({type: 'issuesLoaded', issues: [issue('i', {project_id: 'a'})]});
        mocked.listProjects.mockRejectedValue(new Error('down'));
        await resync('t', cur);
        expect(mocked.listLabels).not.toHaveBeenCalled();
        expect(mocked.getProject).not.toHaveBeenCalled();
        expect(console.warn).toHaveBeenCalledTimes(1);
    });
});

describe('subscribers', () => {
    test('notified once per effective action', () => {
        const fn = jest.fn();
        const unsub = subscribe(fn);
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [label('a')]});
        dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m')], components: [comp('c')]});
        dispatch({type: 'labelUpserted', label: label('b')});
        dispatch({type: 'milestoneUpserted', milestone: ms('n')});
        dispatch({type: 'componentUpserted', component: comp('d')});
        dispatch({type: 'labelDeleted', teamId: 't', id: 'a'});
        dispatch({type: 'milestoneDeleted', projectId: 'p', id: 'm'});
        dispatch({type: 'componentDeleted', projectId: 'p', id: 'c'});
        unsub();
        expect(fn).toHaveBeenCalledTimes(8);
    });

    test('not notified for older upserts', () => {
        dispatch({type: 'labelUpserted', label: label('a', 5)});
        dispatch({type: 'milestoneUpserted', milestone: ms('m', 5)});
        dispatch({type: 'componentUpserted', component: comp('c', 5)});
        const fn = jest.fn();
        const unsub = subscribe(fn);
        dispatch({type: 'labelUpserted', label: label('a', 4)});
        dispatch({type: 'milestoneUpserted', milestone: ms('m', 4)});
        dispatch({type: 'componentUpserted', component: comp('c', 4)});
        unsub();
        expect(fn).not.toHaveBeenCalled();
    });

    test('not notified for deletes of unknown ids', () => {
        dispatch({type: 'issuesLoaded', issues: [issue('i')]});
        const fn = jest.fn();
        const unsub = subscribe(fn);
        dispatch({type: 'labelDeleted', teamId: 't', id: 'x'});
        dispatch({type: 'milestoneDeleted', projectId: 'p', id: 'x'});
        dispatch({type: 'componentDeleted', projectId: 'p', id: 'x'});
        unsub();
        expect(fn).not.toHaveBeenCalled();
    });

    test('a websocket delete notifies once even when it also cascades to issues', () => {
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [label('a')]});
        dispatch({type: 'issuesLoaded', issues: [issue('i1', {label_ids: ['a']}), issue('i2', {label_ids: ['a']})]});
        const fn = jest.fn();
        const unsub = subscribe(fn);
        wsHandlers[ev('label_deleted')]({data: {label_id: 'a', team_id: 't'}});
        unsub();
        expect(fn).toHaveBeenCalledTimes(1);
    });
});

describe('interplay with issue actions', () => {
    test('issueUpserted with label_ids referencing an unknown label keeps the id', () => {
        let s = reducer(initialState, {type: 'labelsLoaded', teamId: 't', labels: [label('a')]});
        s = reducer(s, {type: 'issueUpserted', issue: issue('i', {label_ids: ['a', 'ghost'], milestone_id: 'ghost-m', component_id: 'ghost-c'})});
        expect(s.issues[0]).toMatchObject({label_ids: ['a', 'ghost'], milestone_id: 'ghost-m', component_id: 'ghost-c'});
    });

    test('a later labelsLoaded or projectMetaLoaded does not alter issues', () => {
        let s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('i', {label_ids: ['a', 'b'], milestone_id: 'm', component_id: 'c'})]});
        const issues = s.issues;
        s = reducer(s, {type: 'labelsLoaded', teamId: 't', labels: [label('b')]});
        s = reducer(s, {type: 'projectMetaLoaded', projectId: 'p', milestones: [], components: []});
        expect(s.issues).toBe(issues);
        expect(s.issues[0]).toMatchObject({label_ids: ['a', 'b'], milestone_id: 'm', component_id: 'c'});
    });

    test('a later issue update with fewer labels replaces label_ids and labels state is unchanged', () => {
        let s = reducer(initialState, {type: 'labelsLoaded', teamId: 't', labels: [label('a'), label('b')]});
        s = reducer(s, {type: 'issueUpserted', issue: issue('i', {label_ids: ['a', 'b']})});
        const labels = s.labels;
        s = reducer(s, {type: 'issueUpserted', issue: issue('i', {label_ids: ['b'], update_at: 6})});
        expect(s.issues[0].label_ids).toEqual(['b']);
        expect(s.labels).toBe(labels);
    });

    test('a deleted issue tombstone is unaffected by a label cascade', () => {
        let s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('i', {label_ids: ['a']})]});
        s = reducer(s, {type: 'issueDeleted', issueId: 'i', at: 1});
        s = reducer(s, {type: 'labelDeleted', teamId: 't', id: 'a'});
        expect(s.deletedIssueIds).toEqual(['i']);
        expect(s.issues).toEqual([]);
    });
});
