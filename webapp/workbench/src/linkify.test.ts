// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import {ISSUE_KEY_RE, linkifyIssueKeys} from './linkify';
import {resetState} from './store';
import type {Project} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    listProjects: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const ids = new Set(['TSK', 'AB']);
const lk = (m: string, team = 'loft') => linkifyIssueKeys(m, ids, team);
const link = (key: string, team = 'loft') => `[${key}](/${team}/tracker?issue=${key})`;

describe('linkifyIssueKeys', () => {
    test('links known identifiers only', () => {
        expect(lk('see TSK-2 now')).toBe(`see ${link('TSK-2')} now`);
        expect(lk('see NOPE-2')).toBe('see NOPE-2');
        expect(lk('UTF-8 and ISO-8601')).toBe('UTF-8 and ISO-8601');
        expect(linkifyIssueKeys('UTF-8', new Set(['UTF']), 'loft')).toBe(link('UTF-8'));
    });

    test('multiple keys, start, end, punctuation', () => {
        expect(lk('TSK-1, TSK-22 and (AB-3).')).toBe(`${link('TSK-1')}, ${link('TSK-22')} and (${link('AB-3')}).`);
        expect(lk('TSK-1')).toBe(link('TSK-1'));
        expect(lk('done: TSK-9!')).toBe(`done: ${link('TSK-9')}!`);
    });

    test('shape rules: lowercase, leading zero, too long, glued characters', () => {
        for (const m of ['tsk-2', 'TSK-0', 'TSK-02', 'TSK-', 'T-2', 'TSKTSK-2', 'TSK-1234567890123456789', 'xTSK-2', 'TSK-2x', '_TSK-2', 'TSK-2_', 'é TSK-2é', '1TSK-2', 'TSK-2-3', '-TSK-2', 'ÀTSK-2']) {
            expect(lk(m)).toBe(m);
        }
        expect(lk('é TSK-2 é')).toBe(`é ${link('TSK-2')} é`);
        expect(lk('TSK-123456789012345678')).toBe(link('TSK-123456789012345678'));
    });

    test('leaves fenced code untouched, until the closing fence only', () => {
        expect(lk('TSK-1\n```\nTSK-2\n```\nTSK-3')).toBe(`${link('TSK-1')}\n\`\`\`\nTSK-2\n\`\`\`\n${link('TSK-3')}`);
        expect(lk('~~~js\nTSK-2\n~~~\nTSK-3')).toBe(`~~~js\nTSK-2\n~~~\n${link('TSK-3')}`);
        expect(lk('````\n```\nTSK-2\n```\nTSK-4\n````\nTSK-5')).toBe(`\`\`\`\`\n\`\`\`\nTSK-2\n\`\`\`\nTSK-4\n\`\`\`\`\n${link('TSK-5')}`);
        expect(lk('```\nTSK-2 never closed')).toBe('```\nTSK-2 never closed');
    });

    test('leaves inline code, links, images, autolinks, URLs, mentions untouched', () => {
        for (const m of ['`TSK-2`', '``a TSK-2 b``', '[TSK-2](http://x.test/TSK-2)', '[see TSK-2 here](/a)', '![TSK-2](http://x.test/a.png)', '[TSK-2]', '[ref][TSK-2]', '<https://x.test/TSK-2>', 'https://x.test/TSK-2', 'http://x.test/a?k=TSK-2', 'www.x.test/TSK-2', '@TSK-2', 'hi @ab-12 there']) {
            expect(lk(m)).toBe(m);
        }
        expect(lk('`x` TSK-2 `y`')).toBe(`\`x\` ${link('TSK-2')} \`y\``);
        expect(lk('[a](b) TSK-2')).toBe(`[a](b) ${link('TSK-2')}`);
    });

    test('team names are URL-encoded', () => {
        expect(lk('TSK-2', 'my team/ü&')).toBe(`[TSK-2](/${encodeURIComponent('my team/ü&')}/tracker?issue=TSK-2)`);
    });

    test('is idempotent', () => {
        const once = lk('TSK-1 and `TSK-2` and TSK-3.');
        expect(lk(once)).toBe(once);
    });

    test('empty message and empty identifiers', () => {
        expect(lk('')).toBe('');
        expect(linkifyIssueKeys('TSK-2', new Set(), 'loft')).toBe('TSK-2');
    });

    test('ISSUE_KEY_RE matches the key shape', () => {
        expect(ISSUE_KEY_RE.test('TSK-2')).toBe(true);
        expect(ISSUE_KEY_RE.test('tsk-2')).toBe(false);
    });
});

describe('message hook', () => {
    type Hook = (post: unknown, message: string) => string;
    const proj = (id: string, team: string, identifier: string): Project => ({id, team_id: team, identifier, name: id, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});

    function setup(teamState: unknown = {currentTeamId: 't', teams: {t: {name: 'loft'}, u: {name: 'other'}}}) {
        let hook: Hook | undefined;
        const registerMessageWillFormatHook = jest.fn((h: Hook) => {
            hook = h;
        });
        const registry = {registerProduct: jest.fn(), registerMessageWillFormatHook};
        const host = {getState: () => ({entities: {teams: teamState}}), subscribe: () => () => {}};
        (window as unknown as {registerPlugin: unknown}).registerPlugin = (_id: string, plugin: {initialize(r: unknown, s: unknown): void}) => plugin.initialize(registry, host);
        let isolatedStore: typeof import('./store') | undefined;
        jest.isolateModules(() => {
            require('./index');
            isolatedStore = require('./store');
        });
        return {hook: hook as Hook, registry, isolatedStore: isolatedStore as typeof import('./store')};
    }

    beforeEach(() => {
        jest.resetAllMocks();
        resetState();
    });

    test('loads the team projects once and returns the message unchanged while loading', async () => {
        mocked.listProjects.mockResolvedValue([proj('p', 't', 'TSK')]);
        const {hook} = setup();
        expect(hook({}, 'see TSK-2')).toBe('see TSK-2');
        expect(hook({}, 'see TSK-2')).toBe('see TSK-2');
        expect(mocked.listProjects).toHaveBeenCalledTimes(1);
        expect(mocked.listProjects).toHaveBeenCalledWith('t');
        await new Promise((r) => setTimeout(r));
    });

    test('links known identifiers of the current team once projects are loaded', () => {
        const {hook, isolatedStore} = setup();
        isolatedStore.dispatch({type: 'projectsLoaded', projects: [proj('p', 't', 'TSK'), proj('q', 'u', 'OTH')]});
        expect(hook({}, 'TSK-2 OTH-3')).toBe('[TSK-2](/loft/tracker?issue=TSK-2) OTH-3');
        expect(mocked.listProjects).not.toHaveBeenCalled();
    });

    test('a throwing host store returns the message', () => {
        const {hook} = setup({get currentTeamId(): string {
            throw new Error('boom');
        }});
        expect(hook({}, 'TSK-2')).toBe('TSK-2');
    });

    test('hook is registered once and survives a missing team or a throwing store', () => {
        const noTeam = setup({});
        expect(noTeam.hook({}, 'TSK-2')).toBe('TSK-2');
        expect(mocked.listProjects).not.toHaveBeenCalled();
        const broken = setup(null);
        expect(broken.hook({}, 'TSK-2')).toBe('TSK-2');
    });

    test('a registry without the hook API initializes fine', () => {
        let plugin: {initialize(r: unknown, s?: unknown): void} | undefined;
        (window as unknown as {registerPlugin: unknown}).registerPlugin = (_id: string, p: typeof plugin) => {
            plugin = p;
        };
        jest.isolateModules(() => {
            require('./index');
        });
        expect(() => plugin?.initialize({registerProduct: jest.fn()})).not.toThrow();
    });
});
