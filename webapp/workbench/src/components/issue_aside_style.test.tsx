// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetState} from '../store';
import {sp} from '../style_tokens';
import type {Issue, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    patchIssue: jest.fn(),
    deleteIssue: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const statuses: Status[] = [
    {id: 's1', project_id: 'p', name: 'Backlog', category: 'backlog', color: 'gray', sort_order: 0},
    {id: 's2', project_id: 'p', name: 'Todo', category: 'unstarted', color: 'gray', sort_order: 1},
];
const issue: Issue = {id: 'i1', project_id: 'p', number: 2, title: 'Fix login', description: 'old', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};

const SOURCE = fs.readFileSync(path.join(__dirname, 'issue_aside.tsx'), 'utf8');

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    setHostStore({getState: () => ({entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me'}}}), subscribe: () => () => {}});
    mocked.listProjects.mockResolvedValue([project]);
    mocked.getProject.mockResolvedValue({project, statuses});
    mocked.listIssues.mockResolvedValue([issue]);
    mocked.patchIssue.mockImplementation(async (_id, p) => ({...issue, ...p, update_at: 5}));
});
afterEach(() => setHostStore(null));

async function open() {
    render(<TrackerMain/>);
    fireEvent.click(await screen.findByRole('button', {name: /Fix login/}));
    return screen.findByRole('complementary', {name: 'Issue details'});
}

describe('static scan of issue_aside.tsx', () => {
    test('imports sp from style_tokens', () => {
        expect(SOURCE).toMatch(/import \{sp\} from '\.\.\/style_tokens';/);
    });

    test('no var(--, hex or rgba( literal is left', () => {
        expect(SOURCE).not.toMatch(/var\(--/);
        expect(SOURCE).not.toMatch(/rgba\(/);
        expect(SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    });

    test('every sp.<key> used exists in sp', () => {
        const used = [...SOURCE.matchAll(/\bsp\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
        expect(used.length).toBeGreaterThan(0);
        const missing = used.filter((k) => !(k in sp));
        expect(missing).toEqual([]);
    });

    test('no space, radius, font-size or control-height literal that has an sp key', () => {
        const offenders = [
            ...SOURCE.matchAll(/\b(gap|padding\w*|margin\w*)\s*:\s*(2|4|6|8|12|16|24)\b/g),
            ...SOURCE.matchAll(/\b(gap|padding\w*|margin\w*)\s*:\s*['`][^'`]*\b(2|4|6|8|12|16|24)px/g),
            ...SOURCE.matchAll(/\bborderRadius\s*:\s*(2|4|6|8)\b/g),
            ...SOURCE.matchAll(/\bfontSize\s*:\s*(11|12|14|18|20)\b/g),
            ...SOURCE.matchAll(/\b(height|minHeight)\s*:\s*(24|32|40)\b/g),
        ].map((m) => m[0]);
        expect(offenders).toEqual([]);
    });

    test('error text uses sp.errorText in all three places and the old var is gone', () => {
        expect(SOURCE.match(/sp\.errorText/g)).toHaveLength(3);
        expect(SOURCE).not.toMatch(/error-text/);
    });
});

describe('aside panel', () => {
    test('background panelBg and left border 1px solid divider', async () => {
        const a = await open();
        expect(a.style.background).toBe(sp.panelBg);
        expect(a.style.borderLeft).toBe(`1px solid ${sp.divider}`);
        expect(a.style.width).toBe('480px');
    });

    test('labels use textSecondary and no opacity', async () => {
        const a = await open();
        for (const name of ['Status', 'Priority', 'Assignee']) {
            const label = within(a).getByText(name, {selector: 'span'});
            expect(label.style.color).toBe(sp.textSecondary);
            expect(label.style.opacity).toBe('');
        }
    });
});

describe('error text', () => {
    test('a save error alert uses errorText', async () => {
        mocked.patchIssue.mockRejectedValue(new Error('denied'));
        await open();
        const sel = screen.getByLabelText('Status') as HTMLSelectElement;
        await waitFor(() => expect(sel.options.length).toBe(2));
        fireEvent.change(sel, {target: {value: 's2'}});
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toBe('denied');
        expect(alert.style.color).toBe(sp.errorText);
        expect(alert.style.fontSize).toBe(sp.fontSize12);
    });

    test('a load error alert uses errorText', async () => {
        mocked.getProject.
            mockResolvedValueOnce({project, statuses}).
            mockRejectedValueOnce(new Error('statuses unavailable'));
        const a = await open();
        const alert = await within(a).findByRole('alert');
        expect(alert.textContent).toBe('statuses unavailable');
        expect(alert.style.color).toBe(sp.errorText);
    });

    test('Delete and Confirm delete buttons use errorText; Cancel does not', async () => {
        const a = await open();
        const del = within(a).getByRole('button', {name: 'Delete'});
        expect(del.style.color).toBe(sp.errorText);
        fireEvent.click(del);
        expect(within(a).getByRole('button', {name: 'Confirm delete'}).style.color).toBe(sp.errorText);
        expect(within(a).getByRole('button', {name: 'Cancel'}).style.color).not.toBe(sp.errorText);
    });

    test('a blank title shows the error in errorText', async () => {
        const a = await open();
        fireEvent.click(within(a).getByText('Fix login', {selector: 'h3 button'}));
        const input = screen.getByLabelText('Title') as HTMLInputElement;
        fireEvent.change(input, {target: {value: '   '}});
        fireEvent.keyDown(input, {key: 'Enter'});
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toBe('Title cannot be blank.');
        expect(alert.style.color).toBe(sp.errorText);
    });
});
