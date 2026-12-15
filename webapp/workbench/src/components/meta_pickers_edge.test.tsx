// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import IssueAside from './issue_aside';
import {LabelPicker, MetaSelect} from './meta_pickers';

import * as client from '../client';
import {pluginId} from '../manifest';
import {dispatch, getState, resetState, wsHandlers} from '../store';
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
const lbl = (id: string, name: string, color = '#f00'): Label => ({id, team_id: 't', name, color, created_by: 'u', create_at: 1, update_at: 1});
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

function load(issues: Issue[] = [mkIssue()], labels: Label[] = [lbl('l2', 'feature'), lbl('l1', 'bug'), lbl('l3', 'docs')]) {
    dispatch({type: 'issuesLoaded', issues});
    dispatch({type: 'labelsLoaded', teamId: 't', labels});
    dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m1', 'v1'), ms('m2', 'v2')], components: [comp('c1', 'api'), comp('c2', 'ui')]});
}

const aside = (issueId = 'i1') => (
    <IssueAside
        key={issueId}
        project={project}
        issueId={issueId}
        currentUserId='me'
        currentTeamId='t'
        teams={{}}
        onClose={() => {}}
    />
);

const stored = (id = 'i1') => getState().issues.find((i) => i.id === id) as Issue;
const group = () => screen.getByRole('group', {name: 'Labels'});
const milestone = () => screen.getByLabelText('Milestone') as HTMLSelectElement;
const component = () => screen.getByLabelText('Component') as HTMLSelectElement;
const box = (name: string) => screen.getByRole('checkbox', {name}) as HTMLInputElement;
const sentLabels = () => mocked.patchIssue.mock.calls.filter((c) => 'label_ids' in c[1]).map((c) => c[1].label_ids);
const wsIssueUpdated = (issue: Issue) => act(() => {
    wsHandlers[`custom_${pluginId}_issue_updated`]({data: {issue}});
});

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    mocked.getProject.mockResolvedValue({project, statuses: []});
    mocked.getBacklinks.mockResolvedValue([]);
});

describe('concurrent edits', () => {
    test('milestone and labels changed concurrently both apply; neither guard cancels the other', async () => {
        load();
        render(aside());
        const m = deferred<Issue>();
        const l = deferred<Issue>();
        mocked.patchIssue.mockReturnValueOnce(m.promise).mockReturnValueOnce(l.promise);
        fireEvent.change(milestone(), {target: {value: 'm1'}});
        fireEvent.click(box('bug'));
        expect(mocked.patchIssue).toHaveBeenNthCalledWith(1, 'i1', {milestone_id: 'm1'});

        // The label patch is built from store state, so the optimistic milestone is already visible in it.
        expect(mocked.patchIssue).toHaveBeenNthCalledWith(2, 'i1', {label_ids: ['l1']});
        expect(stored().milestone_id).toBe('m1');
        expect(stored().label_ids).toEqual(['l1']);

        await act(async () => m.resolve({...stored(), milestone_id: 'm1', label_ids: [], update_at: 5}));
        await act(async () => l.resolve({...stored(), milestone_id: 'm1', label_ids: ['l1'], update_at: 6}));
        expect(stored().milestone_id).toBe('m1');
        expect(stored().label_ids).toEqual(['l1']);
        expect(milestone().value).toBe('m1');
        expect(box('bug').checked).toBe(true);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a failed milestone patch does not roll back a concurrent label change', async () => {
        load();
        render(aside());
        const m = deferred<Issue>();
        const l = deferred<Issue>();
        mocked.patchIssue.mockReturnValueOnce(m.promise).mockReturnValueOnce(l.promise);
        fireEvent.change(milestone(), {target: {value: 'm1'}});
        fireEvent.click(box('bug'));
        await act(async () => l.resolve({...stored(), milestone_id: '', label_ids: ['l1'], update_at: 5}));
        await act(async () => m.reject(new Error('no milestone')));
        expect(stored().milestone_id ?? '').toBe('');
        expect(stored().label_ids).toEqual(['l1']);
        expect(screen.getByRole('alert').textContent).toBe('no milestone');
    });

    // Finding: a ws issue_updated from another user with a newer update_at replaces the optimistic value while the
    // patch is in flight (the ws copy predates our patch on the server); the picker shows the old value until the
    // response arrives, and then the server copy (newer still) wins.
    test('ws issue_updated with newer update_at during a picker patch: ws copy shows, then the server response wins', async () => {
        load();
        render(aside());
        const d = deferred<Issue>();
        mocked.patchIssue.mockReturnValueOnce(d.promise);
        fireEvent.change(milestone(), {target: {value: 'm2'}});
        expect(milestone().value).toBe('m2');

        wsIssueUpdated(mkIssue({title: 'Renamed by other', milestone_id: '', update_at: 10}));
        expect(stored().title).toBe('Renamed by other');
        expect(milestone().value).toBe('');

        await act(async () => d.resolve(mkIssue({title: 'Renamed by other', milestone_id: 'm2', update_at: 11})));
        expect(milestone().value).toBe('m2');
        expect(stored().title).toBe('Renamed by other');
    });

    test('a server copy older than a ws update that came in meanwhile is not applied (no stale overwrite)', async () => {
        load();
        render(aside());
        const d = deferred<Issue>();
        mocked.patchIssue.mockReturnValueOnce(d.promise);
        fireEvent.change(milestone(), {target: {value: 'm2'}});

        // The ws copy already includes our change plus another user's title edit.
        wsIssueUpdated(mkIssue({title: 'Newer title', milestone_id: 'm2', update_at: 10}));
        await act(async () => d.resolve(mkIssue({title: 'Issue', milestone_id: 'm2', update_at: 5})));
        expect(stored().title).toBe('Newer title');
        expect(stored().update_at).toBe(10);
        expect(milestone().value).toBe('m2');
    });

    // Finding: the rollback is built from the latest store copy with the same update_at, so it is always accepted
    // and overwrites a value another user set via ws on the same field while our request was in flight.
    test('a failure after a ws update of the same field leaves the other user\'s value and still shows the error', async () => {
        load([mkIssue({milestone_id: 'm1'})]);
        render(aside());
        const d = deferred<Issue>();
        mocked.patchIssue.mockReturnValueOnce(d.promise);
        fireEvent.change(milestone(), {target: {value: 'm2'}});
        wsIssueUpdated(mkIssue({milestone_id: 'm3', title: 'Other', update_at: 10}));
        await act(async () => d.reject(new Error('denied')));
        expect(stored().title).toBe('Other');
        expect(stored().milestone_id).toBe('m3');
        expect(screen.getByRole('alert').textContent).toBe('denied');
    });

    test('a failure rolls back when the field still holds our value, comparing label sets order-insensitively', async () => {
        load([mkIssue({milestone_id: 'm1', label_ids: ['l1']})]);
        render(aside());
        const d = deferred<Issue>();
        mocked.patchIssue.mockReturnValueOnce(d.promise);
        fireEvent.click(screen.getByRole('checkbox', {name: 'docs'}));
        wsIssueUpdated(mkIssue({milestone_id: 'm1', label_ids: ['l3', 'l1'], title: 'Other', update_at: 10}));
        await act(async () => d.reject(new Error('denied')));
        expect(stored().label_ids).toEqual(['l1']);
        expect(screen.getByRole('alert').textContent).toBe('denied');
    });
});

describe('label sets', () => {
    test('three quick toggles send the right sets and the final state equals the last response', async () => {
        load();
        render(aside());
        const ds = [deferred<Issue>(), deferred<Issue>(), deferred<Issue>()];
        ds.forEach((d) => mocked.patchIssue.mockReturnValueOnce(d.promise));
        fireEvent.click(box('docs'));
        fireEvent.click(box('docs'));
        fireEvent.click(box('docs'));
        expect(sentLabels()).toEqual([['l3'], [], ['l3']]);

        await act(async () => ds[2].resolve({...stored(), label_ids: ['l3'], update_at: 7}));
        await act(async () => ds[0].resolve({...stored(), label_ids: ['l3'], update_at: 5}));
        await act(async () => ds[1].resolve({...stored(), label_ids: [], update_at: 6}));
        expect(stored().label_ids).toEqual(['l3']);
        expect(stored().update_at).toBe(7);
        expect(box('docs').checked).toBe(true);
    });

    test('every change sends the full sorted set, regardless of label display order', () => {
        load([mkIssue({label_ids: ['l3']})]);
        render(aside());
        mocked.patchIssue.mockReturnValue(new Promise(() => {}));
        fireEvent.click(box('bug'));
        expect(sentLabels()).toEqual([['l1', 'l3']]);
    });

    test('toggling a known label keeps an unknown id in the sent set', () => {
        load([mkIssue({label_ids: ['gone', 'l1']})]);
        render(aside());
        mocked.patchIssue.mockReturnValue(new Promise(() => {}));
        fireEvent.click(box('feature'));
        expect(sentLabels()).toEqual([['gone', 'l1', 'l2']]);
    });

    test('removing the unknown chip sends the set without it', () => {
        load([mkIssue({label_ids: ['gone', 'l1', 'zz']})]);
        render(aside());
        mocked.patchIssue.mockReturnValue(new Promise(() => {}));
        expect(within(group()).getAllByText('Unavailable')).toHaveLength(2);
        fireEvent.click(screen.getByRole('button', {name: 'Remove unavailable label gone'}));
        expect(sentLabels()).toEqual([['l1', 'zz']]);
        expect(within(group()).getAllByText('Unavailable')).toHaveLength(1);
    });

    // Finding: a team with no labels renders an empty, still-labelled group with no empty-state text.
    test('a team with 0 labels renders a labelled group with an empty-state text', () => {
        load([mkIssue()], []);
        render(aside());
        const g = group();
        expect(g.getAttribute('aria-label')).toBe('Labels');
        expect(within(g).queryAllByRole('checkbox')).toHaveLength(0);
        expect(g.textContent).toBe('No labels yet. Add them from Manage labels, milestones and components in the project menu.');
    });

    test('label names with HTML render as text; an invalid colour does not break rendering', () => {
        load([mkIssue()], [lbl('x', '<b>bold</b><img src=x onerror=alert(1)>', 'not-a-colour;}')]);
        const {container} = render(aside());
        expect(box('<b>bold</b><img src=x onerror=alert(1)>')).toBeTruthy();
        expect(container.querySelector('b')).toBeNull();
        expect(container.querySelector('img')).toBeNull();
    });
});

describe('deletes while open', () => {
    test('a milestone deleted via ws disappears from the options and the cascade clears the value to None', () => {
        load([mkIssue({milestone_id: 'm1'})]);
        render(aside());
        milestone().focus();
        act(() => {
            wsHandlers[`custom_${pluginId}_milestone_deleted`]({data: {milestone_id: 'm1', project_id: 'p'}});
        });
        const options = within(milestone()).getAllByRole('option').map((o) => o.textContent);
        expect(options).toEqual(['None', 'v2']);
        expect(milestone().value).toBe('');
        expect(stored().milestone_id).toBe('');
        expect(mocked.patchIssue).not.toHaveBeenCalled();
    });

    test('a component deleted via ws clears the value to None', () => {
        load([mkIssue({component_id: 'c2'})]);
        render(aside());
        act(() => {
            wsHandlers[`custom_${pluginId}_component_deleted`]({data: {component_id: 'c2', project_id: 'p'}});
        });
        expect(within(component()).getAllByRole('option').map((o) => o.textContent)).toEqual(['None', 'api']);
        expect(component().value).toBe('');
    });

    test('a label deleted via ws removes its checkbox and the id from the issue', () => {
        load([mkIssue({label_ids: ['l1', 'l2']})]);
        render(aside());
        act(() => {
            wsHandlers[`custom_${pluginId}_label_deleted`]({data: {label_id: 'l1', team_id: 't'}});
        });
        expect(screen.queryByRole('checkbox', {name: 'bug'})).toBeNull();
        expect(within(group()).queryByText('Unavailable')).toBeNull();
        expect(stored().label_ids).toEqual(['l2']);
    });

    test('a late failure after the aside re-keys to another issue shows no error there and leaves its pickers alone', async () => {
        load([mkIssue({milestone_id: 'm1'}), mkIssue({id: 'i2', number: 2, milestone_id: 'm2'})]);
        const {rerender} = render(aside('i1'));
        const d = deferred<Issue>();
        mocked.patchIssue.mockReturnValueOnce(d.promise);
        fireEvent.change(milestone(), {target: {value: 'm2'}});
        rerender(aside('i2'));
        await act(async () => d.reject(new Error('late')));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(milestone().value).toBe('m2');
        expect(stored('i2').milestone_id).toBe('m2');
    });

    test('a late success after the aside re-keys updates only the old issue', async () => {
        load([mkIssue(), mkIssue({id: 'i2', number: 2, milestone_id: 'm2'})]);
        const {rerender} = render(aside('i1'));
        const d = deferred<Issue>();
        mocked.patchIssue.mockReturnValueOnce(d.promise);
        fireEvent.change(milestone(), {target: {value: 'm1'}});
        rerender(aside('i2'));
        await act(async () => d.resolve(mkIssue({milestone_id: 'm1', update_at: 5})));
        expect(milestone().value).toBe('m2');
        expect(stored('i2').milestone_id).toBe('m2');
        expect(stored('i1').milestone_id).toBe('m1');
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('errors and lifecycle', () => {
    test('an error is cleared by the next change, and success applies the server copy', async () => {
        load();
        render(aside());
        mocked.patchIssue.mockRejectedValueOnce(new Error('first failed'));
        await act(async () => {
            fireEvent.change(component(), {target: {value: 'c1'}});
        });
        expect(screen.getByRole('alert').textContent).toBe('first failed');
        expect(component().value).toBe('');

        const d = deferred<Issue>();
        mocked.patchIssue.mockReturnValueOnce(d.promise);
        fireEvent.change(component(), {target: {value: 'c2'}});
        expect(screen.queryByRole('alert')).toBeNull();
        await act(async () => d.resolve({...stored(), component_id: 'c2', title: 'From server', update_at: 9}));
        expect(stored().title).toBe('From server');
        expect(component().value).toBe('c2');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a non-Error rejection shows the generic message', async () => {
        load();
        render(aside());
        mocked.patchIssue.mockRejectedValueOnce('boom');
        await act(async () => {
            fireEvent.change(component(), {target: {value: 'c1'}});
        });
        expect(screen.getByRole('alert').textContent).toBe('Could not save the change.');
    });

    test('unmounting mid-request logs no React warning', async () => {
        const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            load();
            const {unmount} = render(aside());
            const ok = deferred<Issue>();
            const bad = deferred<Issue>();
            mocked.patchIssue.mockReturnValueOnce(ok.promise).mockReturnValueOnce(bad.promise);
            fireEvent.change(milestone(), {target: {value: 'm1'}});
            fireEvent.click(box('bug'));
            unmount();
            await act(async () => ok.resolve(mkIssue({milestone_id: 'm1', update_at: 5})));
            await act(async () => bad.reject(new Error('after unmount')));
            expect(spy).not.toHaveBeenCalled();
        } finally {
            spy.mockRestore();
        }
    });
});

describe('accessibility', () => {
    test('selects are labelled, checkboxes and the remove button have names', () => {
        load([mkIssue({label_ids: ['gone']})]);
        render(aside());
        expect(screen.getByRole('combobox', {name: 'Milestone'})).toBeTruthy();
        expect(screen.getByRole('combobox', {name: 'Component'})).toBeTruthy();
        expect(within(group()).getAllByRole('checkbox').map((c) => c.closest('label')?.textContent)).toEqual(['bug', 'docs', 'feature']);
        ['bug', 'docs', 'feature'].forEach((n) => expect(box(n)).toBeTruthy());
        expect(screen.getByRole('button', {name: 'Remove unavailable label gone'})).toBeTruthy();
    });

    // jsdom does not implement Space activation; a native, focusable checkbox gets it from the browser. Activation is
    // dispatched as the click a browser fires on Space.
    test('keyboard: a checkbox is a native focusable input and its activation toggles', () => {
        load();
        render(aside());
        mocked.patchIssue.mockReturnValue(new Promise(() => {}));
        const b = box('docs');
        expect(b.tagName).toBe('INPUT');
        expect(b.type).toBe('checkbox');
        b.focus();
        expect(document.activeElement).toBe(b);
        fireEvent.keyDown(b, {key: ' ', code: 'Space'});
        fireEvent.keyUp(b, {key: ' ', code: 'Space'});
        fireEvent.click(b);
        expect(sentLabels()).toEqual([['l3']]);
        expect(box('docs').checked).toBe(true);
    });
});

describe('old-server issue (no meta fields)', () => {
    test('undefined label_ids, milestone_id and component_id render as empty and can be set', async () => {
        load([mkIssue()]);
        expect(stored().label_ids).toBeUndefined();
        render(aside());
        expect(milestone().value).toBe('');
        expect(component().value).toBe('');
        expect(within(group()).getAllByRole('checkbox').every((c) => !(c as HTMLInputElement).checked)).toBe(true);
        expect(within(group()).queryByText('Unavailable')).toBeNull();

        mocked.patchIssue.mockResolvedValueOnce(mkIssue({label_ids: ['l2'], update_at: 5}));
        await act(async () => {
            fireEvent.click(box('feature'));
        });
        expect(sentLabels()).toEqual([['l2']]);
        expect(box('feature').checked).toBe(true);
    });

    test('a failure on an old-server issue rolls back to undefined without crashing', async () => {
        load([mkIssue()]);
        render(aside());
        mocked.patchIssue.mockRejectedValueOnce(new Error('old server'));
        await act(async () => {
            fireEvent.click(box('bug'));
        });
        expect(stored().label_ids).toBeUndefined();
        expect(box('bug').checked).toBe(false);
        expect(screen.getByRole('alert').textContent).toBe('old server');
    });
});

describe('MetaSelect and LabelPicker in isolation', () => {
    test('an empty current value never shows Unavailable; an unknown one does, exactly once', () => {
        const onChange = jest.fn();
        const {rerender} = render(
            <MetaSelect
                name='Milestone'
                value=''
                items={[]}
                onChange={onChange}
            />,
        );
        expect(within(milestone()).getAllByRole('option').map((o) => o.textContent)).toEqual(['None']);
        rerender(
            <MetaSelect
                name='Milestone'
                value='x'
                items={[ms('m1', 'v1')]}
                onChange={onChange}
            />,
        );
        expect(within(milestone()).getAllByRole('option').map((o) => o.textContent)).toEqual(['None', 'Unavailable', 'v1']);
        fireEvent.change(milestone(), {target: {value: ''}});
        expect(onChange).toHaveBeenCalledWith('');
    });

    test('LabelPicker does not mutate the selected prop', () => {
        const selected = ['l2'];
        const onChange = jest.fn();
        render(
            <LabelPicker
                selected={selected}
                labels={[lbl('l1', 'bug'), lbl('l2', 'feature')]}
                onChange={onChange}
            />,
        );
        fireEvent.click(box('bug'));
        expect(onChange).toHaveBeenCalledWith(['l1', 'l2']);
        expect(selected).toEqual(['l2']);
    });
});
