// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge tests for issue templates (H20.22, .25): the dialog, the "New issue" row in the list and on the board.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import IssueBoard from './issue_board';
import IssueList, {NewIssueInput, TemplatesVersion} from './issue_list';
import {TemplatesButton} from './templates_dialog';

import * as client from '../client';
import {dispatch, resetState} from '../store';
import type {Issue, IssueTemplate, Label, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listIssueTemplates: jest.fn(),
    createIssueTemplate: jest.fn(),
    patchIssueTemplate: jest.fn(),
    deleteIssueTemplate: jest.fn(),
    createIssue: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const SCRIPT = '<script>alert(1)</script>';

const template = (id: string, name: string, extra: Partial<IssueTemplate> = {}): IssueTemplate => ({id, project_id: 'p1', name, title: `${name}: `, description: `${name} steps`, priority: 2, label_ids: [], created_by: 'u1', create_at: 1, update_at: 1, ...extra});
const label = (id: string, name: string): Label => ({id, team_id: 't1', name, color: '#f00', created_by: 'u1', create_at: 1, update_at: 1});
const project = (id: string): Project => ({id, team_id: 't1', identifier: id.toUpperCase(), name: `Proj ${id}`, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const status = (id: string, name: string, order: number): Status => ({id, project_id: 'p1', name, category: 'unstarted', color: '#fff', sort_order: order});
const issue = (id: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'p1', number: 1, title: id, description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});

// One hand-settled answer per call, in call order.
function answers<T>(fn: {mockImplementation: (f: () => Promise<T>) => unknown}) {
    const calls: Array<{resolve: (v: T) => void; reject: (e: Error) => void}> = [];
    fn.mockImplementation(() => new Promise<T>((resolve, reject) => {
        calls.push({resolve, reject});
    }));
    return calls;
}

const button = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;
const click = (name: string) => fireEvent.click(button(name));
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const type = (name: string, value: string) => fireEvent.change(field(name), {target: {value}});
const flush = () => act(async () => {});

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    mocked.listIssueTemplates.mockResolvedValue([]);
});
afterEach(() => jest.restoreAllMocks());

describe('Templates dialog', () => {
    const element = (projectId = 'p1', onClose?: () => void) => (
        <TemplatesButton
            projectId={projectId}
            teamId='t1'
            onClose={onClose}
        />
    );
    const open = async (list: IssueTemplate[] = []) => {
        mocked.listIssueTemplates.mockResolvedValue(list);
        const result = render(element());
        button('Templates').focus();
        click('Templates');
        await flush();
        return result;
    };

    test('20 labels can be saved, 21 cannot, and the reason is shown', async () => {
        dispatch({type: 'labelsLoaded', teamId: 't1', labels: Array.from({length: 21}, (_, i) => label(`l${String(i).padStart(2, '0')}`, `label ${i}`))});
        mocked.createIssueTemplate.mockResolvedValue(template('a', 'Big'));
        await open();
        click('New template');
        type('Name', 'Big');
        for (let i = 20; i >= 0; i--) {
            fireEvent.click(field(`label ${i}`));
        }
        expect(button('Save').disabled).toBe(true);
        expect(screen.getByText('A template holds at most 20 labels.')).toBeTruthy();
        fireEvent.submit(field('Name').closest('form')!);
        expect(mocked.createIssueTemplate).not.toHaveBeenCalled();
        fireEvent.click(field('label 20'));
        expect(screen.queryByText(/at most 20 labels/)).toBeNull();
        click('Save');
        await flush();
        expect(mocked.createIssueTemplate.mock.calls[0][1].label_ids).toEqual(Array.from({length: 20}, (_, i) => `l${String(i).padStart(2, '0')}`));
    });

    test('a name of only spaces is not sent, also with Enter', async () => {
        await open();
        click('New template');
        type('Name', ' \t ');
        expect(button('Save').disabled).toBe(true);
        fireEvent.submit(field('Name').closest('form')!);
        expect(mocked.createIssueTemplate).not.toHaveBeenCalled();
    });

    test('the inputs carry the limits of the server', async () => {
        await open();
        click('New template');
        expect([field('Name').maxLength, field('Title').maxLength, field('Description').maxLength]).toEqual([64, 256, 20000]);
        expect(within(field('Priority')).getAllByRole('option')).toHaveLength(5);
    });

    test.each([
        [400, 'at most 50 templates per project'],
        [404, 'project not found'],
        [409, 'a template with this name already exists'],
    ])('a %i keeps every field and shows the reason; the retry sends the same', async (code, reason) => {
        dispatch({type: 'labelsLoaded', teamId: 't1', labels: [label('l1', 'bug')]});
        mocked.createIssueTemplate.mockRejectedValueOnce(new client.ApiError(reason, code));
        await open();
        click('New template');
        type('Name', 'Bug');
        type('Title', 'Crash in ');
        type('Description', 'line 1\nline 2');
        type('Priority', '4');
        fireEvent.click(field('bug'));
        click('Save');
        await flush();
        expect(screen.getByRole('alert').textContent).toBe(reason);
        expect(field('Name').closest('fieldset')!.disabled).toBe(false);
        expect([field('Name').value, field('Title').value, field('Description').value, field('Priority').value, field('bug').checked]).toEqual(['Bug', 'Crash in ', 'line 1\nline 2', '4', true]);

        const [retry] = [answers<IssueTemplate>(mocked.createIssueTemplate)];
        click('Save');
        expect(screen.queryByRole('alert')).toBeNull();
        await act(async () => retry[0].resolve(template('a', 'Bug')));
        const body = {name: 'Bug', title: 'Crash in ', description: 'line 1\nline 2', priority: 4, label_ids: ['l1']};
        expect(mocked.createIssueTemplate.mock.calls).toEqual([['p1', body], ['p1', body]]);
        expect(button('Edit Bug')).toBeTruthy();
    });

    test('markup, a mention and a very long name are plain text and are sent as typed', async () => {
        const long = '@channel '.repeat(7).trim();
        await open([template('a', SCRIPT), template('b', long)]);
        expect(screen.getByText(SCRIPT)).toBeTruthy();
        expect(screen.getByText(long)).toBeTruthy();
        expect(document.querySelector('script')).toBeNull();
        expect(screen.queryByRole('link')).toBeNull();
        mocked.patchIssueTemplate.mockResolvedValue(template('a', SCRIPT));
        click(`Edit ${SCRIPT}`);
        type('Description', `@all ${SCRIPT}`);
        click('Save');
        await flush();
        expect(mocked.patchIssueTemplate).toHaveBeenCalledWith('a', {name: SCRIPT, title: `${SCRIPT}: `, description: `@all ${SCRIPT}`, priority: 2, label_ids: []});
    });

    test('a label that no longer exists shows as Unavailable and can be taken off', async () => {
        dispatch({type: 'labelsLoaded', teamId: 't1', labels: [label('l1', 'bug')]});
        await open([template('a', 'Bug', {label_ids: ['gone', 'l1']})]);
        mocked.patchIssueTemplate.mockResolvedValue(template('a', 'Bug', {label_ids: ['l1']}));
        click('Edit Bug');
        expect(screen.getByText('Unavailable')).toBeTruthy();
        click('Remove unavailable label gone');
        click('Save');
        await flush();
        expect(mocked.patchIssueTemplate.mock.calls[0][1].label_ids).toEqual(['l1']);
    });

    test('a template without a label list can be edited', async () => {
        await open([template('a', 'Bug', {label_ids: undefined})]);
        mocked.patchIssueTemplate.mockResolvedValue(template('a', 'Bug'));
        click('Edit Bug');
        click('Save');
        await flush();
        expect(mocked.patchIssueTemplate.mock.calls[0][1].label_ids).toEqual([]);
    });

    test('an edit replaces its own row in place, and the next form starts fresh', async () => {
        await open([template('a', 'One'), template('b', 'Two'), template('c', 'Three')]);
        mocked.patchIssueTemplate.mockResolvedValue(template('b', 'Second'));
        click('Edit Two');
        type('Name', 'Second');
        click('Save');
        await flush();
        expect(screen.getAllByRole('button', {name: /^Edit /}).map((b) => b.getAttribute('aria-label'))).toEqual(['Edit One', 'Edit Second', 'Edit Three']);
        click('Edit One');
        expect(field('Title').value).toBe('One: ');
        type('Title', 'thrown away');
        click('Cancel');
        click('New template');
        expect([field('Name').value, field('Title').value, field('Description').value, field('Priority').value]).toEqual(['', '', '', '0']);
    });

    test('a refusal does not follow the user to the list or the next form', async () => {
        await open([template('a', 'One')]);
        mocked.patchIssueTemplate.mockRejectedValue(new Error('no'));
        click('Edit One');
        click('Save');
        await flush();
        expect(screen.getByRole('alert')).toBeTruthy();
        click('Cancel');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('deleting: one request on a double click, other buttons wait, a refusal keeps the row', async () => {
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
        const calls = answers<void>(mocked.deleteIssueTemplate);
        await open([template('a', 'One'), template('b', 'Two')]);
        const del = button('Delete One');
        fireEvent.click(del);
        fireEvent.click(del);
        click('Delete Two');
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm.mock.calls[0][0]).toContain('One');
        expect(mocked.deleteIssueTemplate.mock.calls).toEqual([['a']]);
        expect([button('Edit Two').disabled, button('New template').disabled, button('Close').disabled]).toEqual([true, true, true]);
        await act(async () => calls[0].reject(new client.ApiError('template not found', 404)));
        expect(screen.getByRole('alert').textContent).toBe('template not found');
        expect(button('Delete One').disabled).toBe(false);
        click('Delete One');
        await act(async () => calls[1].resolve());
        expect(screen.queryByText('One')).toBeNull();
        expect(screen.getByText('Two')).toBeTruthy();
    });

    test('a failed load shows the reason, offers no form, and can be closed', async () => {
        mocked.listIssueTemplates.mockRejectedValue(new Error('offline'));
        render(element());
        click('Templates');
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('offline');
        expect(screen.queryByText('Loading...')).toBeNull();
        expect(screen.queryByText('No templates yet.')).toBeNull();
        expect(button('New template').disabled).toBe(true);
        click('Close');
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('a save that ends after a project change touches neither the new list nor the new form', async () => {
        const calls = answers<IssueTemplate>(mocked.createIssueTemplate);
        const {rerender} = await open();
        click('New template');
        type('Name', 'Old project');
        click('Save');
        rerender(element('p2'));
        await flush();
        click('New template');
        type('Name', 'Typed here');
        await act(async () => calls[0].resolve(template('a', 'Old project')));
        expect(field('Name').value).toBe('Typed here');
        click('Cancel');
        expect(screen.queryByText('Old project')).toBeNull();
        expect(screen.getByText('No templates yet.')).toBeTruthy();
    });

    test('Escape during a save closes nothing', async () => {
        const calls = answers<IssueTemplate>(mocked.patchIssueTemplate);
        await open([template('a', 'One')]);
        click('Edit One');
        click('Save');
        fireEvent.keyDown(field('Name'), {key: 'Escape'});
        expect(screen.getByRole('dialog')).toBeTruthy();
        await act(async () => calls[0].reject(new Error('no')));
        expect(screen.getByRole('alert').textContent).toBe('no');
    });

    test('Escape: a label ticked and unticked is no change, any other field is', async () => {
        dispatch({type: 'labelsLoaded', teamId: 't1', labels: [label('l1', 'bug'), label('l2', 'ui')]});
        await open([template('a', 'One', {label_ids: ['l2', 'l1']})]);
        click('Edit One');
        type('Priority', '0');
        fireEvent.keyDown(field('Name'), {key: 'Escape'});
        expect(screen.getByRole('dialog')).toBeTruthy();
        type('Priority', '2');
        fireEvent.click(field('bug'));
        fireEvent.click(field('bug'));
        fireEvent.keyDown(field('Name'), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('focus: Close, then the name, then Close again after Cancel and after Save', async () => {
        await open([template('a', 'One')]);
        expect(document.activeElement).toBe(button('Close'));
        click('Edit One');
        expect(document.activeElement).toBe(field('Name'));
        click('Cancel');
        expect(document.activeElement).toBe(button('Close'));
        mocked.patchIssueTemplate.mockResolvedValue(template('a', 'One'));
        click('Edit One');
        click('Save');
        await flush();
        expect(document.activeElement).toBe(button('Close'));
    });

    test('focus stays in the dialog after a delete, so Escape still closes it', async () => {
        jest.spyOn(window, 'confirm').mockReturnValue(true);
        mocked.deleteIssueTemplate.mockResolvedValue(undefined);
        await open([template('a', 'One')]);
        button('Delete One').focus();
        click('Delete One');
        await flush();
        expect(screen.queryByText('One')).toBeNull();
        expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    });

    test.each(['Close', 'Escape'])('focus returns to the Templates button after %s', async (how) => {
        await open();
        if (how === 'Close') {
            click('Close');
        } else {
            fireEvent.keyDown(button('Close'), {key: 'Escape'});
        }
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(button('Templates'));
    });
});

describe('New issue row', () => {
    const bug = template('a', 'Bug', {label_ids: ['l1']});
    const task = template('b', 'Task', {priority: 0, description: ''});
    const blank = template('c', 'Blank', {title: ''});
    const onDone = jest.fn();
    const row = (version = 0) => (
        <TemplatesVersion.Provider value={version}>
            <NewIssueInput
                projectId='p1'
                statusId='s1'
                onDone={onDone}
            />
        </TemplatesVersion.Provider>
    );
    const title = () => field('New issue title');
    const pick = (id: string) => type('Template', id);
    const enter = () => fireEvent.keyDown(title(), {key: 'Enter'});
    const open = async (list = [bug, task, blank]) => {
        mocked.listIssueTemplates.mockResolvedValue(list);
        const result = render(row());
        await flush();
        return result;
    };

    test('sends None priority and an empty description of a template, and nothing after Drop', async () => {
        mocked.createIssue.mockRejectedValue(new Error('no'));
        await open();
        pick('b');
        type('New issue title', 'Mine');
        enter();
        await flush();
        expect(mocked.createIssue).toHaveBeenLastCalledWith('p1', {title: 'Mine', status_id: 's1', description: '', priority: 0, label_ids: []});
        click('Drop template');
        expect(title().value).toBe('Mine');
        enter();
        await flush();
        expect(mocked.createIssue).toHaveBeenLastCalledWith('p1', {title: 'Mine', status_id: 's1'});
    });

    test('titles: spaces count as empty, a blank template clears the last one, typed text stays', async () => {
        await open();
        type('New issue title', '   ');
        pick('a');
        expect(title().value).toBe('Bug: ');
        expect(document.activeElement).toBe(title());
        pick('c');
        expect(title().value).toBe('');
        pick('b');
        expect(title().value).toBe('Task: ');
        type('New issue title', 'Task: mine');
        pick('a');
        expect(title().value).toBe('Task: mine');
        expect(screen.getByText(/Using template: Bug/)).toBeTruthy();
    });

    test('a template without a label list sends none', async () => {
        mocked.createIssue.mockResolvedValue(issue('i1'));
        await open([template('a', 'Bug', {label_ids: undefined})]);
        pick('a');
        enter();
        await flush();
        expect(mocked.createIssue.mock.calls[0][1].label_ids).toEqual([]);
    });

    test.each([
        [400, 'unknown label'],
        [404, 'project not found'],
        [409, 'try again'],
    ])('a %i keeps the title and the template; Enter twice sent once', async (code, reason) => {
        const calls = answers<Issue>(mocked.createIssue);
        await open();
        pick('a');
        type('New issue title', 'Bug: crash');
        enter();
        enter();
        expect(mocked.createIssue).toHaveBeenCalledTimes(1);
        expect(title().disabled).toBe(true);
        pick('b');
        expect(title().value).toBe('Bug: crash');
        await act(async () => calls[0].reject(new client.ApiError(reason, code)));
        expect(screen.getByRole('alert').textContent).toBe(reason);
        expect(title().value).toBe('Bug: crash');
        expect(onDone).not.toHaveBeenCalled();
        enter();
        await act(async () => calls[1].resolve(issue('i1')));
        expect(mocked.createIssue.mock.calls[1]).toEqual(['p1', {title: 'Bug: crash', status_id: 's1', description: 'Bug steps', priority: 2, label_ids: ['l1']}]);
        expect(onDone).toHaveBeenCalledTimes(1);
    });

    test('an open row keeps the template it picked when that is edited meanwhile', async () => {
        mocked.createIssue.mockResolvedValue(issue('i1'));
        const {rerender} = await open();
        pick('a');
        mocked.listIssueTemplates.mockResolvedValue([template('a', 'Changed', {priority: 4})]);
        rerender(row(1));
        await flush();
        expect(screen.getByRole('option', {name: 'Changed'})).toBeTruthy();
        expect(screen.getByText(/Using template: Bug/)).toBeTruthy();
        enter();
        await flush();
        expect(mocked.createIssue.mock.calls[0][1]).toEqual({title: 'Bug:', status_id: 's1', description: 'Bug steps', priority: 2, label_ids: ['l1']});
    });

    test.each(['fails', 'is empty'])('when the list %s there is no Template box and the body is as before', async (how) => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        if (how === 'fails') {
            mocked.listIssueTemplates.mockRejectedValue(new Error('offline'));
        }
        mocked.createIssue.mockResolvedValue(issue('i1'));
        render(row());
        type('New issue title', 'typed during the load');
        await flush();
        expect(screen.queryByLabelText('Template')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(title().value).toBe('typed during the load');
        enter();
        await flush();
        expect(mocked.createIssue).toHaveBeenCalledWith('p1', {title: 'typed during the load', status_id: 's1'});
        expect(warn).toHaveBeenCalledTimes(how === 'fails' ? 1 : 0);
    });

    test('markup in a template is text, in the list and in the row', async () => {
        await open([template('a', SCRIPT)]);
        expect(screen.getByRole('option', {name: SCRIPT})).toBeTruthy();
        pick('a');
        expect(title().value).toBe(`${SCRIPT}: `);
        expect(screen.getByText(new RegExp('Using template: <script>'))).toBeTruthy();
        expect(document.querySelector('script')).toBeNull();
    });
});

describe('two rows and one request', () => {
    const statuses = [status('s1', 'Todo', 0), status('s2', 'Doing', 1)];
    const title = () => field('New issue title');
    const start = async (Screen: typeof IssueList | typeof IssueBoard) => {
        mocked.getProject.mockImplementation(async (id) => ({project: project(id), statuses}));
        mocked.listIssues.mockResolvedValue([]);
        mocked.listIssueTemplates.mockResolvedValue([template('a', 'Bug', {label_ids: ['l1']})]);
        const result = render(<Screen project={project('p1')}/>);
        await screen.findByRole('button', {name: 'New issue in Doing'});
        return result;
    };

    test('the board row offers templates and creates in its own column', async () => {
        mocked.createIssue.mockResolvedValue(issue('i1', {status_id: 's2'}));
        await start(IssueBoard);
        click('New issue in Doing');
        await screen.findByLabelText('Template');
        type('Template', 'a');
        await act(async () => {
            fireEvent.keyDown(title(), {key: 'Enter'});
        });
        expect(mocked.createIssue).toHaveBeenCalledWith('p1', {title: 'Bug:', status_id: 's2', description: 'Bug steps', priority: 2, label_ids: ['l1']});
        await waitFor(() => expect(screen.queryByLabelText('New issue title')).toBeNull());
    });

    test.each([
        ['list', IssueList],
        ['board', IssueBoard],
    ])('%s: text typed in a second row survives the answer of the first', async (_, Screen) => {
        const calls = answers<Issue>(mocked.createIssue);
        await start(Screen);
        click('New issue in Todo');
        type('New issue title', 'First');
        fireEvent.keyDown(title(), {key: 'Enter'});
        click('New issue in Doing');
        type('New issue title', 'Second, still typing');
        await act(async () => calls[0].resolve(issue('i1')));
        expect(screen.queryByLabelText('New issue title')).toHaveProperty('value', 'Second, still typing');
    });

    test.each([
        ['list', IssueList],
        ['board', IssueBoard],
    ])('%s: text typed in another project survives a late answer', async (_, Screen) => {
        const calls = answers<Issue>(mocked.createIssue);
        const {rerender} = await start(Screen);
        click('New issue in Todo');
        type('New issue title', 'First');
        fireEvent.keyDown(title(), {key: 'Enter'});
        rerender(<Screen project={project('p2')}/>);
        await flush();
        click('New issue in Todo');
        type('New issue title', 'Other project');
        await act(async () => calls[0].resolve(issue('i1')));
        expect(screen.queryByLabelText('New issue title')).toHaveProperty('value', 'Other project');
    });
});
