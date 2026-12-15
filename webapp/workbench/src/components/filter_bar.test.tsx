// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import FilterBar from './filter_bar';

import type {Filters} from '../filters';
import type {Component, Label, Milestone, Status} from '../types';

const statuses: Status[] = [{id: 's1', project_id: 'p', name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 0}];
const labels: Label[] = [{id: 'l1', team_id: 't', name: 'bug', color: '#f00', created_by: 'u', create_at: 1, update_at: 1}];
const milestones: Milestone[] = [{id: 'm1', project_id: 'p', name: 'v1', start_at: 0, target_at: 0, created_by: 'u', create_at: 1, update_at: 1}];
const components: Component[] = [{id: 'c1', project_id: 'p', name: 'api', created_by: 'u', create_at: 1, update_at: 1}];

function setup(filters: Filters = {}, over: Partial<React.ComponentProps<typeof FilterBar>> = {}) {
    const onChange = jest.fn();
    render(
        <FilterBar
            filters={filters}
            onChange={onChange}
            statuses={statuses}
            assigneeIds={['u1', 'u2']}
            names={{u1: 'alice'}}
            labels={labels}
            milestones={milestones}
            components={components}
            {...over}
        />,
    );
    return onChange;
}

const optionTexts = (name: string) => within(screen.getByLabelText(name)).getAllByRole('option').map((o) => o.textContent);

test('every select has an accessible label', () => {
    setup();
    for (const n of ['status', 'priority', 'assignee', 'label', 'milestone', 'component']) {
        expect(screen.getByLabelText(`Filter by ${n}`).tagName).toBe('SELECT');
    }
});

test('options come from the props; assignee names fall back to ids', () => {
    setup();
    expect(optionTexts('Filter by status')).toEqual(['Status: any', 'Todo']);
    expect(optionTexts('Filter by priority')).toEqual(['Priority: any', 'No priority', 'Urgent', 'High', 'Medium', 'Low']);
    expect(optionTexts('Filter by assignee')).toEqual(['Assignee: any', 'None', 'alice', 'u2']);
    expect(optionTexts('Filter by label')).toEqual(['Label: any', 'bug']);
    expect(optionTexts('Filter by milestone')).toEqual(['Milestone: any', 'None', 'v1']);
    expect(optionTexts('Filter by component')).toEqual(['Component: any', 'None', 'api']);
});

test('choosing an option reports the new filters; choosing any removes the key', () => {
    const onChange = setup({status: 's1', label: 'l1'});
    fireEvent.change(screen.getByLabelText('Filter by milestone'), {target: {value: 'none'}});
    expect(onChange).toHaveBeenLastCalledWith({status: 's1', label: 'l1', milestone: 'none'});
    fireEvent.change(screen.getByLabelText('Filter by status'), {target: {value: ''}});
    expect(onChange).toHaveBeenLastCalledWith({status: undefined, label: 'l1'});
});

test('Clear appears only when a filter is set and clears everything', () => {
    const none = setup();
    expect(screen.queryByRole('button', {name: 'Clear'})).toBeNull();
    expect(none).not.toHaveBeenCalled();
    document.body.innerHTML = '';
    const onChange = setup({priority: '2'});
    fireEvent.click(screen.getByRole('button', {name: 'Clear'}));
    expect(onChange).toHaveBeenCalledWith({});
});

test('selected values are shown; an unknown id shows an Unavailable option', () => {
    setup({status: 's1', label: 'deleted'});
    expect((screen.getByLabelText('Filter by status') as HTMLSelectElement).value).toBe('s1');
    const label = screen.getByLabelText('Filter by label') as HTMLSelectElement;
    expect(label.value).toBe('deleted');
    expect(label.selectedOptions[0].textContent).toBe('Unavailable');
});
