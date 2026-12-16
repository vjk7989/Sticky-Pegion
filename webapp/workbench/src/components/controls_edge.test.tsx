// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.7.7 edge cases: the shared `control` styles reach the rendered Status/Priority
// selects, the filter selects and the aside buttons, stay unmutated, never mix
// border shorthand with longhands, and carry no literal colours.

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import {control} from './controls';
import FilterBar from './filter_bar';
import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import type {Filters} from '../filters';
import {resetState} from '../store';
import {sp} from '../style_tokens';
import type {Issue, Project, Status} from '../types';

// Freeze the real control objects so any in-place mutation by a component spread throws.
jest.mock('./controls', () => {
    const actual = jest.requireActual('./controls');
    for (const style of Object.values(actual.control)) {
        Object.freeze(style);
    }
    Object.freeze(actual.control);
    return actual;
});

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

const SNAPSHOT = JSON.parse(JSON.stringify(control));
const CONTROL_SOURCE = fs.readFileSync(path.join(__dirname, 'controls.ts'), 'utf8');
const ASIDE_SOURCE = fs.readFileSync(path.join(__dirname, 'issue_aside.tsx'), 'utf8');
const FILTER_SOURCE = fs.readFileSync(path.join(__dirname, 'filter_bar.tsx'), 'utf8');

const BORDER = `1px solid ${sp.border}`;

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

async function openAside() {
    render(<TrackerMain/>);
    fireEvent.click(await screen.findByRole('button', {name: /Fix login/}));
    return screen.findByRole('complementary', {name: 'Issue details'});
}

const renderBar = (filters: Filters = {}) => {
    const props = {
        onChange: jest.fn(),
        statuses,
        assigneeIds: [],
        names: {},
        labels: [],
        milestones: [],
        components: [],
    };
    const utils = render(
        <FilterBar
            filters={filters}
            {...props}
        />,
    );
    const rerender = (next: Filters) => utils.rerender(
        <FilterBar
            filters={next}
            {...props}
        />,
    );
    return {...utils, rerender};
};

function expectControlBox(el: HTMLElement) {
    expect(el.style.height).toBe(sp.controlHeight32);
    expect(el.style.background).toBe(sp.panelBg);
    expect(el.style.borderRadius).toBe(sp.radius4);
    expect(el.style.border).toBe(BORDER);
    expect(el.style.padding).toBe(`0 ${sp.space8}`);
    expect(el.style.boxSizing).toBe('border-box');
    expect(el.style.whiteSpace).toBe('nowrap');
}

describe('control object (AC1, AC3)', () => {
    test('exports exactly input, select, button and buttonPrimary', () => {
        expect(Object.keys(control).sort()).toEqual(['button', 'buttonPrimary', 'input', 'select']);
    });

    test('the four objects are distinct instances (a spread, not a shared reference)', () => {
        const objs = Object.values(control);
        expect(new Set(objs).size).toBe(4);
    });

    test('buttonPrimary border is exactly none and carries no borderColor longhand', () => {
        expect(control.buttonPrimary.border).toBe('none');
        expect(control.buttonPrimary).not.toHaveProperty('borderColor');
    });

    test('no control mixes border shorthand with a border longhand', () => {
        for (const style of Object.values(control)) {
            const keys = Object.keys(style);
            expect(keys).toContain('border');
            expect(keys.filter((k) => (/^border(Color|Width|Style|Top|Right|Bottom|Left)/).test(k))).toEqual([]);
        }
    });

    test('every value is made of var(--sp-*) tokens, plain lengths or non-colour keywords', () => {
        const keywords = new Set(['solid', 'inherit', 'nowrap', 'border-box', 'none', 'pointer']);
        const bad: string[] = [];
        for (const [name, style] of Object.entries(control)) {
            for (const [prop, value] of Object.entries(style)) {
                for (const token of String(value).split(/\s+/)) {
                    const ok = (/^var\(--sp-[a-z0-9-]+\)$/).test(token) || (/^\d+(px)?$/).test(token) || keywords.has(token);
                    if (!ok) {
                        bad.push(`${name}.${prop}=${value}`);
                    }
                }
            }
        }
        expect(bad).toEqual([]);
    });

    test('colour-bearing values start with var(--sp-', () => {
        for (const style of Object.values(control)) {
            expect(String(style.background)).toMatch(/^var\(--sp-/);
            expect(String(style.color)).toMatch(/^var\(--sp-/);
        }
    });

    test('controls.ts source has no hex, rgb(a), hsl(a) or named colour literal', () => {
        expect(CONTROL_SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(CONTROL_SOURCE).not.toMatch(/\b(rgba?|hsla?)\(/);
        expect(CONTROL_SOURCE).not.toMatch(/'(white|black|transparent|gray|grey|red|blue)'/);
    });

    test('a frozen control is still spreadable and the spread copy is independent', () => {
        expect(Object.isFrozen(control.select)).toBe(true);
        const copy = {...control.select, height: 1};
        expect(copy.height).toBe(1);
        expect(control.select.height).toBe(sp.controlHeight32);
    });
});

describe('IssueAside (AC2)', () => {
    test('Status and Priority selects get height, background and border from control.select', async () => {
        const a = await openAside();
        for (const name of ['Status', 'Priority']) {
            const sel = within(a).getByLabelText(name) as HTMLSelectElement;
            expect(sel.tagName).toBe('SELECT');
            expectControlBox(sel);
            expect(sel.style.color).toBe(sp.text);
        }
    });

    test('Status select keeps control styling while disabled by a load error', async () => {
        mocked.getProject.
            mockResolvedValueOnce({project, statuses}).
            mockRejectedValueOnce(new Error('statuses unavailable'));
        const a = await openAside();
        const sel = within(a).getByLabelText('Status') as HTMLSelectElement;
        await waitFor(() => expect(sel.disabled).toBe(true));
        expectControlBox(sel);
    });

    test('Assign to me, Delete, Confirm delete and Cancel use control.button; Delete keeps errorText', async () => {
        const a = await openAside();
        const assign = within(a).getByRole('button', {name: 'Assign to me'});
        expectControlBox(assign);
        expect(assign.style.cursor).toBe('pointer');
        expect(assign.style.color).toBe(sp.text);

        const del = within(a).getByRole('button', {name: 'Delete'});
        expectControlBox(del);
        expect(del.style.color).toBe(sp.errorText);

        fireEvent.click(del);
        const confirm = within(a).getByRole('button', {name: 'Confirm delete'});
        const cancel = within(a).getByRole('button', {name: 'Cancel'});
        expectControlBox(confirm);
        expect(confirm.style.color).toBe(sp.errorText);
        expectControlBox(cancel);
        expect(cancel.style.color).toBe(sp.text);
    });

    test('Unassign button (assigned issue) uses control.button', async () => {
        mocked.listIssues.mockResolvedValue([{...issue, assignee_id: 'me'}]);
        const a = await openAside();
        const unassign = within(a).getByRole('button', {name: 'Unassign'});
        expectControlBox(unassign);
        expect(unassign.style.cursor).toBe('pointer');
    });

    test('exceptions stay chromeless: close × and the click-to-edit title button have no control height or panel background', async () => {
        const a = await openAside();
        for (const btn of [within(a).getByRole('button', {name: 'Close'}), within(a).getByRole('button', {name: 'Fix login'})]) {
            expect(btn.style.height).toBe('');
            expect(btn.style.background).toBe('transparent');
        }
    });

    test('titleInput keeps 20px/600 font with control.input box and a full 1px solid sp.text border', async () => {
        const a = await openAside();
        fireEvent.click(within(a).getByRole('button', {name: 'Fix login'}));
        const input = within(a).getByLabelText('Title') as HTMLInputElement;
        expect(input.tagName).toBe('INPUT');
        expect(input.style.fontSize).toBe(sp.fontSize20);
        expect(input.style.fontWeight).toBe('600');
        expect(input.style.border).toBe(`1px solid ${sp.text}`);
        expect(input.style.height).toBe(sp.controlHeight32);
        expect(input.style.background).toBe(sp.panelBg);
        expect(input.style.borderRadius).toBe(sp.radius4);
        expect(input.style.boxSizing).toBe('border-box');
    });

    test('rerender after a save keeps the full border shorthand on both selects (no colour loss)', async () => {
        const a = await openAside();
        const status = within(a).getByLabelText('Status') as HTMLSelectElement;
        fireEvent.change(status, {target: {value: 's2'}});
        await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalled());
        await waitFor(() => expect((within(a).getByLabelText('Status') as HTMLSelectElement).value).toBe('s2'));
        const pri = within(a).getByLabelText('Priority') as HTMLSelectElement;
        fireEvent.change(pri, {target: {value: '2'}});
        await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledTimes(2));
        for (const name of ['Status', 'Priority']) {
            const sel = within(a).getByLabelText(name) as HTMLSelectElement;
            expect(sel.style.border).toBe(BORDER);
        }
    });

    test('rendering, saving and deleting-confirm do not mutate the control objects', async () => {
        const a = await openAside();
        fireEvent.change(within(a).getByLabelText('Status'), {target: {value: 's2'}});
        fireEvent.click(within(a).getByRole('button', {name: 'Delete'}));
        fireEvent.click(within(a).getByRole('button', {name: 'Cancel'}));
        fireEvent.click(within(a).getByRole('button', {name: 'Fix login'}));
        await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalled());
        expect(JSON.parse(JSON.stringify(control))).toEqual(SNAPSHOT);
    });

    test('source: no borderColor longhand next to a control spread, and no literal colours', () => {
        for (const src of [ASIDE_SOURCE, FILTER_SOURCE]) {
            expect(src).not.toMatch(/\bborder(Color|Width|Style)\s*:/);
            expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
            expect(src).not.toMatch(/\b(rgba?|hsla?)\(/);
        }
    });

    test('source: Status and Priority selects both carry style={styles.select}', () => {
        const selects = [...ASIDE_SOURCE.matchAll(/<select\b[^>]*>/g)].map((m) => m[0]);
        expect(selects).toHaveLength(2);
        for (const s of selects) {
            expect(s).toMatch(/style=\{styles\.select\}/);
        }
    });
});

describe('FilterBar (AC2)', () => {
    test('every filter select gets height, background and border from control.select', () => {
        renderBar();
        const selects = screen.getAllByRole('combobox');
        expect(selects.length).toBeGreaterThan(0);
        for (const s of selects) {
            expectControlBox(s);
            expect(s.style.color).toBe(sp.text);
        }
    });

    test('no filters: no Clear button is rendered', () => {
        renderBar();
        expect(screen.queryByRole('button', {name: 'Clear'})).toBeNull();
    });

    test('Clear button uses control.button plus underline', () => {
        renderBar({status: 's1'});
        const clear = screen.getByRole('button', {name: 'Clear'});
        expectControlBox(clear);
        expect(clear.style.cursor).toBe('pointer');
        expect(clear.style.textDecoration).toBe('underline');
    });

    test('rerender between filter sets keeps the border shorthand and colour (no longhand/shorthand loss)', () => {
        const {rerender} = renderBar({});
        rerender({status: 's1'});
        rerender({status: 'gone'});
        rerender({});
        for (const s of screen.getAllByRole('combobox')) {
            expect(s.style.border).toBe(BORDER);
            expect(s.style.background).toBe(sp.panelBg);
        }
    });

    test('rendering and rerendering do not mutate the control objects', () => {
        const {rerender} = renderBar({status: 's1'});
        rerender({});
        expect(JSON.parse(JSON.stringify(control))).toEqual(SNAPSHOT);
    });
});
