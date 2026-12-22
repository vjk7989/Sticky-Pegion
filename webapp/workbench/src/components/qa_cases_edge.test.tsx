// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H16.8 edge cases for QaCases (docs/plans/phase-3-h16-tests.md §3.4 and §5 guards).

import fs from 'fs';
import path from 'path';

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
    suites: [suite('s9', 'Zeta'), suite('s1', 'Alpha'), suite('s5', 'Mid')],
    cases: [
        testCase('c1', 's1', 'Alpha one'),
        testCase('c2', 's9', 'Zeta one'),
        testCase('c3', 's9', 'Zeta two'),
        testCase('c4', 's9', 'Zeta three'),
        testCase('c5', 'gone', 'Orphan'),
        testCase('c6', '', 'No suite'),
    ],
    truncated: false,
};

const btn = (name: string) => screen.getByRole('button', {name});
const click = (name: string) => fireEvent.click(btn(name));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const region = (name: string) => within(screen.getByRole('region', {name}));

const setup = async (data: ProjectTests = DATA) => {
    mocked.getProjectTests.mockResolvedValue(data);
    const view = render(<QaCases project={project}/>);
    await screen.findByRole('button', {name: 'New suite'});
    return view;
};

beforeEach(() => {
    jest.resetAllMocks();
});

describe('suites and cases', () => {
    test('suites keep the server order, not an alphabetical one', async () => {
        await setup();
        expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Zeta', 'Alpha', 'Mid']);
    });

    test('each case appears only under its own suite', async () => {
        await setup();
        expect(region('Alpha').getByText('Alpha one')).toBeTruthy();
        expect(region('Alpha').queryByText('Zeta one')).toBeNull();
        expect(region('Zeta').getByText('Zeta one')).toBeTruthy();
        expect(region('Zeta').queryByText('Alpha one')).toBeNull();
        expect(region('Mid').queryAllByRole('button', {name: /^Edit /})).toHaveLength(0);
    });

    test('a case whose suite_id matches no suite is not shown anywhere', async () => {
        await setup();
        expect(screen.queryByText('Orphan')).toBeNull();
        expect(screen.queryByText('No suite')).toBeNull();
    });

    test('a project with no suites renders the toolbar and no sections', async () => {
        await setup({suites: [], cases: [], truncated: false});
        expect(screen.queryAllByRole('region')).toHaveLength(0);
        expect(btn('New suite')).toBeTruthy();
    });

    test.each([
        ['<b>x</b>', 'b'],
        ['<script>alert(1)</script>', 'script'],
    ])('steps %s render as plain text, not HTML', async (steps, tag) => {
        const {container} = await setup({suites: [suite('s1', 'Alpha')], cases: [testCase('c1', 's1', 'Html', steps)], truncated: false});
        const el = region('Alpha').getByText(steps);
        expect(el.textContent).toBe(steps);
        expect(el.style.whiteSpace).toBe('pre-wrap');
        expect(container.querySelector(tag)).toBeNull();
    });

    test('multi-line steps keep their newlines in a pre-wrap block', async () => {
        await setup({suites: [suite('s1', 'Alpha')], cases: [testCase('c1', 's1', 'Lines', 'a\n  b\n\nc')], truncated: false});
        const el = region('Alpha').getByText((_, e) => e?.textContent === 'a\n  b\n\nc' && e.tagName === 'DIV');
        expect(el.style.whiteSpace).toBe('pre-wrap');
    });
});

describe('truncated notice', () => {
    test.each([
        [true, 1],
        [false, 0],
    ])('truncated=%s shows the notice %i times', async (truncated, count) => {
        await setup({...DATA, truncated});
        expect(screen.queryAllByText('Showing the first 2000 cases')).toHaveLength(count);
    });
});

describe('failed load', () => {
    test('is muted text, no alert, no controls', async () => {
        mocked.getProjectTests.mockRejectedValue(new Error('boom'));
        render(<QaCases project={project}/>);
        const p = await screen.findByText('Tests are unavailable.');
        expect(p.getAttribute('role')).toBeNull();
        expect(p.getAttribute('style')).toContain('var(');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByText('boom')).toBeNull();
        expect(screen.queryByRole('button')).toBeNull();
    });
});

describe('suite dialog validation', () => {
    test('New suite name field is labelled, required and capped at 128', async () => {
        await setup();
        click('New suite');
        const input = screen.getByLabelText('Name') as HTMLInputElement;
        expect(input.maxLength).toBe(128);
        expect(input.required).toBe(true);
    });

    test.each(['', ' ', '   \t  '])('a whitespace-only name %j cannot be submitted', async (name) => {
        await setup();
        click('New suite');
        type('Name', name);
        expect((btn('Create') as HTMLButtonElement).disabled).toBe(true);
        fireEvent.submit(screen.getByRole('dialog'));
        click('Create');
        expect(mocked.createTestSuite).not.toHaveBeenCalled();
        expect(screen.getByRole('dialog')).toBeTruthy();
    });

    test('a 128-character name submits', async () => {
        mocked.createTestSuite.mockResolvedValue(suite('s3', 'n'));
        await setup();
        click('New suite');
        type('Name', 'n'.repeat(128));
        click('Create');
        await waitFor(() => expect(mocked.createTestSuite).toHaveBeenCalledWith('p1', 'n'.repeat(128)));
    });

    test('rename starts from the current name and rejects a blanked name', async () => {
        await setup();
        click('Rename Alpha');
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Alpha');
        type('Name', '    ');
        expect((btn('Save') as HTMLButtonElement).disabled).toBe(true);
        fireEvent.submit(screen.getByRole('dialog'));
        expect(mocked.renameTestSuite).not.toHaveBeenCalled();
    });
});

describe('case dialog validation', () => {
    test('title is required and capped at 256, steps capped at 4000', async () => {
        await setup();
        click('New case in Mid');
        const title = screen.getByLabelText('Title') as HTMLInputElement;
        const steps = screen.getByLabelText('Steps') as HTMLTextAreaElement;
        expect(title.maxLength).toBe(256);
        expect(title.required).toBe(true);
        expect(steps.tagName).toBe('TEXTAREA');
        expect(steps.maxLength).toBe(4000);
    });

    test.each(['', '   '])('a blank title %j cannot be submitted even with steps', async (title) => {
        await setup();
        click('New case in Mid');
        type('Title', title);
        type('Steps', 'do things');
        expect((btn('Create') as HTMLButtonElement).disabled).toBe(true);
        fireEvent.submit(screen.getByRole('dialog'));
        expect(mocked.createTestCase).not.toHaveBeenCalled();
    });

    test('steps are optional; boundary lengths go through to the right suite', async () => {
        mocked.createTestCase.mockResolvedValue(testCase('c9', 's5', 't'));
        await setup();
        click('New case in Mid');
        type('Title', 't'.repeat(256));
        click('Create');
        await waitFor(() => expect(mocked.createTestCase).toHaveBeenCalledWith('s5', {title: 't'.repeat(256), steps: ''}));
    });

    test('editing a case with a blanked title cannot save', async () => {
        await setup();
        click('Edit Zeta two');
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Zeta two');
        type('Title', ' ');
        fireEvent.submit(screen.getByRole('dialog'));
        expect(mocked.patchTestCase).not.toHaveBeenCalled();
    });
});

describe('delete suite confirm', () => {
    test.each([
        ['Mid', 0],
        ['Alpha', 1],
        ['Zeta', 3],
    ])('confirm for %s states its %i cases (orphans not counted)', async (name, n) => {
        await setup();
        click(`Delete ${name}`);
        expect(screen.getByText(`Delete "${name}"? This also deletes ${n} ${n === 1 ? 'case' : 'cases'}.`)).toBeTruthy();
        expect(mocked.deleteTestSuite).not.toHaveBeenCalled();
    });

    test('cancel makes no call and hides the confirm', async () => {
        await setup();
        click('Delete Zeta');
        click('Cancel delete');
        expect(mocked.deleteTestSuite).not.toHaveBeenCalled();
        expect(screen.queryByText(/This also deletes/)).toBeNull();
        expect(btn('Delete Zeta')).toBeTruthy();
        expect(mocked.getProjectTests).toHaveBeenCalledTimes(1);
    });

    test('a double confirm deletes once', async () => {
        let resolve: () => void = () => undefined;
        mocked.deleteTestSuite.mockReturnValue(new Promise<void>((r) => {
            resolve = r;
        }));
        await setup();
        click('Delete Zeta');
        click('Confirm delete Zeta');
        fireEvent.click(btn('Confirm delete Zeta'));
        resolve();
        await waitFor(() => expect(mocked.getProjectTests).toHaveBeenCalledTimes(2));
        expect(mocked.deleteTestSuite).toHaveBeenCalledTimes(1);
        expect(mocked.deleteTestSuite).toHaveBeenCalledWith('s9');
    });
});

describe('delete case confirm', () => {
    test('needs a confirm; cancel makes no call', async () => {
        await setup();
        click('Delete Zeta two');
        expect(screen.getByText('Delete "Zeta two"?')).toBeTruthy();
        expect(mocked.deleteTestCase).not.toHaveBeenCalled();
        click('Cancel delete');
        expect(mocked.deleteTestCase).not.toHaveBeenCalled();
        expect(screen.queryByText('Delete "Zeta two"?')).toBeNull();
    });

    test('confirm deletes that case only and refetches', async () => {
        mocked.deleteTestCase.mockResolvedValue();
        await setup();
        click('Delete Zeta two');
        click('Confirm delete Zeta two');
        await waitFor(() => expect(mocked.getProjectTests).toHaveBeenCalledTimes(2));
        expect(mocked.deleteTestCase).toHaveBeenCalledWith('c3');
        expect(mocked.deleteTestSuite).not.toHaveBeenCalled();
    });
});

describe('action errors and refetch', () => {
    test.each([
        [new Error('server said no'), 'server said no'],
        [new Error(''), 'Something went wrong'],
        ['plain string', 'Something went wrong'],
    ])('a failed delete shows the banner (%p) and does not refetch', async (err, text) => {
        mocked.deleteTestSuite.mockRejectedValue(err);
        await setup();
        click('Delete Alpha');
        click('Confirm delete Alpha');
        expect((await screen.findByRole('alert')).textContent).toBe(text);
        expect(mocked.getProjectTests).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('region', {name: 'Alpha'})).toBeTruthy();
    });

    test('the banner clears after the next successful action', async () => {
        mocked.deleteTestCase.mockRejectedValueOnce(new Error('nope')).mockResolvedValueOnce();
        await setup();
        click('Delete Alpha one');
        click('Confirm delete Alpha one');
        await screen.findByRole('alert');
        click('Delete Zeta one');
        click('Confirm delete Zeta one');
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
        expect(mocked.getProjectTests).toHaveBeenCalledTimes(2);
    });

    test('a failed save keeps the dialog open with its error and does not refetch', async () => {
        mocked.createTestSuite.mockRejectedValue(new Error('name taken'));
        await setup();
        click('New suite');
        type('Name', 'Dup');
        click('Create');
        const dialog = screen.getByRole('dialog');
        expect((await within(dialog).findByRole('alert')).textContent).toBe('name taken');
        expect(mocked.getProjectTests).toHaveBeenCalledTimes(1);
    });

    test('after a successful save the refetched data is shown', async () => {
        mocked.createTestSuite.mockResolvedValue(suite('s7', 'Fresh'));
        await setup();
        mocked.getProjectTests.mockResolvedValue({...DATA, suites: [...DATA.suites, suite('s7', 'Fresh')]});
        click('New suite');
        type('Name', 'Fresh');
        click('Create');
        expect(await screen.findByRole('region', {name: 'Fresh'})).toBeTruthy();
        expect(mocked.getProjectTests).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('editing a case patches that case and refetches', async () => {
        mocked.patchTestCase.mockResolvedValue(testCase('c1', 's1', 'Alpha 1'));
        await setup();
        click('Edit Alpha one');
        type('Steps', '<b>x</b>');
        click('Save');
        await waitFor(() => expect(mocked.getProjectTests).toHaveBeenCalledTimes(2));
        expect(mocked.patchTestCase).toHaveBeenCalledWith('c1', {title: 'Alpha one', steps: '<b>x</b>'});
    });
});

describe('source guards', () => {
    const src = fs.readFileSync(path.join(__dirname, 'qa_cases.tsx'), 'utf8');

    test('no sp.errorText, no hex or rgb colours', () => {
        expect(src.includes('sp.errorText')).toBe(false);
        expect(src.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
        expect(src.match(/\brgba?\(/g)).toBeNull();
        expect(src.match(/\bhsla?\(/g)).toBeNull();
    });

    test('no raw HTML injection and no toLocale*String', () => {
        expect(src.includes('dangerouslySetInnerHTML')).toBe(false);
        expect((/toLocale\w*String/).test(src)).toBe(false);
    });

    test('every button is a real type=button element', async () => {
        expect(src.match(/<div[^>]*onClick/g)).toBeNull();
        expect(src.match(/<span[^>]*onClick/g)).toBeNull();
        await setup();
        click('Delete Zeta');
        const buttons = screen.getAllByRole('button');
        expect(buttons.length).toBeGreaterThan(0);
        expect(buttons.filter((b) => b.tagName !== 'BUTTON' || b.getAttribute('type') !== 'button')).toEqual([]);
    });
});
