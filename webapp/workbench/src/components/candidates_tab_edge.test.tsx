// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import CandidatesTab from './candidates_tab';

import * as contacts from '../contacts_store';
import * as rec from '../recruiting_store';

jest.mock('../contacts_store', () => ({useContacts: jest.fn(), addContact: jest.fn()}));
jest.mock('../recruiting_store', () => ({
    useRecruiting: jest.fn(),
    applicationsForCandidate: jest.requireActual('../recruiting_store').applicationsForCandidate,
}));
const mAdd = contacts.addContact as jest.Mock;

const person = (id: string, name: string, email = '', phone = '') => ({id, kind: 'person', name, email, phone});
const org = (id: string, name: string, email = '') => ({id, kind: 'organization', name, email, phone: ''});
const app = (id: string, over = {}) => ({id, vacancy_id: 'v1', stage_id: 's1', candidate_id: 'p1', status: 'active', ...over});
const VACANCIES = [
    {id: 'v1', title: 'Dev', status: 'open', stages: [{id: 's1', name: 'Applied', position: 0}, {id: 's2', name: 'Interview', position: 1}]},
    {id: 'v2', title: 'Designer', status: 'closed', stages: [{id: 'd1', name: 'Screening', position: 0}]},
];

let contactsNow: unknown[] = [];
let appsNow: unknown[] = [];

const ui = (teamId = 't') => <CandidatesTab teamId={teamId}/>;

const show = (people: unknown[], apps: unknown[] = [], extra: unknown[] = [org('o1', 'Acme Corp', 'ann@acme.io')]) => {
    contactsNow = [...people, ...extra];
    appsNow = apps;
    (contacts.useContacts as jest.Mock).mockImplementation(() => ({contacts: contactsNow}));
    (rec.useRecruiting as jest.Mock).mockImplementation(() => ({vacancies: VACANCIES, applications: appsNow}));
    return render(ui());
};

const bodyRows = () => within(screen.getAllByRole('table')[0]).getAllByRole('row').slice(1);
const rowText = (r: HTMLElement) => within(r).getAllByRole('cell').map((c) => (c.textContent ?? '').trim());
const row = (name: string) => screen.getByText((_, el) => el?.tagName === 'TD' && (el.textContent ?? '').trim() === name && el.querySelector('.icon') !== null).closest('tr') as HTMLElement;
const search = (v: string) => fireEvent.change(screen.getByLabelText('Search candidates'), {target: {value: v}});
const names = () => bodyRows().map((r) => rowText(r)[0]);

beforeEach(() => {
    jest.clearAllMocks();
    mAdd.mockResolvedValue(undefined);
});

describe('list', () => {
    test('only persons are listed; organizations never appear', () => {
        show([person('p1', 'Ann')]);
        expect(names()).toEqual(['Ann']);
        expect(screen.queryByText(/Acme Corp/)).toBeNull();
    });

    test('"No candidates yet." when only organizations exist, and no table', () => {
        show([]);
        expect(screen.getByText('No candidates yet.')).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
    });

    test('"No candidates yet." with no contacts at all', () => {
        show([], [], []);
        expect(screen.getByText('No candidates yet.')).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
    });

    test('columns: Name, Email, Phone, Active applications; cells in order with account icon', () => {
        show([person('p1', 'Ann', 'ann@x.io', '555-1')], [app('a1')]);
        const heads = within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent);
        expect(heads).toEqual(['Name', 'Email', 'Phone', 'Active applications']);
        expect(rowText(row('Ann'))).toEqual(['Ann', 'ann@x.io', '555-1', '1']);
        expect(row('Ann').querySelector('.icon-account-outline')).toBeTruthy();
    });

    test('active count counts only active applications of that candidate, across vacancies', () => {
        show([person('p1', 'Ann'), person('p2', 'Bob'), person('p3', 'Cy')], [
            app('a1'), app('a2', {vacancy_id: 'v2', stage_id: 'd1'}), app('h', {status: 'hired'}), app('r', {status: 'rejected'}),
            app('b1', {candidate_id: 'p2', status: 'hired'}), app('x', {candidate_id: ''}),
        ]);
        expect(rowText(row('Ann'))[3]).toBe('2');
        expect(rowText(row('Bob'))[3]).toBe('0');
        expect(rowText(row('Cy'))[3]).toBe('0');
    });

    test('an application whose vacancy is unknown still counts as active', () => {
        show([person('p1', 'Ann')], [app('a1', {vacancy_id: 'gone'})]);
        expect(rowText(row('Ann'))[3]).toBe('1');
    });
});

describe('search', () => {
    test('case-insensitive on name', () => {
        show([person('p1', 'Ann Lee'), person('p2', 'Bob')]);
        search('aNN l');
        expect(names()).toEqual(['Ann Lee']);
    });

    test('case-insensitive on email', () => {
        show([person('p1', 'Ann', 'Ann@X.IO'), person('p2', 'Bob', 'b@y.io')]);
        search('ann@x');
        expect(names()).toEqual(['Ann']);
    });

    test('does not match on phone', () => {
        show([person('p1', 'Ann', '', '999')]);
        search('999');
        expect(bodyRows()).toHaveLength(0);
    });

    test('whitespace-only term shows everything; surrounding spaces are ignored', () => {
        show([person('p1', 'Ann'), person('p2', 'Bob')]);
        search('   ');
        expect(bodyRows()).toHaveLength(2);
        search('  bob  ');
        expect(names()).toEqual(['Bob']);
    });

    test('clearing the term restores all rows', () => {
        show([person('p1', 'Ann'), person('p2', 'Bob')]);
        search('bob');
        expect(bodyRows()).toHaveLength(1);
        search('');
        expect(bodyRows()).toHaveLength(2);
    });

    test('no match keeps the header but no rows, and never shows the empty-candidates text', () => {
        show([person('p1', 'Ann')]);
        search('nothing');
        expect(bodyRows()).toHaveLength(0);
        expect(screen.queryByText('No candidates yet.')).toBeNull();
    });

    test('an organization matching the term by name or email is still not listed', () => {
        show([person('p1', 'Ann')]);
        search('acme');
        expect(bodyRows()).toHaveLength(0);
    });

    test('regex-like characters are matched literally', () => {
        show([person('p1', 'A.n (x)'), person('p2', 'Abn')]);
        search('.n (');
        expect(names()).toEqual(['A.n (x)']);
    });
});

describe('selection', () => {
    test('row click lists that candidate\'s applications with vacancy, stage, status', () => {
        show([person('p1', 'Ann'), person('p2', 'Bob')], [
            app('a1', {stage_id: 's2'}), app('a2', {vacancy_id: 'v2', stage_id: 'd1', status: 'hired'}), app('other', {candidate_id: 'p2'}),
        ]);
        fireEvent.click(row('Ann'));
        expect(screen.getByText('Applications for Ann')).toBeTruthy();
        expect(row('Ann').getAttribute('aria-selected')).toBe('true');
        expect(row('Bob').getAttribute('aria-selected')).toBe('false');
        const detail = screen.getAllByRole('table')[1];
        expect(within(detail).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Vacancy', 'Stage', 'Status']);
        expect(within(detail).getAllByRole('row').slice(1).map(rowText)).toEqual([
            ['Dev', 'Interview', 'active'],
            ['Designer', 'Screening', 'hired'],
        ]);
    });

    test('Enter on a focused row selects it; other keys do not', async () => {
        const user = userEvent.setup();
        show([person('p1', 'Ann')], [app('a1')]);
        row('Ann').focus();
        await user.keyboard(' ');
        expect(screen.queryByText('Applications for Ann')).toBeNull();
        await user.keyboard('{Enter}');
        expect(screen.getByText('Applications for Ann')).toBeTruthy();
    });

    test('rows are keyboard focusable', () => {
        show([person('p1', 'Ann')]);
        expect(row('Ann').tabIndex).toBe(0);
    });

    test('no selection shows no detail', () => {
        show([person('p1', 'Ann')], [app('a1')]);
        expect(screen.queryByText(/Applications for/)).toBeNull();
        expect(screen.getAllByRole('table')).toHaveLength(1);
    });

    test('"No applications for this candidate." when the candidate has none', () => {
        show([person('p1', 'Ann'), person('p2', 'Bob')], [app('a1')]);
        fireEvent.click(row('Bob'));
        expect(screen.getByText('No applications for this candidate.')).toBeTruthy();
        expect(screen.getAllByRole('table')).toHaveLength(1);
    });

    test('rejected and hired applications are listed in the detail, not only active ones', () => {
        show([person('p1', 'Ann')], [app('r', {status: 'rejected'}), app('h', {status: 'hired'})]);
        fireEvent.click(row('Ann'));
        const detail = screen.getAllByRole('table')[1];
        expect(within(detail).getAllByRole('row').slice(1).map((r) => rowText(r)[2])).toEqual(['rejected', 'hired']);
        expect(rowText(row('Ann'))[3]).toBe('0');
    });

    test('switching selection replaces the application list', () => {
        show([person('p1', 'Ann'), person('p2', 'Bob')], [app('a1'), app('b1', {candidate_id: 'p2', vacancy_id: 'v2', stage_id: 'd1'})]);
        fireEvent.click(row('Ann'));
        fireEvent.click(row('Bob'));
        expect(screen.getByText('Applications for Bob')).toBeTruthy();
        expect(screen.queryByText('Dev')).toBeNull();
        expect(screen.getByText('Designer')).toBeTruthy();
    });

    test('unknown stage renders a blank stage cell, no crash', () => {
        show([person('p1', 'Ann')], [app('a1', {stage_id: 'gone'})]);
        fireEvent.click(row('Ann'));
        expect(rowText(within(screen.getAllByRole('table')[1]).getAllByRole('row')[1])).toEqual(['Dev', '', 'active']);
    });

    test('unknown vacancy renders blank vacancy and stage cells, no crash', () => {
        show([person('p1', 'Ann')], [app('a1', {vacancy_id: 'gone'})]);
        fireEvent.click(row('Ann'));
        expect(rowText(within(screen.getAllByRole('table')[1]).getAllByRole('row')[1])).toEqual(['', '', 'active']);
    });

    test('a stage id from another vacancy is not shown', () => {
        show([person('p1', 'Ann')], [app('a1', {stage_id: 'd1'})]);
        fireEvent.click(row('Ann'));
        expect(rowText(within(screen.getAllByRole('table')[1]).getAllByRole('row')[1])).toEqual(['Dev', '', 'active']);
    });

    test('selected candidate removed from contacts hides the detail', () => {
        const r = show([person('p1', 'Ann'), person('p2', 'Bob')], [app('a1')]);
        fireEvent.click(row('Ann'));
        contactsNow = [person('p2', 'Bob')];
        r.rerender(ui());
        expect(screen.queryByText('Applications for Ann')).toBeNull();
    });

    test('selected candidate filtered out by search keeps its detail', () => {
        show([person('p1', 'Ann'), person('p2', 'Bob')], [app('a1')]);
        fireEvent.click(row('Ann'));
        search('bob');
        expect(screen.getByText('Applications for Ann')).toBeTruthy();
    });

    test('team change clears the selection and closes the create dialog', () => {
        const r = show([person('p1', 'Ann')], [app('a1')]);
        fireEvent.click(row('Ann'));
        fireEvent.click(screen.getByText(/New candidate/));
        r.rerender(ui('t2'));
        expect(screen.queryByText('Applications for Ann')).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('new candidate', () => {
    test('button carries the plus icon', () => {
        show([]);
        expect(screen.getByText(/New candidate/).closest('button')?.querySelector('.icon-plus')).toBeTruthy();
    });

    test('dialog fields Name (required), Email, Phone; Create disabled until a non-blank name', () => {
        show([]);
        fireEvent.click(screen.getByText(/New candidate/));
        const d = within(screen.getByRole('dialog'));
        expect(d.getByText('New candidate')).toBeTruthy();
        const create = d.getByText('Create') as HTMLButtonElement;
        expect(create.disabled).toBe(true);
        fireEvent.change(d.getByLabelText('Name'), {target: {value: '   '}});
        expect(create.disabled).toBe(true);
        fireEvent.submit(screen.getByRole('dialog'));
        expect(mAdd).not.toHaveBeenCalled();
        fireEvent.change(d.getByLabelText('Name'), {target: {value: 'N'}});
        expect(create.disabled).toBe(false);
        expect(d.getByLabelText('Email')).toBeTruthy();
        expect(d.getByLabelText('Phone')).toBeTruthy();
    });

    test('Create calls addContact once with exactly the person payload', async () => {
        show([]);
        fireEvent.click(screen.getByText(/New candidate/));
        const d = within(screen.getByRole('dialog'));
        fireEvent.change(d.getByLabelText('Name'), {target: {value: 'Cy Doe'}});
        fireEvent.change(d.getByLabelText('Email'), {target: {value: 'cy@x.io'}});
        fireEvent.change(d.getByLabelText('Phone'), {target: {value: '42'}});
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mAdd).toHaveBeenCalledTimes(1);
        expect(mAdd.mock.calls[0][0]).toStrictEqual({kind: 'person', name: 'Cy Doe', organization_id: '', title: '', email: 'cy@x.io', phone: '42', location: '', notes: ''});
    });

    test('optional fields left empty are sent as empty strings', async () => {
        show([]);
        fireEvent.click(screen.getByText(/New candidate/));
        const d = within(screen.getByRole('dialog'));
        fireEvent.change(d.getByLabelText('Name'), {target: {value: 'Solo'}});
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(mAdd).toHaveBeenCalledTimes(1));
        expect(mAdd.mock.calls[0][0]).toStrictEqual({kind: 'person', name: 'Solo', organization_id: '', title: '', email: '', phone: '', location: '', notes: ''});
    });

    test('a rejected create keeps the dialog open with the error and the list intact', async () => {
        mAdd.mockRejectedValue(new Error('name taken'));
        show([person('p1', 'Ann')]);
        fireEvent.click(screen.getByText(/New candidate/));
        const d = within(screen.getByRole('dialog'));
        fireEvent.change(d.getByLabelText('Name'), {target: {value: 'Dup'}});
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(d.getByRole('alert').textContent).toBe('name taken'));
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(names()).toEqual(['Ann']);
    });

    test('Cancel closes without calling addContact', () => {
        show([]);
        fireEvent.click(screen.getByText(/New candidate/));
        fireEvent.click(within(screen.getByRole('dialog')).getByText('Cancel'));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mAdd).not.toHaveBeenCalled();
    });

    test('reopening the dialog starts blank', () => {
        show([]);
        fireEvent.click(screen.getByText(/New candidate/));
        fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Name'), {target: {value: 'Draft'}});
        fireEvent.click(within(screen.getByRole('dialog')).getByText('Cancel'));
        fireEvent.click(screen.getByText(/New candidate/));
        expect((within(screen.getByRole('dialog')).getByLabelText('Name') as HTMLInputElement).value).toBe('');
    });
});

describe('guards', () => {
    const src = fs.readFileSync(path.join(__dirname, 'candidates_tab.tsx'), 'utf8');
    const ALLOWED = ['magnify', 'account-outline', 'plus'];

    test('no sp.errorText and no toLocale*String', () => {
        expect(src).not.toMatch(/sp\.errorText/);
        expect(src).not.toMatch(/toLocale\w*String/);
    });

    test('only mapped icons: magnify, account-outline, plus', () => {
        const used = Array.from(src.matchAll(/icon\('([^']+)'/g)).map((m) => m[1]);
        expect(used.length).toBeGreaterThan(0);
        used.forEach((n) => expect(ALLOWED).toContain(n));
        expect(src).not.toMatch(/icon icon-(?!\$)/);
    });
});
