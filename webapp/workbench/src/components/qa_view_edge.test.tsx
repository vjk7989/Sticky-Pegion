// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import {QaView} from './qa_view';
import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetState} from '../store';
import type {Project, Status} from '../types';

jest.mock('./qa_cases', () => ({
    QaCases: ({project}: {project: {id: string}}) => <p>{`cases ${project.id}`}</p>,
}));
jest.mock('./qa_runs', () => ({
    QaRuns: ({project, statuses}: {project: {id: string}; statuses: Array<{id: string}>}) => (
        <p>{`runs ${project.id} [${statuses.map((s) => s.id).join(',')}]`}</p>
    ),
}));

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    getProjectTime: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const proj = (id: string, identifier: string, name: string): Project => ({id, team_id: 't1', identifier, name, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const alpha = proj('p1', 'ABC', 'Alpha');
const beta = proj('p2', 'BBB', 'Beta');
const status = (id: string, projectId: string, name: string, position: number): Status => ({id, project_id: projectId, name, category: 'todo', position} as unknown as Status);
const ALPHA_STATUSES = [status('s1', 'p1', 'Todo', 0), status('s2', 'p1', 'Done', 1)];
const BETA_STATUSES = [status('s3', 'p2', 'Open', 0)];

const pressed = (name: string) => screen.getByRole('button', {name}).getAttribute('aria-pressed');

const flush = () => act(async () => {
    await new Promise((r) => setTimeout(r, 0));
});

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    localStorage.clear();
});

describe('QaView edges', () => {
    const tabs = () => within(screen.getByRole('region', {name: 'Tests'})).getAllByRole('button');

    test('renders exactly two toggles, Cases then Runs, with exactly one pressed', () => {
        render(
            <QaView
                project={alpha}
                statuses={[]}
            />,
        );
        expect(tabs().map((b) => b.textContent)).toEqual(['Cases', 'Runs']);
        expect(tabs().filter((b) => b.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
        expect(tabs().every((b) => b.getAttribute('type') === 'button')).toBe(true);
    });

    test('clicking the already active toggle keeps it pressed and keeps one pressed', () => {
        render(
            <QaView
                project={alpha}
                statuses={[]}
            />,
        );
        fireEvent.click(screen.getByRole('button', {name: 'Cases'}));
        expect([pressed('Cases'), pressed('Runs')]).toEqual(['true', 'false']);
        expect(screen.getByText('cases p1')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Runs'}));
        fireEvent.click(screen.getByRole('button', {name: 'Runs'}));
        expect([pressed('Cases'), pressed('Runs')]).toEqual(['false', 'true']);
        expect(screen.getByText('runs p1 []')).toBeTruthy();
    });

    test('Runs receives the exact project and statuses, in order', () => {
        render(
            <QaView
                project={beta}
                statuses={ALPHA_STATUSES}
            />,
        );
        fireEvent.click(screen.getByRole('button', {name: 'Runs'}));
        expect(screen.getByText('runs p2 [s1,s2]')).toBeTruthy();
    });

    test('an empty status list reaches Runs as an empty list', () => {
        render(
            <QaView
                project={alpha}
                statuses={[]}
            />,
        );
        fireEvent.click(screen.getByRole('button', {name: 'Runs'}));
        expect(screen.getByText('runs p1 []')).toBeTruthy();
        expect(screen.queryByText(/^cases/)).toBeNull();
    });

    test('a new project prop without a key keeps the tab and passes the new project', () => {
        const {rerender} = render(
            <QaView
                project={alpha}
                statuses={[]}
            />,
        );
        fireEvent.click(screen.getByRole('button', {name: 'Runs'}));
        rerender(
            <QaView
                project={beta}
                statuses={BETA_STATUSES}
            />,
        );
        expect(screen.getByText('runs p2 [s3]')).toBeTruthy();
    });

    test('the active toggle is styled differently from the inactive one', () => {
        render(
            <QaView
                project={alpha}
                statuses={[]}
            />,
        );
        const cases = screen.getByRole('button', {name: 'Cases'});
        const runs = screen.getByRole('button', {name: 'Runs'});
        expect(cases.style.fontWeight).toBe('600');
        expect(runs.style.fontWeight).not.toBe('600');
        fireEvent.click(runs);
        expect(runs.style.fontWeight).toBe('600');
        expect(cases.style.fontWeight).not.toBe('600');
    });

    test('uses sp tokens only and no icons (source guard)', () => {
        const src = fs.readFileSync(path.join(__dirname, 'qa_view.tsx'), 'utf8');
        expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(src).not.toMatch(/rgba?\(/);
        expect(src).not.toMatch(/\d+px/);
        expect(src).not.toMatch(/icon/i);
        expect(src).toMatch(/from '\.\.\/style_tokens'/);
    });
});

describe('TrackerMain Tests view edges', () => {
    const host = {getState: () => ({entities: {teams: {currentTeamId: 't1'}}}), subscribe: () => () => {}};
    const viewButtons = () => within(screen.getByRole('group', {name: 'View'})).getAllByRole('button');
    const clickBeta = () => fireEvent.click(screen.getByRole('button', {name: /^(?!Manage).*Beta/}));

    beforeEach(() => {
        setHostStore(host);
        mocked.listProjects.mockResolvedValue([alpha, beta]);
        mocked.getProject.mockImplementation(async (id) => (id === 'p2' ? {project: beta, statuses: BETA_STATUSES} : {project: alpha, statuses: ALPHA_STATUSES}));
        mocked.listIssues.mockResolvedValue([]);
        mocked.getProjectTime.mockResolvedValue({reports: [], truncated: false});
    });

    afterEach(() => setHostStore(null));

    test('view buttons are the existing views then Tests, with exactly one pressed', async () => {
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /Alpha/});
        expect(viewButtons().map((b) => b.textContent)).toEqual(['List', 'Board', 'Table', 'Time', 'Tests']);
        expect(viewButtons().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent)).toEqual(['List']);
        expect(viewButtons()[4].querySelector('i, svg')).toBeNull();
    });

    test('selecting Tests hides FilterBar and the issue view, shows QaView, and persists', async () => {
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /Alpha/});
        await screen.findByLabelText('Todo');
        expect(screen.getByLabelText('Filters')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Tests'}));
        expect(screen.getByRole('region', {name: 'Tests'})).toBeTruthy();
        expect(screen.getByText('cases p1')).toBeTruthy();
        expect(screen.queryByLabelText('Filters')).toBeNull();
        expect(screen.queryByLabelText('Todo')).toBeNull();
        expect(screen.queryByLabelText('Time report')).toBeNull();
        expect(viewButtons().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent)).toEqual(['Tests']);
        expect(localStorage.getItem('wb.view.p1')).toBe('tests');
    });

    test('a stored tests view is restored on load without mounting an issue view', async () => {
        localStorage.setItem('wb.view.p1', 'tests');
        render(<TrackerMain/>);
        await screen.findByText('cases p1');
        expect(pressed('Tests')).toBe('true');
        expect(pressed('List')).toBe('false');
        await flush();
        expect(screen.queryByLabelText('Filters')).toBeNull();
        expect(mocked.listIssues).not.toHaveBeenCalled();
        expect(mocked.getProjectTime).not.toHaveBeenCalled();
    });

    test.each(['TESTS', 'Tests', 'test', 'qa', ' tests'])('an unknown stored view %p is ignored', async (stored) => {
        localStorage.setItem('wb.view.p1', stored);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /Alpha/});
        expect(pressed('List')).toBe('true');
        expect(pressed('Tests')).toBe('false');
        expect(screen.queryByRole('region', {name: 'Tests'})).toBeNull();
        expect(screen.getByLabelText('Filters')).toBeTruthy();
    });

    test.each(['list', 'board', 'table'])('the %s view still shows FilterBar and no QaView', async (v) => {
        localStorage.setItem('wb.view.p1', v);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /Alpha/});
        expect(screen.getByLabelText('Filters')).toBeTruthy();
        expect(screen.queryByRole('region', {name: 'Tests'})).toBeNull();
        expect(screen.queryByLabelText('Time report')).toBeNull();
        expect(pressed(v[0].toUpperCase() + v.slice(1))).toBe('true');
    });

    test('the Time view still works and does not show QaView; Time to Tests swaps them', async () => {
        localStorage.setItem('wb.view.p1', 'time');
        render(<TrackerMain/>);
        await screen.findByLabelText('Time report');
        expect(screen.queryByRole('region', {name: 'Tests'})).toBeNull();
        expect(screen.queryByLabelText('Filters')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Tests'}));
        expect(screen.getByText('cases p1')).toBeTruthy();
        expect(screen.queryByLabelText('Time report')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Time'}));
        await screen.findByLabelText('Time report');
        expect(screen.queryByRole('region', {name: 'Tests'})).toBeNull();
    });

    test('Tests back to List restores FilterBar and the issue view', async () => {
        localStorage.setItem('wb.view.p1', 'tests');
        render(<TrackerMain/>);
        await screen.findByText('cases p1');
        fireEvent.click(screen.getByRole('button', {name: 'List'}));
        await screen.findByLabelText('Todo');
        expect(screen.getByLabelText('Filters')).toBeTruthy();
        expect(screen.queryByRole('region', {name: 'Tests'})).toBeNull();
        expect(localStorage.getItem('wb.view.p1')).toBe('list');
    });

    test('QaView gets the selected project statuses once loaded', async () => {
        render(<TrackerMain/>);
        await screen.findByLabelText('Todo');
        fireEvent.click(screen.getByRole('button', {name: 'Tests'}));
        fireEvent.click(screen.getByRole('button', {name: 'Runs'}));
        expect(screen.getByText('runs p1 [s1,s2]')).toBeTruthy();
    });

    test('QaView gets an empty status list when none are loaded for the project', async () => {
        localStorage.setItem('wb.view.p1', 'tests');
        render(<TrackerMain/>);
        await screen.findByText('cases p1');
        fireEvent.click(screen.getByRole('button', {name: 'Runs'}));
        expect(screen.getByText('runs p1 []')).toBeTruthy();
    });

    test('switching project remounts QaView: tab resets and the new project statuses never leak', async () => {
        localStorage.setItem('wb.view.p2', 'tests');
        render(<TrackerMain/>);
        await screen.findByLabelText('Todo');
        fireEvent.click(screen.getByRole('button', {name: 'Tests'}));
        fireEvent.click(screen.getByRole('button', {name: 'Runs'}));
        expect(screen.getByText('runs p1 [s1,s2]')).toBeTruthy();
        clickBeta();
        await screen.findByRole('heading', {name: /Beta/});
        expect(screen.getByText('cases p2')).toBeTruthy();
        expect([pressed('Cases'), pressed('Runs')]).toEqual(['true', 'false']);
        fireEvent.click(screen.getByRole('button', {name: 'Runs'}));
        expect(screen.getByText('runs p2 []')).toBeTruthy();
        expect(screen.queryByText(/runs p1/)).toBeNull();
    });

    test('switching to a project with a list stored for it leaves the Tests view', async () => {
        localStorage.setItem('wb.view.p1', 'tests');
        render(<TrackerMain/>);
        await screen.findByText('cases p1');
        clickBeta();
        await screen.findByRole('heading', {name: /Beta/});
        expect(pressed('List')).toBe('true');
        expect(screen.queryByRole('region', {name: 'Tests'})).toBeNull();
        expect(screen.getByLabelText('Filters')).toBeTruthy();
    });
});

describe('registration guard', () => {
    test('product count stays thirteen', () => {
        let mod: {Plugin: new () => {initialize(r: unknown): void}} | undefined;
        (window as unknown as {registerPlugin: unknown}).registerPlugin = jest.fn();
        jest.isolateModules(() => {
            mod = require('../index');
        });
        const reg = {registerProduct: jest.fn()};
        new mod!.Plugin().initialize(reg);
        expect(reg.registerProduct.mock.calls).toHaveLength(13);
        expect(reg.registerProduct.mock.calls.map((c) => c[2])).not.toContain('Tests');
    });
});
