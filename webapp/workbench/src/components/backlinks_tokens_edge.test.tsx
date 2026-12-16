// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.4: backlinks use the link colour, and the Retry button border is sp.border.

import {render, screen, within} from '@testing-library/react';
import React from 'react';

import Backlinks from './backlinks';

import * as client from '../client';
import {sp} from '../style_tokens';
import type {Backlink} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getBacklinks: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const teams = {t: {name: 'loft'}};
const post = (id: string, extra: Partial<Extract<Backlink, {kind: 'post'}>> = {}): Backlink => ({kind: 'post', post_id: id, channel_id: 'c', team_id: 't', snippet: `snippet ${id}`, create_at: 1, ...extra});

const show = (t: Record<string, {name?: string}> = teams) => render(
    <Backlinks
        issueId='i1'
        currentTeamId='t'
        teams={t}
    />,
);

beforeEach(() => {
    jest.resetAllMocks();
});

describe('backlink colours', () => {
    test('a resolvable post link uses sp.link, gap space8, and no underline', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p1')]);
        show();
        const link = within(await screen.findByRole('list', {name: 'Mentioned in'})).getByRole('link');
        expect(link.style.color).toBe(sp.link);
        expect(link.style.gap).toBe(sp.space8);
        expect(link.style.textDecoration).toBe('none');
    });

    test('a post whose team and the current team are both unknown is plain text that inherits colour, not sp.link', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p2', {team_id: 'zz'})]);
        show({});
        const list = await screen.findByRole('list', {name: 'Mentioned in'});
        expect(within(list).queryAllByRole('link')).toHaveLength(0);
        const span = within(list).getByText('snippet p2').parentElement as HTMLElement;
        expect(span.style.color).toBe('inherit');
        expect(span.style.gap).toBe(sp.space8);
    });
});

describe('Retry button', () => {
    test('border is 1px solid sp.border, radius4, left margin space8, colour inherited', async () => {
        mocked.getBacklinks.mockRejectedValue(new Error('down'));
        show();
        const b = await screen.findByRole('button', {name: 'Retry'});
        expect(b.style.border).toBe(`1px solid ${sp.border}`);
        expect(b.style.borderRadius).toBe(sp.radius4);
        expect(b.style.marginLeft).toBe(sp.space8);
        expect(b.style.color).toBe('inherit');
        expect(b.style.background).toBe('transparent');
    });

    test('the error message sits in a muted fontSize12 line', async () => {
        mocked.getBacklinks.mockRejectedValue(new Error('down'));
        show();
        const b = await screen.findByRole('button', {name: 'Retry'});
        const box = b.parentElement as HTMLElement;
        expect(box.style.fontSize).toBe(sp.fontSize12);
        expect(box.style.opacity).toBe('0.7');
    });
});
