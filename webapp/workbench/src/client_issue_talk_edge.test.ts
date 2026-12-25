// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H20.T3 edge tests for the issue comment, file and blocked-by calls.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

function mockFetch(status = 200, body: unknown = {}, statusText = '') {
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText,
        json: async () => {
            if (body === undefined) {
                throw new SyntaxError('no body');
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

const upload = (name: string, bytes: string[] = ['x']) => client.uploadIssueFile('i1', new File(bytes, name));

test.each([
    ['../../etc/passwd', '..%2F..%2Fetc%2Fpasswd'],
    ['..', '..'],
    ['C:\\Temp\\a.txt', 'C%3A%5CTemp%5Ca.txt'],
    ['a?name=b&x=1#y.txt', 'a%3Fname%3Db%26x%3D1%23y.txt'],
    ['100%.txt', '100%25.txt'],
    ['a+b c.txt', 'a%2Bb%20c.txt'],
    ['отчёт 🎉.pdf', encodeURIComponent('отчёт 🎉.pdf')],
])('a file named %s travels as one query value', async (name, encoded) => {
    const fn = mockFetch(201, {id: 'f1'});
    await upload(name);
    const url = fn.mock.calls[0][0] as string;
    expect(url).toBe(`${BASE}/issues/i1/files?name=${encoded}`);
    expect(new URL(url, 'http://x').pathname).toBe(`${BASE}/issues/i1/files`);
    expect([...new URL(url, 'http://x').searchParams]).toEqual([['name', name]]);
});

test('an empty file is sent as it is and the server\'s refusal comes back', async () => {
    const fn = mockFetch(400, {error: 'file is empty'});
    await expect(upload('empty.txt', [])).rejects.toMatchObject({name: 'ApiError', status: 400, message: 'file is empty'});
    expect((fn.mock.calls[0][1].body as File).size).toBe(0);
});

test('a too large file: the server text, or the status text when the body is not JSON', async () => {
    mockFetch(413, {error: 'file too large'});
    await expect(upload('big.bin')).rejects.toMatchObject({status: 413, message: 'file too large'});
    mockFetch(413, undefined, 'Request Entity Too Large');
    await expect(upload('big.bin')).rejects.toMatchObject({status: 413, message: 'Request Entity Too Large'});
});

test('without a CSRF cookie no empty token header is sent', async () => {
    document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    const fn = mockFetch(201, {id: 'f1'});
    await upload('a.txt');
    await client.addIssueComment('i1', 'hi');
    for (const [, init] of fn.mock.calls) {
        expect(init.headers).not.toHaveProperty('X-CSRF-Token');
    }
});

test('every address follows a server under a subpath', async () => {
    (window as unknown as {basename?: string}).basename = '/chat/';
    const fn = mockFetch();
    await client.listIssueComments('i1');
    await upload('a.txt');
    await client.getIssueBlocks('i1');
    for (const [url] of fn.mock.calls) {
        expect(url.startsWith(`/chat${BASE}/issues/i1/`)).toBe(true);
    }
    expect(client.issueFileDownloadUrl('f1')).toBe(`/chat${BASE}/issue_files/f1/download`);
});

test('comment text is sent untouched', async () => {
    const fn = mockFetch(201, {id: 'c1'});
    const text = 'a "quoted" \\ line\nsecond <script>alert(1)</script> @channel 🎉';
    await client.addIssueComment('i1', text);
    await client.editIssueComment('c1', text);
    for (const [, init] of fn.mock.calls) {
        expect(JSON.parse(init.body)).toEqual({message: text});
    }
});

test('deletes resolve on 204 without reading a body', async () => {
    const fn = mockFetch(204, undefined);
    await expect(client.deleteIssueComment('c1')).resolves.toBeUndefined();
    await expect(client.deleteIssueFile('f1')).resolves.toBeUndefined();
    await expect(client.removeIssueBlock('i1', 'i2')).resolves.toBeUndefined();
    expect(fn).toHaveBeenCalledTimes(3);
});

test('adding a blocker that already exists succeeds, and a loop is refused with the server text', async () => {
    mockFetch(201, {blocked_by: [], blocking: []});
    await expect(client.addIssueBlock('i1', 'i2')).resolves.toBeUndefined();
    mockFetch(400, {error: 'this would make a loop'});
    await expect(client.addIssueBlock('i1', 'i2')).rejects.toMatchObject({status: 400, message: 'this would make a loop'});
});

test('ids with slashes, queries and hashes stay one path segment', async () => {
    const fn = mockFetch();
    const id = 'a/../b?c#d';
    const seg = encodeURIComponent(id);
    await client.addIssueComment(id, 'x');
    await client.editIssueComment(id, 'x');
    await client.deleteIssueComment(id);
    await client.listIssueFiles(id);
    await client.uploadIssueFile(id, new File(['x'], 'n'));
    await client.deleteIssueFile(id);
    await client.getIssueBlocks(id);
    await client.addIssueBlock(id, id);
    await client.removeIssueBlock(id, id);
    expect(fn.mock.calls.map(([url]) => url)).toEqual([
        `${BASE}/issues/${seg}/comments`,
        `${BASE}/issue_comments/${seg}`,
        `${BASE}/issue_comments/${seg}`,
        `${BASE}/issues/${seg}/files`,
        `${BASE}/issues/${seg}/files?name=n`,
        `${BASE}/issue_files/${seg}`,
        `${BASE}/issues/${seg}/blocks`,
        `${BASE}/issues/${seg}/blocks`,
        `${BASE}/issues/${seg}/blocks/${seg}`,
    ]);
    expect(JSON.parse(fn.mock.calls[7][1].body)).toEqual({blocked_by_id: id}); // only the path is encoded
});

test.each(['', '.', '..'])('id "%s" is refused before any request, on either side of a link', async (bad) => {
    const fn = mockFetch();
    await expect(client.addIssueBlock('i1', bad)).rejects.toMatchObject({status: 400});
    await expect(client.addIssueBlock(bad, 'i1')).rejects.toMatchObject({status: 400});
    await expect(client.removeIssueBlock(bad, 'i1')).rejects.toMatchObject({status: 400});
    await expect(client.removeIssueBlock('i1', bad)).rejects.toMatchObject({status: 400});
    await expect(client.uploadIssueFile(bad, new File(['x'], 'a'))).rejects.toMatchObject({status: 400});
    expect(fn).not.toHaveBeenCalled();
});
