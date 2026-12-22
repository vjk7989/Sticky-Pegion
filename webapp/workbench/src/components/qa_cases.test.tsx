// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import {QaCases} from './qa_cases';

import * as client from '../client';
import type {Project, ProjectTests, TestCase, TestSuite} from '../types';

jest.mock('../client', () => ({
    getProjectTests: jest.fn(),
    createTestSuite: jest.fn(),
    renameTestSuite: jest.fn(),
    deleteTestSuite: jest.fn(),
    createTestCase: jest.fn(),
    patchTestCase: jest.fn(),
    deleteTestCase: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project = {id: 'p1'} as Project;
const suite = (id: string, name: string) => ({id, name, project_id: 'p1'}) as TestSuite;
const testCase = (id: string, suiteId: string, title: string, steps = '') => ({id, suite_id: suiteId, title, steps, project_id: 'p1'}) as TestCase;

const DATA: ProjectTests = {
    suites: [suite('s1', 'Auth'), suite('s2', 'Billing')],
    cases: [testCase('c1', 's1', 'Log in', 'open\nsubmit'), testCase('c2', 's1', 'Log out'), testCase('c3', 's2', 'Pay')],
    truncated: false,
};

const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});

const setup = async () => {
    render(<QaCases project={project}/>);
    await screen.findByRole('region', {name: 'Auth'});
};

beforeEach(() => {
    jest.resetAllMocks();
    mocked.getProjectTests.mockResolvedValue(DATA);
});

test('shows suites in server order with their own cases and pre-wrapped steps', async () => {
    await setup();
    expect(mocked.getProjectTests).toHaveBeenCalledWith('p1');
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Auth', 'Billing']);
    const auth = within(screen.getByRole('region', {name: 'Auth'}));
    expect(auth.getByText('Log in')).toBeTruthy();
    expect(auth.queryByText('Pay')).toBeNull();
    const steps = auth.getByText((_, el) => el?.textContent === 'open\nsubmit');
    expect(steps.style.whiteSpace).toBe('pre-wrap');
    expect(screen.queryByText('Showing the first 2000 cases')).toBeNull();
});

test('says when the case list is truncated', async () => {
    mocked.getProjectTests.mockResolvedValue({...DATA, truncated: true});
    await setup();
    expect(screen.getByText('Showing the first 2000 cases')).toBeTruthy();
});

test('a failed load is muted text without an alert', async () => {
    mocked.getProjectTests.mockRejectedValue(new Error('boom'));
    render(<QaCases project={project}/>);
    expect(await screen.findByText('Tests are unavailable.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
});

test('creates and renames a suite, then refetches', async () => {
    mocked.createTestSuite.mockResolvedValue(suite('s3', 'New'));
    mocked.renameTestSuite.mockResolvedValue(suite('s1', 'Login'));
    await setup();

    click('New suite');
    type('Name', 'New');
    click('Create');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocked.createTestSuite).toHaveBeenCalledWith('p1', 'New');
    expect(mocked.getProjectTests).toHaveBeenCalledTimes(2);

    click('Rename Auth');
    type('Name', 'Login');
    click('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocked.renameTestSuite).toHaveBeenCalledWith('s1', 'Login');
    expect(mocked.getProjectTests).toHaveBeenCalledTimes(3);
});

test('deletes a suite only after a confirm naming the case count', async () => {
    mocked.deleteTestSuite.mockResolvedValue();
    await setup();
    click('Delete Auth');
    expect(screen.getByText('Delete "Auth"? This also deletes 2 cases.')).toBeTruthy();
    click('Cancel delete');
    expect(mocked.deleteTestSuite).not.toHaveBeenCalled();

    click('Delete Auth');
    click('Confirm delete Auth');
    await waitFor(() => expect(mocked.getProjectTests).toHaveBeenCalledTimes(2));
    expect(mocked.deleteTestSuite).toHaveBeenCalledWith('s1');
});

test('creates, edits and deletes a case', async () => {
    mocked.createTestCase.mockResolvedValue(testCase('c4', 's2', 'Refund'));
    mocked.patchTestCase.mockResolvedValue(testCase('c1', 's1', 'Sign in'));
    mocked.deleteTestCase.mockResolvedValue();
    await setup();

    click('New case in Billing');
    type('Title', 'Refund');
    type('Steps', 'a\nb');
    click('Create');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocked.createTestCase).toHaveBeenCalledWith('s2', {title: 'Refund', steps: 'a\nb'});

    click('Edit Log in');
    expect((screen.getByLabelText('Steps') as HTMLTextAreaElement).value).toBe('open\nsubmit');
    type('Title', 'Sign in');
    click('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocked.patchTestCase).toHaveBeenCalledWith('c1', {title: 'Sign in', steps: 'open\nsubmit'});

    click('Delete Pay');
    expect(mocked.deleteTestCase).not.toHaveBeenCalled();
    click('Confirm delete Pay');
    await waitFor(() => expect(mocked.getProjectTests).toHaveBeenCalledTimes(4));
    expect(mocked.deleteTestCase).toHaveBeenCalledWith('c3');
});

test('a failed action shows the error banner', async () => {
    mocked.deleteTestCase.mockRejectedValue(new Error('nope'));
    await setup();
    click('Delete Pay');
    click('Confirm delete Pay');
    expect((await screen.findByRole('alert')).textContent).toBe('nope');
    expect(mocked.getProjectTests).toHaveBeenCalledTimes(1);
});
