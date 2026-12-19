// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import RoomMap, {canPlace} from './room_map';

import {GRID_COLS, GRID_ROWS} from '../rooms_store';
import type {Room} from '../types';

const room = (id: string, x: number, y: number, w: number, h: number): Room => ({id, team_id: 't', channel_id: `c-${id}`, name: ({a: 'Alpha', b: 'Beta'} as Record<string, string>)[id] ?? '', channel_name: `ch-${id}`, x, y, w, h, create_at: 1, update_at: 1});

const a = room('a', 0, 0, 2, 2);
const b = room('b', 4, 0, 2, 2);

function setup(over: Partial<React.ComponentProps<typeof RoomMap>> = {}) {
    const props = {
        rooms: [a, b],
        occupants: {},
        editing: false,
        onJoin: jest.fn(),
        onOpenChannel: jest.fn(),
        onMove: jest.fn().mockResolvedValue(undefined),
        onDelete: jest.fn().mockResolvedValue(undefined),
        ...over,
    };
    render(<RoomMap {...props}/>);
    return props;
}

const dropOn = (cell: string, id: string) => fireEvent.drop(screen.getByTestId(cell), {dataTransfer: {getData: () => id}});

describe('canPlace', () => {
    const rooms = [a, b];
    it('accepts a free spot and touching edges', () => {
        expect(canPlace(rooms, 'a', 2, 0, 2, 2)).toBe(true); // touches a's old right edge and b's left edge
        expect(canPlace(rooms, 'a', 0, 2, 2, 2)).toBe(true);
    });
    it('ignores the moving room itself', () => {
        expect(canPlace(rooms, 'a', 0, 0, 3, 3)).toBe(true);
    });
    it('rejects overlap', () => {
        expect(canPlace(rooms, 'a', 3, 0, 2, 2)).toBe(false);
        expect(canPlace(rooms, 'a', 5, 1, 1, 1)).toBe(false);
    });
    it('rejects out of bounds and bad sizes', () => {
        expect(canPlace(rooms, 'a', -1, 0, 1, 1)).toBe(false);
        expect(canPlace(rooms, 'a', GRID_COLS - 1, 5, 2, 1)).toBe(false);
        expect(canPlace(rooms, 'a', 0, GRID_ROWS - 1, 1, 2)).toBe(false);
        expect(canPlace(rooms, 'a', GRID_COLS - 2, GRID_ROWS - 2, 2, 2)).toBe(true);
        expect(canPlace(rooms, 'a', 0, 0, 0, 1)).toBe(false);
    });
});

describe('RoomMap', () => {
    it('places tiles on the grid', () => {
        setup({rooms: [room('a', 2, 3, 4, 5)]});
        const tile = screen.getByTestId('room-a');
        expect(tile.style.gridColumn).toBe('3 / span 4');
        expect(tile.style.gridRow).toBe('4 / span 5');
        expect(screen.getByText('Alpha')).not.toBeNull();
    });

    it('falls back to "Room" when the channel name is unknown', () => {
        setup({rooms: [room('x', 0, 0, 1, 1)]});
        expect(screen.getAllByText('Room')).toHaveLength(1);
    });

    it('shows empty state', () => {
        setup({rooms: []});
        expect(screen.getByText('No rooms yet.')).not.toBeNull();
    });

    it('shows up to 5 occupants and +N', () => {
        const people = Array.from({length: 8}, (_, i) => ({id: `u${i}`, name: `User${i}`}));
        setup({occupants: {'c-a': people}});
        expect(screen.getAllByTitle(/^User/)).toHaveLength(5);
        expect(screen.getByText('+3')).not.toBeNull();
    });

    it('shows no +N for five or fewer', () => {
        setup({occupants: {'c-a': [{id: 'u', name: 'Zed'}]}});
        expect(screen.getByText('ZE')).not.toBeNull();
        expect(screen.queryByText(/^\+/)).toBeNull();
    });

    it('calls onJoin and onOpenChannel', () => {
        const p = setup();
        fireEvent.click(screen.getByRole('button', {name: 'Join Alpha'}));
        fireEvent.click(screen.getByRole('button', {name: 'Open channel Beta'}));
        expect(p.onJoin).toHaveBeenCalledWith(a);
        expect(p.onOpenChannel).toHaveBeenCalledWith(b);
    });

    it('is not draggable and has no edit controls when not editing', () => {
        setup();
        expect(screen.getByTestId('room-a').getAttribute('draggable')).toBe('false');
        expect(screen.queryByTestId('cell-0-0')).toBeNull();
        expect(screen.queryByRole('button', {name: 'w+'})).toBeNull();
        expect(screen.queryByRole('button', {name: 'Delete Alpha'})).toBeNull();
    });

    it('drop on a free cell calls onMove with the target', async () => {
        const p = setup({editing: true});
        expect(screen.getByTestId('room-a').getAttribute('draggable')).toBe('true');
        dropOn('cell-8-4', 'a');
        await waitFor(() => expect(p.onMove).toHaveBeenCalledWith(a, {x: 8, y: 4, w: 2, h: 2}));
    });

    it('rejects drop on overlap and out of bounds', () => {
        const p = setup({editing: true});
        dropOn('cell-3-0', 'a'); // 3..5 overlaps b at 4
        dropOn(`cell-${GRID_COLS - 1}-0`, 'a'); // w=2 runs off the right edge
        dropOn(`cell-0-${GRID_ROWS - 1}`, 'a'); // h=2 runs off the bottom
        dropOn('cell-8-4', 'missing');
        expect(p.onMove).not.toHaveBeenCalled();
    });

    it('size buttons call onMove and clamp', async () => {
        const p = setup({editing: true});
        fireEvent.click(screen.getAllByRole('button', {name: 'h+'})[0]);
        await waitFor(() => expect(p.onMove).toHaveBeenCalledWith(a, {x: 0, y: 0, w: 2, h: 3}));
    });

    it('does not shrink below 1 or grow past 6 or into a neighbour', () => {
        const small = room('s', 0, 0, 1, 1);
        const big = room('g', 0, 2, 6, 6);
        const wall = room('n', 1, 0, 1, 1);
        const p = setup({editing: true, rooms: [small, big, wall]});
        const btns = (id: string) => Array.from(screen.getByTestId(`room-${id}`).querySelectorAll('button')).filter((x) => (/^[wh][+-]$/).test(x.getAttribute('aria-label') ?? ''));
        const [wMinus, wPlus, hMinus] = btns('s');
        fireEvent.click(wMinus);
        fireEvent.click(hMinus);
        fireEvent.click(wPlus); // blocked by wall at x=1
        const [, gwPlus, , ghPlus] = btns('g');
        fireEvent.click(gwPlus);
        fireEvent.click(ghPlus);
        expect(p.onMove).not.toHaveBeenCalled();
    });

    it('delete needs confirm and calls onDelete once', async () => {
        let release: () => void = () => {};
        const onDelete = jest.fn(() => new Promise<void>((res) => {
            release = res;
        }));
        setup({editing: true, onDelete});
        fireEvent.click(screen.getByRole('button', {name: 'Delete Alpha'}));
        expect(onDelete).not.toHaveBeenCalled();
        const confirm = screen.getByRole('button', {name: 'Confirm delete Alpha'});
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        expect(onDelete).toHaveBeenCalledTimes(1);
        expect((confirm as HTMLButtonElement).disabled).toBe(true);
        release();
        await waitFor(() => expect(screen.queryByRole('button', {name: 'Confirm delete Alpha'})).toBeNull());
    });

    it('cancel leaves the room alone', () => {
        const p = setup({editing: true});
        fireEvent.click(screen.getByRole('button', {name: 'Delete Alpha'}));
        fireEvent.click(screen.getAllByRole('button', {name: 'Cancel'})[0]);
        expect(p.onDelete).not.toHaveBeenCalled();
        expect(screen.getByRole('button', {name: 'Delete Alpha'})).not.toBeNull();
    });

    it('shows errors from onDelete and onMove', async () => {
        const p = setup({
            editing: true,
            onDelete: jest.fn().mockRejectedValue(new Error('nope delete')),
            onMove: jest.fn().mockRejectedValue(new Error('nope move')),
        });
        dropOn('cell-8-4', 'a');
        expect(await screen.findByText('nope move')).not.toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Delete Alpha'}));
        fireEvent.click(screen.getByRole('button', {name: 'Confirm delete Alpha'}));
        expect(await screen.findByText('nope delete')).not.toBeNull();
        expect(p.onDelete).toHaveBeenCalledTimes(1);
    });
});
