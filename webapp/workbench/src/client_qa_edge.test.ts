// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import * as client from './client';
import type {TestCase, TestResult, TestRunDetail, TestRunSummary, TestSuite} from './types';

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

const summarize = (fn: jest.Mock) => fn.mock.calls.map(([url, init]) => `${init.method} ${url} ${init.body ?? ''}`);

// Each call with its route, given the id "ID" in place of the one path parameter.
const calls: Array<[string, (id: string) => Promise<unknown>, string, string, string | undefined]> = [
    ['getProjectTests', (id) => client.getProjectTests(id), 'GET', '/projects/ID/tests', undefined],
    ['createTestSuite', (id) => client.createTestSuite(id, 'n'), 'POST', '/projects/ID/test-suites', '{"name":"n"}'],
    ['renameTestSuite', (id) => client.renameTestSuite(id, 'n'), 'PATCH', '/test-suites/ID', '{"name":"n"}'],
    ['deleteTestSuite', (id) => client.deleteTestSuite(id), 'DELETE', '/test-suites/ID', undefined],
    ['createTestCase', (id) => client.createTestCase(id, {title: 't', steps: ''}), 'POST', '/test-suites/ID/cases', '{"title":"t","steps":""}'],
    ['patchTestCase', (id) => client.patchTestCase(id, {}), 'PATCH', '/test-cases/ID', '{}'],
    ['deleteTestCase', (id) => client.deleteTestCase(id), 'DELETE', '/test-cases/ID', undefined],
    ['listTestRuns', (id) => client.listTestRuns(id), 'GET', '/projects/ID/test-runs', undefined],
    ['createTestRun', (id) => client.createTestRun(id, {name: 'R'}), 'POST', '/projects/ID/test-runs', '{"name":"R"}'],
    ['getTestRun', (id) => client.getTestRun(id), 'GET', '/test-runs/ID', undefined],
    ['deleteTestRun', (id) => client.deleteTestRun(id), 'DELETE', '/test-runs/ID', undefined],
    ['patchTestResult', (id) => client.patchTestResult(id, {}), 'PATCH', '/test-results/ID', '{}'],
];

test('the client exports exactly the twelve H16 calls', () => {
    const exported = Object.keys(client).filter((k) => (/Test(s|Suite|Case|Run|Runs|Result)$/).test(k)).sort();
    expect(exported).toEqual(calls.map(([name]) => name).sort());
});

describe('empty and dot ids are rejected before any request', () => {
    test.each(calls.flatMap(([name, call]) => ['', '.', '..'].map((id) => [name, id, call] as const)))('%s(%j)', async (_name, id, call) => {
        const fn = mockFetch(200, {});
        await expect(call(id)).rejects.toMatchObject({status: 400, message: 'invalid id'});
        expect(fn).not.toHaveBeenCalled();
    });
});

describe('ids with slashes, dots and reserved characters stay one encoded path segment', () => {
    const ids: Array<[string, string]> = [
        ['/', '%2F'],
        ['../x', '..%2Fx'],
        ['a/b', 'a%2Fb'],
        ['...', '...'],
        ['a?b#c', 'a%3Fb%23c'],
        ['100%', '100%25'],
        ['日本', '%E6%97%A5%E6%9C%AC'],
    ];
    test.each(calls.flatMap(([name, call, method, route, body]) => ids.map(([id, enc]) => [name, id, call, method, route.replace('ID', enc), body] as const)))(
        '%s(%j)', async (_name, id, call, method, route, body) => {
            const fn = mockFetch(200, {});
            await call(id);
            expect(fn).toHaveBeenCalledTimes(1);
            const [url, init] = fn.mock.calls[0];
            expect(url).toBe(`${BASE}${route}`);
            expect(init.method).toBe(method);
            expect(init.body).toBe(body);
        },
    );
});

test('GET calls send no body, no Content-Type and no CSRF token', async () => {
    const fn = mockFetch(200, {});
    await Promise.all(calls.filter(([, , method]) => method === 'GET').map(([, call]) => call('x1')));
    expect(fn).toHaveBeenCalledTimes(3);
    for (const [, init] of fn.mock.calls) {
        expect(init.body).toBeUndefined();
        expect(init.headers['Content-Type']).toBeUndefined();
        expect(init.headers['X-CSRF-Token']).toBeUndefined();
    }
});

test('write calls carry the CSRF token; only calls with a body send JSON', async () => {
    const fn = mockFetch(200, {});
    await Promise.all(calls.filter(([, , method]) => method !== 'GET').map(([, call]) => call('x1')));
    expect(fn).toHaveBeenCalledTimes(9);
    for (const [, init] of fn.mock.calls) {
        expect(init.headers['X-CSRF-Token']).toBe('tok123');
        expect(init.headers['Content-Type']).toBe(init.method === 'DELETE' ? undefined : 'application/json');
    }
});

test('optional PATCH and create fields are omitted when undefined, kept when empty or zero', async () => {
    const fn = mockFetch(200, {});
    await client.patchTestCase('c1', {title: undefined, steps: 's'});
    await client.patchTestCase('c1', {title: 't', steps: undefined});
    await client.patchTestCase('c1', {title: undefined, steps: undefined});
    await client.patchTestCase('c1', {title: '', steps: ''});
    await client.patchTestResult('r1', {status: undefined, note: undefined, issue_number: undefined});
    await client.patchTestResult('r1', {issue_number: 0});
    await client.patchTestResult('r1', {note: ''});
    await client.patchTestResult('r1', {status: 'untested', issue_number: undefined});
    await client.createTestRun('p1', {name: 'R', suite_ids: undefined});
    await client.createTestRun('p1', {name: 'R', suite_ids: []});
    await client.createTestRun('p1', {name: '', suite_ids: ['a', 'a']});
    expect(fn.mock.calls.map(([, init]) => init.body)).toEqual([
        '{"steps":"s"}',
        '{"title":"t"}',
        '{}',
        '{"title":"","steps":""}',
        '{}',
        '{"issue_number":0}',
        '{"note":""}',
        '{"status":"untested"}',
        '{"name":"R"}',
        '{"name":"R","suite_ids":[]}',
        '{"name":"","suite_ids":["a","a"]}',
    ]);
});

test('text is sent verbatim: no trimming, quotes and newlines JSON-escaped', async () => {
    const fn = mockFetch(200, {});
    await client.createTestSuite('p1', '  "Login"  ');
    await client.renameTestSuite('s1', 'é\t日');
    await client.createTestCase('s1', {title: ' t ', steps: '1.\n2.\r\n'});
    await client.patchTestResult('r1', {note: ' a\\b '});
    expect(summarize(fn)).toEqual([
        `POST ${BASE}/projects/p1/test-suites {"name":"  \\"Login\\"  "}`,
        `PATCH ${BASE}/test-suites/s1 {"name":"é\\t日"}`,
        `POST ${BASE}/test-suites/s1/cases {"title":" t ","steps":"1.\\n2.\\r\\n"}`,
        `PATCH ${BASE}/test-results/r1 {"note":" a\\\\b "}`,
    ]);
});

test('deletes resolve undefined on 204', async () => {
    mockFetch(204);
    await expect(Promise.all([client.deleteTestSuite('s1'), client.deleteTestCase('c1'), client.deleteTestRun('r1')])).resolves.toEqual([undefined, undefined, undefined]);
});

test('server errors reach the caller with status and text', async () => {
    mockFetch(400, {error: 'suite_ids must select between 1 and 1000 cases'});
    await expect(client.createTestRun('p1', {name: 'R'})).rejects.toMatchObject({status: 400, message: 'suite_ids must select between 1 and 1000 cases'});
    mockFetch(404, {error: 'not found'});
    await expect(client.patchTestResult('r1', {issue_number: 9})).rejects.toMatchObject({status: 404});
    mockFetch(403, undefined);
    await expect(client.getProjectTests('p1')).rejects.toMatchObject({status: 403, message: 'request failed (403)'});
    mockFetch(200, undefined);
    await expect(client.getTestRun('r1')).rejects.toMatchObject({message: 'invalid response'});
});

test('run and result payloads come back unchanged: nested counts, string case_id and issue_id', async () => {
    const run: TestRunSummary = {id: 'r1', project_id: 'p1', name: 'R', created_by: 'u1', create_at: 5, counts: {untested: 1, passed: 0, failed: 1, blocked: 0}};
    const orphan: TestResult = {id: 'x1', run_id: 'r1', project_id: 'p1', case_id: '', suite_name: 's', case_title: 't', steps: '', status: 'failed', note: '', issue_id: '', issue_number: 0, updated_by: '', update_at: 5};
    const detail: TestRunDetail = {run, results: [orphan]};
    mockFetch(200, detail);
    await expect(client.getTestRun('r1')).resolves.toEqual(detail);
    mockFetch(200, {runs: [run]});
    await expect(client.listTestRuns('p1')).resolves.toEqual({runs: [run]});
    mockFetch(201, run);
    await expect(client.createTestRun('p1', {name: 'R'})).resolves.toEqual(run);
    mockFetch(200, orphan);
    await expect(client.patchTestResult('x1', {issue_number: 0})).resolves.toEqual(orphan);
});

// Field names and TS kinds of a type in types.ts.
function tsFields(name: string): Record<string, string> {
    const src = fs.readFileSync(path.join(__dirname, 'types.ts'), 'utf8').replace(/\r\n/g, '\n');
    const body = new RegExp(`export type ${name} = \\{\\n([^}]*)\\n\\};`).exec(src);
    if (!body) {
        throw new Error(`type ${name} not found`);
    }
    return Object.fromEntries(body[1].split('\n').map((l) => (/^\s+(\w+\??): (.+);$/).exec(l)).map((m) => [m![1], m![2]]));
}

// JSON names and TS kinds of a Go struct; an embedded struct is flattened.
function goFields(file: string, name: string): Record<string, string> {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'workbench', 'server', 'store', file), 'utf8').replace(/\r\n/g, '\n');
    const body = new RegExp(`type ${name} struct \\{\\n([^}]*)\\n\\}`).exec(src);
    if (!body) {
        throw new Error(`struct ${name} not found`);
    }
    const out: Record<string, string> = {};
    for (const line of body[1].split('\n')) {
        const field = (/^\s+\w+\s+(\w+)\s+`json:"(\w+)"`$/).exec(line);
        if (field) {
            out[field[2]] = {string: 'string', int: 'number', int64: 'number'}[field[1]] ?? field[1];
        } else if ((/^\s+(\w+)$/).test(line)) {
            Object.assign(out, goFields(file, line.trim()));
        } else {
            throw new Error(`unparsed line in ${name}: ${line}`);
        }
    }
    return out;
}

test('TS types match the Go JSON tags of store/qa_cases.go and store/qa_runs.go', () => {
    const statuses = tsFields('TestRunSummary').counts;
    expect(statuses).toBe('Record<TestStatus, number>');
    const counts = goFields('qa_runs.go', 'TestRunCounts');
    expect(Object.values(counts).every((k) => k === 'number')).toBe(true);
    const statusType = fs.readFileSync(path.join(__dirname, 'types.ts'), 'utf8').match(/export type TestStatus = (.+);/)![1];
    expect(statusType.split(' | ').map((s) => s.replace(/'/g, '')).sort()).toEqual(Object.keys(counts).sort());

    const nestedCounts = (fields: Record<string, string>) => ({...fields, counts: 'Record<TestStatus, number>'});
    const asTs = (go: Record<string, string>, status?: boolean) => Object.fromEntries(Object.entries(go).map(([k, v]) => [k, status && k === 'status' ? 'TestStatus' : v]));
    expect(tsFields('TestSuite')).toEqual(goFields('qa_cases.go', 'TestSuite'));
    expect(tsFields('TestCase')).toEqual(goFields('qa_cases.go', 'TestCase'));
    expect(tsFields('TestResult')).toEqual(asTs(goFields('qa_runs.go', 'TestResult'), true));
    expect(goFields('qa_runs.go', 'TestRunSummary')).toEqual({...goFields('qa_runs.go', 'TestRun'), counts: 'TestRunCounts'});
    expect(tsFields('TestRunSummary')).toEqual(nestedCounts(goFields('qa_runs.go', 'TestRun')));
    expect(tsFields('TestRunDetail')).toEqual({run: 'TestRunSummary', results: 'TestResult[]'});
    expect(tsFields('ProjectTests')).toEqual({suites: 'TestSuite[]', cases: 'TestCase[]', truncated: 'boolean'});
    expect(tsFields('TestResult').case_id).toBe('string');
    expect(tsFields('TestResult').issue_id).toBe('string');

    // Compile-time: a literal with every Go field fits each type exactly.
    const suite: TestSuite = {id: '', project_id: '', name: '', create_at: 0, update_at: 0};
    const tc: TestCase = {id: '', suite_id: '', project_id: '', title: '', steps: '', created_by: '', create_at: 0, update_at: 0};
    expect(Object.keys(suite).sort()).toEqual(Object.keys(goFields('qa_cases.go', 'TestSuite')).sort());
    expect(Object.keys(tc).sort()).toEqual(Object.keys(goFields('qa_cases.go', 'TestCase')).sort());
});
