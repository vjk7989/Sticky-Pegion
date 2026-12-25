// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment jsdom
 */

import '@testing-library/jest-dom';
import {fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import FilterBar from './filter_bar';

import type {Filters} from '../filters';
import type {Sprint} from '../types';

const sprint = (number: number, closedAt = 0): Sprint => ({id: `s${number}`, project_id: 'p', number, start_at: 1, end_at: 2, closed_at: closedAt});

function setup(filters: Filters, items?: Sprint[]) {
    const onChange = jest.fn();
    render(
        <FilterBar
            filters={filters}
            onChange={onChange}
            statuses={[]}
            assigneeIds={[]}
            names={{}}
            labels={[]}
            milestones={[]}
            components={[]}
            sprints={items && {settings: null, items}}
        />,
    );
    return onChange;
}

const select = () => screen.getByLabelText<HTMLSelectElement>('Filter by sprint');
const options = () => within(select()).getAllByRole('option').map((o) => o.textContent);

test('no sprint list without sprints', () => {
    setup({}, []);
    expect(screen.queryByLabelText('Filter by sprint')).not.toBeInTheDocument();
    expect(screen.getAllByRole('combobox')).toHaveLength(6);
});

test('offers current, next, none and the closed sprints', () => {
    const onChange = setup({}, [sprint(1, 5), sprint(2, 5), sprint(3), sprint(4)]);
    expect(options()).toEqual(['Sprint: any', 'Current', 'Next', 'None', 'Sprint 2', 'Sprint 1']);
    fireEvent.change(select(), {target: {value: 'current'}});
    expect(onChange).toHaveBeenCalledWith({sprint: 'current'});
});

test('a sprint filter whose sprints are gone stays visible and can be cleared', () => {
    const onChange = setup({sprint: 's9'});
    expect(select()).toHaveValue('s9');
    expect(options()).toContain('Unavailable');
    fireEvent.change(select(), {target: {value: ''}});
    expect(onChange).toHaveBeenCalledWith({sprint: undefined});
    expect(screen.getByRole('button', {name: 'Clear'})).toBeInTheDocument();
});
