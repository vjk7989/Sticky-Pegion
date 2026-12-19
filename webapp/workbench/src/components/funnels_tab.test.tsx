// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import FunnelsTab from './funnels_tab';

import * as store from '../crm_store';
import type {Funnel} from '../types';

jest.mock('../crm_store', () => ({
    useCrm: jest.fn(),
    saveFunnel: jest.fn(),
    removeFunnel: jest.fn(),
}));
const mocked = store as jest.Mocked<typeof store>;

const funnel: Funnel = {
    id: 'f1',
    team_id: 't',
    name: 'Sales',
    created_by: 'u',
    create_at: 1,
    update_at: 1,
    stages: [{id: 's2', funnel_id: 'f1', name: 'Won', position: 1}, {id: 's1', funnel_id: 'f1', name: 'New', position: 0}],
};
const lead = (id: string, funnelId: string) => ({id, team_id: 't', funnel_id: funnelId, stage_id: 's1', customer_id: '', title: id, owner_id: 'u', status: 'open' as const, created_by: 'u', create_at: 1, update_at: 1});

beforeEach(() => {
    jest.clearAllMocks();
    mocked.useCrm.mockReturnValue({teamId: 't', funnels: [funnel], leads: [lead('a', 'f1'), lead('b', 'f1'), lead('c', 'x')], loading: false, error: ''});
});

it('lists stages in order with lead count', () => {
    render(<FunnelsTab teamId='t'/>);
    expect(screen.getByText('New > Won')).toBeTruthy();
    expect(screen.getByText('2 leads')).toBeTruthy();
});

it('edit sends stage ids after a reorder and rename', async () => {
    mocked.saveFunnel.mockResolvedValue(undefined);
    render(<FunnelsTab teamId='t'/>);
    fireEvent.click(screen.getByLabelText('Edit Sales'));
    fireEvent.click(screen.getByLabelText('Move stage 1 down'));
    fireEvent.change(screen.getByLabelText('Stage 1 name'), {target: {value: 'Closed'}});
    fireEvent.click(screen.getByText('Add stage'));
    fireEvent.change(screen.getByLabelText('Stage 3 name'), {target: {value: 'Extra'}});
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(mocked.saveFunnel).toHaveBeenCalledWith('f1', {name: 'Sales', stages: [{id: 's2', name: 'Closed'}, {id: 's1', name: 'New'}, {name: 'Extra'}]}));
});

it('new funnel needs a name and stage; failed delete shows the error', async () => {
    mocked.removeFunnel.mockRejectedValue(new Error('funnel has leads'));
    render(<FunnelsTab teamId='t'/>);
    fireEvent.click(screen.getByText('New funnel'));
    expect((screen.getByText('Create') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
    fireEvent.click(screen.getByLabelText('Delete Sales'));
    fireEvent.click(screen.getByLabelText('Confirm delete Sales'));
    expect(await screen.findByText('funnel has leads')).toBeTruthy();
});

it('limits stage names to 64 chars and stops adding at 20 stages', () => {
    render(<FunnelsTab teamId='t'/>);
    fireEvent.click(screen.getByLabelText('Edit Sales'));
    expect((screen.getByLabelText('Stage 1 name') as HTMLInputElement).maxLength).toBe(64);
    const add = screen.getByText('Add stage').closest('button') as HTMLButtonElement;
    for (let i = 0; i < 18; i++) {
        fireEvent.click(add);
    }
    expect(screen.getByLabelText('Stage 20 name')).toBeTruthy();
    expect(add.disabled).toBe(true);
});

it('double-clicking confirm delete calls removeFunnel once', async () => {
    mocked.removeFunnel.mockResolvedValue(undefined);
    render(<FunnelsTab teamId='t'/>);
    fireEvent.click(screen.getByLabelText('Delete Sales'));
    const confirm = screen.getByLabelText('Confirm delete Sales');
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByLabelText('Confirm delete Sales')).toBeNull());
    expect(mocked.removeFunnel).toHaveBeenCalledTimes(1);
});
