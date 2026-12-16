// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.4: the doc aside sits on the centre panel with a divider on its left,
// and the active tab is underlined in primary.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import DocAside from './doc_aside';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetDocs} from '../docs_store';
import {sp} from '../style_tokens';
import type {Backlink, DocComment} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listDocComments: jest.fn(),
    listDocVersions: jest.fn(),
    getDocBacklinks: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const host = {entities: {users: {profiles: {me: {username: 'meh'}}}}};
const cm = (id: string): DocComment => ({id, doc_id: 'd1', user_id: 'me', message: `msg ${id}`, create_at: 1000, update_at: 1000});

type P = React.ComponentProps<typeof DocAside>;
const Harness = (props: Partial<P>) => {
    const [tab, setTab] = React.useState<P['tab']>(props.tab ?? 'comments');
    return (
        <DocAside
            docId='d1'
            teamName='loft'
            currentUserId='me'
            onClose={() => {}}
            onRestore={() => {}}
            {...props}
            tab={tab}
            onTab={setTab}
        />
    );
};
const show = (props: Partial<P> = {}) => render(<Harness {...props}/>);
const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
});

beforeEach(() => {
    jest.resetAllMocks();
    resetDocs();
    setHostStore({getState: () => host, subscribe: () => () => {}});
    mocked.listDocComments.mockResolvedValue([]);
    mocked.listDocVersions.mockResolvedValue([]);
    mocked.getDocBacklinks.mockResolvedValue([]);
});
afterEach(() => {
    setHostStore(null);
});

describe('aside container', () => {
    test('left border is the divider; bg panelBg, text text; gap/padding from sp', async () => {
        show();
        await flush();
        const aside = screen.getByRole('complementary', {name: 'Document panel'});
        expect(aside.style.borderLeft).toBe(`1px solid ${sp.divider}`);
        expect(aside.style.background).toBe(sp.panelBg);
        expect(aside.style.color).toBe(sp.text);
        expect(aside.style.gap).toBe(sp.space12);
        expect(aside.style.padding).toBe(sp.space16);
    });

    test('the divider is not the stronger border token (alpha .12 maps to divider)', async () => {
        show();
        await flush();
        expect(screen.getByRole('complementary').style.borderLeft).not.toContain(sp.border);
    });
});

describe('tabs', () => {
    const underline = (name: string) => screen.getByRole('tab', {name}).style.borderBottom;

    test('the active tab is underlined in primary; the others are transparent', async () => {
        show();
        await flush();
        expect(underline('Comments')).toBe(`2px solid ${sp.primary}`);
        expect(underline('History')).toBe('2px solid transparent');
        expect(underline('Links')).toBe('2px solid transparent');
    });

    test('the underline follows the selection when the tab changes', async () => {
        show();
        await flush();
        fireEvent.click(screen.getByRole('tab', {name: 'Links'}));
        await flush();
        expect(underline('Links')).toBe(`2px solid ${sp.primary}`);
        expect(underline('Comments')).toBe('2px solid transparent');
    });

    test('exactly one tab carries the primary underline on each tab', async () => {
        for (const tab of ['comments', 'history', 'links'] as const) {
            const {unmount} = show({tab});
            await flush(); // eslint-disable-line no-await-in-loop
            const marked = screen.getAllByRole('tab').filter((t) => t.style.borderBottom.includes(sp.primary));
            expect(marked).toHaveLength(1);
            unmount();
        }
    });

    test('tab padding and radius use sp (10px horizontal has no key and stays)', async () => {
        show();
        await flush();
        const t = screen.getByRole('tab', {name: 'History'});
        expect(t.style.padding).toBe(`${sp.space4} 10px`);
        expect(t.style.borderRadius).toBe(sp.radius4);
    });
});

describe('content colours', () => {
    test('the Delete button on an own comment uses errorText', async () => {
        mocked.listDocComments.mockResolvedValue([cm('c1')]);
        show();
        await flush();
        const del = await screen.findByRole('button', {name: /delete/i});
        expect(del.style.color).toBe(sp.errorText);
        expect(del.style.border).toBe(`1px solid ${sp.border}`);
    });

    test('a load error uses errorText at fontSize12', async () => {
        mocked.listDocComments.mockRejectedValue(new Error('boom'));
        show();
        await flush();
        const err = await screen.findByText(/boom/);
        const styled = (err.closest('[style]') as HTMLElement);
        expect(styled.style.color).toBe(sp.errorText);
        expect(styled.style.fontSize).toBe(sp.fontSize12);
    });

    test('a links-tab backlink uses the link colour', async () => {
        const link: Backlink = {kind: 'doc', doc_id: 'd2', title: 'Other doc', create_at: 1};
        mocked.getDocBacklinks.mockResolvedValue([link]);
        show({tab: 'links'});
        await flush();
        const a = await screen.findByRole('link', {name: /Other doc/});
        expect(a.style.color).toBe(sp.link);
    });
});
