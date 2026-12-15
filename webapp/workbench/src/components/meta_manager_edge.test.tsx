// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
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

const proj = (id: string, name: string): Project => ({id, team_id: 't', identifier: id.toUpperCase(), name, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const project = proj('p', 'Tasks');
const projectB = proj('q', 'Other');
const lbl = (id: string, name: string, extra: Partial<Label> = {}): Label => ({id, team_id: 't', name, color: '#377ae6', created_by: 'u', create_at: 1, update_at: 1, ...extra});
const ms = (id: string, name: string, extra: Partial<Milestone> = {}): Milestone => ({id, project_id: 'p', name, start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: 1, ...extra});
const comp = (id: string, name: string, projectId = 'p'): Component => ({id, project_id: projectId, name, created_by: 'u', create_at: 1, update_at: 1});
const issue = (id: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'p', number: 1, title: id, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});

const DAY = 86400000;

// A promise the test resolves or rejects by hand, to hold a request in flight.
function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    dispatch({type: 'labelsLoaded', teamId: 't', labels: [lbl('l1', 'bug'), lbl('l2', 'chore')]});
    dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [ms('m1', 'v1', {start_at: 10 * DAY, target_at: 20 * DAY})], components: [comp('c1', 'api')]});
    dispatch({type: 'projectMetaLoaded', projectId: 'q', milestones: [ms('mq', 'q-milestone', {project_id: 'q'})], components: [comp('cq', 'q-comp', 'q')]});
});

const open = (onClose = jest.fn(), p = project) => {
    render(
        <MetaManager
            project={p}
            onClose={onClose}
        />,
    );
    return onClose;
};
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', {name}));
const nav = (projects = [project, projectB]) => render(
    <ProjectNav
        projects={projects}
        selectedId='p'
        onSelect={() => {}}
    />,
);
const GEAR = /^Manage labels, milestones and components for /;

describe('dateToMs and msToDate edge values', () => {
    test('1970-01-01 is 0 and collides with "empty" (finding)', () => {
        expect(dateToMs('1970-01-01')).toBe(0);
        expect(msToDate(dateToMs('1970-01-01'))).toBe('');
    });

    test('0001-01-01 gives negative ms and round trips', () => {
        const v = dateToMs('0001-01-01');
        expect(v).toBe(-62135596800000);
        expect(msToDate(v)).toBe('0001-01-01');
    });

    test('9999-12-31 round trips', () => {
        expect(dateToMs('9999-12-31')).toBe(253402214400000);
        expect(msToDate(253402214400000)).toBe('9999-12-31');
    });

    test('2026-02-29 (not a real date) rolls over to 2026-03-01 rather than failing', () => {
        expect(msToDate(dateToMs('2026-02-29'))).toBe('2026-03-01');
    });

    test('garbage gives NaN, and msToDate(NaN) is empty', () => {
        expect(dateToMs('not-a-date')).toBeNaN();
        expect(dateToMs(' ')).toBeNaN();
        expect(msToDate(NaN)).toBe('');
        expect(msToDate(0)).toBe('');
    });

    test('UTC midnight arithmetic is independent of the local timezone', () => {
        const saved = process.env.TZ; // eslint-disable-line no-process-env
        try {
            for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC', 'Asia/Kolkata']) {
                process.env.TZ = tz; // eslint-disable-line no-process-env
                expect(dateToMs('2026-03-08')).toBe(Date.UTC(2026, 2, 8));
                expect(dateToMs('2026-03-08') % DAY).toBe(0);
                expect(msToDate(Date.UTC(2026, 2, 8))).toBe('2026-03-08');
                expect(msToDate((Date.UTC(2026, 2, 8) + DAY) - 1)).toBe('2026-03-08');
            }
        } finally {
            if (saved === undefined) {
                delete process.env.TZ; // eslint-disable-line no-process-env
            } else {
                process.env.TZ = saved; // eslint-disable-line no-process-env
            }
        }
    });
});

describe('opening and closing', () => {
    test('every project row has a gear named after its project', () => {
        nav();
        const gears = screen.getAllByRole('button', {name: GEAR});
        expect(gears).toHaveLength(2);
        expect(new Set(gears.map((g) => g.getAttribute('aria-label'))).size).toBe(2);
    });

    test('opening for A, closing, then opening for B shows B milestones and focus returns each time', () => {
        nav();
        const [gearA, gearB] = screen.getAllByRole('button', {name: GEAR});
        fireEvent.click(gearA);
        expect(screen.getByRole('heading').textContent).toBe('Manage Tasks');
        tab('Milestones');
        expect(screen.getByText('v1')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Close'}));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(gearA);

        fireEvent.click(gearB);
        expect(screen.getByRole('heading').textContent).toBe('Manage Other');
        tab('Milestones');
        expect(screen.getByText('q-milestone')).toBeTruthy();
        expect(screen.queryByText('v1')).toBeNull();
        fireEvent.keyDown(document, {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(gearB);
    });

    test('the tab state resets to Labels on reopen', () => {
        nav();
        const [gearA] = screen.getAllByRole('button', {name: GEAR});
        fireEvent.click(gearA);
        tab('Components');
        fireEvent.keyDown(document, {key: 'Escape'});
        fireEvent.click(gearA);
        expect(screen.getByRole('tab', {name: 'Labels'}).getAttribute('aria-selected')).toBe('true');
    });

    test('the dialog has role=dialog and aria-modal=true', () => {
        open();
        const d = screen.getByRole('dialog');
        expect(d.getAttribute('aria-modal')).toBe('true');
    });

    test('a non-Escape key on the document does not close', () => {
        const onClose = open();
        fireEvent.keyDown(document, {key: 'Enter'});
        fireEvent.keyDown(document, {key: 'Esc'});
        expect(onClose).not.toHaveBeenCalled();
    });

    test('Esc while the delete confirm is open closes only the confirm', () => {
        const onClose = open();
        fireEvent.click(screen.getByRole('button', {name: 'Delete bug'}));
        expect(screen.getByText(/Delete bug\?/)).toBeTruthy();
        fireEvent.keyDown(screen.getByRole('button', {name: /^Confirm delete/}), {key: 'Escape'});
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.queryByText(/Delete bug\?/)).toBeNull();
        expect(screen.getByRole('button', {name: 'Delete bug'})).toBeTruthy();
        expect(mocked.deleteLabel).not.toHaveBeenCalled();
    });

    test('the document listener is removed on unmount', () => {
        const onClose = jest.fn();
        const {unmount} = render(
            <MetaManager
                project={project}
                onClose={onClose}
            />,
        );
        unmount();
        fireEvent.keyDown(document, {key: 'Escape'});
        expect(onClose).not.toHaveBeenCalled();
    });

    test('closing while a create is in flight: no React error, late success still reaches the store', async () => {
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const d = deferred<Label>();
            mocked.createLabel.mockReturnValue(d.promise);
            nav();
            fireEvent.click(screen.getAllByRole('button', {name: GEAR})[0]);
            fireEvent.change(screen.getByLabelText('New label name'), {target: {value: 'late'}});
            fireEvent.click(screen.getByRole('button', {name: 'Add label'}));
            expect(mocked.createLabel).toHaveBeenCalledTimes(1);
            fireEvent.keyDown(document, {key: 'Escape'});
            expect(screen.queryByRole('dialog')).toBeNull();
            await act(async () => {
                d.resolve(lbl('l9', 'late'));
                await d.promise;
            });
            expect(getState().labels.t.l9.name).toBe('late');
            expect(errSpy).not.toHaveBeenCalled();
        } finally {
            errSpy.mockRestore();
        }
    });
});

describe('create', () => {
    test('double-clicking Add sends exactly one create while the first is in flight', async () => {
        const d = deferred<Label>();
        mocked.createLabel.mockReturnValue(d.promise);
        open();
        fireEvent.change(screen.getByLabelText('New label name'), {target: {value: 'x'}});
        const add = screen.getByRole('button', {name: 'Add label'});
        fireEvent.click(add);
        fireEvent.click(add);
        fireEvent.submit(add.closest('form') as HTMLFormElement);
        expect(mocked.createLabel).toHaveBeenCalledTimes(1);
        expect((add as HTMLButtonElement).disabled).toBe(true);
        await act(async () => {
            d.resolve(lbl('lx', 'x'));
            await d.promise;
        });
        expect((add as HTMLButtonElement).disabled).toBe(false);
    });

    test('Enter in the name input submits (the input sits in the form with a submit button)', async () => {
        mocked.createComponent.mockResolvedValue(comp('c2', 'web'));
        open();
        tab('Components');
        const input = screen.getByLabelText('New component name');
        fireEvent.change(input, {target: {value: 'web'}});
        const form = input.closest('form') as HTMLFormElement;
        expect(form).not.toBeNull();
        expect(form.querySelector('button[type=submit]')).not.toBeNull();
        fireEvent.submit(form);
        await waitFor(() => expect(mocked.createComponent).toHaveBeenCalledWith('p', {name: 'web'}));
    });

    test('surrounding spaces are trimmed for every kind; a whitespace-only name is rejected', async () => {
        mocked.createMilestone.mockResolvedValue(ms('m2', 'v2'));
        open();
        tab('Milestones');
        fireEvent.change(screen.getByLabelText('New milestone name'), {target: {value: '   \t '}});
        fireEvent.click(screen.getByRole('button', {name: 'Add milestone'}));
        expect((await screen.findByRole('alert')).textContent).toBe('Name is required.');
        expect(mocked.createMilestone).not.toHaveBeenCalled();
        fireEvent.change(screen.getByLabelText('New milestone name'), {target: {value: '  v2  '}});
        fireEvent.click(screen.getByRole('button', {name: 'Add milestone'}));
        await waitFor(() => expect(mocked.createMilestone).toHaveBeenCalledWith('p', {name: 'v2', start_at: 0, target_at: 0}));
    });

    test('a failed create keeps the typed name and dates', async () => {
        mocked.createMilestone.mockRejectedValue(new Error('A milestone with that name already exists.'));
        open();
        tab('Milestones');
        fireEvent.change(screen.getByLabelText('New milestone name'), {target: {value: 'v1'}});
        fireEvent.change(screen.getByLabelText('New milestone start date'), {target: {value: '2026-01-01'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add milestone'}));
        expect((await screen.findByRole('alert')).textContent).toBe('A milestone with that name already exists.');
        expect((screen.getByLabelText('New milestone name') as HTMLInputElement).value).toBe('v1');
        expect((screen.getByLabelText('New milestone start date') as HTMLInputElement).value).toBe('2026-01-01');
        expect((screen.getByRole('button', {name: 'Add milestone'}) as HTMLButtonElement).disabled).toBe(false);
    });

    test('a non-Error rejection shows the generic message', async () => {
        mocked.createLabel.mockRejectedValue('boom');
        open();
        fireEvent.change(screen.getByLabelText('New label name'), {target: {value: 'x'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add label'}));
        expect((await screen.findByRole('alert')).textContent).toBe('Could not save the change.');
    });

    test.each(['0001-01-01', '1970-01-01'])('a start date of %s is blocked client-side and nothing is sent', async (date) => {
        open();
        tab('Milestones');
        fireEvent.change(screen.getByLabelText('New milestone name'), {target: {value: 'old'}});
        fireEvent.change(screen.getByLabelText('New milestone start date'), {target: {value: date}});
        fireEvent.click(screen.getByRole('button', {name: 'Add milestone'}));
        expect((await screen.findByRole('alert')).textContent).toBe('Pick a date on or after 1970-01-02');
        expect(mocked.createMilestone).not.toHaveBeenCalled();
    });

    test('start one day after target is blocked; target only (start empty) is allowed', async () => {
        mocked.createMilestone.mockResolvedValue(ms('m2', 'v2'));
        open();
        tab('Milestones');
        fireEvent.change(screen.getByLabelText('New milestone name'), {target: {value: 'v2'}});
        fireEvent.change(screen.getByLabelText('New milestone start date'), {target: {value: '2026-05-02'}});
        fireEvent.change(screen.getByLabelText('New milestone target date'), {target: {value: '2026-05-01'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add milestone'}));
        expect((await screen.findByRole('alert')).textContent).toBe('Start date must not be after the target date.');
        expect(mocked.createMilestone).not.toHaveBeenCalled();
        fireEvent.change(screen.getByLabelText('New milestone start date'), {target: {value: ''}});
        fireEvent.click(screen.getByRole('button', {name: 'Add milestone'}));
        await waitFor(() => expect(mocked.createMilestone).toHaveBeenCalledWith('p', {name: 'v2', start_at: 0, target_at: Date.UTC(2026, 4, 1)}));
    });

    test('switching tabs clears the typed name', () => {
        open();
        fireEvent.change(screen.getByLabelText('New label name'), {target: {value: 'draft'}});
        tab('Components');
        expect((screen.getByLabelText('New component name') as HTMLInputElement).value).toBe('');
    });
});

describe('rename', () => {
    test('a 409 shows inline; the edit stays open with the typed value', async () => {
        mocked.patchLabel.mockRejectedValue(new Error('A label with that name already exists.'));
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Rename bug'}));
        const input = screen.getByLabelText('Rename bug');
        fireEvent.change(input, {target: {value: 'chore'}});
        fireEvent.keyDown(input, {key: 'Enter'});
        expect((await screen.findByRole('alert')).textContent).toBe('A label with that name already exists.');
        expect(mocked.patchLabel).toHaveBeenCalledWith('l1', {name: 'chore'});
        expect((screen.getByRole('textbox', {name: 'Rename bug'}) as HTMLInputElement).value).toBe('chore');
        expect(getState().labels.t.l1.name).toBe('bug');
    });

    test('a rename sends the trimmed name; surrounding spaces only (same name) sends nothing', () => {
        mocked.patchLabel.mockResolvedValue(lbl('l1', 'bugs'));
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Rename bug'}));
        let input = screen.getByLabelText('Rename bug');
        fireEvent.change(input, {target: {value: '  bug  '}});
        fireEvent.keyDown(input, {key: 'Enter'});
        expect(mocked.patchLabel).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', {name: 'Rename bug'}));
        input = screen.getByLabelText('Rename bug');
        fireEvent.change(input, {target: {value: ' bugs '}});
        fireEvent.keyDown(input, {key: 'Enter'});
        expect(mocked.patchLabel).toHaveBeenCalledWith('l1', {name: 'bugs'});
    });

    test('blur cancels the rename without sending', () => {
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Rename bug'}));
        const input = screen.getByLabelText('Rename bug');
        fireEvent.change(input, {target: {value: 'changed'}});
        fireEvent.blur(input);
        expect(mocked.patchLabel).not.toHaveBeenCalled();
        expect(screen.getByRole('button', {name: 'Rename bug'})).toBeTruthy();
    });

    test('reopening the rename after Esc starts from the current name, not the cancelled draft', () => {
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Rename bug'}));
        fireEvent.change(screen.getByLabelText('Rename bug'), {target: {value: 'zzz'}});
        fireEvent.keyDown(screen.getByLabelText('Rename bug'), {key: 'Escape'});
        fireEvent.click(screen.getByRole('button', {name: 'Rename bug'}));
        expect((screen.getByLabelText('Rename bug') as HTMLInputElement).value).toBe('bug');
    });

    test('renaming one item while another rename is in flight: both land in the store', async () => {
        const first = deferred<Label>();
        mocked.patchLabel.mockImplementation((id) => (id === 'l1' ? first.promise : Promise.resolve(lbl('l2', 'chores'))));
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Rename bug'}));
        fireEvent.change(screen.getByLabelText('Rename bug'), {target: {value: 'bugs'}});
        fireEvent.keyDown(screen.getByLabelText('Rename bug'), {key: 'Enter'});
        fireEvent.click(screen.getByRole('button', {name: 'Rename chore'}));
        fireEvent.change(screen.getByLabelText('Rename chore'), {target: {value: 'chores'}});
        fireEvent.keyDown(screen.getByLabelText('Rename chore'), {key: 'Enter'});
        await waitFor(() => expect(getState().labels.t.l2.name).toBe('chores'));
        expect(getState().labels.t.l1.name).toBe('bug');
        await act(async () => {
            first.resolve(lbl('l1', 'bugs'));
            await first.promise;
        });
        expect(getState().labels.t.l1.name).toBe('bugs');
        expect(screen.getByRole('button', {name: 'Rename bugs'})).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Rename chores'})).toBeTruthy();
    });
});

describe('label colour', () => {
    test('blur without a change sends nothing', () => {
        open();
        fireEvent.blur(screen.getByLabelText('Color of bug'));
        expect(mocked.patchLabel).not.toHaveBeenCalled();
    });

    test('an invalid stored colour renders without crashing; a mere focus+blur patches nothing', () => {
        dispatch({type: 'labelUpserted', label: lbl('l3', 'weird', {color: 'not-a-colour'})});
        mocked.patchLabel.mockResolvedValue(lbl('l3', 'weird', {color: '#000000'}));
        open();
        const swatch = screen.getByLabelText('Color of weird') as HTMLInputElement;
        expect(swatch.value).toBe('#000000');
        fireEvent.blur(swatch);
        expect(mocked.patchLabel).not.toHaveBeenCalled();
    });

    test('an upper-case stored colour: a mere blur patches nothing, a real change patches it', async () => {
        dispatch({type: 'labelUpserted', label: lbl('l4', 'upper', {color: '#FF0000'})});
        mocked.patchLabel.mockResolvedValue(lbl('l4', 'upper', {color: '#ff0000'}));
        open();
        const swatch = screen.getByLabelText('Color of upper');
        fireEvent.blur(swatch);
        expect(mocked.patchLabel).not.toHaveBeenCalled();
        fireEvent.change(swatch, {target: {value: '#00ff00'}});
        fireEvent.blur(swatch);
        await waitFor(() => expect(mocked.patchLabel).toHaveBeenCalledWith('l4', {color: '#00ff00'}));
    });
});

describe('milestone date edits', () => {
    test('blur that makes start > target is blocked and the original value is restored', () => {
        open();
        tab('Milestones');
        const start = screen.getByLabelText('Start date of v1') as HTMLInputElement;
        expect(start.value).toBe(msToDate(10 * DAY));
        fireEvent.change(start, {target: {value: msToDate(25 * DAY)}});
        fireEvent.blur(start);
        expect(mocked.patchMilestone).not.toHaveBeenCalled();
        expect(screen.getByRole('alert').textContent).toBe('Start date must not be after the target date.');
        expect(start.value).toBe(msToDate(10 * DAY));
    });

    test('clearing a date sends 0 for it and keeps the other date', async () => {
        mocked.patchMilestone.mockResolvedValue(ms('m1', 'v1', {start_at: 0, target_at: 20 * DAY}));
        open();
        tab('Milestones');
        const start = screen.getByLabelText('Start date of v1');
        fireEvent.change(start, {target: {value: ''}});
        fireEvent.blur(start);
        await waitFor(() => expect(mocked.patchMilestone).toHaveBeenCalledWith('m1', {start_at: 0, target_at: 20 * DAY}));
    });

    test('a blur with the same date sends nothing', () => {
        open();
        tab('Milestones');
        fireEvent.blur(screen.getByLabelText('Target date of v1'));
        expect(mocked.patchMilestone).not.toHaveBeenCalled();
    });

    test('a server error on a date patch shows inline and keeps the stored dates', async () => {
        mocked.patchMilestone.mockRejectedValue(new Error('bad dates'));
        open();
        tab('Milestones');
        const target = screen.getByLabelText('Target date of v1');
        fireEvent.change(target, {target: {value: msToDate(30 * DAY)}});
        fireEvent.blur(target);
        expect((await screen.findByRole('alert')).textContent).toBe('bad dates');
        expect(getState().milestones.p.m1.target_at).toBe(20 * DAY);
    });
});

describe('delete', () => {
    test('a label counts issues team-wide (all loaded projects); a milestone counts only this project', () => {
        dispatch({
            type: 'issuesLoaded',
            issues: [
                issue('i1', {label_ids: ['l1'], milestone_id: 'm1'}),
                issue('i2', {project_id: 'q', label_ids: ['l1'], milestone_id: 'm1'}),
            ],
        });
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Delete bug'}));
        expect(screen.getByText('Delete bug? It will be removed from 2 issues.')).toBeTruthy();
        tab('Milestones');
        fireEvent.click(screen.getByRole('button', {name: 'Delete v1'}));
        expect(screen.getByText('Delete v1? It will be removed from 1 issue.')).toBeTruthy();
    });

    test('zero issues uses the plural form', () => {
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Delete chore'}));
        expect(screen.getByText('Delete chore? It will be removed from 0 issues.')).toBeTruthy();
    });

    test('an issue deleted locally (tombstoned) is not counted', () => {
        dispatch({type: 'issuesLoaded', issues: [issue('i1', {label_ids: ['l1']}), issue('i2', {label_ids: ['l1']})]});
        dispatch({type: 'issueDeleted', issueId: 'i2'});
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Delete bug'}));
        expect(screen.getByText('Delete bug? It will be removed from 1 issue.')).toBeTruthy();
    });

    test('an issue with delete_at set is not counted', () => {
        dispatch({type: 'issuesLoaded', issues: [issue('i1', {label_ids: ['l1']}), issue('i2', {label_ids: ['l1'], delete_at: 5})]});
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Delete bug'}));
        expect(screen.getByText('Delete bug? It will be removed from 1 issue.')).toBeTruthy();
    });

    test('Cancel at the confirm step sends nothing for a milestone or component', () => {
        open();
        tab('Milestones');
        fireEvent.click(screen.getByRole('button', {name: 'Delete v1'}));
        fireEvent.click(screen.getByRole('button', {name: /^Cancel delete/}));
        tab('Components');
        fireEvent.click(screen.getByRole('button', {name: 'Delete api'}));
        fireEvent.click(screen.getByRole('button', {name: /^Cancel delete/}));
        expect(mocked.deleteMilestone).not.toHaveBeenCalled();
        expect(mocked.deleteComponent).not.toHaveBeenCalled();
        expect(getState().components.p.c1).toBeTruthy();
    });

    test('the item is removed via ws while its confirm is open: no crash, the confirm goes away', () => {
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Delete bug'}));
        expect(screen.getByText(/Delete bug\?/)).toBeTruthy();
        act(() => dispatch({type: 'labelDeleted', id: 'l1', teamId: 't'}));
        expect(screen.queryByText(/Delete bug\?/)).toBeNull();
        expect(screen.queryByRole('button', {name: /^Confirm delete/})).toBeNull();
        expect(screen.getByRole('button', {name: 'Rename chore'})).toBeTruthy();
        expect(mocked.deleteLabel).not.toHaveBeenCalled();
    });

    test('a 404 on delete counts as success: the item is removed, issues cleared, no error', async () => {
        dispatch({type: 'issuesLoaded', issues: [issue('i1', {milestone_id: 'm1'})]});
        mocked.deleteMilestone.mockRejectedValue(new client.ApiError('not found', 404));
        open();
        tab('Milestones');
        fireEvent.click(screen.getByRole('button', {name: 'Delete v1'}));
        fireEvent.click(screen.getByRole('button', {name: /^Confirm delete/}));
        await waitFor(() => expect(getState().milestones.p.m1).toBeUndefined());
        expect(getState().issues[0].milestone_id).toBe('');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByRole('button', {name: /^Confirm delete/})).toBeNull();
    });

    test('any other delete error shows inline and keeps the item in the store', async () => {
        mocked.deleteMilestone.mockRejectedValue(new Error('not found'));
        open();
        tab('Milestones');
        fireEvent.click(screen.getByRole('button', {name: 'Delete v1'}));
        fireEvent.click(screen.getByRole('button', {name: /^Confirm delete/}));
        expect((await screen.findByRole('alert')).textContent).toBe('not found');
        expect(getState().milestones.p.m1).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Rename v1'})).toBeTruthy();
    });

    test('a successful component delete clears it from the store and the list', async () => {
        dispatch({type: 'issuesLoaded', issues: [issue('i1', {component_id: 'c1'})]});
        mocked.deleteComponent.mockResolvedValue(undefined);
        open();
        tab('Components');
        fireEvent.click(screen.getByRole('button', {name: 'Delete api'}));
        fireEvent.click(screen.getByRole('button', {name: /^Confirm delete/}));
        await waitFor(() => expect(getState().components.p.c1).toBeUndefined());
        expect(getState().issues.find((i) => i.id === 'i1')?.component_id).toBe('');
        expect(screen.queryByRole('button', {name: 'Rename api'})).toBeNull();
    });
});

describe('errors and tabs', () => {
    test('a successful request clears an earlier error', async () => {
        mocked.createLabel.mockRejectedValueOnce(new Error('first fails')).mockResolvedValueOnce(lbl('l9', 'ok'));
        open();
        fireEvent.change(screen.getByLabelText('New label name'), {target: {value: 'ok'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add label'}));
        await screen.findByRole('alert');
        fireEvent.click(screen.getByRole('button', {name: 'Add label'}));
        await waitFor(() => expect(getState().labels.t.l9).toBeTruthy());
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a client validation error is cleared by switching tabs', async () => {
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Add label'}));
        await screen.findByRole('alert');
        tab('Milestones');
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('accessibility', () => {
    test('tabs carry role=tab, aria-selected follows the active tab, inside a tablist', () => {
        open();
        expect(screen.getByRole('tablist')).toBeTruthy();
        const sel = () => screen.getAllByRole('tab').map((t) => t.getAttribute('aria-selected'));
        expect(sel()).toEqual(['true', 'false', 'false']);
        tab('Components');
        expect(sel()).toEqual(['false', 'false', 'true']);
        expect(screen.getByRole('tabpanel')).toBeTruthy();
    });

    test('each item has delete and rename controls named after the item', () => {
        open();
        expect(screen.getByRole('button', {name: 'Delete bug'})).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Delete chore'})).toBeTruthy();
        const renameBtn = screen.getByRole('button', {name: 'Rename bug'});
        expect(renameBtn.getAttribute('title')).toBe('Click to rename');
        fireEvent.click(renameBtn);
        expect(screen.getByRole('textbox', {name: 'Rename bug'})).toBeTruthy();
    });

    test('the confirm buttons do not name the item (finding)', () => {
        open();
        fireEvent.click(screen.getByRole('button', {name: 'Delete bug'}));
        expect(screen.getByRole('button', {name: /^Confirm delete/})).toBeTruthy();
        expect(screen.getByRole('button', {name: /^Cancel delete/})).toBeTruthy();
    });
});

describe('inputs', () => {
    test('HTML in names renders as text', () => {
        dispatch({type: 'labelUpserted', label: lbl('l5', '<b>bold</b><img src=x onerror=alert(1)>')});
        open();
        expect(screen.getByRole('button', {name: 'Rename <b>bold</b><img src=x onerror=alert(1)>'})).toBeTruthy();
        const dialog = screen.getByRole('dialog');
        expect(dialog.querySelector('b')).toBeNull();
        expect(dialog.querySelector('img')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Delete <b>bold</b><img src=x onerror=alert(1)>'}));
        expect(screen.getByText('Delete <b>bold</b><img src=x onerror=alert(1)>? It will be removed from 0 issues.')).toBeTruthy();
    });
});
