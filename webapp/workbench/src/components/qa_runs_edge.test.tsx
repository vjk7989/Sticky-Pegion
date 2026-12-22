// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H16.9 edge cases for QaRuns (plan docs/plans/phase-3-h16-tests.md §3.4, §5 guard ACs, §8).

import fs from 'fs';
import path from 'path';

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

const SOURCE = fs.readFileSync(path.join(__dirname, 'qa_runs.tsx'), 'utf8');

const project = {id: 'p1', identifier: 'KEY'} as Project;
const statuses = [{id: 's9'}, {id: 's1'}] as Status[];

const summary = (over: Partial<TestRunSummary> = {}) => ({
    id: 'r1', name: 'Release 1', create_at: Date.UTC(2026, 0, 5, 12), counts: {passed: 1, failed: 2, blocked: 3, untested: 4}, ...over,
}) as TestRunSummary;

const result = (over: Partial<TestResult> = {}) => ({
    id: 'x1', case_title: 'Log in', suite_name: 'Auth', steps: 'open\nclick', status: 'untested', note: '', issue_number: 0, ...over,
}) as TestResult;

const click = (el: HTMLElement) => act(async () => {
    fireEvent.click(el);
});
const button = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;
const flush = () => act(async () => {
    await Promise.resolve();
});

async function setup(results: TestResult[] = [result()], list: Status[] = statuses, runs: TestRunSummary[] = [summary()]) {
    jest.mocked(listTestRuns).mockResolvedValue({runs});
    jest.mocked(getTestRun).mockResolvedValue({run: runs[0] ?? summary(), results});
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

const suites = [{id: 'a', name: 'Auth'}, {id: 'b', name: 'Billing'}, {id: 'c', name: 'Cart'}];

async function newRun() {
    jest.mocked(getProjectTests).mockResolvedValue({suites, cases: [], truncated: false} as never);
    await setup();
    await click(button('New run'));
}

const checkbox = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const typeName = (value: string) => fireEvent.change(screen.getByLabelText('Run name'), {target: {value}});

beforeEach(() => {
    jest.resetAllMocks();
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('run list', () => {
    // Fake a local zone by shifting the local getters only; UTC getters and toISOString keep the real UTC value.
    const fakeZone = (offsetHours: number) => {
        const shifted = (d: Date) => new Date(d.getTime() + (offsetHours * 3600000));
        jest.spyOn(Date.prototype, 'getFullYear').mockImplementation(function(this: Date) {
            return shifted(this).getUTCFullYear();
        });
        jest.spyOn(Date.prototype, 'getMonth').mockImplementation(function(this: Date) {
            return shifted(this).getUTCMonth();
        });
        jest.spyOn(Date.prototype, 'getDate').mockImplementation(function(this: Date) {
            return shifted(this).getUTCDate();
        });
    };

    test.each([
        ['UTC+9 just before midnight UTC rolls to the next local day', 9, Date.UTC(2026, 0, 5, 23, 30), '2026-01-06'],
        ['UTC-5 just after midnight UTC stays on the previous local day', -5, Date.UTC(2026, 0, 5, 0, 30), '2026-01-04'],
        ['UTC-5 just after new year UTC is still December 31 locally', -5, Date.UTC(2027, 0, 1, 0, 30), '2026-12-31'],
    ])('day is the local day from create_at: %s', async (_label, offset, createAt, expected) => {
        fakeZone(offset);
        await setup(undefined, undefined, [summary({create_at: createAt})]);
        expect(screen.getByText(expected)).toBeTruthy();
    });

    test.each([
        [Date.UTC(2026, 2, 7, 23, 59, 59, 999), '2026-03-07'],
        [Date.UTC(2026, 2, 8, 0, 0, 0, 0), '2026-03-08'],
        [Date.UTC(2026, 11, 31, 23, 59), '2026-12-31'],
    ])('under jest TZ=UTC create_at %d shows zero-padded %s', async (createAt, expected) => {
        await setup(undefined, undefined, [summary({create_at: createAt})]);
        expect(screen.getByText(expected)).toBeTruthy();
    });

    test('source formats days with local getters, never toISOString, toLocale*String or getUTC*', () => {
        expect(SOURCE).not.toMatch(/toISOString|toLocale\w*String|getUTC/);
        expect(SOURCE).toMatch(/getFullYear\(\)/);
        expect(SOURCE).toMatch(/getMonth\(\) \+ 1/);
        expect(SOURCE).toMatch(/getDate\(\)/);
    });

    test.each([
        [{passed: 0, failed: 0, blocked: 0, untested: 0}, '0 passed · 0 failed · 0 blocked · 0 untested'],
        [{passed: 5, failed: 6, blocked: 7, untested: 8}, '5 passed · 6 failed · 7 blocked · 8 untested'],
        [{passed: 1000, failed: 0, blocked: 0, untested: 1}, '1000 passed · 0 failed · 0 blocked · 1 untested'],
    ])('counts text keeps passed, failed, blocked, untested order (%o)', async (counts, text) => {
        await setup(undefined, undefined, [summary({counts})]);
        expect(screen.getByText(text)).toBeTruthy();
    });

    test('an empty run list says so and lists nothing', async () => {
        await setup(undefined, undefined, []);
        expect(screen.getByText('No test runs yet.')).toBeTruthy();
        expect(screen.queryByRole('button', {name: /^Delete run/})).toBeNull();
    });
});

describe('new run', () => {
    test('every suite is checked by default and all checked omits suite_ids', async () => {
        await newRun();
        expect(suites.map((s) => checkbox(s.name).checked)).toEqual([true, true, true]);
        typeName('Full');
        await click(button('Create run'));
        expect(createTestRun).toHaveBeenCalledTimes(1);
        expect(jest.mocked(createTestRun).mock.calls[0]).toEqual(['p1', {name: 'Full'}]);
        expect(jest.mocked(createTestRun).mock.calls[0][1]).not.toHaveProperty('suite_ids');
    });

    test('unchecking sends only the checked suite_ids in suite order', async () => {
        await newRun();
        typeName('Smoke');
        fireEvent.click(checkbox('Billing'));
        await click(button('Create run'));
        expect(createTestRun).toHaveBeenCalledWith('p1', {name: 'Smoke', suite_ids: ['a', 'c']});
    });

    test('unchecking then re-checking a suite counts as all checked', async () => {
        await newRun();
        typeName('Again');
        fireEvent.click(checkbox('Cart'));
        fireEvent.click(checkbox('Cart'));
        expect(checkbox('Cart').checked).toBe(true);
        await click(button('Create run'));
        expect(createTestRun).toHaveBeenCalledWith('p1', {name: 'Again'});
    });

    test('a single checked suite is sent alone', async () => {
        await newRun();
        typeName('One');
        fireEvent.click(checkbox('Auth'));
        fireEvent.click(checkbox('Cart'));
        await click(button('Create run'));
        expect(createTestRun).toHaveBeenCalledWith('p1', {name: 'One', suite_ids: ['b']});
    });

    test('the name is trimmed before it is sent', async () => {
        await newRun();
        typeName('  Smoke  ');
        await click(button('Create run'));
        expect(createTestRun).toHaveBeenCalledWith('p1', {name: 'Smoke'});
    });

    test.each([
        ['empty', ''],
        ['spaces', '   '],
        ['tabs and newlines', '\t\n '],
    ])('Create run is disabled with a %s name and makes no call', async (_label, value) => {
        await newRun();
        typeName(value);
        expect(button('Create run').disabled).toBe(true);
        await click(button('Create run'));
        expect(createTestRun).not.toHaveBeenCalled();
    });

    test('Create run is disabled when no suite is checked and makes no call', async () => {
        await newRun();
        typeName('Smoke');
        suites.forEach((s) => fireEvent.click(checkbox(s.name)));
        expect(button('Create run').disabled).toBe(true);
        await click(button('Create run'));
        expect(createTestRun).not.toHaveBeenCalled();
        fireEvent.click(checkbox('Cart'));
        expect(button('Create run').disabled).toBe(false);
    });

    test('a one-character name is enough', async () => {
        await newRun();
        typeName('x');
        expect(button('Create run').disabled).toBe(false);
    });

    test('suites that fail to load show muted text, not an alert', async () => {
        jest.mocked(getProjectTests).mockRejectedValue(new Error('down'));
        await setup();
        await click(button('New run'));
        expect(screen.getByText('Test runs are unavailable.')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a failed create shows the error in an alert banner and keeps the form', async () => {
        await newRun();
        jest.mocked(createTestRun).mockRejectedValue(new Error('Run name taken'));
        typeName('Smoke');
        await click(button('Create run'));
        expect(screen.getByRole('alert').textContent).toBe('Run name taken');
        expect(screen.getByRole('form', {name: 'New test run'})).toBeTruthy();
    });
});

describe('open run', () => {
    test('results are grouped by suite_name in server order, not sorted', async () => {
        await openRun([
            result({id: 'z1', case_title: 'Zed one', suite_name: 'Zeta'}),
            result({id: 'a1', case_title: 'Alpha one', suite_name: 'Alpha'}),
            result({id: 'z2', case_title: 'Zed two', suite_name: 'Zeta'}),
        ]);
        const regions = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label')).filter((n) => n !== 'Test runs');
        expect(regions).toEqual(['Zeta', 'Alpha']);
        const zeta = within(screen.getByRole('region', {name: 'Zeta'}));
        expect(zeta.getAllByRole('listitem').map((li) => li.querySelector('span')?.textContent)).toEqual(['Zed one', 'Zed two']);
        expect(within(screen.getByRole('region', {name: 'Alpha'})).queryByText('Zed one')).toBeNull();
    });

    test('a run with no results shows no suite sections', async () => {
        await openRun([]);
        expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Test runs']);
    });

    test('Steps toggles open and closed and reflects aria-expanded', async () => {
        await openRun([result({steps: 'step A\nstep B'})]);
        const toggle = button('Steps of Log in');
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByText(/step A/)).toBeNull();
        await click(toggle);
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByText(/step A\s+step B/)).toBeTruthy();
        await click(toggle);
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByText(/step A/)).toBeNull();
    });

    test.each(['passed', 'failed', 'blocked'])('Status %s patches only status, once', async (status) => {
        await openRun();
        await act(async () => {
            fireEvent.change(screen.getByLabelText('Status of Log in'), {target: {value: status}});
        });
        expect(patchTestResult).toHaveBeenCalledTimes(1);
        expect(jest.mocked(patchTestResult).mock.calls[0]).toEqual(['x1', {status}]);
        expect(createIssue).not.toHaveBeenCalled();
    });

    test('Status back to untested patches only status', async () => {
        await openRun([result({status: 'failed', note: 'kept'})]);
        await act(async () => {
            fireEvent.change(screen.getByLabelText('Status of Log in'), {target: {value: 'untested'}});
        });
        expect(jest.mocked(patchTestResult).mock.calls).toEqual([['x1', {status: 'untested'}]]);
    });

    test('note blur with no change makes no call', async () => {
        await openRun([result({note: 'flaky'})]);
        const note = screen.getByLabelText('Note for Log in');
        await act(async () => {
            fireEvent.blur(note);
        });
        expect(patchTestResult).not.toHaveBeenCalled();
    });

    test('note edited and reverted to its saved value makes no call on blur', async () => {
        await openRun([result({note: 'flaky'})]);
        const note = screen.getByLabelText('Note for Log in');
        fireEvent.change(note, {target: {value: 'flaky!'}});
        fireEvent.change(note, {target: {value: 'flaky'}});
        await act(async () => {
            fireEvent.blur(note);
        });
        expect(patchTestResult).not.toHaveBeenCalled();
    });

    test('note is not saved while typing, only on blur, and patches only note', async () => {
        await openRun([result({note: 'flaky'})]);
        const note = screen.getByLabelText('Note for Log in');
        fireEvent.change(note, {target: {value: ''}});
        expect(patchTestResult).not.toHaveBeenCalled();
        await act(async () => {
            fireEvent.blur(note);
        });
        expect(jest.mocked(patchTestResult).mock.calls).toEqual([['x1', {note: ''}]]);
    });

    test('Link sends issue_number as a number', async () => {
        await openRun();
        fireEvent.change(screen.getByLabelText('Issue number for Log in'), {target: {value: '1'}});
        await click(button('Link issue to Log in'));
        expect(jest.mocked(patchTestResult).mock.calls).toEqual([['x1', {issue_number: 1}]]);
        expect(typeof (jest.mocked(patchTestResult).mock.calls[0][1] as {issue_number: unknown}).issue_number).toBe('number');
    });

    test.each([
        ['empty', ''],
        ['zero', '0'],
        ['negative', '-3'],
        ['fraction', '1.5'],
        ['tiny fraction', '0.5'],
    ])('Link is disabled for %s input and makes no call', async (_label, value) => {
        await openRun();
        fireEvent.change(screen.getByLabelText('Issue number for Log in'), {target: {value}});
        expect(button('Link issue to Log in').disabled).toBe(true);
        await click(button('Link issue to Log in'));
        expect(patchTestResult).not.toHaveBeenCalled();
    });

    test('Unlink sends issue_number 0 and nothing else', async () => {
        await openRun([result({issue_number: 7})]);
        await click(button('Unlink issue from Log in'));
        expect(jest.mocked(patchTestResult).mock.calls).toEqual([['x1', {issue_number: 0}]]);
    });

    test('a linked result shows IDENT-n and hides Link and Create issue', async () => {
        await openRun([result({issue_number: 42})]);
        expect(screen.getByText('KEY-42')).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Link issue to Log in'})).toBeNull();
        expect(screen.queryByRole('button', {name: 'Create issue for Log in'})).toBeNull();
        expect(screen.queryByLabelText('Issue number for Log in')).toBeNull();
    });

    test('an unlinked result shows no IDENT-n and no Unlink', async () => {
        await openRun();
        expect(screen.queryByText(/^KEY-/)).toBeNull();
        expect(screen.queryByRole('button', {name: 'Unlink issue from Log in'})).toBeNull();
    });

    test('a failed run load shows muted text, not an alert', async () => {
        await setup();
        jest.mocked(getTestRun).mockRejectedValue(new Error('down'));
        await click(button('Release 1'));
        expect(screen.getByText('Test runs are unavailable.')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a failed action shows an ErrorBanner alert and the next success clears it', async () => {
        await openRun();
        jest.mocked(patchTestResult).mockRejectedValueOnce(new Error('Save failed'));
        await act(async () => {
            fireEvent.change(screen.getByLabelText('Status of Log in'), {target: {value: 'failed'}});
        });
        expect(screen.getByRole('alert').textContent).toBe('Save failed');
        await act(async () => {
            fireEvent.change(screen.getByLabelText('Status of Log in'), {target: {value: 'passed'}});
        });
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('create issue', () => {
    const titleOf = async (caseTitle: string) => {
        jest.mocked(createIssue).mockResolvedValue({number: 9} as never);
        await openRun([result({case_title: caseTitle})]);
        await click(button(`Create issue for ${caseTitle}`));
        return (jest.mocked(createIssue).mock.calls[0][1] as {title: string}).title;
    };

    test.each([
        ['248 ASCII fits exactly at 256', 'a'.repeat(248), `Failed: ${'a'.repeat(248)}`],
        ['249 ASCII is cut to 256', 'a'.repeat(249), `Failed: ${'a'.repeat(248)}`],
        ['248 emoji fit at 256 runes (504 UTF-16 units)', '😀'.repeat(248), `Failed: ${'😀'.repeat(248)}`],
        ['249 emoji are cut to 248', '😀'.repeat(249), `Failed: ${'😀'.repeat(248)}`],
        ['an emoji as rune 256 is kept whole', `${'a'.repeat(247)}😀`, `Failed: ${'a'.repeat(247)}😀`],
        ['an emoji as rune 257 is dropped whole', `${'a'.repeat(248)}😀`, `Failed: ${'a'.repeat(248)}`],
        ['CJK at the boundary', '漢'.repeat(249), `Failed: ${'漢'.repeat(248)}`],
        ['a short title is untouched', 'Log in', 'Failed: Log in'],
    ])('title is Failed: + case_title cut to 256 runes: %s', async (_label, caseTitle, expected) => {
        const title = await titleOf(caseTitle);
        expect(title).toBe(expected);
        expect(Array.from(title).length).toBeLessThanOrEqual(256);
        expect(title).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    });

    test.each([
        ['steps and note', 'open\nclick', 'boom', 'open\nclick\n\nboom'],
        ['steps only', 'open\nclick', '', 'open\nclick'],
        ['note only', '', 'boom', 'boom'],
        ['neither', '', '', ''],
    ])('description is steps + note: %s', async (_label, steps, note, expected) => {
        jest.mocked(createIssue).mockResolvedValue({number: 9} as never);
        await openRun([result({steps, note})]);
        await click(button('Create issue for Log in'));
        expect((jest.mocked(createIssue).mock.calls[0][1] as {description: string}).description).toBe(expected);
    });

    test('status_id is statuses[0].id and the patch uses the returned number', async () => {
        jest.mocked(createIssue).mockResolvedValue({number: 31} as never);
        await openRun();
        await click(button('Create issue for Log in'));
        expect(jest.mocked(createIssue).mock.calls).toEqual([['p1', {title: 'Failed: Log in', description: 'open\nclick', status_id: 's9'}]]);
        expect(jest.mocked(patchTestResult).mock.calls).toEqual([['x1', {issue_number: 31}]]);
    });

    test('create is called before the patch', async () => {
        const order: string[] = [];
        jest.mocked(createIssue).mockImplementation(async () => {
            order.push('create');
            return {number: 3} as never;
        });
        jest.mocked(patchTestResult).mockImplementation(async () => {
            order.push('patch');
            return {} as never;
        });
        await openRun();
        await click(button('Create issue for Log in'));
        expect(order).toEqual(['create', 'patch']);
    });

    test('Create issue is disabled with no statuses and makes no call', async () => {
        await openRun(undefined, []);
        expect(button('Create issue for Log in').disabled).toBe(true);
        await click(button('Create issue for Log in'));
        expect(createIssue).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a single status is enough to enable Create issue', async () => {
        await openRun(undefined, [{id: 'only'}] as Status[]);
        expect(button('Create issue for Log in').disabled).toBe(false);
    });

    test('patch failure after create says the issue was created but not linked, with no rollback', async () => {
        jest.mocked(createIssue).mockResolvedValue({number: 77} as never);
        jest.mocked(patchTestResult).mockRejectedValue(new Error('nope'));
        await openRun();
        await click(button('Create issue for Log in'));
        expect(screen.getByRole('alert').textContent).toBe('Issue KEY-77 created but not linked');
        expect(createIssue).toHaveBeenCalledTimes(1);
        expect(deleteTestRun).not.toHaveBeenCalled();
        expect(button('Create issue for Log in').disabled).toBe(false);
    });

    test('create failure shows its own error and never patches', async () => {
        jest.mocked(createIssue).mockRejectedValue(new Error('Issue create failed'));
        await openRun();
        await click(button('Create issue for Log in'));
        expect(screen.getByRole('alert').textContent).toBe('Issue create failed');
        expect(patchTestResult).not.toHaveBeenCalled();
    });

    test('double-click while the create is in flight creates one issue', async () => {
        let resolve: (v: unknown) => void = () => undefined;
        jest.mocked(createIssue).mockImplementation(() => new Promise((r) => {
            resolve = r;
        }) as never);
        await openRun();
        await click(button('Create issue for Log in'));
        expect(button('Create issue for Log in').disabled).toBe(true);
        expect(button('Link issue to Log in').disabled).toBe(true);
        await click(button('Create issue for Log in'));
        expect(createIssue).toHaveBeenCalledTimes(1);
        await act(async () => {
            resolve({number: 5});
        });
        await flush();
        expect(jest.mocked(patchTestResult).mock.calls).toEqual([['x1', {issue_number: 5}]]);
    });

    test('double-click on Link while in flight patches once', async () => {
        let resolve: (v: unknown) => void = () => undefined;
        jest.mocked(patchTestResult).mockImplementation(() => new Promise((r) => {
            resolve = r;
        }) as never);
        await openRun();
        fireEvent.change(screen.getByLabelText('Issue number for Log in'), {target: {value: '4'}});
        await click(button('Link issue to Log in'));
        await click(button('Link issue to Log in'));
        expect(patchTestResult).toHaveBeenCalledTimes(1);
        await act(async () => {
            resolve({});
        });
    });
});

describe('delete run', () => {
    test('Delete asks inline first and Cancel makes no call', async () => {
        await setup();
        jest.mocked(listTestRuns).mockClear();
        await click(button('Delete run Release 1'));
        expect(screen.getByText('Delete this run?')).toBeTruthy();
        expect(deleteTestRun).not.toHaveBeenCalled();
        await click(button('Cancel delete'));
        expect(deleteTestRun).not.toHaveBeenCalled();
        expect(screen.queryByText('Delete this run?')).toBeNull();
        expect(button('Delete run Release 1')).toBeTruthy();
        expect(listTestRuns).not.toHaveBeenCalled();
    });

    test('Confirm deletes once and closes the run if it was open', async () => {
        await openRun();
        expect(screen.getByRole('region', {name: 'Auth'})).toBeTruthy();
        await click(button('Delete run Release 1'));
        await click(button('Confirm delete run Release 1'));
        expect(jest.mocked(deleteTestRun).mock.calls).toEqual([['r1']]);
        expect(screen.queryByRole('region', {name: 'Auth'})).toBeNull();
    });

    test('confirm targets only the run it was asked on', async () => {
        await setup(undefined, undefined, [summary(), summary({id: 'r2', name: 'Release 2'})]);
        await click(button('Delete run Release 2'));
        expect(screen.queryByRole('button', {name: 'Confirm delete run Release 1'})).toBeNull();
        await click(button('Confirm delete run Release 2'));
        expect(jest.mocked(deleteTestRun).mock.calls).toEqual([['r2']]);
    });
});

describe('guards', () => {
    test('no sp.errorText; errors go through ErrorBanner', () => {
        expect(SOURCE).not.toMatch(/errorText/);
        expect(SOURCE).toMatch(/import \{ErrorBanner\} from '\.\/hr_form_dialog';/);
        expect(SOURCE).toMatch(/<ErrorBanner message=\{error\}\/>/);
    });

    test('sp tokens only: no hex, rgb(a), hsl or var(-- literal', () => {
        expect(SOURCE).toMatch(/import \{sp\} from '\.\.\/style_tokens';/);
        expect(SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|var\(--/);
    });

    test('muted unavailable text has no role attribute', () => {
        const muted = SOURCE.split('\n').filter((l) => l.includes('Test runs are unavailable.'));
        expect(muted.length).toBeGreaterThan(0);
        muted.forEach((l) => expect(l).not.toMatch(/role=/));
    });
});
