// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import MetaManager, {dateToMs, msToDate} from './meta_manager';
import ProjectNav from './project_nav';

import * as client from '../client';
import {dispatch, getState, resetState} from '../store';
import type {Component, Issue, Label, Milestone, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    createLabel: jest.fn(),
    patchLabel: jest.fn(),
    deleteLabel: jest.fn(),
    createMilestone: jest.fn(),
    patchMilestone: jest.fn(),
    deleteMilestone: jest.fn(),
    createComponent: jest.fn(),
    patchComponent: jest.fn(),
    deleteComponent: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const lbl = (id: string, name: string, team = 't'): Label => ({id, team_id: team, name, color: '#377ae6', created_by: 'u', create_at: 1, update_at: 1});
const ms = (id: string, name: string, extra: Partial<Milestone> = {}): Milestone => ({id, project_id: 'p', name, start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: 1, ...extra});
const comp = (id: string, name: string, projectId = 'p'): Component => ({id, project_id: projectId, name, created_by: 'u', create_at: 1, update_at: 1});
const issue = (id: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'p', number: 1, title: id, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    dispatch({type: 'labelsLoaded', teamId: 't', labels: [lbl('l1', 'bug')]});
    dispatch({type: 'labelsLoaded', teamId: 'u', labels: [lbl('lx', 'other-team', 'u')]});
    dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m1', 'v1')], components: [comp('c1', 'api')]});
    dispatch({type: 'projectMetaLoaded', projectId: 'q', milestones: [ms('mq', 'other-project', {project_id: 'q'})], components: [comp('cq', 'other-comp', 'q')]});
    dispatch({type: 'issuesLoaded', issues: [issue('i1', {label_ids: ['l1'], milestone_id: 'm1', component_id: 'c1'}), issue('i2', {label_ids: ['l1']})]});
});

const open = (onClose = jest.fn()) => {
    render(
        <MetaManager
            project={project}
            onClose={onClose}
        />,
    );
    return onClose;
};
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', {name}));
const alert = () => screen.findByRole('alert');

describe('opening and closing', () => {
    test('the nav row button opens the dialog, Esc closes it and focus returns to the opener', () => {
        render(
            <ProjectNav
                projects={[project]}
                selectedId='p'
                onSelect={() => {}}
            />,
        );
        const button = screen.getByRole('button', {name: 'Manage labels, milestones and components for Tasks'});
        button.focus();
        fireEvent.click(button);
        expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBe('true');
        fireEvent.keyDown(document.activeElement as Element, {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(button);
    });

    test('the Close button closes', () => {
        const onClose = open();
        fireEvent.click(screen.getByRole('button', {name: 'Close'}));
        expect(onClose).toHaveBeenCalled();
    });

    test('focus starts on the first tab and the three tabs exist', () => {
        open();
        expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Labels', 'Milestones', 'Components']);
        expect(document.activeElement).toBe(screen.getAllByRole('tab')[0]);
    });
});

describe('scoping', () => {
    test('labels are the team labels, milestones and components the project ones', () => {
        open();
        expect(screen.getByText('bug')).toBeTruthy();
        expect(screen.queryByText('other-team')).toBeNull();
        tab('Milestones');
        expect(screen.getByText('v1')).toBeTruthy();
        expect(screen.queryByText('other-project')).toBeNull();
        tab('Components');
        expect(screen.getByText('api')).toBeTruthy();
        expect(screen.queryByText('other-comp')).toBeNull();
    });
});

describe('labels', () => {
    test('create sends team id, trimmed name and the default colour, then upserts', async () => {
        mocked.createLabel.mockResolvedValue(lbl('l2', 'feature'));
        open();
        fireEvent.change(screen.getByLabelText('New label name'), {target: {value: '  feature '}});
        fireEvent.click(screen.getByRole('button', {name: 'Add label'}));
        await waitFor(() => expect(mocked.createLabel).toHaveBeenCalledWith('t', {name: 'feature', color: '#377ae6'}));
        await waitFor(() => expect(getState().labels.t.l2.name).toBe('feature'));
        expect((screen.getByLabelText('New label name') as HTMLInputElement).value).toBe('');
    });

    test('a chosen colour is sent', async () => {
        mocked.createLabel.mockResolvedValue(lbl('l2', 'x'));
        open();
        fireEvent.change(screen.getByLabelText('New label name'), {target: {value: 'x'}});
        fireEvent.change(screen.getByLabelText('New label color'), {target: {value: '#ff0000'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add label'}));
        await waitFor(() => expect(mocked.createLabel).toHaveBeenCalledWith('t', {name: 'x', color: '#ff0000'}));
    });

    test('rename with Enter patches the name', async () => {
        mocked.patchLabel.mockResolvedValue({...lbl('l1', 'defect'), update_at: 2});
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Rename bug'}));
        const input = screen.getByLabelText('Rename bug');
        fireEvent.change(input, {target: {value: ' defect '}});
        fireEvent.keyDown(input, {key: 'Enter'});
        await waitFor(() => expect(mocked.patchLabel).toHaveBeenCalledWith('l1', {name: 'defect'}));
        await waitFor(() => expect(getState().labels.t.l1.name).toBe('defect'));
    });

    test('Esc cancels the rename and does not close the dialog', () => {
        const onClose = open();
        fireEvent.click(screen.getByRole('button', {name: 'Rename bug'}));
        const input = screen.getByLabelText('Rename bug');
        fireEvent.change(input, {target: {value: 'zzz'}});
        fireEvent.keyDown(input, {key: 'Escape'});
        expect(screen.queryByRole('textbox', {name: 'Rename bug'})).toBeNull();
        expect(screen.getByRole('button', {name: 'Rename bug'})).toBeTruthy();
        expect(mocked.patchLabel).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    test('an unchanged or blank rename sends nothing', () => {
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Rename bug'}));
        fireEvent.keyDown(screen.getByLabelText('Rename bug'), {key: 'Enter'});
        fireEvent.click(screen.getByRole('button', {name: 'Rename bug'}));
        const input = screen.getByLabelText('Rename bug');
        fireEvent.change(input, {target: {value: '   '}});
        fireEvent.keyDown(input, {key: 'Enter'});
        expect(mocked.patchLabel).not.toHaveBeenCalled();
    });

    test('changing the colour patches it on blur', async () => {
        mocked.patchLabel.mockResolvedValue({...lbl('l1', 'bug'), color: '#00ff00', update_at: 2});
        open();
        const c = screen.getByLabelText('Color of bug');
        fireEvent.change(c, {target: {value: '#00ff00'}});
        fireEvent.blur(c);
        await waitFor(() => expect(mocked.patchLabel).toHaveBeenCalledWith('l1', {color: '#00ff00'}));
        await waitFor(() => expect(getState().labels.t.l1.color).toBe('#00ff00'));
    });

    test('delete asks first, counts issues, then deletes and clears issues locally', async () => {
        mocked.deleteLabel.mockResolvedValue(undefined);
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Delete bug'}));
        expect(screen.getByText('Delete bug? It will be removed from 2 issues.')).toBeTruthy();
        expect(mocked.deleteLabel).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', {name: /^Confirm delete/}));
        await waitFor(() => expect(mocked.deleteLabel).toHaveBeenCalledWith('l1'));
        await waitFor(() => expect(getState().labels.t).toEqual({}));
        expect(getState().issues.every((i) => i.label_ids?.length === 0)).toBe(true);
    });

    test('Cancel in the confirm step keeps the label', () => {
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Delete bug'}));
        fireEvent.click(screen.getByRole('button', {name: /^Cancel delete/}));
        expect(mocked.deleteLabel).not.toHaveBeenCalled();
        expect(screen.getByRole('button', {name: 'Delete bug'})).toBeTruthy();
    });
});

describe('milestones', () => {
    test('create converts dates to UTC midnight ms', async () => {
        mocked.createMilestone.mockResolvedValue(ms('m2', 'v2', {start_at: Date.UTC(2026, 0, 5), target_at: Date.UTC(2026, 1, 1)}));
        open();
        tab('Milestones');
        fireEvent.change(screen.getByLabelText('New milestone name'), {target: {value: 'v2'}});
        fireEvent.change(screen.getByLabelText('New milestone start date'), {target: {value: '2026-01-05'}});
        fireEvent.change(screen.getByLabelText('New milestone target date'), {target: {value: '2026-02-01'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add milestone'}));
        await waitFor(() => expect(mocked.createMilestone).toHaveBeenCalledWith('p', {name: 'v2', start_at: Date.UTC(2026, 0, 5), target_at: Date.UTC(2026, 1, 1)}));
        await waitFor(() => expect(getState().milestones.p.m2.name).toBe('v2'));
    });

    test('empty dates are sent as 0', async () => {
        mocked.createMilestone.mockResolvedValue(ms('m2', 'v2'));
        open();
        tab('Milestones');
        fireEvent.change(screen.getByLabelText('New milestone name'), {target: {value: 'v2'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add milestone'}));
        await waitFor(() => expect(mocked.createMilestone).toHaveBeenCalledWith('p', {name: 'v2', start_at: 0, target_at: 0}));
    });

    test('start after target is blocked client-side', () => {
        open();
        tab('Milestones');
        fireEvent.change(screen.getByLabelText('New milestone name'), {target: {value: 'v2'}});
        fireEvent.change(screen.getByLabelText('New milestone start date'), {target: {value: '2026-03-01'}});
        fireEvent.change(screen.getByLabelText('New milestone target date'), {target: {value: '2026-02-01'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add milestone'}));
        expect(screen.getByRole('alert').textContent).toMatch(/Start date must not be after/);
        expect(mocked.createMilestone).not.toHaveBeenCalled();
    });

    test('the same start and target day is allowed', async () => {
        mocked.createMilestone.mockResolvedValue(ms('m2', 'v2'));
        open();
        tab('Milestones');
        fireEvent.change(screen.getByLabelText('New milestone name'), {target: {value: 'v2'}});
        fireEvent.change(screen.getByLabelText('New milestone start date'), {target: {value: '2026-03-01'}});
        fireEvent.change(screen.getByLabelText('New milestone target date'), {target: {value: '2026-03-01'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add milestone'}));
        await waitFor(() => expect(mocked.createMilestone).toHaveBeenCalled());
    });

    test('editing a date patches both dates; an invalid order is blocked', async () => {
        mocked.patchMilestone.mockResolvedValue(ms('m1', 'v1', {target_at: Date.UTC(2026, 5, 1), update_at: 2}));
        open();
        tab('Milestones');
        const target = screen.getByLabelText('Target date of v1');
        fireEvent.change(target, {target: {value: '2026-06-01'}});
        fireEvent.blur(target);
        await waitFor(() => expect(mocked.patchMilestone).toHaveBeenCalledWith('m1', {start_at: 0, target_at: Date.UTC(2026, 5, 1)}));
        await waitFor(() => expect(getState().milestones.p.m1.target_at).toBe(Date.UTC(2026, 5, 1)));
        mocked.patchMilestone.mockClear();
        const start = screen.getByLabelText('Start date of v1');
        fireEvent.change(start, {target: {value: '2026-07-01'}});
        fireEvent.blur(start);
        expect((await alert()).textContent).toMatch(/Start date must not be after/);
        expect(mocked.patchMilestone).not.toHaveBeenCalled();
    });

    test('rename and delete (counting issues of the milestone)', async () => {
        mocked.patchMilestone.mockResolvedValue(ms('m1', 'v1.1', {update_at: 2}));
        mocked.deleteMilestone.mockResolvedValue(undefined);
        open();
        tab('Milestones');
        fireEvent.click(screen.getByRole('button', {name: 'Rename v1'}));
        const input = screen.getByLabelText('Rename v1');
        fireEvent.change(input, {target: {value: 'v1.1'}});
        fireEvent.keyDown(input, {key: 'Enter'});
        await waitFor(() => expect(mocked.patchMilestone).toHaveBeenCalledWith('m1', {name: 'v1.1'}));
        fireEvent.click(await screen.findByRole('button', {name: 'Delete v1.1'}));
        expect(screen.getByText('Delete v1.1? It will be removed from 1 issue.')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: /^Confirm delete/}));
        await waitFor(() => expect(mocked.deleteMilestone).toHaveBeenCalledWith('m1'));
        await waitFor(() => expect(getState().milestones.p).toEqual({}));
        expect(getState().issues.find((i) => i.id === 'i1')?.milestone_id).toBe('');
    });
});

describe('date lower bound', () => {
    test('editing a date to before 1970-01-02, or the 1970-01-01 epoch day, is blocked and restored', async () => {
        open();
        tab('Milestones');
        const target = screen.getByLabelText('Target date of v1') as HTMLInputElement;
        fireEvent.change(target, {target: {value: '1969-12-31'}});
        fireEvent.blur(target);
        expect((await alert()).textContent).toBe('Pick a date on or after 1970-01-02');
        expect(target.value).toBe('');
        fireEvent.change(target, {target: {value: '1970-01-01'}});
        fireEvent.blur(target);
        expect(screen.getByRole('alert').textContent).toBe('Pick a date on or after 1970-01-02');
        expect(target.value).toBe('');
        expect(mocked.patchMilestone).not.toHaveBeenCalled();
    });
});

describe('delete confirm keyboard and 404', () => {
    test('Esc closes only the confirm, and a 404 delete counts as success', async () => {
        mocked.deleteComponent.mockRejectedValue(new client.ApiError('gone', 404));
        const onClose = open();
        tab('Components');
        fireEvent.click(screen.getByRole('button', {name: 'Delete api'}));
        fireEvent.keyDown(screen.getByRole('button', {name: 'Cancel delete api'}), {key: 'Escape'});
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', {name: /^Confirm delete/})).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Delete api'}));
        fireEvent.click(screen.getByRole('button', {name: 'Confirm delete api'}));
        await waitFor(() => expect(getState().components.p).toEqual({}));
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('components', () => {
    test('create, rename and delete', async () => {
        mocked.createComponent.mockResolvedValue(comp('c2', 'ui'));
        mocked.patchComponent.mockResolvedValue({...comp('c2', 'web'), update_at: 2});
        mocked.deleteComponent.mockResolvedValue(undefined);
        open();
        tab('Components');
        fireEvent.change(screen.getByLabelText('New component name'), {target: {value: 'ui'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add component'}));
        await waitFor(() => expect(mocked.createComponent).toHaveBeenCalledWith('p', {name: 'ui'}));
        fireEvent.click(await screen.findByRole('button', {name: 'Rename ui'}));
        const input = screen.getByLabelText('Rename ui');
        fireEvent.change(input, {target: {value: 'web'}});
        fireEvent.keyDown(input, {key: 'Enter'});
        await waitFor(() => expect(mocked.patchComponent).toHaveBeenCalledWith('c2', {name: 'web'}));
        fireEvent.click(await screen.findByRole('button', {name: 'Delete web'}));
        fireEvent.click(screen.getByRole('button', {name: /^Confirm delete/}));
        await waitFor(() => expect(mocked.deleteComponent).toHaveBeenCalledWith('c2'));
        await waitFor(() => expect(getState().components.p.c2).toBeUndefined());
    });
});

describe('validation and errors', () => {
    test('a blank name is rejected client-side on every tab', () => {
        open();
        for (const t of ['Labels', 'Milestones', 'Components']) {
            tab(t);
            fireEvent.change(screen.getByLabelText(/^New .* name$/), {target: {value: '   '}});
            fireEvent.click(screen.getByRole('button', {name: /^Add /}));
            expect(within(screen.getByRole('tabpanel')).getByRole('alert').textContent).toBe('Name is required.');
        }
        expect(mocked.createLabel).not.toHaveBeenCalled();
        expect(mocked.createMilestone).not.toHaveBeenCalled();
        expect(mocked.createComponent).not.toHaveBeenCalled();
    });

    test('a 409 duplicate shows inline, keeps the name, and changes no state', async () => {
        mocked.createLabel.mockRejectedValue(new client.ApiError('label name already exists', 409));
        open();
        fireEvent.change(screen.getByLabelText('New label name'), {target: {value: 'bug'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add label'}));
        expect((await alert()).textContent).toBe('label name already exists');
        expect((screen.getByLabelText('New label name') as HTMLInputElement).value).toBe('bug');
        expect(Object.keys(getState().labels.t)).toEqual(['l1']);
    });

    test('a server error on rename or delete shows inline and keeps the item', async () => {
        mocked.patchComponent.mockRejectedValue(new client.ApiError('bad name', 400));
        mocked.deleteComponent.mockRejectedValue(new client.ApiError('forbidden', 403));
        open();
        tab('Components');
        fireEvent.click(screen.getByRole('button', {name: 'Rename api'}));
        const input = screen.getByLabelText('Rename api');
        fireEvent.change(input, {target: {value: 'x'}});
        fireEvent.keyDown(input, {key: 'Enter'});
        expect((await alert()).textContent).toBe('bad name');
        fireEvent.click(screen.getByRole('button', {name: 'Delete api'}));
        fireEvent.click(screen.getByRole('button', {name: /^Confirm delete/}));
        await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('forbidden'));
        expect(getState().components.p.c1.name).toBe('api');
    });

    test('switching tabs clears the error', async () => {
        mocked.createComponent.mockRejectedValue(new Error('boom'));
        open();
        tab('Components');
        fireEvent.change(screen.getByLabelText('New component name'), {target: {value: 'x'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add component'}));
        await alert();
        tab('Labels');
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('date helpers', () => {
    test('dateToMs is UTC midnight and empty is 0', () => {
        expect(dateToMs('2026-01-05')).toBe(Date.UTC(2026, 0, 5));
        expect(dateToMs('')).toBe(0);
    });

    test('msToDate round trips and 0 is empty', () => {
        expect(msToDate(Date.UTC(2026, 11, 31))).toBe('2026-12-31');
        expect(msToDate(0)).toBe('');
        expect(dateToMs(msToDate(Date.UTC(2030, 5, 15)))).toBe(Date.UTC(2030, 5, 15));
    });
});
