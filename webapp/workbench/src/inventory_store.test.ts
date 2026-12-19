// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {getInventoryState, loadInventory, productsInCategory, removeCategory, removeProduct, saveCategory, saveProduct} from './inventory_store';
import type {Product, ProductCategory} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const category = (id: string): ProductCategory => ({id, team_id: 't', name: id, create_at: 0, update_at: 0});
const product = (id: string, categoryId = 'c'): Product => ({id, team_id: 't', category_id: categoryId, name: id, variants: [], create_at: 0, update_at: 0});

test('loadInventory fills both lists; stale team ignored', async () => {
    let release: (v: ProductCategory[]) => void = () => undefined;
    mocked.listProductCategories.mockReturnValueOnce(new Promise((r) => {
        release = r;
    }));
    mocked.listProducts.mockResolvedValueOnce([product('stale')]);
    const first = loadInventory('slow');
    mocked.listProductCategories.mockResolvedValue([category('c')]);
    mocked.listProducts.mockResolvedValue([product('p')]);
    await loadInventory('fast');
    release([category('old')]);
    await first;
    expect(getInventoryState().teamId).toBe('fast');
    expect(getInventoryState().categories.map((c) => c.id)).toEqual(['c']);
    expect(getInventoryState().products.map((p) => p.id)).toEqual(['p']);
    expect(getInventoryState().loading).toBe(false);
});

test('load rejection sets error', async () => {
    mocked.listProductCategories.mockRejectedValueOnce(new Error('down'));
    await loadInventory('fast');
    expect(getInventoryState().error).toBe('down');
    expect(getInventoryState().loading).toBe(false);
});

test('saveCategory creates for empty id, renames otherwise, then reloads', async () => {
    mocked.listProductCategories.mockResolvedValue([category('c')]);
    mocked.listProducts.mockResolvedValue([]);
    mocked.createProductCategory.mockResolvedValue(category('c'));
    mocked.renameProductCategory.mockResolvedValue(category('c'));
    mocked.listProducts.mockClear();
    await saveCategory('', 'n');
    expect(mocked.createProductCategory).toHaveBeenCalledWith('fast', 'n');
    await saveCategory('c', 'm');
    expect(mocked.renameProductCategory).toHaveBeenCalledWith('c', 'm');
    expect(mocked.listProducts).toHaveBeenCalledTimes(2);
});

test('saveProduct creates for empty id, puts otherwise, then reloads', async () => {
    mocked.createProduct.mockResolvedValue(product('p'));
    mocked.putProduct.mockResolvedValue(product('p'));
    mocked.listProducts.mockClear();
    const input = {name: 'n', category_id: 'c', variants: [{name: 'A', sku: ''}]};
    await saveProduct('', input);
    expect(mocked.createProduct).toHaveBeenCalledWith('fast', input);
    await saveProduct('p', input);
    expect(mocked.putProduct).toHaveBeenCalledWith('p', input);
    expect(mocked.listProducts).toHaveBeenCalledTimes(2);
});

test('removeCategory and removeProduct call the client and reload', async () => {
    mocked.deleteProductCategory.mockResolvedValue(undefined);
    mocked.deleteProduct.mockResolvedValue(undefined);
    mocked.listProducts.mockClear();
    await removeCategory('c');
    await removeProduct('p');
    expect(mocked.deleteProductCategory).toHaveBeenCalledWith('c');
    expect(mocked.deleteProduct).toHaveBeenCalledWith('p');
    expect(mocked.listProducts).toHaveBeenCalledTimes(2);
});

test('rejected mutation sets error, rethrows, and does not reload', async () => {
    mocked.deleteProductCategory.mockRejectedValueOnce(new Error('has products'));
    mocked.listProducts.mockClear();
    await expect(removeCategory('c')).rejects.toThrow('has products');
    expect(getInventoryState().error).toBe('has products');
    expect(mocked.listProducts).not.toHaveBeenCalled();
});

test('productsInCategory filters by category; all returns everything', () => {
    const ps = [product('a', 'c1'), product('b', 'c2')];
    expect(productsInCategory(ps, 'all')).toHaveLength(2);
    expect(productsInCategory(ps, 'c1').map((p) => p.id)).toEqual(['a']);
    expect(productsInCategory(ps, 'zz')).toEqual([]);
});
