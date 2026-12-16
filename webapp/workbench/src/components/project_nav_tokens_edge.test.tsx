// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.5: project_nav uses the sidebar tokens (navBg, navText, navHover, navActive).

import fs from 'fs';
import path from 'path';

import {render, screen} from '@testing-library/react';
import React from 'react';

import ProjectNav from './project_nav';

import {resetState} from '../store';
import {sp} from '../style_tokens';
import type {Project} from '../types';

const SCSS = fs.readFileSync(path.resolve(__dirname, '../../../channels/src/sass/base/_sp_tokens.scss'), 'utf8');

const proj = (id: string, identifier: string, name: string): Project => ({id, team_id: 't', identifier, name, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const projects = [proj('a', 'AAA', 'Alpha'), proj('b', 'BBB', 'Beta')];

const nav = (selectedId: string | null, onNew?: () => void) => (
    <ProjectNav
        projects={projects}
        selectedId={selectedId}
        onSelect={jest.fn()}
        onNew={onNew}
    />
);

const item = (name: string) => screen.getByText(name).closest('button') as HTMLElement;

beforeEach(() => {
    resetState();
});

describe('nav container', () => {
    test('background is navBg and text is navText, padding space12 0', () => {
        render(nav('a'));
        const n = screen.getByRole('navigation', {name: 'Projects'});
        expect(n.style.background).toBe(sp.navBg);
        expect(n.style.color).toBe(sp.navText);
        expect(n.style.padding).toBe(`${sp.space12} 0`);
        expect(n.style.width).toBe(sp.navigatorWidth);
    });

    test('heading padding uses space16 and space8', () => {
        render(nav('a'));
        expect(screen.getByText('Projects').style.padding).toBe(`0 ${sp.space16} ${sp.space8}`);
    });
});

describe('items', () => {
    test('active item: navSelected background, navActive left border colour, aria-current page', () => {
        render(nav('a'));
        const a = item('Alpha');
        expect(a.getAttribute('aria-current')).toBe('page');
        expect(a.style.background).toBe(sp.navSelected);
        expect(a.style.borderLeftColor).toBe(sp.navActive);
        expect(a.style.gap).toBe(sp.space8);
        expect(a.style.padding).toBe(`${sp.space6} ${sp.space16}`);
    });

    test('inactive item: transparent background and transparent left border, no aria-current', () => {
        render(nav('a'));
        const b = item('Beta');
        expect(b.getAttribute('aria-current')).toBeNull();
        expect(b.style.background).toBe('transparent');
        expect(b.style.borderLeftColor).toBe('transparent');
    });

    test('no selection (null): every item is inactive', () => {
        render(nav(null));
        for (const name of ['Alpha', 'Beta']) {
            expect(item(name).style.borderLeftColor).toBe('transparent');
            expect(item(name).style.background).toBe('transparent');
        }
    });

    test('an unknown selectedId marks nothing active', () => {
        render(nav('zz'));
        expect(screen.queryAllByRole('button').filter((b) => b.getAttribute('aria-current') === 'page')).toHaveLength(0);
    });

    test('the merged item style keeps the longhand borderLeftColor after the borderLeft shorthand', () => {
        render(nav('a'));
        const style = item('Alpha').getAttribute('style') ?? '';
        expect(style.indexOf('border-left-color')).toBeGreaterThan(style.indexOf('border-left:'));
    });

    test('badge: fontSize11, radius4, navHover background, padding 1px space6', () => {
        render(nav('a'));
        const badge = screen.getByText('AAA');
        expect(badge.style.fontSize).toBe(sp.fontSize11);
        expect(badge.style.borderRadius).toBe(sp.radius4);
        expect(badge.style.background).toBe(sp.navHover);
        expect(badge.style.padding).toBe(`1px ${sp.space6}`);
    });

    test('manage button padding uses space4 and space12', () => {
        render(nav('a'));
        const m = screen.getByRole('button', {name: 'Manage labels, milestones and components for Alpha'});
        expect(m.style.padding).toBe(`${sp.space4} ${sp.space12}`);
    });

    test('New project button: navHover border, radius4, space margins; absent without onNew', () => {
        const {unmount} = render(nav('a', jest.fn()));
        const b = screen.getByRole('button', {name: 'New project'});
        expect(b.style.border).toBe(`1px solid ${sp.navHover}`);
        expect(b.style.borderRadius).toBe(sp.radius4);
        expect(b.style.margin).toBe(`${sp.space8} ${sp.space16} 0`);
        unmount();
        render(nav('a'));
        expect(screen.queryByRole('button', {name: 'New project'})).toBeNull();
    });
});

describe('toggling the active item', () => {
    test('moves the navActive border and logs no shorthand/longhand React warning', () => {
        const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const {rerender} = render(nav('a'));
            rerender(nav('b'));
            expect(item('Alpha').style.borderLeftColor).toBe('transparent');
            expect(item('Beta').style.borderLeftColor).toBe(sp.navActive);
            rerender(nav(null));
            rerender(nav('a'));
            expect(item('Alpha').style.borderLeftColor).toBe(sp.navActive);
            const warned = spy.mock.calls.filter((c) => String(c[0]).includes('style property during rerender'));
            expect(warned).toEqual([]);
        } finally {
            spy.mockRestore();
        }
    });
});

describe('warning guard', () => {
    test('this React build does log the shorthand/longhand rerender warning (so the check above is not vacuous)', () => {
        const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const Box = ({on}: {on: boolean}) => <div style={on ? {border: '1px solid red', borderLeftColor: 'blue'} : {border: '1px solid red'}}/>;
            const {rerender} = render(<Box on={true}/>);
            rerender(<Box on={false}/>);
            const warned = spy.mock.calls.filter((c) => String(c[0]).includes('style property during rerender'));
            expect(warned.length).toBeGreaterThan(0);
        } finally {
            spy.mockRestore();
        }
    });
});

describe('theme: nav text follows the sidebar', () => {
    test('sp.navText is var(--sp-nav-text) and navActive is var(--sp-nav-active)', () => {
        expect(sp.navText).toBe('var(--sp-nav-text)');
        expect(sp.navActive).toBe('var(--sp-nav-active)');
        expect(sp.navBg).toBe('var(--sp-nav-bg)');
        expect(sp.navHover).toBe('var(--sp-nav-hover)');
    });

    test('--sp-nav-text derives from --sidebar-text-rgb wherever it is declared', () => {
        const text = [...SCSS.matchAll(/--sp-nav-text\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
        const rgb = [...SCSS.matchAll(/--sp-nav-text-rgb\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
        expect(text.length).toBeGreaterThan(0);
        expect(rgb.length).toBeGreaterThan(0);
        for (const v of text) {
            expect(v).toBe('rgb(var(--sp-nav-text-rgb))');
        }
        for (const v of rgb) {
            expect(v).toBe('var(--sidebar-text-rgb)');
        }
    });

    test('--sp-nav-active maps to the sidebar active border wherever it is declared', () => {
        const active = [...SCSS.matchAll(/--sp-nav-active\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
        expect(active.length).toBeGreaterThan(0);
        for (const v of active) {
            expect(v).toBe('var(--sidebar-text-active-border)');
        }
    });
});
