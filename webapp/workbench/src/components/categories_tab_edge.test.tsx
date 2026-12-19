// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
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
const mSave = store.saveCategory as jest.Mock;
const mRemove = store.removeCategory as jest.Mock;
const mUse = store.useInventory as jest.Mock;

const cat = (id: string, name: string): ProductCategory => ({id, team_id: 't', name, create_at: 1, update_at: 1});
const prod = (id: string, category: string): Product => ({id, team_id: 't', category_id: category, name: id, variants: [], create_at: 1, update_at: 1});

const CATS = [cat('a', 'Shirts'), cat('b', 'Hats'), cat('c', 'Shoes')];
const PRODS = [prod('p1', 'a'), prod('p2', 'a'), prod('p3', 'b'), prod('p4', 'zz')];

const show = (categories: ProductCategory[] = CATS, products: Product[] = PRODS) => {
    mUse.mockReturnValue({teamId: 't', categories, products, loading: false, error: ''});
    return render(<CategoriesTab/>);
};

const btn = (label: string) => screen.getByLabelText(label) as HTMLButtonElement;
const textBtn = (text: string) => screen.getByText(text).closest('button') as HTMLButtonElement;
const nameInput = () => screen.getByLabelText('Name') as HTMLInputElement;
const countFor = (name: string) => (screen.getByText(name).parentElement as HTMLElement).textContent;

beforeEach(() => {
    jest.clearAllMocks();
    mSave.mockResolvedValue(undefined);
    mRemove.mockResolvedValue(undefined);
});

describe('list', () => {
    test('empty state with no categories, New category still enabled', () => {
        show([], []);
        expect(screen.getByText('No categories yet.')).toBeTruthy();
        expect(textBtn('New category').disabled).toBe(false);
    });

    test('no empty state when categories exist', () => {
        show();
        expect(screen.queryByText('No categories yet.')).toBeNull();
    });

    test('product counts per category: 2, 1, 0; products in unknown categories are not counted', () => {
        show();
        expect(countFor('Shirts')).toBe('Shirts2 products');
        expect(countFor('Hats')).toBe('Hats1 products');
        expect(countFor('Shoes')).toBe('Shoes0 products');
    });

    test('categories render in store order', () => {
        show();
        const order = Array.from(document.querySelectorAll('button[aria-label^="Rename "]'), (b) => b.getAttribute('aria-label'));
        expect(order).toEqual(['Rename Shirts', 'Rename Hats', 'Rename Shoes']);
    });
});

describe('create and rename dialog', () => {
    test('New category opens an empty dialog titled "New category" with Create disabled', () => {
        show();
        fireEvent.click(textBtn('New category'));
        expect(screen.getByRole('heading', {name: 'New category'})).toBeTruthy();
        expect(nameInput().value).toBe('');
        expect(textBtn('Create').disabled).toBe(true);
    });

    test('whitespace-only name keeps Create disabled; a real name enables it', () => {
        show();
        fireEvent.click(textBtn('New category'));
        fireEvent.change(nameInput(), {target: {value: '   '}});
        expect(textBtn('Create').disabled).toBe(true);
        fireEvent.submit(screen.getByRole('dialog'));
        expect(mSave).not.toHaveBeenCalled();
        fireEvent.change(nameInput(), {target: {value: 'Socks'}});
        expect(textBtn('Create').disabled).toBe(false);
    });

    test('name input is capped at 128 characters', () => {
        show();
        fireEvent.click(textBtn('New category'));
        expect(nameInput().maxLength).toBe(128);
    });

    test('create calls saveCategory("", name) once and closes', async () => {
        show();
        fireEvent.click(textBtn('New category'));
        fireEvent.change(nameInput(), {target: {value: 'Socks'}});
        fireEvent.click(textBtn('Create'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mSave).toHaveBeenCalledTimes(1);
        expect(mSave).toHaveBeenCalledWith('', 'Socks');
    });

    test('rename prefills the clicked category (not the first) and saves with its id', async () => {
        show();
        fireEvent.click(btn('Rename Shoes'));
        expect(screen.getByRole('heading', {name: 'Rename category'})).toBeTruthy();
        expect(nameInput().value).toBe('Shoes');
        fireEvent.change(nameInput(), {target: {value: 'Boots'}});
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mSave).toHaveBeenCalledWith('c', 'Boots'));
    });

    test('rename: clearing the name disables Save', () => {
        show();
        fireEvent.click(btn('Rename Hats'));
        expect(textBtn('Save').disabled).toBe(false);
        fireEvent.change(nameInput(), {target: {value: ''}});
        expect(textBtn('Save').disabled).toBe(true);
    });

    test('Escape closes without saving; reopening rename prefills from the store again', () => {
        show();
        fireEvent.click(btn('Rename Hats'));
        fireEvent.change(nameInput(), {target: {value: 'Changed'}});
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mSave).not.toHaveBeenCalled();
        fireEvent.click(btn('Rename Hats'));
        expect(nameInput().value).toBe('Hats');
    });

    test('Cancel closes without saving', () => {
        show();
        fireEvent.click(textBtn('New category'));
        fireEvent.click(textBtn('Cancel'));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mSave).not.toHaveBeenCalled();
    });

    test('saveCategory error (409) shows in the dialog ErrorBanner and the dialog stays open with the typed name', async () => {
        mSave.mockRejectedValueOnce(new Error('a category with this name already exists'));
        show();
        fireEvent.click(textBtn('New category'));
        fireEvent.change(nameInput(), {target: {value: 'Hats'}});
        fireEvent.click(textBtn('Create'));
        expect((await screen.findByRole('alert')).textContent).toBe('a category with this name already exists');
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(nameInput().value).toBe('Hats');
        expect(textBtn('Create').disabled).toBe(false);
    });

    test('double submit calls saveCategory once', async () => {
        let resolve: () => void = () => {};
        mSave.mockReturnValue(new Promise<void>((r) => {
            resolve = r;
        }));
        show();
        fireEvent.click(textBtn('New category'));
        fireEvent.change(nameInput(), {target: {value: 'Socks'}});
        fireEvent.submit(screen.getByRole('dialog'));
        fireEvent.submit(screen.getByRole('dialog'));
        expect(mSave).toHaveBeenCalledTimes(1);
        await act(async () => resolve());
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('delete', () => {
    test('Delete shows an inline confirm for that row only, without calling removeCategory', () => {
        show();
        fireEvent.click(btn('Delete Hats'));
        expect(screen.getByText('Delete "Hats"?')).toBeTruthy();
        expect(screen.queryByLabelText('Delete Hats')).toBeNull();
        expect(btn('Delete Shirts')).toBeTruthy();
        expect(mRemove).not.toHaveBeenCalled();
    });

    test('Cancel delete restores the trash button and never calls removeCategory', () => {
        show();
        fireEvent.click(btn('Delete Hats'));
        fireEvent.click(btn('Cancel delete'));
        expect(screen.queryByText('Delete "Hats"?')).toBeNull();
        expect(btn('Delete Hats')).toBeTruthy();
        expect(mRemove).not.toHaveBeenCalled();
    });

    test('double-click Confirm delete calls removeCategory once; buttons disabled while pending', async () => {
        let resolve: () => void = () => {};
        mRemove.mockReturnValue(new Promise<void>((r) => {
            resolve = r;
        }));
        show();
        fireEvent.click(btn('Delete Shoes'));
        const confirm = btn('Confirm delete Shoes');
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        expect(mRemove).toHaveBeenCalledTimes(1);
        expect(mRemove).toHaveBeenCalledWith('c');
        expect(confirm.disabled).toBe(true);
        expect(btn('Cancel delete').disabled).toBe(true);
        await act(async () => resolve());
        expect(screen.queryByLabelText('Confirm delete Shoes')).toBeNull();
    });

    test('removeCategory error shows in the ErrorBanner, confirm closes, and a retry is possible', async () => {
        mRemove.mockRejectedValueOnce(new Error('category has products'));
        show();
        fireEvent.click(btn('Delete Shirts'));
        fireEvent.click(btn('Confirm delete Shirts'));
        expect((await screen.findByRole('alert')).textContent).toBe('category has products');
        fireEvent.click(btn('Delete Shirts'));
        expect(btn('Confirm delete Shirts').disabled).toBe(false);
        fireEvent.click(btn('Confirm delete Shirts'));
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
        expect(mRemove).toHaveBeenCalledTimes(2);
    });

    test('a non-Error rejection shows "Something went wrong"', async () => {
        mRemove.mockRejectedValueOnce({});
        show();
        fireEvent.click(btn('Delete Hats'));
        fireEvent.click(btn('Confirm delete Hats'));
        expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong');
    });
});

describe('source guards', () => {
    const src = fs.readFileSync(path.join(__dirname, 'categories_tab.tsx'), 'utf8');

    it('uses no sp.errorText and no toLocale*String', () => {
        expect(src.includes('sp.errorText')).toBe(false);
        expect((/toLocale\w*String/).test(src)).toBe(false);
    });

    it('uses only the allowed icons', () => {
        const allowed = new Set(['archive-outline', 'plus', 'pencil-outline', 'trash-can-outline', 'chevron-up', 'chevron-down', 'close']);
        const used = Array.from(src.matchAll(/icon\('([^']+)'\)/g), (m) => m[1]);
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((n) => !allowed.has(n))).toEqual([]);
    });
});
