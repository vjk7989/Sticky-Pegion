// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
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
    displayName: (u: {username: string; first_name: string}) => (u.first_name ? `${u.first_name}!` : u.username),
}));
const mocked = store as jest.Mocked<typeof store>;
const mockedPeople = people as jest.Mocked<typeof people>;

const mkVacancy = (id: string, title: string, stages: Array<[string, string, number]>, extra: Partial<Vacancy> = {}): Vacancy => ({
    id,
    team_id: 't',
    title,
    department_id: '',
    hiring_manager_id: '',
    status: 'open',
    created_by: 'u',
    create_at: 1,
    update_at: 1,
    stages: stages.map(([sid, sname, position]) => ({id: sid, vacancy_id: id, name: sname, position})),
    ...extra,
});
const eng = mkVacancy('v1', 'Engineer', [['s3', 'Offer', 2], ['s1', 'Applied', 0], ['s2', 'Interview', 1]], {department_id: 'd1', hiring_manager_id: 'u1'});
const ops = mkVacancy('v2', 'Ops', [['o1', 'Apply', 0]], {department_id: 'gone', hiring_manager_id: 'ghost', status: 'closed'});
const app = (id: string, vacancyId: string) => ({id, team_id: 't', vacancy_id: vacancyId, stage_id: 's1', candidate_id: 'c', status: 'active' as const, created_by: 'u', create_at: 1, update_at: 1});
const user = (id: string, username: string, firstName = '') => ({id, username, first_name: firstName, last_name: '', nickname: '', position: ''});
const dept = (id: string, name: string) => ({id, team_id: 't', parent_id: '', name, head_user_id: '', create_at: 1, update_at: 1});

const setData = (vacancies: Vacancy[], applications: Array<ReturnType<typeof app>>) => {
    mocked.useRecruiting.mockReturnValue({teamId: 't', vacancies, applications, loading: false, error: ''});
};

function deferred<T = void>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const btn = (label: string) => screen.getByLabelText(label) as HTMLButtonElement;
const textBtn = (text: string) => screen.getByText(text).closest('button') as HTMLButtonElement;
const dialog = () => screen.queryByRole('dialog');
const openNew = () => fireEvent.click(textBtn('New vacancy'));
const openEdit = (title = 'Engineer') => fireEvent.click(btn(`Edit ${title}`));
const setInput = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const stageValues = () => Array.from(document.querySelectorAll('input[aria-label^="Stage "]'), (el) => (el as HTMLInputElement).value);
const optionTexts = (label: string) => Array.from((screen.getByLabelText(label) as HTMLSelectElement).options, (o) => [o.value, o.textContent]);

beforeEach(() => {
    jest.clearAllMocks();
    setData([eng, ops], [app('a', 'v1'), app('b', 'v1'), app('c', 'v1'), app('d', 'other')]);
    (mockedPeople.usePeople as jest.Mock).mockReturnValue({
        users: [user('u1', 'alice', 'Alice'), user('u2', 'bob')],
        departments: [dept('d1', 'Eng'), dept('d2', 'Sales')],
    });
});

describe('list', () => {
    it('shows title, department, manager displayName, status, stages in position order and count', () => {
        render(<VacanciesTab teamId='t'/>);
        expect(screen.getByText('Engineer')).toBeTruthy();
        expect(screen.getByText('Eng')).toBeTruthy();
        expect(screen.getByText('Alice!')).toBeTruthy();
        expect(screen.queryByText('alice')).toBeNull();
        expect(screen.getByText('open')).toBeTruthy();
        expect(screen.getByText('closed')).toBeTruthy();
        expect(screen.getByText('Applied > Interview > Offer')).toBeTruthy();
        expect(screen.getByText('3 applications')).toBeTruthy();
    });

    it('unknown department and manager render blank, not the raw id', () => {
        render(<VacanciesTab teamId='t'/>);
        expect(screen.queryByText('gone')).toBeNull();
        expect(screen.queryByText('ghost')).toBeNull();
        expect(screen.getByText('Apply')).toBeTruthy();
        expect(screen.getByText('0 applications')).toBeTruthy();
    });

    it('vacancy with no department and no manager renders blanks', () => {
        setData([mkVacancy('v9', 'Lone', [['x', 'Only', 0]])], []);
        render(<VacanciesTab teamId='t'/>);
        const row = screen.getByText('Lone').parentElement as HTMLElement;
        const spans = Array.from(row.querySelectorAll('span'), (s) => s.textContent);
        expect(spans).toEqual(['Lone', '', '', 'open', 'Only', '0 applications']);
    });

    it('does not mutate the store stages array when sorting', () => {
        render(<VacanciesTab teamId='t'/>);
        expect(eng.stages.map((s) => s.id)).toEqual(['s3', 's1', 's2']);
    });

    it('empty list shows the empty state and still offers New vacancy', () => {
        setData([], []);
        render(<VacanciesTab teamId='t'/>);
        expect(screen.getByText('No vacancies yet.')).toBeTruthy();
        expect(textBtn('New vacancy')).toBeTruthy();
    });

    it('vacancy with zero stages renders an empty stages cell without crashing', () => {
        setData([mkVacancy('v8', 'Empty', [])], []);
        render(<VacanciesTab teamId='t'/>);
        expect(screen.getByText('Empty')).toBeTruthy();
    });
});

describe('delete', () => {
    it('Delete needs inline confirm; Cancel delete sends nothing', () => {
        render(<VacanciesTab teamId='t'/>);
        fireEvent.click(btn('Delete Engineer'));
        expect(mocked.removeVacancy).not.toHaveBeenCalled();
        expect(screen.getByText('Delete "Engineer"?')).toBeTruthy();
        fireEvent.click(btn('Cancel delete'));
        expect(screen.queryByLabelText('Confirm delete Engineer')).toBeNull();
        expect(btn('Delete Engineer')).toBeTruthy();
        expect(mocked.removeVacancy).not.toHaveBeenCalled();
    });

    it('confirm only shows for the chosen row', () => {
        render(<VacanciesTab teamId='t'/>);
        fireEvent.click(btn('Delete Engineer'));
        expect(screen.queryByLabelText('Confirm delete Ops')).toBeNull();
        expect(btn('Delete Ops')).toBeTruthy();
    });

    it('double click on confirm sends one request; button disabled while pending', async () => {
        const d = deferred();
        mocked.removeVacancy.mockReturnValue(d.promise);
        render(<VacanciesTab teamId='t'/>);
        fireEvent.click(btn('Delete Engineer'));
        const confirm = btn('Confirm delete Engineer');

        // Both clicks land before React re-renders, so only the ref guard (not `disabled`) can stop the second.
        act(() => {
            confirm.click();
            confirm.click();
        });
        fireEvent.click(confirm);
        expect(mocked.removeVacancy).toHaveBeenCalledTimes(1);
        expect(mocked.removeVacancy).toHaveBeenCalledWith('v1');
        await waitFor(() => expect(btn('Confirm delete Engineer').disabled).toBe(true));
        await act(async () => {
            d.resolve();
        });
        await waitFor(() => expect(screen.queryByLabelText('Confirm delete Engineer')).toBeNull());
    });

    it('a 409 shows in the ErrorBanner, confirm closes, and a retry clears the banner', async () => {
        mocked.removeVacancy.mockRejectedValueOnce(new Error('vacancy has applications'));
        render(<VacanciesTab teamId='t'/>);
        fireEvent.click(btn('Delete Engineer'));
        fireEvent.click(btn('Confirm delete Engineer'));
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toBe('vacancy has applications');
        expect(screen.queryByLabelText('Confirm delete Engineer')).toBeNull();

        mocked.removeVacancy.mockResolvedValueOnce(undefined);
        fireEvent.click(btn('Delete Engineer'));
        fireEvent.click(btn('Confirm delete Engineer'));
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
        expect(mocked.removeVacancy).toHaveBeenCalledTimes(2);
    });

    it('a rejection without a message shows a generic error', async () => {
        mocked.removeVacancy.mockRejectedValueOnce('boom');
        render(<VacanciesTab teamId='t'/>);
        fireEvent.click(btn('Delete Engineer'));
        fireEvent.click(btn('Confirm delete Engineer'));
        expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong');
    });

    it('after a failed delete the guard resets so a second delete sends', async () => {
        mocked.removeVacancy.mockRejectedValueOnce(new Error('x'));
        render(<VacanciesTab teamId='t'/>);
        fireEvent.click(btn('Delete Ops'));
        fireEvent.click(btn('Confirm delete Ops'));
        await screen.findByRole('alert');
        mocked.removeVacancy.mockResolvedValueOnce(undefined);
        fireEvent.click(btn('Delete Ops'));
        fireEvent.click(btn('Confirm delete Ops'));
        await waitFor(() => expect(mocked.removeVacancy).toHaveBeenCalledTimes(2));
        expect(mocked.removeVacancy.mock.calls[1][0]).toBe('v2');
    });
});

describe('dialog fields', () => {
    it('new vacancy starts with exactly Applied, Screening, Interview, Offer and default fields', () => {
        render(<VacanciesTab teamId='t'/>);
        openNew();
        expect(screen.getByText('New vacancy', {selector: 'h2'})).toBeTruthy();
        expect(stageValues()).toEqual(['Applied', 'Screening', 'Interview', 'Offer']);
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('');
        expect((screen.getByLabelText('Department') as HTMLSelectElement).value).toBe('');
        expect((screen.getByLabelText('Hiring manager') as HTMLSelectElement).value).toBe('');
        expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('open');
    });

    it('title is required with maxLength 255; stage names maxLength 64', () => {
        render(<VacanciesTab teamId='t'/>);
        openNew();
        const t = screen.getByLabelText('Title') as HTMLInputElement;
        expect(t.required).toBe(true);
        expect(t.maxLength).toBe(255);
        for (const v of stageValues().keys()) {
            expect((screen.getByLabelText(`Stage ${v + 1} name`) as HTMLInputElement).maxLength).toBe(64);
        }
        fireEvent.click(textBtn('Add stage'));
        expect((screen.getByLabelText('Stage 5 name') as HTMLInputElement).maxLength).toBe(64);
    });

    it('department select is None + departments; manager select is None + users by displayName', () => {
        render(<VacanciesTab teamId='t'/>);
        openNew();
        expect(optionTexts('Department')).toEqual([['', 'None'], ['d1', 'Eng'], ['d2', 'Sales']]);
        expect(optionTexts('Hiring manager')).toEqual([['', 'None'], ['u1', 'Alice!'], ['u2', 'bob']]);
        expect(optionTexts('Status')).toEqual([['open', 'open'], ['closed', 'closed']]);
    });

    it('selects work with no people loaded', () => {
        (mockedPeople.usePeople as jest.Mock).mockReturnValue({users: [], departments: []});
        render(<VacanciesTab teamId='t'/>);
        openNew();
        expect(optionTexts('Department')).toEqual([['', 'None']]);
        expect(optionTexts('Hiring manager')).toEqual([['', 'None']]);
    });

    it('edit prefills every field and stages sorted by position', () => {
        render(<VacanciesTab teamId='t'/>);
        openEdit();
        expect(screen.getByText('Edit vacancy')).toBeTruthy();
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Engineer');
        expect((screen.getByLabelText('Department') as HTMLSelectElement).value).toBe('d1');
        expect((screen.getByLabelText('Hiring manager') as HTMLSelectElement).value).toBe('u1');
        expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('open');
        expect(stageValues()).toEqual(['Applied', 'Interview', 'Offer']);
    });

    it('editing a closed vacancy prefills closed', () => {
        render(<VacanciesTab teamId='t'/>);
        openEdit('Ops');
        expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('closed');
    });

    it('editing a vacancy with no stages gives one blank row and submit is disabled', () => {
        setData([mkVacancy('v8', 'Empty', [])], []);
        render(<VacanciesTab teamId='t'/>);
        openEdit('Empty');
        expect(stageValues()).toEqual(['']);
        expect(textBtn('Save').disabled).toBe(true);
    });

    it('first Up and last Down are disabled', () => {
        render(<VacanciesTab teamId='t'/>);
        openNew();
        expect(btn('Move stage 1 up').disabled).toBe(true);
        expect(btn('Move stage 1 down').disabled).toBe(false);
        expect(btn('Move stage 4 down').disabled).toBe(true);
        expect(btn('Move stage 4 up').disabled).toBe(false);
    });
});

describe('stage limits and validation', () => {
    it('Add enabled at 19 rows and disabled at exactly 20', () => {
        render(<VacanciesTab teamId='t'/>);
        openNew();
        const add = textBtn('Add stage');
        for (let i = 0; i < 15; i++) {
            fireEvent.click(add);
        }
        expect(stageValues()).toHaveLength(19);
        expect(add.disabled).toBe(false);
        fireEvent.click(add);
        expect(stageValues()).toHaveLength(20);
        expect(add.disabled).toBe(true);
        fireEvent.click(add);
        expect(stageValues()).toHaveLength(20);
        fireEvent.click(btn('Remove stage 20'));
        expect(add.disabled).toBe(false);
    });

    it('submit disabled while title blank, enabled once set', () => {
        render(<VacanciesTab teamId='t'/>);
        openNew();
        expect(textBtn('Create').disabled).toBe(true);
        setInput('Title', 'X');
        expect(textBtn('Create').disabled).toBe(false);
    });

    it('whitespace-only title counts as blank and form submit sends nothing', () => {
        render(<VacanciesTab teamId='t'/>);
        openNew();
        setInput('Title', '   ');
        expect(textBtn('Create').disabled).toBe(true);
        fireEvent.submit(dialog() as HTMLElement);
        expect(mocked.saveVacancy).not.toHaveBeenCalled();
    });

    it('whitespace-only or empty stage name disables submit; form submit sends nothing', () => {
        render(<VacanciesTab teamId='t'/>);
        openNew();
        setInput('Title', 'X');
        setInput('Stage 2 name', ' \t ');
        expect(textBtn('Create').disabled).toBe(true);
        fireEvent.submit(dialog() as HTMLElement);
        expect(mocked.saveVacancy).not.toHaveBeenCalled();
        setInput('Stage 2 name', 'Phone');
        expect(textBtn('Create').disabled).toBe(false);
        fireEvent.click(textBtn('Add stage'));
        expect(textBtn('Create').disabled).toBe(true);
    });

    it('removing every stage disables submit', () => {
        render(<VacanciesTab teamId='t'/>);
        openEdit('Ops');
        fireEvent.click(btn('Remove stage 1'));
        expect(stageValues()).toEqual([]);
        expect(textBtn('Save').disabled).toBe(true);
        fireEvent.submit(dialog() as HTMLElement);
        expect(mocked.saveVacancy).not.toHaveBeenCalled();
    });
});

describe('submit payload', () => {
    it('edit sends id and all changed fields', async () => {
        mocked.saveVacancy.mockResolvedValue(undefined);
        render(<VacanciesTab teamId='t'/>);
        openEdit();
        setInput('Title', 'Senior Engineer');
        setInput('Department', 'd2');
        setInput('Hiring manager', 'u2');
        setInput('Status', 'closed');
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mocked.saveVacancy).toHaveBeenCalledTimes(1));
        expect(mocked.saveVacancy).toHaveBeenCalledWith('v1', {
            title: 'Senior Engineer',
            department_id: 'd2',
            hiring_manager_id: 'u2',
            status: 'closed',
            stages: [{id: 's1', name: 'Applied'}, {id: 's2', name: 'Interview'}, {id: 's3', name: 'Offer'}],
        });
        await waitFor(() => expect(dialog()).toBeNull());
    });

    it('setting department and manager back to None sends empty strings', async () => {
        mocked.saveVacancy.mockResolvedValue(undefined);
        render(<VacanciesTab teamId='t'/>);
        openEdit();
        setInput('Department', '');
        setInput('Hiring manager', '');
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mocked.saveVacancy).toHaveBeenCalledTimes(1));
        expect(mocked.saveVacancy.mock.calls[0][1]).toEqual(expect.objectContaining({department_id: '', hiring_manager_id: ''}));
    });

    it('ids survive reorder, rename, remove and add; new rows have no id key', async () => {
        mocked.saveVacancy.mockResolvedValue(undefined);
        render(<VacanciesTab teamId='t'/>);
        openEdit();

        // [Applied s1, Interview s2, Offer s3] -> move Offer up twice -> [Offer, Applied, Interview]
        fireEvent.click(btn('Move stage 3 up'));
        fireEvent.click(btn('Move stage 2 up'));
        expect(stageValues()).toEqual(['Offer', 'Applied', 'Interview']);
        setInput('Stage 2 name', 'Applied!');
        fireEvent.click(btn('Remove stage 3'));
        fireEvent.click(textBtn('Add stage'));
        setInput('Stage 3 name', 'Hired');
        fireEvent.click(btn('Move stage 3 up'));
        expect(stageValues()).toEqual(['Offer', 'Hired', 'Applied!']);
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mocked.saveVacancy).toHaveBeenCalledTimes(1));
        const stages = mocked.saveVacancy.mock.calls[0][1].stages;
        expect(stages).toEqual([{id: 's3', name: 'Offer'}, {name: 'Hired'}, {id: 's1', name: 'Applied!'}]);
        expect(Object.keys(stages[1])).toEqual(['name']);
    });

    it('typing into a row after reorder edits that row, not the old index', () => {
        render(<VacanciesTab teamId='t'/>);
        openNew();
        fireEvent.click(btn('Move stage 1 down'));
        expect(stageValues()).toEqual(['Screening', 'Applied', 'Interview', 'Offer']);
        setInput('Stage 2 name', 'Applied2');
        expect(stageValues()).toEqual(['Screening', 'Applied2', 'Interview', 'Offer']);
    });

    it('new vacancy sends empty id and stages with no ids after reorder', async () => {
        mocked.saveVacancy.mockResolvedValue(undefined);
        render(<VacanciesTab teamId='t'/>);
        openNew();
        setInput('Title', 'Designer');
        setInput('Status', 'closed');
        fireEvent.click(btn('Move stage 4 up'));
        fireEvent.click(textBtn('Create'));
        await waitFor(() => expect(mocked.saveVacancy).toHaveBeenCalledTimes(1));
        expect(mocked.saveVacancy.mock.calls[0][0]).toBe('');
        expect(mocked.saveVacancy.mock.calls[0][1]).toEqual({
            title: 'Designer',
            department_id: '',
            hiring_manager_id: '',
            status: 'closed',
            stages: [{name: 'Applied'}, {name: 'Screening'}, {name: 'Offer'}, {name: 'Interview'}],
        });
    });
});

describe('pending, errors, close', () => {
    it('double submit sends once; while pending submit and Cancel are disabled and Escape is inert', async () => {
        const d = deferred();
        mocked.saveVacancy.mockReturnValue(d.promise);
        render(<VacanciesTab teamId='t'/>);
        openEdit();
        const form = dialog() as HTMLElement;
        fireEvent.submit(form);
        fireEvent.submit(form);
        fireEvent.click(textBtn('Save'));
        expect(mocked.saveVacancy).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(textBtn('Save').disabled).toBe(true));
        expect(textBtn('Cancel').disabled).toBe(true);
        fireEvent.keyDown(form, {key: 'Escape'});
        fireEvent.click(textBtn('Cancel'));
        expect(dialog()).toBeTruthy();
        await act(async () => {
            d.resolve();
        });
        await waitFor(() => expect(dialog()).toBeNull());
    });

    it('rejected save keeps the dialog open with the error in an alert and re-enables submit', async () => {
        mocked.saveVacancy.mockRejectedValueOnce(new Error('department not found'));
        render(<VacanciesTab teamId='t'/>);
        openEdit();
        setInput('Title', 'Changed');
        fireEvent.click(textBtn('Save'));
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toBe('department not found');
        expect((dialog() as HTMLElement).contains(alert)).toBe(true);
        expect(textBtn('Save').disabled).toBe(false);
        expect(textBtn('Cancel').disabled).toBe(false);
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Changed');

        mocked.saveVacancy.mockResolvedValueOnce(undefined);
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(dialog()).toBeNull());
        expect(mocked.saveVacancy).toHaveBeenCalledTimes(2);
    });

    it('rejected save without a message shows a generic error', async () => {
        mocked.saveVacancy.mockRejectedValueOnce(new Error(''));
        render(<VacanciesTab teamId='t'/>);
        openEdit();
        fireEvent.click(textBtn('Save'));
        expect(await screen.findByText('Something went wrong')).toBeTruthy();
    });

    it('Escape and Cancel close when not pending and send nothing', () => {
        render(<VacanciesTab teamId='t'/>);
        openEdit();
        setInput('Title', 'Changed');
        fireEvent.keyDown(dialog() as HTMLElement, {key: 'Escape'});
        expect(dialog()).toBeNull();
        openNew();
        setInput('Title', 'Y');
        fireEvent.click(textBtn('Cancel'));
        expect(dialog()).toBeNull();
        expect(mocked.saveVacancy).not.toHaveBeenCalled();
    });

    it('other keys do not close the dialog', () => {
        render(<VacanciesTab teamId='t'/>);
        openNew();
        fireEvent.keyDown(dialog() as HTMLElement, {key: 'Enter'});
        expect(dialog()).toBeTruthy();
    });

    it('focus starts on Cancel and the dialog is labelled by its heading', () => {
        render(<VacanciesTab teamId='t'/>);
        openNew();
        const d = dialog() as HTMLElement;
        expect(document.activeElement).toBe(textBtn('Cancel'));
        expect(d.getAttribute('aria-modal')).toBe('true');
        const heading = document.getElementById(d.getAttribute('aria-labelledby') as string);
        expect(heading?.textContent).toBe('New vacancy');
    });

    it('reopening after an edit-cancel starts fresh from the store', () => {
        render(<VacanciesTab teamId='t'/>);
        openEdit();
        setInput('Title', 'Changed');
        fireEvent.click(btn('Remove stage 1'));
        fireEvent.click(textBtn('Cancel'));
        openEdit();
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Engineer');
        expect(stageValues()).toEqual(['Applied', 'Interview', 'Offer']);
    });
});

describe('source guards', () => {
    const src = fs.readFileSync(path.join(__dirname, 'vacancies_tab.tsx'), 'utf8');

    it('uses no sp.errorText and no toLocale*String', () => {
        expect(src.includes('sp.errorText')).toBe(false);
        expect((/toLocale\w*String/).test(src)).toBe(false);
    });

    it('uses only the allowed icons', () => {
        const allowed = new Set(['plus', 'pencil-outline', 'trash-can-outline', 'chevron-up', 'chevron-down', 'close']);
        const used = [
            ...Array.from(src.matchAll(/icon\('([^']+)'\)/g), (m) => m[1]),
            ...Array.from(src.matchAll(/icon-([a-z0-9-]+)/g), (m) => m[1]),
        ];
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((n) => !allowed.has(n))).toEqual([]);
    });

    it('rendered icons are within the allowed set', () => {
        render(<VacanciesTab teamId='t'/>);
        fireEvent.click(btn('Delete Engineer'));
        openEdit();
        const allowed = ['plus', 'pencil-outline', 'trash-can-outline', 'chevron-up', 'chevron-down', 'close'];
        const classes = Array.from(document.querySelectorAll('i.icon'), (el) => Array.from(el.classList).find((c) => c.startsWith('icon-'))?.slice(5));
        expect(classes.length).toBeGreaterThan(0);
        expect(classes.filter((c) => !allowed.includes(c as string))).toEqual([]);
    });
});
