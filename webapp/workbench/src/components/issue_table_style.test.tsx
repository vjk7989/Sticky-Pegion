// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React, {useState} from 'react';

import IssueTable from './issue_table';

import * as client from '../client';
import {resetState} from '../store';
import {sp} from '../style_tokens';
import type {Issue, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getProject: jest.fn(),
    listIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Alpha', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const statuses: Status[] = [
    {id: 's1', project_id: 'p', name: 'Backlog', category: 'backlog', color: 'gray', sort_order: 0},
];
const mk = (id: string, number: number): Issue => ({id, project_id: 'p', number, title: `Issue ${id}`, description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: number, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});

const SOURCE = fs.readFileSync(path.join(__dirname, 'issue_table.tsx'), 'utf8');

const tr = (n: number) => screen.getByText(`TSK-${n}`).closest('tr') as HTMLTableRowElement;
const collisions = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => String(c[0]).includes('conflicting property is set'));

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    mocked.getProject.mockResolvedValue({project, statuses});
    mocked.listIssues.mockResolvedValue([mk('a', 1), mk('b', 2)]);
    consoleError = jest.spyOn(console, 'error');
});
afterEach(() => consoleError.mockRestore());

async function renderTable(props: Partial<React.ComponentProps<typeof IssueTable>> = {}) {
    const r = render(
        <IssueTable
            project={project}
            {...props}
        />,
    );
    await screen.findByText('TSK-1');
    await waitFor(() => expect(within(tr(1)).getByText('Backlog')).toBeTruthy());
    return r;
}

function SelectingHost() {
    const [selected, setSelected] = useState<string | undefined>();
    return (
        <IssueTable
            project={project}
            selectedIssueId={selected}
            onSelectIssue={setSelected}
        />
    );
}

describe('static scan of issue_table.tsx', () => {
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

describe('header', () => {
    test('every th: height controlHeight32, padding 0 space12, fontSize12, weight 500, textSecondary, divider bottom border', async () => {
        await renderTable();
        const headers = screen.getAllByRole('columnheader');
        expect(headers).toHaveLength(9);
        for (const th of headers) {
            expect(th.style.height).toBe(sp.controlHeight32);
            expect(th.style.padding).toBe(`0 ${sp.space12}`);
            expect(th.style.fontSize).toBe(sp.fontSize12);
            expect(th.style.fontWeight).toBe('500');
            expect(th.style.color).toBe(sp.textSecondary);
            expect(th.style.borderBottom).toBe(`1px solid ${sp.divider}`);
        }
    });

    test('the sort button weight is 500 and stays 500 after sorting', async () => {
        await renderTable();
        const btn = within(screen.getAllByRole('columnheader')[1]).getByRole('button');
        expect(btn.style.fontWeight).toBe('500');
        fireEvent.click(btn);
        expect(within(screen.getAllByRole('columnheader')[1]).getByRole('button').style.fontWeight).toBe('500');
        expect(screen.getAllByRole('columnheader')[1].getAttribute('aria-sort')).toBe('ascending');
    });
});

describe('rows', () => {
    test('tr at rest: height controlHeight40, divider bottom border, no background', async () => {
        await renderTable();
        const row = tr(1);
        expect(row.style.height).toBe(sp.controlHeight40);
        expect(row.style.borderBottom).toBe(`1px solid ${sp.divider}`);
        expect(row.style.background).toBe('');
        expect(row.getAttribute('aria-selected')).toBe('false');
    });

    test('every td has padding 0 space12', async () => {
        await renderTable();
        const cells = within(tr(1)).getAllByRole('cell');
        expect(cells).toHaveLength(9);
        for (const td of cells) {
            expect(td.style.padding).toBe(`0 ${sp.space12}`);
        }
    });

    test('id cell: fontSize12, textSecondary, no opacity', async () => {
        await renderTable();
        const id = within(tr(1)).getAllByRole('cell')[0];
        expect(id.textContent).toBe('TSK-1');
        expect(id.style.fontSize).toBe(sp.fontSize12);
        expect(id.style.color).toBe(sp.textSecondary);
        expect(id.style.opacity).toBe('');
    });

    test('title button: fontSize14 and sp.text', async () => {
        await renderTable();
        const title = within(tr(1)).getByRole('button', {name: 'Issue a'});
        expect(title.style.fontSize).toBe(sp.fontSize14);
        expect(title.style.color).toBe(sp.text);
    });

    test('selected row uses sp.selected and keeps height and divider', async () => {
        await renderTable({selectedIssueId: 'b'});
        expect(tr(2).style.background).toBe(sp.selected);
        expect(tr(2).getAttribute('aria-selected')).toBe('true');
        expect(tr(2).style.height).toBe(sp.controlHeight40);
        expect(tr(2).style.borderBottom).toBe(`1px solid ${sp.divider}`);
        expect(tr(1).style.background).toBe('');
    });

    test('clicking rows moves sp.selected from one row to the next', async () => {
        render(<SelectingHost/>);
        await screen.findByText('TSK-1');
        fireEvent.click(tr(1));
        expect(tr(1).style.background).toBe(sp.selected);
        fireEvent.click(tr(2));
        expect(tr(2).style.background).toBe(sp.selected);
        expect(tr(1).style.background).toBe('');
    });

    test('toggling selection raises no React shorthand/longhand collision warning', async () => {
        const {rerender} = await renderTable();
        for (const sel of ['a', 'b', undefined, 'a']) {
            rerender(
                <IssueTable
                    project={project}
                    selectedIssueId={sel}
                />,
            );
        }
        expect(collisions(consoleError)).toEqual([]);
    });
});
