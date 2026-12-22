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

test('H16 test management calls use the contract method, URL and body', async () => {
    const fn = mockFetch(200, {});
    await client.getProjectTests('p1');
    await client.createTestSuite('p1', 'Login');
    await client.renameTestSuite('s1', 'Auth');
    await client.deleteTestSuite('s1');
    await client.createTestCase('s1', {title: 't', steps: 'a\nb'});
    await client.patchTestCase('c1', {title: 'u'});
    await client.deleteTestCase('c1');
    await client.listTestRuns('p1');
    await client.createTestRun('p1', {name: 'R', suite_ids: ['s1']});
    await client.getTestRun('r1');
    await client.deleteTestRun('r1');
    await client.patchTestResult('x1', {status: 'failed', note: 'n', issue_number: 7});
    expect(summarize(fn)).toEqual([
        `GET ${BASE}/projects/p1/tests `,
        `POST ${BASE}/projects/p1/test-suites {"name":"Login"}`,
        `PATCH ${BASE}/test-suites/s1 {"name":"Auth"}`,
        `DELETE ${BASE}/test-suites/s1 `,
        `POST ${BASE}/test-suites/s1/cases {"title":"t","steps":"a\\nb"}`,
        `PATCH ${BASE}/test-cases/c1 {"title":"u"}`,
        `DELETE ${BASE}/test-cases/c1 `,
        `GET ${BASE}/projects/p1/test-runs `,
        `POST ${BASE}/projects/p1/test-runs {"name":"R","suite_ids":["s1"]}`,
        `GET ${BASE}/test-runs/r1 `,
        `DELETE ${BASE}/test-runs/r1 `,
        `PATCH ${BASE}/test-results/x1 {"status":"failed","note":"n","issue_number":7}`,
    ]);
});

test('H16 ids go through pathSeg', async () => {
    const fn = mockFetch(200, {});
    const calls = [
        (id: string) => client.getProjectTests(id),
        (id: string) => client.createTestSuite(id, 'n'),
        (id: string) => client.renameTestSuite(id, 'n'),
        (id: string) => client.deleteTestSuite(id),
        (id: string) => client.createTestCase(id, {title: 't', steps: ''}),
        (id: string) => client.patchTestCase(id, {}),
        (id: string) => client.deleteTestCase(id),
        (id: string) => client.listTestRuns(id),
        (id: string) => client.createTestRun(id, {name: 'R'}),
        (id: string) => client.getTestRun(id),
        (id: string) => client.deleteTestRun(id),
        (id: string) => client.patchTestResult(id, {}),
    ];
    for (const call of calls) {
        await expect(call('..')).rejects.toThrow('invalid id'); // eslint-disable-line no-await-in-loop
    }
    expect(fn).not.toHaveBeenCalled();
    for (const call of calls) {
        await call('a/b'); // eslint-disable-line no-await-in-loop
    }
    expect(fn.mock.calls.every(([url]) => url.includes('/a%2Fb'))).toBe(true);
});
