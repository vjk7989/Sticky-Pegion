// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {linkifyIssueKeys} from './linkify';
import type {Project} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    listProjects: jest.fn(),
}));

const ids = new Set(['TSK', 'AB']);
const lk = (m: string, team = 'loft') => linkifyIssueKeys(m, ids, team);
const link = (key: string, team = 'loft') => `[${key}](/${team}/tracker?issue=${key})`;

describe('linkifyIssueKeys edge cases', () => {
    describe('markdown contexts that should link', () => {
        test('table cell', () => {
            expect(lk('| a | b |\n|---|---|\n| TSK-1 | x |')).toBe(`| a | b |\n|---|---|\n| ${link('TSK-1')} | x |`);
            expect(lk('|TSK-1|')).toBe(`|${link('TSK-1')}|`);
        });

        test('blockquote, nested blockquote', () => {
            expect(lk('> TSK-1')).toBe(`> ${link('TSK-1')}`);
            expect(lk('>> TSK-1')).toBe(`>> ${link('TSK-1')}`);
        });

        test('headings', () => {
            expect(lk('# TSK-1')).toBe(`# ${link('TSK-1')}`);
            expect(lk('### Fix TSK-1 now')).toBe(`### Fix ${link('TSK-1')} now`);
        });

        test('asterisk emphasis and strong', () => {
            expect(lk('*TSK-1*')).toBe(`*${link('TSK-1')}*`);
            expect(lk('**TSK-1**')).toBe(`**${link('TSK-1')}**`);
            expect(lk('***TSK-1***')).toBe(`***${link('TSK-1')}***`);
        });

        test('strikethrough', () => {
            expect(lk('~~TSK-1~~')).toBe(`~~${link('TSK-1')}~~`);
        });

        test('list items', () => {
            expect(lk('- TSK-1\n* TSK-2\n1. AB-3')).toBe(`- ${link('TSK-1')}\n* ${link('TSK-2')}\n1. ${link('AB-3')}`);
        });

        test.each(['.', ',', ':', ')', '?', '!', ';', '"', '\''])('key followed by %p', (p) => {
            expect(lk(`TSK-1${p}`)).toBe(`${link('TSK-1')}${p}`);
        });

        test('parentheses, quotes, brackets-free surroundings', () => {
            expect(lk('(TSK-1)')).toBe(`(${link('TSK-1')})`);
            expect(lk('"TSK-1"')).toBe(`"${link('TSK-1')}"`);
            expect(lk('TSK-1/TSK-2')).toBe(`${link('TSK-1')}/${link('TSK-2')}`);
        });

        test('emoji-like colons: :TSK-1: links (emoji names are lowercase, no clash)', () => {
            expect(lk(':TSK-1:')).toBe(`:${link('TSK-1')}:`);
        });

        test('unclosed inline backtick does not protect (CommonMark renders the backtick literally)', () => {
            expect(lk('`TSK-1')).toBe(`\`${link('TSK-1')}`);
            expect(lk('a `` TSK-1')).toBe(`a \`\` ${link('TSK-1')}`);
        });

        test('single backtick closed later by a lone backtick is a code span (CommonMark) and stays untouched', () => {
            expect(lk('a ` TSK-1 and ``b`')).toBe('a ` TSK-1 and ``b`');
        });

        test('inline-code rule spans blank lines: key between paragraphs stays unlinked (FINDING, minor: under-linking, CommonMark code spans end at a paragraph break)', () => {
            expect(lk('a `x\n\nTSK-1\n\ny` b')).toBe('a `x\n\nTSK-1\n\ny` b');
        });

        test('whitespace boundaries: tab, newline, NBSP', () => {
            expect(lk('a\tTSK-1\n')).toBe(`a\t${link('TSK-1')}\n`);
            const nb = String.fromCharCode(0xa0);
            expect(lk(`a${nb}TSK-1${nb}b`)).toBe(`a${nb}${link('TSK-1')}${nb}b`);
        });
    });

    describe('contexts that must stay untouched', () => {
        test('underscore emphasis _TSK-1_ / __TSK-1__ is blocked by the adjacency rule (FINDING: underscore italics never link)', () => {
            expect(lk('_TSK-1_')).toBe('_TSK-1_');
            expect(lk('__TSK-1__')).toBe('__TSK-1__');
        });

        test('email-like foo@TSK-1.com (mention span consumes it)', () => {
            expect(lk('foo@TSK-1.com')).toBe('foo@TSK-1.com');
            expect(lk('mail foo@TSK-1.com and TSK-2')).toBe(`mail foo@TSK-1.com and ${link('TSK-2')}`);
        });

        test('@mention forms', () => {
            expect(lk('@TSK-1')).toBe('@TSK-1');
            expect(lk('@tsk.TSK-1')).toBe('@tsk.TSK-1');
        });

        test('HTML-ish <TSK-1> is treated as an autolink span', () => {
            expect(lk('<TSK-1>')).toBe('<TSK-1>');
            expect(lk('<b>TSK-1</b>')).toBe(`<b>${link('TSK-1')}</b>`);
        });

        test('Unicode letters/digits glued on either side', () => {
            for (const m of ['日TSK-1', 'TSK-1日', 'TSK-1٣', '٣TSK-1', 'ßTSK-1', 'TSK-1ß']) {
                expect(lk(m)).toBe(m);
            }
        });

        test('reference link definitions and reference uses', () => {
            expect(lk('[x]: https://h.test/TSK-1')).toBe('[x]: https://h.test/TSK-1');
            expect(lk('[TSK-1][]')).toBe('[TSK-1][]');
        });

        test('bare URLs with uppercase scheme and www', () => {
            for (const m of ['HTTPS://h.test/TSK-1', 'WWW.h.test/TSK-1', 'https://h.test/a#TSK-1']) {
                expect(lk(m)).toBe(m);
            }
        });

        test('URL path without scheme example.com/TSK-1 stays untouched', () => {
            expect(lk('example.com/TSK-1')).toBe('example.com/TSK-1');
            expect(lk('see sub.example.co.uk/a/TSK-1 and TSK-2')).toBe(`see sub.example.co.uk/a/TSK-1 and ${link('TSK-2')}`);
        });

        test('nested brackets [see [TSK-1]] stays untouched', () => {
            expect(lk('[see [TSK-1]]')).toBe('[see [TSK-1]]');
        });

        test('nested brackets inside a link text stay untouched', () => {
            const msg = '[see [a] TSK-1](http://h.test)';
            expect(lk(msg)).toBe(msg);
        });
    });

    describe('code blocks', () => {
        test('CRLF line endings with fences', () => {
            expect(lk('TSK-1\r\n```\r\nTSK-2\r\n```\r\nTSK-3')).toBe(`${link('TSK-1')}\r\n\`\`\`\r\nTSK-2\r\n\`\`\`\r\n${link('TSK-3')}`);
            expect(lk('~~~\r\nTSK-2\r\n~~~\r\n')).toBe('~~~\r\nTSK-2\r\n~~~\r\n');
        });

        test('fence indented up to 3 spaces (numbered list item) protects', () => {
            expect(lk('1. item\n   ```\n   TSK-1\n   ```\nTSK-2')).toBe(`1. item\n   \`\`\`\n   TSK-1\n   \`\`\`\n${link('TSK-2')}`);
        });

        test('closing fence must match the char and be at least as long', () => {
            expect(lk('```\nTSK-1\n~~~\nTSK-2\n```\nTSK-3')).toBe(`\`\`\`\nTSK-1\n~~~\nTSK-2\n\`\`\`\n${link('TSK-3')}`);
            expect(lk('````\nTSK-1\n```\nTSK-2')).toBe('````\nTSK-1\n```\nTSK-2');
        });

        test('a fence line with an info string is not a closer', () => {
            expect(lk('```\nTSK-1\n```js\nTSK-2')).toBe('```\nTSK-1\n```js\nTSK-2');
        });

        test('fence not at line start does not open a block', () => {
            expect(lk('a ``` TSK-1')).toBe(`a \`\`\` ${link('TSK-1')}`);
        });

        test('inline code spanning lines protects', () => {
            expect(lk('`a\nTSK-1`')).toBe('`a\nTSK-1`');
        });

        test('4-space indented code block after a blank line stays untouched', () => {
            expect(lk('text\n\n    TSK-1')).toBe('text\n\n    TSK-1');
            expect(lk('    TSK-1\n\n    TSK-2\nTSK-3')).toBe(`    TSK-1\n\n    TSK-2\n${link('TSK-3')}`);
            expect(lk('text\n    TSK-1')).toBe(`text\n    ${link('TSK-1')}`);
        });

        test('tab-indented code block stays untouched', () => {
            expect(lk('text\n\n\tTSK-1')).toBe('text\n\n\tTSK-1');
        });

        test('fence indented 4 spaces inside a bullet item stays untouched (only by accident: the inline-code rule matches ``` ... ``` across lines)', () => {
            expect(lk('- item\n\n    ```\n    TSK-1\n    ```')).toBe('- item\n\n    ```\n    TSK-1\n    ```');
        });

        test('unclosed 4-space-indented fence in a list item protects the rest', () => {
            expect(lk('- item\n\n    ```\n    TSK-1')).toBe('- item\n\n    ```\n    TSK-1');
            expect(lk('- item\n  ```\n  TSK-1\n  ```\nTSK-2')).toBe(`- item\n  \`\`\`\n  TSK-1\n  \`\`\`\n${link('TSK-2')}`);
        });
    });

    describe('team names and identifier sets', () => {
        test.each(['a/b', 'a?b', 'a#b', 'équipe', 'a b', '日本'])('team %p is URL-encoded as one path segment', (team) => {
            const out = linkifyIssueKeys('TSK-1', ids, team);
            expect(out).toBe(`[TSK-1](/${encodeURIComponent(team)}/tracker?issue=TSK-1)`);
        });

        test('empty team name still produces a path (callers must guard)', () => {
            expect(linkifyIssueKeys('TSK-1', ids, '')).toBe('[TSK-1](//tracker?issue=TSK-1)');
        });

        test('empty identifiers set leaves every key untouched', () => {
            expect(linkifyIssueKeys('TSK-1 AB-2 `x` [y](z)', new Set(), 'loft')).toBe('TSK-1 AB-2 `x` [y](z)');
        });

        test('identifier matching is exact (prefix of a known identifier is not known)', () => {
            expect(linkifyIssueKeys('TS-1 TSKA-1', new Set(['TSK']), 'loft')).toBe('TS-1 TSKA-1');
        });
    });

    describe('idempotence and performance', () => {
        test('idempotent across mixed content', () => {
            const msg = '# TSK-1\n> AB-2\n| TSK-3 |\n```\nTSK-4\n```\n*TSK-5* (AB-6). @TSK-7 https://h.test/TSK-8';
            const once = lk(msg);
            expect(lk(once)).toBe(once);
            expect(lk(lk(once))).toBe(once);
        });

        test('100 KB message linkifies in under 200 ms', () => {
            const unit = 'see TSK-12 and `TSK-3` in [x](y) at https://h.test/AB-1 ok. ';
            const msg = unit.repeat(Math.ceil(100_000 / unit.length));
            const t0 = performance.now();
            const out = lk(msg);
            const ms = performance.now() - t0;
            expect(ms).toBeLessThan(200);
            expect(out.split(link('TSK-12')).length - 1).toBe(Math.ceil(100_000 / unit.length));
        });

        // Regression: unclosed `[` / `![` / `<` runs once made the protected-span scan quadratic
        // (each opener scanned to the end of the message); spans are now length-capped.
        // Sized at the default MaxPostSize (16383 chars); the hook runs on every render.
        test.each(['[', '<', '!['])('unclosed %p run at max post size stays under 200 ms', (opener) => {
            const msg = opener.repeat(Math.floor(16_000 / opener.length)) + ' TSK-1';
            const t0 = performance.now();
            lk(msg);
            expect(performance.now() - t0).toBeLessThan(200);
        });

        test('unclosed backtick / URL / mention runs stay fast', () => {
            for (const opener of ['`', 'http://', '@']) {
                const msg = opener.repeat(Math.floor(100_000 / opener.length)) + ' TSK-1';
                const t0 = performance.now();
                lk(msg);
                expect(performance.now() - t0).toBeLessThan(200);
            }
        });
    });
});

describe('message hook edge cases', () => {
    type Hook = (post: unknown, message: string) => string;
    type ClientMod = typeof import('./client');
    type StoreMod = typeof import('./store');
    const proj = (id: string, team: string, identifier: string, deleteAt = 0): Project => ({id, team_id: team, identifier, name: id, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: deleteAt});
    const flush = () => new Promise((r) => setTimeout(r));

    function setup(teamState: {currentTeamId?: string; teams?: Record<string, {name?: string}>}, channels: Record<string, {team_id?: string}> = {}) {
        let hook: Hook | undefined;
        const registry = {
            registerProduct: jest.fn(),
            registerMessageWillFormatHook: jest.fn((h: Hook) => {
                hook = h;
            }),
        };
        const host = {getState: () => ({entities: {teams: teamState, channels: {channels}}}), subscribe: () => () => {}};
        (window as unknown as {registerPlugin: unknown}).registerPlugin = (_id: string, plugin: {initialize(r: unknown, s: unknown): void}) => plugin.initialize(registry, host);
        let store: StoreMod | undefined;
        let client: ClientMod | undefined;
        jest.isolateModules(() => {
            client = require('./client');
            store = require('./store');
            require('./index');
        });
        return {hook: hook as Hook, store: store as StoreMod, listProjects: (client as ClientMod).listProjects as jest.Mock, teamState};
    }

    test('before load returns unchanged; after load, later calls link', async () => {
        const s = setup({currentTeamId: 't', teams: {t: {name: 'loft'}}});
        s.listProjects.mockResolvedValue([proj('p', 't', 'TSK')]);
        expect(s.hook({}, 'TSK-1')).toBe('TSK-1');
        await flush();
        expect(s.hook({}, 'TSK-1')).toBe(link('TSK-1'));
        expect(s.listProjects).toHaveBeenCalledTimes(1);
    });

    test('a failed load is retried on a later call', async () => {
        const s = setup({currentTeamId: 't', teams: {t: {name: 'loft'}}});
        s.listProjects.mockRejectedValueOnce(new Error('net')).mockResolvedValueOnce([proj('p', 't', 'TSK')]);
        expect(s.hook({}, 'TSK-1')).toBe('TSK-1');
        await flush();
        expect(s.hook({}, 'TSK-1')).toBe('TSK-1');
        expect(s.listProjects).toHaveBeenCalledTimes(2);
        await flush();
        expect(s.hook({}, 'TSK-1')).toBe(link('TSK-1'));
        expect(s.listProjects).toHaveBeenCalledTimes(2);
    });

    test('a synchronously throwing listProjects does not escape the hook', () => {
        const s = setup({currentTeamId: 't', teams: {t: {name: 'loft'}}});
        s.listProjects.mockImplementation(() => {
            throw new Error('sync');
        });
        expect(s.hook({}, 'TSK-1')).toBe('TSK-1');
    });

    test('a team with no projects is requested only once (no request per render)', async () => {
        const s = setup({currentTeamId: 't', teams: {t: {name: 'loft'}}});
        s.listProjects.mockResolvedValue([]);
        s.hook({}, 'TSK-1');
        await flush();
        s.hook({}, 'TSK-1');
        s.hook({}, 'TSK-1');
        expect(s.listProjects).toHaveBeenCalledTimes(1);
    });

    test('switching team loads that team once and links with its own name and identifiers', async () => {
        const s = setup({currentTeamId: 't', teams: {t: {name: 'loft'}, u: {name: 'other/x'}}});
        s.listProjects.mockImplementation(async (team: string) => (team === 't' ? [proj('p', 't', 'TSK')] : [proj('q', 'u', 'OTH')]));
        s.hook({}, 'x');
        await flush();
        s.teamState.currentTeamId = 'u';
        expect(s.hook({}, 'TSK-1 OTH-2')).toBe('TSK-1 OTH-2');
        await flush();
        expect(s.hook({}, 'TSK-1 OTH-2')).toBe(`TSK-1 [OTH-2](/${encodeURIComponent('other/x')}/tracker?issue=OTH-2)`);
        expect(s.listProjects.mock.calls).toEqual([['t'], ['u']]);
    });

    test('a post is linked against its own channel\'s team; DMs and unknown channels use the current team', () => {
        const s = setup({currentTeamId: 't', teams: {t: {name: 'loft'}, u: {name: 'other'}}}, {'channel-in-team-u': {team_id: 'u'}, dm: {team_id: ''}});
        s.store.dispatch({type: 'projectsLoaded', projects: [proj('p', 't', 'TSK'), proj('q', 'u', 'OTH')]});
        const foreignPost = {id: 'x', channel_id: 'channel-in-team-u'};
        expect(s.hook(foreignPost, 'TSK-1 OTH-2')).toBe('TSK-1 [OTH-2](/other/tracker?issue=OTH-2)');
        expect(s.hook({id: 'y', channel_id: 'dm'}, 'TSK-1 OTH-2')).toBe(`${link('TSK-1')} OTH-2`);
        expect(s.hook({id: 'z', channel_id: 'unknown'}, 'TSK-1')).toBe(link('TSK-1'));
    });

    test('key known only after load stays unlinked in output already returned (documented)', async () => {
        const s = setup({currentTeamId: 't', teams: {t: {name: 'loft'}}});
        s.listProjects.mockResolvedValue([proj('p', 't', 'TSK')]);
        const rendered = s.hook({}, 'TSK-1');
        await flush();
        expect(rendered).toBe('TSK-1');
        expect(s.hook({}, 'TSK-1')).toBe(link('TSK-1'));
    });

    test('deleted project identifiers are not linked', () => {
        const s = setup({currentTeamId: 't', teams: {t: {name: 'loft'}}});
        s.store.dispatch({type: 'projectsLoaded', projects: [proj('p', 't', 'TSK'), proj('d', 't', 'OLD', 5)]});
        expect(s.hook({}, 'OLD-1 TSK-2')).toBe(`OLD-1 ${link('TSK-2')}`);
    });

    test('empty and fenced messages through the hook', () => {
        const s = setup({currentTeamId: 't', teams: {t: {name: 'loft'}}});
        s.store.dispatch({type: 'projectsLoaded', projects: [proj('p', 't', 'TSK')]});
        expect(s.hook({}, '')).toBe('');
        expect(s.hook({}, '```\nTSK-1\n```')).toBe('```\nTSK-1\n```');
    });

    test('non-string message does not throw', () => {
        const s = setup({currentTeamId: 't', teams: {t: {name: 'loft'}}});
        s.store.dispatch({type: 'projectsLoaded', projects: [proj('p', 't', 'TSK')]});
        const bad = undefined as unknown as string;
        expect(() => s.hook({}, bad)).not.toThrow();
        expect(s.hook({}, bad)).toBe(bad);
    });

    test('team id present but team name missing: no load, unchanged', () => {
        const s = setup({currentTeamId: 't', teams: {}});
        expect(s.hook({}, 'TSK-1')).toBe('TSK-1');
        expect(s.listProjects).not.toHaveBeenCalled();
    });
});
