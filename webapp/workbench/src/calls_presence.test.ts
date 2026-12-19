// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {callsEventNames, callsWsHandlers, fetchRoomOccupants, joinRoomCall, subscribeCallsChanged} from './calls_presence';

const respond = (status: number, body: unknown) => {
    global.fetch = jest.fn().mockResolvedValue({ok: status >= 200 && status < 300, status, json: async () => body}) as never;
};

afterEach(() => {
    jest.restoreAllMocks();
});

describe('fetchRoomOccupants', () => {
    it('returns {} when Calls is not installed (404)', async () => {
        respond(404, {});
        expect(await fetchRoomOccupants(['c1'])).toEqual({});
    });

    it('returns {} when the request fails or the body is not a list', async () => {
        global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as never;
        expect(await fetchRoomOccupants(['c1'])).toEqual({});
        respond(200, {oops: true});
        expect(await fetchRoomOccupants(['c1'])).toEqual({});
    });

    it('collects session user ids for matching channels with an active call only', async () => {
        respond(200, [
            {channel_id: 'c1', enabled: true, call: {sessions: [{session_id: 's1', user_id: 'u1'}, {session_id: 's2', user_id: 'u2'}]}},
            {channel_id: 'c2', enabled: true},
            {channel_id: 'c3', call: {sessions: [{user_id: 'u3'}]}},
            {channel_id: 'c4', call: {sessions: []}},
        ]);
        expect(await fetchRoomOccupants(['c1', 'c2', 'c4'])).toEqual({c1: ['u1', 'u2'], c4: []});
    });

    it('lists a user once per channel and skips malformed sessions', async () => {
        respond(200, [{channel_id: 'c1', call: {sessions: [{user_id: 'u1'}, null, 'x', {user_id: 'u2'}, {user_id: 'u1'}]}}]);
        expect(await fetchRoomOccupants(['c1'])).toEqual({c1: ['u1', 'u2']});
    });

    it('calls the plugin endpoint with credentials', async () => {
        respond(200, []);
        await fetchRoomOccupants([]);
        const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
        expect(url).toBe('/plugins/com.mattermost.calls/channels');
        expect(init.credentials).toBe('include');
    });
});

describe('joinRoomCall', () => {
    it('posts connectCall for the channel', () => {
        const spy = jest.spyOn(window, 'postMessage').mockImplementation(() => {});
        joinRoomCall('c1');
        expect(spy).toHaveBeenCalledWith({type: 'connectCall', channelID: 'c1'}, window.origin);
    });
});

describe('Calls events', () => {
    it('uses the four plugin event names', () => {
        expect(callsEventNames).toEqual([
            'custom_com.mattermost.calls_user_joined',
            'custom_com.mattermost.calls_user_left',
            'custom_com.mattermost.calls_call_start',
            'custom_com.mattermost.calls_call_end',
        ]);
        expect(Object.keys(callsWsHandlers)).toEqual(callsEventNames);
    });

    it('every event notifies subscribers until they unsubscribe', () => {
        const l = jest.fn();
        const off = subscribeCallsChanged(l);
        callsEventNames.forEach((n) => callsWsHandlers[n]({}));
        expect(l).toHaveBeenCalledTimes(4);
        off();
        callsWsHandlers[callsEventNames[0]]({});
        expect(l).toHaveBeenCalledTimes(4);
    });
});
