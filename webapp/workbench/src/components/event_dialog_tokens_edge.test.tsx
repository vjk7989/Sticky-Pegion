// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import EventDialog from './event_dialog';

import * as client from '../client';
import {sp} from '../style_tokens';
import type {Calendar, CalendarEvent} from '../types';

// 3b.5.3: event_dialog inline styles go through sp. Rendered checks of the real styles.

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    autocompleteUsers: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);

const cal = (id: string, name: string): Calendar => ({id, team_id: 't', owner_id: '', name, color: '#fff', created_by: 'u', create_at: 1, update_at: 1});
const CALS = [cal('c1', 'Team'), cal('c2', 'Mine')];

const ev = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id: 'e1', calendar_id: 'c1', team_id: 't', title: 'Standup', description: '', location: '', start_at: utc(2027, 2, 10, 14), end_at: utc(2027, 2, 10, 15), all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

type Props = React.ComponentProps<typeof EventDialog>;

function mount(over: Partial<Props> = {}) {
    const props: Props = {
        mode: 'create',
        teamId: 't',
        tz: 'UTC',
        calendars: CALS,
        initial: {start: utc(2027, 2, 10, 9), end: utc(2027, 2, 10, 10)},
        onSave: jest.fn().mockResolvedValue(undefined),
        onDelete: jest.fn().mockResolvedValue(undefined),
        onClose: jest.fn(),
        ...over,
    };
    return render(<EventDialog {...props}/>);
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const collisions = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => String(c[0]).includes('conflicting property is set'));

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    mocked.autocompleteUsers.mockResolvedValue([]);
    consoleError = jest.spyOn(console, 'error');
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('scrim and dialog', () => {
    test('the scrim is sp.overlay, not a literal rgba', () => {
        mount();
        const scrim = screen.getByRole('dialog').parentElement as HTMLElement;
        expect(scrim.getAttribute('role')).toBe('presentation');
        expect(scrim.style.background).toBe(sp.overlay);
        expect(scrim.getAttribute('style')).not.toMatch(/rgba\(/);
        expect(scrim.style.position).toBe('fixed');
        expect(scrim.style.zIndex).toBe('1050');
    });

    test('the dialog uses shadowModal, panelBg, centre text, radius8 and space24', () => {
        mount();
        const d = screen.getByRole('dialog');
        expect(d.style.boxShadow).toBe(sp.shadowModal);
        expect(d.style.background).toBe(sp.panelBg);
        expect(d.style.color).toBe(sp.text);
        expect(d.style.borderRadius).toBe(sp.radius8);
        expect(d.style.padding).toBe(sp.space24);
        expect(d.getAttribute('style')).not.toMatch(/rgba\(/);
    });

    test('the edit and read-only dialogs share the same scrim and shadow', () => {
        const view = mount({mode: 'edit', initial: {event: ev(), occStart: 0}});
        expect(screen.getByRole('dialog').style.boxShadow).toBe(sp.shadowModal);
        expect((screen.getByRole('dialog').parentElement as HTMLElement).style.background).toBe(sp.overlay);
        view.unmount();
        mount({mode: 'edit', readOnly: true, initial: {event: ev(), occStart: 0}});
        expect(screen.getByRole('dialog').style.boxShadow).toBe(sp.shadowModal);
    });
});

describe('fields', () => {
    test('inputs keep a 1px solid centre-text border with radius4 and space6/space8 padding', () => {
        mount();
        const title = screen.getByLabelText('Title');
        expect(title.style.border).toBe(`1px solid ${sp.text}`);
        expect(title.style.borderRadius).toBe(sp.radius4);
        expect(title.style.padding).toBe(`${sp.space6} ${sp.space8}`);
    });

    test('the time error is errorText and keeps its extra bottom margin', () => {
        mount();
        type('Title', 'x');
        type('End time', '09:00');
        const err = screen.getByText('The end must be after the start.');
        expect(err.style.color).toBe(sp.errorText);
        expect(err.style.fontSize).toBe(sp.fontSize12);
        expect(err.style.marginBottom).not.toBe('');
    });

    test('showing and clearing the time error raises no style-collision warning', () => {
        mount();
        type('Title', 'x');
        type('End time', '09:00');
        type('End time', '11:00');
        expect(screen.queryByText('The end must be after the start.')).toBeNull();
        type('End time', '08:00');
        expect(collisions(consoleError)).toEqual([]);
    });
});

describe('participant chips', () => {
    test('a participant chip is divider-filled with space4 gap and space6 padding', () => {
        mount({mode: 'edit', initial: {event: ev({participant_ids: ['u1', 'u2']}), occStart: 0}});
        const removes = screen.getAllByRole('button', {name: /^Remove /});
        expect(removes).toHaveLength(2);
        const chip = removes[0].closest('li') as HTMLElement;
        expect(chip.style.background).toBe(sp.divider);
        expect(chip.style.gap).toBe(sp.space4);
        expect(chip.style.padding).toBe(`0 ${sp.space6}`);
    });

    test('the merged list+chips style keeps margin 0 with a space4 bottom margin', () => {
        mount({mode: 'edit', initial: {event: ev({participant_ids: ['u1']}), occStart: 0}});
        const ul = (screen.getByRole('button', {name: /^Remove /}).closest('li') as HTMLElement).parentElement as HTMLElement;
        expect(ul.style.marginBottom).toBe(sp.space4);
        expect(ul.style.marginTop).toBe('0px');
        expect(ul.style.gap).toBe(sp.space4);
    });

    test('removing chips down to none raises no style-collision warning', () => {
        mount({mode: 'edit', initial: {event: ev({participant_ids: ['u1', 'u2']}), occStart: 0}});
        fireEvent.click(screen.getAllByRole('button', {name: /^Remove /})[0]);
        fireEvent.click(screen.getAllByRole('button', {name: /^Remove /})[0]);
        expect(screen.queryAllByRole('button', {name: /^Remove /})).toHaveLength(0);
        expect(collisions(consoleError)).toEqual([]);
    });
});
