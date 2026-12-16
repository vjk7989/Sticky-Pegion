// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import CalendarMain from './calendar_main';
import {setHostStore} from './tracker_main';

import {resetCalendar} from '../calendar_store';
import * as client from '../client';
import {sp} from '../style_tokens';
import type {Calendar, CalendarEvent, EventRange} from '../types';

// 3b.5.3: calendar inline styles go through sp. Rendered checks for calendar_main and a static scan of
// all five calendar files (calendar_main, event_dialog, month_grid, time_grid, planner_main).

const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listCalendars: jest.fn(),
    createCalendar: jest.fn(),
    listEvents: jest.fn(),
    createEvent: jest.fn(),
    patchEvent: jest.fn(),
    deleteEvent: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
const NOW = utc(2027, 2, 10, 12);

const cal = (id: string, name: string, owner = '', color = '#336699'): Calendar => ({id, team_id: 't', owner_id: owner, name, color, created_by: 'u', create_at: 1, update_at: 1});
const CALS = [cal('c1', 'Team'), cal('c2', 'Mine', 'me', '#993366'), cal('c3', 'Blank', '', '')];

const ev = (id: string, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c1', team_id: 't', title: id, description: '', location: '', start_at: utc(2027, 2, 10, 9), end_at: utc(2027, 2, 10, 10), all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

const E1 = ev('e1', {title: 'Standup'});
const E3 = ev('e3', {title: 'Secret', calendar_id: 'c9', start_at: utc(2027, 2, 12, 10), end_at: utc(2027, 2, 12, 11)});

const range = (): EventRange => ({
    events: [E1, E3],
    occurrences: [E1, E3].map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at})),
    truncated: false,
});

const hostState = {
    entities: {
        teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}},
        users: {currentUserId: 'me', profiles: {me: {timezone: {useAutomaticTimezone: false, manualTimezone: 'UTC'}}}},
    },
};

const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
});

async function mount() {
    const view = render(<CalendarMain now={NOW}/>);
    await flush();
    return view;
}

const collisions = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => String(c[0]).includes('conflicting property is set'));

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    resetCalendar();
    localStorage.clear();
    window.history.replaceState(null, '', '/loft/calendar');
    setHostStore({getState: () => hostState, subscribe: () => () => undefined});
    mocked.listCalendars.mockResolvedValue(CALS);
    mocked.listEvents.mockImplementation(async () => range());
    consoleError = jest.spyOn(console, 'error');
});

afterEach(() => {
    setHostStore(null);
    jest.restoreAllMocks();
});

describe('nav and centre panels', () => {
    test('the calendars sidebar is a navBg card with navText', async () => {
        await mount();
        const side = screen.getByRole('region', {name: 'Calendars'});
        expect(side.style.background).toBe(sp.navBg);
        expect(side.style.borderRadius).toBe(sp.radius8);
        expect(side.style.color).toBe(sp.navText);
        expect(side.style.padding).toBe(sp.space12);
        expect(side.style.gap).toBe(sp.space8);
    });

    test('the root is transparent with an 8px gap and centre text', async () => {
        await mount();
        const root = screen.getByRole('region', {name: 'Calendars'}).parentElement as HTMLElement;
        expect(root.style.background).toBe('transparent');
        expect(root.style.gap).toBe(sp.space8);
        expect(root.style.color).toBe(sp.text);
    });

    test('the calendar dots keep data colours; an empty colour falls back to sp.labelDefault', async () => {
        await mount();
        const side = screen.getByRole('region', {name: 'Calendars'});
        const dot = (name: string) => (within(side).getByLabelText(`Show ${name}`).nextElementSibling as HTMLElement);
        expect(dot('Team').style.background).toBe('rgb(51, 102, 153)');
        expect(dot('Mine').style.background).toBe('rgb(153, 51, 102)');
        expect(dot('Blank').style.background).toBe('var(--sp-label-grey)');
    });
});

describe('toolbar', () => {
    test('the view buttons use the border token; the active one is navHover and bold', async () => {
        await mount();
        const week = screen.getByRole('button', {name: 'Week'});
        const day = screen.getByRole('button', {name: 'Day'});
        expect(week.style.background).toBe(sp.navHover);
        expect(week.style.fontWeight).toBe('600');
        expect(day.style.background).toBe('transparent');
        expect(day.style.fontWeight).toBe('');
        expect(day.style.border).toBe(`1px solid ${sp.border}`);
        expect(day.style.borderRadius).toBe(sp.radius4);
        expect(day.style.padding).toBe(`${sp.space4} ${sp.space12}`);
    });

    test('the range label is fontSize20 and weight 600', async () => {
        await mount();
        const h = screen.getByRole('heading', {level: 2});
        expect(h.style.fontSize).toBe(sp.fontSize20);
        expect(h.style.fontWeight).toBe('600');
    });

    test('switching Week -> Month -> Day -> Week raises no style-collision warning', async () => {
        await mount();
        const choose = async (v: string) => {
            fireEvent.click(screen.getByRole('button', {name: v}));
            await flush();
            expect(screen.getByRole('button', {name: v}).style.background).toBe(sp.navHover);
        };
        await choose('Month');
        await choose('Day');
        await choose('Week');
        expect(collisions(consoleError)).toEqual([]);
    });
});

describe('chips through calendar_main', () => {
    test('week blocks keep the calendar colour (unknown calendar -> sp.labelDefault) with chipText', async () => {
        await mount();
        const standup = screen.getByRole('button', {name: /^Standup, /});
        expect(standup.style.background).toBe('rgb(51, 102, 153)');
        expect(standup.style.color).toBe(sp.chipText);
        const secret = screen.getByRole('button', {name: /^Secret, /});
        expect(secret.style.background).toBe('var(--sp-label-grey)');
        expect(secret.style.color).toBe(sp.chipText);
    });

    test('month chips keep the calendar colour with chipText', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Month'}));
        await flush();
        const standup = screen.getByRole('button', {name: /^Standup, /});
        expect(standup.style.background).toBe('rgb(51, 102, 153)');
        expect(standup.style.color).toBe(sp.chipText);
    });

    test('opening and closing the dialog raises no style-collision warning', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^Standup, /}));
        await flush();
        expect(screen.getByRole('dialog').style.boxShadow).toBe(sp.shadowModal);
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
        await flush();
        expect(collisions(consoleError)).toEqual([]);
    });
});

// ---- static scan of the five calendar files ----

const FILES = ['calendar_main', 'event_dialog', 'month_grid', 'time_grid', 'planner_main'];
const source = (f: string) => fs.readFileSync(path.join(__dirname, `${f}.tsx`), 'utf8');
const DEFAULT_LINE = 'const DEFAULT_COLOR = sp.labelDefault;';
const styleLine = (f: string, key: string) => source(f).split('\n').find((l) => l.startsWith(`    ${key}: {`)) ?? '';

describe.each(FILES)('static scan: %s', (f) => {
    const SOURCE = source(f);
    const lines = SOURCE.split('\n');

    test('imports sp from style_tokens', () => {
        expect(SOURCE).toMatch(/import \{sp\} from '\.\.\/style_tokens';/);
    });

    test('no var(--, hex or rgba( literal is left, except the DEFAULT_COLOR line', () => {
        const offenders = lines.
            map((l, i) => ({l, n: i + 1})).
            filter(({l}) => l.trim() !== DEFAULT_LINE).
            filter(({l}) => (/var\(--|rgba\(|#[0-9a-fA-F]{3,8}\b/).test(l)).
            map(({l, n}) => `${f}.tsx:${n}: ${l.trim()}`);
        expect(offenders).toEqual([]);
    });

    test('every sp.<key> used in the styles block exists in sp', () => {
        const block = (/const styles = \{([\s\S]*?)\} satisfies/).exec(SOURCE)?.[1] ?? '';
        const used = [...block.matchAll(/\bsp\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((k) => !(k in sp))).toEqual([]);
    });

    test('no local binding named sp shadows the token import', () => {
        const shadows = lines.
            map((l, i) => ({l, n: i + 1})).
            filter(({l}) => (/\b(const|let|var)\s+sp\b|[(,]\s*sp\s*[),:=]/).test(l)).
            map(({l, n}) => `${f}.tsx:${n}: ${l.trim()}`);
        expect(shadows).toEqual([]);
    });

    test('no space, radius, font-size or control-height literal that has an sp key (incl. inline JSX overrides)', () => {
        const offenders: string[] = [];
        const patterns = [
            /\b(gap|padding\w*|margin\w*)\s*:\s*(2|4|6|8|12|16|24)\b(?!\s*[*+/-])/g,
            /\b(gap|padding\w*|margin\w*)\s*:\s*['`][^'`]*\b(2|4|6|8|12|16|24)px/g,
            /\bborderRadius\s*:\s*(2|4|6|8)\b/g,
            /\bfontSize\s*:\s*(11|12|14|18|20)\b/g,
            /\b(height|minHeight)\s*:\s*(24|32|40)\b(?!\s*[*+/-])/g,
        ];
        lines.forEach((l, i) => {
            for (const re of patterns) {
                for (const m of l.matchAll(re)) {
                    offenders.push(`${f}.tsx:${i + 1}: ${m[0]}`);
                }
            }
        });
        expect(offenders).toEqual([]);
    });
});

describe('static scan: shared', () => {
    test('DEFAULT_COLOR is sp.labelDefault in calendar_main and planner_main, and nowhere else', () => {
        for (const f of FILES) {
            const has = source(f).split('\n').some((l) => l.trim() === DEFAULT_LINE);
            expect([f, has]).toEqual([f, f === 'calendar_main' || f === 'planner_main']);
        }
    });

    test('no #fff chip text is left; chips use sp.chipText', () => {
        expect(styleLine('month_grid', 'chip')).toContain('color: sp.chipText');
        expect(styleLine('time_grid', 'chip')).toContain('color: sp.chipText');
        expect(styleLine('time_grid', 'block')).toContain('color: sp.chipText');
        for (const f of FILES) {
            expect(source(f)).not.toMatch(/'#fff'/i);
        }
    });

    test('the drag ghost is selected with a 2px dashed primary border', () => {
        const ghost = styleLine('time_grid', 'ghost');
        expect(ghost).toContain('background: sp.selected');
        expect(ghost).toMatch(/border: `2px dashed \$\{sp\.primary\}`/);
    });

    test('the event_dialog scrim is sp.overlay and the dialog shadow sp.shadowModal', () => {
        const s = source('event_dialog');
        expect(s).toContain('const styles = {');
        expect(styleLine('event_dialog', 'overlay')).toContain('background: sp.overlay');
        expect(styleLine('event_dialog', 'dialog')).toContain('boxShadow: sp.shadowModal');
    });

    test('no style object mixes a shorthand with its longhand (border/borderColor, background/backgroundColor, margin/marginX, padding/paddingX)', () => {
        const pairs: Array<[string, RegExp]> = [
            ['border', /\bborder(Top|Right|Bottom|Left)?Color\s*:/],
            ['background', /\bbackgroundColor\s*:/],
            ['margin', /\bmargin(Top|Right|Bottom|Left)\s*:/],
            ['padding', /\bpadding(Top|Right|Bottom|Left)\s*:/],
        ];
        const offenders: string[] = [];
        for (const f of FILES) {
            const block = (/const styles = \{([\s\S]*?)\} satisfies/).exec(source(f))?.[1] ?? '';
            for (const entry of block.split('\n')) {
                for (const [short, long] of pairs) {
                    if (new RegExp(`[{,]\\s*${short}\\s*:`).test(entry) && long.test(entry)) {
                        offenders.push(`${f}: ${entry.trim().slice(0, 60)}`);
                    }
                }
            }
        }
        expect(offenders).toEqual([]);
    });
});
