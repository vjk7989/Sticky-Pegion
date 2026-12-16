// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.8: label editor swatches on the 24-colour palette (plan notes 13 and 14, ADR-056).

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import MetaManager from './meta_manager';
import {LabelPicker} from './meta_pickers';

import * as client from '../client';
import {dispatch, getState, resetState} from '../store';
import {labels as palette, sp} from '../style_tokens';
import type {Label, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    createLabel: jest.fn(),
    patchLabel: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const SCSS = fs.readFileSync(path.resolve(__dirname, '../../../channels/src/sass/base/_sp_tokens.scss'), 'utf8');
const SCSS_HEX: Record<string, string> = {};
for (const m of SCSS.matchAll(/--sp-label-([a-z]+)\s*:\s*([^;]+);/g)) {
    SCSS_HEX[m[1]] = m[2].trim();
}
const NAMES = ['red', 'coral', 'blush', 'rose', 'lilac', 'plum', 'periwinkle', 'violet', 'indigo', 'frost', 'azure', 'cobalt', 'navy', 'teal', 'mint', 'green', 'olive', 'lime', 'amber', 'tangerine', 'rust', 'grey', 'pewter', 'slate'];
const SERVER_HEX = /^#[0-9a-f]{6}$/;

const project: Project = {id: 'p', team_id: 't', identifier: 'P', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const lbl = (id: string, name: string, color = '#377ae6'): Label => ({id, team_id: 't', name, color, created_by: 'u', create_at: 1, update_at: 1});

const root = () => document.documentElement.style;
const setToken = (name: string, value: string) => root().setProperty(`--sp-label-${name}`, value);

// Inject the theme as a browser would: the scss values, upper-case, with stray spaces.
const injectAll = () => {
    for (const name of NAMES) {
        setToken(name, ` ${SCSS_HEX[name]} `);
    }
};
const hexOf = (name: string) => SCSS_HEX[name].toLowerCase();

const open = () => render(
    <MetaManager
        project={project}
        onClose={jest.fn()}
    />,
);
const group = (name: string) => screen.getByRole('group', {name});
const swatches = (name: string) => within(group(name)).getAllByRole('button') as HTMLButtonElement[];
const swatch = (groupName: string, colour: string) => within(group(groupName)).getByRole('button', {name: colour}) as HTMLButtonElement;
const NEW = 'New label color swatches';
const OF = (n: string) => `Color swatches of ${n}`;
const pressed = (groupName: string) => swatches(groupName).filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('aria-label'));
const addLabel = (name: string) => {
    fireEvent.change(screen.getByLabelText('New label name'), {target: {value: name}});
    fireEvent.click(screen.getByRole('button', {name: 'Add label'}));
};

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    dispatch({type: 'labelsLoaded', teamId: 't', labels: [lbl('l1', 'bug'), lbl('l2', 'chore')]});
    mocked.createLabel.mockImplementation(async (teamId, body) => lbl('new', body.name ?? '', body.color ?? ''));
    mocked.patchLabel.mockImplementation(async (id, body) => ({...getState().labels.t[id], ...body}));
    consoleError = jest.spyOn(console, 'error');
});

afterEach(() => {
    for (const name of [...NAMES, 'x']) {
        root().removeProperty(`--sp-label-${name}`);
    }
    consoleError.mockRestore();
});

describe('swatch markup (AC 2)', () => {
    test('24 swatches for the new label and 24 per existing label, in palette order', () => {
        open();
        expect(swatches(NEW).map((b) => b.getAttribute('aria-label'))).toEqual(NAMES);
        expect(swatches(OF('bug')).map((b) => b.getAttribute('aria-label'))).toEqual(NAMES);
        expect(swatches(OF('chore'))).toHaveLength(24);
    });

    test('each swatch is a type=button whose background is its var(--sp-label-<name>) token', () => {
        injectAll();
        open();
        for (const g of [NEW, OF('bug')]) {
            for (const b of swatches(g)) {
                const name = b.getAttribute('aria-label');
                expect([name, b.tagName, b.getAttribute('type'), b.style.background]).toEqual([name, 'BUTTON', 'button', `var(--sp-label-${name})`]);
            }
        }
    });

    test('the native colour inputs are kept next to the swatches', () => {
        open();
        expect(screen.getByLabelText('New label color')).toHaveProperty('type', 'color');
        expect(screen.getByLabelText('Color of bug')).toHaveProperty('type', 'color');
    });
});

describe('tokens not loaded (jsdom default)', () => {
    test('every swatch is disabled, nothing is pressed, and the new-label default is the literal #a1a1a1', async () => {
        open();
        expect(swatches(NEW).every((b) => b.disabled)).toBe(true);
        expect(swatches(OF('bug')).every((b) => b.disabled)).toBe(true);
        expect(pressed(NEW)).toEqual([]);
        expect((screen.getByLabelText('New label color') as HTMLInputElement).value).toBe('#a1a1a1');
        fireEvent.click(swatch(NEW, 'red'));
        fireEvent.click(swatch(OF('bug'), 'red'));
        addLabel('x');
        await waitFor(() => expect(mocked.createLabel).toHaveBeenCalledWith('t', {name: 'x', color: '#a1a1a1'}));
        expect(mocked.patchLabel).not.toHaveBeenCalled();
    });
});

describe('theme injection', () => {
    test('a spaced, upper-case token is trimmed and lower-cased: new label gets #d15045', async () => {
        setToken('red', ' #D15045 ');
        open();
        fireEvent.click(swatch(NEW, 'red'));
        expect((screen.getByLabelText('New label color') as HTMLInputElement).value).toBe('#d15045');
        addLabel('hot');
        await waitFor(() => expect(mocked.createLabel).toHaveBeenCalledWith('t', {name: 'hot', color: '#d15045'}));
    });

    test('an existing label calls patchLabel(id, {color}) with the resolved hex and the store updates', async () => {
        setToken('red', ' #D15045 ');
        open();
        fireEvent.click(swatch(OF('bug'), 'red'));
        await waitFor(() => expect(mocked.patchLabel).toHaveBeenCalledWith('l1', {color: '#d15045'}));
        expect(mocked.patchLabel).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(getState().labels.t.l1.color).toBe('#d15045'));
    });

    test('the new-label default is the resolved grey token, not the literal fallback', async () => {
        setToken('grey', ' #123ABC ');
        open();
        addLabel('plain');
        await waitFor(() => expect(mocked.createLabel).toHaveBeenCalledWith('t', {name: 'plain', color: '#123abc'}));
    });

    test('a bad grey token falls back to the literal #a1a1a1', async () => {
        setToken('grey', 'rgb(1, 2, 3)');
        open();
        addLabel('plain');
        await waitFor(() => expect(mocked.createLabel).toHaveBeenCalledWith('t', {name: 'plain', color: '#a1a1a1'}));
    });

    test('a token removed after render: the click resolves nothing and saves nothing', async () => {
        injectAll();
        open();
        const red = swatch(OF('bug'), 'red');
        expect(red.disabled).toBe(false);
        root().removeProperty('--sp-label-red');
        fireEvent.click(red);
        fireEvent.click(swatch(NEW, 'red'));
        expect(mocked.patchLabel).not.toHaveBeenCalled();
        addLabel('x');
        await waitFor(() => expect(mocked.createLabel).toHaveBeenCalledWith('t', {name: 'x', color: hexOf('grey')}));
    });
});

describe.each([
    ['rgb(1,2,3)'],
    ['#fff'],
    ['var(--x)'],
    [''],
    ['#d1504'],
    ['#d150455'],
    ['#d15045aa'],
    ['#g15045'],
    ['d15045'],
])('bad red token %p', (bad) => {
    test('red is disabled and never saves; coral still works', async () => {
        injectAll();
        setToken('red', bad);
        open();
        for (const g of [NEW, OF('bug')]) {
            expect(swatch(g, 'red').disabled).toBe(true);
            fireEvent.click(swatch(g, 'red'));
        }
        expect(mocked.patchLabel).not.toHaveBeenCalled();
        expect((screen.getByLabelText('New label color') as HTMLInputElement).value).toBe(hexOf('grey'));

        fireEvent.click(swatch(OF('bug'), 'coral'));
        await waitFor(() => expect(mocked.patchLabel).toHaveBeenCalledWith('l1', {color: hexOf('coral')}));
        fireEvent.click(swatch(NEW, 'coral'));
        addLabel('x');
        await waitFor(() => expect(mocked.createLabel).toHaveBeenCalledWith('t', {name: 'x', color: hexOf('coral')}));
    });
});

describe('boundary: accepted shapes', () => {
    test.each([
        ['#ABCDEF', '#abcdef'],
        ['#000000', '#000000'],
        ['\t#ffffff\t', '#ffffff'],
    ])('%p saves %p', async (value, saved) => {
        setToken('red', value);
        open();
        fireEvent.click(swatch(OF('bug'), 'red'));
        await waitFor(() => expect(mocked.patchLabel).toHaveBeenCalledWith('l1', {color: saved}));
    });
});

describe('aria-pressed', () => {
    test('exactly one swatch is pressed for a palette hex in any case', () => {
        injectAll();
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [lbl('l1', 'upper', '#D15045'), lbl('l2', 'lower', '#d15045'), lbl('l3', 'custom', '#123457')]});
        open();
        expect(pressed(OF('upper'))).toEqual(['red']);
        expect(pressed(OF('lower'))).toEqual(['red']);
        expect(pressed(OF('custom'))).toEqual([]);
        expect(swatches(OF('custom')).every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
    });

    test('the new-label default grey is pressed; picking another moves the press; the native input clears it for a custom colour', () => {
        injectAll();
        open();
        expect(pressed(NEW)).toEqual(['grey']);
        fireEvent.click(swatch(NEW, 'teal'));
        expect(pressed(NEW)).toEqual(['teal']);
        fireEvent.change(screen.getByLabelText('New label color'), {target: {value: '#010203'}});
        expect(pressed(NEW)).toEqual([]);
    });

    test('toggling the pressed state logs no React style warnings', async () => {
        injectAll();
        open();
        fireEvent.click(swatch(NEW, 'teal'));
        fireEvent.click(swatch(NEW, 'navy'));
        fireEvent.click(swatch(OF('bug'), 'red'));
        await waitFor(() => expect(pressed(OF('bug'))).toEqual(['red']));
        fireEvent.click(swatch(OF('bug'), 'mint'));
        await waitFor(() => expect(pressed(OF('bug'))).toEqual(['mint']));
        expect(consoleError).not.toHaveBeenCalled();
    });
});

describe('existing label with no id', () => {
    test('its swatches are disabled and no patchLabel is sent', () => {
        injectAll();
        dispatch({type: 'labelsLoaded', teamId: 't', labels: [lbl('', 'orphan')]});
        open();
        const all = swatches(OF('orphan'));
        expect(all.every((b) => b.disabled)).toBe(true);
        for (const b of all) {
            fireEvent.click(b);
        }
        expect(mocked.patchLabel).not.toHaveBeenCalled();
        expect(swatches(NEW).every((b) => !b.disabled)).toBe(true);
    });
});

describe('server contract', () => {
    test('every swatch saves a 7-character lowercase hex equal to its scss value', async () => {
        injectAll();
        open();
        for (const name of NAMES) {
            fireEvent.click(swatch(OF('bug'), name));
        }
        await waitFor(() => expect(mocked.patchLabel).toHaveBeenCalledTimes(24));
        const sent = mocked.patchLabel.mock.calls.map((c) => c[1].color as string);
        expect(sent).toEqual(NAMES.map(hexOf));
        for (const c of sent) {
            expect([c, c.length, SERVER_HEX.test(c)]).toEqual([c, 7, true]);
        }
        expect(sent).not.toContain('');
    });

    test('pick then create sends the picked hex; a later native pick wins over the swatch', async () => {
        injectAll();
        open();
        fireEvent.click(swatch(NEW, 'violet'));
        addLabel('a');
        await waitFor(() => expect(mocked.createLabel).toHaveBeenLastCalledWith('t', {name: 'a', color: hexOf('violet')}));
        fireEvent.click(swatch(NEW, 'amber'));
        fireEvent.change(screen.getByLabelText('New label color'), {target: {value: '#0a0b0c'}});
        addLabel('b');
        await waitFor(() => expect(mocked.createLabel).toHaveBeenLastCalledWith('t', {name: 'b', color: '#0a0b0c'}));
    });
});

describe('keyboard (user-event: Tab focus, Enter and Space activate via button semantics)', () => {
    test('Tab from the native input reaches the first swatch; Enter and Space pick', async () => {
        injectAll();
        open();
        const user = userEvent.setup();
        const native = screen.getByLabelText('New label color') as HTMLInputElement;
        native.focus();
        await user.tab();
        expect(document.activeElement).toBe(swatch(NEW, 'red'));
        await user.keyboard('{Enter}');
        expect(native.value).toBe(hexOf('red'));
        await user.tab();
        expect(document.activeElement).toBe(swatch(NEW, 'coral'));
        await user.keyboard(' ');
        expect(native.value).toBe(hexOf('coral'));
        expect(mocked.createLabel).not.toHaveBeenCalled();
    });

    test('disabled swatches are skipped by Tab', async () => {
        injectAll();
        setToken('red', '#fff');
        open();
        const user = userEvent.setup();
        (screen.getByLabelText('New label color') as HTMLInputElement).focus();
        await user.tab();
        expect(document.activeElement).toBe(swatch(NEW, 'coral'));
    });
});

describe('meta_pickers swatch (AC 3)', () => {
    test('shows the stored colour unchanged, not a palette token', () => {
        injectAll();
        render(
            <LabelPicker
                selected={[]}
                labels={[lbl('l1', 'bug', '#D15045'), lbl('l2', 'odd', '#123457')]}
                onChange={() => {}}
            />,
        );
        const dot = (n: string) => (screen.getByText(n).querySelector('span[aria-hidden="true"]') as HTMLElement).style.background;
        expect(dot('bug')).toBe('rgb(209, 80, 69)');
        expect(dot('odd')).toBe('rgb(18, 52, 87)');
    });
});

describe('static scan (AC 5)', () => {
    const FILES = ['meta_manager', 'meta_pickers', 'calendar_main', 'planner_main'];
    const source = (f: string) => fs.readFileSync(path.join(__dirname, `${f}.tsx`), 'utf8');

    test.each(FILES)('%s has no var(--, rgba( or hex except the one meta_manager fallback', (f) => {
        const text = source(f);
        expect(text).not.toMatch(/var\(--/);
        expect(text).not.toMatch(/rgba?\(/);
        const hexes = text.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
        expect(hexes).toEqual(f === 'meta_manager' ? ['#a1a1a1'] : []);
    });

    test.each(FILES)('every sp.<key> used in %s exists', (f) => {
        const used = [...source(f).matchAll(/\bsp\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
        expect(used.length).toBeGreaterThan(0);
        for (const key of used) {
            expect({key, has: Object.prototype.hasOwnProperty.call(sp, key)}).toEqual({key, has: true});
        }
    });

    test('meta_manager reads the palette from style_tokens, not a local list', () => {
        expect(source('meta_manager')).toMatch(/import \{labels as palette, sp\} from '\.\.\/style_tokens';/);
        expect(palette).toHaveLength(24);
    });
});
