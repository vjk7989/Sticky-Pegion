// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import PeopleTab from './people_tab';
import {setHostStore} from './tracker_main';

import * as store from '../people_store';
import type {PeopleState} from '../people_store';
import type {Department, HRProfile, TeamUser} from '../types';

jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    saveProfile: jest.fn(),
    displayName: jest.requireActual('../people_store').displayName,
}));
const mocked = store as jest.Mocked<typeof store>;

const user = (id: string, over: Partial<TeamUser> = {}): TeamUser => ({id, username: `${id}name`, first_name: '', last_name: '', nickname: '', position: '', ...over});
const profile = (userId: string, over: Partial<HRProfile> = {}): HRProfile => ({team_id: 't', user_id: userId, title: '', department_id: '', manager_id: '', phone: '', location: '', start_date: '', update_at: 1, ...over});
const dept = (id: string, name: string): Department => ({id, team_id: 't', parent_id: '', name, head_user_id: '', create_at: 1, update_at: 1});

const ANN = user('me', {first_name: 'Ann', last_name: 'Smith'});
const BOB = user('u2', {first_name: 'Bob', last_name: 'Jones', position: 'Core Engineer'});
const CARL = user('u3', {nickname: 'Carlito', username: 'carl'});

const base = (): PeopleState => ({
    teamId: 't',
    users: [ANN, BOB, CARL],
    profiles: {
        me: profile('me', {title: 'Chief Officer', department_id: 'd1', manager_id: 'u2', start_date: '2024-13-99', phone: '555', location: 'Oslo'}),
        u2: profile('u2', {department_id: 'gone', manager_id: 'ghost-id'}),
    },
    departments: [dept('d1', 'Research'), dept('d2', 'Sales')],
    canAdmin: false,
    loading: false,
    error: '',
});

function show(over: Partial<PeopleState> = {}, me = 'me') {
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: me}}}),
        subscribe: () => () => {},
    });
    mocked.usePeople.mockReturnValue({...base(), ...over});
    return render(<PeopleTab/>);
}

// Cells: avatar, name+handle, title, department, manager, location, phone, start date, edit.
function cells(username: string): string[] {
    const tr = screen.getByText(`@${username}`).closest('tr');
    if (!tr) {
        throw new Error('row not found');
    }
    return Array.from(tr.querySelectorAll('td')).map((td) => td.textContent || '');
}

const search = (v: string) => fireEvent.change(screen.getByLabelText('Search people'), {target: {value: v}});
const visible = () => screen.queryAllByText(/^@/).map((n) => n.textContent);

beforeEach(() => {
    jest.resetAllMocks();
    mocked.saveProfile.mockResolvedValue(undefined as never);
});

describe('search', () => {
    test('matches display name case-insensitively', () => {
        show();
        search('aNN sMITH');
        expect(visible()).toEqual(['@mename']);
    });

    test('matches a nickname-based display name', () => {
        show();
        search('CARLITO');
        expect(visible()).toEqual(['@carl']);
    });

    test('matches username', () => {
        show();
        search('U2NAME');
        expect(visible()).toEqual(['@u2name']);
    });

    test('matches profile title', () => {
        show();
        search('chief');
        expect(visible()).toEqual(['@mename']);
    });

    test('matches core position when the profile title is empty', () => {
        show();
        search('core ENGINEER');
        expect(visible()).toEqual(['@u2name']);
    });

    test('matches department name', () => {
        show();
        search('research');
        expect(visible()).toEqual(['@mename']);
    });

    test('does not match manager, phone or location', () => {
        show();
        search('jones');
        expect(visible()).toEqual(['@u2name']);
        search('555');
        expect(visible()).toEqual([]);
        search('oslo');
        expect(visible()).toEqual([]);
    });

    test('surrounding whitespace is trimmed and a blank term shows everyone', () => {
        show();
        search('   ann   ');
        expect(visible()).toEqual(['@mename']);
        search('   ');
        expect(visible()).toHaveLength(3);
    });

    test('no match shows the empty state and no table', () => {
        show();
        search('zzz');
        expect(screen.getByText('No people found.')).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
    });
});

describe('row cells', () => {
    test('profile title wins over position, empty profile title falls back to position', () => {
        show({users: [user('p1', {position: 'Pos1'}), user('p2', {position: 'Pos2'})], profiles: {p1: profile('p1', {title: 'Real'}), p2: profile('p2')}});
        expect(cells('p1name')[2]).toBe('Real');
        expect(cells('p2name')[2]).toBe('Pos2');
    });

    test('no profile at all falls back to position and blank cells', () => {
        show();
        expect(cells('carl')).toEqual(['', 'Carlito@carl', '', '', '', '', '', '', '']);
    });

    test('unknown department shows empty', () => {
        show();
        expect(cells('u2name')[3]).toBe('');
    });

    test('known department shows its name', () => {
        show();
        expect(cells('mename')[3]).toBe('Research');
    });

    test('manager shows display name when known, raw id when unknown', () => {
        show();
        expect(cells('mename')[4]).toBe('Bob Jones');
        expect(cells('u2name')[4]).toBe('ghost-id');
    });

    test('start date shows the raw string, location and phone show as is', () => {
        show();
        const c = cells('mename');
        expect(c[7]).toBe('2024-13-99');
        expect(c[5]).toBe('Oslo');
        expect(c[6]).toBe('555');
    });

    test('avatar uses the encoded user image url', () => {
        show({users: [user('a/b')], profiles: {}});
        const img = screen.getByText('@a/bname').closest('tr')?.querySelector('img');
        expect(img?.getAttribute('src')).toBe('/api/v4/users/a%2Fb/image');
    });
});

describe('Edit button', () => {
    test('non-admin sees Edit only on their own row', () => {
        show();
        expect(screen.getAllByRole('button', {name: /^Edit /}).map((b) => b.getAttribute('aria-label'))).toEqual(['Edit Ann Smith']);
    });

    test('non-admin not in the list sees no Edit at all', () => {
        show({}, 'stranger');
        expect(screen.queryAllByRole('button', {name: /^Edit /})).toHaveLength(0);
    });

    test('admin sees Edit on every row, labelled with the display name', () => {
        show({canAdmin: true}, 'stranger');
        const labels = screen.getAllByRole('button', {name: /^Edit /}).map((b) => b.getAttribute('aria-label')).sort();
        expect(labels).toEqual(['Edit Ann Smith', 'Edit Bob Jones', 'Edit Carlito']);
    });
});

describe('dialog', () => {
    test('admin has department, manager and start date enabled', () => {
        show({canAdmin: true});
        fireEvent.click(screen.getByLabelText('Edit Bob Jones'));
        expect((screen.getByLabelText('Department') as HTMLSelectElement).disabled).toBe(false);
        expect((screen.getByLabelText('Manager') as HTMLSelectElement).disabled).toBe(false);
        expect((screen.getByLabelText('Start date') as HTMLInputElement).disabled).toBe(false);
        expect((screen.getByLabelText('Title') as HTMLInputElement).disabled).toBe(false);
    });

    test('non-admin can still edit title, phone and location', () => {
        show();
        fireEvent.click(screen.getByLabelText('Edit Ann Smith'));
        expect((screen.getByLabelText('Title') as HTMLInputElement).disabled).toBe(false);
        expect((screen.getByLabelText('Location') as HTMLInputElement).disabled).toBe(false);
        expect((screen.getByLabelText('Start date') as HTMLInputElement).disabled).toBe(true);
    });

    test('manager options exclude the person being edited', () => {
        show({canAdmin: true});
        fireEvent.click(screen.getByLabelText('Edit Bob Jones'));
        const opts = Array.from((screen.getByLabelText('Manager') as HTMLSelectElement).options).map((o) => o.value);
        expect(opts).toEqual(['', 'me', 'u3']);
    });

    test('department options list None then every department', () => {
        show({canAdmin: true});
        fireEvent.click(screen.getByLabelText('Edit Bob Jones'));
        const opts = Array.from((screen.getByLabelText('Department') as HTMLSelectElement).options).map((o) => `${o.value}:${o.textContent}`);
        expect(opts).toEqual([':None', 'd1:Research', 'd2:Sales']);
    });

    test('admin submit for another user calls saveProfile(user.id, values)', async () => {
        show({canAdmin: true}, 'stranger');
        fireEvent.click(screen.getByLabelText('Edit Bob Jones'));
        fireEvent.change(screen.getByLabelText('Department'), {target: {value: 'd2'}});
        fireEvent.change(screen.getByLabelText('Manager'), {target: {value: 'me'}});
        fireEvent.change(screen.getByLabelText('Start date'), {target: {value: '2025-02-03'}});
        fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Lead'}});
        fireEvent.click(screen.getByText('Save'));
        await waitFor(() => expect(mocked.saveProfile).toHaveBeenCalledTimes(1));
        expect(mocked.saveProfile).toHaveBeenCalledWith('u2', {title: 'Lead', department_id: 'd2', manager_id: 'me', phone: '', location: '', start_date: '2025-02-03'});
    });

    test('a user with no profile starts from empty values', async () => {
        show({canAdmin: true});
        fireEvent.click(screen.getByLabelText('Edit Carlito'));
        fireEvent.click(screen.getByText('Save'));
        await waitFor(() => expect(mocked.saveProfile).toHaveBeenCalledWith('u3', {title: '', department_id: '', manager_id: '', phone: '', location: '', start_date: ''}));
    });
});

describe('loading and empty', () => {
    test('loading with no users shows Loading and not the empty state', () => {
        show({users: [], profiles: {}, loading: true});
        expect(screen.getByText('Loading…')).toBeTruthy();
        expect(screen.queryByText('No people found.')).toBeNull();
    });

    test('loading with users shows the table and no Loading', () => {
        show({loading: true});
        expect(screen.queryByText('Loading…')).toBeNull();
        expect(screen.getByRole('table')).toBeTruthy();
    });

    test('not loading with no users shows the empty state and no Loading', () => {
        show({users: [], profiles: {}});
        expect(screen.getByText('No people found.')).toBeTruthy();
        expect(screen.queryByText('Loading…')).toBeNull();
    });
});

describe('static rules', () => {
    const src = fs.readFileSync(path.join(__dirname, 'people_tab.tsx'), 'utf8');

    test('no sp.errorText', () => {
        expect(src.includes('sp.errorText')).toBe(false);
    });

    test('no toLocale*String', () => {
        expect((/toLocale\w*String/).test(src)).toBe(false);
    });
});
