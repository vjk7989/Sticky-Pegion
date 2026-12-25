// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge tests for the "Sprints" dialog (H20.36).

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import {SprintsButton} from './sprint_dialog';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {formatDueDate} from '../due_date';
import * as store from '../store';
import type {ProjectSprints, Sprint} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    turnOnSprints: jest.fn(),
    changeSprintLength: jest.fn(),
    turnOffSprints: jest.fn(),
}));
jest.mock('../store', () => ({...jest.requireActual('../store'), loadProjectMeta: jest.fn()}));

const mocked = client as jest.Mocked<typeof client>;
const reload = store.loadProjectMeta as jest.MockedFunction<typeof store.loadProjectMeta>;

const DAY = 86400000;
const START = Date.UTC(2026, 2, 2);
const NOW = Date.UTC(2026, 2, 10, 12);
const sprint = (n: number, closedAt = 0): Sprint => ({id: `s${n}`, project_id: 'p1', number: n, start_at: START + ((n - 10) * 7 * DAY), end_at: START + ((n - 9) * 7 * DAY), closed_at: closedAt});
const on = (weeks = 2, timezone = 'UTC', items = [sprint(11), sprint(10), sprint(9, 5)]): ProjectSprints => ({
    settings: {project_id: 'p1', length_weeks: weeks, timezone, created_by: 'u1', create_at: 1, update_at: 1},
    items,
});
const off: ProjectSprints = {settings: null, items: []};

type Props = React.ComponentProps<typeof SprintsButton>;
const element = (props: Partial<Props> = {}) => (
    <SprintsButton
        projectId='p1'
        sprints={off}
        isTeamAdmin={true}
        {...props}
    />
);

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', {name});
const click = (name: string) => fireEvent.click(button(name));
const dialog = () => screen.queryByRole('dialog');
const length = () => screen.getByLabelText<HTMLSelectElement>('Length');
const firstDay = () => screen.getByLabelText<HTMLInputElement>('First day');
const pick = (el: HTMLElement, value: string) => fireEvent.change(el, {target: {value}});
const escape = () => fireEvent.keyDown(dialog()!, {key: 'Escape'});
const alertText = () => screen.queryByRole('alert')?.textContent;

function open(props: Partial<Props> = {}) {
    const view = render(element(props));
    click('Sprints');
    return view;
}

// Holds the writes until the test answers them.
function hold(fn: {mockImplementation: (f: () => Promise<void>) => unknown}) {
    const calls: Array<{resolve: () => void; reject: (e: Error) => void}> = [];
    fn.mockImplementation(() => new Promise<void>((resolve, reject) => {
        calls.push({resolve, reject});
    }));
    return calls;
}

const setClock = (ms: number) => jest.spyOn(Date, 'now').mockReturnValue(ms);
const setZone = (manualTimezone: string) => {
    const host = {entities: {users: {currentUserId: 'me', profiles: {me: {timezone: {useAutomaticTimezone: false, manualTimezone}}}}}};
    setHostStore({getState: () => host, subscribe: () => () => {}});
};

beforeEach(() => {
    jest.resetAllMocks();
    setClock(NOW);
    setZone('UTC');
    reload.mockResolvedValue();
});

afterEach(() => {
    setHostStore(null);
    jest.restoreAllMocks();
});

describe('members who are not admins', () => {
    test.each([
        ['on', on(), 3],
        ['off with history', {...off, items: [sprint(9, 5)]}, 1],
        ['off', off, 0],
        ['not loaded', undefined, 0],
    ])('%s: only the list and Close', (_, sprints, rows) => {
        open({sprints, isTeamAdmin: false});
        const box = within(dialog()!);
        expect(box.getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
        expect(box.queryByRole('combobox')).toBeNull();
        expect(dialog()!.querySelector('input, form')).toBeNull();
        expect(box.queryAllByText(/^Sprint \d+$/)).toHaveLength(rows);
        expect(box.queryByText('Sprints are off for this project.') !== null).toBe(Boolean(sprints) && !sprints?.settings);
    });

    test('losing the admin right while open takes the controls away, gaining it brings them', () => {
        const view = open({sprints: on()});
        expect(button('Turn off sprints')).toBeTruthy();
        view.rerender(element({sprints: on(), isTeamAdmin: false}));
        expect(within(dialog()!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
        expect(screen.getByText('Sprint 10')).toBeTruthy();
        view.rerender(element({sprints: on()}));
        expect(button('Change length')).toBeTruthy();
        view.rerender(element({sprints: on(), isTeamAdmin: false}));
        click('Close');
        expect(dialog()).toBeNull();
    });
});

describe('the first day', () => {
    test.each([
        ['New York, a moment before midnight', 'America/New_York', Date.UTC(2026, 2, 10, 4) - 1, '2026-03-09', '2026-04-06'],
        ['New York, at midnight', 'America/New_York', Date.UTC(2026, 2, 10, 4), '2026-03-10', '2026-04-07'],
        ['New York, over the clock change', 'America/New_York', Date.UTC(2026, 2, 1, 5), '2026-03-01', '2026-03-29'],
        ['Kiritimati, already tomorrow', 'Pacific/Kiritimati', Date.UTC(2026, 2, 10, 10), '2026-03-11', '2026-04-08'],
        ['Pago Pago, still yesterday', 'Pacific/Pago_Pago', Date.UTC(2026, 2, 10, 11) - 1, '2026-03-09', '2026-04-06'],
        ['UTC, over the new year', 'UTC', Date.UTC(2026, 11, 20), '2026-12-20', '2027-01-17'],
    ])('%s', async (_, zone, now, today, last) => {
        setZone(zone);
        setClock(now);
        open();
        expect([firstDay().value, firstDay().min, firstDay().max]).toEqual([today, today, last]);
        expect(screen.getByText(`Time zone: ${zone}`)).toBeTruthy();
        pick(firstDay(), last);
        await act(async () => click('Turn on sprints'));
        expect(mocked.turnOnSprints.mock.calls).toEqual([['p1', {length_weeks: 2, first_day: last, timezone: zone}]]);
    });

    test('a day past the end, a half-typed one and one of last year are not sent, not even with Enter', () => {
        open();
        for (const value of ['2026-04-08', '', '2025-03-10', '12026-03-10']) {
            pick(firstDay(), value);
            expect(button('Turn on sprints').disabled).toBe(true);
            fireEvent.submit(firstDay().closest('form')!);
        }
        expect(mocked.turnOnSprints).not.toHaveBeenCalled();
    });

    test('left open over midnight, yesterday is no longer accepted and today is', async () => {
        const view = open();
        setClock(Date.UTC(2026, 2, 11));
        view.rerender(element());
        expect([firstDay().value, firstDay().min, button('Turn on sprints').disabled]).toEqual(['2026-03-10', '2026-03-11', true]);
        pick(firstDay(), '2026-03-11');
        await act(async () => click('Turn on sprints'));
        expect(mocked.turnOnSprints.mock.calls[0][1].first_day).toBe('2026-03-11');
    });
});

describe('writing', () => {
    test.each(['1', '4'])('all four lengths are offered; %s is sent as a number', async (weeks) => {
        open();
        expect(within(length()).getAllByRole('option').map((o) => o.textContent)).toEqual(['1 week', '2 weeks', '3 weeks', '4 weeks']);
        pick(length(), weeks);
        await act(async () => click('Turn on sprints'));
        expect(mocked.turnOnSprints.mock.calls[0][1].length_weeks).toBe(Number(weeks));
    });

    test.each([
        ['turn on', () => mocked.turnOnSprints, off, 'Turn on sprints'],
        ['change', () => mocked.changeSprintLength, on(), 'Change length'],
        ['turn off', () => mocked.turnOffSprints, on(), 'Turn off sprints'],
    ])('%s: a double click writes once, and the controls are locked meanwhile', async (_, fn, sprints, name) => {
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
        const calls = hold(fn() as unknown as Parameters<typeof hold>[0]);
        open({sprints});
        pick(length(), '3');
        const pressed = button(name);
        act(() => {
            pressed.click();
            pressed.click();
        });
        fireEvent.submit(length().closest('form')!);
        expect(calls).toHaveLength(1);
        expect(confirm.mock.calls.length).toBe(name === 'Turn off sprints' ? 1 : 0);
        expect(length().closest('fieldset')!.disabled).toBe(true);
        expect(document.activeElement).toBe(dialog());
        escape();
        expect(dialog()).not.toBeNull();
        expect(reload).not.toHaveBeenCalled();
        await act(async () => calls[0].resolve());
        expect(reload.mock.calls).toEqual([['p1']]);
        expect(length().closest('fieldset')!.disabled).toBe(false);
        expect(length().value).toBe('2');
    });

    test.each([
        ['turn on', 400, 'first day is out of range', () => mocked.turnOnSprints, off, 'Turn on sprints'],
        ['turn on', 409, 'sprints are already on', () => mocked.turnOnSprints, off, 'Turn on sprints'],
        ['change', 403, 'only a team admin can do this', () => mocked.changeSprintLength, on(), 'Change length'],
        ['turn off', 404, 'sprints are off', () => mocked.turnOffSprints, on(), 'Turn off sprints'],
    ])('%s refused with %i keeps the choices; trying again clears the reason', async (_, code, reason, fn, sprints, name) => {
        jest.spyOn(window, 'confirm').mockReturnValue(true);
        const calls = hold(fn() as unknown as Parameters<typeof hold>[0]);
        open({sprints});
        pick(length(), '4');
        if (!sprints.settings) {
            pick(firstDay(), '2026-03-20');
        }
        click(name);
        await act(async () => calls[0].reject(new client.ApiError(reason, code)));
        expect([alertText(), length().value, reload.mock.calls.length]).toEqual([reason, '4', 0]);
        if (!sprints.settings) {
            expect(firstDay().value).toBe('2026-03-20');
        }
        click(name);
        expect(alertText()).toBeUndefined();
        expect(calls).toHaveLength(2);
        await act(async () => calls[1].resolve());
        expect(alertText()).toBeUndefined();
    });

    test('a failure without a reason still says something', async () => {
        mocked.turnOnSprints.mockRejectedValue(new Error(''));
        open();
        await act(async () => click('Turn on sprints'));
        expect(alertText()).toBe('Something went wrong');
    });

    test('the same length is not sent, not even with Enter', () => {
        open({sprints: on(3)});
        expect(length().value).toBe('3');
        fireEvent.submit(length().closest('form')!);
        pick(length(), '1');
        pick(length(), '3');
        fireEvent.submit(length().closest('form')!);
        expect(mocked.changeSprintLength).not.toHaveBeenCalled();
    });

    test('a cancelled question writes nothing and can be asked again', async () => {
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
        open({sprints: on()});
        pick(length(), '3');
        click('Turn off sprints');
        click('Turn off sprints');
        expect(confirm).toHaveBeenCalledTimes(2);
        expect(mocked.turnOffSprints).not.toHaveBeenCalled();
        expect(length().value).toBe('3');
        expect(button('Turn off sprints').closest('fieldset')!.disabled).toBe(false);
        confirm.mockReturnValue(true);
        await act(async () => click('Turn off sprints'));
        expect(mocked.turnOffSprints.mock.calls).toEqual([['p1']]);
    });

    test('after a write the choices start over', async () => {
        const view = open();
        pick(length(), '4');
        pick(firstDay(), '2026-03-20');
        await act(async () => click('Turn on sprints'));
        view.rerender(element({sprints: on(4)}));
        expect([length().value, button('Change length').disabled]).toEqual(['4', true]);
        view.rerender(element());
        expect([length().value, firstDay().value]).toEqual(['2', '2026-03-10']);
        escape();
        expect(dialog()).toBeNull();
    });
});

describe('someone else changes the sprints while it is open', () => {
    test('an untouched length follows, a chosen one stays', () => {
        const view = open({sprints: on(2)});
        view.rerender(element({sprints: on(3)}));
        expect([length().value, button('Change length').disabled]).toEqual(['3', true]);
        pick(length(), '4');
        view.rerender(element({sprints: on(1)}));
        expect([length().value, button('Change length').disabled]).toEqual(['4', false]);
    });

    test('turned on, the form becomes the one for changing', () => {
        const view = open();
        pick(firstDay(), '2026-03-20');
        view.rerender(element({sprints: on(2)}));
        expect(screen.queryByLabelText('First day')).toBeNull();
        expect(button('Turn off sprints')).toBeTruthy();
        escape();
        expect(dialog()).toBeNull();
    });
});

describe('closing', () => {
    test('Escape keeps a chosen length, closes once it is back; other keys do nothing', () => {
        open({sprints: on()});
        expect(document.activeElement).toBe(button('Close'));
        fireEvent.keyDown(dialog()!, {key: 'Enter'});
        pick(length(), '3');
        escape();
        expect(dialog()).not.toBeNull();
        pick(length(), '2');
        escape();
        expect(dialog()).toBeNull();
        expect(document.activeElement).toBe(button('Sprints'));
    });

    test('Close works at once, drops the choices and returns the focus', () => {
        open({sprints: on()});
        pick(length(), '3');
        click('Close');
        expect(dialog()).toBeNull();
        expect(document.activeElement).toBe(button('Sprints'));
        click('Sprints');
        expect(length().value).toBe('2');
    });

    test('closed during a write, it still rereads the project and shows nothing later', async () => {
        const calls = hold(mocked.turnOnSprints as unknown as Parameters<typeof hold>[0]);
        open();
        click('Turn on sprints');
        click('Close');
        await act(async () => calls[0].resolve());
        expect(reload.mock.calls).toEqual([['p1']]);
        expect(dialog()).toBeNull();
        click('Sprints');
        click('Turn on sprints');
        click('Close');
        await act(async () => calls[1].reject(new Error('late')));
        click('Sprints');
        expect(alertText()).toBeUndefined();
    });

    test('Escape waits for a write, also with nothing chosen', async () => {
        const calls = hold(mocked.turnOnSprints as unknown as Parameters<typeof hold>[0]);
        open();
        click('Turn on sprints');
        escape();
        expect(dialog()).not.toBeNull();
        await act(async () => calls[0].resolve());
        escape();
        expect(dialog()).toBeNull();
    });

    test('going to another project and back does not open it again', () => {
        const view = open({sprints: on()});
        view.rerender(element({projectId: 'p2'}));
        view.rerender(element({sprints: on()}));
        expect(dialog()).toBeNull();
    });

    test('another project closes it for good, and a late refusal is not shown there', async () => {
        const calls = hold(mocked.turnOffSprints as unknown as Parameters<typeof hold>[0]);
        jest.spyOn(window, 'confirm').mockReturnValue(true);
        const view = open({sprints: on()});
        click('Turn off sprints');
        view.rerender(element({projectId: 'p2'}));
        expect(dialog()).toBeNull();
        click('Sprints');
        await act(async () => calls[0].reject(new Error('late')));
        expect(alertText()).toBeUndefined();
        click('Close');
        view.rerender(element({sprints: on()}));
        expect(dialog()).toBeNull();
    });
});

describe('the list', () => {
    const states = () => within(dialog()!).getAllByText(/^Sprint \d+$/).map((e) => `${e.textContent} ${e.parentElement!.lastElementChild!.textContent}`);
    const rows = () => within(dialog()!).getAllByText(/^Sprint \d+$/).map((e) => e.parentElement!.textContent);

    test('newest first by number, whatever order they come in, with a state each', () => {
        open({sprints: on(1, 'UTC', [sprint(9, 5), sprint(10), sprint(12), sprint(11)]), isTeamAdmin: false});
        expect(states()).toEqual(['Sprint 12 Planned', 'Sprint 11 Next', 'Sprint 10 Current', 'Sprint 9 Closed']);
    });

    test('a moment before the first day the first one is Next, on the first day it is Current', () => {
        const items = [sprint(11), sprint(10)];
        setClock(START - 1);
        const view = open({sprints: on(1, 'UTC', items)});
        expect(states()).toEqual(['Sprint 11 Planned', 'Sprint 10 Next']);
        setClock(START);
        view.rerender(element({sprints: on(1, 'UTC', items)}));
        expect(states()).toEqual(['Sprint 11 Next', 'Sprint 10 Current']);
    });

    test('dates are those of the project zone, and of the viewer when sprints are off', () => {
        setZone('Pacific/Pago_Pago');
        const kiritimati = {...sprint(1, 5), start_at: Date.UTC(2026, 2, 1, 10), end_at: Date.UTC(2026, 2, 8, 10)};
        const view = open({sprints: on(1, 'Pacific/Kiritimati', [kiritimati])});
        expect(rows()).toEqual([`Sprint 1${formatDueDate('2026-03-02')} – ${formatDueDate('2026-03-08')}Closed`]);
        view.rerender(element({sprints: {settings: null, items: [kiritimati]}}));
        expect(rows()).toEqual([`Sprint 1${formatDueDate('2026-02-28')} – ${formatDueDate('2026-03-07')}Closed`]);
    });
});

describe('loading', () => {
    test('with the sprints there, nothing is read', () => {
        open();
        expect(reload).not.toHaveBeenCalled();
        expect(screen.queryByText('Loading...')).toBeNull();
    });

    test('a failed load says why, and an event can still bring the sprints', async () => {
        reload.mockRejectedValue(new Error('offline'));
        const view = render(element({sprints: undefined}));
        expect(reload).not.toHaveBeenCalled();
        await act(async () => click('Sprints'));
        expect(alertText()).toBe('offline');
        expect(screen.queryByRole('button', {name: 'Turn on sprints'})).toBeNull();
        view.rerender(element({sprints: on()}));
        expect(screen.queryByText('Loading...')).toBeNull();
        expect(screen.getByText('Sprint 10')).toBeTruthy();
    });
});
