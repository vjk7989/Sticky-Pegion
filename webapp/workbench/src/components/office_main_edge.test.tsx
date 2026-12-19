// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import OfficeMain from './office_main';
import {setHostStore} from './tracker_main';

import * as calls from '../calls_presence';
import * as roomsStore from '../rooms_store';
import type {Room} from '../types';

jest.mock('../rooms_store', () => ({
    ...jest.requireActual('../rooms_store'),
    useRooms: jest.fn(),
    loadRooms: jest.fn(),
    createRoomAt: jest.fn(),
    moveRoomTo: jest.fn(),
    removeRoom: jest.fn(),
    freeCell: jest.fn(),
}));
jest.mock('../calls_presence', () => ({
    ...jest.requireActual('../calls_presence'),
    fetchRoomOccupants: jest.fn(),
    joinRoomCall: jest.fn(),
}));
const store = roomsStore as jest.Mocked<typeof roomsStore>;
const mCalls = calls as jest.Mocked<typeof calls>;
const realFreeCell = jest.requireActual('../rooms_store').freeCell as typeof roomsStore.freeCell;
const {GRID_COLS, GRID_ROWS} = jest.requireActual('../rooms_store') as typeof roomsStore;

const room = (id: string, x = 0, y = 0, w = 2, h = 2, over: Partial<Room> = {}): Room => ({id, team_id: 't', channel_id: `c-${id}`, name: `Room ${id}`, channel_name: `chan-${id}`, x, y, w, h, create_at: 1, update_at: 1, ...over});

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

// A host store whose state can change, notifying subscribers like Redux does.
type HostState = {entities: {teams: {currentTeamId: string; teams: Record<string, {name?: string}>}; users: {currentUserId: string; profiles?: Record<string, {username?: string; nickname?: string}>}}};
let hostState: HostState;
const hostListeners = new Set<() => void>();
function setHost(next: HostState) {
    hostState = next;
    act(() => {
        hostListeners.forEach((l) => l());
    });
}

let roomsNow: Room[] = [];
let errorNow = '';
function useRoomsReturns(rooms: Room[], error = '') {
    roomsNow = rooms;
    errorNow = error;
}

let push: jest.Mock;

beforeEach(() => {
    jest.resetAllMocks();
    hostListeners.clear();
    hostState = {entities: {teams: {currentTeamId: 't', teams: {t: {name: 'tname'}, t2: {name: 'other-team'}}}, users: {currentUserId: 'me', profiles: {}}}};
    setHostStore({
        getState: () => hostState,
        subscribe: (l: () => void) => {
            hostListeners.add(l);
            return () => {
                hostListeners.delete(l);
            };
        },
    });
    roomsNow = [room('a')];
    errorNow = '';
    store.useRooms.mockImplementation(() => ({teamId: 't', rooms: roomsNow, loading: false, error: errorNow}));
    store.loadRooms.mockResolvedValue(undefined as never);
    store.createRoomAt.mockResolvedValue(undefined as never);
    store.moveRoomTo.mockResolvedValue(undefined as never);
    store.removeRoom.mockResolvedValue(undefined as never);
    store.freeCell.mockImplementation(realFreeCell);
    mCalls.fetchRoomOccupants.mockResolvedValue({});
    push = jest.fn();
    (window as unknown as {WebappUtils?: object}).WebappUtils = {browserHistory: {push}};
});

afterEach(() => {
    delete (window as unknown as {WebappUtils?: object}).WebappUtils;
});

async function show(props: React.ComponentProps<typeof OfficeMain> = {}) {
    const utils = render(<OfficeMain {...props}/>);
    await act(async () => {
        await Promise.resolve();
    });
    return utils;
}

const openDialog = (name = 'Standup') => {
    fireEvent.click(screen.getByRole('button', {name: /New room/}));
    fireEvent.change(screen.getByLabelText(/Name/), {target: {value: name}});
    fireEvent.click(screen.getByRole('button', {name: 'Create'}));
};

// Few large rooms so the real RoomMap renders few tiles.
// Full map: eight 6x6 rooms cover the 12x24 grid exactly.
const fullMap = (): Room[] => {
    const out: Room[] = [];
    for (let y = 0; y < GRID_ROWS; y += 6) {
        for (let x = 0; x < GRID_COLS; x += 6) {
            out.push(room(`f${x}-${y}`, x, y, 6, 6));
        }
    }
    return out;
};

// Everything covered except the single cell (7, 13).
const mapWithHoleAt7x13 = (): Room[] => [
    ...fullMap().filter((r) => !(r.x === 6 && r.y === 12)),
    room('h1', 6, 12, 6, 1), // row 12, cols 6-11
    room('h2', 6, 13, 1, 5), // col 6, rows 13-17
    room('h3', 8, 13, 4, 1), // row 13, cols 8-11
    room('h4', 7, 14, 5, 4), // cols 7-11, rows 14-17
];

describe('loading on team change', () => {
    test('loads the current team once on mount', async () => {
        await show();
        expect(store.loadRooms).toHaveBeenCalledTimes(1);
        expect(store.loadRooms).toHaveBeenCalledWith('t');
    });

    test('a team switch loads the new team; an unrelated host change does not reload', async () => {
        await show();
        setHost({...hostState, entities: {...hostState.entities, users: {...hostState.entities.users, currentUserId: 'me2'}}});
        expect(store.loadRooms).toHaveBeenCalledTimes(1);
        setHost({...hostState, entities: {...hostState.entities, teams: {...hostState.entities.teams, currentTeamId: 't2'}}});
        await waitFor(() => expect(store.loadRooms).toHaveBeenLastCalledWith('t2'));
        expect(store.loadRooms).toHaveBeenCalledTimes(2);
    });

    test('no team means no load', async () => {
        hostState.entities.teams.currentTeamId = '';
        await show();
        expect(store.loadRooms).not.toHaveBeenCalled();
    });

    test('a rejected load does not crash the view', async () => {
        store.loadRooms.mockRejectedValue(new Error('down'));
        await show();
        expect(screen.getByRole('heading', {name: 'Office'})).toBeTruthy();
    });
});

describe('create', () => {
    test('places a 2x2 room at the first free 2x2 cell (real freeCell)', async () => {
        useRoomsReturns([room('a', 0, 0, 2, 2), room('b', 2, 0, 1, 1)]);
        await show();
        openDialog('Lounge');
        await waitFor(() => expect(store.createRoomAt).toHaveBeenCalledWith({name: 'Lounge', x: 3, y: 0, w: 2, h: 2}));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    test('falls back to a 1x1 room at the only free cell', async () => {
        useRoomsReturns(mapWithHoleAt7x13());
        await show();
        openDialog();
        await waitFor(() => expect(store.createRoomAt).toHaveBeenCalledWith({name: 'Standup', x: 7, y: 13, w: 1, h: 1}));
    });

    test('a full map shows "The map is full." inside the dialog, keeps it open and creates nothing', async () => {
        useRoomsReturns(fullMap());
        await show();
        openDialog();
        const dialog = await screen.findByRole('dialog');
        expect(await within(dialog).findByText('The map is full.')).toBeTruthy();
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(store.createRoomAt).not.toHaveBeenCalled();
        expect(screen.getAllByText('The map is full.')).toHaveLength(1);
    });

    test('a failed create (409) is shown in the dialog and the dialog stays open', async () => {
        store.createRoomAt.mockRejectedValue(new Error('room overlaps'));
        await show();
        openDialog();
        const dialog = screen.getByRole('dialog');
        expect(await within(dialog).findByText('room overlaps')).toBeTruthy();
        expect(screen.getByRole('dialog')).toBeTruthy();
    });

    test('the name is sent as typed', async () => {
        useRoomsReturns([]);
        await show();
        openDialog('Café / 会议');
        await waitFor(() => expect(store.createRoomAt).toHaveBeenCalledWith({name: 'Café / 会议', x: 0, y: 0, w: 2, h: 2}));
    });
});

describe('open channel and join', () => {
    test('Open channel goes to /<team name>/channels/<channel_name>', async () => {
        useRoomsReturns([room('a', 0, 0, 2, 2, {channel_name: 'lounge-x1'})]);
        await show();
        fireEvent.click(screen.getByRole('button', {name: 'Open channel Room a'}));
        expect(push).toHaveBeenCalledTimes(1);
        expect(push).toHaveBeenCalledWith('/tname/channels/lounge-x1');
    });

    test('the team name follows a team switch', async () => {
        await show();
        setHost({...hostState, entities: {...hostState.entities, teams: {...hostState.entities.teams, currentTeamId: 't2'}}});
        fireEvent.click(screen.getByRole('button', {name: 'Open channel Room a'}));
        expect(push).toHaveBeenCalledWith('/other-team/channels/chan-a');
    });

    test('an empty channel_name does nothing', async () => {
        useRoomsReturns([room('a', 0, 0, 2, 2, {channel_name: ''})]);
        await show();
        fireEvent.click(screen.getByRole('button', {name: 'Open channel Room a'}));
        expect(push).not.toHaveBeenCalled();
    });

    test('an unknown team name or missing browserHistory does nothing and does not throw', async () => {
        hostState.entities.teams.teams = {};
        await show();
        fireEvent.click(screen.getByRole('button', {name: 'Open channel Room a'}));
        expect(push).not.toHaveBeenCalled();
        delete (window as unknown as {WebappUtils?: object}).WebappUtils;
        hostState.entities.teams.teams = {t: {name: 'tname'}};
        expect(() => fireEvent.click(screen.getByRole('button', {name: 'Open channel Room a'}))).not.toThrow();
    });

    test('default Join opens the channel and starts the call in the room channel', async () => {
        await show();
        fireEvent.click(screen.getByRole('button', {name: 'Join Room a'}));
        expect(push).toHaveBeenCalledWith('/tname/channels/chan-a');
        expect(mCalls.joinRoomCall).toHaveBeenCalledTimes(1);
        expect(mCalls.joinRoomCall).toHaveBeenCalledWith('c-a');
    });

    test('an onJoin prop replaces the default join', async () => {
        const onJoin = jest.fn();
        await show({onJoin});
        fireEvent.click(screen.getByRole('button', {name: 'Join Room a'}));
        expect(onJoin).toHaveBeenCalledWith(roomsNow[0]);
        expect(mCalls.joinRoomCall).not.toHaveBeenCalled();
        expect(push).not.toHaveBeenCalled();
    });
});

describe('errors and edit mode', () => {
    test('a failed move shows the store error once (the map swallows it)', async () => {
        store.moveRoomTo.mockImplementation(async () => {
            errorNow = 'room overlaps';
            throw new Error('room overlaps');
        });
        const {rerender} = await show();
        fireEvent.click(screen.getByRole('button', {name: /Edit map/}));
        fireEvent.drop(screen.getByTestId('cell-8-8'), {dataTransfer: {getData: () => 'a'}});
        await waitFor(() => expect(store.moveRoomTo).toHaveBeenCalledWith('a', {x: 8, y: 8, w: 2, h: 2}));
        rerender(<OfficeMain/>);
        await waitFor(() => expect(screen.getAllByText('room overlaps')).toHaveLength(1));
        expect(screen.getAllByRole('alert')).toHaveLength(1);
    });

    test('a failed delete shows the store error once', async () => {
        store.removeRoom.mockImplementation(async () => {
            errorNow = 'cannot delete';
            throw new Error('cannot delete');
        });
        const {rerender} = await show();
        fireEvent.click(screen.getByRole('button', {name: /Edit map/}));
        fireEvent.click(screen.getByRole('button', {name: 'Delete Room a'}));
        fireEvent.click(screen.getByRole('button', {name: 'Confirm delete Room a'}));
        await waitFor(() => expect(store.removeRoom).toHaveBeenCalledWith('a'));
        rerender(<OfficeMain/>);
        await waitFor(() => expect(screen.getAllByText('cannot delete')).toHaveLength(1));
    });

    test('Edit map toggles aria-pressed and the edit controls', async () => {
        await show();
        const toggle = screen.getByRole('button', {name: /Edit map/});
        expect(toggle.getAttribute('aria-pressed')).toBe('false');
        expect(screen.queryByTestId('cell-0-0')).toBeNull();
        fireEvent.click(toggle);
        expect(toggle.getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByTestId('cell-0-0')).toBeTruthy();
        fireEvent.click(toggle);
        expect(toggle.getAttribute('aria-pressed')).toBe('false');
        expect(screen.queryByTestId('cell-0-0')).toBeNull();
    });

    test('no store error means no banner', async () => {
        await show();
        expect(screen.queryAllByRole('alert')).toHaveLength(0);
    });
});

describe('occupants from Calls', () => {
    test('fetches occupants for the room channels and shows names: nickname, then username, then "Someone"', async () => {
        hostState.entities.users.profiles = {u1: {nickname: 'Nick', username: 'nuser'}, u2: {username: 'onlyuser'}, u3: {nickname: '', username: ''}};
        mCalls.fetchRoomOccupants.mockResolvedValue({'c-a': ['u1', 'u2', 'u3', 'u4']});
        await show();
        expect(mCalls.fetchRoomOccupants).toHaveBeenCalledWith(['c-a']);
        const tile = screen.getByTestId('room-a');
        await waitFor(() => expect(within(tile).getAllByTitle(/./).map((e) => e.getAttribute('title'))).toEqual(['Nick', 'onlyuser', 'Someone', 'Someone']));
    });

    test('names update when host profiles arrive later', async () => {
        mCalls.fetchRoomOccupants.mockResolvedValue({'c-a': ['u1']});
        await show();
        await waitFor(() => expect(screen.getByTitle('Someone')).toBeTruthy());
        setHost({...hostState, entities: {...hostState.entities, users: {...hostState.entities.users, profiles: {u1: {username: 'late'}}}}});
        expect(screen.getByTitle('late')).toBeTruthy();
        expect(mCalls.fetchRoomOccupants).toHaveBeenCalledTimes(1);
    });

    test('refetches when the room channel set changes, not on unrelated re-renders', async () => {
        const {rerender} = await show();
        expect(mCalls.fetchRoomOccupants).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', {name: /Edit map/}));
        useRoomsReturns([room('a', 4, 4)]); // moved, same channel
        rerender(<OfficeMain/>);
        await act(async () => {
            await Promise.resolve();
        });
        expect(mCalls.fetchRoomOccupants).toHaveBeenCalledTimes(1);
        useRoomsReturns([room('a', 4, 4), room('b', 0, 0)]);
        rerender(<OfficeMain/>);
        await waitFor(() => expect(mCalls.fetchRoomOccupants).toHaveBeenCalledTimes(2));
        expect(mCalls.fetchRoomOccupants).toHaveBeenLastCalledWith(['c-a', 'c-b']);
    });

    test('a Calls event refetches occupants', async () => {
        await show();
        mCalls.fetchRoomOccupants.mockResolvedValue({'c-a': ['u1']});
        await act(async () => {
            calls.callsWsHandlers[calls.callsEventNames[0]]({data: {}});
            await Promise.resolve();
        });
        expect(mCalls.fetchRoomOccupants).toHaveBeenCalledTimes(2);
        await waitFor(() => expect(screen.getByTitle('Someone')).toBeTruthy());
    });

    test('after unmount a Calls event does not refetch', async () => {
        const {unmount} = await show();
        unmount();
        calls.callsWsHandlers[calls.callsEventNames[1]]({});
        expect(mCalls.fetchRoomOccupants).toHaveBeenCalledTimes(1);
    });

    test('a channel-set change unsubscribes the old listener (one refetch per event)', async () => {
        const {rerender} = await show();
        useRoomsReturns([room('a'), room('b', 4, 0)]);
        rerender(<OfficeMain/>);
        await waitFor(() => expect(mCalls.fetchRoomOccupants).toHaveBeenCalledTimes(2));
        await act(async () => {
            calls.callsWsHandlers[calls.callsEventNames[2]]({});
            await Promise.resolve();
        });
        expect(mCalls.fetchRoomOccupants).toHaveBeenCalledTimes(3);
        expect(mCalls.fetchRoomOccupants).toHaveBeenLastCalledWith(['c-a', 'c-b']);
    });

    test('no rooms asks for no channels', async () => {
        useRoomsReturns([]);
        await show();
        if (mCalls.fetchRoomOccupants.mock.calls.length) {
            expect(mCalls.fetchRoomOccupants).toHaveBeenCalledWith([]);
        }
    });

    test('an older occupants response landing after a newer one does not win', async () => {
        const older = deferred<Record<string, string[]>>();
        mCalls.fetchRoomOccupants.mockReturnValueOnce(older.promise).mockResolvedValueOnce({'c-a': ['u-new']});
        hostState.entities.users.profiles = {'u-new': {username: 'newer'}, 'u-old': {username: 'older'}};
        const {rerender} = render(<OfficeMain/>);
        useRoomsReturns([room('a'), room('b', 4, 0)]);
        rerender(<OfficeMain/>);
        await waitFor(() => expect(screen.getByTitle('newer')).toBeTruthy());
        await act(async () => {
            older.resolve({'c-a': ['u-old']});
            await older.promise;
        });
        expect(screen.queryByTitle('older')).toBeNull();
        expect(screen.getByTitle('newer')).toBeTruthy();
    });
});

describe('source guards', () => {
    const src = fs.readFileSync(path.join(__dirname, 'office_main.tsx'), 'utf8');

    test('uses no sp.errorText and no toLocale*String', () => {
        expect(src.includes('sp.errorText')).toBe(false);
        expect((/toLocale\w*String/).test(src)).toBe(false);
    });
});
