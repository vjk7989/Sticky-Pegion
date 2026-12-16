// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.4: the five docs files take colours, spaces, radii and font sizes from `sp`.
// Static scan over all five, plus the DocsMain root and its "Create a teamspace" button.

import fs from 'fs';
import path from 'path';

import {act, render, screen} from '@testing-library/react';
import React from 'react';

import DocsMain from './docs_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetDocs} from '../docs_store';
import {sp} from '../style_tokens';

jest.mock('./doc_editor', () => ({__esModule: true, default: () => null}));
jest.mock('./doc_aside', () => ({__esModule: true, default: () => null}));
jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTeamDocs: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const FILES = ['docs_main', 'docs_nav', 'doc_aside', 'doc_editor', 'backlinks'];
const source = (f: string) => fs.readFileSync(path.join(__dirname, `${f}.tsx`), 'utf8');

// Drops // and /* */ comments so a legacy name in a comment does not count.
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/([^:'"`])\/\/[^\n'"`]*$/gm, '$1');

describe('static scan of the five docs files', () => {
    test.each(FILES)('%s imports sp from ../style_tokens', (f) => {
        expect(source(f)).toMatch(/^import \{sp\} from '\.\.\/style_tokens';$/m);
    });

    test.each(FILES)('%s has no var(--, rgba( or hex colour literal', (f) => {
        const c = code(source(f));
        expect(c.match(/var\(--[\w-]*/g) ?? []).toEqual([]);
        expect(c.match(/rgba?\(/g) ?? []).toEqual([]);
        expect(c.match(/#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3}(?:[0-9a-fA-F]{2})?)?\b/g) ?? []).toEqual([]);
    });

    test.each(FILES)('%s uses only sp keys that exist', (f) => {
        const used = [...source(f).matchAll(/\bsp\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((k) => !(k in sp))).toEqual([]);
    });

    test.each(FILES)('%s names no legacy theme var even without var() (e.g. a bare --center-channel-bg)', (f) => {
        const c = code(source(f));
        expect(c.match(/--(center-channel|sidebar|button|link-color|error-text|away-indicator)[\w-]*/g) ?? []).toEqual([]);
    });

    // Report only: numeric literals kept where an sp key with that value exists.
    test('reports numeric space/radius/font-size literals that bypass an existing sp key', () => {
        const space = new Set(Object.keys(sp).filter((k) => k.startsWith('space')).map((k) => k.slice(5)));
        const radius = new Set(Object.keys(sp).filter((k) => k.startsWith('radius')).map((k) => k.slice(6)));
        const font = new Set(Object.keys(sp).filter((k) => k.startsWith('fontSize')).map((k) => k.slice(8)));
        const found: string[] = [];
        for (const f of FILES) {
            source(f).split('\n').forEach((line, i) => {
                for (const m of line.matchAll(/\b(padding\w*|margin\w*|gap|borderRadius|fontSize)\s*:\s*(\d+)\b/g)) {
                    const n = m[2];
                    let set = space;
                    if (m[1] === 'fontSize') {
                        set = font;
                    } else if (m[1] === 'borderRadius') {
                        set = radius;
                    }
                    if (n !== '0' && set.has(n)) {
                        found.push(`${f}.tsx:${i + 1} ${m[1]}: ${n}`);
                    }
                }
                for (const m of line.matchAll(/(\d+)px/g)) {
                    if (space.has(m[1]) || radius.has(m[1])) {
                        found.push(`${f}.tsx:${i + 1} ${m[0]} in "${line.trim().slice(0, 90)}"`);
                    }
                }
            });
        }
        console.info(`[3b.5.4 report] numeric literals kept with an sp equivalent (${found.length}):\n${found.join('\n')}`);
        expect(Array.isArray(found)).toBe(true);
    });
});

describe('DocsMain rendered styles', () => {
    const listeners = new Set<() => void>();
    const STATE = {entities: {teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}}, users: {currentUserId: 'me'}}}; // stable, as the host store gives
    beforeEach(() => {
        jest.resetAllMocks();
        resetDocs();
        localStorage.clear();
        window.history.pushState({}, '', '/loft/docs');
        setHostStore({
            getState: () => STATE,
            subscribe: (l) => {
                listeners.add(l);
                return () => listeners.delete(l);
            },
        });
    });
    afterEach(() => {
        setHostStore(null);
        window.history.pushState({}, '', '/');
    });

    async function mount() {
        mocked.listTeamDocs.mockResolvedValue({teamspaces: [], docs: [], starred: []});
        const r = render(<DocsMain/>);
        await act(async () => {
            for (let i = 0; i < 6; i++) {
                await Promise.resolve(); // eslint-disable-line no-await-in-loop
            }
        });
        return r;
    }

    test('the root is transparent with an 8px gap and content text', async () => {
        const {container} = await mount();
        const root = container.firstElementChild as HTMLElement;
        expect(root.style.background).toBe('transparent');
        expect(root.style.gap).toBe(sp.space8);
        expect(root.style.color).toBe(sp.text);
    });

    test('the main area pads with space24', async () => {
        await mount();
        expect((screen.getByRole('main') as HTMLElement).style.padding).toBe(sp.space24);
    });

    test('"Create a teamspace" is a primary button: primary fill, primaryText, radius4, top margin space12', async () => {
        await mount();
        const b = screen.getByRole('button', {name: 'Create a teamspace'});
        expect(b.style.background).toBe(sp.primary);
        expect(b.style.color).toBe(sp.primaryText);
        expect(b.style.borderRadius).toBe(sp.radius4);
        expect(b.style.marginTop).toBe(sp.space12);
    });
});
