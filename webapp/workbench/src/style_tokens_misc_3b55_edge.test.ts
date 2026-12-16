// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.5: static scan of the five migrated components and the three new tokens.

import fs from 'fs';
import path from 'path';

import {sp} from './style_tokens';

const COMPONENTS = ['doc_link_picker', 'inbox_main', 'create_project_modal', 'filter_bar', 'project_nav'];
const SCSS = fs.readFileSync(path.resolve(__dirname, '../../channels/src/sass/base/_sp_tokens.scss'), 'utf8');
const THEMES = ['light', 'dark', 'custom-light', 'custom-dark'];

// Drop // and /* */ comments so a note that names a legacy var does not count as a use.
const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
const source = (name: string) => stripComments(fs.readFileSync(path.join(__dirname, 'components', `${name}.tsx`), 'utf8'));

function declarations(): {shared: Set<string>; themes: Record<string, Set<string>>} {
    const shared = new Set<string>();
    const themes: Record<string, Set<string>> = {};
    for (const m of SCSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = m[1].replace(/\/\/[^\n]*/g, '').trim();
        const names = new Set([...m[2].matchAll(/(--sp-[a-z0-9-]+)\s*:/g)].map((d) => d[1]));
        const theme = (/data-sp-theme="([a-z-]+)"/).exec(selector);
        if (theme) {
            themes[theme[1]] = names;
        } else if (selector === ':root') {
            names.forEach((n) => shared.add(n));
        }
    }
    return {shared, themes};
}

describe.each(COMPONENTS)('%s', (name) => {
    const text = source(name);

    test('imports sp from ../style_tokens', () => {
        expect(text).toMatch(/import \{sp\} from '\.\.\/style_tokens';/);
    });

    test('no var(--, rgb(a)( or hex colour literal is left', () => {
        expect(text.match(/var\(--[a-z0-9-]+\)?/g)).toBeNull();
        expect(text.match(/rgba?\(/g)).toBeNull();
        expect(text.match(/['"`][^'"`\n]*#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
    });

    test('every sp.<key> used exists on sp', () => {
        const used = [...new Set([...text.matchAll(/\bsp\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))];
        expect(used.length).toBeGreaterThan(0);
        for (const key of used) {
            expect({key, exists: Object.hasOwn(sp, key)}).toEqual({key, exists: true});
        }
    });

    test('no bare number for a space, radius or font size that has an sp key', () => {
        const scale: Record<string, string> = {padding: 'space', margin: 'space', gap: 'space', borderRadius: 'radius', fontSize: 'fontSize'};
        for (const m of text.matchAll(/\b(padding\w*|margin\w*|gap|borderRadius|fontSize)\s*:\s*(\d+)\b/g)) {
            const prop = (/^(padding|margin)/).exec(m[1])?.[1] ?? m[1];
            const key = `${scale[prop]}${m[2]}`;
            expect({literal: m[0], hasKey: Object.hasOwn(sp, key)}).toEqual({literal: m[0], hasKey: false});
        }
    });

    test('every px literal in a string is one with no sp key (1px border/badge, 3px rail, 10px)', () => {
        const px = [...text.matchAll(/(\d+)px/g)].map((m) => Number(m[1]));
        for (const n of px) {
            expect({n, allowed: [1, 3, 10].includes(n)}).toEqual({n, allowed: true});
        }
    });

    test('no fontSize is a raw string literal', () => {
        expect(text.match(/fontSize\s*:\s*['"`]\d/g)).toBeNull();
    });
});

describe('scan guards', () => {
    test('the comment stripper keeps code and drops comments', () => {
        expect(stripComments("a // var(--x)\nb: 'http://x'")).toBe("a \nb: 'http://x'");
        expect(stripComments('/* rgba( */c')).toBe('c');
    });

    test('the literal matchers catch the shapes they guard against', () => {
        expect("color: 'var(--error-text)'".match(/var\(--[a-z0-9-]+\)?/g)).not.toBeNull();
        expect("color: '#ffffff'".match(/['"`][^'"`\n]*#[0-9a-fA-F]{3,8}\b/g)).not.toBeNull();
        expect('rgba(var(--x-rgb), 0.2)'.match(/rgba?\(/g)).not.toBeNull();
    });
});

describe('new tokens', () => {
    const {shared, themes} = declarations();

    test('the SCSS parser found the shared block and all 4 theme blocks', () => {
        expect(shared.size).toBeGreaterThan(0);
        for (const t of THEMES) {
            expect(themes[t]?.size ?? 0).toBeGreaterThan(0);
        }
    });

    test.each([
        ['shadowPopup', '--sp-shadow-popup'],
        ['shadowModal', '--sp-shadow-modal'],
        ['overlay', '--sp-modal-overlay'],
    ] as const)('%s -> var(%s), declared in shared :root or in all 4 themes', (key, token) => {
        expect(sp[key]).toBe(`var(${token})`);
        const inShared = shared.has(token);
        const inAll = THEMES.every((t) => themes[t]?.has(token));
        expect({token, declared: inShared || inAll}).toEqual({token, declared: true});
    });

    test('the token name is matched exactly, not as a prefix (--sp-shadow-popover is not --sp-shadow-popup)', () => {
        expect(shared.has('--sp-shadow-pop')).toBe(false);
    });
});
