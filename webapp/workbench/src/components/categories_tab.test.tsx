// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import CategoriesTab from './categories_tab';

import * as store from '../inventory_store';
import type {Product, ProductCategory} from '../types';

jest.mock('../inventory_store', () => ({
    useInventory: jest.fn(),
    saveCategory: jest.fn(),
    removeCategory: jest.fn(),
    productsInCategory: jest.requireActual('../inventory_store').productsInCategory,
}));
const mocked = store as jest.Mocked<typeof store>;

const cat = (id: string, name: string): ProductCategory => ({id, team_id: 't', name, create_at: 1, update_at: 1});
const prod = (id: string, category: string): Product => ({id, team_id: 't', category_id: category, name: id, variants: [], create_at: 1, update_at: 1});

const show = (categories: ProductCategory[] = [cat('a', 'Shirts'), cat('b', 'Hats')]) => {
    mocked.useInventory.mockReturnValue({
        teamId: 't',
        categories,
        products: [prod('p1', 'a'), prod('p2', 'a')],
        loading: false,
        error: '',
    });
    render(<CategoriesTab/>);
};

beforeEach(() => jest.clearAllMocks());

it('lists categories with product counts', () => {
    show();
    expect(screen.getByText('Shirts')).toBeTruthy();
    expect(screen.getByText('Hats')).toBeTruthy();
    expect(screen.getByText('2 products')).toBeTruthy();
    expect(screen.getByText('0 products')).toBeTruthy();
});

it('shows the empty state', () => {
    show([]);
    expect(screen.getByText('No categories yet.')).toBeTruthy();
});

it('create sends an empty id and the name', async () => {
    mocked.saveCategory.mockResolvedValue(undefined as never);
    show();
    fireEvent.click(screen.getByText(/New category/));
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Shoes'}});
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(mocked.saveCategory).toHaveBeenCalledWith('', 'Shoes'));
});

it('rename sends the id and the new name', async () => {
    mocked.saveCategory.mockResolvedValue(undefined as never);
    show();
    fireEvent.click(screen.getByLabelText('Rename Shirts'));
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Shirts');
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Tops'}});
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(mocked.saveCategory).toHaveBeenCalledWith('a', 'Tops'));
});

it('delete asks for confirmation and calls removeCategory once', async () => {
    mocked.removeCategory.mockResolvedValue(undefined as never);
    show();
    fireEvent.click(screen.getByLabelText('Delete Hats'));
    expect(mocked.removeCategory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Confirm delete Hats'));
    fireEvent.click(screen.getByLabelText('Confirm delete Hats'));
    await waitFor(() => expect(mocked.removeCategory).toHaveBeenCalledTimes(1));
    expect(mocked.removeCategory).toHaveBeenCalledWith('b');
});

it('a rejected delete shows the message', async () => {
    mocked.removeCategory.mockRejectedValue(new Error('category has products'));
    show();
    fireEvent.click(screen.getByLabelText('Delete Shirts'));
    fireEvent.click(screen.getByLabelText('Confirm delete Shirts'));
    expect((await screen.findByRole('alert')).textContent).toBe('category has products');
});
