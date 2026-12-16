// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import Preferences from 'mattermost-redux/constants/preferences';

import {compileScss, declsFor} from './sp_scss_test_utils';

// 3b.7.20 + 3b.7.33 (ADR-053): sidebar text reaches 4.5:1 on both built-in themes; the Drafts badge beats the mention badge.

const srcDir = path.resolve(__dirname, '../..');
const sidebarFile = path.join(srcDir, 'sass', 'layout', '_sidebar-left.scss');
const draftsFile = path.join(srcDir, 'components', 'drafts', 'drafts_link', 'drafts_link.scss');
const sidebarRaw = fs.readFileSync(sidebarFile, 'utf8');
const sidebarCss = compileScss(sidebarFile);
const draftsCss = compileScss(draftsFile);

const ALPHA = 0.72;

function rgb(hex: string): number[] {
    const c = hex.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(c.substring(i, i + 2), 16));
}

function luminance(c: number[]): number {
    const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: number[], b: number[]): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

function over(fg: number[], alpha: number, bg: number[]): number[] {
    return fg.map((v, i) => (alpha * v) + ((1 - alpha) * bg[i]));
}

// CSS specificity as [ids, classes/attrs/pseudo-classes, elements]; :not() counts its argument.
function specificity(selector: string): number[] {
    let s = selector;
    const spec = [0, 0, 0];
    s = s.replace(/:not\(([^)]*)\)/g, (_, inner: string) => ` ${inner}`);
    spec[0] = (s.match(/#[\w-]+/g) || []).length;
    spec[1] = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) || []).length;
    spec[2] = (s.match(/(^|[\s>+~])[a-z][\w-]*/gi) || []).length;
    return spec;
}

function cmp(a: number[], b: number[]): number {
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i] - b[i];
        }
    }
    return 0;
}

const themes = Object.entries(Preferences.THEMES).filter(([k]) => k.startsWith('sticky_pigeon'));

describe('sidebar text contrast (V1-4, V1-5)', () => {
    test('there are two built-in themes to check', () => {
        expect(themes).toHaveLength(2);
    });

    test.each(themes)('%s: text at the chosen alpha reaches 4.5:1 on the nav background', (_, theme) => {
        const bg = rgb(theme.sidebarBg);
        expect(contrast(over(rgb(theme.sidebarText), ALPHA, bg), bg)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(themes)('%s: category headers at 0.72 beat the old 0.5', (_, theme) => {
        const bg = rgb(theme.sidebarBg);
        const text = rgb(theme.sidebarText);
        expect(contrast(over(text, ALPHA, bg), bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(over(text, 0.5, bg), bg)).toBeLessThan(4.5);
    });

    test('category header buttons use rgba(var(--sp-nav-text-rgb), 0.72)', () => {
        const raw = sidebarRaw.split('\n');
        expect(raw[561]).toContain('color: rgba(var(--sp-nav-text-rgb), 0.72); // ADR-053');
        expect(raw[655]).toContain('color: rgba(var(--sp-nav-text-rgb), 0.72); // ADR-053');
    });

    test('unselected row text (invite/add-channel button and .SidebarChannel) is 0.72, full alpha stays for unread', () => {
        expect(sidebarRaw).not.toMatch(/\.SidebarChannel \{[^}]*color: rgba\(var\(--sidebar-text-rgb\), 0\.64\)/);
        expect(sidebarRaw).toMatch(/&__inviteMembersLhsButton,[\s\S]*?color: rgba\(var\(--sidebar-text-rgb\), 0\.72\); \/\/ ADR-053/);
        expect(sidebarRaw).toContain('color: var(--sidebar-unread-text);');
    });
});

describe('Drafts badge (V1-3)', () => {
    const DRAFTS = '#SidebarContainer .SidebarDrafts .SidebarLink .badge.badge:not(.urgent)';
    const MENTION = '#SidebarContainer .SidebarChannel .SidebarLink .badge:not(.urgent)';

    test('specificity of the drafts rule beats the _sidebar-left badge rule', () => {
        expect(specificity(MENTION)).toEqual([1, 4, 0]);
        expect(cmp(specificity(DRAFTS), specificity(MENTION))).toBeGreaterThan(0);
    });

    test('the compiled mention-badge rule still has that selector and the drafts one exists', () => {
        expect(declsFor(sidebarCss, MENTION).find((d) => d.prop === 'background')?.value).toBe('var(--mention-bg)');
        expect(declsFor(draftsCss, DRAFTS).length).toBeGreaterThan(0);
    });

    test('drafts badge declarations', () => {
        const byProp = Object.fromEntries(declsFor(draftsCss, DRAFTS).map((d) => [d.prop, d.value]));
        expect(byProp).toMatchObject({
            background: 'transparent',
            color: 'rgba(var(--sp-nav-text-rgb), 0.72)',
            display: 'inline-flex',
            'align-items': 'center',
            gap: 'var(--sp-space-4)',
        });
    });

    test('drafts colour declarations are marked ADR-053 and use no literal colours', () => {
        const raw = fs.readFileSync(draftsFile, 'utf8');
        for (const needle of ['background: transparent;', 'color: rgba(var(--sp-nav-text-rgb), 0.72);', 'gap: var(--sp-space-4);']) {
            expect(raw.split('\n').find((l) => l.includes(needle))).toContain('// ADR-053');
        }
        expect(declsFor(draftsCss, DRAFTS).map((d) => d.value).join(' ')).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    });
});
