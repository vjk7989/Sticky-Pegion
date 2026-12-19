// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import CandidatesTab from './candidates_tab';

import * as contacts from '../contacts_store';
import * as rec from '../recruiting_store';
import type {Application, Vacancy} from '../types';

jest.mock('../contacts_store', () => ({useContacts: jest.fn(), addContact: jest.fn()}));
jest.mock('../recruiting_store', () => ({
    useRecruiting: jest.fn(),
    applicationsForCandidate: jest.requireActual('../recruiting_store').applicationsForCandidate,
}));
const mContacts = contacts as jest.Mocked<typeof contacts>;

const vacancy = {id: 'v', title: 'Dev', status: 'open', stages: [{id: 's1', name: 'Applied', position: 0}]} as unknown as Vacancy;
const app = (id: string, cand: string, over: Partial<Application> = {}) => ({id, vacancy_id: 'v', stage_id: 's1', candidate_id: cand, status: 'active', ...over}) as Application;
const cs = [
    {id: 'p1', kind: 'person', name: 'Ann Lee', email: 'ann@x.io', phone: '1'},
    {id: 'p2', kind: 'person', name: 'Bob', email: 'bob@y.io', phone: '2'},
    {id: 'o1', kind: 'organization', name: 'Acme', email: '', phone: ''},
];

const show = (list: unknown[], apps: Application[] = []) => {
    (contacts.useContacts as jest.Mock).mockReturnValue({contacts: list, loading: false});
    (rec.useRecruiting as jest.Mock).mockReturnValue({vacancies: [vacancy], applications: apps});
    render(<CandidatesTab teamId='t'/>);
};

beforeEach(() => {
    jest.clearAllMocks();
});

test('empty state', () => {
    show([]);
    expect(screen.getByText('No candidates yet.')).toBeTruthy();
});

test('lists only persons with active counts and searches by name or email', () => {
    show(cs, [app('a1', 'p1'), app('a2', 'p1', {status: 'hired'})]);
    expect(screen.queryByText(/Acme/)).toBeNull();
    expect(screen.getByText('Ann Lee', {exact: false}).closest('tr')?.textContent).toContain('1');
    fireEvent.change(screen.getByLabelText('Search candidates'), {target: {value: 'BOB@'}});
    expect(screen.queryByText('Ann Lee', {exact: false})).toBeNull();
    expect(screen.getByText('bob@y.io')).toBeTruthy();
});

test('selecting a row lists applications with vacancy and stage', () => {
    show(cs, [app('a1', 'p1', {status: 'rejected'})]);
    fireEvent.keyDown(screen.getByText('Ann Lee', {exact: false}).closest('tr') as Element, {key: 'Enter'});
    expect(screen.getByText('Applications for Ann Lee')).toBeTruthy();
    expect(screen.getByText('Dev')).toBeTruthy();
    expect(screen.getByText('Applied')).toBeTruthy();
    expect(screen.getByText('rejected')).toBeTruthy();
});

test('new candidate creates a person contact', async () => {
    show(cs);
    mContacts.addContact.mockResolvedValue(undefined as never);
    fireEvent.click(screen.getByText('New candidate'));
    fireEvent.change(screen.getByLabelText('Name', {exact: false}), {target: {value: 'Cy'}});
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(mContacts.addContact).toHaveBeenCalledWith({kind: 'person', name: 'Cy', organization_id: '', title: '', email: '', phone: '', location: '', notes: ''}));
});
