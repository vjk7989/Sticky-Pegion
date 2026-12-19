// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useState} from 'react';

import {control} from './controls';
import {FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';
import Loading from './loading';
import {useCurrentUserId} from './tracker_main';

import {userImageUrl} from '../client';
import {displayName, saveProfile, usePeople} from '../people_store';
import {sp} from '../style_tokens';
import type {TeamUser} from '../types';

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    search: {display: 'flex', alignItems: 'center', gap: sp.space8},
    searchInput: {...control.input, flex: 1, maxWidth: 360},
    table: {width: '100%', borderCollapse: 'collapse'},
    th: {textAlign: 'left', padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize12, color: sp.textSecondary},
    td: {padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize14, verticalAlign: 'middle'},
    avatar: {width: 32, height: 32, borderRadius: '50%', display: 'block'},
    handle: {fontSize: sp.fontSize12, color: sp.textSecondary},
    muted: {color: sp.textSecondary},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const TH = ['', 'Name', 'Title', 'Department', 'Manager', 'Location', 'Phone', 'Start date', ''];

function PeopleTab() {
    const me = useCurrentUserId();
    const {users, profiles, departments, canAdmin, loading} = usePeople();
    const [term, setTerm] = useState('');
    const [editing, setEditing] = useState<TeamUser | null>(null);

    const usersById = new Map(users.map((u) => [u.id, u]));
    const deptName = (id?: string) => departments.find((d) => d.id === id)?.name ?? '';
    const titleOf = (u: TeamUser) => profiles[u.id]?.title || u.position;

    const needle = term.trim().toLowerCase();
    const rows = users.
        filter((u) => !needle || [displayName(u), u.username, titleOf(u), deptName(profiles[u.id]?.department_id)].some((s) => s.toLowerCase().includes(needle))).
        sort((a, b) => displayName(a).toLowerCase().localeCompare(displayName(b).toLowerCase()));

    const managerName = (id?: string) => {
        if (!id) {
            return '';
        }
        const m = usersById.get(id);
        return m ? displayName(m) : id;
    };

    const dialog = () => {
        if (!editing) {
            return null;
        }
        const p = profiles[editing.id];
        const fields: FormField[] = [
            {key: 'title', label: 'Title', type: 'text', maxLength: 128},
            {key: 'phone', label: 'Phone', type: 'text', maxLength: 64},
            {key: 'location', label: 'Location', type: 'text', maxLength: 128},
            {key: 'department_id', label: 'Department', type: 'select', disabled: !canAdmin, options: [{value: '', label: 'None'}, ...departments.map((d) => ({value: d.id, label: d.name}))]},
            {key: 'manager_id', label: 'Manager', type: 'select', disabled: !canAdmin, options: [{value: '', label: 'None'}, ...users.filter((u) => u.id !== editing.id).map((u) => ({value: u.id, label: displayName(u)}))]},
            {key: 'start_date', label: 'Start date', type: 'date', disabled: !canAdmin},
        ];
        return (
            <FormDialog
                title={`Edit ${displayName(editing)}`}
                fields={fields}
                initial={{title: p?.title ?? '', phone: p?.phone ?? '', location: p?.location ?? '', department_id: p?.department_id ?? '', manager_id: p?.manager_id ?? '', start_date: p?.start_date ?? ''}}
                submitLabel='Save'
                onSubmit={(v) => saveProfile(editing.id, {title: v.title, department_id: v.department_id, manager_id: v.manager_id, phone: v.phone, location: v.location, start_date: v.start_date})}
                onClose={() => setEditing(null)}
            />
        );
    };

    return (
        <div style={styles.root}>
            <div style={styles.search}>
                {icon('magnify')}
                <input
                    type='search'
                    style={styles.searchInput}
                    aria-label='Search people'
                    placeholder='Search people'
                    value={term}
                    onChange={(e) => setTerm(e.target.value)}
                />
            </div>
            {loading && users.length === 0 && <Loading style={styles.muted}/>}
            {!(loading && users.length === 0) && rows.length === 0 && <div style={styles.muted}>{'No people found.'}</div>}
            {rows.length > 0 && (
                <table style={styles.table}>
                    <thead>
                        <tr>
                            {TH.map((h, i) => (
                                <th
                                    key={i}
                                    style={styles.th}
                                    scope='col'
                                >{h}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((u) => {
                            const p = profiles[u.id];
                            return (
                                <tr key={u.id}>
                                    <td style={styles.td}>
                                        <img
                                            src={userImageUrl(u.id)}
                                            alt=''
                                            style={styles.avatar}
                                        />
                                    </td>
                                    <td style={styles.td}>
                                        <div>{displayName(u)}</div>
                                        <div style={styles.handle}>{`@${u.username}`}</div>
                                    </td>
                                    <td style={styles.td}>{titleOf(u)}</td>
                                    <td style={styles.td}>{deptName(p?.department_id)}</td>
                                    <td style={styles.td}>{managerName(p?.manager_id)}</td>
                                    <td style={styles.td}>{p?.location ?? ''}</td>
                                    <td style={styles.td}>{p?.phone ?? ''}</td>
                                    <td style={styles.td}>{p?.start_date ?? ''}</td>
                                    <td style={styles.td}>
                                        {(me === u.id || canAdmin) && (
                                            <button
                                                type='button'
                                                style={control.button}
                                                aria-label={`Edit ${displayName(u)}`}
                                                onClick={() => setEditing(u)}
                                            >
                                                {icon('pencil-outline')}
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
            {dialog()}
        </div>
    );
}

export default PeopleTab;
