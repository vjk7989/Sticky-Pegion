// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.4: the docs nav takes the sidebar tokens, and the selected row is navHover + radius6.

import fs from 'fs';
import path from 'path';

import {act, render, screen, within} from '@testing-library/react';
import React from 'react';

import DocsNav from './docs_nav';

import * as client from '../client';
import {loadDocs, resetDocs} from '../docs_store';
import {sp} from '../style_tokens';
import type {DocMeta, Teamspace} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTeamDocs: jest.fn(),
    searchDocs: jest.fn(),
    getDoc: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const ts = (id: string, name: string): Teamspace => ({id, team_id: 't', name, description: '', created_by: 'u', create_at: 1, update_at: 1});
const doc = (id: string, over: Partial<DocMeta> = {}): DocMeta => ({id, teamspace_id: 'ts1', team_id: 't', parent_id: '', title: id, is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});

async function setup(selectedId: string) {
    mocked.listTeamDocs.mockResolvedValue({teamspaces: [ts('ts1', 'Alpha')], docs: [doc('a', {title: 'Alpha doc'}), doc('b', {title: 'Bravo doc', sort_order: 1})], starred: []});
    await act(async () => {
        await loadDocs('t');
    });
    return render(
        <DocsNav
            teamId='t'
            userId='me'
            selectedId={selectedId}
            onSelect={() => {}}
        />,
    );
}

// The doc row is the first child of its treeitem; a teamspace treeitem also contains the doc text, so take the deepest match.
const rowOf = (title: string) => {
    const items = within(screen.getByRole('tree')).getAllByRole('treeitem').filter((li) => li.firstElementChild?.textContent?.includes(title));
    return items[items.length - 1]?.firstElementChild as HTMLElement;
};
const docRows = () => within(screen.getByRole('tree')).getAllByRole('treeitem').filter((li) => li.getAttribute('aria-level') !== '1').map((li) => li.firstElementChild as HTMLElement);

beforeEach(() => {
    jest.resetAllMocks();
    resetDocs();
    localStorage.clear();
});

describe('nav container', () => {
    test('background is navBg and text is navText (sidebar, not centre channel)', async () => {
        await setup('');
        const nav = screen.getByRole('navigation');
        expect(nav.style.background).toBe(sp.navBg);
        expect(nav.style.color).toBe(sp.navText);
        expect(nav.style.color).not.toBe(sp.text);
        expect(nav.style.background).not.toBe(sp.panelBg);
    });
});

describe('selected row vs unselected', () => {
    test('the selected row gets navHover and radius6', async () => {
        await setup('a');
        const row = rowOf('Alpha doc');
        expect(row.style.background).toBe(sp.navSelected);
        expect(row.style.borderRadius).toBe(sp.radius6);
    });

    test('an unselected row has no background or radius', async () => {
        await setup('a');
        const row = rowOf('Bravo doc');
        expect(row.style.background).toBe('');
        expect(row.style.borderRadius).toBe('');
    });

    test('with no selection (empty id) no row is highlighted', async () => {
        await setup('');
        const rows = docRows();
        expect(rows.length).toBeGreaterThan(0);
        rows.forEach((r) => expect(r.style.background).toBe(''));
    });

    test('a selectedId that matches no doc highlights nothing', async () => {
        await setup('missing');
        expect(rowOf('Alpha doc').style.background).toBe('');
        expect(rowOf('Bravo doc').style.background).toBe('');
    });

    test('the row gap stays space2 on both selected and unselected rows', async () => {
        await setup('a');
        expect(rowOf('Alpha doc').style.gap).toBe(sp.space2);
        expect(rowOf('Bravo doc').style.gap).toBe(sp.space2);
    });
});

describe('theme: nav text follows the sidebar', () => {
    const SCSS = fs.readFileSync(path.resolve(__dirname, '../../../channels/src/sass/base/_sp_tokens.scss'), 'utf8');
    const decls = (name: string) => [...SCSS.matchAll(new RegExp(`${name}\\s*:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim());

    test('sp.navText is var(--sp-nav-text)', () => {
        expect(sp.navText).toBe('var(--sp-nav-text)');
    });

    test('--sp-nav-text resolves through --sp-nav-text-rgb to --sidebar-text-rgb, never the centre channel', () => {
        const text = decls('--sp-nav-text');
        expect(text.length).toBeGreaterThan(0);
        text.forEach((v) => expect(v).toBe('rgb(var(--sp-nav-text-rgb))'));
        const rgb = decls('--sp-nav-text-rgb');
        expect(rgb.length).toBeGreaterThan(0);
        rgb.forEach((v) => {
            expect(v).toBe('var(--sidebar-text-rgb)');
            expect(v).not.toMatch(/center-channel/);
        });
    });

    test('--sp-nav-bg and --sp-nav-hover are sidebar based', () => {
        decls('--sp-nav-bg').forEach((v) => expect(v).toBe('var(--sidebar-bg)'));
        decls('--sp-nav-hover').forEach((v) => expect(v).toMatch(/--sp-nav-text-rgb/));
    });
});
