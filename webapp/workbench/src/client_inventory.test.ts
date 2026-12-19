// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

function mockFetch(status: number, body?: unknown) {
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText: '',
        json: async () => {
            if (body === undefined) {
                throw new Error('no body');
            }
            return body;
        },
    });
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

test('H11 inventory calls use the contract method, URL and body', async () => {
    const fn = mockFetch(200, {});
    const input = {name: 'Tee', category_id: 'c1', variants: [{name: 'Red', sku: 'R1'}]};
    await client.listProductCategories('t1');
    await client.createProductCategory('t1', 'Shirts');
    await client.renameProductCategory('c1', 'Tops');
    await client.deleteProductCategory('c1');
    await client.listProducts('t1');
    await client.createProduct('t1', input);
    await client.putProduct('p1', input);
    await client.deleteProduct('p1');
    const calls = fn.mock.calls.map(([url, init]) => `${init.method} ${url} ${init.body ?? ''}`);
    expect(calls).toEqual([
        `GET ${BASE}/teams/t1/product-categories `,
        `POST ${BASE}/teams/t1/product-categories {"name":"Shirts"}`,
        `PATCH ${BASE}/product-categories/c1 {"name":"Tops"}`,
        `DELETE ${BASE}/product-categories/c1 `,
        `GET ${BASE}/teams/t1/products `,
        `POST ${BASE}/teams/t1/products ${JSON.stringify(input)}`,
        `PUT ${BASE}/products/p1 ${JSON.stringify(input)}`,
        `DELETE ${BASE}/products/p1 `,
    ]);
});

test('H11 write calls send the CSRF header', async () => {
    const fn = mockFetch(200, {});
    await client.createProductCategory('t1', 'x');
    expect(fn.mock.calls[0][1].headers['X-CSRF-Token']).toBe('tok123');
});

test('H11 ids are path-checked', async () => {
    mockFetch(200, {});
    await expect(client.deleteProduct('..')).rejects.toBeDefined();
    await expect(client.putProduct('', {name: 'a', category_id: 'c', variants: []})).rejects.toBeDefined();
});
