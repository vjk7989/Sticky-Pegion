// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import InventoryMain from './inventory_main';
import {setHostStore} from './tracker_main';

import * as inventoryStore from '../inventory_store';

jest.mock('./products_tab', () => ({teamId}: {teamId: string}) => <div>{`PRODUCTS PANEL ${teamId}`}</div>);
jest.mock('./categories_tab', () => () => <div>{'CATEGORIES PANEL'}</div>);
jest.mock('../inventory_store', () => ({useInventory: jest.fn(), loadInventory: jest.fn()}));
const inventory = inventoryStore as jest.Mocked<typeof inventoryStore>;

const show = (error = '') => {
    inventory.useInventory.mockReturnValue({error} as never);
    render(<InventoryMain/>);
};

beforeEach(() => {
    jest.resetAllMocks();
    inventory.loadInventory.mockResolvedValue(undefined as never);
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    });
});

test('loads the inventory for the team and defaults to Products', () => {
    show();
    expect(inventory.loadInventory).toHaveBeenCalledWith('t');
    expect(screen.getByRole('heading', {name: 'Inventory'})).toBeTruthy();
    expect(screen.getAllByRole('tab').map((b) => b.textContent)).toEqual(['Products', 'Categories']);
    expect(screen.getByText('PRODUCTS PANEL t')).toBeTruthy();
});

test('switching to Categories renders its panel', () => {
    show();
    fireEvent.click(screen.getByRole('tab', {name: 'Categories'}));
    expect(screen.getByText('CATEGORIES PANEL')).toBeTruthy();
    expect(screen.getByRole('tab', {name: 'Categories'}).getAttribute('aria-selected')).toBe('true');
});

test('shows the store error in one banner', () => {
    show('inventory down');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe('inventory down');
});

test('no banner without an error', () => {
    show();
    expect(screen.queryByRole('alert')).toBeNull();
});
