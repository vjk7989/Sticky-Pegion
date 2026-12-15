// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import IssueAside from './issue_aside';

import * as client from '../client';
import {dispatch, getState, resetState} from '../store';
import type {Component, Issue, Label, Milestone, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getProject: jest.fn(),
    patchIssue: jest.fn(),
    getBacklinks: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const mkIssue = (extra: Partial<Issue> = {}): Issue => ({id: 'i1', project_id: 'p', number: 1, title: 'Issue', description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const lbl = (id: string, name: string): Label => ({id, team_id: 't', name, color: '#f00', created_by: 'u', create_at: 1, update_at: 1});
const ms = (id: string, name: string): Milestone => ({id, project_id: 'p', name, start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: 1});
const comp = (id: string, name: string): Component => ({id, project_id: 'p', name, created_by: 'u', create_at: 1, update_at: 1});

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

function load(issue: Issue = mkIssue()) {
    dispatch({type: 'issuesLoaded', issues: [issue]});
    dispatch({type: 'labelsLoaded', teamId: 't', labels: [lbl('l2', 'feature'), lbl('l1', 'bug'), lbl('l3', 'docs')]});
    dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m1', 'v1'), ms('m2', 'v2')], components: [comp('c1', 'api'), comp('c2', 'ui')]});
}

function renderAside() {
    return render(
        <IssueAside
            project={project}
            issueId='i1'
            currentUserId='me'
            currentTeamId='t'
            teams={{}}
            onClose={() => {}}
        />,
    );
}

const stored = () => getState().issues.find((i) => i.id === 'i1') as Issue;
const saved = (patch: Partial<Issue>) => ({...stored(), ...patch, update_at: 5});
const group = () => screen.getByRole('group', {name: 'Labels'});

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    mocked.getProject.mockResolvedValue({project, statuses: []});
    mocked.getBacklinks.mockResolvedValue([]);
});

test('milestone and component selects are labelled, list None plus the project items', () => {
    load();
    renderAside();
    const m = screen.getByLabelText('Milestone');
    expect(within(m).getAllByRole('option').map((o) => o.textContent)).toEqual(['None', 'v1', 'v2']);
    expect(within(screen.getByLabelText('Component')).getAllByRole('option').map((o) => o.textContent)).toEqual(['None', 'api', 'ui']);
});

test('choosing a milestone or component patches only that field', async () => {
    load();
    mocked.patchIssue.mockImplementation(async (_id, p) => saved(p));
    renderAside();
    fireEvent.change(screen.getByLabelText('Milestone'), {target: {value: 'm2'}});
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {milestone_id: 'm2'}));
    fireEvent.change(screen.getByLabelText('Component'), {target: {value: 'c1'}});
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {component_id: 'c1'}));
    await waitFor(() => expect(stored()).toMatchObject({milestone_id: 'm2', component_id: 'c1'}));
});

test('None clears with an empty string', async () => {
    load(mkIssue({milestone_id: 'm1', component_id: 'c1'}));
    mocked.patchIssue.mockImplementation(async (_id, p) => saved({milestone_id: 'm1', component_id: 'c1', ...p}));
    renderAside();
    fireEvent.change(screen.getByLabelText('Milestone'), {target: {value: ''}});
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {milestone_id: ''}));
    fireEvent.change(screen.getByLabelText('Component'), {target: {value: ''}});
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {component_id: ''}));
});

test('an unknown milestone id shows Unavailable and can be cleared', () => {
    load(mkIssue({milestone_id: 'gone'}));
    renderAside();
    const m = screen.getByLabelText('Milestone') as HTMLSelectElement;
    expect(m.selectedOptions[0].textContent).toBe('Unavailable');
});

test('labels: a group named Labels with one named checkbox per team label', () => {
    load(mkIssue({label_ids: ['l1']}));
    renderAside();
    const boxes = within(group()).getAllByRole('checkbox');
    expect(boxes.map((b) => (b as HTMLInputElement).labels?.[0].textContent)).toEqual(['bug', 'docs', 'feature']);
    expect((screen.getByRole('checkbox', {name: 'bug'}) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', {name: 'docs'}) as HTMLInputElement).checked).toBe(false);
});

test('toggling sends the full sorted set', async () => {
    load(mkIssue({label_ids: ['l3']}));
    mocked.patchIssue.mockImplementation(async (_id, p) => saved(p));
    renderAside();
    fireEvent.click(screen.getByRole('checkbox', {name: 'feature'}));
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenLastCalledWith('i1', {label_ids: ['l2', 'l3']}));
    fireEvent.click(screen.getByRole('checkbox', {name: 'bug'}));
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenLastCalledWith('i1', {label_ids: ['l1', 'l2', 'l3']}));
    fireEvent.click(screen.getByRole('checkbox', {name: 'docs'}));
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenLastCalledWith('i1', {label_ids: ['l1', 'l2']}));
    await waitFor(() => expect(stored().label_ids).toEqual(['l1', 'l2']));
});

test('label_ids undefined on the issue works: nothing checked, a toggle sends one id', async () => {
    load(mkIssue());
    mocked.patchIssue.mockImplementation(async (_id, p) => saved(p));
    renderAside();
    expect(within(group()).getAllByRole('checkbox').every((b) => !(b as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', {name: 'bug'}));
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {label_ids: ['l1']}));
});

test('an unknown label id shows an Unavailable chip that can be removed', async () => {
    load(mkIssue({label_ids: ['gone', 'l1']}));
    mocked.patchIssue.mockImplementation(async (_id, p) => saved(p));
    renderAside();
    expect(within(group()).getByText('Unavailable')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: /Remove unavailable label gone/}));
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {label_ids: ['l1']}));
    await waitFor(() => expect(within(group()).queryByText('Unavailable')).toBeNull());
});

test('the change is applied optimistically before the server answers', async () => {
    load();
    const d = deferred<Issue>();
    mocked.patchIssue.mockReturnValue(d.promise);
    renderAside();
    fireEvent.change(screen.getByLabelText('Milestone'), {target: {value: 'm1'}});
    expect(stored().milestone_id).toBe('m1');
    expect((screen.getByLabelText('Milestone') as HTMLSelectElement).value).toBe('m1');
    await act(async () => d.resolve(saved({milestone_id: 'm1'})));
    expect(stored().update_at).toBe(5);
});

test('a failed patch reverts and shows the error inline', async () => {
    load(mkIssue({milestone_id: 'm1', label_ids: ['l1']}));
    mocked.patchIssue.mockRejectedValue(new client.ApiError('denied', 403));
    renderAside();
    fireEvent.change(screen.getByLabelText('Milestone'), {target: {value: 'm2'}});
    expect((await screen.findByRole('alert')).textContent).toBe('denied');
    expect(stored().milestone_id).toBe('m1');
    expect((screen.getByLabelText('Milestone') as HTMLSelectElement).value).toBe('m1');
    fireEvent.click(screen.getByRole('checkbox', {name: 'docs'}));
    await waitFor(() => expect(stored().label_ids).toEqual(['l1']));
    expect((screen.getByRole('checkbox', {name: 'docs'}) as HTMLInputElement).checked).toBe(false);
});

test('a rapid double toggle ends with both labels, even when the answers arrive out of order', async () => {
    load();
    const first = deferred<Issue>();
    const second = deferred<Issue>();
    mocked.patchIssue.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderAside();
    fireEvent.click(screen.getByRole('checkbox', {name: 'bug'}));
    fireEvent.click(screen.getByRole('checkbox', {name: 'docs'}));
    expect(mocked.patchIssue).toHaveBeenNthCalledWith(1, 'i1', {label_ids: ['l1']});
    expect(mocked.patchIssue).toHaveBeenNthCalledWith(2, 'i1', {label_ids: ['l1', 'l3']});
    expect(stored().label_ids).toEqual(['l1', 'l3']);
    await act(async () => second.resolve(mkIssue({label_ids: ['l1', 'l3'], update_at: 6})));
    await act(async () => first.resolve(mkIssue({label_ids: ['l1'], update_at: 5})));
    expect(stored().label_ids).toEqual(['l1', 'l3']);
});

test('if the older of two toggles fails after the newer succeeded, the newer result stays', async () => {
    load();
    const first = deferred<Issue>();
    const second = deferred<Issue>();
    mocked.patchIssue.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderAside();
    fireEvent.click(screen.getByRole('checkbox', {name: 'bug'}));
    fireEvent.click(screen.getByRole('checkbox', {name: 'docs'}));
    await act(async () => second.resolve(mkIssue({label_ids: ['l1', 'l3'], update_at: 6})));
    await act(async () => first.reject(new Error('late failure')));
    expect(stored().label_ids).toEqual(['l1', 'l3']);
    expect(screen.queryByRole('alert')).toBeNull();
});

test('if the newest of two toggles fails, the field returns to its value before both', async () => {
    load(mkIssue({label_ids: ['l2']}));
    const first = deferred<Issue>();
    const second = deferred<Issue>();
    mocked.patchIssue.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderAside();
    fireEvent.click(screen.getByRole('checkbox', {name: 'bug'}));
    fireEvent.click(screen.getByRole('checkbox', {name: 'docs'}));
    await act(async () => first.resolve(mkIssue({label_ids: ['l1', 'l2'], update_at: 5})));
    await act(async () => second.reject(new Error('nope')));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(stored().label_ids).toEqual(['l2']);
});

test('options follow store meta changes', () => {
    load();
    renderAside();
    act(() => {
        dispatch({type: 'milestoneUpserted', milestone: ms('m3', 'v3')});
        dispatch({type: 'componentDeleted', id: 'c2'});
        dispatch({type: 'labelUpserted', label: lbl('l4', 'ops')});
    });
    expect(within(screen.getByLabelText('Milestone')).getAllByRole('option').map((o) => o.textContent)).toEqual(['None', 'v1', 'v2', 'v3']);
    expect(within(screen.getByLabelText('Component')).getAllByRole('option').map((o) => o.textContent)).toEqual(['None', 'api']);
    expect(screen.getByRole('checkbox', {name: 'ops'})).toBeTruthy();
});
