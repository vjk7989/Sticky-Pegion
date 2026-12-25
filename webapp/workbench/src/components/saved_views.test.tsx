// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import SavedViews from './saved_views';

import * as client from '../client';
import type {TrackerView} from '../types';

jest.mock('../client');

const mocked = client as jest.Mocked<typeof client>;

const view = (id: string, name: string, userId = 'me', shared = false): TrackerView => ({id, project_id: 'p1', user_id: userId, name, query: '?assignee=u1', view: 'board', shared, create_at: 1});

const element = (props: Partial<React.ComponentProps<typeof SavedViews>> = {}) => (
    <SavedViews
        projectId='p1'
        query='?priority=1'
        layout='table'
        userId='me'
        isTeamAdmin={false}
        onApply={jest.fn()}
        {...props}
    />
);

const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
const typeName = (value: string) => fireEvent.change(screen.getByLabelText('Name'), {target: {value}});
const saveButton = () => screen.getByRole('button', {name: 'Save current view'});

async function open(list: TrackerView[], props: Parameters<typeof element>[0] = {}) {
    mocked.listTrackerViews.mockResolvedValue(list);
    const result = render(element(props));
    await act(async () => click('Views'));
    return result;
}

beforeEach(() => {
    jest.resetAllMocks();
});

test('applies a view; Delete shows for your own, and for shared ones only to a team admin', async () => {
    const onApply = jest.fn();
    const list = [view('a', 'Mine'), view('b', 'Theirs', 'other', true)];
    const {rerender} = await open(list, {onApply});
    expect(screen.getByRole('button', {name: 'Delete Mine'})).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Delete Theirs'})).toBeNull();
    expect(screen.getByText('Shared')).toBeTruthy();
    rerender(element({onApply, isTeamAdmin: true}));
    expect(screen.getByRole('button', {name: 'Delete Theirs'})).toBeTruthy();
    click('Theirs');
    expect(onApply).toHaveBeenCalledWith(list[1]);
    expect(screen.queryByRole('dialog')).toBeNull();
});

test('saves once on a double click', async () => {
    await open([]);
    let resolve: (v: TrackerView) => void = () => undefined;
    mocked.createTrackerView.mockReturnValue(new Promise((r) => {
        resolve = r;
    }));
    typeName(' Urgent ');
    fireEvent.click(screen.getByLabelText('Share with the team'));
    fireEvent.click(saveButton());
    fireEvent.submit(screen.getByLabelText('Name').closest('form')!);
    expect(mocked.createTrackerView).toHaveBeenCalledTimes(1);
    expect(mocked.createTrackerView).toHaveBeenCalledWith('p1', {name: 'Urgent', query: '?priority=1', view: 'table', shared: true});
    await act(async () => resolve(view('c', 'Urgent')));
    expect(screen.getByRole('button', {name: 'Urgent'})).toBeTruthy();
    expect(screen.getByLabelText('Name')).toHaveProperty('value', '');
});

test('a refused save keeps the name, also through Escape, which returns focus', async () => {
    await open([]);
    mocked.createTrackerView.mockRejectedValue(new Error('you already have 50 views'));
    typeName('One more');
    await act(async () => {
        fireEvent.click(saveButton());
    });
    expect(screen.getByRole('alert').textContent).toBe('you already have 50 views');
    fireEvent.keyDown(screen.getByLabelText('Name'), {key: 'Escape'});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Views'}));
    await act(async () => click('Views'));
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'One more');
});

test('Save is off without a layout', async () => {
    await open([], {layout: null});
    typeName('x');
    expect(saveButton()).toHaveProperty('disabled', true);
});

test('delete asks first', async () => {
    await open([view('a', 'Mine')]);
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    click('Delete Mine');
    expect(mocked.deleteTrackerView).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    mocked.deleteTrackerView.mockResolvedValue(undefined);
    click('Delete Mine');
    await waitFor(() => expect(screen.queryByRole('button', {name: 'Mine'})).toBeNull());
    expect(mocked.deleteTrackerView).toHaveBeenCalledWith('a');
    confirm.mockRestore();
});

test('a failed load offers Retry', async () => {
    mocked.listTrackerViews.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([view('a', 'Mine')]);
    render(element());
    await act(async () => click('Views'));
    expect(screen.getByRole('alert').textContent).toBe('offline');
    await act(async () => click('Retry'));
    expect(screen.getByRole('button', {name: 'Mine'})).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
});

test('a list that arrives after a project change is ignored', async () => {
    let resolve: (v: TrackerView[]) => void = () => undefined;
    mocked.listTrackerViews.mockReturnValueOnce(new Promise((r) => {
        resolve = r;
    })).mockResolvedValue([view('b', 'Second')]);
    const {rerender} = render(element());
    click('Views');
    rerender(element({projectId: 'p2'}));
    await act(async () => click('Views'));
    await act(async () => resolve([view('a', 'First')]));
    expect(screen.queryByRole('button', {name: 'First'})).toBeNull();
    expect(screen.getByRole('button', {name: 'Second'})).toBeTruthy();
});
