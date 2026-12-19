// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Reads who is in a room's call from the Mattermost Calls plugin; nothing here is stored by this plugin.
const CALLS_ID = 'com.mattermost.calls';

export const callsEventNames = ['user_joined', 'user_left', 'call_start', 'call_end'].map((e) => `custom_${CALLS_ID}_${e}`);

type CallsChannelState = {channel_id?: string; call?: {sessions?: Array<{user_id?: string}>} | null};

// channel_id -> user ids in the active call. Empty when Calls is not installed (the request 404s).
export async function fetchRoomOccupants(channelIds: string[]): Promise<Record<string, string[]>> {
    const wanted = new Set(channelIds);
    const base = ((window as Window & {basename?: string}).basename || '').replace(/\/+$/, '');
    let states: CallsChannelState[];
    try {
        const res = await fetch(`${base}/plugins/${CALLS_ID}/channels`, {
            headers: {'X-Requested-With': 'XMLHttpRequest'},
            credentials: 'include',
        });
        if (!res.ok) {
            return {};
        }
        states = await res.json();
    } catch {
        return {};
    }
    const result: Record<string, string[]> = {};
    if (!Array.isArray(states)) {
        return result;
    }
    for (const s of states) {
        if (s?.channel_id && wanted.has(s.channel_id) && s.call) {
            const ids = (Array.isArray(s.call.sessions) ? s.call.sessions : []).map((x) => x?.user_id).filter((id): id is string => Boolean(id));
            result[s.channel_id] = [...new Set(ids)];
        }
    }
    return result;
}

export function joinRoomCall(channelId: string) {
    window.postMessage({type: 'connectCall', channelID: channelId}, window.origin);
}

const listeners = new Set<() => void>();

// Called by OfficeMain to re-read occupants whenever a Calls event arrives.
export function subscribeCallsChanged(listener: () => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export const callsWsHandlers: Record<string, (msg: {data?: unknown}) => void> = Object.fromEntries(
    callsEventNames.map((name) => [name, () => listeners.forEach((l) => l())]),
);
