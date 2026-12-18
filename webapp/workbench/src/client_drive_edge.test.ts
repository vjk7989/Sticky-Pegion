// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

type FetchInit = {method: string; headers: Record<string, string>; credentials: string; body: unknown};

function mockFetch(status: number, body?: unknown, statusText = '') {
    const json = jest.fn(async () => {
        if (body === undefined) {
            throw new SyntaxError('Unexpected token < in JSON');
        }
        return body;
    });
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText,
        json,
    });
    (global as unknown as {fetch: unknown}).fetch = fn;
    return {fn, json};
}

function call(fn: jest.Mock): [string, FetchInit] {
    return fn.mock.calls[0] as [string, FetchInit];
}

function params(url: string): URLSearchParams {
    return new URL(url, 'http://localhost').searchParams;
}

function clearCsrf() {
    document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
}

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

afterEach(() => {
    delete (window as unknown as {basename?: string}).basename;
});

const LISTING = {folder: null, path: [], folders: [], files: []};
const FILE = {id: 'f1', team_id: 't1', folder_id: '', name: 'a.txt', mime_type: 'text/plain', size: 5, created_by: 'u1', create_at: 1, update_at: 1};

describe('getDrive', () => {
    test('root sends folder_id= empty, GET, no body, no CSRF header', async () => {
        const {fn} = mockFetch(200, LISTING);
        await expect(client.getDrive('t1', '')).resolves.toEqual(LISTING);
        const [url, init] = call(fn);
        expect(url).toBe(`${BASE}/teams/t1/drive?folder_id=`);
        expect(params(url).get('folder_id')).toBe('');
        expect(init.method).toBe('GET');
        expect(init.body).toBeUndefined();
        expect(init.headers['X-CSRF-Token']).toBeUndefined();
    });

    test('folder id is encoded into the query', async () => {
        const {fn} = mockFetch(200, LISTING);
        await client.getDrive('t1', 'a/b&c');
        const [url] = call(fn);
        expect(url).toBe(`${BASE}/teams/t1/drive?folder_id=a%2Fb%26c`);
        expect(params(url).get('folder_id')).toBe('a/b&c');
    });

    test('team id goes in the /teams/{id}/drive segment and is pathSeg-encoded', async () => {
        const {fn} = mockFetch(200, LISTING);
        await client.getDrive('t /1', 'fo1');
        const [url] = call(fn);
        expect(url).toBe(`${BASE}/teams/t%20%2F1/drive?folder_id=fo1`);
        expect(url.split('?')[0].split('/').slice(-3)).toEqual(['teams', 't%20%2F1', 'drive']);
    });

    test.each(['', '.', '..'])('team id %p is rejected before fetch', async (teamId) => {
        const {fn} = mockFetch(200, LISTING);
        await expect(client.getDrive(teamId, '')).rejects.toMatchObject({name: 'ApiError', status: 400, message: 'invalid id'});
        expect(fn).not.toHaveBeenCalled();
    });

    test('a 404 for a gone folder rejects with the server message', async () => {
        mockFetch(404, {error: 'folder not found'}, 'Not Found');
        await expect(client.getDrive('t1', 'gone')).rejects.toMatchObject({name: 'ApiError', status: 404, message: 'folder not found'});
    });
});

describe('createDriveFolder', () => {
    test('POSTs {name, parent_id} as JSON, root parent is empty string', async () => {
        const {fn} = mockFetch(201, {id: 'd1'});
        await client.createDriveFolder('t1', 'New', '');
        const [url, init] = call(fn);
        expect(url).toBe(`${BASE}/teams/t1/drive/folders`);
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body as string)).toEqual({name: 'New', parent_id: ''});
        expect(init.headers['Content-Type']).toBe('application/json');
        expect(init.headers['X-CSRF-Token']).toBe('tok123');
    });
});

describe('uploadDriveFile', () => {
    test('POST with the File object itself as body and octet-stream content type', async () => {
        const {fn} = mockFetch(201, FILE);
        const file = new File(['hello'], 'a.txt', {type: 'text/plain'});
        await client.uploadDriveFile('t1', '', file);
        const [url, init] = call(fn);
        expect(init.method).toBe('POST');
        expect(init.body).toBe(file);
        expect(typeof init.body).not.toBe('string');
        expect(init.headers['Content-Type']).toBe('application/octet-stream');
        expect(url.split('?')[0]).toBe(`${BASE}/teams/t1/drive/files`);
    });

    test('X-CSRF-Token from the MMCSRF cookie and X-Requested-With are set', async () => {
        document.cookie = 'MMCSRF=csrf-xyz';
        const {fn} = mockFetch(201, FILE);
        await client.uploadDriveFile('t1', '', new File(['x'], 'a.txt'));
        const [, init] = call(fn);
        expect(init.headers['X-CSRF-Token']).toBe('csrf-xyz');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
    });

    test('no MMCSRF cookie: no X-CSRF-Token header, request still sent', async () => {
        clearCsrf();
        const {fn} = mockFetch(201, FILE);
        await client.uploadDriveFile('t1', '', new File(['x'], 'a.txt'));
        const [, init] = call(fn);
        expect('X-CSRF-Token' in init.headers).toBe(false);
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
    });

    test('credentials match send (include)', async () => {
        const {fn} = mockFetch(201, FILE);
        await client.uploadDriveFile('t1', '', new File(['x'], 'a.txt'));
        const uploadCreds = call(fn)[1].credentials;
        const {fn: fn2} = mockFetch(201, {id: 'd1'});
        await client.createDriveFolder('t1', 'n', '');
        expect(uploadCreds).toBe('include');
        expect(uploadCreds).toBe(call(fn2)[1].credentials);
    });

    test.each([
        'résumé 文件.pdf',
        'a&b.txt',
        'what?.txt',
        'c#sharp.txt',
        'a/b.txt',
        'a+b=c.txt',
        'x%20y.txt',
        '&name=evil&folder_id=other',
    ])('name %p reaches the server exactly', async (name) => {
        const {fn} = mockFetch(201, FILE);
        await client.uploadDriveFile('t1', 'fo1', new File(['x'], name));
        const [url] = call(fn);
        const q = url.split('?')[1];
        expect(q).toBe(`folder_id=fo1&name=${encodeURIComponent(name)}`);
        const p = params(url);
        expect(p.get('name')).toBe(name);
        expect(p.getAll('name')).toHaveLength(1);
        expect(p.get('folder_id')).toBe('fo1');
        expect(url).not.toContain('#');
    });

    test('unicode name is percent-encoded as UTF-8', async () => {
        const {fn} = mockFetch(201, FILE);
        await client.uploadDriveFile('t1', '', new File(['x'], 'résumé 文件.pdf'));
        expect(call(fn)[0]).toBe(`${BASE}/teams/t1/drive/files?folder_id=&name=r%C3%A9sum%C3%A9%20%E6%96%87%E4%BB%B6.pdf`);
    });

    test('folder id is encoded too; root sends folder_id= empty', async () => {
        const {fn} = mockFetch(201, FILE);
        await client.uploadDriveFile('t1', 'a&b=c/d', new File(['x'], 'n.txt'));
        expect(params(call(fn)[0]).get('folder_id')).toBe('a&b=c/d');
        const {fn: fn2} = mockFetch(201, FILE);
        await client.uploadDriveFile('t1', '', new File(['x'], 'n.txt'));
        expect(call(fn2)[0]).toContain('?folder_id=&name=n.txt');
    });

    test.each(['', '.', '..'])('team id %p is rejected before fetch', async (teamId) => {
        const {fn} = mockFetch(201, FILE);
        await expect(client.uploadDriveFile(teamId, '', new File(['x'], 'a'))).rejects.toMatchObject({name: 'ApiError', status: 400});
        expect(fn).not.toHaveBeenCalled();
    });

    test('a 413 JSON error rejects with the same ApiError shape as send', async () => {
        mockFetch(413, {error: 'file too large'}, 'Payload Too Large');
        const uploadErr = await client.uploadDriveFile('t1', '', new File(['x'], 'a')).catch((e) => e);
        mockFetch(413, {error: 'file too large'}, 'Payload Too Large');
        const sendErr = await client.createDriveFolder('t1', 'n', '').catch((e) => e);
        expect(uploadErr).toBeInstanceOf(client.ApiError);
        expect(uploadErr).toMatchObject({name: 'ApiError', status: 413, message: 'file too large'});
        expect({name: uploadErr.name, status: uploadErr.status, message: uploadErr.message}).toEqual({name: sendErr.name, status: sendErr.status, message: sendErr.message});
    });

    test('a non-JSON error body rejects with the status text', async () => {
        mockFetch(413, undefined, 'Request Entity Too Large');
        await expect(client.uploadDriveFile('t1', '', new File(['x'], 'a'))).rejects.toMatchObject({name: 'ApiError', status: 413, message: 'Request Entity Too Large'});
    });

    test('a non-JSON error body with no status text rejects with a generic message', async () => {
        mockFetch(502);
        await expect(client.uploadDriveFile('t1', '', new File(['x'], 'a'))).rejects.toMatchObject({name: 'ApiError', status: 502, message: 'request failed (502)'});
    });

    test('a blank JSON error falls back to the status text', async () => {
        mockFetch(409, {error: '   '}, 'Conflict');
        await expect(client.uploadDriveFile('t1', '', new File(['x'], 'a'))).rejects.toMatchObject({status: 409, message: 'Conflict'});
    });

    test('a 201 resolves to the parsed DriveFile', async () => {
        mockFetch(201, FILE);
        await expect(client.uploadDriveFile('t1', '', new File(['hello'], 'a.txt'))).resolves.toEqual(FILE);
    });

    test('a 201 with an unparsable body rejects as invalid response', async () => {
        mockFetch(201);
        await expect(client.uploadDriveFile('t1', '', new File(['x'], 'a'))).rejects.toMatchObject({name: 'ApiError', status: 201, message: 'invalid response'});
    });

    test('an empty file is still sent as the File body', async () => {
        const {fn} = mockFetch(400, {error: 'empty file'}, 'Bad Request');
        const file = new File([], 'empty.txt');
        await expect(client.uploadDriveFile('t1', '', file)).rejects.toMatchObject({status: 400, message: 'empty file'});
        expect(call(fn)[1].body).toBe(file);
    });

    test('honors window.basename like send', async () => {
        (window as unknown as {basename?: string}).basename = '/sub/';
        const {fn} = mockFetch(201, FILE);
        await client.uploadDriveFile('t1', '', new File(['x'], 'a'));
        expect(call(fn)[0].startsWith(`/sub${BASE}/teams/t1/drive/files?`)).toBe(true);
    });
});

describe('delete functions', () => {
    test.each([
        ['deleteDriveFolder', client.deleteDriveFolder, 'folders'],
        ['deleteDriveFile', client.deleteDriveFile, 'files'],
    ] as const)('%s: 204 resolves to void without parsing JSON', async (_name, del, kind) => {
        const {fn, json} = mockFetch(204);
        await expect(del('id1')).resolves.toBeUndefined();
        expect(json).not.toHaveBeenCalled();
        const [url, init] = call(fn);
        expect(url).toBe(`${BASE}/drive/${kind}/id1`);
        expect(init.method).toBe('DELETE');
        expect(init.body).toBeUndefined();
        expect(init.headers['X-CSRF-Token']).toBe('tok123');
        expect(init.headers['Content-Type']).toBeUndefined();
    });

    test.each([
        ['deleteDriveFolder', client.deleteDriveFolder],
        ['deleteDriveFile', client.deleteDriveFile],
    ] as const)('%s: id "." / ".." rejected before fetch', async (_name, del) => {
        const {fn} = mockFetch(204);
        await expect(del('.')).rejects.toMatchObject({status: 400});
        await expect(del('..')).rejects.toMatchObject({status: 400});
        expect(fn).not.toHaveBeenCalled();
    });

    test('deleteDriveFolder 409 not empty rejects with the server message', async () => {
        mockFetch(409, {error: 'folder is not empty'}, 'Conflict');
        await expect(client.deleteDriveFolder('d1')).rejects.toMatchObject({name: 'ApiError', status: 409, message: 'folder is not empty'});
    });
});

describe('patch functions send only the given fields', () => {
    test('patchDriveFolder {name} alone', async () => {
        const {fn} = mockFetch(200, {id: 'd1'});
        await client.patchDriveFolder('d1', {name: 'Renamed'});
        const [url, init] = call(fn);
        expect(url).toBe(`${BASE}/drive/folders/d1`);
        expect(init.method).toBe('PATCH');
        expect(init.body).toBe('{"name":"Renamed"}');
    });

    test('patchDriveFolder {parent_id: ""} moves to the root', async () => {
        const {fn} = mockFetch(200, {id: 'd1'});
        await client.patchDriveFolder('d1', {parent_id: ''});
        expect(call(fn)[1].body).toBe('{"parent_id":""}');
    });

    test('patchDriveFile {name} alone', async () => {
        const {fn} = mockFetch(200, FILE);
        await client.patchDriveFile('f1', {name: 'b.txt'});
        const [url, init] = call(fn);
        expect(url).toBe(`${BASE}/drive/files/f1`);
        expect(init.method).toBe('PATCH');
        expect(init.body).toBe('{"name":"b.txt"}');
    });

    test('patchDriveFile {folder_id: ""} moves to the root', async () => {
        const {fn} = mockFetch(200, FILE);
        await client.patchDriveFile('f1', {folder_id: ''});
        expect(call(fn)[1].body).toBe('{"folder_id":""}');
    });

    test('patch ids are pathSeg-encoded and dot ids rejected', async () => {
        const {fn} = mockFetch(200, FILE);
        await client.patchDriveFile('a/b', {name: 'x'});
        expect(call(fn)[0]).toBe(`${BASE}/drive/files/a%2Fb`);
        fn.mockClear();
        await expect(client.patchDriveFolder('..', {name: 'x'})).rejects.toMatchObject({status: 400});
        await expect(client.patchDriveFile('.', {name: 'x'})).rejects.toMatchObject({status: 400});
        expect(fn).not.toHaveBeenCalled();
    });
});

describe('driveDownloadUrl', () => {
    test('returns a string under the plugin base and never calls fetch', () => {
        const {fn} = mockFetch(200);
        const url = client.driveDownloadUrl('f1');
        expect(typeof url).toBe('string');
        expect(url).toBe(`${BASE}/drive/files/f1/download`);
        expect(fn).not.toHaveBeenCalled();
    });

    test('applies pathSeg to the id', () => {
        expect(client.driveDownloadUrl('a/b?c#d')).toBe(`${BASE}/drive/files/a%2Fb%3Fc%23d/download`);
    });

    test.each(['', '.', '..'])('id %p throws ApiError 400', (id) => {
        expect(() => client.driveDownloadUrl(id)).toThrow(client.ApiError);
    });

    test('honors window.basename', () => {
        (window as unknown as {basename?: string}).basename = '/sub//';
        expect(client.driveDownloadUrl('f1')).toBe(`/sub${BASE}/drive/files/f1/download`);
    });
});

describe('send regression after readResponse extraction', () => {
    test('getDoc JSON error message is used', async () => {
        mockFetch(404, {error: 'doc not found'}, 'Not Found');
        await expect(client.getDoc('d1')).rejects.toMatchObject({name: 'ApiError', status: 404, message: 'doc not found'});
    });

    test('getDoc non-JSON error keeps the status text, then the generic text', async () => {
        mockFetch(500, undefined, 'Internal Server Error');
        await expect(client.getDoc('d1')).rejects.toMatchObject({status: 500, message: 'Internal Server Error'});
        mockFetch(500);
        await expect(client.getDoc('d1')).rejects.toMatchObject({status: 500, message: 'request failed (500)'});
    });

    test('getDoc 200 parses, unparsable 200 rejects invalid response', async () => {
        mockFetch(200, {id: 'd1'});
        await expect(client.getDoc('d1')).resolves.toEqual({id: 'd1'});
        mockFetch(200);
        await expect(client.getDoc('d1')).rejects.toMatchObject({status: 200, message: 'invalid response'});
    });

    test('createDocComment still sends JSON body with JSON content type', async () => {
        const {fn} = mockFetch(201, {id: 'c1'});
        await client.createDocComment('d1', 'hi');
        const [, init] = call(fn);
        expect(init.body).toBe('{"message":"hi"}');
        expect(init.headers['Content-Type']).toBe('application/json');
        expect(init.credentials).toBe('include');
    });
});
