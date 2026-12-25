// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import BulkBar from './bulk_bar';

import * as client from '../client';
import {dispatch, getState, resetState} from '../store';
import type {Issue, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    bulkPatchIssues: jest.fn(),
}));
jest.mock('./issue_comments', () => ({useTeamPeople: () => ({users: [{id: 'u1', username: 'ann'}]})}));
const mocked = client as jest.Mocked<typeof client>;

const statuses: Status[] = [{id: 's1', project_id: 'p', name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 0}];
const issue: Issue = {id: 'i1', project_id: 'p', number: 1, title: 'A', description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const onSelect = jest.fn();

const bar = (issueIds = ['i1'], shownIds = ['i1'], projectId = 'p') => (
    <BulkBar
        projectId={projectId}
        teamId='t'
        statuses={statuses}
        issueIds={issueIds}
        shownIds={shownIds}
        onSelect={onSelect}
    />
);

const pick = (name: string, value: string) => fireEvent.change(screen.getByRole('combobox', {name}), {target: {value}});
const valueOf = (name: string) => (screen.getByRole('combobox', {name}) as HTMLSelectElement).value;
const applyButton = () => screen.getByRole('button', {name: 'Apply'}) as HTMLButtonElement;
const box = (group: string, name: string) => within(screen.getByRole('group', {name: group})).getByRole('checkbox', {name}) as HTMLInputElement;

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    dispatch({type: 'labelsLoaded', teamId: 't', labels: [{id: 'l1', team_id: 't', name: 'bug', color: '#f00', created_by: 'u', create_at: 1, update_at: 1}]});
});

test('sends only the touched fields, applies the answer and resets', async () => {
    mocked.bulkPatchIssues.mockResolvedValue({issues: [{...issue, priority: 2}]});
    render(bar());
    expect(applyButton().disabled).toBe(true);
    expect(valueOf('Milestone')).toBe('*');
    pick('Priority', '2');
    pick('Assignee', '');
    pick('Milestone', '');
    pick('Due date', '');
    fireEvent.click(applyButton());
    fireEvent.click(applyButton());
    await waitFor(() => expect(getState().issues).toEqual([{...issue, priority: 2}]));
    expect(mocked.bulkPatchIssues.mock.calls).toEqual([['p', {issue_ids: ['i1'], priority: 2, assignee_id: '', milestone_id: '', due_date: ''}]]);
    expect(valueOf('Priority')).toBe('*');
    expect(valueOf('Due date')).toBe('*');
});

test('a label is in add or remove, and a date must be filled in', async () => {
    mocked.bulkPatchIssues.mockResolvedValue({issues: []});
    render(bar());
    fireEvent.click(box('Add labels', 'bug'));
    fireEvent.click(box('Remove labels', 'bug'));
    expect(box('Add labels', 'bug').checked).toBe(false);
    pick('Due date', 'set');
    expect(applyButton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('New due date'), {target: {value: '2030-01-02'}});
    await act(async () => {
        fireEvent.click(applyButton());
    });
    expect(mocked.bulkPatchIssues).toHaveBeenCalledWith('p', {issue_ids: ['i1'], due_date: '2030-01-02', remove_label_ids: ['l1']});
});

test('selection buttons and the 100 limit', () => {
    const many = Array.from({length: 101}, (_, i) => `i${i}`);
    const {rerender} = render(bar([], many));
    expect(screen.getByText('0 selected')).toBeTruthy();
    expect(screen.getByText('At most 100 issues can be changed at once.')).toBeTruthy();
    pick('Status', 's1');
    expect(applyButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', {name: 'Select all shown'}));
    expect(onSelect).toHaveBeenLastCalledWith(many.slice(0, 100));
    fireEvent.click(screen.getByRole('button', {name: 'Clear'}));
    expect(onSelect).toHaveBeenLastCalledWith([]);
    rerender(bar(many, many));
    expect(applyButton().disabled).toBe(true);
});

test('a failure keeps the fields and shows the reason', async () => {
    mocked.bulkPatchIssues.mockRejectedValueOnce(new client.ApiError('not found', 404)).mockRejectedValueOnce(new client.ApiError('too many labels', 400));
    render(bar());
    pick('Status', 's1');
    fireEvent.click(applyButton());
    expect((await screen.findByRole('alert')).textContent).toBe('Some of these issues no longer exist. Nothing was changed.');
    expect(valueOf('Status')).toBe('s1');
    fireEvent.click(applyButton());
    expect(await screen.findByText('too many labels')).toBeTruthy();
    expect(getState().issues).toEqual([]);
    expect(onSelect).not.toHaveBeenCalled();
});

test('a change made during the request stays, and a late answer after a project change is ignored', async () => {
    let answer: (v: {issues: Issue[]}) => void = () => {};
    mocked.bulkPatchIssues.mockImplementation(() => new Promise((resolve) => {
        answer = resolve;
    }));
    const {rerender} = render(bar());
    pick('Status', 's1');
    fireEvent.click(applyButton());
    pick('Priority', '1');
    await act(async () => answer({issues: []}));
    expect(valueOf('Status')).toBe('*');
    expect(valueOf('Priority')).toBe('1');

    fireEvent.click(applyButton());
    rerender(bar(['i9'], ['i9'], 'q'));
    pick('Status', 's1');
    await act(async () => answer({issues: []}));
    expect(valueOf('Status')).toBe('s1');
    expect(applyButton().disabled).toBe(false);
});
