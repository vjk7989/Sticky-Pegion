// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen, within} from '@testing-library/react';
import React, {useState} from 'react';

import IssueList, {PRIORITIES} from './issue_list';

import * as client from '../client';
import {resetState} from '../store';
import {sp} from '../style_tokens';
import type {Issue, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    createIssue: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Alpha', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const statuses: Status[] = [
    {id: 's1', project_id: 'p', name: 'Backlog', category: 'backlog', color: 'gray', sort_order: 0},
];
const mk = (id: string, number: number, priority = 0): Issue => ({id, project_id: 'p', number, title: `Issue ${id}`, description: '', status_id: 's1', priority, assignee_id: '', parent_id: '', sort_order: number, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});

const SOURCE = fs.readFileSync(path.join(__dirname, 'issue_list.tsx'), 'utf8');

const row = (id: string) => screen.getByRole('button', {name: new RegExp(`Issue ${id}\\b`)});
const collisions = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => String(c[0]).includes('conflicting property is set'));

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    mocked.getProject.mockResolvedValue({project, statuses});
    mocked.listIssues.mockResolvedValue([mk('a', 1, 0), mk('b', 2, 1), mk('c', 3, 2), mk('d', 4, 3), mk('e', 5, 4)]);
    consoleError = jest.spyOn(console, 'error');
});
afterEach(() => consoleError.mockRestore());

async function renderList(props: Partial<React.ComponentProps<typeof IssueList>> = {}) {
    const utils = render(
        <IssueList
            project={project}
            {...props}
        />,
    );
    await screen.findByText('Issue a');
    return utils;
}

// A host that keeps the selection in state, as TrackerMain does.
function SelectingHost() {
    const [selected, setSelected] = useState<string | undefined>();
    return (
        <IssueList
            project={project}
            selectedIssueId={selected}
            onSelectIssue={setSelected}
        />
    );
}

describe('static scan of issue_list.tsx', () => {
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

describe('priority colours', () => {
    test('the PRIORITIES table maps Urgent/High to errorText, Medium to warning, Low to primary, None to inherit', () => {
        expect(PRIORITIES.map((p) => [p.label, p.color])).toEqual([
            ['No priority', 'inherit'],
            ['Urgent', sp.errorText],
            ['High', sp.errorText],
            ['Medium', sp.warning],
            ['Low', sp.primary],
        ]);
    });

    test.each([
        ['a', 'No priority', 'inherit'],
        ['b', 'Urgent', sp.errorText],
        ['c', 'High', sp.errorText],
        ['d', 'Medium', sp.warning],
        ['e', 'Low', sp.primary],
    ])('row %s renders priority %s with colour %s', async (id, label, color) => {
        await renderList();
        const glyph = within(row(id)).getByLabelText(`Priority: ${label}`);
        expect(glyph.style.color).toBe(color);
        expect(glyph.style.fontSize).toBe(sp.fontSize11);
    });

    test.each([[-1], [5], [99]])('an out-of-range priority %d falls back to No priority / inherit', async (priority) => {
        mocked.listIssues.mockResolvedValue([mk('a', 1, priority)]);
        await renderList();
        const glyph = within(row('a')).getByLabelText('Priority: No priority');
        expect(glyph.style.color).toBe('inherit');
    });
});

describe('row at rest', () => {
    test('minHeight controlHeight40 (no fixed height), padding 0 space12, divider bottom border, transparent background', async () => {
        await renderList();
        const a = row('a');
        expect(a.style.minHeight).toBe(sp.controlHeight40);
        expect(a.style.height).toBe('');
        expect(a.style.padding).toBe(`0 ${sp.space12}`);
        expect(a.style.borderBottom).toBe(`1px solid ${sp.divider}`);
        expect(a.style.background).toBe('transparent');
        expect(a.getAttribute('aria-pressed')).toBe('false');
    });

    test('id is fontSize12 + textTertiary with no opacity; title is fontSize14 + text', async () => {
        await renderList();
        const id = within(row('a')).getByText('TSK-1');
        expect(id.style.fontSize).toBe(sp.fontSize12);
        expect(id.style.color).toBe(sp.textTertiary);
        expect(id.style.opacity).toBe('');
        const title = within(row('a')).getByText('Issue a');
        expect(title.style.fontSize).toBe(sp.fontSize14);
        expect(title.style.color).toBe(sp.text);
    });

    test('group header background is navHover', async () => {
        await renderList();
        const toggle = screen.getByRole('button', {name: /Backlog/, expanded: true});
        expect((toggle.parentElement as HTMLElement).style.background).toBe(sp.navHover);
    });
});

describe('row selected', () => {
    test('the selected row uses sp.selected, others stay transparent', async () => {
        await renderList({selectedIssueId: 'b'});
        expect(row('b').style.background).toBe(sp.selected);
        expect(row('b').getAttribute('aria-pressed')).toBe('true');
        expect(row('a').style.background).toBe('transparent');
        expect(row('b').style.borderBottom).toBe(`1px solid ${sp.divider}`);
        expect(row('b').style.minHeight).toBe(sp.controlHeight40);
    });

    test('a selectedIssueId that matches no row selects nothing', async () => {
        await renderList({selectedIssueId: 'zzz'});
        for (const id of ['a', 'b', 'c', 'd', 'e']) {
            expect(row(id).style.background).toBe('transparent');
        }
    });

    test('focus alone does not change the row background', async () => {
        await renderList();
        row('a').focus();
        fireEvent.focus(row('a'));
        expect(document.activeElement).toBe(row('a'));
        expect(row('a').style.background).toBe('transparent');
    });

    test('keyboard-moved selection: Enter on A then on B moves sp.selected from A to B', async () => {
        render(<SelectingHost/>);
        await screen.findByText('Issue a');
        row('a').focus();

        // A native button turns Enter into a click; jsdom does not, so fire both.
        fireEvent.keyDown(row('a'), {key: 'Enter'});
        fireEvent.click(row('a'));
        expect(row('a').style.background).toBe(sp.selected);

        row('b').focus();
        fireEvent.keyDown(row('b'), {key: 'Enter'});
        fireEvent.click(row('b'));
        expect(row('b').style.background).toBe(sp.selected);
        expect(row('a').style.background).toBe('transparent');
        expect(row('a').getAttribute('aria-pressed')).toBe('false');
    });

    test('toggling selection on and off raises no React shorthand/longhand collision warning', async () => {
        const {rerender} = await renderList();
        for (const sel of ['a', 'b', undefined, 'a']) {
            rerender(
                <IssueList
                    project={project}
                    selectedIssueId={sel}
                />,
            );
        }
        expect(collisions(consoleError)).toEqual([]);
    });
});
