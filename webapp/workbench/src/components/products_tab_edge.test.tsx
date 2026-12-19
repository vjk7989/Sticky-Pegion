// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import ProductsTab from './products_tab';

import * as store from '../inventory_store';
import type {Product, ProductCategory} from '../types';

jest.mock('../inventory_store', () => ({
    useInventory: jest.fn(),
    saveProduct: jest.fn(),
    removeProduct: jest.fn(),
    productsInCategory: jest.requireActual('../inventory_store').productsInCategory,
}));
const mSave = store.saveProduct as jest.Mock;
const mRemove = store.removeProduct as jest.Mock;
const mUse = store.useInventory as jest.Mock;

const cat = (id: string, name: string): ProductCategory => ({id, team_id: 't', name, create_at: 1, update_at: 1});
const variant = (id: string, name: string, sku: string, position: number) => ({id, product_id: 'p1', name, sku, position});
const prod = (id: string, name: string, category: string, variants: Product['variants'] = []): Product => ({id, team_id: 't', category_id: category, name, variants, create_at: 1, update_at: 1});

const CATS = [cat('c1', 'Shirts'), cat('c2', 'Hats'), cat('c3', 'Shoes')];
const TEE = prod('p1', 'Tee', 'c1', [
    variant('v3', 'Green', 'G-1', 2),
    variant('v1', 'Red', 'R-1', 0),
    variant('v2', 'Blue', '', 1),
]);
const CAP = prod('p2', 'Cap', 'c2');
const POLO = prod('p3', 'Polo', 'c1', [variant('w1', 'Only', '', 0)]);

const show = (categories: ProductCategory[] = CATS, products: Product[] = [TEE, CAP, POLO]) => {
    mUse.mockReturnValue({teamId: 't', categories, products, loading: false, error: ''});
    return render(<ProductsTab teamId='t'/>);
};

const btn = (label: string) => screen.getByLabelText(label) as HTMLButtonElement;
const textBtn = (text: string) => screen.getByText(text).closest('button') as HTMLButtonElement;
const dialog = () => screen.getByRole('dialog');
const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const cells = (r: HTMLElement) => within(r).getAllByRole('cell').map((c) => (c.textContent ?? '').trim());
const names = () => bodyRows().map((r) => cells(r)[0]);
const rowOf = (name: string) => bodyRows().find((r) => cells(r)[0] === name) as HTMLElement;
const variantNames = () => Array.from(dialog().querySelectorAll('input[aria-label$=" name"]'), (el) => (el as HTMLInputElement).value);
const setInput = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const filter = (value: string) => fireEvent.change(screen.getByLabelText('Filter by category'), {target: {value}});

beforeEach(() => {
    jest.clearAllMocks();
    mSave.mockResolvedValue(undefined);
    mRemove.mockResolvedValue(undefined);
});

describe('toolbar and empty states', () => {
    test('no categories: New product disabled, hint shown, "No products yet.", no table', () => {
        show([], []);
        expect(textBtn('New product').disabled).toBe(true);
        expect(screen.getByText('Create a category first.')).toBeTruthy();
        expect(screen.getByText('No products yet.')).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
    });

    test('clicking the disabled New product opens no dialog', () => {
        show([], []);
        fireEvent.click(textBtn('New product'));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('one category: New product enabled and no hint', () => {
        show([cat('c1', 'Shirts')], []);
        expect(textBtn('New product').disabled).toBe(false);
        expect(screen.queryByText('Create a category first.')).toBeNull();
        expect(screen.getByText('No products yet.')).toBeTruthy();
    });

    test('filter options are "All categories" then each category in order; default is all', () => {
        show();
        const sel = screen.getByLabelText('Filter by category') as HTMLSelectElement;
        expect(Array.from(sel.options, (o) => o.textContent)).toEqual(['All categories', 'Shirts', 'Hats', 'Shoes']);
        expect(Array.from(sel.options, (o) => o.value)).toEqual(['all', 'c1', 'c2', 'c3']);
        expect(sel.value).toBe('all');
    });

    test('filter narrows, a category with no products shows the empty state, and "All categories" restores all', () => {
        show();
        expect(names()).toEqual(['Tee', 'Cap', 'Polo']);
        filter('c1');
        expect(names()).toEqual(['Tee', 'Polo']);
        filter('c3');
        expect(screen.getByText('No products yet.')).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
        filter('all');
        expect(names()).toEqual(['Tee', 'Cap', 'Polo']);
        expect(screen.queryByText('No products yet.')).toBeNull();
    });

    test('a table with products has no empty-state text', () => {
        show();
        expect(screen.queryByText('No products yet.')).toBeNull();
    });
});

describe('table', () => {
    test('headers Name, Category, Variants, SKUs', () => {
        show();
        const heads = within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent);
        expect(heads).toEqual(['Name', 'Category', 'Variants', 'SKUs', '']);
    });

    test('SKUs join only non-empty values in position order', () => {
        show();
        expect(cells(rowOf('Tee')).slice(0, 4)).toEqual(['Tee', 'Shirts', '3', 'R-1, G-1']);
    });

    test('zero variants: count 0 and empty SKUs cell', () => {
        show();
        expect(cells(rowOf('Cap')).slice(0, 4)).toEqual(['Cap', 'Hats', '0', '']);
    });

    test('all SKUs empty: SKUs cell is empty, no stray commas', () => {
        show(CATS, [prod('p9', 'Blank', 'c1', [variant('a', 'A', '', 0), variant('b', 'B', '', 1)])]);
        expect(cells(rowOf('Blank'))[3]).toBe('');
    });

    test('a single SKU has no separator', () => {
        show(CATS, [prod('p9', 'One', 'c1', [variant('a', 'A', '', 0), variant('b', 'B', 'ONLY', 1)])]);
        expect(cells(rowOf('One'))[3]).toBe('ONLY');
    });

    test('a product whose category is unknown shows an empty category cell', () => {
        show(CATS, [prod('p9', 'Orphan', 'gone')]);
        expect(cells(rowOf('Orphan'))[1]).toBe('');
    });

    test('rendering does not mutate the store variants order', () => {
        const p = prod('p9', 'X', 'c1', [variant('b', 'B', 'S2', 1), variant('a', 'A', 'S1', 0)]);
        show(CATS, [p]);
        expect(p.variants.map((v) => v.id)).toEqual(['b', 'a']);
    });
});

describe('product dialog: create', () => {
    test('defaults to the first category and lists every category', () => {
        show();
        fireEvent.click(textBtn('New product'));
        expect(screen.getByRole('heading', {name: 'New product'})).toBeTruthy();
        const sel = within(dialog()).getByLabelText('Category') as HTMLSelectElement;
        expect(sel.value).toBe('c1');
        expect(Array.from(sel.options, (o) => o.textContent)).toEqual(['Shirts', 'Hats', 'Shoes']);
        expect(variantNames()).toEqual([]);
    });

    test('Create is disabled for an empty or whitespace-only name, enabled with a name', () => {
        show();
        fireEvent.click(textBtn('New product'));
        expect(textBtn('Create').disabled).toBe(true);
        setInput('Name', '   ');
        expect(textBtn('Create').disabled).toBe(true);
        setInput('Name', 'Scarf');
        expect(textBtn('Create').disabled).toBe(false);
    });

    test('an empty variant name disables Create; filling it enables; SKU may stay empty', () => {
        show();
        fireEvent.click(textBtn('New product'));
        setInput('Name', 'Scarf');
        fireEvent.click(textBtn('Add variant'));
        expect(textBtn('Create').disabled).toBe(true);
        setInput('Variant 1 name', '  ');
        expect(textBtn('Create').disabled).toBe(true);
        setInput('Variant 1 name', 'Wool');
        expect(textBtn('Create').disabled).toBe(false);
    });

    test('submitting the form while invalid does not call saveProduct', () => {
        show();
        fireEvent.click(textBtn('New product'));
        fireEvent.submit(dialog());
        expect(mSave).not.toHaveBeenCalled();
    });

    test('zero variants submits an empty variants array and closes', async () => {
        show();
        fireEvent.click(textBtn('New product'));
        setInput('Name', 'Plain');
        fireEvent.click(textBtn('Create'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mSave).toHaveBeenCalledTimes(1);
        expect(mSave).toHaveBeenCalledWith('', {name: 'Plain', category_id: 'c1', variants: []});
    });

    test('create sends variants without ids, in row order, with the chosen category', async () => {
        show();
        fireEvent.click(textBtn('New product'));
        setInput('Name', 'Scarf');
        fireEvent.change(within(dialog()).getByLabelText('Category'), {target: {value: 'c3'}});
        fireEvent.click(textBtn('Add variant'));
        fireEvent.click(textBtn('Add variant'));
        setInput('Variant 1 name', 'Wool');
        setInput('Variant 1 SKU', 'SC-W');
        setInput('Variant 2 name', 'Silk');
        fireEvent.click(btn('Move variant 2 up'));
        fireEvent.click(textBtn('Create'));
        await waitFor(() => expect(mSave).toHaveBeenCalledTimes(1));
        const [id, input] = mSave.mock.calls[0];
        expect(id).toBe('');
        expect(input).toEqual({name: 'Scarf', category_id: 'c3', variants: [{name: 'Silk', sku: ''}, {name: 'Wool', sku: 'SC-W'}]});
        for (const v of input.variants) {
            expect('id' in v).toBe(false);
        }
    });

    test('double submit calls saveProduct once while pending', async () => {
        let resolve: () => void = () => {};
        mSave.mockReturnValue(new Promise<void>((r) => {
            resolve = r;
        }));
        show();
        fireEvent.click(textBtn('New product'));
        setInput('Name', 'Scarf');
        fireEvent.submit(dialog());
        fireEvent.submit(dialog());
        expect(mSave).toHaveBeenCalledTimes(1);
        expect(textBtn('Create').disabled).toBe(true);
        await act(async () => resolve());
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('product dialog: edit and variant rows', () => {
    const openEdit = () => fireEvent.click(btn('Edit Tee'));

    test('prefills name, category and variants sorted by position', () => {
        show();
        openEdit();
        expect(screen.getByRole('heading', {name: 'Edit product'})).toBeTruthy();
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Tee');
        expect((within(dialog()).getByLabelText('Category') as HTMLSelectElement).value).toBe('c1');
        expect(variantNames()).toEqual(['Red', 'Blue', 'Green']);
        expect((screen.getByLabelText('Variant 1 SKU') as HTMLInputElement).value).toBe('R-1');
    });

    test('edit of a non-first-category product keeps its own category', () => {
        show();
        fireEvent.click(btn('Edit Cap'));
        expect((within(dialog()).getByLabelText('Category') as HTMLSelectElement).value).toBe('c2');
    });

    test('first row cannot move up and last row cannot move down; middle can do both', () => {
        show();
        openEdit();
        expect(btn('Move variant 1 up').disabled).toBe(true);
        expect(btn('Move variant 1 down').disabled).toBe(false);
        expect(btn('Move variant 2 up').disabled).toBe(false);
        expect(btn('Move variant 2 down').disabled).toBe(false);
        expect(btn('Move variant 3 up').disabled).toBe(false);
        expect(btn('Move variant 3 down').disabled).toBe(true);
    });

    test('a single row can move neither way', () => {
        show();
        fireEvent.click(btn('Edit Polo'));
        expect(btn('Move variant 1 up').disabled).toBe(true);
        expect(btn('Move variant 1 down').disabled).toBe(true);
    });

    test('clicking disabled edge buttons changes nothing', () => {
        show();
        openEdit();
        fireEvent.click(btn('Move variant 1 up'));
        fireEvent.click(btn('Move variant 3 down'));
        expect(variantNames()).toEqual(['Red', 'Blue', 'Green']);
    });

    test('moving the last row up then the first row down; ids follow their rows', async () => {
        show();
        openEdit();
        fireEvent.click(btn('Move variant 3 up'));
        expect(variantNames()).toEqual(['Red', 'Green', 'Blue']);
        fireEvent.click(btn('Move variant 1 down'));
        expect(variantNames()).toEqual(['Green', 'Red', 'Blue']);
        expect(btn('Move variant 3 down').disabled).toBe(true);
        expect(btn('Move variant 1 up').disabled).toBe(true);
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mSave).toHaveBeenCalledTimes(1));
        expect(mSave).toHaveBeenCalledWith('p1', {
            name: 'Tee',
            category_id: 'c1',
            variants: [{id: 'v3', name: 'Green', sku: 'G-1'}, {id: 'v1', name: 'Red', sku: 'R-1'}, {id: 'v2', name: 'Blue', sku: ''}],
        });
    });

    test('an edited row keeps its id after moving', async () => {
        show();
        openEdit();
        setInput('Variant 2 name', 'Navy');
        fireEvent.click(btn('Move variant 2 up'));
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mSave).toHaveBeenCalledTimes(1));
        expect(mSave.mock.calls[0][1].variants[0]).toEqual({id: 'v2', name: 'Navy', sku: ''});
    });

    test('remove the middle row; remaining rows renumber and keep their ids', async () => {
        show();
        openEdit();
        fireEvent.click(btn('Remove variant 2'));
        expect(variantNames()).toEqual(['Red', 'Green']);
        expect(screen.queryByLabelText('Variant 3 name')).toBeNull();
        expect(btn('Move variant 2 down').disabled).toBe(true);
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mSave).toHaveBeenCalledTimes(1));
        expect(mSave.mock.calls[0][1].variants).toEqual([{id: 'v1', name: 'Red', sku: 'R-1'}, {id: 'v3', name: 'Green', sku: 'G-1'}]);
    });

    test('removing every row in edit submits zero variants', async () => {
        show();
        openEdit();
        fireEvent.click(btn('Remove variant 1'));
        fireEvent.click(btn('Remove variant 1'));
        fireEvent.click(btn('Remove variant 1'));
        expect(variantNames()).toEqual([]);
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mSave).toHaveBeenCalledWith('p1', {name: 'Tee', category_id: 'c1', variants: []}));
    });

    test('a new row added in edit has no id, existing rows keep theirs', async () => {
        show();
        fireEvent.click(btn('Edit Polo'));
        fireEvent.click(textBtn('Add variant'));
        setInput('Variant 2 name', 'Extra');
        fireEvent.click(btn('Move variant 2 up'));
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mSave).toHaveBeenCalledTimes(1));
        const vs = mSave.mock.calls[0][1].variants;
        expect(vs).toEqual([{name: 'Extra', sku: ''}, {id: 'w1', name: 'Only', sku: ''}]);
        expect('id' in vs[0]).toBe(false);
    });

    test('clearing an existing variant name disables Save', () => {
        show();
        openEdit();
        expect(textBtn('Save').disabled).toBe(false);
        setInput('Variant 3 name', '');
        expect(textBtn('Save').disabled).toBe(true);
    });

    test('Escape closes without saving; reopening starts fresh from the store', () => {
        show();
        openEdit();
        setInput('Name', 'Changed');
        fireEvent.click(btn('Remove variant 1'));
        fireEvent.keyDown(dialog(), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mSave).not.toHaveBeenCalled();
        openEdit();
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Tee');
        expect(variantNames()).toEqual(['Red', 'Blue', 'Green']);
    });

    test('a non-Escape key does not close', () => {
        show();
        openEdit();
        fireEvent.keyDown(dialog(), {key: 'Enter'});
        expect(screen.getByRole('dialog')).toBeTruthy();
    });

    test('Cancel closes without saving', () => {
        show();
        openEdit();
        fireEvent.click(textBtn('Cancel'));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mSave).not.toHaveBeenCalled();
    });

    test('Escape is ignored while a save is pending', async () => {
        let resolve: () => void = () => {};
        mSave.mockReturnValue(new Promise<void>((r) => {
            resolve = r;
        }));
        show();
        openEdit();
        fireEvent.click(textBtn('Save'));
        fireEvent.keyDown(dialog(), {key: 'Escape'});
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(textBtn('Cancel').disabled).toBe(true);
        await act(async () => resolve());
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('saveProduct error shows in the dialog ErrorBanner, dialog stays open, edits kept, retry allowed', async () => {
        mSave.mockRejectedValueOnce(new Error('sku taken'));
        show();
        openEdit();
        setInput('Name', 'Tee 2');
        fireEvent.click(textBtn('Save'));
        const alert = await within(dialog()).findByRole('alert');
        expect(alert.textContent).toBe('sku taken');
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Tee 2');
        expect(textBtn('Save').disabled).toBe(false);
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mSave).toHaveBeenCalledTimes(2);
    });

    test('a non-Error rejection shows "Something went wrong"', async () => {
        mSave.mockRejectedValueOnce('boom');
        show();
        openEdit();
        fireEvent.click(textBtn('Save'));
        expect((await within(dialog()).findByRole('alert')).textContent).toBe('Something went wrong');
    });
});

describe('delete', () => {
    test('Delete asks for confirmation inline, without calling removeProduct', () => {
        show();
        fireEvent.click(btn('Delete Tee'));
        expect(screen.getByText('Delete "Tee"?')).toBeTruthy();
        expect(mRemove).not.toHaveBeenCalled();
        expect(screen.queryByLabelText('Delete Tee')).toBeNull();
        expect(btn('Delete Cap')).toBeTruthy();
    });

    test('Cancel delete returns to the trash button and never calls removeProduct', () => {
        show();
        fireEvent.click(btn('Delete Tee'));
        fireEvent.click(btn('Cancel delete'));
        expect(screen.queryByText('Delete "Tee"?')).toBeNull();
        expect(btn('Delete Tee')).toBeTruthy();
        expect(mRemove).not.toHaveBeenCalled();
    });

    test('confirming on another row moves the confirm there', () => {
        show();
        fireEvent.click(btn('Delete Tee'));
        fireEvent.click(btn('Delete Cap'));
        expect(screen.queryByText('Delete "Tee"?')).toBeNull();
        expect(screen.getByText('Delete "Cap"?')).toBeTruthy();
    });

    test('double-click on Confirm delete calls removeProduct once with the id', async () => {
        let resolve: () => void = () => {};
        mRemove.mockReturnValue(new Promise<void>((r) => {
            resolve = r;
        }));
        show();
        fireEvent.click(btn('Delete Cap'));
        const confirm = btn('Confirm delete Cap');
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        expect(mRemove).toHaveBeenCalledTimes(1);
        expect(mRemove).toHaveBeenCalledWith('p2');
        expect(confirm.disabled).toBe(true);
        await act(async () => resolve());
        expect(screen.queryByLabelText('Confirm delete Cap')).toBeNull();
    });

    test('removeProduct error shows in the ErrorBanner; a later success clears it', async () => {
        mRemove.mockRejectedValueOnce(new Error('product in use'));
        show();
        fireEvent.click(btn('Delete Tee'));
        fireEvent.click(btn('Confirm delete Tee'));
        expect((await screen.findByRole('alert')).textContent).toBe('product in use');
        expect(btn('Delete Tee')).toBeTruthy();
        fireEvent.click(btn('Delete Tee'));
        fireEvent.click(btn('Confirm delete Tee'));
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
        expect(mRemove).toHaveBeenCalledTimes(2);
    });

    test('after a failed delete the confirm is usable again (not stuck pending)', async () => {
        mRemove.mockRejectedValueOnce(new Error('x'));
        show();
        fireEvent.click(btn('Delete Tee'));
        fireEvent.click(btn('Confirm delete Tee'));
        await screen.findByRole('alert');
        fireEvent.click(btn('Delete Tee'));
        expect(btn('Confirm delete Tee').disabled).toBe(false);
    });
});

describe('source guards', () => {
    const src = fs.readFileSync(path.join(__dirname, 'products_tab.tsx'), 'utf8');

    it('uses no sp.errorText and no toLocale*String', () => {
        expect(src.includes('sp.errorText')).toBe(false);
        expect((/toLocale\w*String/).test(src)).toBe(false);
    });

    it('uses only the allowed icons', () => {
        const allowed = new Set(['archive-outline', 'plus', 'pencil-outline', 'trash-can-outline', 'chevron-up', 'chevron-down', 'close']);
        const used = [
            ...Array.from(src.matchAll(/icon\('([^']+)'\)/g), (m) => m[1]),
            ...Array.from(src.matchAll(/icon-([a-z0-9-]+)/g), (m) => m[1]),
        ];
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((n) => !allowed.has(n))).toEqual([]);
    });
});
