// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import ProductsTab from './products_tab';

import * as store from '../inventory_store';
import type {Product} from '../types';

jest.mock('../inventory_store', () => ({
    ...jest.requireActual('../inventory_store'),
    useInventory: jest.fn(),
    saveProduct: jest.fn(),
    removeProduct: jest.fn(),
}));
const mocked = store as jest.Mocked<typeof store>;

const cat = (id: string, name: string) => ({id, team_id: 't', name, create_at: 1, update_at: 1});
const categories = [cat('c1', 'Shirts'), cat('c2', 'Hats')];
const product: Product = {
    id: 'p1',
    team_id: 't',
    category_id: 'c1',
    name: 'Tee',
    create_at: 1,
    update_at: 1,
    variants: [
        {id: 'v2', product_id: 'p1', name: 'Blue', sku: '', position: 1},
        {id: 'v1', product_id: 'p1', name: 'Red', sku: 'TEE-R', position: 0},
        {id: 'v3', product_id: 'p1', name: 'Green', sku: 'TEE-G', position: 2},
    ],
};
const cap: Product = {id: 'p2', team_id: 't', category_id: 'c2', name: 'Cap', variants: [], create_at: 1, update_at: 1};

const state = (over: Partial<ReturnType<typeof store.useInventory>> = {}) => ({teamId: 't', categories, products: [product, cap], loading: false, error: '', ...over});

beforeEach(() => {
    jest.clearAllMocks();
    mocked.useInventory.mockReturnValue(state());
});

it('lists products with category, variant count and non-empty SKUs', () => {
    render(<ProductsTab teamId='t'/>);
    const row = screen.getByText('Tee').closest('tr') as HTMLElement;
    expect(within(row).getByText('Shirts')).toBeTruthy();
    expect(within(row).getByText('3')).toBeTruthy();
    expect(within(row).getByText('TEE-R, TEE-G')).toBeTruthy();
    expect(screen.getByText('Cap')).toBeTruthy();
});

it('filters by category', () => {
    render(<ProductsTab teamId='t'/>);
    fireEvent.change(screen.getByLabelText('Filter by category'), {target: {value: 'c2'}});
    expect(screen.queryByText('Tee')).toBeNull();
    expect(screen.getByText('Cap')).toBeTruthy();
});

it('shows empty state', () => {
    mocked.useInventory.mockReturnValue(state({products: []}));
    render(<ProductsTab teamId='t'/>);
    expect(screen.getByText('No products yet.')).toBeTruthy();
});

it('disables New product with a hint when there are no categories', () => {
    mocked.useInventory.mockReturnValue(state({categories: [], products: []}));
    render(<ProductsTab teamId='t'/>);
    expect((screen.getByText('New product').closest('button') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Create a category first.')).toBeTruthy();
});

it('creates a product with first category and variants without ids', async () => {
    mocked.saveProduct.mockResolvedValue(undefined);
    render(<ProductsTab teamId='t'/>);
    fireEvent.click(screen.getByText('New product'));
    expect((screen.getByText('Create') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Scarf'}});
    fireEvent.click(screen.getByText('Add variant'));
    fireEvent.change(screen.getByLabelText('Variant 1 name'), {target: {value: 'Wool'}});
    fireEvent.change(screen.getByLabelText('Variant 1 SKU'), {target: {value: 'SC-W'}});
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(mocked.saveProduct).toHaveBeenCalledWith('', {
        name: 'Scarf',
        category_id: 'c1',
        variants: [{name: 'Wool', sku: 'SC-W'}],
    }));
});

it('allows zero variants', async () => {
    mocked.saveProduct.mockResolvedValue(undefined);
    render(<ProductsTab teamId='t'/>);
    fireEvent.click(screen.getByText('New product'));
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Plain'}});
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(mocked.saveProduct).toHaveBeenCalledWith('', {name: 'Plain', category_id: 'c1', variants: []}));
});

it('edit keeps variant ids after reorder and remove', async () => {
    mocked.saveProduct.mockResolvedValue(undefined);
    render(<ProductsTab teamId='t'/>);
    fireEvent.click(screen.getByLabelText('Edit Tee'));
    fireEvent.click(screen.getByLabelText('Move variant 1 down'));
    fireEvent.click(screen.getByLabelText('Remove variant 3'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(mocked.saveProduct).toHaveBeenCalledWith('p1', {
        name: 'Tee',
        category_id: 'c1',
        variants: [{id: 'v2', name: 'Blue', sku: ''}, {id: 'v1', name: 'Red', sku: 'TEE-R'}],
    }));
});

it('shows a save error and stays open', async () => {
    mocked.saveProduct.mockRejectedValue(new Error('sku taken'));
    render(<ProductsTab teamId='t'/>);
    fireEvent.click(screen.getByLabelText('Edit Cap'));
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('sku taken')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
});

it('delete confirm calls removeProduct once', async () => {
    let resolve: () => void = () => {};
    mocked.removeProduct.mockReturnValue(new Promise<void>((r) => {
        resolve = r;
    }));
    render(<ProductsTab teamId='t'/>);
    fireEvent.click(screen.getByLabelText('Delete Tee'));
    expect(mocked.removeProduct).not.toHaveBeenCalled();
    const confirm = screen.getByLabelText('Confirm delete Tee');
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(mocked.removeProduct).toHaveBeenCalledTimes(1);
    expect(mocked.removeProduct).toHaveBeenCalledWith('p1');
    resolve();
    await waitFor(() => expect(screen.queryByLabelText('Confirm delete Tee')).toBeNull());
});

it('failed delete shows the error', async () => {
    mocked.removeProduct.mockRejectedValue(new Error('product in use'));
    render(<ProductsTab teamId='t'/>);
    fireEvent.click(screen.getByLabelText('Delete Tee'));
    fireEvent.click(screen.getByLabelText('Confirm delete Tee'));
    expect(await screen.findByText('product in use')).toBeTruthy();
});

it('disables Cancel while a delete is pending', async () => {
    let resolve: () => void = () => {};
    mocked.removeProduct.mockReturnValue(new Promise<void>((r) => {
        resolve = r;
    }));
    render(<ProductsTab teamId='t'/>);
    fireEvent.click(screen.getByLabelText('Delete Tee'));
    fireEvent.click(screen.getByLabelText('Confirm delete Tee'));
    expect((screen.getByLabelText('Cancel delete') as HTMLButtonElement).disabled).toBe(true);
    resolve();
    await waitFor(() => expect(screen.queryByLabelText('Cancel delete')).toBeNull());
});
