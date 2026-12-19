// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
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

const vacancy: Vacancy = {id: 'v', team_id: 't', title: 'Dev', department_id: '', hiring_manager_id: '', status: 'open', created_by: 'u', create_at: 1, update_at: 1, stages: [{id: 's1', vacancy_id: 'v', name: 'Applied', position: 0}, {id: 's2', vacancy_id: 'v', name: 'Interview', position: 1}] as Vacancy['stages']};
const app = (id: string, cand: string, over: Partial<Application> = {}): Application => ({id, team_id: 't', vacancy_id: 'v', stage_id: 's1', candidate_id: cand, status: 'active', created_by: 'u', create_at: 1, update_at: 1, ...over});
const persons = [{id: 'p1', kind: 'person', name: 'Ann'}, {id: 'p2', kind: 'person', name: 'Bob'}, {id: 'o1', kind: 'organization', name: 'Acme'}];

const show = (vacancies: Vacancy[], applications: Application[], cs: unknown[] = persons) => {
    mRec.useRecruiting.mockReturnValue({teamId: 't', vacancies, applications, loading: false, error: ''});
    (contacts.useContacts as jest.Mock).mockReturnValue({contacts: cs, loading: false});
    render(<PipelineBoard teamId='t'/>);
};

beforeEach(() => {
    jest.clearAllMocks();
    mRec.removeApplication.mockResolvedValue(undefined as never);
});

test('empty state without vacancies', () => {
    show([], []);
    expect(screen.getByText('No vacancies yet. Create one in the Vacancies tab.')).toBeTruthy();
});

test('cards show names, unknown candidate, badge and status filter', () => {
    show([vacancy], [app('a1', 'p1'), app('a2', 'gone'), app('a3', 'p2', {status: 'hired'})]);
    expect(screen.getByText('Ann')).toBeTruthy();
    expect(screen.getByText('Unknown candidate')).toBeTruthy();
    expect(screen.queryByText('Bob')).toBeNull();
    fireEvent.change(screen.getByLabelText('Status'), {target: {value: 'all'}});
    expect(screen.getByText('Bob')).toBeTruthy();
    expect(screen.getByText('Bob').parentElement?.textContent).toContain('Hired');
});

test('closed vacancy is labelled', () => {
    show([{...vacancy, status: 'closed'}], []);
    expect(screen.getByText('Dev (closed)')).toBeTruthy();
});

test('drop on a column moves the application once', () => {
    show([vacancy], [app('a1', 'p1')]);
    const data: Record<string, string> = {};
    const dataTransfer = {setData: (k: string, v: string) => {
        data[k] = v;
    },
    getData: (k: string) => data[k],
    types: []};
    fireEvent.dragStart(screen.getByText('Ann'), {dataTransfer});
    fireEvent.drop(screen.getByLabelText('Interview'), {dataTransfer});
    expect(mRec.moveApplication).toHaveBeenCalledTimes(1);
    expect(mRec.moveApplication).toHaveBeenCalledWith('a1', 's2');
});

test('card opens edit dialog and delete asks to confirm', async () => {
    show([vacancy], [app('a1', 'p1')]);
    fireEvent.click(screen.getByText('Ann'));
    fireEvent.click(screen.getByLabelText('Delete Ann'));
    expect(mRec.removeApplication).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Confirm delete Ann'));
    await waitFor(() => expect(mRec.removeApplication).toHaveBeenCalledWith('a1'));
});

test('new application excludes applied candidates and organizations', () => {
    show([vacancy], [app('a1', 'p1')]);
    fireEvent.click(screen.getByText('New application'));
    const select = screen.getByLabelText('Candidate') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.text)).toEqual(['Bob']);
});

test('new application with no eligible candidates shows the empty text', () => {
    show([vacancy], [], [{id: 'o1', kind: 'organization', name: 'Acme'}]);
    fireEvent.click(screen.getByText('New application'));
    expect(screen.getByText('No candidates yet. Add one in the Candidates tab.')).toBeTruthy();
});
