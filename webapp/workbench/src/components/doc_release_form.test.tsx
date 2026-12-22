// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import {DocReleaseForm} from './doc_release_form';

import * as client from '../client';
import * as store from '../docs_store';
import type {TeamUser} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTeamUsers: jest.fn(),
    submitDocRelease: jest.fn(),
}));
jest.mock('../docs_store', () => ({getDocs: jest.fn()}));
const mocked = client as jest.Mocked<typeof client>;
const getDocs = store.getDocs as jest.Mock;

const user = (id: string, first: string): TeamUser => ({id, username: id, first_name: first, last_name: '', nickname: '', position: ''});
const atVersion = (version: number) => getDocs.mockReturnValue({docs: {d1: {version}}});

const setup = async () => {
    atVersion(1);
    mocked.listTeamUsers.mockResolvedValue([user('me', 'Meg'), user('bob', 'Bob'), user('cat', 'Cat')]);
    const onDone = jest.fn();
    const onCancel = jest.fn();
    render(
        <DocReleaseForm
            docId='d1'
            teamId='t1'
            userId='me'
            onDone={onDone}
            onCancel={onCancel}
        />,
    );
    await screen.findByRole('checkbox', {name: 'Bob (@bob)'});
    return {onDone, onCancel};
};

const submitButton = () => screen.getByRole('button', {name: 'Submit for approval'}) as HTMLButtonElement;
const box = (name: string) => screen.getByRole('checkbox', {name}) as HTMLInputElement;

beforeEach(() => jest.clearAllMocks());

test('one approver group without the current user, and submit waits for a tick', async () => {
    const {onCancel} = await setup();
    const group = screen.getByRole('group', {name: 'Approvers'});
    expect(within(group).getAllByRole('checkbox')).toHaveLength(2);
    expect(screen.getAllByRole('group')).toHaveLength(1);
    expect(screen.queryByRole('checkbox', {name: 'Meg (@me)'})).toBeNull();
    expect(screen.getByText('Everyone in the team will be asked to read and confirm the new version.')).toBeTruthy();
    expect((screen.getByLabelText('Change note') as HTMLTextAreaElement).maxLength).toBe(500);
    expect(submitButton().disabled).toBe(true);
    fireEvent.click(box('Bob (@bob)'));
    expect(submitButton().disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    expect(onCancel).toHaveBeenCalled();
});

test('filtering keeps ticked people and the submit sends the version read at submit time', async () => {
    mocked.submitDocRelease.mockResolvedValue({} as never);
    const {onDone} = await setup();
    fireEvent.click(box('Bob (@bob)'));
    fireEvent.change(screen.getByLabelText('Filter people'), {target: {value: 'zzz'}});
    expect(box('Bob (@bob)').checked).toBe(true);
    expect(screen.queryByRole('checkbox', {name: 'Cat (@cat)'})).toBeNull();
    fireEvent.change(screen.getByLabelText('Change note'), {target: {value: 'why'}});
    atVersion(4);
    fireEvent.click(submitButton());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mocked.submitDocRelease.mock.calls).toEqual([['d1', {version: 4, change_note: 'why', approver_ids: ['bob']}]]);
});

test('a failed submit shows the server message and keeps the input', async () => {
    mocked.submitDocRelease.mockRejectedValue(new client.ApiError('the document changed', 409));
    const {onDone} = await setup();
    fireEvent.click(box('Cat (@cat)'));
    fireEvent.change(screen.getByLabelText('Change note'), {target: {value: 'why'}});
    fireEvent.click(submitButton());
    expect((await screen.findByRole('alert')).textContent).toBe('the document changed');
    expect((screen.getByLabelText('Change note') as HTMLTextAreaElement).value).toBe('why');
    expect(box('Cat (@cat)').checked).toBe(true);
    expect(submitButton().disabled).toBe(false);
    expect(onDone).not.toHaveBeenCalled();
});
