// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {GRID_COLS, GRID_ROWS} from '../rooms_store';
import {sp} from '../style_tokens';
import type {Room, RoomMove} from '../types';

type Person = {id: string; name: string};

type Props = {
    rooms: Room[];
    occupants: Record<string, Person[]>;
    editing: boolean;
    onJoin: (room: Room) => void;
    onOpenChannel: (room: Room) => void;
    onMove: (room: Room, move: RoomMove) => Promise<unknown>;
    onDelete: (room: Room) => Promise<unknown>;
};

const MAX_AVATARS = 5;
const MAX_SIZE = 6;
const DRAG_TYPE = 'text/plain';

// True when a w x h box at (x, y) fits on the grid and overlaps no room other than roomId.
export function canPlace(rooms: Room[], roomId: string, x: number, y: number, w: number, h: number): boolean {
    if (x < 0 || y < 0 || w < 1 || h < 1 || x + w > GRID_COLS || y + h > GRID_ROWS) {
        return false;
    }
    return !rooms.some((r) => r.id !== roomId && x < r.x + r.w && r.x < x + w && y < r.y + r.h && r.y < y + h);
}

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space8, color: sp.text},
    grid: {display: 'grid', gridTemplateColumns: `repeat(${GRID_COLS}, minmax(0, 1fr))`, gridAutoRows: 72, gap: sp.space4, position: 'relative'},
    cell: {border: `1px dashed ${sp.divider}`, borderRadius: sp.radius4},
    tile: {display: 'flex', flexDirection: 'column', gap: sp.space4, padding: sp.space8, overflow: 'hidden', border: `1px solid ${sp.border}`, borderRadius: sp.radius8, background: sp.panelBg, zIndex: 1},
    name: {fontWeight: 600, fontSize: sp.fontSize14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    row: {display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: sp.space4},
    avatar: {display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: sp.controlHeight24, height: sp.controlHeight24, borderRadius: '50%', background: sp.selected, fontSize: sp.fontSize11, fontWeight: 600},
    muted: {color: sp.textSecondary, fontSize: sp.fontSize12},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const initials = (name: string) => (name.trim().slice(0, 2).toUpperCase() || '?');

const RoomMap: React.FC<Props> = ({rooms, occupants, editing, onJoin, onOpenChannel, onMove, onDelete}) => {
    const [dragId, setDragId] = useState('');
    const [confirmFor, setConfirmFor] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);

    // One guard for moves, resizes and deletes: they all hit the same grid.
    const run = async (fn: () => Promise<unknown>) => {
        if (busyRef.current) {
            return;
        }
        busyRef.current = true;
        setBusy(true);
        setError('');
        try {
            await fn();
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
        }
        busyRef.current = false;
        setBusy(false);
        setConfirmFor('');
    };

    const drop = (e: React.DragEvent, cx: number, cy: number) => {
        e.preventDefault();
        const id = dragId || e.dataTransfer?.getData(DRAG_TYPE) || '';
        setDragId('');
        const room = rooms.find((r) => r.id === id);
        if (room && canPlace(rooms, room.id, cx, cy, room.w, room.h)) {
            run(() => onMove(room, {x: cx, y: cy, w: room.w, h: room.h}));
        }
    };

    const resize = (room: Room, w: number, h: number) => {
        if (w < 1 || h < 1 || w > MAX_SIZE || h > MAX_SIZE || !canPlace(rooms, room.id, room.x, room.y, w, h)) {
            return;
        }
        run(() => onMove(room, {x: room.x, y: room.y, w, h}));
    };

    const sizeButton = (room: Room, label: string, w: number, h: number) => (
        <button
            type='button'
            style={control.button}
            aria-label={label}
            disabled={busy}
            onClick={() => resize(room, w, h)}
        >
            {label.endsWith('+') ? icon('plus') : icon('minus')}{` ${label.slice(0, 1)}`}
        </button>
    );

    const cells = [];
    if (editing) {
        for (let y = 0; y < GRID_ROWS; y++) {
            for (let x = 0; x < GRID_COLS; x++) {
                cells.push(
                    <div
                        key={`${x}-${y}`}
                        data-testid={`cell-${x}-${y}`}
                        style={{...styles.cell, gridColumn: `${x + 1} / span 1`, gridRow: `${y + 1} / span 1`}}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => drop(e, x, y)}
                    />,
                );
            }
        }
    }

    return (
        <div style={styles.root}>
            <ErrorBanner message={error}/>
            {rooms.length === 0 && <div style={styles.muted}>{'No rooms yet.'}</div>}
            <div style={styles.grid}>
                {cells}
                {rooms.map((room) => {
                    const people = occupants[room.channel_id] ?? [];
                    const name = room.name || 'Room';
                    return (
                        <div
                            key={room.id}
                            data-testid={`room-${room.id}`}
                            draggable={editing}
                            style={{...styles.tile, gridColumn: `${room.x + 1} / span ${room.w}`, gridRow: `${room.y + 1} / span ${room.h}`}}
                            onDragStart={(e) => {
                                setDragId(room.id);
                                e.dataTransfer?.setData(DRAG_TYPE, room.id);
                            }}
                            onDragEnd={() => setDragId('')}
                            onDragOver={(e) => editing && e.preventDefault()}
                            onDrop={(e) => editing && drop(e, room.x, room.y)}
                        >
                            <div style={styles.name}>{name}</div>
                            <div style={styles.row}>
                                {people.slice(0, MAX_AVATARS).map((p) => (
                                    <span
                                        key={p.id}
                                        title={p.name}
                                        style={styles.avatar}
                                    >
                                        {initials(p.name)}
                                    </span>
                                ))}
                                {people.length > MAX_AVATARS && <span style={styles.muted}>{`+${people.length - MAX_AVATARS}`}</span>}
                            </div>
                            <div style={styles.row}>
                                <button
                                    type='button'
                                    style={control.buttonPrimary}
                                    aria-label={`Join ${name}`}
                                    onClick={() => onJoin(room)}
                                >
                                    {icon('video-outline')}{' Join'}
                                </button>
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label={`Open channel ${name}`}
                                    onClick={() => onOpenChannel(room)}
                                >
                                    {icon('message-text-outline')}{' Open channel'}
                                </button>
                            </div>
                            {editing && (
                                <div style={styles.row}>
                                    {sizeButton(room, 'w-', room.w - 1, room.h)}
                                    {sizeButton(room, 'w+', room.w + 1, room.h)}
                                    {sizeButton(room, 'h-', room.w, room.h - 1)}
                                    {sizeButton(room, 'h+', room.w, room.h + 1)}
                                    {confirmFor === room.id ? (
                                        <>
                                            <span>{`Delete "${name}"?`}</span>
                                            <button
                                                type='button'
                                                style={control.button}
                                                aria-label={`Confirm delete ${name}`}
                                                disabled={busy}
                                                onClick={() => run(() => onDelete(room))}
                                            >
                                                {'Delete'}
                                            </button>
                                            <button
                                                type='button'
                                                style={control.button}
                                                onClick={() => setConfirmFor('')}
                                            >
                                                {'Cancel'}
                                            </button>
                                        </>
                                    ) : (
                                        <button
                                            type='button'
                                            style={control.button}
                                            aria-label={`Delete ${name}`}
                                            onClick={() => setConfirmFor(room.id)}
                                        >
                                            {icon('trash-can-outline')}
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default RoomMap;
