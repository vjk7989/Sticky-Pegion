// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import CrmMain from './crm_main';
import {setHostStore} from './tracker_main';

import * as contactsStore from '../contacts_store';
import * as crmStore from '../crm_store';
import * as peopleStore from '../people_store';

jest.mock('./leads_board', () => ({teamId}: {teamId: string}) => <div>{`LEADS PANEL ${teamId}`}</div>);
jest.mock('./customers_tab', () => ({teamId}: {teamId: string}) => <div>{`CUSTOMERS PANEL ${teamId}`}</div>);
jest.mock('./funnels_tab', () => ({teamId}: {teamId: string}) => <div>{`FUNNELS PANEL ${teamId}`}</div>);
jest.mock('../crm_store', () => ({useCrm: jest.fn(), loadCrm: jest.fn()}));
jest.mock('../contacts_store', () => ({useContacts: jest.fn(), loadContacts: jest.fn()}));
jest.mock('../people_store', () => ({usePeople: jest.fn(), loadPeople: jest.fn()}));
const crm = crmStore as jest.Mocked<typeof crmStore>;
const contacts = contactsStore as jest.Mocked<typeof contactsStore>;
const people = peopleStore as jest.Mocked<typeof peopleStore>;

const ORDER = ['Leads', 'Customers', 'Funnels'];
const PANEL: Record<string, string> = {Leads: 'LEADS PANEL', Customers: 'CUSTOMERS PANEL', Funnels: 'FUNNELS PANEL'};

let currentTeam = 't1';
let listeners: Array<() => void> = [];
const switchTeam = (id: string) => act(() => {
    currentTeam = id;
    listeners.forEach((l) => l());
});

const errors = (crmErr = '', contactsErr = '', peopleErr = '') => {
    crm.useCrm.mockReturnValue({teamId: currentTeam, funnels: [], leads: [], loading: false, error: crmErr} as never);
    contacts.useContacts.mockReturnValue({teamId: currentTeam, contacts: [], loading: false, error: contactsErr} as never);
    people.usePeople.mockReturnValue({teamId: currentTeam, users: [], profiles: {}, departments: [], canAdmin: false, loading: false, error: peopleErr} as never);
};
const show = (crmErr = '', contactsErr = '', peopleErr = '') => {
    errors(crmErr, contactsErr, peopleErr);
    return render(<CrmMain/>);
};

const tabs = () => screen.getAllByRole('tab') as HTMLButtonElement[];
const selected = () => tabs().filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.textContent);
const panelText = () => screen.getAllByRole('tabpanel').map((p) => p.textContent);
const teamsOf = (m: {mock: {calls: unknown[][]}}) => m.mock.calls.map((c) => c[0]);

beforeEach(() => {
    jest.resetAllMocks();
    crm.loadCrm.mockResolvedValue(undefined as never);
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

describe('H9.11 edge: heading and loading', () => {
    test('exactly one h2 and it reads "CRM"', () => {
        show();
        expect(Array.from(document.querySelectorAll('h2')).map((h) => h.textContent)).toEqual(['CRM']);
    });

    test('mount loads crm, contacts and people once each with the team id', () => {
        show();
        expect(teamsOf(crm.loadCrm)).toEqual(['t1']);
        expect(teamsOf(contacts.loadContacts)).toEqual(['t1']);
        expect(teamsOf(people.loadPeople)).toEqual(['t1']);
    });

    test('a team change loads all three for the new team; switching back loads again', () => {
        show();
        switchTeam('t2');
        switchTeam('t1');
        for (const m of [crm.loadCrm, contacts.loadContacts, people.loadPeople]) {
            expect(teamsOf(m)).toEqual(['t1', 't2', 't1']);
        }
    });

    test('a host update or rerender with the same team does not reload', () => {
        const {rerender} = show();
        switchTeam('t1');
        rerender(<CrmMain/>);
        for (const m of [crm.loadCrm, contacts.loadContacts, people.loadPeople]) {
            expect(m).toHaveBeenCalledTimes(1);
        }
    });

    test('tab switches do not reload', () => {
        show();
        for (const name of [...ORDER].reverse()) {
            fireEvent.click(screen.getByRole('tab', {name}));
        }
        for (const m of [crm.loadCrm, contacts.loadContacts, people.loadPeople]) {
            expect(m).toHaveBeenCalledTimes(1);
        }
    });

    test('no team id: no loads; a later team triggers them', () => {
        currentTeam = '';
        show();
        expect(crm.loadCrm).not.toHaveBeenCalled();
        expect(contacts.loadContacts).not.toHaveBeenCalled();
        expect(people.loadPeople).not.toHaveBeenCalled();
        switchTeam('t3');
        expect(teamsOf(crm.loadCrm)).toEqual(['t3']);
        expect(teamsOf(contacts.loadContacts)).toEqual(['t3']);
        expect(teamsOf(people.loadPeople)).toEqual(['t3']);
    });

    test('every loader rejecting is swallowed; page still renders', async () => {
        crm.loadCrm.mockRejectedValue(new Error('crm down'));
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
            expect(screen.getByRole('heading', {name: 'CRM'})).toBeTruthy();
            expect(panelText()).toEqual(['LEADS PANEL t1']);
        } finally {
            process.off('unhandledRejection', unhandled);
        }
    });

    test('one loader rejecting does not stop the other two', () => {
        crm.loadCrm.mockRejectedValue(new Error('crm down'));
        show();
        expect(contacts.loadContacts).toHaveBeenCalledWith('t1');
        expect(people.loadPeople).toHaveBeenCalledWith('t1');
    });
});

describe('H9.11 edge: error banner precedence', () => {
    const cases: Array<[string, [string, string, string], string | null]> = [
        ['all empty: no banner', ['', '', ''], null],
        ['crm only', ['crm failed', '', ''], 'crm failed'],
        ['contacts only', ['', 'contacts failed', ''], 'contacts failed'],
        ['people only', ['', '', 'people failed'], 'people failed'],
        ['crm beats contacts and people', ['crm failed', 'contacts failed', 'people failed'], 'crm failed'],
        ['contacts beats people', ['', 'contacts failed', 'people failed'], 'contacts failed'],
        ['crm beats people', ['crm failed', '', 'people failed'], 'crm failed'],
    ];
    test.each(cases)('%s', (_name, errs, expected) => {
        show(...errs);
        const alerts = screen.queryAllByRole('alert').map((a) => a.textContent);
        expect(alerts).toEqual(expected === null ? [] : [expected]);
    });

    test('banner sits outside the tab panel and survives tab switches', () => {
        show('crm failed');
        const alert = screen.getByRole('alert');
        expect(screen.getByRole('tabpanel').contains(alert)).toBe(false);
        fireEvent.click(screen.getByRole('tab', {name: 'Funnels'}));
        expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['crm failed']);
    });

    test('banner follows the stores: falls back to the next error when crm clears, then none', () => {
        const {rerender} = show('crm failed', '', 'people failed');
        expect(screen.getByRole('alert').textContent).toBe('crm failed');
        errors('', '', 'people failed');
        rerender(<CrmMain/>);
        expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['people failed']);
        errors();
        rerender(<CrmMain/>);
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('H9.11 edge: tabs', () => {
    test('one tablist with exactly 3 type=button tabs in order', () => {
        show();
        expect(screen.getAllByRole('tablist').length).toBe(1);
        expect(tabs().map((t) => t.textContent)).toEqual(ORDER);
        expect(tabs().every((t) => t.tagName === 'BUTTON' && t.type === 'button')).toBe(true);
    });

    test('Leads is the default; aria-selected is one true and two "false" for each choice', () => {
        show();
        expect(selected()).toEqual(['Leads']);
        for (const name of ORDER) {
            fireEvent.click(screen.getByRole('tab', {name}));
            expect(selected()).toEqual([name]);
            expect(tabs().filter((t) => t.getAttribute('aria-selected') === 'false').length).toBe(2);
        }
    });

    test('each tab shows its own panel with the team id; one tabpanel at a time', () => {
        show();
        expect(panelText()).toEqual(['LEADS PANEL t1']);
        for (const name of ['Funnels', 'Customers', 'Leads']) {
            fireEvent.click(screen.getByRole('tab', {name}));
            expect(panelText()).toEqual([`${PANEL[name]} t1`]);
        }
    });

    test('the chosen tab survives a team change and its panel gets the new team', () => {
        show();
        fireEvent.click(screen.getByRole('tab', {name: 'Customers'}));
        switchTeam('t2');
        expect(selected()).toEqual(['Customers']);
        expect(panelText()).toEqual(['CUSTOMERS PANEL t2']);
    });

    test('no team: the default panel still renders with an empty team id', () => {
        currentTeam = '';
        show();
        expect(panelText()).toEqual(['LEADS PANEL ']);
    });

    test('keyboard: Tab reaches the tabs in order, Enter and Space activate', async () => {
        const user = userEvent.setup();
        show();
        tabs()[0].focus();
        await user.tab();
        expect(document.activeElement?.textContent).toBe('Customers');
        await user.keyboard('{Enter}');
        expect(selected()).toEqual(['Customers']);
        await user.tab();
        expect(document.activeElement?.textContent).toBe('Funnels');
        await user.keyboard(' ');
        expect(selected()).toEqual(['Funnels']);
        expect(panelText()).toEqual(['FUNNELS PANEL t1']);
    });
});

describe('H9.11 edge: static guard', () => {
    const src = fs.readFileSync(path.join(__dirname, 'crm_main.tsx'), 'utf8');

    test('no sp.errorText of its own and no toLocale*String', () => {
        expect(src).not.toMatch(/\bsp\.errorText\b/);
        expect(src).not.toMatch(/toLocale\w*String/);
    });

    test('exactly one ErrorBanner element', () => {
        expect((src.match(/<ErrorBanner\b/g) ?? []).length).toBe(1);
    });
});
