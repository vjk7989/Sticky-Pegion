// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import {QaRuns} from './qa_runs';

import {createIssue, createTestRun, deleteTestRun, getProjectTests, getTestRun, listTestRuns, patchTestResult} from '../client';
import type {Project, Status, TestResult, TestRunSummary} from '../types';

jest.mock('../client', () => ({
    createIssue: jest.fn(),
    createTestRun: jest.fn(),
    deleteTestRun: jest.fn(),
    getProjectTests: jest.fn(),
    getTestRun: jest.fn(),
    listTestRuns: jest.fn(),
    patchTestResult: jest.fn(),
}));

const project = {id: 'p1', identifier: 'KEY'} as Project;
const statuses = [{id: 's1'}, {id: 's2'}] as Status[];
const run = {id: 'r1', name: 'Release 1', create_at: Date.UTC(2026, 0, 5, 12), counts: {passed: 1, failed: 2, blocked: 3, untested: 4}} as TestRunSummary;

const result = (over: Partial<TestResult>) => ({
    id: 'x1', case_title: 'Log in', suite_name: 'Auth', steps: 'open\nclick', status: 'untested', note: '', issue_number: 0, ...over,
}) as TestResult;

const click = (el: HTMLElement) => act(async () => {
    fireEvent.click(el);
});
const button = (name: string) => screen.getByRole('button', {name});

async function setup(results: TestResult[] = [result({})], list: Status[] = statuses) {
    jest.mocked(getTestRun).mockResolvedValue({run, results});
    await act(async () => {
        render(
            <QaRuns
                project={project}
                statuses={list}
            />,
        );
    });
}

async function openRun(results?: TestResult[], list?: Status[]) {
    await setup(results, list);
    await click(button('Release 1'));
}

beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(listTestRuns).mockResolvedValue({runs: [run]});
});

test('lists runs with local day and counts', async () => {
    await setup();
    expect(listTestRuns).toHaveBeenCalledWith('p1');
    expect(screen.getByText('2026-01-05')).toBeTruthy();
    expect(screen.getByText('1 passed · 2 failed · 3 blocked · 4 untested')).toBeTruthy();
});

test('new run sends only checked suites, or none when all are checked', async () => {
    jest.mocked(getProjectTests).mockResolvedValue({suites: [{id: 'a', name: 'Auth'}, {id: 'b', name: 'Billing'}], cases: [], truncated: false} as never);
    await setup();

    await click(button('New run'));
    fireEvent.change(screen.getByLabelText('Run name'), {target: {value: 'Smoke'}});
    fireEvent.click(screen.getByLabelText('Billing'));
    await click(button('Create run'));
    expect(createTestRun).toHaveBeenLastCalledWith('p1', {name: 'Smoke', suite_ids: ['a']});

    await click(button('New run'));
    fireEvent.change(screen.getByLabelText('Run name'), {target: {value: 'Full'}});
    await click(button('Create run'));
    expect(createTestRun).toHaveBeenLastCalledWith('p1', {name: 'Full'});
});

test('open run groups results by suite and toggles steps', async () => {
    await openRun([result({}), result({id: 'x2', case_title: 'Pay', suite_name: 'Billing'})]);
    expect(within(screen.getByRole('region', {name: 'Auth'})).getByText('Log in')).toBeTruthy();
    expect(within(screen.getByRole('region', {name: 'Billing'})).getByText('Pay')).toBeTruthy();

    expect(screen.queryByText(/open\s+click/)).toBeNull();
    await click(button('Steps of Log in'));
    expect(screen.getByText(/open\s+click/).style.whiteSpace).toBe('pre-wrap');
});

test('status change patches and refetches', async () => {
    await openRun();
    jest.mocked(getTestRun).mockClear();
    await act(async () => {
        fireEvent.change(screen.getByLabelText('Status of Log in'), {target: {value: 'failed'}});
    });
    expect(patchTestResult).toHaveBeenCalledWith('x1', {status: 'failed'});
    expect(getTestRun).toHaveBeenCalledWith('r1');
});

test('note is saved on blur only when changed', async () => {
    await openRun();
    const note = screen.getByLabelText('Note for Log in');
    await act(async () => {
        fireEvent.blur(note);
    });
    expect(patchTestResult).not.toHaveBeenCalled();
    fireEvent.change(note, {target: {value: 'flaky'}});
    await act(async () => {
        fireEvent.blur(note);
    });
    expect(patchTestResult).toHaveBeenCalledWith('x1', {note: 'flaky'});
});

test('links and unlinks an issue', async () => {
    await openRun([result({}), result({id: 'x2', case_title: 'Pay', issue_number: 7})]);
    fireEvent.change(screen.getByLabelText('Issue number for Log in'), {target: {value: '12'}});
    await click(button('Link issue to Log in'));
    expect(patchTestResult).toHaveBeenCalledWith('x1', {issue_number: 12});

    expect(screen.getByText('KEY-7')).toBeTruthy();
    await click(button('Unlink issue from Pay'));
    expect(patchTestResult).toHaveBeenCalledWith('x2', {issue_number: 0});
});

test('creates an issue and links it', async () => {
    jest.mocked(createIssue).mockResolvedValue({number: 9} as never);
    await openRun([result({case_title: 'é'.repeat(300), note: 'boom'})]);
    await click(screen.getByRole('button', {name: /^Create issue for/}));
    expect(createIssue).toHaveBeenCalledWith('p1', {title: `Failed: ${'é'.repeat(248)}`, description: 'open\nclick\n\nboom', status_id: 's1'});
    expect(patchTestResult).toHaveBeenCalledWith('x1', {issue_number: 9});
    expect(screen.queryByRole('alert')).toBeNull();
});

test('reports an issue that was created but not linked', async () => {
    jest.mocked(createIssue).mockResolvedValue({number: 9} as never);
    jest.mocked(patchTestResult).mockRejectedValue(new Error('nope'));
    await openRun();
    await click(button('Create issue for Log in'));
    expect(screen.getByRole('alert').textContent).toBe('Issue KEY-9 created but not linked');
});

test('create issue is disabled without statuses', async () => {
    await openRun(undefined, []);
    expect((button('Create issue for Log in') as HTMLButtonElement).disabled).toBe(true);
});

test('deletes a run after inline confirm', async () => {
    await setup();
    await click(button('Delete run Release 1'));
    expect(deleteTestRun).not.toHaveBeenCalled();
    await click(button('Confirm delete run Release 1'));
    expect(deleteTestRun).toHaveBeenCalledWith('r1');
});

test('failed load is muted text, not an alert', async () => {
    jest.mocked(listTestRuns).mockRejectedValue(new Error('down'));
    await setup();
    expect(screen.getByText('Test runs are unavailable.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
});
