// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import type {ProductInput} from './types';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

type FetchInit = {method: string; headers: Record<string, string>; credentials: string; body: unknown};
type Res = {ok: boolean; status: number; statusText: string; json: () => Promise<unknown>};

function res(status: number, body?: unknown, statusText = ''): Res {
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText,
        json: async () => {
            if (body === undefined) {
                throw new SyntaxError('Unexpected token < in JSON');
            }
            return body;
        },
    };
}

function mockFetch(status: number, body?: unknown, statusText = '') {
    const fn = jest.fn().mockResolvedValue(res(status, body, statusText));
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

function init(fn: jest.Mock, i = 0): FetchInit {
    return fn.mock.calls[i][1] as FetchInit;
}

function url(fn: jest.Mock, i = 0): string {
    return fn.mock.calls[i][0] as string;
}

function clearCsrf() {
    document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
}

const PRODUCT_IN: ProductInput = {
    name: 'T-shirt',
    category_id: 'c1',
    variants: [{name: 'Red / XL', sku: 'TS-R-XL'}, {name: 'Blue / M', sku: ''}],
};

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

afterEach(() => {
    delete (window as unknown as {basename?: string}).basename;
});

// One entry per id-bearing H11 call: [name, invoke with id, method, path for id].
type Case = [string, (id: string) => Promise<unknown>, string, (seg: string) => string];
const ID_CASES: Case[] = [
    ['listProductCategories', (id) => client.listProductCategories(id), 'GET', (s) => `/teams/${s}/product-categories`],
    ['createProductCategory', (id) => client.createProductCategory(id, 'Shirts'), 'POST', (s) => `/teams/${s}/product-categories`],
    ['renameProductCategory', (id) => client.renameProductCategory(id, 'Shirts'), 'PATCH', (s) => `/product-categories/${s}`],
    ['deleteProductCategory', (id) => client.deleteProductCategory(id), 'DELETE', (s) => `/product-categories/${s}`],
    ['listProducts', (id) => client.listProducts(id), 'GET', (s) => `/teams/${s}/products`],
    ['createProduct', (id) => client.createProduct(id, PRODUCT_IN), 'POST', (s) => `/teams/${s}/products`],
    ['putProduct', (id) => client.putProduct(id, PRODUCT_IN), 'PUT', (s) => `/products/${s}`],
    ['deleteProduct', (id) => client.deleteProduct(id), 'DELETE', (s) => `/products/${s}`],
];

describe('pathSeg on every H11 id', () => {
    test.each(ID_CASES)('%s: exact method and path for a plain id', async (_n, invoke, method, path) => {
        const fn = mockFetch(200, {});
        await invoke('id1');
        expect(fn).toHaveBeenCalledTimes(1);
        expect(init(fn).method).toBe(method);
        expect(url(fn)).toBe(BASE + path('id1'));
    });

    test.each(ID_CASES)('%s: rejects "", "." and ".." with ApiError 400 and sends nothing', async (_n, invoke) => {
        const fn = mockFetch(200, {});
        for (const bad of ['', '.', '..']) {
            // eslint-disable-next-line no-await-in-loop
            const err = await invoke(bad).then(() => null, (e) => e);
            expect(err).toBeInstanceOf(client.ApiError);
            expect(err).toMatchObject({status: 400, message: 'invalid id'});
        }
        expect(fn).not.toHaveBeenCalled();
    });

    test.each(ID_CASES)('%s: encodes "/", "?", "#", "%%" and a Windows backslash in the id', async (_n, invoke, _m, path) => {
        const fn = mockFetch(200, {});
        await invoke('a/b?c#d');
        await invoke('..\\x');
        await invoke('../t2');
        await invoke('50%');
        expect(url(fn, 0)).toBe(BASE + path('a%2Fb%3Fc%23d'));
        expect(url(fn, 1)).toBe(BASE + path('..%5Cx'));
        expect(url(fn, 2)).toBe(BASE + path('..%2Ft2'));
        expect(url(fn, 3)).toBe(BASE + path('50%25'));
    });

    test.each(ID_CASES)('%s: dot-like ids that are not exactly "." or ".." are sent', async (_n, invoke, _m, path) => {
        const fn = mockFetch(200, {});
        await invoke('...');
        await invoke('.a');
        await invoke(' ');
        expect(url(fn, 0)).toBe(BASE + path('...'));
        expect(url(fn, 1)).toBe(BASE + path('.a'));
        expect(url(fn, 2)).toBe(BASE + path('%20'));
    });

    test('a window basename prefixes inventory routes', async () => {
        (window as unknown as {basename?: string}).basename = '/mm/';
        const fn = mockFetch(204);
        await client.deleteProduct('p1');
        await client.deleteProductCategory('c1');
        expect(url(fn, 0)).toBe(`/mm${BASE}/products/p1`);
        expect(url(fn, 1)).toBe(`/mm${BASE}/product-categories/c1`);
    });

    test('category and product routes are not swapped', async () => {
        const fn = mockFetch(200, []);
        await client.listProductCategories('t1');
        await client.listProducts('t1');
        expect(url(fn, 0)).toBe(`${BASE}/teams/t1/product-categories`);
        expect(url(fn, 1)).toBe(`${BASE}/teams/t1/products`);
    });
});

describe('headers and bodies', () => {
    const GETS: Array<[string, () => Promise<unknown>]> = [
        ['listProductCategories', () => client.listProductCategories('t1')],
        ['listProducts', () => client.listProducts('t1')],
    ];

    test.each(GETS)('%s: GET carries no body, no Content-Type, no CSRF', async (_n, invoke) => {
        const fn = mockFetch(200, []);
        await invoke();
        const i = init(fn);
        expect(i.method).toBe('GET');
        expect(i.body).toBeUndefined();
        expect(i.credentials).toBe('include');
        expect(i.headers).toEqual({'X-Requested-With': 'XMLHttpRequest'});
    });

    const BODY_WRITES: Array<[string, () => Promise<unknown>, string, unknown]> = [
        ['createProductCategory', () => client.createProductCategory('t1', 'Shirts'), 'POST', {name: 'Shirts'}],
        ['renameProductCategory', () => client.renameProductCategory('c1', 'Tops'), 'PATCH', {name: 'Tops'}],
        ['createProduct', () => client.createProduct('t1', PRODUCT_IN), 'POST', PRODUCT_IN],
        ['putProduct', () => client.putProduct('p1', PRODUCT_IN), 'PUT', PRODUCT_IN],
    ];

    test.each(BODY_WRITES)('%s: exact JSON body plus CSRF, Content-Type and X-Requested-With', async (_n, invoke, method, body) => {
        const fn = mockFetch(200, {});
        await invoke();
        const i = init(fn);
        expect(i.method).toBe(method);
        expect(i.credentials).toBe('include');
        expect(i.headers).toEqual({
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/json',
            'X-CSRF-Token': 'tok123',
        });
        expect(JSON.parse(i.body as string)).toEqual(body);
    });

    test('renameProductCategory body is exactly {name}: no id or team_id leaks in', async () => {
        const fn = mockFetch(200, {});
        await client.renameProductCategory('c1', 'Tops');
        expect(Object.keys(JSON.parse(init(fn).body as string))).toEqual(['name']);
    });

    test('createProductCategory body is exactly {name}: team id stays in the path', async () => {
        const fn = mockFetch(201, {});
        await client.createProductCategory('t1', 'Shirts');
        expect(Object.keys(JSON.parse(init(fn).body as string))).toEqual(['name']);
    });

    test('category name is sent verbatim: empty, whitespace, unicode and quotes untouched', async () => {
        const fn = mockFetch(201, {});
        await client.createProductCategory('t1', '');
        await client.renameProductCategory('c1', '  Hüte "x" ');
        expect(JSON.parse(init(fn, 0).body as string)).toEqual({name: ''});
        expect(JSON.parse(init(fn, 1).body as string)).toEqual({name: '  Hüte "x" '});
    });

    test('createProduct body keys are exactly the snake_case ProductInput keys', async () => {
        const fn = mockFetch(201, {});
        await client.createProduct('t1', PRODUCT_IN);
        expect(Object.keys(JSON.parse(init(fn).body as string)).sort()).toEqual(['category_id', 'name', 'variants']);
    });

    test('putProduct is a full replace: keeps variant ids and order; a new variant has no id key', async () => {
        const fn = mockFetch(200, {});
        await client.putProduct('p1', {
            name: 'T-shirt',
            category_id: 'c2',
            variants: [{name: 'New', sku: 'N1'}, {id: 'v1', name: 'Red / XL', sku: 'TS-R-XL'}],
        });
        const body = JSON.parse(init(fn).body as string);
        expect(body.name).toBe('T-shirt');
        expect(body.category_id).toBe('c2');
        expect(body.variants.map((v: {name: string}) => v.name)).toEqual(['New', 'Red / XL']);
        expect(body.variants[0]).not.toHaveProperty('id');
        expect(body.variants[1]).toEqual({id: 'v1', name: 'Red / XL', sku: 'TS-R-XL'});
    });

    test('putProduct passes an empty-string variant id and empty sku through untouched', async () => {
        const fn = mockFetch(200, {});
        await client.putProduct('p1', {...PRODUCT_IN, variants: [{id: '', name: 'New', sku: ''}]});
        expect(JSON.parse(init(fn).body as string).variants).toEqual([{id: '', name: 'New', sku: ''}]);
    });

    test('putProduct with zero variants still sends an empty variants array', async () => {
        const fn = mockFetch(200, {});
        await client.putProduct('p1', {...PRODUCT_IN, variants: []});
        expect(JSON.parse(init(fn).body as string)).toEqual({name: 'T-shirt', category_id: 'c1', variants: []});
    });

    test('createProduct and putProduct do not mutate the caller input', async () => {
        mockFetch(200, {});
        const input: ProductInput = {...PRODUCT_IN, variants: [{id: 'v1', name: 'A', sku: 'S'}]};
        const snapshot = JSON.parse(JSON.stringify(input));
        await client.createProduct('t1', input);
        await client.putProduct('p1', input);
        expect(input).toEqual(snapshot);
    });

    const DELETES: Array<[string, () => Promise<unknown>]> = [
        ['deleteProductCategory', () => client.deleteProductCategory('c1')],
        ['deleteProduct', () => client.deleteProduct('p1')],
    ];

    test.each(DELETES)('%s: CSRF header, no body, resolves undefined on 204', async (_n, invoke) => {
        const fn = mockFetch(204);
        await expect(invoke()).resolves.toBeUndefined();
        const i = init(fn);
        expect(i.method).toBe('DELETE');
        expect(i.body).toBeUndefined();
        expect(i.headers).toEqual({'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-Token': 'tok123'});
    });

    test('without a CSRF cookie an inventory write omits the CSRF header', async () => {
        clearCsrf();
        const fn = mockFetch(200, {});
        await client.renameProductCategory('c1', 'x');
        await client.putProduct('p1', PRODUCT_IN);
        for (const i of [0, 1]) {
            expect(init(fn, i).headers['X-CSRF-Token']).toBeUndefined();
            expect(init(fn, i).headers['X-Requested-With']).toBe('XMLHttpRequest');
        }
    });
});

describe('responses', () => {
    test('listProducts returns the server array as is, variants included', async () => {
        const products = [{
            id: 'p1',
            team_id: 't1',
            category_id: 'c1',
            name: 'T-shirt',
            variants: [{id: 'v1', product_id: 'p1', name: 'Red / XL', sku: 'TS-R-XL', position: 0}],
            create_at: 1,
            update_at: 2,
        }];
        mockFetch(200, products);
        await expect(client.listProducts('t1')).resolves.toEqual(products);
    });

    test('listProductCategories with an empty team resolves []', async () => {
        mockFetch(200, []);
        await expect(client.listProductCategories('t1')).resolves.toEqual([]);
    });

    test('createProductCategory resolves the created category on 201', async () => {
        const cat = {id: 'c1', team_id: 't1', name: 'Shirts', create_at: 1, update_at: 1};
        mockFetch(201, cat);
        await expect(client.createProductCategory('t1', 'Shirts')).resolves.toEqual(cat);
    });
});

describe('server errors map to ApiError', () => {
    test('403 JSON error on listProducts keeps status and server message', async () => {
        mockFetch(403, {error: 'no access'});
        const err = await client.listProducts('t1').then(() => null, (e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 403, message: 'no access'});
    });

    test('409 on createProductCategory keeps the name-used message', async () => {
        mockFetch(409, {error: 'category name already used'});
        await expect(client.createProductCategory('t1', 'Shirts')).rejects.toMatchObject({status: 409, message: 'category name already used'});
    });

    test('409 on deleteProductCategory keeps the has-products message', async () => {
        mockFetch(409, {error: 'category has products'});
        await expect(client.deleteProductCategory('c1')).rejects.toMatchObject({status: 409, message: 'category has products'});
    });

    test('409 on putProduct keeps the sku-used message', async () => {
        mockFetch(409, {error: 'sku already used'});
        await expect(client.putProduct('p1', PRODUCT_IN)).rejects.toMatchObject({status: 409, message: 'sku already used'});
    });

    test('404 with a non-JSON body falls back to status text', async () => {
        mockFetch(404, undefined, 'Not Found');
        await expect(client.deleteProduct('p1')).rejects.toMatchObject({status: 404, message: 'Not Found'});
    });

    test('200 with an unparseable body is "invalid response"', async () => {
        mockFetch(200);
        await expect(client.listProductCategories('t1')).rejects.toMatchObject({status: 200, message: 'invalid response'});
    });

    test('a network failure propagates the fetch rejection unchanged', async () => {
        const boom = new TypeError('Failed to fetch');
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(boom);
        await expect(client.renameProductCategory('c1', 'x')).rejects.toBe(boom);
    });
});
