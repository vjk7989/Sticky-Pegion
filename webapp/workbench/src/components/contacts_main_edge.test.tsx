// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import ContactsMain from './contacts_main';
import {setHostStore} from './tracker_main';

import * as store from '../people_store';

jest.mock('./people_tab', () => () => <div>{'PEOPLE PANEL'}</div>);
jest.mock('./external_contacts_tab', () => () => <div>{'CONTACTS PANEL'}</div>);
jest.mock('./departments_tab', () => () => <div>{'DEPARTMENTS PANEL'}</div>);
jest.mock('./org_chart', () => () => <div>{'ORG PANEL'}</div>);
jest.mock('./time_off_tab', () => () => <div>{'TIMEOFF PANEL'}</div>);
jest.mock('../people_store', () => ({usePeople: jest.fn(), loadPeople: jest.fn()}));
const mocked = store as jest.Mocked<typeof store>;

const ORDER = ['People', 'Contacts', 'Departments', 'Org chart', 'Time off'];
const PANEL: Record<string, string> = {People: 'PEOPLE PANEL', Contacts: 'CONTACTS PANEL', Departments: 'DEPARTMENTS PANEL', 'Org chart': 'ORG PANEL', 'Time off': 'TIMEOFF PANEL'};

// A host store whose current team can be changed from the test.
let currentTeam = 't1';
let listeners: Array<() => void> = [];
const switchTeam = (id: string) => act(() => {
    currentTeam = id;
    listeners.forEach((l) => l());
});

const people = (error = '') => mocked.usePeople.mockReturnValue({teamId: currentTeam, users: [], profiles: {}, departments: [], canAdmin: false, loading: false, error});
const show = (error = '') => {
    people(error);
    return render(<ContactsMain/>);
};

const tabs = () => screen.getAllByRole('tab') as HTMLButtonElement[];
const selected = () => tabs().filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.textContent);
const panelText = () => screen.getAllByRole('tabpanel').map((p) => p.textContent);

beforeEach(() => {
    jest.resetAllMocks();
    mocked.loadPeople.mockResolvedValue(undefined as never);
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

describe('H8.15 edge: heading and loading', () => {
    test('exactly one h2 and it reads "Contacts"', () => {
        show();
        const h2s = Array.from(document.querySelectorAll('h2'));
        expect(h2s.map((h) => h.textContent)).toEqual(['Contacts']);
    });

    test('loadPeople once on mount with the team id', () => {
        show();
        expect(mocked.loadPeople).toHaveBeenCalledTimes(1);
        expect(mocked.loadPeople).toHaveBeenCalledWith('t1');
    });

    test('a team change loads the new team once; switching back loads again', () => {
        show();
        switchTeam('t2');
        expect(mocked.loadPeople.mock.calls.map((c) => c[0])).toEqual(['t1', 't2']);
        switchTeam('t1');
        expect(mocked.loadPeople.mock.calls.map((c) => c[0])).toEqual(['t1', 't2', 't1']);
    });

    test('a host update with the same team does not reload', () => {
        show();
        switchTeam('t1');
        expect(mocked.loadPeople).toHaveBeenCalledTimes(1);
    });

    test('tab switches do not reload', () => {
        show();
        for (const name of [...ORDER].reverse()) {
            fireEvent.click(screen.getByRole('tab', {name}));
        }
        fireEvent.click(screen.getByRole('tab', {name: 'People'}));
        expect(mocked.loadPeople).toHaveBeenCalledTimes(1);
    });

    test('no team id: no load', () => {
        currentTeam = '';
        show();
        expect(mocked.loadPeople).not.toHaveBeenCalled();
    });

    test('a rejected loadPeople is swallowed (no unhandled rejection, page still renders)', async () => {
        mocked.loadPeople.mockRejectedValue(new Error('down'));
        show();
        await act(async () => {});
        expect(screen.getByRole('heading', {name: 'Contacts'})).toBeTruthy();
        expect(panelText()).toEqual(['PEOPLE PANEL']);
    });
});

describe('H8.15 edge: error banner', () => {
    test('one banner with the store error, placed outside the tab panel', () => {
        show('people failed');
        const alerts = screen.getAllByRole('alert');
        expect(alerts.length).toBe(1);
        expect(alerts[0].textContent).toBe('people failed');
        expect(screen.getByRole('tabpanel').contains(alerts[0])).toBe(false);
    });

    test('the banner stays across tab switches', () => {
        show('people failed');
        fireEvent.click(screen.getByRole('tab', {name: 'Time off'}));
        expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['people failed']);
    });

    test('the banner follows the store: appears, then clears on ""', () => {
        const {rerender} = show('');
        expect(screen.queryByRole('alert')).toBeNull();
        people('late error');
        rerender(<ContactsMain/>);
        expect(screen.getByRole('alert').textContent).toBe('late error');
        people('');
        rerender(<ContactsMain/>);
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('H8.15 edge: tabs', () => {
    test('one tablist with exactly 5 tab buttons in order, all type=button', () => {
        show();
        expect(screen.getAllByRole('tablist').length).toBe(1);
        expect(tabs().map((t) => t.textContent)).toEqual(ORDER);
        expect(tabs().every((t) => t.tagName === 'BUTTON' && t.type === 'button')).toBe(true);
    });

    test('aria-selected is exactly one true and four "false" for each tab choice', () => {
        show();
        expect(selected()).toEqual(['People']);
        for (const name of ORDER) {
            fireEvent.click(screen.getByRole('tab', {name}));
            expect(selected()).toEqual([name]);
            expect(tabs().filter((t) => t.getAttribute('aria-selected') === 'false').length).toBe(4);
        }
    });

    test('each tab shows its own panel; one tabpanel at a time', () => {
        show();
        expect(panelText()).toEqual(['PEOPLE PANEL']);
        for (const name of ['Time off', 'Departments', 'Org chart', 'Contacts', 'People']) {
            fireEvent.click(screen.getByRole('tab', {name}));
            expect(panelText()).toEqual([PANEL[name]]);
        }
    });

    test('clicking the active tab keeps it active', () => {
        show();
        fireEvent.click(screen.getByRole('tab', {name: 'Departments'}));
        fireEvent.click(screen.getByRole('tab', {name: 'Departments'}));
        expect(selected()).toEqual(['Departments']);
        expect(panelText()).toEqual(['DEPARTMENTS PANEL']);
    });

    test('the chosen tab survives a team change', () => {
        show();
        fireEvent.click(screen.getByRole('tab', {name: 'Org chart'}));
        switchTeam('t2');
        expect(selected()).toEqual(['Org chart']);
        expect(panelText()).toEqual(['ORG PANEL']);
    });

    test('keyboard: Tab reaches the tabs in order, Enter and Space activate', async () => {
        const user = userEvent.setup();
        show();
        tabs()[0].focus();
        await user.tab();
        expect(document.activeElement?.textContent).toBe('Contacts');
        await user.keyboard('{Enter}');
        expect(selected()).toEqual(['Contacts']);
        await user.tab();
        await user.tab();
        expect(document.activeElement?.textContent).toBe('Org chart');
        await user.keyboard(' ');
        expect(selected()).toEqual(['Org chart']);
        expect(panelText()).toEqual(['ORG PANEL']);
    });
});

describe('H8.15 edge: static guard', () => {
    const src = fs.readFileSync(path.join(__dirname, 'contacts_main.tsx'), 'utf8');

    test('no sp.errorText of its own and no toLocale*String', () => {
        expect(src).not.toMatch(/\bsp\.errorText\b/);
        expect(src).not.toMatch(/toLocale\w*String/);
    });
});
