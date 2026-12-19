// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner, FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';
import RoomMap from './room_map';
import {useCurrentTeamId, useHostSelector} from './tracker_main';

import {fetchRoomOccupants, joinRoomCall, subscribeCallsChanged} from '../calls_presence';
import {createRoomAt, freeCell, loadRooms, moveRoomTo, removeRoom, useRooms} from '../rooms_store';
import {sp} from '../style_tokens';
import type {Room} from '../types';

type HostTeams = Record<string, {name?: string}>;

type Props = {onJoin?: (room: Room) => void};

const NONE = {};
type Profiles = Record<string, {username?: string; nickname?: string}>;

const styles = {
    root: {height: '100%', padding: sp.space24, overflowY: 'auto', background: sp.panelBg, color: sp.text, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8, marginBottom: sp.space12},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const fields: FormField[] = [{key: 'name', label: 'Name', type: 'text', required: true, maxLength: 128}];

const selectProfiles = (s: unknown) => (s as {entities?: {users?: {profiles?: Profiles}}} | undefined)?.entities?.users?.profiles ?? NONE;
const selectTeams = (s: unknown) => (s as {entities?: {teams?: {teams?: HostTeams}}} | undefined)?.entities?.teams?.teams ?? NONE;

type BrowserHistory = {push?: (path: string) => void};

function OfficeMain({onJoin}: Props) {
    const teamId = useCurrentTeamId();
    const {rooms, error} = useRooms();
    const teams = useHostSelector(selectTeams) as HostTeams;
    const [editing, setEditing] = useState(false);
    const profiles = useHostSelector(selectProfiles) as Profiles;
    const [dialog, setDialog] = useState(false);
    const [present, setPresent] = useState<Record<string, string[]>>({});
    const channelKey = rooms.map((r) => r.channel_id).join(',');

    const occupantsGeneration = useRef(0);

    const refreshOccupants = useCallback(async () => {
        occupantsGeneration.current += 1;
        const mine = occupantsGeneration.current;
        const result = await fetchRoomOccupants(channelKey ? channelKey.split(',') : []);
        if (mine === occupantsGeneration.current) {
            setPresent(result);
        }
    }, [channelKey]);

    useEffect(() => {
        refreshOccupants();
        return subscribeCallsChanged(refreshOccupants);
    }, [refreshOccupants]);

    const occupants = useMemo(() => {
        const out: Record<string, Array<{id: string; name: string}>> = {};
        Object.entries(present).forEach(([channelId, ids]) => {
            out[channelId] = ids.map((id) => ({id, name: profiles[id]?.nickname || profiles[id]?.username || 'Someone'}));
        });
        return out;
    }, [present, profiles]);

    useEffect(() => {
        if (teamId) {
            loadRooms(teamId).catch(() => {});
        }
    }, [teamId]);

    const openChannel = (room: Room) => {
        const channel = room.channel_name;
        const team = teams[teamId]?.name;
        const history = (window as unknown as {WebappUtils?: {browserHistory?: BrowserHistory}}).WebappUtils?.browserHistory;
        if (channel && team && typeof history?.push === 'function') {
            history.push(`/${team}/channels/${channel}`);
        }
    };

    const joinRoom = (room: Room) => {
        openChannel(room);
        joinRoomCall(room.channel_id);
    };

    const create = async (v: Record<string, string>) => {
        const cell = freeCell(rooms, 2, 2);
        const size = cell ? 2 : 1;
        const spot = cell ?? freeCell(rooms, 1, 1);
        if (!spot) {
            throw new Error('The map is full.');
        }
        await createRoomAt({name: v.name, x: spot.x, y: spot.y, w: size, h: size});
    };

    return (
        <div style={styles.root}>
            <h2 style={styles.title}>{'Office'}</h2>
            <div style={styles.bar}>
                <button
                    type='button'
                    style={control.buttonPrimary}
                    onClick={() => setDialog(true)}
                >
                    {icon('plus')}{' New room'}
                </button>
                <button
                    type='button'
                    style={control.button}
                    aria-pressed={editing}
                    onClick={() => setEditing(!editing)}
                >
                    {icon(editing ? 'check' : 'pencil-outline')}{' Edit map'}
                </button>
            </div>
            <ErrorBanner message={error}/>
            <RoomMap
                rooms={rooms}
                occupants={occupants}
                editing={editing}
                onJoin={onJoin ?? joinRoom}
                onOpenChannel={openChannel}
                onMove={(room, move) => moveRoomTo(room.id, move).catch(() => undefined)}
                onDelete={(room) => removeRoom(room.id).catch(() => undefined)}
            />
            {dialog && (
                <FormDialog
                    title='New room'
                    fields={fields}
                    initial={{}}
                    submitLabel='Create'
                    onSubmit={create}
                    onClose={() => setDialog(false)}
                />
            )}
        </div>
    );
}

export default OfficeMain;
