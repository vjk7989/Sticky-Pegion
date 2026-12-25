// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {issueWsHandlers, reloadIssueDetails, subscribeIssueDetail} from './issue_events';

const EVENT = 'custom_com.stickypigeon.workbench_issue_detail_changed';

test('only one event is handled', () => {
    expect(Object.keys(issueWsHandlers)).toEqual([EVENT]);
});

test('the event reaches only the listeners of that issue, until they unsubscribe', () => {
    const mine = jest.fn();
    const other = jest.fn();
    const offMine = subscribeIssueDetail('i1', mine);
    const offOther = subscribeIssueDetail('i2', other);

    issueWsHandlers[EVENT]({data: {issue_id: 'i1'}});
    expect(mine).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();

    offMine();
    issueWsHandlers[EVENT]({data: {issue_id: 'i1'}});
    expect(mine).toHaveBeenCalledTimes(1);
    offOther();
});

test('a payload without an issue id is ignored', () => {
    const fn = jest.fn();
    const off = subscribeIssueDetail('i1', fn);
    issueWsHandlers[EVENT]({});
    issueWsHandlers[EVENT]({data: {}});
    expect(fn).not.toHaveBeenCalled();
    off();
});

test('a reconnect reloads every open listener', () => {
    const a = jest.fn();
    const b = jest.fn();
    const offs = [subscribeIssueDetail('i1', a), subscribeIssueDetail('i2', b)];
    reloadIssueDetails();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    offs.forEach((off) => off());
});
