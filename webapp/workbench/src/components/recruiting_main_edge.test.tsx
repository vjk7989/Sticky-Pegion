// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import RecruitingMain from './recruiting_main';
import {setHostStore} from './tracker_main';

import * as contactsStore from '../contacts_store';
import * as peopleStore from '../people_store';
import * as recruitingStore from '../recruiting_store';

jest.mock('./pipeline_board', () => ({teamId}: {teamId: string}) => <div>{`PIPELINE PANEL ${teamId}`}</div>);
jest.mock('./vacancies_tab', () => ({teamId}: {teamId: string}) => <div>{`VACANCIES PANEL ${teamId}`}</div>);
jest.mock('./candidates_tab', () => ({teamId}: {teamId: string}) => <div>{`CANDIDATES PANEL ${teamId}`}</div>);
jest.mock('../recruiting_store', () => ({useRecruiting: jest.fn(), loadRecruiting: jest.fn()}));
jest.mock('../contacts_store', () => ({useContacts: jest.fn(), loadContacts: jest.fn()}));
jest.mock('../people_store', () => ({usePeople: jest.fn(), loadPeople: jest.fn()}));
const recruiting = recruitingStore as jest.Mocked<typeof recruitingStore>;
const contacts = contactsStore as jest.Mocked<typeof contactsStore>;
const people = peopleStore as jest.Mocked<typeof peopleStore>;

const ORDER = ['Pipeline', 'Vacancies', 'Candidates'];
const PANEL: Record<string, string> = {Pipeline: 'PIPELINE PANEL', Vacancies: 'VACANCIES PANEL', Candidates: 'CANDIDATES PANEL'};

let currentTeam = 't1';
let listeners: Array<() => void> = [];
const switchTeam = (id: string) => act(() => {
    currentTeam = id;
    listeners.forEach((l) => l());
});

const errors = (recruitingErr = '', contactsErr = '', peopleErr = '') => {
    recruiting.useRecruiting.mockReturnValue({teamId: currentTeam, vacancies: [], applications: [], loading: false, error: recruitingErr} as never);
    contacts.useContacts.mockReturnValue({teamId: currentTeam, contacts: [], loading: false, error: contactsErr} as never);
    people.usePeople.mockReturnValue({teamId: currentTeam, users: [], profiles: {}, departments: [], canAdmin: false, loading: false, error: peopleErr} as never);
};
const show = (recruitingErr = '', contactsErr = '', peopleErr = '') => {
    errors(recruitingErr, contactsErr, peopleErr);
    return render(<RecruitingMain/>);
};

const tabs = () => screen.getAllByRole('tab') as HTMLButtonElement[];
const selected = () => tabs().filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.textContent);
const panelText = () => screen.getAllByRole('tabpanel').map((p) => p.textContent);
const teamsOf = (m: {mock: {calls: unknown[][]}}) => m.mock.calls.map((c) => c[0]);
const loaders = () => [recruiting.loadRecruiting, contacts.loadContacts, people.loadPeople];

beforeEach(() => {
    jest.resetAllMocks();
    recruiting.loadRecruiting.mockResolvedValue(undefined as never);
    contacts.loadContacts.mockResolvedValue(undefined as never);
    people.loadPeople.mockResolvedValue(undefined as never);
    currentTeam = 't1';
    listeners = [];
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: currentTeam, teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: (l: () => void) => {
            listeners.push(l);
            return () => {
                listeners = listeners.filter((x) => x !== l);
            };
        },
    });
});

describe('H10.11 edge: heading and loading', () => {
    test('exactly one h2 and it reads "Recruiting"', () => {
        show();
        expect(Array.from(document.querySelectorAll('h2')).map((h) => h.textContent)).toEqual(['Recruiting']);
    });

    test('mount loads recruiting, contacts and people once each with the team id', () => {
        show();
        expect(teamsOf(recruiting.loadRecruiting)).toEqual(['t1']);
        expect(teamsOf(contacts.loadContacts)).toEqual(['t1']);
        expect(teamsOf(people.loadPeople)).toEqual(['t1']);
    });

    test('loaders get exactly one argument (the team id)', () => {
        show();
        for (const m of loaders()) {
            expect(m.mock.calls).toEqual([['t1']]);
        }
    });

    test('a team change loads all three for the new team; switching back loads again', () => {
        show();
        switchTeam('t2');
        switchTeam('t1');
        for (const m of loaders()) {
            expect(teamsOf(m)).toEqual(['t1', 't2', 't1']);
        }
    });

    test('a host update or rerender with the same team does not reload', () => {
        const {rerender} = show();
        switchTeam('t1');
        rerender(<RecruitingMain/>);
        for (const m of loaders()) {
            expect(m).toHaveBeenCalledTimes(1);
        }
    });

    test('tab switches do not reload', () => {
        show();
        for (const name of [...ORDER].reverse()) {
            fireEvent.click(screen.getByRole('tab', {name}));
        }
        for (const m of loaders()) {
            expect(m).toHaveBeenCalledTimes(1);
        }
    });

    test('a store error change (rerender) does not reload', () => {
        const {rerender} = show();
        errors('recruiting failed');
        rerender(<RecruitingMain/>);
        for (const m of loaders()) {
            expect(m).toHaveBeenCalledTimes(1);
        }
    });

    test('no team id: no loads; a later team triggers them', () => {
        currentTeam = '';
        show();
        for (const m of loaders()) {
            expect(m).not.toHaveBeenCalled();
        }
        switchTeam('t3');
        for (const m of loaders()) {
            expect(teamsOf(m)).toEqual(['t3']);
        }
    });

    test('team goes away: no load with an empty id', () => {
        show();
        switchTeam('');
        for (const m of loaders()) {
            expect(teamsOf(m)).toEqual(['t1']);
        }
    });

    test('every loader rejecting is swallowed; page still renders', async () => {
        recruiting.loadRecruiting.mockRejectedValue(new Error('recruiting down'));
        contacts.loadContacts.mockRejectedValue(new Error('contacts down'));
        people.loadPeople.mockRejectedValue(new Error('people down'));
        const unhandled = jest.fn();
        process.on('unhandledRejection', unhandled);
        try {
            show();
            await act(async () => {
                await new Promise((r) => setTimeout(r, 0));
            });
            expect(unhandled).not.toHaveBeenCalled();
            expect(screen.getByRole('heading', {name: 'Recruiting'})).toBeTruthy();
            expect(panelText()).toEqual(['PIPELINE PANEL t1']);
        } finally {
            process.off('unhandledRejection', unhandled);
        }
    });

    test.each([
        ['recruiting', () => recruiting.loadRecruiting],
        ['contacts', () => contacts.loadContacts],
        ['people', () => people.loadPeople],
    ])('only %s rejecting is swallowed and the other two still load', async (_name, pick) => {
        pick().mockRejectedValue(new Error('down'));
        const unhandled = jest.fn();
        process.on('unhandledRejection', unhandled);
        try {
            show();
            await act(async () => {
                await new Promise((r) => setTimeout(r, 0));
            });
            expect(unhandled).not.toHaveBeenCalled();
            for (const m of loaders()) {
                expect(teamsOf(m)).toEqual(['t1']);
            }
        } finally {
            process.off('unhandledRejection', unhandled);
        }
    });

    test('a rejection on a team change is swallowed too', async () => {
        show();
        recruiting.loadRecruiting.mockRejectedValue(new Error('recruiting down'));
        const unhandled = jest.fn();
        process.on('unhandledRejection', unhandled);
        try {
            switchTeam('t2');
            await act(async () => {
                await new Promise((r) => setTimeout(r, 0));
            });
            expect(unhandled).not.toHaveBeenCalled();
            expect(panelText()).toEqual(['PIPELINE PANEL t2']);
        } finally {
            process.off('unhandledRejection', unhandled);
        }
    });
});

describe('H10.11 edge: error banner precedence', () => {
    const cases: Array<[string, [string, string, string], string | null]> = [
        ['all empty: no banner', ['', '', ''], null],
        ['recruiting only', ['recruiting failed', '', ''], 'recruiting failed'],
        ['contacts only', ['', 'contacts failed', ''], 'contacts failed'],
        ['people only', ['', '', 'people failed'], 'people failed'],
        ['recruiting beats contacts and people', ['recruiting failed', 'contacts failed', 'people failed'], 'recruiting failed'],
        ['recruiting beats contacts', ['recruiting failed', 'contacts failed', ''], 'recruiting failed'],
        ['contacts beats people', ['', 'contacts failed', 'people failed'], 'contacts failed'],
        ['recruiting beats people', ['recruiting failed', '', 'people failed'], 'recruiting failed'],
    ];
    test.each(cases)('%s', (_name, errs, expected) => {
        show(...errs);
        const alerts = screen.queryAllByRole('alert').map((a) => a.textContent);
        expect(alerts).toEqual(expected === null ? [] : [expected]);
    });

    test('banner sits outside the tab panel and survives tab switches', () => {
        show('recruiting failed');
        const alert = screen.getByRole('alert');
        expect(screen.getByRole('tabpanel').contains(alert)).toBe(false);
        for (const name of ['Candidates', 'Vacancies']) {
            fireEvent.click(screen.getByRole('tab', {name}));
            expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['recruiting failed']);
        }
    });

    test('banner follows the stores: falls back to the next error when recruiting clears, then none', () => {
        const {rerender} = show('recruiting failed', 'contacts failed', 'people failed');
        expect(screen.getByRole('alert').textContent).toBe('recruiting failed');
        errors('', 'contacts failed', 'people failed');
        rerender(<RecruitingMain/>);
        expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['contacts failed']);
        errors('', '', 'people failed');
        rerender(<RecruitingMain/>);
        expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['people failed']);
        errors();
        rerender(<RecruitingMain/>);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a later error appears without a reload', () => {
        const {rerender} = show();
        expect(screen.queryByRole('alert')).toBeNull();
        errors('', '', 'people failed');
        rerender(<RecruitingMain/>);
        expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['people failed']);
        expect(people.loadPeople).toHaveBeenCalledTimes(1);
    });
});

describe('H10.11 edge: tabs', () => {
    test('one tablist with exactly 3 type=button tabs in order', () => {
        show();
        expect(screen.getAllByRole('tablist').length).toBe(1);
        expect(tabs().map((t) => t.textContent)).toEqual(ORDER);
        expect(tabs().every((t) => t.tagName === 'BUTTON' && t.type === 'button')).toBe(true);
    });

    test('Pipeline is the default; aria-selected is one true and two "false" for each choice', () => {
        show();
        expect(selected()).toEqual(['Pipeline']);
        for (const name of [...ORDER, 'Pipeline']) {
            fireEvent.click(screen.getByRole('tab', {name}));
            expect(selected()).toEqual([name]);
            expect(tabs().filter((t) => t.getAttribute('aria-selected') === 'false').length).toBe(2);
        }
    });

    test('clicking the active tab keeps it selected', () => {
        show();
        fireEvent.click(screen.getByRole('tab', {name: 'Pipeline'}));
        fireEvent.click(screen.getByRole('tab', {name: 'Pipeline'}));
        expect(selected()).toEqual(['Pipeline']);
        expect(panelText()).toEqual(['PIPELINE PANEL t1']);
    });

    test('each tab shows its own panel with the team id; one tabpanel at a time', () => {
        show();
        expect(panelText()).toEqual(['PIPELINE PANEL t1']);
        for (const name of ['Candidates', 'Vacancies', 'Pipeline']) {
            fireEvent.click(screen.getByRole('tab', {name}));
            expect(panelText()).toEqual([`${PANEL[name]} t1`]);
        }
    });

    test('the chosen tab survives a team change and its panel gets the new team', () => {
        show();
        fireEvent.click(screen.getByRole('tab', {name: 'Vacancies'}));
        switchTeam('t2');
        expect(selected()).toEqual(['Vacancies']);
        expect(panelText()).toEqual(['VACANCIES PANEL t2']);
    });

    test('no team: the default panel still renders with an empty team id', () => {
        currentTeam = '';
        show();
        expect(panelText()).toEqual(['PIPELINE PANEL ']);
    });

    test('a fresh mount starts on Pipeline again', () => {
        const {unmount} = show();
        fireEvent.click(screen.getByRole('tab', {name: 'Candidates'}));
        unmount();
        show();
        expect(selected()).toEqual(['Pipeline']);
    });

    test('keyboard: Tab reaches the tabs in order, Enter and Space activate', async () => {
        const user = userEvent.setup();
        show();
        tabs()[0].focus();
        await user.tab();
        expect(document.activeElement?.textContent).toBe('Vacancies');
        await user.keyboard('{Enter}');
        expect(selected()).toEqual(['Vacancies']);
        await user.tab();
        expect(document.activeElement?.textContent).toBe('Candidates');
        await user.keyboard(' ');
        expect(selected()).toEqual(['Candidates']);
        expect(panelText()).toEqual(['CANDIDATES PANEL t1']);
    });
});

describe('H10.11 edge: static guard', () => {
    const src = fs.readFileSync(path.join(__dirname, 'recruiting_main.tsx'), 'utf8');

    test('no sp.errorText of its own and no toLocale*', () => {
        expect(src).not.toMatch(/\bsp\.errorText\b/);
        expect(src).not.toMatch(/toLocale\w*/);
    });

    test('exactly one ErrorBanner element', () => {
        expect((src.match(/<ErrorBanner\b/g) ?? []).length).toBe(1);
    });
});
