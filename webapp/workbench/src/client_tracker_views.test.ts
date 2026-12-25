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
    ['listIssueTemplates', () => client.listIssueTemplates('p/1'), 'GET', '/projects/p%2F1/issue-templates', undefined],
    ['createIssueTemplate', () => client.createIssueTemplate('p1', {name: 'Bug', label_ids: ['l1']}), 'POST', '/projects/p1/issue-templates', {name: 'Bug', label_ids: ['l1']}],
    ['patchIssueTemplate', () => client.patchIssueTemplate('t 1', {title: ''}), 'PATCH', '/issue_templates/t%201', {title: ''}],
    ['deleteIssueTemplate', () => client.deleteIssueTemplate('t1'), 'DELETE', '/issue_templates/t1', undefined],
    ['listTrackerViews', () => client.listTrackerViews('p1'), 'GET', '/projects/p1/views', undefined],
    ['createTrackerView', () => client.createTrackerView('p1', {name: 'Mine', query: 'assignee=u1', view: 'board', shared: false}), 'POST', '/projects/p1/views', {name: 'Mine', query: 'assignee=u1', view: 'board', shared: false}],
    ['deleteTrackerView', () => client.deleteTrackerView('v/1'), 'DELETE', '/tracker_views/v%2F1', undefined],
    ['bulkPatchIssues', () => client.bulkPatchIssues('p 1', {issue_ids: ['i1', 'i2'], priority: 0, add_label_ids: ['l1']}), 'POST', '/projects/p%201/issues/bulk', {issue_ids: ['i1', 'i2'], priority: 0, add_label_ids: ['l1']}],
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

test('bad ids fail before any request', async () => {
    const fn = mockFetch();
    const calls: Array<() => Promise<unknown>> = [
        () => client.listIssueTemplates(''),
        () => client.createIssueTemplate('..', {name: 'x'}),
        () => client.patchIssueTemplate('.', {}),
        () => client.deleteIssueTemplate(''),
        () => client.listTrackerViews('..'),
        () => client.createTrackerView('', {name: 'x', query: '', view: 'list', shared: false}),
        () => client.deleteTrackerView('..'),
        () => client.bulkPatchIssues('', {issue_ids: ['i1']}),
    ];
    for (const call of calls) {
        // eslint-disable-next-line no-await-in-loop
        await expect(call()).rejects.toMatchObject({name: 'ApiError', status: 400});
    }
    expect(fn).not.toHaveBeenCalled();
});
