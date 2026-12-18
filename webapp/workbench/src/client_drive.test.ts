// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

function mockFetch(status: number, body?: unknown, statusText = '') {
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText,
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

test('getDrive sends empty folder_id for root', async () => {
    const fn = mockFetch(200, {folder: null, path: [], folders: [], files: []});
    await client.getDrive('t1', '');
    expect(fn.mock.calls[0][0]).toBe(`${BASE}/teams/t1/drive?folder_id=`);
});

test('uploadDriveFile headers, body and unicode name', async () => {
    const fn = mockFetch(201, {id: 'f1'});
    const file = new File(['hello'], 'résumé & é.txt');
    await client.uploadDriveFile('t1', 'fo/1', file);
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe(`${BASE}/teams/t1/drive/files?folder_id=fo%2F1&name=r%C3%A9sum%C3%A9%20%26%20%C3%A9.txt`);
    expect(init.method).toBe('POST');
    expect(init.body).toBe(file);
    expect(init.credentials).toBe('include');
    expect(init.headers).toEqual({
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/octet-stream',
        'X-CSRF-Token': 'tok123',
    });
});

test('uploadDriveFile parses a 413 JSON error', async () => {
    mockFetch(413, {error: 'file too large'}, 'Payload Too Large');
    await expect(client.uploadDriveFile('t1', '', new File(['x'], 'a'))).rejects.toMatchObject({name: 'ApiError', status: 413, message: 'file too large'});
});

test('driveDownloadUrl encodes the id', () => {
    expect(client.driveDownloadUrl('a b')).toBe(`${BASE}/drive/files/a%20b/download`);
});
