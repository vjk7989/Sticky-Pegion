// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H19.T3 edge cases for the survey and host calls (plan docs/plans/phase-3-h19-surveys-recorder.md §3.2-§3.4, §3.6, AC .6).

import fs from 'fs';
import path from 'path';

import * as client from './client';
import type {SurveyInput} from './types';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';
const HOST = '/api/v4';

function mockFetch(status: number, body?: unknown, statusText = '') {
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

const input: SurveyInput = {title: ' L ', anonymous: false, questions: [{text: 'Why?', kind: 'text'}]};
const inputJSON = '{"title":" L ","anonymous":false,"questions":[{"text":"Why?","kind":"text"}]}';
const video = new File(['abc'], 'clip.webm', {type: 'video/webm'});
const uploaded = {file_infos: [{id: 'f1'}]};

type Call = (id: string) => Promise<unknown>;

// The seven survey calls and the two host calls with a JSON or empty body. "ID" stands for the encoded id.
const surveyCalls: Array<[string, Call, string, string, string | undefined]> = [
    ['listSurveys', (id) => client.listSurveys(id), 'GET', `${BASE}/teams/ID/surveys`, undefined],
    ['createSurvey', (id) => client.createSurvey(id, input), 'POST', `${BASE}/teams/ID/surveys`, inputJSON],
    ['getSurvey', (id) => client.getSurvey(id), 'GET', `${BASE}/surveys/ID`, undefined],
    ['answerSurvey', (id) => client.answerSurvey(id, {q1: ['a', 'b'], q2: [' x\n"y" ']}), 'POST', `${BASE}/surveys/ID/answers`, '{"answers":{"q1":["a","b"],"q2":[" x\\n\\"y\\" "]}}'],
    ['getSurveyResults', (id) => client.getSurveyResults(id), 'GET', `${BASE}/surveys/ID/results`, undefined],
    ['closeSurvey', (id) => client.closeSurvey(id), 'POST', `${BASE}/surveys/ID/close`, undefined],
    ['deleteSurvey', (id) => client.deleteSurvey(id), 'DELETE', `${BASE}/surveys/ID`, undefined],
];
const listChannels: Call = (id) => client.listMyChannels(id);
const post: Call = (id) => client.createPost(id, 'hi');
const upload: Call = (id) => client.uploadChannelFile(id, video);
const allCalls: Array<[string, Call]> = [
    ...surveyCalls.map(([name, call]): [string, Call] => [name, call]),
    ['listMyChannels', listChannels],
    ['createPost', post],
    ['uploadChannelFile', upload],
];

describe('empty and dot ids are rejected before any request', () => {
    test.each(allCalls.flatMap(([name, call]) => ['', '.', '..'].map((id) => [name, id, call] as const)))('%s(%j)', async (_name, id, call) => {
        const fn = mockFetch(200, []);
        await expect(call(id)).rejects.toMatchObject({status: 400, message: 'invalid id'});
        expect(fn).not.toHaveBeenCalled();
    });
});

describe('an id cannot change the address', () => {
    const ids: Array<[string, string]> = [['../x', '..%2Fx'], ['a?b#c&d=e', 'a%3Fb%23c%26d%3De'], ['100%', '100%25']];

    test.each(surveyCalls.flatMap(([name, call, method, url, body]) => ids.map(([id, enc]) => [name, id, call, method, url.replace('ID', enc), body] as const)))(
        '%s(%j)', async (_name, id, call, method, url, body) => {
            const fn = mockFetch(200, {});
            await call(id);
            expect(fn).toHaveBeenCalledTimes(1);
            const [sentUrl, init] = fn.mock.calls[0];
            expect([init.method, sentUrl, init.body]).toEqual([method, url, body]);
        },
    );

    test.each(ids)('host calls with %j', async (id, enc) => {
        const fn = mockFetch(200, []);
        await client.listMyChannels(id);
        expect(fn.mock.calls[0][0]).toBe(`${HOST}/users/me/teams/${enc}/channels`);
        await client.createPost(id, 'hi');
        expect([fn.mock.calls[1][0], JSON.parse(fn.mock.calls[1][1].body).channel_id]).toEqual([`${HOST}/posts`, id]);
        const up = mockFetch(201, uploaded);
        await client.uploadChannelFile(id, video);
        expect(up.mock.calls[0][0]).toBe(`${HOST}/files?channel_id=${enc}&filename=clip.webm`);
    });
});

test('every write carries the CSRF token, no GET does, and only calls with a body say what it is', async () => {
    const seen: unknown[] = [];
    for (const [name, call] of allCalls) {
        const fn = mockFetch(200, name === 'uploadChannelFile' ? uploaded : []);
        await call('x1'); // eslint-disable-line no-await-in-loop
        const init = fn.mock.calls[0][1];
        expect([name, init.credentials, init.headers['X-Requested-With']]).toEqual([name, 'include', 'XMLHttpRequest']);
        seen.push([name, init.headers['X-CSRF-Token'], init.headers['Content-Type']]);
    }
    expect(seen).toEqual([
        ['listSurveys', undefined, undefined],
        ['createSurvey', 'tok123', 'application/json'],
        ['getSurvey', undefined, undefined],
        ['answerSurvey', 'tok123', 'application/json'],
        ['getSurveyResults', undefined, undefined],
        ['closeSurvey', 'tok123', undefined],
        ['deleteSurvey', 'tok123', undefined],
        ['listMyChannels', undefined, undefined],
        ['createPost', 'tok123', 'application/json'],
        ['uploadChannelFile', 'tok123', 'application/octet-stream'],
    ]);
});

test('without a CSRF cookie no write sends an empty token', async () => {
    document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    const fn = mockFetch(201, uploaded);
    await upload('c1');
    await post('c1');
    await client.closeSurvey('s1');
    expect(fn.mock.calls.map(([, init]) => 'X-CSRF-Token' in init.headers)).toEqual([false, false, false]);
});

test('a site under a sub-path keeps it in plugin and host addresses', async () => {
    (window as unknown as {basename?: string}).basename = '/chat/';
    const fn = mockFetch(200, []);
    await client.listSurveys('t1');
    await client.listMyChannels('t1');
    await post('c1');
    const up = mockFetch(201, uploaded);
    await upload('c1');
    expect([...fn.mock.calls, ...up.mock.calls].map(([url]) => url)).toEqual([
        `/chat${BASE}/teams/t1/surveys`,
        `/chat${HOST}/users/me/teams/t1/channels`,
        `/chat${HOST}/posts`,
        `/chat${HOST}/files?channel_id=c1&filename=clip.webm`,
    ]);
});

test('a post sends its message as written, and file ids only when given', async () => {
    const fn = mockFetch(201, {id: 'p1'});
    await expect(client.createPost('c1', ' **a**\n<b>é</b> "q" ')).resolves.toBeUndefined();
    await client.createPost('c1', '', ['f1', 'f2']);
    expect(fn.mock.calls.map(([, init]) => init.body)).toEqual([
        '{"channel_id":"c1","message":" **a**\\n<b>é</b> \\"q\\" "}',
        '{"channel_id":"c1","message":"","file_ids":["f1","f2"]}',
    ]);
});

describe('upload', () => {
    test.each([
        ['a&b=c#d?.webm', 'a%26b%3Dc%23d%3F.webm'],
        ['50% + 1/2.webm', '50%25%20%2B%201%2F2.webm'],
        ['日本 é.webm', '%E6%97%A5%E6%9C%AC%20%C3%A9.webm'],
        ['..', '..'],
    ])('the file name %j reaches the server whole', async (name, enc) => {
        const fn = mockFetch(201, uploaded);
        await client.uploadChannelFile('c1', new File(['x'], name));
        const url: string = fn.mock.calls[0][0];
        expect(url).toBe(`${HOST}/files?channel_id=c1&filename=${enc}`);
        expect(new URL(url, 'http://localhost').searchParams.get('filename')).toBe(name);
    });

    test('sends the very file, also an empty one, and returns the first id', async () => {
        const fn = mockFetch(201, {file_infos: [{id: 'f1'}, {id: 'f2'}]});
        const empty = new File([], 'e.webm');
        await expect(client.uploadChannelFile('c1', video)).resolves.toBe('f1');
        await client.uploadChannelFile('c1', empty);
        expect(fn.mock.calls[0][1].body).toBe(video);
        expect(fn.mock.calls[1][1].body).toBe(empty);
    });

    test.each([
        ['no JSON', undefined],
        ['null', null],
        ['no file list', {}],
        ['a null file list', {file_infos: null}],
        ['an empty file list', {file_infos: []}],
        ['a file without an id', {file_infos: [{}]}],
        ['an empty id', {file_infos: [{id: ''}]}],
    ])('a reply with %s is an error, not a missing id', async (_label, body) => {
        mockFetch(201, body);
        const err = await upload('c1').catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 201, message: 'invalid response'});
    });
});

describe('replies', () => {
    test.each([
        ['answerSurvey', (id: string) => client.answerSurvey(id, {q: ['o']})],
        ['deleteSurvey', (id: string) => client.deleteSurvey(id)],
    ])('%s resolves on a 204 without a body', async (_name, call) => {
        mockFetch(204);
        await expect(call('s1')).resolves.toBeUndefined();
    });

    test.each(allCalls.filter(([name]) => (/^(list|create|get|close).*(Survey|Channel)/).test(name)))('%s returns the reply as sent, and a reply that is not JSON is an error', async (_name, call) => {
        const reply = [{id: 'x'}];
        mockFetch(200, reply);
        await expect(call('x1')).resolves.toBe(reply);
        mockFetch(200);
        await expect(call('x1')).rejects.toMatchObject({status: 200, message: 'invalid response'});
    });

    test.each([[null], [{}], ['x']])('a channel list that is %j is an error', async (body) => {
        mockFetch(200, body);
        await expect(client.listMyChannels('t1')).rejects.toMatchObject({name: 'ApiError', message: 'invalid response'});
    });

    test.each(surveyCalls.flatMap(([name, call]) => [400, 403, 404, 409, 500].map((status) => [name, status, call] as const)))(
        '%s passes on the server message of a %d', async (_name, status, call) => {
            mockFetch(status, {error: `server says ${status}`}, 'Status Text');
            const err = await call('x1').catch((e) => e);
            expect(err).toBeInstanceOf(client.ApiError);
            expect(err).toMatchObject({status, message: `server says ${status}`});
        },
    );

    // Host errors have "message", not "error". The screens choose their text by status, so the status must arrive.
    test.each([
        ['listMyChannels', listChannels, 401],
        ['createPost', post, 403],
        ['uploadChannelFile', upload, 413],
        ['uploadChannelFile', upload, 501],
    ])('%s keeps the status of a host error', async (_name, call, status) => {
        const body = {id: 'api.context.permissions.app_error', message: 'You do not have the appropriate permissions.', status_code: status};
        mockFetch(status, body, 'Status Text');
        const err = await call('x1').catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status, message: 'Status Text'});
        mockFetch(status, body);
        await expect(call('x1')).rejects.toMatchObject({status, message: `request failed (${status})`});
        mockFetch(status, undefined, 'Status Text');
        await expect(call('x1')).rejects.toMatchObject({status, message: 'Status Text'});
    });

    test.each(allCalls)('%s passes on a network failure', async (_name, call) => {
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(call('x1')).rejects.toThrow('Failed to fetch');
    });
});

const read = (...parts: string[]) => fs.readFileSync(path.join(__dirname, ...parts), 'utf8').replace(/\r\n/g, '\n');
const root = (...parts: string[]) => read('..', '..', '..', ...parts);

type Field = {type: string; optional: boolean};

// The fields in "a: string; b?: number", on one line or several.
const parseFields = (body: string): Record<string, Field> => Object.fromEntries(
    body.split(/;\s*/).map((f) => (/^\s*(\w+)(\??): (.+)$/).exec(f)).filter(Boolean).map((m) => [m![1], {type: m![3], optional: m![2] === '?'}]),
);
const tsFields = (name: string) => parseFields(new RegExp(`export type ${name} = \\{([\\s\\S]*?)\\n?\\};\\n`).exec(read('types.ts'))![1]);

const TS_OF_GO: Record<string, string> = {string: 'string', int: 'number', int64: 'number', bool: 'boolean', '[]string': 'string[]'};

// JSON names of a Go struct. "omitempty" means that the field can be missing.
function goFields(src: string, name: string): Record<string, Field> {
    const body = new RegExp(`type ${name} struct \\{\\n([^}]*)\\n\\}`).exec(src)![1];
    return Object.fromEntries([...body.matchAll(/^\s+\w+\s+(\S+)\s+`json:"(\w+)(,omitempty)?"`$/gm)].
        map((m) => [m[2], {type: TS_OF_GO[m[1]] ?? m[1].replace(/^\[\](?:store\.)?(\w+)$/, '$1[]'), optional: Boolean(m[3])}]));
}
const quoted = (s: string) => (s.match(/["']\w*["']/g) ?? []).map((q) => q.slice(1, -1)).sort();

describe('the TS types match the server', () => {
    const surveys = root('workbench', 'server', 'store', 'surveys.go');
    const answers = root('workbench', 'server', 'store', 'survey_answers.go');
    const api = root('workbench', 'server', 'api_surveys.go');

    test('SurveyOption and SurveyQuestion, with exactly the kinds the server accepts', () => {
        expect(tsFields('SurveyOption')).toEqual(goFields(surveys, 'SurveyOption'));
        const {kind, ...rest} = tsFields('SurveyQuestion');
        const {kind: goKind, ...goRest} = goFields(surveys, 'SurveyQuestion');
        expect(rest).toEqual(goRest);
        expect(goKind.optional).toBe(kind.optional);
        expect(quoted(kind.type)).toEqual(['many', 'one', 'text']);
        expect(quoted(kind.type)).toEqual(quoted((/surveyKinds = \[\]string\{(.*)\}/).exec(surveys)![1]));
    });

    test('Survey; the server always sends questions except in the list', () => {
        const go = goFields(surveys, 'Survey');
        expect(Object.keys(go)).toHaveLength(10);
        expect(tsFields('Survey')).toEqual({...go, questions: {type: 'SurveyQuestion[]', optional: false}});
        expect(read('types.ts')).toContain('export type SurveyListItem = Omit<Survey, \'questions\'> & {questions?: SurveyQuestion[]};');
    });

    test('SurveyResults down to the options and texts', () => {
        const block = (/export type SurveyResults = \{\n([\s\S]*?)\n\};\n/).exec(read('types.ts'))![1];
        const [, head, option, text] = (/^([\s\S]*?) {4}questions: Array<Omit<SurveyQuestion, 'options'> & \{\n\s+options: Array<SurveyOption & \{(.*)\}>;\n\s+texts: Array<\{(.*)\}>;\n\s+\}>;$/).exec(block)!;
        const {answer_count: count, hidden} = parseFields(head);
        const go = goFields(answers, 'SurveyResults');
        expect(Object.keys(go).sort()).toEqual(['answer_count', 'hidden', 'questions']);
        expect(count).toEqual(go.answer_count);
        expect(quoted(hidden.type)).toEqual(['', ...quoted([...answers.matchAll(/out\.Hidden = (".*")/g)].map((m) => m[1]).join())]);
        expect(quoted(hidden.type)).toEqual(['', 'few', 'open']);
        expect({...tsFields('SurveyOption'), ...parseFields(option)}).toEqual(goFields(answers, 'SurveyResultOption'));
        expect(parseFields(text)).toEqual(goFields(answers, 'SurveyResultText'));
        expect(Object.keys(goFields(answers, 'SurveyResultQuestion')).sort()).toEqual(['id', 'kind', 'options', 'text', 'texts']);
    });

    test('the create and answer bodies have only keys the server reads, since it refuses others', () => {
        expect(Object.keys(goFields(api, 'surveyBody')).sort()).toEqual(['anonymous', 'questions', 'title']);
        expect((/export type SurveyInput = \{\n([\s\S]*?)\n\};/).exec(read('types.ts'))![1].replace(/\n\s+/g, ' ').trim()).
            toBe('title: string; anonymous: boolean; questions: Array<{text: string; kind: SurveyQuestion[\'kind\']; options?: Array<{label: string}>}>;');
        expect((/type surveyAnswerBody struct \{\n(.*)\n\}/).exec(api)![1]).toMatch(/map\[string\]\[\]string\s+`json:"answers"`/);
    });

    test('the host sends and reads the names used here', () => {
        const model = (file: string) => root('server', 'public', 'model', file);
        const channel = model('channel.go');
        const {type, ...rest} = tsFields('HostChannel');
        expect(goFields(channel, 'Channel')).toMatchObject(rest);

        // The host may have further types; the four used here must mean what the workbench takes them for.
        const types = [...channel.matchAll(/ChannelType(Open|Private|Direct|Group)\s+ChannelType = ("\w")/g)].map((m) => m[2]);
        expect(types).toEqual(['"O"', '"P"', '"D"', '"G"']);
        expect(quoted(type.type)).toEqual(quoted(types.join()));
        for (const name of ['channel_id', 'message', 'file_ids']) {
            expect([name, new RegExp(`json:"${name}[",]`).test(model('post.go'))]).toEqual([name, true]);
        }
        expect(model('file.go')).toContain('json:"file_infos"');
    });
});
