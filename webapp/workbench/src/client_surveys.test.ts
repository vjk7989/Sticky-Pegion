// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';
import type {SurveyInput} from './types';

const fetchMock = jest.fn();

beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ok: true, status: 200, json: async () => []});
    global.fetch = fetchMock;
    document.cookie = 'MMCSRF=tok';
});

const api = '/plugins/com.stickypigeon.workbench/api/v1';
const sent = () => {
    const [url, init] = fetchMock.mock.calls[0];
    return [init.method, url, init.body === undefined ? undefined : JSON.parse(init.body)];
};
const input: SurveyInput = {title: 'Lunch', anonymous: true, questions: [{text: 'Where?', kind: 'one', options: [{label: 'A'}, {label: 'B'}]}]};

test.each([
    ['listSurveys', () => client.listSurveys('t'), 'GET', `${api}/teams/t/surveys`, undefined],
    ['createSurvey', () => client.createSurvey('t', input), 'POST', `${api}/teams/t/surveys`, input],
    ['getSurvey', () => client.getSurvey('s'), 'GET', `${api}/surveys/s`, undefined],
    ['answerSurvey', () => client.answerSurvey('s', {q: ['o']}), 'POST', `${api}/surveys/s/answers`, {answers: {q: ['o']}}],
    ['getSurveyResults', () => client.getSurveyResults('s'), 'GET', `${api}/surveys/s/results`, undefined],
    ['closeSurvey', () => client.closeSurvey('s'), 'POST', `${api}/surveys/s/close`, undefined],
    ['deleteSurvey', () => client.deleteSurvey('s'), 'DELETE', `${api}/surveys/s`, undefined],
    ['listMyChannels', () => client.listMyChannels('t'), 'GET', '/api/v4/users/me/teams/t/channels', undefined],
    ['createPost', () => client.createPost('c', 'hi'), 'POST', '/api/v4/posts', {channel_id: 'c', message: 'hi'}],
])('%s', async (_name, call, method, url, body) => {
    await call();
    expect(sent()).toEqual([method, url, body]);
});

test('uploadChannelFile sends the raw file with the CSRF token and returns the file id', async () => {
    fetchMock.mockResolvedValue({ok: true, status: 201, json: async () => ({file_infos: [{id: 'f1'}]})});
    const file = new File(['x'], 'a b.webm');
    await expect(client.uploadChannelFile('c', file)).resolves.toBe('f1');
    const [url, init] = fetchMock.mock.calls[0];
    expect([init.method, url]).toEqual(['POST', '/api/v4/files?channel_id=c&filename=a%20b.webm']);
    expect(init.body).toBe(file);
    expect(init.headers['X-CSRF-Token']).toBe('tok');
});

test('bad ids are refused before any request', async () => {
    await expect(client.getSurvey('..')).rejects.toThrow('invalid id');
    await expect(client.listMyChannels('')).rejects.toThrow('invalid id');
    await expect(client.createPost('', 'hi')).rejects.toThrow('invalid id');
    await expect(client.uploadChannelFile('.', new File([], 'a'))).rejects.toThrow('invalid id');
    expect(fetchMock).not.toHaveBeenCalled();
});
