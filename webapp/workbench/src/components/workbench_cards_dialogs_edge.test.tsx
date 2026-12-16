// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for 3b.7.8 (dialogs spread the shared controls) and 3b.7.24 (navigator width
// token, 8px gap between the navigator card and the main card).
// Style objects are read from the React props on the DOM node, because jsdom expands
// shorthands and drops properties it does not know (colorScheme), so el.style cannot
// show what React was given.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import CalendarMain from './calendar_main';
import {control} from './controls';
import CreateProjectModal from './create_project_modal';
import DocsMain from './docs_main';
import EventDialog from './event_dialog';
import MetaManager from './meta_manager';
import {LabelPicker, MetaSelect} from './meta_pickers';
import PlannerMain from './planner_main';
import TrackerMain, {setHostStore} from './tracker_main';

import {resetCalendar} from '../calendar_store';
import * as client from '../client';
import {resetDocs} from '../docs_store';
import {dispatch, resetState} from '../store';
import {sp} from '../style_tokens';
import type {Calendar, CalendarEvent, Label, Milestone, Project} from '../types';

const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

jest.mock('./doc_editor', () => ({__esModule: true, default: () => null}));
jest.mock('./doc_aside', () => ({__esModule: true, default: () => null}));
jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    createProject: jest.fn(),
    createLabel: jest.fn(),
    patchLabel: jest.fn(),
    deleteLabel: jest.fn(),
    createMilestone: jest.fn(),
    patchMilestone: jest.fn(),
    deleteMilestone: jest.fn(),
    createComponent: jest.fn(),
    patchComponent: jest.fn(),
    deleteComponent: jest.fn(),
    autocompleteUsers: jest.fn(),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    listCalendars: jest.fn(),
    createCalendar: jest.fn(),
    listEvents: jest.fn(),
    createEvent: jest.fn(),
    patchEvent: jest.fn(),
    deleteEvent: jest.fn(),
    listAssignedIssues: jest.fn(),
    listTeamDocs: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

// ---------- helpers ----------

type Style = Record<string, unknown>;

const reactStyle = (el: Element): Style => {
    const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
    const props = key ? (el as unknown as Record<string, {style?: Style}>)[key] : undefined;
    return props?.style ?? {};
};

const LONGHANDS: Record<string, RegExp> = {
    border: /^border(Top|Right|Bottom|Left)?(Color|Width|Style)?$/,
    background: /^background[A-Z]/,
    padding: /^padding[A-Z]/,
    margin: /^margin[A-Z]/,
    outline: /^outline[A-Z]/,
};

// Returns "tag[name]: shorthand+longhand" for every control whose style mixes the two.
const mixed = (root: ParentNode) => {
    const out: string[] = [];
    root.querySelectorAll('button, input, select, textarea').forEach((el) => {
        const keys = Object.keys(reactStyle(el));
        for (const [short, re] of Object.entries(LONGHANDS)) {
            if (!keys.includes(short)) {
                continue;
            }
            const longs = keys.filter((k) => k !== short && re.test(k));
            if (longs.length) {
                out.push(`${el.tagName.toLowerCase()}[${el.getAttribute('aria-label') ?? el.textContent}]: ${short}+${longs.join(',')}`);
            }
        }
    });
    return out;
};

const collisions = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => (/conflicting property is set|shorthand and non-shorthand/).test(c.map(String).join(' ')));

const isException = (el: Element) => {
    const type = el.getAttribute('type');
    if (el.tagName === 'INPUT' && (type === 'checkbox' || type === 'color')) {
        return true;
    }
    return Boolean(el.closest('[role="group"][aria-label*="swatches"]'));
};

// A control "spreads control.*" when its style carries every key of the matching control style.
const missingControlKeys = (root: ParentNode) => {
    const out: string[] = [];
    root.querySelectorAll('button, input, select').forEach((el) => {
        if (isException(el)) {
            return;
        }
        const want = Object.keys(el.tagName === 'BUTTON' ? control.button : control.input);
        const have = reactStyle(el);
        const missing = want.filter((k) => !(k in have));
        if (missing.length) {
            out.push(`${el.tagName.toLowerCase()}[${el.getAttribute('aria-label') ?? el.textContent}] lacks ${missing.join(',')}`);
        }
    });
    return out;
};

const project: Project = {id: 'p', team_id: 't', identifier: 'P', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const label: Label = {id: 'l1', team_id: 't', name: 'Bug', color: '#377ae6', created_by: 'u', create_at: 1, update_at: 1};
const milestone: Milestone = {id: 'm1', project_id: 'p', name: 'v1', start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: 1};
const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
const cal = (id: string, name: string, owner = ''): Calendar => ({id, team_id: 't', owner_id: owner, name, color: '#336699', created_by: 'u', create_at: 1, update_at: 1});
const ev = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id: 'e1', calendar_id: 'c1', team_id: 't', title: 'Standup', description: '', location: '', start_at: utc(2027, 2, 10, 14), end_at: utc(2027, 2, 10, 15), all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

const flush = (n = 6) => act(async () => {
    for (let i = 0; i < n; i++) {
        await Promise.resolve(); // eslint-disable-line no-await-in-loop
    }
});

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    resetCalendar();
    resetDocs();
    localStorage.clear();
    consoleError = jest.spyOn(console, 'error');
});

afterEach(() => {
    consoleError.mockRestore();
    setHostStore(null);
    window.history.pushState({}, '', '/');
});

// ================= A) 3b.7.8 dialogs =================

type EventProps = React.ComponentProps<typeof EventDialog>;
const mountEvent = (over: Partial<EventProps> = {}) => {
    const handlers = {onSave: jest.fn().mockResolvedValue(undefined), onDelete: jest.fn().mockResolvedValue(undefined), onClose: jest.fn()};
    const props: EventProps = {
        mode: 'create',
        teamId: 't',
        tz: 'UTC',
        calendars: [cal('c1', 'Team')],
        initial: {start: utc(2027, 2, 10, 9), end: utc(2027, 2, 10, 10)},
        ...handlers,
        ...over,
    } as EventProps;
    render(<EventDialog {...props}/>);
    return handlers;
};

const mountMeta = () => render(
    <MetaManager
        project={project}
        onClose={jest.fn()}
    />,
);

describe('A: every control spreads control.* (exceptions: swatches, checkboxes, colour input)', () => {
    test('event dialog, create mode with weekly repeat ending on a date', () => {
        mountEvent();
        fireEvent.change(screen.getByLabelText('Repeat'), {target: {value: 'WEEKLY'}});
        fireEvent.change(screen.getByLabelText('Ends'), {target: {value: 'until'}});
        const dialog = screen.getByRole('dialog');
        expect(dialog.querySelectorAll('button, input, select').length).toBeGreaterThan(5);
        expect(missingControlKeys(dialog)).toEqual([]);
    });

    test('event dialog, edit mode of a recurring event shows both destructive buttons on control.button', () => {
        mountEvent({mode: 'edit', initial: {event: ev({rrule: 'FREQ=DAILY'}), occStart: utc(2027, 2, 10, 14)}} as Partial<EventProps>);
        for (const name of ['Delete this occurrence', 'Delete all events']) {
            const b = screen.getByRole('button', {name});
            expect(reactStyle(b)).toMatchObject({...control.button, color: sp.errorText});
            expect(b.style.color).toBe(sp.errorText);
            expect(b.style.background).toBe(sp.panelBg); // not the primary fill
        }
        expect(missingControlKeys(screen.getByRole('dialog'))).toEqual([]);
    });

    test('event dialog, edit mode of a single event: Delete is control.button with errorText, Save is buttonPrimary', () => {
        mountEvent({mode: 'edit', initial: {event: ev(), occStart: utc(2027, 2, 10, 14)}} as Partial<EventProps>);
        const del = screen.getByRole('button', {name: 'Delete'});
        expect(reactStyle(del)).toMatchObject({...control.button, color: sp.errorText});
        expect(reactStyle(screen.getByRole('button', {name: 'Save'}))).toMatchObject(control.buttonPrimary);
    });

    test('meta manager, every tab', () => {
        dispatch({type: 'labelUpserted', label});
        dispatch({type: 'milestoneUpserted', milestone});
        mountMeta();
        for (const tab of ['Labels', 'Milestones', 'Components']) {
            fireEvent.click(screen.getByRole('tab', {name: tab}));
            expect(missingControlKeys(screen.getByRole('dialog'))).toEqual([]);
        }
    });

    test('meta manager, delete confirm: Confirm delete is destructive, Cancel is control.button', () => {
        dispatch({type: 'labelUpserted', label});
        mountMeta();
        fireEvent.click(screen.getByRole('button', {name: 'Delete Bug'}));
        expect(reactStyle(screen.getByRole('button', {name: 'Confirm delete Bug'}))).toMatchObject({...control.button, color: sp.errorText});
        expect(reactStyle(screen.getByRole('button', {name: 'Cancel delete Bug'}))).toMatchObject(control.button);
    });

    test('create project modal', () => {
        render(
            <CreateProjectModal
                teamId='t'
                onCreated={jest.fn()}
                onClose={jest.fn()}
            />,
        );
        expect(missingControlKeys(screen.getByRole('dialog'))).toEqual([]);
        expect(reactStyle(screen.getByRole('button', {name: 'Create project'}))).toMatchObject(control.buttonPrimary);
    });

    test('MetaSelect with an id no longer in the list still uses control.select', () => {
        render(
            <MetaSelect
                name='Component'
                value='gone'
                items={[]}
                onChange={jest.fn()}
            />,
        );
        const sel = screen.getByRole('combobox');
        expect(reactStyle(sel)).toMatchObject(control.select);
        expect(within(sel).getByRole('option', {name: 'Unavailable'})).toBeTruthy();
    });

    test('LabelPicker: checkboxes keep their own style, the remove-unavailable button spreads control.button', () => {
        render(
            <LabelPicker
                selected={['l1', 'gone']}
                labels={[label]}
                onChange={jest.fn()}
            />,
        );
        const box = screen.getByRole('checkbox');
        expect(reactStyle(box)).not.toHaveProperty('height');
        expect(missingControlKeys(screen.getByRole('group', {name: 'Labels'}))).toEqual([]);
    });
});

describe('A: exceptions keep their own styles with no literal colours', () => {
    const literal = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;

    test('swatch buttons, checkboxes and colour inputs in the meta manager', () => {
        dispatch({type: 'labelUpserted', label});
        mountMeta();
        const dialog = screen.getByRole('dialog');
        const exceptions = Array.from(dialog.querySelectorAll('button, input')).filter(isException);
        expect(exceptions.length).toBeGreaterThan(24); // two swatch rows plus colour inputs
        for (const el of exceptions) {
            const s = reactStyle(el);
            for (const [k, v] of Object.entries(s)) {
                if (k === 'background' && el.tagName === 'BUTTON') {
                    expect(String(v)).toMatch(/^var\(--sp-label-[a-z-]+\)$/);
                    continue;
                }
                expect(`${k}: ${String(v)}`).not.toMatch(literal);
            }
        }
    });

    test('event dialog checkboxes (all day, weekdays) carry no literal colour', () => {
        mountEvent();
        fireEvent.change(screen.getByLabelText('Repeat'), {target: {value: 'WEEKLY'}});
        const boxes = screen.getAllByRole('checkbox');
        expect(boxes.length).toBeGreaterThanOrEqual(8);
        boxes.forEach((b) => expect(JSON.stringify(reactStyle(b))).not.toMatch(literal));
    });
});

describe('A: modal titles are fontSize20 / 600', () => {
    test('event dialog in edit mode', () => {
        mountEvent({mode: 'edit', initial: {event: ev(), occStart: utc(2027, 2, 10, 14)}} as Partial<EventProps>);
        const h = screen.getByRole('dialog').querySelector('h3') as HTMLElement;
        expect(reactStyle(h)).toMatchObject({fontSize: sp.fontSize20, fontWeight: 600});
    });

    test('meta manager title keeps 20/600 after a tab change', () => {
        mountMeta();
        fireEvent.click(screen.getByRole('tab', {name: 'Components'}));
        expect(reactStyle(screen.getByRole('heading', {name: 'Manage Tasks'}))).toMatchObject({fontSize: sp.fontSize20, fontWeight: 600});
    });
});

describe('A: "Add <thing>" never wraps', () => {
    test.each([['Labels', 'Add label'], ['Milestones', 'Add milestone'], ['Components', 'Add component']])('%s tab: %s is nowrap and its row does not wrap', (tab, name) => {
        mountMeta();
        fireEvent.click(screen.getByRole('tab', {name: tab}));
        const add = screen.getByRole('button', {name});
        expect(add.style.whiteSpace).toBe('nowrap');
        expect(reactStyle(add)).toMatchObject(control.buttonPrimary);
        expect(add.parentElement?.style.flexWrap ?? '').not.toBe('wrap');
    });
});

describe('A: no shorthand + longhand mix on any control, across state changes', () => {
    test('meta manager: open, tab switches, rename edit, delete confirm, save error', async () => {
        dispatch({type: 'labelUpserted', label});
        dispatch({type: 'milestoneUpserted', milestone});
        mocked.createLabel.mockRejectedValue(new Error('label exists'));
        mountMeta();
        const dialog = () => screen.getByRole('dialog');
        expect(mixed(dialog())).toEqual([]);

        fireEvent.click(screen.getByRole('tab', {name: 'Milestones'}));
        expect(mixed(dialog())).toEqual([]);
        fireEvent.click(screen.getByRole('tab', {name: 'Labels'}));
        expect(mixed(dialog())).toEqual([]);

        fireEvent.click(screen.getByRole('button', {name: 'Rename Bug'}));
        fireEvent.change(screen.getByRole('textbox', {name: 'Rename Bug'}), {target: {value: 'Bug 2'}});
        expect(mixed(dialog())).toEqual([]);
        fireEvent.keyDown(screen.getByRole('textbox', {name: 'Rename Bug'}), {key: 'Escape'});

        fireEvent.click(screen.getByRole('button', {name: 'Delete Bug'}));
        expect(mixed(dialog())).toEqual([]);
        fireEvent.click(screen.getByRole('button', {name: 'Cancel delete Bug'}));

        fireEvent.change(screen.getByLabelText('New label name'), {target: {value: 'Dup'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add label'}));
        expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'label exists');
        expect(mixed(dialog())).toEqual([]);
        expect(collisions(consoleError)).toEqual([]);
    });

    test('event dialog: open, edit title, repeat on, save error', async () => {
        const {onSave} = mountEvent();
        onSave.mockRejectedValue(new Error('server said no'));
        const dialog = () => screen.getByRole('dialog');
        expect(mixed(dialog())).toEqual([]);
        fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Review'}});
        fireEvent.change(screen.getByLabelText('Repeat'), {target: {value: 'WEEKLY'}});
        fireEvent.change(screen.getByLabelText('Ends'), {target: {value: 'count'}});
        expect(mixed(dialog())).toEqual([]);
        fireEvent.submit(dialog());
        expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'server said no');
        expect(mixed(dialog())).toEqual([]);
        expect(collisions(consoleError)).toEqual([]);
    });

    test('create project modal: invalid submit, then server error', async () => {
        mocked.createProject.mockRejectedValue(new Error('taken'));
        render(
            <CreateProjectModal
                teamId='t'
                onCreated={jest.fn()}
                onClose={jest.fn()}
            />,
        );
        const dialog = screen.getByRole('dialog');
        fireEvent.submit(dialog);
        expect(screen.getByText('Name is required.')).toBeTruthy();
        expect(mixed(dialog)).toEqual([]);

        // the inline errors join the label text, so match the label by prefix
        fireEvent.change(screen.getByLabelText(/^Identifier/), {target: {value: 'AB'}});
        fireEvent.change(screen.getByLabelText(/^Name/), {target: {value: 'Alpha'}});
        fireEvent.submit(dialog);
        expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'taken');
        expect(mixed(dialog)).toEqual([]);
        expect(collisions(consoleError)).toEqual([]);
    });
});

describe('A: tab active vs inactive', () => {
    test('fontWeight toggles 600/400, font stays inherit, height stays the control height', () => {
        mountMeta();
        const tabs = () => screen.getAllByRole('tab');
        for (const name of ['Milestones', 'Components', 'Labels']) {
            fireEvent.click(screen.getByRole('tab', {name}));
            for (const t of tabs()) {
                const s = reactStyle(t);
                const active = t.getAttribute('aria-selected') === 'true';
                expect(s.fontWeight).toBe(active ? 600 : 400);
                expect(t.style.fontWeight).toBe(active ? '600' : '400');
                expect(s.font).toBe('inherit');
                expect(s.height).toBe(sp.controlHeight32);
                expect(s.background).toBe(active ? sp.navSelected : sp.panelBg);
            }
        }
        expect(collisions(consoleError)).toEqual([]);
    });
});

describe('A: disabled buttons keep control height and background', () => {
    test('create project while busy: Cancel and Create project disabled, styles unchanged', async () => {
        let resolve!: (p: Project) => void;
        mocked.createProject.mockReturnValue(new Promise<Project>((r) => {
            resolve = r;
        }));
        render(
            <CreateProjectModal
                teamId='t'
                onCreated={jest.fn()}
                onClose={jest.fn()}
            />,
        );
        fireEvent.change(screen.getByLabelText('Identifier'), {target: {value: 'AB'}});
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Alpha'}});
        fireEvent.submit(screen.getByRole('dialog'));
        const cancel = screen.getByRole('button', {name: 'Cancel'}) as HTMLButtonElement;
        const create = screen.getByRole('button', {name: 'Create project'}) as HTMLButtonElement;
        expect(cancel.disabled).toBe(true);
        expect(create.disabled).toBe(true);
        expect(cancel.style.height).toBe(sp.controlHeight32);
        expect(cancel.style.background).toBe(sp.panelBg);
        expect(create.style.height).toBe(sp.controlHeight32);
        expect(create.style.background).toBe(sp.primary);
        await act(async () => resolve(project));
    });

    test('event dialog: Create event disabled while the title is empty keeps the primary look', () => {
        mountEvent();
        const create = screen.getByRole('button', {name: 'Create event'}) as HTMLButtonElement;
        fireEvent.change(screen.getByLabelText('Title'), {target: {value: ''}});
        expect(create.disabled).toBe(true);
        expect(create.style.height).toBe(sp.controlHeight32);
        expect(create.style.background).toBe(sp.primary);
    });

    test('event dialog read-only: disabled inputs keep control height and background', () => {
        mountEvent({mode: 'edit', readOnly: true, initial: {event: ev(), occStart: utc(2027, 2, 10, 14)}} as Partial<EventProps>);
        const title = screen.getByLabelText('Title') as HTMLInputElement;
        expect(title.disabled).toBe(true);
        expect(title.style.height).toBe(sp.controlHeight32);
        expect(title.style.background).toBe(sp.panelBg);
    });
});

describe('A: date and time inputs have no per-element colorScheme (ADR-068 global token)', () => {
    test('event dialog date/time inputs, including Repeat until', () => {
        mountEvent();
        fireEvent.change(screen.getByLabelText('Repeat'), {target: {value: 'DAILY'}});
        fireEvent.change(screen.getByLabelText('Ends'), {target: {value: 'until'}});
        const inputs = Array.from(screen.getByRole('dialog').querySelectorAll('input[type="date"], input[type="time"]'));
        expect(inputs.length).toBeGreaterThanOrEqual(5);
        inputs.forEach((i) => {
            expect(reactStyle(i)).not.toHaveProperty('colorScheme');
            expect(reactStyle(i)).toMatchObject(control.input);
        });
    });

    test('meta manager milestone date inputs (rows and new)', () => {
        dispatch({type: 'milestoneUpserted', milestone});
        mountMeta();
        fireEvent.click(screen.getByRole('tab', {name: 'Milestones'}));
        const inputs = Array.from(screen.getByRole('dialog').querySelectorAll('input[type="date"]'));
        expect(inputs.length).toBe(4);
        inputs.forEach((i) => expect(reactStyle(i)).not.toHaveProperty('colorScheme'));
    });

    test.each(['event_dialog.tsx', 'meta_manager.tsx', 'create_project_modal.tsx', 'meta_pickers.tsx'])('%s source sets no colorScheme', (f) => {
        expect(fs.readFileSync(path.join(__dirname, f), 'utf8')).not.toMatch(/colorScheme|color-scheme/);
    });
});

// ================= B) 3b.7.24 navigator + cards =================

const CARD_BORDER = `1px solid ${sp.border}`;

const hostState = (teamId: string) => ({
    entities: {
        teams: {currentTeamId: teamId, teams: teamId ? {[teamId]: {name: 'loft'}} : {}},
        users: {currentUserId: 'me', profiles: {me: {timezone: {useAutomaticTimezone: false, manualTimezone: 'UTC'}}}},
    },
});
const setHost = (teamId: string) => {
    const state = hostState(teamId); // stable reference, as the host store gives
    setHostStore({getState: () => state, subscribe: () => () => undefined});
};

const NOW = utc(2027, 2, 10, 12);

type Page = {name: string; mount: () => Promise<HTMLElement>; nav: (card: HTMLElement) => HTMLElement};

const PAGES: Page[] = [
    {
        name: 'tracker',
        mount: async () => {
            setHost('t');
            mocked.listProjects.mockResolvedValue([project]);
            mocked.getProject.mockResolvedValue({project, statuses: []} as never);
            mocked.listIssues.mockResolvedValue([]);
            const {container} = render(<TrackerMain/>);
            await screen.findByRole('heading', {name: /Tasks/});
            return container.firstElementChild as HTMLElement;
        },
        nav: (card) => card.firstElementChild as HTMLElement,
    },
    {
        name: 'docs',
        mount: async () => {
            window.history.pushState({}, '', '/loft/docs');
            setHost('t');
            mocked.listTeamDocs.mockResolvedValue({teamspaces: [], docs: [], starred: []} as never);
            const {container} = render(<DocsMain/>);
            await flush();
            return container.firstElementChild as HTMLElement;
        },
        nav: (card) => card.firstElementChild as HTMLElement,
    },
    {
        name: 'calendar',
        mount: async () => {
            window.history.replaceState(null, '', '/loft/calendar');
            setHost('t');
            mocked.listCalendars.mockResolvedValue([cal('c1', 'Team')]);
            mocked.listEvents.mockResolvedValue({events: [], occurrences: [], truncated: false});
            const {container} = render(<CalendarMain now={NOW}/>);
            await flush();
            return container.firstElementChild as HTMLElement;
        },
        nav: (card) => card,
    },
    {
        name: 'planner',
        mount: async () => {
            setHost('t');
            mocked.listAssignedIssues.mockResolvedValue([]);
            mocked.listCalendars.mockResolvedValue([cal('c1', 'Team')]);
            mocked.listEvents.mockResolvedValue({events: [], occurrences: [], truncated: false});
            const {container} = render(<PlannerMain now={NOW}/>);
            await flush();
            return container.firstElementChild as HTMLElement;
        },
        nav: (card) => card,
    },
];

describe('B: every page renders a navigator card and a main card as siblings', () => {
    test.each(PAGES.map((p) => [p.name, p] as const))('%s', async (_name, page) => {
        const root = await page.mount();
        const s = reactStyle(root);
        expect(s.gap).toBe(sp.space8);
        expect(s.background).toBe('transparent');
        expect(s.display).toBe('flex');

        const [navCard, main] = Array.from(root.children) as HTMLElement[];
        expect(navCard).toBeTruthy();
        expect(main).toBeTruthy();
        expect(navCard.parentElement).toBe(main.parentElement);

        // same border and radius tokens on both cards
        for (const card of [navCard, main]) {
            expect(reactStyle(card).border).toBe(CARD_BORDER);
            expect(reactStyle(card).borderRadius).toBe(sp.radius8);
            expect(card.style.border).toBe(CARD_BORDER);
            expect(card.style.borderRadius).toBe(sp.radius8);
        }

        // navigator card: navBg / navText, token width, no shrink
        expect(reactStyle(navCard).background).toBe(sp.navBg);
        const nav = page.nav(navCard);
        expect(reactStyle(nav).width).toBe(sp.navigatorWidth);
        expect(reactStyle(nav).flexShrink).toBe(0);
        expect(reactStyle(navCard).flexShrink).toBe(0);
        expect(reactStyle(nav).color).toBe(sp.navText);
        expect(reactStyle(nav).background).toBe(sp.navBg);

        // main card: panelBg and overflow that clips to the rounded corners
        const ms = reactStyle(main);
        expect(ms.background).toBe(sp.panelBg);
        const overflow = [ms.overflow, ms.overflowX, ms.overflowY].filter((v) => v !== undefined);
        expect(overflow.length).toBeGreaterThan(0);
        overflow.forEach((v) => expect(v).not.toBe('visible'));
    });
});

describe('B: empty-state roots stay transparent with no card', () => {
    test.each([
        ['calendar', () => render(<CalendarMain now={NOW}/>), 'Select a team to see its calendar.'],
        ['planner', () => render(<PlannerMain now={NOW}/>), 'Select a team to plan your day.'],
    ] as const)('%s with no team', async (_name, doRender, text) => {
        setHost('');
        const {container} = doRender();
        await flush();
        expect(screen.getByText(text)).toBeTruthy();
        const root = container.firstElementChild as HTMLElement;
        expect(reactStyle(root).background).toBe('transparent');
        const withCard = [root, ...Array.from(root.querySelectorAll('*'))].filter((el) => {
            const s = reactStyle(el);
            return s.border !== undefined || s.borderRadius !== undefined || (s.background !== undefined && s.background !== 'transparent');
        });
        expect(withCard).toEqual([]);
    });
});

describe('B: navigator width source checks', () => {
    const NAV_FILES = ['project_nav.tsx', 'docs_nav.tsx', 'calendar_main.tsx', 'planner_main.tsx'];

    test.each(NAV_FILES)('%s uses sp.navigatorWidth with flexShrink 0, no numeric navigator width', (f) => {
        const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
        expect(src).toContain('width: sp.navigatorWidth');
        expect(src).not.toMatch(/\bwidth:\s*['"]?(1[5-9]\d|[2-3]\d\d)(px)?['"]?\s*[,}\n]/);
        const navLine = src.split('\n').findIndex((l) => l.includes('width: sp.navigatorWidth'));
        const block = src.split('\n').slice(navLine, navLine + 3).join('\n');
        expect(block).toMatch(/flexShrink:\s*0/);
    });

    test('sp.navigatorWidth is the var(--sp-navigator-width) token', () => {
        expect(sp.navigatorWidth).toBe('var(--sp-navigator-width)');
    });

    test('--sp-navigator-width is defined once in :root of _sp_tokens.scss', () => {
        const scss = fs.readFileSync(path.join(__dirname, '../../../channels/src/sass/base/_sp_tokens.scss'), 'utf8');
        const defs = scss.match(/--sp-navigator-width\s*:\s*[^;]+;/g) ?? [];
        expect(defs).toHaveLength(1);
        expect(defs[0]).toMatch(/:\s*\d+px;$/);
        const rootBlock = scss.slice(scss.indexOf(':root'), scss.indexOf('}', scss.indexOf(':root')));
        expect(rootBlock).toContain('--sp-navigator-width');
    });
});
