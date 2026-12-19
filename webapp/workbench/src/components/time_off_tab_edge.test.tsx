// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import TimeOffTab from './time_off_tab';
import {setHostStore} from './tracker_main';

import * as people from '../people_store';
import * as store from '../time_off_store';
import type {TeamUser, TimeOff} from '../types';

jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    displayName: jest.requireActual('../people_store').displayName,
}));
jest.mock('../time_off_store', () => ({
    useTimeOff: jest.fn(),
    loadTimeOff: jest.fn(),
    addTimeOff: jest.fn(),
    editTimeOff: jest.fn(),
    removeTimeOff: jest.fn(),
    monthRange: jest.requireActual('../time_off_store').monthRange,
    inclusiveDays: jest.requireActual('../time_off_store').inclusiveDays,
}));
const mp = people as jest.Mocked<typeof people>;
const ms = store as jest.Mocked<typeof store>;

const entry = (id: string, userId: string, over: Partial<TimeOff> = {}): TimeOff => ({id, team_id: 't', user_id: userId, kind: 'vacation', start_date: '2025-01-10', end_date: '2025-01-12', note: '', created_by: userId, create_at: 1, update_at: 1, ...over});
const ME: TeamUser = {id: 'me', username: 'me', first_name: 'Ann', last_name: 'Doe', nickname: '', position: ''};
const BOB: TeamUser = {id: 'bob', username: 'bobby', first_name: '', last_name: '', nickname: '', position: ''};

const show = ({canAdmin = false, entries = [] as TimeOff[], loading = false, users = [ME, BOB]} = {}) => {
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    });
    mp.usePeople.mockReturnValue({teamId: 't', users, profiles: {}, departments: [], canAdmin, loading: false, error: ''});
    ms.useTimeOff.mockReturnValue({teamId: 't', from: '', to: '', entries, loading, error: ''});
    return render(<TimeOffTab/>);
};

const at = (d: Date) => jest.useFakeTimers().setSystemTime(d);
const prev = () => fireEvent.click(screen.getByLabelText('Previous month'));
const next = () => fireEvent.click(screen.getByLabelText('Next month'));
const cells = (rowIndex: number) => within(screen.getAllByRole('row')[rowIndex + 1]).getAllByRole('cell').map((c) => c.textContent);

beforeEach(() => {
    jest.resetAllMocks();
    at(new Date(2025, 0, 15));
});

afterEach(() => {
    jest.useRealTimers();
});

describe('H8.20 edge: month cursor', () => {
    test('starts at the current local month at the last minute of the month', () => {
        at(new Date(2025, 0, 31, 23, 59));
        show();
        expect(screen.getByText('January 2025')).toBeTruthy();
        expect(ms.loadTimeOff).toHaveBeenCalledTimes(1);
        expect(ms.loadTimeOff).toHaveBeenCalledWith('t', '2025-01-01', '2025-01-31');
    });

    test('starts at the current local month at the first minute of the month', () => {
        at(new Date(2025, 11, 1, 0, 1));
        show();
        expect(screen.getByText('December 2025')).toBeTruthy();
    });

    test('January back to December of the previous year, then forward again', () => {
        show();
        prev();
        expect(screen.getByText('December 2024')).toBeTruthy();
        expect(ms.loadTimeOff).toHaveBeenLastCalledWith('t', '2024-12-01', '2024-12-31');
        next();
        expect(screen.getByText('January 2025')).toBeTruthy();
        expect(ms.loadTimeOff).toHaveBeenLastCalledWith('t', '2025-01-01', '2025-01-31');
    });

    test('December forward to January of the next year', () => {
        at(new Date(2025, 11, 10));
        show();
        next();
        expect(screen.getByText('January 2026')).toBeTruthy();
        expect(ms.loadTimeOff).toHaveBeenLastCalledWith('t', '2026-01-01', '2026-01-31');
    });

    test('each change calls loadTimeOff once more with the new range', () => {
        show();
        expect(ms.loadTimeOff).toHaveBeenCalledTimes(1);
        next();
        next();
        prev();
        expect(ms.loadTimeOff.mock.calls.map((c) => c[1])).toEqual(['2025-01-01', '2025-02-01', '2025-03-01', '2025-02-01']);
        expect(ms.loadTimeOff.mock.calls.every((c) => c[0] === 't')).toBe(true);
    });

    test('leap February ends on the 29th, a common one on the 28th', () => {
        at(new Date(2024, 1, 5));
        show();
        expect(ms.loadTimeOff).toHaveBeenLastCalledWith('t', '2024-02-01', '2024-02-29');
        for (let i = 0; i < 12; i++) {
            next();
        }
        expect(screen.getByText('February 2025')).toBeTruthy();
        expect(ms.loadTimeOff).toHaveBeenLastCalledWith('t', '2025-02-01', '2025-02-28');
    });

    test('label uses fixed English month names for all twelve months', () => {
        const names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
        show();
        for (let i = 0; i < 12; i++) {
            expect(screen.getByText(`${names[i]} 2025`)).toBeTruthy();
            next();
        }
        expect(screen.getByText('January 2026')).toBeTruthy();
    });

    test('24 steps back crosses two year boundaries', () => {
        show();
        for (let i = 0; i < 24; i++) {
            prev();
        }
        expect(screen.getByText('January 2023')).toBeTruthy();
    });
});

describe('H8.20 edge: rows', () => {
    test('row cells: displayName, type label, raw dates, inclusive days, note', () => {
        show({entries: [entry('e1', 'me', {kind: 'sick', start_date: '2025-01-05', end_date: '2025-01-05', note: 'flu'})]});
        expect(cells(0).slice(0, 6)).toEqual(['Ann Doe', 'Sick', '2025-01-05', '2025-01-05', '1', 'flu']);
    });

    test('username fallback for a user without names; raw id for an unknown user', () => {
        show({entries: [entry('e1', 'bob'), entry('e2', 'stranger')]});
        expect(cells(0)[0]).toBe('bobby');
        expect(cells(1)[0]).toBe('stranger');
    });

    test('every kind maps to its label', () => {
        show({entries: [
            entry('a', 'me', {kind: 'vacation'}),
            entry('b', 'me', {kind: 'sick'}),
            entry('c', 'me', {kind: 'personal'}),
            entry('d', 'me', {kind: 'other'}),
        ]});
        expect([0, 1, 2, 3].map((i) => cells(i)[1])).toEqual(['Vacation', 'Sick', 'Personal', 'Other']);
    });

    test('days count across a leap day and a year end', () => {
        show({entries: [
            entry('a', 'me', {start_date: '2024-02-28', end_date: '2024-03-01'}),
            entry('b', 'me', {start_date: '2024-12-30', end_date: '2025-01-02'}),
        ]});
        expect(cells(0)[4]).toBe('3');
        expect(cells(1)[4]).toBe('4');
    });

    test('an entry spanning a month end shows in both months when the store returns it', () => {
        const span = entry('span', 'me', {start_date: '2025-01-30', end_date: '2025-02-02'});
        show({entries: [span]});
        expect(cells(0).slice(2, 5)).toEqual(['2025-01-30', '2025-02-02', '4']);
        next();
        expect(screen.getByText('February 2025')).toBeTruthy();
        expect(cells(0).slice(2, 5)).toEqual(['2025-01-30', '2025-02-02', '4']);
    });

    test('empty month text, and Loading instead of it while loading with no entries', () => {
        const {unmount} = show();
        expect(screen.getByText('No time off this month.')).toBeTruthy();
        unmount();
        show({loading: true});
        expect(screen.queryByText('No time off this month.')).toBeNull();
        expect(screen.getByText('Loading…')).toBeTruthy();
    });

    test('loading with entries keeps the table and shows neither Loading nor empty text', () => {
        show({loading: true, entries: [entry('e1', 'me')]});
        expect(screen.queryByText('Loading…')).toBeNull();
        expect(screen.queryByText('No time off this month.')).toBeNull();
        expect(screen.getAllByRole('row').length).toBe(2);
    });
});

describe('H8.20 edge: Add', () => {
    test('non-admin: no Person field; kind, from and to required; note maxLength 255', () => {
        show();
        fireEvent.click(screen.getByText('Add'));
        const dlg = within(screen.getByRole('dialog'));
        expect(dlg.queryByLabelText('Person')).toBeNull();
        expect((dlg.getByLabelText('Type') as HTMLSelectElement).value).toBe('vacation');
        expect((dlg.getByLabelText('Type') as HTMLSelectElement).required).toBe(true);
        expect((dlg.getByLabelText('From') as HTMLInputElement).required).toBe(true);
        expect((dlg.getByLabelText('To') as HTMLInputElement).required).toBe(true);
        expect((dlg.getByLabelText('Note') as HTMLInputElement).maxLength).toBe(255);
        const add = dlg.getByRole('button', {name: 'Add'}) as HTMLButtonElement;
        expect(add.disabled).toBe(true);
        fireEvent.change(dlg.getByLabelText('From'), {target: {value: '2025-01-20'}});
        expect(add.disabled).toBe(true);
        fireEvent.change(dlg.getByLabelText('To'), {target: {value: '2025-01-21'}});
        expect(add.disabled).toBe(false);
        fireEvent.change(dlg.getByLabelText('From'), {target: {value: ''}});
        expect(add.disabled).toBe(true);
    });

    test('non-admin submit sends no user_id (me) and the typed values', async () => {
        ms.addTimeOff.mockResolvedValue(undefined as never);
        show();
        fireEvent.click(screen.getByText('Add'));
        const dlg = within(screen.getByRole('dialog'));
        fireEvent.change(dlg.getByLabelText('Type'), {target: {value: 'personal'}});
        fireEvent.change(dlg.getByLabelText('From'), {target: {value: '2025-01-20'}});
        fireEvent.change(dlg.getByLabelText('To'), {target: {value: '2025-01-22'}});
        fireEvent.change(dlg.getByLabelText('Note'), {target: {value: 'move'}});
        fireEvent.click(dlg.getByRole('button', {name: 'Add'}));
        await waitFor(() => expect(ms.addTimeOff).toHaveBeenCalledTimes(1));
        const sent = ms.addTimeOff.mock.calls[0][0] as unknown as Record<string, unknown>;
        expect(sent.user_id === undefined || sent.user_id === '').toBe(true);
        expect(sent).toMatchObject({kind: 'personal', start_date: '2025-01-20', end_date: '2025-01-22', note: 'move'});
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    test('admin: Person select lists users, defaults to me, and sends the chosen person', async () => {
        ms.addTimeOff.mockResolvedValue(undefined as never);
        show({canAdmin: true});
        fireEvent.click(screen.getByText('Add'));
        const dlg = within(screen.getByRole('dialog'));
        const person = dlg.getByLabelText('Person') as HTMLSelectElement;
        expect(Array.from(person.options).map((o) => [o.value, o.textContent])).toEqual([['me', 'Ann Doe'], ['bob', 'bobby']]);
        expect(person.value).toBe('me');
        fireEvent.change(person, {target: {value: 'bob'}});
        fireEvent.change(dlg.getByLabelText('From'), {target: {value: '2025-01-20'}});
        fireEvent.change(dlg.getByLabelText('To'), {target: {value: '2025-01-20'}});
        fireEvent.click(dlg.getByRole('button', {name: 'Add'}));
        await waitFor(() => expect(ms.addTimeOff).toHaveBeenCalledTimes(1));
        expect(ms.addTimeOff.mock.calls[0][0]).toMatchObject({user_id: 'bob', kind: 'vacation', start_date: '2025-01-20', end_date: '2025-01-20'});
    });

    test('an add reject keeps the dialog open with the message', async () => {
        ms.addTimeOff.mockRejectedValue(new Error('end before start'));
        show();
        fireEvent.click(screen.getByText('Add'));
        const dlg = within(screen.getByRole('dialog'));
        fireEvent.change(dlg.getByLabelText('From'), {target: {value: '2025-01-22'}});
        fireEvent.change(dlg.getByLabelText('To'), {target: {value: '2025-01-20'}});
        fireEvent.click(dlg.getByRole('button', {name: 'Add'}));
        expect((await dlg.findByRole('alert')).textContent).toBe('end before start');
    });
});

describe('H8.20 edge: Edit and Delete rights', () => {
    test('non-admin: actions only on own rows, none on others or unknown users', () => {
        show({entries: [entry('mine', 'me'), entry('bobs', 'bob'), entry('ghost', 'stranger')]});
        expect(screen.getByLabelText('Edit time off mine')).toBeTruthy();
        expect(screen.getByLabelText('Delete time off mine')).toBeTruthy();
        for (const id of ['bobs', 'ghost']) {
            expect(screen.queryByLabelText(`Edit time off ${id}`)).toBeNull();
            expect(screen.queryByLabelText(`Delete time off ${id}`)).toBeNull();
        }
    });

    test('ownership is by user_id, not created_by', () => {
        show({entries: [entry('byAdminForMe', 'me', {created_by: 'admin'}), entry('byMeForBob', 'bob', {created_by: 'me'})]});
        expect(screen.getByLabelText('Edit time off byAdminForMe')).toBeTruthy();
        expect(screen.queryByLabelText('Edit time off byMeForBob')).toBeNull();
    });

    test('admin: actions on every row', () => {
        show({canAdmin: true, entries: [entry('mine', 'me'), entry('bobs', 'bob'), entry('ghost', 'stranger')]});
        for (const id of ['mine', 'bobs', 'ghost']) {
            expect(screen.getByLabelText(`Edit time off ${id}`)).toBeTruthy();
            expect(screen.getByLabelText(`Delete time off ${id}`)).toBeTruthy();
        }
    });

    test('Edit prefills the entry and sends kind, dates and note by id, with no Person field', async () => {
        ms.editTimeOff.mockResolvedValue(undefined as never);
        show({canAdmin: true, entries: [entry('e1', 'bob', {kind: 'sick', note: 'x'})]});
        fireEvent.click(screen.getByLabelText('Edit time off e1'));
        const dlg = within(screen.getByRole('dialog'));
        expect(dlg.queryByLabelText('Person')).toBeNull();
        expect((dlg.getByLabelText('Type') as HTMLSelectElement).value).toBe('sick');
        expect((dlg.getByLabelText('From') as HTMLInputElement).value).toBe('2025-01-10');
        fireEvent.change(dlg.getByLabelText('To'), {target: {value: '2025-01-14'}});
        fireEvent.click(dlg.getByRole('button', {name: 'Save'}));
        await waitFor(() => expect(ms.editTimeOff).toHaveBeenCalledTimes(1));
        expect(ms.editTimeOff).toHaveBeenCalledWith('e1', {kind: 'sick', start_date: '2025-01-10', end_date: '2025-01-14', note: 'x'});
    });

    test('Cancel delete calls nothing; confirm deletes by id with no alert', async () => {
        ms.removeTimeOff.mockResolvedValue(undefined as never);
        show({entries: [entry('mine', 'me')]});
        fireEvent.click(screen.getByLabelText('Delete time off mine'));
        fireEvent.click(screen.getByLabelText('Cancel delete'));
        expect(ms.removeTimeOff).not.toHaveBeenCalled();
        expect(screen.getByLabelText('Delete time off mine')).toBeTruthy();
        fireEvent.click(screen.getByLabelText('Delete time off mine'));
        await act(async () => {
            fireEvent.click(screen.getByLabelText('Confirm delete time off mine'));
        });
        expect(ms.removeTimeOff).toHaveBeenCalledWith('mine');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('delete reject: message shown, non-Error gives the generic text', async () => {
        ms.removeTimeOff.mockRejectedValueOnce('raw');
        show({entries: [entry('mine', 'me')]});
        fireEvent.click(screen.getByLabelText('Delete time off mine'));
        fireEvent.click(screen.getByLabelText('Confirm delete time off mine'));
        expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong');
        expect(screen.getByLabelText('Delete time off mine')).toBeTruthy();
    });
});

describe('H8.20 edge: static guard', () => {
    const src = fs.readFileSync(path.join(__dirname, 'time_off_tab.tsx'), 'utf8');

    test('no sp.errorText and no toLocale*String', () => {
        expect(src).not.toMatch(/\bsp\.errorText\b/);
        expect(src).not.toMatch(/toLocale\w*String/);
    });
});
