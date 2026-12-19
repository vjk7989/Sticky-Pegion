// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import PipelineBoard from './pipeline_board';

import * as contacts from '../contacts_store';
import * as rec from '../recruiting_store';
import type {Application, Vacancy} from '../types';

jest.mock('../recruiting_store', () => ({
    useRecruiting: jest.fn(),
    moveApplication: jest.fn(),
    addApplication: jest.fn(),
    editApplication: jest.fn(),
    removeApplication: jest.fn(),
    applicationColumns: jest.requireActual('../recruiting_store').applicationColumns,
}));
jest.mock('../contacts_store', () => ({useContacts: jest.fn()}));
const mRec = rec as jest.Mocked<typeof rec>;

const stage = (id: string, vacancyId: string, name: string, position: number) => ({id, vacancy_id: vacancyId, name, position});
const mkVacancy = (id: string, title: string, stages: Array<ReturnType<typeof stage>>, over: Partial<Vacancy> = {}): Vacancy => ({id, team_id: 't', title, department_id: '', hiring_manager_id: '', status: 'open', created_by: 'u', create_at: 1, update_at: 1, stages, ...over} as Vacancy);

// Stages deliberately listed out of position order.
const dev = mkVacancy('v1', 'Developer', [stage('s3', 'v1', 'Offer', 2), stage('s1', 'v1', 'Applied', 0), stage('s2', 'v1', 'Interview', 1)]);
const ops = mkVacancy('v2', 'Ops', [stage('o2', 'v2', 'Final', 1), stage('o1', 'v2', 'Screening', 0)], {status: 'closed'});
const app = (id: string, cand: string, over: Partial<Application> = {}): Application => ({id, team_id: 't', vacancy_id: 'v1', stage_id: 's1', candidate_id: cand, status: 'active', created_by: 'u', create_at: 1, update_at: 1, ...over});

const CONTACTS = [
    {id: 'p1', kind: 'person', name: 'Ann'},
    {id: 'p2', kind: 'person', name: 'Bob'},
    {id: 'p3', kind: 'person', name: 'Cid'},
    {id: 'o1', kind: 'organization', name: 'Acme'},
];

let vacNow: Vacancy[] = [];
let appsNow: Application[] = [];
let contactsNow: unknown[] = CONTACTS;

const ui = (teamId = 't') => <PipelineBoard teamId={teamId}/>;

const show = (vacancies: Vacancy[], applications: Application[], cs: unknown[] = CONTACTS) => {
    vacNow = vacancies;
    appsNow = applications;
    contactsNow = cs;
    mRec.useRecruiting.mockImplementation(() => ({teamId: 't', vacancies: vacNow, applications: appsNow, loading: false, error: ''}));
    (contacts.useContacts as jest.Mock).mockImplementation(() => ({contacts: contactsNow, loading: false}));
    return render(ui());
};

const columnNames = () => screen.getAllByRole('region').map((s) => s.getAttribute('aria-label'));
const column = (name: string) => screen.getByRole('region', {name});
const card = (name: string) => screen.getAllByText(name).map((e) => e.closest('button')).find((b) => b && b.getAttribute('draggable') === 'true') as HTMLElement;
const dialog = () => screen.getByRole('dialog');
const toolbarStatus = () => screen.getAllByLabelText('Status').find((e) => !dialog0()?.contains(e)) as HTMLSelectElement;
const dialog0 = () => screen.queryByRole('dialog');
const opts = (sel: HTMLElement) => Array.from((sel as HTMLSelectElement).options).map((o) => o.text);

const dt = () => {
    const data: Record<string, string> = {};
    return {setData: (k: string, v: string) => {
        data[k] = v;
    },
    getData: (k: string) => data[k] ?? '',
    types: ['application/x-wb-application']};
};

beforeEach(() => {
    jest.clearAllMocks();
    mRec.removeApplication.mockResolvedValue(undefined as never);
    mRec.addApplication.mockResolvedValue(undefined as never);
    mRec.editApplication.mockResolvedValue(undefined as never);
    mRec.moveApplication.mockResolvedValue(undefined as never);
});

describe('empty states', () => {
    test('exact text with no vacancies, and no toolbar', () => {
        show([], [app('a1', 'p1')]);
        expect(screen.getByText('No vacancies yet. Create one in the Vacancies tab.')).toBeTruthy();
        expect(screen.queryByLabelText('Vacancy')).toBeNull();
        expect(screen.queryByText('New application')).toBeNull();
        expect(screen.queryByText('Ann')).toBeNull();
    });

    test('board appears once a vacancy arrives, and empty state returns when it is gone', () => {
        const r = show([], []);
        vacNow = [dev];
        r.rerender(ui());
        expect(columnNames()).toEqual(['Applied', 'Interview', 'Offer']);
        vacNow = [];
        r.rerender(ui());
        expect(screen.getByText('No vacancies yet. Create one in the Vacancies tab.')).toBeTruthy();
    });

    test('a vacancy with zero stages renders no columns but keeps the toolbar', () => {
        show([mkVacancy('v9', 'Empty', [])], []);
        expect(screen.queryAllByRole('region')).toHaveLength(0);
        expect(screen.getByLabelText('Vacancy')).toBeTruthy();
    });
});

describe('toolbar', () => {
    test('vacancy select defaults to the first vacancy and labels closed ones', () => {
        show([dev, ops], []);
        const sel = screen.getByLabelText('Vacancy') as HTMLSelectElement;
        expect(sel.value).toBe('v1');
        expect(opts(sel)).toEqual(['Developer', 'Ops (closed)']);
    });

    test('a closed first vacancy is still the default', () => {
        show([ops, dev], []);
        expect((screen.getByLabelText('Vacancy') as HTMLSelectElement).value).toBe('v2');
        expect(columnNames()).toEqual(['Screening', 'Final']);
    });

    test('status filter options and Active default', () => {
        show([dev], []);
        const sel = toolbarStatus();
        expect(sel.value).toBe('active');
        expect(opts(sel)).toEqual(['Active', 'Hired', 'Rejected', 'All']);
        expect(screen.getByText('New application').closest('button')?.querySelector('.icon-plus')).toBeTruthy();
    });

    test('each status option filters cards', () => {
        show([dev], [app('a1', 'p1'), app('a2', 'p2', {status: 'hired'}), app('a3', 'p3', {status: 'rejected'})]);
        const visible = () => ['Ann', 'Bob', 'Cid'].filter((n) => screen.queryByText(n));
        expect(visible()).toEqual(['Ann']);
        fireEvent.change(toolbarStatus(), {target: {value: 'hired'}});
        expect(visible()).toEqual(['Bob']);
        fireEvent.change(toolbarStatus(), {target: {value: 'rejected'}});
        expect(visible()).toEqual(['Cid']);
        fireEvent.change(toolbarStatus(), {target: {value: 'all'}});
        expect(visible()).toEqual(['Ann', 'Bob', 'Cid']);
    });
});

describe('columns', () => {
    test('one column per stage in position order, with counts', () => {
        show([dev], [app('a1', 'p1'), app('a2', 'p2', {stage_id: 's3'}), app('a3', 'p3', {stage_id: 's3'})]);
        expect(columnNames()).toEqual(['Applied', 'Interview', 'Offer']);
        const count = (n: string) => within(column(n)).getAllByText(/^\d+$/)[0].textContent;
        expect([count('Applied'), count('Interview'), count('Offer')]).toEqual(['1', '0', '2']);
    });

    test('switching vacancy changes columns and cards', () => {
        show([dev, ops], [app('a1', 'p1'), app('b1', 'p2', {vacancy_id: 'v2', stage_id: 'o2'})]);
        expect(screen.getByText('Ann')).toBeTruthy();
        expect(screen.queryByText('Bob')).toBeNull();
        fireEvent.change(screen.getByLabelText('Vacancy'), {target: {value: 'v2'}});
        expect(columnNames()).toEqual(['Screening', 'Final']);
        expect(within(column('Final')).getByText('Bob')).toBeTruthy();
        expect(screen.queryByText('Ann')).toBeNull();
    });

    test('selected vacancy disappearing falls back to the first vacancy', () => {
        const r = show([dev, ops], []);
        fireEvent.change(screen.getByLabelText('Vacancy'), {target: {value: 'v2'}});
        vacNow = [dev];
        r.rerender(ui());
        expect((screen.getByLabelText('Vacancy') as HTMLSelectElement).value).toBe('v1');
        expect(columnNames()).toEqual(['Applied', 'Interview', 'Offer']);
    });

    test('applications on a stage not in the vacancy are not shown', () => {
        show([dev], [app('a1', 'p1', {stage_id: 'zz'})]);
        expect(screen.queryByText('Ann')).toBeNull();
    });
});

describe('cards', () => {
    test('candidate name, Unknown candidate for missing or organization ids', () => {
        show([dev], [app('a1', 'p1'), app('a2', 'gone'), app('a3', 'o1', {stage_id: 's2'})]);
        expect(screen.getByText('Ann')).toBeTruthy();
        expect(screen.getAllByText('Unknown candidate')).toHaveLength(2);
        expect(screen.queryByText('Acme')).toBeNull();
    });

    test('hired and rejected badges with icons; active has no badge', () => {
        show([dev], [app('a1', 'p1'), app('a2', 'p2', {status: 'hired'}), app('a3', 'p3', {status: 'rejected'})]);
        fireEvent.change(toolbarStatus(), {target: {value: 'all'}});
        expect(card('Ann').textContent).not.toMatch(/Hired|Rejected/);
        expect(card('Bob').textContent).toContain('Hired');
        expect(card('Bob').querySelector('.icon-check-circle-outline')).toBeTruthy();
        expect(card('Cid').textContent).toContain('Rejected');
        expect(card('Cid').querySelector('.icon-close-circle-outline')).toBeTruthy();
    });
});

describe('drag and drop', () => {
    test('dropping on another column calls moveApplication exactly once with (id, stageId)', () => {
        show([dev], [app('a1', 'p1')]);
        const d = dt();
        fireEvent.dragStart(card('Ann'), {dataTransfer: d});
        fireEvent.dragOver(column('Offer'), {dataTransfer: d});
        fireEvent.drop(column('Offer'), {dataTransfer: d});
        expect(mRec.moveApplication).toHaveBeenCalledTimes(1);
        expect(mRec.moveApplication).toHaveBeenCalledWith('a1', 's3');
    });

    test('drop with dataTransfer payload only still moves', () => {
        show([dev], [app('a1', 'p1')]);
        const d = dt();
        d.setData('application/x-wb-application', 'a1');
        fireEvent.drop(column('Interview'), {dataTransfer: d});
        expect(mRec.moveApplication).toHaveBeenCalledTimes(1);
        expect(mRec.moveApplication).toHaveBeenCalledWith('a1', 's2');
    });

    test('dropping on its own column does nothing harmful (store no-ops same stage)', () => {
        show([dev], [app('a1', 'p1')]);
        const d = dt();
        fireEvent.dragStart(card('Ann'), {dataTransfer: d});
        fireEvent.drop(column('Applied'), {dataTransfer: d});
        mRec.moveApplication.mock.calls.forEach((c) => expect(c).toEqual(['a1', 's1']));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(within(column('Applied')).getByText('Ann')).toBeTruthy();
    });

    test('a drop with no payload does not call moveApplication', () => {
        show([dev], [app('a1', 'p1')]);
        fireEvent.drop(column('Interview'), {dataTransfer: {getData: () => '', types: []}});
        expect(mRec.moveApplication).not.toHaveBeenCalled();
    });

    test('second empty drop does not re-move the old application', () => {
        show([dev], [app('a1', 'p1')]);
        const d = dt();
        fireEvent.dragStart(card('Ann'), {dataTransfer: d});
        fireEvent.drop(column('Interview'), {dataTransfer: d});
        fireEvent.drop(column('Offer'), {dataTransfer: {getData: () => '', types: []}});
        expect(mRec.moveApplication).toHaveBeenCalledTimes(1);
    });

    test('drag end without drop does not move', () => {
        show([dev], [app('a1', 'p1')]);
        const d = dt();
        fireEvent.dragStart(card('Ann'), {dataTransfer: d});
        fireEvent.dragEnd(card('Ann'), {dataTransfer: d});
        expect(mRec.moveApplication).not.toHaveBeenCalled();
    });
});

describe('edit dialog', () => {
    test('click opens the dialog prefilled with stage and status only', () => {
        show([dev], [app('a1', 'p1', {stage_id: 's2', status: 'hired'})]);
        fireEvent.change(toolbarStatus(), {target: {value: 'all'}});
        fireEvent.click(card('Ann'));
        const d = within(dialog());
        expect(d.getByText('Edit Ann')).toBeTruthy();
        expect((d.getByLabelText('Stage') as HTMLSelectElement).value).toBe('s2');
        expect((d.getByLabelText('Status') as HTMLSelectElement).value).toBe('hired');
        expect(d.queryByLabelText('Candidate')).toBeNull();
        expect(opts(d.getByLabelText('Stage'))).toEqual(['Applied', 'Interview', 'Offer']);
        expect(opts(d.getByLabelText('Status'))).toEqual(['Active', 'Hired', 'Rejected']);
    });

    test('Enter on a focused card opens the dialog', async () => {
        const user = userEvent.setup();
        show([dev], [app('a1', 'p1')]);
        card('Ann').focus();
        await user.keyboard('{Enter}');
        expect(within(dialog()).getByText('Edit Ann')).toBeTruthy();
    });

    test('save sends editApplication(id, {stage_id, status}) once with the edited values', async () => {
        show([dev], [app('a1', 'p1')]);
        fireEvent.click(card('Ann'));
        const d = within(dialog());
        fireEvent.change(d.getByLabelText('Stage'), {target: {value: 's3'}});
        fireEvent.change(d.getByLabelText('Status'), {target: {value: 'rejected'}});
        fireEvent.click(d.getByText('Save'));
        fireEvent.click(d.getByText('Save'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mRec.editApplication).toHaveBeenCalledTimes(1);
        expect(mRec.editApplication).toHaveBeenCalledWith('a1', {stage_id: 's3', status: 'rejected'});
        expect(mRec.moveApplication).not.toHaveBeenCalled();
    });

    test('unchanged save sends both current fields', async () => {
        show([dev], [app('a1', 'p1', {stage_id: 's2'})]);
        fireEvent.click(card('Ann'));
        fireEvent.click(within(dialog()).getByText('Save'));
        await waitFor(() => expect(mRec.editApplication).toHaveBeenCalledWith('a1', {stage_id: 's2', status: 'active'}));
    });

    test('a failed save keeps the dialog open with the error', async () => {
        mRec.editApplication.mockRejectedValue(new Error('conflict'));
        show([dev], [app('a1', 'p1')]);
        fireEvent.click(card('Ann'));
        fireEvent.click(within(dialog()).getByText('Save'));
        await waitFor(() => expect(within(dialog()).getByText('conflict')).toBeTruthy());
    });

    test('an Unknown candidate card still opens a usable dialog', () => {
        show([dev], [app('a1', 'gone')]);
        fireEvent.click(card('Unknown candidate'));
        expect(within(dialog()).getByText('Edit Unknown candidate')).toBeTruthy();
        expect(within(dialog()).getByLabelText('Delete Unknown candidate')).toBeTruthy();
    });
});

describe('delete inside the dialog', () => {
    const openEdit = () => {
        fireEvent.click(card('Ann'));
        return within(dialog());
    };

    test('Delete and its inline confirm live inside the aria-modal dialog', () => {
        show([dev], [app('a1', 'p1')]);
        const d = openEdit();
        expect(dialog().getAttribute('aria-modal')).toBe('true');
        const del = d.getByLabelText('Delete Ann');
        expect(del.querySelector('.icon-trash-can-outline')).toBeTruthy();
        fireEvent.click(del);
        expect(d.getByText('Delete "Ann"?')).toBeTruthy();
        expect(d.getByLabelText('Confirm delete Ann')).toBeTruthy();
        expect(d.getByLabelText('Cancel delete')).toBeTruthy();
        expect(d.queryByLabelText('Delete Ann')).toBeNull();
        expect(mRec.removeApplication).not.toHaveBeenCalled();
    });

    test('Cancel delete returns to Delete without deleting', () => {
        show([dev], [app('a1', 'p1')]);
        const d = openEdit();
        fireEvent.click(d.getByLabelText('Delete Ann'));
        fireEvent.click(d.getByLabelText('Cancel delete'));
        expect(d.getByLabelText('Delete Ann')).toBeTruthy();
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(mRec.removeApplication).not.toHaveBeenCalled();
    });

    test('confirm calls removeApplication once with the id and closes', async () => {
        show([dev], [app('a1', 'p1')]);
        const d = openEdit();
        fireEvent.click(d.getByLabelText('Delete Ann'));
        fireEvent.click(d.getByLabelText('Confirm delete Ann'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mRec.removeApplication).toHaveBeenCalledTimes(1);
        expect(mRec.removeApplication).toHaveBeenCalledWith('a1');
        expect(mRec.editApplication).not.toHaveBeenCalled();
    });

    test('double click on confirm sends one request while pending', async () => {
        let resolve: () => void = () => {};
        mRec.removeApplication.mockImplementation(() => new Promise<void>((r) => {
            resolve = r;
        }) as never);
        show([dev], [app('a1', 'p1')]);
        const d = openEdit();
        fireEvent.click(d.getByLabelText('Delete Ann'));
        const confirm = d.getByLabelText('Confirm delete Ann');
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        expect(mRec.removeApplication).toHaveBeenCalledTimes(1);
        await act(async () => {
            resolve();
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mRec.removeApplication).toHaveBeenCalledTimes(1);
    });

    test('a rejected delete shows the error in the board ErrorBanner and keeps the card', async () => {
        mRec.removeApplication.mockRejectedValue(new Error('delete failed'));
        show([dev], [app('a1', 'p1')]);
        const d = openEdit();
        fireEvent.click(d.getByLabelText('Delete Ann'));
        fireEvent.click(d.getByLabelText('Confirm delete Ann'));
        await waitFor(() => expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain('delete failed'));
        expect(card('Ann')).toBeTruthy();
        expect(mRec.removeApplication).toHaveBeenCalledTimes(1);
    });

    test('a rejection without a message shows the generic text', async () => {
        mRec.removeApplication.mockRejectedValue('x');
        show([dev], [app('a1', 'p1')]);
        const d = openEdit();
        fireEvent.click(d.getByLabelText('Delete Ann'));
        fireEvent.click(d.getByLabelText('Confirm delete Ann'));
        await waitFor(() => expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain('Something went wrong'));
    });

    test('reopening another card after an abandoned confirm shows Delete, not the confirm', () => {
        show([dev], [app('a1', 'p1'), app('a2', 'p2')]);
        const d = openEdit();
        fireEvent.click(d.getByLabelText('Delete Ann'));
        fireEvent.keyDown(dialog(), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
        fireEvent.click(card('Bob'));
        expect(within(dialog()).getByLabelText('Delete Bob')).toBeTruthy();
        expect(within(dialog()).queryByLabelText('Confirm delete Bob')).toBeNull();
    });
});

describe('new application dialog', () => {
    const openNew = () => {
        fireEvent.click(screen.getByText('New application'));
        return within(dialog());
    };

    test('candidates: persons not applied to THIS vacancy; applied elsewhere are listed', () => {
        show([dev, ops], [app('a1', 'p1'), app('b1', 'p2', {vacancy_id: 'v2', stage_id: 'o1'})]);
        const d = openNew();
        expect(opts(d.getByLabelText('Candidate'))).toEqual(['Bob', 'Cid']);
    });

    test('after switching vacancy the eligible list follows the selected vacancy', () => {
        show([dev, ops], [app('a1', 'p1'), app('b1', 'p2', {vacancy_id: 'v2', stage_id: 'o1'})]);
        fireEvent.change(screen.getByLabelText('Vacancy'), {target: {value: 'v2'}});
        const d = openNew();
        expect(opts(d.getByLabelText('Candidate'))).toEqual(['Ann', 'Cid']);
        expect(opts(d.getByLabelText('Stage'))).toEqual(['Screening', 'Final']);
        expect((d.getByLabelText('Stage') as HTMLSelectElement).value).toBe('o1');
    });

    test('hired or rejected applications still exclude the candidate', () => {
        show([dev], [app('a1', 'p1', {status: 'hired'}), app('a2', 'p2', {status: 'rejected'})]);
        const d = openNew();
        expect(opts(d.getByLabelText('Candidate'))).toEqual(['Cid']);
    });

    test('defaults: first eligible candidate, first stage by position, status active', () => {
        show([dev], []);
        const d = openNew();
        expect((d.getByLabelText('Candidate') as HTMLSelectElement).value).toBe('p1');
        expect((d.getByLabelText('Stage') as HTMLSelectElement).value).toBe('s1');
        expect((d.getByLabelText('Status') as HTMLSelectElement).value).toBe('active');
        expect(opts(d.getByLabelText('Stage'))).toEqual(['Applied', 'Interview', 'Offer']);
    });

    test('submit calls addApplication once with {vacancy_id, candidate_id, stage_id, status}', async () => {
        show([dev, ops], []);
        fireEvent.change(screen.getByLabelText('Vacancy'), {target: {value: 'v2'}});
        const d = openNew();
        fireEvent.change(d.getByLabelText('Candidate'), {target: {value: 'p3'}});
        fireEvent.change(d.getByLabelText('Stage'), {target: {value: 'o2'}});
        fireEvent.change(d.getByLabelText('Status'), {target: {value: 'hired'}});
        fireEvent.click(d.getByText('Create'));
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mRec.addApplication).toHaveBeenCalledTimes(1);
        expect(mRec.addApplication).toHaveBeenCalledWith({vacancy_id: 'v2', candidate_id: 'p3', stage_id: 'o2', status: 'hired'});
    });

    test('default submit sends the defaults', async () => {
        show([dev], []);
        const d = openNew();
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(mRec.addApplication).toHaveBeenCalledWith({vacancy_id: 'v1', candidate_id: 'p1', stage_id: 's1', status: 'active'}));
    });

    test('no contacts at all: empty text in the dialog and submit impossible', () => {
        show([dev], [], []);
        const d = openNew();
        expect(d.getByText('No candidates yet. Add one in the Candidates tab.')).toBeTruthy();
        const create = d.getByText('Create').closest('button') as HTMLButtonElement;
        expect(create.disabled).toBe(true);
        fireEvent.click(create);
        fireEvent.submit(dialog().querySelector('form') ?? dialog());
        expect(mRec.addApplication).not.toHaveBeenCalled();
    });

    test('every person already applied: empty text and submit impossible', () => {
        show([dev], [app('a1', 'p1'), app('a2', 'p2'), app('a3', 'p3')], CONTACTS);
        const d = openNew();
        expect(d.getByText('No candidates yet. Add one in the Candidates tab.')).toBeTruthy();
        expect((d.getByText('Create').closest('button') as HTMLButtonElement).disabled).toBe(true);
        expect(mRec.addApplication).not.toHaveBeenCalled();
    });

    test('a vacancy with no stages cannot submit (stage required)', () => {
        show([mkVacancy('v9', 'Empty', [])], []);
        const d = openNew();
        expect((d.getByText('Create').closest('button') as HTMLButtonElement).disabled).toBe(true);
    });

    test('a failed create keeps the dialog open with the error', async () => {
        mRec.addApplication.mockRejectedValue(new Error('already applied'));
        show([dev], []);
        const d = openNew();
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(within(dialog()).getByText('already applied')).toBeTruthy());
    });
});

describe('team change', () => {
    test('resets an open dialog and confirm state', () => {
        const r = show([dev], [app('a1', 'p1')]);
        fireEvent.click(card('Ann'));
        fireEvent.click(within(dialog()).getByLabelText('Delete Ann'));
        r.rerender(ui('t2'));
        expect(screen.queryByRole('dialog')).toBeNull();
        fireEvent.click(card('Ann'));
        expect(within(dialog()).getByLabelText('Delete Ann')).toBeTruthy();
    });

    test('clears the board error banner', async () => {
        mRec.removeApplication.mockRejectedValue(new Error('delete failed'));
        const r = show([dev], [app('a1', 'p1')]);
        fireEvent.click(card('Ann'));
        fireEvent.click(within(dialog()).getByLabelText('Delete Ann'));
        fireEvent.click(within(dialog()).getByLabelText('Confirm delete Ann'));
        await waitFor(() => expect(screen.queryAllByRole('alert')).toHaveLength(1));
        await act(async () => {
            r.rerender(ui('t2'));
        });
        expect(screen.queryAllByRole('alert')).toHaveLength(0);
    });
});

describe('guards', () => {
    const src = fs.readFileSync(path.join(__dirname, 'pipeline_board.tsx'), 'utf8');
    const ALLOWED = ['plus', 'trash-can-outline', 'account-outline', 'filter-variant', 'check-circle-outline', 'close-circle-outline'];

    test('no sp.errorText and no toLocale*String', () => {
        expect(src).not.toMatch(/sp\.errorText/);
        expect(src).not.toMatch(/toLocale\w*String/);
    });

    test('only icons from the plan list', () => {
        const used = Array.from(src.matchAll(/icon\('([^']+)'/g)).map((m) => m[1]);
        expect(used.length).toBeGreaterThan(0);
        used.forEach((n) => expect(ALLOWED).toContain(n));
    });

    test('errors render through the shared ErrorBanner', () => {
        expect(src).toMatch(/import \{[^}]*ErrorBanner[^}]*\} from '\.\/hr_form_dialog'/);
        expect(src).toMatch(/<ErrorBanner message=\{error\}\/>/);
    });
});
