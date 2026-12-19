// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.8.8: workbench errorText moves to --sp-danger-text, the text-safe red.
// Edge cases: per-theme contrast, rendered surfaces, the time_grid now-line,
// no leftover hard-coded reds, and token resolution in every theme.

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import {daySegments, layoutColumns, weekDays} from './calendar_layout';
import * as client from './client';
import IssueList from './components/issue_list';
import MetaManager from './components/meta_manager';
import TimeGrid from './components/time_grid';
import TrackerMain, {setHostStore} from './components/tracker_main';
import {dispatch, resetState} from './store';
import {sp} from './style_tokens';
import type {Issue, Label, Project, Status} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    patchIssue: jest.fn(),
    deleteIssue: jest.fn(),
    createIssue: jest.fn(),
    deleteLabel: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const SRC_DIR = __dirname;
const COMPONENTS = path.join(SRC_DIR, 'components');
const read = (p: string) => fs.readFileSync(p, 'utf8');
const SCSS = read(path.resolve(SRC_DIR, '../../channels/src/sass/base/_sp_tokens.scss'));
const PREFS = read(path.resolve(SRC_DIR, '../../channels/src/packages/mattermost-redux/src/constants/preferences.ts'));

const THEMES = ['light', 'dark', 'custom-light', 'custom-dark'] as const;
const BUILT_IN = [['light', 'sticky_pigeon_light'], ['dark', 'sticky_pigeon_dark']] as const;
const DANGER = 'var(--sp-danger-text)';

// ---------------------------------------------------------------------------------------------------------------
// SCSS parsing: shared :root block plus one block per data-sp-theme.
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

// Resolve a --sp-* token in a theme, following var(--sp-*) chains and the
// legacy Mattermost theme vars (--center-channel-bg, --error-text, ...) of a built-in theme.
function resolve(token: string, theme: string, legacy: Record<string, string> = {}, depth = 0): string | undefined {
    const raw = parsed.themes[theme]?.get(token) ?? parsed.shared.get(token) ?? legacy[token];
    if (raw === undefined || depth > 8) {
        return raw;
    }
    const ref = (/^var\((--[a-z0-9-]+)\)$/).exec(raw);
    return ref ? resolve(ref[1], theme, legacy, depth + 1) : raw;
}

function prefTheme(key: string) {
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
        '--error-text': get('errorTextColor'),
        text: get('centerChannelColor'),
    };
}

// WCAG relative luminance and contrast.
const hexRgb = (hex: string) => {
    const h = hex.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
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
const alphaOf = (token: string) => Number(new RegExp(`${token}:\\s*rgba\\(var\\(--sp-text-base-rgb\\),\\s*([0-9.]+)\\);`).exec(SCSS)?.[1]);

const HEX = /^#[0-9A-Fa-f]{6}$/;

// ---------------------------------------------------------------------------------------------------------------
// AC: the constant and the token definition
// ---------------------------------------------------------------------------------------------------------------

describe('3b.8.8 the token', () => {
    test('sp.errorText is exactly var(--sp-danger-text)', () => {
        expect(sp.errorText).toBe(DANGER);
    });

    test('sp.errorText is no longer --sp-error-text, --sp-error or the legacy --error-text', () => {
        expect(sp.errorText).not.toBe('var(--sp-error-text)');
        expect(sp.errorText).not.toBe('var(--sp-error)');
        expect(sp.errorText).not.toBe('var(--error-text)');
    });

    test('the parser found all four theme blocks and the shared block', () => {
        expect(parsed.shared.size).toBeGreaterThan(0);
        for (const t of THEMES) {
            expect({t, found: (parsed.themes[t]?.size ?? 0) > 0}).toEqual({t, found: true});
        }
    });

    test('--sp-danger-text is #B34139 in light and #F47171 in dark (committed scss)', () => {
        expect(parsed.themes.light.get('--sp-danger-text')).toBe('#B34139');
        expect(parsed.themes.dark.get('--sp-danger-text')).toBe('#F47171');
    });

    test(':root also carries the light value, so a page without data-sp-theme gets #B34139', () => {
        expect(SCSS).toMatch(/:root,\s*\nhtml\[data-sp-theme="light"\]\s*\{[^}]*--sp-danger-text:\s*#B34139;/);
    });

    test('--sp-danger-text is not in the shared :root block (it is per theme)', () => {
        expect(SCSS).toMatch(/^:root \{/m);
        const sharedBlock = (/^:root \{([^}]*)\}/m).exec(SCSS)?.[1] ?? '';
        expect(sharedBlock.length).toBeGreaterThan(0);
        expect(sharedBlock).not.toMatch(/--sp-danger-text/);
    });

    test('exactly one declaration per theme block, four in total', () => {
        expect([...SCSS.matchAll(/--sp-danger-text\s*:/g)].length).toBe(4);
        for (const t of THEMES) {
            expect({t, has: parsed.themes[t].has('--sp-danger-text')}).toEqual({t, has: true});
        }
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Edge 5: token resolution in every theme
// ---------------------------------------------------------------------------------------------------------------

describe('3b.8.8 edge 5: --sp-danger-text resolves in every theme', () => {
    test.each(THEMES)('%s: declared with a non-empty value', (t) => {
        const v = parsed.themes[t].get('--sp-danger-text');
        expect(v).toBeDefined();
        expect((v ?? '').trim()).not.toBe('');
        expect(v).not.toMatch(/^var\(\s*\)$/);
    });

    test.each(['light', 'dark'] as const)('%s: resolves to a literal hex with no var() fallback needed', (t) => {
        expect(resolve('--sp-danger-text', t)).toMatch(HEX);
    });

    test.each(['custom-light', 'custom-dark'] as const)('%s: delegates to the user theme --error-text, never to itself', (t) => {
        expect(parsed.themes[t].get('--sp-danger-text')).toBe('var(--error-text)');
    });

    test('custom themes resolve: the theme applier always sets --error-text', () => {
        const utils = read(path.resolve(SRC_DIR, '../../channels/src/utils/utils.tsx'));
        expect(utils).toMatch(/'error-text':\s*theme\.errorTextColor/);
    });

    test.each(BUILT_IN)('custom themes seeded with %s colours resolve to a hex (chain is not cyclic)', (_t, key) => {
        const legacy = prefTheme(key);
        expect(resolve('--sp-danger-text', 'custom-light', legacy)).toMatch(HEX);
        expect(resolve('--sp-danger-text', 'custom-dark', legacy)).toMatch(HEX);
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Edge 1: contrast
// ---------------------------------------------------------------------------------------------------------------

describe('3b.8.8 edge 1: contrast of --sp-danger-text in the built-in themes', () => {
    test('helper sanity: black on white is 21:1, a colour on itself is 1:1', () => {
        expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
        expect(contrast(hexRgb('#B34139'), hexRgb('#B34139'))).toBeCloseTo(1, 5);
    });

    test('the panel background is --center-channel-bg and the app background is per theme', () => {
        expect(sp.panelBg).toBe('var(--sp-panel-bg)');
        expect(SCSS).toMatch(/--sp-panel-bg:\s*var\(--center-channel-bg\);/);
        for (const [t] of BUILT_IN) {
            expect(resolve('--sp-app-bg', t)).toMatch(HEX);
        }
    });

    describe.each(BUILT_IN)('%s theme (%s)', (t, key) => {
        const legacy = prefTheme(key);
        const fg = () => hexRgb(resolve('--sp-danger-text', t, legacy) as string);
        const panel = () => hexRgb(resolve('--sp-panel-bg', t, legacy) as string);

        test('on --sp-panel-bg is at least 4.5:1', () => {
            expect(contrast(fg(), panel())).toBeGreaterThanOrEqual(4.5);
        });

        test('on --sp-app-bg is at least 4.5:1', () => {
            expect(contrast(fg(), hexRgb(resolve('--sp-app-bg', t) as string))).toBeGreaterThanOrEqual(4.5);
        });

        test('on the --sp-hover tint over the panel is at least 4.5:1', () => {
            const a = alphaOf('--sp-hover');
            expect(a).toBeGreaterThan(0);
            expect(contrast(fg(), over(hexRgb(legacy.text), a, panel()))).toBeGreaterThanOrEqual(4.5);
        });

        test('on the --sp-selected tint (a selected Urgent row) is at least 4.5:1', () => {
            const a = alphaOf('--sp-selected');
            expect(a).toBeGreaterThan(0);
            expect(contrast(fg(), over(hexRgb(legacy.text), a, panel()))).toBeGreaterThanOrEqual(4.5);
        });

        test('control: the old --error-text red is weaker than the new token on the panel', () => {
            expect(contrast(fg(), panel())).toBeGreaterThan(contrast(hexRgb(legacy['--error-text']), panel()));
        });
    });

    test('control: the old #CB4B42 fails 4.5:1 on the dark panel, which is why the token moved', () => {
        expect(contrast(hexRgb('#CB4B42'), hexRgb(prefTheme('sticky_pigeon_dark')['--center-channel-bg']))).toBeLessThan(4.5);
    });

    test('the Delete buttons have no hover surface of their own: no :hover handler and a panel background', () => {
        const controls = read(path.join(COMPONENTS, 'controls.ts'));
        expect(controls).toMatch(/background:\s*sp\.panelBg/);
        for (const f of ['meta_manager.tsx', 'issue_aside.tsx', 'event_dialog.tsx', 'doc_aside.tsx']) {
            const s = read(path.join(COMPONENTS, f));
            expect({f, hover: (/onMouse(Enter|Over)|:hover/).test(s)}).toEqual({f, hover: false});
        }
    });
});

// ---------------------------------------------------------------------------------------------------------------
// AC: the 26 errorText uses
// ---------------------------------------------------------------------------------------------------------------

function listSources(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== '__build__') {
                out.push(...listSources(full));
            }
        } else if ((/\.tsx?$/).test(entry.name) && !(/\.test\.tsx?$/).test(entry.name)) {
            out.push(full);
        }
    }
    return out;
}

const SOURCES = listSources(SRC_DIR);
const rel = (f: string) => path.relative(SRC_DIR, f).split(path.sep).join('/');
const lineOf = (file: string, n: number) => read(path.join(COMPONENTS, file)).split(/\r?\n/)[n - 1] ?? '';

describe('3b.8.8 the errorText uses', () => {
    test('source list is non-empty and excludes tests (Windows separators normalised)', () => {
        expect(SOURCES.length).toBeGreaterThan(10);
        expect(SOURCES.some((f) => (/\.test\.tsx?$/).test(f))).toBe(false);
        expect(SOURCES.map(rel)).toContain('components/issue_list.tsx');
    });

    test('26 sp.errorText uses in total: 25 as text colour and 1 as the now-line border', () => {
        const all = SOURCES.flatMap((f) => [...read(f).matchAll(/\bsp\.errorText\b/g)].map(() => rel(f)));
        const asColor = SOURCES.flatMap((f) => [...read(f).matchAll(/\bcolor:\s*sp\.errorText\b/g)].map(() => rel(f)));
        const asBorder = SOURCES.flatMap((f) => [...read(f).matchAll(/border\w*:\s*`[^`]*\$\{sp\.errorText\}/g)].map(() => rel(f)));
        expect(all.length).toBe(26);
        expect(asColor.length).toBe(25);
        expect(asBorder).toEqual(['components/time_grid.tsx']);
    });

    test.each([
        'calendar_main.tsx',
        'docs_nav.tsx',
        'issue_list.tsx',
        'create_project_modal.tsx',
        'doc_aside.tsx',
        'doc_editor.tsx',
        'event_dialog.tsx',
        'inbox_main.tsx',
        'issue_aside.tsx',
        'issue_board.tsx',
        'issue_search.tsx',
        'meta_manager.tsx',
        'planner_main.tsx',
    ])('%s: its error style uses sp.errorText', (f) => {
        expect(read(path.join(COMPONENTS, f))).toMatch(/\berror:\s*\{[^\n]*color:\s*sp\.errorText\b/);
    });

    test.each([
        ['doc_aside.tsx', 311],
        ['issue_aside.tsx', 427],
        ['issue_aside.tsx', 444],
        ['meta_manager.tsx', 51],
        ['event_dialog.tsx', 44],
        ['issue_list.tsx', 27],
        ['issue_list.tsx', 28],
    ])('%s:%i uses color sp.errorText', (f, n) => {
        expect(lineOf(f, n)).toMatch(/color:\s*sp\.errorText\b/);
    });

    test('issue_list lines 27/28 are the Urgent and High glyphs', () => {
        expect(lineOf('issue_list.tsx', 27)).toMatch(/label:\s*'Urgent'/);
        expect(lineOf('issue_list.tsx', 28)).toMatch(/label:\s*'High'/);
    });

    test('Medium/Low/None priorities do not use the danger red (boundary of the table)', () => {
        expect(lineOf('issue_list.tsx', 26)).not.toMatch(/errorText/);
        expect(lineOf('issue_list.tsx', 29)).not.toMatch(/errorText/);
        expect(lineOf('issue_list.tsx', 30)).not.toMatch(/errorText/);
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Edge 4: no hard-coded reds
// ---------------------------------------------------------------------------------------------------------------

describe('3b.8.8 edge 4: no leftover reds in workbench src (tests excluded)', () => {
    test('no --sp-error-text or var(--error-text) anywhere in non-test sources except the style_tokens comment', () => {
        const hits: string[] = [];
        for (const f of SOURCES) {
            read(f).split(/\r?\n/).forEach((line, i) => {
                const code = line.replace(/\/\/.*$/, '');
                if ((/--sp-error-text|var\(--error-text\)/).test(code)) {
                    hits.push(`${rel(f)}:${i + 1}`);
                }
            });
        }
        expect(hits).toEqual([]);
    });

    test('no #CB4B42 / #D24B4E (any case) in any non-test source, comments included', () => {
        const hits = SOURCES.filter((f) => (/#(cb4b42|d24b4e)\b/i).test(read(f))).map(rel);
        expect(hits).toEqual([]);
    });

    test('the red-hex matcher is not vacuous', () => {
        const re = /#(cb4b42|d24b4e)\b/i;
        expect(re.test("color: '#CB4B42'")).toBe(true);
        expect(re.test('#d24b4e')).toBe(true);
        expect(re.test('#D24B4E;')).toBe(true);
        expect(re.test('#CB4B421')).toBe(false);
        expect(re.test('#B34139')).toBe(false);
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Edge 2: rendered surfaces
// ---------------------------------------------------------------------------------------------------------------

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const statuses: Status[] = [
    {id: 's1', project_id: 'p', name: 'Backlog', category: 'backlog', color: 'gray', sort_order: 0},
];
const mk = (id: string, number: number, priority = 0, title = `Issue ${id}`): Issue => ({id, project_id: 'p', number, title, description: '', status_id: 's1', priority, assignee_id: '', parent_id: '', sort_order: number, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const lbl = (id: string, name: string): Label => ({id, team_id: 't', name, color: '#377ae6', created_by: 'u', create_at: 1, update_at: 1});

describe('3b.8.8 edge 2: rendered surfaces use var(--sp-danger-text)', () => {
    beforeEach(() => {
        jest.resetAllMocks();
        resetState();
    });
    afterEach(() => setHostStore(null));

    test('meta_manager: the destructive Delete and Confirm delete are danger red, Cancel is not', () => {
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [lbl('l1', 'bug')]});
        dispatch({type: 'projectMetaLoaded', projectId: 'p', milestones: [], components: []});
        render(
            <MetaManager
                project={project}
                onClose={jest.fn()}
            />,
        );
        const del = screen.getByRole('button', {name: 'Delete bug'});
        expect(del.style.color).toBe(DANGER);
        fireEvent.click(del);
        expect(screen.getByRole('button', {name: 'Confirm delete bug'}).style.color).toBe(DANGER);
        expect(screen.getByRole('button', {name: 'Cancel delete bug'}).style.color).not.toBe(DANGER);
    });

    test('issue_aside: Delete and Confirm delete are danger red, Cancel is not', async () => {
        const issue = mk('i1', 2, 0, 'Fix login');
        setHostStore({getState: () => ({entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me'}}}), subscribe: () => () => {}});
        mocked.listProjects.mockResolvedValue([project]);
        mocked.getProject.mockResolvedValue({project, statuses});
        mocked.listIssues.mockResolvedValue([issue]);
        render(<TrackerMain/>);
        fireEvent.click(await screen.findByRole('button', {name: /Fix login/}));
        const aside = await screen.findByRole('complementary', {name: 'Issue details'});
        const del = within(aside).getByRole('button', {name: 'Delete'});
        expect(del.style.color).toBe(DANGER);
        fireEvent.click(del);
        expect(within(aside).getByRole('button', {name: 'Confirm delete'}).style.color).toBe(DANGER);
        expect(within(aside).getByRole('button', {name: 'Cancel'}).style.color).not.toBe(DANGER);
        expect(within(aside).queryByRole('button', {name: 'Delete'})).toBeNull();
    });

    test('issue_list: Urgent and High glyphs are danger red; Medium, Low and None are not', async () => {
        mocked.getProject.mockResolvedValue({project, statuses});
        mocked.listIssues.mockResolvedValue([mk('a', 1, 0), mk('b', 2, 1), mk('c', 3, 2), mk('d', 4, 3), mk('e', 5, 4)]);
        render(<IssueList project={project}/>);
        await screen.findByText('Issue a');
        const glyph = (id: string, label: string) => within(screen.getByRole('button', {name: new RegExp(`Issue ${id}\\b`)})).getByLabelText(`Priority: ${label}`);
        expect(glyph('b', 'Urgent').style.color).toBe(DANGER);
        expect(glyph('b', 'Urgent').textContent).toBe('!!!');
        expect(glyph('c', 'High').style.color).toBe(DANGER);
        expect(glyph('a', 'No priority').style.color).not.toBe(DANGER);
        expect(glyph('d', 'Medium').style.color).not.toBe(DANGER);
        expect(glyph('e', 'Low').style.color).not.toBe(DANGER);
    });

    test('issue_list: an out-of-range priority falls back to No priority, not the danger red', async () => {
        mocked.getProject.mockResolvedValue({project, statuses});
        mocked.listIssues.mockResolvedValue([mk('z', 1, 99), mk('n', 2, -1)]);
        render(<IssueList project={project}/>);
        await screen.findByText('Issue z');
        for (const id of ['z', 'n']) {
            const g = within(screen.getByRole('button', {name: new RegExp(`Issue ${id}\\b`)})).getByLabelText('Priority: No priority');
            expect(g.style.color).not.toBe(DANGER);
        }
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Edge 3: the now-line
// ---------------------------------------------------------------------------------------------------------------

describe('3b.8.8 edge 3: time_grid now-line', () => {
    const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
    const WEEK = weekDays(utc(2027, 2, 3), 'UTC');

    function props(now: number): React.ComponentProps<typeof TimeGrid> {
        const {segments, allDay} = daySegments([], {}, WEEK, 'UTC');
        return {
            days: WEEK,
            tz: 'UTC',
            eventsById: {},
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

    test('renders a 2px solid border in var(--sp-danger-text) when today is in view', () => {
        render(<TimeGrid {...props(utc(2027, 2, 3, 10, 30))}/>);
        const line = screen.getByTestId('tg-now');
        expect(line.style.borderTop).toBe(`2px solid ${sp.errorText}`);
        expect(line.style.borderTop).toBe('2px solid var(--sp-danger-text)');
    });

    test('at the first and last minute of a day the line still uses the danger red', () => {
        for (const now of [utc(2027, 2, 3, 0, 0), utc(2027, 2, 3, 23, 59)]) {
            const view = render(<TimeGrid {...props(now)}/>);
            expect(screen.getByTestId('tg-now').style.borderTop).toBe('2px solid var(--sp-danger-text)');
            view.unmount();
        }
    });

    test('no now-line when now is outside the visible week', () => {
        render(<TimeGrid {...props(utc(2027, 3, 1, 10))}/>);
        expect(screen.queryByTestId('tg-now')).toBeNull();
    });
});
