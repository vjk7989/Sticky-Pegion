// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

function mockFetch(status: number, body?: unknown) {
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText: '',
        json: async () => body,
    });
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

const summarize = (fn: jest.Mock) => fn.mock.calls.map(([url, init]) => `${init.method} ${url} ${init.body ?? ''}`);

test('H18 custom card calls use the contract method, URL and body', async () => {
    const fn = mockFetch(200, {});
    await client.listCardTypes('t1');
    await client.createCardType('t1', {name: 'Laptops', fields: [{label: 'Owner', kind: 'person'}], stages: [{name: 'New'}]});
    await client.putCardType('ct1', {version: 2, name: 'Laptops', fields: [{id: 'f1', label: 'Owner', kind: 'person', hidden: true}], stages: []});
    await client.deleteCardType('ct1');
    await client.listCards('ct1');
    await client.getCard('c1');
    await client.createCard('ct1', {title: 'A', stage_id: 's1', values: {f1: 'u1'}});
    await client.patchCard('c1', {values: {f1: ''}});
    await client.deleteCard('c1');
    expect(summarize(fn)).toEqual([
        `GET ${BASE}/teams/t1/card-types `,
        `POST ${BASE}/teams/t1/card-types {"name":"Laptops","fields":[{"label":"Owner","kind":"person"}],"stages":[{"name":"New"}]}`,
        `PUT ${BASE}/card-types/ct1 {"version":2,"name":"Laptops","fields":[{"id":"f1","label":"Owner","kind":"person","hidden":true}],"stages":[]}`,
        `DELETE ${BASE}/card-types/ct1 `,
        `GET ${BASE}/card-types/ct1/cards `,
        `GET ${BASE}/cards/c1 `,
        `POST ${BASE}/card-types/ct1/cards {"title":"A","stage_id":"s1","values":{"f1":"u1"}}`,
        `PATCH ${BASE}/cards/c1 {"values":{"f1":""}}`,
        `DELETE ${BASE}/cards/c1 `,
    ]);
});
