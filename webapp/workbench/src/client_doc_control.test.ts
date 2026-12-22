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

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
});

const summarize = (fn: jest.Mock) => fn.mock.calls.map(([url, init]) => `${init.method} ${url} ${init.body ?? ''}`);

test('H17 document control calls use the contract method, URL and body', async () => {
    const fn = mockFetch(200, {});
    await client.listDocReleases('d1');
    await client.submitDocRelease('d1', {version: 3, change_note: 'n', approver_ids: ['u1', 'u2']});
    await client.getDocRelease('r1');
    await client.getDocReaders('r1');
    await client.signDocRelease('r1', 'approve');
    await client.signDocRelease('r1', 'reject', 'why');
    await client.signDocRelease('r1', 'read');
    await client.closeDocRelease('r1');
    expect(summarize(fn)).toEqual([
        `GET ${BASE}/docs/d1/releases `,
        `POST ${BASE}/docs/d1/releases {"version":3,"change_note":"n","approver_ids":["u1","u2"]}`,
        `GET ${BASE}/doc-releases/r1 `,
        `GET ${BASE}/doc-releases/r1/readers `,
        `POST ${BASE}/doc-releases/r1/sign {"decision":"approve"}`,
        `POST ${BASE}/doc-releases/r1/sign {"decision":"reject","note":"why"}`,
        `POST ${BASE}/doc-releases/r1/sign {"decision":"read"}`,
        `POST ${BASE}/doc-releases/r1/close `,
    ]);
});
