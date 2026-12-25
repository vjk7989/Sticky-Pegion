// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import IssueComments from './issue_comments';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {issueWsHandlers} from '../issue_events';
import type {IssueComment} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listIssueComments: jest.fn(),
    addIssueComment: jest.fn(),
    editIssueComment: jest.fn(),
    deleteIssueComment: jest.fn(),
    listTeamUsers: jest.fn(),
    getPeople: jest.fn(),
    listDepartments: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const changed = (issueId: string) => act(async () => issueWsHandlers['custom_com.stickypigeon.workbench_issue_detail_changed']({data: {issue_id: issueId}}));

const comment = (over: Partial<IssueComment> = {}): IssueComment => ({id: 'c1', issue_id: 'i1', user_id: 'me', message: 'first', create_at: 1, update_at: 1, ...over});
const theirs = comment({id: 'c2', user_id: 'bob', message: '<script>alert(1)</script>', update_at: 2});

beforeEach(() => {
    jest.clearAllMocks();
    mocked.listIssueComments.mockResolvedValue([comment(), theirs]);
    mocked.listTeamUsers.mockResolvedValue([{id: 'bob', username: 'bob', first_name: 'Bob', last_name: 'Ray', nickname: '', position: ''}]);
    mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
    mocked.listDepartments.mockResolvedValue([]);
});

const open = async (teamId = 't1') => {
    const view = render(
        <IssueComments
            issueId='i1'
            teamId={teamId}
            currentUserId='me'
        />,
    );
    await screen.findByText('first');
    return view;
};

const newComment = () => screen.getByRole('textbox', {name: 'New comment'}) as HTMLTextAreaElement;

test('shows text as text, the colleague by name, and Edit only on your own', async () => {
    const view = await open();
    expect(screen.getByText('<script>alert(1)</script>')).toBeTruthy();
    expect(view.container.querySelector('script')).toBeNull();
    expect(await screen.findByText(/^Bob Ray · .*\(edited\)$/)).toBeTruthy();
    expect(screen.getAllByRole('button', {name: 'Edit'})).toHaveLength(1);
    expect(screen.getAllByRole('button', {name: 'Delete'})).toHaveLength(1);
});

test('times are in the profile\'s zone; an unknown author is a former member', async () => {
    const state = {entities: {users: {currentUserId: 'me', profiles: {me: {timezone: {useAutomaticTimezone: false, manualTimezone: 'Asia/Tokyo'}}}}}};
    setHostStore({getState: () => state, subscribe: () => () => {}} as unknown as Parameters<typeof setHostStore>[0]);
    mocked.listIssueComments.mockResolvedValue([comment({user_id: 'gone'})]);
    await open('t9');
    const at = new Intl.DateTimeFormat(undefined, {timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short'}).format(1);
    expect(await screen.findByText(`Former member · ${at}`)).toBeTruthy();
});

test('a team admin can delete any comment', async () => {
    mocked.getPeople.mockResolvedValue({profiles: [], can_admin: true});
    mocked.deleteIssueComment.mockResolvedValue(undefined);
    window.confirm = jest.fn(() => true);
    await open('t2');
    await waitFor(() => expect(screen.getAllByRole('button', {name: 'Delete'})).toHaveLength(2));
    await act(async () => fireEvent.click(screen.getAllByRole('button', {name: 'Delete'})[1]));
    expect(mocked.deleteIssueComment).toHaveBeenCalledWith('c2');
    expect(mocked.listIssueComments).toHaveBeenCalledTimes(2);
});

test('a failed send keeps the draft; a good one clears it', async () => {
    mocked.addIssueComment.mockRejectedValueOnce(new Error('too long')).mockResolvedValue(comment());
    await open();
    fireEvent.change(newComment(), {target: {value: ' hello '}});
    await act(async () => fireEvent.click(screen.getByRole('button', {name: 'Send'})));
    expect(screen.getByRole('alert').textContent).toBe('too long');
    expect(newComment().value).toBe(' hello ');

    await act(async () => fireEvent.keyDown(newComment(), {key: 'Enter', ctrlKey: true}));
    expect(mocked.addIssueComment).toHaveBeenLastCalledWith('i1', 'hello');
    expect(newComment().value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
});

test('edit saves the new text', async () => {
    mocked.editIssueComment.mockResolvedValue(comment({message: 'second'}));
    await open();
    fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
    fireEvent.change(screen.getByRole('textbox', {name: 'Edit comment'}), {target: {value: 'second'}});
    await act(async () => fireEvent.click(screen.getByRole('button', {name: 'Save'})));
    expect(mocked.editIssueComment).toHaveBeenCalledWith('c1', 'second');
    expect(screen.queryByRole('textbox', {name: 'Edit comment'})).toBeNull();
});

test('refetches on an event for this issue only', async () => {
    await open();
    await changed('other');
    expect(mocked.listIssueComments).toHaveBeenCalledTimes(1);
    mocked.listIssueComments.mockResolvedValue([comment({message: 'newer'})]);
    await changed('i1');
    expect(screen.getByText('newer')).toBeTruthy();
});

test('a failed first load shows plain text with Retry', async () => {
    mocked.listIssueComments.mockRejectedValueOnce(new Error('boom'));
    render(
        <IssueComments
            issueId='i1'
            teamId='t1'
            currentUserId='me'
        />,
    );
    const retry = await screen.findByRole('button', {name: 'Retry comments'});
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => fireEvent.click(retry));
    expect(screen.getByText('first')).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Retry comments'})).toBeNull();
});

test('Escape keeps a draft and stays inside the panel; an empty box lets it through', async () => {
    const onKey = jest.fn();
    document.addEventListener('keydown', onKey);
    await open();
    fireEvent.change(newComment(), {target: {value: 'half'}});
    fireEvent.keyDown(newComment(), {key: 'Escape'});
    expect(onKey).not.toHaveBeenCalled();
    expect(newComment().value).toBe('half');
    fireEvent.change(newComment(), {target: {value: ''}});
    fireEvent.keyDown(newComment(), {key: 'Escape'});
    expect(onKey).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', onKey);
});

test('the edit box says why Save is disabled', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
    fireEvent.change(screen.getByRole('textbox', {name: 'Edit comment'}), {target: {value: 'a'.repeat(4001)}});
    expect(screen.getByText('4001/4000')).toBeTruthy();
    expect((screen.getByRole('button', {name: 'Save'}) as HTMLButtonElement).disabled).toBe(true);
});
