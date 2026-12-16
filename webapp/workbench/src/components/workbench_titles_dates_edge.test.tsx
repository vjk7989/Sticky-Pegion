// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.8.14 (docs title and breadcrumbs) and 3b.8.15 (other-month dates).
// Edge cases: per-theme contrast, title consistency across pages, a month-grid
// matrix (4/5/6-week months, leading/trailing days, today placement, +14/-11 zones),
// chips on other-month days, re-render without stale styles, and no shorthand mixing.

import fs from 'fs';
import path from 'path';

import {act, render, screen, within} from '@testing-library/react';
import React from 'react';

import DocEditor from './doc_editor';
import MonthGrid from './month_grid';

import * as client from '../client';
import {resetDocs} from '../docs_store';
import {resetState} from '../store';
import {sp} from '../style_tokens';
import type {CalendarEvent, Doc} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getDoc: jest.fn(),
    patchDoc: jest.fn(),
    listTeamDocs: jest.fn(),
    searchIssues: jest.fn(),
    listProjects: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

const COMPONENTS = __dirname;
const read = (p: string) => fs.readFileSync(p, 'utf8');
const SCSS = read(path.resolve(COMPONENTS, '../../../channels/src/sass/base/_sp_tokens.scss'));
const PREFS = read(path.resolve(COMPONENTS, '../../../channels/src/packages/mattermost-redux/src/constants/preferences.ts'));
const DOC_SRC = read(path.join(COMPONENTS, 'doc_editor.tsx'));
const GRID_SRC = read(path.join(COMPONENTS, 'month_grid.tsx'));

// ---------------------------------------------------------------------------------------------------------------
// Theme resolution and WCAG contrast (same approach as src/danger_text_edge.test.tsx).
// ---------------------------------------------------------------------------------------------------------------

type Decls = Map<string, string>;

function parseScss(text: string): {shared: Decls; themes: Record<string, Decls>} {
    const shared: Decls = new Map();
    const themes: Record<string, Decls> = {};
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = m[1].replace(/\/\/[^\n]*/g, '').trim();
        const decls: Decls = new Map();
        for (const d of m[2].matchAll(/(--sp-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
            decls.set(d[1], d[2].trim());
        }
        const theme = (/data-sp-theme="([a-z-]+)"/).exec(selector);
        if (theme) {
            themes[theme[1]] = decls;
        }
        if (selector === ':root') {
            for (const [k, v] of decls) {
                shared.set(k, v);
            }
        }
    }
    return {shared, themes};
}

const parsed = parseScss(SCSS);

function resolve(token: string, theme: string, legacy: Record<string, string>, depth = 0): string | undefined {
    const raw = parsed.themes[theme]?.get(token) ?? parsed.shared.get(token) ?? legacy[token];
    if (raw === undefined || depth > 8) {
        return raw;
    }
    const ref = (/^var\((--[a-z0-9-]+)\)$/).exec(raw);
    return ref ? resolve(ref[1], theme, legacy, depth + 1) : raw;
}

const hexRgb = (hex: string) => {
    const h = hex.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};

function prefTheme(key: string): Record<string, string> {
    const block = new RegExp(`${key}: \\{([\\s\\S]*?)\\n\\s*\\},`).exec(PREFS)?.[1] ?? '';
    const get = (k: string) => {
        const v = new RegExp(`\\b${k}: '(#[0-9a-fA-F]{6})'`).exec(block)?.[1];
        if (!v) {
            throw new Error(`${key}.${k} not found`);
        }
        return v;
    };
    return {
        '--center-channel-bg': get('centerChannelBg'),
        '--center-channel-color-rgb': hexRgb(get('centerChannelColor')).join(', '),
        '--button-bg': get('buttonBg'),
        '--button-color': get('buttonColor'),
    };
}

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
const HEX = /^#[0-9A-Fa-f]{6}$/;
const BUILT_IN = [['light', 'sticky_pigeon_light'], ['dark', 'sticky_pigeon_dark']] as const;
const tokenName = (v: string) => (/^var\((--sp-[a-z0-9-]+)\)$/).exec(v)?.[1] ?? '';

function hexOf(token: string, theme: string, legacy: Record<string, string>) {
    const v = resolve(token, theme, legacy);
    if (!v || !HEX.test(v)) {
        throw new Error(`${token} in ${theme} did not resolve to a hex: ${v}`);
    }
    return hexRgb(v);
}

// textSecondary is rgba(var(--sp-text-base-rgb), a): composite it over the background.
function textSecondaryOver(bg: number[], theme: string, legacy: Record<string, string>) {
    const raw = resolve(tokenName(sp.textSecondary), theme, legacy) ?? '';
    const m = (/^rgba\(var\((--[a-z0-9-]+)\),\s*([0-9.]+)\)$/).exec(raw);
    if (!m) {
        throw new Error(`unexpected textSecondary value in ${theme}: ${raw}`);
    }
    const rgb = (resolve(m[1], theme, legacy) ?? '').split(',').map((s) => Number(s.trim()));
    expect(rgb).toHaveLength(3);
    return over(rgb, Number(m[2]), bg);
}

describe('edge 1: contrast in the built-in themes', () => {
    test.each(BUILT_IN)('%s: textSecondary on panelBg is at least 4.5:1 (crumbs and other-month dates)', (theme, key) => {
        const legacy = prefTheme(key);
        const bg = hexOf(tokenName(sp.panelBg), theme, legacy);
        const fg = textSecondaryOver(bg, theme, legacy);
        expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: today primaryText on primary is at least 4.5:1', (theme, key) => {
        const legacy = prefTheme(key);
        const bg = hexOf(tokenName(sp.primary), theme, legacy);
        const fg = hexOf(tokenName(sp.primaryText), theme, legacy);
        expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
    });

    test('the tokens under test are real --sp-* tokens', () => {
        for (const v of [sp.textSecondary, sp.panelBg, sp.primary, sp.primaryText]) {
            expect(tokenName(v)).not.toBe('');
        }
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Docs title and crumbs (3b.8.14), plus title consistency across the five pages.
// ---------------------------------------------------------------------------------------------------------------

const opacityChain = (el: HTMLElement | null) => {
    const found: string[] = [];
    for (let n = el; n; n = n.parentElement) {
        if (n.style.opacity !== '' && n.style.opacity !== '1') {
            found.push(`${n.tagName}:${n.style.opacity}`);
        }
    }
    return found;
};

const fullDoc = (): Doc => ({id: 'd1', teamspace_id: 'ts1', team_id: 't', parent_id: '', title: 'First', is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, content: {type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: 'hello'}]}]}});

const flush = async () => {
    await act(async () => {
        await Promise.resolve();
    });
};

async function openDoc(doc: Doc = fullDoc()) {
    mocked.getDoc.mockResolvedValue(doc);
    const r = render(
        <DocEditor
            docId='d1'
            teamId='t'
            teamName='loft'
            userId='me'
            onToggleAside={() => {}}
        />,
    );
    await flush();
    await flush();
    return r;
}

describe('3b.8.14 docs title and crumbs', () => {
    beforeAll(() => {
        const rect = {x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({})};
        Range.prototype.getClientRects = () => ({length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator]} as unknown as DOMRectList);
        Range.prototype.getBoundingClientRect = () => rect as DOMRect;
        document.elementFromPoint = () => null;
    });

    beforeEach(() => {
        jest.useFakeTimers();
        jest.resetAllMocks();
        resetState();
        resetDocs();
        localStorage.clear();
        mocked.listTeamDocs.mockResolvedValue({teamspaces: [], docs: [], starred: []});
        mocked.listProjects.mockResolvedValue([]);
        mocked.searchIssues.mockResolvedValue([]);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test('AC: the title is fontSize20 / 600, not the old 28 / 700', async () => {
        await openDoc();
        const title = screen.getByLabelText('Title');
        expect(title.style.fontSize).toBe(sp.fontSize20);
        expect(title.style.fontWeight).toBe('600');
        expect(title.style.fontSize).not.toBe('28px');
        expect(title.style.fontWeight).not.toBe('700');
    });

    test('AC: the crumbs use textSecondary and nothing above them dims', async () => {
        await openDoc();
        const crumbs = screen.getByRole('navigation', {name: 'Breadcrumb'});
        expect(crumbs.style.color).toBe(sp.textSecondary);
        expect(crumbs.style.opacity).toBe('');
        expect(opacityChain(crumbs)).toEqual([]);
    });

    test('an untitled doc keeps the same title and crumb styles', async () => {
        await openDoc({...fullDoc(), title: ''});
        const title = screen.getByLabelText('Title');
        expect(title.style.fontSize).toBe(sp.fontSize20);
        expect(title.style.fontWeight).toBe('600');
        const crumbs = screen.getByRole('navigation', {name: 'Breadcrumb'});
        expect(crumbs.textContent).toContain('Untitled');
        expect(crumbs.style.color).toBe(sp.textSecondary);
        expect(opacityChain(crumbs)).toEqual([]);
    });

    test('the title is still unstyled text in the inherited colour (no own colour introduced)', async () => {
        await openDoc();
        const title = screen.getByLabelText('Title');
        expect(title.style.color).toBe('inherit');
        expect(opacityChain(title)).toEqual([]);
    });
});

// Reads `key: {...}` from a component's styles object.
function styleLine(src: string, key: string) {
    const m = new RegExp(`^\\s*${key}: \\{([^\\n]*)\\},?\\s*$`, 'm').exec(src);
    if (!m) {
        throw new Error(`style ${key} not found`);
    }
    return m[1];
}
const prop = (line: string, name: string) => new RegExp(`\\b${name}: ([^,}]+)`).exec(line)?.[1].trim();

describe('edge 2: the docs title matches the other page titles', () => {
    const PAGES = [
        ['doc_editor.tsx', 'title'],
        ['inbox_main.tsx', 'title'],
        ['calendar_main.tsx', 'label'],
        ['planner_main.tsx', 'label'],
        ['tracker_main.tsx', 'title'],
    ] as const;

    test.each(PAGES)('%s %s style is sp.fontSize20 / 600', (file, key) => {
        const line = styleLine(read(path.join(COMPONENTS, file)), key);
        expect(prop(line, 'fontSize')).toBe('sp.fontSize20');
        expect(prop(line, 'fontWeight')).toBe('600');
    });

    test('all five pages share one fontSize and one fontWeight', () => {
        const pairs = PAGES.map(([file, key]) => {
            const line = styleLine(read(path.join(COMPONENTS, file)), key);
            return `${prop(line, 'fontSize')}/${prop(line, 'fontWeight')}`;
        });
        expect(new Set(pairs).size).toBe(1);
    });

    test('doc_editor no longer carries the 28 / 700 title anywhere in its styles', () => {
        expect(DOC_SRC).not.toMatch(/fontSize: 28\b/);
        expect(styleLine(DOC_SRC, 'title')).not.toMatch(/fontWeight: 700/);
    });

    test('doc_editor crumbs style: textSecondary and no opacity', () => {
        const line = styleLine(DOC_SRC, 'crumbs');
        expect(prop(line, 'color')).toBe('sp.textSecondary');
        expect(line).not.toMatch(/opacity/);
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Month grid (3b.8.15).
// ---------------------------------------------------------------------------------------------------------------

const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
const labelFmt = new RealDateTimeFormat('en-US', {timeZone: 'UTC', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'});
const label = (y: number, m: number, d: number) => labelFmt.format(utc(y, m, d));
const cellOf = (y: number, m: number, d: number) => screen.getByRole('gridcell', {name: label(y, m, d)});
const dayNum = (cell: HTMLElement) => cell.querySelector('span') as HTMLElement;

const ev = (id: string, startAt: number, endAt: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c', team_id: 't', title: id, description: '', location: '', start_at: startAt, end_at: endAt, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

type GridProps = React.ComponentProps<typeof MonthGrid>;
const COLOR = 'rgb(18, 52, 86)';

function gridProps(y: number, m: number, now: number, over: Partial<GridProps> = {}, events: CalendarEvent[] = []): GridProps {
    return {
        y,
        m,
        tz: 'UTC',
        occurrences: events.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at})),
        eventsById: Object.fromEntries(events.map((e) => [e.id, e])),
        colorOf: () => COLOR,
        now,
        onOpen: jest.fn(),
        onCreateDay: jest.fn(),
        onShowDay: jest.fn(),
        ...over,
    };
}

const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const leadOf = (y: number, m: number) => (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;

// Asserts every cell of the rendered grid: no opacity on any cell or chip; other-month
// numbers use textSecondary, in-month numbers carry no colour of their own; today wins.
function expectGrid(y: number, m: number, today: [number, number, number] | null) {
    const cells = screen.getAllByRole('gridcell');
    expect(cells).toHaveLength(42);
    const lead = leadOf(y, m);
    let todaySeen = 0;
    cells.forEach((cell, i) => {
        const d = new Date(Date.UTC(y, m - 1, (1 + i) - lead));
        const cy = d.getUTCFullYear();
        const cm = d.getUTCMonth() + 1;
        const cd = d.getUTCDate();
        const inMonth = cy === y && cm === m;
        const isToday = today !== null && today[0] === cy && today[1] === cm && today[2] === cd;
        const span = dayNum(cell);
        const where = `${cy}-${cm}-${cd}`;
        expect({where, label: cell.getAttribute('aria-label'), text: span.textContent}).toEqual({where, label: label(cy, cm, cd), text: String(cd)});
        expect({where, cell: cell.style.opacity, span: span.style.opacity}).toEqual({where, cell: '', span: ''});
        for (const chip of within(cell).queryAllByRole('button')) {
            expect({where, chip: chip.style.opacity}).toEqual({where, chip: ''});
        }
        let want = {color: '', background: '', current: null as string | null};
        if (isToday) {
            todaySeen++;
            want = {color: sp.primaryText, background: sp.primary, current: 'date'};
        } else if (!inMonth) {
            want = {color: sp.textSecondary, background: '', current: null};
        }
        expect({where, color: span.style.color, background: span.style.background, current: cell.getAttribute('aria-current')}).
            toEqual({where, ...want});
    });
    expect(todaySeen).toBe(today ? 1 : 0);
    expect(opacityChain(screen.getByRole('grid'))).toEqual([]);
}

const conflicts = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => String(c[0]).includes('conflicting property'));
let consoleError: jest.SpyInstance;

describe('3b.8.15 month grid', () => {
    beforeEach(() => {
        consoleError = jest.spyOn(console, 'error');
    });
    afterEach(() => {
        expect(conflicts(consoleError)).toEqual([]);
        jest.restoreAllMocks();
    });

    describe('edge 3: month shapes', () => {
        // Weeks start on Monday. The grid always renders 42 cells (6 rows); the month itself spans 4, 5 or 6 weeks.
        const SHAPES = [
            ['Feb 2027: 4 weeks, trailing only', 2027, 2, 0, 14],
            ['Feb 2026: 5 weeks, 6 leading (starts Sunday)', 2026, 2, 6, 8],
            ['Mar 2027: 5 weeks, trailing only', 2027, 3, 0, 11],
            ['Aug 2027: 6 weeks, 6 leading', 2027, 8, 6, 5],
        ] as const;

        test.each(SHAPES)('%s: shape is as expected and every cell is styled right', (_n, y, m, lead, trail) => {
            expect(leadOf(y, m)).toBe(lead);
            expect(42 - lead - daysIn(y, m)).toBe(trail);
            render(<MonthGrid {...gridProps(y, m, utc(2030, 6, 15, 12))}/>);
            expectGrid(y, m, null);
            const other = screen.getAllByRole('gridcell').filter((c) => dayNum(c).style.color === sp.textSecondary);
            expect(other).toHaveLength(lead + trail);
        });

        test('Feb 2027 (no leading days): the first cell is the 1st, in-month and uncoloured', () => {
            render(<MonthGrid {...gridProps(2027, 2, utc(2030, 6, 15, 12))}/>);
            const first = screen.getAllByRole('gridcell')[0];
            expect(first.getAttribute('aria-label')).toBe(label(2027, 2, 1));
            expect(dayNum(first).style.color).toBe('');
        });

        test('a leading-only month cannot occur: every month 2026-2028 has at least 5 trailing cells', () => {
            for (let y = 2026; y <= 2028; y++) {
                for (let m = 1; m <= 12; m++) {
                    expect(42 - leadOf(y, m) - daysIn(y, m)).toBeGreaterThanOrEqual(5);
                }
            }
        });
    });

    describe('edge 3: where today falls', () => {
        const TODAY = [
            ['on a leading other-month day', utc(2026, 1, 28, 12), [2026, 1, 28]],
            ['on the 1st', utc(2026, 2, 1, 12), [2026, 2, 1]],
            ['on the last day', utc(2026, 2, 28, 12), [2026, 2, 28]],
            ['on a trailing other-month day', utc(2026, 3, 3, 12), [2026, 3, 3]],
            ['on the first leading cell', utc(2026, 1, 26, 0), [2026, 1, 26]],
            ['on the last trailing cell', utc(2026, 3, 8, 23, 59), [2026, 3, 8]],
        ] as const;

        test.each(TODAY)('Feb 2026, today %s', (_n, now, today) => {
            render(<MonthGrid {...gridProps(2026, 2, now)}/>);
            expectGrid(2026, 2, [...today]);
        });

        test('today outside the grid: no marker anywhere', () => {
            render(<MonthGrid {...gridProps(2026, 2, utc(2026, 3, 9, 12))}/>);
            expectGrid(2026, 2, null);
            expect(document.querySelector('[aria-current]')).toBeNull();
        });

        test('today on an other-month cell keeps borderRadius and loses textSecondary', () => {
            render(<MonthGrid {...gridProps(2026, 2, utc(2026, 1, 28, 12))}/>);
            const span = dayNum(cellOf(2026, 1, 28));
            expect(span.style.color).not.toBe(sp.textSecondary);
            expect(span.style.borderRadius).toBe('10px');
        });
    });

    describe('edge 3: time zone edges', () => {
        // 2026-02-01 05:00 UTC is Feb 1 19:00 in Kiritimati (+14) and Jan 31 18:00 in Pago Pago (-11).
        const NOW = utc(2026, 2, 1, 5);

        // 2026-01-31 12:00 UTC is Feb 1 02:00 in Kiritimati and Jan 31 01:00 in Pago Pago.
        const EVT = ev('edge', utc(2026, 1, 31, 12), utc(2026, 1, 31, 12, 30));

        test('+14 (Pacific/Kiritimati): today is the 1st, in-month', () => {
            render(<MonthGrid {...gridProps(2026, 2, NOW, {tz: 'Pacific/Kiritimati'})}/>);
            expectGrid(2026, 2, [2026, 2, 1]);
        });

        test('-11 (Pacific/Pago_Pago): today is Jan 31, a leading other-month day, and today wins', () => {
            render(<MonthGrid {...gridProps(2026, 2, NOW, {tz: 'Pacific/Pago_Pago'})}/>);
            expectGrid(2026, 2, [2026, 1, 31]);
        });

        test('+14: an instant on Jan 31 UTC lands on the in-month Feb 1 cell at full colour', () => {
            render(<MonthGrid {...gridProps(2026, 2, NOW, {tz: 'Pacific/Kiritimati'}, [EVT])}/>);
            const chip = within(cellOf(2026, 2, 1)).getByRole('button', {name: /^edge,/});
            expect(chip.style.background).toBe(COLOR);
            expect(chip.style.color).toBe(sp.chipText);
            expect(opacityChain(chip)).toEqual([]);
            expect(within(cellOf(2026, 1, 31)).queryByRole('button', {name: /^edge,/})).toBeNull();
        });

        test('-11: the same instant lands on the other-month Jan 31 cell at full colour', () => {
            render(<MonthGrid {...gridProps(2026, 2, NOW, {tz: 'Pacific/Pago_Pago'}, [EVT])}/>);
            const chip = within(cellOf(2026, 1, 31)).getByRole('button', {name: /^edge,/});
            expect(chip.style.background).toBe(COLOR);
            expect(chip.style.color).toBe(sp.chipText);
            expect(opacityChain(chip)).toEqual([]);
            expectGrid(2026, 2, [2026, 1, 31]);
        });
    });

    describe('edge 4: chips on other-month days', () => {
        const expectChip = (chip: HTMLElement) => {
            expect(chip.style.background).toBe(COLOR);
            expect(chip.style.color).toBe(sp.chipText);
            expect(opacityChain(chip)).toEqual([]);
            for (const s of Array.from(chip.querySelectorAll('span'))) {
                expect((s as HTMLElement).style.opacity).toBe('');
                expect((s as HTMLElement).style.color).toBe('');
            }
        };

        test('leading and trailing chips keep colour and background, no opacity', () => {
            const lead = ev('lead', utc(2026, 1, 27, 9), utc(2026, 1, 27, 10));
            const trail = ev('trail', utc(2026, 3, 2, 9), utc(2026, 3, 2, 10));
            const mid = ev('mid', utc(2026, 2, 10, 9), utc(2026, 2, 10, 10));
            render(<MonthGrid {...gridProps(2026, 2, utc(2026, 2, 10, 12), {}, [lead, trail, mid])}/>);
            const chips = ['lead', 'trail', 'mid'].map((n) => screen.getByRole('button', {name: new RegExp(`^${n},`)}));
            chips.forEach(expectChip);
            expect(chips[0].getAttribute('style')).toBe(chips[2].getAttribute('style'));
            expect(chips[1].getAttribute('style')).toBe(chips[2].getAttribute('style'));
        });

        test('an all-day event spanning Jan 30 - Feb 2 renders identical chips either side of the boundary', () => {
            const span = ev('span', utc(2026, 1, 30), utc(2026, 2, 3), {all_day: true});
            render(<MonthGrid {...gridProps(2026, 2, utc(2026, 2, 10, 12), {}, [span])}/>);
            const days = [[2026, 1, 30], [2026, 1, 31], [2026, 2, 1], [2026, 2, 2]] as const;
            const chips = days.map(([y, m, d]) => within(cellOf(y, m, d)).getByRole('button', {name: 'span, all day'}));
            chips.forEach(expectChip);
            expect(new Set(chips.map((c) => c.getAttribute('style'))).size).toBe(1);
            expect(within(cellOf(2026, 2, 3)).queryByRole('button', {name: 'span, all day'})).toBeNull();
        });

        test('a timed event spanning Feb 27 - Mar 2 keeps colour on the trailing days', () => {
            const span = ev('night', utc(2026, 2, 27, 22), utc(2026, 3, 2, 10));
            render(<MonthGrid {...gridProps(2026, 2, utc(2026, 2, 10, 12), {}, [span])}/>);
            const days = [[2026, 2, 27], [2026, 2, 28], [2026, 3, 1], [2026, 3, 2]] as const;
            const chips = days.map(([y, m, d]) => within(cellOf(y, m, d)).getByRole('button', {name: /^night,/}));
            chips.forEach(expectChip);
            expect(new Set(chips.map((c) => c.getAttribute('style'))).size).toBe(1);
        });

        test('a chip on today-on-other-month keeps its own colours, not the today marker', () => {
            const e = ev('t', utc(2026, 1, 28, 9), utc(2026, 1, 28, 10));
            render(<MonthGrid {...gridProps(2026, 2, utc(2026, 1, 28, 12), {}, [e])}/>);
            const chip = within(cellOf(2026, 1, 28)).getByRole('button', {name: /^t,/});
            expectChip(chip);
            expect(chip.style.background).not.toBe(sp.primary);
        });

        test('"+N more" on an other-month day has no opacity', () => {
            const many = [1, 2, 3, 4].map((i) => ev(`m${i}`, utc(2026, 1, 27, 8 + i), utc(2026, 1, 27, 9 + i)));
            render(<MonthGrid {...gridProps(2026, 2, utc(2026, 2, 10, 12), {}, many)}/>);
            const more = within(cellOf(2026, 1, 27)).getByRole('button', {name: '+1 more'});
            expect(opacityChain(more)).toEqual([]);
        });
    });

    describe('edge 5: re-render', () => {
        test('February to March moves the other-month set and leaves nothing stale', () => {
            const now = utc(2026, 3, 1, 12);
            const view = render(<MonthGrid {...gridProps(2026, 2, now)}/>);
            expectGrid(2026, 2, [2026, 3, 1]);
            view.rerender(<MonthGrid {...gridProps(2026, 3, now)}/>);
            expectGrid(2026, 3, [2026, 3, 1]);
            for (let d = 23; d <= 28; d++) {
                expect(dayNum(cellOf(2026, 2, d)).style.color).toBe(sp.textSecondary);
            }
            for (let d = 2; d <= 8; d++) {
                expect(dayNum(cellOf(2026, 3, d)).style.color).toBe('');
            }
            expect(screen.queryByRole('gridcell', {name: label(2026, 1, 26)})).toBeNull();
        });

        test('February to March and back again matches a fresh February render', () => {
            const now = utc(2026, 2, 10, 12);
            const view = render(<MonthGrid {...gridProps(2026, 2, now)}/>);
            const fresh = screen.getAllByRole('gridcell').map((c) => dayNum(c).getAttribute('style'));
            view.rerender(<MonthGrid {...gridProps(2026, 3, now)}/>);
            view.rerender(<MonthGrid {...gridProps(2026, 2, now)}/>);
            expect(screen.getAllByRole('gridcell').map((c) => dayNum(c).getAttribute('style'))).toEqual(fresh);
            expectGrid(2026, 2, [2026, 2, 10]);
        });

        test('today leaving an other-month day restores textSecondary and drops the marker', () => {
            const view = render(<MonthGrid {...gridProps(2026, 2, utc(2026, 1, 28, 12))}/>);
            view.rerender(<MonthGrid {...gridProps(2026, 2, utc(2026, 2, 10, 12))}/>);
            const span = dayNum(cellOf(2026, 1, 28));
            expect(span.style.color).toBe(sp.textSecondary);
            expect(span.style.background).toBe('');
            expect(span.style.borderRadius).toBe('');
            expectGrid(2026, 2, [2026, 2, 10]);
        });

        test('today leaving an in-month day leaves it with no colour at all', () => {
            const view = render(<MonthGrid {...gridProps(2026, 2, utc(2026, 2, 10, 12))}/>);
            view.rerender(<MonthGrid {...gridProps(2026, 2, utc(2026, 1, 28, 12))}/>);
            const span = dayNum(cellOf(2026, 2, 10));
            expect(span.style.color).toBe('');
            expect(span.style.background).toBe('');
            expectGrid(2026, 2, [2026, 1, 28]);
        });
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Edge 6: no style object mixes a shorthand with its longhand.
// ---------------------------------------------------------------------------------------------------------------

function styleObjects(src: string) {
    const flat = src.replace(/\$\{[^{}]*\}/g, 'X');
    return [...flat.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
}
const mixes = (body: string) => ((/(^|[\s,{])border\s*:/).test(body) && (/\bborderColor\s*:/).test(body)) ||
    ((/(^|[\s,{])background\s*:/).test(body) && (/\bbackgroundColor\s*:/).test(body));

describe('edge 6: no shorthand/longhand mixing', () => {
    test.each([['doc_editor.tsx', DOC_SRC], ['month_grid.tsx', GRID_SRC]])('%s source has no mixed style object', (_f, src) => {
        expect(styleObjects(src).filter(mixes)).toEqual([]);
    });

    test.each([['doc_editor.tsx', DOC_SRC], ['month_grid.tsx', GRID_SRC]])('%s source uses neither borderColor nor backgroundColor', (_f, src) => {
        expect(src).not.toMatch(/\b(borderColor|backgroundColor)\s*:/);
    });

    test('the detector itself flags a mixed object', () => {
        expect(mixes(" border: 'none', borderColor: 'red'")).toBe(true);
        expect(mixes(" background: 'x', backgroundColor: 'y'")).toBe(true);
        expect(mixes(" border: 'none', background: 'x'")).toBe(false);
    });

    test('rendered month grid: no React conflicting-property warning across today/month changes', () => {
        const spy = jest.spyOn(console, 'error');
        const view = render(<MonthGrid {...gridProps(2026, 2, utc(2026, 1, 28, 12), {}, [ev('a', utc(2026, 1, 28, 9), utc(2026, 1, 28, 10))])}/>);
        view.rerender(<MonthGrid {...gridProps(2026, 2, utc(2026, 2, 10, 12))}/>);
        view.rerender(<MonthGrid {...gridProps(2026, 3, utc(2026, 3, 1, 12))}/>);
        view.rerender(<MonthGrid {...gridProps(2026, 2, utc(2026, 1, 28, 12))}/>);
        expect(conflicts(spy)).toEqual([]);
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('[style]'))) {
            const attr = el.getAttribute('style') ?? '';
            expect(attr).not.toMatch(/opacity/);
        }
        spy.mockRestore();
    });
});
