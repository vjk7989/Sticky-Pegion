// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

function mockFetch(status = 200, body: unknown = {}) {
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
    document.cookie = 'MMCSRF=tok123';
});

test.each<[string, () => Promise<unknown>, string, string, unknown]>([
    ['listIssueComments', () => client.listIssueComments('i/1'), 'GET', '/issues/i%2F1/comments', undefined],
    ['addIssueComment', () => client.addIssueComment('i1', 'hi'), 'POST', '/issues/i1/comments', {message: 'hi'}],
    ['editIssueComment', () => client.editIssueComment('c1', 'yo'), 'PATCH', '/issue_comments/c1', {message: 'yo'}],
    ['deleteIssueComment', () => client.deleteIssueComment('c1'), 'DELETE', '/issue_comments/c1', undefined],
    ['listIssueFiles', () => client.listIssueFiles('i1'), 'GET', '/issues/i1/files', undefined],
    ['deleteIssueFile', () => client.deleteIssueFile('f1'), 'DELETE', '/issue_files/f1', undefined],
    ['getIssueBlocks', () => client.getIssueBlocks('i1'), 'GET', '/issues/i1/blocks', undefined],
    ['addIssueBlock', () => client.addIssueBlock('i1', 'i2'), 'POST', '/issues/i1/blocks', {blocked_by_id: 'i2'}],
    ['removeIssueBlock', () => client.removeIssueBlock('i1', 'i 2'), 'DELETE', '/issues/i1/blocks/i%202', undefined],
])('%s', async (_, call, method, path, body) => {
    const fn = mockFetch();
    await call();
    expect(fn).toHaveBeenCalledTimes(1);
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe(BASE + path);
    expect(init.method).toBe(method);
    expect(init.body).toBe(body === undefined ? undefined : JSON.stringify(body));
    expect(init.headers['X-CSRF-Token']).toBe(method === 'GET' ? undefined : 'tok123');
});

test('uploadIssueFile sends the raw file with the name and the CSRF token', async () => {
    const fn = mockFetch(201, {id: 'f1'});
    const file = new File(['hello'], 'a & b.txt');
    await expect(client.uploadIssueFile('i1', file)).resolves.toEqual({id: 'f1'});
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe(`${BASE}/issues/i1/files?name=a%20%26%20b.txt`);
    expect(init.method).toBe('POST');
    expect(init.body).toBe(file);
    expect(init.credentials).toBe('include');
    expect(init.headers).toEqual({'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': 'tok123'});
});

test('issueFileDownloadUrl encodes the id', () => {
    expect(client.issueFileDownloadUrl('a b')).toBe(`${BASE}/issue_files/a%20b/download`);
});

test('bad ids fail before any request', async () => {
    const fn = mockFetch();
    const calls: Array<() => Promise<unknown>> = [
        () => client.listIssueComments(''),
        () => client.addIssueComment('..', 'x'),
        () => client.editIssueComment('.', 'x'),
        () => client.deleteIssueComment(''),
        () => client.listIssueFiles('..'),
        () => client.uploadIssueFile('', new File(['x'], 'a')),
        () => client.deleteIssueFile('..'),
        () => client.getIssueBlocks(''),
        () => client.addIssueBlock('', 'i2'),
        () => client.addIssueBlock('i1', ''),
        () => client.removeIssueBlock('i1', '..'),
    ];
    for (const call of calls) {
        // eslint-disable-next-line no-await-in-loop
        await expect(call()).rejects.toMatchObject({name: 'ApiError', status: 400});
    }
    expect(() => client.issueFileDownloadUrl('..')).toThrow('invalid id');
    expect(fn).not.toHaveBeenCalled();
});
