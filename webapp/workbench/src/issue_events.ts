// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useCallback, useEffect, useRef, useState} from 'react';

import {pluginId} from './manifest';

// An open issue panel's sections listen here: comments, files and blocked-by links all share one event.
const listeners = new Set<{issueId: string; onChange: () => void}>();

export function subscribeIssueDetail(issueId: string, onChange: () => void) {
    const listener = {issueId, onChange};
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

// After a websocket reconnect, events may have been missed.
export function reloadIssueDetails() {
    listeners.forEach((l) => l.onChange());
}

// One section of the panel: loads on mount and again on each event or retry. data stays null until a load succeeds,
// and a later failed reload keeps what is shown. fetch must be a stable function.
export function useIssueDetail<T>(issueId: string, fetch: (id: string) => Promise<T>) {
    const [data, setData] = useState<T | null>(null);
    const [failed, setFailed] = useState(false);
    const latest = useRef(0); // only the newest request may apply its result

    const reload = useCallback(() => {
        latest.current += 1;
        const mine = latest.current;
        setFailed(false);
        fetch(issueId).then((v) => {
            if (mine === latest.current) {
                setData(() => v);
            }
        }).catch(() => {
            if (mine === latest.current) {
                setFailed(true);
            }
        });
    }, [issueId, fetch]);

    useEffect(() => {
        const unsubscribe = subscribeIssueDetail(issueId, reload);
        reload();
        return unsubscribe;
    }, [issueId, reload]);

    return {data, failed, reload};
}

export const issueWsHandlers: Record<string, (msg: {data?: unknown}) => void> = {
    [`custom_${pluginId}_issue_detail_changed`]: (msg) => {
        const issueId = (msg?.data as {issue_id?: unknown} | undefined)?.issue_id;
        listeners.forEach((l) => {
            if (l.issueId === issueId) {
                l.onChange();
            }
        });
    },
};
