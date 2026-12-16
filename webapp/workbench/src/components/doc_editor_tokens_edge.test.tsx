// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.4: the conflict banner is the solid warning pair, its buttons inherit onWarning,
// and the injected EDITOR_CSS carries sp values only.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import DocEditor from './doc_editor';

import * as client from '../client';
import {resetDocs} from '../docs_store';
import {resetState} from '../store';
import {sp} from '../style_tokens';
import type {Doc} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getDoc: jest.fn(),
    patchDoc: jest.fn(),
    listTeamDocs: jest.fn(),
    searchIssues: jest.fn(),
    listProjects: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

beforeAll(() => {
    const rect = {x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({})};
    Range.prototype.getClientRects = () => ({length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator]} as unknown as DOMRectList);
    Range.prototype.getBoundingClientRect = () => rect as DOMRect;
    document.elementFromPoint = () => null;
});

const full = (): Doc => ({id: 'd1', teamspace_id: 'ts1', team_id: 't', parent_id: '', title: 'First', is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, content: {type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: 'hello'}]}]}});
const ed = () => (document.querySelector('.ProseMirror') as unknown as {editor: import('@tiptap/react').Editor}).editor;
const flush = async () => {
    await act(async () => {
        await Promise.resolve();
    });
};

async function open() {
    mocked.getDoc.mockResolvedValue(full());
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

async function conflicted() {
    mocked.patchDoc.mockRejectedValueOnce(new client.ApiError('version conflict', 409));
    const r = await open();
    act(() => {
        ed().commands.insertContent(' mine');
    });
    await act(async () => {
        jest.advanceTimersByTime(1000);
    });
    await flush();
    return r;
}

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

describe('conflict banner', () => {
    test('background is warning and text is onWarning', async () => {
        await conflicted();
        const banner = screen.getByRole('alert');
        expect(banner.textContent).toContain('This document changed elsewhere.');
        expect(banner.style.background).toBe(sp.warning);
        expect(banner.style.color).toBe(sp.onWarning);
    });

    test('banner spacing and radius come from sp', async () => {
        await conflicted();
        const banner = screen.getByRole('alert');
        expect(banner.style.gap).toBe(sp.space8);
        expect(banner.style.padding).toBe(`${sp.space8} ${sp.space12}`);
        expect(banner.style.marginBottom).toBe(sp.space12);
        expect(banner.style.borderRadius).toBe(sp.radius4);
    });

    test('"Load latest" and "Keep mine" inherit the banner colour (onWarning) and set no fill', async () => {
        await conflicted();
        const banner = screen.getByRole('alert');
        for (const name of ['Load latest', 'Keep mine']) {
            const b = within(banner).getByRole('button', {name});
            expect(b.style.color).toBe('inherit');
            expect(b.style.background).toBe('transparent');
            expect(b.style.border).toBe(`1px solid ${sp.onWarning}`);
        }
    });

    test('no banner before a conflict (negative case)', async () => {
        await open();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('the banner goes away after Load latest', async () => {
        await conflicted();
        mocked.getDoc.mockResolvedValue({...full(), version: 5});
        fireEvent.click(screen.getByRole('button', {name: 'Load latest'}));
        await flush();
        await flush();
        expect(screen.queryByText('This document changed elsewhere.')).toBeNull();
    });
});

describe('editor surface', () => {
    test('root uses panelBg and text', async () => {
        const {container} = await open();
        const root = container.querySelector('.wb-doc-editor') as HTMLElement;
        expect(root.style.background).toBe(sp.panelBg);
        expect(root.style.color).toBe(sp.text);
    });

    test('the status line uses fontSize12', async () => {
        await open();
        expect(screen.getByRole('status').style.fontSize).toBe(sp.fontSize12);
    });

    test('the title is fontSize20 / 600 and the crumbs use textSecondary with no opacity', async () => {
        await open();
        const title = screen.getByLabelText('Title');
        expect(title.style.fontSize).toBe(sp.fontSize20);
        expect(title.style.fontWeight).toBe('600');
        const crumbs = screen.getByRole('navigation', {name: 'Breadcrumb'});
        expect(crumbs.style.opacity).toBe('');
        expect(crumbs.style.color).toBe(sp.textSecondary);
    });
});

describe('EDITOR_CSS', () => {
    const css = () => Array.from(document.querySelectorAll('style')).map((s) => s.textContent ?? '').find((t) => t.includes('.wb-doc-editor')) ?? '';

    test('the injected CSS interpolates sp values (border, selected, link, space, radius)', async () => {
        await open();
        const text = css();
        expect(text).not.toBe('');
        expect(text).toContain(`border-left: 3px solid ${sp.border}`);
        expect(text).toContain(`padding: ${sp.space8} ${sp.space12}`);
        expect(text).toContain(`border-radius: ${sp.radius4}`);
        expect(text).toContain(`background: ${sp.selected}`);
        expect(text).toContain(`color: ${sp.link}`);
    });

    test('the injected CSS has no legacy var, rgba( or hex, and no unresolved interpolation', async () => {
        await open();
        const text = css();
        expect(text).not.toMatch(/var\(--(?!sp-)/);
        expect(text).not.toMatch(/rgba?\(/);
        expect(text).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(text).not.toMatch(/\$\{/);
        expect(text).not.toContain('undefined');
    });

    test('every var() in the injected CSS names an existing sp value', async () => {
        await open();
        const values = new Set<string>(Object.values(sp));
        const vars = css().match(/var\(--[\w-]+\)/g) ?? [];
        expect(vars.length).toBeGreaterThan(0);
        expect(vars.filter((v) => !values.has(v))).toEqual([]);
    });
});

// Banner contrast on the built-in themes, from the generated token sheet.
describe('banner contrast', () => {
    const SCSS = fs.readFileSync(path.resolve(__dirname, '../../../channels/src/sass/base/_sp_tokens.scss'), 'utf8');
    const THEMES = ['light', 'dark', 'custom-light', 'custom-dark'];

    // A theme block wins over :root; the last :root declaration wins otherwise.
    const resolveFor = (token: string, theme: string): string | undefined => {
        let rootVal: string | undefined;
        let themeVal: string | undefined;
        for (const m of SCSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
            const selector = m[1].replace(/\/\/[^\n]*/g, '').trim();
            const d = new RegExp(`${token}\\s*:\\s*([^;]+);`).exec(m[2]);
            if (!d) {
                continue;
            }
            if (selector.includes(`data-sp-theme="${theme}"`)) {
                themeVal = d[1].trim();
            } else if (selector === ':root' || selector.startsWith(':root,')) {
                rootVal = d[1].trim();
            }
        }
        return themeVal ?? rootVal;
    };
    const rgb = (hex: string): [number, number, number] => {
        const h = hex.replace('#', '');
        return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
    };
    const lum = ([r, g, b]: number[]) => {
        const c = [r, g, b].map((v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return (0.2126 * c[0]) + (0.7152 * c[1]) + (0.0722 * c[2]);
    };
    const ratio = (a: number[], b: number[]) => {
        const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (l1 + 0.05) / (l2 + 0.05);
    };

    test.each(THEMES)('%s: --sp-on-warning on --sp-warning is at least 4.5:1', (theme) => {
        const bg = resolveFor('--sp-warning', theme);
        const fg = resolveFor('--sp-on-warning', theme);
        expect(bg).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(fg).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(ratio(rgb(bg!), rgb(fg!))).toBeGreaterThanOrEqual(4.5);
    });

    // Report only: sp.border is rgba(text-base, 0.09) over the solid warning fill.
    test('reports the banner button border visibility (does not fail)', () => {
        const fill = rgb(resolveFor('--sp-warning', 'light') ?? '#000000');
        const alpha = Number((/,\s*([0-9.]+)\)$/).exec(resolveFor('--sp-border', 'light') ?? '')?.[1] ?? 0);
        const bases: Record<string, [number, number, number]> = {'Sticky Pigeon Light (#333333)': [0x33, 0x33, 0x33], 'Sticky Pigeon Dark (#d0d1d1)': [0xd0, 0xd1, 0xd1]};
        const lines = Object.entries(bases).map(([name, base]) => {
            const mixed = fill.map((f, i) => Math.round((alpha * base[i]) + ((1 - alpha) * f)));
            return `${name}: border rgb(${mixed.join(',')}) on fill rgb(${fill.join(',')}) = ${ratio(mixed, fill).toFixed(2)}:1 (alpha ${alpha})`;
        });
        console.info(`[3b.5.4 report] banner button border on warning fill (3:1 is the WCAG non-text target):\n${lines.join('\n')}`);
        expect(alpha).toBeGreaterThan(0);
    });
});
