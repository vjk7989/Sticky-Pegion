// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import TemplateSelect from './template_select';

import * as client from '../client';
import type {IssueTemplate} from '../types';

jest.mock('../client');

const mocked = client as jest.Mocked<typeof client>;

const template = (id: string, name: string): IssueTemplate => ({id, project_id: 'p1', name, title: '', description: '', priority: 0, created_by: 'u1', create_at: 1, update_at: 1});

beforeEach(() => {
    jest.resetAllMocks();
});

test('hands the chosen template to onPick', async () => {
    mocked.listIssueTemplates.mockResolvedValue([template('a', 'Bug')]);
    const onPick = jest.fn();
    render(
        <TemplateSelect
            projectId='p1'
            onPick={onPick}
        />,
    );
    fireEvent.change(await screen.findByLabelText('Template'), {target: {value: 'a'}});
    expect(onPick).toHaveBeenCalledWith(template('a', 'Bug'));
});

test.each([
    ['there are no templates', () => Promise.resolve([])],
    ['loading fails', () => Promise.reject(new Error('boom'))],
])('renders nothing when %s', async (_, load) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocked.listIssueTemplates.mockImplementation(load);
    const {container} = render(
        <TemplateSelect
            projectId='p1'
            onPick={jest.fn()}
        />,
    );
    await act(async () => undefined);
    expect(container.innerHTML).toBe('');
    warn.mockRestore();
});

test('a list that arrives after a project change is ignored', async () => {
    let resolve: (t: IssueTemplate[]) => void = () => undefined;
    mocked.listIssueTemplates.mockReturnValueOnce(new Promise((r) => {
        resolve = r;
    })).mockResolvedValue([template('b', 'Second')]);
    const {rerender} = render(
        <TemplateSelect
            projectId='p1'
            onPick={jest.fn()}
        />,
    );
    rerender(
        <TemplateSelect
            projectId='p2'
            onPick={jest.fn()}
        />,
    );
    await screen.findByRole('option', {name: 'Second'});
    await act(async () => resolve([template('a', 'First')]));
    expect(screen.queryByRole('option', {name: 'First'})).toBeNull();
});
