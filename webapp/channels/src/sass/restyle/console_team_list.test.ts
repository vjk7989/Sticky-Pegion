// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import path from 'node:path';

import {Preferences} from 'mattermost-redux/constants';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.8.2: System Console Team Membership list on tokens (ADR-053).
const srcDir = path.resolve(__dirname, '../..');
const listDir = path.join(srcDir, 'components', 'admin_console', 'system_user_detail', 'team_list');
const list = compileScss(path.join(listDir, 'abstract_list.scss'));
const row = compileScss(path.join(listDir, 'team_row.scss'));
const tokens = compileScss(path.join(srcDir, 'sass', 'base', '_sp_tokens.scss'));

const val = (css: string, selector: string, prop: string) => declsFor(css, selector).find((d) => d.prop === prop)?.value;

type RGB = [number, number, number];
const hexRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const over = (fg: RGB, a: number, bg: RGB): RGB => fg.map((c, i) => (c * a) + (bg[i] * (1 - a))) as RGB;
function lum(rgb: RGB) {
    const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}
function contrast(a: RGB, b: RGB) {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}
const caption = Number((/rgba?\(var\(--sp-text-base-rgb\)(?:,\s*([\d.]+))?\)/).exec(val(tokens, ':root', '--sp-text-caption') ?? '')?.[1] ?? 1);
const dangerHex = (mode: string) => declsFor(tokens, `html[data-sp-theme=${mode}]`).find((d) => d.prop === '--sp-danger-text')!.value;

describe('team list literals', () => {
    test.each([['abstract_list', list], ['team_row', row]])('%s has no literal colours', (_n, css) => {
        const all = [...css.matchAll(/([a-z-]+):\s*([^;{}]+);/g)].map((m) => ({prop: m[1], value: m[2]}));
        expect(tokenViolations(all)).toEqual([]);
        expect(css).not.toMatch(/rgba?\(\s*0/);
    });
});

describe('team list tokens', () => {
    test.each([
        ['.AbstractList .AbstractList__header', 'border-bottom', 'solid 1px var(--sp-divider)'],
        ['.AbstractList .AbstractList__body', 'background', 'var(--sp-panel-bg)'],
        ['.AbstractList .AbstractList__body .AbstractList__empty', 'background', 'transparent'],
        ['.AbstractList .AbstractList__body .AbstractList__empty', 'color', 'var(--sp-text-secondary)'],
        ['.AbstractList .AbstractList__footer', 'border-top', 'solid 1px var(--sp-divider)'],
        ['.AbstractList .AbstractList__footer', 'background', 'var(--sp-panel-bg)'],
        ['.AbstractList .AbstractList__footer .btn-tertiary', 'color', 'var(--sp-text-secondary)'],
        ['.AbstractList .AbstractList__footer .counter', 'color', 'var(--sp-text-secondary)'],
    ])('%s %s', (sel, prop, want) => {
        expect(val(list, sel, prop)).toBe(want);
    });

    test.each([
        ['.TeamRow:nth-child(odd)', 'background', 'transparent'],
        ['.TeamRow__row .TeamRow__description > a', 'color', 'var(--sp-text-caption)'],
        ['.TeamRow__row .TeamRow__description > a:hover', 'background-color', 'var(--sp-hover)'],
        ['.TeamRow__row .TeamRow__description > a.warning', 'color', 'var(--sp-danger-text)'],
    ])('%s %s', (sel, prop, want) => {
        expect(val(row, sel, prop)).toBe(want);
    });
});

describe('team list contrast', () => {
    test.each([['sticky_pigeon_light', 'light'], ['sticky_pigeon_dark', 'dark']] as const)('%s', (name, mode) => {
        const t = Preferences.THEMES[name];
        const bg = hexRgb(t.centerChannelBg);
        expect(contrast(over(hexRgb(t.centerChannelColor), caption, bg), bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(hexRgb(dangerHex(mode)), bg)).toBeGreaterThanOrEqual(4.5);
    });
});
