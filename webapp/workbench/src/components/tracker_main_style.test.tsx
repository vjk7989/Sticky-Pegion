// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetState} from '../store';
import {sp} from '../style_tokens';
import type {Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const proj: Project = {id: 'p1', team_id: 't1', identifier: 'AAA', name: 'Alpha', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};

const SOURCE = fs.readFileSync(path.join(__dirname, 'tracker_main.tsx'), 'utf8');

const hostStore = (teamId: string) => ({
    getState: () => ({entities: {teams: {currentTeamId: teamId}}}),
    subscribe: () => () => undefined,
});

const viewButton = (name: string) => within(screen.getByRole('group', {name: 'View'})).getByRole('button', {name});
const collisions = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => String(c[0]).includes('conflicting property is set'));

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    localStorage.clear();
    mocked.getProject.mockResolvedValue({project: proj, statuses: []});
    mocked.listIssues.mockResolvedValue([]);
    consoleError = jest.spyOn(console, 'error');
});
afterEach(() => {
    consoleError.mockRestore();
    setHostStore(null);
});

async function renderWithProject() {
    setHostStore(hostStore('t1'));
    mocked.listProjects.mockResolvedValue([proj]);
    const r = render(<TrackerMain/>);
    await screen.findByRole('heading', {name: /Alpha/});
    return r;
}

describe('static scan of tracker_main.tsx', () => {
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
        expect(used.filter((k) => !(k in sp))).toEqual([]);
    });

    test('no space, radius, font-size or control-height literal that has an sp key', () => {
        const offenders = [
            ...SOURCE.matchAll(/\b(gap|padding\w*|margin\w*)\s*:\s*(2|4|6|8|12|16|24)\b/g),
            ...SOURCE.matchAll(/\b(gap|padding\w*|margin\w*)\s*:\s*['`][^'`]*\b(2|4|6|8|12|16|24)px/g),
            ...SOURCE.matchAll(/\bborderRadius\s*:\s*(2|4|6|8)\b/g),
            ...SOURCE.matchAll(/\bfontSize\s*:\s*(11|12|14|18|20)\b/g),
            ...SOURCE.matchAll(/\b(height|minHeight)\s*:\s*(24|32|36|40)\b/g),
        ].map((m) => m[0]);
        expect(offenders).toEqual([]);
    });
});

describe('root', () => {
    test('root is transparent with an 8px gap and colour is text', async () => {
        const {container} = await renderWithProject();
        const root = container.firstElementChild as HTMLElement;
        expect(root.style.background).toBe('transparent');
        expect(root.style.gap).toBe(sp.space8);
        expect(root.style.color).toBe(sp.text);
    });
});

describe('view toggle', () => {
    test('default view: List active with sp.selected, Board and Table inactive with transparent background', async () => {
        await renderWithProject();
        expect(viewButton('List').getAttribute('aria-pressed')).toBe('true');
        expect(viewButton('List').style.background).toBe(sp.selected);
        expect(viewButton('List').style.fontWeight).toBe('600');
        for (const name of ['Board', 'Table']) {
            expect(viewButton(name).getAttribute('aria-pressed')).toBe('false');
            expect(viewButton(name).style.background).toBe('transparent');
            expect(viewButton(name).style.fontWeight).toBe('');
        }
    });

    test('every view button has a 1px solid sp.border border, active or not', async () => {
        await renderWithProject();
        for (const name of ['List', 'Board', 'Table']) {
            expect(viewButton(name).style.border).toBe(`1px solid ${sp.border}`);
        }
        fireEvent.click(viewButton('Table'));
        for (const name of ['List', 'Board', 'Table']) {
            expect(viewButton(name).style.border).toBe(`1px solid ${sp.border}`);
        }
    });

    test('clicking Board then Table moves sp.selected along and clears it from the old view', async () => {
        await renderWithProject();
        fireEvent.click(viewButton('Board'));
        expect(viewButton('Board').style.background).toBe(sp.selected);
        expect(viewButton('List').style.background).toBe('transparent');
        fireEvent.click(viewButton('Table'));
        expect(viewButton('Table').style.background).toBe(sp.selected);
        expect(viewButton('Board').style.background).toBe('transparent');
        expect(viewButton('Board').style.fontWeight).toBe('');
    });

    test('clicking the already-active view keeps it active', async () => {
        await renderWithProject();
        fireEvent.click(viewButton('List'));
        expect(viewButton('List').style.background).toBe(sp.selected);
    });

    test('switching the active view raises no React shorthand/longhand collision warning', async () => {
        await renderWithProject();
        fireEvent.click(viewButton('Board'));
        fireEvent.click(viewButton('Table'));
        fireEvent.click(viewButton('List'));
        expect(collisions(consoleError)).toEqual([]);
    });
});

describe('empty state', () => {
    test('the New project primary button uses primary / primaryText', async () => {
        setHostStore(hostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        render(<TrackerMain/>);
        await screen.findByText('Create your first project');
        const btn = within(screen.getByRole('main')).getByRole('button', {name: 'New project'});
        expect(btn.style.background).toBe(sp.primary);
        expect(btn.style.color).toBe(sp.primaryText);
    });
});
