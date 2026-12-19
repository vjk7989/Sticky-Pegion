// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {
    getInventoryState,
    loadInventory,
    productsInCategory,
    removeCategory,
    removeProduct,
    saveCategory,
    saveProduct,
} from './inventory_store';
import type {Product, ProductCategory, ProductInput} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const cat = (id: string): ProductCategory => ({id, team_id: 't', name: id, create_at: 0, update_at: 0});
const product = (id: string, categoryId = 'c1'): Product => ({id, team_id: 't', category_id: categoryId, name: id, variants: [], create_at: 0, update_at: 0});

type Deferred<T> = {promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void};
function deferred<T>(): Deferred<T> {
    let resolve: (v: T) => void = () => undefined;
    let reject: (e: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

async function seed(teamId: string, categories: ProductCategory[], products: Product[]) {
    mocked.listProductCategories.mockResolvedValue(categories);
    mocked.listProducts.mockResolvedValue(products);
    await loadInventory(teamId);
    mocked.listProductCategories.mockClear();
    mocked.listProducts.mockClear();
}

const productInput: ProductInput = {name: 'N', category_id: 'c1', variants: [{name: 'Red', sku: 'R1'}]};

beforeEach(() => {
    jest.resetAllMocks();
});

describe('loadInventory', () => {
    test('state has exactly teamId, categories, products, loading, error', async () => {
        await seed('load-1', [cat('c1')], [product('p1')]);
        const s = getInventoryState();
        expect(Object.keys(s).sort()).toEqual(['categories', 'error', 'loading', 'products', 'teamId']);
        expect(s.teamId).toBe('load-1');
        expect(s.categories.map((c) => c.id)).toEqual(['c1']);
        expect(s.products.map((p) => p.id)).toEqual(['p1']);
        expect(s.loading).toBe(false);
        expect(s.error).toBe('');
    });

    test('both lists are requested with the new team id, in parallel', async () => {
        const c = deferred<ProductCategory[]>();
        mocked.listProductCategories.mockReturnValue(c.promise);
        mocked.listProducts.mockResolvedValue([]);
        const p = loadInventory('load-2');
        expect(mocked.listProductCategories).toHaveBeenCalledWith('load-2');
        expect(mocked.listProducts).toHaveBeenCalledWith('load-2');
        c.resolve([]);
        await p;
    });

    test('loading is true in flight; a team switch clears the old team data at once', async () => {
        await seed('load-3a', [cat('c1')], [product('p1')]);
        const c = deferred<ProductCategory[]>();
        mocked.listProductCategories.mockReturnValue(c.promise);
        mocked.listProducts.mockResolvedValue([]);
        const p = loadInventory('load-3b');
        const mid = getInventoryState();
        expect(mid.teamId).toBe('load-3b');
        expect(mid.loading).toBe(true);
        expect(mid.categories).toEqual([]);
        expect(mid.products).toEqual([]);
        c.resolve([]);
        await p;
        expect(getInventoryState().loading).toBe(false);
    });

    test('reload of the same team keeps current data while loading', async () => {
        await seed('load-4', [cat('c1')], [product('p1')]);
        const c = deferred<ProductCategory[]>();
        mocked.listProductCategories.mockReturnValue(c.promise);
        mocked.listProducts.mockResolvedValue([product('p1')]);
        const p = loadInventory('load-4');
        expect(getInventoryState().loading).toBe(true);
        expect(getInventoryState().categories.map((x) => x.id)).toEqual(['c1']);
        expect(getInventoryState().products.map((x) => x.id)).toEqual(['p1']);
        c.resolve([cat('c1')]);
        await p;
    });

    test('a failing categories load sets error text and clears loading; non-Error rejection gets generic text', async () => {
        mocked.listProductCategories.mockRejectedValue(new Error('boom'));
        mocked.listProducts.mockResolvedValue([]);
        await loadInventory('load-5');
        expect(getInventoryState().error).toBe('boom');
        expect(getInventoryState().loading).toBe(false);

        mocked.listProductCategories.mockRejectedValue('str');
        await loadInventory('load-5b');
        expect(getInventoryState().error).toBe('Request failed');
    });

    test('a failing products load alone also sets error and keeps no partial categories', async () => {
        mocked.listProductCategories.mockResolvedValue([cat('c1')]);
        mocked.listProducts.mockRejectedValue(new Error('products down'));
        await loadInventory('load-5c');
        const s = getInventoryState();
        expect(s.error).toBe('products down');
        expect(s.loading).toBe(false);
        expect(s.categories).toEqual([]);
    });

    test('loadInventory resolves (does not throw) when a list rejects', async () => {
        mocked.listProductCategories.mockRejectedValue(new Error('x'));
        mocked.listProducts.mockResolvedValue([]);
        await expect(loadInventory('load-5d')).resolves.toBeUndefined();
    });

    test('error is cleared at the start of the next load and stays clear after success', async () => {
        mocked.listProductCategories.mockRejectedValue(new Error('boom'));
        mocked.listProducts.mockResolvedValue([]);
        await loadInventory('load-6');
        expect(getInventoryState().error).toBe('boom');
        const c = deferred<ProductCategory[]>();
        mocked.listProductCategories.mockReturnValue(c.promise);
        const p = loadInventory('load-6');
        expect(getInventoryState().error).toBe('');
        c.resolve([cat('c1')]);
        await p;
        expect(getInventoryState().error).toBe('');
        expect(getInventoryState().categories.map((x) => x.id)).toEqual(['c1']);
    });

    test('stale guard: a slower earlier team load does not overwrite the later team data', async () => {
        const slowC = deferred<ProductCategory[]>();
        const slowP = deferred<Product[]>();
        mocked.listProductCategories.mockReturnValueOnce(slowC.promise).mockResolvedValueOnce([cat('cB')]);
        mocked.listProducts.mockReturnValueOnce(slowP.promise).mockResolvedValueOnce([product('pB')]);
        const first = loadInventory('stale-a');
        await loadInventory('stale-b');
        slowC.resolve([cat('cA')]);
        slowP.resolve([product('pA')]);
        await first;
        const s = getInventoryState();
        expect(s.teamId).toBe('stale-b');
        expect(s.categories.map((c) => c.id)).toEqual(['cB']);
        expect(s.products.map((p) => p.id)).toEqual(['pB']);
        expect(s.loading).toBe(false);
    });

    test('stale guard: a slower earlier team load that rejects sets no error on the later team', async () => {
        const slowC = deferred<ProductCategory[]>();
        mocked.listProductCategories.mockReturnValueOnce(slowC.promise).mockResolvedValueOnce([cat('cB')]);
        mocked.listProducts.mockResolvedValueOnce([]).mockResolvedValueOnce([product('pB')]);
        const first = loadInventory('stale-rej-a');
        await loadInventory('stale-rej-b');
        slowC.reject(new Error('old team failed'));
        await first;
        const s = getInventoryState();
        expect(s.teamId).toBe('stale-rej-b');
        expect(s.error).toBe('');
        expect(s.loading).toBe(false);
        expect(s.products.map((p) => p.id)).toEqual(['pB']);
    });

    test('stale guard: an earlier load that rejects while the later is in flight leaves loading true', async () => {
        const aC = deferred<ProductCategory[]>();
        const bC = deferred<ProductCategory[]>();
        mocked.listProductCategories.mockReturnValueOnce(aC.promise).mockReturnValueOnce(bC.promise);
        mocked.listProducts.mockResolvedValue([]);
        const first = loadInventory('inflight-a');
        const second = loadInventory('inflight-b');
        aC.reject(new Error('old'));
        await first;
        expect(getInventoryState().loading).toBe(true);
        expect(getInventoryState().error).toBe('');
        bC.resolve([cat('cB')]);
        await second;
        expect(getInventoryState().loading).toBe(false);
        expect(getInventoryState().categories.map((c) => c.id)).toEqual(['cB']);
    });

    test('stale guard: the later load still wins when the earlier load resolves first', async () => {
        const aC = deferred<ProductCategory[]>();
        const bC = deferred<ProductCategory[]>();
        mocked.listProductCategories.mockReturnValueOnce(aC.promise).mockReturnValueOnce(bC.promise);
        mocked.listProducts.mockResolvedValueOnce([product('pA')]).mockResolvedValueOnce([product('pB')]);
        const first = loadInventory('order-a');
        const second = loadInventory('order-b');
        aC.resolve([cat('cA')]);
        await first;
        expect(getInventoryState().categories).toEqual([]);
        bC.resolve([cat('cB')]);
        await second;
        const s = getInventoryState();
        expect(s.teamId).toBe('order-b');
        expect(s.categories.map((c) => c.id)).toEqual(['cB']);
        expect(s.products.map((p) => p.id)).toEqual(['pB']);
    });

    test('stale guard: a team switch drops the reload of a mutation made in the old team', async () => {
        await seed('mut-stale-a', [cat('c1')], []);
        const reload = deferred<ProductCategory[]>();
        mocked.createProductCategory.mockResolvedValue(cat('c2'));
        mocked.listProductCategories.mockReturnValueOnce(reload.promise).mockResolvedValueOnce([cat('cB')]);
        mocked.listProducts.mockResolvedValue([]);
        const save = saveCategory('', 'Hats');
        await new Promise((r) => setTimeout(r, 0));
        await loadInventory('mut-stale-b');
        reload.resolve([cat('c1'), cat('c2')]);
        await save;
        expect(getInventoryState().teamId).toBe('mut-stale-b');
        expect(getInventoryState().categories.map((c) => c.id)).toEqual(['cB']);
    });
});

describe('mutations', () => {
    test('saveCategory with id "" creates in the current team, then reloads both lists once', async () => {
        await seed('mut-1', [], []);
        mocked.createProductCategory.mockResolvedValue(cat('c1'));
        mocked.listProductCategories.mockResolvedValue([cat('c1')]);
        mocked.listProducts.mockResolvedValue([]);
        await saveCategory('', 'Shirts');
        expect(mocked.createProductCategory).toHaveBeenCalledWith('mut-1', 'Shirts');
        expect(mocked.renameProductCategory).not.toHaveBeenCalled();
        expect(mocked.listProductCategories).toHaveBeenCalledTimes(1);
        expect(mocked.listProductCategories).toHaveBeenCalledWith('mut-1');
        expect(mocked.listProducts).toHaveBeenCalledTimes(1);
        expect(getInventoryState().categories.map((c) => c.id)).toEqual(['c1']);
    });

    test('saveCategory with an id renames (PATCH) and never creates', async () => {
        await seed('mut-2', [cat('c1')], []);
        mocked.renameProductCategory.mockResolvedValue(cat('c1'));
        mocked.listProductCategories.mockResolvedValue([cat('c1')]);
        mocked.listProducts.mockResolvedValue([]);
        await saveCategory('c1', 'Tops');
        expect(mocked.renameProductCategory).toHaveBeenCalledWith('c1', 'Tops');
        expect(mocked.createProductCategory).not.toHaveBeenCalled();
        expect(mocked.listProductCategories).toHaveBeenCalledTimes(1);
    });

    test('saveProduct with id "" creates in the current team with the input as is', async () => {
        await seed('mut-3', [cat('c1')], []);
        mocked.createProduct.mockResolvedValue(product('p1'));
        mocked.listProductCategories.mockResolvedValue([cat('c1')]);
        mocked.listProducts.mockResolvedValue([product('p1')]);
        await saveProduct('', productInput);
        expect(mocked.createProduct).toHaveBeenCalledWith('mut-3', productInput);
        expect(mocked.putProduct).not.toHaveBeenCalled();
        expect(getInventoryState().products.map((p) => p.id)).toEqual(['p1']);
    });

    test('saveProduct with an id does a full PUT and never creates', async () => {
        await seed('mut-4', [cat('c1')], [product('p1')]);
        const input: ProductInput = {...productInput, variants: [{id: 'v1', name: 'Red', sku: 'R1'}, {name: 'Blue', sku: ''}]};
        mocked.putProduct.mockResolvedValue(product('p1'));
        mocked.listProductCategories.mockResolvedValue([cat('c1')]);
        mocked.listProducts.mockResolvedValue([product('p1')]);
        await saveProduct('p1', input);
        expect(mocked.putProduct).toHaveBeenCalledWith('p1', input);
        expect(mocked.createProduct).not.toHaveBeenCalled();
        expect(mocked.listProducts).toHaveBeenCalledTimes(1);
    });

    test('removeCategory and removeProduct delete by id and reload', async () => {
        await seed('mut-5', [cat('c1')], [product('p1')]);
        mocked.deleteProduct.mockResolvedValue(undefined);
        mocked.deleteProductCategory.mockResolvedValue(undefined);
        mocked.listProductCategories.mockResolvedValue([]);
        mocked.listProducts.mockResolvedValue([]);
        await removeProduct('p1');
        expect(mocked.deleteProduct).toHaveBeenCalledWith('p1');
        expect(mocked.listProducts).toHaveBeenCalledTimes(1);
        await removeCategory('c1');
        expect(mocked.deleteProductCategory).toHaveBeenCalledWith('c1');
        expect(mocked.listProductCategories).toHaveBeenCalledTimes(2);
        expect(getInventoryState().categories).toEqual([]);
        expect(getInventoryState().products).toEqual([]);
    });

    const FAILING: Array<[string, () => Promise<void>, () => jest.Mock]> = [
        ['saveCategory create', () => saveCategory('', 'x'), () => mocked.createProductCategory as unknown as jest.Mock],
        ['saveCategory rename', () => saveCategory('c1', 'x'), () => mocked.renameProductCategory as unknown as jest.Mock],
        ['removeCategory', () => removeCategory('c1'), () => mocked.deleteProductCategory as unknown as jest.Mock],
        ['saveProduct create', () => saveProduct('', productInput), () => mocked.createProduct as unknown as jest.Mock],
        ['saveProduct put', () => saveProduct('p1', productInput), () => mocked.putProduct as unknown as jest.Mock],
        ['removeProduct', () => removeProduct('p1'), () => mocked.deleteProduct as unknown as jest.Mock],
    ];

    test.each(FAILING)('%s: failure rethrows the same error, sets error, keeps data, does not reload', async (_n, invoke, apiFn) => {
        await seed('mut-fail', [cat('c1')], [product('p1')]);
        const err = new Error('409 conflict');
        apiFn().mockRejectedValue(err);
        await expect(invoke()).rejects.toBe(err);
        const s = getInventoryState();
        expect(s.error).toBe('409 conflict');
        expect(s.categories.map((c) => c.id)).toEqual(['c1']);
        expect(s.products.map((p) => p.id)).toEqual(['p1']);
        expect(mocked.listProductCategories).not.toHaveBeenCalled();
        expect(mocked.listProducts).not.toHaveBeenCalled();
    });

    test('a non-Error mutation rejection is rethrown as is with generic error text', async () => {
        await seed('mut-6', [], []);
        mocked.deleteProduct.mockRejectedValue('nope');
        await expect(removeProduct('p1')).rejects.toBe('nope');
        expect(getInventoryState().error).toBe('Request failed');
    });

    test('a successful mutation after a failed one clears the error through its reload', async () => {
        await seed('mut-7', [], []);
        mocked.createProductCategory.mockRejectedValueOnce(new Error('dup'));
        await expect(saveCategory('', 'x')).rejects.toThrow('dup');
        expect(getInventoryState().error).toBe('dup');
        mocked.createProductCategory.mockResolvedValue(cat('c1'));
        mocked.listProductCategories.mockResolvedValue([cat('c1')]);
        mocked.listProducts.mockResolvedValue([]);
        await saveCategory('', 'y');
        expect(getInventoryState().error).toBe('');
    });

    test('a mutation that succeeds but whose reload fails resolves and shows the reload error', async () => {
        await seed('mut-8', [cat('c1')], []);
        mocked.renameProductCategory.mockResolvedValue(cat('c1'));
        mocked.listProductCategories.mockRejectedValue(new Error('reload down'));
        mocked.listProducts.mockResolvedValue([]);
        await expect(saveCategory('c1', 'x')).resolves.toBeUndefined();
        expect(getInventoryState().error).toBe('reload down');
        expect(getInventoryState().loading).toBe(false);
    });
});

describe('productsInCategory', () => {
    const list = [product('p1', 'c1'), product('p2', 'c2'), product('p3', 'c1')];

    test('"all" returns every product in order', () => {
        expect(productsInCategory(list, 'all').map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    });

    test('a category id returns only its products, order kept', () => {
        expect(productsInCategory(list, 'c1').map((p) => p.id)).toEqual(['p1', 'p3']);
        expect(productsInCategory(list, 'c2').map((p) => p.id)).toEqual(['p2']);
    });

    test('an unknown id, "" and a case variant of "all" return []', () => {
        expect(productsInCategory(list, 'nope')).toEqual([]);
        expect(productsInCategory(list, '')).toEqual([]);
        expect(productsInCategory(list, 'ALL')).toEqual([]);
    });

    test('an empty product list returns [] for "all" and for an id', () => {
        expect(productsInCategory([], 'all')).toEqual([]);
        expect(productsInCategory([], 'c1')).toEqual([]);
    });

    test('never mutates the input array or its products', () => {
        const frozen = Object.freeze(list.map((p) => Object.freeze({...p})));
        const snapshot = JSON.parse(JSON.stringify(frozen));
        productsInCategory(frozen as Product[], 'all');
        productsInCategory(frozen as Product[], 'c1');
        productsInCategory(frozen as Product[], 'x');
        expect(JSON.parse(JSON.stringify(frozen))).toEqual(snapshot);
    });

    test('a filtered result is a new array: changing it does not change the input', () => {
        const input = [...list];
        const out = productsInCategory(input, 'c1');
        out.pop();
        expect(input.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    });
});
