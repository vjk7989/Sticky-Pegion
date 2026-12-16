// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen, within} from '@testing-library/react';
import React, {useState} from 'react';

import IssueBoard from './issue_board';

import * as client from '../client';
import {resetState} from '../store';
import {sp} from '../style_tokens';
import type {Issue, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    patchIssue: jest.fn(),
    createIssue: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Alpha', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const statuses: Status[] = [
    {id: 's1', project_id: 'p', name: 'Backlog', category: 'backlog', color: 'gray', sort_order: 0},
    {id: 's2', project_id: 'p', name: 'Done', category: 'completed', color: 'green', sort_order: 1},
];
const mk = (id: string, number: number, status: string): Issue => ({id, project_id: 'p', number, title: `Issue ${id}`, description: '', status_id: status, priority: 0, assignee_id: '', parent_id: '', sort_order: number, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});

const col = (name: string) => screen.getByRole('region', {name});
const card = (name: string) => screen.getByRole('button', {name: new RegExp(`Issue ${name}\\b`)});

// The effective border colour of an element, whether it was set through the
// `border` shorthand or through the `borderColor` longhand.
function borderColor(el: HTMLElement): string {
    if (el.style.borderColor) {
        return el.style.borderColor;
    }
    const m = (/var\([^)]*\)/).exec(el.style.border);
    return m ? m[0] : '';
}

const SOURCE = fs.readFileSync(path.join(__dirname, 'issue_board.tsx'), 'utf8');

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    mocked.getProject.mockResolvedValue({project, statuses});
    mocked.listIssues.mockResolvedValue([mk('a', 1, 's1'), mk('b', 2, 's1'), mk('c', 3, 's2')]);
    mocked.patchIssue.mockImplementation(async (id, p) => ({...mk(id, 1, 's1'), ...p, update_at: 5}));
    consoleError = jest.spyOn(console, 'error');
});
afterEach(() => consoleError.mockRestore());

async function renderBoard(props: Partial<React.ComponentProps<typeof IssueBoard>> = {}) {
    const utils = render(
        <IssueBoard
            project={project}
            {...props}
        />,
    );
    await screen.findByRole('button', {name: /Issue a\b/});
    return utils;
}

// A host that keeps the selection in state, as TrackerMain does.
function SelectingHost() {
    const [selected, setSelected] = useState<string | undefined>();
    return (
        <IssueBoard
            project={project}
            selectedIssueId={selected}
            onSelectIssue={setSelected}
        />
    );
}

describe('static scan of issue_board.tsx', () => {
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

    test('card hover uses hoverId state and mouse enter/leave, and selected comes after hover', () => {
        expect(SOURCE).toMatch(/useState<string \| null>\(null\)/);
        expect(SOURCE).toMatch(/onMouseEnter=\{\(\) => setHoverId\(issue\.id\)\}/);
        expect(SOURCE).toMatch(/onMouseLeave=\{\(\) => setHoverId\(null\)\}/);
        const hovered = SOURCE.indexOf('styles.hovered');
        const selected = SOURCE.indexOf('styles.selected');
        expect(hovered).toBeGreaterThan(-1);
        expect(selected).toBeGreaterThan(hovered);
    });
});

describe('columns', () => {
    test('the board gap is sp.space8', async () => {
        await renderBoard();
        const board = col('Backlog').parentElement as HTMLElement;
        expect(board.style.gap).toBe(sp.space8);
    });

    test('header is fontSize14, weight 600, sp.text', async () => {
        await renderBoard();
        const header = within(col('Backlog')).getByText('Backlog').parentElement as HTMLElement;
        expect(header.style.fontSize).toBe(sp.fontSize14);
        expect(header.style.fontWeight).toBe('600');
        expect(header.style.color).toBe(sp.text);
    });

    test('count is fontSize12 and textTertiary, with no opacity', async () => {
        await renderBoard();
        const count = within(col('Backlog')).getByText('2');
        expect(count.style.fontSize).toBe(sp.fontSize12);
        expect(count.style.color).toBe(sp.textTertiary);
        expect(count.style.opacity).toBe('');
        expect(within(col('Done')).getByText('1').style.color).toBe(sp.textTertiary);
    });

    test('an empty column still shows a styled count of 0', async () => {
        mocked.listIssues.mockResolvedValue([mk('a', 1, 's1')]);
        await renderBoard();
        const count = within(col('Done')).getByText('0');
        expect(count.style.color).toBe(sp.textTertiary);
        expect(count.style.fontSize).toBe(sp.fontSize12);
    });
});

describe('card', () => {
    test('at rest: panelBg, 1px solid border, radius8, space12', async () => {
        await renderBoard();
        const a = card('a');
        expect(a.style.background).toBe(sp.panelBg);
        expect(a.style.border).toBe(`1px solid ${sp.border}`);
        expect(a.style.borderRadius).toBe(sp.radius8);
        expect(a.style.padding).toBe(sp.space12);
    });

    test('hovered: border colour becomes textTertiary', async () => {
        await renderBoard();
        fireEvent.mouseEnter(card('a'));
        expect(borderColor(card('a'))).toBe(sp.textTertiary);
        expect(borderColor(card('b'))).toBe(sp.border);
    });

    test('selected at rest: border colour is primary', async () => {
        await renderBoard({selectedIssueId: 'a'});
        expect(borderColor(card('a'))).toBe(sp.primary);
        expect(card('a').getAttribute('aria-pressed')).toBe('true');
        expect(borderColor(card('b'))).toBe(sp.border);
    });

    test('selected + hovered: primary wins over textTertiary', async () => {
        await renderBoard({selectedIssueId: 'a'});
        fireEvent.mouseEnter(card('a'));
        expect(borderColor(card('a'))).toBe(sp.primary);
        fireEvent.mouseLeave(card('a'));
        expect(borderColor(card('a'))).toBe(sp.primary);
    });

    test('mouse leave clears the hover and the rest border comes back', async () => {
        await renderBoard();
        fireEvent.mouseEnter(card('a'));
        expect(borderColor(card('a'))).toBe(sp.textTertiary);
        fireEvent.mouseLeave(card('a'));
        expect(borderColor(card('a'))).toBe(sp.border);
    });

    test('mixing the border shorthand with the borderColor longhand raises no React style-collision warning', async () => {
        await renderBoard();
        fireEvent.mouseEnter(card('a'));
        fireEvent.mouseLeave(card('a'));
        const collisions = consoleError.mock.calls.filter((c) => String(c[0]).includes('conflicting property is set'));
        expect(collisions).toEqual([]);
    });

    test('hovering A then B leaves only B hovered', async () => {
        await renderBoard();
        fireEvent.mouseEnter(card('a'));
        fireEvent.mouseEnter(card('b'));
        expect(borderColor(card('b'))).toBe(sp.textTertiary);
        expect(borderColor(card('a'))).not.toBe(sp.textTertiary);
    });

    test('hovering a card in another column moves the hover there', async () => {
        await renderBoard();
        fireEvent.mouseEnter(card('a'));
        fireEvent.mouseLeave(card('a'));
        fireEvent.mouseEnter(card('c'));
        expect(borderColor(card('c'))).toBe(sp.textTertiary);
        expect(borderColor(card('a'))).not.toBe(sp.textTertiary);
    });

    test('a mouse leave on a card that is not hovered clears nothing harmful', async () => {
        await renderBoard({selectedIssueId: 'b'});
        fireEvent.mouseLeave(card('a'));
        expect(borderColor(card('b'))).toBe(sp.primary);
        expect(borderColor(card('a'))).not.toBe(sp.textTertiary);
    });
});

describe('drag with hover', () => {
    test('hover does not break the drop target outline, and the drop still moves the card', async () => {
        await renderBoard();
        const a = card('a');
        fireEvent.mouseEnter(a);
        const dataTransfer = {setData: jest.fn(), getData: jest.fn(() => ''), dropEffect: 'none', effectAllowed: 'all'};
        fireEvent.dragStart(a, {dataTransfer});
        fireEvent.dragOver(col('Done'), {dataTransfer});
        expect(col('Done').style.outline).toBe(`2px dashed ${sp.primary}`);
        expect(col('Backlog').style.outline).toBe('');
        fireEvent.drop(col('Done'), {dataTransfer});
        fireEvent.dragEnd(a, {dataTransfer});
        expect(col('Done').style.outline).toBe('');
        expect(await within(col('Done')).findByRole('button', {name: /Issue a\b/})).toBeTruthy();
        expect(mocked.patchIssue).toHaveBeenCalledWith('a', {status_id: 's2'});
    });
});

describe('keyboard', () => {
    test('focus alone does not apply the hover style', async () => {
        await renderBoard();
        const a = card('a');
        a.focus();
        fireEvent.focus(a);
        expect(document.activeElement).toBe(a);
        expect(borderColor(a)).toBe(sp.border);
    });

    test('activating a focused card selects it and shows the primary border without any mouse event', async () => {
        render(<SelectingHost/>);
        const a = await screen.findByRole('button', {name: /Issue a\b/});
        a.focus();

        // A native button turns Enter into a click; jsdom does not, so fire both.
        fireEvent.keyDown(a, {key: 'Enter'});
        fireEvent.click(a);
        expect(card('a').getAttribute('aria-pressed')).toBe('true');
        expect(borderColor(card('a'))).toBe(sp.primary);
        expect(borderColor(card('b'))).toBe(sp.border);
    });
});
