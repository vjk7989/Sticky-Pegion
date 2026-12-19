// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import OfficeMain from './office_main';
import {setHostStore} from './tracker_main';

import * as calls from '../calls_presence';
import * as roomsStore from '../rooms_store';
import type {Room} from '../types';

type MapProps = {
    rooms: Room[];
    editing: boolean;
    occupants: Record<string, Array<{id: string; name: string}>>;
    onOpenChannel: (r: Room) => void;
    onJoin: (r: Room) => void;
    onMove: (r: Room, m: object) => Promise<unknown>;
    onDelete: (r: Room) => Promise<unknown>;
};

let mapProps: MapProps;
jest.mock('./room_map', () => (props: MapProps) => {
    mapProps = props;
    return <div>{`MAP editing=${props.editing} occ=${JSON.stringify(props.occupants)}`}</div>;
});
jest.mock('../calls_presence', () => ({
    fetchRoomOccupants: jest.fn(),
    joinRoomCall: jest.fn(),
    subscribeCallsChanged: jest.fn(),
}));
const presence = calls as jest.Mocked<typeof calls>;
jest.mock('../rooms_store', () => ({
    useRooms: jest.fn(),
    loadRooms: jest.fn(),
    createRoomAt: jest.fn(),
    moveRoomTo: jest.fn(),
    removeRoom: jest.fn(),
    freeCell: jest.fn(),
}));
const store = roomsStore as jest.Mocked<typeof roomsStore>;

const room: Room = {id: 'r1', team_id: 't', channel_id: 'c1', name: 'Chan One', channel_name: 'chan-one', x: 0, y: 0, w: 2, h: 2, create_at: 1, update_at: 1};

const show = (error = '', rooms: Room[] = [room], props: {onJoin?: (r: Room) => void} = {}) => {
    store.useRooms.mockReturnValue({rooms, error} as never);
    render(<OfficeMain {...props}/>);
};

const createRoom = (name = 'Standup') => {
    fireEvent.click(screen.getByRole('button', {name: /New room/}));
    fireEvent.change(screen.getByLabelText(/Name/), {target: {value: name}});
    fireEvent.click(screen.getByRole('button', {name: 'Create'}));
};

const hostState = {
    entities: {
        teams: {currentTeamId: 't', teams: {t: {name: 'tname'}}},
        users: {currentUserId: 'me', profiles: {u1: {username: 'ann'}, u2: {username: 'bob', nickname: 'Bobby'}}},
    },
};

let push: jest.Mock;

beforeEach(() => {
    jest.resetAllMocks();
    presence.fetchRoomOccupants.mockResolvedValue({});
    presence.subscribeCallsChanged.mockReturnValue(() => {});
    store.loadRooms.mockResolvedValue(undefined as never);
    store.createRoomAt.mockResolvedValue(undefined as never);
    store.moveRoomTo.mockResolvedValue(undefined as never);
    store.removeRoom.mockResolvedValue(undefined as never);
    push = jest.fn();
    (window as unknown as {WebappUtils: object}).WebappUtils = {browserHistory: {push}};
    setHostStore({getState: () => hostState, subscribe: () => () => {}});
});

test('loads rooms for the team and shows the heading', () => {
    show();
    expect(store.loadRooms).toHaveBeenCalledWith('t');
    expect(screen.getByRole('heading', {name: 'Office'})).toBeTruthy();
});

test('new room is placed at the first free 2x2 cell', async () => {
    store.freeCell.mockReturnValue({x: 4, y: 6});
    show();
    createRoom();
    await waitFor(() => expect(store.createRoomAt).toHaveBeenCalledWith({name: 'Standup', x: 4, y: 6, w: 2, h: 2}));
    expect(store.freeCell).toHaveBeenCalledWith([room], 2, 2);
});

test('falls back to a 1x1 room when no 2x2 cell is free', async () => {
    store.freeCell.mockReturnValueOnce(null).mockReturnValueOnce({x: 1, y: 1});
    show();
    createRoom();
    await waitFor(() => expect(store.createRoomAt).toHaveBeenCalledWith({name: 'Standup', x: 1, y: 1, w: 1, h: 1}));
});

test('shows "The map is full." and creates nothing when no cell is free', async () => {
    store.freeCell.mockReturnValue(null);
    show();
    createRoom();
    expect((await screen.findByText('The map is full.'))).toBeTruthy();
    expect(store.createRoomAt).not.toHaveBeenCalled();
});

test('Edit map toggles editing on the map', () => {
    show();
    expect(screen.getByText(/MAP editing=false/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: /Edit map/}));
    expect(screen.getByText(/MAP editing=true/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: /Edit map/}));
    expect(screen.getByText(/MAP editing=false/)).toBeTruthy();
});

test('shows the store error in one banner', () => {
    show('rooms down');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe('rooms down');
});

test('move and delete go to the store', async () => {
    show();
    await act(async () => {
        await mapProps.onMove(room, {x: 1, y: 1, w: 2, h: 2});
        await mapProps.onDelete(room);
    });
    expect(store.moveRoomTo).toHaveBeenCalledWith('r1', {x: 1, y: 1, w: 2, h: 2});
    expect(store.removeRoom).toHaveBeenCalledWith('r1');
});

test('open channel navigates; join opens the channel and posts connectCall', () => {
    show();
    mapProps.onOpenChannel(room);
    mapProps.onJoin(room);
    expect(push).toHaveBeenCalledTimes(2);
    expect(presence.joinRoomCall).toHaveBeenCalledTimes(1);
    expect(presence.joinRoomCall).toHaveBeenCalledWith('c1');
    expect(push).toHaveBeenCalledWith('/tname/channels/chan-one');
});

test('an onJoin prop replaces the default', () => {
    const onJoin = jest.fn();
    show('', [room], {onJoin});
    mapProps.onJoin(room);
    expect(onJoin).toHaveBeenCalledWith(room);
    expect(push).not.toHaveBeenCalled();
});

test('open channel does nothing when the room has no channel_name', () => {
    show('', [{...room, channel_name: ''}]);
    mapProps.onOpenChannel({...room, channel_name: ''});
    expect(push).not.toHaveBeenCalled();
});

test('a failed move or delete is swallowed so the store banner is the only message', async () => {
    store.moveRoomTo.mockRejectedValue(new Error('move failed'));
    store.removeRoom.mockRejectedValue(new Error('delete failed'));
    show('move failed');
    await act(async () => {
        await expect(mapProps.onMove(room, {x: 1, y: 1, w: 2, h: 2})).resolves.toBeUndefined();
        await expect(mapProps.onDelete(room)).resolves.toBeUndefined();
    });
    expect(screen.getAllByText('move failed')).toHaveLength(1);
});

test('the full-map message is shown in the dialog and gone once it closes', async () => {
    store.freeCell.mockReturnValue(null);
    show();
    createRoom();
    await screen.findByText('The map is full.');
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    await waitFor(() => expect(screen.queryByText('The map is full.')).toBeNull());
});

test('occupants are fetched for the room channels and shown with display names', async () => {
    presence.fetchRoomOccupants.mockResolvedValue({c1: ['u1', 'u2', 'u9']});
    show();
    await waitFor(() => expect(screen.getByText(/occ=/).textContent).toContain('"c1":[{"id":"u1","name":"ann"},{"id":"u2","name":"Bobby"},{"id":"u9","name":"Someone"}]'));
    expect(presence.fetchRoomOccupants).toHaveBeenCalledWith(['c1']);
});

test('a Calls event refreshes occupants and the subscription is dropped on unmount', async () => {
    const unsubscribe = jest.fn();
    let cb: () => void = () => {};
    presence.subscribeCallsChanged.mockImplementation((l) => {
        cb = l;
        return unsubscribe;
    });
    store.useRooms.mockReturnValue({rooms: [room], error: ''} as never);
    const {unmount} = render(<OfficeMain/>);
    await waitFor(() => expect(presence.fetchRoomOccupants).toHaveBeenCalledTimes(1));
    presence.fetchRoomOccupants.mockResolvedValue({c1: ['u1']});
    await act(async () => {
        cb();
    });
    expect(screen.getByText(/occ=/).textContent).toContain('"u1"');
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
});
