// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import CalendarMain from './calendar_main';
import DocAside from './doc_aside';
import DocsNav from './docs_nav';
import InboxMain from './inbox_main';
import IssueBoard from './issue_board';
import IssueList, {PRIORITIES} from './issue_list';
import IssueSearch from './issue_search';
import IssueTable from './issue_table';
import MonthGrid from './month_grid';
import PlannerMain from './planner_main';
import TimeGrid from './time_grid';
import TrackerMain, {setHostStore} from './tracker_main';

import {daySegments, layoutColumns, weekDays} from '../calendar_layout';
import {resetCalendar} from '../calendar_store';
import * as client from '../client';
import {loadDocs, resetDocs} from '../docs_store';
import {resetInbox} from '../inbox_store';
import {resetState} from '../store';
import {sp} from '../style_tokens';
import type {AssignedIssue, Calendar, CalendarEvent, DocMeta, InboxItem, Issue, Occurrence, Project, Status, Teamspace} from '../types';

// Edge tests for 3b.7.25 (accent and ID text), 3b.7.38 (calendar 24h), 3b.7.27 (page titles)
// and 3b.7.31 (docs tree icons). Run under TZ=UTC.

// Undefined locale resolves to en-US, a locale whose default is 12h, so a 24h result can only come from hourCycle.
const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listInbox: jest.fn(),
    markInboxRead: jest.fn(),
    markAllInboxRead: jest.fn(),
    listCalendars: jest.fn(),
    createCalendar: jest.fn(),
    listEvents: jest.fn(),
    createEvent: jest.fn(),
    patchEvent: jest.fn(),
    deleteEvent: jest.fn(),
    listAssignedIssues: jest.fn(),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    createIssue: jest.fn(),
    deleteIssue: jest.fn(),
    searchIssues: jest.fn(),
    patchIssue: jest.fn(),
    listTeamDocs: jest.fn(),
    searchDocs: jest.fn(),
    getDoc: jest.fn(),
    createDoc: jest.fn(),
    listDocComments: jest.fn(),
    listDocVersions: jest.fn(),
    getDocBacklinks: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const SRC = path.resolve(__dirname, '..');
const CHANNELS = path.resolve(__dirname, '../../../channels/src');
const read = (p: string) => fs.readFileSync(p, 'utf8');
const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length;

function sourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            if (e.name !== '__build__' && e.name !== 'node_modules') {
                out.push(...sourceFiles(p));
            }
        } else if ((/\.tsx?$/).test(e.name) && !(/\.test\.tsx?$/).test(e.name)) {
            out.push(p);
        }
    }
    return out;
}
const TSX = sourceFiles(SRC).filter((f) => f.endsWith('.tsx'));
const ALL_SRC = sourceFiles(SRC);
const rel = (f: string) => path.relative(SRC, f).replace(/\\/g, '/');

const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);

const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
});

const hostState = {
    entities: {
        teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}},
        users: {currentUserId: 'me', profiles: {u1: {username: 'ann', nickname: 'Annie'}, me: {username: 'meh', timezone: {useAutomaticTimezone: false, manualTimezone: 'UTC'}}}},
    },
};

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Alpha', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const statuses: Status[] = [{id: 's1', project_id: 'p', name: 'Backlog', category: 'backlog', color: 'gray', sort_order: 0}];
const mkIssue = (id: string, number: number, priority = 0): Issue => ({id, project_id: 'p', number, title: `Issue ${id}`, description: '', status_id: 's1', priority, assignee_id: '', parent_id: '', sort_order: number, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});

const cal = (id: string, name: string, owner = ''): Calendar => ({id, team_id: 't', owner_id: owner, name, color: '#336699', created_by: 'u', create_at: 1, update_at: 1});
const ev = (id: string, startAt: number, endAt: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c1', team_id: 't', title: id, description: '', location: '', start_at: startAt, end_at: endAt, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    resetCalendar();
    resetInbox();
    resetDocs();
    localStorage.clear();
    setHostStore({getState: () => hostState, subscribe: () => () => undefined});
    mocked.listInbox.mockResolvedValue({items: [], unread_count: 0});
    mocked.listCalendars.mockResolvedValue([cal('c1', 'Team'), cal('c2', 'Mine', 'me')]);
    mocked.listEvents.mockResolvedValue({events: [], occurrences: [], truncated: false});
    mocked.listAssignedIssues.mockResolvedValue([]);
    mocked.getProject.mockResolvedValue({project, statuses});
    mocked.listIssues.mockResolvedValue([mkIssue('a', 1, 4), mkIssue('b', 2, 0)]);
    mocked.listProjects.mockResolvedValue([project]);
    mocked.listDocComments.mockResolvedValue([]);
    mocked.listDocVersions.mockResolvedValue([]);
    mocked.getDocBacklinks.mockResolvedValue([]);
    consoleError = jest.spyOn(console, 'error');
});
afterEach(() => {
    consoleError.mockRestore();
    setHostStore(null);
});

// ---------------------------------------------------------------------------------------------------------------
// 3b.7.25: accent and ID text
// ---------------------------------------------------------------------------------------------------------------

describe('3b.7.25 static scan: primary is never a text colour (ADR-067)', () => {
    test('the scan sees the workbench tsx files (guard against an empty glob)', () => {
        expect(TSX.length).toBeGreaterThan(10);
        expect(TSX.map(rel)).toEqual(expect.arrayContaining(['components/time_grid.tsx', 'components/issue_list.tsx', 'index.tsx']));
    });

    test('no style sets color: sp.primary, a template interpolating sp.primary, or the raw var', () => {
        const offenders: string[] = [];
        for (const f of TSX) {
            const s = read(f);
            const patterns = [
                /\bcolor\s*:\s*sp\.primary\b(?!Text)/g,
                /\bcolor\s*:\s*`[^`]*\$\{sp\.primary\}[^`]*`/g,
                /\bcolor\s*:\s*['"`]var\(--sp-primary\)/g,
                /\bcolor\s*:\s*['"`]var\(--button-bg\)/g,
            ];
            for (const re of patterns) {
                for (const m of s.matchAll(re)) {
                    offenders.push(`${rel(f)}:${lineOf(s, m.index ?? 0)} ${m[0]}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    test('no alias of sp.primary is used as a text colour (const x = sp.primary; color: x)', () => {
        const offenders: string[] = [];
        for (const f of TSX) {
            const s = read(f);
            for (const a of s.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*sp\.primary\b(?!Text)/g)) {
                for (const m of s.matchAll(new RegExp(`\\bcolor\\s*:\\s*${a[1]}\\b`, 'g'))) {
                    offenders.push(`${rel(f)}:${lineOf(s, m.index ?? 0)} ${m[0]}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    test('data tables that feed a computed color (color: x.color) never hold sp.primary', () => {
        // PRIORITIES feeds style={{color: prio.color}} in list and board.
        expect(PRIORITIES.map((p) => p.color)).not.toContain(sp.primary);
        const offenders: string[] = [];
        for (const f of TSX) {
            const s = read(f);
            for (const m of s.matchAll(/\{[^{}]*\blabel\s*:[^{}]*\bcolor\s*:\s*sp\.primary\b(?!Text)[^{}]*\}/g)) {
                offenders.push(`${rel(f)}:${lineOf(s, m.index ?? 0)}`);
            }
        }
        expect(offenders).toEqual([]);
    });

    test('every style object with a primary fill pairs it with primaryText, or is a textless shape', () => {
        // Textless shapes: a dot and a bar, both without children. Listed by file and key so a new one is a conscious choice.
        const TEXTLESS = ['components/inbox_main.tsx dot', 'components/survey_results.tsx fill'];
        const offenders: string[] = [];
        for (const f of TSX) {
            const s = read(f);
            for (const m of s.matchAll(/(\w+)\s*:\s*\{([^{}]*\bbackground(?:Color)?\s*:\s*sp\.primary\b(?!Text)[^{}]*)\}/g)) {
                const body = m[2];
                const textColor = (/(?:^|[,\s])color\s*:\s*([^,}]+)/).exec(body)?.[1]?.trim();
                if (textColor === 'sp.primaryText') {
                    continue;
                }
                if (!textColor && TEXTLESS.includes(`${rel(f)} ${m[1]}`)) {
                    continue;
                }
                offenders.push(`${rel(f)}:${lineOf(s, m.index ?? 0)} ${m[1]} color=${textColor ?? '(none)'}`);
            }
        }
        expect(offenders).toEqual([]);
    });

    test('the inbox dot, a textless primary fill, really is empty and sized as a dot', () => {
        const s = read(path.join(__dirname, 'inbox_main.tsx'));
        expect(s).toMatch(/dot:\s*\{width:\s*8,\s*height:\s*8,[^}]*background:\s*sp\.primary\}/);
        expect(s).toMatch(/<span\s+data-testid='unread-dot'\s+aria-label='Unread'\s+role='img'\s+style=\{styles\.dot\}\s*\/>/);
    });

    test('the survey results bar, a textless primary fill, really is empty and hidden from readers', () => {
        const s = read(path.join(__dirname, 'survey_results.tsx'));
        expect(s.match(/styles\.fill\b/g)).toHaveLength(1);
        expect(s).toMatch(/<div\s+aria-hidden='true'\s+style=\{styles\.track\}\s*>\s*<div\s+style=\{\{\.\.\.styles\.fill,[^<>]*\}\}\s*\/>\s*<\/div>/);
    });
});

const WEEK = weekDays(utc(2027, 2, 3), 'UTC'); // Mon Feb 1 .. Sun Feb 7

function gridProps(events: CalendarEvent[], days: number[], now = 0): React.ComponentProps<typeof TimeGrid> {
    const byId = Object.fromEntries(events.map((e) => [e.id, e]));
    const {segments, allDay} = daySegments(events.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at})), byId, days, 'UTC');
    return {
        days,
        tz: 'UTC',
        eventsById: byId,
        segments: layoutColumns(segments),
        allDay,
        colorOf: () => '#123456',
        editable: () => true,
        now,
        onCreateRange: jest.fn(),
        onMove: jest.fn(),
        onOpen: jest.fn(),
        onDropIssue: jest.fn(),
    };
}

describe('3b.7.25 rendered accent text', () => {
    test('the today header in time_grid is sp.link, not sp.primary', () => {
        render(<TimeGrid {...gridProps([], WEEK, utc(2027, 2, 3, 12))}/>);
        const today = screen.getByText('Wed, Feb 3');
        expect(today.style.color).toBe(sp.link);
        expect(today.style.color).not.toBe(sp.primary);
        expect(today.style.background).toBe('');
        expect(screen.getByText('Tue, Feb 2').style.color).toBe('');
    });

    test('no today header when now is outside the shown days (boundary: one ms before the week)', () => {
        render(<TimeGrid {...gridProps([], WEEK, WEEK[0] - 1)}/>);
        for (const label of ['Mon, Feb 1', 'Sun, Feb 7']) {
            expect(screen.getByText(label).style.color).toBe('');
        }
    });

    test('the Low priority entry is sp.link with its glyph', () => {
        const low = PRIORITIES.find((p) => p.label === 'Low');
        expect(low).toEqual({label: 'Low', glyph: '▼', color: sp.link});
        expect(PRIORITIES[4]).toBe(low);
    });

    test('the Low priority label renders in sp.link in the list', async () => {
        render(<IssueList project={project}/>);
        await screen.findByText('Issue a');
        const low = screen.getByLabelText('Priority: Low');
        expect(low.style.color).toBe(sp.link);
        expect(low.textContent).toBe('▼');
    });

    test('the Low priority label renders in sp.link on the board', async () => {
        render(<IssueBoard project={project}/>);
        await screen.findByRole('button', {name: /Issue a\b/});
        const low = screen.getByLabelText('Priority: Low');
        expect(low.style.color).toBe(sp.link);
    });
});

const ancestorsOpacity = (el: HTMLElement) => {
    const found: string[] = [];
    for (let n: HTMLElement | null = el; n; n = n.parentElement) {
        if (n.style.opacity && n.style.opacity !== '1') {
            found.push(`${n.tagName.toLowerCase()}:${n.style.opacity}`);
        }
    }
    return found;
};

describe('3b.7.25 issue IDs', () => {
    test('list: the key span is textSecondary, no opacity on it or any ancestor', async () => {
        render(<IssueList project={project}/>);
        await screen.findByText('Issue a');
        const key = screen.getByText('TSK-1');
        expect(key.style.color).toBe(sp.textSecondary);
        expect(key.style.color).not.toBe(sp.textTertiary);
        expect(ancestorsOpacity(key)).toEqual([]);
    });

    test('list: every row key is textSecondary (two rows, first and last)', async () => {
        render(<IssueList project={project}/>);
        await screen.findByText('Issue a');
        expect(screen.getByText('TSK-1').style.color).toBe(sp.textSecondary);
        expect(screen.getByText('TSK-2').style.color).toBe(sp.textSecondary);
    });

    test('table: the id cell is textSecondary, no opacity on it or any ancestor', async () => {
        render(<IssueTable project={project}/>);
        const cell = await screen.findByText('TSK-1');
        expect(cell.tagName).toBe('TD');
        expect(cell.style.color).toBe(sp.textSecondary);
        expect(ancestorsOpacity(cell)).toEqual([]);
    });

    test('table: a selected row keeps the id textSecondary', async () => {
        render(
            <IssueTable
                project={project}
                selectedIssueId='a'
            />,
        );
        const cell = await screen.findByText('TSK-1');
        expect(cell.style.color).toBe(sp.textSecondary);
    });

    test('board: the key span is textSecondary, no opacity on it or any ancestor up to the card', async () => {
        render(<IssueBoard project={project}/>);
        await screen.findByRole('button', {name: /Issue a\b/});
        const key = screen.getByText('TSK-1');
        expect(key.tagName).toBe('SPAN');
        expect(key.style.color).toBe(sp.textSecondary);
        expect(key.style.color).not.toBe(sp.textTertiary);
        const meta = key.parentElement as HTMLElement;
        const card = meta.parentElement as HTMLElement;
        expect(card.tagName).toBe('BUTTON');
        for (const el of [key, meta, card]) {
            expect(el.style.opacity).toBe('');
        }
        expect(ancestorsOpacity(key)).toEqual([]);
    });

    test('board: every card key is textSecondary (first and last card)', async () => {
        render(<IssueBoard project={project}/>);
        await screen.findByRole('button', {name: /Issue a\b/});
        expect(screen.getByText('TSK-1').style.color).toBe(sp.textSecondary);
        expect(screen.getByText('TSK-2').style.color).toBe(sp.textSecondary);
    });

    test('board: removing the meta opacity leaves the priority glyph undimmed', async () => {
        render(<IssueBoard project={project}/>);
        await screen.findByRole('button', {name: /Issue a\b/});
        const low = screen.getByLabelText('Priority: Low');
        expect(low.style.color).toBe(sp.link);
        expect(ancestorsOpacity(low)).toEqual([]);
    });

    test('aside: the issue key is textSecondary, no opacity on it or any ancestor', async () => {
        render(<TrackerMain/>);
        fireEvent.click(await screen.findByRole('button', {name: /Issue a\b/}));
        const aside = await screen.findByRole('complementary', {name: 'Issue details'});
        const key = within(aside).getByText('TSK-1');
        expect(key.style.color).toBe(sp.textSecondary);
        expect(key.style.fontWeight).toBe('700');
        expect(ancestorsOpacity(key)).toEqual([]);
    });

    test('search: each option key is textSecondary, no opacity on it or any ancestor', async () => {
        jest.useFakeTimers();
        try {
            mocked.searchIssues.mockResolvedValue([mkIssue('a', 1), mkIssue('b', 2)]);
            render(
                <IssueSearch
                    teamId='t'
                    projects={[project]}
                    onOpen={jest.fn()}
                />,
            );
            fireEvent.change(screen.getByRole('combobox', {name: 'Search issues'}), {target: {value: 'issue'}});
            await act(async () => {
                jest.advanceTimersByTime(250);
            });
            await act(async () => {
                await Promise.resolve();
            });
            const keys = ['TSK-1', 'TSK-2'].map((k) => screen.getByText(k));
            for (const k of keys) {
                expect(k.style.color).toBe(sp.textSecondary);
                expect(ancestorsOpacity(k)).toEqual([]);
            }
        } finally {
            jest.useRealTimers();
        }
    });

    test('search: the key is textSecondary in the static style too (no opacity key)', () => {
        const s = read(path.join(__dirname, 'issue_search.tsx'));
        const body = (/\n\s*key:\s*\{(.*)\},\s*\n/).exec(s)?.[1] ?? '';
        expect(body).toMatch(/color:\s*sp\.textSecondary\b/);
        expect(body).not.toMatch(/opacity/);
    });

    test('aside and board: the key style has color textSecondary and no opacity', () => {
        for (const f of ['issue_aside.tsx', 'issue_board.tsx']) {
            const s = read(path.join(__dirname, f));
            const body = (/\n\s*key:\s*\{(.*)\},\s*\n/).exec(s)?.[1] ?? '';
            expect(body).toMatch(/color:\s*sp\.textSecondary\b/);
            expect(body).not.toMatch(/opacity/);
        }
    });
});

// WCAG relative luminance and contrast.
const hexRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const channel = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const lum = ([r, g, b]: number[]) => (0.2126 * channel(r)) + (0.7152 * channel(g)) + (0.0722 * channel(b));
const contrast = (a: number[], b: number[]) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};
const over = (fg: number[], alpha: number, bg: number[]) => fg.map((c, i) => (c * alpha) + (bg[i] * (1 - alpha)));

const SCSS = read(path.join(CHANNELS, 'sass/base/_sp_tokens.scss'));
const PREFS = read(path.join(CHANNELS, 'packages/mattermost-redux/src/constants/preferences.ts'));

function theme(key: string) {
    const block = new RegExp(`${key}: \\{([\\s\\S]*?)\\n\\s*\\},`).exec(PREFS)?.[1] ?? '';
    const get = (k: string) => {
        const v = new RegExp(`\\b${k}: '(#[0-9a-fA-F]{6})'`).exec(block)?.[1];
        if (!v) {
            throw new Error(`${key}.${k} not found`);
        }
        return hexRgb(v);
    };
    return {bg: get('centerChannelBg'), text: get('centerChannelColor'), link: get('linkColor')};
}

const count = (s: string, re: RegExp) => [...s.matchAll(re)].length;
const SECONDARY_ALPHA = Number((/--sp-text-secondary:\s*rgba\(var\(--sp-text-base-rgb\),\s*([0-9.]+)\);/).exec(SCSS)?.[1]);
const TERTIARY_ALPHA = Number((/--sp-text-tertiary:\s*rgba\(var\(--sp-text-base-rgb\),\s*([0-9.]+)\);/).exec(SCSS)?.[1]);

describe('3b.7.25 contrast of link and textSecondary on the workbench panel', () => {
    test('the token chain: sp.link -> --sp-link -> --link-color; panelBg -> --center-channel-bg; secondary over the text colour', () => {
        expect(sp.link).toBe('var(--sp-link)');
        expect(sp.textSecondary).toBe('var(--sp-text-secondary)');
        expect(sp.panelBg).toBe('var(--sp-panel-bg)');
        expect(SCSS).toMatch(/--sp-link:\s*var\(--link-color\);/);
        expect(SCSS).toMatch(/--sp-panel-bg:\s*var\(--center-channel-bg\);/);
        expect(SCSS).toMatch(/--sp-text-base-rgb:\s*var\(--center-channel-color-rgb\);/);
        expect(SECONDARY_ALPHA).toBeGreaterThan(0);
        expect(SECONDARY_ALPHA).toBeLessThanOrEqual(1);
    });

    test('no theme block overrides --sp-link, --sp-panel-bg or --sp-text-secondary (one definition each)', () => {
        expect(count(SCSS, /--sp-link:/g)).toBe(1);
        expect(count(SCSS, /--sp-panel-bg:/g)).toBe(1);
        expect(count(SCSS, /--sp-text-secondary:/g)).toBe(1);
    });

    test.each([
        ['sticky_pigeon_light'],
        ['sticky_pigeon_dark'],
    ])('%s: link on the panel background is at least 4.5:1', (key) => {
        const t = theme(key);
        expect(contrast(t.link, t.bg)).toBeGreaterThanOrEqual(4.5);
    });

    test.each([
        ['sticky_pigeon_light'],
        ['sticky_pigeon_dark'],
    ])('%s: textSecondary (text at its alpha over the panel) is at least 4.5:1', (key) => {
        const t = theme(key);
        expect(contrast(over(t.text, SECONDARY_ALPHA, t.bg), t.bg)).toBeGreaterThanOrEqual(4.5);
    });

    test('control: textTertiary, the token the IDs used before, fails 4.5:1 in the light theme', () => {
        const t = theme('sticky_pigeon_light');
        expect(contrast(over(t.text, TERTIARY_ALPHA, t.bg), t.bg)).toBeLessThan(4.5);
    });

    test('the contrast helper itself: black on white is 21:1 and a colour on itself is 1:1', () => {
        expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
        expect(contrast([32, 93, 194], [32, 93, 194])).toBeCloseTo(1, 5);
    });
});

// ---------------------------------------------------------------------------------------------------------------
// 3b.7.38: calendar 24h
// ---------------------------------------------------------------------------------------------------------------

describe('3b.7.38 environment', () => {
    test('runs under TZ=UTC', () => {
        expect(new Date(0).getTimezoneOffset()).toBe(0);
    });

    test('control: en-US without hourCycle is 12h, so the 24h results below come from hourCycle', () => {
        const plain = new RealDateTimeFormat('en-US', {timeZone: 'UTC', hour: 'numeric', minute: '2-digit'});
        expect(plain.format(utc(2027, 2, 3, 0, 0))).toMatch(/12:00\s?AM/);
        expect(new Intl.DateTimeFormat(undefined, {timeZone: 'UTC'}).resolvedOptions().locale).toBe('en-US');
    });
});

describe('3b.7.38 time_grid', () => {
    const events = [
        ev('mid', utc(2027, 2, 1, 0, 0), utc(2027, 2, 1, 0, 30)),
        ev('noon', utc(2027, 2, 2, 12, 30), utc(2027, 2, 2, 13, 0)),
        ev('span', utc(2027, 2, 3, 23, 0), utc(2027, 2, 4, 1, 0)),
        ev('eod', utc(2027, 2, 5, 23, 0), utc(2027, 2, 5, 23, 59)),
    ];

    test('midnight start renders 00:00, not 24:00 or 12:00 AM', () => {
        render(<TimeGrid {...gridProps(events, WEEK)}/>);
        expect(screen.getByRole('button', {name: 'mid, 00:00 to 00:30'})).toBeTruthy();
    });

    test('12:30 stays 12:30 (not 00:30 or 12:30 PM)', () => {
        render(<TimeGrid {...gridProps(events, WEEK)}/>);
        expect(screen.getByRole('button', {name: 'noon, 12:30 to 13:00'})).toBeTruthy();
    });

    test('23:59 renders as 23:59', () => {
        render(<TimeGrid {...gridProps(events, WEEK)}/>);
        expect(screen.getByRole('button', {name: 'eod, 23:00 to 23:59'})).toBeTruthy();
    });

    test('an event spanning midnight shows 23:00 to 01:00 on each day it covers', () => {
        render(<TimeGrid {...gridProps(events, WEEK)}/>);
        const blocks = screen.getAllByRole('button', {name: 'span, 23:00 to 01:00'});
        expect(blocks.length).toBeGreaterThanOrEqual(1);
    });

    test('no event label carries AM/PM or a 24:xx hour', () => {
        render(<TimeGrid {...gridProps(events, WEEK)}/>);
        const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? '').filter((n) => n.includes(' to '));
        expect(names.length).toBeGreaterThanOrEqual(4);
        for (const n of names) {
            expect(n).not.toMatch(/AM|PM|\b24:/);
            expect(n).toMatch(/\b\d{2}:\d{2} to \d{2}:\d{2}$/);
        }
    });

    test('the axis and the event labels share the HH:mm shape (axis 00:00 and 23:00 exist)', () => {
        render(<TimeGrid {...gridProps([], WEEK)}/>);
        expect(screen.getAllByText('00:00').length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText('23:00').length).toBeGreaterThanOrEqual(1);
        expect(screen.queryByText('24:00')).toBeNull();
    });
});

describe('3b.7.38 month_grid', () => {
    const occOf = (events: CalendarEvent[]): Occurrence[] => events.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at}));
    const events = [
        ev('mid', utc(2027, 2, 3, 0, 0), utc(2027, 2, 3, 0, 30)),
        ev('noon', utc(2027, 2, 4, 12, 30), utc(2027, 2, 4, 13, 0)),
        ev('late', utc(2027, 2, 5, 23, 59), utc(2027, 2, 6, 0, 29)),
        ev('span', utc(2027, 2, 8, 23, 0), utc(2027, 2, 9, 1, 0)),
    ];
    const mount = () => render(
        <MonthGrid
            y={2027}
            m={2}
            tz='UTC'
            occurrences={occOf(events)}
            eventsById={Object.fromEntries(events.map((e) => [e.id, e]))}
            colorOf={() => '#123456'}
            onOpen={jest.fn()}
            onCreateDay={jest.fn()}
            onShowDay={jest.fn()}
            now={utc(2027, 2, 10, 12)}
        />,
    );

    test('midnight renders 00:00 in the chip text and its name', () => {
        mount();
        const chip = screen.getByRole('button', {name: 'mid, 00:00'});
        expect(within(chip).getByText('00:00')).toBeTruthy();
    });

    test('12:30 stays 12:30', () => {
        mount();
        expect(within(screen.getByRole('button', {name: 'noon, 12:30'})).getByText('12:30')).toBeTruthy();
    });

    test('23:59 renders 23:59', () => {
        mount();
        expect(within(screen.getByRole('button', {name: 'late, 23:59'})).getByText('23:59')).toBeTruthy();
    });

    test('an event spanning midnight starts at 23:00 and continues the next day (no 01:00 start, no time text)', () => {
        mount();
        expect(screen.getByRole('button', {name: 'span, 23:00'})).toBeTruthy();
        const cont = screen.getByRole('button', {name: 'span, continues'});
        expect(cont.textContent).toBe('span');
    });

    test('no chip carries AM/PM or 24:xx', () => {
        mount();
        const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? '');
        for (const n of names) {
            expect(n).not.toMatch(/\d\s?(AM|PM)|\b24:\d\d/);
        }
    });
});

describe('3b.7.38 inbox event start', () => {
    const item = (id: string, start: number): InboxItem => ({id, user_id: 'me', kind: 'event', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'u1', snippet: '', create_at: Date.now() - 120000, read_at: 0, event_id: `ev-${id}`, event_title: 'Standup', event_start_at: start, activity_kind: 'invited'});
    const load = async (items: InboxItem[]) => {
        mocked.listInbox.mockResolvedValue({items, unread_count: items.length});
        render(<InboxMain/>);
        await screen.findByRole('list', {name: 'Inbox items'});
    };

    test.each([
        ['midnight', utc(2027, 2, 10, 0, 0), 'Wed, Feb 10, 00:00'],
        ['12:30', utc(2027, 2, 10, 12, 30), 'Wed, Feb 10, 12:30'],
        ['23:59', utc(2027, 2, 10, 23, 59), 'Wed, Feb 10, 23:59'],
    ])('%s renders 24h in an en-US default locale', async (_n, start, when) => {
        await load([item('a', start)]);
        const text = screen.getByRole('link').textContent ?? '';
        expect(text).toContain(`Standup, ${when} (invited you)`);
        expect(text).not.toMatch(/\d\s?(AM|PM)|\b24:\d\d/);
    });
});

describe('3b.7.38 static scan: every hour-bearing formatter is 24h', () => {
    test('the three named formatters carry hourCycle h23', () => {
        for (const f of ['month_grid.tsx', 'time_grid.tsx', 'inbox_main.tsx']) {
            const s = read(path.join(__dirname, f));
            const withHour = [...s.matchAll(/new Intl\.DateTimeFormat\([^;]*?\{[^}]*\bhour\s*:[^}]*\}/g)].map((m) => m[0]);
            expect(withHour.length).toBeGreaterThanOrEqual(1);
            for (const call of withHour) {
                expect(call).toMatch(/hourCycle:\s*'h23'/);
            }
        }
    });

    test('no Intl.DateTimeFormat with an hour option in workbench src lacks hourCycle h23, and none uses hour12', () => {
        const offenders: string[] = [];
        for (const f of ALL_SRC) {
            const s = read(f);
            for (const m of s.matchAll(/new Intl\.DateTimeFormat\([^;]*?\{[^}]*\}/g)) {
                if ((/\bhour\s*:/).test(m[0]) && !(/hourCycle:\s*'h23'/).test(m[0])) {
                    offenders.push(`${rel(f)}:${lineOf(s, m.index ?? 0)}`);
                }
            }
            for (const m of s.matchAll(/\bhour12\s*:/g)) {
                offenders.push(`${rel(f)}:${lineOf(s, m.index ?? 0)} hour12`);
            }
        }
        expect(offenders).toEqual([]);
    });

    test('the only toLocale*String calls are the ones listed below (a new one must be reviewed for 24h)', () => {
        const found: string[] = [];
        for (const f of ALL_SRC) {
            const s = read(f);
            for (const m of s.matchAll(/\.toLocale(?:Time)?String\(/g)) {
                found.push(`${rel(f)}:${lineOf(s, m.index ?? 0)}`);
            }
        }
        expect(found).toEqual(['components/doc_aside.tsx:58']);
    });

    // FINDING (not next to the axis, so outside the AC; listed for review): doc_aside comment and version
    // timestamps use new Date(ms).toLocaleString() with no hourCycle, so they follow the locale's 12h default.
    test.todo('doc_aside.tsx:58 `when` uses toLocaleString() without hourCycle: 12h in en-US, unlike the 24h calendar');
});

// ---------------------------------------------------------------------------------------------------------------
// 3b.7.27: page titles
// ---------------------------------------------------------------------------------------------------------------

const expectTitle = (h: HTMLElement) => {
    expect(h.style.fontSize).toBe(sp.fontSize20);
    expect(h.style.fontWeight).toBe('600');
    expect(h.style.fontSize).not.toMatch(/^\d/);
    expect(h.style.fontSize).not.toBe(sp.fontSize18);
};

describe('3b.7.27 page titles render at fontSize20 and weight 600', () => {
    test('Inbox (empty inbox is the empty state)', async () => {
        render(<InboxMain/>);
        await flush();
        const h = await screen.findByRole('heading', {level: 2, name: 'Inbox'});
        expectTitle(h);
    });

    test('Inbox with items keeps the same title style', async () => {
        mocked.listInbox.mockResolvedValue({items: [{id: 'x', user_id: 'me', kind: 'mention', team_id: 't', channel_id: 'c', post_id: 'p', root_id: '', activity_id: 'a', actor_id: 'u1', snippet: 's', create_at: 1, read_at: 0}], unread_count: 1});
        render(<InboxMain/>);
        await screen.findByRole('list', {name: 'Inbox items'});
        expectTitle(screen.getByRole('heading', {level: 2, name: 'Inbox'}));
    });

    test('Calendar range label (no events: empty state)', async () => {
        render(<CalendarMain now={utc(2027, 2, 10, 12)}/>);
        await flush();
        const hs = screen.getAllByRole('heading', {level: 2});
        expect(hs).toHaveLength(1);
        expectTitle(hs[0]);
    });

    test('Calendar range label with events', async () => {
        const e = ev('e1', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10));
        mocked.listEvents.mockResolvedValue({events: [e], occurrences: [{event_id: 'e1', start_at: e.start_at, end_at: e.end_at}], truncated: false});
        render(<CalendarMain now={utc(2027, 2, 10, 12)}/>);
        await flush();
        expectTitle(screen.getByRole('heading', {level: 2}));
    });

    test('Planner range label with no assigned issues (empty state)', async () => {
        render(<PlannerMain now={utc(2027, 2, 10, 10, 7)}/>);
        await flush();
        await screen.findByText('No open issues assigned to you');
        const hs = screen.getAllByRole('heading', {level: 2});
        expect(hs).toHaveLength(1);
        expectTitle(hs[0]);
    });

    test('Planner range label with assigned issues', async () => {
        mocked.listAssignedIssues.mockResolvedValue([{id: 'i1', key: 'TSK-1', title: 'Fix login', project_id: 'p', status_id: 's1'} as AssignedIssue]);
        render(<PlannerMain now={utc(2027, 2, 10, 10, 7)}/>);
        await flush();
        await screen.findByText('Fix login');
        expectTitle(screen.getByRole('heading', {level: 2}));
    });

    test('Tracker project title (first h2), badge inside it', async () => {
        render(<TrackerMain/>);
        const h = await screen.findByRole('heading', {level: 2, name: /Alpha/});
        expectTitle(h);
        expect(within(h).getByText('TSK')).toBeTruthy();
    });

    test('Tracker empty state title (second h2) when the team has no project', async () => {
        mocked.listProjects.mockResolvedValue([]);
        render(<TrackerMain/>);
        const h = await screen.findByRole('heading', {level: 2, name: 'Create your first project'});
        expectTitle(h);
    });
});

describe('3b.7.27 static scan: no title uses a numeric font size', () => {
    test.each([
        ['inbox_main.tsx', 'title'],
        ['calendar_main.tsx', 'label'],
        ['planner_main.tsx', 'label'],
        ['tracker_main.tsx', 'title'],
    ])('%s styles.%s is {fontSize: sp.fontSize20, fontWeight: 600}', (file, key) => {
        const s = read(path.join(__dirname, file));
        const styles = s.slice(s.indexOf('const styles = {'));
        const body = new RegExp(`\\n\\s*${key}:\\s*\\{(.*)\\},\\s*\\n`).exec(styles)?.[1] ?? '';
        expect(body).toMatch(/fontSize:\s*sp\.fontSize20\b/);
        expect(body).toMatch(/fontWeight:\s*600\b/);
        expect(body).not.toMatch(/fontSize:\s*['"]?\d/);
    });

    test('every h2 in the four page files is styled with the title or label style', () => {
        const offenders: string[] = [];
        for (const [file, key] of [['inbox_main.tsx', 'title'], ['calendar_main.tsx', 'label'], ['planner_main.tsx', 'label'], ['tracker_main.tsx', 'title']]) {
            const s = read(path.join(__dirname, file));
            for (const m of s.matchAll(/<h[1-6]\b([^>]*)>/g)) {
                if (!m[1].includes(`style={styles.${key}}`)) {
                    offenders.push(`${file}:${lineOf(s, m.index ?? 0)} ${m[0]}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });
});

// ---------------------------------------------------------------------------------------------------------------
// 3b.7.31: docs tree icons
// ---------------------------------------------------------------------------------------------------------------

const MAP_KEYS = new Set([
    ...Object.keys(JSON.parse(read(path.join(CHANNELS, 'sp_icons/map_a_l.json')))),
    ...Object.keys(JSON.parse(read(path.join(CHANNELS, 'sp_icons/map_m_z.json')))),
].filter((k) => !k.startsWith('_')));

const GLYPHS = ['▾', '▸', '⧉', '🗑', '✎', '×'];

function textNodes(root: Node): string[] {
    const out: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        out.push(n.textContent ?? '');
    }
    return out;
}

function checkIcons(root: HTMLElement) {
    const icons = Array.from(root.querySelectorAll<HTMLElement>('i.icon, [class*="icon-"]'));
    const bad: string[] = [];
    for (const i of icons) {
        const classes = Array.from(i.classList);
        const names = classes.filter((c) => c.startsWith('icon-')).map((c) => c.slice(5));
        if (!classes.includes('icon') || names.length !== 1 || !MAP_KEYS.has(names[0])) {
            bad.push(`unmapped: ${i.className}`);
        }
        if (i.style.fontSize !== '16px') {
            bad.push(`${i.className} fontSize=${i.style.fontSize || '(none)'}`);
        }
        if (i.textContent !== '') {
            bad.push(`${i.className} has text "${i.textContent}"`);
        }
    }
    return {icons, bad};
}

function unnamedIconButtons(root: HTMLElement) {
    return Array.from(root.querySelectorAll('button')).
        filter((b) => (b.textContent ?? '').trim() === '').
        filter((b) => !(b.getAttribute('aria-label') ?? '').trim() && !(b.getAttribute('title') ?? '').trim()).
        map((b) => b.outerHTML.slice(0, 80));
}

const ts = (id: string, name: string): Teamspace => ({id, team_id: 't', name, description: '', created_by: 'u', create_at: 1, update_at: 1});
const doc = (id: string, over: Partial<DocMeta> = {}): DocMeta => ({id, teamspace_id: 'ts1', team_id: 't', parent_id: '', title: id, is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});

async function mountNav(docs: DocMeta[] = [doc('a', {title: 'Alpha doc'}), doc('c', {title: 'Child doc', parent_id: 'a'}), doc('b', {title: 'Bravo doc', sort_order: 1, is_template: true})]) {
    mocked.listTeamDocs.mockResolvedValue({teamspaces: [ts('ts1', 'Alpha')], docs, starred: []});
    await act(async () => {
        await loadDocs('t');
    });
    return render(
        <DocsNav
            teamId='t'
            userId='me'
            selectedId=''
            onSelect={() => {}}
        />,
    );
}

const iconIn = (el: HTMLElement) => el.querySelector('i') as HTMLElement;

describe('3b.7.31 docs_nav icons', () => {
    test('the icon map is loaded (guard) and holds every class the diff uses', () => {
        expect(MAP_KEYS.size).toBeGreaterThan(50);
        for (const k of ['chevron-down', 'chevron-right', 'content-copy', 'trash-can-outline', 'pencil-outline', 'plus', 'close']) {
            expect(MAP_KEYS.has(k)).toBe(true);
        }
    });

    test('no glyph or emoji and no bare + text node remains in the rendered tree', async () => {
        await mountNav();
        const nav = screen.getByRole('navigation', {name: 'Documents'});
        const texts = textNodes(nav);
        for (const g of GLYPHS) {
            expect(nav.textContent).not.toContain(g);
        }
        expect(texts.filter((t) => t.trim() === '+')).toEqual([]);
    });

    test('every icon is a mapped icon icon-* class, 16px, with no text', async () => {
        await mountNav();
        const {icons, bad} = checkIcons(screen.getByRole('navigation', {name: 'Documents'}));
        expect(icons.length).toBeGreaterThanOrEqual(8);
        expect(bad).toEqual([]);
    });

    test('every icon-only button has an accessible name', async () => {
        await mountNav();
        expect(unnamedIconButtons(screen.getByRole('navigation', {name: 'Documents'}))).toEqual([]);
    });

    test('teamspace toggle: open by default shows chevron-down, collapsing shows chevron-right, and back', async () => {
        await mountNav();
        const collapse = screen.getByRole('button', {name: 'Collapse Alpha'});
        expect(iconIn(collapse).className).toBe('icon icon-chevron-down');
        fireEvent.click(collapse);
        const expand = screen.getByRole('button', {name: 'Expand Alpha'});
        expect(iconIn(expand).className).toBe('icon icon-chevron-right');
        expect(expand.querySelectorAll('i')).toHaveLength(1);
        fireEvent.click(expand);
        expect(iconIn(screen.getByRole('button', {name: 'Collapse Alpha'})).className).toBe('icon icon-chevron-down');
    });

    test('doc toggle: collapsed by default shows chevron-right, expanding shows chevron-down and the child', async () => {
        await mountNav();
        const expand = screen.getByRole('button', {name: 'Expand Alpha doc'});
        expect(iconIn(expand).className).toBe('icon icon-chevron-right');
        expect(screen.queryByText('Child doc')).toBeNull();
        fireEvent.click(expand);
        expect(iconIn(screen.getByRole('button', {name: 'Collapse Alpha doc'})).className).toBe('icon icon-chevron-down');
        expect(screen.getByText('Child doc')).toBeTruthy();
    });

    test('a leaf doc has no toggle button (boundary: zero children)', async () => {
        await mountNav();
        expect(screen.queryByRole('button', {name: /(Expand|Collapse) Bravo doc/})).toBeNull();
    });

    test('each action button carries the right icon', async () => {
        await mountNav();
        const cases: Array<[string, string]> = [
            ['Add sub-page to Alpha doc', 'icon-plus'],
            ['Mark Alpha doc as template', 'icon-content-copy'],
            ['Unmark Bravo doc as template', 'icon-content-copy'],
            ['Delete Alpha doc', 'icon-trash-can-outline'],
            ['New doc in Alpha', 'icon-plus'],
            ['New from template in Alpha', 'icon-content-copy'],
            ['Delete teamspace Alpha', 'icon-trash-can-outline'],
        ];
        for (const [name, cls] of cases) {
            const b = screen.getByRole('button', {name});
            expect(b.textContent).toBe('');
            expect(iconIn(b).classList.contains(cls)).toBe(true);
        }
        const rename = screen.getAllByRole('button', {name: 'Rename Alpha'}).find((b) => b.querySelector('i.icon-pencil-outline'));
        expect(rename).toBeTruthy();
    });

    test('error path: the Dismiss button shows icon-close (no ×), is named, and clears the alert', async () => {
        mocked.createDoc.mockRejectedValue(new Error('boom'));
        await mountNav();
        fireEvent.click(screen.getByRole('button', {name: 'New doc in Alpha'}));
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).not.toContain('×');
        const dismiss = within(alert).getByRole('button', {name: 'Dismiss'});
        expect(iconIn(dismiss).className).toBe('icon icon-close');
        expect(iconIn(dismiss).style.fontSize).toBe('16px');
        expect(checkIcons(alert).bad).toEqual([]);
        fireEvent.click(dismiss);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('the template picker open state adds no glyph and no unnamed icon button', async () => {
        await mountNav();
        fireEvent.click(screen.getByRole('button', {name: 'New from template in Alpha'}));
        const nav = screen.getByRole('navigation', {name: 'Documents'});
        for (const g of GLYPHS) {
            expect(nav.textContent).not.toContain(g);
        }
        expect(checkIcons(nav).bad).toEqual([]);
        expect(unnamedIconButtons(nav)).toEqual([]);
    });

    test('empty tree (a teamspace with no docs) still renders mapped 16px icons and no glyphs', async () => {
        await mountNav([]);
        const nav = screen.getByRole('navigation', {name: 'Documents'});
        for (const g of GLYPHS) {
            expect(nav.textContent).not.toContain(g);
        }
        const {icons, bad} = checkIcons(nav);
        expect(icons.length).toBeGreaterThanOrEqual(1);
        expect(bad).toEqual([]);
    });
});

describe('3b.7.31 doc_aside icons', () => {
    const mountAside = async () => {
        mocked.listDocComments.mockResolvedValue([{id: 'k1', doc_id: 'd1', user_id: 'me', message: 'hello', create_at: 1000, update_at: 1000}]);
        const view = render(
            <DocAside
                docId='d1'
                teamName='loft'
                currentUserId='me'
                tab='comments'
                onTab={() => {}}
                onClose={() => {}}
                onRestore={() => {}}
            />,
        );
        await flush();
        return view;
    };

    test('the Close button shows a 16px icon-close, no ×, and is named', async () => {
        await mountAside();
        const close = screen.getByRole('button', {name: 'Close'});
        expect(close.textContent).toBe('');
        expect(iconIn(close).className).toBe('icon icon-close');
        expect(iconIn(close).style.fontSize).toBe('16px');
    });

    test('the rendered aside has no glyphs, only mapped 16px icons, and no unnamed icon-only button', async () => {
        const {container} = await mountAside();
        for (const g of GLYPHS) {
            expect(container.textContent).not.toContain(g);
        }
        expect(checkIcons(container).bad).toEqual([]);
        expect(unnamedIconButtons(container)).toEqual([]);
    });
});

describe('3b.7.31 static scan of docs_nav.tsx and doc_aside.tsx', () => {
    test.each([['docs_nav.tsx'], ['doc_aside.tsx']])('%s has no glyph literal and no {\'+\'} child', (file) => {
        const s = read(path.join(__dirname, file));
        for (const g of GLYPHS) {
            expect(s).not.toContain(g);
        }
        expect(s).not.toMatch(/\{\s*'\+'\s*\}/);
    });

    test.each([['docs_nav.tsx'], ['doc_aside.tsx']])('%s: every icon-* class is mapped and every <i> is 16px', (file) => {
        const s = read(path.join(__dirname, file));
        const classes = [...s.matchAll(/className='icon (icon-[a-z0-9-]+)'/g)].map((m) => m[1].slice(5));
        expect(classes.length).toBeGreaterThanOrEqual(1);
        expect(classes.filter((c) => !MAP_KEYS.has(c))).toEqual([]);
        const iTags = [...s.matchAll(/<i\b[^>]*\/>/g)].map((m) => m[0]);
        expect(iTags.length).toBe(classes.length);
        for (const tag of iTags) {
            expect(tag).toMatch(/fontSize:\s*16\b/);
        }
    });
});
