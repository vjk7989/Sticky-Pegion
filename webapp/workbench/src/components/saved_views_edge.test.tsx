// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge tests for the "Views" popover (H20.23).

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import SavedViews from './saved_views';

import * as client from '../client';
import type {TrackerView} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTrackerViews: jest.fn(),
    createTrackerView: jest.fn(),
    deleteTrackerView: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const view = (id: string, name: string, extra: Partial<TrackerView> = {}): TrackerView => ({id, project_id: 'p1', user_id: 'me', name, query: '', view: 'list', shared: false, create_at: 1, ...extra});

const element = (props: Partial<React.ComponentProps<typeof SavedViews>> = {}) => (
    <SavedViews
        projectId='p1'
        query='?priority=1'
        layout='list'
        userId='me'
        isTeamAdmin={false}
        onApply={jest.fn()}
        {...props}
    />
);

function answers<T>(fn: {mockImplementation: (f: () => Promise<T>) => unknown}) {
    const calls: Array<{resolve: (v: T) => void; reject: (e: Error) => void}> = [];
    fn.mockImplementation(() => new Promise<T>((resolve, reject) => {
        calls.push({resolve, reject});
    }));
    return calls;
}

const button = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;
const click = (name: string) => fireEvent.click(button(name));
const nameBox = () => screen.getByLabelText('Name') as HTMLInputElement;
const shareBox = () => screen.getByLabelText('Share with the team') as HTMLInputElement;
const typeName = (value: string) => fireEvent.change(nameBox(), {target: {value}});
const save = () => act(async () => click('Save current view'));

async function open(list: TrackerView[] = [], props: Parameters<typeof element>[0] = {}) {
    mocked.listTrackerViews.mockResolvedValue(list);
    const result = render(element(props));
    await act(async () => click('Views'));
    return result;
}

beforeEach(() => {
    jest.resetAllMocks();
});
afterEach(() => jest.restoreAllMocks());

test('nothing is loaded until the popover opens', async () => {
    render(element());
    expect(mocked.listTrackerViews).not.toHaveBeenCalled();
    expect(button('Views').getAttribute('aria-expanded')).toBe('false');
});

test.each(['list', 'board', 'table'] as const)('saves the %s layout and the filters of now, not of when the popover opened', async (layout) => {
    mocked.createTrackerView.mockResolvedValue(view('a', 'N'));
    const {rerender} = await open([], {layout: 'list', query: '?priority=1'});
    typeName('N');
    rerender(element({layout, query: '?status=s1&label=l%20x'}));
    await save();
    expect(mocked.createTrackerView.mock.calls).toEqual([['p1', {name: 'N', query: '?status=s1&label=l%20x', view: layout, shared: false}]]);
});

test('no filters are saved as an empty query', async () => {
    mocked.createTrackerView.mockResolvedValue(view('a', 'All'));
    await open([], {query: ''});
    typeName('All');
    await save();
    expect(mocked.createTrackerView.mock.calls[0][1].query).toBe('');
});

test('spaces are no name, and Enter does not get around the disabled button', async () => {
    const {rerender} = await open();
    typeName('  ');
    expect(button('Save current view').disabled).toBe(true);
    fireEvent.submit(nameBox().closest('form')!);
    typeName('x');
    rerender(element({layout: null}));
    fireEvent.submit(nameBox().closest('form')!);
    expect(mocked.createTrackerView).not.toHaveBeenCalled();
    expect(screen.getByText('Open List, Board or Table to save a view.')).toBeTruthy();
    expect(nameBox().value).toBe('x');
});

test.each([
    [400, 'you already have 50 views in this project'],
    [404, 'project not found'],
    [409, 'try again'],
])('a %i keeps the name and the share box and shows the reason', async (code, reason) => {
    mocked.createTrackerView.mockRejectedValueOnce(new client.ApiError(reason, code)).mockResolvedValue(view('a', 'Mine', {shared: true}));
    await open();
    typeName('Mine');
    fireEvent.click(shareBox());
    await save();
    expect(screen.getByRole('alert').textContent).toBe(reason);
    expect([nameBox().value, shareBox().checked, nameBox().closest('fieldset')!.disabled]).toEqual(['Mine', true, false]);
    await save();
    expect(screen.queryByRole('alert')).toBeNull();
    expect([nameBox().value, shareBox().checked]).toEqual(['', false]);
    expect(mocked.createTrackerView.mock.calls[1]).toEqual(mocked.createTrackerView.mock.calls[0]);
    expect(screen.getByText('Shared')).toBeTruthy();
});

test('Delete: own private, own shared, others\' shared only for a team admin, never others\' private', async () => {
    const list = [
        view('a', 'own private'),
        view('b', 'own shared', {shared: true}),
        view('c', 'other shared', {user_id: 'x', shared: true}),
        view('d', 'other private', {user_id: 'x'}),
    ];
    const deletable = () => screen.getAllByRole('button', {name: /^Delete /}).map((b) => b.getAttribute('aria-label'));
    const {rerender} = await open(list);
    expect(deletable()).toEqual(['Delete own private', 'Delete own shared']);
    expect(screen.getAllByText('Shared')).toHaveLength(2);
    rerender(element({isTeamAdmin: true}));
    expect(deletable()).toEqual(['Delete own private', 'Delete own shared', 'Delete other shared']);
});

test('markup, a mention and a 64 character name are plain text', async () => {
    const names = ['<script>alert(1)</script>', '@channel', 'W'.repeat(64)];
    await open(names.map((n, i) => view(`v${i}`, n)));
    names.forEach((n) => expect(button(n).textContent).toBe(n));
    expect(document.querySelector('script')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(nameBox().maxLength).toBe(64);
});

test('two views of the same name stay two rows, and the right one is applied and deleted', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    mocked.deleteTrackerView.mockResolvedValue(undefined);
    const onApply = jest.fn();
    const list = [view('a', 'Same'), view('b', 'Same', {query: '?priority=2'})];
    await open(list, {onApply});
    await act(async () => {
        fireEvent.click(screen.getAllByRole('button', {name: 'Delete Same'})[0]);
    });
    expect(mocked.deleteTrackerView.mock.calls).toEqual([['a']]);
    click('Same');
    expect(onApply.mock.calls).toEqual([[list[1]]]);
});

test('a double click on Delete asks and sends once; a refusal keeps the row and the typed name', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const calls = answers<void>(mocked.deleteTrackerView);
    await open([view('a', 'Mine')]);
    typeName('half typed');
    const del = button('Delete Mine');
    fireEvent.click(del);
    fireEvent.click(del);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(mocked.deleteTrackerView).toHaveBeenCalledTimes(1);
    expect(button('Save current view').disabled).toBe(true);
    await act(async () => calls[0].reject(new client.ApiError('view not found', 404)));
    expect(screen.getByRole('alert').textContent).toBe('view not found');
    expect(button('Mine')).toBeTruthy();
    expect(nameBox().value).toBe('half typed');
});

test('a name typed while the list loads is kept, and Save waits for the list', async () => {
    const calls = answers<TrackerView[]>(mocked.listTrackerViews);
    render(element());
    click('Views');
    expect(screen.getByText('Loading...')).toBeTruthy();
    typeName('early');
    expect(button('Save current view').disabled).toBe(true);
    await act(async () => calls[0].resolve([]));
    expect(nameBox().value).toBe('early');
    expect(button('Save current view').disabled).toBe(false);
});

test('Save and Delete wait while the list loads again, which would drop the change', async () => {
    await open([view('a', 'Mine')]);
    typeName('x');
    click('Views');
    const calls = answers<TrackerView[]>(mocked.listTrackerViews);
    click('Views');
    expect([button('Save current view').disabled, button('Delete Mine').disabled]).toEqual([true, true]);
    await act(async () => calls[0].resolve([view('a', 'Mine')]));
    expect([button('Save current view').disabled, button('Delete Mine').disabled]).toEqual([false, false]);
});

test('a failed load keeps a typed name; a failed reload keeps the list of before', async () => {
    mocked.listTrackerViews.mockRejectedValueOnce(new client.ApiError('server is busy', 500));
    render(element());
    await act(async () => click('Views'));
    typeName('kept');
    expect(screen.getByRole('alert').textContent).toBe('server is busy');
    expect(screen.queryByText('No saved views yet.')).toBeNull();
    expect(button('Save current view').disabled).toBe(true);
    mocked.listTrackerViews.mockResolvedValueOnce([view('a', 'Mine')]).mockRejectedValueOnce(new Error('offline'));
    await act(async () => click('Retry'));
    expect(nameBox().value).toBe('kept');
    click('Views');
    await act(async () => click('Views'));
    expect(screen.getByRole('alert').textContent).toBe('offline');
    expect(button('Mine')).toBeTruthy();
});

test('closed and opened again during a save: the view is listed once and the list is not reloaded', async () => {
    const calls = answers<TrackerView>(mocked.createTrackerView);
    await open();
    typeName('Mine');
    click('Save current view');
    click('Views');
    expect(screen.queryByRole('dialog')).toBeNull();
    click('Views');
    expect(nameBox().value).toBe('Mine');
    expect(nameBox().closest('fieldset')!.disabled).toBe(true);
    await act(async () => calls[0].resolve(view('a', 'Mine')));
    expect(mocked.listTrackerViews).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button', {name: 'Mine'})).toHaveLength(1);
    expect(nameBox().value).toBe('');
});

test('a first list that arrives after a second one does not hide a view saved since', async () => {
    const lists = answers<TrackerView[]>(mocked.listTrackerViews);
    mocked.createTrackerView.mockResolvedValue(view('b', 'Just saved'));
    render(element());
    click('Views');
    click('Views');
    click('Views');
    await act(async () => lists[lists.length - 1].resolve([view('a', 'Old')]));
    typeName('Just saved');

    // Saving may wait for both lists; whenever it happens, the new view must stay.
    if (!button('Save current view').disabled) {
        await save();
    }
    await act(async () => lists[0].resolve([view('a', 'Old')]));
    if (mocked.createTrackerView.mock.calls.length === 0) {
        await save();
    }
    expect(button('Old')).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Just saved'})).toBeTruthy();
});

test('a save that ends after a project change does not reach the other project', async () => {
    const calls = answers<TrackerView>(mocked.createTrackerView);
    const {rerender} = await open();
    typeName('Old');
    click('Save current view');
    rerender(element({projectId: 'p2'}));
    await act(async () => click('Views'));
    expect(mocked.listTrackerViews).toHaveBeenLastCalledWith('p2');
    typeName('New');
    await act(async () => calls[0].resolve(view('a', 'Old')));
    expect(screen.queryByRole('button', {name: 'Old'})).toBeNull();
    expect(nameBox().value).toBe('New');
    expect(button('Save current view').disabled).toBe(false);
});

test('keyboard: opening moves focus in; after a delete or save Escape still closes and returns focus', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    mocked.deleteTrackerView.mockResolvedValue(undefined);
    mocked.createTrackerView.mockResolvedValue(view('b', 'New'));
    const outer = jest.fn();
    mocked.listTrackerViews.mockResolvedValue([view('a', 'Mine')]);
    render(<div onKeyDown={outer}>{element()}</div>); // eslint-disable-line jsx-a11y/no-static-element-interactions
    await act(async () => click('Views'));
    const dialog = screen.getByRole('dialog', {name: 'Views'});
    expect(document.activeElement).toBe(dialog);
    button('Delete Mine').focus();
    await act(async () => click('Delete Mine'));
    expect(dialog.contains(document.activeElement)).toBe(true);
    typeName('New');
    button('Save current view').focus();
    await save();
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, {key: 'Escape'});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button('Views'));
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, {key: 'Escape'});
    expect(outer).toHaveBeenCalledTimes(1);
});

test('applying closes the popover, returns focus and keeps a half typed name', async () => {
    await open([view('a', 'Mine')]);
    typeName('half');
    click('Mine');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button('Views'));
    await act(async () => click('Views'));
    expect(nameBox().value).toBe('half');
});
