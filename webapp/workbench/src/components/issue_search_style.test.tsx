// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import IssueSearch from './issue_search';

import * as client from '../client';
import {resetState} from '../store';
import {sp} from '../style_tokens';
import type {Issue, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    searchIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const pa: Project = {id: 'pa', team_id: 't', identifier: 'AAA', name: 'Alpha', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const mk = (n: number, title: string): Issue => ({id: `i${n}`, project_id: 'pa', number: n, title, description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: n, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});

const SOURCE = fs.readFileSync(path.join(__dirname, 'issue_search.tsx'), 'utf8');

const box = () => screen.getByRole('combobox', {name: 'Search issues'}) as HTMLInputElement;
const key = (k: string) => fireEvent.keyDown(box(), {key: k});
const options = () => screen.getAllByRole('option');
const collisions = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => String(c[0]).includes('conflicting property is set'));

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    resetState();
    consoleError = jest.spyOn(console, 'error');
});
afterEach(() => {
    consoleError.mockRestore();
    jest.useRealTimers();
});

async function openWith(results: Issue[]) {
    mocked.searchIssues.mockResolvedValue(results);
    render(
        <IssueSearch
            teamId='t'
            projects={[pa]}
            onOpen={jest.fn()}
        />,
    );
    fireEvent.change(box(), {target: {value: 'one'}});
    await act(async () => {
        jest.advanceTimersByTime(250);
    });
    await act(async () => {
        await Promise.resolve();
    });
}

const popover = () => (document.getElementById(box().getAttribute('aria-controls') as string) as HTMLElement).firstElementChild as HTMLElement;

describe('static scan of issue_search.tsx', () => {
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

describe('input', () => {
    test('border is 1px solid sp.border', () => {
        render(
            <IssueSearch
                teamId='t'
                projects={[pa]}
                onOpen={jest.fn()}
            />,
        );
        expect(box().style.border).toBe(`1px solid ${sp.border}`);
        expect(box().style.height).toBe(sp.controlHeight32);
    });
});

describe('popover', () => {
    test('panelBg background, sp.border border and shadowPopup', async () => {
        await openWith([mk(1, 'one'), mk(2, 'one two')]);
        const pop = popover();
        expect(pop.contains(screen.getByRole('listbox'))).toBe(true);
        expect(pop.style.background).toBe(sp.panelBg);
        expect(pop.style.border).toBe(`1px solid ${sp.border}`);
        expect(pop.style.boxShadow).toBe(sp.shadowPopup);
    });

    test('the empty-results popover keeps the same surface', async () => {
        await openWith([]);
        expect(screen.getByText('No results')).toBeTruthy();
        expect(popover().style.background).toBe(sp.panelBg);
        expect(popover().style.boxShadow).toBe(sp.shadowPopup);
    });

    test('no option is active before any arrow key', async () => {
        await openWith([mk(1, 'one'), mk(2, 'one two')]);
        for (const o of options()) {
            expect(o.style.background).toBe('');
        }
    });

    test('ArrowDown makes option 0 active with sp.selected; a second ArrowDown moves it to option 1', async () => {
        await openWith([mk(1, 'one'), mk(2, 'one two')]);
        key('ArrowDown');
        expect(options()[0].style.background).toBe(sp.selected);
        expect(options()[0].getAttribute('aria-selected')).toBe('true');
        expect(options()[1].style.background).toBe('');
        key('ArrowDown');
        expect(options()[1].style.background).toBe(sp.selected);
        expect(options()[0].style.background).toBe('');
    });

    test('ArrowDown past the last option keeps the last one active (upper boundary)', async () => {
        await openWith([mk(1, 'one'), mk(2, 'one two')]);
        key('ArrowDown');
        key('ArrowDown');
        key('ArrowDown');
        expect(options()[1].style.background).toBe(sp.selected);
        expect(options()[0].style.background).toBe('');
    });

    test('ArrowUp at the first option keeps it active (lower boundary)', async () => {
        await openWith([mk(1, 'one'), mk(2, 'one two')]);
        key('ArrowDown');
        key('ArrowUp');
        key('ArrowUp');
        expect(options()[0].style.background).toBe(sp.selected);
    });

    test('moving the active option raises no React shorthand/longhand collision warning', async () => {
        await openWith([mk(1, 'one'), mk(2, 'one two')]);
        key('ArrowDown');
        key('ArrowDown');
        key('ArrowUp');
        expect(collisions(consoleError)).toEqual([]);
    });
});
