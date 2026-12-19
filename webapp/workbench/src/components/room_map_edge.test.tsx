// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import RoomMap, {canPlace} from './room_map';

import {GRID_COLS, GRID_ROWS} from '../rooms_store';
import type {Room} from '../types';

const room = (id: string, x: number, y: number, w: number, h: number, name = id.toUpperCase()): Room => ({id, team_id: 't', channel_id: `c-${id}`, name, channel_name: `ch-${id}`, x, y, w, h, create_at: 1, update_at: 1});

const A = room('a', 0, 0, 2, 2);
const B = room('b', 4, 0, 2, 2);

type Props = React.ComponentProps<typeof RoomMap>;

function setup(over: Partial<Props> = {}) {
    const props = {
        rooms: [A, B],
        occupants: {},
        editing: true,
        onJoin: jest.fn(),
        onOpenChannel: jest.fn(),
        onMove: jest.fn().mockResolvedValue(undefined),
        onDelete: jest.fn().mockResolvedValue(undefined),
        ...over,
    };
    const utils = render(<RoomMap {...props}/>);
    return {props, ...utils};
}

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

const dropOn = (testId: string, id: string) => fireEvent.drop(screen.getByTestId(testId), {dataTransfer: {getData: () => id}});
const tile = (id: string) => screen.getByTestId(`room-${id}`);
const sizeBtn = (id: string, label: 'w-' | 'w+' | 'h-' | 'h+') => within(tile(id)).getByRole('button', {name: label}) as HTMLButtonElement;
const btn = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;

describe('canPlace', () => {
    const rooms = [A, B];

    test('touching on every side is allowed', () => {
        const mid = [room('m', 4, 4, 2, 2)];
        expect(canPlace(mid, 'x', 2, 4, 2, 2)).toBe(true); // left
        expect(canPlace(mid, 'x', 6, 4, 2, 2)).toBe(true); // right
        expect(canPlace(mid, 'x', 4, 2, 2, 2)).toBe(true); // above
        expect(canPlace(mid, 'x', 4, 6, 2, 2)).toBe(true); // below
        expect(canPlace(mid, 'x', 6, 6, 1, 1)).toBe(true); // corner
    });

    test('a one-cell overlap on any side is rejected', () => {
        const mid = [room('m', 4, 4, 2, 2)];
        expect(canPlace(mid, 'x', 3, 4, 2, 2)).toBe(false);
        expect(canPlace(mid, 'x', 5, 4, 2, 2)).toBe(false);
        expect(canPlace(mid, 'x', 4, 3, 2, 2)).toBe(false);
        expect(canPlace(mid, 'x', 4, 5, 2, 2)).toBe(false);
        expect(canPlace(mid, 'x', 5, 5, 1, 1)).toBe(false); // inside
        expect(canPlace(mid, 'x', 0, 0, 12, 24)).toBe(false); // contains it
    });

    test('bounds: both sides of each edge', () => {
        expect(canPlace([], 'x', 0, 0, 1, 1)).toBe(true);
        expect(canPlace([], 'x', -1, 0, 1, 1)).toBe(false);
        expect(canPlace([], 'x', 0, -1, 1, 1)).toBe(false);
        expect(canPlace([], 'x', GRID_COLS - 1, 0, 1, 1)).toBe(true);
        expect(canPlace([], 'x', GRID_COLS, 0, 1, 1)).toBe(false);
        expect(canPlace([], 'x', 0, GRID_ROWS - 1, 1, 1)).toBe(true);
        expect(canPlace([], 'x', 0, GRID_ROWS, 1, 1)).toBe(false);
        expect(canPlace([], 'x', 0, 0, GRID_COLS, GRID_ROWS)).toBe(true);
        expect(canPlace([], 'x', 0, 0, GRID_COLS + 1, 1)).toBe(false);
        expect(canPlace([], 'x', 0, 0, 1, GRID_ROWS + 1)).toBe(false);
    });

    test('zero or negative sizes are rejected', () => {
        expect(canPlace([], 'x', 0, 0, 0, 1)).toBe(false);
        expect(canPlace([], 'x', 0, 0, 1, 0)).toBe(false);
        expect(canPlace([], 'x', 0, 0, -1, 1)).toBe(false);
    });

    test('ignores only the moving room, not others', () => {
        expect(canPlace(rooms, 'a', 1, 1, 2, 2)).toBe(true); // overlaps only old a
        expect(canPlace(rooms, 'b', 1, 1, 2, 2)).toBe(false); // b moving onto a
        expect(canPlace(rooms, '', 1, 1, 2, 2)).toBe(false); // new room
    });
});

describe('tiles', () => {
    test('each tile is placed by its x, y, w, h (1-based grid lines)', () => {
        setup({editing: false, rooms: [room('o', 0, 0, 1, 1), room('e', GRID_COLS - 6, GRID_ROWS - 6, 6, 6)]});
        expect(tile('o').style.gridColumn).toBe('1 / span 1');
        expect(tile('o').style.gridRow).toBe('1 / span 1');
        expect(tile('e').style.gridColumn).toBe(`${GRID_COLS - 5} / span 6`);
        expect(tile('e').style.gridRow).toBe(`${GRID_ROWS - 5} / span 6`);
    });

    test('edit cells cover the whole grid, each at its own grid line', () => {
        setup();
        const cells = screen.getAllByTestId(/^cell-/);
        expect(cells).toHaveLength(GRID_COLS * GRID_ROWS);
        const last = screen.getByTestId(`cell-${GRID_COLS - 1}-${GRID_ROWS - 1}`);
        expect(last.style.gridColumn).toBe(`${GRID_COLS} / span 1`);
        expect(last.style.gridRow).toBe(`${GRID_ROWS} / span 1`);
        expect(screen.queryByTestId(`cell-${GRID_COLS}-0`)).toBeNull();
    });

    test('the server name is shown; an empty name falls back to "Room" in text and labels', () => {
        const p = setup({editing: true, rooms: [room('n', 0, 0, 1, 1, 'Lounge'), room('e', 2, 0, 1, 1, '')]});
        expect(within(tile('n')).getByText('Lounge')).toBeTruthy();
        expect(within(tile('e')).getByText('Room')).toBeTruthy();
        fireEvent.click(btn('Join Room'));
        fireEvent.click(btn('Open channel Room'));
        expect(p.props.onJoin).toHaveBeenCalledWith(expect.objectContaining({id: 'e'}));
        expect(p.props.onOpenChannel).toHaveBeenCalledWith(expect.objectContaining({id: 'e'}));
        expect(btn('Delete Room')).toBeTruthy();
    });

    test('the name shown is the room name, not the channel name', () => {
        setup({editing: false, rooms: [room('n', 0, 0, 1, 1, 'Pretty')]});
        expect(screen.queryByText('ch-n')).toBeNull();
        expect(screen.getByText('Pretty')).toBeTruthy();
    });

    test('empty state shows with no rooms and hides with one', () => {
        const {rerender, props} = setup({rooms: []});
        expect(screen.getByText('No rooms yet.')).toBeTruthy();
        rerender(
            <RoomMap
                {...props}
                rooms={[A]}
            />,
        );
        expect(screen.queryByText('No rooms yet.')).toBeNull();
    });
});

describe('occupants', () => {
    const people = (n: number) => Array.from({length: n}, (_, i) => ({id: `u${i}`, name: `User${i}`}));

    test('exactly 5 shows 5 avatars and no +N', () => {
        setup({editing: false, occupants: {'c-a': people(5)}});
        expect(within(tile('a')).getAllByTitle(/^User/)).toHaveLength(5);
        expect(within(tile('a')).queryByText(/^\+\d/)).toBeNull();
    });

    test('6 shows 5 avatars and "+1"', () => {
        setup({editing: false, occupants: {'c-a': people(6)}});
        expect(within(tile('a')).getAllByTitle(/^User/)).toHaveLength(5);
        expect(within(tile('a')).getByText('+1')).toBeTruthy();
    });

    test('the first five are shown, in order', () => {
        setup({editing: false, occupants: {'c-a': people(7)}});
        expect(within(tile('a')).getAllByTitle(/^User/).map((e) => e.getAttribute('title'))).toEqual(['User0', 'User1', 'User2', 'User3', 'User4']);
        expect(within(tile('a')).getByText('+2')).toBeTruthy();
    });

    test('occupants are keyed by channel_id and stay on their own tile', () => {
        setup({editing: false, occupants: {'c-b': people(2)}});
        expect(within(tile('a')).queryAllByTitle(/^User/)).toHaveLength(0);
        expect(within(tile('b')).getAllByTitle(/^User/)).toHaveLength(2);
    });

    test('initials: two letters upper-cased, trimmed; blank name gives "?"', () => {
        setup({editing: false, occupants: {'c-a': [{id: '1', name: '  bob '}, {id: '2', name: ''}, {id: '3', name: 'x'}]}});
        expect(within(tile('a')).getByText('BO')).toBeTruthy();
        expect(within(tile('a')).getByText('?')).toBeTruthy();
        expect(within(tile('a')).getByText('X')).toBeTruthy();
    });

    test('an empty occupants list shows no avatars and no +N', () => {
        setup({editing: false, occupants: {'c-a': []}});
        expect(within(tile('a')).queryByText(/^\+/)).toBeNull();
    });
});

describe('edit-only controls', () => {
    test('view mode: Join and Open channel work, no size/delete buttons, no cells, not draggable', () => {
        setup({editing: false});
        expect(btn('Join A')).toBeTruthy();
        expect(btn('Open channel A')).toBeTruthy();
        expect(within(tile('a')).queryByRole('button', {name: 'w+'})).toBeNull();
        expect(screen.queryByRole('button', {name: 'Delete A'})).toBeNull();
        expect(screen.queryAllByTestId(/^cell-/)).toHaveLength(0);
        expect(tile('a').getAttribute('draggable')).toBe('false');
    });

    test('edit mode: all four size buttons and a delete button per tile', () => {
        setup();
        for (const id of ['a', 'b']) {
            const labels = within(tile(id)).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
            expect(labels).toEqual(expect.arrayContaining(['w-', 'w+', 'h-', 'h+', `Delete ${id.toUpperCase()}`]));
        }
        expect(tile('a').getAttribute('draggable')).toBe('true');
    });

    test('drop on a tile in view mode does nothing', () => {
        const {props} = setup({editing: false});
        fireEvent.drop(tile('a'), {dataTransfer: {getData: () => 'a'}});
        expect(props.onMove).not.toHaveBeenCalled();
    });

    test('switching editing off removes the controls and an open confirm', () => {
        const {rerender, props} = setup();
        fireEvent.click(btn('Delete A'));
        expect(btn('Confirm delete A')).toBeTruthy();
        rerender(
            <RoomMap
                {...props}
                editing={false}
            />,
        );
        expect(screen.queryByRole('button', {name: 'Confirm delete A'})).toBeNull();
    });
});

describe('drag and drop', () => {
    test('exact fit at the bottom-right corner is accepted', async () => {
        const {props} = setup();
        dropOn(`cell-${GRID_COLS - 2}-${GRID_ROWS - 2}`, 'a');
        await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(A, {x: GRID_COLS - 2, y: GRID_ROWS - 2, w: 2, h: 2}));
    });

    test('one past the right or bottom edge is rejected', () => {
        const {props} = setup();
        dropOn(`cell-${GRID_COLS - 1}-${GRID_ROWS - 2}`, 'a');
        dropOn(`cell-${GRID_COLS - 2}-${GRID_ROWS - 1}`, 'a');
        expect(props.onMove).not.toHaveBeenCalled();
    });

    test('touching a neighbour is accepted; one cell into it is rejected', async () => {
        const {props} = setup();
        dropOn('cell-3-0', 'a'); // 3..4 overlaps b at 4
        dropOn('cell-3-1', 'a');
        expect(props.onMove).not.toHaveBeenCalled();
        dropOn('cell-2-0', 'a'); // 2..3 touches b
        await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(A, {x: 2, y: 0, w: 2, h: 2}));
        expect(props.onMove).toHaveBeenCalledTimes(1);
    });

    test('a drop that overlaps only the room\'s own old spot is accepted', async () => {
        const {props} = setup();
        dropOn('cell-1-1', 'a');
        await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(A, {x: 1, y: 1, w: 2, h: 2}));
    });

    test('dropping a room onto another tile is rejected', () => {
        const {props} = setup();
        fireEvent.drop(tile('b'), {dataTransfer: {getData: () => 'a'}});
        expect(props.onMove).not.toHaveBeenCalled();
    });

    test('an unknown or empty drag id does nothing', () => {
        const {props} = setup();
        dropOn('cell-8-8', 'nope');
        dropOn('cell-8-8', '');
        fireEvent.drop(screen.getByTestId('cell-8-8'));
        expect(props.onMove).not.toHaveBeenCalled();
    });

    test('dragStart sets the payload; a drop without dataTransfer data still uses the dragged room', async () => {
        const {props} = setup();
        const setData = jest.fn();
        fireEvent.dragStart(tile('b'), {dataTransfer: {setData}});
        expect(setData).toHaveBeenCalledWith('text/plain', 'b');
        dropOn('cell-8-8', '');
        await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(B, {x: 8, y: 8, w: 2, h: 2}));
    });

    test('dragEnd forgets the dragged room', () => {
        const {props} = setup();
        fireEvent.dragStart(tile('b'), {dataTransfer: {setData: jest.fn()}});
        fireEvent.dragEnd(tile('b'));
        dropOn('cell-8-8', '');
        expect(props.onMove).not.toHaveBeenCalled();
    });

    test('a second drop while a move is in flight is ignored', async () => {
        const d = deferred<void>();
        const onMove = jest.fn(() => d.promise);
        setup({onMove});
        dropOn('cell-8-8', 'a');
        dropOn('cell-8-12', 'a');
        expect(onMove).toHaveBeenCalledTimes(1);
        await act(async () => {
            d.resolve();
            await d.promise;
        });
    });

    test('a failed move shows its error once; the next success clears it', async () => {
        const onMove = jest.fn().mockRejectedValueOnce(new Error('room overlaps')).mockResolvedValue(undefined);
        setup({onMove});
        dropOn('cell-8-8', 'a');
        expect(await screen.findByText('room overlaps')).toBeTruthy();
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        dropOn('cell-8-12', 'a');
        await waitFor(() => expect(screen.queryByText('room overlaps')).toBeNull());
    });

    test('a rejection without a message shows "Something went wrong"', async () => {
        setup({onMove: jest.fn().mockRejectedValue(new Error(''))});
        dropOn('cell-8-8', 'a');
        expect(await screen.findByText('Something went wrong')).toBeTruthy();
    });
});

describe('resize', () => {
    test('w- and h- at 1 do nothing; at 2 they shrink', async () => {
        const one = room('o', 0, 0, 1, 1);
        const two = room('t', 4, 4, 2, 2);
        const {props} = setup({rooms: [one, two]});
        fireEvent.click(sizeBtn('o', 'w-'));
        fireEvent.click(sizeBtn('o', 'h-'));
        expect(props.onMove).not.toHaveBeenCalled();
        fireEvent.click(sizeBtn('t', 'w-'));
        await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(two, {x: 4, y: 4, w: 1, h: 2}));
    });

    test('w+ and h+ at 6 do nothing even with space; at 5 they grow to 6', async () => {
        const six = room('s', 0, 0, 6, 6);
        const five = room('f', 0, 10, 5, 5);
        const {props} = setup({rooms: [six, five]});
        fireEvent.click(sizeBtn('s', 'w+'));
        fireEvent.click(sizeBtn('s', 'h+'));
        expect(props.onMove).not.toHaveBeenCalled();
        fireEvent.click(sizeBtn('f', 'h+'));
        await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(five, {x: 0, y: 10, w: 5, h: 6}));
    });

    test('w+ at the right edge and h+ at the bottom edge do nothing', () => {
        const right = room('r', GRID_COLS - 2, 0, 2, 2);
        const bottom = room('d', 0, GRID_ROWS - 2, 2, 2);
        const {props} = setup({rooms: [right, bottom]});
        fireEvent.click(sizeBtn('r', 'w+'));
        fireEvent.click(sizeBtn('d', 'h+'));
        expect(props.onMove).not.toHaveBeenCalled();
    });

    test('h+ at the right edge is fine (only the grown axis meets its edge)', async () => {
        const right = room('r', GRID_COLS - 2, 0, 2, 2);
        const {props} = setup({rooms: [right]});
        fireEvent.click(sizeBtn('r', 'h+'));
        await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(right, {x: GRID_COLS - 2, y: 0, w: 2, h: 3}));
    });

    test('growing up to touch a neighbour is allowed', async () => {
        const left = room('l', 0, 0, 2, 2);
        const near = room('n', 3, 0, 2, 2);
        const {props} = setup({rooms: [left, near]});
        fireEvent.click(sizeBtn('l', 'w+')); // 0..2 touches n at 3
        await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(left, {x: 0, y: 0, w: 3, h: 2}));
    });

    test('growing into a neighbour to the right or below is blocked', () => {
        const top = room('t', 0, 0, 2, 2);
        const under = room('u', 1, 2, 2, 2);
        const side = room('s', 2, 0, 1, 1);
        const {props} = setup({rooms: [top, under, side]});
        fireEvent.click(sizeBtn('t', 'h+'));
        fireEvent.click(sizeBtn('t', 'w+'));
        expect(props.onMove).not.toHaveBeenCalled();
    });

    test('size buttons are disabled while a move is in flight and re-enabled after', async () => {
        const d = deferred<void>();
        const onMove = jest.fn(() => d.promise);
        setup({onMove});
        fireEvent.click(sizeBtn('a', 'h+'));
        await waitFor(() => expect(sizeBtn('b', 'w+').disabled).toBe(true));
        fireEvent.click(sizeBtn('b', 'w+'));
        expect(onMove).toHaveBeenCalledTimes(1);
        await act(async () => {
            d.resolve();
            await d.promise;
        });
        await waitFor(() => expect(sizeBtn('b', 'w+').disabled).toBe(false));
    });
});

describe('delete', () => {
    test('opening confirm on another room moves the confirm there', () => {
        setup();
        fireEvent.click(btn('Delete A'));
        fireEvent.click(btn('Delete B'));
        expect(screen.queryByRole('button', {name: 'Confirm delete A'})).toBeNull();
        expect(btn('Confirm delete B')).toBeTruthy();
        expect(screen.getByText('Delete "B"?')).toBeTruthy();
    });

    test('confirm text uses the "Room" fallback for an empty name', () => {
        setup({rooms: [room('e', 0, 0, 1, 1, '')]});
        fireEvent.click(btn('Delete Room'));
        expect(screen.getByText('Delete "Room"?')).toBeTruthy();
        expect(btn('Confirm delete Room')).toBeTruthy();
    });

    test('rapid clicks on confirm delete once, with the right room', async () => {
        const d = deferred<void>();
        const onDelete = jest.fn(() => d.promise);
        setup({onDelete});
        fireEvent.click(btn('Delete B'));
        const confirm = btn('Confirm delete B');
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        expect(onDelete).toHaveBeenCalledTimes(1);
        expect(onDelete).toHaveBeenCalledWith(B);
        await act(async () => {
            d.resolve();
            await d.promise;
        });
        await waitFor(() => expect(screen.queryByRole('button', {name: 'Confirm delete B'})).toBeNull());
    });

    test('a delete is ignored while a move is in flight (one shared guard)', async () => {
        const d = deferred<void>();
        const onMove = jest.fn(() => d.promise);
        const onDelete = jest.fn().mockResolvedValue(undefined);
        setup({onMove, onDelete});
        dropOn('cell-8-8', 'a');
        fireEvent.click(btn('Delete B'));
        fireEvent.click(btn('Confirm delete B'));
        expect(onDelete).not.toHaveBeenCalled();
        await act(async () => {
            d.resolve();
            await d.promise;
        });
    });

    test('cancel closes confirm without deleting; delete can be reopened', () => {
        const {props} = setup();
        fireEvent.click(btn('Delete A'));
        fireEvent.click(within(tile('a')).getByRole('button', {name: 'Cancel'}));
        expect(props.onDelete).not.toHaveBeenCalled();
        expect(screen.queryByText('Delete "A"?')).toBeNull();
        fireEvent.click(btn('Delete A'));
        expect(btn('Confirm delete A')).toBeTruthy();
    });

    test('a failed delete shows the error and closes the confirm', async () => {
        setup({onDelete: jest.fn().mockRejectedValue(new Error('cannot delete'))});
        fireEvent.click(btn('Delete A'));
        fireEvent.click(btn('Confirm delete A'));
        expect(await screen.findByText('cannot delete')).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Confirm delete A'})).toBeNull();
    });
});

describe('source guards', () => {
    const src = fs.readFileSync(path.join(__dirname, 'room_map.tsx'), 'utf8');

    test('uses no sp.errorText and no toLocale*String', () => {
        expect(src.includes('sp.errorText')).toBe(false);
        expect((/toLocale\w*String/).test(src)).toBe(false);
    });
});
