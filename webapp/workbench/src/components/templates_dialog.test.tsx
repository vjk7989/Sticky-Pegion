// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import {TemplatesButton} from './templates_dialog';

import * as client from '../client';
import {dispatch} from '../store';
import type {IssueTemplate} from '../types';

jest.mock('../client');

const mocked = client as jest.Mocked<typeof client>;

const template = (id: string, name: string): IssueTemplate => ({id, project_id: 'p1', name, title: 'T', description: 'D', priority: 2, label_ids: ['l1'], created_by: 'u1', create_at: 1, update_at: 1});

async function open(list: IssueTemplate[] = []) {
    mocked.listIssueTemplates.mockResolvedValue(list);
    render(
        <TemplatesButton
            projectId='p1'
            teamId='t1'
        />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Templates'}));
    await waitFor(() => expect(screen.getByRole('button', {name: 'New template'})).toHaveProperty('disabled', false));
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));

beforeEach(() => {
    jest.resetAllMocks();
    dispatch({type: 'labelsLoaded', teamId: 't1', labels: [{id: 'l1', team_id: 't1', name: 'bug', color: '#f00', created_by: 'u1', create_at: 1, update_at: 1}]});
});

test('adds a template once on a double click and lists it', async () => {
    await open();
    let resolve: (t: IssueTemplate) => void = () => undefined;
    mocked.createIssueTemplate.mockReturnValue(new Promise((r) => {
        resolve = r;
    }));
    click('New template');
    expect(screen.getByRole('button', {name: 'Save'})).toHaveProperty('disabled', true);
    type('Name', '  Bug ');
    type('Title', 'Crash');
    type('Priority', '1');
    fireEvent.click(screen.getByLabelText('bug'));
    click('Save');
    fireEvent.submit(screen.getByLabelText('Name').closest('form')!);
    expect(mocked.createIssueTemplate).toHaveBeenCalledTimes(1);
    expect(mocked.createIssueTemplate).toHaveBeenCalledWith('p1', {name: 'Bug', title: 'Crash', description: '', priority: 1, label_ids: ['l1']});
    expect(screen.getByLabelText('Name').closest('fieldset')!.disabled).toBe(true);
    await act(async () => resolve(template('a', 'Bug')));
    expect(screen.getByText('Bug')).toBeTruthy();
});

test('a refused save shows the reason and keeps what was typed', async () => {
    await open([template('a', 'Bug')]);
    mocked.patchIssueTemplate.mockRejectedValue(new Error('a template with this name already exists'));
    click('Edit Bug');
    type('Name', 'Feature');
    click('Save');
    expect((await screen.findByRole('alert')).textContent).toBe('a template with this name already exists');
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'Feature');
    expect(mocked.patchIssueTemplate).toHaveBeenCalledWith('a', {name: 'Feature', title: 'T', description: 'D', priority: 2, label_ids: ['l1']});
});

test('Escape keeps a changed form, and closes an unchanged one with onClose', async () => {
    mocked.listIssueTemplates.mockResolvedValue([]);
    const onClose = jest.fn();
    render(
        <TemplatesButton
            projectId='p1'
            teamId='t1'
            onClose={onClose}
        />,
    );
    click('Templates');
    await waitFor(() => expect(screen.getByRole('button', {name: 'New template'})).toHaveProperty('disabled', false));
    click('New template');
    type('Name', 'Bug');
    fireEvent.keyDown(screen.getByLabelText('Name'), {key: 'Escape'});
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'Bug');
    expect(onClose).not.toHaveBeenCalled();
    type('Name', '');
    fireEvent.keyDown(screen.getByLabelText('Name'), {key: 'Escape'});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
});

test('Escape in the dialog never reaches the issue panel behind it', async () => {
    const panel = jest.fn();
    document.addEventListener('keydown', panel);
    await open();
    click('New template');
    type('Name', 'Bug');
    fireEvent.keyDown(screen.getByLabelText('Name'), {key: 'Escape'});
    type('Name', '');
    fireEvent.keyDown(screen.getByLabelText('Name'), {key: 'Escape'});
    document.removeEventListener('keydown', panel);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(panel).not.toHaveBeenCalled();
});

test('delete asks first', async () => {
    await open([template('a', 'Bug')]);
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    click('Delete Bug');
    expect(mocked.deleteIssueTemplate).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    mocked.deleteIssueTemplate.mockResolvedValue(undefined);
    click('Delete Bug');
    await waitFor(() => expect(screen.queryByText('Bug')).toBeNull());
    expect(mocked.deleteIssueTemplate).toHaveBeenCalledWith('a');
    confirm.mockRestore();
});

test('a list that arrives after a project change is ignored', async () => {
    let resolve: (t: IssueTemplate[]) => void = () => undefined;
    mocked.listIssueTemplates.mockReturnValueOnce(new Promise((r) => {
        resolve = r;
    })).mockResolvedValue([template('b', 'Second')]);
    const {rerender} = render(
        <TemplatesButton
            projectId='p1'
            teamId='t1'
        />,
    );
    click('Templates');
    rerender(
        <TemplatesButton
            projectId='p2'
            teamId='t1'
        />,
    );
    await screen.findByText('Second');
    await act(async () => resolve([template('a', 'First')]));
    expect(screen.queryByText('First')).toBeNull();
});
