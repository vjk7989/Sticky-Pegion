// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {createRoomAt, freeCell, getRoomsState, loadRooms, moveRoomTo, onRoomsChanged, removeRoom} from './rooms_store';
import type {Room} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const room = (id: string, x = 0, y = 0, w = 1, h = 1): Room => ({id, team_id: 't', channel_id: 'c', name: id, channel_name: id, x, y, w, h, create_at: 0, update_at: 0});

test('loadRooms fills the list; stale team ignored', async () => {
    let release: (v: Room[]) => void = () => undefined;
    mocked.listRooms.mockReturnValueOnce(new Promise((r) => {
        release = r;
    }));
    const first = loadRooms('slow');
    mocked.listRooms.mockResolvedValue([room('a')]);
    await loadRooms('fast');
    release([room('old')]);
    await first;
    expect(getRoomsState().teamId).toBe('fast');
    expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['a']);
    expect(getRoomsState().loading).toBe(false);
});

test('load rejection sets error', async () => {
    mocked.listRooms.mockRejectedValueOnce(new Error('down'));
    await loadRooms('fast');
    expect(getRoomsState().error).toBe('down');
    expect(getRoomsState().loading).toBe(false);
});

test('each mutation calls the api then reloads', async () => {
    mocked.listRooms.mockResolvedValue([]);
    mocked.createRoom.mockResolvedValue(room('a'));
    mocked.moveRoom.mockResolvedValue(room('a'));
    mocked.deleteRoom.mockResolvedValue(undefined);
    mocked.listRooms.mockClear();
    const input = {name: 'n', x: 0, y: 0, w: 1, h: 1};
    await createRoomAt(input);
    expect(mocked.createRoom).toHaveBeenCalledWith('fast', input);
    await moveRoomTo('a', {x: 1, y: 1, w: 1, h: 1});
    expect(mocked.moveRoom).toHaveBeenCalledWith('a', {x: 1, y: 1, w: 1, h: 1});
    await removeRoom('a');
    expect(mocked.deleteRoom).toHaveBeenCalledWith('a');
    expect(mocked.listRooms).toHaveBeenCalledTimes(3);
});

test('failed mutation sets error, rethrows, does not reload', async () => {
    mocked.deleteRoom.mockRejectedValueOnce(new Error('nope'));
    mocked.listRooms.mockClear();
    await expect(removeRoom('a')).rejects.toThrow('nope');
    expect(getRoomsState().error).toBe('nope');
    expect(mocked.listRooms).not.toHaveBeenCalled();
});

test('onRoomsChanged reloads only for the current team', async () => {
    mocked.listRooms.mockResolvedValue([room('z')]);
    mocked.listRooms.mockClear();
    await onRoomsChanged('other');
    expect(mocked.listRooms).not.toHaveBeenCalled();
    await onRoomsChanged('fast');
    expect(mocked.listRooms).toHaveBeenCalledTimes(1);
    expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['z']);
});

test('freeCell: empty grid gives origin', () => {
    expect(freeCell([], 2, 2)).toEqual({x: 0, y: 0});
});

test('freeCell skips occupied cells', () => {
    expect(freeCell([room('a', 0, 0, 2, 2)], 2, 2)).toEqual({x: 2, y: 0});
});

test('freeCell wraps to the next row', () => {
    expect(freeCell([room('a', 0, 0, 12, 1)], 3, 2)).toEqual({x: 0, y: 1});
});

test('freeCell returns null when full or too big', () => {
    expect(freeCell([room('a', 0, 0, 12, 24)], 1, 1)).toBeNull();
    expect(freeCell([], 13, 1)).toBeNull();
    expect(freeCell([], 1, 25)).toBeNull();
});

test('freeCell fits boxes exactly at the edges', () => {
    expect(freeCell([], 12, 24)).toEqual({x: 0, y: 0});
    expect(freeCell([room('a', 0, 0, 12, 23)], 12, 1)).toEqual({x: 0, y: 23});
    expect(freeCell([room('a', 0, 0, 11, 24)], 1, 24)).toEqual({x: 11, y: 0});
});
