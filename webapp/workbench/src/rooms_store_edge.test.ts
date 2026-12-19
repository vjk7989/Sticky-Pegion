// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {canPlace} from './components/room_map';
import {
    GRID_COLS,
    GRID_ROWS,
    createRoomAt,
    freeCell,
    getRoomsState,
    loadRooms,
    moveRoomTo,
    onRoomsChanged,
    removeRoom,
    roomsWsHandlers,
} from './rooms_store';
import type {Room} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const room = (id: string, x = 0, y = 0, w = 1, h = 1): Room => ({id, team_id: 't', channel_id: `c-${id}`, name: id, channel_name: `ch-${id}`, x, y, w, h, create_at: 0, update_at: 0});

type Deferred<T> = {promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void};
function deferred<T>(): Deferred<T> {
    let resolve: (v: T) => void = () => undefined;
    let reject: (e: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

async function seed(teamId: string, rooms: Room[]) {
    mocked.listRooms.mockResolvedValue(rooms);
    await loadRooms(teamId);
    mocked.listRooms.mockClear();
}

const WS = 'custom_com.stickypigeon.workbench_rooms_changed';

beforeEach(() => {
    jest.resetAllMocks();
});

describe('no team loaded yet (fresh module)', () => {
    type StoreMod = typeof import('./rooms_store');
    function fresh(): {store: StoreMod; api: jest.Mocked<typeof api>} {
        let out: {store: StoreMod; api: jest.Mocked<typeof api>} | undefined;
        jest.isolateModules(() => {
            out = {store: require('./rooms_store'), api: require('./client')};
        });
        return out!;
    }

    test('initial state is empty, not loading, no error', () => {
        const {store} = fresh();
        expect(store.getRoomsState()).toEqual({teamId: '', rooms: [], loading: false, error: ''});
    });

    test('onRoomsChanged for some team is ignored while no team is loaded', async () => {
        const {store, api: a} = fresh();
        await store.onRoomsChanged('t1');
        expect(a.listRooms).not.toHaveBeenCalled();
        expect(store.getRoomsState()).toEqual({teamId: '', rooms: [], loading: false, error: ''});
    });

    test('onRoomsChanged with an empty team id is ignored while no team is loaded', async () => {
        const {store, api: a} = fresh();
        await store.onRoomsChanged('');
        expect(a.listRooms).not.toHaveBeenCalled();
        expect(store.getRoomsState()).toEqual({teamId: '', rooms: [], loading: false, error: ''});
    });

    test('a ws event with an empty team_id is ignored while no team is loaded', () => {
        const {store, api: a} = fresh();
        store.roomsWsHandlers[WS]({data: {team_id: ''}});
        expect(a.listRooms).not.toHaveBeenCalled();
    });
});

describe('loadRooms and the stale-team guard', () => {
    test('state has exactly teamId, rooms, loading, error', async () => {
        await seed('s-1', [room('a')]);
        expect(Object.keys(getRoomsState()).sort()).toEqual(['error', 'loading', 'rooms', 'teamId']);
    });

    test('loading is true in flight and the team switch clears old rooms at once', async () => {
        await seed('s-2', [room('old')]);
        const d = deferred<Room[]>();
        mocked.listRooms.mockReturnValue(d.promise);
        const p = loadRooms('s-3');
        expect(mocked.listRooms).toHaveBeenCalledWith('s-3');
        expect(getRoomsState()).toMatchObject({teamId: 's-3', rooms: [], loading: true, error: ''});
        d.resolve([room('new')]);
        await p;
        expect(getRoomsState()).toMatchObject({teamId: 's-3', loading: false});
        expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['new']);
    });

    test('reloading the same team keeps the current rooms while loading', async () => {
        await seed('s-4', [room('keep')]);
        const d = deferred<Room[]>();
        mocked.listRooms.mockReturnValue(d.promise);
        const p = loadRooms('s-4');
        expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['keep']);
        expect(getRoomsState().loading).toBe(true);
        d.resolve([room('fresh')]);
        await p;
        expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['fresh']);
    });

    test('a late resolve from the old team is dropped', async () => {
        const slow = deferred<Room[]>();
        mocked.listRooms.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([room('b')]);
        const first = loadRooms('old-1');
        await loadRooms('new-1');
        slow.resolve([room('stale')]);
        await first;
        expect(getRoomsState()).toMatchObject({teamId: 'new-1', loading: false, error: ''});
        expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['b']);
    });

    test('a late reject from the old team does not set error or loading', async () => {
        const slow = deferred<Room[]>();
        mocked.listRooms.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([room('b')]);
        const first = loadRooms('old-2');
        await loadRooms('new-2');
        slow.reject(new Error('old team down'));
        await first;
        expect(getRoomsState()).toMatchObject({teamId: 'new-2', loading: false, error: ''});
        expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['b']);
    });

    test('a late reject while the new team is still loading leaves it loading', async () => {
        const slow = deferred<Room[]>();
        const pending = deferred<Room[]>();
        mocked.listRooms.mockReturnValueOnce(slow.promise).mockReturnValueOnce(pending.promise);
        const first = loadRooms('old-3');
        const second = loadRooms('new-3');
        slow.reject(new Error('old'));
        await first;
        expect(getRoomsState()).toMatchObject({teamId: 'new-3', loading: true, error: ''});
        pending.resolve([]);
        await second;
        expect(getRoomsState().loading).toBe(false);
    });

    test('a non-Error rejection gives "Request failed"', async () => {
        mocked.listRooms.mockRejectedValueOnce('boom');
        await loadRooms('s-5');
        expect(getRoomsState().error).toBe('Request failed');
        expect(getRoomsState().loading).toBe(false);
    });

    test('an error is cleared by the next successful load', async () => {
        mocked.listRooms.mockRejectedValueOnce(new Error('down'));
        await loadRooms('s-6');
        expect(getRoomsState().error).toBe('down');
        mocked.listRooms.mockResolvedValueOnce([room('a')]);
        await loadRooms('s-6');
        expect(getRoomsState().error).toBe('');
    });

    test('a new load clears the old error at once, before it resolves', async () => {
        mocked.listRooms.mockRejectedValueOnce(new Error('down'));
        await loadRooms('s-7');
        const d = deferred<Room[]>();
        mocked.listRooms.mockReturnValueOnce(d.promise);
        const p = loadRooms('s-7');
        expect(getRoomsState().error).toBe('');
        d.resolve([]);
        await p;
    });
});

describe('mutations', () => {
    test('create uses the current team id and reloads it', async () => {
        await seed('m-1', []);
        mocked.createRoom.mockResolvedValue(room('a'));
        mocked.listRooms.mockResolvedValue([room('a')]);
        const input = {name: 'Lounge', x: 2, y: 3, w: 2, h: 2};
        await createRoomAt(input);
        expect(mocked.createRoom).toHaveBeenCalledWith('m-1', input);
        expect(mocked.listRooms).toHaveBeenCalledWith('m-1');
        expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['a']);
    });

    test('an error is cleared when a later mutation succeeds', async () => {
        await seed('m-2', [room('a')]);
        mocked.moveRoom.mockRejectedValueOnce(new Error('room overlaps'));
        await expect(moveRoomTo('a', {x: 1, y: 0, w: 1, h: 1})).rejects.toThrow('room overlaps');
        expect(getRoomsState().error).toBe('room overlaps');
        mocked.moveRoom.mockResolvedValueOnce(room('a'));
        mocked.listRooms.mockResolvedValue([room('a', 2)]);
        await moveRoomTo('a', {x: 2, y: 0, w: 1, h: 1});
        expect(getRoomsState().error).toBe('');
        expect(getRoomsState().rooms[0].x).toBe(2);
    });

    test.each([
        ['createRoomAt', () => createRoomAt({name: 'n', x: 0, y: 0, w: 1, h: 1}), 'createRoom'],
        ['moveRoomTo', () => moveRoomTo('a', {x: 0, y: 0, w: 1, h: 1}), 'moveRoom'],
        ['removeRoom', () => removeRoom('a'), 'deleteRoom'],
    ] as Array<[string, () => Promise<void>, 'createRoom' | 'moveRoom' | 'deleteRoom']>)('%s: failure rethrows the same error, sets it, keeps rooms, does not reload', async (_n, call, apiName) => {
        await seed('m-3', [room('a')]);
        const err = new Error('409 nope');
        mocked[apiName].mockRejectedValueOnce(err as never);
        await expect(call()).rejects.toBe(err);
        expect(getRoomsState().error).toBe('409 nope');
        expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['a']);
        expect(mocked.listRooms).not.toHaveBeenCalled();
    });

    test('a failed reload after a successful mutation sets the error but resolves', async () => {
        await seed('m-4', [room('a')]);
        mocked.deleteRoom.mockResolvedValueOnce(undefined);
        mocked.listRooms.mockRejectedValueOnce(new Error('list down'));
        await expect(removeRoom('a')).resolves.toBeUndefined();
        expect(getRoomsState().error).toBe('list down');
    });

    test('a mutation reload that lands after a team switch is dropped', async () => {
        await seed('m-5', [room('a')]);
        const reload = deferred<Room[]>();
        mocked.deleteRoom.mockResolvedValueOnce(undefined);
        mocked.listRooms.mockReturnValueOnce(reload.promise).mockResolvedValueOnce([room('other')]);
        const p = removeRoom('a');
        for (let i = 0; i < 20 && mocked.listRooms.mock.calls.length === 0; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
        expect(mocked.listRooms).toHaveBeenCalledWith('m-5');
        await loadRooms('m-6');
        reload.resolve([room('stale')]);
        await p;
        expect(getRoomsState().teamId).toBe('m-6');
        expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['other']);
    });
});

describe('onRoomsChanged and the ws handler', () => {
    test('reloads only for the current team', async () => {
        await seed('w-1', [room('a')]);
        mocked.listRooms.mockResolvedValue([room('b')]);
        await onRoomsChanged('w-other');
        expect(mocked.listRooms).not.toHaveBeenCalled();
        expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['a']);
        await onRoomsChanged('w-1');
        expect(mocked.listRooms).toHaveBeenCalledWith('w-1');
        expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['b']);
    });

    test('an empty team id does not reload a loaded team', async () => {
        await seed('w-2', [room('a')]);
        await onRoomsChanged('');
        expect(mocked.listRooms).not.toHaveBeenCalled();
    });

    test('a reload clears a previous error', async () => {
        mocked.listRooms.mockRejectedValueOnce(new Error('down'));
        await loadRooms('w-3');
        mocked.listRooms.mockResolvedValueOnce([]);
        await onRoomsChanged('w-3');
        expect(getRoomsState().error).toBe('');
    });

    test('a newer rooms_changed wins over an older in-flight one', async () => {
        await seed('w-4', []);
        const older = deferred<Room[]>();
        mocked.listRooms.mockReturnValueOnce(older.promise).mockResolvedValueOnce([room('new')]);
        const p1 = onRoomsChanged('w-4');
        await onRoomsChanged('w-4');
        older.resolve([room('old')]);
        await p1;
        expect(getRoomsState().rooms.map((r) => r.id)).toEqual(['new']);
    });

    test('the ws handler reloads the current team and ignores bad payloads', async () => {
        await seed('w-5', []);
        const handler = roomsWsHandlers[WS];
        expect(typeof handler).toBe('function');
        mocked.listRooms.mockResolvedValue([]);
        handler({});
        handler({data: undefined});
        handler({data: {team_id: 7}});
        handler({data: {team_id: null}});
        handler({data: {team_id: 'w-other'}});
        expect(mocked.listRooms).not.toHaveBeenCalled();
        handler({data: {team_id: 'w-5'}});
        expect(mocked.listRooms).toHaveBeenCalledWith('w-5');
    });

    test('only the rooms_changed event is registered', () => {
        expect(Object.keys(roomsWsHandlers)).toEqual([WS]);
    });
});

describe('freeCell', () => {
    test('grid is 12 x 24', () => {
        expect(GRID_COLS).toBe(12);
        expect(GRID_ROWS).toBe(24);
    });

    test('exact fit at the right edge, one more column does not fit', () => {
        const left = room('l', 0, 0, 10, GRID_ROWS);
        expect(freeCell([left], 2, 1)).toEqual({x: 10, y: 0});
        expect(freeCell([left], 3, 1)).toBeNull();
    });

    test('exact fit at the bottom edge, one more row does not fit', () => {
        const top = room('t', 0, 0, GRID_COLS, 22);
        expect(freeCell([top], 1, 2)).toEqual({x: 0, y: 22});
        expect(freeCell([top], 1, 3)).toBeNull();
    });

    test('bottom-right 1x1 is the last free cell found', () => {
        const rooms = [room('a', 0, 0, GRID_COLS, GRID_ROWS - 1), room('b', 0, GRID_ROWS - 1, GRID_COLS - 1, 1)];
        expect(freeCell(rooms, 1, 1)).toEqual({x: GRID_COLS - 1, y: GRID_ROWS - 1});
    });

    test('w or h larger than the grid gives null; exactly the grid size fits an empty grid', () => {
        expect(freeCell([], GRID_COLS + 1, 1)).toBeNull();
        expect(freeCell([], 1, GRID_ROWS + 1)).toBeNull();
        expect(freeCell([], GRID_COLS + 1, GRID_ROWS + 1)).toBeNull();
        expect(freeCell([], GRID_COLS, GRID_ROWS)).toEqual({x: 0, y: 0});
        expect(freeCell([], GRID_COLS, 1)).toEqual({x: 0, y: 0});
    });

    test('row-major: an earlier row wins over a smaller x on a later row', () => {
        // Row 0: free only at x=11. Row 1: free from x=0.
        const rooms = [room('a', 0, 0, 11, 1)];
        expect(freeCell(rooms, 1, 1)).toEqual({x: 11, y: 0});
    });

    test('a gap between rooms that is big enough is used; a too-small gap is skipped', () => {
        const rooms = [room('a', 0, 0, 2, 2), room('b', 4, 0, 2, 2), room('c', 7, 0, 5, 2)];
        expect(freeCell(rooms, 2, 2)).toEqual({x: 2, y: 0});
        expect(freeCell(rooms, 1, 2)).toEqual({x: 2, y: 0});
        expect(freeCell([room('a', 0, 0, 2, 2), room('b', 3, 0, 9, 2)], 2, 2)).toEqual({x: 0, y: 2});
        expect(freeCell([room('a', 0, 0, 2, 2), room('b', 3, 0, 9, 2)], 1, 2)).toEqual({x: 2, y: 0});
    });

    test('a box that would straddle a room below is pushed past it', () => {
        // Row 0 is free, but a 2-tall box at x=0 would hit room b on row 1.
        const rooms = [room('b', 0, 1, 12, 1)];
        expect(freeCell(rooms, 1, 2)).toEqual({x: 0, y: 2});
        expect(freeCell(rooms, 1, 1)).toEqual({x: 0, y: 0});
    });

    test('touching edges are not overlap', () => {
        const rooms = [room('a', 0, 0, 3, 3)];
        expect(freeCell(rooms, 3, 3)).toEqual({x: 3, y: 0});
    });

    test('a full grid of 1x1 rooms gives null; removing one gives that cell', () => {
        const rooms: Room[] = [];
        for (let y = 0; y < GRID_ROWS; y++) {
            for (let x = 0; x < GRID_COLS; x++) {
                rooms.push(room(`${x}-${y}`, x, y));
            }
        }
        expect(freeCell(rooms, 1, 1)).toBeNull();
        const holed = rooms.filter((r) => r.id !== '5-17');
        expect(freeCell(holed, 1, 1)).toEqual({x: 5, y: 17});
        expect(freeCell(holed, 2, 1)).toBeNull();
    });

    test('does not mutate its input', () => {
        const rooms = [room('a', 0, 0, 2, 2)];
        const copy = JSON.parse(JSON.stringify(rooms));
        freeCell(rooms, 2, 2);
        expect(rooms).toEqual(copy);
    });

    test('property: on random layouts the result is placeable and no earlier cell is', () => {
        // mulberry32 with a fixed seed: deterministic.
        let s = 0x12345678;
        const rand = () => {
            s = (s + 0x6D2B79F5) | 0;
            let t = s;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const int = (n: number) => Math.floor(rand() * n);
        let found = 0;
        for (let iter = 0; iter < 300; iter++) {
            const rooms: Room[] = [];
            const count = int(40);
            for (let i = 0; i < count; i++) {
                const w = 1 + int(6);
                const h = 1 + int(6);
                const x = int((GRID_COLS - w) + 1);
                const y = int((GRID_ROWS - h) + 1);
                if (canPlace(rooms, '', x, y, w, h)) {
                    rooms.push(room(`r${i}`, x, y, w, h));
                }
            }
            const w = 1 + int(7);
            const h = 1 + int(7);
            const got = freeCell(rooms, w, h);
            if (got) {
                found++;
                expect(canPlace(rooms, '', got.x, got.y, w, h)).toBe(true);
            }

            // Reference: the first placeable cell in row-major order.
            let want: {x: number; y: number} | null = null;
            for (let y = 0; y < GRID_ROWS && !want; y++) {
                for (let x = 0; x < GRID_COLS && !want; x++) {
                    if (canPlace(rooms, '', x, y, w, h)) {
                        want = {x, y};
                    }
                }
            }
            expect(got).toEqual(want);
        }
        expect(found).toBeGreaterThan(0);
    });
});
