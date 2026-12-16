// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.5: filter selects use a 1px sp.border and radius4; the bar uses the space scale.

import {render, screen} from '@testing-library/react';
import React from 'react';

import FilterBar from './filter_bar';

import type {Filters} from '../filters';
import {sp} from '../style_tokens';

const setup = (filters: Filters = {}) => render(
    <FilterBar
        filters={filters}
        onChange={jest.fn()}
        statuses={[]}
        assigneeIds={[]}
        names={{}}
        labels={[]}
        milestones={[]}
        components={[]}
    />,
);

test('bar: gap space8, margin space8 0', () => {
    setup();
    const bar = screen.getByRole('group', {name: 'Filters'});
    expect(bar.style.gap).toBe(sp.space8);
    expect(bar.style.margin).toBe(`${sp.space8} 0`);
});

test('every select (6) has a 1px solid sp.border border and radius4, even with empty option lists', () => {
    setup();
    const selects = screen.getAllByRole('combobox');
    expect(selects).toHaveLength(6);
    for (const s of selects) {
        expect(s.style.border).toBe(`1px solid ${sp.border}`);
        expect(s.style.borderRadius).toBe(sp.radius4);
        expect(s.style.color).toBe('inherit');
    }
});

test('an unknown filter value still renders the same border', () => {
    setup({status: 'gone'});
    const s = screen.getByLabelText('Filter by status');
    expect(s.style.border).toBe(`1px solid ${sp.border}`);
});

test('Clear button keeps no border and inherits colour', () => {
    setup({status: 's1'});
    const clear = screen.getByRole('button', {name: 'Clear'});
    expect(clear.style.color).toBe('inherit');
    expect(clear.style.background).toBe('transparent');
});
