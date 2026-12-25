// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge tests for the bulk edit bar (H20.24), the pickers it shares, and the notice it causes in the inbox.

import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import AssigneePicker from './assignee_picker';
import BulkBar from './bulk_bar';
import InboxMain from './inbox_main';
import {LabelPicker, MetaSelect} from './meta_pickers';

import * as client from '../client';
import {resetInbox} from '../inbox_store';
import {dispatch, getState, resetState} from '../store';
import type {InboxItem, Issue, Label, Milestone, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    bulkPatchIssues: jest.fn(),
    listInbox: jest.fn(),
}));
let mockUsers: Array<{id: string; username: string; first_name: string; last_name: string; nickname: string}> = [];
jest.mock('./issue_comments', () => ({useTeamPeople: () => ({users: mockUsers})}));
const mocked = client as jest.Mocked<typeof client>;

const SCRIPT = '<script>alert(1)</script>';
const person = (id: string, username: string) => ({id, username, first_name: '', last_name: '', nickname: ''});
const status = (id: string, name: string): Status => ({id, project_id: 'p', name, category: 'unstarted', color: '#fff', sort_order: 0});
const label = (id: string, name: string): Label => ({id, team_id: 't', name, color: '#f00', created_by: 'u', create_at: 1, update_at: 1});
const issue = (id: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'p', number: 1, title: id, description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const milestone = {id: 'm1', project_id: 'p', name: 'v1'} as Milestone;
const ids = (n: number) => Array.from({length: n}, (_, i) => `i${i}`);

const onSelect = jest.fn();
const bar = (issueIds = ['i1'], shownIds = issueIds, projectId = 'p') => (
    <BulkBar
        projectId={projectId}
        teamId='t'
        statuses={[status('s1', 'Todo'), status('s2', 'Done')]}
        issueIds={issueIds}
        shownIds={shownIds}
        onSelect={onSelect}
    />
);

const select = (name: string) => screen.getByRole('combobox', {name}) as HTMLSelectElement;
const pick = (name: string, value: string) => fireEvent.change(select(name), {target: {value}});
const options = (name: string) => within(select(name)).getAllByRole('option').map((o) => o.textContent);
const box = (group: string, name: string) => within(screen.getByRole('group', {name: group})).getByRole('checkbox', {name}) as HTMLInputElement;
const tick = (group: string, name: string) => fireEvent.click(box(group, name));
const applyButton = () => screen.getByRole('button', {name: 'Apply'}) as HTMLButtonElement;
const apply = () => act(async () => {
    fireEvent.click(applyButton());
});
const date = (value: string) => fireEvent.change(screen.getByLabelText('New due date'), {target: {value}});
const sent = () => mocked.bulkPatchIssues.mock.calls.map((c) => c[1]);

function answers() {
    const calls: Array<{resolve: (v: {issues: Issue[]}) => void; reject: (e: Error) => void}> = [];
    mocked.bulkPatchIssues.mockImplementation(() => new Promise((resolve, reject) => {
        calls.push({resolve, reject});
    }));
    return calls;
}

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    mockUsers = [person('u1', 'ann'), person('u2', 'bob')];
    mocked.bulkPatchIssues.mockResolvedValue({issues: []});
    dispatch({type: 'labelsLoaded', teamId: 't', labels: [label('l1', 'bug'), label('l2', 'ui')]});
    dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [milestone], components: [{...milestone, id: 'c1', name: 'api'} as never]});
});

test.each<[string, () => void, object]>([
    ['status', () => pick('Status', 's2'), {status_id: 's2'}],
    ['priority None', () => pick('Priority', '0'), {priority: 0}],
    ['priority Urgent', () => pick('Priority', '1'), {priority: 1}],
    ['Unassigned', () => pick('Assignee', ''), {assignee_id: ''}],
    ['a person', () => pick('Assignee', 'u2'), {assignee_id: 'u2'}],
    ['no milestone', () => pick('Milestone', ''), {milestone_id: ''}],
    ['a milestone', () => pick('Milestone', 'm1'), {milestone_id: 'm1'}],
    ['no component', () => pick('Component', ''), {component_id: ''}],
    ['a component', () => pick('Component', 'c1'), {component_id: 'c1'}],
    ['no due date', () => pick('Due date', ''), {due_date: ''}],
    ['labels to add', () => {
        tick('Add labels', 'ui');
        tick('Add labels', 'bug');
    }, {add_label_ids: ['l1', 'l2']}],
    ['a label to remove', () => tick('Remove labels', 'ui'), {remove_label_ids: ['l2']}],
])('sends only %s', async (_, touch, body) => {
    render(bar(['i2', 'i1']));
    expect(applyButton().disabled).toBe(true);
    touch();
    await apply();
    expect(mocked.bulkPatchIssues.mock.calls).toEqual([['p', {issue_ids: ['i2', 'i1'], ...body}]]);
    expect(applyButton().disabled).toBe(true);
});

test('everything back to "No change" sends nothing', () => {
    render(bar());
    ['Status', 'Priority', 'Assignee', 'Milestone', 'Component', 'Due date'].forEach((name) => {
        expect(select(name).value).toBe('*');
        expect(options(name)[0]).toBe('No change');
        fireEvent.change(select(name), {target: {selectedIndex: 1}});
        expect(applyButton().disabled).toBe(false);
        pick(name, '*');
        expect(applyButton().disabled).toBe(true);
    });
    tick('Add labels', 'bug');
    tick('Add labels', 'bug');
    expect(applyButton().disabled).toBe(true);
    fireEvent.click(applyButton());
    expect(mocked.bulkPatchIssues).not.toHaveBeenCalled();
});

test('"No change" is only in the bulk bar; there it is not mistaken for a person or milestone that is gone', () => {
    render(bar());
    expect(options('Milestone')).toEqual(['No change', 'None', 'v1']);
    expect(options('Assignee')).toEqual(['No change', 'Unassigned', 'ann', 'bob']);
    pick('Milestone', 'm1');
    pick('Assignee', 'u1');
    act(() => dispatch({type: 'milestoneDeleted', id: 'm1'}));
    expect(options('Milestone')).toEqual(['No change', 'None', 'Unavailable']);
    cleanup();
    render(
        <>
            <MetaSelect
                name='Milestone'
                value=''
                items={[milestone]}
                onChange={() => {}}
            />
            <AssigneePicker
                teamId='t'
                value=''
                onChange={() => {}}
            />
            <LabelPicker
                selected={[]}
                labels={[]}
                onChange={() => {}}
            />
        </>,
    );
    expect(options('Milestone')).toEqual(['None', 'v1']);
    expect(options('Assignee')).toEqual(['Unassigned', 'ann', 'bob']);
    expect(screen.getByRole('group', {name: 'Labels'})).toBeTruthy();
});

test('due date: an empty date cannot be sent, and a date does not survive a change of mind', async () => {
    render(bar());
    expect(screen.queryByLabelText('New due date')).toBeNull();
    pick('Status', 's2');
    pick('Due date', 'set');
    expect(applyButton().disabled).toBe(true);
    date('2030-01-02');
    expect(applyButton().disabled).toBe(false);
    pick('Due date', '');
    pick('Due date', 'set');
    expect(screen.getByLabelText('New due date')).toHaveProperty('value', '');
    date('2031-05-06');
    date('');
    expect(applyButton().disabled).toBe(true);
    date('2032-02-29');
    await apply();
    expect(sent()).toEqual([{issue_ids: ['i1'], status_id: 's2', due_date: '2032-02-29'}]);
    expect(screen.queryByLabelText('New due date')).toBeNull();
});

test('a label is only in the list it was ticked in last; other labels stay', async () => {
    render(bar());
    tick('Add labels', 'bug');
    tick('Add labels', 'ui');
    tick('Remove labels', 'bug');
    expect([box('Add labels', 'bug').checked, box('Add labels', 'ui').checked]).toEqual([false, true]);
    await apply();
    tick('Remove labels', 'bug');
    tick('Remove labels', 'ui');
    tick('Add labels', 'ui');
    expect([box('Remove labels', 'bug').checked, box('Remove labels', 'ui').checked]).toEqual([true, false]);
    await apply();
    expect(sent()).toEqual([
        {issue_ids: ['i1'], add_label_ids: ['l2'], remove_label_ids: ['l1']},
        {issue_ids: ['i1'], add_label_ids: ['l2'], remove_label_ids: ['l1']},
    ]);
});

test('a chosen label deleted by someone else can be taken off', () => {
    render(bar());
    tick('Add labels', 'bug');
    act(() => dispatch({type: 'labelDeleted', id: 'l1'}));
    fireEvent.click(screen.getByRole('button', {name: 'Remove unavailable label l1'}));
    expect(applyButton().disabled).toBe(true);
});

test.each([
    [0, false],
    [1, true],
    [100, true],
    [101, false],
])('%i selected: Apply works %s', async (n, works) => {
    render(bar(ids(n)));
    pick('Status', 's2');
    expect(screen.getByText(`${n} selected`)).toBeTruthy();
    expect(applyButton().disabled).toBe(!works);
    expect(Boolean(screen.queryByText('At most 100 issues can be changed at once.'))).toBe(n === 101);
    await apply();
    expect(sent()).toEqual(works ? [{issue_ids: ids(n), status_id: 's2'}] : []);
});

test('Select all shown: all of 100, the first 100 of 101 with a note', () => {
    const all = () => fireEvent.click(screen.getByRole('button', {name: 'Select all shown'}));
    const {rerender} = render(bar([], ids(100)));
    expect(screen.queryByText(/At most 100/)).toBeNull();
    all();
    expect(onSelect).toHaveBeenLastCalledWith(ids(100));
    rerender(bar([], ids(101)));
    expect(screen.getByText(/At most 100/)).toBeTruthy();
    all();
    expect(onSelect).toHaveBeenLastCalledWith(ids(100));
});

test.each([
    [new client.ApiError('an issue would have more than 20 labels', 400), 'an issue would have more than 20 labels'],
    [new client.ApiError('issue not found', 404), 'Some of these issues no longer exist. Nothing was changed.'],
    [new client.ApiError('the issues changed, try again', 409), 'the issues changed, try again'],
    [new Error(''), 'Could not change the issues.'],
    [new Error(SCRIPT), SCRIPT],
])('%s: reason as text, every field kept, the retry sends the same', async (err, text) => {
    render(bar());
    pick('Priority', '3');
    pick('Milestone', '');
    pick('Due date', 'set');
    date('2030-01-02');
    tick('Remove labels', 'ui');
    mocked.bulkPatchIssues.mockRejectedValueOnce(err);
    await apply();
    expect(screen.getByRole('alert').textContent).toBe(text);
    expect(document.querySelector('script')).toBeNull();
    const calls = answers();
    fireEvent.click(applyButton());
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => calls[0].resolve({issues: []}));
    const body = {issue_ids: ['i1'], priority: 3, milestone_id: '', due_date: '2030-01-02', remove_label_ids: ['l2']};
    expect(sent()).toEqual([body, body]);
});

test('one request at a time; ids and fields are those of the click', async () => {
    const calls = answers();
    const {rerender} = render(bar(['i1', 'i2']));
    pick('Status', 's2');
    fireEvent.click(applyButton());
    rerender(bar(['i2', 'i3']));
    pick('Priority', '1');
    expect(applyButton().disabled).toBe(true);
    fireEvent.click(applyButton());
    expect(sent()).toEqual([{issue_ids: ['i1', 'i2'], status_id: 's2'}]);
    await act(async () => calls[0].resolve({issues: []}));
    fireEvent.click(applyButton());
    expect(sent()[1]).toEqual({issue_ids: ['i2', 'i3'], priority: 1});
});

test.each(['answer', 'refusal'])('fields changed while a request runs keep the new value after the %s', async (how) => {
    const calls = answers();
    render(bar());
    pick('Status', 's1');
    pick('Component', 'c1');
    pick('Due date', 'set');
    date('2030-01-02');
    tick('Add labels', 'bug');
    fireEvent.click(applyButton());
    pick('Status', 's2');
    pick('Assignee', '');
    date('2031-01-02');
    tick('Add labels', 'ui');
    await act(async () => (how === 'answer' ? calls[0].resolve({issues: []}) : calls[0].reject(new Error('no'))));
    fireEvent.click(applyButton());
    expect(sent()[1]).toEqual({issue_ids: ['i1'], status_id: 's2', assignee_id: '', due_date: '2031-01-02', add_label_ids: ['l1', 'l2'], ...(how === 'refusal' && {component_id: 'c1'})});
});

test('a late answer after the bar is gone still updates the issues, but not a deleted one', async () => {
    dispatch({type: 'issuesLoaded', issues: [issue('i1'), issue('i2')]});
    const calls = answers();
    const {unmount} = render(bar(['i1', 'i2']));
    pick('Priority', '4');
    fireEvent.click(applyButton());
    unmount();
    dispatch({type: 'issueDeleted', issueId: 'i2'});
    await act(async () => calls[0].resolve({issues: [issue('i1', {priority: 4, update_at: 2}), issue('i2', {priority: 4, update_at: 2})]}));
    expect(getState().issues.map((i) => [i.id, i.priority])).toEqual([['i1', 4]]);
});

test('a late refusal is not shown in another project, whose fields start fresh', async () => {
    const calls = answers();
    const {rerender} = render(bar());
    pick('Milestone', 'm1');
    fireEvent.click(applyButton());
    rerender(bar(['i9'], ['i9'], 'q'));
    expect(select('Milestone').value).toBe('*');
    expect(options('Milestone')).toEqual(['No change', 'None']);
    await act(async () => calls[0].reject(new Error('late')));
    expect(screen.queryByRole('alert')).toBeNull();
});

test('markup, mentions and long names are text in every list', () => {
    const long = `@channel ${'W'.repeat(120)}`;
    mockUsers = [person('u1', SCRIPT)];
    dispatch({type: 'labelsLoaded', teamId: 't', labels: [label('l1', SCRIPT), label('l2', long)]});
    dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [{...milestone, name: long}], components: []});
    render(bar());
    expect(options('Assignee')).toContain(SCRIPT);
    expect(options('Milestone')).toContain(long);
    expect(box('Add labels', SCRIPT)).toBeTruthy();
    expect(box('Remove labels', long)).toBeTruthy();
    expect(document.querySelector('script')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
});

test('people that cannot be loaded do not stop the rest', async () => {
    mockUsers = [];
    render(bar());
    expect(screen.queryByRole('combobox', {name: 'Assignee'})).toBeNull();
    pick('Status', 's2');
    await apply();
    expect(sent()).toEqual([{issue_ids: ['i1'], status_id: 's2'}]);
});

describe('the notice of a bulk edit in the inbox', () => {
    const item = (extra: Partial<InboxItem>): InboxItem => ({id: 'n1', user_id: 'me', kind: 'issue', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: 'a', activity_kind: 'updated', issue_key: 'PA-1', issue_title: 'Alpha', changes: {status_id: true}, actor_id: 'u1', snippet: 'and 49 more issues', create_at: Date.now(), read_at: 0, ...extra});

    test.each<[string, Partial<InboxItem>, string]>([
        ['after the changes', {}, 'Someone: PA-1 Alpha (status changed) and 49 more issues'],
        ['without known changes', {changes: {bogus: true}}, 'Someone: PA-1 Alpha and 49 more issues'],
        ['one more', {snippet: 'and 1 more issue'}, 'Someone: PA-1 Alpha (status changed) and 1 more issue'],
        ['a single update adds nothing', {snippet: ''}, 'Someone: PA-1 Alpha (status changed)'],
        ['only spaces add nothing', {snippet: '  '}, 'Someone: PA-1 Alpha (status changed)'],
        ['markup is text', {snippet: SCRIPT}, `Someone: PA-1 Alpha (status changed) ${SCRIPT}`],
        ['a comment is not said twice', {activity_kind: 'comment', snippet: 'hello'}, 'Someone: PA-1 Alpha (commented: hello)'],
        ['a new issue shows no snippet', {activity_kind: 'created', changes: {}, snippet: 'x'}, 'Someone: PA-1 Alpha (created)'],
        ['a document update shows it once', {kind: 'doc', doc_title: 'Guide', changes: {}, snippet: 'words'}, 'Someone: Guide — words'],
    ])('%s', async (_, extra, text) => {
        resetInbox();
        mocked.listInbox.mockResolvedValue({items: [item(extra)], unread_count: 1});
        render(<InboxMain/>);
        const row = within(await screen.findByRole('list', {name: 'Inbox items'})).getByRole('listitem');
        expect(within(row).getByText(text)).toBeTruthy();
        expect(document.querySelector('script')).toBeNull();
    });
});
