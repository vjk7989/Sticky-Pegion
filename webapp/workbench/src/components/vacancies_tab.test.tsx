// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import VacanciesTab from './vacancies_tab';

import * as people from '../people_store';
import * as store from '../recruiting_store';
import type {Vacancy} from '../types';

jest.mock('../recruiting_store', () => ({
    useRecruiting: jest.fn(),
    saveVacancy: jest.fn(),
    removeVacancy: jest.fn(),
}));
jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    displayName: (u: {username: string}) => u.username,
}));
const mocked = store as jest.Mocked<typeof store>;
const mockedPeople = people as jest.Mocked<typeof people>;

const vacancy: Vacancy = {
    id: 'v1',
    team_id: 't',
    title: 'Engineer',
    department_id: 'd1',
    hiring_manager_id: 'u1',
    status: 'open',
    created_by: 'u',
    create_at: 1,
    update_at: 1,
    stages: [{id: 's2', vacancy_id: 'v1', name: 'Offer', position: 1}, {id: 's1', vacancy_id: 'v1', name: 'Applied', position: 0}],
};
const app = (id: string, vacancyId: string) => ({id, team_id: 't', vacancy_id: vacancyId, stage_id: 's1', candidate_id: 'c', status: 'active' as const, created_by: 'u', create_at: 1, update_at: 1});

beforeEach(() => {
    jest.clearAllMocks();
    mocked.useRecruiting.mockReturnValue({teamId: 't', vacancies: [vacancy], applications: [app('a', 'v1'), app('b', 'v1'), app('c', 'x')], loading: false, error: ''});
    (mockedPeople.usePeople as jest.Mock).mockReturnValue({
        users: [{id: 'u1', username: 'alice', first_name: '', last_name: '', nickname: '', position: ''}],
        departments: [{id: 'd1', team_id: 't', parent_id: '', name: 'Eng', head_user_id: '', create_at: 1, update_at: 1}],
    });
});

it('lists vacancy with department, manager, stages and application count', () => {
    render(<VacanciesTab teamId='t'/>);
    expect(screen.getByText('Eng')).toBeTruthy();
    expect(screen.getByText('alice')).toBeTruthy();
    expect(screen.getByText('Applied > Offer')).toBeTruthy();
    expect(screen.getByText('2 applications')).toBeTruthy();
});

it('new vacancy starts with four stages and saves with no ids', async () => {
    mocked.saveVacancy.mockResolvedValue(undefined);
    render(<VacanciesTab teamId='t'/>);
    fireEvent.click(screen.getByText('New vacancy'));
    expect((screen.getByText('Create') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Designer'}});
    expect((screen.getByLabelText('Stage 4 name') as HTMLInputElement).value).toBe('Offer');
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(mocked.saveVacancy).toHaveBeenCalledWith('', {
        title: 'Designer',
        department_id: '',
        hiring_manager_id: '',
        status: 'open',
        stages: [{name: 'Applied'}, {name: 'Screening'}, {name: 'Interview'}, {name: 'Offer'}],
    }));
});

it('edit keeps stage ids after reorder', async () => {
    mocked.saveVacancy.mockResolvedValue(undefined);
    render(<VacanciesTab teamId='t'/>);
    fireEvent.click(screen.getByLabelText('Edit Engineer'));
    fireEvent.click(screen.getByLabelText('Move stage 1 down'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(mocked.saveVacancy).toHaveBeenCalledWith('v1', expect.objectContaining({stages: [{id: 's2', name: 'Offer'}, {id: 's1', name: 'Applied'}]})));
});

it('failed delete shows the error; stage guards hold', async () => {
    mocked.removeVacancy.mockRejectedValue(new Error('vacancy has applications'));
    render(<VacanciesTab teamId='t'/>);
    fireEvent.click(screen.getByLabelText('Delete Engineer'));
    fireEvent.click(screen.getByLabelText('Confirm delete Engineer'));
    expect(await screen.findByText('vacancy has applications')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Edit Engineer'));
    expect((screen.getByLabelText('Stage 1 name') as HTMLInputElement).maxLength).toBe(64);
    const add = screen.getByText('Add stage').closest('button') as HTMLButtonElement;
    for (let i = 0; i < 18; i++) {
        fireEvent.click(add);
    }
    expect(add.disabled).toBe(true);
});
