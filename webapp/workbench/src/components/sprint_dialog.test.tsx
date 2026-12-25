// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment jsdom
 */

import '@testing-library/jest-dom';
import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import {SprintsButton} from './sprint_dialog';

import * as client from '../client';
import {formatDueDate} from '../due_date';
import * as store from '../store';
import type {ProjectSprints} from '../types';

jest.mock('../client');
jest.mock('../store', () => ({...jest.requireActual('../store'), loadProjectMeta: jest.fn()}));

const mocked = client as jest.Mocked<typeof client>;
const reload = store.loadProjectMeta as jest.MockedFunction<typeof store.loadProjectMeta>;

const DAY = 86400000;
const NOW = Date.UTC(2026, 2, 10, 12);
const off: ProjectSprints = {settings: null, items: []};
const on: ProjectSprints = {
    settings: {project_id: 'p1', length_weeks: 2, timezone: 'UTC', created_by: 'u1', create_at: 1, update_at: 1},
    items: [1, 2, 3].map((n) => ({id: `s${n}`, project_id: 'p1', number: n, start_at: Date.UTC(2026, 2, 2) + ((n - 2) * 14 * DAY), end_at: Date.UTC(2026, 2, 2) + ((n - 1) * 14 * DAY), closed_at: n === 1 ? 5 : 0})),
};

function open(sprints: ProjectSprints, isTeamAdmin = true) {
    const view = render(
        <SprintsButton
            projectId='p1'
            sprints={sprints}
            isTeamAdmin={isTeamAdmin}
        />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Sprints'}));
    return view;
}

const button = (name: string) => screen.getByRole('button', {name});
const click = (name: string) => fireEvent.click(button(name));
const escape = () => fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});

beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
});

afterEach(() => jest.restoreAllMocks());

test('a member sees the list with its states and no controls', () => {
    open(on, false);
    expect(screen.getAllByText(/^Sprint \d$/).map((e) => e.parentElement!.textContent)).toEqual([
        `Sprint 3${formatDueDate('2026-03-16')} – ${formatDueDate('2026-03-29')}Next`,
        `Sprint 2${formatDueDate('2026-03-02')} – ${formatDueDate('2026-03-15')}Current`,
        `Sprint 1${formatDueDate('2026-02-16')} – ${formatDueDate('2026-03-01')}Closed`,
    ]);
    expect(screen.queryByLabelText('Length')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Turn off sprints'})).not.toBeInTheDocument();
});

test('a member with sprints off is told so', () => {
    open(off, false);
    expect(screen.getByText('Sprints are off for this project.')).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Turn on sprints'})).not.toBeInTheDocument();
});

test('turning on sends the choices once and rereads the project', async () => {
    let done: () => void = () => undefined;
    mocked.turnOnSprints.mockReturnValue(new Promise<void>((r) => {
        done = r;
    }));
    open(off);
    const day = screen.getByLabelText('First day');
    expect(screen.getByLabelText('Length')).toHaveValue('2');
    expect(day).toHaveValue('2026-03-10');
    expect(day).toHaveAttribute('min', '2026-03-10');
    expect(day).toHaveAttribute('max', '2026-04-07');
    expect(screen.getByText(/^Time zone: /)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Length'), {target: {value: '3'}});
    click('Turn on sprints');
    fireEvent.submit(day.closest('form')!);
    expect(mocked.turnOnSprints).toHaveBeenCalledTimes(1);
    expect(mocked.turnOnSprints).toHaveBeenCalledWith('p1', {length_weeks: 3, first_day: '2026-03-10', timezone: expect.any(String)});
    await act(async () => done());
    expect(reload).toHaveBeenCalledWith('p1');
});

test('a missing or out of range first day is not sent', () => {
    open(off);
    for (const value of ['', '2026-03-09', '2026-04-08']) {
        fireEvent.change(screen.getByLabelText('First day'), {target: {value}});
        expect(button('Turn on sprints')).toBeDisabled();
        fireEvent.submit(screen.getByLabelText('First day').closest('form')!);
    }
    expect(mocked.turnOnSprints).not.toHaveBeenCalled();
});

test('a refusal shows the reason and keeps the choices', async () => {
    mocked.turnOnSprints.mockRejectedValue(new Error('sprints are already on'));
    open(off);
    fireEvent.change(screen.getByLabelText('First day'), {target: {value: '2026-03-16'}});
    await act(async () => click('Turn on sprints'));
    expect(screen.getByRole('alert')).toHaveTextContent('sprints are already on');
    expect(screen.getByLabelText('First day')).toHaveValue('2026-03-16');
    expect(reload).not.toHaveBeenCalled();
});

test('a failed reread after a write shows no error and resets the choices', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mocked.changeSprintLength.mockResolvedValue();
    reload.mockRejectedValue(new Error('offline'));
    open(on);
    fireEvent.change(screen.getByLabelText('Length'), {target: {value: '4'}});
    await act(async () => click('Change length'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Length')).toHaveValue('2');
});

test('only the next sprint reads Next before the first day', () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 0, 1));
    open({...on, items: on.items.slice(1)}, false);
    expect(screen.getByText('Next').parentElement).toHaveTextContent('Sprint 2');
    expect(screen.getByText('Planned').parentElement).toHaveTextContent('Sprint 3');
});

test('changes the length, saying the current sprint keeps its end', async () => {
    mocked.changeSprintLength.mockResolvedValue();
    open(on);
    expect(screen.getByText('The current sprint keeps its end date.')).toBeInTheDocument();
    expect(button('Change length')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Length'), {target: {value: '4'}});
    await act(async () => click('Change length'));
    expect(mocked.changeSprintLength).toHaveBeenCalledWith('p1', {length_weeks: 4});
    expect(reload).toHaveBeenCalledWith('p1');
});

test('turning off asks first and says what happens', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    mocked.turnOffSprints.mockResolvedValue();
    open(on);
    click('Turn off sprints');
    expect(confirm).toHaveBeenCalledWith('Turn off sprints? The current sprint ends now, unfinished issues leave their sprint, finished ones keep it.');
    expect(mocked.turnOffSprints).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await act(async () => click('Turn off sprints'));
    expect(mocked.turnOffSprints).toHaveBeenCalledWith('p1');
    expect(screen.getByRole('dialog')).toHaveFocus();
});

test('Escape keeps a changed choice, else closes and returns focus', () => {
    open(off);
    expect(button('Close')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('First day'), {target: {value: ''}});
    escape();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('First day'), {target: {value: '2026-03-10'}});
    escape();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button('Sprints')).toHaveFocus();
});

test('opened before the project detail is loaded, it loads it', () => {
    reload.mockResolvedValue();
    render(
        <SprintsButton
            projectId='p1'
            sprints={undefined}
            isTeamAdmin={true}
        />,
    );
    click('Sprints');
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(reload).toHaveBeenCalledWith('p1');
});

test('Escape in the dialog never reaches the issue panel behind it', () => {
    const panel = jest.fn();
    document.addEventListener('keydown', panel);
    open(off);
    fireEvent.change(screen.getByLabelText('First day'), {target: {value: ''}});
    escape();
    fireEvent.change(screen.getByLabelText('First day'), {target: {value: '2026-03-10'}});
    escape();
    document.removeEventListener('keydown', panel);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(panel).not.toHaveBeenCalled();
});

test('the dialog closes when the project changes', () => {
    const view = open(on);
    view.rerender(
        <SprintsButton
            projectId='p2'
            sprints={undefined}
            isTeamAdmin={true}
        />,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
