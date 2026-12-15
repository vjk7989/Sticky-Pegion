// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for the doc link picker (H5.10).

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import DocLinkPicker from './doc_link_picker';

import * as client from '../client';
import {dispatch, resetState} from '../store';
import type {DocMeta, Issue, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    searchIssues: jest.fn(),
    listProjects: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project = (id: string, teamId: string, identifier: string): Project => ({id, team_id: teamId, identifier, name: identifier, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const doc = (id: string, title: string, over: Partial<DocMeta> = {}): DocMeta => ({id, teamspace_id: 'ts', team_id: 't', parent_id: '', title, is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});
const issue = (n: number, title: string, projectId = 'p'): Issue => ({id: `i${n}`, project_id: projectId, number: n, title, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: n, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    resetState();
    dispatch({type: 'projectsLoaded', projects: [project('p', 't', 'TSK'), project('p2', 't2', 'OPS')]});
    mocked.searchIssues.mockResolvedValue([]);
    mocked.listProjects.mockResolvedValue([]);
});
afterEach(() => jest.useRealTimers());

type Opts = {docs?: DocMeta[]; teamId?: string; teamName?: string};
const picker = (o: Opts, onPick: jest.Mock, onClose: jest.Mock) => (
    <DocLinkPicker
        teamId={o.teamId ?? 't'}
        teamName={o.teamName ?? 'loft'}
        docs={o.docs ?? []}
        onPick={onPick}
        onClose={onClose}
    />
);
function setup(o: Opts = {}) {
    const onPick = jest.fn();
    const onClose = jest.fn();
    const r = render(picker(o, onPick, onClose));
    const rerender = (next: Opts) => r.rerender(picker(next, onPick, onClose));
    return {onPick, onClose, rerender};
}

const input = () => screen.getByRole('textbox') as HTMLInputElement;
const type = (v: string) => fireEvent.change(input(), {target: {value: v}});
const tick = async (ms = 250) => {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
};
const docButtons = () => within(screen.getByRole('group', {name: 'Docs'})).getAllByRole('button').map((b) => b.textContent);

describe('docs', () => {
    test.each([[10, 10], [11, 10], [9, 9]])('%i matching docs show %i, in the given order', (count, shown) => {
        setup({docs: Array.from({length: count}, (_, i) => doc(`d${i}`, `Spec ${i}`))});
        type('spec');
        const names = docButtons();
        expect(names).toHaveLength(shown);
        expect(names[0]).toBe('Spec 0');
        expect(names[shown - 1]).toBe(`Spec ${shown - 1}`);
    });

    test('templates are offered like any other doc (the picker does not filter them)', () => {
        setup({docs: [doc('tpl', 'Meeting template', {is_template: true}), doc('m', 'Meeting notes')]});
        type('meeting');
        expect(docButtons()).toEqual(['Meeting template', 'Meeting notes']);
    });

    test('matching is case-insensitive, literal (regex characters are plain text), and on the trimmed query', () => {
        setup({docs: [doc('a', 'C++ (draft)'), doc('b', 'Cxx draft')]});
        type('  c++ (DRAFT  ');
        expect(docButtons()).toEqual(['C++ (draft)']);
    });

    test('an untitled doc never matches a non-empty query', () => {
        setup({docs: [doc('u', '')]});
        type('u');
        expect(screen.queryByRole('group', {name: 'Docs'})).toBeNull();
        expect(screen.getByText('No matches')).toBeTruthy();
    });

    test('a doc id and team name with reserved characters are encoded in the href', () => {
        const {onPick} = setup({docs: [doc('a&b c/#?', 'Weird')], teamName: 'a/b?c#d'});
        type('weird');
        fireEvent.click(screen.getByRole('button', {name: 'Weird'}));
        expect(onPick).toHaveBeenCalledWith({href: '/a%2Fb%3Fc%23d/docs?doc=a%26b%20c%2F%23%3F', text: 'Weird'});
    });

    test('a title with HTML renders as text and creates no element', () => {
        setup({docs: [doc('x', '<img src=x onerror=alert(1)>')]});
        type('<img');
        expect(screen.getByRole('button', {name: '<img src=x onerror=alert(1)>'})).toBeTruthy();
        expect(document.querySelector('img')).toBeNull();
    });

    test('a query with HTML is kept as text in the input and shows No matches', () => {
        setup({docs: [doc('a', 'Roadmap')]});
        type('<b>bold</b>');
        expect(input().value).toBe('<b>bold</b>');
        expect(document.querySelector('[role="dialog"] b')).toBeNull();
        expect(screen.getByText('No matches')).toBeTruthy();
    });
});

describe('issues', () => {
    test('searchIssues gets the team, the trimmed query, page 0 and 10 per page', async () => {
        setup();
        type('  login  ');
        await tick();
        expect(mocked.searchIssues).toHaveBeenCalledTimes(1);
        expect(mocked.searchIssues).toHaveBeenCalledWith('t', 'login', 0, 10);
    });

    test('a whitespace-only query searches nothing and shows no "No matches"', async () => {
        setup({docs: [doc('a', 'Roadmap')]});
        type('   ');
        await tick(1000);
        expect(mocked.searchIssues).not.toHaveBeenCalled();
        expect(screen.queryByText('No matches')).toBeNull();
    });

    test('rapid typing sends one search, for the final query', async () => {
        setup();
        type('l');
        await tick(100);
        type('lo');
        await tick(100);
        type('log');
        await tick(249);
        expect(mocked.searchIssues).not.toHaveBeenCalled();
        await tick(1);
        expect(mocked.searchIssues).toHaveBeenCalledTimes(1);
        expect(mocked.searchIssues.mock.calls[0][1]).toBe('log');
    });

    test('an older search failing after a newer one succeeded does not clear the newer results', async () => {
        const old = deferred<Issue[]>();
        mocked.searchIssues.mockReturnValueOnce(old.promise).mockResolvedValueOnce([issue(2, 'Second')]);
        setup();
        type('a');
        await tick();
        type('ab');
        await tick();
        expect(screen.getByRole('button', {name: 'TSK-2 Second'})).toBeTruthy();
        await act(async () => old.reject(new Error('timeout')));
        expect(screen.getByRole('button', {name: 'TSK-2 Second'})).toBeTruthy();
    });

    test('clearing the query drops the issues and ignores a search still in flight', async () => {
        const pending = deferred<Issue[]>();
        mocked.searchIssues.mockReturnValueOnce(pending.promise);
        setup();
        type('fix');
        await tick();
        type('');
        await act(async () => pending.resolve([issue(1, 'Fix')]));
        expect(screen.queryByRole('group', {name: 'Issues'})).toBeNull();
    });

    test('a failed search shows No matches rather than stale results', async () => {
        mocked.searchIssues.mockResolvedValueOnce([issue(1, 'Login bug')]).mockRejectedValueOnce(new Error('500'));
        setup();
        type('login');
        await tick();
        expect(screen.getByRole('button', {name: 'TSK-1 Login bug'})).toBeTruthy();
        type('login2');
        await tick();
        expect(screen.queryByRole('group', {name: 'Issues'})).toBeNull();
        expect(screen.getByText('No matches')).toBeTruthy();
    });

    test('only issues with a known project are offered; the key goes into the encoded href', async () => {
        mocked.searchIssues.mockResolvedValue([issue(7, 'Known'), issue(8, 'Orphan', 'nope')]);
        const {onPick} = setup({teamName: 'my team'});
        type('o');
        await tick();
        const names = within(screen.getByRole('group', {name: 'Issues'})).getAllByRole('button').map((b) => b.textContent);
        expect(names).toEqual(['TSK-7 Known']);
        fireEvent.click(screen.getByRole('button', {name: 'TSK-7 Known'}));
        expect(onPick).toHaveBeenCalledWith({href: '/my%20team/tracker?issue=TSK-7', text: 'TSK-7'});
    });

    test('an issue title with HTML is rendered as text', async () => {
        mocked.searchIssues.mockResolvedValue([issue(3, '<script>alert(1)</script>')]);
        setup();
        type('x');
        await tick();
        expect(screen.getByRole('button', {name: 'TSK-3 <script>alert(1)</script>'})).toBeTruthy();
        expect(document.querySelector('[role="dialog"] script')).toBeNull();
    });
});

describe('team change', () => {
    test('a search for the old team that returns after the team changed is ignored; the new team is searched', async () => {
        const old = deferred<Issue[]>();
        mocked.searchIssues.mockReturnValueOnce(old.promise).mockResolvedValueOnce([issue(5, 'Ops thing', 'p2')]);
        const {rerender} = setup();
        type('thing');
        await tick();
        rerender({teamId: 't2', teamName: 'ops'});
        await act(async () => old.resolve([issue(4, 'Old team thing')]));
        expect(screen.queryByRole('button', {name: 'TSK-4 Old team thing'})).toBeNull();
        await tick();
        expect(mocked.searchIssues).toHaveBeenLastCalledWith('t2', 'thing', 0, 10);
        expect(screen.getByRole('button', {name: 'OPS-5 Ops thing'})).toBeTruthy();
    });

    test('issues of the previous team are not offered right after the team changed', async () => {
        mocked.searchIssues.mockResolvedValueOnce([issue(4, 'Old team thing')]);
        const {rerender, onPick} = setup();
        type('thing');
        await tick();
        expect(screen.getByRole('button', {name: 'TSK-4 Old team thing'})).toBeTruthy();
        rerender({teamId: 't2', teamName: 'ops'});
        const stale = screen.queryByRole('button', {name: 'TSK-4 Old team thing'});
        if (stale) {
            fireEvent.click(stale);
        }
        expect(onPick).not.toHaveBeenCalled();
    });

    test('projects are loaded for the new team when the tracker has none for it', () => {
        const {rerender} = setup();
        expect(mocked.listProjects).not.toHaveBeenCalled();
        rerender({teamId: 't3', teamName: 'x'});
        expect(mocked.listProjects).toHaveBeenCalledWith('t3');
    });
});

describe('URL entry', () => {
    test.each(['http://x', 'HTTP://X', 'https://example.com/a?b=c#d', '  https://trim.me  '])('%p is offered', (v) => {
        const {onPick} = setup();
        type(v);
        const url = v.trim();
        fireEvent.click(screen.getByRole('button', {name: `Link to ${url}`}));
        expect(onPick).toHaveBeenCalledWith({href: url, text: url});
    });

    test.each(['http://', 'https://', 'https://a b', 'http://a\tb', `${'java'}script:alert(1)`, `${'JAVA'}SCRIPT:alert(1)`, 'data:text/html,<b>x</b>', 'mailto:a@b.c', '//example.com', 'www.example.com', ' http ://x'])('%p is not offered', (v) => {
        setup();
        type(v);
        expect(screen.queryByRole('group', {name: 'URL'})).toBeNull();
    });
});

describe('keyboard and dialog', () => {
    test('Enter picks docs before issues before the URL', async () => {
        mocked.searchIssues.mockResolvedValue([issue(1, 'http://road')]);
        const {onPick} = setup({docs: [doc('d', 'http://road')]});
        type('http://road');
        await tick();
        expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Docs', 'Issues', 'URL']);
        fireEvent.keyDown(input(), {key: 'Enter'});
        expect(onPick).toHaveBeenCalledWith({href: '/loft/docs?doc=d', text: 'http://road'});
    });

    test('Enter with only an issue picks the issue', async () => {
        mocked.searchIssues.mockResolvedValue([issue(9, 'Only')]);
        const {onPick} = setup();
        type('only');
        await tick();
        fireEvent.keyDown(input(), {key: 'Enter'});
        expect(onPick).toHaveBeenCalledWith({href: '/loft/tracker?issue=TSK-9', text: 'TSK-9'});
    });

    test('Enter before the issue debounce elapsed and with no other choice does nothing', () => {
        mocked.searchIssues.mockResolvedValue([issue(9, 'Only')]);
        const {onPick} = setup();
        type('only');
        fireEvent.keyDown(input(), {key: 'Enter'});
        expect(onPick).not.toHaveBeenCalled();
    });

    test('Esc closes the picker and does not reach a surrounding React handler or the document', () => {
        const outer = jest.fn();
        const docListener = jest.fn();
        document.addEventListener('keydown', docListener);
        try {
            const onClose = jest.fn();
            render(
                <div onKeyDown={outer}> {/* eslint-disable-line jsx-a11y/no-static-element-interactions */}
                    {picker({}, jest.fn(), onClose)}
                </div>,
            );
            fireEvent.keyDown(input(), {key: 'Escape'});
            expect(onClose).toHaveBeenCalledTimes(1);
            expect(outer).not.toHaveBeenCalled();
            expect(docListener).not.toHaveBeenCalled();
        } finally {
            document.removeEventListener('keydown', docListener);
        }
    });

    test('other keys bubble normally and do not close', () => {
        const outer = jest.fn();
        const onClose = jest.fn();
        render(
            <div onKeyDown={outer}> {/* eslint-disable-line jsx-a11y/no-static-element-interactions */}
                {picker({}, jest.fn(), onClose)}
            </div>,
        );
        fireEvent.keyDown(input(), {key: 'a'});
        expect(onClose).not.toHaveBeenCalled();
        expect(outer).toHaveBeenCalledTimes(1);
    });

    test('the dialog is labelled and the input has an accessible name', () => {
        setup();
        expect(screen.getByRole('dialog', {name: 'Insert link'})).toBeTruthy();
        expect(screen.getByRole('textbox', {name: 'Search docs and issues, or paste a URL'})).toBe(document.activeElement);
    });
});
