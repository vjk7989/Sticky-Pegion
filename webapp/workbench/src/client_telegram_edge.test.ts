// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';

type FakeRes = {ok: boolean; status: number; statusText: string; json: () => Promise<unknown>};

function mockRes(res: Partial<FakeRes> & {status: number}) {
    const full: FakeRes = {
        ok: res.status >= 200 && res.status < 300,
        statusText: '',
        json: async () => {
            throw new SyntaxError('Unexpected token < in JSON');
        },
        ...res,
    };
    const fn = jest.fn().mockResolvedValue(full);
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

const jsonBody = (body: unknown) => async () => body;

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

afterEach(() => {
    document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

describe('H13a.6 telegram client: methods and paths (AC §3 Routes)', () => {
    test('getTelegramStatus is GET /telegram with no body and no Content-Type', async () => {
        const fn = mockRes({status: 200, json: jsonBody({enabled: true, connected: false})});
        await expect(client.getTelegramStatus()).resolves.toEqual({enabled: true, connected: false});
        expect(fn).toHaveBeenCalledTimes(1);
        const [url, init] = fn.mock.calls[0];
        expect(url).toBe(`${BASE}/telegram`);
        expect(init.method).toBe('GET');
        expect(init.body).toBeUndefined();
        expect(init.headers['Content-Type']).toBeUndefined();
    });

    test('linkTelegram is POST /telegram/link (not GET, not PUT) and returns the url from a 201', async () => {
        const fn = mockRes({status: 201, json: jsonBody({url: 'https://t.me/bot?start=abc'})});
        await expect(client.linkTelegram()).resolves.toEqual({url: 'https://t.me/bot?start=abc'});
        const [url, init] = fn.mock.calls[0];
        expect(url).toBe(`${BASE}/telegram/link`);
        expect(init.method).toBe('POST');
        expect(init.body).toBeUndefined();
    });

    test('unlinkTelegram is DELETE /telegram (not POST /telegram/unlink)', async () => {
        const fn = mockRes({status: 204});
        await client.unlinkTelegram();
        const [url, init] = fn.mock.calls[0];
        expect(url).toBe(`${BASE}/telegram`);
        expect(init.method).toBe('DELETE');
        expect(init.body).toBeUndefined();
    });

    test('each call makes exactly one fetch', async () => {
        const fn = mockRes({status: 200, json: jsonBody({})});
        await client.getTelegramStatus();
        expect(fn).toHaveBeenCalledTimes(1);
        await client.linkTelegram();
        expect(fn).toHaveBeenCalledTimes(2);
    });
});

describe('H13a.6 CSRF only on non-GET', () => {
    test('no CSRF header on GET even with the cookie present', async () => {
        const fn = mockRes({status: 200, json: jsonBody({enabled: false, connected: false})});
        await client.getTelegramStatus();
        expect(Object.keys(fn.mock.calls[0][1].headers)).not.toContain('X-CSRF-Token');
    });

    test('CSRF token read from among several cookies', async () => {
        document.cookie = 'other=1';
        document.cookie = 'MMCSRF=abc=def';
        const fn = mockRes({status: 204});
        await client.unlinkTelegram();
        expect(fn.mock.calls[0][1].headers['X-CSRF-Token']).toBe('abc=def');
    });

    test('no MMCSRF cookie: POST and DELETE send no empty CSRF header', async () => {
        document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
        const fn = mockRes({status: 201, json: jsonBody({url: 'u'})});
        await client.linkTelegram();
        expect(Object.keys(fn.mock.calls[0][1].headers)).not.toContain('X-CSRF-Token');
        mockRes({status: 204});
        const fn2 = (global as unknown as {fetch: jest.Mock}).fetch;
        await client.unlinkTelegram();
        expect(Object.keys(fn2.mock.calls[0][1].headers)).not.toContain('X-CSRF-Token');
    });
});

describe('H13a.6 response handling', () => {
    test('204 resolves to undefined without reading the body', async () => {
        const json = jest.fn(async () => {
            throw new Error('must not read');
        });
        mockRes({status: 204, json});
        await expect(client.unlinkTelegram()).resolves.toBeUndefined();
        expect(json).not.toHaveBeenCalled();
    });

    test('503 "telegram is not configured" surfaces as ApiError with status 503', async () => {
        mockRes({status: 503, statusText: 'Service Unavailable', json: jsonBody({error: 'telegram is not configured'})});
        const err = await client.linkTelegram().catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toBeInstanceOf(Error);
        expect(err.status).toBe(503);
        expect(err.message).toBe('telegram is not configured');
    });

    test('401 on status fetch rejects with ApiError status 401', async () => {
        mockRes({status: 401, statusText: 'Unauthorized', json: jsonBody({error: 'unauthorized'})});
        await expect(client.getTelegramStatus()).rejects.toMatchObject({name: 'ApiError', status: 401, message: 'unauthorized'});
    });

    test('non-JSON error body (HTML proxy page) keeps the status text', async () => {
        mockRes({status: 502, statusText: 'Bad Gateway'});
        await expect(client.linkTelegram()).rejects.toMatchObject({name: 'ApiError', status: 502, message: 'Bad Gateway'});
    });

    test('non-JSON error body and empty status text falls back to "request failed (status)"', async () => {
        mockRes({status: 503, statusText: ''});
        await expect(client.unlinkTelegram()).rejects.toMatchObject({status: 503, message: 'request failed (503)'});
    });

    test('JSON error body with blank or non-string error keeps the status text', async () => {
        mockRes({status: 500, statusText: 'Internal Server Error', json: jsonBody({error: '   '})});
        await expect(client.getTelegramStatus()).rejects.toMatchObject({status: 500, message: 'Internal Server Error'});
        mockRes({status: 500, statusText: 'Internal Server Error', json: jsonBody({error: {code: 1}})});
        await expect(client.getTelegramStatus()).rejects.toMatchObject({status: 500, message: 'Internal Server Error'});
        mockRes({status: 500, statusText: 'Internal Server Error', json: jsonBody(null)});
        await expect(client.getTelegramStatus()).rejects.toMatchObject({status: 500, message: 'Internal Server Error'});
    });

    test('2xx with a non-JSON body rejects with ApiError "invalid response"', async () => {
        mockRes({status: 200});
        await expect(client.getTelegramStatus()).rejects.toMatchObject({name: 'ApiError', status: 200, message: 'invalid response'});
        mockRes({status: 201});
        await expect(client.linkTelegram()).rejects.toMatchObject({name: 'ApiError', status: 201, message: 'invalid response'});
    });

    test('299 is still success; 300 is an error', async () => {
        mockRes({status: 299, json: jsonBody({enabled: true, connected: true})});
        await expect(client.getTelegramStatus()).resolves.toEqual({enabled: true, connected: true});
        mockRes({status: 300, ok: false, statusText: 'Multiple Choices'});
        await expect(client.getTelegramStatus()).rejects.toMatchObject({status: 300});
    });

    test('network failure propagates the fetch rejection', async () => {
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(client.linkTelegram()).rejects.toThrow('Failed to fetch');
    });
});

describe('H13a.6 basename prefix', () => {
    test.each([
        ['/chat', `/chat${BASE}/telegram`],
        ['/chat/', `/chat${BASE}/telegram`],
        ['/chat///', `/chat${BASE}/telegram`],
        ['/', `${BASE}/telegram`],
        ['', `${BASE}/telegram`],
    ])('basename %p gives %p', async (basename, expected) => {
        (window as unknown as {basename?: string}).basename = basename;
        const fn = mockRes({status: 204});
        await client.unlinkTelegram();
        expect(fn.mock.calls[0][0]).toBe(expected);
    });

    test('basename applies to the link path too', async () => {
        (window as unknown as {basename?: string}).basename = '/sub/dir/';
        const fn = mockRes({status: 201, json: jsonBody({url: 'u'})});
        await client.linkTelegram();
        expect(fn.mock.calls[0][0]).toBe(`/sub/dir${BASE}/telegram/link`);
    });

    test('basename is read per call, not cached at import', async () => {
        const fn = mockRes({status: 200, json: jsonBody({enabled: true, connected: false})});
        await client.getTelegramStatus();
        (window as unknown as {basename?: string}).basename = '/late';
        await client.getTelegramStatus();
        expect(fn.mock.calls.map((c) => c[0])).toEqual([`${BASE}/telegram`, `/late${BASE}/telegram`]);
    });
});
